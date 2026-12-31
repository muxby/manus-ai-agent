//! Actual disposable IPv4 loopback requests and real SQLite independent
//! reader/writer connections. No user data, app registration, model, or tool.
//! A complete HTTP response and real durable metadata are separate oracles.
use rusqlite::{Connection,TransactionBehavior};
use sha2::{Digest,Sha256};
use std::{io,net::SocketAddr,sync::mpsc as sync_mpsc,thread,time::{Duration,SystemTime,UNIX_EPOCH}};
use tokio::{io::{AsyncReadExt,AsyncWriteExt},net::TcpStream,time::{self,Instant}};
use uuid::Uuid;
use workflow_webhook_inbox_recovery::{arm,inspect,Armed,FixtureDir,FixtureOwner,EventRow,PresetBinding,EVENT_PATH};

const GAP:Duration=Duration::from_millis(225);
fn binding()->PresetBinding{
    PresetBinding{name:"Synthetic training notes".into(),diagram_sha256:Sha256::digest(b"fixed synthetic diagram revision A").into()}
}
fn changed()->PresetBinding{
    PresetBinding{name:binding().name,diagram_sha256:Sha256::digest(b"fixed synthetic diagram revision B").into()}
}
fn now_ms()->i64{SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis().try_into().unwrap()}
fn event(id:Uuid)->String{format!(r#"{{"eventId":"{id}"}}"#)}
async fn raw(address:SocketAddr,header:String,body:Option<&str>,delay:Duration)->u16{
    let run=async{
        let mut stream=TcpStream::connect(address).await.expect("actual loopback connect");
        stream.write_all(header.as_bytes()).await.expect("actual request header write");
        if let Some(body)=body{
            if !delay.is_zero(){time::sleep(delay).await;}
            stream.write_all(body.as_bytes()).await.expect("actual request body write");
        }
        let mut reply=String::new();
        // ECONNRESET is a failed transport, never a valid HTTP refusal.
        stream.read_to_string(&mut reply).await.expect("complete actual HTTP response");
        let (head,payload)=reply.split_once("\r\n\r\n").expect("complete response head");
        assert!(payload.is_empty());
        let mut lines=head.lines();
        let line=lines.next().expect("status line");
        assert!(line.starts_with("HTTP/1.1 "));
        let status=line.split_ascii_whitespace().nth(1).unwrap().parse::<u16>().unwrap();
        assert_eq!(lines.collect::<Vec<_>>(),["Content-Length: 0","Connection: close","Cache-Control: no-store"]);
        status
    };
    time::timeout(Duration::from_secs(2),run).await.expect("bounded real HTTP request")
}
fn header(host:&str,token:&str,extra:&str,len:usize)->String{
    format!("POST {EVENT_PATH} HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {len}\r\n{extra}\r\n")
}
async fn send(address:SocketAddr,token:&str,id:Uuid)->u16{
    let body=event(id);
    raw(address,header(&address.to_string(),token,"",body.len()),Some(&body),Duration::ZERO).await
}
async fn wait_rows(dir:&FixtureDir,lease:Uuid,n:usize)->Vec<EventRow>{
    let end=Instant::now()+Duration::from_secs(2);
    loop{
        let (_,rows)=inspect(dir,lease).expect("independent SQLite read");
        if rows.len()==n{return rows;}
        assert!(rows.len()<n,"unexpected excess rows");
        assert!(Instant::now()<end,"durable import not observed");
        time::sleep(Duration::from_millis(25)).await;
    }
}
async fn closed(address:SocketAddr){
    let err=TcpStream::connect(address).await.expect_err("retired listener must not accept");
    assert_eq!(err.kind(),io::ErrorKind::ConnectionRefused);
}
async fn new(dir:&FixtureDir,owner:&FixtureOwner,duration:Duration)->(Armed,String){
    let mut armed=arm(dir,owner.clone(),binding(),duration).await.expect("exact synthetic fixture arm");
    assert!(armed.address.ip().is_loopback());
    let token=armed.take_fixture_bearer().expect("one fixture bearer");
    assert!(armed.take_fixture_bearer().is_none());
    (armed,token)
}
fn terminal(dir:&FixtureDir,lease:Uuid,reason:&str,expected_pending_terminal:usize){
    let (row,events)=inspect(dir,lease).expect("independent terminal SQL read");
    assert_eq!(row.state,reason);
    assert_eq!(row.binding,binding());
    assert_eq!(events.iter().filter(|e|e.state==reason).count(),expected_pending_terminal);
    assert!(!events.iter().any(|e|e.state=="pending"));
}
#[tokio::test(flavor="multi_thread",worker_threads=2)]
async fn actual_auth_http_import_owner_review_and_replay(){
    let dir=FixtureDir::new().unwrap();
    println!("synthetic_db={}",dir.db().display());
    let owner=FixtureOwner::synthetic();
    // Same synthetic display owner is deliberately NOT same epoch/identity.
    let other=FixtureOwner::synthetic();
    let (armed,token)=new(&dir,&owner,Duration::from_secs(20)).await;
    let lease=armed.lease;let address=armed.address;
    let id=Uuid::new_v4();let body=event(id);
    let wrong="invalid-fixture-bearer";
    for (host,key,extra) in [
        (address.to_string(),wrong,""),
        (address.to_string(),token.as_str(),"Origin: http://example.invalid\r\n"),
        ("127.0.0.1:1".to_string(),token.as_str(),""),
    ]{
        // Explicit delayed bounded rejected body. A full 403 is required.
        let status=raw(address,header(&host,key,extra,body.len()),Some(&body),Duration::from_millis(20)).await;
        assert_eq!(status,403);
    }
    // A withheld declared body must not hold the refused request open for
    // arbitrary time. Outer actual 2s timeout is not the expected response.
    let started=Instant::now();
    assert_eq!(raw(address,header(&address.to_string(),wrong,"",body.len()),None,Duration::ZERO).await,403);
    assert!(started.elapsed()<Duration::from_millis(750),"bounded withheld-body refusal");
    assert!(inspect(&dir,lease).unwrap().1.is_empty());
    // Ambiguous/oversized framing: no rejected-body drain. Send only the
    // header, requiring a complete actual refusal, never a reset-as-success.
    for (extra,len,expected) in [("Content-Length: 5\r\n",5,400),("Transfer-Encoding: chunked\r\n",5,403),("",129,413)]{
        assert_eq!(raw(address,header(&address.to_string(),&token,extra,len),None,Duration::ZERO).await,expected);
    }
    let bad_payload=r#"{"eventId":"not-a-uuid","payload":"synthetic-not-allowed"}"#;
    assert_eq!(raw(address,header(&address.to_string(),&token,"",bad_payload.len()),Some(bad_payload),Duration::ZERO).await,400);
    // A canonical length but extra event-data key is forbidden even for a
    // genuine UUID. This wrong content is never written to SQLite.
    let bad_payload=format!(r#"{{"eventId":"{id}","payload":"no"}}"#);
    assert_eq!(raw(address,header(&address.to_string(),&token,"",bad_payload.len()),Some(&bad_payload),Duration::ZERO).await,400);
    assert!(inspect(&dir,lease).unwrap().1.is_empty());
    let sent_ms=now_ms();
    assert_eq!(send(address,&token,id).await,202);
    let rows=wait_rows(&dir,lease,1).await;
    assert_eq!(rows[0].id,id);
    assert_eq!(rows[0].state,"pending");
    assert!(rows[0].accepted_ms>=sent_ms&&rows[0].imported_ms>=rows[0].accepted_ms);
    let (lr,_)=inspect(&dir,lease).unwrap();
    assert_eq!(lr.binding,binding());
    assert!(rows[0].accepted_ms>=lr.created_ms&&rows[0].imported_ms<lr.expires_ms);
    assert_eq!(send(address,&token,id).await,409);

    assert!(armed.handle.pending(&other,&binding()).await.is_err());
    assert!(armed.handle.offer(&other,&binding(),id).await.unwrap().is_none());
    assert!(armed.handle.offer(&owner,&changed(),id).await.unwrap().is_none());
    assert!(!armed.handle.revoke(&other).await.unwrap());
    assert_eq!(armed.handle.pending(&owner,&binding()).await.unwrap(),[id]);
    let offer=armed.handle.offer(&owner,&binding(),id).await.unwrap().unwrap();
    assert!(armed.handle.offer(&owner,&binding(),id).await.unwrap().is_none());
    assert!(!armed.handle.consume(&other,&binding(),offer).await.unwrap());
    assert!(!armed.handle.consume(&owner,&changed(),offer).await.unwrap());
    assert_eq!(inspect(&dir,lease).unwrap().1[0].state,"pending");
    assert!(armed.handle.consume(&owner,&binding(),offer).await.unwrap());
    assert!(!armed.handle.consume(&owner,&binding(),offer).await.unwrap());
    assert_eq!(inspect(&dir,lease).unwrap().1[0].state,"consumed");
    assert!(armed.handle.pending(&owner,&binding()).await.unwrap().is_empty());
    assert!(armed.handle.revoke(&owner).await.unwrap());
    armed.joined().await.unwrap();closed(address).await;
    terminal(&dir,lease,"revoked",0);

    // Durable schema only stores inert metadata. Test connection independently
    // checks the exact column set; no token, dynamic body, offer, tool/grant.
    let db=Connection::open(dir.db()).unwrap();
    for (table,cols) in [
        ("lease",vec!["id","owner","preset","fingerprint","created_ms","expires_ms","state"]),
        ("event",vec!["lease_id","event_id","accepted_ms","imported_ms","state"]),
    ]{
        let mut stmt=db.prepare(&format!("PRAGMA table_info({table})")).unwrap();
        let actual=stmt.query_map([],|r|r.get::<_,String>(1)).unwrap().collect::<rusqlite::Result<Vec<_>>>().unwrap();
        assert_eq!(actual,cols);
    }
    drop(db);
    let bytes=std::fs::read(dir.db()).unwrap();
    assert!(!bytes.windows(token.len()).any(|x|x==token.as_bytes()));
    assert!(!bytes.windows(body.len()).any(|x|x==body.as_bytes()));
    println!("real HTTP 403 delayed auth/Host/Origin and withheld body; 400 payload; 202 actual row; 409 replay; one metadata consume; joined revoke; exact inert schema");
    println!("independent terminal SQL={:?}",inspect(&dir,lease).unwrap());
    // Retain exact owned synthetic DB for evidence/explicit cleanup.
}

#[tokio::test(flavor="multi_thread",worker_threads=2)]
async fn actual_backpressure_and_transactionally_expired_offer(){
    let dir=FixtureDir::new().unwrap();
    println!("synthetic_db={}",dir.db().display());
    let owner=FixtureOwner::synthetic();
    let (armed,token)=new(&dir,&owner,Duration::from_secs(20)).await;
    let lease=armed.lease;let address=armed.address;
    let first=Uuid::new_v4();
    assert_eq!(send(address,&token,first).await,202);
    wait_rows(&dir,lease,1).await;
    // Actual independent SQLite write lock lasts longer than the 600ms
    // in-memory offer, but less than the 1s DB busy deadline.
    let offer=armed.handle.offer(&owner,&binding(),first).await.unwrap().unwrap();
    let path=dir.db();let (ready_tx,ready_rx)=sync_mpsc::sync_channel(1);
    let writer=thread::spawn(move||{
        let mut db=Connection::open(path).unwrap();
        let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).unwrap();
        ready_tx.send(()).unwrap();
        thread::sleep(Duration::from_millis(750));
        tx.rollback().unwrap();
    });
    ready_rx.recv_timeout(Duration::from_secs(1)).unwrap();
    let began=Instant::now();
    assert!(!armed.handle.consume(&owner,&binding(),offer).await.unwrap());
    writer.join().unwrap();
    assert!(began.elapsed()>=Duration::from_millis(600));
    assert_eq!(inspect(&dir,lease).unwrap().1[0].state,"pending");
    assert!(!armed.handle.consume(&owner,&binding(),offer).await.unwrap());
    let mut transient=vec![];
    for _ in 0..8{
        time::sleep(GAP).await;
        let id=Uuid::new_v4();
        assert_eq!(send(address,&token,id).await,202);
        transient.push(id);
    }
    time::sleep(GAP).await;
    let overflow=Uuid::new_v4();
    assert_eq!(send(address,&token,overflow).await,429);
    assert_eq!(inspect(&dir,lease).unwrap().1.len(),1);
    let fresh=armed.handle.offer(&owner,&binding(),first).await.unwrap().unwrap();
    assert!(armed.handle.consume(&owner,&binding(),fresh).await.unwrap());
    let rows=wait_rows(&dir,lease,9).await;
    assert_eq!(rows.iter().filter(|r|r.state=="pending").count(),8);
    assert!(transient.iter().all(|id|rows.iter().any(|r|r.id==*id&&r.state=="pending")));
    assert!(!rows.iter().any(|r|r.id==overflow));
    assert_eq!(send(address,&token,transient[0]).await,409);
    assert!(armed.handle.revoke(&owner).await.unwrap());
    armed.joined().await.unwrap();closed(address).await;
    terminal(&dir,lease,"revoked",8);
    println!("real independent write lock expired offer without CAS; real bounded transient 8, durable 1 then 9, 429 overflow, 409 replay, 8 durable revoked");
    println!("independent terminal SQL={:?}",inspect(&dir,lease).unwrap());
    // Retain exact owned synthetic DB for evidence/explicit cleanup.
}

#[tokio::test(flavor="multi_thread",worker_threads=2)]
async fn actual_listener_first_retirement_and_expiry(){
    let dir=FixtureDir::new().unwrap();println!("synthetic_db={}",dir.db().display());let owner=FixtureOwner::synthetic();
    let (armed,token)=new(&dir,&owner,Duration::from_secs(20)).await;
    let lease=armed.lease;let address=armed.address;let id=Uuid::new_v4();
    assert_eq!(send(address,&token,id).await,202);
    wait_rows(&dir,lease,1).await;
    let prior_offer=armed.handle.offer(&owner,&binding(),id).await.unwrap().unwrap();
    let path=dir.db();let (ready_tx,ready_rx)=sync_mpsc::sync_channel(1);
    let blocked_writer=thread::spawn(move||{
        let mut db=Connection::open(path).unwrap();
        let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).unwrap();
        ready_tx.send(()).unwrap();
        // Hold real independent DB write lock; inspect listener before release.
        thread::sleep(Duration::from_millis(550));
        let err=std::net::TcpStream::connect_timeout(&address,Duration::from_millis(150)).expect_err("actual listener still accepted before DB lock released");
        assert_eq!(err.kind(),io::ErrorKind::ConnectionRefused);
        let state:String=tx.query_row("SELECT state FROM lease WHERE id=?1",[lease.to_string()],|r|r.get(0)).unwrap();
        assert_eq!(state,"active","DB retirement must not precede independent writer's release");
        tx.rollback().unwrap();
    });
    ready_rx.recv_timeout(Duration::from_secs(1)).unwrap();
    assert!(armed.handle.revoke(&owner).await.unwrap());
    blocked_writer.join().unwrap();
    armed.joined().await.unwrap();closed(address).await;
    terminal(&dir,lease,"revoked",1);

    // Explicit new fixture arm after completed retirement; no automatic
    // restoration, old token or metadata offer. Actual new loopback lease.
    let restarted_owner=FixtureOwner::synthetic();
    let (next,new_token)=new(&dir,&restarted_owner,Duration::from_secs(2)).await;
    let lease2=next.lease;let address2=next.address;
    assert!(lease2!=lease);assert!(new_token!=token);
    let body=event(Uuid::new_v4());
    assert_eq!(raw(address2,header(&address2.to_string(),&token,"",body.len()),Some(&body),Duration::from_millis(20)).await,403);
    assert!(!next.handle.consume(&restarted_owner,&binding(),prior_offer).await.unwrap());
    assert!(!next.handle.revoke(&owner).await.unwrap());
    let id2=Uuid::new_v4();assert_eq!(send(address2,&new_token,id2).await,202);
    wait_rows(&dir,lease2,1).await;
    let _offer=next.handle.offer(&restarted_owner,&binding(),id2).await.unwrap().unwrap();
    // Keep control channel open during genuine lease expiry, not drop-close.
    let expiry=Instant::now()+Duration::from_secs(3);
    loop{
        let (row,_)=inspect(&dir,lease2).unwrap();
        if row.state=="expired"{break;}
        assert!(Instant::now()<expiry,"actual wall+monotonic expiry not recorded");
        time::sleep(Duration::from_millis(25)).await;
    }
    next.joined().await.unwrap();closed(address2).await;
    terminal(&dir,lease2,"expired",1);
    terminal(&dir,lease,"revoked",1);
    println!("actual connection refused while independent DB writer held active row; joined revoke; explicit fresh lease; old bearer/ref denied; actual expiry row and joined listener");
    println!("independent terminal SQL revoked={:?}",inspect(&dir,lease).unwrap());
    println!("independent terminal SQL expired={:?}",inspect(&dir,lease2).unwrap());
    // Retain exact owned synthetic DB for evidence/explicit cleanup.
}

#[tokio::test(flavor="multi_thread",worker_threads=2)]
async fn actual_unreconciled_active_and_unknown_schema_refusal(){
    let dir=FixtureDir::new().unwrap();
    println!("synthetic_db={}",dir.db().display());
    let owner=FixtureOwner::synthetic();
    let (armed,token)=new(&dir,&owner,Duration::from_secs(12)).await;
    let lease=armed.lease;let address=armed.address;
    // An exact new fixture epoch cannot arm over an existing active row.
    assert!(arm(&dir,FixtureOwner::synthetic(),binding(),Duration::from_secs(2)).await.is_err());
    let id=Uuid::new_v4();
    assert_eq!(send(address,&token,id).await,202);
    wait_rows(&dir,lease,1).await;
    assert!(armed.handle.revoke(&owner).await.unwrap());
    armed.joined().await.unwrap();closed(address).await;
    terminal(&dir,lease,"revoked",1);
    println!("independent terminal SQL before deliberate schema refusal={:?}",inspect(&dir,lease).unwrap());
    let db=Connection::open(dir.db()).unwrap();
    db.pragma_update(None,"user_version",2).unwrap();
    assert!(arm(&dir,FixtureOwner::synthetic(),binding(),Duration::from_secs(2)).await.is_err());
    let v:i64=db.pragma_query_value(None,"user_version",|r|r.get(0)).unwrap();
    assert_eq!(v,2,"unrecognized version must not silently reinitialize");
    let n:i64=db.query_row("SELECT count(*) FROM lease",[],|r|r.get(0)).unwrap();
    assert_eq!(n,1);
    let state:String=db.query_row("SELECT state FROM event WHERE lease_id=?1 AND event_id=?2",[lease.to_string(),id.to_string()],|r|r.get(0)).unwrap();
    assert_eq!(state,"revoked");
    println!("actual active lease conflict refused; unknown DB schema refused, rows preserved");
}

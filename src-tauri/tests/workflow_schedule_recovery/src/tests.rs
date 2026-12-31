//! Actual wall-clock host thread, independent SQLite reads/writes and exact
//! owned child process tests. No mocked time, installed app or real user grant.
use crate::{
    fixture::FixtureDir,host::Host,
    store::{Binding,Owner,ReceiptRow,ScheduleRow,Spec,Store,DUE_GRACE_MS,wall_ms},
};
use sha2::{Digest,Sha256};
use std::{
    io::{self,BufRead,BufReader},
    os::unix::process::ExitStatusExt,
    path::PathBuf,
    process::{Child,Command,Stdio},
    sync::mpsc,
    thread,time::{Duration,Instant},
};
use uuid::Uuid;

fn binding()->Binding{
    Binding{preset:"Synthetic scheduled training notes".into(),fingerprint:Sha256::digest(b"fixed synthetic schedule diagram A").into()}
}
fn changed()->Binding{
    Binding{preset:binding().preset,fingerprint:Sha256::digest(b"fixed synthetic schedule diagram B").into()}
}
fn spec(first:u64,every:u64,horizon:u64,max_runs:i64)->Spec{
    Spec{binding:binding(),first_after:Duration::from_millis(first),every:Duration::from_millis(every),horizon:Duration::from_millis(horizon),max_runs}
}
fn fixture()->FixtureDir{
    let dir=FixtureDir::new().expect("private exclusive synthetic fixture");
    println!("synthetic_schedule_db={}",dir.db().display());
    dir
}
fn wait_wall(target:i64){
    let limit=Instant::now()+Duration::from_secs(4);
    while wall_ms().unwrap()<target{
        assert!(Instant::now()<limit,"actual wall target not reached");
        thread::sleep(Duration::from_millis(10));
    }
}
fn wait_rows(dir:&FixtureDir,id:Uuid,count:usize)->(ScheduleRow,Vec<ReceiptRow>){
    let limit=Instant::now()+Duration::from_secs(4);
    loop{
        let (record,rows)=Store::inspect(dir,id).expect("independent actual SQLite reader");
        if rows.len()==count{return (record,rows);}
        assert!(rows.len()<count,"unexpected excess receipt rows");
        assert!(Instant::now()<limit,"actual host receipt not observed");
        thread::sleep(Duration::from_millis(20));
    }
}
fn due(row:&ReceiptRow,ordinal:i64,expected_due:i64){
    assert_eq!(row.ordinal,ordinal);assert_eq!(row.due_ms,expected_due);
    assert_eq!(row.kind,"due");assert_eq!(row.state,"pending");
    assert!(row.observed_ms>=row.due_ms&&row.observed_ms-row.due_ms<=DUE_GRACE_MS);
}

#[test]
fn actual_host_wall_due_clean_pause_explicit_resume_missed_and_final_due(){
    let dir=fixture();let mut store=Store::create(&dir).unwrap();
    let id=store.insert_schedule(spec(500,800,4500,3)).unwrap();
    let (created,empty)=Store::inspect(&dir,id).unwrap();
    assert_eq!(created.state,"paused");assert!(empty.is_empty());
    drop(store);
    assert!(Host::start(&dir,id,Owner::synthetic(),changed()).is_err());
    let owner=Owner::synthetic();
    let mut first=Host::start(&dir,id,owner.clone(),binding()).unwrap();
    let epoch1=first.epoch;
    let (running,empty)=Store::inspect(&dir,id).unwrap();
    assert_eq!(running.state,"running");assert_eq!(running.active_epoch,Some(epoch1));
    assert!(empty.is_empty());assert!(wall_ms().unwrap()<running.first_due_ms);
    let (_,rows)=wait_rows(&dir,id,1);
    due(&rows[0],1,created.first_due_ms);
    assert!(!first.pause(&Owner::synthetic(),&binding()).unwrap());
    assert!(!first.pause(&owner,&changed()).unwrap());
    assert!(first.pause(&owner,&binding()).unwrap());
    first.joined().unwrap();
    let (paused,one)=Store::inspect(&dir,id).unwrap();
    let paused_ms=wall_ms().unwrap();
    assert_eq!(paused.state,"paused");assert_eq!(paused.next_ordinal,2);
    assert!(paused.active_epoch.is_none());assert_eq!(one.len(),1);
    // No timer/service runs while paused. Actual wall passes ordinal2.
    let second_due=created.first_due_ms+created.interval_ms;
    assert!(paused_ms<second_due);
    wait_wall(second_due+80);
    assert_eq!(Store::inspect(&dir,id).unwrap().1,one);
    let resume_requested_ms=wall_ms().unwrap();
    let new_owner=Owner::synthetic();
    let mut second=Host::start(&dir,id,new_owner.clone(),binding()).unwrap();
    assert_ne!(second.epoch,epoch1);
    let (active2,_)=Store::inspect(&dir,id).unwrap();
    let resumed_ms=active2.activated_ms.unwrap();
    assert!(resumed_ms>=resume_requested_ms&&resumed_ms<second_due+created.interval_ms);
    assert_eq!(active2.active_epoch,Some(second.epoch));
    assert!(!second.revoke(&owner,&binding()).unwrap());
    assert!(!second.revoke(&new_owner,&changed()).unwrap());
    let (_,two)=wait_rows(&dir,id,2);
    assert_eq!(two[0],one[0]);
    assert_eq!(two[1].ordinal,2);assert_eq!(two[1].due_ms,second_due);
    assert_eq!(two[1].kind,"missed");assert_eq!(two[1].state,"pending");
    assert!(two[1].observed_ms>=resumed_ms&&two[1].observed_ms>=second_due);
    let (ended,three)=wait_rows(&dir,id,3);
    due(&three[2],3,second_due+created.interval_ms);
    assert_eq!(ended.state,"exhausted");assert_eq!(ended.next_ordinal,4);
    assert!(ended.active_epoch.is_none());
    second.joined().unwrap();
    assert!(Host::start(&dir,id,new_owner.clone(),binding()).is_err());
    // The only review operation is inert metadata CAS, with no queue/tool.
    let mut review=Store::reopen(&dir).unwrap();
    let a=review.offer(id,1,&binding(),&new_owner).unwrap().unwrap();
    let b=review.offer(id,1,&binding(),&new_owner).unwrap().unwrap();
    assert!(!review.consume(&a,&owner,&binding()).unwrap());
    assert!(!review.consume(&a,&new_owner,&changed()).unwrap());
    assert!(review.consume(&a,&new_owner,&binding()).unwrap());
    assert!(!review.consume(&b,&new_owner,&binding()).unwrap());
    assert!(review.offer(id,1,&binding(),&new_owner).unwrap().is_none());
    let final_rows=Store::inspect(&dir,id).unwrap();
    assert_eq!(final_rows.1.iter().map(|r|r.state.as_str()).collect::<Vec<_>>(),["consumed","pending","pending"]);
    println!("actual host first due; joined pause at {paused_ms}; no receipt through elapsed wall ordinal2; explicit new resume at {resumed_ms}; actual missed2, due3, exhausted; one inert receipt metadata CAS");
    println!("independent final SQL={final_rows:?}");
}

#[test]
fn actual_joined_revocation_before_due_no_implicit_rearm(){
    let dir=fixture();let mut store=Store::create(&dir).unwrap();
    let id=store.insert_schedule(spec(900,500,3000,2)).unwrap();
    let (created,_)=Store::inspect(&dir,id).unwrap();drop(store);
    let owner=Owner::synthetic();
    let mut host=Host::start(&dir,id,owner.clone(),binding()).unwrap();
    assert!(!host.revoke(&Owner::synthetic(),&binding()).unwrap());
    assert!(!host.revoke(&owner,&changed()).unwrap());
    assert!(wall_ms().unwrap()<created.first_due_ms);
    assert!(host.revoke(&owner,&binding()).unwrap());host.joined().unwrap();
    let revoked_ms=wall_ms().unwrap();
    wait_wall(created.first_due_ms+80);
    assert!(Host::start(&dir,id,owner,binding()).is_err());
    let (row,events)=Store::inspect(&dir,id).unwrap();
    assert_eq!(row.state,"revoked");assert_eq!(row.next_ordinal,1);
    assert!(row.active_epoch.is_none()&&events.is_empty());
    println!("actual joined timer revoke before due at {revoked_ms}, independent DB unchanged after real due wall time; no implicit or explicit stale rearm");
    println!("independent final SQL=({row:?},{events:?})");
}

#[test]
fn actual_bounded_schedule_cap_active_conflict_and_unknown_schema(){
    let dir=fixture();let mut store=Store::create(&dir).unwrap();
    assert!(store.insert_schedule(spec(900,500,8000,9)).is_err());
    let id=store.insert_schedule(spec(900,500,3000,2)).unwrap();drop(store);
    let owner=Owner::synthetic();
    let mut host=Host::start(&dir,id,owner.clone(),binding()).unwrap();
    assert!(Host::start(&dir,id,Owner::synthetic(),binding()).is_err());
    assert!(host.revoke(&owner,&binding()).unwrap());host.joined().unwrap();
    let mut store=Store::reopen(&dir).unwrap();
    for _ in 0..7{store.insert_schedule(spec(900,500,3000,2)).unwrap();}
    assert!(store.insert_schedule(spec(900,500,3000,2)).is_err());
    drop(store);
    let db=rusqlite::Connection::open(dir.db()).unwrap();
    db.pragma_update(None,"user_version",2).unwrap();
    drop(db);
    assert!(Store::reopen(&dir).is_err());
    let db=rusqlite::Connection::open_with_flags(dir.db(),rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    let count:i64=db.query_row("SELECT count(*) FROM schedule",[],|r|r.get(0)).unwrap();
    let events:i64=db.query_row("SELECT count(*) FROM receipt",[],|r|r.get(0)).unwrap();
    let version:i64=db.pragma_query_value(None,"user_version",|r|r.get(0)).unwrap();
    assert_eq!((count,events,version),(8,0,2));
    println!("actual SQLite active conflict and schedule cap8 denied; unknown schema version2 refused, exact rows preserved");
}

const OWNED_FLAG:&str="workflow-schedule-owned-child-v1";
fn env_required(key:&str)->String{std::env::var(key).expect("explicit owned synthetic subprocess opt-in")}
/// Ignored in normal suite; only the specific actual parent process below
/// starts this exact current test executable and owns its Child handle.
#[test]
#[ignore = "owned subprocess only; invoked explicitly by process recovery cases"]
fn owned_child_fixture_worker(){
    assert_eq!(env_required("WORKFLOW_SCHEDULE_CHILD"),OWNED_FLAG);
    let mode=env_required("WORKFLOW_SCHEDULE_CHILD_MODE");
    assert!(["insert-uncommitted","insert-committed","consume-uncommitted","consume-committed"].contains(&mode.as_str()));
    let path=PathBuf::from(env_required("WORKFLOW_SCHEDULE_CHILD_DIR"));
    let nonce=Uuid::parse_str(&env_required("WORKFLOW_SCHEDULE_CHILD_NONCE")).unwrap();
    let dir=FixtureDir::from_owned_child(&path,nonce).expect("exact owned synthetic fixture marker");
    let id=Uuid::parse_str(&env_required("WORKFLOW_SCHEDULE_CHILD_ID")).unwrap();
    let epoch=Uuid::parse_str(&env_required("WORKFLOW_SCHEDULE_CHILD_EPOCH")).unwrap();
    let mut store=Store::reopen(&dir).unwrap();
    if mode.starts_with("insert"){
        let active=store.exact_fixture_epoch(id,epoch,&binding()).unwrap();
        let tx=store.begin().unwrap();
        let actual=Store::tick_tx(&tx,&active).unwrap();
        assert_eq!(actual.inserted,1);assert!(actual.terminal);
        if mode=="insert-committed"{
            tx.commit().unwrap();
            block_for_owned_kill(&mode);
        }else{
            // Hold actual write transaction open across readiness.
            block_for_owned_kill(&mode);
            tx.rollback().unwrap();
        }
    }else{
        let owner=Owner::synthetic();
        let offer=store.offer(id,1,&binding(),&owner).unwrap().unwrap();
        let tx=store.begin().unwrap();
        assert!(Store::consume_tx(&tx,&offer,&owner,&binding()).unwrap());
        if mode=="consume-committed"{
            tx.commit().unwrap();
            block_for_owned_kill(&mode);
        }else{
            block_for_owned_kill(&mode);
            tx.rollback().unwrap();
        }
    }
    panic!("owned child must terminate only by explicit parent kill/wait");
}
fn block_for_owned_kill(mode:&str){
    // Leading newline avoids test harness's same-line test prefix.
    println!("\nOWNED_CHILD_READY {mode}");
    use std::io::Write;
    io::stdout().flush().unwrap();
    let mut input=String::new();
    // Parent holds only this child's stdin open. No external process/PID.
    let _=io::stdin().read_line(&mut input).unwrap();
}

struct OwnedChild{
    child:Option<Child>,
    stdout:Option<thread::JoinHandle<Vec<String>>>,
    mode:String,
}
impl OwnedChild{
    fn start(dir:&FixtureDir,id:Uuid,epoch:Uuid,mode:&str)->Self{
        let mut child=Command::new(std::env::current_exe().unwrap())
            .args(["--exact","tests::owned_child_fixture_worker","--ignored","--nocapture","--test-threads=1"])
            .env("WORKFLOW_SCHEDULE_CHILD",OWNED_FLAG)
            .env("WORKFLOW_SCHEDULE_CHILD_MODE",mode)
            .env("WORKFLOW_SCHEDULE_CHILD_DIR",dir.path())
            .env("WORKFLOW_SCHEDULE_CHILD_NONCE",dir.nonce().to_string())
            .env("WORKFLOW_SCHEDULE_CHILD_ID",id.to_string())
            .env("WORKFLOW_SCHEDULE_CHILD_EPOCH",epoch.to_string())
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::inherit())
            .spawn().expect("actual owned current test child spawn");
        let stdout=child.stdout.take().unwrap();
        let (ready,read)=mpsc::sync_channel(1);
        let marker=format!("OWNED_CHILD_READY {mode}");
        let reader=thread::spawn(move||{
            let mut lines=vec![];
            for line in BufReader::new(stdout).lines(){
                let line=line.expect("owned child stdout");
                if line.trim()==marker{let _=ready.try_send(());}
                lines.push(line);
            }
            lines
        });
        let instance=Self{child:Some(child),stdout:Some(reader),mode:mode.to_owned()};
        // Guard will retire exactly this owned child if readiness/assertion
        // fails. Never kill a caller-chosen or discovered process.
        read.recv_timeout(Duration::from_secs(3)).expect("actual DB child readiness marker");
        instance
    }
    fn kill_wait(mut self){
        let child=self.child.as_mut().unwrap();let pid=child.id();
        let killed=child.kill();
        let status=child.wait().expect("actual owned child wait");
        self.child.take();
        killed.expect("kill exact owned Child handle");
        assert_eq!(status.signal(),Some(9));
        let lines=self.stdout.take().unwrap().join().unwrap();
        assert!(lines.iter().any(|l|l.trim()==format!("OWNED_CHILD_READY {}",self.mode)));
        println!("owned child mode={} actual_pid={} actual_wait_signal={:?} success={}",self.mode,pid,status.signal(),status.success());
        for line in lines{println!("owned child stdout: {line}");}
    }
}
impl Drop for OwnedChild{
    fn drop(&mut self){
        if let Some(mut child)=self.child.take(){let _=child.kill();let _=child.wait();}
        if let Some(reader)=self.stdout.take(){let _=reader.join();}
    }
}
fn process_case(mode:&str){
    let dir=fixture();let mut store=Store::create(&dir).unwrap();
    let id=store.insert_schedule(spec(350,500,4500,1)).unwrap();
    let active=store.activate(id,&binding()).unwrap();
    let (running,_)=Store::inspect(&dir,id).unwrap();
    assert_eq!(running.state,"running");
    wait_wall(running.first_due_ms+20);
    if mode.starts_with("consume"){
        let tick=store.tick(&active).unwrap();
        assert_eq!(tick.inserted,1);assert!(tick.terminal);
    }
    drop(store);
    let child=OwnedChild::start(&dir,id,active.epoch,mode);
    // Real independent reader sees only committed SQLite state while exact
    // child is alive at its reported transaction boundary.
    let before=Store::inspect(&dir,id).unwrap();
    match mode{
        "insert-uncommitted"=>{assert_eq!(before.0.state,"running");assert_eq!(before.0.next_ordinal,1);assert!(before.1.is_empty());},
        "insert-committed"=>{assert_eq!(before.0.state,"exhausted");assert_eq!(before.0.next_ordinal,2);assert_eq!(before.1.len(),1);assert_eq!(before.1[0].state,"pending");},
        "consume-uncommitted"=>{assert_eq!(before.1.len(),1);assert_eq!(before.1[0].state,"pending");},
        "consume-committed"=>{assert_eq!(before.1.len(),1);assert_eq!(before.1[0].state,"consumed");},
        _=>unreachable!(),
    }
    println!("actual independent DB before owned child kill={before:?}");
    // Independent physical writer oracle in addition to read visibility.
    // Uncommitted child holds real reserved writer; committed helper has
    // released it, even though process remains alive at its marker.
    let mut independent=rusqlite::Connection::open_with_flags(dir.db(),rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE).unwrap();
    independent.busy_timeout(Duration::from_millis(50)).unwrap();
    if mode.ends_with("-uncommitted"){
        match independent.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate){
            Err(rusqlite::Error::SqliteFailure(e,_)) if e.code==rusqlite::ErrorCode::DatabaseBusy=>{},
            _=>panic!("actual uncommitted child did not hold SQLite writer"),
        }
        println!("actual independent SQLite writer BUSY while owned uncommitted child alive");
    }else{
        independent.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).unwrap().rollback().unwrap();
        println!("actual independent SQLite writer acquired/rolled back while committed child alive");
    }
    drop(independent);
    child.kill_wait();
    let after=Store::inspect(&dir,id).unwrap();
    assert_eq!(after,before,"actual owned process death must not expose uncommitted changes or discard committed metadata");
    println!("actual independent DB after owned child kill={after:?}");
    // Explicit controlled fixture follow-up only after the actual child
    // wait; no recovered native permission, no automatic action retry.
    let mut reopen=Store::reopen(&dir).unwrap();
    match mode{
        "insert-uncommitted"=>{
            let actual=reopen.tick(&active).unwrap();
            assert_eq!(actual.inserted,1);assert!(actual.terminal);
            assert!(reopen.tick(&active).is_err());
            let (row,events)=Store::inspect(&dir,id).unwrap();
            assert_eq!((row.next_ordinal,events.len(),events[0].ordinal),(2,1,1));
        },
        "insert-committed"=>{
            assert!(reopen.tick(&active).is_err());
            assert_eq!(Store::inspect(&dir,id).unwrap(),after);
        },
        "consume-uncommitted"=>{
            let fresh=Owner::synthetic();
            let offer=reopen.offer(id,1,&binding(),&fresh).unwrap().unwrap();
            assert!(reopen.consume(&offer,&fresh,&binding()).unwrap());
            assert!(!reopen.consume(&offer,&fresh,&binding()).unwrap());
        },
        "consume-committed"=>{
            assert!(reopen.offer(id,1,&binding(),&Owner::synthetic()).unwrap().is_none());
            assert_eq!(Store::inspect(&dir,id).unwrap(),after);
        },
        _=>unreachable!(),
    }
    let final_rows=Store::inspect(&dir,id).unwrap();
    assert_eq!(final_rows.0.state,"exhausted");
    assert_eq!(final_rows.1.len(),1);
    assert_eq!((final_rows.0.next_ordinal,final_rows.1[0].ordinal),(2,1));
    assert!(final_rows.1[0].observed_ms>=final_rows.1[0].due_ms);
    let r=&final_rows.1[0];
    let expected_kind=if r.due_ms<=active.activated_ms||r.observed_ms-r.due_ms>DUE_GRACE_MS{"missed"}else{"due"};
    assert_eq!(r.kind,expected_kind);
    if mode.starts_with("consume"){assert_eq!(final_rows.1[0].state,"consumed");}
    else{assert_eq!(final_rows.1[0].state,"pending");}
    println!("actual owned child process recovery {mode}, final SQL={final_rows:?}");
}

#[test] fn actual_owned_child_uncommitted_due_rolls_back(){process_case("insert-uncommitted");}
#[test] fn actual_owned_child_committed_due_survives_and_no_duplicate(){process_case("insert-committed");}
#[test] fn actual_owned_child_uncommitted_consume_rolls_back(){process_case("consume-uncommitted");}
#[test] fn actual_owned_child_committed_consume_survives_unknown_ack(){process_case("consume-committed");}

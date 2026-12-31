//! Reconstructed isolated local HTTP adapter, not an app/native registration.
//! Its only output is an authenticated bounded event-ID notice. A rejection
//! can discard a known small frame solely to finish the fixed HTTP response.
use serde::Deserialize;
use std::{
    collections::{HashSet,VecDeque},
    io,
    net::{Ipv4Addr,SocketAddr},
    sync::{Arc,Mutex},
    time::Duration,
};
use subtle::ConstantTimeEq;
use tokio::{
    io::{AsyncReadExt,AsyncWriteExt},
    net::{TcpListener,TcpStream},
    task::JoinHandle,
    time::{self,Instant},
};
use uuid::{Uuid,Variant};

pub const EVENT_PATH:&str="/v1/workflow-events";
pub(crate) const MAX_PENDING:usize=8;
pub(crate) const MAX_ACCEPTED:usize=64;
const HEADER_CAP:usize=2048;
const BODY_CAP:usize=128;
const REQUEST_DEADLINE:Duration=Duration::from_millis(750);
const REJECT_DRAIN_GRACE:Duration=Duration::from_millis(75);
const MIN_EVENT_GAP:Duration=Duration::from_millis(200);

#[derive(Clone,Debug,PartialEq,Eq)]
pub struct PresetBinding {
    pub name:String,
    pub diagram_sha256:[u8;32],
}
impl PresetBinding {
    pub(crate) fn valid(&self)->bool {
        !self.name.is_empty() && self.name.trim()==self.name && self.name.len()<=60 &&
        self.name.bytes().all(|c|c.is_ascii_alphanumeric()||b" -_.".contains(&c))
    }
}
#[derive(Clone,Debug)]
pub(crate) struct Notice {
    pub id:Uuid,
    pub binding:PresetBinding,
    pub accepted_ms:i64,
}
struct Queue {
    active:bool,
    accepted:HashSet<Uuid>,
    pending:VecDeque<Notice>,
    last:Option<Instant>,
}
struct Session {
    owner:Uuid,
    binding:PresetBinding,
    expires:Instant,
    queue:Mutex<Queue>,
}
impl Session {
    fn retire(&self) {
        if let Ok(mut q)=self.queue.lock() {
            q.active=false;
            q.pending.clear();
            q.accepted.clear();
        }
    }
    fn accept(&self,id:Uuid)->u16 {
        let Ok(mut q)=self.queue.lock() else { return 503; };
        // Time and gate checked in the actual acceptance critical section.
        let now=Instant::now();
        if !q.active||now>=self.expires {return 410;}
        if q.accepted.contains(&id) {return 409;}
        if q.pending.len()>=MAX_PENDING || q.accepted.len()>=MAX_ACCEPTED ||
            q.last.is_some_and(|last|now.duration_since(last)<MIN_EVENT_GAP) {return 429;}
        let Ok(accepted_ms)=crate::wall_ms() else {return 503;};
        if Instant::now()>=self.expires {return 410;}
        q.accepted.insert(id);
        q.pending.push_back(Notice{id,binding:self.binding.clone(),accepted_ms});
        q.last=Some(now);
        202
    }
}

pub(crate) struct AdapterSetup {pub address:SocketAddr,bearer:Option<String>}
impl AdapterSetup{pub(crate) fn take_bearer(&mut self)->Option<String>{self.bearer.take()}}
pub(crate) struct Adapter {state:Arc<Session>,task:Option<JoinHandle<()>>}
impl Adapter {
    pub(crate) async fn arm_fixture(owner:Uuid,binding:PresetBinding,expires:Instant)->io::Result<(Self,AdapterSetup)> {
        if owner.is_nil()||!binding.valid()||expires<=Instant::now()||expires>Instant::now()+Duration::from_secs(30) {
            return Err(io::Error::new(io::ErrorKind::InvalidInput,"invalid synthetic fixture configuration"));
        }
        let socket=TcpListener::bind((Ipv4Addr::LOCALHOST,0)).await?;
        let address=socket.local_addr()?;
        // OS-random v4 UUIDs; token is not a URI or persisted value.
        let bearer=format!("{}{}{}",Uuid::new_v4().simple(),Uuid::new_v4().simple(),Uuid::new_v4().simple());
        let secret=bearer.as_bytes().to_vec();
        let state=Arc::new(Session{owner,binding,expires,
            queue:Mutex::new(Queue{active:true,accepted:HashSet::new(),pending:VecDeque::new(),last:None})});
        let live=state.clone();
        let task=tokio::spawn(async move{
            let work=async {
                let mut period=Instant::now();let mut admitted=0usize;
                loop{
                    let Ok((mut stream,peer))=socket.accept().await else{break;};
                    let now=Instant::now();
                    if now.duration_since(period)>=Duration::from_secs(1){period=now;admitted=0;}
                    if admitted>=32 {drop(stream);time::sleep_until(period+Duration::from_secs(1)).await;continue;}
                    if !peer.ip().is_loopback(){drop(stream);continue;}
                    admitted+=1;
                    // Exactly one active request; same overall deadline
                    // includes the optional short rejected-frame discard.
                    let request=async {
                        let status=match receive(&mut stream,address,&secret).await {
                            Ok(id)=>live.accept(id),Err(status)=>status,
                        };
                        let reason=match status {
                            202=>"Accepted",403=>"Forbidden",404=>"Not Found",409=>"Conflict",
                            410=>"Gone",413=>"Payload Too Large",429=>"Too Many Requests",
                            503=>"Unavailable",_=>"Bad Request",
                        };
                        let reply=format!("HTTP/1.1 {status} {reason}\r\nContent-Length: 0\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n");
                        if stream.write_all(reply.as_bytes()).await.is_ok() {
                            // Best effort only, not proof of listener closure.
                            let _=stream.shutdown().await;
                        }
                    };
                    let _=time::timeout(REQUEST_DEADLINE,request).await;
                }
            };
            tokio::select!{_=time::sleep_until(live.expires)=>{},_=work=>{}}
            live.retire();
        });
        Ok((Self{state,task:Some(task)},AdapterSetup{address,bearer:Some(bearer)}))
    }
    pub(crate) fn drain(&self,owner:Uuid)->Result<Vec<Notice>,String>{
        if self.state.owner!=owner{return Err("fixture socket owner mismatch".into());}
        let Ok(mut q)=self.state.queue.lock() else{return Err("fixture socket state unavailable".into());};
        if !q.active||Instant::now()>=self.state.expires{return Err("fixture socket no longer active".into());}
        Ok(q.pending.drain(..).collect())
    }
    pub(crate) async fn revoke(&mut self,owner:Uuid)->bool {
        if self.state.owner!=owner{return false;}
        self.state.retire();
        if let Some(task)=self.task.take(){
            task.abort();
            match task.await{Ok(())=>{},Err(e) if e.is_cancelled()=>{},Err(_)=>return false}
        }
        true
    }
}
impl Drop for Adapter {
    fn drop(&mut self){self.state.retire();if let Some(task)=self.task.take(){task.abort();}}
}

fn content_length(raw:&[u8])->Result<usize,u16>{
    let text=std::str::from_utf8(raw).map_err(|_|400u16)?;
    if text.is_empty()||text.len()>3||text.starts_with('0')||!text.bytes().all(|b|b.is_ascii_digit()){return Err(400);}
    let len=text.parse::<usize>().map_err(|_|400u16)?;
    if len>BODY_CAP{return Err(413);}
    Ok(len)
}

fn canonical_head(bytes:&[u8],head:usize)->bool{
    let header=&bytes[..head];
    header.ends_with(b"\r\n\r\n")&&header.iter().enumerate().all(|(i,&b)|match b{
        b'\r'=>header.get(i+1)==Some(&b'\n'),
        b'\n'=>i>0&&header[i-1]==b'\r',
        _=>true,
    })
}
fn inspect_header(bytes:&[u8],address:SocketAddr,secret:&[u8])->Result<Option<(usize,usize)>,u16>{
    let mut headers=[httparse::EMPTY_HEADER;16];
    let mut req=httparse::Request::new(&mut headers);
    let head=match req.parse(bytes).map_err(|_|400u16)?{httparse::Status::Partial=>return Ok(None),httparse::Status::Complete(n)=>n};
    if head>HEADER_CAP{return Err(413);}
    if !canonical_head(bytes,head){return Err(400);}
    if req.version!=Some(1)||req.method!=Some("POST")||req.path!=Some(EVENT_PATH){return Err(404);}
    let mut seen=HashSet::new();let mut host=false;let mut auth=false;let mut json=false;let mut len=None;
    for h in req.headers.iter() {
        let name=h.name.to_ascii_lowercase();
        if !seen.insert(name.clone()){return Err(400);}
        match name.as_str(){
            "host"=>host=h.value==address.to_string().as_bytes(),
            "authorization"=>auth=h.value.strip_prefix(b"Bearer ").is_some_and(|key|key.len()==secret.len()&&bool::from(key.ct_eq(secret))),
            "content-type"=>json=h.value.eq_ignore_ascii_case(b"application/json"),
            "content-length"=>len=Some(content_length(h.value)?),
            "user-agent"|"accept"|"connection"|"accept-encoding"=>{},
            // Origin, cookie, TE, proxy and all other headers are denied.
            _=>return Err(403),
        }
    }
    if !host||!auth{return Err(403);}
    if !json{return Err(400);}
    Ok(Some((head,len.ok_or(400u16)?)))
}

/// Refusal transport only: a separate httparse pass identifies the exact
/// *remaining bytes*, never an accepted request. No arbitrary drainage on
/// partial/malformed/oversized/ambiguous frames or another route.
fn rejected_frame_remaining(bytes:&[u8])->Option<usize>{
    let mut headers=[httparse::EMPTY_HEADER;16];
    let mut req=httparse::Request::new(&mut headers);
    let head=match req.parse(bytes).ok()?{httparse::Status::Complete(n)=>n,_=>return None};
    if head>HEADER_CAP||!canonical_head(bytes,head)||req.version!=Some(1)||req.method!=Some("POST")||req.path!=Some(EVENT_PATH){return None;}
    let mut length=None;
    for h in req.headers.iter(){
        if h.name.eq_ignore_ascii_case("transfer-encoding"){return None;}
        if h.name.eq_ignore_ascii_case("content-length"){
            if length.is_some(){return None;}
            length=Some(content_length(h.value).ok()?);
        }
    }
    head.checked_add(length?)?.checked_sub(bytes.len())
}
async fn finish_rejected_frame(stream:&mut TcpStream,bytes:&[u8]){
    let Some(remaining)=rejected_frame_remaining(bytes)else{return;};
    if remaining==0||remaining>BODY_CAP{return;}
    let mut discarded=[0u8;BODY_CAP];
    // Existing overall 750ms deadline still controls this entire request.
    // Never decode, store, echo/log or use the denied body.
    let _=time::timeout(REJECT_DRAIN_GRACE,stream.read_exact(&mut discarded[..remaining])).await;
    discarded.fill(0);
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields,rename_all="camelCase")]
struct EventEnvelope{event_id:String}
async fn receive(stream:&mut TcpStream,address:SocketAddr,secret:&[u8])->Result<Uuid,u16>{
    let mut bytes=Vec::with_capacity(HEADER_CAP+BODY_CAP);
    let mut buf=[0u8;256];
    let (head,len)=loop{
        let count=stream.read(&mut buf).await.map_err(|_|400u16)?;
        if count==0{return Err(400);}
        bytes.extend_from_slice(&buf[..count]);
        match inspect_header(&bytes,address,secret) {
            Ok(Some(frame))=>break frame,
            Ok(None)=>{if bytes.len()>=HEADER_CAP{return Err(413);}},
            Err(status)=>{
                finish_rejected_frame(stream,&bytes).await;
                return Err(status); // Original strict decision is unchanged.
            }
        }
    };
    if bytes.len()>head+len{return Err(400);}
    let filled=bytes.len();
    bytes.resize(head+len,0);
    stream.read_exact(&mut bytes[filled..]).await.map_err(|_|400u16)?;
    let envelope:EventEnvelope=serde_json::from_slice(&bytes[head..]).map_err(|_|400u16)?;
    let id=Uuid::parse_str(&envelope.event_id).map_err(|_|400u16)?;
    if id.get_version_num()!=4||id.get_variant()!=Variant::RFC4122||id.to_string()!=envelope.event_id{return Err(400);}
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_unambiguous_fixed_bounded_rejected_frame_can_be_discarded(){
        fn frame(head:&str,body:&str)->Vec<u8>{format!("POST {EVENT_PATH} HTTP/1.1\r\n{head}\r\n{body}").into_bytes()}
        assert_eq!(rejected_frame_remaining(&frame("Content-Length: 5\r\n","12")),Some(3));
        assert_eq!(rejected_frame_remaining(&frame("Content-Length: 5\r\n","12345")),Some(0));
        for headers in ["Content-Length: 5\r\nContent-Length: 5\r\n","Content-Length: 5\r\nTransfer-Encoding: chunked\r\n","Content-Length: 129\r\n","Content-Length: 05\r\n","Host: x\r\n"]{
            assert_eq!(rejected_frame_remaining(&frame(headers,"")),None);
        }
        assert_eq!(rejected_frame_remaining(b"POST /wrong HTTP/1.1\r\nContent-Length: 5\r\n\r\n"),None);
        assert_eq!(rejected_frame_remaining(&frame("Content-Length: 5\r\n","123456")),None);
    }
}

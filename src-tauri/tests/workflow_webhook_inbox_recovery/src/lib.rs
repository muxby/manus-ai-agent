//! Reconstructed held QA fixture. Not a product command, scheduler, native
//! authority issuer, review dialog, grant, queue, model, or tool dispatch.
//! Only fixed synthetic owner/preset/event metadata enters this local SQLite
//! inbox. A socket 202 acknowledges bounded transient admission, NOT durable
//! import or consent. An offer consume retires a metadata row, NOT execution.
mod transport;
pub use transport::{PresetBinding, EVENT_PATH};
use transport::{Adapter, Notice, MAX_PENDING};

use rusqlite::{params, Connection, TransactionBehavior};
use std::{
    collections::HashMap, fs, io,
    net::SocketAddr,
    os::unix::fs::{DirBuilderExt, PermissionsExt},
    path::PathBuf,
    sync::Arc,
    time::{Duration,SystemTime,UNIX_EPOCH},
};
use tokio::{sync::{mpsc,oneshot},task::JoinHandle,time::{self,Instant}};
use uuid::Uuid;

const MAX_LEASES:i64=8;
const MAX_ROWS:i64=64;
const OFFER_LIFE:Duration=Duration::from_millis(600);
const CONTROL_DEADLINE:Duration=Duration::from_secs(2);
const PUMP_INTERVAL:Duration=Duration::from_millis(25);
const BUSY_DEADLINE:Duration=Duration::from_secs(1);
const LEASES:&str="CREATE TABLE lease (id TEXT PRIMARY KEY NOT NULL, owner TEXT NOT NULL, preset TEXT NOT NULL, fingerprint BLOB NOT NULL CHECK(length(fingerprint)=32), created_ms INTEGER NOT NULL, expires_ms INTEGER NOT NULL CHECK(expires_ms>created_ms), state TEXT NOT NULL CHECK(state IN ('active','revoked','expired','retired'))) STRICT";
const EVENTS:&str="CREATE TABLE event (lease_id TEXT NOT NULL REFERENCES lease(id), event_id TEXT NOT NULL, accepted_ms INTEGER NOT NULL, imported_ms INTEGER NOT NULL CHECK(imported_ms>=accepted_ms), state TEXT NOT NULL CHECK(state IN ('pending','consumed','revoked','expired','retired')), PRIMARY KEY(lease_id,event_id)) STRICT";
type Result<T>=std::result::Result<T,String>;
fn error(_:rusqlite::Error)->String{"SQLite operation refused".into()}
pub(crate) fn wall_ms()->Result<i64>{
    let t=SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_|"invalid wall clock")?;
    i64::try_from(t.as_millis()).map_err(|_|"wall clock range".into())
}

/// Creates an exclusively fixture-owned private directory and fixed DB path.
/// No user path, configuration, runtime or app profile is opened.
pub struct FixtureDir{path:PathBuf}
impl FixtureDir{
    pub fn new()->io::Result<Self>{
        let path=std::env::temp_dir().join(format!("workflow-inbox-qa-{}",Uuid::new_v4()));
        fs::DirBuilder::new().mode(0o700).create(&path)?;
        Ok(Self{path})
    }
    pub fn db(&self)->PathBuf{self.path.join("fixture.sqlite3")}
    pub fn cleanup(self)->io::Result<()>{
        // This type can only be constructed by exclusive new() above: no
        // caller-supplied path or sweeping other fixture directories.
        fs::remove_dir_all(&self.path)
    }
}
#[derive(Clone)]
pub struct FixtureOwner(Arc<OwnerMarker>);
struct OwnerMarker{ epoch:Uuid }
impl FixtureOwner{
    pub fn synthetic()->Self{Self(Arc::new(OwnerMarker{epoch:Uuid::new_v4()}))}
    fn same(&self,other:&Self)->bool{Arc::ptr_eq(&self.0,&other.0)}
    fn epoch(&self)->Uuid{self.0.epoch}
}
#[derive(Clone,Debug,PartialEq,Eq)]
pub struct EventRow{
    pub id:Uuid,
    pub accepted_ms:i64,
    pub imported_ms:i64,
    pub state:String,
}
#[derive(Clone,Debug,PartialEq,Eq)]
pub struct LeaseRow{
    pub id:Uuid,
    pub binding:PresetBinding,
    pub created_ms:i64,
    pub expires_ms:i64,
    pub state:String,
}
struct Store{db:Connection}
impl Store{
    fn open(dir:&FixtureDir)->Result<Self>{
        let path=dir.db();
        let fresh=!path.exists();
        let mut db=Connection::open(&path).map_err(error)?;
        fs::set_permissions(&path,fs::Permissions::from_mode(0o600)).map_err(|_|"fixture DB permissions")?;
        db.busy_timeout(BUSY_DEADLINE).map_err(error)?;
        db.pragma_update(None,"foreign_keys",true).map_err(error)?;
        db.pragma_update(None,"synchronous","FULL").map_err(error)?;
        if fresh{
            let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(error)?;
            tx.execute_batch(LEASES).map_err(error)?;
            tx.execute_batch(EVENTS).map_err(error)?;
            tx.pragma_update(None,"user_version",1).map_err(error)?;
            tx.commit().map_err(error)?;
        }
        Self::validate(&db)?;
        Ok(Self{db})
    }
    fn validate(db:&Connection)->Result<()>{
        let v:i64=db.pragma_query_value(None,"user_version",|r|r.get(0)).map_err(error)?;
        if v!=1{return Err("unknown fixture schema version".into());}
        let mut q=db.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_autoindex_%' ORDER BY name").map_err(error)?;
        let rows=q.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?))).map_err(error)?
            .collect::<rusqlite::Result<Vec<_>>>().map_err(error)?;
        if rows!=vec![("table".into(),"event".into(),EVENTS.into()),("table".into(),"lease".into(),LEASES.into())]{
            return Err("unknown fixture schema".into());
        }
        let integrity:String=db.pragma_query_value(None,"quick_check",|r|r.get(0)).map_err(error)?;
        if integrity!="ok"{return Err("fixture integrity refused".into());}
        let mut fk=db.prepare("PRAGMA foreign_key_check").map_err(error)?;
        if fk.query([]).map_err(error)?.next().map_err(error)?.is_some(){return Err("fixture relation refused".into());}
        let (leases,active):(i64,i64)=db.query_row("SELECT count(*),coalesce(sum(state='active'),0) FROM lease",[],|r|Ok((r.get(0)?,r.get(1)?))).map_err(error)?;
        let events:i64=db.query_row("SELECT count(*) FROM event",[],|r|r.get(0)).map_err(error)?;
        let invalid:bool=db.query_row("SELECT EXISTS(SELECT 1 FROM event e JOIN lease l ON e.lease_id=l.id WHERE (e.state='pending' AND l.state!='active') OR e.accepted_ms<l.created_ms OR e.imported_ms>=l.expires_ms OR e.imported_ms<e.accepted_ms) OR EXISTS(SELECT 1 FROM lease WHERE owner!='synthetic-owner') OR EXISTS(SELECT 1 FROM event WHERE state='pending' GROUP BY lease_id HAVING count(*)>8)",[],|r|r.get(0)).map_err(error)?;
        if leases>MAX_LEASES||active>1||events>MAX_ROWS||invalid{return Err("fixture row invariants refused".into());}
        Ok(())
    }
    fn arm(&mut self,lease:Uuid,binding:&PresetBinding,created:i64,expires:i64)->Result<()>{
        let tx=self.db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(error)?;
        let (count,active):(i64,i64)=tx.query_row("SELECT count(*),coalesce(sum(state='active'),0) FROM lease",[],|r|Ok((r.get(0)?,r.get(1)?))).map_err(error)?;
        if count>=MAX_LEASES||active!=0{return Err("fixture lease cap or unreconciled active row".into());}
        tx.execute("INSERT INTO lease VALUES(?1,'synthetic-owner',?2,?3,?4,?5,'active')",params![lease.to_string(),binding.name,&binding.diagram_sha256[..],created,expires]).map_err(error)?;
        tx.commit().map_err(error)
    }
    fn exact_active(db:&Connection,lease:Uuid,binding:&PresetBinding)->Result<bool>{
        db.query_row("SELECT EXISTS(SELECT 1 FROM lease WHERE id=?1 AND owner='synthetic-owner' AND preset=?2 AND fingerprint=?3 AND state='active')",params![lease.to_string(),binding.name,&binding.diagram_sha256[..]],|r|r.get(0)).map_err(error)
    }
    fn pending(&self,lease:Uuid)->Result<i64>{
        self.db.query_row("SELECT count(*) FROM event WHERE lease_id=?1 AND state='pending'",[lease.to_string()],|r|r.get(0)).map_err(error)
    }
    fn import(&mut self,lease:Uuid,binding:&PresetBinding,created_ms:i64,expiry_ms:i64,expires:Instant,notices:Vec<Notice>)->Result<()>{
        if notices.is_empty(){return Ok(());}
        if notices.len()>MAX_PENDING{return Err("transient notice cap".into());}
        let tx=self.db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(error)?;
        if !Self::exact_active(&tx,lease,binding)?||Instant::now()>=expires{return Err("lease no longer exact and active".into());}
        let pending:i64=tx.query_row("SELECT count(*) FROM event WHERE lease_id=?1 AND state='pending'",[lease.to_string()],|r|r.get(0)).map_err(error)?;
        let total:i64=tx.query_row("SELECT count(*) FROM event",[],|r|r.get(0)).map_err(error)?;
        let imported_ms=wall_ms()?;
        if pending!=0||total+notices.len() as i64>MAX_ROWS||imported_ms>=expiry_ms{return Err("inbox cap or invalid import time".into());}
        for n in notices{
            if n.binding!=*binding||n.accepted_ms<created_ms||n.accepted_ms>imported_ms||n.accepted_ms>=expiry_ms{return Err("notice binding/time mismatch".into());}
            tx.execute("INSERT INTO event VALUES(?1,?2,?3,?4,'pending')",params![lease.to_string(),n.id.to_string(),n.accepted_ms,imported_ms]).map_err(error)?;
        }
        if Instant::now()>=expires||wall_ms()?>=expiry_ms{return Err("lease elapsed before import commit".into());}
        tx.commit().map_err(error)
    }
    fn is_pending(&self,lease:Uuid,event:Uuid)->Result<bool>{
        self.db.query_row("SELECT EXISTS(SELECT 1 FROM event WHERE lease_id=?1 AND event_id=?2 AND state='pending')",params![lease.to_string(),event.to_string()],|r|r.get(0)).map_err(error)
    }
    fn consume(&mut self,lease:Uuid,binding:&PresetBinding,event:Uuid,offer_cutoff:Instant,lease_cutoff:Instant,expiry_ms:i64,reply:&oneshot::Sender<Result<bool>>)->Result<bool>{
        let tx=self.db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(error)?;
        let usable=||!reply.is_closed()&&Instant::now()<offer_cutoff&&Instant::now()<lease_cutoff;
        if !usable()||wall_ms()?>=expiry_ms||!Self::exact_active(&tx,lease,binding)?{return Ok(false);}
        let n=tx.execute("UPDATE event SET state='consumed' WHERE lease_id=?1 AND event_id=?2 AND state='pending'",params![lease.to_string(),event.to_string()]).map_err(error)?;
        if n>1{return Err("non-unique inbox update".into());}
        if !usable()||wall_ms()?>=expiry_ms{return Ok(false);}
        tx.commit().map_err(error)?;
        // This operation is terminal metadata even if a caller disappears
        // after commit. Never reissue/reenqueue on unknown acknowledgement.
        Ok(n==1)
    }
    fn retire(&mut self,lease:Uuid,binding:&PresetBinding,terminal:&str)->Result<()>{
        if !["revoked","expired","retired"].contains(&terminal){return Err("bad terminal state".into());}
        let tx=self.db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(error)?;
        if !Self::exact_active(&tx,lease,binding)?{return Err("durable lease not active".into());}
        tx.execute("UPDATE event SET state=?1 WHERE lease_id=?2 AND state='pending'",params![terminal,lease.to_string()]).map_err(error)?;
        let n=tx.execute("UPDATE lease SET state=?1 WHERE id=?2 AND state='active'",params![terminal,lease.to_string()]).map_err(error)?;
        if n!=1{return Err("lease transition refused".into());}
        tx.commit().map_err(error)
    }
}

/// Separate read-only SQL inspection connection, independent of actor state.
/// Only tests inspect the fixed synthetic DB generated by FixtureDir.
pub fn inspect(dir:&FixtureDir,lease:Uuid)->Result<(LeaseRow,Vec<EventRow>)>{
    let db=Connection::open_with_flags(dir.db(),rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(error)?;
    db.busy_timeout(BUSY_DEADLINE).map_err(error)?;
    Store::validate(&db)?;
    let (name,digest,created_ms,expires_ms,state):(String,Vec<u8>,i64,i64,String)=db.query_row(
        "SELECT preset,fingerprint,created_ms,expires_ms,state FROM lease WHERE id=?1 AND owner='synthetic-owner'",
        [lease.to_string()],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?))).map_err(error)?;
    let binding=PresetBinding{name,diagram_sha256:digest.try_into().map_err(|_|"fingerprint length")?};
    let mut query=db.prepare("SELECT event_id,accepted_ms,imported_ms,state FROM event WHERE lease_id=?1 ORDER BY accepted_ms,event_id").map_err(error)?;
    let rows=query.query_map([lease.to_string()],|r|Ok((r.get::<_,String>(0)?,r.get::<_,i64>(1)?,r.get::<_,i64>(2)?,r.get::<_,String>(3)?))).map_err(error)?
        .collect::<rusqlite::Result<Vec<_>>>().map_err(error)?.into_iter()
        .map(|(id,accepted_ms,imported_ms,state)|Ok(EventRow{id:Uuid::parse_str(&id).map_err(|_|"bad stored id")?,accepted_ms,imported_ms,state}))
        .collect::<Result<Vec<_>>>()?;
    Ok((LeaseRow{id:lease,binding,created_ms,expires_ms,state},rows))
}

#[derive(Clone,Copy)]
pub struct Offer{ id:Uuid, event:Uuid }
struct OfferRecord{offer:Offer,until:Instant}
enum Command{
    Pending(FixtureOwner,PresetBinding,oneshot::Sender<Result<Vec<Uuid>>>),
    Offer(FixtureOwner,PresetBinding,Uuid,oneshot::Sender<Result<Option<Offer>>>),
    Consume(FixtureOwner,PresetBinding,Offer,oneshot::Sender<Result<bool>>),
    Revoke(FixtureOwner,oneshot::Sender<Result<bool>>),
}
pub struct InboxHandle{tx:mpsc::Sender<Command>}
pub struct Armed{
    pub lease:Uuid,pub address:SocketAddr,pub handle:InboxHandle,
    token:Option<String>, actor:JoinHandle<Result<()>>,
}
impl Armed{
    pub fn take_fixture_bearer(&mut self)->Option<String>{self.token.take()}
    pub async fn joined(self)->Result<()>{
        let Self{mut actor,handle,..}=self;
        drop(handle);
        match time::timeout(Duration::from_secs(4),&mut actor).await{
            Ok(joined)=>joined.map_err(|_|"actor failed")?,
            Err(_)=>{actor.abort();let _=actor.await;Err("actor join timed out; aborted, closure not established".into())}
        }
    }
}
impl InboxHandle{
    async fn response<T>(&self,build:impl FnOnce(oneshot::Sender<Result<T>>)->Command)->Result<T>{
        let (tx,rx)=oneshot::channel();
        self.tx.try_send(build(tx)).map_err(|_|"fixture control queue unavailable")?;
        time::timeout(CONTROL_DEADLINE,rx).await.map_err(|_|"fixture control timed out")?.map_err(|_|"fixture actor retired")?
    }
    pub async fn pending(&self,owner:&FixtureOwner,binding:&PresetBinding)->Result<Vec<Uuid>>{
        self.response(|r|Command::Pending(owner.clone(),binding.clone(),r)).await
    }
    pub async fn offer(&self,owner:&FixtureOwner,binding:&PresetBinding,event:Uuid)->Result<Option<Offer>>{
        self.response(|r|Command::Offer(owner.clone(),binding.clone(),event,r)).await
    }
    pub async fn consume(&self,owner:&FixtureOwner,binding:&PresetBinding,offer:Offer)->Result<bool>{
        self.response(|r|Command::Consume(owner.clone(),binding.clone(),offer,r)).await
    }
    pub async fn revoke(&self,owner:&FixtureOwner)->Result<bool>{
        self.response(|r|Command::Revoke(owner.clone(),r)).await
    }
}
struct Actor{
    store:Store,adapter:Adapter,owner:FixtureOwner,binding:PresetBinding,lease:Uuid,
    created_ms:i64,expiry_ms:i64,expires:Instant,offers:HashMap<Uuid,OfferRecord>,
}
impl Actor{
    fn current(&self,owner:&FixtureOwner,binding:&PresetBinding)->Result<bool>{
        Ok(self.owner.same(owner)&&*binding==self.binding&&Instant::now()<self.expires&&
            wall_ms()?<self.expiry_ms&&Store::exact_active(&self.store.db,self.lease,&self.binding)?)
    }
    async fn retire(&mut self,reason:&str)->Result<()>{
        self.offers.clear();
        // Stop and join the actual socket owner BEFORE potential DB writer
        // contention. A failed SQLite transaction never re-arms this listener.
        if !self.adapter.revoke(self.owner.epoch()).await{return Err("socket owner mismatch".into());}
        self.store.retire(self.lease,&self.binding,reason)
    }
    fn pump(&mut self)->Result<()>{
        if !Store::exact_active(&self.store.db,self.lease,&self.binding)?{return Err("active row no longer exact".into());}
        self.offers.retain(|_,r|Instant::now()<r.until);
        // Keep the transport and durable inbox separately bounded. No drain
        // while pending; accepted transient notices are not a durable ACK.
        if self.store.pending(self.lease)?==0{
            let notices=self.adapter.drain(self.owner.epoch())?;
            self.store.import(self.lease,&self.binding,self.created_ms,self.expiry_ms,self.expires,notices)?;
        }
        Ok(())
    }
    async fn run(mut self,mut rx:mpsc::Receiver<Command>)->Result<()>{
        let mut tick=time::interval(PUMP_INTERVAL);
        tick.set_missed_tick_behavior(time::MissedTickBehavior::Skip);
        loop{
            if Instant::now()>=self.expires||wall_ms().map_or(true,|t|t>=self.expiry_ms){return self.retire("expired").await;}
            tokio::select!{
                biased;
                _=time::sleep_until(self.expires)=>return self.retire("expired").await,
                c=rx.recv()=>match c{
                    None=>return self.retire("retired").await,
                    Some(Command::Revoke(owner,reply))=>{
                        if !self.owner.same(&owner){let _=reply.send(Ok(false));continue;}
                        let result=self.retire("revoked").await;
                        let _=reply.send(result.clone().map(|_|true));
                        return result;
                    },
                    Some(Command::Pending(owner,binding,reply))=>{
                        let result=(||{
                            if !self.current(&owner,&binding)?{return Err("fixture owner/binding not current".into());}
                            let mut q=self.store.db.prepare("SELECT event_id FROM event WHERE lease_id=?1 AND state='pending' ORDER BY accepted_ms,event_id").map_err(error)?;
                            let rows=q.query_map([self.lease.to_string()],|r|r.get::<_,String>(0)).map_err(error)?
                                .collect::<rusqlite::Result<Vec<_>>>().map_err(error)?;
                            rows.into_iter().map(|s|Uuid::parse_str(&s).map_err(|_|"invalid stored event".into())).collect::<Result<Vec<_>>>()
                        })();let _=reply.send(result);
                    },
                    Some(Command::Offer(owner,binding,event,reply))=>{
                        let result=(||{
                            if reply.is_closed()||!self.current(&owner,&binding)?||!self.store.is_pending(self.lease,event)?{return Ok(None);}
                            self.offers.retain(|_,r|Instant::now()<r.until);
                            if self.offers.len()>=MAX_PENDING||self.offers.contains_key(&event){return Ok(None);}
                            let offer=Offer{id:Uuid::new_v4(),event};
                            self.offers.insert(event,OfferRecord{offer,until:(Instant::now()+OFFER_LIFE).min(self.expires)});
                            Ok(Some(offer))
                        })();let _=reply.send(result);
                    },
                    Some(Command::Consume(owner,binding,offer,reply))=>{
                        let result=(||{
                            if !self.current(&owner,&binding)?{return Ok(false);}
                            let Some(r)=self.offers.get(&offer.event) else{return Ok(false);};
                            if r.offer.id!=offer.id{return Ok(false);}
                            // Exact attempt only; one-use even on denial/error.
                            let until=r.until;self.offers.remove(&offer.event);
                            self.store.consume(self.lease,&self.binding,offer.event,until,self.expires,self.expiry_ms,&reply)
                        })();
                        let failed=result.is_err();let _=reply.send(result);
                        if failed{let _=self.retire("retired").await;return Err("fixture consume failed; listener retired".into());}
                    }
                },
                _=tick.tick()=>{
                    if self.pump().is_err(){
                        if Instant::now()>=self.expires||wall_ms().map_or(false,|t|t>=self.expiry_ms){return self.retire("expired").await;}
                        let _=self.retire("retired").await;
                        return Err("fixture import failed; listener retired".into());
                    }
                }
            }
        }
    }
}

pub async fn arm(dir:&FixtureDir,owner:FixtureOwner,binding:PresetBinding,duration:Duration)->Result<Armed>{
    if !binding.valid()||duration<Duration::from_secs(1)||duration>Duration::from_secs(30){return Err("invalid fixture lease".into());}
    let mut store=Store::open(dir)?;
    let lease=Uuid::new_v4();
    let created_ms=wall_ms()?;
    let expiry_ms=created_ms.checked_add(i64::try_from(duration.as_millis()).map_err(|_|"duration range")?).ok_or("expiry range")?;
    let expires=Instant::now()+duration;
    store.arm(lease,&binding,created_ms,expiry_ms)?;
    // Binding failure leaves an inert/unreconciled lease; no reopening it.
    let (adapter,mut setup)=Adapter::arm_fixture(owner.epoch(),binding.clone(),expires).await.map_err(|_|"fixture socket arm failed")?;
    let token=setup.take_bearer();
    let (tx,rx)=mpsc::channel(8);
    let actor=tokio::spawn(Actor{store,adapter,owner,binding,lease,created_ms,expiry_ms,expires,offers:HashMap::new()}.run(rx));
    Ok(Armed{lease,address:setup.address,token,handle:InboxHandle{tx},actor})
}

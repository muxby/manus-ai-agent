use crate::fixture::FixtureDir;
use rusqlite::{params,Connection,OpenFlags,Transaction,TransactionBehavior};
use std::{fs,os::unix::fs::PermissionsExt,sync::Arc,time::{Duration,Instant,SystemTime,UNIX_EPOCH}};
use uuid::Uuid;

pub(crate) type Result<T>=std::result::Result<T,String>;
pub(crate) const DUE_GRACE_MS:i64=250;
pub(crate) const MAX_SCHEDULES:i64=8;
pub(crate) const MAX_RECEIPTS:i64=64;
pub(crate) const MAX_RUNS:i64=8;
const DB_BUSY:Duration=Duration::from_secs(1);
const OFFER_LIFE:Duration=Duration::from_millis(600);
const SCHEDULE:&str="CREATE TABLE schedule (id TEXT PRIMARY KEY NOT NULL, owner TEXT NOT NULL CHECK(owner='synthetic-owner'), preset TEXT NOT NULL, fingerprint BLOB NOT NULL CHECK(length(fingerprint)=32), created_ms INTEGER NOT NULL, first_due_ms INTEGER NOT NULL CHECK(first_due_ms>created_ms), interval_ms INTEGER NOT NULL CHECK(interval_ms BETWEEN 250 AND 10000), expires_ms INTEGER NOT NULL CHECK(expires_ms>first_due_ms), max_runs INTEGER NOT NULL CHECK(max_runs BETWEEN 1 AND 8), next_ordinal INTEGER NOT NULL CHECK(next_ordinal BETWEEN 1 AND max_runs+1), state TEXT NOT NULL CHECK(state IN ('paused','running','exhausted','revoked','expired')), active_epoch TEXT, activated_ms INTEGER, CHECK(first_due_ms+(max_runs-1)*interval_ms<expires_ms), CHECK((state='running' AND active_epoch IS NOT NULL AND activated_ms IS NOT NULL) OR (state!='running' AND active_epoch IS NULL AND activated_ms IS NULL))) STRICT";
const RECEIPT:&str="CREATE TABLE receipt (schedule_id TEXT NOT NULL REFERENCES schedule(id), ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 1 AND 8), due_ms INTEGER NOT NULL, observed_ms INTEGER NOT NULL CHECK(observed_ms>=due_ms), kind TEXT NOT NULL CHECK(kind IN ('due','missed')), state TEXT NOT NULL CHECK(state IN ('pending','consumed','revoked','expired')), PRIMARY KEY(schedule_id,ordinal)) STRICT";
fn sql(_:rusqlite::Error)->String{"SQLite operation refused".into()}
pub(crate) fn wall_ms()->Result<i64>{
    let now=SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_|"invalid wall clock")?;
    i64::try_from(now.as_millis()).map_err(|_|"wall clock range".into())
}
fn millis(d:Duration)->Result<i64>{i64::try_from(d.as_millis()).map_err(|_|"duration range".into())}
fn parse_id(s:String)->Result<Uuid>{Uuid::parse_str(&s).map_err(|_|"invalid stored synthetic ID".into())}

#[derive(Clone,Debug,PartialEq,Eq)]
pub(crate) struct Binding{pub preset:String,pub fingerprint:[u8;32]}
impl Binding{
    fn valid(&self)->bool{
        !self.preset.is_empty()&&self.preset.trim()==self.preset&&self.preset.len()<=60&&
            self.preset.bytes().all(|b|b.is_ascii_alphanumeric()||b" -_.".contains(&b))
    }
}
/// Synthetic same-label identity only, not a native trusted user or consent.
#[derive(Clone)]
pub(crate) struct Owner(Arc<()>);
impl Owner{
    pub(crate) fn synthetic()->Self{Self(Arc::new(()))}
    pub(crate) fn same(&self,other:&Self)->bool{Arc::ptr_eq(&self.0,&other.0)}
}
pub(crate) struct Spec{
    pub binding:Binding,pub first_after:Duration,pub every:Duration,pub horizon:Duration,pub max_runs:i64,
}
#[derive(Clone,Debug,PartialEq,Eq)]
pub(crate) struct ScheduleRow{
    pub id:Uuid,pub binding:Binding,pub created_ms:i64,pub first_due_ms:i64,pub interval_ms:i64,
    pub expires_ms:i64,pub max_runs:i64,pub next_ordinal:i64,pub state:String,
    pub active_epoch:Option<Uuid>,pub activated_ms:Option<i64>,
}
#[derive(Clone,Debug,PartialEq,Eq)]
pub(crate) struct ReceiptRow{
    pub ordinal:i64,pub due_ms:i64,pub observed_ms:i64,pub kind:String,pub state:String,
}
#[derive(Clone)]
pub(crate) struct Active{
    pub id:Uuid,pub binding:Binding,pub epoch:Uuid,pub activated_ms:i64,pub expires_ms:i64,
}
#[derive(Debug,PartialEq,Eq)]
pub(crate) struct Tick{pub inserted:usize,pub terminal:bool}
pub(crate) struct Offer{schedule:Uuid,ordinal:i64,binding:Binding,owner:Owner,until:Instant}
pub(crate) struct Store{db:Connection}
impl Store{
    pub(crate) fn create(fixture:&FixtureDir)->Result<Self>{
        if fixture.db().exists(){return Err("fixture DB already exists".into());}
        let mut db=Connection::open(fixture.db()).map_err(sql)?;
        fs::set_permissions(fixture.db(),fs::Permissions::from_mode(0o600)).map_err(|_|"fixture DB mode")?;
        Self::configure(&db)?;
        let tx=db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(sql)?;
        tx.execute_batch(SCHEDULE).map_err(sql)?;
        tx.execute_batch(RECEIPT).map_err(sql)?;
        tx.pragma_update(None,"user_version",1).map_err(sql)?;
        tx.commit().map_err(sql)?;
        Self::validate(&db)?;
        Ok(Self{db})
    }
    pub(crate) fn reopen(fixture:&FixtureDir)->Result<Self>{
        let db=Connection::open_with_flags(fixture.db(),OpenFlags::SQLITE_OPEN_READ_WRITE).map_err(sql)?;
        Self::configure(&db)?;
        Self::validate(&db)?;
        Ok(Self{db})
    }
    fn configure(db:&Connection)->Result<()>{
        db.busy_timeout(DB_BUSY).map_err(sql)?;
        db.pragma_update(None,"foreign_keys",true).map_err(sql)?;
        db.pragma_update(None,"synchronous","FULL").map_err(sql)?;
        let journal:String=db.pragma_query_value(None,"journal_mode",|r|r.get(0)).map_err(sql)?;
        if journal!="delete"{return Err("unexpected synthetic journal mode".into());}
        Ok(())
    }
    fn validate(db:&Connection)->Result<()>{
        let v:i64=db.pragma_query_value(None,"user_version",|r|r.get(0)).map_err(sql)?;
        if v!=1{return Err("unknown fixture schema version".into());}
        let mut q=db.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_autoindex_*' ORDER BY name").map_err(sql)?;
        let actual=q.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?))).map_err(sql)?
            .collect::<rusqlite::Result<Vec<_>>>().map_err(sql)?;
        let expected=vec![("table".to_owned(),"receipt".to_owned(),RECEIPT.to_owned()),("table".to_owned(),"schedule".to_owned(),SCHEDULE.to_owned())];
        if actual!=expected{return Err("unknown fixture schema".into());}
        let check:String=db.pragma_query_value(None,"quick_check",|r|r.get(0)).map_err(sql)?;
        if check!="ok"{return Err("fixture integrity refused".into());}
        let mut fk=db.prepare("PRAGMA foreign_key_check").map_err(sql)?;
        if fk.query([]).map_err(sql)?.next().map_err(sql)?.is_some(){return Err("fixture relation refused".into());}
        let schedules:i64=db.query_row("SELECT count(*) FROM schedule",[],|r|r.get(0)).map_err(sql)?;
        let receipts:i64=db.query_row("SELECT count(*) FROM receipt",[],|r|r.get(0)).map_err(sql)?;
        let invalid:bool=db.query_row(
            "SELECT EXISTS(SELECT 1 FROM schedule s WHERE s.next_ordinal-1!=(SELECT count(*) FROM receipt r WHERE r.schedule_id=s.id)) OR EXISTS(SELECT 1 FROM receipt r JOIN schedule s ON r.schedule_id=s.id WHERE r.ordinal>=s.next_ordinal OR r.ordinal>s.max_runs OR r.due_ms!=s.first_due_ms+(r.ordinal-1)*s.interval_ms OR r.observed_ms>=s.expires_ms OR r.observed_ms<r.due_ms OR (r.kind='due' AND r.observed_ms-r.due_ms>250) OR (r.state='pending' AND s.state IN ('revoked','expired')))",[],|r|r.get(0)).map_err(sql)?;
        if schedules>MAX_SCHEDULES||receipts>MAX_RECEIPTS||invalid{return Err("fixture row invariants refused".into());}
        Ok(())
    }
    fn row(db:&Connection,id:Uuid)->Result<ScheduleRow>{
        let (preset,digest,created_ms,first_due_ms,interval_ms,expires_ms,max_runs,next_ordinal,state,epoch,activated_ms):
            (String,Vec<u8>,i64,i64,i64,i64,i64,i64,String,Option<String>,Option<i64>)=
            db.query_row("SELECT preset,fingerprint,created_ms,first_due_ms,interval_ms,expires_ms,max_runs,next_ordinal,state,active_epoch,activated_ms FROM schedule WHERE id=?1 AND owner='synthetic-owner'",[id.to_string()],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?,r.get(6)?,r.get(7)?,r.get(8)?,r.get(9)?,r.get(10)?))).map_err(sql)?;
        Ok(ScheduleRow{id,binding:Binding{preset,fingerprint:digest.try_into().map_err(|_|"fingerprint length")?},created_ms,first_due_ms,interval_ms,expires_ms,max_runs,next_ordinal,state,active_epoch:epoch.map(parse_id).transpose()?,activated_ms})
    }
    pub(crate) fn insert_schedule(&mut self,spec:Spec)->Result<Uuid>{
        let first=millis(spec.first_after)?;let interval=millis(spec.every)?;let horizon=millis(spec.horizon)?;
        if !spec.binding.valid()||!(250..=10000).contains(&first)||!(250..=10000).contains(&interval)||
            !(1..=MAX_RUNS).contains(&spec.max_runs)||horizon>30000||
            first+(spec.max_runs-1)*interval>=horizon{return Err("invalid bounded fixture schedule".into());}
        let tx=self.db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(sql)?;
        let count:i64=tx.query_row("SELECT count(*) FROM schedule",[],|r|r.get(0)).map_err(sql)?;
        if count>=MAX_SCHEDULES{return Err("fixture schedule cap".into());}
        let now=wall_ms()?;
        let first_due=now.checked_add(first).ok_or("first due range")?;
        let expires=now.checked_add(horizon).ok_or("expiry range")?;
        let id=Uuid::new_v4();
        tx.execute("INSERT INTO schedule VALUES(?1,'synthetic-owner',?2,?3,?4,?5,?6,?7,?8,1,'paused',NULL,NULL)",params![id.to_string(),spec.binding.preset,&spec.binding.fingerprint[..],now,first_due,interval,expires,spec.max_runs]).map_err(sql)?;
        tx.commit().map_err(sql)?;
        Ok(id)
    }
    pub(crate) fn activate(&mut self,id:Uuid,binding:&Binding)->Result<Active>{
        let tx=self.db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(sql)?;
        let row=Self::row(&tx,id)?;
        let now=wall_ms()?;
        if row.binding!=*binding||row.state!="paused"||now<row.created_ms||now>=row.expires_ms||row.next_ordinal>row.max_runs{
            return Err("fixture activation refused: exact paused revision required".into());
        }
        let epoch=Uuid::new_v4();
        let n=tx.execute("UPDATE schedule SET state='running',active_epoch=?1,activated_ms=?2 WHERE id=?3 AND state='paused' AND next_ordinal=?4",params![epoch.to_string(),now,id.to_string(),row.next_ordinal]).map_err(sql)?;
        if n!=1{return Err("activation CAS refused".into());}
        tx.commit().map_err(sql)?;
        Ok(Active{id,binding:binding.clone(),epoch,activated_ms:now,expires_ms:row.expires_ms})
    }
    fn exact_active(db:&Connection,active:&Active)->Result<ScheduleRow>{
        let row=Self::row(db,active.id)?;
        if row.binding!=active.binding||row.state!="running"||row.active_epoch!=Some(active.epoch)||
            row.activated_ms!=Some(active.activated_ms)||row.expires_ms!=active.expires_ms{return Err("exact active fixture epoch refused".into());}
        Ok(row)
    }
    /// Test child derives only an existing synthetic DB epoch for its exact
    /// transaction. Not a native capability, real owner or restart grant.
    pub(crate) fn exact_fixture_epoch(&self,id:Uuid,epoch:Uuid,binding:&Binding)->Result<Active>{
        let row=Self::row(&self.db,id)?;
        let active=Active{id,binding:binding.clone(),epoch,activated_ms:row.activated_ms.ok_or("no synthetic activation")?,expires_ms:row.expires_ms};
        Self::exact_active(&self.db,&active)?;
        Ok(active)
    }
    pub(crate) fn begin(&mut self)->Result<Transaction<'_>>{
        self.db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(sql)
    }
    pub(crate) fn tick(&mut self,active:&Active)->Result<Tick>{
        let tx=self.begin()?;
        let report=Self::tick_tx(&tx,active)?;
        tx.commit().map_err(sql)?;
        Ok(report)
    }
    /// Same real transaction used by host timer and owned child proof. The
    /// actual wall time is sampled only after the immediate writer starts.
    pub(crate) fn tick_tx(tx:&Transaction<'_>,active:&Active)->Result<Tick>{
        let row=Self::exact_active(tx,active)?;
        let now=wall_ms()?;
        let last:Option<i64>=tx.query_row("SELECT max(observed_ms) FROM receipt WHERE schedule_id=?1",[active.id.to_string()],|r|r.get(0)).map_err(sql)?;
        if now<active.activated_ms||last.is_some_and(|previous|now<previous){return Err("wall clock moved backwards".into());}
        if now>=row.expires_ms{
            Self::transition_tx(tx,active,"expired")?;
            return Ok(Tick{inserted:0,terminal:true});
        }
        let mut ordinal=row.next_ordinal;
        let mut due_rows=Vec::new();
        while ordinal<=row.max_runs{
            let due=row.first_due_ms+(ordinal-1)*row.interval_ms;
            if due>now{break;}
            // Only receipts for actual elapsed wall due times. Explicit
            // resume treats all already-elapsed ordinals as missed.
            let kind=if due<=active.activated_ms||now-due>DUE_GRACE_MS{"missed"}else{"due"};
            due_rows.push((ordinal,due,kind));
            ordinal+=1;
        }
        if due_rows.is_empty(){return Ok(Tick{inserted:0,terminal:false});}
        let total:i64=tx.query_row("SELECT count(*) FROM receipt",[],|r|r.get(0)).map_err(sql)?;
        if total+due_rows.len() as i64>MAX_RECEIPTS{return Err("fixture receipt cap".into());}
        for (ord,due,kind) in &due_rows{
            tx.execute("INSERT INTO receipt VALUES(?1,?2,?3,?4,?5,'pending')",params![active.id.to_string(),ord,due,now,kind]).map_err(sql)?;
        }
        let exhausted=ordinal==row.max_runs+1;
        let n=if exhausted{
            tx.execute("UPDATE schedule SET next_ordinal=?1,state='exhausted',active_epoch=NULL,activated_ms=NULL WHERE id=?2 AND next_ordinal=?3 AND state='running' AND active_epoch=?4",params![ordinal,active.id.to_string(),row.next_ordinal,active.epoch.to_string()]).map_err(sql)?
        }else{
            tx.execute("UPDATE schedule SET next_ordinal=?1 WHERE id=?2 AND next_ordinal=?3 AND state='running' AND active_epoch=?4",params![ordinal,active.id.to_string(),row.next_ordinal,active.epoch.to_string()]).map_err(sql)?
        };
        if n!=1{return Err("fixture ordinal CAS refused".into());}
        if wall_ms()?>=row.expires_ms{return Err("lease elapsed before receipt commit".into());}
        Ok(Tick{inserted:due_rows.len(),terminal:exhausted})
    }
    fn transition_tx(tx:&Transaction<'_>,active:&Active,state:&str)->Result<()>{
        if !["paused","revoked","expired"].contains(&state){return Err("invalid terminal fixture state".into());}
        Self::exact_active(tx,active)?;
        if state!="paused"{
            tx.execute("UPDATE receipt SET state=?1 WHERE schedule_id=?2 AND state='pending'",params![state,active.id.to_string()]).map_err(sql)?;
        }
        let n=tx.execute("UPDATE schedule SET state=?1,active_epoch=NULL,activated_ms=NULL WHERE id=?2 AND state='running' AND active_epoch=?3",params![state,active.id.to_string(),active.epoch.to_string()]).map_err(sql)?;
        if n!=1{return Err("fixture terminal CAS refused".into());}
        Ok(())
    }
    pub(crate) fn transition(&mut self,active:&Active,state:&str)->Result<()>{
        let tx=self.begin()?;
        Self::transition_tx(&tx,active,state)?;
        tx.commit().map_err(sql)
    }
    pub(crate) fn offer(&self,id:Uuid,ordinal:i64,binding:&Binding,owner:&Owner)->Result<Option<Offer>>{
        let row=Self::row(&self.db,id)?;
        if row.binding!=*binding||["revoked","expired"].contains(&row.state.as_str())||wall_ms()?>=row.expires_ms{return Ok(None);}
        let pending:bool=self.db.query_row("SELECT EXISTS(SELECT 1 FROM receipt WHERE schedule_id=?1 AND ordinal=?2 AND state='pending')",params![id.to_string(),ordinal],|r|r.get(0)).map_err(sql)?;
        Ok(pending.then(||Offer{schedule:id,ordinal,binding:binding.clone(),owner:owner.clone(),until:Instant::now()+OFFER_LIFE}))
    }
    /// An inert local receipt acknowledgement only, never permission or queue.
    pub(crate) fn consume(&mut self,offer:&Offer,owner:&Owner,binding:&Binding)->Result<bool>{
        let tx=self.begin()?;
        let accepted=Self::consume_tx(&tx,offer,owner,binding)?;
        tx.commit().map_err(sql)?;
        Ok(accepted)
    }
    pub(crate) fn consume_tx(tx:&Transaction<'_>,offer:&Offer,owner:&Owner,binding:&Binding)->Result<bool>{
        if !offer.owner.same(owner)||offer.binding!=*binding||Instant::now()>=offer.until{return Ok(false);}
        let row=Self::row(tx,offer.schedule)?;
        if row.binding!=*binding||["revoked","expired"].contains(&row.state.as_str())||wall_ms()?>=row.expires_ms{return Ok(false);}
        let n=tx.execute("UPDATE receipt SET state='consumed' WHERE schedule_id=?1 AND ordinal=?2 AND state='pending'",params![offer.schedule.to_string(),offer.ordinal]).map_err(sql)?;
        if n>1{return Err("nonunique receipt CAS".into());}
        // Roll back (not commit the update) if actual time expired while
        // acquiring/using writer lock. Caller commits only on success.
        if (Instant::now()>=offer.until||wall_ms()?>=row.expires_ms)&&n!=0{return Err("offer/fixture elapsed before CAS commit".into());}
        Ok(n==1)
    }
    pub(crate) fn inspect(fixture:&FixtureDir,id:Uuid)->Result<(ScheduleRow,Vec<ReceiptRow>)>{
        let db=Connection::open_with_flags(fixture.db(),OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(sql)?;
        db.busy_timeout(DB_BUSY).map_err(sql)?;
        Self::validate(&db)?;
        let row=Self::row(&db,id)?;
        let mut q=db.prepare("SELECT ordinal,due_ms,observed_ms,kind,state FROM receipt WHERE schedule_id=?1 ORDER BY ordinal").map_err(sql)?;
        let receipts=q.query_map([id.to_string()],|r|Ok(ReceiptRow{ordinal:r.get(0)?,due_ms:r.get(1)?,observed_ms:r.get(2)?,kind:r.get(3)?,state:r.get(4)?})).map_err(sql)?
            .collect::<rusqlite::Result<Vec<_>>>().map_err(sql)?;
        Ok((row,receipts))
    }
}

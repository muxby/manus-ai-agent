//! Real bounded timer thread for the held synthetic fixture. It records only
//! review-inbox metadata. No application startup hook, OS scheduler, service,
//! provider, model, tool or queue action.
use crate::{fixture::FixtureDir,store::{Active,Binding,Owner,Result,Store,wall_ms}};
use std::{sync::mpsc,thread,time::{Duration,Instant}};
use uuid::Uuid;

const POLL:Duration=Duration::from_millis(20);
const CONTROL_WAIT:Duration=Duration::from_secs(2);
enum Request{
    Stop{owner:Owner,binding:Binding,state:&'static str,reply:mpsc::SyncSender<bool>},
}
enum End{Complete,Stopped(Store,&'static str),Disconnected}
pub(crate) struct Host{
    tx:Option<mpsc::SyncSender<Request>>,
    worker:Option<thread::JoinHandle<Result<End>>>,
    active:Active,
    join_receipt:Option<Result<()>>,
    pub epoch:Uuid,
}
impl Host{
    /// Explicit synthetic fixture start or clean resume only. No stored owner
    /// grant or automatic startup restoration. Running/revoked/expired or
    /// wrong-revision rows refuse the real SQLite activation CAS.
    pub(crate) fn start(dir:&FixtureDir,id:Uuid,owner:Owner,binding:Binding)->Result<Self>{
        let mut store=Store::reopen(dir)?;
        let active=store.activate(id,&binding)?;
        let epoch=active.epoch;
        let worker_active=active.clone();
        let (tx,rx)=mpsc::sync_channel(4);
        let worker=thread::Builder::new().name("synthetic-workflow-timer".into())
            .spawn(move||run(store,worker_active,owner,rx)).map_err(|_|"fixture timer spawn failed")?;
        Ok(Self{tx:Some(tx),worker:Some(worker),active,join_receipt:None,epoch})
    }
    fn control(&mut self,owner:&Owner,binding:&Binding,state:&'static str)->Result<bool>{
        let (reply,read)=mpsc::sync_channel(1);
        let tx=self.tx.as_ref().ok_or("fixture timer gone")?;
        tx.try_send(Request::Stop{owner:owner.clone(),binding:binding.clone(),state,reply})
            .map_err(|_|"fixture timer control unavailable")?;
        if !read.recv_timeout(CONTROL_WAIT).map_err(|_|"fixture timer control timeout or terminal")?{
            return Ok(false);
        }
        self.tx.take();
        let worker=self.worker.take().ok_or("fixture timer join missing")?;
        // Correct control retires and joins the actual timer thread FIRST.
        // Only the returned Store can then perform the terminal transaction.
        // A DB failure leaves an unreconciled running row, never a restored
        // host or hidden permission. A lost reply cannot mint a join receipt.
        let terminal=match worker.join().map_err(|_|"fixture timer panicked")?{
            Ok(End::Stopped(mut store,actual)) if actual==state=>store.transition(&self.active,state),
            _=>Err("fixture timer terminal mismatch".into()),
        };
        self.join_receipt=Some(terminal.clone());
        terminal.map(|_|true)
    }
    pub(crate) fn pause(&mut self,owner:&Owner,binding:&Binding)->Result<bool>{self.control(owner,binding,"paused")}
    pub(crate) fn revoke(&mut self,owner:&Owner,binding:&Binding)->Result<bool>{self.control(owner,binding,"revoked")}
    pub(crate) fn joined(mut self)->Result<()>{
        if let Some(result)=self.join_receipt.take(){return result;}
        self.tx.take();
        let worker=self.worker.take().ok_or("fixture timer join missing")?;
        match worker.join().map_err(|_|"fixture timer panicked")??{
            End::Complete=>Ok(()),
            // Actual disconnection ends timer but is not a clean reviewed
            // pause/revoke or evidence a durable terminal row was written.
            _=>Err("fixture timer disconnected without reviewed terminal".into()),
        }
    }
}
impl Drop for Host{
    fn drop(&mut self){
        // Own worker only. Cleanup is not a joined durable terminal witness.
        self.tx.take();
        if let Some(w)=self.worker.take(){let _=w.join();}
    }
}
fn run(mut store:Store,active:Active,owner:Owner,rx:mpsc::Receiver<Request>)->Result<End>{
    let remaining=active.expires_ms.checked_sub(wall_ms()?).ok_or("fixture timer range")?;
    if remaining<=0{store.transition(&active,"expired")?;return Ok(End::Complete);}
    let hard=Instant::now()+Duration::from_millis((remaining as u64).min(30000));
    loop{
        // Real bounded thread timer; no mocked clock or action dispatch.
        match rx.recv_timeout(POLL){
            Ok(Request::Stop{owner:asked,binding,state,reply})=>{
                if !owner.same(&asked)||binding!=active.binding{
                    let _=reply.send(false);
                    continue;
                }
                let _=reply.send(true);
                return Ok(End::Stopped(store,state));
            },
            Err(mpsc::RecvTimeoutError::Disconnected)=>return Ok(End::Disconnected),
            Err(mpsc::RecvTimeoutError::Timeout)=>{},
        }
        if Instant::now()>=hard{
            // A wall-clock stall/backward shift cannot keep a host alive.
            store.transition(&active,"expired")?;
            return Ok(End::Complete);
        }
        let tick=store.tick(&active)?;
        if tick.terminal{return Ok(End::Complete);}
    }
}

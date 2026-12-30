//! HELD source-only companion to owned_gui_caller core.
//! Intended nested module host_wire; not registered, not executed.
//! Exact fixed MNSC1HST640/MNSC1REQ160 wire from private held host.
//! No ambient data, raw handle adoption, path argument, arbitrary target,
//! library/network transfer, unbounded retry or general process control.
#![cfg(all(windows,test))]

use std::{
    fs::{File, OpenOptions, symlink_metadata},
    io::{Read, Seek, SeekFrom},
    os::windows::fs::{MetadataExt,OpenOptionsExt},
    path::{Component, Prefix},
    time::{Duration,Instant},
};
use sha2::{Digest,Sha256};
use windows::{
    core::{BOOL,HRESULT},
    Win32::{
        Foundation::{FILETIME,HANDLE,ERROR_BROKEN_PIPE},
        Storage::FileSystem::{GetFileType,ReadFile,WriteFile,FILE_TYPE_PIPE},
        System::{
            Console::{GetStdHandle,STD_INPUT_HANDLE,STD_OUTPUT_HANDLE,STD_ERROR_HANDLE},
            JobObjects::IsProcessInJob,
            Threading::{GetCurrentProcess,GetProcessTimes},
        },
        UI::WindowsAndMessaging::IsWindow,
    },
};
use super::{require,deadline,h,local_tid,MarkerDescriptor,MarkerPair,WindowIdentity,
    HostPhase,HostProof,OwnerStamp,Refusal,Result,CLIENT,TITLE_A,TITLE_B};

const HOST_LEN:usize=640;
const REQUEST_LEN:usize=160;
const COMMIT:u32=0x3143534d;
const MAX_EXE:u64=512*1024*1024;
const REPARSE:u32=0x400;
const OPEN_REPARSE_POINT:u32=0x00200000;
const SHARE_READ:u32=1;
const ROLE_BUDGET:Duration=Duration::from_secs(45);
const HOST_MAGIC:&[u8;8]=b"MNSC1HST";
const REQ_MAGIC:&[u8;8]=b"MNSC1REQ";

fn zero(bytes:&[u8])->bool {bytes.iter().all(|&v|v==0)}
fn nz(bytes:&[u8])->bool {!zero(bytes)}
fn a<const N:usize>(bytes:&[u8],at:usize)->Result<[u8;N]> {
    bytes.get(at..at.checked_add(N).ok_or(Refusal::Host)?)
        .and_then(|s|s.try_into().ok()).ok_or(Refusal::Host)
}
fn u32at(b:&[u8],at:usize)->Result<u32>{Ok(u32::from_le_bytes(a(b,at)?))}
fn u64at(b:&[u8],at:usize)->Result<u64>{Ok(u64::from_le_bytes(a(b,at)?))}
fn hwnd_at(b:&[u8],at:usize)->Result<isize>{
    let v=isize::try_from(u64at(b,at)?).map_err(|_|Refusal::Host)?;
    require(v>0,Refusal::Host)?;Ok(v)
}
fn rect_at(b:&[u8],at:usize)->Result<[i32;4]> {
    Ok([i32::from_le_bytes(a(b,at)?),i32::from_le_bytes(a(b,at+4)?),
        i32::from_le_bytes(a(b,at+8)?),i32::from_le_bytes(a(b,at+12)?)])
}
fn phase_code(p:HostPhase)->u8 {
    match p {HostPhase::Init=>1,HostPhase::PrePicker=>2,HostPhase::PreCapture=>3,
        HostPhase::PostCapture=>4,HostPhase::Finish=>5}
}
fn next_phase(p:HostPhase)->Option<HostPhase>{
    match p {HostPhase::Init=>Some(HostPhase::PrePicker),
        HostPhase::PrePicker=>Some(HostPhase::PreCapture),
        HostPhase::PreCapture=>Some(HostPhase::PostCapture),
        HostPhase::PostCapture=>Some(HostPhase::Finish),HostPhase::Finish=>None}
}
fn descriptor(b:&[u8],role:u8)->Result<MarkerDescriptor>{
    require(b.len()==240&&b[0]==role&&(role==1||role==2)&&zero(&b[2..8])&&zero(&b[232..240]),Refusal::Host)?;
    let n=b[1] as usize;
    require((1..=127).contains(&n)
        && b[104..104+n].iter().all(|&c|c.is_ascii_alphanumeric()||matches!(c,b'.'|b'_'|b'#'|b'-'))
        && zero(&b[104+n..232]),Refusal::Host)?;
    let hwnd=hwnd_at(b,8)?;let pid=u32at(b,16)?;let tid=u32at(b,20)?;let birth=u64at(b,24)?;
    let bounds=rect_at(b,32)?;let client=rect_at(b,48)?;
    let w=i64::from(bounds[2])-i64::from(bounds[0]);
    let h=i64::from(bounds[3])-i64::from(bounds[1]);
    let dpi=u32at(b,64)?;let session=u32at(b,68)?;let marker_sha=a::<32>(b,72)?;
    require(pid!=0&&tid!=0&&birth!=0&&client==CLIENT
        && (640..=960).contains(&w)&&(360..=640).contains(&h)
        && (48..=768).contains(&dpi)&&session!=0&&nz(&marker_sha),Refusal::Host)?;
    let class=String::from_utf8(b[104..104+n].to_vec()).map_err(|_|Refusal::Host)?;
    let title=(if role==1{TITLE_A}else{TITLE_B}).to_owned();
    Ok(MarkerDescriptor {
        expected:WindowIdentity{hwnd,process_id:pid,thread_id:tid,process_started:birth,title,class,bounds},
        client,dpi,session,marker_sha,
    })
}
#[derive(Clone,Copy)]
struct OwnProcess {pid:u32,birth:u64,sha:[u8;32]}
fn own_process(sha:[u8;32])->Result<OwnProcess>{
    let process=unsafe { GetCurrentProcess() }; // pseudo handle, never close
    let mut in_job=BOOL(0);
    unsafe { IsProcessInJob(process,None,&mut in_job) }.map_err(|_|Refusal::Host)?;
    require(in_job.as_bool(),Refusal::Host)?;
    // This only verifies local membership in a job; externally retained
    // original handles plus exact JOB_LIST/accounting are separately required.
    let mut born=FILETIME::default();let mut exited=FILETIME::default();
    let mut kernel=FILETIME::default();let mut user=FILETIME::default();
    unsafe { GetProcessTimes(process,&mut born,&mut exited,&mut kernel,&mut user) }
        .map_err(|_|Refusal::Host)?;
    let birth=(u64::from(born.dwHighDateTime)<<32)|u64::from(born.dwLowDateTime);
    let pid=std::process::id();
    // lpExitTime is undefined for a live process; never inspect it.
    require(pid!=0&&birth!=0&&nz(&sha),Refusal::Host)?;
    Ok(OwnProcess{pid,birth,sha})
}
struct ParseExpected<'a> {
    own:OwnProcess,phase:HostPhase,ui_tid:u32,owner:isize,
    prior:Option<&'a HostProof>,seen:&'a [[u8;32]],
}
fn parse_host(b:&[u8;HOST_LEN],expected:ParseExpected<'_>)->Result<HostProof>{
    require(&b[..8]==HOST_MAGIC&&b[8..10]==[1,0]&&b[10]==3
        && b[11]==phase_code(expected.phase)&&b[12]==1&&zero(&b[13..16])
        && a::<32>(b,64)?==expected.own.sha
        && u32at(b,96)?==expected.own.pid&&u32at(b,100)?==expected.ui_tid
        && u64at(b,104)?==expected.own.birth
        && u32at(b,624)?==COMMIT&&zero(&b[628..640]),Refusal::Host)?;
    let run=a::<16>(b,16)?;let slot=a::<32>(b,32)?;let prev=a::<32>(b,592)?;
    require(nz(&run)&&nz(&slot)&&!expected.seen.contains(&slot),Refusal::Host)?;
    let pair=MarkerPair{a:descriptor(&b[112..352],1)?,b:descriptor(&b[352..592],2)?};
    let (x,y)=(&pair.a.expected,&pair.b.expected);
    require(x.hwnd!=y.hwnd&&x.process_id!=expected.own.pid&&y.process_id!=expected.own.pid
        && x.process_id!=y.process_id&&x.thread_id!=y.thread_id
        && pair.a.session==pair.b.session&&pair.a.marker_sha==pair.b.marker_sha,Refusal::Host)?;
    match expected.prior {
        None=>require(expected.phase==HostPhase::Init&&expected.ui_tid==0
            && expected.owner==0&&expected.seen.is_empty()&&zero(&prev),Refusal::Host)?,
        Some(prior)=>{
            require(next_phase(prior.phase)==Some(expected.phase)&&expected.ui_tid!=0
                && expected.owner>0&&expected.owner!=x.hwnd&&expected.owner!=y.hwnd
                && prior.run==run&&prior.slot==prev&&prior.pair==pair
                && expected.seen.last()==Some(&prior.slot)
                && (prior.phase==HostPhase::Init||
                    (prior.owner==expected.owner&&prior.ui_tid==expected.ui_tid)),Refusal::Host)?;
        }
    }
    // This private result is consumed only by the actual original-host
    // pipe path below. The parser is a seal/shape proof, not OS authority.
    Ok(HostProof{phase:expected.phase,run,slot,pair,owner:expected.owner,ui_tid:expected.ui_tid})
}
fn request_bytes(own:OwnProcess,prior:&HostProof,wanted:HostPhase,owner:isize,tid:u32)->Result<[u8;REQUEST_LEN]>{
    require(next_phase(prior.phase)==Some(wanted)&&owner>0&&tid!=0
        && owner!=prior.pair.a.expected.hwnd&&owner!=prior.pair.b.expected.hwnd
        && (prior.phase==HostPhase::Init||(prior.owner==owner&&prior.ui_tid==tid)),Refusal::Host)?;
    let mut b=[0;REQUEST_LEN];
    b[..8].copy_from_slice(REQ_MAGIC);b[8..10].copy_from_slice(&1u16.to_le_bytes());
    b[10]=3;b[11]=phase_code(wanted);
    b[16..32].copy_from_slice(&prior.run);b[32..64].copy_from_slice(&prior.slot);
    b[64..96].copy_from_slice(&own.sha);
    b[96..100].copy_from_slice(&own.pid.to_le_bytes());b[100..104].copy_from_slice(&tid.to_le_bytes());
    b[104..112].copy_from_slice(&own.birth.to_le_bytes());
    b[112..120].copy_from_slice(&(owner as u64).to_le_bytes());
    b[120..128].copy_from_slice(&(prior.pair.a.expected.hwnd as u64).to_le_bytes());
    b[128..136].copy_from_slice(&(prior.pair.b.expected.hwnd as u64).to_le_bytes());
    b[156..160].copy_from_slice(&COMMIT.to_le_bytes());
    Ok(b)
}

// Read only the exact loaded fixture image with a retained read-share-only
// file. No file path or raw handle comes from wire, environment, request,
// model or user. The host independently holds exact original image trust.
struct OwnImage { file:File, bytes:u64, created:u64, written:u64, digest:[u8;32] }
fn image_leaf(name:&str)->bool {name=="owned-stagec-rust.exe"}
fn physical_image_path()->Result<std::path::PathBuf>{
    let path=std::env::current_exe().map_err(|_|Refusal::Host)?;
    require(path.is_absolute()&&path.file_name().and_then(|n|n.to_str()).is_some_and(image_leaf),Refusal::Host)?;
    let mut components=path.components();
    require(matches!(components.next(),Some(Component::Prefix(p)) if matches!(p.kind(),Prefix::Disk(_)|Prefix::VerbatimDisk(_)))
        && matches!(components.next(),Some(Component::RootDir))
        && components.all(|c|matches!(c,Component::Normal(_))),Refusal::Host)?;
    for p in path.ancestors() {
        let meta=symlink_metadata(p).map_err(|_|Refusal::Host)?;
        require(meta.file_attributes()&REPARSE==0&&!meta.file_type().is_symlink()
            && if p==path.as_path(){meta.is_file()}else{meta.is_dir()},Refusal::Host)?;
    }
    Ok(path)
}
impl OwnImage {
    fn hold(at:Instant)->Result<Self>{
        deadline(at)?;
        let path=physical_image_path()?;
        let file=OpenOptions::new().read(true).share_mode(SHARE_READ)
            .custom_flags(OPEN_REPARSE_POINT).open(path).map_err(|_|Refusal::Host)?;
        let meta=file.metadata().map_err(|_|Refusal::Host)?;
        require(meta.is_file()&&meta.file_attributes()&REPARSE==0&&(1..=MAX_EXE).contains(&meta.file_size()),
            Refusal::Host)?;
        let mut s=Self{file,bytes:meta.file_size(),created:meta.creation_time(),written:meta.last_write_time(),digest:[0;32]};
        s.digest=s.stamp(at)?;
        Ok(s)
    }
    fn metadata_agrees(&self)->Result<()> {
        let m=self.file.metadata().map_err(|_|Refusal::Host)?;
        require(m.is_file()&&m.file_attributes()&REPARSE==0&&m.file_size()==self.bytes
            && m.creation_time()==self.created&&m.last_write_time()==self.written,Refusal::Host)
    }
    fn stamp(&mut self,at:Instant)->Result<[u8;32]> {
        self.metadata_agrees()?;
        self.file.seek(SeekFrom::Start(0)).map_err(|_|Refusal::Host)?;
        let mut sha=Sha256::new();let mut buf=[0u8;64*1024];let mut total=0u64;
        loop {
            deadline(at)?;
            let n=self.file.read(&mut buf).map_err(|_|Refusal::Host)?;
            if n==0 {break;}
            total=total.checked_add(n as u64).ok_or(Refusal::Host)?;
            require(total<=self.bytes,Refusal::Host)?;
            sha.update(&buf[..n]);
        }
        require(total==self.bytes,Refusal::Host)?;
        self.metadata_agrees()?;
        let digest:[u8;32]=sha.finalize().into();require(nz(&digest),Refusal::Host)?;
        Ok(digest)
    }
}

// Borrow ONLY the original process standard pipe handles, never adopt a
// numeric value from a message, reopen, duplicate or set a std handle.
struct FixedPipes { input:HANDLE, output_console:HANDLE, receipt:HANDLE }
impl FixedPipes {
    fn borrow()->Result<Self>{
        let input=unsafe { GetStdHandle(STD_INPUT_HANDLE) }.map_err(|_|Refusal::Host)?;
        let output_console=unsafe { GetStdHandle(STD_OUTPUT_HANDLE) }.map_err(|_|Refusal::Host)?;
        let receipt=unsafe { GetStdHandle(STD_ERROR_HANDLE) }.map_err(|_|Refusal::Host)?;
        let v=Self{input,output_console,receipt};
        v.verify()?;Ok(v)
    }
    fn verify(&self)->Result<()> {
        let i=unsafe { GetStdHandle(STD_INPUT_HANDLE) }.map_err(|_|Refusal::Host)?;
        let o=unsafe { GetStdHandle(STD_OUTPUT_HANDLE) }.map_err(|_|Refusal::Host)?;
        let r=unsafe { GetStdHandle(STD_ERROR_HANDLE) }.map_err(|_|Refusal::Host)?;
        require(i==self.input&&o==self.output_console&&r==self.receipt
            && i!=o&&i!=r&&o!=r&&[i,o,r].iter().all(|&h|h.0 as isize>0
                && unsafe { GetFileType(h) }==FILE_TYPE_PIPE),Refusal::Host)
    }
    fn read_host(&self,at:Instant)->Result<[u8;HOST_LEN]>{
        let mut b=[0;HOST_LEN];let mut used=0;
        while used<HOST_LEN {
            deadline(at)?;self.verify()?;
            let mut count=0u32;
            deadline(at)?;
            unsafe { ReadFile(self.input,Some(&mut b[used..]),Some(&mut count),None) }
                .map_err(|_|Refusal::Host)?;
            let count=count as usize;
            require(count>0&&count<=HOST_LEN-used,Refusal::Host)?;
            used+=count;
        }
        deadline(at)?;
        Ok(b)
    }
    fn write_req(&self,b:&[u8;REQUEST_LEN],at:Instant)->Result<()> {
        deadline(at)?;self.verify()?;let mut count=0u32;
        deadline(at)?;
        unsafe { WriteFile(self.receipt,Some(b),Some(&mut count),None) }.map_err(|_|Refusal::Host)?;
        require(count as usize==REQUEST_LEN,Refusal::Host)?;deadline(at)
    }
    fn terminal_eof(&self,at:Instant)->Result<()> {
        deadline(at)?;self.verify()?;
        let mut extra=[0u8;1];let mut count=0u32;
        deadline(at)?;
        let result=unsafe { ReadFile(self.input,Some(&mut extra),Some(&mut count),None) };
        extra.fill(0);
        require(result.is_err_and(|e|e.code()==HRESULT::from_win32(ERROR_BROKEN_PIPE.0))&&count==0,Refusal::Host)?;
        deadline(at)
    }
}

pub(super) struct FixedHostLink {
    own:OwnProcess,pipes:FixedPipes,image:OwnImage,at:Instant,
    run:[u8;16],pair:MarkerPair,slots:[[u8;32];5],used:usize,
    last:HostPhase,
}
impl FixedHostLink {
    pub(super) fn begin()->Result<(Self,HostProof)>{
        let at=Instant::now()+ROLE_BUDGET;
        let image=OwnImage::hold(at)?;let own=own_process(image.digest)?;
        let pipes=FixedPipes::borrow()?;
        let proof=parse_host(&pipes.read_host(at)?,ParseExpected{own,phase:HostPhase::Init,
            ui_tid:0,owner:0,prior:None,seen:&[]})?;
        let mut slots=[[0u8;32];5];slots[0]=proof.slot;
        Ok((Self{own,pipes,image,at,run:proof.run,pair:proof.pair.clone(),slots,used:1,last:HostPhase::Init},proof))
    }
    pub(super) fn absolute_at(&self)->Instant {self.at}
    fn advance(&mut self,prior:&HostProof,phase:HostPhase,owner:OwnerStamp)->Result<HostProof>{
        require((1..5).contains(&self.used)&&self.last==prior.phase&&self.slots[self.used-1]==prior.slot
            && self.run==prior.run&&self.pair==prior.pair&&next_phase(self.last)==Some(phase)
            && owner.pid==self.own.pid&&local_tid()==owner.tid&&owner.window>0,Refusal::Host)?;
        if phase==HostPhase::Finish {
            require(!unsafe { IsWindow(Some(h(owner.window))).as_bool() },Refusal::Cleanup)?;
        }else{
            owner.check(true)?;
        }
        let now=own_process(self.own.sha)?;
        require(now.pid==self.own.pid&&now.birth==self.own.birth,Refusal::Host)?;
        // Once a request is sent, this phase cannot be retried. Mark terminal
        // before I/O; only one exact fresh response advances to the next phase.
        let count=self.used;
        self.used=5;
        self.pipes.write_req(&request_bytes(self.own,prior,phase,owner.window,owner.tid)?,self.at)?;
        let proof=parse_host(&self.pipes.read_host(self.at)?,ParseExpected{own:self.own,
            phase,ui_tid:owner.tid,owner:owner.window,prior:Some(prior),seen:&self.slots[..count]})?;
        self.slots[count]=proof.slot;self.used=count+1;self.last=phase;
        Ok(proof)
    }
    pub(super) fn pre_picker(&mut self,init:&HostProof,owner:OwnerStamp)->Result<HostProof>{
        self.advance(init,HostPhase::PrePicker,owner)
    }
    pub(super) fn pre_capture(&mut self,selected:&super::SelectedAOnce,owner:OwnerStamp)->Result<HostProof>{
        self.advance(&selected.pre,HostPhase::PreCapture,owner)
    }
    pub(super) fn post_capture(&mut self,captured:&super::CapturedAOnce,owner:OwnerStamp)->Result<HostProof>{
        self.advance(&captured.pre_capture,HostPhase::PostCapture,owner)
    }
    pub(super) fn finish(mut self,post:&HostProof,original:OwnerStamp)->Result<()> {
        let receipt=self.advance(post,HostPhase::Finish,original)?;
        require(receipt.phase==HostPhase::Finish&&self.used==5,Refusal::Host)?;
        self.pipes.terminal_eof(self.at)?;
        let final_hash=self.image.stamp(self.at)?;
        require(final_hash==self.own.sha,Refusal::Host)?;
        deadline(self.at)
        // Host must independently observe exact Rust exit, process/thread
        // completion, bounded libtest stdout and receipt EOF before closing
        // either original fixture. No success while only this local proof exists.
    }
}


#[cfg(test)]
mod pure_wire_cases {
    use super::*;
    fn put(b:&mut [u8],at:usize,value:&[u8]) { b[at..at+value.len()].copy_from_slice(value); }
    fn put32(b:&mut [u8],at:usize,value:u32) { put(b,at,&value.to_le_bytes()); }
    fn put64(b:&mut [u8],at:usize,value:u64) { put(b,at,&value.to_le_bytes()); }
    fn test_own()->OwnProcess {OwnProcess{pid:90,birth:900,sha:[91;32]}}
    // All numbers below are synthetic parser values, never actual
    // HWNDs/processes, and no HostProof created here enters a GUI caller.
    fn add_desc(b:&mut [u8],role:u8){
        b[0]=role;b[1]=4;
        put64(b,8,u64::from(role)+100);put32(b,16,u32::from(role)+10);
        put32(b,20,u32::from(role)+20);put64(b,24,u64::from(role)+1000);
        let top=(i32::from(role)-1)*420+24;
        for (i,v) in [24,top,680,top+400].into_iter().enumerate(){put(b,32+4*i,&v.to_le_bytes());}
        for (i,v) in CLIENT.into_iter().enumerate(){put(b,48+4*i,&v.to_le_bytes());}
        put32(b,64,96);put32(b,68,1);put(b,72,&[88;32]);put(b,104,b"Test");
    }
    fn init()->[u8;HOST_LEN]{
        let own=test_own();let mut b=[0;HOST_LEN];
        put(&mut b,0,HOST_MAGIC);put(&mut b,8,&[1,0,3,1,1,0,0,0]);
        put(&mut b,16,&[7;16]);put(&mut b,32,&[8;32]);put(&mut b,64,&own.sha);
        put32(&mut b,96,own.pid);put64(&mut b,104,own.birth);
        add_desc(&mut b[112..352],1);add_desc(&mut b[352..592],2);
        put32(&mut b,624,COMMIT);b
    }
    fn init_parse(b:&[u8;HOST_LEN])->Result<HostProof>{
        parse_host(b,ParseExpected{own:test_own(),phase:HostPhase::Init,ui_tid:0,owner:0,prior:None,seen:&[]})
    }
    fn next(b:&[u8;HOST_LEN],p:&HostProof,owner:isize,tid:u32)->Result<HostProof>{
        parse_host(b,ParseExpected{own:test_own(),phase:HostPhase::PrePicker,ui_tid:tid,owner,prior:Some(p),seen:&[p.slot]})
    }
    #[test] fn fixed_initial_packet_is_only_a_sealed_pair_value(){
        let b=init();let p=init_parse(&b).ok().expect("synthetic packet accepted");
        assert!(p.phase==HostPhase::Init&&p.owner==0&&p.ui_tid==0&&p.run==[7;16]&&p.slot==[8;32]);
        assert!(p.pair.a.expected.title==TITLE_A&&p.pair.b.expected.title==TITLE_B
            && p.pair.a.expected.hwnd==101&&p.pair.b.expected.hwnd==102);
    }
    #[test] fn malformed_headers_seals_identity_padding_refuse(){
        for at in [0,8,9,10,11,12,13,14,15,64,96,100,104,592,624,628,639]{
            let mut b=init();b[at]^=1;assert!(init_parse(&b).is_err());
        }
        for (at,n) in [(16,16),(32,32),(64,32)]{
            let mut b=init();b[at..at+n].fill(0);assert!(init_parse(&b).is_err());
        }
    }
    #[test] fn exact_marker_roles_geometry_and_padded_class_required(){
        for at in [112,113,114,119,160,164,168,172,220,344,352,353,354,584] {
            let mut b=init();b[at]^=1;assert!(init_parse(&b).is_err());
        }
        for at in [216,456]{
            let mut b=init();b[at]=b'/';assert!(init_parse(&b).is_err());
        }
        let mut b=init();put64(&mut b,120,0);assert!(init_parse(&b).is_err());
        let mut b=init();put64(&mut b,360,101);assert!(init_parse(&b).is_err());
        let mut b=init();put32(&mut b,368,11);assert!(init_parse(&b).is_err());
        let mut b=init();put32(&mut b,372,21);assert!(init_parse(&b).is_err());
        let mut b=init();put32(&mut b,368,90);assert!(init_parse(&b).is_err());
    }
    #[test] fn next_packet_requires_same_pair_unique_slot_and_exact_previous(){
        let raw=init();let p=init_parse(&raw).ok().expect("synthetic init");
        let mut b=raw;b[11]=2;put(&mut b,32,&[9;32]);put32(&mut b,100,99);put(&mut b,592,&p.slot);
        assert!(next(&b,&p,201,99).is_ok());
        let mut changed=b;changed[16]^=1;assert!(next(&changed,&p,201,99).is_err());
        let mut changed=b;put(&mut changed,32,&p.slot);assert!(next(&changed,&p,201,99).is_err());
        let mut changed=b;changed[592]^=1;assert!(next(&changed,&p,201,99).is_err());
        let mut changed=b;changed[352+104]=b'B';assert!(next(&changed,&p,201,99).is_err());
        assert!(next(&b,&p,101,99).is_err()&&next(&b,&p,201,98).is_err());
    }
    #[test] fn req_fixed_exact_lengths_offsets_and_commit(){
        let p=init_parse(&init()).ok().expect("synthetic init");
        let b=request_bytes(test_own(),&p,HostPhase::PrePicker,201,99).ok().expect("synthetic request");
        assert!(&b[..8]==REQ_MAGIC&&b[8..16]==[1,0,3,2,0,0,0,0]
            && b[16..32]==[7;16]&&b[32..64]==[8;32]&&b[64..96]==[91;32]);
        assert!(u32at(&b,96).ok()==Some(90)&&u32at(&b,100).ok()==Some(99)
            && u64at(&b,104).ok()==Some(900)&&u64at(&b,112).ok()==Some(201)
            && u64at(&b,120).ok()==Some(101)&&u64at(&b,128).ok()==Some(102)
            && zero(&b[136..156])&&u32at(&b,156).ok()==Some(COMMIT));
        assert!(request_bytes(test_own(),&p,HostPhase::PreCapture,201,99).is_err());
    }
    #[test] fn image_leaf_accepts_only_fixed_harness_basename(){
        assert!(image_leaf("owned-stagec-rust.exe"));
        for x in ["other.exe","Owned-stagec-rust.exe","owned-stagec-rust.exe.txt",
            "manus_windows_window_preview-0123456789abcdef.exe","x/owned-stagec-rust.exe"]{
            assert!(!image_leaf(x));
        }
    }
}

//! HELD SOURCE-ONLY stage C owned GUI caller core. NOT FOR EXECUTION.
//! Not registered by the held Stage C R2 compile-only gate. The companion
//! exact private host wire verifier mints HostProof from the fixed original-
//! provenance channel. The single actual case below is ignored, to be
//! compiled/reviewed separately and run only by the exact retained host.
//! No generic HWND/coordinate input, screen browsing, global input, model,
//! Enigo, arbitrary process, path, window discovery or capture fallback.
#![cfg(all(windows, test))]

use std::{ffi::c_void, mem::size_of, thread, time::{Duration, Instant}};
use windows::{
    core::{w, BSTR},
    Win32::{
        Foundation::{HANDLE, HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
        Graphics::{Dwm::{DwmGetWindowAttribute,DWMWA_CLOAKED},
            Gdi::{ClientToScreen, GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONULL}},
        System::{
            Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
                COINIT, COINIT_APARTMENTTHREADED, COINIT_MULTITHREADED},
            LibraryLoader::GetModuleHandleW,
            RemoteDesktop::ProcessIdToSessionId,
            StationsAndDesktops::{CloseDesktop, GetProcessWindowStation, GetThreadDesktop,
                GetUserObjectInformationW, OpenInputDesktop, DESKTOP_CONTROL_FLAGS,
                DESKTOP_READOBJECTS, UOI_NAME},
            Threading::{GetCurrentProcess,GetCurrentThreadId},
            Variant::VARIANT,
        },
        UI::{
            Accessibility::{CUIAutomation, IUIAutomation, IUIAutomationElement,
                IUIAutomationInvokePattern, IUIAutomationSelectionItemPattern,
                IUIAutomationSelectionPattern, TreeScope_Children,
                UIA_ButtonControlTypeId, UIA_InvokePatternId, UIA_ListControlTypeId,
                UIA_ListItemControlTypeId, UIA_NamePropertyId,
                UIA_SelectionItemPatternId, UIA_SelectionPatternId, UIA_CONTROLTYPE_ID},
            HiDpi::{AreDpiAwarenessContextsEqual, GetDpiAwarenessContextForProcess, GetDpiForWindow,
                GetThreadDpiAwarenessContext, GetWindowDpiAwarenessContext,
                SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2},
            Input::KeyboardAndMouse::IsWindowEnabled,
            WindowsAndMessaging::{CreateWindowExW, DefWindowProcW, DestroyWindow,
                GetAncestor, GetClassNameW, GetClientRect, GetDlgCtrlID, GetDlgItem, GetForegroundWindow,
                GetParent, GetWindow, GetWindowRect, GetWindowTextLengthW, GetWindowTextW,
                GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible, RegisterClassW,
                SendMessageTimeoutW, UnregisterClassW, GA_ROOT, GW_OWNER, LB_GETCOUNT, LB_GETCURSEL,
                LB_GETITEMDATA, SMTO_ABORTIFHUNG, SMTO_BLOCK, WINDOW_EX_STYLE, WNDCLASSW,
                WS_CAPTION, WS_OVERLAPPED, WS_SYSMENU, WS_VISIBLE},
        },
    },
};
use windows_capture::window::Window;
use super::{
    capture_once, capture_state, choose_once, identity, reserve_capture, verify_supported,
    owned_capture_receipt, owned_marker_png::{self, CaptureEpoch, FixtureEpoch, MarkerGeneration},
    owned_picker_box_witness::FixedPickerBoxes,
    picker_layout::{self, LIST_ID, SNAPSHOT_ID}, picker_receipt, Reservation, Selection, WindowIdentity,
};

const OWNER_CLASS: &str = "ManusOwnedWgcDiagnosticOwner";
const OWNER_TITLE: &str = "MANUS OWNED WGC DIAGNOSTIC OWNER";
const TITLE_A: &str = "MANUS INSPECTION FIXTURE TARGET A";
const TITLE_B: &str = "MANUS INSPECTION FIXTURE DECOY B";
const DIALOG_TITLE: &str = "Manus \u{00b7} Windows window preview";
const SNAPSHOT_TITLE: &str = "Take one snapshot";
const CLIENT: [i32;4] = [0,0,640,360];
const MODAL_BUDGET: Duration = Duration::from_secs(6);
type R = [i32;4];
type Result<T> = std::result::Result<T,Refusal>;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Refusal {
    Host, Desktop, Dpi, Owner, Catalog, Picker, Uia, Consent,
    Selection, Capture, Marker, Cleanup, Deadline,
}
fn require(ok: bool, reason: Refusal) -> Result<()> {
    if ok { Ok(()) } else { Err(reason) }
}

// Private future wire verifier owns construction. No public constructor,
// callback, synthetic fixture receipt or standalone caller in this module.
// Its values are independently attested by original retained host handles;
// a product metadata match below is a recheck, not the origin of authority.
#[derive(Clone, PartialEq, Eq)]
struct MarkerDescriptor {
    expected: WindowIdentity,
    client: R,
    dpi: u32,
    session: u32,
    marker_sha: [u8;32],
}
#[derive(Clone, PartialEq, Eq)]
struct MarkerPair { a: MarkerDescriptor, b: MarkerDescriptor }
#[derive(Clone, Copy, PartialEq, Eq)]
enum HostPhase { Init, PrePicker, PreCapture, PostCapture, Finish }
struct HostProof {
    phase: HostPhase,
    run: [u8;16],
    slot: [u8;32],
    pair: MarkerPair,
    owner: isize, // locally bound request, not a wire-supplied owner handle
    ui_tid: u32,  // independently checked actual local UI thread
}
impl HostProof {
    fn same_next(&self, later:&HostProof, phase:HostPhase) -> Result<()> {
        require(later.phase==phase && self.run==later.run && self.slot!=later.slot
            && self.pair==later.pair && self.owner==later.owner && self.ui_tid==later.ui_tid,
            Refusal::Host)
    }
}

fn h(id:isize) -> HWND { HWND(id as *mut c_void) }
fn scalar(w:HWND) -> isize { w.0 as isize }
fn rect(r:RECT)->R { [r.left,r.top,r.right,r.bottom] }
fn nonempty(r:R)->bool {
    (1..=8192).contains(&(i64::from(r[2])-i64::from(r[0])))
        && (1..=8192).contains(&(i64::from(r[3])-i64::from(r[1])))
}
fn contains(o:R,i:R)->bool {
    nonempty(o)&&nonempty(i)&&o[0]<=i[0]&&o[1]<=i[1]&&i[2]<=o[2]&&i[3]<=o[3]
}
fn disjoint(a:R,b:R)->bool { a[2]<=b[0]||b[2]<=a[0]||a[3]<=b[1]||b[3]<=a[1] }
fn deadline(at:Instant)->Result<()> { require(Instant::now()<at,Refusal::Deadline) }
fn modal_deadline(now:Instant,absolute:Instant)->Result<Instant>{
    require(now<absolute,Refusal::Deadline)?;
    let local=now.checked_add(MODAL_BUDGET).ok_or(Refusal::Deadline)?;
    Ok(local.min(absolute))
}
fn local_tid()->u32 { unsafe { GetCurrentThreadId() } }
fn session(pid:u32)->Result<u32> {
    let mut v=0;
    unsafe { ProcessIdToSessionId(pid,&mut v) }.map_err(|_|Refusal::Host)?;
    require(v!=0,Refusal::Host)?;
    Ok(v)
}
fn owner_thread(w:HWND,pid:u32,tid:u32)->bool {
    let mut got=0;
    !w.0.is_null() && unsafe { IsWindow(Some(w)).as_bool() }
        && unsafe { GetWindowThreadProcessId(w,Some(&mut got)) }==tid
        && got==pid && tid!=0 && pid!=0
}
fn class_is(w:HWND, expected:&str)->bool {
    let mut buf=[0u16;128];
    let n=unsafe { GetClassNameW(w,&mut buf) };
    n>0 && (n as usize)<buf.len() && buf[..n as usize].iter().copied().eq(expected.encode_utf16())
}
fn title_is(w:HWND,expected:&str)->bool {
    let mut buf=[0u16;128];
    let n=unsafe { GetWindowTextLengthW(w) };
    n>0 && (n as usize)<buf.len() &&
        unsafe { GetWindowTextW(w,&mut buf) }==n &&
        buf[..n as usize].iter().copied().eq(expected.encode_utf16())
}
fn visible(w:HWND)->bool { unsafe { IsWindowVisible(w).as_bool() } }
fn enabled(w:HWND)->bool { unsafe { IsWindowEnabled(w).as_bool() } }
fn top_visible(w:HWND)->bool {
    let mut cloaked=0u32;
    visible(w)&&!unsafe { IsIconic(w).as_bool() }
        && unsafe { GetAncestor(w,GA_ROOT) }==w
        && unsafe { DwmGetWindowAttribute(w,DWMWA_CLOAKED,(&mut cloaked as *mut u32).cast(),size_of::<u32>() as u32) }.is_ok()
        && cloaked==0
}
fn pmv2_process()->bool {
    unsafe { AreDpiAwarenessContextsEqual(GetDpiAwarenessContextForProcess(GetCurrentProcess()),
        DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2).as_bool() }
}
fn pmv2_thread()->bool {
    unsafe { AreDpiAwarenessContextsEqual(GetThreadDpiAwarenessContext(),
        DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2).as_bool() }
}
fn pmv2_window(w:HWND)->bool {
    unsafe { AreDpiAwarenessContextsEqual(GetWindowDpiAwarenessContext(w),
        DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2).as_bool() }
}
fn outer(w:HWND)->Result<R> {
    let mut r=RECT::default();
    unsafe { GetWindowRect(w,&mut r) }.map_err(|_|Refusal::Owner)?;
    let r=rect(r); require(nonempty(r),Refusal::Owner)?; Ok(r)
}
fn client_local(w:HWND)->Result<R> {
    let mut r=RECT::default();
    unsafe { GetClientRect(w,&mut r) }.map_err(|_|Refusal::Owner)?;
    let r=rect(r); require(nonempty(r)&&r[0]==0&&r[1]==0,Refusal::Owner)?; Ok(r)
}
fn client_screen(w:HWND)->Result<R> {
    let [l,t,r,b]=client_local(w)?;
    let mut a=POINT{x:l,y:t};let mut z=POINT{x:r,y:b};
    require(unsafe { ClientToScreen(w,&mut a).as_bool() && ClientToScreen(w,&mut z).as_bool() },Refusal::Owner)?;
    let screen=[a.x,a.y,z.x,z.y];
    require(i64::from(z.x)-i64::from(a.x)==i64::from(r)-i64::from(l)
        && i64::from(z.y)-i64::from(a.y)==i64::from(b)-i64::from(t),Refusal::Dpi)?;
    Ok(screen)
}
fn monitor(w:HWND)->Result<(isize,R)> {
    let m=unsafe { MonitorFromWindow(w,MONITOR_DEFAULTTONULL) };
    require(!m.0.is_null(),Refusal::Desktop)?;
    let mut i=MONITORINFO{cbSize:size_of::<MONITORINFO>() as u32,..Default::default()};
    require(unsafe { GetMonitorInfoW(m,&mut i).as_bool() },Refusal::Desktop)?;
    let r=rect(i.rcMonitor);require(nonempty(r),Refusal::Desktop)?;
    Ok((m.0 as isize,r))
}

// Fixed same-process current window station and same visible input desktop,
// never enumerate/switch desktops, connect RDP, obtain input rights, or log a
// name. Thread and station handles are borrowed; only OpenInputDesktop is closed.
fn user_object_name_is(handle:HANDLE, expected:&str)->bool {
    let mut out=[0u16;128];
    let mut bytes=0u32;
    if unsafe { GetUserObjectInformationW(handle,UOI_NAME,
        Some(out.as_mut_ptr().cast()),size_of::<[u16;128]>() as u32,Some(&mut bytes)) }.is_err()
    {return false;}
    let n=(bytes/2) as usize;
    bytes>=2&&bytes%2==0&&n<=out.len()&&out[n-1]==0
        && out[..n-1].iter().copied().eq(expected.encode_utf16())
}
fn same_input_desktop(owner_tid:u32)->Result<()> {
    require(owner_tid!=0&&local_tid()!=0,Refusal::Desktop)?;
    let station=unsafe { GetProcessWindowStation() }.map_err(|_|Refusal::Desktop)?;
    let owner=unsafe { GetThreadDesktop(owner_tid) }.map_err(|_|Refusal::Desktop)?;
    let worker=unsafe { GetThreadDesktop(local_tid()) }.map_err(|_|Refusal::Desktop)?;
    require(user_object_name_is(HANDLE(station.0),"WinSta0")
        && user_object_name_is(HANDLE(owner.0),"Default")
        && user_object_name_is(HANDLE(worker.0),"Default"),Refusal::Desktop)?;
    let input=unsafe { OpenInputDesktop(DESKTOP_CONTROL_FLAGS(0),false,DESKTOP_READOBJECTS) }
        .map_err(|_|Refusal::Desktop)?;
    let matches=user_object_name_is(HANDLE(input.0),"Default");
    let closed=unsafe { CloseDesktop(input) }.is_ok();
    require(matches&&closed,Refusal::Desktop)
}

// Only one fixed process DPI context, before any owned UI. If the executable
// manifest already set it, actual context equality is still mandatory.
// No thread DPI mutation, display mode, focus or system configuration change.
fn prepare_dpi(at:Instant)->Result<()> {
    deadline(at)?;
    if !pmv2_process() {
        deadline(at)?;
        unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) }
            .map_err(|_|Refusal::Dpi)?;
    }
    require(pmv2_process()&&pmv2_thread(),Refusal::Dpi)?;deadline(at)
}
// The actual COM guard is !Send/!Sync; CoUninitialize stays on its initiating thread.
struct Apartment(std::marker::PhantomData<std::rc::Rc<()>>);
impl Apartment {
    fn enter(kind:COINIT)->Result<Self> {
        let status=unsafe { CoInitializeEx(None,kind) };
        require(status.0==0||status.0==1,Refusal::Uia)?;
        Ok(Self(std::marker::PhantomData))
    }
}
impl Drop for Apartment { fn drop(&mut self){unsafe { CoUninitialize(); }} }

impl MarkerPair {
    fn recheck(&self)->Result<()> {
        require(pmv2_process()&&pmv2_thread(),Refusal::Dpi)?;
        let own=std::process::id(); let own_session=session(own)?;
        let a=&self.a;let b=&self.b;
        require(a.expected.title==TITLE_A&&b.expected.title==TITLE_B
            && a.expected.hwnd>0&&b.expected.hwnd>0&&a.expected.hwnd!=b.expected.hwnd
            && a.expected.process_id!=own&&b.expected.process_id!=own
            && a.expected.process_id!=b.expected.process_id
            && a.expected.thread_id!=b.expected.thread_id
            && a.session==own_session&&b.session==own_session
            && a.client==CLIENT&&b.client==CLIENT
            && a.marker_sha==b.marker_sha&&a.marker_sha.iter().any(|&x|x!=0),Refusal::Host)?;
        let mut monitors=[0isize;2];
        for (idx,d) in [a,b].iter().enumerate() {
            // The only HWNDs inspected here came from the original
            // authenticated host marker pair, not from a model/user locator.
            let e=&d.expected;let w=h(e.hwnd);
            require(owner_thread(w,e.process_id,e.thread_id)&&visible(w)&&pmv2_window(w)
                && unsafe { GetDpiForWindow(w) }==d.dpi&&d.dpi!=0
                && session(e.process_id)?==d.session,Refusal::Host)?;
            require(identity(Window::from_raw_hwnd(w.0)).as_ref()==Some(e),Refusal::Host)?;
            require(client_local(w)?==CLIENT&&outer(w)?==e.bounds,Refusal::Host)?;
            let (m,bounds)=monitor(w)?;
            require(contains(bounds,e.bounds),Refusal::Desktop)?;monitors[idx]=m;
        }
        require(monitors[0]==monitors[1]&&disjoint(a.expected.bounds,b.expected.bounds),Refusal::Desktop)
    }
    fn labels(&self)->Result<[String;2]> {
        let labels=picker_layout::verified_catalog_labels([(&self.a.expected.title[..],self.a.expected.bounds),
            (&self.b.expected.title[..],self.b.expected.bounds)]).map_err(|_|Refusal::Catalog)?;
        labels.try_into().map_err(|_|Refusal::Catalog)
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct OwnerStamp { window:isize, pid:u32, tid:u32, bounds:R }
impl OwnerStamp {
    fn check(self, expect_enabled:bool)->Result<()> {
        let w=h(self.window);
        require(self.pid==std::process::id()&&owner_thread(w,self.pid,self.tid)
            && top_visible(w)&&enabled(w)==expect_enabled&&pmv2_window(w)
            && unsafe { GetWindow(w,GW_OWNER) }.is_err()
            && class_is(w,OWNER_CLASS)&&title_is(w,OWNER_TITLE)
            && outer(w)?==self.bounds,Refusal::Owner)
    }
}
struct OwnedUiWindow { instance:HINSTANCE, stamp:OwnerStamp, _sta:Apartment }
unsafe extern "system" fn only_owned_default_proc(w:HWND,msg:u32,wp:WPARAM,lp:LPARAM)->LRESULT {
    // This is our private fixed class, no input or custom command receiver.
    unsafe { DefWindowProcW(w,msg,wp,lp) }
}
// Cleanup acts ONLY on the exact returned own window/class registration.
// This is intentionally independent of the operational deadline: expiration
// must not suppress safe cleanup. If original identity/absence is uncertain,
// refuse and leave final termination to the independently retained host job.
fn close_created_owner(instance:HINSTANCE,w:Option<HWND>,pid:u32,tid:u32)->Result<()>{
    require(pid==std::process::id()&&tid!=0&&local_tid()==tid,Refusal::Cleanup)?;
    if let Some(w)=w {
        if unsafe { IsWindow(Some(w)).as_bool() } {
            // No geometry/focus requirement for cleanup of our exact own
            // returned window; it may have moved/hidden during a refusal.
            // A reused/foreign/disabled ambiguous handle is never touched.
            require(owner_thread(w,pid,tid)&&class_is(w,OWNER_CLASS)&&title_is(w,OWNER_TITLE)
                && unsafe { GetAncestor(w,GA_ROOT) }==w&&enabled(w),Refusal::Cleanup)?;
            unsafe { DestroyWindow(w) }.map_err(|_|Refusal::Cleanup)?;
            require(!unsafe { IsWindow(Some(w)).as_bool() },Refusal::Cleanup)?;
        }
    }
    unsafe { UnregisterClassW(w!("ManusOwnedWgcDiagnosticOwner"),Some(instance)) }
        .map_err(|_|Refusal::Cleanup)
}
fn failed_after_cleanup<T>(reason:Refusal,cleanup:Result<()>)->Result<T>{
    match cleanup {Ok(())=>Err(reason),Err(_)=>Err(Refusal::Cleanup)}
}
impl OwnedUiWindow {
    fn create(init:&HostProof,at:Instant)->Result<Self> {
        deadline(at)?;
        require(init.phase==HostPhase::Init&&init.owner==0&&init.ui_tid==0,Refusal::Host)?;
        prepare_dpi(at)?;deadline(at)?;let sta=Apartment::enter(COINIT_APARTMENTTHREADED)?;
        verify_supported().map_err(|_|Refusal::Desktop)?;
        same_input_desktop(local_tid())?;init.pair.recheck()?;
        let module=unsafe { GetModuleHandleW(None) }.map_err(|_|Refusal::Owner)?;
        let instance=HINSTANCE(module.0);
        let pid=std::process::id();let tid=local_tid();
        let class=WNDCLASSW { hInstance:instance,lpfnWndProc:Some(only_owned_default_proc),
            lpszClassName:w!("ManusOwnedWgcDiagnosticOwner"),..Default::default() };
        deadline(at)?;
        require(unsafe { RegisterClassW(&class) }!=0,Refusal::Owner)?;
        if let Err(reason)=deadline(at){
            return failed_after_cleanup(reason,close_created_owner(instance,None,pid,tid));
        }
        // Normal creation of one fixed own visible window only, no
        // SetForegroundWindow/AttachThreadInput/forced focus. If it does
        // not naturally become foreground, refuse after exact own cleanup.
        let w=match unsafe { CreateWindowExW(WINDOW_EX_STYLE(0),
            w!("ManusOwnedWgcDiagnosticOwner"),w!("MANUS OWNED WGC DIAGNOSTIC OWNER"),
            WS_OVERLAPPED|WS_CAPTION|WS_SYSMENU|WS_VISIBLE,960,24,620,400,
            None,None,Some(instance),None) }{
            Ok(w)=>w,
            Err(_)=>return failed_after_cleanup(Refusal::Owner,close_created_owner(instance,None,pid,tid)),
        };
        let bounds=match outer(w){
            Ok(value)=>value,
            Err(reason)=>return failed_after_cleanup(reason,close_created_owner(instance,Some(w),pid,tid)),
        };
        let stamp=OwnerStamp{window:scalar(w),pid,tid,bounds};
        let owned=Self{instance,stamp,_sta:sta};
        let checked=(|| -> Result<()> {
            deadline(at)?;stamp.check(true)?;
            require(stamp.bounds==[960,24,1580,424],Refusal::Owner)?;
            let (m,b)=monitor(w)?;
            let (ma,_)=monitor(h(init.pair.a.expected.hwnd))?;
            require(m==ma&&contains(b,stamp.bounds)
                && disjoint(stamp.bounds,init.pair.a.expected.bounds)
                && disjoint(stamp.bounds,init.pair.b.expected.bounds)
                && unsafe { GetForegroundWindow() }==w,Refusal::Owner)?;
            deadline(at)
        })();
        match checked {Ok(())=>Ok(owned),Err(reason)=>failed_after_cleanup(reason,owned.close())}
    }
    fn close(self)->Result<()> {
        close_created_owner(self.instance,Some(h(self.stamp.window)),self.stamp.pid,self.stamp.tid)
        // _sta stays alive through the exact own cleanup call.
    }
}

struct ModalRequest { owner:OwnerStamp, labels:[String;2], target_bounds:[R;2], at:Instant }
#[derive(Clone, Copy, PartialEq, Eq)]
struct ModalStamp { dialog:isize,list:isize,button:isize }
struct ModalWitness { owner:OwnerStamp, modal:ModalStamp, row:usize }
fn wait_modal(req:&ModalRequest)->Result<ModalStamp> {
    loop {
        deadline(req.at)?;
        let front=unsafe { GetForegroundWindow() };
        if front==h(req.owner.window) {
            // The only pre-modal retry is a bounded read while our known
            // owner is still foreground. No foreign title/class/value read.
            require(owner_thread(front,req.owner.pid,req.owner.tid),Refusal::Owner)?;
            thread::sleep(Duration::from_millis(20));continue;
        }
        require(owner_thread(front,req.owner.pid,req.owner.tid),Refusal::Picker)?;
        require(unsafe { GetWindow(front,GW_OWNER) }.ok()==Some(h(req.owner.window))
            && class_is(front,"#32770")&&title_is(front,DIALOG_TITLE),Refusal::Picker)?;
        let list=unsafe { GetDlgItem(Some(front),i32::from(LIST_ID)) }.map_err(|_|Refusal::Picker)?;
        let button=unsafe { GetDlgItem(Some(front),i32::from(SNAPSHOT_ID)) }.map_err(|_|Refusal::Picker)?;
        let m=ModalStamp{dialog:scalar(front),list:scalar(list),button:scalar(button)};
        native_modal(req,m)?;
        return Ok(m);
    }
}
fn native_modal(req:&ModalRequest,m:ModalStamp)->Result<()> {
    deadline(req.at)?;same_input_desktop(req.owner.tid)?;
    require(pmv2_process()&&pmv2_thread(),Refusal::Dpi)?;req.owner.check(false)?;
    let dialog=h(m.dialog); let list=h(m.list);let button=h(m.button);
    require(m.dialog!=m.list&&m.dialog!=m.button&&m.list!=m.button&&m.dialog!=req.owner.window
        && unsafe { GetForegroundWindow() }==dialog
        && [dialog,list,button].iter().all(|&w|owner_thread(w,req.owner.pid,req.owner.tid)
            && visible(w)&&enabled(w)&&pmv2_window(w)),Refusal::Picker)?;
    require(unsafe { GetWindow(dialog,GW_OWNER) }.ok()==Some(h(req.owner.window))
        && top_visible(dialog)&&class_is(dialog,"#32770")&&title_is(dialog,DIALOG_TITLE)
        && unsafe { GetDlgItem(Some(dialog),i32::from(LIST_ID)) }.ok()==Some(list)
        && unsafe { GetDlgItem(Some(dialog),i32::from(SNAPSHOT_ID)) }.ok()==Some(button)
        && unsafe { GetParent(list) }.ok()==Some(dialog)
        && unsafe { GetParent(button) }.ok()==Some(dialog)
        && unsafe { GetDlgCtrlID(list) }==i32::from(LIST_ID)
        && unsafe { GetDlgCtrlID(button) }==i32::from(SNAPSHOT_ID)
        && class_is(list,"ListBox")&&class_is(button,"Button")&&title_is(button,SNAPSHOT_TITLE),
        Refusal::Picker)?;
    let (m1,bounds)=monitor(dialog)?;let (m2,_)=monitor(h(req.owner.window))?;
    let d=outer(dialog)?;
    require(m1==m2&&contains(bounds,d)&&req.target_bounds.iter().all(|&t|disjoint(t,d)),Refusal::Desktop)?;
    Ok(())
}
// Only three fixed read-only list messages, exact own modal/list validated
// immediately before/after. No pointers with caller-controlled buffer or
// action messages (BM_CLICK/LB_SETCURSEL/WM_COMMAND) in the driver.
enum ListRead { Count, Selected, Tag(usize) }
fn list_read(req:&ModalRequest,m:ModalStamp,query:ListRead)->Result<isize> {
    native_modal(req,m)?;
    let (msg,w)=match query {
        ListRead::Count=>(LB_GETCOUNT,0),
        ListRead::Selected=>(LB_GETCURSEL,0),
        ListRead::Tag(row)=>{
            require(row<2,Refusal::Picker)?;(LB_GETITEMDATA,row)
        }
    };
    let mut value=0usize;
    let ok=unsafe { SendMessageTimeoutW(h(m.list),msg,WPARAM(w),LPARAM(0),SMTO_ABORTIFHUNG|SMTO_BLOCK,250,Some(&mut value)) };
    require(ok.0!=0,Refusal::Picker)?;native_modal(req,m)?;
    Ok(value as isize)
}
fn list_state(req:&ModalRequest,m:ModalStamp)->Result<isize>{
    require(list_read(req,m,ListRead::Count)?==2 && list_read(req,m,ListRead::Tag(0))?==1
        && list_read(req,m,ListRead::Tag(1))?==2,Refusal::Catalog)?;
    list_read(req,m,ListRead::Selected)
}
fn ui_same(u:&IUIAutomation,a:&IUIAutomationElement,b:&IUIAutomationElement)->Result<bool>{
    unsafe { u.CompareElements(a,b) }.map(|b|b.as_bool()).map_err(|_|Refusal::Uia)
}
fn ui_name_is(e:&IUIAutomationElement,expected:&str)->Result<bool>{
    let name=unsafe { e.CurrentName() }.map_err(|_|Refusal::Uia)?;
    Ok(name.as_wide().iter().copied().eq(expected.encode_utf16()))
}
fn ui_visible_own(e:&IUIAutomationElement,pid:u32,kind:UIA_CONTROLTYPE_ID)->Result<()> {
    let got=unsafe { e.CurrentProcessId() }.map_err(|_|Refusal::Uia)?;
    let ty=unsafe { e.CurrentControlType() }.map_err(|_|Refusal::Uia)?;
    let on=unsafe { e.CurrentIsEnabled() }.map_err(|_|Refusal::Uia)?.as_bool();
    let off=unsafe { e.CurrentIsOffscreen() }.map_err(|_|Refusal::Uia)?.as_bool();
    require(u32::try_from(got).ok()==Some(pid)&&ty==kind&&on&&!off,Refusal::Uia)
}
fn ui_native(e:&IUIAutomationElement,h:HWND)->Result<()> {
    require(unsafe { e.CurrentNativeWindowHandle() }.map_err(|_|Refusal::Uia)?==h,Refusal::Uia)
}
fn ui_rect(e:&IUIAutomationElement)->Result<R> {
    let r=rect(unsafe { e.CurrentBoundingRectangle() }.map_err(|_|Refusal::Uia)?);
    require(nonempty(r),Refusal::Uia)?;Ok(r)
}
fn exact_row(u:&IUIAutomation,list:&IUIAutomationElement,label:&str)->Result<IUIAutomationElement>{
    // Search only immediate children of the already verified own LISTBOX,
    // exact fixed host-derived consent label; never root/descendant/wildcard
    // traversal, reading unrelated names or generic find-by-text.
    let value=VARIANT::from(BSTR::from(label));
    let condition=unsafe { u.CreatePropertyCondition(UIA_NamePropertyId,&value) }.map_err(|_|Refusal::Uia)?;
    let rows=unsafe { list.FindAll(TreeScope_Children,&condition) }.map_err(|_|Refusal::Uia)?;
    require(unsafe { rows.Length() }.map_err(|_|Refusal::Uia)?==1,Refusal::Catalog)?;
    let row=unsafe { rows.GetElement(0) }.map_err(|_|Refusal::Uia)?;
    require(ui_name_is(&row,label)?,Refusal::Catalog)?;
    Ok(row)
}
struct UiaObservation {
    list:IUIAutomationElement,button:IUIAutomationElement,
    a:IUIAutomationElement,b:IUIAutomationElement,
    selection:IUIAutomationSelectionPattern,
    a_item:IUIAutomationSelectionItemPattern,b_item:IUIAutomationSelectionItemPattern,
    a_boxes:FixedPickerBoxes,b_boxes:FixedPickerBoxes,
}
fn observe_uia(u:&IUIAutomation,req:&ModalRequest,m:ModalStamp)->Result<UiaObservation>{
    native_modal(req,m)?;
    let list=unsafe { u.ElementFromHandle(h(m.list)) }.map_err(|_|Refusal::Uia)?;
    let button=unsafe { u.ElementFromHandle(h(m.button)) }.map_err(|_|Refusal::Uia)?;
    ui_visible_own(&list,req.owner.pid,UIA_ListControlTypeId)?;
    ui_visible_own(&button,req.owner.pid,UIA_ButtonControlTypeId)?;
    ui_native(&list,h(m.list))?;ui_native(&button,h(m.button))?;
    require(ui_name_is(&button,SNAPSHOT_TITLE)?,Refusal::Uia)?;
    let a=exact_row(u,&list,&req.labels[0])?;let b=exact_row(u,&list,&req.labels[1])?;
    require(!ui_same(u,&a,&b)?,Refusal::Catalog)?;
    ui_visible_own(&a,req.owner.pid,UIA_ListItemControlTypeId)?;
    ui_visible_own(&b,req.owner.pid,UIA_ListItemControlTypeId)?;
    let a_item:IUIAutomationSelectionItemPattern=unsafe { a.GetCurrentPatternAs(UIA_SelectionItemPatternId) }.map_err(|_|Refusal::Uia)?;
    let b_item:IUIAutomationSelectionItemPattern=unsafe { b.GetCurrentPatternAs(UIA_SelectionItemPatternId) }.map_err(|_|Refusal::Uia)?;
    let a_parent=unsafe { a_item.CurrentSelectionContainer() }.map_err(|_|Refusal::Uia)?;
    let b_parent=unsafe { b_item.CurrentSelectionContainer() }.map_err(|_|Refusal::Uia)?;
    require(ui_same(u,&a_parent,&list)?&&ui_same(u,&b_parent,&list)?,Refusal::Uia)?;
    let selection:IUIAutomationSelectionPattern=unsafe { list.GetCurrentPatternAs(UIA_SelectionPatternId) }.map_err(|_|Refusal::Uia)?;
    require(!unsafe { selection.CurrentCanSelectMultiple() }.map_err(|_|Refusal::Uia)?.as_bool(),Refusal::Uia)?;
    let (_,mon)=monitor(h(m.dialog))?;
    let a_boxes=FixedPickerBoxes{
        monitor:mon,dialog_client:client_screen(h(m.dialog))?,
        list_client:client_screen(h(m.list))?,list_outer:outer(h(m.list))?,
        list_uia:ui_rect(&list)?,row_uia:ui_rect(&a)?,
        button_outer:outer(h(m.button))?,button_uia:ui_rect(&button)?,
    };
    let b_boxes=FixedPickerBoxes {row_uia:ui_rect(&b)?,..a_boxes};
    require(a_boxes.locally_consistent()&&b_boxes.locally_consistent()
        && disjoint(a_boxes.row_uia,b_boxes.row_uia),Refusal::Uia)?;
    native_modal(req,m)?;
    Ok(UiaObservation{list,button,a,b,selection,a_item,b_item,a_boxes,b_boxes})
}
fn selection_state(u:&IUIAutomation,o:&UiaObservation,req:&ModalRequest,m:ModalStamp,chosen:bool)->Result<usize>{
    let rows=unsafe { o.selection.GetCurrentSelection() }.map_err(|_|Refusal::Uia)?;
    let count=unsafe { rows.Length() }.map_err(|_|Refusal::Uia)?;
    let a=unsafe { o.a_item.CurrentIsSelected() }.map_err(|_|Refusal::Uia)?.as_bool();
    let b=unsafe { o.b_item.CurrentIsSelected() }.map_err(|_|Refusal::Uia)?.as_bool();
    let native=list_state(req,m)?;
    if !chosen {
        require(count==0&&!a&&!b&&picker_layout::list_error(native),Refusal::Consent)?;
        return Ok(usize::MAX);
    }
    require(count==1&&a&&!b&&(0..2).contains(&native),Refusal::Consent)?;
    let selected=unsafe { rows.GetElement(0) }.map_err(|_|Refusal::Uia)?;
    require(ui_same(u,&selected,&o.a)?&&!ui_same(u,&selected,&o.b)?,Refusal::Consent)?;
    Ok(native as usize)
}
fn same_uia(u:&IUIAutomation,first:&UiaObservation,next:&UiaObservation)->Result<()> {
    require(ui_same(u,&first.list,&next.list)?&&ui_same(u,&first.button,&next.button)?
        && ui_same(u,&first.a,&next.a)?&&ui_same(u,&first.b,&next.b)?
        && next.a_boxes.unchanged_from(first.a_boxes)&&next.b_boxes.unchanged_from(first.b_boxes),Refusal::Uia)
}
fn only_owned_modal_worker(req:ModalRequest)->Result<ModalWitness>{
    // Entire UIA proxy lifetime resides on a separate MTA thread with no
    // owned windows. The apartment guard drops after every COM proxy.
    deadline(req.at)?;
    let _com=Apartment::enter(COINIT_MULTITHREADED)?;
    let m=wait_modal(&req)?;
    deadline(req.at)?;
    let u:IUIAutomation=unsafe { CoCreateInstance(&CUIAutomation,None,CLSCTX_INPROC_SERVER) }.map_err(|_|Refusal::Uia)?;
    let first=observe_uia(&u,&req,m)?;
    selection_state(&u,&first,&req,m,false)?;
    let before_select=observe_uia(&u,&req,m)?;
    same_uia(&u,&first,&before_select)?;
    selection_state(&u,&before_select,&req,m,false)?;
    native_modal(&req,m)?;
    deadline(req.at)?;
    // ONE semantic selection on the exact locally-owned list item only.
    unsafe { before_select.a_item.Select() }.map_err(|_|Refusal::Consent)?;
    let selected=observe_uia(&u,&req,m)?;
    same_uia(&u,&first,&selected)?;
    let row=selection_state(&u,&selected,&req,m,true)?;
    let before_invoke=observe_uia(&u,&req,m)?;
    same_uia(&u,&selected,&before_invoke)?;
    require(selection_state(&u,&before_invoke,&req,m,true)?==row,Refusal::Consent)?;
    let invoke:IUIAutomationInvokePattern=unsafe { before_invoke.button.GetCurrentPatternAs(UIA_InvokePatternId) }.map_err(|_|Refusal::Uia)?;
    require(selection_state(&u,&before_invoke,&req,m,true)?==row,Refusal::Consent)?;
    native_modal(&req,m)?;
    deadline(req.at)?;
    // Separate actual explicit semantic consent. No alternate control,
    // key, mouse location, generic Invoke or retry. Original product modal
    // callback/opaque Selection must agree after this returns.
    unsafe { invoke.Invoke() }.map_err(|_|Refusal::Consent)?;
    deadline(req.at)?;
    Ok(ModalWitness{owner:req.owner,modal:m,row})
}

struct SelectedAOnce { pre:HostProof, selected:Selection, reservation:Reservation<'static> }
fn choose_owned_a(owner:&OwnedUiWindow,pre:HostProof,at:Instant)->Result<SelectedAOnce>{
    deadline(at)?;
    require(pre.phase==HostPhase::PrePicker&&pre.owner==owner.stamp.window
        && pre.ui_tid==owner.stamp.tid&&local_tid()==owner.stamp.tid,Refusal::Host)?;
    owner.stamp.check(true)?;same_input_desktop(owner.stamp.tid)?;
    pre.pair.recheck()?;
    require(unsafe { GetForegroundWindow() }==h(owner.stamp.window),Refusal::Owner)?;
    deadline(at)?;let reservation=reserve_capture().map_err(|_|Refusal::Capture)?;
    deadline(at)?;require(picker_receipt::arm(owner.stamp.window),Refusal::Picker)?;
    let modal_at=modal_deadline(Instant::now(),at)?;
    let request=ModalRequest{owner:owner.stamp,labels:pre.pair.labels()?,
        target_bounds:[pre.pair.a.expected.bounds,pre.pair.b.expected.bounds],at:modal_at};
    deadline(modal_at)?;
    let worker=thread::Builder::new().spawn(move||only_owned_modal_worker(request)).map_err(|_|Refusal::Uia)?;
    // Ordinary product dialog, not replacement or selection constructor.
    // Refusal may block in this modal; independently retained host job
    // watchdog bounds it. Never force-close or send synthetic cancel input.
    // A delayed worker spawn must not authorize a fresh modal after expiry.
    // The worker has the same or earlier deadline; join it even on refusal.
    let ordinary=match super::owned_onset_deadline::arm(
        super::owned_onset_deadline::Effect::Picker,modal_at) {
        Ok(_scope)=>choose_once(owner.stamp.window,&reservation).map_err(|_|Refusal::Picker),
        Err(_)=>Err(Refusal::Deadline),
    };
    let observed=worker.join().map_err(|_|Refusal::Uia)??;
    deadline(modal_at)?;
    let selected=ordinary?.ok_or(Refusal::Picker)?;
    let receipt=picker_receipt::take().ok_or(Refusal::Picker)?;
    require(observed.owner==owner.stamp&&receipt.matches_witness(owner.stamp.window,
        observed.modal.dialog,observed.modal.list,observed.modal.button,2,observed.row),
        Refusal::Consent)?;
    require(selected.0==pre.pair.a.expected&&selected.0!=pre.pair.b.expected,Refusal::Selection)?;
    owner.stamp.check(true)?;
    require(!unsafe { IsWindow(Some(h(observed.modal.dialog))).as_bool() },Refusal::Cleanup)?;
    pre.pair.recheck()?;deadline(modal_at)?;
    Ok(SelectedAOnce{pre,selected,reservation})
}
struct CapturedAOnce { pre_capture:HostProof }
fn capture_owned_a_once(owner:&OwnedUiWindow, selected:SelectedAOnce, fresh:HostProof,at:Instant)->Result<CapturedAOnce>{
    deadline(at)?;let SelectedAOnce{pre,selected,reservation}=selected;
    pre.same_next(&fresh,HostPhase::PreCapture)?;
    require(fresh.owner==owner.stamp.window&&fresh.ui_tid==owner.stamp.tid&&local_tid()==owner.stamp.tid,
        Refusal::Host)?;
    owner.stamp.check(true)?;same_input_desktop(owner.stamp.tid)?;
    fresh.pair.recheck()?;
    require(selected.0==fresh.pair.a.expected&&selected.0!=fresh.pair.b.expected,Refusal::Selection)?;
    let fixture=FixtureEpoch{generation:MarkerGeneration::A};
    let capture=CaptureEpoch{fixture:&fixture};
    deadline(at)?;
    let lease=owned_capture_receipt::arm(&selected.0,&fixture,&capture).ok_or(Refusal::Capture)?;
    if let Err(e)=deadline(at){drop(lease);return Err(e);}
    // Actual opaque selection and original reservation consumed exactly once.
    // Any error immediately retires the one-use lease and refuses.
    let mut png={
        let _scope=match super::owned_onset_deadline::arm(
            super::owned_onset_deadline::Effect::Capture,at) {
            Ok(scope)=>scope,
            Err(_)=>{drop(lease);return Err(Refusal::Deadline);}
        };
        match capture_once(selected,reservation) {
            Ok(png)=>png,
            Err(_)=>{drop(lease);return Err(Refusal::Capture);}
        }
    };
    // The ordinary capture already performed stop. If the shared absolute
    // deadline was crossed, retire the lease and wipe the private returned
    // Vec best-effort; never mint a late result or start another capture.
    if let Err(e)=deadline(at){png.fill(0);drop(lease);return Err(e);}
    // No clone, replacement allocation, image export, model or coordinate.
    let frame=owned_capture_receipt::take(lease,png).ok_or(Refusal::Capture)?;
    owned_marker_png::verify_selected_a(&fixture,&capture,frame).map_err(|_|Refusal::Marker)?;
    deadline(at)?;
    require(capture_state()=="ready",Refusal::Capture)?;
    fresh.pair.recheck()?;deadline(at)?;
    Ok(CapturedAOnce{pre_capture:fresh})
}
fn verify_post_capture(owner:&OwnedUiWindow,captured:CapturedAOnce,post:HostProof,at:Instant)->Result<HostProof>{
    deadline(at)?;
    captured.pre_capture.same_next(&post,HostPhase::PostCapture)?;
    require(post.owner==owner.stamp.window&&post.ui_tid==owner.stamp.tid,Refusal::Host)?;
    same_input_desktop(owner.stamp.tid)?;post.pair.recheck()?;
    deadline(at)?;
    // No close happens here; the outer owning caller ALWAYS attempts exact
    // own cleanup, even on refusal/expiry, before any possible FINISH.
    Ok(post)
}


// Separate fixed role implementation, still NOT registered or activated
// in the Stage C compile-only R2 source. Actual host must use one verified
// no-console harness image and exact ignored test path; no other entry.
#[path = "owned_gui_host_wire.rs"]
mod host_wire;

fn fixed_host_owned_window_capture_impl()->Result<()> {
    let (mut link,init)=host_wire::FixedHostLink::begin()?;
    // The one exact Rust role absolute deadline, minted before own-image
    // hash/initial host frame, flows through all local stages unchanged.
    // The original external host's earlier deadline remains independent.
    let at=link.absolute_at();
    let owner=OwnedUiWindow::create(&init,at)?;
    let original=owner.stamp;
    let outcome=(|| -> Result<HostProof> {
        deadline(at)?;let pre=link.pre_picker(&init,original)?;
        let selection=choose_owned_a(&owner,pre,at)?;
        deadline(at)?;let fresh=link.pre_capture(&selection,original)?;
        let captured=capture_owned_a_once(&owner,selection,fresh,at)?;
        deadline(at)?;let post=link.post_capture(&captured,original)?;
        verify_post_capture(&owner,captured,post,at)
    })();
    // Even if an actual modal/capture or proof fails, always attempt exact
    // own close now. If a blocking call never returned, only the external
    // retained job watchdog can certify teardown; no local positive.
    let cleanup=owner.close();
    let closed=match (outcome,cleanup) {
        (Ok(proof),Ok(()))=>proof,
        (Err(reason),Ok(()))=>return Err(reason),
        (_,Err(_))=>return Err(Refusal::Cleanup),
    };
    deadline(at)?;link.finish(&closed,original)
}

#[test]
fn bounded_modal_uses_original_role_deadline_without_reset(){
    let now=Instant::now();
    let short=now+Duration::from_millis(1);
    let long=now+Duration::from_secs(30);
    assert!(modal_deadline(now,short).ok()==Some(short));
    assert!(modal_deadline(now,long).ok()==Some(now+MODAL_BUDGET));
    assert!(modal_deadline(short,short).is_err());
    assert!(modal_deadline(long,short).is_err());
}

#[test]
#[ignore = "only exact independently retained disposable owned Stage C host"]
fn fixed_host_owned_window_capture() {
    // Closed static failure only. The parent independently requires exact
    // phase receipts, terminal pipes, original exits and cleanup. Never
    // print errors, HWNDs, titles, image bytes, paths or model data.
    assert!(fixed_host_owned_window_capture_impl().is_ok(),"owned_stagec_refused");
}

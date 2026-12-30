//! Directly adapted Freefall Windows FixtureApp at pinned MIT commit
//! 9c899c04a16f013cac4e5ec325580dcf4c4253e4, upstream
//! clients/windows/src/bin/fixture.rs blob b81ca29d36f410876102d26df2a5b8d293b85f96.
//! Copyright (c) 2026 Freefall contributors. Complete, unchanged MIT notice:
//! public/licenses/freefall-mit.txt (blob 87ad63f884afba7ccea1ef3dade5e8a0885d172f).
//!
//! Actual test-only Win32 example. Same process, two distinct top-level
//! HWNDs, same standard button label, fixed synthetic fields, independent
//! effect counters. The owned topmost decoy covers the target's Name marker
//! but not its button/counter, distinguishing selected WGC from a desktop crop. The product alone invokes the selected control; this
//! fixture never captures, enumerates, reads or acts on a foreign window.
//! No installation, no generic input, network, provider or private data.
//! Not an auto-run target or an alternate production consent path.

#[cfg(not(windows))]
fn main() {
    eprintln!("freefall-invoke-fixture is a Win32 app; it runs on Windows only");
    std::process::exit(2);
}

#[cfg(windows)]
fn main() {
    if std::env::var("MANUS_FREEFALL_INVOKE_FIXTURE").ok().as_deref() != Some("1") {
        eprintln!("fixture: explicit test-only opt-in required");
        std::process::exit(2);
    }
    if app::run().is_err() {
        // Fixed failure text only; no arbitrary OS or fixture data output.
        eprintln!("fixture: failed");
        std::process::exit(1);
    }
}

#[cfg(windows)]
mod app {
    use std::{cell::Cell, io::Write};

    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::Graphics::Gdi::{COLOR_WINDOW, HBRUSH};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::{
        BN_CLICKED, BS_PUSHBUTTON, CreateWindowExW, DefWindowProcW, DispatchMessageW, ES_AUTOHSCROLL, ES_PASSWORD,
        GetDlgItem, GetMessageW, HMENU, IDC_ARROW, KillTimer, LoadCursorW, MSG, PostQuitMessage, RegisterClassW,
        SW_SHOWNOACTIVATE, SetTimer, SetWindowTextW, ShowWindow, TranslateMessage, WINDOW_EX_STYLE, WINDOW_STYLE,
        WM_COMMAND, WM_DESTROY, WM_TIMER, WNDCLASSW, WS_BORDER, WS_CHILD, WS_EX_TOPMOST, WS_POPUP, WS_TABSTOP, WS_VISIBLE,
    };
    use windows::core::{PCWSTR, w};

    const NAME_ID: i32 = 1;
    const PASSWORD_ID: i32 = 2;
    const BUTTON_ID: i32 = 3;
    const STATUS_ID: i32 = 4;
    // The upstream synthetic secret. Never read it or emit it.
    const SECRET: &str = "fixture-secret-7f3a";
    const LIFETIME_MS: u32 = 120_000;

    std::thread_local! {
        static TARGET_HWND: Cell<isize> = const { Cell::new(0) };
        static DECOY_HWND: Cell<isize> = const { Cell::new(0) };
        static TARGET_COUNT: Cell<u32> = const { Cell::new(0) };
        static DECOY_COUNT: Cell<u32> = const { Cell::new(0) };
    }

    fn emit(line: &str) -> bool {
        let mut sink = std::io::stdout().lock();
        sink.write_all(line.as_bytes()).and_then(|()| sink.flush()).is_ok()
    }

    fn fail() -> LRESULT {
        let _ = emit("fixture-failed\n");
        // SAFETY: only quits this fixture's own message loop.
        unsafe { PostQuitMessage(1) };
        LRESULT(0)
    }

    fn own_effect(hwnd: HWND, lparam: LPARAM) -> LRESULT {
        // WM_COMMAND must come from this exact window's own standard button,
        // not a menu, sibling button or synthetic counter increment.
        let Ok(button) = (unsafe { GetDlgItem(Some(hwnd), BUTTON_ID) }) else {
            return fail();
        };
        if button.0 as isize != lparam.0 {
            return fail();
        }
        let is_target = TARGET_HWND.with(|h| h.get() == hwnd.0 as isize);
        let is_decoy = DECOY_HWND.with(|h| h.get() == hwnd.0 as isize);
        if is_target == is_decoy {
            return fail();
        }
        let increment = |count: &Cell<u32>| {
            let next = count.get().checked_add(1)?;
            if next > 2 {
                return None;
            }
            count.set(next);
            Some(next)
        };
        let count = if is_target { TARGET_COUNT.with(increment) } else { DECOY_COUNT.with(increment) };
        let Some(count) = count else {
            return fail();
        };
        let Ok(status) = (unsafe { GetDlgItem(Some(hwnd), STATUS_ID) }) else {
            return fail();
        };
        let role = if is_target { "target" } else { "decoy" };
        let visible = format!("{role} count: {count}");
        let wide: Vec<u16> = visible.encode_utf16().chain(Some(0)).collect();
        // Visible independent effect state belongs only to this exact own root.
        if unsafe { SetWindowTextW(status, PCWSTR(wide.as_ptr())) }.is_err()
            || !emit(&format!("effect {role} count={count}\n")) {
            return fail();
        }
        LRESULT(0)
    }

    extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        match msg {
            WM_COMMAND
                if (wparam.0 & 0xFFFF) as i32 == BUTTON_ID && ((wparam.0 >> 16) & 0xFFFF) as u32 == BN_CLICKED =>
            {
                own_effect(hwnd, lparam)
            }
            WM_TIMER if wparam.0 == 1 && TARGET_HWND.with(|h| h.get() == hwnd.0 as isize) => {
                // SAFETY: upstream fixture's own lifetime timer; this loop
                // terminates both windows with the original process.
                unsafe {
                    let _ = KillTimer(Some(hwnd), 1);
                    PostQuitMessage(0);
                }
                LRESULT(0)
            }
            WM_DESTROY => {
                // SAFETY: both test windows share this one thread/process.
                unsafe { PostQuitMessage(0) };
                LRESULT(0)
            }
            // SAFETY: default handling for everything else.
            _ => unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) },
        }
    }

    // Verbatim upstream fixture.rs child() helper.
    fn child(
        parent: HWND,
        class: PCWSTR,
        title: PCWSTR,
        style: u32,
        id: i32,
        rect: [i32; 4],
    ) -> windows::core::Result<HWND> {
        // SAFETY: a child window of our own top-level window.
        unsafe {
            CreateWindowExW(
                WINDOW_EX_STYLE(0),
                class,
                title,
                WS_CHILD | WS_VISIBLE | WINDOW_STYLE(style),
                rect[0],
                rect[1],
                rect[2],
                rect[3],
                Some(parent),
                Some(HMENU(id as isize as *mut _)),
                None,
                None,
            )
        }
    }

    fn own_window(
        class: PCWSTR,
        instance: windows::Win32::Foundation::HINSTANCE,
        target: bool,
    ) -> windows::core::Result<HWND> {
        let (title, y, plain, count) = if target {
            (w!("MANUS FREEFALL INVOKE TARGET"), 180, w!("fixture-target"), w!("target count: 0"))
        } else {
            (w!("MANUS FREEFALL INVOKE DECOY"), 40, w!("fixture-decoy"), w!("decoy count: 0"))
        };
        // Direct upstream window/control layout, with two owned windows and
        // a fixed visible status field. The decoy stays nonactivating and
        // topmost over the target's Name row, not the button/status region.
        // This is our own fixed synthetic window, not arbitrary z-order input.
        let hwnd = unsafe {
            CreateWindowExW(
                if target { WINDOW_EX_STYLE(0) } else { WS_EX_TOPMOST },
                class,
                title,
                WS_POPUP | WS_BORDER,
                120,
                y,
                440,
                200,
                None,
                None,
                Some(instance),
                None,
            )?
        };
        child(hwnd, w!("STATIC"), w!("Name"), 0, 100, [12, 16, 80, 20])?;
        child(
            hwnd,
            w!("EDIT"),
            plain,
            (WS_BORDER | WS_TABSTOP).0 | ES_AUTOHSCROLL as u32,
            NAME_ID,
            [100, 12, 300, 26],
        )?;
        child(hwnd, w!("STATIC"), w!("Password"), 0, 101, [12, 56, 80, 20])?;
        let secret: Vec<u16> = SECRET.encode_utf16().chain(Some(0)).collect();
        child(
            hwnd,
            w!("EDIT"),
            PCWSTR(secret.as_ptr()),
            (WS_BORDER | WS_TABSTOP).0 | (ES_PASSWORD | ES_AUTOHSCROLL) as u32,
            PASSWORD_ID,
            [100, 52, 300, 26],
        )?;
        child(
            hwnd,
            w!("BUTTON"),
            w!("Press me"),
            WS_TABSTOP.0 | BS_PUSHBUTTON as u32,
            BUTTON_ID,
            [100, 110, 140, 34],
        )?;
        child(hwnd, w!("STATIC"), count, 0, STATUS_ID, [250, 116, 168, 24])?;
        if !target {
            // This visible label lies inside the owned overlap, covering
            // the other window's Name text in a desktop crop. The actual
            // selected WGC still must show the target's own Name instead.
            child(hwnd, w!("STATIC"), w!("DECOY COVER MARKER"), 0, 102, [100, 160, 240, 24])?;
        }
        Ok(hwnd)
    }

    pub fn run() -> Result<(), ()> {
        // SAFETY: upstream Win32 window class and message loop, with fixed
        // same-process distinct windows. No desktop capture/enumeration.
        unsafe {
            let instance = GetModuleHandleW(None).map_err(|_| ())?;
            let class = w!("ManusFreefallInvokeFixture");
            let wc = WNDCLASSW {
                lpfnWndProc: Some(wndproc),
                hInstance: instance.into(),
                lpszClassName: class,
                hCursor: LoadCursorW(None, IDC_ARROW).map_err(|_| ())?,
                hbrBackground: HBRUSH((COLOR_WINDOW.0 + 1) as isize as *mut _),
                ..Default::default()
            };
            if RegisterClassW(&wc) == 0 {
                return Err(());
            }
            let target = own_window(class, instance.into(), true).map_err(|_| ())?;
            let decoy = own_window(class, instance.into(), false).map_err(|_| ())?;
            if target == decoy {
                return Err(());
            }
            TARGET_HWND.with(|h| h.set(target.0 as isize));
            DECOY_HWND.with(|h| h.set(decoy.0 as isize));
            let _ = ShowWindow(target, SW_SHOWNOACTIVATE);
            let _ = ShowWindow(decoy, SW_SHOWNOACTIVATE);
            if SetTimer(Some(target), 1, LIFETIME_MS, None) == 0 || !emit("fixture-ready\n") {
                return Err(());
            }
            let mut msg = MSG::default();
            // Upstream message-loop rule: GetMessage < 0 is error, 0 quits;
            // positive messages alone are translated/dispatched.
            loop {
                let status = GetMessageW(&mut msg, None, 0, 0).0;
                if status < 0 {
                    return Err(());
                }
                if status == 0 {
                    if msg.wParam.0 != 0 {
                        return Err(());
                    }
                    return Ok(());
                }
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    }
}

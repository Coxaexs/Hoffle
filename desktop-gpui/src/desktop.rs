//! What the Electron shell (desktop/src/main.js) adds around the web app, done natively on macOS:
//! the dock badge (`app.setBadgeCount`), notifications (`desktop-notification`), and the menu-bar
//! item with Open Hoffle, Toggle Mute and Quit Hoffle (`createTray`).

use smol::channel::{Receiver, Sender, unbounded};

/// What the menu-bar item asks the app to do.
#[derive(Clone, Copy, Debug)]
pub enum TrayAction {
    Open,
    ToggleMute,
    Quit,
    /// The push-to-talk key went down or up while another app was in front.
    Ptt(bool),
    /// The whisper key went down or up while another app was in front.
    Whisper(bool),
}

#[cfg(target_os = "macos")]
#[allow(unexpected_cfgs)]
mod mac {
    use super::TrayAction;
    use cocoa::base::{id, nil};
    use cocoa::foundation::{NSSize, NSString};
    use objc::declare::ClassDecl;
    use objc::runtime::{Class, Object, Sel};
    use objc::{class, msg_send, sel, sel_impl};
    use std::ffi::c_void;
    use std::sync::OnceLock;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static SENDER: OnceLock<smol::channel::Sender<TrayAction>> = OnceLock::new();

    fn ns(text: &str) -> id {
        unsafe { NSString::alloc(nil).init_str(text) }
    }

    /// `app.setBadgeCount(n)`: the number on the dock icon, nothing at 0.
    pub fn set_badge(count: u32) {
        crate::objc_guard::run("desktop.rs set_badge", move || {
        unsafe {
            let app: id = msg_send![class!(NSApplication), sharedApplication];
            let tile: id = msg_send![app, dockTile];
            if tile == nil {
                return;
            }
            let label = if count == 0 { nil } else { ns(&count.to_string()) };
            let _: () = msg_send![tile, setBadgeLabel: label];
        }
    }).unwrap_or_default()
    }

    /// Whether this app is the one in front (document.hasFocus()).
    pub fn app_active() -> bool {
        crate::objc_guard::run("desktop.rs app_active", move || {
        unsafe {
            let app: id = msg_send![class!(NSApplication), sharedApplication];
            let active: bool = msg_send![app, isActive];
            active
        }
    }).unwrap_or_default()
    }

    extern "C" fn open(_: &Object, _: Sel, _: id) {
        if let Some(s) = SENDER.get() {
            let _ = s.try_send(TrayAction::Open);
        }
    }
    extern "C" fn mute(_: &Object, _: Sel, _: id) {
        if let Some(s) = SENDER.get() {
            let _ = s.try_send(TrayAction::ToggleMute);
        }
    }
    extern "C" fn quit(_: &Object, _: Sel, _: id) {
        if let Some(s) = SENDER.get() {
            let _ = s.try_send(TrayAction::Quit);
        }
    }

    fn target_class() -> &'static Class {
        static CLASS: OnceLock<usize> = OnceLock::new();
        let ptr = *CLASS.get_or_init(|| {
            let mut decl = ClassDecl::new("HoffleTrayTarget", class!(NSObject)).expect("HoffleTrayTarget");
            unsafe {
                decl.add_method(sel!(openHoffle:), open as extern "C" fn(&Object, Sel, id));
                decl.add_method(sel!(toggleMute:), mute as extern "C" fn(&Object, Sel, id));
                decl.add_method(sel!(quitHoffle:), quit as extern "C" fn(&Object, Sel, id));
            }
            decl.register() as *const Class as usize
        });
        unsafe { &*(ptr as *const Class) }
    }

    static STATUS_ITEM: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

    /// The menu-bar item (0 before it is up), for mac/menubar.rs.
    pub fn status_item() -> usize {
        STATUS_ITEM.load(std::sync::atomic::Ordering::Relaxed)
    }

    /// The status item: the app icon at 18pt and its menu.
    pub fn install_tray(sender: smol::channel::Sender<TrayAction>, icon_png: &[u8]) {
        crate::objc_guard::run("desktop.rs install_tray", move || {
        if SENDER.set(sender).is_err() {
            return;
        }
        unsafe {
            let target: id = msg_send![target_class(), new];
            let bar: id = msg_send![class!(NSStatusBar), systemStatusBar];
            // NSVariableStatusItemLength
            let item: id = msg_send![bar, statusItemWithLength: -1.0f64];
            if item == nil {
                return;
            }
            let _: id = msg_send![item, retain];
            STATUS_ITEM.store(item as usize, std::sync::atomic::Ordering::Relaxed);
            let button: id = msg_send![item, button];
            if button == nil {
                return;
            }
            let data: id = msg_send![class!(NSData), dataWithBytes: icon_png.as_ptr() length: icon_png.len()];
            let image: id = msg_send![class!(NSImage), alloc];
            let image: id = msg_send![image, initWithData: data];
            if image != nil {
                let _: () = msg_send![image, setSize: NSSize::new(18., 18.)];
                let _: () = msg_send![button, setImage: image];
            } else {
                let _: () = msg_send![button, setTitle: ns("Hoffle")];
            }
            let _: () = msg_send![button, setToolTip: ns("Hoffle")];

            let menu: id = msg_send![class!(NSMenu), alloc];
            let menu: id = msg_send![menu, initWithTitle: ns("Hoffle")];
            let add = |title: &str, action: Sel| {
                let entry: id = msg_send![class!(NSMenuItem), alloc];
                let entry: id = msg_send![entry, initWithTitle: ns(title) action: action keyEquivalent: ns("")];
                let _: () = msg_send![entry, setTarget: target];
                let _: () = msg_send![menu, addItem: entry];
            };
            add("Open Hoffle", sel!(openHoffle:));
            add("Toggle Mute", sel!(toggleMute:));
            let separator: id = msg_send![class!(NSMenuItem), separatorItem];
            let _: () = msg_send![menu, addItem: separator];
            add("Quit Hoffle", sel!(quitHoffle:));
            let _: () = msg_send![item, setMenu: menu];
        }
    }).unwrap_or_default()
    }

    // --- The global mute hotkey (main.js bindMuteHotkey / Electron's globalShortcut) ----------
    // Carbon's RegisterEventHotKey, as Electron uses: system-wide, and no permission needed.
    #[repr(C)]
    struct EventTypeSpec {
        class: u32,
        kind: u32,
    }
    #[repr(C)]
    struct EventHotKeyId {
        signature: u32,
        id: u32,
    }
    #[link(name = "Carbon", kind = "framework")]
    unsafe extern "C" {
        fn GetApplicationEventTarget() -> *mut std::ffi::c_void;
        fn InstallEventHandler(
            target: *mut std::ffi::c_void,
            handler: extern "C" fn(*mut std::ffi::c_void, *mut std::ffi::c_void, *mut std::ffi::c_void) -> i32,
            count: usize,
            list: *const EventTypeSpec,
            user: *mut std::ffi::c_void,
            out: *mut *mut std::ffi::c_void,
        ) -> i32;
        fn RegisterEventHotKey(code: u32, modifiers: u32, id: EventHotKeyId, target: *mut std::ffi::c_void, options: u32, out: *mut *mut std::ffi::c_void) -> i32;
        fn UnregisterEventHotKey(hotkey: *mut std::ffi::c_void) -> i32;
    }

    extern "C" fn hotkey_pressed(_: *mut std::ffi::c_void, _: *mut std::ffi::c_void, _: *mut std::ffi::c_void) -> i32 {
        if let Some(s) = SENDER.get() {
            let _ = s.try_send(TrayAction::ToggleMute);
        }
        0
    }

    /// Binds `combo` (the voice settings' "ctrl-shift-m" form; Ctrl is Cmd here, as the web's
    /// CommandOrControl) as the system-wide mute toggle, replacing the last one; "" unbinds.
    pub fn set_mute_hotkey(combo: &str) {
        static HANDLER: OnceLock<()> = OnceLock::new();
        static CURRENT: std::sync::Mutex<usize> = std::sync::Mutex::new(0);
        let Some((code, modifiers)) = carbon_combo(combo) else {
            let mut current = CURRENT.lock().unwrap();
            if *current != 0 {
                unsafe { UnregisterEventHotKey(*current as *mut _) };
                *current = 0;
            }
            return;
        };
        unsafe {
            HANDLER.get_or_init(|| {
                // kEventClassKeyboard 'keyb', kEventHotKeyPressed 5
                let spec = EventTypeSpec { class: u32::from_be_bytes(*b"keyb"), kind: 5 };
                let mut out = std::ptr::null_mut();
                InstallEventHandler(GetApplicationEventTarget(), hotkey_pressed, 1, &spec, std::ptr::null_mut(), &mut out);
            });
            let mut current = CURRENT.lock().unwrap();
            if *current != 0 {
                UnregisterEventHotKey(*current as *mut _);
                *current = 0;
            }
            let mut out = std::ptr::null_mut();
            let id = EventHotKeyId { signature: u32::from_be_bytes(*b"HOFM"), id: 1 };
            let status = RegisterEventHotKey(code, modifiers, id, GetApplicationEventTarget(), 0, &mut out);
            crate::trace(format!("mute hotkey {combo}: key {code:#x}, modifiers {modifiers:#x}, status {status}"));
            if status == 0 {
                *current = out as usize;
            }
        }
    }

    // --- Global push-to-talk (main.js's uiohook keyboard hook) ---------------------------------
    // While another app is in front, a listen-only event tap hears the key go down and up. macOS
    // only lets it hear keys with Input Monitoring permission; without it, push to talk works while
    // Hoffle is in front, as in the desktop app without its hook.
    static PTT_CODE: std::sync::atomic::AtomicI32 = std::sync::atomic::AtomicI32::new(-1);
    static PTT_HELD: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    static WHISPER_CODE: std::sync::atomic::AtomicI32 = std::sync::atomic::AtomicI32::new(-1);
    static WHISPER_HELD: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGPreflightListenEventAccess() -> bool;
        fn CGRequestListenEventAccess() -> bool;
    }

    /// Whether macOS lets this app hear keys while another app is in front (Input Monitoring).
    pub fn ptt_access() -> bool {
        // SAFETY: a plain CoreGraphics query.
        unsafe { CGPreflightListenEventAccess() }
    }

    /// Listens for `key` (the voice settings' "space", "f", "f5"…) system-wide; None stops.
    pub fn set_ptt_key(key: Option<&str>) {
        use std::sync::atomic::Ordering;
        let code = key.and_then(|k| carbon_combo(&format!("shift-{k}")).map(|(c, _)| c as i32)).unwrap_or(-1);
        PTT_CODE.store(code, Ordering::Relaxed);
        PTT_HELD.store(false, Ordering::Relaxed);
        if code < 0 {
            return;
        }
        ask_key_access();
        ensure_key_monitor();
    }

    /// The first time a key to hold is wanted, macOS asks for Input Monitoring (its own prompt).
    fn ask_key_access() {
        static ASKED: OnceLock<()> = OnceLock::new();
        ASKED.get_or_init(|| {
            if !ptt_access() {
                // SAFETY: shows the system prompt, once.
                unsafe {
                    CGRequestListenEventAccess();
                }
            }
        });
    }

    /// Listens for the whisper key system-wide the same way; None stops.
    pub fn set_whisper_key(key: Option<&str>) {
        use std::sync::atomic::Ordering;
        let code = key.filter(|k| !k.is_empty()).and_then(|k| carbon_combo(&format!("shift-{k}")).map(|(c, _)| c as i32)).unwrap_or(-1);
        WHISPER_CODE.store(code, Ordering::Relaxed);
        WHISPER_HELD.store(false, Ordering::Relaxed);
        if code >= 0 {
            ask_key_access();
            ensure_key_monitor();
        }
    }

    // A listen-only CGEventTap, which Input Monitoring is enough for (an NSEvent global monitor
    // wants Accessibility for keys). Values from CoreGraphics/CGEventTypes.h.
    const SESSION_TAP: u32 = 1; // kCGSessionEventTap
    const TAIL_APPEND: u32 = 1; // kCGTailAppendEventTap
    const LISTEN_ONLY: u32 = 1; // kCGEventTapOptionListenOnly
    const KEY_DOWN: u32 = 10;
    const KEY_UP: u32 = 11;
    const DISABLED_BY_TIMEOUT: u32 = 0xFFFF_FFFE;
    const DISABLED_BY_USER_INPUT: u32 = 0xFFFF_FFFF;
    const KEYCODE_FIELD: u32 = 9; // kCGKeyboardEventKeycode

    type TapCallback = extern "C" fn(proxy: *mut c_void, kind: u32, event: *mut c_void, user: *mut c_void) -> *mut c_void;

    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGEventTapCreate(tap: u32, place: u32, options: u32, mask: u64, callback: TapCallback, user: *mut c_void) -> *mut c_void;
        fn CGEventTapEnable(tap: *mut c_void, enable: bool);
        fn CGEventGetIntegerValueField(event: *mut c_void, field: u32) -> i64;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        static kCFRunLoopCommonModes: *const c_void;
        fn CFMachPortCreateRunLoopSource(allocator: *const c_void, port: *mut c_void, order: isize) -> *mut c_void;
        fn CFRunLoopGetMain() -> *mut c_void;
        fn CFRunLoopAddSource(run_loop: *mut c_void, source: *mut c_void, mode: *const c_void);
    }

    /// The tap's CFMachPort, 0 until one could be made.
    static TAP: AtomicUsize = AtomicUsize::new(0);

    extern "C" fn key_event(_: *mut c_void, kind: u32, event: *mut c_void, _: *mut c_void) -> *mut c_void {
        crate::objc_guard::run("desktop.rs key_event", move || {
            let send = |action| {
                if let Some(s) = SENDER.get() {
                    let _ = s.try_send(action);
                }
            };
            if kind == DISABLED_BY_TIMEOUT || kind == DISABLED_BY_USER_INPUT {
                // A release may have gone by while it was off: nothing stays held.
                if PTT_HELD.swap(false, Ordering::Relaxed) {
                    send(TrayAction::Ptt(false));
                }
                if WHISPER_HELD.swap(false, Ordering::Relaxed) {
                    send(TrayAction::Whisper(false));
                }
                let tap = TAP.load(Ordering::Relaxed);
                if tap != 0 {
                    // SAFETY: the port made below, never released.
                    unsafe { CGEventTapEnable(tap as *mut c_void, true) };
                }
                return;
            }
            if kind != KEY_DOWN && kind != KEY_UP {
                return;
            }
            // SAFETY: a key event, alive for this call.
            let key = unsafe { CGEventGetIntegerValueField(event, KEYCODE_FIELD) } as i32;
            let down = kind == KEY_DOWN;
            let (ptt, whisper) = (PTT_CODE.load(Ordering::Relaxed), WHISPER_CODE.load(Ordering::Relaxed));
            let held = if ptt >= 0 && key == ptt {
                &PTT_HELD
            } else if whisper >= 0 && key == whisper {
                &WHISPER_HELD
            } else {
                return;
            };
            // The tap hears our own window's keys too, and those are the window's handlers' (they
            // know a letter typed in a box). Only the release of a key pressed elsewhere is ours.
            if app_active() && (down || !held.load(Ordering::Relaxed)) {
                return;
            }
            let changed = held.swap(down, Ordering::Relaxed) != down;
            if ptt >= 0 && key == ptt {
                if changed {
                    send(TrayAction::Ptt(down));
                }
            // A release is passed on even if the press was in our own window (never held here), or
            // letting go in another app would leave the whisper held.
            } else if changed || !down {
                send(TrayAction::Whisper(down));
            }
        });
        event
    }

    /// Makes the tap once. Without access nothing is made, so a later call can: the next key set,
    /// or the window coming to the front or leaving it after the permission was given.
    fn ensure_key_monitor() {
        if TAP.load(Ordering::Relaxed) != 0 || !ptt_access() {
            return;
        }
        crate::objc_guard::run("desktop.rs ensure_key_monitor", move || {
            // SAFETY: plain CoreGraphics / CoreFoundation calls; the port and source are kept for
            // the life of the process.
            unsafe {
                let mask = (1u64 << KEY_DOWN) | (1u64 << KEY_UP);
                let tap = CGEventTapCreate(SESSION_TAP, TAIL_APPEND, LISTEN_ONLY, mask, key_event, std::ptr::null_mut());
                if tap.is_null() {
                    crate::trace("key tap: refused".to_string());
                    return;
                }
                let source = CFMachPortCreateRunLoopSource(std::ptr::null(), tap, 0);
                if source.is_null() {
                    return;
                }
                CFRunLoopAddSource(CFRunLoopGetMain(), source, kCFRunLoopCommonModes);
                CGEventTapEnable(tap, true);
                TAP.store(tap as usize, Ordering::Relaxed);
                crate::trace("key tap: listening".to_string());
            }
        });
    }

    /// Tries the tap again if a key is wanted and there is none yet.
    pub fn retry_key_monitor() {
        if PTT_CODE.load(Ordering::Relaxed) >= 0 || WHISPER_CODE.load(Ordering::Relaxed) >= 0 {
            ensure_key_monitor();
        }
    }

    /// "ctrl-shift-m" → (virtual key code, Carbon modifiers), refusing what main.js refuses: no
    /// modifier, only modifiers, or plain Cmd+C / V / X / A / Z.
    fn carbon_combo(combo: &str) -> Option<(u32, u32)> {
        let parts: Vec<String> = combo.split(['-', '+']).map(|p| p.trim().to_lowercase()).filter(|p| !p.is_empty()).collect();
        let (key, mods) = parts.split_last()?;
        let mut modifiers = 0u32;
        for m in mods {
            modifiers |= match m.as_str() {
                "ctrl" | "control" | "cmd" | "command" | "meta" | "super" | "platform" => 1 << 8,
                "shift" => 1 << 9,
                "alt" | "option" => 1 << 11,
                _ => return None,
            };
        }
        if modifiers == 0 {
            return None;
        }
        if modifiers == 1 << 8 && ["c", "v", "x", "a", "z"].contains(&key.as_str()) {
            return None;
        }
        const LETTERS: [(char, u32); 26] = [
            ('a', 0x00), ('s', 0x01), ('d', 0x02), ('f', 0x03), ('h', 0x04), ('g', 0x05), ('z', 0x06), ('x', 0x07), ('c', 0x08), ('v', 0x09), ('b', 0x0B), ('q', 0x0C), ('w', 0x0D),
            ('e', 0x0E), ('r', 0x0F), ('y', 0x10), ('t', 0x11), ('o', 0x1F), ('u', 0x20), ('i', 0x22), ('p', 0x23), ('l', 0x25), ('j', 0x26), ('k', 0x28), ('n', 0x2D), ('m', 0x2E),
        ];
        const DIGITS: [u32; 10] = [0x1D, 0x12, 0x13, 0x14, 0x15, 0x17, 0x16, 0x1A, 0x1C, 0x19];
        const FKEYS: [u32; 20] = [0x7A, 0x78, 0x63, 0x76, 0x60, 0x61, 0x62, 0x64, 0x65, 0x6D, 0x67, 0x6F, 0x69, 0x6B, 0x71, 0x6A, 0x40, 0x4F, 0x50, 0x5A];
        let code = match key.as_str() {
            "space" => 0x31,
            "enter" | "return" => 0x24,
            "`" | "backquote" => 0x32,
            k if k.len() == 1 && k.chars().next().is_some_and(|c| c.is_ascii_lowercase()) => LETTERS.iter().find(|(c, _)| k.starts_with(*c))?.1,
            k if k.len() == 1 && k.chars().next().is_some_and(|c| c.is_ascii_digit()) => DIGITS[k.parse::<usize>().ok()?],
            k if k.starts_with('f') => *FKEYS.get(k[1..].parse::<usize>().ok()?.checked_sub(1)?)?,
            _ => return None,
        };
        Some((code, modifiers))
    }
}

#[cfg(target_os = "macos")]
pub use mac::{app_active, ptt_access, status_item, set_badge, retry_key_monitor, set_mute_hotkey, set_ptt_key, set_whisper_key};
#[cfg(not(target_os = "macos"))]
pub fn set_mute_hotkey(_: &str) {}
#[cfg(not(target_os = "macos"))]
pub fn set_ptt_key(_: Option<&str>) {}
#[cfg(not(target_os = "macos"))]
pub fn set_whisper_key(_: Option<&str>) {}
#[cfg(not(target_os = "macos"))]
pub fn retry_key_monitor() {}
#[cfg(not(target_os = "macos"))]
pub fn ptt_access() -> bool {
    true
}

/// Development: HOFFLE_DEV_DESKTOP_PROBE=1 exercises the calls that change nothing on screen.
#[cfg(target_os = "macos")]
pub fn probe() {
    set_badge(0);
    let active = app_active();
    let classes = ["UNUserNotificationCenter", "NSStatusBar", "NSMenuItem"].map(|c| (c, objc::runtime::Class::get(c).is_some()));
    crate::trace(format!("desktop probe: badge cleared, active={active}, classes={classes:?}"));
}
#[cfg(not(target_os = "macos"))]
pub fn probe() {}

#[cfg(not(target_os = "macos"))]
pub fn set_badge(_: u32) {}
#[cfg(not(target_os = "macos"))]
pub fn app_active() -> bool {
    true
}
#[cfg(not(target_os = "macos"))]
pub fn status_item() -> usize {
    0
}

/// Puts the menu-bar item up (once) and returns where its picks arrive.
pub fn tray() -> Receiver<TrayAction> {
    let (tx, rx): (Sender<TrayAction>, Receiver<TrayAction>) = unbounded();
    #[cfg(target_os = "macos")]
    {
        let png = crate::assets::ASSETS.iter().find(|(p, _)| *p == "images/tray-icon.png").map(|(_, b)| *b).unwrap_or(&[]);
        mac::install_tray(tx, png);
    }
    #[cfg(not(target_os = "macos"))]
    drop(tx);
    rx
}

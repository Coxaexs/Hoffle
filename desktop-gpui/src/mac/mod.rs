//! The Mac touches: what macOS offers beyond a window. Each submodule is a no-op elsewhere.
//! Callbacks from the system arrive on any thread, so they only send a `MacEvent`; the shell
//! (shell/mac_glue.rs) acts on them.

use smol::channel::{Receiver, Sender, unbounded};
use std::sync::OnceLock;

pub mod airpods;
pub mod commands;
pub mod dock;
pub mod floaters;
pub mod media;
pub mod menubar;
pub mod notify;
pub mod power;
pub mod share;
pub mod spotlight;
pub mod system;
pub mod touchid;

#[derive(Debug, Clone, PartialEq)]
pub enum MacEvent {
    /// The AirPods stem (or another headset's mute gesture) asked for this mute state.
    StemMute(bool),
    ToggleMute,
    ToggleDeafen,
    LeaveVoice,
    /// A notification, Spotlight result or link asked for this conversation.
    Open(String),
    Reply { channel: String, text: String },
    MarkRead(String),
    MediaPlayPause,
    MediaPlay,
    MediaPause,
    MediaNext,
    MediaSeek(f64),
    SetStatus(&'static str),
    WillSleep,
    DidWake,
    ScreensSlept,
    LowPower(bool),
    /// Files dropped on the Dock icon or opened with Hoffle.
    Files(Vec<std::path::PathBuf>),
    /// A hoffle:// link (Shortcuts' "Open URL" among others).
    Link(String),
}

fn channel() -> &'static (Sender<MacEvent>, Receiver<MacEvent>) {
    static CHANNEL: OnceLock<(Sender<MacEvent>, Receiver<MacEvent>)> = OnceLock::new();
    CHANNEL.get_or_init(unbounded)
}

pub fn send(event: MacEvent) {
    crate::trace(format!("mac event: {event:?}"));
    let _ = channel().0.try_send(event);
}

pub fn events() -> Receiver<MacEvent> {
    channel().1.clone()
}

#[cfg(target_os = "macos")]
#[allow(unexpected_cfgs)]
pub mod objc_util {
    use cocoa::base::{id, nil};
    use cocoa::foundation::NSString;
    use objc::{msg_send, sel, sel_impl};

    /// An autoreleased NSString.
    pub fn ns(text: &str) -> id {
        unsafe {
            let s = NSString::alloc(nil).init_str(text);
            msg_send![s, autorelease]
        }
    }

    pub fn string(value: id) -> String {
        if value == nil {
            return String::new();
        }
        unsafe {
            let bytes: *const std::os::raw::c_char = msg_send![value, UTF8String];
            if bytes.is_null() { String::new() } else { std::ffi::CStr::from_ptr(bytes).to_string_lossy().into_owned() }
        }
    }
}

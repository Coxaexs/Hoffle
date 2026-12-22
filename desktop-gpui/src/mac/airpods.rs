//! Press an AirPods stem to mute (AVAudioApplication, macOS 14+). While a call is open we hand
//! macOS a handler and keep its mute flag in step with ours, so the next press toggles from the
//! right state.

#[cfg(target_os = "macos")]
#[allow(unexpected_cfgs)]
mod mac {
    use crate::mac::{MacEvent, send};
    use cocoa::base::{id, nil};
    use objc::runtime::{BOOL, Class, NO, YES};
    use objc::{msg_send, sel, sel_impl};
    use std::sync::Mutex;

    #[link(name = "AVFAudio", kind = "framework")]
    unsafe extern "C" {
        static AVAudioApplicationInputMuteStateChangeNotification: id;
    }

    /// macOS only counts an app as opted in to the stem press while it watches this notification.
    /// With the handler alone every press is refused ("isOptedIn: 0, hasHandler: 1" in the system
    /// log) and the "can't control the microphone" banner shows. Once, for the app's lifetime.
    unsafe fn opt_in(app: id) {
        static OPTED: std::sync::Once = std::sync::Once::new();
        OPTED.call_once(|| {
            let Some(center) = Class::get("NSNotificationCenter") else { return };
            // The handler does the muting; there is nothing left to do when the state changes.
            let block = block::ConcreteBlock::new(|_: id| {}).copy();
            unsafe {
                let center: id = msg_send![center, defaultCenter];
                let token: id = msg_send![center, addObserverForName: AVAudioApplicationInputMuteStateChangeNotification object: app queue: nil usingBlock: &*block];
                let _: id = msg_send![token, retain];
            }
        });
    }

    /// The mute state we last told macOS; None while no call holds the handler.
    static TOLD: Mutex<Option<bool>> = Mutex::new(None);

    fn told() -> std::sync::MutexGuard<'static, Option<bool>> {
        TOLD.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn application() -> Option<id> {
        let class = Class::get("AVAudioApplication")?;
        let app: id = unsafe { msg_send![class, sharedInstance] };
        (app != nil).then_some(app)
    }

    pub fn sync(muted: Option<bool>) {
        let previous = *told();
        if previous == muted {
            return;
        }
        crate::objc_guard::run("mac/airpods.rs sync", move || {
            let Some(app) = application() else { return };
            // Set before the calls: the handler runs for our own changes too, and must know them.
            *told() = muted;
            unsafe {
                if previous.is_none() {
                    // Before the handler: the order macOS wants.
                    opt_in(app);
                    let handler = block::ConcreteBlock::new(|wanted: BOOL| -> BOOL {
                        let wanted = wanted != NO;
                        let gesture = {
                            let mut told = told();
                            let gesture = told.is_some_and(|t| t != wanted);
                            if gesture {
                                *told = Some(wanted);
                            }
                            gesture
                        };
                        if gesture {
                            send(MacEvent::StemMute(wanted));
                        }
                        YES
                    })
                    .copy();
                    let ok: BOOL = msg_send![app, setInputMuteStateChangeHandler: &*handler error: nil];
                    crate::trace(format!("airpods mute handler installed: {}", ok != NO));
                }
                let value = if muted == Some(true) { YES } else { NO };
                let ok: BOOL = msg_send![app, setInputMuted: value error: nil];
                crate::trace(format!("airpods input muted={muted:?} set: {}", ok != NO));
                if muted.is_none() {
                    let none: *const block::Block<(BOOL,), BOOL> = std::ptr::null();
                    let _: BOOL = msg_send![app, setInputMuteStateChangeHandler: none error: nil];
                }
            }
        });
    }
}

/// `Some(muted)` during a call, None outside one.
pub fn sync(muted: Option<bool>) {
    #[cfg(target_os = "macos")]
    mac::sync(muted);
    #[cfg(not(target_os = "macos"))]
    let _ = muted;
}

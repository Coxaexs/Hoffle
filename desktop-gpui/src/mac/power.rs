//! Sleep, wake, screens off (a closed lid) and Low Power Mode, as `MacEvent`s.

#[cfg(target_os = "macos")]
#[allow(unexpected_cfgs)]
mod mac {
    use crate::mac::objc_util::ns;
    use crate::mac::{MacEvent, send};
    use cocoa::base::{BOOL, NO, id, nil};
    use objc::{class, msg_send, sel, sel_impl};

    pub fn low_power() -> bool {
        unsafe {
            let info: id = msg_send![class!(NSProcessInfo), processInfo];
            let can: BOOL = msg_send![info, respondsToSelector: sel!(isLowPowerModeEnabled)];
            if can == NO {
                return false;
            }
            let on: BOOL = msg_send![info, isLowPowerModeEnabled];
            on != NO
        }
    }

    pub fn watch() {
        static ONCE: std::sync::Once = std::sync::Once::new();
        ONCE.call_once(|| {
            crate::objc_guard::run("mac/power.rs watch", || unsafe {
                let workspace: id = msg_send![class!(NSWorkspace), sharedWorkspace];
                let center: id = msg_send![workspace, notificationCenter];
                let observe = |center: id, name: &str, event: fn() -> MacEvent| {
                    let block = block::ConcreteBlock::new(move |_: id| send(event())).copy();
                    let token: id = msg_send![center, addObserverForName: ns(name) object: nil queue: nil usingBlock: &*block];
                    let _: id = msg_send![token, retain];
                };
                observe(center, "NSWorkspaceWillSleepNotification", || MacEvent::WillSleep);
                observe(center, "NSWorkspaceDidWakeNotification", || MacEvent::DidWake);
                observe(center, "NSWorkspaceScreensDidSleepNotification", || MacEvent::ScreensSlept);
                let default: id = msg_send![class!(NSNotificationCenter), defaultCenter];
                observe(default, "NSProcessInfoPowerStateDidChangeNotification", || MacEvent::LowPower(low_power()));
            });
        });
    }
}

pub fn watch() {
    #[cfg(target_os = "macos")]
    mac::watch();
}

pub fn low_power() -> bool {
    #[cfg(target_os = "macos")]
    return mac::low_power();
    #[cfg(not(target_os = "macos"))]
    false
}

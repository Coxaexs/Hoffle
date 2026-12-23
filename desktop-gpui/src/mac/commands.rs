//! What the Shortcuts, Siri and widget extension (macext/) asks of the running app, as
//! `MacEvent`s. The request is a distributed notification named "<bundle id>.command" whose object
//! is the command: mute, unmute, leave, status/<status> or join/<room>. Only programs on this Mac can
//! post one (a web page cannot), which is why unmute is here and not among the hoffle:// links.

#[cfg(target_os = "macos")]
#[allow(unexpected_cfgs)]
mod mac {
    use crate::mac::objc_util::{ns, string};
    use crate::mac::{MacEvent, send};
    use cocoa::base::{id, nil};
    use objc::declare::ClassDecl;
    use objc::runtime::{Object, Sel};
    use objc::{class, msg_send, sel, sel_impl};

    /// NSNotificationSuspensionBehaviorDeliverImmediately: also while Hoffle is in the background.
    const DELIVER_NOW: u64 = 4;

    fn event(command: &str) -> Option<MacEvent> {
        let link = |path: &str, arg: &str| {
            let arg: String = url::form_urlencoded::byte_serialize(arg.as_bytes()).collect();
            MacEvent::Link(format!("hoffle://{path}/{arg}"))
        };
        Some(match command.split_once('/').unwrap_or((command, "")) {
            // The same "be in this state" the headset gesture asks for: only inside a room.
            ("mute", _) => MacEvent::StemMute(true),
            ("unmute", _) => MacEvent::StemMute(false),
            ("leave", _) => MacEvent::LeaveVoice,
            ("status", status) if !status.is_empty() => link("status", status),
            ("join", room) if !room.is_empty() => link("join", room),
            _ => return None,
        })
    }

    extern "C" fn received(_: &Object, _: Sel, note: id) {
        let command: id = unsafe { msg_send![note, object] };
        if let Some(event) = event(&string(command)) {
            send(event);
        }
    }

    pub fn watch() {
        static ONCE: std::sync::Once = std::sync::Once::new();
        ONCE.call_once(|| {
            crate::objc_guard::run("mac/commands.rs watch", || unsafe {
                let Some(mut decl) = ClassDecl::new("HoffleCommandObserver", class!(NSObject)) else { return };
                decl.add_method(sel!(hoffleCommand:), received as extern "C" fn(&Object, Sel, id));
                let observer: id = msg_send![decl.register(), new];
                let bundle: id = msg_send![class!(NSBundle), mainBundle];
                let identifier: id = msg_send![bundle, bundleIdentifier];
                // An unbundled development binary must not answer for the installed app.
                let host = Some(string(identifier)).filter(|s| !s.is_empty()).unwrap_or_else(|| "online.hoffle.dev".into());
                let center: id = msg_send![class!(NSDistributedNotificationCenter), defaultCenter];
                let _: () = msg_send![center, addObserver: observer selector: sel!(hoffleCommand:) name: ns(&format!("{host}.command")) object: nil suspensionBehavior: DELIVER_NOW];
            });
        });
    }
}

pub fn watch() {
    #[cfg(target_os = "macos")]
    mac::watch();
}

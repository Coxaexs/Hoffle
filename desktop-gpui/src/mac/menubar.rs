//! The menu-bar item during a call: its icon is your mic (or speaker) state, and its menu mutes,
//! deafens and leaves. Outside a call it is the plain Hoffle item desktop.rs put up.

#[derive(Clone, Copy, PartialEq, Default)]
pub struct Call {
    pub muted: bool,
    pub deafened: bool,
}

#[cfg(target_os = "macos")]
#[allow(unexpected_cfgs)]
mod mac {
    use super::Call;
    use crate::i18n::t;
    use crate::mac::objc_util::ns;
    use crate::mac::{MacEvent, send};
    use cocoa::base::{id, nil};
    use objc::declare::ClassDecl;
    use objc::runtime::{Class, Object, Sel, YES};
    use objc::{class, msg_send, sel, sel_impl};
    use std::sync::{Mutex, OnceLock};

    extern "C" fn picked(_: &Object, _: Sel, item: id) {
        let tag: isize = unsafe { msg_send![item, tag] };
        send(match tag {
            1 => MacEvent::ToggleMute,
            2 => MacEvent::ToggleDeafen,
            _ => MacEvent::LeaveVoice,
        });
    }

    fn target() -> id {
        static TARGET: OnceLock<usize> = OnceLock::new();
        *TARGET.get_or_init(|| unsafe {
            let mut decl = ClassDecl::new("HoffleCallMenuTarget", class!(NSObject)).expect("HoffleCallMenuTarget");
            decl.add_method(sel!(picked:), picked as extern "C" fn(&Object, Sel, id));
            let class: &Class = decl.register();
            let object: id = msg_send![class, new];
            object as usize
        }) as id
    }

    /// The menu entries added for the call, and the item's own picture to put back.
    static SHOWN: Mutex<(Option<Call>, Vec<usize>, usize)> = Mutex::new((None, Vec::new(), 0));

    pub fn sync(call: Option<Call>) {
        let item = crate::desktop::status_item() as id;
        if item == nil {
            return;
        }
        let mut shown = SHOWN.lock().unwrap_or_else(|e| e.into_inner());
        if shown.0 == call {
            return;
        }
        shown.0 = call;
        crate::objc_guard::run("mac/menubar.rs sync", || unsafe {
            let menu: id = msg_send![item, menu];
            let button: id = msg_send![item, button];
            for entry in shown.1.drain(..) {
                let _: () = msg_send![menu, removeItem: entry as id];
            }
            if shown.2 == 0 {
                let image: id = msg_send![button, image];
                if image != nil {
                    let _: id = msg_send![image, retain];
                    shown.2 = image as usize;
                }
            }
            let Some(call) = call else {
                if shown.2 != 0 {
                    let _: () = msg_send![button, setImage: shown.2 as id];
                }
                return;
            };
            let symbol = if call.deafened { "speaker.slash.fill" } else if call.muted { "mic.slash.fill" } else { "mic.fill" };
            // SF Symbols: macOS 11+.
            let can: cocoa::base::BOOL = msg_send![class!(NSImage), respondsToSelector: sel!(imageWithSystemSymbolName:accessibilityDescription:)];
            if can == YES {
                let image: id = msg_send![class!(NSImage), imageWithSystemSymbolName: ns(symbol) accessibilityDescription: ns("Hoffle")];
                if image != nil {
                    let _: () = msg_send![button, setImage: image];
                }
            }
            let mut at = 0isize;
            for (tag, title, on) in [(1isize, t("mac.menu.mute"), call.muted), (2, t("mac.menu.deafen"), call.deafened), (3, t("mac.menu.leave"), false)] {
                let entry: id = msg_send![class!(NSMenuItem), alloc];
                let entry: id = msg_send![entry, initWithTitle: ns(&title) action: sel!(picked:) keyEquivalent: ns("")];
                let _: () = msg_send![entry, setTarget: target()];
                let _: () = msg_send![entry, setTag: tag];
                let _: () = msg_send![entry, setState: on as isize];
                let _: () = msg_send![menu, insertItem: entry atIndex: at];
                shown.1.push(entry as usize);
                at += 1;
            }
            let separator: id = msg_send![class!(NSMenuItem), separatorItem];
            let _: () = msg_send![menu, insertItem: separator atIndex: at];
            shown.1.push(separator as usize);
        });
        crate::trace(format!("menu bar: {}", match call { Some(c) => format!("call muted={} deafened={}", c.muted, c.deafened), None => "no call".into() }));
    }
}

pub fn sync(call: Option<Call>) {
    #[cfg(target_os = "macos")]
    mac::sync(call);
    #[cfg(not(target_os = "macos"))]
    let _ = call;
}

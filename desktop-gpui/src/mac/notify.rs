//! Notifications through UNUserNotificationCenter: a Reply field and "Mark as read" on messages,
//! and Focus / Do Not Disturb silences them as for any app. Only a bundled app may use it; the
//! bare binary (tests) posts nothing.

#[cfg(target_os = "macos")]
#[allow(unexpected_cfgs)]
mod mac {
    use crate::mac::objc_util::{ns, string};
    use crate::mac::{MacEvent, send};
    use cocoa::base::{id, nil};
    use objc::declare::ClassDecl;
    use objc::runtime::{BOOL, Class, NO, Object, Sel};
    use objc::{class, msg_send, sel, sel_impl};
    use std::sync::OnceLock;
    use std::sync::atomic::{AtomicBool, Ordering};

    /// Whether macOS lets this build use the new centre; until then the old one is used.
    static GRANTED: AtomicBool = AtomicBool::new(false);

    #[link(name = "UserNotifications", kind = "framework")]
    unsafe extern "C" {}

    fn bundled() -> bool {
        unsafe {
            let bundle: id = msg_send![class!(NSBundle), mainBundle];
            let identifier: id = msg_send![bundle, bundleIdentifier];
            identifier != nil
        }
    }

    extern "C" fn responded(_: &Object, _: Sel, _: id, response: id, done: id) {
        crate::objc_guard::run("mac/notify.rs responded", move || unsafe {
            let action: id = msg_send![response, actionIdentifier];
            let note: id = msg_send![response, notification];
            let request: id = msg_send![note, request];
            let content: id = msg_send![request, content];
            let info: id = msg_send![content, userInfo];
            let channel: id = msg_send![info, objectForKey: ns("channel")];
            let channel = string(channel);
            match string(action).as_str() {
                "reply" => {
                    let text: id = msg_send![response, userText];
                    let text = string(text);
                    if !channel.is_empty() && !text.trim().is_empty() {
                        send(MacEvent::Reply { channel, text });
                    }
                }
                "read" => send(MacEvent::MarkRead(channel)),
                "com.apple.UNNotificationDismissActionIdentifier" => {}
                _ => send(MacEvent::Open(channel)),
            }
        });
        if !done.is_null() {
            // SAFETY: the completion handler the system passed, called once.
            unsafe { (&*(done as *const block::Block<(), ()>)).call(()) };
        }
    }

    fn center() -> Option<id> {
        static CENTER: OnceLock<usize> = OnceLock::new();
        let center = *CENTER.get_or_init(|| {
            if !bundled() {
                return 0;
            }
            crate::objc_guard::run("mac/notify.rs setup", || unsafe {
                let class = Class::get("UNUserNotificationCenter")?;
                let center: id = msg_send![class, currentNotificationCenter];
                if center == nil {
                    return None;
                }
                let mut decl = ClassDecl::new("HoffleNotifyDelegate", class!(NSObject))?;
                decl.add_method(sel!(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:), responded as extern "C" fn(&Object, Sel, id, id, id));
                let delegate: id = msg_send![decl.register(), new];
                let _: () = msg_send![center, setDelegate: delegate];

                let reply: id = msg_send![class!(UNTextInputNotificationAction), actionWithIdentifier: ns("reply") title: ns(&crate::i18n::t("mac.notify.reply")) options: 0usize textInputButtonTitle: ns(&crate::i18n::t("mac.notify.send")) textInputPlaceholder: ns("")];
                let read: id = msg_send![class!(UNNotificationAction), actionWithIdentifier: ns("read") title: ns(&crate::i18n::t("mac.notify.markRead")) options: 0usize];
                let actions: [id; 2] = [reply, read];
                let actions: id = msg_send![class!(NSArray), arrayWithObjects: actions.as_ptr() count: 2usize];
                let none: id = msg_send![class!(NSArray), array];
                let category: id = msg_send![class!(UNNotificationCategory), categoryWithIdentifier: ns("message") actions: actions intentIdentifiers: none options: 0usize];
                let categories: id = msg_send![class!(NSSet), setWithObject: category];
                let _: () = msg_send![center, setNotificationCategories: categories];

                let answered = block::ConcreteBlock::new(|granted: BOOL, error: id| {
                    GRANTED.store(granted != NO, Ordering::Relaxed);
                    let why: id = if error == nil { nil } else { msg_send![error, localizedDescription] };
                    crate::trace(format!("notifications allowed: {} {}", granted != NO, string(why)));
                })
                .copy();
                // badge 1, sound 2, alert 4
                let _: () = msg_send![center, requestAuthorizationWithOptions: 7usize completionHandler: &*answered];
                let _: id = msg_send![center, retain];
                Some(center as usize)
            })
            .flatten()
            .unwrap_or(0)
        });
        (center != 0).then_some(center as id)
    }

    pub fn setup() {
        let _ = center();
    }

    /// The deprecated NSUserNotification, for builds the new centre refuses: no reply field.
    fn post_old(title: &str, body: &str) {
        crate::objc_guard::run("mac/notify.rs post_old", move || unsafe {
            if !bundled() {
                return;
            }
            let (Some(center_class), Some(note_class)) = (Class::get("NSUserNotificationCenter"), Class::get("NSUserNotification")) else { return };
            let center: id = msg_send![center_class, defaultUserNotificationCenter];
            if center == nil {
                return;
            }
            let note: id = msg_send![note_class, new];
            let note: id = msg_send![note, autorelease];
            let _: () = msg_send![note, setTitle: ns(title)];
            let _: () = msg_send![note, setInformativeText: ns(body)];
            let _: () = msg_send![center, deliverNotification: note];
        });
    }

    /// `channel`: the conversation a message notification can answer.
    pub fn post(title: &str, body: &str, channel: Option<&str>) {
        let Some(center) = center().filter(|_| GRANTED.load(Ordering::Relaxed)) else { return post_old(title, body) };
        crate::objc_guard::run("mac/notify.rs post", move || unsafe {
            let content: id = msg_send![class!(UNMutableNotificationContent), new];
            let content: id = msg_send![content, autorelease];
            let _: () = msg_send![content, setTitle: ns(title)];
            let _: () = msg_send![content, setBody: ns(body)];
            if let Some(channel) = channel {
                let _: () = msg_send![content, setCategoryIdentifier: ns("message")];
                let _: () = msg_send![content, setThreadIdentifier: ns(channel)];
                let info: id = msg_send![class!(NSDictionary), dictionaryWithObject: ns(channel) forKey: ns("channel")];
                let _: () = msg_send![content, setUserInfo: info];
            }
            let uuid: id = msg_send![class!(NSUUID), UUID];
            let identifier: id = msg_send![uuid, UUIDString];
            let request: id = msg_send![class!(UNNotificationRequest), requestWithIdentifier: identifier content: content trigger: nil];
            let _: () = msg_send![center, addNotificationRequest: request withCompletionHandler: nil];
        });
    }
}

pub fn setup() {
    #[cfg(target_os = "macos")]
    mac::setup();
}

pub fn post(title: &str, body: &str, channel: Option<&str>) {
    #[cfg(target_os = "macos")]
    mac::post(title, body, channel);
    #[cfg(not(target_os = "macos"))]
    let _ = (title, body, channel);
}

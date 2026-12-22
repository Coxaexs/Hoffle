//! Your channels and DMs in Spotlight (CoreSpotlight). Picking one opens it here. Only a bundled
//! app can index; names only, never messages.

#[cfg(target_os = "macos")]
#[allow(unexpected_cfgs)]
mod mac {
    use crate::mac::objc_util::{ns, string};
    use crate::mac::{MacEvent, send};
    use cocoa::base::{BOOL, YES, id, nil};
    use objc::runtime::{Class, Imp, Object, Sel, class_addMethod, object_getClass};
    use objc::{class, msg_send, sel, sel_impl};

    #[link(name = "CoreSpotlight", kind = "framework")]
    unsafe extern "C" {}

    extern "C" fn continue_activity(_: &Object, _: Sel, _: id, activity: id, _: id) -> BOOL {
        crate::objc_guard::run("mac/spotlight.rs continue", || unsafe {
            let info: id = msg_send![activity, userInfo];
            let identifier: id = msg_send![info, objectForKey: ns("kCSSearchableItemActivityIdentifier")];
            let channel = string(identifier);
            if !channel.is_empty() {
                send(MacEvent::Open(channel));
            }
        });
        YES
    }

    /// GPUI's app delegate does not take activities; it learns to.
    fn hook_delegate() {
        static ONCE: std::sync::Once = std::sync::Once::new();
        ONCE.call_once(|| unsafe {
            let app: id = msg_send![class!(NSApplication), sharedApplication];
            let delegate: id = msg_send![app, delegate];
            if delegate == nil {
                return;
            }
            let class = object_getClass(delegate) as *mut Class;
            let method = continue_activity as extern "C" fn(&Object, Sel, id, id, id) -> BOOL;
            class_addMethod(class, sel!(application:continueUserActivity:restorationHandler:), std::mem::transmute::<extern "C" fn(&Object, Sel, id, id, id) -> BOOL, Imp>(method), c"c@:@@@?".as_ptr());
            // NSApplication asks what a delegate answers when it is set.
            let _: () = msg_send![app, setDelegate: delegate];
        });
    }

    /// Replaces what is indexed with these (id, title, subtitle).
    pub fn index(items: &[(String, String, String)]) {
        crate::objc_guard::run("mac/spotlight.rs index", || unsafe {
            let bundle: id = msg_send![class!(NSBundle), mainBundle];
            let identifier: id = msg_send![bundle, bundleIdentifier];
            let (Some(index_class), Some(item_class), Some(set_class)) = (Class::get("CSSearchableIndex"), Class::get("CSSearchableItem"), Class::get("CSSearchableItemAttributeSet")) else { return };
            if identifier == nil {
                return;
            }
            hook_delegate();
            let list: id = msg_send![class!(NSMutableArray), array];
            for (channel, title, sub) in items {
                let attributes: id = msg_send![set_class, alloc];
                let attributes: id = msg_send![attributes, initWithItemContentType: ns("public.text")];
                let _: () = msg_send![attributes, setTitle: ns(title)];
                let _: () = msg_send![attributes, setContentDescription: ns(sub)];
                let item: id = msg_send![item_class, alloc];
                let item: id = msg_send![item, initWithUniqueIdentifier: ns(channel) domainIdentifier: ns("conversations") attributeSet: attributes];
                let _: () = msg_send![list, addObject: item];
                let _: () = msg_send![item, release];
                let _: () = msg_send![attributes, release];
            }
            let index: id = msg_send![index_class, defaultSearchableIndex];
            let replacement: id = list;
            let _: id = msg_send![replacement, retain];
            let then = block::ConcreteBlock::new(move |_: id| {
                let _: () = msg_send![index, indexSearchableItems: replacement completionHandler: nil];
                let _: () = msg_send![replacement, release];
            })
            .copy();
            let _: () = msg_send![index, deleteAllSearchableItemsWithCompletionHandler: &*then];
            crate::trace(format!("spotlight: {} conversations", items.len()));
        });
    }
}

pub fn index(items: &[(String, String, String)]) {
    #[cfg(target_os = "macos")]
    mac::index(items);
    #[cfg(not(target_os = "macos"))]
    let _ = items;
}

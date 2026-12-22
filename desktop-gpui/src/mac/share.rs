//! Quick Look and the share sheet. Both put their own window or menu on screen, so call them from
//! a task, never from inside a GPUI event handler (AppKit may run the loop while showing).

#[cfg(target_os = "macos")]
#[allow(unexpected_cfgs)]
mod mac {
    use crate::mac::objc_util::ns;
    use cocoa::base::{YES, id, nil};
    use cocoa::foundation::{NSPoint, NSRect, NSSize};
    use objc::declare::ClassDecl;
    use objc::runtime::{Class, Object, Sel};
    use objc::{class, msg_send, sel, sel_impl};
    use std::path::Path;
    use std::sync::{Mutex, OnceLock};

    #[link(name = "Quartz", kind = "framework")]
    unsafe extern "C" {}

    /// The file Quick Look is showing.
    static SHOWN: Mutex<usize> = Mutex::new(0);

    extern "C" fn count(_: &Object, _: Sel, _: id) -> isize {
        (*SHOWN.lock().unwrap_or_else(|e| e.into_inner()) != 0) as isize
    }
    extern "C" fn item(_: &Object, _: Sel, _: id, _: isize) -> id {
        *SHOWN.lock().unwrap_or_else(|e| e.into_inner()) as id
    }

    fn source() -> id {
        static SOURCE: OnceLock<usize> = OnceLock::new();
        *SOURCE.get_or_init(|| unsafe {
            let mut decl = ClassDecl::new("HoffleQuickLookSource", class!(NSObject)).expect("HoffleQuickLookSource");
            decl.add_method(sel!(numberOfPreviewItemsInPreviewPanel:), count as extern "C" fn(&Object, Sel, id) -> isize);
            decl.add_method(sel!(previewPanel:previewItemAtIndex:), item as extern "C" fn(&Object, Sel, id, isize) -> id);
            let class: &Class = decl.register();
            let object: id = msg_send![class, new];
            object as usize
        }) as id
    }

    fn file_url(path: &Path) -> id {
        unsafe { msg_send![class!(NSURL), fileURLWithPath: ns(&path.to_string_lossy())] }
    }

    pub fn quick_look(path: &Path) {
        crate::objc_guard::run("mac/share.rs quick_look", || unsafe {
            let Some(class) = Class::get("QLPreviewPanel") else { return };
            let url: id = file_url(path);
            let _: id = msg_send![url, retain];
            let old = std::mem::replace(&mut *SHOWN.lock().unwrap_or_else(|e| e.into_inner()), url as usize);
            if old != 0 {
                let _: () = msg_send![old as id, release];
            }
            let panel: id = msg_send![class, sharedPreviewPanel];
            let _: () = msg_send![panel, setDataSource: source()];
            let _: () = msg_send![panel, reloadData];
            let _: () = msg_send![panel, makeKeyAndOrderFront: nil];
        });
    }

    /// The system's share menu at the pointer: a file and/or a line of text or link.
    pub fn share(file: Option<&Path>, text: Option<&str>) {
        crate::objc_guard::run("mac/share.rs share", || unsafe {
            let app: id = msg_send![class!(NSApplication), sharedApplication];
            let window: id = msg_send![app, keyWindow];
            if window == nil {
                return;
            }
            let view: id = msg_send![window, contentView];
            let items: id = msg_send![class!(NSMutableArray), array];
            if let Some(path) = file {
                let _: () = msg_send![items, addObject: file_url(path)];
            }
            if let Some(text) = text.filter(|t| !t.is_empty()) {
                let _: () = msg_send![items, addObject: ns(text)];
            }
            let at: NSPoint = msg_send![window, mouseLocationOutsideOfEventStream];
            let rect = NSRect::new(NSPoint::new(at.x, at.y), NSSize::new(1., 1.));
            let picker: id = msg_send![class!(NSSharingServicePicker), alloc];
            let picker: id = msg_send![picker, initWithItems: items];
            let _: id = msg_send![picker, autorelease];
            let _ = YES;
            // NSMinYEdge 1
            let _: () = msg_send![picker, showRelativeToRect: rect ofView: view preferredEdge: 1usize];
        });
    }
}

pub fn quick_look(path: &std::path::Path) {
    crate::trace(format!("quick look: {}", path.display()));
    #[cfg(target_os = "macos")]
    mac::quick_look(path);
}

pub fn share(file: Option<&std::path::Path>, text: Option<&str>) {
    crate::trace("share sheet");
    #[cfg(target_os = "macos")]
    mac::share(file, text);
    #[cfg(not(target_os = "macos"))]
    let _ = (file, text);
}

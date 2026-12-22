//! One bounce of the Dock icon (a mention or a DM while Hoffle is not in front).

pub fn bounce() {
    #[cfg(target_os = "macos")]
    #[allow(unexpected_cfgs)]
    crate::objc_guard::run("mac/dock.rs bounce", || unsafe {
        use cocoa::base::id;
        use objc::{class, msg_send, sel, sel_impl};
        let app: id = msg_send![class!(NSApplication), sharedApplication];
        // NSInformationalRequest: once. macOS ignores it while the app is active.
        let _: isize = msg_send![app, requestUserAttention: 10usize];
        crate::trace("dock bounce");
    });
}

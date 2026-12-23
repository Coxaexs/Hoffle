//! Touch ID for the encryption backup: the passphrase or code is kept in the login keychain and read
//! back only after LocalAuthentication has seen a finger. The check is the app's own: an ad-hoc
//! signed app cannot use keychain items the system itself locks behind biometrics (that needs
//! entitlements from a provisioning profile). No-op off macOS.

/// HOFFLE_DEV_TOUCHID=ok|fail (tests): the sensor's answer, only when pointed at a local test copy.
fn dev_answer() -> Option<bool> {
    let local = std::env::var("HOFFLE_URL").is_ok_and(|u| u.starts_with("http://127.0.0.1"));
    std::env::var("HOFFLE_DEV_TOUCHID").ok().filter(|_| local).map(|v| v == "ok")
}

#[cfg(target_os = "macos")]
pub use imp::*;

#[cfg(target_os = "macos")]
#[allow(unexpected_cfgs)]
mod imp {
    use std::ffi::c_void;

    use block::ConcreteBlock;
    use cocoa::base::{BOOL, NO, id, nil};
    use objc::{class, msg_send, sel, sel_impl};

    use crate::mac::objc_util::ns;

    #[link(name = "LocalAuthentication", kind = "framework")]
    unsafe extern "C" {}

    #[link(name = "Security", kind = "framework")]
    unsafe extern "C" {
        static kSecClass: *const c_void;
        static kSecClassGenericPassword: *const c_void;
        static kSecAttrService: *const c_void;
        static kSecAttrAccount: *const c_void;
        static kSecValueData: *const c_void;
        static kSecReturnData: *const c_void;
        fn SecItemAdd(attributes: *const c_void, result: *mut *const c_void) -> i32;
        fn SecItemCopyMatching(query: *const c_void, result: *mut *const c_void) -> i32;
        fn SecItemDelete(query: *const c_void) -> i32;
    }

    /// LAPolicyDeviceOwnerAuthenticationWithBiometrics: a finger or nothing, the passphrase field is
    /// the fallback.
    const BIOMETRICS: i64 = 1;
    const SERVICE: &str = "online.hoffle.gpui.e2ee-backup";

    /// A Mac with Touch ID set up.
    pub fn available() -> bool {
        if super::dev_answer().is_some() {
            return true;
        }
        unsafe {
            let context: id = msg_send![class!(LAContext), new];
            let can: BOOL = msg_send![context, canEvaluatePolicy: BIOMETRICS error: std::ptr::null_mut::<id>()];
            let _: () = msg_send![context, release];
            can != NO
        }
    }

    /// Asks for a finger. `reason` finishes the system's "Hoffle is trying to …".
    pub async fn authenticate(reason: String) -> bool {
        if let Some(answer) = super::dev_answer() {
            return answer;
        }
        let (tx, rx) = smol::channel::bounded::<bool>(1);
        unsafe {
            let context: id = msg_send![class!(LAContext), new];
            let _: () = msg_send![context, setLocalizedFallbackTitle: ns("")];
            let reply = ConcreteBlock::new(move |ok: BOOL, _: id| {
                let _ = tx.try_send(ok != NO);
            })
            .copy();
            let _: () = msg_send![context, evaluatePolicy: BIOMETRICS localizedReason: ns(&reason) reply: &*reply];
        }
        rx.recv().await.unwrap_or(false)
    }

    /// The item's query: class, service, account.
    unsafe fn query(account: &str) -> id {
        unsafe {
            let q: id = msg_send![class!(NSMutableDictionary), dictionary];
            let _: () = msg_send![q, setObject: kSecClassGenericPassword as id forKey: kSecClass as id];
            let _: () = msg_send![q, setObject: ns(SERVICE) forKey: kSecAttrService as id];
            let _: () = msg_send![q, setObject: ns(account) forKey: kSecAttrAccount as id];
            q
        }
    }

    pub fn store(account: &str, secret: &str) -> bool {
        unsafe {
            let q = query(account);
            SecItemDelete(q as *const c_void);
            let data: id = msg_send![class!(NSData), dataWithBytes: secret.as_ptr() as *const c_void length: secret.len() as u64];
            let _: () = msg_send![q, setObject: data forKey: kSecValueData as id];
            SecItemAdd(q as *const c_void, std::ptr::null_mut()) == 0
        }
    }

    /// Whether something is kept, without reading it.
    pub fn has(account: &str) -> bool {
        unsafe { SecItemCopyMatching(query(account) as *const c_void, std::ptr::null_mut()) == 0 }
    }

    pub fn load(account: &str) -> Option<String> {
        unsafe {
            let q = query(account);
            let yes: id = msg_send![class!(NSNumber), numberWithBool: cocoa::base::YES];
            let _: () = msg_send![q, setObject: yes forKey: kSecReturnData as id];
            let mut out: *const c_void = std::ptr::null();
            if SecItemCopyMatching(q as *const c_void, &mut out) != 0 || out.is_null() {
                return None;
            }
            let data = out as id;
            let bytes: *const u8 = msg_send![data, bytes];
            let length: u64 = msg_send![data, length];
            let text = (data != nil && !bytes.is_null()).then(|| String::from_utf8_lossy(std::slice::from_raw_parts(bytes, length as usize)).into_owned());
            let _: () = msg_send![data, release];
            text
        }
    }

    pub fn forget(account: &str) {
        unsafe {
            SecItemDelete(query(account) as *const c_void);
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod other {
    pub fn available() -> bool {
        false
    }
    pub async fn authenticate(_: String) -> bool {
        false
    }
    pub fn store(_: &str, _: &str) -> bool {
        false
    }
    pub fn has(_: &str) -> bool {
        false
    }
    pub fn load(_: &str) -> Option<String> {
        None
    }
    pub fn forget(_: &str) {}
}

#[cfg(not(target_os = "macos"))]
pub use other::*;

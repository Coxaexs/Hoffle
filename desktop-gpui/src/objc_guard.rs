//! An Objective-C exception that reaches Rust frames aborts the app. `run` catches it, logs its
//! name and reason (~/Library/Logs/Hoffle GPUI/crash.log) and gives None.

#[cfg(target_os = "macos")]
#[allow(unexpected_cfgs)]
pub fn run<R>(what: &str, f: impl FnOnce() -> R) -> Option<R> {
    use objc::{msg_send, sel, sel_impl};
    // SAFETY: the closure is only called once, inside the @try.
    match unsafe { objc_exception::r#try(f) } {
        Ok(value) => Some(value),
        Err(exception) => {
            let mut reason = String::new();
            if !exception.is_null() {
                let object = exception as *mut objc::runtime::Object;
                // SAFETY: an NSException (or any NSObject thrown) answers `description`.
                unsafe {
                    let text: *mut objc::runtime::Object = msg_send![object, description];
                    if !text.is_null() {
                        let bytes: *const std::os::raw::c_char = msg_send![text, UTF8String];
                        if !bytes.is_null() {
                            reason = std::ffi::CStr::from_ptr(bytes).to_string_lossy().into_owned();
                        }
                    }
                }
            }
            log(&format!("Objective-C exception in {what}: {reason}"));
            None
        }
    }
}

#[cfg(target_os = "macos")]
fn log(line: &str) {
    use std::io::Write;
    eprintln!("{line}");
    let Some(dir) = dirs::home_dir().map(|h| h.join("Library/Logs/Hoffle GPUI")) else { return };
    let _ = std::fs::create_dir_all(&dir);
    let at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join("crash.log")) {
        let _ = writeln!(file, "--- {at}\n{line}");
    }
}

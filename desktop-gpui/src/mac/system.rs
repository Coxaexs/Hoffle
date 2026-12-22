//! Small things read from or told to the system: the accent colour, Handoff, the text replacements
//! set in System Settings, and reading the text in a picture.

#[cfg(target_os = "macos")]
#[allow(unexpected_cfgs)]
mod mac {
    use crate::mac::objc_util::{ns, string};
    use cocoa::base::{NO, YES, id, nil};
    use objc::{class, msg_send, sel, sel_impl};
    use std::sync::Mutex;

    #[link(name = "Vision", kind = "framework")]
    unsafe extern "C" {}

    pub fn accent() -> Option<u32> {
        crate::objc_guard::run("mac/system.rs accent", || unsafe {
            let color: id = msg_send![class!(NSColor), controlAccentColor];
            let space: id = msg_send![class!(NSColorSpace), sRGBColorSpace];
            let color: id = msg_send![color, colorUsingColorSpace: space];
            if color == nil {
                return None;
            }
            let (r, g, b): (f64, f64, f64) = (msg_send![color, redComponent], msg_send![color, greenComponent], msg_send![color, blueComponent]);
            let byte = |v: f64| (v.clamp(0., 1.) * 255.).round() as u32;
            Some(byte(r) << 16 | byte(g) << 8 | byte(b))
        })
        .flatten()
    }

    static ACTIVITY: Mutex<(String, usize)> = Mutex::new((String::new(), 0));

    /// What this Mac is looking at, offered to the user's other devices (they open the web page).
    pub fn handoff(page: Option<(&str, &str)>) {
        let mut current = ACTIVITY.lock().unwrap_or_else(|e| e.into_inner());
        let url = page.map(|p| p.0).unwrap_or_default();
        if current.0 == url {
            return;
        }
        current.0 = url.to_string();
        let old = std::mem::take(&mut current.1);
        crate::objc_guard::run("mac/system.rs handoff", || unsafe {
            if old != 0 {
                let _: () = msg_send![old as id, invalidate];
                let _: () = msg_send![old as id, release];
            }
            let Some((url, title)) = page else { return };
            let activity: id = msg_send![class!(NSUserActivity), alloc];
            let activity: id = msg_send![activity, initWithActivityType: ns("online.hoffle.gpui.view")];
            let web: id = msg_send![class!(NSURL), URLWithString: ns(url)];
            if web != nil {
                let _: () = msg_send![activity, setWebpageURL: web];
            }
            let _: () = msg_send![activity, setTitle: ns(title)];
            let _: () = msg_send![activity, setEligibleForHandoff: YES];
            let _: () = msg_send![activity, becomeCurrent];
            current.1 = activity as usize;
        });
    }

    /// System Settings → Keyboard → Text replacements, as (typed, replaced by).
    pub fn replacements() -> Vec<(String, String)> {
        crate::objc_guard::run("mac/system.rs replacements", || unsafe {
            let defaults: id = msg_send![class!(NSUserDefaults), standardUserDefaults];
            let list: id = msg_send![defaults, arrayForKey: ns("NSUserDictionaryReplacementItems")];
            let count: usize = if list == nil { 0 } else { msg_send![list, count] };
            (0..count)
                .filter_map(|i| {
                    let entry: id = msg_send![list, objectAtIndex: i];
                    let on: id = msg_send![entry, objectForKey: ns("on")];
                    let enabled: i64 = if on == nil { 1 } else { msg_send![on, integerValue] };
                    let from: id = msg_send![entry, objectForKey: ns("replace")];
                    let to: id = msg_send![entry, objectForKey: ns("with")];
                    (enabled != 0).then(|| (string(from), string(to))).filter(|(f, t)| !f.is_empty() && !t.is_empty() && f != t)
                })
                .collect()
        })
        .unwrap_or_default()
    }

    /// The text Vision reads in a picture, a line per line. Slow: call off the main thread.
    pub fn read_text(picture: &[u8]) -> Option<String> {
        crate::objc_guard::run("mac/system.rs read_text", || {
            objc::rc::autoreleasepool(|| unsafe {
                let data: id = msg_send![class!(NSData), dataWithBytes: picture.as_ptr() length: picture.len()];
                let options: id = msg_send![class!(NSDictionary), dictionary];
                let handler: id = msg_send![class!(VNImageRequestHandler), alloc];
                let handler: id = msg_send![handler, initWithData: data options: options];
                let request: id = msg_send![class!(VNRecognizeTextRequest), new];
                // macOS 13: any language, not English only.
                let can: cocoa::base::BOOL = msg_send![request, respondsToSelector: sel!(setAutomaticallyDetectsLanguage:)];
                if can != NO {
                    let _: () = msg_send![request, setAutomaticallyDetectsLanguage: YES];
                }
                let requests: id = msg_send![class!(NSArray), arrayWithObject: request];
                let ok: cocoa::base::BOOL = msg_send![handler, performRequests: requests error: nil];
                let mut lines = Vec::new();
                if ok != NO {
                    let results: id = msg_send![request, results];
                    let count: usize = if results == nil { 0 } else { msg_send![results, count] };
                    for i in 0..count {
                        let seen: id = msg_send![results, objectAtIndex: i];
                        let best: id = msg_send![seen, topCandidates: 1usize];
                        let first: id = msg_send![best, firstObject];
                        if first != nil {
                            let text: id = msg_send![first, string];
                            lines.push(string(text));
                        }
                    }
                }
                let _: () = msg_send![request, release];
                let _: () = msg_send![handler, release];
                (!lines.is_empty()).then(|| lines.join("\n"))
            })
        })
        .flatten()
    }
}

#[cfg(target_os = "macos")]
pub use mac::{accent, handoff, read_text, replacements};

#[cfg(not(target_os = "macos"))]
pub fn accent() -> Option<u32> {
    None
}
#[cfg(not(target_os = "macos"))]
pub fn handoff(_: Option<(&str, &str)>) {}
#[cfg(not(target_os = "macos"))]
pub fn replacements() -> Vec<(String, String)> {
    Vec::new()
}
#[cfg(not(target_os = "macos"))]
pub fn read_text(_: &[u8]) -> Option<String> {
    None
}

/// The text with a just-typed replacement expanded: "omw " → "On my way! ".
pub fn expand(text: &str, list: &[(String, String)]) -> Option<String> {
    let body = text.strip_suffix(' ')?;
    let start = body.rfind(char::is_whitespace).map_or(0, |i| i + body[i..].chars().next().map_or(1, char::len_utf8));
    let (_, to) = list.iter().find(|(from, _)| *from == body[start..])?;
    Some(format!("{}{to} ", &body[..start]))
}

#[cfg(test)]
mod tests {
    #[test]
    fn expands_the_last_word() {
        let list = vec![("omw".to_string(), "On my way!".to_string())];
        assert_eq!(super::expand("hey omw ", &list).as_deref(), Some("hey On my way! "));
        assert_eq!(super::expand("omw ", &list).as_deref(), Some("On my way! "));
        assert_eq!(super::expand("homw ", &list), None);
        assert_eq!(super::expand("omw", &list), None);
    }
}

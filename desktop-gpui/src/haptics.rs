//! Force Touch trackpad ticks (NSHapticFeedbackManager), as Discord for Mac gives them. macOS only
//! performs one while a finger rests on the trackpad, so calls from keys or other apps are harmless.
//! Settings → Accessibility → Haptic feedback turns them off. `HOFFLE_DEBUG=1` traces each one.

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

static ENABLED: AtomicBool = AtomicBool::new(true);
/// The drop target ticked last in the drag under way.
static TARGET: Mutex<String> = Mutex::new(String::new());

/// NSHapticFeedbackPattern.
#[derive(Clone, Copy, Debug)]
enum Pattern {
    Generic = 0,
    Alignment = 1,
    LevelChange = 2,
}

pub fn set_enabled(on: bool) {
    ENABLED.store(on, Ordering::Relaxed);
}

fn perform(pattern: Pattern, what: &str) {
    if !ENABLED.load(Ordering::Relaxed) || !cfg!(target_os = "macos") {
        return;
    }
    crate::trace(format!("haptic {pattern:?}: {what}"));
    #[cfg(target_os = "macos")]
    mac::perform(pattern as isize);
}

#[cfg(target_os = "macos")]
#[allow(unexpected_cfgs)]
mod mac {
    use objc::runtime::Object;
    use objc::{class, msg_send, sel, sel_impl};

    pub fn perform(pattern: isize) {
        crate::objc_guard::run("haptics.rs perform", move || unsafe {
            let performer: *mut Object = msg_send![class!(NSHapticFeedbackManager), defaultPerformer];
            if !performer.is_null() {
                // performanceTime 1: now.
                let _: () = msg_send![performer, performFeedbackPattern: pattern performanceTime: 1usize];
            }
        });
    }
}

/// A drag began: its first target ticks, whatever the last drag ended on.
pub fn drag_start() {
    TARGET.lock().unwrap_or_else(|e| e.into_inner()).clear();
}

/// The drag is over `target`: a tick when that is a new one.
pub fn over(target: &str) {
    let mut last = TARGET.lock().unwrap_or_else(|e| e.into_inner());
    if *last != target {
        last.clear();
        last.push_str(target);
        perform(Pattern::Alignment, target);
    }
}

/// Something dragged was let go on a target.
pub fn dropped() {
    drag_start();
    perform(Pattern::Generic, "drop");
}

/// A message went off.
pub fn sent() {
    perform(Pattern::Generic, "message sent");
}

/// Mute, deafen, push to talk, or another on/off switch under the finger.
pub fn switched(on: bool) {
    perform(Pattern::LevelChange, if on { "on" } else { "off" });
}

/// A click on a slider (0 to 1): a tick at either end.
pub fn edge(share: f32) {
    if share <= 0. || share >= 1. {
        perform(Pattern::Alignment, "slider end");
    }
}

/// A volume slider out of 200: a detent at 100% (97-103 lands on it) and a tick at either end.
pub fn detent(volume: u32) -> u32 {
    if (97..=103).contains(&volume) {
        perform(Pattern::Alignment, "volume 100%");
        return 100;
    }
    edge(volume as f32 / 200.);
    volume
}

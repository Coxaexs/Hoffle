//! The doodle theme's drifting stars and hearts (theme-fx.ts "fx-doodle"). Core Animation layers
//! over the window's content, so the window server moves them: the app draws no frames for them
//! (redrawing the window on a timer cost about 7% of a core). Clicks pass through layers.

#[cfg(target_os = "macos")]
#[allow(unexpected_cfgs)]
mod mac {
    use crate::mac::objc_util::ns;
    use cocoa::base::{NO, YES, id, nil};
    use cocoa::foundation::{NSPoint, NSRect, NSSize};
    use objc::{class, msg_send, sel, sel_impl};
    use std::cell::Cell;

    thread_local! {
        /// The layer holding the shapes (0: none), and the size it was built for.
        static SHOWN: Cell<(usize, f64, f64)> = const { Cell::new((0, 0., 0.)) };
    }

    unsafe fn number(v: f64) -> id {
        unsafe { msg_send![class!(NSNumber), numberWithDouble: v] }
    }

    unsafe fn list(items: &[id]) -> id {
        unsafe { msg_send![class!(NSArray), arrayWithObjects: items.as_ptr() count: items.len()] }
    }

    unsafe fn color(hex: u32) -> id {
        let part = |shift: u32| ((hex >> shift) & 0xff) as f64 / 255.;
        unsafe {
            let c: id = msg_send![class!(NSColor), colorWithSRGBRed: part(16) green: part(8) blue: part(0) alpha: 1.0f64];
            msg_send![c, CGColor]
        }
    }

    /// An animation that repeats for good, `offset` seconds into its cycle.
    unsafe fn forever(anim: id, key: &str, layer: id, seconds: f64, offset: f64) {
        unsafe {
            let _: () = msg_send![anim, setDuration: seconds];
            let _: () = msg_send![anim, setTimeOffset: offset];
            let _: () = msg_send![anim, setRepeatCount: f32::MAX];
            let _: () = msg_send![anim, setRemovedOnCompletion: NO];
            let _: () = msg_send![layer, addAnimation: anim forKey: ns(key)];
        }
    }

    unsafe fn build(root: id, w: f64, h: f64, scale: f64) -> id {
        unsafe {
            let holder: id = msg_send![class!(CALayer), layer];
            let _: () = msg_send![holder, setFrame: NSRect::new(NSPoint::new(0., 0.), NSSize::new(w, h))];
            let _: () = msg_send![holder, setZPosition: 1000.0f64];
            let _: () = msg_send![holder, setMasksToBounds: YES];
            // A flipped layer counts y from the top; the shapes rise either way.
            let flipped: cocoa::base::BOOL = msg_send![root, contentsAreFlipped];
            for (i, glyph) in ["★", "♥", "✎", "✿", "★", "♥"].into_iter().enumerate() {
                let n = i as f64;
                let text: id = msg_send![class!(CATextLayer), layer];
                let _: () = msg_send![text, setString: ns(glyph)];
                let _: () = msg_send![text, setFontSize: 14.0f64];
                let _: () = msg_send![text, setContentsScale: scale];
                let _: () = msg_send![text, setForegroundColor: color(0x7d5ce6)];
                let _: () = msg_send![text, setShadowColor: color(0xf2c14e)];
                let _: () = msg_send![text, setShadowOffset: NSSize::new(1., if flipped == YES { 1. } else { -1. })];
                let _: () = msg_send![text, setShadowRadius: 0.0f64];
                let _: () = msg_send![text, setShadowOpacity: 1.0f32];
                let _: () = msg_send![text, setFrame: NSRect::new(NSPoint::new(w * (0.07 + 0.17 * n), -40.), NSSize::new(20., 20.))];
                // Each takes 22 to 37 seconds to cross, starting at its own height.
                let seconds = 22. + n * 3.;
                let offset = (n * 0.29).fract() * seconds;
                let (bottom, top) = if flipped == YES { (h + 16., -24.) } else { (-16., h + 24.) };
                let rise: id = msg_send![class!(CABasicAnimation), animationWithKeyPath: ns("position.y")];
                let _: () = msg_send![rise, setFromValue: number(bottom)];
                let _: () = msg_send![rise, setToValue: number(top)];
                forever(rise, "rise", text, seconds, offset);
                let fade: id = msg_send![class!(CAKeyframeAnimation), animationWithKeyPath: ns("opacity")];
                let _: () = msg_send![fade, setValues: list(&[number(0.), number(0.7), number(0.7), number(0.)])];
                let _: () = msg_send![fade, setKeyTimes: list(&[number(0.), number(0.17), number(0.83), number(1.)])];
                forever(fade, "fade", text, seconds, offset);
                // Swaying as it goes.
                let sway: id = msg_send![class!(CABasicAnimation), animationWithKeyPath: ns("transform.translation.x")];
                let _: () = msg_send![sway, setFromValue: number(-18.)];
                let _: () = msg_send![sway, setToValue: number(18.)];
                let _: () = msg_send![sway, setAutoreverses: YES];
                let ease: id = msg_send![class!(CAMediaTimingFunction), functionWithName: ns("easeInEaseOut")];
                let _: () = msg_send![sway, setTimingFunction: ease];
                forever(sway, "sway", text, std::f64::consts::TAU, n * 2.);
                let _: () = msg_send![holder, addSublayer: text];
            }
            let _: () = msg_send![root, addSublayer: holder];
            holder
        }
    }

    /// Shows or removes the shapes; called on every draw, does nothing while nothing changes.
    pub fn sync(window: &gpui::Window, show: bool) {
        let (old, was_w, was_h) = SHOWN.get();
        let (w, h) = (f64::from(f32::from(window.viewport_size().width)), f64::from(f32::from(window.viewport_size().height)));
        if show == (old != 0) && (!show || (w, h) == (was_w, was_h)) {
            return;
        }
        let Some(view) = crate::webview::content_view(window) else { return };
        unsafe {
            let root: id = msg_send![view, layer];
            if root == nil {
                return;
            }
            let _: () = msg_send![class!(CATransaction), begin];
            let _: () = msg_send![class!(CATransaction), setDisableActions: YES];
            if old != 0 {
                let old = old as id;
                let _: () = msg_send![old, removeFromSuperlayer];
                let _: () = msg_send![old, release];
                SHOWN.set((0, 0., 0.));
            }
            if show {
                let holder = build(root, w, h, f64::from(window.scale_factor()));
                let _: id = msg_send![holder, retain];
                SHOWN.set((holder as usize, w, h));
            }
            let _: () = msg_send![class!(CATransaction), commit];
        }
    }
}

#[cfg(target_os = "macos")]
pub use mac::sync;

#[cfg(not(target_os = "macos"))]
pub fn sync(_window: &gpui::Window, _show: bool) {}

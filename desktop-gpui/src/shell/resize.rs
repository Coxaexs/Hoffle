//! The panels the web lets you drag wider or narrower: the channel list, the member list and the
//! thread (use-shell-state.ts, `.sidebar-resize-handle` and friends), with its defaults and limits.
//! The widths are kept on this computer, as the web keeps them in localStorage.

use std::sync::{LazyLock, Mutex};

use gpui::{Context, CursorStyle, DragMoveEvent, Empty, MouseButton, SharedString, div, prelude::*, px};

use super::Shell;
use crate::theme::Theme;

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Panel {
    Side,
    Members,
    Thread,
}

impl Panel {
    /// The saved name, the default width and the limits.
    fn spec(self) -> (&'static str, f32, f32, f32) {
        match self {
            Panel::Side => ("sidebar", 240., 160., 460.),
            Panel::Members => ("members", 250., 180., 460.),
            Panel::Thread => ("thread", 420., 300., 650.),
        }
    }
}

/// The handle being dragged, as GPUI's drag value.
pub(super) struct DraggedEdge(Panel);

struct Widths {
    now: [f32; 3],
    /// Where the pointer and the panel's width were when the handle was pressed.
    grab: (f32, f32),
}

static WIDTHS: LazyLock<Mutex<Widths>> = LazyLock::new(|| {
    let saved: serde_json::Value = path().and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    let load = |panel: Panel| {
        let (name, default, min, max) = panel.spec();
        saved[name].as_f64().map(|v| v as f32).filter(|v| (min..=max).contains(v)).unwrap_or(default)
    };
    Mutex::new(Widths { now: [load(Panel::Side), load(Panel::Members), load(Panel::Thread)], grab: (0., 0.) })
});

fn path() -> Option<std::path::PathBuf> {
    Some(crate::config_dir()?.join("panel-widths.json"))
}

fn widths() -> std::sync::MutexGuard<'static, Widths> {
    WIDTHS.lock().unwrap_or_else(|e| e.into_inner())
}

pub(super) fn width(panel: Panel) -> f32 {
    widths().now[panel as usize]
}

/// The channel list's width. The retro skins give it a wider window of its own (retro.rs).
pub(super) fn side() -> f32 {
    let side = width(Panel::Side);
    match crate::theme::retro_skin() {
        Some("winamp") => (side - 2.).max(274.),
        Some("teamspeak") => (side - 8.).max(262.),
        _ => side,
    }
}

pub(super) fn members() -> f32 {
    width(Panel::Members)
}

pub(super) fn thread() -> f32 {
    width(Panel::Thread)
}

/// Wraps a panel with the 6px handle just inside one of its edges. `on_left` says which edge: the
/// panel grows as the pointer moves away from it.
pub(super) fn resizable(panel: Panel, on_left: bool, content: impl IntoElement) -> gpui::Div {
    let id = SharedString::from(format!("resize-{}", panel.spec().0));
    let handle = div()
        .id(id)
        .absolute()
        .top_0()
        .bottom_0()
        .w(px(6.))
        .when(on_left, |d| d.left_0())
        .when(!on_left, |d| d.right_0())
        .cursor(CursorStyle::ResizeLeftRight)
        .occlude()
        .hover(|s| s.bg(Theme::lavender()))
        .on_mouse_down(MouseButton::Left, move |event, _, cx| {
            let mut w = widths();
            w.grab = (event.position.x.into(), w.now[panel as usize]);
            cx.stop_propagation();
        })
        .on_drag(DraggedEdge(panel), |_, _, _, cx| cx.new(|_| Empty));
    // Drawn in the panel's own turn, so that anything opened over the window also covers it.
    div().relative().h_full().flex_none().flex().child(content).child(handle)
}

impl Shell {
    /// Follows a dragged handle. `flipped` panels sit on the other side of the window.
    pub(super) fn drag_edge(&mut self, event: &DragMoveEvent<DraggedEdge>, window: &mut gpui::Window, cx: &mut Context<Self>) {
        let panel = event.drag(cx).0;
        cx.set_active_drag_cursor_style(CursorStyle::ResizeLeftRight, window);
        let grows_right = match panel {
            Panel::Side => self.layout_text("channels", "left") != "right",
            Panel::Members => self.layout_text("members", "right") == "left",
            Panel::Thread => false,
        };
        let (_, _, min, max) = panel.spec();
        // The conversation keeps the web grid's 320px: a panel stops growing there.
        let shown = [
            (Panel::Side, true),
            (Panel::Members, self.members_open && self.stage.is_none() && (!self.home || self.channel_id.is_some())),
            (Panel::Thread, self.thread.is_some()),
        ];
        let others: f32 = shown.iter().filter(|(p, shown)| *shown && *p != panel).map(|(p, _)| width(*p)).sum();
        let max = max.min(f32::from(window.viewport_size().width) - 60. - 320. - others).max(min);
        let changed = {
            let mut w = widths();
            let moved = f32::from(event.event.position.x) - w.grab.0;
            let next = (w.grab.1 + if grows_right { moved } else { -moved }).clamp(min, max).round();
            let changed = w.now[panel as usize] != next;
            w.now[panel as usize] = next;
            changed
        };
        if changed {
            save();
            cx.notify();
        }
    }
}

fn save() {
    let [side, members, thread] = widths().now;
    if let Some(path) = path() {
        let _ = std::fs::write(path, serde_json::json!({ "sidebar": side, "members": members, "thread": thread }).to_string());
    }
}

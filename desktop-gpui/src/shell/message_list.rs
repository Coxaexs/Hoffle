//! The message list as its own cached view, so that a redraw of the window around it (a speaking
//! ring, someone typing, a key in the composer, a pose in the living room) reuses its last frame
//! instead of laying every visible row out again.
//!
//! gpui reuses a cached view's frame unless that view itself was notified (a notification marks the
//! view and all its ancestors dirty, never its children or siblings). So:
//! - every ordinary `cx.notify()` on the Shell also notifies the list (it observes the Shell), and
//!   the list draws again, as it did before the split;
//! - what changes only the frame around the list notifies the Shell's `Pulse` instead
//!   (`Shell::notify_chrome`): a tiny view in the Shell, so the Shell draws again and the list is
//!   reused;
//! - what happens inside the list (scrolling, hover, a text effect's next frame) notifies the list,
//!   which draws again with the Shell around it.

use std::cell::Cell;
use std::rc::Rc;

use gpui::{AnyElement, AppContext, Context, Entity, IntoElement, ParentElement, Render, StyleRefinement, Styled, Subscription, WeakEntity, Window, div};

use super::Shell;

pub(super) struct MessageList {
    shell: WeakEntity<Shell>,
    /// Set when the Shell was notified in the ordinary way (so the list draws again); the Shell reads
    /// it to know the rows will be painted again this frame (players_tick).
    pub(super) fresh: Rc<Cell<bool>>,
    _observe: Subscription,
}

impl MessageList {
    pub(super) fn new(shell: &Entity<Shell>, fresh: Rc<Cell<bool>>, cx: &mut Context<Self>) -> Self {
        let flag = fresh.clone();
        let observe = cx.observe(shell, move |_, _, cx| {
            flag.set(true);
            dev_count(2);
            cx.notify();
        });
        Self { shell: shell.downgrade(), fresh, _observe: observe }
    }

    /// The layout the list takes in the chat card (render_messages' own box), for when its frame
    /// is reused.
    pub(super) fn style() -> StyleRefinement {
        let mut style = StyleRefinement::default();
        style.flex_grow = Some(1.);
        style.flex_shrink = Some(1.);
        style.flex_basis = Some(gpui::relative(0.).into());
        style.min_size.height = Some(gpui::px(0.).into());
        style.display = Some(gpui::Display::Flex);
        style.flex_direction = Some(gpui::FlexDirection::Column);
        style
    }
}

impl Render for MessageList {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.fresh.set(false);
        dev_count(1);
        let inner: Option<AnyElement> = self.shell.upgrade().map(|shell| shell.update(cx, |shell, cx| shell.render_messages(window, cx)));
        // A cached view lays its element out on its own, in the box `style()` gave it: fill it.
        div().size_full().flex().flex_col().children(inner)
    }
}

thread_local! {
    /// The Shell's id and its Pulse's, for animation_frame().
    static CHROME: Cell<Option<(gpui::EntityId, gpui::EntityId)>> = const { Cell::new(None) };
}

/// window.request_animation_frame(), but an animation drawn in the Shell's own tree (a speaking
/// ring) asks for its next frame through the Pulse, so the message list is not drawn again with it.
pub(crate) fn animation_frame(window: &Window) {
    match CHROME.get() {
        Some((shell, pulse)) if window.current_view() == shell => window.on_next_frame(move |_, cx| cx.notify(pulse)),
        _ => window.request_animation_frame(),
    }
}

/// An empty view in the Shell: notifying it draws the Shell again without the message list.
pub(super) struct Pulse;

impl Render for Pulse {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        gpui::Empty
    }
}

impl Shell {
    /// Makes the list's view and the Pulse once (the Shell has to exist to be observed).
    pub(super) fn ensure_message_list(&mut self, cx: &mut Context<Self>) {
        if self.message_list.is_none() {
            let shell = cx.entity();
            let fresh = self.list_fresh.clone();
            self.message_list = Some(cx.new(|cx| MessageList::new(&shell, fresh, cx)));
            let pulse = cx.new(|_| Pulse);
            CHROME.set(Some((shell.entity_id(), pulse.entity_id())));
            self.pulse = Some(pulse);
        }
    }

    /// The message list, drawn again only when it was notified (see the module's notes).
    pub(super) fn message_list_view(&self, window: &Window, cx: &mut Context<Self>) -> AnyElement {
        match &self.message_list {
            Some(list) => gpui::AnyView::from(list.clone()).cached(MessageList::style()).into_any_element(),
            None => self.render_messages(window, cx),
        }
    }

    /// The Pulse's place in the window (it draws nothing).
    pub(super) fn pulse_view(&self) -> Option<gpui::AnyView> {
        self.pulse.clone().map(gpui::AnyView::from)
    }

    /// cx.notify() for a change that shows only around the message list (who is speaking or typing,
    /// the composer's text, a pose in the living room): the Shell draws again, the list is reused.
    pub(super) fn notify_chrome(&mut self, cx: &mut Context<Self>) {
        match &self.pulse {
            Some(pulse) => pulse.update(cx, |_, cx| cx.notify()),
            None => cx.notify(),
        }
    }
}

/// HOFFLE_DEV_LIST_COUNT=1 (tests): every 10 s, how many times the Shell and the list drew.
pub(super) fn dev_count(which: usize) {
    use std::sync::atomic::{AtomicU64, Ordering};
    static ON: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    static COUNTS: [AtomicU64; 3] = [AtomicU64::new(0), AtomicU64::new(0), AtomicU64::new(0)];
    static SINCE: std::sync::Mutex<Option<std::time::Instant>> = std::sync::Mutex::new(None);
    if !*ON.get_or_init(|| std::env::var_os("HOFFLE_DEV_LIST_COUNT").is_some()) {
        return;
    }
    COUNTS[which].fetch_add(1, Ordering::Relaxed);
    let mut since = SINCE.lock().unwrap_or_else(|e| e.into_inner());
    let start = *since.get_or_insert_with(std::time::Instant::now);
    if start.elapsed().as_secs() >= 10 {
        *since = Some(std::time::Instant::now());
        crate::trace(format!(
            "draws in 10 s: shell {}, message list {} (shell notified {})",
            COUNTS[0].swap(0, Ordering::Relaxed),
            COUNTS[1].swap(0, Ordering::Relaxed),
            COUNTS[2].swap(0, Ordering::Relaxed)
        ));
    }
}

//! Arranging channels and servers by dragging, as the web does it (lib/reorder.ts,
//! app/lib/reorder-drag.ts): the whole list takes the drop, a line shows where it lands, a tile
//! merges into a folder only over its middle, the list scrolls at its edges and Escape cancels.
//! Rows report where they were painted; the list they are in picks the spot.

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;
use std::time::Duration;

use gpui::{Bounds, Context, DragMoveEvent, IntoElement, Pixels, ScrollHandle, Subscription, Task, Window, canvas, div, point, prelude::*, px};

use super::Shell;
use super::folders::{DraggedServer, RailEntry, rail_entries};
use super::sidebar::DraggedChannel;
use crate::theme::Theme;

const EDGE: f32 = 44.;
const MAX_SPEED: f32 = 14.;
/// Only the middle of a tile merges; anywhere else reorders.
const MERGE_EDGE: f32 = 0.3;

/// Where the insertion line is drawn: on the row `key`, above it or below it.
#[derive(Clone, PartialEq, Debug)]
pub(super) struct Line {
    pub key: String,
    pub below: bool,
}

#[derive(Clone, PartialEq, Debug)]
pub(super) struct ChannelSpot {
    pub category: Option<String>,
    /// The channel it goes in front of, None for the end of the category.
    pub before: Option<String>,
    /// None: into the collapsed category.
    pub line: Option<Line>,
}

#[derive(Clone, PartialEq, Debug)]
pub(super) enum RailSpot {
    Server(String),
    Folder(String),
    Move { before: Option<String>, folder: Option<String>, line: Line },
}

#[derive(Default)]
pub(super) struct Arrange {
    rects: Rc<RefCell<HashMap<String, Bounds<Pixels>>>>,
    pub channel: Option<ChannelSpot>,
    pub server: Option<RailSpot>,
    /// The channel or server under the pointer's drag.
    dragged: String,
    pub nav: ScrollHandle,
    pub rail: ScrollHandle,
    /// Pixels a tick, and whether it is the rail that scrolls.
    speed: f32,
    on_rail: bool,
    pointer: f32,
    scrolling: Option<Task<()>>,
    escape: Option<Subscription>,
}

/// An invisible child that notes where its (relative) parent was painted.
pub(super) fn measure(arrange: &Arrange, key: String) -> impl IntoElement + use<> {
    let rects = arrange.rects.clone();
    canvas(move |bounds, _, _| drop(rects.borrow_mut().insert(key, bounds)), |_, _, _, _| {}).absolute().top_0().left_0().size_full()
}

impl Arrange {
    /// Drops the rows of the last frame before a list is drawn again.
    pub(super) fn forget(&self, prefixes: &[&str]) {
        self.rects.borrow_mut().retain(|key, _| !prefixes.iter().any(|p| key.starts_with(p)));
    }

    fn span(&self, key: &str) -> Option<(f32, f32)> {
        self.rects.borrow().get(key).map(|b| (f32::from(b.origin.y), f32::from(b.origin.y + b.size.height)))
    }

    /// Whether `id` is the row being dragged (drawn faded).
    pub(super) fn carries(&self, id: &str, cx: &gpui::App) -> bool {
        cx.has_active_drag() && self.dragged == id
    }

    /// The line to draw on the row `key`, `gap` pixels outside it.
    pub(super) fn line(&self, key: &str, gap: f32, inset: f32, cx: &gpui::App) -> Option<gpui::Div> {
        let line = match (&self.channel, &self.server) {
            (Some(ChannelSpot { line: Some(line), .. }), _) if line.key == key => line,
            (_, Some(RailSpot::Move { line, .. })) if line.key == key => line,
            _ => return None,
        };
        cx.has_active_drag().then(|| {
            let bar = div().absolute().left(px(inset)).right(px(inset)).h(px(3.)).rounded(px(2.)).bg(Theme::lavender());
            if line.below { bar.bottom(px(-gap)) } else { bar.top(px(-gap)) }
        })
    }
}

/// The ring round the tile a server would merge into, `out` pixels outside its parent.
pub(super) fn merge_ring(size: f32, out: f32) -> gpui::Div {
    div().absolute().top(px(-out)).left(px(-out)).size(px(size)).rounded(px(15.)).border_3().border_color(Theme::lavender())
}

fn middle(span: (f32, f32)) -> f32 {
    (span.0 + span.1) / 2.
}

impl Shell {
    fn channel_spot(&self, y: f32, dragged: &str) -> Option<ChannelSpot> {
        let server = self.server()?;
        let mut channels: Vec<_> = server.channels.iter().collect();
        channels.sort_by_key(|c| c.position);
        let rows_of = |category: Option<&str>| -> Vec<(String, (f32, f32))> {
            channels
                .iter()
                .filter(|c| c.category_id.as_deref() == category && c.id != dragged)
                .filter_map(|c| self.arrange.span(&format!("ch:{}", c.id)).map(|s| (c.id.clone(), s)))
                .collect()
        };
        let mut categories: Vec<_> = server.categories.iter().collect();
        categories.sort_by_key(|c| c.position);
        // (category, its heading, collapsed); the channels above every category come first.
        let groups: Vec<(Option<&str>, Option<(f32, f32)>, bool)> = std::iter::once((None, None, false))
            .chain(categories.iter().filter_map(|c| self.arrange.span(&format!("head:{}", c.id)).map(|head| (Some(c.id.as_str()), Some(head), self.collapsed.contains(&c.id)))))
            .collect();
        // No headings drawn (the simple view): one flat list, taking the neighbour's category.
        if groups.len() == 1 && !categories.is_empty() {
            let mut rows: Vec<_> = channels.iter().filter(|c| c.id != dragged).filter_map(|c| self.arrange.span(&format!("ch:{}", c.id)).map(|s| (*c, s))).collect();
            rows.sort_by(|a, b| a.1.0.total_cmp(&b.1.0));
            let at = rows.iter().filter(|r| middle(r.1) < y).count();
            let (next, last) = (rows.get(at), rows.last()?);
            return Some(ChannelSpot {
                category: next.unwrap_or(last).0.category_id.clone(),
                before: next.map(|r| r.0.id.clone()),
                line: Some(Line { key: format!("ch:{}", next.unwrap_or(last).0.id), below: next.is_none() }),
            });
        }
        let mut index = 0;
        while index + 1 < groups.len() && groups[index + 1].1.is_some_and(|h| h.0 <= y) {
            index += 1;
        }
        let mut at_end = false;
        // The upper half of a category's heading is still the end of the one above.
        if let Some(head) = groups[index].1
            && index > 0
            && !groups[index].2
            && !groups[index - 1].2
            && y < middle(head)
        {
            index -= 1;
            at_end = true;
        }
        let (category, head, collapsed) = groups[index];
        let owned = category.map(str::to_string);
        if collapsed {
            return Some(ChannelSpot { category: owned, before: None, line: None });
        }
        let rows = rows_of(category);
        let at = if at_end { rows.len() } else { rows.iter().filter(|r| middle(r.1) < y).count() };
        let line = match (rows.get(at), rows.last()) {
            (Some(row), _) => Some(Line { key: format!("ch:{}", row.0), below: false }),
            (None, Some(row)) => Some(Line { key: format!("ch:{}", row.0), below: true }),
            (None, None) => match (category, head) {
                (Some(id), _) => Some(Line { key: format!("head:{id}"), below: true }),
                // Nothing above the categories yet: over the first heading.
                _ => groups.get(1).and_then(|g| g.0).map(|id| Line { key: format!("head:{id}"), below: false }),
            },
        };
        Some(ChannelSpot { category: owned, before: rows.get(at).map(|r| r.0.clone()), line })
    }

    fn rail_spot(&self, y: f32, dragged: &str) -> Option<RailSpot> {
        struct Item {
            key: String,
            id: String,
            is_folder: bool,
            anchor: String,
            folder: Option<String>,
            span: (f32, f32),
        }
        let dragged_folder = self.folder_id_of(dragged);
        let mut items: Vec<Item> = Vec::new();
        let mut push = |key: String, id: &str, is_folder: bool, anchor: &str, folder: Option<&str>| {
            if let Some(span) = self.arrange.span(&key) {
                items.push(Item { key, id: id.to_string(), is_folder, anchor: anchor.to_string(), folder: folder.map(str::to_string), span });
            }
        };
        for entry in rail_entries(&self.servers, &self.server_folders) {
            match entry {
                RailEntry::Server(s) => {
                    if s.id != dragged {
                        push(format!("srv:{}", s.id), &s.id, false, &s.id, None);
                    }
                }
                RailEntry::Folder(folder, servers) => {
                    let anchor = servers.iter().find(|s| s.id != dragged).map_or(folder.id.as_str(), |s| s.id.as_str());
                    push(format!("folder:{}", folder.id), &folder.id, true, anchor, None);
                    if self.open_folders.contains(&folder.id) {
                        for s in servers.iter().filter(|s| s.id != dragged) {
                            push(format!("srv:{}", s.id), &s.id, false, &s.id, Some(&folder.id));
                        }
                    }
                }
            }
        }
        for item in &items {
            let edge = (item.span.1 - item.span.0) * MERGE_EDGE;
            if y < item.span.0 + edge || y > item.span.1 - edge {
                continue;
            }
            let own = if item.is_folder { dragged_folder.as_deref() == Some(item.id.as_str()) } else { dragged_folder.is_some() && item.folder == dragged_folder };
            if !own {
                return Some(if item.is_folder { RailSpot::Folder(item.id.clone()) } else { RailSpot::Server(item.id.clone()) });
            }
        }
        let at = items.iter().filter(|i| middle(i.span) < y).count();
        let previous = at.checked_sub(1).and_then(|i| items.get(i));
        let next = items.get(at);
        // Over an open folder's strip, under its own mark: into that folder.
        let folder = previous.and_then(|p| if p.is_folder { Some(p.id.clone()) } else { p.folder.clone() }).filter(|id| {
            let mark = self.arrange.span(&format!("folder:{id}"));
            let strip = self.arrange.span(&format!("strip:{id}"));
            self.open_folders.contains(id) && mark.zip(strip).is_some_and(|(mark, strip)| y > mark.1 - 12. && y <= strip.1)
        });
        let end_of_strip = folder.is_some() && next.and_then(|n| n.folder.as_ref()) != folder.as_ref();
        let line = match (next, previous) {
            (Some(n), _) if !end_of_strip => Line { key: n.key.clone(), below: false },
            (_, Some(p)) => Line { key: p.key.clone(), below: true },
            _ => return None,
        };
        Some(RailSpot::Move { before: next.map(|n| n.anchor.clone()), folder, line })
    }

    pub(super) fn channel_drag_move(&mut self, event: &DragMoveEvent<DraggedChannel>, window: &Window, cx: &mut Context<Self>) {
        let id = event.drag(cx).id.clone();
        let inside = self.arrange_move(id.clone(), false, event.bounds, event.event.position, window, cx);
        let spot = if inside { self.channel_spot(f32::from(event.event.position.y), &id) } else { None };
        self.set_channel_spot(spot, cx);
    }

    pub(super) fn server_drag_move(&mut self, event: &DragMoveEvent<DraggedServer>, window: &Window, cx: &mut Context<Self>) {
        let id = event.drag(cx).id.clone();
        let inside = self.arrange_move(id.clone(), true, event.bounds, event.event.position, window, cx);
        let spot = if inside { self.rail_spot(f32::from(event.event.position.y), &id) } else { None };
        self.set_rail_spot(spot, cx);
    }

    fn set_channel_spot(&mut self, spot: Option<ChannelSpot>, cx: &mut Context<Self>) {
        if self.arrange.channel == spot {
            return;
        }
        if let Some(s) = &spot {
            crate::haptics::over(&format!("{:?}:{:?}", s.category, s.before));
        }
        self.arrange.channel = spot;
        cx.notify();
    }

    fn set_rail_spot(&mut self, spot: Option<RailSpot>, cx: &mut Context<Self>) {
        if self.arrange.server == spot {
            return;
        }
        match &spot {
            Some(RailSpot::Move { before, folder, .. }) => crate::haptics::over(&format!("{before:?}:{folder:?}")),
            Some(merge) => crate::haptics::over(&format!("{merge:?}")),
            None => {}
        }
        self.arrange.server = spot;
        cx.notify();
    }

    /// What every move of a drag does; true while the pointer is over the list.
    fn arrange_move(&mut self, id: String, on_rail: bool, bounds: Bounds<Pixels>, at: gpui::Point<Pixels>, window: &Window, cx: &mut Context<Self>) -> bool {
        if self.arrange.dragged != id {
            self.arrange.dragged = id;
            cx.notify();
        }
        if self.arrange.escape.is_none() {
            // HOFFLE_DEV_ARRANGE_ESC=<secs> (tests): Escape that long after the first drag began.
            if let Some(secs) = std::env::var("HOFFLE_DEV_ARRANGE_ESC").ok().and_then(|v| v.parse::<f32>().ok()) {
                let handle = window.window_handle();
                cx.spawn(async move |_, cx| {
                    cx.background_executor().timer(Duration::from_secs_f32(secs)).await;
                    if let Ok(key) = gpui::Keystroke::parse("escape") {
                        handle.update(cx, |_, window, cx| window.dispatch_keystroke(key, cx)).ok();
                    }
                })
                .detach();
            }
            self.arrange.escape = Some(cx.intercept_keystrokes(|event, window: &mut Window, cx| {
                if event.keystroke.key == "escape" && cx.has_active_drag() {
                    cx.stop_active_drag(window);
                    cx.stop_propagation();
                }
            }));
        }
        let (y, top, bottom) = (f32::from(at.y), f32::from(bounds.origin.y), f32::from(bounds.origin.y + bounds.size.height));
        let inside = bounds.contains(&at);
        let push = if !inside { 0. } else if y < top + EDGE { y - top - EDGE } else if y > bottom - EDGE { y - bottom + EDGE } else { 0. };
        self.arrange.speed = (push / 3.).clamp(-MAX_SPEED, MAX_SPEED);
        self.arrange.on_rail = on_rail;
        self.arrange.pointer = y;
        if self.arrange.speed != 0. && self.arrange.scrolling.is_none() {
            self.arrange.scrolling = Some(cx.spawn(async move |this, cx| {
                loop {
                    cx.background_executor().timer(Duration::from_millis(16)).await;
                    if !this.update(cx, |this, cx| this.arrange_scroll(cx)).unwrap_or(false) {
                        break;
                    }
                }
            }));
        }
        inside
    }

    /// One tick of the scrolling at a list's edge; false once it is over.
    fn arrange_scroll(&mut self, cx: &mut Context<Self>) -> bool {
        if !cx.has_active_drag() || self.arrange.speed == 0. {
            self.arrange.scrolling = None;
            return false;
        }
        let handle = if self.arrange.on_rail { &self.arrange.rail } else { &self.arrange.nav };
        let offset = handle.offset();
        let y = (offset.y - px(self.arrange.speed)).clamp(-handle.max_offset().height, px(0.));
        if y != offset.y {
            handle.set_offset(point(offset.x, y));
            let (pointer, id) = (self.arrange.pointer, self.arrange.dragged.clone());
            if self.arrange.on_rail {
                let spot = self.rail_spot(pointer, &id);
                self.set_rail_spot(spot, cx);
            } else {
                let spot = self.channel_spot(pointer, &id);
                self.set_channel_spot(spot, cx);
            }
            cx.notify();
        }
        true
    }
}

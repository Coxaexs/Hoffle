//! Spatial audio (components/table-audio-menu.tsx, `.table-*` in globals.css; lib/spatial-audio.ts):
//! the call bar's table button opens a map of where each voice sits. Closer is louder.
//!
//! Each voice is heard from its direction (a stereo pan through vendor/webrtc-sys's pan mixer, as the
//! web's StereoPannerNode; not HRTF) and its distance (the volume). The web's "Listening on" and head tracking choices only steer the pan and are left out.

use crate::theme::{skin_rgb as rgb, skin_rgba as rgba};
use std::collections::{HashMap, HashSet};

use gpui::{AnyElement, Context, FontWeight, Hsla, MouseButton, MouseDownEvent, MouseMoveEvent, Pixels, Window, div, prelude::*, px};

use super::{Shell, profile_card};
use crate::i18n::{t, tv};
use crate::theme::Theme;
use crate::ui;

const TABLE_RADIUS: f64 = 1.5;
const TABLE_ARC: f64 = 5. * std::f64::consts::PI / 12.;
/// The map reaches this far either side of its centre, the same scale on both axes.
const BOUNDS: (f64, f64) = (1.5, 1.);
const SELF_AT: (f64, f64) = (0., 0.3);
const SEAT_DISTANCE: f64 = 0.95;
const SELF: &str = "self";
/// The card is 660 wide; the map sits 44px in from its sides, 3:2.
const MAP_W: f32 = 570.;
const MAP_H: f32 = 380.;

type Point = (f64, f64);

pub(super) struct TableAudio {
    shown: bool,
    settings: bool,
    dm_menu: bool,
    /// Spatial audio on (remembered on this computer, as `huddle-table-mode`).
    on: bool,
    /// The DM's connection id, or empty.
    host: String,
    /// Where you dragged people, by connection id. Seating lasts for the call.
    moved: HashMap<String, Point>,
    me: Point,
    /// The call the seats belong to, and the order people were first seen in.
    room: Option<String>,
    order: Vec<String>,
    /// The person held, and the pointer's offset from their centre.
    drag: Option<(String, Point)>,
    map: profile_card::Spot,
}

fn path() -> Option<std::path::PathBuf> {
    Some(crate::config_dir()?.join("table-mode"))
}

/// HOFFLE_DEV_TABLE_AUDIO=1|on (tests): the card open (and spatial audio on), nothing saved.
fn dev() -> Option<String> {
    std::env::var("HOFFLE_DEV_TABLE_AUDIO").ok()
}

impl TableAudio {
    pub(super) fn new() -> Self {
        let on = match dev() {
            Some(v) => v == "on",
            None => path().and_then(|p| std::fs::read_to_string(p).ok()).is_some_and(|s| s.trim() == "on"),
        };
        Self { shown: dev().is_some(), settings: false, dm_menu: false, on, host: String::new(), moved: HashMap::new(), me: SELF_AT, room: None, order: Vec::new(), drag: None, map: profile_card::spot() }
    }
}

fn clamp((x, y): Point) -> Point {
    (x.clamp(-BOUNDS.0, BOUNDS.0), y.clamp(-BOUNDS.1, BOUNDS.1))
}

/// tableSeat(): the automatic seat's x and z, the listener at the origin facing -z.
fn seat(index: usize, count: usize) -> Point {
    if count <= 1 || (count % 2 == 1 && index == count - 1) {
        return (0., -TABLE_RADIUS);
    }
    let pair = (index / 2 + 1) as f64;
    let side = if index % 2 == 0 { -1. } else { 1. };
    let angle = side * pair / (count / 2) as f64 * TABLE_ARC;
    (TABLE_RADIUS * angle.sin(), -TABLE_RADIUS * angle.cos())
}

/// personalTableLayout(): (connection, where it is drawn, volume from distance).
fn layout(ids: &[String], host: &str, moved: &HashMap<String, Point>, me: Point) -> Vec<(String, Point, f64)> {
    let others: Vec<&String> = ids.iter().filter(|id| *id != host).collect();
    let hosted = !host.is_empty() && ids.iter().any(|id| id == host);
    let count = if hosted { others.len() + others.len() % 2 } else { others.len() };
    let mut autos: Vec<(String, Point)> = others.iter().enumerate().map(|(i, id)| ((*id).clone(), seat(i, count))).collect();
    if hosted {
        autos.push((host.to_string(), (0., -TABLE_RADIUS)));
    }
    autos
        .into_iter()
        .map(|(id, (x, z))| {
            let at = clamp(moved.get(&id).copied().unwrap_or((SELF_AT.0 + x / TABLE_RADIUS * SEAT_DISTANCE, SELF_AT.1 + z / TABLE_RADIUS * SEAT_DISTANCE)));
            let distance = (at.0 - me.0).hypot(at.1 - me.1);
            let gain = (SEAT_DISTANCE / distance.max(0.001)).powf(0.8).clamp(0.3, 1.6);
            (id, at, gain)
        })
        .collect()
}

/// Map units → pixels in the map's box.
fn place((x, y): Point) -> (f32, f32) {
    ((0.5 + x / BOUNDS.0 * 0.5) as f32 * MAP_W, (0.5 + y / BOUNDS.1 * 0.5) as f32 * MAP_H)
}

impl Shell {
    pub(super) fn toggle_table_audio(&mut self, cx: &mut Context<Self>) {
        self.table_audio.shown = !self.table_audio.shown;
        self.table_audio.settings = false;
        self.table_audio.drag = None;
        cx.notify();
    }

    /// Whether the call bar's table button is lit.
    pub(super) fn table_audio_on(&self) -> bool {
        self.table_audio.on
    }

    /// Each frame: the seats follow who is in the call, in the order they were first seen.
    pub(super) fn table_audio_tick(&mut self) {
        let room = self.call.as_ref().map(|c| c.channel_id.clone());
        if room != self.table_audio.room {
            let ta = &mut self.table_audio;
            ta.room = room.clone();
            ta.order.clear();
            ta.moved.clear();
            ta.me = SELF_AT;
            ta.host.clear();
            ta.drag = None;
        }
        let ids: Vec<String> = room
            .as_ref()
            .and_then(|r| self.rooms.get(r))
            .map(|people| people.iter().filter(|p| !p.bot && Some(&p.connection_id) != self.connection_id.as_ref()).map(|p| p.connection_id.clone()).collect())
            .unwrap_or_default();
        let here: HashSet<&String> = ids.iter().collect();
        let mut order: Vec<String> = self.table_audio.order.iter().filter(|id| here.contains(id)).cloned().collect();
        order.extend(ids.iter().filter(|id| !self.table_audio.order.contains(id)).cloned());
        if order != self.table_audio.order {
            self.table_audio.order = order;
            if self.table_audio.on {
                self.apply_voice_prefs();
            }
        }
    }

    /// remote-voice-audio.tsx: while on, each voice is scaled by its seat's distance. An important
    /// voice keeps its level, and the Living Room places voices itself while it is open.
    pub(super) fn apply_table_gains(&self, gains: &mut HashMap<String, f64>) {
        if !self.table_audio.on || self.living_room_showing() {
            return;
        }
        let Some(people) = self.call.as_ref().and_then(|c| self.rooms.get(&c.channel_id)) else { return };
        let ta = &self.table_audio;
        for (connection, _, gain) in layout(&ta.order, &ta.host, &ta.moved, ta.me) {
            if let Some(p) = people.iter().find(|p| p.connection_id == connection && !p.important) {
                *gains.entry(p.id.clone()).or_insert(1.0) *= gain;
            }
        }
    }

    /// personalTableLayout's pan: MAX_TABLE_PAN (0.65) × the seat's direction from you, an
    /// important voice centred.
    pub(super) fn apply_table_pans(&self, pans: &mut HashMap<String, f32>) {
        if !self.table_audio.on || self.living_room_showing() {
            return;
        }
        let Some(people) = self.call.as_ref().and_then(|c| self.rooms.get(&c.channel_id)) else { return };
        let ta = &self.table_audio;
        for (connection, at, _) in layout(&ta.order, &ta.host, &ta.moved, ta.me) {
            let Some(p) = people.iter().find(|p| p.connection_id == connection) else { continue };
            let (dx, dy) = (at.0 - ta.me.0, at.1 - ta.me.1);
            let distance = dx.hypot(dy);
            let sin = if distance > 0.001 { dx / distance } else { 0. };
            pans.insert(p.id.clone(), if p.important { 0. } else { (0.65 * sin) as f32 });
        }
    }

    pub(super) fn set_table_mode(&mut self, on: bool, cx: &mut Context<Self>) {
        self.table_audio.on = on;
        if dev().is_none()
            && let Some(path) = path()
        {
            let _ = std::fs::create_dir_all(path.parent().unwrap_or(&path));
            let _ = std::fs::write(path, if on { "on" } else { "off" });
        }
        self.apply_voice_prefs();
        cx.notify();
    }

    fn drag_table_seat(&mut self, pointer: gpui::Point<Pixels>, cx: &mut Context<Self>) {
        let Some((id, offset)) = self.table_audio.drag.clone() else { return };
        let Some(at) = self.table_pointer(pointer) else { return };
        let raw = (at.0 - offset.0, at.1 - offset.1);
        let to = clamp(raw);
        // A tick as the seat meets the edge of the map.
        if to == raw { crate::haptics::drag_start() } else { crate::haptics::over("map edge") }
        if id == SELF {
            self.table_audio.me = to;
        } else {
            self.table_audio.moved.insert(id, to);
        }
        // Moving someone means you want to hear it.
        if !self.table_audio.on {
            self.set_table_mode(true, cx);
        } else {
            self.apply_voice_prefs();
            cx.notify();
        }
    }

    fn table_pointer(&self, pointer: gpui::Point<Pixels>) -> Option<Point> {
        let b = self.table_audio.map.get();
        let (w, h) = (f32::from(b.size.width), f32::from(b.size.height));
        (w > 0. && h > 0.).then(|| (((f32::from(pointer.x - b.origin.x) / w) as f64 * 2. - 1.) * BOUNDS.0, ((f32::from(pointer.y - b.origin.y) / h) as f64 * 2. - 1.) * BOUNDS.1))
    }

    pub(super) fn render_table_audio(&self, _window: &Window, cx: &mut Context<Self>) -> Option<AnyElement> {
        let ta = &self.table_audio;
        let call = self.call.as_ref()?;
        if !ta.shown {
            return None;
        }
        let ink: Hsla = Theme::ink().into();
        let muted: Hsla = Theme::muted().into();
        let lavender: Hsla = Theme::lavender().into();
        let on_accent: Hsla = rgb(0x15121f).into();
        let green: Hsla = rgb(0x3ecf7a).into();
        let people: Vec<_> = self.rooms.get(&call.channel_id).map(|p| p.iter().filter(|p| !p.bot).cloned().collect::<Vec<_>>()).unwrap_or_default();
        let speaking: HashSet<&str> = call.speaking.iter().map(|id| id.rsplit('|').next().unwrap_or(id)).collect();
        let me = people.iter().find(|p| Some(&p.connection_id) == self.connection_id.as_ref());
        let seats = layout(&ta.order, &ta.host, &ta.moved, ta.me);

        let icon_button = |id: &'static str, icon: &'static str, open: bool| {
            div().id(id).flex_none().p(px(8.)).rounded(px(10.)).cursor_pointer().when(open, |d| d.bg(Theme::panel())).hover(|s| s.bg(Theme::panel())).child(ui::icon(icon, 18., if open { ink } else { muted }))
        };
        let count = if people.len() == 1 { t("tableAudio.onePerson") } else { tv("tableAudio.people", &[("count", &people.len().to_string())]) };
        let header = div()
            .flex()
            .items_center()
            .gap(px(10.))
            .px(px(18.))
            .py(px(16.))
            .border_b_1()
            .border_color(Theme::line())
            .child(div().flex_none().size(px(42.)).rounded_full().bg(lavender).flex().items_center().justify_center().child(ui::icon("audio-lines", 22., on_accent)))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(div().text_size(px(17.)).line_height(px(25.5)).font_weight(FontWeight::BOLD).text_color(ink).child(t("tableAudio.spatialAudio")))
                    .child(div().text_size(px(12.)).line_height(px(18.)).text_color(muted).child(count)),
            )
            .child(
                div()
                    .id("ta-power")
                    .flex_none()
                    .flex()
                    .items_center()
                    .gap(px(7.))
                    .px(px(14.))
                    .py(px(8.))
                    .rounded(px(10.))
                    .border_1()
                    .border_color(if ta.on { Theme::line().into() } else { lavender })
                    .bg(if ta.on { Theme::panel().into() } else { lavender })
                    .cursor_pointer()
                    .text_size(px(12.))
                    .line_height(px(18.))
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(if ta.on { ink } else { on_accent })
                    .child(ui::icon(if ta.on { "volume-2" } else { "volume-x" }, 16., if ta.on { ink } else { on_accent }))
                    .child(t(if ta.on { "tableAudio.turnOff" } else { "tableAudio.turnOn" }))
                    .on_click(cx.listener(|this, _, _, cx| {
                        let on = !this.table_audio.on;
                        this.set_table_mode(on, cx);
                    })),
            )
            .child(icon_button("ta-settings", "settings-2", ta.settings).on_click(cx.listener(|this, _, _, cx| {
                this.table_audio.settings = !this.table_audio.settings;
                this.table_audio.dm_menu = false;
                cx.notify();
            })))
            .child(icon_button("ta-x", "x", false).on_click(cx.listener(|this, _, _, cx| this.toggle_table_audio(cx))));

        // The settings drawer: who is the DM.
        let editor = ta.settings.then(|| {
            let name_of = |id: &str| {
                people.iter().find(|p| p.connection_id == id).map(|p| {
                    if Some(&p.connection_id) == self.connection_id.as_ref() { format!("{}{}", p.display_name, t("tableAudio.youSuffix")) } else { p.display_name.clone() }
                })
            };
            let chosen = name_of(&ta.host).unwrap_or_else(|| t("tableAudio.noDm"));
            let mut field = div()
                .flex()
                .flex_col()
                .gap(px(8.))
                .child(div().flex().items_center().gap(px(7.)).text_size(px(12.)).line_height(px(18.)).font_weight(FontWeight::SEMIBOLD).text_color(ink).child(ui::icon("crown", 16., ink)).child(t("tableAudio.dm")))
                .child(
                    div()
                        .id("ta-dm")
                        .flex()
                        .items_center()
                        .justify_between()
                        .px(px(12.))
                        .py(px(10.))
                        .rounded(px(10.))
                        .border_1()
                        .border_color(Theme::line())
                        .cursor_pointer()
                        .text_size(px(13.))
                        .line_height(px(19.5))
                        .text_color(ink)
                        .child(chosen)
                        .child(ui::icon("chevron-down", 14., ink))
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.table_audio.dm_menu = !this.table_audio.dm_menu;
                            cx.notify();
                        })),
                );
            if ta.dm_menu {
                let mut list = div().flex().flex_col().p(px(4.)).rounded(px(10.)).border_1().border_color(Theme::line()).bg(Theme::panel());
                let choices = std::iter::once((String::new(), t("tableAudio.noDm"))).chain(people.iter().filter_map(|p| Some((p.connection_id.clone(), name_of(&p.connection_id)?))));
                for (n, (id, name)) in choices.enumerate() {
                    list = list.child(div().id(("ta-dm-choice", n)).px(px(10.)).py(px(6.)).rounded(px(6.)).text_size(px(13.)).text_color(ink).cursor_pointer().hover(|s| s.bg(crate::theme::skin_white().opacity(0.08))).child(name).on_click(cx.listener(move |this, _, _, cx| {
                        // A new DM takes the seat across from you, wherever they had been dragged.
                        this.table_audio.moved.remove(&id);
                        this.table_audio.host = id.clone();
                        this.table_audio.dm_menu = false;
                        this.apply_voice_prefs();
                        cx.notify();
                    })));
                }
                field = field.child(list);
            }
            div().px(px(18.)).py(px(16.)).border_b_1().border_color(Theme::line()).child(field.child(div().text_size(px(11.)).line_height(px(16.5)).text_color(muted).child(t("tableAudio.dmHint"))))
        });

        // The map: a 28px grid under the seats, dashed lines from you to each of them.
        let (mx, my) = place(ta.me);
        let spots: Vec<(f32, f32)> = seats.iter().map(|s| place(s.1)).collect();
        let line_color = lavender.opacity(if ta.on { 0.55 } else { 0.22 });
        let grid_color: Hsla = Hsla::from(Theme::line()).opacity(0.55);
        let drawing = gpui::canvas(
            |_, _, _| {},
            move |b, _, window, _| {
                // `.table-map::before`: 44px wider each side, 30 above, 46 below, grid centred.
                let outer = gpui::Bounds { origin: b.origin - gpui::point(px(44.), px(30.)), size: b.size + gpui::size(px(88.), px(76.)) };
                let (w, h) = (f32::from(outer.size.width), f32::from(outer.size.height));
                let mut x = (w / 2. - 14.).rem_euclid(28.);
                while x < w {
                    window.paint_quad(gpui::fill(gpui::Bounds { origin: outer.origin + gpui::point(px(x), px(0.)), size: gpui::size(px(1.), px(h)) }, grid_color));
                    x += 28.;
                }
                let mut y = (h / 2. - 14.).rem_euclid(28.);
                while y < h {
                    window.paint_quad(gpui::fill(gpui::Bounds { origin: outer.origin + gpui::point(px(0.), px(y)), size: gpui::size(px(w), px(1.)) }, grid_color));
                    y += 28.;
                }
                for (x, y) in &spots {
                    let mut line = gpui::PathBuilder::stroke(px(1.)).dash_array(&[px(4.), px(5.)]);
                    line.move_to(b.origin + gpui::point(px(mx), px(my)));
                    line.line_to(b.origin + gpui::point(px(*x), px(*y)));
                    if let Ok(path) = line.build() {
                        window.paint_path(path, line_color);
                    }
                }
            },
        )
        .absolute()
        .size_full();

        let mut map = div()
            .relative()
            .w(px(MAP_W))
            .h(px(MAP_H))
            .mt(px(30.))
            .mb(px(46.))
            .mx(px(44.))
            .child(div().absolute().left(px(-44.)).right(px(-44.)).top(px(-30.)).bottom(px(-46.)).bg(Theme::panel()))
            .child(drawing)
            .child(profile_card::track(&ta.map))
            .child(
                div()
                    .absolute()
                    .left(px(MAP_W / 2. - 60.))
                    .w(px(120.))
                    .top(px(MAP_H / 2. - 5.))
                    .flex()
                    .flex_col()
                    .items_center()
                    .gap(px(4.))
                    .child(div().size(px(10.)).rounded_full().bg(muted.opacity(0.7)))
                    .child(div().text_size(px(11.)).line_height(px(16.5)).text_color(muted).child(t("tableAudio.centre"))),
            );
        let nodes = seats.iter().filter_map(|(id, at, gain)| people.iter().find(|p| &p.connection_id == id).map(|p| (id.clone(), Some(p), *at, Some(*gain)))).chain(std::iter::once((SELF.to_string(), me, ta.me, None)));
        for (n, (id, person, at, gain)) in nodes.enumerate() {
            let is_self = id == SELF;
            let (x, y) = place(at);
            let name = if is_self { t("chat.overlay.you") } else { person.map(|p| p.display_name.clone()).unwrap_or_default() };
            let dm = !ta.host.is_empty() && if is_self { Some(&ta.host) == self.connection_id.as_ref() } else { ta.host == id };
            let talking = person.is_some_and(|p| speaking.contains(p.connection_id.as_str()));
            let (ring, ring_color) = if talking { (3., green) } else if is_self { (3., lavender) } else { (2., ink.opacity(0.22)) };
            let face = match person {
                Some(p) => ui::avatar(p.avatar_url.as_ref().map(|u| self.client.absolute(u)), &p.avatar, &p.color, &p.display_name, 52.),
                None => div().size(px(52.)).rounded_full().bg(Theme::lavender_soft()).flex().items_center().justify_center().child(ui::icon("headphones", 20., lavender)).into_any_element(),
            };
            let held = ta.drag.as_ref().is_some_and(|d| d.0 == id);
            map = map.child(
                div()
                    .id(("ta-node", n))
                    .absolute()
                    .left(px(x - 48.))
                    .top(px(y - 26.))
                    .w(px(96.))
                    .flex()
                    .flex_col()
                    .items_center()
                    .gap(px(5.))
                    .cursor(if held { gpui::CursorStyle::ClosedHand } else { gpui::CursorStyle::OpenHand })
                    .child(
                        div()
                            .relative()
                            .size(px(52.))
                            .child(div().absolute().left(px(-ring)).top(px(-ring)).size(px(52. + 2. * ring)).rounded_full().border(px(ring)).border_color(ring_color))
                            .child(face)
                            .children(gain.map(|g| {
                                div()
                                    .absolute()
                                    .top(px(-8.))
                                    .left(px(34.))
                                    .px(px(7.))
                                    .py(px(2.))
                                    .rounded(px(10.))
                                    .bg(lavender.opacity(if ta.on { 1. } else { 0.4 }))
                                    .text_size(px(10.))
                                    .line_height(px(15.))
                                    .font_weight(FontWeight::BOLD)
                                    .text_color(on_accent)
                                    .whitespace_nowrap()
                                    .child(format!("{}%", (g * 100.).round()))
                            })),
                    )
                    .child(
                        div()
                            .max_w_full()
                            .overflow_hidden()
                            .flex()
                            .items_center()
                            .gap(px(4.))
                            .px(px(8.))
                            .py(px(2.))
                            .rounded(px(6.))
                            .bg(Theme::paper())
                            .text_size(px(11.))
                            .line_height(px(16.5))
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_color(ink)
                            .whitespace_nowrap()
                            .when(dm, |d| d.child(ui::icon("crown", 10., ink)))
                            .child(name),
                    )
                    .on_mouse_down(MouseButton::Left, cx.listener(move |this, e: &MouseDownEvent, _, cx| {
                        let Some(pointer) = this.table_pointer(e.position) else { return };
                        this.table_audio.drag = Some((id.clone(), (pointer.0 - at.0, pointer.1 - at.1)));
                        cx.notify();
                    })),
            );
        }
        if seats.is_empty() {
            map = map.child(div().absolute().left_0().right_0().top(px(MAP_H * 0.06)).flex().justify_center().text_size(px(12.)).line_height(px(18.)).text_color(muted).child(t("tableAudio.emptySeats")));
        }

        let status: Hsla = if ta.on { green } else { muted };
        let footer = div()
            .flex()
            .items_center()
            .gap(px(14.))
            .px(px(18.))
            .py(px(14.))
            .border_t_1()
            .border_color(Theme::line())
            .text_size(px(12.))
            .line_height(px(18.))
            .child(div().flex().items_center().gap(px(8.)).text_color(status).child(div().size(px(8.)).rounded_full().bg(status)).child(t(if ta.on { "tableAudio.statusOn" } else { "tableAudio.statusOff" })))
            .child(div().flex_1().flex().justify_end().text_color(muted).child(t("tableAudio.dragHint")))
            .child(div().id("ta-reset").flex().items_center().gap(px(6.)).cursor_pointer().text_color(muted).hover(|s| s.text_color(ink)).child(ui::icon("rotate-ccw", 14., muted)).child(t("tableAudio.resetSeating")).on_click(cx.listener(|this, _, _, cx| {
                this.table_audio.moved.clear();
                this.table_audio.me = SELF_AT;
                this.apply_voice_prefs();
                cx.notify();
            })));

        let card = div()
            .id("ta-card")
            .w(px(660.))
            .max_h_full()
            .overflow_y_scroll()
            .rounded(px(20.))
            .bg(Theme::paper())
            .border_1()
            .border_color(Theme::line())
            .shadow(ui::card_shadow()).map(crate::theme::doodle_popup)
            .flex()
            .flex_col()
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .child(header)
            .children(editor)
            .child(div().flex_none().child(map))
            .child(footer);
        Some(
            super::prompts::backdrop("ta-backdrop", 0x0f0d19a6, cx, |this, cx| this.toggle_table_audio(cx))
                .py(px(16.))
                .occlude()
                .on_mouse_move(cx.listener(|this, e: &MouseMoveEvent, _, cx| {
                    if this.table_audio.drag.is_some() {
                        if e.pressed_button == Some(MouseButton::Left) {
                            this.drag_table_seat(e.position, cx);
                        } else {
                            this.table_audio.drag = None;
                            cx.notify();
                        }
                    }
                }))
                .on_mouse_up(MouseButton::Left, cx.listener(|this, _, _, cx| {
                    this.table_audio.drag = None;
                    cx.notify();
                }))
                .child(card)
                .into_any_element(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seats_like_the_web() {
        let ids: Vec<String> = ["a", "b"].map(String::from).into();
        let seats = layout(&ids, "", &HashMap::new(), SELF_AT);
        // Everyone starts at the normal distance, and so at the normal volume.
        assert!(seats.iter().all(|s| (s.2 - 1.).abs() < 1e-9));
        assert!(seats[0].1.0 < 0. && seats[1].1.0 > 0.);
        let near = layout(&ids, "", &HashMap::from([("a".into(), SELF_AT)]), SELF_AT);
        assert_eq!(near[0].2, 1.6);
    }
}

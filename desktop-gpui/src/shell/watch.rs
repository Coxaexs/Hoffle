//! The room's watch party on the voice stage (voice-stage/tiles.tsx TileVideo + WatchSurface, the
//! film tile in the people grid and the focused tile's bar in voice-stage/stage-body.tsx,
//! lib/watch-source.ts, lib/watch-sync.ts, watch-subtitles.tsx): the web's own player runs in a web
//! view over the stage (resources/web/watch.html, built by tools/export-watch.sh). The app keeps the
//! room's shared watch state from the hub (`lounge-state` / `lounge-shared`), reserves the film's
//! box where the web has it (a tile in the grid, or the focused tile with the strip under it),
//! tells the page where that is and what to show, and sends what it says (pause, end, next film).
//! The sidebar's "film" row under the voice room comes from the hub's `room-watch`.

use std::cell::Cell;
use std::collections::HashMap;
use std::rc::Rc;

use gpui::{AnyElement, Context, Window, div, prelude::*, px};
use serde_json::{Value, json};

use super::Shell;
use crate::webview::WebOverlay;

/// The focused key of the film (stage.focused is (identity, screen) for the pictures).
pub(super) const WATCH_KEY: &str = "watch";

#[derive(Default)]
pub(super) struct Watch {
    room: Option<String>,
    view: Option<WebOverlay>,
    ready: bool,
    /// The room's shared `watch` and `queue` (lounge-shared.ts), as the hub last said.
    state: Option<Value>,
    queue: Value,
    /// /watch put a film on: show this room's stage on it at the next frame.
    open_room: Option<String>,
    /// /watch or /reels opened an activity: the room's stage with the panel out.
    open_activity: Option<String>,
    /// What was last told to the page, and where its box was.
    sent: Option<String>,
    rect: Option<String>,
    /// Where the stage drew the film's box this frame (x, y, w, h, focused).
    frame: Rc<Cell<Option<(f32, f32, f32, f32, bool)>>>,
    /// The sidebar's view: each voice room's party, from `room-watch` (title, viewers, startedAt).
    pub(super) rooms: HashMap<String, Value>,
    /// "Watch Stream" from the sidebar: tune in once the player is up.
    want_tune: bool,
    /// A player is showing the party (hub `watching`).
    party: bool,
    pub(super) party_sent: Option<bool>,
    /// "Streaming Now" over the sidebar row (stream-preview-popover.tsx): its room and the row's box.
    hover: Option<(String, gpui::Bounds<gpui::Pixels>)>,
    /// Bumped on every enter and leave, so a pending open or close that was overtaken does nothing.
    hover_turn: u64,
}

impl Shell {
    /// Hub lounge events for the call's room: the shared watch party and its queue.
    pub(super) fn watch_hub(&mut self, value: &Value) {
        let Some(room) = self.watch.room.clone() else { return };
        if value["channelId"].as_str() != Some(room.as_str()) {
            return;
        }
        crate::trace(format!("watch hub {} {}", value["t"], value["key"]));
        match value["t"].as_str().unwrap_or("") {
            "lounge-state" if !value["shard"].as_bool().unwrap_or(false) => {
                self.watch.state = value["shared"]["watch"].as_object().map(|_| value["shared"]["watch"].clone());
                self.watch.queue = value["shared"]["queue"].clone();
            }
            "lounge-shared" => match value["key"].as_str().unwrap_or("") {
                "watch" => self.watch.state = value["value"].as_object().map(|_| value["value"].clone()),
                "queue" => self.watch.queue = value["value"].clone(),
                _ => {}
            },
            _ => {}
        }
    }

    /// The film the stage plays: the room's watch party, unless the Living Room already shows it on its screen.
    fn watch_film(&self) -> Option<&Value> {
        let room = self.watch.room.as_ref()?;
        if self.living_room_showing() || self.stage.as_ref().map(|s| &s.channel_id) != Some(room) {
            return None;
        }
        self.watch.state.as_ref().filter(|w| w["url"].as_str().is_some_and(|u| !u.is_empty()))
    }

    /// Each frame: follow the call, read what the page said, keep it told and placed.
    pub(super) fn watch_tick(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(room) = self.watch.open_room.take() {
            self.watch_stream(room, window, cx);
        }
        if let Some(room) = self.watch.open_activity.take() {
            self.open_stage(room, window, cx);
            if !self.activities.open {
                self.toggle_activities(cx);
            }
        }
        let room = self.living_room_for();
        if room != self.watch.room {
            if let Some(view) = &self.watch.view {
                view.set_hidden(true);
            }
            let rooms = std::mem::take(&mut self.watch.rooms);
            self.watch = Watch { room: room.clone(), rooms, ..Default::default() };
            if room.is_some() {
                // A joiner asks for who is where and what is shared (the hub answers with lounge-state).
                self.hub.send(json!({ "t": "lounge-sync" }));
            }
        }
        if self.watch.room.is_none() {
            return;
        }
        let url = self.watch_film().and_then(|w| w["url"].as_str()).map(String::from);
        if url.is_some() && self.watch.view.is_none() {
            let base = self.client.base().to_string();
            let session = self.client.token().map(|t| (crate::api::SESSION_COOKIE.to_string(), t));
            self.watch.view = crate::webview::watch_view(window, &base, session);
        }
        let mut changed = false;
        let messages = self.watch.view.as_ref().map(|v| v.messages()).unwrap_or_default();
        for raw in messages {
            let Ok(m) = serde_json::from_str::<Value>(&raw) else { continue };
            crate::trace(format!("watch page said {}", m["t"]));
            match m["t"].as_str().unwrap_or("") {
                "ready" => {
                    let init = json!({ "roomId": self.watch.room, "theme": crate::theme::active_theme(), "locale": crate::i18n::locale() });
                    if let Some(view) = &self.watch.view {
                        view.eval(&format!("window.__init({init})"));
                    }
                    // HOFFLE_DEV_WATCH_EVAL=<js>;;<seconds>;;<probe js>;;<png path> (tests): run js in the page after
                    // the wait, then probe it every 5 s into the trace and take its picture.
                    if let Ok(spec) = std::env::var("HOFFLE_DEV_WATCH_EVAL") {
                        let parts: Vec<String> = spec.split(";;").map(String::from).collect();
                        cx.spawn(async move |this, cx| {
                            cx.background_executor().timer(std::time::Duration::from_secs(parts[1].parse().unwrap_or(8))).await;
                            this.update(cx, |this, _| {
                                if let Some(view) = &this.watch.view {
                                    view.eval(&parts[0]);
                                }
                            })
                            .ok();
                            for round in 0..6 {
                                cx.background_executor().timer(std::time::Duration::from_secs(5)).await;
                                let probe = parts[2].clone();
                                let path = parts[3].clone();
                                this.update(cx, |this, _| {
                                    if let Some(view) = &this.watch.view {
                                        view.eval_with(&probe, |text| crate::trace(format!("watch probe {text}")));
                                        view.snapshot(&path.replace(".png", &format!("{round}.png")));
                                    }
                                })
                                .ok();
                            }
                        })
                        .detach();
                    }
                    self.watch.ready = true;
                    self.watch.sent = None;
                    self.watch.rect = None;
                }
                "state" => {
                    let party = m["party"].as_bool().unwrap_or(false);
                    if party != self.watch.party {
                        self.watch.party = party;
                    }
                }
                // Anyone may pause the party or take it off the screen (stage-body.tsx).
                "pause" => {
                    if let Some(w) = self.watch.state.clone() {
                        let value = json!({ "url": w["url"], "title": w["title"], "position": m["position"], "paused": m["paused"] });
                        self.hub.send(json!({ "t": "lounge-set", "key": "watch", "value": value }));
                    }
                }
                "stop" => self.hub.send(json!({ "t": "lounge-set", "key": "watch", "value": Value::Null })),
                // The film ended: the room moves on to the queue (voice-stage.tsx watchPlayback.onEnded).
                "ended" => {
                    let has_next = self.watch.queue["films"].as_array().is_some_and(|f| !f.is_empty());
                    if has_next {
                        self.hub.send(json!({ "t": "lounge-set", "key": "queue", "value": { "op": "next", "from": m["url"] } }));
                    }
                }
                "theater" => self.toggle_theater(cx),
                // Escape typed while the player has the keyboard.
                "escape" => {
                    self.stage_escape(cx);
                }
                "region" => {
                    if let Some(id) = m["id"].as_str() {
                        self.switch_voice_region(id.to_string(), cx);
                    }
                }
                "full" => self.toggle_stage_full(cx),
                "focus" | "unfocus" => {
                    let on = m["t"].as_str() == Some("focus");
                    if let Some(stage) = self.stage.as_mut() {
                        stage.focused = on.then(|| (WATCH_KEY.to_string(), false));
                    }
                    changed = true;
                }
                "error" => crate::trace(format!("watch page: {}", m["message"])),
                _ => {}
            }
        }
        // The party ending while it is focused leaves nothing to focus.
        if url.is_none() && self.stage.as_ref().is_some_and(|s| s.focused.as_ref().is_some_and(|k| k.0 == WATCH_KEY)) {
            if let Some(stage) = self.stage.as_mut() {
                stage.focused = None;
            }
            changed = true;
        }
        self.dev_watch_keys(window, cx);
        // Where the stage put the film's box (none: no player, as a compact copy in the strip has none).
        let spot = self.watch.frame.take().filter(|_| !self.chat_covered());
        let viewers = self.watch.room.as_ref().and_then(|r| self.watch.rooms.get(r)).map(|w| w["viewers"].clone()).unwrap_or(json!([]));
        if self.watch.ready {
            let film = if spot.is_some() { self.watch_film().cloned().unwrap_or(Value::Null) } else { Value::Null };
            let mode = if spot.is_some_and(|f| f.4) { "focus" } else { "tile" };
            let ping = crate::voice::PING_MS.load(std::sync::atomic::Ordering::Relaxed);
            let loss = crate::voice::LOSS_X10.load(std::sync::atomic::Ordering::Relaxed) as f64 / 10.;
            let latency = json!({
                "rttMs": ping,
                "jitterMs": crate::voice::JITTER_X10.load(std::sync::atomic::Ordering::Relaxed) as f64 / 10.,
                "packetLoss": loss,
                "quality": if ping > 250 || loss > 10. { "poor" } else if ping > 100 || loss > 3. { "good" } else { "excellent" },
            });
            let (theater, full) = self.stage.as_ref().map(|s| (s.theater, s.full)).unwrap_or_default();
            let call = self.call.as_ref();
            let text = json!({ "watch": film, "mode": mode, "viewers": viewers, "latency": latency, "theater": theater, "full": full, "host": call.map(|c| c.host.clone()), "region": call.and_then(|c| c.region.clone()), "regions": call.map(|c| c.regions.iter().map(|r| json!({ "id": r.id, "name": r.name })).collect::<Vec<_>>()).unwrap_or_default(), "delayMs": super::settings::load_mic().delay_ms, "clockOffset": (self.hub_now() - chrono::Utc::now().timestamp_millis() as f64).round(), "deafened": self.deafened }).to_string();
            if self.watch.sent.as_ref() != Some(&text)
                && let Some(view) = &self.watch.view
            {
                view.eval(&format!("window.__set({text})"));
                self.watch.sent = Some(text);
            }
        }
        // Real viewer counts: the screens received and whether a player shows the party (use-shell-voice.ts).
        let party = self.watch.party && url.is_some();
        if self.watch.party_sent != Some(party) {
            self.watch.party_sent = Some(party);
            self.send_watching();
        }
        if self.watch.want_tune && spot.is_some() && self.watch.ready {
            self.watch.want_tune = false;
            if let Some(view) = &self.watch.view {
                view.eval("window.__tune && window.__tune()");
            }
        }
        self.place_watch(spot);
        if changed {
            cx.notify();
        }
    }

    /// The view over the window, drawing only the film's box; the page told where it is.
    fn place_watch(&mut self, spot: Option<(f32, f32, f32, f32, bool)>) {
        let Some(view) = self.watch.view.as_mut() else { return };
        match spot {
            Some((x, y, w, h, _)) => {
                let (ww, wh) = view.parent_size();
                view.set_frame(0., 0., ww, wh);
                view.set_region(x, y, w, h);
                let rect = format!("{x}|{y}|{w}|{h}");
                if self.watch.ready && self.watch.rect.as_deref() != Some(rect.as_str()) {
                    view.eval(&format!("window.__setRect({x}, {y}, {w}, {h})"));
                    self.watch.rect = Some(rect);
                }
                view.set_hidden(false);
            }
            None => {
                view.set_region(0., 0., 0., 0.);
                view.set_hidden(true);
                self.watch.rect = None;
            }
        }
    }

    /// Hub `room-watch` (a room's party started, changed film or ended) and `ready`'s `watching`.
    pub(super) fn watch_room(&mut self, value: &Value) {
        crate::trace(format!("watch room-watch {value}"));
        let (Some(channel), Some(watch)) = (value["channelId"].as_str(), value.get("watch")) else { return };
        if watch.is_object() {
            self.watch.rooms.insert(channel.to_string(), watch.clone());
        } else {
            self.watch.rooms.remove(channel);
        }
    }

    pub(super) fn set_room_watches(&mut self, all: Option<&Value>) {
        crate::trace(format!("watch ready watching {all:?}"));
        self.watch.rooms = all.and_then(Value::as_object).map(|o| o.iter().map(|(k, v)| (k.clone(), v.clone())).collect()).unwrap_or_default();
    }

    /// watchStream(channel, { kind: "watch" }): the room's stage with the film focused and tuned in to.
    /// onWatchStarted: you put it on, so you are watching it.
    pub(super) fn watch_open_when_ready(&mut self, room: String, cx: &mut Context<Self>) {
        self.watch.open_room = Some(room);
        cx.notify();
    }

    /// onActivity: the stage comes up on what /watch or /reels just opened.
    pub(super) fn activity_open_when_ready(&mut self, room: String, cx: &mut Context<Self>) {
        self.watch.open_activity = Some(room);
        cx.notify();
    }

    pub(super) fn watch_stream(&mut self, channel_id: String, window: &mut Window, cx: &mut Context<Self>) {
        self.open_stage(channel_id, window, cx);
        if let Some(stage) = self.stage.as_mut() {
            stage.focused = Some((WATCH_KEY.to_string(), false));
        }
        self.watch.want_tune = true;
        cx.notify();
    }

    /// The film tile in the people grid: its box, which the page fills (`figure.stage-tile.video-tile`).
    pub(super) fn render_watch_tile(&self, w: f32, h: f32) -> AnyElement {
        self.watch_box(w, h, false)
    }

    /// The focused film: the picture's box (`.voice-focus-main`) the page fills.
    pub(super) fn render_watch_focus(&self, w: f32, h: f32, _full: bool) -> AnyElement {
        self.watch_box(w, h, true)
    }

    fn watch_box(&self, w: f32, h: f32, focus: bool) -> AnyElement {
        let frame = self.watch.frame.clone();
        div()
            .relative()
            .flex_none()
            .w(px(w))
            .h(px(h))
            .child(gpui::canvas(|_, _, _| {}, move |bounds, _, _, _| frame.set(Some((f32::from(bounds.origin.x), f32::from(bounds.origin.y), f32::from(bounds.size.width), f32::from(bounds.size.height), focus)))).absolute().top_0().left_0().size_full())
            .into_any_element()
    }

    /// The film is on the stage for this room (a tile, to focus), unless the Living Room shows it.
    pub(super) fn watch_on_stage(&self) -> bool {
        self.watch_film().is_some()
    }

    /// The film's title, for its strip tile and label.
    pub(super) fn watch_title(&self) -> String {
        self.watch_film().and_then(|w| w["title"].as_str()).filter(|t| !t.is_empty()).unwrap_or("Video Stream").to_string()
    }

    pub(super) fn dev_watch_shot(&self, path: &str) {
        if let Some(view) = &self.watch.view {
            view.snapshot(path);
        }
    }

    /// `.voice-watch-party`: the room's film under its seats, to watch it (watchStream).
    pub(super) fn render_watch_party_row(&self, channel_id: &str, cx: &mut Context<Self>) -> Option<AnyElement> {
        use gpui::FontWeight;
        let w = self.watch.rooms.get(channel_id)?;
        let title = w["title"].as_str().filter(|t| !t.is_empty()).unwrap_or("Video Stream").to_string();
        let viewers = w["viewers"].as_array().map_or(0, |v| v.len());
        let id = channel_id.to_string();
        let hover_id = id.clone();
        let spot = super::profile_card::spot();
        Some(
            div()
                .id(gpui::SharedString::from(format!("party-{channel_id}")))
                .relative()
                .child(super::profile_card::track(&spot))
                .flex_none()
                .w_full()
                .h(px(30.))
                .pl(px(30.))
                .pr(px(4.))
                .flex()
                .items_center()
                .gap(px(8.))
                .text_size(px(12.))
                .line_height(px(18.))
                .text_color(crate::theme::Theme::quiet())
                .opacity(0.85)
                .hover(|s| s.opacity(1.))
                .cursor_pointer()
                .on_hover(cx.listener(move |this, over: &bool, _, cx| {
                    let next = over.then(|| (hover_id.clone(), spot.get()));
                    this.watch_hover(next, cx);
                }))
                .child(crate::ui::icon("film", 14., crate::theme::Theme::quiet()))
                .child(div().flex_1().min_w_0().truncate().child(title.clone()))
                .when(viewers > 0, |d| {
                    d.child(
                        div()
                            .id("party-viewers")
                            .mr(px(4.))
                            .flex()
                            .items_center()
                            .gap(px(3.))
                            .text_size(px(11.))
                            .opacity(0.75)
                            .tooltip(crate::ui::tooltip(crate::i18n::tv("chat.renderer.watchingCount", &[("count", &viewers.to_string())])))
                            .child(crate::ui::icon("eye", 11., crate::theme::Theme::quiet()))
                            .child(viewers.to_string()),
                    )
                })
                .child(
                    div()
                        .mr(px(4.))
                        .px(px(6.))
                        .py(px(2.))
                        .rounded(px(4.))
                        .bg(crate::theme::skin_rgb(0xed4245))
                        .text_color(gpui::white())
                        .text_size(px(9.))
                        .font_weight(FontWeight::BLACK)
                        .flex()
                        .items_center()
                        .gap(px(4.))
                        .child(div().size(px(6.)).rounded_full().bg(gpui::white()))
                        .child(crate::i18n::t("chat.renderer.live")),
                )
                .on_click(cx.listener(move |this, _, window, cx| {
                    this.watch.hover = None;
                    this.watch_stream(id.clone(), window, cx)
                }))
                .into_any_element(),
        )
    }

    /// queueStreamHover(): shows the card after 250 ms on a row, hides it 200 ms after leaving.
    fn watch_hover(&mut self, to: Option<(String, gpui::Bounds<gpui::Pixels>)>, cx: &mut Context<Self>) {
        self.watch.hover_turn += 1;
        let turn = self.watch.hover_turn;
        let wait = std::time::Duration::from_millis(if to.is_some() { 250 } else { 200 });
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(wait).await;
            let shown = this
                .update(cx, |this, cx| {
                    if this.watch.hover_turn != turn {
                        return false;
                    }
                    this.watch.hover = to;
                    cx.notify();
                    this.watch.hover.is_some()
                })
                .unwrap_or(false);
            // The running time ticks while the card is up.
            while shown {
                cx.background_executor().timer(std::time::Duration::from_secs(1)).await;
                let up = this
                    .update(cx, |this, cx| {
                        cx.notify();
                        this.watch.hover.is_some()
                    })
                    .unwrap_or(false);
                if !up {
                    break;
                }
            }
        })
        .detach();
    }

    /// Development: HOFFLE_DEV_ESC_AT=<seconds> presses Escape once, that long after the player is up.
    fn dev_watch_keys(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(wait) = std::env::var("HOFFLE_DEV_ESC_AT").ok().and_then(|v| v.parse::<u64>().ok()) else { return };
        static ASKED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        if !self.watch.ready || ASKED.swap(true, std::sync::atomic::Ordering::Relaxed) {
            return;
        }
        cx.spawn_in(window, async move |this, cx| {
            cx.background_executor().timer(std::time::Duration::from_secs(wait)).await;
            let state = |s: &Shell| s.stage.as_ref().map(|s| (s.theater, s.full));
            this.update(cx, |this, _| crate::trace(format!("esc before (theater, full) {:?}", state(this)))).ok();
            cx.update(|window, cx| window.dispatch_keystroke(gpui::Keystroke::parse("escape").unwrap(), cx)).ok();
            this.update(cx, |this, _| crate::trace(format!("esc after (theater, full) {:?}", state(this)))).ok();
        })
        .detach();
    }

    /// Development: HOFFLE_DEV_HIDE=1 hides the first incoming screen share once, as its button does.
    pub(super) fn dev_hide_video(&mut self, cx: &mut Context<Self>) {
        static DONE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        if std::env::var_os("HOFFLE_DEV_HIDE").is_none() || DONE.load(std::sync::atomic::Ordering::Relaxed) || self.stage.is_none() {
            return;
        }
        let Some(key) = self.videos.keys().find(|k| k.1).cloned() else { return };
        // "Go Ahead" first, so there is something to hide.
        self.tuned_screens.insert(key.0.clone());
        self.send_watching();
        self.voice.send(crate::voice::VoiceCmd::Watch(key.0.clone(), true));
        if std::env::var("HOFFLE_DEV_HIDE").as_deref() == Ok("tune") {
            DONE.store(true, std::sync::atomic::Ordering::Relaxed);
            return;
        }
        DONE.store(true, std::sync::atomic::Ordering::Relaxed);
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(std::time::Duration::from_secs(4)).await;
            this.update(cx, |this, cx| this.hide_video(key, true, cx)).ok();
        })
        .detach();
    }

    /// Development: HOFFLE_DEV_WATCH_HOVER=1 opens the card on the call room's film row.
    fn dev_watch_hover(&mut self) {
        if std::env::var_os("HOFFLE_DEV_WATCH_HOVER").is_some()
            && self.watch.hover.is_none()
            && let Some(room) = self.watch.rooms.keys().next().cloned()
        {
            let at = gpui::Bounds { origin: gpui::point(px(80.), px(520.)), size: gpui::size(px(198.), px(30.)) };
            self.watch.hover = Some((room, at));
        }
    }

    /// StreamPreviewPopover for a watch party.
    pub(super) fn render_watch_hover(&mut self, window: &mut Window, cx: &mut Context<Self>) -> Option<AnyElement> {
        use crate::i18n::{t, tc};
        use crate::ui;
        use gpui::{FontWeight, rgb, rgba};
        self.dev_watch_hover();
        let (room, anchor) = self.watch.hover.clone()?;
        let w = self.watch.rooms.get(&room)?;
        let heading = w["title"].as_str().filter(|s| !s.is_empty()).map(str::to_string).unwrap_or_else(|| t("voice.streamPreview.watchParty"));
        let viewers = w["viewers"].as_array().map_or(0, |v| v.len()) as i64;
        let elapsed = w["startedAt"].as_f64().filter(|s| *s > 0.).map(|s| {
            let n = ((self.hub_now() - s).max(0.) / 1000.) as i64;
            if n >= 3600 { format!("{}:{:02}:{:02}", n / 3600, n % 3600 / 60, n % 60) } else { format!("{}:{:02}", n / 60, n % 60) }
        });
        let size = window.viewport_size();
        let (ww, wh) = (f32::from(size.width), f32::from(size.height));
        let width = 340f32.min(ww - 20.);
        let right = f32::from(anchor.origin.x + anchor.size.width);
        let left = if right + 12. + width > ww { (f32::from(anchor.origin.x) - width - 12.).min(ww - width - 10.).max(10.) } else { right + 12. };
        let top = (f32::from(anchor.origin.y) - 20.).max(10.).min(wh - 340.);
        let dot = || div().text_color(rgb(0x4b5563)).child("\u{b7}");
        let card = div()
            .id("stream-preview")
            .absolute()
            .left(px(left))
            .top(px(top))
            .w(px(width))
            .p(px(12.))
            .flex()
            .flex_col()
            .gap(px(10.))
            .rounded(px(12.))
            .bg(rgb(0x111214))
            .border_1()
            .border_color(rgb(0x2b2d31))
            .shadow(vec![gpui::BoxShadow { color: gpui::hsla(0., 0., 0., 0.5), offset: gpui::point(px(0.), px(25.)), blur_radius: px(50.), spread_radius: px(-12.) }]).map(crate::theme::doodle_popup)
            .text_color(gpui::white())
            .occlude()
            .on_hover(cx.listener(move |this, over: &bool, _, cx| {
                let keep = over.then(|| (room.clone(), anchor));
                this.watch_hover(keep, cx);
            }))
            .child(
                div()
                    .px(px(4.))
                    .pt(px(2.))
                    .flex()
                    .items_center()
                    .justify_between()
                    .child(div().text_size(px(12.)).font_weight(FontWeight::BOLD).text_color(rgb(0xd1d5db)).child(t("voice.streamPreview.streamingNow")))
                    .child(div().px(px(6.)).py(px(2.)).rounded(px(4.)).bg(rgb(0xed4245)).flex().items_center().gap(px(4.)).text_size(px(10.)).font_weight(FontWeight::BLACK).child(div().size(px(6.)).rounded_full().bg(gpui::white())).child(t("voice.streamPreview.live"))),
            )
            .child(
                div()
                    .w_full()
                    .h(px((width - 26.) * 9. / 16.))
                    .rounded(px(8.))
                    .bg(rgba(0x000000cc))
                    .border_1()
                    .border_color(rgba(0xffffff1a))
                    .flex()
                    .flex_col()
                    .items_center()
                    .justify_center()
                    .gap(px(8.))
                    .child(ui::icon("film", 36., rgba(0xed4245cc)))
                    .child(div().text_size(px(12.)).font_weight(FontWeight::SEMIBOLD).text_color(rgb(0xe5e7eb)).child(t("voice.streamPreview.watchingTogether"))),
            )
            .child(
                div()
                    .px(px(4.))
                    .flex()
                    .items_center()
                    .gap(px(10.))
                    .child(div().flex_none().size(px(36.)).rounded(px(8.)).bg(rgb(0x1e1f22)).border_1().border_color(rgba(0xffffff1a)).flex().items_center().justify_center().child(ui::icon("film", 18., rgb(0xfbbf24))))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .child(div().text_size(px(14.)).font_weight(FontWeight::BOLD).truncate().child(heading))
                            .child(
                                div()
                                    .mt(px(2.))
                                    .flex()
                                    .items_center()
                                    .gap(px(6.))
                                    .text_size(px(11.))
                                    .text_color(rgb(0x9ca3af))
                                    .when_some(elapsed, |d, e| d.child(div().font_family(crate::theme::MONO_FONT).child(e)).child(dot()))
                                    .child(div().truncate().child(t("chat.renderer.watchParty")))
                                    .when(viewers > 0, |d| d.child(dot()).child(div().flex_none().flex().items_center().gap(px(4.)).child(ui::icon("eye", 11., rgb(0x9ca3af))).child(tc("voice.streamPreview.watching", viewers, &[])))),
                            ),
                    ),
            )
            .child({
                let id = self.watch.hover.as_ref().map(|h| h.0.clone()).unwrap_or_default();
                div()
                    .id("stream-preview-join")
                    .w_full()
                    .py(px(10.))
                    .rounded(px(8.))
                    .bg(rgb(0x23a55a))
                    .hover(|s| s.bg(rgb(0x1d8c4c)))
                    .cursor_pointer()
                    .flex()
                    .items_center()
                    .justify_center()
                    .gap(px(8.))
                    .text_size(px(14.))
                    .font_weight(FontWeight::BOLD)
                    .child(ui::icon("tv", 16., gpui::white()))
                    .child(t("voice.streamPreview.joinWatchParty"))
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.watch.hover = None;
                        this.watch_stream(id.clone(), window, cx)
                    }))
            });
        Some(gpui::deferred(card).with_priority(800).into_any_element())
    }
}

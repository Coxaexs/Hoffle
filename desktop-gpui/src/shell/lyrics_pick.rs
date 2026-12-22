//! "Wrong lyrics?" / "pick by hand" (LyricsPicker in components/music-player.tsx): songs on lrclib
//! with that name, each with its first lines, to choose the right one for this server; Musixmatch
//! on request. The web hardcodes these strings in English, so they are not translated here either.

use crate::theme::{skin_rgb as rgb};
use gpui::{AnyElement, Context, FontWeight, Hsla, SharedString, div, prelude::*, px};
use serde_json::{Value, json};

use super::{MusicPlayer, Shell};
use crate::theme::{DISPLAY_FONT, Theme};
use crate::ui;

/// LyricsCandidate: an upload that could be the song (`id` -1 is Musixmatch's answer).
struct Candidate {
    id: i64,
    track: String,
    artist: String,
    album: String,
    duration: f64,
    synced: bool,
    snippet: Vec<String>,
    url: String,
}

impl Candidate {
    fn from(v: &Value) -> Candidate {
        let s = |k: &str| v[k].as_str().unwrap_or_default().to_string();
        Candidate {
            id: v["id"].as_i64().unwrap_or(-1),
            track: s("track"),
            artist: s("artist"),
            album: s("album"),
            duration: v["duration"].as_f64().unwrap_or(0.),
            synced: v["synced"].as_bool().unwrap_or(false),
            snippet: v["snippet"].as_array().map(|a| a.iter().filter_map(|l| l.as_str().map(str::to_string)).collect()).unwrap_or_default(),
            url: s("url"),
        }
    }
}

/// MusixmatchOffer: what it would be asked, and what it said.
struct Offer {
    track: String,
    artist: String,
    left: i64,
    answered: bool,
    candidate: Option<Candidate>,
}

impl Offer {
    fn from(v: &Value) -> Option<Offer> {
        v.is_object().then(|| Offer {
            track: v["track"].as_str().unwrap_or_default().to_string(),
            artist: v["artist"].as_str().unwrap_or_default().to_string(),
            left: v["left"].as_i64().unwrap_or(0),
            answered: v["answered"].as_bool().unwrap_or(false),
            candidate: v["candidate"].is_object().then(|| Candidate::from(&v["candidate"])),
        })
    }
}

pub(super) struct Pick {
    track: String,
    input: gpui::Entity<crate::input::TextInput>,
    _sub: gpui::Subscription,
    results: Option<Vec<Candidate>>,
    searching: bool,
    /// The id being saved (0: going back to the automatic match).
    choosing: Option<i64>,
    error: Option<String>,
    offer: Option<Offer>,
    asking: bool,
}

fn clock(seconds: f64) -> String {
    format!("{}:{:02}", seconds as i64 / 60, seconds as i64 % 60)
}

impl Shell {
    fn pick_target(&self) -> Option<(String, String)> {
        let room = self.music_player.as_ref()?.room.clone()?;
        let track = self.players.get(&room)?["track"]["id"].as_str()?.to_string();
        Some((room, track))
    }

    fn pick_mut(&mut self) -> Option<&mut Pick> {
        self.music_player.as_mut()?.pick.as_mut()
    }

    pub(super) fn open_lyrics_pick(&mut self, cx: &mut Context<Self>) {
        let Some((_, track)) = self.pick_target() else { return };
        let input = cx.new(|cx| {
            crate::input::TextInput::new("Song and artist", cx).look(crate::input::Look { size: 15., line_height: 20., height: 20., color: Theme::ink().into(), placeholder: Theme::muted().into() })
        });
        let sub = cx.subscribe(&input, |this, input, event, cx| match event {
            crate::input::InputEvent::Submit => {
                let q = input.read(cx).text().trim().to_string();
                if !q.is_empty() {
                    this.pick_search(Some(q), cx);
                }
            }
            crate::input::InputEvent::Escape => this.close_lyrics_pick(cx),
            _ => cx.notify(),
        });
        if let Some(p) = self.music_player.as_mut() {
            p.pick = Some(Pick { track, input, _sub: sub, results: None, searching: false, choosing: None, error: None, offer: None, asking: false });
        }
        // Opening the picker is asking: look up songs with this name right away.
        self.pick_search(None, cx);
    }

    fn close_lyrics_pick(&mut self, cx: &mut Context<Self>) {
        if let Some(p) = self.music_player.as_mut() {
            p.pick = None;
        }
        cx.notify();
    }

    fn pick_search(&mut self, text: Option<String>, cx: &mut Context<Self>) {
        let Some((room, track)) = self.pick_target() else { return };
        let Some(pick) = self.pick_mut() else { return };
        pick.searching = true;
        pick.error = None;
        let mut params = url::form_urlencoded::Serializer::new(String::new());
        params.append_pair("voiceChannelId", &room);
        if let Some(q) = &text {
            params.append_pair("q", q);
        }
        let path = format!("/api/music/lyrics/pick?{}", params.finish());
        let client = self.client.clone();
        // Development: HOFFLE_DEV_PLAYER_PICK=1 answers with made-up uploads.
        let fake = std::env::var_os("HOFFLE_DEV_PLAYER_PICK").is_some();
        cx.spawn(async move |this, cx| {
            let result = if fake {
                Ok(json!({ "query": "M83 Midnight City", "candidates": [
                    { "id": 1, "track": "Midnight City", "artist": "M83", "album": "Hurry Up, We're Dreaming", "duration": 243, "synced": true, "snippet": ["Waiting in a car", "Waiting for a ride in the dark"], "url": "https://lrclib.net" },
                    { "id": 2, "track": "Midnight City (Live)", "artist": "M83", "duration": 301, "synced": false, "snippet": ["The city is my church", "It wraps me in the sparkling twilight"], "url": "https://lrclib.net" }
                ], "musixmatch": { "track": "Midnight City", "artist": "M83", "left": 280 } }))
            } else {
                cx.background_executor().spawn(async move { client.get_value(&path) }).await
            };
            this.update(cx, |this, cx| {
                let Some(pick) = this.pick_mut().filter(|p| p.track == track) else { return };
                pick.searching = false;
                match result {
                    Ok(v) => {
                        pick.results = Some(v["candidates"].as_array().map(|a| a.iter().map(Candidate::from).collect()).unwrap_or_default());
                        pick.offer = Offer::from(&v["musixmatch"]);
                        if text.is_none()
                            && let Some(q) = v["query"].as_str().filter(|q| !q.is_empty())
                        {
                            let input = pick.input.clone();
                            input.update(cx, |input, cx| input.set_text(q.to_string(), cx));
                        }
                    }
                    Err(e) => pick.error = Some(e.to_string()),
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
        cx.notify();
    }

    /// Use these (an lrclib id, -1 for Musixmatch's), or (None) go back to the automatic match.
    fn pick_choose(&mut self, id: Option<i64>, cx: &mut Context<Self>) {
        let Some((room, track)) = self.pick_target() else { return };
        let Some(pick) = self.pick_mut() else { return };
        let mut body = json!({ "voiceChannelId": room, "trackId": track });
        match (&pick.offer, id) {
            (Some(offer), Some(-1)) => body["musixmatch"] = json!({ "track": offer.track, "artist": offer.artist }),
            _ => body["lrclibId"] = json!(id),
        }
        pick.choosing = Some(id.unwrap_or(0));
        pick.error = None;
        let client = self.client.clone();
        cx.spawn(async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.settings_post("/api/music/lyrics/pick", body) }).await;
            this.update(cx, |this, cx| {
                match result {
                    Ok(v) => {
                        if let Some(p) = this.music_player.as_mut() {
                            p.pick = None;
                        }
                        if v["cleared"].as_bool().unwrap_or(false) {
                            this.music_note("Back to the automatic lyrics for this song.".into(), cx);
                            this.load_player_lyrics(false, cx);
                        } else {
                            this.apply_lyrics(format!("{room}:{track}"), &v);
                            this.music_note("Saved: these lyrics show for this song in this server from now on.".into(), cx);
                        }
                    }
                    Err(e) => {
                        if let Some(pick) = this.pick_mut() {
                            pick.choosing = None;
                            pick.error = Some(e.to_string());
                        }
                    }
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
        cx.notify();
    }

    fn pick_ask_musixmatch(&mut self, cx: &mut Context<Self>) {
        let Some((room, track)) = self.pick_target() else { return };
        let Some(pick) = self.pick_mut() else { return };
        let q = pick.input.read(cx).text().trim().to_string();
        let Some(pick) = self.pick_mut() else { return };
        pick.asking = true;
        pick.error = None;
        let body = json!({ "voiceChannelId": room, "trackId": track, "action": "ask-musixmatch", "q": q });
        let client = self.client.clone();
        cx.spawn(async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.settings_post("/api/music/lyrics/pick", body) }).await;
            this.update(cx, |this, cx| {
                let Some(pick) = this.pick_mut().filter(|p| p.track == track) else { return };
                pick.asking = false;
                match result {
                    Ok(v) => {
                        pick.offer = Offer::from(&v["musixmatch"]).map(|mut o| {
                            o.answered = true;
                            o
                        })
                    }
                    Err(e) => pick.error = Some(e.to_string()),
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
        cx.notify();
    }

    /// The open picker for `track`, if there is one.
    pub(super) fn render_lyrics_pick(&self, p: &MusicPlayer, track: &str, duration: f64, picked: bool, cx: &mut Context<Self>) -> Option<AnyElement> {
        let pick = p.pick.as_ref().filter(|k| k.track == track)?;
        let ink: Hsla = Theme::ink().into();
        let muted: Hsla = Theme::muted().into();
        let line: Hsla = Theme::line().into();
        let lavender: Hsla = Theme::lavender().into();
        let paper: Hsla = Theme::paper().into();
        let on_accent: Hsla = rgb(0x15121f).into();
        let empty = |icon: &'static str, title: &'static str, text: Option<&'static str>| {
            div()
                .mt(px(40.))
                .mb(px(20.))
                .flex()
                .flex_col()
                .items_center()
                .gap(px(8.))
                .text_color(muted)
                .child(ui::icon(icon, 28., lavender))
                .child(div().font_family(DISPLAY_FONT).text_size(px(18.)).font_weight(FontWeight::BOLD).text_color(ink).child(title))
                .children(text.map(|t| div().max_w(px(336.)).text_center().text_size(px(14.)).child(t)))
        };
        let note = |text: String| div().mt(px(14.)).mx(px(16.)).px(px(12.)).py(px(8.)).rounded(px(10.)).bg(Hsla::from(Theme::coral()).opacity(0.14)).text_size(px(13.)).line_height(px(18.2)).text_color(ink).child(text);

        let can = !pick.input.read(cx).text().trim().is_empty() && !pick.searching;
        let go = div()
            .id("mp-pick-go")
            .flex_none()
            .h(px(34.))
            .px(px(16.))
            .rounded_full()
            .bg(lavender)
            .flex()
            .items_center()
            .text_size(px(13.))
            .font_weight(FontWeight::SEMIBOLD)
            .text_color(on_accent)
            .when(!can, |d| d.opacity(0.42))
            .when(can, |d| {
                d.cursor_pointer().on_click(cx.listener(|this, _, _, cx| {
                    let q = this.pick_mut().map(|k| k.input.clone()).map(|i| i.read(cx).text().trim().to_string()).unwrap_or_default();
                    this.pick_search(Some(q), cx);
                }))
            })
            .child(if pick.searching { ui::icon("loader-2", 16., on_accent).into_any_element() } else { "Search".into_any_element() });

        let mut el = div()
            .id("mp-picker")
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .p(px(16.))
            .child(
                div().px(px(8.)).pt(px(4.)).pb(px(10.)).flex().items_center().justify_between()
                    .child(div().font_family(DISPLAY_FONT).text_size(px(18.)).font_weight(FontWeight::BOLD).text_color(ink).child("Pick the right lyrics"))
                    .child(div().id("mp-pick-close").flex_none().size(px(32.)).rounded_full().flex().items_center().justify_center().cursor_pointer().hover(move |s| s.bg(ink.opacity(0.1))).tooltip(ui::tooltip("Back to the lyrics".to_string())).child(ui::icon("x", 16., ink)).on_click(cx.listener(|this, _, _, cx| this.close_lyrics_pick(cx)))),
            )
            .child(
                div().mb(px(12.)).h(px(46.)).pl(px(16.)).pr(px(6.)).rounded_full().border_1().border_color(line).bg(paper.opacity(0.72)).flex().items_center().gap(px(10.))
                    .child(ui::icon("search", 18., muted))
                    .child(div().flex_1().min_w_0().child(pick.input.clone()))
                    .child(go),
            );
        if let Some(err) = &pick.error {
            el = el.child(div().px(px(8.)).my(px(13.)).text_size(px(13.)).text_color(Theme::coral()).child(err.clone()));
        }
        match &pick.results {
            None if pick.searching => el = el.child(empty("loader-2", "Looking for songs with this name\u{2026}", None)),
            Some(list) if list.is_empty() && !pick.searching => {
                el = el.child(empty("mic-vocal", "No lyrics with that name", Some("Try other words: the song's name and the artist usually work best.")));
            }
            Some(list) => {
                for (n, item) in list.iter().enumerate() {
                    el = el.child(div().mt(px(if n == 0 { 0. } else { 10. })).child(self.pick_card(pick, item, duration, false, cx)));
                }
            }
            None => {}
        }
        if let (Some(offer), Some(list), false) = (&pick.offer, &pick.results, pick.searching) {
            let asked = if offer.artist.is_empty() { format!("\u{201c}{}\u{201d}", offer.track) } else { format!("\u{201c}{}\u{201d} by {}", offer.track, offer.artist) };
            let section = match &offer.candidate {
                Some(c) => self.pick_card(pick, c, duration, true, cx),
                None if offer.answered => note(format!("Musixmatch doesn't have {asked} either.")).into_any_element(),
                None if offer.left > 0 => {
                    let ask = div()
                        .id("mp-ask-mxm")
                        .px(px(12.))
                        .py(px(6.))
                        .rounded_full()
                        .border_1()
                        .border_color(line)
                        .flex()
                        .items_center()
                        .gap(px(6.))
                        .text_size(px(12.))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(ink)
                        .child(ui::icon(if pick.asking { "loader-2" } else { "sparkles" }, 14., ink))
                        .child(format!("Ask Musixmatch for {asked}"));
                    let ask = if pick.asking { ask.opacity(0.42) } else { ask.cursor_pointer().on_click(cx.listener(|this, _, _, cx| this.pick_ask_musixmatch(cx))) };
                    div()
                        .px(px(14.))
                        .py(px(12.))
                        .rounded(px(14.))
                        .border_1()
                        .border_dashed()
                        .border_color(line)
                        .flex()
                        .flex_wrap()
                        .items_center()
                        .gap_x(px(12.))
                        .gap_y(px(8.))
                        .text_size(px(13.))
                        .text_color(muted)
                        .child(if list.is_empty() { "Not on lrclib?" } else { "None of these?" })
                        .child(ask)
                        .child(div().w_full().text_size(px(12.)).child("Type \u{201c}Artist - Song\u{201d} above to ask about something else."))
                        .into_any_element()
                }
                None => note("Musixmatch can't be asked right now: this month's lookups are used up.".into()).into_any_element(),
            };
            el = el.child(div().mt(px(12.)).child(section));
        }
        let mut foot = div().mt(px(14.)).flex().flex_col().items_start().gap(px(6.)).text_size(px(12.)).text_color(muted);
        if picked {
            foot = foot.child(super::mp_link("mp-pick-auto", "Go back to the automatic match".into()).on_click(cx.listener(|this, _, _, cx| {
                if this.pick_mut().is_some_and(|k| k.choosing.is_none()) {
                    this.pick_choose(None, cx);
                }
            })));
        }
        el = el.child(foot.child("Your pick is saved for this song in this server: /lyricsnow and the player show it from now on."));
        Some(el.into_any_element())
    }

    /// `.mp-candidate`: the upload, its first lines, and "Use these".
    fn pick_card(&self, pick: &Pick, item: &Candidate, duration: f64, musixmatch: bool, cx: &mut Context<Self>) -> AnyElement {
        let ink: Hsla = Theme::ink().into();
        let muted: Hsla = Theme::muted().into();
        let line: Hsla = Theme::line().into();
        let lavender: Hsla = Theme::lavender().into();
        let mint: Hsla = Theme::mint().into();
        let coral: Hsla = Theme::coral().into();
        let badge = |text: &'static str, fg: Hsla, bg: Hsla| div().flex_none().px(px(8.)).py(px(2.)).rounded_full().bg(bg).text_size(px(11.)).font_weight(FontWeight::BOLD).text_color(fg).child(text);
        let under = [
            item.artist.clone(),
            if musixmatch { String::new() } else { item.album.clone() },
            if item.duration > 0. { clock(item.duration) } else { String::new() },
        ]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" \u{b7} ");
        let mut head = div().flex().items_center().gap(px(8.)).child(
            div().flex_1().min_w_0()
                .child(div().truncate().text_size(px(14.)).font_weight(FontWeight::BOLD).text_color(ink).child(item.track.clone()))
                .child(div().truncate().text_size(px(12.)).text_color(muted).child(under)),
        );
        if musixmatch {
            head = head.child(badge("Musixmatch", coral, coral.opacity(0.18)));
        }
        head = head.child(if item.synced { badge("Synced", lavender, lavender.opacity(0.18)) } else { badge("Words only", muted, ink.opacity(0.1)) });
        if duration > 0. && item.duration > 0. && (item.duration - duration).abs() <= 5. {
            head = head.child(badge("Same length", mint, mint.opacity(0.18)));
        }
        let id = item.id;
        let url = item.url.clone();
        let name = SharedString::from(format!("mp-use-{id}"));
        let busy = pick.choosing == Some(id);
        let use_it = div()
            .id(name)
            .px(px(12.))
            .py(px(6.))
            .rounded_full()
            .bg(lavender)
            .flex()
            .items_center()
            .gap(px(5.))
            .text_size(px(12.))
            .font_weight(FontWeight::SEMIBOLD)
            .text_color(rgb(0x15121f))
            .when(busy, |d| d.child(ui::icon("loader-2", 14., rgb(0x15121f))))
            .child("Use these");
        let use_it = if pick.choosing.is_some() { use_it.opacity(0.42) } else { use_it.cursor_pointer().on_click(cx.listener(move |this, _, _, cx| this.pick_choose(Some(id), cx))) };
        div()
            .px(px(14.))
            .py(px(12.))
            .rounded(px(14.))
            .border_1()
            .border_color(line)
            .bg(ink.opacity(0.04))
            .flex()
            .flex_col()
            .gap(px(8.))
            .child(head)
            .child(div().pl(px(12.)).py(px(2.)).border_l_2().border_color(lavender.opacity(0.5)).flex().flex_col().gap(px(2.)).text_size(px(14.)).line_height(px(20.3)).italic().text_color(ink).children(item.snippet.iter().map(|l| div().truncate().child(l.clone()))))
            .child(
                div().flex().flex_wrap().items_center().gap(px(12.)).child(use_it).child(
                    div()
                        .id(SharedString::from(format!("mp-see-{id}")))
                        .text_size(px(12.))
                        .text_color(muted)
                        .underline()
                        .cursor_pointer()
                        .child(if musixmatch { "See them on Musixmatch" } else { "See them on LRCLIB" })
                        .on_click(move |_, _, cx| cx.open_url(&url)),
                ),
            )
            .into_any_element()
    }
}

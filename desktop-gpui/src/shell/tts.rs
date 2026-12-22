//! Reading /tts messages aloud (use-shell-realtime.ts → lib/tts/client.ts speakMessage): to whoever
//! has the channel open, unless the sender is blocked or muted for everyone, and unless hearing
//! /tts is off in Settings → Text-to-Speech. The voices are the web's own: its TTS client runs in
//! a hidden web view (resources/web/tts.html), Turkish through the server's Alania-2 and English
//! through the in-browser models, queued one after another there. Also the voice preview in
//! Settings, and an admin's /ttsstop.

use std::cell::Cell;
use std::rc::Rc;
use std::time::Duration;

use gpui::{Context, Window};
use serde_json::{Value, json};

use super::Shell;
use super::context_menu::{Confirm, ConfirmAction};
use crate::voice::VoiceCmd;
use crate::model::Message;
use crate::webview::WebOverlay;

#[derive(Default)]
pub(super) struct Speech {
    view: Option<WebOverlay>,
    /// The page's script has run (`window.__speak` exists).
    ready: Rc<Cell<bool>>,
    /// Calls waiting for the page.
    queue: Vec<String>,
    polling: bool,
    /// When what /say has already put in the call finishes playing.
    say_until: Option<std::time::Instant>,
    say_id: u64,
}

/// use-voice.ts: SAY_MAX_CHARS, SAY_MAX_SECONDS and SAY_MAX_BACKLOG_SECONDS.
const SAY_MAX_CHARS: usize = 200;
const SAY_MAX_SECONDS: f32 = 25.;
const SAY_MAX_BACKLOG: Duration = Duration::from_secs(30);

impl Shell {
    /// `__speak(text, lang, voice)` once the page can take it.
    pub(super) fn speak(&mut self, text: &str, lang: &str, voice: &Value, cx: &mut Context<Self>) {
        let call = format!("window.__speak({}, {}, {})", json!(text), json!(if lang == "tr" { "tr" } else { "en" }), voice);
        if self.speech.ready.get()
            && let Some(view) = &self.speech.view
        {
            view.eval(&call);
            return;
        }
        self.speech.queue.push(call);
        cx.notify();
    }

    /// /tts, /say, /ttsvoice and /ttsstop (lib/chat/speech-commands.ts).
    pub(super) fn speech_command(&mut self, name: &str, value: String, cx: &mut Context<Self>) {
        self.pending_command = None;
        let name: &'static str = match name {
            "tts" => "tts",
            "say" => "say",
            "ttsvoice" => return self.tts_voice_command(&value, cx),
            "ttsstop" => return self.tts_stop_command(cx),
            _ => return,
        };
        let lower = value.to_lowercase();
        if name == "tts" && (lower == "on" || lower == "off") {
            let on = lower == "on";
            super::settings::update_tts(|p| p.playback = on);
            self.set_notice(if on { "/tts messages will be read aloud here." } else { "/tts messages will no longer be read aloud here." }, cx);
            return;
        }
        if value.is_empty() {
            self.set_notice(if name == "tts" { "Type a message after /tts, e.g. /tts hello everyone" } else { "Type what to say after /say, e.g. /say on my way" }, cx);
            return;
        }
        if self.forced_mutes.contains(&self.me.id) {
            self.set_notice(format!("A moderator muted you, so /{name} is off too."), cx);
            return;
        }
        // A leading "tr" / "en" picks the language.
        let forced = value.split_once(char::is_whitespace).and_then(|(first, rest)| match first.to_lowercase().as_str() {
            "tr" => Some(("tr", rest.trim().to_string())),
            "en" => Some(("en", rest.trim().to_string())),
            _ => None,
        });
        if name == "say" {
            if self.call.is_none() {
                self.set_notice("Join a voice channel first, then /say speaks for you there.", cx);
                return;
            }
            let words = forced.as_ref().map_or(value.as_str(), |(_, text)| text.as_str()).chars().count();
            if words > SAY_MAX_CHARS {
                self.set_notice(format!("/say is limited to {SAY_MAX_CHARS} characters (that was {words})."), cx);
                return;
            }
            if self.say_backlog() > SAY_MAX_BACKLOG {
                self.set_notice("Too much /say is already queued; wait for some of it to play.", cx);
                return;
            }
        }
        let channel = self.channel_id.clone();
        let choice = forced.or_else(|| if name == "say" { detect_language(&value).map(|lang| (lang, value.clone())) } else { None });
        match choice {
            Some((lang, text)) => self.speech_send(name, lang, text, channel, cx),
            None => {
                let short: String = value.chars().take(80).collect();
                let more = if value.chars().count() > 80 { "…" } else { "" };
                self.confirm = Some(Confirm {
                    title: "Which language?".into(),
                    text: format!("Read “{short}{more}” in Turkish or English?"),
                    ok: "Türkçe".into(),
                    cancel: "English".into(),
                    action: ConfirmAction::TtsLanguage(name, value, channel),
                });
                cx.notify();
            }
        }
    }

    /// The language is known: /tts posts the message, /say speaks it into the call.
    pub(super) fn speech_send(&mut self, name: &str, lang: &'static str, text: String, channel: Option<String>, cx: &mut Context<Self>) {
        if name == "tts" {
            let Some(channel) = channel else { return };
            let client = self.client.clone();
            let body = json!({ "channelId": channel, "content": text, "payload": { "tts": { "lang": lang, "voice": super::settings::tts_voice() } } });
            cx.spawn(async move |this, cx| {
                let result = cx.background_executor().spawn(async move { client.post_message(body) }).await;
                if let Err(e) = result {
                    this.update(cx, |this, cx| this.set_notice(e.to_string(), cx)).ok();
                }
            })
            .detach();
            return;
        }
        if speakable(&text).is_empty() {
            return;
        }
        self.speech.say_id += 1;
        let id = self.speech.say_id;
        self.speech.queue.push(format!("window.__say({id}, {}, {}, {})", json!(text), json!(lang), super::settings::tts_voice()));
        cx.notify();
        let got: Rc<std::cell::RefCell<String>> = Default::default();
        cx.spawn(async move |this, cx| {
            // The first English /say downloads the model, so this may take a while.
            for _ in 0..600 {
                cx.background_executor().timer(Duration::from_millis(200)).await;
                let answer = got.borrow().clone();
                if !answer.is_empty() {
                    this.update(cx, |this, cx| this.say_ready(&answer, cx)).ok();
                    return;
                }
                let got = got.clone();
                let alive = this
                    .update(cx, |this, _| {
                        if let Some(view) = &this.speech.view {
                            view.eval_with(&format!("(window.__said && window.__said[{id}]) || ''"), move |v| *got.borrow_mut() = v);
                        }
                    })
                    .is_ok();
                if !alive {
                    return;
                }
            }
            this.update(cx, |this, cx| this.set_notice("Text-to-speech failed.", cx)).ok();
        })
        .detach();
    }

    fn say_backlog(&self) -> Duration {
        self.speech.say_until.map(|t| t.saturating_duration_since(std::time::Instant::now())).unwrap_or_default()
    }

    /// The page's answer to `__say`: `{rate, pcm}` (base64 16-bit mono) or `{error}`.
    fn say_ready(&mut self, answer: &str, cx: &mut Context<Self>) {
        use base64::Engine;
        let answer: Value = serde_json::from_str(answer).unwrap_or(Value::Null);
        if let Some(error) = answer["error"].as_str() {
            self.set_notice(format!("Text-to-speech failed: {error}"), cx);
            return;
        }
        let bytes = base64::engine::general_purpose::STANDARD.decode(answer["pcm"].as_str().unwrap_or("")).unwrap_or_default();
        let rate = answer["rate"].as_u64().unwrap_or(0) as u32;
        if bytes.len() < 2 || rate == 0 {
            self.set_notice("Text-to-speech failed.", cx);
            return;
        }
        let samples: Vec<i16> = bytes.chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]])).collect();
        let seconds = samples.len() as f32 / rate as f32;
        if self.call.is_none() {
            self.set_notice("Join a voice channel first, then /say speaks for you there.", cx);
        } else if self.forced_mutes.contains(&self.me.id) {
            self.set_notice("A moderator muted you, so /say is off too.", cx);
        } else if seconds > SAY_MAX_SECONDS {
            self.set_notice(format!("/say is limited to {SAY_MAX_CHARS} characters."), cx);
        } else if self.say_backlog() > SAY_MAX_BACKLOG {
            self.set_notice("Too much /say is already queued; wait for some of it to play.", cx);
        } else {
            let wait = self.say_backlog();
            self.speech.say_until = Some(std::time::Instant::now() + wait + Duration::from_secs_f32(seconds));
            crate::trace(format!("say: {seconds:.2} s at {rate} Hz"));
            let out = resample(&samples, rate, crate::voice::SAY_RATE);
            // You hear yourself at 0.6, as the web's monitor; never in a muted test run.
            if std::env::var_os("HOFFLE_DEV_MUTED").is_none() {
                let monitor = wav(&out, crate::voice::SAY_RATE, 0.6);
                cx.spawn(async move |_, cx| {
                    cx.background_executor().timer(wait).await;
                    crate::sounds::play_clip(monitor, "wav");
                })
                .detach();
            }
            self.voice.send(VoiceCmd::Say(out));
        }
    }

    fn tts_voice_command(&mut self, value: &str, cx: &mut Context<Self>) {
        let describe = |p: &super::settings::TtsPrefs| {
            format!("{} English voice, tempo {}, pitch {}{}", if p.speaker == "male" { "male" } else { "female" }, p.tempo, p.pitch, if p.effect == "robot" { ", robot" } else { "" })
        };
        let words: Vec<String> = value.to_lowercase().split_whitespace().map(str::to_string).collect();
        if words == ["reset"] {
            super::settings::update_tts(|p| {
                let d = super::settings::TtsPrefs::default();
                (p.speaker, p.turkish, p.tempo, p.pitch, p.effect) = (d.speaker, d.turkish, d.tempo, d.pitch, d.effect);
            });
            self.set_notice("Your /tts and /say voice is back to normal.", cx);
            return;
        }
        let number = |key: &str| words.windows(2).find(|w| w[0] == key).and_then(|w| w[1].parse::<f32>().ok());
        let (tempo, pitch) = (number("tempo"), number("pitch"));
        let effect = words.iter().find_map(|w| match w.as_str() {
            "robot" => Some("robot"),
            "none" | "normal" => Some("none"),
            _ => None,
        });
        let speaker = words.iter().find_map(|w| match w.as_str() {
            "male" => Some("male"),
            "female" => Some("default"),
            _ => None,
        });
        if tempo.is_none() && pitch.is_none() && effect.is_none() && speaker.is_none() {
            let current = describe(&super::settings::load_tts());
            self.set_notice(format!("Your voice: {current}. Change it with /ttsvoice tempo 0.6-1.3 pitch 0.75-1.15 (lower = slower / deeper), /ttsvoice robot, /ttsvoice male|female, or /ttsvoice reset."), cx);
            return;
        }
        let next = super::settings::update_tts(|p| {
            if let Some(v) = tempo {
                p.tempo = v.clamp(0.6, 1.3);
            }
            if let Some(v) = pitch {
                p.pitch = v.clamp(0.75, 1.15);
            }
            if let Some(v) = effect {
                p.effect = v.into();
            }
            if let Some(v) = speaker {
                p.speaker = v.into();
            }
        });
        self.set_notice(format!("Your /tts and /say voice: {}.", describe(&next)), cx);
    }

    /// /ttsstop: an admin cuts off /tts here and /say in their voice room.
    fn tts_stop_command(&mut self, cx: &mut Context<Self>) {
        let ids: Vec<String> = [self.channel_id.clone(), self.call.as_ref().map(|c| c.channel_id.clone())].into_iter().flatten().collect();
        let client = self.client.clone();
        cx.spawn(async move |this, cx| {
            let result = cx.background_executor().spawn(async move { client.settings_post("/api/tts/stop", json!({ "channelIds": ids })) }).await;
            if let Err(e) = result {
                this.update(cx, |this, cx| this.set_notice(e.to_string(), cx)).ok();
            }
        })
        .detach();
    }

    /// An incoming message: read it aloud when it is a /tts here.
    pub(super) fn maybe_speak(&mut self, message: &Message, cx: &mut Context<Self>) {
        let Some(tts) = message.payload.as_ref().and_then(|p| p.get("tts")).filter(|v| !v.is_null() && v.as_bool() != Some(false)) else { return };
        if message.channel_id.is_none() || message.channel_id != self.channel_id {
            return;
        }
        if let Some(user) = &message.user_id
            && (self.friends.blocked.iter().any(|b| &b.id == user) || self.forced_mutes.contains(user))
        {
            return;
        }
        if !super::settings::tts_playback_enabled() {
            return;
        }
        let lang = tts.get("lang").and_then(Value::as_str).unwrap_or("en").to_string();
        // The sender's voice; the page clamps it (a payload is just data).
        let voice = tts.get("voice").cloned().unwrap_or(Value::Null);
        let text = message.text.clone();
        self.speak(&text, &lang, &voice, cx);
    }

    /// An admin's /ttsstop for the channel open here or the call you are in.
    pub(super) fn on_tts_stop(&mut self, value: &Value, cx: &mut Context<Self>) {
        let channel = value.get("channelId").and_then(Value::as_str).unwrap_or("");
        let here = self.channel_id.as_deref() == Some(channel);
        let in_call = self.call.as_ref().is_some_and(|c| c.channel_id == channel);
        if !here && !in_call {
            return;
        }
        self.speech.queue.clear();
        if in_call {
            self.speech.say_until = None;
            self.voice.send(VoiceCmd::SayStop);
        }
        if let Some(view) = &self.speech.view {
            view.eval("window.__stopTts && window.__stopTts()");
        }
        let by = value.get("by").and_then(Value::as_str).unwrap_or("Someone").to_string();
        self.set_notice(format!("{by} stopped text-to-speech."), cx);
    }

    /// Each frame: the page is made when something is waiting for it, then fed once it is ready.
    pub(super) fn speech_tick(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.speech.queue.is_empty() {
            return;
        }
        if self.speech.view.is_none() {
            let base = self.client.base().to_string();
            let session = self.client.token().map(|t| (crate::api::SESSION_COOKIE.to_string(), t));
            self.speech.view = crate::webview::speech_view(window, &base, session);
            if self.speech.view.is_none() {
                self.speech.queue.clear();
                return;
            }
        }
        if self.speech.polling {
            return;
        }
        self.speech.polling = true;
        cx.spawn(async move |this, cx| {
            for _ in 0..80 {
                let done = this
                    .update(cx, |this, _| {
                        if this.speech.ready.get() {
                            if let Some(view) = &this.speech.view {
                                for call in this.speech.queue.drain(..) {
                                    view.eval(&call);
                                }
                            }
                            return true;
                        }
                        let ready = this.speech.ready.clone();
                        if let Some(view) = &this.speech.view {
                            view.eval_with("typeof window.__speak", move |kind| {
                                if kind == "function" {
                                    ready.set(true);
                                }
                            });
                        }
                        false
                    })
                    .unwrap_or(true);
                if done {
                    break;
                }
                cx.background_executor().timer(Duration::from_millis(250)).await;
            }
            this.update(cx, |this, _| this.speech.polling = false).ok();
        })
        .detach();
    }

    /// HOFFLE_DEV_TTS_LOG: prints what the speech page did (started, ended, errors) every 2 s.
    pub(super) fn dev_tts_log(&mut self, cx: &mut Context<Self>) {
        static STARTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        if std::env::var_os("HOFFLE_DEV_TTS_LOG").is_none() || STARTED.swap(true, std::sync::atomic::Ordering::Relaxed) {
            return;
        }
        cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor().timer(Duration::from_secs(2)).await;
                let alive = this
                    .update(cx, |this, _| {
                        if let Some(view) = &this.speech.view {
                            view.eval_with("JSON.stringify([window.__ttsLog || null, Object.keys(window.__said || {}), document.visibilityState])", |log| eprintln!("tts log: {log}"));
                        }
                    })
                    .is_ok();
                if !alive {
                    break;
                }
            }
        })
        .detach();
    }

    /// "Speak message": a /tts keeps its sender's language and voice; anything else is guessed and
    /// read in this computer's voice.
    pub(super) fn speak_message(&mut self, message: &Message, cx: &mut Context<Self>) {
        if speakable(&message.text).is_empty() {
            self.set_notice("There is nothing in that message to read aloud.", cx);
            return;
        }
        let tts = message.payload.as_ref().and_then(|p| p.get("tts")).filter(|v| !v.is_null() && v.as_bool() != Some(false)).cloned();
        let (lang, voice) = match tts {
            Some(tts) => (tts.get("lang").and_then(Value::as_str).unwrap_or("en").to_string(), tts.get("voice").cloned().unwrap_or(Value::Null)),
            None => (detect_language(&message.text).unwrap_or("en").to_string(), super::settings::tts_voice()),
        };
        let text = message.text.clone();
        self.speak(&text, &lang, &voice, cx);
    }
}

/// Linear interpolation: speech from the page's 22-24 kHz to the track's rate.
fn resample(samples: &[i16], from: u32, to: u32) -> Vec<i16> {
    let n = (samples.len() as u64 * to as u64 / from as u64) as usize;
    (0..n)
        .map(|i| {
            let at = i as f64 * from as f64 / to as f64;
            let (j, part) = (at as usize, at.fract());
            let a = samples[j.min(samples.len() - 1)] as f64;
            let b = samples[(j + 1).min(samples.len() - 1)] as f64;
            (a + (b - a) * part) as i16
        })
        .collect()
}

/// A mono 16-bit WAV at `volume`.
fn wav(samples: &[i16], rate: u32, volume: f32) -> Vec<u8> {
    let data = samples.len() as u32 * 2;
    let mut out = Vec::with_capacity(44 + data as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&rate.to_le_bytes());
    out.extend_from_slice(&(rate * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data.to_le_bytes());
    for s in samples {
        out.extend_from_slice(&((*s as f32 * volume) as i16).to_le_bytes());
    }
    out
}

/// speakableText(): no links, emoji codes, code blocks, style tags or markup (here only to tell
/// whether anything is left; the page cleans the text itself).
fn speakable(text: &str) -> String {
    let mut out = String::new();
    for word in text.split_whitespace() {
        if word.starts_with("http://") || word.starts_with("https://") {
            continue;
        }
        if word.len() > 2 && word.starts_with(':') && word.ends_with(':') {
            continue;
        }
        out.push_str(word);
        out.push(' ');
    }
    out.chars().filter(|c| !matches!(c, '*' | '_' | '~' | '`' | '|' | '>' | '#')).collect::<String>().trim().to_string()
}

/// detectLanguage(): Turkish letters settle it, else the commoner short words; a tie is None.
fn detect_language(text: &str) -> Option<&'static str> {
    const TURKISH: [&str; 61] = [
        "ve", "bir", "bu", "da", "de", "ne", "mi", "mı", "mu", "mü", "ben", "sen", "o", "biz", "siz", "onlar", "için", "ile", "gibi", "ama", "çok", "var", "yok", "evet", "hayır", "tamam",
        "merhaba", "selam", "nasıl", "neden", "niye", "nerede", "kim", "şimdi", "sonra", "önce", "daha", "en", "her", "hiç", "abi", "kanka", "lan", "ya", "yani", "işte", "bence", "olur", "oldu",
        "değil", "geliyorum", "gel", "hadi", "haydi", "iyi", "kötü", "güzel", "zar", "at", "bak", "bi",
    ];
    const TURKISH_MORE: [&str; 3] = ["şu", "naber", "nasılsın"];
    const ENGLISH: [&str; 56] = [
        "the", "and", "a", "an", "is", "are", "was", "were", "i", "you", "he", "she", "it", "we", "they", "to", "of", "in", "on", "for", "with", "this", "that", "what", "why", "how", "where",
        "who", "yes", "no", "not", "do", "does", "did", "have", "has", "can", "will", "just", "my", "your", "hello", "hi", "hey", "ok", "okay", "lol", "please", "thanks", "roll", "attack", "go",
        "be", "", "", "",
    ];
    if text.chars().any(|c| "çğıöşüÇĞİÖŞÜ".contains(c)) {
        return Some("tr");
    }
    let (mut tr, mut en) = (0, 0);
    // toLocaleLowerCase("tr"): I → ı, İ → i.
    let lower: String = text.chars().map(|c| match c {
        'I' => 'ı',
        'İ' => 'i',
        c => c.to_lowercase().next().unwrap_or(c),
    }).collect();
    for word in lower.split(|c: char| !c.is_alphabetic()).filter(|w| !w.is_empty()) {
        if TURKISH.contains(&word) || TURKISH_MORE.contains(&word) {
            tr += 1;
        }
        if ENGLISH.contains(&word) {
            en += 1;
        }
    }
    match tr.cmp(&en) {
        std::cmp::Ordering::Equal => None,
        std::cmp::Ordering::Greater => Some("tr"),
        std::cmp::Ordering::Less => Some("en"),
    }
}

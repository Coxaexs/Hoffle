//! Settings → Voice & Video: record a sample (voice-input.tsx MicRecordTest, mic-recording.ts), the
//! character voice (character-voice.tsx) and the relay check (use-voice.ts checkRelay).

use crate::theme::{skin_rgb as rgb, skin_rgba as rgba};
use std::process::Child;
use std::time::{Duration, Instant};

use gpui::{div, prelude::*, px, AnyElement, Context, FontWeight, Hsla};
use livekit::webrtc::data_channel::DataChannelInit;
use livekit::webrtc::peer_connection::{IceGatheringState, OfferOptions};
use livekit::webrtc::peer_connection_factory::{ContinualGatheringPolicy, IceServer, IceTransportsType, PeerConnectionFactory, RtcConfiguration};
use serde_json::Value;

use super::settings::{load_mic, save_mic, MicPrefs};
use super::Shell;
use crate::i18n::{t, tv};
use crate::mic_test::MicTest;
use crate::theme::Theme;
use crate::ui;

/// TEST_SECONDS (mic-recording.ts) and MEASURE_SECONDS (character-voice.tsx).
const SECONDS: f32 = 10.;
const RACES: [&str; 11] = ["human", "dwarf", "elf", "halfling", "gnome", "half-orc", "tiefling", "dragonborn", "goliath", "elder", "ghost"];

/// A finished recording: what others hear and what the microphone heard.
struct Recording {
    heard: Vec<i16>,
    raw: Vec<i16>,
    rate: u32,
    settings: String,
}

#[derive(Default)]
pub(super) struct VoiceLab {
    /// The microphone while a sample is being recorded.
    recorder: Option<MicTest>,
    elapsed: f32,
    sample: Option<std::sync::Arc<Recording>>,
    player: Option<Child>,
    playing_since: Option<Instant>,
    error: String,
    /// The microphone while the voice is being measured, and how far along it is.
    measurer: Option<MicTest>,
    measured_share: Option<f32>,
    measure_error: String,
    /// The relay check's line and whether one is running.
    relay: String,
    checking: bool,
    checked_for: Option<String>,
    epoch: u64,
}

fn wav(samples: &[i16], rate: u32) -> Vec<u8> {
    let bytes = samples.len() as u32 * 2;
    let mut out = Vec::with_capacity(44 + bytes as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + bytes).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&rate.to_le_bytes());
    out.extend_from_slice(&(rate * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&bytes.to_le_bytes());
    for s in samples {
        out.extend_from_slice(&s.to_le_bytes());
    }
    out
}

fn clock(seconds: f32) -> String {
    format!("{}:{:02}", seconds as u32 / 60, seconds as u32 % 60)
}

impl Shell {
    /// Development: HOFFLE_DEV_VOICE_LAB=record|measure starts that once the voice settings are open.
    pub(super) fn voice_lab_dev(&mut self, what: &str, cx: &mut Context<Self>) {
        match what {
            "record" => self.record_sample_toggle(cx),
            "measure" => self.measure_start(cx),
            _ => {}
        }
    }

    /// The settings page closed: nothing keeps listening or playing.
    pub(super) fn voice_lab_stop(&mut self) {
        let lab = &mut self.extras.lab;
        lab.epoch += 1;
        lab.recorder = None;
        lab.measurer = None;
        lab.measured_share = None;
        stop_player(lab);
    }

    /// The saved mic settings changed by this panel: kept, and handed to the chain.
    fn lab_change_mic(&mut self, change: impl FnOnce(&mut MicPrefs), cx: &mut Context<Self>) {
        if self.settings.is_some() {
            self.change_mic(change, cx);
        } else {
            let mut m = load_mic();
            change(&mut m);
            save_mic(&m);
            self.apply_mic();
            cx.notify();
        }
    }

    // ------------------------------------------------------------------ record a sample

    pub(super) fn record_sample_toggle(&mut self, cx: &mut Context<Self>) {
        if self.extras.lab.recorder.is_some() {
            return self.finish_sample(cx);
        }
        let lab = &mut self.extras.lab;
        stop_player(lab);
        lab.sample = None;
        lab.error.clear();
        lab.elapsed = 0.;
        let (input, _) = self.chosen_audio_devices();
        match MicTest::listen(input) {
            Ok(mic) => {
                mic.start_recording();
                self.extras.lab.recorder = Some(mic);
                self.extras.lab.epoch += 1;
                let epoch = self.extras.lab.epoch;
                let started = Instant::now();
                cx.spawn(async move |this, cx| loop {
                    cx.background_executor().timer(Duration::from_millis(100)).await;
                    let go = this.update(cx, |this, cx| {
                        if this.extras.lab.epoch != epoch || this.extras.lab.recorder.is_none() {
                            return false;
                        }
                        this.extras.lab.elapsed = started.elapsed().as_secs_f32().min(SECONDS);
                        cx.notify();
                        if this.extras.lab.elapsed >= SECONDS {
                            this.finish_sample(cx);
                            return false;
                        }
                        true
                    });
                    if !go.unwrap_or(false) {
                        break;
                    }
                })
                .detach();
            }
            Err(e) => self.extras.lab.error = e,
        }
        cx.notify();
    }

    fn finish_sample(&mut self, cx: &mut Context<Self>) {
        let Some(mic) = self.extras.lab.recorder.take() else { return };
        let (mut samples, rate) = mic.finish_recording();
        drop(mic);
        test_tone(&mut samples, rate);
        if samples.is_empty() {
            self.extras.lab.error = t("settings.voice.recordError").to_string();
            return cx.notify();
        }
        let prefs = load_mic();
        let settings = super::settings::chain_settings(&prefs);
        let json = serde_json::to_string_pretty(&serde_json::json!({ "settings": prefs, "userAgent": "Hoffle native (macOS)" })).unwrap_or_default();
        let epoch = self.extras.lab.epoch;
        cx.spawn(async move |this, cx| {
            let sample = cx
                .background_executor()
                .spawn(async move {
                    let heard = crate::mic_chain::process_offline(settings, &samples, rate);
                    let raw = samples.iter().map(|&x| (x.clamp(-1., 1.) * 32767.) as i16).collect();
                    Recording { heard, raw, rate, settings: json }
                })
                .await;
            this.update(cx, |this, cx| {
                if this.extras.lab.epoch != epoch {
                    return;
                }
                this.extras.lab.sample = Some(std::sync::Arc::new(sample));
                this.play_sample(cx);
            })
            .ok();
        })
        .detach();
        cx.notify();
    }

    /// The player's play / pause (the web's `<audio controls autoPlay>`).
    fn play_sample(&mut self, cx: &mut Context<Self>) {
        let lab = &mut self.extras.lab;
        if lab.player.is_some() {
            stop_player(lab);
            return cx.notify();
        }
        let Some(sample) = lab.sample.clone() else { return };
        let path = std::env::temp_dir().join("hoffle-mic-sample.wav");
        if std::fs::write(&path, wav(&sample.heard, sample.rate)).is_err() {
            return;
        }
        // Test runs (HOFFLE_DEV_MUTED) play silently.
        let volume = if std::env::var_os("HOFFLE_DEV_MUTED").is_some() { "0" } else { "1" };
        lab.player = std::process::Command::new("/usr/bin/afplay").args(["-v", volume]).arg(&path).spawn().ok();
        lab.playing_since = lab.player.is_some().then(Instant::now);
        let pid = lab.player.as_ref().map(Child::id);
        cx.spawn(async move |this, cx| loop {
            cx.background_executor().timer(Duration::from_millis(200)).await;
            let go = this.update(cx, |this, cx| {
                let lab = &mut this.extras.lab;
                if lab.player.as_ref().map(Child::id) != pid {
                    return false;
                }
                cx.notify();
                if lab.player.as_mut().is_some_and(|p| !matches!(p.try_wait(), Ok(None))) {
                    stop_player(lab);
                    return false;
                }
                true
            });
            if !go.unwrap_or(false) {
                break;
            }
        })
        .detach();
        cx.notify();
    }

    /// Writes what was heard, the raw microphone and the settings to Downloads.
    fn save_sample(&mut self, cx: &mut Context<Self>) {
        let Some(sample) = self.extras.lab.sample.clone() else { return };
        let Some(dir) = dirs::download_dir() else { return };
        let stamp = chrono::Utc::now().format("%Y-%m-%d-%H-%M-%S");
        let ok = std::fs::write(dir.join(format!("hoffle-mic-test-{stamp}-heard.wav")), wav(&sample.heard, sample.rate)).is_ok()
            && std::fs::write(dir.join(format!("hoffle-mic-test-{stamp}-raw.wav")), wav(&sample.raw, sample.rate)).is_ok()
            && std::fs::write(dir.join(format!("hoffle-mic-test-{stamp}-settings.json")), &sample.settings).is_ok();
        if !ok {
            self.extras.lab.error = t("settings.voice.recordError").to_string();
        }
        cx.notify();
    }

    pub(super) fn render_record_test(&self, cx: &mut Context<Self>) -> AnyElement {
        let lab = &self.extras.lab;
        let recording = lab.recorder.is_some();
        let label = if recording {
            tv("settings.voice.stopRecord", &[("seconds", &(SECONDS - lab.elapsed).ceil().to_string())])
        } else if lab.sample.is_some() {
            t("settings.voice.recordAgain").to_string()
        } else {
            t("settings.voice.recordSample").to_string()
        };
        let hint = if recording { t("settings.voice.recordingHint").to_string() } else { tv("settings.voice.recordIdleHint", &[("seconds", "10")]) };
        let button = |id: &'static str, bg: Hsla| {
            div().id(id).flex_none().h(px(38.3)).px(px(18.)).rounded(px(4.)).bg(bg).flex().items_center().gap(px(6.)).text_size(px(13.5)).line_height(px(18.)).font_weight(FontWeight::SEMIBOLD).text_color(rgb(0xffffff)).cursor_pointer()
        };
        let mut out = div().flex().flex_col().gap(px(8.)).child(
            div()
                .flex()
                .items_center()
                .gap(px(10.))
                .child(button("mv-record", rgb(if recording { 0xda373c } else { 0x4e5058 }).into()).child(label).on_click(cx.listener(|this, _, _, cx| this.record_sample_toggle(cx))))
                .child(Self::hint(hint).flex_1().min_w_0()),
        );
        if recording {
            out = out.child(div().h(px(4.)).rounded_full().bg(rgba(0xffffff1a)).overflow_hidden().child(div().h_full().w(gpui::relative(lab.elapsed / SECONDS)).bg(rgb(0xe14d4d))));
        }
        if let Some(sample) = lab.sample.as_ref() {
            let length = sample.heard.len() as f32 / sample.rate.max(1) as f32;
            let at = lab.playing_since.map(|s| s.elapsed().as_secs_f32().min(length)).unwrap_or(0.);
            let playing = lab.player.is_some();
            out = out.child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(10.))
                    .child(
                        div()
                            .flex_1()
                            .h(px(36.))
                            .px(px(12.))
                            .rounded_full()
                            .bg(rgb(0x2b2d31))
                            .flex()
                            .items_center()
                            .gap(px(10.))
                            .child(div().id("mv-play").cursor_pointer().child(ui::icon(if playing { "pause" } else { "play" }, 14., Theme::ink())).on_click(cx.listener(|this, _, _, cx| this.play_sample(cx))))
                            .child(div().text_size(px(12.)).text_color(Theme::ink()).child(format!("{} / {}", clock(at), clock(length))))
                            .child(div().flex_1().h(px(4.)).rounded_full().bg(rgba(0xffffff26)).child(div().h_full().rounded_full().w(gpui::relative(if length > 0. { at / length } else { 0. })).bg(Theme::ink()))),
                    )
                    .child(
                        button("mv-save", rgb(0x4e5058).into())
                            .child(ui::icon("download", 14., Hsla::from(rgb(0xffffff))))
                            .child(t("settings.voice.saveSample"))
                            .tooltip(ui::tooltip(t("settings.voice.saveSampleTitle")))
                            .on_click(cx.listener(|this, _, _, cx| this.save_sample(cx))),
                    ),
            );
        }
        if !lab.error.is_empty() {
            out = out.child(div().text_size(px(12.8)).text_color(rgb(0xe14d4d)).child(lab.error.clone()));
        }
        out.into_any_element()
    }

    // ------------------------------------------------------------------ character voice

    fn measure_start(&mut self, cx: &mut Context<Self>) {
        if self.extras.lab.measurer.is_some() {
            return;
        }
        self.extras.lab.measure_error.clear();
        let (input, _) = self.chosen_audio_devices();
        let mic = match MicTest::listen(input) {
            Ok(mic) => mic,
            Err(e) => {
                crate::trace(format!("measure voice: {e}"));
                self.extras.lab.measure_error = t("settings.voice.character.noMic").to_string();
                return cx.notify();
            }
        };
        mic.start_recording();
        self.extras.lab.measurer = Some(mic);
        self.extras.lab.measured_share = Some(0.);
        self.extras.lab.epoch += 1;
        let epoch = self.extras.lab.epoch;
        let started = Instant::now();
        cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor().timer(Duration::from_millis(100)).await;
                let share = started.elapsed().as_secs_f32() / SECONDS;
                let go = this.update(cx, |this, cx| {
                    if this.extras.lab.epoch != epoch {
                        return false;
                    }
                    this.extras.lab.measured_share = Some(share.min(1.));
                    cx.notify();
                    true
                });
                if !go.unwrap_or(false) {
                    return;
                }
                if share >= 1. {
                    break;
                }
            }
            let Ok(Some((samples, rate))) = this.update(cx, |this, _| this.extras.lab.measurer.take().map(|m| {
                let (mut samples, rate) = m.finish_recording();
                test_tone(&mut samples, rate);
                crate::trace(format!("measure voice: {} samples at {rate} Hz", samples.len()));
                (samples, rate)
            })) else { return };
            let (pitch, bright, voiced) = cx.background_executor().spawn(async move { crate::mic_chain::measure_voice(&samples, rate) }).await;
            this.update(cx, |this, cx| {
                crate::trace(format!("measure voice: pitch {pitch} Hz, brightness {bright} Hz, voiced {voiced:.2}"));
                this.extras.lab.measured_share = None;
                if pitch == 0 {
                    this.extras.lab.measure_error = t("settings.voice.character.noVoice").to_string();
                    cx.notify();
                } else {
                    this.lab_change_mic(
                        |m| {
                            m.character_pitch_hz = pitch;
                            m.character_bright_hz = bright;
                            m.character_set = true;
                        },
                        cx,
                    );
                }
            })
            .ok();
        })
        .detach();
        cx.notify();
    }

    /// `.character-voice`, shown when the effect is the character voice.
    pub(super) fn render_character_voice(&self, mic: &MicPrefs, cx: &mut Context<Self>) -> AnyElement {
        let lab = &self.extras.lab;
        let measured = (mic.character_pitch_hz > 0).then_some((mic.character_pitch_hz as f32, mic.character_bright_hz as f32));
        let options = RACES.iter().map(|r| (r.to_string(), t(&format!("settings.voice.character.races.{r}")).to_string())).collect();
        let button_label = match lab.measured_share {
            // The catalog has "%{percent}": the sign stays in front of the number.
            Some(share) => tv("settings.voice.character.listening", &[("percent", &((share * 100.).round() as u32).to_string())]),
            None if measured.is_some() => t("settings.voice.character.measureAgain").to_string(),
            None => t("settings.voice.character.measure").to_string(),
        };
        let small_hint = if lab.measured_share.is_some() { t("settings.voice.character.speak") } else { t("settings.voice.character.private") };
        let mut out = div()
            .flex()
            .flex_col()
            .gap(px(8.))
            .mt(px(4.))
            .mb(px(10.))
            .px(px(12.))
            .py(px(10.))
            .rounded(px(10.))
            .bg(Hsla::from(Theme::ink()).opacity(0.05))
            .child(
                Self::switch_box("mv-race")
                    .items_center()
                    .justify_between()
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap(px(2.))
                            .child(div().text_size(px(16.)).line_height(px(24.)).font_weight(FontWeight::BOLD).text_color(Theme::ink()).child(t("settings.voice.character.race")))
                            .child(div().text_size(px(12.8)).line_height(px(19.2)).text_color(Theme::muted()).child(t("settings.voice.character.raceHint"))),
                    )
                    .child(self.select_box(
                        "race",
                        mic.character_race.clone(),
                        options,
                        130.,
                        std::rc::Rc::new(|this, v, cx| {
                            this.change_mic(
                                |m| {
                                    m.character_race = v.clone();
                                    m.character_set = true;
                                },
                                cx,
                            )
                        }),
                        cx,
                    )),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(10.))
                    .child(
                        div()
                            .id("mv-measure")
                            .flex_none()
                            .flex()
                            .items_center()
                            .gap(px(6.))
                            .py(px(4.))
                            .text_size(px(16.))
                            .text_color(Theme::ink())
                            .cursor_pointer()
                            .when(lab.measured_share.is_some(), |d| d.opacity(0.6))
                            .child(ui::icon("mic", 14., Theme::ink()))
                            .child(button_label)
                            .on_click(cx.listener(|this, _, _, cx| this.measure_start(cx))),
                    )
                    .child(Self::hint(small_hint).flex_1().min_w_0()),
            );
        if !lab.measure_error.is_empty() {
            out = out.child(div().text_size(px(13.)).text_color(rgb(0xe5484d)).child(lab.measure_error.clone()));
        }
        if mic.character_set || measured.is_some() {
            let signed = |v: f32, unit: &str| format!("{}{v}{unit}", if v > 0. { "+" } else { "" });
            let (pitch, low, high, room, double) = crate::mic_chain::character_summary(&mic.character_race, measured);
            let mut text = if measured.is_some() {
                tv("settings.voice.character.yours", &[("hz", &mic.character_pitch_hz.to_string()), ("bright", &mic.character_bright_hz.to_string())])
            } else {
                t("settings.voice.character.notMeasured").to_string()
            };
            text.push(' ');
            text.push_str(&tv("settings.voice.character.result", &[("pitch", &signed(pitch, " st")), ("low", &signed(low, " dB")), ("high", &signed(high, " dB"))]));
            for (on, key) in [(room, "settings.voice.character.withRoom"), (double, "settings.voice.character.withDouble")] {
                if on {
                    text.push(' ');
                    text.push_str(&t(key));
                }
            }
            out = out.child(Self::hint(text));
        }
        out.into_any_element()
    }

    // ------------------------------------------------------------------ relay check

    /// Once per call, as the web asks; also the "Check again" button.
    pub(super) fn relay_tick(&mut self, cx: &mut Context<Self>) {
        let channel = self.call.as_ref().filter(|c| matches!(c.state, super::CallState::Connected)).map(|c| c.channel_id.clone());
        if let Some(channel) = channel {
            if self.extras.lab.checked_for.as_deref() != Some(channel.as_str()) {
                self.extras.lab.checked_for = Some(channel);
                self.check_relay(cx);
            }
        }
    }

    fn check_relay(&mut self, cx: &mut Context<Self>) {
        if self.extras.lab.checking {
            return;
        }
        self.extras.lab.checking = true;
        self.extras.lab.relay = "Asking the relay for an address…".into();
        let client = self.client.clone();
        cx.spawn(async move |this, cx| {
            let line = cx
                .background_executor()
                .spawn(async move {
                    // HOFFLE_DEV_ICE=<the answer's JSON> (tests): a stand-in relay; the test copy has none.
                    let dev = std::env::var("HOFFLE_DEV_ICE").ok().and_then(|j| serde_json::from_str::<Value>(&j).ok());
                    match dev.map_or_else(|| client.get_value("/api/voice/ice"), Ok) {
                        Ok(v) => relay_line(v).await,
                        Err(e) => format!("The relay did not answer ({e}). Until it does, people behind strict networks cannot reach each other."),
                    }
                })
                .await;
            this.update(cx, |this, cx| {
                crate::trace(format!("relay check: {line}"));
                this.extras.lab.checking = false;
                this.extras.lab.relay = line;
                cx.notify();
            })
            .ok();
        })
        .detach();
        cx.notify();
    }

    pub(super) fn render_relay(&self, cx: &mut Context<Self>) -> gpui::Div {
        let lab = &self.extras.lab;
        let detail = if lab.relay.is_empty() { "Not checked yet. Join a voice room to test the relay.".to_string() } else { lab.relay.clone() };
        div().flex().flex_col().child(Self::hint(detail)).child(
            div().flex().justify_center().mt(px(20.)).child(
                div()
                    .id("conn-check")
                    .text_size(px(16.))
                    .line_height(px(24.))
                    .text_color(Theme::ink())
                    .cursor_pointer()
                    .child(t(if lab.checking { "settings.voice.checking" } else { "settings.voice.checkAgain" }))
                    .on_click(cx.listener(|this, _, _, cx| this.check_relay(cx))),
            ),
        )
    }
}

/// HOFFLE_DEV_MIC_TONE (tests): what the microphone heard is thrown away for a made-up 150 Hz voice, so
/// recording and measuring can be tried without any real sound.
fn test_tone(samples: &mut Vec<f32>, rate: u32) {
    if std::env::var_os("HOFFLE_DEV_MIC_TONE").is_none() {
        return;
    }
    // A silent loopback device hands over nothing at all.
    samples.resize((rate as f32 * SECONDS) as usize, 0.);
    for (i, s) in samples.iter_mut().enumerate() {
        let t = i as f32 * std::f32::consts::TAU / rate as f32;
        *s = ((150. * t).sin() + 0.5 * (300. * t).sin() + 0.3 * (450. * t).sin()) * 0.2;
    }
}

fn stop_player(lab: &mut VoiceLab) {
    if let Some(mut p) = lab.player.take() {
        let _ = p.kill();
        let _ = p.wait();
    }
    lab.playing_since = None;
}

/// The TURN servers of an /api/voice/ice answer (lib/ice.ts turnOnly).
fn turn_servers(v: &Value) -> Vec<IceServer> {
    let mut list = Vec::new();
    for server in v["iceServers"].as_array().into_iter().flatten() {
        let mut urls: Vec<String> = match &server["urls"] {
            Value::String(u) => vec![u.clone()],
            Value::Array(all) => all.iter().filter_map(|u| u.as_str().map(str::to_string)).collect(),
            _ => Vec::new(),
        };
        urls.retain(|u| u.starts_with("turn:") || u.starts_with("turns:"));
        if !urls.is_empty() {
            let text = |key: &str| server[key].as_str().unwrap_or_default().to_string();
            list.push(IceServer { urls, username: text("username"), password: text("credential") });
        }
    }
    list
}

enum Gathered {
    Relay(String, u16),
    Refused(String),
    Done,
}

/// use-voice.ts gatherRelay: asks the TURN servers for a relay candidate, as a call between two people
/// who cannot reach each other would. The error is what the relay last said, if anything.
async fn gather_relay(servers: Vec<IceServer>) -> Result<(String, u16), String> {
    let mut config = RtcConfiguration::default();
    config.ice_servers = servers;
    config.ice_transport_type = IceTransportsType::Relay;
    config.continual_gathering_policy = ContinualGatheringPolicy::GatherOnce;
    let factory = PeerConnectionFactory::default();
    let peer = factory.create_peer_connection(config).map_err(|e| e.message)?;
    let (tx, rx) = std::sync::mpsc::channel();
    let send = tx.clone();
    peer.on_ice_candidate(Some(Box::new(move |c| {
        // "candidate:<foundation> <component> <protocol> <priority> <address> <port> typ relay …"
        let line = c.candidate();
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() > 7 && parts[7] == "relay" {
            let _ = send.send(Gathered::Relay(parts[4].to_string(), parts[5].parse().unwrap_or(0)));
        }
    })));
    let send = tx.clone();
    peer.on_ice_candidate_error(Some(Box::new(move |e| {
        let _ = send.send(Gathered::Refused(format!("{} {} from {}", e.error_code, e.error_text, e.url)));
    })));
    peer.on_ice_gathering_state_change(Some(Box::new(move |state| {
        if state == IceGatheringState::Complete {
            let _ = tx.send(Gathered::Done);
        }
    })));
    let _channel = peer.create_data_channel("relay-check", DataChannelInit::default()).map_err(|e| e.message)?;
    let offer = peer.create_offer(OfferOptions::default()).await.map_err(|e| e.message)?;
    peer.set_local_description(offer).await.map_err(|e| e.message)?;
    let until = Instant::now() + Duration::from_secs(6);
    let mut failure = String::new();
    let found = loop {
        match rx.recv_timeout(until.saturating_duration_since(Instant::now())) {
            Ok(Gathered::Relay(address, port)) => break Ok((address, port)),
            Ok(Gathered::Refused(why)) => failure = why,
            Ok(Gathered::Done) | Err(_) => break Err(failure),
        }
    };
    peer.close();
    found
}

/// lib/ice.ts privateAddress: why an address could never carry media from another network.
fn private_address(address: &str) -> &'static str {
    match address.parse::<std::net::IpAddr>() {
        Ok(std::net::IpAddr::V4(ip)) => {
            let [a, b, ..] = ip.octets();
            match (a, b) {
                (0, _) => "unspecified",
                (10, _) | (192, 168) => "private",
                (172, 16..=31) => "private",
                (127, _) => "loopback",
                (169, 254) => "link-local",
                (100, 64..=127) => "carrier-grade NAT",
                (224.., _) => "reserved",
                _ => "",
            }
        }
        Ok(std::net::IpAddr::V6(ip)) if ip.is_loopback() || ip.is_unspecified() => "loopback",
        Ok(std::net::IpAddr::V6(ip)) if ip.segments()[0] & 0xffc0 == 0xfe80 => "link-local",
        Ok(std::net::IpAddr::V6(ip)) if ip.segments()[0] & 0xfe00 == 0xfc00 => "unique-local",
        _ => "",
    }
}

/// use-voice.ts checkRelay: what to say under Connection.
async fn relay_line(v: Value) -> String {
    let servers = turn_servers(&v);
    if servers.is_empty() {
        return "No TURN server is configured. Voice still works for most people, but anyone behind a strict network will not be able to hear everyone.".into();
    }
    match gather_relay(servers).await {
        Ok((ip, port)) => {
            let address = format!("{ip}:{port}");
            match private_address(&ip) {
                "" => format!("Relay reachable at {address}."),
                bad => format!("The relay handed out {address}, which is {bad}. Its external-ip does not match its public address, so no peer can reach it."),
            }
        }
        Err(why) => {
            let why = if why.is_empty() { why } else { format!(" ({why})") };
            format!("The relay did not answer{why}. Until it does, people behind strict networks cannot reach each other.")
        }
    }
}

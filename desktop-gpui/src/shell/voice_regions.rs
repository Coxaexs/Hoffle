//! Voice servers (lib/voice-regions.ts): the list an instance admin sets under Admin → Voice rooms,
//! or the environment's (tr, nl, de). Their names, the call's switch button and the channel's setting.

use gpui::{Context, Window};
use serde_json::json;

use super::{CallState, Shell, channel_tools::PromptKind, settings};
use crate::i18n::{t, tv};
use crate::model::VoiceRegion;
use crate::voice::VoiceCmd;

/// regionLabel: the environment's built-in names translated, an admin's own as typed.
pub(super) fn label(region: &VoiceRegion) -> String {
    let key = match (region.id.as_str(), region.name.as_str()) {
        (_, "Voice server") => "voice.conn.regionSingle",
        ("tr", "🇹🇷 Turkey") => "voice.conn.regionTr",
        ("nl", "🇳🇱 Netherlands") => "voice.conn.regionNl",
        ("de", "🇩🇪 Germany") => "voice.conn.regionDe",
        _ => return region.name.clone(),
    };
    t(key).to_string()
}

/// nextRegion: the one after this, for "Switch to …"; None with nowhere else to go.
pub(super) fn next<'a>(regions: &'a [VoiceRegion], current: Option<&str>) -> Option<&'a VoiceRegion> {
    if regions.len() < 2 {
        return None;
    }
    let at = regions.iter().position(|r| Some(r.id.as_str()) == current);
    regions.get(at.map_or(0, |i| (i + 1) % regions.len()))
}

/// regionHost: "wss://voice.example.com/livekit" → "voice.example.com".
pub(super) fn host(address: &str) -> String {
    url::Url::parse(address)
        .ok()
        .and_then(|u| u.host_str().map(|h| u.port().map_or_else(|| h.to_string(), |p| format!("{h}:{p}"))))
        .unwrap_or_default()
}

impl Shell {
    /// The server this call is on, by id, with its entry in the grant's list.
    pub(super) fn call_region(&self) -> Option<&VoiceRegion> {
        let call = self.call.as_ref()?;
        call.regions.iter().find(|r| Some(&r.id) == call.region.as_ref())
    }

    /// useVoiceRegions: asked for each time a voice room's menu opens.
    pub(super) fn load_voice_regions(&mut self, cx: &mut Context<Self>) {
        let client = self.client.clone();
        cx.spawn(async move |this, cx| {
            let found = cx.background_executor().spawn(async move { client.voice_regions() }).await;
            this.update(cx, |this, cx| {
                if let Ok(regions) = found {
                    this.voice_regions = Some(regions);
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    /// The channel menu's "which voice server": the region's name, its id while names are loading.
    pub(super) fn region_setting_label(&self, setting: Option<&str>) -> String {
        match setting {
            None | Some("") | Some("auto") => t("channelMenu.region.auto").to_string(),
            Some(id) => match &self.voice_regions {
                Some(regions) => regions.iter().find(|r| r.id == id).map(label).unwrap_or_else(|| t("channelMenu.region.auto").to_string()),
                None => id.to_string(),
            },
        }
    }

    /// editChannelRegion(): the list is read first, then one of its names is typed.
    pub(super) fn prompt_channel_region(&mut self, channel_id: String, window: &mut Window, cx: &mut Context<Self>) {
        let client = self.client.clone();
        cx.spawn_in(window, async move |this, cx| {
            let found = cx.background_executor().spawn(async move { client.voice_regions() }).await;
            this.update_in(cx, |this, window, cx| {
                let regions = match found {
                    Ok(regions) => regions,
                    Err(_) => return this.set_notice(t("channelRegion.failed"), cx),
                };
                this.voice_regions = Some(regions.clone());
                let Some(channel) = this.channel_by_id(&channel_id).cloned() else { return };
                if regions.is_empty() {
                    return this.set_notice(t("channelRegion.none"), cx);
                }
                let auto = t("channelMenu.region.auto").to_string();
                let current = regions.iter().find(|r| Some(r.id.as_str()) == channel.rtc_region.as_deref()).map(label).unwrap_or_else(|| auto.clone());
                let mut text = tv("channelRegion.message", &[("first", &label(&regions[0]))]).to_string();
                for name in std::iter::once(auto.clone()).chain(regions.iter().map(label)) {
                    text.push_str("\n• ");
                    text.push_str(&name);
                }
                this.open_prompt(
                    PromptKind::Region(channel.id.clone()),
                    tv("channelRegion.title", &[("channel", &channel.name)]).to_string(),
                    text,
                    current,
                    &auto,
                    &t("channelRegion.confirm"),
                    None,
                    window,
                    cx,
                );
            })
            .ok();
        })
        .detach();
    }

    /// The prompt's answer: a region by name (flags and case aside) or id, or "Automatic".
    pub(super) fn set_channel_region(&mut self, channel_id: String, value: &str, cx: &mut Context<Self>) {
        let plain = |s: &str| s.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ").to_lowercase();
        let typed = plain(value);
        let auto = t("channelMenu.region.auto").to_string();
        let picked = self.voice_regions.iter().flatten().find(|r| plain(&label(r)) == typed || r.id == typed).map(|r| (r.id.clone(), label(r)));
        if picked.is_none() && typed != plain(&auto) && typed != "auto" {
            return self.set_notice(t("channelRegion.unknown"), cx);
        }
        let (id, name) = picked.unwrap_or_else(|| ("auto".into(), auto));
        let channel = self.channel_by_id(&channel_id).map(|c| c.name.clone()).unwrap_or_default();
        let done = tv("channelRegion.set", &[("channel", &channel), ("region", &name)]).to_string();
        self.patch_channel(channel_id, json!({ "rtcRegion": id }), move || done, cx);
    }

    /// switchRegion(): the same room on another voice server, without leaving it. Camera and screen
    /// sharing are switched off first (the web republishes them; this app does not yet).
    pub(super) fn switch_voice_region(&mut self, region: String, cx: &mut Context<Self>) {
        let Some(call) = self.call.as_ref().filter(|c| matches!(c.state, CallState::Connected)) else { return };
        let channel_id = call.channel_id.clone();
        let Some(connection_id) = self.connection_id.clone() else { return };
        if self.share.camera {
            self.toggle_camera(cx);
        }
        if self.share.screen {
            self.stop_screen(cx);
        }
        self.extras.conn.switching = true;
        let people = self.rooms.get(&channel_id).map_or(1, Vec::len);
        let wanted = self.channel_by_id(&channel_id).and_then(|c| c.bitrate).unwrap_or(64_000);
        let bitrate = wanted.clamp(16_000, if people <= 10 { 320_000 } else { 192_000 });
        let client = self.client.clone();
        cx.spawn(async move |this, cx| {
            let room = channel_id.clone();
            let token = cx.background_executor().spawn(async move { client.voice_token(&room, &connection_id, Some(&region)) }).await;
            this.update(cx, |this, cx| {
                this.extras.conn.switching = false;
                if this.call.as_ref().is_none_or(|c| c.channel_id != channel_id) {
                    return;
                }
                match token {
                    Ok(token) => {
                        if let Some(call) = this.call.as_mut() {
                            call.region = token.region;
                            call.regions = token.regions;
                            call.host = host(&token.url);
                        }
                        let muted = this.muted || settings::load_mic().input_mode == "ptt";
                        this.voice.send(VoiceCmd::Join { url: token.url, token: token.token, bitrate, muted, deafened: this.deafened });
                    }
                    Err(err) => this.set_notice(format!("Could not switch voice server: {err}"), cx),
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
        cx.notify();
    }
}

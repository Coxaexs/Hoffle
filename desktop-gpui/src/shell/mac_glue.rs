//! What the shell does for the Mac touches (src/mac/): acts on their events, and twice a second
//! tells Now Playing, the menu bar and the Dock menu what there is to show.

use super::*;
use crate::mac::{self, MacEvent};
use gpui::{MenuItem, actions};

actions!(hoffle_dock, [DockMute, DockDeafen, DockLeave, DockOnline, DockIdle, DockDnd, DockInvisible, DockDm0, DockDm1, DockDm2, DockDm3, DockDm4]);

/// The conversations behind DockDm0…4.
static DOCK_DMS: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

fn open_dock_dm(n: usize) {
    if let Some(id) = DOCK_DMS.lock().unwrap_or_else(|e| e.into_inner()).get(n) {
        mac::send(MacEvent::Open(id.clone()));
    }
}

fn bind_dock_actions(cx: &mut gpui::App) {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        cx.on_action(|_: &DockMute, _| mac::send(MacEvent::ToggleMute));
        cx.on_action(|_: &DockDeafen, _| mac::send(MacEvent::ToggleDeafen));
        cx.on_action(|_: &DockLeave, _| mac::send(MacEvent::LeaveVoice));
        cx.on_action(|_: &DockOnline, _| mac::send(MacEvent::SetStatus("online")));
        cx.on_action(|_: &DockIdle, _| mac::send(MacEvent::SetStatus("idle")));
        cx.on_action(|_: &DockDnd, _| mac::send(MacEvent::SetStatus("dnd")));
        cx.on_action(|_: &DockInvisible, _| mac::send(MacEvent::SetStatus("invisible")));
        cx.on_action(|_: &DockDm0, _| open_dock_dm(0));
        cx.on_action(|_: &DockDm1, _| open_dock_dm(1));
        cx.on_action(|_: &DockDm2, _| open_dock_dm(2));
        cx.on_action(|_: &DockDm3, _| open_dock_dm(3));
        cx.on_action(|_: &DockDm4, _| open_dock_dm(4));
    });
}

impl Shell {
    /// Screenshot runs stay out of the system's menus and media keys unless HOFFLE_DEV_MAC=1.
    pub(super) fn mac_start(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if std::env::var_os("GPUI_SNAPSHOT").is_some() && std::env::var_os("HOFFLE_DEV_MAC").is_none() {
            return;
        }
        bind_dock_actions(cx);
        mac::notify::setup();
        mac::power::watch();
        crate::theme::set_low_power(self.access.low_power && mac::power::low_power());
        let events = mac::events();
        self._tasks.push(cx.spawn_in(window, async move |this, cx| {
            while let Ok(event) = events.recv().await {
                if this.update_in(cx, |this, window, cx| this.on_mac(event, window, cx)).is_err() {
                    break;
                }
            }
        }));
        self._tasks.push(cx.spawn(async move |this, cx| {
            let mut dock = String::new();
            loop {
                cx.background_executor().timer(Duration::from_millis(500)).await;
                if this.update(cx, |this, cx| this.mac_tick(&mut dock, cx)).is_err() {
                    break;
                }
            }
        }));
    }

    fn mac_tick(&mut self, dock: &mut String, cx: &mut Context<Self>) {
        let room = self.call.as_ref().map(|c| c.channel_id.clone());
        let playing = room.as_deref().filter(|_| self.access.media_keys).and_then(|r| self.room_player(r)).and_then(|p| {
            let (position, paused) = (p.position_ms / 1000., p.paused);
            p.track.map(|t| mac::media::Playing { title: t.title, artist: t.artist, duration: t.duration.unwrap_or(0.), position, paused })
        });
        mac::media::show(playing);
        mac::menubar::sync((room.is_some() && self.access.menu_bar).then_some(mac::menubar::Call { muted: self.muted, deafened: self.deafened }));

        // The Dock icon's menu, set again only when it would read differently.
        let mut dms: Vec<_> = self.dms.iter().filter(|d| !d.hidden).collect();
        dms.sort_by(|a, b| b.last_at.cmp(&a.last_at));
        let dms: Vec<(String, String)> = dms.iter().take(5).map(|d| (d.channel_id.clone(), d.user.name().to_string())).collect();
        let key = format!("{} {dms:?}", room.is_some());
        if *dock == key {
            return;
        }
        *dock = key;
        *DOCK_DMS.lock().unwrap_or_else(|e| e.into_inner()) = dms.iter().map(|d| d.0.clone()).collect();
        let t = |k: &str| crate::i18n::t(k);
        let mut items = vec![MenuItem::action(t("mac.menu.mute"), DockMute), MenuItem::action(t("mac.menu.deafen"), DockDeafen)];
        if room.is_some() {
            items.push(MenuItem::action(t("mac.menu.leave"), DockLeave));
        }
        items.push(MenuItem::separator());
        items.push(MenuItem::action(t("mac.status.online"), DockOnline));
        items.push(MenuItem::action(t("mac.status.idle"), DockIdle));
        items.push(MenuItem::action(t("mac.status.dnd"), DockDnd));
        items.push(MenuItem::action(t("mac.status.invisible"), DockInvisible));
        if !dms.is_empty() {
            items.push(MenuItem::separator());
        }
        for (n, (_, name)) in dms.iter().enumerate() {
            let name = name.clone();
            items.push(match n {
                0 => MenuItem::action(name, DockDm0),
                1 => MenuItem::action(name, DockDm1),
                2 => MenuItem::action(name, DockDm2),
                3 => MenuItem::action(name, DockDm3),
                _ => MenuItem::action(name, DockDm4),
            });
        }
        cx.set_dock_menu(items);
    }

    /// The conversation brought to the front: a DM, or a channel of one of your servers.
    fn mac_open(&mut self, channel: String, window: &mut Window, cx: &mut Context<Self>) {
        cx.activate(true);
        window.activate_window();
        if self.dms.iter().any(|d| d.channel_id == channel) {
            self.open_dm(channel, cx);
        } else if let Some(server) = self.servers.iter().find(|s| s.channels.iter().any(|c| c.id == channel)).map(|s| s.id.clone()) {
            self.open_server(server, cx);
            self.open_channel(channel, cx);
        }
    }

    fn mac_reply(&mut self, channel: String, text: String, cx: &mut Context<Self>) {
        let client = self.client.clone();
        cx.spawn(async move |this, cx| {
            let to = channel.clone();
            let sent = cx.background_executor().spawn(async move { client.send(&to, &text, None) }).await;
            this.update(cx, |this, cx| {
                match sent {
                    Ok(message) => {
                        this.add_message(message, cx);
                        this.mark_read(&channel, cx);
                    }
                    Err(e) => {
                        let why = format!("Not sent: {e}");
                        mac::notify::post("Hoffle", &why, Some(&channel));
                        this.set_notice(why, cx);
                    }
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn on_mac(&mut self, event: MacEvent, window: &mut Window, cx: &mut Context<Self>) {
        let room = self.call.as_ref().map(|c| c.channel_id.clone());
        let player = |this: &Shell, action: serde_json::Value| {
            if let Some(room) = &room {
                this.hub.send(json!({ "t": "player", "channelId": room, "action": action }));
            }
        };
        let paused = room.as_deref().and_then(|r| self.room_player(r)).map(|p| p.paused);
        match event {
            MacEvent::StemMute(muted) => {
                if room.is_some() && self.muted != muted {
                    self.toggle_mute(cx);
                }
            }
            MacEvent::ToggleMute => self.toggle_mute(cx),
            MacEvent::ToggleDeafen => self.toggle_deafen(cx),
            MacEvent::LeaveVoice => self.leave_voice(cx),
            MacEvent::Open(channel) => self.mac_open(channel, window, cx),
            MacEvent::Reply { channel, text } => self.mac_reply(channel, text, cx),
            MacEvent::MarkRead(channel) => self.mark_read(&channel, cx),
            MacEvent::MediaPlayPause => player(self, json!({ "name": "toggle" })),
            MacEvent::MediaPlay if paused == Some(true) => player(self, json!({ "name": "toggle" })),
            MacEvent::MediaPause if paused == Some(false) => player(self, json!({ "name": "toggle" })),
            MacEvent::MediaPlay | MacEvent::MediaPause => {}
            MacEvent::MediaNext => player(self, json!({ "name": "skip" })),
            MacEvent::MediaSeek(at) => player(self, json!({ "name": "seek", "positionMs": (at * 1000.).round() })),
            MacEvent::SetStatus(status) => self.save_presence(json!({ "status": status }), cx),
            MacEvent::WillSleep => {}
            // The socket is likely dead after sleep; do not wait for the ping to say so.
            MacEvent::DidWake => self.hub.reconnect(),
            MacEvent::ScreensSlept => {
                if self.share.camera {
                    self.toggle_camera(cx);
                }
            }
            MacEvent::LowPower(on) => crate::theme::set_low_power(self.access.low_power && on),
        }
        self.sync_badge();
        cx.notify();
    }
}

//! UpdateBanner (components/update-banner.tsx), for the native app. The web asks GET /api/version
//! which build the server runs and offers a reload when it differs from the build the page
//! started with (lib/app-update.ts serverHasNewBuild). This client has the same question: the first
//! answer is its baseline, a later different one shows "Hoffle güncellendi." and "Yenile".
//!
//! What "Yenile" can do here: the client is a compiled app, so a server deploy cannot change its code.
//! The button re-reads the servers and the baseline moves on. A real restart of the app is the
//! install step (tools/install-app.sh), which the owner runs.
//! The desktop-update branch (lib/app-update.ts pickNotice): the app's own update (src/self_update.rs)
//! once downloaded wins over the deploy notice: "Yeni Hoffle uygulaması (x) hazır." with Yeniden
//! başlat, a 15-second countdown that restarts by itself (never in a call: it says the restart leaves
//! the call and waits), and Sonra for that version. A copy that cannot replace itself offers İndir.
//!
//! Like the web, it shows only while connected (the connection banner takes that spot otherwise)
//! and asks again every ten minutes and when the hub reconnects (the web's CHECK_EVERY_MS).

use crate::theme::{skin_rgb as rgb, skin_rgba as rgba};
use std::time::Duration;

use gpui::{AnyElement, Context, FontWeight, div, prelude::*, px};
use serde_json::Value;

use crate::i18n::t;
use crate::shell::Shell;

/// How often an open window asks whether the server was redeployed (the web's 10 minutes).
const CHECK_EVERY: Duration = Duration::from_secs(10 * 60);
/// A downloaded app update installs by itself after this countdown, not in a call (AUTO_RESTART_S).
const AUTO_RESTART: Duration = Duration::from_secs(15);

/// The app's own update (src/self_update.rs).
#[derive(Default)]
pub(crate) struct AppUpdate {
    status: Option<crate::self_update::Status>,
    /// The checked new bundle, once downloaded.
    staged: Option<std::path::PathBuf>,
    /// The version whose notice "Sonra" put away.
    dismissed: Option<String>,
    /// When the restart countdown began (it starts again after a call).
    countdown: Option<std::time::Instant>,
    ticking: bool,
}

#[derive(Default)]
pub(crate) struct Update {
    /// The build the first answer named; a different one later means a deploy.
    baseline: Option<String>,
    /// The latest answer, which "Yenile" adopts as the new baseline.
    latest: Option<String>,
    /// A deploy was seen: offer the reload.
    pub(super) found: bool,
    dismissed: bool,
    started: bool,
    /// Whether the hub was connected at the last frame (a reconnect asks at once).
    was_connected: bool,
    pub(super) app: AppUpdate,
}

impl Shell {
    /// Once per frame: starts the ten-minute watch, and asks again when the hub comes back.
    pub(super) fn update_tick(&mut self, cx: &mut Context<Self>) {
        if !self.prompts.update.started {
            self.start_app_updates(cx);
        }
        self.app_update_countdown(cx);
        let rising = self.connected && !self.prompts.update.was_connected;
        self.prompts.update.was_connected = self.connected;
        if !self.prompts.update.started {
            self.prompts.update.started = true;
            let client = self.client.clone();
            cx.spawn(async move |this, cx| {
                loop {
                    let probe = client.clone();
                    let build = cx.background_executor().spawn(async move { client_build(&probe) }).await;
                    let (alive, found) = this
                        .update(cx, |this, cx| {
                            this.update_seen(build, cx);
                            (true, this.prompts.update.found)
                        })
                        .unwrap_or((false, false));
                    if !alive || found {
                        break;
                    }
                    cx.background_executor().timer(CHECK_EVERY).await;
                }
            })
            .detach();
        } else if rising && !self.prompts.update.found {
            let client = self.client.clone();
            cx.spawn(async move |this, cx| {
                let build = cx.background_executor().spawn(async move { client_build(&client) }).await;
                this.update(cx, |this, cx| this.update_seen(build, cx)).ok();
            })
            .detach();
        }
    }

    /// updater.js startUpdater: only an installed bundle updates; it looks now and every 30 minutes,
    /// downloads what it finds and installs it at once when that happens within a minute of launch
    /// (outside a call), else offers the restart.
    fn start_app_updates(&mut self, cx: &mut Context<Self>) {
        let Some(bundle) = crate::self_update::installed_bundle() else { return };
        if std::env::var_os("HOFFLE_NO_SELF_UPDATE").is_some() {
            return;
        }
        let launched = std::time::Instant::now();
        cx.spawn(async move |this, cx| {
            use crate::self_update::{self as su, Status};
            loop {
                let set = |status: Status, cx: &mut gpui::AsyncApp| {
                    this.update(cx, |this, cx| {
                        this.prompts.update.app.status = Some(status);
                        cx.notify();
                    })
                    .is_ok()
                };
                if !set(Status::Checking, cx) {
                    return;
                }
                let found = cx.background_executor().spawn(async { su::latest() }).await;
                match found {
                    Ok(Some(offer)) if su::can_install(&bundle) => {
                        set(Status::Downloading(0), cx);
                        let got = cx.background_executor().spawn({
                            let offer = offer.clone();
                            async move { su::download(&offer, |_| {}) }
                        });
                        match got.await {
                            Ok(app) => {
                                let at_launch = launched.elapsed() < su::APPLY_AT_LAUNCH;
                                let done = this.update(cx, |this, cx| {
                                    this.prompts.update.app.staged = Some(app);
                                    this.prompts.update.app.status = Some(Status::Ready(offer.version.clone()));
                                    if at_launch && this.call.is_none() {
                                        this.install_app_update(cx);
                                    }
                                    cx.notify();
                                });
                                // Ready: nothing more to look for until it is installed.
                                let _ = done;
                                return;
                            }
                            Err(e) => {
                                crate::trace(format!("update: {e}"));
                                set(Status::Error, cx);
                            }
                        }
                    }
                    Ok(Some(offer)) => {
                        set(Status::Manual(offer.version.clone(), offer.page.clone()), cx);
                    }
                    Ok(None) => {
                        set(Status::Idle, cx);
                    }
                    Err(e) => {
                        crate::trace(format!("update: {e}"));
                        set(Status::Error, cx);
                    }
                }
                cx.background_executor().timer(su::CHECK_EVERY).await;
            }
        })
        .detach();
    }

    /// The version a downloaded update would restart into.
    fn app_update_ready(&self) -> Option<String> {
        match &self.prompts.update.app.status {
            Some(crate::self_update::Status::Ready(v)) if self.prompts.update.app.staged.is_some() => Some(v.clone()),
            _ => None,
        }
    }

    /// The 15-second countdown to the restart: runs while the notice shows outside a call.
    fn app_update_countdown(&mut self, cx: &mut Context<Self>) {
        let ready = self.app_update_ready();
        let app = &mut self.prompts.update.app;
        let counting = ready.is_some() && app.dismissed != ready && self.call.is_none() && self.connected;
        if !counting {
            app.countdown = None;
            return;
        }
        let started = *app.countdown.get_or_insert_with(std::time::Instant::now);
        if started.elapsed() >= AUTO_RESTART {
            self.install_app_update(cx);
            return;
        }
        if !app.ticking {
            app.ticking = true;
            cx.spawn(async move |this, cx| {
                cx.background_executor().timer(Duration::from_secs(1)).await;
                this.update(cx, |this, cx| {
                    this.prompts.update.app.ticking = false;
                    cx.notify();
                })
                .ok();
            })
            .detach();
        }
    }

    /// quitAndInstall: hands the swap to a script that waits for this app to quit, then quits.
    fn install_app_update(&mut self, cx: &mut Context<Self>) {
        let (Some(new_app), Some(bundle)) = (self.prompts.update.app.staged.take(), crate::self_update::installed_bundle()) else { return };
        match crate::self_update::install(&new_app, &bundle, true) {
            Ok(()) => cx.quit(),
            Err(e) => {
                crate::trace(format!("update install: {e}"));
                self.prompts.update.app.status = Some(crate::self_update::Status::Error);
            }
        }
    }

    /// The answer to one question: the first build is the baseline, a different one is a deploy.
    fn update_seen(&mut self, build: Option<String>, cx: &mut Context<Self>) {
        let Some(build) = build else { return };
        let state = &mut self.prompts.update;
        state.latest = Some(build.clone());
        match &state.baseline {
            None => state.baseline = Some(build),
            Some(first) if *first != build && !state.found => {
                state.found = true;
                cx.notify();
            }
            _ => {}
        }
    }

    /// `.update-banner`: top centre, green, with Yenile and Sonra.
    pub(super) fn render_update_banner(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        if let Some(banner) = self.render_app_update_banner(cx) {
            return Some(banner);
        }
        let state = &self.prompts.update;
        if !state.found || state.dismissed || !self.connected {
            return None;
        }
        let green = rgb(0x23a55a);
        let go = div()
            .id("update-go")
            .flex_none()
            .px(px(12.))
            .py(px(5.))
            .rounded(px(6.))
            .bg(green)
            .text_color(rgb(0xffffff))
            .cursor_pointer()
            .on_click(cx.listener(|this, _, _, cx| {
                // Re-read the servers, and take this build as the one the window runs.
                this.load_servers(cx);
                let state = &mut this.prompts.update;
                state.found = false;
                state.baseline = state.latest.clone();
                cx.notify();
            }))
            .child(t("shell.update.reload"));
        let later = div()
            .id("update-later")
            .flex_none()
            .px(px(12.))
            .py(px(5.))
            .rounded(px(6.))
            .text_color(rgb(0xb5bac1))
            .cursor_pointer()
            .hover(|d| d.text_color(rgb(0xf2f3f5)))
            .on_click(cx.listener(|this, _, _, cx| {
                this.prompts.update.dismissed = true;
                cx.notify();
            }))
            .child(t("shell.update.later"));
        Some(
            div()
                .absolute()
                .top(px(12.))
                .left_0()
                .right_0()
                .flex()
                .justify_center()
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(10.))
                        .pl(px(14.))
                        .pr(px(6.))
                        .py(px(6.))
                        .rounded(px(8.))
                        .bg(rgb(0x2b2d31))
                        .border_1()
                        .border_color(rgba(0x23a55a8c))
                        .shadow(vec![gpui::BoxShadow { color: gpui::hsla(0., 0., 0., 0.4), offset: gpui::point(px(0.), px(8.)), blur_radius: px(24.), spread_radius: px(0.) }]).map(crate::theme::doodle_popup)
                        .text_color(rgb(0xf2f3f5))
                        .text_size(px(13.))
                        .font_weight(FontWeight::MEDIUM)
                        .child(div().flex_none().size(px(8.)).rounded_full().bg(green))
                        .child(t("shell.update.web"))
                        .child(go)
                        .child(later),
                )
                .into_any_element(),
        )
    }
}

/// The banner's box (`.update-banner`): the dot, the words, the main button and Sonra.
fn banner_box(text: AnyElement, go: impl IntoElement, later: impl IntoElement) -> AnyElement {
    let green = rgb(0x23a55a);
    div()
        .absolute()
        .top(px(12.))
        .left_0()
        .right_0()
        .flex()
        .justify_center()
        .child(
            div()
                .flex()
                .items_center()
                .gap(px(10.))
                .pl(px(14.))
                .pr(px(6.))
                .py(px(6.))
                .rounded(px(8.))
                .bg(rgb(0x2b2d31))
                .border_1()
                .border_color(rgba(0x23a55a8c))
                .shadow(vec![gpui::BoxShadow { color: gpui::hsla(0., 0., 0., 0.4), offset: gpui::point(px(0.), px(8.)), blur_radius: px(24.), spread_radius: px(0.) }])
                .map(crate::theme::doodle_popup)
                .text_color(rgb(0xf2f3f5))
                .text_size(px(13.))
                .font_weight(FontWeight::MEDIUM)
                .child(div().flex_none().size(px(8.)).rounded_full().bg(green))
                .child(text)
                .child(go)
                .child(later),
        )
        .into_any_element()
}

impl Shell {
    /// pickNotice's "desktop" and "manual" notices: the app's own update.
    fn render_app_update_banner(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        use crate::i18n::tv;
        use crate::self_update::Status;
        if !self.connected {
            return None;
        }
        let app = &self.prompts.update.app;
        let (version, ready, page) = match &app.status {
            Some(Status::Ready(v)) if app.staged.is_some() => (v.clone(), true, String::new()),
            Some(Status::Manual(v, page)) => (v.clone(), false, page.clone()),
            _ => return None,
        };
        if app.dismissed.as_deref() == Some(version.as_str()) {
            return None;
        }
        let in_call = self.call.is_some();
        let small = |s: String| div().text_size(px(11.)).font_weight(FontWeight::NORMAL).text_color(rgb(0xb5bac1)).child(s);
        let mut text = div().flex().flex_col().child(if ready { tv("shell.update.desktop", &[("version", &version)]) } else { tv("shell.update.manual", &[("version", &version)]) });
        if ready && in_call {
            text = text.child(small(t("shell.update.leavesCall")));
        }
        if ready && let Some(started) = app.countdown {
            let left = AUTO_RESTART.saturating_sub(started.elapsed()).as_secs_f32().ceil().max(1.) as u32;
            text = text.child(small(tv("shell.update.autoRestart", &[("seconds", &left.to_string())])));
        }
        let go = div()
            .id("app-update-go")
            .flex_none()
            .px(px(12.))
            .py(px(5.))
            .rounded(px(6.))
            .bg(rgb(0x23a55a))
            .text_color(rgb(0xffffff))
            .cursor_pointer()
            .on_click(cx.listener(move |this, _, _, cx| {
                if ready {
                    this.install_app_update(cx);
                } else if !page.is_empty() {
                    cx.open_url(&page);
                }
            }))
            .child(t(if ready { "shell.update.restart" } else { "shell.update.download" }));
        let later = div()
            .id("app-update-later")
            .flex_none()
            .px(px(12.))
            .py(px(5.))
            .rounded(px(6.))
            .text_color(rgb(0xb5bac1))
            .cursor_pointer()
            .hover(|d| d.text_color(rgb(0xf2f3f5)))
            .on_click(cx.listener(move |this, _, _, cx| {
                this.prompts.update.app.dismissed = Some(version.clone());
                this.prompts.update.app.countdown = None;
                cx.notify();
            }))
            .child(t("shell.update.later"));
        Some(banner_box(text.into_any_element(), go, later))
    }
}

/// The build the server says it runs (GET /api/version), or None when it cannot be asked.
pub(crate) fn client_build(client: &crate::api::Client) -> Option<String> {
    let data: Value = client.get_value("/api/version").ok()?;
    data.get("build").and_then(Value::as_str).map(str::to_string)
}

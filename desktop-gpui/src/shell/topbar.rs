//! The window's top bar, as the desktop app draws it (components/chat/shell/app-topbar.tsx and its
//! `.app-topbar` CSS): a strip across the top of the window, 32px tall. The traffic lights sit at its
//! left, then back and forward through the places the window has shown. The current space is centred:
//! the server's icon and name, Friends, or Direct Messages. Inbox and Help are at the right.

use gpui::{AnyElement, Context, FontWeight, ObjectFit, SharedString, Window, div, img, prelude::*, px, white};

use super::Shell;
use super::side_panels::Panel;
use crate::i18n::t;
use crate::theme::{Theme, css_color};
use crate::ui;

/// The bar's height, and the room the traffic lights take at its left (the web's `padding-left: 78px`).
const HEIGHT: f32 = 32.;
const TRAFFIC_LIGHTS: f32 = 78.;

/// One place the window has shown: the friends and DM home, or a server, with its channel.
#[derive(Clone, PartialEq)]
pub struct Place {
    home: bool,
    server: Option<String>,
    channel: Option<String>,
}

/// Back and forward through the places visited (the web keeps the same 50-place history).
#[derive(Default)]
pub struct TopBar {
    places: Vec<Place>,
    index: usize,
    /// Set while a back or forward move is applied, so that move is not recorded as a new visit.
    moving: bool,
}

impl TopBar {
    fn can_back(&self) -> bool {
        self.index > 0
    }

    fn can_forward(&self) -> bool {
        self.index + 1 < self.places.len()
    }
}

/// The monogram a server gets when it has no picture: the initials of its first two words.
fn monogram(name: &str) -> String {
    let letters: String = name.split_whitespace().filter_map(|w| w.chars().next()).take(2).collect::<String>().to_uppercase();
    if letters.is_empty() { "SV".to_string() } else { letters }
}

impl Shell {
    /// Records the place the window shows now. Called every frame, so it stays cheap.
    pub(super) fn topbar_track(&mut self) {
        let now = Place {
            home: self.home,
            server: if self.home { None } else { self.server_id.clone() },
            channel: self.channel_id.clone(),
        };
        let bar = &mut self.topbar;
        if std::mem::take(&mut bar.moving) {
            return;
        }
        if bar.places.is_empty() {
            bar.places.push(now);
            bar.index = 0;
            return;
        }
        if bar.places[bar.index] == now {
            return;
        }
        // Entering a server briefly shows it with no channel; that is the same visit, not a new one.
        let prev = &bar.places[bar.index];
        if prev.home == now.home && prev.server == now.server && prev.channel.is_none() {
            bar.places[bar.index] = now;
            return;
        }
        bar.places.truncate(bar.index + 1);
        bar.places.push(now);
        if bar.places.len() > 50 {
            bar.places.remove(0);
        }
        bar.index = bar.places.len() - 1;
    }

    /// Back (-1) or forward (+1) to a place already visited.
    pub(super) fn topbar_go(&mut self, delta: isize, cx: &mut Context<Self>) {
        let next = self.topbar.index as isize + delta;
        if next < 0 || next as usize >= self.topbar.places.len() {
            return;
        }
        let target = self.topbar.places[next as usize].clone();
        self.topbar.index = next as usize;
        self.topbar.moving = true;
        if target.home {
            self.open_home(cx);
            if let Some(channel) = target.channel {
                self.open_channel(channel, cx);
            }
        } else if let Some(server) = target.server {
            match target.channel {
                Some(channel) => self.open_server_channel(server, channel, cx),
                None => self.open_server(server, cx),
            }
        }
        cx.notify();
    }

    /// The top bar. Drawn only in the desktop window (the web shows it inside the desktop shell only).
    pub(super) fn render_topbar(&self, cx: &mut Context<Self>) -> AnyElement {
        let drag = |d: gpui::Stateful<gpui::Div>| d.on_mouse_down(gpui::MouseButton::Left, |_, window, _| window.start_window_move());
        let muted = Theme::muted();
        let back = self.topbar.can_back();
        let forward = self.topbar.can_forward();
        let nav_button = |id: &'static str, icon: &'static str, enabled: bool, delta: isize| {
            div()
                .id(SharedString::from(id))
                .w(px(26.))
                .h(px(24.))
                .rounded(px(6.))
                .flex()
                .items_center()
                .justify_center()
                .text_color(muted)
                .cursor_pointer()
                .hover(|s| s.bg(ink_alpha(0.1)).text_color(Theme::ink()))
                .when(!enabled, |d| d.opacity(0.32).cursor_default())
                .on_click(cx.listener(move |this, _, _, cx| {
                    if enabled {
                        this.topbar_go(delta, cx);
                    }
                }))
                .child(ui::icon(icon, 16., muted))
        };
        let mentions: u32 = self
            .servers
            .iter()
            .flat_map(|s| s.channels.iter())
            .map(|c| self.reads.get(&c.id).map_or(0, |r| r.mentions))
            .sum();
        let inbox_open = self.panels.open == Some(Panel::Mentions);

        // The current space: a server (its icon and name), Friends, or Direct Messages.
        let in_friends = self.home && self.channel_id.is_none() && self.stage.is_none();
        let in_dm_chat = self.home && (self.channel_id.is_some() || self.stage.is_some());
        let title: Option<AnyElement> = if let Some(server) = (!self.home).then(|| self.server()).flatten() {
            let picture = self.picture(&server.icon_url);
            let color = css_color(&server.color).unwrap_or(Theme::lavender().into());
            let has_picture = picture.is_some();
            let face = div()
                .w(px(18.))
                .h(px(18.))
                .rounded(px(5.))
                .flex_none()
                .overflow_hidden()
                .flex()
                .items_center()
                .justify_center()
                .text_size(px(9.))
                .font_weight(FontWeight::EXTRA_BOLD)
                .text_color(white())
                .when(!has_picture, |d| d.bg(color))
                .child(match picture {
                    Some(url) => img(ui::square(url)).size(px(18.)).object_fit(ObjectFit::Cover).into_any_element(),
                    None if !server.icon.trim().is_empty() => server.icon.clone().into_any_element(),
                    None => monogram(&server.name).into_any_element(),
                });
            Some(div().flex().items_center().gap(px(7.)).child(face).child(div().text_size(px(12.5)).font_weight(FontWeight::SEMIBOLD).text_color(Theme::ink()).truncate().child(server.name.clone())).into_any_element())
        } else if in_friends {
            Some(div().flex().items_center().gap(px(7.)).child(ui::icon("users", 15., Theme::ink())).child(div().text_size(px(12.5)).font_weight(FontWeight::SEMIBOLD).text_color(Theme::ink()).child(t("sidebar.friends"))).into_any_element())
        } else if in_dm_chat {
            Some(div().flex().items_center().gap(px(7.)).child(ui::icon("message-circle", 15., Theme::ink())).child(div().text_size(px(12.5)).font_weight(FontWeight::SEMIBOLD).text_color(Theme::ink()).child(t("sidebar.directMessages"))).into_any_element())
        } else {
            None
        };

        let inbox = div()
            .id("topbar-inbox")
            .relative()
            .w(px(26.))
            .h(px(24.))
            .rounded(px(6.))
            .flex()
            .items_center()
            .justify_center()
            .text_color(if inbox_open { Theme::ink() } else { muted })
            .cursor_pointer()
            .when(inbox_open, |d| d.bg(ink_alpha(0.1)))
            .hover(|s| s.bg(ink_alpha(0.1)).text_color(Theme::ink()))
            .on_click(cx.listener(|this, _, _, cx| this.toggle_panel(Panel::Mentions, cx)))
            .child(ui::icon("inbox", 16., if inbox_open { Theme::ink() } else { muted }))
            .when(mentions > 0, |d| {
                d.child(
                    div()
                        .absolute()
                        .top(px(0.))
                        .right(px(-2.))
                        .min_w(px(14.))
                        .h(px(14.))
                        .px(px(3.))
                        .rounded(px(7.))
                        .flex()
                        .items_center()
                        .justify_center()
                        .bg(Theme::badge())
                        .text_size(px(9.))
                        .font_weight(FontWeight::BOLD)
                        .text_color(white())
                        .child(if mentions > 99 { "99+".to_string() } else { mentions.to_string() }),
                )
            });
        let help = div()
            .id("topbar-help")
            .w(px(26.))
            .h(px(24.))
            .rounded(px(6.))
            .flex()
            .items_center()
            .justify_center()
            .text_color(muted)
            .cursor_pointer()
            .hover(|s| s.bg(ink_alpha(0.1)).text_color(Theme::ink()))
            .on_click(cx.listener(|this, _, window, cx| this.open_help(window, cx)))
            .child(ui::icon("circle-help", 16., muted));

        let left = drag(div().id("topbar-left").flex_1().min_w_0().h_full().flex().items_center().gap(px(2.)).pl(px(TRAFFIC_LIGHTS)).pr(px(10.)))
            .child(nav_button("topbar-back", "arrow-left", back, -1))
            .child(nav_button("topbar-forward", "arrow-right", forward, 1));
        // Centred on the window itself, whatever the two sides take. No listeners, so clicks fall through.
        let centre = div()
            .absolute()
            .inset_0()
            .flex()
            .items_center()
            .justify_center()
            .text_size(px(12.5))
            .font_weight(FontWeight::SEMIBOLD)
            .text_color(Theme::ink())
            .children(title.map(|title| div().max_w(gpui::relative(0.5)).overflow_hidden().child(title)));
        let right = div()
            .id("topbar-actions")
            .flex_1()
            .min_w_0()
            .h_full()
            .flex()
            .items_center()
            .justify_end()
            .gap(px(2.))
            .pr(px(10.))
            .child(inbox)
            .child(help);

        div()
            .id("topbar")
            .relative()
            .w_full()
            .h(px(HEIGHT))
            .flex_none()
            .flex()
            .items_center()
            .bg(Theme::rail_bg())
            .border_b_1()
            .border_color(Theme::line())
            .text_color(Theme::ink())
            .child(centre)
            .child(left)
            .child(right)
            .into_any_element()
    }
}

/// The ink colour at a given opacity (the web's `color-mix(in srgb, var(--ink) 10%, transparent)`).
fn ink_alpha(alpha: f32) -> gpui::Hsla {
    gpui::Hsla::from(Theme::ink()).opacity(alpha)
}

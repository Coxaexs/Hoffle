//! Settings in the Simple interface (app/components/settings/simple-home.tsx, easy.css): one page of
//! picture tiles instead of the sidebar; each tile opens the page it names, "Show everything" goes
//! back to the full interface.

use crate::theme::{skin_rgb as rgb};
use gpui::{AnyElement, Context, FontWeight, Hsla, SharedString, Window, div, prelude::*, px};

use super::Shell;
use super::settings::{Settings, Tab};
use crate::i18n::{t, tv};
use crate::theme::Theme;
use crate::ui;

/// The looks offered on the page itself; the rest are under "More looks".
const QUICK_LOOKS: [&str; 4] = ["linen", "linen-dark", "cozy", "light"];

impl Shell {
    /// SimpleSettingsHome: Hoffy says hello, then the tiles, then Show everything and Log out.
    pub(super) fn render_simple_home(&self, _s: &Settings, width: f32, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let ink: Hsla = Theme::ink().into();
        let muted: Hsla = Theme::muted().into();
        let line: Hsla = Theme::line().into();
        let active = crate::theme::active_theme();
        let themes = crate::theme::all_themes();
        let tile_hover_border = crate::theme::mix(Theme::lavender(), 0.55, Theme::line());
        let tile_hover_bg = crate::theme::mix(Theme::lavender(), 0.06, Theme::panel());
        let tile = |id: String| {
            div()
                .id(SharedString::from(id))
                // Grid items stretch to their row's height.
                .flex_1()
                .flex()
                .flex_col()
                .items_start()
                .gap(px(6.))
                .min_h(px(140.))
                .p(px(16.))
                .rounded(px(14.))
                .border_1()
                .border_color(line)
                .bg(Theme::panel())
                .text_color(ink)
        };
        // `.simple-tile-art`: one tint for every tile, in a 40px box.
        let art = |icon: &'static str| {
            let lavender = Theme::lavender();
            div().flex_none().size(px(40.)).rounded(px(12.)).bg(crate::theme::mix(lavender, 0.14, gpui::transparent_black())).flex().items_center().justify_center().child(ui::icon(icon, 26., lavender))
        };
        let strong = |text: String| div().mt(px(6.)).text_size(px(15.)).line_height(px(22.5)).font_weight(FontWeight::SEMIBOLD).child(text);
        let small = |text: String| div().text_size(px(12.5)).line_height(px(17.5)).text_color(muted).child(text);

        // `.simple-settings-grid`: repeat(auto-fill, minmax(190px, 1fr)) with 12px gaps; the looks
        // tile spans two columns (one when the window is 520px or narrower).
        let cols = (((width + 12.) / 202.).floor() as usize).max(1);
        let col_w = (width - 12. * (cols as f32 - 1.)) / cols as f32;
        let look_span = if f32::from(window.viewport_size().width) <= 520. { 1 } else { 2.min(cols) };

        let me = &self.me;
        let you = tile("simple-you".into())
            .cursor_pointer()
            .hover(|s| s.border_color(tile_hover_border).bg(tile_hover_bg))
            .child(div().mb(px(-2.)).child(ui::avatar_with(self.picture(&me.avatar_url), &me.avatar, &me.color, me.name(), 56., 24., FontWeight::NORMAL, ink)))
            .child(strong(t("simpleSettings.you")))
            .child(small(t("simpleSettings.youHint")))
            .on_click(cx.listener(|this, _, window, cx| this.open_profile_editor(window, cx)));

        // Four looks always fit in the tile's width, so no wrapping is needed.
        let mut looks = div().mt(px(4.)).flex().gap(px(8.));
        for id in QUICK_LOOKS {
            let Some(def) = themes.iter().find(|d| d.id == id) else { continue };
            let color = |key: &str| def.colors.get(key).and_then(|c| crate::theme::css_color(c)).unwrap_or(gpui::transparent_black());
            let on = active == id;
            let theme_id = id.to_string();
            looks = looks.child(
                div()
                    .id(SharedString::from(format!("simple-look-{id}")))
                    .flex()
                    .flex_col()
                    .items_center()
                    .gap(px(4.))
                    .p(px(4.))
                    .border_2()
                    .border_color(if on { Theme::lavender().into() } else { gpui::transparent_black() })
                    .rounded(px(12.))
                    .cursor_pointer()
                    .tooltip(ui::tooltip(def.name.clone()))
                    .child(
                        div()
                            .relative()
                            .w(px(64.))
                            .h(px(44.))
                            .rounded(px(9.))
                            .border_1()
                            .border_color(line)
                            .overflow_hidden()
                            .bg(color("paper"))
                            .child(div().absolute().left(px(22.)).top(px(8.)).w(px(32.)).h(px(26.)).rounded(px(4.)).bg(color("panel")))
                            .child(div().absolute().left(px(7.)).top(px(10.)).size(px(9.)).rounded_full().bg(color("lavender"))),
                    )
                    .child(div().text_size(px(12.)).line_height(px(18.)).child(def.name.clone()))
                    .on_click(cx.listener(move |this, _, window, cx| this.apply_theme(theme_id.clone(), window, cx))),
            );
        }
        let look = tile("simple-look".into())
            .child(art("palette"))
            .child(strong(t("simpleSettings.look")))
            .child(looks)
            .child(
                div()
                    .id("simple-more-looks")
                    // `margin-top: auto`: at the bottom of the tile.
                    .mt_auto()
                    .text_size(px(13.))
                    .line_height(px(19.5))
                    .text_color(Theme::lavender())
                    .cursor_pointer()
                    .child(t("simpleSettings.moreLooks"))
                    .on_click(cx.listener(|this, _, _, cx| this.settings_tab(Tab::Appearance, cx))),
            );

        let pages: [(Tab, &'static str, &str, &str); 7] = [
            (Tab::Voice, "mic", "simpleSettings.sound", "simpleSettings.soundHint"),
            (Tab::Notifications, "bell", "simpleSettings.alerts", "simpleSettings.alertsHint"),
            (Tab::Language, "languages", "simpleSettings.language", "simpleSettings.languageHint"),
            (Tab::Accessibility, "eye", "simpleSettings.textSize", "simpleSettings.textSizeHint"),
            (Tab::Password, "shield-check", "simpleSettings.account", "simpleSettings.accountHint"),
            (Tab::Privacy, "lock", "simpleSettings.privacy", "simpleSettings.privacyHint"),
            (Tab::Tutorial, "graduation-cap", "simpleSettings.tour", "simpleSettings.tourHint"),
        ];
        let mut items: Vec<(AnyElement, usize)> = vec![(you.into_any_element(), 1), (look.into_any_element(), look_span)];
        for (tab, icon, title, hint) in pages {
            items.push((
                tile(format!("simple-tile-{title}"))
                    .cursor_pointer()
                    .hover(|s| s.border_color(tile_hover_border).bg(tile_hover_bg))
                    .child(art(icon))
                    .child(strong(t(title)))
                    .child(small(t(hint)))
                    .on_click(cx.listener(move |this, _, _, cx| this.settings_tab(tab, cx)))
                    .into_any_element(),
                1,
            ));
        }
        // Help: the Help dialog (onHelp closes Settings and opens it).
        items.push((
            tile("simple-tile-help".into())
                .cursor_pointer()
                .hover(|s| s.border_color(tile_hover_border).bg(tile_hover_bg))
                .child(art("circle-question-mark"))
                .child(strong(t("help.title")))
                .child(small(t("help.tileHint")))
                .on_click(cx.listener(|this, _, window, cx| {
                    this.close_settings(window, cx);
                    this.open_help(window, cx);
                }))
                .into_any_element(),
            1,
        ));
        // Grid auto-placement: an item that does not fit in what is left of a row starts the next.
        let mut grid = div().flex().flex_col().gap(px(12.));
        let mut row = div().flex().gap(px(12.));
        let mut used = 0;
        for (item, span) in items {
            if used + span > cols && used > 0 {
                grid = grid.child(row);
                row = div().flex().gap(px(12.));
                used = 0;
            }
            let w = col_w * span as f32 + 12. * (span as f32 - 1.);
            row = row.child(div().flex_none().w(px(w)).flex().flex_col().child(item));
            used += span;
        }
        grid = grid.child(row);

        let pill = |id: &'static str, icon: &'static str, label: String, color: Hsla| {
            div()
                .id(id)
                .flex()
                .items_center()
                .gap(px(6.))
                .px(px(14.))
                .py(px(8.))
                .rounded_full()
                .border_1()
                .border_color(line)
                .text_size(px(13.5))
                .line_height(px(20.25))
                .text_color(color)
                .cursor_pointer()
                .child(ui::icon(icon, 16., color))
                .child(label)
        };
        let name = if me.display_name.is_empty() { me.username.clone() } else { me.display_name.clone() };
        div()
            .w_full()
            .max_w(px(760.))
            .mx_auto()
            .pb(px(12.))
            .flex()
            .flex_col()
            .gap(px(20.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(14.))
                    .child(div().flex_none().size(px(64.)).child(self.hoffy("simple-home", "happy", "wave", 64., super::hoffy_motion::Motion::Wave, cx)))
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .child(div().text_size(px(20.)).line_height(px(30.)).font_weight(FontWeight::SEMIBOLD).text_color(ink).child(tv("simpleSettings.hi", &[("name", &name)])))
                            .child(div().mt(px(2.)).text_size(px(14.)).line_height(px(21.)).text_color(muted).child(t("simpleSettings.lead"))),
                    ),
            )
            .child(grid)
            .child(
                div()
                    .pt(px(8.))
                    .border_t_1()
                    .border_color(line)
                    .flex()
                    .flex_wrap()
                    .gap(px(10.))
                    .justify_between()
                    .child(pill("simple-everything", "layers", t("simpleSettings.everything"), Theme::lavender().into()).on_click(cx.listener(|this, _, _, cx| this.set_ui_mode("full", cx))))
                    .child(pill("simple-signout", "log-out", t("userSettings.logOut"), rgb(0xe5484d).into()).on_click(cx.listener(|this, _, _, cx| {
                        this.settings = None;
                        this.sign_out(cx);
                    }))),
            )
            .into_any_element()
    }
}

//! "Unlock with Touch ID" for the encryption backup (mac/touchid.rs). Off until switched on in
//! Accessibility; the code is kept after it next works when typed, and the field stays as the
//! fallback.

use gpui::{AnyElement, Context, FontWeight, Hsla, SharedString, div, prelude::*, px, rgb};

use super::Shell;
use super::e2ee::Where;
use crate::i18n::t;
use crate::mac::touchid;
use crate::theme::Theme;

impl Shell {
    /// One item per server and person.
    fn touch_account(&self) -> String {
        format!("{}|{}", self.client.base(), self.me.id)
    }

    /// The typed code worked: keep it, if Touch ID is wanted.
    pub(super) fn touch_remember(&self, secret: &str) {
        if self.access.touch_id && touchid::available() && !touchid::store(&self.touch_account(), secret) {
            crate::trace("touch id: the keychain did not take the code".to_string());
        }
    }

    pub(super) fn touch_forget(&self) {
        touchid::forget(&self.touch_account());
    }

    /// The button under "Unlock", once a code is kept.
    pub(super) fn render_touch_unlock(&self, at: Where, cx: &mut Context<Self>) -> Option<AnyElement> {
        self.touch_dev(at, cx);
        if !self.access.touch_id || !touchid::available() || !touchid::has(&self.touch_account()) {
            return None;
        }
        let id = if at == Where::Dialog { "e2ee-touch" } else { "e2ee-s-touch" };
        Some(
            div()
                .id(SharedString::from(id))
                .mt(px(8.))
                .py(px(8.))
                .px(px(12.))
                .rounded(px(8.))
                .flex()
                .justify_center()
                .items_center()
                .gap(px(6.))
                .border_1()
                .border_color(Hsla::from(Theme::lavender()).opacity(0.5))
                .text_size(px(12.))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(rgb(0xc9cad2))
                .cursor_pointer()
                .hover(|s| s.bg(Theme::lavender_soft()))
                .child(t("e2ee.touchIdUnlock"))
                .on_click(cx.listener(move |this, _, _, cx| this.touch_unlock(at, cx)))
                .into_any_element(),
        )
    }

    /// Development, local test copies only: HOFFLE_DEV_TOUCHID_SEED=<code> keeps that code once,
    /// HOFFLE_DEV_TOUCHID_PRESS=1 presses the button once; what was found goes to the trace.
    fn touch_dev(&self, at: Where, cx: &mut Context<Self>) {
        static SEEDED: std::sync::Once = std::sync::Once::new();
        static PRESSED: std::sync::Once = std::sync::Once::new();
        if !self.client.base().starts_with("http://127.0.0.1") {
            return;
        }
        if let Ok(code) = std::env::var("HOFFLE_DEV_TOUCHID_SEED") {
            SEEDED.call_once(|| {
                let stored = touchid::store(&self.touch_account(), &code);
                let back = touchid::load(&self.touch_account()).as_deref() == Some(code.as_str());
                crate::trace(format!("touch id: available {} stored {stored} read back {back}", touchid::available()));
            });
        }
        if std::env::var_os("HOFFLE_DEV_TOUCHID_PRESS").is_some() {
            PRESSED.call_once(|| {
                cx.spawn(async move |this, cx| {
                    cx.background_executor().timer(std::time::Duration::from_secs(2)).await;
                    crate::trace(format!("touch id: kept before the press {}", this.update(cx, |this, _| touchid::has(&this.touch_account())).unwrap_or(false)));
                    this.update(cx, |this, cx| this.touch_unlock(at, cx)).ok();
                    cx.background_executor().timer(std::time::Duration::from_secs(5)).await;
                    crate::trace(format!("touch id: kept after the press {}", this.update(cx, |this, _| touchid::has(&this.touch_account())).unwrap_or(false)));
                })
                .detach();
            });
        }
    }

    pub(super) fn touch_unlock(&mut self, at: Where, cx: &mut Context<Self>) {
        let account = self.touch_account();
        cx.spawn(async move |this, cx| {
            if !touchid::authenticate(t("e2ee.touchIdReason")).await {
                return;
            }
            this.update(cx, |this, cx| {
                if let Some(secret) = touchid::load(&account) {
                    this.e2ee_restore_with(at, secret, cx);
                }
            })
            .ok();
        })
        .detach();
    }
}

//! Draws a message body: Markdown blocks, inline styles, clickable links and spoilers.

use std::ops::Range;
use std::rc::Rc;

use gpui::{
    AnyElement, App, Font, FontStyle, FontWeight, Hsla, InteractiveText, IntoElement, Pixels, SharedString,
    StrikethroughStyle, StyledText, TextRun, UnderlineStyle, Window, div, font, prelude::*, px,
};
use gpui::LineFragment;

use crate::markdown::{self, Block, Inline, Span};
use crate::theme::Theme;

/// How paragraphs wrap: the column width and the font they are set in, so lines can be broken the
/// way Chrome's `text-wrap: pretty` does (no single word left alone on the last line).
pub struct Wrap<'a> {
    /// Opens a channel named in the text (`#name` chips).
    pub on_channel: Option<Rc<dyn Fn(String, &mut App)>>,
    pub window: &'a Window,
    pub width: Pixels,
    pub font: Font,
    pub size: Pixels,
}

/// Opens the card of someone named with `@` (message-body.tsx onMention).
pub type OnMention = Rc<dyn Fn(String, &mut Window, &mut App)>;

thread_local! {
    static ON_MENTION: std::cell::RefCell<Option<OnMention>> = Default::default();
}

pub fn set_on_mention(open: OnMention) {
    ON_MENTION.with(|m| *m.borrow_mut() = Some(open));
}

pub fn ui_font(size: f32) -> (Font, Pixels) {
    (font(crate::theme::ui_font()), px(size))
}

/// `on_spoiler` runs when a hidden spoiler is clicked (the caller remembers it as revealed).
pub fn message_body(
    id: &str,
    src: &str,
    my_username: &str,
    revealed: bool,
    on_spoiler: Rc<dyn Fn(&mut App)>,
    wrap: Option<&Wrap>,
) -> AnyElement {
    let blocks = markdown::blocks(src);
    // The paragraph's text size, for sized text (the chat's `--chat-font-size`).
    let base = wrap.map_or(px(15.), |w| w.size);
    let mut col = div().w_full().flex().flex_col().gap(px(2.));
    for (n, block) in blocks.into_iter().enumerate() {
        let key = format!("{id}-{n}");
        let el: AnyElement = match block {
            Block::Para(text) => line_wrapped(&key, &text, my_username, revealed, on_spoiler.clone(), wrap, base, 1.55).into_any_element(),
            // `.message-heading`: 19 / 16 / 14px, bold, 1.3 lines, 4px above and 2px below.
            Block::Heading(level, text) => {
                let size = match level {
                    1 => 19.,
                    2 => 16.,
                    _ => 14.,
                };
                div()
                    .mt(px(4.))
                    .mb(px(2.))
                    .text_size(px(size))
                    .line_height(px(size * 1.3))
                    .font_weight(FontWeight::BOLD)
                    .text_color(Theme::ink())
                    .child(line(&key, &text, my_username, revealed, on_spoiler.clone(), size, 1.3))
                    .into_any_element()
            }
            // `.messages blockquote`: a 3px lavender edge, 10px in, the text a little faded.
            Block::Quote(text) => div()
                .my(px(2.))
                .pl(px(10.))
                .py(px(1.))
                .border_l(px(3.))
                .border_color(Theme::lavender())
                .text_color(Theme::ink())
                .opacity(0.92)
                .child(line(&key, &text, my_username, revealed, on_spoiler.clone(), f32::from(base), 1.55))
                .into_any_element(),
            // `.message-subtext`: 0.78em, muted, 1.35 lines.
            Block::Subtext(text) => div()
                .text_size(px(12.48))
                .line_height(px(16.85))
                .text_color(Theme::muted())
                .child(line(&key, &text, my_username, revealed, on_spoiler.clone(), 12.48, 1.35))
                .into_any_element(),
            Block::Code(code) => div()
                .w_full()
                .px_3()
                .py_2()
                .rounded(px(8.))
                .bg(Theme::paper())
                .border_1()
                .border_color(Theme::line())
                .font_family("Menlo")
                .text_size(px(12.5))
                .text_color(Theme::ink())
                .child(code.trim_end().to_string())
                .into_any_element(),
        };
        col = col.child(el);
    }
    col.into_any_element()
}

fn line(id: &str, src: &str, my_username: &str, revealed: bool, on_spoiler: Rc<dyn Fn(&mut App)>, base: f32, ratio: f32) -> impl IntoElement {
    line_wrapped(id, src, my_username, revealed, on_spoiler, None, px(base), ratio)
}

/// One line of text with the Plus! effects drawn (the formatting menu's effect buttons use it).
pub fn fx_label(id: &str, src: &str, size: f32, line_height: f32) -> AnyElement {
    line_wrapped(id, src, "", true, Rc::new(|_| {}), None, px(size), line_height / size).into_any_element()
}

/// `base` is the paragraph's text size and `ratio` its line height over it; sized and raised text is
/// laid out from them.
#[allow(clippy::too_many_arguments)]
fn line_wrapped(
    id: &str,
    src: &str,
    my_username: &str,
    revealed: bool,
    on_spoiler: Rc<dyn Fn(&mut App)>,
    wrap: Option<&Wrap>,
    base: Pixels,
    ratio: f32,
) -> impl IntoElement {
    let (mut parsed, geo) = crate::rich_fx::prepare(markdown::inline(src, my_username));
    let on_channel = wrap.and_then(|w| w.on_channel.clone());
    if !geo.is_empty() {
        return segmented(id, parsed, &geo, revealed, on_spoiler, on_channel, base, ratio);
    }
    if let Some(wrap) = wrap {
        pretty(&mut parsed.text, wrap);
    }
    let (bits, letters, ticks) = flatten(&parsed, revealed, crate::rich_fx::now());
    let runs = bits.into_iter().map(|(_, r)| r).collect();
    let Inline { text, links, spoilers, emojis, .. } = parsed;
    let styled = StyledText::new(SharedString::from(text)).with_runs(runs);
    // Custom emoji: their slots are in the text; the images are painted over them.
    let painter = (!emojis.is_empty()).then(|| emoji_painter(styled.layout().clone(), emojis));
    let fx = (ticks.any() || !letters.is_empty()).then(|| crate::rich_fx::painter(styled.layout().clone(), letters, ticks));
    let hidden = !revealed && !spoilers.is_empty();
    div()
        .relative()
        .w_full()
        .children(painter)
        .child(clickable(SharedString::from(id.to_string()), styled, links, if hidden { spoilers } else { Vec::new() }, on_spoiler, on_channel))
        .children(fx)
        .into_any_element()
}

/// The text, with its links, mentions, channel chips and hidden spoilers taking clicks.
fn clickable(
    id: SharedString,
    styled: StyledText,
    links: Vec<(Range<usize>, String)>,
    spoilers: Vec<Range<usize>>,
    on_spoiler: Rc<dyn Fn(&mut App)>,
    on_channel: Option<Rc<dyn Fn(String, &mut App)>>,
) -> AnyElement {
    let mut ranges: Vec<Range<usize>> = links.iter().map(|(r, _)| r.clone()).collect();
    ranges.extend(spoilers);
    if ranges.is_empty() {
        return styled.into_any_element();
    }
    let urls: Vec<String> = links.into_iter().map(|(_, u)| u).collect();
    InteractiveText::new(id, styled)
        .on_click(ranges, move |ix, window, cx| {
            if let Some(url) = urls.get(ix) {
                if let Some(name) = url.strip_prefix("mention:") {
                    if let Some(open) = ON_MENTION.with(|m| m.borrow().clone()) {
                        open(name.to_string(), window, cx);
                    }
                    return;
                }
                match (url.strip_prefix("channel:"), &on_channel) {
                    (Some(id), Some(open)) => open(id.to_string(), cx),
                    (Some(_), None) => {}
                    _ => cx.open_url(url),
                }
            } else {
                on_spoiler(cx);
            }
        })
        .into_any_element()
}

/// A paragraph with sized or raised text (`[size=…]`, sup/sub, small caps, wide letters, the
/// sparkle's stars): laid out word by word, each run of same-sized letters its own text, sitting on
/// one baseline. Words wrap as the browser wraps them; a word never breaks.
#[allow(clippy::too_many_arguments)]
fn segmented(
    id: &str,
    parsed: Inline,
    geo: &[(Range<usize>, crate::rich_fx::Geo)],
    revealed: bool,
    on_spoiler: Rc<dyn Fn(&mut App)>,
    on_channel: Option<Rc<dyn Fn(String, &mut App)>>,
    base: Pixels,
    ratio: f32,
) -> AnyElement {
    use crate::rich_fx::Place;
    let (bits, letters, ticks) = flatten(&parsed, revealed, crate::rich_fx::now());
    let text = &parsed.text;
    let hidden = !revealed && !parsed.spoilers.is_empty();
    // Pieces: (range, place, ends a word, a line break follows).
    let mut pieces: Vec<(Range<usize>, Place, bool, bool)> = Vec::new();
    let mut open: Option<(usize, Place)> = None;
    for (b, ch) in text.char_indices() {
        if ch == '\n' {
            if let Some((s, p)) = open.take() {
                pieces.push((s..b, p, true, false));
            }
            match pieces.last_mut() {
                Some(last) => {
                    last.2 = true;
                    last.3 = true;
                }
                None => pieces.push((b..b, Place::PLAIN, true, true)),
            }
            continue;
        }
        let place = crate::rich_fx::place_at(geo, b);
        if let Some((s, p)) = open
            && (p != place || p.spacing > 0.)
        {
            pieces.push((s..b, p, false, false));
            open = None;
        }
        if open.is_none() {
            open = Some((b, place));
        }
        if ch.is_whitespace() {
            let (s, p) = open.take().unwrap_or((b, place));
            pieces.push((s..b + ch.len_utf8(), p, true, false));
        }
    }
    if let Some((s, p)) = open.take() {
        pieces.push((s..text.len(), p, true, false));
    }

    let (ascent, descent) = crate::fonts::bytes(crate::theme::ui_font()).map(|b| crate::fonts::vertical_metrics(&b)).unwrap_or((0.95, 0.25));
    let base_f = f32::from(base);
    let base_lh = base_f * ratio;
    // How far the baseline sits above the bottom of a line box.
    let above_bottom = |lh: f32, size: f32| (lh - (ascent + descent) * size) / 2. + descent * size;
    let reference = above_bottom(base_lh, base_f);
    let mut rows = div().w_full().flex().flex_wrap().items_end();
    let mut word: Vec<AnyElement> = Vec::new();
    let take_word = |word: &mut Vec<AnyElement>| div().flex().flex_none().items_end().min_h(px(base_lh)).children(std::mem::take(word));
    for (n, (range, place, ends_word, breaks)) in pieces.into_iter().enumerate() {
        if !range.is_empty() {
            let size = base_f * place.scale;
            // `.fx-size { line-height: 1.25 }`; smaller text keeps the paragraph's leading.
            let lh = if place.scale > 1. { size * 1.25 } else { size * ratio };
            let top = above_bottom(lh, size) - reference + place.shift * base_f;
            let mut runs = Vec::new();
            for (r, run) in &bits {
                let (s, e) = (r.start.max(range.start), r.end.min(range.end));
                if s < e {
                    runs.push(TextRun { len: e - s, ..run.clone() });
                }
            }
            let local = |r: &Range<usize>| -> Option<Range<usize>> {
                let (s, e) = (r.start.max(range.start), r.end.min(range.end));
                (s < e).then(|| s - range.start..e - range.start)
            };
            let styled = StyledText::new(SharedString::from(text[range.clone()].to_string())).with_runs(runs);
            let mine: Vec<crate::rich_fx::Letter> = letters
                .iter()
                .filter(|l| range.contains(&l.ix))
                .map(|l| crate::rich_fx::Letter { ix: l.ix - range.start, ..l.clone() })
                .collect();
            let emojis: Vec<(usize, String)> = parsed.emojis.iter().filter(|(at, _)| range.contains(at)).map(|(at, u)| (at - range.start, u.clone())).collect();
            let links: Vec<(Range<usize>, String)> = parsed.links.iter().filter_map(|(r, u)| Some((local(r)?, u.clone()))).collect();
            let spoilers: Vec<Range<usize>> = if hidden { parsed.spoilers.iter().filter_map(&local).collect() } else { Vec::new() };
            let painter = (!emojis.is_empty()).then(|| emoji_painter(styled.layout().clone(), emojis));
            let fx = (ticks.any() || !mine.is_empty()).then(|| crate::rich_fx::painter(styled.layout().clone(), mine, ticks));
            word.push(
                div()
                    .relative()
                    .flex_none()
                    .top(px(top))
                    .text_size(px(size))
                    .line_height(px(lh))
                    .when(place.spacing > 0., |d| d.mr(px(place.spacing * base_f)))
                    .children(painter)
                    .child(clickable(SharedString::from(format!("{id}-p{n}")), styled, links, spoilers, on_spoiler.clone(), on_channel.clone()))
                    .children(fx)
                    .into_any_element(),
            );
        }
        if ends_word && !word.is_empty() {
            rows = rows.child(take_word(&mut word));
        }
        if breaks {
            rows = rows.child(div().w_full().h(px(0.)));
        }
    }
    if !word.is_empty() {
        rows = rows.child(take_word(&mut word));
    }
    rows.into_any_element()
}

/// `.custom-emoji`: 1.35em square, `object-fit: contain`, its bottom 0.3em under the baseline, drawn
/// where the text left room for it.
fn emoji_painter(layout: gpui::TextLayout, emojis: Vec<(usize, String)>) -> impl IntoElement {
    gpui::canvas(
        |_, _, _| {},
        move |_, _, window, cx| {
            let style = window.text_style();
            let rem = window.rem_size();
            let size = f32::from(style.font_size.to_pixels(rem));
            let line_height = f32::from(style.line_height_in_pixels(rem));
            let (ascent, descent) = crate::fonts::bytes(crate::theme::ui_font())
                .map(|b| crate::fonts::vertical_metrics(&b))
                .unwrap_or((0.95, 0.25));
            // The CSS baseline: half the leading above the font's own box.
            let baseline = (line_height - (ascent + descent) * size) / 2. + ascent * size;
            let side = 1.35 * size;
            let slot = crate::markdown::EMOJI_SLOT.chars().count() as f32 * 0.2 * size;
            for (ix, url) in &emojis {
                let Some(at) = layout.position_for_index(*ix) else { continue };
                let source = gpui::Resource::Uri(url.clone().into());
                let Some(Ok(image)) = window.use_asset::<gpui::ImgResourceLoader>(&source, cx) else { continue };
                let natural = image.size(0);
                let (w, h) = (f32::from(natural.width.0 as f32), f32::from(natural.height.0 as f32));
                let scale = if w > 0. && h > 0. { (side / w).min(side / h) } else { 1. };
                let (dw, dh) = (w * scale, h * scale);
                let top = f32::from(at.y) + baseline + 0.3 * size - side + (side - dh) / 2.;
                let left = f32::from(at.x) + (slot - side) / 2. + (side - dw) / 2.;
                let bounds = gpui::Bounds::new(gpui::point(px(left), px(top)), gpui::size(px(dw), px(dh)));
                let _ = window.paint_image(bounds, gpui::Corners::default(), image, 0, false);
            }
        },
    )
    .absolute()
    .top_0()
    .left_0()
    .size_full()
}

/// Chrome's `text-wrap: pretty`, the part that shows: when a paragraph's last line would be a single
/// word, the word before it moves down too. The space between them becomes a line break, which keeps
/// every byte offset (styles, links) where it was.
pub(crate) fn pretty(text: &mut String, wrap: &Wrap) {
    let mut wrapper = wrap.window.text_system().line_wrapper(wrap.font.clone(), wrap.size);
    let mut breaks = Vec::new();
    let mut offset = 0;
    for hard in text.split('\n') {
        // A hair of slack: only break where the line surely wraps, never one that would just fit.
        let starts: Vec<usize> = wrapper.wrap_line(&[LineFragment::text(hard)], wrap.width + px(1.)).map(|b| b.ix).collect();
        if let Some(&last_start) = starts.last() {
            let orphan = !hard[last_start..].trim().contains(char::is_whitespace);
            let prev_start = starts.len().checked_sub(2).map_or(0, |i| starts[i]);
            let prev = hard[prev_start..last_start].trim_end();
            if orphan && let Some(space) = prev.rfind(' ') && space > 0 {
                breaks.push(offset + prev_start + space);
            }
        }
        offset += hard.len() + 1;
    }
    for at in breaks {
        text.replace_range(at..at + 1, "\n");
    }
}

/// Spans can nest (**bold *and italic***); gpui wants runs that do not overlap, so split the text
/// at every span edge and merge the styles that cover each piece. Letters that move or carry a halo
/// come back as [`Letter`](crate::rich_fx::Letter)s (their own run is then see-through), with what
/// kinds of change the line has. `t` is the effects' clock.
fn flatten(parsed: &Inline, revealed: bool, t: f32) -> (Vec<(Range<usize>, TextRun)>, Vec<crate::rich_fx::Letter>, crate::rich_fx::Ticks) {
    use crate::rich_fx::{Fx, Letter, Ticks};
    let effect = |span: &Span| match span {
        Span::Effect(n) => crate::rich_fx::fx(*n),
        _ => None,
    };
    let drawn = |f: Fx| matches!(f, Fx::Glow | Fx::Shadow | Fx::Outline | Fx::Sparkle | Fx::Wave | Fx::Shake | Fx::Bounce);
    // Every span edge splits the text; each piece gets the styles of all spans covering it
    // (spans nest: **bold *and italic***), and the gaps get the plain message style.
    let mut edges: Vec<usize> = parsed.spans.iter().flat_map(|(r, _)| [r.start, r.end]).collect();
    let mut ticks = Ticks::default();
    // Gradients and rainbows colour each letter on its own (background-clip: text), and moving or
    // glowing letters are drawn one by one.
    for (range, span) in &parsed.spans {
        let f = effect(span);
        if let Some(f) = f
            && !range.is_empty()
        {
            ticks.add(f);
        }
        if matches!(span, Span::Gradient(..)) || f.is_some_and(|f| f == Fx::Rainbow || drawn(f)) {
            edges.extend(parsed.text[range.clone()].char_indices().map(|(i, _)| range.start + i));
        }
    }
    edges.push(0);
    edges.push(parsed.text.len());
    edges.sort_unstable();
    edges.dedup();
    let phase = crate::rich_fx::rainbow_phase(t);
    let mut runs = Vec::new();
    let mut letters = Vec::new();
    for pair in edges.windows(2) {
        let (start, end) = (pair[0], pair[1]);
        if start >= end {
            continue;
        }
        let mut look = Look::default();
        let mut letter = Letter { ix: start, text: SharedString::default(), run: look.run(0), motion: None, glow: false, shadow: false, outline: false, sparkle: false };
        let mut drawn_here = false;
        let mut blink_off = false;
        // Outer spans first, so the innermost colour and motion win.
        let mut covering: Vec<&(Range<usize>, Span)> = parsed.spans.iter().filter(|(r, _)| r.start <= start && end <= r.end).collect();
        covering.sort_by_key(|(r, _)| std::cmp::Reverse(r.len()));
        for (range, span) in covering {
            look.apply(*span, revealed);
            // Where this letter sits along the gradient.
            let along = || {
                let letters = parsed.text[range.clone()].chars().count().max(2) - 1;
                parsed.text[range.start..start].chars().count() as f32 / letters as f32
            };
            if let Span::Gradient(from, to) = span {
                look.color = Some(lerp(*from, *to, along()));
            }
            let Some(f) = effect(span) else { continue };
            drawn_here |= drawn(f);
            match f {
                Fx::Rainbow => look.color = Some(rainbow_at((along() * 0.5 + phase).rem_euclid(1.))),
                Fx::Blink => blink_off |= !crate::rich_fx::blink_on(t),
                Fx::Outline => look.outline = true,
                Fx::Glow => letter.glow = true,
                Fx::Shadow => letter.shadow = true,
                Fx::Sparkle => letter.sparkle = true,
                Fx::Wave | Fx::Shake | Fx::Bounce => {
                    let order = parsed.text[range.start..start].chars().filter(|c| !c.is_whitespace()).count() as u32;
                    letter.motion = Some((f, order));
                }
                _ => {}
            }
        }
        letter.outline = look.outline;
        let mut run = look.run(end - start);
        if blink_off {
            // `.fx-blink` takes the whole span to opacity 0.
            run.color = run.color.opacity(0.);
            run.background_color = None;
        }
        let piece = &parsed.text[start..end];
        if drawn_here && !piece.trim().is_empty() {
            letter.text = SharedString::from(piece.to_string());
            letter.run = run.clone();
            letters.push(letter);
            run.color = gpui::transparent_black();
            run.underline = None;
            run.strikethrough = None;
        }
        runs.push((start..end, run));
    }
    (runs, letters, ticks)
}

/// A colour along `from` → `to` (the formatting menu's gradient previews too).
pub fn lerp_color(from: u32, to: u32, t: f32) -> Hsla {
    lerp(from, to, t)
}

fn lerp(from: u32, to: u32, t: f32) -> Hsla {
    let ch = |c: u32, shift: u32| ((c >> shift) & 0xff) as f32;
    let mix = |shift: u32| (ch(from, shift) + (ch(to, shift) - ch(from, shift)) * t.clamp(0., 1.)).round() as u32;
    gpui::rgb(mix(16) << 16 | mix(8) << 8 | mix(0)).into()
}

/// `.fx-rainbow`'s stops: its 200%-wide gradient shows half at a time and drifts.
/// The colour at `u` (0..1) across the whole gradient (it repeats, so the drift wraps round).
fn rainbow_at(u: f32) -> Hsla {
    const STOPS: [u32; 8] = [0xff4d4d, 0xff9f1a, 0xffe14d, 0x3ddc84, 0x3ea6ff, 0x8e5cff, 0xff4dd8, 0xff4d4d];
    let pos = (u.clamp(0., 1.) * 7.).min(6.999);
    let i = pos.floor() as usize;
    lerp(STOPS[i], STOPS[i + 1], pos - i as f32)
}

/// The web's inline styles (app/globals.css): `.mention` 22% lavender (40% when it is you), weight
/// 600; `.inline-code` monospace on 12% ink; `.spoiler` 82% ink with clear text, 10% once revealed;
/// links are plain message text.
pub static UNDERLINE_LINKS: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[derive(Default)]
struct Look {
    family: Option<&'static str>,
    weight: Option<FontWeight>,
    italic: bool,
    mono: bool,
    color: Option<Hsla>,
    background: Option<Hsla>,
    underline: bool,
    strike: bool,
    /// `.fx-outline`: weight 800.
    outline: bool,
}

impl Look {
    fn apply(&mut self, span: Span, revealed: bool) {
        let ink: Hsla = Theme::ink().into();
        match span {
            Span::Bold => self.weight = Some(FontWeight::BOLD),
            Span::Italic => self.italic = true,
            Span::Underline => self.underline = true,
            Span::Strike => self.strike = true,
            Span::Code => {
                self.mono = true;
                self.background = Some(ink.opacity(0.12));
            }
            // `[data-underline-links="on"] a`: Settings → Accessibility → Always underline links.
            Span::Link => self.underline |= UNDERLINE_LINKS.load(std::sync::atomic::Ordering::Relaxed),
            Span::Channel => {
                // `.mention.mention-channel`: measured at weight 400 (the channel rule overrides 600).
                let lavender: Hsla = Theme::lavender().into();
                self.background = Some(lavender.opacity(0.22));
                self.color = Some(lavender);
            }
            Span::Mention { me } => {
                let lavender: Hsla = Theme::lavender().into();
                self.background = Some(lavender.opacity(if me { 0.40 } else { 0.22 }));
                self.color = Some(lavender);
                self.weight = Some(FontWeight::SEMIBOLD);
            }
            // `.mention-everyone`
            Span::Everyone => {
                let amber: Hsla = gpui::rgb(0xf59e0b).into();
                self.background = Some(amber.opacity(0.22));
                self.color = Some(gpui::rgb(0xfbbf24).into());
            }
            // `.mention-role`: the role's colour on 18% of itself.
            Span::Role(c) => {
                let color: Hsla = gpui::rgb(c).into();
                self.background = Some(color.opacity(0.18));
                self.color = Some(color);
            }
            Span::Color(c) => self.color = Some(gpui::rgb(c).into()),
            // `.fx-highlight`: the soft highlighter colour with dark text on it.
            Span::Highlight(c) => {
                self.background = Some(gpui::rgb(c).into());
                self.color = Some(gpui::rgb(0x1b1b1f).into());
            }
            Span::Font(n) => self.family = markdown::TEXT_FONTS.get(n as usize).map(|f| f.2),
            // Per-letter colours and the effects are set in flatten(); sizes in segmented().
            Span::Gradient(..) | Span::Size(_) | Span::Effect(_) => {}
            Span::Spoiler => {
                if revealed {
                    self.background = Some(ink.opacity(0.10));
                } else {
                    self.background = Some(ink.opacity(0.82));
                    self.color = Some(gpui::transparent_black());
                }
            }
        }
    }

    fn run(&self, len: usize) -> TextRun {
        let mut face = font(if self.mono { "Menlo" } else { self.family.unwrap_or(crate::theme::ui_font()) });
        face.weight = if self.outline { FontWeight::EXTRA_BOLD } else { self.weight.unwrap_or(FontWeight::NORMAL) };
        if self.italic {
            face.style = FontStyle::Italic;
        }
        TextRun {
            len,
            font: face,
            color: self.color.unwrap_or(Theme::ink().into()),
            background_color: self.background,
            underline: self.underline.then_some(UnderlineStyle { thickness: px(1.), color: None, wavy: false }),
            strikethrough: self.strike.then_some(StrikethroughStyle { thickness: px(1.), color: None }),
        }
    }
}

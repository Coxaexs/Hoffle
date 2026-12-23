//! The Messenger Plus! effects a gpui `TextRun` cannot carry (lib/text-style.ts and the `.fx-*` rules
//! in globals.css): sizes, superscript / subscript, small caps, wide letters, upside-down and mirrored
//! text, the sparkle's stars, and the moving ones (wave, bounce, shake, blink, the rainbow's drift,
//! the sparkle's glow) plus the halos (glow, shadow, outline).
//!
//! Text that changes shape (sizes, sup/sub, caps, wide, the stars) is laid out by rich.rs in pieces;
//! letters that move or carry a halo are drawn over their place in the laid-out text by [`painter`].
//! Moving letters redraw their view on a timer, and only while they are on screen.

use std::cell::RefCell;
use std::collections::HashMap;
use std::ops::Range;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use gpui::{App, EntityId, Hsla, IntoElement, Pixels, SharedString, Styled, TextLayout, TextRun, Window, canvas, point, px};

use crate::markdown::{Inline, Span, TEXT_EFFECTS, TEXT_SIZES};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Fx {
    Rainbow,
    Glow,
    Shadow,
    Outline,
    Wave,
    Shake,
    Bounce,
    Blink,
    Sparkle,
    Flip,
    Mirror,
    Wide,
    Caps,
    Sup,
    Sub,
}

/// The effect at TEXT_EFFECTS' index `n`.
pub fn fx(n: u8) -> Option<Fx> {
    Some(match TEXT_EFFECTS.get(n as usize)?.0 {
        "rainbow" => Fx::Rainbow,
        "glow" => Fx::Glow,
        "shadow" => Fx::Shadow,
        "outline" => Fx::Outline,
        "wave" => Fx::Wave,
        "shake" => Fx::Shake,
        "bounce" => Fx::Bounce,
        "blink" => Fx::Blink,
        "sparkle" => Fx::Sparkle,
        "flip" => Fx::Flip,
        "mirror" => Fx::Mirror,
        "wide" => Fx::Wide,
        "caps" => Fx::Caps,
        "sup" => Fx::Sup,
        "sub" => Fx::Sub,
        _ => return None,
    })
}

/// Seconds on the one clock every effect runs on.
pub fn now() -> f32 {
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_secs_f32()
}

/// macOS "Reduce motion" (System Settings → Accessibility → Display), the web's
/// `prefers-reduced-motion: reduce`: the rainbow, sparkle, blink and letters stand still. Asked at
/// most every 2 seconds.
pub fn reduce_motion() -> bool {
    thread_local! {
        static CACHE: std::cell::Cell<Option<(Instant, bool)>> = const { std::cell::Cell::new(None) };
    }
    CACHE.with(|c| {
        if let Some((at, v)) = c.get()
            && at.elapsed() < Duration::from_secs(2)
        {
            return v;
        }
        let v = ask_reduce_motion();
        c.set(Some((Instant::now(), v)));
        v
    })
}

#[cfg(target_os = "macos")]
fn ask_reduce_motion() -> bool {
    use objc::{class, msg_send, sel, sel_impl};
    // SAFETY: a plain getter on the shared NSWorkspace.
    unsafe {
        let workspace: *mut objc::runtime::Object = msg_send![class!(NSWorkspace), sharedWorkspace];
        if workspace.is_null() {
            return false;
        }
        let v: objc::runtime::BOOL = msg_send![workspace, accessibilityDisplayShouldReduceMotion];
        v != objc::runtime::NO
    }
}

#[cfg(not(target_os = "macos"))]
fn ask_reduce_motion() -> bool {
    false
}

/// What changes a letter's size or place: `[size=…]`, sup/sub, a small capital, a sparkle star,
/// `[wide]`.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Geo {
    Scale(f32),
    Sup,
    Sub,
    Star,
    Wide,
}

/// A letter's size, its baseline shift (down is positive) and the space after it, in ems of the
/// paragraph's text.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Place {
    pub scale: f32,
    pub shift: f32,
    pub spacing: f32,
}

impl Place {
    pub const PLAIN: Place = Place { scale: 1., shift: 0., spacing: 0. };
}

/// `.fx-sparkle::before/::after`'s star colour.
const STAR_GOLD: u32 = 0xf5c542;
const STAR: char = '✦';

/// The parsed line with the text-changing effects applied (caps, flip, mirror, the sparkle's stars),
/// and the ranges that change size or place.
pub fn prepare(mut inline: Inline) -> (Inline, Vec<(Range<usize>, Geo)>) {
    let effects: Vec<(Range<usize>, Fx)> = inline
        .spans
        .iter()
        .filter_map(|(r, s)| match s {
            Span::Effect(n) => fx(*n).map(|f| (r.clone(), f)),
            _ => None,
        })
        .collect();
    let mut geo = Vec::new();
    if effects.iter().any(|(r, f)| matches!(f, Fx::Flip | Fx::Mirror | Fx::Caps | Fx::Sparkle) && !r.is_empty()) {
        geo = rewrite(&mut inline, &effects);
    }
    for (r, s) in &inline.spans {
        if r.is_empty() {
            continue;
        }
        match s {
            Span::Size(n) => geo.push((r.clone(), Geo::Scale(TEXT_SIZES.get(*n as usize).map_or(1., |s| s.1)))),
            Span::Effect(n) => match fx(*n) {
                Some(Fx::Sup) => geo.push((r.clone(), Geo::Sup)),
                Some(Fx::Sub) => geo.push((r.clone(), Geo::Sub)),
                Some(Fx::Wide) => geo.push((r.clone(), Geo::Wide)),
                _ => {}
            },
            _ => {}
        }
    }
    (inline, geo)
}

/// Rebuilds the text letter by letter: `.fx-caps` (lower case drawn as smaller capitals, as Chrome
/// synthesises small-caps), `.fx-flip` (rotate(180deg): turned letters in reverse order),
/// `.fx-mirror` (scaleX(-1): mirrored letters in reverse order) and the sparkle's ✦ either side.
/// Every range is carried over to where its letters went.
fn rewrite(inline: &mut Inline, effects: &[(Range<usize>, Fx)]) -> Vec<(Range<usize>, Geo)> {
    let old = std::mem::take(&mut inline.text);
    let chars: Vec<(usize, char)> = old.char_indices().collect();
    let n = chars.len();
    let char_at = |byte: usize| chars.partition_point(|(b, _)| *b < byte);
    let mut order: Vec<usize> = (0..n).collect();
    let mut flips = vec![0u8; n];
    let mut mirrors = vec![0u8; n];
    let mut caps = vec![false; n];
    let mut sparkles: Vec<(usize, usize)> = Vec::new();
    // Outer effects first, so a turn inside a turn lands where it should.
    let mut sorted: Vec<&(Range<usize>, Fx)> = effects.iter().collect();
    sorted.sort_by_key(|(r, _)| (r.start, std::cmp::Reverse(r.end)));
    for (r, f) in sorted {
        let (a, b) = (char_at(r.start), char_at(r.end));
        if a >= b {
            continue;
        }
        match f {
            Fx::Flip | Fx::Mirror => {
                let counts = if *f == Fx::Flip { &mut flips } else { &mut mirrors };
                for c in &mut counts[a..b] {
                    *c ^= 1;
                }
                let at: Vec<usize> = (0..n).filter(|p| (a..b).contains(&order[*p])).collect();
                if let (Some(&lo), Some(&hi)) = (at.first(), at.last()) {
                    order[lo..=hi].reverse();
                }
            }
            Fx::Caps => caps[a..b].iter_mut().for_each(|c| *c = true),
            Fx::Sparkle => sparkles.push((a, b)),
            _ => {}
        }
    }
    let mut star_before = vec![false; n];
    let mut star_after = vec![false; n];
    for (a, b) in sparkles {
        let at: Vec<usize> = (0..n).filter(|p| (a..b).contains(&order[*p])).collect();
        if let (Some(&lo), Some(&hi)) = (at.first(), at.last()) {
            star_before[order[lo]] = true;
            star_after[order[hi]] = true;
        }
    }
    let mut text = String::with_capacity(old.len() + 8);
    let mut placed: Vec<Range<usize>> = vec![0..0; n];
    let mut geo = Vec::new();
    let mut stars = Vec::new();
    for &c in &order {
        let ch = chars[c].1;
        let start = text.len();
        fn star(text: &mut String, geo: &mut Vec<(Range<usize>, Geo)>, stars: &mut Vec<Range<usize>>) {
            let s = text.len();
            text.push(STAR);
            geo.push((s..text.len(), Geo::Star));
            stars.push(s..text.len());
        }
        if star_before[c] {
            star(&mut text, &mut geo, &mut stars);
        }
        let mut letter = ch;
        if flips[c] == 1 {
            letter = turned(letter);
        }
        if mirrors[c] == 1 {
            letter = mirrored(letter);
        }
        if caps[c] && letter.is_lowercase() {
            let s = text.len();
            text.extend(letter.to_uppercase());
            geo.push((s..text.len(), Geo::Scale(0.7)));
        } else {
            text.push(letter);
        }
        if star_after[c] {
            star(&mut text, &mut geo, &mut stars);
        }
        placed[c] = start..text.len();
    }
    let end = text.len();
    let remap = |r: &Range<usize>| -> Range<usize> {
        let (a, b) = (char_at(r.start), char_at(r.end));
        if a >= b {
            let p = if a < n { placed[a].start } else { end };
            return p..p;
        }
        let lo = placed[a..b].iter().map(|p| p.start).min().unwrap_or(0);
        let hi = placed[a..b].iter().map(|p| p.end).max().unwrap_or(0);
        lo..hi
    };
    for (r, _) in &mut inline.spans {
        *r = remap(r);
    }
    for (r, _) in &mut inline.links {
        *r = remap(r);
    }
    for r in &mut inline.spoilers {
        *r = remap(r);
    }
    for (at, _) in &mut inline.emojis {
        let c = char_at(*at);
        *at = if c < n { placed[c].start } else { end };
    }
    inline.spans.extend(stars.into_iter().map(|r| (r, Span::Color(STAR_GOLD))));
    inline.text = text;
    geo
}

/// The usual upside-down stand-ins for rotate(180deg).
fn turned(c: char) -> char {
    const PAIRS: &[(char, char)] = &[
        ('a', 'ɐ'), ('b', 'q'), ('c', 'ɔ'), ('d', 'p'), ('e', 'ǝ'), ('f', 'ɟ'), ('g', 'ƃ'), ('h', 'ɥ'), ('i', 'ᴉ'), ('j', 'ɾ'), ('k', 'ʞ'), ('m', 'ɯ'),
        ('n', 'u'), ('p', 'd'), ('q', 'b'), ('r', 'ɹ'), ('t', 'ʇ'), ('u', 'n'), ('v', 'ʌ'), ('w', 'ʍ'), ('y', 'ʎ'), ('A', '∀'), ('C', 'Ɔ'), ('E', 'Ǝ'),
        ('F', 'Ⅎ'), ('G', '⅁'), ('J', 'ſ'), ('L', '˥'), ('M', 'W'), ('P', 'Ԁ'), ('T', '⊥'), ('U', '∩'), ('V', 'Λ'), ('W', 'M'), ('Y', '⅄'), ('1', 'Ɩ'),
        ('3', 'Ɛ'), ('4', 'ㄣ'), ('6', '9'), ('7', 'ㄥ'), ('9', '6'), ('.', '˙'), (',', '\''), ('\'', ','), ('?', '¿'), ('!', '¡'), ('(', ')'), (')', '('),
        ('[', ']'), (']', '['), ('{', '}'), ('}', '{'), ('<', '>'), ('>', '<'), ('&', '⅋'), ('_', '‾'), ('ı', 'ᴉ'), ('ç', 'ɔ'), ('ş', 's'), ('ğ', 'ƃ'),
        ('ö', 'o'), ('ü', 'n'),
    ];
    PAIRS.iter().find(|(a, _)| *a == c).map_or(c, |(_, b)| *b)
}

/// Mirror-image stand-ins for scaleX(-1).
fn mirrored(c: char) -> char {
    const PAIRS: &[(char, char)] = &[
        ('a', 'ɒ'), ('b', 'd'), ('d', 'b'), ('c', 'ɔ'), ('e', 'ɘ'), ('g', 'ϱ'), ('p', 'q'), ('q', 'p'), ('r', 'ɿ'), ('s', 'ꙅ'), ('t', 'ƚ'), ('z', 'ƹ'),
        ('B', 'ᙠ'), ('C', 'Ɔ'), ('D', 'ᗡ'), ('E', 'Ǝ'), ('F', 'ꟻ'), ('J', 'Ⴑ'), ('K', 'ꓘ'), ('L', '⅃'), ('N', 'И'), ('P', 'ꟼ'), ('Q', 'Ϙ'), ('R', 'Я'),
        ('S', 'Ꙅ'), ('Z', 'Ƹ'), ('3', 'Ɛ'), ('?', '⸮'), ('(', ')'), (')', '('), ('[', ']'), (']', '['), ('{', '}'), ('}', '{'), ('<', '>'), ('>', '<'),
        ('/', '\\'), ('\\', '/'),
    ];
    PAIRS.iter().find(|(a, _)| *a == c).map_or(c, |(_, b)| *b)
}

/// Each letter's size and place from the `geo` ranges covering it, outer ones first (sizes nest as
/// ems do; `vertical-align: super` raises by a third of the parent's size, `sub` lowers by a fifth,
/// and both set `font-size: smaller`, a sixth less).
pub fn place_at(geo: &[(Range<usize>, Geo)], byte: usize) -> Place {
    let mut covering: Vec<&(Range<usize>, Geo)> = geo.iter().filter(|(r, _)| r.start <= byte && byte < r.end).collect();
    covering.sort_by_key(|(r, _)| std::cmp::Reverse(r.len()));
    let (mut scale, mut shift, mut wide) = (1f32, 0f32, false);
    for (_, g) in covering {
        match *g {
            Geo::Scale(f) => scale *= f,
            Geo::Sup => {
                shift -= scale / 3.;
                scale /= 1.2;
            }
            Geo::Sub => {
                shift += scale / 5.;
                scale /= 1.2;
            }
            // `font-size: .7em; vertical-align: .35em` (its own ems).
            Geo::Star => {
                scale *= 0.7;
                shift -= 0.35 * scale;
            }
            Geo::Wide => wide = true,
        }
    }
    Place { scale, shift, spacing: if wide { 0.35 * scale } else { 0. } }
}

/// CSS `cubic-bezier(x1, y1, x2, y2)` at progress `x`.
fn bezier(x1: f32, y1: f32, x2: f32, y2: f32, x: f32) -> f32 {
    let curve = |a: f32, b: f32, t: f32| 3. * a * t * (1. - t).powi(2) + 3. * b * t * t * (1. - t) + t.powi(3);
    let (mut lo, mut hi) = (0f32, 1f32);
    let mut t = x;
    for _ in 0..24 {
        let v = curve(x1, x2, t);
        if (v - x).abs() < 1e-4 {
            break;
        }
        if v < x {
            lo = t;
        } else {
            hi = t;
        }
        t = (lo + hi) / 2.;
    }
    curve(y1, y2, t)
}

fn ease_in_out(x: f32) -> f32 {
    bezier(0.42, 0., 0.58, 1., x)
}

/// Progress through an `alternate` animation of `period` seconds (odd rounds run backwards).
fn alternate(t: f32, period: f32) -> f32 {
    let q = t / period;
    let p = q.rem_euclid(1.);
    if (q.floor() as i64).rem_euclid(2) == 1 { 1. - p } else { p }
}

/// `.fx-rainbow`: the 200%-wide gradient slides one width every 3s.
pub fn rainbow_phase(t: f32) -> f32 {
    if reduce_motion() {
        return 0.;
    }
    (t / 3.).rem_euclid(1.)
}

/// `.fx-blink`: steps(1) to opacity 0 for the second half of 1.1s.
pub fn blink_on(t: f32) -> bool {
    reduce_motion() || (t / 1.1).rem_euclid(1.) < 0.5
}

/// A letter's offset (x and y in px) and scale at time `t`, for wave / bounce / shake letter `i`.
fn motion(kind: Fx, i: u32, t: f32, size: f32) -> (f32, f32, f32) {
    let i = i as f32;
    match kind {
        // fx-wave 1.4s ease-in-out, 80ms apart: up 0.28em at the half.
        Fx::Wave => {
            let p = ((t - i * 0.08) / 1.4).rem_euclid(1.);
            let k = if p < 0.5 { ease_in_out(p * 2.) } else { 1. - ease_in_out((p - 0.5) * 2.) };
            (0., -0.28 * size * k, 1.)
        }
        // fx-bounce 0.9s cubic-bezier(.3,1.6,.5,1) alternate, 60ms apart: up 0.35em and 8% bigger.
        Fx::Bounce => {
            let k = bezier(0.3, 1.6, 0.5, 1., alternate(t - i * 0.06, 0.9));
            (0., -0.35 * size * k, 1. + 0.08 * k)
        }
        // fx-shake 0.35s steps(2), each letter 45ms ahead: steps(2) runs per keyframe gap, so four
        // half-way stops (the ±2° tilt is left out).
        Fx::Shake => {
            let p = ((t + i * 0.045) / 0.35).rem_euclid(1.);
            const STOPS: [(f32, f32); 4] = [(0.5, -0.5), (0., 0.), (-0.5, 0.5), (0., 0.5)];
            let (x, y) = STOPS[((p * 4.) as usize).min(3)];
            (x, y, 1.)
        }
        _ => (0., 0., 1.),
    }
}

/// A letter drawn over its slot: where it is in the laid-out text, the letter, its real colour and
/// font, and what it does.
#[derive(Clone)]
pub struct Letter {
    pub ix: usize,
    pub text: SharedString,
    pub run: TextRun,
    /// Wave / bounce / shake, and the letter's place in the line for its delay.
    pub motion: Option<(Fx, u32)>,
    pub glow: bool,
    pub shadow: bool,
    pub outline: bool,
    pub sparkle: bool,
}

/// Which kinds of change a line has, for how soon it needs drawing again.
#[derive(Clone, Copy, Default, PartialEq, Debug)]
pub struct Ticks {
    /// Wave, bounce, the sparkle's glow, the rainbow's drift.
    pub smooth: bool,
    pub shake: bool,
    pub blink: bool,
}

impl Ticks {
    pub fn any(&self) -> bool {
        self.smooth || self.shake || self.blink
    }

    pub fn add(&mut self, f: Fx) {
        if reduce_motion() {
            return;
        }
        match f {
            Fx::Wave | Fx::Bounce | Fx::Sparkle | Fx::Rainbow => self.smooth = true,
            Fx::Shake => self.shake = true,
            Fx::Blink => self.blink = true,
            _ => {}
        }
    }

    /// Seconds until something visibly changes: 20 frames a second for smooth motion (each frame
    /// renders the whole window, so this is kept low), the shake's 87ms stops (staggered 45ms, taken
    /// every 50ms), the next blink.
    fn due(&self, t: f32) -> f32 {
        let mut d = f32::MAX;
        if self.smooth {
            d = d.min(1. / 20.);
        }
        if self.shake {
            d = d.min(0.05);
        }
        if self.blink {
            let p = (t / 1.1).rem_euclid(1.) * 1.1;
            d = d.min(if p < 0.55 { 0.55 - p } else { 1.1 - p } + 0.004);
        }
        d
    }
}

/// Paints `letters` over `layout` and keeps the view redrawing while it is on screen.
pub fn painter(layout: TextLayout, letters: Vec<Letter>, ticks: Ticks) -> impl IntoElement {
    canvas(
        |_, _, _| {},
        move |bounds, _, window, cx| {
            let t = now();
            if !letters.is_empty() {
                paint_letters(&layout, &letters, t, window, cx);
            }
            // Only while on screen, and while the window is the active one (a covered or hidden
            // window draws no frames, so it stops by itself). HOFFLE_DEV_FX_ALWAYS keeps it going
            // in a window without focus (tests measuring the cost).
            let active = window.is_window_active() || std::env::var_os("HOFFLE_DEV_FX_ALWAYS").is_some();
            if ticks.any() && active && window.content_mask().bounds.intersects(&bounds) {
                schedule(window, cx, ticks.due(t));
            }
        },
    )
    .absolute()
    .top_0()
    .left_0()
    .size_full()
}

fn paint_letters(layout: &TextLayout, letters: &[Letter], t: f32, window: &mut Window, cx: &mut App) {
    let style = window.text_style();
    let size = style.font_size.to_pixels(window.rem_size());
    let lh = layout.line_height();
    let sizef = f32::from(size);
    // Where each letter goes this frame.
    let mut shaped = Vec::with_capacity(letters.len());
    for l in letters {
        let Some(pos) = layout.position_for_index(l.ix) else { continue };
        let still = reduce_motion();
        let (dx, dy, scale) = l.motion.filter(|_| !still).map_or((0., 0., 1.), |(kind, i)| motion(kind, i, t, sizef));
        let run = TextRun { len: l.text.len(), background_color: None, underline: None, strikethrough: None, ..l.run.clone() };
        let mut origin = point(pos.x + px(dx), pos.y + px(dy));
        let (fsize, line) = if scale != 1. {
            let natural = window.text_system().shape_line(l.text.clone(), size, std::slice::from_ref(&run), None).width;
            let big = window.text_system().shape_line(l.text.clone(), size * scale, std::slice::from_ref(&run), None).width;
            // transform-origin: center.
            origin.x -= (big - natural) / 2.;
            origin.y -= lh * (scale - 1.) / 2.;
            (size * scale, lh * scale)
        } else {
            (size, lh)
        };
        shaped.push((l, run, origin, fsize, line));
    }
    let draw = |text: &SharedString, run: &TextRun, color: Hsla, at: gpui::Point<Pixels>, fsize: Pixels, line: Pixels, window: &mut Window, cx: &mut App| {
        let run = TextRun { color, ..run.clone() };
        let _ = window.text_system().shape_line(text.clone(), fsize, &[run], None).paint(at, line, window, cx);
    };
    const RING: [(f32, f32); 8] = [(1., 0.), (0.7071, 0.7071), (0., 1.), (-0.7071, 0.7071), (-1., 0.), (-0.7071, -0.7071), (0., -1.), (0.7071, -0.7071)];
    // Halos first, so no letter's glow lands on the letter before it.
    for (l, run, at, fsize, line) in &shaped {
        let color = run.color;
        let alpha = color.a;
        if l.shadow {
            // text-shadow: 2px 2px 0 currentColor 35%.
            draw(&l.text, run, color.opacity(0.35 * alpha), point(at.x + px(2.), at.y + px(2.)), *fsize, *line, window, cx);
        }
        let halo = |c: Hsla, rings: &[(f32, f32)], window: &mut Window, cx: &mut App| {
            for &(r, a) in rings {
                for (x, y) in RING {
                    draw(&l.text, run, c.opacity(a * alpha), point(at.x + px(x * r), at.y + px(y * r)), *fsize, *line, window, cx);
                }
            }
        };
        if l.glow {
            // 0 0 4px currentColor, 0 0 10px 70%, 0 0 18px 45%, drawn as rings of copies.
            halo(color, &[(1.5, 0.11), (3.0, 0.06), (5.0, 0.03)], window, cx);
        }
        if l.sparkle && !reduce_motion() {
            // fx-sparkle 1.6s ease-in-out alternate up to 0 0 6px #ffd76a, 0 0 12px 60%.
            let k = ease_in_out(alternate(t, 1.6));
            if k > 0.02 {
                halo(gpui::rgb(0xffd76a).into(), &[(1.5, 0.30 * k), (3.5, 0.12 * k)], window, cx);
            }
        }
    }
    for (l, run, at, fsize, line) in &shaped {
        if l.outline {
            // Transparent fill with a 1px stroke in the text colour: the stroke as a ring of copies,
            // then the inside in the chat's background.
            for (x, y) in RING {
                draw(&l.text, run, run.color, point(at.x + px(x * 0.7), at.y + px(y * 0.7)), *fsize, *line, window, cx);
            }
            let bg: Hsla = crate::theme::Theme::chat_bg().into();
            draw(&l.text, run, bg.opacity(run.color.a), *at, *fsize, *line, window, cx);
        } else {
            draw(&l.text, run, run.color, *at, *fsize, *line, window, cx);
        }
    }
}

thread_local! {
    /// The next redraw each view already has coming.
    static TICKS: RefCell<HashMap<EntityId, Instant>> = RefCell::new(HashMap::new());
}

/// Redraws the view being painted in `secs`, unless a redraw is already due sooner.
fn schedule(window: &Window, cx: &mut App, secs: f32) {
    let view = window.current_view();
    let now = Instant::now();
    let due = now + Duration::from_secs_f32(secs.max(0.001));
    let pending = TICKS.with(|t| {
        let mut t = t.borrow_mut();
        if t.get(&view).is_some_and(|at| *at <= due && *at > now) {
            return true;
        }
        t.insert(view, due);
        false
    });
    if pending {
        return;
    }
    cx.spawn(async move |cx| {
        cx.background_executor().timer(due.saturating_duration_since(Instant::now())).await;
        TICKS.with(|t| {
            let mut t = t.borrow_mut();
            if t.get(&view) == Some(&due) {
                t.remove(&view);
            }
        });
        let _ = cx.update(|cx| cx.notify(view));
    })
    .detach();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn caps_and_flip_rewrite() {
        let parsed = crate::markdown::inline("[caps]Ab[/caps] [flip]ab[/flip]", "me");
        let (inline, geo) = prepare(parsed);
        assert_eq!(inline.text, "AB qɐ");
        assert!(geo.iter().any(|(r, g)| *g == Geo::Scale(0.7) && &inline.text[r.clone()] == "B"));
    }

    #[test]
    fn sparkle_stars() {
        let (inline, geo) = prepare(crate::markdown::inline("[sparkle]hi[/sparkle]", "me"));
        assert_eq!(inline.text, "✦hi✦");
        assert_eq!(geo.iter().filter(|(_, g)| *g == Geo::Star).count(), 2);
    }

    #[test]
    fn sup_place() {
        let geo = vec![(0..3, Geo::Sup)];
        let p = place_at(&geo, 1);
        assert!((p.shift + 1. / 3.).abs() < 1e-5 && (p.scale - 1. / 1.2).abs() < 1e-5);
    }
}

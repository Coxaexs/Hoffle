//! The web's VoiceAura (profile-style-parts.tsx, profile-style.css): the ring a styled person wears
//! while speaking, and their join flourish, painted around a voice avatar. The web's CSS transforms
//! of the avatar itself (pop, glitch) have no GPUI counterpart: only fade, fall and shake are kept.

use std::collections::HashMap;
use std::f32::consts::{PI, TAU};
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

use gpui::{AnyElement, Bounds, Hsla, PathBuilder, Pixels, Window, canvas, div, point, prelude::*, px, size};
use serde_json::Value;

const JOIN_SECONDS: f32 = 1.9;
const CONFETTI: [u32; 6] = [0xff4d6d, 0xffd23f, 0x3bd5ff, 0x7cff6b, 0xc77dff, 0xff9f1c];

/// The colour of a styled speaker's tile ring (`.vt-ring`, `--va`); None without a ring.
pub fn tile_ring(style: Option<&Value>, fallback: &str) -> Option<Hsla> {
    style?.get("ring")?.as_str()?;
    Some(ring_color(style, fallback))
}

/// ringColor(): the chosen colour, else the card theme's, else the name's, else the person's.
fn ring_color(style: Option<&Value>, fallback: &str) -> Hsla {
    let text = |key: &str| style.and_then(|s| s.get(key)).and_then(Value::as_str).map(str::to_string);
    let first = |key: &str| style.and_then(|s| s.get(key)).and_then(|v| v.get(0)).and_then(Value::as_str).map(str::to_string);
    let color = text("ringColor").or_else(|| first("theme")).or_else(|| first("nameColors")).unwrap_or_else(|| fallback.to_string());
    hex(&color).unwrap_or_else(|| rgb(0x23a55a))
}

/// Wraps a voice avatar of `px_size` with its owner's aura. `join` is the seat's key when their
/// flourish should play (once per key). Without a ring or flourish the avatar is returned as it was.
pub fn voice_aura(avatar: AnyElement, style: Option<&Value>, fallback: &str, speaking: bool, join: Option<&str>, px_size: f32) -> AnyElement {
    let text = |key: &str| style.and_then(|s| s.get(key)).and_then(Value::as_str).map(str::to_string);
    // HOFFLE_DEV_AURA=<ring>[,<flourish>]: every seat wears them, speaking, for screenshots.
    let dev = std::env::var("HOFFLE_DEV_AURA").ok();
    let mut dev_parts = dev.as_deref().unwrap_or("").split(',').filter(|s| !s.is_empty()).map(str::to_string);
    let ring = dev_parts.next().or_else(|| text("ring"));
    let flourish = dev_parts.next().or_else(|| text("join"));
    let speaking = speaking || dev.is_some();
    let color = ring_color(style, fallback);

    // With the dev flourish every seat replays it every 3s, so a screenshot can catch it.
    let looping = dev.as_deref().is_some_and(|d| d.contains(','));
    let playing = join.or(looping.then_some("dev")).zip(flourish).and_then(|(key, kind)| {
        static PLAYED: OnceLock<Mutex<HashMap<String, Instant>>> = OnceLock::new();
        let mut played = PLAYED.get_or_init(Default::default).lock().unwrap();
        let t = played.entry(key.to_string()).or_insert_with(Instant::now).elapsed().as_secs_f32();
        let t = if looping { t % 3. } else { t };
        (t < JOIN_SECONDS).then_some((kind, t))
    });
    if ring.is_none() && playing.is_none() {
        return avatar;
    }

    // The avatar's own entrance.
    let (mut dx, mut dy, mut opacity) = (0., 0., 1.);
    if let Some((kind, t)) = &playing {
        let t = *t;
        match kind.as_str() {
            "drop" => {
                let k = (t / 0.8).min(1.);
                dy = if k < 0.5 { -1.4 * px_size * (1. - (k * 2.).powi(2)) } else if k < 0.84 { -0.12 * px_size * ((k - 0.5) / 0.34 * PI).sin() } else { 0. };
                opacity = (k * 2.).min(1.);
            }
            "shockwave" | "lightning" if t < 0.5 => (dx, dy) = ((t * 50.).sin() * 0.03 * px_size, (t * 37.).cos() * 0.02 * px_size),
            "portal" => opacity = ((t / 1.2 - 0.25) / 0.4).clamp(0., 1.),
            "smoke" => opacity = ((t - 0.3) / 0.7).clamp(0., 1.),
            "petals" | "bats" => opacity = (t / 0.8).min(1.),
            "pop" | "sparkle" | "confetti" | "hearts" => opacity = (t / 0.2).min(1.),
            "glitch" => opacity = if t < 0.08 || (0.29..0.39).contains(&t) { 0.3 } else { 1. },
            _ => {}
        }
    }

    let back = ring.map(|ring| {
        canvas(
            |_, _, _| {},
            move |bounds, _, window, _| {
                if speaking {
                    static START: OnceLock<Instant> = OnceLock::new();
                    paint_ring(&ring, color, bounds, START.get_or_init(Instant::now).elapsed().as_secs_f32(), window);
                    crate::shell::animation_frame(window);
                }
            },
        )
        .absolute()
        .top_0()
        .left_0()
        .size_full()
    });
    let front = playing.map(|(kind, t)| {
        canvas(
            |_, _, _| {},
            move |bounds, _, window, _| {
                paint_join(&kind, color, bounds, t, window);
                crate::shell::animation_frame(window);
            },
        )
        .absolute()
        .top_0()
        .left_0()
        .size_full()
    });
    div()
        .relative()
        .flex_none()
        .size(px(px_size))
        .children(back)
        .child(div().relative().left(px(dx)).top(px(dy)).opacity(opacity).child(avatar))
        .children(front)
        .into_any_element()
}

fn rgb(v: u32) -> Hsla {
    gpui::rgb(v).into()
}

fn hex(text: &str) -> Option<Hsla> {
    let h = text.strip_prefix('#')?;
    (h.len() == 6).then(|| u32::from_str_radix(h, 16).ok().map(rgb))?
}

fn toward_white(c: Hsla, k: f32) -> Hsla {
    let c = gpui::Rgba::from(c);
    gpui::Rgba { r: c.r + (1. - c.r) * k, g: c.g + (1. - c.g) * k, b: c.b + (1. - c.b) * k, a: c.a }.into()
}

fn fade(c: Hsla, a: f32) -> Hsla {
    Hsla { a: c.a * a.clamp(0., 1.), ..c }
}

/// profile-style-parts.tsx's noise(): the same scatter for the same part.
fn noise(i: usize, salt: f32) -> f32 {
    let x = (i as f64 * 12.9898 + salt as f64 * 78.233).sin() * 43758.5453;
    (x - x.floor()) as f32
}

/// The square the parts are placed in: its centre, and `u` = 1cqw of it.
struct Field {
    x: f32,
    y: f32,
    u: f32,
}

impl Field {
    fn of(bounds: Bounds<Pixels>, scale: f32) -> Self {
        let w = f32::from(bounds.size.width);
        Field { x: f32::from(bounds.origin.x) + w / 2., y: f32::from(bounds.origin.y) + w / 2., u: w * scale / 100. }
    }

    fn square(&self, x: f32, y: f32, r: f32) -> Bounds<Pixels> {
        Bounds::new(point(px(self.x + x - r), px(self.y + y - r)), size(px(2. * r), px(2. * r)))
    }

    /// A filled circle at (x, y) from the centre.
    fn disc(&self, window: &mut Window, x: f32, y: f32, r: f32, color: Hsla) {
        if r > 0.2 {
            window.paint_quad(gpui::fill(self.square(x, y, r), color).corner_radii(px(r)));
        }
    }

    fn circle(&self, window: &mut Window, r: f32, width: f32, color: Hsla, x: f32, y: f32) {
        if r > 0.5 {
            window.paint_quad(gpui::outline(self.square(x, y, r), color, gpui::BorderStyle::Solid).corner_radii(px(r)).border_widths(px(width)));
        }
    }

    fn glow(&self, window: &mut Window, r: f32, blur: f32, spread: f32, color: Hsla) {
        let shadow = gpui::BoxShadow { color, offset: point(px(0.), px(0.)), blur_radius: px(blur), spread_radius: px(spread) };
        window.paint_shadows(self.square(0., 0., r), gpui::Corners::all(px(r)), &[shadow]);
    }

    fn shape(&self, window: &mut Window, points: &[(f32, f32)], color: Hsla, stroke: Option<f32>) {
        let mut path = match stroke {
            Some(w) => PathBuilder::stroke(px(w)),
            None => PathBuilder::fill(),
        };
        for (i, (x, y)) in points.iter().enumerate() {
            let p = point(px(self.x + x), px(self.y + y));
            if i == 0 { path.move_to(p) } else { path.line_to(p) }
        }
        if let Ok(path) = path.build() {
            window.paint_path(path, color);
        }
    }

    /// A shape drawn in its own box (`pts` around 0,0 in -1..1), scaled, turned and moved.
    #[allow(clippy::too_many_arguments)]
    fn stamp(&self, window: &mut Window, pts: &[(f32, f32)], x: f32, y: f32, w: f32, h: f32, turn: f32, color: Hsla) {
        let (s, c) = turn.to_radians().sin_cos();
        let placed: Vec<(f32, f32)> = pts.iter().map(|(px, py)| (x + px * w / 2. * c - py * h / 2. * s, y + px * w / 2. * s + py * h / 2. * c)).collect();
        self.shape(window, &placed, color, None);
    }
}

const STAR: [(f32, f32); 8] = [(0., -1.), (0.18, -0.18), (1., 0.), (0.18, 0.18), (0., 1.), (-0.18, 0.18), (-1., 0.), (-0.18, -0.18)];
const HEART: [(f32, f32); 12] = [(0., 1.), (-0.7, 0.4), (-1., -0.2), (-0.85, -0.75), (-0.45, -0.95), (-0.1, -0.75), (0., -0.55), (0.1, -0.75), (0.45, -0.95), (0.85, -0.75), (1., -0.2), (0.7, 0.4)];
const PETAL: [(f32, f32); 8] = [(-1., -1.), (-0.1, -0.85), (0.7, -0.3), (1., 1.), (0.6, 0.9), (0.1, 0.85), (-0.7, 0.3), (-0.95, -0.4)];
const BAT: [(f32, f32); 15] = [(0., -0.3), (-0.33, -0.85), (-0.55, -0.45), (-1., -0.15), (-0.7, 0.1), (-0.6, 0.45), (-0.3, 0.15), (-0.15, 0.45), (0., 0.15), (0.15, 0.45), (0.3, 0.15), (0.6, 0.45), (1., -0.15), (0.55, -0.45), (0.33, -0.85)];
const BOLT: [(f32, f32); 6] = [(0.2, -1.), (-0.7, 0.04), (-0.05, 0.04), (-0.4, 1.), (0.8, -0.24), (0.1, -0.24)];
const NOTE: [(f32, f32); 10] = [(0.15, -0.9), (0.75, -0.6), (0.75, -0.25), (0.35, -0.4), (0.35, 0.55), (0.0, 0.9), (-0.55, 0.8), (-0.5, 0.35), (0.15, 0.25), (0.15, -0.9)];

/// The rings of `.va-back` (1.44 times the avatar), `t` seconds into their loops.
fn paint_ring(ring: &str, va: Hsla, bounds: Bounds<Pixels>, t: f32, window: &mut Window) {
    let f = Field::of(bounds, 1.44);
    let u = f.u;
    // 0 → 1 → 0 over `period`, eased.
    let breathe = |period: f32, delay: f32| 0.5 - 0.5 * ((t + delay) / period * TAU).cos();
    let phase = |period: f32, delay: f32| ((t + delay) / period).rem_euclid(1.);
    let turn = |a: f32| (a.to_radians().cos(), a.to_radians().sin());
    let delay = |i: usize| noise(i, 7.) * 2.4;
    let spread = |i: usize| 0.7 + noise(i, 11.) * 0.6;
    match ring {
        "classic" => {
            let k = breathe(1.3, 0.);
            let r = 36. * u * (1. + 0.05 * k);
            f.glow(window, r, (9. + 5. * k) * u.max(0.9), 0., fade(va, 0.6 + 0.15 * k));
            let w = (2.4 * u).max(2.) + k * 0.6 * u;
            f.circle(window, r + w, w, va, 0., 0.);
        }
        "ripple" => {
            for i in 0..3 {
                let p = phase(1.8, i as f32 * 0.6);
                let e = 1. - (1. - p).powi(2);
                f.circle(window, 35. * u * (1. + 0.4 * e), ((2. * u).max(2.) * (1. - p) + p).max(1.), fade(va, 0.95 * (1. - p)), 0., 0.);
            }
        }
        "rainbow" => {
            let colors = [0xff4d4d, 0xffb03a, 0xffe14d, 0x4ade80, 0x22d3ee, 0x6366f1, 0xd946ef, 0xff4d4d];
            let (r, w) = (39. * u, (4. * u).max(3.));
            let spin = phase(2.2, 0.) * 360.;
            for s in 0..56 {
                let k = s as f32 / 56. * 7.;
                let (a, b) = (rgb(colors[k as usize]), rgb(colors[(k as usize + 1).min(7)]));
                let color = gpui::linear_color_stop(if k.fract() < 0.5 { a } else { b }, 0.).color;
                let at = |step: f32| {
                    let (c, s_) = turn(spin - 90. + step * 360. / 56.);
                    (c * (r - w / 2.), s_ * (r - w / 2.))
                };
                f.shape(window, &[at(s as f32), at(s as f32 + 1.15)], color, Some(w));
            }
        }
        "orbit" => {
            for s in 0..24 {
                let at = |step: f32| {
                    let (c, s_) = turn(step * 15.);
                    (c * 45. * u, s_ * 45. * u)
                };
                f.shape(window, &[at(s as f32), at(s as f32 + 0.5)], fade(va, 0.45), Some(1.));
            }
            for i in 0..3usize {
                let radius = (100. - 2. * (5. + 4. * i as f32)) / 2. * u;
                let dir = if i == 1 { -1. } else { 1. };
                let a = 120. * i as f32 - 90. + dir * phase(2. + 0.8 * i as f32, 0.) * 360.;
                let (c, s) = turn(a);
                let moon = ((9. - 2. * i as f32) * u / 2.).max(1.2);
                f.glow(window, moon, 5. * u, 0., va);
                f.disc(window, c * radius, s * radius, moon, va);
                f.disc(window, c * radius - moon * 0.3, s * radius - moon * 0.3, moon * 0.4, gpui::white());
            }
        }
        "electric" => {
            for (seed, color, w, period) in [(3usize, va, 2.6, 0.45), (4, gpui::white(), 1.2, 0.33)] {
                let step = (phase(period, 0.) * 4.) as usize;
                let (rot, a) = [(0., 1.), (47., 0.55), (-31., 1.), (112., 0.8)][step.min(3)];
                let pts: Vec<(f32, f32)> = (0..=44)
                    .map(|i| {
                        let (c, s) = turn(i as f32 / 44. * 360. + rot);
                        let r = (46. + (noise(i % 44, seed as f32) - 0.5) * 7.) * 0.92 * u;
                        (c * r, s * r)
                    })
                    .collect();
                f.glow(window, 42. * u, 6., -2., fade(color, 0.25 * a));
                f.shape(window, &pts, fade(color, a), Some((w * 0.92 * u).max(1.)));
            }
        }
        "glitch" => {
            let jitter = |offset: f32, dir: f32| {
                let step = (phase(0.9, offset) * 5.) as usize;
                let (x, y) = [(0., 0.), (-2.5, 1.), (2., -1.5), (-1., -2.), (2., 2.)][step.min(4)];
                (x * u * dir, y * u * dir)
            };
            let w = (2.4 * u).max(2.);
            let (r, third) = (36. * u, va);
            let (x, y) = jitter(0., 1.);
            f.circle(window, r, w, fade(rgb(0x00e5ff), 0.85), x, y);
            let (x, y) = jitter(0.45, -1.);
            f.circle(window, r, w, fade(rgb(0xff2bd6), 0.85), x, y);
            f.circle(window, r, w, third, 0., 0.);
        }
        "aura" => {
            for (r, delay, alpha) in [(54. * u, 0., 1.), (42. * u, 1.1, 0.7)] {
                let k = breathe(2.2, delay);
                let r = r * (0.92 + 0.16 * k);
                let a = alpha * (0.75 + 0.25 * k);
                f.glow(window, r * 0.55, r * 0.45, 0., fade(va, 0.9 * a));
                f.disc(window, 0., 0., r * 0.66, fade(toward_white(va, 0.2), 0.45 * a));
            }
        }
        "flame" => {
            f.glow(window, 35. * u, 20. * u, 2., fade(rgb(0xff5a00), 0.45));
            f.glow(window, 35. * u, 9. * u, 2. * u, fade(va, 0.75));
            const TONGUE: [(f32, f32); 10] = [(0., -1.), (0.4, -0.45), (0.9, 0.15), (0.85, 0.7), (0.45, 1.), (0., 1.), (-0.45, 1.), (-0.85, 0.7), (-0.9, 0.15), (-0.4, -0.45)];
            for i in 0..12usize {
                let period = 0.42 + spread(i) * 0.35;
                let k = 1. - (phase(2. * period, delay(i)) * 2. - 1.).abs();
                let (sx, sy) = (1.05 - 0.17 * k, 0.7 + 0.5 * k);
                let a = 30. * i as f32;
                let (c, s) = turn(a - 90.);
                // Its foot sits 27cqw out; it grows outwards from there.
                let (h, w) = (21. * u * sy, 14. * u * sx);
                let mid = 28. * u + h / 2.;
                f.stamp(window, &TONGUE, c * mid, s * mid, w, h, a, fade(va, 0.85));
                let mid = 28. * u + h * 0.22;
                f.stamp(window, &TONGUE, c * mid, s * mid, w * 0.55, h * 0.45, a, rgb(0xffd23f));
            }
        }
        "soundwave" => {
            for i in 0..18usize {
                let period = 0.3 + spread(i) * 0.3;
                let k = 1. - (phase(2. * period, delay(i)) * 2. - 1.).abs();
                let (c, s) = turn(20. * i as f32 - 90.);
                let (inner, len) = (34. * u, 13. * u * (0.22 + 0.78 * k));
                f.shape(window, &[(c * inner, s * inner), (c * (inner + len), s * (inner + len))], va, Some((3.6 * u).max(1.5)));
                f.disc(window, c * (inner + len), s * (inner + len), (1.8 * u).max(0.75), toward_white(va, 0.55));
            }
        }
        "sparkle" => {
            for i in 0..7usize {
                let k = breathe(1.5, delay(i));
                let (c, s) = turn(360. / 7. * i as f32);
                let r = (34. + spread(i) * 9.) * u;
                let d = 12. * u * spread(i) * (0.2 + 0.8 * k);
                let color = if i % 2 == 1 { toward_white(va, 0.45) } else { gpui::white() };
                f.stamp(window, &STAR, c * r, s * r, d * 1.3, d * 1.3, 0., fade(va, k * 0.6));
                f.stamp(window, &STAR, c * r, s * r, d, d, 90. * k, fade(color, k));
            }
        }
        "hearts" | "bubbles" | "notes" => {
            let count = match ring {
                "hearts" => 6,
                "bubbles" => 7,
                _ => 5,
            };
            for i in 0..count {
                let p = phase(2.6, delay(i));
                let x = (noise(i, 3.) * 100.).round() / 100.;
                let left = if i % 2 == 1 { 80. + x * 20. } else { x * 20. };
                // bottom 16%, then the rise's keyframes.
                let size = match ring {
                    "hearts" => 13.,
                    "bubbles" => 11.,
                    _ => 15.,
                };
                let sway = if p < 0.4 { -5. * p / 0.4 } else if p < 0.7 { -5. + 10. * (p - 0.4) / 0.3 } else { 5. * (1. - (p - 0.7) / 0.3) };
                let rise = -84. * p;
                let alpha = if p < 0.15 { p / 0.15 } else if p < 0.7 { 1. - 0.1 * (p - 0.15) / 0.55 } else { 0.9 * (1. - (p - 0.7) / 0.3) };
                let grow = if p < 0.15 { 0.3 + (spread(i) - 0.3) * p / 0.15 } else { spread(i) };
                let (cx, cy) = ((left + size / 2. - 50. + sway) * u, (84. - size / 2. - 50. + rise) * u);
                let d = size * u * grow;
                match ring {
                    "hearts" => f.stamp(window, &HEART, cx, cy, d, d, 0., fade(if i % 3 == 2 { toward_white(va, 0.5) } else { va }, alpha)),
                    "bubbles" => {
                        f.disc(window, cx, cy, d / 2., fade(va, 0.35 * alpha));
                        f.circle(window, d / 2., 1., fade(toward_white(va, 0.35), alpha), cx, cy);
                        f.disc(window, cx - d * 0.18, cy - d * 0.2, d * 0.09, fade(gpui::white(), alpha));
                    }
                    _ => f.stamp(window, &NOTE, cx, cy, d, d, 0., fade(if i % 2 == 1 { toward_white(va, 0.5) } else { va }, alpha)),
                }
            }
        }
        "petals" => {
            for i in 0..7usize {
                let p = phase(3., delay(i));
                let x = noise(i, 3.) * 100.;
                let (tx, ty) = if p < 0.5 { (-14. * p * 2., 52. * p * 2.) } else { (-14. + 18. * (p - 0.5) * 2., 52. + 56. * (p - 0.5) * 2.) };
                let alpha = if p < 0.12 { p / 0.12 } else if p < 0.85 { 1. } else { (1. - p) / 0.15 };
                f.stamp(window, &PETAL, (x + 4. - 50. + tx) * u, (-6. + 6. - 50. + ty) * u, 8. * u, 12. * u, 400. * p, fade(toward_white(va, 0.3), alpha));
            }
        }
        _ => {}
    }
}

/// The bursts of `.jf-layer` (2.2 times the avatar), `t` seconds after joining.
fn paint_join(kind: &str, va: Hsla, bounds: Bounds<Pixels>, t: f32, window: &mut Window) {
    let f = Field::of(bounds, 2.2);
    let u = f.u;
    let out = |k: f32| 1. - (1. - k) * (1. - k) * (1. - k);
    let count = match kind {
        "sparkle" | "petals" | "grave" => 12,
        "shockwave" => 3,
        "portal" | "lightning" => 2,
        "confetti" => 26,
        "drop" => 6,
        "smoke" => 8,
        "hearts" => 10,
        "bats" => 8,
        "pixels" => 36,
        "creeper" => 18,
        "pop" => 1,
        _ => 0,
    };
    for i in 0..count {
        let angle = (360. / count as f32) * i as f32 + noise(i, 5.) * 20.;
        let (c, s) = (angle.to_radians().cos(), angle.to_radians().sin());
        let r = 0.75 + noise(i, 9.) * 0.6;
        let d = noise(i, 13.) * 0.18;
        let spin = (noise(i, 17.) - 0.5) * 900.;
        // Progress of an animation of `secs` seconds starting at `from`; None outside it.
        let run = |from: f32, secs: f32| (t >= from && t < from + secs).then(|| (t - from) / secs);
        match kind {
            "pop" => {
                if let Some(p) = run(0.12, 0.6) {
                    let e = out(p);
                    f.circle(window, 23. * u * (0.85 + 0.85 * e), (2. * u * (1. - 0.8 * e)).max(1.), fade(va, 1. - e), 0., 0.);
                }
            }
            "shockwave" => {
                if let Some(p) = run(i as f32 * 0.12, 0.85) {
                    let e = out(p);
                    f.circle(window, 23. * u * (0.6 + 1.55 * e), (3. * u * (1. - 0.87 * e)).max(1.), fade(toward_white(va, 0.25), 1. - e), 0., 0.);
                }
            }
            "sparkle" => {
                if let Some(p) = run(d, 0.95) {
                    let e = out(p);
                    let grow = if p < 0.45 { p / 0.45 * r } else { r * (1. - (p - 0.45) / 0.55) };
                    let color = if i % 2 == 0 { toward_white(va, 0.4) } else { gpui::white() };
                    f.stamp(window, &STAR, c * 42. * u * r * e, s * 42. * u * r * e, 9. * u * grow, 9. * u * grow, 180. * e, color);
                }
            }
            "confetti" => {
                if let Some(p) = run(d, 1.5) {
                    let (x, y) = if p < 0.4 {
                        let k = out(p / 0.4);
                        (c * 34. * r * k, (s * 26. * r - 12.) * k)
                    } else {
                        let k = (p - 0.4) / 0.6;
                        (c * (34. + 6. * k) * r, s * 26. * r - 12. + 34. * k * k)
                    };
                    let alpha = if p < 0.85 { 1. } else { (1. - p) / 0.15 };
                    let color = fade(rgb(CONFETTI[i % CONFETTI.len()]), alpha);
                    if i % 3 == 2 {
                        f.disc(window, x * u, y * u, 2. * u, color);
                    } else {
                        const SQUARE: [(f32, f32); 4] = [(-1., -1.), (1., -1.), (1., 1.), (-1., 1.)];
                        f.stamp(window, &SQUARE, x * u, y * u, 3. * u, 5. * u, spin * p, color);
                    }
                }
            }
            "portal" => {
                if i == 0 {
                    if let Some(p) = run(0., 1.35) {
                        let grow = if p < 0.25 { p / 0.25 * 1.06 } else if p < 0.7 { 1. } else { (1. - p) / 0.3 };
                        let spin = if p < 0.25 { p / 0.25 * 200. } else { 200. + (p - 0.25) * 750. };
                        f.glow(window, 26. * u * grow, 6. * u, 0., fade(va, 0.6));
                        for arm in 0..3 {
                            let pts: Vec<(f32, f32)> = (0..=12)
                                .map(|k| {
                                    let a = (spin + 120. * arm as f32 + k as f32 * 8.).to_radians();
                                    (a.cos() * 25. * u * grow, a.sin() * 25. * u * grow)
                                })
                                .collect();
                            f.shape(window, &pts, if arm == 1 { toward_white(va, 0.6) } else { va }, Some((7. * u * grow).max(0.5)));
                        }
                    }
                } else if let Some(p) = run(0.2, 1.1) {
                    f.disc(window, 0., 0., 20. * u * (0.4 + p), fade(toward_white(va, 0.3), 0.5 * (1. - p)));
                }
            }
            "lightning" => {
                if i == 0 {
                    if let Some(p) = run(0., 0.75) {
                        let alpha = if p < 0.14 { 1. } else if p < 0.28 { 0.25 } else if p < 0.4 { 1. } else { (1. - p) / 0.6 };
                        let h = 46. * u * (p / 0.14).min(1.);
                        let pts: Vec<(f32, f32)> = BOLT.iter().map(|(x, y)| (x * 9. * u, -50. * u + (y + 1.) / 2. * h)).collect();
                        f.glow(window, 4. * u, 12. * u, 2. * u, fade(va, alpha * 0.7));
                        f.shape(window, &pts, fade(va, alpha), Some(3.));
                        f.shape(window, &pts, fade(gpui::white(), alpha), None);
                    }
                } else if let Some(p) = run(0.08, 0.75) {
                    let alpha = if p < 0.2 { p / 0.2 } else { 1. - (p - 0.2) / 0.8 };
                    f.glow(window, 14. * u * (0.4 + p), 14. * u, 0., fade(va, 0.6 * alpha));
                    f.disc(window, 0., 0., 9. * u * (0.4 + p), fade(gpui::white(), 0.85 * alpha));
                }
            }
            "drop" => {
                if let Some(p) = run(0.38, 0.6) {
                    let e = out(p);
                    f.disc(window, c * 24. * u * e, 22. * u - 3. * u * r * e, 4.5 * u * (0.3 + 1.2 * e), fade(gpui::white(), 0.45 * (1. - e)));
                }
            }
            "smoke" => {
                if let Some(p) = run(d, 1.3) {
                    let e = out(p);
                    let alpha = if p < 0.2 { p / 0.2 } else { 1. - (p - 0.2) / 0.8 };
                    let (x, y) = (c * 22. * u * r * e, (s * 18. * r - 8.) * u * e);
                    let radius = 13. * u * (0.3 + 1.4 * e);
                    for (k, a) in [(1., 0.18), (0.72, 0.25), (0.45, 0.35)] {
                        f.disc(window, x, y, radius * k * 0.75, fade(rgb(0xd2d2dd), a * alpha));
                    }
                }
            }
            "hearts" => {
                if let Some(p) = run(d, 1.4) {
                    let e = out(p);
                    let grow = if p < 0.35 { p / 0.35 * r } else { r + (0.6 - r) * (p - 0.35) / 0.65 };
                    let color = if i % 2 == 0 { toward_white(va, 0.55) } else { va };
                    f.stamp(window, &HEART, c * 30. * u * r * e, (-24. - 12. * r) * u * e, 10. * u * grow, 10. * u * grow, 0., fade(color, 1. - p));
                }
            }
            "petals" => {
                if let Some(p) = run(d, 1.6) {
                    let e = out(p);
                    let grow = 0.2 + 0.8 * (p / 0.2).min(1.);
                    let alpha = if p < 0.2 { p / 0.2 } else { 1. - (p - 0.2) / 0.8 };
                    f.stamp(window, &PETAL, c * 44. * u * r * e, (s * 36. * r + 10.) * u * e, 7. * u * grow, 11. * u * grow, spin * e, fade(toward_white(va, 0.3), alpha));
                }
            }
            "bats" => {
                if let Some(p) = run(d, 1.3) {
                    let e = p * p;
                    let alpha = if p < 0.15 { p / 0.15 } else { 1. - (p - 0.15) / 0.85 };
                    let grow = 0.2 + 0.9 * e;
                    let flap = 0.45 + 0.55 * (1. - ((t / 0.16).rem_euclid(2.) - 1.).abs());
                    let (x, y) = (c * 52. * u * r * e, (s * 46. * r - 6.) * u * e);
                    f.stamp(window, &BAT, x, y, 17. * u * grow, 9. * u * grow * flap, 0., fade(va, alpha * 0.8));
                    f.stamp(window, &BAT, x, y, 15. * u * grow, 7. * u * grow * flap, 0., fade(rgb(0x2c1238), alpha));
                }
            }
            "pixels" | "creeper" | "grave" => {
                // Little squares: the avatar's blocks falling away (pixels), the burst (creeper), or
                // the dirt thrown up (grave).
                const SQUARE: [(f32, f32); 4] = [(-1., -1.), (1., -1.), (1., 1.), (-1., 1.)];
                if kind == "pixels" {
                    let from = d * 4.;
                    if t < from + 0.9 {
                        let p = (((t - from) / 0.9).clamp(0., 1.) * 3.).floor() / 3.;
                        let k = ((p - 0.3) / 0.7).clamp(0., 1.);
                        let x = (27.3 + (i % 6) as f32 * 16.667 * 0.4545 + 3.85 - 50.) * u;
                        let y = (27.3 + (i / 6) as f32 * 16.667 * 0.4545 + 3.85 - 50.) * u;
                        let color = if i % 4 == 1 { va } else if i % 3 == 2 { toward_white(va, 0.55) } else { gpui::Rgba { r: 0.043, g: 0.043, b: 0.07, a: 1. }.into() };
                        f.stamp(window, &SQUARE, x, y, 7.7 * u * (1. - 0.8 * k), 7.7 * u * (1. - 0.8 * k), 0., fade(color, 1. - k));
                    }
                } else if let Some(p) = run(if kind == "creeper" { 0.7 } else { d }, 0.9) {
                    let e = out(p);
                    let (x, y) = if kind == "creeper" { (c * 40. * r * e, s * 40. * r * e + 14. * p * p) } else { (c * 26. * r * e, 22. - 30. * r * (s.abs() + 0.3) * p + 40. * p * p) };
                    let color = if kind == "creeper" { rgb([0x4caf50, 0x2e7d32, 0x9be89b][i % 3]) } else { rgb([0x6d4c33, 0x4a3222, 0x8a6a4a][i % 3]) };
                    f.stamp(window, &SQUARE, x * u, y * u, 5. * u, 5. * u, spin * p, fade(color, 1. - p * p));
                }
            }
            _ => {}
        }
    }
}

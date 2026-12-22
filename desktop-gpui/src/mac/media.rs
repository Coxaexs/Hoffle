//! The room's music in Control Center's Now Playing, driven by the media keys, AirPods squeezes and
//! the lock screen (MPNowPlayingInfoCenter and MPRemoteCommandCenter).

#[derive(Clone, PartialEq)]
pub struct Playing {
    pub title: String,
    pub artist: String,
    pub duration: f64,
    pub position: f64,
    pub paused: bool,
}

#[cfg(target_os = "macos")]
#[allow(unexpected_cfgs, non_upper_case_globals)]
mod mac {
    use super::Playing;
    use crate::mac::objc_util::ns;
    use crate::mac::{MacEvent, send};
    use cocoa::base::{id, nil};
    use objc::runtime::{NO, YES};
    use objc::{class, msg_send, sel, sel_impl};
    use std::sync::Mutex;
    use std::time::Instant;

    #[link(name = "MediaPlayer", kind = "framework")]
    unsafe extern "C" {
        static MPMediaItemPropertyTitle: id;
        static MPMediaItemPropertyArtist: id;
        static MPMediaItemPropertyPlaybackDuration: id;
        static MPNowPlayingInfoPropertyElapsedPlaybackTime: id;
        static MPNowPlayingInfoPropertyPlaybackRate: id;
    }

    /// What Now Playing was last told, and when.
    static SHOWN: Mutex<Option<(Playing, Instant)>> = Mutex::new(None);

    fn commands() {
        static ONCE: std::sync::Once = std::sync::Once::new();
        ONCE.call_once(|| unsafe {
            let center: id = msg_send![class!(MPRemoteCommandCenter), sharedCommandCenter];
            let add = |command: id, event: MacEvent| {
                let handler = block::ConcreteBlock::new(move |_: id| -> isize {
                    send(event.clone());
                    0
                })
                .copy();
                let _: id = msg_send![command, addTargetWithHandler: &*handler];
            };
            add(msg_send![center, togglePlayPauseCommand], MacEvent::MediaPlayPause);
            add(msg_send![center, playCommand], MacEvent::MediaPlay);
            add(msg_send![center, pauseCommand], MacEvent::MediaPause);
            add(msg_send![center, nextTrackCommand], MacEvent::MediaNext);
            let seek = block::ConcreteBlock::new(|event: id| -> isize {
                let at: f64 = msg_send![event, positionTime];
                send(MacEvent::MediaSeek(at));
                0
            })
            .copy();
            let command: id = msg_send![center, changePlaybackPositionCommand];
            let _: id = msg_send![command, addTargetWithHandler: &*seek];
        });
    }

    fn enable(on: bool) {
        unsafe {
            let center: id = msg_send![class!(MPRemoteCommandCenter), sharedCommandCenter];
            let all: [id; 5] = [msg_send![center, togglePlayPauseCommand], msg_send![center, playCommand], msg_send![center, pauseCommand], msg_send![center, nextTrackCommand], msg_send![center, changePlaybackPositionCommand]];
            for command in all {
                let _: () = msg_send![command, setEnabled: if on { YES } else { NO }];
            }
        }
    }

    /// Cheap to call often: macOS is only told when something changed or the position jumped.
    pub fn show(now: Option<Playing>) {
        let mut shown = SHOWN.lock().unwrap_or_else(|e| e.into_inner());
        let same = match (&*shown, &now) {
            (None, None) => true,
            (Some((old, at)), Some(new)) => {
                let expected = old.position + if old.paused { 0. } else { at.elapsed().as_secs_f64() };
                old.title == new.title && old.artist == new.artist && old.paused == new.paused && old.duration == new.duration && (expected - new.position).abs() < 3.
            }
            _ => false,
        };
        if same {
            return;
        }
        *shown = now.clone().map(|p| (p, Instant::now()));
        crate::objc_guard::run("mac/media.rs show", move || unsafe {
            commands();
            let center: id = msg_send![class!(MPNowPlayingInfoCenter), defaultCenter];
            let Some(p) = now else {
                crate::trace("now playing: cleared");
                let _: () = msg_send![center, setNowPlayingInfo: nil];
                // MPNowPlayingPlaybackStateStopped
                let _: () = msg_send![center, setPlaybackState: 3usize];
                enable(false);
                return;
            };
            crate::trace(format!("now playing: {} - {} at {:.0}s paused={}", p.artist, p.title, p.position, p.paused));
            enable(true);
            let info: id = msg_send![class!(NSMutableDictionary), dictionary];
            let number = |v: f64| -> id { msg_send![class!(NSNumber), numberWithDouble: v] };
            let _: () = msg_send![info, setObject: ns(&p.title) forKey: MPMediaItemPropertyTitle];
            let _: () = msg_send![info, setObject: ns(&p.artist) forKey: MPMediaItemPropertyArtist];
            let _: () = msg_send![info, setObject: number(p.duration) forKey: MPMediaItemPropertyPlaybackDuration];
            let _: () = msg_send![info, setObject: number(p.position) forKey: MPNowPlayingInfoPropertyElapsedPlaybackTime];
            let _: () = msg_send![info, setObject: number(if p.paused { 0. } else { 1. }) forKey: MPNowPlayingInfoPropertyPlaybackRate];
            let _: () = msg_send![center, setNowPlayingInfo: info];
            // Playing 1, paused 2
            let _: () = msg_send![center, setPlaybackState: if p.paused { 2usize } else { 1usize }];
        });
    }
}

pub fn show(now: Option<Playing>) {
    #[cfg(target_os = "macos")]
    mac::show(now);
    #[cfg(not(target_os = "macos"))]
    let _ = now;
}

Source-only copies of crates.io `webrtc-sys` 0.3.53 and `libwebrtc` 0.4.0 (the versions in Cargo.lock),
wired by `[patch.crates-io]` in Cargo.toml. Only change: `set_volume(f64)` on the audio track
(webrtc-sys: audio_track.h/.cpp/.rs; libwebrtc: native/audio_track.rs, audio_track.rs), which calls
libwebrtc's AudioTrackInterface::SetVolume (per-remote-track gain). The prebuilt libwebrtc is still downloaded as before.

## Capture hook (set2)

`webrtc-sys` `adm_proxy.h/.cpp`: `CaptureFilter`, an `AudioTransport` wrapper between the platform audio device
module and WebRTC's transport (installed in `RegisterAudioCallback` and when the platform ADM is created).
Without a hook it forwards the original pointer untouched; with one it copies the captured 16-bit samples, lets
the hook change them in place and forwards. `extern "C" hoffle_set_capture_hook(fn)` sets or clears (null) it, and
`src/mic_chain.rs` registers it only when a gate, clarity, effect or delay is on, so nothing runs otherwise.
It runs before libwebrtc's echo canceller and noise suppression (inside the transport), so effects and delay
reduce echo cancellation: use headphones with them. Not ported from the web chain: the singing voice's autotune,
and formant-preserving pitch shifting (the shifter here moves formants too).

## Pan mixer (voice placement)

`webrtc-sys` `pan_mixer.h/.cpp` (built from `build.rs`): `CreatePanMixer()` wraps libwebrtc's `AudioMixerImpl` and is
set as `audio_mixer` in `peer_connection_factory.cpp`. Each remote audio source is wrapped; when a pan is set for
its SSRC the source's frame is made stereo with the Web Audio StereoPannerNode equal-power law (mono in:
L = cos(x·π/2), R = sin(x·π/2), x = (pan + 1) / 2), the pan gliding with a 60 ms time constant like the web's
setTargetAtTime. Panning before the mix means the echo canceller's reference holds the panned sound. Without a
pan a source is untouched. `extern "C"`: `hoffle_set_pan(ssrc, pan)` (NaN clears), `hoffle_clear_pans()`,
`hoffle_mix_probe(&left, &right)` (the last mix's channel count and per-side RMS, for tests). `src/voice.rs`
finds each remote track's SSRC from its inbound-rtp stats and sends the pans from the living room and the table.

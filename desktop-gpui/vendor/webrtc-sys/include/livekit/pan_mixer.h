/*
 * Hoffle: the audio mixer that pans each remote voice (src/pan_mixer.cpp).
 */

#pragma once

#include "api/audio/audio_mixer.h"
#include "api/scoped_refptr.h"

namespace livekit_ffi {

webrtc::scoped_refptr<webrtc::AudioMixer> CreatePanMixer();

}  // namespace livekit_ffi

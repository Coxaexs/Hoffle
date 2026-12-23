/*
 * Hoffle: per-voice stereo pan (the web's StereoPannerNode in lib/spatial-audio.ts).
 *
 * PanMixer stands in for WebRTC's default audio mixer (PeerConnectionFactoryDependencies::audio_mixer)
 * and wraps every remote audio source. A source whose SSRC has a pan (hoffle_set_pan) comes out in
 * stereo, panned with the Web Audio equal-power law and moved towards a new pan with a 60 ms time
 * constant (the web's setTargetAtTime(…, 0.06)). Sources without a pan pass through untouched, so
 * nothing changes until the app asks for it. The pan happens before the mix, so the echo canceller's
 * playout reference (taken from the mix) already contains it.
 */

#include "livekit/pan_mixer.h"

#include <atomic>
#include <cmath>
#include <cstdint>
#include <memory>
#include <mutex>
#include <unordered_map>
#include <vector>

#include "api/audio/audio_frame.h"
#include "api/audio/audio_mixer.h"
#include "api/make_ref_counted.h"
#include "modules/audio_mixer/audio_mixer_impl.h"

namespace livekit_ffi {
namespace {

std::mutex g_pan_mutex;
std::unordered_map<uint32_t, float> g_pans;  // SSRC → pan, -1 (left) … 1 (right)
std::atomic<int> g_mix_channels{0};
std::atomic<float> g_level_left{0.f};
std::atomic<float> g_level_right{0.f};

bool PanFor(uint32_t ssrc, float* pan) {
  std::lock_guard<std::mutex> lock(g_pan_mutex);
  auto it = g_pans.find(ssrc);
  if (it == g_pans.end()) return false;
  *pan = it->second;
  return true;
}

int16_t Saturate(float v) {
  if (v > 32767.f) return 32767;
  if (v < -32768.f) return -32768;
  return static_cast<int16_t>(std::lrintf(v));
}

class PanSource : public webrtc::AudioMixer::Source {
 public:
  explicit PanSource(webrtc::AudioMixer::Source* inner) : inner_(inner) {}

  AudioFrameInfo GetAudioFrameWithInfo(int sample_rate_hz, webrtc::AudioFrame* frame) override {
    AudioFrameInfo info = inner_->GetAudioFrameWithInfo(sample_rate_hz, frame);
    float target = 0.f;
    if (info == AudioFrameInfo::kError || !PanFor(static_cast<uint32_t>(inner_->Ssrc()), &target)) {
      has_pan_ = false;
      return info;
    }
    if (!has_pan_) {
      current_ = target;
      has_pan_ = true;
    }
    Pan(frame, target, sample_rate_hz, info == AudioFrameInfo::kMuted);
    return info;
  }

  int Ssrc() const override { return inner_->Ssrc(); }
  int PreferredSampleRate() const override { return inner_->PreferredSampleRate(); }
  webrtc::AudioMixer::Source* inner() const { return inner_; }

 private:
  void Pan(webrtc::AudioFrame* frame, float target, int rate, bool muted) {
    const size_t n = frame->samples_per_channel();
    const size_t channels = frame->num_channels();
    const float k = 1.f - std::exp(-1.f / (0.06f * static_cast<float>(rate > 0 ? rate : 48000)));
    if (muted || n == 0 || channels == 0 || channels > 2 || n * 2 > webrtc::AudioFrame::kMaxDataSizeSamples) {
      // Nothing to hear: just let the pan arrive.
      for (size_t i = 0; i < n; ++i) current_ += (target - current_) * k;
      return;
    }
    std::vector<int16_t> in(frame->data(), frame->data() + n * channels);
    frame->mutable_data(n, 2);  // stereo now, same length
    int16_t* out = frame->mutable_data();
    constexpr float kHalfPi = 1.57079632679f;
    for (size_t i = 0; i < n; ++i) {
      current_ += (target - current_) * k;
      const float pan = current_ < -1.f ? -1.f : (current_ > 1.f ? 1.f : current_);
      float left, right;
      if (channels == 1) {
        // StereoPannerNode, mono input: x = (pan + 1) / 2, L = cos(x·π/2), R = sin(x·π/2).
        const float x = (pan + 1.f) / 2.f;
        const float s = static_cast<float>(in[i]);
        left = s * std::cos(x * kHalfPi);
        right = s * std::sin(x * kHalfPi);
      } else {
        // StereoPannerNode, stereo input.
        const float l = static_cast<float>(in[2 * i]);
        const float r = static_cast<float>(in[2 * i + 1]);
        if (pan <= 0.f) {
          const float x = pan + 1.f;
          left = l + r * std::cos(x * kHalfPi);
          right = r * std::sin(x * kHalfPi);
        } else {
          const float x = pan;
          left = l * std::cos(x * kHalfPi);
          right = r + l * std::sin(x * kHalfPi);
        }
      }
      out[2 * i] = Saturate(left);
      out[2 * i + 1] = Saturate(right);
    }
  }

  webrtc::AudioMixer::Source* inner_;
  bool has_pan_ = false;
  float current_ = 0.f;
};

class PanMixer : public webrtc::AudioMixer {
 public:
  PanMixer() : inner_(webrtc::AudioMixerImpl::Create()) {}

  bool AddSource(Source* source) override {
    std::lock_guard<std::mutex> lock(mutex_);
    auto wrapped = std::make_unique<PanSource>(source);
    if (!inner_->AddSource(wrapped.get())) return false;
    sources_.push_back(std::move(wrapped));
    return true;
  }

  void RemoveSource(Source* source) override {
    std::lock_guard<std::mutex> lock(mutex_);
    for (auto it = sources_.begin(); it != sources_.end(); ++it) {
      if ((*it)->inner() == source) {
        // The inner mixer's own lock means no Mix() is using it once this returns.
        inner_->RemoveSource(it->get());
        sources_.erase(it);
        return;
      }
    }
  }

  void Mix(size_t number_of_channels, webrtc::AudioFrame* frame) override {
    inner_->Mix(number_of_channels, frame);
    g_mix_channels.store(static_cast<int>(number_of_channels), std::memory_order_relaxed);
    // The levels of the mix, left and right, for the app's test probe (hoffle_mix_probe).
    const size_t n = frame->samples_per_channel();
    if (number_of_channels == 2 && n > 0 && !frame->muted()) {
      const int16_t* d = frame->data();
      double l = 0, r = 0;
      for (size_t i = 0; i < n; ++i) {
        l += static_cast<double>(d[2 * i]) * d[2 * i];
        r += static_cast<double>(d[2 * i + 1]) * d[2 * i + 1];
      }
      g_level_left.store(static_cast<float>(std::sqrt(l / n)), std::memory_order_relaxed);
      g_level_right.store(static_cast<float>(std::sqrt(r / n)), std::memory_order_relaxed);
    }
  }

 private:
  webrtc::scoped_refptr<webrtc::AudioMixerImpl> inner_;
  std::mutex mutex_;
  std::vector<std::unique_ptr<PanSource>> sources_;
};

}  // namespace

webrtc::scoped_refptr<webrtc::AudioMixer> CreatePanMixer() {
  return webrtc::make_ref_counted<PanMixer>();
}

}  // namespace livekit_ffi

/// Pans the remote audio with this SSRC (-1 left … 1 right); NaN plays it as it came again.
extern "C" void hoffle_set_pan(uint32_t ssrc, float pan) {
  std::lock_guard<std::mutex> lock(livekit_ffi::g_pan_mutex);
  if (std::isnan(pan)) {
    livekit_ffi::g_pans.erase(ssrc);
  } else {
    livekit_ffi::g_pans[ssrc] = pan < -1.f ? -1.f : (pan > 1.f ? 1.f : pan);
  }
}

/// Forgets every pan.
extern "C" void hoffle_clear_pans() {
  std::lock_guard<std::mutex> lock(livekit_ffi::g_pan_mutex);
  livekit_ffi::g_pans.clear();
}

/// The playout mix's channel count and its last left / right RMS levels (tests).
extern "C" int hoffle_mix_probe(float* left, float* right) {
  if (left) *left = livekit_ffi::g_level_left.load(std::memory_order_relaxed);
  if (right) *right = livekit_ffi::g_level_right.load(std::memory_order_relaxed);
  return livekit_ffi::g_mix_channels.load(std::memory_order_relaxed);
}

// What Electron has no API for on macOS, as a tiny Node-API addon:
//   haptic(pattern)          one Force Touch trackpad tick (0 generic, 1 alignment, 2 level change)
//   nowPlaying(info | null)  Control Center's Now Playing: {title, artist, duration, position, paused}
//   onCommand(callback)      the media keys: callback("play"|"pause"|"toggle"|"next"|"seek", seconds)
// Built by build.js. Node-API keeps the binary good across Electron versions.
#import <AppKit/AppKit.h>
#import <MediaPlayer/MediaPlayer.h>
#include <node_api.h>

static napi_threadsafe_function commandCallback = NULL;

typedef struct { char name[8]; double seconds; } Command;

static void deliver(napi_env env, napi_value callback, void *context, void *data) {
  Command *command = data;
  if (env && callback) {
    napi_value argv[2], undefined;
    napi_create_string_utf8(env, command->name, NAPI_AUTO_LENGTH, &argv[0]);
    napi_create_double(env, command->seconds, &argv[1]);
    napi_get_undefined(env, &undefined);
    napi_call_function(env, undefined, callback, 2, argv, NULL);
  }
  free(command);
}

static void report(const char *name, double seconds) {
  if (!commandCallback) return;
  Command *command = calloc(1, sizeof(Command));
  strlcpy(command->name, name, sizeof(command->name));
  command->seconds = seconds;
  napi_call_threadsafe_function(commandCallback, command, napi_tsfn_nonblocking);
}

static napi_value Haptic(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  int32_t pattern = 0;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  if (argc) napi_get_value_int32(env, argv[0], &pattern);
  if (pattern < 0 || pattern > 2) pattern = 0;
  @autoreleasepool {
    [NSHapticFeedbackManager.defaultPerformer performFeedbackPattern:(NSHapticFeedbackPattern)pattern
                                                     performanceTime:NSHapticFeedbackPerformanceTimeNow];
  }
  return NULL;
}

static NSString *text(napi_env env, napi_value object, const char *key) {
  napi_value value;
  char buffer[512] = "";
  if (napi_get_named_property(env, object, key, &value) == napi_ok)
    napi_get_value_string_utf8(env, value, buffer, sizeof(buffer), NULL);
  return [NSString stringWithUTF8String:buffer] ?: @"";
}

static double number(napi_env env, napi_value object, const char *key) {
  napi_value value;
  double result = 0;
  if (napi_get_named_property(env, object, key, &value) == napi_ok) napi_get_value_double(env, value, &result);
  return result;
}

static NSArray<MPRemoteCommand *> *commands(void) {
  MPRemoteCommandCenter *center = MPRemoteCommandCenter.sharedCommandCenter;
  return @[ center.togglePlayPauseCommand, center.playCommand, center.pauseCommand, center.nextTrackCommand,
            center.changePlaybackPositionCommand ];
}

static napi_value NowPlaying(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_valuetype type = napi_null;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  if (argc) napi_typeof(env, argv[0], &type);
  @autoreleasepool {
    MPNowPlayingInfoCenter *center = MPNowPlayingInfoCenter.defaultCenter;
    for (MPRemoteCommand *command in commands()) command.enabled = type == napi_object;
    if (type != napi_object) {
      center.nowPlayingInfo = nil;
      center.playbackState = MPNowPlayingPlaybackStateStopped;
      return NULL;
    }
    napi_value value;
    bool paused = false;
    if (napi_get_named_property(env, argv[0], "paused", &value) == napi_ok) napi_get_value_bool(env, value, &paused);
    center.nowPlayingInfo = @{
      MPMediaItemPropertyTitle : text(env, argv[0], "title"),
      MPMediaItemPropertyArtist : text(env, argv[0], "artist"),
      MPMediaItemPropertyPlaybackDuration : @(number(env, argv[0], "duration")),
      MPNowPlayingInfoPropertyElapsedPlaybackTime : @(number(env, argv[0], "position")),
      MPNowPlayingInfoPropertyPlaybackRate : @(paused ? 0.0 : 1.0),
    };
    center.playbackState = paused ? MPNowPlayingPlaybackStatePaused : MPNowPlayingPlaybackStatePlaying;
  }
  return NULL;
}

static void hear(MPRemoteCommand *command, const char *name) {
  [command addTargetWithHandler:^MPRemoteCommandHandlerStatus(MPRemoteCommandEvent *event) {
    double seconds = [event isKindOfClass:MPChangePlaybackPositionCommandEvent.class]
                         ? ((MPChangePlaybackPositionCommandEvent *)event).positionTime
                         : 0;
    report(name, seconds);
    return MPRemoteCommandHandlerStatusSuccess;
  }];
  command.enabled = NO;
}

static napi_value OnCommand(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1], name;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  if (!argc || commandCallback) return NULL;
  napi_create_string_utf8(env, "hoffle-media", NAPI_AUTO_LENGTH, &name);
  napi_create_threadsafe_function(env, argv[0], NULL, name, 0, 1, NULL, NULL, NULL, deliver, &commandCallback);
  // The app's life does not hang on it.
  napi_unref_threadsafe_function(env, commandCallback);
  @autoreleasepool {
    MPRemoteCommandCenter *center = MPRemoteCommandCenter.sharedCommandCenter;
    hear(center.togglePlayPauseCommand, "toggle");
    hear(center.playCommand, "play");
    hear(center.pauseCommand, "pause");
    hear(center.nextTrackCommand, "next");
    hear(center.changePlaybackPositionCommand, "seek");
  }
  return NULL;
}

NAPI_MODULE_INIT() {
  napi_property_descriptor properties[] = {
      {"haptic", NULL, Haptic, NULL, NULL, NULL, napi_enumerable, NULL},
      {"nowPlaying", NULL, NowPlaying, NULL, NULL, NULL, napi_enumerable, NULL},
      {"onCommand", NULL, OnCommand, NULL, NULL, NULL, napi_enumerable, NULL},
  };
  napi_define_properties(env, exports, 3, properties);
  return exports;
}

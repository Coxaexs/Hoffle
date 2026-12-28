import asyncio
import dataclasses
import importlib.metadata
import json
import os
import re
import secrets
import signal
import sys
import time
import shutil
import tempfile
from aiohttp import web
import yt_dlp


YDL_OPTIONS = {
    "format": "bestaudio/best", #are we sure that using the best audio is really neccesery, when we are going to stream it mostly 96kbps?
    "default_search": "ytsearch1",
    "noplaylist": True,
    "quiet": True, #what is this flag?, why dont we want logs?
    "no_warnings": True,
    "skip_download": True,
    "nocheckcertificate": True,
    # Let current yt-dlp select its working client. Pinning the older
    # android/web clients hides DASH audio-only formats on modern YouTube and
    # leaves only low-quality itag 18.
}

# Age-restricted videos need a signed-in YouTube session. Point
# YTDLP_COOKIES at a Netscape-format cookies.txt exported from a browser.
# yt-dlp writes the jar back on exit, so work on a private copy and leave a
# read-only mount untouched.
_cookies_source = os.environ.get("YTDLP_COOKIES", "").strip()
if _cookies_source and os.path.isfile(_cookies_source):
    _cookies_copy = os.path.join(tempfile.mkdtemp(prefix="ytdlp-"), "cookies.txt")
    shutil.copyfile(_cookies_source, _cookies_copy)
    YDL_OPTIONS["cookiefile"] = _cookies_copy


def resolve_track(query: str) -> dict:
    with yt_dlp.YoutubeDL(YDL_OPTIONS) as ydl:
        result = ydl.extract_info(query, download=False)
        if result and result.get("entries"):
            result = next((entry for entry in result["entries"] if entry), None)
        if not result:
            raise ValueError("No playable result was found.")

        formats = [
            item
            for item in result.get("formats", [])
            if item.get("url") and item.get("acodec") not in (None, "none")
        ]
        if formats:
            formats.sort(
                key=lambda item: (
                    item.get("vcodec") == "none",
                    item.get("abr") or 0,
                    item.get("tbr") or 0,
                ),
                reverse=True,
            )
            stream_url = formats[0]["url"]
        else:
            stream_url = result.get("url")
        if not stream_url:
            raise ValueError("The result has no playable audio stream.")

        return {
            "title": result.get("title") or query,
            "artist": result.get("artist")
            or result.get("uploader")
            or result.get("channel"),
            "duration": result.get("duration"),
            "thumbnail": result.get("thumbnail"),
            "page_url": result.get("webpage_url") or result.get("original_url"),
            "audio_url": stream_url,
            "audio_format": formats[0].get("format_id") if formats else None,
            "audio_bitrate": formats[0].get("abr") if formats else None,
        }


async def health(_request: web.Request):
    return web.json_response({"ok": True})


async def resolve(request: web.Request):
    try:
        body = await request.json()
        query = str(body.get("query") or "").strip()[:500]
        if not query:
            return web.json_response({"error": "Give me a song name or URL."}, status=400)
        result = await asyncio.get_running_loop().run_in_executor(
            None, resolve_track, query
        )
        return web.json_response(result)
    except Exception as error:
        message = str(error)
        if "confirm your age" in message and "cookiefile" not in YDL_OPTIONS:
            message = (
                "That video is age-restricted and the music bot has no YouTube "
                "cookies. Try another upload, or ask the server admin to set "
                "YTDLP_COOKIES."
            )
        return web.json_response({"error": message}, status=502)


WATCH_DIR = "/mnt/harddisk/data/youtube-watch"
try:
    os.makedirs(WATCH_DIR, exist_ok=True)
except Exception:
    WATCH_DIR = os.path.join(os.path.dirname(__file__), "state", "youtube-watch")
    os.makedirs(WATCH_DIR, exist_ok=True)

YTDLP_BIN = "/mnt/harddisk/data/bot/musicbot-main/env/bin/yt-dlp"
if not os.path.isfile(YTDLP_BIN):
    YTDLP_BIN = shutil.which("yt-dlp") or "yt-dlp"

_active_downloads: dict[str, asyncio.Task] = {}

# Watch Together downloads land on this machine's disk, so each one is capped
# and the folder is trimmed. All of these can be changed in the environment.
WATCH_MAX_SECONDS = int(os.environ.get("WATCH_MAX_SECONDS", str(4 * 3600)) or 0)
WATCH_MAX_FILESIZE = os.environ.get("WATCH_MAX_FILESIZE", "8G").strip()
WATCH_DIR_MAX_BYTES = int(float(os.environ.get("WATCH_DIR_MAX_GB", "20") or 0) * 1024**3)
WATCH_MIN_FREE_BYTES = int(float(os.environ.get("WATCH_MIN_FREE_GB", "10") or 0) * 1024**3)
WATCH_PARALLEL = max(1, int(os.environ.get("WATCH_PARALLEL", "2") or 1))
_download_slots = asyncio.Semaphore(WATCH_PARALLEL)


def _ytdlp_error(stderr: bytes, fallback: str) -> str:
    """The last line yt-dlp printed, short, without the 'ERROR:' prefix."""
    lines = [line.strip() for line in stderr.decode(errors="replace").splitlines() if line.strip()]
    if not lines:
        return fallback
    return lines[-1].removeprefix("ERROR:").strip()[:300] or fallback


def _trim_watch_dir(keep: str) -> None:
    """Deletes the least recently watched videos while the folder is too big."""
    if WATCH_DIR_MAX_BYTES <= 0:
        return
    # Anything touched in the last few minutes may be a download in progress.
    recent = time.time() - 600
    files = []
    for name in os.listdir(WATCH_DIR):
        path = os.path.join(WATCH_DIR, name)
        if not os.path.isfile(path):
            continue
        stat = os.stat(path)
        files.append((stat.st_mtime, stat.st_size, path, name))
    total = sum(size for _, size, _, _ in files)
    for _, size, path, name in sorted(files):
        if total <= WATCH_DIR_MAX_BYTES:
            break
        if path == keep or os.stat(path).st_mtime > recent:
            continue
        try:
            os.remove(path)
            total -= size
        except OSError:
            pass


async def run_yt_dlp_download(url_or_id: str) -> dict:
    url_or_id = url_or_id.strip()
    # yt-dlp reads anything starting with "-" as an option, never as a video.
    if not url_or_id or url_or_id.startswith("-") or len(url_or_id) > 500:
        raise ValueError("Give a YouTube link or a few words to search for.")
    cookies = ["--cookies", YDL_OPTIONS["cookiefile"]] if "cookiefile" in YDL_OPTIONS else []

    # First get metadata
    meta_cmd = [
        YTDLP_BIN,
        "--no-warnings",
        "--no-playlist",
        "--playlist-items", "1",
        "--default-search", "ytsearch1",
        "--print", "%(id)s\t%(title)s\t%(duration)s\t%(is_live)s",
        *cookies,
        "--",
        url_or_id,
    ]

    proc = await asyncio.create_subprocess_exec(
        *meta_cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout, stderr = await proc.communicate()
    if proc.returncode != 0:
        raise ValueError(_ytdlp_error(stderr, "Could not fetch YouTube video details."))

    line = stdout.decode().strip().split("\n")[-1]
    parts = line.split("\t")
    if len(parts) < 2 or not parts[0]:
        raise ValueError("Invalid YouTube video information.")

    video_id = parts[0].strip()
    title = parts[1].strip()
    try:
        duration = float(parts[2].strip()) if len(parts) > 2 and parts[2].strip() != "NA" else 0
    except ValueError:
        duration = 0
    if len(parts) > 3 and parts[3].strip() == "True":
        raise ValueError("Live streams can't be saved for Watch Together. Try it once the stream has ended.")
    if WATCH_MAX_SECONDS and duration > WATCH_MAX_SECONDS:
        hours = WATCH_MAX_SECONDS / 3600
        raise ValueError(f"That video is longer than {hours:g} hours, the most Watch Together can save.")
    # A video id only ever holds letters, digits, "-" and "_".
    if not video_id.replace("-", "").replace("_", "").isalnum():
        raise ValueError("Invalid YouTube video information.")

    target_file = os.path.join(WATCH_DIR, f"{video_id}.mp4")
    if os.path.isfile(target_file) and os.path.getsize(target_file) > 1000:
        os.utime(target_file)  # watched again, so it is the last one trimmed
        return {"id": video_id, "title": title, "duration": duration, "cached": True}

    async with _download_slots:
        _trim_watch_dir(keep=target_file)
        if WATCH_MIN_FREE_BYTES and shutil.disk_usage(WATCH_DIR).free < WATCH_MIN_FREE_BYTES:
            raise ValueError("The server is short on disk space right now, so it can't save new videos.")

        # Download format: best 1080p H.264 with audio, merged to mp4. "ext=mp4"
        # alone also matches YouTube's AV1 and VP9, which plenty of browsers and
        # Windows machines show as a blank picture, so it is only the fallback.
        dl_cmd = [
            YTDLP_BIN,
            "--no-warnings",
            "--no-playlist",
            "--playlist-items", "1",
            "-f", "bestvideo[height<=1080][vcodec^=avc1]+bestaudio[ext=m4a]/best[height<=1080][vcodec^=avc1]/bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=1080]+bestaudio/best[height<=1080]/best",
            "--merge-output-format", "mp4",
            *(["--max-filesize", WATCH_MAX_FILESIZE] if WATCH_MAX_FILESIZE else []),
            "-o", os.path.join(WATCH_DIR, f"{video_id}.%(ext)s"),
            *cookies,
            "--",
            f"https://www.youtube.com/watch?v={video_id}" if len(video_id) == 11 and not url_or_id.startswith("http") else url_or_id,
        ]

        proc_dl = await asyncio.create_subprocess_exec(
            *dl_cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        _, dl_stderr = await proc_dl.communicate()
        if proc_dl.returncode != 0 or not os.path.isfile(target_file):
            raise ValueError(_ytdlp_error(dl_stderr, "Failed to download video from YouTube."))

    return {"id": video_id, "title": title, "duration": duration, "cached": False}


async def watch_download(request: web.Request):
    try:
        body = await request.json()
        query = str(body.get("url") or body.get("query") or "").strip()
        if not query:
            return web.json_response({"error": "Give a YouTube URL or search query."}, status=400)

        # Check if already downloading to avoid duplicate runs
        if query in _active_downloads:
            result = await _active_downloads[query]
        else:
            task = asyncio.create_task(run_yt_dlp_download(query))
            _active_downloads[query] = task
            try:
                result = await task
            finally:
                _active_downloads.pop(query, None)

        return web.json_response({
            "ok": True,
            "id": result["id"],
            "title": result["title"],
            "duration": result["duration"],
            "stream_path": f"/watch/stream/{result['id']}.mp4",
        })
    except Exception as error:
        return web.json_response({"error": str(error)}, status=500)


async def watch_stream(request: web.Request):
    video_id = request.match_info.get("id", "").replace(".mp4", "")
    target = os.path.join(WATCH_DIR, f"{video_id}.mp4")
    if not os.path.isfile(target):
        return web.json_response({"error": "Video not found or still downloading."}, status=404)
    return web.FileResponse(target)


# ---------------------------------------------------------------------------
# Rolling HLS chunked streaming for Watch Together
# ---------------------------------------------------------------------------

HLS_DIR = os.path.join(WATCH_DIR, "hls")
os.makedirs(HLS_DIR, exist_ok=True)

FFMPEG_BIN = shutil.which("ffmpeg") or "ffmpeg"
HLS_SEGMENT_SECONDS = 4
HLS_IDLE_TIMEOUT = int(os.environ.get("HLS_IDLE_TIMEOUT", "90") or 90)
HLS_CLEANUP_TTL = int(os.environ.get("HLS_CLEANUP_TTL", "300") or 300)
HLS_MAX_BUFFER_AHEAD = int(os.environ.get("HLS_MAX_BUFFER_AHEAD", "90") or 90)
HLS_START_WAIT_SECONDS = float(os.environ.get("HLS_START_WAIT_SECONDS", "12") or 12)
HLS_MAX_SESSIONS = max(1, int(os.environ.get("HLS_MAX_SESSIONS", "6") or 6))

_HLS_SESSION_RE = re.compile(r"^[A-Za-z0-9_-]{4,64}$")
_HLS_FILE_RE = re.compile(r"^[A-Za-z0-9_.-]{1,64}\.(m3u8|ts|m4s)$")
_HLS_SEG_INDEX_RE = re.compile(r"^seg_(\d+)\.(?:ts|m4s)$")


@dataclasses.dataclass
class HlsSession:
    session_id: str
    video_id: str
    title: str
    duration: float
    url_or_query: str
    start_at: float
    max_bitrate_mbps: float | None
    directory: str
    process: asyncio.subprocess.Process | None = None
    created_at: float = dataclasses.field(default_factory=time.time)
    last_accessed: float = dataclasses.field(default_factory=time.time)
    highest_segment_requested: int = -1
    paused_by_pacing: bool = False
    stopped: bool = False
    stopped_at: float | None = None


_hls_sessions: dict[str, HlsSession] = {}


def _hls_format_selector(max_bitrate_mbps: float | None) -> str:
    if max_bitrate_mbps and max_bitrate_mbps > 0:
        kbps = max(500, int(max_bitrate_mbps * 1000))
        max_h = 720 if max_bitrate_mbps <= 3.0 else 1080
        return (
            f"bestvideo[height<={max_h}][vcodec^=avc1][tbr<={kbps}]+bestaudio[ext=m4a]/"
            f"best[height<={max_h}][vcodec^=avc1][tbr<={kbps}]/"
            f"bestvideo[height<={max_h}][vcodec^=avc1]+bestaudio[ext=m4a]/"
            f"bestvideo[height<={max_h}]+bestaudio/best[height<={max_h}]/best"
        )
    return (
        "bestvideo[height<=1080][vcodec^=avc1]+bestaudio[ext=m4a]/"
        "best[height<=1080][vcodec^=avc1]/"
        "bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/"
        "bestvideo[height<=1080]+bestaudio/best[height<=1080]/best"
    )


async def _resolve_hls_media(url_or_query: str, max_bitrate_mbps: float | None) -> dict:
    url_or_query = url_or_query.strip()
    if not url_or_query or url_or_query.startswith("-") or len(url_or_query) > 500:
        raise ValueError("Give a YouTube link or a few words to search for.")

    cookies = ["--cookies", YDL_OPTIONS["cookiefile"]] if "cookiefile" in YDL_OPTIONS else []
    cmd = [
        YTDLP_BIN,
        "--no-warnings",
        "--no-playlist",
        "--playlist-items", "1",
        "--default-search", "ytsearch1",
        "-f", _hls_format_selector(max_bitrate_mbps),
        "-j",
        *cookies,
        "--",
        url_or_query,
    ]
    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout, stderr = await proc.communicate()
    if proc.returncode != 0:
        raise ValueError(_ytdlp_error(stderr, "Could not resolve YouTube stream."))

    raw_lines = [line.strip() for line in stdout.decode(errors="replace").splitlines() if line.strip()]
    if not raw_lines:
        raise ValueError("Could not parse YouTube video metadata.")
    info = json.loads(raw_lines[-1])

    video_id = str(info.get("id") or "").strip()
    if not video_id or not video_id.replace("-", "").replace("_", "").isalnum():
        raise ValueError("Invalid YouTube video information.")
    if info.get("is_live"):
        raise ValueError("Live streams can't be buffered for Watch Together. Try it once the stream has ended.")

    title = str(info.get("title") or video_id).strip()
    try:
        duration = float(info.get("duration") or 0)
    except (TypeError, ValueError):
        duration = 0.0
    if WATCH_MAX_SECONDS and duration > WATCH_MAX_SECONDS:
        hours = WATCH_MAX_SECONDS / 3600
        raise ValueError(f"That video is longer than {hours:g} hours, the most Watch Together can stream.")

    requested = info.get("requested_formats") or []
    video_url: str | None = None
    audio_url: str | None = None
    vcodec = ""
    acodec = ""
    http_headers: dict[str, str] = {}

    if len(requested) >= 2:
        video_fmt, audio_fmt = requested[0], requested[1]
        video_url = video_fmt.get("url")
        audio_url = audio_fmt.get("url")
        vcodec = str(video_fmt.get("vcodec") or "").lower()
        acodec = str(audio_fmt.get("acodec") or "").lower()
        http_headers = dict(video_fmt.get("http_headers") or info.get("http_headers") or {})
    else:
        video_url = info.get("url")
        vcodec = str(info.get("vcodec") or "").lower()
        acodec = str(info.get("acodec") or "").lower()
        http_headers = dict(info.get("http_headers") or {})

    if not video_url:
        raise ValueError("No playable stream URL found for this video.")

    can_copy = vcodec.startswith(("avc1", "h264")) and (
        acodec.startswith(("mp4a", "aac")) or acodec in ("", "none")
    )

    return {
        "id": video_id,
        "title": title,
        "duration": duration,
        "video_url": video_url,
        "audio_url": audio_url,
        "can_copy": can_copy,
        "http_headers": http_headers,
    }


def _build_ffmpeg_hls_cmd(
    media: dict,
    out_dir: str,
    start_at: float,
    transcode: bool,
) -> list[str]:
    cmd = [FFMPEG_BIN, "-hide_banner", "-loglevel", "error", "-y"]

    user_agent = media.get("http_headers", {}).get("User-Agent")
    input_opts: list[str] = [
        "-reconnect", "1",
        "-reconnect_streamed", "1",
        "-reconnect_delay_max", "5",
    ]
    if user_agent:
        input_opts.extend(["-user_agent", user_agent])

    if start_at > 0:
        cmd.extend(["-ss", f"{start_at:.3f}"])
    cmd.extend(input_opts)
    cmd.extend(["-i", media["video_url"]])

    if media.get("audio_url"):
        if start_at > 0:
            cmd.extend(["-ss", f"{start_at:.3f}"])
        cmd.extend(input_opts)
        cmd.extend(["-i", media["audio_url"]])
        cmd.extend(["-map", "0:v:0", "-map", "1:a:0?"])

    if transcode:
        cmd.extend([
            "-c:v", "libx264",
            "-preset", "ultrafast",
            "-crf", "23",
            "-pix_fmt", "yuv420p",
            "-g", str(HLS_SEGMENT_SECONDS * 24),
            "-sc_threshold", "0",
            "-c:a", "aac",
            "-b:a", "128k",
            "-ac", "2",
        ])
    else:
        cmd.extend(["-c", "copy"])

    cmd.extend([
        "-f", "hls",
        "-hls_time", str(HLS_SEGMENT_SECONDS),
        "-hls_playlist_type", "event",
        "-hls_flags", "independent_segments+append_list",
        "-hls_segment_filename", os.path.join(out_dir, "seg_%05d.ts"),
        os.path.join(out_dir, "index.m3u8"),
    ])
    return cmd


def _count_hls_segments(directory: str) -> int:
    try:
        return sum(1 for name in os.listdir(directory) if _HLS_SEG_INDEX_RE.match(name))
    except OSError:
        return 0


def _resume_hls_process(session: HlsSession) -> None:
    if session.paused_by_pacing and session.process and session.process.returncode is None:
        if hasattr(signal, "SIGCONT"):
            try:
                session.process.send_signal(signal.SIGCONT)
            except ProcessLookupError:
                pass
        session.paused_by_pacing = False


def _pause_hls_process(session: HlsSession) -> None:
    if not session.paused_by_pacing and session.process and session.process.returncode is None:
        if hasattr(signal, "SIGSTOP"):
            try:
                session.process.send_signal(signal.SIGSTOP)
                session.paused_by_pacing = True
            except ProcessLookupError:
                pass


async def _terminate_hls_session(session: HlsSession) -> None:
    if session.stopped:
        return
    session.stopped = True
    session.stopped_at = time.time()
    proc = session.process
    if proc and proc.returncode is None:
        _resume_hls_process(session)
        try:
            proc.terminate()
        except ProcessLookupError:
            pass
        try:
            await asyncio.wait_for(proc.wait(), timeout=3.0)
        except asyncio.TimeoutError:
            try:
                proc.kill()
            except ProcessLookupError:
                pass


async def _spawn_and_wait_hls(media: dict, out_dir: str, start_at: float, transcode: bool) -> asyncio.subprocess.Process:
    cmd = _build_ffmpeg_hls_cmd(media, out_dir, start_at, transcode=transcode)
    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.DEVNULL,
        stderr=asyncio.subprocess.PIPE,
    )
    playlist_path = os.path.join(out_dir, "index.m3u8")
    deadline = time.monotonic() + HLS_START_WAIT_SECONDS
    while time.monotonic() < deadline:
        seg_count = _count_hls_segments(out_dir)
        playlist_ready = os.path.isfile(playlist_path) and os.path.getsize(playlist_path) > 0
        if playlist_ready and seg_count >= 2:
            return proc
        if proc.returncode is not None:
            # Very short video (< 8s) may finish with 1 segment cleanly.
            if proc.returncode == 0 and playlist_ready and seg_count >= 1:
                return proc
            stderr = b""
            if proc.stderr:
                stderr = await proc.stderr.read()
            raise RuntimeError(stderr.decode(errors="replace").strip()[-300:] or "ffmpeg exited before HLS segments were ready.")
        await asyncio.sleep(0.15)

    # If at least 1 segment + playlist is ready by the deadline, allow playback to begin.
    if os.path.isfile(playlist_path) and os.path.getsize(playlist_path) > 0 and _count_hls_segments(out_dir) >= 1:
        return proc

    try:
        proc.terminate()
    except ProcessLookupError:
        pass
    raise TimeoutError("Timed out waiting for HLS stream to buffer initial segments.")


async def _evict_oldest_hls_if_needed() -> None:
    active = [s for s in _hls_sessions.values() if not s.stopped]
    if len(active) < HLS_MAX_SESSIONS:
        return
    active.sort(key=lambda s: s.last_accessed)
    for victim in active[: len(active) - HLS_MAX_SESSIONS + 1]:
        await _terminate_hls_session(victim)


async def _start_hls_session(
    url_or_query: str,
    start_at: float = 0.0,
    max_bitrate_mbps: float | None = None,
) -> HlsSession:
    media = await _resolve_hls_media(url_or_query, max_bitrate_mbps)
    await _evict_oldest_hls_if_needed()

    session_id = f"{media['id']}_{secrets.token_hex(4)}"
    out_dir = os.path.join(HLS_DIR, session_id)
    os.makedirs(out_dir, exist_ok=True)

    use_transcode = not media["can_copy"]
    try:
        proc = await _spawn_and_wait_hls(media, out_dir, start_at, transcode=use_transcode)
    except Exception:
        if not use_transcode:
            # Stream copy failed; clean directory and fall back to ultrafast H.264 transcode.
            shutil.rmtree(out_dir, ignore_errors=True)
            os.makedirs(out_dir, exist_ok=True)
            try:
                proc = await _spawn_and_wait_hls(media, out_dir, start_at, transcode=True)
            except Exception:
                shutil.rmtree(out_dir, ignore_errors=True)
                raise
        else:
            shutil.rmtree(out_dir, ignore_errors=True)
            raise

    session = HlsSession(
        session_id=session_id,
        video_id=media["id"],
        title=media["title"],
        duration=media["duration"],
        url_or_query=url_or_query,
        start_at=start_at,
        max_bitrate_mbps=max_bitrate_mbps,
        directory=out_dir,
        process=proc,
    )
    _hls_sessions[session_id] = session
    return session


async def watch_hls_start(request: web.Request):
    try:
        body = await request.json()
        query = str(body.get("url") or body.get("query") or "").strip()
        if not query or query.startswith("-") or len(query) > 500:
            return web.json_response({"error": "Give a YouTube link or a few words to search for."}, status=400)

        raw_start = body.get("startAt", 0)
        try:
            start_at = max(0.0, float(raw_start or 0))
        except (TypeError, ValueError):
            start_at = 0.0

        raw_bitrate = body.get("maxBitrateMbps")
        max_bitrate_mbps: float | None = None
        if raw_bitrate is not None:
            try:
                parsed = float(raw_bitrate)
                if parsed > 0:
                    max_bitrate_mbps = parsed
            except (TypeError, ValueError):
                pass

        session = await _start_hls_session(query, start_at=start_at, max_bitrate_mbps=max_bitrate_mbps)
        return web.json_response({
            "ok": True,
            "id": session.video_id,
            "sessionId": session.session_id,
            "title": session.title,
            "duration": session.duration,
            "startAt": session.start_at,
            "stream_path": f"/watch/hls/{session.session_id}/index.m3u8",
        })
    except ValueError as error:
        return web.json_response({"error": str(error)}, status=400)
    except Exception as error:
        return web.json_response({"error": str(error)}, status=500)


async def watch_hls_seek(request: web.Request):
    try:
        body = await request.json()
        old_session_id = str(body.get("sessionId") or "").strip()
        old_session = _hls_sessions.get(old_session_id) if old_session_id else None

        query = str(body.get("url") or body.get("query") or (old_session.url_or_query if old_session else "")).strip()
        if not query or query.startswith("-") or len(query) > 500:
            return web.json_response({"error": "Missing YouTube URL or active session."}, status=400)

        try:
            start_at = max(0.0, float(body.get("startAt") or 0))
        except (TypeError, ValueError):
            return web.json_response({"error": "Invalid startAt timestamp."}, status=400)

        raw_bitrate = body.get("maxBitrateMbps")
        max_bitrate_mbps = old_session.max_bitrate_mbps if old_session else None
        if raw_bitrate is not None:
            try:
                parsed = float(raw_bitrate)
                if parsed > 0:
                    max_bitrate_mbps = parsed
            except (TypeError, ValueError):
                pass

        if old_session:
            await _terminate_hls_session(old_session)

        session = await _start_hls_session(query, start_at=start_at, max_bitrate_mbps=max_bitrate_mbps)
        return web.json_response({
            "ok": True,
            "id": session.video_id,
            "sessionId": session.session_id,
            "title": session.title,
            "duration": session.duration,
            "startAt": session.start_at,
            "stream_path": f"/watch/hls/{session.session_id}/index.m3u8",
        })
    except ValueError as error:
        return web.json_response({"error": str(error)}, status=400)
    except Exception as error:
        return web.json_response({"error": str(error)}, status=500)


async def watch_hls_file(request: web.Request):
    session_id = request.match_info.get("session", "")
    filename = request.match_info.get("file", "")
    if not _HLS_SESSION_RE.match(session_id) or not _HLS_FILE_RE.match(filename) or ".." in filename:
        return web.json_response({"error": "Invalid HLS path."}, status=400)

    hls_root = os.path.realpath(HLS_DIR)
    target = os.path.realpath(os.path.join(hls_root, session_id, filename))
    if not target.startswith(hls_root + os.sep) or not os.path.isfile(target):
        return web.json_response({"error": "HLS segment not found."}, status=404)

    session = _hls_sessions.get(session_id)
    if session:
        session.last_accessed = time.time()
        seg_match = _HLS_SEG_INDEX_RE.match(filename)
        if seg_match:
            seg_idx = int(seg_match.group(1))
            if seg_idx > session.highest_segment_requested:
                session.highest_segment_requested = seg_idx
            # Resume ffmpeg if viewer caught up within half of the rolling buffer window.
            max_ahead = max(4, HLS_MAX_BUFFER_AHEAD // HLS_SEGMENT_SECONDS)
            buffered_ahead = _count_hls_segments(session.directory) - (session.highest_segment_requested + 1)
            if session.paused_by_pacing and buffered_ahead <= max_ahead // 2:
                _resume_hls_process(session)

    if filename.endswith(".m3u8"):
        headers = {
            "Content-Type": "application/vnd.apple.mpegurl",
            "Cache-Control": "no-cache, no-store, must-revalidate",
        }
    elif filename.endswith(".m4s"):
        headers = {
            "Content-Type": "video/iso.segment",
            "Cache-Control": "public, max-age=3600",
        }
    else:
        headers = {
            "Content-Type": "video/mp2t",
            "Cache-Control": "public, max-age=3600",
        }

    return web.FileResponse(target, headers=headers)


async def hls_janitor():
    max_ahead = max(4, HLS_MAX_BUFFER_AHEAD // HLS_SEGMENT_SECONDS)
    while True:
        await asyncio.sleep(5)
        now = time.time()
        for session_id, session in list(_hls_sessions.items()):
            if not session.stopped:
                if now - session.last_accessed > HLS_IDLE_TIMEOUT:
                    await _terminate_hls_session(session)
                    continue
                if session.process and session.process.returncode is None:
                    buffered_ahead = _count_hls_segments(session.directory) - (session.highest_segment_requested + 1)
                    if buffered_ahead >= max_ahead and not session.paused_by_pacing:
                        _pause_hls_process(session)
                    elif buffered_ahead <= max_ahead // 2 and session.paused_by_pacing:
                        _resume_hls_process(session)
            else:
                if session.stopped_at and now - session.stopped_at > HLS_CLEANUP_TTL:
                    shutil.rmtree(session.directory, ignore_errors=True)
                    _hls_sessions.pop(session_id, None)


async def start_hls_janitor(app_instance: web.Application):
    app_instance["hls_janitor"] = asyncio.create_task(hls_janitor())


async def cleanup_hls_on_shutdown(app_instance: web.Application):
    janitor = app_instance.get("hls_janitor")
    if janitor:
        janitor.cancel()
    for session in list(_hls_sessions.values()):
        await _terminate_hls_session(session)


# YouTube breaks yt-dlp's extractors every few weeks, so a helper built once
# would quietly stop playing. Once a day (YTDLP_UPDATE_HOURS, 0 turns it off)
# yt-dlp is upgraded with pip in the interpreter running this file. A loaded
# module cannot be swapped in place, so when the version changes the helper
# exits and its supervisor (systemd Restart=always, Docker's restart policy)
# starts it again on the new one.
YTDLP_UPDATE_HOURS = float(os.environ.get("YTDLP_UPDATE_HOURS", "24") or 0)
_ytdlp_status = {"running": yt_dlp.version.__version__, "checked_at": None, "result": "not checked yet"}


def _installed_ytdlp_version() -> str:
    try:
        return importlib.metadata.version("yt-dlp")
    except importlib.metadata.PackageNotFoundError:
        return yt_dlp.version.__version__


# What pip had installed when this process loaded yt-dlp. Compare against this,
# not yt_dlp.version.__version__: pip normalises "2026.08.19" to "2026.8.19",
# so the two never matched and the helper restarted after every check.
_started_ytdlp = _installed_ytdlp_version()


async def update_ytdlp() -> dict:
    proc = await asyncio.create_subprocess_exec(
        sys.executable, "-m", "pip", "install", "--quiet", "--no-cache-dir", "--upgrade", "yt-dlp",
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    _, stderr = await proc.communicate()
    installed = _installed_ytdlp_version()
    _ytdlp_status.update(
        checked_at=int(time.time()),
        installed=installed,
        result="ok" if proc.returncode == 0 else "pip failed: " + stderr.decode(errors="replace").strip()[-200:],
    )
    if proc.returncode == 0 and installed != _started_ytdlp:
        print(f"[music-helper] yt-dlp {yt_dlp.version.__version__} -> {installed}; restarting onto it", flush=True)
        asyncio.get_running_loop().call_later(1, os._exit, 0)
    return dict(_ytdlp_status)


async def ytdlp_updater():
    await asyncio.sleep(60)
    while True:
        try:
            await update_ytdlp()
        except Exception as error:  # a failed check must not take the helper down
            _ytdlp_status.update(checked_at=int(time.time()), result=f"check failed: {error}")
        await asyncio.sleep(YTDLP_UPDATE_HOURS * 3600)


async def status(_request: web.Request):
    return web.json_response({"ok": True, "ytdlp": _ytdlp_status, "autoUpdate": YTDLP_UPDATE_HOURS > 0})


async def start_updater(app_instance: web.Application):
    if YTDLP_UPDATE_HOURS > 0:
        app_instance["ytdlp_updater"] = asyncio.create_task(ytdlp_updater())


app = web.Application(client_max_size=1024 * 1024)
app.on_startup.append(start_updater)
app.on_startup.append(start_hls_janitor)
app.on_shutdown.append(cleanup_hls_on_shutdown)
app.router.add_get("/health", health)
app.router.add_get("/status", status)
app.router.add_post("/resolve", resolve)
app.router.add_post("/watch/download", watch_download)
app.router.add_get("/watch/stream/{id}", watch_stream)
app.router.add_get("/watch/stream/{id}.mp4", watch_stream)
app.router.add_post("/watch/hls/start", watch_hls_start)
app.router.add_post("/watch/hls/seek", watch_hls_seek)
app.router.add_get("/watch/hls/{session}/{file}", watch_hls_file)


if __name__ == "__main__":
    # Loopback by default so a bare-metal install is not exposed; the Docker
    # image sets HOST=0.0.0.0 so the hoffle container can reach it.
    web.run_app(
        app,
        host=os.environ.get("HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "8731")),
        print=None,
    )

//! The app updating itself, the way the Electron app does (desktop/src/updater.js and mac-updater.js):
//! look for a newer release now and every 30 minutes, download it in the background, check it, and
//! swap the bundle when the person restarts (or by itself shortly after launch, or after the banner's
//! countdown, never during a call).
//!
//! Releases: `.github/workflows/gpui.yml` builds "Hoffle GPUI.app" on a `gpui-v<version>` tag and
//! attaches `Hoffle-GPUI-<version>-mac-arm64.zip` (the bundle, zipped by ditto) and `gpui-latest.json`,
//! which names each file with its size, SHA-256 and, when the release was signed, an ECDSA P-256
//! signature of that SHA-256. Those releases are never marked "latest": hoffle.online links to
//! releases/latest for the Electron app, so this module lists the releases and picks the newest
//! `gpui-v*` one itself.
//!
//! Only a real installed bundle updates (a `…/Hoffle GPUI.app` it can write to); a development run
//! from target/ never does. Without write access it offers the download instead (the web's "manual").

use std::io::{Read, Write};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::Value;
use sha2::{Digest, Sha256};

const REPO: &str = "Coxaexs/Hoffle";
const TAG_PREFIX: &str = "gpui-v";
const MANIFEST: &str = "gpui-latest.json";
/// How often a running app looks for a newer version (updater.js CHECK_EVERY_MS).
pub const CHECK_EVERY: Duration = Duration::from_secs(30 * 60);
/// An update ready this soon after launch installs at once (updater.js APPLY_AT_LAUNCH_MS).
pub const APPLY_AT_LAUNCH: Duration = Duration::from_secs(60);
/// The newest download a release may hold (the bundle is ~110 MB).
const MAX_SIZE: u64 = 600 * 1024 * 1024;

/// The public half of the release signing key, as an uncompressed SEC1 point in hex (65 bytes,
/// `04…`): `openssl ec -in gpui-update.pem -pubout -conv_form uncompressed -outform DER | tail -c 65 | xxd -p -c 200`.
/// While it is None an update is checked against the manifest's SHA-256 only (as mac-updater.js
/// checks latest-mac.yml's SHA-512); once set, every update must carry a valid signature.
const SIGNING_KEY: Option<&str> = Some("045419766f40af08cae2a9b2cd42bcb31e6469f2e9f09789d79af9484a7940df282918fa2db6f055895e3fce932e60871b41032a4430da68cd760d04ece53d947a");

/// The updater's state, as updater.js reports it to the page.
#[derive(Clone, Debug, PartialEq)]
pub enum Status {
    Idle,
    Checking,
    /// Percent downloaded.
    Downloading(u8),
    /// Downloaded and checked: restart to use it.
    Ready(String),
    /// Newer, but this copy cannot replace itself: the release page to download it from.
    Manual(String, String),
    Error,
}

/// This build's version (the workflow writes the tag's version into Cargo.toml before building).
pub fn current_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

/// The bundle this binary runs from (`…/Hoffle GPUI.app`), if it is one.
pub fn installed_bundle() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?.canonicalize().ok()?;
    let macos = exe.parent()?;
    let contents = macos.parent()?;
    let bundle = contents.parent()?;
    let is_bundle = macos.file_name()? == "MacOS" && contents.file_name()? == "Contents" && bundle.extension()? == "app";
    // A bundle in target/ is a development build: it is replaced by the next build, not by updates.
    let dev = bundle.components().any(|c| c.as_os_str() == "target");
    (is_bundle && !dev).then(|| bundle.to_path_buf())
}

/// Whether this copy can replace itself: the bundle and the folder holding it are writable.
pub fn can_install(bundle: &Path) -> bool {
    let writable = |p: &Path| std::fs::metadata(p).is_ok_and(|m| !m.permissions().readonly()) && access_w(p);
    writable(bundle) && bundle.parent().is_some_and(writable)
}

fn access_w(p: &Path) -> bool {
    use std::os::unix::ffi::OsStrExt;
    let Ok(c) = std::ffi::CString::new(p.as_os_str().as_bytes()) else { return false };
    unsafe extern "C" {
        fn access(path: *const std::ffi::c_char, mode: i32) -> i32;
    }
    // SAFETY: a valid NUL-terminated path; W_OK is 2.
    unsafe { access(c.as_ptr(), 2) == 0 }
}

/// isNewerVersion(): dotted numbers, anything after a `-` ignored.
pub fn is_newer(remote: &str, current: &str) -> bool {
    let parse = |v: &str| -> Vec<u64> { v.trim_start_matches('v').split('-').next().unwrap_or("").split('.').map(|n| n.parse().unwrap_or(0)).collect() };
    let (a, b) = (parse(remote), parse(current));
    for i in 0..a.len().max(b.len()) {
        let (x, y) = (a.get(i).copied().unwrap_or(0), b.get(i).copied().unwrap_or(0));
        if x != y {
            return x > y;
        }
    }
    false
}

/// A newer release for this Mac.
#[derive(Clone, Debug)]
pub struct Offer {
    pub version: String,
    /// The release's page, for a copy that cannot install it.
    pub page: String,
    url: String,
    sha256: String,
    size: u64,
    signature: Option<String>,
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(60 * 10)))
        .timeout_connect(Some(Duration::from_secs(20)))
        .https_only(true)
        .build()
        .into()
}

fn get(agent: &ureq::Agent, url: &str) -> Result<ureq::http::Response<ureq::Body>, String> {
    agent.get(url).header("User-Agent", "Hoffle-GPUI-Updater").header("Accept", "application/vnd.github+json").call().map_err(|e| format!("{url}: {e}"))
}

/// Only files of this repository's releases are ever downloaded.
fn release_file(url: &str) -> bool {
    url.starts_with(&format!("https://github.com/{REPO}/releases/download/{TAG_PREFIX}"))
}

/// The newest `gpui-v*` release, if it is newer than this build and has a file for this Mac.
pub fn latest() -> Result<Option<Offer>, String> {
    let agent = agent();
    let mut response = get(&agent, &format!("https://api.github.com/repos/{REPO}/releases?per_page=30"))?;
    let releases: Value = serde_json::from_str(&response.body_mut().with_config().limit(4 * 1024 * 1024).read_to_string().map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let newest = releases
        .as_array()
        .into_iter()
        .flatten()
        .filter(|r| !r["draft"].as_bool().unwrap_or(true))
        .filter_map(|r| Some((r["tag_name"].as_str()?.strip_prefix(TAG_PREFIX)?.to_string(), r)))
        .reduce(|a, b| if is_newer(&b.0, &a.0) { b } else { a });
    let Some((version, release)) = newest else { return Ok(None) };
    if !is_newer(&version, current_version()) {
        return Ok(None);
    }
    let asset = |name: &str| {
        release["assets"].as_array().into_iter().flatten().find(|a| a["name"].as_str() == Some(name)).and_then(|a| a["browser_download_url"].as_str()).filter(|u| release_file(u)).map(str::to_string)
    };
    let Some(manifest_url) = asset(MANIFEST) else { return Ok(None) };
    let manifest: Value = serde_json::from_str(&get(&agent, &manifest_url)?.body_mut().with_config().limit(1024 * 1024).read_to_string().map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    if manifest["version"].as_str() != Some(version.as_str()) {
        return Err(format!("manifest names {} in release {version}", manifest["version"]));
    }
    let arch = if cfg!(target_arch = "aarch64") { "mac-arm64" } else { "mac-x64" };
    let Some(file) = manifest["files"].as_array().into_iter().flatten().find(|f| f["name"].as_str().is_some_and(|n| n.contains(arch) && n.ends_with(".zip"))) else { return Ok(None) };
    let name = file["name"].as_str().unwrap_or_default();
    let (Some(url), Some(sha256)) = (asset(name), file["sha256"].as_str()) else { return Ok(None) };
    Ok(Some(Offer {
        version,
        page: release["html_url"].as_str().filter(|u| u.starts_with(&format!("https://github.com/{REPO}/releases/"))).unwrap_or_default().to_string(),
        url,
        sha256: sha256.to_lowercase(),
        size: file["size"].as_u64().unwrap_or(0),
        signature: file["signature"].as_str().filter(|s| !s.is_empty()).map(str::to_string),
    }))
}

/// Where downloads are unpacked before the swap.
pub fn stage_dir() -> Option<PathBuf> {
    Some(crate::config_dir()?.join("pending-update"))
}

/// Downloads the offer, checks its size, SHA-256 and signature, and unpacks it; answers the new
/// bundle, ready for [`install`].
pub fn download(offer: &Offer, mut progress: impl FnMut(u8)) -> Result<PathBuf, String> {
    let stage = stage_dir().ok_or("no settings folder")?;
    let _ = std::fs::remove_dir_all(&stage);
    std::fs::create_dir_all(&stage).map_err(|e| e.to_string())?;
    let zip = stage.join("update.zip");
    let response = get(&agent(), &offer.url)?;
    let total = response.headers().get("content-length").and_then(|v| v.to_str().ok()?.parse::<u64>().ok()).unwrap_or(offer.size);
    if total > MAX_SIZE || offer.size > MAX_SIZE {
        return Err("update too large".into());
    }
    let mut reader = response.into_body().into_with_config().limit(MAX_SIZE).reader();
    let mut out = std::fs::File::create(&zip).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut buf = vec![0u8; 256 * 1024];
    let (mut got, mut shown) = (0u64, 255u8);
    loop {
        let n = reader.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hash.update(&buf[..n]);
        out.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        got += n as u64;
        if total > 0 {
            let percent = (got * 100 / total).min(100) as u8;
            if percent != shown {
                shown = percent;
                progress(percent);
            }
        }
    }
    out.flush().map_err(|e| e.to_string())?;
    drop(out);
    let digest: [u8; 32] = hash.finalize().into();
    let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    let fail = |why: &str| {
        let _ = std::fs::remove_dir_all(&stage);
        Err(why.to_string())
    };
    if (offer.size > 0 && got != offer.size) || hex != offer.sha256 {
        return fail("update checksum mismatch");
    }
    if let Some(key) = SIGNING_KEY {
        match &offer.signature {
            Some(sig) if verify(key, &digest, sig) => {}
            _ => return fail("update signature missing or wrong"),
        }
    }
    let unpacked = stage.join("unpacked");
    let status = std::process::Command::new("/usr/bin/ditto").arg("-xk").arg(&zip).arg(&unpacked).status().map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&zip);
    if !status.success() {
        return fail("could not unpack the update");
    }
    let app = unpacked.join("Hoffle GPUI.app");
    if !app.join("Contents/MacOS/Hoffle GPUI").is_file() {
        return fail("the update holds no Hoffle GPUI.app");
    }
    // The bundle's own (ad-hoc) signature must still hold.
    let sealed = std::process::Command::new("/usr/bin/codesign").args(["--verify", "--deep", "--strict"]).arg(&app).status().is_ok_and(|s| s.success());
    if !sealed {
        return fail("the update's code signature does not verify");
    }
    Ok(app)
}

/// ECDSA P-256 over the file's SHA-256 (`openssl dgst -sha256 -sign` of the digest's bytes; the
/// signature is base64 DER).
fn verify(key_hex: &str, digest: &[u8; 32], signature_b64: &str) -> bool {
    use base64::Engine;
    use p256::ecdsa::signature::Verifier;
    let Some(key) = (0..key_hex.len()).step_by(2).map(|i| u8::from_str_radix(key_hex.get(i..i + 2)?, 16).ok()).collect::<Option<Vec<u8>>>() else { return false };
    let Ok(key) = p256::ecdsa::VerifyingKey::from_sec1_bytes(&key) else { return false };
    let Ok(der) = base64::engine::general_purpose::STANDARD.decode(signature_b64.trim()) else { return false };
    let Ok(sig) = p256::ecdsa::Signature::from_der(&der) else { return false };
    key.verify(digest, &sig).is_ok()
}

/// Swaps `bundle` for `new_app` once this process has quit, then opens the new one (mac-updater.js
/// spawnSwapScript): the old bundle is kept until the new one is in place, and put back if the move
/// fails. The caller quits the app right after.
pub fn install(new_app: &Path, bundle: &Path, relaunch: bool) -> Result<(), String> {
    let stage = stage_dir().ok_or("no settings folder")?;
    let script = stage.join("apply-update.sh");
    std::fs::write(
        &script,
        concat!(
            "#!/bin/sh\n",
            "set -eu\n",
            "pid=\"$1\"; app=\"$2\"; new_app=\"$3\"; stage=\"$4\"; relaunch=\"$5\"\n",
            "i=0\n",
            "while kill -0 \"$pid\" 2>/dev/null && [ $i -lt 150 ]; do sleep 0.2; i=$((i + 1)); done\n",
            "rm -rf \"$app.old\"\n",
            "mv \"$app\" \"$app.old\"\n",
            "if mv \"$new_app\" \"$app\"; then\n",
            "  rm -rf \"$app.old\"\n",
            "else\n",
            "  mv \"$app.old\" \"$app\"\n",
            "  exit 1\n",
            "fi\n",
            "xattr -cr \"$app\" 2>/dev/null || true\n",
            "rm -rf \"$stage\"\n",
            "if [ \"$relaunch\" = \"1\" ]; then open -n \"$app\"; fi\n",
        ),
    )
    .map_err(|e| e.to_string())?;
    std::process::Command::new("/bin/sh")
        .arg(&script)
        .arg(std::process::id().to_string())
        .arg(bundle)
        .arg(new_app)
        .arg(&stage)
        .arg(if relaunch { "1" } else { "0" })
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        // Its own process group, so the swap outlives the app quitting.
        .process_group(0)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions() {
        assert!(is_newer("0.2.0", "0.1.9"));
        assert!(is_newer("1.0", "0.9.9"));
        assert!(!is_newer("0.1.0", "0.1.0"));
        assert!(!is_newer("0.1.0-beta", "0.1.0"));
        assert!(is_newer("0.10.0", "0.9.0"));
    }

    #[test]
    fn only_this_repos_release_files() {
        assert!(release_file("https://github.com/Coxaexs/Hoffle/releases/download/gpui-v0.2.0/x.zip"));
        assert!(!release_file("https://github.com/Coxaexs/Hoffle/releases/download/desktop-v2.0.0/x.zip"));
        assert!(!release_file("https://example.com/Coxaexs/Hoffle/releases/download/gpui-v0.2.0/x.zip"));
    }
}

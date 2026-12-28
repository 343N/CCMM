// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{App, Manager, PhysicalSize, Window};
use tauri_plugin_log::{LogTarget};

const DISABLED_SUFFIX: &str = ".disabled";
const MODS_DIR_NAME: &str = "Mods";

/// Cortex Command unpacks `.zip` mods into `.rte` folders on launch, so a mod is either.
#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
enum ModKind {
    Folder,
    Archive,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalMod {
    file_name: String,
    /// The entry's name when enabled, i.e. without the ".disabled" suffix.
    base_name: String,
    kind: ModKind,
    enabled: bool,
    size: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadedMod {
    file_name: String,
    /// The `.rte` folders the game will unpack the archive into.
    rte_names: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadProgress {
    mod_id: u64,
    received: u64,
    total: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GameDirInfo {
    /// The game folder to use: the one checked, or its parent if the Mods folder itself was picked.
    game_dir: String,
    mods_dir: String,
    /// Whether the folder has the game's executable or its Data/Base.rte.
    looks_like_game: bool,
}

/// The folder inside the game folder that Cortex Command loads mods from.
fn mods_dir(game_dir: &str) -> PathBuf {
    Path::new(game_dir).join(MODS_DIR_NAME)
}

/// Whether a file looks like the game's executable, e.g. "Cortex Command.exe".
fn is_game_exe(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|name| name.to_str()) else { return false };
    let name = name.to_ascii_lowercase().replace([' ', '_', '-'], "");
    if !name.starts_with("cortexcommand") || !path.is_file() {
        return false;
    }
    #[cfg(windows)]
    return name.ends_with(".exe");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        return fs::metadata(path).is_ok_and(|meta| meta.permissions().mode() & 0o111 != 0);
    }
}

/// The game's executable in its folder, preferring a release build over debug ones.
fn find_game_exe(dir: &Path) -> Option<PathBuf> {
    let mut found: Vec<PathBuf> = fs::read_dir(dir).ok()?.flatten().map(|entry| entry.path()).filter(|path| is_game_exe(path)).collect();
    found.sort_by_key(|path| {
        let name = path.file_name().unwrap_or_default().to_string_lossy().to_ascii_lowercase();
        (name.contains("debug"), name.len())
    });
    found.into_iter().next()
}

/// Whether a folder looks like a Cortex Command install.
fn is_game_dir(dir: &Path) -> bool {
    dir.join("Data").join("Base.rte").is_dir() || find_game_exe(dir).is_some()
}

/// Starts a process that keeps running if CCMM exits or is killed. CCMM keeps no handle to it.
#[cfg(windows)]
fn spawn_detached(exe: &Path, dir: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
    const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const ERROR_ACCESS_DENIED: i32 = 5;

    // Leave any job object CCMM is in, so closing the job (e.g. `tauri dev` exiting) can't take the game with it.
    let started = Command::new(exe)
        .current_dir(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NEW_PROCESS_GROUP | CREATE_BREAKAWAY_FROM_JOB)
        .spawn();
    match started {
        Ok(_) => return Ok(()),
        Err(e) if e.raw_os_error() != Some(ERROR_ACCESS_DENIED) => return Err(e.to_string()),
        Err(_) => {}
    }

    // The job doesn't allow leaving it (cargo's doesn't, under `tauri dev`), so have WMI start the
    // game instead: then it's WMI's process, outside the job, rather than CCMM's child.
    // Paths go in through the environment so they never need quoting inside the script.
    let script = "$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create \
        -Arguments @{ CommandLine = $env:CCMM_GAME_COMMAND; CurrentDirectory = $env:CCMM_GAME_DIR }; \
        exit $r.ReturnValue";
    let status = Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .env("CCMM_GAME_COMMAND", format!("\"{}\"", exe.display()))
        .env("CCMM_GAME_DIR", dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .map_err(|e| e.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("Windows couldn't start it (WMI returned {})", status.code().unwrap_or(-1)))
    }
}

/// Starts a process that keeps running if CCMM exits or is killed. CCMM keeps no handle to it.
#[cfg(unix)]
fn spawn_detached(exe: &Path, dir: &Path) -> Result<(), String> {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};
    // Its own process group, so signals sent to CCMM's group don't reach the game.
    Command::new(exe)
        .current_dir(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()
        .map(drop)
        .map_err(|e| e.to_string())
}

/// Joins a bare file name onto the mods folder, rejecting anything that could point outside it.
fn mod_path(mod_dir: &Path, name: &str) -> Result<PathBuf, String> {
    if Path::new(name).file_name() != Some(name.as_ref()) {
        return Err(format!("Invalid mod name: {name}"));
    }
    Ok(mod_dir.join(name))
}

fn strip_suffix_ci<'a>(name: &'a str, suffix: &str) -> Option<&'a str> {
    let split = name.len().checked_sub(suffix.len())?;
    (name.is_char_boundary(split) && name[split..].eq_ignore_ascii_case(suffix)).then(|| &name[..split])
}

/// Works out what a Mods folder entry is: its kind, its name when enabled, and whether it's enabled.
fn classify(name: &str, is_dir: bool) -> Option<(ModKind, String, bool)> {
    let (stem, enabled) = match strip_suffix_ci(name, DISABLED_SUFFIX) {
        Some(stem) => (stem, false),
        None => (name, true),
    };
    if is_dir {
        strip_suffix_ci(stem, ".rte").map(|_| (ModKind::Folder, stem.to_string(), enabled))
    } else if strip_suffix_ci(stem, ".zip").is_some() {
        Some((ModKind::Archive, stem.to_string(), enabled))
    } else if !enabled {
        // Earlier CCMM builds disabled archives by swapping ".zip" for ".disabled".
        Some((ModKind::Archive, format!("{stem}.zip"), false))
    } else {
        None
    }
}

fn dir_size(dir: &Path) -> u64 {
    let mut total = 0;
    let mut pending = vec![dir.to_path_buf()];
    while let Some(dir) = pending.pop() {
        let Ok(entries) = fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            // DirEntry metadata doesn't follow symlinks, so a looping link can't trap us here.
            let Ok(meta) = entry.metadata() else { continue };
            if meta.is_dir() {
                pending.push(entry.path());
            } else {
                total += meta.len();
            }
        }
    }
    total
}

/// Deletes a mod folder or archive, refusing anything that isn't one.
fn remove_mod_entry(mod_dir: &Path, name: &str) -> Result<(), String> {
    let path = mod_path(mod_dir, name)?;
    let Ok(meta) = fs::metadata(&path) else { return Ok(()) };
    if classify(name, meta.is_dir()).is_none() {
        return Err(format!("Refusing to remove {name}: it isn't a mod"));
    }
    let is_link = fs::symlink_metadata(&path).map(|m| m.file_type().is_symlink()).unwrap_or(false);
    let result = if is_link {
        // Remove the link itself, never what it points at.
        fs::remove_file(&path).or_else(|_| fs::remove_dir(&path))
    } else if meta.is_dir() {
        fs::remove_dir_all(&path)
    } else {
        fs::remove_file(&path)
    };
    result.map_err(|e| format!("Couldn't remove {name}: {e}"))
}

/// Lists the top-level `.rte` folders inside a mod archive.
fn archive_rte_names(path: &Path) -> Result<Vec<String>, String> {
    let file = File::open(path).map_err(|e| format!("Couldn't open the download: {e}"))?;
    let archive = zip::ZipArchive::new(file).map_err(|e| format!("The download isn't a valid zip archive: {e}"))?;
    let mut names: Vec<String> = Vec::new();
    for entry in archive.file_names() {
        let top = entry.split(['/', '\\']).next().unwrap_or_default();
        if strip_suffix_ci(top, ".rte").is_some() && !names.iter().any(|n| n.eq_ignore_ascii_case(top)) {
            names.push(top.to_string());
        }
    }
    Ok(names)
}

/// Checks a folder chosen as the game folder, correcting it if the Mods folder itself was picked.
#[tauri::command]
fn check_game_dir(game_dir: String) -> GameDirInfo {
    let chosen = Path::new(&game_dir);
    let picked_mods_dir = chosen.file_name().is_some_and(|name| name.eq_ignore_ascii_case(MODS_DIR_NAME));
    let dir = match chosen.parent() {
        Some(parent) if picked_mods_dir && !is_game_dir(chosen) && is_game_dir(parent) => parent,
        _ => chosen,
    };
    let game_dir = dir.to_string_lossy().into_owned();
    GameDirInfo {
        mods_dir: mods_dir(&game_dir).to_string_lossy().into_owned(),
        looks_like_game: is_game_dir(dir),
        game_dir,
    }
}

/// Lists every mod folder and archive in the game's Mods folder, enabled or not.
#[tauri::command]
async fn list_mods(game_dir: String) -> Result<Vec<LocalMod>, String> {
    let mod_dir = mods_dir(&game_dir);
    // The game makes its Mods folder on first launch, so a fresh install may not have one yet.
    if !mod_dir.exists() {
        return Ok(Vec::new());
    }
    let entries = fs::read_dir(&mod_dir).map_err(|e| format!("Couldn't read {}: {e}", mod_dir.display()))?;
    let mut mods = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        // fs::metadata follows symlinks, so linked-in .rte folders still count.
        let Ok(meta) = fs::metadata(&path) else { continue };
        let Some(file_name) = entry.file_name().to_str().map(str::to_owned) else { continue };
        let Some((kind, base_name, enabled)) = classify(&file_name, meta.is_dir()) else { continue };
        let size = if meta.is_dir() { dir_size(&path) } else { meta.len() };
        mods.push(LocalMod { file_name, base_name, kind, enabled, size });
    }
    mods.sort_by_key(|m| m.base_name.to_lowercase());
    Ok(mods)
}

/// Enables or disables a mod folder or archive by adding or removing ".disabled", returning its new name.
#[tauri::command]
fn set_mod_enabled(game_dir: String, file_name: String, enabled: bool) -> Result<String, String> {
    let mod_dir = mods_dir(&game_dir);
    let path = mod_path(&mod_dir, &file_name)?;
    let meta = fs::metadata(&path).map_err(|e| format!("Couldn't find {file_name}: {e}"))?;
    let (_, base_name, current) = classify(&file_name, meta.is_dir())
        .ok_or_else(|| format!("{file_name} isn't a mod folder or archive"))?;
    if current == enabled {
        return Ok(file_name);
    }
    let target_name = if enabled { base_name } else { format!("{base_name}{DISABLED_SUFFIX}") };
    let target = mod_path(&mod_dir, &target_name)?;
    if target.exists() {
        return Err(format!("{target_name} already exists"));
    }
    fs::rename(&path, &target).map_err(|e| format!("Couldn't rename {file_name}: {e}"))?;
    Ok(target_name)
}

/// Starts Cortex Command from its folder and leaves it to run on its own.
#[tauri::command]
async fn launch_game(game_dir: String) -> Result<(), String> {
    let dir = Path::new(&game_dir);
    let exe = find_game_exe(dir).ok_or_else(|| format!("Couldn't find the Cortex Command executable in {game_dir}"))?;
    spawn_detached(&exe, dir).map_err(|e| format!("Couldn't start {}: {e}", exe.display()))
}

/// Uninstalls a mod by deleting its folders and archives from the game's Mods folder.
#[tauri::command]
async fn delete_mod(game_dir: String, file_names: Vec<String>) -> Result<(), String> {
    let mod_dir = mods_dir(&game_dir);
    for name in &file_names {
        remove_mod_entry(&mod_dir, name)?;
    }
    Ok(())
}

async fn fetch_to_file(window: &Window, mod_id: u64, url: &str, dest: &Path) -> Result<(), String> {
    let mut resp = reqwest::get(url)
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("Download failed: {e}"))?;
    let total = resp.content_length();
    let mut file = File::create(dest).map_err(|e| format!("Couldn't create {}: {e}", dest.display()))?;
    let mut received = 0u64;
    let mut last_emit = Instant::now();
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("Download interrupted: {e}"))? {
        file.write_all(&chunk).map_err(|e| format!("Couldn't write {}: {e}", dest.display()))?;
        received += chunk.len() as u64;
        if last_emit.elapsed() >= Duration::from_millis(200) {
            last_emit = Instant::now();
            let _ = window.emit("download-progress", DownloadProgress { mod_id, received, total });
        }
    }
    file.flush().map_err(|e| format!("Couldn't write {}: {e}", dest.display()))
}

/// Downloads a mod archive into the game's Mods folder as `file_name` for the game to unpack on launch.
/// The previous copy (`replaces`) and any folders the archive would unpack over are removed first,
/// so the game extracts it fresh.
#[tauri::command]
async fn download_mod(
    window: Window,
    mod_id: u64,
    url: String,
    game_dir: String,
    file_name: String,
    replaces: Vec<String>,
) -> Result<DownloadedMod, String> {
    let mod_dir = mods_dir(&game_dir);
    fs::create_dir_all(&mod_dir).map_err(|e| format!("Couldn't create {}: {e}", mod_dir.display()))?;
    let dest = mod_path(&mod_dir, &file_name)?;
    let partial = mod_path(&mod_dir, &format!("{file_name}.part"))?;

    let rte_names = match fetch_to_file(&window, mod_id, &url, &partial).await.and_then(|_| archive_rte_names(&partial)) {
        Ok(names) => names,
        Err(e) => {
            let _ = fs::remove_file(&partial);
            return Err(e);
        }
    };

    let mut stale = replaces;
    for rte in &rte_names {
        stale.push(rte.clone());
        stale.push(format!("{rte}{DISABLED_SUFFIX}"));
    }
    for name in stale.iter().filter(|name| !name.eq_ignore_ascii_case(&file_name)) {
        if let Err(e) = remove_mod_entry(&mod_dir, name) {
            let _ = fs::remove_file(&partial);
            return Err(e);
        }
    }

    fs::rename(&partial, &dest).map_err(|e| format!("Couldn't move download into place: {e}"))?;
    Ok(DownloadedMod { file_name, rte_names })
}

/// Until a window size has been saved, opens the window at half the main display's resolution, centred.
/// After that, the window-state plugin restores whatever size and position it was last closed at.
fn size_for_first_launch(app: &App, window: &Window) {
    let has_saved_state = app
        .path_resolver()
        .app_config_dir()
        .is_some_and(|dir| dir.join(tauri_plugin_window_state::STATE_FILENAME).exists());
    if has_saved_state {
        return;
    }
    let Ok(Some(monitor)) = window.primary_monitor() else { return };
    let resolution = monitor.size();
    let _ = window.set_size(PhysicalSize::new(resolution.width / 2, resolution.height / 2));
    let _ = window.center();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn describe(name: &str, is_dir: bool) -> Option<(&'static str, String, bool)> {
        classify(name, is_dir).map(|(kind, base, enabled)| {
            (match kind { ModKind::Folder => "folder", ModKind::Archive => "archive" }, base, enabled)
        })
    }

    #[test]
    fn classifies_mod_entries() {
        assert_eq!(describe("Foo.rte", true), Some(("folder", "Foo.rte".into(), true)));
        assert_eq!(describe("Foo.RTE.Disabled", true), Some(("folder", "Foo.RTE".into(), false)));
        assert_eq!(describe("Foo.rte.zip", false), Some(("archive", "Foo.rte.zip".into(), true)));
        assert_eq!(describe("Foo.zip.disabled", false), Some(("archive", "Foo.zip".into(), false)));
        assert_eq!(describe("Foo.rte.disabled", false), Some(("archive", "Foo.rte.zip".into(), false)));
        assert_eq!(describe("Foo.rte", false), None);
        assert_eq!(describe("Foo.zip", true), None);
        assert_eq!(describe("Settings.ini", false), None);
        assert_eq!(describe("Screenshots", true), None);
    }

    #[test]
    fn rejects_paths_outside_mod_dir() {
        let mods = Path::new("C:\\Mods");
        assert!(mod_path(mods, "Foo.rte").is_ok());
        for bad in ["..", "../Foo.rte", "a\\b.rte", "C:\\Foo.rte", ""] {
            assert!(mod_path(mods, bad).is_err(), "{bad} should be rejected");
        }
    }

    #[test]
    fn checks_game_dir() {
        let root = std::env::temp_dir().join(format!("ccmm-test-{}", std::process::id()));
        let game = root.join("Cortex Command");
        fs::create_dir_all(game.join("Mods")).unwrap();
        File::create(game.join("Cortex Command.exe")).unwrap();
        // Outside Windows, the game's executable is recognised by its executable bit.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(game.join("Cortex Command.exe"), fs::Permissions::from_mode(0o755)).unwrap();
        }

        let info = check_game_dir(game.to_string_lossy().into_owned());
        assert!(info.looks_like_game);
        assert_eq!(Path::new(&info.mods_dir), game.join("Mods"));

        // Picking the Mods folder by mistake resolves to the game folder.
        let info = check_game_dir(game.join("Mods").to_string_lossy().into_owned());
        assert_eq!(Path::new(&info.game_dir), game);

        assert!(!check_game_dir(root.to_string_lossy().into_owned()).looks_like_game);
        fs::remove_dir_all(&root).unwrap();
    }
}

/// The app's identifier before 1.0.0, which named the folders its data was saved in.
const OLD_APP_ID: &str = "com.343n.ccmm";

/// Moves data saved under the old identifier's folders into the current one's, so changing the
/// identifier doesn't lose settings, the mod list or install records. Runs before anything opens those files.
fn migrate_old_app_dirs(app_id: &str) {
    let mut bases: Vec<PathBuf> = [
        tauri::api::path::data_dir(),
        tauri::api::path::config_dir(),
        tauri::api::path::local_data_dir(),
    ]
    .into_iter()
    .flatten()
    .collect();
    // On Windows the data and config folders are the same one.
    bases.sort();
    bases.dedup();

    for base in bases {
        let old = base.join(OLD_APP_ID);
        let new = base.join(app_id);
        if old == new || !old.is_dir() {
            continue;
        }
        if !new.exists() {
            if let Err(e) = fs::rename(&old, &new) {
                eprintln!("Couldn't move {} to {}: {e}", old.display(), new.display());
            }
            continue;
        }
        // Both exist: move across whatever the new folder doesn't have yet, then drop the old one if emptied.
        let Ok(entries) = fs::read_dir(&old) else { continue };
        for entry in entries.flatten() {
            let target = new.join(entry.file_name());
            if !target.exists() {
                let _ = fs::rename(entry.path(), target);
            }
        }
        let _ = fs::remove_dir(&old);
    }
}

fn main() {
    let context = tauri::generate_context!();
    migrate_old_app_dirs(&context.config().tauri.bundle.identifier);

    // trace!("A trace-level message");
    // debug!("A debug-level message");
    // info!("An info-level message");
    // warn!("A warn-level message");
    // error!("An error-level message");

    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![check_game_dir, list_mods, set_mod_enabled, download_mod, delete_mod, launch_game])
        .plugin(tauri_plugin_log::Builder::default().targets([
            LogTarget::LogDir,
            LogTarget::Stdout,
        ]).build())
        .plugin(tauri_plugin_store::Builder::default().build())
        // Remembers the window's size and position between launches.
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .setup(|app| {
            if let Some(window) = app.get_window("main") {
                size_for_first_launch(app, &window);
            }
            Ok(())
        })
        .run(context)
        .expect("error while running tauri application");
}

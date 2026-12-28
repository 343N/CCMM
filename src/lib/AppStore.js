import { Store } from "tauri-plugin-store-api"
import { invoke } from "@tauri-apps/api/tauri"

export const AppStore = new Store('mm.config')

const GAME_PATH_KEY = "ccGamePath"
// Earlier versions stored the Mods folder itself rather than the game folder.
const LEGACY_MODS_PATH_KEY = "ccModPath"
const INTRO_SOUND_KEY = "introSound"
const CONFIRM_UNINSTALL_KEY = "confirmUninstall"

/** Checks a folder chosen as the Cortex Command folder; see check_game_dir in main.rs. */
export const checkGameDir = (gameDir) => invoke("check_game_dir", { gameDir })

/** The Cortex Command folder (where the exe is), or "" if none has been chosen. */
export async function getGamePath() {
  let gamePath = await AppStore.get(GAME_PATH_KEY)
  if (gamePath) return gamePath

  let legacyModsPath = await AppStore.get(LEGACY_MODS_PATH_KEY)
  if (!legacyModsPath) return ""
  // check_game_dir resolves a Mods folder to the game folder above it.
  gamePath = (await checkGameDir(legacyModsPath)).gameDir
  await AppStore.set(GAME_PATH_KEY, gamePath)
  await AppStore.delete(LEGACY_MODS_PATH_KEY)
  await AppStore.save()
  return gamePath
}

export async function setGamePath(gamePath) {
  await AppStore.set(GAME_PATH_KEY, gamePath)
  await AppStore.save()
}

/** Whether to play the intro sound on launch. On unless turned off. */
export const getIntroSound = async () => (await AppStore.get(INTRO_SOUND_KEY)) ?? true

export async function setIntroSound(enabled) {
  await AppStore.set(INTRO_SOUND_KEY, enabled)
  await AppStore.save()
}

/** Whether uninstalling a mod asks for confirmation first. On unless turned off. */
export const getConfirmUninstall = async () => (await AppStore.get(CONFIRM_UNINSTALL_KEY)) ?? true

export async function setConfirmUninstall(enabled) {
  await AppStore.set(CONFIRM_UNINSTALL_KEY, enabled)
  await AppStore.save()
}

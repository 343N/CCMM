<script>
  import { Input, Label, A, Helper, Button, Checkbox} from 'flowbite-svelte'
  import {open as openShell} from '@tauri-apps/api/shell'
  import {open as openDialog} from '@tauri-apps/api/dialog'
  import { AppStore, checkGameDir, getConfirmUninstall, getGamePath, getIntroSound, setConfirmUninstall, setGamePath, setIntroSound } from "../lib/AppStore"
  import { createEventDispatcher, onDestroy } from 'svelte';
  import ExternalLinkIcon from './ExternalLinkIcon.svelte';

  export let apiKey = ""
  export let apiUserId = ""
  export let gamePath = ""

  export let visible = true

  const dispatch = createEventDispatcher()

  let openInBrowser = async (e) => {
    e.preventDefault()
    await openShell(e.currentTarget.dataset.externalLink)
  }

  // What check_game_dir said about gamePath: { gameDir, modsDir, looksLikeGame }
  let gameInfo = null
  let introSound = true
  let confirmUninstall = true

  // Typing in the API fields saves once it pauses for this long.
  const SAVE_DELAY_MS = 600

  let loaded = false
  let saveTimer
  let savedApiDetails = ""

  // Settings save silently; only a failure is shown.
  let saveError = null
  let saveQuietly = async (save) => {
    try {
      await save()
      saveError = null
      return true
    } catch (e) {
      saveError = `Couldn't save settings: ${e}`
      return false
    }
  }

  let setGameFolder = async (e) => {
    let selected = (await openDialog({directory: true, defaultPath: gamePath || ""}))
    // Cancelling the picker keeps whatever folder was already chosen.
    if (!selected) return
    gameInfo = await checkGameDir(selected)
    gamePath = gameInfo.gameDir

    // Remember the folder straight away so it survives a relaunch without pressing Save.
    if (await saveQuietly(() => setGamePath(gamePath))) dispatchSave()
  }

  let toggleIntroSound = async (e) => {
    introSound = e.target.checked
    await saveQuietly(() => setIntroSound(introSound))
  }

  let toggleConfirmUninstall = async (e) => {
    confirmUninstall = e.target.checked
    await saveQuietly(() => setConfirmUninstall(confirmUninstall))
  }

  let saveApiDetails = async () => {
    clearTimeout(saveTimer)
    saveTimer = null
    let snapshot = JSON.stringify([apiKey, apiUserId])
    if (snapshot === savedApiDetails) return
    let ok = await saveQuietly(async () => {
      await AppStore.set("apiKey", apiKey)
      await AppStore.set("apiUserId", apiUserId)
      // The store plugin only writes to disk on a clean exit, so flush now.
      await AppStore.save()
    })
    // On failure, leave savedApiDetails alone so the next edit tries again.
    if (!ok) return
    savedApiDetails = snapshot
    dispatchSave()
  }

  // Wait for typing to pause, so a half-typed key isn't sent off to mod.io.
  let scheduleSave = () => {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(saveApiDetails, SAVE_DELAY_MS)
  }
  $: if (loaded) scheduleSave(apiKey, apiUserId)

  // Don't lose a pending save when switching tabs mid-edit.
  onDestroy(() => { if (saveTimer) saveApiDetails() })

  let dispatchSave = () => {
    dispatch("save",
      {
        "apiKey": apiKey,
        "apiUserId": apiUserId,
        "gamePath": gamePath
      })
  }

  let loadConfig = async (e) => {
    apiKey = await AppStore.get("apiKey") || ""
    apiUserId = await AppStore.get("apiUserId") || ""
    gamePath = await getGamePath()
    gameInfo = gamePath ? await checkGameDir(gamePath) : null
    introSound = await getIntroSound()
    confirmUninstall = await getConfirmUninstall()
    savedApiDetails = JSON.stringify([apiKey, apiUserId])
    loaded = true
  }



</script>

{#if visible}

<div id="configContainer" use:loadConfig>

  <section class="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-800">
    <h3 class="text-base font-semibold text-gray-900 dark:text-white">mod.io account</h3>
    <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">
      <A href="#" data-external-link='https://mod.io/me/access' on:click={openInBrowser}>Get them from your mod.io access page <ExternalLinkIcon size="ms-1 h-3.5 w-3.5" /></A>
    </p>
    <div id="apiContainer">
      <div>
        <Label for="api_key" class="mb-1.5">API key</Label>
        <Input type="password" id="api_key" bind:value={apiKey} required />
      </div>
      <div>
        <Label for="api_userid" class="mb-1.5">API user ID</Label>
        <Input type="text" id="api_userid" bind:value={apiUserId} required />
      </div>
    </div>
  </section>

  <section class="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-800">
    <h3 class="text-base font-semibold text-gray-900 dark:text-white">Cortex Command folder</h3>
    <Helper class="mt-1 text-sm">The folder with the game's .exe, e.g. C:\Games\Cortex Command</Helper>
    <div class="folderRow">
      <code class="folder text-sm" class:text-gray-400={!gamePath} title={gamePath}>{gamePath || "No folder chosen."}</code>
      <Button id="configGameFolderPicker" color="alternative" on:click={setGameFolder}>Choose Folder</Button>
    </div>
    {#if gameInfo}
      <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">Mods folder: <span class="font-mono">{gameInfo.modsDir}</span></p>
      {#if !gameInfo.looksLikeGame}
        <p class="mt-2 text-sm text-amber-500">This doesn't look like a Cortex Command folder.</p>
      {/if}
    {/if}
  </section>

  <section class="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-800">
    <h3 class="text-base font-semibold text-gray-900 dark:text-white">General</h3>
    <Checkbox class="mt-3" checked={introSound} on:change={toggleIntroSound}>Play intro sound</Checkbox>
    <Checkbox class="mt-3" checked={confirmUninstall} on:change={toggleConfirmUninstall}>Confirm before uninstalling mods</Checkbox>
  </section>

  <div id="saveContainer" class="text-sm" aria-live="polite">
    {#if saveError}<span class="text-red-500">{saveError}</span>{/if}
  </div>

</div>

{/if}
<style>

#configContainer {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  max-width: 42rem;
  margin: 0 auto;
  padding-top: 1rem;
}

#apiContainer {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  gap: 1rem;
  margin-top: 1rem;
}

.folderRow {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  margin-top: 1rem;
}

.folder {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 0.6rem 0.75rem;
  border-radius: 0.5rem;
  background-color: rgb(0 0 0 / 0.2);
}

#saveContainer {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 1rem;
}

</style>

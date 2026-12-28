<script>


  import { Button, Spinner, Tabs, TabItem } from 'flowbite-svelte'
  import { invoke } from '@tauri-apps/api/tauri'
  import { AppStore, getGamePath } from '../lib/AppStore.js'
  import Config from '../components/Config.svelte';
  import RemoteModBrowser from '../components/RemoteModBrowser.svelte';
  import LocalModBrowser from '../components/LocalModBrowser.svelte';
  import ConfirmUninstallModal from '../components/ConfirmUninstallModal.svelte';
  import { startCatalogSync } from '../lib/ModCatalog.js';

  export let visible = true

  $: has_config = false;

  let apiKey
  let apiUserId
  let gamePath
  let settingsOpen = false

  let checkHasConfig = async () => {
    apiKey = await AppStore.get("apiKey")
    apiUserId = await AppStore.get("apiUserId")
    gamePath = await getGamePath()
    has_config = apiKey && apiUserId && gamePath
    // Runs for the life of the app, whichever tab is open.
    if (has_config) startCatalogSync(apiKey, apiUserId)
  }
  checkHasConfig()

  // Stays disabled briefly after starting the game, so a double click can't start it twice.
  const RELAUNCH_DELAY_MS = 3000

  let launching = false
  let launchError = null

  let launchGame = async () => {
    launching = true
    launchError = null
    try {
      await invoke("launch_game", { gameDir: gamePath })
      setTimeout(() => launching = false, RELAUNCH_DELAY_MS)
    } catch (e) {
      launchError = String(e)
      launching = false
    }
  }

</script>

{#if visible}
<!-- Only the tabs scroll; the footer sits below them, so nothing a tab does can move it. -->
<div class="shell">
<div class="scroller">
<div class="app">

  <header>
    <img src="logo-32.webp" alt="" class="h-7 w-7"/>
    <span class="text-base font-semibold text-gray-900 dark:text-white">CCMM</span>
    <span class="hidden text-sm text-gray-500 dark:text-gray-400 sm:inline">Cortex Command Mod Manager</span>
  </header>

  <Tabs style="underline" contentClass="pb-6">
    <TabItem open title="Browse Mods">
      {#if !has_config}
        <div class="setup">
          <p class="text-lg font-medium text-gray-900 dark:text-white">Finish setting up CCMM</p>
          <p class="text-sm text-gray-500 dark:text-gray-400">Add your mod.io API details and Cortex Command folder.</p>
          <Button class="mt-3" on:click={() => settingsOpen = true}>Open Settings</Button>
        </div>
      {:else}
        <RemoteModBrowser {gamePath}/>
      {/if}

    </TabItem>
    <TabItem title="Installed Mods">
      {#if !has_config}
        <div class="setup">
          <p class="text-lg font-medium text-gray-900 dark:text-white">Finish setting up CCMM</p>
          <p class="text-sm text-gray-500 dark:text-gray-400">Choose your Cortex Command folder.</p>
          <Button class="mt-3" on:click={() => settingsOpen = true}>Open Settings</Button>
        </div>
      {:else}
        <LocalModBrowser {gamePath}/>
      {/if}

    </TabItem>
    <TabItem title="Settings" bind:open={settingsOpen}>
      <Config on:save={checkHasConfig}/>
    </TabItem>
  </Tabs>
</div>
</div>

<footer class="footer border-t border-gray-200 bg-white/95 dark:border-gray-700 dark:bg-gray-900/95">
  {#if launchError}
    <span class="truncate text-sm text-red-500" title={launchError}>{launchError}</span>
  {/if}
  <Button class="ms-auto shrink-0" disabled={!gamePath || launching} on:click={launchGame}
    title={gamePath ? undefined : "Set your Cortex Command folder in Settings"}>
    {#if launching}
      <Spinner size="4" class="me-2" color="white" />
    {:else}
      <svg class="me-2 h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
        <!-- Heroicons (MIT) play, 20px solid -->
        <path d="M6.3 2.84A1.5 1.5 0 0 0 4 4.11v11.78a1.5 1.5 0 0 0 2.3 1.27l9.344-5.891a1.5 1.5 0 0 0 0-2.538L6.3 2.841Z" />
      </svg>
    {/if}
    Launch Game
  </Button>
</footer>
</div>
<ConfirmUninstallModal />
{/if}


<style>
  .shell {
    display: flex;
    flex-direction: column;
    height: 100vh;
  }

  .scroller {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    /* Always keep room for the scrollbar, so switching between short and long tabs can't shift anything. */
    scrollbar-gutter: stable;
  }

  .app {
    padding: 0 1.25rem;
    max-width: 80rem;
    margin: 0 auto;
  }

  .footer {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0.6rem 1.25rem;
    backdrop-filter: blur(6px);
  }

  header {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.9rem 0 0.25rem;
  }

  .setup {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.25rem;
    padding: 4rem 1rem;
    text-align: center;
  }

</style>

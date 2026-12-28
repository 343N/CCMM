<script>
  import { Alert, Button, Search } from 'flowbite-svelte'
  import BrowserCache from './BrowserCache'
  import ModInfoCard from './ModInfoCard.svelte'
  import ModDetailsModal from './ModDetailsModal.svelte'
  import UninstallButton from './UninstallButton.svelte'
  import { cardStats, formatBytes, formatUnixDate, loadInstalled, modsChanged, setModEnabled } from '../lib/DownloadManager.js'
  import { catalog } from '../lib/ModCatalog.js'
  import { checkGameDir } from '../lib/AppStore.js'

  export let gamePath

  // Survives switching tabs, like the Browse Mods search.
  let search = BrowserCache.LocalBrowserFilterCache.search ?? ""
  $: BrowserCache.LocalBrowserFilterCache = { search }
  $: query = search.trim().toLowerCase()
  $: shownMods = mods?.filter(mod => matches(mod, query)) ?? []

  function matches(mod, query) {
    if (!query) return true
    let texts = [mod.name, mod.record?.author, ...(mod.record?.tags || []), ...mod.entries.map(entry => entry.fileName)]
    return texts.some(text => text?.toLowerCase().includes(query))
  }

  let modsDir = ""

  // Current mod.io stats for downloaded mods, falling back to those saved when they were installed.
  $: catalogById = new Map($catalog.map(info => [info.id, info]))

  // The installed copy's info, with the latest screenshots from mod.io where we have them.
  $: selectedInfo = selected && {
    ...selected.record,
    images: catalogById.get(selected.record.id)?.images ?? selected.record.images,
  }
  let statsFor = (mod, catalogById) => mod.record
    ? cardStats(catalogById.get(mod.record.id) || mod.record, mod.size)
    : cardStats({}, mod.size).filter(stat => stat.icon === "size")
  $: checkGameDir(gamePath).then(info => modsDir = info.modsDir)

  let mods = null
  let error = null
  let busy = {}

  // Tracked by key so the dialog survives the files being renamed by enable/disable.
  let selectedKey = null
  $: selected = mods?.find(mod => mod.key === selectedKey && mod.record) || null

  $: enabledCount = mods?.filter(mod => mod.enabled).length ?? 0

  let refresh = async () => {
    try {
      mods = await loadInstalled(gamePath)
    } catch (e) {
      error = `Couldn't read your mods folder: ${e}`
    }
  }
  $: gamePath, $modsChanged, refresh()

  let toggle = async (mod) => {
    error = null
    busy = { ...busy, [mod.key]: true }
    try {
      await setModEnabled(gamePath, mod, !mod.enabled)
    } catch (e) {
      error = `Couldn't ${mod.enabled ? "disable" : "enable"} ${mod.name}: ${e}`
    } finally {
      let { [mod.key]: _, ...rest } = busy
      busy = rest
    }
  }

  let formatDate = (ms) => ms ? new Date(ms).toLocaleDateString(undefined, { dateStyle: "medium" }) : "Unknown"

  let badgeFor = (mod) => mod.enabled ? null : { text: "Disabled", tone: "muted" }

  let detailsFor = (mod) => [
    { label: "Version", value: mod.record.version || "—" },
    { label: "Size", value: formatBytes(mod.size) },
    { label: "Author", value: mod.record.author || "Unknown" },
    { label: "Installed", value: formatDate(mod.record.installedAt) },
    { label: "Updated", value: formatUnixDate(mod.record.dateUpdated) },
    { label: "Files", value: mod.entries.map(entry => entry.fileName).join(", "), wide: true },
  ]

</script>

{#if mods?.length}
  <div class="toolbar bg-white/95 dark:bg-gray-900/95">
    <Search size="md" placeholder="Search installed mods" bind:value={search} />
  </div>
{/if}

<div class="status text-sm text-gray-500 dark:text-gray-400">
  {#if mods === null}
    Reading mods folder…
  {:else if mods.length}
    {shownMods.length === mods.length ? mods.length : `${shownMods.length} of ${mods.length}`} {mods.length === 1 ? "mod" : "mods"} · {enabledCount} enabled
    <span class="truncate" title={modsDir}>· {modsDir}</span>
  {/if}
</div>

{#if error}
  <Alert color="red" dismissable class="mb-4" on:close={() => error = null}>{error}</Alert>
{/if}

{#if mods?.length === 0}
  <div class="empty">
    <img src={"nomods.png"} alt="No mods installed"/>
  </div>
{:else if mods && shownMods.length === 0}
  <p class="py-16 text-center text-lg font-medium text-gray-900 dark:text-white">No mods found</p>
{:else if mods}
  <div class="cardGrid">
    {#each shownMods as mod (mod.key)}
      <ModInfoCard title={mod.name} image={mod.record?.logoFull || mod.record?.thumb || mod.record?.logo}
        subtitle={mod.record?.author ? `by ${mod.record.author}` : mod.entries[0].baseName}
        stats={statsFor(mod, catalogById)}
        badge={badgeFor(mod)} dimmed={!mod.enabled} clickable={!!mod.record} on:open={() => selectedKey = mod.key}>
        <div class="flex gap-1.5">
          <Button size="xs" class="min-w-0 flex-1" color={mod.enabled ? "alternative" : "primary"} disabled={busy[mod.key]}
            on:click={() => toggle(mod)}>{mod.enabled ? "Disable" : "Enable"}</Button>
          <UninstallButton {gamePath} {mod} on:error={(e) => error = e.detail} />
        </div>
      </ModInfoCard>
    {/each}
  </div>
{/if}

<ModDetailsModal open={!!selected} info={selectedInfo} details={selected ? detailsFor(selected) : []}
  on:close={() => selectedKey = null}>
  <svelte:fragment slot="actions">
    {#if selected}
      <Button size="sm" color={selected.enabled ? "alternative" : "primary"} disabled={busy[selected.key]}
        on:click={() => toggle(selected)}>{selected.enabled ? "Disable" : "Enable"}</Button>
      <UninstallButton size="sm" {gamePath} mod={selected} on:error={(e) => error = e.detail} />
    {/if}
  </svelte:fragment>
</ModDetailsModal>


<style>

.toolbar {
  position: sticky;
  top: 0;
  z-index: 20;
  padding: 0.75rem 0 0;
  backdrop-filter: blur(6px);
}

.status {
  display: flex;
  gap: 0.35rem;
  min-height: 1.5rem;
  padding-top: 0.75rem;
  margin-bottom: 0.75rem;
  white-space: nowrap;
}

.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.25rem;
  padding: 2rem 0;
  text-align: center;
}

.empty img {
  height: 14rem;
  margin-bottom: 1rem;
}

.cardGrid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
  gap: 1rem;
}

</style>

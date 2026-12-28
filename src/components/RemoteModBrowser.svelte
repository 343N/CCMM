<script>
  import { onDestroy } from 'svelte'
  import ModInfoCard from './ModInfoCard.svelte'
  import ModDetailsModal from './ModDetailsModal.svelte'
  import UninstallButton from './UninstallButton.svelte'
  import BrowserCache from './BrowserCache';
  import { Alert, Button, Checkbox, Dropdown, Progressbar, Search, Select, Spinner } from "flowbite-svelte"
  import {
    activeDownloads, cardStats, downloadMod, formatBytes, formatCount, formatExact, formatRating, formatUnixDate,
    loadInstalled, modsChanged,
  } from '../lib/DownloadManager.js'
  import { catalog, catalogStatus, retrySync, tagGroups } from '../lib/ModCatalog.js'
  export let gamePath

  // Cards are added in batches as you scroll, so a big catalogue stays smooth.
  const RENDER_STEP = 60

  const ascending = (key, missing) => (a, b) => (a[key] ?? missing) - (b[key] ?? missing)
  const descending = (key) => (a, b) => (b[key] ?? 0) - (a[key] ?? 0)

  // Same orderings as the mod.io website, computed from the saved catalogue.
  const SORT_OPTIONS = [
    { value: "trending", name: "Trending", compare: ascending("popularRank", Infinity) },
    { value: "recent", name: "Recently added", compare: descending("dateLive") },
    { value: "updated", name: "Last updated", compare: descending("dateUpdated") },
    { value: "downloads", name: "Most popular", compare: descending("downloads") },
    { value: "subscribers", name: "Most subscribers", compare: descending("subscribers") },
    { value: "rating", name: "Highest rated", compare: descending("ratingWeighted") },
    { value: "name", name: "Alphabetical", compare: (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) },
  ]

  // Search, sort and filter survive switching tabs.
  let filters = BrowserCache.RemoteBrowserFilterCache
  let search = filters.search ?? ""
  let sort = SORT_OPTIONS.some(option => option.value === filters.sort) ? filters.sort : SORT_OPTIONS[0].value
  // Start on mods for the current game version; clearing the filter sticks for the rest of the session.
  const DEFAULT_TAGS = ["Release 6.0"]
  let selectedTags = filters.tags ?? DEFAULT_TAGS
  $: BrowserCache.RemoteBrowserFilterCache = { search, sort, tags: selectedTags }

  let installed = []
  let downloadError = null

  // A clock for the "Updated 5 min ago" label.
  let now = Date.now()
  const ticker = setInterval(() => now = Date.now(), 30_000)
  onDestroy(() => clearInterval(ticker))

  $: tagCounts = countTags($catalog)
  $: filterGroups = groupTags($tagGroups, tagCounts)
  $: sortOption = SORT_OPTIONS.find(option => option.value === sort)
  $: query = search.trim().toLowerCase()
  $: results = $catalog.filter(info => matches(info, query, selectedTags)).sort(sortOption.compare)

  let visibleCount = RENDER_STEP
  $: { query, sort, selectedTags; visibleCount = RENDER_STEP }
  $: visible = results.slice(0, visibleCount)

  let selectedId = null
  $: selectedInfo = $catalog.find(info => info.id === selectedId) || null
  $: selectedStatus = selectedInfo && statusFor(selectedInfo, installed, $activeDownloads)
  $: selectedLocal = selectedInfo && installedCopy(selectedInfo, installed)

  function countTags(mods) {
    let counts = new Map()
    for (let info of mods) for (let tag of info.tags) counts.set(tag, (counts.get(tag) || 0) + 1)
    return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => a.tag.localeCompare(b.tag))
  }

  // Sorts the tags in use into mod.io's categories; any it doesn't categorise go under "Other".
  function groupTags(groups, counts) {
    let countOf = new Map(counts.map(({ tag, count }) => [tag, count]))
    let categorised = new Set(groups.flatMap(group => group.tags))
    let result = groups
      .map(group => ({ name: group.name, tags: group.tags.filter(tag => countOf.has(tag)).map(tag => ({ tag, count: countOf.get(tag) })) }))
      .filter(group => group.tags.length)
    let other = counts.filter(({ tag }) => !categorised.has(tag))
    if (other.length) result.push({ name: groups.length ? "Other" : null, tags: other })
    return result
  }

  function matches(info, query, tags) {
    if (tags.some(tag => !info.tags.includes(tag))) return false
    if (!query) return true
    return [info.name, info.author, info.summary, ...info.tags].some(text => text?.toLowerCase().includes(query))
  }

  // Renders another batch of cards whenever the sentinel below the grid scrolls into view.
  function revealMore(node) {
    // Watch against the scrolling area the grid is in, so the margin loads cards before they're reached.
    let root = node.parentElement
    while (root && !/(auto|scroll)/.test(getComputedStyle(root).overflowY)) root = root.parentElement
    let observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) visibleCount += RENDER_STEP
    }, { root, rootMargin: "600px" })
    observer.observe(node)
    return { destroy: () => observer.disconnect() }
  }

  let refreshInstalled = async () => {
    try {
      installed = await loadInstalled(gamePath)
    } catch (e) {
      downloadError = `Couldn't read your mods folder: ${e}`
    }
  }
  $: gamePath, $modsChanged, refreshInstalled()

  let download = async (info) => {
    downloadError = null
    try {
      await downloadMod(gamePath, info, installed)
    } catch (e) {
      downloadError = `Couldn't download ${info.name}: ${e}`
    }
  }

  let installedCopy = (info, installed) => installed.find(mod => mod.record?.id === info.id)

  // Button label, badge and enabled state for a mod, given what's on disk and in flight.
  let statusFor = (info, installed, active) => {
    let progress = active[info.id]
    if (progress?.queued) return { label: "Queued…", disabled: true, busy: true }
    if (progress) {
      let pct = progress.total ? Math.floor(progress.received / progress.total * 100) : null
      return { label: pct === null ? "Downloading…" : `Downloading ${pct}%`, disabled: true, busy: true }
    }
    if (!info.downloadUrl) return { label: "Unavailable", disabled: true }
    let local = installed.find(mod => mod.record?.id === info.id)
    if (!local) return { label: "Download", disabled: false }
    if (local.record.modfileId !== info.modfileId)
      return { label: "Update", disabled: false, badge: { text: "Update available", tone: "warning" } }
    return { label: "Installed", disabled: true, badge: { text: "Installed", tone: "success" } }
  }

  let detailsFor = (info, status) => [
    { label: "Version", value: info.version || "—" },
    { label: "Size", value: formatBytes(info.filesize) },
    { label: "Downloads", value: formatExact(info.downloads) },
    { label: "Subscribers", value: formatExact(info.subscribers) },
    { label: "Rating", value: formatRating(info) },
    { label: "Released", value: formatUnixDate(info.dateLive) },
    { label: "Updated", value: formatUnixDate(info.dateUpdated) },
  ]

  let timeAgo = (ms, now) => {
    let minutes = Math.floor((now - ms) / 60000)
    if (minutes < 1) return "just now"
    if (minutes < 60) return `${minutes} min ago`
    let hours = Math.floor(minutes / 60)
    return hours < 24 ? `${hours} h ago` : new Date(ms).toLocaleDateString()
  }

</script>

<div class="toolbar bg-white/95 dark:bg-gray-900/95">
  <div class="search">
    <Search size="md" placeholder="Search mods" bind:value={search} />
  </div>

  <Button color={selectedTags.length ? "primary" : "alternative"} disabled={!tagCounts.length}>
    Filter{selectedTags.length ? ` · ${selectedTags.length}` : ""}
  </Button>
  <Dropdown placement="bottom-end" class="filterMenu">
    <div slot="header" class="flex items-center justify-between px-4 py-2">
      <span class="text-sm font-semibold text-gray-900 dark:text-white">Filter by tag</span>
      <Button size="xs" color="alternative" disabled={!selectedTags.length} on:click={() => selectedTags = []}>Clear</Button>
    </div>
    {#each filterGroups as group (group.name)}
      <div class="px-4 py-3">
        {#if group.name}
          <p class="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">{group.name}</p>
        {/if}
        {#each group.tags as { tag, count } (tag)}
          <Checkbox class="mb-1.5" bind:group={selectedTags} value={tag}>
            <span class="flex-1">{tag}</span>
            <span class="ms-2 text-xs text-gray-500 dark:text-gray-400">{count}</span>
          </Checkbox>
        {/each}
      </div>
    {/each}
  </Dropdown>

  <Select size="md" placeholder="" class="sort" items={SORT_OPTIONS} bind:value={sort} aria-label="Sort mods" />
</div>

{#if $catalogStatus.fullSync}
  <div class="sync rounded-lg border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-800">
    <div class="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 text-sm">
      <span class="font-medium text-gray-900 dark:text-white">
        Loading mods: {$catalogStatus.loaded}{$catalogStatus.total ? ` of ${$catalogStatus.total}` : ""}
      </span>
      <Spinner size="4" />
    </div>
    <Progressbar size="h-1.5" progress={$catalogStatus.total ? Math.round($catalogStatus.loaded / $catalogStatus.total * 100) : 0} />
  </div>
{/if}

{#if $catalogStatus.error}
  <Alert color="red" class="mb-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <span><span class="font-semibold">Couldn't update the mod list.</span> {$catalogStatus.error}</span>
      <Button size="xs" color="red" disabled={$catalogStatus.state === "syncing"} on:click={retrySync}>Try again</Button>
    </div>
  </Alert>
{/if}

<div class="status text-sm text-gray-500 dark:text-gray-400">
  {#if $catalogStatus.state === "loading"}
    <Spinner size="4" /> <span>Loading saved mod list…</span>
  {:else if $catalog.length}
    <span>
      {results.length === $catalog.length ? `${formatCount($catalog.length)} mods` : `${results.length} of ${formatCount($catalog.length)} mods`}
      · {sortOption.name}{selectedTags.length ? ` · tagged ${selectedTags.join(", ")}` : ""}
    </span>
    {#if !$catalogStatus.fullSync && $catalogStatus.lastSynced}
      <span class="ms-auto whitespace-nowrap">
        {#if $catalogStatus.state === "syncing"}Checking for updates…{:else}Updated {timeAgo($catalogStatus.lastSynced, now)}{/if}
      </span>
    {/if}
  {/if}
</div>

{#if downloadError}
  <Alert color="red" dismissable class="mb-4" on:close={() => downloadError = null}>{downloadError}</Alert>
{/if}

{#if $catalogStatus.state !== "loading" && results.length === 0}
  <div class="py-16 text-center">
    {#if !$catalog.length}
      <Spinner />
      <p class="mt-3 text-lg font-medium text-gray-900 dark:text-white">Loading mods…</p>
    {:else}
      <p class="text-lg font-medium text-gray-900 dark:text-white">No mods found</p>
    {/if}
  </div>
{:else}
  <div class="cardGrid">
    {#each visible as info (info.id)}
      {@const status = statusFor(info, installed, $activeDownloads)}
      <ModInfoCard title={info.name} image={info.logoFull || info.thumb} badge={status.badge}
        subtitle={info.author ? `by ${info.author}` : ""}
        stats={cardStats(info, info.filesize)}
        on:open={() => selectedId = info.id}>
        {@const local = installedCopy(info, installed)}
        <div class="flex gap-1.5">
          <Button size="xs" class="min-w-0 flex-1" color={status.disabled ? "alternative" : "primary"} disabled={status.disabled}
            on:click={() => download(info)}>{status.label}</Button>
          {#if local && !status.busy}
            <UninstallButton {gamePath} mod={local} on:error={(e) => downloadError = e.detail} />
          {/if}
        </div>
      </ModInfoCard>
    {/each}
  </div>
  {#if visibleCount < results.length}
    {#key visibleCount}<div use:revealMore class="h-px"></div>{/key}
  {/if}
{/if}

<ModDetailsModal open={!!selectedInfo} info={selectedInfo} details={selectedInfo ? detailsFor(selectedInfo, selectedStatus) : []}
  on:close={() => selectedId = null}>
  <svelte:fragment slot="actions">
    {#if selectedStatus}
      <Button size="sm" color={selectedStatus.disabled ? "alternative" : "primary"} disabled={selectedStatus.disabled}
        on:click={() => download(selectedInfo)}>
        {#if selectedStatus.busy}<Spinner size="4" class="me-2" />{/if}{selectedStatus.label}
      </Button>
      {#if selectedLocal && !selectedStatus.busy}
        <UninstallButton size="sm" {gamePath} mod={selectedLocal} on:error={(e) => downloadError = e.detail} />
      {/if}
    {/if}
  </svelte:fragment>
</ModDetailsModal>

<style>
  .toolbar {
    position: sticky;
    top: 0;
    z-index: 20;
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
    padding: 0.75rem 0;
    backdrop-filter: blur(6px);
  }

  .search {
    flex: 1 1 14rem;
  }

  .toolbar :global(.sort) {
    width: 11rem;
  }

  :global(.filterMenu) {
    width: 16rem;
    max-height: 22rem;
    overflow-y: auto;
  }

  .sync {
    margin-bottom: 0.75rem;
  }

  .status {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 1.5rem;
    margin-bottom: 0.75rem;
  }

  .cardGrid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
    gap: 1rem;
  }
</style>

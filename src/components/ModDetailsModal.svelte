<script>
  import { Badge, Button, Modal, Spinner } from 'flowbite-svelte'
  import { open as openShell } from '@tauri-apps/api/shell'
  import ExternalLinkIcon from './ExternalLinkIcon.svelte'

  export let open = false
  export let info = null    // a summarizeMod() result or a saved download record
  export let details = []   // [{ label, value, wide? }]

  // The logo first, then the mod's gallery screenshots.
  $: gallery = info ? [
    { full: info.logoFull || info.logo, thumb: info.thumb || info.logo },
    ...(info.images || []),
  ].filter(image => image.full) : []

  // Back to the logo when a different mod opens, but not when the same mod's info refreshes.
  let current = 0
  let shownId
  $: if (info?.id !== shownId) {
    shownId = info?.id
    current = 0
    if (info && import.meta.env.DEV) logGallery(info, gallery)
  }

  // Debugging aid for dev builds: the thumbnail and full-size address of every picture.
  function logGallery(info, gallery) {
    console.groupCollapsed(`[CCMM] Pictures for "${info.name}" (mod ${info.id}): ${gallery.length}`)
    console.table(gallery.map((image, i) => ({ picture: i === 0 ? "logo" : `screenshot ${i}`, thumb: image.thumb, full: image.full })))
    console.groupEnd()
  }
  $: shown = gallery[Math.min(current, gallery.length - 1)]

  // Full-size pictures that have finished loading. Until the shown one has, its thumbnail stands in.
  // Kept by address so a refresh of the same mod's info doesn't bring the spinner back.
  let loadedFull = new Set()
  $: fullLoaded = !!shown && loadedFull.has(shown.full)
  let markLoaded = (e) => loadedFull = new Set(loadedFull).add(e.currentTarget.getAttribute("src"))

  // The picture shown full-window over everything, opened by clicking the main picture.
  let expanded = false
  $: if (!open) expanded = false

  let step = (by) => current = (current + by + gallery.length) % gallery.length

  // Captured at the window so Escape closes the expanded picture without also closing the dialog.
  let onKey = (e) => {
    if (!expanded) return
    if (e.key === "Escape") expanded = false
    else if (e.key === "ArrowLeft") step(-1)
    else if (e.key === "ArrowRight") step(1)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

</script>

<svelte:window on:keydown|capture={onKey} />

<Modal bind:open on:close size="md" outsideclose title={info?.name ?? ""}
  class="[overflow-wrap:anywhere]" bodyClass="details-body overflow-x-hidden">
  {#if info}
    {#if shown}
      <!-- A fixed 16:9 frame: every picture fits whole inside it, over a solid fill, so switching never resizes it. -->
      <button type="button" class="relative block aspect-video w-full cursor-zoom-in overflow-hidden rounded-lg bg-gray-100 dark:bg-gray-900"
        aria-label="Expand picture" on:click={() => expanded = true}>
        {#if !fullLoaded}
          <span class="loading"><Spinner size="8" /></span>
        {/if}
        <img src={shown.full} alt="" class:hidden={!fullLoaded} on:load={markLoaded} on:error={markLoaded}
          class="absolute inset-0 h-full w-full object-contain"/>
      </button>
    {/if}
    {#if gallery.length > 1}
      <div class="grid grid-cols-4 gap-2 sm:grid-cols-6" role="group" aria-label="Pictures">
        {#each gallery as image, i}
          <button type="button" class="thumb aspect-video overflow-hidden rounded-md bg-gray-100 dark:bg-gray-900"
            class:selected={i === current} aria-label={`Show picture ${i + 1} of ${gallery.length}`}
            aria-pressed={i === current} on:click={() => current = i}>
            <img src={image.thumb} alt="" loading="lazy" class="h-full w-full object-contain"/>
          </button>
        {/each}
      </div>
    {/if}

    <div class="space-y-3">
      {#if info.author}
        <p class="text-sm text-gray-500 dark:text-gray-400">by <span class="font-medium text-gray-900 dark:text-white">{info.author}</span></p>
      {/if}
      {#if info.summary}
        <p class="text-base leading-relaxed text-gray-700 dark:text-gray-200">{info.summary}</p>
      {/if}
      {#if info.tags?.length}
        <div class="flex flex-wrap gap-1.5">
          {#each info.tags as tag}<Badge color="dark">{tag}</Badge>{/each}
        </div>
      {/if}
    </div>

    <dl class="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {#each details as { label, value, wide }}
        <div class="min-w-0 rounded-lg bg-gray-50 px-3 py-2 dark:bg-gray-700/50" class:col-span-full={wide}>
          <dt class="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">{label}</dt>
          <dd class="mt-0.5 text-sm font-medium text-gray-900 dark:text-white">{value}</dd>
        </div>
      {/each}
    </dl>

    {#if info.description && info.description.trim() !== info.summary?.trim()}
      <div>
        <h4 class="mb-1.5 text-sm font-semibold text-gray-900 dark:text-white">Description</h4>
        <p class="description text-sm leading-relaxed text-gray-600 dark:text-gray-300">{info.description.trim()}</p>
      </div>
    {/if}
  {/if}

  <svelte:fragment slot="footer">
    <div class="flex w-full flex-wrap items-center gap-2">
      <slot name="actions" />
      {#if info?.profileUrl}
        <Button size="sm" color="alternative" class="ms-auto" on:click={() => openShell(info.profileUrl)}>View on mod.io <ExternalLinkIcon size="ms-1.5 h-4 w-4" /></Button>
      {/if}
    </div>
  </svelte:fragment>
</Modal>

{#if expanded && shown}
  <!-- Click anywhere to close; the arrow buttons step through the gallery instead. -->
  <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
  <div class="lightbox" on:click={() => expanded = false}>
    {#if !fullLoaded}
      <span class="loading"><Spinner size="10" /></span>
    {/if}
    <img src={shown.full} alt="" class:hidden={!fullLoaded} on:load={markLoaded} on:error={markLoaded}
      class="max-h-[92vh] max-w-[94vw] object-contain"/>
    {#if gallery.length > 1}
      <button type="button" class="nav left-4" aria-label="Previous picture" on:click|stopPropagation={() => step(-1)}>‹</button>
      <button type="button" class="nav right-4" aria-label="Next picture" on:click|stopPropagation={() => step(1)}>›</button>
      <span class="counter">{current + 1} / {gallery.length}</span>
    {/if}
  </div>
{/if}

<style>
  /* A slim rounded scrollbar in the theme's greys, instead of the system's. */
  :global(.details-body::-webkit-scrollbar) {
    width: 12px;
  }

  :global(.details-body::-webkit-scrollbar-track) {
    background: transparent;
  }

  :global(.details-body::-webkit-scrollbar-thumb) {
    border: 3px solid transparent;
    border-radius: 9999px;
    background-clip: content-box;
    background-color: rgb(209 213 219); /* gray-300 */
  }

  :global(.details-body::-webkit-scrollbar-thumb:hover) {
    background-color: rgb(156 163 175); /* gray-400 */
  }

  @media (prefers-color-scheme: dark) {
    :global(.details-body::-webkit-scrollbar-thumb) {
      background-color: rgb(75 85 99); /* gray-600 */
    }

    :global(.details-body::-webkit-scrollbar-thumb:hover) {
      background-color: rgb(107 114 128); /* gray-500 */
    }
  }

  .description {
    white-space: pre-line;
  }

  /* Spinner centred in the picture frame while the full-size picture loads. */
  .loading {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }

  .lightbox {
    position: fixed;
    inset: 0;
    /* Above the dialog, which flowbite puts at z-index 50. */
    z-index: 60;
    display: flex;
    align-items: center;
    justify-content: center;
    background-color: rgb(0 0 0 / 0.9);
    cursor: zoom-out;
  }

  .nav {
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    width: 3rem;
    height: 3rem;
    border-radius: 9999px;
    font-size: 2rem;
    line-height: 1;
    color: white;
    background-color: rgb(255 255 255 / 0.12);
    cursor: pointer;
    transition: background-color 0.15s;
  }

  .nav:hover {
    background-color: rgb(255 255 255 / 0.25);
  }

  .counter {
    position: absolute;
    bottom: 1rem;
    left: 50%;
    transform: translateX(-50%);
    font-size: 0.875rem;
    color: rgb(255 255 255 / 0.8);
  }

  .thumb {
    opacity: 0.6;
    outline: 2px solid transparent;
    outline-offset: -2px;
    transition: opacity 0.15s, outline-color 0.15s;
  }

  .thumb:hover,
  .thumb:focus-visible {
    opacity: 1;
  }

  .thumb.selected {
    opacity: 1;
    outline-color: rgb(254 121 93);
  }
</style>

<script>
  import { createEventDispatcher } from "svelte";

  export let title = "";
  export let image = null;
  export let subtitle = "";
  export let stats = []; // [{ icon: "downloads" | "size" | "subscribers", value, label }]
  export let badge = null; // { text, tone: "success" | "warning" | "muted" }
  export let dimmed = false;
  export let clickable = true;

  const BADGE_TONES = {
    success: "bg-green-600 text-white",
    warning: "bg-amber-400 text-gray-900",
    muted: "bg-gray-900/80 text-gray-200",
  }

  // Heroicons (MIT), 20px solid set.
  const ICON_PATHS = {
    downloads: [
      "M10.75 2.75a.75.75 0 0 0-1.5 0v8.614L6.295 8.235a.75.75 0 1 0-1.09 1.03l4.25 4.5a.75.75 0 0 0 1.09 0l4.25-4.5a.75.75 0 0 0-1.09-1.03l-2.955 3.129V2.75Z",
      "M3.5 12.75a.75.75 0 0 0-1.5 0v2.5A2.75 2.75 0 0 0 4.75 18h10.5A2.75 2.75 0 0 0 18 15.25v-2.5a.75.75 0 0 0-1.5 0v2.5c0 .69-.56 1.25-1.25 1.25H4.75c-.69 0-1.25-.56-1.25-1.25v-2.5Z",
    ],
    size: [
      "M2 3a1 1 0 0 0-1 1v1a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V4a1 1 0 0 0-1-1H2Z",
      "M2 7.5h16l-.811 7.71a2 2 0 0 1-1.99 1.79H4.802a2 2 0 0 1-1.99-1.79L2 7.5ZM7 11a1 1 0 0 1 1-1h4a1 1 0 1 1 0 2H8a1 1 0 0 1-1-1Z",
    ],
    subscribers: [
      "M10.868 2.884c-.321-.772-1.415-.772-1.736 0l-1.83 4.401-4.753.381c-.833.067-1.171 1.107-.536 1.651l3.62 3.102-1.106 4.637c-.194.813.691 1.456 1.405 1.02L10 15.591l4.069 2.485c.713.436 1.598-.207 1.404-1.02l-1.106-4.637 3.62-3.102c.635-.544.297-1.584-.536-1.65l-4.752-.382-1.831-4.401Z",
    ],
  }

  const dispatch = createEventDispatcher()

  let open = () => { if (clickable) dispatch("open") }
  let onKey = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open() } }

</script>

<article class="card group flex flex-col overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800"
  class:clickable>
  <!-- role is "button" whenever the tile is clickable, which the a11y checker can't see -->
  <!-- svelte-ignore a11y-no-static-element-interactions a11y-no-noninteractive-tabindex -->
  <div class="tile rounded-t-xl" class:dimmed role={clickable ? "button" : undefined}
    tabindex={clickable ? 0 : undefined}
    on:click={open} on:keydown={onKey}>
    <!-- The logo fills the square: a square one exactly, others trimmed only as much as needed to fill it. -->
    <div class="relative aspect-square overflow-hidden bg-gray-100 dark:bg-gray-900">
      {#if image}
        <img src={image} alt="" loading="lazy" class="h-full w-full object-cover transition-[filter] duration-300 group-hover:brightness-110"/>
      {:else}
        <div class="flex h-full w-full items-center justify-center text-5xl font-extralight text-gray-400 dark:text-gray-500">
          {title.charAt(0).toUpperCase()}
        </div>
      {/if}
      {#if badge}
        <span class="absolute left-2 top-2 rounded-md px-2 py-0.5 text-xs font-semibold shadow {BADGE_TONES[badge.tone]}">{badge.text}</span>
      {/if}
    </div>
    <div class="px-3 pt-3">
      <h3 class="line-clamp-2 text-sm font-semibold leading-snug text-gray-900 dark:text-white">{title}</h3>
      {#if subtitle}
        <p class="mt-0.5 truncate text-xs text-gray-500 dark:text-gray-400">{subtitle}</p>
      {/if}
      {#if stats.length}
        <ul class="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-0.5 text-xs text-gray-500 dark:text-gray-400">
          {#each stats as { icon, value, label }}
            <li class="flex items-center gap-1" title={label}>
              <svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                {#each ICON_PATHS[icon] as d}<path fill-rule="evenodd" clip-rule="evenodd" {d} />{/each}
              </svg>
              <span>{value}</span><span class="sr-only"> {label}</span>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </div>
  <div class="mt-auto p-3">
    <slot />
  </div>
</article>

<style>
  .card {
    transition: border-color 0.2s, box-shadow 0.2s, transform 0.2s;
  }

  .card.clickable:hover {
    border-color: rgb(254 121 93 / 0.6);
    box-shadow: 0 8px 24px -12px rgb(0 0 0 / 0.6);
    transform: translateY(-2px);
  }

  .clickable .tile {
    cursor: pointer;
  }

  .tile:focus-visible {
    outline: 2px solid rgb(254 121 93);
    outline-offset: -2px;
  }

  .tile.dimmed {
    filter: grayscale(1);
    opacity: 0.55;
  }
</style>

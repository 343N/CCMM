import { writable } from "svelte/store";
import { Store } from "tauri-plugin-store-api";
import { deferApiRequests, scheduleApiRequest } from "./ApiQueue";
import { summarizeMod } from "./DownloadManager";

const CC_GAME_ID = 508;
const PAGE_SIZE = 100;
// Stats (downloads, ratings, trending) only refresh with a full pass, so redo one daily.
const FULL_SYNC_MAX_AGE_MS = 24 * 60 * 60 * 1000;
// In between, pick up new and updated mods this often.
const REFRESH_EVERY_MS = 30 * 60 * 1000;
// Re-check a little before the last sync in case our clock and mod.io's disagree.
const UPDATE_OVERLAP_S = 60 * 60;

const catalogFile = new Store("mmcatalog.dat");

// Bump when summarizeMod() starts keeping something new, so the saved catalogue is fully re-fetched.
// 2: gallery screenshots.
const CATALOG_VERSION = 2;

/** Every Cortex Command mod fetched so far, as summarizeMod() results. */
export const catalog = writable([]);

/** mod.io's tag categories for Cortex Command, as [{ name, tags }]; empty until first fetched. */
export const tagGroups = writable([]);

/**
 * state: "loading" (reading the saved catalogue), "syncing" or "idle"; fullSync: a full pass is
 * under way, with `loaded` of roughly `total` mods fetched; lastSynced: ms timestamp.
 */
export const catalogStatus = writable({ state: "loading", fullSync: false, loaded: 0, total: null, error: null, lastSynced: null });

let credentials = null;
let started = false;
let running = false;
let saved = { mods: {}, lastFullSync: 0, lastSync: 0, fullSync: null };

class RateLimited extends Error {}

function publish(changes = {}) {
  const mods = Object.values(saved.mods);
  catalog.set(mods);
  tagGroups.set(saved.tagGroups || []);
  catalogStatus.update((status) => ({
    ...status,
    fullSync: !!saved.fullSync,
    loaded: saved.fullSync ? saved.fullSync.seen.length : mods.length,
    total: saved.fullSync?.total ?? mods.length,
    lastSynced: saved.lastSync ? saved.lastSync * 1000 : null,
    ...changes,
  }));
}

async function persist() {
  await catalogFile.set("catalog", saved);
  await catalogFile.save();
}

/** Makes one rate-limited mod.io request for the game's `path`, retrying after a 429. */
async function fetchApi(path, query = {}) {
  for (;;) {
    try {
      return await scheduleApiRequest(async () => {
        const params = new URLSearchParams({ api_key: credentials.apiKey, ...query });
        const res = await fetch(`https://u-${credentials.apiUserId}.modapi.io/v1/games/${CC_GAME_ID}${path}?${params}`);
        if (res.status === 429) {
          const retryAfter = Number(res.headers.get("retry-after")) || 60;
          deferApiRequests(retryAfter * 1000);
          throw new RateLimited();
        }
        if (!res.ok) throw new Error(`mod.io answered ${res.status} ${res.statusText}. ${await res.text()}`);
        return res.json();
      });
    } catch (e) {
      if (!(e instanceof RateLimited)) throw e;
    }
  }
}

/** Fetches one page of mods, sorted by id so pages stay stable while we walk them. */
const fetchPage = (filters) => fetchApi("/mods", { _sort: "id", _limit: PAGE_SIZE, ...filters });

/** Fetches the tag categories shown in the filter. A failure here shouldn't stop the mod list syncing. */
async function refreshTagGroups() {
  try {
    const json = await fetchApi("/tags");
    saved.tagGroups = json.data
      .filter((group) => !group.hidden && group.tags?.length)
      .map((group) => ({ name: group.name, tags: group.tags }));
    await persist();
    publish();
  } catch (e) {
    console.warn("Couldn't fetch mod.io tag categories", e);
  }
}

/** Walks every page matching `filters`, handing each page's mods to `onPage`. */
async function walkPages(filters, startId, onPage) {
  let nextId = startId;
  for (;;) {
    const page = await fetchPage({ ...filters, "id-min": nextId });
    // result_total counts everything from nextId on, this page included.
    await onPage(page.data, page.result_total);
    if (!page.data.length || page.result_total <= page.data.length) return;
    nextId = page.data[page.data.length - 1].id + 1;
  }
}

async function fullSync() {
  if (!saved.fullSync || Date.now() - saved.fullSync.startedAt > FULL_SYNC_MAX_AGE_MS) {
    saved.fullSync = { startedAt: Date.now(), nextId: 0, seen: [], total: null };
  }
  const pass = saved.fullSync;
  await walkPages({}, pass.nextId, async (mods, remaining) => {
    for (const mod of mods) {
      saved.mods[mod.id] = summarizeMod(mod);
      pass.seen.push(mod.id);
    }
    pass.total = pass.seen.length + remaining - mods.length;
    if (mods.length) pass.nextId = mods[mods.length - 1].id + 1;
    await persist();
    publish();
  });

  // Anything not seen in a complete pass has been removed from mod.io.
  const seen = new Set(pass.seen);
  for (const id of Object.keys(saved.mods)) if (!seen.has(Number(id))) delete saved.mods[id];
  saved.version = CATALOG_VERSION;
  saved.lastFullSync = pass.startedAt;
  saved.lastSync = Math.floor(pass.startedAt / 1000);
  saved.fullSync = null;
  await persist();
}

async function updateSync() {
  const startedAt = Date.now();
  await walkPages({ "date_updated-min": saved.lastSync - UPDATE_OVERLAP_S }, 0, async (mods) => {
    for (const mod of mods) saved.mods[mod.id] = summarizeMod(mod);
    publish();
  });
  saved.lastSync = Math.floor(startedAt / 1000);
  await persist();
}

async function sync() {
  if (running || !credentials) return;
  running = true;
  publish({ state: "syncing", error: null });
  try {
    const needsFullSync = saved.fullSync || !Object.keys(saved.mods).length || saved.version !== CATALOG_VERSION
      || Date.now() - saved.lastFullSync > FULL_SYNC_MAX_AGE_MS;
    // Categories change rarely, so fetch them with each daily full pass, or if we've never had them.
    if (needsFullSync || !saved.tagGroups) await refreshTagGroups();
    await (needsFullSync ? fullSync() : updateSync());
    publish({ state: "idle" });
  } catch (e) {
    publish({ state: "idle", error: String(e.message || e) });
  } finally {
    running = false;
  }
}

/** Loads the saved catalogue, then keeps it in sync with mod.io in the background. */
export async function startCatalogSync(apiKey, apiUserId) {
  const changed = credentials && (credentials.apiKey !== apiKey || credentials.apiUserId !== apiUserId);
  credentials = { apiKey, apiUserId };
  if (started) {
    // New API details: try again straight away rather than waiting for the next refresh.
    if (changed) sync();
    return;
  }
  started = true;
  try {
    saved = { ...saved, ...((await catalogFile.get("catalog")) || {}) };
  } catch (e) {
    console.warn("Couldn't read the saved mod catalogue", e);
  }
  publish({ state: "idle" });
  sync();
  setInterval(sync, REFRESH_EVERY_MS);
}

/** Tries again after a failed sync. */
export const retrySync = () => sync();

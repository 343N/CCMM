import { invoke } from "@tauri-apps/api/tauri";
import { listen } from "@tauri-apps/api/event";
import { writable } from "svelte/store";
import { downloads } from "./DownloadStore";
import { scheduleApiRequest } from "./ApiQueue";

const RECORD_PREFIX = "mod-";

// modId -> { queued } while waiting for an API slot, then { received, total } while downloading
export const activeDownloads = writable({});

// Bumped whenever the mods folder changes, so any open view can reload its list.
export const modsChanged = writable(0);

listen("download-progress", ({ payload }) => {
  activeDownloads.update((active) =>
    active[payload.modId] ? { ...active, [payload.modId]: payload } : active
  );
});

/** The subset of a mod.io mod object that CCMM keeps: enough to show, sort, filter and download it. */
export const summarizeMod = (modInfo) => ({
  id: modInfo.id,
  name: modInfo.name,
  summary: modInfo.summary,
  description: modInfo.description_plaintext,
  author: modInfo.submitted_by?.username,
  profileUrl: modInfo.profile_url,
  logo: modInfo.logo?.thumb_640x360 || modInfo.logo?.original,
  logoFull: modInfo.logo?.original,
  // The mod's gallery screenshots.
  images: (modInfo.media?.images || []).map((image) => ({
    full: image.original,
    thumb: image.thumb_320x180 || image.original,
  })),
  thumb: modInfo.logo?.thumb_320x180 || modInfo.logo?.original,
  tags: (modInfo.tags || []).map((tag) => tag.name),
  version: modInfo.modfile?.version,
  modfileId: modInfo.modfile?.id,
  modfileName: modInfo.modfile?.filename,
  downloadUrl: modInfo.modfile?.download?.binary_url,
  filesize: modInfo.modfile?.filesize,
  dateLive: modInfo.date_live,
  dateUpdated: modInfo.date_updated,
  downloads: modInfo.stats?.downloads_total,
  subscribers: modInfo.stats?.subscribers_total,
  popularRank: modInfo.stats?.popularity_rank_position,
  ratingWeighted: modInfo.stats?.ratings_weighted_aggregate,
  ratingPercent: modInfo.stats?.ratings_total ? modInfo.stats.ratings_percentage_positive : null,
});

// mod.io filenames are usually "Something.rte.zip".
const archiveNameFor = (info) => {
  const stem = (info.modfileName || "").replace(/\.zip$/i, "").replace(/[\\/:*?"<>|]/g, "_");
  return `${stem || `mod-${info.id}`}.zip`;
};

const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

// Records saved by earlier CCMM builds only had the archive's name minus ".zip".
const normalizeRecord = (record) => ({
  ...record,
  archiveName: record.archiveName ?? `${record.baseName}.zip`,
  rteNames: record.rteNames ?? (/\.rte$/i.test(record.baseName || "") ? [record.baseName] : []),
});

// A downloaded mod lives on disk as its archive until the game unpacks it, then as its .rte folders.
const ownsEntry = (record, entry) =>
  entry.kind === "archive"
    ? sameName(entry.baseName, record.archiveName)
    : record.rteNames.some((rte) => sameName(rte, entry.baseName));

const displayName = (entry) => entry.baseName.replace(/(\.rte)?(\.zip)?$/i, "");

const groupEntries = (entries, record) => ({
  key: record ? RECORD_PREFIX + record.id : entries[0].fileName,
  name: record?.name || displayName(entries[0]),
  record,
  entries,
  enabled: entries.every((entry) => entry.enabled),
  // An enabled archive is unpacked into the mods folder the next time the game starts.
  awaitingExtraction: entries.some((entry) => entry.kind === "archive" && entry.enabled),
  size: entries.reduce((total, entry) => total + entry.size, 0),
});

/**
 * Lists the installed mods. Each one groups the folders and archives on disk that belong to it,
 * and carries the mod.io `record` saved when CCMM downloaded it, or null if it was added by hand.
 */
export async function loadInstalled(gameDir) {
  const [entries, stored] = await Promise.all([invoke("list_mods", { gameDir }), downloads.entries()]);
  const records = stored.filter(([key]) => key.startsWith(RECORD_PREFIX)).map(([, record]) => normalizeRecord(record));

  const claimed = new Set();
  const mods = [];
  for (const record of records) {
    const owned = entries.filter((entry) => !claimed.has(entry.fileName) && ownsEntry(record, entry));
    if (!owned.length) continue;
    owned.forEach((entry) => claimed.add(entry.fileName));
    mods.push(groupEntries(owned, record));
  }
  for (const entry of entries) {
    if (!claimed.has(entry.fileName)) mods.push(groupEntries([entry], null));
  }
  return mods.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/**
 * Downloads a mod into the mods folder (in the next free API slot) for the game to unpack,
 * replacing whatever copy is already installed.
 */
export async function downloadMod(gameDir, info, installed) {
  if (!info.downloadUrl) throw new Error(`${info.name} has no downloadable file`);

  const archiveName = archiveNameFor(info);
  const previous = installed.find((mod) => mod.record?.id === info.id);
  // Also clear an archive with the same name that was added by hand.
  const clashing = installed.filter((mod) => mod.entries.some((entry) => entry.kind === "archive" && sameName(entry.baseName, archiveName)));
  const replaces = [...new Set([previous, ...clashing].filter(Boolean).flatMap((mod) => mod.entries.map((entry) => entry.fileName)))];
  // Updating a disabled mod keeps it disabled.
  const fileName = previous && !previous.enabled ? `${archiveName}.disabled` : archiveName;

  activeDownloads.update((active) => ({ ...active, [info.id]: { modId: info.id, queued: true } }));
  try {
    const result = await scheduleApiRequest(() => {
      activeDownloads.update((active) => ({ ...active, [info.id]: { modId: info.id, received: 0, total: info.filesize } }));
      return invoke("download_mod", { modId: info.id, url: info.downloadUrl, gameDir, fileName, replaces });
    }, { priority: true });
    await downloads.set(RECORD_PREFIX + info.id, {
      ...info,
      archiveName,
      rteNames: result.rteNames,
      installedAt: Date.now(),
    });
    await downloads.save();
  } finally {
    activeDownloads.update(({ [info.id]: _, ...rest }) => rest);
    modsChanged.update((n) => n + 1);
  }
}

/** Uninstalls a mod: deletes all its folders and archives, and forgets its mod.io record. */
export async function uninstallMod(gameDir, mod) {
  try {
    await invoke("delete_mod", { gameDir, fileNames: mod.entries.map((entry) => entry.fileName) });
    if (mod.record) {
      await downloads.delete(RECORD_PREFIX + mod.record.id);
      await downloads.save();
    }
  } finally {
    modsChanged.update((n) => n + 1);
  }
}

/** Enables or disables every folder and archive belonging to a mod. */
export async function setModEnabled(gameDir, mod, enabled) {
  try {
    for (const entry of mod.entries) {
      if (entry.enabled !== enabled) await invoke("set_mod_enabled", { gameDir, fileName: entry.fileName, enabled });
    }
  } finally {
    modsChanged.update((n) => n + 1);
  }
}

// Rounds down to one decimal place, so a figure never reads higher than it is.
const floorTenth = (n) => Math.floor(n * 10) / 10;

export function formatBytes(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${i ? floorTenth(bytes / 1024 ** i) : bytes} ${units[i]}`;
}

const COUNT_UNITS = [[1e9, "B"], [1e6, "M"], [1e3, "k"]];

/** Shortens a count, rounding down: 2,469 becomes "2.4k". */
export function formatCount(n) {
  if (n == null) return "–";
  for (const [size, suffix] of COUNT_UNITS) {
    // Integer maths first, so 2,900 gives 2.9k rather than a floating-point 2.8k.
    if (n >= size) return `${Math.floor((n * 10) / size) / 10}${suffix}`;
  }
  return String(n);
}

/** A whole-number size, rounded up so a mod never looks smaller than it is: 12.1 MB becomes "13 MB". */
export function formatBytesRoundedUp(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  let value = Math.ceil(bytes / 1024 ** i);
  // 1023.5 KB rounds up to 1024 KB, which reads better as 1 MB.
  if (value === 1024 && i < units.length - 1) {
    i += 1;
    value = 1;
  }
  return `${value} ${units[i]}`;
}

/** The downloads, size and subscribers line under a mod card's author. */
export const cardStats = (info, size) => [
  { icon: "downloads", value: formatCount(info.downloads), label: "downloads" },
  { icon: "size", value: formatBytesRoundedUp(size), label: "size" },
  { icon: "subscribers", value: formatCount(info.subscribers), label: "subscribers" },
];

/** The full figure with thousands separators, for the details dialog. */
export const formatExact = (n) => (n == null ? "–" : n.toLocaleString());

/** Formats a unix timestamp in seconds, as mod.io returns them. */
export const formatUnixDate = (seconds) =>
  seconds ? new Date(seconds * 1000).toLocaleDateString(undefined, { dateStyle: "medium" }) : "Unknown";

export const formatRating = (info) =>
  info.ratingPercent == null ? "No ratings" : `${info.ratingPercent}% positive`;

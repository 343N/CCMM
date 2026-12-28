import { writable } from "svelte/store";

// To respect mod.io's API guidelines (60 requests a minute), CCMM sends at most one request per interval.
// Every mod.io API call (catalogue pages and mod downloads) must go through scheduleApiRequest.
// Image URLs (logos, thumbnails, screenshots) aren't API calls, so they load directly without limits.
export const API_INTERVAL_MS = 1000;

// Persisted so restarting the app can't squeeze in an extra request.
const LAST_REQUEST_KEY = "ccmm.lastApiRequestAt";

const queue = [];
let timer = null;
let lastRequestAt = readLastRequest();

/** readyAt: when the next request may go out; pending: requests waiting for a slot. */
export const apiQueue = writable({ readyAt: lastRequestAt + API_INTERVAL_MS, pending: 0 });

function readLastRequest() {
  try {
    const stored = Number(localStorage.getItem(LAST_REQUEST_KEY)) || 0;
    // Ignore timestamps from the future, e.g. after the system clock was changed.
    return stored > Date.now() ? 0 : stored;
  } catch {
    return 0;
  }
}

function setLastRequest(time) {
  lastRequestAt = time;
  try {
    localStorage.setItem(LAST_REQUEST_KEY, String(time));
  } catch {}
}

function publish() {
  apiQueue.set({ readyAt: lastRequestAt + API_INTERVAL_MS, pending: queue.length });
}

function pump() {
  if (!timer && queue.length) {
    const wait = Math.max(0, lastRequestAt + API_INTERVAL_MS - Date.now());
    timer = setTimeout(() => {
      timer = null;
      const task = queue.shift();
      setLastRequest(Date.now());
      Promise.resolve().then(task.run).then(task.resolve, task.reject);
      pump();
    }, wait);
  }
  publish();
}

/**
 * Runs `run` (which makes exactly one mod.io request) in the next free slot.
 * Priority tasks, i.e. ones the user asked for, go ahead of background ones.
 */
export function scheduleApiRequest(run, { priority = false } = {}) {
  return new Promise((resolve, reject) => {
    const task = { run, resolve, reject, priority };
    const firstBackground = queue.findIndex((queued) => !queued.priority);
    if (priority && firstBackground !== -1) queue.splice(firstBackground, 0, task);
    else queue.push(task);
    pump();
  });
}

/** Holds off all requests for `ms`, e.g. when mod.io answers 429 Too Many Requests. */
export function deferApiRequests(ms) {
  setLastRequest(Math.max(lastRequestAt, Date.now() + ms - API_INTERVAL_MS));
  clearTimeout(timer);
  timer = null;
  pump();
}

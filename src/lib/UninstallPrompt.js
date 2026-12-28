import { writable } from "svelte/store";
import { getConfirmUninstall } from "./AppStore";

/** The uninstall waiting on the confirmation dialog, as { mod, answer }, or null. */
export const pendingUninstall = writable(null);

/**
 * Asks whether to uninstall `mod`, unless confirmation is turned off in Settings.
 * Resolves true to go ahead. Shown by ConfirmUninstallModal, mounted once for the whole app.
 */
export async function confirmUninstall(mod) {
  if (!(await getConfirmUninstall())) return true;
  return new Promise((resolve) => {
    pendingUninstall.set({
      mod,
      answer: (confirmed) => {
        pendingUninstall.set(null);
        resolve(confirmed);
      },
    });
  });
}

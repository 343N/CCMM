<script>
  import { Button, Checkbox, Modal } from 'flowbite-svelte'
  import { pendingUninstall } from '../lib/UninstallPrompt.js'
  import { setConfirmUninstall } from '../lib/AppStore.js'

  let dontAsk = false
  $: if ($pendingUninstall) dontAsk = false

  let answer = async (confirmed) => {
    let pending = $pendingUninstall
    if (!pending) return
    if (confirmed && dontAsk) await setConfirmUninstall(false)
    pending.answer(confirmed)
  }

</script>

<!-- Layered above the mod details dialog, which this can open from. -->
<Modal open={!!$pendingUninstall} size="xs" outsideclose title="Uninstall mod"
  classBackdrop="z-[60]" classDialog="z-[70]" on:close={() => answer(false)}>
  {#if $pendingUninstall}
    <p class="text-sm text-gray-700 dark:text-gray-300">
      Uninstall <span class="font-semibold text-gray-900 dark:text-white">{$pendingUninstall.mod.name}</span>?
    </p>
    <Checkbox bind:checked={dontAsk}>Don't ask next time</Checkbox>
  {/if}
  <svelte:fragment slot="footer">
    <div class="flex w-full justify-end gap-2">
      <Button size="sm" color="alternative" on:click={() => answer(false)}>Cancel</Button>
      <Button size="sm" color="red" on:click={() => answer(true)}>Uninstall</Button>
    </div>
  </svelte:fragment>
</Modal>

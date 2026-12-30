<script lang="ts">
  import type { FailureReason } from './api';

  export let message: string;
  /** Why AntTP gave no response, if that is what failed. */
  export let reason: FailureReason | undefined = undefined;
  export let onRetry: () => void;
</script>

<div class="p-3 rounded text-sm bg-red-50 text-red-700 border border-red-200 space-y-2" role="alert">
  <p>{message}</p>
  {#if reason === 'undecided' || reason === 'network'}
    <button class="border border-red-300 bg-white px-3 py-1 rounded" type="button" on:click={onRetry}>Try again</button>
  {/if}
</div>

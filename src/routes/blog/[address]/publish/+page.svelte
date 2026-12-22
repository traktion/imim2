<script lang="ts">
  import { publishBlog } from '$lib/blog';
  export let data: { address: string };
  const address = data?.address ?? '';
  $: pageTitle = `${address} - Publish - IMIM 2.0`;

  let statusMsg = '';
  let isLoading = false;

  async function publish() {
    isLoading = true;
    statusMsg = 'Starting publication to network...';

    try {
      await publishBlog(address, (status) => (statusMsg = status));
      statusMsg = 'Publishing successful! Your blog will soon be on the Autonomi network.';
    } catch (err: any) {
      statusMsg = `Error: ${err.message || String(err)}`;
    } finally {
      isLoading = false;
    }
  }
</script>

<svelte:head>
  <title>{pageTitle}</title>
</svelte:head>

<div class="space-y-4">
  <h1 class="text-2xl font-semibold">Publish</h1>
  <p class="text-sky-700">Once you have finished writing your article, you can publish it to the network from this page.</p>
  
  <div class="bg-sky-50 p-4 rounded border border-sky-200">
    <h2 class="font-medium text-sky-900 mb-2">Publish to Autonomi</h2>
    <p class="text-sm text-sky-800 mb-4">
      This will persist your current blog state (PNR and Archive) to the Autonomi network, making it accessible to everyone.
    </p>
    <button 
      class="bg-sky-600 hover:bg-sky-700 text-white px-6 py-2 rounded font-medium disabled:opacity-50"
      on:click={publish}
      disabled={isLoading}
    >
      {isLoading ? 'Publishing...' : 'Publish to Autonomi'}
    </button>
  </div>

  {#if statusMsg}
    <div class="p-3 rounded text-sm {statusMsg.startsWith('Error') ? 'bg-red-50 text-red-700 border border-red-200' : 'bg-green-50 text-green-700 border border-green-200'}">
      {statusMsg}
    </div>
  {/if}
</div>

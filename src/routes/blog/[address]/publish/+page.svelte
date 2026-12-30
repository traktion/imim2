<script lang="ts">
  import { ApiError } from '$lib/api';
  import { publishBlog } from '$lib/blog';
  import WriteError from '$lib/WriteError.svelte';
  export let data: { address: string };
  const address = data?.address ?? '';
  $: pageTitle = `${address} - Publish - IMIM 2.0`;

  let status: { type: 'progress' | 'published' | 'unknown'; message: string } | undefined;
  let error: { message: string; reason?: ApiError['reason'] } | undefined;
  let isLoading = false;

  async function publish() {
    if (isLoading) return;
    isLoading = true;
    error = undefined;
    status = { type: 'progress', message: 'Starting...' };

    try {
      const outcome = await publishBlog(address, (message) => (status = { type: 'progress', message }));
      status = outcome.state === 'published'
        ? { type: 'published', message: 'Your blog is published on the Autonomi network.' }
        : { type: 'unknown', message: outcome.message };
    } catch (err: any) {
      status = undefined;
      error = { message: err?.message || String(err), reason: err instanceof ApiError ? err.reason : undefined };
    } finally {
      isLoading = false;
    }
  }

  const COLOURS = {
    progress: 'bg-sky-50 text-sky-800 border-sky-200',
    published: 'bg-green-50 text-green-700 border-green-200',
    unknown: 'bg-amber-50 text-amber-900 border-amber-300'
  };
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

  {#if error}
    <WriteError {...error} onRetry={publish} />
  {:else if status}
    <div class="p-3 rounded text-sm border {COLOURS[status.type]}" role="status">
      <p>{status.message}</p>
      {#if status.type === 'progress'}
        <p class="mt-1">Keep this page open. The blog's name is only updated once its articles are on the network.</p>
      {/if}
    </div>
  {/if}
</div>

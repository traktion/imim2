<script lang="ts">
  import { ApiError } from '$lib/api';
  import { publishBlog, type PublishStatus } from '$lib/blog';
  import WriteError from '$lib/WriteError.svelte';
  export let data: { address: string };
  const address = data?.address ?? '';
  $: pageTitle = `${address} - Publish - IMIM 2.0`;

  let progress: PublishStatus | undefined;
  let result: { type: 'published' | 'unknown'; message: string } | undefined;
  let error: { message: string; reason?: ApiError['reason'] } | undefined;
  let isLoading = false;

  async function publish() {
    if (isLoading) return;
    isLoading = true;
    error = undefined;
    result = undefined;

    try {
      const outcome = await publishBlog(address, (status) => (progress = status));
      result = outcome.state === 'published'
        ? { type: 'published', message: 'Your blog is published on the Autonomi network.' }
        : { type: 'unknown', message: outcome.message };
    } catch (err: any) {
      error = { message: err?.message || String(err), reason: err instanceof ApiError ? err.reason : undefined };
    } finally {
      progress = undefined;
      isLoading = false;
    }
  }

  const STEPS = [
    { step: 'upload', label: 'Upload the content' },
    { step: 'switch', label: 'Make it visible to others' }
  ];

  const COLOURS = {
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

  {#if progress}
    {@const current = STEPS.findIndex(({ step }) => step === progress?.step)}
    <div class="p-3 rounded text-sm border bg-sky-50 text-sky-800 border-sky-200 space-y-3" role="status">
      {#each STEPS as { step, label }, i (step)}
        <div class:opacity-50={i > current}>
          <p><span class="font-medium">{label}:</span> {i < current ? 'done' : i > current ? 'waiting' : progress.message}</p>
          {#if i === current && progress.done === undefined}
            <!-- without a value, the bar is animated -->
            <progress class="w-full accent-sky-600" aria-label={label}></progress>
          {:else}
            <progress class="w-full accent-sky-600" aria-label={label} value={i < current ? 1 : i > current ? 0 : progress.done} max="1"></progress>
          {/if}
        </div>
      {/each}
      <p>Keep this page open until it has finished. Others will only see your changes at the end, once all of the content is on the network.</p>
    </div>
  {:else if error}
    <WriteError {...error} onRetry={publish} />
  {:else if result}
    <div class="p-3 rounded text-sm border {COLOURS[result.type]}" role="status">{result.message}</div>
  {/if}
</div>

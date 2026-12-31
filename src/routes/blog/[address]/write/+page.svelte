<script lang="ts">
  import { articleExists, saveArticle } from '$lib/blog';
  import { ApiError } from '$lib/api';
  import { articleFileName } from '$lib/files';
  import WriteError from '$lib/WriteError.svelte';
  import WysiwygEditor from '$lib/WysiwygEditor.svelte';
  export let data: { address: string };
  let address = '';
  $: address = data?.address ?? '';
  let title = '';
  let media: File[] = [];
  /** The article in Markdown, which both editors change. */
  let content = '';
  let statusMsg = '';
  let error: { message: string; reason?: ApiError['reason'] } | undefined;
  let isSaved = false;
  let isSaving = false;
  /** File name of the article that would be replaced, while the user is asked about it. */
  let existing = '';
  /** File name that this article was last saved with. */
  let savedAs = '';
  /** File name of the article that the user chose to replace, so that they aren't asked again if it fails. */
  let confirmed = '';

  let editor: 'wysiwyg' | 'raw' = 'wysiwyg';

  const exampleContent = `# Main Title

## Sub Title

Regular body text

Emphasis: *italic* / **bold** / ~~strike~~ / \`inline code\`

Links: [text](http://traktion/clean-green-immutable-dream.md) /  / [ref][id]
[id]: http://traktion/ "title"

Images: ![alt](http://traktion/markdown-article.png)`;

  $: pageTitle = `${address} - Write - IMIM 2.0`;

  async function submit(replace = false) {
    if (isSaving) return;
    statusMsg = '';
    error = undefined;
    isSaved = false;
    if (!content.trim()) {
      error = { message: 'The article is empty' };
      return;
    }

    isSaving = true;
    try {
      const fileName = articleFileName(title);
      if (replace) confirmed = fileName;
      // saving an article again that was written here isn't a surprise
      if (fileName !== confirmed && fileName !== savedAs) {
        statusMsg = 'Checking the name...';
        if (await articleExists(address, title)) {
          existing = fileName;
          statusMsg = '';
          return;
        }
      }
      existing = '';
      await saveArticle(address, title, content, media, (status) => (statusMsg = status));
      savedAs = fileName;
      confirmed = '';
      statusMsg = '';
      isSaved = true;
    } catch (err: any) {
      statusMsg = '';
      error = { message: err?.message || String(err), reason: err instanceof ApiError ? err.reason : undefined };
    } finally {
      isSaving = false;
    }
  }
</script>

<svelte:head>
  <title>{pageTitle}</title>
</svelte:head>

<div class="space-y-4">
  <h1 class="text-2xl font-semibold">Write Article</h1>
  <p class="text-sky-800">First, write your article and see how it looks. Once happy, you can publish it to the network.</p>
  <form class="space-y-3" on:submit|preventDefault={() => submit()}>
    <div>
      <label class="block text-sm" for="title">Article name</label>
      <input id="title" class="border p-2 w-full" bind:value={title} on:input={() => (existing = '')} disabled={isSaving} placeholder="My first article" required />
    </div>

    <fieldset class="space-y-2">
      <legend class="text-sm font-medium text-sky-900">Editor</legend>
      <div class="flex items-center gap-4 text-sm">
        <label class="inline-flex items-center gap-2">
          <input type="radio" name="editor" value="wysiwyg" bind:group={editor} />
          WYSIWYG (default)
        </label>
        <label class="inline-flex items-center gap-2">
          <input type="radio" name="editor" value="raw" bind:group={editor} />
          Raw Markdown
        </label>
      </div>
    </fieldset>

    {#if editor === 'wysiwyg'}
      <WysiwygEditor bind:markdown={content} bind:media {address} onMessage={(message) => (statusMsg = message)} placeholder="Start writing your article..." />
    {:else}
      <div>
        <label class="block text-sm" for="content">Content</label>
        <textarea id="content" class="border p-2 w-full h-64" bind:value={content} placeholder={exampleContent} required></textarea>
      </div>
    {/if}

    {#if existing}
      <div class="p-3 rounded border border-amber-300 bg-amber-50 text-amber-900 text-sm space-y-3" role="alert">
        <p>
          This blog already has <a class="underline" href="/blog/{address}/{existing}" target="_blank">an article with this name</a>.
          Replace it, or change the name to keep both.
        </p>
        <div class="flex gap-2">
          <button class="bg-amber-700 text-white px-4 py-2 rounded disabled:opacity-50" type="button" disabled={isSaving} on:click={() => submit(true)}>Replace it</button>
          <button class="border border-amber-300 bg-white px-4 py-2 rounded" type="button" disabled={isSaving} on:click={() => (existing = '')}>Cancel</button>
        </div>
      </div>
    {:else}
      <button class="bg-sky-600 text-white px-4 py-2 rounded disabled:opacity-50" type="submit" disabled={isSaving}>Save</button>
    {/if}
  </form>
  {#if error}
    <WriteError {...error} onRetry={() => submit()} />
  {:else if isSaved}
    <p class="text-sm" role="status">
      Saved locally, so only you can see it. <a class="underline" href="/blog/{address}/publish">Publish the blog</a> to send it to the network.
    </p>
  {/if}
  {#if statusMsg}
    <p class="text-sm">{statusMsg}</p>
  {/if}
</div>

<script lang="ts">
  import { articleExists, saveArticle } from '$lib/blog';
  import { articleFileName } from '$lib/files';
  import WysiwygEditor from '$lib/WysiwygEditor.svelte';
  export let data: { address: string };
  let address = '';
  $: address = data?.address ?? '';
  let title = '';
  let images: File[] = [];
  /** The article in Markdown, which both editors change. */
  let content = '';
  let statusMsg = '';
  let isSaving = false;
  /** File name of the article that would be replaced, while the user is asked about it. */
  let existing = '';
  /** File name that this article was last saved with. */
  let savedAs = '';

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
    if (!content.trim()) {
      statusMsg = 'Error: The article is empty';
      return;
    }

    isSaving = true;
    try {
      const fileName = articleFileName(title);
      // saving an article again that was written here isn't a surprise
      if (!replace && fileName !== savedAs) {
        statusMsg = 'Checking the name...';
        if (await articleExists(address, title)) {
          existing = fileName;
          statusMsg = '';
          return;
        }
      }
      existing = '';
      await saveArticle(address, title, content, images, (status) => (statusMsg = status));
      savedAs = fileName;
      statusMsg = 'Article created and pointer updated successfully';
    } catch (err: any) {
      statusMsg = 'Error: ' + (err?.message || String(err));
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
      <WysiwygEditor bind:markdown={content} bind:images {address} onError={(message) => (statusMsg = `Error: ${message}`)} placeholder="Start writing your article..." />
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
      <button class="bg-sky-600 text-white px-4 py-2 rounded disabled:opacity-50" type="submit" disabled={isSaving}>Publish</button>
    {/if}
  </form>
  {#if statusMsg}
    <p class="text-sm">{statusMsg}</p>
  {/if}
</div>

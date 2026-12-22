<script lang="ts">
  import { htmlToMarkdown, markdownToHtml } from '$lib/markdown';
  import { saveArticle } from '$lib/blog';
  import FormatButtonGroup from '$lib/FormatButtonGroup.svelte';
  export let data: { address: string };
  let address = '';
  $: address = data?.address ?? '';
  let path = '';
  let content = '';
  let statusMsg = '';

  // editor state
  let editor: 'wysiwyg' | 'raw' = 'wysiwyg';
  let wysiwygHtml = '';
  let wysiwygEl: HTMLDivElement | null = null;

  const exampleContent = `# Main Title

## Sub Title

Regular body text

Emphasis: *italic* / **bold** / ~~strike~~ / \`inline code\`

Links: [text](http://traktion/clean-green-immutable-dream.md) /  / [ref][id]
[id]: http://traktion/ "title"

Images: ![alt](http://traktion/markdown-article.png)`;

  $: pageTitle = `${address} - Write - IMIM 2.0`;

  // keep editors in sync when switching
  function setEditor(next: 'wysiwyg' | 'raw') {
    if (next === editor) return;
    if (next === 'wysiwyg') {
      // seed WYSIWYG with current markdown
      wysiwygHtml = markdownToHtml(content);
      // update DOM if already mounted
      if (wysiwygEl) wysiwygEl.innerHTML = wysiwygHtml;
    } else {
      // convert current WYSIWYG html to markdown
      content = htmlToMarkdown(wysiwygHtml);
    }
    editor = next;
  }

  function onWysiwygInput(e: Event) {
    const target = e.target as HTMLDivElement;
    wysiwygHtml = target.innerHTML;
  }

  async function submit(e: Event) {
    e.preventDefault();

    // Determine content to save (convert HTML -> Markdown if needed)
    const contentToSave = editor === 'wysiwyg' ? htmlToMarkdown(wysiwygHtml) : content;

    try {
      await saveArticle(address, path || 'hello-world.md', contentToSave, (status) => (statusMsg = status));
      statusMsg = 'Article created and pointer updated successfully';
    } catch (err: any) {
      statusMsg = 'Error: ' + (err?.message || String(err));
    }
  }
</script>

<svelte:head>
  <title>{pageTitle}</title>
</svelte:head>

<div class="space-y-4">
  <h1 class="text-2xl font-semibold">Write Article</h1>
  <p class="text-sky-800">First, write your article and see how it looks. Once happy, you can publish it to the network.</p>
  <form class="space-y-3" on:submit|preventDefault={submit}>
    <div>
      <label class="block text-sm" for="path">Path</label>
      <input id="path" class="border p-2 w-full" bind:value={path} placeholder="hello-world.md" required />
    </div>

    <fieldset class="space-y-2">
      <legend class="text-sm font-medium text-sky-900">Editor</legend>
      <div class="flex items-center gap-4 text-sm">
        <label class="inline-flex items-center gap-2">
          <input type="radio" name="editor" value="wysiwyg" checked={editor==='wysiwyg'} on:change={() => setEditor('wysiwyg')} />
          WYSIWYG (default)
        </label>
        <label class="inline-flex items-center gap-2">
          <input type="radio" name="editor" value="raw" checked={editor==='raw'} on:change={() => setEditor('raw')} />
          Raw Markdown
        </label>
      </div>
    </fieldset>

    {#if editor === 'wysiwyg'}
      <div class="border rounded min-h-64 flex flex-col">
        <FormatButtonGroup bind:wysiwygEl />
        <div class="p-2 prose max-w-none flex-grow outline-none" contenteditable="true" bind:this={wysiwygEl} on:input={onWysiwygInput}>{@html wysiwygHtml || markdownToHtml(content || exampleContent)}</div>
      </div>
    {:else}
      <div>
        <label class="block text-sm" for="content">Content</label>
        <textarea id="content" class="border p-2 w-full h-64" bind:value={content} placeholder={exampleContent} required></textarea>
      </div>
    {/if}

    <button class="bg-sky-600 text-white px-4 py-2 rounded" type="submit">Publish</button>
  </form>
  {#if statusMsg}
    <p class="text-sm">{statusMsg}</p>
  {/if}
</div>

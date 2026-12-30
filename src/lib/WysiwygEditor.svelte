<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { Editor } from '@tiptap/core';
  import { editorExtensions } from '$lib/editor';
  import { LARGE_FILE, nameMedia } from '$lib/files';
  import { htmlToMarkdown, markdownToHtml } from '$lib/markdown';
  import FormatButtonGroup from '$lib/FormatButtonGroup.svelte';

  /** The article. It is read when the editor is opened, and only changed when the user edits it. */
  export let markdown = '';
  export let placeholder = '';
  /** Images and videos that were added, but aren't in the blog yet. */
  export let media: File[] = [];
  /** Name of the blog, to show the images and videos that it has already. */
  export let address = '';
  export let onMessage: (message: string) => void = () => {};

  let element: HTMLDivElement;
  let editor: Editor | undefined;
  const previews = new Map<string, string>();

  function resolveSrc(src: string): string {
    const file = media.find(({ name }) => name === src);
    if (file) {
      if (!previews.has(src)) previews.set(src, URL.createObjectURL(file));
      return previews.get(src)!;
    }
    return /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(src) ? src : `http://${address}/${src.replace(/^\.?\//, '')}`;
  }

  async function addMedia(files: File[], position?: number) {
    for (const file of files) {
      try {
        const added = await nameMedia(file);
        if (!editor || editor.isDestroyed) return;
        if (!media.some(({ name }) => name === added.name)) media = [...media, added];
        const alt = file.name.replace(/\.[^.]*$/, '');
        const node = { type: 'image', attrs: { src: added.name, alt } };
        const at = Math.min(position ?? Infinity, editor.state.doc.content.size);
        if (position === undefined) editor.chain().focus().insertContent(node).run();
        else editor.chain().focus().insertContentAt(at, node).run();
        if (file.size > LARGE_FILE) {
          onMessage(`${file.name} is large (${Math.round(file.size / 1024 / 1024)} MB), so it can take long to publish, and cost more`);
        }
      } catch (e) {
        onMessage(`Error: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  /** Copied text can come with a picture of itself, so files are only used if there is no text. */
  function onPaste(event: ClipboardEvent): boolean {
    const files = Array.from(event.clipboardData?.files ?? []);
    const html = new DOMParser().parseFromString(event.clipboardData?.getData('text/html') ?? '', 'text/html');
    if (!files.length || html.body.textContent?.trim()) return false;
    addMedia(files);
    return true;
  }

  function onDrop(event: DragEvent, moved: unknown): boolean {
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (moved || !files.length) return false;
    event.preventDefault();
    addMedia(files, editor?.view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos);
    return true;
  }

  onMount(() => {
    const original = markdown;
    editor = new Editor({
      element,
      extensions: editorExtensions(placeholder, resolveSrc),
      content: markdownToHtml(original),
      editorProps: {
        handlePaste: (_view, event) => onPaste(event),
        handleDrop: (_view, event, _slice, moved) => onDrop(event, moved),
        attributes: {
          class: 'p-2 prose max-w-none min-h-64 outline-none',
          role: 'textbox',
          'aria-multiline': 'true',
          'aria-label': 'Article'
        }
      },
      // let Svelte know, so that the buttons show the format of the selection
      onTransaction: () => (editor = editor)
    });

    const unedited = htmlToMarkdown(editor.getHTML());
    editor.on('update', ({ editor }) => {
      const edited = htmlToMarkdown(editor.getHTML());
      // the editor can write the same article differently, which isn't an edit
      markdown = edited === unedited ? original : edited;
    });
  });

  onDestroy(() => {
    editor?.destroy();
    previews.forEach((url) => URL.revokeObjectURL(url));
  });
</script>

<div class="border rounded flex flex-col">
  <FormatButtonGroup {editor} onMedia={addMedia} />
  <div bind:this={element}></div>
</div>

<script lang="ts">
  import type { Editor } from '@tiptap/core';
  import { MEDIA_TYPES } from '$lib/files';

  export let editor: Editor | undefined;
  export let onMedia: (files: File[]) => void;

  let mediaInput: HTMLInputElement;

  function chooseMedia() {
    onMedia(Array.from(mediaInput.files ?? []));
    // so that the same file can be chosen again
    mediaInput.value = '';
  }

  type Button = {
    label: string;
    title: string;
    class?: string;
    run: (editor: Editor) => void;
    isActive?: (editor: Editor) => boolean;
    isEnabled?: (editor: Editor) => boolean;
  };

  const buttons: Button[] = [
    { label: 'B', title: 'Bold', class: 'font-bold', run: (e) => e.chain().focus().toggleBold().run(), isActive: (e) => e.isActive('bold') },
    { label: 'I', title: 'Italic', class: 'italic', run: (e) => e.chain().focus().toggleItalic().run(), isActive: (e) => e.isActive('italic') },
    { label: 'S', title: 'Strikethrough', class: 'line-through', run: (e) => e.chain().focus().toggleStrike().run(), isActive: (e) => e.isActive('strike') },
    { label: 'H1', title: 'Heading 1', run: (e) => e.chain().focus().toggleHeading({ level: 1 }).run(), isActive: (e) => e.isActive('heading', { level: 1 }) },
    { label: 'H2', title: 'Heading 2', run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run(), isActive: (e) => e.isActive('heading', { level: 2 }) },
    { label: 'UL', title: 'Unordered List', run: (e) => e.chain().focus().toggleBulletList().run(), isActive: (e) => e.isActive('bulletList') },
    { label: 'OL', title: 'Ordered List', run: (e) => e.chain().focus().toggleOrderedList().run(), isActive: (e) => e.isActive('orderedList') },
    { label: 'Quote', title: 'Quote', run: (e) => e.chain().focus().toggleBlockquote().run(), isActive: (e) => e.isActive('blockquote') },
    { label: 'Code', title: 'Inline Code', class: 'font-mono', run: (e) => e.chain().focus().toggleCode().run(), isActive: (e) => e.isActive('code') },
    { label: 'Code Block', title: 'Code Block', class: 'font-mono', run: (e) => e.chain().focus().toggleCodeBlock().run(), isActive: (e) => e.isActive('codeBlock') },
    { label: 'Link', title: 'Insert, change or remove a link', run: editLink, isActive: (e) => e.isActive('link') },
    { label: 'Media', title: 'Add images or videos', run: () => mediaInput.click() },
    { label: 'Undo', title: 'Undo', run: (e) => e.chain().focus().undo().run(), isEnabled: (e) => e.can().undo() },
    { label: 'Redo', title: 'Redo', run: (e) => e.chain().focus().redo().run(), isEnabled: (e) => e.can().redo() }
  ];

  function editLink(editor: Editor) {
    const isLink = editor.isActive('link');
    const url = prompt(isLink ? 'Change the URL, or clear it to remove the link' : 'Enter the URL', editor.getAttributes('link').href ?? '');
    if (url === null) return;
    const href = url.trim();

    const chain = editor.chain().focus().extendMarkRange('link');
    if (!href) {
      chain.unsetLink().run();
    } else if (editor.state.selection.empty && !isLink) {
      // nothing is selected, so show the URL itself
      chain.insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }).run();
    } else {
      chain.setLink({ href }).run();
    }
  }
</script>

<div class="flex flex-wrap gap-1 p-1 bg-gray-50 border-b" role="toolbar" aria-label="Formatting">
  {#each buttons as btn}
    {@const active = !!editor && !!btn.isActive?.(editor)}
    <button
      type="button"
      on:mousedown|preventDefault
      on:click={() => editor && btn.run(editor)}
      disabled={!editor || btn.isEnabled?.(editor) === false}
      aria-pressed={btn.isActive ? active : undefined}
      title={btn.title}
      class="px-3 py-1 border rounded text-sm disabled:opacity-50 {active ? 'bg-sky-100 border-sky-400' : 'bg-white hover:bg-gray-100'} {btn.class || ''}"
    >
      {btn.label}
    </button>
  {/each}
  <input type="file" class="hidden" accept={MEDIA_TYPES.join(',')} multiple aria-label="Images or videos" bind:this={mediaInput} on:change={chooseMedia} />
</div>

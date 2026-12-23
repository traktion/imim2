<script lang="ts">
  import { onMount } from 'svelte';
  import type { PageData } from './$types';
  import { marked } from 'marked';
  import { rewriteUrls } from '$lib/utils';
  import { isAddress } from '$lib/blog';
  import { getComments, MAX_COMMENT_LENGTH, publishComment, renderComment, toThread, type Comment } from '$lib/comments';

  export let data: PageData & { error?: string };
  $: isMarkdown = data.path.endsWith('.md');
  $: html = isMarkdown ? rewriteUrls(marked.parse(data.markdown ?? ''), data.address, data.path) : '';

  let comments: Comment[] = [];
  let commentsLoading = true;
  let commentsError = '';
  let commentsIncomplete = false;
  $: thread = toThread(comments);
  // comments belong to the name of a blog, as its address changes with every article
  $: hasComments = !isAddress(data.address);

  let isWritingComment = false;
  let newCommentText = '';
  let isPublishing = false;
  let publishError = '';
  let publishNote = '';
  let replyTo: Comment | undefined;

  onMount(() => {
    if (hasComments) loadComments();
  });

  async function loadComments() {
    commentsError = '';
    try {
      const result = await getComments(data.address, data.path, (found) => (comments = found));
      commentsIncomplete = result.incomplete;
    } catch (e) {
      console.error('Failed to load comments', e);
      commentsError = (e as Error).message;
    } finally {
      commentsLoading = false;
    }
  }

  async function handlePublish() {
    if (!newCommentText.trim()) return;
    
    isPublishing = true;
    publishError = '';
    publishNote = '';
    
    const result = await publishComment(data.address, data.path, newCommentText, replyTo);
    
    if (result.success) {
      // Clear state and hide editor
      replyTo = undefined;
      publishNote = result.pending ? 'Your comment is still being sent to the network.' : '';
      newCommentText = '';
      isWritingComment = false;
      isPublishing = false;
      
      // Reload comments
      loadComments();
    } else {
      publishError = result.error || 'Failed to publish comment';
      isPublishing = false;
    }
  }

  function write(comment?: Comment) {
    replyTo = comment;
    publishError = '';
    isWritingComment = true;
  }

  function startCase(str: string) {
    return str
      .replace(/[-_]+/g, ' ')
      .replace(/\.[^/.]+$/, '')
      .replace(/\w\S*/g, (t) => t.charAt(0).toUpperCase() + t.slice(1));
  }
  $: fileTitle = startCase(data.path.split('/').pop() ?? 'Article');
</script>

<svelte:head>
  <title>{fileTitle} - {data.address} - Read - IMIM 2.0</title>
</svelte:head>

<div class="prose max-w-none text-sky-900">
  {#if data.error}
    <p class="text-red-600">{data.error}</p>
  {/if}
  
  {#if isMarkdown}
    <div class="media-container">
      {@html html}
    </div>

    <div class="mt-12 pt-8 border-t border-sky-100">
      <h2 class="text-xl font-semibold mb-4">Comments</h2>
      {#if !hasComments}
        <p class="text-sky-600 italic">Open the blog by its name to see its comments.</p>
      {:else if commentsLoading && comments.length === 0}
        <p class="text-sky-600 italic">Loading comments...</p>
      {:else}
        {#if commentsError}
          <p class="text-red-600 text-sm">{commentsError}</p>
        {:else if commentsIncomplete}
          <p class="text-red-600 text-sm">Some comments could not be loaded. Try again later.</p>
        {/if}
        <div class="space-y-4">
          {#each thread as comment (comment.zone)}
            <div class="border-l-4 border-sky-200 pl-4 py-1 text-sky-800" style="margin-left: {Math.min(comment.depth, 5) * 1.5}rem">
              <div class="prose prose-sm text-sky-800 max-w-none italic">
                {@html renderComment(comment.text)}
              </div>
              <div class="text-xs text-sky-600 flex gap-3">
                <time datetime={new Date(comment.time).toISOString()} title="Time given by the author">{new Date(comment.time).toLocaleString()}</time>
                {#if comment.edited}<span title="Changed after it was added">edited</span>{/if}
                <button class="hover:underline" on:click={() => write(comment)} disabled={isPublishing}>Reply</button>
              </div>
            </div>
          {:else}
            {#if !commentsLoading && !commentsError && !commentsIncomplete}
              <p class="text-sky-600 italic">No comments yet.</p>
            {/if}
          {/each}
        </div>
        
        <div class="mt-8 pt-4">
          {#if publishNote}
            <p class="text-sky-600 text-sm mb-2">{publishNote}</p>
          {/if}
          {#if !isWritingComment}
            <a href="#" class="text-sky-600 hover:underline text-sm font-medium" on:click|preventDefault={() => write()}>Write a comment</a>
          {:else}
            <div class="space-y-4 max-w-2xl">
              <h3 class="text-lg font-medium text-sky-900">{replyTo ? 'Write a reply' : 'Write a comment'}</h3>
              {#if replyTo}
                <div class="prose prose-sm text-sky-600 max-w-none italic border-l-2 border-sky-100 pl-3">{@html renderComment(replyTo.text)}</div>
              {/if}
              {#if publishError}
                <p class="text-red-600 text-sm">{publishError}</p>
              {/if}
              <textarea
                class="w-full h-32 p-3 border border-sky-200 rounded-md focus:ring-2 focus:ring-sky-500 focus:border-sky-500 text-sky-900 bg-white/50 disabled:bg-gray-100 disabled:text-gray-400"
                placeholder="Share your thoughts (markdown supported)..."
                bind:value={newCommentText}
                maxlength={MAX_COMMENT_LENGTH}
                disabled={isPublishing}
              ></textarea>
              <div class="flex items-center gap-4">
                <button
                  class="px-4 py-2 bg-sky-600 text-white rounded-md hover:bg-sky-700 font-medium disabled:bg-sky-300 disabled:cursor-not-allowed flex items-center gap-2"
                  on:click={handlePublish}
                  disabled={isPublishing || !newCommentText.trim()}
                >
                  {#if isPublishing}
                    <svg class="animate-spin h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                      <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
                      <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                    </svg>
                    Publishing...
                  {:else}
                    Publish
                  {/if}
                </button>
                <button
                  class="px-4 py-2 text-sky-600 hover:bg-sky-50 rounded-md font-medium disabled:text-gray-400"
                  on:click={() => { isWritingComment = false; replyTo = undefined; publishError = ''; }}
                  disabled={isPublishing}
                >
                  Cancel
                </button>
              </div>
            </div>
          {/if}
        </div>
      {/if}
    </div>
  {:else}
    <pre class="whitespace-pre-wrap">{data.markdown}</pre>
  {/if}
</div>

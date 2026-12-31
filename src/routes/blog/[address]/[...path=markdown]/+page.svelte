<script lang="ts">
  import { onMount } from 'svelte';
  import type { PageData } from './$types';
  import { marked } from 'marked';
  import { rewriteUrls } from '$lib/utils';
  import { isAddress } from '$lib/blog';
  import type { FailureReason } from '$lib/api';
  import WriteError from '$lib/WriteError.svelte';
  import { getComments, MAX_COMMENT_LENGTH, publishComment, renderComment, toThread, type Comment } from '$lib/comments';

  export let data: PageData & { error?: string };
  $: isMarkdown = data.path.endsWith('.md');
  $: html = isMarkdown ? rewriteUrls(marked.parse(data.markdown ?? ''), data.address, data.path) : '';

  let comments: Comment[] = [];
  /** Comments that were added on this page, which are shown even if AntTP doesn't find them yet. */
  let added: Comment[] = [];
  let commentsLoading = true;
  let commentsError = '';
  let commentsIncomplete = false;
  $: thread = toThread([...new Map([...added, ...comments].map((comment) => [comment.pnr, comment])).values()]);
  // comments belong to the name of a blog, as its address changes with every article
  $: hasComments = !isAddress(data.address);

  let isWritingComment = false;
  let newCommentText = '';
  let isPublishing = false;
  let publishError = '';
  let publishErrorReason: FailureReason | undefined;
  let publishNote = '';
  let replyTo: Comment | undefined;
  let isSlow = false;
  /** A comment that may not have reached the network, to be able to send it again. */
  let unconfirmed: { text: string; replyTo?: Comment } | undefined;

  let isMounted = false;
  onMount(() => { isMounted = true; });
  $: article = `${data.address}\n${data.path}`;
  $: if (isMounted) openThread(article);

  /** The page is reused when another article is opened, so nothing of the last one may be left. */
  function openThread(_article: string) {
    comments = [];
    added = [];
    commentsLoading = true;
    commentsIncomplete = false;
    isWritingComment = false;
    newCommentText = '';
    isPublishing = false;
    publishError = '';
    publishNote = '';
    replyTo = undefined;
    unconfirmed = undefined;
    loads++;
    if (!isAddress(data.address)) loadComments();
  }

  let loads = 0;

  async function loadComments() {
    const load = ++loads;
    const shown = comments;
    let found: Comment[] = [];
    commentsError = '';
    try {
      const result = await getComments(data.address, data.path, (some) => {
        found = some;
        // those that are shown already are kept until all are loaded
        if (load === loads && shown.length === 0) comments = found;
      });
      if (load !== loads) return;
      comments = result.incomplete ? [...new Map([...shown, ...found].map((comment) => [comment.pnr, comment])).values()] : found;
      commentsIncomplete = result.incomplete;
    } catch (e) {
      if (load !== loads) return;
      console.error('Failed to load comments', e);
      commentsError = (e as Error).message;
    }
    commentsLoading = false;
  }

  async function handlePublish() {
    if (!newCommentText.trim()) return;
    
    isPublishing = true;
    publishError = '';
    publishNote = '';
    unconfirmed = undefined;
    isSlow = false;
    
    const publishedOn = article;
    const result = await publishComment(data.address, data.path, newCommentText, replyTo, () => (isSlow = true));
    // another article was opened
    if (article !== publishedOn) return;
    
    if (result.success) {
      // Clear state and hide editor
      if (result.comment) added = [...added, result.comment];
      if (result.pending) {
        unconfirmed = { text: newCommentText, replyTo };
        publishNote = 'Your comment was accepted, but it isn\'t known whether it reached the network. AntTP may still finish it, so check for it later before you send it again.';
      }
      replyTo = undefined;
      newCommentText = '';
      isWritingComment = false;
      isPublishing = false;
      
      // Reload comments
      loadComments();
    } else {
      publishError = result.error || 'Failed to publish comment';
      publishErrorReason = result.reason;
      isPublishing = false;
    }
  }

  function write(comment?: Comment) {
    replyTo = comment;
    publishError = '';
    isWritingComment = true;
  }

  function writeAgain() {
    newCommentText = unconfirmed?.text ?? '';
    write(unconfirmed?.replyTo);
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
          {#each thread as comment (comment.pnr)}
            <div class="border-l-4 border-sky-200 pl-4 py-1 text-sky-800" style="margin-left: {Math.min(comment.depth, 5) * 1.5}rem">
              <div class="prose prose-sm text-sky-800 max-w-none italic">
                {@html renderComment(comment.text)}
              </div>
              <div class="text-xs text-sky-600 flex flex-wrap gap-3">
                <span class="font-mono" title="Signed by the identity {comment.author ?? 'unknown'}">{comment.author ? `${comment.author.slice(0, 12)}…` : 'Unknown author'}</span>
                {#if comment.verified === 'pending'}<span title="It isn't known whether the author's key is still valid">signature not confirmed</span>{/if}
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
            <p class="text-sky-600 text-sm mb-2">
              {publishNote}
              {#if unconfirmed && !isWritingComment}<button class="underline" on:click={writeAgain}>Edit and send again</button>{/if}
            </p>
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
                <WriteError message={publishError} reason={publishErrorReason} onRetry={handlePublish} />
              {/if}
              {#if isPublishing && isSlow}
                <p class="text-sky-600 text-sm">This is taking longer than usual. Keep this page open, so that your comment can be sent again if someone else takes its place.</p>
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

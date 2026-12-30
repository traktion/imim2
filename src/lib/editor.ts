import { Node, mergeAttributes, type Extensions } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import { TableKit } from '@tiptap/extension-table';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import { isVideo } from './files';

/** Keeps `<video>` and `<audio>` tags, which Markdown has no syntax for. */
function mediaNode(tag: 'video' | 'audio') {
  const flags = ['controls', 'loop', 'muted', 'autoplay'];
  const values = ['poster', 'title', 'width', 'height'];
  return Node.create({
    name: tag,
    group: 'block',
    atom: true,
    draggable: true,
    addAttributes() {
      return {
        src: {
          default: null,
          parseHTML: (element) => element.getAttribute('src') ?? element.querySelector('source')?.getAttribute('src') ?? null
        },
        ...Object.fromEntries(values.map((name) => [name, { default: null }])),
        ...Object.fromEntries(
          flags.map((name) => [
            name,
            {
              default: false,
              parseHTML: (element: HTMLElement) => element.hasAttribute(name),
              renderHTML: (attributes: Record<string, unknown>) => (attributes[name] ? { [name]: '' } : {})
            }
          ])
        )
      };
    },
    parseHTML() {
      return [{ tag }];
    },
    renderHTML({ HTMLAttributes }) {
      return [tag, mergeAttributes(HTMLAttributes)];
    }
  });
}

/**
 * Shows images from where they are now, without changing their `src` in the article. Those of videos
 * are shown as a player, as they are in the article.
 */
function imageNode(resolveSrc: (src: string) => string) {
  return Image.extend({
    addNodeView() {
      return ({ node }) => {
        if (isVideo(node.attrs.src ?? '')) {
          const video = document.createElement('video');
          video.src = resolveSrc(node.attrs.src);
          video.controls = true;
          return { dom: video };
        }
        const dom = document.createElement('img');
        dom.src = resolveSrc(node.attrs.src ?? '');
        dom.alt = node.attrs.alt ?? '';
        if (node.attrs.title) dom.title = node.attrs.title;
        return { dom };
      };
    }
  }).configure({ inline: true });
}

/** What the editor can hold. Anything else, e.g. the styling of pasted text, is left out. */
export function editorExtensions(placeholder = '', resolveSrc = (src: string) => src): Extensions {
  return [
    StarterKit.configure({
      // Markdown can't underline text
      underline: false,
      link: {
        openOnClick: false,
        protocols: ['anttp'],
        // not for every word with a dot, as `.md` is a top level domain too
        shouldAutoLink: (url) => /^(https?|anttp):\/\//i.test(url)
      }
    }),
    imageNode(resolveSrc),
    TableKit.configure({ table: { resizable: false } }),
    TaskList,
    TaskItem.configure({ nested: true }),
    mediaNode('video'),
    mediaNode('audio'),
    Placeholder.configure({ placeholder })
  ];
}

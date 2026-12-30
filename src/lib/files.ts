import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';

/** Images that browsers can show. SVGs are left out, as they can contain scripts. */
const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif'
};

export const IMAGE_TYPES = Object.keys(IMAGE_EXTENSIONS);

/** Lower case words, separated by dashes. Letters of any language are kept, but without accents. */
function slug(text: string, maxLength: number): string {
  const words = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f'’]/g, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, '-');
  return [...words].slice(0, maxLength).join('').replace(/^-+|-+$/g, '');
}

/** The file name of an article, e.g. `my-first-article.md` for `My first article!`. */
export function articleFileName(name: string): string {
  const base = slug(name.trim().replace(/\.md$/i, ''), 100);
  if (!base) throw new Error('The name of the article needs a letter or a number');
  return `${base}.md`;
}

/**
 * Names an image after its content too, so that it can't replace another one in the blog, e.g. as
 * every pasted image is called `image.png`.
 */
export async function nameImage(file: File): Promise<File> {
  const extension = IMAGE_EXTENSIONS[file.type];
  if (!extension) throw new Error(`${file.name || 'This file'} can't be added. Use a PNG, JPEG, GIF, WebP or AVIF image`);
  const hash = bytesToHex(sha256(new Uint8Array(await file.arrayBuffer()))).slice(0, 12);
  const base = slug(file.name.replace(/\.[^.]*$/, ''), 50) || 'image';
  return new File([file], `${base}-${hash}.${extension}`, { type: file.type });
}

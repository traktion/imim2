import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';

/** Images and videos that browsers can show. SVGs are left out, as they can contain scripts. */
const MEDIA_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'video/mp4': 'mp4',
  'video/webm': 'webm'
};

export const MEDIA_TYPES = Object.keys(MEDIA_EXTENSIONS);

/** Bytes from which the user is told that a file is large. */
export const LARGE_FILE = 100 * 1024 * 1024;

/** Whether an image in an article is shown as a video, as Markdown has no syntax for videos. */
export function isVideo(src: string): boolean {
  return /\.(mp4|webm|mov|avi|wmv|mkv)$/i.test(src);
}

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
 * Names an image or video after its content too, so that it can't replace another one in the blog,
 * e.g. as every pasted image is called `image.png`.
 */
export async function nameMedia(file: File): Promise<File> {
  const extension = MEDIA_EXTENSIONS[file.type];
  if (!extension) {
    const formats = file.type.startsWith('video/') ? 'an MP4 or WebM video' : 'a PNG, JPEG, GIF, WebP or AVIF image, or an MP4 or WebM video';
    throw new Error(`${file.name || 'This file'} can't be added. Use ${formats}`);
  }
  const base = slug(file.name.replace(/\.[^.]*$/, ''), 50) || (file.type.startsWith('video/') ? 'video' : 'image');
  return new File([file], `${base}-${(await hashFile(file)).slice(0, 12)}.${extension}`, { type: file.type });
}

/** Reads a file in pieces, as videos can be too large to keep in memory. */
async function hashFile(file: File): Promise<string> {
  const hash = sha256.create();
  const reader = file.stream().getReader();
  for (let piece = await reader.read(); !piece.done; piece = await reader.read()) hash.update(piece.value);
  return bytesToHex(hash.digest());
}

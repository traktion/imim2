import { describe, it, expect } from 'vitest';
import { articleFileName, isVideo, nameMedia } from './files';

describe('articleFileName', () => {
  it.each([
    ['My first article!', 'my-first-article.md'],
    ['hello-world.md', 'hello-world.md'],
    ['  Notes / 2026: Q1_plan.MD ', 'notes-2026-q1-plan.md'],
    ["Don't panic, it's v2.0", 'dont-panic-its-v2-0.md'],
    ['Café Zoë', 'cafe-zoe.md'],
    ['日本語 の記事', '日本語-の記事.md'],
    ['../../etc', 'etc.md'],
    ['a'.repeat(300), `${'a'.repeat(100)}.md`]
  ])('converts %j', (name, fileName) => {
    expect(articleFileName(name)).toBe(fileName);
  });

  it.each(['', '  ', '.md', '!?'])('refuses %j', (name) => {
    expect(() => articleFileName(name)).toThrow('needs a letter or a number');
  });
});

describe('nameMedia', () => {
  const image = (content: string, name = 'My photo.PNG', type = 'image/png') => nameMedia(new File([content], name, { type }));

  it('makes a safe name, which differs with the content', async () => {
    const [a, b, again] = await Promise.all([image('a'), image('b'), image('a')]);
    expect(a.name).toMatch(/^my-photo-[0-9a-f]{12}\.png$/);
    expect(b.name).not.toBe(a.name);
    expect(again.name).toBe(a.name);
    expect(await a.text()).toBe('a');
  });

  it('names videos', async () => {
    expect((await image('v', 'My Clip.mp4', 'video/mp4')).name).toMatch(/^my-clip-[0-9a-f]{12}\.mp4$/);
    expect((await image('v', '!.webm', 'video/webm')).name).toMatch(/^video-[0-9a-f]{12}\.webm$/);
  });

  it('refuses videos that browsers may not play', async () => {
    await expect(image('v', 'old.mpg', 'video/mpeg')).rejects.toThrow("old.mpg can't be added. Use an MP4 or WebM video");
  });

  it('refuses other files', async () => {
    await expect(image('<svg/>', 'a.svg', 'image/svg+xml')).rejects.toThrow("a.svg can't be added");
  });
});

it('tells videos from images', () => {
  expect(isVideo('my-clip-1.mp4')).toBe(true);
  expect(isVideo('http://blog/a.WebM')).toBe(true);
  expect(isVideo('mp4.png')).toBe(false);
});

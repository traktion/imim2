import { describe, it, expect } from 'vitest';
import { articleFileName, nameImage } from './files';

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

describe('nameImage', () => {
  const image = (content: string, name = 'My photo.PNG', type = 'image/png') => nameImage(new File([content], name, { type }));

  it('makes a safe name, which differs with the content', async () => {
    const [a, b, again] = await Promise.all([image('a'), image('b'), image('a')]);
    expect(a.name).toMatch(/^my-photo-[0-9a-f]{12}\.png$/);
    expect(b.name).not.toBe(a.name);
    expect(again.name).toBe(a.name);
    expect(await a.text()).toBe('a');
  });

  it('refuses other files', async () => {
    await expect(image('<svg/>', 'a.svg', 'image/svg+xml')).rejects.toThrow("a.svg can't be added");
  });
});

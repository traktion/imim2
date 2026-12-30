// @vitest-environment jsdom
import { afterEach, describe, it, expect } from 'vitest';
import { Editor } from '@tiptap/core';
import { marked } from 'marked';
import { editorExtensions } from './editor';
import { htmlToMarkdown, markdownToHtml } from './markdown';

let editor: Editor;
afterEach(() => editor?.destroy());

/** What the editor makes of HTML, e.g. from a paste. */
function edit(html: string): string {
  editor = new Editor({ element: document.createElement('div'), extensions: editorExtensions(), content: html });
  return htmlToMarkdown(editor.getHTML());
}

describe('editor', () => {
  it.each([
    '# One\n\n## Two\n\n#### Four',
    '*italic* **bold** ~~strike~~ `inline code`',
    'one\\\ntwo',
    '- one\n- two\n  - nested\n    1. deeper\n- three',
    '3. three\n4. four',
    '- one\n\n  more of one\n- two',
    '- [x] done\n- [ ] to do\n  - [x] nested',
    '> quote\n> \n> - in a list',
    '```js\nconst a = 1;  \n\n\n\nif (a) {}\n```',
    '| a | b | c |\n| --- | :---: | ---: |\n| 1 | **2** | x\\|y |\n| one<br>two |  | 3 |',
    '[text](other.md) [title](http://a/b_c "title") [ant](anttp://name/x.md)',
    'before ![alt](pic.png "title") after',
    '<video src="a.mp4" poster="a.png" controls=""></video>',
    '<audio src="a.mp3" controls=""></audio>',
    'one\n\n---\n\ntwo',
    '1\\. not a list \\*not italic\\* \\<b> \\~\\~x\\~\\~'
  ])('keeps %j', (markdown) => {
    expect(edit(markdownToHtml(markdown))).toBe(markdown);
  });

  it('writes Markdown that looks the same in the article', () => {
    const text = '<b>x</b> &copy; ~~a~~ *b* _c_ `d` [e](f) # g | h \\ i';
    editor = new Editor({ element: document.createElement('div'), extensions: editorExtensions() });
    editor.commands.setContent({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
    const article = document.createElement('div');
    article.innerHTML = marked.parse(htmlToMarkdown(editor.getHTML())) as string;
    expect(article.textContent?.trim()).toBe(text);
  });

  it('cleans up pasted HTML', () => {
    const html = `<style>p { color: red }</style><div style="font-size: 9px"><span style="color: red">one</span></div>
      <div><br></div><div class="x">two&nbsp; <b>three</b><u>four</u></div><script>alert(1)</script><p>&nbsp;</p><p>five</p>`;
    expect(edit(html)).toBe('one\n\ntwo **three**four\n\nfive');
  });

  it('leaves out links that run scripts', () => {
    expect(edit('<p><a href="javascript:alert(1)">x</a></p>')).toBe('x');
  });
});

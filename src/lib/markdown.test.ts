import { describe, it, expect } from 'vitest';
import { htmlToMarkdown, markdownToHtml } from './markdown';

describe('markdownToHtml', () => {
  it('renders headings', () => {
    expect(markdownToHtml('# Hello')).toMatch(/<h1.*?>Hello<\/h1>/);
  });

  it('marks task lists for the editor', () => {
    const html = markdownToHtml('- [x] done\n- [ ] to do');
    expect(html).toContain('<ul data-type="taskList">');
    expect(html).toContain('data-checked="true">done');
    expect(html).toContain('data-checked="false">to do');
  });
});

describe('htmlToMarkdown', () => {
  const cases: [string, string, string][] = [
    ['basic formats', '<h1>Title</h1><p><em>italics</em> and <strong>bold</strong></p>', '# Title\n\n*italics* and **bold**'],
    ['strikethrough', '<p><s>a</s> <del>b</del></p>', '~~a~~ ~~b~~'],
    ['empty paragraphs', '<p>a</p><p></p><p><br></p><p>&nbsp;</p><p>b</p>', 'a\n\nb'],
    ['no-break and repeated spaces', '<p>a&nbsp; &nbsp;b&nbsp;</p>', 'a b'],
    ['line breaks', '<p>a<br>b</p>', 'a\\\nb'],
    ['line breaks at the end of a paragraph', '<p>a<br></p><p>b</p>', 'a\n\nb'],
    ['line breaks in headings', '<h2>a<br>b</h2>', '## a b'],
    ['ordered lists', '<ol start="3"><li><p>a</p></li><li><p>b</p></li></ol>', '3. a\n4. b'],
    ['nested lists', '<ul><li><p>a</p><ul><li><p>b</p></li></ul></li><li><p>c</p></li></ul>', '- a\n  - b\n- c'],
    ['pipes in tables', '<table><tr><th>a|b</th></tr><tr><td>c<br>d</td></tr></table>', '| a\\|b |\n| --- |\n| c<br>d |'],
    ['typed HTML', '<p>&lt;b&gt; 1 &lt; 2 &amp;copy;</p>', '\\<b> 1 < 2 \\&copy;'],
    ['blank lines and spaces in code', '<pre><code>a  \n\n\n\nb&nbsp;c</code></pre>', '```\na  \n\n\n\nb\u00a0c\n```'],
    ['nothing', '<p></p>', '']
  ];
  it.each(cases)('converts %s', (_name, html, markdown) => {
    expect(htmlToMarkdown(html)).toBe(markdown);
  });
});

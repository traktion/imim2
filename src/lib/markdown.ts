import TurndownService from 'turndown';
import { Marked } from 'marked';

/** Renders Markdown for the WYSIWYG editor, which needs task lists to be marked as such. */
const editorMarked = new Marked({
  renderer: {
    listitem(text: string, task: boolean, checked: boolean) {
      if (!task) return `<li>${text}</li>\n`;
      return `<li data-type="taskItem" data-checked="${checked}">${text.replace(/<input[^>]*type="checkbox"[^>]*>\s*/, '')}</li>\n`;
    },
    list(body: string, ordered: boolean, start: number | '') {
      if (!ordered && body.startsWith('<li data-type="taskItem"')) return `<ul data-type="taskList">\n${body}</ul>\n`;
      const startAttribute = ordered && start !== '' && start !== 1 ? ` start="${start}"` : '';
      return ordered ? `<ol${startAttribute}>\n${body}</ol>\n` : `<ul>\n${body}</ul>\n`;
    }
  }
});

export function markdownToHtml(md: string): string {
  const html = editorMarked.parse(md ?? '') as string;
  // the line break before the end of a code block would be shown as an empty line
  return html.replace(/\n<\/code><\/pre>/g, '</code></pre>');
}

export function htmlToMarkdown(html: string): string {
  return turndown.turndown(html).trim();
}

const turndown = createTurndown();

function createTurndown(): TurndownService {
  const service = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
    emDelimiter: '*'
  });

  // only used for text outside of code
  const escape = service.escape.bind(service);
  service.escape = (text) =>
    escape(text.replace(/\u00a0/g, ' ').replace(/ {2,}/g, ' '))
      .replace(/~/g, '\\~')
      // keep typed tags and entities as text, instead of HTML
      .replace(/<(?=[a-z/!?])/gi, '\\<')
      .replace(/&(?=#?\w+;)/g, '\\&');

  service.addRule('strikethrough', {
    filter: ['del', 's', 'strike' as keyof HTMLElementTagNameMap],
    replacement: (content) => (content.trim() ? `~~${content}~~` : content)
  });

  service.addRule('paragraph', {
    filter: 'p',
    replacement: (content, node) => {
      const text = content.trim();
      // keep a nested list directly under the text of its item
      const next = node.nextSibling?.nodeName;
      const isTight = isInItem(node) && !node.previousSibling && (next === 'UL' || next === 'OL');
      return isTight ? `${text}\n` : `\n\n${text}\n\n`;
    }
  });

  service.addRule('lineBreak', {
    filter: 'br',
    replacement: (_content, node) => {
      if (closest(node, ['TH', 'TD'])) return '<br>';
      if (closest(node, ['H1', 'H2', 'H3', 'H4', 'H5', 'H6'])) return ' ';
      // a backslash, as spaces at the end of a line are easily lost
      return hasContentAfter(node) ? '\\\n' : '';
    }
  });

  service.addRule('listItem', {
    filter: 'li',
    replacement: (content, node) => {
      const item = node as HTMLElement;
      const list = item.parentNode as HTMLElement;
      let marker = '- ';
      if (list.nodeName === 'OL') {
        const items = Array.from(list.childNodes).filter((child) => child.nodeName === 'LI');
        marker = `${Number(list.getAttribute('start') || 1) + items.indexOf(item)}. `;
      }
      const indent = ' '.repeat(marker.length);
      const checked = item.getAttribute('data-checked');
      const box = checked === null ? '' : checked === 'true' ? '[x] ' : '[ ] ';
      const text = content.trim().replace(/\n(?=[^\n])/g, `\n${indent}`);
      return `${marker}${box}${text}${item.nextSibling ? '\n' : ''}`;
    }
  });

  service.addRule('list', {
    filter: ['ul', 'ol'],
    replacement: (content, node) => (isInItem(node) && !node.nextSibling ? `\n${content}\n` : `\n\n${content}\n\n`)
  });

  service.addRule('tableCell', {
    filter: ['th', 'td'],
    replacement: (content, node) => {
      const text = content.trim().replace(/\s*\n\s*/g, '<br>').replace(/\|/g, '\\|');
      const span = Number((node as HTMLElement).getAttribute('colspan')) || 1;
      return ` ${text} |${'  |'.repeat(span - 1)}`;
    }
  });

  service.addRule('tableRow', {
    filter: 'tr',
    replacement: (content, node) => {
      const table = closest(node, ['TABLE']) as HTMLElement | null;
      const isFirst = table?.getElementsByTagName('tr')[0] === node;
      return `|${content}\n${isFirst ? `${delimiterRow(node as HTMLElement)}\n` : ''}`;
    }
  });

  service.addRule('tableSection', {
    filter: ['thead', 'tbody', 'tfoot'],
    replacement: (content) => `${content}\n`
  });

  service.addRule('table', {
    filter: 'table',
    replacement: (content) => `\n\n${content.trim().replace(/\n+/g, '\n')}\n\n`
  });

  service.addRule('media', {
    filter: ['video', 'audio'],
    replacement: (_content, node) => {
      const media = (node as HTMLElement).cloneNode(false) as HTMLElement;
      return `\n\n${media.outerHTML}\n\n`;
    }
  });

  service.remove(['style', 'script', 'title', 'colgroup' as keyof HTMLElementTagNameMap]);
  return service;
}

/** Markdown tables always have a header, which is separated by a row with the alignment of each column. */
function delimiterRow(row: HTMLElement): string {
  const cells = (Array.from(row.childNodes) as HTMLElement[]).filter((cell) => ['TH', 'TD'].includes(cell.nodeName));
  const columns = cells.flatMap((cell) => {
    const align = /text-align:\s*(\w+)/.exec(cell.getAttribute('style') ?? '')?.[1] ?? cell.getAttribute('align');
    const delimiter = align === 'center' ? ':---:' : align === 'right' ? '---:' : align === 'left' ? ':---' : '---';
    return Array<string>(Number(cell.getAttribute('colspan')) || 1).fill(delimiter);
  });
  return `| ${columns.join(' | ')} |`;
}

/** Whether a node is directly in a list item. The editor puts the content of a task in a `<div>`. */
function isInItem(node: Node): boolean {
  const parent = node.parentElement;
  return parent?.nodeName === 'LI' || !!parent?.parentElement?.hasAttribute('data-checked');
}

function closest(node: Node, names: string[]): Node | null {
  let current: Node | null = node;
  while (current && !names.includes(current.nodeName)) current = current.parentNode;
  return current;
}

/** Whether there is anything after a line break in its block, as a break at the end of one isn't shown. */
function hasContentAfter(node: Node): boolean {
  const blocks = ['P', 'LI', 'DIV', 'BLOCKQUOTE', 'BODY'];
  for (let current: Node | null = node; current && !blocks.includes(current.nodeName); current = current.parentNode) {
    for (let next = current.nextSibling; next; next = next.nextSibling) {
      if (next.textContent?.trim() || next.nodeName === 'IMG') return true;
    }
  }
  return false;
}

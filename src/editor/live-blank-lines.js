import { markdownLanguage } from '@codemirror/lang-markdown';

const blank = '<p data-block="0"></p>';

// Markdown has no node for an extra paragraph break. Ask Lute where the
// gaps between top-level blocks land, without splitting lists or fences.
// Only accept a mapping if removing the probes gives exactly the normal DOM.
function withGaps(text, html, render) {
  if (!/\n(?:[ \t]*\n){2}/.test(text)) return html;
  const marker = 'SujianGap' + crypto.randomUUID().replaceAll('-', '');
  let marked = '';
  let start = 0;
  const counts = [];
  for (let node = markdownLanguage.parser.parse(text).topNode.firstChild; node; node = node.nextSibling) {
    const next = node.nextSibling;
    if (!next) break;
    const gap = text.slice(node.to, next.from);
    const count = gap.split('\n').length - 3;
    if (count <= 0 || gap.trim()) continue;
    counts.push(count);
    const lineStart = text.lastIndexOf('\n', next.from - 1) + 1;
    marked += text.slice(start, lineStart) + marker + '\n\n';
    start = lineStart;
  }
  if (!counts.length) return html;
  const parts = render(marked + text.slice(start)).split('<p data-block="0">' + marker + '</p>');
  if (parts.length !== counts.length + 1 || parts.join('') !== html) return html;
  return parts.map((part, i) => part + blank.repeat(counts[i] ?? 0)).join('');
}

export function preserveLiveBlankLines(lute) {
  const render = lute.Md2VditorIRDOM.bind(lute);
  const convert = lute.VditorIRDOM2Md.bind(lute);
  lute.Md2VditorIRDOM = markdown => {
    const text = markdown.replaceAll('\r\n', '\n');
    const html = render(markdown);
    const leading = text.match(/^(?:[ \t]*\n)*/)[0].split('\n').length - 1;
    if (!html && !text.trim()) return blank.repeat(leading);
    // A single terminal newline ends the last block, not an empty paragraph.
    const trailing = text.trimEnd().length;
    const extra = Math.max(0, text.slice(trailing).split('\n').length - 2);
    return blank.repeat(leading) + withGaps(text, html, render) + blank.repeat(extra);
  };
  lute.VditorIRDOM2Md = html => {
    if (!html) return '';
    // Vditor uses both an empty p and a p with a caret placeholder. Lute
    // otherwise drops edge paragraphs and counts a placeholder twice.
    let leading = 0;
    let trailing = 0;
    let last = 0;
    const normalized = html.replace(/<p\b[^>]*>(?:<wbr>|\u200b)?(?:<br>)?<\/p>/g, (p, offset) => {
      if (offset === last && !trailing) leading++;
      else trailing = offset === last ? trailing + 1 : 1;
      last = offset + p.length;
      return blank;
    });
    if (leading && !trailing && last === html.length) return '\n'.repeat(leading);
    return '\n'.repeat(leading) + convert(normalized) + '\n'.repeat(last === html.length ? trailing : 0);
  };
}

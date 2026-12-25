/**
 * Word equations (OMML, `<m:oMath>`) → MathML, which every current browser renders
 * natively (MathML Core). mammoth drops equations, so word-import.ts swaps each one
 * for a placeholder before conversion and puts the MathML back afterwards (DEC-084).
 *
 * Covers what clinical texts use: runs, fractions, scripts, radicals, delimiters,
 * n-ary operators (∑ ∫), functions, limits, accents/bars, matrices and equation
 * arrays. Unknown elements keep their content, so no text is ever lost.
 */

interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text?: string;
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (_, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e.toLowerCase()]!,
  );
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Small XML reader for one equation fragment (well-formed Office XML, no DTDs). */
export function parseXml(xml: string): XmlNode {
  const root: XmlNode = { name: '#root', attrs: {}, children: [] };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const top = stack[stack.length - 1]!;
    if (m[5] !== undefined) {
      top.children.push({ name: '#text', attrs: {}, children: [], text: decode(m[5]) });
      continue;
    }
    if (!m[2]) continue;
    if (m[1]) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of (m[3] ?? '').matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]!] = decode(a[2] ?? a[3] ?? '');
    const node: XmlNode = { name: m[2], attrs, children: [] };
    top.children.push(node);
    if (!m[4]) stack.push(node);
  }
  return root;
}

const child = (n: XmlNode | undefined, name: string) => n?.children.find((c) => c.name === name);
const val = (n: XmlNode | undefined, prop: string, name: string) => child(child(n, prop), name)?.attrs['m:val'];
const isProp = (name: string) => name.endsWith('Pr') || name.startsWith('w:');

/** Splits run text into MathML tokens: numbers, identifiers, operators. */
function tokens(text: string, plain: boolean): string {
  let out = '';
  for (const m of text.matchAll(/(\d+(?:[.,]\d+)*)|([\p{L}\p{M}]+)|(\s+)|(.)/gu)) {
    if (m[1]) out += `<mn>${esc(m[1])}</mn>`;
    else if (m[2]) {
      // Multi-letter words (sin, log, Na) are one identifier; single letters are italic by default.
      out += plain && m[2].length === 1 ? `<mi mathvariant="normal">${esc(m[2])}</mi>` : `<mi>${esc(m[2])}</mi>`;
    } else if (m[3]) continue;
    else out += `<mo>${esc(m[4]!)}</mo>`;
  }
  return out;
}

const textOf = (n: XmlNode): string => (n.name === '#text' ? (n.text ?? '') : n.children.map(textOf).join(''));
const row = (n: XmlNode | undefined) => {
  const inner = n ? n.children.map(convert).join('') : '';
  return `<mrow>${inner}</mrow>`;
};
const mo = (c: string, extra = '') => `<mo${extra}>${esc(c)}</mo>`;

function convert(n: XmlNode): string {
  if (n.name === '#text' || isProp(n.name)) return '';
  switch (n.name) {
    case 'm:r': {
      const t = n.children.filter((c) => c.name === 'm:t').map(textOf).join('');
      const plain = val(n, 'm:rPr', 'm:sty') === 'p' || child(child(n, 'm:rPr'), 'm:nor') !== undefined;
      return tokens(t, plain);
    }
    case 'm:f': {
      const type = val(n, 'm:fPr', 'm:type');
      if (type === 'lin') return `<mrow>${row(child(n, 'm:num'))}${mo('/')}${row(child(n, 'm:den'))}</mrow>`;
      const thickness = type === 'noBar' ? ' linethickness="0"' : '';
      return `<mfrac${thickness}>${row(child(n, 'm:num'))}${row(child(n, 'm:den'))}</mfrac>`;
    }
    case 'm:sSup':
      return `<msup>${row(child(n, 'm:e'))}${row(child(n, 'm:sup'))}</msup>`;
    case 'm:sSub':
      return `<msub>${row(child(n, 'm:e'))}${row(child(n, 'm:sub'))}</msub>`;
    case 'm:sSubSup':
      return `<msubsup>${row(child(n, 'm:e'))}${row(child(n, 'm:sub'))}${row(child(n, 'm:sup'))}</msubsup>`;
    case 'm:sPre':
      return `<mmultiscripts>${row(child(n, 'm:e'))}<mprescripts></mprescripts>${row(child(n, 'm:sub'))}${row(child(n, 'm:sup'))}</mmultiscripts>`;
    case 'm:rad': {
      const deg = child(n, 'm:deg');
      const hidden = val(n, 'm:radPr', 'm:degHide');
      if (!deg || deg.children.length === 0 || hidden === '1' || hidden === 'on' || hidden === 'true') return `<msqrt>${row(child(n, 'm:e'))}</msqrt>`;
      return `<mroot>${row(child(n, 'm:e'))}${row(deg)}</mroot>`;
    }
    case 'm:d': {
      const beg = val(n, 'm:dPr', 'm:begChr') ?? '(';
      const end = val(n, 'm:dPr', 'm:endChr') ?? ')';
      const sep = val(n, 'm:dPr', 'm:sepChr') ?? '|';
      const parts = n.children.filter((c) => c.name === 'm:e').map(row);
      return `<mrow>${beg ? mo(beg, ' fence="true"') : ''}${parts.join(mo(sep, ' separator="true"'))}${end ? mo(end, ' fence="true"') : ''}</mrow>`;
    }
    case 'm:nary': {
      const chr = val(n, 'm:naryPr', 'm:chr') ?? '∫';
      const under = val(n, 'm:naryPr', 'm:limLoc') === 'undOvr';
      const sub = child(n, 'm:sub');
      const sup = child(n, 'm:sup');
      const hasSub = !!sub && sub.children.some((c) => !isProp(c.name)) && val(n, 'm:naryPr', 'm:subHide') !== '1';
      const hasSup = !!sup && sup.children.some((c) => !isProp(c.name)) && val(n, 'm:naryPr', 'm:supHide') !== '1';
      const op = mo(chr, ' largeop="true"');
      let head = op;
      if (hasSub && hasSup) head = under ? `<munderover>${op}${row(sub)}${row(sup)}</munderover>` : `<msubsup>${op}${row(sub)}${row(sup)}</msubsup>`;
      else if (hasSub) head = under ? `<munder>${op}${row(sub)}</munder>` : `<msub>${op}${row(sub)}</msub>`;
      else if (hasSup) head = under ? `<mover>${op}${row(sup)}</mover>` : `<msup>${op}${row(sup)}</msup>`;
      return `<mrow>${head}${row(child(n, 'm:e'))}</mrow>`;
    }
    case 'm:func':
      return `<mrow>${row(child(n, 'm:fName'))}<mo>&#x2061;</mo>${row(child(n, 'm:e'))}</mrow>`;
    case 'm:limLow':
      return `<munder>${row(child(n, 'm:e'))}${row(child(n, 'm:lim'))}</munder>`;
    case 'm:limUpp':
      return `<mover>${row(child(n, 'm:e'))}${row(child(n, 'm:lim'))}</mover>`;
    case 'm:acc':
      return `<mover accent="true">${row(child(n, 'm:e'))}${mo(val(n, 'm:accPr', 'm:chr') ?? '\u0302')}</mover>`;
    case 'm:bar':
      return val(n, 'm:barPr', 'm:pos') === 'top'
        ? `<mover accent="true">${row(child(n, 'm:e'))}${mo('\u00AF')}</mover>`
        : `<munder>${row(child(n, 'm:e'))}${mo('\u0332')}</munder>`;
    case 'm:groupChr': {
      const chr = val(n, 'm:groupChrPr', 'm:chr') ?? '\u23DF';
      return val(n, 'm:groupChrPr', 'm:pos') === 'top' ? `<mover>${row(child(n, 'm:e'))}${mo(chr)}</mover>` : `<munder>${row(child(n, 'm:e'))}${mo(chr)}</munder>`;
    }
    case 'm:m':
      return `<mtable>${n.children
        .filter((c) => c.name === 'm:mr')
        .map((r) => `<mtr>${r.children.filter((c) => c.name === 'm:e').map((e) => `<mtd>${row(e)}</mtd>`).join('')}</mtr>`)
        .join('')}</mtable>`;
    case 'm:eqArr':
      return `<mtable>${n.children
        .filter((c) => c.name === 'm:e')
        .map((e) => `<mtr><mtd>${row(e)}</mtd></mtr>`)
        .join('')}</mtable>`;
    default:
      // m:e, m:num, m:box, m:borderBox, m:phant, m:oMath and anything unknown: keep the content.
      return n.children.map(convert).join('');
  }
}

/** Linear text of an equation, for alttext (screen readers) and search. */
export function ommlText(xml: string): string {
  const tNodes: string[] = [];
  const walk = (n: XmlNode) => {
    if (n.name === 'm:t') tNodes.push(textOf(n));
    else n.children.forEach(walk);
  };
  walk(parseXml(xml));
  return tNodes.join(' ').replace(/\s+/g, ' ').trim();
}

/** One `<m:oMath>` or `<m:oMathPara>` fragment → a `<math>` element. */
export function ommlToMathml(xml: string): string {
  const root = parseXml(xml);
  const top = root.children.find((c) => c.name === 'm:oMathPara' || c.name === 'm:oMath');
  if (!top) return '';
  const display = top.name === 'm:oMathPara';
  const maths = display ? top.children.filter((c) => c.name === 'm:oMath') : [top];
  const body = maths.length > 1 ? `<mtable>${maths.map((m) => `<mtr><mtd><mrow>${convert(m)}</mrow></mtd></mtr>`).join('')}</mtable>` : `<mrow>${convert(maths[0] ?? top)}</mrow>`;
  const alt = esc(ommlText(xml)).slice(0, 500);
  return `<math${display ? ' display="block"' : ''} dir="ltr" alttext="${alt}">${body}</math>`;
}

/** Placeholder text that survives mammoth's conversion unchanged. */
export const mathPlaceholder = (i: number) => `\u27E6MATH${i}\u27E7`;
const PLACEHOLDER = /\u27E6MATH(\d+)\u27E7/g;

/**
 * Replaces every equation in word/document.xml with a placeholder run and returns
 * the MathML for each, in order. `<m:oMathPara>` (display) is handled before
 * inline `<m:oMath>`, so equations inside it are not counted twice.
 */
export function extractEquations(documentXml: string): { xml: string; maths: string[] } {
  const maths: string[] = [];
  const run = (i: number) => `<w:r><w:t xml:space="preserve">${mathPlaceholder(i)}</w:t></w:r>`;
  let xml = documentXml.replace(/<m:oMathPara\b[\s\S]*?<\/m:oMathPara>/g, (frag) => run(maths.push(ommlToMathml(frag)) - 1));
  xml = xml.replace(/<m:oMath\b[\s\S]*?<\/m:oMath>/g, (frag) => run(maths.push(ommlToMathml(frag)) - 1));
  return { xml, maths };
}

/** Puts the MathML back where mammoth left the placeholders. */
export function restoreEquations(html: string, maths: string[]): string {
  return html.replace(PLACEHOLDER, (_, i: string) => maths[Number(i)] ?? '');
}

/* eslint-disable no-magic-numbers */
import { patterns } from './patterns';
import { quantifierToText } from './quantifierToText';

/* ------------------------------------------------------------------ */
/* Tiny regex parser (covers the everyday syntax: literals, escapes,   */
/* classes, groups, alternation, anchors, quantifiers, backrefs).      */
/* ------------------------------------------------------------------ */

type Quant = { min: number; max: number | undefined; lazy: boolean };

type Node =
  | { t: 'lit'; ch: string; q?: Quant }
  | { t: 'esc'; raw: string; q?: Quant }
  | { t: 'class'; body: string; neg: boolean; q?: Quant }
  | { t: 'dot'; q?: Quant }
  | { t: 'ref'; label: string; q?: Quant }
  | { t: 'anchor'; raw: string }
  | { t: 'group'; kind: string; alts: Node[][]; q?: Quant };

const ESCAPES: Record<string, [string, string]> = {
  d: ['digit', 'digits'],
  D: ['non-digit', 'non-digits'],
  w: ['word character', 'word characters'],
  W: ['non-word character', 'non-word characters'],
  s: ['whitespace character', 'whitespace characters'],
  S: ['non-whitespace character', 'non-whitespace characters'],
  n: ['newline', 'newlines'],
  t: ['tab', 'tabs'],
  r: ['carriage return', 'carriage returns'],
  v: ['vertical tab', 'vertical tabs'],
  f: ['form feed', 'form feeds'],
  '0': ['null character', 'null characters'],
};

const GROUPS: Record<string, string> = {
  '?:': 'non-capturing group',
  '?=': 'lookahead (must be followed by)',
  '?!': 'negative lookahead (must NOT be followed by)',
  '?<=': 'lookbehind (must be preceded by)',
  '?<!': 'negative lookbehind (must NOT be preceded by)',
};

const FLAG_TEXT: Record<string, string> = {
  i: 'case-insensitive',
  g: 'global',
  m: 'multiline (^ and $ match at line boundaries)',
  s: 'dot also matches newlines',
  u: 'unicode',
  v: 'unicode sets',
  y: 'sticky',
  d: 'match indices',
};

function parse(src: string): Node[][] {
  let i = 0;

  const readQuant = (): Quant | undefined => {
    const c = src[i];
    let q: Quant | undefined;
    if (c === '*') q = { min: 0, max: undefined, lazy: false };
    else if (c === '+') q = { min: 1, max: undefined, lazy: false };
    else if (c === '?') q = { min: 0, max: 1, lazy: false };
    else if (c === '{') {
      const m = /^\{(\d+)(?:(,)(\d*))?\}/.exec(src.slice(i));
      if (!m) return undefined;
      const min = Number(m[1]);
      const max = m[2] ? (m[3] === '' ? undefined : Number(m[3])) : min;
      i += m[0].length;
      q = { min, max, lazy: false };
      if (src[i] === '?') {
        q.lazy = true;
        i++;
      }
      return q;
    } else return undefined;
    i++;
    if (src[i] === '?') {
      q.lazy = true;
      i++;
    }
    return q;
  };

  const parseAlts = (): Node[][] => {
    const alts: Node[][] = [[]];
    const cur = () => alts[alts.length - 1];

    while (i < src.length && src[i] !== ')') {
      const c = src[i];
      let node: Node | undefined;

      if (c === '|') {
        alts.push([]);
        i++;
        continue;
      }

      if (c === '(') {
        i++;
        let kind = 'group';
        const named = /^\?<([A-Za-z_$][\w$]*)>/.exec(src.slice(i));
        if (named) {
          kind = `group named "${named[1]}"`;
          i += named[0].length;
        } else {
          for (const k of ['?<=', '?<!', '?:', '?=', '?!']) {
            if (src.startsWith(k, i)) {
              kind = GROUPS[k];
              i += k.length;
              break;
            }
          }
        }
        const inner = parseAlts();
        if (src[i] === ')') i++;
        node = { t: 'group', kind, alts: inner };
      } else if (c === '[') {
        i++;
        const neg = src[i] === '^';
        if (neg) i++;
        let body = '';
        // a leading "]" is a literal member
        if (src[i] === ']') {
          body += src[i++];
        }
        while (i < src.length && src[i] !== ']') {
          if (src[i] === '\\' && i + 1 < src.length) body += src[i++];
          body += src[i++];
        }
        i++; // closing ]
        node = { t: 'class', body, neg };
      } else if (c === '.') {
        i++;
        node = { t: 'dot' };
      } else if (c === '^' || c === '$') {
        i++;
        cur().push({ t: 'anchor', raw: c });
        continue;
      } else if (c === '\\' && i + 1 < src.length) {
        const e = src[i + 1];
        i += 2;
        if (e === 'b' || e === 'B') {
          cur().push({ t: 'anchor', raw: `\\${e}` });
          continue;
        } else if (ESCAPES[e] && !(e === '0' && /\d/.test(src[i] ?? ''))) {
          node = { t: 'esc', raw: e };
        } else if (/[1-9]/.test(e)) {
          let digits = e;
          while (/\d/.test(src[i] ?? '')) digits += src[i++];
          node = { t: 'ref', label: `group ${digits}` };
        } else if (e === 'k' && src[i] === '<') {
          const end = src.indexOf('>', i);
          const name = src.slice(i + 1, end);
          i = end + 1;
          node = { t: 'ref', label: `group "${name}"` };
        } else if (e === 'x' && /^[0-9a-fA-F]{2}/.test(src.slice(i))) {
          node = {
            t: 'lit',
            ch: String.fromCharCode(parseInt(src.slice(i, i + 2), 16)),
          };
          i += 2;
        } else if (e === 'u' && /^[0-9a-fA-F]{4}/.test(src.slice(i))) {
          node = {
            t: 'lit',
            ch: String.fromCharCode(parseInt(src.slice(i, i + 4), 16)),
          };
          i += 4;
        } else {
          node = { t: 'lit', ch: e };
        }
      } else {
        i++;
        node = { t: 'lit', ch: c };
      }

      const q = readQuant();
      if (q) (node as { q?: Quant }).q = q;
      cur().push(node);
    }
    return alts;
  };

  const out = parseAlts();
  // Unbalanced ")" can't occur in a valid RegExp, so nothing is left over.
  return out;
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function describeClass(body: string): string {
  const parts: string[] = [];
  let k = 0;
  const readChar = (): string => {
    if (body[k] === '\\' && k + 1 < body.length) {
      const e = body[k + 1];
      k += 2;
      return `\\${e}`;
    }
    return body[k++];
  };

  while (k < body.length) {
    const a = readChar();
    if (body[k] === '-' && k + 1 < body.length) {
      k++;
      const b = readChar();
      const range = `${a}-${b}`;
      if (range === 'a-z') parts.push('lowercase letters');
      else if (range === 'A-Z') parts.push('uppercase letters');
      else if (range === '0-9') parts.push('digits');
      else parts.push(`"${a}" to "${b}"`);
      continue;
    }
    if (a.length === 2 && a[0] === '\\') {
      const [, e] = a;
      parts.push(ESCAPES[e] ? ESCAPES[e][1] : `"${e}"`);
    } else {
      parts.push(`"${a}"`);
    }
  }
  return parts.join(', ');
}

function qualify(q: Quant | undefined, item: string): string {
  if (!q) return item;
  const kind =
    q.min === 0 && q.max === undefined
      ? '*'
      : q.min === 1 && q.max === undefined
        ? '+'
        : q.min === 0 && q.max === 1
          ? '?'
          : 'Range';
  let text = quantifierToText(kind, q.min, q.max, item);
  if (q.lazy) text += ' (as few as possible)';
  return text;
}

const isPlural = (q?: Quant): boolean => !!q && (q.max === undefined || q.max > 1);

function itemText(node: Node): string {
  const plural = 'q' in node && isPlural(node.q);
  switch (node.t) {
    case 'esc': {
      const [one, many] = ESCAPES[node.raw];
      return plural ? many : one;
    }
    case 'dot':
      return plural
        ? 'characters (any except newline)'
        : 'character (any except newline)';
    case 'class': {
      const list = describeClass(node.body);
      const noun = plural ? 'characters' : 'character';
      return node.neg ? `${noun} not in [${list}]` : `${noun} from [${list}]`;
    }
    case 'lit':
      return `"${node.ch}"`;
    case 'ref':
      return `a repeat of ${node.label}`;
    default:
      return '';
  }
}

function renderNodes(nodes: Node[], indent: string, lines: string[]): void {
  for (let n = 0; n < nodes.length; n++) {
    const node = nodes[n];

    // Merge runs of plain literal characters: "hello"
    if (node.t === 'lit' && !node.q) {
      let text = node.ch;
      while (n + 1 < nodes.length) {
        const next = nodes[n + 1];
        if (next.t === 'lit' && !next.q) {
          text += next.ch;
          n++;
        } else break;
      }
      lines.push(`${indent}- the literal "${text}"`);
      continue;
    }

    if (node.t === 'anchor') {
      const text =
        node.raw === '^'
          ? 'the start of the string'
          : node.raw === '$'
            ? 'the end of the string'
            : node.raw === '\\b'
              ? 'a word boundary'
              : 'a non-word-boundary';
      lines.push(`${indent}- ${text}`);
      continue;
    }

    if (node.t === 'group') {
      const header = node.q ? qualify(node.q, node.kind) : `a ${node.kind}`;
      lines.push(`${indent}- ${header} containing:`);
      renderAlts(node.alts, `${indent}  `, lines);
      continue;
    }

    const item = itemText(node);
    lines.push(
      `${indent}- ${node.q ? qualify(node.q, item) : singleText(node, item)}`,
    );
  }
}

function singleText(node: Node, item: string): string {
  if (node.t === 'ref') return item;
  return `a single ${item}`;
}

function renderAlts(alts: Node[][], indent: string, lines: string[]): void {
  if (alts.length === 1) {
    renderNodes(alts[0], indent, lines);
    return;
  }
  lines.push(`${indent}- one of these options:`);
  alts.forEach((alt, idx) => {
    lines.push(`${indent}  - option ${idx + 1}:`);
    if (alt.length === 0) lines.push(`${indent}    - (nothing)`);
    else renderNodes(alt, `${indent}    `, lines);
  });
}

/**
 * Walks a regex (or its source) and returns a human‑friendly explanation.
 */
export function walkRegexAST(pattern: string | RegExp): string {
  // 0) Normalize string "/…/flags" into RegExp, or use the RegExp directly
  let inputRegex: RegExp;
  if (typeof pattern === 'string') {
    const parts = pattern.trim().match(/^\/(.+)\/([dgimsuvy]*)$/);
    inputRegex = parts ? new RegExp(parts[1], parts[2]) : new RegExp(pattern);
  } else {
    inputRegex = pattern;
  }

  const src = inputRegex.source;

  // 1) Special‑case exactly N digits: /^\d{N}$/ → "exactly N digits"
  const exactDigits = /^\^\\d\{(\d+)\}\$$/.exec(src);
  if (exactDigits) {
    const n = Number(exactDigits[1]);
    const word = n === 5 ? 'five' : String(n);
    return `This pattern:\n- exactly ${word} digits`;
  }

  // 2) Built‑in quick matches (ignore flags)
  for (const { regex, description } of patterns) {
    if (regex.source === src) {
      return `This pattern:\n- ${description}`;
    }
  }

  // 3) Fallback: parse and describe
  const alts = parse(src);
  const lines: string[] = [];

  if (alts.length === 1) {
    const nodes = [...alts[0]];
    const [first] = nodes;
    const startAnchored = first?.t === 'anchor' && first.raw === '^';
    if (startAnchored) nodes.shift();
    const last = nodes[nodes.length - 1];
    const endAnchored = last?.t === 'anchor' && last.raw === '$';
    if (endAnchored) nodes.pop();

    if (startAnchored && endAnchored) {
      lines.push('- must match the **entire** string');
    } else if (startAnchored) {
      lines.push('- must start at the beginning of the string');
    } else if (endAnchored) {
      lines.push('- must end at the end of the string');
    }
    renderNodes(nodes, '', lines);
  } else {
    renderAlts(alts, '', lines);
  }

  if (inputRegex.flags) {
    const names = [...inputRegex.flags].map((f) => FLAG_TEXT[f] ?? f);
    lines.push(`- flags: ${names.join(', ')}`);
  }

  return `This pattern:\n${lines.join('\n')}`;
}

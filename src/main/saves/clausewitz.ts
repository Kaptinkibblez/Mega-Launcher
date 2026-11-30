/**
 * A tolerant parser for Paradox "Clausewitz" plaintext (key=value / { blocks }).
 *
 * Saves are large (EU4 gamestates reach 100MB+), so the parser is designed for
 * targeted reads: `indexBlock` walks one level of a block and records where each
 * value lives without materializing it, and `parseAt` builds a tree for just the
 * piece we care about (e.g. the player's country).
 *
 * Quirks handled: duplicate keys, arrays mixed with objects, `key{` without `=`,
 * comparison operators, tagged blocks like `rgb { 1 2 3 }`, comments, and the
 * occasional unbalanced closing brace that real saves contain.
 */

export type CwValue = string | CwBlock;

export interface CwEntry {
  key: string | null; // null for array items
  op: string;
  value: CwValue;
}

export interface CwBlock {
  kind: 'block';
  tag?: string; // rgb / hsv / LIST …
  entries: CwEntry[];
}

const enum T {
  Open,
  Close,
  Op,
  Scalar,
  Quoted,
  End,
}

interface Tok {
  t: T;
  v: string;
  start: number;
  end: number;
}

const TAGGED = new Set(['rgb', 'hsv', 'hsv360', 'hex', 'LIST']);

function isWs(c: number) {
  return c === 32 || c === 9 || c === 10 || c === 13 || c === 0xfeff;
}

function isDelimiter(c: number) {
  // whitespace { } = " < > # !
  return isWs(c) || c === 123 || c === 125 || c === 61 || c === 34 || c === 60 || c === 62 || c === 35;
}

export class Lexer {
  pos: number;
  private peeked: Tok | null = null;

  constructor(
    readonly s: string,
    start = 0,
    readonly limit = s.length,
  ) {
    this.pos = start;
  }

  private skipTrivia() {
    const s = this.s;
    while (this.pos < this.limit) {
      const c = s.charCodeAt(this.pos);
      if (isWs(c)) {
        this.pos++;
      } else if (c === 35) {
        // # comment
        const nl = s.indexOf('\n', this.pos);
        this.pos = nl < 0 || nl > this.limit ? this.limit : nl + 1;
      } else break;
    }
  }

  peek(): Tok {
    if (!this.peeked) this.peeked = this.read();
    return this.peeked;
  }

  next(): Tok {
    if (this.peeked) {
      const p = this.peeked;
      this.peeked = null;
      return p;
    }
    return this.read();
  }

  private read(): Tok {
    this.skipTrivia();
    const s = this.s;
    const start = this.pos;
    if (start >= this.limit) return { t: T.End, v: '', start, end: start };
    const c = s.charCodeAt(start);
    if (c === 123) {
      this.pos++;
      return { t: T.Open, v: '{', start, end: this.pos };
    }
    if (c === 125) {
      this.pos++;
      return { t: T.Close, v: '}', start, end: this.pos };
    }
    if (c === 61 || c === 60 || c === 62 || ((c === 33 || c === 63) && s.charCodeAt(start + 1) === 61)) {
      // = == < <= > >= != ?=
      let end = start + 1;
      if (s.charCodeAt(end) === 61) end++;
      this.pos = end;
      return { t: T.Op, v: s.slice(start, end), start, end };
    }
    if (c === 34) {
      // quoted string
      let i = start + 1;
      let hasEscape = false;
      while (i < this.limit) {
        const ch = s.charCodeAt(i);
        if (ch === 92) {
          hasEscape = true;
          i += 2;
          continue;
        }
        if (ch === 34) break;
        i++;
      }
      let v = s.slice(start + 1, Math.min(i, this.limit));
      if (hasEscape) v = v.replace(/\\(.)/g, '$1');
      this.pos = Math.min(i + 1, this.limit);
      return { t: T.Quoted, v, start, end: this.pos };
    }
    let i = start;
    while (i < this.limit && !isDelimiter(s.charCodeAt(i))) i++;
    if (i === start) {
      // lone unexpected char (e.g. '!' not followed by '='): consume it as a scalar
      i = start + 1;
    }
    this.pos = i;
    return { t: T.Scalar, v: s.slice(start, i), start, end: i };
  }

  /** Skip a block whose `{` has already been consumed, using a raw brace counter (fast path). */
  skipBlockBody(): number {
    const s = this.s;
    let depth = 1;
    let i = this.pos;
    const lim = this.limit;
    while (i < lim) {
      const c = s.charCodeAt(i);
      if (c === 123) depth++;
      else if (c === 125) {
        depth--;
        if (depth === 0) {
          this.pos = i + 1;
          return this.pos;
        }
      } else if (c === 34) {
        i++;
        while (i < lim) {
          const q = s.charCodeAt(i);
          if (q === 92) i++;
          else if (q === 34) break;
          i++;
        }
      } else if (c === 35) {
        const nl = s.indexOf('\n', i);
        i = nl < 0 ? lim : nl;
        continue;
      }
      i++;
    }
    this.pos = lim;
    return lim;
  }
}

/** Parse the contents of a block (after `{`, up to and including the matching `}`) — or a whole file at top level. */
function parseBody(lx: Lexer, topLevel: boolean, tag?: string): CwBlock {
  const entries: CwEntry[] = [];
  for (;;) {
    const tok = lx.next();
    if (tok.t === T.End) break;
    if (tok.t === T.Close) {
      if (topLevel) continue; // unbalanced brace in real saves — ignore
      break;
    }
    if (tok.t === T.Open) {
      entries.push({ key: null, op: '', value: parseBody(lx, false) });
      continue;
    }
    if (tok.t === T.Op) continue; // stray operator
    // scalar or quoted
    const nxt = lx.peek();
    if (nxt.t === T.Op) {
      lx.next();
      entries.push({ key: tok.v, op: nxt.v, value: parseValue(lx) });
    } else if (nxt.t === T.Open && tok.t === T.Scalar) {
      // `key{ … }` without '=' (seen in some EU4 saves)
      lx.next();
      entries.push({ key: tok.v, op: '=', value: parseBody(lx, false) });
    } else {
      entries.push({ key: null, op: '', value: tok.v });
    }
  }
  return { kind: 'block', tag, entries };
}

function parseValue(lx: Lexer): CwValue {
  const tok = lx.next();
  if (tok.t === T.Open) return parseBody(lx, false);
  if (tok.t === T.Scalar && TAGGED.has(tok.v) && lx.peek().t === T.Open) {
    lx.next();
    return parseBody(lx, false, tok.v);
  }
  if (tok.t === T.Scalar || tok.t === T.Quoted) return tok.v;
  // `key = }` or EOF — treat as empty
  return '';
}

export function parse(text: string, start = 0, end = text.length): CwBlock {
  return parseBody(new Lexer(text, start, end), true);
}

/** Parse a single value starting at `start` (a `{` block or a scalar). */
export function parseAt(text: string, start: number, end = text.length): CwValue {
  return parseValue(new Lexer(text, start, end));
}

export interface IndexedEntry {
  key: string | null;
  /** Offset where the value starts (the `{` for blocks). */
  valueStart: number;
  valueEnd: number;
  isBlock: boolean;
  /** Scalar value (only for non-block entries). */
  scalar?: string;
}

/**
 * Walk one level of entries without building trees. `start` is the offset just after a block's
 * opening brace (or 0 for the whole file); scanning stops at the matching `}`.
 */
export function indexBlock(text: string, start = 0, end = text.length, topLevel = start === 0): IndexedEntry[] {
  const lx = new Lexer(text, start, end);
  const out: IndexedEntry[] = [];
  for (;;) {
    const tok = lx.next();
    if (tok.t === T.End) break;
    if (tok.t === T.Close) {
      if (topLevel) continue;
      break;
    }
    if (tok.t === T.Open) {
      const vs = tok.start;
      lx.skipBlockBody();
      out.push({ key: null, valueStart: vs, valueEnd: lx.pos, isBlock: true });
      continue;
    }
    if (tok.t === T.Op) continue;
    const nxt = lx.peek();
    let hasOp = false;
    if (nxt.t === T.Op) {
      lx.next();
      hasOp = true;
    }
    if (!hasOp && !(nxt.t === T.Open && tok.t === T.Scalar)) {
      out.push({ key: null, valueStart: tok.start, valueEnd: tok.end, isBlock: false, scalar: tok.v });
      continue;
    }
    let v = lx.next();
    if (v.t === T.Scalar && TAGGED.has(v.v) && lx.peek().t === T.Open) v = lx.next();
    if (v.t === T.Open) {
      lx.skipBlockBody();
      out.push({ key: tok.v, valueStart: v.start, valueEnd: lx.pos, isBlock: true });
    } else if (v.t === T.Scalar || v.t === T.Quoted) {
      out.push({ key: tok.v, valueStart: v.start, valueEnd: v.end, isBlock: false, scalar: v.v });
    } else if (v.t === T.Close) {
      // `key = }` — malformed; treat as empty and close the block
      out.push({ key: tok.v, valueStart: v.start, valueEnd: v.start, isBlock: false, scalar: '' });
      if (!topLevel) break;
    }
  }
  return out;
}

/** Index the children of a block entry previously returned by indexBlock. */
export function indexChildren(text: string, entry: IndexedEntry): IndexedEntry[] {
  if (!entry.isBlock) return [];
  return indexBlock(text, entry.valueStart + 1, entry.valueEnd, false);
}

export function findIndexed(entries: IndexedEntry[], key: string): IndexedEntry | undefined {
  return entries.find((e) => e.key === key);
}

export function findLastIndexed(entries: IndexedEntry[], key: string): IndexedEntry | undefined {
  for (let i = entries.length - 1; i >= 0; i--) if (entries[i].key === key) return entries[i];
  return undefined;
}

export function parseEntry(text: string, entry: IndexedEntry): CwValue {
  if (!entry.isBlock) return entry.scalar ?? '';
  return parseAt(text, entry.valueStart, entry.valueEnd);
}

// ---------------- tree helpers ----------------

export function isBlock(v: CwValue | undefined): v is CwBlock {
  return typeof v === 'object' && v !== null && v.kind === 'block';
}

export function get(b: CwValue | undefined, key: string): CwValue | undefined {
  if (!isBlock(b)) return undefined;
  for (const e of b.entries) if (e.key === key) return e.value;
  return undefined;
}

export function getAll(b: CwValue | undefined, key: string): CwValue[] {
  if (!isBlock(b)) return [];
  return b.entries.filter((e) => e.key === key).map((e) => e.value);
}

export function getPath(b: CwValue | undefined, ...keys: string[]): CwValue | undefined {
  let cur: CwValue | undefined = b;
  for (const k of keys) cur = get(cur, k);
  return cur;
}

export function str(v: CwValue | undefined): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

/**
 * Numeric value of an entry. If the value is itself a block (CK3 often wraps numbers,
 * e.g. `prestige={ currency=120.5 accumulated=900 }`), look for common inner keys.
 */
export function num(v: CwValue | undefined, inner: string[] = ['value', 'currency', 'current', 'accumulated']): number | undefined {
  if (typeof v === 'string') {
    if (v === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  }
  if (isBlock(v)) {
    for (const k of inner) {
      const n = num(get(v, k), []);
      if (n !== undefined) return n;
    }
  }
  return undefined;
}

/** Scalars of an array block (`{ 1 2 3 }`). */
export function items(v: CwValue | undefined): string[] {
  if (!isBlock(v)) return [];
  return v.entries.filter((e) => e.key === null && typeof e.value === 'string').map((e) => e.value as string);
}

/** Count direct children with the given key (e.g. regiments inside an army). */
export function countKey(v: CwValue | undefined, key: string): number {
  if (!isBlock(v)) return 0;
  let n = 0;
  for (const e of v.entries) if (e.key === key) n++;
  return n;
}

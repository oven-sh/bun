"use dough";
// Which lines of two texts differ: the algorithm of Myers, from both ends, with a bound on the work.

/** Lines from `aLo` up to `aHi` are replaced by those from `bLo` up to `bHi`. */
export class Hunk implements Value {
  constructor(
    readonly aLo: int,
    readonly aHi: int,
    readonly bLo: int,
    readonly bHi: int,
  ) {}

  get deleted(): int {
    return this.aHi - this.aLo;
  }

  get inserted(): int {
    return this.bHi - this.bLo;
  }
}

const NONE = -2;
const DEEPEST = 4096;

/** Where the shortest ways from the two corners meet, as `x * (b.length + 1) + y`, or -1 if that is too far. */
function middle(a: Int32Array, b: Int32Array): int {
  const n = a.length;
  const m = b.length;
  const delta = n - m;
  const most = Math.min((n + m + 1) >> 1, DEEPEST);
  const off = most + 1;
  const forward = new Int32Array(2 * most + 3).fill(NONE);
  const backward = new Int32Array(2 * most + 3).fill(NONE);
  forward[off + 1] = backward[off + 1] = 0;
  for (let d = 0; d <= most; d++) {
    const first = d > m ? -m + ((d - m) & 1) : -d;
    const last = d > n ? n - ((d - n) & 1) : d;
    for (let side = 0; side < 2; side++) {
      const v = side === 0 ? forward : backward;
      const other = side === 0 ? backward : forward;
      const meets = (delta & 1) !== side;
      for (let k = first; k <= last; k += 2) {
        let x = Math.min(Math.max(v[k + off - 1] + 1, v[k + off + 1]), n, m + k);
        if (x < 0) continue;
        if (side === 0) while (x < n && x - k < m && a[x] === b[x - k]) x++;
        else while (x < n && x - k < m && a[n - 1 - x] === b[m - 1 - x + k]) x++;
        v[k + off] = x;
        if (!meets || Math.abs(delta - k) > d - 1 + side) continue;
        const reached = other[delta - k + off];
        if (reached < 0 || x + reached < n) continue;
        return side === 0 ? x * (m + 1) + x - k : reached * (m + 1) + reached - delta + k;
      }
    }
  }
  return -1;
}

function markChanged(a: Int32Array, b: Int32Array, changedA: Uint8Array, changedB: Uint8Array): void {
  const boxes = [new Hunk(0, a.length, 0, b.length)];
  for (let box = boxes.pop(); box !== undefined; box = boxes.pop()) {
    let { aLo, aHi, bLo, bHi } = box;
    for (; aLo < aHi && bLo < bHi && a[aLo] === b[bLo]; bLo++) aLo++;
    for (; aLo < aHi && bLo < bHi && a[aHi - 1] === b[bHi - 1]; bHi--) aHi--;
    const at = aHi - aLo > 1 && bHi - bLo > 1 ? middle(a.subarray(aLo, aHi), b.subarray(bLo, bHi)) : -1;
    if (at >= 0) {
      const x = aLo + Math.trunc(at / (bHi - bLo + 1));
      const y = bLo + (at % (bHi - bLo + 1));
      boxes.push(new Hunk(aLo, x, bLo, y), new Hunk(x, aHi, y, bHi));
      continue;
    }
    changedA.fill(1, aLo, aHi);
    changedB.fill(1, bLo, bHi);
    const inB = aHi - aLo === 1 ? b.subarray(bLo, bHi).indexOf(a[aLo]) : -1;
    const inA = bHi - bLo === 1 ? a.subarray(aLo, aHi).indexOf(b[bLo]) : -1;
    if (inB >= 0) changedA[aLo] = changedB[bLo + inB] = 0;
    else if (inA >= 0) changedA[aLo + inA] = changedB[bLo] = 0;
  }
}

/** Marks what `other` does not have, and gives the rest. */
function shared(tokens: Int32Array, other: Int32Array, kinds: int, changed: Uint8Array): Int32Array {
  const occurs = new Uint8Array(kinds);
  for (const t of other) occurs[t] = 1;
  const rest = new Int32Array(tokens.length);
  let count = 0;
  for (let i = 0; i < tokens.length; i++) {
    changed[i] = 1 - occurs[tokens[i]];
    if (changed[i] === 0) rest[count++] = tokens[i];
  }
  return rest.slice(0, count);
}

function spread(from: Uint8Array, over: Uint8Array): void {
  let at = 0;
  for (let i = 0; i < over.length; i++) if (over[i] === 0) over[i] = from[at++];
}

function differences(a: Int32Array, b: Int32Array, kinds: int, skipped: int): Hunk[] {
  const changedA = new Uint8Array(a.length);
  const changedB = new Uint8Array(b.length);
  const restA = shared(a, b, kinds, changedA);
  const restB = shared(b, a, kinds, changedB);
  const inRestA = new Uint8Array(restA.length);
  const inRestB = new Uint8Array(restB.length);
  markChanged(restA, restB, inRestA, inRestB);
  spread(inRestA, changedA);
  spread(inRestB, changedB);
  const hunks: Hunk[] = [];
  for (let i = 0, j = 0; i < a.length || j < b.length; i++, j++) {
    let aLo = i;
    let bLo = j;
    while (i < a.length && changedA[i] === 1) i++;
    while (j < b.length && changedB[j] === 1) j++;
    let aHi = i;
    let bHi = j;
    for (; aLo < aHi && bLo < bHi && a[aLo] === b[bLo]; bLo++) aLo++;
    for (; aLo < aHi && bLo < bHi && a[aHi - 1] === b[bHi - 1]; bHi--) aHi--;
    if (aLo < aHi || bLo < bHi) hunks.push(new Hunk(skipped + aLo, skipped + aHi, skipped + bLo, skipped + bHi));
  }
  return hunks;
}

function repeats(tokens: Int32Array, at: int, from: int, count: int): boolean {
  for (let i = 0; i < count; i++) if (tokens[at + i] !== tokens[from + i]) return false;
  return true;
}

/** An insertion or deletion that ends with all that is equal before it, or starts with all that is equal after it, moves over that. */
function slide(hunks: Hunk[], at: int, a: Int32Array, b: Int32Array): boolean {
  const h = hunks[at];
  if (h.deleted > 0 && h.inserted > 0) return false;
  const before = h.aLo - (at > 0 ? hunks[at - 1].aHi : 0);
  const after = (at + 1 < hunks.length ? hunks[at + 1].aLo : a.length) - h.aHi;
  if (before === 0 || after === 0) return false;
  const tokens = h.deleted > 0 ? a : b;
  const lo = h.deleted > 0 ? h.aLo : h.bLo;
  const hi = h.deleted > 0 ? h.aHi : h.bHi;
  let by = after;
  if (hi - lo >= before && repeats(tokens, hi - before, lo - before, before)) by = -before;
  else if (hi - lo < after || !repeats(tokens, lo, hi, after)) return false;
  hunks[at] = new Hunk(h.aLo + by, h.aHi + by, h.bLo + by, h.bHi + by);
  return true;
}

function slideAll(hunks: Hunk[], a: Int32Array, b: Int32Array): void {
  for (let moved = true; moved; ) {
    moved = false;
    for (let i = 0; i < hunks.length; i++) moved = slide(hunks, i, a, b) || moved;
    let kept = 0;
    for (let i = 0; i < hunks.length; i++) {
      const h = hunks[i];
      if (kept > 0 && hunks[kept - 1].aHi === h.aLo) hunks[kept - 1] = new Hunk(hunks[kept - 1].aLo, h.aHi, hunks[kept - 1].bLo, h.bHi);
      else hunks[kept++] = h;
    }
    hunks.length = kept;
  }
}

/** With their ends. */
export function linesOf(text: string): string[] {
  const lines: string[] = [];
  let start = 0;
  for (let end = text.indexOf("\n"); end >= 0; end = text.indexOf("\n", start)) {
    lines.push(text.slice(start, end + 1));
    start = end + 1;
  }
  if (start < text.length) lines.push(text.slice(start));
  return lines;
}

export function diffLines(a: string[], b: string[]): Hunk[] {
  const ids = new Map<string, i32>();
  const number = (lines: string[]): Int32Array => {
    const tokens = new Int32Array(lines.length);
    for (let i = 0; i < lines.length; i++) {
      if (!ids.has(lines[i])) ids.set(lines[i], ids.size);
      tokens[i] = ids.get(lines[i])!;
    }
    return tokens;
  };
  const ta = number(a);
  const tb = number(b);
  const hunks = diffTokens(ta, tb, ids.size);
  slideAll(hunks, ta, tb);
  return hunks;
}

/** The tokens are less than `kinds`. */
export function diffTokens(ta: Int32Array, tb: Int32Array, kinds: int): Hunk[] {
  let head = 0;
  let tail = 0;
  while (head < ta.length && head < tb.length && ta[head] === tb[head]) head++;
  while (tail < ta.length - head && tail < tb.length - head && ta[ta.length - 1 - tail] === tb[tb.length - 1 - tail]) tail++;
  return differences(ta.subarray(head, ta.length - tail), tb.subarray(head, tb.length - tail), kinds, head);
}

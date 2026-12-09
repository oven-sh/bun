// What a code point is for a terminal, and where clusters of them end. From stringWidth.cpp
import { Reader } from "../../engine/unicode/packed.ts";
import { ALONE, BLOCKS, CLASSES } from "./width-table.ts";

const enum G {
  Other,
  Prepend,
  RegionalIndicator,
  SpacingMark,
  L,
  V,
  T,
  Lv,
  Lvt,
  Zwj,
  Zwnj,
  Pictographic,
  ModifierBase,
  Modifier,
  IndicExtend,
  IndicLinker,
  IndicConsonant,
}

const enum S {
  Default,
  RegionalIndicator,
  Pictographic,
  Consonant,
  Linker,
}

const isIndicExtend = (g: G): boolean => g === G.IndicExtend || g === G.Zwj;
const isExtend = (g: G): boolean => g === G.Zwnj || g === G.IndicExtend || g === G.IndicLinker;
const isPictographic = (g: G): boolean => g === G.Pictographic || g === G.ModifierBase;
const continuesEmoji = (g: G): boolean => isExtend(g) || g === G.Zwj || isPictographic(g) || g === G.Modifier;
const continuesIndic = (g: G): boolean => g === G.IndicConsonant || g === G.IndicLinker || isIndicExtend(g);
const joins = (state: S): u8 => state << 1;
const breaks = (state: S): u8 => (state << 1) | 1;

/** UAX #29 without the controls: the next state, and in the lowest bit whether there is a break. */
function decide(a: G, b: G, before: S): u8 {
  let state = before;
  if (state === S.RegionalIndicator && (a !== G.RegionalIndicator || b !== G.RegionalIndicator)) state = S.Default;
  if (state === S.Pictographic && !(continuesEmoji(a) && continuesEmoji(b))) state = S.Default;
  if ((state === S.Consonant || state === S.Linker) && !(continuesIndic(a) && continuesIndic(b))) state = S.Default;
  if (a === G.L && (b === G.L || b === G.V || b === G.Lv || b === G.Lvt)) return joins(state);
  if ((a === G.Lv || a === G.V) && (b === G.V || b === G.T)) return joins(state);
  if ((a === G.Lvt || a === G.T) && b === G.T) return joins(state);
  if (b === G.SpacingMark || a === G.Prepend) return joins(state);
  if (a === G.IndicConsonant) {
    if (isIndicExtend(b)) return joins(S.Consonant);
    if (b === G.IndicLinker) return joins(S.Linker);
  } else if (state === S.Consonant) {
    if (b === G.IndicLinker) return joins(S.Linker);
    if (isIndicExtend(b)) return joins(state);
    state = S.Default;
  } else if (state === S.Linker) {
    if (b === G.IndicLinker || isIndicExtend(b)) return joins(state);
    state = S.Default;
    if (b === G.IndicConsonant) return joins(state);
  }
  if (isPictographic(a)) {
    if (isExtend(b) || b === G.Zwj || (a === G.ModifierBase && b === G.Modifier)) return joins(S.Pictographic);
  } else if (state === S.Pictographic) {
    if ((isExtend(a) || a === G.Modifier) && (isExtend(b) || b === G.Zwj)) return joins(state);
    state = S.Default;
    if (a === G.Zwj && isPictographic(b)) return joins(state);
  }
  if (a === G.RegionalIndicator && b === G.RegionalIndicator) return state === S.Default ? joins(S.RegionalIndicator) : breaks(S.Default);
  return isExtend(b) || b === G.Zwj ? joins(state) : breaks(state);
}

function unpack(runs: string, into: Uint8Array): void {
  for (let r = new Reader(runs, 0), at = 0; r.more();) {
    const value = r.next() & 255;
    into.fill(value, at, (at += r.next()));
  }
}

export class Tables {
  private readonly blocks: Inline<Uint8Array, 4096> = new Uint8Array(4096);
  private readonly lastBlocks: Inline<Uint8Array, 256> = new Uint8Array(256);
  private readonly classes = new Uint8Array(32768);
  private readonly decisions = new Uint8Array(8192);

  constructor() {
    const all = new Uint8Array(0x1100);
    unpack(BLOCKS, all);
    this.blocks.set(all.subarray(0, 4096));
    this.lastBlocks.set(all.subarray(4096));
    unpack(CLASSES, this.classes);
    for (let state = 0; state <= S.Linker; state++) {
      for (let a = 0; a <= G.IndicConsonant; a++)
        for (let b = 0; b <= G.IndicConsonant; b++) this.decisions[state | (a << 3) | (b << 8)] = decide(a, b, state);
    }
  }

  /** Bits 0 to 4: the class for breaks. Bits 5 and 6: the width, or 3 if it is ambiguous. Bit 7: it is an emoji. */
  classify(c: u32): u8 {
    const block = c < 0x100000 ? this.blocks[c >> 8] : this.lastBlocks[(c >> 8) & 255];
    return this.classes[((block & 127) << 8) | (c & 255)];
  }

  decision(a: u8, b: u8, state: u8): u8 {
    return this.decisions[(state & 7) | ((a & 31) << 3) | ((b & 31) << 8)];
  }
}

let unpacked: ForAll<Tables | null> = null;
export const tables = (): Tables => (unpacked ??= new Tables());

class Ranges {
  readonly ends: u32[] = [];
  readonly widths: u8[] = [];

  constructor() {
    for (let r = new Reader(ALONE, 0), end = 0; r.more(); this.ends.push((end += r.next()))) this.widths.push(r.next());
  }
}
let ranges: ForAll<Ranges | null> = null;

/** As Node has it. */
export function widthAlone(c: u32, isAmbiguousWide: boolean): u8 {
  const { ends, widths } = (ranges ??= new Ranges());
  let low = 0;
  for (let high = ends.length - 1; low < high;) {
    const middle = (low + high) >> 1;
    if (ends[middle] > c) high = middle;
    else low = middle + 1;
  }
  return isAmbiguousWide ? widths[low] >> 2 : widths[low] & 3;
}

export function widthOf(packed: u8, isAmbiguousWide: boolean): Int<0, 2> {
  const width = (packed >> 5) & 3;
  return width < 3 ? width : isAmbiguousWide ? 2 : 1;
}

const isRegionalIndicator = (c: u32): boolean => c >= 0x1f1e6 && c <= 0x1f1ff;
const isSkinTone = (c: u32): boolean => c >= 0x1f3fb && c <= 0x1f3ff;

const enum Has {
  Keycap = 1,
  RegionalIndicator = 2,
  Modifier = 4,
  Vs15 = 8,
  Vs16 = 16,
}

function marksOf(c: u32): Int<0, 31> {
  "use inline";
  if (c < 0x200d) return 0;
  if (c > 0xffff) return isRegionalIndicator(c) ? Has.RegionalIndicator : isSkinTone(c) ? Has.Modifier : 0;
  return c === 0x200d ? Has.Modifier : c === 0x20e3 ? Has.Keycap : c === 0xfe0e ? Has.Vs15 : c === 0xfe0f ? Has.Vs16 : 0;
}

/** The code points of one cluster. */
export class Cluster implements Value {
  private first: u32 = 0;
  private sum: Int<0, 1023> = 0;
  private base: Int<0, 2> = 0;
  private isAlone = true;
  private isEmoji = false;
  private has: Int<0, 31> = 0;

  reset(c: u32, packed: u8, isAmbiguousWide: boolean): void {
    this.first = c;
    this.isAlone = true;
    this.sum = this.base = widthOf(packed, isAmbiguousWide);
    this.isEmoji = packed >= 0x80;
    this.has = marksOf(c) & (Has.Keycap | Has.RegionalIndicator | Has.Modifier);
  }

  add(c: u32, packed: u8, isAmbiguousWide: boolean): void {
    this.isAlone = false;
    this.has |= marksOf(c);
    this.sum = Math.min(this.sum + widthOf(packed, isAmbiguousWide), 1023);
  }

  get width(): Int<0, 1023> {
    if (this.has === 0) return this.sum;
    if ((this.has & Has.Keycap) !== 0) return 2;
    if ((this.has & Has.RegionalIndicator) !== 0) return this.isAlone ? 1 : 2;
    if (this.isEmoji && (this.has & Has.Modifier) !== 0) return 2;
    if ((this.has & (Has.Vs15 | Has.Vs16)) === 0) return this.sum;
    return (this.has & Has.Vs16) !== 0 && (this.isEmoji || this.first === 0xa9 || this.first === 0xae) ? 2 : this.base;
  }
}

function isControl(c: u32): boolean {
  if (c < 0x2000) return c < 32 || (c >= 0x7f && c < 0xa0) || c === 0xad || c === 0x61c || c === 0x180e;
  if (c < 0x2070) return c === 0x200b || c === 0x200e || c === 0x200f || (c >= 0x2028 && c <= 0x202e) || c >= 0x2060;
  if (c < 0x10000) return c === 0xfeff || (c >= 0xfff0 && c <= 0xfffb);
  if (c < 0xe0000) return (c >= 0x13430 && c <= 0x1343f) || (c >= 0x1bca0 && c <= 0x1bca3) || (c >= 0x1d173 && c <= 0x1d17a);
  return c < 0xe1000 && (c < 0xe0020 || (c >= 0xe0080 && c < 0xe0100) || c >= 0xe01f0);
}

/** Of the one that begins at `from`, with all of UAX #29 */
export function endOfCluster(text: string, from: int): int {
  const first = text.codePointAt(from)!;
  let at = from + (first > 0xffff ? 2 : 1);
  if (at === text.length) return at;
  if (first === 13 && text.charCodeAt(at) === 10) return at + 1;
  if ((first < 0x300 && text.charCodeAt(at) < 0x300) || isControl(first)) return at;
  const all = tables();
  const classOf = (c: u32): u8 => (isSkinTone(c) ? G.IndicExtend : all.classify(c));
  for (let before = classOf(first), state: u8 = S.Default; at < text.length; ) {
    const c = text.codePointAt(at)!;
    const next = classOf(c);
    const decision = all.decision(before, next, state);
    if ((decision & 1) !== 0 || isControl(c)) break;
    state = decision >> 1;
    before = next;
    at += c > 0xffff ? 2 : 1;
  }
  return at;
}

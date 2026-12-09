"use dough";
// Decoders for the encodings that the web has inherited
import { check, latin1, load16, load32, staleBytes, store16, utf16 } from "dough";
import { asciiLength } from "../simd/utf8.ts";
import tables from "./legacy.txt" with { type: "text" };

const LEAD = 0xffff;
const WRONG = 0xfffd;
const LONG = 0xe000;
/** The pairs are written from 0x81 0x40 on, so many for each first byte. */
const ROW = 192;
const PAIRS = 32768;
const NOTHING: Lasting<Uint8Array> = new Uint8Array(0);

class Charset {
  readonly name: string;
  readonly singles: Lasting<Uint16Array> = new Uint16Array(256);
  readonly hasLeads: boolean;
  readonly hasFours: boolean;
  readonly long: string[];
  private expanded: Lasting<Uint16Array> | null = null;
  private numbers: Lasting<i32[]> | null = null;

  constructor(private readonly lines: string[]) {
    this.name = this.lines[0].split(" ")[0];
    for (let b = 0; b < 128 + this.lines[1].length; b++) this.singles[b] = b < 128 ? b : this.lines[1].charCodeAt(b - 128);
    this.hasLeads = this.lines[1].includes("\uffff") || this.name === "iso-2022-jp";
    this.hasFours = this.name.startsWith("gb");
    this.long = this.lines[3].split(" ");
  }

  /** By the lower bits of the first byte, and the second */
  get pairs(): Lasting<Uint16Array> {
    if (this.expanded !== null) return this.expanded;
    const text = this.lines[2];
    const all: Lasting<Uint16Array> = new Uint16Array(PAIRS);
    all.fill(WRONG);
    for (let i = 0, at = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 0xffff) at += text.charCodeAt(++i) - 32;
      else all[256 * Math.trunc(at / ROW) + (at++ % ROW) + 0x140] = text.charCodeAt(i);
    }
    return (this.expanded = all);
  }

  get ranges(): Lasting<i32[]> {
    return (this.numbers ??= this.long.map<i32>(n => Number(n) | 0));
  }
}

const places = new Map<string, int>();
const charsets = new Map<int, Charset>();
const byLabel = new Map<string, Charset>();
const lines: string[] = [];

/** What is no encoding has a blank in its name. */
function charsetOf(label: string): Charset | null {
  return byLabel.get(label) ?? lookUp(label);
}

function lookUp(label: string): Charset | null {
  "use noinline";
  if (lines.length === 0) {
    lines.push(...tables.split("\n"));
    for (let i = 0; i + 4 <= lines.length; i += 4) {
      const isPart = lines[i] === "after 0x8f" || lines[i] === "of four";
      for (const each of isPart ? [lines[i]] : lines[i].split(" ")) if (each !== "" && !places.has(each)) places.set(each, i);
    }
  }
  const line = places.get(label);
  if (line === undefined) return null;
  const known = charsets.get(line) ?? new Charset(lines.slice(line, line + 4));
  charsets.set(line, known);
  byLabel.set(label, known);
  return known;
}

function pair(table: Uint16Array, lead: u8, trail: u8): u16 {
  return lead < 0x80 ? WRONG : table[((lead & 127) << 8) | trail];
}

const enum Mode {
  Ascii,
  Roman,
  Katakana,
  Pairs,
}

export class Legacy {
  private mode: Mode = Mode.Ascii;
  /** Nothing has come since the last escape sequence. */
  private hasSwitched = false;
  private kept: Lasting<Uint8Array> = NOTHING;
  /** What the last step has found: a code point, `WRONG`, or -1 for nothing */
  private found: int = 0;

  private constructor(private readonly set: Charset) {}

  static of(label: string): Legacy | null {
    const set = label.includes(" ") ? null : charsetOf(label);
    return set === null ? null : new Legacy(set);
  }

  get name(): string {
    return this.set.name;
  }

  private is(found: int, length: u8): u8 {
    this.found = found;
    return length;
  }

  private ofFour(pointer: int): int {
    if (pointer >= 39420) return pointer >= 189000 && pointer <= 1237575 ? pointer - 189000 + 0x10000 : WRONG;
    const { ranges } = charsetOf("of four")!;
    let i = ranges.length - 2;
    while (ranges[i] > pointer) i -= 2;
    return ranges[i + 1] + pointer - ranges[i];
  }

  private four(s: Uint8Array): u8 {
    if (s.length > 2 && (s[2] < 0x81 || s[2] === 0xff)) return this.is(WRONG, 1);
    if (s.length < 4) return 0;
    if (s[3] < 0x30 || s[3] > 0x39) return this.is(WRONG, 1);
    return this.is(this.ofFour((s[0] - 0x81) * 12600 + (s[1] - 0x30) * 1260 + (s[2] - 0x81) * 10 + s[3] - 0x30), 4);
  }

  private two(table: Uint16Array, lead: u8, trail: u8, before: u8): u8 {
    const found = pair(table, lead, trail);
    return this.is(found, before + (found === WRONG && trail < 128 ? 1 : 2));
  }

  /** How many bytes it has taken, or 0 if it needs more. `s` starts with a byte that leads. */
  private several(s: Uint8Array, table: Uint16Array): u8 {
    if (s.length < 2) return 0;
    if (this.set.hasFours && s[1] >= 0x30 && s[1] <= 0x39) return this.four(s);
    if (s[0] !== 0x8f || this.name !== "euc-jp" || s[1] < 0xa1 || s[1] === 0xff) return this.two(table, s[0], s[1], 0);
    return s.length < 3 ? 0 : this.two(charsetOf("after 0x8f")!.pairs, s[1], s[2], 1);
  }

  private escape(s: Uint8Array, isLast: boolean): u8 {
    const isOnItsWay = s.length === 1 || (s.length === 2 && (s[1] === 0x24 || s[1] === 0x28));
    if (isOnItsWay && !isLast) return 0;
    const at = s.length < 3 ? -1 : [0x2842, 0x284a, 0x2849, 0x2440, 0x2442].indexOf((s[1] << 8) | s[2]);
    const hadSwitched = this.hasSwitched;
    this.hasSwitched = at >= 0;
    if (at < 0) return this.is(WRONG, 1);
    this.mode = Math.min(at, 3) as Mode;
    return this.is(hadSwitched ? WRONG : -1, 3);
  }

  private inMode(s: Uint8Array, table: Uint16Array, isLast: boolean): u8 {
    const b = s[0];
    if (b === 0x1b) return this.escape(s, isLast);
    this.hasSwitched = false;
    if (this.mode === Mode.Katakana) return this.is(b >= 0x21 && b <= 0x5f ? 0xff61 - 0x21 + b : WRONG, 1);
    if (this.mode === Mode.Roman && (b === 0x5c || b === 0x7e)) return this.is(b === 0x5c ? 0xa5 : 0x203e, 1);
    if (this.mode !== Mode.Pairs) return this.is(b < 128 && b !== 14 && b !== 15 ? b : WRONG, 1);
    if (b < 0x21 || b > 0x7e) return this.is(WRONG, 1);
    if (s.length < 2) return 0;
    if (s[1] === 0x1b) return this.is(WRONG, 1);
    return this.is(s[1] >= 0x21 && s[1] <= 0x7e ? pair(table, b | 128, s[1] | 128) : WRONG, 2);
  }

  /** U+FFFD itself */
  private isSpelledOut(s: Uint8Array): boolean {
    return this.set.hasFours && s.length === 4 && load32(s, 0) === 0x37a43184;
  }

  private reset(): void {
    this.mode = Mode.Ascii;
    this.hasSwitched = false;
    this.kept = NOTHING;
  }

  private byteByByte(bytes: Uint8Array, isFatal: boolean): string | null {
    const singles = this.set.singles;
    check(singles.length >= 256);
    const out = staleBytes(bytes.length * 2);
    check(bytes.length * 2 <= out.length);
    for (let i = 0; i < bytes.length; i++) store16(out, i * 2, singles[bytes[i]]);
    const text = utf16(out);
    return isFatal && text.includes("\ufffd") ? null : text;
  }

  private withKept(more: Uint8Array): Uint8Array {
    const bytes = new Uint8Array(this.kept.length + more.length);
    bytes.set(this.kept);
    bytes.set(more, this.kept.length);
    return bytes;
  }

  /** Null if `isFatal` and something is wrong. The caller has seen to it that there is room for two bytes for each. */
  decode(more: Uint8Array, isLast: boolean, isFatal: boolean): string | null {
    const hasModes = this.name === "iso-2022-jp";
    if (!hasModes && this.kept.length === 0 && asciiLength(more) === more.length) return latin1(more);
    if (!this.set.hasLeads) return this.byteByByte(more, isFatal);
    if (this.kept.length === 0) return this.stepByStep(more, hasModes, isLast, isFatal);
    return this.stepByStep(this.withKept(more), hasModes, isLast, isFatal);
  }

  private stepByStep(bytes: Uint8Array, hasModes: boolean, isLast: boolean, isFatal: boolean): string | null {
    const { singles, long } = this.set;
    const table = (hasModes ? charsetOf("euc-jp")! : this.name === "gbk" ? charsetOf("gb18030")! : this.set).pairs;
    const out = staleBytes(bytes.length * 2);
    check(singles.length >= 256 && table.length >= PAIRS);
    let n: usize = 0;
    const put = (unit: int): void => {
      store16(out, n, unit & 65535);
      n += 2;
    };
    let at = 0;
    while (at < bytes.length) {
      while (!hasModes && at + 2 <= bytes.length) {
        const two = load16(bytes, at), isAscii = (two & 128) === 0;
        const unit = isAscii ? two & 127 : table[((two & 127) << 8) | (two >> 8)];
        if (unit >= LONG) break;
        put(unit);
        at += isAscii ? 1 : 2;
      }
      if (at >= bytes.length) break;
      const b = bytes[at];
      const single = singles[b];
      if (single < LONG && !hasModes) {
        put(single);
        at++;
        continue;
      }
      const rest = bytes.subarray(at, at + 4);
      let length: int = hasModes ? this.inMode(rest, table, isLast) : single === LEAD ? this.several(rest, table) : this.is(single, 1);
      if (length === 0 && !isLast) break;
      if (length === 0) length = this.is(WRONG, 4);
      at += length;
      const found = this.found;
      if (found === WRONG && isFatal && !this.isSpelledOut(rest)) return (this.reset(), null);
      if (found >= LONG && found < LONG + long.length && long.length > 1) {
        put(long[found - LONG].charCodeAt(0));
        put(long[found - LONG].charCodeAt(1));
      } else if (found > 0xffff) {
        put(0xd7c0 + (found >> 10));
        put(0xdc00 + (found & 1023));
      } else if (found >= 0) {
        put(found);
      }
    }
    if (at < bytes.length) this.kept = bytes.slice(at);
    else this.kept = NOTHING;
    if (isLast) this.reset();
    return utf16(out.subarray(0, n));
  }
}

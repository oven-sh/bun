import { $bytesOf, $bytesOfUnits, $ctz64, $fixedCopy, $isMine } from "./primitives.ts";
import { copyPlain, specialBits } from "../bun/simd/scan.ts";
import { and, as16, as8, Cpu, eq, isZero, load, loadPart, or, prefetch, shr, simd128, simd256, splat16, store, topBits } from "./simd.ts";
import { chooseBits, compress, equalBits, lessBits, permute8, popcount64, simd512, splat8 } from "./simd.ts";
import type { U8 } from "./simd.ts";

const MOST = 2147483647;
const none = new Str8(0);
/** In place of what `write` has given away. */
const lent = new Str8(0);
let spare: Cache<Str8> = none;
const noUnits = new Str16(0);
let wideSpare: Cache<Str16> = noUnits;
const LARGE = 65536;
/** The next large text is likely to be as long as the last one. */
let lastLarge: Cache<int> = 0;

function takeSpare(): Str8 {
  const taken = spare;
  spare = none;
  return $isMine(taken) ? taken : none;
}

function takeWideSpare(): Str16 {
  const taken = wideSpare;
  wideSpare = noUnits;
  return $isMine(taken) ? taken : noUnits;
}

/** What follows the backslash in JSON, or 0. */
const escapes = new Uint8Array(128);
escapes.fill(117, 0, 32);
escapes[ch('"')] = ch('"');
escapes[ch("\\")] = ch("\\");
escapes[ch("\b")] = ch("b");
escapes[ch("\f")] = ch("f");
escapes[ch("\n")] = ch("n");
escapes[ch("\r")] = ch("r");
escapes[ch("\t")] = ch("t");

/** The lowest bit that is set is in the first byte that is a quote, a backslash or a control character. */
export function specialBytes(x: u64): u64 {
  "use inline";
  const quote = x ^ 0x2222222222222222n;
  const backslash = x ^ 0x5c5c5c5c5c5c5c5cn;
  const ones = 0x0101010101010101n;
  return wrapU64(((quote - ones) & ~quote) | ((backslash - ones) & ~backslash) | ((x - 0x2020202020202020n) & ~x)) & 0x8080808080808080n;
}

type Quoted = Readonly<{ read: int; written: int }>;

/** The same for all but the end of a long text. One look at 64 bytes tells all that has to be escaped there. */
function quoteBlocks(d: Cpu<256>, from: Uint8Array, start: u32, end: u32, to: Uint8Array, written: u32): Quoted {
  let at = written;
  let i = start;
  const copy = (source: int): void => {
    store(to, at, load(d, from, source));
    store(to, at + 32, load(d, from, source + 32));
  };
  for (; i + 128 <= end && at + 192 <= to.length; i = (i + 64) >>> 0) {
    let done: Int<0, 64> = 0;
    prefetch(d, to, at + 2048);
    for (let bits = specialBits(d, load(d, from, i)) | wrapU64(specialBits(d, load(d, from, i + 32)) << 32n); bits !== 0n; bits &= bits - 1n) {
      const next = $ctz64(bits) & 63;
      copy(i + done);
      at = (at + next - done) >>> 0;
      const letter = escapes[from[i + next] & 127];
      if (letter === 117) return { read: i + next, written: at };
      store16(to, at, 92 + letter * 256);
      at = (at + 2) >>> 0;
      done = next + 1;
    }
    copy(i + done);
    at = (at + 64 - done) >>> 0;
  }
  return { read: i, written: at };
}

const TWICE = new Uint8Array(128);
for (let i = 0; i < 128; i++) TWICE[i] = i >> 1;

/** The same. Each byte gets a backslash, and those that are not needed are dropped. */
function quoteWidely(d: Cpu<512, "avx512">, from: Uint8Array, start: u32, end: u32, to: Uint8Array, written: u32): Quoted {
  const letters = load(d, escapes, 0), first = load(d, TWICE, 0), second = load(d, TWICE, 64), backslashes = splat8(d, 92);
  let at = written;
  let i = start;
  for (; i + 64 <= end && at + 128 <= to.length; i = (i + 64) >>> 0) {
    const some = load(d, from, i), special = specialBits(d, some);
    if (special === 0n) {
      store(to, at, some);
      at = (at + 64) >>> 0;
      continue;
    }
    const controls = lessBits(d, some, splat8(d, 32)), spelt = chooseBits(d, controls, permute8(d, letters, some), some);
    if ((equalBits(spelt, splat8(d, 117)) & controls) !== 0n) break;
    const marks = chooseBits(d, special, splat8(d, 128), splat8(d, 0));
    const half = (which: U8<512>): U8<512> => {
      const both = chooseBits(d, 0x5555555555555555n, backslashes, permute8(d, spelt, which));
      return compress(d, both, topBits(permute8(d, marks, which)) | 0xaaaaaaaaaaaaaaaan);
    };
    store(to, at, half(first));
    store(to, at + 32 + popcount64(special & 0xffffffffn), half(second));
    at = (at + 64 + popcount64(special)) >>> 0;
  }
  return { read: i, written: at };
}

function quoteMost(from: Uint8Array, start: u32, end: u32, to: Uint8Array, written: u32): Quoted {
  const most = simd512(), more = simd256();
  if (most !== null) return quoteWidely(most, from, start, end, to, written);
  return more !== null ? quoteBlocks(more, from, start, end, to, written) : { read: start, written };
}

/** Up to a byte that needs more than a backslash, or as far as there is room. */
export function $quote(from: Uint8Array, start: int, end: int, to: Uint8Array, written: int): Quoted {
  "use inline";
  check(start >= 0 && end <= from.length && written >= 0 && written <= to.length);
  const far: Quoted = start + 128 <= end ? quoteMost(from, start >>> 0, end >>> 0, to, written >>> 0) : { read: start, written };
  let at = far.written;
  let i = far.read;
  while (i < end && at + 16 <= to.length) {
    if (i + 16 <= end) {
      const plain = copyPlain(from, i, end, to, at);
      i += plain;
      at += plain;
      if (i + 16 > end || at + 16 > to.length) continue;
    } else if (i + 8 <= end || end - start >= 8) {
      const back = Math.max(i + 8 - end, 0);
      const word = load64(from, i - back) >> u64(back * 8);
      const plain = Math.min($ctz64(specialBytes(word)) >> 3, 8 - back);
      store64(to, at, word);
      i += plain;
      at += plain;
      if (plain === 8 || i === end) continue;
    } else if (from[i] >= 128 || escapes[from[i]] === 0) {
      to[at++] = from[i++];
      continue;
    }
    const letter = escapes[from[i] & 127];
    if (letter === 117) break;
    to[at] = 92;
    to[at + 1] = letter;
    at += 2;
    i++;
  }
  return { read: i, written: at };
}

function sizeFor(used: int, more: int): int {
  const needed = used + more, likely = needed < LARGE ? 256 : Math.min(lastLarge + (lastLarge >> 4), needed * 256);
  return Math.min(Math.max(needed + Math.max(used >> 1, more >> (needed < LARGE ? 1 : 4)), likely), MOST);
}

function firstUnits(all: Str16, count: Int<0, 2147483647>): Str16 {
  const copy = new Str16(count);
  $copyUnits(copy, 0, all, 0, count);
  return copy;
}

export class TextBuilder implements Value {
  /** All of the text if there is no `wide`, and else what follows that. */
  private narrow: Str8 = takeSpare();
  private used: Int<0, 2147483647> = 0;
  private wide: Str16 | null = null;
  private wideUsed: Int<0, 2147483647> = 0;
  private isTooLong = false;
  private expected: Int<0, 2147483647> = 0;
  /** The bytes it can take up without asking whether there is memory */
  private granted: int = 1 << 20;

  get length(): int {
    return this.wideUsed + this.used;
  }

  private fits(more: int, unit: 1 | 2 = this.wide === null ? 1 : 2): boolean {
    const needed = this.wideUsed + this.used + more;
    if (needed > MOST || (needed * unit > this.granted && !this.isGranted(more, unit))) this.isTooLong = true;
    return !this.isTooLong;
  }

  private isGranted(more: int, unit: 1 | 2): boolean {
    "use noinline";
    const used = this.wideUsed + this.used, room = unit === 1 ? this.narrow.length : (this.wide?.length ?? 0), isThere = used + more <= room;
    this.granted = (isThere ? room : sizeFor(used, more)) * unit;
    return isThere || hasRoomFor(this.granted);
  }

  /** Moves everything there, and has room for `more`, which fits. */
  private widened(more: int): Str16 {
    const needed = this.wideUsed + this.used + more;
    let wide = this.wide ?? (needed <= this.expected ? noUnits : takeWideSpare());
    if (needed > wide.length) {
      const larger = new Str16(needed <= this.expected ? this.expected : sizeFor(needed - more, more));
      $fixedCopy(larger.chars, 0, wide.chars, 0, this.wideUsed);
      wide = larger;
    }
    this.wide = wide;
    if (this.used === 0) return wide;
    $copyChars(wide, this.wideUsed, this.narrow, 0, this.used);
    this.wideUsed += this.used;
    this.used = 0;
    return wide;
  }

  /** In `narrow`. False if there is none to be had. */
  private makeRoom(more: int): boolean {
    "use noinline";
    if (!this.fits(more)) return false;
    const isWide = this.wide !== null;
    if (isWide) this.widened(0);
    if (this.used + more <= this.narrow.length) return true;
    const larger = new Str8(isWide ? Math.min(more + 4096, MOST) : sizeFor(this.used, more));
    $fixedCopy(larger.chars, 0, this.narrow.chars, 0, this.used);
    this.narrow = larger;
    return true;
  }

  /** For one that will not be used. */
  release(): void {
    if (this.narrow.length > spare.length && this.narrow.length <= LARGE * 2) spare = this.narrow;
    this.narrow = none;
  }

  /** Saves copying if the text, of which there is nothing yet, comes to be just that long. */
  expect(length: int): void {
    if (this.length > 0 || length < 2 || length > MOST || !this.fits(length)) return;
    this.release();
    this.narrow = new Str8(length);
    this.expected = length;
  }

  private addSlowly(c: u16): void {
    "use noinline";
    if (c < 256) {
      if (this.makeRoom(1)) this.narrow.chars[this.used++] = c;
      return;
    }
    const known = this.wide;
    if (known !== null && this.used === 0 && this.wideUsed < known.length) known.chars[this.wideUsed++] = c;
    else if (this.fits(1, 2)) this.widened(1).chars[this.wideUsed++] = c;
  }

  addCode(c: u16): void {
    "use inline";
    const at = this.used;
    const narrow = this.narrow;
    if (c > 255 || at >= narrow.length) return this.addSlowly(c);
    narrow.chars[at] = c;
    this.used = at + 1;
  }

  addCodePoint(c: Int<0, 0x10ffff>): void {
    if (c < 0x10000) return this.addCode(c);
    this.addSlowly(0xd7c0 + (c >> 10));
    this.addSlowly(0xdc00 + (c & 1023));
  }

  private addPartSlowly(s: string, from: int, count: int): void {
    "use noinline";
    const base = $baseOf(s);
    const start = $startOf(s) + from;
    const wide = this.wide;
    if (wide === null && base instanceof Str16 && count <= 8 && this.used + 8 <= this.narrow.length) {
      const units = loadPart(simd128(), $bytesOfUnits(base.chars), start * 2, count * 2);
      if (isZero(shr(as16(units), 8))) {
        store64($bytesOf(this.narrow.chars), this.used, $narrowed(units));
        this.used += count;
        return;
      }
    }
    if (wide !== null && base instanceof Str16 && this.used <= 8 && this.narrow.length >= 8 && this.wideUsed + 8 + count <= wide.length) {
      store($bytesOfUnits(wide.chars), this.wideUsed * 2, $widened(load64($bytesOf(this.narrow.chars), 0)));
      $copyUnits(wide, this.wideUsed + this.used, base, start, count);
      this.wideUsed += this.used + count;
      this.used = 0;
    } else if (wide !== null ? base instanceof Str16 || count > 256 : $hasWide(base, start, count)) {
      if (!this.fits(count, 2)) return;
      $copyChars(this.widened(count), this.wideUsed, base, start, count);
      this.wideUsed += count;
    } else if (this.used + count <= this.narrow.length || this.makeRoom(count)) {
      $copyChars(this.narrow, this.used, base, start, count);
      this.used += count;
    }
  }

  addPart(s: string, from: int, to: int): void {
    check(from >= 0 && from <= to && to <= s.length);
    const count = to - from;
    const narrow = this.narrow;
    if (!(s instanceof Str8) || this.used + count > narrow.length) return this.addPartSlowly(s, from, count);
    if (count <= 16 && this.used + 16 <= narrow.length) store($bytesOf(narrow.chars), this.used, loadPart(simd128(), $bytesOf(s.chars), from, count));
    else $copyBytes(narrow, this.used, s, from, count);
    this.used += count;
  }

  addUnits<S extends Str8 | Str16>(s: S, from: int, to: int): void {
    this.addPart(s, from, to);
  }

  add(s: string): void {
    this.addPart(s, 0, s.length);
  }

  addInt(x: i32): void {
    if (x >= 0 && x <= 9) return this.addCode(48 + x);
    const narrow = this.narrow;
    if (x > 0 && x <= 99 && this.used + 2 <= narrow.length) {
      const tens = (x * 103) >> 10;
      store16($bytesOf(narrow.chars), this.used, 0x3030 + tens + ((x - tens * 10) << 8));
      this.used += 2;
      return;
    }
    if (this.used + 32 > narrow.length) return this.addIntNearEnd(x);
    narrow.chars[this.used] = 45;
    this.used = $writeWord($bytesOf(narrow.chars), x < 0 ? this.used + 1 : this.used, u64(Math.abs(x)));
  }

  private addIntNearEnd(x: i32): void {
    "use noinline";
    if (x < 0 || x > 99999999) return this.add($intText(x));
    for (let rest = $fewDigits(x); rest !== 0n; rest >>= 8n) this.addCode(int(rest & 255n));
  }

  addNumber(x: number): void {
    const narrow = this.narrow;
    if (this.used + 48 > narrow.length || x === 0 || x - x !== 0) return this.add($floatText(x));
    this.used = $writeFloat($bytesOf(narrow.chars), this.used, x);
  }

  /** `use` gets room for at least `least` narrow units, with anything in it, and says how many it has put there. False if the text is too long for that. */
  write(least: u32, use: (room: Uint8Array) => int): boolean {
    "use inline";
    if (this.used + least > this.narrow.length && !this.makeRoom(least)) return false;
    const { narrow, used, wideUsed } = this;
    const room = $bytesOf(narrow.chars).subarray(used);
    this.narrow = lent;
    try {
      const count = $lend(room, use);
      check(count >= 0 && count <= room.length);
      this.used += count;
    } finally {
      check(this.narrow === lent && this.wideUsed === wideUsed);
      this.narrow = narrow;
    }
    return true;
  }

  private addEscape(c: u16): void {
    this.addCode(92);
    const simple = c < 128 ? escapes[c] : 117;
    this.addCode(simple);
    if (simple === 117) for (let shift = 12; shift >= 0; shift -= 4) this.addCode("0123456789abcdef".charCodeAt((c >> shift) & 15));
  }

  private addBytesQuoted(s: Str8, start: int, end: int): int {
    "use inline";
    const done = $quote($bytesOf(s.chars), start, end, $bytesOf(this.narrow.chars), this.used);
    this.used = done.written;
    return done.read;
  }

  private addQuotedSlowly(s: string, from: int): void {
    "use noinline";
    const start = $startOf(s);
    const isWhole = s.length - from >= 16 && $isWellFormed(s);
    let done = from;
    for (let i = from; i < s.length; i++) {
      if (isWhole) i = findStop($baseOf(s), start + i, start + s.length, 34, 92, 32) - start;
      if (i >= s.length) break;
      const c = s.charCodeAt(i);
      if (c < 128 ? escapes[c] === 0 : c < 0xd800 || c > 0xdfff) continue;
      if (s.codePointAt(i) > 0xffff) {
        i++;
        continue;
      }
      this.addPart(s, done, i);
      this.addEscape(c);
      done = i + 1;
    }
    this.addPart(s, done, s.length);
    this.addCode(34);
  }

  /** Of a short text, far from the limit */
  private addUnitsQuoted(s: Str16): void {
    "use noinline";
    const d = simd128(), from = $bytesOfUnits(s.chars);
    const odd = (x: U8<128>): u64 => {
      const has = (bits: u16, value: u16) => eq(and(as16(x), splat16(d, bits)), splat16(d, value));
      return topBits(as8(or(or(has(0xffff, 34), has(0xffff, 92)), or(has(0xffe0, 0), has(0xf800, 0xd800)))));
    };
    for (let i: u32 = 0; i < from.length; i += 2) {
      const to = $bytesOfUnits(this.widened(((from.length - i) >> 1) + 8).chars);
      let at = (this.wideUsed * 2) >>> 0;
      for (; ; i += 4, at += 4) {
        for (; i + 16 <= from.length && at + 16 <= to.length && odd(load(d, from, i)) === 0n; i += 16, at += 16) store(to, at, load(d, from, i));
        const some = loadPart(d, from, i, Math.min(from.length - i, 16)), plain = $ctz64(odd(some)) & 15;
        store(to, at, some);
        i += plain;
        at += plain;
        if (i + 4 > from.length || (load32(from, i) & 0xfc00fc00) >>> 0 !== 0xdc00d800) break;
        store32(to, at, load32(from, i));
      }
      this.wideUsed = at >>> 1;
      if (i < from.length) this.addEscape(load16(from, i));
    }
    this.addCode(34);
  }

  addQuoted(s: string): void {
    const at = this.used;
    if (!(s instanceof Str8) || s.length > 16 || at + 18 > this.narrow.length) return this.addLongQuoted(s);
    const all = loadPart(simd128(), $bytesOf(s.chars), 0, s.length), room = $bytesOf(this.narrow.chars);
    if ($ctz64(specialBits(simd128(), all)) < s.length) return this.addLongQuoted(s);
    room[at] = 34;
    store(room, at + 1, all);
    room[at + 1 + s.length] = 34;
    this.used = at + s.length + 2;
  }

  private addLongQuoted(s: string): void {
    "use noinline";
    this.addCode(34);
    const base = $baseOf(s);
    if (s instanceof Str16 && s.length <= 128 && this.length < MOST - 1024 && (this.wide !== null || $hasWide(s, 0, s.length))) return this.addUnitsQuoted(s);
    if (!(base instanceof Str8)) return this.addQuotedSlowly(s, 0);
    const end = $startOf(s) + s.length;
    for (let i = this.addBytesQuoted(base, $startOf(s), end); i < end; i = this.addBytesQuoted(base, i, end)) {
      if (this.used + 16 <= this.narrow.length) this.addEscape(base.chars[i++]);
      else if (!this.makeRoom(end - i + 16)) return this.addQuotedSlowly(s, i - $startOf(s));
    }
    this.addCode(34);
  }

  /** Leaves the builder empty. */
  finish(): string {
    const length = this.length;
    if (!this.fits(0)) throw new RangeError("Out of memory");
    const isWide = this.wide !== null, all = isWide ? this.widened(0) : this.narrow;
    const keeps = all.length === length ? length > 1 : length >= LARGE && length * 3 >= all.length * 2;
    const text = keeps ? all.text(0, length) : all instanceof Str16 && length > 1 ? firstUnits(all, length) : $copyOf(all, 0, length);
    if (!keeps && all instanceof Str16 && all.length <= LARGE) wideSpare = all;
    if (length >= LARGE) lastLarge = length;
    if (keeps && !isWide) this.narrow = none;
    this.release();
    this.wide = null;
    this.used = this.wideUsed = this.expected = 0;
    return text;
  }
}

/** What the compiler makes of a string that a loop appends to. */
class Growing implements Value {
  private room: Str8 = none;
  private used: Int<0, 65536> = 0;
  constructor(private before: string) {}

  get length(): int {
    return this.before.length + this.used;
  }

  text(): string {
    if (this.used > 0) this.before += $copyOf(this.room, 0, this.used);
    if (this.room.length > spare.length) spare = this.room;
    this.room = none;
    this.used = 0;
    return this.before;
  }

  set(s: string): void {
    this.before = s;
    this.used = 0;
  }

  private addSlowly(s: string): void {
    "use cold";
    const base = $baseOf(s.length > 256 ? "" : s), start = $startOf(s), needed = this.used + s.length;
    if (s.length > 256 || needed > LARGE || $hasWide(base, start, s.length)) return this.set(this.text() + s);
    if (this.room === none) this.room = takeSpare();
    if (needed > this.room.length || this.room.length > LARGE) {
      const larger = new Str8(Math.min(needed * 4 + 256, LARGE));
      $copyBytes(larger, 0, this.room, 0, this.used);
      this.room = larger;
    }
    $copyChars(this.room, this.used, base, start, s.length);
    this.used = needed;
  }

  addUnit(c: u16): void {
    "use inline";
    const at = this.used, room = this.room;
    if (c > 255 || at >= room.length) return this.addSlowly($single(c));
    room.chars[at] = c;
    this.used = at + 1;
  }

  add(s: string): void {
    "use inline";
    const at = this.used, room = this.room;
    if (!(s instanceof Str8) || at + s.length > room.length) return this.addSlowly(s);
    if (s.length === 1) return this.addUnit(s.chars[0]);
    $copyBytes(room, at, s, 0, s.length);
    this.used = at + s.length;
  }
}

export function $growing(s: string): Growing {
  return new Growing(s);
}

export function narrowBytes(s: string, zeros: u8): Uint8Array {
  const bytes = new Uint8Array(s.length + zeros);
  const base = $baseOf(s);
  const start = $startOf(s);
  if (base instanceof Str8) bytes.set($bytesOf(base.chars).subarray(start, start + s.length));
  else for (let i = 0; i < s.length; i++) bytes[i] = Math.min(base.chars[start + i], 255);
  return bytes;
}

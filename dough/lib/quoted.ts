import { specialBits } from "../bun/simd/scan.ts";
import { atom } from "./memory.ts";
import { $bytesOf, $ctz64, $isTask, $textNew } from "./primitives.ts";
import { $half, Cpu, crc32c64, equalBits, isZero, load, loadPart, simd128, splat8, store, withAvx2, xor } from "./simd.ts";

// ── from bytes to strings ──

type Found<R> = (s: string, after: usize) => R;
type Other<R> = (isControl: boolean) => R;
type Rest = () => View<Uint8Array>;

const recent: Fixed<Str8> = fixed<Str8>(1024, new Str8(0));
/** What each of them was made from, and what followed. */
const beginnings = new Uint8Array(65536);

function fewAreSame(a: Uint8Array, b: Uint8Array): boolean {
  "use inline";
  const count = a.length;
  if (count >= 16) {
    const d = simd128();
    return isZero(xor(load(d, a, 0), load(d, b, 0))) && isZero(xor(load(d, a, count - 16), load(d, b, count - 16)));
  }
  if (count >= 8) return load64(a, 0) === load64(b, 0) && load64(a, count - 8) === load64(b, count - 8);
  if (count >= 4) return load32(a, 0) === load32(b, 0) && load32(a, count - 4) === load32(b, count - 4);
  return count === 0 || (a[0] === b[0] && a[count >> 1] === b[count >> 1] && a[count - 1] === b[count - 1]);
}

function areSame<W>(d: Cpu<W>, a: Uint8Array, b: Uint8Array): boolean {
  "use inline";
  const count = a.length;
  if (count !== b.length) return false;
  if (count < d.bytes) return fewAreSame(a, b);
  for (let i = 0; i + d.bytes < count; i += d.bytes) if (!isZero(xor(load(d, a, i), load(d, b, i)))) return false;
  return isZero(xor(load(d, a, count - d.bytes), load(d, b, count - d.bytes)));
}

/** What is before a short one counts too, if `isMember`. */
function placeOf(bytes: Uint8Array, from: usize, count: Int<0, 255>, isMember: boolean): Int<0, 1023> {
  "use inline";
  if (isMember) return crc32c64(crc32c64(count, load64(bytes, from - 8 + count)), load64(bytes, from - 8 + ((count + 1) >> 1))) & 1023;
  const last = count > 8 ? count - 8 : 0;
  const half = u64(((last + 8 - count) << 2) & 63);
  const end = wrapU64(wrapU64(load64(bytes, from + last) << half) << half);
  return crc32c64(crc32c64(count, end), count > 8 ? load64(bytes, from + (last >> 1)) : 0n) & 1023;
}

/** What comes again is going to be compared with literals. */
function asWord(place: Int<0, 1023>): Str8 {
  "use noinline";
  const it: string = $isTask() ? recent[place] : atom(recent[place]);
  if (it instanceof Str8) recent[place] = it;
  return recent[place];
}

/** From `from` to the next quote, if `keptText` has made that, and it is at hand. `found` is also told what follows the quote. */
export function recentText<W, R>(d: Cpu<W>, bytes: Uint8Array, from: usize, isMember: boolean, found: Found<R>, otherwise: () => R): R {
  "use inline";
  requires(8 <= from && from + 72 <= bytes.length);
  const first = load(d, bytes, from);
  const quotes = equalBits(first, splat8(d, 34));
  if (quotes !== 0n) {
    const count = $ctz64(quotes) & 63;
    const place = placeOf(bytes, from, count, isMember);
    const others = equalBits(first, load(d, beginnings, place * 64)) ^ 0xffffffffffffffffn;
    if ((others & (quotes ^ wrapU64(quotes - 1n))) === 0n) return found(recent[place].hash >= 0x80000000 || count > 24 ? recent[place] : asWord(place), from + count + 1);
  }
  return otherwise();
}

/** How far it is to the first byte for which there is a bit, or -1 if that is far. */
function distance<W>(d: Cpu<W>, bytes: Uint8Array, from: usize, bitsOf: (some: U8<W>) => u64): Int<-1, 255> {
  "use inline";
  for (let i = 0; i <= 192 && from + i + 72 <= bytes.length; i += d.bytes) {
    const bits = bitsOf(load(d, bytes, from + i));
    if (bits !== 0n) return i + ($ctz64(bits) & 63);
  }
  return -1;
}

/** The same for those that are too long for it. */
export function recentLongText<W>(d: Cpu<W>, bytes: Uint8Array, from: usize): string | null {
  "use inline";
  requires(8 <= from);
  const count = distance(d, bytes, from, some => equalBits(some, splat8(d, 34)));
  if (count < d.bytes || from + count > bytes.length) return null;
  const known = recent[placeOf(bytes, from, count, true)];
  return areSame(d, $bytesOf(known.chars), bytes.subarray(from, from + count)) ? known : null;
}

function otherText(bytes: Uint8Array, from: usize, count: u8): string {
  "use noinline";
  return count === 1 ? $single(bytes[from]) : count === 0 ? "" : $fromLatin1(bytes.subarray(from, from + count));
}

/** From `from` to the next quote. It leaves escapes, control characters and long ones to `otherwise`, which is told if it is the second. */
export function newText<W, R>(d: Cpu<W>, bytes: Uint8Array, from: usize, found: Found<R>, otherwise: Other<R>): R {
  "use inline";
  const count = distance(d, bytes, from, some => specialBits(d, some));
  if (count < 0 || from + count >= bytes.length) return otherwise(false);
  if (bytes[from + count] !== 34) return otherwise(bytes[from + count] < 32);
  if (count >= 2 && count <= 16 && from + 16 <= bytes.length) return found($textNew(load(simd128(), bytes, from), count), from + count + 1);
  const wide = withAvx2(d);
  if (wide !== null && count > 16 && count <= 64) return found($partOfBytes($half(wide), bytes, from, count), from + count + 1);
  return found(otherText(bytes, from, count), from + count + 1);
}

export function keptText<W, R>(d: Cpu<W>, bytes: Uint8Array, from: usize, isMember: boolean, found: Found<R>, otherwise: Other<R>): R {
  "use inline";
  requires(8 <= from && from + 72 <= bytes.length);
  const keep = (made: string, after: usize): R => {
    if (!(made instanceof Str8) || $isTask() || after + 8 > bytes.length) return found(made, after);
    const place = placeOf(bytes, from, made.length & 255, isMember || made.length >= d.bytes);
    recent[place] = made;
    store(beginnings, place * 64, load(d, bytes, from));
    return found(made, after);
  };
  return newText(d, bytes, from, keep, otherwise);
}

// ── from strings to bytes ──

/** As JSON has it. Likewise, -1 if it is wide or long. */
export function putQuoted(to: Uint8Array, at: usize, s: string): Int<-1, 140737488355328> {
  "use noinline";
  const from = $narrowOf(s);
  if (from === null || at + from.length + 32 > to.length) return -1;
  to[at] = 34;
  let done = $quote(from, 0, from.length, to, at + 1);
  while (done.read < from.length && done.written + 24 <= to.length) {
    store32(to, done.written, 0x3030755c);
    to[done.written + 4] = 48 + ((from[done.read] >> 4) & 1);
    to[done.written + 5] = "0123456789abcdef".charCodeAt(from[done.read] & 15);
    done = $quote(from, done.read + 1, from.length, to, done.written + 6);
  }
  if (done.read < from.length || done.written >= to.length) return -1;
  to[done.written] = 34;
  return done.written + 1;
}

/**
 * A string in quotes, of which the first is there, and a comma, if it is short and that is all there is to do.
 * Returns what begins with the comma. What follows may be overwritten.
 */
export function putShortText<W>(d: Cpu<W>, to: Uint8Array, at: usize, v: unknown, otherText: Rest, noText: Rest): View<Uint8Array> {
  "use inline";
  requires(at + 67 <= to.length);
  if (!(v instanceof Str8)) return noText();
  const from = $bytesOf(v.chars);
  const count = from.length;
  if (count <= d.bytes) {
    const all = loadPart(d, from, 0, count);
    store(to, at + 1, all);
    store16(to, at + 1 + count, 0x2c22);
    if ($ctz64(specialBits(d, all)) >= count) return to.subarray(at + count + 2);
  }
  return otherText();
}

/** The same for those that are not short. */
export function putLongText<W>(d: Cpu<W>, to: Uint8Array, at: usize, v: unknown, otherwise: Rest): View<Uint8Array> {
  "use inline";
  if (!(v instanceof Str8)) return otherwise();
  const from = $bytesOf(v.chars);
  const count = from.length;
  if (count < d.bytes || at + count + 3 > to.length) return otherwise();
  const room = to.subarray(at + 1, at + 1 + count);
  check(room.length === count);
  for (let i = 0; i + d.bytes < count; i += d.bytes) {
    const some = load(d, from, i);
    if (specialBits(d, some) !== 0n) return otherwise();
    store(room, i, some);
  }
  const last = load(d, from, count - d.bytes);
  if (specialBits(d, last) !== 0n) return otherwise();
  store(room, count - d.bytes, last);
  store16(to, at + 1 + count, 0x2c22);
  return to.subarray(at + count + 2);
}

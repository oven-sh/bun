"use dough";
import { add, as16, as64, as8, crc32c64, ctz64, eq, equalBits, fractionOf, int, keptText, lane, load, load16, load32, load64 } from "dough";
import { latin1, makeRoom, min16, min8 } from "dough";
import { mulAdd16, mulAdd8, Narrow, newText, pack16, pack32, recentLongText, recentText, shuffle, simd128, splat16, splat32 } from "dough";
import { chooseBits, compress, lessBits, permute8x2, popcount64, simd512, splat8, stackGuard, store, sub } from "dough";
import { and, fixed, TextBuilder, topBits, u64, u64x2, u8x16, unitsOf, utf8Length, widest, windowAt, withUnits, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { specialBits } from "../../bun/simd/scan.ts";
import * as E from "../index.ts";
import { JSArray, JSObject, NO_SHAPE, P, PlainObject, realm, setTop, Shape, stack, vm } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { allWidened, keyFor, Parser, quiet, widenAll } from "./json-parse.ts";

// It expects what it has seen before. `Parser` does what is rare, what is wrong, and the last bytes of a long text.

const enum Then {
  Unexpected = 0,
  Anything = 1,
  Digits = 2,
  /** There are no more members. */
  End = 4,
  /** The first unit of these is part of the head. */
  Text = 8,
  Members = 16,
  Elements = 32,
}

/** To a shape, or to the end of an object. */
export class Lead {
  /** What was last written between the value before and the next one. */
  readonly head: Inline<Uint8Array, 64> = new Uint8Array(64);
  /** A bit for each byte of it that counts. */
  used: u64 = 0xffffffffffffffffn;
  size: Int<0, 64> = 0;
  /** How many strings in a row were new. */
  news: u8 = 0;
  next: Lead = this;
  other: Lead = this;
  end: Lead | null = null;
  /** Where the objects begin that are in the value, or in what has not been expected after it. */
  private inside: Lead | null = null;

  constructor(
    readonly shape: Shape,
    readonly count: u8,
    public then: Then,
  ) {}

  private makeEntry(): Lead {
    "use noinline";
    return (this.inside = leadTo(realm.objectShape, Then.Unexpected));
  }

  entry(): Lead {
    "use inline";
    return this.inside ?? this.makeEntry();
  }

  learn(bytes: Uint8Array, from: usize, size: Int<1, 64>): void {
    this.head.set(bytes.subarray(from, from + 64));
    this.size = size;
    this.used = 0xffffffffffffffffn >> u64(64 - size);
  }

  expect(next: Lead): void {
    if (next === this.next) return;
    this.other = this.next;
    this.next = next;
  }
}

const UNEXPECTED = new Lead(NO_SHAPE, 0, Then.Unexpected);
const FAR_END = new Lead(NO_SHAPE, 0, Then.End);
const BRACE = new Lead(NO_SHAPE, 0, Then.End);
BRACE.learn(new Uint8Array(64).fill(125), 0, 1);

function leadTo(shape: Shape, then: Then): Lead {
  const made = new Lead(shape, shape.count & 255, then);
  made.next = made.other = UNEXPECTED;
  return made;
}

/** By the shape and the first units of the key. */
const guesses = fixed<Lead>(1024, UNEXPECTED);
E.asCache(() => void guesses.fill(UNEXPECTED));

/** Members or elements that wait on the stack until their object or array is made. */
const MOST = 64;
/** What has to be left for a head and the beginning of a value. */
const AHEAD = 152;
const TOO_MANY_NEWS = 32;
const ZEROS: u64 = 0x3030303030303030n;
const padded = new Uint8Array(16384);

class Found implements Value {
  constructor(
    readonly value: JS,
    readonly end: usize,
  ) {}
}

class Reader implements Value {
  at: usize = 0;
  /** Of long arrays. */
  readonly elements: (JS | Empty)[] = [];
  /** So much of the stack is in use, but for `MOST`. */
  top: u32 = 0;
  /** So much was in use before. */
  readonly bottom: u32 = vm.top;
  constructor(readonly text: string) {}

  slowly<R>(at: int, use: <S extends E.Units = Narrow>(p: Parser<S>) => R): R {
    "use inline";
    const units = unitsOf(this.text);
    if (units instanceof Narrow) return this.with(new Parser(this.text, units, false), at, p => use(p));
    return this.with(new Parser(this.text, units, false), at, p => use(p));
  }

  private with<S extends E.Units, R>(p: Own<Parser<S>>, at: int, use: (p: Parser<S>) => R): R {
    "use inline";
    p.moveTo(at);
    const result = use(p);
    this.at = p.position();
    return result;
  }

  value(at: int): Found {
    "use noinline";
    const v = this.slowly(at, p => p.value(0));
    return new Found(v, this.at);
  }

  /** `after` is after the quote. */
  longText(after: int): Found {
    "use noinline";
    const s = this.slowly(after - 1, p => p.string());
    return new Found(s, this.at);
  }

  goesOn(at: int, close: u16): boolean {
    "use noinline";
    return this.slowly(at, p => p.goesOn(close));
  }

  /** What follows a brace or a value, up to the next value. */
  key(at: int, isFirst: boolean): Key | null {
    "use noinline";
    return this.slowly(at, p => p.nextKey(isFirst));
  }
}

function afterSpaces(bytes: Uint8Array, from: usize): usize {
  const d = simd128();
  const spaces = u8x16(32, 255, 255, 255, 255, 255, 255, 255, 255, 9, 10, 255, 255, 13, 255, 255);
  let at: int = from;
  for (; at + 16 <= bytes.length; at += 16) {
    const some = load(d, bytes, at);
    const others = equalBits(shuffle(spaces, some), some) ^ 0xffffn;
    if (others !== 0n) return at + ctz64(others);
  }
  return at;
}

// ── numbers ──

const TENS = new BigUint64Array(20);
for (let i = 0; i < 20; i++) TENS[i] = i === 0 ? 1n : TENS[i - 1] * 10n;

class Digits implements Value {
  constructor(
    readonly value: u64,
    readonly count: Int<0, 16>,
  ) {}
}

function upToSixteen(bytes: Uint8Array, at: usize): Digits {
  "use inline";
  const d = simd128();
  const some = sub(load(d, bytes, at), splat8(d, 48));
  const count = Math.min(ctz64(topBits(eq(min8(some, splat8(d, 9)), some)) ^ 0x1ffffn), 16);
  const last = shuffle(some, add(u8x16(240, 241, 242, 243, 244, 245, 246, 247, 248, 249, 250, 251, 252, 253, 254, 255), splat8(d, count)));
  const fours = mulAdd16(mulAdd8(last, as8(splat16(d, 0x010a))), as16(splat32(d, 0x00010064)));
  const eights = lane(as64(mulAdd16(pack32(fours, fours), as16(splat32(d, 0x00012710)))), 0);
  return new Digits(wrapU64((eights & 0xffffffffn) * 100000000n + (eights >> 32n)), count);
}

/** `from` is where it begins, with its sign. */
function fraction<W extends Width>(d: Cpu<W>, r: Reader, bytes: Uint8Array, from: usize, whole: u64, point: usize): Found {
  "use noinline";
  if (point + 24 > bytes.length || from > point) return r.value(from);
  const some = upToSixteen(bytes, point + 1);
  let digits = wrapU64(whole * TENS[some.count] + some.value);
  let places: int = some.count;
  let c = bytes[point + 1 + places];
  for (; (c ^ 48) < 10 && places < 19; c = bytes[point + 1 + ++places]) digits = wrapU64(digits * 10n + u64(c ^ 48));
  if (places === 0 || (whole !== 0n && point - from + places > 19) || (c ^ 48) < 10 || (c | 32) === 101) return r.value(from);
  const v = fractionOf(digits, places);
  return new Found(bytes[from] === 45 ? -v : v, point + 1 + places);
}

function longNumber<W extends Width>(d: Cpu<W>, r: Reader, bytes: Uint8Array, from: usize, at: usize): Found {
  "use noinline";
  if (at + 24 > bytes.length) return r.value(from);
  const whole = upToSixteen(bytes, at);
  const end = at + whole.count;
  const c = bytes[end];
  if (whole.count === 0 || whole.count === 16 || (whole.count > 1 && bytes[at] === 48) || (c | 32) === 101) return r.value(from);
  if (c === 46) return fraction(d, r, bytes, from, whole.value, end);
  const v: number = int(whole.value);
  return new Found(at > from ? -v : v, end);
}

/** For a point and for the letters of an exponent, as `shortNumber` sees them. */
const GOES_ON: u64 = 0x20000040200000n;

/** `otherwise` is for what does not begin with a digit, or has more than seven. */
function shortNumber<W extends Width>(d: Cpu<W>, r: Reader, bytes: Uint8Array, at: usize, otherwise: () => Found): Found {
  "use inline";
  const digits = load64(bytes, at) ^ ZEROS;
  const bits = ctz64((wrapU64(digits + 0x7676767676767676n) | digits) & 0x8080808080808080n) & 120;
  if ((bits - 8) >>> 0 > 48 || ((digits & 255n) === 0n && bits > 8)) return otherwise();
  const s = simd128();
  const twos = mulAdd8(as8(u64x2(wrapU64(digits << u64((64 - bits) & 63)), 0n)), as8(splat16(s, 0x010a)));
  const fours = mulAdd16(twos, as16(splat32(s, 0x00010064)));
  const whole = lane(mulAdd16(pack32(fours, fours), as16(splat32(s, 0x00012710))), 0);
  const end = at + ((bits >> 3) & 7);
  if (((GOES_ON >> ((digits >> u64(bits & 63)) & 63n)) & 1n) === 0n) return new Found(whole | 0, end);
  return bytes[end] === 46 ? fraction(d, r, bytes, at, u64(whole), end) : r.value(at);
}

// ── strings ──

const UNESCAPED = new Uint8Array(256);
for (let i = 0; i < 8; i++) UNESCAPED['"\\/bfnrt'.charCodeAt(i)] = '"\\/\b\f\n\r\t'.charCodeAt(i);

const EVEN = 0x5555555555555555n;

/** Of backslashes in a row the first, the third and so on begin an escape. They are dropped. */
function unquoteWidely(d: Cpu<512, "avx512">, r: Reader, bytes: Uint8Array, room: Uint8Array): int {
  const low = load(d, UNESCAPED, 0), high = load(d, UNESCAPED, 64);
  let at = r.at;
  let put: usize = 0;
  while (at + 72 <= bytes.length && put + 72 <= room.length) {
    const some = load(d, bytes, at), slashes = equalBits(some, splat8(d, 92));
    const fromOdd = wrapU64(slashes & (slashes + (slashes & ~(slashes << 1n) & EVEN)));
    const begin = wrapU64((slashes & ~fromOdd & EVEN) | (fromOdd & ~EVEN)), escaped = wrapU64(begin << 1n);
    const meant = permute8x2(d, low, high, some), unknown = escaped & (equalBits(meant, splat8(d, 0)) | topBits(some));
    const ends = wrapU64(equalBits(some, splat8(d, 34)) & ~escaped) | lessBits(d, some, splat8(d, 32)) | (unknown >> 1n);
    const stops = ends | (begin & 0x8000000000000000n), taken = wrapU64((stops & (0n - stops)) - 1n), kept = wrapU64(taken & ~begin);
    store(room, put, compress(d, chooseBits(d, escaped, meant, some), kept));
    at += popcount64(taken);
    put += popcount64(kept);
    if (ends !== 0n) break;
  }
  r.at = at;
  return put;
}

/** From `r.at`, which it moves, as far as that is simple. Returns how much it has put there. */
function unquote<W extends Width>(d: Cpu<W>, r: Reader, bytes: Uint8Array, room: Uint8Array): int {
  "use inline";
  const most = simd512();
  if (most !== null) return unquoteWidely(most, r, bytes, room);
  let at = r.at;
  let put: usize = 0;
  while (at + 72 <= bytes.length && put + 72 <= room.length) {
    const some = load(d, bytes, at);
    store(room, put, some);
    const count = Math.min(ctz64(specialBits(d, some)), d.bytes);
    at += count;
    put += count;
    if (count === d.bytes) continue;
    const c = UNESCAPED[bytes[at + 1]];
    if (bytes[at] !== 92 || c === 0) break;
    room[put++] = c;
    at += 2;
  }
  r.at = at;
  return put;
}

function codeAt(bytes: Uint8Array, at: usize): Int<-1, 65535> {
  let code = 0;
  for (let i = 0; i < 4; i++) {
    const c = bytes[at + i];
    const digit = (c ^ 48) < 10 ? c ^ 48 : (c | 32) >= 97 && (c | 32) <= 102 ? (c | 32) - 87 : -1;
    if (digit < 0) return -1;
    code = ((code << 4) | digit) & 65535;
  }
  return code;
}

function endOfPlain<W extends Width>(d: Cpu<W>, bytes: Uint8Array, from: usize): usize {
  "use inline";
  let at = from;
  for (; at + d.bytes <= bytes.length; at += d.bytes) {
    const bits = specialBits(d, load(d, bytes, at));
    if (bits !== 0n) return at + ctz64(bits);
  }
  while (at < bytes.length && bytes[at] >= 32 && bytes[at] !== 34 && bytes[at] !== 92) at++;
  return at;
}

/** Where the text ends, or 0 if it is wrong */
function unquoteRest(bytes: Uint8Array, from: usize, out: TextBuilder): usize {
  for (let at = from; at < bytes.length && bytes[at] >= 32; at++) {
    if (bytes[at] === 34) return at + 1;
    const isEscape = bytes[at] === 92, next = isEscape && at + 1 < bytes.length ? bytes[at + 1] : 0;
    const code = !isEscape ? bytes[at] : next !== 117 ? UNESCAPED[next] || -1 : at + 6 <= bytes.length ? codeAt(bytes, at + 2) : -1;
    if (code < 0) return 0;
    out.addCode(code);
    if (isEscape) at += next === 117 ? 5 : 1;
  }
  return 0;
}

function withEscapes<W extends Width>(d: Cpu<W>, r: Reader, bytes: Uint8Array, from: usize, hasControl: boolean): Found {
  "use noinline";
  if (hasControl) return r.longText(from);
  const end = endOfPlain(d, bytes, from);
  if (end < bytes.length && bytes[end] === 34) return new Found(latin1(bytes.subarray(from, end)), end + 1);
  const out = new TextBuilder();
  r.at = from;
  while (out.write(256, room => unquote(d, r, bytes, room)) && r.at + 72 <= bytes.length) {
    const c = bytes[r.at];
    if (c === 34) return new Found(out.finish(), r.at + 1);
    if (c < 32 || (c === 92 && bytes[r.at + 1] !== 117 && UNESCAPED[bytes[r.at + 1]] === 0)) break;
    for (; r.at + 72 <= bytes.length && load16(bytes, r.at) === 0x755c; r.at += 6) {
      const code = codeAt(bytes, r.at + 2);
      if (code < 0) return r.longText(from);
      out.addCode(code);
    }
  }
  const after = r.at + 72 > bytes.length ? unquoteRest(bytes, r.at, out) : 0;
  if (after > 0) return new Found(out.finish(), after);
  out.release();
  return r.longText(from);
}

function otherText<W extends Width>(d: Cpu<W>, r: Reader, bytes: Uint8Array, from: usize, lead: Lead, isMember: boolean): Found {
  "use noinline";
  if (from < 8 || from + 72 > bytes.length) return r.longText(from);
  const known = recentLongText(d, bytes, from);
  lead.news = known !== null ? 0 : (lead.news + 1) & 255;
  if (known !== null) return new Found(known, from + known.length + 1);
  const found = (s: string, after: usize): Found => new Found(s, after);
  return keptText(d, bytes, from, isMember, found, (isControl: boolean): Found => withEscapes(d, r, bytes, from, isControl));
}

function text<W extends Width>(d: Cpu<W>, r: Reader, bytes: Uint8Array, from: usize, lead: Lead, isMember: boolean): Found {
  "use inline";
  if (lead.news >= TOO_MANY_NEWS || from < 8) {
    lead.news = (lead.news + 1) & 255;
    const made = (s: string, after: usize): Found => new Found(s, after);
    return newText(d, bytes, from, made, (isControl: boolean): Found => withEscapes(d, r, bytes, from, isControl));
  }
  const found = (s: string, after: usize): Found => {
    lead.news = 0;
    return new Found(s, after);
  };
  return recentText(d, bytes, from, isMember, found, () => otherText(d, r, bytes, from, lead, isMember));
}

// ── what holds values ──

function value<W extends Width>(d: Cpu<W>, r: Reader, bytes: Uint8Array, at: usize, base: u32, under: Lead): Found {
  "use inline";
  const c = bytes[at];
  if ((c ^ 48) < 10) return shortNumber(d, r, bytes, at, () => longNumber(d, r, bytes, at, at));
  if (c === 123) return object(d, r, bytes, at + 1, base, under);
  if (c === 34) return text(d, r, bytes, at + 1, under, false);
  if (c === 91) return array(d, r, bytes, at + 1, base, under);
  const word = load32(bytes, at);
  if (word === 0x65757274) return new Found(true, at + 4);
  if (word === 0x6c6c756e) return new Found(null, at + 4);
  if (word === 0x736c6166 && bytes[at + 4] === 101) return new Found(false, at + 5);
  if (c === 45) return longNumber(d, r, bytes, at, at + 1);
  return c <= 32 ? anyValue(d, r, bytes, at, base, under) : r.value(at);
}

function anyValue<W extends Width>(d: Cpu<W>, r: Reader, bytes: Uint8Array, from: usize, base: u32, under: Lead): Found {
  "use noinline";
  const at = afterSpaces(bytes, from);
  return at + AHEAD > bytes.length || bytes[at] <= 32 ? r.value(at) : value(d, r, bytes, at, base, under);
}

function isAt<W extends Width>(d: Cpu<W>, lead: Lead, bytes: Uint8Array, at: usize): boolean {
  "use inline";
  let same = equalBits(load(d, bytes, at), load(d, lead.head, 0));
  if (d.bytes === 16) same |= wrapU64(equalBits(load(d, bytes, at + 16), load(d, lead.head, 16)) << 16n);
  return ((same ^ 0xffffffffffffffffn) & lead.used) === 0n;
}

function placeOfGuess(shape: Shape, bytes: Uint8Array, key: usize): Int<0, 1023> {
  "use inline";
  const word = load64(bytes, key);
  const quotes = word ^ 0x2222222222222222n;
  const first = wrapU64(quotes - 0x0101010101010101n) & 0x8080808080808080n & (quotes ^ 0xffffffffffffffffn);
  return crc32c64(shape.hash, word & (first ^ wrapU64(first - 1n))) & 1023;
}

function toEnd(lead: Lead, bytes: Uint8Array, from: usize, size: int, most: int): Lead {
  if (size > most) return FAR_END;
  const end = size === 1 ? BRACE : (lead.end ??= leadTo(NO_SHAPE, Then.End));
  if (size > 1) end.learn(bytes, from, size);
  lead.expect(end);
  return end;
}

function toMember(lead: Lead, bytes: Uint8Array, from: usize, to: int, then: Then): Lead | null {
  const key = keyFor(bytes, from, to);
  const shape = typeof key === "string" ? lead.shape.followedBy(key, P.All) : null;
  return shape === null ? null : (shape.lead ??= leadTo(shape, then));
}

/** It leaves `r.at` after the head. */
function lookUp<W extends Width>(d: Cpu<W>, r: Reader, bytes: Uint8Array, from: usize, lead: Lead): Lead {
  "use noinline";
  r.at = from;
  if (from + 2 * AHEAD > bytes.length) return UNEXPECTED;
  const most = Math.max(d.bytes, 32);
  let at: int = bytes[from] > 32 ? from : afterSpaces(bytes, from);
  if (at - from > 64) return UNEXPECTED;
  if (bytes[at] === 125) {
    r.at = at + 1;
    return toEnd(lead, bytes, from, at + 1 - from, most);
  }
  if (lead.count > 0 && bytes[at++] !== 44) return UNEXPECTED;
  if (bytes[at] <= 32) at = afterSpaces(bytes, at);
  if (at - from > 64 || bytes[at] !== 34 || lead.count >= MOST) return UNEXPECTED;
  const place = placeOfGuess(lead.shape, bytes, at + 1);
  const guess = guesses[place];
  if (guess.shape.above === lead.shape && isAt(d, guess, bytes, from)) {
    r.at = from + guess.size;
    lead.expect(guess);
    return guess;
  }
  let stop = at + 1;
  while (stop < at + 64 && bytes[stop] !== 34 && bytes[stop] !== 92 && bytes[stop] >= 32) stop++;
  if (bytes[stop] !== 34 || bytes[stop + 1] !== 58) return UNEXPECTED;
  const begins = bytes[stop + 2] === 32 ? stop + 3 : stop + 2;
  const c = bytes[begins];
  const then = c === 34 ? Then.Text : c === 123 ? Then.Members : c === 91 ? Then.Elements : (c ^ 48) < 10 ? Then.Digits : Then.Anything;
  const next = toMember(lead, bytes, at + 1, stop, then);
  if (next === null) return UNEXPECTED;
  if (next.then !== then && next.then !== Then.Anything) {
    if (next.size > 1 && next.then >= Then.Text) next.learn(next.head.slice(), 0, next.size - 1);
    next.then = Then.Anything;
  }
  r.at = next.then < Then.Text ? begins : begins + 1;
  if (r.at - from > most) return next;
  next.learn(bytes, from, r.at - from);
  lead.expect(next);
  return (guesses[place] = next);
}

function filled(shape: Shape, values: Window<JS>, count: u8, room: u8): PlainObject {
  "use inline";
  const o = new PlainObject(shape, room).withBadge();
  for (let i = 0; i < count; i++) o.inline[i] = values.get(i);
  return o;
}

function withFew<A extends u8[]>(shape: Shape, values: Window<JS>, ...slots: A): PlainObject {
  "use inline";
  const o = new PlainObject(shape, slots.length).withBadge();
  const few = slots.map(i => values.get(i));
  few.map((v, i) => (o.inline[i] = v));
  return o;
}

function complete(lead: Lead, values: Window<JS>): PlainObject {
  "use inline";
  const shape = lead.shape;
  switch (lead.count) {
    case 0:
      return new PlainObject(shape, 4).withBadge();
    case 1:
      return withFew(shape, values, 0);
    case 2:
      return withFew(shape, values, 0, 1);
    case 3:
      return withFew(shape, values, 0, 1, 2);
    case 4:
      return withFew(shape, values, 0, 1, 2, 3);
    case 5:
      return withFew(shape, values, 0, 1, 2, 3, 4);
    case 6:
      return withFew(shape, values, 0, 1, 2, 3, 4, 5);
    case 7:
      return withFew(shape, values, 0, 1, 2, 3, 4, 5, 6);
    case 8:
      return withFew(shape, values, 0, 1, 2, 3, 4, 5, 6, 7);
    default:
      return filled(shape, values, lead.count, lead.count);
  }
}

function unexpected<W extends Width>(d: Cpu<W>, r: Reader, bytes: Uint8Array, from: usize, base: u32, lead: Lead): Found {
  "use noinline";
  const o = filled(lead.shape, windowAt(stack, base) as Window<JS>, lead.count, (lead.count + 4) & 255);
  for (let key = r.key(from, lead.count === 0); key !== null; ) {
    const found = anyValue(d, r, bytes, r.at, (base + 8) >>> 0, lead.entry());
    const slot = o.shape.find(key);
    if (slot >= 0) o.setSlot(slot, found.value);
    else o.appendUnseen(key, found.value, true);
    key = r.key(found.end, false);
  }
  o.shape.isGrowing = false;
  return new Found(o, r.at);
}

/** Each level takes some of it, so this is also where the other stack is looked at. */
function withMoreStack<W extends Width>(d: Cpu<W>, r: Reader, bytes: Uint8Array, from: usize, base: u32, under: Lead): Found {
  "use noinline";
  stackGuard();
  if (base + 2048 > E.STACK_LIMIT || base - r.bottom > 8192) return r.value(from);
  const before = r.top;
  r.top = base + 1024;
  setTop(base + 1024 + MOST);
  const found = anyValue(d, r, bytes, from, base, under);
  r.top = before;
  return found;
}

/** `from` is after the brace. */
function object<W extends Width>(d: Cpu<W>, r: Reader, bytes: Uint8Array, from: usize, base: u32, under: Lead): Found {
  "use noinline";
  if (base >= r.top) return withMoreStack(d, r, bytes, from - 1, base, under);
  const values = windowAt(stack, base) as Window<JS>;
  const full = bytes.length - AHEAD;
  let lead = under.entry();
  let at = from;
  for (;;) {
    if (at > full) return unexpected(d, r, bytes, at, base, lead);
    let next = lead.next;
    let begins: usize;
    if (isAt(d, next, bytes, at)) {
      begins = at + next.size;
    } else if (isAt(d, lead.other, bytes, at)) {
      next = lead.other;
      lead.expect(next);
      begins = at + next.size;
    } else {
      next = lookUp(d, r, bytes, at, lead);
      begins = r.at;
      if (begins - 64 > full) return unexpected(d, r, bytes, at, base, lead);
    }
    const then = next.then;
    const place = lead.count;
    const above = (base + 8 + place) >>> 0;
    const from = begins, to = next;
    let found: Found;
    if ((then & Then.Text) !== 0) found = text(d, r, bytes, from, to, true);
    else if ((then & Then.Digits) !== 0) found = shortNumber(d, r, bytes, from, () => anyValue(d, r, bytes, from, above, to));
    else if ((then & Then.End) !== 0) return new Found(complete(lead, values), from);
    else if ((then & Then.Members) !== 0) found = object(d, r, bytes, from, above, to);
    else if ((then & Then.Elements) !== 0) found = array(d, r, bytes, from, above, to);
    else if (then === Then.Anything) found = value(d, r, bytes, from, above, to);
    else return unexpected(d, r, bytes, from, base, lead);
    values.set(place, found.value);
    at = found.end;
    lead = next;
  }
}

function listOf<A extends u8[]>(values: Window<JS>, ...places: A): JSArray {
  "use inline";
  const made = E.withRoomFor(places.length);
  makeRoom(made.elems, places.length);
  for (const i of places) made.elems.push(values.get(i));
  return made;
}

function longList(r: Reader, values: Window<JS>, count: int): JSArray {
  "use noinline";
  E.checkRoom(count);
  const elems: (JS | Empty)[] = [];
  makeRoom(elems, count);
  for (let i = 0; i < count && i < MOST; i++) elems.push(values.get(i));
  if (count > MOST) elems.push(...r.elements.splice(r.elements.length - count + MOST));
  return E.newArray(elems);
}

/** `from` is after the bracket. */
function array<W extends Width>(d: Cpu<W>, r: Reader, bytes: Uint8Array, from: usize, base: u32, under: Lead): Found {
  "use noinline";
  const full = bytes.length - AHEAD;
  let at = from;
  if (at > full) return r.value(from - 1);
  if (bytes[at] === 93) return new Found(new JSArray(realm.arrayShape, []), at + 1);
  if (base >= r.top) return withMoreStack(d, r, bytes, from - 1, base, under);
  if (bytes[at] <= 32) {
    at = afterSpaces(bytes, at);
    if (at > full || bytes[at] === 93) return r.value(from - 1);
  }
  const values = windowAt(stack, base) as Window<JS>;
  let count: usize = 0;
  for (;;) {
    const above = (base + 8 + Math.min(count, MOST)) >>> 0;
    const from = at;
    let found: Found;
    if (from > full) found = r.value(from);
    else found = bytes[from] === 123 ? object(d, r, bytes, from + 1, above, under) : value(d, r, bytes, from, above, under);
    if (count < MOST) values.set(count, found.value);
    else r.elements.push(found.value);
    count++;
    if (found.end < bytes.length) {
      at = found.end + 1;
      if (bytes[found.end] === 44) continue;
      if (bytes[found.end] === 93) break;
    }
    const goesOn = r.goesOn(found.end, 93);
    at = r.at;
    if (!goesOn) break;
  }
  if (count === 1) return new Found(listOf(values, 0), at);
  if (count === 2) return new Found(listOf(values, 0, 1), at);
  if (count === 3) return new Found(listOf(values, 0, 1, 2), at);
  return new Found(count === 4 ? listOf(values, 0, 1, 2, 3) : longList(r, values, count), at);
}

/** What there is in a text with a value on each line. */
export class Lines {
  readonly values: (JS | Empty)[] = [];
  /** Where the last value ends. */
  read: usize = 0;
  isDone = false;
  isWrong = false;
}

function eachLine<W extends Width>(d: Cpu<W>, text: string, bytes: Uint8Array, lines: Lines): void {
  const r = new Reader(text);
  const top = vm.top;
  const under = (realm.objectShape.lead ??= leadTo(realm.objectShape, Then.Unexpected));
  r.slowly(0, p => p.endsLine());
  for (let at = r.at; at < text.length; ) {
    const found = withMoreStack(d, r, bytes, at, top, under);
    E.checkRoom(lines.values.push(found.value));
    at = lines.read = found.end;
    if (at + 1 < bytes.length && bytes[at] === 10 && bytes[at + 1] > 32) {
      at++;
      continue;
    }
    lines.isWrong = !r.slowly(at, p => p.endsLine());
    if (lines.isWrong) return setTop(top);
    at = r.at;
  }
  lines.isDone = true;
  setTop(top);
}

function all(text: string, bytes: Uint8Array, lines: Lines | null): JS {
  if (lines !== null) return void widest(d => eachLine(d, text, bytes, lines));
  const r = new Reader(text);
  const top = vm.top;
  const under = (realm.objectShape.lead ??= leadTo(realm.objectShape, Then.Unexpected));
  const found = widest(d => withMoreStack(d, r, bytes, 0, top, under));
  setTop(top);
  if (found.end !== text.length) r.slowly(found.end, p => p.finish());
  return found.value;
}

/** What does not fit in a byte becomes 0, which is as little at home in JSON as what follows the end. */
function narrowInto(bytes: Uint8Array, units: Uint16Array): void {
  const d = simd128();
  const low = (at: int): u16x8 => and(load(d, units, at), eq(min16(load(d, units, at), splat16(d, 255)), load(d, units, at)));
  let i = 0;
  for (; i + 16 <= units.length && i + 16 <= bytes.length; i += 16) store(bytes, i, pack16(low(i), low(i + 8)));
  for (; i < units.length; i++) bytes[i] = units[i] > 255 ? 0 : units[i];
}

function ofBytes(text: string, bytes: Uint8Array, lines: Lines | null): JS {
  if (bytes.length + 2 * AHEAD > padded.length) return all(text, bytes, lines);
  padded.set(bytes);
  padded.fill(0, bytes.length, bytes.length + 2 * AHEAD);
  return all(text, padded, lines);
}

function ofUnits(text: string, units: Uint16Array, lines: Lines | null): JS {
  if (units.length + 2 * AHEAD > padded.length) {
    const bytes = new Uint8Array(units.length + 2 * AHEAD);
    narrowInto(bytes, units);
    return all(text, bytes, lines);
  }
  narrowInto(padded, units);
  padded.fill(0, units.length, units.length + 2 * AHEAD);
  return all(text, padded, lines);
}

export function parseJSON(text: string): JS {
  return withUnits(text, bytes => ofBytes(text, bytes, null), units => allWidened(ofUnits(text, units, null)));
}

/** Bytes that are not all ASCII count as decoded to 16-bit units. */
function isDecodedLatin1(text: string): boolean {
  return unitsOf(text) instanceof Narrow && utf8Length(text) > text.length;
}

export function parseDecodedJSON(text: string): JS {
  return isDecodedLatin1(text) ? allWidened(parseJSON(text)) : parseJSON(text);
}

export function parseLines(text: string, wasDecoded: boolean): Lines {
  const lines = new Lines();
  quiet.isOn = true;
  const thrown = E.attempt<JS>(
    () => withUnits(text, bytes => ofBytes(text, bytes, lines), units => ofUnits(text, units, lines)),
    thrown => thrown,
  );
  quiet.isOn = false;
  if (thrown === quiet) lines.isWrong = !quiet.isCutShort;
  else if (thrown !== undefined) throw thrown;
  if (!(unitsOf(text) instanceof Narrow) || (wasDecoded && isDecodedLatin1(text))) widenAll(lines.values);
  return lines;
}

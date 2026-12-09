import { decodeLoosely, Digits, digitValue, encodedLength, encodedText } from "../../bun/simd/base64.ts";
import { decodeHex, hexText } from "../../bun/simd/hex.ts";
import { sameLength } from "../../bun/simd/scan.ts";
import { swap64 } from "../simd.ts";
import { $bytesAsked, $isListGiven, $numberAsked, $textAsked, $wholeAsked } from "./asked.ts";
import { DOMException } from "./abort.ts";
import { $CodedRangeError, $CodedTypeError, $described, $isOutOfRange, $mustBe } from "./coded.ts";
import { $quoted } from "./inspecting.ts";
import { $Uint8Array, $View, ArrayBuffer } from "./typed.ts";

type Bytes = Lasting<Uint8Array>;

const LABELS = [
  " utf-8 utf8 unicode-1-1-utf-8 unicode11utf8 unicode20utf8 x-unicode20utf8 ",
  " utf-16le utf-16 ucs-2 unicode unicodefeff csunicode iso-10646-ucs-2 ",
  " utf-16be unicodefffe ",
  " windows-1252 latin1 ascii us-ascii iso-8859-1 iso8859-1 iso88591 iso_8859-1 iso_8859-1:1987 l1 cp1252 cp819 ibm819 x-cp1252 iso-ir-100 csisolatin1 ansi_x3.4-1968 ",
];
const FROM_128 = "€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ";

/** How many bytes at the end begin a character that may yet be completed */
export function $unfinishedUtf8(bytes: Uint8Array): int {
  for (let back = 1; back <= 3 && back <= bytes.length; back++) {
    const c = bytes[bytes.length - back], next = back > 1 ? bytes[bytes.length - back + 1] : -1;
    if ((c & 0xc0) === 0x80) continue;
    if (c < 0xc2 || c > 0xf4 || back >= (c < 0xe0 ? 2 : c < 0xf0 ? 3 : 4)) return 0;
    return next < 0 || (next >= (c === 0xe0 ? 0xa0 : c === 0xf0 ? 0x90 : 0x80) && next <= (c === 0xed ? 0x9f : c === 0xf4 ? 0x8f : 0xbf)) ? back : 0;
  }
  return 0;
}

export function $joinedBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const both = new Uint8Array(a.length + b.length);
  both.set(a);
  both.set(b, a.length);
  return both;
}

export type BufferEncoding = string;

export class TextDecoder {
  readonly encoding: string;
  readonly fatal: boolean;
  readonly ignoreBOM: boolean;
  private left = new Uint8Array(0);
  private hasBegun = false;
  private legacy: unknown = null;

  constructor(given?, options?) {
    const label = given === undefined ? "utf-8" : $textOf(given), name = asciiLower(label.trim()), names = LABELS.find(it => it.includes(" " + name + " "));
    this.encoding = names?.slice(1, names.indexOf(" ", 1)) ?? this.other(name, label);
    this.fatal = options !== undefined && "fatal" in options && options.fatal === true;
    this.ignoreBOM = options !== undefined && "ignoreBOM" in options && options.ignoreBOM === true;
  }

  $stated(): unknown[] {
    return [this.encoding, this.fatal, this.ignoreBOM];
  }

  private other(name: string, label: string): string {
    if (!$mentions("legacy()")) return check(false), "";
    const made = new $InLegacy(name, label);
    this.legacy = made;
    return made.name;
  }

  decode<T>(from?: T, options?): string {
    const goesOn = options !== undefined && "stream" in options && options.stream === true;
    if (from === undefined) return this.next(new Uint8Array(0), goesOn);
    return $asMade(from, (it): string => {
      if ($isDynamic(from) && it === undefined) return this.next(new Uint8Array(0), goesOn);
      if ($isDynamic(from) && !(it instanceof ArrayBuffer) && !$hasMember(it, "$all") && $kindOf(it) !== $Kind.Typed) throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", "TextDecoder.decode expects an ArrayBuffer or TypedArray");
      return this.next(it instanceof ArrayBuffer ? it.$bytes : $hasMember(it, "$all") ? it.$all() : it, goesOn);
    });
  }

  private isWrong(): never {
    throw new $CodedTypeError("ERR_ENCODING_INVALID_ENCODED_DATA", "The encoded data was not valid for encoding " + this.encoding);
  }

  private next(more: Uint8Array, goesOn: boolean): string {
    if ($mentions("legacy()") && this.legacy !== null) return (this.legacy as $InLegacy).decode(more, !goesOn, this.fatal) ?? this.isWrong();
    if (this.left.length === 0) return this.part(more, goesOn);
    const all = $joinedBytes(this.left, more);
    this.left = new Uint8Array(0);
    return this.part(all, goesOn);
  }

  private unfinished(bytes: Uint8Array): int {
    if (this.encoding === "utf-8") return $unfinishedUtf8(bytes);
    if (this.encoding === "windows-1252") return 0;
    const odd = bytes.length & 1, high = bytes.length - odd - (this.encoding === "utf-16le" ? 1 : 2);
    return bytes.length > 1 && (bytes[high] & 0xfc) === 0xd8 ? odd + 2 : odd;
  }

  private part(bytes: Uint8Array, goesOn: boolean): string {
    const end = goesOn ? bytes.length - this.unfinished(bytes) : bytes.length, hadBegun = this.hasBegun, text = this.text(bytes.subarray(0, end));
    this.hasBegun = goesOn && text !== null && (hadBegun || text !== "");
    if (text === null) this.isWrong();
    if (end < bytes.length) this.left = bytes.slice(end);
    return !hadBegun && !this.ignoreBOM && text.startsWith("﻿") ? text.slice(1) : text;
  }

  private text(bytes: Uint8Array): string | null {
    if (this.encoding === "utf-8") return this.fatal ? validUtf8(bytes) : $decodeUtf8(bytes);
    const out = new TextBuilder();
    if (this.encoding === "windows-1252") {
      for (const c of bytes) out.addCode(c >= 128 && c < 160 ? FROM_128.charCodeAt(c - 128) : c);
      return out.finish();
    }
    const low = this.encoding === "utf-16le" ? 0 : 1, isOdd = (bytes.length & 1) === 1;
    for (let i = 0; i + 1 < bytes.length; i += 2) out.addCode(bytes[i + low] | (bytes[i + 1 - low] << 8));
    const units = out.finish(), text = units.toWellFormed(), endsHalf = units !== "" && (units.charCodeAt(units.length - 1) & 0xfc00) === 0xd800;
    return this.fatal && (isOdd || text !== units) ? null : isOdd && !endsHalf ? text + "�" : text;
  }
}

function lowBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function fromBase64(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  return out.slice(0, decodeLoosely(lowBytes(s), out));
}

function isInvalid(): never {
  throw new DOMException("The string contains invalid characters.", "InvalidCharacterError");
}

export function btoa(s: string): string {
  if ($hasWide($baseOf(s), $startOf(s), s.length)) isInvalid();
  return encodedText(lowBytes(s), encodedLength(s.length, true), Digits.Standard);
}

function withoutBlanks(s: string): string {
  const out = new TextBuilder();
  for (let i = 0; i < s.length; i++) if (!" \t\n\f\r".includes(s[i])) out.addCode(s.charCodeAt(i));
  return out.finish();
}

function areDigits(s: string, digits: Digits): boolean {
  for (let i = 0; i < s.length; i++) if (digitValue(s.charCodeAt(i), digits) > 63) return false;
  return s.length % 4 !== 1;
}

function withoutPadding(s: string): string {
  return s.length % 4 !== 0 ? s : s.endsWith("==") ? s.slice(0, -2) : s.endsWith("=") ? s.slice(0, -1) : s;
}

export function atob(s: string): string {
  const digits = withoutPadding(withoutBlanks(s));
  if (!areDigits(digits, Digits.Standard)) isInvalid();
  return latin1(fromBase64(digits));
}

function digitsFor(options): Digits {
  return options !== undefined && "alphabet" in options && options.alphabet === "base64url" ? Digits.Url : Digits.Standard;
}

export abstract class $Uint8Array$bytes {
  static fromBase64(s: string, options?): $Uint8Array {
    const how: string = options !== undefined && "lastChunkHandling" in options ? (options.lastChunkHandling ?? "loose") : "loose", alphabet = digitsFor(options);
    const all = withoutBlanks(s), isCut = how === "stop-before-partial" && all.length % 4 !== 0, digits = withoutPadding(isCut ? all.slice(0, all.length & ~3) : all), rest = digits.length % 4;
    check(!isCut || areDigits(all + (all.length % 4 === 1 ? "A" : ""), alphabet));
    const isLoose = rest > 0 && (all.length % 4 !== 0 || (digitValue(digits.charCodeAt(digits.length - 1), alphabet) & (rest === 2 ? 15 : 3)) !== 0);
    if (!areDigits(digits, alphabet) || (how === "strict" && isLoose)) throw new SyntaxError("Uint8Array.fromBase64 requires a valid base64 string");
    return $Uint8Array.$of(fromBase64(digits));
  }

  static fromHex(s: string): $Uint8Array {
    if (s.length % 2 !== 0) throw new SyntaxError("Uint8Array.fromHex requires a string of even length");
    const bytes = bytesOf(s, "hex");
    if (bytes.length * 2 < s.length || $hasWide($baseOf(s), $startOf(s), s.length)) throw new SyntaxError('Uint8Array.prototype.fromHex requires a string containing only "0123456789abcdefABCDEF"');
    return $Uint8Array.$of(bytes);
  }

  toBase64(options?): string {
    return encodedText(this.$items, encodedLength(this.$items.length, !(options !== undefined && "omitPadding" in options && options.omitPadding === true)), digitsFor(options));
  }

  toHex(): string {
    return hexText(this.$items);
  }
}

const ENCODINGS = " utf8 utf-8 ucs2 ucs-2 utf16le utf-16le latin1 binary ascii base64 base64url hex ";

function isWide(encoding: string): boolean {
  return encoding === "utf16le" || encoding === "ucs2" || encoding === "utf-16le" || encoding === "ucs-2";
}

function orderOf(a: Uint8Array, b: Uint8Array): int {
  const both = Math.min(a.length, b.length), same = sameLength(a.subarray(0, both), b.subarray(0, both));
  return same < both ? (a[same] < b[same] ? -1 : 1) : a.length < b.length ? -1 : a.length > b.length ? 1 : 0;
}

function copied(from: Uint8Array, to: Uint8Array, at: int): int {
  const part = from.subarray(0, to.length - at);
  to.set(part, at);
  return part.length;
}

function repeated(what: Uint8Array, into: Uint8Array, complaint: string): void {
  if (what.length === 0) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", complaint);
  for (let at = 0; at < into.length; ) at += copied(what, into, at);
}

function mustBePlace(name: string, at: int): void {
  if (at < 0 || at > 4294967296) $isOutOfRange(name, ">= 0 && <= 4294967296", at);
}

function lengthOf(bytes: Uint8Array): int {
  return bytes.length;
}

function outside(at: int): never {
  check(at < 2 ** 52);
  throw new RangeError(at < 0 ? "byteOffset cannot be negative" : "Out of bounds access");
}

function roundedDown(given, otherwise: int): int {
  if ($fits<int>(given)) return given;
  return given === undefined ? otherwise : isFinite($numberOf(given)) ? $integerOf(Math.floor($numberOf(given))) : 0;
}

function sizeFrom(size: number): int {
  if (!(size >= 0 && size <= 4294967296)) $isOutOfRange("size", ">= 0 && <= 4294967296", size);
  return Math.trunc(size);
}

/** The name of an encoding may stand in its place. */
function placeOrName(given, name: string, otherwise: int): int {
  if (given === undefined || typeof given === "string") return otherwise;
  return $isDynamic(given) ? ($wholeAsked(given, name) as int) : given;
}

function mustLieIn(size: int, at: number, length: number): void {
  if (at < 0 || at > size || at + length > size) throw new $CodedRangeError("ERR_BUFFER_OUT_OF_BOUNDS", '"' + (at < 0 || at > size ? "offset" : "length") + '" is outside of buffer bounds');
}

function cannotBeFrom(x): never {
  throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", "The first argument must be of type string or an instance of Buffer, ArrayBuffer, or Array or an Array-like Object. Received " + $described(x));
}

function seek(all: Uint8Array, what: Uint8Array, given: int, isForward: boolean): int {
  const from = given < 0 ? given + all.length : given, last = all.length - what.length;
  if (what.length === 0) return Math.min(Math.max(from, 0), all.length);
  for (let at = isForward ? Math.max(from, 0) : Math.min(from, last); at >= 0 && at <= last; at += isForward ? 1 : -1) {
    at = isForward ? all.indexOf(what[0], at) : all.subarray(0, at + 1).lastIndexOf(what[0]);
    if (at < 0 || at > last) break;
    if (sameLength(all.subarray(at, at + what.length), what) === what.length) return at;
  }
  return -1;
}

export function $inSmallLetters(encoding: string): string {
  const name = asciiLower(encoding);
  if (name === null || !Buffer.isEncoding(name)) throw new $CodedTypeError("ERR_UNKNOWN_ENCODING", "Unknown encoding: " + encoding);
  return name;
}

function bytesOf(s: string, encoding: string): Uint8Array {
  if (encoding === "utf8" || encoding === "utf-8") return new TextEncoder().encode(s);
  if (isWide(encoding)) {
    const wide = new Uint8Array(s.length * 2);
    for (let i = 0; i < s.length; i++) store16(wide, i * 2, s.charCodeAt(i));
    return wide;
  }
  if (encoding === "base64" || encoding === "base64url") return fromBase64(s);
  if (encoding === "latin1" || encoding === "binary" || encoding === "ascii") return lowBytes(s);
  if (encoding !== "hex") return bytesOf(s, $inSmallLetters(encoding));
  const out = new Uint8Array(s.length >> 1);
  return out.slice(0, decodeHex(lowBytes(s), out));
}

export { bytesOf as $bytesOf };

export function $textIn(bytes: Uint8Array, encoding: string): string {
  if (encoding === "utf8" || encoding === "utf-8") return $decodeUtf8(bytes);
  if (encoding === "base64") return encodedText(bytes, encodedLength(bytes.length, true), Digits.Standard);
  if (encoding === "base64url") return encodedText(bytes, encodedLength(bytes.length, false), Digits.Url);
  if (encoding === "latin1" || encoding === "binary") return latin1(bytes);
  if (encoding === "ascii") return latin1(bytes.map(c => c & 127));
  if (isWide(encoding)) {
    const out = new TextBuilder();
    for (let i = 0; i + 1 < bytes.length; i += 2) out.addCode(load16(bytes, i));
    return $inTwoBytes(out.finish());
  }
  return encoding === "hex" ? hexText(bytes) : $textIn(bytes, $inSmallLetters(encoding));
}

function wordAt(bytes: Uint8Array, at: int, size: Int<1, 8>, isLittle: boolean): u64 {
  "use inline";
  const word = size === 8 ? load64(bytes, at) : u64(size === 4 ? load32(bytes, at) : size === 2 ? load16(bytes, at) : bytes[at]);
  return isLittle ? word : swap64(word) >> u64(64 - 8 * size);
}

function putWord(bytes: Uint8Array, at: int, size: Int<1, 8>, isLittle: boolean, given: u64): void {
  "use inline";
  const word = isLittle ? given : swap64(given) >> u64(64 - 8 * size);
  if (size === 8) store64(bytes, at, word);
  else if (size === 4) store32(bytes, at, int(word & 0xffffffffn));
  else if (size === 2) store16(bytes, at, int(word & 0xffffn));
  else bytes[at] = int(word & 255n);
}

export class Buffer extends $Uint8Array {
  static $of(bytes: Bytes): Buffer {
    return new Buffer(bytes);
  }

  $like(items: Bytes, whole: ArrayBuffer | null, at: int): $View<u8, Uint8Array> {
    const made = new Buffer(items);
    made.$lieIn(whole, at);
    return made;
  }

  static from<T, E>(x: T, encoding?: E, length?: int): Buffer {
    return $asMade(x, (it): Buffer => {
      if (typeof it === "string") return Buffer.$of(bytesOf(it, typeof encoding === "string" ? encoding : "utf8"));
      if ($kindOf(it) === $Kind.Primitive) cannotBeFrom(it);
      if ($hasMember(it, "$shape")) check(it.$inside === undefined && !($mentions("valueOf") && it.$hasOwn("valueOf")));
      if ($kindOf(it) === $Kind.Typed) check(!$classNameOf(it).includes("Big"));
      if (it instanceof ArrayBuffer) mustLieIn(it.byteLength, typeof encoding === "number" ? encoding : 0, length ?? 0);
      if (it instanceof ArrayBuffer) return new Buffer(it, typeof encoding === "number" ? encoding : 0, length);
      if ($isUntyped() && $kindOf(it) === $Kind.Record && !it.$hasOwn("data")) return it.$hasOwn("length") ? new Buffer(Array.from(x)) : (check(it.$isPlain && !it.$hasOwn("valueOf") && it.$symbols().length === 0), cannotBeFrom(it));
      if ($kindOf(it) === $Kind.Object || $kindOf(it) === $Kind.Record) return $asMade($kindOf(it) === $Kind.Record ? it.$own("data") : it.data, (data): Buffer => (check($isIterable(data)), $isIterable(data) ? new Buffer(data) : Buffer.alloc(0)), "Iterable", (): Buffer => (check(false), Buffer.alloc(0)));
      if (($isDynamic(x) || $isIterable(it)) && $kindOf(it) !== $Kind.List && $kindOf(it) !== $Kind.Typed) return check($kindOf(it) === $Kind.Map || $kindOf(it) === $Kind.Set), cannotBeFrom(it);
      return new Buffer(it);
    }, "ArrayBuffer Record Object List Typed", (): Buffer => (check($makerCalled(x) === "Map" || $makerCalled(x) === "Set"), cannotBeFrom(x)));
  }

  $plainlyLike(items: Bytes, whole: ArrayBuffer | null, at: int): $Uint8Array {
    const made = $Uint8Array.$of(items);
    made.$lieIn(whole, at);
    return made;
  }

  static of(...items: number[]): Buffer {
    return new Buffer(items);
  }

  static alloc<F>($size: number, fill?: F, encoding: string = "utf8"): Buffer {
    const made = new Buffer(sizeFrom($size));
    if (fill !== undefined) made.fill(fill, 0, made.length, encoding);
    return made;
  }

  static allocUnsafe($size: number): Buffer {
    return new Buffer(sizeFrom($size));
  }

  static allocUnsafeSlow($size: number): Buffer {
    return new Buffer(sizeFrom($size));
  }

  static concat<L>(list: L, $length?: int): Buffer {
    if ($isDynamic(list) && !$isListGiven(list)) $mustBe("list", "an instance of Array", list);
    let size = 0, count = 0, at = 0;
    for (const part of list) (size += $isDynamic(part) ? lengthOf($bytesAsked(part, "list[" + count + "]")) : part.length), count++;
    mustBePlace("length", $length ?? size);
    const all = new Buffer(count === 0 ? 0 : ($length ?? size));
    for (const part of list) at += copied(part, all.$items, at);
    return all;
  }

  static compare($buf1: Uint8Array, $buf2: Uint8Array): int {
    return orderOf($buf1, $buf2);
  }

  static isEncoding(name): boolean {
    return typeof name === "string" && ENCODINGS.includes(" " + (asciiLower(name) ?? "") + " ") && !name.includes(" ");
  }

  static byteLength<T>(x: T, encoding: string = "utf8"): int {
    if ($isDynamic(x) && typeof x !== "string" && !ArrayBuffer.isView(x) && !(x instanceof ArrayBuffer)) $mustBe("string", "of type string or an instance of Buffer or ArrayBuffer", x);
    if (typeof x !== "string") return x.byteLength;
    if (encoding === "hex") return x.length >>> 1;
    if (encoding === "base64" || encoding === "base64url") return ((x.length - (x.endsWith("==") ? 2 : x.endsWith("=") ? 1 : 0)) * 3) >>> 2;
    return encoding === "utf8" || encoding === "utf-8" || !Buffer.isEncoding(encoding) ? utf8Length(x) : bytesOf(x, encoding).length;
  }

  static isBuffer<T>(x: T): boolean {
    return x instanceof Buffer;
  }

  $slice(from: int, to: int): $View<u8, Uint8Array> {
    return this.$subarray(from, to);
  }

  write<A, L>($string: string, first?: A, second?: L, third: string = "utf8"): int {
    const at: int = placeOrName(first, "offset", 0), length: int = placeOrName(second, "length", Math.max(this.$items.length - at, 0));
    if (at < 0 || at > this.$items.length) $isOutOfRange("offset", ">= 0 && <= " + this.$items.length, at);
    if (length < 0 || length > this.$items.length) $isOutOfRange("length", ">= 0 && <= " + this.$items.length, length);
    const encoding = $inSmallLetters(typeof first === "string" ? first : typeof second === "string" ? second : third), room = this.$items.subarray(at, at + length);
    if (encoding === "utf8" || encoding === "utf-8") return new TextEncoder().encodeInto($string, room).written;
    const bytes = bytesOf($string, encoding).subarray(0, isWide(encoding) ? room.length & ~1 : room.length);
    room.set(bytes);
    return bytes.length;
  }

  copy($target: Uint8Array, into?, start?, stop?): int {
    const at = roundedDown(into, 0), from = roundedDown(start, 0), end = roundedDown(stop, this.$items.length);
    if (at < 0) $isOutOfRange("targetStart", ">= 0", at);
    if (from < 0 || from > this.$items.length) $isOutOfRange("sourceStart", ">= 0 && <= " + this.$items.length, from);
    if (end < 0) $isOutOfRange("sourceEnd", ">= 0", end);
    if (at >= $target.length || from >= end) return 0;
    const part = this.$items.subarray(from, Math.min(end, from + $target.length - at));
    $target.set(part, at);
    return part.length;
  }

  equals($otherBuffer: Uint8Array): boolean {
    return this.$items.length === $otherBuffer.length && orderOf(this.$items, $otherBuffer) === 0;
  }

  compare($target: Uint8Array, $targetStart: int = 0, $targetEnd: int = $target.length, $sourceStart: int = 0, $sourceEnd: int = this.$items.length): int {
    mustBePlace("targetStart", $targetStart);
    mustBePlace("targetEnd", $targetEnd);
    mustBePlace("sourceStart", $sourceStart);
    mustBePlace("sourceEnd", $sourceEnd);
    if ($targetEnd > $target.length) $isOutOfRange("targetEnd", ">= 0 and <= " + $target.length, $targetEnd);
    if ($sourceEnd > this.$items.length) $isOutOfRange("sourceEnd", ">= 0 and <= " + this.$items.length, $sourceEnd);
    return orderOf(this.$items.subarray($sourceStart, $sourceEnd), $target.subarray($targetStart, $targetEnd));
  }

  $seek<T, F, E>(what: T, from: F, to: E, encoding: string, isForward: boolean): int {
    const given = typeof from === "number" ? from : NaN, { length } = this.$items, isCut = typeof to === "number" && to < length;
    const asked = given !== given ? (isForward ? 0 : length) : $integerOf(given), at = isCut && asked < 0 && asked + length >= 0 ? asked + length : asked;
    const within = typeof to === "number" && isCut ? this.$items.subarray(0, Math.max($integerOf(to), 0)) : this.$items.subarray(0);
    check(to !== null);
    if (typeof what === "number") return seek(within, new Uint8Array([what & 255]), at, isForward);
    if ($isDynamic(what) && typeof what !== "string" && !(what instanceof Uint8Array)) $mustBe("value", "one of type number or string or an instance of Buffer or Uint8Array", what);
    if (typeof what !== "string") return seek(within, what, at, isForward);
    const how = typeof from === "string" ? from : typeof to === "string" ? to : encoding;
    check(!isWide(how));
    return seek(within, bytesOf(what, how), at, isForward);
  }

  $fillWith<T, F, E>(what: T, from: F, to: E, encoding: string): void {
    const start: int = placeOrName(from, "offset", 0), end: int = placeOrName(to, "end", this.$items.length);
    mustBePlace("offset", start);
    if (end < 0 || end > this.$items.length) $isOutOfRange("end", ">= 0 && <= " + this.$items.length, end);
    if (typeof what === "number") this.$items.fill(what & 255, start, end);
    else if (what === undefined || what === null || typeof what === "boolean") this.$items.fill(what === true ? 1 : 0, start, end);
    else if ($isDynamic(what) && typeof what !== "string" && !ArrayBuffer.isView(what)) this.$items.fill($numberOf(what) & 255, start, end);
    else if (typeof what !== "string") repeated(what.slice(), this.$items.subarray(start, end), "Buffer cannot be empty");
    else if (what === "") this.$items.fill(0, start, end);
    else repeated(bytesOf(what, typeof from === "string" ? from : typeof to === "string" ? to : encoding), this.$items.subarray(start, end), "The argument 'value' is invalid. Received " + $quoted(what));
  }

  private swapped(size: int): this {
    if (this.$items.length % size !== 0) throw new $CodedRangeError("ERR_INVALID_BUFFER_SIZE", "Buffer size must be a multiple of " + size * 8 + "-bits");
    for (let at = 0; at < this.$items.length; at += size) this.$items.subarray(at, at + size).reverse();
    return this;
  }

  swap16(): this {
    return this.swapped(2);
  }

  swap32(): this {
    return this.swapped(4);
  }

  swap64(): this {
    return this.swapped(8);
  }

  toString(encoding: string = "utf8", from: int = 0, to: int = this.$items.length): string {
    return $textIn(this.$items.subarray(Math.max(from, 0), Math.max(to, 0)), encoding);
  }

  $besides(): string {
    return "";
  }

  toJSON() {
    if ($mentions("node:bun/shell")) check(this.$besides() === "");
    if ($isUntyped()) return this.openJson();
    const made: $Placed<{ type: "Buffer"; data: Gc<number[]> }> = { type: "Buffer", data: [...this.$items] };
    return made;
  }

  private openJson(): unknown {
    const made: $Shared<$Record<unknown>> = new $Record<unknown>(), data: $Placed<unknown[]> = [...this.$items];
    made.$set("type", "Buffer");
    made.$set("data", data);
    return made;
  }

  private $carried(withHidden: boolean): string {
    const side = $sideOf(this);
    let all = "";
    for (const key of side?.$keysShown(withHidden) ?? []) {
      const p = new $Printer(0, 8);
      p.isOneLine = p.quotes = true;
      p.value(side!.$ownFor(key, this));
      all += ", " + (typeof key === "string" ? key : (key.description ?? "")) + ": " + p.out.finish();
    }
    return all;
  }

  $shownAfter(items: string, withHidden: boolean): string {
    const more = this.$besides() + ($isUntyped() ? this.$carried(withHidden) : "");
    return "<Buffer " + items + (items === "" ? more.slice(2) : more) + ">";
  }

  $show(p): void {
    const some = this.$items.subarray(0, 50), more = this.$items.length - some.length;
    p.out.add(this.$shownAfter([...some].map(c => (c < 16 ? "0" : "") + c.toString(16)).join(" ") + (more > 0 ? " ... " + more + (more > 1 ? " more bytes" : " more byte") : ""), false));
  }

  private isBeyond(at: int, size: int): never {
    if (this.$items.length < size) throw new $CodedRangeError("ERR_BUFFER_OUT_OF_BOUNDS", "Attempt to access memory outside buffer bounds");
    $isOutOfRange("offset", ">= 0 and <= " + (this.$items.length - size), at);
  }

  $word(at: int, size: Int<1, 8>, isLittle: boolean): u64 {
    "use inline";
    if (at < 0 || at + size > this.$items.length) this.isBeyond(at, size);
    return wordAt(this.$items, at, size, isLittle);
  }

  $putWord(at: int, size: Int<1, 8>, isLittle: boolean, word: u64): int {
    "use inline";
    if (at < 0 || at + size > this.$items.length) this.isBeyond(at, size);
    putWord(this.$items, at, size, isLittle, word);
    return at + size;
  }

  private putWhole(x: number, least: int, most: int, at: int, size: Int<1, 8>, isLittle: boolean): int {
    "use inline";
    if (x < least || x > most) $isOutOfRange("value", ">= " + least + " and <= " + most, x);
    return this.$putWord(at, size, isLittle, u64(x >>> 0));
  }

  private readSome(at: int, size: int, isLittle: boolean, isSigned: boolean): number {
    if (size < 1 || size > 6) $isOutOfRange("byteLength", ">= 1 and <= 6", size);
    if (at < 0 || at + size > this.$items.length) this.isBeyond(at, size);
    let x = 0;
    for (let i = 0; i < size; i++) x = x * 256 + this.$items[isLittle ? at + size - 1 - i : at + i];
    return isSigned && x >= 2 ** (size * 8 - 1) ? x - 2 ** (size * 8) : x;
  }

  private putSome(x: number, at: int, size: int, isLittle: boolean, isSigned: boolean): int {
    if (size < 1 || size > 6) $isOutOfRange("byteLength", ">= 1 and <= 6", size);
    const bits = size * 8 - (isSigned ? 1 : 0), least = isSigned ? -(2 ** bits) : 0, most = 2 ** bits - 1;
    if (x < least || x > most) $isOutOfRange("value", size < 5 ? ">= " + least + " and <= " + most : ">= " + (isSigned ? "-(2 ** " + bits + ")" : "0") + " and < 2 ** " + bits, x);
    if (at < 0 || at + size > this.$items.length) this.isBeyond(at, size);
    const low = x >>> 0, high = Math.floor(x / 4294967296) >>> 0;
    for (let i = 0; i < size; i++) this.$items[isLittle ? at + i : at + size - 1 - i] = ((i < 4 ? low : high) >>> ((i & 3) * 8)) & 255;
    return at + size;
  }

  readUInt8($offset: int = 0): number {
    return int(this.$word($offset, 1, true) & 255n);
  }

  writeUInt8(x: number, $offset: int = 0): int {
    return this.putWhole(x, 0, 255, $offset, 1, true);
  }

  readUint8($offset: int = 0): number {
    return int(this.$word($offset, 1, true) & 255n);
  }

  writeUint8(x: number, $offset: int = 0): int {
    return this.putWhole(x, 0, 255, $offset, 1, true);
  }

  readInt8($offset: int = 0): number {
    return (int(this.$word($offset, 1, true) & 255n) << 24) >> 24;
  }

  writeInt8(x: number, $offset: int = 0): int {
    return this.putWhole(x, -128, 127, $offset, 1, true);
  }

  readUInt16LE($offset: int = 0): number {
    return int(this.$word($offset, 2, true) & 0xffffn);
  }

  writeUInt16LE(x: number, $offset: int = 0): int {
    return this.putWhole(x, 0, 65535, $offset, 2, true);
  }

  readUint16LE($offset: int = 0): number {
    return int(this.$word($offset, 2, true) & 0xffffn);
  }

  writeUint16LE(x: number, $offset: int = 0): int {
    return this.putWhole(x, 0, 65535, $offset, 2, true);
  }

  readInt16LE($offset: int = 0): number {
    return (int(this.$word($offset, 2, true) & 0xffffn) << 16) >> 16;
  }

  writeInt16LE(x: number, $offset: int = 0): int {
    return this.putWhole(x, -32768, 32767, $offset, 2, true);
  }

  readUInt16BE($offset: int = 0): number {
    return int(this.$word($offset, 2, false) & 0xffffn);
  }

  writeUInt16BE(x: number, $offset: int = 0): int {
    return this.putWhole(x, 0, 65535, $offset, 2, false);
  }

  readUint16BE($offset: int = 0): number {
    return int(this.$word($offset, 2, false) & 0xffffn);
  }

  writeUint16BE(x: number, $offset: int = 0): int {
    return this.putWhole(x, 0, 65535, $offset, 2, false);
  }

  readInt16BE($offset: int = 0): number {
    return (int(this.$word($offset, 2, false) & 0xffffn) << 16) >> 16;
  }

  writeInt16BE(x: number, $offset: int = 0): int {
    return this.putWhole(x, -32768, 32767, $offset, 2, false);
  }

  readUInt32LE($offset: int = 0): number {
    return int(this.$word($offset, 4, true) & 0xffffffffn);
  }

  writeUInt32LE(x: number, $offset: int = 0): int {
    return this.putWhole(x, 0, 4294967295, $offset, 4, true);
  }

  readUint32LE($offset: int = 0): number {
    return int(this.$word($offset, 4, true) & 0xffffffffn);
  }

  writeUint32LE(x: number, $offset: int = 0): int {
    return this.putWhole(x, 0, 4294967295, $offset, 4, true);
  }

  readInt32LE($offset: int = 0): number {
    return int(this.$word($offset, 4, true) & 0xffffffffn) | 0;
  }

  writeInt32LE(x: number, $offset: int = 0): int {
    return this.putWhole(x, -2147483648, 2147483647, $offset, 4, true);
  }

  readUInt32BE($offset: int = 0): number {
    return int(this.$word($offset, 4, false) & 0xffffffffn);
  }

  writeUInt32BE(x: number, $offset: int = 0): int {
    return this.putWhole(x, 0, 4294967295, $offset, 4, false);
  }

  readUint32BE($offset: int = 0): number {
    return int(this.$word($offset, 4, false) & 0xffffffffn);
  }

  writeUint32BE(x: number, $offset: int = 0): int {
    return this.putWhole(x, 0, 4294967295, $offset, 4, false);
  }

  readInt32BE($offset: int = 0): number {
    return int(this.$word($offset, 4, false) & 0xffffffffn) | 0;
  }

  writeInt32BE(x: number, $offset: int = 0): int {
    return this.putWhole(x, -2147483648, 2147483647, $offset, 4, false);
  }

  readUIntLE($offset: int, $byteLength: int): number {
    return this.readSome($offset, $byteLength, true, false);
  }

  writeUIntLE(x: number, $offset: int, $byteLength: int): int {
    return this.putSome(x, $offset, $byteLength, true, false);
  }

  readUintLE($offset: int, $byteLength: int): number {
    return this.readSome($offset, $byteLength, true, false);
  }

  writeUintLE(x: number, $offset: int, $byteLength: int): int {
    return this.putSome(x, $offset, $byteLength, true, false);
  }

  readIntLE($offset: int, $byteLength: int): number {
    return this.readSome($offset, $byteLength, true, true);
  }

  writeIntLE(x: number, $offset: int, $byteLength: int): int {
    return this.putSome(x, $offset, $byteLength, true, true);
  }

  readFloatLE($offset: int = 0): number {
    return floatOf32(int(this.$word($offset, 4, true) & 0xffffffffn));
  }

  writeFloatLE(x: number, $offset: int = 0): int {
    return this.$putWord($offset, 4, true, u64(bitsOf32(Math.fround(x))));
  }

  readDoubleLE($offset: int = 0): number {
    return floatOf(this.$word($offset, 8, true));
  }

  writeDoubleLE(x: number, $offset: int = 0): int {
    return this.$putWord($offset, 8, true, bitsOf(x));
  }

  readUIntBE($offset: int, $byteLength: int): number {
    return this.readSome($offset, $byteLength, false, false);
  }

  writeUIntBE(x: number, $offset: int, $byteLength: int): int {
    return this.putSome(x, $offset, $byteLength, false, false);
  }

  readUintBE($offset: int, $byteLength: int): number {
    return this.readSome($offset, $byteLength, false, false);
  }

  writeUintBE(x: number, $offset: int, $byteLength: int): int {
    return this.putSome(x, $offset, $byteLength, false, false);
  }

  readIntBE($offset: int, $byteLength: int): number {
    return this.readSome($offset, $byteLength, false, true);
  }

  writeIntBE(x: number, $offset: int, $byteLength: int): int {
    return this.putSome(x, $offset, $byteLength, false, true);
  }

  readFloatBE($offset: int = 0): number {
    return floatOf32(int(this.$word($offset, 4, false) & 0xffffffffn));
  }

  writeFloatBE(x: number, $offset: int = 0): int {
    return this.$putWord($offset, 4, false, u64(bitsOf32(Math.fround(x))));
  }

  readDoubleBE($offset: int = 0): number {
    return floatOf(this.$word($offset, 8, false));
  }

  writeDoubleBE(x: number, $offset: int = 0): int {
    return this.$putWord($offset, 8, false, bitsOf(x));
  }
}

export function $$bufferOf<T, E>(x: T, encoding?: E, length?: int): Buffer {
  return typeof x === "number" ? Buffer.alloc(x) : Buffer.from(x, encoding, length);
}

export function $$promisedBytes(start: (done: (failure?: unknown, value?: unknown) => void) => unknown): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => void start((failure?: unknown, value?: unknown) => (failure ? reject(failure) : resolve(value as Buffer))));
}

export abstract class Buffer$more {
  with(i: int, v): $Uint8Array {
    return $Uint8Array.$of(this.$items.with(i, v));
  }

  toSorted(order?: (a: u8, b: u8) => number): $Uint8Array {
    return $Uint8Array.$of(this.$items.slice()).sort(order);
  }

  toReversed(): $Uint8Array {
    return $Uint8Array.$of(this.$items.slice()).reverse();
  }

  indexOf<T, F, E>(what: T, from?: F, to?: E, encoding: string = "utf8"): int {
    return this.$seek(what, from, to, encoding, true);
  }

  lastIndexOf<T, F, E>(what: T, from?: F, to?: E, encoding: string = "utf8"): int {
    return this.$seek(what, from, to, encoding, false);
  }

  includes<T, F, E>(what: T, from?: F, to?: E, encoding: string = "utf8"): boolean {
    return this.$seek(what, from, to, encoding, true) >= 0;
  }

  fill<T, F, E>(what: T, from?: F, to?: E, encoding: string = "utf8"): Buffer {
    this.$fillWith(what, from, to, encoding);
    return this;
  }
}

/** For the methods of Uint8Array that Buffer replaces */
export function $plainBytes(b: unknown): unknown {
  return new $Uint8Array((b as Buffer).$items);
}

export function $onPlainBytes(b: unknown, isNew: boolean, result: unknown): unknown {
  return !(result instanceof $Uint8Array) ? result : isNew ? Buffer.from(result) : b;
}

export abstract class TextEncoder$more {
  $stated(): unknown[] {
    return ["utf-8"];
  }

  get encoding(): string {
    return "utf-8";
  }

  encode$0(): Uint8Array {
    return new Uint8Array(0);
  }

  encodeInto(s: string, out: Uint8Array): $Placed<{ read: number; written: number }> {
    const { read, written } = this.$$encodeInto(s, out);
    return { read, written };
  }
}

export class DataView {
  private readonly $bytes: Bytes;
  private isOutside = false;

  constructor(
    readonly buffer: ArrayBuffer,
    readonly byteOffset: int = 0,
    given?: int,
  ) {
    const length = given ?? buffer.byteLength - byteOffset;
    this.$bytes = buffer.$bytes.subarray(byteOffset, byteOffset + length);
    check(byteOffset < 2 ** 52 && length < 2 ** 52);
    if (byteOffset < 0) throw new RangeError("byteOffset cannot be negative");
    if (buffer.detached) throw new TypeError("Buffer is already detached");
    if (byteOffset > buffer.byteLength) throw new RangeError("byteOffset exceeds source ArrayBuffer byteLength");
    if (length < 0) throw new RangeError("byteLength cannot be negative");
    if (byteOffset + length > buffer.byteLength) throw new RangeError("Length out of range of buffer");
    if ($mentions("detaches()")) this.follow(given);
  }

  private follow(length: int | undefined): void {
    this.buffer.$tell(() => {
      const all = this.buffer.$bytes, end = length === undefined ? all.length : this.byteOffset + length;
      this.isOutside = this.buffer.detached || this.byteOffset > all.length || end > all.length;
      this.$bytes = this.isOutside ? all.subarray(0, 0) : all.subarray(this.byteOffset, end);
    });
  }

  $mustBeThere(): void {
    if (this.isOutside) throw new TypeError("Underlying ArrayBuffer has been detached from the view or out-of-bounds");
  }

  $copiedBy(copy: (whole: unknown) => unknown): unknown {
    return new DataView(copy(this.buffer) as ArrayBuffer, this.byteOffset, this.byteLength);
  }

  $show(p): void {
    p.numbers("DataView", this.$bytes);
  }

  get byteLength(): int {
    this.$mustBeThere();
    return this.$bytes.length;
  }

  $all(): Bytes {
    return this.$bytes;
  }

  private within(at: int, size: int): int {
    if (at < 0 || at + size > this.$bytes.length) outside(at);
    return at;
  }

  getUint8(at: int, isLittle: boolean = false): number {
    const w = wordAt(this.$bytes, this.within(at, 1), 1, isLittle);
    return int(w & 255n);
  }

  setUint8(at: int, x: number, isLittle: boolean = false): void {
    putWord(this.$bytes, this.within(at, 1), 1, isLittle, u64(x >>> 0));
  }

  getInt8(at: int, isLittle: boolean = false): number {
    const w = wordAt(this.$bytes, this.within(at, 1), 1, isLittle);
    return (int(w & 255n) << 24) >> 24;
  }

  setInt8(at: int, x: number, isLittle: boolean = false): void {
    putWord(this.$bytes, this.within(at, 1), 1, isLittle, u64(x >>> 0));
  }

  getUint16(at: int, isLittle: boolean = false): number {
    const w = wordAt(this.$bytes, this.within(at, 2), 2, isLittle);
    return int(w & 0xffffn);
  }

  setUint16(at: int, x: number, isLittle: boolean = false): void {
    putWord(this.$bytes, this.within(at, 2), 2, isLittle, u64(x >>> 0));
  }

  getInt16(at: int, isLittle: boolean = false): number {
    const w = wordAt(this.$bytes, this.within(at, 2), 2, isLittle);
    return (int(w & 0xffffn) << 16) >> 16;
  }

  setInt16(at: int, x: number, isLittle: boolean = false): void {
    putWord(this.$bytes, this.within(at, 2), 2, isLittle, u64(x >>> 0));
  }

  getUint32(at: int, isLittle: boolean = false): number {
    const w = wordAt(this.$bytes, this.within(at, 4), 4, isLittle);
    return int(w & 0xffffffffn);
  }

  setUint32(at: int, x: number, isLittle: boolean = false): void {
    putWord(this.$bytes, this.within(at, 4), 4, isLittle, u64(x >>> 0));
  }

  getInt32(at: int, isLittle: boolean = false): number {
    const w = wordAt(this.$bytes, this.within(at, 4), 4, isLittle);
    return int(w & 0xffffffffn) | 0;
  }

  setInt32(at: int, x: number, isLittle: boolean = false): void {
    putWord(this.$bytes, this.within(at, 4), 4, isLittle, u64(x >>> 0));
  }

  getFloat32(at: int, isLittle: boolean = false): number {
    const w = wordAt(this.$bytes, this.within(at, 4), 4, isLittle);
    return floatOf32(int(w & 0xffffffffn));
  }

  setFloat32(at: int, x: number, isLittle: boolean = false): void {
    putWord(this.$bytes, this.within(at, 4), 4, isLittle, u64(bitsOf32(Math.fround(x))));
  }

  $word(at: int, isLittle: boolean): u64 {
    return wordAt(this.$bytes, this.within(at, 8), 8, isLittle);
  }

  $putWord(at: int, x: u64, isLittle: boolean): void {
    putWord(this.$bytes, this.within(at, 8), 8, isLittle, x);
  }

  getFloat64(at: int, isLittle: boolean = false): number {
    const w = wordAt(this.$bytes, this.within(at, 8), 8, isLittle);
    return floatOf(w);
  }

  setFloat64(at: int, x: number, isLittle: boolean = false): void {
    putWord(this.$bytes, this.within(at, 8), 8, isLittle, bitsOf(x));
  }
}

"use dough";
import { asciiLower, check, findEither, hasRoomFor, isShared, latin1, load16, offsetOf, store16, unitsOf, utf16, validUtf8, wideUtf16 } from "dough";
import { toWellFormed } from "../builtins/string.ts";
import { allocationFailed, isTooLong, tooLong } from "../host/limits.ts";
import { bytesOf, errorWithCode, expose, invalidArgument, optionOf, specificType } from "../host/system.ts";
import { Legacy } from "../../bun/text/legacy.ts";
import * as E from "../index.ts";
import { JSObject, Loose, P, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { attribute, defineInterface, throwCoded } from "./dom-exception.ts";

const enum Encoding {
  Utf8,
  Utf16LE,
  Utf16BE,
  Windows1252,
  Other,
}

/** The name comes first. */
const LABELS = [
  "utf-8 utf8 unicode-1-1-utf-8 unicode11utf8 unicode20utf8 x-unicode20utf8",
  "utf-16le utf-16 csunicode iso-10646-ucs-2 ucs-2 unicode unicodefeff",
  "utf-16be unicodefffe",
  "windows-1252 latin1 ascii ansi_x3.4-1968 cp1252 cp819 csisolatin1 ibm819 iso-8859-1 iso-ir-100 iso8859-1 iso88591 iso_8859-1 " +
    "iso_8859-1:1987 l1 us-ascii x-cp1252",
].map(names => names.split(" "));
const byLabel = new Map<string, Encoding>(LABELS.flatMap((names, i) => names.map((name): [string, Encoding] => [name, i as Encoding])));

/** What the bytes from 128 on stand for. */
const WINDOWS_1252 = "€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ";
const NOTHING = new Uint8Array(0);

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

function isSpace(c: number): boolean {
  return c === 32 || c === 9 || c === 10 || c === 12 || c === 13;
}

function trimmed(label: string): string {
  let start = 0;
  let end: int = label.length;
  while (start < end && isSpace(label.charCodeAt(start))) start++;
  while (end > start && isSpace(label.charCodeAt(end - 1))) end--;
  return asciiLower(label.slice(start, end)) ?? "";
}

function unsupported(label: string): never {
  throw errorWithCode(realm.rangeErrorProto, "ERR_ENCODING_NOT_SUPPORTED", 'Unsupported encoding label "' + label.slice(0, 200) + '"');
}

function fromWindows1252(bytes: Uint8Array): string {
  const n = bytes.length;
  if (n > E.MAX_STRING_LENGTH) E.throwRange("Invalid string length");
  const s = latin1(bytes);
  if (findEither(unitsOf(s), offsetOf(s), offsetOf(s) + n, 0x8000e0, 0x8000e0) === offsetOf(s) + n) return s;
  const table = new Uint16Array(256);
  for (let b = 0; b < 256; b++) table[b] = (b & 0xe0) === 0x80 ? WINDOWS_1252.charCodeAt(b - 128) : b;
  const units = new Uint8Array(E.byteCount(n * 2));
  check(n * 2 <= units.length);
  for (let i = 0; i < n; i++) store16(units, i * 2, table[bytes[i]]);
  return utf16(units);
}

function swapped(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(E.byteCount(bytes.length));
  for (let i = 0; i + 2 <= bytes.length && i + 2 <= out.length; i += 2) store16(out, i, (load16(bytes, i) >> 8) | (bytes[i] << 8));
  return out;
}

/** How many bytes at the end begin a character, and are not all of it. */
function unfinished(bytes: Uint8Array, encoding: Encoding): int {
  const n = bytes.length;
  if (encoding === Encoding.Windows1252) return 0;
  if (encoding !== Encoding.Utf8) {
    const odd = n % 2;
    return odd + (n > 1 && (bytes[n - odd - (encoding === Encoding.Utf16LE ? 1 : 2)] & 0xfc) === 0xd8 ? 2 : 0);
  }
  for (let count = 1; count <= 3 && count <= n; count++) {
    const b = bytes[n - count];
    if ((b & 0xc0) === 0x80) continue;
    if (b < 0xc2 || b > 0xf4 || count > (b < 0xe0 ? 1 : b < 0xf0 ? 2 : 3)) return 0;
    if (count === 1) return 1;
    const second = bytes[n - count + 1];
    return second >= (b === 0xe0 ? 0xa0 : b === 0xf0 ? 0x90 : 0) && second <= (b === 0xed ? 0x9f : b === 0xf4 ? 0x8f : 0xbf) ? count : 0;
  }
  return 0;
}

function markLength(bytes: Uint8Array, encoding: Encoding): int {
  if (encoding === Encoding.Utf8) return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  if (encoding === Encoding.Windows1252 || bytes.length < 2) return 0;
  return load16(bytes, 0) === (encoding === Encoding.Utf16LE ? 0xfeff : 0xfffe) ? 2 : 0;
}

function joined(a: Uint8Array, b: Uint8Array): Uint8Array {
  const both = new Uint8Array(E.byteCount(a.length + b.length));
  both.set(a);
  both.set(b, a.length);
  return both;
}

class EncoderObject extends Loose {}

export class DecoderObject extends Loose {
  private readonly kept = new Uint8Array(3);
  private keptLength: int = 0;
  private hasBegun = false;

  constructor(
    shape: E.Shape,
    readonly encoding: Encoding,
    readonly isFatal: boolean,
    readonly keepsMark: boolean,
    private readonly legacy: Legacy | null,
  ) {
    super(shape);
  }

  get name(): string {
    return this.legacy?.name ?? LABELS[this.encoding][0];
  }

  private fail(): never {
    if (this.encoding === Encoding.Utf8) this.keptLength = 0;
    throwCoded("ERR_ENCODING_INVALID_ENCODED_DATA", "The encoded data was not valid for encoding " + this.name);
  }

  private text(bytes: Uint8Array): string {
    if (this.encoding === Encoding.Utf8) return this.isFatal ? (validUtf8(bytes) ?? this.fail()) : decoder.decode(bytes);
    if (this.encoding === Encoding.Windows1252) return fromWindows1252(bytes);
    const units = wideUtf16(this.encoding === Encoding.Utf16LE ? bytes : swapped(bytes));
    if (this.isFatal && !units.isWellFormed()) this.fail();
    return toWellFormed(units);
  }

  private next(bytes: Uint8Array, goesOn: boolean): string {
    const end = bytes.length - unfinished(bytes, this.encoding);
    const start = this.hasBegun || this.keepsMark ? 0 : markLength(bytes, this.encoding);
    const hadBegun = this.hasBegun;
    this.hasBegun &&= goesOn;
    if (goesOn && end < bytes.length) {
      this.kept.set(bytes.subarray(end));
      this.keptLength = bytes.length - end;
    }
    const text = this.text(bytes.subarray(start, end));
    this.hasBegun = goesOn && (hadBegun || end > 0);
    return goesOn || end === bytes.length ? text : this.isFatal ? this.fail() : E.concat(text, "\ufffd");
  }

  private lacksRoom(goesOn: boolean): never {
    if (!goesOn) this.legacy?.decode(NOTHING, true, false), (this.keptLength = 0), (this.hasBegun = false);
    throw allocationFailed();
  }

  decode(bytes: Uint8Array, goesOn: boolean): string {
    if (bytes.length > 65536 && !hasRoomFor(bytes.length * (this.legacy === null ? 3 : 5))) this.lacksRoom(goesOn);
    if (this.legacy !== null) {
      if (bytes.length + 3 > E.MAX_STRING_LENGTH) throw tooLong();
      const text = this.legacy.decode(bytes, !goesOn, this.isFatal) ?? this.fail();
      if (isTooLong(text.length)) throw tooLong();
      return text;
    }
    return isTooLong(bytes.length + this.keptLength) ? this.perhapsTooLong(bytes, goesOn) : this.more(bytes, goesOn);
  }

  private more(bytes: Uint8Array, goesOn: boolean): string {
    if (this.keptLength === 0) return this.next(bytes, goesOn);
    const all = joined(this.kept.subarray(0, this.keptLength), bytes);
    this.keptLength = 0;
    return this.next(all, goesOn);
  }

  /** A stream that goes on can be given the same chunk again. */
  private perhapsTooLong(bytes: Uint8Array, goesOn: boolean): string {
    const { keptLength, hasBegun } = this;
    const kept = this.kept.slice();
    const unit = this.encoding === Encoding.Utf16LE || this.encoding === Encoding.Utf16BE ? 2 : 1;
    const text = bytes.length + keptLength > E.MAX_STRING_LENGTH * unit ? null : this.more(bytes, goesOn);
    if (text !== null && !isTooLong(text.length)) return text;
    this.kept.set(kept);
    this.keptLength = goesOn ? keptLength : 0;
    this.hasBegun = goesOn && hasBegun;
    throw tooLong();
  }
}

function isSet(options: JS, name: Atom): boolean {
  if (options == null) return false;
  if (!(options instanceof JSObject)) invalidArgument("options", "of type object", options);
  return E.toBoolean(optionOf(options, name));
}

export function newDecoder(shape: E.Shape, label: JS, options: JS): DecoderObject {
  const name = label === undefined ? "utf-8" : E.toStr(label);
  const isFatal = isSet(options, "fatal");
  const keepsMark = isSet(options, "ignoreBOM");
  const plain = trimmed(name);
  const found = byLabel.get(plain);
  if (found !== undefined) return new DecoderObject(shape, found, isFatal, keepsMark, null);
  return new DecoderObject(shape, Encoding.Other, isFatal, keepsMark, (plain === "" ? null : Legacy.of(plain)) ?? unsupported(name));
}

function expectEncoder(self: JS, name: string): void {
  if (self instanceof EncoderObject) return;
  throwCoded("ERR_INVALID_THIS", "Can only call TextEncoder." + name + " on instances of TextEncoder");
}

function notADecoder(self: JS): never {
  throwCoded("ERR_INVALID_THIS", "Expected this to be instanceof TextDecoder" + (self === undefined ? "" : ", but received " + specificType(self)));
}

function decoderFor(self: JS, getter: string): DecoderObject {
  return self instanceof DecoderObject ? self : E.throwType("The TextDecoder." + getter + " getter can only be used on instances of TextDecoder");
}

function installEncoder(): void {
  const proto = defineInterface("TextEncoder", realm.objectProto, (args, shape) => new EncoderObject(shape));
  const progress = realm.objectShape.with("read", P.All).with("written", P.All);
  attribute(proto, "encoding", self => {
    if (!(self instanceof EncoderObject)) E.throwType("The TextEncoder.encoding getter can only be used on instances of TextEncoder");
    return "utf-8";
  });
  expose(proto, "encode", 1, (self, args) => {
    expectEncoder(self, "encode");
    const text = args.at(0) === undefined ? "" : E.toStr(args.at(0));
    E.expectRoomForUtf8(text);
    return E.newBytes(E.blockOf(encoder.encode(text)));
  });
  expose(proto, "encodeInto", 2, (self, args) => {
    expectEncoder(self, "encodeInto");
    if (args.length < 2) throwCoded("ERR_MISSING_ARGS", "Not enough arguments");
    const text = E.toStr(args.at(0));
    const into = args.at(1);
    if (!(into instanceof E.BufferView)) E.throwType("Expected Uint8Array");
    if (into.block.isImmutable) E.throwType("The buffer is immutable");
    const done = encoder.encodeInto(text, bytesOf(into, ""));
    const o = new E.PlainObject(progress, 2);
    o.slots[0] = done.read;
    o.slots[1] = done.written;
    return o;
  });
  E.tag(proto, "TextEncoder");
  if (E.imaging.isOn) E.permitAllIn(proto, 1, []);
}

/** The members cannot be deleted, and `constructor` comes after them. */
function asDeclared(proto: JSObject): void {
  const c = proto.getProp("constructor");
  proto.delete("constructor");
  for (const slot of proto.ownKeys().map(key => proto.shape.find(key))) proto.setFlags(slot, proto.shape.flagsAt(slot) & ~P.Configurable);
  proto.append("constructor", c, P.Hidden);
}

function installDecoder(): void {
  const proto = defineInterface("TextDecoder", realm.objectProto, (args, shape) => newDecoder(shape, args.at(0), args.at(1)), true);
  expose(proto, "decode", 0, (self, args) => {
    const d = self instanceof DecoderObject ? self : notADecoder(self);
    const input = args.at(0);
    if (input !== undefined && !(input instanceof E.BufferView || input instanceof E.BufferObject)) {
      throwCoded("ERR_INVALID_ARG_TYPE", "TextDecoder.decode expects an ArrayBuffer or TypedArray");
    }
    const goesOn = isSet(args.at(1), "stream");
    if (input === undefined) return d.decode(NOTHING, goesOn);
    const bytes = bytesOf(input, "");
    return isShared(bytes) ? d.decode(joined(NOTHING, bytes), goesOn) : d.decode(bytes, goesOn);
  });
  attribute(proto, "encoding", self => decoderFor(self, "encoding").name);
  attribute(proto, "fatal", self => decoderFor(self, "fatal").isFatal);
  attribute(proto, "ignoreBOM", self => decoderFor(self, "ignoreBOM").keepsMark);
  asDeclared(proto);
  E.tag(proto, "TextDecoder");
  if (E.imaging.isOn) E.permitAllIn(proto, 1, []);
}

export function installEncoding(): void {
  installEncoder();
  installDecoder();
}

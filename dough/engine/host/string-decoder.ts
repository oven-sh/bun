"use dough";
// From jsc/bindings/JSStringDecoder.cpp
import { asciiLower, EMPTY } from "dough";
import * as E from "../index.ts";
import { Args, JSObject, Loose, P, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { bufferOf, encodingIn } from "./buffers.ts";
import { bytesOf, errorWithCode, expose, invalidArgument } from "./system.ts";
import { decode, Encoding } from "./text.ts";

const NAMES = ["utf8", "utf16le", "latin1", "ascii", "base64", "base64url", "hex"];

/** How long the character is that it begins, 0 for ASCII, -1 if it continues one, -2 if it is neither */
function kindOf(byte: u8): int {
  if (byte < 0x80) return 0;
  if (byte < 0xc0) return -1;
  return byte < 0xe0 ? 2 : byte < 0xf0 ? 3 : byte < 0xf8 ? 4 : -2;
}

class Decoder extends Loose {
  readonly last = new Uint8Array(4);
  need = 0;
  total = 0;

  constructor(
    shape: E.Shape,
    readonly how: Encoding,
  ) {
    super(shape);
  }

  /** The length of the character that `bytes` end in the middle of. It sets `need`. */
  private unfinishedIn(bytes: Uint8Array): int {
    for (let back = 1; back <= 3 && back <= bytes.length; back++) {
      const kind = kindOf(bytes[bytes.length - back]);
      if (kind === -1) continue;
      if (kind <= 0 || (kind === 2 && back === 3)) return 0;
      this.need = kind - back;
      return kind;
    }
    return 0;
  }

  private keep(bytes: Uint8Array, count: int): int {
    const at = this.total - this.need;
    this.last.set(bytes.subarray(0, count), at);
    return at + count;
  }

  /** Afterwards `need` is how many of `bytes` it has taken, unless the result is empty. */
  private complete(bytes: Uint8Array): string {
    const isUtf8 = this.how === Encoding.Utf8;
    let taken = Math.min(bytes.length, this.need);
    const other = isUtf8 ? bytes.subarray(0, taken).findIndex(byte => kindOf(byte) !== -1) : -1;
    if (other >= 0) taken = other;
    const have = this.last.subarray(0, this.keep(bytes, taken));
    const need = this.need;
    if (other < 0 && taken < need && (!isUtf8 || this.unfinishedIn(have) !== 0)) {
      this.need = need - taken;
      return "";
    }
    this.need = taken;
    return decode(have, this.how);
  }

  private hold(bytes: Uint8Array, count: int, total: int): string {
    this.total = total;
    this.need = total - count;
    this.last.set(bytes.subarray(bytes.length - count));
    return decode(bytes.subarray(0, bytes.length - count), this.how);
  }

  private text(bytes: Uint8Array): string {
    const n = bytes.length;
    if (this.how === Encoding.Utf8) {
      const total = this.unfinishedIn(bytes);
      return this.need === 0 ? decode(bytes, this.how) : this.hold(bytes, total - this.need, total);
    }
    if (this.how !== Encoding.Utf16) return n % 3 === 0 ? decode(bytes, this.how) : this.hold(bytes, n % 3, 3);
    if (n % 2 === 1) return this.hold(bytes, 1, 2);
    return n > 0 && (bytes[n - 1] & 0xfc) === 0xd8 ? this.hold(bytes, 2, 4) : decode(bytes, this.how);
  }

  write(bytes: Uint8Array): string {
    if (bytes.length === 0) return "";
    if (this.how === Encoding.Latin1 || this.how === Encoding.Ascii || this.how === Encoding.Hex) return decode(bytes, this.how);
    if (this.need === 0) return this.text(bytes);
    const first = this.complete(bytes);
    if (first === "") return first;
    const taken = this.need;
    this.need = this.total = 0;
    return E.concat(first, this.text(bytes.subarray(taken)));
  }

  end(bytes: Uint8Array): string {
    try {
      const first = this.write(bytes);
      return this.need === 0 ? first : E.concat(first, decode(this.last.subarray(0, this.total - this.need), this.how));
    } finally {
      this.need = this.total = 0;
    }
  }
}

/** What an object has that the constructor has been called on */
const symDecoder = new E.JSSymbol("decoder");
symDecoder.isPrivate = true;

function decoderOf(self: JS, name: string, isGetter = false): Decoder {
  if (self instanceof Decoder) return self;
  for (let o = self instanceof JSObject ? self : null; o !== null && !o.hidesProto(); o = o.getProto()) {
    const found = o.getOwn(symDecoder).value;
    if (found instanceof Decoder) return found;
  }
  if (isGetter) E.throwType("The StringDecoder." + name + " getter can only be used on instances of StringDecoder");
  throw errorWithCode(realm.typeErrorProto, "ERR_INVALID_THIS", "Can only call StringDecoder." + name + " on instances of StringDecoder");
}

function need(count: int, args: Args): void {
  if (args.length < count) throw errorWithCode(realm.typeErrorProto, "ERR_MISSING_ARGS", "Not enough arguments");
}

function isView(v: JS): boolean {
  return (v instanceof E.TypedArray || v instanceof E.BufferView) && !v.block.isDetached;
}

/** Another thread must not change them meanwhile. */
function withBytes(v: JS, from: int, use: (bytes: Uint8Array) => string): string {
  const bytes = bytesOf(v, "buf");
  if (from > bytes.length) return "";
  return (v as E.BufferView).block.isShared ? use(bytes.slice(from)) : use(bytes.subarray(from));
}

function encodingOf(v: JS): Encoding {
  if (v == null) return Encoding.Utf8;
  const given = E.toStr(v);
  const name = given.length > 9 ? "?" : (asciiLower(given) ?? "?");
  const how = name === "" ? -1 : name === "ucs-2" || name === "utf-16le" ? Encoding.Utf16 : encodingIn(name);
  if (how < 0) throw errorWithCode(realm.typeErrorProto, "ERR_UNKNOWN_ENCODING", E.concat("Unknown encoding: ", given));
  return how as Encoding;
}

export function newStringDecoder(): JSObject {
  const proto = E.newObject();
  const getter = (name: Atom, get: Own<(d: Decoder) => JS>): void => {
    const f = E.newNative("get " + name, 0, self => get(decoderOf(self, name, true)));
    proto.append(name, new E.Accessor(f, undefined), P.Enumerable | P.Accessor);
  };
  getter("lastChar", d => bufferOf(d.last.slice()));
  getter("lastNeed", d => 0 + d.need);
  getter("lastTotal", d => 0 + d.total);
  getter("encoding", d => NAMES[d.how]);
  expose(proto, "write", 1, (self, args) => {
    const d = decoderOf(self, "write");
    const chunk = args.at(0);
    need(1, args);
    if (typeof chunk === "string") return chunk;
    if (!isView(chunk)) invalidArgument("buf", "of type Buffer, TypedArray, or DataView", chunk);
    return withBytes(chunk, 0, bytes => d.write(bytes));
  });
  expose(proto, "end", 1, (self, args) => {
    const d = decoderOf(self, "end");
    if (args.length === 0) return d.end(d.last.subarray(0, 0));
    if (!isView(args.at(0))) E.throwType("Expected Uint8Array");
    return withBytes(args.at(0), 0, bytes => d.end(bytes));
  });
  expose(proto, "text", 2, (self, args) => {
    const d = decoderOf(self, "text");
    need(2, args);
    if (!isView(args.at(0))) E.throwType("Expected Uint8Array");
    const from = E.toInt32(args.at(1));
    return from < 0 ? "" : withBytes(args.at(0), from, bytes => d.write(bytes));
  });
  E.tag(proto, "StringDecoder");
  const shape = E.rootShape(proto);
  return E.constructor("StringDecoder", 0, proto, (self, args, newTarget) => {
    const d = new Decoder(newTarget === undefined ? shape : E.shapeFor(newTarget, () => shape), encodingOf(args.at(0)));
    if (newTarget !== undefined || !(self instanceof JSObject) || self === proto.getOwn("constructor").value) return d;
    self.defineOrThrow("encoding", E.dataDesc(NAMES[d.how], P.Hidden));
    if (self.getOwn(symDecoder).value !== EMPTY) self.delete(symDecoder);
    self.defineOrThrow(symDecoder, E.dataDesc(d, P.Hidden));
    return self;
  });
}

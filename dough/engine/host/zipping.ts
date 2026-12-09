"use dough";
// From JSZlib and JSZstd in runtime/api/BunObject.rs
import { i64 } from "dough";
import { Mode } from "../../bun/lz/context.ts";
import { errand, LARGE, leaveSpent, Op, takeBytes } from "../../bun/sys/errands.ts";
import type { Errand } from "../../bun/sys/errands.ts";
import { Client, compute, runElsewhere } from "../../bun/sys/pool.ts";
import { staged } from "../../bun/lz/staging.ts";
import { Container, Deflater, Flush, packAtOnce, Strategy } from "../../bun/zlib/deflater.ts";
import { Members, Result, Unpacker, Wrapping } from "../../bun/zlib/unpack.ts";
import { declaredSize, Decoder, INVALID, UNKNOWN } from "../../bun/zstd/decoder.ts";
import { Encoder } from "../../bun/zstd/encoder.ts";
import * as E from "../index.ts";
import { Args, JSObject, JSPromise, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { copyInto, hand } from "./disk-later.ts";
import { copyOf, isBinary, isOurs, newNodeBuffer, newUint8Array, refuse, withBytes } from "./net/shared.ts";
import { errorWithCode, expose, integer, newError, optionOf } from "./system.ts";

const NOTHING = new Uint8Array(0);

function expectData(data: JS): JS {
  if (typeof data === "string" || isBinary(data) || data instanceof E.StringObject) return data;
  return refuse("data must be a string, ArrayBuffer or ArrayBufferView");
}

function optionsIn(args: Args, name: string): JSObject | null {
  const options = args.at(1);
  expectData(args.at(0));
  return options === undefined ? null : options instanceof JSObject ? options : refuse(name + " must be an object");
}

export function numberIn(options: JSObject | null, name: Atom, otherwise: int): int {
  const given = optionOf(options, name);
  if (given === undefined) return otherwise;
  const v = E.toNumeric(given);
  return Math.trunc(Math.max(Math.min((typeof v === "number" ? v : E.toNumber(E.toStr(v))) || 0, 2147483647), -2147483648)) as int;
}

function isLibdeflate(options: JSObject | null, of: string): boolean {
  const v = optionOf(options, "library");
  const name = v == null ? "" : typeof v === "string" || v instanceof E.StringObject ? E.toStr(v) : refuse(of + ".library must be a string");
  if (name !== "" && name !== "zlib" && name !== "libdeflate") refuse("Expected library to be one of 'zlib' or 'libdeflate'");
  return name === "libdeflate";
}

function within(options: JSObject | null, name: Atom, least: int, most: int, otherwise: int): int {
  const v = optionOf(options, name);
  return v === undefined ? otherwise : integer(v, "ZlibCompressionOptions." + name, least, most);
}

function pack(args: Args, container: Container): JS {
  const options = optionsIn(args, "ZlibCompressionOptions");
  numberIn(options, "windowBits", 0);
  const isOther = isLibdeflate(options, "ZlibCompressionOptions");
  const level = numberIn(options, "level", 6);
  const memoryLevel = within(options, "memLevel", 1, 9, 8);
  const strategy = within(options, "strategy", 0, 4, 0);
  if (isOther && (level < 0 || level > 12)) refuse("Compression level must be between 0 and 12 for libdeflate");
  if (!isOther && (level < -1 || level > 9)) throw newError("Zlib error: Invalid argument");
  if (isOther && isOurs(args.at(0))) return newUint8Array(withBytes(args.at(0), bytes => copyOf(packAtOnce(bytes, container, level, true))));
  if (isOther) return newUint8Array(withBytes(args.at(0), bytes => copyOf(packAtOnce(staged(bytes), container, level, true))));
  const deflater = new Deflater(container, 15, memoryLevel, level < 0 ? 6 : level, strategy as Strategy);
  return newUint8Array(withBytes(args.at(0), bytes => copyOf(deflater.pack(bytes, Flush.Finish))));
}

function unpack(args: Args, usual: int): JS {
  const options = optionsIn(args, "ZlibDecompressionOptions");
  const given = numberIn(options, "windowBits", usual);
  for (const name of ["level", "memLevel", "strategy"] as Atom[]) numberIn(options, name, 0);
  const bits = isLibdeflate(options, "ZlibDecompressionOptions") ? usual : given;
  const size = Math.abs(bits) & 15;
  if (bits < -15 || bits >= 48 || (size > 0 && size < 8)) throw newError("Zlib error: Invalid argument");
  const unpacker = new Unpacker(bits < 0 ? Wrapping.Raw : bits < 16 ? Wrapping.Zlib : bits < 32 ? Wrapping.Gzip : Wrapping.Either, size);
  if (bits >= 16 && bits < 32) unpacker.members = Members.Gzip;
  const all = withBytes(args.at(0), bytes => unpacker.all(bytes, E.MAX_BYTE_LENGTH, NOTHING));
  unpacker.free();
  if (typeof all !== "number") return newUint8Array(all);
  if (all !== Result.NeedsRoom) throw newError(all === Result.BadData ? unpacker.problem : "Zlib returned an error");
  throw errorWithCode(realm.rangeErrorProto, "ERR_BUFFER_TOO_LARGE", "Cannot create a Buffer larger than " + E.MAX_BYTE_LENGTH + " bytes");
}

function zstdLevel(args: Args): int {
  const level = numberIn(optionsIn(args, "ZstdCompressionOptions"), "level", 3);
  return level >= 1 && level <= 22 ? level : refuse("Compression level must be between 1 and 22");
}

function zstdFailure(size: int): JSObject {
  const name = size === INVALID ? "InvalidZstdData" : size === UNKNOWN || size > 1 << 24 ? "ZstdDecompressionError" : "DecompressionFailed";
  return errorWithCode(realm.errorProto, "ERR_ZSTD", "Decompression failed: " + name);
}

function unzstd(input: Uint8Array): Uint8Array {
  if (input.length === 0) return new Uint8Array(0);
  const decoder = new Decoder();
  const all = decoder.all(input, E.MAX_BYTE_LENGTH);
  decoder.reset();
  if (all === null) throw zstdFailure(declaredSize(input));
  return all;
}

function zstd(input: Uint8Array, level: int): Uint8Array {
  return copyOf(new Encoder(level).pack(input) ?? E.throwRange("Out of memory"));
}

class Zstd extends Client {
  readonly promise: JSPromise = E.newPromise();
  pinned: E.Block | null = null;

  constructor(private readonly size: int) {
    super();
  }

  done(e: Own<Errand>): void {
    if (this.pinned !== null) this.pinned.pins--;
    leaveSpent(e);
    if (e.result >= 0) this.promise.fulfill(newNodeBuffer(takeBytes(e)));
    else this.promise.reject(e.result === -1 ? zstdFailure(this.size) : newError("Out of memory", realm.rangeErrorProto));
  }
}

/** A `level` of 0 unpacks. */
function zstdLater(data: JS, input: Uint8Array, level: int): JS {
  const size = level === 0 ? declaredSize(input) : 0, length = input.length;
  const client = new Zstd(size);
  if (input.length <= 4096 && level <= 4 && size !== UNKNOWN && size <= 32768) {
    E.attempt(
      () => client.promise.fulfill(newNodeBuffer(level === 0 ? unzstd(input) : zstd(input, level))),
      thrown => client.promise.reject(thrown),
    );
    return client.promise;
  }
  const e = errand(Op.Pack, "", "", level === 0 ? Mode.ZstdDecompress : Mode.ZstdCompress);
  if (data instanceof E.BufferView || data instanceof E.BufferObject) {
    (client.pinned = data.block).pins++;
    hand(e, data, 0, length);
  } else copyInto(e, input);
  e.count = E.MAX_BYTE_LENGTH;
  if (level > 0) e.facts = new BigInt64Array([100n, i64(level)]);
  if (length < LARGE && level <= 4 && size !== UNKNOWN && size <= 16 * LARGE) compute(e, client);
  else runElsewhere(e, client);
  return client.promise;
}

export function exposeZipping(on: JSObject): void {
  expose(on, "gzipSync", 1, (self, args) => pack(args, Container.Gzip));
  expose(on, "deflateSync", 1, (self, args) => pack(args, Container.Raw));
  expose(on, "gunzipSync", 1, (self, args) => unpack(args, 31));
  expose(on, "inflateSync", 1, (self, args) => unpack(args, -15));
  expose(on, "zstdCompressSync", 1, (self, args) => {
    const level = zstdLevel(args);
    return newNodeBuffer(withBytes(args.at(0), bytes => zstd(bytes, level)));
  });
  expose(on, "zstdCompress", 1, (self, args) => {
    const level = zstdLevel(args);
    return withBytes(args.at(0), bytes => zstdLater(args.at(0), bytes, level));
  });
  expose(on, "zstdDecompressSync", 1, (self, args) => newNodeBuffer(withBytes(expectData(args.at(0)), unzstd)));
  expose(on, "zstdDecompress", 1, (self, args) => withBytes(expectData(args.at(0)), bytes => zstdLater(args.at(0), bytes, 0)));
}

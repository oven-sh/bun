import { Container, Deflater, Flush, packAtOnce, Strategy } from "../../bun/zlib/deflater.ts";
import { Members, Result, Unpacker, Wrapping } from "../../bun/zlib/unpack.ts";
import { $CodedTypeError } from "./coded.ts";
import { $withBytes } from "./digests.ts";
import { $Uint8Array } from "./typed.ts";

function numberIn(options, name, otherwise: i32): i32 {
  return options !== undefined && name in options && options[name] !== undefined ? $numberOf(options[name]) | 0 : otherwise;
}

function isOther(options): boolean {
  const name = options !== undefined && "library" in options ? (options.library ?? "") : "";
  if (name !== "" && name !== "zlib" && name !== "libdeflate") throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", "Expected library to be one of 'zlib' or 'libdeflate'");
  return name === "libdeflate";
}

function packed<T>(data: T, options, container: Container): $Uint8Array {
  const level = numberIn(options, "level", 6), memory = numberIn(options, "memLevel", 8), strategy = numberIn(options, "strategy", 0);
  check(memory >= 1 && memory <= 9 && strategy >= 0 && strategy <= 4);
  if (isOther(options)) {
    if (level < 0 || level > 12) throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", "Compression level must be between 0 and 12 for libdeflate");
    return $Uint8Array.$of($withBytes(data, "utf8", bytes => packAtOnce(bytes, container, level, true).slice()));
  }
  if (level < -1 || level > 9) throw new Error("Zlib error: Invalid argument");
  const deflater = new Deflater(container, 15, memory, level < 0 ? 6 : level, strategy as Strategy);
  return $Uint8Array.$of($withBytes(data, "utf8", bytes => deflater.pack(bytes, Flush.Finish).slice()));
}

function unpacked<T>(data: T, options, usual: i32): $Uint8Array {
  const bits = isOther(options) ? usual : numberIn(options, "windowBits", usual), size = Math.abs(bits) & 15;
  if (bits < -15 || bits >= 48 || (size > 0 && size < 8)) throw new Error("Zlib error: Invalid argument");
  const unpacker = new Unpacker(bits < 0 ? Wrapping.Raw : bits < 16 ? Wrapping.Zlib : bits < 32 ? Wrapping.Gzip : Wrapping.Either, size);
  if (bits >= 16 && bits < 32) unpacker.members = Members.Gzip;
  const all = $withBytes(data, "utf8", bytes => unpacker.all(bytes, 4294967296, new Uint8Array(0)));
  unpacker.free();
  if (typeof all !== "number") return $Uint8Array.$of(all);
  check(all !== Result.NeedsRoom);
  throw new Error(all === Result.BadData ? unpacker.problem : "Zlib returned an error");
}

export function gzipSync<T>(data: T, options?): $Uint8Array {
  return packed(data, options, Container.Gzip);
}

export function deflateSync<T>(data: T, options?): $Uint8Array {
  return packed(data, options, Container.Raw);
}

export function gunzipSync<T>(data: T, options?): $Uint8Array {
  return unpacked(data, options, 31);
}

export function inflateSync<T>(data: T, options?): $Uint8Array {
  return unpacked(data, options, -15);
}

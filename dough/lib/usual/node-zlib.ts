import { crc32 as checksum } from "../../bun/hash/checksums.ts";
import { Mode } from "../../bun/lz/context.ts";
import { $wholeAsked } from "./asked.ts";
import { Buffer } from "./bytes.ts";
import { $isOutOfRange } from "./coded.ts";
import { $codedAtOnce, $tellCoded, $zlibContext } from "./coders.ts";
import { $withBytes } from "./digests.ts";
import { $offThread } from "./timers.ts";

export type ZlibOptions = unknown;

export abstract class constants {
  static readonly Z_NO_FLUSH = 0;
  static readonly Z_PARTIAL_FLUSH = 1;
  static readonly Z_SYNC_FLUSH = 2;
  static readonly Z_FULL_FLUSH = 3;
  static readonly Z_FINISH = 4;
  static readonly Z_BLOCK = 5;
  static readonly Z_OK = 0;
  static readonly Z_STREAM_END = 1;
  static readonly Z_NEED_DICT = 2;
  static readonly Z_ERRNO = -1;
  static readonly Z_STREAM_ERROR = -2;
  static readonly Z_DATA_ERROR = -3;
  static readonly Z_MEM_ERROR = -4;
  static readonly Z_BUF_ERROR = -5;
  static readonly Z_VERSION_ERROR = -6;
  static readonly Z_NO_COMPRESSION = 0;
  static readonly Z_BEST_SPEED = 1;
  static readonly Z_BEST_COMPRESSION = 9;
  static readonly Z_DEFAULT_COMPRESSION = -1;
  static readonly Z_FILTERED = 1;
  static readonly Z_HUFFMAN_ONLY = 2;
  static readonly Z_RLE = 3;
  static readonly Z_FIXED = 4;
  static readonly Z_DEFAULT_STRATEGY = 0;
  static readonly BROTLI_OPERATION_PROCESS = 0;
  static readonly BROTLI_OPERATION_FLUSH = 1;
  static readonly BROTLI_OPERATION_FINISH = 2;
  static readonly BROTLI_OPERATION_EMIT_METADATA = 3;
  static readonly BROTLI_PARAM_MODE = 0;
  static readonly BROTLI_MODE_GENERIC = 0;
  static readonly BROTLI_MODE_TEXT = 1;
  static readonly BROTLI_MODE_FONT = 2;
  static readonly BROTLI_DEFAULT_MODE = 0;
  static readonly BROTLI_PARAM_QUALITY = 1;
  static readonly BROTLI_MIN_QUALITY = 0;
  static readonly BROTLI_MAX_QUALITY = 11;
  static readonly BROTLI_DEFAULT_QUALITY = 11;
  static readonly BROTLI_PARAM_LGWIN = 2;
  static readonly BROTLI_MIN_WINDOW_BITS = 10;
  static readonly BROTLI_MAX_WINDOW_BITS = 24;
  static readonly BROTLI_DEFAULT_WINDOW = 22;
  static readonly BROTLI_PARAM_LGBLOCK = 3;
  static readonly BROTLI_PARAM_DISABLE_LITERAL_CONTEXT_MODELING = 4;
  static readonly BROTLI_PARAM_SIZE_HINT = 5;
  static readonly BROTLI_PARAM_LARGE_WINDOW = 6;
}

function run<T>(mode: Mode, data: T, options): Buffer {
  return $codedAtOnce($zlibContext(mode, options), data, options);
}

function later<T extends Copy, O extends Copy>(mode: Mode, data: T, options: O, done): void {
  if (typeof options === "function") return later(mode, data, undefined, options);
  $tellCoded($offThread(() => run(mode, data, options)), done);
}

export function crc32<T>(data: T, $value: int = 0): number {
  if ($value < 0 || $value > 4294967295) $isOutOfRange("value", ">= 0 && <= 4294967295", $value);
  return $withBytes(data, "utf8", bytes => checksum(bytes, $value >>> 0));
}

export function deflateSync<T>(data: T, options?): Buffer {
  return run(Mode.Deflate, data, options);
}

export function deflate<T extends Copy, O extends Copy>(data: T, options: O, done?): void {
  later(Mode.Deflate, data, options, done);
}

export function inflateSync<T>(data: T, options?): Buffer {
  return run(Mode.Inflate, data, options);
}

export function inflate<T extends Copy, O extends Copy>(data: T, options: O, done?): void {
  later(Mode.Inflate, data, options, done);
}

export function gzipSync<T>(data: T, options?): Buffer {
  return run(Mode.Gzip, data, options);
}

export function gzip<T extends Copy, O extends Copy>(data: T, options: O, done?): void {
  later(Mode.Gzip, data, options, done);
}

export function gunzipSync<T>(data: T, options?): Buffer {
  return run(Mode.Gunzip, data, options);
}

export function gunzip<T extends Copy, O extends Copy>(data: T, options: O, done?): void {
  later(Mode.Gunzip, data, options, done);
}

export function deflateRawSync<T>(data: T, options?): Buffer {
  return run(Mode.DeflateRaw, data, options);
}

export function deflateRaw<T extends Copy, O extends Copy>(data: T, options: O, done?): void {
  later(Mode.DeflateRaw, data, options, done);
}

export function inflateRawSync<T>(data: T, options?): Buffer {
  return run(Mode.InflateRaw, data, options);
}

export function inflateRaw<T extends Copy, O extends Copy>(data: T, options: O, done?): void {
  later(Mode.InflateRaw, data, options, done);
}

export function unzipSync<T>(data: T, options?): Buffer {
  return run(Mode.Unzip, data, options);
}

export function unzip<T extends Copy, O extends Copy>(data: T, options: O, done?): void {
  later(Mode.Unzip, data, options, done);
}

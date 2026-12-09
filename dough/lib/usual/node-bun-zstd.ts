import { declaredSize, Decoder, INVALID, UNKNOWN } from "../../bun/zstd/decoder.ts";
import { Encoder } from "../../bun/zstd/encoder.ts";
import { Buffer } from "./bytes.ts";
import { $CodedTypeError } from "./coded.ts";
import { $bytesFrom, $withBytes } from "./digests.ts";
import { $offThread } from "./timers.ts";

class Failure extends Error {
  code = "ERR_ZSTD";

  $isNameless(): void {}

  $eachOwn(visit): void {
    visit("code", this.code);
  }
}

function levelIn(options): i32 {
  const level = options !== undefined && "level" in options && options.level !== undefined ? $numberOf(options.level) | 0 : 3;
  if (level < 1 || level > 22) throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", "Compression level must be between 1 and 22");
  return level;
}

function packed(bytes: Uint8Array, level: i32): Buffer {
  return Buffer.$of(new Encoder(level).pack(bytes)!.slice());
}

function unpacked(bytes: Uint8Array): Buffer {
  if (bytes.length === 0) return new Buffer(0);
  const decoder = new Decoder(), all = decoder.all(bytes, 4294967296), size = declaredSize(bytes);
  decoder.reset();
  if (all === null) throw new Failure("Decompression failed: " + (size === INVALID ? "InvalidZstdData" : size === UNKNOWN || size > 1 << 24 ? "ZstdDecompressionError" : "DecompressionFailed"));
  return Buffer.$of(all);
}

export function zstdCompressSync<T>(data: T, options?): Buffer {
  const level = levelIn(options);
  return $withBytes(data, "utf8", bytes => packed(bytes, level));
}

export function zstdDecompressSync<T>(data: T): Buffer {
  return $withBytes(data, "utf8", bytes => unpacked(bytes));
}

export function zstdCompress<T>(data: T, options?): Promise<Buffer> {
  const level = levelIn(options), kept = Buffer.$of($bytesFrom(data));
  return $offThread(() => packed(kept.$items, level));
}

export function zstdDecompress<T>(data: T): Promise<Buffer> {
  const kept = Buffer.$of($bytesFrom(data));
  return $offThread(() => unpacked(kept.$items));
}

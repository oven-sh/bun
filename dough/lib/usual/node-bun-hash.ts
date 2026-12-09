import { adler32, crc32 } from "../../bun/hash/checksums.ts";
import { cityHash32, cityHash64 } from "../../bun/hash/cityhash.ts";
import { murmur32v2, murmur32v3, murmur64v2 } from "../../bun/hash/murmur.ts";
import { rapidhash } from "../../bun/hash/rapidhash.ts";
import { wyhash } from "../../bun/hash/wyhash.ts";
import { xxHash32, xxHash64 } from "../../bun/hash/xxhash.ts";
import { xxHash3 } from "../../bun/hash/xxhash3.ts";
import { $bigOfWord, $wordOfBig } from "./bigint.ts";
import { $withBytes } from "./digests.ts";

function seedOf<S>(seed: S): u64 {
  if (typeof seed === "bigint") return $wordOfBig(seed);
  if (typeof seed !== "number" || seed !== seed || seed === -Infinity) return 0n;
  return seed >= 2 ** 64 ? 0xffffffffffffffffn : $wordOfBig(BigInt(Math.trunc(seed)));
}

function lowIn<S>(seed: S): u32 {
  return Number(seedOf(seed) & 0xffffffffn) >>> 0;
}

export abstract class hash {
  static $call<T>(data: T, seed?) {
    return hash.wyhash(data, seed);
  }

  static wyhash<T>(data: T, seed?) {
    return $bigOfWord($withBytes(data, "utf8", (bytes): u64 => wyhash(seedOf(seed), bytes)));
  }

  static cityHash64<T>(data: T, seed?) {
    return $bigOfWord($withBytes(data, "utf8", (bytes): u64 => cityHash64(bytes, seedOf(seed))));
  }

  static xxHash64<T>(data: T, seed?) {
    return $bigOfWord($withBytes(data, "utf8", (bytes): u64 => xxHash64(seedOf(seed), bytes)));
  }

  static xxHash3<T>(data: T, seed?) {
    return $bigOfWord($withBytes(data, "utf8", (bytes): u64 => xxHash3(seedOf(seed) & 0xffffffffn, bytes)));
  }

  static murmur64v2<T>(data: T, seed?) {
    return $bigOfWord($withBytes(data, "utf8", (bytes): u64 => murmur64v2(bytes, seedOf(seed))));
  }

  static rapidhash<T>(data: T, seed?) {
    return $bigOfWord($withBytes(data, "utf8", (bytes): u64 => rapidhash(seedOf(seed), bytes)));
  }

  static adler32<T>(data: T, seed?): number {
    return $withBytes(data, "utf8", (bytes): number => adler32(bytes, 1));
  }

  static crc32<T>(data: T, seed?): number {
    return $withBytes(data, "utf8", (bytes): number => crc32(bytes, lowIn(seed)));
  }

  static cityHash32<T>(data: T, seed?): number {
    return $withBytes(data, "utf8", (bytes): number => cityHash32(bytes));
  }

  static xxHash32<T>(data: T, seed?): number {
    return $withBytes(data, "utf8", (bytes): number => xxHash32(lowIn(seed), bytes));
  }

  static murmur32v2<T>(data: T, seed?): number {
    return $withBytes(data, "utf8", (bytes): number => murmur32v2(bytes, lowIn(seed)));
  }

  static murmur32v3<T>(data: T, seed?): number {
    return $withBytes(data, "utf8", (bytes): number => murmur32v3(bytes, lowIn(seed)));
  }
}

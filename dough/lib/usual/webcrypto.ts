import { Digest, digestOf } from "../../bun/crypto/hash.ts";
import { hexText } from "../../bun/simd/hex.ts";
import { DOMException } from "./abort.ts";
import { $CodedTypeError, $described } from "./coded.ts";
import { $areBytes, $bytesFrom, $timingSafeEqual } from "./digests.ts";
import { $offThread } from "./timers.ts";
import { ArrayBuffer } from "./typed.ts";

const pool = new Uint8Array(2048);
let used = 2048;

/** They last until the next call. */
export function $someBytes(count: Int<1, 16>): View<Uint8Array> {
  if (used + count > pool.length) fillRandomly(pool), (used = 0);
  used += count;
  return pool.subarray(used - count, used);
}

class SubtleCrypto {
  digest<A, T>(algorithm: A, data: T): Promise<ArrayBuffer> {
    const name = asciiLower(typeof algorithm === "string" ? algorithm : algorithm.name) ?? "", at = ["sha-1", "sha-256", "sha-384", "sha-512"].indexOf(name);
    if (!$areBytes(data)) return Promise.reject<ArrayBuffer>(new $CodedTypeError("ERR_INVALID_ARG_TYPE", 'The "data" argument must be of type ArrayBuffer, Buffer, TypedArray, or DataView. Received ' + $described(data)));
    check(!name.includes("sha3") && !name.includes("shake") && name !== "sha-224");
    if (at < 0) return Promise.reject<ArrayBuffer>(new DOMException("Unrecognized algorithm name", "NotSupportedError"));
    const bytes: Lasting<Uint8Array> = $bytesFrom(data), how = [Digest.Sha1, Digest.Sha256, Digest.Sha384, Digest.Sha512][at];
    return $offThread(() => {
      const made: Lasting<Uint8Array> = digestOf(how, bytes);
      return new ArrayBuffer(made);
    });
  }

  timingSafeEqual<A, B>(a: A, b: B): boolean {
    return $timingSafeEqual(a, b);
  }
}

export abstract class crypto {
  static readonly subtle = new SubtleCrypto();

  static randomUUID(): string {
    const bytes = $someBytes(16);
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const all = hexText(bytes);
    return all.slice(0, 8) + "-" + all.slice(8, 12) + "-" + all.slice(12, 16) + "-" + all.slice(16, 20) + "-" + all.slice(20);
  }

  static getRandomValues<T extends Copy>(into: T): T {
    $asMade(into, it => {
      if (["Float32Array", "Float64Array", "DataView"].includes($classNameOf(it))) throw new DOMException("The data argument must be an integer-type TypedArray", "TypeMismatchError");
      if ($kindOf(it) !== $Kind.Typed) throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", "Failed to execute 'getRandomValues' on 'Crypto': 1st argument is not an ArrayBufferView.");
      else if ($classNameOf(it) === "Uint8Array" || $classNameOf(it) === "Buffer") fillRandomly(it);
      else if ($hasMember(it, "$all")) fillRandomly(it.$all());
      else for (let i = 0; i < it.length; i++) it[i] = load32($someBytes(4), 0);
    });
    return into;
  }
}

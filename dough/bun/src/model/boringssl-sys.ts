"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { stretch, systemRandom } from "../../rust/calls.ts";
import { refusalOfSecrets } from "../../rust/sockets.ts";

export function errorString(given: u32, given2: Bytes): Bytes {
  return refusalOfSecrets();
}

export function pbkdf2Hmac(password: Bytes, salt: Bytes, iterations: u32, digest: string, out: Bytes): boolean {
  "use inline";
  stretch(digest, password, salt, iterations, out);
  return iterations > 0;
}

export function constantTimeEq(a: Bytes, b: Bytes): boolean {
  if (a.length !== b.length) return false;
  const count = Math.min(a.length, b.length);
  let sum: u8 = 0;
  for (let i = 0; i < count; i++) sum |= a[i] ^ b[i];
  return sum === 0;
}

export function randBytes(into: Bytes): void {
  systemRandom(into);
}

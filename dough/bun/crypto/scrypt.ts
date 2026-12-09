"use dough";
// RFC 7914. By its design, where it reads depends on the password.
import { add, as32, at128, check, declassify, early512, load, load32, pick32, rotl32s, simd128, store, store32, xor } from "dough";
import type { Cpu } from "dough";
import type { Hidden, In } from "./bytes.ts";
import { Digest, pbkdf2 } from "./hash.ts";

/** Of `a`, or of the sum of `a` and `b`. The words of each 64 bytes are in the order of the diagonals. */
function mix(d: Cpu<128>, a: In, b: In, out: Hidden): void {
  const size = out.length;
  check(size >= 128 && a.length >= size && (b.length === 0 || b.length >= size));
  const part = (at: int) => as32(b.length > 0 ? xor(load(d, a, at), load(d, b, at)) : load(d, a, at));
  let w = part(size - 64), x = part(size - 48), y = part(size - 32), z = part(size - 16);
  for (let at = 0; at + 64 <= size; at += 64) {
    const p = (w = xor(w, part(at))), q = (x = xor(x, part(at + 16))), r = (y = xor(y, part(at + 32))), s = (z = xor(z, part(at + 48)));
    for (let round = 0; round < 8; round++) {
      x = xor(x, rotl32s(add(w, z), 7));
      y = xor(y, rotl32s(add(x, w), 9));
      z = xor(z, rotl32s(add(y, x), 13));
      w = xor(w, rotl32s(add(z, y), 18));
      [x, y, z] = [pick32(z, 1, 2, 3, 0), pick32(y, 2, 3, 0, 1), pick32(x, 3, 0, 1, 2)];
    }
    const to = ((at >> 1) & -64) + ((at & 64) !== 0 ? size >> 1 : 0);
    store(out, to, (w = add(w, p)));
    store(out, to + 16, (x = add(x, q)));
    store(out, to + 32, (y = add(y, r)));
    store(out, to + 48, (z = add(z, s)));
  }
}

function mixWell(a: In, b: In, out: Hidden): void {
  const most = early512();
  if (most !== null) mix(at128(most), a, b, out);
  else mix(simd128(), a, b, out);
}

/** Where the word comes from that is at `at`. */
function diagonal(at: int): int {
  return (at & -64) | ((((at >> 2) & 3) * 20 + ((at >> 4) & 3) * 16) & 63);
}

/** `cost` is a power of two. */
export function scrypt(password: In, salt: In, cost: int, blockSize: int, parallel: int, out: Hidden): void {
  const size = 128 * blockSize;
  const all: Hidden = new Uint8Array(size * parallel), memory: Hidden = new Uint8Array(size * (cost + 2));
  const slot = (i: int): View<Hidden> => memory.subarray(i * size, (i + 1) * size);
  pbkdf2(Digest.Sha256, password, salt, 1, all);
  for (let from = 0; from < all.length; from += size) {
    for (let at = 0; at < size; at += 4) store32(memory, at, load32(all, from + diagonal(at)));
    for (let i = 0; i < cost; i++) mixWell(slot(i), slot(0).subarray(0, 0), slot(i + 1));
    for (let i = 0; i < cost; i++) {
      const now = slot(cost + (i & 1));
      mixWell(now, slot(declassify(load32(now, size - 64)) % cost), slot(cost + (~i & 1)));
    }
    for (let at = 0; at < size; at += 4) store32(all, from + diagonal(at), load32(memory, cost * size + at));
  }
  pbkdf2(Digest.Sha256, password, all, 1, out);
}

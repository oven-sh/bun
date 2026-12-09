// Made by tools/from-rust/bun.sh.
import { allFrom } from "../../rust/lists.ts";
import { isSame } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { repeated } from "../../rust/buf.ts";
import { AtLeast10, AtLeast8 } from "./records.ts";

/** With 32 bits, the end cannot overflow, which leaves one comparison. */
export function chunkAt_10(cpu: D, bytes: Bytes, at: u32): Bytes | null {
  "use inline";
  const to = at + 10;
  if (!(at <= to && to <= bytes.length)) return null;
  return to - at === 10 ? bytes.subarray(at, to) : null;
}

/** With 32 bits, the end cannot overflow, which leaves one comparison. */
export function chunkAt_9(cpu: D, bytes: Bytes, at: u32): Bytes | null {
  "use inline";
  const to = at + 9;
  if (!(at <= to && to <= bytes.length)) return null;
  return to - at === 9 ? bytes.subarray(at, to) : null;
}

export function newAtLeast_10(cpu: D, bytes: Bytes): AtLeast10 | null {
  "use inline";
  if (!(bytes.length >= 10)) return null;
  const last = (bytes.length - 10) >>> 0;
  const to = last + 10;
  if (!(to <= bytes.length)) return null;
  const bytes2: Bytes = bytes.subarray(0, to);
  return new AtLeast10(bytes2);
}

export function newAtLeast_8(cpu: D, bytes: Bytes): AtLeast8 | null {
  "use inline";
  if (!(bytes.length >= 8)) return null;
  const last = (bytes.length - 8) >>> 0;
  const to = last + 8;
  if (!(to <= bytes.length)) return null;
  const bytes2: Bytes = bytes.subarray(0, to);
  return new AtLeast8(bytes2);
}

export function chunkAtMut_2(cpu: D, bytes: Bytes, at: u32): Bytes | null {
  "use inline";
  const to = at + 2;
  if (!(at <= to && to <= bytes.length)) return null;
  return to - at === 2 ? bytes.subarray(at, to) : null;
}

/** Copies `bytes` to the start of `out` if they fit. */
export function bytesPut(cpu: D, out: Bytes, bytes: Bytes): true | null {
  if (!(bytes.length <= out.length)) return null;
  out.set(bytes);
  return true;
}

/** How many bytes `a` and `b` end with in common. */
export function commonSuffix(cpu: D, a: Bytes, b: Bytes): usize {
  const count = Math.min(a.length, b.length);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const item = a[a.length - 1 - i];
    const item2 = b[b.length - 1 - i];
    if (item !== item2) break;
    count2++;
  }
  return count2;
}

export function isOneByteRepeated(cpu: D, bytes: Bytes): boolean {
  const first = bytes.length > 0 ? bytes[0] : 0;
  const length = bytes.length;
  const count = Math.trunc(length / 32);
  const rest = bytes.subarray(length - (length % 32));
  const chunks: Bytes = bytes.subarray(0, count * 32);
  const rest2 = rest;
  const to = Math.trunc(chunks.length / 32);
  return allFrom(0, to, i => isSame(chunks.subarray(i * 32, i * 32 + 32), repeated(first, 32))) && rest2.every(x => x === first);
}

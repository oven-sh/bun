// Made by tools/from-rust/bun.sh.
import { load16, load32, subarray } from "dough";
import { cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed } from "../rust/buf.ts";

/** Returns the two halves of a `uint32_t`, in memory order. */
export function u16Halves(word: u32): [u16, u16] {
  "use inline";
  const a = (word >>> 0) & 255;
  const b = (word >>> 8) & 255;
  const c = (word >>> 16) & 255;
  const d = (word >>> 24) & 255;
  return [a | (b << 8), c | (d << 8)];
}

/** Returns the header of a trie as 16-bit units. */
export function u16Array(bytes: Bytes): Lasting<u16[]> {
  const a = bytes[0];
  const b = bytes[1];
  const c = bytes[2];
  const d = bytes[3];
  const e = bytes[4];
  const f = bytes[5];
  const g = bytes[6];
  const h = bytes[7];
  const i = bytes[8];
  const j = bytes[9];
  const k = bytes[10];
  const l = bytes[11];
  const m = bytes[12];
  const n = bytes[13];
  const o = bytes[14];
  const p = bytes[15];
  return [a | (b << 8), c | (d << 8), e | (f << 8), g | (h << 8), i | (j << 8), k | (l << 8), m | (n << 8), o | (p << 8)];
}

/** Like `from_offset`, usable in constants. */
export function bytesViewTryFromOffset_I324(bytes: Bytes, offset: usize, count: usize): Bytes | null {
  if (offset <= bytes.length) {
    const rest: Bytes = cut(bytes, offset);
    const length = rest.length;
    const count2 = Math.trunc(length / 4);
    if (count <= count2) {
      const chunks: Bytes = rest.subarray(0, count * 4);
      return chunks;
    }
  }
  return null;
}

/** Like `from_offset`, usable in constants. */
export function bytesViewTryFromOffset_U162(bytes: Bytes, offset: usize, count: usize): Bytes | null {
  if (offset <= bytes.length) {
    const rest: Bytes = cut(bytes, offset);
    const length = rest.length;
    const count2 = Math.trunc(length / 2);
    if (count <= count2) {
      const chunks: Bytes = rest.subarray(0, count * 2);
      return chunks;
    }
  }
  return null;
}

/** Like `from_offset`, usable in constants. */
export function bytesViewTryFromOffset_U324(bytes: Bytes, offset: usize, count: usize): Bytes | null {
  if (offset <= bytes.length) {
    const rest: Bytes = cut(bytes, offset);
    const length = rest.length;
    const count2 = Math.trunc(length / 4);
    if (count <= count2) {
      const chunks: Bytes = rest.subarray(0, count * 4);
      return chunks;
    }
  }
  return null;
}

/** Like `from_offset`, usable in constants. */
export function bytesViewTryFromOffset_U81(bytes: Bytes, offset: usize, count: usize): Bytes | null {
  if (offset <= bytes.length) {
    const rest: Bytes = cut(bytes, offset);
    const length = rest.length;
    const count2 = Math.trunc(length / 1);
    if (count <= count2) {
      const chunks: Bytes = rest.subarray(0, count);
      return chunks;
    }
  }
  return null;
}

/** Returns `[range]`, clamped to the length. Only damaged data produce a range out of bounds. */
export function bytesViewSlice_I324RangeFromUsize(bytesView: Bytes, range: [usize, usize]): Bytes {
  const from = range[0];
  const to = Math.max(Math.trunc(bytesView.length / 4), range[0]);
  return bytesViewSliceClamped_I324(bytesView, [from, to]);
}

/** Returns `[range]`, clamped to the length. Only damaged data produce a range out of bounds. */
export function bytesViewSlice_I324RangeUsize(bytesView: Bytes, range: [usize, usize]): Bytes {
  "use inline";
  return bytesViewSliceClamped_I324(bytesView, range);
}

/** Returns `[range]`, clamped to the length. Only damaged data produce a range out of bounds. */
export function bytesViewSlice_U162RangeFromUsize(bytesView: Bytes, range: [usize, usize]): Bytes {
  const from = range[0];
  const to = Math.max(Math.trunc(bytesView.length / 2), range[0]);
  return bytesViewSliceClamped_U162(bytesView, [from, to]);
}

/** Returns `[range]`, clamped to the length. Only damaged data produce a range out of bounds. */
export function bytesViewSlice_U162RangeUsize(bytesView: Bytes, range: [usize, usize]): Bytes {
  "use inline";
  return bytesViewSliceClamped_U162(bytesView, range);
}

/** Returns `[range]`, clamped to the length. Only damaged data produce a range out of bounds. */
export function bytesViewSlice_U324RangeFromUsize(bytesView: Bytes, range: [usize, usize]): Bytes {
  const from = range[0];
  const to = Math.max(Math.trunc(bytesView.length / 4), range[0]);
  return bytesViewSliceClamped_U324(bytesView, [from, to]);
}

/** Returns `[range]`, clamped to the length, for a caller that checks each index later. */
export function bytesViewSliceClamped_I324(bytesView: Bytes, range: [usize, usize]): Bytes {
  "use inline";
  const end = Math.min(range[1], Math.trunc(bytesView.length / 4));
  const to = Math.trunc(bytesView.length / 4);
  const from = Math.min(range[0], end);
  let x: Bytes;
  if (from <= end && end <= to) {
    const value: Bytes = bytesView.subarray(from * 4, end * 4);
    x = value;
  } else {
    x = listed([]);
  }
  return x;
}

/** Returns `[range]`, clamped to the length, for a caller that checks each index later. */
export function bytesViewSliceClamped_U162(bytesView: Bytes, range: [usize, usize]): Bytes {
  "use inline";
  const end = Math.min(range[1], Math.trunc(bytesView.length / 2));
  const to = Math.trunc(bytesView.length / 2);
  const from = Math.min(range[0], end);
  let x: Bytes;
  if (from <= end && end <= to) {
    const value: Bytes = bytesView.subarray(from * 2, end * 2);
    x = value;
  } else {
    x = listed([]);
  }
  return x;
}

/** Returns `[range]`, clamped to the length, for a caller that checks each index later. */
export function bytesViewSliceClamped_U324(bytesView: Bytes, range: [usize, usize]): Bytes {
  "use inline";
  const end = Math.min(range[1], Math.trunc(bytesView.length / 4));
  const to = Math.trunc(bytesView.length / 4);
  const from = Math.min(range[0], end);
  let x: Bytes;
  if (from <= end && end <= to) {
    const value: Bytes = bytesView.subarray(from * 4, end * 4);
    x = value;
  } else {
    x = listed([]);
  }
  return x;
}

/** Copies `[start, start + out.len())`. Elements past the end read as 0. */
export function bytesViewCopyTo_U162(bytesView: Bytes, start: usize, out: Lasting<u16[]>): void {
  const to = Math.trunc(bytesView.length / 2);
  const source: Bytes = start <= to ? bytesView.subarray(start * 2, to * 2) : listed([]);
  const at = Math.min(out.length, Math.trunc(source.length / 2));
  const inside: Lasting<u16[]> = subarray(out, 0, at);
  const outside: Lasting<u16[]> = subarray(out, at);
  const to2 = Math.trunc(source.length / 2);
  const count = Math.min(inside.length, to2);
  for (let i = 0; i < count; i++) {
    const bytes = cut(source, i * 2, i * 2 + 2);
    inside[i] = load16(bytes, 0);
  }
  for (let i = 0; i < outside.length; i++) {
    const to3 = Math.trunc(bytesView.length / 2);
    const at6 = Math.trunc(bytesView.length / 2);
    let x: u16;
    if (at6 < to3) {
      const bytes = cut(bytesView, at6 * 2, at6 * 2 + 2);
      x = load16(bytes, 0);
    } else {
      x = 0;
    }
    outside[i] = x;
  }
}

/** Copies `[start, start + out.len())`. Elements past the end read as 0. */
export function bytesViewCopyTo_U324(bytesView: Bytes, start: usize, out: Lasting<u32[]>): void {
  const to = Math.trunc(bytesView.length / 4);
  const source: Bytes = start <= to ? bytesView.subarray(start * 4, to * 4) : listed([]);
  const at = Math.min(out.length, Math.trunc(source.length / 4));
  const inside: Lasting<u32[]> = subarray(out, 0, at);
  const outside: Lasting<u32[]> = subarray(out, at);
  const to2 = Math.trunc(source.length / 4);
  const count = Math.min(inside.length, to2);
  for (let i = 0; i < count; i++) {
    const bytes = cut(source, i * 4, i * 4 + 4);
    inside[i] = load32(bytes, 0);
  }
  for (let i = 0; i < outside.length; i++) {
    const to3 = Math.trunc(bytesView.length / 4);
    const at6 = Math.trunc(bytesView.length / 4);
    let x: u32;
    if (at6 < to3) {
      const bytes = cut(bytesView, at6 * 4, at6 * 4 + 4);
      x = load32(bytes, 0);
    } else {
      x = 0;
    }
    outside[i] = x;
  }
}

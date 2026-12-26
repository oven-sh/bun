// The source of the program, as static_tier/source.h reads it.

import { RUNTIME } from "./runtime";

const { SOURCE_BLOCK } = RUNTIME;
const [MAX_LITERALS, LONG_MATCH] = [15, 63];
const [HASH_BITS, ATTEMPTS] = [13, 8];

/** Positions count from 1 here. By a hash of four bytes, the last that has them, and by a position, the one before. */
const [latest, earlier] = [new Uint16Array(1 << HASH_BITS), new Uint16Array(SOURCE_BLOCK)];
const out = new Uint8Array(2 * SOURCE_BLOCK);

function writeStep(size: number, bytes: Uint8Array, from: number, to: number, length: number, distance: number) {
  for (; to - from > MAX_LITERALS; from += MAX_LITERALS) size = writeStep(size, bytes, from, from + MAX_LITERALS, 0, 0);
  const head = (to - from) | (Math.min(length, LONG_MATCH) << 4) | (distance << 10);
  ((out[size++] = head), (out[size++] = head >> 8), (out[size++] = head >> 16));
  while (from < to) out[size++] = bytes[from++];
  if (length >= LONG_MATCH) ((out[size++] = length), (out[size++] = length >> 8));
  return size;
}
function lengthOfMatch(bytes: Uint8Array, at: number, distance: number) {
  const end = Math.min(bytes.length, at + distance);
  let next = at;
  while (next < end && bytes[next] === bytes[next - distance]) next++;
  return next - at;
}
/** For `SourcePlane::expand`, which describes the format. */
function compress(bytes: Uint8Array) {
  const end = bytes.length;
  let [size, done, word] = [0, 0, (bytes[0] << 16) | (bytes[1] << 8) | bytes[2]];
  latest.fill(0);
  for (let at = 0; at + 4 <= end; at++) {
    word = (word << 8) | bytes[at + 3];
    const hash = Math.imul(word, 0x9e3779b1) >>> (32 - HASH_BITS);
    earlier[at] = latest[hash];
    latest[hash] = at + 1;
  }
  for (let at = 0; at + 4 <= end;) {
    let longest = 3;
    let distance = 0;
    for (let from = earlier[at] - 1, left = ATTEMPTS; from >= 0 && left--; from = earlier[from] - 1) {
      if (at + longest === end || bytes[from + longest] !== bytes[at + longest]) continue;
      const length = lengthOfMatch(bytes, at, at - from);
      if (length > longest) ((longest = length), (distance = at - from));
    }
    // Where a few bytes repeat, matches from further back are longer.
    while (longest === distance && 2 * distance <= at) {
      const length = lengthOfMatch(bytes, at, 2 * distance);
      if (length <= longest) break;
      ((longest = length), (distance *= 2));
    }
    if (distance) ((size = writeStep(size, bytes, done, at, longest, distance)), (done = at += longest));
    else at++;
  }
  return out.slice(0, done < end ? writeStep(size, bytes, done, end, 0, 0) : size);
}

function highBytesOf(text: string) {
  const bytes = new Uint8Array(text.length);
  for (let at = 0; at < text.length; at++) bytes[at] = text.charCodeAt(at) >> 8;
  return bytes;
}

/**
 * Where each stream starts and the last one ends, then the streams.
 * A block has one for the low bytes of its characters, and one for the high bytes, which is empty if those are all 0.
 */
export function packSource(source: string) {
  const streams: Uint8Array[] = [];
  for (let at = 0; at < source.length; at += SOURCE_BLOCK) {
    const block = source.slice(at, at + SOURCE_BLOCK);
    streams.push(compress(new Uint8Array(Buffer.from(block, "latin1"))));
    streams.push(/[^\0-\xff]/.test(block) ? compress(highBytesOf(block)) : new Uint8Array(0));
  }
  const starts = new Uint32Array(streams.length + 1);
  let size = (starts[0] = starts.byteLength);
  streams.forEach((stream, n) => (starts[n + 1] = size += stream.length));
  // The reader loads 16 bytes at a time.
  const bytes = Buffer.concat([new Uint8Array(starts.buffer), ...streams], (size + 19) & ~3);
  return { bytes, length: source.length };
}
export type PackedSource = ReturnType<typeof packSource>;

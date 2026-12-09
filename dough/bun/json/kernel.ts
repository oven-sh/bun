// From highway_json.cpp
"use on demand";
import { addCarry, and, as8, as16, ch, ctz64, equalBits, load, loadBlock, shr, shuffle, splat8, u64, widest, wrapU64 } from "dough";
import type { Vec32 } from "../rust/vectors.ts";

export const STRUCTURAL = 0x07;
export const WHITESPACE = 0x18;
const ODDITY = 0x20;
const CONTROL = 0x40;
const LOW = new Uint8Array([0x50, 0x40, 0x40, 0x40, 0x40, 0x40, 0x40, 0x60, 0x40, 0x48, 0x4c, 0x41, 0x42, 0x49, 0x40, 0x60]);
const HIGH = new Uint8Array([0x48, 0x40, 0x32, 0x04, 0x00, 0x01, 0x00, 0x01, 0, 0, 0, 0, 0, 0, 0, 0]);
export const BYTE_CLASS = new Uint8Array(256);
for (let b = 0; b < 256; b++) BYTE_CLASS[b] = LOW[b & 15] & HIGH[b >> 4];

const HAS_BACKSLASH_IN_STRING = 1;
const HAS_CONTROL_IN_STRING = 2;
const HAS_ODDITY = 8;
const ALL: u64 = 0xffffffffffffffffn;
const EVEN: u64 = 0x5555555555555555n;
const not = (x: u64): u64 => x ^ ALL;
const lastBlock = new Uint8Array(64);

function prefixXor(bits: u64): u64 {
  let x = bits;
  x ^= wrapU64(x << 1n);
  x ^= wrapU64(x << 2n);
  x ^= wrapU64(x << 4n);
  x ^= wrapU64(x << 8n);
  x ^= wrapU64(x << 16n);
  return x ^ wrapU64(x << 32n);
}

/** It adds the places where tokens begin to `window`, unless there is an oddity, and gives the flags. */
export function indexChunk(input: Uint8Array, base: usize, window: Vec32, dirtyBlocks: BigUint64Array, state: BigUint64Array): u32 {
  let flags: u32 = 0;
  const index = (out: Uint32Array): usize =>
    widest(d => {
      const nibble = splat8(d, 15);
      const low = loadBlock(d, LOW, 0);
      const high = loadBlock(d, HIGH, 0);
      let wasEscaped = state[0];
      let wasInString = state[1];
      let wasScalar = state[2];
      let count = 0;
      for (let at = 0; at < input.length; at += 64) {
        const isWhole = at + 64 <= input.length;
        if (!isWhole) lastBlock.fill(0).set(input.subarray(at));
        const block = isWhole ? input.subarray(at, at + 64) : lastBlock;
        const valid = isWhole ? ALL : wrapU64((1n << u64(input.length - at)) - 1n);
        let backslashes: u64 = 0n;
        let quotes: u64 = 0n;
        let notStructural: u64 = 0n;
        let neither: u64 = 0n;
        let notOdd: u64 = 0n;
        let notControl: u64 = 0n;
        for (let part = 0; part + d.bytes <= 64; part += d.bytes) {
          const v = load(d, block, part);
          const kind = and(shuffle(low, and(v, nibble)), shuffle(high, and(as8(shr(as16(v), 4)), nibble)));
          const placed = (bits: u64): u64 => wrapU64(bits << u64(part));
          const lacks = (bits: u8): u64 => placed(equalBits(and(kind, splat8(d, bits)), splat8(d, 0)));
          backslashes |= placed(equalBits(v, splat8(d, ch("\\"))));
          quotes |= placed(equalBits(v, splat8(d, ch('"'))));
          notStructural |= lacks(STRUCTURAL);
          neither |= lacks(STRUCTURAL | WHITESPACE);
          notOdd |= lacks(ODDITY);
          notControl |= lacks(CONTROL);
        }
        let escaped = wasEscaped;
        wasEscaped = 0n;
        if (backslashes !== 0n) {
          const escaping = backslashes & not(escaped);
          const followsEscape = wrapU64(escaping << 1n) | escaped;
          const [onEven, carry] = addCarry(escaping & not(EVEN) & not(followsEscape), escaping, 0n);
          wasEscaped = carry;
          escaped = (EVEN ^ wrapU64(onEven << 1n)) & followsEscape;
        }
        const realQuotes = quotes & not(escaped);
        const inString = prefixXor(realQuotes) ^ wasInString;
        wasInString = wrapU64(0n - (inString >> 63n));
        if ((not(notOdd | inString) & valid) !== 0n) return ((flags = HAS_ODDITY), 0);
        const escapes = backslashes & inString & valid;
        const controls = not(notControl) & inString & valid;
        if ((escapes | controls) !== 0n) {
          dirtyBlocks[at >> 12] |= wrapU64(1n << u64((at >> 6) & 63));
          flags |= (escapes !== 0n ? HAS_BACKSLASH_IN_STRING : 0) | (controls !== 0n ? HAS_CONTROL_IN_STRING : 0);
        }
        const scalar = neither & not(inString | realQuotes);
        const scalarStart = scalar & not(wrapU64(scalar << 1n) | wasScalar);
        wasScalar = scalar >> 63n;
        let emit = (not(notStructural | inString) | realQuotes | scalarStart) & valid;
        for (; emit !== 0n; emit &= emit - 1n) out[count++] = base + at + ctz64(emit);
      }
      state[0] = wasEscaped;
      state[1] = wasInString;
      state[2] = wasScalar;
      return count;
    });
  window.appendWith(index);
  return flags;
}

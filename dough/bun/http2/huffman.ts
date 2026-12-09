"use dough";
// RFC 7541, appendix B
import { int, u64, wrapU64 } from "dough";

/** In base 36, from tools/gen-hpack.ts. The codes are given out by length, and then in order. */
const LENGTHS =
  "dnsssssssoussussssssssusssssssss6aacd68baa8b8666555666666678f6cad67777777777777777777777878djde6f56565666577666567655677777fbeds" +
  "kmkkmmmnmnnnnnonoomnonnnnlmnmnnomlkmmnnlnmmolmnnllmlnmnnkmmmnmmnqqkjmnmpqqqrrqopjlqrrqrollqqsrrrkoklmllnmmppooqnqrqqrrrrrsrrrrrqu";
const QUICK = 10;
const END = 256;

class Tables {
  readonly lengths = new Uint8Array(257);
  readonly codes = new Uint32Array(257);
  /** By the first bits: the length times 256 and the symbol, or 0 if it takes more */
  readonly quick = new Uint16Array(1 << QUICK);
  readonly inOrder = new Uint16Array(257);
  /** By length: what follows the last code, in the highest of 32 bits, and what to add to a code for its place in `inOrder` */
  readonly limits = new Float64Array(31);
  readonly offsets = new Int32Array(31);

  constructor() {
    for (let i = 0; i <= END; i++) this.lengths[i] = parseInt(LENGTHS[i], 36);
    for (let length = 1, code = 0, place = 0; length <= 30; length++) {
      code *= 2;
      this.offsets[length] = place - code;
      for (let i = 0; i <= END; i++) {
        if (this.lengths[i] !== length) continue;
        if (length <= QUICK) this.quick.fill(length * 256 + i, code << (QUICK - length), (code + 1) << (QUICK - length));
        this.inOrder[place++] = i;
        this.codes[i] = code++;
      }
      this.limits[length] = code * 2 ** (32 - length);
    }
  }
}
let made: Tables | null = null;

export function codedLength(text: string): int {
  const { lengths } = (made ??= new Tables());
  let bits = 7;
  for (let i = 0; i < text.length; i++) bits += lengths[text.charCodeAt(i) & 255];
  return 0 + Math.trunc(bits / 8);
}

/** `out` has `codedLength` */
export function encode(text: string, out: Uint8Array): void {
  const { lengths, codes } = (made ??= new Tables());
  let held: u64 = 0n;
  let count = 0;
  let at = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i) & 255;
    held = wrapU64(held << u64(lengths[c] & 31)) | u64(codes[c]);
    for (count += lengths[c]; count >= 8; count -= 8) out[at++] = int((held >> u64((count - 8) & 63)) & 255n);
  }
  if (count > 0) out[at] = int((wrapU64(held << u64((8 - count) & 7)) | u64(255 >> count)) & 255n);
}

/** How much it has written, or -1 if it is wrong. `out` has room for 8 bytes for each 5. */
export function decode(bytes: Uint8Array, out: Uint8Array): int {
  const { quick, limits, offsets, inOrder } = (made ??= new Tables());
  let held: u64 = 0n;
  let count = 0;
  let written = 0;
  for (let i = 0; ;) {
    for (; count <= 56 && i < bytes.length; count += 8) held |= wrapU64(u64(bytes[i++]) << u64((56 - count) & 63));
    // What is missing counts as ones, with which no short code begins.
    const top = int(held >> 32n) | (count < 32 ? 0xffffffff >>> count : 0);
    const known = quick[top >>> (32 - QUICK)];
    let length = known >> 8;
    let symbol = known & 255;
    if (known === 0) {
      for (length = QUICK + 1; length < 30 && top >>> 0 >= limits[length];) length++;
      symbol = inOrder[(top >>> (32 - length)) + offsets[length]];
    }
    if (length > count) return count < 8 && top === -1 ? written : -1;
    if (symbol === END) return -1;
    out[written++] = symbol;
    held = wrapU64(held << u64(length & 31));
    count -= length;
  }
}

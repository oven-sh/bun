// From VLQ.rs
export const VLQ_MAX_IN_BYTES = 7;

const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** By character */
const VALUES =
  "\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f" +
  "\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x7f\x3e\x7f\x7f\x7f\x3f\x34\x35\x36\x37\x38\x39\x3a\x3b\x3c\x3d\x7f\x7f\x7f\x7f\x7f\x7f" +
  "\x7f\x00\x01\x02\x03\x04\x05\x06\x07\x08\x09\x0a\x0b\x0c\x0d\x0e\x0f\x10\x11\x12\x13\x14\x15\x16\x17\x18\x19\x7f\x7f\x7f\x7f\x7f" +
  "\x7f\x1a\x1b\x1c\x1d\x1e\x1f\x20\x21\x22\x23\x24\x25\x26\x27\x28\x29\x2a\x2b\x2c\x2d\x2e\x2f\x30\x31\x32\x33\x7f\x7f\x7f\x7f\x7f";
/** 16 more than what a character means that is a whole number, or 64 */
const ALONE =
  "\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40" +
  "\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40" +
  "\x40\x10\x10\x11\x0f\x12\x0e\x13\x0d\x14\x0c\x15\x0b\x16\x0a\x17\x09\x18\x08\x19\x07\x1a\x06\x1b\x05\x1c\x04\x40\x40\x40\x40\x40" +
  "\x40\x1d\x03\x1e\x02\x1f\x01\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40\x40";

function storeSeveral(to: Uint8Array, at: usize, vlq: u32): usize {
  for (; vlq > 31; vlq >>>= 5) to[at++] = DIGITS.charCodeAt((vlq & 31) | 32);
  to[at] = DIGITS.charCodeAt(vlq & 31);
  return at + 1;
}

/** It says where it ends. */
export function storeVlq(to: Uint8Array, at: usize, value: i32): usize {
  "use inline";
  const vlq = value >= 0 ? (value << 1) >>> 0 : ((Math.abs(value) << 1) | 1) >>> 0;
  if (vlq > 31) return storeSeveral(to, at, vlq);
  to[at] = DIGITS.charCodeAt(vlq);
  return at + 1;
}

class VLQResult implements Value {
  constructor(
    readonly value: i32,
    readonly start: usize,
  ) {}
}

const signed = (vlq: u32): i32 => ((vlq & 1) === 0 ? (vlq >>> 1) | 0 : -((vlq >>> 1) | 0));

function decodeSeveral(encoded: Uint8Array, start: usize): VLQResult {
  let vlq: u32 = 0;
  const end = Math.min(encoded.length, start + VLQ_MAX_IN_BYTES + 1);
  for (let i = start, shift = 0; i < end; i++, shift += 5) {
    const digit = VALUES.charCodeAt(encoded[i] & 0x7f);
    vlq = (vlq | ((digit & 31) << (shift & 31))) >>> 0;
    if ((digit & 32) === 0) return new VLQResult(signed(vlq), i + 1);
  }
  return new VLQResult(0, start);
}

export function decode(encoded: Uint8Array, start: usize): VLQResult {
  "use inline";
  const alone = start < encoded.length ? ALONE.charCodeAt(encoded[start] & 0x7f) : 64;
  return alone < 64 ? new VLQResult(alone - 16, start + 1) : decodeSeveral(encoded, start);
}

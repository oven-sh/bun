"use on demand";
import { checkedSubI64, saturatingAddU64, usizeOf } from "../../rust/integers.ts";
import { i64, u64, wrapI64, wrapU64 } from "dough";

/** The bytes that a subprocess may still write to its stdout or stderr pipe. */
export class MaxBuf implements Value {
  constructor(
    readonly kind: Kind,
    /** Not the reader's owner, which is a `FileReader` once script has asked for the stream. */
    public owner: Owner | null,
    public remainingBytes: i64,
  ) {}

  /** `true` if the budget is gone and the owner has just been told, which happens once. */
  onReadBytes(this: Pinned<MaxBuf>, bytes: u64): boolean {
    const delta = bytes <= 0x7fffffffffffffffn ? wrapI64(bytes) : i64(0);
    const remaining = checkedSubI64(this.remainingBytes, delta) ?? -1n;
    this.remainingBytes = remaining;
    if (remaining >= 0n) return false;
    const owner = this.owner;
    this.owner = null;
    if (owner === null) return false;
    owner.onOverflow(owner.ptr, this.kind);
    return true;
  }

  /**
   * Trims `len` to the remaining budget plus `OVERREAD_ALLOWANCE`: unclamped,
   * a 256 KB scratch read off a socketpair overshoots `maxBuffer` by hundreds
   * of KB. Never makes it zero (that would read as EOF).
   */
  clampReadLen(this: Pinned<MaxBuf>, len: usize): usize {
    "use inline";
    const remaining = this.remainingBytes >= 0n ? wrapU64(this.remainingBytes) : 0n;
    const limit = usizeOf(saturatingAddU64(remaining, OVERREAD_ALLOWANCE));
    return Math.min(len, limit);
  }
}

/** The `Subprocess`, and how it is told that the budget is gone. */
class Owner implements Value {
  constructor(
    readonly ptr: unknown,
    readonly onOverflow: (a: unknown, b: Kind) => void,
  ) {}
}

/**
 * How far the read that crosses `maxBuffer` may overshoot it: one Node-sized
 * stdio read. Must stay nonzero, Node's `spawnSync` documents `stdout`
 * exceeding `maxBuffer` by up to one read.
 */
const OVERREAD_ALLOWANCE: u64 = 0x10000n; // 64n * 0x400n

export const enum Kind {
  Stdout,
  Stderr,
}

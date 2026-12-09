import { ch, u64, wrapU64 } from "dough";
import { SourceRange } from "../ast/log.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Vec32, Vec64 } from "../rust/vectors.ts";
import { BYTE_CLASS, STRUCTURAL, WHITESPACE, indexChunk } from "./kernel.ts";

export const FLAG_HAS_BACKSLASH_IN_STRING = (1 << 0) >>> 0;

export const FLAG_HAS_CTRL_IN_STRING = (1 << 1) >>> 0;

const FLAG_ODDITY = (1 << 3) >>> 0;

const SENTINELS = 2;

const REFILL_INPUT = 8 * 1024;

export const LOOKBEHIND = 16;

/** Errors the indexer itself can detect; the index stream is truncated at the error. */
export const enum IndexErrorKind {
  UnterminatedBlockComment,
  UnexpectedSlash,
  DocumentTooLarge,
}
export type IndexError =
  | { readonly kind: IndexErrorKind.UnterminatedBlockComment; readonly pos: usize }
  | { readonly kind: IndexErrorKind.UnexpectedSlash; readonly pos: usize }
  | { readonly kind: IndexErrorKind.DocumentTooLarge };

/** The streaming structural index over one document. See the module docs. */
export class StructuralIndex {
  constructor(
    readonly contents: Bytes,
    public win: Vec32,
    public base: usize,
    public dirty: Vec64,
    /** Flags accumulated over everything indexed so far. */
    public flags: u32,
    /** First comment seen (scalar indexer only). */
    public firstComment: SourceRange | null,
    /** Set when the indexer hit an error. */
    public indexError: IndexError | null,
    public done: boolean,
    public srcOff: usize,
    readonly kernelState: Inline<BigUint64Array, 3>,
    public useScalar: boolean,
    public sI: usize,
    public sPrevScalar: boolean,
    public sPendingEscape: boolean,
    public sSkip: usize,
  ) {}

  static create(contents: Bytes): StructuralIndex {
    return StructuralIndex.withProducer(contents, false);
  }

  static withProducer(contents: Bytes, useScalar: boolean): StructuralIndex {
    if (contents.length > 0x7fffffff) {
      const idx = StructuralIndex.empty(contents, useScalar);
      idx.indexError = { kind: IndexErrorKind.DocumentTooLarge };
      idx.done = true;
      return idx;
    }
    const winCap = Math.min(contents.length, REFILL_INPUT) + 66 + SENTINELS + LOOKBEHIND;
    const dirtyWords = Math.trunc((Math.trunc((contents.length + 64 - 1) / 64) + 64 - 1) / 64) + 1;
    const idx = StructuralIndex.empty(contents, useScalar);
    idx.win = new Vec32(winCap);
    idx.dirty = Vec64.filled(dirtyWords, 0n);
    return idx;
  }

  static empty(contents: Bytes, useScalar: boolean): StructuralIndex {
    return new StructuralIndex(
      contents,
      new Vec32(),
      0,
      new Vec64(),
      0,
      null,
      null,
      false,
      0,
      new BigUint64Array(3),
      useScalar,
      0,
      false,
      false,
      0,
    );
  }

  /** Byte position of index `logical`, producing more of the index as needed. */
  at(logical: usize): usize {
    if (logical - this.base >= this.win.length) this.fillTo(logical);
    return this.win.view()[logical - this.base];
  }

  fillTo(logical: usize): void {
    while (logical - this.base >= this.win.length) {
      if (this.done) {
        const part = this.win.view();
        const last = part[part.length - 1];
        this.win.push(last);
        continue;
      }
      const keepFrom = Math.max(Math.max(logical - LOOKBEHIND, 0), this.base) - this.base;
      if (keepFrom > 0) {
        this.win.view().copyWithin(0, keepFrom);
        this.win.truncate(this.win.length - keepFrom);
        this.base += keepFrom;
      }
      this.refillOnce();
    }
  }

  refillOnce(): void {
    const len = this.contents.length;
    if (!this.useScalar) {
      if (this.srcOff >= len) {
        this.finish();
        return;
      }
      const chunkLen = Math.min(len - this.srcOff, REFILL_INPUT);
      const wordOff = Math.trunc(this.srcOff / 4096);
      const nwords = Math.trunc((Math.trunc((chunkLen + 64 - 1) / 64) + 64 - 1) / 64);
      const chunkFlags = indexChunk(
        this.contents.subarray(this.srcOff, this.srcOff + chunkLen),
        this.srcOff,
        this.win,
        this.dirty.view().subarray(wordOff, wordOff + nwords),
        this.kernelState,
      );
      if ((chunkFlags & FLAG_ODDITY) >>> 0 !== 0) {
        this.useScalar = true;
        this.sSkip = this.base + this.win.length;
        this.dirty.view().fill(0n);
        return;
      }
      this.flags = (this.flags | chunkFlags) >>> 0;
      this.srcOff += chunkLen;
      return;
    }
    this.scalarRefill();
  }

  finish(): void {
    const len = this.contents.length >>> 0;
    this.win.push(len);
    this.win.push(len);
    this.done = true;
  }

  /** Does `[from, to)` overlap a 64-byte block with a backslash or control char inside a string? */
  isDirty(from: usize, to: usize): boolean {
    if (to <= from) return false;
    const dirty = this.dirty;
    const first = Math.floor(from / 64);
    const last = Math.floor((to - 1) / 64);
    const fw = Math.floor(first / 64);
    const fb = first & 63;
    const lw = Math.floor(last / 64);
    const lb = last & 63;
    if (fw === lw) {
      const mask: u64 = wrapU64(0xffffffffffffffffn << u64(fb)) & (0xffffffffffffffffn >> u64(63 - lb));
      return (dirty.view()[fw] & mask) !== 0n;
    }
    if (
      (dirty.view()[fw] & wrapU64(0xffffffffffffffffn << u64(fb))) !== 0n ||
      (dirty.view()[lw] & (0xffffffffffffffffn >> u64(63 - lb))) !== 0n
    )
      return true;
    return dirty
      .view()
      .subarray(fw + 1, lw)
      .some(wOf => wOf !== 0n);
  }

  scalarRefill(): void {
    const s = this.contents;
    const n = s.length;
    const emitCap = this.win.capacity - SENTINELS - 2;
    let i: usize = this.sI;
    while (i < n) {
      if (this.win.length >= emitCap) {
        this.sI = i;
        return;
      }
      const c = s[i];
      const wasEscaped = this.sPendingEscape;
      this.sPendingEscape = false;
      if ((c === ch('"') || c === ch("'")) && !wasEscaped) {
        if (this.sSkip > 0) {
          this.sSkip--;
        } else {
          this.win.push(i >>> 0);
        }
        this.sPrevScalar = false;
        const quote = c;
        i++;
        while (i < n) {
          const b = s[i];
          if (b === quote) {
            if (this.sSkip > 0) {
              this.sSkip--;
            } else {
              this.win.push(i >>> 0);
            }
            i++;
            break;
          }
          if (b === ch("\\")) {
            this.flags = (this.flags | FLAG_HAS_BACKSLASH_IN_STRING) >>> 0;
            const block = Math.floor(i / 64);
            this.dirty.view()[Math.floor(block / 64)] |= wrapU64(1n << u64(block & 63));
            if (i + 1 < s.length) {
              const e = s[i + 1];
              if (e < 0x20) {
                this.flags = (this.flags | FLAG_HAS_CTRL_IN_STRING) >>> 0;
                const block2 = Math.floor((i + 1) / 64);
                this.dirty.view()[Math.floor(block2 / 64)] |= wrapU64(1n << u64(block2 & 63));
              }
            }
            i += 2;
            continue;
          }
          if (b < 0x20) {
            this.flags = (this.flags | FLAG_HAS_CTRL_IN_STRING) >>> 0;
            const block = Math.floor(i / 64);
            this.dirty.view()[Math.floor(block / 64)] |= wrapU64(1n << u64(block & 63));
          }
          i++;
        }
      } else if (c === ch("/")) {
        this.sPrevScalar = false;
        const start = i;
        if (i + 1 < s.length && s[i + 1] === ch("/")) {
          i += 2;
          while (i < n) {
            const b = s[i];
            if (b === ch("\n") || b === ch("\r") || isLsPs(s, i)) break;
            i++;
          }
        } else if (i + 1 < s.length && s[i + 1] === ch("*")) {
          i += 2;
          for (;;) {
            if (i >= n) {
              this.fail({ kind: IndexErrorKind.UnterminatedBlockComment, pos: start });
              return;
            }
            if (s[i] === ch("*") && i + 1 < s.length && s[i + 1] === ch("/")) {
              i += 2;
              break;
            }
            i++;
          }
        } else {
          this.fail({ kind: IndexErrorKind.UnexpectedSlash, pos: i });
          return;
        }
        if (this.firstComment === null) this.firstComment = new SourceRange(start, (i - start) | 0);
      } else {
        const cls = BYTE_CLASS[c];
        if ((cls & STRUCTURAL) !== 0) {
          if (this.sSkip > 0) {
            this.sSkip--;
          } else {
            this.win.push(i >>> 0);
          }
          this.sPrevScalar = false;
        } else if ((cls & WHITESPACE) !== 0) {
          this.sPrevScalar = false;
        } else {
          if (c === ch("\\") && !wasEscaped) this.sPendingEscape = true;
          if (!this.sPrevScalar) {
            if (this.sSkip > 0) {
              this.sSkip--;
            } else {
              this.win.push(i >>> 0);
            }
          }
          this.sPrevScalar = true;
        }
        i++;
      }
    }
    this.sI = i;
    this.finish();
  }

  fail(e: IndexError): void {
    this.indexError = e;
    this.finish();
  }
}

export function isLsPs(s: Uint8Array, i: usize): boolean {
  return (
    s[i] === 0xe2 &&
    i + 1 < s.length &&
    s[i + 1] === 0x80 &&
    ((i + 2 < s.length && s[i + 2] === 0xa8) || (i + 2 < s.length && s[i + 2] === 0xa9))
  );
}

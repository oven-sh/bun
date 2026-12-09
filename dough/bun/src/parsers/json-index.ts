"use on demand";
import { type Bytes, cut } from "../../rust/bytes.ts";
import { USIZE_MAX, unreachable } from "../../rust/core.ts";
import { divCeil } from "../../rust/integers.ts";
import { anyFrom } from "../../rust/lists.ts";
import { Vec, filled, pinned, roomy, vecOf } from "../../rust/vec.ts";
import { ch, int, subarray, u64, wrapU64 } from "dough";
import { Range, usize2loc } from "../ast/index.ts";
import { IS_NATIVE } from "../bun-core/env.ts";
import { appendWith } from "../bun-core/index.ts";
import { CLASS_STRUCTURAL, CLASS_WHITESPACE, JSON_BYTE_CLASS } from "../codegen/json-byte-class.ts";
import { jsonStructuralIndexChunk } from "../model/highway.ts";

const JSON_BYTE_CLASS_AT_HAND: Inline<Bytes, 256> = JSON_BYTE_CLASS.slice();
export const FLAG_HAS_BACKSLASH_IN_STRING: u32 = 1 << 0;
export const FLAG_HAS_CTRL_IN_STRING: u32 = 1 << 1;
const FLAG_ODDITY: u32 = 1 << 3;
const SENTINELS: usize = 2;
export const LOOKBEHIND: usize = 16;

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
export class StructuralIndex implements Value {
  constructor(
    readonly contents: Bytes,
    readonly win: Inline<Pinned<Vec<u32>>>,
    public base: usize,
    readonly dirty: Inline<Pinned<Vec<u64>>>,
    /** Flags accumulated over everything indexed so far. */
    public flags: u32,
    /** First comment seen (scalar indexer only). */
    public firstComment: Range | null,
    /** Set when the indexer hit an error. */
    public indexError: IndexError | null,
    public done: boolean,
    public srcOff: usize,
    readonly kernelState: Inline<Lasting<u64[]>, 3>,
    public useScalar: boolean,
    public sI: usize,
    public sPrevScalar: boolean,
    public sPendingEscape: boolean,
    public sSkip: usize,
  ) {}

  moved(): StructuralIndex {
    return new StructuralIndex(
      this.contents,
      this.win.moved(),
      this.base,
      this.dirty.moved(),
      this.flags,
      this.firstComment,
      this.indexError,
      this.done,
      this.srcOff,
      this.kernelState.slice(),
      this.useScalar,
      this.sI,
      this.sPrevScalar,
      this.sPendingEscape,
      this.sSkip,
    );
  }

  static withProducer(contents: Bytes, useScalar: boolean): StructuralIndex {
    if (contents.length > 0x7fffffff) {
      const idx = pinned(StructuralIndex.empty(contents, useScalar));
      idx.indexError = { kind: IndexErrorKind.DocumentTooLarge } as IndexError | null;
      idx.done = true;
      return idx.moved();
    }
    const winCap = Math.min(contents.length, 4096) + 66 + SENTINELS + LOOKBEHIND;
    const dirtyWords = divCeil(divCeil(contents.length, 64), 64) + 1;
    const idx = pinned(StructuralIndex.empty(contents, useScalar));
    idx.win.become(roomy<u32>(winCap));
    idx.dirty.become(vecOf(filled(dirtyWords, 0n)));
    return idx.moved();
  }

  static empty(contents: Bytes, useScalar: boolean): StructuralIndex {
    "use inline";
    return new StructuralIndex(
      contents,
      /* win */ new Vec<u32>(),
      /* base */ 0,
      /* dirty */ new Vec<u64>(),
      /* flags */ 0,
      /* firstComment */ null,
      /* indexError */ null,
      /* done */ false,
      /* srcOff */ 0,
      /* kernelState */ new Array<u64>(3).fill(0n),
      useScalar,
      /* sI */ 0,
      /* sPrevScalar */ false,
      /* sPendingEscape */ false,
      /* sSkip */ 0,
    );
  }

  /** Byte position of index `logical`, producing more of the index as needed. */
  at(this: Pinned<StructuralIndex>, logical: usize): usize {
    "use inline";
    if (logical - this.base >= this.win.length) this.fillTo(logical);
    return this.win.room[logical - this.base];
  }

  fillTo(this: Pinned<StructuralIndex>, logical: usize): void {
    "use cold";
    while (logical - this.base >= this.win.length) {
      if (this.done) {
        if (this.win.length === 0) unreachable();
        const last = this.win.room[this.win.length - 1];
        this.win.push(last);
        continue;
      }
      const keepFrom = Math.max(Math.max(logical - LOOKBEHIND, 0), this.base) - this.base;
      if (keepFrom > 0) {
        this.win.room.copyWithin(0, keepFrom, this.win.length);
        this.win.truncate(this.win.length - keepFrom);
        this.base += keepFrom;
      }
      this.refillOnce();
    }
  }

  refillOnce(this: Pinned<StructuralIndex>): void {
    const len = this.contents.length;
    if (IS_NATIVE && !this.useScalar) {
      if (this.srcOff >= len) {
        this.finish();
        return;
      }
      const chunkLen = Math.min(len - this.srcOff, 4096);
      const wordOff = Math.trunc(this.srcOff / 0x1000);
      const nwords = divCeil(divCeil(chunkLen, 64), 64);
      const chunkFlags = appendWith<u32, u32>(this.win, USIZE_MAX, out =>
        jsonStructuralIndexChunk(
          cut(this.contents, this.srcOff, this.srcOff + chunkLen),
          this.srcOff,
          out,
          subarray(this.dirty.room, wordOff, wordOff + nwords),
          this.kernelState,
        ),
      );
      if ((chunkFlags & FLAG_ODDITY) !== 0) {
        this.useScalar = true;
        this.sSkip = this.base + this.win.length;
        this.dirty.room.fill(0n, 0, this.dirty.length);
        return;
      }
      this.flags = (this.flags | chunkFlags) >>> 0;
      this.srcOff += chunkLen;
      return;
    }
    this.scalarRefill();
  }

  finish(this: Pinned<StructuralIndex>): void {
    "use inline";
    const len = this.contents.length >>> 0;
    this.win.push(len);
    this.win.push(len);
    this.done = true;
  }

  /** Does `[from, to)` overlap a 64-byte block with a backslash or control char inside a string? */
  isDirty(this: Pinned<StructuralIndex>, from: usize, to: usize): boolean {
    "use inline";
    if (to <= from) return false;
    const dirty = this.dirty;
    const first = int(u64(from) >> 6n);
    const last = int(u64(to - 1) >> 6n);
    const fw = int(u64(first) >> 6n);
    const fb = first & 63;
    const lw = int(u64(last) >> 6n);
    const lb = last & 63;
    if (fw === lw) {
      const mask: u64 = wrapU64(0xffffffffffffffffn << u64(fb)) & (0xffffffffffffffffn >> u64(63 - lb));
      return (dirty.room[fw] & mask) !== 0n;
    }
    if (
      (dirty.room[fw] & wrapU64(0xffffffffffffffffn << u64(fb))) !== 0n ||
      (dirty.room[lw] & (0xffffffffffffffffn >> u64(63 - lb))) !== 0n
    )
      return true;
    const from2 = fw + 1;
    return anyFrom(from2, lw, i => dirty.room[i] !== 0n);
  }

  scalarRefill(this: Pinned<StructuralIndex>): void {
    const s = this.contents;
    const n = s.length;
    const emitCap = Math.min(n, 4096) + 64 + LOOKBEHIND;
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
        if (this.sSkip > 0) this.sSkip--;
        else this.win.push(i >>> 0);
        this.sPrevScalar = false;
        i++;
        while (i < n) {
          const b = s[i];
          if (b === c) {
            if (this.sSkip > 0) this.sSkip--;
            else this.win.push(i >>> 0);
            i++;
            break;
          }
          if (b === ch("\\")) {
            this.flags = (this.flags | FLAG_HAS_BACKSLASH_IN_STRING) >>> 0;
            const block = int(u64(i) >> 6n);
            this.dirty.room[int(u64(block) >> 6n)] |= wrapU64(1n << u64(block & 63));
            const at = i + 1;
            if (at < s.length && s[at] < 32) {
              this.flags = (this.flags | FLAG_HAS_CTRL_IN_STRING) >>> 0;
              const block = int(u64(i + 1) >> 6n);
              this.dirty.room[int(u64(block) >> 6n)] |= wrapU64(1n << u64(block & 63));
            }
            i += 2;
            continue;
          }
          if (b < 32) {
            this.flags = (this.flags | FLAG_HAS_CTRL_IN_STRING) >>> 0;
            const block = int(u64(i) >> 6n);
            this.dirty.room[int(u64(block) >> 6n)] |= wrapU64(1n << u64(block & 63));
          }
          i++;
        }
      } else if (c === ch("/")) {
        this.sPrevScalar = false;
        const start = i;
        const at = i + 1;
        if (at < s.length && s[at] === ch("/")) {
          i += 2;
          while (i < n) {
            const b = s[i];
            if (b === 10 || b === 13 || isLsPs(s, i)) break;
            i++;
          }
        } else if (at < s.length && s[at] === ch("*")) {
          i += 2;
          for (;;) {
            if (i >= n) {
              this.fail({ kind: IndexErrorKind.UnterminatedBlockComment, pos: start });
              return;
            }
            if (s[i] === ch("*")) {
              const at = i + 1;
              if (at < s.length && s[at] === ch("/")) {
                i += 2;
                break;
              }
            }
            i++;
          }
        } else {
          this.fail({ kind: IndexErrorKind.UnexpectedSlash, pos: i });
          return;
        }
        if (this.firstComment === null) this.firstComment = new Range(usize2loc(start), (i - start) | 0);
      } else {
        const cls = JSON_BYTE_CLASS_AT_HAND[c];
        if ((cls & CLASS_STRUCTURAL) !== 0) {
          if (this.sSkip > 0) this.sSkip--;
          else this.win.push(i >>> 0);
          this.sPrevScalar = false;
        } else if ((cls & CLASS_WHITESPACE) !== 0) {
          this.sPrevScalar = false;
        } else {
          if (c === ch("\\") && !wasEscaped) this.sPendingEscape = true;
          if (!this.sPrevScalar) {
            if (this.sSkip > 0) this.sSkip--;
            else this.win.push(i >>> 0);
          }
          this.sPrevScalar = true;
        }
        i++;
      }
    }
    this.sI = i;
    this.finish();
  }

  fail(this: Pinned<StructuralIndex>, e: IndexError): void {
    "use cold";
    this.indexError = e;
    this.finish();
  }
}

export function isLsPs(s: Bytes, i: usize): boolean {
  "use inline";
  if (s[i] !== 226) return false;
  const at = i + 1;
  if (!(at < s.length && s[at] === 128)) return false;
  const at2 = i + 2;
  return (at2 < s.length && s[at2] === 168) || (at2 < s.length && s[at2] === 169);
}

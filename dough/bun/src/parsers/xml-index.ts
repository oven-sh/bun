"use on demand";
import { type Bytes, cut } from "../../rust/bytes.ts";
import { USIZE_MAX, unreachable, wrappingSub } from "../../rust/core.ts";
import { type SliceOf, Vec, roomy } from "../../rust/vec.ts";
import { subarray, u64 } from "dough";
import { IS_NATIVE } from "../bun-core/env.ts";
import { appendWith_U32UnitFn } from "../bun-core/index.ts";
import { CLASS_ALWAYS, CLASS_GT, CLASS_LT, CLASS_TAG } from "../codegen/xml-byte-class.ts";
import { XML_BYTE_CLASS_AT_HAND } from "./tables.ts";
import { low, u16StructuralIndexChunk, u16Value, u16WIDE, u8Low, u8StructuralIndexChunk, u8Value, u8WIDE } from "./xml.ts";

const SENTINELS: usize = 2;
const REFILL_INPUT: usize = 8 * 0x400;
const LOOKBEHIND: usize = 4;

/**
 * The streaming structural index over one buffer of code units (`u8` for
 * UTF-8 / Latin-1, `u16` for UTF-16 — indexed by the scalar producer, whose
 * non-characters are the units 0xFFFE / 0xFFFF); ends with two `len` sentinels.
 */
export class StructuralIndex<U extends number, V extends SliceOf<U>> implements Value {
  constructor(
    readonly contents: V,
    readonly win: Inline<Pinned<Vec<u32>>>,
    public base: usize,
    public done: boolean,
    public srcOff: usize,
    readonly kernelState: Inline<Lasting<u64[]>, 3>,
    readonly useScalar: boolean,
    public sInTag: boolean,
    /** Scalar producer, UTF-16: the last unit seen was a lead surrogate. */
    public sPendingLead: boolean,
  ) {}

  static new<U extends number, V extends SliceOf<U>>(contents: V): StructuralIndex<U, V> {
    return StructuralIndex.withProducer<U, V>(contents, !IS_NATIVE);
  }

  static withProducer<U extends number, V extends SliceOf<U>>(contents: V, useScalar: boolean): StructuralIndex<U, V> {
    "use inline";
    // Positions are stored as `u32`; transcoding can double the parser's `i32::MAX` bound.
    const winCap = Math.min(contents.length, REFILL_INPUT) + 64 + SENTINELS + LOOKBEHIND;
    return new StructuralIndex<U, V>(
      contents,
      roomy<u32>(winCap),
      /* base */ 0,
      /* done */ false,
      /* srcOff */ 0,
      /* kernelState */ new Array<u64>(3).fill(0n),
      useScalar,
      /* sInTag */ false,
      /* sPendingLead */ false,
    );
  }

  /** Byte position of index `logical`, producing more of the index as needed. */
  at(this: Pinned<StructuralIndex<u16, Lasting<u16[]>>>, logical: usize): usize {
    "use inline";
    for (;;) {
      const at = wrappingSub(logical, this.base);
      if (at < this.win.length) {
        const p = this.win.room[at];
        return p;
      }
      this.fillTo(logical);
    }
  }

  /** Byte position of index `logical`, producing more of the index as needed. */
  atU8(this: Pinned<StructuralIndex<u8, Bytes>>, logical: usize): usize {
    "use inline";
    for (;;) {
      const at = wrappingSub(logical, this.base);
      if (at < this.win.length) {
        const p = this.win.room[at];
        return p;
      }
      this.fillToU8(logical);
    }
  }

  /** The first index `>= logical` whose position is `>= pos`, and that position. */
  seek(this: Pinned<StructuralIndex<u16, Lasting<u16[]>>>, logical: usize, pos: usize): [usize, usize] {
    "use inline";
    let rel: usize = wrappingSub(logical, this.base);
    const win = this.win.all();
    // The window ends with the sentinels once the input is exhausted, so
    // within it this loop needs no end check beyond the length.
    for (;;) {
      if (rel >= win.length) break;
      const p = win[rel];
      if (p >= pos) return [this.base + rel, p];
      rel++;
    }
    return this.seekRefill(this.base + Math.min(rel, win.length), pos);
  }

  /** The first index `>= logical` whose position is `>= pos`, and that position. */
  seekU8(this: Pinned<StructuralIndex<u8, Bytes>>, logical: usize, pos: usize): [usize, usize] {
    "use inline";
    let rel: usize = wrappingSub(logical, this.base);
    const win = this.win.all();
    // The window ends with the sentinels once the input is exhausted, so
    // within it this loop needs no end check beyond the length.
    for (;;) {
      if (rel >= win.length) break;
      const p = win[rel];
      if (p >= pos) return [this.base + rel, p];
      rel++;
    }
    return this.seekRefillU8(this.base + Math.min(rel, win.length), pos);
  }

  seekRefill(this: Pinned<StructuralIndex<u16, Lasting<u16[]>>>, logical: usize, pos: usize): [usize, usize] {
    "use cold";
    for (;;) {
      const p = this.at(logical);
      if (p >= pos) return [logical, p];
      logical++;
    }
  }

  seekRefillU8(this: Pinned<StructuralIndex<u8, Bytes>>, logical: usize, pos: usize): [usize, usize] {
    "use cold";
    for (;;) {
      const p = this.atU8(logical);
      if (p >= pos) return [logical, p];
      logical++;
    }
  }

  fillTo(this: Pinned<StructuralIndex<u16, Lasting<u16[]>>>, logical: usize): void {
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

  fillToU8(this: Pinned<StructuralIndex<u8, Bytes>>, logical: usize): void {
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
      this.refillOnceU8();
    }
  }

  refillOnce(this: Pinned<StructuralIndex<u16, Lasting<u16[]>>>): void {
    const len = this.contents.length;
    if (this.srcOff >= len) {
      this.finish();
      return;
    }
    const chunkLen = Math.min(len - this.srcOff, REFILL_INPUT);
    const chunk = subarray(this.contents, this.srcOff, this.srcOff + chunkLen);
    if (IS_NATIVE && !this.useScalar) {
      appendWith_U32UnitFn(this.win, USIZE_MAX, out => {
        u16StructuralIndexChunk(chunk, this.srcOff, out, this.kernelState);
      });
    } else {
      this.scalarChunk(chunk, this.srcOff);
    }
    this.srcOff += chunkLen;
  }

  refillOnceU8(this: Pinned<StructuralIndex<u8, Bytes>>): void {
    const len = this.contents.length;
    if (this.srcOff >= len) {
      this.finishU8();
      return;
    }
    const chunkLen = Math.min(len - this.srcOff, REFILL_INPUT);
    const chunk = cut(this.contents, this.srcOff, this.srcOff + chunkLen);
    if (IS_NATIVE && !this.useScalar) {
      appendWith_U32UnitFn(this.win, USIZE_MAX, out => {
        u8StructuralIndexChunk(chunk, this.srcOff, out, this.kernelState);
      });
    } else {
      this.scalarChunkU8(chunk, this.srcOff);
    }
    this.srcOff += chunkLen;
  }

  finish(this: Pinned<StructuralIndex<U, V>>): void {
    const len = this.contents.length;
    // A lead surrogate as the very last unit never got its verdict.
    if (u16WIDE() && ((this.kernelState[1] & 1n) !== 0n || this.sPendingLead)) this.win.push((len - 1) >>> 0);
    this.win.push(len);
    this.win.push(len);
    this.done = true;
  }

  finishU8(this: Pinned<StructuralIndex<U, V>>): void {
    const len = this.contents.length >>> 0;
    // A lead surrogate as the very last unit never got its verdict.
    if (u8WIDE() && ((this.kernelState[1] & 1n) !== 0n || this.sPendingLead)) this.win.push((len - 1) >>> 0);
    this.win.push(len);
    this.win.push(len);
    this.done = true;
  }

  scalarChunk(this: Pinned<StructuralIndex<U, V>>, chunk: V, base: usize): void {
    let inTag = this.sInTag;
    for (let i = 0; i < chunk.length; i++) {
      const u = chunk[i];
      const c = low(u);
      const cls = XML_BYTE_CLASS_AT_HAND[c];
      if (cls === 0) {
        if (u16WIDE()) {
          const v = u16Value(u);
          const leadBefore = this.sPendingLead;
          this.sPendingLead = false;
          const x = v & 64512;
          if (x === 55296) {
            if (leadBefore) this.win.push((base + i - 1) >>> 0);
            this.sPendingLead = true;
            continue;
          }
          if (x === 56320) {
            if (!leadBefore) this.win.push((base + i) >>> 0);
            continue;
          }
          if (leadBefore) this.win.push((base + i - 1) >>> 0);
        }
        const nonchar = u16WIDE()
          ? (u16Value(u) | 1) >>> 0 === 0xffff
          : (c | 1) === 191 && base + i >= 2 && low(this.contents[base + i - 1]) === 191 && low(this.contents[base + i - 2]) === 239;
        if (nonchar) this.win.push((base + i) >>> 0);
        continue;
      }
      if (u16WIDE()) {
        const leadBefore = this.sPendingLead;
        this.sPendingLead = false;
        if (leadBefore) this.win.push((base + i - 1) >>> 0);
      }
      if ((cls & CLASS_LT) !== 0) inTag = true;
      else if ((cls & CLASS_GT) !== 0) inTag = false;
      else if ((cls & CLASS_ALWAYS) === 0 && !(inTag && (cls & CLASS_TAG) !== 0)) continue;
      this.win.push((base + i) >>> 0);
    }
    this.sInTag = inTag;
  }

  scalarChunkU8(this: Pinned<StructuralIndex<U, V>>, chunk: V, base: usize): void {
    let inTag = this.sInTag;
    for (let i = 0; i < chunk.length; i++) {
      const u = chunk[i];
      const c = u8Low(u);
      const cls = XML_BYTE_CLASS_AT_HAND[c];
      if (cls === 0) {
        if (u8WIDE()) {
          const v = u8Value(u);
          const leadBefore = this.sPendingLead;
          this.sPendingLead = false;
          const x = v & 64512;
          if (x === 55296) {
            if (leadBefore) this.win.push((base + i - 1) >>> 0);
            this.sPendingLead = true;
            continue;
          }
          if (x === 56320) {
            if (!leadBefore) this.win.push((base + i) >>> 0);
            continue;
          }
          if (leadBefore) this.win.push((base + i - 1) >>> 0);
        }
        const nonchar = u8WIDE()
          ? (u8Value(u) | 1) >>> 0 === 0xffff
          : (c | 1) === 191 && base + i >= 2 && u8Low(this.contents[base + i - 1]) === 191 && u8Low(this.contents[base + i - 2]) === 239;
        if (nonchar) this.win.push((base + i) >>> 0);
        continue;
      }
      if (u8WIDE()) {
        const leadBefore = this.sPendingLead;
        this.sPendingLead = false;
        if (leadBefore) this.win.push((base + i - 1) >>> 0);
      }
      if ((cls & CLASS_LT) !== 0) inTag = true;
      else if ((cls & CLASS_GT) !== 0) inTag = false;
      else if ((cls & CLASS_ALWAYS) === 0 && !(inTag && (cls & CLASS_TAG) !== 0)) continue;
      this.win.push((base + i) >>> 0);
    }
    this.sInTag = inTag;
  }
}

"use on demand";
import { Buf, bytesOf64, listed, oneByte, zeros } from "../../rust/buf.ts";
import { type Bytes, cut } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { checkedAddI32, usizeOf, usizeOfInt } from "../../rust/integers.ts";
import { loadedAll, storedAll } from "../../rust/pointers.ts";
import { saturatingMulUsize } from "../../rust/rare.ts";
import { Vec, partitionPoint, pinned } from "../../rust/vec.ts";
import { bitOf, ch, load16, load32, load64, store16, store32, store64, subarray, u64, wrapU64 } from "dough";
import { vlqDecode } from "../base64/index.ts";
import { appendWith_U8UnitFn } from "../bun-core/index.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import type { Ordinal } from "../bun-core/util.ts";
import { ThrownFromVlqError } from "../common/records.ts";
import { BorrowedBuf } from "../model/core/io/borrowed-buf.ts";
import { LineColumnOffset, SourceMapState, appendMappingToBuffer, loadLineColumnOffset } from "./index.ts";
import { Mapping } from "./mapping.ts";

const FLUSH_WINDOW_TABLE: Bytes = listed([255]);

function loadHeader(from: Bytes, at: usize): Header {
  return new Header(
    /* totalLen */ load64(from, at),
    /* mappingCount */ load64(from, at + 8),
    /* unused */ load32(from, at + 16),
    /* objectBraceCount */ load32(from, at + 20),
    /* syncCount */ load32(from, at + 24),
    /* streamOffset */ load32(from, at + 28),
  );
}

function loadObjectBrace(from: Bytes, at: usize): ObjectBrace {
  return new ObjectBrace(loadLineColumnOffset(from, at), loadLineColumnOffset(from, at + 8));
}

function loadSyncEntry(from: Bytes, at: usize): SyncEntry {
  return new SyncEntry(
    /* generatedLine */ load32(from, at) | 0,
    /* generatedColumn */ load32(from, at + 4) | 0,
    /* byteOffset */ load32(from, at + 8),
    /* originalLine */ load32(from, at + 12) | 0,
    /* originalColumn */ load32(from, at + 16) | 0,
    /* sourceIndex */ load32(from, at + 20) | 0,
  );
}

function loadWindowHeader(from: Bytes, at: usize): WindowHeader {
  return new WindowHeader(
    /* count */ from[at],
    /* flags */ from[at + 1],
    /* genColLen */ load16(from, at + 2),
    /* origLineLen */ load16(from, at + 4),
    /* origColLen */ load16(from, at + 6),
    /* genLineMask */ load64(from, at + 8),
    /* origLineEqMask */ load64(from, at + 16),
    /* origColEqMask */ load64(from, at + 24),
  );
}

/** A sync entry is emitted every `SYNC_INTERVAL` mappings. */
const SYNC_INTERVAL: usize = 64;

const HEADER_SIZE: usize = 32;

/** Trailing zero byte in the blob layout. The reader is bounds-checked and doesn't need it. */
const STREAM_TAIL_PAD: usize = 1;

/** A view of a blob. */
export class InternalSourceMap implements Value {
  constructor(
    readonly mappingCount: u64,
    readonly objectBraceCount: u32,
    readonly syncEntries: Lasting<SyncEntry[]>,
    readonly stream: Bytes,
  ) {}

  /** `null` if the header disagrees with the length. `WindowReader` bounds-checks the rest. */
  static new(blob: Bytes): InternalSourceMap | null {
    if (blob.length < 32) return null;
    const header = loadedAll(blob.subarray(0, 32), 32, (from, at) => loadHeader(from, at))[0];
    const syncEnd = HEADER_SIZE + header.syncCount * 24;
    const streamOffset = header.streamOffset;
    if (header.totalLen !== u64(blob.length) || streamOffset < syncEnd || blob.length < streamOffset + STREAM_TAIL_PAD) return null;
    const syncEntries = loadedAll(cut(blob, HEADER_SIZE, syncEnd), 24, (from, at) => loadSyncEntry(from, at));
    return new InternalSourceMap(header.mappingCount, header.objectBraceCount, syncEntries, cut(blob, streamOffset));
  }

  objectBraces(): Lasting<ObjectBrace[]> {
    const len = this.objectBraceCount * 16;
    const y = len + STREAM_TAIL_PAD;
    if (this.stream.length >= y) {
      const start = this.stream.length - y;
      return loadedAll<ObjectBrace>(cut(this.stream, start, start + len), 16, (from, at) => loadObjectBrace(from, at));
    }
    return [];
  }

  /**
   * Matches the semantics of `Mapping.List.find`: returns the last mapping with
   * generated position `<= (line, column)` whose generated line equals `line`.
   */
  find(line: Ordinal, column: Ordinal): Mapping | null {
    const after = partitionPoint(this.syncEntries, 0, this.syncEntries.length, entry => entry.lessOrEqual(line, column));
    if (after <= 0) return null;
    const entry = this.syncEntries[after - 1];
    let state: Pinned<State> = entry.toState();
    const reader = pinned(WindowReader.new(this.stream));
    if (reader.parse(entry.byteOffset) === null) return null;
    let best: Pinned<State> = state.copy();
    while (!reader.done()) {
      const nxt = pinned(state.copy());
      reader.next(nxt);
      if (!nxt.lessOrEqual(line, column)) break;
      best = nxt.copy();
      state = nxt.copy();
    }
    // A `count` of 0 means the window is corrupt. Either its header says 0 or a lane overran.
    if (reader.count === 0 || best.generatedLine !== line) return null;
    return best.toMapping();
  }

  /** Every mapping, in generated order. */
  forEach(each: (a: Mapping) => void): void {
    "use inline";
    this.forEachState(state => {
      each(state.toMapping());
    });
  }

  forEachState(each: (a: Pinned<State>) => void): void {
    for (const entry of this.syncEntries) {
      const state = pinned(entry.toState());
      const reader = pinned(WindowReader.new(this.stream));
      if (reader.parse(entry.byteOffset) === null) return;
      each(state);
      while (!reader.done()) {
        reader.next(state);
        if (reader.count === 0) return;
        each(state);
      }
    }
  }

  forEachObjectBrace(each: (a: ObjectBrace) => void): void {
    "use inline";
    for (const brace of this.objectBraces()) each(brace);
  }

  /**
   * Re-encode the full mapping stream as a standard VLQ "mappings" string. Only
   * the inspector's inline-sourcemap path needs this.
   */
  appendVlqTo(out: Pinned<MutableString>): void {
    // A 4-field VLQ segment averages ~5 bytes plus a separator. Cap by the
    // structural bound so a crafted header can't force an unbounded reserve.
    const count = Math.min(usizeOf(this.mappingCount), saturatingMulUsize(this.syncEntries.length, SYNC_INTERVAL));
    out.growIfNeeded(saturatingMulUsize(count, 6));
    const prev = pinned(SourceMapState.default());
    let generatedLine: i32 = 0;
    this.forEachState(state => {
      const ref = new Ref<i32>(generatedLine);
      emitVlq(state, prev, ref, out);
      generatedLine = ref.value;
    });
  }
}

class Header implements Value {
  constructor(
    readonly totalLen: u64,
    readonly mappingCount: u64,
    readonly unused: u32,
    readonly objectBraceCount: u32,
    readonly syncCount: u32,
    readonly streamOffset: u32,
  ) {}

  store(to: Bytes, at: usize): void {
    store64(to, at, load64(to, at) | this.totalLen);
    store64(to, at + 8, load64(to, at + 8) | this.mappingCount);
    store32(to, at + 16, (load32(to, at + 16) | this.unused) >>> 0);
    store32(to, at + 20, (load32(to, at + 20) | this.objectBraceCount) >>> 0);
    store32(to, at + 24, (load32(to, at + 24) | this.syncCount) >>> 0);
    store32(to, at + 28, (load32(to, at + 28) | this.streamOffset) >>> 0);
  }
}

class SyncEntry implements Value {
  constructor(
    readonly generatedLine: i32,
    readonly generatedColumn: i32,
    readonly byteOffset: u32,
    readonly originalLine: i32,
    readonly originalColumn: i32,
    readonly sourceIndex: i32,
  ) {}

  store(to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | (this.generatedLine >>> 0)) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | (this.generatedColumn >>> 0)) >>> 0);
    store32(to, at + 8, (load32(to, at + 8) | this.byteOffset) >>> 0);
    store32(to, at + 12, (load32(to, at + 12) | (this.originalLine >>> 0)) >>> 0);
    store32(to, at + 16, (load32(to, at + 16) | (this.originalColumn >>> 0)) >>> 0);
    store32(to, at + 20, (load32(to, at + 20) | (this.sourceIndex >>> 0)) >>> 0);
  }

  lessOrEqual(line: i32, col: i32): boolean {
    "use inline";
    return this.generatedLine < line || (this.generatedLine === line && this.generatedColumn <= col);
  }

  toState(): State {
    "use inline";
    return new State(this.generatedLine, this.generatedColumn, this.sourceIndex, this.originalLine, this.originalColumn);
  }
}

/** A mapping that `Builder.markObjectBrace` marked. */
export class ObjectBrace implements Value {
  constructor(
    readonly generated: LineColumnOffset,
    readonly original: LineColumnOffset,
  ) {}

  store(to: Bytes, at: usize): void {
    this.generated.store(to, at);
    this.original.store(to, at + 8);
  }
}

class State implements Value {
  constructor(
    public generatedLine: i32,
    public generatedColumn: i32,
    public sourceIndex: i32,
    public originalLine: i32,
    public originalColumn: i32,
  ) {}

  copy(): State {
    return new State(this.generatedLine, this.generatedColumn, this.sourceIndex, this.originalLine, this.originalColumn);
  }

  lessOrEqual(this: Pinned<State>, line: i32, col: i32): boolean {
    "use inline";
    return this.generatedLine < line || (this.generatedLine === line && this.generatedColumn <= col);
  }

  toMapping(this: Pinned<State>): Mapping {
    // Don't use `from_zero_based` here, because a corrupt blob can decode to a negative coordinate.
    return new Mapping(
      new LineColumnOffset(this.generatedLine, this.generatedColumn),
      new LineColumnOffset(this.originalLine, this.originalColumn),
      this.sourceIndex,
      /* nameIndex */ -1,
    );
  }
}

function zigzagEncode(value: i32): u32 {
  "use inline";
  return ((value << 1) ^ (value >> 31)) >>> 0;
}

function zigzagDecode(value: u32): i32 {
  "use inline";
  return (value >>> 1) ^ (0 - (value & 1));
}

/** Max bytes for a zig-zag-encoded i32 in 7-bit varint form: ceil(32 / 7) = 5. */
const MAX_VARINT_LEN: usize = 5;

function writeVarint(lane: Pinned<BorrowedBuf<u8, Bytes>>, signed: i32): void {
  "use inline";
  let v: u32 = zigzagEncode(signed);
  while (v >= 128) {
    lane.appendU8(oneByte((v & 255) | 128));
    v >>>= 7;
  }
  lane.appendU8(oneByte(v & 255));
}

/** Returns `null` if the varint runs past the end of `bytes`. */
function readVarint(bytes: Bytes, pos: Ref<usize>): i32 | null {
  let i: usize = pos.value;
  if (i >= bytes.length) return null;
  const first = bytes[i];
  i++;
  if (first < 128) {
    pos.value = i;
    return zigzagDecode(first);
  }
  let result: u32 = first & 127;
  let shift: u32 = 7;
  while (shift <= 28) {
    if (i >= bytes.length) return null;
    const byte = bytes[i];
    i++;
    result = (result | ((byte & 127) << shift)) >>> 0;
    if ((byte & 128) === 0) break;
    shift = (shift + 7) >>> 0;
  }
  pos.value = i;
  return zigzagDecode(result);
}

/** Reads a 64-bit mask. Bit `i` of the result is bit `i & 7` of byte `pos + (i >> 3)`. */
function readU64Le(bytes: Bytes, pos: usize): u64 | null {
  "use inline";
  if (pos > bytes.length) return null;
  if (bytes.length - pos < 8) return null;
  return load64(bytes, pos);
}

/** `idx` is a delta index, so it's less than `SYNC_INTERVAL - 1` and the shift can't overflow. */
function testBit(mask: u64, idx: u8): boolean {
  "use inline";
  return ((mask >> u64(idx)) & 1n) !== 0n;
}

const FLAG_HAS_GEN_LINE_EXCEPTIONS: u8 = 1 << 2;
const FLAG_HAS_SRC_IDX: u8 = 1 << 3;

/**
 * Fixed window header layout. The three equality masks are always present
 * and padded to 8 bytes so `parse()` is straight-line; only the rare
 * gen-line-exception / src-idx sections are conditional.
 */
class WindowHeader implements Value {
  constructor(
    readonly count: u8,
    readonly flags: u8,
    readonly genColLen: u16,
    readonly origLineLen: u16,
    readonly origColLen: u16,
    readonly genLineMask: u64,
    readonly origLineEqMask: u64,
    readonly origColEqMask: u64,
  ) {}

  withGenLineMask(value: u64): WindowHeader {
    "use inline";
    return new WindowHeader(
      this.count,
      this.flags,
      this.genColLen,
      this.origLineLen,
      this.origColLen,
      /* genLineMask */ value,
      this.origLineEqMask,
      this.origColEqMask,
    );
  }

  withOrigLineEqMask(value: u64): WindowHeader {
    "use inline";
    return new WindowHeader(
      this.count,
      this.flags,
      this.genColLen,
      this.origLineLen,
      this.origColLen,
      this.genLineMask,
      /* origLineEqMask */ value,
      this.origColEqMask,
    );
  }

  withOrigColEqMask(value: u64): WindowHeader {
    "use inline";
    return new WindowHeader(
      this.count,
      this.flags,
      this.genColLen,
      this.origLineLen,
      this.origColLen,
      this.genLineMask,
      this.origLineEqMask,
      /* origColEqMask */ value,
    );
  }

  withCount(value: u8): WindowHeader {
    "use inline";
    return new WindowHeader(
      /* count */ value,
      this.flags,
      this.genColLen,
      this.origLineLen,
      this.origColLen,
      this.genLineMask,
      this.origLineEqMask,
      this.origColEqMask,
    );
  }

  withGenColLen(value: u16): WindowHeader {
    "use inline";
    return new WindowHeader(
      this.count,
      this.flags,
      /* genColLen */ value,
      this.origLineLen,
      this.origColLen,
      this.genLineMask,
      this.origLineEqMask,
      this.origColEqMask,
    );
  }

  withOrigLineLen(value: u16): WindowHeader {
    "use inline";
    return new WindowHeader(
      this.count,
      this.flags,
      this.genColLen,
      /* origLineLen */ value,
      this.origColLen,
      this.genLineMask,
      this.origLineEqMask,
      this.origColEqMask,
    );
  }

  withOrigColLen(value: u16): WindowHeader {
    "use inline";
    return new WindowHeader(
      this.count,
      this.flags,
      this.genColLen,
      this.origLineLen,
      /* origColLen */ value,
      this.genLineMask,
      this.origLineEqMask,
      this.origColEqMask,
    );
  }

  withFlags(value: u8): WindowHeader {
    "use inline";
    return new WindowHeader(
      this.count,
      /* flags */ value,
      this.genColLen,
      this.origLineLen,
      this.origColLen,
      this.genLineMask,
      this.origLineEqMask,
      this.origColEqMask,
    );
  }

  store(to: Bytes, at: usize): void {
    to[at] |= this.count;
    to[at + 1] |= this.flags;
    store16(to, at + 2, load16(to, at + 2) | this.genColLen);
    store16(to, at + 4, load16(to, at + 4) | this.origLineLen);
    store16(to, at + 6, load16(to, at + 6) | this.origColLen);
    store64(to, at + 8, load64(to, at + 8) | this.genLineMask);
    store64(to, at + 16, load64(to, at + 16) | this.origLineEqMask);
    store64(to, at + 24, load64(to, at + 24) | this.origColEqMask);
  }

  static default(): WindowHeader {
    return new WindowHeader(
      /* count */ 0,
      /* flags */ 0,
      /* genColLen */ 0,
      /* origLineLen */ 0,
      /* origColLen */ 0,
      /* genLineMask */ 0n,
      /* origLineEqMask */ 0n,
      /* origColEqMask */ 0n,
    );
  }
}

const WINDOW_HEADER_SIZE: usize = 32;

/**
 * Parses a window header and steps through its deltas in order. Exception
 * streams are consumed in order, so a reader is forward-only.
 */
class WindowReader implements Value {
  constructor(
    public bytes: Bytes,
    public genColPos: usize,
    public origLineExcPos: usize,
    public origColExcPos: usize,
    public genLineExcPos: usize,
    public srcIdxExcPos: usize,
    public genLineMask: u64,
    public origLineEqMask: u64,
    public origColEqMask: u64,
    public srcIdxEqMask: u64,
    public count: u8,
    public flags: u8,
    public genLineExcNextIdx: u8,
    public deltaIdx: u8,
  ) {}

  /** A reader of `bytes` with an empty window. */
  static new(bytes: Bytes): WindowReader {
    "use inline";
    return new WindowReader(
      bytes,
      /* genColPos */ 0,
      /* origLineExcPos */ 0,
      /* origColExcPos */ 0,
      /* genLineExcPos */ 0,
      /* srcIdxExcPos */ 0,
      /* genLineMask */ 0n,
      /* origLineEqMask */ 0n,
      /* origColEqMask */ 0n,
      /* srcIdxEqMask */ 0n,
      /* count */ 0,
      /* flags */ 0,
      /* genLineExcNextIdx */ 0,
      /* deltaIdx */ 0,
    );
  }

  /** Returns `null` if the window at `start` extends past the end of `bytes`. The reader is then `done()`. */
  parse(this: Pinned<WindowReader>, start: usize): true | null {
    const bytes = this.bytes;
    // Keep the reader empty until the whole window is validated.
    this.count = 0;
    this.deltaIdx = 0;
    if (start > bytes.length) return null;
    const bytes2 = cut(bytes, start);
    if (bytes2.length < 32) return null;
    const header = loadedAll(bytes2.subarray(0, 32), 32, (from, at) => loadWindowHeader(from, at))[0];
    this.genColPos = start + WINDOW_HEADER_SIZE;
    this.origLineExcPos = this.genColPos + header.genColLen;
    this.origColExcPos = this.origLineExcPos + header.origLineLen;
    this.genLineMask = header.genLineMask;
    this.origLineEqMask = header.origLineEqMask;
    this.origColEqMask = header.origColEqMask;
    this.flags = header.flags;
    this.genLineExcNextIdx = 255;
    if (header.flags !== 0) {
      const pos = this.origColExcPos + header.origColLen;
      if (this.parseFlaggedSections(bytes, pos) === null) return null;
    }
    // Clamp so every delta index is below 64, the masks' width.
    this.count = Math.min(header.count, SYNC_INTERVAL);
    return true;
  }

  parseFlaggedSections(this: Pinned<WindowReader>, bytes: Bytes, pos: usize): true | null {
    "use cold";
    if ((this.flags & FLAG_HAS_GEN_LINE_EXCEPTIONS) !== 0) {
      this.genLineExcPos = pos;
      if (pos >= bytes.length) return null;
      this.genLineExcNextIdx = bytes[pos];
      // A window has at most one pair per delta.
      let pairs: usize = 0;
      for (;;) {
        if (pos >= bytes.length) return null;
        if (bytes[pos] === 255) break;
        if (pairs === SYNC_INTERVAL - 1) return null;
        pairs++;
        pos++;
        const ref = new Ref<usize>(pos);
        const result = readVarint(bytes, ref);
        pos = ref.value;
        if (result === null) return null;
      }
      pos++;
    }
    if ((this.flags & FLAG_HAS_SRC_IDX) !== 0) {
      const srcIdxEqMask = readU64Le(bytes, pos);
      if (srcIdxEqMask === null) return null;
      this.srcIdxEqMask = srcIdxEqMask;
      this.srcIdxExcPos = pos + 8;
    }
    return true;
  }

  done(this: Pinned<WindowReader>): boolean {
    "use inline";
    return ((this.deltaIdx + 1) & 255) >= this.count;
  }

  /**
   * Applies the next delta to `state`. If a lane runs past the end of the stream, `state` is
   * unchanged and `count` becomes 0.
   */
  next(this: Pinned<WindowReader>, state: Pinned<State>): void {
    "use inline";
    if (this.applyNext(state) === null) this.count = 0;
  }

  applyNext(this: Pinned<WindowReader>, state: Pinned<State>): true | null {
    const deltaIdx = this.deltaIdx;
    this.deltaIdx = (deltaIdx + 1) & 255;
    const bytes = this.bytes;
    let dGenLine: i32 = bitOf(testBit(this.genLineMask, deltaIdx));
    const ref = new Ref<usize>(this.genColPos);
    const dGenCol = readVarint(bytes, ref);
    this.genColPos = ref.value;
    if (dGenCol === null) return null;
    let x: i32;
    if (testBit(this.origLineEqMask, deltaIdx)) {
      x = dGenLine;
    } else {
      const ref = new Ref<usize>(this.origLineExcPos);
      const varint = readVarint(bytes, ref);
      this.origLineExcPos = ref.value;
      if (varint === null) return null;
      x = varint;
    }
    let dOrigLine: i32 = x;
    let dOrigCol: i32;
    if (testBit(this.origColEqMask, deltaIdx)) {
      dOrigCol = dGenCol;
    } else {
      const ref = new Ref<usize>(this.origColExcPos);
      const varint = readVarint(bytes, ref);
      this.origColExcPos = ref.value;
      if (varint === null) return null;
      dOrigCol = varint;
    }
    if (this.flags !== 0) {
      const ref = new Ref<i32>(dGenLine);
      const ref2 = new Ref<i32>(dOrigLine);
      const nextRare = this.nextRare(deltaIdx, ref, ref2, state);
      dGenLine = ref.value;
      dOrigLine = ref2.value;
      if (nextRare === null) return null;
    }
    // Use wrapping adds so a corrupt delta can't trip the overflow check.
    if (dGenLine !== 0) {
      state.generatedLine = (state.generatedLine + dGenLine) | 0;
      state.generatedColumn = dGenCol;
    } else {
      state.generatedColumn = (state.generatedColumn + dGenCol) | 0;
    }
    state.originalLine = (state.originalLine + dOrigLine) | 0;
    state.originalColumn = (state.originalColumn + dOrigCol) | 0;
    return true;
  }

  nextRare(this: Pinned<WindowReader>, deltaIdx: u8, dGenLine: Ref<i32>, dOrigLine: Ref<i32>, state: Pinned<State>): true | null {
    "use cold";
    const bytes = this.bytes;
    if (this.genLineExcNextIdx === deltaIdx) {
      let at: usize = this.genLineExcPos + 1;
      const ref = new Ref<usize>(at);
      const dSrcIdx = readVarint(bytes, ref);
      at = ref.value;
      if (dSrcIdx === null) return null;
      dGenLine.value = dSrcIdx;
      if (testBit(this.origLineEqMask, deltaIdx)) dOrigLine.value = dGenLine.value;
      this.genLineExcPos = at;
      if (at >= bytes.length) return null;
      this.genLineExcNextIdx = bytes[at];
    }
    if ((this.flags & FLAG_HAS_SRC_IDX) !== 0 && !testBit(this.srcIdxEqMask, deltaIdx)) {
      const ref = new Ref<usize>(this.srcIdxExcPos);
      const dSrcIdx = readVarint(bytes, ref);
      this.srcIdxExcPos = ref.value;
      if (dSrcIdx === null) return null;
      state.sourceIndex = (state.sourceIndex + dSrcIdx) | 0;
    }
    return true;
  }
}

function emitVlq(state: Pinned<State>, prev: Pinned<SourceMapState>, generatedLine: Ref<i32>, out: Pinned<MutableString>): void {
  if (generatedLine.value < state.generatedLine) {
    const gap = usizeOfInt((state.generatedLine - generatedLine.value) | 0);
    out.list.resize(out.list.length + gap, ch(";"));
    prev.generatedColumn = 0;
    generatedLine.value = state.generatedLine;
  }
  const current = pinned(
    new SourceMapState(state.generatedLine, state.generatedColumn, state.sourceIndex, state.originalLine, state.originalColumn),
  );
  const lastByte = out.list.length > 0 ? out.list.room[out.list.length - 1] : 0;
  appendMappingToBuffer(out, lastByte, prev.copy(), current);
  prev.become(current);
}

export class Builder implements Value {
  constructor(
    /**
     * Absolute generated line of the last mapping appended; carried across
     * `appendMapping` calls so a run of `appendLineSeparator`s can be folded
     * into the next mapping's delta.
     */
    public generatedLine: i32,
    public pendingGeneratedLineDelta: i32,
    public count: u32,
    readonly syncEntries: Inline<Pinned<Vec<SyncEntry>>>,
    readonly winStream: Inline<Pinned<Buf>>,
    readonly pendingGeneratedLine: Inline<Lasting<i32[]>, 64>,
    readonly pendingGeneratedColumn: Inline<Lasting<i32[]>, 64>,
    readonly pendingSourceIndex: Inline<Lasting<i32[]>, 64>,
    readonly pendingOriginalLine: Inline<Lasting<i32[]>, 64>,
    readonly pendingOriginalColumn: Inline<Lasting<i32[]>, 64>,
    readonly objectBraces: Inline<Pinned<Vec<ObjectBrace>>>,
  ) {}

  static default(): Builder {
    "use inline";
    return new Builder(
      /* generatedLine */ 0,
      /* pendingGeneratedLineDelta */ 0,
      /* count */ 0,
      /* syncEntries */ new Vec<SyncEntry>(),
      /* winStream */ new Buf(),
      /* pendingGeneratedLine */ new Array<i32>(64).fill(0),
      /* pendingGeneratedColumn */ new Array<i32>(64).fill(0),
      /* pendingSourceIndex */ new Array<i32>(64).fill(0),
      /* pendingOriginalLine */ new Array<i32>(64).fill(0),
      /* pendingOriginalColumn */ new Array<i32>(64).fill(0),
      new Vec<ObjectBrace>(),
    );
  }

  static init(): Builder {
    return Builder.default();
  }

  appendLineSeparator(this: Pinned<Builder>): void {
    this.pendingGeneratedLineDelta = (this.pendingGeneratedLineDelta + 1) | 0;
  }

  appendMapping(this: Pinned<Builder>, current: Pinned<SourceMapState>): void {
    "use inline";
    const generatedLine = (this.generatedLine + this.pendingGeneratedLineDelta) | 0;
    this.generatedLine = generatedLine;
    this.pendingGeneratedLineDelta = 0;
    const i = this.count % SYNC_INTERVAL;
    this.count = (this.count + 1) >>> 0;
    this.pendingGeneratedLine[i] = generatedLine;
    this.pendingGeneratedColumn[i] = current.generatedColumn;
    this.pendingSourceIndex[i] = current.sourceIndex;
    this.pendingOriginalLine[i] = current.originalLine;
    this.pendingOriginalColumn[i] = current.originalColumn;
    if (i + 1 === SYNC_INTERVAL) this.flushWindow(SYNC_INTERVAL);
  }

  /**
   * Marks `last`, the last mapping. The printer does at a brace of an object literal, which is
   * code. A block's is not, and coverage sees the same character.
   */
  markObjectBrace(this: Pinned<Builder>, last: Pinned<SourceMapState>): void {
    this.objectBraces.push(
      new ObjectBrace(
        new LineColumnOffset(this.generatedLine, last.generatedColumn),
        new LineColumnOffset(last.originalLine, last.originalColumn),
      ),
    );
  }

  /** Encodes the first `n` pending mappings. */
  flushWindow(this: Pinned<Builder>, n: usize): void {
    if (n === 0) return;
    const genLine = subarray(this.pendingGeneratedLine, 0, n);
    const genCol = subarray(this.pendingGeneratedColumn, 0, n);
    const srcIdx = subarray(this.pendingSourceIndex, 0, n);
    const origLine = subarray(this.pendingOriginalLine, 0, n);
    const origCol = subarray(this.pendingOriginalColumn, 0, n);
    // win_stream is bounded by total mapping count × ~5B/mapping;
    // u32 overflow would mean a >4 GiB sourcemap stream, unreachable in practice.
    const start = this.winStream.length;
    this.syncEntries.push(
      new SyncEntry(
        /* generatedLine */ genLine[0],
        /* generatedColumn */ genCol[0],
        /* byteOffset */ start >>> 0,
        /* originalLine */ origLine[0],
        /* originalColumn */ origCol[0],
        /* sourceIndex */ srcIdx[0],
      ),
    );
    const nDeltas = n - 1;
    // At most five varints and an index per delta, the 0xFF terminator and the src_idx mask.
    const cap = WINDOW_HEADER_SIZE + nDeltas * (5 * MAX_VARINT_LEN + 1) + 1 + 8;
    // Scratch buffers for the lanes after gen_col, whose offsets are only known after the loop.
    this.winStream.reserve(cap);
    const lane = zeros(384);
    const origLineExc = pinned(new BorrowedBuf<u8, Bytes>(lane, 0));
    const lane2 = zeros(384);
    const origColExc = pinned(new BorrowedBuf<u8, Bytes>(lane2, 0));
    const lane3 = zeros(384);
    const genLineExc = pinned(new BorrowedBuf<u8, Bytes>(lane3, 0));
    const lane4 = zeros(384);
    const srcIdxExc = pinned(new BorrowedBuf<u8, Bytes>(lane4, 0));
    let header = WindowHeader.default();
    let srcIdxEqMask: u64 = 0n;
    appendWith_U8UnitFn(this.winStream, cap, out => {
      out.appendU8(zeros(32));
      for (let k = 0; k < nDeltas; k++) {
        const dGenLine = (genLine[k + 1] - genLine[k]) | 0;
        const dGenCol = dGenLine !== 0 ? genCol[k + 1] : (genCol[k + 1] - genCol[k]) | 0;
        const dOrigLine = (origLine[k + 1] - origLine[k]) | 0;
        const dOrigCol = (origCol[k + 1] - origCol[k]) | 0;
        const dSrcIdx = (srcIdx[k + 1] - srcIdx[k]) | 0;
        const bit = wrapU64(1n << u64(k));
        if (dGenLine >= 1) header = header.withGenLineMask(header.genLineMask | bit);
        writeVarint(out, dGenCol);
        if (dOrigLine === dGenLine) header = header.withOrigLineEqMask(header.origLineEqMask | bit);
        else writeVarint(origLineExc, dOrigLine);
        if (dOrigCol === dGenCol) header = header.withOrigColEqMask(header.origColEqMask | bit);
        else writeVarint(origColExc, dOrigCol);
        // `genLineMask` only encodes a delta of 0 or 1.
        if (dGenLine > 1 || dGenLine < 0) {
          genLineExc.appendU8(oneByte(k & 255));
          writeVarint(genLineExc, dGenLine);
        }
        if (dSrcIdx === 0) srcIdxEqMask |= bit;
        else writeVarint(srcIdxExc, dSrcIdx);
      }
      header = header.withCount(n & 255);
      // Each length is at most 63 * MAX_VARINT_LEN, so it fits in a u16.
      header = header.withGenColLen((out.filled - WINDOW_HEADER_SIZE) & 0xffff);
      header = header.withOrigLineLen(origLineExc.filled & 0xffff);
      header = header.withOrigColLen(origColExc.filled & 0xffff);
      out.appendU8(cut(origLineExc.buf, 0, origLineExc.filled));
      out.appendU8(cut(origColExc.buf, 0, origColExc.filled));
      if (genLineExc.filled !== 0) {
        header = header.withFlags(header.flags | FLAG_HAS_GEN_LINE_EXCEPTIONS);
        out.appendU8(cut(genLineExc.buf, 0, genLineExc.filled));
        out.appendU8(FLUSH_WINDOW_TABLE);
      }
      if (srcIdxExc.filled !== 0) {
        header = header.withFlags(header.flags | FLAG_HAS_SRC_IDX);
        out.appendU8(bytesOf64(srcIdxEqMask));
        out.appendU8(cut(srcIdxExc.buf, 0, srcIdxExc.filled));
        return;
      }
    });
    const x = header;
    this.winStream.room.set(
      storedAll([x], 32, (windowHeader, to, at) => {
        windowHeader.store(to, at);
      }),
      start,
    );
  }

  /** Serialize into the single-allocation blob layout. Call once. */
  finalize(this: Pinned<Builder>): MutableString {
    this.flushWindow(this.count % SYNC_INTERVAL);
    const syncEntries = storedAll(this.syncEntries.all(), 24, (syncEntry, to, at) => {
      syncEntry.store(to, at);
    });
    const objectBraces = storedAll(this.objectBraces.all(), 16, (objectBrace, to, at) => {
      objectBrace.store(to, at);
    });
    const streamOffset = HEADER_SIZE + syncEntries.length;
    const total = streamOffset + this.winStream.length + objectBraces.length + STREAM_TAIL_PAD;
    const out = MutableString.initEmpty();
    out.list.reserveExactly(total);
    const header = new Header(
      u64(total),
      u64(this.count),
      /* unused */ 0,
      /* objectBraceCount */ this.objectBraces.length,
      /* syncCount */ this.syncEntries.length,
      streamOffset,
    );
    out.list.add(
      storedAll([header], 32, (header2, to, at) => {
        header2.store(to, at);
      }),
    );
    out.list.add(syncEntries);
    out.list.add(this.winStream.bytes());
    out.list.add(objectBraces);
    out.list.add(zeros(1));
    return out.moved();
  }
}

/**
 * Decode a standard VLQ "mappings" string and re-encode it as an
 * InternalSourceMap blob. Used by `bun build --compile` to convert the
 * bundler's JSON sourcemap once at build time so the standalone executable
 * can remap stack traces without ever materializing a `Mapping.List`.
 *
 * 1-field segments are skipped (no original location). The 5th field
 * (`nameIndex`) is decoded but discarded; nothing in the stack-trace remap
 * path reads it.
 */
export function fromVlq(vlq: Bytes): Bytes | ThrownFromVlqError {
  const builder = pinned(Builder.init());
  let generatedColumn: i32 = 0;
  let sourceIndex: i32 = 0;
  let originalLine: i32 = 0;
  let originalColumn: i32 = 0;
  let remain = vlq;
  while (remain.length !== 0) {
    if (remain[0] === ch(";")) {
      generatedColumn = 0;
      while (remain.length !== 0 && remain[0] === ch(";")) {
        builder.appendLineSeparator();
        remain = cut(remain, 1);
      }
      if (remain.length === 0) break;
    }
    const gc = vlqDecode(remain, 0);
    if (gc.start === 0) return new ThrownFromVlqError(true);
    const result = accumulate(generatedColumn, gc.value);
    if (result instanceof ThrownFromVlqError) return result;
    generatedColumn = result;
    remain = cut(remain, gc.start);
    if (remain.length === 0 || remain[0] === ch(",") || remain[0] === ch(";")) {
      if (remain.length !== 0 && remain[0] === ch(",")) remain = cut(remain, 1);
      continue;
    }
    const si = vlqDecode(remain, 0);
    if (si.start === 0) return new ThrownFromVlqError(true);
    const sourceIndexAccumulate = accumulate(sourceIndex, si.value);
    if (sourceIndexAccumulate instanceof ThrownFromVlqError) return sourceIndexAccumulate;
    sourceIndex = sourceIndexAccumulate;
    remain = cut(remain, si.start);
    const ol = vlqDecode(remain, 0);
    if (ol.start === 0) return new ThrownFromVlqError(true);
    const originalLineAccumulate = accumulate(originalLine, ol.value);
    if (originalLineAccumulate instanceof ThrownFromVlqError) return originalLineAccumulate;
    originalLine = originalLineAccumulate;
    remain = cut(remain, ol.start);
    const oc = vlqDecode(remain, 0);
    if (oc.start === 0) return new ThrownFromVlqError(true);
    const originalColumnAccumulate = accumulate(originalColumn, oc.value);
    if (originalColumnAccumulate instanceof ThrownFromVlqError) return originalColumnAccumulate;
    originalColumn = originalColumnAccumulate;
    remain = cut(remain, oc.start);
    if (remain.length !== 0 && remain[0] !== ch(",") && remain[0] !== ch(";")) {
      const ni = vlqDecode(remain, 0);
      if (ni.start === 0) return new ThrownFromVlqError(true);
      remain = cut(remain, ni.start);
    }
    if (remain.length !== 0 && remain[0] === ch(",")) remain = cut(remain, 1);
    builder.appendMapping(new SourceMapState(/* generatedLine */ 0, generatedColumn, sourceIndex, originalLine, originalColumn));
  }
  return pinned(builder.finalize()).list.bytes();
}

/**
 * Accumulate a VLQ delta into an absolute value. Like `Mapping.parse`,
 * reject streams whose absolute value overflows `i32` or goes negative —
 * both make the mapping meaningless, and unchecked garbage here would
 * flow into every downstream size/index computation.
 */
function accumulate(absolute: i32, delta: i32): i32 | ThrownFromVlqError {
  "use inline";
  const checkedAddI322 = checkedAddI32(absolute, delta);
  if (!(checkedAddI322 !== null && checkedAddI322 >= 0)) return new ThrownFromVlqError(true);
  return checkedAddI322;
}

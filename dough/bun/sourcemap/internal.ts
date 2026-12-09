import { ch, int, load32, load64, store32, store64, u64 } from "dough";
import { Vec8 } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Ref, countWhileSorted, saturatingMul } from "../rust/core.ts";
import { LineColumnOffset, SourceMapState, appendMappingToBuffer } from "./state.ts";
import { Mapping } from "./mapping.ts";

/** A sync entry is emitted every `SYNC_INTERVAL` mappings. */
export const SYNC_INTERVAL = 64;

export const HEADER_SIZE = 32;

/** Trailing zero byte in the blob layout. The reader is bounds-checked and doesn't need it. */
export const STREAM_TAIL_PAD = 1;

/** A view of a blob. */
export class InternalSourceMap implements Value {
  constructor(
    readonly mappingCount: u64,
    readonly objectBraceCount: u32,
    readonly syncEntries: Bytes,
    readonly stream: Bytes,
  ) {}

  /** `None` if the header disagrees with the length. `WindowReader` bounds-checks the rest. */
  static create(blob: Bytes): InternalSourceMap | null {
    const header = readHeader(blob);
    if (header === null) return null;
    const syncEnd = HEADER_SIZE + header.syncCount * 24;
    const streamOffset = header.streamOffset;
    if (header.totalLen !== u64(blob.length) || streamOffset < syncEnd || blob.length < streamOffset + STREAM_TAIL_PAD) return null;
    return new InternalSourceMap(
      header.mappingCount,
      header.objectBraceCount,
      blob.subarray(HEADER_SIZE, syncEnd),
      blob.subarray(streamOffset),
    );
  }

  get syncCount(): usize {
    return Math.trunc(this.syncEntries.length / 24);
  }

  syncEntry(i: usize): SyncEntry {
    const field = (n: usize): i32 => load32(this.syncEntries, i * 24 + n * 4) | 0;
    return new SyncEntry(field(0), field(1), field(2) >>> 0, field(3), field(4), field(5));
  }

  getMappingCount(): usize {
    return this.mappingCount > 0xffffffffn ? 0xffffffff : int(this.mappingCount);
  }

  /**
   * Matches the semantics of `Mapping.List.find`: returns the last mapping with
   * generated position `<= (line, column)` whose generated line equals `line`.
   */
  find(line: i32, column: i32): Mapping | null {
    const targetLine = line;
    const targetCol = column;
    const after = countWhileSorted(this.syncCount, i => this.syncEntry(i).lessOrEqual(targetLine, targetCol));
    if (after === 0) return null;
    const entry = this.syncEntry(after - 1);
    let state: State = entry.toState();
    const reader = WindowReader.create(this.stream);
    const found = reader.parse(entry.byteOffset);
    if (found === null) return null;
    let best: State = state.copy();
    while (!reader.done()) {
      const nxt = state.copy();
      reader.next(nxt);
      if (!nxt.lessOrEqual(targetLine, targetCol)) break;
      best = nxt.copy();
      state = nxt;
    }
    // A `count` of 0 means the window is corrupt. Either its header says 0 or a lane overran.
    if (reader.count === 0 || best.generatedLine !== targetLine) return null;
    return best.toMapping();
  }

  forEachState(each: (a: State) => void): void {
    for (let i = 0; i < this.syncCount; i++) {
      const entry = this.syncEntry(i);
      const state = entry.toState();
      const reader = WindowReader.create(this.stream);
      if (reader.parse(entry.byteOffset) === null) return;
      each(state);
      while (!reader.done()) {
        reader.next(state);
        if (reader.count === 0) return;
        each(state);
      }
    }
  }

  /**
   * Re-encode the full mapping stream as a standard VLQ "mappings" string. Only
   * the inspector's inline-sourcemap path needs this.
   */
  appendVlqTo(out: Vec8): void {
    // A 4-field VLQ segment averages ~5 bytes plus a separator. Cap by the
    // structural bound so a crafted header can't force an unbounded reserve.
    const count = Math.min(this.getMappingCount(), saturatingMul(this.syncCount, SYNC_INTERVAL));
    out.reserve(saturatingMul(count, 6));
    const prev = SourceMapState.initial();
    const generatedLine = new Ref<i32>(0);
    this.forEachState((state: State): void => {
      emitVlq(state, prev, generatedLine, out);
    });
  }
}

export class Header implements Value {
  constructor(
    readonly totalLen: u64,
    readonly mappingCount: u64,
    readonly unused: u32,
    readonly objectBraceCount: u32,
    readonly syncCount: u32,
    readonly streamOffset: u32,
  ) {}
}

export class SyncEntry implements Value {
  constructor(
    readonly generatedLine: i32,
    readonly generatedColumn: i32,
    readonly byteOffset: u32,
    readonly originalLine: i32,
    readonly originalColumn: i32,
    readonly sourceIndex: i32,
  ) {}

  lessOrEqual(line: i32, col: i32): boolean {
    return this.generatedLine < line || (this.generatedLine === line && this.generatedColumn <= col);
  }

  toState(): State {
    return new State(this.generatedLine, this.generatedColumn, this.sourceIndex, this.originalLine, this.originalColumn);
  }
}

/** A mapping that `Builder::mark_object_brace` marked. */
export class ObjectBrace implements Value {
  constructor(
    readonly generated: LineColumnOffset,
    readonly original: LineColumnOffset,
  ) {}
}

class State implements Value {
  constructor(
    public generatedLine: i32,
    public generatedColumn: i32,
    public sourceIndex: i32,
    public originalLine: i32,
    public originalColumn: i32,
  ) {}

  lessOrEqual(line: i32, col: i32): boolean {
    return this.generatedLine < line || (this.generatedLine === line && this.generatedColumn <= col);
  }

  toMapping(): Mapping {
    return new Mapping(
      new LineColumnOffset(this.generatedLine, this.generatedColumn),
      new LineColumnOffset(this.originalLine, this.originalColumn),
      this.sourceIndex,
      -1,
    );
  }

  copy(): State {
    return new State(this.generatedLine, this.generatedColumn, this.sourceIndex, this.originalLine, this.originalColumn);
  }
}

function zigzagEncode(value: i32): u32 {
  return ((value << 1) ^ (value >> 31)) >>> 0;
}

function zigzagDecode(value: u32): i32 {
  return ((value >>> 1) | 0) ^ -((value & 1) | 0);
}

/** Max bytes for a zig-zag-encoded i32 in 7-bit varint form: ceil(32 / 7) = 5. */
export const MAX_VARINT_LEN = 5;

export function writeVarint(buf: Uint8Array, at: usize, signed: i32): usize {
  "use inline";
  const v = zigzagEncode(signed);
  if (v >= 0x80) return writeLongVarint(buf, at, v);
  buf[at] = v;
  return at + 1;
}

function writeLongVarint(buf: Uint8Array, at: usize, v: u32): usize {
  let i: usize = at;
  for (;;) {
    let byte: u8 = v & 0x7f & 0xff;
    v >>>= 7;
    if (v !== 0) byte |= 0x80;
    buf[i] = byte;
    i++;
    if (v === 0) return i;
  }
}

/** Returns `None` if the varint runs past the end of `bytes`. */
function readVarint(bytes: Uint8Array, pos: Ref<usize>): i32 | null {
  "use inline";
  let i: usize = pos.value;
  if (i >= bytes.length) return null;
  const first = bytes[i];
  i++;
  if (first < 0x80) {
    pos.value = i;
    return zigzagDecode(first);
  }
  let result: u32 = first & 0x7f;
  let shift: u32 = 7;
  for (;;) {
    if (shift > 28) break;
    if (i >= bytes.length) return null;
    const byte = bytes[i];
    i++;
    result = (result | (((byte & 0x7f) << shift) >>> 0)) >>> 0;
    if ((byte & 0x80) === 0) break;
    shift += 7;
  }
  pos.value = i;
  return zigzagDecode(result);
}

/** Reads a 64-bit mask. Bit `i` of the result is bit `i & 7` of byte `pos + (i >> 3)`. */
function readU64Le(bytes: Uint8Array, pos: usize): u64 | null {
  if (pos > bytes.length) return null;
  const part = bytes.subarray(pos);
  if (part.length < 8) return null;
  return load64(part.subarray(0, 8), 0);
}

/** `idx` is a delta index, so it's less than `SYNC_INTERVAL - 1` and the shift can't overflow. */
function testBit(mask: u64, idx: u8): boolean {
  return ((mask >> u64(idx)) & 1n) !== 0n;
}

export const FLAG_HAS_GEN_LINE_EXCEPTIONS = (1 << 2) & 0xff;

export const FLAG_HAS_SRC_IDX = (1 << 3) & 0xff;

export const COUNT_OFF = 0;

export const FLAGS_OFF = 1;

export const GEN_COL_LEN_OFF = 2;

export const ORIG_LINE_LEN_OFF = 4;

export const ORIG_COL_LEN_OFF = 6;

export const GEN_LINE_MASK_OFF = 8;

export const ORIG_LINE_EQ_MASK_OFF = 16;

export const ORIG_COL_EQ_MASK_OFF = 24;

export const GEN_COL_LANE_OFF = 32;

/**
 * Parses a window header and steps through its deltas in order. Exception
 * streams are consumed in order, so a reader is forward-only.
 */
class WindowReader implements Value {
  constructor(
    readonly bytes: Bytes,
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
  static create(bytes: Bytes): WindowReader {
    return new WindowReader(bytes, 0, 0, 0, 0, 0, 0n, 0n, 0n, 0n, 0, 0, 0, 0);
  }

  /** Returns `None` if the window at `start` extends past the end of `bytes`. The reader is then `done()`. */
  parse(start: usize): true | null {
    const bytes = this.bytes;
    // Keep the reader empty until the whole window is validated.
    this.count = 0;
    this.deltaIdx = 0;
    if (start > bytes.length) return null;
    const part = bytes.subarray(start);
    if (part.length < 32) return null;
    const header = part.subarray(0, 32);
    // One load covers count, flags and the three u16 LE section lengths.
    const fixed = readU64Le(header, 0);
    if (fixed === null) return null;
    const lenAt = (off: usize): usize => int((fixed >> u64(8 * off)) & 0xffffn);
    const flags = int((fixed >> u64(8 * FLAGS_OFF)) & 0xffn);
    this.genColPos = start + GEN_COL_LANE_OFF;
    this.origLineExcPos = this.genColPos + lenAt(GEN_COL_LEN_OFF);
    this.origColExcPos = this.origLineExcPos + lenAt(ORIG_LINE_LEN_OFF);
    const found2 = readU64Le(header, GEN_LINE_MASK_OFF);
    if (found2 === null) return null;
    this.genLineMask = found2;
    const found3 = readU64Le(header, ORIG_LINE_EQ_MASK_OFF);
    if (found3 === null) return null;
    this.origLineEqMask = found3;
    const found4 = readU64Le(header, ORIG_COL_EQ_MASK_OFF);
    if (found4 === null) return null;
    this.origColEqMask = found4;
    this.flags = flags;
    this.genLineExcNextIdx = 0xff;
    if (flags !== 0) {
      const pos = this.origColExcPos + lenAt(ORIG_COL_LEN_OFF);
      const found5 = this.parseFlaggedSections(bytes, pos);
      if (found5 === null) return null;
    }
    // Clamp so every delta index is below 64, the masks' width.
    this.count = Math.min(int((fixed >> u64(8 * COUNT_OFF)) & 0xffn), SYNC_INTERVAL);
    return true;
  }

  parseFlaggedSections(bytes: Uint8Array, pos: usize): true | null {
    const pos2 = new Ref<usize>(pos);
    if ((this.flags & FLAG_HAS_GEN_LINE_EXCEPTIONS) !== 0) {
      this.genLineExcPos = pos2.value;
      if (pos2.value >= bytes.length) return null;
      this.genLineExcNextIdx = bytes[pos2.value];
      // A window has at most one pair per delta.
      let pairs: usize = 0;
      for (;;) {
        if (pos2.value >= bytes.length) return null;
        if (bytes[pos2.value] === 0xff) break;
        if (pairs === SYNC_INTERVAL - 1) return null;
        pairs++;
        pos2.value++;
        const found = readVarint(bytes, pos2);
        if (found === null) return null;
      }
      pos2.value++;
    }
    if ((this.flags & FLAG_HAS_SRC_IDX) !== 0) {
      const found = readU64Le(bytes, pos2.value);
      if (found === null) return null;
      this.srcIdxEqMask = found;
      this.srcIdxExcPos = pos2.value + 8;
    }
    return true;
  }

  done(): boolean {
    return this.deltaIdx + 1 >= this.count;
  }

  /**
   * Applies the next delta to `state`. If a lane runs past the end of the stream, `state` is
   * unchanged and `count` becomes 0.
   */
  next(state: State): void {
    if (this.applyNext(state) === null) {
      this.count = 0;
      return;
    }
  }

  applyNext(state: State): true | null {
    const deltaIdx = this.deltaIdx;
    this.deltaIdx = deltaIdx + 1;
    const bytes = this.bytes;
    const dGenLine = new Ref<i32>(testBit(this.genLineMask, deltaIdx) ? 1 : 0);
    const genColPos = new Ref<usize>(this.genColPos);
    const dGenCol = readVarint(bytes, genColPos);
    this.genColPos = genColPos.value;
    if (dGenCol === null) return null;
    let it: i32;
    if (testBit(this.origLineEqMask, deltaIdx)) {
      it = dGenLine.value;
    } else {
      const origLineExcPos = new Ref<usize>(this.origLineExcPos);
      const varint2 = readVarint(bytes, origLineExcPos);
      this.origLineExcPos = origLineExcPos.value;
      if (varint2 === null) return null;
      it = varint2;
    }
    const dOrigLine = new Ref<i32>(it);
    let dOrigCol: i32;
    if (testBit(this.origColEqMask, deltaIdx)) {
      dOrigCol = dGenCol;
    } else {
      const origColExcPos = new Ref<usize>(this.origColExcPos);
      const varint2 = readVarint(bytes, origColExcPos);
      this.origColExcPos = origColExcPos.value;
      if (varint2 === null) return null;
      dOrigCol = varint2;
    }
    if (this.flags !== 0) {
      const found = this.nextRare(deltaIdx, dGenLine, dOrigLine, state);
      if (found === null) return null;
    }
    // Use wrapping adds so a corrupt delta can't trip the overflow check.
    if (dGenLine.value !== 0) {
      state.generatedLine = (state.generatedLine + dGenLine.value) | 0;
      state.generatedColumn = dGenCol;
    } else {
      state.generatedColumn = (state.generatedColumn + dGenCol) | 0;
    }
    state.originalLine = (state.originalLine + dOrigLine.value) | 0;
    state.originalColumn = (state.originalColumn + dOrigCol) | 0;
    return true;
  }

  nextRare(deltaIdx: u8, dGenLine: Ref<i32>, dOrigLine: Ref<i32>, state: State): true | null {
    const bytes = this.bytes;
    if (this.genLineExcNextIdx === deltaIdx) {
      const p = new Ref<usize>(this.genLineExcPos + 1);
      const found = readVarint(bytes, p);
      if (found === null) return null;
      dGenLine.value = found;
      if (testBit(this.origLineEqMask, deltaIdx)) dOrigLine.value = dGenLine.value;
      this.genLineExcPos = p.value;
      if (p.value >= bytes.length) return null;
      this.genLineExcNextIdx = bytes[p.value];
    }
    if ((this.flags & FLAG_HAS_SRC_IDX) !== 0 && !testBit(this.srcIdxEqMask, deltaIdx)) {
      const srcIdxExcPos = new Ref<usize>(this.srcIdxExcPos);
      const dSrcIdx = readVarint(bytes, srcIdxExcPos);
      this.srcIdxExcPos = srcIdxExcPos.value;
      if (dSrcIdx === null) return null;
      state.sourceIndex = (state.sourceIndex + dSrcIdx) | 0;
    }
    return true;
  }

  copy(): WindowReader {
    return new WindowReader(
      this.bytes,
      this.genColPos,
      this.origLineExcPos,
      this.origColExcPos,
      this.genLineExcPos,
      this.srcIdxExcPos,
      this.genLineMask,
      this.origLineEqMask,
      this.origColEqMask,
      this.srcIdxEqMask,
      this.count,
      this.flags,
      this.genLineExcNextIdx,
      this.deltaIdx,
    );
  }
}

function emitVlq(state: State, prev: SourceMapState, generatedLine: Ref<i32>, out: Vec8): void {
  if (generatedLine.value < state.generatedLine) {
    const gap = state.generatedLine - generatedLine.value;
    out.addTimes(ch(";"), gap);
    prev.generatedColumn = 0;
    generatedLine.value = state.generatedLine;
  }
  const current = new SourceMapState(
    state.generatedLine,
    state.generatedColumn,
    state.sourceIndex,
    state.originalLine,
    state.originalColumn,
  );
  appendMappingToBuffer(out, out.last(), prev, current);
  prev.become(current);
}

function readHeader(blob: Uint8Array): Header | null {
  if (blob.length < HEADER_SIZE) return null;
  return new Header(load64(blob, 0), load64(blob, 8), load32(blob, 16), load32(blob, 20), load32(blob, 24), load32(blob, 28));
}

export function packed(all: i32[]): Uint8Array {
  const bytes = new Uint8Array(all.length * 4);
  for (let i = 0; i < all.length; i++) store32(bytes, i * 4, all[i] >>> 0);
  return bytes;
}

export function bytesOfHeader(h: Header): Uint8Array {
  const bytes = packed([0, 0, 0, 0, h.unused | 0, h.objectBraceCount | 0, h.syncCount | 0, h.streamOffset | 0]);
  store64(bytes, 0, h.totalLen);
  store64(bytes, 8, h.mappingCount);
  return bytes;
}

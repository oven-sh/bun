import { ch, store16, store64, u64, wrapU64 } from "dough";
import { Vec8 } from "../rust/bytes.ts";
import { decode } from "./vlq.ts";
import { SourceMapState } from "./state.ts";
import {
  COUNT_OFF,
  FLAGS_OFF,
  FLAG_HAS_GEN_LINE_EXCEPTIONS,
  FLAG_HAS_SRC_IDX,
  GEN_COL_LANE_OFF,
  GEN_COL_LEN_OFF,
  GEN_LINE_MASK_OFF,
  HEADER_SIZE,
  Header,
  MAX_VARINT_LEN,
  ORIG_COL_EQ_MASK_OFF,
  ORIG_COL_LEN_OFF,
  ORIG_LINE_EQ_MASK_OFF,
  ORIG_LINE_LEN_OFF,
  ObjectBrace,
  STREAM_TAIL_PAD,
  SYNC_INTERVAL,
  SyncEntry,
  bytesOfHeader,
  packed,
  writeVarint,
} from "./internal.ts";

class Builder implements Value {
  constructor(
    /**
     * Absolute generated line of the last mapping appended; carried across
     * `append_mapping` calls so a run of `append_line_separator`s can be folded
     * into the next mapping's delta.
     */
    public generatedLine: i32,
    public pendingGeneratedLineDelta: i32,
    public count: u32,
    public pendingN: u8,
    readonly syncEntries: SyncEntry[],
    readonly winStream: Vec8,
    readonly pendingGeneratedLine: Inline<Int32Array, 64>,
    readonly pendingGeneratedColumn: Inline<Int32Array, 64>,
    readonly pendingSourceIndex: Inline<Int32Array, 64>,
    readonly pendingOriginalLine: Inline<Int32Array, 64>,
    readonly pendingOriginalColumn: Inline<Int32Array, 64>,
    readonly objectBraces: ObjectBrace[],
  ) {}

  static initial(): Builder {
    return new Builder(
      0,
      0,
      0,
      0,
      [],
      new Vec8(),
      new Int32Array(64),
      new Int32Array(64),
      new Int32Array(64),
      new Int32Array(64),
      new Int32Array(64),
      [],
    );
  }

  static init(): Builder {
    return Builder.initial();
  }

  appendLineSeparator(): void {
    this.pendingGeneratedLineDelta++;
  }

  appendMapping(current: SourceMapState): void {
    const generatedLine = this.generatedLine + this.pendingGeneratedLineDelta;
    this.generatedLine = generatedLine;
    this.pendingGeneratedLineDelta = 0;
    const i = this.pendingN;
    this.pendingGeneratedLine[i] = generatedLine;
    this.pendingGeneratedColumn[i] = current.generatedColumn;
    this.pendingSourceIndex[i] = current.sourceIndex;
    this.pendingOriginalLine[i] = current.originalLine;
    this.pendingOriginalColumn[i] = current.originalColumn;
    this.pendingN++;
    this.count++;
    if (this.pendingN === SYNC_INTERVAL) {
      this.flushWindow();
      return;
    }
  }

  flushWindow(): void {
    const n = this.pendingN;
    if (n === 0) return;
    // The pending window, column-wise: `[0..n]` of each lane is live (written
    // by `append_mapping` before `pending_n` advanced past them).
    const nn = n;
    const genLine = this.pendingGeneratedLine.subarray(0, nn);
    const genCol = this.pendingGeneratedColumn.subarray(0, nn);
    const srcIdx = this.pendingSourceIndex.subarray(0, nn);
    const origLine = this.pendingOriginalLine.subarray(0, nn);
    const origCol = this.pendingOriginalColumn.subarray(0, nn);
    const startOff = this.winStream.length >>> 0;
    this.syncEntries.push(new SyncEntry(genLine[0], genCol[0], startOff, origLine[0], origCol[0], srcIdx[0]));
    const nDeltas = n - 1;
    const genColBase = GEN_COL_LANE_OFF;
    const origLineBase = genColBase + nDeltas * MAX_VARINT_LEN;
    const origColBase = origLineBase + nDeltas * MAX_VARINT_LEN;
    const genLineBase = origColBase + nDeltas * MAX_VARINT_LEN;
    const srcIdxBase = genLineBase + nDeltas * (1 + MAX_VARINT_LEN) + 1;
    const cap = srcIdxBase + 8 + nDeltas * MAX_VARINT_LEN;
    const bufPtr = this.winStream.spare(cap);
    bufPtr[COUNT_OFF] = n;
    let flags: u8 = 0;
    let genLineMask: u64 = 0n;
    let origLineEqMask: u64 = 0n;
    let origColEqMask: u64 = 0n;
    let srcIdxEqMask: u64 = 0n;
    let wGenCol: usize = genColBase;
    let wOrigLine: usize = origLineBase;
    let wOrigCol: usize = origColBase;
    let wGenLine: usize = genLineBase;
    let wSrcIdx: usize = srcIdxBase + 8;
    // Each lane is a contiguous stream; `gen_line[k+1] - gen_line[k]` etc.
    // are strided loads the prefetcher handles. `k < n_deltas == nn - 1`, so
    // both `[k]` and `[k+1]` are in bounds of the `[..nn]` slices.
    for (let k = 0; k < nDeltas; k++) {
      const dGenLine = genLine[k + 1] - genLine[k];
      const dGenCol = dGenLine !== 0 ? genCol[k + 1] : genCol[k + 1] - genCol[k];
      const dOrigLine = origLine[k + 1] - origLine[k];
      const dOrigCol = origCol[k + 1] - origCol[k];
      const dSrcIdx = srcIdx[k + 1] - srcIdx[k];
      const bit = wrapU64(1n << u64(k & 63));
      if (dGenLine >= 1) genLineMask |= bit;
      wGenCol = writeVarint(bufPtr, wGenCol, dGenCol);
      // orig_line: a bit in the eq-mask when it equals d_gen_line, else one varint.
      if (dOrigLine === dGenLine) {
        origLineEqMask |= bit;
      } else {
        wOrigLine = writeVarint(bufPtr, wOrigLine, dOrigLine);
      }
      // orig_col: a bit in the eq-mask when it equals d_gen_col, else one varint.
      if (dOrigCol === dGenCol) {
        origColEqMask |= bit;
      } else {
        wOrigCol = writeVarint(bufPtr, wOrigCol, dOrigCol);
      }
      // gen_line exceptions: (idx:u8, varint) pair when d_gen_line does not
      // round-trip through the single mask bit (i.e. > 1 or < 0).
      if (dGenLine > 1 || dGenLine < 0) {
        flags |= FLAG_HAS_GEN_LINE_EXCEPTIONS;
        bufPtr[wGenLine] = k & 0xff;
        wGenLine++;
        wGenLine = writeVarint(bufPtr, wGenLine, dGenLine);
      }
      // src_idx: a bit in the leading mask when zero, else one varint after it.
      if (dSrcIdx === 0) {
        srcIdxEqMask |= bit;
      } else {
        flags |= FLAG_HAS_SRC_IDX;
        wSrcIdx = writeVarint(bufPtr, wSrcIdx, dSrcIdx);
      }
    }
    // 0xFF terminator closes the gen_line exception stream when present.
    if ((flags & FLAG_HAS_GEN_LINE_EXCEPTIONS) !== 0) {
      bufPtr[wGenLine] = 0xff;
      wGenLine++;
    }
    bufPtr[FLAGS_OFF] = flags;
    store64(bufPtr, GEN_LINE_MASK_OFF, genLineMask);
    store64(bufPtr, ORIG_LINE_EQ_MASK_OFF, origLineEqMask);
    store64(bufPtr, ORIG_COL_EQ_MASK_OFF, origColEqMask);
    store64(bufPtr, srcIdxBase, srcIdxEqMask);
    // True lane lengths. gen_line/src_idx are 0 unless their flag bit is set
    // (the cursors never advance past their base in that case).
    const genColLen = wGenCol - genColBase;
    const origLineLen = wOrigLine - origLineBase;
    const origColLen = wOrigCol - origColBase;
    const genLineLen = wGenLine - genLineBase;
    const srcIdxLen = (flags & FLAG_HAS_SRC_IDX) !== 0 ? wSrcIdx - srcIdxBase : 0;
    store16(bufPtr, GEN_COL_LEN_OFF, genColLen & 0xffff);
    store16(bufPtr, ORIG_LINE_LEN_OFF, origLineLen & 0xffff);
    store16(bufPtr, ORIG_COL_LEN_OFF, origColLen & 0xffff);
    // Compact: gen_col is already in place; pull each later lane left so the
    // streams sit back-to-back, the layout the reader (`WindowReader::parse`)
    // walks. Destinations are <= sources and runs are moved in order, so
    // `ptr::copy` is sound (see the cap/sub-range comment above).
    let w: usize = genColBase + genColLen;
    bufPtr.copyWithin(w, origLineBase, origLineBase + origLineLen);
    w += origLineLen;
    bufPtr.copyWithin(w, origColBase, origColBase + origColLen);
    w += origColLen;
    bufPtr.copyWithin(w, genLineBase, genLineBase + genLineLen);
    w += genLineLen;
    bufPtr.copyWithin(w, srcIdxBase, srcIdxBase + srcIdxLen);
    w += srcIdxLen;
    this.winStream.commit(w);
    this.pendingN = 0;
  }

  /** Serialize into the single-allocation blob layout. */
  finalize(): Vec8 {
    this.flushWindow();
    const syncEntries = packed(
      this.syncEntries.flatMap<i32>(e => [
        e.generatedLine,
        e.generatedColumn,
        e.byteOffset | 0,
        e.originalLine,
        e.originalColumn,
        e.sourceIndex,
      ]),
    );
    const objectBraces = packed(
      this.objectBraces.flatMap<i32>(b => [b.generated.lines, b.generated.columns, b.original.lines, b.original.columns]),
    );
    const streamOffset = HEADER_SIZE + syncEntries.length;
    const total = streamOffset + this.winStream.length + objectBraces.length + STREAM_TAIL_PAD;
    const out = new Vec8();
    out.reserve(total);
    out.add(bytesOfHeader(new Header(u64(total), u64(this.count), 0, this.objectBraces.length, this.syncEntries.length, streamOffset)));
    out.add(syncEntries);
    out.add(this.winStream.view());
    out.add(objectBraces);
    out.add(new Uint8Array(1));
    return out;
  }
}

/**
 * Decode a standard VLQ "mappings" string and re-encode it as an
 * InternalSourceMap blob. Used by `bun build --compile` to convert the
 * bundler's JSON sourcemap once at build time so the standalone executable
 * can remap stack traces without ever materializing a `Mapping.List`.
 *
 * 1-field segments are skipped (no original location). The 5th field
 * (`name_index`) is decoded but discarded; nothing in the stack-trace remap
 * path reads it.
 */
export function fromVlq(vlq: Uint8Array): Uint8Array | null {
  const builder = Builder.init();
  let generatedColumn: i32 = 0;
  let sourceIndex: i32 = 0;
  let originalLine: i32 = 0;
  let originalColumn: i32 = 0;
  let at: usize = 0;
  while (at < vlq.length) {
    if (vlq[at] === ch(";")) {
      generatedColumn = 0;
      while (at < vlq.length && vlq[at] === ch(";")) {
        builder.appendLineSeparator();
        at++;
      }
      if (at >= vlq.length) break;
    }
    const gc = decode(vlq, at);
    if (gc.start === at) return null;
    const found = accumulate(generatedColumn, gc.value);
    if (found === null) return found;
    generatedColumn = found;
    at = gc.start;
    if (at >= vlq.length || vlq[at] === ch(",") || vlq[at] === ch(";")) {
      if (at < vlq.length && vlq[at] === ch(",")) at++;
      continue;
    }
    const si = decode(vlq, at);
    if (si.start === at) return null;
    const found2 = accumulate(sourceIndex, si.value);
    if (found2 === null) return found2;
    sourceIndex = found2;
    at = si.start;
    const ol = decode(vlq, at);
    if (ol.start === at) return null;
    const found3 = accumulate(originalLine, ol.value);
    if (found3 === null) return found3;
    originalLine = found3;
    at = ol.start;
    const oc = decode(vlq, at);
    if (oc.start === at) return null;
    const found4 = accumulate(originalColumn, oc.value);
    if (found4 === null) return found4;
    originalColumn = found4;
    at = oc.start;
    if (at < vlq.length && vlq[at] !== ch(",") && vlq[at] !== ch(";")) {
      const ni = decode(vlq, at);
      if (ni.start === at) return null;
      at = ni.start;
    }
    if (at < vlq.length && vlq[at] === ch(",")) at++;
    builder.appendMapping(new SourceMapState(0, generatedColumn, sourceIndex, originalLine, originalColumn));
  }
  return builder.finalize().view().slice();
}

/**
 * Accumulate a VLQ delta into an absolute value. Like `Mapping::parse`,
 * reject streams whose absolute value overflows `i32` or goes negative —
 * both make the mapping meaningless, and unchecked garbage here would
 * flow into every downstream size/index computation.
 */
function accumulate(absolute: i32, delta: i32): i32 | null {
  return absolute + delta >= -0x80000000 && absolute + delta <= 0x7fffffff && absolute + delta >= 0 ? absolute + delta : null;
}

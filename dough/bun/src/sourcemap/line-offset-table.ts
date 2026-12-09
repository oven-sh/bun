"use on demand";
import { zeros } from "../../rust/buf.ts";
import { type Bytes, cut } from "../../rust/bytes.ts";
import { Vec, pinned, roomy } from "../../rust/vec.ts";
import { addressOfBytes, bitOf, ch, int, u64 } from "dough";
import type { Loc } from "../ast/index.ts";
import { wtf8ByteSequenceLengthWithInvalid } from "../bun-core/index.ts";
import { indexOfNewlineOrNonAsciiCheckStart } from "../bun-core/string/immutable.ts";
import { decodeWtf8RuneT } from "../bun-core/string/immutable/unicode.ts";
import { MultiArrayList } from "../collections/index.ts";
import { OfI32 } from "../common/manuals.ts";

/**
 * The source map specification is very loose and does not specify what
 * column numbers actually mean. The popular "source-map" library from Mozilla
 * appears to interpret them as counts of UTF-16 code units, so we generate
 * those too for compatibility.
 *
 * We keep mapping tables around to accelerate conversion from byte offsets
 * to UTF-16 code unit counts. However, this mapping takes up a lot of memory
 * and takes up a lot of memory. Since most JavaScript is ASCII and the
 * mapping for ASCII is 1:1, we avoid creating a table for ASCII-only lines
 * as an optimization.
 *
 * Generic over `A` so the bundler can put both the SoA slab and every
 * `columnsForNonAscii` payload into the per-worker AST heap (`AstAlloc`)
 * and bulk-free them on `mi_heap_destroy` instead of walking
 * `LinkerGraph.files` in `BundleV2.drop`. The runtime printer's
 * lazy table keeps the `Global` default and frees normally.
 */
export class LineOffsetTable implements Value {
  constructor(
    readonly columnsForNonAscii: Lasting<i32[]>,
    /**
     * Byte offset of the first non-ASCII byte on this line, or `i32::MAX as u32`
     * when the line is entirely ASCII (so no `columnsForNonAscii` table exists).
     * The sentinel can't be `0` because a line can legitimately start with a
     * non-ASCII byte at offset 0. `i32::MAX` lets `addSourceMapping` skip the
     * `columnsForNonAscii` SoA load on the (overwhelmingly common) ASCII path
     * with a single column comparison.
     */
    readonly byteOffsetToFirstNonAscii: u32,
    readonly byteOffsetToStartOfLine: u32,
  ) {}

  static generateIn(contents: Bytes, approximateLineCount: i32): MultiArrayList<LineOffsetTable> {
    const list = pinned(
      new MultiArrayList<LineOffsetTable>(
        /* columnsForNonAscii */ new Vec<Lasting<i32[]>>(),
        /* byteOffsetToFirstNonAscii */ new Vec<u32>(),
        /* byteOffsetToStartOfLine */ new Vec<u32>(),
        /* len */ 0,
      ),
    );
    // Preallocate the top-level table using the approximate line count from the lexer
    const more = Math.max(approximateLineCount, 1);
    list.columnsForNonAscii.reserve(more);
    list.byteOffsetToFirstNonAscii.reserve(more);
    list.byteOffsetToStartOfLine.reserve(more);
    let column: i32 = 0;
    let byteOffsetToFirstNonAscii: u32 = 0x7fffffff;
    let columnByteOffset: u32 = 0;
    let lineByteOffset: u32 = 0;
    // the idea here is:
    // we want to avoid re-allocating this array _most_ of the time
    // when lines _do_ have unicode characters, they probably still won't be longer than 255 much
    // PERF: `SmallVec<[i32; 256]>` is a 256-slot stack buffer with heap spill: inline
    // storage stays on-stack, `intoVec()` at hand-over dupes if stack-owned and
    // moves if spilled, and `mem::take` resets to a fresh inline buffer
    // (zero alloc). Previously this was a heap `Vec.withCapacity(120)` re-primed via
    // `mem::replace` per non-ASCII line, which showed up as one mi_malloc(480) per such
    // line under `generate` (lint/create-vite).
    const columnsForNonAscii = pinned(new Vec<i32>(1024));
    // Hoist the base pointer so per-iteration offset math is a single sub + truncate.
    const base = addressOfBytes(contents);
    let remaining = contents;
    while (remaining.length !== 0) {
      const b = remaining[0];
      const len_ = wtf8ByteSequenceLengthWithInvalid(b);
      // After the SIMD skip below lands, the loop head
      // is overwhelmingly an ASCII '\r'/'\n' or a non-ASCII lead byte, so keep the
      // 1-byte path branch-only and confine the zero+copy pad to the cold
      // multibyte arm.
      // `len_` is the lead byte's *declared* width; a source whose final bytes are
      // a truncated multibyte sequence declares more bytes than remain, so every
      // slice below (decode, SIMD-skip offset, advance) must use the clamped width.
      const cpLen = Math.min(len_, remaining.length);
      let c: i32;
      if (len_ === 1) {
        c = b;
      } else {
        const cpBytes = zeros(4);
        cpBytes.set(cut(remaining, 0, cpLen));
        c = decodeWtf8RuneT<i32, typeof OfI32>(cpBytes, len_, 0, OfI32);
      }
      const offset = (addressOfBytes(remaining) - base) >>> 0;
      if (column === 0) lineByteOffset = offset;
      // `byteOffsetToFirstNonAscii` doubles as the "line has non-ASCII"
      // flag (`i32::MAX as u32` = none so far). The extend below appends this
      // byte's entry; seeding one here too would shift every later column by one.
      if (c > 127 && byteOffsetToFirstNonAscii === 0x7fffffff) {
        columnByteOffset = (offset - lineByteOffset) >>> 0;
        byteOffsetToFirstNonAscii = columnByteOffset;
      }
      // Update the per-byte column offsets
      if (byteOffsetToFirstNonAscii !== 0x7fffffff) {
        const lineBytesSoFar = (offset - lineByteOffset) >>> 0;
        const need = (((lineBytesSoFar - columnByteOffset) >>> 0) + 1) >>> 0;
        for (let i = 0; i < need; i++) columnsForNonAscii.push(column);
        columnByteOffset = (lineBytesSoFar + 1) >>> 0;
        if (remaining.length >= 2 && remaining[0] >= 14 && remaining[0] <= 127 && remaining[1] >= ch(" ") && remaining[1] <= 127) {
          const run = indexOfNewlineOrNonAsciiCheckStart(remaining, 1, false) ?? remaining.length >>> 0;
          const from = (column + 1) | 0;
          const end = (column + (run | 0)) | 0;
          for (let item = from; item < end; item++) columnsForNonAscii.push(item);
          column = (column + (run | 0)) | 0;
          columnByteOffset = (lineBytesSoFar + run) >>> 0;
          remaining = cut(remaining, run);
          continue;
        }
      } else if (c >= 14 && c <= 127) {
        // (@max('\r', '\n') + 1)...127  ==  14..=127
        // skip ahead to the next newline or non-ascii character
        const j = indexOfNewlineOrNonAsciiCheckStart(remaining, cpLen, false);
        if (j !== null) {
          column = (column + j) | 0;
          remaining = cut(remaining, j);
        } else {
          // if there are no more lines, we are done!
          column = (column + remaining.length) | 0;
          remaining = cut(remaining, remaining.length);
        }
        continue;
      }
      if (c === 13 || c === 10 || c === 8232 || c === 8233) {
        // windows newline
        if (c === 13 && remaining.length > 1 && remaining[1] === 10) {
          column = (column + 1) | 0;
          remaining = cut(remaining, 1);
          continue;
        }
        // The SmallVec scratch reuses its
        // inline storage across lines; copy out into an `A`-backed box only when a
        // line had non-ASCII bytes. ASCII-only lines (almost all of them) store an
        // empty dangling box and leave the scratch untouched.
        let owned: Lasting<i32[]>;
        if (columnsForNonAscii.length === 0) {
          owned = new Vec<i32>().all();
        } else {
          const v = pinned(roomy<i32>(columnsForNonAscii.length));
          v.add(columnsForNonAscii.all());
          columnsForNonAscii.length = 0;
          owned = v.all();
        }
        const row = new LineOffsetTable(owned, byteOffsetToFirstNonAscii, lineByteOffset);
        list.columnsForNonAscii.push(row.columnsForNonAscii);
        list.byteOffsetToFirstNonAscii.push(row.byteOffsetToFirstNonAscii);
        list.byteOffsetToStartOfLine.push(row.byteOffsetToStartOfLine);
        list.len++;
        column = 0;
        byteOffsetToFirstNonAscii = 0x7fffffff;
        columnByteOffset = 0;
        lineByteOffset = 0;
      } else {
        // Mozilla's "source-map" library counts columns using UTF-16 code units
        column = (column + (bitOf(c > 0xffff) + 1)) | 0;
      }
      remaining = cut(remaining, cpLen);
    }
    // Mark the start of the next line
    if (column === 0) lineByteOffset = contents.length >>> 0;
    if (columnsForNonAscii.length !== 0) {
      const lineBytesSoFar = ((contents.length >>> 0) - lineByteOffset) >>> 0;
      const need = (((lineBytesSoFar - columnByteOffset) >>> 0) + 1) >>> 0;
      for (let i = 0; i < need; i++) columnsForNonAscii.push(column);
    }
    let owned: Lasting<i32[]>;
    if (columnsForNonAscii.length === 0) {
      owned = new Vec<i32>().all();
    } else {
      const v = pinned(roomy<i32>(columnsForNonAscii.length));
      v.add(columnsForNonAscii.all());
      owned = v.all();
    }
    const row = new LineOffsetTable(owned, byteOffsetToFirstNonAscii, lineByteOffset);
    list.columnsForNonAscii.push(row.columnsForNonAscii);
    list.byteOffsetToFirstNonAscii.push(row.byteOffsetToFirstNonAscii);
    list.byteOffsetToStartOfLine.push(row.byteOffsetToStartOfLine);
    list.len++;
    // `shrinkAndFree` has no realloc-in-place fast path — it always does a fresh
    // aligned_alloc + full SoA row copy + free. `grow_capacity` overshoots a single
    // bulk reservation by at most ~50%, so when the lexer's line-count hint was
    // roughly right (the common case) the slack isn't worth a multi-MB memcpy.
    // Only trim when capacity exceeds 1.5x length, which catches pathological
    // mismatches (wrong loader, wildly off hint) while skipping the routine ~20%
    // overshoot.
    if (list.columnsForNonAscii.capacity() > list.len + int(u64(list.len) >> 1n)) {
      const n = list.len;
      list.columnsForNonAscii.length = n;
      list.byteOffsetToFirstNonAscii.length = n;
      list.byteOffsetToStartOfLine.length = n;
      list.len = n;
    }
    return list.moved();
  }
}

export function multiArrayListItemsByteOffsetToStartOfLine(self: Pinned<MultiArrayList<LineOffsetTable>>): Lasting<u32[]> {
  return self.byteOffsetToStartOfLine.all();
}

export function multiArrayListItemsByteOffsetToFirstNonAscii(self: Pinned<MultiArrayList<LineOffsetTable>>): Lasting<u32[]> {
  return self.byteOffsetToFirstNonAscii.all();
}

function lineOffsetTableFindLine(byteOffsetsToStartOfLine: Lasting<u32[]>, loc: Loc): i32 {
  "use inline";
  // checked by caller
  let originalLine: usize = 0;
  let count: usize = byteOffsetsToStartOfLine.length;
  let i: usize = 0;
  while (count > 0) {
    const step = Math.trunc(count / 2);
    i = originalLine + step;
    if (byteOffsetsToStartOfLine[i] <= loc) {
      originalLine = i + 1;
      count = count - step - 1;
    } else {
      count = step;
    }
  }
  return (originalLine - 1) | 0;
}

/**
 * `find_line` with an O(1) fast path for the printer's monotone access
 * pattern. `addSourceMapping` is called once per printed AST node in
 * (mostly) source order, so the result is almost always `hint`, `hint+1`,
 * or `hint+2`. Perf on next-lint showed `find_line` at 0.85% self-time
 * (≈90-120M cycles) doing a fresh bounds-checked binary search every
 * call; this short-circuits to a couple of compares for the common case
 * and falls back to the binary search otherwise.
 */
export function lineOffsetTableFindLineWithHint(offsets: Lasting<u32[]>, loc: Loc, hint: u32): i32 {
  const locStart = loc >>> 0;
  const len = offsets.length;
  // The answer is `i` iff `offsets[i] <= loc_start && (i+1 == len || loc_start < offsets[i+1])`.
  // Probe `hint` and the next two lines (covers same-line tokens, single
  // newline, and the `stmt;\n\nstmt` blank-line gap). Anything further
  // apart is either a backwards jump (hoisted decl) or a large forward
  // skip — let the binary search handle those.
  if (hint < len && offsets[hint] <= locStart) {
    if (hint + 1 === len || locStart < offsets[hint + 1]) return hint | 0;
    if (hint + 2 === len || locStart < offsets[hint + 2]) return ((hint | 0) + 1) | 0;
    if (hint + 3 === len || locStart < offsets[hint + 3]) return ((hint | 0) + 2) | 0;
  }
  return lineOffsetTableFindLine(offsets, loc);
}

/** `Global`-allocator convenience wrapper around `generateIn`. */
export function lineOffsetTableGenerate(contents: Bytes, approximateLineCount: i32): MultiArrayList<LineOffsetTable> {
  return LineOffsetTable.generateIn(contents, approximateLineCount);
}

"use on demand";
import { zeros } from "../../rust/buf.ts";
import { type Bytes, cut, startsWithText } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { pinned } from "../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { LOC_EMPTY, type Loc, type Source, locEql } from "../ast/index.ts";
import { ThrownErrorError } from "../bun-core/error.ts";
import { rawSliceLen } from "../bun-core/global.ts";
import { wtf8ByteSequenceLengthWithInvalid } from "../bun-core/index.ts";
import { UNICODE_REPLACEMENT, immutableIndexOfNewlineOrNonAscii } from "../bun-core/string/immutable.ts";
import { decodeWtf8RuneT } from "../bun-core/string/immutable/unicode.ts";
import { quoteForJson } from "../bun-core/string/index.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import { zStrIsEmpty } from "../bun-core/util.ts";
import type { MultiArrayList } from "../collections/index.ts";
import { OfI32 } from "../common/manuals.ts";
import { FileSystem, bunPathsStripPrefix } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { toPortableInPlace } from "../paths/portable.ts";
import { ThrownSourcemapErrorError, errorFrom } from "./error.ts";
import { SourceMapState, appendMappingToBuffer } from "./index.ts";
import { Builder, InternalSourceMap } from "./internal-source-map.ts";
import {
  type LineOffsetTable,
  lineOffsetTableFindLineWithHint,
  lineOffsetTableGenerate,
  multiArrayListItemsByteOffsetToFirstNonAscii,
  multiArrayListItemsByteOffsetToStartOfLine,
} from "./line-offset-table.ts";

export class Chunk implements Value {
  constructor(
    readonly buffer: Inline<Pinned<MutableString>>,
    /**
     * This end state will be used to rewrite the start of the following source
     * map chunk so that the delta-encoded VLQ numbers are preserved.
     */
    readonly endState: Inline<Pinned<SourceMapState>>,
    /**
     * There probably isn't a source mapping at the end of the file (nor should
     * there be) but if we're appending another source map chunk after this one,
     * we'll need to know how many characters were in the last line we generated.
     */
    readonly finalGeneratedColumn: i32,
  ) {}

  moved(): Chunk {
    return new Chunk(this.buffer.moved(), this.endState.copy(), this.finalGeneratedColumn);
  }

  clone(this: Pinned<Chunk>): Chunk {
    return new Chunk(this.buffer.clone(), this.endState.copy(), this.finalGeneratedColumn);
  }

  static initEmpty(): Chunk {
    "use inline";
    return new Chunk(MutableString.initEmpty().moved(), SourceMapState.default(), 0);
  }

  /**
   * `chunk.buffer` holds an InternalSourceMap blob (the runtime path). Re-encode
   * to a standard VLQ "mappings" string before emitting JSON.
   */
  printSourceMapContentsFromInternal(
    this: Pinned<Chunk>,
    source: Pinned<Source>,
    mutable: Pinned<MutableString>,
    includeSourcesContents: boolean,
  ): true | ThrownSourcemapErrorError {
    const vlq = MutableString.initEmpty();
    const ism = InternalSourceMap.new(this.buffer.list.bytes());
    if (ism !== null) ism.appendVlqTo(vlq);
    return printSourceMapContentsJson(source, mutable, includeSourcesContents, vlq.list.bytes());
  }
}

function printSourceMapContentsJson(
  source: Pinned<Source>,
  mutable: Pinned<MutableString>,
  includeSourcesContents: boolean,
  mappings: Bytes,
): true | ThrownSourcemapErrorError {
  const text = source.path.text;
  const belowTopLevelDir = bunPathsStripPrefix(text, FileSystem.instance().getTopLevelDir());
  const filename = pinned(GenericPath.fromU8(belowTopLevelDir ?? text));
  if (belowTopLevelDir !== null) toPortableInPlace(filename.asMutSlice());
  if (!zStrIsEmpty(filename.asSlice()) && !startsWithText(filename.asSlice(), "/")) filename.prepend(letters("/"));
  const filename2 = filename.asSlice();
  mutable.growIfNeeded(
    filename2.length + 2 + source.getContents().length * bitOf(includeSourcesContents) + mappings.length + 32 + 39 + 29 + 22 + 20,
  );
  mutable.append(letters('{\n  "version":3,\n  "sources": ['));
  try {
    quoteForJson(filename2, mutable, true);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownSourcemapErrorError(errorFrom(e.error));
  }
  if (includeSourcesContents) {
    mutable.append(letters('],\n  "sourcesContent": ['));
    try {
      quoteForJson(source.getContents(), mutable, true);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownSourcemapErrorError(errorFrom(e.error));
    }
  }
  mutable.append(letters('],\n  "mappings": '));
  try {
    quoteForJson(mappings, mutable, true);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownSourcemapErrorError(errorFrom(e.error));
  }
  mutable.append(letters(', "names": []\n}'));
  return true;
}

export class SourceMapFormat implements Value {
  constructor(readonly ctx: Inline<Pinned<VLQSourceMap>>) {}

  moved(): SourceMapFormat {
    return new SourceMapFormat(this.ctx.moved());
  }

  static init(isInternal: boolean): SourceMapFormat {
    return new SourceMapFormat(VLQSourceMap.init(isInternal));
  }

  appendLineSeparator(this: Pinned<SourceMapFormat>): true | ThrownSourcemapErrorError {
    "use inline";
    return this.ctx.appendLineSeparator();
  }

  append(
    this: Pinned<SourceMapFormat>,
    currentState: Pinned<SourceMapState>,
    prevState: Pinned<SourceMapState>,
  ): true | ThrownSourcemapErrorError {
    "use inline";
    return this.ctx.append(currentState, prevState);
  }

  shouldIgnore(this: Pinned<SourceMapFormat>): boolean {
    return this.ctx.shouldIgnore();
  }

  takeBuffer(this: Pinned<SourceMapFormat>): MutableString {
    return this.ctx.takeBuffer();
  }
}

class VLQSourceMap implements Value {
  constructor(
    readonly data: Inline<Pinned<MutableString>>,
    public internal: Pinned<Builder> | null,
    public count: usize,
    readonly offset: usize,
  ) {}

  moved(): VLQSourceMap {
    return new VLQSourceMap(this.data.moved(), this.internal, this.count, this.offset);
  }

  static default(): Pinned<VLQSourceMap> {
    return VLQSourceMap.default2();
  }

  static default2(): VLQSourceMap {
    "use inline";
    return new VLQSourceMap(/* data */ MutableString.initEmpty().moved(), /* internal */ null, /* count */ 0, /* offset */ 0);
  }

  static init(isInternal: boolean): VLQSourceMap {
    "use inline";
    if (isInternal) return new VLQSourceMap(/* data */ MutableString.initEmpty().moved(), Builder.init(), /* count */ 0, /* offset */ 0);
    return new VLQSourceMap(/* data */ MutableString.initEmpty().moved(), /* internal */ null, /* count */ 0, /* offset */ 0);
  }

  appendLineSeparator(this: Pinned<VLQSourceMap>): true | ThrownSourcemapErrorError {
    "use inline";
    const b = this.internal;
    if (b !== null) {
      b.appendLineSeparator();
      return true;
    }
    this.data.appendChar(ch(";"));
    return true;
  }

  append(
    this: Pinned<VLQSourceMap>,
    currentState: Pinned<SourceMapState>,
    prevState: Pinned<SourceMapState>,
  ): true | ThrownSourcemapErrorError {
    "use inline";
    const b = this.internal;
    if (b !== null) {
      b.appendMapping(currentState);
      this.count++;
      return true;
    }
    const lastByte = this.data.list.length > this.offset ? this.data.list.room[this.data.list.length - 1] : 0;
    appendMappingToBuffer(this.data, lastByte, prevState, currentState);
    this.count++;
    return true;
  }

  shouldIgnore(this: Pinned<VLQSourceMap>): boolean {
    return this.count === 0;
  }

  takeBuffer(this: Pinned<VLQSourceMap>): MutableString {
    const b = this.internal;
    if (b !== null) {
      this.data.become(b.finalize());
      this.internal = null;
    }
    const old = pinned(this.data.moved());
    this.data.become(MutableString.initEmpty());
    return old.moved();
  }
}

/**
 * The line-offset table `addSourceMapping` resolves source locations
 * through, and who owns it.
 */
export const enum LineOffsetTablesKind {
  /**
   * No table: every mapping is dropped (source maps disabled, or no table
   * was supplied for this source).
   */
  None,
  /**
   * `LinkerGraph.files[i].line_offset_table`. The linker keeps ownership
   * (one source prints into several chunks) and bulk-frees it with the
   * worker's AST heap.
   */
  Borrowed,
  /**
   * Runtime/transpiler print path: the first `addSourceMapping` call
   * generates the table from `contents` (`Source.contents`) and replaces
   * this with `Owned`, so modules that emit no mappings (asset/JSON shims,
   * empty modules, fully-stripped files) never pay the full-source scan and
   * allocation.
   */
  Deferred,
  /** Generated from `Deferred`; freed with the builder. */
  Owned,
}
export type LineOffsetTables =
  | { readonly kind: LineOffsetTablesKind.None }
  | { readonly kind: LineOffsetTablesKind.Borrowed; readonly value: Pinned<MultiArrayList<LineOffsetTable>> }
  | { readonly kind: LineOffsetTablesKind.Deferred; readonly contents: Bytes; readonly approximateLineCount: i32 }
  | { readonly kind: LineOffsetTablesKind.Owned; readonly value: Pinned<MultiArrayList<LineOffsetTable>> };

function lineOffsetTablesLen(self: LineOffsetTables): usize {
  "use inline";
  switch (self.kind) {
    case LineOffsetTablesKind.Borrowed:
      return self.value.len;
    case LineOffsetTablesKind.Owned:
      return self.value.len;
    case LineOffsetTablesKind.None:
    case LineOffsetTablesKind.Deferred:
      return 0;
  }
}

/**
 * The `byteOffsetToStartOfLine` and `byteOffsetToFirstNonAscii`
 * columns.
 */
function lineOffsetTablesColumns(self: LineOffsetTables): [Lasting<u32[]>, Lasting<u32[]>] {
  "use inline";
  switch (self.kind) {
    case LineOffsetTablesKind.Borrowed: {
      const multiArrayList = self.value;
      return [multiArrayListItemsByteOffsetToStartOfLine(multiArrayList), multiArrayListItemsByteOffsetToFirstNonAscii(multiArrayList)];
    }
    case LineOffsetTablesKind.Owned: {
      const table = self.value;
      return [multiArrayListItemsByteOffsetToStartOfLine(table), multiArrayListItemsByteOffsetToFirstNonAscii(table)];
    }
    case LineOffsetTablesKind.None:
    case LineOffsetTablesKind.Deferred:
      return [[], []];
  }
}

function lineOffsetTablesColumnsForNonAscii(self: LineOffsetTables, line: usize): Lasting<i32[]> {
  "use inline";
  switch (self.kind) {
    case LineOffsetTablesKind.Borrowed:
      return self.value.columnsForNonAscii.room[line];
    case LineOffsetTablesKind.Owned:
      return self.value.columnsForNonAscii.room[line];
    case LineOffsetTablesKind.None:
    case LineOffsetTablesKind.Deferred:
      return [];
  }
}

export class NewBuilder implements Value {
  constructor(
    readonly sourceMap: Inline<Pinned<SourceMapFormat>>,
    public lineOffsetTables: LineOffsetTables,
    readonly prevState: Inline<Pinned<SourceMapState>>,
    public lastGeneratedUpdate: u32,
    public generatedColumn: i32,
    public prevLoc: Loc,
    public hasPrevState: boolean,
    /**
     * `byteOffsetToStartOfLine` column of `lineOffsetTables`, cached
     * by the first mapping. Points into the `Borrowed` linker table or into
     * this builder's own `Owned` table, neither of which is resized or
     * replaced once the cache is filled.
     */
    public lineOffsetTableByteOffsetList: Lasting<u32[]>,
    /**
     * `byteOffsetToFirstNonAscii` column; same backing storage as
     * `lineOffsetTableByteOffsetList`.
     */
    public lineOffsetTableFirstNonAscii: Lasting<u32[]>,
    public lineStartsWithMapping: boolean,
    readonly coverLinesWithoutMappings: boolean,
  ) {}

  moved(): NewBuilder {
    return new NewBuilder(
      this.sourceMap.moved(),
      this.lineOffsetTables,
      this.prevState.copy(),
      this.lastGeneratedUpdate,
      this.generatedColumn,
      this.prevLoc,
      this.hasPrevState,
      this.lineOffsetTableByteOffsetList,
      this.lineOffsetTableFirstNonAscii,
      this.lineStartsWithMapping,
      this.coverLinesWithoutMappings,
    );
  }

  /**
   * `getSourceMapBuilder` returns this when source maps are disabled, so
   * it only needs to be inert (never read) — but we zero everything for sanity.
   */
  static default(): NewBuilder {
    "use inline";
    return new NewBuilder(
      new SourceMapFormat(VLQSourceMap.default().moved()),
      { kind: LineOffsetTablesKind.None },
      /* prevState */ SourceMapState.default(),
      /* lastGeneratedUpdate */ 0,
      /* generatedColumn */ 0,
      /* prevLoc */ LOC_EMPTY,
      /* hasPrevState */ false,
      /* lineOffsetTableByteOffsetList */ [],
      /* lineOffsetTableFirstNonAscii */ [],
      /* lineStartsWithMapping */ false,
      /* coverLinesWithoutMappings */ false,
    );
  }

  generateChunk(this: Pinned<NewBuilder>, output: Bytes): Chunk {
    "use noinline";
    this.updateGeneratedLineAndColumn(output);
    return new Chunk(this.sourceMap.takeBuffer(), this.prevState.copy(), this.generatedColumn);
  }

  updateGeneratedLineAndColumn(this: Pinned<NewBuilder>, output: Bytes): void {
    const slice = cut(output, this.lastGeneratedUpdate);
    // The window between consecutive mappings is usually a handful of bytes
    // (one token, often less under --minify). Below the narrowest highway
    // lane width the SIMD body never runs and the FFI dispatch is pure
    // overhead, so scan inline. Predicate matches
    // `IndexOfNewlineOrNonASCIIImpl`'s scalar tail (`> 127 || < 0x20`).
    const pureAscii = slice.length < 16 ? !slice.some(x => x > 127 || x < 32) : immutableIndexOfNewlineOrNonAscii(slice, 0) === null;
    if (pureAscii) {
      this.generatedColumn = (this.generatedColumn + (slice.length | 0)) | 0;
      this.lastGeneratedUpdate = output.length >>> 0;
      return;
    }
    this.updateGeneratedLineAndColumnSlow(output);
  }

  updateGeneratedLineAndColumnSlow(this: Pinned<NewBuilder>, output: Bytes): void {
    "use cold";
    const slice = cut(output, this.lastGeneratedUpdate);
    let needsMapping: boolean = this.coverLinesWithoutMappings && !this.lineStartsWithMapping && this.hasPrevState;
    let i: usize = 0;
    const n = slice.length;
    let c: i32;
    while (i < n) {
      const len = wtf8ByteSequenceLengthWithInvalid(slice[i]);
      const cpBytes = zeros(4);
      const take = Math.min(len, n - i);
      cpBytes.set(cut(slice, i, i + take));
      c = decodeWtf8RuneT(cpBytes, len, UNICODE_REPLACEMENT, OfI32);
      i += len;
      if (c >= 14 && c <= 127) {
        // Hot path: `i` is bounded by
        // `slice.len()` (itself a sub-slice indexed by a `u32` offset), and
        // column deltas are bounded by that same length, so these casts
        // cannot truncate in practice. Keep the bound check in debug only.
        const j = immutableIndexOfNewlineOrNonAscii(slice, i >>> 0);
        if (j !== null) {
          const advance = j - i + 1;
          this.generatedColumn = (this.generatedColumn + (advance | 0)) | 0;
          i = j;
          continue;
        }
        const remaining = slice.length - i;
        this.generatedColumn = (this.generatedColumn + (((remaining | 0) + 1) | 0)) | 0;
        break;
      }
      switch (c) {
        case 13:
        case 10:
        case 8232:
        case 8233:
          // '\r', '\n', U+2028, U+2029
          // windows newline
          if (c === 13) {
            const newlineCheck = this.lastGeneratedUpdate + i + 1;
            if (newlineCheck < output.length && output[newlineCheck] === 10) continue;
          }
          // If we're about to move to the next line and the previous line didn't have
          // any mappings, add a mapping at the start of the previous line.
          if (needsMapping)
            this.appendMappingWithoutRemapping(
              new SourceMapState(
                this.prevState.generatedLine,
                /* generatedColumn */ 0,
                this.prevState.sourceIndex,
                this.prevState.originalLine,
                this.prevState.originalColumn,
              ),
            );
          this.prevState.generatedLine = (this.prevState.generatedLine + 1) | 0;
          this.prevState.generatedColumn = 0;
          this.generatedColumn = 0;
          if (this.sourceMap.appendLineSeparator() instanceof ThrownSourcemapErrorError) unreachable();
          // This new line doesn't have a mapping yet
          this.lineStartsWithMapping = false;
          needsMapping = this.coverLinesWithoutMappings && !this.lineStartsWithMapping && this.hasPrevState;
          continue;
      }
      // Mozilla's "source-map" library counts columns using UTF-16 code units
      this.generatedColumn = (this.generatedColumn + (bitOf(c > 0xffff) + 1)) | 0;
    }
    this.lastGeneratedUpdate = output.length >>> 0;
  }

  appendMapping(this: Pinned<NewBuilder>, currentState: Pinned<SourceMapState>): void {
    "use inline";
    this.appendMappingWithoutRemapping(currentState);
  }

  appendMappingWithoutRemapping(this: Pinned<NewBuilder>, currentState: Pinned<SourceMapState>): void {
    "use inline";
    if (this.sourceMap.append(currentState, this.prevState.copy()) instanceof ThrownSourcemapErrorError) unreachable();
    this.prevState.become(currentState);
    this.hasPrevState = true;
  }

  /** VLQ has nowhere to keep a mark. */
  markObjectBrace(this: Pinned<NewBuilder>): void {
    "use inline";
    const internal = this.sourceMap.ctx.internal;
    if (internal !== null) internal.markObjectBrace(this.prevState);
  }

  addSourceMapping(this: Pinned<NewBuilder>, loc: Loc, output: Bytes): void {
    "use noinline";
    // don't insert mappings for same location twice
    // exclude generated code from source
    if (locEql(this.prevLoc, loc) || loc === LOC_EMPTY) return;
    this.prevLoc = loc;
    const lineOffsetTables = this.lineOffsetTables;
    if (lineOffsetTables.kind === LineOffsetTablesKind.Deferred) {
      this.lineOffsetTables = {
        kind: LineOffsetTablesKind.Owned,
        value: lineOffsetTableGenerate(lineOffsetTables.contents, lineOffsetTables.approximateLineCount),
      } as LineOffsetTables;
    }
    // `Borrowed` (`AstAlloc`) and `Owned` (`Global`) are different `List<A>`
    // instantiations, so we can't unify them behind one `&List`. Instead,
    // cache the two `u32` columns the hot path reads (both are `&[u32]`
    // regardless of `A`) and re-dispatch only for the rare
    // `columnsForNonAscii` lookup below.
    const listLen = lineOffsetTablesLen(this.lineOffsetTables);
    // We have no sourcemappings.
    // This happens for example when importing an asset which does not support sourcemaps
    // like a png or a jpg
    //
    // import foo from "./foo.png";
    //
    if (listLen === 0) return;
    if (rawSliceLen(this.lineOffsetTableByteOffsetList) !== listLen) {
      const [start, firstNa] = lineOffsetTablesColumns(this.lineOffsetTables);
      this.lineOffsetTableByteOffsetList = start;
      this.lineOffsetTableFirstNonAscii = firstNa;
    }
    const byteOffsets = this.lineOffsetTableByteOffsetList;
    // The printer emits mappings in (mostly) source order, so the previous
    // call's `originalLine` is the right answer or one/two lines before
    // it >95% of the time. Seed `find_line_with_hint` with it; the
    // fallback is the same binary search as before.
    const originalLine = lineOffsetTableFindLineWithHint(byteOffsets, loc, this.prevState.originalLine >>> 0);
    const idx = Math.max(originalLine, 0);
    // PERF: read the three columns directly instead of `list.get(idx)`.
    // `MultiArrayList.get` gathers *every* field via `ptr::read`; for the
    // hot per-token path that dominated `addSourceMapping`. Each
    // `items::<>` is a single `base + CONST*cap` pointer add.
    let originalColumn: i32 = (loc - (byteOffsets[idx] | 0)) | 0;
    // `firstNonAscii` is `i32::MAX as u32` for ASCII-only lines, so the
    // comparison below is false and the `columnsForNonAscii` SoA column
    // (the largest, ~16 B/line) is never touched on the hot ASCII path.
    const firstNonAscii2 = this.lineOffsetTableFirstNonAscii[idx];
    if (originalColumn >= (firstNonAscii2 | 0)) {
      const cols = lineOffsetTablesColumnsForNonAscii(this.lineOffsetTables, idx);
      if (cols.length !== 0) originalColumn = cols[((originalColumn >>> 0) - firstNonAscii2) >>> 0];
    }
    this.updateGeneratedLineAndColumn(output);
    // If this line doesn't start with a mapping and we're about to add a mapping
    // that's not at the start, insert a mapping first so the line starts with one.
    if (this.coverLinesWithoutMappings && !this.lineStartsWithMapping && this.generatedColumn > 0 && this.hasPrevState)
      this.appendMappingWithoutRemapping(
        new SourceMapState(
          this.prevState.generatedLine,
          /* generatedColumn */ 0,
          this.prevState.sourceIndex,
          this.prevState.originalLine,
          this.prevState.originalColumn,
        ),
      );
    this.appendMapping(
      new SourceMapState(
        this.prevState.generatedLine,
        Math.max(this.generatedColumn, 0),
        this.prevState.sourceIndex,
        Math.max(originalLine, 0),
        Math.max(originalColumn, 0),
      ),
    );
    // This line now has a mapping on it, so don't insert another one
    this.lineStartsWithMapping = true;
  }
}

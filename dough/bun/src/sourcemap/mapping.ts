"use on demand";
import { Buf, repeated } from "../../rust/buf.ts";
import { type Bytes, cut, startsWith } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { ch } from "dough";
import { vlqDecode } from "../base64/index.ts";
import { BUN_FEATURE_FLAG_DISABLE_SIMD_SOURCEMAP } from "../bun-core/env-var.ts";
import { type CoreString, type Utf8Bytes, Utf8BytesKind } from "../bun-core/string/index.ts";
import { ORDINAL_START, type Ordinal, ordinalAddScalar, ordinalFromZeroBased } from "../bun-core/util.ts";
import { MultiArrayListMappingMapping, MultiArrayListMappingWithoutName } from "../collections/index.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { cloneUtf8 } from "../model/core/string.ts";
import type { ParseMappingsState } from "../model/highway.ts";
import { parseSimd, sort } from "../model/sourcemap/mapping.ts";
import { dirnameOrRoot, isAbsolute } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { fromPortableRooted } from "../paths/portable.ts";
import { ErrorKind } from "./error.ts";
import { LineColumnOffset, ParseFail, ThrownParseFail } from "./index.ts";
import { ParsedSourceMap } from "./parsed-source-map.ts";

function multiArrayListItemsGenerated_24(self: Pinned<MultiArrayListMappingWithoutName>): Lasting<LineColumnOffset[]> {
  return self.generated.all();
}

function multiArrayListItemsOriginal_27(self: Pinned<MultiArrayListMappingWithoutName>): Lasting<LineColumnOffset[]> {
  return self.original.all();
}

function multiArrayListItemsSourceIndex_30(self: Pinned<MultiArrayListMappingWithoutName>): Lasting<i32[]> {
  return self.sourceIndex.all();
}

function multiArrayListItemsGenerated_35(self: Pinned<MultiArrayListMappingMapping>): Lasting<LineColumnOffset[]> {
  return self.generated.all();
}

function multiArrayListItemsOriginal_38(self: Pinned<MultiArrayListMappingMapping>): Lasting<LineColumnOffset[]> {
  return self.original.all();
}

function multiArrayListItemsSourceIndex_41(self: Pinned<MultiArrayListMappingMapping>): Lasting<i32[]> {
  return self.sourceIndex.all();
}

export class Mapping implements Value {
  constructor(
    readonly generated: LineColumnOffset,
    readonly original: LineColumnOffset,
    readonly sourceIndex: i32,
    readonly nameIndex: i32,
  ) {}

  originalLine(): i32 {
    return this.original.lines;
  }

  originalColumn(): i32 {
    return this.original.columns;
  }
}

/** Optimization: if we don't care about the "names" column, then don't store the names. */
export class MappingWithoutName implements Value {
  constructor(
    readonly generated: LineColumnOffset,
    readonly original: LineColumnOffset,
    readonly sourceIndex: i32,
  ) {}

  toNamed(): Mapping {
    "use inline";
    return new Mapping(this.generated, this.original, this.sourceIndex, /* nameIndex */ -1);
  }
}

export const enum ListValueKind {
  WithoutNames,
  WithNames,
}
export type ListValue =
  | { readonly kind: ListValueKind.WithoutNames; readonly value: Pinned<MultiArrayListMappingWithoutName> }
  | { readonly kind: ListValueKind.WithNames; readonly value: Pinned<MultiArrayListMappingMapping> };

function listValueDefault(): ListValue {
  "use inline";
  return {
    kind: ListValueKind.WithoutNames,
    value: new MultiArrayListMappingWithoutName(
      /* generated */ new Vec<LineColumnOffset>(),
      /* original */ new Vec<LineColumnOffset>(),
      /* sourceIndex */ new Vec<i32>(),
      /* len */ 0,
    ),
  };
}

function listValueEnsureTotalCapacity(self: ListValue, count: usize): ListValue {
  if (self.kind === ListValueKind.WithoutNames) {
    const list = self.value;
    const more = Math.max(count - list.len, 0);
    list.generated.reserve(more);
    list.original.reserve(more);
    list.sourceIndex.reserve(more);
    return self;
  }
  const list = self.value;
  const more = Math.max(count - list.len, 0);
  list.generated.reserve(more);
  list.original.reserve(more);
  list.sourceIndex.reserve(more);
  list.nameIndex.reserve(more);
  return self;
}

export class List implements Value {
  constructor(public impl: ListValue) {}

  become(this: Pinned<List>, other: List): void {
    this.impl = other.impl;
  }

  moved(): List {
    return new List(this.impl);
  }

  static default(): List {
    "use inline";
    return new List(listValueDefault());
  }

  ensureWithNames(this: Pinned<List>): void {
    if (this.impl.kind === ListValueKind.WithNames) return;
    // Move the without_names list out, build the with_names list, then
    // assign back (satisfies the borrow checker). The old list drops at
    // end of scope.
    const old = this.impl;
    this.impl = {
      kind: ListValueKind.WithNames,
      value: new MultiArrayListMappingMapping(
        /* generated */ new Vec<LineColumnOffset>(),
        /* original */ new Vec<LineColumnOffset>(),
        /* sourceIndex */ new Vec<i32>(),
        /* nameIndex */ new Vec<i32>(),
        /* len */ 0,
      ),
    } as ListValue;
    const listValue = old as ListValue;
    if (listValue.kind !== ListValueKind.WithoutNames) unreachable();
    const withoutNames = listValue.value;
    const withNames = pinned(
      new MultiArrayListMappingMapping(
        /* generated */ new Vec<LineColumnOffset>(),
        /* original */ new Vec<LineColumnOffset>(),
        /* sourceIndex */ new Vec<i32>(),
        /* nameIndex */ new Vec<i32>(),
        /* len */ 0,
      ),
    );
    const more = Math.max(withoutNames.len - withNames.len, 0);
    withNames.generated.reserve(more);
    withNames.original.reserve(more);
    withNames.sourceIndex.reserve(more);
    withNames.nameIndex.reserve(more);
    // `withoutNames` drops at end of scope (was `defer withoutNames.deinit(allocator)`).
    // MultiArrayList has no
    // public `set_len`; rebuild element-wise (capacity already reserved, so no
    // realloc). PERF: revisit once typed mut-column accessors exist.
    const end = withoutNames.len;
    for (let i = 0; i < end; i++) {
      const row = new MappingWithoutName(
        withoutNames.generated.room[i],
        withoutNames.original.room[i],
        withoutNames.sourceIndex.room[i],
      ).toNamed();
      withNames.generated.push(row.generated);
      withNames.original.push(row.original);
      withNames.sourceIndex.push(row.sourceIndex);
      withNames.nameIndex.push(row.nameIndex);
      withNames.len++;
    }
    this.impl = { kind: ListValueKind.WithNames, value: withNames } as ListValue;
  }

  static findIndexFromGenerated(lineColumnOffsets: Lasting<LineColumnOffset[]>, line: Ordinal, column: Ordinal): usize | null {
    let count: usize = lineColumnOffsets.length;
    let index: usize = 0;
    while (count > 0) {
      const step = Math.trunc(count / 2);
      const i = index + step;
      const mapping = lineColumnOffsets[i];
      if (mapping.lines < line || (mapping.lines === line && mapping.columns <= column)) {
        index = i + 1;
        count = Math.max(count - (step + 1), 0);
      } else {
        count = step;
      }
    }
    if (index > 0) {
      if (lineColumnOffsets[index - 1].lines === line) return index - 1;
    }
    return null;
  }

  append(this: Pinned<List>, mapping: Mapping): void {
    const impl = this.impl;
    if (impl.kind === ListValueKind.WithoutNames) {
      const list = impl.value;
      const row = new MappingWithoutName(mapping.generated, mapping.original, mapping.sourceIndex);
      list.generated.push(row.generated);
      list.original.push(row.original);
      list.sourceIndex.push(row.sourceIndex);
      list.len++;
    } else {
      const list = impl.value;
      list.generated.push(mapping.generated);
      list.original.push(mapping.original);
      list.sourceIndex.push(mapping.sourceIndex);
      list.nameIndex.push(mapping.nameIndex);
      list.len++;
    }
  }

  find(this: Pinned<List>, line: Ordinal, column: Ordinal): Mapping | null {
    const impl = this.impl;
    if (impl.kind === ListValueKind.WithoutNames) {
      const multiArrayList = impl.value;
      const i = List.findIndexFromGenerated(multiArrayListItemsGenerated_24(multiArrayList), line, column);
      if (i !== null) {
        return new MappingWithoutName(
          multiArrayList.generated.room[i],
          multiArrayList.original.room[i],
          multiArrayList.sourceIndex.room[i],
        ).toNamed();
      }
    } else {
      const multiArrayList = impl.value;
      const i = List.findIndexFromGenerated(multiArrayListItemsGenerated_35(multiArrayList), line, column);
      if (i !== null)
        return new Mapping(
          multiArrayList.generated.room[i],
          multiArrayList.original.room[i],
          multiArrayList.sourceIndex.room[i],
          multiArrayList.nameIndex.room[i],
        );
    }
    return null;
  }

  generated(this: Pinned<List>): Lasting<LineColumnOffset[]> {
    "use inline";
    const impl = this.impl;
    if (impl.kind === ListValueKind.WithoutNames) return multiArrayListItemsGenerated_24(impl.value);
    return multiArrayListItemsGenerated_35(impl.value);
  }

  original(this: Pinned<List>): Lasting<LineColumnOffset[]> {
    "use inline";
    const impl = this.impl;
    if (impl.kind === ListValueKind.WithoutNames) return multiArrayListItemsOriginal_27(impl.value);
    return multiArrayListItemsOriginal_38(impl.value);
  }

  sourceIndex(this: Pinned<List>): Lasting<i32[]> {
    "use inline";
    const impl = this.impl;
    if (impl.kind === ListValueKind.WithoutNames) return multiArrayListItemsSourceIndex_30(impl.value);
    return multiArrayListItemsSourceIndex_41(impl.value);
  }

  ensureTotalCapacity(this: Pinned<List>, count: usize): void {
    this.impl = listValueEnsureTotalCapacity(this.impl, count);
  }
}

export class Lookup implements Value {
  constructor(
    readonly mapping: Mapping,
    readonly sourceMap: Pinned<ParsedSourceMap> | null,
    /**
     * Owned by default_allocator always
     * use `getSourceCode` to access this as a Slice
     */
    readonly prefetchedSourceCode: Bytes | null,
  ) {}

  /**
   * This creates a bun.String if the source remap *changes* the source url,
   * which is only possible if the executed file differs from the source file:
   *
   * - `bun build --sourcemap`, it is another file on disk
   * - `bun build --compile --sourcemap`, it is an embedded file.
   */
  displaySourceUrlIfNeeded(baseFilename: Bytes): CoreString | null {
    const sourceMap = this.sourceMap;
    if (sourceMap === null) return null;
    // See doc comment on `externalSourceNames`
    if (sourceMap.externalSourceNames.length === 0) return null;
    if (this.mapping.sourceIndex < 0) return null;
    const sourceIdx = this.mapping.sourceIndex;
    if (sourceIdx >= sourceMap.externalSourceNames.length) return null;
    const name = sourceMap.externalSourceNames.room[sourceIdx];
    if (sourceMap.standaloneModuleGraph === null && isAbsolute(baseFilename)) {
      const path = pinned(pathOfSource(baseFilename, name));
      return cloneUtf8(path.asSlice());
    }
    return cloneUtf8(name);
  }

  /**
   * Only valid if `lookup.sourceMap.isExternal()`
   * This has the possibility of invoking a call to the filesystem.
   *
   * This data is freed after printed on the assumption that printing
   * errors to the console are rare (this isnt used for error.stack)
   */
  getSourceCode(baseFilename: Bytes): Utf8Bytes | null {
    const code = this.prefetchedSourceCode;
    if (code === null) {
      const sourceMap = this.sourceMap;
      if (sourceMap === null) return null;
      if (this.mapping.sourceIndex < 0) return null;
      const index = this.mapping.sourceIndex;
      // Standalone module graph source maps are stored (in memory) compressed.
      // They are decompressed on demand.
      const serialized = sourceMap.standaloneModuleGraph;
      if (serialized !== null) {
        if (index >= sourceMap.externalSourceNames.length) return null;
        const code = serialized.sourceFileContents(index);
        if (code === null) return null;
        return { kind: Utf8BytesKind.Borrowed, value: code };
      }
      return null;
    }
    const bytes = Buf.of(code);
    return { kind: Utf8BytesKind.Owned, value: bytes };
  }
}

/** `source` is an entry of the `sources` of the map for `generatedFile`. */
function pathOfSource(generatedFile: Bytes, source: Bytes): GenericPath<Pinned<HeapBackend>> {
  const dir = dirnameOrRoot(generatedFile);
  const path = pinned(GenericPath.resolve([dir, cowDeref_U8s(fromPortableRooted(source))]));
  path.copyTrailingSepFrom(source);
  return path.moved();
}

export class ParseOptions implements Value {
  constructor(
    readonly allowNames: boolean,
    readonly sort: boolean,
  ) {}

  static default(): ParseOptions {
    return new ParseOptions(false, false);
  }
}

const HALF_USIZE: usize = 4;
const SEMICOLON_RUN: Bytes = repeated(ch(";"), 4);

/**
 * Below this input size the scalar loop is used unconditionally; above it,
 * the Highway kernel classifies whole blocks and the scalar loop only
 * handles the tail / anomalies. One block is 16–64 bytes depending on the
 * runtime-dispatched ISA; 128 bytes guarantees at least two full blocks.
 */
const SIMD_THRESHOLD: usize = 128;

export function parse(bytes: Bytes, estimatedMappingCount: usize | null, sourcesCount: i32, options: ParseOptions): ParsedSourceMap {
  const mapping = pinned(List.default());
  // `errdefer mapping.deinit(allocator)` deleted: `List: Drop` and this fn returns no error union.
  if (estimatedMappingCount !== null) mapping.ensureTotalCapacity(estimatedMappingCount);
  let generated: LineColumnOffset = new LineColumnOffset(ORDINAL_START, ORDINAL_START);
  let original: LineColumnOffset = new LineColumnOffset(ORDINAL_START, ORDINAL_START);
  let nameIndex: i32 = 0;
  let sourceIndex: i32 = 0;
  let needsSort: boolean = false;
  let remain = bytes;
  let hasNames: boolean = false;
  if (bytes.length >= SIMD_THRESHOLD && !(BUN_FEATURE_FLAG_DISABLE_SIMD_SOURCEMAP.get() ?? false)) {
    const simd = parseSimd(bytes, mapping, sourcesCount, options);
    if (simd.kind === SimdResultKind.Done) {
      const { resumeAt, state, hasNames: simdHasNames } = simd;
      generated = generated.withLines(ordinalFromZeroBased(state.genLine));
      generated = generated.withColumns(ordinalFromZeroBased(state.genCol));
      original = original.withLines(ordinalFromZeroBased(state.origLine));
      original = original.withColumns(ordinalFromZeroBased(state.origCol));
      sourceIndex = state.srcIdx;
      nameIndex = state.nameIdx;
      needsSort = state.needsSort !== 0;
      hasNames = simdHasNames;
      remain = cut(bytes, resumeAt);
    } else {
      throw new ThrownParseFail(new ParseFail({ kind: ErrorKind.Alloc }));
    }
  }
  while (remain.length > 0) {
    if (remain[0] === ch(";")) {
      generated = generated.withColumns(ORDINAL_START);
      while (startsWith(remain, SEMICOLON_RUN)) {
        generated = generated.withLines(ordinalAddScalar(generated.lines, HALF_USIZE));
        remain = cut(remain, HALF_USIZE);
      }
      while (remain.length > 0 && remain[0] === ch(";")) {
        generated = generated.withLines(ordinalAddScalar(generated.lines, 1));
        remain = cut(remain, 1);
      }
      if (remain.length === 0) break;
    }
    // Read the generated column
    const generatedColumnDelta = vlqDecode(remain, 0);
    if (generatedColumnDelta.start === 0) throw new ThrownParseFail(new ParseFail({ kind: ErrorKind.MissingGeneratedColumnValue }));
    needsSort = needsSort || generatedColumnDelta.value < 0;
    const generatedColumn = (generated.columns + generatedColumnDelta.value) | 0;
    if (generatedColumn < 0) throw new ThrownParseFail(new ParseFail({ kind: ErrorKind.InvalidGeneratedColumnValue }));
    generated = generated.withColumns(ordinalFromZeroBased(generatedColumn));
    remain = cut(remain, generatedColumnDelta.start);
    // According to the specification, it's valid for a mapping to have 1,
    // 4, or 5 variable-length fields. Having one field means there's no
    // original location information, which is pretty useless. Just ignore
    // those entries.
    if (remain.length === 0) break;
    const x = remain[0];
    if (x === ch(",")) {
      remain = cut(remain, 1);
      continue;
    }
    if (x === ch(";")) continue;
    // Read the original source
    const sourceIndexDelta = vlqDecode(remain, 0);
    if (sourceIndexDelta.start === 0) throw new ThrownParseFail(new ParseFail({ kind: ErrorKind.InvalidSourceIndexDelta }));
    sourceIndex = (sourceIndex + sourceIndexDelta.value) | 0;
    if (sourceIndex < 0 || sourceIndex >= sourcesCount) {
      throw new ThrownParseFail(new ParseFail({ kind: ErrorKind.InvalidSourceIndexValue }));
    }
    remain = cut(remain, sourceIndexDelta.start);
    // Read the original line
    const originalLineDelta = vlqDecode(remain, 0);
    if (originalLineDelta.start === 0) throw new ThrownParseFail(new ParseFail({ kind: ErrorKind.MissingOriginalLine }));
    const originalLine = (original.lines + originalLineDelta.value) | 0;
    if (originalLine < 0) throw new ThrownParseFail(new ParseFail({ kind: ErrorKind.InvalidOriginalLineValue }));
    original = original.withLines(ordinalFromZeroBased(originalLine));
    remain = cut(remain, originalLineDelta.start);
    // Read the original column
    const originalColumnDelta = vlqDecode(remain, 0);
    if (originalColumnDelta.start === 0) throw new ThrownParseFail(new ParseFail({ kind: ErrorKind.MissingOriginalColumnValue }));
    const originalColumn = (original.columns + originalColumnDelta.value) | 0;
    if (originalColumn < 0) throw new ThrownParseFail(new ParseFail({ kind: ErrorKind.InvalidOriginalColumnValue }));
    original = original.withColumns(ordinalFromZeroBased(originalColumn));
    remain = cut(remain, originalColumnDelta.start);
    if (remain.length > 0) {
      const x = remain[0];
      if (x === ch(",")) {
        // 4 column, but there's more on this line.
        remain = cut(remain, 1);
      } else if (x !== ch(";")) {
        // 4 column, and there's no more on this line.
        // 5th column: the name
        // Read the name index
        const nameIndexDelta = vlqDecode(remain, 0);
        if (nameIndexDelta.start === 0) throw new ThrownParseFail(new ParseFail({ kind: ErrorKind.InvalidNameIndexDelta }));
        remain = cut(remain, nameIndexDelta.start);
        if (options.allowNames) {
          nameIndex = (nameIndex + nameIndexDelta.value) | 0;
          if (!hasNames) mapping.ensureWithNames();
          hasNames = true;
        }
        if (remain.length > 0) {
          // That's the end of the line.
          const x = remain[0];
          if (x === ch(",")) {
            // There's more on this line.
            remain = cut(remain, 1);
          } else if (x === ch(";")) {
          }
        }
      }
    }
    // `catch |err| bun.handleOom(err)` → panic on OOM; do not silently drop the mapping.
    // Rows before any 5-field segment surface as name_index -1.
    // Without the SIMD pre-pass this happens implicitly: the
    // list is WithoutNames so append discards this field, and
    // find()/ensure_with_names() later fill it with -1 via
    // to_named(). The SIMD pre-pass promotes to WithNames up
    // front when allow_names is true, so this loop's rows must
    // carry -1 explicitly until the first 5-field segment.
    mapping.append(new Mapping(generated, original, sourceIndex, hasNames ? nameIndex : -1));
  }
  if (needsSort && options.sort) sort(mapping);
  const psm = pinned(ParsedSourceMap.default());
  psm.mappings.become(mapping);
  return psm.moved();
}

export const enum SimdResultKind {
  Done,
  OutOfMemory,
}
export type SimdResult =
  | { readonly kind: SimdResultKind.Done; readonly resumeAt: usize; readonly state: ParseMappingsState; readonly hasNames: boolean }
  | { readonly kind: SimdResultKind.OutOfMemory };

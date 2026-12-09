"use on demand";
import { Buf, repeated } from "../../rust/buf.ts";
import { type Bytes, bytesOf, cut, isText, kept, startsWith } from "../../rust/bytes.ts";
import { Ref, caught } from "../../rust/core.ts";
import { Formatter, formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { saturatingSubI32 } from "../../rust/integers.ts";
import { loadedAll } from "../../rust/pointers.ts";
import { beginOnce, endOnce, takeLock } from "../../rust/threads.ts";
import { Vec, only, pinned, roomy } from "../../rust/vec.ts";
import { addressOfElement, bitOf, ch, letters, load32, store32, subarray, u64 } from "dough";
import { ThrownParsersErrorError, stringInitAppendIfNeeded } from "../ahead.ts";
import { jsonValueAsStr } from "../ast/e.ts";
import { DataKind, dataAsENumber } from "../ast/expr.ts";
import { Log, Source, newStoreResetGuard } from "../ast/index.ts";
import { storeRefGet2 } from "../ast/nodes.ts";
import { VLQ, bunBase64Decode, decodeAssumeValid, decodeLen, vlqDecode } from "../base64/index.ts";
import { trimRight } from "../bun-alloc/index.ts";
import { Destination, printTintedTo } from "../bun-core/output.ts";
import {
  Cursor,
  NewCodePointIterator,
  immutableIndexOfNewlineOrNonAscii,
  immutableIndexOfNotChar,
  indexOfCharPos,
  indexOfCharUsize,
  lastIndexOf,
  repeatingAlloc,
} from "../bun-core/string/immutable.ts";
import { type Utf8Bytes, Utf8BytesKind } from "../bun-core/string/index.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import { StringJoiner } from "../bun-core/string/string-joiner.ts";
import {
  ORDINAL_START,
  type Ordinal,
  type StringPointer,
  loadStringPointer,
  newMutex,
  ordinalAdd,
  ordinalAddScalar,
  ordinalFromZeroBased,
} from "../bun-core/util.ts";
import { allocSliceFillDefault_U8 } from "../model/alloc/mimalloc-arena.ts";
import { flush } from "../model/core/output.ts";
import { decompressAlloc } from "../model/zstd.ts";
import { ParsedJson } from "../parsers/json.ts";
import { ErrorKind, type SourcemapErrorError, ThrownSourcemapErrorError } from "./error.ts";
import { ListValueKind, type Mapping, ParseOptions, parse } from "./mapping.ts";
import type { ParsedSourceMap } from "./parsed-source-map.ts";
import { ThrownZstdError, zstdErrorFmt } from "../zstd/index.ts";

export function loadLineColumnOffset(from: Bytes, at: usize): LineColumnOffset {
  return new LineColumnOffset(load32(from, at) | 0, load32(from, at + 4) | 0);
}

function loadHeader(from: Bytes, at: usize): Header {
  return new Header(load32(from, at), load32(from, at + 4));
}

/**
 * Coordinates in source maps are stored using relative offsets for size
 * reasons. When joining together chunks of a source map that were emitted
 * in parallel for different parts of a file, we need to fix up the first
 * segment of each chunk to be relative to the end of the previous chunk.
 */
export class SourceMapState implements Value {
  constructor(
    /**
     * This isn't stored in the source map. It's only used by the bundler to join
     * source map chunks together correctly.
     */
    public generatedLine: i32,
    /** These are stored in the source map in VLQ format. */
    public generatedColumn: i32,
    public sourceIndex: i32,
    public originalLine: i32,
    public originalColumn: i32,
  ) {}

  copy(): SourceMapState {
    return new SourceMapState(this.generatedLine, this.generatedColumn, this.sourceIndex, this.originalLine, this.originalColumn);
  }

  become(this: Pinned<SourceMapState>, other: SourceMapState): void {
    this.generatedLine = other.generatedLine;
    this.generatedColumn = other.generatedColumn;
    this.sourceIndex = other.sourceIndex;
    this.originalLine = other.originalLine;
    this.originalColumn = other.originalColumn;
  }

  static default(): SourceMapState {
    return new SourceMapState(
      /* generatedLine */ 0,
      /* generatedColumn */ 0,
      /* sourceIndex */ 0,
      /* originalLine */ 0,
      /* originalColumn */ 0,
    );
  }
}

/**
 * For some sourcemap loading code, this enum is used as a hint if it should
 * bother loading source code into memory.
 */
export const enum SourceContentHandling {
  NoSourceContents,
  SourceContents,
}

/**
 * For some sourcemap loading code, this enum is used as a hint if we already
 * know if the sourcemap is located on disk or inline in the source code.
 */
export const enum SourceMapLoadHint {
  None,
  IsInlineMap,
  IsExternalMap,
}

/** Dictates what parse_url/parse_json return. */
export const enum ParseUrlResultHintKind {
  MappingsOnly,
  SourceOnly,
  All,
}
export type ParseUrlResultHint =
  | { readonly kind: ParseUrlResultHintKind.MappingsOnly }
  | { readonly kind: ParseUrlResultHintKind.SourceOnly; readonly value: u32 }
  | { readonly kind: ParseUrlResultHintKind.All; readonly line: i32; readonly column: i32; readonly includeNames: boolean };

export class ParseUrl implements Value {
  constructor(
    readonly map: Pinned<ParsedSourceMap> | null,
    readonly mapping: Mapping | null,
    readonly sourceContents: Bytes | null,
  ) {}

  static default(): ParseUrl {
    return new ParseUrl(null, null, null);
  }
}

export class ParseFail implements Value {
  constructor(readonly err: SourcemapErrorError) {}
}

/**
 * The sourcemap spec says line and column offsets are zero-based.
 *
 * `repr(C)` pins the field order to `[lines, columns]` so the SIMD mappings
 * decoder (highway_sourcemap.cpp) can write `[i32; 2]` pairs that are
 * byte-compatible with this struct and bulk-copy them into the
 * `MultiArrayList` column.
 */
export class LineColumnOffset implements Value {
  constructor(
    /** The zero-based line offset */
    readonly lines: Ordinal,
    /** The zero-based column offset */
    readonly columns: Ordinal,
  ) {}

  withLines(value: Ordinal): LineColumnOffset {
    "use inline";
    return new LineColumnOffset(value, this.columns);
  }

  withColumns(value: Ordinal): LineColumnOffset {
    "use inline";
    return new LineColumnOffset(this.lines, value);
  }

  store(to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | (this.lines >>> 0)) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | (this.columns >>> 0)) >>> 0);
  }

  static default(): LineColumnOffset {
    return new LineColumnOffset(ORDINAL_START, ORDINAL_START);
  }

  static comesBefore(a: LineColumnOffset, b: LineColumnOffset): boolean {
    "use inline";
    return a.lines < b.lines || (a.lines === b.lines && a.columns < b.columns);
  }

  advance(input: Bytes): LineColumnOffset {
    let self: LineColumnOffset = this;
    // Instead of mutating `thisPtr` directly, copy the state to the stack and do
    // all the work here, then move it back to the input pointer. When sourcemaps
    // are enabled, this function is extremely hot.
    let this_: LineColumnOffset = self;
    let offset: u32 = 0;
    for (;;) {
      const i = immutableIndexOfNewlineOrNonAscii(input, offset);
      if (i === null) break;
      this_ = this_.withColumns(ordinalAddScalar(this_.columns, (i - offset) | 0));
      const iter = NewCodePointIterator.init(input);
      let cursor: Cursor = new Cursor(i, 0, 0);
      const ref = new Ref<Cursor>(cursor);
      iter.next(ref);
      cursor = ref.value;
      // Given a null byte, cursor.width becomes 0
      // This can lead to integer overflow, crashes, or hangs.
      // https://github.com/oven-sh/bun/issues/10624
      if (cursor.width === 0) {
        this_ = this_.withColumns(ordinalAddScalar(this_.columns, 1));
        offset = (i + 1) >>> 0;
        continue;
      }
      offset = (i + cursor.width) >>> 0;
      if (cursor.c === 13 || cursor.c === 10 || cursor.c === 8232 || cursor.c === 8233) {
        // '\r' | '\n' | U+2028 | U+2029
        // Handle Windows-specific "\r\n" newlines
        if (cursor.c === 13 && input.length > i + 1 && input[i + 1] === 10) {
          this_ = this_.withColumns(ordinalAddScalar(this_.columns, 1));
          continue;
        }
        this_ = this_.withLines(ordinalAddScalar(this_.lines, 1));
        this_ = this_.withColumns(ORDINAL_START);
      } else {
        const c = cursor.c;
        // Mozilla's "source-map" library counts columns using UTF-16 code units
        this_ = this_.withColumns(ordinalAddScalar(this_.columns, c > 0xffff ? 2 : 1));
      }
    }
    const remain = cut(input, offset);
    this_ = this_.withColumns(ordinalAddScalar(this_.columns, remain.length));
    self = this_;
    return self;
  }
}

export function lineColumnOffsetAdd(self: Ref<LineColumnOffset>, b: LineColumnOffset): void {
  if (b.lines === 0) {
    self.value = self.value.withColumns(ordinalAdd(self.value.columns, b.columns));
    return;
  }
  self.value = self.value.withLines(ordinalAdd(self.value.lines, b.lines));
  self.value = self.value.withColumns(b.columns);
}

export function lineColumnOffsetOptionalAdvance(self: LineColumnOffsetOptional, input: Bytes): LineColumnOffsetOptional {
  const v = self;
  if (v.kind === LineColumnOffsetOptionalKind.Null) return self;
  let v2 = v.value;
  v2 = v2.advance(input);
  self = { kind: LineColumnOffsetOptionalKind.Value, value: v2 } as LineColumnOffsetOptional;
  return self;
}

export function lineColumnOffsetOptionalReset(self: LineColumnOffsetOptional): LineColumnOffsetOptional {
  "use inline";
  if (self.kind === LineColumnOffsetOptionalKind.Null) return self;
  self = { kind: LineColumnOffsetOptionalKind.Value, value: LineColumnOffset.default() } as LineColumnOffsetOptional;
  return self;
}

export const enum LineColumnOffsetOptionalKind {
  Null,
  Value,
}
export type LineColumnOffsetOptional =
  | { readonly kind: LineColumnOffsetOptionalKind.Null }
  | { readonly kind: LineColumnOffsetOptionalKind.Value; readonly value: LineColumnOffset };

export class SourceMapShifts implements Value {
  constructor(
    readonly before: LineColumnOffset,
    readonly after: LineColumnOffset,
  ) {}

  withBefore(value: LineColumnOffset): SourceMapShifts {
    "use inline";
    return new SourceMapShifts(value, this.after);
  }

  withAfter(value: LineColumnOffset): SourceMapShifts {
    "use inline";
    return new SourceMapShifts(this.before, value);
  }
}

export class SourceMapPieces implements Value {
  constructor(
    readonly prefix: Inline<Pinned<Buf>>,
    readonly mappings: Inline<Pinned<Buf>>,
    readonly suffix: Inline<Pinned<Buf>>,
  ) {}

  moved(): SourceMapPieces {
    return new SourceMapPieces(this.prefix.moved(), this.mappings.moved(), this.suffix.moved());
  }

  become(this: Pinned<SourceMapPieces>, other: SourceMapPieces): void {
    this.prefix.become(other.prefix);
    this.mappings.become(other.mappings);
    this.suffix.become(other.suffix);
  }

  static default(): SourceMapPieces {
    "use inline";
    return new SourceMapPieces(new Buf(), new Buf(), new Buf());
  }

  static init(): SourceMapPieces {
    return SourceMapPieces.default();
  }

  finalize(this: Pinned<SourceMapPieces>, shifts_: Lasting<SourceMapShifts[]>): Bytes {
    // Nothing to splice: avoid re-joining (and re-allocating) the entire
    // source-map JSON when there are no mappings or suffix to merge in.
    // invalid json
    if (this.mappings.length === 0 && this.suffix.length === 0) return this.prefix.taken().bytes();
    let shifts = shifts_;
    let startOfRun: usize = 0;
    let current: usize = 0;
    let generated = LineColumnOffset.default();
    let prevShiftColumnDelta: i32 = 0;
    // the joiner's node allocator contains string join nodes as well as some vlq encodings
    // it doesnt contain json payloads or source code, so 16kb is probably going to cover
    // most applications.
    const j = StringJoiner.default();
    j.pushStatic(this.prefix.bytes());
    const mappings = this.mappings;
    while (current < mappings.length) {
      if (mappings.room[current] === ch(";")) {
        generated = generated.withLines(ordinalAddScalar(generated.lines, 1));
        generated = generated.withColumns(ORDINAL_START);
        prevShiftColumnDelta = 0;
        current++;
        continue;
      }
      const potentialEndOfRun = current;
      const decodeResult = vlqDecode(mappings.bytes(), current);
      generated = generated.withColumns(ordinalAddScalar(generated.columns, decodeResult.value));
      current = decodeResult.start;
      const potentialStartOfRun = current;
      current = decodeAssumeValid(mappings.bytes(), current).start;
      current = decodeAssumeValid(mappings.bytes(), current).start;
      current = decodeAssumeValid(mappings.bytes(), current).start;
      if (current < mappings.length) {
        const c = mappings.room[current];
        if (c !== ch(",") && c !== ch(";")) current = decodeAssumeValid(mappings.bytes(), current).start;
      }
      if (current < mappings.length && mappings.room[current] === ch(",")) current++;
      // A single mapping can cross multiple shift boundaries when two
      // placeholder substitutions have no mapping between them, so
      // advance to the latest applicable shift before re-encoding.
      let didCrossBoundary: boolean = false;
      while (shifts.length > 1 && LineColumnOffset.comesBefore(shifts[1].before, generated)) {
        shifts = subarray(shifts, 1);
        didCrossBoundary = true;
      }
      if (!didCrossBoundary) continue;
      const shift = shifts[0];
      if (shift.after.lines !== generated.lines) continue;
      j.pushStatic(cut(mappings.room, startOfRun, potentialEndOfRun));
      const shiftColumnDelta = (shift.after.columns - shift.before.columns) | 0;
      const vlqValue = (((decodeResult.value + shiftColumnDelta) | 0) - prevShiftColumnDelta) | 0;
      const encode = VLQ.encode(vlqValue);
      j.pushCloned(encode.slice());
      prevShiftColumnDelta = shiftColumnDelta;
      startOfRun = potentialStartOfRun;
    }
    j.pushStatic(cut(mappings.room, startOfRun, mappings.length));
    const str = j.doneWithEnd(this.suffix.bytes());
    // invalid json
    return str;
  }
}

/** This function is extremely hot. */
export function appendMappingToBuffer(
  buffer: Pinned<MutableString>,
  lastByte: u8,
  prevState: Pinned<SourceMapState>,
  currentState: Pinned<SourceMapState>,
): void {
  const needsComma = lastByte !== 0 && lastByte !== ch(";") && lastByte !== ch('"');
  // Record the generated column (the line is recorded using ';' elsewhere)
  // Record the generated source
  // Record the original line
  // Record the original column
  const vlqs = VLQ.encode(saturatingSubI32(currentState.generatedColumn, prevState.generatedColumn));
  const vlqs2 = VLQ.encode(saturatingSubI32(currentState.sourceIndex, prevState.sourceIndex));
  const vlqs3 = VLQ.encode(saturatingSubI32(currentState.originalLine, prevState.originalLine));
  const vlqs4 = VLQ.encode(saturatingSubI32(currentState.originalColumn, prevState.originalColumn));
  // More than a comma and four of the longest take.
  const start = buffer.list.length;
  buffer.list.add(repeated(ch(","), 32));
  const room = cut(buffer.list.room, start, start + ROOM);
  let len: usize = bitOf(needsComma);
  for (const item of [vlqs, vlqs2, vlqs3, vlqs4] as const) {
    room.set(item.bytes, len);
    len += item.len;
  }
  buffer.list.truncate(start + len);
}

const ROOM: usize = 32;

/** https://github.com/getsentry/rfcs/blob/main/text/0081-sourcemap-debugid.md */
type DebugIDFormatter = u64;

export function debugIDFormatterFmt(self: DebugIDFormatter, f: Formatter): true | null {
  const how = Formatter.with(1761607712, 16, null);
  f.add(`${how.number(self.toString(16).toUpperCase(), "0x")}64756E2164756E21`);
  return true;
}

const SEEN_INVALID: Lasting<boolean[]> = only<boolean>(false);
const PATH: Gc<Ref<Bytes | null>> = new Ref<Bytes | null>(newMutex<Bytes | null>(null));

export function setPath(path: Bytes): void {
  "use inline";
  const buffer = pinned(Buf.of(path));
  takeLock();
  PATH.value = buffer.bytes();
}

export function print(): void {
  if (SEEN_INVALID[0]) return;
  takeLock();
  const note = PATH.value;
  if (note !== null) {
    printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} missing sourcemaps for ${asUtf8(note)}\n`);
    printTintedTo(
      Destination.Stderr,
      c => `${c.blue}note${c.r}${c.d}:${c.r} consider bundling with '--sourcemap' to get unminified traces\n`,
    );
  }
}

/**
 * Following the header bytes:
 * - `sourceFilesCount` × `StringPointer` — file names
 * - `sourceFilesCount` × `StringPointer` — zstd-compressed contents
 * - the `InternalSourceMap` blob, `mapBytesLength` bytes
 * - all the `StringPointer` payload bytes
 */
export class Header implements Value {
  constructor(
    readonly sourceFilesCount: u32,
    readonly mapBytesLength: u32,
  ) {}

  store(to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.sourceFilesCount) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | this.mapBytesLength) >>> 0);
  }
}

export class Parts implements Value {
  constructor(
    readonly fileNames: Lasting<StringPointer[]>,
    readonly compressedFiles: Lasting<StringPointer[]>,
    readonly mappingBlob: Bytes,
  ) {}
}

/** `null` if `bytes` is too short for what the header says. */
export function serializedSourceMapParts(self: Bytes): Parts | null {
  if (self.length < 8) return null;
  const header = loadedAll(self.subarray(0, 8), 8, (from, at) => loadHeader(from, at))[0];
  const table = header.sourceFilesCount * 8;
  if (table > self.length - 8) return null;
  const fileNames = cut(self, 8, 8 + table);
  const rest = cut(self, 8 + table);
  if (table > rest.length) return null;
  const compressedFiles = cut(rest, 0, table);
  const rest2 = cut(rest, table);
  const all = loadedAll(fileNames, 8, (from, at) => loadStringPointer(from, at));
  const compressedFilesLoadedAll = loadedAll(compressedFiles, 8, (from, at) => loadStringPointer(from, at));
  if (header.mapBytesLength > rest2.length) return null;
  return new Parts(all, compressedFilesLoadedAll, cut(rest2, 0, header.mapBytesLength));
}

export function serializedSourceMapGet(self: Bytes, ptr: StringPointer): Bytes | null {
  "use inline";
  if (ptr.offset > self.length) return null;
  const rest = cut(self, ptr.offset);
  return ptr.length <= rest.length ? cut(rest, 0, ptr.length) : null;
}

/**
 * Once loaded, this map stores additional data for keeping track of
 * source code. Held by `ParsedSourceMap.standaloneModuleGraph`.
 */
export class Loaded implements Value {
  constructor(
    readonly map: Bytes,
    readonly compressedFiles: Lasting<StringPointer[]>,
    /**
     * Only decompress source code once! Once a file is decompressed,
     * it is stored here. Decompression failure is recorded as an empty
     * `Vec`, which `sourceFileContents` treats as "no contents".
     */
    readonly decompressedFiles: Lasting<(Pinned<Buf> | null)[]>,
  ) {}

  sourceFileContents(index: usize): Bytes | null {
    if (this.decompressedFiles[index] === null) {
      const turn = beginOnce(addressOfElement(this.decompressedFiles, index));
      try {
        if (this.decompressedFiles[index] === null) {
          this.decompressedFiles[index] = null;
          const f = (): Pinned<Buf> => {
            const compressedFile = serializedSourceMapGet(this.map, this.compressedFiles[index]);
            if (compressedFile === null) return new Buf();
            try {
              return decompressAlloc(compressedFile);
            } catch (e) {
              if (!(e instanceof ThrownZstdError)) throw e;
              const err = e.error;
              printTintedTo(
                Destination.Stderr,
                c => `${c.yellow}warn${c.r}${c.d}:${c.r} Source map decompression error: ${formatted(f => zstdErrorFmt(err, f))}\n`,
              );
              flush();
              return new Buf();
            }
          };
          this.decompressedFiles[index] = f();
        }
      } finally {
        endOnce(turn);
      }
    }
    const decompressed = this.decompressedFiles[index]!;
    if (decompressed.length === 0) return null;
    return decompressed.bytes();
  }
}

/**
 * Parses an inline source map url like `data:application/json,....`
 * Currently does not handle non-inline source maps.
 *
 * `source` must be in UTF-8 and can be freed after this call.
 * The mappings are owned by the global allocator.
 * Temporary allocations are made to the `arena` allocator, which
 * should be an arena allocator (caller is assumed to call `reset`).
 */
export function parseUrl(source: Bytes, hint: ParseUrlResultHint): ParseUrl | ThrownSourcemapErrorError {
  let jsonBytes: Bytes;
  block: {
    block2: {
      if (startsWith(source, DATA_PREFIX) && source.length > DATA_PREFIX.length + 1) {
        // `scopedLog!(SourceMap, ...)` dropped — `SourceMap`
        // names the top-level struct in this module; the debug scope
        // lives in `mapping::SourceMap` and `scopedLog!` only takes a
        // bare ident. Debug-only log; revisit if scopes become path-able.
        const c = source[DATA_PREFIX.length];
        if (c === ch(";")) {
          const after = cut(source, DATA_PREFIX.length + 1);
          const comma = indexOfCharUsize(after, ch(","));
          if (comma === null) break block2;
          if (!isText(cut(after, 0, comma), "base64")) break block2;
          const base64Data = cut(after, comma + 1);
          const len = decodeLen(base64Data);
          const bytes = allocSliceFillDefault_U8(len);
          const decoded = bunBase64Decode(bytes, base64Data);
          if (!decoded.isSuccessful()) return new ThrownSourcemapErrorError({ kind: ErrorKind.InvalidBase64 });
          jsonBytes = cut(bytes, 0, decoded.count);
          break block;
        }
        if (c === ch(",")) {
          jsonBytes = cut(source, DATA_PREFIX.length + 1);
          break block;
        }
        break block2;
      }
    }
    return new ThrownSourcemapErrorError({ kind: ErrorKind.UnsupportedFormat });
  }
  const result = parseJson(jsonBytes, hint);
  if (result instanceof ThrownSourcemapErrorError) return result;
  return result;
}

const DATA_PREFIX: Bytes = bytesOf("data:application/json");

/**
 * Parses a JSON source-map
 *
 * `source` must be in UTF-8 and can be freed after this call.
 * The mappings are owned by the global allocator.
 */
export function parseJson(source: Bytes, hint: ParseUrlResultHint): ParseUrl | ThrownSourcemapErrorError {
  const jsonSrc = pinned(Source.initPathStringString("sourcemap.json", source));
  const log = Log.init();
  // `defer log.deinit()` → Drop
  // the allocator given to the JS parser is not respected for all parts
  // of the parse, so we need to remember to reset the ast store on entry
  // and on every exit path. A source map may be parsed lazily from a thread that never ran the parser (a stack trace
  // remapped from a collector thread's end phase), so make sure this thread has the stores at all.
  newStoreResetGuard();
  const parsed = ParsedJson.parseJson(jsonSrc, log);
  if (parsed instanceof ThrownParsersErrorError) return new ThrownSourcemapErrorError({ kind: ErrorKind.InvalidJSON });
  const json = parsed.root;
  const version = json.get(letters("version"));
  if (version !== null) {
    const n = dataAsENumber(version.data);
    if (!(n !== null && n === 3)) return new ThrownSourcemapErrorError({ kind: ErrorKind.UnsupportedVersion });
  }
  const mappingsStr = json.get(letters("mappings"));
  if (mappingsStr === null) return new ThrownSourcemapErrorError({ kind: ErrorKind.UnsupportedVersion });
  const mappingsVlq = mappingsStr.asUtf8StringLiteral();
  if (mappingsVlq === null) return new ThrownSourcemapErrorError({ kind: ErrorKind.InvalidSourceMap });
  const jsonLetters = json.get(letters("sourcesContent"));
  if (jsonLetters === null) return new ThrownSourcemapErrorError({ kind: ErrorKind.InvalidSourceMap });
  const data = jsonLetters.data;
  if (data.kind !== DataKind.EArrayJSON) return new ThrownSourcemapErrorError({ kind: ErrorKind.InvalidSourceMap });
  const arr = data.value;
  const sourcesContent = storeRefGet2(arr);
  const letters2 = json.get(letters("sources"));
  if (letters2 === null) return new ThrownSourcemapErrorError({ kind: ErrorKind.InvalidSourceMap });
  const data2 = letters2.data;
  if (data2.kind !== DataKind.EArrayJSON) return new ThrownSourcemapErrorError({ kind: ErrorKind.InvalidSourceMap });
  const arr2 = data2.value;
  const sourcesPaths = storeRefGet2(arr2);
  if (sourcesContent.items().length !== sourcesPaths.items().length) {
    return new ThrownSourcemapErrorError({ kind: ErrorKind.InvalidSourceMap });
  }
  const sourceOnly = hint.kind === ParseUrlResultHintKind.SourceOnly;
  // `Vec<Box<[u8]>>` drops automatically on error.
  let sourcePathsSlice: Pinned<Vec<Bytes>> | null;
  if (!sourceOnly) {
    const v = pinned(roomy<Bytes>(sourcesContent.items().length));
    for (const item of sourcesPaths.items()) {
      const s = jsonValueAsStr(item);
      if (s === null) return new ThrownSourcemapErrorError({ kind: ErrorKind.InvalidSourceMap });
      v.push(kept(s));
    }
    sourcePathsSlice = v;
  } else {
    sourcePathsSlice = null;
  }
  let map: Pinned<ParsedSourceMap> | null;
  if (!sourceOnly) {
    const mapData = caught(
      (): Pinned<ParsedSourceMap> =>
        parse(mappingsVlq, null, 0x7fffffff, new ParseOptions(hint.kind === ParseUrlResultHintKind.All && hint.includeNames, true)),
      ThrownParseFail,
    );
    if (mapData instanceof ThrownParseFail) {
      const fail = mapData.error;
      return new ThrownSourcemapErrorError(fail.err);
    }
    if (hint.kind === ParseUrlResultHintKind.All && hint.includeNames) {
      if (mapData.mappings.impl.kind === ListValueKind.WithNames) {
        const names = json.get(letters("names"));
        if (names !== null) {
          const data = names.data;
          if (data.kind === DataKind.EArrayJSON) {
            const arr = data.value;
            const arr2 = storeRefGet2(arr);
            const namesList = pinned(roomy<[u64]>(arr2.items().length));
            const namesBuffer = pinned(new Buf());
            for (const item of arr2.items()) {
              const str = jsonValueAsStr(item);
              if (str === null) return new ThrownSourcemapErrorError({ kind: ErrorKind.InvalidSourceMap });
              namesList.push(stringInitAppendIfNeeded(namesBuffer, str));
            }
          }
        }
      }
    }
    mapData.externalSourceNames.become(sourcePathsSlice!);
    map = mapData;
  } else {
    map = null;
  }
  // errdefer if (map) |m| m.deref(); → Arc drops on `?`
  let foundMapping: Mapping | null;
  let sourceIndex: u32 | null;
  switch (hint.kind) {
    case ParseUrlResultHintKind.SourceOnly: {
      const index = hint.value;
      foundMapping = null;
      sourceIndex = index;
      break;
    }
    case ParseUrlResultHintKind.All: {
      const { line, column } = hint;
      const m = map!.findMapping(ordinalFromZeroBased(line), ordinalFromZeroBased(column));
      if (m === null) {
        foundMapping = null;
        sourceIndex = null;
      } else {
        const idx: u32 | null = m.sourceIndex >= 0 ? m.sourceIndex : null;
        foundMapping = m;
        sourceIndex = idx;
      }
      break;
    }
    case ParseUrlResultHintKind.MappingsOnly:
      foundMapping = null;
      sourceIndex = null;
      break;
  }
  let contentSlice: Bytes | null;
  if (sourceIndex !== null && hint.kind !== ParseUrlResultHintKind.MappingsOnly && sourceIndex < sourcesContent.items().length) {
    const str = jsonValueAsStr(sourcesContent.items()[sourceIndex]);
    if (str === null) contentSlice = null;
    else if (str.length === 0) contentSlice = null;
    else contentSlice = kept(str);
  } else {
    contentSlice = null;
  }
  return new ParseUrl(map, foundMapping, contentSlice);
}

export function appendSourceMapChunk(
  j: Pinned<StringJoiner>,
  prevEndState_: Pinned<SourceMapState>,
  startState_: Pinned<SourceMapState>,
  sourceMap_: Bytes,
): true | ThrownSourcemapErrorError {
  const prevEndState = pinned(prevEndState_.copy());
  const startState = pinned(startState_.copy());
  // Handle line breaks in between this mapping and the previous one
  if (startState.generatedLine !== 0) {
    j.pushOwned(repeatingAlloc(startState.generatedLine, ch(";")));
    prevEndState.generatedColumn = 0;
  }
  // Skip past any leading semicolons, which indicate line breaks
  let sourceMap = sourceMap_;
  const semicolons = immutableIndexOfNotChar(sourceMap, ch(";"));
  if (semicolons !== null) {
    if (semicolons > 0) {
      j.pushStatic(cut(sourceMap, 0, semicolons));
      sourceMap = cut(sourceMap, semicolons);
      prevEndState.generatedColumn = 0;
      startState.generatedColumn = 0;
    }
  }
  // Strip off the first mapping from the buffer. The first mapping should be
  // for the start of the original file (the printer always generates one for
  // the start of the file).
  let i: usize = 0;
  const generatedColumn = decodeAssumeValid(sourceMap, i);
  i = generatedColumn.start;
  const sourceIndex = decodeAssumeValid(sourceMap, i);
  i = sourceIndex.start;
  const originalLine = decodeAssumeValid(sourceMap, i);
  i = originalLine.start;
  const originalColumn = decodeAssumeValid(sourceMap, i);
  i = originalColumn.start;
  sourceMap = cut(sourceMap, i);
  // Rewrite the first mapping to be relative to the end state of the previous
  // chunk. We now know what the end state is because we're in the second pass
  // where all chunks have already been generated.
  startState.sourceIndex = (startState.sourceIndex + sourceIndex.value) | 0;
  startState.generatedColumn = (startState.generatedColumn + generatedColumn.value) | 0;
  startState.originalLine = (startState.originalLine + originalLine.value) | 0;
  startState.originalColumn = (startState.originalColumn + originalColumn.value) | 0;
  const str = MutableString.initEmpty();
  appendMappingToBuffer(str, j.lastByte(), prevEndState, startState);
  j.pushOwned(str.toOwnedSlice());
  // Then append everything after that without modification.
  j.pushStatic(sourceMap);
  return true;
}

/** Always returns UTF-8. */
export function findSourceMappingUrlU8(source: Bytes): Utf8Bytes | null {
  const found = lastIndexOf(source, NEEDLE);
  if (found === null) return null;
  const start = found + NEEDLE.length;
  const end = indexOfCharPos(source, 10, start) ?? source.length;
  const url = trimRight(cut(source, start, end), letters(" \r"));
  return { kind: Utf8BytesKind.Borrowed, value: url };
}

const NEEDLE: Bytes = bytesOf("\n//# sourceMappingURL=");

export class ThrownParseFail {
  constructor(readonly error: ParseFail) {}
}

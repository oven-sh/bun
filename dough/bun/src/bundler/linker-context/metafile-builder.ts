"use on demand";
"use among threads";
import { Buf, orderOfBytes, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, endsWith, isSame, isText, startsWithText, storeWtf8 } from "../../../rust/bytes.ts";
import { Ref, orNull, orderOf } from "../../../rust/core.ts";
import { Formatter, displayed, shownFloat64 } from "../../../rust/formatting.ts";
import { addAsUtf8 } from "../../../rust/highway.ts";
import { fromU32, usizeOf } from "../../../rust/integers.ts";
import { aim, aimed } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, i64, int, latin1, letters, u64, wrapU64 } from "dough";
import { INDEX_RUNTIME, type Index, indexIsValid } from "../../ast/base.ts";
import { FLAGS_IMPORTS_CHUNK, FLAGS_IS_EXTERNAL_WITHOUT_SIDE_EFFECTS } from "../../ast/import-record.ts";
import { ImportKind, importKindLabel } from "../../ast/index.ts";
import { Loader } from "../../ast/loader.ts";
import { ExportsKind } from "../../ast/nodes.ts";
import {
  type SizeFormatter,
  ThrownParseIntError,
  fmtParseF64,
  formatJsonStringUtf8,
  jsonFormatterUTF8OptionsDefault,
  parseHex4,
  parseInt,
  size,
  sizeFormatterOptionsDefault,
} from "../../bun-core/fmt.ts";
import { decodeSurrogatePair, u16IsLead } from "../../bun-core/index.ts";
import { indexOf } from "../../bun-core/string/immutable.ts";
import { StringJoiner } from "../../bun-core/string/string-joiner.ts";
import { multiArrayListItemsExportsKind, multiArrayListItemsImportRecords } from "../bundled-ast.ts";
import {
  type Chunk,
  type ChunkImport,
  ContentKind,
  type IntermediateOutput,
  ReferencePathStyle,
  SourceMapShiftTracking,
  entryPointIsEntryPoint,
  intermediateOutputCode,
} from "../chunk.ts";
import { ErrorKind, ThrownBundlerErrorError, errorFromTrue } from "../error.ts";
import { multiArrayListItemsLoader, multiArrayListItemsSource } from "../graph.ts";
import type { LinkerContext } from "../linker-context.ts";
import { multiArrayListItemsSortedAndFilteredExportAliases } from "../linker-graph.ts";
import { StringHashMap } from "../../collections/array-hash-map.ts";
import { DynamicBitSet } from "../../collections/bit-set.ts";
import { sortSliceBy } from "../../collections/index-sort.ts";
import { vecSlice } from "../../collections/vec-ext.ts";
import { i64TryFromTryFrom, i64TryFromWide, u64Default, vecBoxU8sDefault, vecU8WriteFmt } from "../../common/answers.ts";
import { OfBytes3 } from "../../common/manuals.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import type { Iter } from "../../model/hashbrown/map.ts";
import { basename, isSep } from "../../paths/index.ts";

function fmtSize(bytes: u64): SizeFormatter {
  "use inline";
  return size(usizeOf(bytes), sizeFormatterOptionsDefault());
}

/**
 * Generates the JSON fragment for a single output chunk.
 * Runs after the chunk's output is emitted: "bytes" is only known then.
 */
function generateChunkJson(c: LinkerContext, chunk: Pinned<Chunk>, chunks: Lasting<Pinned<Chunk>[]>): Bytes {
  const json = pinned(new Buf());
  // errdefer json.deinit() — handled by Drop on early return
  const parseGraph = c.bundle.graph;
  const sources = multiArrayListItemsSource(parseGraph.inputFiles);
  // Start chunk entry: "path/to/output.js": {
  if (writeJsonString(json, chunk.finalRelPath) === null) throw new ThrownBundlerErrorError(errorFromTrue(true));
  json.addShort(0x7b203an, 3);
  json.addText('\n      "bytes": ');
  json.addDigits(chunk.finalOutputSize);
  // Write inputs for this output (bytesInOutput is pre-computed during chunk generation)
  json.addText(',\n      "inputs": {');
  let firstChunkInput: boolean = true;
  const chunkKeys = chunk.filesWithPartsInChunk.getKeys();
  const chunkValues = chunk.filesWithPartsInChunk.getValues<usize, Vec<usize>, usize>();
  const count = Math.min(chunkKeys.length, chunkValues.length);
  for (let i = 0; i < count; i++) {
    const fileSourceIndex = chunkKeys[i];
    // Counters are `AtomicUsize` because they're populated by the parallel
    // codegen workers; metafile emission runs strictly after the
    // `each_iter` join in `generateChunksInParallel`, so a relaxed
    // load observes the final value.
    const bytesInOutput = chunkValues[i];
    if (fileSourceIndex >= sources.length) continue;
    if (fileSourceIndex === INDEX_RUNTIME) continue;
    const fileSource = sources[fileSourceIndex];
    if (fileSource.path.text.length === 0) continue;
    const filePath = fileSource.path.pretty;
    if (filePath.length === 0) continue;
    if (!firstChunkInput) json.push(ch(","));
    firstChunkInput = false;
    json.addText("\n        ");
    if (writeJsonString(json, filePath) === null) throw new ThrownBundlerErrorError(errorFromTrue(true));
    json.addText(': {\n          "bytesInOutput": ');
    json.addDigits(bytesInOutput);
    json.addText("\n        }");
  }
  json.addShort(0x7d2020202020200an, 8);
  // Write cross-chunk imports
  json.addText(',\n      "imports": [');
  let firstChunkImport: boolean = true;
  for (const crossImport of vecSlice<Vec<ChunkImport>, ChunkImport>(chunk.crossChunkImports)) {
    // Bounds check to prevent OOB access from corrupted data
    if (crossImport.chunkIndex >= chunks.length) continue;
    if (!firstChunkImport) json.push(ch(","));
    firstChunkImport = false;
    const importedChunk = chunks[crossImport.chunkIndex];
    json.addText('\n        {\n          "path": ');
    if (writeJsonString(json, importedChunk.finalRelPath) === null) throw new ThrownBundlerErrorError(errorFromTrue(true));
    json.addText(',\n          "kind": ');
    if (writeJsonString(json, importKindLabel(crossImport.importKind)) === null) throw new ThrownBundlerErrorError(errorFromTrue(true));
    json.addText("\n        }");
  }
  json.addShort(0x5d2020202020200an, 8);
  // Write exports and entry point if applicable
  // Use sorted_and_filtered_export_aliases for deterministic output and to exclude internal exports
  json.addText(',\n      "exports": [');
  if (entryPointIsEntryPoint(chunk.entryPoint)) {
    const entrySourceIndex = int(chunk.entryPoint & 0xffffffffn);
    // Use sources.len as the authoritative bounds check
    if (entrySourceIndex < sources.length) {
      const sortedExports = multiArrayListItemsSortedAndFilteredExportAliases(c.graph.meta)[entrySourceIndex];
      let firstExport: boolean = true;
      for (const alias of sortedExports.all()) {
        if (!firstExport) json.push(ch(","));
        firstExport = false;
        json.addText("\n        ");
        if (writeJsonString(json, alias) === null) throw new ThrownBundlerErrorError(errorFromTrue(true));
      }
      if (!firstExport) json.addShort(0x2020202020200an, 7);
    }
  }
  json.push(ch("]"));
  // Write entry point path
  if (entryPointIsEntryPoint(chunk.entryPoint)) {
    const entrySourceIndex = int(chunk.entryPoint & 0xffffffffn);
    if (entrySourceIndex < sources.length) {
      const entrySource = sources[entrySourceIndex];
      if (entrySource.path.text.length !== 0 && entrySource.path.pretty.length !== 0) {
        json.addText(',\n      "entryPoint": ');
        if (writeJsonString(json, entrySource.path.pretty) === null) throw new ThrownBundlerErrorError(errorFromTrue(true));
      }
    }
  }
  // Write cssBundle if this JS chunk has associated CSS
  const content = chunk.content;
  if (content.kind === ContentKind.Javascript) {
    const cssChunks = content.value.cssChunks;
    if (cssChunks.length !== 0) {
      // Get the first CSS chunk path
      const cssChunkIndex = cssChunks[0];
      if (cssChunkIndex < chunks.length) {
        const cssChunk = chunks[cssChunkIndex];
        if (cssChunk.finalRelPath.length !== 0) {
          json.addText(',\n      "cssBundle": ');
          if (writeJsonString(json, cssChunk.finalRelPath) === null) throw new ThrownBundlerErrorError(errorFromTrue(true));
        }
      }
    }
  }
  json.addShort(0x7d202020200an, 6);
  return json.bytes();
}

/**
 * Assembles the final metafile JSON.
 * Called after `generateChunksInParallel` has emitted every chunk's output.
 * Chunk references (unique_keys) are resolved to their final output paths.
 * The caller is responsible for freeing the returned slice.
 */
export function generate(c: LinkerContext, chunks: Lasting<Pinned<Chunk>[]>): Bytes {
  // Use StringJoiner so we can use breakOutputIntoPieces to resolve chunk references
  const j = StringJoiner.default();
  // errdefer j.deinit() — handled by Drop
  j.pushStatic(letters('{\n  "inputs": {'));
  // Collect all input files that are reachable
  let firstInput: boolean = true;
  const parseGraph = c.bundle.graph;
  const sources = multiArrayListItemsSource(parseGraph.inputFiles);
  const loaders = multiArrayListItemsLoader(parseGraph.inputFiles);
  const importRecordsList = multiArrayListItemsImportRecords(parseGraph.ast);
  // Iterate through all files in chunks to collect unique source indices
  const seenSources = pinned(DynamicBitSet.initEmpty(sources.length));
  // Mark all files that appear in chunks
  for (const chunk of chunks) {
    for (const sourceIndex of chunk.filesWithPartsInChunk.getKeys()) if (sourceIndex < sources.length) seenSources.set(sourceIndex);
  }
  // ...and live files that contribute no code to any chunk (every part
  // tree-shaken), which esbuild lists too.
  for (const sourceIndex of vecSlice<Vec<Index>, u32>(c.graph.reachableFiles)) {
    if (sourceIndex < sources.length && sourceIndex !== 0 && c.graph.filesLive.isSet(sourceIndex)) seenSources.set(sourceIndex);
  }
  // A split `import()` / `require()` record names its target's chunk
  // (`computeCrossChunkDependencies`); "entryPoint" adds the input.
  const entryOfChunk = pinned(StringHashMap.default2<u32, typeof OfBytes3>(OfBytes3));
  for (const chunk of chunks) {
    if (entryPointIsEntryPoint(chunk.entryPoint) && chunk.uniqueKey.length !== 0)
      entryOfChunk.put<typeof OfBytes3>(chunk.uniqueKey, int(chunk.entryPoint & 0xffffffffn));
  }
  // Write inputs
  let sourceIndex: u32 = 0;
  while (sourceIndex < sources.length) {
    // (defer-style increment moved to end of loop body)
    const si = sourceIndex;
    sourceIndex = (sourceIndex + 1) >>> 0;
    if (!seenSources.isSet(si)) continue;
    // Skip runtime and other special files
    if (si === INDEX_RUNTIME) continue;
    const source = sources[si];
    if (source.path.text.length === 0) continue;
    const path = source.path.pretty;
    if (path.length === 0) continue;
    if (!firstInput) j.pushStatic(letters(","));
    firstInput = false;
    j.pushStatic(letters("\n    "));
    const buf = pinned(new Buf());
    buf.addText(displayed(formatJsonStringUtf8(path, jsonFormatterUTF8OptionsDefault())));
    j.pushOwned(buf.bytes());
    const buf2 = pinned(new Buf());
    buf2.addText(': {\n      "bytes": ');
    buf2.addDigits(cowDeref_U8s(source.contents).length);
    j.pushOwned(buf2.bytes());
    // Write imports
    j.pushStatic(letters(',\n      "imports": ['));
    if (si < importRecordsList.length) {
      const importRecords = importRecordsList[si];
      let firstImport: boolean = true;
      for (const record of importRecords.all()) {
        if (record.kind === ImportKind.Internal) continue;
        if (!firstImport) j.pushStatic(letters(","));
        firstImport = false;
        j.pushStatic(letters('\n        {\n          "path": '));
        // Bundled imports use the target source's pretty path (same string as the
        // "inputs" key). `record.path.text` is unreliable here: dedup can set
        // `sourceIndex` without rewriting the path. Externals/chunk refs fall through.
        let importPath: Bytes;
        block: {
          // Add "with" for import attributes (json, toml, text loaders)
          if (indexIsValid(record.sourceIndex) && record.sourceIndex !== INDEX_RUNTIME) {
            const idx = record.sourceIndex as usize;
            if (idx < sources.length) {
              const pretty = sources[idx].path.pretty;
              if (pretty.length !== 0) {
                importPath = pretty;
                break block;
              }
            }
          }
          importPath = record.path.text;
        }
        const buf3 = pinned(new Buf());
        buf3.addText(displayed(formatJsonStringUtf8(importPath, jsonFormatterUTF8OptionsDefault())));
        j.pushOwned(buf3.bytes());
        j.pushStatic(letters(',\n          "kind": "'));
        j.pushStatic(importKindLabel(record.kind));
        j.pushStatic(letters('"'));
        // Add "original" field if different from path
        if (record.originalPath.length !== 0 && !isSame(record.originalPath, importPath)) {
          j.pushStatic(letters(',\n          "original": '));
          const buf4 = pinned(new Buf());
          buf4.addText(displayed(formatJsonStringUtf8(record.originalPath, jsonFormatterUTF8OptionsDefault())));
          j.pushOwned(buf4.bytes());
        }
        if ((record.flags & FLAGS_IMPORTS_CHUNK) !== 0) {
          const entryPoint = entryOfChunk.inner.get(record.path.text);
          if (entryPoint !== null && entryPoint < sources.length) {
            const entrySource = sources[entryPoint];
            if (entrySource.path.pretty.length !== 0) {
              j.pushStatic(letters(',\n          "entryPoint": '));
              const buf4 = pinned(new Buf());
              if (writeJsonString(buf4, entrySource.path.pretty) === null) throw new ThrownBundlerErrorError(errorFromTrue(true));
              j.pushOwned(buf4.bytes());
            }
          }
        }
        // Add "external": true for external imports
        if ((record.flags & FLAGS_IS_EXTERNAL_WITHOUT_SIDE_EFFECTS) !== 0 || !indexIsValid(record.sourceIndex))
          j.pushStatic(letters(',\n          "external": true'));
        if (indexIsValid(record.sourceIndex) && record.sourceIndex < loaders.length) {
          const loader = loaders[record.sourceIndex];
          let withType: Bytes | null;
          switch (loader) {
            case Loader.Json:
              withType = letters("json");
              break;
            case Loader.Toml:
              withType = letters("toml");
              break;
            case Loader.Text:
              withType = letters("text");
              break;
            default:
              withType = null;
          }
          if (withType !== null) {
            j.pushStatic(letters(',\n          "with": { "type": "'));
            j.pushStatic(withType);
            j.pushStatic(letters('" }'));
          }
        }
        j.pushStatic(letters("\n        }"));
      }
    }
    j.pushStatic(letters("\n      ]"));
    // Write format based on exports_kind (esm vs cjs detection)
    const loader = loaders[si];
    let format: Bytes | null;
    switch (loader) {
      case Loader.Js:
      case Loader.Jsx:
      case Loader.Ts:
      case Loader.Tsx: {
        const exportsKind = multiArrayListItemsExportsKind(c.graph.ast);
        if (si < exportsKind.length) {
          switch (exportsKind[si]) {
            case ExportsKind.Cjs:
            case ExportsKind.EsmWithDynamicFallbackFromCjs:
              format = letters("cjs");
              break;
            case ExportsKind.Esm:
            case ExportsKind.EsmWithDynamicFallback:
              format = letters("esm");
              break;
            default:
              // Unknown format, don't emit
              format = null;
              break;
          }
        } else {
          format = null;
        }
        break;
      }
      case Loader.Json:
        format = letters("json");
        break;
      case Loader.Css:
        format = letters("css");
        break;
      default:
        format = null;
    }
    if (format !== null) {
      j.pushStatic(letters(',\n      "format": "'));
      j.pushStatic(format);
      j.pushStatic(letters('"'));
    }
    j.pushStatic(letters("\n    }"));
  }
  j.pushStatic(letters('\n  },\n  "outputs": {'));
  let firstOutput: boolean = true;
  for (const chunk of chunks) {
    if (chunk.finalRelPath.length === 0) continue;
    if (!firstOutput) j.pushStatic(letters(","));
    firstOutput = false;
    j.pushStatic(letters("\n    "));
    j.pushOwned(generateChunkJson(c, chunk, chunks));
  }
  j.pushStatic(letters("\n  }\n}\n"));
  // If no chunks, there are no chunk references to resolve, so just return the joined string
  if (chunks.length === 0) return j.done();
  // Break output into pieces and resolve chunk references to final paths
  let intermediate = c.breakOutputIntoPieces(true, j, chunks.length);
  // Get final output with all chunk references resolved.
  // `code()` takes the dummy chunk and the full slice as `&`, so pass
  // `&chunks[0]` directly — overlapping shared borrows are fine.
  // no import prefix for metafile
  // no display size
  const ref = new Ref<IntermediateOutput>(intermediate);
  const codeResult = pinned(
    intermediateOutputCode(
      ref,
      null,
      c.bundle,
      c.graph,
      NOTHING,
      chunks[0],
      chunks,
      null,
      ReferencePathStyle.Metafile,
      SourceMapShiftTracking.Disabled,
    ),
  );
  intermediate = ref.value;
  return codeResult.buffer;
}

function writeJsonString(writer: Pinned<Buf>, str: Bytes): true | null {
  "use inline";
  return vecU8WriteFmt(writer, displayed(formatJsonStringUtf8(str, jsonFormatterUTF8OptionsDefault())));
}

const enum JsonValueKind {
  Null,
  Bool,
  Integer,
  /**
   * The metafile only ever reads integers (byte counts), so a float is
   * validated and otherwise ignored.
   */
  Float,
  String,
  Array,
  Object,
}
type JsonValue =
  | { readonly kind: JsonValueKind.Null }
  | { readonly kind: JsonValueKind.Bool; readonly value: boolean }
  | { readonly kind: JsonValueKind.Integer; readonly value: i64 }
  | { readonly kind: JsonValueKind.Float }
  | { readonly kind: JsonValueKind.String; readonly value: Bytes }
  | { readonly kind: JsonValueKind.Array; readonly value: Pinned<Vec<JsonValue>> }
  | { readonly kind: JsonValueKind.Object; readonly value: JsonObject };

class JsonObject implements Value {
  constructor(readonly entries: Pinned<Vec<[Bytes, JsonValue]>>) {}

  static default(): JsonObject {
    return new JsonObject(new Vec<[Bytes, JsonValue]>());
  }

  get(key: Bytes): JsonValue | null {
    const found =
      this.entries.all().find(([k]) => {
        return isSame(k, key);
      }) ?? null;
    const jsonValue = found !== null ? found[1] : null;
    return jsonValue;
  }

  contains(key: Bytes): boolean {
    "use inline";
    return this.entries.all().some(([k]) => {
      return isSame(k, key);
    });
  }

  count(): usize {
    return this.entries.length;
  }
}

class JsonParser implements Value {
  constructor(
    public input: Bytes,
    public pos: usize,
  ) {}

  static parse(input: Bytes): JsonValue | null {
    const p = pinned(new JsonParser(input, 0));
    p.skipWs();
    const jsonValue = p.parseValue();
    if (jsonValue === null) return null;
    p.skipWs();
    if (p.pos !== p.input.length) return null;
    return jsonValue;
  }

  skipWs(this: Pinned<JsonParser>): void {
    while (this.pos < this.input.length) {
      const c = this.input[this.pos];
      if (!(c === 32 || c === 9 || c === 10 || c === 13)) break;
      this.pos++;
    }
  }

  peek(this: Pinned<JsonParser>): u8 | null {
    "use inline";
    const at = this.pos;
    return at < this.input.length ? this.input[at] : null;
  }

  expect(this: Pinned<JsonParser>, c: u8): true | null {
    "use inline";
    if (this.peek() === c) {
      this.pos++;
      return true;
    }
    return null;
  }

  parseValue(this: Pinned<JsonParser>): JsonValue | null {
    const peek = this.peek();
    if (peek === null) return null;
    switch (peek) {
      case ch("{"):
        return this.parseObject();
      case ch("["):
        return this.parseArray();
      case ch('"'): {
        const string2 = this.parseString();
        if (string2 === null) return null;
        return { kind: JsonValueKind.String, value: string2 };
      }
      case ch("t"):
        if (startsWithText(this.input.subarray(this.pos), "true")) {
          this.pos += 4;
          return { kind: JsonValueKind.Bool, value: true };
        }
        return null;
      case ch("f"):
        if (startsWithText(this.input.subarray(this.pos), "false")) {
          this.pos += 5;
          return { kind: JsonValueKind.Bool, value: false };
        }
        return null;
      case ch("n"):
        if (startsWithText(this.input.subarray(this.pos), "null")) {
          this.pos += 4;
          return { kind: JsonValueKind.Null };
        }
        return null;
      case ch("-"):
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"):
      case ch("8"):
      case ch("9"):
        return this.parseNumber();
      default:
        return null;
    }
  }

  parseObject(this: Pinned<JsonParser>): JsonValue | null {
    if (this.expect(ch("{")) === null) return null;
    const obj = JsonObject.default();
    this.skipWs();
    if (this.peek() === ch("}")) {
      this.pos++;
      return { kind: JsonValueKind.Object, value: obj };
    }
    for (;;) {
      this.skipWs();
      const key = this.parseString();
      if (key === null) return null;
      this.skipWs();
      if (this.expect(ch(":")) === null) return null;
      this.skipWs();
      const jsonValue = this.parseValue();
      if (jsonValue === null) return null;
      obj.entries.push([key, jsonValue]);
      this.skipWs();
      const peek = this.peek();
      if (peek !== null && peek === ch(",")) {
        this.pos++;
      } else {
        if (peek !== null && peek === ch("}")) {
          this.pos++;
          return { kind: JsonValueKind.Object, value: obj };
        }
        return null;
      }
    }
  }

  parseArray(this: Pinned<JsonParser>): JsonValue | null {
    if (this.expect(ch("[")) === null) return null;
    const arr = pinned(new Vec<JsonValue>());
    this.skipWs();
    if (this.peek() === ch("]")) {
      this.pos++;
      return { kind: JsonValueKind.Array, value: arr };
    }
    for (;;) {
      this.skipWs();
      const jsonValue = this.parseValue();
      if (jsonValue === null) return null;
      arr.push(jsonValue);
      this.skipWs();
      const peek = this.peek();
      if (peek !== null && peek === ch(",")) {
        this.pos++;
      } else {
        if (peek !== null && peek === ch("]")) {
          this.pos++;
          return { kind: JsonValueKind.Array, value: arr };
        }
        return null;
      }
    }
  }

  parseString(this: Pinned<JsonParser>): Bytes | null {
    if (this.expect(ch('"')) === null) return null;
    const out = pinned(new Buf());
    for (let c: u8 | null = this.peek(); c !== null; c = this.peek()) {
      this.pos++;
      if (c === ch('"')) return out.bytes();
      if (c === ch("\\")) {
        const esc = this.peek();
        if (esc === null) return null;
        this.pos++;
        switch (esc) {
          case ch('"'):
            out.push(ch('"'));
            break;
          case ch("\\"):
            out.push(ch("\\"));
            break;
          case ch("/"):
            out.push(ch("/"));
            break;
          case ch("b"):
            out.push(8);
            break;
          case ch("f"):
            out.push(12);
            break;
          case ch("n"):
            out.push(10);
            break;
          case ch("r"):
            out.push(13);
            break;
          case ch("t"):
            out.push(9);
            break;
          case ch("u"): {
            const hex4 = parseHex4(this.input.subarray(this.pos));
            if (hex4 === null) return null;
            let cp: u32 = hex4;
            this.pos += 4;
            // Handle surrogate pair (cp/lo are \uHHHH-parsed so <=0xFFFF, cast is lossless)
            if (u16IsLead(cp & 0xffff) && startsWithText(this.input.subarray(this.pos), "\\u") && this.pos + 6 <= this.input.length) {
              const lo = parseHex4(this.input.subarray(this.pos + 2));
              if (lo === null) return null;
              const full = decodeSurrogatePair(cp & 0xffff, lo);
              if (full !== null) {
                this.pos += 6;
                cp = full;
              }
            }
            const ch_ = fromU32(cp);
            if (ch_ !== null) {
              const buf = zeros(4);
              const length = storeWtf8(buf, ch_);
              out.addText(latin1(buf.subarray(0, length)));
            } else {
              out.addShort(0xbdbfefn, 3);
            }
            break;
          }
          default:
            return null;
        }
      } else {
        out.push(c);
      }
    }
    return null;
  }

  parseNumber(this: Pinned<JsonParser>): JsonValue | null {
    const start = this.pos;
    if (this.peek() === ch("-")) this.pos++;
    for (;;) {
      const peek = this.peek();
      if (!(peek !== null && peek >= 48 && peek <= 57)) break;
      this.pos++;
    }
    let isFloat: boolean = false;
    if (this.peek() === ch(".")) {
      isFloat = true;
      this.pos++;
      for (;;) {
        const peek = this.peek();
        if (!(peek !== null && peek >= 48 && peek <= 57)) break;
        this.pos++;
      }
    }
    const peek = this.peek();
    if (peek !== null && (peek === 101 || peek === 69)) {
      isFloat = true;
      this.pos++;
      const peek2 = this.peek();
      if (peek2 !== null && (peek2 === 43 || peek2 === 45)) this.pos++;
      for (;;) {
        const peek = this.peek();
        if (!(peek !== null && peek >= 48 && peek <= 57)) break;
        this.pos++;
      }
    }
    const s = this.input.subarray(start, this.pos);
    if (isFloat) {
      if (fmtParseF64(s) === null) return null;
      return { kind: JsonValueKind.Float };
    }
    const result: i64 | null = orNull(() => parseInt<i64>(s, 10, i64TryFromTryFrom, i64TryFromWide), ThrownParseIntError);
    if (result === null) return null;
    return { kind: JsonValueKind.Integer, value: result };
  }
}

class InputFileInfo implements Value {
  constructor(
    public path: Bytes,
    readonly bytesInOutput: u64,
    readonly isNodeModules: boolean,
    public format: Bytes,
  ) {}
}

class ModuleSize implements Value {
  constructor(
    readonly path: Bytes,
    readonly bytes: u64,
  ) {}
}

class ImportedByInfo implements Value {
  constructor(
    readonly path: Bytes,
    readonly count: usize,
  ) {}
}

class PathOnly implements Value {
  constructor(readonly path: Bytes) {}
}

/**
 * The target of an `inputs[..].imports[..]` edge and whether the edge is external.
 * A split `import()` / `require()` has the output chunk in "path" and `"external": true`;
 * its "entryPoint" is the bundled input it loads, so it is reported as that input.
 */
function importTarget(imp: JsonObject): [JsonValue | null, boolean] {
  const entryPoint = imp.get(letters("entryPoint"));
  if (entryPoint !== null) return [entryPoint, false];
  const impLetters = imp.get(letters("path"));
  const letters2 = imp.get(letters("external"));
  return [impLetters, letters2 !== null && letters2.kind === JsonValueKind.Bool && letters2.value];
}

/**
 * Generates a markdown visualization of the module graph from metafile JSON.
 * This is a post-processing step that parses the JSON and produces LLM-friendly output.
 * Designed to help diagnose bundle bloat, dependency chains, and entry point analysis.
 * The caller is responsible for freeing the returned slice.
 */
export function generateMarkdown(metafileJson: Bytes): Bytes {
  const v = JsonParser.parse(metafileJson);
  if (v === null) throw new ThrownBundlerErrorError({ kind: ErrorKind.InvalidJSON });
  const root = v;
  if (root.kind !== JsonValueKind.Object) throw new ThrownBundlerErrorError({ kind: ErrorKind.InvalidJSON });
  const rootObj = root.value;
  const md = pinned(new Buf());
  // errdefer md.deinit() — handled by Drop
  // Get inputs and outputs
  const inputs = rootObj.get(letters("inputs"));
  if (inputs === null) throw new ThrownBundlerErrorError({ kind: ErrorKind.InvalidJSON });
  const outputs = rootObj.get(letters("outputs"));
  if (outputs === null) throw new ThrownBundlerErrorError({ kind: ErrorKind.InvalidJSON });
  if (!(inputs.kind === JsonValueKind.Object && outputs.kind === JsonValueKind.Object)) {
    throw new ThrownBundlerErrorError({ kind: ErrorKind.InvalidJSON });
  }
  const inputsObj = inputs.value;
  const outputsObj = outputs.value;
  // Header
  md.addText("# Bundle Analysis Report\n\n");
  md.addText("This report helps identify bundle size issues, dependency bloat, and optimization opportunities.\n\n");
  // Table of Contents for easy navigation
  md.addText("## Table of Contents\n\n");
  md.addText("- [Quick Summary](#quick-summary)\n");
  md.addText("- [Largest Modules by Output Contribution](#largest-modules-by-output-contribution)\n");
  md.addText("- [Entry Point Analysis](#entry-point-analysis)\n");
  md.addText("- [Dependency Chains](#dependency-chains)\n");
  md.addText("- [Full Module Graph](#full-module-graph)\n");
  md.addText("- [Raw Data for Searching](#raw-data-for-searching)\n\n");
  md.addShort(0xa0a2d2d2dn, 5);
  // ==================== SUMMARY ====================
  md.addText("## Quick Summary\n\n");
  let totalOutputBytes: u64 = 0n;
  let esmCount: u32 = 0;
  let cjsCount: u32 = 0;
  let jsonCount: u32 = 0;
  let externalCount: u32 = 0;
  let nodeModulesCount: u32 = 0;
  let nodeModulesBytes: u64 = 0n;
  // Build a map of module path -> bytesInOutput (bytes contributed to output)
  // This aggregates from all outputs since a module may appear in multiple chunks
  const bytesInOutput = pinned(StringHashMap.default2<u64, typeof OfBytes3>(OfBytes3));
  // First pass through outputs to collect bytesInOutput for each module
  const all = outputsObj.entries.all();
  for (const [k, v] of all) {
    if (v.kind !== JsonValueKind.Object) continue;
    const output = v.value;
    const outputInputs = output.get(letters("inputs"));
    if (outputInputs !== null && outputInputs.kind === JsonValueKind.Object) {
      const oiObj = outputInputs.value;
      const bytess = oiObj.entries.all();
      for (const [k, v] of bytess) {
        if (v.kind === JsonValueKind.Object) {
          const miObj = v.value;
          const bio = miObj.get(letters("bytesInOutput"));
          if (bio !== null && bio.kind === JsonValueKind.Integer) {
            const bioInt = bio.value;
            const bytesVal = wrapU64(bioInt);
            const gop = bytesInOutput.getOrPutVec<u64, u64>(k, u64Default);
            if (gop.foundExisting) {
              const to = gop.valuePtr;
              aim<u64>(to, wrapU64(aimed(to) + bytesVal));
            } else {
              aim<u64>(gop.valuePtr, bytesVal);
            }
          }
        }
      }
    }
  }
  // Build reverse dependency map: who imports each file?
  // Also collect input file data for sorting
  const inputFiles = pinned(new Vec<Pinned<InputFileInfo>>());
  const importedBy = pinned(StringHashMap.default2<Pinned<Vec<Bytes>>, typeof OfBytes3>(OfBytes3));
  // Second pass: collect all input file info and build reverse dependency map
  const bytess = inputsObj.entries.all();
  for (const [k, v] of bytess) {
    const path = k;
    const jsonValue = v;
    if (jsonValue.kind !== JsonValueKind.Object) continue;
    const inputObj = jsonValue.value;
    const isNodeModules = indexOf(path, letters("node_modules")) !== null;
    const moduleBytes = bytesInOutput.inner.get(path) ?? 0n;
    const info = pinned(new InputFileInfo(path, /* bytesInOutput */ moduleBytes, isNodeModules, /* format */ NOTHING));
    if (isNodeModules) {
      nodeModulesBytes = wrapU64(nodeModulesBytes + moduleBytes);
      nodeModulesCount = (nodeModulesCount + 1) >>> 0;
    }
    const format = inputObj.get(letters("format"));
    if (format !== null && format.kind === JsonValueKind.String) {
      const formatStr = format.value;
      info.format = formatStr;
      if (isText(formatStr, "esm")) esmCount = (esmCount + 1) >>> 0;
      else if (isText(formatStr, "cjs")) cjsCount = (cjsCount + 1) >>> 0;
      else if (isText(formatStr, "json")) jsonCount = (jsonCount + 1) >>> 0;
    }
    // Build reverse dependency map
    const imps = inputObj.get(letters("imports"));
    if (imps !== null && imps.kind === JsonValueKind.Array) {
      const impsArr = imps.value;
      for (const imp of impsArr.all()) {
        if (imp.kind === JsonValueKind.Object) {
          const impObj = imp.value;
          const target = importTarget(impObj);
          const [impPath, isExternal] = target;
          if (isExternal) {
            externalCount = (externalCount + 1) >>> 0;
            continue;
          }
          if (impPath !== null && impPath.kind === JsonValueKind.String) {
            const target = impPath.value;
            // Try to find the matching input key for this import
            // The import path may be absolute while input keys are relative
            // Or it may be a relative path like "../utils/logger.js"
            // First, try exact match
            let matchedKey: Bytes | null = null;
            if (inputsObj.contains(target)) {
              matchedKey = target;
            } else {
              // Try matching by basename or suffix
              const bytess = inputsObj.entries.all();
              for (const [k, v] of bytess) {
                // Check if target ends with the input key
                if (endsWith(target, k)) {
                  const before = target.subarray(0, target.length - k.length);
                  if (before.length === 0 || isSep(before[before.length - 1])) {
                    matchedKey = k;
                    break;
                  }
                }
                // Also check if input_key ends with target (for relative paths)
                // e.g., target="../utils/logger.js" might match "src/utils/logger.js"
                if (indexOf(target, letters("..")) !== null) {
                  // This is a relative path, try matching just the filename parts
                  const targetBase = basename(target);
                  const keyBase = basename(k);
                  if (isSame(targetBase, keyBase)) {
                    // Check if paths share common suffix
                    const targetWithoutDots = stripParentRefs(target);
                    if (endsWith(k, targetWithoutDots)) {
                      matchedKey = k;
                      break;
                    }
                  }
                }
              }
            }
            if (matchedKey !== null) {
              const gop = importedBy.getOrPut<typeof OfBytes3>(matchedKey, vecBoxU8sDefault);
              if (!gop.foundExisting) gop.valuePtr.become(new Vec<Bytes>());
              gop.valuePtr.push(path);
            }
          }
        }
      }
    }
    inputFiles.push(info);
  }
  // Count outputs and entry points
  let entryPointCount: u32 = 0;
  let chunkCount: u32 = 0;
  const outputsObjBytess = outputsObj.entries.all();
  for (const [k, v] of outputsObjBytess) {
    if (v.kind === JsonValueKind.Object) {
      const outObj = v.value;
      const bytes = outObj.get(letters("bytes"));
      if (bytes !== null && bytes.kind === JsonValueKind.Integer) {
        const bytesInt = bytes.value;
        totalOutputBytes = wrapU64(totalOutputBytes + wrapU64(bytesInt));
      }
      if (outObj.get(letters("entryPoint")) !== null) entryPointCount = (entryPointCount + 1) >>> 0;
      else chunkCount = (chunkCount + 1) >>> 0;
    }
  }
  // Summary table
  md.addText("| Metric | Value |\n");
  md.addText("|--------|-------|\n");
  const formatter = new Formatter();
  fmtSize(totalOutputBytes).fmt(formatter);
  md.addText("| Total output size | ");
  md.addText(formatter.text);
  md.addShort(0xa7c20n, 3);
  md.addText("| Input modules | ");
  md.addDigits(inputsObj.count());
  md.addShort(0xa7c20n, 3);
  if (entryPointCount > 0) {
    md.addText("| Entry points | ");
    md.addDigits(entryPointCount);
    md.addShort(0xa7c20n, 3);
  }
  if (chunkCount > 0) {
    md.addText("| Code-split chunks | ");
    md.addDigits(chunkCount);
    md.addShort(0xa7c20n, 3);
  }
  if (nodeModulesCount > 0) {
    const formatter = new Formatter();
    fmtSize(nodeModulesBytes).fmt(formatter);
    md.addText("| node_modules contribution | ");
    md.addDigits(nodeModulesCount);
    md.addShort(0x282073656c696620n, 8);
    md.addText(formatter.text);
    md.addShort(0xa7c2029n, 4);
  }
  if (esmCount > 0) {
    md.addText("| ESM modules | ");
    md.addDigits(esmCount);
    md.addShort(0xa7c20n, 3);
  }
  if (cjsCount > 0) {
    md.addText("| CommonJS modules | ");
    md.addDigits(cjsCount);
    md.addShort(0xa7c20n, 3);
  }
  if (jsonCount > 0) {
    md.addText("| JSON files | ");
    md.addDigits(jsonCount);
    md.addShort(0xa7c20n, 3);
  }
  if (externalCount > 0) {
    md.addText("| External imports | ");
    md.addDigits(externalCount);
    md.addShort(0xa7c20n, 3);
  }
  // ==================== LARGEST MODULES (BLOAT ANALYSIS) ====================
  md.addText("\n## Largest Modules by Output Contribution\n\n");
  md.addText("Modules sorted by bytes contributed to the output bundle. Large modules may indicate bloat.\n\n");
  // Sort by bytes_in_output descending
  sortSliceBy(inputFiles.all(), (a, b) => orderOf(b.bytesInOutput, a.bytesInOutput));
  md.addText("| Output Bytes | % of Total | Module | Format |\n");
  md.addText("|--------------|------------|--------|--------|\n");
  const maxToShow = 20;
  const inputFileInfos = inputFiles.all();
  for (let i = 0; i < inputFileInfos.length; i++) {
    const info = inputFileInfos[i];
    if (i >= maxToShow) break;
    if (info.bytesInOutput === 0n) break;
    const pct: number = totalOutputBytes > 0n ? (Number(info.bytesInOutput) / Number(totalOutputBytes)) * 100 : 0;
    const formatter = new Formatter();
    fmtSize(info.bytesInOutput).fmt(formatter);
    const how = Formatter.with(1879048224, null, 1);
    md.addShort(0x207cn, 2);
    md.addText(formatter.text);
    md.addShort(0x207c20n, 3);
    md.addText(how.number(shownFloat64(pct, how.precision)));
    md.addShort(0x60207c2025n, 5);
    addAsUtf8(md, info.path);
    md.addShort(0x207c2060n, 4);
    addAsUtf8(md, info.format.length !== 0 ? info.format : letters("-"));
    md.addShort(0xa7c20n, 3);
  }
  // Count remaining modules with non-zero contribution
  let remainingCount: usize = 0;
  if (inputFiles.length > maxToShow) {
    for (let i = maxToShow; i < inputFiles.length; i++) {
      const info = inputFiles.room[i];
      if (info.bytesInOutput > 0n) remainingCount++;
    }
  }
  if (remainingCount > 0) {
    md.addText("\n*...and ");
    md.addDigits(remainingCount);
    md.addText(" more modules with output contribution*\n");
  }
  // ==================== ENTRY POINT ANALYSIS ====================
  md.addText("\n## Entry Point Analysis\n\n");
  md.addText("Each entry point and the total code it loads (including shared chunks).\n\n");
  const bytess2 = outputsObj.entries.all();
  for (const [k, v] of bytess2) {
    const outputPath = k;
    const jsonValue = v;
    if (jsonValue.kind !== JsonValueKind.Object) continue;
    const output = jsonValue.value;
    const entryPoint = output.get(letters("entryPoint"));
    if (entryPoint === null) continue;
    if (entryPoint.kind !== JsonValueKind.String) continue;
    const entryPointStr = entryPoint.value;
    md.addText("### Entry: `");
    addAsUtf8(md, entryPointStr);
    md.addShort(0xa0a60n, 3);
    // Output file info
    md.addText("**Output file**: `");
    addAsUtf8(md, outputPath);
    md.addShort(0xa60n, 2);
    const bytes = output.get(letters("bytes"));
    if (bytes !== null && bytes.kind === JsonValueKind.Integer) {
      const bytesInt = bytes.value;
      const formatter = new Formatter();
      fmtSize(wrapU64(bytesInt)).fmt(formatter);
      md.addText("**Bundle size**: ");
      md.addText(formatter.text);
      md.push(10);
    }
    // CSS bundle
    const cssBundle = output.get(letters("cssBundle"));
    if (cssBundle !== null) {
      if (cssBundle.kind === JsonValueKind.String) {
        const cssStr = cssBundle.value;
        md.addText("**CSS bundle**: `");
        addAsUtf8(md, cssStr);
        md.addShort(0xa60n, 2);
      }
    }
    // Exports
    const exports: JsonValue | null = output.get(letters("exports"));
    if (exports !== null && exports.kind === JsonValueKind.Array) {
      const exportsArr = exports.value;
      if (exportsArr.length !== 0) {
        md.addText("**Exports**: ");
        let first: boolean = true;
        const maxExports = 10;
        const jsonValues: Lasting<JsonValue[]> = exportsArr.all();
        for (let i = 0; i < jsonValues.length; i++) {
          const exp = jsonValues[i];
          if (i >= maxExports) {
            md.addShort(0x2b2e2e2e20n, 5);
            md.addDigits(exportsArr.length - maxExports);
            md.addShort(0x65726f6d20n, 5);
            // Skip modules with no output contribution
            break;
          }
          if (exp.kind === JsonValueKind.String) {
            const expStr = exp.value;
            if (!first) md.addShort(0x202cn, 2);
            first = false;
            md.push(96);
            addAsUtf8(md, expStr);
            md.push(96);
          }
        }
        md.push(ch("\n"));
      }
    }
    // Chunk dependencies
    const chunkImports: JsonValue | null = output.get(letters("imports"));
    if (chunkImports !== null && chunkImports.kind === JsonValueKind.Array) {
      const ciArr = chunkImports.value;
      if (ciArr.length !== 0) {
        md.addText("\n**Loads these chunks** (code-splitting):\n");
        for (const imp of ciArr.all()) {
          if (imp.kind === JsonValueKind.Object) {
            const impObj = imp.value;
            const path: JsonValue | null = impObj.get(letters("path"));
            if (path === null) continue;
            const kind: JsonValue | null = impObj.get(letters("kind"));
            if (kind === null) continue;
            if (path.kind === JsonValueKind.String && kind.kind === JsonValueKind.String) {
              const pathStr = path.value;
              const kindStr = kind.value;
              // Try to get chunk size
              const chunk: JsonValue | null = outputsObj.get(pathStr);
              if (chunk !== null && chunk.kind === JsonValueKind.Object) {
                const chunkObj = chunk.value;
                const bytes: JsonValue | null = chunkObj.get(letters("bytes"));
                if (bytes !== null && bytes.kind === JsonValueKind.Integer) {
                  const bytesInt = bytes.value;
                  const formatter = new Formatter();
                  fmtSize(wrapU64(bytesInt)).fmt(formatter);
                  md.addShort(0x60202dn, 3);
                  addAsUtf8(md, pathStr);
                  md.addShort(0x282060n, 3);
                  md.addText(formatter.text);
                  md.addShort(0x202cn, 2);
                  addAsUtf8(md, kindStr);
                  md.addShort(0xa29n, 2);
                  continue;
                }
              }
              md.addShort(0x60202dn, 3);
              addAsUtf8(md, pathStr);
              md.addShort(0x282060n, 3);
              addAsUtf8(md, kindStr);
              md.addShort(0xa29n, 2);
            }
          }
        }
      }
    }
    // Modules bundled into this entry
    const outputInputs: JsonValue | null = output.get(letters("inputs"));
    if (outputInputs !== null && outputInputs.kind === JsonValueKind.Object) {
      const oiObj = outputInputs.value;
      if (oiObj.count() > 0) {
        md.addText("\n**Bundled modules** (sorted by contribution):\n\n");
        md.addText("| Bytes | Module |\n");
        md.addText("|-------|--------|\n");
        // Collect and sort by size
        const moduleSizes = pinned(new Vec<ModuleSize>());
        const bytess: Lasting<[Bytes, JsonValue][]> = oiObj.entries.all();
        for (const [k, v] of bytess) {
          if (v.kind === JsonValueKind.Object) {
            const miObj = v.value;
            const bio: JsonValue | null = miObj.get(letters("bytesInOutput"));
            if (bio !== null && bio.kind === JsonValueKind.Integer) {
              const bioInt = bio.value;
              moduleSizes.push(new ModuleSize(k, wrapU64(bioInt)));
            }
          }
        }
        sortSliceBy(moduleSizes.all(), (a: ModuleSize, b: ModuleSize): int => orderOf(b.bytes, a.bytes));
        const maxModules = 15;
        const moduleSizes2: Lasting<ModuleSize[]> = moduleSizes.all();
        for (let i = 0; i < moduleSizes2.length; i++) {
          const ms = moduleSizes2[i];
          if (i >= maxModules) break;
          const formatter = new Formatter();
          fmtSize(ms.bytes).fmt(formatter);
          md.addShort(0x207cn, 2);
          md.addText(formatter.text);
          md.addShort(0x60207c20n, 4);
          addAsUtf8(md, ms.path);
          md.addShort(0xa7c2060n, 4);
        }
        if (moduleSizes.length > maxModules) {
          md.addText("\n*...and ");
          md.addDigits(moduleSizes.length - maxModules);
          md.addText(" more modules*\n");
        }
      }
    }
    md.push(ch("\n"));
  }
  // ==================== DEPENDENCY CHAINS (WHY IS THIS INCLUDED?) ====================
  md.addText("## Dependency Chains\n\n");
  md.addText("For each module, shows what files import it. Use this to understand why a module is included.\n\n");
  // Show modules that are imported by many files (potential optimization targets)
  const highlyImported = pinned(new Vec<ImportedByInfo>());
  const iterator: Pinned<Iter<Bytes, Pinned<Vec<Bytes>>>> = importedBy.inner.iter();
  for (let next: [Bytes, Pinned<Vec<Bytes>>] | null = iterator.next(); next !== null; next = iterator.next()) {
    const key: Bytes = next[0];
    highlyImported.push(new ImportedByInfo(key, next[1].length));
  }
  sortSliceBy(highlyImported.all(), (a: ImportedByInfo, b: ImportedByInfo): int => orderOf(b.count, a.count));
  // Show most commonly imported modules
  if (highlyImported.length !== 0) {
    md.addText("### Most Commonly Imported Modules\n\n");
    md.addText("Modules imported by many files. Extracting these to shared chunks may help.\n\n");
    md.addText("| Import Count | Module | Imported By |\n");
    md.addText("|--------------|--------|-------------|\n");
    const maxCommon = 15;
    const importedByInfos: Lasting<ImportedByInfo[]> = highlyImported.all();
    for (let i = 0; i < importedByInfos.length; i++) {
      const hi = importedByInfos[i];
      if (i >= maxCommon) break;
      if (hi.count < 2) break;
      md.addShort(0x207cn, 2);
      md.addDigits(hi.count);
      md.addShort(0x60207c20n, 4);
      addAsUtf8(md, hi.path);
      md.addShort(0x207c2060n, 4);
      // Show first few importers
      const importers: Pinned<Vec<Bytes>> | null = importedBy.inner.get(hi.path);
      if (importers !== null) {
        const maxImporters = 3;
        const bytess: Lasting<Bytes[]> = importers.all();
        for (let j = 0; j < bytess.length; j++) {
          const importer = bytess[j];
          if (j >= maxImporters) {
            md.push(43);
            md.addDigits(importers.length - maxImporters);
            md.addShort(0x65726f6d20n, 5);
            // Only show if imported by 2+ files
            break;
          }
          if (j > 0) md.addShort(0x202cn, 2);
          md.push(96);
          addAsUtf8(md, importer);
          md.push(96);
        }
      }
      md.addShort(0xa7c20n, 3);
    }
  }
  // ==================== FULL MODULE GRAPH ====================
  md.addText("\n## Full Module Graph\n\n");
  md.addText("Complete dependency information for each module.\n\n");
  // Sort inputs alphabetically for easier navigation
  const sortedPaths = pinned(new Vec<PathOnly>());
  const inputsObjBytess: Lasting<[Bytes, JsonValue][]> = inputsObj.entries.all();
  for (const [k, v] of inputsObjBytess) {
    sortedPaths.push(new PathOnly(k));
  }
  sortSliceBy(sortedPaths.all(), (a: PathOnly, b: PathOnly): int => orderOfBytes(a.path, b.path));
  for (const sp of sortedPaths.all()) {
    const inputPath = sp.path;
    const input: JsonValue | null = inputsObj.get(inputPath);
    if (input === null) continue;
    if (input.kind !== JsonValueKind.Object) continue;
    const inputObj = input.value;
    md.addShort(0x6020232323n, 5);
    addAsUtf8(md, inputPath);
    md.addShort(0xa0a60n, 3);
    // Show bytes contributed to output
    const contrib: u64 | null = bytesInOutput.inner.get(inputPath);
    if (contrib !== null && contrib > 0n) {
      const formatter = new Formatter();
      fmtSize(contrib).fmt(formatter);
      md.addText("- **Output contribution**: ");
      md.addText(formatter.text);
      md.push(10);
    }
    const format: JsonValue | null = inputObj.get(letters("format"));
    if (format !== null && format.kind === JsonValueKind.String) {
      const formatStr = format.value;
      md.addText("- **Format**: ");
      addAsUtf8(md, formatStr);
      md.push(10);
    }
    // Who imports this file?
    const importers: Pinned<Vec<Bytes>> | null = importedBy.inner.get(inputPath);
    if (importers !== null) {
      md.addText("- **Imported by** (");
      md.addDigits(importers.length);
      md.addShort(0x3a2973656c696620n, 8);
      if (importers.length <= 5) {
        for (const importer of importers.all()) {
          md.addShort(0x6020n, 2);
          addAsUtf8(md, importer);
          md.push(96);
        }
      } else {
        for (let i = 0; i < 5; i++) {
          const importer = importers.room[i];
          md.addShort(0x6020n, 2);
          addAsUtf8(md, importer);
          md.push(96);
        }
        md.addShort(0x2b20n, 2);
        md.addDigits(importers.length - 5);
        md.addShort(0x65726f6d20n, 5);
      }
      md.push(ch("\n"));
    } else {
      // This is likely an entry point
      md.addText("- **Imported by**: (entry point or orphan)\n");
    }
    // What does this file import?
    const imps: JsonValue | null = inputObj.get(letters("imports"));
    if (imps !== null) {
      if (imps.kind === JsonValueKind.Array) {
        const impsArr = imps.value;
        if (impsArr.length !== 0) {
          md.addText("- **Imports**:\n");
          for (const imp of impsArr.all()) {
            if (imp.kind === JsonValueKind.Object) {
              const impObj = imp.value;
              const target: [JsonValue | null, boolean] = importTarget(impObj);
              const path: JsonValue | null = target[0];
              const isExternal = target[1];
              if (path === null) continue;
              const kind: JsonValue | null = impObj.get(letters("kind"));
              if (kind === null) continue;
              if (!(path.kind === JsonValueKind.String && kind.kind === JsonValueKind.String)) continue;
              const pathStr = path.value;
              const kindStr = kind.value;
              const orig: JsonValue | null = impObj.get(letters("original"));
              const original: Bytes | null = orig !== null && orig.kind === JsonValueKind.String ? orig.value : null;
              // Get output contribution of imported file if available
              const importedContrib: u64 | null = !isExternal ? bytesInOutput.inner.get(pathStr) : null;
              if (isExternal) {
                if (original !== null) {
                  md.addShort(0x60202d2020n, 5);
                  addAsUtf8(md, pathStr);
                  md.addShort(0x282060n, 3);
                  addAsUtf8(md, kindStr);
                  md.addText(", **external**, specifier: `");
                  addAsUtf8(md, original);
                  md.addShort(0xa2960n, 3);
                } else {
                  md.addShort(0x60202d2020n, 5);
                  addAsUtf8(md, pathStr);
                  md.addShort(0x282060n, 3);
                  addAsUtf8(md, kindStr);
                  md.addText(", **external**)\n");
                }
              } else if (importedContrib !== null) {
                if (importedContrib > 0n) {
                  if (original !== null) {
                    const formatter = new Formatter();
                    fmtSize(importedContrib).fmt(formatter);
                    md.addShort(0x60202d2020n, 5);
                    addAsUtf8(md, pathStr);
                    md.addShort(0x282060n, 3);
                    addAsUtf8(md, kindStr);
                    md.addText(", contributes ");
                    md.addText(formatter.text);
                    md.addText(", specifier: `");
                    addAsUtf8(md, original);
                    md.addShort(0xa2960n, 3);
                  } else {
                    const formatter = new Formatter();
                    fmtSize(importedContrib).fmt(formatter);
                    md.addShort(0x60202d2020n, 5);
                    addAsUtf8(md, pathStr);
                    md.addShort(0x282060n, 3);
                    addAsUtf8(md, kindStr);
                    md.addText(", contributes ");
                    md.addText(formatter.text);
                    md.addShort(0xa29n, 2);
                  }
                } else if (original !== null) {
                  md.addShort(0x60202d2020n, 5);
                  addAsUtf8(md, pathStr);
                  md.addShort(0x282060n, 3);
                  addAsUtf8(md, kindStr);
                  md.addText(", specifier: `");
                  addAsUtf8(md, original);
                  md.addShort(0xa2960n, 3);
                } else {
                  md.addShort(0x60202d2020n, 5);
                  addAsUtf8(md, pathStr);
                  md.addShort(0x282060n, 3);
                  addAsUtf8(md, kindStr);
                  md.addShort(0xa29n, 2);
                }
              } else if (original !== null) {
                md.addShort(0x60202d2020n, 5);
                addAsUtf8(md, pathStr);
                md.addShort(0x282060n, 3);
                addAsUtf8(md, kindStr);
                md.addText(", specifier: `");
                addAsUtf8(md, original);
                md.addShort(0xa2960n, 3);
              } else {
                md.addShort(0x60202d2020n, 5);
                addAsUtf8(md, pathStr);
                md.addShort(0x282060n, 3);
                addAsUtf8(md, kindStr);
                md.addShort(0xa29n, 2);
              }
              // Show import attributes if present
              const with_: JsonValue | null = impObj.get(letters("with"));
              if (with_ !== null) {
                if (with_.kind === JsonValueKind.Object) {
                  const withObj = with_.value;
                  const typeVal: JsonValue | null = withObj.get(letters("type"));
                  if (typeVal !== null) {
                    if (typeVal.kind === JsonValueKind.String) {
                      const typeStr = typeVal.value;
                      md.addText("    - with type: `");
                      addAsUtf8(md, typeStr);
                      md.addShort(0xa60n, 2);
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    md.push(ch("\n"));
  }
  // ==================== RAW DATA FOR SEARCHING ====================
  md.addText("## Raw Data for Searching\n\n");
  md.addText("This section contains raw, grep-friendly data. Use these patterns:\n");
  md.addText("- `[MODULE:` - Find all modules\n");
  md.addText("- `[OUTPUT_BYTES:` - Find output contribution for each module\n");
  md.addText("- `[IMPORT:` - Find all import relationships\n");
  md.addText("- `[IMPORTED_BY:` - Find reverse dependencies\n");
  md.addText("- `[ENTRY:` - Find entry points\n");
  md.addText("- `[EXTERNAL:` - Find external imports\n");
  md.addText("- `[NODE_MODULES:` - Find node_modules files\n\n");
  // All modules with output contribution
  md.addText("### All Modules\n\n");
  md.addShort(0xa606060n, 4);
  for (const info of inputFiles.all()) {
    md.addText("[MODULE: ");
    addAsUtf8(md, info.path);
    md.addShort(0xa5dn, 2);
    if (info.bytesInOutput > 0n) {
      md.addText("[OUTPUT_BYTES: ");
      addAsUtf8(md, info.path);
      md.addShort(0x203d20n, 3);
      md.addText(String(info.bytesInOutput));
      md.addShort(0xa5d736574796220n, 8);
    }
    if (info.format.length !== 0) {
      md.addText("[FORMAT: ");
      addAsUtf8(md, info.path);
      md.addShort(0x203d20n, 3);
      addAsUtf8(md, info.format);
      md.addShort(0xa5dn, 2);
    }
    if (info.isNodeModules) {
      md.addText("[NODE_MODULES: ");
      addAsUtf8(md, info.path);
      md.addShort(0xa5dn, 2);
    }
  }
  md.addShort(0xa0a606060n, 5);
  // All import relationships
  md.addText("### All Imports\n\n");
  md.addShort(0xa606060n, 4);
  const bytess3 = inputsObj.entries.all();
  for (const [k, v] of bytess3) {
    if (v.kind !== JsonValueKind.Object) continue;
    const input2Obj = v.value;
    const imps = input2Obj.get(letters("imports"));
    if (imps !== null && imps.kind === JsonValueKind.Array) {
      const impsArr = imps.value;
      for (const imp of impsArr.all()) {
        if (imp.kind === JsonValueKind.Object) {
          const impObj = imp.value;
          const [impPath, isExt] = importTarget(impObj);
          if (impPath !== null && impPath.kind === JsonValueKind.String) {
            const impPathStr = impPath.value;
            if (isExt) {
              md.addText("[EXTERNAL: ");
              addAsUtf8(md, k);
              md.addText(" imports ");
              addAsUtf8(md, impPathStr);
              md.addShort(0xa5dn, 2);
            } else {
              md.addText("[IMPORT: ");
              addAsUtf8(md, k);
              md.addShort(0x203e2d20n, 4);
              addAsUtf8(md, impPathStr);
              md.addShort(0xa5dn, 2);
            }
          }
        }
      }
    }
  }
  md.addShort(0xa0a606060n, 5);
  // All reverse dependencies (imported by)
  md.addText("### Reverse Dependencies (Imported By)\n\n");
  md.addShort(0xa606060n, 4);
  const importedByIterator = pinned(importedBy.inner.iter());
  for (let next = importedByIterator.next(); next !== null; next = importedByIterator.next()) {
    const [target, importers] = next;
    for (const importer of importers.all()) {
      md.addText("[IMPORTED_BY: ");
      addAsUtf8(md, target);
      md.addShort(0x202d3c20n, 4);
      addAsUtf8(md, importer);
      md.addShort(0xa5dn, 2);
    }
  }
  md.addShort(0xa0a606060n, 5);
  // Entry points
  md.addText("### Entry Points\n\n");
  md.addShort(0xa606060n, 4);
  const bytess4 = outputsObj.entries.all();
  for (const [k, v] of bytess4) {
    if (v.kind !== JsonValueKind.Object) continue;
    const output2Obj = v.value;
    const ep = output2Obj.get(letters("entryPoint"));
    if (ep !== null && ep.kind === JsonValueKind.String) {
      const epStr = ep.value;
      let size: u64 = 0n;
      const bytes = output2Obj.get(letters("bytes"));
      if (bytes !== null && bytes.kind === JsonValueKind.Integer) {
        const bytesInt = bytes.value;
        size = wrapU64(bytesInt);
      }
      md.addShort(0x203a5952544e455bn, 8);
      addAsUtf8(md, epStr);
      md.addShort(0x203e2d20n, 4);
      addAsUtf8(md, k);
      md.addShort(0x2820n, 2);
      md.addText(String(size));
      md.addText(" bytes)]\n");
    }
  }
  md.addShort(0xa0a606060n, 5);
  // node_modules summary
  if (nodeModulesCount > 0) {
    md.addText("### node_modules Summary\n\n");
    md.addShort(0xa606060n, 4);
    for (const info of inputFiles.all()) {
      if (info.isNodeModules && info.bytesInOutput > 0n) {
        md.addText("[NODE_MODULES: ");
        addAsUtf8(md, info.path);
        md.addText(" (contributes ");
        md.addText(String(info.bytesInOutput));
        md.addText(" bytes)]\n");
      }
    }
    md.addShort(0xa606060n, 4);
  }
  return md.bytes();
}

/**
 * Strips leading "../" sequences from a relative path.
 * e.g., "../utils/logger.js" -> "utils/logger.js"
 */
function stripParentRefs(path: Bytes): Bytes {
  "use inline";
  let result = path;
  while (result.length >= 3 && startsWithText(result, "../")) result = result.subarray(3);
  // Also handle ./ prefix
  while (result.length >= 2 && startsWithText(result, "./")) result = result.subarray(2);
  return result;
}

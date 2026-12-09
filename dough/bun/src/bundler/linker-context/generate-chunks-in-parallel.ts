"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isText, kept, startsWith } from "../../../rust/bytes.ts";
import { Ref, failureOf, orderOf, unfailing, unreachable } from "../../../rust/core.ts";
import { displayed } from "../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../rust/highway.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { type One, ToRef, aim, aimed, oneOf } from "../../../rust/pointers.ts";
import { Vec, filled, madeTimes, mappedList, pinned, roomy, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { int, letters, subarray, swap } from "dough";
import { INDEX_INVALID, INDEX_RUNTIME, indexIsValid } from "../../ast/base.ts";
import { Tag } from "../../ast/import-record.ts";
import { Data, Kind0, LOC_EMPTY, type Log, MetadataKind, Msg, type Source, importKindCanBeLazyChunk } from "../../ast/index.ts";
import { Loader } from "../../ast/loader.ts";
import type { Scope } from "../../ast/scope.ts";
import { Target, targetIsBun as targetTargetIsBun } from "../../ast/target.ts";
import { encodeAppend, encodeLen } from "../../base64/index.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { Destination, printTintedTo } from "../../bun-core/output.ts";
import { hasPrefix, immutableConcat, indexOf } from "../../bun-core/string/immutable.ts";
import { CoreString, utf8BytesSlice } from "../../bun-core/string/index.ts";
import { fdCwd, genericIndexInit, zBoxAsBytes, zBoxAsZstr, zBoxFromBytes } from "../../bun-core/util.ts";
import { ModuleInfoSlotTableBuilder } from "../analyze-transpiled-module.ts";
import {
  BytecodeLinkEncoderHandle,
  type CompileResult,
  CompileResultKind,
  Side,
  compileResultDefault,
  compileResultSourceIndex,
  generateInternalModuleBytecode,
  generateInternalModuleBytecodeFromSource,
} from "../bundle-v2.ts";
import { multiArrayListItemsImportRecords } from "../bundled-ast.ts";
import { type Named, NamedKind, namesOfAll, namesOut as bytecodeOrderNamesOut, payloadFile, writeNamesOf } from "../bytecode-order.ts";
import {
  type Chunk,
  ChunkRenamerKind,
  type CodeResult,
  type Content,
  ContentKind,
  FLAGS_IS_EXECUTABLE,
  type IntermediateOutput,
  ReferencePathStyle,
  SourceMapShiftTracking,
  contentLoader,
  contentSourcemap,
  entryPointEntryPointId,
  entryPointIsEntryPoint,
  intermediateOutputCodeStandalone,
  intermediateOutputCode_MutUsize,
  intermediateOutputDefault,
  referencePathStyleForChunk,
  sourceMapShiftTrackingForSourceMap,
} from "../chunk.ts";
import { ErrorKind as BundlerErrorErrorKind, ThrownBundlerErrorError, errorFrom, errorName as bundlerErrorErrorName } from "../error.ts";
import { multiArrayListItemsLoader, multiArrayListItemsSource } from "../graph.ts";
import { EXTENSION, OutputKind, cheapPrefixNormalizer, frame } from "../index.ts";
import { GenerateChunkCtx, LinkerContext, linkerContextGenerateChunk } from "../linker-context.ts";
import { applyToClauses, assignMinified, assignUnminified } from "./cross-chunk-names.ts";
import { generateCompileResultForCssChunk, nestExternalImports } from "./generate-compile-result-for-css-chunk.ts";
import { generateCompileResultForHtmlChunk } from "./generate-compile-result-for-html-chunk.ts";
import { generateCompileResultForJsChunk } from "./generate-compile-result-for-jschunk.ts";
import { OutputFileList } from "./output-file-list-builder.ts";
import { ThrownOutputFileListError } from "./records.ts";
import { type NestedRenameTask, logRenamerTables, nestedRenameTasks, renamerRows, runNestedRenameTask } from "./rename-symbols-in-chunk.ts";
import { type Frame, StaticRouteVisitor } from "./static-route-visitor.ts";
import { writeOutputFilesToDisk } from "./write-output-files-to-disk.ts";
import {
  Kind,
  multiArrayListItemsEntryPointKind,
  multiArrayListItemsLineOffsetTableMut,
  multiArrayListItemsQuotedSourceContentsMut,
} from "../linker-graph.ts";
import { SourceMapOption, compileModeIsExecutable, compileModeIsStandaloneHtml, pathTemplateHashLen } from "../options.ts";
import { BakeExtra, BakeRouteKind, Options, type OptionsData, OptionsDataKind, OutputFile, valueAsSlice } from "../output-file.ts";
import { ModuleInput, build } from "../prelinked-module-graph.ts";
import { Worker } from "../thread-pool.ts";
import { ArrayHashMap, AutoContext, StringArrayHashMap, StringHashMap } from "../../collections/array-hash-map.ts";
import { type AutoBitSet, autoBitSetInitEmpty, autoBitSetIsSet, autoBitSetSet } from "../../collections/bit-set.ts";
import { atomicU32Default } from "../../common/answers.ts";
import { OfBytes3 } from "../../common/manuals.ts";
import { Room6U32 } from "../../common/records.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { Builtins, type Module, ThrownBuiltinsError, u16At } from "../../exe-format/builtins.ts";
import type { FunctionIdentities } from "../../js-parser/function-identities.ts";
import { ErrorKind as JsPrinterErrorErrorKind, errorName as jsPrinterErrorErrorName } from "../../js-printer/error.ts";
import { type ModuleInfo, PrintResultKind, serializeModuleInfoBody } from "../../js-printer/index.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { VecDeque } from "../../model/alloc/collections/vec-deque.ts";
import {
  encoderStringTableHandleGet,
  encoderStringTableHandleTake,
  generateCachedBytecode,
} from "../../model/bundler/bundle-v2/bv2-impl/dispatch.ts";
import { flush } from "../../model/core/output.ts";
import { bunThreadingAfterTasks } from "../../model/threading.ts";
import { threadPoolEachPtr, threadPoolEachPtr2, workOff } from "../../model/threading/thread-pool.ts";
import { Format } from "../../options-types/bundle-enums.ts";
import { basename, dirnameOrRoot } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { toPortableInPlace } from "../../paths/portable.ts";
import { BackRef } from "../../ptr/index.ts";
import { Alias } from "../../resolve-builtins/hardcoded-module.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { hash as wyhashHash } from "../../wyhash/index.ts";

const CANNOT_WRITE_MULTIPLE: Bytes = letters("cannot write multiple output files without an output directory");
const MAXIMUM_CALL_STACK: Bytes = letters("Maximum call stack size exceeded while generating code for this file");

function copied6U32(x: Lasting<u32[]>): Lasting<u32[]> {
  "use inline";
  return pinned(new Room6U32(x.slice())).all;
}

export function generateChunksInParallel<IS_DEV_SERVER extends Exact<boolean>>(
  c: LinkerContext,
  log: Log,
  chunks: Lasting<Pinned<Chunk>[]>,
  isDevServer: IS_DEV_SERVER,
): Vec<Pinned<OutputFile>> {
  c.mangleLocalCss();
  let hasJsChunk: boolean = false;
  let hasCssChunk: boolean = false;
  let hasHtmlChunk: boolean = false;
  // TODO: instead of running a renamer per chunk, run it per file
  if (c.graph.codeSplitting && !c.options.minifyIdentifiers) assignUnminified(c, chunks);
  if (!c.options.minifyIdentifiers) c.renamerRows = renamerRows(c, chunks);
  threadPoolEachPtr(
    c,
    (c2, chunk, given) => {
      c2.generateJsRenamer(chunk);
    },
    chunks,
  );
  if (!c.options.minifyIdentifiers) {
    // Top-level names are final; name each file's nested scopes in
    // parallel.
    const tasks = pinned(nestedRenameTasks(chunks));
    const values = pinned(vecOf<Pinned<NestedRenameTask>>(tasks.all().slice()));
    workOff(values.length, i => {
      const task = values.room[i];
      runNestedRenameTask([c, chunks], task, 0);
    });
    for (const task of tasks.all()) {
      const renamer = chunks[task.chunkIndex].renamer;
      const names = task.names;
      if (renamer.kind === ChunkRenamerKind.Number && names !== null) renamer.value.absorb(names);
    }
    for (const chunk of chunks) chunk.nestedScopesToRename.become(new Vec<[u32, Pinned<Scope> | null]>());
    logRenamerTables(chunks);
  }
  if (c.graph.codeSplitting) {
    if (c.options.minifyIdentifiers) {
      // Counts are in; name the cross-chunk bindings, pin them, then
      // let every chunk name the rest.
      assignMinified(c, chunks);
      threadPoolEachPtr2(
        true,
        (given, chunk, given2) => {
          LinkerContext.finishJsRenamer(chunk);
        },
        chunks,
      );
    }
    applyToClauses(c, chunks);
  }
  if (!c.sourceMaps.lineOffsets.isEmpty()) {
    const column = multiArrayListItemsLineOffsetTableMut(c.graph.files);
    c.sourceMaps.lineOffsets.finish(column);
  }
  for (const chunk of chunks) {
    const content = chunk.content;
    if (content.kind === ContentKind.Css) {
      const css = content.value;
      nestExternalImports(c, log, css.importsInChunkInOrder.all());
    }
  }
  let totalCount: usize = 0;
  const compileResults = pinned(roomy<Lasting<CompileResult[]>>(chunks.length));
  for (const chunk of chunks) {
    const content = chunk.content;
    let count: usize;
    switch (content.kind) {
      case ContentKind.Javascript: {
        const js = content.value;
        hasJsChunk = true;
        count = js.partsInChunkInOrder.length;
        break;
      }
      case ContentKind.Css: {
        const css = content.value;
        hasCssChunk = true;
        count = css.importsInChunkInOrder.length;
        break;
      }
      case ContentKind.Html:
        hasHtmlChunk = true;
        // HTML gets only one chunk.
        count = 1;
        break;
    }
    totalCount += count;
    const all = pinned(new Vec<CompileResult>());
    all.reserve(count);
    for (let i = 0; i < count; i++) all.push(compileResultDefault());
    compileResults.push(all.all());
  }
  const x = totalCount;
  const all = compileResults.all();
  const count = Math.min(chunks.length, all.length);
  const values = pinned(new Vec<[Pinned<Chunk>, usize, One<CompileResult>]>());
  for (let i = 0; i < count; i++) {
    const chunk = chunks[i];
    const item = all[i];
    for (let i2 = 0; i2 < item.length; i2++) values.push([chunk, i2, oneOf(item, i2)]);
  }
  workOff(values.length, i => {
    const chunks2 = chunks;
    const result = values.room[i][2];
    const made = generateCompileResult(c, chunks2, values.room[i][0], values.room[i][1]);
    bunThreadingAfterTasks(() => {
      result[0] = made;
    });
  });
  const compileResults2 = compileResults.all();
  const count2 = Math.min(chunks.length, compileResults2.length);
  for (let i = 0; i < count2; i++) {
    const chunk = chunks[i];
    const results = compileResults2[i];
    chunk.compileResultsForChunk = results;
  }
  if (!c.sourceMaps.quotedContents.isEmpty()) {
    const column = multiArrayListItemsQuotedSourceContentsMut(c.graph.files);
    c.sourceMaps.quotedContents.finishMaybeBuf(column);
  }
  // A part that failed to print (e.g. the recursion guard tripped on a
  // deeply nested AST) must fail the build instead of joining the chunk
  // as silently truncated output. Dev server excluded: its callers turn
  // any `Err` here into an OOM panic (see `finishFromBakeDevServer`),
  // so its `finalizeBundle` records each failed part as a per-file failure.
  if (!isDevServer) {
    let hadPrintError: boolean = false;
    // Without code splitting a failing file is printed once per chunk
    // that includes it; report each file once.
    let reportedSources = autoBitSetInitEmpty(c.bundle.graph.inputFiles.len);
    for (const chunk of chunks) {
      for (const compileResult of chunk.compileResultsForChunk) {
        let message: Cow<Bytes, Pinned<Buf>>;
        if (compileResult.kind === CompileResultKind.Javascript && compileResult.result.kind === PrintResultKind.Err) {
          const err = compileResult.result.value;
          if (err.kind === JsPrinterErrorErrorKind.StackOverflow) {
            message = { kind: CowKind.Borrowed, value: MAXIMUM_CALL_STACK };
          } else {
            message = {
              kind: CowKind.Owned,
              value: Buf.ofText(`Failed to generate code for this file (${jsPrinterErrorErrorName(err)})`),
            };
          }
        } else if (compileResult.kind === CompileResultKind.Css && compileResult.result instanceof ThrownBundlerErrorError) {
          const err = compileResult.result.error;
          message = {
            kind: CowKind.Owned,
            value: Buf.ofText(`Failed to generate CSS for this file (${bundlerErrorErrorName(err)})`),
          };
        } else {
          continue;
        }
        hadPrintError = true;
        const sourceIndex = compileResultSourceIndex(compileResult);
        let source: Pinned<Source> | null;
        if (sourceIndex !== INDEX_INVALID) {
          if (autoBitSetIsSet(reportedSources, sourceIndex)) continue;
          const ref = new Ref<AutoBitSet>(reportedSources);
          ref.value = autoBitSetSet(ref.value, sourceIndex);
          reportedSources = ref.value;
          source = c.getSource(sourceIndex);
        } else {
          source = null;
        }
        log.addError(source, LOC_EMPTY, message);
      }
    }
    if (hadPrintError) throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.PrintError });
  }
  const ctx = new GenerateChunkCtx(c, BackRef.new<Lasting<Pinned<Chunk>[]>>(chunks));
  // For dev server, only post-process CSS + HTML chunks.
  const chunksToDo = isDevServer ? subarray(chunks, 1) : chunks;
  if (!isDevServer || chunksToDo.length > 0) threadPoolEachPtr(ctx, linkerContextGenerateChunk, chunksToDo);
  // When bake.DevServer is in use, we're going to take a different code path at the end.
  // We want to extract the source code of each part instead of combining it into a single file.
  // This is so that when hot-module updates happen, we can:
  //
  // - Reuse unchanged parts to assemble the full bundle if Cmd+R is used in the browser
  // - Send only the newly changed code through a socket.
  // - Use IncrementalGraph to have full knowledge of referenced CSS files.
  //
  // When this isn't the initial bundle, concatenation as usual would produce a
  // broken module. It is DevServer's job to create and send HMR patches.
  if (isDevServer) return new Vec<Pinned<OutputFile>>();
  // TODO: enforceNoCyclicChunkImports()
  const pathNamesMap = pinned(StringHashMap.default2<u32, typeof OfBytes3>(OfBytes3));
  // `BackRef` (not `*mut`) — entries point at elements of the
  // stack-owned `chunks: &mut [Chunk]` above, which outlives the
  // `duplicatesMap`; reads go through safe `Deref`.
  const duplicatesMap = pinned(StringArrayHashMap.default2<Pinned<DuplicateEntry>>());
  let hasUnusableOutputPath: boolean = false;
  // Without an output directory the paths are only returned, so they can have any length.
  const opensOutputPaths = c.resolver.opts.outputDir.length !== 0 || compileModeIsExecutable(c.options.compileMode);
  // Compute the final hashes of each chunk, then use those to create the final
  // paths of each chunk.
  const hashes = pinned(c.finalChunkHashes(chunks));
  const end = chunks.length;
  for (let index = 0; index < end; index++) {
    const chunk = chunks[index];
    chunk.template.placeholder.hash = hashes.room[index];
    const relPath = pinned(new Buf());
    // Use the byte-writer (`PathTemplate.print`) directly —
    // routing through `Display`/`write!` goes via `fromUtf8Lossy`,
    // which would replace non-UTF-8 dir bytes with U+FFFD and corrupt
    // the output path.
    // Disk output sanitizes leading `..`; `--compile` keeps it so
    // runtime bunfs references to out-of-root entrypoints resolve.
    unfailing(() => chunk.template.print(relPath, !compileModeIsExecutable(c.options.compileMode)), ThrownErrorError);
    toPortableInPlace(relPath.bytes());
    // A `./[dir]/…` template with `[dir] == "."` yields `././x.js`,
    // which importers of the chunk would copy verbatim.
    for (;;) {
      const i = indexOf(relPath.bytes(), letters("/./"));
      if (i === null) break;
      relPath.cut(i, i + 2);
    }
    const input = multiArrayListItemsSource(c.bundle.graph.inputFiles)[int(chunk.entryPoint & 0xffffffffn)].path.pretty;
    if (opensOutputPaths && !chunk.template.checkOutputPath(log, input, relPath.bytes())) {
      hasUnusableOutputPath = true;
      continue;
    }
    const claimed = pathNamesMap.getOrPutVec<u32, 0>(relPath.bytes(), atomicU32Default);
    if (claimed.foundExisting) {
      const first = aimed<u32>(claimed.valuePtr);
      const dup = pinned(duplicatesMap.getOrPut(relPath.bytes(), DuplicateEntry.default));
      if (!dup.foundExisting) {
        dup.valuePtr.become(DuplicateEntry.default2());
        dup.valuePtr.sources.push(BackRef.new(chunks[first]));
      }
      dup.valuePtr.sources.push(BackRef.new(chunks[index]));
      continue;
    }
    aim<u32>(claimed.valuePtr, index);
    chunks[index].finalRelPath = relPath.bytes();
  }
  if (duplicatesMap.inner.count() > 0) {
    const msg = pinned(new Buf());
    // errdefer msg.deinit() — handled by Drop
    let entryNaming: Bytes | null = null;
    let chunkNaming: Bytes | null = null;
    let assetNaming: Bytes | null = null;
    msg.addText("Multiple files share the same output path\n");
    const kinds = multiArrayListItemsEntryPointKind(c.graph.files);
    const keys = duplicatesMap.inner.getKeys();
    const values = duplicatesMap.inner.getValues<Pinned<DuplicateEntry>, Vec<Pinned<DuplicateEntry>>, Pinned<DuplicateEntry>>();
    const count = Math.min(keys.length, values.length);
    for (let i = 0; i < count; i++) {
      const key = keys[i];
      const dup = values[i];
      msg.addShort(0x2020n, 2);
      addAsUtf8(msg, key);
      msg.addShort(0xa3an, 2);
      for (const chunk of dup.sources.all()) {
        if (entryPointIsEntryPoint(chunk.get<Pinned<Chunk>>().entryPoint)) {
          if (kinds[int(chunk.get<Pinned<Chunk>>().entryPoint & 0xffffffffn)] === Kind.UserSpecified) {
            entryNaming = chunk.get<Pinned<Chunk>>().template.data;
          } else {
            chunkNaming = chunk.get<Pinned<Chunk>>().template.data;
          }
        } else {
          assetNaming = chunk.get<Pinned<Chunk>>().template.data;
        }
        const sourceIndex = int(chunk.get<Pinned<Chunk>>().entryPoint & 0xffffffffn);
        const file = multiArrayListItemsSource(c.bundle.graph.inputFiles)[sourceIndex];
        msg.addText("    from input ");
        addAsUtf8(msg, file.path.pretty);
        msg.push(10);
      }
    }
    log.addError(null, LOC_EMPTY, msg);
    const bytess: Lasting<[string, Bytes | null][]> = [
      ["entry", entryNaming],
      ["chunk", chunkNaming],
      ["asset", assetNaming],
    ];
    for (const [name, template] of bytess) {
      if (template === null) continue;
      const text = pinned(new Buf());
      if (pathTemplateHashLen(template) !== null) {
        text.addText(name);
        text.addText(" naming is '");
        addAsUtf8(text, template);
        text.addText("'; these inputs produce identical content");
      } else {
        text.addText(name);
        text.addText(" naming is '");
        addAsUtf8(text, template);
        text.addText("', consider adding '[hash]' to make filenames unique");
      }
      log.addMsg(
        new Msg(
          Kind0.Note,
          new Data({ kind: CowKind.Owned, value: text }, null),
          { kind: MetadataKind.Build },
          /* notes */ [],
          /* redactSensitiveInformation */ false,
        ),
      );
    }
    throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.DuplicateOutputPath });
  }
  if (hasUnusableOutputPath) throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.BuildFailed });
  // After final_rel_path is computed for all chunks, fix up module_info
  // cross-chunk import specifiers. During printing, cross-chunk imports use
  // unique_key placeholders as paths. Now that final paths are known, replace
  // those placeholders with the resolved paths and serialize.
  const externalStringTable = c.options.generateBytecodeCache && compileModeIsExecutable(c.options.compileMode) ? true : null;
  // A payload order file: every chunk's bytecode goes into one payload laid out by it, encoded after the chunk loop
  // (the layout wants the chunks in load order, which is only known then).
  // `--bytecode-order` / `compile.bytecodeOrder`, read when the bundle started (`BundleV2.init`).
  const bytecodeOrder = externalStringTable === null ? null : c.bundle.bytecodeOrder;
  // (chunk index, its `Bytecode` output file, the URL its bytecode is keyed on), for `bytecodeOrder`.
  const linkedBytecodeChunks = pinned(new Vec<[usize, u32, CoreString]>());
  const moduleInfoStrings = pinned(ModuleInfoSlotTableBuilder.default());
  // (`prelinkedModuleGraph` blob, chunk index of each graph module), when one was built.
  let prelinkedGraph: [Pinned<Buf>, Pinned<Vec<u32>>] | null = null;
  if (c.options.generatesModuleInfo()) {
    // Build map from unique_key -> final resolved path
    const uniqueKeyToPath = pinned(StringHashMap.default2<Bytes, typeof OfBytes3>(OfBytes3));
    for (const ch_ of chunks) {
      if (ch_.uniqueKey.length > 0 && ch_.finalRelPath.length > 0) {
        // Use the per-chunk public_path to match what IntermediateOutput.code()
        // uses during emission (browser chunks from server builds use the
        // browser transpiler's public_path).
        const publicPath = c.optionsForChunk(ch_).publicPath;
        const normalizer = cheapPrefixNormalizer(publicPath, ch_.finalRelPath);
        const resolved = pinned(new Buf());
        resolved.add(normalizer[0]);
        resolved.add(normalizer[1]);
        // OOM-only Result
        uniqueKeyToPath.put<typeof OfBytes3>(ch_.uniqueKey, resolved.bytes());
      }
    }
    // The printer's module info only covers the code it printed, but every chunk also
    // includes `--banner` and `--footer`.
    const rawText = c.options.rawTextModuleSyntax();
    if (rawText.importMeta || rawText.topLevelAwait) {
      for (const chunk of chunks) {
        const content = chunk.content;
        if (content.kind === ContentKind.Javascript) {
          const mi = content.value.moduleInfo;
          if (mi !== null) {
            mi.flags.containsImportMeta ||= rawText.importMeta;
            mi.flags.hasTla ||= rawText.topLevelAwait;
          }
        }
      }
    }
    // Fix up each chunk's module_info; every chunk's strings go into one
    // table (`OutputKind.ModuleInfoStringTable`) their bodies index into.
    const tableIds = pinned(new Vec<Pinned<Vec<u32>>>());
    const uniqueKeyPrefix = c.uniqueKeyPrefix;
    for (const chunk of chunks) {
      const content = chunk.content;
      if (content.kind !== ContentKind.Javascript) continue;
      const js = content.value;
      const mi = js.moduleInfo;
      if (mi === null) continue;
      // In place, so the per-build placeholder does not survive as an extra string.
      mi.rewriteStrings(s => {
        if (!startsWith(s, uniqueKeyPrefix)) return null;
        return uniqueKeyToPath.inner.get(s);
      });
      if (mi.finalize() === null) {
        js.moduleInfo = null as Pinned<ModuleInfo> | null;
        continue;
      }
      tableIds.push(moduleInfoStrings.internAll(mi, s => 0));
    }
    // The pre-resolved graph over every chunk with module_info (`OutputKind.PrelinkedModuleGraph`): graph module
    // `i` is the i-th such chunk, keyed by the path other chunks request it by. Built before the slot table is
    // serialized below (it interns the keys). Its modules ship no module_info body: the graph is their record.
    const inputs = pinned(new Vec<ModuleInput>());
    const chunkIndices = pinned(new Vec<u32>());
    let complete: boolean = true;
    let ids = tableIds.all();
    for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
      const chunk = chunks[chunkIndex];
      const content = chunk.content;
      if (content.kind !== ContentKind.Javascript) continue;
      const mi = content.value.moduleInfo;
      if (mi === null) continue;
      const left = ids;
      if (left.length > 0) ids = subarray(left, 1);
      if (left.length === 0) unreachable();
      const tableIds = left[0];
      const path = uniqueKeyToPath.inner.get(chunk.uniqueKey);
      if (path === null) {
        complete = false;
        break;
      }
      inputs.push(new ModuleInput(path, mi, tableIds.all()));
      chunkIndices.push(chunkIndex >>> 0);
    }
    if (complete && inputs.length !== 0) {
      const buf = build(inputs.all(), moduleInfoStrings);
      prelinkedGraph = buf !== null ? [buf, chunkIndices] : null;
    }
    let tableIds2 = tableIds.all();
    for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
      const chunk = chunks[chunkIndex];
      const content = chunk.content;
      if (content.kind !== ContentKind.Javascript) continue;
      const js = content.value;
      const mi = js.moduleInfo;
      js.moduleInfo = null as Pinned<ModuleInfo> | null;
      if (mi === null) continue;
      const left = tableIds2;
      if (left.length > 0) tableIds2 = subarray(left, 1);
      if (left.length === 0) unreachable();
      const tableIds = left[0];
      if (prelinkedGraph !== null) {
        const chunkIndices = prelinkedGraph[1];
        const key = chunkIndex >>> 0;
        if (!(searchBy(chunkIndices.all(), x => orderOf(x, key)) instanceof ThrownUsize)) {
          // Keeps the chunk's (empty) module_info output slot so output-file indices stay dense.
          js.moduleInfoBytes = NOTHING;
          continue;
        }
      }
      js.moduleInfoBytes = serializeModuleInfoBody(mi, moduleInfoStrings.count(), tableIds.all());
    }
  }
  const outputFiles = pinned(OutputFileList.init(c, chunks));
  const rootPath = c.resolver.opts.outputDir;
  const isStandalone = compileModeIsStandaloneHtml(c.options.compileMode);
  const moreThanOneOutput =
    !isStandalone &&
    (c.graph.additionalOutputFiles.length > 0 ||
      c.options.generateBytecodeCache ||
      (hasCssChunk && hasJsChunk) ||
      (hasHtmlChunk && (hasJsChunk || hasCssChunk)));
  if (!c.resolver.opts.compile && moreThanOneOutput && !c.resolver.opts.supportsMultipleOutputs) {
    log.addError(null, LOC_EMPTY, CANNOT_WRITE_MULTIPLE);
    throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.MultipleOutputFilesWithoutOutputDir });
  }
  const staticRouteVisitor = pinned(
    new StaticRouteVisitor(
      c.bundle.graph,
      /* cache */ ArrayHashMap.default2<u32, boolean, AutoContext, typeof AutoContext>(AutoContext),
      /* visited */ autoBitSetInitEmpty(c.graph.files.len),
      /* stack */ new Vec<Pinned<Frame>>(),
    ),
  );
  // For standalone mode, resolve JS/CSS chunks so we can inline their content into HTML.
  // Closing tag escaping (</script → <\\/script, </style → <\\/style) is handled during
  // the HTML assembly step in codeWithSourceMapShifts, not here.
  //
  // Buffers are freed via `Drop` (global mimalloc); if
  // `Chunk.allocator_for_size` ever becomes size-dependent, matched-arena
  // dealloc must be restored here.
  let standaloneChunkContents: Pinned<Vec<Bytes | null>> | null = null;
  // Finalized sourcemap JSON for standalone-mode chunks whose sourcemap
  // option writes a separate .map file (linked/external). Indexed by chunk;
  // consumed by the output-file loops below.
  let standaloneSourcemaps: Pinned<Vec<Bytes | null>> = new Vec<Bytes | null>();
  if (isStandalone) {
    const scc = pinned(vecOf(madeTimes(chunks.length, (): Bytes | null => null)));
    standaloneSourcemaps = vecOf(madeTimes(chunks.length, () => null));
    // `IntermediateOutput.code_standalone` reads `&Chunk` /
    // `&[Chunk]` (chunk is `&chunks[ci]`). Take `intermediateOutput` out
    // by value so the only `&mut` is disjoint from those shared borrows.
    const end = chunks.length;
    for (let ci = 0; ci < end; ci++) {
      if (chunks[ci].content.kind === ContentKind.Html) continue;
      const sourcemapOption = contentSourcemap(chunks[ci].content, c.options.sourceMaps);
      const ds: Gc<Ref<usize>> = new Ref<usize>(0);
      // Pass `scc` so that `.asset` pieces (e.g. `import logo from "./logo.svg"` with
      // the file loader) are resolved to data: URIs from `urlForCss` instead of
      // being written as paths to sidecar files that don't exist in standalone mode.
      // Sibling JS/CSS chunks may still be null at this point; `.chunk` pieces fall
      // back to file paths when their entry in `scc` is null, matching the previous
      // behavior for inter-chunk imports.
      const old = chunks[ci].intermediateOutput;
      chunks[ci].intermediateOutput = intermediateOutputDefault();
      let intermediateOutput = old;
      const ref = new Ref<IntermediateOutput>(intermediateOutput);
      const codeResult = pinned(
        intermediateOutputCodeStandalone(
          ref,
          null,
          c.bundle,
          c.graph,
          c.options.publicPath,
          chunks[ci],
          chunks,
          new ToRef<usize>(ds),
          ReferencePathStyle.ImporterRelative,
          sourceMapShiftTrackingForSourceMap(sourcemapOption),
          scc.all(),
        ),
      );
      intermediateOutput = ref.value;
      chunks[ci].intermediateOutput = intermediateOutput;
      let buffer = codeResult.buffer;
      switch (sourcemapOption) {
        case SourceMapOption.External:
        case SourceMapOption.Linked: {
          const outputSourceMap = chunks[ci].outputSourceMap.finalize(codeResult.shifts.all());
          if ((sourcemapOption as SourceMapOption) === SourceMapOption.Linked) {
            const sourceMapFinalRelPath = pinned(new Buf(chunks[ci].finalRelPath.length + 4));
            sourceMapFinalRelPath.add(chunks[ci].finalRelPath);
            sourceMapFinalRelPath.addShort(0x70616d2en, 4);
            let fromHtmlDir: Pinned<GenericPath<Pinned<HeapBackend>>>;
            // The chunk content is inlined into the HTML document,
            // so the sourceMappingURL resolves relative to the HTML
            // file rather than a JS file next to the .map. Point at
            // the .map path relative to the HTML chunk's directory.
            let a: Bytes;
            let b: Bytes;
            if (c.options.publicPath.length !== 0) {
              const prefixNormalizer = cheapPrefixNormalizer(c.options.publicPath, sourceMapFinalRelPath.bytes());
              a = prefixNormalizer[0];
              b = prefixNormalizer[1];
            } else {
              const entryPointId = entryPointEntryPointId(chunks[ci].entryPoint);
              const chunk =
                chunks.find(item => item.content.kind === ContentKind.Html && entryPointEntryPointId(item.entryPoint) === entryPointId) ??
                null;
              const bytes = chunk !== null ? dirnameOrRoot(chunk.finalRelPath) : null;
              let htmlDir: Bytes = bytes ?? NOTHING;
              if (isText(htmlDir, ".")) htmlDir = NOTHING;
              let suffix: Bytes;
              if (htmlDir.length === 0) {
                suffix = sourceMapFinalRelPath.bytes();
              } else {
                fromHtmlDir = GenericPath.relative(htmlDir, sourceMapFinalRelPath.bytes()).intoPortable();
                suffix = fromHtmlDir.asSlice();
              }
              const prefixNormalizer = cheapPrefixNormalizer(NOTHING, suffix);
              a = prefixNormalizer[0];
              b = prefixNormalizer[1];
            }
            const totalLen = buffer.length + 21 + a.length + b.length + 1;
            const buf = pinned(new Buf(totalLen));
            buf.add(buffer);
            buf.addText("//# sourceMappingURL=");
            buf.add(a);
            buf.add(b);
            buf.push(10);
            buffer = buf.bytes();
          }
          standaloneSourcemaps.room[ci] = outputSourceMap;
          break;
        }
        case SourceMapOption.Inline: {
          const outputSourceMap = chunks[ci].outputSourceMap.finalize(codeResult.shifts.all());
          const len = encodeLen(outputSourceMap);
          const totalLen = buffer.length + 50 + len + 1;
          const buf = pinned(new Buf(totalLen));
          buf.add(buffer);
          buf.addText("//# sourceMappingURL=data:application/json;base64,");
          encodeAppend(buf, outputSourceMap);
          buf.push(10);
          buffer = buf.bytes();
          break;
        }
        default:
          break;
      }
      chunks[ci].finalOutputSize = buffer.length;
      scc.room[ci] = buffer;
    }
    standaloneChunkContents = scc;
  }
  // Don't write to disk if compile mode is enabled - we need buffer values for compilation
  const isCompile = compileModeIsExecutable(c.options.compileMode);
  if (rootPath.length > 0 && !isCompile) {
    writeOutputFilesToDisk(
      c,
      log,
      rootPath,
      chunks,
      outputFiles,
      standaloneChunkContents !== null ? standaloneChunkContents.all() : null,
      standaloneSourcemaps.all(),
    );
  } else {
    // In-memory build (also used for standalone mode)
    // `code()` / `code_standalone()` read `chunk` (= `&chunks[i]`)
    // and the full `&[Chunk]` slice simultaneously. Iterate by index so both
    // can be safe shared reborrows of `chunks`; the only per-chunk mutation
    // is the `intermediateOutput` take/restore, done via `chunks[i]`.
    const end = chunks.length;
    for (let chunkIndexInChunksList = 0; chunkIndexInChunksList < end; chunkIndexInChunksList++) {
      // We want the chunk index to remain the same in `outputFiles` so the indices in `OutputFile.referencedCssChunks` work
      // In standalone mode, non-HTML chunks were already resolved in the first pass.
      // Insert a placeholder output file to keep chunk indices aligned.
      if (isStandalone && chunks[chunkIndexInChunksList].content.kind !== ContentKind.Html) {
        // Emit the chunk's .map file (linked/external) even though the
        // chunk itself is inlined into the HTML document.
        const outputSourceMap = standaloneSourcemaps.room[chunkIndexInChunksList];
        standaloneSourcemaps.room[chunkIndexInChunksList] = null;
        let sourceMapIndex: u32 | null;
        if (outputSourceMap !== null) {
          const chunk = chunks[chunkIndexInChunksList];
          const sourceMapFinalRelPath = pinned(new Buf(chunk.finalRelPath.length + 4));
          sourceMapFinalRelPath.add(chunk.finalRelPath);
          sourceMapFinalRelPath.addShort(0x70616d2en, 4);
          const inputPath = entryPointIsEntryPoint(chunk.entryPoint)
            ? multiArrayListItemsSource(c.bundle.graph.inputFiles)[int(chunk.entryPoint & 0xffffffffn)].path.text
            : chunk.finalRelPath;
          try {
            sourceMapIndex = outputFiles.insertForSourcemapOrBytecode(
              OutputFile.init(
                new Options(
                  Loader.Json,
                  Loader.File,
                  /* hash */ null,
                  /* sourceMapIndex */ null,
                  /* bytecodeIndex */ null,
                  /* moduleInfoIndex */ null,
                  /* outputPath */ sourceMapFinalRelPath.bytes(),
                  /* sourceIndex */ 0xffffffff,
                  /* size */ null,
                  immutableConcat([inputPath, letters(".map")]),
                  /* displaySize */ 0,
                  OutputKind.Sourcemap,
                  /* isExecutable */ false,
                  { kind: OptionsDataKind.Buffer, data: outputSourceMap },
                  /* side */ null,
                  /* entryPointIndex */ null,
                  /* referencedCssChunks */ [],
                  BakeExtra.default(),
                ),
              ),
            );
          } catch (e) {
            if (!(e instanceof ThrownOutputFileListError)) throw e;
            throw new ThrownBundlerErrorError(errorFrom());
          }
        } else {
          sourceMapIndex = null;
        }
        outputFiles.insertForChunk(
          OutputFile.init(
            new Options(
              contentLoader(chunks[chunkIndexInChunksList].content),
              Loader.Js,
              /* hash */ null,
              sourceMapIndex,
              /* bytecodeIndex */ null,
              /* moduleInfoIndex */ null,
              /* outputPath */ NOTHING,
              /* sourceIndex */ 0xffffffff,
              /* size */ null,
              /* inputPath */ NOTHING,
              /* displaySize */ 0,
              OutputKind.Chunk,
              /* isExecutable */ false,
              { kind: OptionsDataKind.Buffer, data: NOTHING },
              Side.Client,
              /* entryPointIndex */ null,
              /* referencedCssChunks */ [],
              BakeExtra.default(),
            ),
          ),
        );
        continue;
      }
      const displaySize: Gc<Ref<usize>> = new Ref<usize>(0);
      const publicPath = c.optionsForChunk(chunks[chunkIndexInChunksList]).publicPath;
      // Take `intermediateOutput` by value so the `&mut self` it provides
      // to `code()` is disjoint from the `&chunks[i]` / `&[Chunk]` reads.
      const old = chunks[chunkIndexInChunksList].intermediateOutput;
      chunks[chunkIndexInChunksList].intermediateOutput = intermediateOutputDefault();
      let intermediateOutput = old;
      const holds = isStandalone && chunks[chunkIndexInChunksList].content.kind === ContentKind.Html;
      let codeResult: Pinned<CodeResult>;
      if (holds) {
        const chunk = chunks[chunkIndexInChunksList];
        if (standaloneChunkContents === null) unreachable();
        const ref = new Ref<IntermediateOutput>(intermediateOutput);
        const result = pinned(
          intermediateOutputCodeStandalone(
            ref,
            null,
            c.bundle,
            c.graph,
            publicPath,
            chunk,
            chunks,
            new ToRef<usize>(displaySize),
            ReferencePathStyle.ImporterRelative,
            SourceMapShiftTracking.Disabled,
            standaloneChunkContents.all(),
          ),
        );
        intermediateOutput = ref.value;
        codeResult = result;
      } else {
        const chunk = chunks[chunkIndexInChunksList];
        const ref = new Ref<IntermediateOutput>(intermediateOutput);
        const result = pinned(
          intermediateOutputCode_MutUsize(
            ref,
            null,
            c.bundle,
            c.graph,
            publicPath,
            chunk,
            chunks,
            new ToRef<usize>(displaySize),
            referencePathStyleForChunk(chunk, c.resolver.opts.compile),
            sourceMapShiftTrackingForSourceMap(contentSourcemap(chunk.content, c.options.sourceMaps)),
          ),
        );
        intermediateOutput = ref.value;
        codeResult = result;
      }
      // Tail of the loop body needs `&mut chunk` (`outputSourceMap.finalize()`);
      // no `&[Chunk]` is needed past this point so an exclusive reborrow is fine.
      const chunk = chunks[chunkIndexInChunksList];
      chunk.intermediateOutput = intermediateOutput as IntermediateOutput;
      let sourcemapOutputFile: Pinned<OutputFile> | null = null;
      const bytes = entryPointIsEntryPoint(chunk.entryPoint)
        ? multiArrayListItemsSource(c.bundle.graph.inputFiles)[int(chunk.entryPoint & 0xffffffffn)].path.text
        : chunk.finalRelPath;
      const inputPath = kept(bytes);
      const tag = contentSourcemap(chunk.content, c.options.sourceMaps);
      switch (tag) {
        case SourceMapOption.External:
        case SourceMapOption.Linked: {
          const outputSourceMap = chunk.outputSourceMap.finalize(codeResult.shifts.all());
          const sourceMapFinalRelPath = pinned(new Buf(chunk.finalRelPath.length + 4));
          sourceMapFinalRelPath.add(chunk.finalRelPath);
          sourceMapFinalRelPath.addShort(0x70616d2en, 4);
          if ((tag as SourceMapOption) === SourceMapOption.Linked) {
            let a: Bytes;
            let b: Bytes;
            if (publicPath.length > 0) {
              const prefixNormalizer = cheapPrefixNormalizer(publicPath, sourceMapFinalRelPath.bytes());
              a = prefixNormalizer[0];
              b = prefixNormalizer[1];
            } else {
              a = NOTHING;
              b = basename(sourceMapFinalRelPath.bytes());
            }
            const totalLen = codeResult.buffer.length + 21 + a.length + b.length + 1;
            const buf = pinned(new Buf(totalLen));
            buf.add(codeResult.buffer);
            buf.addText("//# sourceMappingURL=");
            buf.add(a);
            buf.add(b);
            buf.push(10);
            codeResult.buffer = buf.bytes();
          }
          sourcemapOutputFile = OutputFile.init(
            new Options(
              Loader.Json,
              Loader.File,
              /* hash */ null,
              /* sourceMapIndex */ null,
              /* bytecodeIndex */ null,
              /* moduleInfoIndex */ null,
              /* outputPath */ sourceMapFinalRelPath.bytes(),
              /* sourceIndex */ 0xffffffff,
              /* size */ null,
              immutableConcat([inputPath, letters(".map")]),
              /* displaySize */ 0,
              OutputKind.Sourcemap,
              /* isExecutable */ false,
              { kind: OptionsDataKind.Buffer, data: outputSourceMap },
              /* side */ null,
              /* entryPointIndex */ null,
              /* referencedCssChunks */ [],
              BakeExtra.default(),
            ),
          );
          break;
        }
        case SourceMapOption.Inline: {
          const outputSourceMap = chunk.outputSourceMap.finalize(codeResult.shifts.all());
          const len = encodeLen(outputSourceMap);
          const totalLen = codeResult.buffer.length + 50 + len + 1;
          const buf = pinned(new Buf(totalLen));
          buf.add(codeResult.buffer);
          buf.addText("//# sourceMappingURL=data:application/json;base64,");
          encodeAppend(buf, outputSourceMap);
          buf.push(10);
          codeResult.buffer = buf.bytes();
          break;
        }
        default:
          break;
      }
      // Compute side early so it can be used for bytecode, module_info, and main chunk output files
      const side = c.chunkSide(chunk);
      let linkedBytecodeUrl: CoreString | null = null;
      let bytecodeOutputFile: Pinned<OutputFile> | null;
      block: {
        if (c.options.generateBytecodeCache as boolean) {
          if (c.chunkGetsBytecode(chunk)) {
            // For --compile builds, the bytecode URL must match the module name
            // that will be used at runtime. The module name is:
            //   public_path + final_rel_path (e.g., "/$bunfs/root/app.js")
            // Without this prefix, the JSC bytecode cache key won't match at runtime.
            // Use the per-chunk public_path (already computed above) for browser chunks
            // from server builds, and normalize with cheapPrefixNormalizer for consistency
            // with module_info path fixup.
            // For non-compile builds, use the normal .jsc extension.
            let sourceProviderUrl: CoreString;
            if (compileModeIsExecutable(c.options.compileMode)) {
              const normalizer = cheapPrefixNormalizer(publicPath, chunk.finalRelPath);
              sourceProviderUrl = CoreString.createFormat(`${asUtf8(normalizer[0])}${asUtf8(normalizer[1])}`);
            } else {
              sourceProviderUrl = CoreString.createFormat(`${asUtf8(chunk.finalRelPath)}${EXTENSION}`);
            }
            // With a payload order file the chunk's code is in the link's one payload, and the file says
            // where (`bytecodeEntryOffset`) once that is encoded (below).
            const bytecode =
              bytecodeOrder !== null
                ? NOTHING
                : generateCachedBytecode(
                    c.options.outputFormat,
                    codeResult.buffer,
                    sourceProviderUrl,
                    c.options.bytecodeDepth,
                    c.options.optimizeBytecode,
                    externalStringTable !== null ? encoderStringTableHandleGet() : null,
                  );
            if (bytecode !== null) {
              if (bytecodeOrder !== null) linkedBytecodeUrl = sourceProviderUrl.clone();
              // Executables embed the raw payload (aligned by the module graph).
              const bytecode2 = compileModeIsExecutable(c.options.compileMode) ? bytecode : frame(bytecode);
              const sourceProviderUrlStr = sourceProviderUrl.toUtf8();
              const inputPathBuf = pinned(new Buf());
              inputPathBuf.add(chunk.finalRelPath);
              inputPathBuf.addText(EXTENSION);
              const bytes = utf8BytesSlice(sourceProviderUrlStr);
              const chunkHash = chunk.template.placeholder.hash;
              const outputPath = kept(bytes);
              const hash = chunkHash !== null ? chunk.template.contentHash(wyhashHash(bytecode2)) : null;
              const size = bytecode2.length;
              const displaySize = bytecode2.length >>> 0;
              const data: OptionsData = { kind: OptionsDataKind.Buffer, data: bytecode2 };
              bytecodeOutputFile = OutputFile.init(
                new Options(
                  Loader.File,
                  Loader.Js,
                  hash,
                  /* sourceMapIndex */ null,
                  /* bytecodeIndex */ null,
                  /* moduleInfoIndex */ null,
                  outputPath,
                  /* sourceIndex */ 0xffffffff,
                  size,
                  inputPathBuf.bytes(),
                  displaySize,
                  OutputKind.Bytecode,
                  /* isExecutable */ false,
                  data,
                  side,
                  /* entryPointIndex */ null,
                  /* referencedCssChunks */ [],
                  BakeExtra.default(),
                ),
              );
              break block;
            }
            // an error
            // logger OOM-only
            log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `Failed to generate bytecode for ${asUtf8(chunk.finalRelPath)}`);
          }
        }
        bytecodeOutputFile = null;
        break block;
      }
      // Create module_info output file for ESM bytecode in --compile builds
      let moduleInfoOutputFile: Pinned<OutputFile> | null;
      block2: {
        if (c.options.generatesModuleInfo()) {
          if (c.chunkGetsBytecode(chunk)) {
            const content = chunk.content as Content;
            if (content.kind === ContentKind.Javascript) {
              const moduleInfoBytes = content.value.moduleInfoBytes;
              if (moduleInfoBytes !== null) {
                const outPath = pinned(new Buf());
                outPath.add(chunk.finalRelPath);
                outPath.addText(".module-info");
                const inPath = pinned(new Buf());
                inPath.add(chunk.finalRelPath);
                inPath.addText(".module-info");
                const hash = chunk.template.placeholder.hash !== null ? chunk.template.contentHash(wyhashHash(moduleInfoBytes)) : null;
                const size = moduleInfoBytes.length;
                const displaySize = moduleInfoBytes.length >>> 0;
                const data: OptionsData = { kind: OptionsDataKind.Buffer, data: kept(moduleInfoBytes) };
                moduleInfoOutputFile = OutputFile.init(
                  new Options(
                    Loader.File,
                    Loader.Js,
                    hash,
                    /* sourceMapIndex */ null,
                    /* bytecodeIndex */ null,
                    /* moduleInfoIndex */ null,
                    /* outputPath */ outPath.bytes(),
                    /* sourceIndex */ 0xffffffff,
                    size,
                    /* inputPath */ inPath.bytes(),
                    displaySize,
                    OutputKind.ModuleInfo,
                    /* isExecutable */ false,
                    data,
                    side,
                    /* entryPointIndex */ null,
                    /* referencedCssChunks */ [],
                    BakeExtra.default(),
                  ),
                );
                break block2;
              }
            }
          }
        }
        moduleInfoOutputFile = null;
        break block2;
      }
      let sourceMapIndex: u32 | null;
      if (sourcemapOutputFile !== null) {
        try {
          sourceMapIndex = outputFiles.insertForSourcemapOrBytecode(sourcemapOutputFile);
        } catch (e) {
          if (!(e instanceof ThrownOutputFileListError)) throw e;
          throw new ThrownBundlerErrorError(errorFrom());
        }
      } else {
        sourceMapIndex = null;
      }
      let bytecodeIndex: u32 | null;
      if (bytecodeOutputFile !== null) {
        const f2 = bytecodeOutputFile as Pinned<OutputFile>;
        let index: u32;
        try {
          index = outputFiles.insertForSourcemapOrBytecode(f2);
        } catch (e) {
          if (!(e instanceof ThrownOutputFileListError)) throw e;
          throw new ThrownBundlerErrorError(errorFrom());
        }
        if (linkedBytecodeUrl !== null) linkedBytecodeChunks.push([chunkIndexInChunksList, index, linkedBytecodeUrl]);
        bytecodeIndex = index;
      } else {
        bytecodeIndex = null;
      }
      let moduleInfoIndex: u32 | null;
      if (moduleInfoOutputFile !== null) {
        const f2 = moduleInfoOutputFile as Pinned<OutputFile>;
        try {
          moduleInfoIndex = outputFiles.insertForSourcemapOrBytecode(f2);
        } catch (e) {
          if (!(e instanceof ThrownOutputFileListError)) throw e;
          throw new ThrownBundlerErrorError(errorFrom());
        }
      } else {
        moduleInfoIndex = null;
      }
      const outputKind = c.chunkOutputKind(chunk);
      chunk.finalOutputSize = codeResult.buffer.length;
      const data: OptionsData = { kind: OptionsDataKind.Buffer, data: codeResult.buffer };
      const chunkHash = chunk.template.placeholder.hash;
      const loader2 = contentLoader(chunk.content);
      const x = displaySize.value >>> 0;
      const inputLoader = entryPointIsEntryPoint(chunk.entryPoint)
        ? multiArrayListItemsLoader(c.bundle.graph.inputFiles)[int(chunk.entryPoint & 0xffffffffn)]
        : Loader.Js;
      const outputPath = kept(chunk.finalRelPath);
      const x2 = (chunk.flags & FLAGS_IS_EXECUTABLE) !== 0;
      let entryPointIndex: u32 | null;
      if (outputKind === OutputKind.EntryPoint) {
        const fw = c.framework;
        entryPointIndex = (int(chunk.entryPoint & 0xffffffffn) - (fw !== null ? (fw.serverComponents !== null ? 3 : 1) : 1)) >>> 0;
      } else {
        entryPointIndex = null;
      }
      const content = chunk.content as Content;
      let referencedCssChunks: Lasting<u32[]>;
      switch (content.kind) {
        case ContentKind.Javascript:
          // `outputFile::Index` is `#[repr(transparent)]` over u32.
          referencedCssChunks = mappedList<u32, u32>(content.value.cssChunks, item => genericIndexInit(item)).all();
          break;
        case ContentKind.Css:
        case ContentKind.Html:
          referencedCssChunks = [];
          break;
      }
      const framework = c.framework;
      let bakeExtra: BakeExtra;
      if (framework === null) {
        bakeExtra = BakeExtra.default();
      } else if (isDevServer) {
        bakeExtra = BakeExtra.default();
      } else {
        const bakeIsRuntime = chunk.filesWithPartsInChunk.containsU32(INDEX_RUNTIME);
        let extra: BakeExtra = new BakeExtra(BakeRouteKind.NotRoute, bakeIsRuntime);
        if ((outputKind as OutputKind) === OutputKind.EntryPoint && side === Side.Server) {
          // Without server components there are no "use client"
          // boundaries, so the visitor would report every route as static.
          const next =
            framework.serverComponents !== null && !staticRouteVisitor.hasTransitiveUseClient(int(chunk.entryPoint & 0xffffffffn))
              ? BakeRouteKind.FullyStaticRoute
              : BakeRouteKind.Route;
          extra = extra.withRoute(next);
        }
        bakeExtra = extra;
      }
      const chunkIndex = outputFiles.insertForChunk(
        OutputFile.init(
          new Options(
            loader2,
            inputLoader,
            chunkHash,
            sourceMapIndex,
            bytecodeIndex,
            moduleInfoIndex,
            outputPath,
            /* sourceIndex */ 0xffffffff,
            /* size */ null,
            inputPath,
            /* displaySize */ x,
            outputKind,
            /* isExecutable */ x2,
            data,
            side,
            entryPointIndex,
            referencedCssChunks,
            bakeExtra,
          ),
        ),
      );
    }
    if (!isStandalone) outputFiles.insertAdditionalOutputFiles(c.graph.additionalOutputFiles);
  }
  // Only `StandaloneModuleGraph.toBytes` reads these.
  if (isCompile) {
    const [order, startupCount]: [Pinned<Vec<u32>>, u32] = chunkLoadOrder(
      chunks,
      outputFiles.outputFiles.all(),
      targetTargetIsBun(c.options.target),
    );
    const all = order.all();
    for (let chunkIndex = 0; chunkIndex < all.length; chunkIndex++) {
      const position = all[chunkIndex];
      const file = outputFiles.outputFiles.room[chunkIndex];
      file.loadOrder = position;
      file.loadsAtStartup = position < startupCount;
    }
  }
  // The internal modules the executable will carry bytecode for, as its builtins section has them.
  const builtins: Pinned<Builtins> | null | undefined =
    c.options.generateInternalModuleBytecode && compileModeIsExecutable(c.options.compileMode)
      ? builtinsOf(c.options.targetBuiltins)
      : undefined;
  const builtins2 = builtins !== undefined ? builtins : null;
  const internalModules: [Pinned<Vec<u32>>, Pinned<Builtins>] | null =
    builtins2 !== null ? [wantedInternalModules(c, builtins2), builtins2] : null;
  let linkedBytecode: Pinned<LinkedBytecode> | null = null;
  if (bytecodeOrder !== null) {
    const encoder = pinned(BytecodeLinkEncoderHandle.new(bytecodeOrder));
    sortPart(linkedBytecodeChunks.room, 0, linkedBytecodeChunks.length, (x, y) => {
      return orderOf(outputFiles.outputFiles.room[x[0]].loadOrder, outputFiles.outputFiles.room[y[0]].loadOrder);
    });
    const isEsm = c.options.outputFormat === Format.Esm;
    // What `IntermediateOutput.code` wrote where a text imports a chunk.
    const chunkPaths = pinned(new Vec<Pinned<Buf>>());
    chunkPaths.reserve(chunks.length);
    for (const chunk of chunks) {
      const publicPath = c.optionsForChunk(chunk).publicPath;
      const parts = cheapPrefixNormalizer(publicPath, chunk.finalRelPath);
      const buf = pinned(new Buf());
      for (const item of [parts[0], parts[1]] as const) buf.add(item);
      chunkPaths.push(buf);
    }
    sortPart(chunkPaths.room, 0, chunkPaths.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
    const bufs = chunkPaths.all();
    const chunkPaths2 = pinned(new Vec<Bytes>());
    chunkPaths2.reserve(bufs.length);
    for (const buf of bufs) chunkPaths2.push(buf.bytes());
    // Everything the link will hold is named in one go: the chunks, then the internal modules.
    const strings = linkedBytecodeChunks.all();
    const named = pinned(new Vec<Named>());
    named.reserve(strings.length);
    for (const string2 of strings) {
      named.push({
        kind: NamedKind.Chunk,
        text: valueAsSlice(outputFiles.outputFiles.room[string2[0]].value),
        isEsm,
        chunkPaths: chunkPaths2.all(),
      });
    }
    if (internalModules !== null) {
      const [wanted, builtins] = internalModules;
      for (const item of wanted.all()) {
        const module = builtins.module(item);
        named.push({ kind: NamedKind.InternalModule, value: module !== null ? module.source : OF_TEXT_TABLE });
      }
    }
    const names = pinned(namesOfAll(named.all()));
    const internalNames = pinned(names.splitOff(linkedBytecodeChunks.length));
    const roomy2 = pinned(roomy<u32>(linkedBytecodeChunks.length));
    const out = bytecodeOrderNamesOut();
    const linked: Pinned<LinkedBytecode> = new LinkedBytecode(
      encoder.moved(),
      /* outputFiles */ roomy2.moved(),
      internalNames.moved(),
      out !== null ? [out, new Buf()] : null,
    );
    const linkedBytecodeChunksStrings = linkedBytecodeChunks.all();
    const functionIdentitiess = names.all();
    const count = Math.min(linkedBytecodeChunksStrings.length, functionIdentitiess.length);
    for (let i = 0; i < count; i++) {
      const [chunkIndex, bytecodeIndex, sourceProviderUrl] = linkedBytecodeChunksStrings[i];
      const names = functionIdentitiess[i];
      const linkedNamesOut = linked.namesOut;
      if (linkedNamesOut !== null) {
        const linkedNamesOutNamesOut = linkedNamesOut[1];
        writeNamesOf(linkedNamesOutNamesOut, utf8BytesSlice(sourceProviderUrl.toUtf8()), names);
      }
      if (
        linked.encoder.addModule(
          c.options.outputFormat,
          valueAsSlice(outputFiles.outputFiles.room[chunkIndex].value),
          sourceProviderUrl,
          c.options.bytecodeDepth,
          c.options.optimizeBytecode,
          names,
        )
      ) {
        linked.outputFiles.push(bytecodeIndex);
        if (names === null) {
          // JavaScriptCore compiled what the parser here does not take: nothing of the chunk can be listed
          // in an order file, or placed by one.
          log.addWarningFmt(
            null,
            LOC_EMPTY,
            `the bytecode order files cannot place the functions of ${asUtf8(outputFiles.outputFiles.room[chunkIndex].destPath)}: they have no names`,
          );
        }
        continue;
      }
      outputFiles.outputFiles.room[chunkIndex].bytecodeIndex = 0xffffffff;
      log.addErrorFmt<Pinned<Source> | null>(
        null,
        LOC_EMPTY,
        `Failed to generate bytecode for ${asUtf8(outputFiles.outputFiles.room[chunkIndex].destPath)}`,
      );
    }
    linkedBytecode = linked;
  }
  if (isStandalone) {
    // For standalone mode, filter to HTML output files plus the .map files
    // of the inlined chunks (linked/external sourcemaps).
    // Deinit dropped items to free their heap allocations (paths, buffers).
    const result = pinned(outputFiles.take());
    let writeIdx: usize = 0;
    const len = result.length;
    for (let i = 0; i < len; i++) {
      // else: item at `i` will be dropped by truncate below (impl Drop handles deinit)
      if (result.room[i].loader === Loader.Html || result.room[i].outputKind === OutputKind.Sourcemap) {
        swap(result.room, writeIdx, i);
        writeIdx++;
      }
    }
    result.truncate(writeIdx);
    debugAssertNoPlaceholderLeft(c, result.all());
    return result.moved();
  }
  const result = pinned(outputFiles.take());
  if (internalModules !== null)
    appendInternalModuleBytecode(
      c,
      log,
      result,
      externalStringTable !== null ? encoderStringTableHandleGet() : null,
      linkedBytecode,
      internalModules,
    );
  let linkedBytecodePayload: Bytes | null = null;
  if (linkedBytecode !== null) {
    const linkedNamesOut = linkedBytecode.namesOut;
    if (linkedNamesOut !== null) {
      const [path, linkedNamesOutNamesOut] = linkedNamesOut;
      const path2 = zBoxFromBytes(path);
      const result = failureOf(() => File.writeFileFd(fdCwd(), zBoxAsZstr(path2), linkedNamesOutNamesOut.bytes()), ThrownSysErrorError);
      if (result instanceof ThrownSysErrorError) {
        const err = result.error;
        const p0 = zBoxAsBytes(path2);
        printTintedTo(Destination.Stderr, c => `${c.yellow}warn${c.r}${c.d}:${c.r} failed to write ${asUtf8(p0)}: ${displayed(err)}\n`);
        flush();
      }
    }
    const encoded = linkedBytecode.outputFiles;
    const finish = linkedBytecode.encoder.finish();
    if (finish !== null) {
      const { payload, entryOffsets } = finish;
      const regionEnds = copied6U32(finish.regionEnds);
      const { namedHotFunctions, functionsWithoutName } = finish;
      if (functionsWithoutName !== 0) {
        log.addWarningFmt(null, LOC_EMPTY, `the bytecode order files cannot place ${functionsWithoutName} functions: they have no names`);
      }
      // An order file of another program moves nothing: say so. (A share is not judged: a recording also lists
      // functions of Bun's internal modules, which are not part of every link.)
      const listed = bytecodeOrder !== null ? bytecodeOrder.hotFunctions.length : 0;
      if (listed !== 0 && namedHotFunctions === 0) {
        log.addWarningFmt(null, LOC_EMPTY, `none of the ${listed} functions the bytecode order files list is in this build`);
      }
      // `encoded` holds positions in the output file list (`insertForSourcemapOrBytecode`), which `result`
      // still is: a chunk's own file comes first, at the chunk's index, its `Bytecode` file after all of those.
      const all = encoded.all();
      const entryOffsetsAll = entryOffsets.all();
      const count = Math.min(all.length, entryOffsetsAll.length);
      for (let i = 0; i < count; i++) {
        const bytecodeFile = all[i];
        const entryOffset = entryOffsetsAll[i];
        if (bytecodeFile >= result.length) unreachable();
        result.room[bytecodeFile].bytecodeEntryOffset = entryOffset;
      }
      linkedBytecodePayload = payloadFile(payload, regionEnds);
    } else {
      log.addError(null, LOC_EMPTY, letters("Failed to encode the linked bytecode payload"));
      throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.BuildFailed });
    }
  }
  if (prelinkedGraph !== null) {
    const [bytes, chunkIndices] = prelinkedGraph;
    // `result[i]` is chunk `i`'s output file (see the chunk loop above).
    const all = chunkIndices.all();
    for (let moduleIndex = 0; moduleIndex < all.length; moduleIndex++) {
      const chunkIndex = all[moduleIndex];
      result.room[chunkIndex].prelinkedModuleIndex = moduleIndex >>> 0;
    }
    const buffer = pinned(Buf.ofText(".prelinked-module-graph"));
    result.push(
      OutputFile.init(
        new Options(
          Loader.File,
          Loader.File,
          /* hash */ null,
          /* sourceMapIndex */ null,
          /* bytecodeIndex */ null,
          /* moduleInfoIndex */ null,
          /* outputPath */ buffer.bytes(),
          /* sourceIndex */ 0xffffffff,
          /* size */ bytes.length,
          /* inputPath */ NOTHING,
          /* displaySize */ bytes.length >>> 0,
          OutputKind.PrelinkedModuleGraph,
          /* isExecutable */ false,
          { kind: OptionsDataKind.Buffer, data: bytes.bytes() },
          /* side */ null,
          /* entryPointIndex */ null,
          /* referencedCssChunks */ [],
          BakeExtra.default(),
        ),
      ),
    );
  }
  if (c.options.generatesModuleInfo()) {
    const bytes = pinned(moduleInfoStrings.serialize());
    const buffer = pinned(Buf.ofText(".module-info-strings"));
    result.push(
      OutputFile.init(
        new Options(
          Loader.File,
          Loader.File,
          /* hash */ null,
          /* sourceMapIndex */ null,
          /* bytecodeIndex */ null,
          /* moduleInfoIndex */ null,
          /* outputPath */ buffer.bytes(),
          /* sourceIndex */ 0xffffffff,
          /* size */ bytes.length,
          /* inputPath */ NOTHING,
          /* displaySize */ bytes.length >>> 0,
          OutputKind.ModuleInfoStringTable,
          /* isExecutable */ false,
          { kind: OptionsDataKind.Buffer, data: bytes.bytes() },
          /* side */ null,
          /* entryPointIndex */ null,
          /* referencedCssChunks */ [],
          BakeExtra.default(),
        ),
      ),
    );
  }
  const bytes = linkedBytecodePayload;
  if (bytes !== null) {
    const buffer = pinned(Buf.ofText(".bytecode-payload"));
    result.push(
      OutputFile.init(
        new Options(
          Loader.File,
          Loader.File,
          /* hash */ null,
          /* sourceMapIndex */ null,
          /* bytecodeIndex */ null,
          /* moduleInfoIndex */ null,
          /* outputPath */ buffer.bytes(),
          /* sourceIndex */ 0xffffffff,
          /* size */ bytes.length,
          /* inputPath */ NOTHING,
          /* displaySize */ bytes.length >>> 0,
          OutputKind.BytecodePayload,
          /* isExecutable */ false,
          { kind: OptionsDataKind.Buffer, data: bytes },
          /* side */ null,
          /* entryPointIndex */ null,
          /* referencedCssChunks */ [],
          BakeExtra.default(),
        ),
      ),
    );
  }
  if (externalStringTable !== null) {
    const bytes = encoderStringTableHandleTake(bytecodeOrder !== null ? bytecodeOrder.hotStrings.all() : []);
    const buffer = pinned(Buf.ofText(".bytecode-strings"));
    result.push(
      OutputFile.init(
        new Options(
          Loader.File,
          Loader.File,
          /* hash */ null,
          /* sourceMapIndex */ null,
          /* bytecodeIndex */ null,
          /* moduleInfoIndex */ null,
          /* outputPath */ buffer.bytes(),
          /* sourceIndex */ 0xffffffff,
          /* size */ bytes.length,
          /* inputPath */ NOTHING,
          /* displaySize */ bytes.length >>> 0,
          OutputKind.BytecodeStringTable,
          /* isExecutable */ false,
          { kind: OptionsDataKind.Buffer, data: bytes },
          /* side */ null,
          /* entryPointIndex */ null,
          /* referencedCssChunks */ [],
          BakeExtra.default(),
        ),
      ),
    );
  }
  debugAssertNoPlaceholderLeft(c, result.all());
  return result.moved();
}

class DuplicateEntry implements Value {
  constructor(readonly sources: Inline<Pinned<Vec<BackRef<Pinned<Chunk>, Pinned<Chunk>>>>>) {}

  become(this: Pinned<DuplicateEntry>, other: DuplicateEntry): void {
    this.sources.become(other.sources);
  }

  static default(): Pinned<DuplicateEntry> {
    return DuplicateEntry.default2();
  }

  static default2(): DuplicateEntry {
    "use inline";
    return new DuplicateEntry(new Vec<BackRef<Pinned<Chunk>, Pinned<Chunk>>>());
  }
}

/** Debug check: no in-memory output may still contain the per-build `uniqueKey` placeholder prefix. */
function debugAssertNoPlaceholderLeft(c: LinkerContext, files: Lasting<Pinned<OutputFile>[]>): void {
  "use inline";
}

/**
 * The link's one bytecode payload (`--bytecode-order`), and for each module added to it its `Bytecode` or
 * `BuiltinBytecode` output file.
 */
class LinkedBytecode implements Value {
  constructor(
    readonly encoder: Inline<Pinned<BytecodeLinkEncoderHandle>>,
    readonly outputFiles: Inline<Pinned<Vec<u32>>>,
    /** What the code of the internal modules that will join the link is called, in their order. */
    readonly internalNames: Inline<Pinned<Vec<FunctionIdentities | null>>>,
    /** `BUN_BYTECODE_ORDER_NAMES_OUT`, and what is written there. */
    public namesOut: [Bytes, Pinned<Buf>] | null,
  ) {}
}

/**
 * Returns the builtins section of the executable being built: `targetSection`, or this bun's
 * if `null`. Returns `null` if this bun can't compile that section's modules.
 */
function builtinsOf(targetSection: Bytes | null): Pinned<Builtins> | null {
  let builtins: Pinned<Builtins> | ThrownBuiltinsError;
  try {
    const host = Builtins.parse(NOTHING);
    builtins = targetSection !== null ? Builtins.parse(targetSection).requireSameEngine(host) : host;
  } catch (e) {
    if (!(e instanceof ThrownBuiltinsError)) throw e;
    builtins = e;
  }
  if (!(builtins instanceof ThrownBuiltinsError)) return builtins;
  const e = builtins.error;
  return null;
}

/** The internal modules the program imports, and the ones those import. */
function wantedInternalModules(c: LinkerContext, builtins: Pinned<Builtins>): Vec<u32> {
  const importRecords = multiArrayListItemsImportRecords(c.graph.ast);
  const wanted = pinned(new Vec<u32>());
  for (const sourceIndex of c.graph.reachableFiles.all()) {
    if (sourceIndex >= importRecords.length) continue;
    const records = importRecords[sourceIndex];
    for (const record of records.all()) {
      if (indexIsValid(record.sourceIndex) || record.path.text.length === 0) continue;
      const text = record.path.text;
      const alias = Alias.get(text, Target.Bun, false);
      let canonical: Bytes;
      if (alias !== null && isText(alias.path, "@vercel/fetch")) {
        // The one aliased npm specifier whose registry name is not the specifier (bundle-modules.ts).
        canonical = letters("vercel_fetch");
      } else if (alias !== null) {
        canonical = alias.path;
      } else if (alias === null && (record.tag === Tag.Builtin || hasPrefix(text, letters("node:")) || hasPrefix(text, letters("bun:")))) {
        canonical = text;
      } else {
        continue;
      }
      const id = builtins.find(canonical);
      if (id !== null) {
        if (!wanted.all().includes(id)) wanted.push(id);
      }
    }
  }
  let i: usize = 0;
  while (i < wanted.length) {
    const id = wanted.room[i];
    let start: usize;
    let end: usize;
    if (id < builtins.count) {
      start = u16At(builtins.depOffsets, id * 2);
      end = u16At(builtins.depOffsets, id * 2 + 2);
    } else {
      start = 0;
      end = 0;
    }
    const deps = builtins.deps;
    for (let i2 = start; i2 < end; i2++) {
      const dep = u16At(deps, i2 * 2);
      if (!wanted.all().includes(dep)) wanted.push(dep);
    }
    i++;
  }
  return wanted.moved();
}

/**
 * `--compile --bytecode`: the executable also carries ahead-of-time bytecode for the internal modules (node:fs, …) the
 * bundle imports and everything those can require (while loading or lazily later), so their first `require` decodes
 * instead of parsing. One
 * `OutputKind.BuiltinBytecode` per module; StandaloneModuleGraph::to_bytes lays them out and InternalModuleRegistry
 * picks them up by id. The modules, their ids and (when compiling for another platform) their sources come from the
 * builtins section of the executable the bundle is going into.
 */
function appendInternalModuleBytecode(
  c: LinkerContext,
  log: Log,
  outputFiles: Pinned<Vec<Pinned<OutputFile>>>,
  externalStrings: true | null,
  linkedBytecode: Pinned<LinkedBytecode> | null,
  given: [Pinned<Vec<u32>>, Pinned<Builtins>],
): void {
  const [wanted, builtins] = given;
  const targetSection = c.options.targetBuiltins;
  // `wanted`'s modules as the builtins section has them, and (for a link) what the order files call their code.
  const modules = mappedList<u32, Module | null>(wanted.all(), item => builtins.module(item));
  const all = wanted.all();
  for (let index = 0; index < all.length; index++) {
    const id = all[index];
    let bytecode: Bytes | null;
    if (linkedBytecode !== null) {
      // This executable's own builtins section has every module it has an id for.
      const module = modules.room[index];
      if (module === null) continue;
      // Another executable's builtins may be another version's, in a syntax the parser here does not take.
      const names = linkedBytecode.internalNames.room[index];
      linkedBytecode.internalNames.room[index] = null;
      if (names === null) {
        log.addWarningFmt(
          null,
          LOC_EMPTY,
          `the bytecode order files cannot place the functions of ${asUtf8(module.name)}: they have no names`,
        );
      }
      if (
        linkedBytecode.encoder.addInternalModule(
          id,
          module,
          targetSection !== null ? builtins.sourceStamp : null,
          c.options.bytecodeDepth,
          names,
        )
      ) {
        const namesOut = linkedBytecode.namesOut;
        if (namesOut !== null) {
          const namesOut2 = namesOut[1];
          writeNamesOf(namesOut2, module.name, names);
        }
        linkedBytecode.outputFiles.push(outputFiles.length);
        bytecode = NOTHING;
      } else {
        bytecode = null;
      }
    } else if (targetSection !== null) {
      const module = builtins.module(id);
      bytecode =
        module !== null
          ? generateInternalModuleBytecodeFromSource(module, builtins.sourceStamp, c.options.bytecodeDepth, externalStrings)
          : null;
    } else {
      bytecode = generateInternalModuleBytecode(id, c.options.bytecodeDepth, externalStrings);
    }
    if (bytecode === null) continue;
    const buffer = pinned(Buf.ofText(String(id)));
    outputFiles.push(
      OutputFile.init(
        new Options(
          Loader.File,
          Loader.Js,
          /* hash */ null,
          /* sourceMapIndex */ null,
          /* bytecodeIndex */ null,
          /* moduleInfoIndex */ null,
          /* outputPath */ buffer.bytes(),
          /* sourceIndex */ 0xffffffff,
          /* size */ bytecode.length,
          /* inputPath */ NOTHING,
          /* displaySize */ bytecode.length >>> 0,
          OutputKind.BuiltinBytecode,
          /* isExecutable */ false,
          { kind: OptionsDataKind.Buffer, data: bytecode },
          /* side */ null,
          /* entryPointIndex */ null,
          /* referencedCssChunks */ [],
          BakeExtra.default(),
        ),
      ),
    );
  }
}

/** Runs on the pool, for element `i` of `chunk.compileResultsForChunk`. */
function generateCompileResult(c: LinkerContext, chunks: Lasting<Pinned<Chunk>[]>, chunk: Pinned<Chunk>, i: usize): CompileResult {
  using worker = pinned(Worker.get(c.bundle));
  const content = chunk.content;
  switch (content.kind) {
    case ContentKind.Javascript: {
      const js = content.value;
      return generateCompileResultForJsChunk(worker.value, c, chunk, js.partsInChunkInOrder[i]);
    }
    case ContentKind.Css:
      return generateCompileResultForCssChunk(worker.value, c, chunk, i);
    case ContentKind.Html:
      return generateCompileResultForHtmlChunk(c, chunk, chunks);
  }
  unreachable();
}

/**
 * Position of each chunk in the order a `--compile` executable is expected to
 * load it: the entry point's static cross-chunk imports in evaluation order,
 * then the closures of its dynamic imports (`import()` and split `require()`
 * chunks), breadth-first. The standalone
 * module graph lays modules out by this so booting faults in one run of pages
 * rather than one page per chunk scattered across the payload. Also returns
 * how many of the positions make up the static closure of the entry point
 * the executable runs: the first server-side one, as `toBytes` picks it.
 * `output_files[i]` is chunk `i`'s output file.
 */
function chunkLoadOrder(
  chunks: Lasting<Pinned<Chunk>[]>,
  outputFiles: Lasting<Pinned<OutputFile>[]>,
  targetIsBun: boolean,
): [Pinned<Vec<u32>>, u32] {
  let visited = autoBitSetInitEmpty(chunks.length);
  const order = pinned(roomy<u32>(chunks.length));
  const { length: to, length: to2 } = chunks;
  const all = pinned(new Vec<u32>());
  for (let item = 0; item < to; item++) {
    const file = outputFiles[item];
    if (!(file.outputKind === OutputKind.EntryPoint && (file.side === Side.Client) === false)) continue;
    all.push(item >>> 0);
  }
  for (let item = 0; item < to2; item++) {
    const file = outputFiles[item];
    if (!((file.outputKind as OutputKind) === OutputKind.EntryPoint && (file.side === Side.Client) === true)) continue;
    all.push(item >>> 0);
  }
  const dynamicFrontier = pinned(new VecDeque<u32>(all.moved(), 0));
  const stack = pinned(new Vec<[u32, usize]>());
  let startupCount: u32 | null = null;
  for (let root: u32 | null = dynamicFrontier.popFront(); root !== null; root = dynamicFrontier.popFront()) {
    if (autoBitSetIsSet(visited, root)) continue;
    visited = autoBitSetSet(visited, root);
    stack.push([root, 0]);
    // Post-order over static imports: a module's dependencies evaluate before it.
    while (stack.length > 0) {
      const chunkIndex = stack.room[stack.length - 1][0];
      const nextImport = stack.room[stack.length - 1][1];
      const crossChunkImports = chunks[chunkIndex].crossChunkImports;
      if (nextImport < crossChunkImports.length) {
        const import_ = crossChunkImports.room[nextImport];
        const last = stack.length - 1;
        if (stack.length === 0) unreachable();
        stack.room[last] = [stack.room[last][0], stack.room[last][1] + 1];
        const dep = import_.chunkIndex;
        // An HTML import puts browser-side chunks in a server build;
        // those never load anything through `import.meta.require`.
        const importerIsBun = targetIsBun && outputFiles[chunkIndex].side !== Side.Client;
        if (importKindCanBeLazyChunk(import_.importKind, importerIsBun)) {
          dynamicFrontier.all.push(dep);
        } else if (!autoBitSetIsSet(visited, dep)) {
          visited = autoBitSetSet(visited, dep);
          stack.push([dep, 0]);
        }
      } else {
        if (stack.length > 0) stack.pop();
        order.push(chunkIndex);
      }
    }
    // The first root is the entry point; everything placed so far is its static closure.
    if (startupCount === null) startupCount = order.length;
  }
  const end = chunks.length;
  for (let chunkIndex = 0; chunkIndex < end; chunkIndex++) if (!autoBitSetIsSet(visited, chunkIndex)) order.push(chunkIndex);
  const position = pinned(vecOf(filled<u32>(chunks.length, 0)));
  const orderAll = order.all();
  for (let i = 0; i < orderAll.length; i++) {
    const chunkIndex = orderAll[i];
    position.room[chunkIndex] = i >>> 0;
  }
  return [position, startupCount ?? 0];
}

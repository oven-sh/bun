"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, kept } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../rust/highway.ts";
import { ToRef } from "../../../rust/pointers.ts";
import { mappedList, pinned } from "../../../rust/vec.ts";
import { int, letters, subarray } from "dough";
import { LOC_EMPTY, type Log, type Source } from "../../ast/index.ts";
import { Loader } from "../../ast/loader.ts";
import { encodeAppend, encodeLen } from "../../base64/index.ts";
import { describedFmt_U8s } from "../../bun-core/comptime-string-map.ts";
import { quote } from "../../bun-core/fmt.ts";
import { immutableConcat } from "../../bun-core/string/immutable.ts";
import { CoreString, utf8BytesSlice } from "../../bun-core/string/index.ts";
import { type Fd, genericIndexInit } from "../../bun-core/util.ts";
import { Side } from "../bundle-v2.ts";
import {
  type Chunk,
  type CodeResult,
  ContentKind,
  FLAGS_IS_EXECUTABLE,
  type IntermediateOutput,
  ReferencePathStyle,
  SourceMapShiftTracking,
  contentLoader,
  contentSourcemap,
  entryPointIsEntryPoint,
  intermediateOutputCode,
  intermediateOutputCodeStandalone_OptionMutUsize,
  intermediateOutputDefault,
  referencePathStyleForChunk,
  sourceMapShiftTrackingForSourceMap,
} from "../chunk.ts";
import { ErrorKind, ThrownBundlerErrorError, errorFrom, errorFromSysErrorError } from "../error.ts";
import { multiArrayListItemsLoader, multiArrayListItemsSource } from "../graph.ts";
import { EXTENSION, OutputKind, cheapPrefixNormalizer, frame } from "../index.ts";
import type { LinkerContext } from "../linker-context.ts";
import type { OutputFileList } from "./output-file-list-builder.ts";
import { ThrownOutputFileListError } from "./records.ts";
import { SourceMapOption } from "../options.ts";
import {
  BakeExtra,
  Options,
  type OptionsData,
  OptionsDataKind,
  OutputFile,
  type OutputFileValue,
  ValueKind,
  getBytesOfValue,
} from "../output-file.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { generateCachedBytecode } from "../../model/bundler/bundle-v2/bv2-impl/dispatch.ts";
import { basename, dirnameOrRoot } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { Dir, OpenDirOptions } from "../../sys/dir.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import {
  CREAT,
  CloseOnDrop,
  O_CLOEXEC,
  PathOrFileDescriptorKind,
  TRUNC,
  WRONLY,
  WriteFileArgs,
  WriteFileDataKind,
  openat,
  systemErrnoFrom,
  writeFile,
} from "../../sys/index.ts";
import { hash as wyhashHash } from "../../wyhash/index.ts";

export function writeOutputFilesToDisk(
  c: LinkerContext,
  log: Log,
  rootPath: Bytes,
  chunks: Lasting<Pinned<Chunk>[]>,
  outputFiles: Pinned<OutputFileList>,
  standaloneChunkContents: Lasting<(Bytes | null)[]> | null,
  standaloneSourcemaps: Lasting<(Bytes | null)[]>,
): void {
  let kept2: Pinned<Dir> | null = null;
  let rootDir: Pinned<Dir>;
  try {
    let dir: Pinned<Dir> | ThrownSysErrorError;
    try {
      const made = Dir.cwd();
      kept2 = made;
      dir = made.makeOpenPath(rootPath, OpenDirOptions.default());
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      dir = e;
    }
    if (!(dir instanceof ThrownSysErrorError)) {
      rootDir = dir;
    } else {
      const e = dir.error;
      if (systemErrnoFrom(e.clone()) === SystemErrno.ENOTDIR) {
        log.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `Could not create the output directory ${displayed(quote(rootPath))}: a file has that name. Choose another outdir, or delete the file`,
        );
      } else {
        log.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `Could not create the output directory ${displayed(quote(rootPath))}: ${formatted(f => describedFmt_U8s(e.getName(), f))}`,
        );
      }
      throw new ThrownBundlerErrorError(errorFromSysErrorError(e));
    }
  } finally {
    if (kept2 !== null) kept2.drop();
  }
  using rootDir2: Pinned<Dir> = rootDir;
  // `code()`/`code_standalone()` take both `chunk` (an element of `chunks`)
  // and `chunks` as
  // `&Chunk` / `&[Chunk]` (read-only), so iterate by index and reborrow
  // shared; the only per-chunk mutation is the `intermediateOutput`
  // take/restore done via `chunks[i]`.
  const chunksLen = chunks.length;
  for (let chunkIndexInChunksList = 0; chunkIndexInChunksList < chunksLen; chunkIndexInChunksList++) {
    const chunk = chunks[chunkIndexInChunksList];
    // In standalone mode, only write HTML chunks to disk.
    // Insert placeholder output files for non-HTML chunks to keep indices aligned.
    if (standaloneChunkContents !== null && chunk.content.kind !== ContentKind.Html) {
      // The chunk itself is inlined into the HTML document, but its .map
      // file (linked/external sourcemaps) is still written to disk.
      let outputSourceMap: Bytes | null;
      if (chunkIndexInChunksList < standaloneSourcemaps.length) {
        const old = standaloneSourcemaps[chunkIndexInChunksList];
        standaloneSourcemaps[chunkIndexInChunksList] = null;
        outputSourceMap = old;
      } else {
        outputSourceMap = null;
      }
      let sourceMapIndex: u32 | null;
      if (outputSourceMap !== null) {
        const sourceMapFinalRelPath = immutableConcat([chunk.finalRelPath, letters(".map")]);
        const relParent = dirnameOrRoot(sourceMapFinalRelPath);
        if (relParent.length !== 0) {
          let result: true | ThrownSysErrorError;
          try {
            rootDir.makePath(relParent);
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            result = e;
          }
          if (result instanceof ThrownSysErrorError) {
            const e = result.error;
            log.addErrorFmt<Pinned<Source> | null>(
              null,
              LOC_EMPTY,
              `Could not create the directory ${displayed(quote(relParent))} for the source map ${displayed(quote(sourceMapFinalRelPath))}: ${formatted(f => describedFmt_U8s(e.getName(), f))}`,
            );
            throw new ThrownBundlerErrorError(errorFromSysErrorError(e));
          }
        }
        let result: true | ThrownSysErrorError;
        try {
          const fd = rootDir.fd;
          const self = pinned(GenericPath.fromU8(sourceMapFinalRelPath));
          File.writeFileFd(fd, self.asSlice(), outputSourceMap);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          result = e;
        }
        if (result instanceof ThrownSysErrorError) {
          log.addSysError(result.error, `writing sourcemap for chunk ${displayed(quote(chunk.finalRelPath))}`);
          throw new ThrownBundlerErrorError({ kind: ErrorKind.WriteFailed });
        }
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
                /* outputPath */ sourceMapFinalRelPath,
                /* sourceIndex */ 0xffffffff,
                /* size */ outputSourceMap.length,
                immutableConcat([inputPath, letters(".map")]),
                /* displaySize */ 0,
                OutputKind.Sourcemap,
                /* isExecutable */ false,
                { kind: OptionsDataKind.Saved, value: 0 },
                Side.Client,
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
            contentLoader(chunk.content),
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
            { kind: OptionsDataKind.Saved, value: 0 },
            Side.Client,
            /* entryPointIndex */ null,
            /* referencedCssChunks */ [],
            BakeExtra.default(),
          ),
        ),
      );
      continue;
    }
    const relParent = dirnameOrRoot(chunk.finalRelPath);
    if (relParent.length !== 0) {
      let result: true | ThrownSysErrorError;
      try {
        rootDir.makePath(relParent);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (result instanceof ThrownSysErrorError) {
        const e = result.error;
        log.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `Could not create the directory ${displayed(quote(relParent))} for the chunk ${displayed(quote(chunk.finalRelPath))}: ${formatted(f => describedFmt_U8s(e.getName(), f))}`,
        );
        throw new ThrownBundlerErrorError(errorFromSysErrorError(e));
      }
    }
    const displaySize: Gc<Ref<usize>> = new Ref<usize>(0);
    const resolverOpts = c.resolver.opts;
    const publicPath = c.optionsForChunk(chunk).publicPath;
    // Take `intermediateOutput` by value so its `&mut self` is
    // disjoint from the `&chunks[i]` / `&[Chunk]` reads below.
    const old = chunks[chunkIndexInChunksList].intermediateOutput;
    chunks[chunkIndexInChunksList].intermediateOutput = intermediateOutputDefault();
    let intermediateOutput = old;
    const chunksChunk = chunks[chunkIndexInChunksList];
    const parseGraph = c.bundle.graph;
    let codeResult: Pinned<CodeResult>;
    const mode = (chunksChunk.flags & FLAGS_IS_EXECUTABLE) === FLAGS_IS_EXECUTABLE ? 493 : 420;
    const isOnlyWritten =
      contentSourcemap(chunksChunk.content, c.options.sourceMaps) === SourceMapOption.None && !c.options.generateBytecodeCache;
    using file = new ChunkFile(rootDir.fd, chunksChunk.finalRelPath, mode);
    if (standaloneChunkContents !== null) {
      const ref = new Ref<IntermediateOutput>(intermediateOutput);
      const standalone = pinned(
        intermediateOutputCodeStandalone_OptionMutUsize(
          ref,
          null,
          c.bundle,
          c.graph,
          publicPath,
          chunksChunk,
          chunks,
          new ToRef<usize>(displaySize),
          ReferencePathStyle.ImporterRelative,
          SourceMapShiftTracking.Disabled,
          standaloneChunkContents,
        ),
      );
      intermediateOutput = ref.value;
      codeResult = standalone;
    } else {
      const ref = new Ref<IntermediateOutput>(intermediateOutput);
      const refCode = pinned(
        intermediateOutputCode(
          ref,
          null,
          c.bundle,
          c.graph,
          publicPath,
          chunksChunk,
          chunks,
          new ToRef<usize>(displaySize),
          referencePathStyleForChunk(chunksChunk, resolverOpts.compile),
          sourceMapShiftTrackingForSourceMap(contentSourcemap(chunksChunk.content, c.options.sourceMaps)),
          isOnlyWritten ? code => file.write(code) : null,
        ),
      );
      intermediateOutput = ref.value;
      codeResult = refCode;
    }
    // Tail of the loop body needs `&mut chunk` (`outputSourceMap.finalize()`);
    // no `&[Chunk]` is needed past this point so an exclusive reborrow is fine.
    const chunk2 = chunks[chunkIndexInChunksList];
    chunk2.intermediateOutput = intermediateOutput;
    let sourceMapOutputFile: Pinned<OutputFile> | null = null;
    const all = entryPointIsEntryPoint(chunk2.entryPoint)
      ? multiArrayListItemsSource(parseGraph.inputFiles)[int(chunk2.entryPoint & 0xffffffffn)].path.text
      : chunk2.finalRelPath;
    const inputPath = kept(all);
    const tag = contentSourcemap(chunk2.content, c.options.sourceMaps);
    switch (tag) {
      case SourceMapOption.External:
      case SourceMapOption.Linked: {
        const outputSourceMap = chunk2.outputSourceMap.finalize(codeResult.shifts.all());
        const sourceMapFinalRelPath = immutableConcat([chunk2.finalRelPath, letters(".map")]);
        if ((tag as SourceMapOption) === SourceMapOption.Linked) {
          let a: Bytes;
          let b: Bytes;
          if (publicPath.length !== 0) {
            const prefixNormalizer = cheapPrefixNormalizer(publicPath, sourceMapFinalRelPath);
            a = prefixNormalizer[0];
            b = prefixNormalizer[1];
          } else {
            a = NOTHING;
            b = basename(sourceMapFinalRelPath);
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
        let result: true | ThrownSysErrorError;
        try {
          const fd = rootDir.fd;
          const self = pinned(GenericPath.fromU8(sourceMapFinalRelPath));
          File.writeFileFd(fd, self.asSlice(), outputSourceMap);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          result = e;
        }
        if (result instanceof ThrownSysErrorError) {
          log.addSysError(result.error, `writing sourcemap for chunk ${displayed(quote(chunk2.finalRelPath))}`);
          throw new ThrownBundlerErrorError({ kind: ErrorKind.WriteFailed });
        }
        sourceMapOutputFile = OutputFile.init(
          new Options(
            Loader.Json,
            Loader.File,
            /* hash */ null,
            /* sourceMapIndex */ null,
            /* bytecodeIndex */ null,
            /* moduleInfoIndex */ null,
            /* outputPath */ sourceMapFinalRelPath,
            /* sourceIndex */ 0xffffffff,
            /* size */ outputSourceMap.length,
            immutableConcat([inputPath, letters(".map")]),
            /* displaySize */ 0,
            OutputKind.Sourcemap,
            /* isExecutable */ false,
            { kind: OptionsDataKind.Saved, value: 0 },
            Side.Client,
            /* entryPointIndex */ null,
            /* referencedCssChunks */ [],
            BakeExtra.default(),
          ),
        );
        break;
      }
      case SourceMapOption.Inline: {
        const outputSourceMap = chunk2.outputSourceMap.finalize(codeResult.shifts.all());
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
    let bytecodeOutputFile: Pinned<OutputFile> | null;
    block: {
      if (c.options.generateBytecodeCache) {
        if (c.chunkGetsBytecode(chunk2)) {
          const sourceProviderUrl = CoreString.createFormat(`${asUtf8(chunk2.finalRelPath)}${EXTENSION}`);
          const bytecode = generateCachedBytecode(
            c.options.outputFormat,
            codeResult.buffer,
            sourceProviderUrl,
            c.options.bytecodeDepth,
            c.options.optimizeBytecode,
            null,
          );
          if (bytecode !== null) {
            const bytecode2 = frame(bytecode);
            const sourceProviderUrlStr = sourceProviderUrl.toUtf8();
            const bytecodePath = immutableConcat([chunk2.finalRelPath, bytesNear(EXTENSION)]);
            let result: usize | ThrownSysErrorError;
            try {
              result = writeFile(
                new WriteFileArgs(
                  { kind: WriteFileDataKind.Buffer, buffer: bytecode2 },
                  /* dirfd */ rootDir.fd,
                  { kind: PathOrFileDescriptorKind.Path, value: bytecodePath },
                  /* mode */ (chunk2.flags & FLAGS_IS_EXECUTABLE) === FLAGS_IS_EXECUTABLE ? 493 : 420,
                ),
              );
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              result = e;
            }
            if (!!(result instanceof ThrownSysErrorError)) {
              const e = result.error;
              log.addErrorFmt<Pinned<Source> | null>(
                null,
                LOC_EMPTY,
                `Could not write the bytecode of the chunk ${displayed(quote(chunk2.finalRelPath))}: ${displayed(e)}`,
              );
              throw new ThrownBundlerErrorError({ kind: ErrorKind.WriteFailed });
            }
            const inputPathBuf = pinned(new Buf());
            addAsUtf8(inputPathBuf, chunk2.finalRelPath);
            inputPathBuf.addText(EXTENSION);
            const bytes = utf8BytesSlice(sourceProviderUrlStr);
            const hash2 = chunk2.template.placeholder.hash;
            const outputPath = kept(bytes);
            const hash = hash2 !== null ? chunk2.template.contentHash(wyhashHash(bytecode2)) : null;
            const size = bytecode2.length;
            const displaySize = bytecode2.length >>> 0;
            const data: OptionsData = { kind: OptionsDataKind.Saved, value: 0 };
            const referencedCssChunks: Lasting<u32[]> = [];
            const bakeExtra = BakeExtra.default();
            bytecodeOutputFile = OutputFile.init(
              new Options(
                Loader.File,
                Loader.File,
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
                /* side */ null,
                /* entryPointIndex */ null,
                referencedCssChunks,
                bakeExtra,
              ),
            );
            break block;
          }
        }
      }
      bytecodeOutputFile = null;
      break block;
    }
    file.write(codeResult.buffer);
    const failure = file.failure;
    if (failure !== null) {
      log.addSysError(failure.error, `writing chunk ${displayed(quote(chunk2.finalRelPath))}`);
      throw new ThrownBundlerErrorError({ kind: ErrorKind.WriteFailed });
    }
    let sourceMapIndex: u32 | null;
    if (sourceMapOutputFile !== null) {
      try {
        sourceMapIndex = outputFiles.insertForSourcemapOrBytecode(sourceMapOutputFile);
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
      try {
        bytecodeIndex = outputFiles.insertForSourcemapOrBytecode(f2);
      } catch (e) {
        if (!(e instanceof ThrownOutputFileListError)) throw e;
        throw new ThrownBundlerErrorError(errorFrom());
      }
    } else {
      bytecodeIndex = null;
    }
    const outputKind = c.chunkOutputKind(chunk2);
    chunk2.finalOutputSize = file.size;
    const outputPath = kept(chunk2.finalRelPath);
    const inputLoader = entryPointIsEntryPoint(chunk2.entryPoint)
      ? multiArrayListItemsLoader(parseGraph.inputFiles)[int(chunk2.entryPoint & 0xffffffffn)]
      : Loader.Js;
    const hash2 = chunk2.template.placeholder.hash;
    const loader2 = contentLoader(chunk2.content);
    const size = file.size;
    const x = displaySize.value >>> 0;
    const isExecutable = (chunk2.flags & FLAGS_IS_EXECUTABLE) !== 0;
    const data: OptionsData = { kind: OptionsDataKind.Saved, value: 0 };
    const side = c.chunkSide(chunk2);
    let entryPointIndex: u32 | null;
    if (outputKind === OutputKind.EntryPoint) {
      // Server-components builds insert 2 extra synthetic sources
      // before user entry points, so the source-index offset is 3.
      const framework = c.framework;
      const offset = framework !== null && framework.serverComponents !== null ? 3 : 1;
      entryPointIndex = (int(chunk2.entryPoint & 0xffffffffn) - offset) >>> 0;
    } else {
      entryPointIndex = null;
    }
    const content = chunk2.content;
    let referencedCssChunks: Lasting<u32[]>;
    switch (content.kind) {
      case ContentKind.Javascript:
        // `Index` is `#[repr(transparent)]` over u32.
        referencedCssChunks = mappedList<u32, u32>(content.value.cssChunks, item => genericIndexInit(item)).all();
        break;
      case ContentKind.Css:
      case ContentKind.Html:
        referencedCssChunks = [];
        break;
    }
    const chunkIndex = outputFiles.insertForChunk(
      OutputFile.init(
        new Options(
          loader2,
          inputLoader,
          hash2,
          sourceMapIndex,
          bytecodeIndex,
          /* moduleInfoIndex */ null,
          outputPath,
          /* sourceIndex */ 0xffffffff,
          size,
          inputPath,
          /* displaySize */ x,
          outputKind,
          isExecutable,
          data,
          side,
          entryPointIndex,
          referencedCssChunks,
          BakeExtra.default(),
        ),
      ),
    );
    // We want the chunk index to remain the same in `outputFiles` so the indices in `OutputFile.referencedCssChunks` work.
    // In standalone mode, non-HTML chunks are skipped so this invariant doesn't apply.
  }
  // In standalone mode, additional output files (assets) are inlined into the HTML.
  if (standaloneChunkContents !== null) return;
  const additionalStart = outputFiles.additionalOutputFilesStart;
  const additionalLen = outputFiles.outputFiles.length - additionalStart;
  outputFiles.totalInsertions = (outputFiles.totalInsertions + additionalLen) >>> 0;
  const additionalOutputFiles = subarray(outputFiles.outputFiles.room, additionalStart, outputFiles.outputFiles.length);
  const all = c.graph.additionalOutputFiles.all();
  const count = Math.min(all.length, additionalOutputFiles.length);
  for (let i = 0; i < count; i++) {
    const src = all[i];
    const dest = additionalOutputFiles[i];
    const x = src.value;
    let bytes: Bytes;
    if (x.kind === ValueKind.Buffer) {
      const old = getBytesOfValue(src.value);
      src.value = { kind: ValueKind.Buffer, bytes: NOTHING } as OutputFileValue;
      bytes = old;
    } else {
      bytes = NOTHING;
    }
    // `defer src.value.buffer.arena.free(bytes)` — `bytes` is now an
    // owned Box that drops at end of scope.
    const relParent = dirnameOrRoot(src.destPath);
    if (relParent.length !== 0) {
      let result: true | ThrownSysErrorError;
      try {
        rootDir.makePath(relParent);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (result instanceof ThrownSysErrorError) {
        const e = result.error;
        log.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `Could not create the directory ${displayed(quote(relParent))} for the file ${displayed(quote(src.destPath))}: ${formatted(f => describedFmt_U8s(e.getName(), f))}`,
        );
        throw new ThrownBundlerErrorError(errorFromSysErrorError(e));
      }
    }
    let result: true | ThrownSysErrorError;
    try {
      const fd = rootDir.fd;
      const self = pinned(GenericPath.fromU8(src.destPath));
      File.writeFileFd(fd, self.asSlice(), bytes);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
    if (result instanceof ThrownSysErrorError) {
      log.addSysError(result.error, `writing file ${displayed(quote(cowDeref_U8s(src.srcPath)))}`);
      throw new ThrownBundlerErrorError({ kind: ErrorKind.WriteFailed });
    }
    const bytesLen = bytes.length;
    const old = pinned(src.moved());
    src.become(OutputFile.zeroValue());
    dest.become(old);
    dest.value = { kind: ValueKind.Saved } as OutputFileValue;
    dest.size = bytesLen;
  }
}

/** Is made by the first write. */
class ChunkFile {
  private opened: Pinned<File> | null = null;
  size: usize = 0;
  /** Nothing is written after it. */
  failure: ThrownSysErrorError | null = null;

  constructor(
    private readonly dir: Fd,
    private readonly path: Bytes,
    private readonly mode: u32,
  ) {}

  write(code: Bytes): void {
    if (this.failure !== null) return;
    try {
      this.opened ??= pinned(
        File.fromFd(openat(this.dir, pinned(GenericPath.fromU8(this.path)).asSlice(), WRONLY | CREAT | TRUNC | O_CLOEXEC, this.mode)),
      );
      this.opened.writeAll(code);
      this.size += code.length;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      this.failure = e;
    }
  }

  [Symbol.dispose](): void {
    if (this.opened !== null) pinned(CloseOnDrop.from(this.opened)).drop();
  }
}

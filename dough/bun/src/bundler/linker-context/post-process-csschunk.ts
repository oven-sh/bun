"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { Ref, caught, unreachable } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { indexInit, indexIsValid } from "../../ast/base.ts";
import { handleOom2, handleOom_IntermediateOutputBundlerErrorError } from "../../bun-core/global.ts";
import { contains } from "../../bun-core/string/immutable.ts";
import { StringJoiner, Watcher } from "../../bun-core/string/string-joiner.ts";
import { CompileResultForSourceMap, compileResultCode, compileResultSourceIndex, compileResultSourceMapChunk } from "../bundle-v2.ts";
import { type Chunk as BundlerChunkChunk, IntermediateOutputKind } from "../chunk.ts";
import { ThrownBundlerErrorError } from "../error.ts";
import { multiArrayListItemsSource } from "../graph.ts";
import { type GenerateChunkCtx, LinkerOptionsMode } from "../linker-context.ts";
import { SourceMapOption } from "../options.ts";
import type { Worker } from "../thread-pool.ts";
import { MultiArrayListCompileResultForSourceMap } from "../../collections/index.ts";
import { aliasableBoxAsPtr } from "../../ptr/index.ts";
import type { Chunk as SourcemapChunkChunk } from "../../sourcemap/chunk.ts";
import {
  LineColumnOffset,
  type LineColumnOffsetOptional,
  LineColumnOffsetOptionalKind,
  lineColumnOffsetOptionalAdvance,
  lineColumnOffsetOptionalReset,
} from "../../sourcemap/index.ts";

/** This runs after we've already populated the compile results */
export function postProcessCssChunk(ctx: GenerateChunkCtx, worker: Worker, chunk: Pinned<BundlerChunkChunk>): void {
  const c = ctx.c;
  // Avoid FRU `..Default.default()` — StringJoiner impls Drop (E0509).
  const j = StringJoiner.default();
  j.watcher.become(new Watcher(chunk.uniqueKey, false));
  let lineOffset: LineColumnOffsetOptional =
    c.options.sourceMaps !== SourceMapOption.None
      ? { kind: LineColumnOffsetOptionalKind.Value, value: LineColumnOffset.default() }
      : { kind: LineColumnOffsetOptionalKind.Null };
  let newlineBeforeComment: boolean = false;
  // TODO: css banner
  // if len(c.options.CSSBanner) > 0 {
  //     prevOffset.AdvanceString(c.options.CSSBanner)
  //     j.AddString(c.options.CSSBanner)
  //     prevOffset.AdvanceString("\n")
  //     j.AddString("\n")
  // }
  // TODO: (this is where we would put the imports)
  // Generate any prefix rules now
  // (THIS SHOULD BE SET WHEN GENERATING PREFIX RULES!)
  // newline_before_comment = true;
  // TODO: meta
  // Concatenate the generated CSS chunks together
  const compileResults = chunk.compileResultsForChunk;
  const compileResultsForSourceMap = pinned(
    new MultiArrayListCompileResultForSourceMap(
      new Vec<Pinned<SourcemapChunkChunk>>(),
      /* generatedOffset */ new Vec<LineColumnOffset>(),
      /* sourceIndex */ new Vec<u32>(),
      /* len */ 0,
    ),
  );
  const more = Math.max(compileResults.length - compileResultsForSourceMap.len, 0);
  compileResultsForSourceMap.sourceMapChunk.reserve(more);
  compileResultsForSourceMap.generatedOffset.reserve(more);
  compileResultsForSourceMap.sourceIndex.reserve(more);
  handleOom2(true);
  const sources = multiArrayListItemsSource(c.bundle.graph.inputFiles);
  for (const compileResult of compileResults) {
    const sourceIndex = compileResultSourceIndex(compileResult);
    if (c.options.mode === LinkerOptionsMode.Bundle && !c.options.minifyWhitespace && indexIsValid(indexInit<u32>(sourceIndex))) {
      if (newlineBeforeComment) {
        j.pushStatic(letters("\n"));
        const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
        ref.value = lineColumnOffsetOptionalAdvance(ref.value, letters("\n"));
        lineOffset = ref.value;
      }
      const pretty = sources[sourceIndex].path.pretty;
      j.pushStatic(letters("/* "));
      const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
      ref.value = lineColumnOffsetOptionalAdvance(ref.value, letters("/* "));
      lineOffset = ref.value;
      // A `*/` in the path would terminate the comment early and let the
      // rest of the path be parsed as CSS in the bundled output.
      if (contains(pretty, letters("*/"))) {
        const escaped = pinned(new Buf(pretty.length + 1));
        for (const byte of pretty) {
          if (byte === ch("/") && escaped.length > 0 && escaped.room[escaped.length - 1] === ch("*")) escaped.push(ch("\\"));
          escaped.push(byte);
        }
        const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
        ref.value = lineColumnOffsetOptionalAdvance(ref.value, escaped.bytes());
        lineOffset = ref.value;
        j.pushOwned(escaped.bytes());
      } else {
        j.pushStatic(pretty);
        const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
        ref.value = lineColumnOffsetOptionalAdvance(ref.value, pretty);
        lineOffset = ref.value;
      }
      j.pushStatic(letters(" */\n"));
      const ref2 = new Ref<LineColumnOffsetOptional>(lineOffset);
      ref2.value = lineColumnOffsetOptionalAdvance(ref2.value, letters(" */\n"));
      lineOffset = ref2.value;
    }
    if (compileResultCode(compileResult).length !== 0) newlineBeforeComment = true;
    // Save the offset to the start of the stored JavaScript
    // code() borrows from
    // compile_results which outlives the joiner; treat as static (no copy/free).
    j.pushStatic(compileResultCode(compileResult));
    const sourceMapChunk = compileResultSourceMapChunk(compileResult);
    if (sourceMapChunk !== null) {
      if (c.options.sourceMaps !== SourceMapOption.None) {
        if (lineOffset.kind !== LineColumnOffsetOptionalKind.Value) unreachable();
        let generatedOffset: LineColumnOffset;
        // Guaranteed `Value` here
        // because `source_maps != None` implies `lineOffset` was
        // initialised to `Value(_)` above.
        generatedOffset = lineOffset.value;
        const row = new CompileResultForSourceMap(sourceMapChunk, generatedOffset, compileResultSourceIndex(compileResult));
        compileResultsForSourceMap.sourceMapChunk.push(row.sourceMapChunk);
        compileResultsForSourceMap.generatedOffset.push(row.generatedOffset);
        compileResultsForSourceMap.sourceIndex.push(row.sourceIndex);
        compileResultsForSourceMap.len++;
        handleOom2(true);
      }
      const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
      ref.value = lineColumnOffsetOptionalReset(ref.value);
      lineOffset = ref.value;
    } else {
      const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
      ref.value = lineColumnOffsetOptionalAdvance(ref.value, compileResultCode(compileResult));
      lineOffset = ref.value;
    }
  }
  // Make sure the file ends with a newline
  j.ensureNewlineAtEnd();
  aliasableBoxAsPtr();
  const j2 = j.detachLifetime();
  const result = caught(
    () => c.breakOutputIntoPieces(true, j2, ctx.chunks.get<Lasting<Pinned<BundlerChunkChunk>[]>>().length),
    ThrownBundlerErrorError,
  );
  chunk.intermediateOutput = handleOom_IntermediateOutputBundlerErrorError(result);
  // TODO: meta contents
  chunk.isolatedHash = c.generateIsolatedHash(chunk);
  // chunk.flags.is_executable = is_executable;
  if (c.options.sourceMaps !== SourceMapOption.None) {
    const canHaveShifts = chunk.intermediateOutput.kind === IntermediateOutputKind.Pieces;
    chunk.outputSourceMap.become(
      c.generateSourceMapForChunk(chunk.isolatedHash, worker, compileResultsForSourceMap, c.resolver.opts.outputDir, canHaveShifts),
    );
  }
}

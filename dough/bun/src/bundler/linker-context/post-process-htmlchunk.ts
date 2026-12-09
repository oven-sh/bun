"use on demand";
"use among threads";
import { caught } from "../../../rust/core.ts";
import { handleOom_IntermediateOutputBundlerErrorError } from "../../bun-core/global.ts";
import { StringJoiner, Watcher } from "../../bun-core/string/string-joiner.ts";
import { compileResultCode } from "../bundle-v2.ts";
import type { Chunk } from "../chunk.ts";
import { ThrownBundlerErrorError } from "../error.ts";
import type { GenerateChunkCtx } from "../linker-context.ts";
import type { Worker } from "../thread-pool.ts";
import { aliasableBoxAsPtr } from "../../ptr/index.ts";

export function postProcessHtmlChunk(ctx: GenerateChunkCtx, worker: Worker, chunk: Pinned<Chunk>): void {
  // The body has no fallible sites; the Result signature matches the other
  // `post_process_*_chunk` callees dispatched from `generateChunk`.
  // This is where we split output into pieces
  const c = ctx.c;
  // E0509: StringJoiner has Drop, so FRU `..Default.default()` is illegal — assign field instead.
  const j = StringJoiner.default();
  j.watcher.become(new Watcher(chunk.uniqueKey, false));
  const compileResults = chunk.compileResultsForChunk;
  for (const compileResult of compileResults) {
    // code() borrows from
    // chunk.compile_results_for_chunk which outlives `j.done()`.
    j.pushStatic(compileResultCode(compileResult));
  }
  j.ensureNewlineAtEnd();
  aliasableBoxAsPtr();
  const j2 = j.detachLifetime();
  // @truncate
  const result = caught(
    () => c.breakOutputIntoPieces(true, j2, ctx.chunks.get<Lasting<Pinned<Chunk>[]>>().length),
    ThrownBundlerErrorError,
  );
  chunk.intermediateOutput = handleOom_IntermediateOutputBundlerErrorError(result);
  const isolatedHash = c.generateIsolatedHash(chunk);
  chunk.isolatedHash = isolatedHash;
}

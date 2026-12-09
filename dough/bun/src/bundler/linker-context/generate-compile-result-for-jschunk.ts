"use on demand";
"use among threads";
import { pinned } from "../../../rust/vec.ts";
import { Relaxed, letters } from "dough";
import { INDEX_RUNTIME, indexIsRuntime } from "../../ast/base.ts";
import { membersGet } from "../../ast/scope.ts";
import { type CompileResult, CompileResultKind, type PartRange } from "../bundle-v2.ts";
import { multiArrayListItemsModuleScope } from "../bundled-ast.ts";
import type { Chunk } from "../chunk.ts";
import type { LinkerContext } from "../linker-context.ts";
import { generateCodeForFileInChunkJs } from "./generate-code-for-file-in-chunk-js.ts";
import type { Worker } from "../thread-pool.ts";
import { BufferWriter, ModuleInfo, PrintResultKind } from "../../js-printer/index.ts";
import { guard_MutMimallocArenaFn } from "../../model/scopeguard.ts";
import { bunThreadingAfterTasks } from "../../model/threading.ts";
import { Format } from "../../options-types/bundle-enums.ts";
import { aliasableBoxAsPtr } from "../../ptr/index.ts";

export function generateCompileResultForJsChunk(
  worker: Worker,
  c: LinkerContext,
  chunk: Pinned<Chunk>,
  partRange: PartRange,
): CompileResult {
  // `defer trace.end()` → handled by Drop on _trace
  // Client and server bundles for Bake must outlive the bundle task.
  // `BufferWriter.init()` output is allocated from the global heap and
  // outlives the task's CompileResult consumption, so a per-dev-server
  // arena would only be a perf optimization.
  aliasableBoxAsPtr();
  const bufferWriter = pinned(BufferWriter.init());
  // `temporary_arena` is a `MimallocArena`
  // here because `temp_arena` flows into `Stmt.allocate`/`Expr.allocate`/
  // `Binding.alloc`/`ArenaVec`, all of which take `&MimallocArena` concretely;
  // a plain `reset()` would be `mi_heap_destroy + mi_heap_new` *per part_range*
  // (perf-probe: 46× for one elysia build). Use `reset_retain_with_limit`
  // (see `ModuleLoader`'s `transpileSourceCodeArena`):
  // keep the heap warm across part_ranges and
  // only pay the destroy+new round-trip once accumulated scratch exceeds the
  // limit. 8 MiB matches the module-arena precedent and comfortably covers a
  // worker's full part_range set for typical bundles, so this is ~one
  // `mi_heap_new` per worker instead of one per module.
  const arena = pinned(guard_MutMimallocArenaFn(() => {}));
  try {
    const stmtList = worker.stmtList;
    stmtList.reset();
    const runtimeScope = multiArrayListItemsModuleScope(c.graph.ast)[INDEX_RUNTIME];
    const runtimeMembers = runtimeScope.members;
    const toCommonJsRef = c.graph.symbols.follow(membersGet(runtimeMembers, letters("__toCommonJS"))!.ref_);
    const toEsmRef = c.graph.symbols.follow(membersGet(runtimeMembers, letters("__toESM"))!.ref_);
    const runtimeRequireRef =
      c.options.outputFormat === Format.Cjs ? null : c.graph.symbols.follow(membersGet(runtimeMembers, letters("__require"))!.ref_);
    // Collects what the printer emits for this part range; `postProcessJsChunk`
    // appends it to the chunk's ModuleInfo, which is the one that gets finalized,
    // so the `isTypescript` flag of this accumulator is never read.
    const moduleInfo = c.options.generatesModuleInfo() ? ModuleInfo.create(false) : null;
    const result = generateCodeForFileInChunkJs(
      c,
      bufferWriter,
      c.renamerForChunk(chunk),
      chunk,
      partRange,
      toCommonJsRef,
      toEsmRef,
      runtimeRequireRef,
      stmtList,
      moduleInfo,
    );
    // Update bytesInOutput for this source in the chunk (for metafile)
    // Use atomic operation since multiple threads may update the same counter
    const codeLen = result.kind === PrintResultKind.Result ? result.value.code.length : 0;
    if (codeLen > 0 && !indexIsRuntime(partRange.sourceIndex)) {
      // CONCURRENCY: the map's key set is frozen before parallel codegen; we
      // only need a shared `&AtomicUsize` to RMW the counter. Using `get`
      // (not `getPtrMut`) avoids materializing an aliased `&mut` to a slot
      // that other worker threads may be updating for the same source.
      const indexU32 = chunk.filesWithPartsInChunk.getIndexU32(partRange.sourceIndex);
      if (indexU32 !== null) {
        bunThreadingAfterTasks(() => {
          let was: usize = chunk.filesWithPartsInChunk.values.room[indexU32];
          let isDone = false;
          while (!isDone) {
            const old = Relaxed.compareExchange(chunk.filesWithPartsInChunk.values.room, indexU32, was, was + codeLen);
            isDone = old === was;
            was = old;
          }
        });
      }
    }
    return { kind: CompileResultKind.Javascript, sourceIndex: partRange.sourceIndex, result, moduleInfo };
  } finally {
    arena.drop_3();
  }
}

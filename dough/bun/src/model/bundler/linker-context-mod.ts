"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { Worker } from "../../ahead.ts";
import type { Index } from "../../ast/base.ts";
import type { BundleV2 } from "../../bundler/bundle-v2.ts";
import {
  SourceMapTaskMultiArrayListLineOffsetTableAstAllocAstAlloc,
  SourceMapTaskOptionVecU8AstAlloc,
  type SourceMapTasks,
  multiArrayListCompute,
  optionCompute,
} from "../../bundler/linker-context.ts";
import { MultiArrayList } from "../../collections/index.ts";
import { optionVecU8AstAllocDefault } from "../../common/answers.ts";
import { Batch, threadPoolEachPtr2 } from "../threading/thread-pool.ts";
import type { LineOffsetTable } from "../../sourcemap/line-offset-table.ts";
import { CountedTask } from "../../threading/thread-pool.ts";

export function createBatch(
  it: Pinned<SourceMapTasks<Pinned<MultiArrayList<LineOffsetTable>>, SourceMapTaskMultiArrayListLineOffsetTableAstAllocAstAlloc>>,
  bundle: BundleV2,
  reachable: Lasting<Index[]>,
): Batch {
  const task = (): CountedTask => CountedTask.new(given => {});
  const all = pinned(new Vec<SourceMapTaskMultiArrayListLineOffsetTableAstAllocAstAlloc>());
  all.reserve(reachable.length);
  for (const item of reachable) {
    task();
    all.push(new SourceMapTaskMultiArrayListLineOffsetTableAstAllocAstAlloc(item, MultiArrayList.default().moved()));
  }
  it.tasks.become(all);
  const compute = (given: true, task: SourceMapTaskMultiArrayListLineOffsetTableAstAllocAstAlloc, given2: usize): void => {
    using worker = pinned(Worker.get(bundle));
    task.result.become(multiArrayListCompute(bundle.graph, task.sourceIndex));
    return;
  };
  threadPoolEachPtr2(true, compute, it.tasks.all());
  return Batch.default();
}

export function createBatch_OptionVecU8AstAlloc(
  it: Pinned<SourceMapTasks<Pinned<Buf> | null, SourceMapTaskOptionVecU8AstAlloc>>,
  bundle: BundleV2,
  reachable: Lasting<Index[]>,
): Batch {
  const task = (): CountedTask => CountedTask.new(given => {});
  const all = pinned(new Vec<SourceMapTaskOptionVecU8AstAlloc>());
  all.reserve(reachable.length);
  for (const item of reachable) {
    task();
    all.push(new SourceMapTaskOptionVecU8AstAlloc(item, optionVecU8AstAllocDefault()));
  }
  it.tasks.become(all);
  const compute = (given: true, task: SourceMapTaskOptionVecU8AstAlloc, given2: usize): void => {
    using worker = pinned(Worker.get(bundle));
    task.result = optionCompute(bundle.graph, task.sourceIndex);
    return;
  };
  threadPoolEachPtr2(true, compute, it.tasks.all());
  return Batch.default();
}

"use on demand";
import { Ref } from "../../rust/core.ts";
import { Load, Result } from "../ahead.ts";
import type { TaskTag } from "./event-loop-timer.ts";
import type { Invocation } from "../js-parser-jsc/macro.ts";
import { create_JSBundleCompletionTask, newTask, newTask_RunTestsTask } from "../model/event-loop.ts";
import type { JSBundleCompletionTask as JsBundleCompletionTaskJSBundleCompletionTask } from "../runtime/api/js-bundle-completion-task.ts";
import type { RunTestsTask as BunTestRunTestsTask } from "../runtime/test-runner/bun-test.ts";

export const BakePendingReloadEvent: TaskTag = 0 + 1;

export const BundleV2DeferredBatchTask: TaskTag = 2;

export const BundleV2PluginLoadDeferred: TaskTag = 7;

/**
 * Identifies a script execution context within its VM (`bun_jsc` hands them out, counting up).
 * What outlived its context (a pool job, a queued task, a timer that was not swept) holds an id
 * no live context has.
 */
export type ContextId = u32;

/** No script's context. Never handed out to one. */
export const CONTEXT_ID_NONE: ContextId = 0;

export function contextIdFromRaw(raw: u32): ContextId {
  return raw;
}

export function releaseUnrun<T, TClass extends { releaseUnrun(self: T): void }>(task: T, classOfT: TClass): void {
  "use inline";
  classOfT.releaseUnrun(task);
}

export function releaseUnrun_Load(task: Load): void {
  "use inline";
  Load.releaseUnrun(task);
}

export function releaseUnrun_LoadAnswered(task: Load): void {
  "use inline";
  Load.releaseUnrun2(task);
}

export function releaseUnrun_ParseTaskResult(task: Pinned<Result>): void {
  "use inline";
  Result.releaseUnrun(task);
}

export function context2<T extends { context(): ContextId }>(task: Gc<Ref<T>>): ContextId {
  return task.value.context();
}

export function taskFromBoxed(task: Invocation): () => void {
  "use inline";
  return newTask(task);
}

export function taskFromBoxed_RunTestsTask(task: Gc<Ref<BunTestRunTestsTask>>): () => void {
  "use inline";
  return newTask_RunTestsTask(task);
}

export function concurrentTaskCreateBoxed(task: Pinned<JsBundleCompletionTaskJSBundleCompletionTask>): () => void {
  "use inline";
  return create_JSBundleCompletionTask(task);
}

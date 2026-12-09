"use on demand";
import { Ref } from "../../rust/core.ts";
import {
  ArchiveTask as ApiArchiveTask,
  NodeZipBindingTask as NodeNodeZipBindingTask,
  TransformTask,
  virtualMachineContextOfCaller,
} from "../ahead.ts";
import type { Strong } from "./jspromise.ts";
import type { JobArchiveTask, JobNodeZipBindingTask, Running } from "../model/jsc/job.ts";
import { bunVm } from "../model/jsc/js-global-object.ts";
import type { ScriptExecutionContext } from "../model/jsc/script-execution-context.ts";
import type { TaskJs } from "../runtime/api/archive.ts";
import type { BundleJs } from "../runtime/api/js-bundle-completion-task.ts";
import type { TransformJs } from "../runtime/api/jstranspiler.ts";

/**
 * Proof that the holder is on `global`'s JS thread with its heap alive, and whose script it is
 * running for. Host functions and event-loop dispatch have one by construction
 * (`JSGlobalObject::jsThread`). Not `Send`.
 */
export class JsThread implements Value {
  constructor(readonly context: ScriptExecutionContext) {}
}

/**
 * A live `&JSGlobalObject` is only ever formed on its own thread (it is an
 * opaque engine handle); debug builds check.
 */
export function jsGlobalObjectJsThread(context: ScriptExecutionContext): JsThread {
  return new JsThread(context);
}

/**
 * This global, and the context of the script that is calling (see
 * `VirtualMachine.context_of_caller`).
 */
export function jsGlobalObjectJsThreadOfCaller(): JsThread {
  "use inline";
  return jsGlobalObjectJsThread(virtualMachineContextOfCaller(bunVm()));
}

export function newJsPtr<T>(ptr: T): T {
  return ptr;
}

export function jsPtrAsPtr(self: Pinned<BundleJs>): Pinned<BundleJs> | null {
  return self;
}

export function run(job: Running<Pinned<ApiArchiveTask>, Gc<Ref<JobArchiveTask>>>): void {
  "use inline";
  const off = job.job!.value.off;
  const done = ApiArchiveTask.run(off, job);
  if (done !== null) completionFinish(done);
}

export function run_NodeZipBindingTask(job: Running<Pinned<NodeNodeZipBindingTask>, Pinned<JobNodeZipBindingTask>>): void {
  "use inline";
  const off = job.job!.off;
  const done = NodeNodeZipBindingTask.run(off, job);
  if (done !== null) completionFinish_NodeZipBindingTask(done);
}

export function OwnedJobThen(off: Pinned<ApiArchiveTask>, js: TaskJs, cx: JsThread): void {
  "use inline";
  ApiArchiveTask.jobContextThen(off, js, cx);
}

export function then_NodeZipBindingTask(off: Pinned<NodeNodeZipBindingTask>, js: Pinned<Strong>, cx: JsThread): void {
  "use inline";
  NodeNodeZipBindingTask.jobContextThen(off, js, cx);
}

export function then_TransformTask(off: Pinned<TransformTask>, js: TransformJs, cx: JsThread): void {
  "use inline";
  TransformTask.jobContextThen(off, js, cx);
}

function completionFinish(self: Running<Pinned<ApiArchiveTask>, Gc<Ref<JobArchiveTask>>>): void {
  self.finish();
}

function completionFinish_NodeZipBindingTask(self: Running<Pinned<NodeNodeZipBindingTask>, Pinned<JobNodeZipBindingTask>>): void {
  self.finishJob();
}

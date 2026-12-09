"use on demand";
import { Ref } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import { later } from "../../../rust/script.ts";
import { goOnParsing, isParsingPutOff, noteBytes } from "../../../rust/threads.ts";
import { isWithThreads } from "dough";
import { stringOrBufferSlice } from "../../ahead.ts";
import { ThrownJsError } from "../../bun-core/global.ts";
import { dropArchiveTask, dropNodeZipBindingTask, dropTransformTask } from "../../common/members.ts";
import {
  type JsThread,
  OwnedJobThen,
  jsGlobalObjectJsThreadOfCaller,
  run,
  run_NodeZipBindingTask,
  then_NodeZipBindingTask,
  then_TransformTask,
} from "../../jsc/job.ts";
import type { Strong } from "../../jsc/jspromise.ts";
import { RUNS_MACROS } from "./virtual-machine.ts";
import { threadPoolFinishParsers, threadPoolParseAhead } from "../threading/thread-pool.ts";
import type { Task as ApiArchiveTask, TaskJs } from "../../runtime/api/archive.ts";
import type { TransformJs, TransformTask } from "../../runtime/api/jstranspiler.ts";
import type { Task as NodeNodeZipBindingTask } from "../../runtime/node/node-zip-binding.ts";

export class JobArchiveTask implements Value {
  constructor(
    readonly off: Pinned<ApiArchiveTask>,
    readonly js: TaskJs,
  ) {}

  static running(off: Pinned<ApiArchiveTask>, js: TaskJs): Running<Pinned<ApiArchiveTask>, Gc<Ref<JobArchiveTask>>> {
    "use inline";
    const box = boxed(new JobArchiveTask(off, js));
    return new Running<Pinned<ApiArchiveTask>, Gc<Ref<JobArchiveTask>>>(box);
  }
}

export class JobNodeZipBindingTask implements Value {
  constructor(
    readonly off: Inline<Pinned<NodeNodeZipBindingTask>>,
    readonly js: Inline<Pinned<Strong>>,
  ) {}

  static running(
    off: Pinned<NodeNodeZipBindingTask>,
    js: Pinned<Strong>,
  ): Running<Pinned<NodeNodeZipBindingTask>, Pinned<JobNodeZipBindingTask>> {
    "use inline";
    const job: Pinned<JobNodeZipBindingTask> | null = new JobNodeZipBindingTask(off.moved(), js.moved());
    return new Running<Pinned<NodeNodeZipBindingTask>, Pinned<JobNodeZipBindingTask>>(job);
  }
}

export class JobTransformTask implements Value {
  constructor(
    readonly off: Inline<Pinned<TransformTask>>,
    readonly js: TransformJs,
  ) {}

  /** Those that have been asked for at once are shared out like the files of a bundle. */
  static scheduleAhead(given: JsThread, off: Pinned<TransformTask>, js: TransformJs): void {
    const job: Pinned<JobTransformTask> | null = new JobTransformTask(off.moved(), js);
    const run = (): void => {
      const localkey = RUNS_MACROS();
      const runsMacros = localkey.value;
      localkey.value = false;
      const task = job.off;
      task.log.msgs.length = 0;
      task.log.errors = 0;
      task.log.warnings = 0;
      task.err = null;
      task.run();
      const localkey2 = RUNS_MACROS();
      localkey2.value = runsMacros;
    };
    const size = stringOrBufferSlice(job.off.inputCode).length;
    noteBytes(size);
    const box = boxed(false);
    threadPoolParseAhead(size, false, () => {
      if (!isWithThreads()) {
        box.value = true;
        return;
      }
      run();
      box.value = isParsingPutOff();
      goOnParsing();
    });
    later(() => {
      while (threadPoolFinishParsers()) {}
      if (box.value) run();
      new Running<Pinned<TransformTask>, Pinned<JobTransformTask>>(job).finishTransformTask();
    });
  }
}

export class Running<C, U> implements Value {
  constructor(readonly job: U | null) {}

  finish(this: Running<C, Gc<Ref<JobArchiveTask>>>): void {
    const job = this.job!;
    let jobLives = true;
    let jobPartLives = true;
    let jobPartLives2 = true;
    try {
      jobLives = false;
      later(() => {
        let jobPartLives = true;
        try {
          let result: true | ThrownJsError;
          try {
            jobPartLives = false;
            OwnedJobThen(job.value.off, job.value.js, jsGlobalObjectJsThreadOfCaller());
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownJsError)) throw e;
            result = e;
          }
          return;
        } finally {
          if (jobPartLives) dropArchiveTask(job.value.off);
        }
      });
      return;
    } finally {
      if (jobLives && jobPartLives2 && jobPartLives) dropArchiveTask(job.value.off);
    }
  }

  finishJob(this: Running<C, Pinned<JobNodeZipBindingTask>>): void {
    const job = this.job!;
    let jobLives = true;
    let jobPartLives = true;
    let jobPartLives2 = true;
    try {
      jobLives = false;
      later(() => {
        let jobPartLives = true;
        try {
          let result: true | ThrownJsError;
          try {
            jobPartLives = false;
            then_NodeZipBindingTask(job.off, job.js, jsGlobalObjectJsThreadOfCaller());
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownJsError)) throw e;
            result = e;
          }
          return;
        } finally {
          if (jobPartLives) dropNodeZipBindingTask(job.off);
        }
      });
      return;
    } finally {
      if (jobLives && jobPartLives2 && jobPartLives) dropNodeZipBindingTask(job.off);
    }
  }

  finishTransformTask(this: Running<C, Pinned<JobTransformTask>>): void {
    const job = this.job!;
    let jobLives = true;
    let jobPartLives = true;
    let jobPartLives2 = true;
    try {
      jobLives = false;
      later(() => {
        let jobPartLives = true;
        try {
          let result: true | ThrownJsError;
          try {
            jobPartLives = false;
            then_TransformTask(job.off, job.js, jsGlobalObjectJsThreadOfCaller());
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownJsError)) throw e;
            result = e;
          }
          return;
        } finally {
          if (jobPartLives) dropTransformTask(job.off);
        }
      });
      return;
    } finally {
      if (jobLives && jobPartLives2 && jobPartLives) dropTransformTask(job.off);
    }
  }
}

export function jobSchedule(given: JsThread, off: Pinned<ApiArchiveTask>, js: TaskJs): void {
  const job = JobArchiveTask.running(off, js);
  later(() => {
    const localkey = RUNS_MACROS();
    const runsMacros = localkey.value;
    localkey.value = false;
    run(job);
    const localkey2 = RUNS_MACROS();
    localkey2.value = runsMacros;
  });
}

export function jobSchedule_NodeZipBindingTask(given: JsThread, off: Pinned<NodeNodeZipBindingTask>, js: Pinned<Strong>): void {
  const job = JobNodeZipBindingTask.running(off, js);
  later(() => {
    const localkey = RUNS_MACROS();
    const runsMacros = localkey.value;
    localkey.value = false;
    run_NodeZipBindingTask(job);
    const localkey2 = RUNS_MACROS();
    localkey2.value = runsMacros;
  });
}

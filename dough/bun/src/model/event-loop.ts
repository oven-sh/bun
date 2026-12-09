"use on demand";
import { Ref } from "../../rust/core.ts";
import { positionFrom } from "../../rust/lists.ts";
import { later } from "../../rust/script.ts";
import { Bell, silence, whenJobsAreDone } from "../../rust/sockets.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import {
  entryDispatch_DeferredBatch,
  entryDispatch_HotReloadTask,
  entryDispatch_Invocation,
  entryDispatch_JSBundleCompletionTask,
  entryDispatch_Load,
  entryDispatch_LoadAnswered,
  entryDispatch_LoadDeferred,
  entryDispatch_ParseTaskResult,
  entryDispatch_PendingReloadEvent,
  entryDispatch_Resolve,
  entryDispatch_ResolveAnswered,
  entryDispatch_RunTestsTask,
} from "../ahead.ts";
import type { BundleV2, Load, LoadDeferred, Resolve } from "../bundler/bundle-v2.ts";
import type { DeferredBatch } from "../bundler/deferred-batch-task.ts";
import type { Result } from "../bundler/parse-task.ts";
import type { Loader } from "../dotenv/env-loader.ts";
import { type DeferredTaskQueue, deferredTaskQueueRun } from "../event-loop/deferred-task-queue.ts";
import { type EventLoopTimer, type OwnedTimer, State } from "../event-loop/event-loop-timer.ts";
import type { Invocation } from "../js-parser-jsc/macro.ts";
import type { HotReloadTask } from "../jsc/hot-reloader.ts";
import { VecDeque } from "./alloc/collections/vec-deque.ts";
import { lookAtAnswers } from "./runtime/api/js-bundle-completion-task/bundle-thread.ts";
import { LocalKey2 } from "./std/thread/local.ts";
import { bunThreadingAfterTasks } from "./threading.ts";
import { Loop } from "./uws-sys/loop-.ts";
import type { JSBundleCompletionTask } from "../runtime/api/js-bundle-completion-task.ts";
import type { PendingReloadEvent } from "../runtime/bake/dev-server/hot-reload-event.ts";
import type { RunTestsTask } from "../runtime/test-runner/bun-test.ts";

let ARMED_HERE: PerThread<Pinned<LocalKey2<Pinned<Vec<[Pinned<EventLoopTimer> | null, Bell]>>>> | null> = null;
export function ARMED(): Pinned<LocalKey2<Pinned<Vec<[Pinned<EventLoopTimer> | null, Bell]>>>> {
  return (ARMED_HERE ??= pinned(new LocalKey2<Pinned<Vec<[Pinned<EventLoopTimer> | null, Bell]>>>(atFirst())));
}

function atFirst(): Vec<[Pinned<EventLoopTimer> | null, Bell]> {
  return new Vec<[Pinned<EventLoopTimer> | null, Bell]>();
}

export function node(it: OwnedTimer | null): Pinned<EventLoopTimer> | null {
  "use inline";
  it!.value.owner = it!;
  return it!.value;
}

export function bunRemoveTimer(timer: Pinned<EventLoopTimer>): void {
  const localkey = ARMED();
  const all = localkey.value;
  const eventLoopTimers = all.all();
  const at = positionFrom(0, eventLoopTimers.length, i => eventLoopTimers[i][0] === timer);
  let x: true | null;
  if (at !== null) {
    silence(all.swapRemove(at)[1]);
    x = true;
  } else {
    x = null;
  }
  timer.state = State.CANCELLED;
}

function runWhenJobsAreDone(it: Pinned<DeferredTaskQueue>): void {
  "use inline";
  whenJobsAreDone(() => {
    deferredTaskQueueRun(it);
    if (it.map.len() > 0) {
      later(() => {
        runWhenJobsAreDone(it);
      });
      return;
    }
  });
}

export function postTask(it: Pinned<DeferredTaskQueue>, ctx: unknown | null, task: (a: unknown) => boolean): boolean {
  const map = it.map;
  if (map.len() === 0) runWhenJobsAreDone(it);
  return map.insertAUnknownBoolean(ctx, task) !== null;
}

export class MiniEventLoop implements Value {
  constructor(
    readonly tasks: Inline<Pinned<VecDeque<(a: unknown) => void>>>,
    readonly loop_: Pinned<Loop>,
    public env: Pinned<Loader> | null,
  ) {}

  static init(): MiniEventLoop {
    "use inline";
    return new MiniEventLoop(VecDeque.default(), Loop.get(), null);
  }

  enqueueTaskConcurrentWithExtraCtx<C>(
    this: Pinned<MiniEventLoop>,
    ctx: C | null,
    callback: (a: C | null, b: BundleV2 | null) => void,
    given: usize,
  ): void {
    bunThreadingAfterTasks(() => {
      const value = (extra: unknown): void => {
        callback(ctx, extra as BundleV2 | null);
      };
      this.tasks.all.push(value);
    });
    bunThreadingAfterTasks(lookAtAnswers);
    this.loop_.wakeup();
  }

  hasTasks(this: Pinned<MiniEventLoop>): boolean {
    return this.tasks.all.length !== this.tasks.head;
  }

  runTasks(this: Pinned<MiniEventLoop>, context: unknown): void {
    "use inline";
    for (;;) {
      const task: ((a: unknown) => void) | null = this.tasks.popFrontAUnknownVoid();
      if (task === null) return;
      task(context);
    }
  }

  tickConcurrent(this: Pinned<MiniEventLoop>): usize {
    return this.tasks.all.length - this.tasks.head;
  }

  tickOnce(this: Pinned<MiniEventLoop>, context: unknown): void {
    "use inline";
    if (this.tasks.all.length === this.tasks.head) this.loop_.tick();
    this.runTasks(context);
  }

  tickWithoutIdle(this: Pinned<MiniEventLoop>, context: unknown): void {
    this.runTasks(context);
    this.loop_.tickWithoutIdle();
    this.runTasks(context);
  }
}

export function newTask_HotReloadTask(task: Gc<Ref<HotReloadTask>>): () => void {
  "use inline";
  return (): void => {
    entryDispatch_HotReloadTask(task);
  };
}

export function newTask(task: Invocation): () => void {
  "use inline";
  return (): void => {
    entryDispatch_Invocation(task);
  };
}

export function newTask_PendingReloadEvent(task: Pinned<PendingReloadEvent>): () => void {
  "use inline";
  return (): void => {
    entryDispatch_PendingReloadEvent(task);
  };
}

export function newTask_RunTestsTask(task: Gc<Ref<RunTestsTask>>): () => void {
  "use inline";
  return (): void => {
    entryDispatch_RunTestsTask(task);
  };
}

export function create(task: DeferredBatch): () => void {
  "use inline";
  return (): void => {
    entryDispatch_DeferredBatch(task);
  };
}

export function create_JSBundleCompletionTask(task: Pinned<JSBundleCompletionTask>): () => void {
  "use inline";
  return (): void => {
    entryDispatch_JSBundleCompletionTask(task);
  };
}

export function create_Load(task: Load): () => void {
  "use inline";
  return (): void => {
    entryDispatch_Load(task);
    return;
  };
}

export function create_LoadAnswered(task: Load): () => void {
  "use inline";
  return (): void => {
    entryDispatch_LoadAnswered(task);
    return;
  };
}

export function create_LoadDeferred(task: LoadDeferred): () => void {
  "use inline";
  return (): void => {
    entryDispatch_LoadDeferred(task);
  };
}

export function create_ParseTaskResult(task: Pinned<Result>): () => void {
  "use inline";
  return (): void => {
    entryDispatch_ParseTaskResult(task);
    return;
  };
}

export function create_Resolve(task: Resolve): () => void {
  "use inline";
  return (): void => {
    entryDispatch_Resolve(task);
  };
}

export function create_ResolveAnswered(task: Resolve): () => void {
  "use inline";
  return (): void => {
    entryDispatch_ResolveAnswered(task);
  };
}

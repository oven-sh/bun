"use on demand";
import { isLookingUp } from "../../../rust/threads.ts";
import { Ref } from "../../../rust/core.ts";
import { waitForTheBell } from "../../../rust/polling.ts";
import { runSoon, runUntil } from "../../../rust/system.ts";
import {
  Installing,
  Join,
  Leading,
  Parsing,
  Pooled,
  afterParsers,
  finishInstallers,
  finishInstallersThatAreReady,
  finishParsers,
  giveToLeader,
  idleThreads,
  installAhead,
  installNext,
  isInstalling,
  isWaitedFor,
  parseAhead,
  shareOutIfItPays,
} from "../../../rust/threads.ts";
import { Vec, only, pinned, vecOf } from "../../../rust/vec.ts";
import { Relaxed, isWithThreads, mostThreads } from "dough";
import { PatchTask } from "../../ahead.ts";
import type { Index } from "../../ast/base.ts";
import type { LinkerContext } from "../../bundler/linker-context.ts";
import { byFirstThread } from "../threading.ts";
import { Loop } from "../uws-sys/loop-.ts";
import type { FileChange, Memory } from "../../runtime/cli/pm-diff-command.ts";
import type { CountedTask, Task } from "../../threading/thread-pool.ts";

export class Batch implements Value {
  constructor(
    public len: usize,
    readonly tasks: Inline<Pinned<Vec<Pinned<Task> | null>>>,
    /** These go on while this thread does. */
    readonly ahead: Inline<Pinned<Vec<(a: Installing) => void>>>,
    readonly urgent: Inline<Pinned<Vec<(a: Installing) => void>>>,
  ) {}

  become(this: Pinned<Batch>, other: Batch): void {
    this.len = other.len;
    this.tasks.become(other.tasks);
    this.ahead.become(other.ahead);
    this.urgent.become(other.urgent);
  }

  moved(): Batch {
    return new Batch(this.len, this.tasks.moved(), this.ahead.moved(), this.urgent.moved());
  }

  static default(): Batch {
    "use inline";
    return new Batch(
      /* len */ 0,
      /* tasks */ new Vec<Pinned<Task> | null>(),
      /* ahead */ new Vec<(a: Installing) => void>(),
      /* urgent */ new Vec<(a: Installing) => void>(),
    );
  }

  static from(task: Pinned<Task> | null): Batch {
    "use inline";
    return new Batch(
      /* len */ 1,
      vecOf([task]),
      /* ahead */ new Vec<(a: Installing) => void>(),
      /* urgent */ new Vec<(a: Installing) => void>(),
    );
  }

  static fromOwned(task: PatchTask): Batch {
    const task2: PatchTask | null = task;
    return Batch.of((): void => {
      PatchTask.run(task2);
    });
  }

  static of(it: () => void): Batch {
    "use inline";
    const ahead = pinned(
      vecOf([
        (given: Installing): void => {
          it();
        },
      ]),
    );
    return new Batch(
      /* len */ 1,
      /* tasks */ new Vec<Pinned<Task> | null>(),
      ahead.moved(),
      /* urgent */ new Vec<(a: Installing) => void>(),
    );
  }

  static ofWhatIsUrgent(it: () => void): Batch {
    "use inline";
    const urgent = pinned(
      vecOf([
        (given: Installing): void => {
          it();
        },
      ]),
    );
    return new Batch(
      /* len */ 1,
      /* tasks */ new Vec<Pinned<Task> | null>(),
      /* ahead */ new Vec<(a: Installing) => void>(),
      urgent.moved(),
    );
  }

  static ofWhatComesLater(): Batch {
    "use inline";
    return new Batch(
      /* len */ 1,
      /* tasks */ new Vec<Pinned<Task> | null>(),
      /* ahead */ new Vec<(a: Installing) => void>(),
      /* urgent */ new Vec<(a: Installing) => void>(),
    );
  }

  push(this: Pinned<Batch>, batch: Pinned<Batch>): void {
    "use inline";
    this.len += batch.len;
    this.tasks.add(batch.tasks.all());
    this.ahead.add(batch.ahead.all());
    this.urgent.add(batch.urgent.all());
  }
}

export function runAndFinish(task: Pinned<Task> | null): void {
  (task!.owner as CountedTask).run(task);
}

const SCHEDULED: Pinned<Vec<Pinned<Task> | null>> = new Vec<Pinned<Task> | null>();

export function runScheduled(): void {
  "use inline";
  if (!isInstalling()) finishInstallers();
  while (threadPoolFinishParsers()) {}
  runTogether();
}

function runTogether(): void {
  for (;;) {
    const tasks = pinned(SCHEDULED.taken());
    if (tasks.length === 0) return;
    for (const task of tasks.all()) task!.callback(task);
  }
}

export function runWhatIsReady(): void {
  "use inline";
  for (;;) {
    const hasMore = finishInstallersThatAreReady();
    if (SCHEDULED.length === 0) {
      waitForTheBell(hasMore);
      return;
    }
    runTogether();
  }
}

export function threadPoolRunUntil(isDone: () => boolean): void {
  "use inline";
  while (!isDone() && threadPoolFinishParsers()) {}
  if (!isDone()) {
    runUntil(() => {
      runWhatIsReady();
      while (!isDone() && threadPoolFinishParsers()) {}
      return isDone();
    });
  }
}

export function threadPoolParseAhead(size: usize, isNext: boolean, it: () => void): usize {
  "use inline";
  const it2 = (given: Parsing): void => {
    it();
  };
  const all = parseAhead(size, isNext, it2);
  if (!isWithThreads() && !isLookingUp()) remember();
  return all;
}

export function parseAlone(it: () => void): void {
  "use inline";
  threadPoolAfterParsers(it);
  if (!isWithThreads()) remember();
}

export function threadPoolFinishParsers(): boolean {
  const hasParsed = finishParsers();
  if (hasParsed) Loop.get().wakeup();
  return hasParsed;
}

export function threadPoolGiveToLeader(it: () => void): void {
  "use inline";
  const it2 = (given: Leading): void => {
    it();
  };
  giveToLeader(it2);
}

export function threadPoolAfterParsers(it: () => void): void {
  "use inline";
  const it2 = (given: Join): void => {
    it();
  };
  afterParsers(it2);
}

export function workOff(count: usize, run: (a: usize) => void): void {
  const others = Math.max(Math.min(count, mostThreads()) - 1, 0);
  const next = only<usize>(0);
  if (others === 0) {
    for (let item = 0; item < count; item++) run(item);
    return;
  }
  const work = (): void => {
    for (;;) {
      let i: usize = next[0];
      let isDone = false;
      while (!isDone) {
        const old = Relaxed.compareExchange(next, 0, i, i + 1);
        isDone = old === i;
        i = old;
      }
      if (i >= count) return;
      run(i);
    }
  };
  const each = (given: usize, given2: Pooled): void => {
    work();
  };
  const isWanted = (given: Pooled): boolean => next[0] + 1 < count;
  const meanwhile = (given: Pooled): void => {
    work();
  };
  shareOutIfItPays(others, each, meanwhile, isWanted);
}

function remember(): void {
  "use inline";
  if (!isWaitedFor()) {
    runSoon(() => {
      runScheduled();
    });
  }
}

export function threadPoolAllowedThreads(): usize {
  return threadPoolMaxThreads();
}

export function threadPoolMaxThreads(): usize {
  return mostThreads();
}

export function threadPoolAvailableThreads(): usize {
  return idleThreads();
}

export function threadPoolSchedule(batch: Pinned<Batch>): void {
  byFirstThread(() => {
    const scheduled = SCHEDULED;
    if (scheduled.length === 0 && batch.tasks.length !== 0) {
      runSoon(() => {
        runScheduled();
      });
    }
    if (batch.ahead.length + batch.urgent.length > 0) remember();
    scheduled.add(batch.tasks.all());
    for (const item of batch.ahead.all()) installAhead(item);
    for (const item of batch.urgent.all()) installNext(item);
  });
}

export function threadPoolScheduleInsideThreadPool(batch: Pinned<Batch>): void {
  threadPoolSchedule(batch);
}

export function threadPoolEach(ctx: LinkerContext, runFn: (a: LinkerContext, b: Index, c: usize) => void, values: Lasting<Index[]>): void {
  "use inline";
  workOff(values.length, i => {
    runFn(ctx, values[i], i);
  });
}

export function threadPoolHasWorkersForDiff(): boolean {
  return threadPoolMaxThreads() > 1;
}

export function threadPoolMaxThreadsForDiff(): usize {
  return Math.min(threadPoolMaxThreads(), 8);
}

export function threadPoolEachPtr<Ctx, V>(ctx: Ctx, runFn: (a: Ctx, b: V, c: usize) => void, values: Lasting<V[]>): void {
  "use inline";
  const values2: Lasting<V[]> | null = values;
  workOff(values2.length, i => {
    runFn(ctx, values2[i], i);
  });
}

export function threadPoolEachPtr2<V>(ctx: true, runFn: (a: true, b: V, c: usize) => void, values: Lasting<V[]>): void {
  "use inline";
  const values2: Lasting<V[]> | null = values;
  workOff(values2.length, i => {
    runFn(true, values2[i], i);
  });
}

export function threadPoolEachPtr_UnitPmDiffCommandMemoryAndMutMutFileChangesFn(
  ctx: true,
  runFn: (a: true, b: Ref<[Memory, Lasting<Pinned<FileChange>[]>]>, c: usize) => void,
  values: Lasting<[Memory, Lasting<Pinned<FileChange>[]>][]>,
): void {
  const values2: Lasting<[Memory, Lasting<Pinned<FileChange>[]>][]> | null = values;
  workOff(values2.length, i => {
    const ref = new Ref<[Memory, Lasting<Pinned<FileChange>[]>]>(values2[i]);
    runFn(true, ref, i);
    values2[i] = ref.value;
  });
}

export function threadPoolEachIter(ctx: true, runFn: (a: true, b: Ref<usize>) => void, given: usize, values: [usize, usize]): void {
  const [from, end] = values;
  const values2 = pinned(new Vec<usize>());
  values2.reserve(Math.max(end - from, 0));
  for (let item = from; item < end; item++) values2.push(item);
  workOff(values2.length, i => {
    const ref = new Ref<usize>(values2.room[i]);
    runFn(true, ref);
    values2.room[i] = ref.value;
  });
}

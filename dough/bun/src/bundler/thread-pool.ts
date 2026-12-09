"use on demand";
"use among threads";
import { Ref } from "../../rust/core.ts";
import { boxed } from "../../rust/pointers.ts";
import { only } from "../../rust/vec.ts";
import { Relaxed, u64 } from "dough";
import { Transpiler, getWorkerSlow, scheduleWith, usesIoPool } from "../ahead.ts";
import { Log } from "../ast/index.ts";
import { Target } from "../ast/target.ts";
import type { BundleV2 } from "./bundle-v2.ts";
import { StmtList } from "./linker-context.ts";
import type { ParseTask } from "./parse-task.ts";
import { ArrayHashMap, AutoContext } from "../collections/array-hash-map.ts";
import { dropWorkerGuard } from "../common/members.ts";
import { alloc } from "../model/alloc/mimalloc-arena.ts";
import { getThreadCount } from "../model/core/util.ts";
import { threadPoolSchedule, threadPoolScheduleInsideThreadPool } from "../model/threading/thread-pool.ts";
import { BackRef, BackRef2, aliasableBoxAsPtr, aliasableBoxIntoRaw, newAliasableBox } from "../ptr/index.ts";
import { GuardedBy } from "../threading/guarded.ts";

export class ThreadPool implements Value {
  constructor(
    /**
     * macOS holds an IORWLock on every file open.
     * This causes massive contention after about 4 threads as of macOS 15.2
     * On Windows, this seemed to be a small performance improvement.
     * On Linux, this was a performance regression.
     * In some benchmarks on macOS, this yielded up to a 60% performance improvement in microbenchmarks that load ~10,000 files.
     */
    readonly ioPool: true | null,
    readonly workerPool: WorkerPool,
    /**
     * Monotonic per-pool stamp for the `TLS_WORKER` fast-path key. Pointer
     * identity is unsound across `Bun.build()` calls (mimalloc reuses the
     * freed slot), so each pool draws a fresh `u64` from `POOL_GENERATION`.
     */
    public generation: u64,
  ) {}

  static init(workerPool: true | null): ThreadPool {
    let workerPool2: WorkerPool;
    if (workerPool !== null) {
      workerPool2 = { kind: WorkerPoolKind.Lent, value: BackRef2.from() };
    } else {
      getThreadCount();
      workerPool2 = { kind: WorkerPoolKind.Owned };
    }
    const ioPool = usesIoPool() || null;
    GuardedBy.new<Pinned<ArrayHashMap<u64, Worker>>, never>(
      ArrayHashMap.default2<u64, Worker, AutoContext, typeof AutoContext>(AutoContext),
    );
    const old = Relaxed.add(POOL_GENERATION, 0, 1n);
    return new ThreadPool(ioPool, workerPool2, old);
  }

  schedule(this: Pinned<ThreadPool>, parseTask: ParseTask): void {
    "use inline";
    scheduleWith(this, parseTask, threadPoolSchedule);
  }

  scheduleInsideThreadPool(this: Pinned<ThreadPool>, parseTask: ParseTask): void {
    "use inline";
    scheduleWith(this, parseTask, threadPoolScheduleInsideThreadPool);
  }

  getWorker(this: Pinned<ThreadPool>, ctx: BundleV2): Worker {
    "use inline";
    const mine = TLS_WORKER();
    const [generation, worker] = mine.value;
    if (generation === this.generation) return worker!;
    return getWorkerSlow(this, ctx);
  }

  getWorkerSlow(this: Pinned<ThreadPool>, ctx: BundleV2): Worker {
    "use cold";
    const worker = aliasableBoxIntoRaw(Worker.new(ctx));
    const mine = TLS_WORKER();
    mine.value = [this.generation, worker];
    return worker!;
  }
}

const enum WorkerPoolKind {
  Owned,
  Lent,
}
type WorkerPool = { readonly kind: WorkerPoolKind.Owned } | { readonly kind: WorkerPoolKind.Lent; readonly value: BackRef2 };

/**
 * Per-thread cache for `ThreadPool.getWorker`. Keyed on
 * `ThreadPool.generation` (not the pool pointer — `Bun.build()` reuse makes
 * pointer identity ABA). `0` never matches a live pool.
 */
let TLS_WORKER_HERE: PerThread<Gc<Ref<[u64, Worker | null]>> | null> = null;
export function TLS_WORKER(): Gc<Ref<[u64, Worker | null]>> {
  return (TLS_WORKER_HERE ??= boxed([0n, null]));
}

const POOL_GENERATION: Lasting<u64[]> = only<u64>(1n);

/**
 * `Worker`s whose `Drop.drop` has not returned, across every pool in the process.
 * Read by `bun:internal-for-testing`.
 */
export const WORKER_LIVE_COUNT: Lasting<usize[]> = only<usize>(0);

/** Per-OS-thread bundler state. Never moved after `Worker.new` boxes it. */
export class Worker {
  constructor(
    /**
     * BACKREF (LIFETIMES.tsv): the owning `BundleV2` strictly outlives every
     * task that runs on a `Worker` it creates. `BackRef` so call sites read
     * `worker.ctx.field` via safe `Deref` instead of open-coding a raw deref.
     */
    readonly ctx: BackRef<BundleV2, BundleV2>,
    /** `'static` stands for the borrow of `heap`. */
    readonly transpiler: Transpiler,
    public otherTranspiler: Transpiler | null,
    readonly stmtList: Inline<Pinned<StmtList>>,
  ) {}

  static get(ctx: BundleV2): WorkerGuard {
    const worker = ctx.graph.pool.getWorker(ctx);
    return new WorkerGuard(worker);
  }

  static new(ctx: BundleV2): Worker {
    aliasableBoxAsPtr();
    const log: Log | null = alloc<Log>(Log.init());
    // `'static` stands for the bundle's lifetime, here and in the transpilers made from `ctx`.
    const ctx2 = BackRef.from(ctx);
    // Shares `heap` with the parser: mimalloc caches only the last heap a thread touched.
    const worker = newAliasableBox(
      new Worker(ctx2, Transpiler.forWorker(ctx2.get<BundleV2>().transpiler, log), /* otherTranspiler */ null, StmtList.init()),
    );
    return worker;
  }

  transpilerForTarget(target: Target): Transpiler {
    if (target === Target.Browser && this.transpiler.options.target !== target) {
      aliasableBoxAsPtr();
      const log = this.transpiler.log;
      if (this.otherTranspiler === null) {
        const client = this.ctx.get<BundleV2>().clientTranspilerRef()!;
        this.otherTranspiler = Transpiler.forWorker(client, log);
      }
      return this.otherTranspiler;
    }
    return this.transpiler;
  }
}

/** This thread's `Worker`, whose AST store is the active one until the drop. */
export class WorkerGuard implements Value {
  unused: u8 = 0;

  constructor(readonly value: Worker) {}

  [Symbol.dispose](this: Pinned<WorkerGuard>): void {
    "use inline";
    dropWorkerGuard(this);
  }
}

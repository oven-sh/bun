"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { USIZE_MAX, caught, unreachable } from "../../../rust/core.ts";
import { log64, maxU64 } from "../../../rust/integers.ts";
import { checkedIlog2U64 } from "../../../rust/rare.ts";
import { Records, recordsOf, recordsOver } from "../../../rust/records.ts";
import { type ListLike, Vec, madeTimes, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, u64, wrapU64 } from "dough";
import { ThrownFatal } from "../../common/records.ts";
import type { Directory as DriverDiscoverDirectory } from "./discover.ts";
import type { Directory as FmtFilesDirectory, Target } from "./fmt/files.ts";
import type { Pool } from "./run.ts";
import { FEW } from "./walk.ts";
import { Condition } from "../../threading/condition.ts";
import { GuardedBy } from "../../threading/guarded.ts";
import { SHARED_OUT } from "./bands.ts";

class Level<T extends { moved(): T; become(other: T): void }> implements Value {
  constructor(
    readonly waiting: Inline<Pinned<Records<Inline<T>>>>,
    /** Those that wait and those that are being visited. */
    public unfinished: usize,
  ) {}

  moved(): Level<T> {
    return new Level<T>(this.waiting.moved(), this.unfinished);
  }

  become(this: Pinned<Level<T>>, other: Level<T>): void {
    this.waiting.become(other.waiting);
    this.unfinished = other.unfinished;
  }
}

class State<T extends { moved(): T; become(other: T): void }, F, U extends ListLike<F>> implements Value {
  constructor(
    /** By depth. */
    readonly levels: Inline<Pinned<Records<Level<T>>>>,
    /** No level above it has a directory that waits. */
    public firstWaiting: usize,
    /** All levels above it are finished. */
    public firstUnfinished: usize,
    public waiting: usize,
    /** The highest, with its depth. Nothing below it is visited. */
    public failure: [usize, Pinned<Buf>] | null,
    /** By the number of bits in their size, in short lists, none empty. A long one would be half unused, and stay that long. */
    readonly files: Inline<Lasting<Pinned<Vec<Pinned<U>>>[]>, 64>,
    /** One bit for each of `files` that isn't empty. */
    public sizes: u64,
    /** Of all files that were found. */
    public totalSize: u64,
    /** The number of threads that have started on files. */
    public workers: usize,
  ) {}

  moved(): State<T, F, U> {
    return new State<T, F, U>(
      this.levels.moved(),
      this.firstWaiting,
      this.firstUnfinished,
      this.waiting,
      this.failure,
      this.files.slice(),
      this.sizes,
      this.totalSize,
      this.workers,
    );
  }

  addFile(this: Pinned<State<T, true, Vec<true>>>, file: true, size: u64): void {
    const bit = log64(maxU64(size, 1n));
    const lists = this.files[bit];
    const last = lists.length - 1;
    if (lists.length > 0 && lists.room[last].length < 0x100) {
      const lastList = lists.room[last];
      lastList.push(file);
    } else {
      lists.push(vecOf([file]));
    }
    this.sizes |= wrapU64(1n << u64(bit));
    this.totalSize = wrapU64(this.totalSize + size);
  }

  addFileTarget(this: Pinned<State<T, Pinned<Target>, Records<Target>>>, file: Pinned<Target>, size: u64): void {
    const bit = log64(maxU64(size, 1n));
    const lists = this.files[bit];
    const last = lists.length - 1;
    if (lists.length > 0 && lists.room[last].length < 0x100) {
      const lastList = lists.room[last];
      lastList.push(file);
    } else {
      lists.push(recordsOver(recordsOf([file])));
    }
    this.sizes |= wrapU64(1n << u64(bit));
    this.totalSize = wrapU64(this.totalSize + size);
  }

  /** One of the largest, so no thread starts a big file when the others are nearly done. */
  takeFile(this: Pinned<State<T, true, Vec<true>>>): true | null {
    const bit = checkedIlog2U64(this.sizes);
    if (bit === null) return null;
    const lists = this.files[bit];
    const last = lists.length - 1;
    if (lists.length === 0) return null;
    const list = lists.room[last];
    const file = list.length > 0 ? list.pop() : null;
    lists.length > 0 && lists.room[lists.length - 1].length === 0 ? (() => lists.pop())() : null;
    if (lists.length === 0) this.sizes &= wrapU64(~wrapU64(1n << u64(bit)));
    return file;
  }

  /** About the size of what is in `files[bit]` */
  sizeOf(this: Pinned<State<T, F, U>>, bit: u32): number {
    const lists = this.files[bit];
    return lists.length === 0 ? 0 : ((lists.length - 1) * 0x100 + lists.room[lists.length - 1].length) * 2 ** bit;
  }

  /** As `Bands` does it. If the largest are no small part of a share, one of them, so no thread starts one when the others are nearly done. */
  takeFileTarget(this: Pinned<State<T, F, U>>, worker: usize, workers: usize): F | null {
    const largest = checkedIlog2U64(this.sizes);
    if (largest === null) return null;
    let share: number = 0;
    for (let bit: u32 = 0; bit <= largest; bit++) share += (this.sizeOf(bit) * SHARED_OUT) / workers;
    let bit = largest;
    if (2 ** (largest + 1) < share) {
      for (let left: number = share * Math.min(worker, workers - 1); bit > 0 && left >= this.sizeOf(bit); bit--) left -= this.sizeOf(bit);
    }
    const lists = this.files[bit];
    const last = lists.length - 1;
    if (lists.length === 0) return null;
    const list = lists.room[last];
    const file: F | null = list.length > 0 ? list.pop() : null;
    lists.length > 0 && lists.room[lists.length - 1].length === 0 ? (() => lists.pop())() : null;
    if (lists.length === 0) this.sizes &= wrapU64(~wrapU64(1n << u64(bit)));
    return file;
  }

  add(this: Pinned<State<T, F, U>>, depth: usize, found: Pinned<Records<Inline<T>>>): void {
    if (found.length === 0 || this.hasFailedAbove(depth)) return;
    if (depth === this.levels.length) this.levels.push(new Level<T>(new Records<Inline<T>>(), 0));
    this.waiting += found.length;
    this.firstWaiting = Math.min(this.firstWaiting, depth);
    this.levels.room[depth].unfinished += found.length;
    this.levels.room[depth].waiting.add(found.all());
    found.length = 0;
  }

  /** One of the highest that wait. */
  take(this: Pinned<State<T, F, U>>): [usize, T] | null {
    for (;;) {
      const at = this.firstWaiting;
      if (at >= this.levels.length) return null;
      const level = this.levels.room[at];
      const next: T | null = level.waiting.length > 0 ? level.waiting.pop() : null;
      if (next !== null) {
        this.waiting--;
        return [this.firstWaiting, next];
      }
      this.firstWaiting++;
    }
  }

  /** Returns whether that was the last of the highest unfinished level. */
  finish(this: Pinned<State<T, F, U>>, depth: usize): boolean {
    this.levels.room[depth].unfinished--;
    const before = this.firstUnfinished;
    for (;;) {
      const at = this.firstUnfinished;
      if (!(at < this.levels.length && this.levels.room[at].unfinished === 0)) break;
      this.firstUnfinished++;
    }
    return this.firstUnfinished > before;
  }

  hasFailedAbove(this: Pinned<State<T, F, U>>, depth: usize): boolean {
    "use inline";
    const failure = this.failure;
    return failure !== null && failure[0] < depth;
  }

  isOver(this: Pinned<State<T, F, U>>): boolean {
    return this.firstUnfinished === this.levels.length;
  }
}

class Walk<T extends { moved(): T; become(other: T): void }, F, U extends ListLike<F>> implements Value {
  constructor(
    readonly state: Pinned<GuardedBy<Pinned<State<T, F, U>>, never>>,
    readonly hasWaiting: Condition,
    readonly hasFinishedLevel: Condition,
  ) {}

  awaitTurn<V extends { moved(): V; become(other: V): void }, F, U extends ListLike<F>>(
    this: Walk<Pinned<V>, F, U>,
    depth: usize,
  ): boolean {
    using state = this.state.lock();
    while (state.unsynchronizedValue.firstUnfinished < depth) this.hasFinishedLevel.waitGuarded(state);
    return !state.unsynchronizedValue.hasFailedAbove(depth);
  }

  /** Returns when nothing is left, or more than `most` directories wait. */
  work(
    this: Walk<Pinned<DriverDiscoverDirectory>, true, Vec<true>>,
    pool: Pool,
    visit: (a: Pinned<DriverDiscoverDirectory>, b: () => boolean) => [Pinned<Records<DriverDiscoverDirectory>>, Pinned<Vec<[true, u64]>>],
    startWorker: (() => (a: true, b: boolean) => void) | null,
    most: usize,
  ): void {
    let worker: ((a: true, b: boolean) => void) | null = null as ((a: true, b: boolean) => void) | null;
    let state = this.state.lock();
    let stateLives = true;
    try {
      while (state.unsynchronizedValue.waiting <= most) {
        const stateDirectory = state.unsynchronizedValue.take();
        if (stateDirectory === null) {
          if (
            startWorker !== null &&
            state.unsynchronizedValue.failure === null &&
            (worker !== null || state.unsynchronizedValue.workers < pool.threadsFor(state.unsynchronizedValue.totalSize))
          ) {
            const file = state.unsynchronizedValue.takeFile();
            if (file !== null) {
              state.unsynchronizedValue.workers += bitOf(worker === null);
              const isOver = state.unsynchronizedValue.isOver();
              stateLives = false;
              state.drop();
              if (worker === null) worker = startWorker();
              worker(true, isOver);
              const next = this.state.lock();
              if (stateLives) state.drop();
              state = next;
              stateLives = true;
              continue;
            }
          }
          if (state.unsynchronizedValue.isOver()) break;
          this.hasWaiting.waitGuarded(state);
          continue;
        }
        const [depth, directory] = stateDirectory;
        if (!state.unsynchronizedValue.hasFailedAbove(depth)) {
          stateLives = false;
          state.drop();
          const found = caught(() => visit(directory, () => this.awaitTurn(depth)), ThrownFatal);
          const next = this.state.lock();
          if (stateLives) state.drop();
          state = next;
          stateLives = true;
          if (!(found instanceof ThrownFatal)) {
            const [directories, files] = found;
            const count = directories.length + files.length;
            const hasFiles = files.length !== 0;
            state.unsynchronizedValue.add(depth + 1, directories);
            const all = files.all();
            for (const [, size] of all) state.unsynchronizedValue.addFile(true, size);
            const onlySomeTakeFiles =
              state.unsynchronizedValue.workers >= pool.threadsFor(state.unsynchronizedValue.totalSize) &&
              state.unsynchronizedValue.workers < pool.threads;
            if (hasFiles && onlySomeTakeFiles) {
              this.hasWaiting.notifyAll();
            } else {
              // This thread takes one.
              this.hasWaiting.notifyMany(Math.max(count - 1, 0));
            }
            pool.expectFiles(state.unsynchronizedValue.totalSize);
          } else if (!(found instanceof ThrownFatal && state.unsynchronizedValue.hasFailedAbove(depth + 1))) {
            if (!(found instanceof ThrownFatal)) unreachable();
            const error = found.error;
            state.unsynchronizedValue.failure = [depth, error];
          }
        }
        if (state.unsynchronizedValue.finish(depth)) {
          this.hasFinishedLevel.notifyAll();
          if (state.unsynchronizedValue.isOver()) this.hasWaiting.notifyAll();
        }
      }
      return;
    } finally {
      if (stateLives) state.drop();
    }
  }

  /** Returns when nothing is left, or more than `most` directories wait. */
  workDirectory(
    this: Walk<Pinned<FmtFilesDirectory>, Pinned<Target>, Records<Target>>,
    pool: Pool,
    visit: (a: Pinned<FmtFilesDirectory>, b: () => boolean) => [Pinned<Records<FmtFilesDirectory>>, Pinned<Vec<[Pinned<Target>, u64]>>],
    startWorker: (() => (a: Pinned<Target>, b: boolean) => void) | null,
    most: usize,
  ): void {
    let worker: ((a: Pinned<Target>, b: boolean) => void) | null = null as ((a: Pinned<Target>, b: boolean) => void) | null;
    let number: usize = 0;
    let state = this.state.lock();
    let stateLives = true;
    try {
      while (state.unsynchronizedValue.waiting <= most) {
        const stateDirectory = state.unsynchronizedValue.take();
        if (stateDirectory === null) {
          if (
            startWorker !== null &&
            state.unsynchronizedValue.failure === null &&
            (worker !== null || state.unsynchronizedValue.workers < pool.threadsFor(state.unsynchronizedValue.totalSize))
          ) {
            if (worker === null) number = state.unsynchronizedValue.workers;
            const file = state.unsynchronizedValue.takeFileTarget(number, pool.threadsFor(state.unsynchronizedValue.totalSize));
            if (file !== null) {
              state.unsynchronizedValue.workers += bitOf(worker === null);
              const isOver = state.unsynchronizedValue.isOver();
              stateLives = false;
              state.drop();
              if (worker === null) worker = startWorker();
              worker!(file, isOver);
              const next = this.state.lock();
              if (stateLives) state.drop();
              state = next;
              stateLives = true;
              continue;
            }
          }
          if (state.unsynchronizedValue.isOver()) break;
          this.hasWaiting.waitGuarded(state);
          continue;
        }
        const [depth, directory] = stateDirectory;
        if (!state.unsynchronizedValue.hasFailedAbove(depth)) {
          stateLives = false;
          state.drop();
          const found = caught(() => visit(directory, () => this.awaitTurn(depth)), ThrownFatal);
          const next = this.state.lock();
          if (stateLives) state.drop();
          state = next;
          stateLives = true;
          if (!(found instanceof ThrownFatal)) {
            const [directories, files] = found;
            const count = directories.length + files.length;
            const hasFiles = files.length !== 0;
            state.unsynchronizedValue.add(depth + 1, directories);
            const all = files.all();
            for (const [file, size] of all) state.unsynchronizedValue.addFileTarget(file, size);
            const onlySomeTakeFiles =
              state.unsynchronizedValue.workers >= pool.threadsFor(state.unsynchronizedValue.totalSize) &&
              state.unsynchronizedValue.workers < pool.threads;
            if (hasFiles && onlySomeTakeFiles) {
              this.hasWaiting.notifyAll();
            } else {
              // This thread takes one.
              this.hasWaiting.notifyMany(Math.max(count - 1, 0));
            }
            pool.expectFiles(state.unsynchronizedValue.totalSize);
          } else if (!(found instanceof ThrownFatal && state.unsynchronizedValue.hasFailedAbove(depth + 1))) {
            if (!(found instanceof ThrownFatal)) unreachable();
            const error = found.error;
            state.unsynchronizedValue.failure = [depth, error];
          }
        }
        if (state.unsynchronizedValue.finish(depth)) {
          this.hasFinishedLevel.notifyAll();
          if (state.unsynchronizedValue.isOver()) this.hasWaiting.notifyAll();
        }
      }
      return;
    } finally {
      if (stateLives) state.drop();
    }
  }
}

/** Calls `visit` with `root` and with all that it returns. `Err` is that of one of the highest directories that fail. */
export function walk(
  pool: Pool,
  root: Pinned<DriverDiscoverDirectory>,
  visit: (a: Pinned<DriverDiscoverDirectory>, b: () => boolean) => Pinned<Records<DriverDiscoverDirectory>>,
): void {
  const visit2 = (
    it: Pinned<DriverDiscoverDirectory>,
    awaitTurn: () => boolean,
  ): [Pinned<Records<DriverDiscoverDirectory>>, Pinned<Vec<[true, u64]>>] => [visit(it, awaitTurn), new Vec<[true, u64]>()];
  pinned(walkAndWork(pool, root, visit2, () => (given: true, given2: boolean): void => {}));
}

/** Like `walk`. Returns the files that weren't given to a worker. */
function walkAndWork(
  pool: Pool,
  root: Pinned<DriverDiscoverDirectory>,
  visit: (a: Pinned<DriverDiscoverDirectory>, b: () => boolean) => [Pinned<Records<DriverDiscoverDirectory>>, Pinned<Vec<[true, u64]>>],
  startWorker: () => (a: true, b: boolean) => void,
): Vec<true> {
  const walk = new Walk<Pinned<DriverDiscoverDirectory>, true, Vec<true>>(
    GuardedBy.new<Pinned<State<Pinned<DriverDiscoverDirectory>, true, Vec<true>>>, never>(
      new State<Pinned<DriverDiscoverDirectory>, true, Vec<true>>(
        /* levels */ new Records<Level<Pinned<DriverDiscoverDirectory>>>(),
        /* firstWaiting */ 0,
        /* firstUnfinished */ 0,
        /* waiting */ 0,
        /* failure */ null,
        /* files */ madeTimes<Pinned<Vec<Pinned<Vec<true>>>>>(64, () => new Vec<Pinned<Vec<true>>>()).slice(),
        /* sizes */ 0n,
        /* totalSize */ 0n,
        /* workers */ 0,
      ),
    ),
    Condition.new(),
    Condition.new(),
  );
  walk.state.getMut().add(0, recordsOver(recordsOf([root])));
  walk.work(pool, visit, null, FEW);
  if (!walk.state.getMut().isOver()) {
    pool.forEach(pool.threads, 1, given => {
      walk.work(pool, visit, startWorker, USIZE_MAX);
    });
  }
  const state = walk.state.getMut();
  const old = state.failure;
  state.failure = null;
  if (old !== null) {
    const error = old[1];
    throw new ThrownFatal(error);
  }
  const all = state.files;
  const vec = pinned(new Vec<true>());
  for (const part of all) {
    for (const part2 of part.taken().all()) {
      for (const item of part2.all()) vec.push(item);
    }
  }
  return vec.moved();
}

/** Like `walk`. Returns the files that weren't given to a worker. */
export function walkAndWork_FilesDirectoryFilesTarget(
  pool: Pool,
  root: Pinned<FmtFilesDirectory>,
  visit: (a: Pinned<FmtFilesDirectory>, b: () => boolean) => [Pinned<Records<FmtFilesDirectory>>, Pinned<Vec<[Pinned<Target>, u64]>>],
  startWorker: () => (a: Pinned<Target>, b: boolean) => void,
): Records<Target> {
  const walk = new Walk<Pinned<FmtFilesDirectory>, Pinned<Target>, Records<Target>>(
    GuardedBy.new<Pinned<State<Pinned<FmtFilesDirectory>, Pinned<Target>, Records<Target>>>, never>(
      new State<Pinned<FmtFilesDirectory>, Pinned<Target>, Records<Target>>(
        /* levels */ new Records<Level<Pinned<FmtFilesDirectory>>>(),
        /* firstWaiting */ 0,
        /* firstUnfinished */ 0,
        /* waiting */ 0,
        /* failure */ null,
        madeTimes(64, (): Pinned<Vec<Pinned<Records<Target>>>> => new Vec<Pinned<Records<Target>>>()).slice(),
        /* sizes */ 0n,
        /* totalSize */ 0n,
        /* workers */ 0,
      ),
    ),
    Condition.new(),
    Condition.new(),
  );
  walk.state.getMut().add(0, recordsOver(recordsOf<FmtFilesDirectory>([root])));
  walk.workDirectory(pool, visit, null, FEW);
  if (!walk.state.getMut().isOver()) {
    pool.forEach(pool.threads, 1, (given: usize): void => {
      walk.workDirectory(pool, visit, startWorker, USIZE_MAX);
    });
  }
  const state = walk.state.getMut();
  const old = state.failure;
  state.failure = null;
  if (old !== null) {
    const error = old[1];
    throw new ThrownFatal(error);
  }
  const all = state.files;
  const records = pinned(new Records<Target>());
  for (const part of all) {
    for (const part2 of part.taken().all()) {
      for (const item of part2.all()) records.push(item);
    }
  }
  return records.moved();
}

"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { USIZE_MAX, unreachable } from "../../../rust/core.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Vec, partitionPoint, pinned, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { u64, wrapU64 } from "dough";
import type { CommitView } from "./commit.ts";
import { type Program, type Query, type QueryFrame, queryHash_1348 } from "./index.ts";
import type { Reported } from "./sink.ts";
import { FileLocalTables, LocalBuffer } from "../local.ts";
import type { FileId, Sym } from "../program.ts";
import type { Publish } from "../table.ts";
import { OwnStore, type TypeStore } from "../types.ts";
import { fxHash, sharedSortUnstable6 } from "../util.ts";
import { makeOnce } from "../../../rust/threads.ts";

/**
 * Permission to store a finished result. `Checker.leave` and the scopes in check/mod.rs create one that knows when the
 * computation began.
 *
 * Records `Task.heldBack` at the start of the computation. See `Task.hasHeldBackSince`.
 */
export type Stored = u64;

/**
 * For a result whose computation has no known start. `Task.heldBack` never reaches `u64::MAX`, so the result
 * always counts as deferred.
 */
export function newStored(): Stored {
  return 0xffffffffffffffffn;
}

/** `heldBack`: `Task.heldBack` when the computation began. */
export function storedSince(heldBack: u64): Stored {
  return heldBack;
}

/**
 * The same permission, but the result waits for the next commit, so a later store under the same key can still
 * replace it.
 */
export function storedHeldBack(self: Stored): Stored {
  return newStored();
}

/**
 * To which of the checker's queries in progress something has been done that is done to all of them from a position up:
 * they are in `Task.cycleMembers`, or they have a mark.
 *
 * A walk through n functions that call one another comes back around at most of its steps, and nearly every member of
 * one cycle is a member of the cycle before. Going through all of them each time costs n^2, in time and in memory.
 */
export class RangesInProgress implements Value {
  constructor(
    /** Ranges of positions on `Checker.stack`, in ascending order, with a gap between any two. */
    readonly ranges: Inline<Pinned<Vec<[usize, usize]>>>,
    /** `QueryFrame.serial` of the innermost query when `ranges` last changed. A query pushed since has a higher one. */
    public innermost: u64,
  ) {}

  static default(): RangesInProgress {
    return new RangesInProgress(new Vec<[usize, usize]>(), 0n);
  }

  /** `add`, for the frames from `from` up. */
  addFrom(this: Pinned<RangesInProgress>, frames: Lasting<QueryFrame[]>, from: usize, add: (a: [usize, usize]) => void): void {
    const innermost: u64 = frames.length > 0 ? frames[frames.length - 1].serial : 0n;
    const last: [usize, usize] | null = this.ranges.length > 0 ? this.ranges.room[this.ranges.length - 1] : null;
    if (innermost === this.innermost && last !== null && from >= last[0] && from < last[1] && last[1] === frames.length) return;
    const kept = partitionPoint(frames, 0, frames.length, frame => frame.serial <= this.innermost);
    this.add([from, frames.length], kept, innermost, add);
  }

  /** Forgets the positions of the queries that have left the stack since `ranges` last changed. `kept`, `innermost`: see `add`. */
  forgetPopped(this: Pinned<RangesInProgress>, kept: usize, innermost: u64): void {
    for (;;) {
      const last = this.ranges.length - 1;
      if (this.ranges.length === 0) break;
      if (this.ranges.room[last][0] < kept) {
        this.ranges.room[last] = [this.ranges.room[last][0], Math.min(this.ranges.room[last][1], kept)];
        break;
      }
      if (this.ranges.length > 0) this.ranges.pop();
    }
    this.innermost = innermost;
  }

  /**
   * Adds `positions`, which end at the top of the stack. Calls `add` with each part of them that's new.
   *
   * `kept`: how many queries at the bottom of the stack have a serial number up to `this.innermost`. The rest were
   * pushed since. `innermost`: the serial number of the query at the top.
   */
  add(this: Pinned<RangesInProgress>, positions: [usize, usize], kept: usize, innermost: u64, add: (a: [usize, usize]) => void): void {
    this.forgetPopped(kept, innermost);
    if (positions[0] >= positions[1]) return;
    // Positions from here up are in `ranges` or have been passed to `add`.
    let doneFrom: usize = positions[1];
    for (;;) {
      const last: [usize, usize] | null =
        this.ranges.length > 0 && this.ranges.room[this.ranges.length - 1][1] >= positions[0] ? (() => this.ranges.pop())() : null;
      if (last === null) break;
      if (last[1] < doneFrom) add([last[1], doneFrom]);
      doneFrom = last[0];
    }
    if (positions[0] < doneFrom) {
      add([positions[0], doneFrom]);
      doneFrom = positions[0];
    }
    this.ranges.push([doneFrom, positions[1]]);
  }

  clear(this: Pinned<RangesInProgress>): void {
    "use inline";
    this.ranges.length = 0;
    this.innermost = 0n;
  }
}

/** One per `Checker`. */
export class Task {
  constructor(
    /** The round, and an index that's unique within the round. `null` until `begin`. */
    public roundAndIndex: [u32, u32] | null,
    /** The file the task is visiting. */
    public file: FileId | null,
    /** Files the task has visited with no end-of-file commit yet, so their results aren't final. */
    readonly uncommittedFiles: Inline<Pinned<Vec<FileId>>>,
    /** `Some(q)`: the diagnostic belongs to the entry that `q` stores. `null`: it belongs to the task. */
    readonly diagnostics: Inline<Pinned<Vec<[Query | null, Pinned<Reported>]>>>,
    /** True if a query of this task has re-entered itself. */
    public closedACycle: boolean,
    /** See `OrderDependent`. */
    readonly orderDependentVariances: Inline<Pinned<Vec<OrderDependent>>>,
    /** See `holdBack`. */
    public heldBack: u64,
    /** `Some`: the task commits while it runs and sees other tasks' commits. See `commit`. */
    public view: Pinned<CommitView> | null,
    /** See `discard`. Set under `&Checker`. */
    public wasDiscarded: boolean,
    /** The task is never discarded. It's the only task of the last round. */
    public isTrusted: boolean,
    /** See `discardUntilRecheck`. */
    public canRecheckEarly: boolean,
    /** See `discardUntilImportsAreChecked`. */
    public waitsForImports: boolean,
    /** See `closeCycle`. */
    public isFirstInOrder: boolean,
    public isFirstInComponent: boolean,
    public isFirstInRound: boolean,
    public hasUnsharedVariances: boolean,
    /** See `takeCycleMembers`. */
    readonly cycleMembers: Inline<Pinned<Vec<u64>>>,
    readonly membersInProgress: Inline<Pinned<RangesInProgress>>,
    /** How many hashes were added to `cycleMembers`. */
    public cycleMembersAdded: u64,
    /** How often `closeCycle` was called. */
    public closedCycles: u32,
    /** `Buffer.logLengths` at the first cycle the task has resolved since it was last idle. */
    public cycleSinceIdle: [usize, usize] | null,
    /**
     * While `cycleSinceIdle` is set: the lowest position on the checker's stack of a query in those cycles, or 0 if
     * the task can't tell. Once the stack is lower than this, every query in the cycles has stored its result. See
     * `leavesTheCyclesBelow`.
     */
    public cycleEndsBelow: usize,
    /** See `takeLoggedAtCycles`. */
    readonly loggedAtCycles: Inline<Pinned<Vec<[[usize, usize], [usize, usize]]>>>,
    /** `Buffer.logLengths` when the task was last idle. */
    public loggedWhenIdle: [usize, usize],
    public mostLoggedBetweenIdleMoments: usize,
    /**
     * The tables the task writes to immediately, as a bit set by slot. See `mayWriteImmediately`. 0 means none, or
     * none until the next commit (`stopWritingImmediately`).
     */
    public immediateTables: Wide,
    /** A commit resets `immediateTables` to this. */
    public immediateTablesAfterCommit: Wide,
    /**
     * Length of the prefix of `diagnostics` that was logged before `stopWritingImmediately`. `usize::MAX` if it
     * hasn't been called since the last commit.
     */
    public diagnosticsLoggedBeforeStop: usize,
    public commitsOnlyBetweenFiles: boolean,
    /** The types, signatures, mappers and component lists the task has created. */
    readonly own: Inline<Pinned<OwnStore>>,
    /** Interior-mutable because every table access takes `&Task`, and some happen under `&Checker`. See `Task.buffer`. */
    readonly buffer: Inline<Pinned<LocalBuffer>>,
    readonly fileLocal: Inline<Pinned<FileLocalTables>>,
  ) {}

  /**
   * Returns a task that shares nothing. It reads the shared tables, and everything it writes is dropped with it.
   * `arena` belongs to the calling thread, which runs the task. `types` holds the published records.
   */
  static newIn(types: Pinned<TypeStore>): Task {
    return new Task(
      /* roundAndIndex */ null,
      /* file */ null,
      /* uncommittedFiles */ new Vec<u32>(),
      /* diagnostics */ new Vec<[Query | null, Pinned<Reported>]>(),
      /* closedACycle */ false,
      new Vec<OrderDependent>(),
      /* heldBack */ 0n,
      /* view */ null,
      /* wasDiscarded */ false,
      /* isTrusted */ false,
      /* canRecheckEarly */ false,
      /* waitsForImports */ false,
      /* isFirstInOrder */ false,
      /* isFirstInComponent */ false,
      /* isFirstInRound */ false,
      /* hasUnsharedVariances */ false,
      /* cycleMembers */ new Vec<u64>(),
      /* membersInProgress */ RangesInProgress.default(),
      /* cycleMembersAdded */ 0n,
      /* closedCycles */ 0,
      /* cycleSinceIdle */ null,
      /* cycleEndsBelow */ 0,
      /* loggedAtCycles */ new Vec<[[usize, usize], [usize, usize]]>(),
      /* loggedWhenIdle */ [0, 0],
      /* mostLoggedBetweenIdleMoments */ 0,
      /* immediateTables */ new Wide(0n, 0n),
      /* immediateTablesAfterCommit */ new Wide(0n, 0n),
      /* diagnosticsLoggedBeforeStop */ USIZE_MAX,
      /* commitsOnlyBetweenFiles */ false,
      OwnStore.newIn(types),
      LocalBuffer.new(),
      FileLocalTables.new(),
    );
  }

  /**
   * Starts the task. `round` counts from 0, and `index` is unique within the round. Drops everything the task owned
   * before, so no id with `LOCAL` and no reference from a table that outlives the task may be live.
   */
  begin(round: u32, index: u32): void {
    "use inline";
    this.dropEverything();
    this.roundAndIndex = [round, index];
  }

  /** True once `begin` has been called. */
  isPlanned(): boolean {
    return this.roundAndIndex !== null;
  }

  /** Returns a number that's unique to this task. */
  number(): u64 {
    "use inline";
    const roundAndIndex = this.roundAndIndex;
    return roundAndIndex !== null ? wrapU64(u64(roundAndIndex[0]) << 32n) | u64(roundAndIndex[1]) : 0xffffffffffffffffn;
  }

  /**
   * Call after `begin`. `isTrusted`: see the field. `immediateTables`: the tables the task writes to immediately,
   * as a bit set by slot.
   */
  seeCommits(view: Pinned<CommitView>, isTrusted: boolean, immediateTables: Wide): void {
    "use inline";
    this.buffer.beginLog();
    this.view = view;
    this.isTrusted = isTrusted;
    this.immediateTablesAfterCommit = immediateTables;
    this.resumeWritingImmediately();
  }

  /**
   * True if an entry of the table with `slot`, stored with `stored`, is published immediately instead of at the next
   * commit. The caller has checked that neither its key nor its value is bound.
   *
   * A task that hits an entry doesn't evaluate it, so it must also be able to hit everything that was stored during
   * that evaluation. Entries keyed by syntax wait for the commit. So an entry is published immediately only if
   * nothing was deferred since its evaluation began. Then everything that evaluation stored was also published
   * immediately, before the entry.
   */
  mayWriteImmediately(slot: u32, stored: Stored): boolean {
    "use inline";
    return !this.immediateTables.shr(slot).and(new Wide(1n, 0n)).isZero() && !this.hasHeldBackSince(stored) && !this.overlapsACycleCommit();
  }

  /** True if the task writes to any table immediately. */
  writesImmediately(): boolean {
    "use inline";
    return !this.immediateTables.isZero() && !this.overlapsACycleCommit();
  }

  /**
   * Stops immediate writes until the task's next commit. An immediate write can't be rolled back, and from here on
   * the task's results may be discarded with it, or may depend on an entry that other tasks can't see yet and would
   * compute differently. It's called when the task is discarded, when it notes something that can make its commit
   * invalid, and when it stores the result of a member of a resolution cycle.
   */
  stopWritingImmediately(): void {
    const old = this.immediateTables;
    this.immediateTables = new Wide(0n, 0n);
    if (!old.isZero()) this.diagnosticsLoggedBeforeStop = this.diagnostics.length;
  }

  /**
   * Call at the start and after a commit. By then the task's notes are known to be valid and its deferred entries
   * are published.
   */
  resumeWritingImmediately(): void {
    this.commitsOnlyBetweenFiles = false;
    if (!this.getWasDiscarded()) {
      this.immediateTables = this.immediateTablesAfterCommit;
      const logged = this.immediateTablesAfterCommit.isZero() ? 0 : USIZE_MAX;
      this.diagnosticsLoggedBeforeStop = logged;
    }
  }

  /**
   * Call where the visit reports what only the first evaluation of a type reports. If the visit is discarded later, the
   * next one has to evaluate the type again, so nothing of it is published before the file is checked.
   */
  commitOnlyBetweenFiles(): void {
    "use inline";
    this.commitsOnlyBetweenFiles = true;
    this.stopWritingImmediately();
  }

  getCommitsOnlyBetweenFiles(): boolean {
    return this.commitsOnlyBetweenFiles;
  }

  /** Length of the prefix of `diagnostics` that was logged while the task wrote immediately. */
  loggedWhileWritingImmediately(): usize {
    return this.diagnosticsLoggedBeforeStop;
  }

  getView(): Pinned<CommitView> | null {
    return this.view;
  }

  /** True once `seeCommits` has been called. */
  commits(): boolean {
    return this.view !== null;
  }

  /** True if a commit of this task will publish what it stores now. */
  sharesWhatItStores(): boolean {
    "use inline";
    return this.commits() && !this.getWasDiscarded();
  }

  /** Discards everything the task has done since its last commit and everything it does from now on. */
  discard(): void {
    "use inline";
    if (this.commits() && !this.isTrusted) this.wasDiscarded = true;
    this.stopWritingImmediately();
  }

  /**
   * Discards the task because of a cycle or an invalid commit. Another task can recheck its files while the others
   * still run: after a cycle, once a commit resolves that cycle. After an invalid commit, right away.
   */
  discardUntilRecheck(): void {
    "use inline";
    this.canRecheckEarly = !this.getWasDiscarded() || this.canRecheckEarly;
    this.discard();
  }

  getCanRecheckEarly(): boolean {
    return this.canRecheckEarly;
  }

  getWasDiscarded(): boolean {
    return this.wasDiscarded;
  }

  /**
   * Call before the task visits a file. `isFirst`: every earlier file in program order is final, or this task has
   * checked it. `isFirstInComponent`: the same, counting only the earlier files in that file's import cycle.
   */
  setFirstInOrder(isFirst: boolean, isFirstInComponent: boolean): void {
    "use inline";
    this.isFirstInOrder = isFirst;
    this.isFirstInComponent = isFirstInComponent;
  }

  /**
   * Discards the task because of something that a file which the visited one refers to has to report first. The recheck would
   * be discarded too before that file is checked.
   */
  discardUntilImportsAreChecked(): void {
    this.waitsForImports = !this.getWasDiscarded() || this.waitsForImports;
    this.discardUntilRecheck();
  }

  isTrustedAboutEveryCycle(): boolean {
    return this.isFirstInOrder || this.isTrusted;
  }

  getWaitsForImports(): boolean {
    return this.waitsForImports;
  }

  /** `isFirst`: every earlier file in program order is final or waits for the last round. */
  setFirstInRound(isFirst: boolean): void {
    "use inline";
    this.isFirstInRound = isFirst;
    this.hasUnsharedVariances = false;
  }

  /** True if something that the task measured depends on where it entered a cycle. */
  hasEntryDependentVariances(): boolean {
    "use inline";
    return this.orderDependentVariances.all().some(x => x.dependsOnEntry);
  }

  /** The task didn't share variances that it measured, only because it doesn't decide them. */
  noteUnsharedVariances(): void {
    this.hasUnsharedVariances = true;
  }

  getHasUnsharedVariances(): boolean {
    return this.hasUnsharedVariances;
  }

  /**
   * True if the variances that the task measures are those that every other task uses, wherever it enters a cycle. A
   * file that waits for the last round, because it reached a limit, doesn't decide them: the last round finds what
   * was committed before it.
   */
  decidesVariances(): boolean {
    return this.isFirstInRound || this.isTrustedAboutEveryCycle();
  }

  /**
   * `closeCycle` for a cycle whose members are `stack[from..]`. `stack` and `frames` are the checker's.
   *
   * `isReachableOnlyByImporters`: for the members at these positions. It isn't called again for those of an earlier
   * cycle that are still in progress: a task that isn't first after one is discarded.
   */
  closeCycleInProgress(
    isReachableOnlyByImporters: (a: [usize, usize]) => boolean,
    stack: Lasting<Query[]>,
    frames: Lasting<QueryFrame[]>,
    from: usize,
  ): void {
    let isReachableByOthers: boolean = false as boolean;
    const isInDoubt = !this.isTrustedAboutEveryCycle() && this.isFirstInComponent;
    const addMembers = (all: Pinned<Vec<u64>>): void => {
      const inProgress = this.membersInProgress;
      inProgress.addFrom(frames, from, new_ => {
        const from2 = new_[0];
        const to = new_[1];
        for (let i = from2; i < to; i++) {
          all.push(fxHash<Query>(stack[i], queryHash_1348));
        }
        if (isInDoubt && !isReachableOnlyByImporters(new_)) {
          isReachableByOthers = true as boolean;
          return;
        }
      });
    };
    this.closeCycleOf(() => !isReachableByOthers, from, addMembers);
  }

  /** `addMembers` adds the hashes of the queries in the cycle that `cycleMembers` may lack. */
  closeCycleOf(isReachableOnlyByImporters: () => boolean, from: usize, addMembers: (a: Pinned<Vec<u64>>) => void): void {
    this.closedCycles = (this.closedCycles + 1) >>> 0;
    if (this.getWasDiscarded()) return;
    const members = this.cycleMembers;
    const before = members.length;
    addMembers(members);
    const added = u64(members.length - before);
    this.cycleMembersAdded = wrapU64(this.cycleMembersAdded + added);
    if (this.isFirst(isReachableOnlyByImporters)) {
      this.keepResultsOfCycle(from);
      return;
    }
    this.discardUntilRecheck();
    const view = this.getView();
    if (view !== null) {
      view.hideCommitsOfLaterFilesUnderPinned();
    }
  }

  /**
   * True if no check of an earlier file can still get to where the task is. For `isReachableOnlyByImporters`, see
   * `closeCycle`.
   */
  isFirst(isReachableOnlyByImporters: () => boolean): boolean {
    "use inline";
    return this.isFirstInOrder || this.isTrusted || (this.isFirstInComponent && isReachableOnlyByImporters());
  }

  /**
   * For what is different if the check of an earlier file gets there first. Another task rechecks the file once the
   * earlier files are final.
   */
  discardUnlessFirst(isReachableOnlyByImporters: () => boolean): void {
    if (!this.getWasDiscarded() && !this.isFirst(isReachableOnlyByImporters)) this.discardUntilRecheck();
  }

  /**
   * For a cycle whose members are `stack[from..]`, in a task that isn't discarded because of it. If `from` is 0, all that
   * the task stores until it's idle belongs to the cycle.
   */
  keepResultsOfCycle(from: usize): void {
    "use noinline";
    if (this.cycleSinceIdle === null) {
      const logged = this.getBuffer().logLengths();
      this.cycleSinceIdle = logged;
      this.cycleEndsBelow = from;
    } else {
      this.cycleEndsBelow = Math.min(this.cycleEndsBelow, from);
    }
    this.stopWritingImmediately();
  }

  /**
   * Returns the `members` of the cycles this task has resolved since its last commit, sorted. For a task that was
   * discarded because of a cycle, that cycle is included.
   */
  takeCycleMembers(): Vec<u64> {
    const members = pinned(this.cycleMembers.taken());
    this.membersInProgress.clear();
    sharedSortUnstable6<u64>(members.all());
    members.dedup((x, y) => x === y);
    return members.moved();
  }

  /** True if the task has resolved a cycle since its last commit. */
  hasResolvedACycle(): boolean {
    "use inline";
    return this.cycleSinceIdle !== null || this.loggedAtCycles.length !== 0;
  }

  /**
   * Call for a commit, before `Buffer.takeLog`. Returns the parts of the log that the task wrote between resolving
   * a cycle and its next idle moment, as `Buffer.logLengths` at both ends. Empty if it hasn't resolved a cycle
   * since its last commit.
   *
   * These parts include the result of every query in a cycle: a part ends at an idle moment, where the stack is empty,
   * or when the query below the lowest member has left the stack (`leavesTheCyclesBelow`), and a query stores its
   * result before the query below it leaves. They don't include what the task logs after that. Another task that
   * computes one of those needs the cycle's queries, so it has either hit them or stored one itself.
   */
  takeLoggedAtCycles(): Vec<[[usize, usize], [usize, usize]]> {
    "use inline";
    this.noteIdle();
    return this.loggedAtCycles.taken().moved();
  }

  /**
   * True if a commit with the results of a cycle's members has begun since the task was last idle. The evaluation in
   * progress may have missed one member and hit the next. That doesn't close a cycle, and no entry point into the
   * cycle gives that result. So the task writes nothing immediately until it's idle again, where
   * `Checker.discardIfMissedCycleMember` takes a closer look.
   */
  overlapsACycleCommit(): boolean {
    "use inline";
    const view = this.view;
    return view !== null && view.overlapsACycleCommit();
  }

  /**
   * Call when nothing is in progress in the task. Records the log lengths for `loggedSinceIdle` and ends the log
   * range of a resolved cycle.
   */
  noteIdle(): void {
    this.endLogRangeOfCycles();
    const before = this.loggedWhenIdle;
    const now = this.getBuffer().logLengths();
    const logged = Math.max(now[0] + now[1] - (before[0] + before[1]), 0);
    const most = this.mostLoggedBetweenIdleMoments;
    this.mostLoggedBetweenIdleMoments = Math.max(most, logged);
    this.loggedWhenIdle = now;
  }

  getMostLoggedBetweenIdleMoments(): usize {
    return this.mostLoggedBetweenIdleMoments;
  }

  /**
   * Call when a query has left the checker's stack, which now has `height` entries. Ends the log range of the cycles
   * the task has resolved if all of their queries are done.
   */
  leavesTheCyclesBelow(height: usize): void {
    "use inline";
    if (height < this.cycleEndsBelow) this.endLogRangeOfCycles();
  }

  cyclesEndBelow(height: usize): boolean {
    return this.cycleEndsBelow < height;
  }

  endLogRangeOfCycles(): void {
    "use inline";
    const from = this.cycleSinceIdle;
    if (from !== null) this.endLogRangeOfCyclesSince(from);
    this.cycleEndsBelow = 0;
  }

  endLogRangeOfCyclesSince(from: [usize, usize]): void {
    "use cold";
    this.cycleSinceIdle = null;
    const logged = this.getBuffer().logLengths();
    this.loggedAtCycles.push([from, logged]);
  }

  /** The keys the task has stored under since it was last idle, except for its immediate writes. */
  loggedSinceIdle(): [Lasting<[u32, u32][]>, Lasting<[u32, u32, u32][]>] {
    return this.getBuffer().loggedSince(this.loggedWhenIdle);
  }

  /** Ends a task that commits, on its own thread, after its last commit. */
  end(program: Program): void {
    "use inline";
    program.types.reclaimIds(this.own);
    this.dropEverything();
  }

  /**
   * Marks the computations in progress as depending on more than their key and the program. That covers every frame
   * on the stack, so this is a counter, and each computation compares it when it ends. See `hasHeldBackSince`.
   */
  holdBack(): void {
    this.heldBack = wrapU64(this.heldBack + 1n);
  }

  /** Number of `holdBack` calls so far. */
  getHeldBack(): u64 {
    return this.heldBack;
  }

  /** True if `holdBack` was called since the computation behind `stored` began, or if its start is unknown. */
  hasHeldBackSince(stored: Stored): boolean {
    return stored !== this.heldBack;
  }

  /**
   * Starts the visit of `file`. Entries keyed by its nodes are stored densely from now on. Drops the entries of the
   * `FileLocal` tables and keeps those of the `Buffered` tables. A task can visit any number of files.
   * `isImported`: true if another file can refer to `file`. If not, anything that mentions `file` is bound and is
   * never published.
   */
  beginFile(file: FileId, isImported: boolean): void {
    this.file = file;
    this.uncommittedFiles.push(file);
    this.noteIdle();
    this.own.addVisitedFile(file);
    if (!isImported) this.own.addUnimportedFile(file);
    this.buffer.beginFile(file, isImported);
    this.fileLocal.beginFile(file);
    const view = this.view;
    if (view !== null) view.pin(file);
  }

  /**
   * Resets the task to what `newIn` returned but keeps its memory, which a worker's next task reuses. The pattern
   * lists every field, so adding a field without resetting it here is a compile error.
   */
  dropEverything(): void {
    const {
      uncommittedFiles,
      diagnostics,
      orderDependentVariances,
      cycleMembers,
      membersInProgress,
      loggedAtCycles,
      own,
      buffer,
      fileLocal,
    } = this;
    this.roundAndIndex = null;
    this.file = null;
    this.view = null;
    uncommittedFiles.length = 0;
    diagnostics.length = 0;
    this.closedACycle = false;
    this.isTrusted = false;
    orderDependentVariances.length = 0;
    this.heldBack = 0n;
    this.wasDiscarded = false;
    this.canRecheckEarly = false;
    this.waitsForImports = false;
    this.isFirstInOrder = false;
    this.isFirstInComponent = false;
    this.isFirstInRound = false;
    this.hasUnsharedVariances = false;
    cycleMembers.length = 0;
    membersInProgress.clear();
    this.cycleMembersAdded = 0n;
    this.closedCycles = 0;
    this.cycleSinceIdle = null;
    this.cycleEndsBelow = 0;
    loggedAtCycles.length = 0;
    this.loggedWhenIdle = [0, 0];
    this.mostLoggedBetweenIdleMoments = 0;
    this.immediateTables = new Wide(0n, 0n);
    this.immediateTablesAfterCommit = new Wide(0n, 0n);
    this.diagnosticsLoggedBeforeStop = USIZE_MAX;
    this.commitsOnlyBetweenFiles = false;
    own.clear();
    buffer.clear();
    fileLocal.clear();
  }

  /** The task-local parts of the `Buffered` tables. */
  getBuffer(): Pinned<LocalBuffer> {
    return this.buffer;
  }

  /** The entries of the `FileLocal` tables. */
  getFileLocal(): Pinned<FileLocalTables> {
    return this.fileLocal;
  }
}

/**
 * Variances that a task computed during a cycle (`variancesWorker` was re-entered for a symbol in progress), so their
 * value depends on the entry point into the cycle. The masks record how the task used them, with one bit per type
 * parameter. The last bit covers every parameter from the 32nd on.
 */
export class OrderDependent implements Value {
  constructor(
    readonly sym: Sym,
    readonly variances: Bytes,
    /** The value depends on where a cycle was entered, so the first file in program order that measures it decides it. */
    readonly dependsOnEntry: boolean,
    /** Two different type arguments were compared under this variance and are related. */
    readonly compared: u32,
    /**
     * Two type arguments were compared under this variance and aren't related, so comparing the type argument lists
     * fails whatever the other variances are. `relateVariances` then tests three more properties of the list.
     */
    readonly failed: u32,
    /** The target type argument was `void` in a comparison that failed (`hasCovariantVoidArgument`). */
    readonly voidTargets: u32,
    /** Inference read this variance. It only tests for contravariance. */
    readonly inferred: u32,
  ) {}

  withCompared(value: u32): OrderDependent {
    "use inline";
    return new OrderDependent(
      this.sym,
      this.variances,
      this.dependsOnEntry,
      /* compared */ value,
      this.failed,
      this.voidTargets,
      this.inferred,
    );
  }

  withFailed(value: u32): OrderDependent {
    "use inline";
    return new OrderDependent(
      this.sym,
      this.variances,
      this.dependsOnEntry,
      this.compared,
      /* failed */ value,
      this.voidTargets,
      this.inferred,
    );
  }

  withVoidTargets(value: u32): OrderDependent {
    "use inline";
    return new OrderDependent(
      this.sym,
      this.variances,
      this.dependsOnEntry,
      this.compared,
      this.failed,
      /* voidTargets */ value,
      this.inferred,
    );
  }

  withInferred(value: u32): OrderDependent {
    "use inline";
    return new OrderDependent(
      this.sym,
      this.variances,
      this.dependsOnEntry,
      this.compared,
      this.failed,
      this.voidTargets,
      /* inferred */ value,
    );
  }

  /** True if a result of the task can differ under the variances `serial`. */
  conflictsWith(serial: Bytes): boolean {
    // `VarianceFlagsVarianceMask`: invariant, covariant, contravariant. `VarianceFlagsAllowsStructuralFallback`.
    const all = this.variances;
    const count = Math.min(all.length, serial.length);
    let holds = anyFrom(0, count, i => {
      const own = all[i];
      const serial2 = serial[i];
      const bit = (1 << Math.min(i, 31)) >>> 0;
      return (
        (((this.compared | this.failed) & bit) !== 0 && own !== serial2) ||
        ((this.voidTargets & bit) !== 0 && ((own & 7) === 1) !== ((serial2 & 7) === 1)) ||
        ((this.inferred & bit) !== 0 && ((own & 7) === 2) !== ((serial2 & 7) === 2))
      );
    });
    if (!holds) {
      holds = this.failed !== 0;
      if (holds) {
        const variances = this.variances;
        const test = (it: u8): boolean => (it & 24) !== 0;
        const some = variances.some(x => test(x));
        const test2 = (it: u8): boolean => (it & 24) !== 0;
        holds = some !== serial.some(x => test2(x));
        if (!holds) {
          const variances = this.variances;
          const test = (it: u8): boolean => (it & 7) === 0;
          const some = variances.some(x => test(x));
          const test2 = (it: u8): boolean => (it & 7) === 0;
          holds = some !== serial.some(x => test2(x));
        }
      }
    }
    return holds;
  }
}

/**
 * The `Buffered` tables keyed by a type, a signature or a mapper, except for `relations` and the small ones that
 * describe a declared type parameter or flag a type. An entry of these tables is evaluated inside an evaluation that
 * `relations` or a table keyed by a node or a symbol records, so a task that hits those entries never looks these up.
 *
 * `constraints` isn't in the list. A task shares the base constraints of its own file's types (`storeConstraint`) but
 * keeps the comparisons it made while it resolved them. An immediate write outlives a discard, so the recheck would
 * find those constraints resolved without the comparisons, and would compare in a different order than `tsc`.
 */
const RECORD_KEYED_TABLES: Lasting<Slot[]> = [
  Slot.Shapes,
  Slot.Members,
  Slot.SigParams,
  Slot.SigTypeParams,
  Slot.CallSignatures,
  Slot.ConstructSignatures,
  Slot.CandidateOrders,
  Slot.ResolvedTypeArguments,
  Slot.KeyProperties,
  Slot.Instantiations,
  Slot.Composed,
  Slot.DistributedIntersections,
  Slot.MappedPropTypes,
  Slot.ReverseMappedCache,
  Slot.IntersectedProps,
  Slot.UnionProperties,
  Slot.UnionObjects,
  Slot.IntersectionObjects,
  Slot.KeysOfProperties,
  Slot.Conditionals,
  Slot.ResolvedReturnTypes,
  Slot.AwaitedTypes,
  Slot.OptionalProperties,
  Slot.NeverIntersections,
  Slot.MappedTargets,
  Slot.InferredConstraints,
  Slot.PlainGlobalRefs,
  Slot.EquivalentBaseTypes,
];

/**
 * The tables that a committing task writes to immediately (`Task.mayWriteImmediately`), as a bit set by slot.
 * They're the tables that are keyed by a record and hold results.
 */
export function tablesWrittenImmediately(): Wide {
  let set: Wide = new Wide(0n, 0n);
  for (const slot of RECORD_KEYED_TABLES) set = set.or(new Wide(1n, 0n).shl(slot));
  for (const slot of [Slot.Relations, Slot.TypeParamConstraints, Slot.TypeParamDefaults, Slot.CircularTypeParamDefaults])
    set = set.or(new Wide(1n, 0n).shl(slot));
  return set;
}

/**
 * Where a task keeps its part of each buffered table of `Program`. A table whose entries contain handles into another
 * table comes after that table, so `shapes` is before `members`.
 */
export const enum Slot {
  TypeNodeTypes,
  FnReturnTypes,
  PatTypes,
  LiteralPropTypes,
  SymbolTypes,
  CircularBaseTypes,
  CircularAliasTargets,
  CircularMappedConstraints,
  CircularWriteTypes,
  BaseConstructorTypes,
  SymbolReferenceLinks,
  MappedTypesWithErrors,
  DeclaredTypes,
  Shapes,
  DistributedIntersections,
  SigParams,
  SigTypeParams,
  ResolvedReturnTypes,
  CallSignatures,
  ConstructSignatures,
  CandidateOrders,
  Members,
  ResolvedTypeArguments,
  Instantiations,
  KeyProperties,
  Composed,
  OuterTypeParams,
  DeclaredTypeParams,
  IdentityMappers,
  IdentityMappersWithAdopted,
  BaseTypes,
  ContextChecked,
  Relations,
  Variances,
  AwaitedTypes,
  MappedPropTypes,
  ReverseMappedCache,
  OptionalProperties,
  IntersectedProps,
  UnionProperties,
  UnionObjects,
  IntersectionObjects,
  KeysOfProperties,
  NeverIntersections,
  MappedTargets,
  InferredConstraints,
  Constraints,
  PlainGlobalRefs,
  EquivalentBaseTypes,
  TypeParamConstraints,
  EnumValues,
  TypeParamDefaults,
  CircularTypeParamDefaults,
  Conditionals,
  MappedParamConstraints,
  ExprTypes,
  FlowsTooDeep,
  Calls,
  CallReturnTypes,
  CallDiagnostics,
  DecoratorDiagnostics,
  DiagnosticsOfReResolvedCalls,
  EffectsSignatures,
  ResolvedEffectsSignatures,
  ContextFreeExprTypes,
  ContextFreeTypes,
  TypePredicatesFromBody,
  InitializerIsUndefined,
  CircularInitializers,
  CircularReturns,
  DeferredNodes,
  ResolvedParameterSymbols,
  InstantiatedSymbolTypes,
  CallsBeforeSignatures,
  AccessesOfAnyInCycles,
  UntypedSignaturesInJs,
  JsxFragmentTypes,
  MembersBoundInSeveralCalls,
  BlocksTooLargeForFlowAnalysis,
}

/** The `Buffered` tables of `program`. A table's slot is its index here. */
export function tablesOf(program: Program): Lasting<Publish[]> {
  makeOnce(program.tablesAt, 0, () => pinned(listTables(program)));
  return program.tablesAt[0]!.all();
}

function listTables(program: Program): Vec<Publish> {
  const all: Lasting<Publish[]> = [
    program.typeNodeTypes,
    program.fnReturnTypes,
    program.patTypes,
    program.literalPropTypes,
    program.symbolTypes,
    program.circularBaseTypes,
    program.circularAliasTargets,
    program.circularMappedConstraints,
    program.circularWriteTypes,
    program.baseConstructorTypes,
    program.symbolReferenceLinks,
    program.mappedTypesWithErrors,
    program.declaredTypes,
    program.shapes,
    program.distributedIntersections,
    program.sigParams,
    program.sigTypeParams,
    program.resolvedReturnTypes,
    program.callSignatures,
    program.constructSignatures,
    program.candidateOrders,
    program.members,
    program.resolvedTypeArguments,
    program.instantiations,
    program.keyProperties,
    program.composed,
    program.outerTypeParams,
    program.declaredTypeParams,
    program.identityMappers,
    program.identityMappersWithAdopted,
    program.baseTypes,
    program.contextChecked,
    program.relations,
    program.variances,
    program.awaitedTypes,
    program.mappedPropTypes,
    program.reverseMappedCache,
    program.optionalProperties,
    program.intersectedProps,
    program.unionProperties,
    program.unionObjects,
    program.intersectionObjects,
    program.keysOfProperties,
    program.neverIntersections,
    program.mappedTargets,
    program.inferredConstraints,
    program.constraints,
    program.plainGlobalRefs,
    program.equivalentBaseTypes,
    program.typeParamConstraints,
    program.enumValues,
    program.typeParamDefaults,
    program.circularTypeParamDefaults,
    program.conditionals,
    program.mappedParamConstraints,
    program.exprTypes,
    program.flowsTooDeep,
    program.calls,
    program.callReturnTypes,
    program.callDiagnostics,
    program.decoratorDiagnostics,
    program.diagnosticsOfReResolvedCalls,
    program.effectsSignatures,
    program.resolvedEffectsSignatures,
    program.contextFreeExprTypes,
    program.contextFreeTypes,
    program.typePredicatesFromBody,
    program.initializerIsUndefined,
    program.circularInitializers,
    program.circularReturns,
    program.deferredNodes,
    program.resolvedParameterSymbols,
    program.instantiatedSymbolTypes,
    program.callsBeforeSignatures,
    program.accessesOfAnyInCycles,
    program.untypedSignaturesInJs,
    program.jsxFragmentTypes,
    program.membersBoundInSeveralCalls,
    program.blocksTooLargeForFlowAnalysis,
  ];
  for (let slot = 0; slot < all.length; slot++) if (all[slot].number !== slot) unreachable();
  return vecOf<Publish>(all);
}

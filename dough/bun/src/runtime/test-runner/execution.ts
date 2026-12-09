"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { Ptr } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, i64, subarray, u64 } from "dough";
import { ThrownJsError } from "../../bun-core/global.ts";
import { Destination, printTintedTo } from "../../bun-core/output.ts";
import { TIMESPEC_EPOCH, Timespec, TimespecMockMode } from "../../bun-core/util.ts";
import { jsTestContextFixturesGetCached, jsTestContextFixturesSetCached } from "../../codegen/generated-bindgen-bun-runtime.ts";
import type { TestStatus } from "../../jsc/debugger.ts";
import { jsGlobalObjectTakeException } from "../../jsc/jsglobal-object.ts";
import { jsValueCreateEmptyObject } from "../../jsc/jsvalue.ts";
import { Strong } from "../../jsc/strong.ts";
import type { Rc } from "../../model/alloc/rcs/rc.ts";
import { flush } from "../../model/core/output.ts";
import { willRunPreloads } from "../../model/jsc/compiled-program.ts";
import { isEnabled, reportTestEnd, reportTestStart } from "../../model/jsc/debugger.ts";
import { bunVm } from "../../model/jsc/js-global-object.ts";
import { JSVALUE_UNDEFINED, type JSValue } from "../../model/jsc/js-value.ts";
import { enable } from "../../model/jsc/process-auto-killer.ts";
import { virtualMachineGet } from "../../model/jsc/virtual-machine.ts";
import { cellWithTaken, cellWithTaken2 } from "../../ptr/index.ts";
import { CommandLineReporter, TestFailure } from "../cli/test-command.ts";
import {
  AddedInPhase,
  AroundPhase,
  BunTest,
  CallingKind,
  EntryData,
  type ExecutionEntry,
  ExecutionEntryCfg,
  HandleUncaughtExceptionResult,
  type RefDataValue,
  RefDataValueKind,
  ScopeMode,
  type SequenceEntry,
  type SequenceEntryId,
  type StepResult,
  StepResultKind,
  callingIsVitest,
  equalsCalling,
} from "./bun-test.ts";
import { ExpectDeferred } from "./expect-deferred.ts";
import type { Order } from "./order.ts";
import { Deferred, TestContext, deferredCmp, suiteTask } from "./test-context.ts";
import { Around, AroundHook, aroundTimeoutError, capturedAsyncContext, inAsyncContext } from "./test-context-around.ts";
import { type Next, NextKind, TestFixtures } from "./test-context-fixtures.ts";
import { contextParameterOf } from "./test-context-parameter.ts";
import { beforeEachAttempt } from "./vi-utils.ts";

const BASIC_RESULT_TABLE: Inline<Lasting<Basic[]>, 15> = [0, 1, 3, 3, 4, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2];
const ON_SEQUENCE_COMPLETED_TABLE: Inline<Lasting<TestStatus[]>, 15> = [2, 0, 3, 5, 4, 1, 2, 2, 2, 2, 1, 1, 1, 1, 1];

export class ToFailureOfExecutionSequence extends Ptr<Pinned<TestFailure> | null> {
  constructor(private readonly it: Pinned<ExecutionSequence>) {
    super();
  }

  get(): Pinned<TestFailure> | null {
    return this.it.failure;
  }

  set(x: Pinned<TestFailure> | null): void {
    this.it.failure = x;
  }
}

export class ToOnStackOfExecution extends Ptr<EntryData | null> {
  constructor(private readonly it: Pinned<Execution>) {
    super();
  }

  get(): EntryData | null {
    return this.it.onStack;
  }

  set(x: EntryData | null): void {
    this.it.onStack = x;
  }
}

export class ToPendingMatchersOfConcurrentGroup extends Ptr<u32> {
  constructor(private readonly it: Pinned<ConcurrentGroup>) {
    super();
  }

  get(): u32 {
    return this.it.pendingMatchers;
  }

  set(x: u32): void {
    this.it.pendingMatchers = x;
  }
}

export class ToPendingMatchersOfExecutionSequence extends Ptr<u32> {
  constructor(private readonly it: Pinned<ExecutionSequence>) {
    super();
  }

  get(): u32 {
    return this.it.pendingMatchers;
  }

  set(x: u32): void {
    this.it.pendingMatchers = x;
  }
}

function timespecNowForceRealTime(): Timespec {
  "use inline";
  return Timespec.now(TimespecMockMode.ForceRealTime);
}

function timespecMsFromNowForceRealTime(interval: i64): Timespec {
  "use inline";
  return Timespec.msFromNow(TimespecMockMode.ForceRealTime, interval);
}

function timespecSinceNowForceRealTime(self: Timespec): u64 {
  "use inline";
  return self.sinceNow(TimespecMockMode.ForceRealTime);
}

export class Execution implements Value {
  constructor(
    public order: LoadedOrder | null,
    public groupIndex: usize,
    /**
     * The entry whose callback is on the stack, which `getCurrentStateData()` can't name in a concurrent group.
     * Cleared before the call's microtasks drain, because those can resume other tests in the group.
     */
    public onStack: EntryData | null,
  ) {}

  moved(): Execution {
    return new Execution(this.order, this.groupIndex, this.onStack);
  }

  static init(): Pinned<Execution> {
    return new Execution(null, 0, null);
  }

  loadFromOrder(this: Pinned<Execution>, order: Pinned<Order>): void {
    let loaded: true | ThrownLoadedOrder;
    if (this.order === null) {
      this.order = new LoadedOrder(order.groups.all(), order.sequences.all());
      loaded = true;
    } else {
      loaded = new ThrownLoadedOrder(new LoadedOrder(order.groups.all(), order.sequences.all()));
    }
  }

  groups(this: Pinned<Execution>): Lasting<Pinned<ConcurrentGroup>[]> {
    "use inline";
    const order = this.order;
    return order !== null ? order.groups : [];
  }

  sequences(this: Pinned<Execution>): Lasting<Pinned<ExecutionSequence>[]> {
    "use inline";
    const order = this.order;
    return order !== null ? order.sequences : [];
  }

  /** The kill-only half of [`BunTest.handleTimeout`]: reaps a timed-out test's spawned processes without touching the runner's queue, so it may run from inside `spawnSync`'s isolated loop. */
  static killDanglingProcessesOnTimeout(buntest: BunTest): void {
    // if the concurrent group has one sequence and the sequence has an active entry that has timed out,
    //   kill any dangling processes
    // when using test.concurrent(), we can't do this because it could kill multiple tests at once.
    const currentGroup = buntest.execution.activeGroup();
    if (currentGroup !== null) {
      const sequences = currentGroup.sequences(buntest.execution);
      if (sequences.length === 1) {
        const sequence = sequences[0];
        const entry = sequence.activeEntry;
        if (entry !== null) {
          const now = timespecNowForceRealTime();
          const sequenceentry = buntest.sequenceEntry(entry);
          if (sequenceentry.timespec.order(now) === -1) {
            const killCount = bunVm().autoKiller.kill();
            if (killCount > 0) {
              const p = killCount !== 1 ? "es" : "";
              printTintedTo(Destination.Stderr, c => `${c.d}killed ${killCount} dangling process${p}${c.r}\n`);
              flush();
            }
          }
        }
      }
    }
  }

  static step(buntest: Pinned<Rc<BunTest, BunTest>>, data: RefDataValue): StepResult {
    const this_ = buntest.it.value.execution;
    let now = timespecNowForceRealTime();
    if (data.kind === RefDataValueKind.Start) {
      const ref = new Ref<Timespec>(now);
      try {
        return stepGroup(buntest, ref);
      } finally {
        now = ref.value;
      }
    }
    // determine the active sequence,group
    // advance the sequence
    // step the sequence
    // if the group is complete, step the group
    const currentAndValidExecutionSequence = this_.getCurrentAndValidExecutionSequence(data);
    if (currentAndValidExecutionSequence === null) return { kind: StepResultKind.Waiting, timeout: TIMESPEC_EPOCH };
    const [sequence, group] = currentAndValidExecutionSequence;
    // get_current_and_valid_execution_sequence returned Some ⇒ data is Execution with entry_data
    if (!(data.kind === RefDataValueKind.Execution && data.entryData !== null)) unreachable();
    const sequenceIndex = data.entryData.sequenceIndex;
    if (sequence.waitsForMatchers()) return { kind: StepResultKind.Waiting, timeout: TIMESPEC_EPOCH };
    Execution.advanceSequence(buntest.it.value, sequence, group);
    const ref = new Ref<Timespec>(now);
    let given: AdvanceSequenceStatus;
    try {
      given = stepSequence(buntest, group, sequenceIndex, ref);
    } finally {
      now = ref.value;
    }
    const sequenceResult = given;
    if (sequenceResult.kind !== AdvanceSequenceStatusKind.Done) return { kind: StepResultKind.Waiting, timeout: sequenceResult.timeout };
    // this sequence is complete; execute the next sequence
    for (;;) {
      const all = group.sequences(this_);
      const at = group.nextSequenceIndex;
      if (at >= all.length) break;
      if (!all[at].executing) {
        const ref = new Ref<Timespec>(now);
        let given: AdvanceSequenceStatus;
        try {
          given = stepSequence(buntest, group, group.nextSequenceIndex, ref);
        } finally {
          now = ref.value;
        }
        if (given.kind === AdvanceSequenceStatusKind.Execute) return { kind: StepResultKind.Waiting, timeout: given.timeout };
      }
      group.nextSequenceIndex += 1;
    }
    // all sequences have started
    if (group.remainingIncompleteEntries === 0) {
      const ref = new Ref<Timespec>(now);
      try {
        return stepGroup(buntest, ref);
      } finally {
        now = ref.value;
      }
    }
    return { kind: StepResultKind.Waiting, timeout: TIMESPEC_EPOCH };
  }

  activeGroup(this: Pinned<Execution>): Pinned<ConcurrentGroup> | null {
    "use inline";
    const all = this.groups();
    const at = this.groupIndex;
    return at < all.length ? all[at] : null;
  }

  getCurrentAndValidExecutionSequence(
    this: Pinned<Execution>,
    data: RefDataValue,
  ): [Pinned<ExecutionSequence>, Pinned<ConcurrentGroup>] | null {
    if (data.kind !== RefDataValueKind.Execution) return null;
    const { groupIndex, entryData } = data;
    if (entryData === null) return null;
    if (groupIndex !== this.groupIndex) return null;
    const group = this.activeGroup();
    if (group === null) return null;
    const all = group.sequences(this);
    const at = entryData.sequenceIndex;
    if (at >= all.length) return null;
    const sequence = all[at];
    if (sequence.attempt !== entryData.attempt) return null;
    if (sequence.activeEntry !== entryData.entry) return null;
    return [sequence, group];
  }

  static advanceSequence(buntest: BunTest, sequence: Pinned<ExecutionSequence>, group: Pinned<ConcurrentGroup>): void {
    const old = sequence.pendingMatchers;
    sequence.pendingMatchers = 0;
    if (old > 0) buntest.unclaimed.someEnded = true;
    sequence.callbackDone = false;
    const activeEntry = sequence.activeEntry;
    if (activeEntry !== null) {
      const sequenceEntry = buntest.sequenceEntry(activeEntry);
      const entry = buntest.entry(sequenceEntry.entry);
      if (entry.addedInPhase === AddedInPhase.Preload) virtualMachineGet();
      sequence.executing = false;
      const old = sequence.maybeSkip;
      sequence.maybeSkip = false;
      let sequenceEntryId: SequenceEntryId | null;
      if (old) {
        const failureSkipPast = sequenceEntry.failureSkipPast;
        if (failureSkipPast !== null) {
          const sequenceentry = buntest.sequenceEntry(failureSkipPast);
          sequenceEntryId = sequenceentry.next;
        } else {
          sequenceEntryId = null;
        }
      } else {
        sequenceEntryId = sequenceEntry.next;
      }
      sequence.activeEntry = sequenceEntryId;
      if (callingIsVitest(entry.calling)) {
        if (sequence.testEntry === activeEntry) sequence.checkExpectAssertions();
        const leftAroundAll = entry.around !== null && entry.around[0] === Around.All && entry.around[1] === AroundPhase.TearDown;
        const scope = entry.base.parent;
        if (leftAroundAll && scope !== null) {
          const describescope = buntest.scope(scope);
          describescope.asyncContext = null;
        }
        if (entry.addedInPhase === AddedInPhase.Execution || leftAroundAll) entry.callback = null as Pinned<Strong> | null;
      }
    }
    if (sequence.activeEntry === null) sequence.activeEntry = sequence.takeDeferred(buntest);
    if (sequence.activeEntry === null) {
      // just completed the sequence
      sequence.flipFails(buntest);
      const testFailed = resultIsFail(sequence.result);
      const testPassed = resultIsPass(sequence.result, PendingIs.PendingIsPass);
      // Handle retry logic: if test failed and we have retries remaining, retry it
      if (testFailed && sequence.remainingRetryCount > 0) {
        sequence.remainingRetryCount = (sequence.remainingRetryCount - 1) >>> 0;
        Execution.saveAttemptFailure(buntest, sequence);
        Execution.resetSequence(buntest, sequence);
        return;
      }
      // Handle repeat logic: if test passed and we have repeats remaining, repeat it
      if (testPassed && sequence.remainingRepeatCount > 0 && sequence.result !== Result.Skip) {
        sequence.remainingRepeatCount = (sequence.remainingRepeatCount - 1) >>> 0;
        const test = sequence.test(buntest);
        sequence.remainingRetryCount = test !== null ? test.retryCount : 0;
        sequence.earlierFailures.become(new Vec<Pinned<TestFailure>>());
        Execution.resetSequence(buntest, sequence);
        return;
      }
      // Only report the final result after all retries/repeats are done
      Execution.onSequenceCompleted(buntest, sequence);
      sequence.context = null;
      // No more retries or repeats; mark sequence as complete
      // remaining_incomplete_entries should never go below 0
      if (group.remainingIncompleteEntries === 0) return;
      group.remainingIncompleteEntries -= 1;
    }
  }

  static onGroupStarted(): void {
    enable(bunVm().autoKiller);
  }

  static onGroupCompleted(): void {
    "use inline";
    const vm = bunVm();
    // Under --isolate the swap between files kills and clears the tracked set.
    if (!vm.testIsolationEnabled) vm.autoKiller.disable();
  }

  static onSequenceStarted(buntest: BunTest, sequence: Pinned<ExecutionSequence>): void {
    const test = sequence.test(buntest);
    if (test !== null) {
      const callback = test.callback;
      test.callback = null as Pinned<Strong> | null;
      const result = callback !== null;
      test.callback = callback;
      if (!result) return;
    }
    sequence.startedAt = timespecNowForceRealTime();
    if (test !== null) {
      // `BStr`'s `Debug` impl quotes and escapes for display.
      beforeEachAttempt(callingIsVitest(test.calling));
      if (test.base.testIdForDebugger !== 0) {
        const virtualmachine = virtualMachineGet();
        const debugger_ = virtualmachine.debugger_;
        if (debugger_ !== null && isEnabled(debugger_.testReporterAgent))
          reportTestStart(debugger_.testReporterAgent, test.base.testIdForDebugger);
      }
    }
  }

  static onEntryStarted(sequenceEntry: Pinned<SequenceEntry>, entry: Pinned<ExecutionEntry>): void {
    const callback = entry.callback;
    entry.callback = null as Pinned<Strong> | null;
    const result = callback !== null;
    entry.callback = callback;
    if (!result) return;
    if (entry.timeout !== 0) {
      sequenceEntry.timespec = timespecMsFromNowForceRealTime(i64(entry.timeout));
      return;
    }
    sequenceEntry.timespec = TIMESPEC_EPOCH;
  }

  static onSequenceCompleted(buntest: BunTest, sequence: Pinned<ExecutionSequence>): void {
    const elapsedNs = sequence.startedAt.eql(TIMESPEC_EPOCH) ? 0n : timespecSinceNowForceRealTime(sequence.startedAt);
    sequence.checkExpectAssertions();
    const entryMode = sequence.entryMode(buntest);
    sequence.setResultIfPending(
      entryMode === ScopeMode.Failing
        ? Result.FailBecauseFailingTestPassed
        : entryMode === ScopeMode.Todo
          ? Result.FailBecauseTodoPassed
          : Result.Pass,
    );
    const firstEntry = sequence.firstEntry;
    if (firstEntry !== null && (sequence.testEntry !== null || sequence.result !== Result.Pass))
      CommandLineReporter.handleTestCompleted(buntest, sequence, buntest.entryOf(sequence.testEntry ?? firstEntry), elapsedNs);
    const entry = sequence.test(buntest);
    if (entry !== null && entry.base.testIdForDebugger !== 0) {
      const virtualmachine = virtualMachineGet();
      const debugger_ = virtualmachine.debugger_;
      if (debugger_ !== null && isEnabled(debugger_.testReporterAgent)) {
        const result = sequence.result;
        reportTestEnd(debugger_.testReporterAgent, entry.base.testIdForDebugger, ON_SEQUENCE_COMPLETED_TABLE[result], Number(elapsedNs));
      }
    }
  }

  /** Saves a failed attempt's failure before a retry, so it's reported with the test's final result. */
  static saveAttemptFailure(buntest: BunTest, sequence: Pinned<ExecutionSequence>): void {
    if (!buntest.reporter.jest.reportsToJunit) return;
    const old = sequence.failure;
    sequence.failure = null;
    const testFailure = old !== null ? old : TestFailure.fromResult(sequence.result, sequence.expectCallCount);
    const failure = testFailure ?? TestFailure.default();
    cellWithTaken(sequence.earlierFailures, failures => {
      failures.push(failure);
    });
  }

  static resetSequence(buntest: BunTest, sequence: Pinned<ExecutionSequence>): void {
    // reset the entries
    let currentEntry: SequenceEntryId | null = sequence.firstEntry;
    // remove entries that were added in the execution phase
    for (;;) {
      const sequenceEntryId = currentEntry;
      const current: Pinned<SequenceEntry> | null = sequenceEntryId !== null ? buntest.sequenceEntry(sequenceEntryId) : null;
      if (current === null) break;
      for (;;) {
        const sequenceEntryId = current.next;
        const next: Pinned<SequenceEntry> | null = sequenceEntryId !== null ? buntest.sequenceEntry(sequenceEntryId) : null;
        if (next === null) break;
        if (buntest.entry(next.entry).addedInPhase !== AddedInPhase.Execution) break;
        current.next = next.next;
      }
      current.timespec = TIMESPEC_EPOCH;
      currentEntry = current.next;
    }
    // Preserve retry/repeat counts across reset
    const { firstEntry, countedSnapshots } = sequence;
    sequence.activeEntry = firstEntry;
    sequence.attempt = (sequence.attempt + 1) >>> 0;
    sequence.result = Result.Pending;
    sequence.startedAt = TIMESPEC_EPOCH;
    sequence.expectCallCount = 0;
    sequence.expectAssertions = { kind: ExpectAssertionsKind.NotSet } as ExpectAssertions;
    sequence.maybeSkip = false;
    sequence.pendingMatchers = 0;
    sequence.callbackDone = false;
    sequence.failure = null;
    // Snapshot counters are keyed by full test name and incremented on every
    // toMatchSnapshot() call. Without this, retries / repeats would
    // increment the counter to N on attempt N and look for a key that does
    // not exist (https://github.com/oven-sh/bun/issues/23705).
    buntest.reporter.jest.withSnapshotsASnapshotsVoid(snapshots => {
      snapshots.undoCounts(countedSnapshots.taken().all());
    });
  }

  static handleUncaughtException(buntest: BunTest, userData: RefDataValue): HandleUncaughtExceptionResult {
    const currentAndValidExecutionSequence = buntest.execution.getCurrentAndValidExecutionSequence(userData);
    if (currentAndValidExecutionSequence === null) return HandleUncaughtExceptionResult.ShowUnhandledErrorBetweenTests;
    const sequence = currentAndValidExecutionSequence[0];
    sequence.maybeSkip = true;
    if (sequence.result === Result.Skip) {
      const context = sequence.context;
      sequence.context = null as Pinned<Strong> | null;
      const result = context !== null;
      sequence.context = context;
      if (result) return HandleUncaughtExceptionResult.HideError;
    }
    if (sequence.entryMode(buntest) === ScopeMode.Fails) {
      sequence.setResultIfPending(Result.Fail);
      // Vitest reports a test that called `skip()` as skipped, whatever it throws.
      return HandleUncaughtExceptionResult.HideError;
    }
    if (sequence.activeEntry !== sequence.testEntry) {
      // executing hook
      sequence.setResultIfPending(Result.Fail);
      return HandleUncaughtExceptionResult.ShowHandledError;
    }
    const entryMode = sequence.entryMode(buntest);
    if (entryMode === ScopeMode.Failing) {
      // executing test() callback
      sequence.setResultIfPending(Result.Pass);
      // failing tests prevent the error from being displayed
      return HandleUncaughtExceptionResult.HideError;
    }
    if (entryMode === ScopeMode.Todo) {
      // executing test() callback
      sequence.setResultIfPending(Result.Todo);
      // todo tests with --todo will still display the error
      return HandleUncaughtExceptionResult.ShowHandledError;
    }
    sequence.setResultIfPending(Result.Fail);
    return HandleUncaughtExceptionResult.ShowHandledError;
  }

  static recordError(buntest: BunTest, userData: RefDataValue, thrown: JSValue): void {
    const currentAndValidExecutionSequence = buntest.execution.getCurrentAndValidExecutionSequence(userData);
    if (currentAndValidExecutionSequence === null) return;
    const sequence = currentAndValidExecutionSequence[0];
    const context = sequence.context;
    sequence.context = null as Pinned<Strong> | null;
    const result = context !== null ? context.get() : null;
    sequence.context = context;
    if (result === null) return;
    if (sequence.result === Result.Skip) return;
    TestContext.recordError(result, thrown);
    TestContext.syncResult(result, buntest, sequence);
  }
}

class LoadedOrder implements Value {
  constructor(
    readonly groups: Lasting<Pinned<ConcurrentGroup>[]>,
    readonly sequences: Lasting<Pinned<ExecutionSequence>[]>,
  ) {}
}

export class ConcurrentGroup implements Value {
  constructor(
    public sequenceStart: usize,
    public sequenceEnd: usize,
    /** Index of the next sequence that has not been started yet */
    public nextSequenceIndex: usize,
    public executing: boolean,
    public remainingIncompleteEntries: usize,
    /** used by beforeAll to skip directly to afterAll if it fails */
    public failureSkipTo: usize,
    /** Like `ExecutionSequence.pendingMatchers`, for matchers whose calling sequence isn't known. */
    public pendingMatchers: u32,
  ) {}

  static init(sequenceStart: usize, sequenceEnd: usize, nextIndex: usize): Pinned<ConcurrentGroup> {
    "use inline";
    return new ConcurrentGroup(
      sequenceStart,
      sequenceEnd,
      /* nextSequenceIndex */ 0,
      /* executing */ false,
      /* remainingIncompleteEntries */ sequenceEnd - sequenceStart,
      /* failureSkipTo */ nextIndex,
      /* pendingMatchers */ 0,
    );
  }

  tryExtend(this: Pinned<ConcurrentGroup>, nextSequenceStart: usize, nextSequenceEnd: usize): boolean {
    "use inline";
    if (this.sequenceEnd !== nextSequenceStart) return false;
    this.sequenceEnd = nextSequenceEnd;
    this.remainingIncompleteEntries = this.sequenceEnd - this.sequenceStart;
    return true;
  }

  sequences(this: Pinned<ConcurrentGroup>, execution: Pinned<Execution>): Lasting<Pinned<ExecutionSequence>[]> {
    return subarray(execution.sequences(), this.sequenceStart, this.sequenceEnd);
  }
}

export const enum ExpectAssertionsKind {
  NotSet,
  AtLeastOne,
  Exact,
}
export type ExpectAssertions =
  | { readonly kind: ExpectAssertionsKind.NotSet }
  | { readonly kind: ExpectAssertionsKind.AtLeastOne }
  | { readonly kind: ExpectAssertionsKind.Exact; readonly value: u32 };

export class ExecutionSequence implements Value {
  constructor(
    readonly firstEntry: SequenceEntryId | null,
    /** The entry that is not started or currently running */
    public activeEntry: SequenceEntryId | null,
    readonly testEntry: SequenceEntryId | null,
    public remainingRepeatCount: u32,
    public remainingRetryCount: u32,
    public attempt: u32,
    public result: Result,
    public executing: boolean,
    public startedAt: Timespec,
    /** Number of expect() calls observed in this sequence. */
    public expectCallCount: u32,
    /** Expectation set by expect.hasAssertions() or expect.assertions(n). */
    public expectAssertions: ExpectAssertions,
    public maybeSkip: boolean,
    public context: Pinned<Strong> | null,
    readonly deferred: Inline<Pinned<Vec<[Deferred, SequenceEntryId]>>>,
    /** Matchers the active entry called that still wait on a promise. The entry can't end until they've run. */
    public pendingMatchers: u32,
    /** The active entry's callback is done, and only `pendingMatchers` keeps the entry open. */
    public callbackDone: boolean,
    /** Names `Snapshots.addCount` counted during this attempt, for `resetSequence` to undo. */
    readonly countedSnapshots: Inline<Pinned<Vec<Bytes>>>,
    /** Errors thrown during this attempt, for the JUnit report. */
    public failure: Pinned<TestFailure> | null,
    /** Failures from earlier attempts, for the JUnit report. */
    readonly earlierFailures: Inline<Pinned<Vec<Pinned<TestFailure>>>>,
  ) {}

  static init(
    firstEntry: SequenceEntryId | null,
    testEntry: SequenceEntryId | null,
    retryCount: u32,
    repeatCount: u32,
  ): Pinned<ExecutionSequence> {
    // defaults:
    return new ExecutionSequence(
      firstEntry,
      /* activeEntry */ firstEntry,
      testEntry,
      repeatCount,
      retryCount,
      /* attempt */ 0,
      Result.Pending,
      /* executing */ false,
      /* startedAt */ TIMESPEC_EPOCH,
      /* expectCallCount */ 0,
      { kind: ExpectAssertionsKind.NotSet },
      /* maybeSkip */ false,
      /* context */ null,
      new Vec<[Deferred, u32]>(),
      /* pendingMatchers */ 0,
      /* callbackDone */ false,
      /* countedSnapshots */ new Vec<Bytes>(),
      /* failure */ null,
      /* earlierFailures */ new Vec<Pinned<TestFailure>>(),
    );
  }

  test(this: Pinned<ExecutionSequence>, buntest: BunTest): Pinned<ExecutionEntry> | null {
    "use inline";
    const testEntry = this.testEntry;
    if (testEntry === null) return null;
    return buntest.entryOf(testEntry);
  }

  setResultIfPending(this: Pinned<ExecutionSequence>, result: Result): void {
    "use inline";
    if (this.result === Result.Pending) this.result = result;
  }

  /** Call once the active entry's callback is done. An entry that already errored doesn't wait. */
  waitsForMatchers(this: Pinned<ExecutionSequence>): boolean {
    "use inline";
    this.callbackDone = this.pendingMatchers > 0 && !this.maybeSkip;
    return this.callbackDone;
  }

  entryMode(this: Pinned<ExecutionSequence>, buntest: BunTest): ScopeMode {
    const test = this.test(buntest);
    return test !== null ? test.base.mode : ScopeMode.Normal;
  }

  withContext(this: Pinned<ExecutionSequence>, buntest: Pinned<Rc<BunTest, BunTest>>, groupIndex: usize, sequenceIndex: usize): JSValue {
    const old = this.context;
    this.context = null as Pinned<Strong> | null;
    const result = old !== null ? old.get() : null;
    this.context = old;
    if (result !== null) return result;
    const context = TestContext.create(buntest, groupIndex, sequenceIndex);
    this.context = Strong.create(context);
    const test = this.test(buntest.it.value);
    const fixtures = test !== null ? test.fixtures : null;
    if (fixtures !== null) jsTestContextFixturesSetCached(context, fixtures.get());
    return context;
  }

  hasVitestEntry(this: Pinned<ExecutionSequence>, buntest: BunTest): boolean {
    let next: SequenceEntryId | null = this.firstEntry;
    const next2 = (): [SequenceEntryId, Pinned<SequenceEntry>] | null => {
      const id = next;
      if (id === null) return null;
      const sequenceEntry = buntest.sequenceEntry(id);
      next = sequenceEntry.next;
      return [id, sequenceEntry];
    };
    let found: boolean = false;
    for (let item = next2(); item !== null; item = next2()) {
      if (callingIsVitest(buntest.entry(item[1].entry).calling)) {
        found = true;
        break;
      }
    }
    return found;
  }

  testIsAtOrAfter(this: Pinned<ExecutionSequence>, buntest: BunTest, first: SequenceEntryId | null): boolean {
    let next: SequenceEntryId | null = first;
    const next2 = (): [SequenceEntryId, Pinned<SequenceEntry>] | null => {
      const id = next;
      if (id === null) return null;
      const sequenceEntry = buntest.sequenceEntry(id);
      next = sequenceEntry.next;
      return [id, sequenceEntry];
    };
    let found: boolean = false;
    for (let item = next2(); item !== null; item = next2()) {
      if (this.testEntry === item[0]) {
        found = true;
        break;
      }
    }
    return found;
  }

  testFollows(this: Pinned<ExecutionSequence>, buntest: BunTest, entry: SequenceEntryId): boolean {
    "use inline";
    const sequenceentry = buntest.sequenceEntry(entry);
    return this.testIsAtOrAfter(buntest, sequenceentry.next);
  }

  /** Whether an `aroundEach` hook has yet to start. The active entry may be setting up a fixture for it. */
  isBeforeRunTest(this: Pinned<ExecutionSequence>, buntest: BunTest): boolean {
    let next: SequenceEntryId | null = this.activeEntry;
    const next2 = (): [SequenceEntryId, Pinned<SequenceEntry>] | null => {
      const id = next;
      if (id === null) return null;
      const sequenceEntry = buntest.sequenceEntry(id);
      next = sequenceEntry.next;
      return [id, sequenceEntry];
    };
    let found: boolean = false;
    for (let item = next2(); item !== null; item = next2()) {
      const around = buntest.entry(item[1].entry).around;
      if (around !== null && around[0] === Around.Each && around[1] === AroundPhase.SetUp) {
        found = true;
        break;
      }
    }
    return found;
  }

  /** For `test.failing`, `Result.Pass` means the callback threw, which is a failed attempt here. */
  attemptFailed(this: Pinned<ExecutionSequence>, buntest: BunTest): boolean {
    "use inline";
    if (this.entryMode(buntest) === ScopeMode.Failing) return this.result === Result.Pass;
    return resultIsFail(this.result);
  }

  /** Vitest's `task.result.state` */
  state(this: Pinned<ExecutionSequence>, buntest: BunTest): string {
    if (this.result === Result.Skip) return "skip";
    if (this.attemptFailed(buntest)) return "fail";
    if (this.testIsAtOrAfter(buntest, this.activeEntry)) return "run";
    return "pass";
  }

  defer(this: Pinned<ExecutionSequence>, buntest: BunTest, when: Deferred, callback: JSValue, timeout: u32): void {
    const cfg: Pinned<ExecutionEntryCfg> = new ExecutionEntryCfg(
      timeout,
      { kind: CallingKind.Vitest, context: when === Deferred.OnTestFinished || when === Deferred.OnTestFailed },
      when === Deferred.Around ? [Around.Each, AroundPhase.TearDown] : null,
      /* fixtures */ null,
      /* retryCount */ 0,
      /* repeatCount */ 0,
    );
    const entry = buntest.createSequenceEntry(callback, cfg, AddedInPhase.Execution);
    cellWithTaken(this.deferred, deferred => {
      deferred.push([when, entry]);
    });
  }

  takeDeferred(this: Pinned<ExecutionSequence>, buntest: BunTest): SequenceEntryId | null {
    return cellWithTaken2<SequenceEntryId | null, [Deferred, SequenceEntryId]>(this.deferred, deferred => {
      for (;;) {
        const end = deferred.length;
        let best: usize | null = null;
        let top: Deferred | null = null;
        for (let item = end - 1; item >= 0; item--) {
          const key = deferred.room[item][0];
          if (top === null || deferredCmp(key, top) < 0) {
            best = item;
            top = key;
          }
        }
        if (best === null) return null;
        const [when, entry]: [Deferred, SequenceEntryId] = deferred.remove(best);
        if (when !== Deferred.OnTestFailed || this.attemptFailed(buntest)) return entry;
        const executionentry = buntest.entryOf(entry);
        executionentry.callback = null;
      }
    });
  }

  /** Vitest's `test.fails` passes if anything in the attempt failed, hooks, fixtures and timeouts included. */
  flipFails(this: Pinned<ExecutionSequence>, buntest: BunTest): void {
    "use inline";
    if (this.entryMode(buntest) !== ScopeMode.Fails || this.result === Result.Skip) return;
    this.checkExpectAssertions();
    this.expectAssertions = { kind: ExpectAssertionsKind.NotSet } as ExpectAssertions;
    this.result = resultIsFail(this.result) ? Result.Pass : Result.FailBecauseFailsTestPassed;
  }

  checkExpectAssertions(this: Pinned<ExecutionSequence>): void {
    const expectAssertions = this.expectAssertions;
    let failure: Result;
    matched: {
      switch (expectAssertions.kind) {
        case ExpectAssertionsKind.NotSet:
          return;
        case ExpectAssertionsKind.AtLeastOne:
          if (this.expectCallCount === 0) {
            failure = Result.FailBecauseExpectedHasAssertions;
            break matched;
          }
          break;
        case ExpectAssertionsKind.Exact: {
          const expected = expectAssertions.value;
          if (this.expectCallCount !== expected) {
            failure = Result.FailBecauseExpectedAssertionCount;
            break matched;
          }
          break;
        }
      }
      this.expectAssertions = { kind: ExpectAssertionsKind.NotSet } as ExpectAssertions;
      return;
    }
    if (resultIsPass(this.result, PendingIs.PendingIsPass) && this.result !== Result.Skip) this.result = failure as Result;
  }

  evaluateTimeout(this: Pinned<ExecutionSequence>, buntest: BunTest, id: SequenceEntryId, now: Timespec): boolean {
    const sequenceEntry = buntest.sequenceEntry(id);
    const timespec = sequenceEntry.timespec;
    if (!timespec.eql(TIMESPEC_EPOCH) && timespec.order(now) === -1) {
      // timed out
      const entry = buntest.entry(sequenceEntry.entry);
      const hasDoneParameter = equalsCalling(entry.calling, { kind: CallingKind.Jest, done: true });
      // `reportAroundTimeout` fails the sequence with an error.
      this.result =
        entry.around !== null
          ? this.result
          : this.testEntry === id
            ? hasDoneParameter
              ? Result.FailBecauseTimeoutWithDoneCallback
              : Result.FailBecauseTimeout
            : hasDoneParameter
              ? Result.FailBecauseHookTimeoutWithDoneCallback
              : Result.FailBecauseHookTimeout;
      this.maybeSkip = true;
      return true;
    }
    return false;
  }
}

const Pending_DISCRIMINANT: u8 = 0;
const Pass_DISCRIMINANT: u8 = Pending_DISCRIMINANT + 1;
const Skip_DISCRIMINANT: u8 = Pass_DISCRIMINANT + 1;
const SkippedBecauseLabel_DISCRIMINANT: u8 = Skip_DISCRIMINANT + 1;
const Todo_DISCRIMINANT: u8 = SkippedBecauseLabel_DISCRIMINANT + 1;
const Fail_DISCRIMINANT: u8 = Todo_DISCRIMINANT + 1;
const FailBecauseTimeout_DISCRIMINANT: u8 = Fail_DISCRIMINANT + 1;
const FailBecauseTimeoutWithDoneCallback_DISCRIMINANT: u8 = FailBecauseTimeout_DISCRIMINANT + 1;
const FailBecauseHookTimeout_DISCRIMINANT: u8 = FailBecauseTimeoutWithDoneCallback_DISCRIMINANT + 1;
const FailBecauseHookTimeoutWithDoneCallback_DISCRIMINANT: u8 = FailBecauseHookTimeout_DISCRIMINANT + 1;
const FailBecauseFailingTestPassed_DISCRIMINANT: u8 = FailBecauseHookTimeoutWithDoneCallback_DISCRIMINANT + 1;
const FailBecauseFailsTestPassed_DISCRIMINANT: u8 = FailBecauseFailingTestPassed_DISCRIMINANT + 1;
const FailBecauseTodoPassed_DISCRIMINANT: u8 = FailBecauseFailsTestPassed_DISCRIMINANT + 1;
const FailBecauseExpectedHasAssertions_DISCRIMINANT: u8 = FailBecauseTodoPassed_DISCRIMINANT + 1;
const FailBecauseExpectedAssertionCount_DISCRIMINANT: u8 = FailBecauseExpectedHasAssertions_DISCRIMINANT + 1;

/** Try to create [Self] from the raw representation */
export function resultFromRepr(discriminant: u8): Result | null {
  switch (discriminant) {
    case Pending_DISCRIMINANT:
      return Result.Pending;
    case Pass_DISCRIMINANT:
      return Result.Pass;
    case Skip_DISCRIMINANT:
      return Result.Skip;
    case SkippedBecauseLabel_DISCRIMINANT:
      return Result.SkippedBecauseLabel;
    case Todo_DISCRIMINANT:
      return Result.Todo;
    case Fail_DISCRIMINANT:
      return Result.Fail;
    case FailBecauseTimeout_DISCRIMINANT:
      return Result.FailBecauseTimeout;
    case FailBecauseTimeoutWithDoneCallback_DISCRIMINANT:
      return Result.FailBecauseTimeoutWithDoneCallback;
    case FailBecauseHookTimeout_DISCRIMINANT:
      return Result.FailBecauseHookTimeout;
    case FailBecauseHookTimeoutWithDoneCallback_DISCRIMINANT:
      return Result.FailBecauseHookTimeoutWithDoneCallback;
    case FailBecauseFailingTestPassed_DISCRIMINANT:
      return Result.FailBecauseFailingTestPassed;
    case FailBecauseFailsTestPassed_DISCRIMINANT:
      return Result.FailBecauseFailsTestPassed;
    case FailBecauseTodoPassed_DISCRIMINANT:
      return Result.FailBecauseTodoPassed;
    case FailBecauseExpectedHasAssertions_DISCRIMINANT:
      return Result.FailBecauseExpectedHasAssertions;
    case FailBecauseExpectedAssertionCount_DISCRIMINANT:
      return Result.FailBecauseExpectedAssertionCount;
  }
  return null;
}

export const enum Result {
  Pending,
  Pass,
  Skip,
  SkippedBecauseLabel,
  Todo,
  Fail,
  FailBecauseTimeout,
  FailBecauseTimeoutWithDoneCallback,
  FailBecauseHookTimeout,
  FailBecauseHookTimeoutWithDoneCallback,
  FailBecauseFailingTestPassed,
  FailBecauseFailsTestPassed,
  FailBecauseTodoPassed,
  FailBecauseExpectedHasAssertions,
  FailBecauseExpectedAssertionCount,
}

export const enum Basic {
  Pending,
  Pass,
  Fail,
  Skip,
  Todo,
}

export const enum PendingIs {
  PendingIsPass,
  PendingIsFail,
}

export function resultBasicResult(self: Result): Basic {
  return BASIC_RESULT_TABLE[self];
}

export function resultIsPass(self: Result, pendingIs: PendingIs): boolean {
  "use inline";
  switch (resultBasicResult(self)) {
    case Basic.Pass:
    case Basic.Skip:
    case Basic.Todo:
      return true;
    case Basic.Fail:
      return false;
    default:
      return pendingIs === PendingIs.PendingIsPass;
  }
}

export function resultIsFail(self: Result): boolean {
  return !resultIsPass(self, PendingIs.PendingIsPass);
}

export function resultIsTimeout(self: Result): boolean {
  "use inline";
  if (
    self === Result.FailBecauseTimeout ||
    self === Result.FailBecauseTimeoutWithDoneCallback ||
    self === Result.FailBecauseHookTimeout ||
    self === Result.FailBecauseHookTimeoutWithDoneCallback
  )
    return true;
  return false;
}

function stepGroup(buntest: Pinned<Rc<BunTest, BunTest>>, now: Ref<Timespec>): StepResult {
  const this_ = buntest.it.value.execution;
  for (;;) {
    const group = this_.activeGroup();
    if (group === null) return ExpectDeferred.stepFileEnd(buntest.it.value, now.value);
    const old = group.executing;
    group.executing = true;
    if (!old) Execution.onGroupStarted();
    // loop over items in the group and advance their execution
    const status = stepGroupOne(buntest, group, now);
    if (status.kind === AdvanceStatusKind.Execute) return { kind: StepResultKind.Waiting, timeout: status.timeout };
    if (group.pendingMatchers > 0) {
      // Any test in the group may have called them, so wait until the latest test deadline.
      const all = group.sequences(this_);
      let timeout = TIMESPEC_EPOCH;
      for (const item of all) {
        const testEntry = item.testEntry;
        if (testEntry === null) continue;
        const sequenceentry = buntest.it.value.sequenceEntry(testEntry);
        const timespec = sequenceentry.timespec;
        timeout = timespec.order(timeout) > 0 ? timespec : timeout;
      }
      if (timeout.eql(TIMESPEC_EPOCH) || timeout.order(now.value) > 0) return { kind: StepResultKind.Waiting, timeout };
      group.pendingMatchers = 0;
      ExpectDeferred.groupTimedOut(buntest.it.value, this_.groupIndex);
    }
    group.executing = false;
    Execution.onGroupCompleted();
    // if there is one sequence and it failed, skip to the next group
    if (group.sequences(this_).every(x => resultIsFail(x.result))) this_.groupIndex = group.failureSkipTo;
    else this_.groupIndex += 1;
  }
}

const enum AdvanceStatusKind {
  Done,
  Execute,
}
type AdvanceStatus = { readonly kind: AdvanceStatusKind.Done } | { readonly kind: AdvanceStatusKind.Execute; readonly timeout: Timespec };

function stepGroupOne(buntest: Pinned<Rc<BunTest, BunTest>>, group: Pinned<ConcurrentGroup>, now: Ref<Timespec>): AdvanceStatus {
  let finalStatus: AdvanceStatus = { kind: AdvanceStatusKind.Done };
  const runner = buntest.it.value.reporter.jest;
  const concurrentLimit = pinned(runner.viConfig.copy()).maxConcurrency ?? runner.maxConcurrency;
  let activeCount: usize = 0;
  const end = group.sequenceEnd - group.sequenceStart;
  for (let sequenceIndex = 0; sequenceIndex < end; sequenceIndex++) {
    const sequenceStatus = stepSequence(buntest, group, sequenceIndex, now);
    if (sequenceStatus.kind !== AdvanceSequenceStatusKind.Done) {
      const timeout = sequenceStatus.timeout;
      const prevTimeout = finalStatus.kind === AdvanceStatusKind.Execute ? finalStatus.timeout : TIMESPEC_EPOCH;
      finalStatus = { kind: AdvanceStatusKind.Execute, timeout: prevTimeout.minIgnoreEpoch(timeout) } as AdvanceStatus;
      activeCount++;
      if (concurrentLimit !== 0 && activeCount >= concurrentLimit) break;
    }
  }
  return finalStatus;
}

/** `evaluateTimeout` leaves the failure of an around hook that timed out to this error, which says what the reporter can't. */
function reportAroundTimeout(buntest: BunTest, entry: Pinned<ExecutionEntry>, data: RefDataValue): void {
  "use inline";
  const entryAround = entry.around;
  if (entryAround === null) return;
  const [around, phase] = entryAround;
  const error = aroundTimeoutError(around, phase, entry.timeout);
  buntest.onUncaughtException(error, false, data);
}

const enum AdvanceSequenceStatusKind {
  /** the entire sequence is completed. */
  Done,
  /** the item is queued for execution or has not completed yet. need to wait for it */
  Execute,
}
type AdvanceSequenceStatus =
  { readonly kind: AdvanceSequenceStatusKind.Done } | { readonly kind: AdvanceSequenceStatusKind.Execute; readonly timeout: Timespec };

function stepSequence(
  buntest: Pinned<Rc<BunTest, BunTest>>,
  group: Pinned<ConcurrentGroup>,
  sequenceIndex: usize,
  now: Ref<Timespec>,
): AdvanceSequenceStatus {
  "use inline";
  for (;;) {
    const r = stepSequenceOne(buntest, group, sequenceIndex, now);
    if (r !== null) return r;
  }
}

/** returns None if the while loop should continue */
function stepSequenceOne(
  buntest: Pinned<Rc<BunTest, BunTest>>,
  group: Pinned<ConcurrentGroup>,
  sequenceIndex: usize,
  now: Ref<Timespec>,
): AdvanceSequenceStatus | null {
  const old = buntest.it.value.unclaimed.someEnded;
  buntest.it.value.unclaimed.someEnded = false;
  if (old) ExpectDeferred.settleEnded(buntest.it.value);
  const groupIndex = buntest.it.value.execution.groupIndex;
  const sequence = group.sequences(buntest.it.value.execution)[sequenceIndex];
  // sequence is executing with no active entry
  if (sequence.executing) {
    const activeEntry = sequence.activeEntry;
    if (activeEntry === null) return { kind: AdvanceSequenceStatusKind.Execute, timeout: TIMESPEC_EPOCH };
    if (sequence.evaluateTimeout(buntest.it.value, activeEntry, now.value)) {
      const context = sequence.context;
      sequence.context = null as Pinned<Strong> | null;
      const result = context !== null ? context.get() : null;
      sequence.context = context;
      if (result !== null) TestContext.abortSignal(result);
      const entryData = new EntryData(sequenceIndex, activeEntry, sequence.attempt);
      buntest.it.value.reporter.jest.bunTestRoot.markTimedOut(groupIndex, entryData);
      reportAroundTimeout(buntest.it.value, buntest.it.value.entryOf(activeEntry), {
        kind: RefDataValueKind.Execution,
        groupIndex,
        entryData,
      });
      Execution.advanceSequence(buntest.it.value, sequence, group);
      // run again
      return null;
    }
    const sequenceentry = buntest.it.value.sequenceEntry(activeEntry);
    return { kind: AdvanceSequenceStatusKind.Execute, timeout: sequenceentry.timespec };
  }
  const nextId = sequence.activeEntry;
  if (nextId === null) {
    // Sequence is complete - either because:
    // 1. It ran out of entries (normal completion)
    // 2. All retry/repeat attempts have been exhausted
    return { kind: AdvanceSequenceStatusKind.Done };
  }
  const nextEntry = buntest.it.value.sequenceEntry(nextId);
  const nextItem = buntest.it.value.entry(nextEntry.entry);
  sequence.executing = true;
  // The first entry becomes active again after its fixture setup entries, so `startedAt` guards against a second start.
  if (sequence.firstEntry === nextId && sequence.startedAt.eql(TIMESPEC_EPOCH)) Execution.onSequenceStarted(buntest.it.value, sequence);
  Execution.onEntryStarted(nextEntry, nextItem);
  if (nextItem.addedInPhase === AddedInPhase.Preload) willRunPreloads();
  const oldCallback = nextItem.callback;
  nextItem.callback = null as Pinned<Strong> | null;
  const callback = oldCallback;
  const result = callback !== null ? callback.get() : null;
  nextItem.callback = callback;
  if (result !== null) {
    let callback = result;
    const entryData = new EntryData(sequenceIndex, nextId, sequence.attempt);
    const callbackData: RefDataValue = { kind: RefDataValueKind.Execution, groupIndex, entryData };
    if (
      sequence.testEntry !== null &&
      (callingIsVitest(nextItem.calling) || (sequence.firstEntry === nextId && sequence.hasVitestEntry(buntest.it.value)))
    )
      sequence.withContext(buntest, groupIndex, sequenceIndex);
    const context = sequence.context;
    sequence.context = null as Pinned<Strong> | null;
    const thisValue = context !== null ? context.get() : null;
    sequence.context = context;
    if (thisValue !== null) TestContext.syncResult(thisValue, buntest.it.value, sequence);
    let args: [JSValue, JSValue] = [JSVALUE_UNDEFINED, JSVALUE_UNDEFINED];
    const calling = nextItem.calling;
    const scope = nextItem.base.parent;
    let x: Lasting<JSValue[]>;
    if (calling.kind === CallingKind.Vitest && calling.context && thisValue !== null) {
      args = [thisValue, args[1]];
      x = subarray([args[0], args[1]], 0, 1);
    } else if (calling.kind === CallingKind.Vitest && calling.context && thisValue === null && scope !== null) {
      const fixtures = nextItem.fixtures;
      args = [fixtures !== null ? TestFixtures.suiteHookContext(fixtures.get()) : jsValueCreateEmptyObject(0), args[1]];
      const next = suiteTask(buntest.it.value, scope);
      args = [args[0], next];
      x = [args[0], args[1]];
    } else {
      x = [];
    }
    const args2 = x;
    const test = sequence.test(buntest.it.value);
    let fixtures: JSValue | null;
    let fixturesScope: u32 | null;
    if (thisValue !== null && test !== null) {
      fixtures = jsTestContextFixturesGetCached(thisValue);
      fixturesScope = test.base.parent;
    } else {
      const nextItemFixtures = nextItem.fixtures;
      fixtures = nextItemFixtures !== null ? nextItemFixtures.get() : null;
      fixturesScope = nextItem.base.parent;
    }
    if (fixtures !== null) {
      const parameter = nextItem.parameter;
      if (parameter !== null) {
        // An around hook's first parameter is `runTest` or `runSuite`.
        const box = parameter.it.value;
        box.value ??= contextParameterOf(callback, bitOf(nextItem.around !== null));
        const boxParameter = box.value;
        const x = thisValue ?? (args2.length > 0 ? args2[0] : null);
        const into = x ?? JSVALUE_UNDEFINED;
        let next: Next | ThrownJsError;
        try {
          next = TestFixtures.next(fixtures, into, buntest.it.value.scopesFrom(fixturesScope), boxParameter, nextItem.timeout);
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          next = e;
        }
        if (!(!(next instanceof ThrownJsError) && next.kind === NextKind.Ready)) {
          if (!(next instanceof ThrownJsError) && next.kind === NextKind.SetUp) {
            const setUp = next.value;
            const buntestSetUp = buntest.it.value.createVitestEntry(setUp, nextItem.timeout);
            const sequenceentry = buntest.it.value.sequenceEntry(buntestSetUp);
            sequenceentry.next = nextId as u32 | null;
            const buntestSequenceentry = buntest.it.value.sequenceEntry(buntestSetUp);
            buntestSequenceentry.failureSkipPast = nextEntry.failureSkipPast;
            sequence.activeEntry = buntestSetUp;
            sequence.executing = false;
            // run again
            return null;
          }
          if (!(next instanceof ThrownJsError)) unreachable();
          const err = next.error;
          const thrown = jsGlobalObjectTakeException(err);
          buntest.it.value.onUncaughtException(thrown, false, callbackData);
          Execution.advanceSequence(buntest.it.value, sequence, group);
          // run again
          return null;
        }
      }
    }
    const scope2 = (test ?? nextItem).base.parent;
    const captured = capturedAsyncContext(thisValue, buntest.it.value.scopesFrom(scope2));
    if (captured !== null) callback = inAsyncContext(captured, callback);
    const around = nextItem.around;
    let setUpArgs: [JSValue, JSValue, JSValue, JSValue];
    let args3: Lasting<JSValue[]>;
    if (around !== null && around[1] === AroundPhase.SetUp) {
      const around2 = around[0];
      let suite: JSValue;
      if (1 < args2.length) {
        const suite2 = args2[1];
        suite = suite2;
      } else if (1 >= args2.length && scope2 !== null) {
        suite = suiteTask(buntest.it.value, scope2);
      } else {
        suite = JSVALUE_UNDEFINED;
      }
      setUpArgs = [
        AroundHook.create(buntest, callbackData, around2, nextItem.timeout),
        callback,
        args2.length > 0 ? args2[0] : JSVALUE_UNDEFINED,
        suite,
      ];
      callback = AroundHook.setUpFunction();
      args3 = [setUpArgs[0], setUpArgs[1], setUpArgs[2], setUpArgs[3]];
    } else {
      args3 = args2;
    }
    const virtualmachine = bunVm();
    virtualmachine.isRunningVitestEntry = callingIsVitest(nextItem.calling);
    if (
      BunTest.runTestCallback(
        buntest,
        callback,
        args3,
        equalsCalling(nextItem.calling, { kind: CallingKind.Jest, done: true }),
        callbackData,
        nextEntry.timespec,
      ) !== null
    ) {
      now.value = timespecNowForceRealTime();
      if (sequence.evaluateTimeout(buntest.it.value, nextId, now.value)) {
        if (thisValue !== null) TestContext.abortSignal(thisValue);
        reportAroundTimeout(buntest.it.value, nextItem, callbackData);
      } else if (sequence.waitsForMatchers()) {
        return { kind: AdvanceSequenceStatusKind.Execute, timeout: nextEntry.timespec };
      }
      // the result is available immediately; advance the sequence and run again.
      Execution.advanceSequence(buntest.it.value, sequence, group);
      // run again
      return null;
    }
    return { kind: AdvanceSequenceStatusKind.Execute, timeout: nextEntry.timespec };
  }
  // An `ExecutionEntry.teardown` slot that was not filled, or `BunTest.fileEnd`.
  switch (nextItem.base.mode) {
    case ScopeMode.Skip:
      sequence.setResultIfPending(Result.Skip);
      break;
    case ScopeMode.Todo:
      sequence.setResultIfPending(Result.Todo);
      break;
    case ScopeMode.FilteredOut:
      sequence.setResultIfPending(Result.SkippedBecauseLabel);
      break;
  }
  Execution.advanceSequence(buntest.it.value, sequence, group);
  // run again
  return null;
}

class ThrownLoadedOrder {
  constructor(readonly error: LoadedOrder) {}
}

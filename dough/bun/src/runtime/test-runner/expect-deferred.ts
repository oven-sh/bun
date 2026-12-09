"use on demand";
import type { JSObject } from "../../../../bun/rust/script.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, unreachable } from "../../../rust/core.ts";
import { formatted } from "../../../rust/formatting.ts";
import { type Aim, Ptr, aim, aimed } from "../../../rust/pointers.ts";
import { callInternal, item } from "../../../rust/script.ts";
import { Vec, filled, pinned } from "../../../rust/vec.ts";
import { bitOf, copyOver, i64, letters, subarray, u64 } from "dough";
import { addToExpectCallCounter, isVitest } from "../../ahead.ts";
import { JsError, ThrownJsError } from "../../bun-core/global.ts";
import { CoreString } from "../../bun-core/string/index.ts";
import { TIMESPEC_EPOCH, Timespec, TimespecMockMode } from "../../bun-core/util.ts";
import {
  awaitedGetCached,
  awaitedSetCached,
  callGetCached,
  callSetCached,
  callSiteGetCached,
  callSiteSetCached,
  capturedValueGetCached,
  capturedValueSetCached,
  expectGetCached,
  expectSetCached,
  expectToJs,
  journalGetCached,
  journalSetCached,
  jsExpectDeferredFromJs,
  jsExpectDeferredPromiseGetCached,
  jsExpectDeferredPromiseSetCached,
  resultValueGetCached,
  resultValueSetCached,
} from "../../codegen/generated-bindgen-bun-runtime.ts";
import { anyPromiseAsValue, anyPromiseUnwrap } from "../../jsc/any-promise.ts";
import { intoJsWrapper, jsWrapperToJs } from "../../jsc/bindgen.ts";
import { CallerSrcLoc } from "../../jsc/call-frame.ts";
import type { WrapperGuard } from "../../jsc/index.ts";
import { CreateJSFunctionOptions, ImplementationVisibility, intrinsicDefault, jsFunctionCreate } from "../../jsc/jsfunction.ts";
import {
  jsGlobalObjectClearException,
  jsGlobalObjectCreateErrorInstance,
  jsGlobalObjectHasPendingTerminationException,
  jsGlobalObjectTakeException,
  jsGlobalObjectThrow,
  jsGlobalObjectThrowValue,
} from "../../jsc/jsglobal-object.ts";
import {
  UnwrapMode,
  UnwrappedKind,
  jsPromiseCreate,
  jsPromiseReject,
  jsPromiseRejectAsHandled,
  jsPromiseResolve,
  jsPromiseResolvedPromiseValue,
  jsPromiseToJs,
} from "../../jsc/jspromise.ts";
import {
  jsValueAsAnyPromise,
  jsValueCreateArrayFromSlice,
  jsValueGetDirectIndex,
  jsValueGetIndex,
  jsValueGetLength,
  jsValueGetName,
  jsValueIsCallable,
  jsValueIsSameValue,
  jsValuePutIndex,
  jsValueToError,
} from "../../jsc/jsvalue.ts";
import { Strong } from "../../jsc/strong.ts";
import { Rc, RcWeakBunTest } from "../../model/alloc/rcs/rc.ts";
import {
  Bun__Bindgen__ExpectDeferred__create,
  Bun__ExpectDeferred__checkPolled,
  Bun__ExpectDeferred__onSettled,
  Bun__ExpectDeferred__pollOnce,
} from "../../model/jsc/bindgen/made.ts";
import type { CallFrame } from "../../model/jsc/call-frame.ts";
import { bunVm } from "../../model/jsc/js-global-object.ts";
import { JSVALUE_NULL, JSVALUE_UNDEFINED, JSVALUE_ZERO, JSValue } from "../../model/jsc/js-value.ts";
import { boolTaken, stringTaken, u32Taken, unitTaken } from "../../model/outside.ts";
import { ExpectDeferred__takeThrown } from "../../model/runtime/test-runner.ts";
import { cellWithTaken, cellWithTaken2, refCountRcAssertValid_RefData2, refCountRcRef_RefData2 } from "../../ptr/index.ts";
import { fold } from "../dispatch.ts";
import { runtimeState } from "../jsc-hooks.ts";
import { BunTest, Phase, type RefDataValue, RefDataValueKind, type StepResult, StepResultKind } from "./bun-test.ts";
import { type ExecutionSequence, ToPendingMatchersOfConcurrentGroup, ToPendingMatchersOfExecutionSequence } from "./execution.ts";
import { Expect, ExpectPromise, FLAGS_NOT_MASK, type Flags, flagsIsPlain, flagsPoll, flagsPromise_189, flagsSoft } from "./expect.ts";
import { MatcherCall } from "./expect/matcher.ts";
import { ViWait } from "./vi-wait.ts";

class ToOfFileOfUnclaimed extends Ptr<u32> {
  constructor(private readonly it: Pinned<Unclaimed>) {
    super();
  }

  get(): u32 {
    return this.it.ofFile;
  }

  set(x: u32): void {
    this.it.ofFile = x;
  }
}

export function getValueOfSettled(settled: Settled): JSValue {
  switch (settled.kind) {
    case SettledKind.Fulfilled:
    case SettledKind.Rejected:
      return settled.value;
    default:
      unreachable();
  }
}

export const enum SettledKind {
  NotAPromise,
  Fulfilled,
  Rejected,
}
export type Settled =
  | { readonly kind: SettledKind.NotAPromise }
  | { readonly kind: SettledKind.Fulfilled; readonly value: JSValue }
  | { readonly kind: SettledKind.Rejected; readonly value: JSValue };

/** `Err` is the promise to wait for. */
function settledOf(promise: JSObject | null): Settled {
  if (promise === null) return { kind: SettledKind.NotAPromise };
  const unwrapped = anyPromiseUnwrap(promise, UnwrapMode.LeaveUnhandled);
  switch (unwrapped.kind) {
    case UnwrappedKind.Pending:
      throw new ThrownAnyPromise(promise);
    case UnwrappedKind.Fulfilled:
      return { kind: SettledKind.Fulfilled, value: unwrapped.value };
    case UnwrappedKind.Rejected: {
      const reason = unwrapped.value;
      return { kind: SettledKind.Rejected, value: reason };
    }
  }
}

/** The test or hook a deferred matcher keeps from ending. Falls back to the concurrent group, then to the file. */
export class RunningEntry implements Value {
  constructor(
    readonly buntest: RcWeakBunTest,
    /** `Execution` with `entryData: None` is a whole concurrent group. Any other variant is the file. */
    public entry: RefDataValue,
    public unclaimed: usize | null,
  ) {}

  static of(expect: Expect): Pinned<RunningEntry> | null {
    const parent = expect.parent;
    if (parent === null) return null;
    const parentBuntest = parent.value.bunTest();
    if (parentBuntest === null) return null;
    using buntest: Pinned<Rc<BunTest, BunTest>> = parentBuntest;
    const execution = parentBuntest.it.value.execution;
    const weak = new RcWeakBunTest(parent.value.buntestWeak.link);
    const phase = parent.value.phase;
    let entry: RefDataValue;
    if (phase.kind === RefDataValueKind.Execution && phase.entryData === null && phase.groupIndex === execution.groupIndex) {
      entry = { kind: RefDataValueKind.Execution, groupIndex: phase.groupIndex, entryData: execution.onStack };
    } else if (phase.kind === RefDataValueKind.Execution) {
      entry = phase;
    } else {
      entry = { kind: RefDataValueKind.Done };
    }
    const running = pinned(new RunningEntry(weak, entry, null));
    if (running.pendingMatchers(parentBuntest.it.value) === null) {
      running.entry = { kind: RefDataValueKind.Done } as RefDataValue;
      if (running.pendingMatchers(parentBuntest.it.value) === null) return null;
    }
    return running;
  }

  sequence(this: Pinned<RunningEntry>, buntest: BunTest): Pinned<ExecutionSequence> | null {
    "use inline";
    if (buntest.phase !== Phase.Execution) return null;
    const currentAndValidExecutionSequence = buntest.execution.getCurrentAndValidExecutionSequence(this.entry);
    if (currentAndValidExecutionSequence === null) return null;
    const sequence = currentAndValidExecutionSequence[0];
    return sequence;
  }

  pendingMatchers(this: Pinned<RunningEntry>, buntest: BunTest): Aim<u32> | null {
    const entry = this.entry;
    if (entry.kind === RefDataValueKind.Execution && entry.entryData !== null) {
      const sequence = this.sequence(buntest);
      if (sequence === null) return null;
      return new ToPendingMatchersOfExecutionSequence(sequence);
    }
    if (entry.kind === RefDataValueKind.Execution && entry.entryData === null) {
      const groupIndex = entry.groupIndex;
      if (buntest.phase !== Phase.Execution || buntest.execution.groupIndex !== groupIndex) return null;
      const activeGroup = buntest.execution.activeGroup();
      if (activeGroup === null) return null;
      return new ToPendingMatchersOfConcurrentGroup(activeGroup);
    }
    return buntest.phase !== Phase.Done ? new ToOfFileOfUnclaimed(buntest.unclaimed) : null;
  }

  isRunning(this: Pinned<RunningEntry>): boolean {
    const shared = this.buntest.link.to;
    const rc = shared !== null ? Rc.another(shared) : null;
    if (rc === null) return false;
    const f = (buntest: Pinned<Rc<BunTest, BunTest>>): boolean => {
      try {
        return this.pendingMatchers(buntest.it.value) !== null;
      } finally {
        buntest.drop();
      }
    };
    return f(rc);
  }

  /** Checks the clock directly, because the runner only notices a timeout after the microtask queue drains. */
  hasTimedOut(this: Pinned<RunningEntry>): boolean {
    const shared = this.buntest.link.to;
    const buntest = shared !== null ? Rc.another(shared) : null;
    if (buntest === null) return false;
    let buntestLives = true;
    try {
      const sequence = this.sequence(buntest.it.value);
      if (sequence === null) return false;
      const f = (sequence: Pinned<ExecutionSequence>): Timespec | null => {
        const activeEntry = sequence.activeEntry;
        if (activeEntry === null) return null;
        const sequenceentry = buntest.it.value.sequenceEntry(activeEntry);
        return sequenceentry.timespec;
      };
      const limit = f(sequence);
      if (limit === null) return false;
      return !limit.eql(TIMESPEC_EPOCH) && limit.order(Timespec.now(TimespecMockMode.ForceRealTime)) < 0;
    } finally {
      if (buntestLives) buntest.drop();
    }
  }

  hold(this: Pinned<RunningEntry>, deferred: JSValue): Pinned<RunningEntry> {
    const shared = this.buntest.link.to;
    const buntest = shared !== null ? Rc.another(shared) : null;
    if (buntest === null) return this;
    using buntest2: Pinned<Rc<BunTest, BunTest>> = buntest;
    const pendingMatchers = this.pendingMatchers(buntest.it.value);
    if (pendingMatchers !== null) {
      aim<u32>(pendingMatchers, (aimed<u32>(pendingMatchers) + 1) >>> 0);
      this.unclaimed = buntest.it.value.unclaimed.add(deferred);
    }
    return this;
  }

  /** `failure` is the matcher's error when nothing handles its promise, so it has to be reported here. */
  release(this: Pinned<RunningEntry>, failure: JSValue | null): void {
    const shared = this.buntest.link.to;
    const buntest = shared !== null ? Rc.another(shared) : null;
    if (buntest === null) return;
    using buntest2: Pinned<Rc<BunTest, BunTest>> = buntest;
    if (this.pendingMatchers(buntest.it.value) === null) return;
    const index = this.unclaimed;
    if (index !== null) buntest.it.value.unclaimed.remove(index);
    if (failure !== null) buntest.it.value.onUncaughtException(failure, true, this.entry);
    const pendingMatchers = this.pendingMatchers(buntest.it.value);
    if (pendingMatchers === null) return;
    aim<u32>(pendingMatchers, (aimed<u32>(pendingMatchers) - 1) >>> 0);
    const noneLeft = aimed<u32>(pendingMatchers) === 0;
    const sequence = this.sequence(buntest.it.value);
    let next: RefDataValue | null;
    if (sequence !== null) {
      // take(), so the entry ends only once even if several matchers release before the runner's next step.
      let holds: boolean = noneLeft || sequence.maybeSkip;
      if (holds) {
        const old = sequence.callbackDone;
        sequence.callbackDone = false;
        holds = old;
      }
      next = holds ? this.entry : null;
    } else {
      // During collection the runner isn't waiting on these yet, so there's nothing to wake.
      next = noneLeft && buntest.it.value.phase === Phase.Execution ? { kind: RefDataValueKind.Start } : null;
    }
    if (next !== null) {
      buntest.it.value.addResult(next);
      BunTest.runNextTick(this.buntest, next);
    }
  }
}

/** A test file's deferred matcher calls. */
export class Unclaimed implements Value {
  constructor(
    /** `ExpectDeferred` cells. Finished calls become `null` so `RunningEntry.unclaimed` indices stay valid. */
    readonly calls: Inline<Pinned<Vec<Pinned<Strong> | null>>>,
    /** A test or hook ended with calls still pending, so `settleEnded` has to run. */
    public someEnded: boolean,
    /** Abandoned calls reject with this to unwind their awaiters. `isEndedError` lets the runner drop it unreported. */
    public endedError: Pinned<Strong> | null,
    /** Pending calls held by the file itself. */
    public ofFile: u32,
    /** When the file stops waiting after its tests have run. `EPOCH` means never. */
    public deadline: Timespec | null,
  ) {}

  moved(): Unclaimed {
    return new Unclaimed(this.calls.moved(), this.someEnded, this.endedError, this.ofFile, this.deadline);
  }

  static default(): Pinned<Unclaimed> {
    "use inline";
    return new Unclaimed(
      /* calls */ new Vec<Pinned<Strong> | null>(),
      /* someEnded */ false,
      /* endedError */ null,
      /* ofFile */ 0,
      /* deadline */ null,
    );
  }

  add(this: Pinned<Unclaimed>, deferred: JSValue): usize {
    const call = Strong.create(deferred);
    return cellWithTaken2<usize, Pinned<Strong> | null>(this.calls, calls => {
      calls.push(call);
      return calls.length - 1;
    });
  }

  /** The first unfinished call from `*index` on. Moves `*index` past it. */
  nextCall(this: Pinned<Unclaimed>, index: Ref<usize>): JSValue | null {
    return cellWithTaken2<JSValue | null, Pinned<Strong> | null>(this.calls, calls => {
      for (;;) {
        const at = index.value;
        if (at >= calls.length) return null;
        const call = calls.room[at];
        index.value++;
        if (call !== null) return call.get();
      }
    });
  }

  getEndedError(this: Pinned<Unclaimed>): JSValue {
    const error = this.endedError;
    if (error !== null) return error.get();
    const error2 = jsGlobalObjectCreateErrorInstance("The test that called this matcher has ended");
    this.endedError ??= Strong.create(error2);
    return this.endedError.get();
  }

  isEndedError(this: Pinned<Unclaimed>, value: JSValue): boolean {
    const error = this.endedError;
    return error !== null && (value.eq2(error.get()) || jsValueToError(value)?.eq2(error.get()) === true);
  }

  remove(this: Pinned<Unclaimed>, index: usize): void {
    cellWithTaken(this.calls, calls => {
      if (index < calls.length) calls.room[index] = null as Pinned<Strong> | null;
      for (;;) {
        const strong = calls.length > 0 ? calls.room[calls.length - 1] : undefined;
        if (!(strong !== undefined && strong === null)) break;
        calls.length > 0 ? calls.pop() : undefined;
      }
    });
  }
}

/** Identifies one call into user code, so a replay can check that a recorded answer belongs to the same call. */
export class Question implements Value {
  constructor(
    readonly asked: Asked,
    /** The callee (a function or an `ExpectCustomAsymmetricMatcher`) when one matcher can call several, else undefined. */
    readonly who: JSValue,
    /** The value the call is about, e.g. the received value or the function to call. */
    readonly what: JSValue,
  ) {}
}

export const enum Asked {
  Matcher,
  Promise,
  Call,
  Items,
  Poll,
}

const enum Role {
  Matcher,
  Replaying,
  /** Wraps a function that returns its result to user code synchronously, so nothing under it may defer. */
  Barrier,
}

/** One run of a matcher body. Must stay on the stack, where the GC's conservative scan keeps its JSValues alive. */
export class Pass implements Value {
  constructor(
    public outer: Pinned<Pass> | null,
    readonly role: Role,
    /** Number of `once()` calls so far. For `Role.Replaying`, how many were answered from the journal. */
    public cursor: u32,
    /** Four bits per `recent` entry: `Asked << 1 | threw`. */
    public recentKinds: u32,
    /**
     * For `Role.Matcher`, a flat array of `[kind, who, what, answer]` records, empty until the matcher has to wait or
     * `recent` fills up. For `Role.Replaying`, the `ExpectDeferred`.
     * Only accessed as own properties, so script can't observe or change it through `Array.prototype`.
     */
    public journal: JSValue,
    /** `[who, what, answer]` per `once()` call, until `journal` exists. */
    readonly recent: Inline<Lasting<Lasting<JSValue[]>[]>, 4>,
  ) {}

  static new(role: Role, journal: JSValue): Pinned<Pass> {
    return new Pass(/* outer */ null, role, /* cursor */ 0, /* recentKinds */ 0, journal, /* recent */ [[], [], [], []]);
  }

  static ofMatcher(): Pinned<Pass> {
    return Pass.new(Role.Matcher, JSVALUE_ZERO);
  }

  static replaying(deferred: JSValue): Pinned<Pass> {
    return Pass.new(Role.Replaying, deferred);
  }

  static barrier(): Pinned<Pass> {
    return Pass.new(Role.Barrier, JSVALUE_ZERO);
  }

  enter(this: Pinned<Pass>): Pinned<EnteredPass> {
    "use inline";
    const runtimestate = runtimeState();
    const old = runtimestate.matcherPass;
    runtimestate.matcherPass = this;
    this.outer = old;
    return new EnteredPass(this);
  }

  /** `null` if no matcher body is running or a barrier is in between, so the caller can't defer. */
  static current(): Pinned<Pass> | null {
    "use inline";
    const runtimestate = runtimeState();
    const matcherPass = runtimestate.matcherPass;
    return matcherPass !== null && matcherPass.role === Role.Matcher ? matcherPass : null;
  }

  replayingFrame(this: Pinned<Pass>): Pinned<Pass> | null {
    "use inline";
    const outer = this.outer;
    return outer !== null && outer.role === Role.Replaying ? outer : null;
  }

  replayed(this: Pinned<Pass>): JSValue | null {
    "use inline";
    const replayingFrame = this.replayingFrame();
    return replayingFrame !== null ? replayingFrame.journal : null;
  }

  /** Runs `ask()` (user code) on the first pass and records what it returned or threw. Replays get the recording. */
  static once(question: Question, ask: () => JSValue): JSValue {
    "use noinline";
    return Pass.onceInline(question, ask);
  }

  /** `once()` for the one hot caller, custom matchers. */
  static onceInline(question: Question, ask: () => JSValue): JSValue {
    "use inline";
    const pass = Pass.current();
    if (pass === null) return ask();
    const at = pass.cursor;
    pass.cursor = (at + 1) >>> 0;
    if (at === 0) {
      const thisValue = pass.replayed();
      const journal = thisValue !== null ? journalGetCached(thisValue) : null;
      if (journal !== null) pass.journal = journal;
    }
    if (!(at < 4 && pass.journal.isEmpty())) return pass.onceInJournal(at, question, ask);
    const answer = caught(() => ask(), ThrownJsError);
    const [threw, value]: [boolean, JSValue] = Pass.returnedOrThrown(answer);
    pass.recent[at] = [question.who, question.what, value];
    pass.recentKinds = (pass.recentKinds | (((question.asked << 1) | bitOf(threw)) << (Math.imul(at, 4) >>> 0))) >>> 0;
    return Pass.returnOrThrow(threw, value);
  }

  static returnedOrThrown(answer: JSValue | ThrownJsError): [boolean, JSValue] {
    "use inline";
    if (!(answer instanceof ThrownJsError)) return [false, answer];
    if (answer instanceof ThrownJsError && answer.error === JsError.Thrown && !jsGlobalObjectHasPendingTerminationException())
      return [true, jsGlobalObjectTakeException(JsError.Thrown)];
    if (!(answer instanceof ThrownJsError)) unreachable();
    const err = answer.error;
    throw new ThrownJsError(err);
  }

  static returnOrThrow(threw: boolean, value: JSValue): JSValue {
    "use inline";
    if (threw) throw new ThrownJsError(jsGlobalObjectThrowValue(value));
    return value;
  }

  withJournal(this: Pinned<Pass>, recorded: u32): JSValue {
    "use cold";
    if (this.journal.isEmpty()) {
      const elements = filled(16, JSVALUE_UNDEFINED);
      const recorded2 = Math.min(recorded, PASS_RECENT);
      const all = this.recent;
      for (let index = 0; index < recorded2; index++) {
        const item = all[index];
        const kind = (this.recentKinds >>> (index * 4)) & 15;
        copyOver(elements, index * PASS_STRIDE, [JSValue.jsNumberFromInt32(kind), item[0], item[1], item[2]]);
      }
      this.journal = jsValueCreateArrayFromSlice(subarray(elements, 0, recorded2 * PASS_STRIDE));
    }
    return this.journal;
  }

  static tookAnotherPath(): JsError {
    "use cold";
    return jsGlobalObjectThrow(
      "The values being compared changed while the matcher waited for a promise, or a getter returns a different value on each read. `await` the matcher before changing them, and compare values that stay the same",
    );
  }

  onceInJournal(this: Pinned<Pass>, at: u32, question: Question, ask: () => JSValue): JSValue {
    "use cold";
    const journal = this.withJournal(at);
    const index = Math.imul(at, PASS_STRIDE) >>> 0;
    if (u64(index) < jsValueGetLength(journal)) {
      const kind = jsValueGetDirectIndex(journal, index);
      if (
        !kind.isInt32() ||
        kind.toInt32() >> 1 !== question.asked ||
        !jsValueGetDirectIndex(journal, (index + 1) >>> 0).eq2(question.who) ||
        !jsValueIsSameValue(jsValueGetDirectIndex(journal, (index + 2) >>> 0), question.what)
      )
        throw new ThrownJsError(Pass.tookAnotherPath());
      const threw = (kind.toInt32() & 1) !== 0;
      const frame = this.replayingFrame();
      if (frame !== null) frame.cursor = (at + 1) >>> 0;
      return Pass.returnOrThrow(threw, jsValueGetDirectIndex(journal, (index + 3) >>> 0));
    }
    const answer = caught(() => ask(), ThrownJsError);
    const [threw, value]: [boolean, JSValue] = Pass.returnedOrThrown(answer);
    const kind = (question.asked << 1) | bitOf(threw);
    const elements = JSValue.jsNumberFromInt32(kind);
    const { who: elements2, what: elements3 } = question;
    const all: Lasting<JSValue[]> = [elements, elements2, elements3, value];
    for (let i = 0; i < 4; i++) {
      const index2 = index + i;
      const element = all[i];
      jsValuePutIndex(journal, index2, element);
    }
    return Pass.returnOrThrow(threw, value);
  }

  static settled(question: Question, ask: () => JSValue): Settled {
    const promise = Pass.once(question, ask);
    try {
      return settledOf(jsValueAsAnyPromise(promise));
    } catch (e) {
      if (!(e instanceof ThrownAnyPromise)) throw e;
      throw new ThrownJsError(Pass.waitFor(e.error));
    }
  }

  /**
   * Throws an `ExpectDeferred`, which makes the running matcher return a promise and re-run once `promise` settles.
   * `promise` must come from `once()`, so the re-run sees the same one.
   */
  static waitFor(promise: JSObject): JsError {
    "use cold";
    const pass = Pass.current();
    if (pass === null)
      return jsGlobalObjectThrow(
        "An async matcher only works inside an expect() matcher, which then returns a promise: await expect(received).toEqual(expected)",
      );
    const journal = caught(() => pass.withJournal(pass.cursor), ThrownJsError);
    if (journal instanceof ThrownJsError) return journal.error;
    const deferred = pass.replayed() ?? ExpectDeferred.waiting();
    awaitedSetCached(deferred, anyPromiseAsValue(promise));
    journalSetCached(deferred, journal);
    return jsGlobalObjectThrowValue(deferred);
  }
}

class EnteredPass implements Value {
  constructor(public value: Pinned<Pass>) {}

  drop(this: Pinned<EnteredPass>): void {
    "use inline";
    const runtimestate = runtimeState();
    runtimestate.matcherPass = this.value.outer;
  }

  [Symbol.dispose](this: Pinned<EnteredPass>): void {
    "use inline";
    this.drop();
  }
}

const PASS_RECENT: usize = 4;

const PASS_STRIDE: u32 = 4;

/** A matcher call waiting on a promise. `Pass.waitFor` throws it and `Expect.matcherThrew` catches it. */
export class ExpectDeferred {
  constructor(
    public held: Pinned<RunningEntry> | null,
    public replays: u32,
    public isAbandoned: boolean,
  ) {}

  static waiting(): JSValue {
    "use inline";
    return new ExpectDeferred(null, 0, false).toJs();
  }

  /** Captures the stack as a `JSC.Exception`, which keeps its frames alive. GC can flatten an Error's frames to text. */
  static captureCallSite(): JSValue {
    return JSValue.taken(callInternal("ExpectDeferred__captureCallSite", []));
  }

  static callSite(expect: JSValue): Pinned<CallerSrcLoc> | null {
    const current = Pass.current();
    if (current === null) return null;
    const deferred = current.replayed();
    if (deferred === null) return null;
    if (expectGetCached(deferred)?.eq2(expect) !== true) return null;
    const location = pinned(new CallerSrcLoc(CoreString.default(), 0, 0));
    const siteGetCached = callSiteGetCached(deferred);
    if (siteGetCached === null) return null;
    const all = callInternal("ExpectDeferred__location", [siteGetCached.given()]);
    location.str = stringTaken(item(all, 1));
    location.line = u32Taken(item(all, 2));
    location.column = u32Taken(item(all, 3));
    unitTaken(item(all, 0));
    return location;
  }

  /** Schedules `call` to re-run once `thrown`'s awaited promise settles. Returns the call's promise. */
  static defer(thrown: JSValue, call: MatcherCall): JSValue {
    const awaited = awaitedGetCached(thrown);
    if (awaited === null) return JSVALUE_UNDEFINED;
    const whenSettled = privateFunction(Bun__ExpectDeferred__onSettled);
    const promise = jsExpectDeferredPromiseGetCached(thrown);
    if (promise !== null) {
      unitTaken(callInternal("ExpectDeferred__callWhenSettled", [awaited.given(), whenSettled.given(), thrown.given()]));
      return promise;
    }
    const promise2 = jsPromiseToJs(jsPromiseCreate());
    const copy_ = privateCopy(call.expect, call);
    expectSetCached(thrown, copy_);
    callSetCached(thrown, call.callee.withBind(copy_, jsValueGetName(call.callee), 0, call.arguments_));
    jsExpectDeferredPromiseSetCached(thrown, promise2);
    callSiteSetCached(thrown, JSValue.taken(callInternal("ExpectDeferred__captureCallSite", [])));
    unitTaken(callInternal("ExpectDeferred__callWhenSettled", [awaited.given(), whenSettled.given(), thrown.given()]));
    const this_ = ExpectDeferred.fromJs(thrown);
    if (this_ !== null) {
      const runningEntry = RunningEntry.of(call.expect);
      this_.native.held = runningEntry !== null ? runningEntry.hold(thrown) : null;
    }
    return promise2;
  }

  static runAgain(deferred: JSValue): void {
    const this_ = ExpectDeferred.fromJs(deferred);
    const call = callGetCached(deferred);
    const promise = jsExpectDeferredPromiseGetCached(deferred);
    if (!(this_ !== null && call !== null && promise !== null)) return;
    if (this_.native.isAbandoned) return;
    const held = this_.native.held;
    this_.native.held = null as Pinned<RunningEntry> | null;
    if (held !== null) {
      const isRunning = held.isRunning();
      const shared = held.buntest.link.to;
      const buntest = shared !== null ? Rc.another(shared) : null;
      try {
        const hasTimedOut = isRunning && held.hasTimedOut();
        this_.native.held = held as Pinned<RunningEntry> | null;
        if (!isRunning) {
          this_.native.abandon(deferred, buntest !== null ? buntest.it.value : null);
          return;
        }
        // The runner is about to time the entry out, and `settleEnded` will then abandon this call.
        if (hasTimedOut) return;
      } finally {
        if (buntest !== null) buntest.drop();
      }
    }
    this_.native.replays = (this_.native.replays + 1) >>> 0;
    let result: JSValue | ThrownJsError;
    if (this_.native.replays > EXPECT_DEFERRED_MAX_REPLAYS) {
      result = new ThrownJsError(
        jsGlobalObjectThrow(
          `${formatted(f => jsValueGetName(call).fmt2(f))}() waited for ${EXPECT_DEFERRED_MAX_REPLAYS} promises in a row and hit another one`,
        ),
      );
    } else {
      const journal = journalGetCached(deferred);
      const recorded: u64 = journal !== null ? jsValueGetLength(journal) / u64(PASS_STRIDE) : 0n;
      const pass = Pass.replaying(deferred);
      using entered = pass.enter();
      const returned = caught(() => call.withCall(JSVALUE_UNDEFINED, []), ThrownJsError);
      let holds = u64(pass.cursor) >= recorded;
      if (!holds) {
        if (!(returned instanceof ThrownJsError) && returned.eq2(promise)) holds = true;
        else holds = false;
      }
      if (
        holds ||
        (returned instanceof ThrownJsError && returned.error === JsError.Terminated) ||
        jsGlobalObjectHasPendingTerminationException()
      ) {
        result = returned;
      } else {
        // The replay finished without reaching the point where it had waited.
        jsGlobalObjectClearException();
        result = new ThrownJsError(Pass.tookAnotherPath());
      }
    }
    const settle = promise.asPromise();
    if (settle === null) return;
    const held2 = this_.native.held;
    this_.native.held = null as Pinned<RunningEntry> | null;
    if (!(result instanceof ThrownJsError) && result.eq2(promise)) {
      this_.native.held = held2;
      return;
    }
    if (!(result instanceof ThrownJsError)) {
      if (held2 !== null) held2.release(null);
      jsPromiseResolve(settle, JSVALUE_UNDEFINED);
      return;
    }
    if (!(result instanceof ThrownJsError)) unreachable();
    const err = result.error;
    if (err === JsError.Terminated || jsGlobalObjectHasPendingTerminationException()) throw new ThrownJsError(err);
    const exception = jsGlobalObjectTakeException(err);
    const error = jsValueToError(exception) ?? exception;
    const callSite = callSiteGetCached(deferred);
    if (callSite !== null) unitTaken(callInternal("ExpectDeferred__continueStackAt", [error.given(), callSite.given()]));
    if (held2 !== null && !boolTaken(callInternal("ExpectDeferred__isHandled", [promise.given()]))) {
      held2.release(error);
      jsPromiseRejectAsHandled(settle, error);
      return;
    }
    if (held2 !== null) held2.release(null);
    jsPromiseReject(settle, error);
  }

  /** Abandons the calls still held by the group (or by the file, if `groupIndex` is `null`) and reports the unhandled ones. */
  static giveUp(buntest: BunTest, groupIndex: usize | null, message: string): void {
    let index: usize = 0;
    for (;;) {
      const ref = new Ref<usize>(index);
      const deferred = buntest.unclaimed.nextCall(ref);
      index = ref.value;
      if (deferred === null) break;
      const this_ = ExpectDeferred.fromJs(deferred);
      if (this_ === null) continue;
      const held = this_.native.held;
      this_.native.held = null as Pinned<RunningEntry> | null;
      const refDataValue = held !== null ? held.entry : null;
      this_.native.held = held;
      const isHeld =
        refDataValue !== null && refDataValue.kind === RefDataValueKind.Execution && refDataValue.entryData === null
          ? groupIndex === refDataValue.groupIndex
          : refDataValue !== null && refDataValue.kind === RefDataValueKind.Execution
            ? false
            : refDataValue !== null
              ? groupIndex === null
              : false;
      if (!isHeld) continue;
      const getCached = jsExpectDeferredPromiseGetCached(deferred);
      const isHandled = getCached !== null && boolTaken(callInternal("ExpectDeferred__isHandled", [getCached.given()]));
      const result = failureOf(() => this_.native.abandon(deferred, buntest), ThrownJsError);
      fold(result);
      if (isHandled) continue;
      const error = jsGlobalObjectCreateErrorInstance(message);
      const callSite = callSiteGetCached(deferred);
      if (callSite !== null) unitTaken(callInternal("ExpectDeferred__continueStackAt", [error.given(), callSite.given()]));
      buntest.onUncaughtException(error, false, { kind: RefDataValueKind.Start });
    }
  }

  /** Rejects the promise without re-running the matcher, so awaiters still unwind through their `finally` blocks. */
  abandon(deferred: JSValue, buntest: BunTest | null): void {
    this.isAbandoned = true;
    const held = this.held;
    this.held = null;
    if (buntest === null) return;
    const index = held !== null ? held.unclaimed : null;
    if (index !== null) buntest.unclaimed.remove(index);
    const promise = jsExpectDeferredPromiseGetCached(deferred) ?? JSValue.default();
    const promise2 = promise.asPromise();
    if (promise2 === null) return;
    const error = buntest.unclaimed.getEndedError();
    jsPromiseRejectAsHandled(promise2, error);
  }

  static settleEnded(buntest: BunTest): void {
    let index: usize = 0;
    for (;;) {
      const ref = new Ref<usize>(index);
      const deferred = buntest.unclaimed.nextCall(ref);
      index = ref.value;
      if (deferred === null) break;
      const this_ = ExpectDeferred.fromJs(deferred);
      if (this_ === null) continue;
      const held = this_.native.held;
      this_.native.held = null as Pinned<RunningEntry> | null;
      const result = held === null || held.isRunning();
      this_.native.held = held;
      if (result) continue;
      this_.native.abandon(deferred, buntest);
    }
  }

  static groupTimedOut(buntest: BunTest, groupIndex: usize): void {
    "use inline";
    ExpectDeferred.giveUp(buntest, groupIndex, "An un-awaited matcher in a concurrent test timed out because its promise never settled");
  }

  /** After a file's tests have run, keeps the file open until the calls it holds finish or time out. */
  static stepFileEnd(buntest: BunTest, now: Timespec): StepResult {
    if (buntest.unclaimed.ofFile === 0) return { kind: StepResultKind.Complete };
    const runner = buntest.reporter.jest;
    const timeoutMs = runner.defaultTimeoutOverride;
    const timeoutMs2 = timeoutMs === 0xffffffff ? runner.defaultTimeoutMs : timeoutMs;
    buntest.unclaimed.deadline ??= timeoutMs2 === 0 ? TIMESPEC_EPOCH : now.addMs(i64(timeoutMs2));
    const deadline = buntest.unclaimed.deadline;
    if (deadline.eql(TIMESPEC_EPOCH) || deadline.order(now) > 0) return { kind: StepResultKind.Waiting, timeout: deadline };
    buntest.unclaimed.ofFile = 0;
    ExpectDeferred.giveUp(
      buntest,
      null,
      `An un-awaited matcher called outside a test timed out ${timeoutMs2}ms after its file's tests finished because its promise never settled`,
    );
    return { kind: StepResultKind.Complete };
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ExpectDeferred__create(global, structure);
  }

  toJs(): JSValue {
    return jsWrapperToJs(intoJsWrapper(this, ExpectDeferred));
  }

  static fromJs(value: JSValue): WrapperGuard<ExpectDeferred> | null {
    "use inline";
    return jsExpectDeferredFromJs(value);
  }
}

/** Each replay gets one promise further, so this caps how many promises a single matcher call can wait for. */
const EXPECT_DEFERRED_MAX_REPLAYS: u32 = 2000;

/** Hidden from stack traces. */
function privateFunction(function_: (a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue): JSValue {
  "use inline";
  return jsFunctionCreate("", function_, 0, new CreateJSFunctionOptions(ImplementationVisibility.Private, intrinsicDefault(), null));
}

export function onSettled(value: JSValue, deferred: JSValue): void {
  ExpectDeferred.runAgain(deferred);
}

export function pollOnce(callback: JSValue, check_: JSValue): JSValue {
  const value = callback.withCall(JSVALUE_UNDEFINED, []);
  const promise = Expect.promiseToAwait(value);
  if (promise !== null) return JSValue.taken(callInternal("ExpectDeferred__then", [anyPromiseAsValue(promise).given(), check_.given()]));
  return check_.withCall(JSVALUE_UNDEFINED, [value]);
}

export function checkPolled(expect: JSValue, call: JSValue, value: JSValue): JSValue {
  "use inline";
  capturedValueSetCached(expect, value);
  return call.withCall(JSVALUE_UNDEFINED, []);
}

/** Vitest rejects these too. A throw from the polled function is just retried, and a new snapshot passes on the first try. */
const NOT_POLLED: Lasting<Bytes[]> = [
  letters("toThrow"),
  letters("toThrowError"),
  letters("toMatchSnapshot"),
  letters("toMatchInlineSnapshot"),
  letters("toThrowErrorMatchingSnapshot"),
  letters("toThrowErrorMatchingInlineSnapshot"),
];

/** The `protoCaller` in expect.bind.ts. Inlined into the thunk of every matcher, it took 32 KB. */
export function callMatcher(
  self: Expect,
  thisValue: unknown,
  callee: JSValue,
  arguments_: Lasting<JSValue[]>,
  matcher: (a: MatcherCall, b: Lasting<JSValue[]>) => JSValue,
): JSValue {
  "use noinline";
  const call = MatcherCall.new(self, jsWrapperToJs(thisValue), callee, arguments_);
  return runMatcher(self, call, call2 => {
    const result = caught(() => matcher(call2, arguments_), ThrownJsError);
    bunVm().autoGarbageCollect();
    if (result instanceof ThrownJsError) throw result;
    return result;
  });
}

/** Every matcher runs through here. */
export function runMatcher(self: Expect, call: MatcherCall, matcher: (a: MatcherCall) => JSValue): JSValue {
  self.matcherRan = true;
  if (!flagsIsPlain(call.flags)) return callModifiedMatcher(self, call, matcher);
  const pass = Pass.ofMatcher();
  using entered = pass.enter();
  const result = caught(() => matcher(call), ThrownJsError);
  if (!(result instanceof ThrownJsError)) return result;
  return matcherFailed(self, call, result.error);
}

function matcherFailed(self: Expect, call: MatcherCall, error: JsError): JSValue {
  "use cold";
  if (error === JsError.Thrown) return matcherThrew(self, call);
  throw new ThrownJsError(error);
}

function callModifiedMatcher(self: Expect, call: MatcherCall, matcher: (a: MatcherCall) => JSValue): JSValue {
  "use noinline";
  const pass = Pass.ofMatcher();
  using entered = pass.enter();
  const flags = call.flags;
  let result: JSValue | ThrownJsError;
  if (flagsPromise_189(flags) !== ExpectPromise.None) {
    const result2 = caught(() => callMatcherOnPromise(self, call, matcher), ThrownJsError);
    result = result2;
  } else {
    let result2: JSValue | ThrownJsError;
    if (flagsPoll(flags)) {
      const result = caught(() => pollMatcher(self, call), ThrownJsError);
      result2 = result;
    } else {
      const result = caught(() => matcher(call), ThrownJsError);
      result2 = result;
    }
    if (result2 instanceof ThrownJsError && result2.error === JsError.Thrown) {
      const result3 = caught(() => matcherThrew(self, call), ThrownJsError);
      result = result3;
    } else {
      result = result2;
    }
  }
  if (result instanceof ThrownJsError && result.error === JsError.Thrown && flagsSoft(flags)) return failSoftly(self, pass, flags);
  const jsValue = result;
  if (jsValue instanceof ThrownJsError) throw jsValue;
  return jsValue;
}

/** For `expect.soft()`. Fails the test with the thrown error but lets it continue. Stays thrown if the test isn't known. */
function failSoftly(self: Expect, pass: Pinned<Pass>, flags: Flags): JSValue {
  const test = RunningEntry.of(self);
  if (test === null) throw new ThrownJsError(JsError.Thrown);
  const shared = test.buntest.link.to;
  const buntest = shared !== null ? Rc.another(shared) : null;
  if (buntest === null) throw new ThrownJsError(JsError.Thrown);
  using buntest2: Pinned<Rc<BunTest, BunTest>> = buntest;
  const sequence = test.sequence(buntest.it.value);
  if (sequence === null) throw new ThrownJsError(JsError.Thrown);
  if (jsGlobalObjectHasPendingTerminationException()) throw new ThrownJsError(JsError.Thrown);
  const exception = jsGlobalObjectTakeException(JsError.Thrown);
  const error = jsValueToError(exception) ?? exception;
  const thisValue = pass.replayed();
  const callSite = thisValue !== null ? callSiteGetCached(thisValue) : null;
  if (callSite !== null) unitTaken(callInternal("ExpectDeferred__continueStackAt", [error.given(), callSite.given()]));
  const maybeSkip = sequence.maybeSkip;
  buntest.it.value.onUncaughtException(error, false, test.entry);
  sequence.maybeSkip = maybeSkip;
  return flagsPromise_189(flags) === ExpectPromise.None ? JSVALUE_UNDEFINED : jsPromiseResolvedPromiseValue(JSVALUE_UNDEFINED);
}

function pollMatcher(self: Expect, call: MatcherCall): JSValue {
  self.incrementExpectCallCounter();
  const question = new Question(Asked.Poll, JSVALUE_UNDEFINED, JSVALUE_UNDEFINED);
  const polling = Pass.once(question, () => startPolling(self, call));
  const polling2 = jsValueAsAnyPromise(polling);
  if (polling2 === null) return JSVALUE_UNDEFINED;
  const unwrapped = anyPromiseUnwrap(polling2, UnwrapMode.MarkHandled);
  switch (unwrapped.kind) {
    case UnwrappedKind.Fulfilled:
      return jsPromiseResolvedPromiseValue(JSVALUE_UNDEFINED);
    case UnwrappedKind.Rejected: {
      const error = unwrapped.value;
      throw new ThrownJsError(jsGlobalObjectThrowValue(error));
    }
    case UnwrappedKind.Pending:
      throw new ThrownJsError(Pass.waitFor(polling2));
  }
}

function startPolling(self: Expect, call: MatcherCall): JSValue {
  const name = jsValueGetName(call.callee);
  if (NOT_POLLED.some(x => name.eqAscii(x))) {
    throw new ThrownJsError(
      jsGlobalObjectThrow(`expect.poll() does not support .${formatted(f => name.fmt2(f))}(). Use vi.waitFor() instead`),
    );
  }
  const function_ = capturedValueGetCached(call.this_) ?? JSVALUE_UNDEFINED;
  const times = resultValueGetCached(call.this_) ?? JSVALUE_UNDEFINED;
  const intervalMs = jsValueGetIndex(times, 0);
  const timeoutMs = jsValueGetIndex(times, 1);
  // `parent: None` keeps the attempts out of the assertion count. Only `call` is counted.
  const expect = expectToJs(new Expect(call.flags & FLAGS_NOT_MASK, /* matcherRan */ false, /* parent */ null, self.customLabel.clone()));
  const bind = (function2: JSValue, thisValue: JSValue, arguments_: Lasting<JSValue[]>): JSValue =>
    function2.withBind(thisValue, CoreString.EMPTY(), 0, arguments_);
  const attemptedCall = bind(call.callee, expect, call.arguments_);
  const check_ = bind(privateFunction(Bun__ExpectDeferred__checkPolled), JSVALUE_UNDEFINED, [expect, attemptedCall]);
  const attempt = bind(privateFunction(Bun__ExpectDeferred__pollOnce), JSVALUE_UNDEFINED, [function_, check_]);
  return ViWait.pollMatcher(attempt, intervalMs.toInt32() >>> 0, timeoutMs.toInt32() >>> 0, RunningEntry.of(self));
}

function callMatcherOnPromise(self: Expect, call: MatcherCall, matcher: (a: MatcherCall) => JSValue): JSValue {
  const thisValue = call.this_;
  const kept = resultValueGetCached(thisValue);
  const firstCall = kept === null;
  let received: JSValue;
  let returned: JSValue;
  let promise: JSObject | null;
  if (kept !== null) {
    promise = jsValueAsAnyPromise(kept);
  } else {
    received = capturedValueGetCached(thisValue) ?? JSVALUE_UNDEFINED;
    const promise2 = Expect.promiseToAwait(received);
    let promise3: JSObject | null;
    if (promise2 === null && jsValueIsCallable(received)) {
      returned = received.withCall(JSVALUE_UNDEFINED, []);
      promise3 = Expect.promiseToAwait(returned);
    } else {
      promise3 = promise2;
    }
    resultValueSetCached(thisValue, promise3 !== null ? anyPromiseAsValue(promise3) : JSVALUE_NULL);
    promise = promise3;
  }
  // bun:test checks a settled promise right away and throws, as it always has. Vitest always returns a promise.
  const alwaysDefer = firstCall && isVitest(self);
  let settled: Settled | ThrownAnyPromise;
  if (promise !== null && alwaysDefer) {
    settled = new ThrownAnyPromise(promise);
  } else {
    try {
      settled = settledOf(promise);
    } catch (e) {
      if (!(e instanceof ThrownAnyPromise)) throw e;
      settled = e;
    }
  }
  let jsValue: JSValue | ThrownJsError;
  if (settled instanceof ThrownAnyPromise) {
    const promise = settled.error;
    const deferred = ExpectDeferred.waiting();
    awaitedSetCached(deferred, anyPromiseAsValue(promise));
    const result2 = caught(() => ExpectDeferred.defer(deferred, call), ThrownJsError);
    jsValue = result2;
  } else {
    const settled2 = settled;
    const result2 = caught(
      () => matcher(new MatcherCall(call.expect, call.this_, call.callee, call.arguments_, call.flags, settled2)),
      ThrownJsError,
    );
    if (!(result2 instanceof ThrownJsError)) {
      jsValue = jsPromiseResolvedPromiseValue(JSVALUE_UNDEFINED);
    } else if (result2 instanceof ThrownJsError && result2.error === JsError.Thrown) {
      const result3 = caught(() => matcherThrew(self, call), ThrownJsError);
      jsValue = result3;
    } else {
      if (!(result2 instanceof ThrownJsError)) unreachable();
      const err = result2.error;
      jsValue = new ThrownJsError(err);
    }
  }
  if (firstCall) resultValueSetCached(thisValue, JSVALUE_ZERO);
  if (jsValue instanceof ThrownJsError) throw jsValue;
  return jsValue;
}

function matcherThrew(self: Expect, call: MatcherCall): JSValue {
  "use cold";
  const thrown = ExpectDeferred__takeThrown();
  if (thrown.isEmpty()) throw new ThrownJsError(JsError.Thrown);
  // The replay counts this call again.
  addToExpectCallCounter(self, -1);
  return ExpectDeferred.defer(thrown, call);
}

/** The deferred matcher's own Expect, so later chaining can't change its flags. */
function privateCopy(self: Expect, call: MatcherCall): JSValue {
  const parent = self.parent;
  const copy_ = expectToJs(
    new Expect(
      call.flags,
      /* matcherRan */ false,
      parent !== null ? parent.clone_2(refCountRcAssertValid_RefData2, refCountRcRef_RefData2) : null,
      self.customLabel.clone(),
    ),
  );
  const received = capturedValueGetCached(call.this_);
  if (received !== null) capturedValueSetCached(copy_, received);
  const promise = resultValueGetCached(call.this_);
  if (promise !== null) resultValueSetCached(copy_, promise);
  return copy_;
}

class ThrownAnyPromise {
  constructor(readonly error: JSObject) {}
}

"use on demand";
import { runScheduled } from "../../../threading/thread-pool.ts";
import { answers, giveUpBegun, holdsLong, isBegun, parseLongest } from "../../../bundler/thread-pool.ts";
import { atLeisure, glanceAtLoop } from "../../../../../rust/script.ts";
import { type Looking, finishWhatIsLeft, isLeaderWanted, isLookingUp, lingerInLook, mayParseLong } from "../../../../../rust/threads.ts";
import type { Any } from "../../../../../../bun/rust/script.ts";
import { Ref, USIZE_MAX, caught } from "../../../../../rust/core.ts";
import { numberClamp } from "../../../../../rust/formatting.ts";
import { saturatingMulU64, saturatingSubU64 } from "../../../../../rust/integers.ts";
import { positionFrom } from "../../../../../rust/lists.ts";
import { boxed, identityOf, serialIn } from "../../../../../rust/pointers.ts";
import { after, afterImmediates, attempt, callInternal, hasException, laterForAll, takeException } from "../../../../../rust/script.ts";
import { nanoseconds } from "../../../../../rust/system.ts";
import { hasWork } from "../../../../../rust/testing.ts";
import { beginToWait, isWorthWaiting, putOffCollector, recallCollector } from "../../../../../rust/threads.ts";
import { Vec, only, pinned } from "../../../../../rust/vec.ts";
import { Ordered, bitOf, mostThreads, u64 } from "dough";
import {
  BuildOwnerKind,
  Claims,
  PROGRESS,
  SHORT_PATIENCE,
  STATE,
  Seat,
  Stuck,
  TLS_WORKER,
  ThrownBundlerErrorError,
  countHeld,
  finish,
  forgetWorkers,
  holdBack,
  jsPtrAsPtr,
  releaseHeld,
  startNext,
} from "../../../../ahead.ts";
import type { BuildResult, BundleV2 } from "../../../../bundler/bundle-v2.ts";
import type { Transpiler } from "../../../../bundler/transpiler.ts";
import { dropBundleV2 } from "../../../../common/members.ts";
import { concurrentTaskCreateBoxed } from "../../../../event-loop/concurrent-task.ts";
import { VecDeque } from "../../../alloc/collections/vec-deque.ts";
import { release } from "../../../bundler/bundle-v2/bv2-impl/api.ts";
import { type AnyEventLoop, AnyEventLoopKind, anyEventLoopTick } from "../../../event-loop/any-event-loop.ts";
import { jsValueAny } from "../../../jsc/js-value.ts";
import { ticketPost } from "../../../jsc/vm-handle.ts";
import { DONE } from "./compile-ahead-of-time.ts";
import { LocalKey, LocalKey2 } from "../../../std/thread/local.ts";
import type { Instant } from "../../../std/time.ts";
import { Loop } from "../../../uws-sys/loop-.ts";
import type { QueuedBuild, State } from "../../../../runtime/api/bundle-thread.ts";
import type { BundleJs, JSBundleCompletionTask } from "../../../../runtime/api/js-bundle-completion-task.ts";
import { type GuardedBy, GuardedBy2 } from "../../../../threading/guarded.ts";

const IS_DUE_AT_FIRST: boolean = false;

let IS_DUE_HERE: PerThread<Pinned<LocalKey<boolean>> | null> = null;
function IS_DUE(): Pinned<LocalKey<boolean>> {
  return (IS_DUE_HERE ??= pinned(new LocalKey<boolean>(IS_DUE_AT_FIRST)));
}

const IS_PATIENT_AT_FIRST: boolean = false;

let IS_PATIENT_HERE: PerThread<Pinned<LocalKey<boolean>> | null> = null;
function IS_PATIENT(): Pinned<LocalKey<boolean>> {
  return (IS_PATIENT_HERE ??= pinned(new LocalKey<boolean>(IS_PATIENT_AT_FIRST)));
}

const LOOKS_AT_FIRST: u32 = 0;

let LOOKS_HERE: PerThread<Pinned<LocalKey<u32>> | null> = null;
function LOOKS(): Pinned<LocalKey<u32>> {
  return (LOOKS_HERE ??= pinned(new LocalKey<u32>(LOOKS_AT_FIRST)));
}

let WAITING_HERE: PerThread<Pinned<LocalKey2<Pinned<Vec<Pinned<Working>>>>> | null> = null;
function WAITING(): Pinned<LocalKey2<Pinned<Vec<Pinned<Working>>>>> {
  return (WAITING_HERE ??= pinned(new LocalKey2<Pinned<Vec<Pinned<Working>>>>(WAITING_AT_FIRST().moved())));
}

function WAITING_AT_FIRST(): Pinned<Vec<Pinned<Working>>> {
  return new Vec<Pinned<Working>>();
}

class Working implements Value {
  constructor(
    public task: Pinned<JSBundleCompletionTask> | null,
    readonly ticket: true | null,
    readonly seat: Pinned<Seat>,
    readonly transpiler: Gc<Ref<Transpiler | null>> | null,
    public bundle: BundleV2 | null,
    readonly began: number,
  ) {}

  dropSelf(this: Pinned<Working>): void {
    const bundle = this.bundle;
    if (bundle !== null) dropBundleV2(bundle);
  }

  /** The rest of `JSBundleCompletionTask.run`. Whether it is done */
  advance(this: Pinned<Working>, generation: u16 | null): boolean {
    const task = this.task!;
    if (generation !== null) {
      let bundle: BundleV2 | ThrownBundlerErrorError;
      try {
        const to = this.transpiler!;
        bundle = this.task!.build(to, this.seat, generation);
      } catch (e) {
        if (!(e instanceof ThrownBundlerErrorError)) throw e;
        bundle = e;
      }
      if (!(bundle instanceof ThrownBundlerErrorError)) {
        const old = this.bundle;
        if (old !== null) dropBundleV2(old);
        this.bundle = bundle;
      } else {
        const err = bundle.error;
        let buildResult: Pinned<BuildResult> | ThrownBundlerErrorError;
        try {
          const localkey = DONE();
          const old = localkey.value;
          localkey.value = null;
          if (old === null) throw new ThrownBundlerErrorError(err);
          buildResult = old;
        } catch (e) {
          if (!(e instanceof ThrownBundlerErrorError)) throw e;
          buildResult = e;
        }
        task.result = buildResult;
      }
    }
    const bundle = this.bundle;
    if (bundle !== null) {
      holdBack(bundle.graph.pool, generation === null);
      const isParsed = parseWhatIsThere(bundle);
      holdBack(null, false);
      if (!isParsed) return false;
      task.result = caught((): Pinned<BuildResult> => bundle.finishFromJs(), ThrownBundlerErrorError);
      forgetWorkers(bundle.graph.pool);
    }
    const old = this.bundle;
    if (old !== null) dropBundleV2(old);
    this.bundle = null;
    const plugins = task.plugins;
    let x: true | null;
    if (plugins !== null) {
      release(plugins);
      x = true;
    } else {
      x = null;
    }
    forgetWorker();
    task.log.lineColumnTracker = null;
    const declarations = task.declarations;
    task.declarations = null;
    if (declarations !== null) task.addDeclarations(declarations);
    ticketPost(concurrentTaskCreateBoxed(this.task!));
    return true;
  }

  goOn(this: Pinned<Working>, generation: u16 | null, hasFailed: boolean = false): void {
    let workingLives = true;
    try {
      const owner = jsPtrAsPtr(this.task!.js)!.owner;
      const promise = owner.kind === BuildOwnerKind.Promise ? jsValueAny(owner.promise.value()) : null;
      let isDone: boolean = true;
      if (!hasFailed) attempt((): void => void (isDone = this.advance(generation)));
      if (hasException()) {
        const error = takeException();
        if (promise !== null) {
          const promise2 = promise as Any;
          callInternal("JSC__JSPromise__reject", [promise2, error]);
        } else {
          callInternal("report", [error]);
        }
      }
      const left = this.bundle;
      if (isDone) {
        if (left !== null) giveUpBegun(left.graph.pool.generation, false);
        Loop.get().unref();
        finish(this.seat).drop();
        recallCollector(this.began);
      } else {
        this.seat.waitBegins();
        const localkey = LOOKS();
        beginToWait(localkey.value);
        const localkey2 = WAITING();
        const all = localkey2.value;
        workingLives = false;
        all.push(this);
        if (left !== null && mayParseLong() && holdsLong(left.graph.pool.generation)) beginLong(this.seat, left);
      }
      const made = STATE.lock();
      let x: true | null;
      try {
        x = findThreadForNext(made.unsynchronizedValue);
      } finally {
        made.drop();
      }
      lookAtAnswers();
      return;
    } finally {
      if (workingLives) this.dropSelf();
    }
  }
}

/** It would keep all of its bundle. */
export function forgetWorker(): void {
  "use inline";
  const mine = TLS_WORKER();
  mine.value = [0n, null];
}

function tasksOf(bundle: BundleV2): AnyEventLoop {
  return bundle.loop!.value;
}

function hasTasks(bundle: BundleV2): boolean {
  const tasks = tasksOf(bundle);
  return !(tasks.kind === AnyEventLoopKind.Mini && !tasks.value.hasTasks());
}

/** `waitForParse`, but for the wait. Whether it is done */
function parseWhatIsThere(bundle: BundleV2): boolean {
  const graph = bundle.graph, pool = graph.pool.generation;
  const mayLead = mostThreads() > 1 && bundle.framework === null && !bundle.transpiler.resolver.usePackageManager();
  while (!bundle.isDone()) {
    const held = countHeld(graph.pool), all = held + bitOf(isBegun(pool));
    const isIdle = !hasTasks(bundle) && !isLeaderWanted();
    if (isIdle && (graph.pluginRequests + all) >>> 0 === (graph.pendingItems + graph.deferredPending) >>> 0) {
      if (all === 0 || hasAsked(bundle)) return false;
      releaseHeld(pool, USIZE_MAX);
      if (!isLookingUp()) giveUpBegun(pool, true);
    }
    const goesBack = isBegun(pool) && isLookingUp();
    if (goesBack && !hasTasks(bundle)) return false;
    answers.areLed = mayLead && (goesBack || countAnswers(bundle) >= 16);
    try {
      anyEventLoopTick(tasksOf(bundle), bundle);
    } finally {
      answers.areLed = false;
    }
  }
  return true;
}

function start(): void {
  const state = STATE.lock();
  let stateLives = true;
  try {
    if (state.unsynchronizedValue.nextIndex() === null || state.unsynchronizedValue.turn.all.length !== state.unsynchronizedValue.turn.head)
      return;
    state.unsynchronizedValue.idleThreads = 1;
    const loops: [Lasting<boolean[]>, Lasting<(Pinned<Loop> | null)[]>, Lasting<u32[]>] = [only(false), only(null), only(0)];
    const cancelled = only(loops[0][0]);
    const answersOnTheWay = only<u32>(loops[2][0]);
    const seat = pinned(new Seat(cancelled[0], GuardedBy2.new<u32>(0).moved(), answersOnTheWay[0]));
    stateLives = false;
    const [next, generation]: [Pinned<QueuedBuild>, u16] = startNext(seat, state);
    const state2 = STATE.lock();
    let state2Lives = true;
    try {
      if (state2.unsynchronizedValue.queue.all.length === state2.unsynchronizedValue.queue.head)
        state2.unsynchronizedValue.queue.become(VecDeque.default<Pinned<QueuedBuild>>());
      state2Lives = false;
      state2.drop();
      const task: Pinned<JSBundleCompletionTask> | null = next.task;
      const ticket: true | null = true;
      Loop.get().ref();
      new Working(task, ticket, seat, boxed(null), /* bundle */ null, /* began */ putOffCollector()).goOn(generation);
      return;
    } finally {
      if (state2Lives) state2.drop();
    }
  } finally {
    if (stateLives) state.drop();
  }
}

export function lookAtAnswers(): void {
  const looks = LOOKS();
  const localkey = LOOKS();
  looks.value = (localkey.value + 1) >>> 0;
  const localkey2 = WAITING();
  if (localkey2.value.length !== 0) {
    const localkey = IS_DUE();
    const old = localkey.value;
    localkey.value = true;
    if (!old) {
      laterForAll(() => {
        const localkey = IS_DUE();
        localkey.value = false;
        const localkey2 = LOOKS();
        takeAnswers(isWorthWaiting(localkey2.value));
      });
    }
  }
}

function countAnswers(bundle: BundleV2): usize {
  "use inline";
  const tasks = tasksOf(bundle);
  if (tasks.kind === AnyEventLoopKind.Mini) return tasks.value.tickConcurrent();
  return USIZE_MAX;
}

function countQuestions(bundle: BundleV2): usize {
  "use inline";
  return Math.max(Math.max(bundle.graph.pluginRequests - bundle.graph.deferredPending, 0), 1);
}

/** No script runs while threads parse, and it takes long to call them together. */
function takeAnswers(wantsAll: boolean): void {
  if (isLongDue) return;
  const least = (it: BundleV2): usize => {
    if (wantsAll) return countQuestions(it);
    return bitOf(countHeld(it.graph.pool) === 0);
  };
  const isWanted = (it: Pinned<Working>): boolean => {
    if (Ordered.load(it.seat.cancelledAt, 0)) return true;
    const bundle = it.bundle;
    return bundle !== null && (countAnswers(bundle) >= least(bundle) || waitsForBegun(bundle));
  };
  if (goOnWith(isWanted, After.Answers) || !wantsAll) return;
  const isPatient = IS_PATIENT(), was = isPatient.value;
  isPatient.value = true;
  if (!was) waitForMore();
}

const enum After {
  Answers,
  Parsing,
  Failure,
}

function findWaiting(isWanted: (it: Pinned<Working>) => boolean): usize | null {
  const workings = WAITING().value.all(), at = positionFrom(0, workings.length, i => isWanted(workings[i]));
  if (at === null) return null;
  using state = STATE.lock();
  return state.unsynchronizedValue.turn.all.length === state.unsynchronizedValue.turn.head ? at : null;
}

/** Whether there has been one */
function goOnWith(isWanted: (it: Pinned<Working>) => boolean, after: After): boolean {
  const at = findWaiting(isWanted), all = WAITING().value;
  if (at === null) return false;
  const it = all.remove(at), bundle = it.bundle;
  if (all.length === 0) all.become(pinned(new Vec<Pinned<Working>>()));
  it.seat.waitEnds();
  if (after === After.Answers && bundle !== null && countAnswers(bundle) < countQuestions(bundle))
    releaseHeld(bundle.graph.pool.generation, USIZE_MAX);
  it.goOn(null, after === After.Failure);
  return true;
}

function hasAsked(bundle: BundleV2): boolean {
  return bundle.graph.pluginRequests > bundle.graph.deferredPending;
}

/** For nothing else, and who has begun is kept */
function waitsForBegun(bundle: BundleV2): boolean {
  return isBegun(bundle.graph.pool.generation) && !isLookingUp() && !hasAsked(bundle);
}

let isLongDue = false;

function beginLong(seat: Pinned<Seat>, bundle: BundleV2): void {
  isLongDue = true;
  atLeisure((): void => {
    isLongDue = false;
    lookAtAnswers();
    parseMeanwhile(seat, bundle);
  });
}

/** The time that it takes is not lost for the scripts, nor for what comes of their answers. */
function parseMeanwhile(seat: Pinned<Seat>, bundle: BundleV2): void {
  const pool = bundle.graph.pool;
  if (!mayParseLong() || !hasAsked(bundle) || findWaiting(it => it.seat === seat) === null) return;
  const look = (at: Looking): f64 => {
    const mine = TLS_WORKER(), worker = mine.value;
    holdBack(null, false);
    forgetWorker();
    finishWhatIsLeft();
    glanceAtLoop((): void => {
      lingerInLook();
      laterForAll((): void => runScheduled());
      lookAtAnswers();
    });
    if (!hasAsked(bundle) && countHeld(pool) > 0) goOnWith(it => it.seat === seat, After.Parsing);
    mine.value = worker;
    holdBack(pool, true);
    return hasAsked(bundle) ? 0.03 : 1;
  };
  let hasParsed = true;
  holdBack(pool, true);
  attempt((): void => void (hasParsed = parseLongest(pool.generation, look)));
  holdBack(null, false);
  if (!hasParsed || goOnWith(it => it.seat === seat, hasException() ? After.Failure : After.Parsing)) return;
  forgetWorker();
  if (hasException()) callInternal("report", [takeException()]);
}

function waitForMore(): void {
  const localkey = LOOKS();
  const known = localkey.value;
  after(1, () => {
    const localkey = LOOKS();
    if (localkey.value !== known) {
      const localkey2 = LOOKS();
      if (isWorthWaiting(localkey2.value)) {
        waitForMore();
        return;
      }
    }
    const localkey2 = IS_PATIENT();
    localkey2.value = false;
    takeAnswers(false);
  });
}

export function cancelIfStarted(js: Pinned<BundleJs>): void {
  const jsAddr = serialIn(js.serial);
  {
    using made = STATE.lock();
    for (const item of made.unsynchronizedValue.started.all()) {
      if (item.jsAddr !== jsAddr) continue;
      Ordered.store(item.seat.cancelledAt, 0, true);
    }
  }
  lookAtAnswers();
}

/** A round of `watch` */
function watchAfter(progress: u64, quietSince: Instant): void {
  after(numberClamp(+((Number(saturatingSubU64(nanoseconds(true), quietSince)) / 1000000000) * 250), +2, +50), () => {
    using state = STATE.lock();
    state.unsynchronizedValue.hasWatcher = state.unsynchronizedValue.queue.all.length !== state.unsynchronizedValue.queue.head;
    if (!state.unsynchronizedValue.hasWatcher) return;
    const progressNow = Ordered.load(PROGRESS, 0);
    if (progressNow !== progress || !state.unsynchronizedValue.doStartedWait() || state.unsynchronizedValue.areStartedStuck !== Stuck.No) {
      watchAfter(progressNow, nanoseconds(true));
      return;
    }
    const quietFor = saturatingSubU64(nanoseconds(true), quietSince);
    const started = state.unsynchronizedValue.started.length;
    Loop.get().subActive(started);
    const isIdle = !hasWork() && !isLookingUp();
    Loop.get().addActive(started);
    if (state.unsynchronizedValue.likeliestWaitedFor() !== null) {
      if (isIdle) {
        state.unsynchronizedValue.areStartedStuck = Stuck.Yes;
      } else if (quietFor >= saturatingMulU64(SHORT_PATIENCE, u64(started))) {
        const impatient =
          state.unsynchronizedValue.started.all().find(item => {
            const patience = item.order.patience;
            return patience !== null && quietFor >= patience;
          }) ?? null;
        if (impatient !== null) {
          impatient.order = impatient.order.withPatience(SHORT_PATIENCE);
          state.unsynchronizedValue.areStartedStuck = Stuck.Maybe;
        }
      }
    }
    findThreadForNext(state.unsynchronizedValue);
    watchAfter(progress, quietSince);
    return;
  });
}

export function findThreadForNext(it: Pinned<State>): true | null {
  "use inline";
  if (it.nextIndex() !== null) {
    afterImmediates(() => {
      start();
    });
  }
  return true;
}

export function ensureWatcher(it: Pinned<State>): void {
  if (!it.hasWatcher && it.turn.all.length === it.turn.head && it.started.length !== 0 && it.queue.all.length !== it.queue.head) {
    it.hasWatcher = true;
    watchAfter(Ordered.load(PROGRESS, 0), nanoseconds(true));
  }
}

export function ClaimsOf(task: Pinned<JSBundleCompletionTask>): Claims {
  "use inline";
  const plugins = task.plugins;
  const pluginsAddr = plugins !== null ? identityOf(plugins as Any) : null;
  return new Claims(pluginsAddr, task.config.check_ || task.config.dts, false);
}

export function takeTurn(it: Pinned<Seat>, state: Pinned<GuardedBy<Pinned<State>, never>>): void {
  "use inline";
  try {
    const value = it.addr();
    state.unsynchronizedValue.turn.all.push(value);
    return;
  } finally {
    state.drop();
  }
}

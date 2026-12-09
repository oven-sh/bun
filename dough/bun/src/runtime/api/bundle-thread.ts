"use on demand";
import { Ref, orderOf } from "../../../rust/core.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { saturatingAddU16, saturatingMulU64 } from "../../../rust/integers.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { serialIn } from "../../../rust/pointers.ts";
import { Vec, only, pinned } from "../../../rust/vec.ts";
import { Ordered, u64, wrapU64 } from "dough";
import { Turn } from "../../bundler/bundle-v2.ts";
import { jsPtrAsPtr } from "../../jsc/job.ts";
import type { VirtualMachine } from "../../jsc/virtual-machine.ts";
import { VecDeque } from "../../model/alloc/collections/vec-deque.ts";
import { Iter } from "../../model/alloc/collections/vec-deque/iter.ts";
import { Display } from "../../model/core/fmt.ts";
import type { Duration } from "../../model/core/time.ts";
import { ClaimsOf, ensureWatcher, findThreadForNext, takeTurn } from "../../model/runtime/api/js-bundle-completion-task/bundle-thread.ts";
import { type BundleJs, JSBundleCompletionTask } from "./js-bundle-completion-task.ts";
import { Condition } from "../../threading/condition.ts";
import { GuardedBy, type GuardedBy2 } from "../../threading/guarded.ts";

class ErrorAsDisplay extends Display {
  constructor(readonly it: true) {
    super();
  }

  fmt(a: Formatter): true | null {
    a.pad(String(this.it));
    return true;
  }
}

export class SeatAsTurn extends Turn {
  constructor(readonly it: Pinned<Seat>) {
    super();
  }

  waitBegins(): void {
    this.it.waitBegins();
  }

  waitEnds(): void {
    this.it.waitEnds();
  }

  answerSent(): void {
    this.it.answerSent();
  }

  answerTaken(): void {
    this.it.answerTaken();
  }
}

/** How long the plugins may be silent if a build is likely to be ahead of one that it needs. Per started build. */
export const SHORT_PATIENCE: Duration = saturatingMulU64(100n, 0xf4240n);

/** The same if that is less likely, the first time. */
const LONG_PATIENCE: Duration = saturatingMulU64(1n, 0x3b9aca00n);

class Order implements Value {
  constructor(
    /** When it was first parked, or else queued. */
    readonly call: u64,
    readonly queued: u64,
    /** `null` if all that it can have waited for is ahead of it. */
    readonly patience: Duration | null,
  ) {}

  withPatience(value: Duration | null): Order {
    "use inline";
    return new Order(this.call, this.queued, value);
  }
}

export class QueuedBuild implements Value {
  constructor(
    public task: Pinned<JSBundleCompletionTask>,
    public order: Order,
  ) {}
}

/** What a build can't share with another one that has started. */
export class Claims implements Value {
  constructor(
    /** `.defer()` waits for the only build of its plugins. */
    readonly pluginsAddr: usize | null,
    readonly usesChecker: boolean,
    /** The checker has state of the process, and `compile.aot` asks its plugins from inside it. */
    readonly waitsInChecker: boolean,
  ) {}

  canOverlap(other: Claims): boolean {
    "use inline";
    return (
      (this.pluginsAddr === null || this.pluginsAddr !== other.pluginsAddr) &&
      !(this.waitsInChecker && other.usesChecker) &&
      !(other.waitsInChecker && this.usesChecker)
    );
  }
}

/** A thread's, for the build it runs. */
export class Seat implements Value {
  readonly serial: Inline<Lasting<usize[]>, 1> = [0];

  readonly cancelledAt: Inline<Lasting<boolean[]>, 1>;

  get cancelled(): boolean {
    return this.cancelledAt[0];
  }

  set cancelled(x: boolean) {
    this.cancelledAt[0] = x;
  }

  readonly answersOnTheWayAt: Inline<Lasting<u32[]>, 1>;

  get answersOnTheWay(): u32 {
    return this.answersOnTheWayAt[0];
  }

  set answersOnTheWay(x: u32) {
    this.answersOnTheWayAt[0] = x;
  }

  constructor(
    /** Written under `STATE`'s lock. */
    cancelled: boolean,
    /**
     * How many threads of the build wait for its plugins. Locked before `STATE`.
     * `compile.aot` has several, and has no turn while one of them waits.
     */
    readonly waits: Inline<Pinned<GuardedBy2<u32>>>,
    answersOnTheWay: u32,
  ) {
    this.cancelledAt = [cancelled];
    this.answersOnTheWayAt = [answersOnTheWay];
  }

  addr(this: Pinned<Seat>): usize {
    return serialIn(this.serial);
  }

  giveUpTurn(this: Pinned<Seat>, state: Pinned<State>): void {
    state.turn.retain(given => given !== this.addr());
    const old = Ordered.add(PROGRESS, 0, 1n);
    if (state.turn.all.length !== state.turn.head) TURN.broadcast();
  }

  waitBegins(this: Pinned<Seat>): void {
    using waits = this.waits.lock();
    waits.unsynchronizedValue = (waits.unsynchronizedValue + 1) >>> 0;
    if (waits.unsynchronizedValue === 1) {
      using state = STATE.lock();
      this.giveUpTurn(state.unsynchronizedValue);
      ensureWatcher(state.unsynchronizedValue);
    }
  }

  waitEnds(this: Pinned<Seat>): void {
    using waits = this.waits.lock();
    waits.unsynchronizedValue = (waits.unsynchronizedValue - 1) >>> 0;
    if (waits.unsynchronizedValue === 0) takeTurn(this, STATE.lock());
  }

  answerSent(this: Pinned<Seat>): void {
    "use inline";
    const old = Ordered.add(this.answersOnTheWayAt, 0, 1);
    const oldAdd = Ordered.add(PROGRESS, 0, 1n);
  }

  answerTaken(this: Pinned<Seat>): void {
    const old = Ordered.sub(this.answersOnTheWayAt, 0, 1);
  }
}

export const enum Stuck {
  No,
  Maybe,
  Yes,
}

export class Started implements Value {
  constructor(
    /** The address of its `BundleJs`. */
    public jsAddr: usize,
    readonly seat: Pinned<Seat>,
    readonly claims: Claims,
    public order: Order,
  ) {}
}

export class State implements Value {
  constructor(
    /** The `Bun.build()` calls that wait for `setup()`. */
    readonly parked: Inline<Pinned<Vec<u64>>>,
    /** For `Order`. */
    public clock: u64,
    readonly queue: Inline<Pinned<VecDeque<Pinned<QueuedBuild>>>>,
    readonly started: Inline<Pinned<Vec<Pinned<Started>>>>,
    /** Addresses of `Seat`s. The first has the turn, the others wait for it. */
    readonly turn: Inline<Pinned<VecDeque<usize>>>,
    public idleThreads: u32,
    public hasWatcher: boolean,
    public areStartedStuck: Stuck,
    /** The resolver of a build rereads a directory whose listing has another generation. The runtime's have 0. */
    public generation: u16,
  ) {}

  moved(): State {
    return new State(
      this.parked.moved(),
      this.clock,
      this.queue.moved(),
      this.started.moved(),
      this.turn.moved(),
      this.idleThreads,
      this.hasWatcher,
      this.areStartedStuck,
      this.generation,
    );
  }

  nextIndex(this: Pinned<State>): usize | null {
    if (this.started.length === 0) return this.queue.all.length !== this.queue.head ? 0 : null;
    const x = this.areStartedStuck !== Stuck.No ? this.likeliestWaitedFor() : undefined;
    if (x === undefined) return null;
    return x;
  }

  likeliestWaitedFor(this: Pinned<State>): usize | null {
    const canStart = (queued: Pinned<QueuedBuild>): boolean => {
      const claims = ClaimsOf(queued.task);
      return this.started.all().every(x => x.claims.canOverlap(claims));
    };
    const wasOvertaken = (queued: Pinned<QueuedBuild>): boolean => {
      const order = queued.order;
      // In a deadlock, a nested build is rightly ahead of those that were queued before.
      return this.started
        .all()
        .some(x => order.call < x.order.call && (order.queued > x.order.queued || this.areStartedStuck === Stuck.Maybe));
    };
    const ref: Gc<Ref<Iter<Pinned<QueuedBuild>>>> = new Ref<Iter<Pinned<QueuedBuild>>>(
      new Iter<Pinned<QueuedBuild>>(this.queue.all.all(), this.queue.head),
    );
    let found: usize | null = null;
    let count = 0;
    for (;;) {
      ref.value = ref.value.withAt(ref.value.at + 1);
      const at = ref.value.at - 1;
      if (at >= ref.value.all.length) break;
      const queued = ref.value.all[at];
      if (wasOvertaken(queued) && canStart(queued)) {
        found = count;
        break;
      }
      count++;
    }
    if (found !== null) return found;
    const ref2: Gc<Ref<Iter<Pinned<QueuedBuild>>>> = new Ref<Iter<Pinned<QueuedBuild>>>(
      new Iter<Pinned<QueuedBuild>>(this.queue.all.all(), this.queue.head),
    );
    const all = pinned(new Vec<Pinned<QueuedBuild>>());
    for (;;) {
      ref2.value = ref2.value.withAt(ref2.value.at + 1);
      const at = ref2.value.at - 1;
      if (at >= ref2.value.all.length) break;
      all.push(ref2.value.all[at]);
    }
    const queuedBuilds = all.all();
    const queuedBuildsCount = queuedBuilds.length;
    let found2: usize | null = null;
    for (let item = queuedBuildsCount - 1; item >= 0; item--) {
      if (canStart(queuedBuilds[item])) {
        found2 = item;
        break;
      }
    }
    return found2;
  }

  takeNext(this: Pinned<State>): Pinned<QueuedBuild> | null {
    const index = this.nextIndex();
    this.areStartedStuck = Stuck.No;
    if (index === null) return null;
    const next = index < this.queue.all.length - this.queue.head ? this.queue.all.remove(this.queue.head + index) : null;
    if (next === null) return null;
    if (index !== 0 && next.order.patience === null) next.order = next.order.withPatience(LONG_PATIENCE);
    return next;
  }

  tickClock(this: Pinned<State>): u64 {
    "use inline";
    this.clock = wrapU64(this.clock + 1n);
    return this.clock;
  }

  doStartedWait(this: Pinned<State>): boolean {
    let holds = this.turn.all.length === this.turn.head;
    if (holds) {
      holds = this.started.all().every(x => {
        return Ordered.load(x.seat.answersOnTheWayAt, 0) === 0;
      });
    }
    return holds;
  }
}

export const STATE: Pinned<GuardedBy<Pinned<State>, never>> = GuardedBy.new<Pinned<State>, never>(
  pinned(
    new State(
      /* parked */ new Vec<u64>(),
      /* clock */ 0n,
      VecDeque.default<Pinned<QueuedBuild>>(),
      new Vec<Pinned<Started>>(),
      /* turn */ VecDeque.default<usize>(),
      /* idleThreads */ 0,
      /* hasWatcher */ false,
      Stuck.No,
      /* generation */ 0,
    ),
  ),
);

const IDLE: Condition = Condition.new();
const WATCH: Condition = Condition.new();
const TURN: Condition = Condition.new();

/** Counts the answers of plugins, and how often the turn was given up. */
export const PROGRESS: Lasting<u64[]> = only<u64>(0n);

function failNext(state: Pinned<GuardedBy<Pinned<State>, never>>, err: Display): void {
  let stateLives = true;
  try {
    if (state.unsynchronizedValue.areStartedStuck === Stuck.Maybe) state.unsynchronizedValue.areStartedStuck = Stuck.No as Stuck;
    const failed = pinned(new Vec<Pinned<QueuedBuild>>());
    while (state.unsynchronizedValue.idleThreads === 0) {
      const next = state.unsynchronizedValue.takeNext();
      if (next === null) break;
      failed.push(next);
    }
    const old = Ordered.add(PROGRESS, 0, 1n);
    stateLives = false;
    state.drop();
    for (const item of failed.all()) JSBundleCompletionTask.failToStart(item.task, err);
    return;
  } finally {
    if (stateLives) state.drop();
  }
}

/** Returns the number of the call. */
export function park(): u64 {
  using state = STATE.lock();
  const call = state.unsynchronizedValue.tickClock();
  state.unsynchronizedValue.parked.push(call);
  return call;
}

export function unpark(call: u64): void {
  using state = STATE.lock();
  const all = state.unsynchronizedValue.parked.all();
  const index = positionFrom(0, all.length, i => all[i] === call);
  if (index !== null) state.unsynchronizedValue.parked.swapRemoveNumber(index);
}

export function enqueue(task: Pinned<JSBundleCompletionTask>, vm: VirtualMachine, call: u64 | null): void {
  const state = STATE.lock();
  let stateLives = true;
  try {
    const queued = state.unsynchronizedValue.tickClock();
    const call2 = call ?? queued;
    const all = state.unsynchronizedValue.parked.all();
    let best: u64 | null = null;
    let top: u64 | null = null;
    for (const item of all) {
      const duration = item < call2 ? SHORT_PATIENCE : LONG_PATIENCE;
      if (top === null || orderOf(duration, top) < 0) {
        best = duration;
        top = duration;
      }
    }
    state.unsynchronizedValue.queue.all.push(new QueuedBuild(task, new Order(call2, queued, best)));
    ensureWatcher(state.unsynchronizedValue);
    WATCH.signal();
    const err = findThreadForNext(state.unsynchronizedValue);
    if (err === null) {
      stateLives = false;
      failNext(state, new ErrorAsDisplay(true));
      return;
    }
    return;
  } finally {
    if (stateLives) state.drop();
  }
}

export function takeUnstarted(js: Pinned<BundleJs> | null): Pinned<QueuedBuild> | null {
  using state = STATE.lock();
  const ref: Gc<Ref<Iter<Pinned<QueuedBuild>>>> = new Ref<Iter<Pinned<QueuedBuild>>>(
    new Iter<Pinned<QueuedBuild>>(state.unsynchronizedValue.queue.all.all(), state.unsynchronizedValue.queue.head),
  );
  const all = pinned(new Vec<Pinned<QueuedBuild>>());
  for (;;) {
    ref.value = ref.value.withAt(ref.value.at + 1);
    const at = ref.value.at - 1;
    if (at >= ref.value.all.length) break;
    all.push(ref.value.all[at]);
  }
  const queuedBuilds = all.all();
  const count = queuedBuilds.length;
  let index: usize | null = null;
  for (let item = count - 1; item >= 0; item--) {
    if (jsPtrAsPtr(queuedBuilds[item].task.js) === js) {
      index = item;
      break;
    }
  }
  if (index === null) return null;
  return index < state.unsynchronizedValue.queue.all.length - state.unsynchronizedValue.queue.head
    ? state.unsynchronizedValue.queue.all.remove(state.unsynchronizedValue.queue.head + index)
    : null;
}

/** Blocks until this idle thread has a build, and the build has the turn or is cancelled. */
export function startNext(seat: Pinned<Seat>, state: Pinned<GuardedBy<Pinned<State>, never>>): [Pinned<QueuedBuild>, u16] {
  let stateLives = true;
  try {
    let next: Pinned<QueuedBuild>;
    for (;;) {
      const stateNext = state.unsynchronizedValue.takeNext();
      if (stateNext !== null) {
        next = stateNext;
        break;
      }
      IDLE.waitGuarded(state);
    }
    state.unsynchronizedValue.idleThreads = (state.unsynchronizedValue.idleThreads - 1) >>> 0;
    const ptr = jsPtrAsPtr(next.task.js)!;
    state.unsynchronizedValue.started.push(new Started(/* jsAddr */ serialIn(ptr.serial), seat, ClaimsOf(next.task), next.order));
    Ordered.store(seat.cancelledAt, 0, false);
    state.unsynchronizedValue.generation = saturatingAddU16(state.unsynchronizedValue.generation, 1);
    const generation = state.unsynchronizedValue.generation;
    stateLives = false;
    takeTurn(seat, state);
    return [next, generation];
  } finally {
    if (stateLives) state.drop();
  }
}

export function finish(seat: Pinned<Seat>): Pinned<GuardedBy<Pinned<State>, never>> {
  const state = STATE.lock();
  let stateLives = true;
  try {
    state.unsynchronizedValue.started.retain(it => it.seat !== seat);
    seat.giveUpTurn(state.unsynchronizedValue);
    state.unsynchronizedValue.idleThreads = (state.unsynchronizedValue.idleThreads + 1) >>> 0;
    ensureWatcher(state.unsynchronizedValue);
    stateLives = false;
    return state;
  } finally {
    if (stateLives) state.drop();
  }
}

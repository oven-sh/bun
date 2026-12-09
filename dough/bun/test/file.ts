"use dough";
"use on demand";
// Runs the `describe` callbacks of a file, and then its tests.
import { testFile } from "../../engine/host/graphs.ts";
import * as E from "../../engine/index.ts";
import { JSObject, JSPromise, State } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { builtin } from "../../engine/host/builtins.ts";
import { printThrown } from "../../engine/host/console.ts";
import { settle } from "../../engine/host/loop.ts";
import { newError } from "../../engine/host/system.ts";
import { willRunTest } from "./mock.ts";
import { BOLD, DIM, dim, RED, RESET, say } from "./output.ts";
import { Group, Order, Result, Sequence, Step } from "./order.ts";
import { beforePrinting, reportCompleted, summary } from "./reporter.ts";
import { Mode, Only, outermost, PLAIN, Scope, settings } from "./tree.ts";

export { newError };

export const enum Phase {
  Collection,
  Execution,
  Done,
}

/** Where a file was in its work. */
export class Place {
  private readonly attempt: int;
  constructor(
    readonly file: TestFile | null,
    /** To which it goes back after a `describe` callback. */
    readonly scope: Scope | null,
    readonly group: Group | null,
    /** Null if several are running, and it is not known which. */
    readonly sequence: Sequence | null,
    readonly step: Step | null,
  ) {
    this.attempt = sequence?.attempt ?? 0;
  }

  /** Null if that is over. */
  running(): Sequence | null {
    const s = this.sequence;
    return s !== null && this.file === current.file && this.group === this.file!.group && s.attempt === this.attempt && s.active === this.step ? s : null;
  }
}
export const NOWHERE = new Place(null, null, null, null, null);

export const current = { file: null as TestFile | null };

class Queued {
  constructor(
    readonly callback: JS,
    readonly from: Scope,
    readonly scope: Scope,
  ) {}
}

/** A matcher that waits for a promise. */
export abstract class Waiting {
  abstract abandonIfEnded(): void;
  /** If it waits on behalf of that group, or of the file. */
  abstract giveUp(group: Group | null, message: string): void;
}

/** What has to happen before the callback counts as finished: its promise settles, `done` is called, or both. */
class Ending {
  missing = 0;
  wasCalled = false;
}

export class TestFile {
  phase: Phase = Phase.Collection;
  readonly root = new Scope(null, outermost, PLAIN);
  scope: Scope;
  private readonly results: Place[] = [];
  private readonly queued: Queued[] = [];
  private readonly justQueued: Queued[] = [];
  private order = new Order(false);
  private groupIndex = 0;
  /** What is being called. */
  onStack: Place | null = null;
  /** When something times out next. */
  wakeAt: number = Infinity;
  readonly waiting = new Set<Waiting>();
  pendingMatchers = 0;
  private someEnded = false;
  private givesUpAt: number = -1;
  readonly endedError: JS = E.realm.newError(E.realm.errorProto, "The test that called this matcher has ended");
  readonly snapshotCounts = new Map<string, int>();

  constructor(
    readonly path: string,
    private readonly isFirst: boolean,
    private readonly isLast: boolean,
  ) {
    this.scope = this.root;
    if (settings.only) this.root.only = Only.Contains;
  }

  get group(): Group | null {
    return this.phase === Phase.Execution && this.groupIndex < this.order.groups.length ? this.order.groups[this.groupIndex] : null;
  }

  get hasResults(): boolean {
    return this.results.length > 0;
  }

  here(): Place {
    if (this.phase === Phase.Collection) return new Place(this, this.scope, null, null, null);
    const group = this.group;
    const only = group !== null && group.sequences.length === 1 ? group.sequences[0] : null;
    const step = only?.active ?? null;
    return new Place(this, null, group, step === null ? null : only, step);
  }

  isInHookOfPreload(): boolean {
    return this.phase === Phase.Execution && this.here().step?.entry.parent === outermost;
  }

  /** When what is running has to be finished. */
  limit(): number {
    const step = this.onStack?.step ?? null;
    if (step !== null) return step.limit;
    const limits = (this.group?.sequences.slice() ?? []).filter(s => s.active !== null).map(s => s.active!.limit);
    return limits.length === 0 ? Infinity : Math.max(...limits);
  }

  enqueue(scope: Scope, callback: JS): void {
    if (callback !== undefined) this.justQueued.push(new Queued(callback, this.scope, scope));
  }

  /** What was running at that place has finished. */
  add(result: Place): void {
    this.results.push(result);
  }

  timeIsUp(): void {
    this.wakeAt = Infinity;
    const sequences = this.group?.sequences.slice() ?? [];
    if (sequences.length === 1 && (sequences[0].active?.limit ?? Infinity) < performance.now()) {
      const killed = E.toNumber(E.invoke0(builtin("internal/spawn"), "killDangling"));
      if (killed > 0) say(dim("killed " + killed + " dangling process" + (killed === 1 ? "" : "es")) + "\n");
    }
    this.add(NOWHERE);
  }

  run(): void {
    for (let result = this.results.shift(); result !== undefined; result = this.results.shift()) {
      if (this.phase === Phase.Collection ? this.collect(result) : this.execute(result)) continue;
      if (this.phase === Phase.Execution) {
        this.phase = Phase.Done;
        return;
      }
      this.phase = Phase.Execution;
      this.order = new Order(this.root.only === Only.No && settings.filter === null);
      this.order.addFile(this.root, this.isFirst, this.isLast);
      this.add(NOWHERE);
    }
  }

  private waitUntil(time: number): boolean {
    this.wakeAt = Math.min(this.wakeAt, time);
    return true;
  }

  /** False if there is no more to collect. */
  private collect(result: Place): boolean {
    this.scope = result.scope ?? this.scope;
    for (const q of this.justQueued.splice(0).reverse()) if (!q.scope.hasFailed) this.queued.push(q);
    let next = this.queued.pop();
    while (next !== undefined && next.from.hasFailed) next = this.queued.pop();
    if (next === undefined) return false;
    this.scope = next.scope;
    const place = new Place(this, next.from, null, null, null);
    if (this.call(next.callback, false, place)) this.add(place);
    return true;
  }

  /** False if there is no more to run. */
  private execute(result: Place): boolean {
    if (result === NOWHERE) return this.stepGroups();
    const sequence = result.running();
    if (sequence === null || sequence.waitsForMatchers()) return true;
    const group = result.group!;
    this.advance(sequence, group);
    if (this.step(sequence, group)) return true;
    for (; group.nextSequence < group.sequences.length; group.nextSequence++) {
      const next = group.sequences[group.nextSequence];
      if (!next.isRunning && this.step(next, group)) return true;
    }
    return group.incomplete > 0 || this.stepGroups();
  }

  private stepGroups(): boolean {
    for (let group = this.group; group !== null; group = this.group) {
      if (!group.isRunning) E.invoke0(builtin("internal/spawn"), "forgetDangling");
      group.isRunning = true;
      let running = 0;
      for (const s of group.sequences.slice()) if (this.step(s, group) && ++running === settings.mostAtOnce) break;
      if (running > 0) return true;
      if (group.pendingMatchers > 0) {
        const limit = Math.max(...group.sequences.map(s => s.test?.limit ?? 0));
        if (limit > performance.now()) return this.waitUntil(limit);
        group.pendingMatchers = 0;
        this.giveUp(group, "An un-awaited matcher in a concurrent test timed out because its promise never settled");
      }
      this.groupIndex = group.sequences.every(s => s.hasFailed) ? group.skipTo : this.groupIndex + 1;
    }
    if (this.pendingMatchers === 0) return false;
    const timeout = settings.timeoutOfFile < 0 ? settings.timeout : settings.timeoutOfFile;
    if (this.givesUpAt < 0) this.givesUpAt = timeout === 0 ? Infinity : performance.now() + timeout;
    if (this.givesUpAt > performance.now()) return this.waitUntil(this.givesUpAt);
    this.pendingMatchers = 0;
    const when = "timed out " + timeout + "ms after its file's tests finished";
    this.giveUp(null, "An un-awaited matcher called outside a test " + when + " because its promise never settled");
    return false;
  }

  private giveUp(group: Group | null, message: string): void {
    for (const w of [...this.waiting]) w.giveUp(group, message);
  }

  /** True if it waits for something. */
  private step(s: Sequence, group: Group): boolean {
    for (;;) {
      if (this.someEnded) for (const w of [...this.waiting]) w.abandonIfEnded();
      this.someEnded = false;
      const step = s.active;
      if (step === null) return false;
      if (s.isRunning) {
        if (!s.isOverdue(step, performance.now())) return this.waitUntil(step.limit);
        step.hasTimedOut = true;
      } else if (this.start(s, group, step)) {
        return this.waitUntil(step.limit);
      }
      this.advance(s, group);
    }
  }

  /** True if it has not finished. */
  private start(s: Sequence, group: Group, step: Step): boolean {
    const entry = step.entry;
    s.isRunning = true;
    if (step === s.first && s.test !== null) willRunTest();
    if (step === s.first && s.startedAt < 0 && s.test?.entry.hasCallback !== false) s.startedAt = performance.now();
    if (entry.callback === undefined) {
      s.settle(entry.mode === Mode.Skip ? Result.Skip : entry.mode === Mode.Todo ? Result.Todo : Result.FilteredOut);
      return false;
    }
    step.limit = entry.timeout === 0 ? Infinity : performance.now() + entry.timeout;
    step.hasTimedOut = false;
    if (!this.call(entry.callback, entry.takesDone, new Place(this, null, group, s, step))) return true;
    return !s.isOverdue(step, performance.now()) && s.waitsForMatchers();
  }

  private advance(s: Sequence, group: Group): void {
    this.someEnded ||= s.pendingMatchers > 0;
    s.pendingMatchers = 0;
    s.callbackIsDone = s.isRunning = false;
    s.active = s.skips ? (s.active!.skipPast?.next ?? null) : s.active!.next;
    s.skips = false;
    if (s.active !== null) return;
    if (s.mode === Mode.Fails) {
      s.checkAssertions();
      s.result = s.hasFailed ? Result.Pass : Result.FailingPassed;
    }
    if (s.hasFailed ? s.retriesLeft > 0 : s.repeatsLeft > 0 && s.result !== Result.Skip) {
      if (s.hasFailed) s.retriesLeft--;
      else s.repeatsLeft--;
      for (const name of s.countedSnapshots.splice(0)) this.snapshotCounts.set(name, this.snapshotCounts.get(name)! - 1);
      return s.reset();
    }
    if (s.mode !== Mode.Fails) s.checkAssertions();
    s.settle(s.mode === Mode.Failing ? Result.FailingPassed : s.mode === Mode.Todo ? Result.TodoPassed : Result.Pass);
    if (s.test !== null || s.result !== Result.Pass) reportCompleted(s);
    group.incomplete--;
  }

  private newDone(place: Place, ending: Ending): JS {
    return E.newNative("bound done", 1, (self, args) => {
      const error = args.at(0);
      if (ending.wasCalled) return undefined;
      ending.wasCalled = true;
      const s = place.running();
      if (error != null && s !== null && s.active === s.test) {
        this.report(error, place);
        this.add(place);
      } else if (error != null) {
        E.host.uncaught(error);
      }
      if (ending.missing > 0 && (--ending.missing === 0 || error != null) && this === current.file) this.add(place);
      return undefined;
    });
  }

  /** True if it has finished. */
  private call(callback: JS, takesDone: boolean, place: Place): boolean {
    const ending = new Ending();
    const values = takesDone ? [this.newDone(place, ending)] : [];
    const outer = this.onStack;
    let hasThrown = false;
    this.onStack = place;
    const returned = E.attempt<JS>(
      () => testFile.run(() => E.callWith(callback, undefined, values)),
      thrown => {
        hasThrown = true;
        this.report(thrown, place);
        return undefined;
      },
    );
    this.onStack = outer;
    if (hasThrown) {
      E.reportUnhandled();
      return true;
    }
    if (returned instanceof JSPromise) returned.handled = true;
    settle();
    const promise = returned instanceof JSPromise ? returned : returned instanceof JSObject ? adopted(returned) : null;
    if (takesDone && !ending.wasCalled) ending.missing++;
    if (promise === null) return ending.missing === 0;
    if (promise.state === State.Rejected) this.report(promise.value, place);
    if (promise.state !== State.Pending) return true;
    ending.missing++;
    promise.whenSettled(
      () => (--ending.missing === 0 && this === current.file ? this.add(place) : undefined),
      reason => {
        if (this !== current.file) return;
        if (place.step?.hasTimedOut !== true) this.report(reason, place);
        this.add(place);
      },
    );
    return false;
  }

  /** What nothing has caught, and is not known to come from a callback. */
  reportStray(thrown: JS): void {
    if (thrown === this.endedError) return;
    let place = this.here();
    const s = place.running();
    if (s !== null && (s.active !== s.test || s.mode === Mode.Failing || s.mode === Mode.Fails)) place = NOWHERE;
    this.report(thrown, place);
    this.add(place.file === this && place.scope === null && place.group === null ? NOWHERE : place);
  }

  report(thrown: JS, place: Place): void {
    const s = place.running();
    if (s !== null) {
      s.skips = true;
      const isTest = s.active === s.test;
      s.settle(isTest && s.mode === Mode.Failing ? Result.Pass : isTest && s.mode === Mode.Todo ? Result.Todo : Result.Fail);
      if (s.mode === Mode.Fails || (isTest && s.mode === Mode.Failing)) return;
      beforePrinting();
      return printThrown(thrown);
    }
    if (thrown === this.endedError) return;
    if (this.phase === Phase.Collection && place.scope !== null && this.scope !== this.root) this.scope.hasFailed = true;
    beforePrinting();
    summary.errors++;
    const line = dim("-------------------------------");
    say(RESET + "\n" + BOLD + dim("#") + " " + RED + BOLD + "Unhandled error" + RESET + DIM + " between tests" + RESET + "\n" + line + "\n");
    printThrown(thrown);
    say(RESET + line + "\n\n");
  }
}

/** Null if it is not thenable. */
export function adopted(value: JS): JSPromise | null {
  const promise = E.newPromise();
  promise.handled = true;
  promise.resolve(value);
  return promise.state === State.Fulfilled ? null : promise;
}

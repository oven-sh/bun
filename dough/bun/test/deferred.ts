"use dough";
// A matcher that meets a pending promise gives up, and is called again when that has settled. What it has asked before is not asked again.
import * as E from "../../engine/index.ts";
import { JSObject, Loose, JSPromise, realm } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { current, newError, NOWHERE, Phase, Place, TestFile, Waiting } from "./file.ts";
import { Group } from "./order.ts";

export const enum Asked {
  Matcher,
  Promise,
  Call,
  Items,
  Poll,
}

class Answer implements Value {
  constructor(
    readonly asked: Asked,
    readonly who: JS,
    readonly what: JS,
    readonly threw: boolean,
    readonly value: JS,
  ) {}
}

class Journal {
  readonly answers: Answer[] = [];
  /** How many have been given again. */
  replayed = 0;
}

class Pass {
  cursor = 0;
  journal: Journal | null;
  constructor(
    readonly outer: Pass | null,
    readonly again: Postponed | null,
    /** Code of the test lies between it and the matcher. */
    readonly isBarrier: boolean,
  ) {
    this.journal = again?.journal ?? null;
  }
}

let innermost: Pass | null = null;
let replaying: Postponed | null = null;

export function inPass<T>(isBarrier: boolean, body: () => T): T {
  const pass = new Pass(innermost, replaying, isBarrier);
  innermost = pass;
  replaying = null;
  try {
    return body();
  } finally {
    innermost = pass.outer;
  }
}

function tookAnotherPath(): JS {
  return newError(
    "The values being compared changed while the matcher waited for a promise, or a getter returns a different value on each read. " +
      "`await` the matcher before changing them, and compare values that stay the same",
  );
}

export function once(asked: Asked, who: JS, what: JS, ask: () => JS): JS {
  const pass = innermost;
  if (pass === null || pass.isBarrier) return ask();
  const journal = (pass.journal ??= new Journal());
  const at = pass.cursor++;
  if (at === journal.answers.length) {
    journal.answers.push(new Answer(asked, who, what, false, undefined));
    journal.answers[at] = E.attempt(
      () => new Answer(asked, who, what, false, ask()),
      thrown => new Answer(asked, who, what, true, thrown),
    );
  } else {
    journal.replayed = at + 1;
  }
  const answer = journal.answers[at];
  if (answer.asked !== asked || answer.who !== who || !E.sameValue(answer.what, what)) throw tookAnotherPath();
  if (answer.threw) throw answer.value;
  return answer.value;
}

export function waitFor(promise: JSPromise): never {
  const pass = innermost;
  if (pass === null || pass.isBarrier) {
    throw newError("An async matcher only works inside an expect() matcher, which then returns a promise: await expect(received).toEqual(expected)");
  }
  const postponed = pass.again ?? new Postponed();
  postponed.awaited = promise;
  postponed.journal = pass.journal ??= new Journal();
  throw postponed;
}

export function continueTrace(error: JS, site: E.Trace | null): void {
  if (site !== null && error instanceof E.ErrorObject && (error.trace?.length ?? 0) === 0) error.trace = site;
}

/** Where the matcher that is running was first called. */
export function firstSite(): E.Trace | null {
  return innermost?.again?.site ?? null;
}

/** The test, the group or else the file that does not end while a matcher waits. */
export function holderFor(place: Place): Place | null {
  const file = place.file;
  if (file === null || file !== current.file || file.phase === Phase.Done) return null;
  if (place.group === null || place.group !== file.group) return new Place(file, null, null, null, null);
  if (place.sequence === null) return file.onStack ?? place;
  return place.running() !== null ? place : new Place(file, null, null, null, null);
}

export function isRunning(holder: Place): boolean {
  const file = holder.file!;
  if (file !== current.file || file.phase === Phase.Done) return false;
  return holder.sequence !== null ? holder.running() !== null : holder.group === null || holder.group === file.group;
}

function countPending(holder: Place, more: int): int {
  const { sequence, group } = holder;
  return sequence !== null ? (sequence.pendingMatchers += more) : group !== null ? (group.pendingMatchers += more) : (holder.file!.pendingMatchers += more);
}

class Held extends Waiting {
  constructor(
    private readonly postponed: Postponed,
    readonly holder: Place,
    readonly file: TestFile,
  ) {
    super();
  }

  release(failure: JS[]): void {
    const { holder, file } = this;
    if (!isRunning(holder)) return;
    file.waiting.delete(this);
    for (const error of failure) file.report(error, holder);
    const isLast = countPending(holder, -1) === 0;
    const s = holder.running();
    if (s === null) {
      if (isLast && file.phase === Phase.Execution) file.add(NOWHERE);
    } else if ((isLast || s.skips) && s.callbackIsDone) {
      s.callbackIsDone = false;
      file.add(holder);
    }
  }

  abandon(): void {
    this.postponed.isAbandoned = true;
    this.file.waiting.delete(this);
    this.postponed.promise!.handled = true;
    this.postponed.promise!.reject(this.file.endedError);
  }

  abandonIfEnded(): void {
    if (!isRunning(this.holder)) this.abandon();
  }

  giveUp(group: Group | null, message: string): void {
    if (this.holder.sequence !== null || this.holder.group !== group) return;
    const isHandled = this.postponed.promise!.handled;
    this.abandon();
    if (isHandled) return;
    const error = newError(message);
    continueTrace(error, this.postponed.site);
    this.file.report(error, NOWHERE);
  }
}

const MOST_REPLAYS = 2000;

export class Postponed extends Loose {
  awaited: JSPromise | null = null;
  journal: Journal | null = null;
  promise: JSPromise | null = null;
  site: E.Trace | null = null;
  isAbandoned = false;
  private held: Held | null = null;
  private replays = 0;
  private name = "";
  private again: () => JS = () => undefined;

  constructor() {
    super(realm.objectShape);
  }

  /** The promise that the matcher returns. */
  defer(name: string, place: Place, again: Own<() => JS>): JSPromise {
    this.awaited!.whenSettled(
      () => this.runAgain(),
      () => this.runAgain(),
    );
    const known = this.promise;
    if (known !== null) return known;
    this.name = name;
    this.again = again;
    this.site = E.captureTrace(undefined);
    const holder = holderFor(place);
    if (holder !== null) {
      countPending(holder, 1);
      holder.file!.waiting.add((this.held = new Held(this, holder, holder.file!)));
    }
    return (this.promise = E.newPromise());
  }

  /** What it throws, or null if it has to wait again. */
  private outcome(): JS[] | null {
    if (++this.replays > MOST_REPLAYS) return [newError(this.name + "() waited for " + MOST_REPLAYS + " promises in a row and hit another one")];
    const journal = this.journal;
    const recorded = journal?.answers.length ?? 0;
    if (journal !== null) journal.replayed = 0;
    replaying = this;
    const failure = E.attempt<JS[] | null>(
      () => (this.again() === this.promise ? null : []),
      thrown => [thrown],
    );
    replaying = null;
    return failure !== null && (journal?.replayed ?? 0) < recorded ? [tookAnotherPath()] : failure;
  }

  private runAgain(): void {
    const held = this.held;
    const promise = this.promise!;
    if (this.isAbandoned) return;
    if (held !== null && !isRunning(held.holder)) return held.abandon();
    if ((held?.holder.step?.limit ?? Infinity) < performance.now()) return;
    const failure = this.outcome();
    if (failure === null) return;
    if (failure.length === 0) {
      held?.release(failure);
      return promise.resolve(undefined);
    }
    continueTrace(failure[0], this.site);
    held?.release(promise.handled ? [] : failure);
    promise.handled ||= held !== null;
    promise.reject(failure[0]);
  }
}

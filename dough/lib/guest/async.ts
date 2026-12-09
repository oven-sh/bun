import type { Resume } from "./host.ts";

export type $Step = () => void;
export type $StepOf<T> = () => void;

declare function $mayHave<T>(name: string): boolean;
declare function $isUsual(): boolean;

function resuming(step: Own<$Step>): Resume {
  return (value, rejected) => {
    "use door";
    step();
  };
}

function inThisContext(step: Own<$Step>): $Step {
  const context = $H.context();
  return context === undefined ? step : () => ($H.enterContext(context), step());
}

export function queueMicrotask(job: Own<$Step>): void {
  $H.later(resuming(job));
}

export function $later(step: Own<$Step>): void {
  $H.later(resuming(step));
}

/** The body of a function that can stop begins with it, so that a trap has somewhere to go. */
export function $mayFail(): void {
  "use hosted nothing";
  throw 0;
}

/** It is known to JavaScript by its `face`, once it has to be. From then on that has the outcome, and those that wait. */
export class Promise<T = unknown> {
  private value: T | Empty = EMPTY;
  private first: $Step | null = null;
  private others: Gc<$Step[]> | null = null;
  private settled = false;
  private face: JSObject | null = null;
  private show: ((promise: Promise<T>) => void) | null = null;
  private take: ((value: unknown) => T) | null = null;
  private outcome: unknown = undefined;
  private isRejected = false;
  /** It follows another one. */
  private isBound = false;
  /** JavaScript has to find out whether the value is to be waited for. */
  private mayFollow = false;

  constructor(start?: (resolve: (value: Own<T>) => void, reject: (reason?: unknown) => void) => void) {
    if (start === undefined) return;
    try {
      start(
        (value: Own<T>) => this.$resolve(value),
        (reason?: unknown) => this.$fail(reason),
      );
    } catch (e) {
      this.$fail(e);
    }
  }

  static resolve<U>(value: Own<U>): Promise<U> {
    return $resolved(value);
  }

  private then(): void {}

  private wakeAll(): void {
    "use noinline";
    if (this.first !== null) $H.laterApart(resuming(this.first));
    if (this.others !== null) for (const w of this.others) $H.laterApart(resuming(w));
    this.first = this.others = null;
  }

  $start(step: $Step): void {
    step();
  }

  $resolve(value: Own<T>): void {
    if (this.settled) return;
    if ($mayHave<T>("then")) $faceOfPromise(this), (this.mayFollow = true);
    this.$accept(value);
  }

  /** It is nothing to wait for. */
  $accept(value: Own<T>): void {
    if (this.settled) return;
    this.settled = true;
    this.value = value;
    this.wakeAll();
    this.show?.(this);
  }

  $fail(reason: unknown): void {
    if (this.settled) return;
    this.settled = this.isRejected = true;
    this.outcome = reason;
    if (this.first === null) this.face ??= $H.newPromise();
    this.wakeAll();
    if (this.face !== null) $H.reject(this.face, reason);
  }

  $wake(step: Own<$Step>): void {
    const face = this.face;
    if (face !== null) this.follow(face, step);
    else if (this.settled) $later(step);
    else if (this.first === null) this.first = inThisContext(step);
    else (this.others ??= []).push(inThisContext(step));
  }

  private follow(face: JSObject, step: Own<$Step>): void {
    "use noinline";
    $H.awaitFor(face, (value, rejected) => {
      "use door";
      this.outcome = value;
      this.isRejected = rejected;
      step();
    });
  }

  $isSettled(): boolean {
    return this.settled;
  }

  $hasFailed(): boolean {
    return this.isRejected;
  }

  $reason(): unknown {
    return this.outcome;
  }

  $isKnownAs(value: unknown): boolean {
    return this.face !== null && isSameWord(this.face, value);
  }

  $face(): unknown {
    return faceOf(this);
  }

  /** What `await` gives. A value that has one owner can be awaited once. */
  $result(): T {
    if ($isPartOf<T, never>() || this.isRejected) throw this.outcome;
    return this.take !== null ? this.take(this.outcome) : this.got();
  }

  private got(): T {
    if ($isPartOf<T, never>()) throw this.outcome;
    if ($isCopy<T>()) return this.value as T;
    const value = this.value;
    this.value = EMPTY;
    return value as T;
  }
}

export function $resolved<T>(value: Own<T>): Promise<T> {
  const p = new Promise<T>();
  p.$resolve(value);
  return p;
}

function reveal<T>(p: Promise<T>): void {
  if (p.mayFollow) $H.resolve(p.face!, p.got());
  else $H.fulfill(p.face!, p.got());
}

export function $faceOfPromise<T>(p: Promise<T>): unknown {
  return $isUsual() ? p.$face() : faceOf(p);
}

function faceOf<T>(p: Promise<T>): unknown {
  if (p.face !== null) return p.face;
  const face = (p.face = $H.newPromise());
  if (p.isRejected || p.first !== null) $H.awaitFor(face, resuming(() => {}));
  if (!$isCopy<T>() || $mayHave<T>("then")) p.take = (value: unknown): T => $in<T>(value, "what has been awaited");
  if (!p.settled) p.show = (settled: Promise<T>): void => reveal(settled);
  else if (p.isRejected) $H.reject(face, p.outcome);
  else reveal(p);
  return face;
}

export function $promiseOf<T>(v: unknown, what: string): Promise<T> {
  if (!$H.isPromise(v)) $refused(v, what, "a promise");
  const p = new Promise<T>();
  p.face = v as JSObject;
  p.settled = true;
  p.take = (value: unknown): T => $in<T>(value, what);
  return p;
}

/** What `await` does with a value of JavaScript. */
export class $Awaited {
  private outcome: unknown = undefined;
  private isRejected = false;
  constructor(private readonly value: unknown) {}

  $wait(step: Own<$Step>): void {
    $H.awaitFor(this.value, (value, rejected) => {
      "use door";
      this.outcome = value;
      this.isRejected = rejected;
      step();
    });
  }

  $got(): unknown {
    if (this.isRejected) throw this.outcome;
    return this.outcome;
  }
}

export class Generator<T> {
  private step: $StepOf<T> | null = null;
  private item: T | Empty = EMPTY;
  private failure: unknown | Empty = EMPTY;
  private isClosing = false;
  private hasBegun = false;
  private face: JSObject | null = null;

  $start(step: Own<$StepOf<T>>): void {
    this.step = step;
  }

  $yield(item: Own<T>): void {
    this.item = item;
  }

  $finish(): void {
    this.step = null;
  }

  $fail(reason: unknown): void {
    this.step = null;
    this.failure = reason;
  }

  $next(): boolean {
    this.hasBegun = true;
    this.step?.();
    const failure = this.failure;
    this.failure = EMPTY;
    if (failure !== EMPTY) throw failure;
    return this.step !== null;
  }

  /** Asked after each `yield`. */
  $returns(): boolean {
    const isClosing = this.isClosing;
    this.isClosing = false;
    return isClosing;
  }

  /** For a loop that is left early. */
  $close(): void {
    this.isClosing = true;
    this.$next();
  }

  $cur(): T {
    const item = this.item;
    this.item = EMPTY;
    return item as T;
  }

  next(): { readonly value: T; readonly done: false } | { readonly value: undefined; readonly done: true } {
    return this.$next() ? { value: this.$cur(), done: false } : { value: undefined, done: true };
  }
}

function step(value: unknown, done: boolean): unknown {
  const result = $H.newObject();
  $add(result, "value", value);
  $add(result, "done", done);
  return result;
}

export function $faceOfGenerator<T>(g: Generator<T>): unknown {
  if (g.face !== null) return g.face;
  const next: Native = (self, args, newTarget) => {
    "use door";
    if (self !== g.face) $closed("This is the method of another iterator");
    if ($touchesLists()) $H.takeBack($sortsOfLists());
    return g.$next() ? step(g.$cur(), false) : step(undefined, true);
  };
  const close: Native = (self, args, newTarget) => {
    "use door";
    if (self !== g.face) $closed("This is the method of another iterator");
    if ($touchesLists()) $H.takeBack($sortsOfLists());
    if (g.hasBegun) g.$close();
    else g.step = null;
    return step(args.at(0), g.step === null);
  };
  return (g.face = $H.newIterator(next, close));
}

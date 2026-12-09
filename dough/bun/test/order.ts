"use dough";
// In which order it runs.
import { Entry, Hook, Mode, Only, outermost, Scope } from "./tree.ts";

export const enum Result {
  Pending,
  Pass,
  Skip,
  FilteredOut,
  Todo,
  Fail,
  Timeout,
  HookTimeout,
  FailingPassed,
  TodoPassed,
  NoAssertions,
  WrongCountOfAssertions,
}

export const enum Assertions {
  Any = -2,
  AtLeastOne = -1,
}

export class Step {
  next: Step | null = null;
  /** After a failure, it goes on behind that. Null ends the sequence. */
  skipPast: Step | null = null;
  /** When it times out. */
  limit: number = Infinity;
  hasTimedOut = false;
  constructor(readonly entry: Entry) {}

  link(after: Step): void {
    after.next = this.next;
    this.next = after;
  }
}

/** A test with its hooks, or a hook that runs once. */
export class Sequence {
  active: Step | null;
  retriesLeft: number;
  repeatsLeft: number;
  attempt = 0;
  result: Result = Result.Pending;
  isRunning = false;
  startedAt: number = -1;
  assertions = 0;
  expected: int = Assertions.Any;
  skips = false;
  /** The step that has timed out takes a `done` callback. */
  missesDone = false;
  pendingMatchers = 0;
  callbackIsDone = false;
  countedSnapshots: string[] = [];

  constructor(
    readonly first: Step,
    readonly test: Step | null,
  ) {
    this.active = first;
    this.retriesLeft = test?.entry.retries ?? 0;
    this.repeatsLeft = test?.entry.repeats ?? 0;
  }

  get mode(): Mode {
    return this.test?.entry.mode ?? Mode.Normal;
  }

  get hasFailed(): boolean {
    return this.result >= Result.Fail;
  }

  settle(result: Result): void {
    if (this.result === Result.Pending) this.result = result;
  }

  waitsForMatchers(): boolean {
    return (this.callbackIsDone = this.pendingMatchers > 0 && !this.skips);
  }

  checkAssertions(): void {
    if (this.expected === Assertions.Any || this.hasFailed || this.result === Result.Skip) return;
    if (this.expected === Assertions.AtLeastOne) {
      if (this.assertions === 0) this.result = Result.NoAssertions;
    } else if (this.assertions !== this.expected) {
      this.result = Result.WrongCountOfAssertions;
    }
  }

  isOverdue(step: Step, now: number): boolean {
    if (step.limit >= now) return false;
    this.result = step === this.test ? Result.Timeout : Result.HookTimeout;
    this.missesDone = step.entry.takesDone;
    this.skips = true;
    return true;
  }

  reset(): void {
    for (let s: Step | null = this.first; s !== null; s = s.next) {
      for (let next = s.next; next !== null && next.entry.wasAddedByTest; next = next.next) s.next = next.next;
      s.limit = Infinity;
    }
    this.active = this.first;
    this.attempt++;
    this.result = Result.Pending;
    this.startedAt = -1;
    this.assertions = this.pendingMatchers = 0;
    this.expected = Assertions.Any;
    this.skips = this.callbackIsDone = false;
  }
}

/** What runs at the same time. */
export class Group {
  readonly sequences: Sequence[] = [];
  nextSequence = 0;
  incomplete = 0;
  isRunning = false;
  pendingMatchers = 0;
  constructor(
    /** Where it goes on if all of it fails. */
    public skipTo: int,
  ) {}
}

export class Order {
  readonly groups: Group[] = [];
  private wasConcurrent = false;

  constructor(private readonly alwaysRunsHooks: boolean) {}

  private add(sequence: Sequence, isConcurrent: boolean): void {
    if (!isConcurrent || !this.wasConcurrent) this.groups.push(new Group(this.groups.length + 1));
    const group = this.groups[this.groups.length - 1];
    group.sequences.push(sequence);
    group.incomplete++;
    this.wasConcurrent = isConcurrent;
  }

  private addOnce(hooks: Entry[]): void {
    for (const hook of hooks) this.add(new Sequence(new Step(hook), null), false);
  }

  private skipToHere(from: int, to: int): void {
    for (let i = from; i < to; i++) this.groups[i].skipTo = this.groups.length;
  }

  private addTest(test: Entry): void {
    const step = new Step(test);
    let first = step;
    let last = step;
    step.skipPast = step;
    for (let s = test.hasCallback ? test.parent : null; s !== null; s = s.parent) {
      for (const hook of s.hooks[Hook.BeforeEach].toReversed()) {
        const before = new Step(hook);
        before.next = first;
        before.skipPast = step;
        first = before;
      }
      for (const hook of s.hooks[Hook.AfterEach]) last = last.next = new Step(hook);
    }
    this.add(new Sequence(first, step), test.isConcurrent);
  }

  private around(before: Entry[], after: Entry[], inside: () => void): void {
    const start = this.groups.length;
    this.addOnce(before);
    const end = this.groups.length;
    inside();
    this.skipToHere(start, end);
    const rest = this.groups.length;
    this.addOnce(after);
    this.skipToHere(rest, this.groups.length);
  }

  private addScope(scope: Scope): void {
    if (scope.hasFailed) return;
    const runsHooks = this.alwaysRunsHooks || scope.hasCallback;
    this.around(runsHooks ? scope.hooks[Hook.BeforeAll].slice() : [], runsHooks ? scope.hooks[Hook.AfterAll].slice() : [], () => {
      for (const child of scope.children.slice()) {
        if (scope.only === Only.Contains && child.only === Only.No) continue;
        if (child instanceof Scope) this.addScope(child);
        else this.addTest(child as Entry);
      }
    });
  }

  addFile(root: Scope, isFirst: boolean, isLast: boolean): void {
    this.around(isFirst ? outermost.hooks[Hook.BeforeAll].slice() : [], isLast ? outermost.hooks[Hook.AfterAll].slice() : [], () => this.addScope(root));
  }
}

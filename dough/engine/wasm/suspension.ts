"use dough";
import { copyFixed, fixed } from "dough";
import * as E from "../index.ts";
import { JSObject, Loose, JSPromise, Shape } from "../index.ts";
import type { JS } from "../index.ts";
import { canSuspend, DefType, DEPTH, EXIT, ExportedFunction, fail, HostFunc, Instance, letSuspend, machine, outward, resultsToJS, run, Unwinding } from "./index.ts";

export class SuspendingObject extends Loose {
  constructor(
    shape: Shape,
    readonly callee: JSObject,
  ) {
    super(shape);
  }
}

/** It is thrown to leave the interpreter, and keeps what it takes to go on. */
export class Suspension {
  private where: Unwinding | null = null;
  private callers: Instance[] = [];
  private links: u64[] = [];
  private words: Fixed<u64> = fixed<u64>(0, 0n);
  private refs: Fixed<JS> = fixed<JS>(0, null);
  private start: u32 = 0;

  constructor(
    readonly awaited: JSPromise,
    readonly func: HostFunc,
    /** The first register of its frame. */
    readonly at: u32,
  ) {}

  putAside(where: Unwinding, callers: u32): void {
    this.where = where;
    this.callers = where.m.callers.slice(callers);
    this.links = where.m.links.slice(callers);
  }

  /** Nothing has overwritten the registers yet. */
  keepFrom(start: u32): void {
    const m = machine();
    m.uses(this.at);
    this.start = start;
    this.words = fixed<u64>(this.at - start, 0n);
    this.refs = fixed<JS>(m.hasRefs ? this.at - start : 0, null);
    copyFixed(this.words, 0, m.words, start, this.words.length);
    copyFixed(this.refs, 0, m.refs, start, this.refs.length);
    m.uses(start);
  }

  private goOn(where: Unwinding, callers: u32, settle: () => void): void {
    const rethrow = (thrown: JS): void => {
      if (!where.catches(thrown)) throw thrown;
    };
    E.attempt(settle, rethrow);
    if (where.pc !== EXIT) run(where.m, where.instance, where.pc, where.base, callers);
  }

  /** What the function of that type returns in the end. */
  resume(type: DefType, value: JS, isRejected: boolean): JS {
    const m = machine();
    const start = m.enter(type);
    const at = start + this.words.length;
    const could = canSuspend;
    const callers = m.callers.length;
    const settle = (): void => {
      if (isRejected) throw value;
      this.func.accept(value, at);
    };
    try {
      if (at > DEPTH) E.throwRange("Maximum call stack size exceeded.");
      copyFixed(m.words, start, this.words, 0, this.words.length);
      copyFixed(m.refs, start, this.refs, 0, this.refs.length);
      m.leave(at + this.func.type.link + 1);
      m.callers.push(...this.callers);
      m.links.push(...this.links);
      const where = this.where;
      if (where === null) settle();
      letSuspend(true);
      if (where !== null) this.goOn(new Unwinding(m, where.instance, where.pc, where.base - this.start + start), callers, settle);
      return resultsToJS(type, start);
    } catch (e) {
      throw outward(e);
    } finally {
      m.callers.length = m.links.length = callers;
      letSuspend(could);
      m.leave(start);
    }
  }
}

export class SuspendingFunc extends HostFunc {
  invoke(at: u32): void {
    if (!canSuspend) fail("SuspendError", "Suspending() wrapper called outside of a promising() context");
    throw new Suspension(E.toPromise(this.callWith(at)), this, at);
  }
}

class Task extends E.Reaction {
  readonly promise: JSPromise = E.newPromise();
  private waiting: Suspension | null = null;

  constructor(readonly f: ExportedFunction) {
    super();
  }

  advance(step: () => JS): void {
    const start = machine().top;
    const recover = (thrown: JS): void => {
      if (!(thrown instanceof Suspension)) return this.promise.reject(thrown);
      thrown.keepFrom(start);
      this.waiting = thrown;
      thrown.awaited.react(this);
    };
    E.attempt(() => this.promise.resolve(step()), recover);
  }

  settled(value: JS, rejected: boolean): void {
    this.advance(() => this.waiting!.resume(this.f.func.type, value, rejected));
  }
}

export function promising(f: ExportedFunction): JSObject {
  return E.newNative("", 1, (self, args) => {
    const task = new Task(f);
    task.advance(() => f.enter(args, true));
    return task.promise;
  });
}

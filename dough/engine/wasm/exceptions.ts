"use dough";
import { int } from "dough";
import * as E from "../index.ts";
import { ErrorObject } from "../index.ts";
import type { JS } from "../index.ts";
import { ALL, Clause, ExceptionObject, EXIT, fillException, framesBelow, Instance, Machine, Op, placeIn, RESTORE, shapeOf, Site, spillException } from "./index.ts";
import { refToJS, Suspension, TagObject, Trap, trap, TrapError, Try, unwrapped } from "./index.ts";

/** With the values in the registers from `at` on. */
export function thrownBy(m: Machine, tag: TagObject, at: u32): JS {
  "use noinline";
  if (tag.isForJS) return refToJS(m.refs[at]);
  m.uses(at + tag.type.paramSlots);
  const e = new ExceptionObject(shapeOf("Exception"), tag);
  fillException(e, tag.type.params, at);
  return e;
}

export function thrownAgain(m: Machine, at: u32): JS {
  "use noinline";
  const e = (m.refs[at] as ExceptionObject | null) ?? trap("throw_ref on a null reference");
  return e.tag === null ? e.refs[0] : e;
}

export function isCatchable(e: unknown): boolean {
  "use noinline";
  if (e instanceof Error || e instanceof Trap || e instanceof TrapError || e instanceof Suspension) return false;
  if (!(e instanceof ErrorObject)) return true;
  const message = e.getOwn("message").value;
  return message !== "Maximum call stack size exceeded." && message !== "Out of memory";
}

export function referenceTo(thrown: JS): ExceptionObject {
  "use noinline";
  if (thrown instanceof ExceptionObject) return thrown;
  const e = new ExceptionObject(shapeOf("Exception"), null);
  e.refs[0] = thrown;
  return e;
}

export function hasTag(thrown: JS, tag: TagObject): boolean {
  return thrown instanceof ExceptionObject ? thrown.tag === tag : tag.isForJS;
}

export class Unwinding {
  constructor(
    readonly m: Machine,
    public instance: Instance,
    /** After what the exception has come out of. */
    public pc: u32,
    public base: u32,
  ) {}

  private wide(at: u32): u32 {
    return (this.m.code[at] | (this.m.code[at + 1] << 16)) >>> 0;
  }

  private landsIn(attempt: u32, thrown: JS): boolean {
    const code = this.m.code;
    for (let i = 0; i < code[attempt + Try.Count]; i++) {
      const clause = attempt + Try.Clauses + i * Clause.Size;
      const tag = this.wide(clause + Clause.Tag);
      if (tag !== ALL && !hasTag(thrown, this.instance.tags[tag])) continue;
      const values = this.base + code[clause + Clause.Values];
      if (code[clause + Clause.Exception] !== 0) this.m.refs[this.base + code[clause + Clause.Exception]] = referenceTo(thrown);
      if (tag !== ALL && thrown instanceof ExceptionObject) spillException(thrown, this.instance.tags[tag].type.params, values);
      else if (tag !== ALL) this.m.refs[values] = unwrapped(thrown);
      this.pc = (attempt + this.wide(clause + Clause.Target)) >>> 0;
      return true;
    }
    return false;
  }

  private follow(link: u64): void {
    this.base -= framesBelow(link);
    this.pc = placeIn(link);
  }

  /** If so, it has where to go on. */
  catches(thrown: JS): boolean {
    if (!isCatchable(thrown)) return false;
    for (;;) {
      if (this.m.code[this.pc] === Op.Ascend) this.pc++;
      if (this.pc === EXIT) return false;
      if (this.pc === RESTORE) {
        this.instance = this.m.callers.pop()!;
        this.follow(this.m.links.pop()!);
        continue;
      }
      let attempt = this.pc;
      for (let far = this.wide(this.pc - Site.Try); far !== 0; far = this.wide(attempt + Try.Outer)) {
        attempt += far;
        if (this.landsIn(attempt, thrown)) return true;
      }
      this.follow(this.m.words[this.base + this.m.code[this.pc - Site.Link]]);
    }
  }
}

/** To how it was when the function began that has caught an exception */
export function comeBack(top: u32, depth: u32, realm: E.Realm): void {
  "use noinline";
  E.setTop(top);
  E.vm.depth = depth;
  E.setRealm(realm);
}

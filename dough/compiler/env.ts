"use dough";
import { Var } from "./ir.ts";
import { Abs } from "./residual.ts";

/** What the environment has that was used last: by the seat of a variable, and the seats in the order in which they were taken. */
const values: (Abs | null)[] = [];
const taken: i32[] = [];
const seated: Var[] = [];
const way: Env[] = [];

export function seatOf(v: Var): i32 {
  if (v.seat >= 0) return v.seat;
  seated.push(v);
  return (v.seat = values.push(null) - 1);
}

/** What variables stand for. It never changes, but how it is told does: as `values`, or as `next` with another value in one seat. */
export class Env {
  private next: Env | null = null;
  private seat: i32 = 0;
  private value: Abs | null = null;

  private turnUp(): void {
    "use noinline";
    for (let at: Env = this, next = at.next; next !== null; at = next, next = at.next) way.push(at);
    for (let to = way.pop(); to !== undefined; to = way.pop()) {
      const from = to.next!, old = values[to.seat];
      values[to.seat] = to.value;
      if (old === null) taken.push(to.seat);
      else if (to.value === null) taken.pop();
      from.seat = to.seat;
      from.value = old;
      from.next = to;
      to.next = null;
    }
  }

  get(v: Var): Abs | null {
    if (this.next !== null) this.turnUp();
    return v.seat < 0 ? null : values[v.seat];
  }

  with(v: Var, a: Abs): Env {
    if (this.next !== null) this.turnUp();
    const made = new Env(), old = values[seatOf(v)];
    if (old === null) taken.push(v.seat);
    values[v.seat] = a;
    this.seat = v.seat;
    this.value = old;
    this.next = made;
    return made;
  }

  some(is: (a: Abs) => boolean): boolean {
    if (this.next !== null) this.turnUp();
    return taken.some(seat => is(values[seat]!));
  }

  /** With `now` for all that is `old`. */
  replaced(old: Var, now: Abs): Env {
    if (this.next !== null) this.turnUp();
    let env: Env = this;
    for (let i = 0; i < taken.length; i++) if (values[taken[i]]!.v === old) env = env.with(seated[taken[i]], now);
    return env;
  }
}

/** `copy` is never anything else than `v`. */
export function sitTogether(copy: Var, v: Var): void {
  copy.seat = seatOf(v);
  copy.original = v;
}

export const NOTHING = new Env();

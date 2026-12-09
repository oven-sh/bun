"use dough";
import type { Code, JS, Key, ScopeInfo, Shape } from "../index.ts";
import { Rep } from "./graph.ts";

export const enum Held {
  /** By none of the registers: it is what an instruction ahead of the loop has given. */
  Earlier = -4,
  Constant,
  Scope,
  Self,
}

/** A loop is there once for each group of shapes that what is in the register may have. `ways`: that the cache had then of the instruction that has asked. */
export class Variety {
  constructor(
    readonly register: int,
    readonly groups: Gc<Gc<Shape[]>[]>,
    /** So many of them, the first, are for fitted objects. */
    readonly staged: int,
    readonly code: Code,
    readonly pc: u32,
    readonly ways: int,
  ) {}
}

/** How to work out a whole number ahead of a loop: it is read, or in a register, or the case gives it, or it is known. */
export class Figure {
  constructor(
    readonly read: Carried | null,
    readonly register: int,
    readonly op: int = 0,
    readonly left: Figure | null = null,
    readonly right: Figure | null = null,
    readonly known: i32 = 0,
  ) {}
}

/** A place in the heap that each round reads, and then gives a number. */
export class Carried {
  rep: Rep = Rep.None;
  bits = 33;
  rounds = 0;
  /** The loop leaves an integer there, but may not find one. */
  isDoubted = false;
  /** It is in the scope of the function in `register`, which has this code. */
  captor: Code | null = null;
  /** That instruction, the case of the node, and what kind of scope it is */
  givenIn: Code | null = null;
  givenAt: int = 0;
  givenBy: int = 0;
  info: ScopeInfo | null = null;
  /** Of an element: the register by which its place goes, or -1 */
  counter = -1;
  sort = 0;
  typed = 0;
  /** Each round gets the holder anew, from there. */
  isInside = false;
  via: Carried | null = null;
  /** It is an element, and each round comes to the same place. */
  staysPut = false;
  place: Figure | null = null;
  constructor(
    readonly fact: int,
    public holder: i32,
    readonly register: int,
    readonly constant: JS,
    readonly key: Key,
    public slot: int,
    readonly shapes: Gc<Shape[]> | null,
  ) {}

  /** For the same loop in another graph */
  again(): Carried {
    const it = new Carried(this.fact, 0, this.register, undefined, this.key, this.slot, this.shapes);
    [it.rep, it.bits] = [this.rep, this.bits];
    return it;
  }
}

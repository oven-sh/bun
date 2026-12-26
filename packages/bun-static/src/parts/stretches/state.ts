// What is known at a point of a stretch, and the steps that are left of it. See plan.ts.

import type { Reg } from "../../lower";
import type { RegInstr } from "../../ssa";
import type { Known } from "../facts";
import { OBJECT, typeOf, type Block, type Flow } from "../flow";
import { Link } from "../lower";

/** An instruction, which may be of a callee. */
export interface Origin {
  flow: Flow;
  block: Block;
  i: RegInstr;
}
export class Constant {
  constructor(
    public x: any,
    public type = typeOf(x),
  ) {}
}
/** A value that only a run knows. It is never one of the objects that the stretch has not made. */
export class Computed {
  /** The prototype that a virtual object has it from. */
  holder?: Real;
  /** Whether its step checks nothing that could be otherwise, and so is only needed for the value. */
  isSure?: true;
  constructor(public type: number) {}
}
/** A name, the index of an element, or the offset in a closure, a cell or a record. */
export type Key = string | number;
/** An object that has not been made. */
export class Virtual {
  type = OBJECT;
  fields = new Map<Key, Term>();
  /** What has added each key since it would have been made. */
  adders = new Map<string, Origin>();
  /** Whether another object has been spread into it. Only the runtime knows how to lay that out. */
  isCopy = false;
  /** The guards that it has met, by their JSON. They are tested if it is made. */
  guards = new Map<string, Known>();
  constructor(
    public kind: "literal" | "instance" | "array" | "closure" | "cell" | "record",
    public origin: Origin,
    /** Of an instance: its new.target and its prototype. */
    public parents: Real[] = [],
    /** The ids of its constructors, that of its own class first. */
    public classes: number[] = [],
    /** The "new" that it has been the result of. */
    public construction?: Origin,
  ) {}
}
export type Real = Constant | Computed;
export type Term = Real | Virtual;

export const areSame = (a: Term, b: Term) =>
  a === b ||
  (a instanceof Constant &&
    b instanceof Constant &&
    a.type === b.type &&
    (a.x instanceof Link ? a.x.name === b.x.name : Object.is(a.x, b.x)));

/** None of these has an effect. Each of them may give the stretch up. */
export interface Step {
  kind:
    /** The value that register "x" has had at the start. */
    | "register"
    /** The fast paths of the instruction. */
    | "operation"
    /** The operand, which has to be a number. */
    | "number"
    /** The instruction, on numbers. */
    | "arithmetic"
    /** The read that the instruction is, if that runs no code. */
    | "read"
    /** The same for any other read of key "x". */
    | "lookup"
    /** The getter of key "x". */
    | "getter"
    /** That of a function. */
    | "prototype"
    /** The operand has to be an object that is no function or list. */
    | "record"
    /** An assignment to an heir of the operand has to add key "x". */
    | "addable"
    /** The operand must not have key "x", nor inherit it. */
    | "absent"
    /** The operand behind the first that this is the index of. */
    | "element"
    /** With "x", the first operand stands for an heir of it. */
    | "instanceof"
    /** The operands have to be the same. */
    | "same"
    /** The operand has to be the function of the facts "x". */
    | "callee"
    /** The call of built-in "x". */
    | "builtin"
    /** Arrays have to be as the language defines them. */
    | "undisturbed"
    /** See guards.ts. */
    | "guard"
    /** The outer function goes on to block "x". */
    | "edge";
  origin: Origin;
  operands: Real[];
  x?: any;
  result: Computed;
}
export type End =
  | { kind: "fail" }
  | { kind: "jump"; to: Piece; values: Real[] }
  | { kind: "branch"; origin: Origin; test: Real; ways: Piece[] }
  /** To the usual code of that instruction, with the registers that have been set. */
  | { kind: "exit"; origin: Origin; registers: Map<Reg, Term> };
/** A block of the stretch. */
export class Piece {
  /** Each jump to it has their values. */
  parameters: Computed[] = [];
  steps: Step[] = [];
  end: End = { kind: "fail" };
}

export interface Frame {
  flow: Flow;
  block: Block;
  position: number;
  /** Of the outer function, only those that the stretch has set. */
  registers: Map<Reg, Term>;
  /** The callee, "this", new.target and the arguments. */
  given: Term[];
  /** Whether "this" is its result, unless it returns an object. */
  constructs?: boolean;
}
/** The head of a loop, for one arrangement of virtual objects. */
export interface Round {
  key: string;
  piece: Piece;
  leaves: Real[];
  made: number;
  picked: number;
}

const numbers = new WeakMap<object, number>();
let count = 0;
/** For keys. Nothing may depend on their order. */
export const numberOf = (x: object) => numbers.getOrInsertComputed(x, () => ++count);

export class State {
  /** The results of the steps on each way here. Nothing changes in a stretch, so they all stay true. */
  known = new Map<string, Computed>();
  /** The registers of the outer function that a read has set, and whether that is of a global. All states share this. */
  reads = new Map<Reg, boolean>();
  /** Those that each way here has passed. */
  rounds: Round[] = [];
  /** The blocks of the outermost loop of the outer function that the stretch has entered and not left. */
  loop?: Set<Block>;
  /** How many objects would have been made so far, and how many of them had died at the best place to end. */
  made = 0;
  saved = 0;
  /** That place, for each way here. */
  ends: RegInstr[] = [];
  /** How many elements of virtual arrays have been read. */
  picked = 0;
  /** Whether each way here has stored to a virtual array or spread an object, since it has left the outer function. */
  hasFilled = false;

  constructor(
    public frames: Frame[],
    public piece: Piece,
  ) {}
  get frame() {
    return this.frames.at(-1)!;
  }
  /** With virtual objects of its own. Equal arrangements have their leaves in the same order. */
  copy(leaf = (v: Real) => v, describe = (_: string | number) => {}) {
    const copies = new Map<Virtual, [Virtual, number]>();
    const copy = (v: Term): Term => {
      if (!(v instanceof Virtual)) return (describe("."), leaf(v));
      if (copies.has(v)) return (describe(`=${copies.get(v)![1]}`), copies.get(v)![0]);
      const made = new Virtual(v.kind, v.origin, v.parents.map(leaf), v.classes, v.construction);
      copies.set(v, [made, copies.size]);
      describe(numberOf(v.origin.i) + JSON.stringify([[...v.fields.keys()], [...v.guards.keys()].sort(), v.isCopy]));
      made.isCopy = v.isCopy;
      for (const [key, field] of v.fields) made.fields.set(key, copy(field));
      return ((made.adders = new Map(v.adders)), (made.guards = new Map(v.guards)), made);
    };
    const frames = this.frames.map(frame => {
      const registers = [...frame.registers].sort(([a], [b]) => a - b);
      return {
        ...frame,
        given: frame.given.map(copy),
        registers: new Map(registers.map(([r, v]) => (describe(r), [r, copy(v)]))),
      };
    });
    const state: State = Object.assign(new State(frames, this.piece), this, { frames });
    return ((state.known = new Map(this.known)), state);
  }
}

/** The virtual objects that these lead to, each behind those that it holds. Nothing if they have a cycle. */
export function virtualsOf(roots: Iterable<Term>) {
  const [begun, all] = [new Set<Virtual>(), new Set<Virtual>()];
  const visit = (v: Term): boolean =>
    !(v instanceof Virtual) ||
    all.has(v) ||
    (!begun.has(v) && !!begun.add(v) && v.fields.values().every(visit) && !!all.add(v));
  return Iterator.from(roots).every(visit) ? [...all] : undefined;
}

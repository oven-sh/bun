"use dough";
import { Part, Range, Val } from "./futamura-values.ts";
import { Inliner } from "./inline.ts";
import { Block, Fn, Ins, Op, VK, Var } from "./ir.ts";
import { Reach } from "./reach.ts";
import { Outline } from "./template.ts";

/** What the parts of an interpreter are called. */
export class Names {
  constructor(
    readonly code: string,
    readonly pc: string,
    /** An array, or "". What is at a known index is kept in a variable while the loop runs. */
    readonly registers: string,
    /** Another one, of which only what is below `top` matters to the next instruction. */
    readonly stack: string,
    readonly top: string,
    /** The functions to look into, besides those that are given the code or the stack. */
    readonly opens: string[],
  ) {}
}

export abstract class Bytecode {
  constructor(
    readonly words: number[],
    /** Where it can be asked to go from outside. */
    readonly entries: number[],
  ) {}

  /** Whether the register is looked at after that result, or, for NaN, by a function that is called. */
  abstract isSeen(register: number, result: number): boolean;

  /** Whether that number, when it is on the stack, can be where to go on. */
  abstract isResumed(at: number): boolean;
}

export class Interpreter extends Outline {
  readonly head: Block;
  readonly pc: Var;
  readonly top: Var | null;
  /** They look at the stack, and do not care which instruction it was that got there. */
  readonly shared = new Set<Block>();
  /** By function: 1 if it can read the registers, 2 if it can change them. */
  private readonly touches = new Map<Fn, int>();

  static open(fn: Fn, names: Names, reach: Reach, inliner: Inliner): Interpreter {
    const isGiven = (v: Var): boolean => v.name === names.code || (v.name === names.stack && v.name !== "");
    return new Interpreter(
      inliner.opened(fn, call => call.fn!.params.some(isGiven) || names.opens.includes(call.fn!.name)),
      fn,
      names,
      reach,
    );
  }

  private constructor(
    copy: Fn,
    readonly original: Fn,
    readonly names: Names,
    private readonly reach: Reach,
  ) {
    super(copy);
    let decoder = copy.blocks[0];
    for (const b of copy.blocks) if (b.last().cases.length > decoder.last().cases.length && b.last().op === Op.Switch) decoder = b;
    this.head = copy.blocks.findLast(b => b.isLoop && b.order <= decoder.order && decoder.order < b.loopEnd)!;
    const carried = this.live.get(this.head)!;
    this.pc = carried.find(v => v.name === names.pc && v.defs > 1)!;
    this.top = carried.find(v => v.name === names.top && v.defs > 1) ?? null;
    for (const b of copy.blocks) {
      const isInside = b.order > this.head.order && b.order < this.head.loopEnd;
      const pops = b.ins.some(ins => ins.op === Op.Load && ins.place!.base.name === names.stack);
      if (isInside && pops && this.live.get(b)!.every(v => v !== this.pc && carried.includes(v))) this.shared.add(b);
      for (const ins of b.ins) this.effect(ins);
    }
  }

  partOf(v: Var): Part {
    return v.name === "" || (v.defs > 1 && v.kind !== VK.Global)
      ? Part.None
      : v.name === this.names.registers
        ? Part.Registers
        : v.name === this.names.stack
          ? Part.Stack
          : Part.None;
  }

  private effectOf(fn: Fn): int {
    const known = this.touches.get(fn);
    if (known !== undefined) return known;
    let most = 0;
    const seen = new Set<Fn>([fn]);
    for (const f of seen) {
      for (const b of f.blocks) {
        for (const ins of b.ins) {
          const base = ins.place?.base;
          if (base?.kind === VK.Global && base.name === this.names.registers)
            most = Math.max(most, ins.op === Op.Load || ins.op === Op.Len ? 1 : 2);
        }
      }
      for (const callee of this.reach.callees.get(f)!) seen.add(callee);
    }
    this.touches.set(fn, most);
    return most;
  }

  effect(call: Ins): int {
    let most = 0;
    for (const t of this.reach.targets(call)) most = Math.max(most, this.effectOf(t));
    return most;
  }
}

/** What all ways to a place agree on: a constant, a distance from the frame, or less. */
export class Known {
  constructor(
    readonly n: number,
    readonly isRelative: boolean,
    readonly isData: boolean,
    /** If `n` is NaN. */
    readonly choices: Gc<number[]> | null,
  ) {}

  possible(): number[] {
    return this.isRelative || this.isData ? [] : (this.choices?.slice() ?? (isNaN(this.n) ? [] : [this.n]));
  }

  equals(other: Known | undefined): boolean {
    return other !== undefined && Object.is(this.n, other.n) && this.isRelative === other.isRelative && this.isData === other.isData;
  }
}

export class State {
  env = new Map<Var, Val>();
  /** Those of `env` that are what their home has. */
  homed = new Set<Var>();
  ranges = new Map<Var, Range>();
  /** The others are in their homes. */
  registers = new Map<number, Val>();
  /** The elements of the stack that have not been stored, by their distance from `frame`, or from 0. */
  cells = new Map<number, Known>();
  frame: Var | null = null;

  copy(): State {
    const s = new State();
    s.env = new Map<Var, Val>(this.env);
    s.homed = new Set<Var>(this.homed);
    s.ranges = new Map<Var, Range>(this.ranges);
    s.registers = new Map<number, Val>(this.registers);
    s.cells = new Map<number, Known>(this.cells);
    s.frame = this.frame;
    return s;
  }
}

/** Code that can only be written when all else is known. */
export class Gap {
  to: Unit | null = null;
  /** To where the frame moves. */
  top: Val | null = null;
  seen: number = NaN;
  stores = false;
  loads = false;
  constructor(
    readonly block: Block,
    readonly s: State,
    readonly at: Block,
    readonly pc: number,
  ) {}
}

export class Dispatch {
  constructor(
    readonly ins: Ins,
    readonly s: State,
  ) {}
}

/** The copy of what the interpreter does for one instruction. */
export class Unit {
  vars = new Map<Var, Known>();
  registers = new Map<number, Known>();
  gaps: Gap[] = [];
  dispatches: Dispatch[] = [];
  isDirty = true;
  written = 0;
  constructor(
    readonly at: Block,
    readonly pc: number,
    readonly isRelative: boolean,
    readonly cells: Known[],
    readonly first: Block,
    readonly parent: Unit | null,
  ) {}
}

export class Work {
  constructor(
    readonly s: State,
    readonly at: Block,
    readonly cur: Block,
    readonly arrives: boolean,
  ) {}
}

export class GiveUp extends Error {}

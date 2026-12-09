// What the variables of a function are, while its statements are gone through.
import { i64 } from "dough";
import * as C from "../all.ts";
import { Block, Fl, Fn, Ins, Op, Ty, valueOf } from "./ir.ts";
import { World } from "./world.ts";

export class Refused extends Error {}

export class Variables {
  at: Block;
  readonly nothing: Ins;
  private readonly blockOf: (Block | null)[] = [];
  /** By variable: its slot, or null. */
  private readonly slotOf: (Ins | null)[] = [];
  /** By label: one if it has been passed, two if something further down jumps to it. */
  readonly state: Uint8Array;
  /** Nothing leads to the statements that are next. */
  isDead = false;
  /** The first of those for the statement, or -1. */
  counter: i32 = -1;
  /** Of blocks of which each can only be reached from the one ahead. */
  stretch = 0;
  private stretches = 0;
  // What it takes to get back to a branch: what has been forgotten since, and the label, the stretch and how much had been by then.
  private readonly formerlySeen: i32[] = [];
  readonly formerValues: Ins[] = [];
  readonly forks: i32[] = [];
  // By variable: the stretch in which it has last been seen, its value there, and what has set it.
  private readonly seenIn: Int32Array;
  readonly value: Ins[] = [];
  private readonly setBy: Int32Array;
  readonly isRead: Uint8Array;
  // What a variable is at the end of a block. It matters if another block reads it.
  readonly set: u32[] = [0];
  readonly setIn: Block[];
  readonly setTo: Ins[];
  // By variable: how often it is written, up to two, and the constant, if that is all it ever gets.
  readonly writes: Uint8Array;
  readonly fixed: (Ins | null)[] = [];

  constructor(
    readonly world: World,
    readonly f: C.TierFunction,
    readonly fn: Fn,
  ) {
    this.at = fn.newBlock();
    this.nothing = fn.undef(Ty.Void);
    this.seenIn = new Int32Array(f.vars.length);
    this.seenIn.fill(-1);
    this.setBy = new Int32Array(f.vars.length);
    this.isRead = new Uint8Array(f.vars.length);
    this.setIn = [this.at];
    this.setTo = [this.nothing];
    this.state = new Uint8Array(f.alias.length);
    this.writes = new Uint8Array(f.vars.length);
    for (const d of f.nodes) {
      if ((d.op === C.SETVAR || d.op === C.POSTSET) && this.writes[d.a] < 2) this.writes[d.a]++;
      const results = d.op === C.INSN ? world.link.patterns.words[d.a + 3] & 0xffff : 0;
      for (let k = 1; k < results; k++) this.writes[f.extra[d.b + d.c + k - 1]] = 2;
    }
    for (let l = 0; l < f.alias.length; l++) this.blockOf.push(null);
    for (const v of f.vars) {
      this.slotOf.push(null);
      this.value.push(this.nothing);
      this.fixed.push(null);
      fn.variables.push(valueOf(v.mt));
    }
  }

  add(i: Ins): Ins {
    return this.at.append(i);
  }

  real(label: u32): u32 {
    while (this.f.alias[label] !== 0) label = this.f.alias[label];
    return label;
  }

  labelled(label: u32): Block {
    return (this.blockOf[this.real(label)] ??= this.fn.newBlock());
  }

  private isValue(v: u32): boolean {
    return (this.f.vars[v].fl & (C.V_ADDR | C.V_VOLATILE)) === 0 && this.f.vars[v].mt < Ty.Agg;
  }

  slot(v: u32): Ins {
    return (this.slotOf[v] ??= this.fn.newSlot(Math.max(this.f.vars[v].size, 1), this.f.vars[v].align, this.f.vars[v].numbers | 0));
  }

  plus(a: Ins, offset: i64): Ins {
    return offset === 0n ? a : this.add(this.fn.make2(Op.Add, Ty.I64, a, this.fn.const(Ty.I64, offset)));
  }

  private see(v: u32, value: Ins): Ins {
    if (this.forks.length > 0) {
      this.formerlySeen.push(v, this.seenIn[v]);
      this.formerValues.push(this.value[v]);
    }
    this.seenIn[v] = this.stretch;
    return (this.value[v] = value);
  }

  isUnused(label: u32): boolean {
    return this.blockOf[label] === null && this.state[label] < 2;
  }

  /** At a label. */
  goOnFrom(label: u32): void {
    const forks = this.forks;
    let at = this.isDead && this.at.pred.length === 1 && this.state[label] < 2 ? forks.length - 3 : -1;
    while (at >= 0 && forks[at] !== label) at -= 3;
    if (at < 0) return void (this.stretch = ++this.stretches);
    this.stretch = forks[at + 1];
    while (this.formerValues.length > forks[at + 2]) {
      const seen = this.formerlySeen.pop()!;
      const v = this.formerlySeen.pop()!;
      this.seenIn[v] = seen;
      this.value[v] = this.formerValues.pop()!;
    }
    forks.length = at;
  }

  read(v: u32): Ins {
    if (!this.isValue(v)) return this.load(this.f.vars[v].mt, this.slot(v), 0n, (this.f.vars[v].fl & C.V_VOLATILE) !== 0, 0);
    if (this.seenIn[v] === this.stretch) return this.value[v];
    if (this.fixed[v] !== null) return this.fixed[v]!;
    const get = this.add(this.fn.make(Op.Get, this.fn.variables[v]));
    get.x = v;
    this.isRead[v] = 1;
    return this.see(v, get);
  }

  write(v: u32, value: Ins): void {
    if (!this.isValue(v)) return this.store(this.f.vars[v].mt, this.slot(v), 0n, value, (this.f.vars[v].fl & C.V_VOLATILE) !== 0, 0);
    if (value.ty !== this.fn.variables[v]) value = this.add(this.fn.make1(Op.Bitcast, this.fn.variables[v], value));
    const known = this.setBy[v];
    if (known > 0 && this.setIn[known] === this.at) this.setTo[known] = value;
    else {
      this.setBy[v] = this.set.push(v) - 1;
      this.setIn.push(this.at);
      this.setTo.push(value);
    }
    this.see(v, value);
    if (value.floats && this.writes[v] === 1) this.fixed[v] = value;
  }

  load(mt: Ty, a: Ins, offset: i64, isVolatile: boolean, c: u32): Ins {
    if (mt === Ty.F80) throw new Refused("long double");
    const i = this.add(this.fn.load(mt, a, offset, c >>> C.SHIFT_OF_TAG));
    if (isVolatile) i.fl |= c === C.ORDERED ? Fl.Volatile | Fl.Writes : Fl.Volatile;
    else i.fl |= ((c & C.IS_BOOL) !== 0 ? Fl.Bool : 0) | ((c & C.ALIGNED) !== 0 ? Fl.Aligned : 0);
    return i;
  }

  store(mt: Ty, a: Ins, offset: i64, value: Ins, isVolatile: boolean, c: u32): void {
    if (mt === Ty.F80) throw new Refused("long double");
    const i = this.add(this.fn.store(mt, a, offset, value, c >>> C.SHIFT_OF_TAG));
    if (isVolatile) i.fl |= c === C.ORDERED ? Fl.Volatile | Fl.Reads : Fl.Volatile;
  }

  effect(op: Op, ty: Ty, fl: u16): Ins {
    const i = this.add(this.fn.make(op, ty));
    i.fl = fl;
    return i;
  }

  /** Nothing leads to what follows. */
  stop(op: Op): Ins {
    this.add(this.fn.make(op, Ty.Void));
    this.at = new Block(-1);
    this.isDead = true;
    return this.nothing;
  }
}

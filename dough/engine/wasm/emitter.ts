"use dough";
import { int, u64 } from "dough";
import { isRef, Op, slotsOf, T, Validator } from "./middle.ts";
import type { ValType } from "./middle.ts";

export const enum Held {
  /** In the register that belongs to its place on the stack. */
  Here,
  InLocal,
  Constant,
}

export class Operand implements Value {
  constructor(
    readonly held: Held,
    readonly type: ValType,
    readonly slot: u32,
    /** The constant, or the register of the local. */
    readonly bits: u64,
  ) {}
}

export class Label {
  at: int = -1;
  /** Where the distance goes, and where it is counted from. */
  readonly uses: u32[] = [];
}

const MOST_UNSETTLED = 24;

/** The stack of operands, of which as little as possible is really there. */
export abstract class Emitter extends Validator {
  readonly ops: u16[] = [];
  readonly stack: Operand[] = [];
  /** The first register that is free, and the most that it has been. */
  next: u32 = 0;
  frame: u32 = 0;
  /** What is below is in no local. */
  private settled: u32 = 0;
  /** Where the instruction begins that has computed the value on top, if nothing has happened since. */
  private lastStart: u32 = 0;
  private lastEnd: int = -1;
  private begun: u32 = 0;
  usesRefs = false;

  emit<A extends int[]>(op: Op, ...operands: A): void {
    this.begun = this.ops.length;
    this.ops.push(op);
    for (const n of operands) this.ops.push(n & 0xffff);
  }

  wide(n: int): void {
    this.ops.push(n & 0xffff, (n >>> 16) & 0xffff);
  }

  long(n: u64): void {
    this.wide(int(n & 0xffffffffn));
    this.wide(int(n >> 32n));
  }

  toFrom(l: Label, from: u32): void {
    if (l.at < 0) l.uses.push(this.ops.length, from);
    this.wide(l.at - from);
  }

  to(l: Label): void {
    this.toFrom(l, this.begun);
  }

  jump(l: Label): void {
    this.emit(Op.Jump);
    this.to(l);
  }

  place(l: Label): void {
    l.at = this.ops.length;
    for (let i = 0; i < l.uses.length; i += 2) {
      const distance = l.at - l.uses[i + 1];
      this.ops[l.uses[i]] = distance & 0xffff;
      this.ops[l.uses[i] + 1] = distance >>> 16;
    }
    this.lastEnd = -1;
  }

  hold(held: Held, type: ValType, bits: u64): u32 {
    const slot = this.next;
    this.stack.push(new Operand(held, type, slot, bits));
    this.usesRefs ||= isRef(type);
    this.next += slotsOf(type);
    if (this.next > this.frame) this.frame = this.next;
    return slot;
  }

  holdLocal(type: ValType, home: u32): void {
    if (this.stack.length - this.settled >= MOST_UNSETTLED) this.settleLocals();
    this.hold(Held.InLocal, type, u64(home));
  }

  take(): Operand {
    const o = this.stack.pop()!;
    this.next = o.slot;
    if (this.settled > this.stack.length) this.settled = this.stack.length;
    return o;
  }

  cutTo(height: u32): void {
    while (this.stack.length > height) this.take();
  }

  /** Begins an instruction that computes a value, which goes on the stack. */
  compute(op: Op, type: ValType): void {
    this.lastStart = this.ops.length;
    this.emit(op, this.hold(Held.Here, type, 0n));
  }

  computed(): void {
    this.lastEnd = this.ops.length;
  }

  /** The instruction that `o` comes from, if it is the last. */
  origin(o: Operand): Op {
    return o.held === Held.Here && this.lastEnd === this.ops.length && this.ops[this.lastStart + 1] === o.slot ? (this.ops[this.lastStart] as Op) : Op.Exit;
  }

  operandOfLast(i: u32): u16 {
    return this.ops[this.lastStart + i];
  }

  takeBackFrom(start: u32): void {
    this.ops.length = start;
    this.lastEnd = -1;
  }

  takeBackLast(): void {
    this.takeBackFrom(this.lastStart);
  }

  moveTo(register: u32, o: Operand): void {
    if (o.held === Held.Constant && o.bits <= 0xffffffffn) {
      this.emit(Op.Const32, register);
      this.wide(int(o.bits));
    } else if (o.held === Held.Constant) {
      this.emit(Op.Const64, register);
      this.long(o.bits);
    } else if (this.read(o) !== register) {
      this.emit(isRef(o.type) ? Op.MovRef : o.type === T.V128 ? Op.MovWide : Op.Mov, register, this.read(o));
    }
  }

  /** A register that has it. */
  read(o: Operand): u32 {
    if (o.held === Held.Constant) this.moveTo(o.slot, o);
    return o.held === Held.InLocal ? int(o.bits) : o.slot;
  }

  private settle(i: u32): void {
    const o = this.stack[i];
    if (o.held === Held.Here) return;
    this.moveTo(o.slot, o);
    this.stack[i] = new Operand(Held.Here, o.type, o.slot, 0n);
  }

  settleTop(count: u32): void {
    for (let i = this.stack.length - count; i < this.stack.length; i++) this.settle(i);
  }

  settleLocals(): void {
    for (let i = this.settled; i < this.stack.length; i++) if (this.stack[i].held === Held.InLocal) this.settle(i);
    this.settled = this.stack.length;
  }

  assign(home: u32, o: Operand): void {
    for (let i = this.settled; i < this.stack.length; i++) if (this.stack[i].held === Held.InLocal && int(this.stack[i].bits) === home) this.settle(i);
    if (this.origin(o) === Op.Exit) return this.moveTo(home, o);
    this.ops[this.lastStart + 1] = home & 0xffff;
    this.lastEnd = -1;
  }

  /** The first register of so many values, which are taken off. */
  takeInARow(count: u32): u32 {
    this.settleTop(count);
    this.cutTo(this.stack.length - count);
    return this.next;
  }

  /** What the validator has on top. */
  holdResults(count: u32): void {
    for (let i = this.types.length - count; i < this.types.length; i++) this.hold(Held.Here, this.types[i], 0n);
  }
}

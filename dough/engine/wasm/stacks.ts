"use dough";
import { areSubtypes, Body, DefType, H, Invalid, isDefaultable, isRef, isSubtype, Limits, nameOf, ref, T, TypeReader } from "./front.ts";
import type { ValType } from "./front.ts";

export const enum C {
  Function,
  Block,
  Loop,
  If,
  Else,
  Try,
  Catch,
  CatchAll,
  TryTable,
}

const NEVER = 2 ** 40;

export class Control {
  isUnreachable = false;
  /** Code that is made goes to its end. */
  isReached = false;
  /** When the first branch to its end was seen. */
  firstReached: int = NEVER;
  constructor(
    public kind: C,
    readonly type: DefType,
    /** Of the stack, without the parameters. */
    readonly height: u32,
    readonly initialized: u32,
    readonly assigned: u32,
    readonly wasLive: boolean,
  ) {}

  /** What a branch to it takes along. */
  carried(): View<ValType[]> {
    return this.kind === C.Loop ? this.type.params : this.type.results;
  }
}

export class CatchClause implements Value {
  constructor(
    /** -1 for all. */
    readonly tag: int,
    readonly givesException: boolean,
    readonly depth: u32,
  ) {}
}

export class MemArg implements Value {
  constructor(
    readonly memory: u32,
    readonly offset: u64,
  ) {}
}

/** The state of validation, and what those override that make something of the code. They hear only of what can be reached. */
export abstract class Stacks extends TypeReader {
  readonly types: ValType[] = [];
  readonly controls: Control[] = [];
  readonly locals: Gc<ValType[]> = [];
  /** It may be read before it is written. */
  readonly needsDefault: boolean[] = [];
  /** On all ways that lead here */
  readonly isSet: boolean[] = [];
  /** Those without a default, for which the rule is part of the language. */
  private readonly initialized: u32[] = [];
  /** The others, and when it happened. */
  private readonly assigned: u32[] = [];
  private readonly times: int[] = [];
  private time: int = 0;
  isLive = false;
  function: int = -1;
  start: u32 = 0;
  usesTry = false;
  usesTryTable = false;

  onStart(body: Body): void {}
  onConst(type: ValType, low: u64, high: u64): void {}
  onLocalGet(i: u32): void {}
  onLocalSet(i: u32, keeps: boolean): void {}
  onGlobalGet(i: u32): void {}
  onGlobalSet(i: u32): void {}
  onUnary(op: u32, result: ValType): void {}
  onBinary(op: u32, result: ValType): void {}
  onLoad(op: u32, result: ValType, at: MemArg): void {}
  onStore(op: u32, at: MemArg): void {}
  onDrop(): void {}
  onSelect(): void {}
  /** The value on top stays, as another type. */
  onRetype(type: ValType): void {}
  onBlock(c: Control): void {}
  onTryTable(c: Control, clauses: CatchClause[]): void {}
  /** For these four, `isLive` tells if the code before gets there. */
  onElse(c: Control): void {}
  onCatch(c: Control, tag: int): void {}
  onDelegate(c: Control, depth: u32): void {}
  onEnd(c: Control): void {}
  onBr(depth: u32): void {}
  onBrIf(depth: u32): void {}
  onBrTable(depths: u32[]): void {}
  onBrOnNull(depth: u32, ifNull: boolean): void {}
  onBrOnCast(depth: u32, to: ValType, ifFits: boolean): void {}
  onUnreachable(): void {}
  onThrow(tag: u32): void {}
  onThrowRef(): void {}
  onRethrow(depth: u32): void {}
  onCall(i: u32, isTail: boolean): void {}
  onCallIndirect(type: u32, table: u32, isTail: boolean): void {}
  onCallRef(type: u32, isTail: boolean): void {}
  /** It takes `inputs` values, and has put `outputs` on `types`. */
  onOther(op: u32, a: u32, b: u32, inputs: u32, outputs: u32): void {}
  onAccess(op: u32, at: MemArg, lane: u8, inputs: u32, outputs: u32): void {}

  invalid(what: string): never {
    throw new Invalid("WebAssembly.Module doesn't validate: " + what + (this.function < 0 ? "" : ", in function at index " + this.function));
  }

  malformed(what: string): never {
    if (this.function < 0) super.malformed(what);
    throw new Invalid("WebAssembly.Module doesn't parse at byte " + (this.at - this.start) + ": " + what + ", in function at index " + this.function);
  }

  show(t: ValType): string {
    return nameOf(t, this.m.types);
  }

  top(): Control {
    return this.controls[this.controls.length - 1];
  }

  push(t: ValType): void {
    this.types.push(t);
  }

  pushAll(types: ValType[]): void {
    for (const t of types) this.types.push(t);
  }

  popAny(what: string): ValType {
    const c = this.top();
    if (this.types.length > c.height) return this.types.pop()!;
    if (!c.isUnreachable) this.malformed("can't pop empty stack in " + what);
    return T.Bottom;
  }

  pop(expected: ValType, what: string): ValType {
    const t = this.popAny(what);
    if (t !== expected && !isSubtype(t, expected)) this.invalid(what + " to type " + this.show(t) + " expected " + this.show(expected));
    return t;
  }

  popValue(expected: ValType, what: string, part: string): void {
    const t = this.popAny(what);
    if (t !== expected && !isSubtype(t, expected)) this.invalid(what + part + " to type " + this.show(t) + " expected " + this.show(expected));
  }

  popRef(what: string): ValType {
    const t = this.popAny(what);
    if (t === T.Bottom) return ref(H.Bottom, false);
    if (!isRef(t)) this.invalid(what + (what === "ref.is_null" ? "" : " ref") + " to type " + this.show(t) + " expected a reference type");
    return t;
  }

  popArguments(types: ValType[], what: string): void {
    for (let i = types.length - 1; i >= 0; i--) {
      const t = this.popAny(what);
      if (!isSubtype(t, types[i])) this.invalid("argument type mismatch in " + what + ", got " + this.show(t) + ", expected " + this.show(types[i]));
    }
  }

  popResults(types: ValType[]): void {
    for (let i = types.length - 1; i >= 0; i--) {
      const t = this.popAny("branch");
      if (!isSubtype(t, types[i])) this.invalid("control flow returns with unexpected type. " + this.show(t) + " is not a " + this.show(types[i]));
    }
  }

  open(kind: C, type: DefType): Control {
    const c = new Control(kind, type, this.types.length, this.initialized.length, this.assigned.length, this.isLive);
    this.controls.push(c);
    this.pushAll(type.params);
    return c;
  }

  miscounted(c: Control, has: int): never {
    this.invalid(" block with type: " + c.type.toString() + " returns: " + c.type.results.length + " but stack has: " + has + " values");
  }

  /** The end of one of its parts. */
  finish(c: Control): void {
    const has = this.types.length - c.height;
    const wants = c.type.results.length;
    if (has > wants || (has < wants && !c.isUnreachable)) this.miscounted(c, has);
    this.popResults(c.type.results);
    while (this.initialized.length > c.initialized) this.isSet[this.initialized.pop()!] = false;
    this.reach(c);
  }

  reach(c: Control): void {
    if (this.isLive && !c.isReached) c.firstReached = this.time;
    c.isReached ||= this.isLive;
  }

  /** What was assigned before the first branch, and has counted as assigned ever since, is assigned on all ways. */
  forget(c: Control, since: int): void {
    while (this.assigned.length > c.assigned && this.times[this.times.length - 1] >= since) {
      this.times.pop();
      this.isSet[this.assigned.pop()!] = false;
    }
  }

  restart(c: Control, kind: C): void {
    this.forget(c, 0);
    c.kind = kind;
    c.isUnreachable = false;
    this.isLive = c.wasLive;
  }

  stop(): void {
    const c = this.top();
    this.types.length = c.height;
    c.isUnreachable = true;
    this.isLive = false;
  }

  outer(depth: u32): Control {
    return this.controls[this.controls.length - 1 - depth];
  }

  label(what: string): u32 {
    const depth = this.u32("get " + what);
    if (depth >= this.controls.length) this.malformed(what + " " + depth + " exceeds control stack size " + this.controls.length);
    const c = this.outer(depth);
    if (c.kind !== C.Loop) this.reach(c);
    return depth;
  }

  popCarried(depth: u32): void {
    const c = this.outer(depth);
    const has = this.types.length - this.top().height;
    if (has < c.carried().length && !this.top().isUnreachable) {
      const where = c.kind === C.Function ? "branch out of function" : "branch to block";
      this.invalid(where + " on expression stack of size " + has + ", but block, " + c.type.toString() + " expects " + c.carried().length + " values");
    }
    for (let i = c.carried().length - 1; i >= 0; i--) {
      const t = this.popAny("branch");
      if (isSubtype(t, c.carried()[i])) continue;
      if (c.kind === C.Function) this.invalid("control flow returns with unexpected type. " + this.show(t) + " is not a " + this.show(c.carried()[i]));
      const found = "Stack value has type " + this.show(t) + " but branch target expects a value of " + this.show(c.carried()[i]) + " at index " + i;
      this.invalid("branch's stack type is not a subtype of block's type branch target type. " + found);
    }
  }

  /** What stays on the stack if the branch is not taken has the types of the label. */
  mayBranch(depth: u32): void {
    this.popCarried(depth);
    this.pushAll(this.outer(depth).carried());
  }

  returnsAlike(type: DefType): void {
    if (!areSubtypes(type.results, this.controls[0].type.results)) this.invalid("tail call return type mismatch");
  }

  clear(params: ValType[]): void {
    this.types.length = this.controls.length = this.locals.length = this.needsDefault.length = this.isSet.length = 0;
    this.initialized.length = this.assigned.length = this.times.length = 0;
    for (const t of params) this.declare(t, true);
  }

  declare(t: ValType, isSet: boolean): void {
    this.locals.push(t);
    this.isSet.push(isSet);
    this.needsDefault.push(false);
  }

  local(): u32 {
    const i = this.u32("get index for local");
    if (i >= this.locals.length) this.invalid("attempt to use unknown local " + i + ", the number of locals is " + this.locals.length);
    return i;
  }

  reads(i: u32): void {
    if (this.isSet[i]) return;
    if (!isDefaultable(this.locals[i])) this.invalid("non-defaultable function local " + i + " is accessed before initialization");
    this.needsDefault[i] = true;
  }

  writes(i: u32): void {
    if (this.isSet[i]) return;
    this.isSet[i] = true;
    if (!isDefaultable(this.locals[i])) return void this.initialized.push(i);
    this.assigned.push(i);
    this.times.push(this.time++);
  }

  within(what: string, limit: int): u32 {
    const i = this.u32("parse " + what + " index");
    if (i >= limit) this.invalid(what + " index " + i + " is invalid, limit is " + limit);
    return i;
  }

  table(): u32 {
    return this.within("table", this.m.tables.length);
  }

  memory(): u32 {
    const i = this.u32("get memory index");
    if (i >= this.m.memories.length) this.invalid("memory index " + i + " is out of range");
    return i;
  }

  address(limits: Limits): ValType {
    return limits.is64 ? T.I64 : T.I32;
  }

  /** `size` is the logarithm. */
  memArg(size: u32, what: string): MemArg {
    if (this.m.memories.length === 0) this.malformed("load/store instruction without memory");
    const flags = this.u32("get load alignment");
    const alignment = flags < 128 ? flags & 63 : flags;
    const natural = "'s natural alignment " + (1 << size);
    if (what === "atomic op" && alignment !== size) this.malformed("byte alignment " + 2 ** alignment + " does not match against atomic op" + natural);
    if (alignment > size) this.malformed("byte alignment " + 2 ** alignment + " exceeds " + what + natural);
    const memory = flags >= 64 ? this.memory() : 0;
    const offset = this.u64("get load offset");
    if (offset > 0xffffffffn && !this.m.memories[memory].is64) this.malformed("can't get load offset");
    return new MemArg(memory, offset);
  }

  popAddress(at: MemArg, what: string): void {
    this.pop(this.address(this.m.memories[at.memory]), what);
  }

  other(op: u32, a: u32, b: u32, inputs: u32, outputs: u32): void {
    if (this.isLive) this.onOther(op, a, b, inputs, outputs);
  }
}

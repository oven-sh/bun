"use dough";
import { store16, store32 } from "dough";
import { ALL, Body, C, CatchClause, Control, DefType, EXNREF, Form, Held, isRef, Kind, Label, Module, Op, Operand } from "./middle.ts";
import { Prefix, References, Site, slotsOf, slotsOfAll, Sweep, T } from "./middle.ts";
import type { ValType } from "./middle.ts";

class Landing implements Value {
  constructor(
    readonly tag: u32,
    readonly target: Label,
    readonly values: u32,
    readonly exception: u32,
  ) {}
}

class Attempt {
  readonly label = new Label();
  readonly landings: Landing[] = [];
  constructor(public outer: Attempt | null) {}
}

class Frame {
  /** Where a branch to it goes. */
  readonly label = new Label();
  readonly otherwise = new Label();
  own: Attempt | null = null;
  /** The register with what it has caught. */
  exception: u32 = 0;
  /** Where the head of a loop is */
  head: u32 = 0;
  constructor(
    readonly height: u32,
    /** The register of the first parameter or result. */
    readonly slot: u32,
    /** What catches the exceptions of the code in it. */
    public innermost: Attempt | null,
  ) {}
}

class Translator extends References {
  private readonly frames: Frame[] = [];
  private readonly attempts: Attempt[] = [];
  private readonly homes: u32[] = [];
  /** Where exceptions land that make the function return. */
  private readonly exits: Landing[] = [];
  private link: u32 = 0;
  private func: u32 = 0;
  /** Where the instructions end. */
  last: u32 = 0;
  readonly rounds: u32[] = [];

  onStart(body: Body): void {
    this.func = body.index;
    this.link = body.type.link;
    for (const t of this.locals) {
      if (this.homes.length === body.type.params.length) this.next = this.link + 1;
      this.homes.push(this.next);
      this.next += slotsOf(t);
    }
    this.zero = Math.max(this.next, this.link + 1);
    this.frame = this.next = this.zero + 1;
    this.frames.push(new Frame(0, 0, null));
  }

  onLocalGet(i: u32): void {
    this.holdLocal(this.locals[i], this.homes[i]);
  }

  onLocalSet(i: u32, keeps: boolean): void {
    const o = this.take();
    this.assign(this.homes[i], o);
    if (keeps && o.held === Held.Constant) this.hold(o.held, o.type, o.bits);
    else if (keeps) this.onLocalGet(i);
  }

  onGlobalGet(i: u32): void {
    const g = this.m.globals[i];
    if (!g.isMutable && g.init?.form === Form.Bits) return this.onConst(g.type, g.init.low, 0n);
    if (g.type === T.V128) return this.onOther(0x23, i, 0, 0, 1);
    this.compute(isRef(g.type) ? Op.CellGet : g.place < 0 ? Op.SharedGet : g.place < 256 ? Op.NearGet : Op.GlobalGet, g.type);
    this.wide(g.place < 0 ? i : g.place);
    this.computed();
  }

  onGlobalSet(i: u32): void {
    const g = this.m.globals[i];
    if (g.type === T.V128) return this.onOther(0x24, i, 0, 1, 0);
    this.emit(isRef(g.type) ? Op.CellSet : g.place < 0 ? Op.SharedSet : g.place < 256 ? Op.NearSet : Op.GlobalSet, this.read(this.take()));
    this.wide(g.place < 0 ? i : g.place);
  }

  onDrop(): void {
    this.take();
  }

  onSelect(): void {
    const condition = this.read(this.take());
    const b = this.read(this.take());
    const first = this.take();
    const a = this.read(first);
    this.compute(isRef(first.type) ? Op.SelectRef : first.type === T.V128 ? Op.SelectWide : Op.Select, first.type);
    this.ops.push(a & 0xffff, b & 0xffff, condition & 0xffff);
    this.computed();
  }

  onOther(op: u32, a: u32, b: u32, inputs: u32, outputs: u32): void {
    if (op >= Prefix.Simd && op < Prefix.Atomic) return this.vectorOp(op - Prefix.Simd, a, inputs);
    if ((op === Prefix.Misc + 10 || op === Prefix.Misc + 11) && a === 0 && b === 0 && !this.m.memories[0].is64) {
      const count = this.read(this.take());
      const second = this.read(this.take());
      this.emit(op === Prefix.Misc + 10 ? Op.Copy : Op.Fill, this.read(this.take()), second);
      return void this.ops.push(count & 0xffff);
    }
    if (op >= Prefix.Misc + Sweep.Fill) {
      const count = this.read(this.take()), second = this.read(this.take()), to = this.read(this.take());
      this.compute(op === Prefix.Misc + Sweep.Fill ? Op.TryFill : Op.TryCopy, T.I32);
      this.ops.push(to & 0xffff, second & 0xffff, count & 0xffff, a & 0xffff);
      return this.computed();
    }
    if (this.wroteForReferences(op, a, b)) return;
    this.emit(Op.Other, this.takeInARow(inputs), op);
    this.wide(a);
    this.wide(b);
    this.holdResults(outputs);
  }

  private vectorOp(op: u32, lane: u32, inputs: u32): void {
    const c = inputs > 2 ? this.read(this.take()) : 0;
    const b = inputs > 1 ? this.read(this.take()) : 0;
    this.lanes(op, lane, this.types[this.types.length - 1], this.read(this.take()), b, c);
  }

  // ── blocks ──

  private current(): Frame {
    return this.frames[this.frames.length - 1];
  }

  private around(depth: u32): Frame {
    return this.frames[this.frames.length - 1 - depth];
  }

  private enter(c: Control): Frame {
    const count = c.type.params.length;
    this.settleLocals();
    this.settleTop(count);
    const f = new Frame(this.stack.length - count, this.next - c.type.paramSlots, this.current().innermost);
    if (c.kind === C.Try || c.kind === C.TryTable) {
      const own = new Attempt(f.innermost);
      this.attempts.push(own);
      f.own = f.innermost = own;
    }
    this.frames.push(f);
    return f;
  }

  onBlock(c: Control): void {
    if (c.kind !== C.If) {
      const f = this.enter(c);
      if (c.kind !== C.Loop) return;
      this.place(f.label);
      this.rounds.push((f.head = this.ops.length), this.at);
      this.emit(Op.Round, this.link, 0, 0, 0, Op.Look);
      return this.wide(this.func);
    }
    const test = this.takeTest();
    this.jumpIf(test.opposite(), this.enter(c).otherwise);
  }

  onTryTable(c: Control, clauses: CatchClause[]): void {
    const f = this.enter(c);
    for (const clause of clauses) {
      const to = this.around(clause.depth + 1);
      const returns = to === this.frames[0];
      const values = returns ? this.next : to.slot;
      const count = clause.tag < 0 ? 0 : this.m.tags[clause.tag].paramSlots;
      const landing = new Landing(clause.tag < 0 ? ALL : clause.tag, returns ? new Label() : to.label, values, clause.givesException ? values + count : 0);
      f.own!.landings.push(landing);
      if (returns) this.exits.push(landing);
      this.usesRefs = true;
    }
  }

  private holdAll(types: ValType[]): void {
    for (const t of types) this.hold(Held.Here, t, 0n);
  }

  /** The values on top, which stay there. */
  private carry(count: u32, slot: u32): void {
    let to = slot;
    for (let i = this.stack.length - count; i < this.stack.length; i++) {
      this.moveTo(to, this.stack[i]);
      to += slotsOf(this.stack[i].type);
    }
  }

  private leavePart(c: Control): Frame {
    const f = this.current();
    if (this.isLive) this.carry(c.type.results.length, f.slot);
    if (this.isLive) this.jump(f.label);
    this.cutTo(f.height);
    return f;
  }

  onElse(c: Control): void {
    this.place(this.leavePart(c).otherwise);
    this.holdAll(c.type.params);
  }

  onCatch(c: Control, tag: int): void {
    const f = this.leavePart(c);
    const landing = new Landing(tag < 0 ? ALL : tag, new Label(), f.slot + 1, f.slot);
    f.innermost = f.own!.outer;
    f.own!.landings.push(landing);
    f.exception = this.hold(Held.Here, EXNREF, 0n);
    if (tag >= 0) this.holdAll(this.m.tags[tag].params);
    this.place(landing.target);
  }

  onDelegate(c: Control, depth: u32): void {
    this.current().own!.outer = this.around(depth + 1).innermost;
    this.onEnd(c);
  }

  onEnd(c: Control): void {
    if (c.kind === C.Function) return this.isLive ? this.leave() : undefined;
    const f = this.frames.pop()!;
    if (c.kind === C.Loop) this.ops[f.head + 4] = Math.min((this.ops.length - f.head) >> 4, 0xffff);
    if (c.kind === C.Loop && this.isLive) return;
    if (this.isLive) this.carry(c.type.results.length, f.slot);
    this.cutTo(f.height);
    if (c.kind === C.If) this.place(f.otherwise);
    if (c.kind !== C.Loop) this.place(f.label);
    this.holdAll(c.type.results);
  }

  // ── branches ──

  /** If there are several results, they have been settled. */
  private returnTop(count: u32): void {
    const last = count === 1 ? this.stack[this.stack.length - 1].type : T.V128;
    if (last !== T.V128 && !isRef(last)) return this.emit(Op.Return1, this.link, this.read(this.stack[this.stack.length - 1]));
    this.carry(count, 0);
    this.emit(Op.Return0, this.link);
  }

  private leave(): void {
    const count = this.controls[0].type.results.length;
    if (count > 1) this.settleTop(count);
    this.returnTop(count);
  }

  private isDirect(depth: u32): boolean {
    const f = this.around(depth);
    const count = this.outer(depth).carried().length;
    if (f === this.frames[0] && count > 1) this.settleTop(count);
    if (f === this.frames[0] || count === 0) return f !== this.frames[0];
    for (let i = this.stack.length - count; i < this.stack.length; i++) if (this.stack[i].held !== Held.Here) return false;
    return this.stack[this.stack.length - count].slot === f.slot;
  }

  onBr(depth: u32): void {
    const f = this.around(depth);
    if (f === this.frames[0]) return this.leave();
    this.carry(this.outer(depth).carried().length, f.slot);
    this.jump(f.label);
  }

  /** `jump` makes one that is taken if the branch is, or if it is not. */
  private branchIf(depth: u32, jump: (ifTaken: boolean, to: Label) => void): void {
    if (this.isDirect(depth)) return jump(true, this.around(depth).label);
    const skip = new Label();
    jump(false, skip);
    this.onBr(depth);
    this.place(skip);
  }

  onBrIf(depth: u32): void {
    const test = this.takeTest();
    this.branchIf(depth, (ifTaken, to) => this.jumpIf(ifTaken ? test : test.opposite(), to));
  }

  onBrTable(depths: u32[]): void {
    const index = this.read(this.take());
    this.settleTop(this.outer(depths[0]).carried().length);
    const detours = new Map<u32, Label>();
    for (const depth of depths) if (!detours.has(depth) && !this.isDirect(depth)) detours.set(depth, new Label());
    this.emit(Op.BrTable, index);
    this.wide(depths.length - 1);
    for (const depth of depths) this.to(detours.get(depth) ?? this.around(depth).label);
    for (const [depth, label] of detours) {
      this.place(label);
      this.onBr(depth);
    }
  }

  onBrOnNull(depth: u32, ifNull: boolean): void {
    const o = this.stack[this.stack.length - 1];
    if (ifNull) this.take();
    this.branchIf(depth, (ifTaken, to) => {
      this.emit(ifTaken === ifNull ? Op.JNull : Op.JNotNull, this.read(o));
      this.to(to);
    });
    if (ifNull) this.hold(o.held, o.type, o.bits);
    else this.take();
  }

  onBrOnCast(depth: u32, type: ValType, ifFits: boolean): void {
    this.branchIf(depth, (ifTaken, to) => {
      this.emit(ifTaken === ifFits ? Op.JFits : Op.JNotFits, this.read(this.stack[this.stack.length - 1]));
      this.wide(this.castTo(type, 0));
      this.to(to);
    });
  }

  onUnreachable(): void {
    this.emit(Op.Unreachable);
  }

  // ── what an exception can come out of ──

  private site(first: u32 = 0): void {
    const innermost = this.current().innermost;
    this.ops.push(this.link & 0xffff);
    if (innermost === null) this.wide(0);
    else this.toFrom(innermost.label, this.ops.length + Site.Try);
    this.ops.push(first & 0xffff, Op.Ascend);
  }

  onThrow(tag: u32): void {
    this.emit(Op.Throw, this.takeInARow(this.m.tags[tag].params.length));
    this.wide(tag);
    this.site();
  }

  onThrowRef(): void {
    this.emit(Op.ThrowRef, this.read(this.take()));
    this.site();
  }

  onRethrow(depth: u32): void {
    this.emit(Op.ThrowRef, this.around(depth).exception);
    this.site();
  }

  private pass(type: DefType): u32 {
    const first = this.takeInARow(type.params.length);
    this.frame = Math.max(this.frame, first + type.link + 1);
    return first;
  }

  private called(type: DefType): void {
    this.site(this.next);
    this.holdAll(type.results);
  }

  /** The arguments take the place of the frame. The link is kept above them, and above `next`. */
  private passDown(type: DefType, above: u32): u32 {
    const kept = Math.max(this.next + above, type.link + 1);
    this.frame = Math.max(this.frame, kept + 1);
    this.settleTop(type.params.length);
    this.emit(Op.Mov, kept, this.link);
    this.carry(type.params.length, 0);
    return kept;
  }

  /** Where a function or a type is named by its number in the module */
  readonly calls: u32[] = [];
  readonly signatures: u32[] = [];
  callsBlindly = false;

  onCall(i: u32, isTail: boolean): void {
    const type = this.m.funcs[i];
    const isImported = i < this.m.imported[Kind.Func];
    const first = isTail ? this.passDown(type, 0) : this.pass(type);
    if (isImported) this.emit(isTail ? Op.TailImport : Op.CallImport, first);
    else this.emit(isTail ? Op.TailCall : Op.Call, first, isTail ? type.link : first + type.link);
    if (!isImported) this.calls.push(this.ops.length);
    this.wide(i);
    if (!isTail) this.called(type);
  }

  /** The register that tells whom to call. No argument is moved there. */
  private takeCallee(isTail: boolean): u32 {
    this.callsBlindly = true;
    if (isTail) this.settleTop(1);
    return this.read(this.take());
  }

  onCallIndirect(i: u32, table: u32, isTail: boolean): void {
    const type = this.m.types[i];
    const index = this.takeCallee(isTail);
    const first = isTail ? this.passDown(type, 1) : this.pass(type);
    if (isTail) this.emit(Op.TailIndirect, first, index);
    else this.emit(Op.CallIndirect, first, first + type.link, index);
    this.signatures.push(this.ops.length);
    this.wide(i);
    this.wide(table);
    if (!isTail) this.called(type);
  }

  onCallRef(i: u32, isTail: boolean): void {
    const type = this.m.types[i];
    const callee = this.takeCallee(isTail);
    if (isTail) return this.emit(Op.TailRef, this.passDown(type, 1), callee);
    const first = this.pass(type);
    this.emit(Op.CallRef, first, first + type.link, callee);
    this.signatures.push(this.ops.length);
    this.wide(i);
    this.called(type);
  }

  // ── what comes before and after ──

  private epilogue(results: ValType[]): void {
    for (const exit of this.exits) {
      this.cutTo(0);
      this.next = exit.values;
      this.place(exit.target);
      this.holdAll(results);
      this.returnTop(results.length);
    }
    this.emit(Op.Unreachable);
    this.last = this.ops.length;
    for (const a of this.attempts.reverse()) {
      if (a.label.uses.length === 0) continue;
      this.place(a.label);
      if (a.outer === null) this.wide(0);
      else this.toFrom(a.outer.label, a.label.at);
      this.ops.push(a.landings.length & 0xffff);
      for (const l of a.landings) {
        this.wide(l.tag);
        this.toFrom(l.target, a.label.at);
        this.ops.push(l.values & 0xffff, l.exception & 0xffff);
      }
    }
  }

  private prologue(params: u32): u16[] {
    const ops: u16[] = [Op.Look, this.func & 0xffff, this.func >>> 16];
    let last = Op.Exit;
    const clear = (type: ValType, home: u32): void => {
      const op = isRef(type) ? Op.ClearRefs : Op.Zero;
      if (op !== last || ops[ops.length - 1] + 2 < home) ops.push(op, home, 0);
      ops[ops.length - 1] = home + slotsOf(type);
      last = op;
    };
    for (let i = params; i < this.locals.length; i++) if (this.needsDefault[i]) clear(this.locals[i], this.homes[i]);
    if (this.usesZero) clear(T.I32, this.zero);
    return ops;
  }

  /** What comes ahead of `ops`, or null if it is too large. */
  run(body: Body): u16[] | null {
    this.isLive = true;
    this.validate(body);
    this.epilogue(body.type.results);
    return this.frame > 0xffff ? null : this.prologue(body.type.params.length);
  }
}

/** A translation begins with these words of 32 bits. Lists of such words follow, in this order, and then the code. */
export const enum Head {
  Rounds,
  Calls,
  Signatures,
  Casts,
  Size,
  Last,
  Temporaries,
  Flags,
  End,
}

export const enum Has {
  Refs = 1,
  Zero = 2,
  BlindCalls = 4,
}

export function translate(m: Module, body: Body): Uint8Array {
  const t = new Translator(m, 0, 0), first = t.run(body), refs = t.usesRefs || body.type.hasRefs ? Has.Refs : 0;
  if (first === null) return new Uint8Array([0, 0, 0, 0, 1, 1, 0, refs, Op.TooLarge].flatMap(n => [n & 255, n >> 8, 0, 0]));
  const flags = refs | (t.usesZero ? Has.Zero : 0) | (t.callsBlindly ? Has.BlindCalls : 0);
  const size = first.length + t.ops.length, words = Head.End + t.rounds.length + t.calls.length + t.signatures.length + t.casts.length;
  const made = new Uint8Array(4 * words + 2 * size);
  let at = -4;
  const word = (n: int): void => store32(made, (at += 4), n >>> 0);
  for (const n of [t.rounds.length, t.calls.length, t.signatures.length, t.casts.length]) word(n);
  for (const n of [size, t.last + first.length, t.zero + 1, flags]) word(n);
  for (const [i, n] of t.rounds.entries()) word(i % 2 === 0 ? n + first.length : n);
  for (const n of t.calls) word(n + first.length);
  for (const n of t.signatures) word(n + first.length);
  for (const n of t.casts) word(n + first.length);
  at += 2;
  for (const n of first) store16(made, (at += 2), n);
  for (const n of t.ops) store16(made, (at += 2), n);
  return made;
}

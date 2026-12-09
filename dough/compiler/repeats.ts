"use dough";
import { Facts, Writes } from "./facts.ts";
import { copyOf, countDefinitions } from "./inline.ts";
import { Block, Fn, Ins, Op, PK, VK, Var, successors } from "./ir.ts";
import { eachNext, layOut } from "./order.ts";
import { Memory, Reads, isOfValues } from "./reads.ts";
import { TK } from "./types.ts";

class Found implements Value {
  constructor(
    readonly text: string,
    readonly v: Var,
    readonly reads: Reads,
  ) {}
}

class State {
  /** Of the variables that are set more than once. */
  numbers = new Map<Var, int>();
  found: Found[] = [];

  copy(): State {
    const s = new State();
    s.numbers = new Map<Var, int>(this.numbers);
    s.found = this.found.slice();
    return s;
  }
}

const MOST = 48;

/** A call that only reads is not made again for as long as nothing of that is written. What is equal has the same number. */
export class Repeats {
  private readonly numbers = new Map<Var, int>();
  private readonly timeless = new Map<string, int>();
  private readonly starts = new Map<Block, State>();
  private s = new State();
  private count = 0;

  constructor(
    private readonly facts: Facts,
    private readonly memory: Memory,
  ) {}

  private onlyReads(ins: Ins): boolean {
    const t = ins.dst?.type, ts = this.facts.p.types;
    return ins.op === Op.Call && t !== undefined && ts.isCopy(t) && !ts.holdsView(t) && t.open === null && (isOfValues(ins.fn!) || this.memory.readsOf(ins.fn!) !== null);
  }

  private named(text: string): int {
    let n = this.timeless.get(text);
    if (n === undefined) this.timeless.set(text, (n = this.count++));
    return n;
  }

  private numberOf(v: Var): int {
    if (v.kind === VK.Const) return v.cell !== null ? this.count++ : this.named("c" + v.type.id + ":" + (Object.is(v.num, -0) ? "-0" : v.num) + v.str);
    if (v.addressed || v.zeroed) return this.count++;
    const numbers = v.defs > 1 ? this.s.numbers : this.numbers;
    let n = numbers.get(v);
    if (n === undefined) numbers.set(v, (n = this.count++));
    return n;
  }

  private textOf(ins: Ins): string {
    let text = ins.op + "," + ins.sub + "," + ins.dst!.type.id + "," + ins.name + (ins.fn?.id ?? "") + (ins.ty?.id ?? "") + (ins.wraps ? "w" : "");
    for (const v of [ins.a, ins.b, ...ins.args]) if (v !== null) text += " " + this.numberOf(v);
    const place = ins.place;
    if (place === null) return text;
    const isThrough = place.deref || place.base.type.kind === TK.Slice || !place.base.addressed;
    text += place.base.kind === VK.Global ? " g" + place.base.id : isThrough ? " *" + this.numberOf(place.base) : " v" + place.base.id;
    for (const s of place.projs) text += s.kind === PK.Field ? "." + s.field!.key : s.kind === PK.Index ? "[" + this.numberOf(s.index!) : "*";
    return text;
  }

  private forget(w: Writes): void {
    this.s.found = this.s.found.filter(f => !f.reads.isChangedBy(w));
  }

  private valueOf(ins: Ins): int {
    const dst = ins.dst!, reads = new Reads();
    if (ins.op === Op.Mov) return this.numberOf(ins.a!);
    if (ins.op === Op.Zero || !this.facts.p.types.isCopy(dst.type) || !this.memory.note(ins, reads)) return this.count++;
    const text = this.textOf(ins.op === Op.Addr ? this.asBorrow(ins) : ins);
    if (reads.isNothing && ins.op !== Op.Call) return this.named(text);
    const known = this.s.found.find(f => f.text === text);
    if (known === undefined) {
      if (this.s.found.length >= MOST) this.s.found.shift();
      if (dst.defs === 1 && !dst.addressed && !dst.zeroed) this.s.found.push(new Found(text, dst, reads));
      return this.count++;
    }
    if (this.onlyReads(ins)) {
      ins.op = Op.Mov;
      ins.a = known.v;
      ins.fn = null;
      ins.args = [];
    }
    return this.numberOf(known.v);
  }

  private asBorrow(ins: Ins): Ins {
    const same = new Ins(Op.Borrow, ins.pos);
    same.dst = ins.dst;
    same.place = ins.place;
    return same;
  }

  private flow(to: Block, s: State): void {
    const old = this.starts.get(to);
    if (old === undefined) return void this.starts.set(to, s.copy());
    for (const [v, n] of old.numbers) if (s.numbers.get(v) !== n) old.numbers.delete(v);
    old.found = old.found.filter(f => s.found.some(g => g.v === f.v));
  }

  private enterLoop(fn: Fn, head: Block): void {
    const w = new Writes();
    for (const b of fn.blocks.slice(head.order, head.loopEnd)) {
      for (const ins of b.ins) {
        this.memory.noteWrites(ins, w);
        if (ins.op === Op.Suspend) this.s.found.length = 0;
        if (ins.dst !== null) this.s.numbers.delete(ins.dst);
        if (ins.place !== null) this.s.numbers.delete(ins.place.base);
      }
    }
    this.forget(w);
  }

  private step(ins: Ins): void {
    const n = ins.dst === null ? -1 : this.valueOf(ins);
    if (this.s.found.length > 0) {
      const w = new Writes();
      this.memory.noteWrites(ins, w);
      this.forget(w);
    }
    if (ins.op === Op.Suspend) this.s.found.length = 0;
    if (ins.op === Op.Store || ins.op === Op.MoveIn || ins.op === Op.MoveOut) this.s.numbers.delete(ins.place!.base);
    if (ins.throws && ins.handler !== null) this.flow(ins.handler, this.s);
    if (ins.dst !== null) (ins.dst.defs > 1 ? this.s.numbers : this.numbers).set(ins.dst, n);
  }

  /** The way back leads to the start of a loop that has no other way in. */
  private isOrderly(fn: Fn): boolean {
    let isSo = true;
    for (const b of fn.blocks) {
      const see = (to: Block): void => void (isSo &&= to.order > b.order || (to.isLoop && b.order < to.loopEnd));
      successors(b.last(), see);
      for (const ins of b.ins) if (ins.throws && ins.handler !== null) see(ins.handler);
    }
    return isSo;
  }

  /** `if (!has) add; get`: the way that has changed nothing knows the answer. Each way gets its own copy of the question. */
  private askOnEachWay(fn: Fn): void {
    const ways = new Map<Block, Block[]>();
    for (const b of fn.blocks) eachNext(b, to => void (ways.has(to) ? ways.get(to)!.push(b) : ways.set(to, [b])));
    const isPlain = (ins: Ins): boolean =>
      (ins.op === Op.Mov || ins.op === Op.Borrow || (ins.op === Op.Conv && !ins.checked)) &&
      this.facts.p.types.isCopy(ins.dst!.type) &&
      (ins.place === null || ins.place.projs.every(s => s.kind === PK.Field));
    const before = (w: Block): Block => (w.ins.length === 1 && ways.get(w)?.length === 1 ? ways.get(w)![0] : w);
    let isChanged = false;
    for (const b of fn.blocks.slice()) {
      const at = b.ins.findIndex(ins => !isPlain(ins));
      if (at < 0) continue;
      const call = b.ins[at], from = ways.get(b)?.slice() ?? [];
      if (b.isLoop || at > 6 || from.length < 2 || from.length > 3 || !this.onlyReads(call)) continue;
      if (from.some(w => w.last().op > Op.Br || w.order > b.order || w.ins.some(ins => ins.handler === b))) continue;
      if (!from.some(w => before(w).last().op === Op.Br && before(w).ins.some(ins => ins.fn === call.fn))) continue;
      const first = b.ins.splice(0, at + 1);
      for (const w of from) {
        const own = new Block(this.facts.p.nextVar++), leave = new Ins(Op.Jmp, call.pos);
        leave.to = b;
        own.ins = [...first.map(ins => copyOf(ins, v => v, t => t)), leave];
        own.cold = w.cold;
        if (w.last().to === b) w.last().to = own;
        else w.last().other = own;
        fn.blocks.push(own);
      }
      isChanged = true;
    }
    if (!isChanged) return;
    layOut(fn);
    for (const b of fn.blocks) b.after = b.isLoop ? (fn.blocks.at(b.loopEnd) ?? null) : null;
  }

  run(fn: Fn): void {
    const called = new Set<Fn>();
    let isAgain = false;
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        if (!this.onlyReads(ins)) continue;
        isAgain ||= called.has(ins.fn!);
        called.add(ins.fn!);
      }
    }
    if (!isAgain || !this.isOrderly(fn)) return;
    this.askOnEachWay(fn);
    countDefinitions(fn);
    this.numbers.clear();
    this.timeless.clear();
    this.starts.clear();
    this.starts.set(fn.blocks[0], new State());
    for (const b of fn.blocks) {
      const start = this.starts.get(b);
      if (start === undefined) continue;
      this.s = start;
      if (b.isLoop) this.enterLoop(fn, b);
      for (const ins of b.ins) this.step(ins);
      successors(b.last(), to => void (to.order > b.order && this.flow(to, this.s)));
      this.starts.delete(b);
    }
  }
}

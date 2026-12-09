"use dough";
import { copyOf, countDefinitions } from "./inline.ts";
import { Block, Fn, Ins, Op, VK, Var } from "./ir.ts";
import { eachNext, layOut } from "./order.ts";
import { Program } from "./program.ts";
import { eachOperand } from "./template.ts";
import { TK } from "./types.ts";

const LARGEST = 80, COPIES = 4;

/** A loop that asks for the class of the same object in every round, to get round a call, is there twice, and the question comes before it. */
export class Unswitch {
  private readonly set = new Set<Var>();

  constructor(private readonly p: Program) {}

  /** What `b` ends with a question about, if that is the same in every round. */
  private subjectOf(b: Block): Var | null {
    const test = b.last().op === Op.Br && b.last().a!.defs === 1 ? b.last().a!.def : null;
    if (test?.op !== Op.Is || test!.name !== "" || test!.ty!.kind !== TK.Class || test!.ty!.cls!.isStage || !b.ins.includes(test!)) return null;
    let v = test!.a!;
    while (this.set.has(v) && v.defs === 1 && v.def!.op === Op.Mov && v.def!.a!.type === v.type) v = v.def!.a!;
    return this.set.has(v) || v.kind >= VK.Global || v.addressed || v.zeroed || v.type.kind === TK.Union || v.type.kind === TK.Any ? null : v;
  }

  private callsSoon(from: Block): boolean {
    for (let b = from, left = 5; left > 0; left--) {
      if (b.ins.some(ins => ins.op >= Op.Call && ins.op <= Op.CallValue)) return true;
      if (b.last().op !== Op.Br || b.last().a!.def?.op !== Op.Is) return false;
      b = b.last().other!;
    }
    return false;
  }

  private decide(end: Ins, holds: boolean): void {
    if (!holds) end.to = end.other;
    end.op = Op.Jmp;
    end.a = end.other = null;
  }

  /** What can still run. */
  private left(body: Block[]): Block[] {
    const live = new Set<Block>([body[0]]);
    for (const b of live) eachNext(b, to => void (body.includes(to) && live.add(to)));
    return body.filter(b => live.has(b));
  }

  private newBlock(fn: Fn, like: Block): Block {
    const b = new Block(this.p.nextVar++);
    b.cold = like.cold;
    b.isLoop = like.isLoop;
    fn.blocks.push(b);
    return b;
  }

  /** Returns how many copies may still be made. */
  private split(fn: Fn, before: Block, body: Block[], only: Var | null, room: int): int {
    countDefinitions(fn);
    this.set.clear();
    for (const b of body) for (const ins of b.ins) if (ins.dst !== null) this.set.add(ins.dst);
    const asks = room === 0 ? undefined : body.find(b => this.subjectOf(b) !== null && (only ?? this.subjectOf(b)) === this.subjectOf(b) && this.callsSoon(b.last().other!) && !this.callsSoon(b.last().to!));
    if (asks === undefined) return room;
    const subject = this.subjectOf(asks)!, question = asks.last().a!.def!, same = body.filter(b => this.subjectOf(b) === subject && b.last().a!.def!.ty === question.ty);
    const outside = new Set<Var>(), names = new Map<Var, Var>(), copies = new Map<Block, Block>();
    for (const b of fn.blocks) if (!body.includes(b)) for (const ins of b.ins) eachOperand(ins, v => void outside.add(v));
    for (const v of this.set) {
      if (v.defs > 1 || outside.has(v) || v.addressed) continue;
      names.set(v, new Var(fn.vars.length, VK.Temp, v.type));
      names.get(v)!.zeroed = v.zeroed;
      fn.vars.push(names.get(v)!);
    }
    for (const b of body) copies.set(b, this.newBlock(fn, b));
    for (const [b, copy] of copies) for (const ins of b.ins) copy.ins.push(copyOf(ins, v => names.get(v) ?? v, t => copies.get(t) ?? t));
    for (const b of same) {
      this.decide(copies.get(b)!.last(), true);
      this.decide(b.last(), false);
    }
    const test = copyOf(question, v => v, t => t), end = before.last(), yes = this.newBlock(fn, before), no = this.newBlock(fn, before);
    fn.vars.push((test.dst = new Var(fn.vars.length, VK.Temp, this.p.types.bool)));
    test.a = subject;
    yes.isLoop = no.isLoop = false;
    yes.ins.push(copyOf(end, v => v, () => copies.get(body[0])!));
    no.ins.push(copyOf(end, v => v, t => t));
    before.ins.splice(before.ins.length - 1, 0, test);
    end.op = Op.Br;
    end.a = test.dst;
    end.to = yes;
    end.other = no;
    const fast = this.left([...copies.values()]), slow = this.left(body), gone = new Set<Block>([...copies.values(), ...body]);
    for (const b of [...fast, ...slow]) gone.delete(b);
    fn.blocks = fn.blocks.filter(b => !gone.has(b));
    return this.split(fn, no, slow, subject, this.split(fn, yes, fast, null, room - 1));
  }

  run(fn: Fn): void {
    const isInner = (b: Block): boolean => b.isLoop && !b.cold && !fn.blocks.slice(b.order + 1, b.loopEnd).some(inner => inner.isLoop);
    if (fn.isTable || fn.cold || fn.resumable || fn.directives.includes("use threaded") || !fn.blocks.some(b => b.ins.at(-2)?.op === Op.Is)) return;
    let isChanged = false;
    for (const body of fn.blocks.filter(isInner).map(head => fn.blocks.slice(head.order, head.loopEnd))) {
      const size = body.reduce<int>((n, b) => n + b.ins.length, 0), ways: Block[] = [];
      if (size > LARGEST || !body.some(b => b.ins.at(-2)?.op === Op.Is)) continue;
      for (const b of fn.blocks) if (!body.includes(b)) eachNext(b, to => void (body.includes(to) && ways.push(b)));
      if (ways.length !== 1 || ways[0].last().op !== Op.Jmp || ways[0].last().to !== body[0]) continue;
      const room = size * 2 > LARGEST ? 2 : COPIES;
      isChanged = this.split(fn, ways[0], body, null, room) < room || isChanged;
    }
    if (!isChanged) return;
    layOut(fn);
    for (const b of fn.blocks) b.after = b.isLoop ? (fn.blocks.at(b.loopEnd) ?? null) : null;
  }
}

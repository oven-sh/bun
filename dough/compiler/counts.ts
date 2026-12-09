"use dough";
import { countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, Op, Var, VK } from "./ir.ts";
import { eachNext } from "./order.ts";
import { Program } from "./program.ts";
import { Maker } from "./spans.ts";
import { eachOperand } from "./template.ts";

function isMove(ins: Ins | undefined, to: Var | null, from: Var | null): boolean {
  return ins?.op === Op.Mov && ins!.dst === to && ins!.a === from;
}

/** `if (c) n += m` becomes `n += c ? m : 0`, where all that is asked besides is whether the sum is too large. */
class Counts extends Maker {
  private readonly ways = new Map<Block, int>();
  private readonly uses = new Map<Var, int>();

  private block(last: Ins, isCold: boolean): Block {
    const b = new Block(this.fn.blocks.length);
    b.cold = isCold;
    b.ins.push(last);
    this.fn.blocks.push(b);
    return b;
  }

  private end(op: Op, test: Var | null, to: Block | null, other: Block | null): Ins {
    const ins = new Ins(op, this.like.pos);
    ins.module = this.like.module;
    ins.a = test;
    ins.to = to;
    ins.other = other;
    return ins;
  }

  /** The way on which `more` gets its value. */
  private way(more: Var, value: Var, next: Block): Block {
    const b = this.block(this.end(Op.Jmp, null, next, null), false);
    b.isUnsettled = next.isUnsettled;
    b.ins.unshift(this.made(Op.Mov, B.Add, more.type, value, null, this.like));
    b.ins[0].dst = more;
    return b;
  }

  private merge(choice: Ins, adds: Block, skips: Block): boolean {
    const i32 = this.p.types.i32, [sum, fits, asks] = [adds.ins.at(-3), adds.ins.at(-2), adds.last()], goesOn = asks.to;
    if (sum?.op !== Op.Bin || sum!.sub > B.Sub || sum!.checked || fits?.op !== Op.Is || fits!.ty !== i32 || fits!.a !== sum!.dst || asks.op !== Op.Br || asks.a !== fits!.dst) return false;
    if (adds.ins.length > 4 || goesOn!.ins.length !== 3 || !asks.other!.cold || [adds, goesOn!].some(b => b.cold || this.ways.get(b) !== 1)) return false;
    const [cut, keep, jump] = goesOn!.ins, n = keep.dst, old = sum!.a!, by = sum!.b!;
    if (cut.op !== Op.Conv || cut.a !== sum!.dst || !isMove(keep, n, cut.dst) || this.uses.get(cut.dst!) !== 1 || jump.op !== Op.Jmp || n!.type !== i32) return false;
    const isAtHome = adds.ins.length === 4 && isMove(adds.ins[0], old, n) && (skips === jump.to || skips.ins.length === 1);
    const isOnItsWay = adds.ins.length === 3 && old.defs === 1 && skips.ins.length === 2 && isMove(skips.ins[0], n, old);
    if (!(isAtHome || isOnItsWay) || (skips !== jump.to && (skips.last().op !== Op.Jmp || skips.last().to !== jump.to))) return false;
    if (!this.p.types.isSubtype(by.type, i32) || !this.p.types.isSubtype(old.type, i32) || (by.kind !== VK.Const && (by.defs !== 1 || by === old))) return false;
    this.like = choice;
    const more = this.made(Op.Mov, B.Add, this.p.types.range(Math.min(by.type.lo, 0), Math.max(by.type.hi, 0)), by, null, choice).dst!;
    more.isWide = false;
    sum!.b = more;
    sum!.dst!.type = this.p.types.range(Math.min(sum!.dst!.type.lo, old.type.lo), Math.max(sum!.dst!.type.hi, old.type.hi));
    cut.dst!.type = i32;
    const never = this.block(this.end(Op.Trap, null, null, null), true), isYes = choice.to === adds;
    asks.other = this.block(this.end(Op.Br, choice.a, isYes ? asks.other : never, isYes ? never : asks.other), true);
    asks.other.isUnsettled = adds.isUnsettled;
    choice.to = this.way(more, isYes ? by : this.number(0), adds);
    choice.other = this.way(more, isYes ? this.number(0) : by, adds);
    choice.chance = -1;
    return true;
  }

  run(): boolean {
    for (const b of this.fn.blocks) {
      eachNext(b, next => void this.ways.set(next, (this.ways.get(next) ?? 0) + 1));
      for (const ins of b.ins) eachOperand(ins, v => void this.uses.set(v, (this.uses.get(v) ?? 0) + 1));
    }
    let count = 0;
    for (const b of this.fn.blocks.slice()) {
      const end = b.last();
      if (b.cold || end.op !== Op.Br || end.a!.defs !== 1 || (end.chance >= 0 && Math.abs(end.chance - 0.5) > 0.47)) continue;
      if (this.merge(end, end.to!, end.other!) || this.merge(end, end.other!, end.to!)) count++;
    }
    return count > 0;
  }
}

export function countWithoutBranches(fn: Fn, p: Program): boolean {
  countDefinitions(fn);
  return new Counts(fn, p).run();
}

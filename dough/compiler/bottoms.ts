"use dough";
import { copyOf, countDefinitions } from "./inline.ts";
import { Block, Fn, Ins, Op, VK, Var } from "./ir.ts";
import { layOut } from "./order.ts";
import { Program } from "./program.ts";

const LONGEST = 8, CALLS = 6;

/** The question that a function starts with, and what it does if that is all. */
class Bottom {
  constructor(
    readonly test: Ins[],
    readonly isYes: boolean,
    readonly rest: Ins[],
  ) {}
}

/** Half of the calls of a recursion only find that it has come to its end. The caller asks first. */
export class Bottoms {
  private readonly found = new Map<Fn, Bottom>();
  private readonly groups = new Map<Fn, int>();

  constructor(
    private readonly p: Program,
    groups: Fn[][],
  ) {
    for (let i = 0; i < groups.length; i++) for (const fn of groups[i]) this.groups.set(fn, i);
  }

  private computes(ins: Ins): boolean {
    const reads = (ins.op === Op.Load || ins.op === Op.Len) && ins.place!.projs.every(s => s.index === null);
    return (reads || ins.op === Op.Mov || ins.op === Op.Conv || (ins.op >= Op.Bin && ins.op <= Op.Is)) && ins.dst!.kind !== VK.Param && !ins.dst!.addressed && !ins.dst!.zeroed && this.p.types.isCopy(ins.dst!.type);
  }

  private wayOut(from: Block, room: int): Ins[] | null {
    const all: Ins[] = [];
    for (let b = from; !b.isLoop && !b.cold && all.length + b.ins.length <= room; b = b.last().to!) {
      if (!b.ins.slice(0, -1).every(ins => this.computes(ins))) return null;
      all.push(...b.ins.slice(0, -1));
      if (b.last().op === Op.Ret) return [...all, b.last()];
      if (b.last().op !== Op.Jmp) return null;
    }
    return null;
  }

  note(fn: Fn): void {
    const ts = this.p.types, first = fn.blocks.at(0);
    if (first === undefined || fn.directives.length > 0 || fn.resumable || fn.isCtor || fn.isTable || fn.cpu !== 0 || first.isLoop || first.last().op !== Op.Br) return;
    if (!fn.params.every(v => ts.isCopy(v.type) && !v.addressed && !ts.holdsSecret(v.type)) || !ts.isCopy(fn.ret!) || !first.ins.slice(0, -1).every(ins => this.computes(ins))) return;
    const [yes, no] = [first.last().to!, first.last().other!], room = LONGEST - first.ins.length, isYes = this.wayOut(yes, room) !== null, rest = this.wayOut(isYes ? yes : no, room);
    if (rest !== null) this.found.set(fn, new Bottom(first.ins.map(ins => copyOf(ins, v => v, t => t)), isYes, rest.map(ins => copyOf(ins, v => v, t => t))));
  }

  private ask(fn: Fn, b: Block, call: Ins): Block {
    const bottom = this.found.get(call.fn!)!, names = new Map<Var, Var>(), rest = b.ins.splice(b.ins.indexOf(call)).slice(1);
    const rename = (v: Var): Var => {
      if (v.kind >= VK.Global) return v;
      if (!names.has(v)) fn.vars.push(names.set(v, new Var(fn.vars.length, VK.Temp, v.type)).get(v)!);
      return names.get(v)!;
    };
    const add = (to: Block, op: Op, dst: Var | null, a: Var | null): Ins => {
      to.ins.push(copyOf(call, v => v, t => t));
      const ins = to.last();
      ins.op = op;
      ins.dst = dst;
      ins.a = a;
      ins.fn = ins.handler = null;
      ins.args = [];
      ins.throws = false;
      return ins;
    };
    const [end, deeper, join] = [0, 1, 2].map(() => new Block(this.p.nextVar++));
    for (let i = 0; i < call.args.length; i++) add(b, Op.Mov, rename(call.fn!.params[i]), call.args[i]);
    for (const ins of bottom.test) b.ins.push(copyOf(ins, rename, t => t));
    b.last().to = bottom.isYes ? end : deeper;
    b.last().other = bottom.isYes ? deeper : end;
    for (const ins of bottom.rest.slice(0, -1)) end.ins.push(copyOf(ins, rename, t => t));
    const result = bottom.rest.at(-1)!.a;
    if (call.dst !== null && result !== null) add(end, Op.Mov, call.dst, rename(result));
    deeper.ins.push(call);
    for (const way of [end, deeper]) add(way, Op.Jmp, null, null).to = join;
    join.ins = rest.slice();
    fn.blocks.push(end, deeper, join);
    return join;
  }

  run(fn: Fn): void {
    if (fn.directives.length > 0 || fn.resumable) return;
    const isAgain = (ins: Ins): boolean => ins.op === Op.Call && this.found.has(ins.fn!) && this.groups.get(ins.fn!) === this.groups.get(fn) && ins.dst?.addressed !== true;
    const count = fn.blocks.reduce<int>((n, b) => n + (b.cold ? 0 : b.ins.filter(isAgain).length), 0);
    if (count === 0 || count > CALLS) return;
    for (const b of fn.blocks.filter(each => !each.cold)) {
      let at = b;
      for (const call of b.ins.filter(isAgain)) at = this.ask(fn, at, call);
    }
    layOut(fn);
    for (const b of fn.blocks) b.after = b.isLoop ? (fn.blocks.at(b.loopEnd) ?? null) : null;
    countDefinitions(fn);
  }
}

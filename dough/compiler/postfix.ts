"use dough";
import { Writes } from "./facts.ts";
import { countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, Op, PK, VK, Var, successors } from "./ir.ts";
import { eachNext } from "./order.ts";
import { Memory, Reads } from "./reads.ts";
import { eachOperand } from "./template.ts";
import { TK } from "./types.ts";

const FURTHEST = 60;

function isTrap(b: Block): boolean {
  return b.ins.length === 1 && b.last().op === Op.Trap;
}

/** That `i` is an index shows that `i + 1` fits. So in `a[i++]` the step comes after the access, if nothing looks at it before. */
export class Postfix {
  private readonly ways = new Map<Block, int>();

  constructor(private readonly memory: Memory) {}

  private readsAt(ins: Ins, type: Var): Reads | null {
    const load = new Ins(Op.Load, ins.pos), r = new Reads();
    load.place = ins.place;
    load.dst = type;
    return this.memory.note(load, r) ? r : null;
  }

  /** Whether `ins` comes to the same, and `set` too, if they change places. */
  private mayPass(set: Ins, ins: Ins, isLast: boolean): boolean {
    let isApart = ins.op !== Op.Suspend && ins.op !== Op.Ret && ins.op !== Op.Throw && !(ins.throws && (ins.handler !== null || set.dst === null));
    eachOperand(ins, v => void (isApart &&= v !== set.a && v !== set.dst));
    if (!isApart || set.dst !== null) return isApart && ins.dst !== set.dst;
    if (ins.op >= Op.Jmp) return true;
    const mine = new Writes(), its = new Writes(), r = new Reads();
    this.memory.noteWrites(set, mine);
    this.memory.noteWrites(ins, its);
    const reads = isLast && ins.op === Op.Store ? this.readsAt(ins, ins.a!) : this.memory.note(ins, r) ? r : null;
    return reads?.isChangedBy(mine) === false && this.readsAt(set, set.a!)?.isChangedBy(its) === false;
  }

  private postpone(fn: Fn, home: Block, at: int, old: Var): void {
    const set = home.ins[at + 1], arrived = new Map<Block, int>();
    let open = 0, left = FURTHEST;
    for (let b = home, from = at + 2; ; from = 0) {
      for (let i = from; i < b.ins.length; i++) {
        const isLast = open === 0 && b.ins[i].place?.projs.some(s => s.index === old && s.checked) === true;
        if (left-- === 0 || !this.mayPass(set, b.ins[i], isLast)) return;
        if (!isLast) continue;
        b.ins.splice(i + 1, 0, home.ins[at], set);
        return void home.ins.splice(at, 2);
      }
      successors(b.last(), to => {
        if (isTrap(to)) return;
        arrived.set(to, (arrived.get(to) ?? 0) + 1);
        open++;
      });
      let next = b.order + 1;
      while (next < fn.blocks.length && isTrap(fn.blocks[next])) next++;
      if (next === fn.blocks.length || (arrived.get(fn.blocks[next]) ?? -1) !== this.ways.get(fn.blocks[next])) return;
      b = fn.blocks[next];
      open -= arrived.get(b)!;
    }
  }

  /** What `check` has to see a step of, before `set` puts it back. */
  private stepped(check: Ins, set: Ins): Var | null {
    if (check.op !== Op.Conv || !check.checked || set.a !== check.dst || check.a!.type.kind !== TK.Int || check.a!.defs !== 1 || check.dst!.defs !== 1) return null;
    const isPlain = (v: Var): boolean => v.kind < VK.Global && !v.addressed;
    const isBack = set.op === Op.Mov ? isPlain(set.dst!) : set.op === Op.Store && set.place!.base.defs <= 1 && set.place!.projs.every(s => s.kind === PK.Field);
    const sum = check.a!.def;
    return isBack && sum?.op === Op.Bin && sum!.sub === B.Add && sum!.b!.kind === VK.Const && sum!.a!.defs === 1 && isPlain(sum!.a!) ? sum!.a : null;
  }

  run(fn: Fn): void {
    if (!fn.blocks.some(b => b.ins.some((ins, i) => ins.op === Op.Conv && ins.checked && b.ins[i + 1].a === ins.dst))) return;
    countDefinitions(fn);
    this.ways.clear();
    for (const b of fn.blocks) eachNext(b, to => void this.ways.set(to, (this.ways.get(to) ?? 0) + 1));
    for (const b of fn.blocks) {
      for (let i = b.ins.length - 2; i >= 0; i--) {
        const old = this.stepped(b.ins[i], b.ins[i + 1]);
        if (old !== null) this.postpone(fn, b, i, old);
      }
    }
  }
}

"use dough";
import { Facts, Writes } from "./facts.ts";
import { copyOf, countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, Module, Op, PK, Place, VK, Var } from "./ir.ts";
import { eachNext, layOut } from "./order.ts";
import { Memory, Reads } from "./reads.ts";
import { eachOperand } from "./template.ts";
import { TK } from "./types.ts";

const TOTAL = ["$sameText", "$sameAsLiteral", "$compare"];
const MOST_COPIED = 200;

/** All that is done with an array. */
class Uses {
  /** The variables that have it, or a view of it. */
  readonly names = new Set<Var>();
  readonly idle = new Set<Ins>();
  readonly lengths = new Set<Ins>();
  readonly loads = new Set<Ins>();
  readonly pushes: Ins[] = [];
  /** The one in the loop, those before it and those after it. */
  push: Ins | null = null;
  early: Ins[] = [];
  late: Ins[] = [];
  reserved: Var | null = null;
}

function made(op: Op, dst: Var | null, a: Var | null, like: Ins): Ins {
  const ins = new Ins(op, like.pos);
  ins.dst = dst;
  ins.a = a;
  ins.module = like.module;
  return ins;
}

function copied(v: Var): Var {
  return v.defs === 1 && (v.def?.op === Op.Mov || (v.def?.op === Op.Conv && v.type.kind === TK.Int && v.def.a!.type.kind === TK.Int)) ? copied(v.def!.a!) : v;
}

function setBy(ins: Ins): Var | null {
  return ins.dst ?? (ins.place !== null && !ins.place.deref ? ins.place.base : null);
}

/** An array that one loop fills, and that the next reads from first to last, is not made, if the first loop does nothing else and the second leaves alone what it reads. */
export class Fusion {
  constructor(
    private readonly facts: Facts,
    private readonly memory: Memory,
  ) {}

  private usesOf(fn: Fn, list: Var): Uses | null {
    const u = new Uses();
    u.names.add(list);
    u.idle.add(list.def!);
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        let count = 0;
        eachOperand(ins, v => void (count += u.names.has(v) ? 1 : 0));
        if (count === 0) continue;
        const isWhole = ins.place !== null && ins.place.isVar(), isFirst = ins.op === Op.Prim && count === 1 && u.names.has(ins.args[0]);
        const isName = (ins.op === Op.Mov || (ins.op === Op.Borrow && isWhole)) && ins.dst!.defs === 1;
        if (isName) u.names.add(ins.dst!);
        if (isFirst && ins.name === "vecReserve") u.reserved = ins.args[1];
        if (isName || ins.op === Op.Drop || (isFirst && ins.name === "vecReserve")) u.idle.add(ins);
        else if (isFirst && ins.name === "vecPush") u.pushes.push(ins);
        else if (ins.op === Op.Len && isWhole) u.lengths.add(ins);
        else if (ins.op === Op.Load && !ins.place!.deref && ins.place!.projs.at(0)?.kind === PK.Index) u.loads.add(ins);
        else return null;
      }
    }
    return u.pushes.length === 0 ? null : u;
  }

  private newBlock(fn: Fn, ins: Ins[], to: Block): Block {
    const b = new Block(this.facts.p.nextVar++);
    b.ins = [...ins, made(Op.Jmp, null, null, to.last())];
    b.last().to = to;
    fn.blocks.push(b);
    return b;
  }

  private number(n: int): Var {
    return this.facts.p.constant(this.facts.p.types.range(n, n), n, "");
  }

  private becomes(ins: Ins, element: Var): void {
    const inner = new Place(element, false, ins.place!.projs.slice(1), ins.place!.type);
    ins.op = inner.isVar() ? Op.Mov : Op.Load;
    ins.a = inner.isVar() ? element : null;
    ins.place = inner.isVar() ? null : inner;
  }

  /** What `push` adds is kept in a variable. */
  private keep(fn: Fn, push: Ins): void {
    push.op = Op.Mov;
    push.a = push.args[1];
    push.dst = this.newVar(fn, push.a);
    push.args = [];
    push.cases = new Array<number>();
    push.name = "";
    push.ty = null;
  }

  /** Where `load` reads, if that is one of the early ones. */
  private fixedIndex(load: Ins, u: Uses): int {
    const at = copied(load.place!.projs[0].index!);
    return at.kind === VK.Const && at.num >= 0 && at.num < u.early.length ? (at.num as int) : -1;
  }

  /** Once for each of `values`, in which `loads` get that, and then on to `then`. Returns where that starts. */
  private rounds(fn: Fn, u: Uses, body: Block[], entry: Block, head: Block, values: Ins[], then: Block): Block {
    const outside = new Set<Var>();
    for (const b of fn.blocks) if (!body.includes(b)) for (const ins of b.ins) eachOperand(ins, v => void outside.add(v));
    let next = then;
    for (const value of values.toReversed()) {
      const names = new Map<Var, Var>(), copies = new Map<Block, Block>();
      for (const b of body) {
        for (const ins of b.ins) {
          const v = ins.dst;
          if (v === null || v.defs > 1 || outside.has(v) || v.addressed) continue;
          names.set(v, this.newVar(fn, v));
          names.get(v)!.zeroed = v.zeroed;
        }
        copies.set(b, this.newBlock(fn, [], b));
      }
      for (const [b, copy] of copies) {
        copy.cold = b.cold;
        copy.isLoop = b.isLoop;
        copy.ins = [];
        for (const ins of b.ins.filter(each => !u.idle.has(each))) {
          copy.ins.push(copyOf(ins, v => names.get(v) ?? v, t => (t === head ? next : (copies.get(t) ?? t))));
          if (u.loads.has(ins)) this.becomes(copy.last(), (u.early.at(this.fixedIndex(ins, u) >>> 0) ?? value).dst!);
        }
      }
      next = copies.get(entry)!;
    }
    return next;
  }

  private newVar(fn: Fn, like: Var): Var {
    const v = new Var(fn.vars.length, VK.Temp, like.type);
    fn.vars.push(v);
    return v;
  }

  private count(fn: Fn, u: Uses, lengths: Ins[], before: Block, full: Block): void {
    const ts = this.facts.p.types, push = u.push!, n = this.newVar(fn, lengths[0].dst!), more = new Var(fn.vars.length, VK.Temp, ts.range(1, n.type.hi + 1));
    fn.vars.push(more);
    const add = made(Op.Bin, more, n, push), back = made(Op.Conv, n, more, push);
    add.b = this.facts.one;
    back.checked = true;
    before.ins.splice(before.ins.length - 1, 0, made(Op.Mov, n, this.number(u.early.length + u.late.length), push));
    full.ins.splice(full.ins.indexOf(push), 0, add, back);
    for (const ins of lengths) {
      ins.op = Op.Mov;
      ins.a = n;
      ins.place = null;
    }
  }

  /** What `loop` reads, if it does nothing else but `u.push`, and sets nothing that `others` use. */
  private readsOf(loop: Block[], u: Uses, others: Block[]): Reads | null {
    const r = new Reads(), own = new Set<Var>();
    for (const b of loop) {
      for (const ins of b.ins) {
        const to = setBy(ins), isNew = ins.op === Op.New || (ins.op === Op.Store && ins.place!.base.def?.op === Op.New && own.has(ins.place!.base));
        if (ins === u.push || u.idle.has(ins) || ins.op === Op.Jmp || ins.op === Op.Br || ins.op === Op.Switch || ins.op === Op.Trap) continue;
        if (u.lengths.has(ins) || u.loads.has(ins)) return null;
        const isInVariable = ins.op === Op.Store && ins.place!.base.kind !== VK.Global && ins.place!.isInVariable(ins.place!.projs.length);
        if (!isNew && !isInVariable && !this.memory.note(ins, r)) return null;
        if (ins.dst !== null || isInVariable) own.add(to!);
      }
    }
    let isSeen = false;
    for (const b of others) for (const ins of b.ins) eachOperand(ins, v => void (isSeen ||= own.has(v)));
    return isSeen ? null : r;
  }

  /** `b` does nothing but go on if `i` is below the length. */
  private isTest(b: Block, u: Uses, i: Var): boolean {
    const test = b.last().op === Op.Br ? b.last().a!.def : null;
    if (test === null || test.op !== Op.Bin || test.sub !== B.Lt || copied(test.a!) !== i || !u.lengths.has(copied(test.b!).def ?? test)) return false;
    return b.ins.every(ins => ins === test || ins === b.last() || u.lengths.has(ins) || (ins.op === Op.Mov && ins.a === i && ins.dst === test.a));
  }

  private counts(latch: Block, i: Var, between: Block): boolean {
    const step = latch.ins.at(-2), sum = step?.op === Op.Mov || step?.op === Op.Conv ? copied(step!.a!).def : null;
    if (i.defs !== 2 || i.addressed || step?.dst !== i || sum?.op !== Op.Bin || sum!.sub !== B.Add || copied(sum!.a!) !== i || sum!.b!.kind !== VK.Const || sum!.b!.num !== 1) return false;
    return between.ins.some(ins => ins.dst === i && ins.op === Op.Mov && ins.a!.kind === VK.Const && ins.a!.num === 0);
  }

  /** What counts with `i`, if that is all that would be left of it. */
  private counting(fn: Fn, u: Uses, i: Var, tests: Block[]): Ins[] {
    const from = new Set<Var>([i]), all: Ins[] = [];
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        let isUsed = false;
        eachOperand(ins, v => void (isUsed ||= from.has(v)));
        if (!isUsed || u.loads.has(ins) || (tests.includes(b) && ins.op !== Op.Mov)) continue;
        if (ins.op > Op.Conv ? ins.op !== Op.Bin || ins.sub !== B.Add : ins.dst !== i && ins.dst!.defs > 1) return [];
        from.add(ins.dst!);
        all.push(ins);
      }
    }
    return all;
  }

  /** The second loop, and what comes between the two, change nothing that the first depends on. */
  private leaveAlone(u: Uses, blocks: Block[], between: Block, first: Block[], r: Reads): boolean {
    const w = new Writes(), used = new Set<Var>();
    for (const b of first) for (const ins of b.ins) eachOperand(ins, v => void used.add(v));
    for (const b of blocks) {
      for (const ins of b.ins.filter(each => !u.idle.has(each) && !u.late.includes(each))) {
        const to = ins.op === Op.Load || ins.op === Op.Len || ins.op === Op.Borrow || ins.op === Op.Addr ? ins.dst : setBy(ins);
        if (ins.op === Op.Suspend || (to !== null && used.has(to))) return false;
        const list = ins.op === Op.Prim ? ins.args.at(0)?.def?.place?.base : ins.op === Op.Zero ? ins.dst : null;
        if (list?.def?.op !== Op.Zero || list!.type.kind !== TK.Array || !between.ins.includes(list!.def!)) this.memory.noteWrites(ins, w);
      }
    }
    return !r.isChangedBy(w) && !(w.variables && [...used].some(v => v.addressed));
  }

  /** What lib/array.ts asks of an array holds as long as that is only read. */
  private mayTrap(blocks: Block[], module: Module, seen: Set<Fn>): boolean {
    const isCheck = (ins: Ins): boolean => (ins.op === Op.Trap ? !ins.impossible : ins.checked || ins.place?.projs.some(s => s.checked) === true);
    const isBehind = (t: Fn): boolean => !seen.has(t) && !TOTAL.includes(t.name) && this.mayTrap(t.blocks, t.module, seen.add(t));
    return blocks.some(b => b.ins.some(ins => (ins.op === Op.Call ? isBehind(ins.fn!) : isCheck(ins) && !((ins.module ?? module).isLib && (ins.module ?? module).path.endsWith("lib/array.ts")))));
  }

  /** What leaves the second loop early would leave out the traps of the rest of the first. */
  private goesThrough(second: Block[], tests: Block[]): boolean {
    let goes = true;
    for (const b of second) if (!tests.includes(b)) eachNext(b, to => void (goes &&= second.includes(to) || to.last().op === Op.Trap));
    return goes && !second.some(b => b.ins.some(ins => ins.throws || ins.op === Op.Ret));
  }

  private fuse(fn: Fn, u: Uses, before: Block, first: Block[], full: Block): boolean {
    const exits = new Set<Block>(), ways = new Map<Block, Gc<Block[]>>();
    for (const b of fn.blocks) ways.set(b, []);
    for (const b of fn.blocks) eachNext(b, to => void ways.get(to)!.push(b));
    for (const b of first) eachNext(b, to => void (first.includes(to) || to.last().op === Op.Trap || exits.add(to)));
    const between = [...exits].at(0), head = between?.last().op === Op.Jmp ? between!.last().to! : null;
    if (exits.size !== 1 || head === null || !head.isLoop || head.last().op !== Op.Br || !ways.get(between!)!.every(b => first.includes(b))) return false;
    const second = fn.blocks.slice(head.order, head.loopEnd), i = copied(head.last().a!.def?.a ?? head.last().a!), latch = ways.get(head)!.find(b => b !== between);
    if (ways.get(head)!.length !== 2 || !this.isTest(head, u, i) || latch!.last().op !== Op.Jmp || !this.counts(latch!, i, between!)) return false;
    const next = head.last().to!, end = head.last().other!, isTested = this.isTest(next, u, i) && next.last().other === end, body = isTested ? next.last().to! : next;
    const tests = isTested ? [head, next] : [head], sizes = new Set<Var>();
    for (const ins of between!.ins) if (u.lengths.has(ins) || ((ins.op === Op.Mov || ins.op === Op.Conv) && sizes.has(ins.a!))) sizes.add(ins.dst!);
    const afterwards: Ins[] = [], size = second.reduce<int>((n, b) => n + b.ins.length, 0);
    if (!u.late.every(ins => between!.ins.includes(ins)) || !this.comeLast(between!, u.lengths, u.late) || size * (u.pushes.length - 1) > MOST_COPIED) return false;
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        if (u.loads.has(ins) && this.fixedIndex(ins, u) < 0 && (!second.includes(b) || copied(ins.place!.projs[0].index!) !== i)) return false;
        if (u.lengths.has(ins) && b !== between && !tests.includes(b)) afterwards.push(ins);
        if (u.lengths.has(ins) && !tests.includes(b) && (b === before || second.includes(b))) return false;
        let isSized = false;
        eachOperand(ins, v => void (isSized ||= sizes.has(v)));
        if (isSized && !tests.includes(b) && !(b === between && (ins.name === "vecReserve" || (ins.dst !== null && sizes.has(ins.dst))))) return false;
      }
    }
    const isWhole = this.goesThrough(second, tests), r = this.readsOf(first, u, isWhole ? [before, between!, ...second] : fn.blocks.filter(b => !first.includes(b)));
    if (r === null || between!.ins.some(ins => ins.throws) || !this.leaveAlone(u, [between!, ...second], between!, first, r)) return false;
    const traps: Block[] = [];
    for (const b of first) eachNext(b, to => void (to.last().op === Op.Trap && traps.push(to)));
    const drops = between!.ins.filter(ins => ins.op === Op.Drop && !u.idle.has(ins));
    if (!isWhole && (drops.length + afterwards.length > 0 || this.mayTrap([...first, ...traps], fn.module, new Set<Fn>()))) return false;
    for (const ins of this.counting(fn, u, i, tests)) u.idle.add(ins);
    if (afterwards.length > 0) this.count(fn, u, afterwards, before, full);
    for (const ins of [...u.early, ...u.late]) this.keep(fn, ins);
    const isOwnEnd = !end.isLoop && ways.get(end)!.every(b => tests.includes(b)), inner = second.filter(b => !tests.includes(b));
    if (isOwnEnd) end.ins = [...drops, ...end.ins];
    const done = this.rounds(fn, u, inner, body, head, u.late, isOwnEnd || drops.length === 0 ? end : this.newBlock(fn, drops, end));
    const isStart = (ins: Ins): boolean => ins.op === Op.Mov && ins.a!.kind === VK.Const && first.some(b => b.ins.some(other => other.dst === ins.dst));
    const push = u.push!, element = this.newVar(fn, push.args[1]), rest = new Block(this.facts.p.nextVar++), enter = before.ins.pop()!;
    if (u.early.length > 0) {
      enter.to = this.rounds(fn, u, inner, body, head, u.early, this.newBlock(fn, before.ins.filter(isStart), first[0]));
      before.ins = before.ins.filter(ins => !isStart(ins));
    }
    for (const ins of between!.ins.slice(0, -1).filter(each => !drops.includes(each))) {
      const isRoom = ins.name === "vecReserve" && sizes.has(ins.args[1]);
      if (isRoom && u.reserved !== null) ins.args[1] = u.reserved;
      if (isRoom ? u.reserved !== null : ins.dst === null || !sizes.has(ins.dst)) before.ins.push(ins);
    }
    before.ins.push(enter);
    rest.ins = full.ins.splice(full.ins.indexOf(push)).slice(1);
    full.ins.push(made(Op.Mov, element, push.args[1], push), made(Op.Jmp, null, null, push));
    full.last().to = body;
    latch!.last().to = rest;
    fn.blocks.push(rest);
    for (const b of [...first, rest]) {
      const last = b.last();
      if (last.to === between) last.to = done;
      if (last.other === between) last.other = done;
      last.targets = last.targets.map(t => (t === between ? done : t));
    }
    for (const ins of u.loads) this.becomes(ins, this.fixedIndex(ins, u) < 0 ? element : u.early[this.fixedIndex(ins, u)].dst!);
    return true;
  }

  private comeLast(b: Block, these: Set<Ins>, others: Ins[]): boolean {
    return others.length === 0 || b.ins.slice(0, b.ins.indexOf(others[others.length - 1])).every(ins => !these.has(ins));
  }

  /** An array of a few values that is only read, at fixed places or from first to last. */
  private unroll(fn: Fn, u: Uses, before: Block): boolean {
    if (!this.comeLast(before, u.lengths, u.early)) return false;
    const heads = new Set<Block>();
    for (const load of u.loads) {
      if (this.fixedIndex(load, u) >= 0) continue;
      const i = copied(load.place!.projs[0].index!), at = fn.blocks.find(b => b.ins.includes(load))!.order;
      const head = fn.blocks.find(b => b.isLoop && b.order <= at && at < b.loopEnd && this.isTest(b, u, i));
      if (head === undefined) return false;
      heads.add(head);
    }
    if (heads.size > 1) return false;
    for (const head of heads) {
      const ways: Block[] = [], loop = fn.blocks.slice(head.order, head.loopEnd), i = copied(head.last().a!.def!.a!);
      for (const b of fn.blocks) eachNext(b, to => void (to === head && ways.push(b)));
      const latch = ways.find(b => loop.includes(b)), entry = ways.find(b => !loop.includes(b)), next = head.last().to!, end = head.last().other!;
      if (ways.length !== 2 || latch?.last().op !== Op.Jmp || entry?.last().op !== Op.Jmp || !this.counts(latch!, i, entry!)) return false;
      const isTested = this.isTest(next, u, i) && next.last().other === end, body = loop.filter(b => b !== head && (b !== next || !isTested));
      if (body.reduce<int>((n, b) => n + b.ins.length, 0) * u.early.length > MOST_COPIED || body.some(b => b.ins.some(ins => u.lengths.has(ins)))) return false;
      for (const ins of this.counting(fn, u, i, isTested ? [head, next] : [head])) u.idle.add(ins);
      for (const ins of u.early) this.keep(fn, ins);
      entry!.last().to = this.rounds(fn, u, body, isTested ? next.last().to! : next, head, u.early, end);
      fn.blocks = fn.blocks.filter(b => !loop.includes(b));
    }
    for (const ins of heads.size === 0 ? u.early : []) this.keep(fn, ins);
    for (const ins of u.loads) if (this.fixedIndex(ins, u) >= 0) this.becomes(ins, u.early[this.fixedIndex(ins, u)].dst!);
    for (const ins of u.lengths) {
      ins.op = Op.Mov;
      ins.a = this.number(u.early.length);
      ins.place = null;
    }
    return true;
  }

  private leadsIn(b: Block): boolean {
    return b.last().op === Op.Jmp && b.last().to!.isLoop && b.last().to!.order > b.order;
  }

  private withLoop(fn: Fn, u: Uses, before: Block): boolean {
    const head = before.last().to!, first = fn.blocks.slice(head.order, head.loopEnd), fills = first.filter(b => b.ins.some(ins => u.pushes.includes(ins)));
    const full = fills.at(0), inLoop = full?.ins.filter(ins => u.pushes.includes(ins)) ?? [];
    if (fills.length !== 1 || inLoop.length !== 1 || first.some(b => b !== head && b.isLoop && b.order <= full!.order && full!.order < b.loopEnd)) return false;
    u.push = inLoop[0];
    u.late = u.pushes.filter(ins => ins !== u.push && !u.early.includes(ins));
    if (u.loads.size > 0 || u.lengths.size === 0) return this.fuse(fn, u, before, first, full!);
    if (u.pushes.length > 1) return false;
    this.count(fn, u, [...u.lengths], before, full!);
    u.idle.add(u.push);
    return true;
  }

  private without(fn: Fn, before: Block, list: Var, isFixed: boolean): boolean {
    const u = isFixed || this.leadsIn(before) ? this.usesOf(fn, list) : null;
    if (u === null) return false;
    u.early = before.ins.filter(ins => u.pushes.includes(ins));
    if (isFixed !== (u.early.length === u.pushes.length) || !this.comeLast(before, u.loads, u.early)) return false;
    if (!(isFixed ? this.unroll(fn, u, before) : this.withLoop(fn, u, before))) return false;
    for (const b of fn.blocks) b.ins = b.ins.filter(ins => !u.idle.has(ins));
    layOut(fn);
    for (const b of fn.blocks) b.after = b.isLoop ? (fn.blocks.at(b.loopEnd) ?? null) : null;
    return true;
  }

  run(fn: Fn): void {
    const isNew = (ins: Ins): boolean => ins.op === Op.Zero && ins.dst!.type.kind === TK.Array && this.facts.p.types.isCopy(ins.dst!.type.elem!);
    for (let again = fn.blocks.some(b => b.ins.some(isNew)); again; ) {
      countDefinitions(fn);
      again = fn.blocks.slice().some(b => b.ins.filter(isNew).some(ins => ins.dst!.defs === 1 && this.without(fn, b, ins.dst!, false)));
    }
    for (const ins of fn.isTable || fn.cold ? [] : fn.blocks.flatMap(b => (b.cold ? [] : b.ins.filter(isNew)))) {
      const b = fn.blocks.find(each => each.ins.includes(ins));
      if (b !== undefined && ins.dst!.defs === 1 && this.without(fn, b, ins.dst!, true)) countDefinitions(fn);
    }
  }
}

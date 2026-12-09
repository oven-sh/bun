"use dough";
import { isCheap } from "./choices.ts";
import { copyOf, countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, Op, VK, Var, successors } from "./ir.ts";
import { Bits } from "./moves.ts";
import { layOut } from "./order.ts";
import { Program } from "./program.ts";
import { eachOperand } from "./template.ts";
import { TK, Type, Types } from "./types.ts";

const LONGEST = 8;

function isSimple(ins: Ins): boolean {
  if (ins.dst === null) return false;
  const isTest = ins.op === Op.Is || (ins.op === Op.Un && ins.sub === B.Not) || (ins.op === Op.Bin && ins.sub >= B.Lt);
  return (isTest || ins.op === Op.Mov || ins.op === Op.Conv) && !ins.checked && !ins.dst!.addressed && !ins.dst!.zeroed && !ins.a!.zeroed;
}

function first(v: Var): Var {
  return v.defs === 1 && v.def?.op === Op.Mov && v.def!.a!.defs === 1 ? first(v.def!.a!) : v;
}

function takesNumber(ins: Ins): boolean {
  return ins.op === Op.Conv && ins.a!.type.kind === TK.Any && ins.dst!.type.isNumber() && !ins.wraps && ins.name === "";
}

function compared(op: B, a: Type, b: Type): boolean | null {
  if (op === B.Gt || op === B.Ge) return compared(op === B.Gt ? B.Lt : B.Le, b, a);
  if (op === B.Lt) return a.hi < b.lo ? true : a.lo >= b.hi ? false : null;
  if (op === B.Le) return a.hi <= b.lo ? true : a.lo > b.hi ? false : null;
  if (op === B.Inside) return a.lo >= 0 ? compared(B.Lt, a, b) : null;
  return a.hi < b.lo || b.hi < a.lo ? op === B.Ne : a.lo === a.hi && b.lo === b.hi ? op === B.Eq : null;
}

/** What comes to a test of which it knows the result goes on at once. Inlining leaves many of these, and Bun's C compiler leaves them as they are. */
export class Shortcuts {
  private readonly ts: Types;

  constructor(private readonly p: Program) {
    this.ts = p.types;
  }

  /** The test that leads to a block, if nothing else does */
  private readonly passed = new Map<Block, Ins>();

  /** Of what `v` has after the first `count` instructions of `b`. */
  private typeAt(v: Var, b: Block, count: int): Type {
    if (v.kind === VK.Const) return v.type.kind === TK.Int ? this.ts.range(v.num, v.num) : v.type;
    if (v.addressed) return v.type;
    let at = count - 1;
    while (at >= 0 && b.ins[at].dst !== v && b.ins[at].place?.base !== v) at--;
    if (at < 0 && v.type.kind === TK.Any && this.passed.has(b) && first(this.passed.get(b)!.a!) === first(v)) return this.passed.get(b)!.ty!;
    const def = at >= 0 ? b.ins[at] : v.defs === 1 ? v.def : null;
    if (def === null || def.dst !== v || !(def.op === Op.Mov || (def.op === Op.Conv && !def.wraps))) return v.type;
    return this.narrower(at >= 0 || def.a!.defs <= 1 ? this.typeAt(def.a!, b, Math.max(at, 0)) : def.a!.type, v.type);
  }

  private narrower(known: Type, declared: Type): Type {
    return known.open === null && this.ts.isSubtype(known, declared) ? known : declared;
  }

  private tested(ins: Ins, a: Type, b: Type | null): boolean | null {
    if (ins.op === Op.Un) return a.isSingleton() ? a === this.ts.no : null;
    if (ins.op === Op.Bin) return ins.a!.type.kind === TK.Int && a.kind === TK.Int && b!.kind === TK.Int ? compared(ins.sub, a, b!) : null;
    const isNothing = (t: Type): boolean => this.ts.filter(t, m => m.kind > TK.Empty).kind === TK.Never;
    const mayBe = (t: Type, nothing: Type): boolean => t.has(TK.Any) || this.ts.filter(nothing, m => t.has(m.kind)).kind !== TK.Never;
    if (ins.name !== "" || a.kind === TK.Never) return null;
    if (this.ts.isSubtype(a, ins.ty!)) return true;
    return (isNothing(a) && !mayBe(ins.ty!, a)) || (isNothing(ins.ty!) && !mayBe(a, ins.ty!)) ? false : null;
  }

  /** Where `test` leads what comes from `from`, and has found out `known` since. */
  private wayOn(from: Block, test: Block, known: Map<Var, Type>): Block | null {
    const typeOf = (v: Var): Type => known.get(v) ?? this.typeAt(v, from, from.ins.length);
    for (const ins of test.ins.slice(0, -1)) {
      const a = ins.a === null ? ins.dst!.type : typeOf(ins.a);
      const holds = ins.op <= Op.Conv || !isSimple(ins) ? null : this.tested(ins, a, ins.b === null ? null : typeOf(ins.b));
      known.set(ins.dst!, holds !== null ? (holds ? this.ts.yes : this.ts.no) : ins.op <= Op.Conv && !ins.wraps ? this.narrower(a, ins.dst!.type) : ins.dst!.type);
    }
    if (test.last().op !== Op.Br) return test.last().to;
    const c = typeOf(test.last().a!);
    return c === this.ts.yes ? test.last().to : c === this.ts.no ? test.last().other : null;
  }

  /** The blocks from `from` to the start of a loop that it does not enter, if there is no other way but out of the function, and where it goes instead. */
  private wayPastLoop(from: Block): Block[] {
    const known = new Map<Var, Type>(), way: Block[] = [];
    const isPlain = (ins: Ins): boolean => ins.op >= Op.Jmp || ((ins.op <= Op.Load || ins.op >= Op.Len) && ins.op <= Op.Is && this.ts.isCopy(ins.dst!.type) && !ins.dst!.addressed && !ins.dst!.zeroed);
    const leaves = (b: Block): boolean => b.last().op === Op.Ret || b.last().op === Op.Trap || b.last().op === Op.Throw;
    for (let b = from.last().to!, left = 4 * LONGEST; b.order > (way.at(-1) ?? from).order && (left -= b.ins.length) >= 0 && b.ins.every(isPlain); ) {
      const end = b.last();
      if (end.op !== Op.Jmp && end.op !== Op.Br) break;
      const next = this.wayOn(from, b, known) ?? (b.isLoop ? null : leaves(end.to!) ? end.other : leaves(end.other!) ? end.to : null);
      way.push(b);
      if (next === null) break;
      if (b.isLoop) return next.order < b.loopEnd ? [] : [...way, next];
      b = next;
    }
    return [];
  }

  private goPastLoop(fn: Fn, from: Block, way: Block[], copies: Set<Ins>): void {
    const names = new Map<Var, Var>(), known = new Map<Var, Type>(), isDecided = way.slice(0, -1).map(b => this.wayOn(from, b, known) !== null);
    let cur = from;
    const end = cur.ins.pop()!;
    for (let i = 0; i + 1 < way.length; i++) {
      for (const ins of way[i].ins.slice(0, isDecided[i] ? -1 : way[i].ins.length)) {
        if (ins.dst?.defs === 1) names.set(ins.dst!, new Var(fn.vars.length, VK.Temp, ins.dst!.type));
        if (ins.dst?.defs === 1) fn.vars.push(names.get(ins.dst!)!);
        cur.ins.push(copyOf(ins, v => names.get(v) ?? v, t => t));
        if (isSimple(ins)) copies.add(cur.last());
      }
      if (isDecided[i]) continue;
      const rest = new Block(this.p.nextVar + fn.vars.length);
      if (cur.last().to === way[i + 1]) cur.last().to = rest;
      else cur.last().other = rest;
      fn.blocks.push((cur = rest));
    }
    for (const [v, name] of names) {
      cur.ins.push(new Ins(Op.Mov, end.pos));
      cur.last().dst = v;
      cur.last().a = name;
      copies.add(cur.last());
    }
    cur.ins.push(end);
    end.to = way.at(-1)!;
  }

  private passLoops(fn: Fn): void {
    const setsNumber = (b: Block): boolean => b.last().op === Op.Jmp && !b.last().to!.isLoop && b.ins.at(-2)?.op === Op.Mov && b.ins.at(-2)!.a!.kind === VK.Const && b.ins.at(-2)!.dst!.defs > 1;
    const copies = new Set<Ins>();
    for (const b of fn.blocks.filter(setsNumber)) {
      const way = this.wayPastLoop(b);
      if (way.length > 0) this.goPastLoop(fn, b, way, copies);
    }
    if (copies.size === 0) return;
    layOut(fn);
    for (const b of fn.blocks) b.after = b.isLoop ? (fn.blocks.at(b.loopEnd) ?? null) : null;
    this.dropDead(fn, copies);
  }

  /** `a && b` and `a || b` of two comparisons take no branch, if the result is for more than the test that follows. */
  private withoutBranch(fn: Fn, b: Block, ways: Map<Block, int>): void {
    const end = b.last(), isCopy = (side: Block): boolean => side.ins.length === 3 && side.ins[0].op === Op.Conv && side.ins[0].a!.kind === VK.Const && side.ins[1].op === Op.Mov;
    if (end.op !== Op.Br || ways.get(end.to!) !== 1 || ways.get(end.other!) !== 1 || isCopy(end.to!) === isCopy(end.other!)) return;
    const isBoth = isCopy(end.other!), short = isBoth ? end.other! : end.to!, long = isBoth ? end.to! : end.other!, v = short.ins[1].dst!, join = short.last().to;
    if (short.last().op !== Op.Jmp || long.last().op !== Op.Jmp || long.last().to !== join || short.ins[1].a !== short.ins[0].dst || v.type.kind !== TK.Bool || short.ins[0].a!.type !== (isBoth ? this.ts.no : this.ts.yes)) return;
    const result = long.ins.at(-2), compares = (ins: Ins): boolean => ins.op === Op.Bin && ins.a!.type.kind === TK.Int;
    if (long.ins.length > 4 || result?.dst !== v || !long.ins.every(ins => ins.op === Op.Jmp || (isSimple(ins) && (ins.op === Op.Mov || compares(ins)) && (ins.dst === v || ins.dst!.defs === 1)))) return;
    if (!fn.blocks.some(other => other !== join && other.ins.some(ins => ins.op === Op.Mov && ins.a === v))) return;
    const both = new Ins(Op.Bin, end.pos);
    fn.vars.push((result!.dst = both.b = new Var(fn.vars.length, VK.Temp, v.type)));
    both.sub = isBoth ? B.And : B.Or;
    both.a = end.a;
    both.dst = v;
    b.ins.pop();
    b.ins.push(...long.ins.slice(0, -1), both, long.last());
    for (const side of [short, long]) {
      side.ins = [new Ins(Op.Trap, fn.pos)];
      side.last().impossible = true;
    }
    ways.set(join!, ways.get(join!)! - 1);
  }

  /** `c ? o.x : o.y` reads both, if `o` has just been looked at. What is left takes no branch. */
  private readBoth(b: Block, ways: Map<Block, int>): void {
    const end = b.last(), isWay = (side: Block): boolean => ways.get(side) === 1 && !side.cold && side.last().op === Op.Jmp && side.ins.length <= 6;
    if (end.op !== Op.Br || b.cold || !isWay(end.to!) || !isWay(end.other!) || end.to!.last().to !== end.other!.last().to) return;
    const isAtHand = (o: Var): boolean => o.defs === 1 && o.type.kind === TK.Class && o.def?.op !== Op.New && b.ins.some(ins => ins.place?.base === o && ins.place!.deref);
    const isField = (ins: Ins): boolean =>
      ins.op === Op.Load && ins.place!.deref && ins.place!.projs.length === 1 && isAtHand(ins.place!.base) && ins.dst!.defs === 1 && !ins.dst!.addressed && ins.dst!.type.kind === TK.Int;
    const work = [...end.to!.ins.slice(0, -1), ...end.other!.ins.slice(0, -1)];
    if (!work.every(ins => isField(ins) || isCheap(ins))) return;
    b.ins = [...b.ins.slice(0, -1), ...work.filter(isField), end];
    for (const side of [end.to!, end.other!]) side.ins = side.ins.filter(ins => !b.ins.includes(ins));
  }

  /** The copies that nothing looks at go, so that what is left is set in one place where it can be. */
  private dropDead(fn: Fn, copies: Set<Ins>): void {
    const size = fn.vars.length, starts = fn.blocks.map(() => new Bits(size)), live = new Bits(size), none = new Bits(size);
    const walk = (b: Block, isFinal: boolean): boolean => {
      live.assign(none);
      successors(b.last(), to => void live.addAll(starts[to.order]));
      for (const ins of b.ins.toReversed()) {
        if (copies.has(ins) && !live.has(ins.dst!.id)) {
          if (isFinal) ins.op = Op.Nop;
          continue;
        }
        if (ins.dst !== null) live.delete(ins.dst.id);
        if (ins.throws && ins.handler !== null) live.addAll(starts[ins.handler.order]);
        eachOperand(ins, v => void (v.kind < VK.Global && live.add(v.id)));
      }
      return starts[b.order].addAll(live);
    };
    for (let again = true; again; ) {
      again = false;
      for (const b of fn.blocks.toReversed()) again = walk(b, false) || again;
    }
    for (const b of fn.blocks) walk(b, true);
    for (const b of fn.blocks) b.ins = b.ins.filter(ins => ins.op !== Op.Nop);
  }

  /** The last instruction of `b` takes a number out of where `b` has put it. */
  private asItWas(b: Block, copies: Set<Ins>): void {
    const last = b.last();
    let v = last.a!, at = b.ins.length - 1;
    const steps: Ins[] = [];
    while (v.type.kind === TK.Any) {
      at = b.ins.findLastIndex((ins, i) => i < at && ins.dst === v);
      if (at < 0 || !isSimple(b.ins[at]) || b.ins[at].op > Op.Conv || b.ins[at].name !== "") return;
      steps.push(b.ins[at]);
      v = b.ins[at].a!;
    }
    const to = last.dst!.type;
    if (v.addressed || v.type.open !== null || !(v.type === to || (v.type.kind === TK.Int && (to.kind === TK.F64 || this.ts.isSubtype(v.type, to)))) || b.ins.some((ins, i) => i > at && i < b.ins.length - 1 && ins.dst === v)) return;
    for (const ins of steps) copies.add(ins);
    last.a = v;
    if (v.type === to) last.op = Op.Mov;
  }

  run(fn: Fn): void {
    const isTest = (b: Block): boolean => !b.isLoop && b.ins.length <= LONGEST && b.last().op === Op.Br && b.ins.every(ins => ins.op === Op.Br || isSimple(ins));
    if (fn.blocks.length * fn.vars.length > 20000000 || fn.isTable || fn.directives.includes("use threaded") || !fn.blocks.some(b => b.last().op === Op.Br)) return;
    countDefinitions(fn);
    const ways = new Map<Block, int>(), copies = new Set<Ins>();
    const count = (to: Block, more: int): void => void ways.set(to, (ways.get(to) ?? 0) + more);
    for (const b of fn.blocks) successors(b.last(), to => count(to, 1));
    for (const b of fn.blocks) for (const ins of b.ins) if (ins.throws && ins.handler !== null) count(ins.handler, 1);
    for (const b of fn.blocks.slice()) this.withoutBranch(fn, b, ways);
    for (const b of fn.isCtor || fn.directives.includes("use open") ? [] : fn.blocks) this.readBoth(b, ways);
    this.passed.clear();
    for (const b of this.p.usual === null ? [] : fn.blocks) {
      const end = b.last(), test = b.ins.at(-2);
      if (end.op === Op.Br && test?.op === Op.Is && test!.dst === end.a && test!.name === "" && test!.ty!.isNumber() && ways.get(end.to!) === 1 && end.to !== end.other) this.passed.set(end.to!, test!);
    }
    const tests = new Set<Block>(fn.blocks.filter(b => (ways.get(b) ?? 0) > 1 && isTest(b))), left = new Set<Block>();
    const handsOn = (b: Block): boolean => this.p.usual !== null && !b.isLoop && b.ins.length <= 4 && b.last().op === Op.Jmp && b.last().to!.order > b.order && b.ins.every(ins => ins.op === Op.Jmp || (isSimple(ins) && ins.op <= Op.Conv));
    for (const b of fn.blocks) {
      for (let end = b.last(); end.op === Op.Jmp && end.to!.order > b.order; end = b.last()) {
        const known = new Map<Var, Type>(), way = [end.to!];
        while (way.length < 4 && handsOn(way.at(-1)!)) way.push(this.wayOn(b, way.at(-1)!, known)!);
        let to = tests.has(way.at(-1)!) ? this.wayOn(b, way.at(-1)!, known) : null;
        if (to === null) break;
        if (handsOn(to) && to.ins.some(ins => takesNumber(ins) && (known.get(ins.a!) ?? this.typeAt(ins.a!, b, b.ins.length)).isNumber())) way.push(to), (to = to.last().to!);
        b.ins.pop();
        for (const ins of way.flatMap(each => each.ins.slice(0, -1))) {
          b.ins.push(copyOf(ins, v => v, t => t));
          copies.add(b.last()).add(ins);
          ins.dst!.defs++;
          if (takesNumber(ins)) this.asItWas(b, copies);
        }
        b.ins.push(end);
        end.to = to;
        left.add(way[0]);
        count(way[0], -1);
        count(to, 1);
      }
    }
    for (const b of fn.blocks) {
      if (!left.has(b) || ways.get(b) !== 0) continue;
      successors(b.last(), to => (count(to, -1), void left.add(to)));
      b.ins = [new Ins(Op.Trap, fn.pos)];
      b.last().impossible = true;
    }
    if (copies.size > 0) this.dropDead(fn, copies);
    countDefinitions(fn);
    if (fn.blocks.some(b => b.isLoop)) this.passLoops(fn);
  }
}

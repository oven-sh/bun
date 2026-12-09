"use dough";
import { allocates } from "./contracts.ts";
import { countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, Op, VK, Var } from "./ir.ts";
import { handsOver, isChoiceOfLoop, loopAfter, Tree } from "./numbering.ts";
import { replace } from "./order.ts";
import { Program } from "./program.ts";
import { Maker, sumOf } from "./spans.ts";
import { TK } from "./types.ts";

const LONGEST_STEP = 8;
const MOST_RUNS = 32;

/** The C compiler may keep nothing but an address next to the array. */
function mayCollect(ins: Ins): boolean {
  return (ins.op >= Op.New && ins.op <= Op.CallValue) || allocates(ins);
}

function insert(b: Block, at: int, more: Ins[]): void {
  b.ins = [...b.ins.slice(0, at), ...more, ...b.ins.slice(at)];
}

/** A variable that changes by the same step in each round. */
class Counter {
  constructor(
    readonly first: Var,
    readonly step: number,
  ) {}
}

/** `counter + fixed + more` */
class Position {
  constructor(
    readonly counter: Counter,
    readonly fixed: Var | null,
    readonly more: number,
  ) {}
}

class Access {
  constructor(
    readonly block: Block,
    readonly test: Ins,
    readonly more: number,
  ) {}
}

/** Indices that move along together. */
class Run {
  readonly accesses: Access[] = [];
  constructor(
    readonly at: Position,
    readonly count: Var,
  ) {}
}

/** A loop that `Rounds` has seen to. */
export class Counted {
  constructor(
    readonly head: Block,
    readonly rounds: Var,
    /** What leads to the copy that takes nothing for granted. */
    readonly slow: Block,
    /** Makes a block that goes over to that copy, for the round that has begun. */
    readonly leave: () => Block,
  ) {}
}

/**
 * Says all indices in terms of the number of the round, and asks before the loop whether the first and the last are inside. The prover
 * does the rest.
 */
class Rounds extends Maker {
  private readonly body: Block[];
  private readonly ends: Block[];
  /** By the variable that has its value at the start of a round. */
  private readonly counters = new Map<Var, Counter>();
  private readonly homes = new Map<Var, Counter>();
  private readonly tests: Ins[] = [];

  constructor(
    p: Program,
    private readonly tree: Tree,
    private readonly choice: Block,
    private readonly head: Block,
  ) {
    super(tree.fn, p);
    this.body = this.fn.blocks.slice(head.order, head.loopEnd);
    this.ends = this.body.filter(b => tree.before[head.order].includes(b.order));
    this.like = choice.last();
  }

  private isFixed(v: Var): boolean {
    return (
      v.kind === VK.Const ||
      (v.defs === 1 && !v.addressed && (v.kind === VK.Param || this.tree.leadsTo(this.tree.setIn.get(v)!, this.choice.order)))
    );
  }

  private findCounters(): void {
    const all = this.body.flatMap(b => b.ins.slice());
    for (const start of this.choice.last().to!.ins) {
      const home = start.dst;
      if (start.op !== Op.Mov || home!.defs === 1 || home!.type.kind !== TK.Int || !this.isFixed(start.a!)) continue;
      const sets = this.ends.map(b => b.ins.filter(ins => ins.dst === home));
      if (!sets.every(s => s.length === 1 && s[0].op === Op.Mov) || all.filter(ins => ins.dst === home).length !== sets.length) continue;
      const isEarly = (ins: Ins): boolean => this.ends.every((b, i) => b.ins.indexOf(ins) < b.ins.indexOf(sets[i][0]));
      const copies = all.filter(ins => ins.op === Op.Mov && ins.a === home && ins.dst!.defs === 1 && isEarly(ins)).map(ins => ins.dst!);
      const sums = sets.map(s => sumOf(s[0].a!));
      if (!sums.every(s => s.base !== null && copies.includes(s.base) && s.more === sums[0].more)) continue;
      const counter = new Counter(start.a!, sums[0].more);
      for (const v of copies) this.counters.set(v, counter);
      if (home!.type.hi === 2147483647 && (home!.type.lo === 0 || home!.type === this.p.types.i32)) this.homes.set(home!, counter);
    }
  }

  private positionOf(v: Var): Position | null {
    const sum = sumOf(v);
    const counter = sum.base === null ? undefined : this.counters.get(sum.base);
    if (counter !== undefined) return new Position(counter, null, sum.more);
    const def = sum.base?.defs === 1 ? sum.base!.def : null;
    if (def?.op !== Op.Bin || def!.sub !== B.Add || def!.checked) return null;
    const fixed = this.isFixed(def!.a!) ? def!.a! : this.isFixed(def!.b!) ? def!.b! : null;
    const inner = fixed === null ? null : this.positionOf(fixed === def!.a ? def!.b! : def!.a!);
    return inner === null || inner.fixed !== null ? null : new Position(inner.counter, fixed, inner.more + sum.more);
  }

  private isInside(b: Block): boolean {
    return this.tree.isIn(b.order, this.head.order);
  }

  /** The first that may leave for good. Each round gets to it. */
  private blockThatLeaves(): Block | null {
    for (let b = this.head; b.last().op === Op.Br || b.last().op === Op.Jmp;) {
      const next = [b.last().to!, b.last().other ?? b.last().to!];
      const out = next.find(n => !this.isInside(n));
      if (out?.cold === false) return b;
      if (out === undefined && next[0] !== next[1]) return null;
      b = next.find(n => this.isInside(n))!;
      if (b === this.head || this.tree.before[b.order].length > 1) return null;
    }
    return null;
  }

  private before(op: B, a: Var, b: Var): Var {
    const end = this.choice.ins.pop()!;
    const made = this.compute(this.choice.ins, op, a, b);
    this.choice.ins.push(end);
    return made;
  }

  private demand(op: B, a: Var, b: Var): void {
    this.tests.push(this.made(Op.Bin, op, this.p.types.bool, a, b, this.like));
  }

  /** The prover forgets what is no longer used. */
  private keep(v: Var): void {
    for (const b of this.ends) {
      const use = this.made(Op.Mov, B.Add, v.type, v, null, this.like);
      use.name = "keep";
      b.ins.splice(b.ins.length - 1, 0, use);
    }
  }

  private replaceFrom(b: Block, old: Var, now: Var): void {
    for (const user of this.fn.blocks) {
      if (user.order < b.order || user.order >= this.tree.above.length || !this.tree.leadsTo(b.order, user.order)) continue;
      for (const ins of user.ins)
        if (ins.op === Op.Conv && ins.a === old && ins.dst!.type.kind === TK.Int && !ins.wraps) ins.dst!.isWide = true;
      for (const ins of user.ins) replace(ins, old, now);
    }
  }

  private findRuns(from: Block): Run[] {
    const runs = new Map<string, Run>();
    for (const b of this.body) {
      const test = b.last().op === Op.Br && b.last().a!.defs === 1 ? b.last().a!.def : null;
      if (
        test?.op !== Op.Bin ||
        test!.sub !== B.Inside ||
        !b.ins.includes(test!) ||
        !this.isFixed(test!.b!) ||
        !this.tree.leadsTo(from.order, b.order)
      )
        continue;
      if (!this.ends.every(end => this.tree.leadsTo(b.last().to!.order, end.order))) continue;
      if (this.isFixed(test!.a!)) this.demand(B.Inside, test!.a!, test!.b!);
      const at = this.positionOf(test!.a!);
      if (at === null || at.counter.step === 0 || Math.abs(at.counter.step) > LONGEST_STEP) continue;
      const key = [at.counter.first.id, at.counter.first.num, at.counter.step, at.fixed?.id ?? "", test!.b!.id].join();
      if (!runs.has(key)) runs.set(key, new Run(at, test!.b!));
      runs.get(key)!.accesses.push(new Access(b, test!, at.more));
    }
    return [...runs.values()].slice(0, MOST_RUNS);
  }

  /** `last` is the number of the last round. What this adds to `first` comes after the test that the round is one of them. */
  private follow(run: Run, last: Var, round: Var, first: Ins[]): void {
    const { counter, fixed } = run.at;
    const start = fixed === null ? counter.first : this.before(B.Add, counter.first, fixed);
    const least = Math.min(...run.accesses.map(a => a.more));
    const most = Math.max(...run.accesses.map(a => a.more));
    if (counter.step < 0) {
      this.demand(B.Lt, this.before(B.Add, start, this.number(most)), run.count);
      this.keep(run.count);
    } else {
      this.demand(B.Ge, start, this.number(0 - least));
    }
    const room =
      counter.step < 0
        ? this.before(B.Add, start, this.number(least))
        : this.before(B.Sub, this.before(B.Sub, run.count, start), this.number(most + 1));
    const rounds = Math.abs(counter.step) === 1 ? room : this.divided(room, Math.abs(counter.step));
    this.demand(B.Le, last, rounds);
    this.keep(rounds);
    const now = this.compute(
      first,
      counter.step < 0 ? B.Sub : B.Add,
      start,
      this.compute(first, B.Mul, round, this.number(Math.abs(counter.step))),
    );
    const done = new Set<number>();
    for (const a of run.accesses) {
      const index = a.test.a!;
      if (done.has(a.more) && sumOf(index).base === sumOf(now).base) continue;
      done.add(a.more);
      const added: Ins[] = [];
      added.push(this.made(Op.Conv, B.Add, index.type, this.compute(added, B.Add, now, this.number(a.more)), null, a.test));
      insert(a.block, a.block.ins.indexOf(a.test), added);
      a.test.a = added[added.length - 1].dst;
      this.replaceFrom(a.block.last().to!, index, a.test.a!);
    }
  }

  /** The ways out can tell from the round where the counters are. */
  private recount(from: Block, round: Var): void {
    for (const b of this.fn.blocks.filter(
      each => each.cold && each.order < this.tree.above.length && this.tree.leadsTo(from.order, each.order),
    )) {
      b.ins = b.ins.flatMap(ins => {
        const counter = ins.op === Op.Mov ? this.homes.get(ins.a!) : undefined;
        if (counter === undefined || Math.abs(counter.step) > LONGEST_STEP) return [ins];
        const all: Ins[] = [];
        ins.a = this.compute(
          all,
          counter.step < 0 ? B.Sub : B.Add,
          counter.first,
          this.compute(all, B.Mul, round, this.number(Math.abs(counter.step))),
        );
        ins.op = Op.Conv;
        return [...all, ...this.cut(ins)];
      });
    }
  }

  private cut(conv: Ins): Ins[] {
    conv.wraps = conv.dst!.type === this.p.types.i32;
    if (conv.wraps) return [conv];
    const low = this.made(Op.Conv, B.Add, this.p.types.i32, conv.a!, null, this.like);
    low.wraps = true;
    conv.op = Op.Bin;
    conv.sub = B.And;
    conv.a = low.dst;
    conv.b = this.number(2147483647);
    return [low, conv];
  }

  private divided(room: Var, by: number): Var {
    const ts = this.p.types;
    const some = this.made(Op.Bin, B.Max, ts.range(0, Math.max(room.type.hi, 0)), room, this.number(0), this.like);
    const quotient = this.made(Op.Bin, B.IDiv, ts.range(0, Math.floor(some.dst!.type.hi / by)), some.dst!, this.number(by), this.like);
    this.choice.ins.splice(this.choice.ins.length - 1, 0, some, quotient);
    this.demand(B.Ge, room, this.number(0));
    this.demand(B.Le, some.dst!, room);
    return quotient.dst!;
  }

  private leave(slow: Block, round: Var): Block {
    const b = new Block(this.fn.blocks.length),
      end = new Ins(Op.Jmp, this.like.pos);
    for (const [home, counter] of this.homes) {
      if (Math.abs(counter.step) > LONGEST_STEP) continue;
      const now = this.compute(
        b.ins,
        counter.step < 0 ? B.Sub : B.Add,
        counter.first,
        this.compute(b.ins, B.Mul, round, this.number(Math.abs(counter.step))),
      );
      const set = this.made(Op.Conv, B.Add, home.type, now, null, this.like);
      set.dst = home;
      b.ins.push(...this.cut(set));
    }
    end.to = slow.last().to;
    b.ins.push(end);
    b.cold = true;
    this.fn.blocks.push(b);
    return b;
  }

  /** Null if nothing has been done. */
  run(): Counted | null {
    if (this.body.some(b => (b.isLoop && b !== this.head) || b.ins.some(mayCollect)) || !this.tree.hasOneDoor[this.head.order]) return null;
    this.findCounters();
    const leaves = this.blockThatLeaves();
    const end = leaves?.last();
    const test = end?.a!.defs === 1 ? end!.a!.def : null;
    if (test?.op !== Op.Bin || test!.sub < B.Lt || test!.sub > B.Ge || test!.a!.type.kind !== TK.Int || !leaves!.ins.includes(test!))
      return null;
    const stays = this.isInside(end!.to!);
    const inside = stays ? end!.to! : end!.other!;
    const isTurned = this.isFixed(test!.a!);
    const bound = isTurned ? test!.a! : test!.b!;
    const at = this.positionOf(isTurned ? test!.b! : test!.a!);
    const isBelow = test!.sub <= B.Le === (stays !== isTurned);
    const isStrict = (test!.sub === B.Lt || test!.sub === B.Gt) === stays;
    if (
      at === null ||
      at.fixed !== null ||
      !this.isFixed(bound) ||
      at.counter.step !== (isBelow ? 1 : -1) ||
      this.tree.before[inside.order].length > 1
    )
      return null;
    const runs = this.findRuns(inside);
    if (runs.length + this.tests.length === 0) return null;
    const distance = isBelow ? this.before(B.Sub, bound, at.counter.first) : this.before(B.Sub, at.counter.first, bound);
    const last = this.before(B.Add, distance, this.number((isBelow ? 0 - at.more : at.more) - Number(isStrict)));
    if (isBelow && !isStrict && bound.type.hi >= 2147483647) this.demand(B.Lt, bound, this.number(2147483647));
    const rounds = this.made(Op.Mov, B.Add, this.p.types.range(0, 2 ** 34), this.number(0), null, this.like);
    rounds.dst!.defs = 2;
    const round = this.made(Op.Mov, B.Add, rounds.dst!.type, rounds.dst!, null, this.like);
    this.choice.last().to!.ins.unshift(rounds);
    this.head.ins.unshift(round);
    for (const b of this.ends) {
      const more: Ins[] = [];
      more.push(this.made(Op.Conv, B.Add, rounds.dst!.type, this.compute(more, B.Add, round.dst!, this.number(1)), null, this.like));
      more.push(this.made(Op.Mov, B.Add, rounds.dst!.type, more[more.length - 1].dst!, null, this.like));
      more[more.length - 1].dst = rounds.dst;
      insert(b, b.ins.length - 1, more);
    }
    test!.sub = stays ? B.Le : B.Gt;
    test!.a = round.dst;
    test!.b = last;
    const first: Ins[] = [];
    this.keep(distance);
    for (const run of runs) this.follow(run, last, round.dst!, first);
    for (const run of runs) for (const a of run.accesses) a.test.name = "";
    const now = this.compute(first, isBelow ? B.Add : B.Sub, at.counter.first, round.dst!);
    this.recount(inside, round.dst!);
    for (const b of this.body) {
      for (const v of b.ins.map(ins => ins.dst)) {
        const its =
          v?.defs === 1 && v!.type.kind === TK.Int && (b.order < inside.order || this.counters.has(v!)) ? this.positionOf(v!) : null;
        if (its?.counter !== at.counter || its!.fixed !== null) continue;
        first.push(this.made(Op.Conv, B.Add, v!.type, this.compute(first, B.Add, now, this.number(its!.more)), null, this.like));
        this.replaceFrom(inside, v!, first[first.length - 1].dst!);
      }
    }
    insert(inside, 0, first);
    const slow = this.like.other!;
    for (const t of this.tests.reverse()) this.testFirst(this.choice, t);
    return new Counted(this.head, rounds.dst!, slow, () => this.leave(slow, round.dst!));
  }
}

/** The blocks have been laid out. */
export function countRounds(fn: Fn, p: Program): Counted[] {
  const counted: Counted[] = [];
  const choices = fn.blocks.filter(isChoiceOfLoop);
  if (choices.length > 0) countDefinitions(fn);
  const tree = choices.length === 0 ? null : new Tree(fn);
  for (const b of choices) {
    const end = b.last();
    const head = handsOver(b) ? null : loopAfter(b, tree!);
    const rounds = head === null ? null : new Rounds(p, tree!, b, head).run();
    if (rounds !== null) counted.push(rounds);
    end.a!.def!.op = Op.Nop;
    end.to = rounds !== null || end.a!.def!.init || handsOver(b) ? end.to : end.other;
    end.op = Op.Jmp;
    end.a = end.other = null;
  }
  fn.presumes = fn.blocks.some(b => b.last().op === Op.Br && b.last().a!.def?.name === "presumed");
  for (const b of choices) b.ins = b.ins.filter(ins => ins.op !== Op.Nop);
  return counted;
}

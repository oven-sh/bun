"use dough";
import { allocates } from "./contracts.ts";
import { copyOf } from "./inline.ts";
import { B, Block, Fn, Ins, Op, PK, Place, Proj, VK, Var } from "./ir.ts";
import { Counted } from "./loops.ts";
import { Tree } from "./numbering.ts";
import { eachNext } from "./order.ts";
import { Program } from "./program.ts";
import { Maker, sumOf } from "./spans.ts";
import { eachOperand } from "./template.ts";
import { TK, Type } from "./types.ts";

const ROWS = 6;
const FEWEST_ROUNDS = 16;
const LARGEST = 400;
const NEVER = "jammed";
const WIDE = new Set<string>(["load16", "load32", "load64", "store16", "store32", "store64"]);
const CALM = new Set<string>(
  "tail atLeast typedSub bitsOf bitsOf32 floatOf floatOf32 rawOf rawOf32 fround sqrt floor ceil trunc abs clz32".split(" "),
);

/** A loop that goes on while `round <= last`. */
class Inner {
  constructor(
    readonly entry: Block,
    readonly head: Block,
    readonly leaves: Block,
    readonly rounds: Var,
    readonly round: Var,
    readonly last: Var,
  ) {}
}

/** Element `base + more + round * step` of what `object` has. */
class Touch {
  constructor(
    readonly object: Var,
    /** In bytes. */
    readonly offset: Var | null,
    readonly size: int,
    readonly base: Var,
    readonly more: number,
    /** 0 outside the loop, NaN if it cannot be told. */
    readonly step: number,
    readonly writes: boolean,
  ) {}
}

/** How far `later.base` must not be ahead of `earlier.base`, give or take the way that the loop goes. */
class Distance {
  least: number = Infinity;
  most: number = -Infinity;
  constructor(
    readonly earlier: Touch,
    readonly later: Touch,
    readonly step: number,
    readonly unit: int,
  ) {}
}

/** One round of the outer loop. */
class Row {
  /** What touches elements before the inner loop and after it. */
  readonly before: Ins[] = [];
  readonly after: Ins[] = [];
  /** In the loop or before it, and in the loop or after it. */
  readonly early: Touch[] = [];
  readonly late: Touch[] = [];
  constructor(readonly names: Map<Var, Var>) {}
}

/** Of the part of a buffer that it reads or writes, or 0. */
function bytesOf(ins: Ins): int {
  if (ins.op === Op.Prim) return WIDE.has(ins.name) ? Number(ins.name.slice(-2)) >> 3 : 0;
  const t = ins.place?.base.type;
  return (t?.kind === TK.Slice || t?.kind === TK.Typed) && ins.place!.projs.length === 1 && ins.place!.base.kind !== VK.Global ? 1 : 0;
}

function isElement(ins: Ins): boolean {
  const steps = ins.place?.projs ?? [];
  return (
    ins.op !== Op.Len && (bytesOf(ins) > 0 || steps.some(s => s.kind === PK.Index && s.from.kind === TK.Array && s.type.kind === TK.F64))
  );
}

function indexOf(ins: Ins): Var {
  return ins.op === Op.Prim ? ins.args[1] : ins.place!.projs[ins.place!.projs.length - 1].index!;
}

function isPlain(ins: Ins): boolean {
  if (ins.throws || allocates(ins) || ins.dst?.addressed === true || ins.dst?.zeroed === true) return false;
  if (ins.op === Op.Prim) return CALM.has(ins.name) || bytesOf(ins) > 0;
  const isInField = (): boolean => ins.place!.deref && ins.place!.projs.length === 2 && ins.place!.projs[0].kind === PK.Field;
  if (isElement(ins)) return (ins.op === Op.Load || ins.op === Op.Store) && (bytesOf(ins) > 0 || isInField());
  return ins.op <= Op.Load || ins.op === Op.Borrow || (ins.op >= Op.Len && ins.op <= Op.Is) || ins.op === Op.Jmp || ins.op === Op.Br;
}

function isFloat(v: Var | null): boolean {
  return v?.type.kind === TK.F64 || v?.type.kind === TK.F32;
}

function lasts(v: Var): boolean {
  return v.kind >= VK.Global || v.defs === 1;
}

function original(v: Var): Var {
  return v.defs === 1 && v.def?.op === Op.Mov ? original(v.def.a!) : v;
}

function operands(ins: Ins): Var[] {
  const all: Var[] = [];
  eachOperand(ins, v => void all.push(v));
  return all;
}

/**
 * If each round of a loop has to wait for the one before, several rounds of the loop around it are done at a time, provided that no two
 * accesses to an element change places. Each is a step behind the one before, so that it does not wait for that either.
 */
class Jam extends Maker {
  private readonly blocks: Block[] = [];
  private readonly outer: Block;
  private readonly line: Block[] = [];
  private readonly rows: Row[] = [];
  private readonly shared = new Map<Ins, Ins>();
  private readonly inside = new Set<Var | null>();
  private readonly never: Block;
  private cur: Block;
  private isImpossible = false;

  constructor(
    p: Program,
    private readonly tree: Tree,
    private readonly c: Inner,
  ) {
    super(tree.fn, p);
    this.like = c.entry.last();
    this.outer = this.fn.blocks[tree.outer[c.head.order]];
    this.cur = this.block();
    this.never = this.block();
    this.never.cold = true;
    this.never.ins.push(new Ins(Op.Trap, this.like.pos));
    this.never.last().name = NEVER;
  }

  private block(): Block {
    const b = new Block(this.fn.blocks.length + this.blocks.length);
    b.isUnsettled = this.c.entry.isUnsettled;
    this.blocks.push(b);
    return b;
  }

  private another(v: Var): Var {
    const made = new Var(this.fn.vars.length, VK.Temp, v.type);
    made.isWide = v.isWide;
    made.defs = v.defs;
    this.fn.vars.push(made);
    return made;
  }

  private end(op: Op, test: Var | null, to: Block, other: Block | null, next: Block): void {
    const ins = new Ins(op, this.like.pos);
    ins.module = this.like.module;
    ins.a = test;
    ins.to = to;
    ins.other = other;
    this.cur.ins.push(ins);
    this.cur = next;
  }

  private test(op: B, a: Var, b: Var): Var {
    this.cur.ins.push(this.made(Op.Bin, op, this.p.types.bool, a, b, this.like));
    return this.cur.last().dst!;
  }

  private copy(ins: Ins, names: Map<Var, Var>, dst: Var | null): Ins {
    const c = copyOf(
      ins,
      v => names.get(v) ?? v,
      b => b,
    );
    c.dst = dst;
    if (dst !== null) names.set(ins.dst!, dst);
    if (dst !== null) dst.def = c;
    return c;
  }

  /** False if there is more than one way through the inner loop. */
  private findLine(): boolean {
    for (let b = this.c.head; ;) {
      this.line.push(b);
      const end = b.last();
      const next = [end.to!, end.other ?? end.to!].filter(n => this.tree.isIn(n.order, this.c.head.order));
      if (!b.ins.every(isPlain) || next.length !== (end.op === Op.Jmp ? 2 : 1)) return false;
      b = next[0];
      if (b === this.c.head) return this.line.length === b.loopEnd - b.order;
    }
  }

  private asksAboutMemory(all: Ins[]): boolean {
    const found = new Set<Var | null>();
    for (const ins of [...all, ...all])
      if (isElement(ins) || ins.op === Op.Load || operands(ins).some(v => found.has(v))) found.add(ins.dst);
    return all.some(ins => ins.op === Op.Br && found.has(ins.a));
  }

  /** The processor has more time than work. */
  private waits(all: Ins[]): boolean {
    const time = (ins: Ins): int =>
      ins.name === "sqrt" || (ins.op === Op.Bin && ins.sub === B.Div) ? 13 : ins.op === Op.Bin && isFloat(ins.dst) ? 3 : 0;
    const work = all.filter(ins => time(ins) > 0 || isElement(ins)).length;
    return all.some(start => {
      if (start.op !== Op.Mov || start.a!.defs < 2 || !isFloat(start.a)) return false;
      const since = new Map<Var, int>([[start.dst!, 0]]);
      for (const ins of all) {
        const latest = Math.max(-1, ...operands(ins).map(v => since.get(v) ?? -1));
        if (latest >= 0 && ins.dst !== null) since.set(ins.dst, latest + time(ins));
      }
      return (since.get(start.a!) ?? 0) * 2 >= work;
    });
  }

  /** The blocks of the outer loop itself that `ways` gets to. */
  private stretch(first: Block, ways: (b: Block) => Block[]): Block[] {
    const found = new Set<Block>([first]);
    for (const b of found) for (const n of ways(b)) found.add(n);
    const all = [...found];
    all.sort((x, y) => x.order - y.order);
    this.isImpossible ||= all.some(b => this.tree.loop[b.order] !== this.outer.order || !b.ins.every(isPlain));
    return all;
  }

  /** `round`: null outside the loop. */
  private touch(ins: Ins, round: Var | null): Touch {
    const size = bytesOf(ins),
      view = original(ins.op === Op.Prim ? ins.args[0] : ins.place!.base),
      at = indexOf(ins);
    const part = size > 0 && view.def?.name === "typedSub" ? view.def : null;
    const whole = size === 0 ? ins : original(part?.args[0] ?? view).def;
    this.isImpossible ||=
      size > 0 &&
      (view.defs !== 1 || whole?.op !== Op.Borrow || whole!.dst!.defs !== 1 || whole!.place!.projs.length !== 1 || !whole!.place!.deref);
    const isScaled = at.def?.op === Op.Bin && at.def!.sub === B.Mul && at.def!.b!.kind === VK.Const && at.def!.b!.num === size;
    let sum = sumOf(size > 1 && isScaled ? at.def!.a! : at);
    let more = sum.more;
    let step = round === null ? 0 : sum.base === round ? 1 : NaN;
    const def = sum.base?.def ?? null,
      by = def?.b?.def ?? null;
    const times =
      by?.op === Op.Bin && by!.sub === B.Mul && by!.a === round && by!.b!.kind === VK.Const ? by!.b!.num : def?.b === round ? 1 : 0;
    if (round !== null && def?.op === Op.Bin && def!.sub <= B.Sub && times !== 0) {
      step = def!.sub === B.Add ? times : 0 - times;
      sum = sumOf(def!.a!);
      more += sum.more;
    }
    const base = sum.base === null || sum.base === round ? this.number(0) : sum.base;
    const object = whole?.place?.base ?? view,
      offset = part?.args[1] ?? null;
    this.isImpossible ||= !lasts(object) || this.inside.has(object) || this.inside.has(offset);
    const isRegular = (size <= 1 || isScaled) && lasts(base) && !this.inside.has(base);
    return new Touch(object, offset, size, base, more, isRegular ? step : NaN, ins.op === Op.Store || ins.name.startsWith("store"));
  }

  /**
   * Does what `blocks` do on the ways that end with a jump to `goal`, but for what has to do with elements or with what is `waiting`. That
   * is `putOff`. What is `unknown` cannot be waited for.
   */
  private anticipate(blocks: Block[], goal: Block, names: Map<Var, Var>, waiting: Set<Var>, unknown: Set<Var>, putOff: Ins[]): void {
    const next = this.block();
    const copies = new Map<Block, Block>(blocks.map<[Block, Block]>(b => [b, this.block()]));
    const target = (b: Block): Block => (b === goal ? next : (copies.get(b) ?? this.c.entry));
    const ends = blocks.filter(b => b.last().to === goal || b.last().other === goal);
    const pending = new Set<Block>([blocks[0]]);
    const sets = new Map<Block, Gc<Set<Var>>>();
    const homes = new Map<Var, Var>();
    const isWanted = new Set<Var>();
    const common = (from: Block[]): Set<Var> => new Set<Var>([...homes.keys()].filter(v => from.every(b => sets.get(b)?.has(v) !== false)));
    this.end(Op.Jmp, null, copies.get(blocks[0])!, null, next);
    for (const b of blocks) {
      const set: Gc<Set<Var>> = b === blocks[0] ? new Set<Var>() : common(this.tree.before[b.order].map(i => this.fn.blocks[i]));
      const isCertain = pending.delete(b) && pending.size === 0;
      eachNext(b, n => void ((n === goal || copies.has(n)) && pending.add(n)));
      const isDone = b !== this.c.entry && this.tree.leadsTo(b.order, this.c.entry.order);
      sets.set(b, set);
      for (const ins of b.ins) {
        const from = operands(ins),
          dst = ins.dst;
        const waits = isElement(ins) || from.some(v => waiting.has(v));
        this.isImpossible ||=
          from.some(v => unknown.has(v) || (homes.has(v) && !set.has(v))) || (waits && (!isCertain || ins.op >= Op.Jmp));
        this.isImpossible ||= isElement(ins) && waiting.has(indexOf(ins));
        this.isImpossible ||= !waits && dst !== null && homes.has(dst) && (isWanted.has(dst) || waiting.has(dst));
        if (dst === this.c.rounds && this.rows.length > 1) continue;
        for (const v of from) if (waits && homes.has(v)) isWanted.add(v);
        if (isDone && !waits && dst?.defs === 1 && from.every(v => (names.get(v) ?? v) === v && lasts(v))) {
          names.delete(dst!);
        } else if (ins.op >= Op.Jmp) {
          const isSettled = isDone && ins.op === Op.Br && !names.has(ins.a!) && copies.has(ins.to!) !== copies.has(ins.other!);
          this.cur = copies.get(b)!;
          if (isSettled) this.end(Op.Jmp, null, target(copies.has(ins.to!) ? ins.to! : ins.other!), null, next);
          else
            this.end(
              ins.op,
              ins.a === null ? null : (names.get(ins.a) ?? ins.a),
              target(ins.to!),
              ins.other === null ? null : target(ins.other),
              next,
            );
        } else {
          if (dst !== null && dst.defs > 1 && !homes.has(dst)) homes.set(dst, this.another(dst));
          (waits ? putOff : copies.get(b)!.ins).push(this.copy(ins, names, dst === null ? null : (homes.get(dst) ?? this.another(dst))));
        }
        if (dst === null) continue;
        set.add(dst);
        unknown.delete(dst);
        if (waits) waiting.add(dst);
        else waiting.delete(dst);
      }
    }
    const certain = common(ends);
    for (const v of homes.keys()) if (!certain.has(v)) unknown.add(v);
  }

  /** The prover learns nothing from it, so that it has to take note of the tests of short loops. */
  private isLong(last: Var): Var {
    const ts = this.p.types, most = Math.max(last.type.hi, 0);
    const some = this.made(Op.Bin, B.Max, ts.range(0, most), last, this.number(0), this.like);
    const times = this.made(Op.Bin, B.IDiv, ts.range(0, Math.floor(most / FEWEST_ROUNDS)), some.dst!, this.number(FEWEST_ROUNDS), this.like);
    this.cur.ins.push(some, times);
    return this.test(B.Ge, times.dst!, this.number(1));
  }

  private move(to: Var, from: Var): void {
    this.cur.ins.push(this.made(Op.Mov, B.Add, to.type, from, null, this.like));
    this.cur.last().dst = to;
  }

  private later(round: Var, more: int, type: Type): Var {
    this.cur.ins.push(this.made(Op.Conv, B.Add, type, this.compute(this.cur.ins, B.Add, round, this.number(more)), null, this.like));
    return this.cur.last().dst!;
  }

  /** A loop from `first` to `last`, in which each of the rows is one round behind the one before. It returns where it has stopped. */
  private goRound(rows: Row[], first: Var, last: Var, isTheEnd: boolean): Var {
    const [loop, inside, done] = [this.block(), this.block(), this.block()];
    const rounds = this.another(this.c.rounds), type = rounds.type, upTo = this.line.indexOf(this.c.leaves) + 1;
    rounds.type = this.p.types.range(rows.length - 1, type.hi);
    this.shared.clear();
    this.move(rounds, first);
    this.end(Op.Jmp, null, loop, null, loop);
    this.cur.ins.push(this.made(Op.Mov, B.Add, rounds.type, rounds, null, this.like));
    const round = this.cur.last().dst!;
    if (isTheEnd) rows[0].names.set(this.c.round, round);
    if (isTheEnd) this.goAlong(this.line.slice(0, upTo), rows[0], true);
    if (last !== this.c.last) {
      const goesOn = this.block();
      this.end(Op.Br, this.test(B.Le, round, this.c.last), goesOn, done, goesOn);
    }
    this.end(Op.Br, this.test(B.Le, round, last), inside, done, inside);
    for (const row of rows) {
      const from = this.blocks.length, start = this.cur, at = start.ins.length;
      row.names.set(this.c.round, row === rows[0] ? round : this.later(round, 0 - rows.indexOf(row), type));
      row.names.get(this.c.round)!.def = null;
      this.goAlong(this.line.slice(isTheEnd ? upTo : 0), row, row === rows[0]);
      for (const ins of rows.length === 1 ? [] : [...start.ins.slice(at), ...this.blocks.slice(from).flatMap(b => b.ins.slice())].filter(isElement))
        row.late.push(this.touch(ins, row.names.get(this.c.round)!));
      row.early.push(...row.late);
    }
    this.move(rounds, this.later(round, 1, rounds.type));
    this.end(Op.Jmp, null, loop, null, done);
    return round;
  }

  private goAlong(blocks: Block[], row: Row, isFirst: boolean): void {
    for (const ins of blocks.flatMap(b => b.ins.slice())) {
      const dst = ins.dst,
        same = this.shared.get(ins);
      if (ins.op === Op.Jmp || ins === this.c.leaves.last() || dst === this.c.round || dst === this.c.rounds) continue;
      const now = operands(ins).map(v => row.names.get(v) ?? v);
      if (same !== undefined && operands(same).every((v, i) => v === now[i]) && (dst === null || !row.names.has(dst))) {
        if (dst !== null) row.names.set(dst, same.dst!);
        continue;
      }
      const c = this.copy(ins, row.names, dst === null ? null : (row.names.get(dst) ?? this.another(dst)));
      if (isFirst && !isElement(ins) && (dst?.defs ?? 1) === 1 && now.every(lasts)) this.shared.set(ins, c);
      this.cur.ins.push(c);
      if (dst !== null) this.inside.add(c.dst);
      if (ins.op !== Op.Br) continue;
      this.cur = this.block();
      const stays = this.tree.isIn(ins.to!.order, this.c.head.order);
      c.to = stays ? this.cur : this.never;
      c.other = stays ? this.never : this.cur;
    }
  }

  private isLive(v: Var, at: Block): boolean {
    const seen = new Set<Block>([at]);
    for (const b of seen) {
      const first = b.ins.find(ins => ins.dst === v || operands(ins).includes(v));
      if (first !== undefined && operands(first).includes(v)) return true;
      if (first === undefined || b.ins.some(ins => ins.throws)) eachNext(b, n => void seen.add(n));
    }
    return false;
  }

  /** Goes on where the two may have the same elements. */
  private ifSame(a: Var, b: Var, otherwise: Block): void {
    if (a === b) return;
    const same = this.block(),
      other = this.block(),
      shares = a.type.cls!.fields.find(f => f.name === "isShared");
    this.end(Op.Br, this.test(B.Eq, a, b), same, shares === undefined ? otherwise : other, other);
    if (shares !== undefined) {
      this.cur.ins.push(this.made(Op.Load, B.Add, shares.type, a, null, this.like));
      this.cur.last().a = null;
      this.cur.last().place = new Place(a, true, [new Proj(PK.Field, shares, null, a.type, shares.type)], shares.type);
      this.end(Op.Br, this.cur.last().dst, same, otherwise, same);
    }
    this.cur = same;
  }

  private keepAway(d: Distance, rounds: Var): void {
    const plus = (a: Var, b: Var): Var => this.compute(this.cur.ins, B.Add, a, b);
    const where = (t: Touch): Var => plus(this.compute(this.cur.ins, B.Mul, t.base, this.number(d.unit)), t.offset ?? this.number(0));
    const [from, to] = d.step < 0 ? [where(d.later), where(d.earlier)] : [where(d.earlier), where(d.later)];
    const way = d.step === 0 ? this.number(0) : this.compute(this.cur.ins, B.Mul, rounds, this.number(Math.abs(d.step) * d.unit));
    const ahead = plus(
      plus(this.compute(this.cur.ins, B.Sub, to, from), this.number(0 - d.least)),
      d.earlier.step === 0 ? way : this.number(0),
    );
    const next = this.block();
    this.end(Op.Br, this.test(B.Inside, ahead, plus(way, this.number(d.most - d.least + 1))), this.c.entry, next, next);
  }

  /** What an earlier row touches in some round, a later row does not touch in an earlier round. */
  private keepOrder(): void {
    const found = new Map<string, Gc<Map<string, Distance>>>();
    const pairs = this.rows.flatMap((row, i) =>
      row.late.flatMap(a => this.rows.slice(i + 1).flatMap(other => other.early.map<[Touch, Touch]>(b => [a, b]))),
    );
    for (const [a, b] of pairs) {
      if ((!a.writes && !b.writes) || a.object.type !== b.object.type) continue;
      const step = a.size === b.size && (a.step === b.step || a.step * b.step === 0) ? a.step || b.step : NaN;
      const unit = a.offset !== null || b.offset !== null ? a.size : 1;
      const objects = Math.min(a.object.id, b.object.id) + " " + Math.max(a.object.id, b.object.id);
      const key = [a.base.id, a.base.num, a.offset?.id ?? "", a.step, b.base.id, b.base.num, b.offset?.id ?? "", step].join();
      if (!found.has(objects)) found.set(objects, new Map<string, Distance>());
      if (!found.get(objects)!.has(key)) found.get(objects)!.set(key, new Distance(a, b, step, unit));
      const d = found.get(objects)!.get(key)!,
        behind = (step < 0 ? b.more - a.more : a.more - b.more) * unit;
      d.least = Math.min(d.least, behind + Number(a.step !== 0 && b.step !== 0));
      d.most = Math.max(d.most, behind);
    }
    const rounds = this.made(
      Op.Bin,
      B.Max,
      this.p.types.range(0, Math.max(this.c.last.type.hi, 0)),
      this.c.last,
      this.number(0),
      this.like,
    );
    this.cur.ins.push(rounds);
    for (const group of found.values()) {
      const all = [...group.values()],
        done = this.block(),
        isKnown = all.every(d => d.step === d.step);
      this.isImpossible ||= !isKnown && all[0].earlier.object === all[0].later.object;
      this.ifSame(all[0].earlier.object, all[0].later.object, done);
      for (const d of isKnown ? all : []) this.keepAway(d, rounds.dst!);
      this.end(Op.Jmp, null, isKnown ? done : this.c.entry, null, done);
    }
  }

  run(): void {
    const { entry, head, leaves, round, rounds, last } = this.c;
    const door = this.tree.before[entry.order];
    if (door.length !== 1 || this.fn.blocks[door[0]].last().op !== Op.Jmp || !this.tree.hasOneDoor[this.outer.order] || !this.findLine())
      return;
    const inner = this.line.flatMap(b => b.ins.slice());
    if (this.asksAboutMemory(inner) || !this.waits(inner)) return;
    const exit = this.tree.isIn(leaves.last().to!.order, head.order) ? leaves.last().other! : leaves.last().to!;
    const before = this.stretch(entry, b => (b === this.outer ? [] : this.tree.before[b.order].map(i => this.fn.blocks[i])));
    const isOnward = (b: Block): boolean => !b.cold && b !== this.outer && this.tree.isIn(b.order, this.outer.order);
    const after = this.stretch(exit, b => [b.last().to ?? this.outer, b.last().other ?? this.outer].filter(isOnward));
    const all = [...before, ...this.line, ...after].flatMap(b => b.ins.slice());
    if (this.isImpossible || exit === this.outer || all.length > LARGEST || after.some(b => before.includes(b))) return;
    const start = this.cur,
      enough = this.block();
    this.end(Op.Br, this.isLong(last), enough, entry, enough);
    const changing = inner.filter(ins => ins.dst !== null && ins.dst !== round && ins.dst !== rounds).map(ins => ins.dst!);
    let names = new Map<Var, Var>();
    let late = new Set<Var>();
    const unknown = new Set<Var>();
    for (let i = 0; i < ROWS; i++) {
      const row = new Row(new Map<Var, Var>(names)),
        waiting = new Set<Var>();
      this.rows.push(row);
      for (const v of late) unknown.add(v);
      this.anticipate(i === 0 ? [entry] : before, head, row.names, waiting, unknown, row.before);
      this.isImpossible ||=
        row.names.has(last) || inner.some(ins => operands(ins).some(v => unknown.has(v) && (v.defs > 1 || !changing.includes(v))));
      row.names.set(round, i === 0 ? this.another(round) : this.rows[0].names.get(round)!);
      row.names.set(rounds, this.rows[0].names.get(rounds)!);
      for (const v of changing) if (v.defs === 1 || unknown.has(v)) row.names.delete(v);
      for (const v of changing)
        if (!row.names.has(v) && (v.defs > 1 || after.some(b => b.ins.some(ins => operands(ins).includes(v)))))
          row.names.set(v, i === 0 && v.defs > 1 ? v : this.another(v));
      for (const v of late) if (unknown.delete(v)) waiting.add(v);
      for (const v of [...changing, round]) waiting.add(v);
      names = new Map<Var, Var>(row.names);
      this.anticipate(after, this.outer, names, waiting, unknown, row.after);
      waiting.delete(round);
      late = waiting;
    }
    const carried = [...new Set<Var>(all.filter(ins => (ins.dst?.defs ?? 0) > 1).map(ins => ins.dst!))].filter(v =>
      this.isLive(v, this.outer),
    );
    if (this.isImpossible || carried.some(v => unknown.has(v))) return;
    const tested = this.cur,
      ready = this.block(),
      upTo = this.line.indexOf(leaves) + 1,
      alone = this.rows.map(row => [new Row(new Map<Var, Var>(row.names)), new Row(new Map<Var, Var>(row.names))]);
    this.cur = ready;
    for (const row of this.rows) this.cur.ins.push(...row.before);
    for (const row of this.rows) for (const v of changing) if (row.names.has(v)) row.names.get(v)!.defs = 2;
    for (let i = 0; i < ROWS; i++) this.goRound([alone[i][0]], this.number(0), this.number(ROWS - i), false);
    const stop = this.goRound(this.rows, this.number(ROWS + 1), last, false);
    let end = stop;
    for (let i = 0; i < ROWS; i++) end = this.goRound([alone[i][1]], this.later(stop, 0 - i, rounds.type), last, true);
    this.move(names.get(round)!, end);
    for (const row of this.rows) this.cur.ins.push(...row.after);
    for (const v of carried) {
      this.cur.ins.push(this.made(Op.Mov, B.Add, v.type, names.get(v) ?? v, null, this.like));
      this.cur.last().dst = v;
    }
    this.end(Op.Jmp, null, this.outer, null, tested);
    if (this.line.slice(0, upTo).some(b => b.ins.some(isElement))) return;
    for (const row of this.rows) for (const ins of row.before.filter(isElement)) row.early.push(this.touch(ins, null));
    for (const row of this.rows) for (const ins of row.after.filter(isElement)) row.late.push(this.touch(ins, null));
    if (!this.isImpossible) this.keepOrder();
    this.end(Op.Jmp, null, ready, null, ready);
    if (this.isImpossible) return;
    this.fn.blocks[door[0]].last().to = start;
    this.fn.blocks.push(...this.blocks);
  }
}

export function jam(p: Program, tree: Tree, c: Counted): void {
  const { head, rounds } = c,
    blocks = tree.fn.blocks;
  const entry = blocks[tree.before[head.order].find(from => from < head.order)!];
  const leaves = blocks.slice(head.order, head.loopEnd).find(b => b.last().a?.def?.op === Op.Bin && b.last().a!.def!.a!.def?.a === rounds);
  const test = leaves?.last().a!.def ?? null;
  if (test !== null && tree.outer[head.order] >= 0) new Jam(p, tree, new Inner(entry, head, leaves!, rounds, test.a!, test.b!)).run();
}

/** The prover has not been able to show that the loop is always seen through. */
export function mayGetStuck(fn: Fn): boolean {
  return fn.blocks.some(b => b.ins.at(-1)?.op === Op.Trap && b.last().name === NEVER);
}

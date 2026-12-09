"use dough";
import { leastSum, mostSum } from "./exprs.ts";
import { copyOf, countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, Op, PK, Place, VK, Var } from "./ir.ts";
import { eachNext, layOut } from "./order.ts";
import { Program, laneOf } from "./program.ts";
import { eachOperand } from "./template.ts";
import { TK, Type, Types } from "./types.ts";

const LARGEST = 80;
const OF_INTEGERS = ["add", "sub", "mul", "", "", "", "and", "or", "xor", "shl", "shrSigned", "shr", "", "", "mul"], OF_FLOATS = ["add", "sub", "mul", "div"];

class TooHard extends Error {}

const enum Sort {
  /** In every round. */
  Same,
  /** One more in every round. */
  Counts,
  Lanes,
  /** What the rounds before have gathered, and that with this round. */
  Gathered,
  GatheredNow,
}

class Known {
  /** Some vectors, for neighbouring rounds. */
  lanes: Var[] = [];
  /** How it is gathered, and whether it has been cut to 32 bits since. */
  how = B.Add;
  isCut = false;
  constructor(
    readonly sort: Sort,
    /** The value in the first round, or the variable that gathers. */
    readonly v: Var,
    readonly lo: number,
    readonly hi: number,
  ) {}
}

class Part {
  isWritten = false;
  view: Var | null = null;
  constructor(
    readonly whole: Var,
    readonly owner: Var | null,
    readonly start: Var,
  ) {}
}

/** A loop that does the same to neighbouring elements of typed arrays does eight rounds or four at once, as long as it can. What is left is for the loop as it was. */
export class Vectors {
  private readonly ts: Types;
  private readonly forms = new Map<string, Ins>();
  private readonly known = new Map<Var, Known>();
  private readonly parts = new Map<string, Part>();
  private readonly gathered = new Map<Var, Known>();
  private first: Ins[] = [];
  private prepared: Ins[] = [];
  /** For the first two vectors, and for the others. */
  private round: Ins[][] = [];
  private last: Ins[] = [];
  private at: Var[] = [];
  private bits = 0;
  private leavesOne = false;
  private fn: Fn;
  private like: Ins;

  /** The instructions are copies of those in `forms`. */
  constructor(
    private readonly p: Program,
    forms: Fn,
  ) {
    this.ts = p.types;
    this.fn = forms;
    this.like = forms.blocks[0].last();
    const all = new Set<Fn>([forms]);
    for (const fn of all) {
      for (const ins of fn.blocks.flatMap(b => b.ins.slice())) {
        if (ins.op === Op.Call) all.add(ins.fn!);
        if (ins.op === Op.Prim) this.forms.set(ins.name + " " + this.ts.plain(ins.signature!.takes[0]).toString(), ins);
      }
    }
  }

  private perVector(): int {
    return 16 >> (31 - Math.clz32(this.bits >> 3));
  }

  private rounds(): int {
    return this.at.length * this.perVector();
  }

  private newVar(t: Type): Var {
    const v = new Var(this.fn.vars.length, VK.Temp, t);
    this.fn.vars.push(v);
    return v;
  }

  private add(to: Ins[], op: Op, sub: B, t: Type, a: Var | null, b: Var | null): Var {
    const ins = new Ins(op, this.like.pos);
    ins.module = this.like.module;
    ins.site = this.like.site;
    ins.sub = sub;
    ins.a = a;
    ins.b = b;
    to.push(ins);
    return (ins.dst = this.newVar(t));
  }

  private set(to: Ins[], v: Var, value: Var): void {
    this.add(to, Op.Mov, B.Add, v.type, value, null);
    to[to.length - 1].dst = v;
  }

  private number(n: number): Var {
    return this.p.constant(this.ts.range(n, n), n, "");
  }

  private sum(to: Ins[], a: Var, b: Var): Var {
    return this.add(to, Op.Bin, B.Add, this.ts.range(leastSum(a.type.lo, b.type.lo), mostSum(a.type.hi, b.type.hi)), a, b);
  }

  private fitted(to: Ins[], v: Var, t: Type): Var {
    const result = this.add(to, Op.Conv, B.Add, t, v, null);
    to[to.length - 1].checked = !this.ts.isSubtype(v.type, t);
    return result;
  }

  private formOf(name: string, first: Type): Ins {
    const form = this.forms.get(name + " " + this.ts.plain(first).toString());
    if (form === undefined) throw new TooHard();
    return form;
  }

  private primitive(to: Ins[], form: Ins, args: Own<Var[]>): Var {
    const ins = copyOf(form, v => v, b => b);
    ins.module = this.like.module;
    ins.args = args;
    ins.dst = form.dst === null ? null : this.newVar(form.dst.type);
    to.push(ins);
    return ins.dst ?? ins.args[0];
  }

  private instruction(to: Ins[], name: string, a: Var, b: Var): Var {
    return this.primitive(to, this.formOf("v_" + name, a.type), [a, b]);
  }

  private unsigned(to: Ins[], v: Var): Var {
    return this.add(to, Op.Bin, B.UShr, this.ts.u32, this.add(to, Op.Un, B.ToInt32, this.ts.i32, v, null), this.number(0));
  }

  private splat(v: Var, bits: int): Var {
    if (v.type.kind === TK.F64) return this.primitive(this.prepared, this.formOf("v_splatFloat", v.type), [v]);
    const form = [...this.forms.values()].find(f => f.name === "v_splat" + bits)!, to = this.prepared, cpu = this.add(to, Op.Zero, B.Add, form.args[0].type, null, null);
    if (v.type.kind !== TK.Int) throw new TooHard();
    if (bits === 64) return this.primitive(to, form, [cpu, this.add(to, Op.Conv, B.Add, this.ts.u64, v, null)]);
    const all = this.unsigned(to, v), most = 2 ** bits - 1;
    return this.primitive(to, form, [cpu, bits === 32 ? all : this.add(to, Op.Bin, B.And, this.ts.range(0, most), all, this.number(most))]);
  }

  private twoOf(value: Var): Var[] {
    const both = [this.newVar(value.type), this.newVar(value.type)];
    for (const v of both) this.set(this.prepared, v, value);
    return both;
  }

  private lanesOf(k: Known): Var[] {
    if (k.lanes.length > 0 && k.sort <= Sort.Lanes) return k.lanes.slice();
    if (k.sort > Sort.Counts || (k.v.type.kind === TK.F64) !== (this.bits === 64) || (k.sort === Sort.Counts && this.bits !== 32)) throw new TooHard();
    const all = this.splat(k.v, this.bits);
    k.lanes = this.at.map(() => all);
    if (k.sort === Sort.Same) return k.lanes.slice();
    const steps = this.primitive(this.prepared, this.formOf("v_u32x4", this.ts.u32), [0, 1, 2, 3].map(n => this.number(n))), eight = this.splat(this.number(8), 32);
    k.lanes = this.twoOf(this.instruction(this.prepared, "add", all, steps));
    this.set(this.prepared, k.lanes[1], this.instruction(this.prepared, "add", k.lanes[0], this.splat(this.number(4), 32)));
    for (const v of k.lanes) this.set(this.last, v, this.instruction(this.last, "add", v, eight));
    return k.lanes.slice();
  }

  private of(v: Var): Known {
    return this.known.get(v) ?? new Known(Sort.Same, v, v.type.lo, v.type.hi);
  }

  /** As in the first round. */
  private once(ins: Ins, sort: Sort): void {
    if (!this.ts.isCopy(ins.dst!.type) || ins.dst!.addressed) throw new TooHard();
    const copy = copyOf(ins, v => (v === ins.dst && ![ins.a, ins.b].includes(v) ? v : this.of(v).v), b => b);
    this.first.push(copy);
    this.known.set(ins.dst!, new Known(sort, (copy.dst = this.newVar(ins.dst!.type)), ins.dst!.type.lo, ins.dst!.type.hi));
  }

  private viewOf(t: Type): Type {
    return t.kind === TK.Array ? this.ts.elementsOf(t) : this.ts.borrowed(t);
  }

  private bitsOf(place: Place): int {
    return place.type === this.ts.f64 ? 64 : place.type.isWord64() ? 0 : laneOf(this.viewOf(place.projs[0].from));
  }

  private partAt(place: Place): Part {
    const index = this.of(place.projs[0].index!), base = this.of(place.base).v, from = place.projs[0].from, isOwn = !place.deref && from.kind !== TK.Slice;
    if (place.projs.length > 1 || index.sort !== Sort.Counts || this.bitsOf(place) !== this.bits || from.room > 0 || base.kind >= VK.Global || (place.deref && from.kind !== TK.Array)) throw new TooHard();
    const key = base.id + " " + index.v.id;
    if (this.parts.has(key)) return this.parts.get(key)!;
    const whole = from.kind === TK.Slice ? base : this.add(this.first, Op.Borrow, B.Add, this.viewOf(from), null, null);
    if (whole !== base) this.first[this.first.length - 1].place = new Place(base, place.deref, [], from);
    const part = new Part(whole, isOwn ? base : null, index.v);
    part.view = this.newVar(this.formOf("typedSub", whole.type).dst!.type);
    this.parts.set(key, part);
    return part;
  }

  private element(ins: Ins): void {
    const part = this.partAt(ins.place!), view = part.view!, count = this.number(this.perVector());
    if (ins.op === Op.Store) {
      part.isWritten = true;
      return this.lanesOf(this.of(ins.a!)).forEach((v, i) => void this.primitive(this.round[i >> 1], this.formOf("v_store", view.type), [view, this.at[i], count, v]));
    }
    const k = new Known(Sort.Lanes, ins.dst!, ins.dst!.type.lo, ins.dst!.type.hi);
    k.lanes = this.at.map((at, i) => this.primitive(this.round[i >> 1], this.formOf("v_load", view.type), [view, at, count]));
    this.known.set(ins.dst!, k);
  }

  private gather(ins: Ins, old: Known, more: Known): void {
    const isWide = old.v.type === this.ts.i64, now = new Known(Sort.GatheredNow, old.v, leastSum(old.lo, more.lo), mostSum(old.hi, more.hi));
    if (this.bits !== 32 || (this.gathered.get(old.v) ?? old) !== old || (old.sort === Sort.GatheredNow && old.how !== ins.sub) || ins.checked || !(ins.sub === B.Add || (ins.sub >= B.And && ins.sub <= B.Xor && !isWide))) throw new TooHard();
    if (isWide && (more.lo < 0 || more.hi > 0xffffffff || !ins.wraps)) throw new TooHard();
    now.how = ins.sub;
    now.isCut = isWide || ins.sub !== B.Add;
    now.lanes = old.sort === Sort.GatheredNow ? old.lanes.slice() : this.twoOf(this.splat(this.number(ins.sub === B.And ? -1 : 0), isWide ? 64 : 32));
    const none = this.splat(this.number(0), 32), to = this.round[0], wide = (name: string, v: Var): Var => this.primitive(to, this.formOf("v_as64", v.type), [this.instruction(to, name, v, none)]);
    this.lanesOf(more).forEach((v, i) => {
      const all = now.lanes[i], these = isWide ? this.instruction(to, "add", wide("zipLow", v), wide("zipHigh", v)) : v;
      this.set(to, all, this.instruction(to, OF_INTEGERS[ins.sub], all, these));
    });
    this.gathered.set(old.v, now);
    this.known.set(ins.dst!, now);
  }

  private binary(ins: Ins, a: Known, b: Known): void {
    if (a.sort === Sort.Same && b.sort === Sort.Same) return this.once(ins, Sort.Same);
    const isStep = (a.sort === Sort.Counts && b.sort === Sort.Same && ins.sub <= B.Sub) || (a.sort === Sort.Same && b.sort === Sort.Counts && ins.sub === B.Add);
    if (isStep && !ins.checked) return this.once(ins, Sort.Counts);
    if (a.sort === Sort.GatheredNow && a.isCut && ins.sub === B.UShr && ins.b!.kind === VK.Const && ins.b!.num === 0) return void this.known.set(ins.dst!, a);
    if (a.sort === Sort.Same && b.sort === Sort.Lanes && [B.Add, B.Mul, B.IMul, B.And, B.Or, B.Xor].includes(ins.sub)) return this.binary(ins, b, a);
    if (a.sort > Sort.Lanes && b.sort <= Sort.Lanes) return this.gather(ins, a, b);
    if (b.sort > Sort.Lanes && a.sort <= Sort.Lanes) return this.gather(ins, b, a);
    const t = ins.dst!.type, name = (this.bits === 64 ? OF_FLOATS : OF_INTEGERS).at(ins.sub) ?? "", isShift = ins.sub >= B.Shl && ins.sub <= B.UShr;
    if (name === "" || ins.checked || t.kind !== (this.bits === 64 ? TK.F64 : TK.Int) || t.isRaw || (this.bits < 32 && (isShift || name === "mul")) || (isShift && b.sort !== Sort.Same)) throw new TooHard();
    const k = ins.sub === B.Add && t.kind === TK.Int ? new Known(Sort.Lanes, ins.dst!, leastSum(a.lo, b.lo), mostSum(a.hi, b.hi)) : new Known(Sort.Lanes, ins.dst!, t.lo, t.hi);
    const by = isShift ? this.add(this.prepared, Op.Bin, B.And, this.ts.range(0, 31), b.v, this.number(31)) : null, others = by === null ? this.lanesOf(b) : this.at.map(() => by);
    k.lanes = this.lanesOf(a).map((v, i) => this.instruction(this.round[i >> 1], name, v, others[i]));
    this.known.set(ins.dst!, k);
  }

  /** Only the lowest bits of an integer are in a lane, and these stay. */
  private unary(ins: Ins, a: Known, isStep: boolean): void {
    const t = ins.dst!.type, cuts = ins.op === Op.Un || ins.wraps;
    if (a.sort === Sort.Same) return this.once(ins, Sort.Same);
    if (ins.op === Op.Un && ins.sub !== B.ToInt32) throw new TooHard();
    if (ins.op === Op.Conv && ins.a!.type.kind !== t.kind && !(t === this.ts.i64 && !cuts)) throw new TooHard();
    if (cuts && t.hi - t.lo + 1 < 2 ** this.bits) throw new TooHard();
    if (a.sort === Sort.Counts && !cuts && t.kind === TK.Int) {
      this.leavesOne ||= ins.checked && !isStep;
      return ins.op === Op.Mov ? void this.known.set(ins.dst!, a) : this.once(ins, Sort.Counts);
    }
    if (ins.checked && (a.lo < t.lo || a.hi > t.hi || (a.sort > Sort.Lanes && (a.isCut || a.how !== B.Add)))) throw new TooHard();
    if (a.sort === Sort.GatheredNow) a.isCut ||= cuts;
    if (a.sort > Sort.Lanes || (a.sort === Sort.Lanes && !cuts)) return void this.known.set(ins.dst!, a);
    const k = cuts ? new Known(Sort.Lanes, ins.dst!, t.lo, t.hi) : new Known(Sort.Lanes, ins.dst!, a.lo, a.hi);
    k.lanes = this.lanesOf(a);
    this.known.set(ins.dst!, k);
  }

  private follow(all: Ins[], step: Ins): void {
    const stores = all.some(ins => ins.op === Op.Store);
    for (const ins of all) {
      const place = ins.place, isElement = place?.projs.at(0)?.kind === PK.Index && this.of(place!.projs[0].index!).sort !== Sort.Same;
      if (ins.op === Op.Mov || ins.op === Op.Conv || ins.op === Op.Un) this.unary(ins, this.of(ins.a!), ins === step);
      else if (ins.op === Op.Bin) this.binary(ins, this.of(ins.a!), this.of(ins.b!));
      else if (isElement && (ins.op === Op.Load || ins.op === Op.Store)) this.element(ins);
      else if (ins.op !== Op.Load && ins.op !== Op.Len && ins.op !== Op.Borrow) throw new TooHard();
      else if (place!.isWeak() || place!.projs.some(s => s.kind !== PK.Field && (stores || s.index === null || this.of(s.index).sort !== Sort.Same))) throw new TooHard();
      else this.once(ins, Sort.Same);
    }
  }

  private fold(to: Ins[], k: Known): void {
    const ts = this.ts, v = k.v, all = this.instruction(to, OF_INTEGERS[k.how], k.lanes[0], k.lanes[1]);
    for (let i = 0; i < (v.type === ts.i64 ? 2 : 4); i++) {
      const lane = this.instruction(to, "lane", all, this.number(i));
      if (v.type === ts.i64) {
        const signed = this.add(to, Op.Conv, B.Add, ts.i64, lane, null);
        to[to.length - 1].wraps = true;
        this.add(to, Op.Bin, B.Add, ts.i64, v, signed);
        to[to.length - 1].wraps = true;
        to[to.length - 1].dst = v;
        continue;
      }
      const cut = (x: Var): Var => this.add(to, Op.Un, B.ToInt32, ts.i32, x, null), both = k.how === B.Add ? this.sum(to, v, lane) : this.add(to, Op.Bin, k.how, ts.i32, cut(v), cut(lane));
      this.set(to, v, v.type === ts.i32 ? cut(both) : this.unsigned(to, both));
    }
  }

  private block(ins: Own<Ins[]>, test: Var | null, to: Block | null, other: Block | null): Block {
    const b = new Block(this.p.nextVar++), end = new Ins(test === null ? Op.Jmp : Op.Br, this.like.pos);
    end.a = test;
    end.to = to;
    end.other = other;
    b.ins = ins;
    b.ins.push(end);
    this.fn.blocks.push(b);
    return b;
  }

  /** `tests` end with what has to hold for the next. */
  private build(before: Block, head: Block, i: Var, tests: Ins[][], count: Var): void {
    const ts = this.ts, rounds = this.rounds(), done = this.at[0], join = this.block([], null, head, null), ahead: Ins[] = [], after: Ins[] = [], step: Ins[] = [];
    const next = this.sum(ahead, done, this.number(rounds)), goesOn = this.add(ahead, Op.Bin, this.leavesOne ? B.Lt : B.Le, ts.bool, next, count);
    for (const [n, at] of this.at.entries()) if (n > 0) this.set(step, at, this.fitted(step, this.sum(step, done, this.number(n * this.perVector())), ts.len));
    this.set(this.last, done, this.fitted(this.last, next, ts.len));
    this.set(after, i, this.fitted(after, this.sum(after, i, done), i.type));
    for (const k of this.gathered.values()) this.fold(after, k);
    const loop = this.block(ahead.slice(), goesOn, null, this.block(after.slice(), null, join, null));
    loop.isLoop = true;
    loop.last().to = this.block([...step, ...this.round[0], ...this.round[1], ...this.last], null, loop, null);
    this.set(this.prepared, done, this.number(0));
    let entry = this.block(this.prepared.slice(), null, loop, null);
    for (let n = tests.length - 1; n >= 0; n--) entry = this.block(tests[n].slice(), tests[n][tests[n].length - 1].dst, entry, join);
    before.last().to = entry;
  }

  private widen(before: Block, head: Block, all: Ins[], later: Set<Var>): void {
    const ts = this.ts, test = head.last().a!.def!, seen = new Set<Var>(), carried = new Set<Var>(), set = new Set<Var>();
    for (const ins of all) if (ins.dst !== null) set.add(ins.dst);
    for (const ins of all) {
      eachOperand(ins, v => void (set.has(v) && !seen.has(v) && carried.add(v)));
      if (ins.dst !== null) seen.add(ins.dst);
    }
    const i = test.a!.defs === 1 && test.a!.def?.op === Op.Mov ? test.a!.def!.a! : test.a!, back = all.find(ins => ins.dst === i), step = back?.a?.def, sum = step?.a?.def;
    if (!carried.has(i) || i.addressed || back?.op !== Op.Mov || step?.op !== Op.Conv || sum?.op !== Op.Bin || sum!.sub !== B.Add || sum!.b!.kind !== VK.Const || sum!.b!.num !== 1) throw new TooHard();
    if ([...carried].some(v => v.addressed || all.filter(ins => ins.dst === v).length !== 1 || (v !== i && v.type !== ts.i32 && v.type !== ts.u32 && v.type !== ts.i64))) throw new TooHard();
    const some = all.find(ins => (ins.op === Op.Load || ins.op === Op.Store) && ins.place!.projs.at(0)?.kind === PK.Index)?.place;
    this.bits = some === undefined || some === null ? 32 : this.bitsOf(some);
    if (this.bits === 0) throw new TooHard();
    this.leavesOne = [...set].some(v => later.has(v) && !carried.has(v));
    this.at = (this.bits === 64 && all.length < LARGEST / 2 ? [0, 1, 2, 3] : [0, 1]).map(() => this.newVar(ts.len));
    for (const v of carried) this.known.set(v, new Known(Sort.Gathered, v, v.type.lo, v.type.hi));
    const start = before.ins.findLast(ins => ins.dst === i)?.a;
    this.known.set(i, new Known(Sort.Counts, i, start?.kind === VK.Const ? start!.num : i.type.lo, Math.min(i.type.hi, test.b!.type.hi)));
    const inHead = all.indexOf(test);
    this.follow(all.slice(0, inHead), step!);
    const limit = this.of(test.b!), begin = this.first.splice(0);
    if (limit.sort !== Sort.Same || this.of(test.a!).v !== i) throw new TooHard();
    const left = this.add(begin, Op.Bin, B.Sub, ts.range(leastSum(limit.v.type.lo, -i.type.hi), mostSum(limit.v.type.hi, -i.type.lo)), limit.v, i);
    this.add(begin, Op.Bin, B.Gt, ts.bool, left, this.number(this.rounds()));
    const beforeStep = all.slice(inHead + 1, all.indexOf(sum!));
    this.follow(beforeStep, step!);
    if (this.of(sum!.a!).v !== i) throw new TooHard();
    this.follow(all.slice(all.indexOf(sum!)), step!);
    for (const v of carried) if (v !== i && (this.of(v) !== this.gathered.get(v) || !this.of(v).isCut)) throw new TooHard();
    if (this.round[0].length === 0) throw new TooHard();
    const tests: Ins[][] = [begin.slice(), this.first.slice()], parts = [...this.parts.values()];
    this.add(tests[1], Op.Bin, B.Le, ts.bool, left, this.number(2 ** 40));
    const views: Ins[] = [], count = this.fitted(views, left, ts.range(0, 2 ** 40));
    for (const part of parts) {
      const starts: Ins[] = [], ends: Ins[] = [], form = this.formOf("typedSub", part.whole.type), length = this.add(ends, Op.Len, B.Add, ts.len, null, null);
      ends[0].place = new Place(part.whole, false, [], part.whole.type);
      this.add(starts, Op.Bin, B.Ge, ts.bool, part.start, this.number(0));
      this.add(ends, Op.Bin, B.Le, ts.bool, this.sum(ends, part.start, left), length);
      tests.push(starts.slice(), ends.slice());
      this.primitive(views, form, [part.whole, this.fitted(views, part.start, form.signature!.takes[1]), count]);
      views[views.length - 1].dst = part.view;
    }
    for (const [at, a] of parts.entries()) {
      for (const b of parts.slice(at + 1).filter(other => (a.isWritten || other.isWritten) && (a.owner === null || other.owner === null || a.owner === other.owner || this.p.sharesBuffers || this.p.guest?.sharesBuffers === true))) {
        if (a.view!.type !== b.view!.type) throw new TooHard();
        this.primitive(views, this.formOf("typedApart", a.view!.type), [a.view!, b.view!]);
        tests.push(views.splice(0));
      }
    }
    this.prepared = [...views, ...this.prepared];
    this.build(before, head, i, tests, count);
  }

  private tryLoop(head: Block): boolean {
    const fn = this.fn, body = fn.blocks.slice(head.order, head.loopEnd), test = head.last().op === Op.Br ? head.last().a!.def : null, way = [head], ways: Block[] = [];
    if (test?.op !== Op.Bin || test!.sub !== B.Lt || test!.a!.type.kind !== TK.Int || head.ins.at(-2) !== test) return false;
    for (let b = head.last().to!; b !== head; b = b.last().to!) {
      if (b.last().op !== Op.Jmp || !body.includes(b) || way.includes(b)) return false;
      way.push(b);
    }
    const all = way.flatMap(b => b.ins.slice(0, -1).filter(ins => ins.op !== Op.Nop));
    if (all.length > LARGEST || all.some(ins => ins.op > Op.Un || ins.dst?.type.open != null || ins.place?.type.open != null)) return false;
    const later = new Set<Var>();
    for (const b of fn.blocks.filter(each => !way.includes(each))) {
      eachNext(b, to => void (way.includes(to) && ways.push(b)));
      for (const ins of b.ins) eachOperand(ins, v => void later.add(v));
    }
    if (ways.length !== 1 || ways[0].last().op !== Op.Jmp || ways[0].last().to !== head) return false;
    const vars = fn.vars.length;
    this.known.clear();
    this.parts.clear();
    this.gathered.clear();
    this.first = [];
    this.prepared = [];
    this.round = [[], []];
    this.last = [];
    this.like = test!;
    try {
      this.widen(ways[0], head, all, later);
      return true;
    } catch (e) {
      if (!(e instanceof TooHard)) throw e;
      fn.vars.length = vars;
      return false;
    }
  }

  run(fn: Fn): void {
    if (fn.cold || fn.isTable || fn.resumable || fn.cpu !== 0 || this.p.isPolicy(fn.module) || fn.directives.some(d => d === "use threaded" || d === "use open")) return;
    const heads = fn.blocks.filter(b => b.isLoop && !b.cold && b.loopEnd - b.order <= 8);
    if (heads.length === 0) return;
    this.fn = fn;
    countDefinitions(fn);
    if (heads.filter(head => this.tryLoop(head)).length === 0) return;
    layOut(fn);
    for (const b of fn.blocks) b.after = b.isLoop ? (fn.blocks.at(b.loopEnd) ?? null) : null;
  }
}

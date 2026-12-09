"use dough";
import { getenv } from "dough";
import { copyOf, countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, Op, Signature, VK, Var } from "./ir.ts";
import { eachNext, layOut } from "./order.ts";
import { Program } from "./program.ts";
import { mayBeMinusZero } from "./sums.ts";
import { eachOperand } from "./template.ts";
import { TK, Type } from "./types.ts";

const SAFE = 2 ** 53 - 1;
const LARGEST = 220;
const BOUNDS = [2 ** 51, 2 ** 46, 2 ** 31 - 1, 2 ** 26 - 1];
/** Of a test and a conversion that look at the word itself. See `Mostly`. */
export const AS_WORD = "as a word";
const CURVES = "sqrt cbrt hypot exp log log2 log10 sin cos tan asin acos atan atan2 random".split(" ");
const ROUNDING = ["floor", "ceil", "trunc", "round"];

/** What a variable holds at some point: a whole number in that range, never -0. `twin`: the integer that has it. Null: only the double has. */
class Held {
  constructor(
    readonly twin: Var | null,
    readonly lo: number,
    readonly hi: number,
    readonly isNotZero: boolean = false,
    readonly divisor: number = 1,
  ) {}

  hasZero(): boolean {
    return this.lo <= 0 && this.hi >= 0 && !this.isNotZero;
  }

  size(): number {
    return Math.max(-this.lo, this.hi);
  }
}

class Quotient {
  constructor(
    readonly a: Var,
    readonly b: Var,
  ) {}
}

/** Before it is set */
export function isReadFrom(b: Block, v: Var, seen: Set<Block>): boolean {
  if (seen.has(b)) return false;
  seen.add(b);
  let isRead = false;
  for (const ins of b.ins) {
    eachOperand(ins, it => void (isRead ||= it === v));
    if (ins.throws && ins.handler !== null) isRead ||= isReadFrom(ins.handler, v, seen);
    if (isRead || ins.dst === v) return isRead;
  }
  eachNext(b, next => void (isRead ||= isReadFrom(next, v, seen)));
  return isRead;
}

/** Doubles that begin with infinity, or have a fraction for all that can be seen */
function hardlyWhole(fn: Fn): Set<Var> {
  const all = new Set<Var>(), endless = new Set<Var>();
  const isBroken = (v: Var | null): boolean => v !== null && (v.kind === VK.Const ? v.type.kind === TK.F64 && Number.isFinite(v.num) && !Number.isInteger(v.num) : all.has(v));
  for (let size = -1; size < all.size; ) {
    size = all.size;
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        if (ins.dst === null || !ins.dst.type.has(TK.F64)) continue;
        const name = ins.op === Op.Prim ? ins.name : ins.op === Op.Call && ins.fn!.module.isLib ? ins.fn!.name : "";
        if (ins.op === Op.Mov && ins.a!.kind === VK.Const && Math.abs(ins.a!.num) === Infinity) endless.add(ins.dst);
        const isMade = CURVES.some(each => name === each || name === "Math.static " + each) || (ins.op === Op.Bin && ins.sub === B.Div && ins.a!.kind === VK.Const && ins.a!.num === 1);
        if (isMade || (name === "" && ins.op !== Op.Load && (isBroken(ins.a) || isBroken(ins.b)))) all.add(ins.dst);
      }
    }
  }
  return new Set<Var>([...all, ...endless]);
}

class Loop {
  readonly set = new Set<Var>();
  readonly outside = new Set<Var>();
  readonly uses = new Map<Var, int>();
  /** Something is done with it that can tell -0 from 0. */
  readonly signed = new Set<Var>();
  /** Doubles that it goes on with, and those that it only reads */
  readonly carried: Var[] = [];
  readonly fixed: Var[] = [];
  /** By the heads of the loops inside: what they set */
  readonly inner = new Map<Block, Gc<Set<Var>>>();
  /** What has to remain a double */
  readonly doubles: Var[] = [];
  private readonly divisors = new Set<Var>();
  /** Integers that begin with zero or more and only go up, though their types do not say so */
  readonly counters = new Set<Var>();

  constructor(
    readonly fn: Fn,
    readonly body: Gc<Block[]>,
  ) {
    const setOutside = new Set<Var>(fn.params);
    for (const b of fn.blocks) {
      const isInside = body.includes(b);
      for (const ins of b.ins) {
        if (ins.dst !== null) (isInside ? this.set : setOutside).add(ins.dst!);
        const isBlind = ins.op === Op.Conv ? ins.dst!.type.kind === TK.Int : ins.op === Op.Un ? ins.sub === B.ToInt32 : false;
        if (!isBlind) eachOperand(ins, v => void this.signed.add(v));
        eachOperand(ins, v => void (isInside ? this.uses.set(v, (this.uses.get(v) ?? 0) + 1) : this.outside.add(v)));
      }
    }
    const endless = hardlyWhole(fn);
    const isFit = (v: Var): boolean => v.type.kind === TK.F64 && !endless.has(v) && !v.type.isRaw && v.type.open === null && v.kind <= VK.Param && !v.addressed && setOutside.has(v);
    for (const head of body.slice(1).filter(b => b.isLoop)) {
      const all: Gc<Set<Var>> = new Set<Var>(), part = body.slice(head.order - body[0].order, head.loopEnd - body[0].order);
      for (const b of part) for (const ins of b.ins) if (ins.dst !== null) all.add(ins.dst!);
      for (const b of body) if (!part.includes(b)) for (const ins of b.ins) if (ins.dst !== null && all.has(ins.dst!)) this.doubles.push(ins.dst!);
      this.inner.set(head, all);
    }
    for (const v of this.set) if (isFit(v)) (this.inner.size === 0 && isReadFrom(body[0], v, new Set<Block>()) ? this.carried : this.doubles).push(v);
    const mayLack = (v: Var): boolean => v.type.members.length === 2 && v.type.has(TK.Undef) && v.type.has(TK.F64) && !endless.has(v) && v.type.open === null && v.kind <= VK.Param && !v.addressed && setOutside.has(v);
    for (const v of this.uses.keys()) if ((isFit(v) || mayLack(v)) && !this.set.has(v)) this.fixed.push(v);
    for (const v of setOutside) this.outside.add(v);
    const all = body.flatMap(b => b.ins.slice()), everything = !all.some(ins => (ins.op === Op.Bin ? ins.sub === B.Div : ins.fn?.name === "$modulo")) ? [] : fn.blocks.flatMap(b => b.ins.slice());
    for (const ins of everything) if (ins.dst?.type.kind === TK.Int && ins.dst!.type.lo < 0 && ins.dst!.kind <= VK.Local && !ins.dst!.addressed) this.counters.add(ins.dst!);
    const isUp = (v: Var | null): boolean => v !== null && v.type.kind === TK.Int && (v.kind === VK.Const ? v.num >= 0 : v.type.lo >= 0 || this.counters.has(v));
    for (let size = -1; size !== this.counters.size; ) {
      size = this.counters.size;
      for (const ins of everything) if (ins.dst !== null && (ins.wraps || !isUp(ins.a) || (ins.op === Op.Bin ? ins.sub !== B.Add || !isUp(ins.b) : ins.op !== Op.Mov && ins.op !== Op.Conv))) this.counters.delete(ins.dst);
    }
    for (const ins of all) if (ins.op === Op.Bin ? ins.sub === B.Div : ins.fn?.name === "$modulo") this.divisors.add(ins.b ?? ins.args[1]);
    for (const v of this.divisors) for (const ins of all) if (ins.dst === v && (ins.op === Op.Mov || ins.op === Op.Conv || ins.name === "orNaN")) this.divisors.add(ins.a ?? ins.args[0]);
  }

  /** `lo`: the least of what is not divided by */
  leastOf(v: Var, lo: number): number {
    return lo === 0 && this.divisors.has(v) && !this.set.has(v) ? 1 : lo;
  }
}

/** A copy of a loop for where some of its doubles are whole numbers from `lo` to `hi` when a round begins. */
class Copy {
  readonly blocks = new Map<Block, Block>();
  readonly more: Block[] = [];
  readonly twins = new Map<Var, Var>();
  /** Those of the doubles from outside of which the integer has been of use */
  readonly used = new Set<Var>();
  readonly tested = new Set<Var>();
  /** It cannot have a twin. */
  failed: Var | null = null;
  gain = 0;
  private weight = 1;
  private readonly names = new Map<Var, Var>();
  private readonly answers = new Map<Var, boolean>();
  /** By copies of what does not change: that */
  private readonly steady = new Map<Var, Var>();
  private readonly starts = new Map<Block, Gc<Map<Var, Held>>>();
  private readonly quotients = new Map<Var, Quotient>();
  /** In the block at hand: what a variable is a copy of, or a remainder of */
  private sources = new Map<Var, Var>();
  private now = new Map<Var, Held>();
  private cur: Block;
  private like: Ins;

  constructor(
    private readonly p: Program,
    private readonly loop: Loop,
    private readonly stay: Gc<Set<Var>>,
    readonly lo: number,
    readonly hi: number,
    readonly made: Var[],
  ) {
    this.cur = loop.body[0];
    this.like = this.cur.last();
  }

  block(): Block {
    this.more.push(new Block(this.p.nextVar++));
    return this.more[this.more.length - 1];
  }

  private variable(type: Type): Var {
    this.made.push(new Var(-1, VK.Temp, type));
    return this.made[this.made.length - 1];
  }

  add(to: Block, op: Op, type: Type | null, a: Var | null): Ins {
    const ins = new Ins(op, this.like.pos);
    if (type !== null) ins.dst = this.variable(type);
    ins.a = a;
    ins.origin = this.like.origin;
    to.ins.push(ins);
    return ins;
  }

  bin(to: Block, op: B, a: Var, b: Var, type: Type): Ins {
    const ins = this.add(to, Op.Bin, type, a);
    ins.sub = op;
    ins.b = b;
    return ins;
  }

  number(n: number): Var {
    return this.p.constant(this.p.types.range(n, n), n, "");
  }

  private named(v: Var): Var {
    if (!this.loop.set.has(v) || this.loop.outside.has(v) || v.addressed) return v;
    let name = this.names.get(v);
    if (name === undefined) {
      this.names.set(v, (name = this.variable(v.type)));
      name.zeroed = v.zeroed;
    }
    return name;
  }

  private held(v: Var): Held | null {
    if (v.kind === VK.Const) return v.type.isNumber() && Number.isSafeInteger(v.num) && !Object.is(v.num, -0) ? new Held(this.number(v.num), v.num, v.num) : null;
    const known = this.now.get(v);
    if (known !== undefined || v.type.kind !== TK.Int || v.type.open !== null || v.addressed || v.kind > VK.Param) return known ?? null;
    return v.type.isSingleton() ? new Held(this.number(v.type.lo), v.type.lo, v.type.lo) : new Held(this.named(v), this.loop.counters.has(v) ? 0 : v.type.lo, v.type.hi);
  }

  private exact(v: Var): Held | null {
    const h = this.held(v);
    return h !== null && h.twin !== null && h.size() <= SAFE ? h : null;
  }

  /** As an integer of which the type says what is known */
  private read(v: Var): Var {
    const h = this.held(v)!, twin = h.twin!;
    this.used.add(this.steady.get(v) ?? v);
    if (twin.kind === VK.Const || (twin.type.lo >= h.lo && twin.type.hi <= h.hi) || h.lo >= h.hi) return twin;
    const narrow = this.add(this.cur, Op.Conv, this.p.types.range(h.lo, h.hi), twin);
    narrow.checked = true;
    return narrow.dst!;
  }

  private asItWas(v: Var): Var {
    const twin = v.type.kind === TK.F64 && v.kind !== VK.Const && this.loop.set.has(v) ? (this.now.get(v)?.twin ?? null) : null;
    if (twin === null) return this.named(v);
    if (!this.steady.has(v)) this.gain -= this.weight;
    return twin.kind === VK.Const ? this.p.constant(v.type, twin.num, "") : this.add(this.cur, Op.Conv, v.type, twin).dst!;
  }

  private forget(v: Var): void {
    this.now.delete(v);
    for (const [copy, source] of [...this.sources]) if (source === v || copy === v) this.sources.delete(copy);
  }

  /** The double `v` now has the value of the integer `value`. */
  private give(v: Var, value: Var, h: Held): void {
    this.forget(v);
    if (this.stay.has(v) || (this.loop.outside.has(v) && !this.twins.has(v))) {
      const back = this.add(this.cur, value.kind === VK.Const ? Op.Mov : Op.Conv, null, value.kind === VK.Const ? this.p.constant(v.type, value.num, "") : value);
      back.dst = this.named(v);
      this.gain -= this.weight;
      return;
    }
    let twin = value;
    if (v.defs > 1) {
      if (!this.twins.has(v)) this.twins.set(v, this.variable(this.p.types.int));
      twin = this.twins.get(v)!;
      this.add(this.cur, value.kind === VK.Const || value.type === twin.type ? Op.Mov : Op.Conv, null, value.kind === VK.Const ? this.p.constant(twin.type, value.num, "") : value).dst = twin;
    } else if (value.kind !== VK.Const && !(value.id === -1 && ![...this.twins.values()].includes(value) && ![...this.names.values()].includes(value))) {
      twin = this.add(this.cur, Op.Mov, value.type, value).dst!;
    }
    this.now.set(v, new Held(twin, h.lo, h.hi, h.isNotZero, h.divisor));
  }

  private keep(ins: Ins): void {
    const dst = ins.dst, given = new Map<Var, Var>();
    eachOperand(ins, v => void given.set(v, given.get(v) ?? this.asItWas(v)));
    const copy = copyOf(ins, v => given.get(v) ?? v, t => t);
    if (dst !== null) {
      copy.dst = this.named(dst);
      this.forget(dst);
      if (dst.type.kind === TK.F64 && dst.defs > 1 && !this.stay.has(dst) && (this.twins.has(dst) || !this.loop.outside.has(dst))) this.failed ??= dst;
    }
    this.cur.ins.push(copy);
  }

  private compute(ins: Ins, op: B, x: Var, y: Var, lo: number, hi: number, gain: int): boolean {
    const a = this.read(x), b = this.read(y), isSure = lo === hi, made = isSure ? null : this.bin(this.cur, op, a, b, this.p.types.range(lo, hi));
    if (made !== null && op === B.Mod) made.name = "sign";
    if (made !== null) made.checked = (op === B.Mod || op === B.IDiv || op === B.FloorDiv) && b.type.lo <= 0 && b.type.hi >= -1;
    this.give(ins.dst!, made?.dst ?? this.number(lo), new Held(null, lo, hi));
    this.gain += this.weight * gain;
    return true;
  }

  /** It is computed with doubles, and whole all the same. */
  private beyond(ins: Ins, lo: number, hi: number): boolean {
    if (ins.dst!.defs > 1 || lo < 0) return false;
    eachOperand(ins, v => void (this.steady.has(v) && this.used.add(this.steady.get(v)!)));
    this.keep(ins);
    this.now.set(ins.dst!, new Held(null, 0, hi * (1 + 2 ** -50)));
    return true;
  }

  private remainder(ins: Ins, x: Var, y: Var): boolean {
    const a = this.held(x), b = this.exact(y), ts = this.p.types;
    if (a === null || b === null || (a.lo < 0 && this.loop.signed.has(ins.dst!)) || b.hasZero() || b.lo < 0 || a.hi >= 2 ** 63) return false;
    const most = Math.max(Math.min(a.size(), b.hi - 1), 1);
    if (this.exact(x) !== null) {
      this.compute(ins, B.Mod, x, y, a.lo < 0 ? 0 - most : 0, most, b.lo < b.hi && a.size() < 2 ** 32 && b.hi < 2 ** 32 ? 12 : 10);
      if (b.lo === b.hi) this.quotients.set(ins.dst!, new Quotient(x, y));
      return true;
    }
    const cut = this.add(this.cur, Op.Prim, ts.i64, null);
    cut.args.push(this.named(x));
    cut.name = "truncated";
    cut.signature = new Signature(cut, [ts.raw64], ts.i64);
    const word = this.add(this.cur, Op.Conv, ts.u64, cut.dst), by = this.read(y);
    word.wraps = true;
    const divisor = by.kind === VK.Const ? null : this.add(this.cur, Op.Conv, ts.u64, by);
    if (divisor !== null) divisor.checked = by.type.lo < 0;
    const rest = this.bin(this.cur, B.Mod, word.dst!, divisor?.dst ?? this.p.constant(ts.u64, 0, String(by.num)), ts.u64), small = this.add(this.cur, Op.Conv, ts.range(0, most), rest.dst);
    rest.checked = small.checked = true;
    this.give(ins.dst!, small.dst!, new Held(null, 0, most));
    this.gain += this.weight * 6;
    return true;
  }

  private arithmetic(ins: Ins, op: B, x: Var, y: Var): boolean {
    if (op === B.Mod) return this.remainder(ins, x, y);
    const a = this.held(x), b = this.held(y);
    if (a === null || b === null) return false;
    const isExact = this.exact(x) !== null && this.exact(y) !== null;
    if (op <= B.Mul) {
      if (op === B.Mul && ((a.hasZero() && b.lo < 0) || (b.hasZero() && a.lo < 0))) return false;
      const ends = op === B.Add ? [a.lo + b.lo, a.hi + b.hi] : op === B.Sub ? [a.lo - b.hi, a.hi - b.lo] : [a.lo * b.lo, a.lo * b.hi, a.hi * b.lo, a.hi * b.hi];
      const lo = Math.min(...ends) + 0, hi = Math.max(...ends) + 0;
      return isExact && lo >= -SAFE && hi <= SAFE ? this.compute(ins, op, x, y, lo, hi, 1) : this.beyond(ins, lo, hi);
    }
    if (!isExact) return false;
    if (op === B.Min || op === B.Max) return this.compute(ins, op, x, y, op === B.Min ? Math.min(a.lo, b.lo) : Math.max(a.lo, b.lo), op === B.Min ? Math.min(a.hi, b.hi) : Math.max(a.hi, b.hi), 4);
    if (op === B.Div && b.lo === b.hi && b.lo > 0 && a.divisor % b.lo === 0) return this.compute(ins, B.IDiv, x, y, Math.trunc(a.lo / b.lo) + 0, Math.trunc(a.hi / b.lo) + 0, 3);
    if (op !== B.Div || a.lo < 0 || b.lo < 0 || b.hasZero() || ins.dst!.defs > 1 || this.loop.uses.get(ins.dst!) !== 1) return false;
    const next = this.rest[0];
    if (next.op !== Op.Prim || next.args[0] !== ins.dst || (next.name !== "floor" && next.name !== "trunc")) return false;
    this.rest.shift();
    return this.compute(next, B.IDiv, x, y, 0, Math.max(Math.floor(a.hi / Math.max(b.lo, 1)), 1), 8);
  }

  private rest: Ins[] = [];

  private conversion(ins: Ins): boolean {
    const a = ins.a!, dst = ins.dst!, h = this.exact(a);
    if (ins.wraps || h === null || !dst.type.isNumber() || dst.type.kind === TK.F32 || dst.type.open !== null) return false;
    if (dst.type.kind === TK.F64) {
      const from = this.loop.fixed.includes(a) ? a : this.steady.get(a), isIdle = from !== undefined && dst.defs === 1 && !this.used.has(from);
      this.give(dst, this.read(a), h);
      if (from !== undefined && dst.defs === 1) this.steady.set(dst, from);
      if (isIdle) this.used.delete(from!);
      if (a.kind !== VK.Const && dst.defs === 1) this.sources.set(dst, a);
      this.gain += this.weight * (a.type.kind === TK.Int ? 1 : 0);
      return true;
    }
    if (a.type.kind === TK.Int) {
      this.keep(ins);
      if (dst.defs === 1) this.now.set(dst, new Held(this.named(dst), Math.max(h.lo, dst.type.lo), Math.min(h.hi, dst.type.hi)));
      if (dst.defs === 1 && a.kind !== VK.Const) this.sources.set(dst, a);
      return true;
    }
    const value = this.read(a), made = this.add(this.cur, value.type === dst.type ? Op.Mov : Op.Conv, null, value);
    made.dst = this.named(dst);
    made.checked = !this.p.types.isSubtype(value.type, dst.type);
    this.forget(dst);
    this.gain += this.weight * 4;
    return true;
  }

  private onIntegers(ins: Ins, x: Var, y: Var | null, gain: int): boolean {
    if (x.type.kind !== TK.F64 || this.exact(x) === null || (y !== null && this.exact(y) === null)) return false;
    const a = this.read(x), b = y === null ? null : this.read(y), copy = copyOf(ins, v => v, t => t);
    copy.a = a;
    copy.b = b;
    copy.dst = this.named(ins.dst!);
    this.cur.ins.push(copy);
    this.gain += this.weight * gain;
    return true;
  }

  private change(ins: Ins): boolean {
    const name = ins.op === Op.Prim ? ins.name : ins.op === Op.Call && ins.fn!.module.isLib ? ins.fn!.name : "", first = ins.a ?? ins.args.at(0) ?? null;
    if (ins.op === Op.Mov || ins.op === Op.Conv) return this.conversion(ins);
    if (ins.op === Op.Bin && first!.type.kind === TK.F64) return ins.sub >= B.Lt ? this.onIntegers(ins, first!, ins.b, this.cur.isLoop ? 4 : 1) : this.arithmetic(ins, ins.sub, first!, ins.b!);
    if (ins.op === Op.Is && first!.type.kind === TK.Union && this.exact(first!) !== null && ins.dst!.defs === 1 && ins.ty!.kind !== TK.Int) this.answers.set(ins.dst!, ins.ty!.has(TK.F64));
    if (ins.op === Op.Is) return ins.ty!.kind === TK.Int && this.onIntegers(ins, first!, null, 1);
    if (ins.op === Op.Un && ins.sub === B.ToInt32) return this.onIntegers(ins, first!, null, 2);
    if (name === "$modulo" || name === "$min" || name === "$max") return this.arithmetic(ins, name === "$modulo" ? B.Mod : name === "$min" ? B.Min : B.Max, first!, ins.args[1]);
    const h = first === null || (first.type.kind !== TK.F64 && name !== "orNaN") ? null : this.exact(first);
    if (h === null) return false;
    if (name === "$truthy") {
      this.bin(this.cur, B.Ne, this.read(first!), this.number(0), this.p.types.bool).dst = this.named(ins.dst!);
    } else if (name === "$wordOf" && h.lo >= 0) {
      const word = this.add(this.cur, Op.Conv, null, this.read(first!));
      word.dst = this.named(ins.dst!);
      word.checked = word.a!.type.lo < 0;
    } else if (ROUNDING.includes(name) || name === "orNaN") {
      this.give(ins.dst!, this.read(first!), h);
    } else {
      return false;
    }
    this.gain += this.weight * 2;
    return true;
  }

  /** `v` and what it is a copy of */
  private narrow(state: Map<Var, Held>, v: Var, how: B, other: Held): void {
    for (let each: Var | undefined = v; each !== undefined && each.kind !== VK.Const; each = this.sources.get(each)) {
      const h = state.get(each) ?? this.held(each);
      if (h === null || h.twin === null) continue;
      const isOne = how === B.Ne && other.lo === other.hi;
      const lo = how === B.Gt ? other.lo + 1 : how === B.Ge || how === B.Eq ? other.lo : isOne && h.lo === other.lo ? h.lo + 1 : h.lo;
      const hi = how === B.Lt ? other.hi - 1 : how === B.Le || how === B.Eq ? other.hi : isOne && h.hi === other.hi ? h.hi - 1 : h.hi;
      state.set(each, new Held(h.twin, Math.max(h.lo, lo), Math.min(h.hi, hi), h.isNotZero || (isOne && other.lo === 0), h.divisor));
    }
    const of = how === B.Eq && other.lo === 0 && other.hi === 0 ? this.quotients.get(v) : undefined;
    for (let each = of?.a; each !== undefined; each = this.sources.get(each)) {
      const h = state.get(each);
      if (h !== undefined) state.set(each, new Held(h.twin, h.lo, h.hi, h.isNotZero, this.held(of!.b)!.lo));
    }
  }

  private after(b: Block, c: Var, holds: boolean): Map<Var, Held> {
    const state = new Map<Var, Held>(this.now), test = b.ins.findLast(ins => ins.dst === c);
    if (test === undefined || c.defs !== 1 || b.ins.some((ins, i) => i > b.ins.indexOf(test) && ins.dst !== null && (ins.dst === test.a || ins.dst === test.b))) return state;
    if (test.op === Op.Un && test.sub === B.Not) return this.after(b, test.a!, !holds);
    const opposite = [B.Ge, B.Gt, B.Le, B.Lt, B.Ne, B.Eq], mirrored = [B.Gt, B.Ge, B.Lt, B.Le, B.Eq, B.Ne];
    if (test.op === Op.Bin && test.sub >= B.Lt && test.sub <= B.Ne && test.a!.type.isNumber()) {
      const how = holds ? test.sub : opposite[test.sub - B.Lt], x = this.exact(test.a!), y = this.exact(test.b!);
      if (x === null || y === null) return state;
      this.narrow(state, test.a!, how, y);
      this.narrow(state, test.b!, mirrored[how - B.Lt], x);
    } else if (test.op === Op.Is && test.ty!.kind === TK.Int && test.ty!.isSingleton()) {
      this.narrow(state, test.a!, holds ? B.Eq : B.Ne, new Held(null, test.ty!.lo, test.ty!.lo));
    } else if (test.op === Op.Call && test.fn!.name === "$truthy" && test.fn!.module.isLib) {
      this.narrow(state, test.args[0], holds ? B.Ne : B.Eq, new Held(null, 0, 0));
    }
    return state;
  }

  /** Gives the doubles their values, and goes on to `to`. */
  leave(to: Block): Block {
    const b = this.block();
    for (const v of this.loop.carried) if (this.twins.has(v)) this.add(b, Op.Conv, null, this.twins.get(v)!).dst = v;
    this.add(b, Op.Jmp, null, null).to = to;
    b.cold = to.cold;
    return b;
  }

  private way(to: Block, state: Map<Var, Held>, again: Block): Block {
    const copy = this.blocks.get(to);
    if (copy === undefined) return to.ins[0].op === Op.Trap ? to : this.leave(to);
    if (to === this.loop.body[0]) {
      for (const v of this.loop.carried) if (this.twins.has(v) && (state.get(v)!.lo < this.lo || state.get(v)!.hi > this.hi)) this.tested.add(v);
      return again;
    }
    if (copy.ins.length > 0) return copy;
    for (const v of [...state.keys()]) if (this.loop.inner.get(to)?.has(v) === true) state.delete(v);
    const before = this.starts.get(to), both = new Map<Var, Held>();
    for (const [v, h] of state) {
      const o = before?.get(v) ?? (before === undefined ? h : null);
      if (o !== null && o.twin === h.twin) both.set(v, new Held(h.twin, Math.min(h.lo, o.lo), Math.max(h.hi, o.hi), !h.hasZero() && !o.hasZero(), h.divisor === o.divisor ? h.divisor : 1));
    }
    this.starts.set(to, both);
    return copy;
  }

  /** `again`: where a round ends. */
  run(again: Block): void {
    const first = new Map<Var, Held>(), body = this.loop.body;
    for (const v of [...this.loop.carried, ...this.loop.fixed]) {
      if (this.stay.has(v)) continue;
      this.twins.set(v, this.variable(this.loop.set.has(v) ? this.p.types.int : this.p.types.range(this.loop.leastOf(v, this.lo), this.hi)));
      first.set(v, new Held(this.twins.get(v)!, this.loop.leastOf(v, this.lo), this.hi));
    }
    for (const b of body) this.blocks.set(b, new Block(this.p.nextVar++));
    this.starts.set(body[0], first);
    for (const b of body) {
      const start = this.starts.get(b);
      if (start === undefined) continue;
      this.cur = this.blocks.get(b)!;
      this.weight = b.cold ? 0 : 1 + 3 * [...this.loop.inner.keys()].filter(head => head.order <= b.order && b.order < head.loopEnd).length;
      this.cur.cold = b.cold;
      this.cur.isLoop = b.isLoop;
      this.now = new Map<Var, Held>(start);
      this.sources = new Map<Var, Var>();
      this.quotients.clear();
      this.rest = b.ins.slice();
      for (let ins = this.rest.shift(); ins !== undefined && this.failed === null; ins = this.rest.shift()) {
        this.like = ins;
        if (!this.change(ins)) this.keep(ins);
      }
      if (this.failed !== null) return;
      const end = this.cur.last(), answer = end.op === Op.Br ? this.answers.get(b.last().a!) : undefined;
      if (answer !== undefined) [end.op, end.a, end.to, end.other] = [Op.Jmp, null, answer ? end.to : end.other, null];
      const isTest = end.op === Op.Br && end.to !== end.other;
      if (end.to !== null) end.to = this.way(end.to!, isTest ? this.after(b, b.last().a!, true) : new Map<Var, Held>(this.now), again);
      if (end.other !== null) end.other = this.way(end.other!, isTest ? this.after(b, b.last().a!, false) : new Map<Var, Held>(this.now), again);
      end.targets = end.targets.map(to => this.way(to, new Map<Var, Held>(this.now), again));
    }
    this.gain -= this.tested.size;
  }
}

/** What the block that leads into a loop computes is whole if that is which it begins with. */
class Ahead {
  readonly roots = new Set<Var>();
  readonly steps = new Set<Ins>();
  private readonly twins = new Map<Var, Held>();

  constructor(
    private readonly p: Program,
    private readonly c: Copy,
    private readonly way: Block,
  ) {}

  private operandsOf(ins: Ins): Var[] {
    if (ins.dst!.type.kind !== TK.F64 || ins.wraps || ins.checked || this.way.ins.filter(each => each.dst === ins.dst).length > 1) return [];
    if (ins.op === Op.Mov || (ins.op === Op.Conv && ins.a!.type.kind === TK.Int)) return [ins.a!];
    if (ins.op === Op.Bin && ins.sub <= B.Mul) return [ins.a!, ins.b!];
    return ins.op === Op.Call && ins.fn!.module.isLib && ins.fn!.name === "$modulo" ? ins.args.slice() : [];
  }

  /** `to`: where it is written. Null: it is only tried. */
  follow(v: Var, before: int, to: Block | null): Held | null {
    if (v.kind === VK.Const) return Number.isSafeInteger(v.num) && !Object.is(v.num, -0) ? new Held(this.c.number(v.num), v.num, v.num) : null;
    if (to !== null && this.twins.has(v)) return this.twins.get(v)!;
    const at = this.way.ins.findLastIndex((ins, i) => i < before && ins.dst === v), isSetLater = this.way.ins.some((ins, i) => i >= before && ins.dst === v);
    if (v.addressed || v.kind > VK.Param || v.type.open !== null || isSetLater || v.type.isRaw) return null;
    if (v.type.kind === TK.Int) return v.type.isSingleton() ? new Held(this.c.number(v.type.lo), v.type.lo, v.type.lo) : new Held(v, v.type.lo, v.type.hi);
    const ins = at < 0 ? null : this.way.ins[at], given = ins === null ? [] : this.operandsOf(ins);
    if (given.length === 0) return this.roots.add(v), new Held(null, 0, this.c.hi);
    const a = this.follow(given[0], at, to), b = given.length > 1 ? this.follow(given[1], at, to) : a, op = ins!.op === Op.Call ? B.Mod : ins!.sub;
    if (a === null || b === null || (given.length > 1 && op !== B.Add && op !== B.Sub && (a.lo < 0 || b.lo < (op === B.Mod ? 1 : 0)))) return null;
    const lo = op === B.Mod ? 0 : op === B.Mul ? a.lo * b.lo : op === B.Add ? a.lo + b.lo : a.lo - b.hi, hi = op === B.Mod ? Math.min(a.hi, b.hi - 1) : op === B.Mul ? a.hi * b.hi : op === B.Add ? a.hi + b.hi : a.hi - b.lo;
    if (given.length > 1 && (lo < -SAFE || hi > SAFE)) return null;
    this.steps.add(ins!);
    if (given.length === 1 || to === null) return given.length === 1 ? a : new Held(null, lo, hi);
    const made = lo === hi ? null : this.c.bin(to, op, a.twin!, b.twin!, this.p.types.range(lo, hi));
    if (made !== null && op === B.Mod) made.name = "sign";
    return this.twins.set(v, new Held(made?.dst ?? this.c.number(lo), lo, hi)).get(v)!;
  }

  know(root: Var, twin: Var): void {
    this.twins.set(root, new Held(twin, 0, this.c.hi));
  }

  /** Takes out of the block what nothing else in it needs. */
  takeOut(): Ins[] {
    const needed = new Set<Var>(), moved: Ins[] = [];
    for (const ins of this.way.ins.toReversed()) {
      if (this.steps.has(ins) && !needed.has(ins.dst!)) moved.unshift(ins);
      else eachOperand(ins, v => void needed.add(v));
    }
    this.way.ins = this.way.ins.filter(ins => !moved.includes(ins));
    return moved;
  }
}

/** Where `number`s cannot be known to be integers, and are likely to be, a loop is written twice. */
export class Twins {
  /** The loops for what is not whole */
  private readonly left = new Set<Block>();

  constructor(private readonly p: Program) {}

  private attempt(loop: Loop, lo: number, hi: number, again: Block): Copy {
    const stay: Gc<Set<Var>> = new Set<Var>(loop.doubles);
    for (;;) {
      const copy = new Copy(this.p, loop, stay, lo, hi, []);
      copy.run(again);
      const idle = copy.failed === null ? loop.fixed.filter(v => !stay.has(v) && !copy.used.has(v)) : [copy.failed!];
      if (idle.length === 0) return copy;
      for (const v of idle) stay.add(v);
    }
  }

  private ask(c: Copy, b: Block, test: Var, yes: Block, no: Block): void {
    const end = c.add(b, Op.Br, null, test);
    end.to = yes;
    end.other = no;
  }

  private enter(c: Copy, loop: Loop, way: Block, from: Block, fast: Block, otherwise: Block): void {
    const ts = this.p.types, ahead = new Ahead(this.p, c, way), slow = c.block(), wanted = [...loop.carried, ...loop.fixed].filter(v => c.twins.has(v));
    const follows = (v: Var): boolean => {
      const trial = new Ahead(this.p, c, way), h = trial.follow(v, way.ins.length, null);
      return h !== null && h.lo >= loop.leastOf(v, c.lo) && h.hi <= c.hi && [...trial.steps].some(ins => ins.op === Op.Call);
    };
    const derived = wanted.filter(follows);
    for (const v of derived) ahead.follow(v, way.ins.length, null);
    let at = from;
    for (const v of new Set<Var>([...ahead.roots, ...wanted.filter(each => !derived.includes(each))])) {
      const range = ts.range(loop.leastOf(v, ahead.roots.has(v) ? 0 : c.lo), c.hi), twin = c.twins.get(v) ?? null;
      if (v.type === ts.mostly) {
        const isSmall = c.add(at, Op.Is, ts.bool, v), small = c.block(), first = c.hi > ts.i32.hi ? range : ts.i32;
        isSmall.ty = first;
        this.ask(c, at, isSmall.dst!, small, slow);
        const cut = c.add(small, Op.Conv, first, v);
        isSmall.name = cut.name = AS_WORD;
        at = small;
        let value = cut.dst!;
        if (!ts.isSubtype(first, range)) {
          const isWithin = c.add(small, Op.Is, ts.bool, value);
          isWithin.ty = range;
          this.ask(c, small, isWithin.dst!, (at = c.block()), slow);
          const narrow = c.add(at, Op.Conv, range, value);
          narrow.checked = true;
          value = narrow.dst!;
        }
        if (twin !== null) c.add(at, twin.type === value.type ? Op.Mov : Op.Conv, null, value).dst = twin;
        if (ahead.roots.has(v)) ahead.know(v, value);
        continue;
      }
      let x = v;
      if (v.type.kind === TK.Union) {
        const isThere = c.add(at, Op.Is, ts.bool, v), there = c.block(), found = c.add(there, Op.Conv, ts.f64, v);
        isThere.ty = ts.f64;
        found.checked = true;
        this.ask(c, at, isThere.dst!, there, slow);
        [at, x] = [there, found.dst!];
      }
      const is = c.add(at, Op.Is, ts.bool, x), fits = c.block();
      is.ty = range;
      this.ask(c, at, is.dst!, fits, slow);
      const whole = c.add(fits, Op.Conv, range, x);
      whole.checked = true;
      whole.name = "sign";
      if (twin !== null) c.add(fits, twin.type === range ? Op.Mov : Op.Conv, null, whole.dst).dst = twin;
      if (ahead.roots.has(v)) ahead.know(v, whole.dst!);
      at = fits;
      if (range.lo > 0 || (x === v && !mayBeMinusZero(loop.fn, v, new Set<Var>()))) continue;
      const zero = c.block(), next = c.block(), inverse = c.bin(zero, B.Div, this.p.constant(ts.f64, 1, ""), x, ts.f64);
      inverse.name = "sign";
      this.ask(c, fits, c.bin(fits, B.Ne, whole.dst!, c.number(0), ts.bool).dst!, next, zero);
      this.ask(c, zero, c.bin(zero, B.Gt, inverse.dst!, this.p.constant(ts.f64, 0, ""), ts.bool).dst!, next, slow);
      at = next;
    }
    for (const v of derived) c.add(at, Op.Conv, null, ahead.follow(v, way.ins.length, at)!.twin).dst = c.twins.get(v)!;
    const values = new Map<Ins, Var>([...ahead.steps].map(ins => [ins, ahead.follow(ins.dst!, way.ins.indexOf(ins) + 1, at)!.twin!]));
    for (const ins of ahead.takeOut()) {
      const value = values.get(ins)!, isKnown = value.kind === VK.Const;
      slow.ins.push(ins);
      c.add(at, isKnown ? Op.Mov : Op.Conv, null, isKnown ? this.p.constant(ts.f64, value.num, "") : value).dst = ins.dst;
    }
    c.add(slow, Op.Jmp, null, null).to = otherwise;
    c.add(at, Op.Jmp, null, null).to = fast;
  }

  private loop(fn: Fn, body: Gc<Block[]>, isOnce: boolean = false): boolean {
    const ways: Block[] = [];
    if (body.reduce<int>((n, b) => n + b.ins.length, 0) > (this.hasLoops(fn, body[0]) ? 3 * LARGEST : LARGEST) || body.some(b => b.ins.some(ins => (ins.throws && ins.handler !== null) || ins.op === Op.Suspend || ins.isInHole))) return false;
    for (const b of fn.blocks) if (!body.includes(b)) eachNext(b, to => void (body.includes(to) && ways.push(b)));
    if (ways.length !== 1 || ways[0].last().op !== Op.Jmp || ways[0].last().to !== body[0]) return false;
    const loop = new Loop(fn, body), again = new Block(this.p.nextVar++);
    if (isOnce) loop.doubles.push(...[...loop.carried, ...loop.fixed].filter(v => v.type !== this.p.types.mostly));
    if (loop.carried.length + loop.fixed.length === 0) return false;
    let best: Copy | null = null;
    const hasWords = [...loop.carried, ...loop.fixed].some(v => v.type === this.p.types.mostly);
    for (const hi of hasWords ? BOUNDS.slice(1) : BOUNDS.slice()) {
      for (const lo of [hasWords && hi < 2 ** 31 ? -1 - hi : 0 - hi, 0]) {
        const c = this.attempt(loop, lo, hi, again);
        if (getenv("DOUGH_TWINS") === "tell") console.error(fn.name + " B" + body[0].id + " " + lo + ".." + hi + " gains " + c.gain + " by " + [...c.twins.keys()].map(v => v.name).join());
        if (c.gain >= 4 && c.gain > (best?.gain ?? 0) && [...loop.carried, ...loop.fixed].some(v => c.twins.has(v))) best = c;
      }
    }
    if (best === null) return false;
    const c: Copy = best, slow = c.block(), start = c.block(), head = c.blocks.get(body[0])!, out = c.leave(slow);
    c.add(slow, Op.Jmp, null, null).to = body[0];
    this.enter(c, loop, ways[0], start, head, slow);
    ways[0].last().to = start;
    let at = again;
    for (const v of c.tested) {
      const second = c.block(), next = c.block();
      this.ask(c, at, c.bin(at, B.Le, c.twins.get(v)!, c.number(c.hi), this.p.types.bool).dst!, second, out);
      this.ask(c, second, c.bin(second, B.Ge, c.twins.get(v)!, c.number(c.lo), this.p.types.bool).dst!, next, out);
      at = next;
    }
    c.add(at, Op.Jmp, null, null).to = head;
    out.cold = true;
    for (const b of body) this.left.add(b), (b.cold ||= c.lo < 0 && [...loop.carried, ...loop.fixed].every(v => !c.twins.has(v) || v.type === this.p.types.mostly));
    for (const v of c.made) {
      v.id = fn.vars.length;
      fn.vars.push(v);
    }
    fn.blocks.push(...(isOnce ? [] : [again]), ...c.more, ...[...c.blocks.values()].filter(b => b.ins.length > 0));
    return true;
  }

  /** So is a function that is given what is likely to be whole. */
  private whole(fn: Fn): void {
    if (!fn.params.some(v => v.type === this.p.types.mostly) || fn.blocks[0].isLoop) return;
    const body = fn.blocks.slice(), way = new Block(this.p.nextVar++), jump = new Ins(Op.Jmp, fn.pos);
    jump.to = body[0];
    jump.origin = body[0].last().origin;
    way.ins.push(jump);
    fn.blocks.unshift(way);
    countDefinitions(fn);
    if (!this.loop(fn, body.slice(), true)) return void fn.blocks.shift();
    for (const b of body) b.cold = true;
    layOut(fn);
    for (const b of fn.blocks) b.after = b.isLoop ? (fn.blocks.at(b.loopEnd) ?? null) : null;
  }

  run(fn: Fn): void {
    if (fn.resumable || fn.cold || fn.isTable) return;
    this.whole(fn);
    this.those(fn, b => this.hasLoops(fn, b) && !fn.blocks.some(o => o.isLoop && o.order < b.order && b.order < o.loopEnd));
    this.those(fn, b => !this.hasLoops(fn, b));
  }

  private hasLoops(fn: Fn, head: Block): boolean {
    return fn.blocks.slice(head.order + 1, head.loopEnd).some(b => b.isLoop);
  }

  /** None of them is inside another. */
  private those(fn: Fn, isWanted: (head: Block) => boolean): void {
    const heads = fn.blocks.filter(b => b.isLoop && !b.cold && !this.left.has(b) && this.p.isPlain(fn.module.isUsual ? fn.module : (b.last().module ?? fn.module)) && isWanted(b));
    if (heads.length === 0) return;
    const bodies = heads.map(head => fn.blocks.slice(head.order, head.loopEnd));
    countDefinitions(fn);
    let isChanged = false;
    for (const body of bodies) isChanged = this.loop(fn, body.slice()) || isChanged;
    if (!isChanged) return;
    layOut(fn);
    for (const b of fn.blocks) b.after = b.isLoop ? (fn.blocks.at(b.loopEnd) ?? null) : null;
  }
}

"use dough";
import { leastProduct, leastSum, mostProduct, mostSum } from "./exprs.ts";
import { B, Block, Fn, Ins, Op, VK, Var } from "./ir.ts";
import { Paths, Step, VALUE } from "./paths.ts";
import { Program } from "./program.ts";
import { Role, Subject, Thing } from "./template.ts";
import { MARKED } from "./stages.ts";
import { ClassInfo, Field, Rep, TK, Type, Types } from "./types.ts";

const SAFE = 9007199254740991;

/** What a boolean says. */
class Question {
  /** Whether `tested` is a `type`. */
  tested: Abs | null = null;
  type: Type | null = null;
  /** The type that was asked for, of which `type` is all that is expected. */
  wider: Type | null = null;
  /** Whether this is from 0 to `high`, among other things. */
  within: Abs | null = null;
  /** Whether this is less than `limit`. */
  bounded: Abs | null = null;
  limit: number = 0;
  /** That these bits are clear. */
  clears: int = 0;
  /** Whether the mark of `marked` is in this range. */
  marked: Abs | null = null;
  low: number = 0;
  high: number = 0;
  /** What `marked` is known to be then. */
  becomes: Type | null = null;
  /** Whether the first is the second, of which more is known. */
  vague: Abs | null = null;
  known: Abs | null = null;
  /** The other way is right whatever the answer is. */
  isTrial = false;
}

/** What is known of a value under all its names. */
class Lore {
  /** The function of the program that it is a closure of, or the code of. */
  callee: Subject | null = null;
  code: Subject | null = null;
  /** The function of the interpreter's own that it runs. */
  native: ClassInfo | null = null;
  serial: int = 0;
  number: int = 0;
  thing: Thing | null = null;
  /** The length of its tail, or of the tail that it is. */
  size: Abs | null = null;
  /** It is the tail of what this stands for. */
  tailOf: Var | null = null;
  /** For a string of one narrow unit: that. */
  unit: Var | null = null;
  /** What a profile of `seenBy` says of the instruction that computed it. */
  kinds: int = 0;
  seenBy: Subject | null = null;
  /** What a typed array has in `whole`. */
  block: Abs | null = null;

  copy(): Lore {
    const l = new Lore();
    l.callee = this.callee;
    l.code = this.code;
    l.native = this.native;
    l.serial = this.serial;
    l.number = this.number;
    l.thing = this.thing;
    l.size = this.size;
    l.tailOf = this.tailOf;
    l.unit = this.unit;
    l.kinds = this.kinds;
    l.seenBy = this.seenBy;
    l.block = this.block;
    return l;
  }
}

const NO_QUESTION = new Question();
const NO_LORE = new Lore();

const constants: Abs[] = [];

/** It is shared, and must stay as it is. */
export function itself(constant: Var): Abs {
  if (constant.seat >= 0) return constants[constant.seat];
  const made = new Abs(constant);
  made.isShared = true;
  constant.seat = constants.push(made) - 1;
  return made;
}

/** What a variable of the interpreter stands for in the copy. The type of `v` may say more than the type of the variable. */
export class Abs {
  role = Role.None;
  /** The register that has the same value. */
  register: i32 = -1;
  /** The variable for a register, if it has this value. */
  home: Var | null = null;
  boxed: Var | null = null;
  /** For a double: the integer that it was made from. */
  whole: Var | null = null;
  /** For a double: the integers that have been divided. */
  quotientOf: Gc<Var[]> | null = null;
  isHint = false;
  negated = false;
  /** It is the position of this register on the stack. */
  offset: int = -1;
  /** For a structure that has not been made yet. */
  parts: Gc<Map<Field, Abs>> | null = null;
  /** What it was loaded from, and the name of the field. */
  owner: Abs | null = null;
  field = "";
  /** The instruction that is being copied has made it. */
  isFresh = false;
  isStable = false;
  /** Computed from doubles. That it has been whole so far is not worth a test. */
  isInexact = false;
  /** It is an integer that has been seen to need more than 32 bits. */
  isLarge = false;
  staysPut = false;
  isProduct = false;
  /** A constant has been added to get it. */
  isStep = false;
  /** It is a view of the list in what this stands for. */
  listOf: Var | null = null;
  /** A list that has not been made yet. */
  isEmptyList = false;
  /** The first variable that had the value. */
  origin: Var;
  /** For an integer: what it is the same as, unless that is below zero. */
  position: Var | null = null;
  /** For a cache: which. */
  index: int = -1;
  /** These are shared. They are changed by way of `ask` and `tell`. */
  asks: Question = NO_QUESTION;
  lore: Lore = NO_LORE;
  /** It says no more than what is left where ways meet. */
  isBare = false;
  isShared = false;
  private hasOwnLore = false;
  constructor(readonly v: Var) {
    this.origin = v;
  }

  ask(): Question {
    if (this.isConst()) return new Question();
    if (this.asks === NO_QUESTION) this.asks = new Question();
    return this.asks;
  }

  tell(): Lore {
    if (this.isShared) throw new Error("This is not true of the constant everywhere");
    if (!this.hasOwnLore) this.lore = this.lore.copy();
    this.hasOwnLore = true;
    return this.lore;
  }

  /** `other` is the same value. The home of a register has other values later, so nothing else goes by its name. */
  knowsAs(other: Abs): Abs {
    this.origin = other.origin.isSetAgain ? this.v : other.origin;
    this.lore = other.lore;
    this.hasOwnLore = other.hasOwnLore = false;
    return this;
  }

  isConst(): boolean {
    return this.v.kind === VK.Const;
  }

  /** With what may have been found out on one way only. */
  spelled(): string {
    const l = this.lore;
    if (l.callee === null && l.code === null && l.native === null && l.serial === 0 && l.number === 0) return this.v.spelled();
    return this.v.spelled() + [l.callee?.field("id"), l.code?.field("id"), l.native?.id, l.serial, l.number].join(":") + " ";
  }

  /** Without that */
  untold(): Abs {
    const a = this.inRegister(-1), l = a.tell();
    l.callee = l.code = l.native = l.thing = null;
    l.serial = l.number = 0;
    return a;
  }

  renamed(names: Map<Var, Abs>): Abs {
    const other = names.get(this.v);
    if (other === undefined || other.lore.tailOf !== null) return other ?? this;
    const a = new Abs(other.v).knowsAs(this);
    a.origin = other.v;
    a.register = this.register;
    return a;
  }

  at(offset: int): Abs {
    this.offset = offset;
    return this;
  }

  inRegister(r: i32): Abs {
    const a = new Abs(this.v).knowsAs(this);
    a.boxed = this.boxed;
    a.whole = this.whole;
    a.quotientOf = this.quotientOf;
    a.isInexact = this.isInexact;
    a.isLarge = this.isLarge;
    a.home = r === this.register ? this.home : null;
    a.register = r;
    return a;
  }
}

/** There is room for a few sums before it gets inexact. */
export const LONG = 2 ** 52;

const marked = new Map<int, Type>();
const marks = new Paths();

/** A class, and what `isMarked` says of the object. No variable has such a type. */
export function withMark(t: Type, low: number, high: number): Type {
  const key = marks.after(marks.after(marks.after(VALUE, Step.Type, t.id), Step.Number, low), Step.Number, high);
  let made = marked.get(key);
  if (made === undefined) {
    made = new Type(t.kind, -1 - marked.size);
    made.cls = t.cls;
    made.elem = t.kind === TK.Class ? null : t;
    made.rep = t.rep;
    for (const m of t.members) made.members.push(m);
    made.lo = low;
    made.hi = high;
    marked.set(key, made);
  }
  return made;
}

export const enum Answer {
  No,
  Yes,
  Maybe,
}

/** Writes the instructions that are left to run. */
export class Residual {
  readonly ts: Types;
  fn: Fn;
  cur: Block;
  /** The instruction that is being copied. */
  origin: Ins;

  constructor(
    readonly p: Program,
    readonly like: Fn,
    readonly name: string,
  ) {
    this.ts = p.types;
    this.fn = like;
    this.cur = like.blocks[0];
    this.origin = this.cur.last();
  }

  isUnsettled(): boolean {
    return false;
  }

  /** What is being written is for a way that the profile does not know. */
  isAstray = false;

  /** How many functions run in place around the one that is being written. A new block has that in `slot`. */
  level(): i32 {
    return 0;
  }

  block(cold: boolean): Block {
    const b = new Block(this.fn.blocks.length);
    b.cold = cold || this.isAstray;
    b.isUnsettled = this.isUnsettled();
    b.slot = this.level();
    this.fn.blocks.push(b);
    return b;
  }

  temp(type: Type): Var {
    const v = new Var(this.fn.vars.length, VK.Temp, type);
    this.fn.vars.push(v);
    return v;
  }

  /** The variable to use for `v`. */
  real(v: Var): Var {
    return v;
  }

  emit(op: Op, type: Type | null, x: Var | null, y: Var | null): Ins {
    const a = x === null ? null : this.real(x);
    const b = y === null ? null : this.real(y);
    const ins = new Ins(op, this.origin.pos);
    ins.module = this.origin.module ?? this.like.module;
    ins.dst = type === null ? null : this.temp(type);
    ins.a = a;
    ins.b = b;
    this.cur.ins.push(ins);
    return ins;
  }

  mov(dst: Var, src: Var): void {
    this.emit(Op.Mov, null, src, null).dst = dst;
  }

  jump(to: Block): void {
    this.emit(Op.Jmp, null, null, null).to = to;
  }

  branch(c: Var, yes: Block, no: Block): void {
    const ins = this.emit(Op.Br, null, c, null);
    ins.to = yes;
    ins.other = no;
  }

  trap(why: string): void {
    this.emit(Op.Trap, null, null, null).name = why;
  }

  /** Constants that are equal and have come about in other ways. */
  tellsApart = false;

  number(n: number): Abs {
    const t = this.p.numberType(n);
    return t.kind === TK.Int ? this.only(t) : new Abs(this.p.constant(t, n, ""));
  }

  only(t: Type): Abs {
    return this.tellsApart ? new Abs(this.p.constant(t, t.lo, t.str)) : itself((t.value ??= this.p.constant(t, t.lo, t.str)));
  }

  boolean(b: boolean): Abs {
    return this.only(b ? this.ts.yes : this.ts.no);
  }

  fitsI32(t: Type): boolean {
    return t.kind === TK.Int && t.lo >= -2147483648 && t.hi <= 2147483647;
  }

  isSafe(t: Type): boolean {
    return t.kind === TK.Int && t.lo >= -SAFE && t.hi <= SAFE;
  }

  /** It is worth knowing of a boxed value that it is one of these. */
  isPlain(t: Type): boolean {
    return t.kind <= TK.F64 || t.kind === TK.Str || t.kind === TK.Class;
  }

  isNullable(t: Type): boolean {
    return t.kind === TK.Union && t.rep === Rep.Ptr && t.members.every(m => this.isPlain(m)) && t.members.filter(m => !m.isNullish()).length === 1;
  }

  /** `a` as a variable that can stand where a `t` is expected. */
  as(a: Abs, t: Type): Var {
    const from = a.v.type;
    if (from === t || (from.kind === t.kind && this.isPlain(t))) return this.real(a.v);
    if (t.isBoxed() && a.boxed !== null && a.boxed.type === t) return this.real(a.boxed);
    if (from.kind === TK.Str && from.lit && t.kind === TK.Union && t.member(TK.Str) === this.ts.atom) {
      return this.emit(Op.Conv, t, this.emit(Op.Conv, this.ts.atom, a.v, null).dst, null).dst!;
    }
    if (a.isConst() && from.kind === TK.Int && t.kind === TK.F64) return this.p.constant(t, a.v.num, "");
    return this.emit(Op.Conv, t, a.v, null).dst!;
  }

  private meets(a: Type, m: Type): Answer {
    if (m.kind === TK.Any) return a.kind === TK.Empty ? Answer.No : Answer.Yes;
    if (a.kind === TK.Int && m.kind === TK.Int) return a.lo >= m.lo && a.hi <= m.hi ? Answer.Yes : a.hi < m.lo || a.lo > m.hi ? Answer.No : Answer.Maybe;
    if (a.isNumber()) return m.kind === TK.F64 ? Answer.Yes : m.kind === TK.Int ? Answer.Maybe : Answer.No;
    if (a.kind === TK.Class && m.kind === TK.Class) {
      if (m.lo > 0 && a.cls!.extendsClass(m.cls!)) return a.lo >= m.lo && a.hi <= m.hi && (this.canDoubt(m.lo, m.hi) || !this.canDoubt(a.lo, a.hi)) ? Answer.Yes : Answer.Maybe;
      return a.cls!.extendsClass(m.cls!) ? Answer.Yes : m.cls!.extendsClass(a.cls!) ? Answer.Maybe : Answer.No;
    }
    if (a.kind === TK.Str && m.kind === TK.Class && m.cls!.extendsClass(a.cls!)) return Answer.Maybe;
    if (a.kind === TK.Class && m.kind === TK.Str && a.cls!.extendsClass(m.cls!)) return m === this.ts.str ? Answer.Yes : Answer.Maybe;
    if (a.kind !== m.kind) return Answer.No;
    if (a === m || (a.lit && !m.lit) || m === this.ts.str) return Answer.Yes;
    return a.lit && m.lit ? Answer.No : Answer.Maybe;
  }

  /** Whether a value of type `a` is a `t`. */
  decide(a: Type, t: Type): Answer {
    if (this.isNullable(a)) {
      const all = a.members.map(m => this.decide(m, t));
      return all.every(x => x === all[0]) ? all[0] : Answer.Maybe;
    }
    if (a.kind === TK.Any && t.kind === TK.Empty) return Answer.No;
    if (!this.isPlain(a)) return this.ts.isSubtype(a, t) ? Answer.Yes : Answer.Maybe;
    if (t.kind !== TK.Union) return this.meets(a, t);
    let best = Answer.No;
    for (const m of t.members) {
      const answer = this.meets(a, m);
      if (answer === Answer.Yes) return answer;
      if (answer === Answer.Maybe) best = answer;
    }
    return best;
  }

  /** `a` is known to be a `t`. */
  narrowed(a: Abs, t: Type): Abs {
    if (t.isSingleton()) return this.turnsOut(a, this.only(t));
    const boxed = this.boxedOf(a);
    const n = new Abs(this.emit(Op.Conv, t, a.v, null).dst!).knowsAs(a);
    n.boxed = boxed;
    n.isLarge = a.isLarge;
    return n;
  }

  turnsOut(a: Abs, same: Abs): Abs {
    return same;
  }

  /** A variable that keeps the value which `v` has now. */
  steady(v: Var): Var {
    return v.isSetAgain ? this.emit(Op.Mov, v.type, v, null).dst! : v;
  }

  boxedOf(a: Abs): Var | null {
    return a.v.type.isBoxed() ? this.steady(a.v) : a.boxed;
  }

  double(a: Abs): Abs {
    const d = new Abs(this.as(a, this.ts.f64));
    if (this.isSafe(a.v.type)) d.whole = this.steady(a.v);
    return d;
  }

  private fold(op: B, x: number, y: number): number {
    switch (op) {
      case B.Add:
        return x + y;
      case B.Sub:
        return x - y;
      case B.Mul:
        return x * y + 0;
      case B.Mod:
        return (x % y) + 0;
      case B.And:
        return x & y;
      case B.Or:
        return x | y;
      case B.Xor:
        return x ^ y;
      case B.Shl:
        return x << y;
      case B.Shr:
        return x >> y;
      case B.UShr:
        return x >>> y;
      case B.Min:
        return Math.min(x, y);
      case B.Max:
        return Math.max(x, y);
      default:
        return NaN;
    }
  }

  private compared(op: B, x: Type, y: Type): Answer {
    const below = x.hi < y.lo;
    const above = x.lo > y.hi;
    const same = x.lo === x.hi && y.lo === y.hi && x.lo === y.lo;
    if (op === B.Eq || op === B.Ne) return !same && !below && !above ? Answer.Maybe : same === (op === B.Eq) ? Answer.Yes : Answer.No;
    if (op === B.Lt) return below ? Answer.Yes : x.lo >= y.hi ? Answer.No : Answer.Maybe;
    if (op === B.Le) return x.hi <= y.lo ? Answer.Yes : above ? Answer.No : Answer.Maybe;
    if (op === B.Inside) return x.hi < 0 || x.lo >= y.hi ? Answer.No : below && x.lo >= 0 ? Answer.Yes : Answer.Maybe;
    if (op === B.Gt) return above ? Answer.Yes : x.hi <= y.lo ? Answer.No : Answer.Maybe;
    return x.lo >= y.hi ? Answer.Yes : below ? Answer.No : Answer.Maybe;
  }

  private rangeOf(op: B, x: Type, y: Type, otherwise: Type): Type {
    let lo = otherwise.lo;
    let hi = otherwise.hi;
    if (op === B.Add) {
      lo = leastSum(x.lo, y.lo);
      hi = mostSum(x.hi, y.hi);
    } else if (op === B.Sub) {
      lo = leastSum(x.lo, -y.hi);
      hi = mostSum(x.hi, -y.lo);
    } else if (op === B.Mul) {
      lo = leastProduct(x.lo, x.hi, y.lo, y.hi);
      hi = mostProduct(x.lo, x.hi, y.lo, y.hi);
    } else if (op === B.And && (x.lo >= 0 || y.lo >= 0)) {
      lo = 0;
      hi = Math.min(x.lo >= 0 ? x.hi : Infinity, y.lo >= 0 ? y.hi : Infinity);
    } else if ((op === B.Or || op === B.Xor) && x.lo >= 0 && y.lo >= 0) {
      lo = 0;
      hi = 2 ** (32 - Math.clz32(Math.max(x.hi, y.hi))) - 1;
    } else if (op >= B.Shl && op <= B.UShr && y.lo === y.hi && y.lo >= 0 && y.lo <= 31) {
      const by = op === B.Shl ? 2 ** y.lo : 2 ** -y.lo;
      const isPlain = op === B.UShr ? x.lo >= 0 && x.hi <= 4294967295 : this.fitsI32(x) && Math.max(-x.lo, x.hi) * by <= 2147483647;
      lo = isPlain ? Math.floor(x.lo * by) : lo;
      hi = isPlain ? Math.floor(x.hi * by) : op === B.UShr ? 4294967295 >>> y.lo : hi;
    } else if ((op === B.IDiv || op === B.FloorDiv) && x.lo < 0 && y.lo > 0) {
      const by = Math.max(-x.lo, x.hi) < 2 ** 49 ? y.lo : 1;
      lo = Math.floor(x.lo / by);
      hi = Math.ceil(Math.max(x.hi, 0) / by);
    } else if ((op === B.Mod || op === B.IDiv) && x.lo >= 0 && y.lo > 0) {
      lo = 0;
      hi = op === B.Mod ? Math.min(x.hi, y.hi - 1) : Math.floor(x.hi / y.lo);
    } else if (op === B.Min || op === B.Max) {
      lo = this.fold(op, x.lo, y.lo);
      hi = this.fold(op, x.hi, y.hi);
    }
    return this.ts.range(Math.max(lo, otherwise.lo) + 0, Math.min(hi, otherwise.hi) + 0);
  }

  integers(op: B, x: Var, y: Var, result: Type, checked: boolean): Abs {
    if (op >= B.Lt) {
      const answer = this.compared(op, x.type, y.type);
      if (answer !== Answer.Maybe) return this.boolean(answer === Answer.Yes);
    } else if (x.kind === VK.Const && y.kind === VK.Const) {
      const folded = this.fold(op, x.num, y.num);
      if (Number.isSafeInteger(folded)) return this.number(folded);
    } else if (y.kind === VK.Const && y.num === 0 && (op === B.Or || op === B.Xor || op === B.Shl || op === B.Shr) && this.fitsI32(x.type)) {
      return new Abs(x);
    }
    if (y.kind === VK.Const && y.num === 1 && (op === B.Mul || op === B.IDiv)) return new Abs(x);
    if (op === B.Min && x.type.hi <= y.type.lo) return new Abs(x);
    if (op === B.And && y.kind === VK.Const && (y.num & (y.num + 1)) === 0 && x.type.lo >= 0 && x.type.hi <= y.num) return new Abs(x);
    if ((op === B.Min || op === B.Max) && (x.type.hi <= y.type.lo || y.type.hi <= x.type.lo)) return new Abs((x.type.hi <= y.type.lo) === (op === B.Min) ? x : y);
    const ins = this.emit(Op.Bin, op >= B.Lt ? result : this.rangeOf(op, x.type, y.type, result), x, y);
    ins.sub = op;
    ins.checked = checked;
    const made = new Abs(ins.dst!);
    made.isStep = op <= B.Sub && y.kind === VK.Const;
    return made;
  }

  doubles(op: B, x: Abs, y: Abs, result: Type): Abs {
    const i = x.whole;
    const j = y.whole;
    if (i !== null && j !== null && op >= B.Lt) return this.integers(op, i, j, result, false);
    if (x.isConst() && y.isConst() && (op === B.Eq || op === B.Ne)) return this.boolean((x.v.num === y.v.num) === (op === B.Eq));
    if (i?.kind === VK.Const && j?.kind === VK.Const && op === B.Div && i!.num > 0 && j!.num > 0 && i!.num % j!.num === 0) return this.double(this.number(i!.num / j!.num));
    if (i !== null && j !== null && op <= B.Sub) {
      const wide = this.ts.range(-4 * SAFE, 4 * SAFE);
      if (this.isSafe(this.rangeOf(op, i.type, j.type, wide))) return this.double(this.integers(op, i, j, wide, false));
    }
    if (i !== null && j !== null && op === B.Mul && (i.type.lo > 0 || j.type.lo > 0 || (i.type.lo === 0 && j.type.lo === 0))) {
      const wide = this.ts.range(-4 * SAFE, 4 * SAFE);
      if (this.isSafe(this.rangeOf(op, i.type, j.type, wide))) return this.double(this.integers(op, i, j, wide, false));
    }
    const scales = op === B.Div && y.isConst() && y.v.num > 1 && y.v.num < 2 ** 100 && 2 ** Math.round(Math.log2(y.v.num)) === y.v.num;
    const ins = this.emit(Op.Bin, result, x.v, scales ? this.double(this.number(1 / y.v.num)).v : y.v);
    ins.sub = scales ? B.Mul : op;
    const made = new Abs(ins.dst!);
    // Rounding takes it up to the next integer from `2 ** 53 - 1` on.
    if (op === B.Div && i !== null && j !== null && Math.max(-i.type.lo, i.type.hi) < 1.5 * LONG && j.type.hi > 0) made.quotientOf = [i, j];
    return made;
  }

  unitOf(a: Abs): Var | null {
    const text = a.isConst() && a.v.type.kind === TK.Str ? a.v.str : "";
    return text.length === 1 && text.charCodeAt(0) < 256 ? this.number(text.charCodeAt(0)).v : a.lore.unit;
  }

  /** Whether the boxed forms are the same word. */
  sameWord(x: Abs, y: Abs, boxed: Type): Abs {
    const a = x.v.type;
    const b = y.v.type;
    if (a.kind === TK.Int && b.kind === TK.Int) return this.integers(B.Eq, x.v, y.v, this.ts.bool, false);
    if (this.unitOf(x) !== null && this.unitOf(y) !== null) return this.integers(B.Eq, this.unitOf(x)!, this.unitOf(y)!, this.ts.bool, false);
    if ((x.lore.unit !== null && y.isConst()) || (y.lore.unit !== null && x.isConst())) return this.boolean(false);
    if ((a.kind === TK.Empty && b.kind === TK.Any) || (a.kind === TK.Any && b.kind === TK.Empty)) return this.boolean(false);
    if (this.isPlain(a) && this.isPlain(b) && !(a.isNumber() && b.isNumber())) {
      if (a.kind !== b.kind || (a.kind === TK.Class && this.meets(a, b) === Answer.No)) return this.boolean(false);
      if (a.isSingleton() && b.isSingleton()) return this.boolean(a === b);
      if (a.kind === TK.Bool && b === this.ts.yes) return x;
    }
    if (this.isNullable(b) && !this.isNullable(a)) return this.sameWord(y, x, boxed);
    if (this.isNullable(a) && this.isPlain(b) && this.decide(b, a) === Answer.No) return this.boolean(false);
    if (this.isNullable(a) && b.isNullish()) {
      const test = this.emit(Op.Is, this.ts.bool, x.v, null);
      test.ty = b;
      const result = new Abs(test.dst!);
      result.ask().tested = x;
      result.ask().type = b;
      return result;
    }
    if (a.kind === TK.Int && y.isConst() && !Number.isInteger(y.v.num)) return this.boolean(false);
    if (a.kind === TK.Int && y.isConst() && Object.is(y.v.num, -0)) return this.boolean(false);
    const plain = a.kind === b.kind && (a.kind === TK.Bool || a.kind === TK.Class || a.kind === TK.Str);
    const ins = this.emit(Op.Bin, this.ts.bool, plain ? x.v : this.as(x, boxed), plain ? y.v : this.as(y, boxed));
    ins.sub = B.Eq;
    const result = new Abs(ins.dst!);
    if (a.isBoxed() !== b.isBoxed() && this.isOnlyItself(a.isBoxed() ? b : a)) {
      result.ask().vague = a.isBoxed() ? x : y;
      result.ask().known = a.isBoxed() ? y : x;
    }
    return result;
  }

  /** It equals nothing but the same word. */
  isOnlyItself(t: Type): boolean {
    if (this.isNullable(t)) return this.isOnlyItself(this.cellIn(t));
    return t.isNullish() || t.kind === TK.Bool || (t.kind === TK.Class && this.decide(t, this.ts.str) === Answer.No);
  }

  /** The least type of a register that holds both. */
  join(a: Type, b: Type, unboxes: boolean): Type {
    if (a === b) return a;
    if (a.kind === TK.Int && b.kind === TK.Int) return this.fitsI32(a) && this.fitsI32(b) ? (a.lo < 0 || b.lo < 0 ? this.ts.i32 : this.ts.range(0, 2147483647)) : this.ts.range(Math.min(a.lo, b.lo), Math.max(a.hi, b.hi));
    if (a.isNumber() && b.isNumber()) return unboxes ? this.ts.f64 : this.ts.any;
    if (unboxes && (this.isNullable(a) || this.isNullable(b) || a.isNullish() !== b.isNullish())) return this.joinNullable(a, b);
    if (a.kind !== b.kind) return this.ts.any;
    if (a.kind === TK.Bool) return this.ts.bool;
    if (a.kind === TK.Str) return [a, b].every(t => t === this.ts.atom || (t.lit && !t.isTable)) ? this.ts.atom : this.ts.str;
    for (let c = a.kind === TK.Class ? a.cls : null; c !== null; c = c.base) {
      if (b.cls!.extendsClass(c)) return a.lo > 0 && b.lo > 0 ? this.withBothMarks(c.type!, a, b) : c.type!;
    }
    return this.ts.any;
  }

  private joinNullable(a: Type, b: Type): Type {
    const units = [a, b].flatMap(t => (this.isNullable(t) ? t.members.slice() : [t])).filter(t => t.isNullish());
    const cells = [a, b].filter(t => !t.isNullish()).map(t => (this.isNullable(t) ? this.markedCell(t) : t));
    const cell = this.widened(cells.length === 1 ? cells[0] : this.join(cells[0], cells[1], true));
    if (cell.kind !== TK.Class && cell.kind !== TK.Str) return this.ts.any;
    const plain = this.ts.union([this.withoutMark(cell), ...units]);
    return cell.kind === TK.Class && cell.lo > 0 ? withMark(plain, cell.lo, cell.hi) : plain;
  }

  cellIn(t: Type): Type {
    return t.members.find(m => !m.isNullish())!;
  }

  markedCell(t: Type): Type {
    return t.lo > 0 ? withMark(this.cellIn(t), t.lo, t.hi) : this.cellIn(t);
  }

  private withBothMarks(t: Type, a: Type, b: Type): Type {
    const low = Math.min(a.lo, b.lo);
    const high = Math.max(a.hi, b.hi);
    const isSame = a.lo === b.lo && a.hi === b.hi;
    return high < MARKED || isSame || (low >= MARKED && this.canDoubt(low, high)) ? withMark(t, low, high) : t;
  }

  canDoubt(low: number, high: number): boolean {
    return low >= MARKED && this.p.stages!.bitsOf((low - MARKED) as int, (high - MARKED) as int) !== 0;
  }

  withoutMark(t: Type): Type {
    return t.kind === TK.Class ? t.cls!.type! : t.kind === TK.Union ? (t.elem ?? t) : t;
  }

  /** Without what only holds the first time round a loop. */
  /** It has 32 bits, with a sign or without. */
  isWord(t: Type): boolean {
    return t.kind === TK.Int && t.lo >= -2147483648 && t.hi === 4294967295;
  }

  widened(t: Type): Type {
    if (t.kind === TK.Int) return this.fitsI32(t) ? this.ts.i32 : this.isWord(t) ? this.ts.range(-2147483648, 4294967295) : this.ts.f64;
    return t.kind === TK.Bool ? this.ts.bool : t.kind === TK.Str ? this.ts.str : t;
  }

  /** A value of type `a` can be put in a register of type `t` without asking. */
  fits(a: Type, t: Type): boolean {
    if (this.isNullable(a) && t.kind !== TK.Any) return a.members.every(m => this.fits(m.isNullish() ? m : this.markedCell(a), t));
    if (this.isNullable(t)) return a.isNullish() ? t.members.includes(a) : this.fits(a, this.markedCell(t));
    return t.kind === TK.Any || (this.isPlain(a) && this.meets(a, t) === Answer.Yes);
  }
}

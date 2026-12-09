"use dough";
// What lib/sort.ts may ask about a function that compares. A wrong answer would sort wrongly, but what is written here has all its checks.
import { B, Block, Fn, FnState, Ins, Op, PK, Place, Proj, VK, Var } from "./ir.ts";
import { Failure, Program } from "./program.ts";
import { TK, Type } from "./types.ts";

/** As in lib/sort.ts. */
const enum Is {
  Order = 1,
  TrueOfTies = 2,
  AboutSuchLists = 4,
  Whole = 8,
  AboutFloats = 16,
  HasMore = 32,
  HasKey = 256,
  Falling = 4096,
}

const enum Side {
  Neither,
  First,
  Second,
}

/** Two ways to be equal: a difference of 0 or NaN, both false or both true. */
const enum Relation {
  Less,
  Greater,
  Equal,
  EqualToo,
}

/** What follows from one of the two, or from neither. `text` does not say from which. */
export class Term {
  constructor(
    readonly side: Side,
    readonly text: string,
    readonly type: Type,
    /** What computes it from `operands`, or else the parameter or constant that it is. */
    readonly ins: Ins | null,
    readonly operands: Map<Var, Term>,
    readonly v: Var | null,
  ) {}
}

/** A number, or if it is not exact some number of that sign. Booleans are 0 and 1. */
class Known {
  constructor(
    readonly n: number,
    readonly isExact: boolean,
  ) {}
}

class TooHard extends Error {}

const MOST_KEYS = 5, GOT_KEYS = 4;
const OF_VALUES = ["/string.ts", "/number.ts", "/math.ts", "/search.ts"];

function operandsOf(ins: Ins): Var[] {
  const all = ins.args.slice();
  for (const v of [ins.a, ins.b, ins.place?.base ?? null]) if (v !== null) all.push(v);
  for (const s of ins.place?.projs.slice() ?? []) if (s.index !== null) all.push(s.index);
  return all;
}

function compared(op: B, a: number, b: number): Known {
  const holds = op === B.Lt ? a < b : op === B.Le ? a <= b : op === B.Gt ? a > b : op === B.Ge ? a >= b : op === B.Eq ? a === b : a !== b;
  return new Known(holds ? 1 : 0, true);
}

export class Answer {
  kind: int = 0;
  keys: Term[] = [];
  floats: Term[] = [];
}

export class Comparators {
  private readonly seen = new Set<Fn>();
  private readonly purity: Gc<Map<Fn, boolean>> = new Map<Fn, boolean>();
  private readonly throwsNot: Gc<Map<Fn, boolean>> = new Map<Fn, boolean>();
  private readonly answers = new Map<Fn, Answer>();
  private keys: Term[] = [];
  private assumed: int = 0;
  private steps: int = 0;

  constructor(private readonly p: Program) {}

  private isQuiet(ins: Ins, isOfValues: boolean): boolean {
    if (ins.op === Op.Throw || ins.op === Op.CallValue || ins.op === Op.CallSlot) return false;
    if (ins.op === Op.Call) return this.isPure(ins.fn!, isOfValues);
    if (isOfValues) return true;
    if (ins.op === Op.Prim) return this.p.pure.has(ins.name) && !ins.cases.some(c => c !== 0);
    if (ins.op === Op.Store || ins.op === Op.MoveIn || ins.op === Op.MoveOut) return ins.place!.base.kind !== VK.Global && ins.place!.isInVariable(ins.place!.projs.length);
    return ins.op !== Op.Suspend && ins.op !== Op.New;
  }

  /** It changes nothing, and so returns the same each time. Strings and numbers cannot change, whatever the library notes about them. */
  private isPure(fn: Fn, isWithin: boolean): boolean {
    const isOfValues = isWithin || (fn.module.isLib && fn.anchor === null && !fn.name.endsWith("random") && OF_VALUES.some(name => fn.module.path.endsWith(name)));
    const purity = isOfValues ? this.throwsNot : this.purity, known = purity.get(fn);
    if (known !== undefined) return known;
    if (fn.state !== FnState.Done || fn.blocks.length === 0 || fn.resumable) return false;
    purity.set(fn, isOfValues);
    const isPure = fn.blocks.every(b => b.ins.every(ins => this.isQuiet(ins, isOfValues)));
    purity.set(fn, isPure);
    return isPure;
  }

  private readsListsOf(fn: Fn, element: Type, seen: Set<Fn>): boolean {
    const isSuch = (t: Type): boolean => t.kind === TK.Array && this.p.types.borrowed(t.elem!).kind === element.kind;
    if (seen.has(fn)) return false;
    seen.add(fn);
    return fn.blocks.some(b => b.ins.some(ins => ins.place?.projs.some(s => isSuch(s.from)) === true || (ins.op === Op.Call && this.readsListsOf(ins.fn!, element, seen))));
  }

  private relation(of: Term): Relation {
    let at = this.keys.findIndex(k => k.text === of.text);
    if (at < 0) at = this.keys.push(of) - 1;
    if (at >= MOST_KEYS) throw new TooHard();
    return ((this.assumed >> (2 * at)) & 3) as Relation;
  }

  /** The sign of `a - b`. */
  private difference(a: Term, b: Term, mayBeNaN: boolean): number {
    if (a.text !== b.text || a.side + b.side !== Side.First + Side.Second) throw new TooHard();
    const r = this.relation(a);
    return r === Relation.EqualToo && mayBeNaN ? NaN : r >= Relation.Equal ? 0 : (r === Relation.Less) === (a.side === Side.First) ? -1 : 1;
  }

  private holds(test: Term | Known): boolean {
    if (test instanceof Known) return test.n !== 0;
    if (test.side === Side.Neither) throw new TooHard();
    const r = this.relation(test);
    return r >= Relation.Equal ? r === Relation.EqualToo : (r === Relation.Less) === (test.side === Side.Second);
  }

  private ofKnown(ins: Ins, a: Known, b: Known): Known {
    const isExact = a.isExact && b.isExact;
    if (ins.op === Op.Conv && !ins.wraps && !ins.checked) return a;
    if (ins.op === Op.Un && (ins.sub === B.Not || ins.sub === B.Neg)) return new Known(ins.sub === B.Not ? 1 - a.n : -a.n, isExact);
    if (ins.op !== Op.Bin || ins.checked || ins.sub === B.Inside) throw new TooHard();
    if (ins.sub >= B.Lt && (isExact || ins.a === ins.b || Math.sign(a.n) !== Math.sign(b.n))) return compared(ins.sub, a.n, b.n);
    if (ins.sub === B.Sub && (isExact || (a.isExact && a.n === 0))) return new Known(a.n - b.n, isExact);
    if (ins.sub === B.Mul && (a.isExact ? Math.abs(a.n) : b.isExact ? Math.abs(b.n) : 0) === 1) return new Known(a.n * b.n, isExact);
    throw new TooHard();
  }

  private ofBoth(ins: Ins, a: Term, b: Term): Known {
    const name = ins.op === Op.Call && ins.fn!.module.isLib ? ins.fn!.name : "";
    if (name === "$sameText") return compared(B.Eq, this.difference(a, b, false), 0);
    if (name !== "$compare" && (ins.op !== Op.Bin || a.type.isRaw || ins.sub === B.Inside)) throw new TooHard();
    if (name === "" && ins.sub >= B.Lt) return compared(ins.sub, this.difference(a, b, false), 0);
    if (name === "" && (ins.sub !== B.Sub || ins.checked || !a.type.isNumber())) throw new TooHard();
    const sign = this.difference(a, b, name === "" && a.type.kind !== TK.Int);
    return new Known(sign, sign === 0);
  }

  private value(ins: Ins, env: Map<Var, Term | Known>, depth: int): Term | Known {
    const of = (v: Var): Term | Known => {
      const isNumber = v.type.isNumber() || v.type.kind === TK.Bool;
      if (v.kind === VK.Const && isNumber) return new Known(v.type.kind === TK.Bool ? v.type.lo : v.num, true);
      if (v.kind >= VK.Global) return new Term(Side.Neither, (v.kind === VK.Global ? "g" : "c") + v.id + v.str, v.type, null, new Map<Var, Term>(), v);
      const x = env.get(v);
      if (x === undefined) throw new TooHard();
      return x;
    };
    if (ins.op === Op.Mov) return of(ins.a!);
    const vars = operandsOf(ins), values = vars.map(of);
    const sides = values.reduce<int>((all, x) => all | (x instanceof Term ? x.side : 0), 0);
    const [a, b] = [values.at(0), values.at(-1)];
    if (ins.op === Op.Call && (sides === 3 || values.every(x => x instanceof Known)) && !["$compare", "$sameText"].includes(ins.fn!.name)) return this.result(ins.fn!, values, depth + 1);
    if (a instanceof Known && b instanceof Known && values.length <= 2) return this.ofKnown(ins, a, b);
    if (sides === 3 && values.length === 2 && a instanceof Term && b instanceof Term) return this.ofBoth(ins, a, b);
    if (sides === 3 || ins.op === Op.Addr || !this.p.types.isCopy(ins.dst!.type)) throw new TooHard();
    const operands = new Map<Var, Term>();
    let text = [ins.op, ins.sub, ins.fn?.id ?? ins.slot?.id ?? ins.ty?.id ?? -1, ins.dst!.type.id].join() + ins.name + (ins.wraps ? "w" : "");
    for (const s of ins.place?.projs.slice() ?? []) text += "." + (s.field?.key ?? "");
    for (let i = 0; i < vars.length; i++) {
      const x = values[i];
      if (x instanceof Known && vars[i].kind !== VK.Const) throw new TooHard();
      if (x instanceof Term) operands.set(vars[i], x);
      text += "(" + (x instanceof Term ? x.text : String(x.n)) + ")";
    }
    return new Term(sides as Side, text, ins.dst!.type, ins, operands, null);
  }

  private result(fn: Fn, args: (Term | Known)[], depth: int): Term | Known {
    if (depth > 4) throw new TooHard();
    const env = new Map<Var, Term | Known>();
    for (let i = 0; i < args.length; i++) env.set(fn.params[i], args[i]);
    for (let b: Block = fn.blocks[0]; ; ) {
      for (const ins of b.ins) {
        if (++this.steps > 400) throw new TooHard();
        if (ins.dst !== null) env.set(ins.dst, this.value(ins, env, depth));
        else if (ins.op !== Op.Nop && ins.op !== Op.FactDef && ins.op !== Op.FactUse && ins.op !== Op.Touch && ins.op < Op.Jmp) throw new TooHard();
      }
      const end = b.last();
      if (end.op === Op.Jmp) {
        b = end.to!;
        continue;
      }
      if ((end.op !== Op.Br && end.op !== Op.Ret) || end.a === null) throw new TooHard();
      const read = new Ins(Op.Mov, end.pos);
      read.a = end.a;
      const x = this.value(read, env, depth);
      if (end.op === Op.Ret) return x;
      b = this.holds(x) ? end.to! : end.other!;
    }
  }

  /** Whether `fn` returns less than 0, for each way in which the keys of the two can be related. */
  private table(fn: Fn): boolean[] {
    const count = fn.params.length;
    const args = fn.params.map<Term | Known>((v, i) => new Term(Math.max(i - count + 3, 0) as Side, i < count - 2 ? "p" + i : "x", v.type, null, new Map<Var, Term>(), v));
    const isLess: boolean[] = [];
    for (this.assumed = 0; this.assumed < 4 ** MOST_KEYS; this.assumed++) {
      this.steps = 0;
      const x = this.result(fn, args, 0);
      if (x instanceof Term) throw new TooHard();
      isLess.push(x.n < 0);
    }
    return isLess;
  }

  /** What follows from a key is the same if that is. Only one value is equal to a constant, and only one string is empty. */
  private isPossible(assumed: int): boolean {
    const relation = (i: int): int => (assumed >> (2 * i)) & 3;
    const isWithin = (part: Term, t: Term): boolean => [...t.operands.values()].some(o => o.text === part.text || isWithin(part, o));
    const tellsAll = (test: Term, key: Term): boolean => {
      const about = [...test.operands.values()].at(0), than = test.ins?.b;
      if (test.ins?.op !== Op.Bin || test.ins!.sub !== B.Eq || test.operands.size !== 1 || than?.kind !== VK.Const) return false;
      const isLength = about!.ins?.place?.base.type.kind === TK.Str && about!.ins!.place!.projs[0].field!.name === "length" && than!.num === 0;
      return (isLength ? about!.operands.get(about!.ins!.place!.base)! : about!).text === key.text;
    };
    const fits = (t: Term, i: int, key: Term, k: int): boolean =>
      key.type.kind === TK.F64 || key.type.kind === TK.F32 || !isWithin(key, t) || (relation(k) >= Relation.Equal ? relation(i) >= Relation.Equal : relation(i) !== Relation.EqualToo || !tellsAll(t, key));
    return this.keys.every((t, i) => this.keys.every((key, k) => fits(t, i, key, k)));
  }

  /** The keys that decide one after the other, as index plus one, negative if greater comes first. Null if it does not work like that. */
  private deciding(isLess: boolean[]): int[] | null {
    const order: int[] = [];
    let left = isLess.map<int>((_, i) => i).filter(i => this.isPossible(i));
    while (left.some(i => isLess[i] !== isLess[left[0]])) {
      const related = (k: int, r: Relation): int[] => left.filter(i => ((i >> (2 * k)) & 3) === r);
      const goes = (k: int, rises: boolean): boolean => related(k, Relation.Less).every(i => isLess[i] === rises) && related(k, Relation.Greater).every(i => isLess[i] !== rises);
      const k = this.keys.findIndex((_, i) => related(i, Relation.Less).length > 0 && (goes(i, true) || goes(i, false)));
      if (k < 0) return null;
      order.push(goes(k, true) ? k + 1 : -k - 1);
      left = left.filter(i => ((i >> (2 * k)) & 3) >= Relation.Equal);
    }
    return order;
  }

  private anyPart(t: Term, test: (ins: Ins) => boolean): boolean {
    return t.ins !== null && (test(t.ins) || [...t.operands.values()].some(o => this.anyPart(o, test)));
  }

  private examine(fn: Fn): Answer {
    const a = new Answer(), ts = this.p.types, count = fn.params.length;
    if (count < 2 || fn.params[count - 1].type !== fn.params[count - 2].type || !this.isPure(fn, false)) return a;
    this.keys = [];
    let isLess: boolean[];
    try {
      isLess = this.table(fn);
    } catch (e) {
      if (e instanceof TooHard) return a;
      throw e;
    }
    const order = this.deciding(isLess);
    const isOrdered = (t: Type): boolean => t.isNumber() || t.isWord64() || t.kind === TK.Str || t.kind === TK.Bool;
    if (order === null || order.length === 0 || !this.keys.every(k => isOrdered(k.type))) return a;
    a.floats = this.keys.filter(k => k.type.isNumber() && k.type.kind !== TK.Int);
    const isSafe = (ins: Ins): boolean => (ins.place === null ? ins.op < Op.New && !ins.checked : ins.place.projs.every(s => s.kind === PK.Field));
    const mayBeGot = (k: Term): boolean => k === this.keys[0] || !this.anyPart(k, ins => !isSafe(ins));
    if (!a.floats.every(mayBeGot)) return a;
    a.kind = Is.Order | (a.floats.length > 0 ? Is.AboutFloats : 0) | (isLess[isLess.length - 1] ? Is.TrueOfTies : 0) | (this.readsListsOf(fn, fn.params[count - 1].type, new Set<Fn>()) ? Is.AboutSuchLists : 0);
    const isNumber = (t: Type): boolean => t.kind === TK.F64 || t.kind === TK.U64 || ts.isSubtype(t, ts.int);
    const all = order.map(k => this.keys[Math.abs(k) - 1]), end = all.findIndex(k => !mayBeGot(k) || !(isNumber(k.type) || k.type.kind === TK.Str || k.type.kind === TK.Bool));
    const keys = all.slice(0, Math.min(end < 0 ? all.length : end, GOT_KEYS));
    if (keys.length === 0 || (keys.length < all.length && keys[0].type.kind === TK.Str)) return a;
    if (keys.length < all.length) a.kind |= Is.HasMore;
    for (let i = 0; i < keys.length; i++) a.kind |= (Is.HasKey | (order[i] < 0 ? Is.Falling : 0)) << i;
    let inner = keys[0];
    while (inner.ins?.op === Op.Conv && !inner.ins!.wraps) inner = inner.operands.get(inner.ins!.a!)!;
    if (inner.ins === null && isNumber(inner.type)) a.kind |= Is.Whole;
    a.keys = keys;
    return a;
  }

  /** Of the function that `call` calls. `lower` sees to it that a function has its instructions. */
  about(call: Ins, lower: (fn: Fn) => void): Answer {
    const fn = call.fn;
    if (fn === null || call.op !== Op.Call) return new Answer();
    const prepare = (f: Fn): void => {
      if (this.seen.has(f)) return;
      this.seen.add(f);
      try {
        lower(f);
      } catch (e) {
        if (!(e instanceof Failure)) throw e;
      }
      if (f.state === FnState.Done) for (const b of f.blocks.slice()) for (const ins of b.ins.slice()) if (ins.op === Op.Call) prepare(ins.fn!);
    };
    prepare(fn);
    if (!this.answers.has(fn)) this.answers.set(fn, this.examine(fn));
    return this.answers.get(fn)!;
  }

  /** `call` passes the same for the two. */
  compute(t: Term, call: Ins, emit: (ins: Ins, type: Type) => Var): Var {
    if (t.ins === null) return t.v!.kind === VK.Param ? call.args[t.v!.index] : t.v!;
    const map = (v: Var): Var => (t.operands.has(v) ? this.compute(t.operands.get(v)!, call, emit) : v);
    const from = t.ins, c = from.clone();
    c.module = from.module ?? call.fn!.module;
    c.a = from.a === null ? null : map(from.a);
    c.b = from.b === null ? null : map(from.b);
    c.args = from.args.map(map);
    const place = from.place;
    if (place !== null) c.place = new Place(map(place.base), place.deref, place.projs.map(s => (s.index === null ? s : new Proj(s.kind, null, map(s.index), s.from, s.type))), place.type);
    return emit(c, t.type);
  }
}

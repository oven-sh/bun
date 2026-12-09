"use dough";
import { bitsOf, wrapU64 } from "dough";
import { copyOf, countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, Op, Signature, VK, Var } from "./ir.ts";
import { layOut } from "./order.ts";
import { Program } from "./program.ts";
import { Reach } from "./reach.ts";
import { eachOperand } from "./template.ts";
import { AS_WORD, isReadFrom } from "./twins.ts";
import { TK, Type } from "./types.ts";

const SAFE = 2 ** 53 - 1;
/** Integers up to that are kept as they are. Other numbers have their bits, moved so that NaNs that nobody needs make room. */
const KEPT = 2 ** 51 - 1;
const SMALL = 2 ** 25;
const ROUNDING = ["floor", "ceil", "trunc", "round"];
const OUT = "out of a word", IN = "into a word";

class Whole {
  constructor(
    readonly v: Var | null,
    readonly lo: number,
    readonly hi: number,
  ) {}
}

function nameOf(ins: Ins): string {
  return ins.op === Op.Prim ? ins.name : ins.op === Op.Call && ins.fn!.module.isLib ? ins.fn!.name : "";
}

function isInteger(v: Var): boolean {
  return v.kind === VK.Const && Number.isSafeInteger(v.num) && !Object.is(v.num, -0);
}

class Rewrite {
  private readonly word: Type;
  private readonly defs = new Map<Var, Gc<Ins[]>>();
  private readonly uses = new Map<Var, Gc<Ins[]>>();
  /** Doubles that are likely to be whole */
  private readonly likely = new Set<Var>();
  /** By doubles that are integers: those */
  private readonly integers = new Map<Var, Var>();
  /** What is computed where its only use is */
  private readonly inner = new Map<Var, Ins>();
  /** Of which the fraction is cut off next */
  private readonly quotients = new Set<Ins>();
  private cur: Block;
  private like: Ins;

  constructor(
    private readonly p: Program,
    private readonly reach: Reach,
    private readonly fn: Fn,
  ) {
    this.word = p.types.mostly;
    this.cur = fn.blocks[0];
    this.like = this.cur.last();
  }

  private variable(type: Type): Var {
    this.fn.vars.push(new Var(this.fn.vars.length, VK.Temp, type));
    return this.fn.vars[this.fn.vars.length - 1];
  }

  private add(op: Op, dst: Var | null, a: Var | null, name: string = ""): Ins {
    const ins = new Ins(op, this.like.pos);
    ins.dst = dst;
    ins.a = a;
    ins.name = name;
    ins.origin = this.like.origin;
    this.cur.ins.push(ins);
    return ins;
  }

  private bin(op: B, type: Type, a: Var, b: Var): Ins {
    const ins = this.add(Op.Bin, this.variable(type), a);
    ins.sub = op;
    ins.b = b;
    return ins;
  }

  private cast(dst: Var, a: Var): Var {
    if (a.kind === VK.Const) this.add(Op.Mov, dst, this.constantWord(a.num));
    else this.add(Op.Conv, dst, a).wraps = true;
    return dst;
  }

  private primitive(name: string, dst: Var, a: Var, takes: Type): Var {
    const ins = this.add(Op.Prim, dst, null, name);
    ins.args.push(a);
    ins.signature = new Signature(ins, [takes], dst.type);
    return dst;
  }

  private moved(op: B, bits: Var): Var {
    const ins = this.bin(op, this.p.types.u64, bits, this.p.constant(this.p.types.u64, 0, String(KEPT + 1)));
    ins.wraps = true;
    return ins.dst!;
  }

  private constantWord(n: number): Var {
    const isKept = Number.isInteger(n) && Math.abs(n) <= KEPT && !Object.is(n, -0);
    return this.p.constant(this.word, 0, isKept ? String(n) : "0x" + wrapU64((n !== n ? 0x7ff8000000000000n : bitsOf(n)) + 0x8000000000000n).toString(16));
  }

  private number(n: number): Var {
    return this.p.constant(this.p.types.range(n, n), n, "");
  }

  private fit(v: Var, wanted: Type | null): Var {
    if (v.kind === VK.Const && v.type === this.word && v.str !== "") return v;
    if (v.kind === VK.Const && (v.type === this.word || wanted === this.word)) return wanted === this.word ? this.constantWord(v.num) : this.p.constant(this.p.types.f64, v.num, "");
    if ((v.type === this.word) === (wanted === this.word) || v.type.kind === TK.Never) return v;
    return this.add(Op.Conv, this.variable(wanted === this.word ? this.word : this.p.types.f64), v, wanted === this.word ? IN : OUT).dst!;
  }

  /** Says where a word is taken for a number, and a number for a word. */
  private mark(ins: Ins): boolean {
    const f64 = this.p.types.f64, before = this.cur.ins.length, dst = ins.dst, isCall = ins.op >= Op.Call && ins.op <= Op.CallValue;
    const target = isCall ? (this.reach.targets(ins).at(0) ?? null) : null;
    let gives = dst?.type ?? null;
    this.like = ins;
    if (ins.name === AS_WORD) return (ins.name = ""), (ins.wraps = dst!.type === this.p.types.i32), (ins.checked = ins.op === Op.Conv && !ins.wraps), this.cur.ins.push(ins), false;
    if (ins.op === Op.Mov || ins.op === Op.Conv) {
      const a = ins.a!, isTo = dst!.type === this.word, isFrom = a.type === this.word;
      if (!isTo && !isFrom) return this.cur.ins.push(ins), false;
      if (a.kind === VK.Const && a.type.kind !== TK.Never) (ins.a = this.fit(a, dst!.type)), (ins.op = isTo || dst!.type === f64 ? Op.Mov : ins.op);
      else if (isTo && isFrom) ins.op = Op.Mov;
      else if (isTo ? this.isDouble(a) : dst!.type === f64) return this.add(Op.Conv, dst, a, isTo ? IN : OUT), true;
      else if (isTo) gives = f64;
      else ins.a = this.fit(a, null);
    } else if (ins.op === Op.Store || ins.op === Op.MoveIn) {
      ins.a = this.fit(ins.a!, ins.place!.type);
    } else if (ins.op === Op.Load || ins.op === Op.MoveOut) {
      gives = ins.place!.type;
    } else if (ins.op === Op.Ret) {
      if (ins.a !== null) ins.a = this.fit(ins.a!, this.fn.ret);
    } else if (target !== null) {
      ins.args = ins.args.map((v, i) => this.fit(v, target.params.at(i)?.type ?? null));
      gives = target.ret;
    } else if (ins.op === Op.Prim) {
      ins.args = ins.args.map((v, i) => this.fit(v, ins.name === "frame" ? ins.fn!.params[i + 1].type : (ins.signature?.takes.at(i) ?? v.type)));
      gives = ins.signature?.gives ?? gives;
    } else if (ins.op >= Op.Bin && ins.op <= Op.Is) {
      ins.a = this.fit(ins.a!, null);
      if (ins.b !== null) ins.b = this.fit(ins.b!, null);
      if (ins.ty === this.word) ins.ty = f64;
      if (gives === this.word) gives = f64;
    }
    this.cur.ins.push(ins);
    if (dst !== null && gives !== null && gives.kind !== TK.Never && (gives === this.word) !== (dst.type === this.word)) {
      ins.dst = this.variable(gives === this.word ? gives : f64);
      if (ins.op === Op.Mov && gives !== ins.a!.type) ins.op = Op.Conv;
      if (gives !== this.word || dst.type === f64) this.add(Op.Conv, dst, ins.dst, gives === this.word ? OUT : IN);
      else this.add(Op.Conv, dst, this.fit(ins.dst!, null));
    }
    return this.cur.ins.length > before + 1;
  }

  private isDouble(v: Var | null): boolean {
    return v?.type === this.p.types.f64 || v?.type === this.p.types.whole;
  }

  private isArithmetic(ins: Ins): boolean {
    const name = nameOf(ins);
    return this.isDouble(ins.dst) && (ins.op === Op.Bin ? (ins.sub <= B.Mul && !ins.wraps && !ins.checked) || this.quotients.has(ins) : name === "$min" || name === "$max" || name === "$modulo" || ROUNDING.includes(name));
  }

  private operandsOf(ins: Ins): Var[] {
    return ins.a === null ? ins.args.slice() : ins.b === null ? [ins.a] : [ins.a, ins.b];
  }

  private isFromInteger(ins: Ins): boolean {
    return (ins.op === Op.Conv || ins.op === Op.Mov) && !ins.wraps && ins.a!.type.kind === TK.Int && ins.a!.type.open === null && ins.a!.kind !== VK.Global && !ins.a!.addressed;
  }

  private readonly copies = new Map<Ins, Var>();

  /** The integer that is converted, in a variable that keeps it */
  private steady(ins: Ins): Var {
    const n = ins.a!;
    if (n.kind === VK.Const || (this.defs.get(n)?.length ?? 0) + (n.kind === VK.Param || n.zeroed ? 1 : 0) === 1) return n;
    return this.copies.set(ins, this.variable(n.type)).get(ins)!;
  }

  private isCopy(ins: Ins): boolean {
    return ins.op === Op.Mov ? ins.a!.type.kind === TK.F64 : ins.op === Op.Conv && !ins.checked && !ins.wraps && this.isDouble(ins.a);
  }

  private isMissing(v: Var): boolean {
    const defs = this.defs.get(v);
    return v.kind === VK.Const ? v.num !== v.num : defs?.length === 1 && this.isCopy(defs![0]) && this.isMissing(defs![0].a!);
  }

  private isReady(v: Var): boolean {
    return this.likely.has(v) || this.integers.has(v) || isInteger(v);
  }

  /** It makes something that is not a double of a double, and is quicker about it with an integer. */
  private isEnd(ins: Ins): boolean {
    if (!this.isDouble(ins.a) && !isInteger(ins.a ?? this.number(0))) return false;
    if (ins.op === Op.Conv) return ins.name === IN || (!ins.wraps && ins.dst!.type.kind === TK.Int && ins.dst!.type.open === null);
    if (ins.op === Op.Bin) return ins.sub >= B.Lt && ins.sub <= B.Ne && ins.a!.type.kind === TK.F64 && this.isReady(ins.a!) && this.isReady(ins.b!);
    return ins.op === Op.Is ? ins.ty!.kind === TK.Int : ins.op === Op.Un ? ins.sub === B.ToInt32 : nameOf(ins) === "$truthy";
  }

  private usesOf(v: Var): Ins[] {
    return this.uses.get(v)?.slice() ?? [];
  }

  /** It may get larger with every round of a loop. */
  private grows(v: Var): boolean {
    const seen = new Set<Var>([v]), larger = new Set<Var>();
    for (const each of seen) {
      for (const ins of this.usesOf(each)) {
        if (ins.dst === null || !this.likely.has(ins.dst)) continue;
        if (ins.op === Op.Bin || larger.has(each)) larger.add(ins.dst);
        seen.add(ins.dst);
      }
    }
    return larger.has(v) && this.fn.blocks.some(b => b.isLoop && isReadFrom(b, v, new Set<Block>()));
  }

  private choose(): void {
    const note = (to: Map<Var, Gc<Ins[]>>, v: Var, ins: Ins): void => void (to.get(v)?.push(ins) ?? to.set(v, [ins]));
    for (const b of this.fn.blocks) {
      for (const ins of b.ins) {
        if (ins.dst !== null) note(this.defs, ins.dst!, ins);
        eachOperand(ins, v => note(this.uses, v, ins));
      }
    }
    for (const b of this.fn.blocks) {
      b.ins.forEach((ins, i) => {
        const next = b.ins.at(i + 1), cuts = next !== undefined && (next.op === Op.Un ? next.sub === B.ToInt32 : nameOf(next) === "floor" || nameOf(next) === "trunc");
        if (ins.op === Op.Bin && ins.sub === B.Div && cuts && this.operandsOf(next!)[0] === ins.dst && this.defs.get(ins.dst!)!.length === 1 && this.uses.get(ins.dst!)!.length === 1) this.quotients.add(ins);
      });
    }
    for (const [v, defs] of this.defs) {
      if (!this.isDouble(v) || v.kind > VK.Local || v.addressed || this.uses.get(v)?.some(ins => ins.place?.base === v) === true) continue;
      const isOnce = defs.length === 1 && !v.zeroed, known = !isOnce || !this.isCopy(defs[0]) ? undefined : isInteger(defs[0].a!) ? this.number(defs[0].a!.num) : this.integers.get(defs[0].a!);
      if (isOnce && this.isFromInteger(defs[0])) this.integers.set(v, this.steady(defs[0]));
      else if (known !== undefined) this.integers.set(v, known);
      else if (defs.every(ins => ins.name === OUT || this.isCopy(ins) || this.isFromInteger(ins) || this.isArithmetic(ins) || nameOf(ins) === "orNaN")) this.likely.add(v);
    }
    const isGiven = (ins: Ins): boolean => ins.name === OUT || nameOf(ins) === "orNaN" || this.isFromInteger(ins) || (this.isCopy(ins) && ins.a!.kind === VK.Const);
    const keep = (first: Var[], next: (v: Var) => Var[]): boolean => {
      const all = new Set<Var>(first), size = this.likely.size;
      for (const v of all) for (const each of next(v)) if (this.likely.has(each)) all.add(each);
      for (const v of [...this.likely]) if (!all.has(v)) this.likely.delete(v);
      return this.likely.size < size;
    };
    for (let isMore = true; isMore; ) {
      const size = this.likely.size;
      for (const v of [...this.likely]) if (!this.defs.get(v)!.every(ins => isGiven(ins) || this.operandsOf(ins).every(each => this.isReady(each) || this.isMissing(each)))) this.likely.delete(v);
      keep([...this.likely].filter(v => this.defs.get(v)!.some(ins => ins.name === OUT)), v => this.usesOf(v).filter(ins => ins.dst !== null).map(ins => ins.dst!));
      keep([...this.likely].filter(v => this.uses.get(v)?.some(ins => this.isEnd(ins)) === true), v => this.defs.get(v)!.flatMap(ins => this.operandsOf(ins)));
      for (const v of [...this.likely]) if (this.defs.get(v)!.length > 1 && this.grows(v) && !this.uses.get(v)!.some(ins => this.isEnd(ins) && ins.name !== IN && ins.op !== Op.Bin)) this.likely.delete(v);
      for (const ins of this.quotients) if (!this.isRoot(this.uses.get(ins.dst!)![0])) this.likely.delete(ins.dst!);
      isMore = this.likely.size < size;
    }
    for (const b of this.fn.blocks) {
      b.ins.forEach((ins, i) => {
        const v = ins.dst, use = v !== null && this.likely.has(v) && this.isArithmetic(ins) && this.defs.get(v)!.length === 1 && this.uses.get(v)!.length === 1 ? this.uses.get(v)![0] : null;
        const at = use === null || !this.isRoot(use) ? -1 : b.ins.indexOf(use);
        if (at > i) this.inner.set(v!, ins);
      });
      const set = new Map<Var, int>();
      b.ins.forEach((ins, i) => {
        const isStill = (node: Ins): boolean => this.operandsOf(node).every(v => (set.get(v) ?? -1) < b.ins.indexOf(node) && (!this.inner.has(v) || isStill(this.inner.get(v)!)));
        for (const v of this.isRoot(ins) ? this.operandsOf(ins) : []) if (this.inner.has(v) && !isStill(this.inner.get(v)!)) this.inner.delete(v);
        if (ins.dst !== null) set.set(ins.dst!, i);
      });
    }
  }

  private isRoot(ins: Ins): boolean {
    return this.isArithmetic(ins) ? this.likely.has(ins.dst!) : this.isEnd(ins) && this.operandsOf(ins).some(v => this.likely.has(v));
  }

  private block(isCold: boolean): Block {
    const b = new Block(this.p.nextVar++);
    b.cold = isCold || this.cur.cold;
    b.isUnsettled = this.cur.isUnsettled;
    this.fn.blocks.push(b);
    return b;
  }

  private ask(test: Var, yes: Block, no: Block): void {
    const end = this.add(Op.Br, null, test);
    end.to = yes;
    end.other = no;
  }

  private demand(test: Var, otherwise: Block): void {
    const next = this.block(false);
    this.ask(test, next, otherwise);
    this.cur = next;
  }

  private is(v: Var, type: Type): Var {
    const ins = this.add(Op.Is, this.variable(this.p.types.bool), v);
    ins.ty = type;
    return ins.dst!;
  }

  private narrowed(h: Whole, lo: number, hi: number): Whole {
    if (h.v!.kind === VK.Const) return h;
    const ins = this.add(Op.Conv, this.variable(this.p.types.range(lo, hi)), h.v);
    ins.checked = true;
    return new Whole(ins.dst, lo, hi);
  }

  private small(word: Var, slow: Block): Whole {
    const i32 = this.p.types.i32;
    this.demand(this.is(word, this.isCut ? this.p.types.range(-KEPT, KEPT) : i32), slow);
    return new Whole(this.cast(this.variable(i32), word), i32.lo, i32.hi);
  }

  /** Only the last 32 bits of a sum are asked for, which those of its terms tell. */
  private isCut = false;
  /** How large what is multiplied may be */
  private factors: number = Infinity;

  private termsOf(v: Var): number {
    const node = this.inner.get(v), integer = v.kind === VK.Const ? v : this.integers.get(v);
    if (node !== undefined) return node.op === Op.Bin && node.sub <= B.Sub ? this.termsOf(node.a!) + this.termsOf(node.b!) : Infinity;
    return integer === undefined || (integer.kind === VK.Const ? Math.abs(integer.num) : Math.max(-integer.type.lo, integer.type.hi)) <= KEPT ? 1 : Infinity;
  }

  private within(h: Whole, most: number, slow: Block | null): Whole {
    const lo = Math.max(h.lo, 0 - most), hi = Math.min(h.hi, most);
    if ((lo === h.lo && hi === h.hi) || lo >= hi) return h;
    if (slow === null) return new Whole(null, lo, hi);
    this.demand(this.is(h.v!, this.p.types.range(lo, hi)), slow);
    return this.narrowed(h, lo, hi);
  }

  /** `slow`: where to go on if it cannot be done with integers. Null: it is only tried. */
  private whole(v: Var, isFactor: boolean, seen: Map<Var, Whole>, isBlind: boolean, slow: Block | null): Whole | null {
    if (this.isMissing(v)) return null;
    if (v.kind === VK.Const) return new Whole(this.number(v.num), v.num, v.num);
    const integer = this.integers.get(v), node = this.inner.get(v), most = isFactor ? this.factors : this.factors < Infinity ? 2 ** 48 : Infinity;
    if (integer?.kind === VK.Const) return new Whole(this.number(integer!.num), integer!.num, integer!.num);
    if (integer !== undefined) return this.within(new Whole(integer, integer.type.lo, integer.type.hi), most, slow);
    if (node !== undefined) return this.computed(node, isFactor, seen, isBlind, slow);
    if (!seen.has(v)) seen.set(v, slow === null ? new Whole(null, -(2 ** 31), 2 ** 31 - 1) : this.small(v, slow));
    return this.within(seen.get(v)!, most, slow);
  }

  private computed(node: Ins, isFactor: boolean, seen: Map<Var, Whole>, isBlind: boolean, slow: Block | null): Whole | null {
    const given = this.operandsOf(node), name = nameOf(node), ts = this.p.types, areFactors = isFactor || (node.op === Op.Bin && node.sub === B.Mul);
    const isSum = node.op === Op.Bin && node.sub <= B.Sub, hides = isBlind || (isSum && !this.inner.has(given[1]) && node.sub === B.Add), hidesNext = isBlind || (isSum && !this.inner.has(given[0]));
    let a = this.whole(given[0], areFactors, seen, hides, slow), b = given.length > 1 ? this.whole(given[1], areFactors, seen, hidesNext, slow) : a;
    if (a === null || b === null) return null;
    if (given.length === 1) return a;
    const op = this.quotients.has(node) ? B.IDiv : name === "" ? node.sub : name === "$min" ? B.Min : name === "$max" ? B.Max : B.Mod, divides = op === B.Mod || op === B.IDiv;
    if (divides && (b.hi < 1 || a.hi < 1 || a.lo === a.hi)) return null;
    if (divides && slow !== null) {
      if (b.lo < 1) this.demand(this.bin(B.Gt, ts.bool, b.v!, this.number(0)).dst!, slow), (b = this.narrowed(b, 1, b.hi));
      if (a.lo < 0) this.demand(this.bin(B.Ge, ts.bool, a.v!, this.number(0)).dst!, slow), (a = this.narrowed(a, 0, a.hi));
    }
    const ends = op === B.Add ? [a.lo + b.lo, a.hi + b.hi] : op === B.Sub ? [a.lo - b.hi, a.hi - b.lo] : op === B.Mul ? [a.lo * b.lo, a.lo * b.hi, a.hi * b.lo, a.hi * b.hi] : op === B.Mod ? [0, Math.max(Math.min(a.hi, b.hi - 1), 1)] : op === B.IDiv ? [0, Math.max(Math.floor(a.hi / Math.max(b.lo, 1)), 1)] : op === B.Min ? [Math.min(a.lo, b.lo), Math.min(a.hi, b.hi)] : [Math.max(a.lo, b.lo), Math.max(a.hi, b.hi)];
    const lo = Math.min(...ends) + 0, hi = Math.max(...ends) + 0;
    if (lo < -SAFE || hi > SAFE || lo === hi) return null;
    if (slow === null) return new Whole(null, lo, hi);
    const made = this.bin(op, ts.range(lo, hi), a.v!, b.v!);
    if (op === B.Mod) made.name = "sign";
    if (op === B.Mul && !isBlind && ((a.lo < 0 && b.lo <= 0 && b.hi >= 0) || (b.lo < 0 && a.lo <= 0 && a.hi >= 0))) {
      const next = this.block(false), zero = this.block(false);
      this.ask(this.bin(B.Ne, ts.bool, made.dst!, this.number(0)).dst!, next, zero);
      this.cur = zero;
      for (const h of [a, b]) if (h.lo < 0) this.demand(this.bin(B.Ge, ts.bool, h.v!, this.number(0)).dst!, slow);
      this.add(Op.Jmp, null, null).to = next;
      this.cur = next;
    }
    return new Whole(made.dst, lo, hi);
  }

  private double(v: Var, seen: Map<Var, Var>): Var {
    const node = this.inner.get(v), ts = this.p.types;
    if (this.integers.has(v) && this.integers.get(v)!.kind !== VK.Const) return this.add(Op.Conv, this.variable(ts.f64), this.integers.get(v)!).dst!;
    if (!this.likely.has(v)) return v;
    if (node !== undefined) return this.again(node, v, seen);
    if (seen.has(v)) return seen.get(v)!;
    seen.set(v, this.variable(ts.f64));
    this.out(seen.get(v)!, v);
    return seen.get(v)!;
  }

  private again(ins: Ins, dst: Var, seen: Map<Var, Var>): Var {
    const given = new Map<Var, Var>(this.operandsOf(ins).map(v => [v, this.double(v, seen)]));
    const copy = copyOf(ins, v => given.get(v) ?? v, t => t);
    copy.dst = dst;
    if (ins.op === Op.Conv && dst.type.kind === TK.Int) copy.checked = true;
    this.cur.ins.push(copy);
    return dst;
  }

  /** `end`: the jump that depends on it and nothing else does */
  private expand(root: Ins, end: Ins | null): void {
    const ts = this.p.types, given = this.operandsOf(root), isKept = root.name === IN || this.likely.has(root.dst!);
    const parts = (most: number, slow: Block | null): (Whole | null)[] => {
      const seen = new Map<Var, Whole>();
      this.factors = most;
      return this.likely.has(root.dst!) ? [this.computed(root, false, seen, false, slow)] : given.map(v => this.whole(v, false, seen, !isKept, slow));
    };
    this.isCut = root.op === Op.Un && this.termsOf(root.a!) <= 4;
    const most = [Infinity, 2 ** 48, 2 ** 40, SMALL].find(each => !this.cur.cold && parts(each, null).every(h => h !== null));
    const slow = most === undefined ? this.cur : this.block(true), join = this.block(false);
    const finish = (test: Var): void => (end === null ? void (this.add(Op.Jmp, null, null).to = join) : this.ask(test, end.to!, end.other!));
    const result = (): Var => (end === null ? root.dst! : this.variable(ts.bool));
    if (most !== undefined) {
      const both = parts(most, slow), a = both[0], b = both.at(-1), dst = result();
      if (isKept) {
        if (Math.max(-a!.lo, a!.hi) > KEPT) this.demand(this.is(a!.v!, ts.range(-KEPT, KEPT)), slow);
        this.cast(dst, a!.v!);
      } else if (root.op === Op.Call) {
        this.bin(B.Ne, ts.bool, a!.v!, this.number(0)).dst = dst;
      } else if (root.op === Op.Conv) {
        this.add(a!.v!.type === dst.type ? Op.Mov : Op.Conv, dst, a!.v).checked = !ts.isSubtype(a!.v!.type, dst.type);
      } else {
        const copy = copyOf(root, v => v, t => t);
        copy.a = a!.v;
        copy.b = root.b === null ? null : b!.v;
        copy.dst = dst;
        this.cur.ins.push(copy);
      }
      finish(dst);
    }
    this.cur = slow;
    const seen = new Map<Var, Var>(), dst = result(), made = root.name === IN ? this.double(root.a!, seen) : this.again(root, isKept ? this.variable(ts.f64) : dst, seen);
    if (isKept) this.in(dst, made);
    finish(dst);
    this.cur = join;
  }

  private out(dst: Var, word: Var): void {
    const ts = this.p.types, slow = this.block(true), join = this.block(false);
    this.demand(this.is(word, ts.range(-KEPT, KEPT)), slow);
    this.cast(dst, word);
    this.add(Op.Jmp, null, null).to = join;
    this.cur = slow;
    this.primitive("floatOf", dst, this.moved(B.Sub, this.cast(this.variable(ts.u64), word)), ts.u64);
    this.add(Op.Jmp, null, null).to = join;
    this.cur = join;
  }

  private in(dst: Var, x: Var): void {
    const ts = this.p.types, integer = x.type.kind === TK.Int ? x : this.integers.get(x);
    if (integer !== undefined && Math.max(-integer.type.lo, integer.type.hi) <= KEPT) return void this.cast(dst, integer);
    const slow = this.block(true), join = this.block(false);
    if (integer !== undefined) {
      this.demand(this.is(integer, ts.range(-KEPT, KEPT)), slow);
      this.cast(dst, integer);
    } else {
      this.demand(this.is(x, ts.range(-KEPT, KEPT)), slow);
      const n = this.add(Op.Conv, this.variable(ts.range(-KEPT, KEPT)), x, "sign"), next = this.block(false), zero = this.block(false);
      n.checked = true;
      this.ask(this.bin(B.Ne, ts.bool, n.dst!, this.number(0)).dst!, next, zero);
      this.cur = zero;
      this.ask(this.bin(B.Eq, ts.bool, this.primitive("bitsOf", this.variable(ts.u64), x, ts.raw64), this.p.constant(ts.u64, 0, "0")).dst!, next, slow);
      this.cur = next;
      this.cast(dst, n.dst!);
    }
    this.add(Op.Jmp, null, null).to = join;
    this.cur = slow;
    const number = integer === undefined ? x : this.add(Op.Conv, this.variable(ts.f64), integer).dst!, nan = this.block(true);
    this.demand(this.bin(B.Eq, ts.bool, number, number).dst!, nan);
    this.cast(dst, this.moved(B.Add, this.primitive("bitsOf", this.variable(ts.u64), number, ts.raw64)));
    this.add(Op.Jmp, null, null).to = join;
    this.cur = nan;
    this.add(Op.Mov, dst, this.constantWord(NaN));
    this.add(Op.Jmp, null, null).to = join;
    this.cur = join;
  }

  /** `(x | 0) === x` */
  private asksIfSmall(ins: Ins, rest: Ins[]): boolean {
    if (ins.op !== Op.Un || rest.length !== 3 || this.inner.has(ins.a!) || ins.dst!.type !== this.p.types.i32) return false;
    const [back, test, end] = rest;
    if (back.op !== Op.Conv || back.a !== ins.dst || test.op !== Op.Bin || test.sub !== B.Eq || end.op !== Op.Br || end.a !== test.dst) return false;
    return [test.a, test.b].includes(back.dst) && [test.a, test.b].includes(ins.a) && this.usesOf(back.dst!).length === 1 && this.usesOf(test.dst!).length === 1;
  }

  private rewrite(ins: Ins, rest: Ins[]): void {
    const dst = ins.dst, isLikely = dst !== null && this.likely.has(dst);
    this.like = ins;
    this.isCut = false;
    if (isLikely && this.inner.has(dst!)) return;
    if (ins.name === IN && this.likely.has(ins.a!) && !this.inner.has(ins.a!)) return void this.add(Op.Mov, dst, ins.a);
    if (this.roots.has(ins) && this.asksIfSmall(ins, rest)) {
      const [back, test, end] = rest.splice(0), slow = this.block(true), x = this.variable(this.p.types.f64);
      this.add(Op.Mov, dst, this.small(ins.a!, slow).v);
      this.add(Op.Jmp, null, null).to = end.to;
      this.cur = slow;
      this.out(x, ins.a!);
      for (const each of [ins, back, test, end]) this.cur.ins.push(copyOf(each, v => (v === ins.a ? x : v), t => t));
    } else if (this.roots.has(ins)) {
      const end = rest.length === 1 && rest[0].op === Op.Br && rest[0].a === dst && this.uses.get(dst!)!.length === 1 && this.defs.get(dst!)!.length === 1 ? rest.pop()! : null;
      this.expand(ins, end);
      if (end !== null) this.fn.blocks.splice(this.fn.blocks.indexOf(this.cur), 1);
    } else if (isLikely && ins.op === Op.Prim) {
      ins.dst = this.variable(this.p.types.f64);
      this.cur.ins.push(ins);
      this.in(dst!, ins.dst!);
    } else if (isLikely) {
      const a = this.integers.get(ins.a!) ?? ins.a!;
      if (a.type === this.word) this.add(Op.Mov, dst, a);
      else if (a.kind === VK.Const) this.cast(dst!, a);
      else this.in(dst!, a);
    } else if (ins.name === IN || ins.name === OUT) {
      if (ins.name === IN) this.in(dst!, ins.a!);
      else this.out(dst!, ins.a!);
    } else {
      const given = new Map<Var, Var>();
      eachOperand(ins, v => {
        if (!this.likely.has(v) || given.has(v)) return;
        given.set(v, this.variable(this.p.types.f64));
        this.out(given.get(v)!, v);
      });
      if (this.copies.has(ins)) this.add(Op.Mov, this.copies.get(ins)!, ins.a);
      if (given.size > 0) [ins.a, ins.b, ins.args] = [ins.a === null ? null : (given.get(ins.a) ?? ins.a), ins.b === null ? null : (given.get(ins.b) ?? ins.b), ins.args.map(v => given.get(v) ?? v)];
      this.cur.ins.push(ins);
    }
  }

  private readonly roots = new Set<Ins>();

  run(): void {
    let isMarked = false;
    for (const b of this.fn.blocks) {
      this.cur = b;
      for (const ins of b.ins.splice(0)) isMarked = this.mark(ins) || ins.name === IN || isMarked;
      isMarked ||= b.ins.some(ins => ins.name === IN || ins.name === OUT);
    }
    if (!isMarked) return;
    countDefinitions(this.fn);
    this.choose();
    for (const b of this.fn.blocks) for (const ins of b.ins) if (this.isRoot(ins)) this.roots.add(ins);
    for (const v of this.likely) if (!this.inner.has(v)) v.type = this.word;
    for (const b of this.fn.blocks.slice()) {
      const rest = b.ins.splice(0);
      this.cur = b;
      for (let ins = rest.shift(); ins !== undefined; ins = rest.shift()) this.rewrite(ins, rest);
    }
    layOut(this.fn);
    for (const b of this.fn.blocks) b.after = b.isLoop ? (this.fn.blocks.at(b.loopEnd) ?? null) : null;
  }
}

/** A `number` that is likely to be an integer is kept as a word that is the integer, if it is one. What is done with it is written for both cases. */
export class Mostly {
  constructor(
    private readonly p: Program,
    private readonly reach: Reach,
  ) {
    p.types.mostly.kind = TK.I64;
  }

  run(fn: Fn): void {
    if (fn.blocks.length > 0) new Rewrite(this.p, this.reach, fn).run();
  }
}

/** What is computed and only kept in a variable, as parameters are once their function is in place, is a double like any other for now. */
export function keepInVariables(p: Program, fn: Fn): void {
  const inMemory = new Set<Var>();
  for (const b of fn.blocks) for (const ins of b.ins) if (ins.place !== null) inMemory.add(ins.place!.base);
  for (let isMore = true; isMore; ) {
    isMore = false;
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        const v = ins.dst;
        if (v?.type !== p.types.mostly || (ins.op !== Op.Mov && ins.op !== Op.Conv) || v!.kind > VK.Local || v!.addressed || inMemory.has(v!) || (ins.a!.type === v!.type && ins.a!.kind !== VK.Const)) continue;
        v!.type = p.types.f64;
        if (ins.a!.kind === VK.Const && ins.a!.type === p.types.mostly) ins.a = p.constant(p.types.f64, ins.a!.num, "");
        isMore = true;
      }
    }
  }
}

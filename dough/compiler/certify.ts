"use dough";
import { Ids } from "./effects.ts";
import { dropsSign, type Cell, type Difference } from "./facts.ts";
import { canTell, isChangeOfForm, takes } from "./forms.ts";
import { B, Block, Ins, NO_CHECK, Op, PK, Place, VK, Var } from "./ir.ts";
import { Step, VALUE } from "./paths.ts";
import { Entry, LENGTH, NUMBER, Recall, Slot } from "./recall.ts";
import { Range, STAGED } from "./stages.ts";
import { Datum, Term } from "./terms.ts";
import { Edit } from "./verdict.ts";
import { ClassInfo, Field, LIMIT, TK, Type } from "./types.ts";

class Claim {
  constructor(
    readonly slot: Slot,
    readonly cell: Cell,
    readonly v: Var,
  ) {}
}

/** `a - b <= c`, or without `b`: `a` is from `c` to `d`. */
class Shown implements Value {
  constructor(
    readonly a: Term,
    readonly b: Term | null,
    readonly c: number,
    readonly d: number,
  ) {}
}

/** So many blocks are gone through as if they were one. */
const LONGEST = 12;

/** For lists in much the same order: it goes on from what it has found last. */
class Seeker implements Value {
  private next = 0;

  finds<T>(list: T[], is: (x: T) => boolean): boolean {
    for (let left = list.length, i = this.next; left > 0; left--, i++) {
      if (i >= list.length) i = 0;
      if (!is(list[i])) continue;
      this.next = i + 1;
      return true;
    }
    return false;
  }
}

function shifted(t: Term, c: number): Term {
  return new Term(t.d, t.off + c);
}

function keepIf<T>(list: T[], keep: (x: T, i: int) => boolean): boolean {
  let kept = 0;
  while (kept < list.length && keep(list[kept], kept)) kept++;
  for (let i = kept + 1; i < list.length; i++) if (keep(list[i], i)) list[kept++] = list[i];
  const isLess = kept < list.length;
  list.length = kept;
  return isLess;
}

/**
 * Drops from what the prover says of the start of each block whatever does not follow on every way there, until all that is left does.
 * Then it removes the checks that cannot fail by that, and puts one wherever an earlier pass has left it out for a reason that it cannot follow.
 */
export class Certifier extends Recall {
  private readonly reached = new Map<Block, Entry>();
  private readonly claims: Claim[] = [];
  private readonly narrowed = new Ids();
  private readonly looked = new Map<int, Place>();
  private lookedAt: int[] = [];
  /** The number of the instruction in its block. */
  private at = 0;
  private readonly reloaded = new Set<Ins>();
  /** Until something is called or made. */
  private readonly stages = new Map<Datum, Term>();
  /** No index of the instruction needs a check. */
  private allFit = true;

  // ── what has to hold ──

  /** What the last walk through a block comes to is what counts. */
  private edit(what: Edit, a: number = 0): void {
    this.entry!.edits.push(what, this.at, a);
  }

  private isGuarded(ins: Ins): boolean {
    const bytes = 2 << (["load16", "load32", "load64", "v_loadBlock", "store16", "store32", "store64"].indexOf(ins.name) & 3);
    const isWhole = ins.name === "v_load" || ins.name === "v_store" || ins.name === "v_loadSplat32";
    const isPart = ins.name === "v_loadPart" || ins.name === "v_storePart";
    if (bytes === 16 && !isWhole && !isPart && ins.name !== "v_loadBlock") return true;
    const elem = ins.args[0].type.elem!;
    const size = elem.kind === TK.Int ? Math.log2(elem.hi - elem.lo + 1) : elem.kind === TK.F32 ? 32 : 64;
    const bits = ins.name === "v_loadSplat32" ? 32 : (ins.dst ?? ins.args.at(-1)!).type.hi;
    const count = isWhole || isPart ? this.term(ins.args[2]) : this.fresh(this.ts.range(bytes, bytes));
    if (
      isWhole
        ? ins.args[2].kind !== VK.Const || ins.args[2].num * size !== bits
        : isPart && (this.lo(count) < 0 || this.hi(count) * 8 > bits)
    )
      return false;
    const at = this.term(ins.args[1]);
    const view = this.term(ins.args[0]);
    return (
      this.lo(at) >= 0 && (this.leavesRoom(at, count, this.part(view, LENGTH, this.ts.len)) || this.leavesRoom(at, count, this.room(view)))
    );
  }

  private isPartOfIt(ins: Ins): boolean {
    const [view, from, count] = ins.args.map(v => this.term(v));
    return this.lo(from) >= 0 && this.lo(count) >= 0 && this.leavesRoom(from, count, this.part(view, LENGTH, this.ts.len));
  }

  private fits(place: Place, steps: int, index: Term): boolean {
    if (this.lo(index) < 0) return false;
    if (this.gap(index, this.length(place, steps)) < 0 || this.hi(index) < this.least(place, steps)) return true;
    return this.isValue(place, steps) && this.gap(index, this.room(this.content(place, steps))) < 0;
  }

  private indices(ins: Ins): void {
    const place = ins.place!;
    for (let i = 0; i < place.projs.length; i++) {
      const s = place.projs[i];
      if (s.kind !== PK.Index) continue;
      const index = this.term(s.index!);
      if (s.from.name === "Window") this.bound(this.length(place, i), 65536, Infinity);
      const isAsked = ((ins.claimed >> i) & 1) !== 0 || !ins.checksStep(i);
      const fits = isAsked && this.fits(place, i, index);
      if (isAsked) this.edit(fits ? Edit.Fits : Edit.MayNotFit, i);
      if (fits) continue;
      this.allFit = false;
      this.bound(index, 0, Infinity);
      this.learn(index, this.length(place, i), -1);
    }
  }

  /** The value of `a` is one of `to`. */
  private converts(ins: Ins, a: Term): boolean {
    const ts = this.ts;
    const from = ins.a!.type;
    const to = ins.dst!.type;
    if (ts.isSubtype(from, to) || (!ins.checked && isChangeOfForm(ts, ins))) return true;
    if (from.kind === TK.Int)
      return to.kind === TK.Int
        ? this.lo(a) >= to.lo && this.hi(a) <= to.hi
        : to.kind === TK.I64 || (to.kind === TK.U64 && this.lo(a) >= 0);
    const known = this.known(a, from, to);
    this.isAbsurd ||= known.kind === TK.Never;
    return ts.isSubtype(known, ts.borrowed(to)) || (!ins.checked && takes(ts, known, ts.borrowed(to), from));
  }

  /** What has the text of a literal need not be that literal. */
  private known(a: Term, from: Type, to: Type): Type {
    return this.isInterned(from) || !this.members(to).includes(this.ts.atom) ? a.d.type : this.ts.widen(a.d.type);
  }

  /** Its strings have one address for each text. */
  private isInterned(t: Type): boolean {
    return this.members(t).every(
      m => m !== this.ts.str && m.kind !== TK.Any && m.cls?.extendsClass(this.ts.str.cls!) !== (m.kind === TK.Class),
    );
  }

  private decide(ins: Ins, holds: () => boolean): void {
    const isSaid = (ins.claimed & NO_CHECK) !== 0 || !ins.checked;
    const from = ins.a!.type;
    if (!isSaid && (ins.op !== Op.Conv || from.kind <= TK.Simd)) return;
    const isSure = holds();
    if (isSure ? ins.checked : isSaid) this.edit(isSure ? Edit.Holds : Edit.MayFail);
    const isHopeless = ins.op === Op.Conv && (from.kind === TK.Fn || !canTell(this.ts, from, ins.dst!.type));
    if (!isSure && !ins.checked && isHopeless) this.edit(Edit.Wrong);
  }

  private converted(ins: Ins): Term {
    const a = this.term(ins.a!);
    const from = ins.a!.type;
    const to = ins.dst!.type;
    if (ins.wraps) return from.kind === TK.Int && to.kind === TK.Int && this.lo(a) >= to.lo && this.hi(a) <= to.hi ? a : this.fresh(to);
    if (from.kind === TK.Int && to.kind === TK.U64) this.bound(a, 0, Infinity);
    if (from.kind === TK.Int && to.kind !== TK.Int) return this.fresh(to.isWord64() || to.kind === TK.F32 ? to : from);
    if (to.kind === TK.Int && from.kind !== TK.Int) {
      if (!from.isWord64()) a.d.type = this.meet(a.d.type, to);
      return this.part(a, NUMBER, this.ts.range(-LIMIT, LIMIT));
    }
    const kept = from.kind === TK.Bool ? a.d.type : from;
    if (to.kind === TK.Box || from.kind <= TK.Simd) return to.kind === TK.Int ? a : this.fresh(this.ts.isSubtype(from, to) ? kept : to);
    const both = this.meet(a.d.type, this.ts.borrowed(to));
    a.d.type = both.kind === TK.Never ? this.ts.borrowed(to) : both;
    return a;
  }

  /** The number in the header, or -1 if there is none. */
  private stageOf(object: Term): Term {
    let t = this.stages.get(object.d);
    if (t === undefined) this.stages.set(object.d, (t = this.fresh(this.ts.range(-1, 65535))));
    return t;
  }

  private isAtStage(object: Term, stage: Term, test: ClassInfo, holds: boolean): void {
    if (holds) this.bound(stage, test.cid, test.lastCid);
    else if (this.lo(stage) >= test.cid && this.lo(stage) <= test.lastCid) this.bound(stage, test.lastCid + 1, Infinity);
    else if (this.hi(stage) >= test.cid && this.hi(stage) <= test.lastCid) this.bound(stage, -Infinity, test.cid - 1);
    if (this.lo(stage) < STAGED || this.isAbsurd) return;
    const room = this.all.p.stages!.roomIn(new Range((this.lo(stage) - STAGED) as int, (this.hi(stage) - STAGED) as int));
    object.d.type = this.meet(object.d.type, room.type!);
  }

  private tested(ins: Ins): Term {
    const t = this.fresh(this.ts.bool);
    t.d.def = ins;
    t.d.a = this.term(ins.a!);
    t.d.b = ins.b !== null ? this.term(ins.b) : ins.ty?.cls?.isPassing === true && this.depth === 0 ? this.stageOf(t.d.a) : null;
    return t;
  }

  protected result(ins: Ins): Term {
    const type = ins.dst!.type;
    switch (ins.op) {
      case Op.Mov:
        return this.term(ins.a!);
      case Op.Conv:
        return this.converted(ins);
      case Op.Load:
      case Op.Len:
      case Op.Borrow:
      case Op.MoveOut:
        return this.loaded(ins);
      case Op.Bin:
        if (ins.sub >= B.Lt)
          return ins.a!.type.kind === TK.Int || (ins.sub >= B.Eq && !ins.a!.type.isNumber()) ? this.tested(ins) : this.fresh(type);
        return type.kind === TK.Int ? this.computed(ins) : this.fresh(type);
      case Op.Is:
        return this.tested(ins);
      case Op.Un:
        return type.kind === TK.Int ? this.unary(ins) : ins.sub === B.Not ? this.tested(ins) : this.fresh(type);
      case Op.New: {
        const made = this.fresh(type);
        if (ins.a !== null) this.learn(this.term(ins.a), this.room(this.tail(made, type)), 0);
        return made;
      }
      case Op.Prim: {
        if (ins.name === "tail") return this.tail(this.term(ins.args[0]), ins.ty!);
        if (ins.name === "atLeast") this.learn(this.term(ins.args[1]), this.room(this.term(ins.args[0])), 0);
        if (ins.name === "atLeast") return this.term(ins.args[0]);
        const made = this.fresh(type);
        if (ins.name === "typedNew" || ins.name === "typedStale" || ins.name === "typedSub")
          this.setPart(made, LENGTH, this.term(ins.args[ins.name === "typedSub" ? 2 : 0]));
        if (ins.name === "typedLarger" || ins.name === "typedWider" || ins.name === "typedMoved") this.learn(this.term(ins.args[1]), this.part(made, LENGTH, this.ts.arrayLen), 0);
        if (ins.name === "typedOne") this.setPart(made, LENGTH, this.term(this.all.p.constant(this.ts.range(1, 1), 1, "")));
        if (ins.name === "fixedNew") this.learn(this.term(ins.args[0]), this.room(made), 0);
        return made;
      }
      default:
        return this.fresh(type);
    }
  }

  private computed(ins: Ins): Term {
    const t = this.arithmetic(ins, this.term(ins.a!), this.term(ins.b!));
    if (ins.held === null) return t;
    this.compared(B.Eq, t, this.term(ins.held!), true);
    return this.term(ins.held!);
  }

  private loaded(ins: Ins): Term {
    const place = ins.place!;
    const steps = place.projs.length;
    const isLength = ins.op === Op.Len;
    if (ins.held !== null && !isLength) this.isLong(this.term(ins.held!), place, steps);
    if (ins.held !== null) return this.term(ins.held!);
    if (this.isInVariable(place, steps) && isLength) this.isLong(this.content(place, steps), place, steps);
    if (this.isInVariable(place, steps) && isLength) return this.length(place, steps);
    const t = this.isInVariable(place, steps) && place.type.room === 0 && !this.copiesHeader(ins) ? this.content(place, steps) : this.fresh(ins.dst!.type);
    t.d.isGiven ||= ins.op === Op.Borrow && !this.isInVariable(place, steps) && this.isOutside(place);
    if (isLength) this.learn(t, this.length(place, steps), 0);
    else this.isLong(t, place, steps);
    this.isWithin(t, ins);
    return t;
  }

  /** What `ins` has found or made is what a later load would find. */
  private note(ins: Ins, t: Term): void {
    const dst = ins.dst!;
    const length = (): Slot => this.slot(new Place(dst, dst.type.isCell(), [], dst.type), 0, true);
    if (ins.name === "fixedNew" || (ins.op === Op.New && ins.a !== null)) length().term = this.term(ins.a ?? ins.args[0]);
    if (ins.op === Op.Zero && dst.type.kind === TK.Array) length().term = this.term(this.all.zero);
  }

  private copiesHeader(ins: Ins): boolean {
    if (ins.op !== Op.Borrow || ins.dst!.type.kind !== TK.Slice) return false;
    const { type, projs } = ins.place!;
    return type.kind === TK.Array || (type.kind === TK.Typed && type.room === 0 && !this.isInVariable(ins.place!, projs.length));
  }

  /** `view` is a copy of the header of an array, or of a typed array in the heap. */
  private copiedHeader(view: Term, length: Term, dst: Var): void {
    this.learn(this.part(view, LENGTH, this.ts.len), length, 0);
    this.learn(length, this.room(view), 0);
    this.slot(new Place(dst, false, [], dst.type), 0, true).term = length;
  }

  private unary(ins: Ins): Term {
    const t = this.fresh(ins.sub === B.Neg ? this.ts.range(-LIMIT, LIMIT) : this.ts.i32);
    if (ins.a!.type.kind !== TK.Int) return t;
    const a = this.term(ins.a!);
    const lo = this.lo(a);
    const hi = this.hi(a);
    if (ins.sub === B.Abs) return new Term(new Datum(ins.dst!.type, Math.max(lo, -hi, 0), Math.max(-lo, hi)), 0);
    if (ins.sub === B.BitNot) this.bound(t, -hi - 1, -lo - 1);
    if (ins.sub !== B.ToInt32 || (lo >= -2147483648 && hi <= 2147483647)) return ins.sub === B.ToInt32 ? a : t;
    t.d.def = ins;
    t.d.a = a;
    return t;
  }

  /** The variable has what the load would find if the collector is right, and at any rate something that it could find. */
  private isHeld(ins: Ins): boolean {
    const t = this.term(ins.held!);
    const type = ins.dst!.type;
    if (!this.allFit) return false;
    if (type.kind === TK.Int ? this.lo(t) < type.lo || this.hi(t) > type.hi : ins.held!.type !== type) return false;
    if (ins.op === Op.Bin) {
      const first = ins.dst!.defs === 1 && this.isStable(ins.held, ins.dst!) ? ins.held!.def : null;
      if (first?.op !== Op.Bin || first!.sub !== ins.sub || !this.isStable(first!.a, ins.held!) || !this.isStable(first!.b, ins.held!))
        return false;
      return this.isSame(this.term(first!.a!), this.term(ins.a!)) && this.isSame(this.term(first!.b!), this.term(ins.b!));
    }
    const place = ins.place!;
    const steps = place.projs.length;
    if (ins.op === Op.Load) return this.isSame(t, this.content(place, steps));
    return this.isSame(t, this.seen(place, steps)) || (this.isValue(place, steps) && this.isSame(t, this.length(place, steps)));
  }

  private copy(of: Var): void {
    if (of.kind !== VK.Const) return this.edit(Edit.CopyVariable, of.id);
    if (of.type.kind === TK.Int) return this.edit(Edit.CopyNumber, of.num);
    const b = this.fn.blocks.findIndex(each => each.ins.some(ins => ins.a === of));
    this.edit(Edit.CopyOperand, b * 2 ** 24 + this.fn.blocks[b].ins.findIndex(ins => ins.a === of));
  }

  private sign(ins: Ins, a: Term, b: Term): void {
    if ((ins.negates || ins.sub >= B.Mul) && dropsSign(ins, this.lo(a), this.hi(a), this.lo(b), this.hi(b))) this.edit(Edit.DropsSign);
  }

  private define(ins: Ins): void {
    const dst = ins.dst!;
    const type = dst.type;
    const place = ins.place;
    const steps = place?.projs.length ?? 0;
    const divides = ins.sub === B.Mod || ins.sub === B.IDiv || ins.sub === B.FloorDiv;
    const isInteger = (ins.op === Op.Bin || ins.op === Op.Un) && type.kind === TK.Int;
    if (ins.held !== null && !this.isHeld(ins)) {
      ins.held = null;
      this.reloaded.add(ins);
      for (const e of this.reached.values()) e.isDirty = true;
    }
    if (ins.op === Op.Conv) this.decide(ins, () => this.converts(ins, this.term(ins.a!)));
    if (isInteger && divides) this.decide(ins, () => this.lo(this.term(ins.b!)) > 0 || this.hi(this.term(ins.b!)) < 0);
    const isEnough =
      ins.name === "atLeast" && ins.claimed !== 0 && this.gap(this.term(ins.args[1]), this.room(this.term(ins.args[0]))) <= 0;
    const moved = ins.op === Op.Mov && type.kind === TK.Array ? this.length(new Place(ins.a!, false, [], type), 0) : null;
    const header = this.copiesHeader(ins) ? this.length(place!, steps) : null;
    const t = this.result(ins);
    if (isInteger && ins.b !== null && !ins.dropsSign) this.sign(ins, this.term(ins.a!), this.term(ins.b));
    if (isInteger && ins.sub <= B.Mul && ins.op === Op.Bin) this.decide(ins, () => this.lo(t) > -LIMIT && this.hi(t) < LIMIT);
    const mustFit = isInteger || (ins.op === Op.Mov && type.kind === TK.Int && !this.ts.isSubtype(ins.a!.type, type));
    if (mustFit && !this.isAbsurd && (Math.max(this.lo(t), -LIMIT) < type.lo || Math.min(this.hi(t), LIMIT) > type.hi))
      this.edit(Edit.Wrong);
    if (ins.op === Op.Len) this.isUsual(t, ins);
    if (ins.op === Op.Load || ins.op === Op.Len) this.slot(place!, steps, ins.op === Op.Len).term = t;
    if (ins.op === Op.MoveOut) this.written(place!);
    if (ins.op === Op.Conv && type.kind === TK.Box) this.all.eachOwner(ins, id => this.forget(s => s.way.owners.includes(id)));
    if (type.kind >= TK.Struct || dst.addressed)
      this.forget(s => (dst.defs === 1 && this.order.isSetOnce(dst) ? s.root === dst : this.mayBeIn(s, dst)), dst);
    if (type.kind === TK.Int) this.bound(t, type.lo, type.hi);
    if (ins.op === Op.Conv && t.d.b !== null && t.d.def!.sub === B.Sub) this.learn(t.d.b, t.d.a!, -t.d.lo);
    this.set(dst, t);
    this.note(ins, t);
    if (moved !== null) this.slot(new Place(dst, false, [], type), 0, true).term = moved;
    if (header !== null) this.copiedHeader(t, header, dst);
    if (isEnough) this.edit(Edit.CopyArgument);
    if (ins.held !== null) this.copy(ins.held!);
    if (this.reloaded.has(ins)) this.edit(Edit.Reload);
  }

  /** `size` goes into the field that says how long the tail is, in the classes that have one. */
  private sizes(object: Term, length: Field, size: Term): void {
    const hasTail = (m: Type): boolean => this.all.tailed.some(c => c.tailLength === length && c.extendsClass(m.cls!));
    if (this.members(object.d.type).some(hasTail) && this.gap(size, this.roomFor(object, length)) > 0) this.edit(Edit.Wrong);
  }

  private store(ins: Ins): void {
    const place = ins.place!;
    const steps = place.projs.length;
    const t = this.term(ins.a!);
    const kind = place.type.kind;
    const hasHeader =
      kind === TK.Array || ((kind === TK.Typed || kind === TK.Slice) && place.type.room === 0 && !this.isInVariable(place, steps));
    const length = hasHeader ? this.seen(new Place(ins.a!, false, [], place.type), 0) : null;
    if (this.measures(place, steps)) this.sizes(this.term(place.base), place.projs[0].field!, t);
    this.slot(place, steps, false).isGone = true;
    this.written(place);
    this.all.eachOwner(ins, id => this.forget(s => s.way.owners.includes(id)));
    if (place.isVar() && place.base.kind !== VK.Global) this.set(place.base, t);
    else this.slot(place, steps, false).term = t;
    if (length !== null) this.slot(place, steps, true).term = length;
  }

  private step(ins: Ins): void {
    this.allFit = true;
    if (ins.dropsSign) this.edit(Edit.DropsSign);
    if (ins.isSatisfied) this.edit(Edit.IsSatisfied);
    if (ins.op === Op.Prim && ins.name === "typedSub") this.edit(Edit.IsWithin, +this.isPartOfIt(ins));
    if (ins.place !== null) this.indices(ins);
    if (ins.op === Op.Store || ins.op === Op.MoveIn) this.store(ins);
    if (ins.op === Op.Suspend)
      this.forget(s => s.way.owners.length > 0 || (!s.way.isLocal && (s.way.keys.length + s.way.arrays.length > 0 || this.isAtHand(s))));
    if (ins.op === Op.Prim && !this.isGuarded(ins)) this.edit(Edit.Wrong);
    if (ins.op >= Op.New ? ins.op !== Op.Prim || !this.all.p.pure.has(ins.name) : ins.dst?.type.has(TK.Box) === true) this.stages.clear();
    if (ins.op === Op.Prim) this.primitive(ins);
    if (ins.op >= Op.Call && ins.op <= Op.CallValue) this.after(this.all.writesBehind(ins));
    if (ins.op === Op.Call && ins.fn!.isCtor) {
      const size = this.all.sizeGivenTo(ins.fn!);
      if (size !== null) this.sizes(this.term(ins.args[0]), size.field, this.term(ins.args[size.index]));
      const self = this.term(ins.args[0]).d;
      this.giveNames();
      this.forget(s => s.object === self || (ins.args[0].type.kind === TK.Ref && (s.way.inStruct || this.isAtHand(s))));
    }
    if (ins.dst !== null) this.define(ins);
    if (ins.a?.zeroed === true) this.written(new Place(ins.a, false, [], ins.a.type));
    for (const v of ins.args) if (v.zeroed) this.written(new Place(v, false, [], v.type));
    if (ins.throws && ins.handler !== null) this.flow(ins.handler, () => {});
    if (ins.ghost !== null) this.set(ins.ghost!, this.named(this.said.origins.get(ins.ghost!)!));
  }

  // ── from block to block ──

  private assume(test: Term, holds: boolean, isUsual: boolean = false): void {
    const def = test.d.def;
    const a = test.d.a;
    if (test.d.type === (holds ? this.ts.no : this.ts.yes)) this.isAbsurd = true;
    if (def === null || a === null) return;
    if (def.op === Op.Un) return this.assume(a, !holds, isUsual);
    if (isUsual) for (const d of [a.d, (test.d.b ?? a).d]) this.bound(new Term(d, 0), d.usual, Infinity);
    if (def.op === Op.Bin && def.a!.type.kind === TK.Int) return this.compared(def.sub, a, test.d.b!, holds);
    this.save(a.d);
    if (def.op === Op.Bin) {
      const b = test.d.b!.d;
      this.save(b);
      if (holds === (def.sub === B.Eq)) b.type = a.d.type = this.meet(a.d.type, b.type);
      else if (b.type.isSingleton() && (b.type.kind <= TK.Bool || this.isInterned(this.ts.union2(def.a!.type, def.b!.type))))
        a.d.type = this.without(a.d.type, b.type);
    } else if (def.a!.type.kind === TK.Int && def.ty!.kind === TK.Int) {
      if (holds) this.bound(a, def.ty!.lo, def.ty!.hi);
      else if (this.lo(a) >= def.ty!.lo && this.hi(a) <= def.ty!.hi) this.isAbsurd = true;
    } else if (test.d.b !== null) {
      this.isAtStage(a, test.d.b, def.ty!.cls!, holds);
    } else if (holds || def.name !== "exact") {
      a.d.type = holds ? this.meet(a.d.type, this.ts.remaining(def.ty!)) : this.without(a.d.type, this.lasting(def.ty!));
    }
  }

  /** A stage passes, and a cell that is cleared forgets its last one. */
  private lasting(t: Type): Type {
    return this.ts.filter(t, m => m.cls?.isStage !== true);
  }

  private witness(v: Var): Term {
    return this.isConstant(v) ? this.named(this.said.origins.get(v)!) : this.term(v);
  }

  /** What has to be compared for each thing that the next block takes for granted. Null if it is known since the start of this one. */
  private readonly asked: (Term | null)[] = [];

  private askPairs(wanted: Difference[], known: Difference[], isExact: boolean): void {
    const seek = new Seeker();
    for (const d of wanted) {
      const isAsMuch = (e: Difference): boolean => e.a === d.a && e.b === d.b && (isExact ? e.c === d.c : e.c <= d.c);
      const isOld = !this.isSetHere(d.a) && !this.isSetHere(d.b) && seek.finds(known, isAsMuch);
      this.asked.push(isOld ? null : this.witness(d.a));
      this.asked.push(isOld ? null : this.witness(d.b));
    }
  }

  private join<K>(into: Map<K, Type>, isNew: boolean, keys: K[], typeOf: (key: K) => Type | null): boolean {
    if ((isNew ? keys.length : into.size) === 0) return false;
    let changed = false;
    for (const key of isNew ? keys.slice() : [...into.keys()]) {
      const t = typeOf(key);
      const both = t === null || isNew ? t : this.ts.union2(into.get(key)!, t);
      changed ||= both !== into.get(key);
      if (both === null) into.delete(key);
      else into.set(key, both);
    }
    return changed;
  }

  private passTypes(to: Entry, isNew: boolean, order: int): boolean {
    const mine = this.entry!;
    const vars: int[] = isNew ? [...mine.types.keys(), ...mine.stages.keys()] : [];
    if (isNew) for (const v of this.touched) if (this.narrowed.has(v.id)) vars.push(v.id);
    const ofVariable = (id: int): Type | null => {
      const t = (this.now[id] ?? this.atStart[id])?.d.type ?? mine.types.get(id) ?? null;
      return t === this.ts.borrowed(this.fn.vars[id].type) || this.said.last[id] < order ? null : t;
    };
    const ofContent = (name: int): Type | null => {
      const slot = this.slotAt(name);
      const held = slot?.held ?? null;
      const t = slot?.term?.d.type ?? (held === null ? null : held.kind === VK.Const ? held.type : (this.atStart[held.id]?.d.type ?? null));
      return t === this.ts.borrowed(this.looked.get(name)!.type) ? null : t;
    };
    const ofStage = (id: int): Type | null => {
      const object = this.now[id] ?? this.atStart[id];
      const t = object === null ? undefined : this.stages.get(object.d);
      return t === undefined || this.lo(t) < STAGED || this.said.last[id] < order ? null : this.ts.range(this.lo(t), this.hi(t));
    };
    const moved = this.join<int>(to.stages, isNew, this.stages.size === 0 ? [] : vars, ofStage);
    const changed = this.join<int>(to.types, isNew, vars, ofVariable) || moved;
    return this.join<int>(to.contents, isNew, isNew ? this.lookedAt.filter(name => this.slotAt(name) !== null) : [], ofContent) || changed;
  }

  private isMoved(p: Place): boolean {
    return this.isSetHere(p.base) || p.projs.some(step => step.index !== null && this.isSetHere(step.index));
  }

  /** What the last `flow` has shown to hold, and has not been known since the start of the block. */
  private readonly shown: Shown[] = [];

  private shows(holds: boolean, a: Term, b: Term | null, c: number, d: number): boolean {
    if (holds) this.shown.push(new Shown(a, b, c, d));
    return holds;
  }

  /** False if nothing goes that way. */
  private flow(to: Block, assume: () => void): boolean {
    const known = this.reached.get(to);
    const mine = this.entry!.said;
    const e = known ?? new Entry(this.said.starts.get(to) ?? this.all.nothingKnown());
    const s = e.said;
    if (known === undefined && !this.said.starts.has(to)) s.assign(mine);
    const asked = this.asked, claims = new Seeker(), ranges = new Seeker();
    asked.length = this.shown.length = 0;
    for (const h of s.held) {
      const isClaimed = (o: Claim): boolean => o.cell === h.cell && o.v === h.v && !(o.slot.twin ?? o.slot).isGone;
      if (!this.isSetHere(h.v) && !this.isMoved(h.cell.place) && claims.finds(this.claims, isClaimed)) asked.push(null, null, null);
      else asked.push(...this.span(h.cell, h.v), this.witness(h.v));
    }
    const firstRange = asked.length;
    for (const r of s.ranges) {
      const isOld = !this.isSetHere(r.v) && ranges.finds(mine.ranges, o => o.v === r.v && o.lo >= r.lo && o.hi <= r.hi);
      asked.push(isOld ? null : this.witness(r.v));
    }
    const firstBelow = asked.length;
    this.askPairs(s.below, mine.below, false);
    const firstAlias = asked.length;
    this.askPairs(s.aliases, mine.aliases, true);
    this.suppose();
    assume();
    const isOpen = !this.isAbsurd;
    if (isOpen) {
      const holds = (at: int, test: (first: Term) => boolean): boolean => asked[at] === null || test(asked[at]!);
      const isBelow = (a: Term, b: Term, c: number): boolean => this.shows(this.gap(a, b) <= c, a, b, c, 0);
      const changes = [
        this.passTypes(e, known === undefined, to.order),
        keepIf(s.held, (h, i) => holds(i * 3, t => this.isBetween(t, asked[i * 3 + 2]!, asked[i * 3 + 1]!))),
        keepIf(s.ranges, (r, i) => holds(firstRange + i, t => this.shows(this.lo(t) >= r.lo && this.hi(t) <= r.hi, t, null, r.lo, r.hi))),
        keepIf(s.below, (d, i) => holds(firstBelow + i * 2, t => isBelow(t, asked[firstBelow + i * 2 + 1]!, d.c))),
        keepIf(s.aliases, (d, i) => holds(firstAlias + i * 2, t => this.isSame(t, shifted(asked[firstAlias + i * 2 + 1]!, d.c)))),
      ];
      e.isDirty ||= e.isCarried || changes.includes(true);
      e.isCarried = false;
      this.reached.set(to, e);
    }
    this.retract();
    return isOpen;
  }

  private walk(first: Block): void {
    this.begin(first);
    for (let b: Block | null = first; b !== null; ) b = this.goThrough(b);
  }

  private turnTo(b: Block): Entry {
    const entry = (this.entry = this.reached.get(b)!);
    this.block = b;
    this.isChanged = entry.isDirty = false;
    entry.edits.length = 0;
    this.constants.length = 0;
    for (const r of entry.said.ranges) if (this.isConstant(r.v)) this.constants.push(r.v);
    for (const d of entry.said.below) {
      if (this.isConstant(d.a)) this.constants.push(d.a);
      if (this.isConstant(d.b)) this.constants.push(d.b);
    }
    this.noteMentions(entry.said);
    return entry;
  }

  /** How many blocks the walk has gone through, and how many of `touched` are from before this one. */
  private gone = 0;
  private settled = 0;

  private canGoOn(to: Block): boolean {
    return (this.gone < LONGEST || !this.said.starts.has(to)) && this.order.hasOneWayIn(to);
  }

  /** Right after `flow` has found the way open. What variables have now is what they have at the start of `to`. */
  private goOn(to: Block, assume: () => void): Block {
    assume();
    for (const s of this.shown) {
      if (s.b === null) this.bound(s.a, s.c, s.d);
      else this.grant(s.a, s.b, s.c);
    }
    const isStale = (c: Claim): boolean => (c.slot.twin ?? c.slot).term === null && (this.isSetHere(c.v) || this.isMoved(c.cell.place));
    for (const c of this.claims) if (isStale(c)) this.drop(c.slot.twin ?? c.slot);
    keepIf(this.claims, c => !(c.slot.twin ?? c.slot).isGone && !this.isSetHere(c.v) && !this.isMoved(c.cell.place));
    for (const g of this.entered) if (this.now[g.id] === null && this.isSetHere(g)) this.atStart[g.id] = null;
    for (; this.settled < this.touched.length; this.settled++) {
      const v = this.touched[this.settled], now = this.now[v.id];
      if (now !== null) this.atStart[v.id] = this.isConstant(v) ? null : now;
      this.now[v.id] = null;
    }
    this.gone++;
    const entry = this.turnTo(to), claims = new Seeker();
    entry.isCarried = true;
    for (const h of entry.said.held) if (!claims.finds(this.claims, o => o.cell === h.cell && o.v === h.v)) this.holds(h.cell, h.v);
    return to;
  }

  private begin(b: Block): void {
    for (const v of this.touched) this.atStart[v.id] = this.now[v.id] = null;
    this.touched.length = this.entered.length = this.gone = this.settled = 0;
    for (const s of this.made) this.slots[s.name] = null;
    this.made.length = this.unnamed.length = 0;
    this.hidden.clear();
    this.open.length = 0;
    this.claims.length = 0;
    this.literals = this.fresh(this.ts.never);
    this.walks++;
    this.data = 0;
    this.isAbsurd = false;
    const entry = this.turnTo(b);
    this.stages.clear();
    for (const [id, t] of entry.stages) this.bound(this.stageOf(this.entryOf(this.fn.vars[id])), t.lo, t.hi);
    const size = this.all.sizeGivenTo(this.fn);
    if (size !== null) this.learn(this.entryOf(this.fn.params[size.index]), this.roomFor(this.entryOf(this.fn.params[0]), size.field), 0);
    for (const h of entry.said.held) this.holds(h.cell, h.v);
    for (const name of entry.contents.keys()) this.slot(this.looked.get(name)!, this.looked.get(name)!.projs.length, false);
  }

  /** The block with which it goes on. */
  private goThrough(b: Block): Block | null {
    for (this.at = 0; this.at < b.ins.length; this.at++) {
      this.step(b.ins[this.at]);
      if (!this.isAbsurd) continue;
      this.edit(Edit.Cut);
      return null;
    }
    const end = b.ins[--this.at];
    if (end.impossible && !this.neverReturns(b.ins.at(-2))) this.edit(Edit.MayFail);
    if (end.op === Op.Jmp) return this.way(end.to!, -1, () => {}) && this.canGoOn(end.to!) ? this.goOn(end.to!, () => {}) : null;
    if (end.op === Op.Br) return this.branch(end);
    if (end.op !== Op.Switch) return null;
    const on = this.term(end.a!);
    for (let i = 0; i < end.cases.length; i++) this.way(end.targets[i], i, () => this.bound(on, end.cases[i], end.cases[i]));
    this.way(end.other!, -2, () => {});
    return null;
  }

  /** Where the prover does not say that nothing goes, a trap stays. */
  private way(to: Block, which: int, assume: () => void): boolean {
    const isOpen = this.flow(to, assume);
    if (!isOpen && this.said.starts.has(to)) this.edit(Edit.Nowhere, which);
    return isOpen;
  }

  private neverReturns(call: Ins | undefined): boolean {
    if (call === undefined || call.op === Op.Prim) return call?.impossible === true;
    return call.op >= Op.Call && call.op <= Op.CallValue && this.all.reach.targets(call).every(t => t.ret!.kind === TK.Never);
  }

  /** So the start of the block says. */
  private holds(c: Cell, v: Var): void {
    if (!c.isLength && c.place.deref && !c.place.base.type.has(TK.Ref) && !this.measures(c.place, c.steps)) {
      const inObject = this.slotInObject(c.place, c.steps);
      inObject.held = v;
      return void this.claims.push(new Claim(inObject, c, v));
    }
    const slot = this.slot(c.place, c.steps, c.isLength);
    const type = c.isLength || this.typeAt(c.place, c.steps).kind === TK.Int ? undefined : slot.term?.d.type;
    const isValue = c.isLength && this.isValue(c.place, c.steps);
    const room = isValue ? this.room(this.content(c.place, c.steps)) : this.roomAt(c.place, c.steps, c.isLength, false);
    if (room !== null) this.learn(this.entryOf(v), isValue && c.isExact ? this.length(c.place, c.steps) : room, 0);
    if (room !== null && (isValue || v.isGhost)) this.learn(isValue ? this.length(c.place, c.steps) : room, this.entryOf(v), 0);
    if (type !== undefined) this.entryOf(v).d.type = this.meet(this.entryOf(v).d.type, type);
    this.claims.push(new Claim(slot, c, v));
    if (room !== null && v.isGhost) return;
    slot.held = v;
    slot.term = null;
  }

  private isNever(test: Term, holds: boolean): boolean {
    this.suppose();
    this.assume(test, holds, true);
    const isAbsurd = this.isAbsurd;
    this.retract();
    return isAbsurd;
  }

  /** 1 or 0 if the type says how the test ends, or else -1. */
  private outcome(test: Term): int {
    const def = test.d.def;
    if (def?.op === Op.Un) return [-1, 1, 0][this.outcome(test.d.a!) + 1];
    if (def?.op !== Op.Is || def!.name !== "" || def!.a!.type.kind <= TK.Simd) return -1;
    const known = this.known(test.d.a!, def!.a!.type, def!.ty!);
    if (known.kind === TK.Never || this.ts.remaining(def!.ty!) !== def!.ty) return -1;
    return this.ts.isSubtype(known, def!.ty!) ? 1 : this.meet(known, def!.ty!).kind === TK.Never ? 0 : -1;
  }

  /** A test whose result is known if the collector is right can be left out. Then nothing is learned from it. */
  private branch(end: Ins): Block | null {
    const test = this.term(end.a!);
    const outcome = this.outcome(test);
    if (outcome >= 0) {
      const only = outcome === 1 ? end.to! : end.other!, isOpen = this.flow(only, () => {});
      this.edit(Edit.Goes, outcome - 2);
      return isOpen && this.canGoOn(only) ? this.goOn(only, () => {}) : null;
    }
    const holds = end.goes === end.to;
    const isLeftOut = end.goes !== null && this.isNever(test, !holds);
    const assume = (yes: boolean): void => (isLeftOut ? void (this.isAbsurd ||= yes !== holds) : this.assume(test, yes));
    const go = (yes: boolean): boolean => this.way(yes ? end.to! : end.other!, yes ? -1 : -2, () => assume(yes));
    const last = this.canGoOn(end.to!) && (!end.to!.cold || end.other!.cold || !this.canGoOn(end.other!));
    const next = last ? end.to! : end.other!;
    const isFirstOpen = go(!last), isLastOpen = go(last);
    if (end.goes !== null) this.edit((holds === last ? isFirstOpen : isLastOpen) ? Edit.MayFail : Edit.Goes, holds ? -1 : -2);
    return isLastOpen && this.canGoOn(next) ? this.goOn(next, () => assume(last)) : null;
  }

  /** Whose types are worth following. */
  private findNarrowed(): void {
    for (const b of this.fn.blocks.toReversed()) {
      for (const ins of b.ins.toReversed()) {
        const lends = (ins.op === Op.Addr || ins.op === Op.Borrow) && !ins.place!.deref && ins.place!.base.kind !== VK.Global;
        if (lends) this.lent.add(ins.place!.base.id);
        if (lends && ins.dst!.type.has(TK.Ref) && this.isExposed.add(ins.place!.base.id)) this.exposed.push(ins.place!.base);
        const isWanted = ins.dst !== null && this.narrowed.has(ins.dst.id);
        if (ins.op === Op.Is && ins.a!.kind < VK.Global) this.narrowed.add(ins.a!.id);
        const narrows = ins.op === Op.Conv && ins.a!.type.kind !== TK.Int && !this.ts.isSubtype(ins.a!.type, ins.dst!.type);
        if ((narrows || (isWanted && (ins.op === Op.Mov || ins.op === Op.Conv))) && ins.a!.kind < VK.Global) this.narrowed.add(ins.a!.id);
        if (isWanted && ins.held !== null && ins.held!.kind < VK.Global) this.narrowed.add(ins.held!.id);
        const place = isWanted ? ins.place : null;
        if (place === null || !this.isInVariable(place, place.projs.length)) continue;
        if (place.isVar() && place.base.kind !== VK.Global) this.narrowed.add(place.base.id);
        else this.looked.set(place.projs.reduce<int>((name, s) => this.further(name, s), this.from(VALUE, place.base)), place);
      }
    }
  }

  /** For `apply`. */
  run(): number[] {
    for (let i = 0; i < this.said.last.length; i++) this.atStart.push(null);
    for (let i = 0; i < this.said.last.length; i++) this.now.push(null);
    this.findNarrowed();
    this.findNarrowed();
    this.lookedAt = [...this.looked.keys()];
    this.reached.set(this.block, new Entry(this.all.nothingKnown()));
    for (let again = true; again;) {
      again = false;
      for (const b of this.fn.blocks) {
        if (this.reached.get(b)?.isDirty !== true) continue;
        this.walk(b);
        again = true;
      }
    }
    for (const place of this.studied) place.ways = null;
    const edits: number[] = [];
    for (let i = 0; i < this.fn.blocks.length; i++) {
      const mine = this.reached.get(this.fn.blocks[i])?.edits;
      if (mine?.length !== 0) edits.push(Edit.Block, i, mine === undefined ? 0 : 1);
      if (mine !== undefined) edits.push(...mine);
    }
    return edits;
  }
}

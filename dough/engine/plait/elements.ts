"use dough";
// Elements of arrays and strings.
import { EMPTY, heldAsInt32, isAtom, isInParts, isInside, isInt32, isSameWord, Narrow, placeOf, settle, unitsOf, Wide } from "dough";
import { DataViewObject } from "../builtins/data-view.ts";
import * as E from "../index.ts";
import { Cache, Elem, JSArray, JSObject, realm } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { Adding, K, Type } from "./cases.ts";
import { views } from "./chance.ts";
import { disturbs, fits, g, Heap, MOST_SETTLED, N, Rep, STAYS } from "./graph.ts";
import { Among } from "./natives.ts";
import { FOLLOWS, Holder, Seen, typedAs, WHICHEVER, Why } from "./notes.ts";
import { isRound, LONG_TEXT, MOST } from "./numbers.ts";
import { fieldOf } from "./fields.ts";
import { Case, How } from "./places.ts";
import { Stages } from "./stages.ts";
import { Fact, Marked, MOST_SHAPES } from "./state.ts";
import { hasStayed, LONGEST_TABLE, noteWritten, TABLE } from "./tables.ts";

const DOUBLES = 11;
const NAMED = 12;
const BYTES = 13;
const OTHER = 14;
const GROUP = 15;
const IN_SERIES = 16;
const WRITTEN_OUT = 17;
const writesNothing = (op: int): boolean =>
  (op >= K.AsInt && op <= K.FloorAsInt) || (op >= K.JLt && op <= K.EqAsReal) || (op >= K.New2 && op <= K.With16) ||
  op === K.GetAt || op === K.Leave || op === K.Table || op >= N.Constant;
const USUAL = 254;
const MANY = 255;
const MOST_MISSES = 3;

/** The first may be a heading, or left out. */
function likelyAt(list: JSArray, i: i32): JS | Empty {
  const at = g.sample[i], all = list.elems;
  if (heldAsInt32(at) && isInside(at, all.length)) return all[at];
  return !g.isConstant(i) && all.length > 2 && all[1] instanceof E.JSObject && !(all[0] instanceof E.JSObject) ? all[1] : all[0];
}
const MOST_HOLDERS = 4;
const EITHER = Seen.Array | Seen.Text;

const isUsualKind = (typed: int): boolean => (typed & 15) >= 1 && (typed & 15) <= Elem.F64 + 1 && typed !== Elem.F16 + 1;
const sortFor = (it: Holder): int => (it.typed === 0 ? Seen.Array : Seen.Typed);

function doubleNear(list: JS | Empty, at: int): number {
  for (let i = Math.max(at - 16, 0); list instanceof JSArray && i < at + 16 && i < list.elems.length; i++) {
    const v = list.elems[i];
    if (typeof v === "number" && !isInt32(v)) return v;
  }
  return 0.37;
}

function isOftenRound(view: JS | Empty): boolean {
  let round = 0;
  for (let k = 0; k < 16 && view instanceof E.TypedArray; k++) {
    const v = view.at(Math.floor((k * view.length) / 16) + (k & 1));
    if (typeof v === "number" && isRound(v)) round++;
  }
  return round > 1;
}

const lengthOf = (list: JSArray): int => (list.hasBeenShifted ? list.sparseLength : list.elems.length);

let widths = 0;

/** No other block has its bytes. */
const isAlone = (block: E.Block): boolean => !block.isShared && !block.isForeign;

export abstract class Elements extends Stages {
  /** If there have been several here: those of them that it may be. */
  private holdersOf(o: i32, k: int): Holder[] {
    const [notes, seen, known] = [this.frame.notes, g.sample[o], this.shapesOf(o)];
    if (g.rep[o] !== Rep.Value || g.isConstant(o) || E.epochs.indexedProtos || this.has(Why.Bounds) || notes.timesAt(this.pc) > 2 * MOST_HOLDERS || this.kinOf(o, k) !== 0) return [];
    if (seen instanceof JSArray || seen instanceof E.TypedArray) notes.noteHolder(this.pc, seen);
    const met = notes.holders.get(this.pc), all = met?.left.filter(it => this.mayBe(o, it.typed === 0 ? Type.Array : Type.Typed)) ?? [];
    const isVaried = this.lessonHere === 255 || (all.length > 1 && (notes.timesAt(this.pc) > 0 || known !== null));
    if (!isVaried || (met?.count ?? 0) > MOST_HOLDERS || !this.mayBe(o, Type.Loose)) return [];
    if ((this.likely(o, k) & ~(Seen.Array | Seen.Typed | Seen.Nullish)) !== 0 || all.some(it => it.typed !== 0 && !isUsualKind(it.typed))) return [];
    return known === null ? all.slice() : known.every(shape => all.some(it => it.shape === shape)) ? all.filter(it => known.includes(it.shape)) : [];
  }

  private forEach(o: i32, holders: Holder[], isRead: boolean, visit: (it: Holder) => i32): i32 {
    let [ways, result] = [0, 0];
    const one = (which: Case): void => {
      const n = visit(holders.find(it => it.shape === which.shape)!);
      if (isRead) this.set(1, n);
      this.settle();
      if (this.block >= 0) ways = this.give(n, ways);
    };
    this.eachCase(o, null, holders.map(it => new Case(it.shape, How.Own, 0, undefined)), one, () => void (result = this.take(ways)));
    return result;
  }

  /** `Seen.Array` or `Doubles`, if that goes by what has been packed. Else 0. */
  private kinOf(o: i32, k: int): int {
    const [notes, seen, pc] = [this.frame.notes, g.sample[o], this.pc];
    if (!E.kin.hasPacked || g.rep[o] !== Rep.Value || notes.timesAt(pc) > MOST_MISSES || (this.likely(o, k) & ~(Seen.Array | Seen.Doubles | Seen.Nullish)) !== 0) return 0;
    const mayBePacked = !notes.wantsValues.has(pc) && this.mayBe(o, Type.Doubles);
    if (!E.isKin(seen)) {
      if (!notes.packs.has(pc) || !this.mayBe(o, Type.Array)) return 0;
      if (!mayBePacked || seen instanceof JSArray) return Seen.Array;
      return (this.it.kin = -1), Seen.Doubles;
    }
    const isWrong = seen.hasDoubles ? !mayBePacked || E.hasLeft(seen) : mayBePacked && E.isToBePacked(seen);
    if (isWrong) (seen.hasDoubles ? this.toRelease : this.toPack).push(seen), (this.isWrong = true);
    if (E.isLoose(seen)) return 0;
    if (isWrong || !seen.hasDoubles) return this.mayBe(o, Type.Array) && (isWrong || !seen.sparse) ? Seen.Array : 0;
    return notes.packs.add(pc), Seen.Doubles;
  }

  /** `Seen.Array`, `Doubles`, `Typed` or `Text`, or else 0. */
  private sortOf(o: i32, k: int, met: int): int {
    if (this.seemsNative(o)) return Seen.Array;
    const kin = this.kinOf(o, k) || (this.isNumbered && !this.has(Why.Kind) ? this.likely(o, 0) : 0);
    if (kin === Seen.Array || kin === Seen.Doubles || kin === Seen.Typed) return kin;
    const [notes, seen] = [this.frame.notes, g.sample[o]];
    const hasChanged = met !== 0 && this.hasMissed && (seen instanceof JSArray || seen instanceof E.TypedArray);
    const isWorthATry = (met >= OTHER || hasChanged) && met !== USUAL && notes.timesAt(this.pc) === 0 && seen !== EMPTY;
    const seems = this.likely(o, isWorthATry ? 0 : k) & ~Seen.Nullish;
    const isPassing = seen instanceof JSArray && (met === 0 || met === USUAL) && !this.hasMissed && notes.timesAt(this.pc) === 0;
    const likely = isPassing && (seems & ~Seen.Array) === Seen.OtherObject ? Seen.Array : seems;
    if (notes.timesAt(this.pc) > MOST_MISSES || g.rep[o] !== Rep.Value) return 0;
    const kind = (notes.typed[this.pc] - 1) & 15;
    if (likely === (Seen.Array | Seen.Typed) && kind <= Elem.F64) this.noteVariety(o, [realm.arrayShape, realm.typedShapes[kind]].map(it => new Case(it, How.Own, 0, undefined)));
    const byMet = g.op[o] === K.NewPacked ? Seen.Doubles : met === 0 || met === USUAL ? Seen.Array : met === DOUBLES ? Seen.Doubles : met < DOUBLES || met === BYTES ? Seen.Typed : 0;
    if (isWorthATry && g.op[o] !== K.NewAny) notes.note(this.pc, k, g.constantIn(o));
    const isTold = this.shapesOf(o) !== null || isWorthATry || (likely === Seen.Typed && !this.has(Why.Kind) && isUsualKind(notes.typed[this.pc]));
    const sort = likely === 0 ? byMet : this.hasMissed && byMet !== likely && !(likely === Seen.Text && met === NAMED) && !isTold ? 0 : likely;
    const type = sort === Seen.Array ? Type.Array : sort === Seen.Doubles ? Type.Doubles : sort === Seen.Typed ? Type.Typed : Type.Text;
    return (sort === Seen.Array || sort === Seen.Doubles || sort === Seen.Typed || sort === Seen.Text) && this.mayBe(o, type) ? sort : 0;
  }

  /** And with others, or with such as are being filled */
  private meetsDoubles(o: i32, k: int): boolean {
    const [seen, likely] = [g.sample[o], this.likely(o, k) & ~Seen.Nullish];
    if (E.epochs.indexedProtos || g.rep[o] !== Rep.Value || this.frame.notes.timesAt(this.pc) > MOST_MISSES || !this.mayBe(o, Type.Array)) return false;
    const has = (likely & Seen.Doubles) !== 0 || (seen instanceof E.DoubleArray && seen.hasDoubles) || g.op[o] === K.NewPacked;
    return has && (likely & ~(Seen.Array | Seen.Doubles | Seen.OtherObject)) === 0;
  }

  /** As `Jottings.typed` has it. */
  elementsOf(o: i32, met: int): int {
    const [seen, noted, shape, known] = [g.sample[o], this.frame.notes.typed[this.pc], this.shapeOf(o), this.recall(Fact.Typed, o, 0, 0)];
    if (known !== 0) return (noted & 15) === (this.found(known) & 15) ? noted | this.found(known) : this.found(known);
    const its = seen instanceof E.TypedArray ? typedAs(seen, g.op[o] !== K.CallNative) : met === BYTES ? Elem.U8 + 17 : met < DOUBLES ? met : 0;
    const byShape = shape === null || its !== 0 ? -1 : realm.typedShapes.indexOf(shape);
    if (seen instanceof E.TypedArray && g.op[o] === K.Take) this.frame.notes.views.set(this.unit(this.op === E.Op.GetElem ? 2 : 1), its);
    const whole = byShape >= 0 ? byShape + 1 : g.op[o] === K.NewAny ? its - 16 : 0;
    if (whole > 0 && (noted || met || this.frame.notes.views.get(this.unit(this.op === E.Op.GetElem ? 2 : 1))) === whole && isUsualKind(whole)) return whole;
    const kind = g.isConstant(o) ? its : byShape >= 0 ? (byShape + 17) | (noted === WHICHEVER ? 0 : noted & FOLLOWS) : noted === 0 || noted === its ? its : its === 0 ? noted : (noted & 15) === (its & 15) ? noted | its | 16 : WHICHEVER;
    return isUsualKind(kind) ? kind : 0;
  }

  /** The same, by what it is now */
  kindOfTyped(o: i32): int {
    const kind = typedAs(g.sample[o] as E.TypedArray, g.isConstant(o));
    return isUsualKind(kind) ? kind : 0;
  }

  private thisBlock(block: E.Block): i32 {
    const [n, size, all] = [this.constant(block), block.bytes.length, this.it.blocks];
    if (all.includes(block) || all.length === MOST_SETTLED || block.hasMoved || !block.staysIfPinned() || size > E.MOST_QUICK || !settle(0, block.bytes)) return n;
    this.relies = block.isCountedOn = true;
    [g.unit[8 * n + 5], g.unit[8 * n + 6], g.unit[8 * n + 7]] = [all.push(block), size & 0xffff, size >>> 16];
    return n;
  }

  private blockOf(o: i32, typed: int): i32 {
    const kind = (typed - 1) & 15;
    if (g.isConstant(o)) return this.thisBlock((g.sample[o] as E.TypedArray).block);
    const isTyped = typed <= 16 ? 0 : this.as(o, Type.Typed, K.AsTyped);
    const n = typed <= 16 ? this.compute(K.WholeInt8 + kind - (kind > Elem.F16 ? 1 : 0), Rep.Part, o) : this.compute(K.BlockOf, Rep.Part, o, 0, Heap.Nothing, Why.Kind, kind);
    this.narrow(o, Seen.Typed);
    this.note(Fact.Typed, o, 0, 0, typed);
    return this.guarded(n, isTyped);
  }

  /** What reads or writes an element gets a number that tells what it has seen from most others. See `keepApart`. */
  private marked(n: i32, o: i32): i32 {
    const [seen, notes] = [g.sample[o], this.frame.notes];
    if (this.loop < 0 || n !== g.count - 1) return n;
    const place = seen instanceof JSArray ? placeOf(seen) : seen instanceof E.TypedArray && isAlone(seen.block) ? placeOf(seen.block) : -1;
    if (place >= 0) g.unit[8 * n + 6] = (1 + (place % 65521)) & 0xffff;
    this.overlaps ||= notes.hasBeenEarly(this.pc, K.AreApart) || notes.hasBeenEarly(this.pc, K.AreTwo);
    return n;
  }

  private changeOne(o: i32, i: i32, sort: int, value: i32, wasBare: boolean): void {
    this.storesElement = true;
    this.changeElement(o, i, sort, value, wasBare);
    this.storesElement = false;
  }

  /** After `blockOf`. */
  private placeIn(o: i32, typed: int, i: i32): i32 {
    if (typed <= 16) return i;
    const [shift, isTyped] = [[0, 0, 0, 1, 1, 2, 2, 1, 2, 3][(typed - 1) & 15], this.as(o, Type.Typed, K.AsTyped)];
    if ((typed & FOLLOWS) !== 0) return this.placeFrom(this.guarded(this.compute(K.StartOfPart, Rep.Int, o, 0, Heap.Nothing, Why.Kind, shift), isTyped), i, i, this.lengthNow(o, isTyped), isTyped);
    if (g.block[o] < this.loop && !(g.isConstant(o) && g.isConstant(i))) return this.placeInLasting(o, i, shift, isTyped);
    const n = this.compute(K.PlaceIn, Rep.Int, o, i, Heap.Nothing, Why.Bounds);
    g.unit[8 * n + 5] = shift;
    return this.guarded(n, isTyped);
  }

  private placeInLasting(o: i32, i: i32, shift: int, isTyped: i32): i32 {
    const seen = g.sample[o], [offset, quick] = seen instanceof E.TypedArray ? [seen.offset, seen.quick] : [0, 0];
    const [isKnown, isShort] = [g.isConstant(o), g.rep[i] === Rep.Int && g.low[i] >= 0 && g.high[i] < quick];
    const of = (op: K, x: int): i32 => this.guarded(this.compute(op, Rep.Int, o, 0, Heap.Nothing, Why.Kind, x), isTyped);
    const [start, size] = isKnown ? [this.constant((offset >>> shift) | 0), this.constant(quick | 0)] : [of(K.StartOfPart, shift), of(K.SizeOfPart, 0)];
    return this.placeFrom(start, i, isKnown && isShort ? 0 : isShort && !this.has(Why.Bounds) && !this.has(Why.Early) ? this.constant(g.high[i]) : i, size, isTyped);
  }

  /** `most`: what has to be below `size`, or 0 */
  private placeFrom(start: i32, i: i32, most: i32, size: i32, isTyped: i32): i32 {
    const known = most === 0 ? 0 : this.recall(K.IsBelow, most, size, 0);
    let check = known === 0 ? 0 : this.found(known);
    if (check === 0 && most !== 0) {
      g.heap[(check = this.guarded(this.try(K.IsBelow, Why.Bounds, Rep.None, most, size), isTyped))] = Heap.Nothing + 2;
      g.unit[8 * check + 7] = Number(this.loop >= 0 && this.lowest(most) >= 0 && (g.op[most] !== K.AddWrap || this.lowest(g.input[4 * most + 1]) >= 0));
      this.note(K.IsBelow, most, size, 0, check);
    }
    return this.guarded(g.isConstant(start) ? this.compute(K.AddWrap, Rep.Int, i, start) : this.compute(K.AddWrap, Rep.Int, start, i), check);
  }

  private lengthNow(o: i32, check: i32): i32 {
    return this.range(this.guarded(this.compute(K.LengthNow, Rep.Int, o, 0, Heap.Shapes, Why.Bounds), check), 0, E.MOST_QUICK);
  }

  index(k: i32, which: int): i32 {
    if (g.rep[k] === Rep.Uint) return k;
    if (g.rep[k] === Rep.Bool || (this.kinds(k) & Seen.Number) === 0 || (this.likely(k, which) & ~Seen.Int) !== 0) return 0;
    return g.isConstant(k) && g.rep[k] !== Rep.Int ? 0 : this.int(k, which);
  }

  private get lessonHere(): int {
    return this.frame.metAt(this.pc);
  }

  array(o: i32): i32 {
    return this.as(o, Type.Array, K.AsArray);
  }

  /** What has the elements of an array, if frozen ones come this way. No script may get hold of it. Else 0. */
  thawed(o: i32, k: int): i32 {
    const [notes, seen] = [this.frame.notes, g.sample[o]];
    const inner = seen instanceof JSArray && seen.isFrozen ? seen.thawed() : null;
    if (inner !== null) E.noteFrozen(this.frame.code);
    if (notes.thawsAfter < 0 || g.rep[o] !== Rep.Value || E.epochs.indexedProtos || this.has(Why.Kind) || notes.timesAt(this.pc) > 2 || !this.mayBe(o, Type.Array)) return 0;
    if (seen === EMPTY ? (this.likely(o, k) & ~(Seen.Array | Seen.OtherObject | Seen.Nullish)) !== 0 : !(seen instanceof JSArray) || (seen.sparse && inner === null)) return 0;
    if (g.isConstant(o)) return inner === null ? 0 : this.constant(inner);
    if (this.shapeOf(o) === realm.arrayShape) return 0;
    const isArray = this.array(o);
    const n = this.guarded(this.compute(K.Thawed, Rep.Value, o, 0, Heap.Shapes), isArray);
    g.can[n] = Seen.Array | Seen.OtherObject | Seen.Doubles;
    return this.seen(n, inner ?? seen);
  }

  /** It is no array, or not always, but has its elements in one. */
  seemsToHaveSeries(o: i32, k: int, pc: u32): boolean {
    const [f, seen, likely] = [this.frame, g.sample[o], this.likely(o, k) & ~Seen.Nullish];
    if (g.rep[o] !== Rep.Value || E.epochs.aboveSeries || f.notes.has(pc, Why.Shape) || f.notes.timesAt(pc) > 3) return false;
    if ((likely & ~(Seen.Plain | Seen.Array)) !== 0 || likely === Seen.Array || !this.mayBe(o, Type.Plain) || this.isShielded) return false;
    const shapes = this.shapesOf(o) ?? (seen instanceof E.PlainObject ? [seen.ownShape] : []);
    if (shapes.some(it => !it.hasSeries && (it.hasIndices || E.withSeries(it) === E.NO_SHAPE))) return false;
    if (shapes.some(it => it.hasSeries) || this.recall(K.ListIn, o, 0, this.epochs[fieldOf(E.symSeries)]) !== 0) return true;
    return f.metAt(pc) === IN_SERIES || f.metAt(pc) === WRITTEN_OUT || likely === (Seen.Plain | Seen.Array);
  }

  /** The next instruction wants to know whether there is anything. */
  private isAskedFor(): boolean {
    const [code, next] = [this.frame.code, this.after], op = E.opAt(code, next);
    return this.op === E.Op.GetElem && op >= E.Op.JTrue && op <= E.Op.JNeNull && code.ops[next + 1] === this.unit(1);
  }

  seemsFullArray(o: i32, k: int): boolean {
    const seen = g.sample[o];
    if (g.rep[o] !== Rep.Value || E.epochs.indexedProtos || this.has(Why.Kind) || this.frame.notes.timesAt(this.pc) > 3) return false;
    return (this.likely(o, k) & ~Seen.Nullish) === Seen.Array && this.mayBe(o, Type.Array) && !(seen instanceof JSArray && seen.sparse);
  }

  /** The index for which a text stands, if it seems to. Else 0. */
  private placeNamed(key: i32, kk: int): i32 {
    const [from, seen] = [g.op[key] === K.TextOfInt || g.op[key] === K.TextOfFar ? g.input[4 * key + 1] : 0, g.sample[key]];
    if (from !== 0 && this.lowest(from) >= 0) return from;
    const met = kk === 0 ? 0 : this.lessonHere;
    const seems = met !== 0 ? met === WRITTEN_OUT : typeof seen === "string" && E.arrayIndexOf(seen) >= 0;
    if (!seems || this.has(Why.Label) || (this.likely(key, kk) & ~Seen.Text) !== 0 || !this.mayBe(key, Type.Text)) return 0;
    const isText = this.text(key);
    return this.range(this.guarded(this.compute(K.PlaceInText, Rep.Int, key, 0, Heap.Nothing, Why.Label), isText), 0, MOST);
  }

  /** Whether it has that element. 0 if it takes another way. */
  hasElement(o: i32, key: i32, ko: int, kk: int): i32 {
    if ((this.isArgumentsToBe(o) || this.seemsArguments(o)) && this.getElement(o, key, ko, kk, true) !== 0) return this.constant(true);
    const isTyped = this.likely(o, ko) === Seen.Typed && this.frame.notes.timesAt(this.pc) === 0 && this.mayBe(o, Type.Typed);
    const inTyped = isTyped ? this.index(key, kk) : 0;
    if (inTyped !== 0) return this.try(K.IsBelow, Why.Bounds, Rep.None, inTyped, this.lengthOfTyped(o)), this.constant(true);
    const amongNumbers = this.isAmongNumbers(o, key, ko, kk);
    if (amongNumbers !== 0) return amongNumbers;
    const hasSeries = this.seemsToHaveSeries(o, ko, this.pc);
    const at = this.has(Why.NoData) || !(hasSeries || this.seemsFullArray(o, ko)) ? 0 : this.index(key, kk) || this.placeNamed(key, kk);
    if (at === 0) return 0;
    const [all, i] = [hasSeries ? this.listIn(o) : this.escaped(o), this.int(at, 0, Why.NoData)], isArray = this.array(all);
    if (this.hasJustBeenRead(all, i)) return this.constant(true);
    if (this.lowest(i) < 0) this.demand(K.IsPositive, Why.NoData, i);
    this.relies = true;
    return this.range(this.guarded(this.compute(K.IsThere, Rep.Bool, all, i, this.elementsIn(all), Why.NoData), isArray), 0, 1);
  }

  /** The same for what has no holes */
  private isAmongNumbers(o: i32, key: i32, ko: int, kk: int): i32 {
    if (g.rep[o] !== Rep.Value || g.rep[key] === Rep.Uint || this.has(Why.NoData) || this.has(Why.Kind) || this.has(Why.Bounds) || E.epochs.indexedProtos) return 0;
    const isWhole = g.rep[key] !== Rep.Bool && this.likely(key, kk) === Seen.Int && (this.kinds(key) & Seen.Int) !== 0;
    const isTyped = this.likely(o, ko) === Seen.Typed && this.mayBe(o, Type.Typed);
    if (!isWhole || !(isTyped || this.isPackedHere(o, ko, true))) return 0;
    const i = this.int(key, kk);
    if (!isTyped && this.lowest(i) < 0) this.demand(K.IsPositive, Why.NoData, i);
    this.relies = true;
    this.asks(K.JBelow, i, isTyped ? this.lengthOfTyped(this.escaped(o)) : this.lengthOfDoubles(o));
    return this.outcome();
  }

  /** False if it takes the long way. */
  deleteElement(o: i32, key: i32): boolean {
    const at = this.seemsToHaveSeries(o, 2, this.pc) ? this.index(key, 3) || this.placeNamed(key, 0) : 0;
    if (at === 0) return false;
    const all = this.listIn(o);
    this.array(all);
    this.try(K.LoseAt, Why.Shape, Rep.None, all, at);
    this.hasChangedIn(all, Heap.Lengths);
    this.hasChangedIn(all, this.elementsIn(all));
    return true;
  }

  /** No script may get hold of it. */
  listIn(o: i32): i32 {
    const seen = g.sample[o], n = this.compute(K.ListIn, Rep.Value, this.escaped(o), 0, fieldOf(E.symSeries), Why.Shape);
    return this.isList(n, seen);
  }

  private isList(n: i32, like: JS | Empty): i32 {
    this.relies = true;
    g.can[n] = Seen.Array | Seen.OtherObject | Seen.Doubles;
    return this.seen(n, E.seriesOf(like) ?? (like instanceof JSArray ? like : EMPTY));
  }

  private mayBeBare(o: i32, pc: u32): boolean {
    const [f, shapes, seen] = [this.frame, this.shapesOf(o), g.sample[o]];
    if (shapes !== null) return shapes.some(it => !it.hasSeries);
    return f.notes.has(pc, Why.Overflow) || f.hasBeenFirst(pc) || (seen instanceof E.PlainObject && !seen.ownShape.hasSeries);
  }

  private listToFill(o: i32, pc: u32): i32 {
    const part = fieldOf(E.symSeries), known = this.recall(K.ListIn, o, 0, this.epochs[part]);
    if (known !== 0 && this.recall(K.CanBeFilled, this.found(known), 0, 0) !== 0) return this.found(known);
    const isSeenTo = this.recall(K.ListToFill, o, 0, 0) !== 0;
    if (isSeenTo || !this.mayBeBare(o, pc)) {
      const it = this.listIn(o), isArray = this.array(it);
      this.guarded(this.demand(K.CanBeFilled, isSeenTo ? Why.Shape : Why.Overflow, it), isArray);
      return it;
    }
    const before = this.shapeOf(o), after = before === null ? E.NO_SHAPE : E.withSeries(before);
    const n = (after === E.NO_SHAPE ? 0 : this.bearWithSeries(o, after)) || this.giveSeries(o, before, after);
    this.note(K.ListIn, o, 0, this.epochs[part], n);
    this.note(K.CanBeFilled, n, 0, 0, n);
    this.note(K.ListToFill, o, 0, 0, n);
    return this.isList(n, g.sample[o]);
  }

  private giveSeries(o: i32, before: E.Shape | null, after: E.Shape): i32 {
    this.getsRoomFor(o, after.count);
    const n = this.try(K.ListToFill, Why.Shape, Rep.Value, 0, this.escaped(o));
    this.change(Heap.Slots);
    if (before === null || after === E.NO_SHAPE) return this.change(Heap.Shapes), this.changeThese(-1 << Heap.Left), n;
    for (let i = 0; i < after.count; i++) this.change(fieldOf(after.table.keys[i] as Key));
    this.leaves(before);
    this.hasShape(o, after, n);
    return n;
  }

  /** `o` gets elements at `pc`, in the loop that begins here. */
  fillsAhead(o: i32, pc: u32): void {
    if (!this.has(Why.Shape) && this.seemsToHaveSeries(o, 0, pc) && this.mayBeBare(o, pc)) this.listToFill(o, pc);
  }

  /** `for in` seems to have that name from an object like it. */
  isListed(key: i32, o: i32): boolean {
    const over = this.listerOf(key);
    if (over < 0 || this.has(Why.Bounds) || (g.op[key] === K.NameAt && !this.mayBe(o, Type.Loose))) return false;
    if (E.seriesOf(g.sample[o]) !== null) return false;
    if (over === o) return true;
    const [seen, like] = [g.sample[o], over === 0 ? EMPTY : g.sample[over]];
    return seen instanceof JSObject && like instanceof JSObject ? seen.shape === like.shape : !g.isConstant(o);
  }

  /** Of a list that is not made, or 0. */
  itemAt(list: i32, i: int): i32 {
    if (this.isArgumentsToBe(list)) return this.argumentIn(list, i);
    const it = (this.isListToBe(list) || this.isTypedToBe(list)) && i >= 0 ? (this.partsOf(list).at(i) ?? 0) : 0;
    return it === this.hole ? 0 : it;
  }

  /** Parts of texts of which it is known that they are as long as their ends say */
  private readonly groups = new Marked(32);

  /** Of a match that is not made, or 0. `none`: for one that has taken no part */
  groupIn(match: i32, i: int, none: i32 = this.nothing): i32 {
    const pattern = this.patternOfMatch(match), mayLack = i > 0 && i >= (pattern?.groups ?? 0);
    if (i < 0 || i > 31 || (mayLack && E.epochs.indexedProtos)) return 0;
    this.relies ||= mayLack;
    if (mayLack && pattern !== null) return this.nothing;
    const known = this.recall(K.MatchFound, match, i, 0);
    if (known !== 0) return this.found(known);
    const text = this.namedInMatch(match, "input" as E.Key);
    const [from, to] = [this.placeInMatch(match, 2 * i), this.placeInMatch(match, 2 * i + 1)];
    const like = g.sample[text], isWide = typeof like === "string" && !isInParts(like) && unitsOf(like) instanceof Wide;
    const cut = (): i32 => {
      if (from === to) return this.constant("");
      const n = this.add(isWide ? K.SliceWide : K.SliceFew, Rep.Value, 0, text, from, to);
      [g.heap[n], g.can[n]] = [STAYS, Seen.Text];
      this.groups.add(n);
      return this.seen(n, "?");
    };
    const isSure = i === 0 || (((pattern?.outline()?.sure ?? 1) >> i) & 1) !== 0;
    const it = isSure ? cut() : this.is(from, -1) ? none : this.either(K.JLt, from, this.constant(0), () => none, cut);
    this.note(K.MatchFound, match, i, 0, it);
    return it;
  }

  private getListed(o: i32, key: i32): i32 {
    if (g.op[key] !== K.NameAt) return this.try(K.GetListed, Why.Bounds, Rep.Value, 0, o, key);
    this.as(o, Type.Loose, K.AsLoose, Why.Bounds);
    return this.try(K.ListedAt, Why.Bounds, Rep.Value, 0, o, g.input[4 * key + 1], g.input[4 * key + 2]);
  }

  hasListed(o: i32, key: i32): void {
    if (g.op[key] !== K.NameAt) return void this.try(K.IsListed, Why.Bounds, Rep.None, o, key);
    this.as(o, Type.Loose, K.AsLoose, Why.Bounds);
    this.compute(K.FitsListing, Rep.None, o, g.input[4 * key + 1], Heap.Shapes, Why.Bounds);
  }

  /** Objects are no keys, and numbers have no elements: these belong to another way. */
  private forgetIfOddFor(o: i32, key: i32): void {
    if (this.has(Why.Kind)) return;
    if (g.sample[key] instanceof JSObject && !g.isConstant(key) && g.op[key] !== N.Unborn) g.sample[key] = EMPTY;
    if (typeof g.sample[o] === "number" && g.rep[o] === Rep.Value && !g.isConstant(o)) g.sample[o] = EMPTY;
  }

  /** Of which number it is the text, if that finds the same in a list. Else 0. */
  private numberNamed(o: i32, key: i32): i32 {
    const seen = g.sample[o];
    this.isNumbered = (g.op[key] === K.TextOfInt || g.op[key] === K.TextOfFar) && (seen instanceof JSArray || seen instanceof E.TypedArray);
    return this.isNumbered ? g.input[4 * key + 1] : 0;
  }

  /** What has been learnt here is about texts. */
  private isNumbered = false;

  getElement(given: i32, name: i32, ko: int, which: int, isThere = false): i32 {
    const o = this.resolved(given), key = this.numberNamed(o, name) || name, kk = key === name ? which : 0;
    this.forgetIfOddFor(o, key);
    const item = g.isConstant(key) && g.rep[key] === Rep.Int ? this.itemAt(o, g.low[key]) : 0;
    if (item !== 0) return item;
    const part = this.isMatchToBe(o) && g.isConstant(key) && g.rep[key] === Rep.Int ? this.groupIn(o, g.low[key]) : 0;
    if (part !== 0) return part;
    const frozen = g.isConstant(o) && g.isConstant(key) && g.rep[key] === Rep.Int ? g.sample[o] : EMPTY;
    if (frozen instanceof JSArray && frozen.isFrozen && isInside(g.low[key], frozen.sparseLength)) return this.constant(frozen.thawed().elems[g.low[key]] as JS);
    const isNotGiven = !isThere && this.isArgumentsToBe(o) && g.isConstant(key) && g.rep[key] === Rep.Int && g.low[key] >= 0;
    if (isNotGiven && !E.epochs.indexedProtos) return (this.relies = true), this.nothing;
    const isCounter = g.op[key] === N.Phi && g.block[key] === this.loop && g.rep[key] === Rep.Int && g.high[key] < LONGEST_TABLE;
    if (isCounter && this.itemAt(o, 0) !== 0 && this.isBetterWrittenOut()) return this.itemAt(o, 0);
    const hasHope = this.frame.notes.timesAt(this.pc) <= 2 && !(isThere && this.has(Why.Bounds));
    const mayBeAlike = g.type[o] === Type.Array && !E.epochs.indexedProtos && hasHope;
    const model = mayBeAlike ? this.modelOf(o) : o, where = this.models.has(model) ? this.index(key, kk) : 0;
    if (where !== 0) return this.inModel(model, where);
    if (this.isListed(key, o) && g.rep[o] === Rep.Value && ((this.likely(o, ko) & ~Seen.Plain) === 0 || this.isAmongPlain(o))) return this.getListed(this.escaped(o), key);
    const group = !isThere && this.seemsMatch(o, this.lessonHere === GROUP) ? this.index(key, kk) : 0;
    if (group !== 0) {
      const isArray = this.array(o);
      this.relies = true;
      return this.seen(this.guarded(this.compute(K.GetGroup, Rep.Value, o, group, Heap.Elements, Why.Bounds), isArray), "?");
    }
    const argument = this.seemsArguments(o) ? this.index(key, kk) : 0;
    const how = g.sample[o] instanceof E.MappedArguments ? K.ParameterIn : K.ArgumentIn;
    if (argument !== 0) return this.try(how, Why.Bounds, Rep.Value, 0, this.escaped(o), argument);
    const native = !isThere && this.seemsNative(o) && !E.borrowingPays() ? this.index(key, kk) : 0;
    if (native !== 0) {
      const isArray = this.array(o);
      return this.guarded(this.compute(K.GetNative, Rep.Value, o, native, Heap.Elements, Why.Bounds), isArray);
    }
    const all = isThere && this.has(Why.Bounds) ? 0 : this.thawed(o, ko), place = all === 0 ? 0 : this.index(key, kk);
    if (place !== 0) return this.elementOf(all, place, Seen.Array, 0, this.has(Why.Bounds));
    const isOpen = !(isThere && this.has(Why.Bounds)), hasSeries = isOpen && this.seemsToHaveSeries(o, ko, this.pc);
    const isList = hasSeries || (isOpen && this.seemsFullArray(o, ko));
    const nth = (hasSeries ? this.index(key, kk) : 0) || (isList ? this.placeNamed(key, kk) : 0);
    const mayLack = this.has(Why.Bounds) || (hasSeries && this.isAskedFor());
    if (nth !== 0) return this.elementOf(hasSeries ? this.listIn(o) : o, nth, Seen.Array, 0, mayLack);
    const holders = isThere ? [] : this.holdersOf(o, ko);
    const at = holders.length === 0 ? 0 : this.index(key, kk);
    if (at !== 0) this.relies = true;
    if (at !== 0 && holders.length === 1) return this.elementOf(o, at, sortFor(holders[0]), holders[0].typed, false);
    if (at !== 0) return this.forEach(o, holders, true, it => this.elementOf(o, at, sortFor(it), it.typed, false));
    const either = (this.likely(o, ko) & Seen.Array) !== 0 && !this.has(Why.Bounds) && this.meetsDoubles(o, ko) ? this.index(key, kk) : 0;
    if (either !== 0) {
      const isArray = this.array(o);
      return this.guarded(this.compute(K.GetOfEither, Rep.Value, o, either, this.elementsIn(o), Why.Bounds), isArray);
    }
    const met = this.lessonHere;
    const sort = E.epochs.indexedProtos ? 0 : this.sortOf(o, ko, met);
    const typed = sort === Seen.Typed ? this.elementsOf(o, met) : 0;
    const isBeyond = this.has(Why.Bounds) || (sort === Seen.Array && this.hasMissed && !this.isNumbered && (met === 0 || met === USUAL));
    if (sort === 0 || (sort === Seen.Typed && typed === 0)) return isThere ? 0 : this.numberOfList(o, key, ko, kk);
    if (isBeyond && (isThere || this.frame.notes.timesAt(this.pc) > 2)) return 0;
    const i = this.index(key, kk);
    if (i !== 0 && isBeyond && (sort === Seen.Typed || sort === Seen.Doubles)) return this.numberIfInside(o, i, sort, typed);
    return i === 0 ? 0 : this.elementOf(o, i, sort, typed, isBeyond);
  }

  /** Typed arrays of many kinds, and perhaps arrays */
  private seemsAnyList(o: i32, k: int): boolean {
    const [likely, seen] = [this.likely(o, k), g.sample[o]];
    if (g.rep[o] !== Rep.Value || g.isConstant(o) || this.has(Why.Overflow) || (likely & Seen.Typed) === 0 || (seen instanceof E.TypedArray && seen.holdsBigInts)) return false;
    return (likely & ~(Seen.Array | Seen.Doubles | Seen.Typed | Seen.Nullish)) === 0 && this.mayBe(o, Type.Typed);
  }

  private numberOfList(o: i32, key: i32, ko: int, kk: int): i32 {
    const i = this.seemsAnyList(o, ko) && (this.frame.notes.seen[this.pc + 1] & ~Seen.Number) === 0 ? this.index(key, kk) : 0;
    if (i === 0) return 0;
    const n = this.try(K.NumberOfList, Why.Overflow, Rep.Real, 0, this.escaped(o), i);
    this.isInside(i);
    return n;
  }

  private putInAnyList(o: i32, key: i32, value: i32, kk: int, kv: int): boolean {
    const i = this.seemsAnyList(o, 1) && g.rep[value] !== Rep.Bool && !E.epochs.indexedProtos ? this.index(key, kk) : 0;
    if (i === 0) return false;
    const real = this.real(value, kv), bits = this.bits(value, kv), it = this.escaped(o);
    const put = (op: K, last: i32): i32 => (this.try(op, Why.Overflow, Rep.None, it, i, real, last), this.nothing);
    const inTyped = (): i32 => put(K.PutInTyped, bits);
    if ((this.likely(o, 1) & ~Seen.Nullish) === Seen.Typed || !this.mayBe(o, Type.Array)) inTyped();
    else {
      this.relies = true;
      this.either(K.JNotNought, this.compute(K.IsArray, Rep.Bool, it), 0, () => (this.array(it), this.showIsNoTable(it), put(K.PutNumber, 0)), inTyped);
      this.change(Heap.Lengths);
      this.changeElement(it, i, Seen.Array, 0, false);
    }
    this.change(Heap.Bytes);
    return true;
  }

  inModel(model: i32, i: i32): i32 {
    const [all, at] = [g.sample[model] as JSArray, g.isConstant(i) ? g.low[i] : heldAsInt32(g.sample[i]) ? (g.sample[i] as i32) : 0];
    const isIn = at >= 0 && at < all.elems.length, like = all.elems[isIn ? at : 0];
    if (g.isConstant(i) && isIn) return this.constant(like as JS);
    this.relies = true;
    if (this.has(Why.Bounds)) return this.compute(K.GetAtOrNothing, Rep.Value, model, i, Heap.Nothing, Why.Bounds);
    const n = this.compute(K.GetAt, Rep.Value, model, i, Heap.Nothing, Why.Bounds);
    if (this.op === E.Op.GetElem) this.mayBeUnboxed(n);
    g.can[n] = this.models.get(model)!;
    this.isInside(i);
    return this.seen(n, like);
  }

  private numberIfInside(o: i32, i: i32, sort: int, typed: int): i32 {
    const nothing = (): i32 => (sort === Seen.Doubles && this.isSigned(i) && this.try(K.HasNothingBelow, Why.Bounds, Rep.None, o, i), this.nothing);
    this.relies = true;
    return this.either(K.JBelow, i, sort === Seen.Typed ? this.lengthOfTyped(o) : this.lengthOfDoubles(o), () => this.elementOf(o, i, sort, typed, true), nothing);
  }

  /** Whether it is taken for packed. Where that will not do, it is not going to stay so. */
  isPackedHere(o: i32, k: int, willDo: boolean): boolean {
    if (this.kinOf(o, k) !== Seen.Doubles) return false;
    if (willDo && !E.epochs.indexedProtos && !this.has(Why.Kind) && !this.has(Why.Bounds) && !this.has(Why.Shape)) return true;
    this.frame.notes.wantsValues.add(this.pc);
    return !(this.isWrong = true);
  }

  lengthOfDoubles(o: i32): i32 {
    const isPacked = this.as(o, Type.Doubles, K.AsDoubles);
    return this.range(this.guarded(this.compute(K.LengthOfDoubles, Rep.Int, o, 0, Heap.Lengths, Why.Bounds), isPacked), 0, E.MOST_ELEMENTS);
  }

  /** Below the first, where the names of the array count */
  private seemsBeside(i: i32): boolean {
    const seen = g.sample[i];
    return this.isSigned(i) && (this.lowest(i) >= -8 || this.frame.notes.timesAt(this.pc) > 1 || (typeof seen === "number" && seen < 0));
  }

  private seemsArguments(o: i32): boolean {
    const seen = g.sample[o];
    const isUsual = seen instanceof E.ArgumentsObject && seen.usualLength() >= 0;
    return g.rep[o] === Rep.Value && isUsual && this.frame.notes.timesAt(this.pc) === 0;
  }

  private seemsNative(o: i32): boolean {
    return g.rep[o] === Rep.Value && g.sample[o] instanceof JSArray && E.mouldOf(g.sample[o] as JSArray) !== null && !this.has(Why.Kind) && !this.has(Why.Bounds) && this.frame.notes.timesAt(this.pc) <= 2 && this.mayBe(o, Type.Array);
  }

  /** What a pattern has found makes its elements when they are asked for. */
  private seemsMatch(o: i32, isTold: boolean): boolean {
    const notes = this.frame.notes;
    if (g.rep[o] !== Rep.Value || E.epochs.indexedProtos || notes.timesAt(this.pc) > 2 || this.has(Why.Kind) || !this.mayBe(o, Type.Array)) return false;
    return isTold || g.sample[o] instanceof E.MatchArray || notes.holders.get(this.pc)?.left.some(it => it.shape === E.realm.regexp.matchShape) === true;
  }

  /** How far what `countedFrom` has been given is beyond what it has returned */
  beyond = 0;

  countedFrom(i: i32): i32 {
    const [op, by] = [g.op[i], g.input[4 * i + 2]], isAdd = op === K.Add || op === K.AddWrap;
    const isNear = (isAdd || op === K.Sub || op === K.SubWrap) && g.isConstant(by) && Math.abs(g.low[by]) <= 8;
    this.beyond = !isNear ? 0 : isAdd ? g.low[by] : 0 - g.low[by];
    return isNear ? g.input[4 * i + 1] : i;
  }

  partWith(o: i32, sort: int): int {
    return sort === Seen.Typed ? Heap.Bytes : this.elementsIn(o);
  }

  /** They have no element in common. What has been made later than a value is not that value. */
  private areTwo(a: i32, b: i32): boolean {
    const [earlier, later] = [Math.min(a, b), Math.max(a, b)];
    if (g.op[later] === K.NewTyped || (g.op[earlier] === K.NewTyped && g.isConstant(later))) return true;
    if (!g.isConstant(a) || !g.isConstant(b)) return false;
    const [one, other] = [g.sample[a], g.sample[b]];
    return one instanceof E.TypedArray && other instanceof E.TypedArray ? one.block !== other.block && isAlone(one.block) && isAlone(other.block) : one !== other;
  }

  areOtherPlaces(a: i32, from: i32, beyond: int, b: i32, start: i32, more: int): boolean {
    if (a !== b) return this.areTwo(a, b);
    return from === start ? beyond !== more : g.isConstant(from) && g.isConstant(start) && g.low[from] + beyond !== g.low[start] + more;
  }

  abstract noteElementStored(o: i32, from: i32, beyond: int): void;

  private changeElement(o: i32, i: i32, sort: int, value: i32, wasBare: boolean): void {
    const [part, from, beyond, all] = [this.partWith(o, sort), this.countedFrom(i), this.beyond, this.lately];
    const others: i32[] = [];
    for (let k = 0; k < all.length; k += 3) {
      const known = this.areOtherPlaces(all[k], all[k + 1], all[k + 2], o, from, beyond) ? this.recall(Fact.Element + all[k + 2], all[k], all[k + 1], this.epochs[part]) : 0;
      if (known !== 0) others.push(all[k], all[k + 1], all[k + 2], this.found(known));
    }
    this.hasChangedIn(o, part, wasBare);
    this.noteElementStored(o, from, beyond);
    for (let k = 0; k < others.length; k += 4) this.note(Fact.Element + others[k + 2], others[k], others[k + 1], this.epochs[part], others[k + 3]);
    if (value !== 0) this.remember(o, from, beyond, part, value);
  }

  /** The array, and what `countedFrom` has said, of the last elements that have been noted */
  readonly lately: Gc<i32[]> = [];

  remember(o: i32, from: i32, beyond: int, part: int, value: i32): i32 {
    this.noteStore(Fact.Element + beyond, o, from, part, value);
    for (let k = 0; k < this.lately.length; k += 3) if (this.lately[k] === o && this.lately[k + 1] === from && this.lately[k + 2] === beyond) return value;
    if (this.lately.push(o, from, beyond) > 3 * 16) this.lately.splice(0, 3);
    return value;
  }

  abstract noteElement(o: i32, from: i32, sort: int, typed: int): void;

  elementOf(o: i32, i: i32, sort: int, typed: int, isBeyond: boolean): i32 {
    if (sort === Seen.Text) return this.charAt(o, i, K.CharOrNothing);
    const from = this.countedFrom(i), known = this.recall(Fact.Element + this.beyond, o, from, this.epochs[this.partWith(o, sort)]);
    if (known !== 0) return this.isInside(i), this.found(known);
    if (isBeyond || this.loop < 0) return this.readElement(o, i, sort, typed, isBeyond);
    const beyond = this.beyond;
    this.noteElement(o, from, sort, typed);
    const n = this.readElement(o, i, sort, typed, false);
    return n !== 0 && this.staysInLoop(from) ? this.remember(o, from, beyond, this.partWith(o, sort), n) : n;
  }

  private readElement(o: i32, i: i32, sort: int, typed: int, isBeyond: boolean): i32 {
    const seen = g.sample[o];
    if (sort === Seen.Doubles) return this.guarded(this.elementAt(K.GetDouble, Rep.Real, o, i, this.as(o, Type.Doubles, K.AsDoubles)), 0);
    if (sort === Seen.Array) {
      this.relies = true;
      const isArray = this.array(o), isBeside = isBeyond && this.seemsBeside(i);
      if (g.high[i] < LONGEST_TABLE) this.noteWalk(o, i);
      const name = isBeyond ? 0 : this.nameOn(o, i);
      if (name !== 0) return name;
      if (!isBeyond && this.seemsRow(o, i)) return this.rowOf(o, i, isArray);
      const n = isBeside ? this.try(K.GetAtOrBeside, Why.Bounds, Rep.Value, 0, o, i) : this.elementAt(isBeyond ? K.GetAtOrNothing : K.GetAt, Rep.Value, o, i, isArray);
      const given = this.frame.notes.seen[this.pc + 1];
      const at = heldAsInt32(g.sample[i]) ? (g.sample[i] as i32) : 0;
      if ((given & (Seen.Real | Seen.Nullish)) !== 0) return this.seen(n, (given & Seen.Nullish) === 0 ? doubleNear(seen, at) : undefined);
      return seen instanceof JSArray && seen.elems.length > 0 ? this.seen(n, likelyAt(seen, i)) : n;
    }
    const [kind, block] = [(typed - 1) & 15, this.blockOf(o, typed)];
    const op = [K.GetInt8, K.GetUint8, K.GetUint8, K.GetInt16, K.GetUint16, K.GetInt32, K.GetInt32, K.GetUint16, K.GetFloat32, K.GetFloat64][kind];
    const rep = kind >= Elem.F32 ? Rep.Real : kind === Elem.U32 ? Rep.Uint : Rep.Int;
    const n = this.marked(this.compute(op, rep, block, this.placeIn(o, typed, i), Heap.Bytes, Why.Bounds), o);
    this.isInside(i);
    if (this.loop >= 0) views.set(n, o);
    if (kind === Elem.F64) g.unit[8 * n + 7] = Number(isOftenRound(g.sample[o]));
    if (kind === Elem.F16) return this.compute(K.OfHalf, Rep.Real, n);
    if ((g.rep[n] === Rep.Uint) !== (kind === Elem.U32)) return this.compute(K.Or, kind === Elem.U32 ? Rep.Uint : Rep.Int, n, this.constant(0));
    return kind <= Elem.U16 ? this.range(n, [-128, 0, 0, -32768, 0][kind], [127, 255, 255, 32767, 65535][kind]) : n;
  }

  /** The last loop in which one has been read */
  hasRows: i32 = -1;
  /** By row: the state of all elements when it was read */
  readonly readAt = new Map<i32, i32>();
  /** One has been used again after another element has been written. */
  keepsRows = false;

  private seemsRow(o: i32, i: i32): boolean {
    const [f, seen] = [this.frame, g.sample[o]];
    if (this.loop < 0 || E.opAt(f.code, this.pc) !== E.Op.GetElem || this.has(Why.Callee) || this.elementsIn(o) !== Heap.Elements || f.notes.seen[this.pc + 1] !== 0) return false;
    const [use, first] = [f.course.terrain.holderUse(this.pc), seen instanceof JSArray && seen.elems.length > 0 ? likelyAt(seen, i) : EMPTY];
    if (use === 0 || (f.notes.seen[use + (E.opAt(f.code, use) === E.Op.GetElem ? 2 : 1)] & ~(Seen.Array | (E.isKin(first) ? Seen.Doubles : 0))) !== 0 || f.notes.has(use, Why.Kind)) return false;
    return first === EMPTY ? f.metAt(use >>> 0) === 0 || f.metAt(use >>> 0) === USUAL : first instanceof JSArray && (!first.sparse || (E.isKin(first) && first.hasDoubles));
  }

  rowOf(o: i32, i: i32, isArray: i32): i32 {
    const [n, seen] = [this.guarded(this.compute(K.GetAt, Rep.Value, o, i, Heap.Rows, Why.Bounds), isArray), g.sample[o]];
    if (n === g.count - 1) this.readAt.set(n, this.epochs[Heap.Elements]);
    this.keepsRows ||= this.readAt.get(n) !== this.epochs[Heap.Elements];
    this.isInside(i);
    this.as(n, Type.Array, K.AsArray, Why.Callee);
    this.hasRows = this.loop;
    return seen instanceof JSArray && seen.elems.length > 0 ? this.seen(n, likelyAt(seen, i)) : n;
  }

  /** What is there is no object, if that is worth asking. */
  private isBare(o: i32, i: i32, value: i32): boolean {
    if (this.loop < 0 || this.elementsIn(o) !== Heap.Elements) return false;
    const [known, seen] = [this.recall(K.GetAt, o, i, this.epochs[Heap.Elements]), g.sample[o]];
    if (known !== 0 && (this.kinds(this.found(known)) & Seen.Object) === 0) return true;
    const from = this.countedFrom(i), had = this.recall(Fact.Element + this.beyond, o, from, this.epochs[Heap.Elements]);
    if (had !== 0 && (this.kinds(this.found(had)) & Seen.Object) === 0) return true;
    if (this.hasRows !== this.loop || this.has(Why.Callee) || this.op !== E.Op.SetElem || (this.likely(value, 0) & Seen.Object) !== 0 || (seen instanceof JSArray && seen.elems.at(0) instanceof E.JSObject)) return false;
    this.try(K.IsBareAt, Why.Callee, Rep.None, o, i);
    return true;
  }

  seemsPlain(o: i32, k: int): boolean {
    return !this.has(Why.Kind) && g.rep[o] === Rep.Value && (this.likely(o, k) & ~Seen.Plain) === 0 && this.mayBe(o, Type.Plain) && !this.isShielded;
  }

  private seemsName(key: i32, k: int): boolean {
    const likely = this.likely(key, k);
    return this.mayBe(key, Type.Text) && (likely === Seen.Text || (likely === 0 && this.lessonHere === NAMED));
  }

  isByName(o: i32, key: i32, ko: int, kk: int): boolean {
    return this.seemsPlain(o, ko) && this.seemsName(key, kk);
  }

  /** It may run code. */
  byName(o: i32, key: i32): i32 {
    this.as(this.escaped(o), Type.Plain, K.AsPlain);
    this.text(key);
    return this.far(K.GetByName, Rep.Value, 0, o, this.asName(key));
  }

  abstract byNameOrGetter(o: i32, key: i32): i32;

  /** If the key is a text at times and an integer at others: one way for each. Else 0. */
  byKindOfKey(o: i32, key: i32, ko: int, kk: int, does: (key: i32) => i32): i32 {
    const [likely, either] = [this.likely(key, kk), Seen.Int | Seen.Text];
    if (g.rep[key] !== Rep.Value || (this.kinds(key) & either) !== either || (likely & ~either) !== 0 || this.isShielded) return 0;
    if ((likely !== either && this.lessonHere !== MANY) || this.frame.notes.timesAt(this.pc) > 1) return 0;
    if (this.likely(o, ko) !== Seen.Plain || !this.mayBe(o, Type.Plain)) return 0;
    this.overlook(Why.Kind);
    this.overlook(Why.NoData);
    this.as(this.escaped(o), Type.Plain, K.AsPlain);
    this.asks(K.JString, key);
    const [from, epochs] = [this.branch(), this.epochs.slice()];
    this.follow(from, 0);
    this.narrow(key, Seen.Text);
    const ways = this.give(does(key), 0);
    this.epochs.set(epochs);
    this.follow(from, 1);
    return this.take(this.give(does(this.int(key)), ways));
  }

  /** Of an object that is no array, or 0. */
  getComputed(given: i32, computed: i32, ko: int, kk: int): i32 {
    const key = this.isInherited(given, computed) || !this.seemsToLast(computed, false) ? this.nameForLoop(given, computed) : computed;
    const symbol = g.sample[key], o = g.isConstant(key) || symbol instanceof E.JSSymbol ? given : this.tableLike(given);
    if (symbol instanceof E.JSSymbol && !this.has(Why.Callee) && g.rep[o] === Rep.Value && !this.isShielded) {
      if (!g.isConstant(key)) this.demand(K.IsThis, Why.Callee, key, this.sew(symbol));
      const isUntold = g.sample[o] === EMPTY && this.shapesOf(o) === null && this.frame.notes.timesAt(this.pc) === 0 && (this.likely(o, ko) & ~Seen.Array) === 0;
      if (symbol === E.symIterator && isUntold && this.mayBe(o, Type.Array)) this.shaped(this.escaped(o), realm.arrayShape);
      return this.iteratorOfText(o, symbol, ko) || this.getKnown(o, symbol) || this.getAnyhow(o, new Cache(symbol));
    }
    const isPlain = this.seemsPlain(o, ko), isLoose = g.rep[o] === Rep.Value && !this.has(Why.Kind) && !this.isShielded && this.mayBe(o, Type.Loose);
    const known = (isPlain || isLoose) && g.isConstant(key) && typeof symbol === "string" ? this.getKnown(o, E.keyOfString(symbol), kk !== 0) : 0;
    if (this.block < 0) return this.nothing;
    if (known !== 0 || !isPlain) return known;
    const few = this.namesFor(o, key, true);
    if (few.length > 0) return this.forEachName(key, few, name => this.getKnown(o, name));
    if (this.has(Why.NoData)) return this.isByName(o, key, ko, kk) ? this.byNameOrGetter(o, key) : 0;
    const isNamed = this.seemsName(key, kk);
    const i = isNamed || (this.lessonHere !== OTHER && this.lessonHere !== IN_SERIES && this.likely(o, ko) === 0) ? 0 : this.index(key, kk);
    if (!isNamed && (i === 0 || g.rep[i] !== Rep.Int)) return 0;
    this.as(this.escaped(o), Type.Plain, K.AsPlain);
    const [table, name, alike] = [g.sample[o], g.sample[key], isNamed ? this.shapesForLoop(o, key, false) : []];
    if (alike.length > 0) {
      const found = this.try(K.GetAtPlace, Why.NoData, Rep.Value, 0, o, this.placeAmong(alike, o, key, K.PlaceOfData));
      return table instanceof E.PlainObject ? this.seen(found, E.dataByName(table, name as string)) : found;
    }
    const among = isNamed ? this.getAmongFew(o, key) : this.getByPlace(o, i);
    if (isNamed && among === 0) this.servesAsName(key);
    if (!isNamed && among === 0 && g.isConstant(o) && table instanceof E.PlainObject && (table.ownShape.isDict || this.shapeOf(o) === null)) E.expectIndices(table);
    const by = isNamed ? key : i, get = (it: i32): i32 => this.try(isNamed ? K.GetNamed : K.GetIndexed, Why.NoData, Rep.Value, 0, o, it);
    const n = among || this.foundInMap(o, by, at => this.try(K.GetAtPlace, Why.NoData, Rep.Value, 0, o, at), get);
    const now = table instanceof E.PlainObject && typeof name === "string" ? E.dataByName(table, name) : EMPTY;
    return now instanceof E.PlainObject ? this.seen(n, now) : n;
  }

  iteratorOfText(o: i32, symbol: Key, ko: int): i32 {
    const isText = this.typeHere(o) === Type.Text || (this.likely(o, ko) === Seen.Text && this.mayBe(o, Type.Text) && !this.has(Why.Kind));
    if (symbol !== E.symIterator || !isText || !realm.stringIteration.areIntact()) return 0;
    this.text(o);
    this.rely(symbol, realm.stringProto);
    return this.constant(realm.stringProto.getOwn(symbol).value as JS);
  }

  private seemsToLast(n: i32, hopes: boolean): boolean {
    if (this.staysInLoop(n)) return true;
    const from = this.holderOf(n) || (g.op[n] === K.GetVar ? g.input[4 * n + 1] : g.op[n] === K.GetKept ? this.nothing : 0);
    return from !== 0 && !this.changesInLoop(g.heap[n] - 2, hopes) && this.seemsToLast(from, hopes);
  }

  /** One or two, if the name stays the same while the loop goes round */
  private fewForLoop(o: i32, key: i32): E.Shape[] {
    if (this.loop < 0 || typeof g.sample[key] !== "string" || g.isConstant(o) || this.has(Why.Callee) || this.frame.notes.timesAt(this.pc) > 1) return [];
    if (this.listerOf(key) >= 0 || !this.seemsToLast(key, true)) return [];
    const all = this.shapesOf(o) ?? [...new Set<E.Shape>([...this.shapesMet(o), ...this.shapesBeside(o)])];
    return all.length <= 2 && !all.some(it => this.isBuiltOn(it)) ? all.slice() : [];
  }

  private shapesForLoop(o: i32, key: i32, writes: boolean): E.Shape[] {
    const all = this.fewForLoop(o, key);
    return all.every(it => E.placeIn(it, g.sample[key] as string, writes) !== 0) ? all : [];
  }

  private isInherited(o: i32, key: i32): boolean {
    const [seen, name] = [g.sample[o], g.sample[key]], its = typeof name === "string" ? E.keyOfString(name) : 0;
    return seen instanceof E.PlainObject && typeof its === "string" && seen.ownShape.find(its) < 0 && E.holderOf(seen.ownShape.proto, its) !== null;
  }

  /** The text that it is taken for, or itself */
  nameForLoop(o: i32, key: i32): i32 {
    const isWorthIt = !g.isConstant(key) && g.rep[key] === Rep.Value && !this.isShielded && this.fewForLoop(o, key).length > 0;
    return isWorthIt ? this.demandThis(key, g.constantIn(key), Why.Callee) : key;
  }

  private placeAmong(shapes: E.Shape[], o: i32, key: i32, op: K): i32 {
    this.wantsAtom(key);
    const isText = this.text(key);
    const places = shapes.map(it => this.guarded(this.compute(op, Rep.Int, key, 0, Heap.Nothing, Why.Callee, this.sew(it)), isText));
    if (shapes.length === 1) return this.shaped(o, shapes[0]), places[0];
    const n = this.try(K.PlaceOfTwo, Why.Shape, Rep.Int, 0, o, places[0], places[1]);
    [g.unit[8 * n + 5], g.unit[8 * n + 6]] = [this.sew(shapes[0]), this.sew(shapes[1])];
    return n;
  }

  /** For what gives up unless it finds data or nothing */
  tableLike(o: i32): i32 {
    const hasHope = this.frame.notes.timesAt(this.pc) <= 1 && !this.has(Why.NoData) && !this.has(Why.Kind);
    return g.type[o] === Type.Plain && hasHope ? this.modelOf(o) : o;
  }

  /** Of a small table that is always the same, or 0. */
  private getAmongFew(o: i32, key: i32): i32 {
    const [table, name] = [g.sample[o], g.sample[key]];
    if (!g.isConstant(o) || !(table instanceof E.PlainObject) || table.ownShape.isDict || table.ownShape.count > 4 || this.has(Why.Callee)) return 0;
    const names: string[] = [];
    for (const it of table.ownShape.table.keys.slice(0, table.ownShape.count)) {
      if (typeof it !== "string" || this.lookUp(table.ownShape, it, true)?.how !== How.Own) return 0;
      names.push(it);
    }
    if (!names.some(it => isSameWord(it, name))) return 0;
    this.shaped(o, table.ownShape);
    const n = this.try(K.GetAmongFew, Why.Callee, Rep.Value, 0, o, key);
    for (let k = 0; k < 4; k++) g.unit[8 * n + 4 + ((k + 1) & 3)] = k < names.length ? this.sew(names[k]) : this.sew(table.ownShape);
    return n;
  }

  /** One more than the slot, in a table whose shape tells where the indices are. 0 if it is no such table. */
  placeByShape(o: i32, i: i32, writes: boolean): i32 {
    const seen = g.sample[o], shape = this.shapeOf(o) ?? (seen instanceof E.PlainObject && (g.isConstant(o) || !seen.ownShape.isLeft) ? seen.ownShape : null);
    if (shape === null || shape.isDict || shape.isGrowing || shape.isSpecial || !shape.hasIndices || shape.count > 254 || this.has(Why.Callee) || this.has(Why.Shape)) return 0;
    const [places, like] = [[] as int[], g.sample[i]];
    for (const [slot, key] of shape.table.keys.slice(0, shape.count).entries()) {
      if (typeof key !== "number" || key >= 1024 || (writes ? shape.flagsAt(slot) !== E.P.All : (shape.flagsAt(slot) & ~E.P.All) !== 0)) continue;
      while (places.length <= key) places.push(0);
      places[key] = slot + 1;
    }
    if (places.length === 0 || (heldAsInt32(like) && (like < 0 || (places.at(like) ?? 0) === 0))) return 0;
    this.shaped(o, shape);
    const text = this.constant(places.map(place => String.fromCharCode(place)).join(""));
    return this.guarded(this.compute(K.CharCodeAt, Rep.Int, text, i, Heap.Nothing, Why.Callee), this.text(text));
  }

  private getByPlace(o: i32, i: i32): i32 {
    const at = this.placeByShape(o, i, false);
    const seen = g.sample[o], like = g.sample[i];
    if (at === 0) return 0;
    const slot = seen instanceof E.PlainObject ? seen.ownShape.table.keys.findIndex(key => (heldAsInt32(like) ? key === like : typeof key === "number")) : -1;
    const n = this.try(K.GetAtPlace, Why.Callee, Rep.Value, 0, o, at);
    return seen instanceof E.PlainObject && slot >= 0 && slot < seen.ownShape.count ? this.seen(n, seen.slots[slot]) : n;
  }

  /** Of an ordinary object, by a text or an integer. It is only looked for if the object seems to be a dictionary that has it among its names. */
  foundInMap(o: i32, key: i32, found: (at: i32) => i32, otherwise: (name: i32) => i32): i32 {
    const [table, like, isInt] = [g.sample[o], g.sample[key], g.rep[key] === Rep.Int];
    if (!(table instanceof E.PlainObject) || !table.ownShape.isDict || table.ownShape.count <= 8) return otherwise(this.asName(key));
    const isEasy = isInt ? table.ownShape.table.isAllDense || !table.ownShape.hasIndices : table.ownShape.count < 128;
    if (isEasy) return otherwise(this.asName(key));
    const op = isInt ? K.PlaceOfNumber : typeof like === "string" && !isAtom(like) ? K.PlaceOfEqualName : K.PlaceOfName;
    const at = this.range(this.compute(op, Rep.Int, o, key, Heap.Shapes), 0, MOST);
    return this.either(K.JNe, at, this.constant(0), () => found(at), () => otherwise(key));
  }

  private putInMap(o: i32, key: i32, value: i32, op: K, strict: u16): void {
    const put = (at: i32): i32 => (this.try(K.SetAtPlace, Why.Callee, Rep.None, o, at, value), this.nothing);
    this.foundInMap(o, key, put, name => ((g.unit[8 * this.far(op, Rep.None, o, name, value) + 4] = strict), this.nothing));
  }

  /** The names among which it has been chosen, if they are few and the object is then known to have them. */
  private namesFor(o: i32, key: i32, reads: boolean): string[] {
    const [b, seen] = [g.block[key], g.sample[o]];
    if (g.op[key] !== N.Phi || g.loop[b] === b) return [];
    const [count, at] = [g.phis[b].length, g.phis[b].indexOf(key)];
    const all = [...new Set<i32>(g.given[b].filter((_, k) => k % count === at))];
    const shape = this.shapeOf(o) ?? (seen instanceof E.Loose && this.frame.notes.timesAt(this.pc) === 0 ? seen.ownShape : null);
    if (shape === null || all.length > 4 || all.some(n => !g.isConstant(n) || typeof g.sample[n] !== "string")) return [];
    const names = all.map(n => g.sample[n] as string);
    const how = (name: Key): How => (typeof name === "number" ? How.Accessor : (this.lookUp(shape, name, reads)?.how ?? How.Accessor));
    if (names.some(it => (reads ? how(E.keyOfString(it)) >= How.Accessor : how(E.keyOfString(it)) !== How.Own))) return [];
    this.shaped(o, shape);
    return names;
  }

  private forEachName(key: i32, names: string[], does: (name: Key) => i32): i32 {
    const epochs = this.epochs.slice();
    let ways = 0;
    for (const name of names.slice(1)) {
      this.asks(K.JThis, key, 0, this.sew(name));
      const from = this.branch();
      this.follow(from, 0);
      ways = this.give(does(E.keyOfString(name)), ways);
      this.epochs.set(epochs);
      this.follow(from, 1);
    }
    return this.take(this.give(does(E.keyOfString(names[0])), ways));
  }

  /** What it was before the loops that hand it on */
  private atFirst(n: i32): i32 {
    if (g.op[n] !== N.Phi) return n;
    const first = g.given[g.block[n]].at(g.phis[g.block[n]].indexOf(n)) ?? n;
    return first > 0 && first < n ? this.atFirst(first) : n;
  }

  private servesAsName(key: i32): void {
    this.wantsAtom(key);
    this.text(key);
    for (let n = key; g.op[n] === K.Concat; n = g.input[4 * n + 1]) g.op[n] = K.NameOfTwo;
  }

  /** What is found sooner than that text */
  asName(key: i32, pays = E.mayHaveTwin(g.sample[key])): i32 {
    if (g.rep[key] !== Rep.Value || g.isConstant(key) || this.listerOf(key) >= 0 || !pays) return key;
    for (const n of this.waysOf(key)) {
      if (g.op[n] === K.SliceFew || g.op[n] === K.SubstringFew) [g.unit[8 * n + 5], g.op[n]] = [g.op[n] - K.SliceFew, K.NameOfPart];
    }
    if ([K.AtomOf, K.NameOfTwo, K.NameOfPart, K.TypeOf].some(op => op === g.op[key]) || this.recall(K.IsAtom, key, 0, 0) !== 0) return key;
    const [isText, count, isThere] = [this.text(key), g.count, this.canBeReplaced(key)];
    const name = this.guarded(this.compute(K.AtomOf, Rep.Value, key), isText);
    const seen = g.sample[key];
    if (typeof seen === "string") this.seen(name, E.twinOf(seen));
    if (isThere && name >= count) this.either(K.JSame, key, name, () => this.nothing, () => this.putInPlaceOf(key, name));
    return name;
  }

  /** It has just been cut out of another. */
  isPart(n: i32): boolean {
    const cuts = (op: int): boolean =>
      (op >= K.SliceFew && op <= K.SubstringWide) || (op >= K.Slice && op <= K.Substr) || op === K.NameOfPart;
    return this.waysOf(n).every(it => cuts(g.op[it]));
  }

  /** What it is on each of the ways that meet */
  private waysOf(n: i32): i32[] {
    const b = g.block[n];
    return g.op[n] !== N.Phi || g.loop[b] === b ? [n] : g.given[b].filter((_, k) => g.phis[b][k % g.phis[b].length] === n);
  }

  nameLike(x: i32, c: string): i32 {
    const [known, seen] = [this.recall(K.AtomOf, x, 0, 0), g.sample[x]];
    const isTwin = typeof seen === "string" && !isAtom(seen) && this.canBeReplaced(x) && this.frame.code.constants.some(it => it === seen);
    if (known === 0 && !isTwin) return x;
    if (isAtom(c)) E.noteTwin(c);
    return known !== 0 ? this.found(known) : this.asName(x);
  }

  /** Nothing has been written since it was read. */
  canBeReplaced(read: i32): boolean {
    const op = g.op[read];
    if (!this.it.isRich || (op !== K.GetAt && op !== K.GetWithin && op !== K.GetSlot)) return false;
    if (g.loop[g.block[read]] !== this.loop || g.count - read > 80) return false;
    for (let n = read + 1; n < g.count; n++) if (g.heap[n] === 0 && !writesNothing(g.op[n]) && !this.replace.has(n)) return false;
    return true;
  }

  private readonly replace = new Marked(16);

  /** Nobody can tell the difference. */
  private putInPlaceOf(read: i32, same: i32): i32 {
    const [op, from] = [g.op[read], g.input[4 * read + 1]];
    g.isAside[this.block] = true;
    if (op === K.GetAt) return this.replace.add(this.try(K.SetAt, Why.Bounds, Rep.None, from, g.input[4 * read + 2], same)), this.nothing;
    const n = this.add(op === K.GetWithin ? K.SetWithin : K.SetSlot, Rep.None, from, same);
    [g.unit[8 * n + 5], g.unit[8 * n + 7]] = [g.unit[8 * read + 5], g.unit[8 * read + 7]];
    this.replace.add(n);
    return this.nothing;
  }

  /** Of a function, a list or the like, or 0 */
  byNameInOther(o: i32, key: i32, kk: int): i32 {
    const likely = this.likely(o, 2);
    if (g.rep[o] !== Rep.Value || likely === 0 || (likely & ~(Seen.Loose | Seen.Closure | Seen.Array | Seen.Plain)) !== 0) return 0;
    if (this.has(Why.Kind) || this.isShielded || !this.mayBe(o, Type.Loose)) return 0;
    if (this.likely(key, kk) !== Seen.Text || !this.mayBe(key, Type.Text)) return 0;
    this.as(this.escaped(o), Type.Loose, K.AsLoose);
    this.servesAsName(key);
    return this.far(K.GetByName, Rep.Value, 0, o, this.asName(key));
  }

  /** In a literal */
  initNamed(o: i32, key: i32, value: i32): boolean {
    if (this.definesIndex(o, key, value)) return true;
    if (!fits(this.typeHere(o), Type.Plain) || this.likely(key, 2) !== Seen.Text || !this.mayBe(key, Type.Text) || this.has(Why.Kind)) return false;
    this.servesAsName(key);
    this.addNamed(this.escaped(o), key, value, Adding.Defines);
    return true;
  }

  setComputed(o: i32, computed: i32, value: i32, kk: int, strict: u16): boolean {
    if (!this.seemsPlain(o, 1)) return false;
    const key = this.isInherited(o, computed) || !this.staysInLoop(computed) ? this.nameForLoop(o, computed) : computed;
    const symbol = g.sample[key];
    if (symbol instanceof E.JSSymbol && !this.has(Why.Callee) && !this.isShielded) return this.setBySymbol(o, key, symbol, value, strict), true;
    if (!this.seemsName(key, kk)) return this.setIndexed(o, key, value, kk, strict);
    const few = g.op[key] === N.Phi ? this.namesFor(this.escaped(o), key, false) : [];
    const one = (name: Key): i32 => (this.setProperty(o, new Cache(name), value, strict, false), this.nothing);
    if (few.length > 0) return this.escaped(value), this.forEachName(key, few, one), true;
    const [name, seen] = [g.isConstant(key) ? E.keyOfString(g.sample[key] as string) : 0, g.sample[o]];
    const met = name === 0 || kk === 0 ? [] : this.fewForLoop(o, key);
    if (met.length > 0 && met.every(it => this.lookUp(it, name, false) !== null)) return this.shapedAs(o, met), one(name), true;
    const shape = this.shapeOf(o) ?? (seen instanceof E.Loose && !this.has(Why.Shape) ? seen.ownShape : null);
    const how = name === 0 || shape === null ? How.Constant : this.lookUp(shape, name, false)?.how;
    if (shape !== null && (how === How.Own || how === How.Adds)) {
      this.shaped(o, shape);
      this.setProperty(o, new Cache(name), value, strict, false);
      return true;
    }
    this.as(this.escaped(o), Type.Plain, K.AsPlain);
    const alike = this.shapesForLoop(o, key, true);
    if (alike.length > 0) {
      this.try(K.SetAtPlace, Why.Callee, Rep.None, o, this.placeAmong(alike, o, key, K.PlaceToWrite), this.escaped(value));
      for (const it of alike) for (let k = 0; k < it.count; k++) this.change(fieldOf(it.table.keys[k] as Key));
      return true;
    }
    this.servesAsName(key);
    const made = this.atFirst(o), [word, like] = [g.sample[key], this.shapeAtBirth(made) ?? (seen instanceof E.Loose ? seen.ownShape : null)];
    const lacks = (it: E.Shape): boolean =>
      typeof word === "string" && word !== "?" ? it.find(E.keyOfString(word)) < 0 : this.isMadeHere(made);
    const adds = this.listerOf(key) >= 0 ? this.listerOf(key) !== o : like !== null && lacks(like);
    if (adds) this.isFilledIn(o, key);
    if (adds) this.addNamed(o, key, value, strict !== 0 ? 1 : 0);
    else this.putInMap(o, key, this.escaped(value), K.SetNamed, strict);
    return true;
  }

  private setBySymbol(o: i32, key: i32, symbol: E.JSSymbol, value: i32, strict: u16): void {
    if (!g.isConstant(key)) this.demand(K.IsThis, Why.Callee, key, this.sew(symbol));
    const met = this.shapesOf(o) === null && this.frame.notes.timesAt(this.pc) <= 1 ? this.shapesMet(o) : [];
    if (met.length > 0 && met.length <= MOST_SHAPES && met.every(it => this.lookUp(it, symbol, false) !== null)) this.shapedAs(o, met);
    this.setProperty(o, new Cache(symbol), value, strict, false);
  }

  private addNamed(o: i32, given: i32, value: i32, how: u16): void {
    const key = this.asName(given), v = this.escaped(value), next = this.add(K.SuccessorBy, Rep.Part, 0, o, key);
    this.add(K.PutNext, Rep.None, o, v, next);
    g.unit[8 * this.far(K.AddNamed, Rep.None, o, key, v, next) + 5] = how;
  }

  private setIndexed(o: i32, key: i32, value: i32, kk: int, strict: u16): boolean {
    if (this.likely(o, 1) !== Seen.Plain || this.likely(key, kk) !== Seen.Int) return false;
    this.as(this.escaped(o), Type.Plain, K.AsPlain);
    const i = this.int(key, kk);
    if (this.isMadeHere(o)) this.isFilledIn(o, key);
    const at = this.isMadeHere(o) ? 0 : this.placeByShape(o, i, true);
    if (at === 0) this.putInMap(o, i, this.escaped(value), this.isMadeHere(o) ? K.AddIndexed : K.SetIndexed, strict);
    else this.try(K.SetAtPlace, Why.Callee, Rep.None, o, at, this.escaped(value)), this.change(Heap.Elements);
    return true;
  }

  /** A cache of its own for the symbol by which that one goes, if it is always the same. */
  bySymbol(c: Cache, key: i32): Cache | null {
    if (!(c.key instanceof E.JSSymbol) || this.has(Why.Callee) || (g.sample[key] !== c.key && g.sample[key] !== EMPTY) || g.rep[key] !== Rep.Value) return null;
    if (!g.isConstant(key)) this.demand(K.IsThis, Why.Callee, key, this.sew(c.key));
    return new Cache(c.key);
  }

  private get isOftenBeyond(): boolean {
    return this.has(Why.Bounds) && this.frame.notes.isOftenLeft(this.pc);
  }

  private seemsWide(s: i32): boolean {
    const seen = g.sample[s];
    return typeof seen === "string" && unitsOf(seen) instanceof Wide;
  }

  /** The program goes over long texts of both kinds. */
  private mayBeEither(s: i32): boolean {
    const seen = g.sample[s];
    if (typeof seen !== "string" || seen.length < LONG_TEXT) return false;
    return (widths |= this.seemsWide(s) ? 2 : 1) === 3;
  }

  /** What is to find its units ahead of a loop, or 0. */
  private unitsAhead(s: i32): int {
    const [seen, notes] = [g.sample[s], this.frame.notes];
    if (typeof seen !== "string" || !(unitsOf(seen) instanceof Narrow) || notes.hasBeenEarly(this.pc, K.UnitsOf) || notes.hasBeenEarly(this.pc, K.PartIn)) return 0;
    return unitsOf(seen).length === seen.length && !notes.hasBeenEarly(this.pc, K.WholeUnits) ? K.WholeUnits : K.UnitsOf;
  }

  codeAt(s: i32, i: i32): i32 {
    if (this.is(i, 0) && this.onlyUnit(s) !== 0) return this.onlyUnit(s);
    const isText = this.text(s);
    if (!this.isOftenBeyond) {
      const unit = this.guarded(this.compute(this.seemsWide(s) ? K.WideCodeAt : K.CharCodeAt, Rep.Int, s, i, Heap.Nothing, Why.Bounds), isText);
      if (unit === g.count - 1) [g.unit[8 * unit + 6], g.unit[8 * unit + 7]] = [Number(this.mayBeEither(s)), this.unitsAhead(s)];
      return this.range(unit, 0, 65535);
    }
    const n = this.guarded(this.compute(K.CodeOrNaN, Rep.Value, s, i), isText);
    g.can[n] = Seen.Number;
    return n;
  }

  codePointAt(s: i32, i: i32): i32 {
    const isText = this.text(s);
    return this.range(this.guarded(this.compute(this.seemsWide(s) ? K.WidePointAt : K.CodePointAt, Rep.Int, s, i, Heap.Nothing, Why.Bounds), isText), 0, 0x10ffff);
  }

  charAt(s: i32, i: i32, ifBeyond: K): i32 {
    const isText = this.text(s);
    if (!this.isOftenBeyond) return this.compute(K.FromCharCode, Rep.Value, this.codeAt(s, i));
    this.relies ||= ifBeyond === K.CharOrNothing;
    const n = this.guarded(this.compute(ifBeyond, Rep.Value, s, i, ifBeyond === K.CharOrNothing ? Heap.Elements : Heap.Nothing, Why.Bounds), isText);
    g.can[n] = ifBeyond === K.CharOrNone ? Seen.Text : Seen.Text | Seen.Undefined;
    return n;
  }

  /** For `unbox`. 1: as a number. 2: as an integer too. */
  mayBeUnboxed(n: i32): i32 {
    const seen = this.frame.notes.seen[this.pc + 1];
    if (n === g.count - 1) g.unit[8 * n + 7] = !this.has(Why.Unboxed) || seen === Seen.Int ? 2 : Number(seen !== 0 && (seen & ~Seen.Number) === 0);
    return n;
  }

  private elementAt(op: K, rep: Rep, o: i32, i: i32, guard: i32): i32 {
    const it = this.compute(op, rep, o, i, this.elementsIn(o), Why.Bounds), n = this.guarded(op === K.GetAtOrNothing ? it : this.marked(it, o), guard);
    if (this.op === E.Op.GetElem) this.mayBeUnboxed(n);
    if (op !== K.GetAtOrNothing) this.isInside(i);
    return n;
  }

  /** `at`, or 0 */
  elementFromEitherEnd(o: i32, given: i32[]): i32 {
    const first = given.at(0) ?? 0;
    const isWhole = first !== 0 && g.rep[first] === Rep.Int, isPacked = !(g.sample[o] instanceof E.TypedArray) && this.isPackedHere(o, 0, isWhole);
    const seemsTyped = isWhole && g.sample[o] instanceof E.TypedArray && this.likely(o, 0) === Seen.Typed && this.mayBe(o, Type.Typed) && !this.has(Why.Kind) && !this.has(Why.Bounds);
    const typed = seemsTyped ? this.kindOfTyped(o) : 0;
    if (isPacked || typed !== 0) {
      const length = isPacked ? this.lengthOfDoubles(o) : this.lengthOfTyped(o), of = (op: K, a: i32, b: i32): i32 => this.compute(op, Rep.Int, a, b);
      const more = this.highest(first) < 0 ? length : this.lowest(first) >= 0 ? 0 : of(K.And, length, of(K.Shr, first, this.constant(31)));
      return this.elementOf(o, more === 0 ? first : of(K.AddWrap, more, first), isPacked ? Seen.Doubles : Seen.Typed, typed, false);
    }
    if (first === 0 || E.epochs.indexedProtos || this.has(Why.Kind) || this.has(Why.Bounds) || this.likely(o, 0) !== Seen.Array || !this.mayBe(o, Type.Array)) return 0;
    if (this.likely(first, 0) !== Seen.Int || (this.kinds(first) & Seen.Int) === 0 || g.rep[first] === Rep.Bool || g.sample[o] instanceof E.TypedArray) return 0;
    this.relies = true;
    const [i, seen] = [this.int(first), g.sample[o]];
    const isArray = this.array(o);
    const n = this.guarded(this.compute(K.GetFromEitherEnd, Rep.Value, o, i, this.elementsIn(o), Why.Bounds), isArray);
    return seen instanceof JSArray && seen.elems.length > 0 ? this.seen(n, seen.elems[0]) : n;
  }

  /** `at` of a text. 0 if it is left to the function. */
  unitFromEitherEnd(s: i32, first: i32): i32 {
    if (first === 0 || this.has(Why.Kind) || this.has(Why.Bounds) || this.likely(s, 0) !== Seen.Text || !this.mayBe(s, Type.Text)) return 0;
    if (this.likely(first, 0) !== Seen.Int || (this.kinds(first) & Seen.Int) === 0 || g.rep[first] === Rep.Bool) return 0;
    const i = this.int(first);
    if (this.highest(i) >= 0) return this.charAt(s, i, K.CharOrNothing);
    return this.charAt(s, this.compute(K.AddWrap, Rep.Int, this.lengthOfText(s), i), K.CharOrNothing);
  }

  private isInside(i: i32): void {
    if ((g.rep[i] !== Rep.Int && g.rep[i] !== Rep.Uint) || g.isConstant(i)) return;
    if (g.rep[i] === Rep.Int) this.isBetween(i, 0, E.MOST_QUICK);
    // A sum that has wrapped is not inside.
    const from = this.countedFrom(i);
    if (from !== i && g.rep[from] === Rep.Int && !g.isConstant(from) && g.block[from] >= this.loop) this.isBetween(from, 0 - this.beyond, E.MOST_QUICK - this.beyond);
  }

  private seemsBeyond(o: i32, key: i32): boolean {
    const [seen, at] = [g.sample[o], g.sample[key]];
    return g.op[key] === K.Length || g.op[key] === K.LengthOfQueue || (g.op[o] !== K.NewHoles && g.op[o] !== K.FewHoles && seen instanceof JSArray && (heldAsInt32(at) ? at >= lengthOf(seen) : lengthOf(seen) === 0));
  }

  private hasJustBeenRead(o: i32, key: i32): boolean {
    const i = g.rep[key] === Rep.Value ? this.found(this.recall(K.AsInt, key, 0, 0)) : key;
    return i !== 0 && this.recall(K.GetAt, o, i, this.epochs[this.elementsIn(o)]) !== 0;
  }

  /** It has been made with it, or this has long been going on without any need for more. */
  private hasRoom(o: i32): boolean {
    const op = g.op[this.atFirst(o)];
    return op === K.NewHoles || op === K.FewHoles || (this.frame.caller !== null && this.frame.notes.attempts > 0);
  }

  /** False if it takes the long way. */
  /** What a view makes of it */
  private numberFor(o: i32, value: i32, kv: int): i32 {
    if (g.rep[o] !== Rep.Value || this.likely(o, 1) !== Seen.Typed || !this.mayBe(o, Type.Typed) || !isUsualKind(this.elementsOf(o, this.lessonHere))) return value;
    const bool = this.asBool(value, kv);
    if (g.rep[bool] === Rep.Bool) return this.asCount(bool);
    if (g.rep[value] !== Rep.Value || !this.mayBeMissing(value, kv)) return value;
    this.as(o, Type.Typed, K.AsTyped);
    return this.compared(value);
  }

  /** Into a typed array that is not made. False if it has done nothing. */
  putNumber(o: i32, at: int, given: i32, k: int): boolean {
    if (!this.isTypedToBe(o) || !this.isPrivate(o) || this.itemAt(o, at) === 0 || !this.comesAsNumber(given, k)) return false;
    const kind = g.unit[8 * o + 6], it = kind >= Elem.F32 ? this.real(given, k) : this.bits(given, k);
    const single = (): i32 => (g.isConstant(it) ? this.real(this.constant(Math.fround(g.numberOf(it)))) : this.compute(K.Fround, Rep.Real, it));
    this.putInTyped(o, at, kind === Elem.F32 ? single() : kind === Elem.U8 ? this.range(this.compute(K.And, Rep.Int, it, this.constant(255)), 0, 255) : it);
    return true;
  }

  comesAsNumber(n: i32, k: int): boolean {
    return (this.likely(n, k) & ~Seen.Number) === 0 && (this.kinds(n) & Seen.Number) !== 0;
  }

  setElement(o: i32, name: i32, given: i32, named: int, which: int): boolean {
    const key = this.numberNamed(o, name) || name, kk = key === name ? named : 0;
    if (g.isConstant(key) && g.rep[key] === Rep.Int && this.putInArguments(o, g.low[key], given)) return true;
    if (g.isConstant(key) && g.rep[key] === Rep.Int && !E.epochs.indexedProtos && this.putInList(o, g.low[key], [given])) return (this.relies = true);
    if (g.isConstant(key) && g.rep[key] === Rep.Int && this.putNumber(o, g.low[key], given, which)) return true;
    const hasSeries = this.seemsToHaveSeries(o, 1, this.pc);
    const nth = hasSeries ? this.index(key, kk) || this.placeNamed(key, kk) : this.seemsFullArray(o, 1) ? this.placeNamed(key, kk) : 0;
    if (nth !== 0) {
      if (!hasSeries) this.isNoTable(o);
      const all = hasSeries ? this.listToFill(o, this.pc) : this.escaped(o);
      const mayBeBeyond = this.has(Why.Bounds) || this.frame.hasGoneBeyond(this.pc) || g.sample[all] === EMPTY;
      return this.putElement(all, nth, given, which, Seen.Array, 0, mayBeBeyond && !this.hasJustBeenRead(all, nth)), true;
    }
    this.isNoTable(o);
    const value = this.numberFor(o, given, which), kv = value === given ? which : 0;
    const isNumber = this.comesAsNumber(value, kv);
    const holders = isNumber && value === given && !this.isWary && !this.seemsBeyond(o, key) ? this.holdersOf(o, 1) : [];
    const at = holders.length === 0 ? 0 : this.index(key, kk);
    if (at !== 0 && holders.length === 1) this.putElement(o, at, value, kv, sortFor(holders[0]), holders[0].typed, false);
    else if (at !== 0) this.forEach(o, holders, false, it => (this.putElement(o, at, value, kv, sortFor(it), it.typed, false), this.nothing));
    if (at !== 0) return true;
    const isMixed = (this.likely(o, 1) & ~Seen.Nullish) !== Seen.Doubles || this.has(Why.Bounds);
    const either = isNumber && value === given && isMixed && this.meetsDoubles(o, 1) ? this.index(key, kk) : 0;
    if (either !== 0) {
      this.relies = true;
      this.array(o);
      this.try(K.PutNumber, Why.Bounds, Rep.None, o, either, this.real(value, kv));
      this.change(Heap.Lengths);
      return this.changeElement(o, either, Seen.Array, 0, false), true;
    }
    const met = this.lessonHere;
    const sort = E.epochs.indexedProtos ? 0 : this.sortOf(o, 1, met);
    const typed = sort === Seen.Typed ? this.elementsOf(o, met) : 0;
    const mayBeBeyond = this.has(Why.Bounds) || (sort === Seen.Array && (this.frame.hasGoneBeyond(this.pc) || (this.isWary && !this.hasRoom(o)) || this.seemsBeyond(o, key)));
    const isBeyond = mayBeBeyond && !(sort === Seen.Array && this.hasJustBeenRead(o, key));
    if (sort === 0 || (sort === Seen.Typed && typed === 0)) return isNumber && value === given && this.putInAnyList(o, key, value, kk, kv);
    if (sort === Seen.Text || (isBeyond && sort === Seen.Doubles)) return false;
    if ((sort !== Seen.Array && !isNumber) || (isBeyond && this.frame.notes.timesAt(this.pc) > 2)) return false;
    const i = this.index(key, kk);
    if (i === 0 || (value !== given && sort !== Seen.Typed)) return false;
    if (!isBeyond || sort !== Seen.Typed) return this.putElement(o, i, value, kv, sort, typed, isBeyond), true;
    const number = this.number(value), put = (): i32 => (this.putElement(o, i, number, 0, sort, typed, true), this.nothing);
    return number !== 0 && this.either(K.JBelow, i, this.lengthOfTyped(o), put, () => this.nothing) !== 0;
  }

  private putElement(o: i32, i: i32, value: i32, kv: int, sort: int, typed: int, isBeyond: boolean): void {
    if (sort === Seen.Array) {
      this.relies = true;
      this.showIsNoTable(o);
      const rep = isBeyond ? Rep.Value : g.rep[value];
      const isReal = rep === Rep.Real && this.origin(value) === value && !g.isConstant(value);
      if (isReal) this.noteRealIn(o);
      const wasBare = !isBeyond && this.isBare(o, i, value);
      if (rep === Rep.Bool && g.isConstant(value)) {
        this.try(g.low[value] === 0 ? K.SetAtFalse : K.SetAtTrue, Why.Bounds, Rep.None, o, i);
        this.isInside(i);
        return this.hasChangedIn(o, wasBare ? Heap.Elements : this.elementsIn(o), wasBare);
      }
      const appends = isBeyond && (g.op[this.atFirst(o)] === K.NewEmpty || g.op[i] === K.Length || g.op[i] === K.LengthOfQueue || (!(g.sample[o] instanceof E.JSArray) && (this.has(Why.Bounds) || this.frame.hasGoneBeyond(this.pc))));
      if (appends && g.isConstant(i) && g.low[i] < 4 && this.isStillEmpty(o)) for (let k = 0; k < g.low[i]; k++) this.add(K.Skip, Rep.None, o);
      const op = appends ? K.AppendAt : isBeyond ? K.SetAtOrBeyond : rep === Rep.Int ? K.SetAtInt : isReal ? this.boxesBy(value, K.SetAtReal, K.SetAtFraction) : K.SetAt;
      const n = this.try(op, Why.Bounds, Rep.None, o, i, rep === Rep.Int || isReal ? value : this.escaped(value));
      if (isBeyond) return this.hasChangedIn(o, Heap.Lengths), this.changeElement(o, i, sort, 0, wasBare);
      this.marked(n, o);
      this.isInside(i);
      return this.changeOne(o, i, sort, value, wasBare);
    }
    if (sort === Seen.Doubles) {
      this.as(o, Type.Doubles, K.AsDoubles);
      this.marked(this.try(K.SetDouble, Why.Bounds, Rep.None, o, i, this.real(value, kv)), o);
      return this.changeOne(o, i, sort, this.real(value, kv), true);
    }
    const kind = (typed - 1) & 15;
    const isRounded = kind === Elem.Clamped && g.rep[value] !== Rep.Int && (this.likely(value, kv) !== Seen.Int || this.has(Why.Kind));
    const given = kind >= Elem.F16 || isRounded ? this.real(value, kv) : kind === Elem.Clamped ? this.int(value, kv) : this.bits(value, kv);
    const v = isRounded ? this.range(this.compute(K.Clamp, Rep.Int, given), 0, 255) : kind === Elem.F16 ? this.compute(K.ToHalf, Rep.Int, given) : given;
    const op = kind === Elem.Clamped && this.lowest(v) >= 0 && this.highest(v) <= 255 ? K.Set8 : [K.Set8, K.Set8, K.SetClamped, K.Set16, K.Set16, K.Set32, K.Set32, K.Set16, K.SetFloat32, K.SetFloat64][kind];
    const block = this.blockOf(o, typed);
    const place = this.placeIn(o, typed, i);
    this.marked(this.try(op, Why.Bounds, Rep.None, block, place, kind === Elem.F32 && !g.isConstant(place) ? this.roundedAhead(v, kv) : v), o);
    this.isInside(i);
    const kept = kind <= Elem.U32 ? this.asStoredIn(kind, v) : kind === Elem.F64 ? v : kind === Elem.F32 ? this.compute(K.Fround, Rep.Real, v) : this.compute(K.RoundToHalf, Rep.Real, given);
    this.changeOne(o, i, sort, kept, false);
  }

  /** If nobody else gets to see it. See single.ts. */
  private roundedAhead(v: i32, kv: int): i32 {
    const [f, op, r] = [this.frame, g.op[v], this.unit(kv)];
    const seemsSingle = (n: i32): boolean => (g.isConstant(n) ? g.unit[8 * n + 4] !== 0 : g.op[n] === K.Fround || g.op[n] === K.GetFloat32 || g.op[n] === N.Phi);
    if (op !== K.AddReal && op !== K.SubReal && op !== K.MulReal && op !== K.DivReal) return v;
    if (!seemsSingle(g.input[4 * v + 1]) || !seemsSingle(g.input[4 * v + 2]) || kv === 0 || this.op !== E.Op.SetElem || r >= f.code.registers) return v;
    if (this.get(kv) !== v || r === this.unit(1) || r === this.unit(2) || f.course.terrain.isLive(this.after, r)) return v;
    const count = g.count, it = this.compute(K.Fround, Rep.Real, v);
    if (it >= count) g.unit[8 * it + 7] = 1;
    this.set(kv, it);
    return it;
  }

  fillWith(o: i32, given: i32[], isTyped: boolean): boolean {
    const isInt = (n: i32): boolean => g.rep[n] === Rep.Int || (g.rep[n] === Rep.Value && !g.isConstant(n) && this.likely(n, 0) === Seen.Int);
    const likely = g.rep[o] !== Rep.Value || this.has(Why.Bounds) || this.has(Why.Kind) || given.length === 0 || given.length > 3 ? 0 : this.likely(o, 0);
    if (likely === 0 || (likely & ~(isTyped ? Seen.Typed : Seen.Array | Seen.Doubles)) !== 0 || !this.mayBe(o, isTyped ? Type.Typed : Type.Array) || !given.slice(1).every(isInt)) return false;
    if (isTyped ? (this.likely(given[0], 0) & ~Seen.Number) !== 0 || (this.kinds(given[0]) & Seen.Number) === 0 || g.rep[given[0]] === Rep.Bool : E.epochs.indexedProtos) return false;
    const [from, to] = [given.length > 1 ? this.int(given[1]) : this.constant(0), given.length > 2 ? this.int(given[2]) : this.constant(0x7fffffff)];
    if (isTyped) this.as(o, Type.Typed, K.AsTyped);
    else this.array(o), this.showIsNoTable(o);
    this.try(isTyped ? K.FillTyped : K.FillList, Why.Bounds, Rep.None, o, this.escaped(given[0]), from, to);
    this.relies = true;
    if (isTyped) this.change(Heap.Bytes);
    else this.hasChangedIn(o, this.elementsIn(o));
    return true;
  }

  /** `set` or `copyWithin` of a typed array */
  copyInto(o: i32, given: i32[], isWithin: boolean): boolean {
    const isInt = (n: i32): boolean => g.rep[n] === Rep.Int || (g.rep[n] === Rep.Value && !g.isConstant(n) && this.likely(n, 0) === Seen.Int);
    if (g.rep[o] !== Rep.Value || this.likely(o, 0) !== Seen.Typed || !this.mayBe(o, Type.Typed) || given.length < (isWithin ? 2 : 1) || given.length > (isWithin ? 3 : 2)) return false;
    if (!given.every((n, k) => (k === 0 && !isWithin) || isInt(n))) return false;
    const items = !isWithin && this.isListToBe(given[0]) ? this.itemsOf(given[0]) : null;
    if (items !== null) return this.putAll(o, given.length > 1 ? given[1] : this.constant(0), items);
    if (!isWithin && (this.likely(given[0], 0) !== Seen.Typed || !this.mayBe(given[0], Type.Typed))) return false;
    const [a, b, c] = [isWithin ? this.int(given[0]) : this.escaped(given[0]), given.length > 1 ? this.int(given[1]) : this.constant(0), given.length > 2 ? this.int(given[2]) : this.constant(0x7fffffff)];
    this.as(this.escaped(o), Type.Typed, K.AsTyped);
    this.try(isWithin ? K.CopyWithin : K.SetTyped, Why.Bounds, Rep.None, o, a, b, isWithin ? c : 0);
    this.change(Heap.Bytes);
    return true;
  }

  /** The last comes first: if there is room for it, there is for all. */
  private putAll(o: i32, at: i32, items: i32[]): boolean {
    const typed = this.elementsOf(o, 0), kind = (typed - 1) & 15;
    if (typed === 0 || items.length === 0 || !items.every(n => g.rep[n] !== Rep.Bool && this.comesAsNumber(n, 0))) return false;
    const all = items.map<i32>(n => (kind >= Elem.F16 || (kind === Elem.Clamped && g.rep[n] !== Rep.Int) ? this.real(n) : this.bits(n)));
    const from = this.notNegative(this.int(at));
    this.escaped(o);
    for (let k = all.length - 1; k >= 0; k--) this.putElement(o, k === 0 ? from : this.compute(K.AddWrap, Rep.Int, from, this.constant(k)), all[k], 0, Seen.Typed, typed, false);
    return true;
  }

  /** `Atomics.load`, `store`, `add`, `sub` or `exchange` with an `Int32Array` */
  atomically(which: int, given: i32[]): i32 {
    const isInt = (n: i32): boolean => g.rep[n] === Rep.Int || (g.rep[n] === Rep.Value && this.likely(n, 0) === Seen.Int);
    const typed = given.length === (which === 0 ? 2 : 3) && given.slice(1).every(isInt) ? this.elementsOf(given[0], 0) : 0;
    if ((typed & 15) !== Elem.I32 + 1) return 0;
    const [block, i, v] = [this.blockOf(given[0], typed), this.int(given[1]), which === 0 ? 0 : this.int(given[2])];
    const place = this.placeIn(given[0], typed, i);
    if (which !== 0) this.try(K.GetInt32, Why.Bounds, Rep.Int, 0, block, place);
    const op = which === 0 ? K.AtomicLoad : which === 1 || which === 4 ? K.AtomicExchange : K.AtomicAdd;
    const n = this.try(op, Why.Bounds, Rep.Int, 0, block, place, which === 3 ? this.compute(K.SubWrap, Rep.Int, this.constant(0), v) : v);
    this.change(Heap.Bytes);
    return which === 1 ? v : n;
  }

  /** 1 or 0, or -1 if there is no telling */
  private isBig(how: int, says: i32): int {
    if ((how & Among.View) === 0 || says === 0) return (how & (Among.View | Among.Big)) === 0 ? 0 : 1;
    if (g.isConstant(says)) return E.toBoolean(g.constantIn(says)) ? 0 : 1;
    const seen = g.sample[says];
    if (g.rep[says] !== Rep.Value || typeof seen !== "boolean") return -1;
    this.demandThis(says, seen, Why.Kind);
    return seen ? 0 : 1;
  }

  /** What a `Buffer` takes without an error, or 0 */
  private fitting(v: i32, kind: Elem): i32 {
    if (kind === Elem.U32 && g.rep[v] === Rep.Uint) return v;
    if (g.rep[v] !== Rep.Int && this.likely(v, 0) !== Seen.Int) return 0;
    const n = this.int(v), least = [-128, 0, 0, -32768, 0, -2147483648, 0][kind], most = [127, 255, 255, 32767, 65535, 2147483647, 2147483647][kind];
    if (this.lowest(n) >= least && this.highest(n) <= most) return n;
    if (kind === Elem.U32) this.demand(K.IsPositive, Why.Bounds, n);
    else this.try(K.IsBelow, Why.Bounds, Rep.None, least === 0 ? n : this.compute(K.AddWrap, Rep.Int, n, this.constant(0 - least)), this.constant(most - least + 1));
    this.isBetween(n, least, most);
    return n;
  }

  /** The upper `bits` of the other order */
  private turned(n: i32, bits: int, op: K): i32 {
    const other = this.compute(K.Swap32, Rep.Int, n);
    return bits === 32 ? other : this.compute(op, Rep.Int, other, this.constant(32 - bits));
  }

  private meetsParts = false;

  private hasAllBytes(o: i32): boolean {
    const [seen, known] = [g.sample[o], this.recall(Fact.Typed, o, 0, 0)];
    this.meetsParts ||= this.has(Why.Overflow) || this.frame.notes.hasBeenEarly(this.pc, K.IsWhole);
    if (!(seen instanceof DataViewObject || seen instanceof E.Uint8Elements) || seen.whole !== seen.block) return false;
    return g.isConstant(o) || (!this.meetsParts && (known === 0 || this.found(known) <= 16));
  }

  /** Of so many bytes from there on */
  private roomIn(o: i32, isView: boolean, i: i32, size: int): i32 {
    const seen = g.sample[o], follows = isView && seen instanceof DataViewObject && seen.followsBlock;
    if (!follows && (g.block[o] >= this.loop || (g.isConstant(o) && g.isConstant(i)))) {
      const n = this.try(isView ? K.RoomInView : K.RoomIn, Why.Bounds, Rep.Int, 0, o, i);
      g.unit[8 * n + 5] = size;
      return n;
    }
    const isTyped = isView ? 0 : this.as(o, Type.Typed, K.AsTyped);
    const of = (op: K, x: int): i32 => this.guarded(this.compute(op, Rep.Int, o, 0, Heap.Nothing, Why.Kind, x), isTyped);
    return this.placeFrom(of(isView ? K.StartOfView : K.StartOfPart, 0), i, i, follows ? this.compute(K.SizeOfViewNow, Rep.Int, o, 0, Heap.Shapes, Why.Bounds, size - 1) : of(isView ? K.SizeOfView : K.SizeOfPart, size - 1), isTyped);
  }

  private halfAmongBytes(how: int, o: i32, given: i32[]): i32 {
    if ((how & Among.Writes) === 0) {
      const bits = this.amongBytes(how, o, given);
      return bits === 0 ? 0 : this.compute(K.OfHalf, Rep.Real, bits);
    }
    if (given.length < 2 || g.rep[given[1]] === Rep.Bool || !this.comesAsNumber(given[1], 0)) return 0;
    return this.amongBytes(how, o, given.map<i32>((n, k) => (k === 1 ? this.compute(K.ToHalf, Rep.Int, this.real(n)) : n)));
  }

  /** 0 if it is left to the function. */
  amongBytes(how: int, o: i32, given: i32[]): i32 {
    const [kind, isView, writes] = [(how & 15) as Elem, (how & Among.View) !== 0, (how & Among.Writes) !== 0];
    if (kind === Elem.F16) return this.halfAmongBytes(how - Elem.F16 + Elem.U16, o, given);
    const [place, value] = isView || !writes ? [given.at(0), given.at(1)] : [given.at(1), given.at(0)];
    if (g.rep[o] !== Rep.Value || (isView ? place === undefined : !this.mayBe(o, Type.Typed)) || (writes && value === undefined)) return 0;
    if (g.isConstant(o) && !(isView ? g.sample[o] instanceof DataViewObject : g.sample[o] instanceof E.Uint8Elements)) return 0;
    const isLong = kind >= Elem.I64;
    if (writes && isLong && g.rep[value!] !== Rep.Value) return 0;
    if (writes && !isLong && (g.rep[value!] === Rep.Bool || (this.likely(value!, 0) & ~Seen.Number) !== 0 || (this.kinds(value!) & Seen.Number) === 0)) return 0;
    const size = E.sizeOfElem(kind), index = place === undefined ? this.constant(0) : this.index(place, 0), i = index === 0 ? 0 : this.int(index);
    const isBig = i === 0 ? -1 : size === 1 ? 0 : this.isBig(how, given.at(writes ? 2 : 1) ?? 0);
    const v = !writes || isBig < 0 ? 0 : isLong ? this.escaped(value!) : kind >= Elem.F32 ? this.real(value!) : isView ? this.bits(value!) : this.fitting(value!, kind);
    if (isBig < 0 || (writes && v === 0)) return 0;
    const it = this.escaped(o), isWhole = this.hasAllBytes(it);
    const ofView = (): i32 => (g.isConstant(it) ? this.constant((g.sample[it] as DataViewObject).block) : this.compute(isWhole ? K.WholeOfView : K.BlockOfView, Rep.Part, it));
    const block = isView ? ofView() : this.blockOf(it, Elem.U8 + (isWhole ? 1 : 17));
    if (isWhole && !g.isConstant(it)) this.demand(K.IsWhole, Why.Overflow, block);
    const at = isWhole ? i : this.roomIn(it, isView, i, size);
    const there = (op: K, rep: Rep, what: i32): i32 => {
      const n = rep === Rep.None ? this.try(op, Why.Bounds, rep, block, at, what) : this.try(op, Why.Bounds, rep, 0, block, at);
      this.isInside(i);
      return n;
    };
    if (writes) {
      const float = kind === Elem.F64 ? (isBig === 1 ? K.PokeTurned64 : K.PokeFloat64) : isBig === 1 ? K.PokeTurned32 : K.PokeFloat32;
      const op = isLong ? K.PokeBig : kind >= Elem.F32 ? float : size === 4 ? K.Poke32 : size === 2 ? K.Poke16 : K.Set8;
      const n = there(op, Rep.None, isBig === 1 && kind < Elem.F32 ? this.turned(v, 8 * size, K.Shr) : v);
      if (isLong) [g.unit[8 * n + 5], g.unit[8 * n + 6]] = [isBig, isView ? 0 : kind === Elem.I64 ? 1 : 2];
      this.change(Heap.Bytes);
      return isView ? this.nothing : this.range(this.compute(K.AddWrap, Rep.Int, i, this.constant(size)), 0, 2147483647);
    }
    if (isLong) {
      const n = there(K.PeekBig, Rep.Value, 0);
      [g.unit[8 * n + 5], g.unit[8 * n + 6]] = [isBig, Number(kind === Elem.I64)];
      return this.seen(n, E.BIG_ZERO);
    }
    if (kind >= Elem.F32) return there(kind === Elem.F64 ? (isBig === 1 ? K.PeekTurned64 : K.PeekFloat64) : isBig === 1 ? K.PeekTurned32 : K.PeekFloat32, Rep.Real, 0);
    const raw = there(size === 4 ? K.Peek32 : size === 2 ? K.Peek16 : kind === Elem.I8 ? K.GetInt8 : K.GetUint8, Rep.Int, 0);
    if (size === 1) return this.range(raw, kind === Elem.I8 ? -128 : 0, kind === Elem.I8 ? 127 : 255);
    const word = size === 4 && isBig === 1 ? this.turned(raw, 32, K.Shr) : raw;
    if (size === 4) return kind === Elem.I32 ? word : this.compute(K.Or, Rep.Uint, word, this.constant(0));
    const sixteen = this.constant(16);
    const signed = isBig === 1 ? this.turned(raw, 16, K.Shr) : kind === Elem.U16 ? raw : this.compute(K.Shr, Rep.Int, this.compute(K.Shl, Rep.Int, raw, sixteen), sixteen);
    if (kind === Elem.I16) return this.range(signed, -32768, 32767);
    return this.range(isBig === 1 ? this.compute(K.And, Rep.Int, signed, this.constant(65535)) : raw, 0, 65535);
  }

  /** In an array that has just been made. */
  define(o: i32, key: i32, value: i32): boolean {
    if (g.isConstant(key) && g.rep[key] === Rep.Int && this.putInList(o, g.low[key], [value])) return true;
    const i = this.has(Why.Kind) || this.has(Why.Bounds) || !this.mayBe(o, Type.Array) ? 0 : this.index(key, 0);
    if (i === 0) return false;
    this.array(o);
    const hasRoom = g.op[o] === K.NewHoles || g.op[o] === K.FewHoles || (g.op[o] === K.Take && heldAsInt32(g.sample[i]) && !this.seemsBeyond(o, i));
    if (hasRoom && !this.has(Why.NoData)) {
      const [isInt, isReal] = [g.rep[value] === Rep.Int, g.rep[value] === Rep.Real && this.origin(value) === value && !g.isConstant(value)];
      const op = isInt ? K.SetAtInt : isReal ? this.boxesBy(value, K.SetAtReal, K.SetAtFraction) : K.SetAt;
      this.try(op, Why.NoData, Rep.None, o, i, isInt || isReal ? value : this.escaped(value));
      return this.change(this.elementsIn(o)), true;
    }
    this.try(g.op[o] === K.NewEmpty ? K.AppendAt : K.SetAtOrBeyond, Why.Bounds, Rep.None, o, i, this.escaped(value));
    this.change(Heap.Lengths);
    this.change(this.elementsIn(o));
    return true;
  }

  lengthOfArray(o: i32): i32 {
    if (this.isListToBe(o)) return this.constant(this.partsOf(o).length);
    if (this.isCopyToBe(o) || this.models.has(o)) return this.constant((g.sample[this.modelOf(o)] as JSArray).elems.length);
    const isArray = this.array(o);
    const n = this.range(this.guarded(this.compute(K.Length, Rep.Int, o, 0, Heap.Lengths, Why.Bounds), isArray), 0, E.MOST_ELEMENTS);
    return g.sample[o] instanceof JSArray ? this.seen(n, (g.sample[o] as JSArray).elems.length) : n;
  }

  /** How many entries it has, if it seems to be a list of names or a table that stays as it is. Else 0. */
  namesOn(list: i32, pc: int): int {
    const seen = g.isConstant(list) ? g.sample[list] : undefined;
    if (!(seen instanceof JSArray) || seen.sparse || seen.elems.length > LONGEST_TABLE || this.frame.notes.has(pc, Why.Label)) return 0;
    if (!hasStayed(seen, !this.it.isRich) || !this.takesTable(list)) return seen.elems.every(it => typeof it === "string" && isAtom(it)) ? seen.elems.length : 0;
    seen.flags |= TABLE;
    return seen.elems.length;
  }

  private isAheadOfLoops(n: i32): boolean {
    const isField = g.op[n] === K.GetWithin || g.op[n] === K.GetSlot;
    return g.block[n] < 0 || g.loop[g.block[n]] < 0 || (isField && !this.changesInLoops(g.heap[n] - 2) && this.isAheadOfLoops(this.holderOf(n)));
  }

  abstract changesInLoops(part: int): boolean;
  abstract changesInLoop(part: int, isSure: boolean): boolean;

  /** The table that it is taken for, or itself */
  asTable(o: i32, isAsked = false): i32 {
    const [seen, known, lists] = [g.sample[o], this.resolved(o), this.frame.notes.lists];
    if (known !== o || this.loop < 0 || !(seen instanceof JSArray) || seen.elems.length > LONGEST_TABLE || g.isConstant(o) || this.isMadeHere(o)) return known;
    if (this.has(Why.Label) || (isAsked && !this.endsShortLoop()) || !this.isAheadOfLoops(o) || !hasStayed(seen, !this.it.isRich)) return o;
    const [before, now] = [lists.get(this.pc), placeOf(seen)];
    lists.set(this.pc, before === undefined || before === now ? now : -1);
    return lists.get(this.pc) === now && this.takesTable(o) && before === now ? this.demandThis(o, seen, Why.Label) : o;
  }

  /** The part of the heap that it is in. After `namesOn`. */
  private partFor(list: i32, usual: int): int {
    const seen = g.sample[list] as JSArray;
    return this.it.isRich && (seen.flags & TABLE) !== 0 && hasStayed(seen, false) ? Heap.Tables : usual;
  }

  /** Ahead of a store */
  showIsNoTable(list: i32): void {
    const [isArray, seen] = [this.array(list), g.sample[list]];
    if (!this.it.isRich || !this.it.code.notes!.hasTables || g.isConstant(list) || this.isMadeHere(list) || this.has(Why.NoData)) return;
    if (!(seen instanceof JSArray) || (seen.flags & TABLE) === 0) this.guarded(this.demand(K.IsNoTable, Why.NoData, list), isArray);
  }

  private isStillEmpty(list: i32): boolean {
    if (g.op[list] !== K.NewEmpty || g.block[list] !== this.block) return false;
    for (let n = g.next[list]; n !== 0; n = g.next[n]) if (g.op[n] < N.Constant && disturbs[g.op[n]] !== 0) return false;
    return true;
  }

  /** After it */
  hasChangedIn(list: i32, part: int, sparesRows = false): void {
    if (g.isConstant(list)) this.isNoTable(list);
    this.sparesTables = g.isConstant(list) || this.isMadeHere(list) || this.recall(K.IsNoTable, list, 0, 0) !== 0;
    if (sparesRows) this.changeOnly(part);
    else this.change(part);
    this.sparesTables = false;
  }

  /** If not, the loop counts towards a plait that does. */
  abstract takesTable(list: i32): boolean;
  abstract goesOverTable(list: i32): void;
  abstract endsShortLoop(): boolean;
  /** If so, all is done again. */
  abstract isBetterWrittenOut(): boolean;

  isNoTable(list: i32): void {
    if (noteWritten(g.sample[list]) && this.it.isRich) this.isWrong = true;
  }

  noteWalk(list: i32, i: i32): void {
    if (!g.isConstant(list) || g.op[i] !== N.Phi || g.block[i] !== this.loop) return;
    const seen = g.sample[list];
    if (seen instanceof JSArray && !this.has(Why.Label) && hasStayed(seen, !this.it.isRich)) this.goesOverTable(list);
  }

  /** What is there, or 0 */
  nameOn(list: i32, i: i32): i32 {
    if (!g.isConstant(i) || g.low[i] < 0 || g.low[i] >= this.namesOn(list, this.pc)) return 0;
    const n = this.compute(K.GetAt, Rep.Value, list, i, this.partFor(list, this.elementsIn(list)), Why.Label);
    const it = (g.sample[list] as JSArray).elems[g.low[i]] as JS;
    return it instanceof E.PlainObject ? this.seen(n, it) : this.demandThis(n, it, Why.Label);
  }

  lengthAsked(list: i32): i32 {
    const count = this.namesOn(list, this.pc);
    if (count === 0) return this.lengthOfArray(list);
    this.demand(K.IsCount, Why.Label, this.compute(K.Length, Rep.Int, list, 0, this.partFor(list, Heap.Lengths), Why.Bounds), count);
    return this.constant(count);
  }

  setLength(o: i32, length: i32): boolean {
    const isInt = (this.likely(length, 3) & ~Seen.Int) === 0 && (this.kinds(length) & Seen.Int) !== 0 && g.rep[length] !== Rep.Bool;
    if (this.likely(o, 1) !== Seen.Array || !isInt || this.has(Why.Bounds) || this.has(Why.Kind) || !this.mayBe(o, Type.Array)) return false;
    this.isNoTable(o);
    this.showIsNoTable(this.escaped(o));
    const n = this.int(length, 3, Why.Kind), isLess = g.op[n] === K.Sub || g.op[n] === K.SubWrap || g.op[n] === K.Add || g.op[n] === K.AddWrap;
    this.try(isLess ? K.SetLength : K.CanResize, Why.Bounds, Rep.None, o, n);
    if (!isLess) this.add(K.Resize, Rep.None, o, n);
    this.hasChangedIn(o, Heap.Lengths);
    this.hasChangedIn(o, Heap.Elements);
    return true;
  }

  lengthOfText(o: i32): i32 {
    const [from, to] = this.groups.has(o) ? [g.input[4 * o + 2], g.input[4 * o + 3]] : [0, 0];
    if (to !== 0) return this.is(from, 0) ? to : this.range(this.compute(K.SubWrap, Rep.Int, to, from), 0, E.MAX_STRING_LENGTH);
    const isText = this.text(o);
    return this.range(this.guarded(this.compute(K.LengthOfText, Rep.Int, o), isText), 0, E.MAX_STRING_LENGTH);
  }

  lengthOfTyped(o: i32): i32 {
    const isTyped = this.as(o, Type.Typed, K.AsTyped);
    const isUsual = this.guarded(this.demand(K.HasUsualLength, Why.Bounds, o, 0, Heap.Shapes), isTyped);
    const [seen, known] = [g.sample[o], this.recall(Fact.Typed, o, 0, 0)];
    if ((seen instanceof E.TypedArray && seen.followsBlock) || (known !== 0 && (this.found(known) & FOLLOWS) !== 0)) return this.lengthNow(o, isUsual);
    const n = this.range(this.guarded(this.compute(K.LengthOfTyped, Rep.Int, o, 0, Heap.Shapes, Why.Bounds), isUsual), 0, E.MOST_QUICK);
    const count = g.isConstant(o) && !this.has(Why.Label) ? (g.sample[o] as E.TypedArray).usualLength() : 0;
    return count < 1 || count > LONGEST_TABLE || !this.takesTable(o) ? n : (this.demand(K.IsCount, Why.Label, n, count), this.constant(count));
  }

  /** All of them, if it has as few as the one that has been seen. Else null. */
  fewElements(array: i32, most: int): i32[] | null {
    const [known, seen] = [this.itemsOf(array), g.sample[array]];
    if (known !== null) return known.length <= most ? known : null;
    if (!(seen instanceof JSArray) || seen.sparse || seen.elems.length > most || seen.elems.includes(EMPTY) || this.frame.notes.timesAt(this.pc) > 0) return null;
    if (!this.mayBe(array, Type.Array) || seen.ownShape === E.NO_SHAPE) return null;
    const isArray = this.array(array);
    this.demand(K.IsCount, Why.Bounds, this.lengthOfArray(array), seen.elems.length);
    const at = (k: int): i32 => this.guarded(this.compute(K.GetAt, Rep.Value, array, this.constant(k), this.elementsIn(array), Why.Bounds), isArray);
    return seen.elems.map<i32>((it, k) => this.seen(at(k), it));
  }

  private countOfArguments(o: i32): i32 {
    return this.range(this.try(K.CountOfArguments, Why.Bounds, Rep.Int, 0, this.escaped(o)), 0, E.MOST_ELEMENTS);
  }

  /** `LengthOfArrayLike` of an object that is no array, or 0 */
  lengthOfLike(o: i32): i32 {
    if (this.isArgumentsToBe(o)) return this.constant(this.partsOf(o).length - 2);
    if (this.seemsArguments(o)) return this.countOfArguments(o);
    if (this.frame.notes.timesAt(this.pc) > 0) return 0;
    if (this.likely(o, 0) === Seen.Typed && this.mayBe(o, Type.Typed)) return this.lengthOfTyped(o);
    if (E.seriesOf(g.sample[o]) === null || !heldAsInt32(E.findData(g.constantIn(o), "length"))) return 0;
    const n = this.int(this.dataNamed(o, "length" as Key));
    return this.lowest(n) >= 0 ? n : this.range(this.compute(K.Max, Rep.Int, n, this.constant(0)), 0, MOST);
  }

  seemsQueue(o: i32, k: int): boolean {
    const seen = g.sample[o];
    if (g.rep[o] !== Rep.Value || this.has(Why.Bounds) || this.has(Why.Kind) || (this.likely(o, k) & ~(Seen.Array | Seen.OtherObject)) !== 0 || !this.mayBe(o, Type.Array)) return false;
    return seen instanceof JSArray ? seen.hasBeenShifted || (!seen.sparse && this.frame.notes.queuesAfter >= 0 && !g.isConstant(o)) : seen === EMPTY && this.frame.notes.queuesAfter >= 0;
  }

  getLength(given: i32, c: Cache): i32 {
    const o = this.asTable(given, true);
    if (this.isListToBe(o)) return this.frame.notes.overLists.add(this.pc), this.lengthOfArray(o);
    if (this.isArgumentsToBe(o)) return this.frame.notes.overLists.add(this.pc), this.constant(this.partsOf(o).length - 2);
    if (this.isCopyToBe(o)) return this.lengthOfArray(o);
    if (this.isMatchToBe(o) && this.patternOfMatch(o) !== null) return this.constant(this.patternOfMatch(o)!.groups);
    if (this.seemsMatch(o, false)) {
      const isArray = this.array(o);
      return this.range(this.guarded(this.compute(K.LengthOfMatch, Rep.Int, o, 0, Heap.Lengths, Why.Bounds), isArray), 0, E.MOST_ELEMENTS);
    }
    if (this.seemsNative(o)) {
      if (E.borrowingPays()) return this.lengthOfArray(o);
      const isArray = this.array(o);
      return this.range(this.guarded(this.compute(K.LengthOfNative, Rep.Int, o, 0, Heap.Lengths, Why.Bounds), isArray), 0, 0x7fffffff);
    }
    if (this.seemsArguments(o)) return this.countOfArguments(o);
    const items = this.itemsOf(o);
    if (items !== null) return this.constant(items.length);
    const all = this.has(Why.Bounds) ? 0 : this.thawed(o, 2);
    if (all !== 0) return this.lengthAsked(all);
    if (this.seemsQueue(o, 2)) {
      const isArray = this.array(o);
      const n = this.range(this.guarded(this.compute(K.LengthOfQueue, Rep.Int, o, 0, Heap.Lengths, Why.Bounds), isArray), 0, E.MOST_ELEMENTS);
      return g.sample[o] instanceof JSArray ? this.seen(n, (g.sample[o] as JSArray).length) : n;
    }
    const holders = this.holdersOf(o, 2);
    const of = (it: Holder): i32 => (it.typed === 0 ? this.lengthOfArray(o) : this.lengthOfTyped(o));
    if (holders.length > 0 && holders.every(it => it.typed !== 0)) return this.lengthOfTyped(o);
    if (holders.length > 0) return holders.length === 1 ? of(holders[0]) : this.forEach(o, holders, true, of);
    const met = this.lessonHere;
    const likely = this.likely(o, 2) & ~Seen.Nullish;
    const byMet = met === USUAL ? Seen.Array : met === 1 ? Seen.Text : met === 2 ? Seen.Typed : met === 0 && !c.isUsed ? EITHER : 0;
    const sort = this.has(Why.Bounds) || this.frame.notes.timesAt(this.pc) > 2 ? 0 : this.kinOf(o, 2) !== 0 ? this.kinOf(o, 2) : likely === 0 ? byMet : met === 255 && likely !== EITHER ? 0 : likely;
    const it = g.isConstant(o) ? g.sample[o] : undefined;
    if (typeof it === "string") return this.constant(it.length);
    if (it instanceof JSArray && it.lengthIsFixed && (it.flags & (E.O.Pinned | E.O.Guarded)) === 0) return this.constant(it.length);
    if (sort === Seen.Array && this.mayBe(o, Type.Array)) return this.lengthAsked(o);
    if (sort === EITHER && g.rep[o] === Rep.Value) return this.range(this.compute(K.LengthOfEither, Rep.Int, o, 0, Heap.Lengths, Why.Kind), 0, E.MAX_STRING_LENGTH);
    if (sort === Seen.Text && this.mayBe(o, Type.Text)) return this.lengthOfText(o);
    if (sort === Seen.Doubles && this.mayBe(o, Type.Doubles)) return this.lengthOfDoubles(o);
    if (sort === Seen.Typed && this.mayBe(o, Type.Typed)) return this.lengthOfTyped(o);
    if (this.seemsAnyList(o, 2)) {
      const isUsual = this.demand(K.IsUsualList, Why.Overflow, this.escaped(o), 0, Heap.Shapes);
      return this.range(this.guarded(this.compute(K.LengthOfList, Rep.Int, o, 0, Heap.Lengths, Why.Overflow), isUsual), 0, E.MOST_QUICK);
    }
    const isPlain = ((likely & ~(Seen.Plain | Seen.Closure)) === 0 && !fits(this.typeHere(o), Type.Array) && c.isUsed) || ((likely & ~(Seen.Plain | Seen.OtherObject)) === 0 && c.stage !== 0);
    const named = (mayBe: boolean): i32 => {
      const cases = mayBe ? this.casesOf(c, o, true) : [];
      return cases.length > 0 ? this.getBy(o, c, cases, this.isOpen) : this.withCache(this.far(K.LengthOfAny, Rep.Value, 0, this.escaped(o)), c);
    };
    if (likely !== (Seen.Array | Seen.Plain) || !c.isUsed || this.has(Why.Bounds) || this.frame.notes.timesAt(this.pc) > 4) return named(isPlain);
    const isArray = this.compute(K.IsArray, Rep.Bool, this.escaped(o));
    return this.either(K.JNotNought, isArray, 0, () => this.lengthOfArray(o), () => (this.narrow(o, ~(Seen.Array | Seen.Doubles)), named(true)));
  }

  /** Built-in iterators of that kind are their own iterators, step as ever and need no closing. */
  stepAsEver(steps: E.Steps): boolean {
    if (!realm.iteratorMethods.areIntact() || !realm.lackOfReturn.areIntact()) return false;
    const proto = realm.iteratorShapes[steps].proto!;
    for (const key of [E.symIterator, "next", "return"] as Key[]) E.consult(proto, null, key), this.rely(key, proto);
    return true;
  }

  iteratesPlainly(): boolean {
    if (!realm.arrayIterationIsPristine() || E.epochs.indexedProtos) return false;
    E.consult(realm.arrayIteratorProto, null, "return");
    this.rely(E.symIterator, realm.arrayProto);
    for (const key of ["next", "return"] as Key[]) this.rely(key, realm.arrayIteratorProto);
    return true;
  }
}

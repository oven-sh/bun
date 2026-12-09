"use dough";
// Fitted objects.
import { classesTakenBy, EMPTY, entryInOrder, finalOf, isTakenBy, stageOf, takenBy, takesAll } from "dough";
import * as E from "../index.ts";
import { Cache, Closure, JSObject, Loose, NO_SHAPE, P, Shape } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { K, Type } from "./cases.ts";
import { fits, g, Heap, N, Rep, Staged } from "./graph.ts";
import { Fitting } from "./natives.ts";
import { kindOf, NO_CELL, Seen, Why } from "./notes.ts";
import { fieldOf, writtenField } from "./fields.ts";
import { Birth, Case, How, isLoose, isNew, MOST_STAGED, Places } from "./places.ts";
import { Fact, isFit } from "./state.ts";

/** As in compiler/stages.ts */
const STAGED = 32768;
/** As in compiler/layout.ts */
const NO_CLASS = 15 * 65537;
/** What unit 5 says for it, if the field takes it */
const otherFor = (v: JS, takes: int): int => (v === undefined ? (takes & 1) * 10 : v === null ? takes & 2 : typeof v === "boolean" && (takes & 4) !== 0 ? (v ? 7 : 6) : 0);
const cellFor = (classes: u32): K => (classes >>> 16 === (classes & 0xffff) && classes >>> 16 >= STAGED ? K.PutOneInField : K.PutCellInField);
const hasMetLoose = (c: Cache): boolean => c.links.some(it => it.own !== NO_SHAPE || isLoose(it.known) || isLoose(it.other));

export abstract class Stages extends Places {
  /** The next field that is written is new to what is at this stage. */
  private comesFrom = 0;

  /** With which stitch it is put in the field for certain, times 256, plus what unit 5 says. 0: it is not. */
  private howToPut(entry: u32, part: i32): int {
    const [form, rep, takes, seen] = [Math.max((entry & 15) - 10, 0), g.rep[part], takenBy(entry), g.isConstant(part) ? g.constantIn(part) : g.sample[part]];
    if (form !== 0) return (form === 1 ? rep === Rep.Int : form === 2 ? rep === Rep.Bool : rep === Rep.Int || rep === Rep.Real) ? (K.PutIntInField + form - 1) * 256 : 0;
    if (entry === 0 || ((entry >>> 4) & 8191) > 504) return 0;
    if (rep === Rep.Int && (takes & 8) !== 0) return K.BoxIntInField * 256;
    const fixed = g.isConstant(part) ? otherFor(seen as JS, takes) : 0;
    if (fixed !== 0) return K.PutOtherInField * 256 + fixed;
    if (takesAll(entry)) return K.PutAnyInField * 256;
    if (rep === Rep.Real && (takes & 16) !== 0) return K.BoxedInField * 256;
    const shown = this.recall(K.IsTaken, part, entry | 0, this.epochs[Heap.Shapes]);
    if (shown !== 0) return K.PutCellInField * 256 + this.more(shown);
    const [op, classes, its] = [g.op[part], classesTakenBy(entry), STAGED + g.unit[8 * part + 3]];
    if (isFit(part)) return op !== K.FittedFrom && this.stageHere(part) === g.unit[8 * part + 3] && its >= (classes & 0xffff) && its <= classes >>> 16 ? K.PutCellInField * 256 : 0;
    const isWritten = (op >= K.NewEmpty && op <= K.List4) || (op >= K.List5 && op <= K.BegunWithMany);
    const isList = isWritten || op === K.NewHoles || op === K.FewHoles || op === K.CopyOf;
    const like = isList ? E.newArray([]) : g.op[part] === N.Unborn ? null : g.type[part] === Type.Plain ? new E.PlainObject(NO_SHAPE, 2) : g.type[part] === Type.Closure && seen instanceof Closure ? seen : null;
    return like !== null && isTakenBy(entry, like) ? K.PutCellInField * 256 : 0;
  }

  /** What the object that waits is going to have in that field */
  madeToFit(o: i32, shape: Shape, slot: int, value: i32): i32 {
    const mayFit = g.unit[8 * o] === K.New2 && g.unit[8 * o + 6] >= E.Born.Fits && shape.stage !== 0 && this.frame.notes.timesAt(this.pc) <= 2;
    const it = new Case(shape, How.Own, slot, undefined), isSaid = this.op === E.Op.SetProp || this.op === E.Op.InitProp;
    it.entry = mayFit && isSaid && g.op[value] !== N.Unborn ? entryInOrder(shape.stage, slot >>> 0) : 0;
    if (it.entry === 0 || this.howToPut(it.entry, value) !== 0) return value;
    if (it.form !== 0) return this.suits(it, value) ? this.asField(it, value) : value;
    const [likely, takes, seen] = [this.likely(value, 3), takenBy(it.entry), g.sample[value]];
    if (g.rep[value] !== Rep.Value || this.has(Why.Bounds)) return value;
    if (likely === Seen.Int) return (takes & 8) !== 0 && !this.has(Why.Kind) ? this.int(value) : value;
    const others = likely & NO_CELL || ((takes & 2) !== 0 ? Seen.Null : (takes & 1) !== 0 ? Seen.Undefined : 0);
    const which = others === 0 ? 0 : others === Seen.Null && (takes & 2) !== 0 ? 1 : others === Seen.Undefined && (takes & 1) !== 0 ? 2 : -1;
    if (which < 0 || (seen !== EMPTY && (kindOf(seen) & NO_CELL) === 0 && !isTakenBy(it.entry, seen))) return value;
    const [n, classes] = [this.try(K.IsTaken + which, Why.Bounds, Rep.None, value), classesTakenBy(it.entry)];
    [g.unit[8 * n + 3], g.unit[8 * n + 4]] = [classes & 0xffff, (classes >>> 16) - (classes & 0xffff)];
    this.note(K.IsTaken, value, it.entry | 0, this.epochs[Heap.Shapes], n, [0, 2, 10][which]);
    return value;
  }

  /** False if it has done nothing. */
  private fitHere(n: i32, it: Birth): boolean {
    const shape = it.shapes![0], final = new Fitting(shape, g.unit[8 * n + 6]).final;
    const entries = it.parts.map<u32>((_, k) => entryInOrder(shape.stage, k >>> 0)), ways = it.parts.map<int>((part, k) => this.howToPut(entries[k], part));
    if (entryInOrder(final, 0) === 0 || ways.includes(0)) return false;
    const given = (part: i32, op: int): i32 => (op === K.PutOtherInField ? 0 : op === K.PutRealInField ? this.real(part) : op === K.PutIntInField || op === K.PutTruthInField || op === K.BoxIntInField ? part : this.boxed(part));
    const values = it.parts.map<i32>((part, k) => given(part, ways[k] >> 8));
    [g.op[n], g.type[n], g.can[n], g.unit[8 * n + 3], g.unit[8 * n + 4]] = [K.BornFitted, Type.Value, Seen.OtherObject, shape.stage, final];
    [g.input[4 * n + 1], g.unit[8 * n + 2]] = [0, this.isSteady(n, shape) ? Staged.Lasts : 0];
    g.append(this.block, n);
    for (const [k, value] of values.entries()) {
      const [op, other] = [ways[k] >> 8, ways[k] & 255];
      const isNought = op === K.PutOtherInField ? (takenBy(entries[k]) & 32) !== 0 && other === (entries[k] & 15) : (op === K.PutIntInField || op === K.PutTruthInField) && g.isConstant(value) && g.low[value] === 0;
      if (isNought) continue;
      const put = this.add(op === K.PutCellInField ? cellFor(classesTakenBy(entries[k])) : op, Rep.None, n, value), at = 8 * put;
      [g.exit[put], g.unit[at], g.unit[at + 3], g.unit[at + 4], g.unit[at + 5], g.unit[at + 6], g.unit[at + 7]] = [-1, Staged.IsShown, shape.stage, shape.stage, other, shape.stage, k];
    }
    return (this.hasFitted = it.isShared = true);
  }

  fit(n: i32, it: Birth): void {
    if (this.fitHere(n, it)) return;
    for (const [k, part] of it.parts.map<i32>(each => this.boxed(each)).entries()) g.unit[8 * this.add(K.Put, Rep.None, part) + 5] = k;
    [g.op[n], g.type[n], g.can[n], g.unit[8 * n + 5]] = [K.FittedFrom, Type.Value, Seen.Plain | Seen.OtherObject, this.sew(new Fitting(it.shapes![0], g.unit[8 * n + 6]))];
    g.input[4 * n + 1] = 0;
    g.append(this.block, n);
    this.hasFitted = it.isShared = true;
  }

  fitIfShared(o: i32): void {
    if (g.op[o] === N.Unborn && g.unit[8 * o] === K.New2 && g.unit[8 * o + 6] >= E.Born.Fits && !this.isPrivate(o)) this.bear(o);
  }

  fitAtOnce(n: i32): void {
    this.atOnce.add(this.births.get(n)!.site);
    this.isWrong = true;
  }

  hasGotTo(o: i32, shape: Shape, guard: i32): void {
    if (shape.stage === 0) return;
    this.note(Fact.Stage, o, this.lastLeft, this.epochs[Heap.Shapes], guard, shape.stage);
    if (this.isSteady(o, shape)) this.note(Fact.LastingStage, o, 0, 0, guard, shape.stage);
  }

  private trusts(stages: int[]): boolean {
    if (stages.some(it => E.knownStages[it]!.isLeft)) return false;
    this.relies = true;
    for (const it of stages) {
      E.knownStages[it]!.isTrusted = true;
      this.it.trusted.add(E.knownStages[it]!);
    }
    return true;
  }

  /** The entry that says at which stage it is, or 0 */
  private stageShown(o: i32): i32 {
    const known = this.recall(Fact.Stage, o, this.lastLeft, this.epochs[Heap.Shapes]);
    const lasting = known === 0 ? this.recall(Fact.LastingStage, o, 0, 0) : 0;
    return lasting !== 0 && this.trusts([this.more(lasting)]) ? lasting : known;
  }

  stageHere(o: i32): int {
    const known = this.stageShown(o);
    return known === 0 ? 0 : this.more(known);
  }

  private spillOf(o: i32, c: Cache): i32 {
    if (g.rep[o] !== Rep.Value || g.op[o] === N.Unborn || (this.kinds(o) & Seen.OtherObject) === 0 || fits(this.typeHere(o), Type.Loose)) return o;
    const [stage, here, epoch] = [Math.max(c.beside - 1, 0), this.stageHere(o), Math.max(this.lastLeft, this.epochs[Heap.Shapes]) | 0];
    if (here !== 0 && here !== stage) return o;
    const known = this.recall(K.SpillOf, o, stage, epoch);
    if (known !== 0) return this.found(known);
    if (c.beside === 0) return o;
    this.frame.notes.isMixed = true;
    const [n, seen] = [this.add(K.SpillOf, Rep.Value, 0, this.escaped(o)), g.sample[o]];
    [g.unit[8 * n + 5], g.heap[n], g.can[n]] = [stage, Heap.Shapes + 2, this.kinds(o) | Seen.Plain];
    this.note(K.SpillOf, o, stage, epoch, n);
    return this.seen(n, seen instanceof E.Fitted && (stageOf(seen) === 0 || stageOf(seen) === stage) && (seen.flags & E.O.Declared) === 0 ? (seen.spill ?? seen) : seen);
  }

  casesBeside(c: Cache, o: i32, reads: boolean): Case[] {
    const cases = this.casesOf(c, (this.holder = this.spillOf(o, c)), reads);
    const isPlain = (it: Case): boolean => it.isStaged || (it.how !== How.Adds && it.how !== How.OwnAccessor);
    return this.holder === o || cases.every(isPlain) ? cases : this.casesOf(c, (this.holder = o), reads);
  }

  casesByStage(c: Cache, o: i32, reads: boolean): Case[] {
    const [seen, notes, here] = [g.sample[o], this.frame.notes, this.stageHere(o)], known = here || this.stagesShown(o);
    const op = E.opAt(this.frame.code, this.pc);
    if (reads ? op !== E.Op.GetProp && op !== E.Op.GetLength : op !== E.Op.SetProp) return this.methodsOf(c, reads);
    if (!notes.stages.has(this.pc)) notes.stages.set(this.pc, []);
    const left = notes.stages.get(this.pc)!, all: Case[] = [];
    const cached = c.links.flatMap<int>(it => [it.known.stage, it.other.stage]).filter(E.isStageInUse);
    const hasNoneAt = g.op[o] === K.SpillOf ? g.unit[8 * o + 5] : -1;
    const met = here !== 0 ? [here] : known !== 0 ? this.stagesIn(known as i32) : [seen instanceof E.Fitted ? stageOf(seen) : 0, c.stage, c.otherStage, ...left, ...cached];
    const meetsLeft = known === 0 && hasNoneAt < 0 && [...met, seen instanceof E.Fitted ? finalOf(seen) : 0].some(stage => E.forsaken.has(stage));
    for (const stage of known === 0 ? met : []) if ((E.mingled.get(stage) ?? 0) > 1) notes.meetsLooseAt(this.pc, stage);
    const meetsLoose = known === 0 && !meetsLeft && (hasNoneAt >= 0 || this.meetsLoose(o, c)), others = meetsLoose ? this.casesOf(c, o, reads, true) : [];
    notes.isMixed ||= meetsLeft || meetsLoose;
    let isOpen = meetsLeft || notes.timesAt(this.pc) > MOST_STAGED + 2 || (others.length > 0 ? this.isOpen : meetsLoose || left.includes(0) || (known === 0 && c.isFull));
    for (const stage of new Set<int>(met)) {
      if (stage === 0) continue;
      const shape = E.shapeAtStage(stage), it = shape?.stage === stage ? this.lookUp(shape!, c.key, reads) : null;
      if (it?.how === How.Own) it!.entry = entryInOrder(stage >>> 0, it!.slot >>> 0);
      const isOdd = it === null || it.how === How.OwnAccessor || (it.how === How.Own ? it.entry === 0 : stage !== hasNoneAt && E.keysBeside.has(c.key as E.Name));
      const like = isOdd ? undefined : all.find(other => other.how === it!.how && other.slot === it!.slot && other.what === it!.what && other.entry === it!.entry && other.shapes.length < (reads || it!.form !== 0 || it!.entry === 0 || takesAll(it!.entry) ? 3 : 1));
      notes.isMixed ||= isOdd;
      if (isOdd || (like === undefined && all.length === MOST_STAGED)) isOpen = true;
      else if (like !== undefined) like.shapes.push(shape!);
      else all.push(it!), (it!.isStaged = true);
    }
    this.isOpen = isOpen;
    return all.length === 0 && (hasNoneAt < 0 || others.length === 0) ? this.methodsOf(c, reads) : all.concat(others);
  }

  /** Who touches a field looks for itself. */
  atStage(o: i32, it: Case): i32 {
    const v = this.escaped(o);
    return it.how === How.Own || this.shownAt(v, it) !== 0 ? 0 : this.inField(it, K.IsAtStage, Rep.None, v, 0);
  }

  /** What has shown that it is at one of these stages, or 0 */
  private shownAt(v: i32, it: Case): i32 {
    const isAmong = (stage: int): boolean => it.shapes.some(each => each.stage === stage);
    const one = this.stageShown(v);
    if (one !== 0) return isAmong(this.more(one)) ? this.found(one) : 0;
    const some = it.shapes.length === 1 ? 0 : this.stagesShown(v);
    return some !== 0 && this.stagesIn(some).every(isAmong) ? this.found(some) : 0;
  }

  /** The entry that says at one of which stages it is, or 0 */
  private stagesShown(v: i32): i32 {
    const now = this.recall(Fact.Stages, v, this.lastLeft, this.epochs[Heap.Shapes]), lasting = now === 0 ? this.recall(Fact.LastingStages, v, 0, 0) : 0;
    return lasting !== 0 && this.trusts(this.stagesIn(lasting)) ? lasting : now;
  }

  private stagesIn(entry: i32): int[] {
    return [6, 3, 4].map<int>(k => g.unit[8 * this.more(entry) + k]);
  }

  /** `n` has their stages. */
  isAtOneOf(v: i32, it: Case, guard: i32, n: i32): void {
    if (it.shapes.length === 1) return this.hasGotTo(v, it.shape, guard);
    this.note(Fact.Stages, v, this.lastLeft, this.epochs[Heap.Shapes], guard, n);
    if (this.staysAt(v, it) !== 0) this.note(Fact.LastingStages, v, 0, 0, guard, n);
  }

  /** What a constructor gets to fill in */
  expectNew(self: i32): void {
    const seen = g.sample[self], stage = seen instanceof E.Fitted && this.frame.code.isConstructor && !this.has(Why.Early) ? stageOf(seen) : 0;
    const shape = E.shapeAtStage(stage);
    if (shape?.count === 0 && shape.stage === stage) g.why[this.inField(new Case(shape, How.Method, 0, undefined), K.IsAtStage, Rep.None, self, 0)] = Why.Early;
  }

  private goTo(v: i32, to: Shape): void {
    const n = this.try(K.GoToStage, Why.Bounds, Rep.None, v);
    [g.unit[8 * n], g.unit[8 * n + 6], g.unit[8 * n + 7], this.comesFrom] = [this.isSteady(v, to) ? Staged.Lasts : 0, this.comesFrom, to.stage, 0];
    this.change(Heap.Shapes);
    this.hasGotTo(v, to, n);
  }

  private inField(it: Case, op: K, rep: Rep, a: i32, b: i32): i32 {
    if (this.comesFrom !== 0) this.goTo(a, it.shape);
    const [v, isOne] = [a || b, it.shapes.length === 1], shown = this.shownAt(v, it);
    const n = this.try(isOne ? op : op + K.ValueInFields - K.ValueInField, Why.Shape, rep, a, b);
    [g.unit[8 * n], g.unit[8 * n + 3], g.unit[8 * n + 4], g.unit[8 * n + 6], g.unit[8 * n + 7]] = [(shown !== 0 ? Staged.IsShown : 0) | this.staysAt(v, it), it.stage(1), it.stage(2), it.stage(0), it.slot];
    if (op === K.IsAtStage) g.heap[n] = Heap.Shapes + 2;
    this.narrow(v, Seen.OtherObject);
    if (shown !== 0) return this.guarded(n, shown);
    this.isAtOneOf(v, it, n, n);
    return n;
  }

  staysAt(v: i32, it: Case): int {
    return it.shapes.every(shape => this.isSteady(v, shape)) ? Staged.Lasts : 0;
  }

  getField(o: i32, key: Key, it: Case, guard: i32): i32 {
    const [v, name, heap, seen] = [this.escaped(o), this.sewKey(key), fieldOf(key), g.sample[o]];
    const known = this.recall(K.GetData, v, name, this.epochs[heap]);
    if (known !== 0) return this.found(known);
    const n = this.guarded(this.inField(it, K.ValueInField + it.form, [Rep.Value, Rep.Int, Rep.Bool, Rep.Real][it.form], 0, v), guard);
    if (it.form === 2) this.range(n, 0, 1);
    g.heap[n] = heap + 2;
    this.note(K.GetData, v, name, this.epochs[heap], n);
    return seen instanceof E.Fitted ? this.seen(n, E.findData(seen, key as E.Name)) : n;
  }

  private asField(it: Case, value: i32): i32 {
    return it.form === 1 ? this.int(value) : it.form === 2 ? this.bool(value) : this.real(value);
  }

  private suits(it: Case, value: i32): boolean {
    const [rep, wanted] = [g.rep[value], [0, Seen.Int, Seen.Bool, Seen.Number][it.form]];
    const isWide = (rep === Rep.Long || rep === Rep.Uint) && !g.isConstant(value) && !this.has(Why.Kind);
    if (rep !== Rep.Value) return it.form === 1 ? rep === Rep.Int || isWide : it.form === 2 ? rep === Rep.Bool : it.form === 3 && rep !== Rep.Bool;
    return !g.isConstant(value) && !this.has(Why.Kind) && (this.kinds(value) & wanted) !== 0;
  }

  /** False if it has done nothing. */
  private putValue(v: i32, it: Case, value: i32): boolean {
    const [takes, classes, likely, seen] = [takenBy(it.entry), classesTakenBy(it.entry), this.likely(value, 3), g.sample[value]];
    const put = (op: K, what: i32, other: int): boolean => ((g.unit[8 * this.inField(it, op, Rep.None, v, what) + 5] = other), true);
    if (((it.entry >>> 4) & 8191) > 504) return false;
    if (g.rep[value] === Rep.Int && (takes & 8) !== 0) return put(K.BoxIntInField, value, 0);
    const fixed = g.isConstant(value) ? otherFor(g.constantIn(value), takes) : 0;
    if (fixed !== 0) return put(K.PutOtherInField, 0, fixed);
    if (takesAll(it.entry)) return put(K.PutAnyInField, this.value(value), 0);
    const other = otherFor((likely & Seen.Nullish) === Seen.Undefined || (takes & 2) === 0 ? undefined : null, takes);
    if ((takes & 8) !== 0 && (classes === NO_CLASS || ((likely & Seen.Number) !== 0 && (likely & ~NO_CELL) === 0))) {
      if (likely === Seen.Int && (takes & 16) === 0 && other === 0 && !this.has(Why.Kind)) return put(K.BoxIntInField, this.int(value), 0);
      return put((takes & 16) !== 0 ? K.BoxedInField : K.WholeInField, this.value(value), other);
    }
    const isRefused = seen !== EMPTY && (kindOf(seen) & NO_CELL) === 0 && !isTakenBy(it.entry, seen);
    if (this.has(Why.Bounds) || isRefused || it.shapes.length > 1 || g.rep[value] !== Rep.Value || (likely & (Seen.Number | Seen.Bool)) !== 0) return false;
    g.unit[8 * this.inField(it, K.PutCellInField, Rep.None, v, value) + 5] = other;
    g.op[g.last[this.block]] = cellFor(classes);
    return true;
  }

  /** The same */
  putField(o: i32, key: Key, it: Case, value: i32): boolean {
    const [v, isNew] = [this.escaped(o), this.comesFrom !== 0];
    if (this.frame.notes.timesAt(this.pc) > MOST_STAGED + 2 || (it.form === 0 ? !this.putValue(v, it, value) : !this.suits(it, value))) return false;
    if (it.form !== 0) this.inField(it, K.PutIntInField + it.form - 1, Rep.None, v, this.asField(it, value));
    if (isNew) g.why[g.last[this.block]] = Why.Grown;
    this.change(isNew ? fieldOf(key) : writtenField(key));
    this.note(K.GetData, v, this.sewKey(key), this.epochs[fieldOf(key)], value);
    return true;
  }

  meetsLoose(o: i32, c: Cache): boolean {
    return g.sample[o] instanceof Loose || hasMetLoose(c) || (this.frame.notes.stages.get(this.pc)?.includes(0) === true && this.frame.notes.shapes.has(this.pc));
  }

  setFitted(o: i32, c: Cache, value: i32, strict: u16): void {
    if (!this.has(Why.NoData)) return this.setField(o, c, value, false);
    g.unit[8 * this.withCache(this.far(K.SetAny, Rep.None, this.escaped(o), this.escaped(value)), c) + 3] = strict;
  }

  /** False if it has done nothing. */
  toNextStage(o: i32, key: Key, from: Shape, to: Shape, value: i32): boolean {
    if (from.stage === 0 || to.stage === 0 || this.has(Why.Bounds)) return false;
    const v = this.escaped(o), it = new Case(to, How.Own, from.count, undefined);
    it.entry = this.frame.notes.timesAt(this.pc) > MOST_STAGED ? 0 : entryInOrder(to.stage, from.count >>> 0);
    if (it.entry !== 0) {
      this.demand(K.HasNoSpill, Why.Bounds, v, 0, Heap.Slots);
      this.comesFrom = from.stage;
      if (this.putField(v, key, it, value)) return true;
      this.comesFrom = 0;
    }
    const n = this.try(K.NextStage, Why.Bounds, Rep.None, v, this.escaped(value));
    [g.unit[8 * n + 5], g.unit[8 * n + 6]] = [from.stage, to.stage];
    this.change(fieldOf(key));
    this.change(Heap.Shapes);
    this.narrow(v, Seen.OtherObject);
    this.hasGotTo(v, to, n);
    this.note(K.GetData, v, this.sewKey(key), this.epochs[fieldOf(key)], value);
    return true;
  }

  setField(o: i32, c: Cache, value: i32, defines: boolean): void {
    const v = this.escaped(o), before = E.shapeAtStage(this.stageHere(v));
    if (defines && c.links.length === 1 && (before ?? c.other) === c.other && this.toNextStage(v, c.key, c.other, c.after, value)) return;
    const n = this.withCache(this.try(K.SetField, Why.NoData, Rep.None, v, this.escaped(value)), c);
    g.unit[8 * n + 6] = Number(defines);
    const isOwn = (before?.find(c.key) ?? -1) >= 0, after = isOwn ? null : (before?.followedBy(c.key, P.All) ?? null);
    this.change(isOwn ? writtenField(c.key) : fieldOf(c.key));
    if (!isOwn) this.change(Heap.Shapes), this.change(Heap.Slots);
    if (after !== null) this.hasGotTo(v, after, n);
    this.note(K.GetData, v, this.sewKey(c.key), this.epochs[fieldOf(c.key)], value);
  }

  seemsFitted(o: i32, c: Cache): boolean {
    if (isFit(o) || this.stageHere(o) !== 0 || g.sample[o] instanceof E.Fitted) return true;
    return c.stage !== 0 && !(g.sample[o] instanceof Loose) && !fits(this.typeHere(o), Type.Loose);
  }

  /** With which its instances begin, if `instanceof` goes by that */
  rootFor(c: i32): Shape | null {
    const f = g.sample[c];
    if (!g.isConstant(c) || !(f instanceof E.JSFunction) || !E.asksAsUsual(f)) return null;
    const root = f instanceof E.NativeFunction ? f.made : f instanceof Closure && f.code.isConstructor ? this.instanceShape(f) : null;
    if (root === null || root === NO_SHAPE) return null;
    this.keepsProto(f);
    E.consult(f, null, E.symHasInstance);
    this.rely(E.symHasInstance, f);
    return root;
  }

  /** False if it has done nothing. */
  asksAlong(v: i32, c: i32): boolean {
    const isOpen = E.areSomeFitted && g.rep[v] === Rep.Value && !g.isConstant(v) && g.op[v] !== N.Unborn && (this.kinds(v) & Seen.OtherObject) !== 0;
    const root = isOpen && this.shapeOf(v) === null && this.stageHere(v) === 0 ? this.rootFor(c) : null, seen = g.sample[v];
    if (root === null || root.stage === 0 || E.isGivenUp(root.rare.final) || (seen instanceof JSObject && seen.shape.proto !== root.proto && E.isBelow(seen, root) === E.Below.Yes)) return false;
    const isAlong = (stage: int): boolean => E.shapeAtStage(stage)?.proto === root.proto;
    for (this.along = 1; isAlong(root.stage + this.along); ) this.along++;
    this.asks(K.JAlong, v, 0, root.stage);
    return true;
  }

  branchAlong(): i32 {
    const from = this.branch();
    g.unit[8 * g.last[from] + 6] = this.along;
    return from;
  }
}

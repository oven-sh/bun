"use dough";
// Iterators and arguments.
import { EMPTY } from "dough";
import * as E from "../index.ts";
import { Cache, Op, opAt, realm, TDZ } from "../index.ts";
import { K, Type } from "./cases.ts";
import { fits, g, Heap, N, Rep, Unfit } from "./graph.ts";
import { Outcome } from "./leave.ts";
import { Seen, Why } from "./notes.ts";
import { MOST_LISTED } from "./places.ts";
import { placeOfLate, sizeAt, wide } from "./terrain.ts";
import { Flow } from "./flow.ts";

/** Asking for its iterator runs no script. */
function isBuiltIn(v: E.JS): boolean {
  if (v instanceof E.KeyedIterator) return v.iteratesPlainly();
  return v instanceof E.Collection ? v.iteratesPlainly() : typeof v === "string" && realm.stringIteration.areIntact();
}

export abstract class Steps extends Flow {
  result(n: i32): u32 {
    if (this.block < 0) return 0;
    this.set(1, this.resolved(n));
    this.settle();
    return this.after;
  }

  newArray(items: i32[], born: u16): i32 {
    if (items.length <= MOST_LISTED && born < E.Born.First) return this.newList(items);
    this.lay(items);
    const n = this.madeAlone(this.add(K.NewArray, Rep.Value));
    g.unit[8 * n + 5] = items.length;
    g.unit[8 * n + 6] = born;
    return born < E.Born.First ? this.seen(n, new E.JSArray(E.NO_SHAPE, items.map(it => g.sample[it]))) : n;
  }

  element(n: i32, op: K, c: Cache | null, key: int, holder: int = 2): i32 {
    if (n !== 0) return n;
    const [o, reads] = [this.get(holder), op === K.GetElement || op === K.GetKeyed];
    const by = (it: i32): i32 => this.getComputed(o, it, holder, 0) || this.far(K.GetElement, Rep.Value, 0, o, this.value(it));
    const data = reads ? this.byKindOfKey(o, this.get(key), holder, key, by) || this.getComputed(o, this.get(key), holder, key) : 0;
    if (data !== 0) return data;
    const sprung = op === K.GetElement || op === K.GetKeyed ? this.getOfProxy(this.get(holder), this.get(key)) : -1;
    if (sprung >= 0) return sprung;
    const named = op === K.GetElement ? this.byNameInOther(o, this.get(key), key) : 0;
    if (named !== 0) return named;
    const far = this.far(op, Rep.Value, 0, this.escaped(this.get(holder)), this.value(this.get(key)));
    return c === null ? far : this.withCache(far, c);
  }

  /** Of an iterator that is not made. */
  private stepInPlace(it: i32): u32 {
    const [f, over, pc] = [this.frame, g.input[4 * it + 1], this.pc], array = this.isCopyToBe(over) ? this.modelOf(over) : over;
    const isPair = opAt(f.code, pc) === Op.IterNextPair;
    const place = this.placeFor(this.unit(2));
    const at = f.values[place];
    const all = this.isListToBe(array) && g.isConstant(at) ? this.itemsOf(array) : null;
    if (all !== null) {
      const item = all.at(g.low[at]) ?? 0;
      this.noteGap(all.length - g.low[at]);
      if (item === 0) return this.jump(wide(f.code.ops, pc + (isPair ? 4 : 3))), 0;
      if (isPair) this.takeApart(item);
      else this.set(1, item);
      this.put(place, this.constant(g.low[at] + 1));
      this.jump(isPair ? this.after : wide(f.code.ops, pc + 5));
      return 0;
    }
    if (g.isConstant(at) && this.namesFrom(it, pc) > 0) {
      const left = g.low[this.lengthAsked(array)] - g.low[at];
      this.noteGap(left);
      if (left <= 0) return this.jump(wide(f.code.ops, pc + (isPair ? 4 : 3))), 0;
      const item = this.nameOn(array, at);
      if (isPair) this.takeApart(item);
      else this.set(1, item);
      this.put(place, this.constant(g.low[at] + 1));
      this.jump(isPair ? this.after : wide(f.code.ops, pc + 5));
      return 0;
    }
    const [seen, gives, era] = [g.sample[array], g.unit[8 * it + 6] - 1, this.partOfUnborn(it, 1)];
    const keyed = era === 0 ? 0 : this.compute(seen instanceof E.JSMap ? K.AsMap : K.AsSet, Rep.Part, array);
    const [isText, isTyped, isPacked] = [fits(this.typeHere(array), Type.Text), fits(this.typeHere(array), Type.Typed), g.unit[8 * it + 7] !== 0];
    const isLike = era === 0 && fits(this.typeHere(array), Type.Plain);
    const i = era === 0 ? f.values[place] : this.try(K.NextEntry, Why.Bounds, Rep.Int, 0, keyed, f.values[place], era);
    if (era !== 0) this.asks(K.JGe, i, this.constant(0));
    else if (isLike) this.asks(K.JLt, i, this.int(this.dataNamed(array, "length" as E.Key), 0, Why.Bounds));
    else this.asks(K.JLt, i, isText ? this.lengthOfText(array) : isTyped ? this.lengthOfTyped(array) : isPacked ? this.lengthOfDoubles(array) : this.lengthOfArray(array));
    const [from, test, length, epochs] = [this.branch(), era === 0 ? K.JLt : K.JGe, this.right, this.epochs.slice()];
    this.wayTo(from, 1, wide(f.code.ops, pc + (isPair ? 4 : 3)));
    this.epochs.set(epochs);
    this.follow(from, 0);
    this.learn(test, i, length);
    const like = seen instanceof E.Collection ? seen.entries.find(each => each.key !== EMPTY) : undefined;
    const key = (): i32 => (era === 0 ? i : this.seen(this.add(K.KeyAt, Rep.Value, 0, keyed, i), like?.key ?? EMPTY));
    const value = (): i32 => {
      if (isTyped) return this.elementOf(array, i, Seen.Typed, this.kindOfTyped(array), false);
      if (isPacked) return this.elementOf(array, i, Seen.Doubles, 0, false);
      if (isLike) return this.elementFor(this.listOf(array), i, !isPair);
      if (era === 0) return isText ? this.unitAsText(array, i) : this.elementFor(array, i, !isPair && gives !== E.Gives.Entries);
      return seen instanceof E.JSSet ? key() : this.seen(this.add(K.ValueIn, Rep.Value, 0, keyed, i), like === undefined ? EMPTY : like.value);
    };
    if (gives === E.Gives.Entries) {
      const both: i32[] = [key(), value()];
      this.set(1, isPair ? both[0] : this.newArray(both, E.Born.Elsewhere));
      if (isPair) this.put(this.unit(1) + 1, both[1]);
    } else if (isPair) this.takeApart(gives === E.Gives.Keys ? key() : value());
    else this.set(1, gives === E.Gives.Keys ? key() : value());
    this.put(place, this.range(this.add(K.AddWrap, Rep.Int, 0, i, this.constant(1)), 1, isText ? E.MAX_STRING_LENGTH : isTyped ? E.MOST_QUICK : E.MOST_ELEMENTS));
    this.jump(isPair ? this.after : wide(f.code.ops, pc + 5));
    return 0;
  }

  stepsLeft(test: int): int {
    const [f, pc] = [this.frame, test + sizeAt(this.frame.code, test)];
    if (opAt(f.code, pc) !== Op.IterNext && opAt(f.code, pc) !== Op.IterNextPair && opAt(f.code, pc) !== Op.ForInNext) return -1;
    const it = f.values[f.code.ops[pc + 2]], lister = this.namesKnownTo(it);
    if (lister !== null) return lister.names.length - g.low[f.values[this.placeFor(f.code.ops[pc + 2])]];
    if (this.placeOfState(it) !== 0) return this.haltsLeft(it);
    if (g.op[it] !== N.Unborn || g.type[it] !== Type.Stepper) return -1;
    const [over, i] = [g.input[4 * it + 1], f.values[this.placeFor(f.code.ops[pc + 2])]];
    if (this.isListToBe(over)) f.notes.overLists.add(test);
    const count = this.isListToBe(over) ? (this.itemsOf(over)?.length ?? -1) : this.namesFrom(it, pc) || -1;
    return count >= 0 && g.isConstant(i) ? Math.max(count - g.low[i], 0) : -1;
  }

  private namesFrom(it: i32, pc: int): int {
    const { code, notes } = this.frame;
    const [list, isPair] = [g.input[4 * it + 1], opAt(code, pc) === Op.IterNextPair];
    const count = (isPair || opAt(code, pc) === Op.IterNext) && g.unit[8 * it + 6] === 0 && !notes.has(pc, Why.Bounds) ? this.namesOn(list, pc) : 0;
    return count > 0 && isPair && !(g.sample[list] as E.JSArray).elems.every(row => row instanceof E.JSArray) ? 0 : count;
  }

  private placeFor(iterator: int): int {
    return this.frame.code.registers + 1 + this.frame.course.terrain.iterators.indexOf(iterator);
  }

  /** What has the names for a `for in` that is written out */
  private namesKnownTo(it: i32): E.Summary | null {
    const by = g.op[it] === N.Unborn && g.type[it] === Type.Stepper ? this.partOfUnborn(it, 1) : 0;
    const shape = by !== 0 && g.isConstant(by) ? g.constantIn(by) : undefined;
    return shape instanceof E.Shape ? (shape.summary ??= new E.Summary(shape)) : null;
  }

  private nextName(it: i32, lister: E.Summary): u32 {
    const [f, place] = [this.frame, this.placeFor(this.unit(2))];
    const at = f.values[place], isOver = g.low[at] >= lister.names.length;
    if (!g.isConstant(at)) {
      f.notes.goRound.add(this.pc);
      this.isWrong = true;
      return this.leave(Why.Unknown), 0;
    }
    this.noteGap(lister.names.length - g.low[at]);
    if (isOver) return this.jump(wide(f.code.ops, this.pc + 3)), 0;
    const o = g.input[4 * it + 1];
    this.shaped(this.shapeOf(o) === lister.shape ? o : this.escaped(o), lister.shape);
    this.set(1, this.constant(lister.names[g.low[at]] as string));
    this.put(place, this.constant(g.low[at] + 1));
    this.jump(this.after);
    return 0;
  }

  private nameInPlace(it: i32): u32 {
    const [f, pc, listing] = [this.frame, this.pc, this.partOfUnborn(it, 1)];
    const place = this.placeFor(this.unit(2)), i = f.values[place];
    this.compute(K.FitsListing, Rep.None, g.input[4 * it + 1], listing, Heap.Shapes, Why.Bounds);
    this.asks(K.JLt, i, this.range(this.compute(K.CountListed, Rep.Int, listing), 0, 65535));
    const [from, count, epochs] = [this.branch(), this.right, this.epochs.slice()];
    this.wayTo(from, 1, wide(f.code.ops, pc + 3));
    this.epochs.set(epochs);
    this.follow(from, 0);
    this.learn(K.JLt, i, count);
    const name = this.seen(this.add(K.NameAt, Rep.Value, 0, listing, i), "?");
    this.narrow(name, Seen.Text);
    this.set(1, name);
    this.put(place, this.range(this.add(K.AddWrap, Rep.Int, 0, i, this.constant(1)), 1, 65536));
    this.jump(this.after);
    return 0;
  }

  private placeInPlace(it: i32): u32 {
    const [f, pc, by] = [this.frame, this.pc, this.partOfUnborn(it, 1)];
    const place = this.placeFor(this.unit(2)), at = f.values[place], areListed = g.rep[by] === Rep.Value;
    this.asks(K.JLt, at, areListed ? this.lengthOfArray(by) : by);
    const [from, end, epochs] = [this.branch(), this.right, this.epochs.slice()];
    this.wayTo(from, 1, wide(f.code.ops, pc + 3));
    this.epochs.set(epochs);
    this.follow(from, 0);
    this.learn(K.JLt, at, end);
    const i = areListed ? this.int(this.compute(K.GetAt, Rep.Value, by, at, Heap.Nothing, Why.Bounds), 0, Why.Bounds) : at;
    this.isBetween(i, 0, E.MOST_ELEMENTS);
    this.elementOf(this.listOf(g.input[4 * it + 1]), i, Seen.Array, 0, false);
    this.set(1, this.textOfInt(i));
    this.put(place, this.range(this.add(K.AddWrap, Rep.Int, 0, at, this.constant(1)), 1, E.MOST_ELEMENTS));
    this.jump(this.after);
    return 0;
  }

  private listOf(o: i32): i32 {
    const all = fits(this.typeHere(o), Type.Array) ? o : this.listIn(o);
    this.array(all);
    return all;
  }

  /** Of a generator that is run in place: 0 if it is not, and see driven.ts */
  abstract driverFor(generator: i32): i32;
  abstract haltsLeft(it: i32): int;
  abstract drive(it: i32): u32;

  private elementFor(array: i32, i: i32, isResult: boolean): i32 {
    if (this.models.has(array)) return this.inModel(array, i);
    const hasHoles = this.has(Why.Bounds);
    this.noteWalk(array, i);
    const [v, seen] = [this.compute(hasHoles ? K.GetAtOrNothing : K.GetAt, Rep.Value, array, i, this.elementsIn(array), Why.Bounds), g.sample[array]];
    g.heap[isResult && !hasHoles ? this.mayBeUnboxed(v) : v] = 0;
    if (hasHoles) return v;
    return seen instanceof E.JSArray && seen.elems.length > 0 ? this.seen(v, seen.elems[0]) : v;
  }

  /** It gives up where the halves of pairs begin. */
  private unitAsText(text: i32, i: i32): i32 {
    const unit = this.codeAt(text, i);
    this.try(K.IsBelow, Why.Bounds, Rep.None, unit, this.constant(0xd800));
    return this.seen(this.compute(K.FromCharCode, Rep.Value, unit), "?");
  }

  /** Whether `stepInPlace` can do it */
  private goesInPlace(it: i32, isPair: boolean): boolean {
    if (g.op[it] !== N.Unborn || g.type[it] !== Type.Stepper) return false;
    const [over, gives, isPacked] = [g.input[4 * it + 1], g.unit[8 * it + 6] - 1, g.unit[8 * it + 7] !== 0];
    if (this.has(Why.Bounds) && (isPacked || this.frame.notes.timesAt(this.pc) > 1 || !fits(this.typeHere(over), Type.Array))) return false;
    const how = g.unit[8 * it + 6], isLike = how === 1 + E.Gives.Values && fits(this.typeHere(g.input[4 * it + 1]), Type.Plain);
    if ((isLike || how === E.OVER_PLACES) && (this.has(Why.Bounds) || this.has(Why.NoData) || this.has(Why.Shape))) return false;
    if (!isPair) return true;
    const hasNumbers = isPacked || fits(this.typeHere(over), Type.Typed);
    if (fits(this.typeHere(over), Type.Text) || (hasNumbers && gives !== E.Gives.Entries) || (gives === E.Gives.Keys && this.partOfUnborn(it, 1) === 0)) return false;
    return (gives === E.Gives.Entries || !this.has(Why.Kind)) && this.iteratesPlainly();
  }

  private takeApart(pair: i32): void {
    const items = this.isListToBe(pair) ? this.itemsOf(pair) : null;
    if (items !== null) return this.set(1, items.at(0) ?? this.nothing), this.put(this.unit(1) + 1, items.at(1) ?? this.nothing);
    const isArray = this.array(pair);
    if (this.namesOn(pair, this.pc) > 1 && !this.has(Why.Shape)) this.shaped(pair, realm.arrayShape);
    else g.unit[8 * this.try(K.IsPlainArray, Why.Bounds, Rep.None, pair) + 5] = this.sew(realm.arrayShape);
    const seen = g.sample[pair];
    const [first, second] = [0, 1].map<i32>(k => {
      const known = this.nameOn(pair, this.constant(k));
      if (known !== 0) return known;
      const n = this.guarded(this.compute(K.GetAtOrNothing, Rep.Value, pair, this.constant(k), this.elementsIn(pair), Why.Bounds), isArray);
      g.heap[n] = 0;
      return seen instanceof E.JSArray && k < seen.elems.length ? this.seen(n, seen.elems[k]) : n;
    });
    this.set(1, first);
    this.put(this.unit(1) + 1, second);
  }

  /** By what a built-in iterator goes over. False if it does not seem to be one, or is to make arrays. */
  walk(it: i32, done: int, isInner = false): boolean {
    const seen = g.sample[it];
    const source = seen instanceof E.NativeIter && !this.has(Why.Kind) && !this.has(Why.Bounds) && g.rep[it] === Rep.Value ? seen.source : null;
    const isPair = done === 4 && !isInner;
    if (!(source instanceof E.ArrayIterator || source instanceof E.CollectionIterator) || isPair !== (source.gives === E.Gives.Entries)) return false;
    const list = source instanceof E.ArrayIterator ? source.array : null, hasNumbers = list instanceof E.TypedArray || (E.isKin(list) && list.hasDoubles);
    if ((isPair && !this.iteratesPlainly()) || E.seriesOf(list) !== null || (list instanceof E.TypedArray && (isInner || list.holdsBigInts))) return false;
    const [ops, pc, isArray] = [this.frame.code.ops, this.pc, source instanceof E.ArrayIterator];
    if (isArray && E.epochs.indexedProtos) return false;
    this.relies ||= isArray;
    const by = this.compute(isArray ? K.WalkerOf : K.ReaderOf, Rep.Part, it, 0, Heap.Nothing, Why.Kind, source.gives);
    g.unit[8 * by + 6] = source.steps;
    if (hasNumbers && !isInner) return this.walkNumbers(it, by, list, source.gives, done);
    const i = this.try(isArray ? K.WalkArray : K.WalkEntries, Why.Bounds, Rep.Int, 0, by);
    if (isInner) this.put(this.unit(1) + 1, this.constant(false));
    this.asks(K.JLt, i, this.constant(0));
    const from = this.branch();
    this.follow(from, 0);
    if (isInner) this.set(1, this.nothing);
    else g.unit[8 * this.add(K.SetDone, Rep.None, it) + 5] = 1;
    this.jump(wide(ops, pc + done));
    this.follow(from, 1);
    this.learn(K.JGe, i, this.constant(0));
    const like = source instanceof E.CollectionIterator ? source.over.entries.find(each => each.key !== EMPTY) : undefined;
    const elements = source instanceof E.ArrayIterator && source.array instanceof E.JSArray ? source.array.elems : [];
    const key = (): i32 => (isArray ? i : this.seen(this.add(K.KeyThere, Rep.Value, 0, by, i), like?.key ?? EMPTY));
    const value = (): i32 => {
      if (isArray) return this.seen(this.add(K.ElementThere, Rep.Value, 0, by, i), elements.at(0) ?? EMPTY);
      return source.steps === E.Steps.Set ? key() : this.seen(this.add(K.ValueThere, Rep.Value, 0, by, i), like === undefined ? EMPTY : like.value);
    };
    this.set(1, source.gives === E.Gives.Values ? value() : key());
    if (isPair) this.put(this.unit(1) + 1, value());
    this.jump(isPair ? this.after : wide(ops, pc + (isInner ? 6 : 5)));
    return true;
  }

  /** It moves on when nothing can go wrong any more. */
  private walkNumbers(it: i32, by: i32, list: E.JS, gives: E.Gives, done: int): boolean {
    const [ops, pc, isTyped] = [this.frame.code.ops, this.pc, list instanceof E.TypedArray];
    const over = this.seen(this.try(K.ListWalked, Why.Bounds, Rep.Value, 0, by), list);
    if (isTyped ? this.kindOfTyped(over) === 0 : !this.isPackedHere(over, 0, true)) return false;
    const i = this.range(this.try(K.PlaceOfWalker, Why.Bounds, Rep.Int, 0, by), 0, 0x7fffffff), length = isTyped ? this.lengthOfTyped(over) : this.lengthOfDoubles(over);
    this.asks(K.JLt, i, length);
    const [from, epochs] = [this.branch(), this.epochs.slice()];
    this.follow(from, 1);
    this.add(K.EndWalk, Rep.None, by);
    g.unit[8 * this.add(K.SetDone, Rep.None, it) + 5] = 1;
    this.jump(wide(ops, pc + done));
    this.epochs.set(epochs);
    this.follow(from, 0);
    this.learn(K.JLt, i, length);
    const value = gives === E.Gives.Keys ? 0 : this.elementOf(over, i, isTyped ? Seen.Typed : Seen.Doubles, isTyped ? this.kindOfTyped(over) : 0, false);
    this.add(K.MoveWalker, Rep.None, by, this.compute(K.AddWrap, Rep.Int, i, this.constant(1)));
    this.set(1, gives === E.Gives.Values ? value : i);
    if (gives === E.Gives.Entries) this.put(this.unit(1) + 1, value);
    this.jump(gives === E.Gives.Entries ? this.after : wide(ops, pc + 5));
    return true;
  }

  /** For `yield*` */
  expose(it: i32): u32 {
    if (this.sourceOf(it) !== 0) return this.after;
    const seen = g.sample[it], over = g.op[it] === N.Unborn ? g.sample[g.input[4 * it + 1]] : undefined;
    const like = seen instanceof E.NativeIter ? seen : over instanceof E.JSArray ? new E.ArrayIterator(over, E.Gives.Values).record() : EMPTY;
    return this.result(this.seen(this.another(Op.IterExpose, it), like));
  }

  /** The generator by which it goes, or 0. */
  sourceOf(it: i32): i32 {
    const seen = g.sample[it];
    const isLikely = seen !== EMPTY && E.generatorIn(seen) !== null && !this.has(Why.Kind) && g.rep[it] === Rep.Value;
    return isLikely ? this.compute(K.SourceOf, Rep.Value, it) : 0;
  }

  private stepOf(it: i32): i32 {
    const source = this.sourceOf(it);
    if (source === 0) return this.far(K.Step, Rep.Value, 0, it);
    return this.far(K.Stepped, Rep.Value, 0, it, source, this.advance(source, this.nothing, 0, it));
  }

  /** The iterator, or else its method. */
  partOf(it: i32, which: int): i32 {
    if (this.isScripted(it)) return this.partOfRecord(it, which);
    const [isSure, seen] = [this.recall(K.IsScripted, it, 0, this.epochOf(Heap.Nothing)) !== 0, g.sample[it]];
    const n = isSure ? this.compute(K.PartOfIter, Rep.Value, it, 0, Heap.Nothing, Why.Kind, which) : this.add(K.PartOfIter, Rep.Value, 0, this.escaped(it));
    if (!isSure) g.exit[n] = -1;
    g.unit[8 * n + 5] = which;
    return seen instanceof E.Iter ? this.seen(n, which === 0 ? seen.iterator : seen.next) : n;
  }

  /** The instructions that follow call a script's `next`. */
  private goesByHand(it: i32): boolean {
    const [code, seen] = [this.frame.code, g.sample[it]];
    if (opAt(code, this.pc) !== Op.IterNext || wide(code.ops, this.pc + 5) === this.after || fits(this.typeHere(it), Type.Stepper)) return false;
    if (seen !== EMPTY && !this.has(Why.Kind)) return seen instanceof E.ScriptIter;
    return this.isScripted(it) || this.hasGoneByHand(this.pc);
  }

  private hasGoneByHand(step: int): boolean {
    const code = this.frame.code;
    let pc = step;
    while (opAt(code, pc) !== Op.GetProp) pc += sizeAt(code, pc);
    return this.frame.cacheAt(pc, 3).isUsed;
  }

  next(done: int): u32 {
    const it = this.get(2), lister = this.namesKnownTo(it);
    if (lister !== null) return this.nextName(it, lister);
    if (this.placeOfState(it) !== 0) return this.drive(it);
    if (done === 4 && this.isScripted(it)) return this.pairByHand(it);
    if (!this.goesByHand(it)) return this.stepAnyhow(it, done);
    const [pc, after] = [this.pc, this.after];
    if (this.isScripted(it)) return after;
    if (!this.has(Why.Kind)) return this.demand(K.IsScripted, Why.Kind, it), after;
    this.asks(K.JScripted, it);
    const [from, values, epochs] = [this.branch(), this.frame.values.slice(), this.epochs.slice()];
    this.follow(from, 1);
    this.stepAnyhow(it, done);
    this.frame.values.set(values);
    this.epochs.set(epochs);
    this.at(pc);
    this.follow(from, 0);
    return after;
  }

  private stepAnyhow(it: i32, done: int): u32 {
    const how = this.goesInPlace(it, done === 4) ? g.unit[8 * it + 6] : -1;
    if (how >= 0) return how === E.OVER_NAMES ? this.nameInPlace(it) : how === E.OVER_PLACES ? this.placeInPlace(it) : this.stepInPlace(it);
    if (this.walk(it, done)) return 0;
    const isStepper = fits(this.typeHere(it), Type.Stepper) || (g.sample[it] instanceof E.ArrayIter && !this.has(Why.Kind) && this.mayBe(it, Type.Stepper));
    const isPair = done === 4;
    const isPlain = isStepper && !this.has(Why.Bounds) && !isPair;
    if (isPlain) this.as(it, Type.Stepper, K.AsStepper);
    const isNamed = this.op === Op.ForInNext && !this.has(Why.Bounds);
    const isQuiet = !isPair && !isNamed && E.goesOverText(g.constantIn(it)) && !this.has(Why.Bounds), yields = isPair && this.sourceOf(it) !== 0;
    const v = isPlain || isNamed || isQuiet ? this.try(isNamed ? K.StepName : isQuiet ? K.StepText : K.StepArray, Why.Bounds, Rep.Value, 0, it) : isPair && !yields ? this.another(Op.IterNextPair, it, this.constant(this.unit(3))) : this.stepOf(it);
    const seen = g.sample[it];
    if (seen instanceof E.ArrayIter && seen.array.elems.length > 0 && !isPair) this.seen(v, seen.array.elems[0]);
    const [ops, unsettled] = [this.frame.code.ops, this.isUnsettled];
    const got = this.op === Op.IterNext ? wide(ops, this.pc + 5) : this.after;
    this.asks(K.JThis, v, 0, this.sew(TDZ));
    const [from, epochs] = [this.branch(), this.epochs.slice()];
    this.follow(from, 0);
    const pc = this.pc;
    this.settle(wide(ops, pc + done));
    this.jump(wide(ops, pc + done));
    this.epochs.set(epochs);
    this.follow(from, 1);
    if (isNamed || isQuiet) this.narrow(this.seen(v, "?"), Seen.Text);
    this.set(1, yields ? this.another(Op.IterNext, v, this.constant(this.unit(3))) : v);
    if (isPair) this.put(this.unit(1) + 1, this.add(K.Second, Rep.Value));
    this.isUnsettled = unsettled;
    this.settle(got);
    this.jump(got);
    return got;
  }

  /** A closure, or 0. */
  private methodOf(o: i32, key: E.Key): i32 {
    const was = this.get(1);
    const method = this.getKnown(o, key);
    this.set(1, was);
    if (method === 0 || g.isConstant(method)) return method !== 0 && g.constantIn(method) instanceof E.Closure ? method : 0;
    return (key === "next" ? fits(this.typeHere(method), Type.Closure) : g.sample[method] instanceof E.Closure || this.codeMadeFor(method) !== null) ? method : 0;
  }

  /** The call is behind it, so this is no place to leave. */
  private iteratorFrom(o: i32): i32 {
    if (this.block < 0) return 0;
    const driver = this.driverFor(o);
    if (driver !== 0) return driver;
    const seen = g.sample[o], isWalker = seen instanceof E.NativeIterator && this.isFresh(o), isLoop = this.op === Op.GetIter;
    const isList = isWalker && !isLoop && seen instanceof E.ArrayIterator && seen.gives === E.Gives.Values;
    if (isList && fits(this.typeHere(g.input[4 * o + 1]), Type.Array) && this.iteratesPlainly()) return g.input[4 * o + 1];
    const unmade = isWalker && isLoop && this.mayWait ? this.stepperOverBuiltIn(o) : 0;
    if (unmade !== 0) return unmade;
    this.blame(Why.Grown);
    const isKnown = !this.isUnsettled && this.shapesOf(o) !== null && (g.op[o] === N.Unborn || fits(this.typeHere(o), Type.Loose));
    const next = isKnown ? this.methodOf(o, "next" as E.Key) : 0;
    if (next === 0 && seen instanceof E.GeneratorObject) return this.recordOf(o, seen, true);
    if (next === 0) return this.seen(this.another(Op.GetIter, o), seen instanceof E.NativeIterator ? seen.record() : EMPTY);
    if (!this.mayWait || (isLoop && this.stepOfLoop() < 0)) return this.add(K.NewScripted, Rep.Value, 0, this.escaped(o), this.escaped(next));
    if (isLoop && g.isConstant(next)) this.escaped(o);
    const place = isLoop ? this.placeFor(this.unit(1)) : 0;
    if (isLoop) this.put(place, this.constant(0));
    return this.newRecord(o, next, this.unit(1), place);
  }

  /** Where the loop that begins here takes its steps, or -1 */
  private stepOfLoop(): int {
    const code = this.frame.code;
    for (let [pc, left] = [this.after, 4]; left > 0 && pc < code.ops.length; pc += sizeAt(code, pc), left--) {
      if (opAt(code, pc) === Op.IterNextPair) return code.ops[pc + 2] === this.unit(1) ? pc : -1;
      if (opAt(code, pc) === Op.IterNext) return code.ops[pc + 2] === this.unit(1) && wide(code.ops, pc + 5) !== pc + sizeAt(code, pc) ? pc : -1;
    }
    return -1;
  }

  setDone(register: int, is: u16): void {
    const it = this.frame.values[register];
    if (g.op[it] === N.Unborn && this.isScripted(it)) this.put(this.placeFor(register), this.constant(is));
    else g.unit[8 * this.add(K.SetDone, Rep.None, this.escaped(it)) + 5] = is;
  }

  private recordOf(v: i32, seen: E.GeneratorObject, isIterator: boolean): i32 {
    const n = this.far(K.RecordOf, Rep.Value, 0, this.escaped(v));
    g.unit[8 * n + 5] = isIterator ? 1 : 0;
    return this.seen(n, new E.NativeIter(seen));
  }

  iterate(v: i32): i32 {
    if (this.isArgumentsToBe(v) && this.isLeftBehind(v) && this.iteratesPlainly()) return this.iterate(this.newList(this.itemsOf(v)!));
    const seen = g.sample[v];
    if (seen instanceof E.GeneratorObject) return this.driverFor(v) || this.recordOf(v, seen, false);
    const unmade = this.mayWait && !this.has(Why.Kind) && !this.has(Why.Shape) ? this.stepperOverBuiltIn(v) : 0;
    if (unmade !== 0) return unmade;
    if (isBuiltIn(g.constantIn(v))) return this.seen(this.unary(Op.GetIter, v), E.iterate(g.constantIn(v)));
    const [likely, isFresh] = [this.likely(v, 2), !this.has(Why.Kind) || this.frame.notes.timesAt(this.pc) < 2];
    const method = this.seemsToHaveScript(v, 2) && isFresh && !this.isShielded ? this.methodOf(v, E.symIterator) || this.usualMethod(v, E.symIterator) : 0;
    if (method !== 0) return this.iteratorFrom(this.callFound(method, v, [], Outcome.Iterator, this.unit(1), g.isConstant(v)));
    if (likely === Seen.Plain && isFresh && this.givesItself(v)) return this.iteratorFrom(v);
    const step = likely === 0 ? this.stepOfLoop() : -1;
    if (step >= 0 && opAt(this.frame.code, step) === Op.IterNext && this.hasGoneByHand(step)) return this.unary(Op.GetIter, v);
    if (this.isPackedHere(v, 2, this.mayWait && this.iteratesPlainly())) {
      this.lengthOfDoubles(this.escaped(v));
      this.shaped(v, realm.arrayShape);
      return this.stepperOver(v, 0, true);
    }
    const all = this.plainArray(v, true);
    return all === 0 ? this.unary(Op.GetIter, v) : this.stepperOver(all, 0);
  }

  /** It is a copy that has just been made, and nothing else gets it. */
  private isSpareCopy(v: i32): boolean {
    return g.op[v] === K.CopyOf && g.last[this.block] === v && this.isSpent(v);
  }

  private isSpent(v: i32): boolean {
    const isDead = this.unit(1) === this.unit(2) || !this.frame.course.terrain.isLive(this.after, this.unit(2));
    return isDead && this.frame.values.indexOf(v) === this.frame.values.lastIndexOf(v);
  }

  /** Over a text, a map, a set, or what `walkerForLoop` has given. Else 0. */
  private stepperOverBuiltIn(v: i32): i32 {
    const seen = g.sample[v];
    if (seen instanceof E.StringIterator && this.isFresh(v)) return this.stepAsEver(E.Steps.String) ? this.stepperOver(g.input[4 * v + 1], 0) : 0;
    if (seen instanceof E.KeyedIterator && this.isFresh(v)) {
      if (!this.stepAsEver(seen.steps) || E.epochs.indexedProtos) return 0;
      this.relies = true;
      return this.stepperOver(g.input[4 * v + 1], seen.gives + 1, g.unit[8 * v + 7] !== 0);
    }
    if (g.rep[v] !== Rep.Value) return 0;
    const isSpareNothing = this.isListToBe(v) && this.itemsOf(v)?.length === 0 && this.isPrivate(v) && this.isSpent(v);
    if (isSpareNothing && this.iteratesPlainly()) return this.stepperOver(this.constant(this.ownList([])), 0);
    if (this.isSpareCopy(v) && this.iteratesPlainly()) return this.stepperOver(this.constant(this.constants[g.unit[8 * v + 5]]), 0);
    if (this.likely(v, 2) === Seen.Text && this.mayBe(v, Type.Text) && realm.stringIteration.areIntact() && this.stepAsEver(E.Steps.String)) {
      this.rely(E.symIterator, realm.stringProto);
      this.text(v);
      return this.stepperOver(v, 0);
    }
    if (seen instanceof E.TypedArray) {
      if (!seen.iteratesPlainly() || !this.mayBe(v, Type.Typed) || this.kindOfTyped(v) === 0 || !this.iteratesPlainly()) return 0;
      const isTyped = this.as(v, Type.Typed, K.AsTyped);
      this.guarded(this.demand(K.HasUsualLength, Why.Kind, v, 0, Heap.Shapes), isTyped);
      return this.stepperOver(v, 0);
    }
    if (E.seriesOf(seen) !== null) return this.stepperOverLike(v);
    const isMap = seen instanceof E.JSMap;
    if (!(seen instanceof E.Collection) || !this.stepAsEver(isMap ? E.Steps.Map : E.Steps.Set) || !this.isUsualTable(v, seen)) return 0;
    return this.stepperOver(v, 1 + (isMap ? E.Gives.Entries : E.Gives.Keys));
  }

  /** It has the iterator with which maps or sets come. */
  private isUsualTable(v: i32, seen: E.Collection): boolean {
    if (seen.ownShape.isDict || !seen.iteratesPlainly() || !this.mayBe(v, Type.Loose)) return false;
    this.rely(E.symIterator, seen.ownShape.proto);
    this.shaped(this.escaped(v), seen.ownShape);
    return true;
  }

  private seemsToHaveScript(v: i32, k: int): boolean {
    const [likely, seen] = [this.likely(v, k), g.sample[v]];
    return likely === Seen.Plain || ((likely & ~Seen.Object) === 0 && seen instanceof E.Loose && E.findData(seen, E.symIterator) instanceof E.Closure);
  }

  /** It has borrowed the method of arrays. */
  private stepperOverLike(v: i32): i32 {
    if (this.likely(v, 2) !== Seen.Plain || this.has(Why.Callee) || this.has(Why.NoData)) return 0;
    if (!this.seemsToHaveSeries(v, 2, this.pc) || E.findData(g.constantIn(v), E.symIterator) !== realm.arrayValues) return 0;
    if (!this.iteratesPlainly()) return 0;
    this.as(this.escaped(v), Type.Plain, K.AsPlain);
    this.demandThis(this.dataNamed(v, E.symIterator), realm.arrayValues, Why.Callee);
    return this.stepperOver(v, 1 + E.Gives.Values);
  }

  /** What a loop that is under way goes by is as if it had not been made. */
  takeApartStepper(register: int): void {
    const it = this.frame.values[register], seen = g.op[it] === K.Take ? E.goneOverBy(g.constantIn(it)) : undefined;
    if (seen === undefined || !this.mayWait || this.has(Why.NoData) || !this.iteratesPlainly()) return;
    if (typeof seen === "string" && !(realm.stringIteration.areIntact() && this.stepAsEver(E.Steps.String))) return;
    const over = this.seen(this.try(K.GoneOver, Why.NoData, Rep.Value, 0, it), seen), place = this.placeFor(register);
    g.unit[8 * over + 5] = E.sortOfSteps(seen);
    if (seen instanceof E.TypedArray && this.kindOfTyped(over) === 0) return;
    if (typeof seen === "string") this.text(over);
    else if (seen instanceof E.TypedArray) this.as(over, Type.Typed, K.AsTyped);
    else if (!E.isAllDoubles(seen)) this.array(over);
    else this.as(over, Type.Doubles, K.AsDoubles, Why.NoData), this.try(K.LengthOfDoubles, Why.NoData, Rep.Int, 0, over);
    this.put(place, this.range(this.add(K.StepsTaken, Rep.Int, 0, it), 0, 0x3fffffff));
    const stepper = this.newStepper([over], 0, register, place);
    g.unit[8 * stepper + 7] = E.isAllDoubles(seen) ? 1 : 0;
    this.put(register, this.seen(stepper, g.sample[it]));
  }

  /** How `forEach` goes over a map or a set. 0 if it is to be done as usual. */
  overEntries(which: E.Inner, a: i32): i32 {
    const isUnmade = g.op[a] === N.Unborn && g.type[a] === Type.Stepper, over = isUnmade ? g.input[4 * a + 1] : a, seen = g.sample[over];
    if (which < E.Inner.IsKeyed || (which > E.Inner.LastValue && which !== E.Inner.LastKey)) return 0;
    if (!(seen instanceof E.Collection) || g.rep[a] !== Rep.Value) return 0;
    if (this.has(Why.Kind) && !isUnmade && !g.isConstant(a) && this.shapeOf(a) !== seen.ownShape) return 0;
    if (this.has(Why.Bounds)) return this.escaped(a), 0;
    const keyed = this.compute(seen instanceof E.JSMap ? K.AsMap : K.AsSet, Rep.Part, this.escaped(over));
    if (which === E.Inner.IsKeyed) return this.constant(true);
    if (which === E.Inner.Entries) return this.mayWait ? this.stepperOver(a, E.FOR_EACH) : 0;
    const place = this.placeFor(this.unit(3)), at = this.frame.values[place];
    if (which !== E.Inner.GoesOn) {
      const last = this.compute(K.SubWrap, Rep.Int, at, this.constant(1)), isKey = which === E.Inner.LastKey || seen instanceof E.JSSet;
      const like = seen.entries.find(each => each.key !== EMPTY);
      return this.seen(this.add(isKey ? K.KeyAt : K.ValueIn, Rep.Value, 0, keyed, last), like === undefined ? EMPTY : isKey ? like.key : like.value);
    }
    const i = this.try(K.NextEntry, Why.Bounds, Rep.Int, 0, keyed, at, this.partOfUnborn(a, 1));
    this.put(place, this.range(this.add(K.AddWrap, Rep.Int, 0, i, this.constant(1)), 0, E.MOST_ELEMENTS));
    this.asks(K.JGe, i, this.constant(0));
    return this.outcome();
  }

  /** What has the elements of the second operand, if they are what iterating gives. Else 0. */
  /** `isWatched`: each step is going to look whether the elements are where they belong. */
  private plainArray(v: i32, isWatched = false): i32 {
    if (this.isListToBe(v)) return this.iteratesPlainly() ? v : 0;
    const isAlike = this.isCopyToBe(v) && (!isWatched || g.unit[8 * v + 6] < E.Born.First || this.isSpent(v));
    if (isAlike) return !this.iteratesPlainly() ? 0 : isWatched ? v : this.modelOf(v);
    const all = this.has(Why.Bounds) ? 0 : this.thawed(v, 2) || ((this.likely(v, 2) & ~Seen.Array) === 0 && !this.has(Why.Kind) && this.mayBe(v, Type.Array) ? v : 0);
    if (all === 0 || !this.iteratesPlainly()) return 0;
    const [isArray, shape] = [this.array(all), this.sew(this.shapeToIterate(all))];
    if (isWatched) this.guarded(this.demand(K.IsPlainArray, Why.Bounds, all, shape, Heap.Shapes), isArray);
    else g.unit[8 * this.try(K.IsPlainArray, Why.Bounds, Rep.None, all) + 5] = shape;
    return all;
  }

  /** What it seems to have, if that leaves iterating as it is */
  private shapeToIterate(array: i32): E.Shape {
    const seen = g.sample[array], shape = this.shapeOf(array) ?? (seen instanceof E.JSArray && !seen.sparse ? seen.ownShape : realm.arrayShape);
    if (E.isOfArrays(shape)) return shape;
    if (shape === E.NO_SHAPE || !shape.isSpecial || !E.isHeir(shape, realm.arrayShape, 1)) return realm.arrayShape;
    for (let o = shape.proto; o !== null && o !== realm.arrayProto; o = o.shape.proto) if ((o.flags & E.O.Exotic) !== 0) return realm.arrayShape;
    E.consult(shape.proto!, realm.arrayProto, E.symIterator);
    this.rely(E.symIterator, shape.proto);
    return shape;
  }

  namesIn(v: i32): i32 {
    if (this.has(Why.Kind) || g.rep[v] !== Rep.Value || (this.likely(v, 2) & ~Seen.Object) !== 0 || !this.mayBe(v, Type.Loose)) return this.unary(Op.ForIn, v);
    const few = this.onlyPlacesIn(v) || this.fewNamesIn(v);
    if (few !== 0) return few;
    const seen = g.sample[v], inherits = seen instanceof E.Loose && seen.ownShape.summary?.inherited != null;
    if (this.mayWait && ((this.likely(v, 2) & ~Seen.Plain) === 0 || this.isAmongPlain(v)) && !this.has(Why.NoData) && !inherits) {
      this.as(this.escaped(v), Type.Loose, K.AsLoose);
      const listing = this.try(K.ListingOf, Why.NoData, Rep.Value, 0, v);
      const place = this.placeFor(this.unit(1));
      this.put(place, this.constant(0));
      return this.newStepper([v, listing], E.OVER_NAMES, this.unit(1), place);
    }
    const n = this.add(K.NamesIn, Rep.Value, 0, this.escaped(v));
    this.try(K.IsSomething, Why.Kind, Rep.None, n);
    return n;
  }

  private onlyPlacesIn(v: i32): i32 {
    const seen = g.sample[v], shape = this.shapeOf(v) ?? (seen instanceof E.Loose ? seen.ownShape : null);
    if (!this.mayWait || this.has(Why.NoData) || shape === null || shape.count > 1) return 0;
    if (shape.hasSeries ? !this.seemsToHaveSeries(v, 2, this.pc) : shape !== realm.arrayShape || !this.seemsFullArray(v, 2)) return 0;
    if (!E.inheritsNothingEnumerable(shape.proto ?? realm.objectProto)) return 0;
    const isLoose = shape.hasSeries ? this.as(this.escaped(v), Type.Loose, K.AsLoose) : this.array(this.escaped(v)), all = this.listOf(v);
    g.heap[this.guarded(this.try(K.ListsOnlyElements, Why.NoData, Rep.None, v), isLoose)] = Heap.Shapes + 2;
    const like = g.sample[all], hasGaps = this.has(Why.Overflow) || (like instanceof E.JSArray && E.firstInRow(like) < 0);
    const inRow = (op: K): i32 => this.range(this.try(op, Why.Overflow, Rep.Int, 0, all), 0, E.MOST_ELEMENTS);
    const first = hasGaps ? this.constant(0) : inRow(K.FirstInRow);
    const by = hasGaps ? this.try(K.PlacesIn, Why.NoData, Rep.Value, 0, all) : inRow(K.EndOfRow);
    const place = this.placeFor(this.unit(1));
    this.put(place, first);
    return this.newStepper([v, by], E.OVER_PLACES, this.unit(1), place);
  }

  private fewNamesIn(v: i32): i32 {
    const { code, notes } = this.frame, loop = this.after;
    const step = loop + sizeAt(code, loop);
    if (!this.mayWait || notes.goRound.has(loop) || notes.goRound.has(step) || notes.timesAt(step) > 0 || this.likely(v, 2) !== Seen.Plain || !this.mayBe(v, Type.Plain)) return 0;
    const shape = this.soleShape(v), summary = shape?.summary ?? null;
    if (shape === null || shape.isDict || summary === null || summary.names.length > 8 || !summary.inheritsNothingEnumerable()) return 0;
    this.as(v, Type.Plain, K.AsPlain);
    this.shaped(v, shape);
    this.demand(K.InheritsNoNames, Why.Kind, 0, this.sew(shape), Heap.Shapes);
    const place = this.placeFor(this.unit(1));
    this.put(place, this.constant(0));
    return this.newStepper([v, this.constant(shape)], 0, this.unit(1), place);
  }

  spread(into: i32, v: i32, following: u16): void {
    const isAsMade = g.op[v] === K.NewArguments || this.isArgumentsToBe(v) || (this.isMadeHere(v) && this.shapeOf(v) === realm.arrayShape);
    const given = isAsMade && this.roomInList(into) >= 0 && this.iteratesPlainly() ? this.itemsOf(v) : null;
    if (given !== null && this.appendTo(into, given)) return;
    const isBegun = this.itemsOf(into)?.length !== 0 || !this.isListToBe(into) || this.get(1) !== into;
    const keyed = fits(this.typeHere(into), Type.Array) ? this.listOfKeyed(v, isBegun ? 0 : following) : 0;
    if (keyed !== 0 && !isBegun) return this.set(1, keyed);
    const all = keyed === 0 && fits(this.typeHere(into), Type.Array) && g.rep[v] === Rep.Value ? this.plainArray(v) : keyed;
    if (all === 0 && this.scriptFor(v, 2, E.Errand.Spread) !== 0) return void this.runTwin(E.Errand.Spread, this.nothing, [into, v], 0);
    if (all === 0) return this.getsMore(into), this.effect(Op.ArraySpread, into, v, this.nothing, following);
    const mayTry = this.isListToBe(all) || this.frame.course.terrain.forCalls.has(this.pc);
    const few = mayTry ? this.fewElements(all, this.roomInList(into) - following) : null;
    if (few !== null && this.appendTo(into, few)) return;
    if (!isBegun && this.isListToBe(into)) {
      const n = this.seen(this.madeAlone(this.add(K.BeginWith, Rep.Value, 0, this.escaped(all), this.nothing)), g.sample[all]);
      g.unit[8 * n + 5] = following;
      this.hasShape(n, realm.arrayShape, n);
      return this.set(1, n);
    }
    if (g.op[into] === K.BeginWith && g.input[4 * into + 2] === this.nothing && (g.isConstant(all) || (all < into && !this.isMadeHere(all)))) g.input[4 * into + 2] = all;
    else if (g.op[into] === K.BeginWith) g.unit[8 * into + 5] += Math.min(this.lengthSeen(all), 32);
    this.getsMore(into);
    g.unit[8 * this.mayThrow(this.add(K.AppendAll, Rep.None, into, all)) + 5] = following;
    this.change(Heap.Lengths);
    this.change(Heap.Elements);
  }

  /** What going over a map or a set gives, or 0 */
  private listOfKeyed(v: i32, following: u16): i32 {
    const walker = this.isFresh(v) ? g.sample[v] : undefined, over = walker instanceof E.CollectionIterator ? g.input[4 * v + 1] : v, table = g.sample[over];
    if (!(table instanceof E.Collection) || g.rep[over] !== Rep.Value || this.frame.notes.timesAt(this.pc) > 0) return 0;
    const isMap = table instanceof E.JSMap;
    if (!isMap && walker instanceof E.CollectionIterator && walker.gives === E.Gives.Entries) return 0;
    if (!this.stepAsEver(isMap ? E.Steps.Map : E.Steps.Set) || (over === v && !this.isUsualTable(v, table))) return 0;
    const n = this.madeAlone(this.add(K.ListOfKeyed, Rep.Value, 0, this.compute(isMap ? K.AsMap : K.AsSet, Rep.Part, over)));
    [g.unit[8 * n + 5], g.unit[8 * n + 6]] = [!isMap ? E.Gives.Keys : walker instanceof E.CollectionIterator ? walker.gives : E.Gives.Entries, following];
    this.hasShape(n, realm.arrayShape, n);
    return n;
  }

  /** A loop does with it what the methods of iterators do. */
  isForLoops(iterator: i32): boolean {
    return this.givesItself(iterator) && (g.sample[iterator] instanceof E.NativeIterator || this.methodOf(iterator, "next" as E.Key) !== 0);
  }

  /** If it is asked for an iterator */
  private givesItself(v: i32): boolean {
    const [seen, was] = [g.sample[v], this.get(1)];
    if (this.generatesPlainly(v)) return true;
    if (seen instanceof E.NativeIterator && (g.op[v] === N.Unborn || this.shapeOf(v) === seen.ownShape) && seen.iteratesPlainly()) {
      E.consult(seen, null, E.symIterator);
      this.rely(E.symIterator, seen.ownShape.proto);
      return true;
    }
    if (this.isShielded || (this.shapesOf(v) === null && !(seen instanceof E.Loose && E.findData(seen, E.symIterator) === realm.iteratorSelf))) return false;
    const method = this.getKnown(v, E.symIterator);
    this.set(1, was);
    return method !== 0 && this.is(method, realm.iteratorSelf);
  }

  /** The method that gives the iterator, -1 for a generator that is not made, or else 0 */
  scriptFor(v: i32, k: int, step: E.Errand): i32 {
    if (this.has(Why.Shape) || this.frame.notes.timesAt(this.pc) > 1 || this.frame.code.source.isInternal || !this.mayRunTwin(step)) return 0;
    return this.generatesPlainly(v) ? -1 : this.seemsToHaveScript(v, k) ? this.methodOf(v, E.symIterator) : 0;
  }

  /** `[...v]` is made in one go, and `f(...v)` takes `v` itself. Where to go on, or 0. */
  spreadAlone(): u32 {
    const { code, notes, values } = this.frame, next = this.after;
    if (this.unit(3) !== 0 || opAt(code, next) !== Op.ArraySpread || code.ops[next + 1] !== this.unit(1) || code.ops[next + 3] !== 0) return 0;
    const [given, after] = [values[code.ops[next + 2]], (next + sizeAt(code, next)) >>> 0];
    const v = this.isCopyToBe(given) && this.iteratesPlainly() ? this.modelOf(given) : given;
    if (g.rep[v] !== Rep.Value || notes.timesAt(this.pc) > 0) return 0;
    const keys = this.spreadOfSet(v);
    if (keys !== 0) return this.set(1, keys), after;
    if ((this.likely(v, 0) | notes.seen[next + 2]) !== Seen.Array) return 0;
    const seen = g.sample[v], seemsFew = seen instanceof E.JSArray && seen.elems.length <= MOST_LISTED && notes.timesAt(next) === 0;
    if (this.isListToBe(v) || (seemsFew && this.frame.course.terrain.forCalls.has(next))) return 0;
    if (!this.mayBe(v, Type.Array) || !this.iteratesPlainly()) return 0;
    this.array(v);
    g.unit[8 * this.try(K.IsPlainArray, Why.Bounds, Rep.None, v) + 5] = this.sew(realm.arrayShape);
    const user = (opAt(code, after) === Op.LoadUndefined ? after + sizeAt(code, after) : after) >>> 0;
    const isPassed = (opAt(code, user) === Op.CallSpread || opAt(code, user) === Op.NewSpread) && code.ops[user + 4] === this.unit(1);
    if (isPassed) return this.set(1, v), after;
    this.set(1, this.isNewList(this.add(K.CopyAll, Rep.Value, 0, v), g.sample[v]));
    return after;
  }

  private isNewList(n: i32, like: E.JS | Empty): i32 {
    this.hasShape(this.seen(this.madeAlone(n), like), realm.arrayShape, n);
    return n;
  }

  private spreadOfSet(v: i32): i32 {
    const seen = g.sample[v];
    if (!(seen instanceof E.JSSet) || !this.stepAsEver(E.Steps.Set) || !this.isUsualTable(v, seen)) return 0;
    return this.isNewList(this.mayThrow(this.add(K.KeysOfSet, Rep.Value, 0, this.compute(K.AsSet, Rep.Part, v))), EMPTY);
  }

  private stepperOver(v: i32, how: int, isPacked = false): i32 {
    const seen = g.sample[v], isKeyed = how !== 0 && seen instanceof E.Collection;
    const keyed = isKeyed ? this.compute(seen instanceof E.JSMap ? K.AsMap : K.AsSet, Rep.Part, v) : 0;
    const first = isKeyed ? this.range(this.add(K.FirstEntry, Rep.Int, 0, keyed), 0, E.MOST_ELEMENTS) : this.constant(0);
    const canWait = g.type[v] === Type.Array && g.op[v] === N.Unborn && how === 0;
    const parts: i32[] = isKeyed ? [v, this.add(K.EraOf, Rep.Value, 0, keyed)] : [canWait ? v : this.escaped(v)];
    const place = this.placeFor(this.unit(1));
    this.put(place, first);
    const stepper = this.newStepper(parts, how, this.unit(1), place);
    g.unit[8 * stepper + 7] = isPacked ? 1 : 0;
    return this.seen(stepper, new E.ArrayIter(seen instanceof E.JSArray ? seen : realm.arrayProto));
  }

  /** `[a, b] =` a set, or the keys or values of a map, if nothing else happens on the way. Where to go on, or 0. */
  firstFew(v: i32): u32 {
    const [code, holder] = [this.frame.code, this.unit(1)];
    const walker = this.isFresh(v) ? g.sample[v] : undefined, over = walker instanceof E.CollectionIterator ? g.input[4 * v + 1] : v;
    const table = g.sample[over], targets: u16[] = [];
    let pc = this.after;
    for (; opAt(code, pc) === Op.IterStep && code.ops[pc + 2] === holder; pc = (pc + sizeAt(code, pc)) >>> 0) targets.push(code.ops[pc + 1]);
    if (opAt(code, pc) !== Op.IterClose || code.ops[pc + 1] !== holder || this.frame.notes.timesAt(this.pc) > 0) return 0;
    if (table instanceof E.TypedArray) return this.firstNumbers(v, table, targets) ? (pc + sizeAt(code, pc)) >>> 0 : 0;
    if (targets.length > 4) return 0;
    if (typeof table === "string") return this.firstUnits(v, table, targets) ? (pc + sizeAt(code, pc)) >>> 0 : 0;
    if (!(table instanceof E.Collection) || g.rep[over] !== Rep.Value || !this.stepAsEver(table instanceof E.JSMap ? E.Steps.Map : E.Steps.Set)) return 0;
    if (walker instanceof E.CollectionIterator && walker.gives === E.Gives.Entries) return 0;
    if (over === v && !(table instanceof E.JSSet && this.isUsualTable(v, table))) return 0;
    const isKey = !(walker instanceof E.CollectionIterator) || walker.gives === E.Gives.Keys || table instanceof E.JSSet;
    const [keyed, like] = [this.compute(table instanceof E.JSMap ? K.AsMap : K.AsSet, Rep.Part, over), table.entries.find(each => each.key !== EMPTY)];
    let i = 0;
    for (const r of targets) {
      const further = (): i32 => this.add(K.Or, Rep.Int, 0, this.add(K.AddWrap, Rep.Int, 0, i, this.constant(1)), this.add(K.Shr, Rep.Int, 0, i, this.constant(31)));
      i = this.add(K.EntryFrom, Rep.Int, 0, keyed, i === 0 ? this.add(K.FirstEntry, Rep.Int, 0, keyed) : further());
      this.put(r, this.seen(this.add(isKey ? K.KeyAt : K.ValueIn, Rep.Value, 0, keyed, i), like === undefined ? EMPTY : isKey ? like.key : like.value));
    }
    this.put(holder, this.constant(null));
    this.put(holder + 1, this.constant(targets.length));
    return (pc + sizeAt(code, pc)) >>> 0;
  }

  private firstUnits(v: i32, seen: string, targets: u16[]): boolean {
    if (targets.length > seen.length || !this.mayBe(v, Type.Text) || !realm.stringIteration.areIntact() || !this.stepAsEver(E.Steps.String)) return false;
    const isText = this.text(v);
    this.rely(E.symIterator, realm.stringProto);
    for (const [k, r] of targets.entries()) {
      const unit = this.range(this.guarded(this.compute(K.CharCodeAt, Rep.Int, v, this.constant(k), Heap.Nothing, Why.Bounds), isText), 0, 0xffff);
      this.try(K.IsBelow, Why.Bounds, Rep.None, unit, this.constant(0xd800));
      this.put(r, this.compute(K.FromCharCode, Rep.Value, unit));
    }
    this.put(this.unit(1), this.constant(null));
    this.put(this.unit(1) + 1, this.constant(targets.length));
    return true;
  }

  private firstNumbers(v: i32, seen: E.TypedArray, targets: u16[]): boolean {
    const [holder, typed] = [this.unit(1), this.kindOfTyped(v)];
    if (typed === 0 || targets.length === 0 || targets.length > seen.length || !seen.iteratesPlainly() || !this.mayBe(v, Type.Typed) || !this.iteratesPlainly()) return false;
    const isMade = !this.isTypedToBe(v);
    const isTyped = isMade ? this.as(v, Type.Typed, K.AsTyped) : 0;
    if (isMade) this.guarded(this.demand(K.HasUsualLength, Why.Kind, v, 0, Heap.Shapes), isTyped);
    else this.rely(E.symIterator, seen.ownShape.proto);
    const all = targets.map<i32>((_, k) => (isMade ? this.elementOf(v, this.constant(k), Seen.Typed, typed, false) : this.itemAt(v, k)));
    for (const [k, r] of targets.entries()) this.put(r, all[k]);
    this.put(holder, this.constant(null));
    this.put(holder + 1, this.constant(targets.length));
    return true;
  }

  unpack(op: Op): void {
    const [into, which] = [this.unit(1), op === Op.IterStep || op === Op.PatternIter ? 2 : 1];
    const isPlain = this.frame.notes.timesAt(this.pc) === 0 && this.iteratesPlainly();
    const it = isPlain && op === Op.PatternIter ? this.groupsOf(this.get(which)) : this.get(which);
    const isArray = isPlain && fits(this.typeHere(it), Type.Array);
    if (op === Op.IterClose && this.placeOfState(it) !== 0) this.drive(it);
    else if (op === Op.IterClose || op === Op.IterCloseQuietly) {
      const isStepper = g.type[it] === Type.Stepper && this.iteratesPlainly();
      if (!isArray && !isStepper && (this.kinds(it) & ~Seen.Nullish) !== 0 && !this.lacksReturn(it)) this.effect(op, it, this.frame.course.terrain.closings.has(this.pc) ? this.nothing : this.frame.values[into + 1]);
    } else if (op === Op.LiteralIter || op === Op.LiteralArray) {
      if (!this.iteratesPlainly()) return this.leave(Why.Unknown);
      if (op === Op.LiteralIter) this.set(1, this.nothing), this.put(into + 1, this.constant(0));
    } else if (op === Op.PatternIter) {
      const all = !isPlain ? 0 : this.thawed(it, 2) || ((this.likely(it, 2) & ~Seen.Array) === 0 && this.mayBe(it, Type.Array) ? it : 0);
      if (all !== 0) this.lengthOfArray(all), this.shaped(all, this.shapeToIterate(all));
      const method = all === 0 && this.seemsToHaveScript(it, 2) && !this.has(Why.Kind) && !this.isShielded ? this.methodOf(it, E.symIterator) : 0;
      this.put(into + 1, this.constant(0));
      const given = method === 0 ? 0 : this.callFound(method, it, [], Outcome.Iterator, into, g.isConstant(it));
      const isReader = this.block >= 0 && !this.isUnsettled && g.sample[given] instanceof E.CollectionIterator && this.isFresh(given);
      const next = isReader ? this.firstFew(given) : 0;
      if (next !== 0) return void (this.after = next);
      const made = all || (method !== 0 ? this.iteratorFrom(given) : g.sample[it] instanceof E.GeneratorObject ? this.iterate(it) : this.another(op, it));
      if (method !== 0 && this.isScripted(made)) this.ofPatterns.add(made);
      if (this.block >= 0) this.set(1, made);
    } else if (!this.stepsBeyond(it) && (!this.ofPatterns.has(it) || !this.stepByHand(it))) this.stepAt(it, isArray);
  }

  /** A list in place of a match that nobody is going to see */
  private groupsOf(v: i32): i32 {
    if (!this.isMatchToBe(v) || !this.isLeftBehind(v)) return v;
    const all = this.groupsIn(v, this.neededBy(this.pc) ?? new Array<boolean>(this.patternOfMatch(v)?.groups ?? 0).fill(true));
    return all.length === 0 || all.includes(0) ? v : this.newList(all);
  }

  /** What is left of the pattern runs no code, so it need not be noted that the array is at its end. */
  private endsQuietly(): boolean {
    const [code, holder] = [this.frame.code, this.unit(2)];
    for (let [pc, left] = [this.after, 40]; left > 0; pc += sizeAt(code, pc), left--) {
      if (opAt(code, pc) === Op.Jump && code.handlers.some((end, i) => (i & 3) === 1 && end === pc)) pc = wide(code.ops, pc + 1);
      const op = opAt(code, pc);
      if ((op === Op.IterClose && code.ops[pc + 1] === holder) || (op === Op.IterRest && code.ops[pc + 2] === holder)) return true;
      const isQuiet = op <= Op.LoadTDZ || (op >= Op.JTrue && op <= Op.JNeNull) || op === Op.SetScoped0 || op === Op.Changes || op === Op.Here || op === Op.NewArray;
      if (!isQuiet && !(op === Op.IterStep && code.ops[pc + 2] === holder)) return false;
    }
    return false;
  }

  /** In an array that may be too short. False if that takes more. */
  private stepsBeyond(it: i32): boolean {
    const [i, isKnown] = [this.unit(3), this.isListToBe(it)];
    if (isKnown ? i < this.partsOf(it).length : this.frame.notes.timesAt(this.pc) !== 1 || !fits(this.typeHere(it), Type.Array)) return false;
    if (!this.iteratesPlainly() || !this.endsQuietly()) return false;
    const v = isKnown ? this.nothing : this.compute(K.GetAtOrNothing, Rep.Value, it, this.constant(i), this.elementsIn(it), Why.Bounds);
    if (!isKnown) g.heap[v] = 0;
    this.put(this.unit(2) + 1, this.constant(i + 1));
    this.set(1, v);
    return true;
  }

  /** Nothing notes in these that they are done. */
  private readonly ofPatterns = new Set<i32>();

  forgetPatterns(): void {
    this.ofPatterns.clear();
  }

  private lacksReturn(it: i32): boolean {
    if (!this.isScripted(it)) return false;
    const found = this.getKnown(this.partOfRecord(it, 0), "return" as E.Key);
    this.set(1, it);
    return found !== 0 && this.is(found, undefined);
  }

  private stepByHand(it: i32): boolean {
    const [holder, handler, after] = [this.unit(2), this.handler, this.after];
    if (!this.isScripted(it) || (handler >= 0 && this.frame.course.terrain.isLive(handler, holder))) return false;
    this.put(holder + 1, this.constant(this.unit(3) + 1));
    const result = this.callInPlace(this.partOfRecord(it, 1), this.partOfRecord(it, 0), Outcome.Step, this.unit(1));
    if (result < 0) return false;
    const [isRare, values] = [!this.frame.notes.has(after, Why.NoData), this.frame.values];
    let ways = 0;
    this.eachStep(result, value => {
      this.put(holder, value === 0 ? this.constant(null) : it);
      this.set(1, value || this.nothing);
      if (value === 0 && isRare) return this.leave(Why.NoData, this.exitTo(after));
      this.settle();
      ways = this.go(values, ways);
    });
    this.arrive(ways, values, after);
    return true;
  }

  /** With what `next` has given: the value, or 0 at the end */
  private eachStep(result: i32, visit: (value: i32) => void): void {
    const [by, f] = [this.sorted, this.frame], values = f.values.slice();
    const go = (value: i32): void => (visit(value), f.values.set(values));
    if (result !== 0) {
      const value = this.another(Op.IterParts, result);
      this.asks(K.JThis, value, 0, this.sew(TDZ));
      const [from, epochs] = [this.branch(), this.epochs.slice()];
      for (const way of [0, 1]) {
        this.epochs.set(epochs);
        this.follow(from, way);
        this.isUnsettled = true;
        go(way === 0 ? 0 : value);
      }
    }
    if (by !== null && this.take(by.otherwise) !== 0) go(0);
    const value = by === null ? 0 : this.take(by.returns);
    if (value !== 0) go(value);
  }

  private pairByHand(it: i32): u32 {
    const [f, pc, after, place] = [this.frame, this.pc, this.after, this.unit(2)];
    const goTo = (next: u32): void => (this.settle(next), this.jump(next), this.at(pc));
    this.setDone(place, 1);
    this.sorted = null;
    this.eachStep(this.callFound(this.partOfRecord(it, 1), this.partOfRecord(it, 0), [], Outcome.Pair, 0, false), pair => {
      if (pair === 0) return goTo(wide(f.code.ops, pc + 4));
      this.setDone(place, 0);
      const anyhow = (): void => {
        this.set(1, this.another(Op.IterNext, pair, this.constant(this.unit(3))));
        this.put(this.unit(1) + 1, this.add(K.Second, Rep.Value));
        goTo(after);
      };
      if (this.isUnsettled || !this.iteratesPlainly()) return anyhow();
      if (this.isListToBe(pair)) return this.takeApart(pair), goTo(after);
      const isPair = this.add(K.IsPair, Rep.Bool, 0, this.escaped(pair));
      g.unit[8 * isPair + 5] = this.sew(realm.arrayShape);
      this.asks(K.JNotNought, isPair);
      const [from, values, epochs] = [this.branch(), f.values.slice(), this.epochs.slice()];
      this.follow(from, 1);
      anyhow();
      f.values.set(values);
      this.epochs.set(epochs);
      this.follow(from, 0);
      for (const k of [0, 1]) {
        const n = this.add(K.OfPair, Rep.Value, 0, pair);
        g.unit[8 * n + 5] = k;
        this.put(this.unit(1) + k, n);
      }
      goTo(after);
    });
    return 0;
  }

  restOf(it: i32, from: u16): i32 {
    const all = this.isListToBe(it) ? this.itemsOf(it) : null;
    const isPlain = all === null && fits(this.typeHere(it), Type.Array) && !this.has(Why.Bounds) && this.iteratesPlainly();
    const rest = all !== null ? this.newList(all.slice(from)) : isPlain ? this.madeAlone(this.try(K.RestOf, Why.Bounds, Rep.Value, 0, it)) : 0;
    if (isPlain) g.unit[8 * this.seen(rest, g.sample[it]) + 5] = from;
    this.set(2, this.constant(null));
    const n = rest || this.another(Op.IterRest, it, this.constant(from));
    g.can[n] &= Seen.Object;
    return n;
  }

  private stepAt(it: i32, isArray: boolean): void {
    const [holder, i] = [this.unit(2), this.unit(3)];
    const v = isArray ? this.itemAt(it, i) || this.compute(K.GetAt, Rep.Value, it, this.constant(i), this.elementsIn(it), Why.Bounds) : 0;
    if (!isArray && it !== this.nothing && (this.kinds(it) & Seen.Undefined) !== 0) this.demand(K.IsNot, Why.Unknown, it, 0);
    const lasts = !isArray && !this.frame.notes.has(this.after, Why.NoData) && this.sourceOf(it) !== 0;
    this.put(holder + 1, this.constant(i + 1));
    if (isArray) this.set(1, v);
    if (isArray || it === this.nothing) return;
    this.put(holder, this.constant(null));
    const step = lasts ? this.stepOf(it) : this.another(Op.IterStep, it, this.constant(i));
    this.asks(K.JThis, step, 0, this.sew(TDZ));
    const from = this.branch();
    this.follow(from, 0);
    this.set(1, this.nothing);
    const done = lasts ? 0 : this.go(this.frame.values, 0);
    if (lasts) this.leave(Why.NoData, this.exitTo(this.after));
    this.follow(from, 1);
    this.put(holder, it);
    this.set(1, step);
    if (!lasts) this.arrive(this.go(this.frame.values, done), this.frame.values, this.after);
  }

  /** One of a few. */
  private among(all: i32[], i: i32, isUsual: boolean): i32 {
    this.add(K.Table, Rep.None, i);
    const from = this.block;
    let ways = 0;
    for (let k = 0; k <= all.length; k++) {
      g.ways[from].push(-1);
      this.follow(from, k);
      if (k < all.length || isUsual) ways = this.give(all.at(k) ?? this.nothing, ways);
      else this.leave(Why.Unknown);
    }
    return this.take(ways);
  }

  private argumentAt(i: i32, skip: int): i32 {
    const f = this.frame;
    const all = f.given.slice(skip);
    if (this.lowest(i) < 0 && !g.isConstant(i)) this.demand(K.IsPositive, Why.Unknown, i);
    const isUsual = !E.epochs.indexedProtos && !(g.isConstant(i) && g.low[i] < 0);
    this.relies ||= isUsual;
    if (f.from === 0 && !f.isGivenAll && !isUsual) return this.leave(Why.Unknown), 0;
    if (f.from === 0 && g.isConstant(i) && g.low[i] >= 0 && g.low[i] < all.length) return all[g.low[i]];
    if (f.from === 0 && g.isConstant(i)) return isUsual ? this.nothing : (this.leave(Why.Unknown), 0);
    if (f.from === 0) return this.among(all, i, isUsual);
    const at = skip === 0 ? i : this.compute(K.AddWrap, Rep.Int, i, this.constant(skip));
    if (isUsual) return this.add(K.GivenOrNothing, Rep.Value, 0, f.from, at, f.count);
    if (g.isConstant(i) && g.low[i] < 0) return this.leave(Why.Unknown), 0;
    this.try(K.IsBelow, Why.Unknown, Rep.None, at, f.count);
    return this.add(K.GetGiven, Rep.Value, 0, f.from, at);
  }

  private countFrom(skip: int): i32 {
    const f = this.frame;
    if (f.isGivenAll) return this.constant(Math.max(f.given.length - skip, 0));
    if (g.isConstant(f.count) || (f.from === 0 && skip >= f.given.length)) return this.constant(Math.max(g.high[f.count] - skip, 0));
    if (skip === 0) return f.count;
    return this.range(this.compute(K.Max, Rep.Int, this.compute(K.SubWrap, Rep.Int, f.count, this.constant(skip)), this.constant(0)), 0, 0x1000000);
  }

  private restFrom(skip: int): i32 {
    if (this.frame.isGivenAll) return this.newArray(this.frame.given.slice(skip), 0);
    if (skip > 255) throw new Unfit("too many parameters");
    const any = (): i32 => this.ofGiven(Op.Rest + skip * 256, this.nothing);
    const n = this.frame.from !== 0 ? any() : this.byCount(skip, this.countFrom(skip), given => this.newList(given), any);
    this.array(n);
    return n;
  }

  private argumentsOf(op: Op): i32 {
    const f = this.frame, [isStrict, isMapped] = [op === Op.Arguments || f.code.isStrict, op === Op.MappedArguments];
    const canWait = f.isGivenAll && f.given.length <= MOST_LISTED && !E.observing.isClose;
    if (!canWait) return this.ofGiven(op, f.callee, isMapped ? this.escaped(f.scope) : 0);
    return this.newArguments(isStrict ? this.nothing : f.callee, isMapped ? f.scope : this.nothing, f.given);
  }

  private expectCount(): void {
    const f = this.frame, seen = g.sample[f.count];
    if (f.isGivenAll || g.isConstant(f.count) || typeof seen !== "number" || this.has(Why.NotRun)) return;
    this.asks(K.JNe, f.count, this.constant(seen));
    const from = this.branch();
    this.follow(from, 0);
    this.leave(Why.NotRun);
    this.follow(from, 1);
    f.count = this.constant(seen);
  }

  /** What that register begins with */
  putOffIn(r: int): i32 {
    const { code, course, notes } = this.frame;
    if (notes.makesAfter < 0) return this.nothing;
    return r === course.terrain.lateRest ? this.restFrom(code.parameters) : r === course.terrain.lateArguments ? this.argumentsOf(Op.ArgumentsObject) : this.nothing;
  }

  private makeUnlessMade(which: int): void {
    const made = this.get(which), { lateRest, lateArguments } = this.frame.course.terrain;
    if ((this.kinds(made) & Seen.Undefined) === 0 || (this.unit(which) !== lateRest && this.unit(which) !== lateArguments)) return;
    const now = this.either(K.JUndefined, this.escaped(made), 0, () => this.escaped(this.putOffIn(this.unit(which))), () => made);
    g.can[now] &= Seen.Object;
    this.set(which, now);
  }

  private sliceMade(made: i32): u32 {
    const start = this.get(4);
    return this.result(this.call(this.get(2), this.get(3), this.is(start, null) ? [made] : [made, start], this.unit(1), true));
  }

  withArguments(op: Op): u32 {
    const f = this.frame;
    const skip = (op >= Op.RestArray && op <= Op.JNotRest) || op === Op.ForwardRest ? f.code.parameters : 0;
    if (op === Op.Rest) return this.result(this.restFrom(this.unit(2)));
    if (op === Op.Arguments || op === Op.MappedArguments) return this.result(this.argumentsOf(op));
    if (op === Op.NoteArguments) return this.ofGiven(op, this.nothing), this.after;
    if (op === Op.JNotCount && this.unit(1) === 0) this.expectCount();
    if (op === Op.JNotCount) return this.strictly(this.countFrom(0), this.constant(this.unit(1)), 0, 0), this.jumpIf(false, 2);
    if (op === Op.RestInto) {
      for (let i = 0; i < this.unit(2); i++) this.put(this.unit(1) + i, f.from === 0 ? (f.given.at(skip + i) ?? this.nothing) : this.add(K.GetGiven, Rep.Value, 0, f.from, this.constant(skip + i)));
      return this.after;
    }
    const which = placeOfLate(op);
    if (f.notes.makesAfter >= 0) this.makeUnlessMade(which);
    const made = this.get(which);
    const isMade = (this.kinds(made) & Seen.Undefined) === 0;
    if (isMade && which === 1) return this.after;
    if (isMade && op === Op.JNotRest) return this.knows(false), this.jumpIf(false, 3);
    if (isMade && op === Op.RestLength) return this.result(this.lengthOfArray(made));
    if (isMade && op === Op.RestAt) return this.result(this.element(this.getElement(made, this.get(3), 2, 3), K.GetElement, null, 3));
    if (isMade && op === Op.ArgumentAt) return this.result(this.element(this.getElement(made, this.get(2), 3, 2), K.GetElement, null, 2, 3));
    if (isMade && op === Op.ArgumentCount) return this.result(this.getLength(made, new Cache("length")));
    if (isMade && op === Op.SliceArguments) return this.sliceMade(made);
    if (isMade) return this.result(this.call(this.get(2), this.get(3), [this.get(4), made], this.unit(1), true));
    if (made !== this.nothing) this.set(which, this.demandThis(made, undefined, Why.Unknown));
    if (op === Op.RestArray) return this.result(this.restFrom(skip));
    if (op === Op.ArgumentsObject) return this.result(this.argumentsOf(op));
    if (op === Op.ArgumentCount || op === Op.RestLength) return this.result(this.countFrom(skip));
    if (op === Op.ForwardRest && skip > 255) return this.leave(Why.Unknown), 0;
    if (op === Op.CallForward || op === Op.ForwardRest) return this.result(this.forward(this.get(2), this.get(3), this.get(4), this.unit(1), skip, this.countFrom(skip)));
    if (op === Op.JNotRest) {
      if (this.iteratesPlainly()) this.strictly(this.countFrom(skip), this.constant(this.unit(1)), 0, 0);
      else this.knows(false);
      return this.jumpIf(false, 3);
    }
    const k = op === Op.ArgumentAt ? 2 : op === Op.RestAt ? 3 : 4;
    const given = op === Op.SliceArguments && this.is(this.get(k), null) ? this.constant(0) : this.get(k);
    if ((this.likely(given, k) & ~Seen.Int) !== 0 || (this.kinds(given) & Seen.Int) === 0) return this.leave(Why.Unknown), 0;
    const i = this.int(given, k, Why.Unknown);
    if (op !== Op.SliceArguments) return this.result(this.argumentAt(i, skip));
    if (!g.isConstant(i) || g.low[i] < 0) return this.leave(Why.Unknown), 0;
    this.demandThis(this.value(this.get(2)), realm.call, Why.Unknown);
    this.demandThis(this.value(this.get(3)), realm.arraySlice, Why.Unknown);
    return this.result(this.restFrom(g.low[i]));
  }
}

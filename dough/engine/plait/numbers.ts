"use dough";
// Forms of values, arithmetic, and tests.
import { atom, bitsOf, EMPTY, heldAsInt32, int, isAtom, u64 } from "dough";
import * as E from "../index.ts";
import { Arith, Op } from "../index.ts";
import { K, Two, Type } from "./cases.ts";
import { fits, g, Heap, kindsOfType, MAY_PAIR, N, Rep, Unfit } from "./graph.ts";
import { kindOf, Mixture, Seen, slotOf, Whence, Why } from "./notes.ts";
import { Fact, State } from "./state.ts";
import { sizeAt, Wanted, wide } from "./terrain.ts";

export const LEAST = -2147483648;
export const MOST = 2147483647;
const SMALL = 1 << 24;
export const LONG_TEXT = 1024;
export const WIDEST = 54;
const times = (a: number, b: number): number => 0 + a * b;
const fitsInt = (low: number, high: number): boolean => low >= LEAST && high <= MOST;

/** As in weave-ways.ts */
export const enum Met {
  Nothing,
  Numbers,
  Others,
  /** By a test for equality: these, or nothing */
  Objects,
  Supposed = 253,
  Usual,
}

/** It has no more digits than an integer of 32 bits. */
export const isRound = (x: number): boolean => (bitsOf(x) & 0x1fffffn) === 0n;

/** To single precision, and it has hardly come that way by chance. */
const seemsRounded = (x: E.JS | Empty): boolean => typeof x === "number" && Math.fround(x) === x && (E.isEager || (bitsOf(x) & 0x1ffffffffffn) !== 0n);

export abstract class Numbers extends State {
  // ── what to expect ──

  /** What woven code has met. */
  get met(): u8 {
    const met = this.frame.metAt(this.pc);
    return met === Met.Supposed ? (this.seemNumbers ? Met.Numbers : Met.Others) : met || (this.hasMissed ? Met.Numbers : Met.Nothing);
  }

  /** The operands of the sum at hand */
  private seemNumbers = false;

  /** What twins have instead of calls has no quick way there, and misses each time. */
  get hasMissed(): boolean {
    return this.op !== Op.Inner && this.frame.hasMissed(this.pc);
  }

  private byShapes(n: i32): int {
    const shapes = g.rep[n] !== Rep.Value || g.isConstant(n) || this.has(Why.Kind) ? null : this.shapesOf(n);
    const seen = g.sample[n];
    if (shapes === null) return 0;
    if (seen instanceof E.Loose && shapes.includes(seen.ownShape)) return shapes.length === 1 ? kindOf(seen) : 0;
    if (shapes.every(it => !it.isSpecial && !this.isBuiltOn(it))) return Seen.Plain;
    if (shapes.every(it => E.realm.typedShapes.includes(it))) return Seen.Typed;
    const isOfArrays = (it: E.Shape): boolean => it.proto !== null && (it.proto === E.realm.arrayProto || isOfArrays(it.proto.shape));
    return shapes.every(it => it.isSpecial && isOfArrays(it)) ? Seen.Array : 0;
  }

  /** `Seen`, or 0. `k`: the operand that it is, or 0. */
  likely(n: i32, k: int): int {
    const can = this.kinds(n);
    const noted = k === 0 || this.overlooks ? 0 : this.frame.notes.seen[this.pc + k];
    const all = (this.byShapes(n) || noted | (g.sample[n] === EMPTY ? 0 : kindOf(g.constantIn(n)))) & can;
    return all !== 0 || (can & (can - 1)) !== 0 ? all : can;
  }

  isWhole(n: i32): boolean {
    return g.rep[n] === Rep.Int || g.rep[n] === Rep.Uint || g.rep[n] === Rep.Long || g.rep[n] === Rep.Bool;
  }

  /** How to take an operand of arithmetic: `Int`, `Real`, or as it comes. */
  expected(n: i32, k: int): Rep {
    if (g.rep[n] !== Rep.Value) return g.rep[n] === Rep.Real ? Rep.Real : Rep.Int;
    const [likely, met] = [this.likely(n, k), this.met];
    if ((likely & ~Seen.Number) !== 0 || (this.kinds(n) & Seen.Number) === 0 || this.frame.notes.timesAt(this.pc) > 3) return Rep.Value;
    if (met !== Met.Nothing && met !== Met.Numbers && met !== Met.Usual && !this.isVariedByNumbers(likely)) return Rep.Value;
    if ((likely & Seen.Real) !== 0 || this.mayTurnOut(k)) return Rep.Real;
    return met === Met.Nothing || met === Met.Usual || (likely === Seen.Int && !this.has(Why.Kind)) ? Rep.Int : Rep.Real;
  }

  /** Among fractions, what neither counts nor indexes is only whole for the time being. */
  private mayTurnOut(k: int): boolean {
    const f = this.frame;
    return k !== 0 && this.unit(k) < f.code.registers && f.hasFractions && !f.course.terrain.wants(Wanted.Integer, this.pc, this.unit(k));
  }

  private counts(k: int): boolean {
    return this.unit(k) < this.frame.code.registers && this.frame.course.terrain.wants(Wanted.Integer, this.pc, this.unit(k));
  }

  /** It is a number if it is anything. */
  mayBeMissing(n: i32, k: int): boolean {
    const others = this.likely(n, k) & ~Seen.Number;
    return others !== 0 && (others & ~(Seen.Undefined | Seen.Null)) === 0 && this.frame.notes.timesAt(this.pc) <= 3;
  }

  /** Woven code does not tell what it has met other than numbers. The list may, from which it comes. */
  private lookAround(n: i32, k: int): void {
    const [seen, holder] = [this.frame.notes.seen, this.holderOf(n)], element = holder || n;
    const list = this.met > Met.Numbers && this.met !== Met.Usual && g.op[element] === K.GetAt ? g.sample[g.input[4 * element + 1]] : EMPTY;
    if (k === 0 || seen[this.pc + k] !== 0 || !(list instanceof E.JSArray)) return;
    let all = 0;
    for (let i = 0; i < 64 && i < list.elems.length; i++) {
      const v = holder === 0 ? list.elems[i] : slotOf(list.elems[i], g.unit[8 * n + 5]);
      if (v !== EMPTY) all |= kindOf(v);
    }
    const others = all & ~Seen.Number;
    if (others !== 0 && (others & ~(Seen.Undefined | Seen.Null)) === 0) seen[this.pc + k] = all;
  }

  /** What is compared with a number, or with nothing, is taken for the same. */
  mayBeCompared(x: i32, y: i32, kx: int, ky: int): boolean {
    const [all, wanted] = [this.likely(x, kx) | this.likely(y, ky), Seen.Number | Seen.Undefined | Seen.Null];
    if (all === 0 || (all & ~wanted) !== 0 || (this.kinds(x) & wanted) === 0 || (this.kinds(y) & wanted) === 0) return false;
    return this.frame.notes.timesAt(this.pc) <= 3 && ((all & ~Seen.Number) !== 0 || !this.has(Why.Kind));
  }

  compared(n: i32): i32 {
    return g.isConstant(n) ? this.real(this.constant(E.toNumber(g.constantIn(n)))) : this.compute(K.AsCompared, Rep.Real, n);
  }

  /** As what it seems to be */
  asBool(n: i32, k: int): i32 {
    return g.isConstant(n) || this.likely(n, k) !== Seen.Bool || this.frame.notes.timesAt(this.pc) > 2 ? n : this.bool(n);
  }

  bool(n: i32): i32 {
    if (g.rep[n] !== Rep.Value) return n;
    const it = this.range(this.compute(K.AsBool, Rep.Bool, n), 0, 1);
    this.narrow(n, Seen.Bool);
    return it;
  }

  /** Of an operand beside which there is a boolean */
  besideBool(n: i32, other: i32, k: int): i32 {
    if (g.rep[n] !== Rep.Value || g.rep[other] !== Rep.Bool || g.isConstant(n)) return n;
    const likely = this.likely(n, k);
    if ((likely & ~Seen.Number) !== 0 || (this.kinds(n) & Seen.Number) === 0 || this.frame.notes.timesAt(this.pc) > 2) return n;
    return (likely & Seen.Real) === 0 && !this.has(Why.Kind) ? this.int(n) : this.real(n);
  }

  /** What is missing counts as zero. */
  private canBeCut(n: i32, k: int): boolean {
    return this.expected(n, k) !== Rep.Value || this.mayBeMissing(n, k);
  }

  /** Of an integer that has been divided by a power of two. Else 0. */
  private exactPart(n: i32, why: Why): i32 {
    const [x, by] = [g.input[4 * n + 1], g.input[4 * n + 2]], shift = g.op[n] === K.MulReal && g.isConstant(by) ? -Math.log2(g.numberOf(by)) : 0;
    if (!(shift >= 1 && shift <= 30) || g.op[x] !== K.IntToReal || 2 ** -Math.round(shift) !== g.numberOf(by)) return 0;
    const [whole, bits] = [g.input[4 * x + 1], Math.round(shift) | 0], it = this.compute(K.PartOfInt, Rep.Int, whole, 0, Heap.Nothing, why, bits);
    g.setWide(it, 6, ((1 << bits) - 1) | 0);
    return this.range(it, g.low[whole] >> bits, g.high[whole] >> bits);
  }

  /** A quotient, where there have only been integers so far. */
  wholeIfUsual(n: i32): i32 {
    const isPart = g.op[n] === K.MulReal && g.isConstant(g.input[4 * n + 2]) && Math.abs(g.numberOf(g.input[4 * n + 2])) < 1;
    if ((g.op[n] !== K.DivReal && !isPart) || !this.frame.isWoven || this.hasMissed || this.has(Why.Kind)) return n;
    return this.met === Met.Nothing || this.met === Met.Usual ? this.int(n) : n;
  }

  private isVariedByNumbers(likely: int): boolean {
    return this.met === 255 && (likely !== 0 || !this.has(Why.Kind));
  }

  // ── forms ──

  origin(n: i32): i32 {
    return g.op[n] === K.AsInt || g.op[n] === K.AsNumber || g.op[n] === K.AsFraction || g.op[n] === K.AsMixed || g.op[n] === K.AsBool ? g.input[4 * n + 1] : n;
  }

  /** To be wrong about that costs little, as long as it is always so. */
  private isFraction(n: i32, depth: int): boolean {
    const [op, a, b] = [g.op[n], g.input[4 * n + 1], g.input[4 * n + 2]], is = (it: i32): boolean => this.isFraction(it, depth + 1);
    if (this.isMixed(n, depth) || op === K.GetFloat32 || op === K.Fround) return false;
    if (g.isConstant(n)) return !isRound(g.numberOf(n));
    const seen = g.sample[n];
    if (op === N.Phi && typeof seen === "number" && seen !== 0 && seen !== 1) return !isRound(seen);
    if (depth > 3) return true;
    if (op === K.NegReal || op === K.AbsReal || (op === K.DivReal && g.isConstant(b) && isRound(1 / g.numberOf(b)))) return is(a);
    if (op === K.AddReal || op === K.SubReal || (op === K.MulReal && (g.isConstant(a) || g.isConstant(b)))) return is(a) || is(b);
    return op !== K.IntToReal && op !== K.UintToReal && op !== K.LongToReal && op !== K.AsNumber && (op < K.Floor || op > K.Round);
  }

  /** Now whole, now not */
  private isMixed(n: i32, depth: int): boolean {
    const [op, a, b] = [g.op[n], g.input[4 * n + 1], g.input[4 * n + 2]], is = (it: i32): boolean => this.isMixed(it, depth + 1);
    if (op === K.AsMixed || (op === K.GetFloat64 && g.unit[8 * n + 7] !== 0)) return true;
    if (depth > 3) return false;
    if (op >= K.MinReal && op <= K.Greater) return is(a) || is(b);
    if (op === K.NegReal || op === K.AbsReal) return is(a);
    return op >= K.AddReal && op <= K.MulReal && (is(a) || is(b)) && !this.isFraction(a, depth + 1) && !this.isFraction(b, depth + 1);
  }

  private mixtureIn(n: i32): int {
    return (this.it.code.notes!.mixture | this.frame.notes.mixtureAt(this.pc) | (this.it.codes.at(g.code[n])?.notes?.mixtureAt(g.pc[n]) ?? 0)) & ~Mixture.Results;
  }

  private isAmongIntegers(n: i32): boolean {
    const list = g.op[n] === K.GetAt ? g.sample[g.input[4 * n + 1]] : EMPTY;
    let count = 0;
    for (let i = 0; list instanceof E.JSArray && i < 32 && i < list.elems.length; i++) if (heldAsInt32(list.elems[i])) count++;
    return count > 3;
  }

  private wayToUnbox(n: i32, k: int): K {
    const met = this.mixtureIn(n) | (k === 0 ? 0 : this.frame.notes.mixtureAt(this.pc + k));
    if ((met & Mixture.Integers) !== 0 || met === (Mixture.Whole | Mixture.Fractions)) return K.AsMixed;
    this.maySurprise = true;
    return met === Mixture.Whole || (met === 0 && this.likely(n, k) === Seen.Int) ? K.AsNumber : K.AsFraction;
  }

  holderOf(n: i32): i32 {
    return g.op[n] === K.GetWithin ? g.input[4 * n + 1] : g.op[n] === K.GetSlot ? g.input[4 * g.input[4 * n + 1] + 1] : 0;
  }

  /** Of what is in that slot. `n`: what reads it, or 0. */
  noteWhence(o: i32, slot: int, n: i32): void {
    const element = this.holderOf(o) || o, op = g.op[element];
    if (element === 0 || (op !== K.GetAt && op !== K.GetAtOrNothing && op !== K.GetAtOrBeside && op !== K.StepArray)) return;
    const from = g.sample[g.input[4 * element + 1]], list = from instanceof E.ArrayIter ? from.array : from;
    if (!(list instanceof E.JSArray) || list.elems.length < 64) return;
    const it = new Whence(list, element === o ? -1 : g.unit[8 * o + 5], slot);
    this.frame.notes.whence.set(this.pc, it);
    if (n !== 0) this.it.codes.at(g.code[n])?.notes?.whence.set(g.pc[n], it);
  }

  /** If it is taken from a list, or from what is in one, the short texts there become atoms. */
  wantsAtom(n: i32): void {
    const o = this.holderOf(n), element = o || n, op = g.op[element], slot = g.unit[8 * n + 5];
    if (op !== K.GetAt && op !== K.GetAtOrNothing && op !== K.GetAtOrBeside && op !== K.StepArray) return;
    const [from, like] = [g.sample[g.input[4 * element + 1]], g.sample[element]], list = from instanceof E.ArrayIter ? from.array : from;
    if (!(list instanceof E.JSArray) || (list.flags & (E.O.Asked | E.O.Guarded)) !== 0) return;
    const isDue = (v: string): boolean => v.length <= 24 && !isAtom(v);
    for (let i = 0; i < list.elems.length && i < 1024; i++) {
      const it = list.elems[i];
      if (o === 0 && typeof it === "string" && isDue(it)) list.elems[i] = atom(it);
      if (o === 0 || !(it instanceof E.PlainObject && like instanceof E.PlainObject) || it.ownShape !== like.ownShape || slot >= it.slots.length) continue;
      const text = it.slots[slot];
      if (typeof text === "string" && isDue(text) && (it.flags & E.O.Guarded) === 0) it.slots[slot] = atom(text);
    }
  }

  boxesBy(n: i32, usual: K, fraction: K): K {
    const isHoped = ((this.it.code.notes!.mixture | this.frame.notes.mixtureAt(this.pc)) & Mixture.Results) === 0 && this.isFraction(n, 0);
    this.maySurprise ||= isHoped;
    return isHoped ? fraction : usual;
  }

  maySurprise = false;

  /** The instruction can be done all over. */
  mayLeave = false;

  /** `isHere`: what is known here holds where the nodes go. */
  private box(n: i32, isHere: boolean): i32 {
    const rep = g.rep[n];
    if (rep === Rep.Value) return n;
    if (g.isConstant(n)) return this.constantAs(n, Rep.Value);
    if (rep === Rep.Real && this.origin(n) !== n) return this.origin(n);
    if (g.op[n] === K.IntToReal) return this.box(g.input[4 * n + 1], isHere);
    const op = rep === Rep.Int ? K.OfInt : rep === Rep.Uint ? K.OfUint : rep === Rep.Bool ? K.OfBool : rep === Rep.Long ? K.OfLong : this.boxesBy(n, K.OfReal, isHere && this.mayLeave && this.recall(K.OfFraction, n, 0, 0) === 0 ? K.OfFractionSoFar : K.OfFraction);
    const boxed = isHere ? this.compute(op, Rep.Value, n) : this.add(op, Rep.Value, 0, n);
    g.can[boxed] = g.can[n];
    return this.seen(boxed, g.sample[n]);
  }

  value(n: i32): i32 {
    return this.box(n, true);
  }

  boxed(n: i32): i32 {
    return this.box(n, false);
  }

  /** As an operand of arithmetic. */
  private unboxed(n: i32): i32 {
    const op = g.op[n];
    return this.asCount(op >= K.OfInt && op <= K.OfLong ? g.input[4 * n + 1] : n);
  }

  /** A number in place of a boolean. */
  asCount(n: i32): i32 {
    if (g.rep[n] !== Rep.Bool) return n;
    if (g.isConstant(n)) return this.constant(g.low[n]);
    const it = this.range(this.compute(K.Move, Rep.Int, n), 0, 1);
    g.type[it] = Type.Int;
    return it;
  }

  /** From now on the register has it in that form. */
  private keep(k: int, was: i32, now: i32): i32 {
    if (k !== 0 && this.get(k) === was) this.exchange(this.unit(k), now);
    return now;
  }

  int(given: i32, k: int = 0, why: Why = Why.Kind): i32 {
    const n = this.unboxed(given);
    switch (g.rep[n] as Rep) {
      case Rep.Int:
        return n;
      case Rep.Uint:
        if (this.lowest(n) < 0) this.demand(K.IsPositive, why, n);
        this.isBetween(n, 0, MOST);
        return this.signed(n);
      case Rep.Long:
        return this.compute(K.LongAsInt, Rep.Int, n, 0, Heap.Nothing, why);
      case Rep.Real:
        if (this.origin(n) !== n && heldAsInt32(g.sample[n])) return this.int(this.origin(n), 0, why);
        return g.op[n] === K.IntToReal ? g.input[4 * n + 1] : this.exactPart(n, why) || this.compute(K.RealAsInt, Rep.Int, n, 0, Heap.Nothing, why);
    }
    const it = this.seen(this.compute(K.AsInt, Rep.Int, n, 0, Heap.Nothing, why), heldAsInt32(g.sample[n]) ? g.sample[n] : EMPTY);
    this.narrow(n, Seen.Int);
    this.note(Fact.Is, n, 0, 0, it);
    return this.keep(k, given, it);
  }

  /** The same bits, as long as what is known here holds. */
  private signed(n: i32): i32 {
    const known = this.recall(K.Move, n, 0, 0);
    if (known !== 0) return this.found(known);
    const it = this.range(this.add(K.Move, Rep.Int, 0, n), 0, MOST);
    g.type[it] = Type.Int;
    g.heap[it] = 1;
    g.guard[it] = this.found(this.recall(K.IsPositive, n, 0, 0)) || this.pin();
    this.note(K.Move, n, 0, 0, it);
    return it;
  }

  real(given: i32, k: int = 0, why: Why = Why.Kind): i32 {
    const n = this.unboxed(given);
    const rep = g.rep[n];
    if (rep === Rep.Real) return n;
    if (g.isConstant(n) && rep !== Rep.Value) return this.constantAs(n, Rep.Real);
    if (rep !== Rep.Value) return this.seen(this.widened(n), g.sample[n]);
    const known = this.recall(K.AsInt, n, 0, 0);
    if (known !== 0) return this.real(this.found(known));
    const other = this.recall(K.AsNumber, n, 0, 0);
    if (other === 0 && k !== 0 && this.likely(n, k) === Seen.Int && !this.has(Why.Kind) && this.counts(k)) return this.real(this.int(given, k, why));
    if (g.op[n] === K.GetAt) this.noteRealIn(g.input[4 * n + 1]);
    if (g.op[n] === K.GetAt && g.isConstant(g.input[4 * n + 2]) && this.it.codes.at(g.code[n])?.notes?.has(g.pc[n], Why.Round) === false) g.unit[8 * n] = MAY_PAIR;
    const op = other !== 0 ? K.AsNumber : why === Why.Met ? K.AsMixed : this.wayToUnbox(n, k);
    if (op === K.AsFraction) this.noteWhence(this.holderOf(n), g.unit[8 * n + 5], n);
    const it = this.seen(this.compute(op, Rep.Real, n, 0, Heap.Nothing, why), typeof g.sample[n] === "number" ? g.sample[n] : EMPTY);
    if (g.pc[it] === this.pc && seemsRounded(g.sample[n]) && !this.frame.notes.hasBeenEarly(this.pc, K.NarrowExactly)) g.unit[8 * it + 7] = 1;
    this.narrow(n, Seen.Number);
    this.note(Fact.Is, n, 0, 0, it);
    return this.keep(k, given, it);
  }

  /** What is to be done to lists before it is all done again */
  readonly toPack: Gc<E.DoubleArray[]> = [];
  readonly toRelease: Gc<E.DoubleArray[]> = [];
  /** In the loop that ends next */
  mayPack = false;

  noteRealIn(list: i32): void {
    const seen = g.sample[list];
    if (this.loop < 0 || this.frame.notes.wantsValues.size > 0 || !E.isKin(seen) || !E.isLoose(seen)) return;
    if (!this.it.isRich) return void (this.mayPack ||= E.mayBeWorthPacking(seen, this.it.code.notes!.mayRunOnce ? null : this.it.code));
    if (this.toPack.includes(seen) || !E.isWorthPacking(seen)) return;
    this.toPack.push(seen);
    this.isWrong = true;
  }

  /** Whether there has been something to do */
  seeToLists(): boolean {
    const all = this.toPack.length + this.toRelease.length;
    for (const it of this.toRelease) E.releaseKin(it);
    for (const it of this.toPack) E.packFamily(it, this.it.serial);
    this.toPack.length = this.toRelease.length = 0;
    return all > 0;
  }

  long(given: i32): i32 {
    const n = this.asCount(given);
    if (g.rep[n] === Rep.Long) return n;
    if (g.isConstant(n)) return this.constantAs(n, Rep.Long);
    const it = this.compute(g.rep[n] === Rep.Uint ? K.UintToLong : K.IntToLong, Rep.Long, n);
    g.high[it] = 33;
    return it;
  }

  /** `ToInt32` of a number. */
  bits(given: i32, k: int = 0): i32 {
    const n = this.unboxed(given);
    const rep = g.rep[n];
    if (g.isConstant(n) && rep !== Rep.Value) return this.constant(g.numberOf(n) | 0);
    if (g.isConstant(n) && g.constantIn(n) == null) return this.constant(0);
    if (rep === Rep.Int || rep === Rep.Uint) return this.before(n, K.UShr, 0) || n;
    if (rep === Rep.Long) return g.op[n] === K.IntToLong || g.op[n] === K.UintToLong ? g.input[4 * n + 1] : this.compute(K.LongToBits, Rep.Int, n);
    if (rep === Rep.Real) return g.op[n] === K.IntToReal || g.op[n] === K.UintToReal ? g.input[4 * n + 1] : this.compute(K.RealToBits, Rep.Int, n);
    const mayBeMissing = g.op[n] === K.GetAtOrNothing || g.op[n] === K.GetAtOrBeside || g.op[n] === K.GetElement;
    const likely = this.likely(n, k), seemsBroken = this.mixtureIn(n) === Mixture.Fractions && likely !== 0 && (likely & ~Seen.Number) === 0 && this.frame.notes.timesAt(this.pc) <= 3;
    if (seemsBroken && !mayBeMissing && !this.isAmongIntegers(n)) return this.compute(K.RealToBits, Rep.Int, this.real(given, k));
    return this.expected(n, k) === Rep.Int && !mayBeMissing ? this.int(given, k) : this.compute((this.mixtureIn(n) & ~Mixture.Whole) !== 0 ? K.AsMixedBits : K.AsBits, Rep.Int, n);
  }

  converted(n: i32, rep: Rep): i32 {
    if (g.rep[n] === rep || rep === Rep.Uint) return n;
    return rep === Rep.Value ? this.value(n) : rep === Rep.Real ? this.real(n) : this.long(n);
  }

  takenOnTheWay(n: i32, rep: Rep): i32 {
    return rep === Rep.Int ? this.int(n, 0, Why.Met) : this.real(n, 0, Why.Met);
  }

  /** How the next instruction that reads that register takes it, if it computes with it. Else `Value`. */
  wantedAs(r: int, from: int): Rep {
    const f = this.frame, { code, notes } = f, terrain = f.course.terrain;
    for (let pc = from, left = 12; left > 0 && (pc === from || terrain.isLabel[pc] === 0); pc += sizeAt(code, pc), left--) {
      let [k, op] = [0, E.opAt(code, pc)];
      terrain.eachOperand(pc, it => void (code.ops[pc + it] === r && (k = it)));
      if (k === 0 && !terrain.goesOn(pc)) break;
      if (k === 0) continue;
      if (op === Op.Return) return f.wanted || Rep.Value;
      const computes = (op >= Op.Add && op <= Op.Pow) || (op >= Op.AddI && op <= Op.MulI) || (op >= Op.Lt && op <= Op.Ge) || (op >= Op.JLt && op <= Op.JNGe) || (op >= Op.JLtI && op <= Op.JNGeI);
      const [met, seen] = [f.metAt(pc >>> 0), notes.seen[pc + k]];
      if (!computes || (seen & ~Seen.Number) !== 0 || notes.timesAt(pc) > 3 || (met !== Met.Numbers && met !== Met.Usual)) return Rep.Value;
      return met === Met.Usual && (seen & Seen.Real) === 0 ? Rep.Int : Rep.Real;
    }
    return Rep.Value;
  }

  /** Returns what has shown it. */
  as(n: i32, type: Type, op: K, why: Why = Why.Kind): i32 {
    if (fits(g.type[n], type)) return n;
    const known = this.recall(Fact.Type, n, 0, 0);
    if (known !== 0 && fits(this.more(known), type)) return this.found(known);
    if (g.isConstant(n) || g.rep[n] !== Rep.Value) throw new Unfit("a constant of another type");
    const check = this.try(op === K.AsPlain && E.roomy.areMixed ? K.AsRoomy : op, why, Rep.None, 0, n);
    g.heap[check] = 1;
    this.note(Fact.Type, n, 0, 0, check, type);
    this.narrow(n, kindsOfType[type]);
    return check;
  }

  /** Whether `as` has a chance. */
  mayBe(n: i32, type: Type): boolean {
    const known = this.typeHere(n);
    return fits(known, type) || (g.rep[n] === Rep.Value && !g.isConstant(n) && fits(type, known) && (this.kinds(n) & kindsOfType[type]) !== 0);
  }

  guarded(n: i32, by: i32): i32 {
    if (by > g.guard[n] && by < n) g.guard[n] = by;
    return n;
  }

  text(n: i32): i32 {
    const [check, seen, op] = [this.as(n, Type.Text, K.AsText), g.sample[n], g.op[n]];
    if (check !== g.count - 1 || typeof seen !== "string" || seen.length < LONG_TEXT || g.block[n] !== this.block) return check;
    if (op !== K.GetWithin && op !== K.GetSlot && op !== K.GetVar) return check;
    const from = g.input[4 * n + 1], holder = op === K.GetSlot ? g.input[4 * from + 1] : from;
    if (op === K.GetSlot && g.op[from] !== K.SlotsOf) return check;
    [g.op[check], g.input[4 * check + 2], g.unit[8 * check + 5]] = [op === K.GetVar ? K.AsFlatInScope : K.AsFlatIn, holder, g.unit[8 * n + 5]];
    return check;
  }

  // ── arithmetic ──

  /** The result is only wanted for its lower 32 bits. If it is whole and has so many bits, also after more has been added. */
  private isCut(bits: int = WIDEST): boolean {
    const [ops, terrain] = [this.frame.code.ops, this.frame.course.terrain];
    let [pc, into, most] = [this.after, this.unit(1), bits];
    if (!terrain.hasCuts) return false;
    while (terrain.wants(Wanted.UpperBits, pc, into)) {
      const [op, to, a, b] = [E.opAt(this.frame.code, pc), ops[pc + 1], ops[pc + 2], ops[pc + 3]];
      const hasNumber = op === Op.AddI || op === Op.SubI;
      if (terrain.isLabel[pc] !== 0 || (hasNumber ? a !== into : (op !== Op.Add && op !== Op.Sub) || (a === into) === (b === into))) return false;
      if (to !== into && terrain.wants(Wanted.UpperBits, pc + 4, into)) return false;
      const other = hasNumber ? 0 : this.frame.values[a === into ? b : a];
      if (!hasNumber && !this.isWhole(other)) return false;
      most = Math.max(most, hasNumber ? 17 : this.bitsIn(other)) + 1;
      if (most > WIDEST) return false;
      [pc, into] = [pc + 4, to];
    }
    return true;
  }

  /** It seems to be part of a sum that is only wanted for its lower 32 bits. */
  isCountedWith(): boolean {
    return this.frame.course.terrain.wants(Wanted.Integer, this.after, this.unit(1));
  }

  /** All that is asked of the result is whether it is zero. */
  private isOnlyTested(): boolean {
    const [code, next, r] = [this.frame.code, this.after, this.unit(1)], [op, ops] = [E.opAt(code, next), code.ops];
    const isGone = (pc: int): boolean => !this.frame.course.terrain.isLive(pc, r), beyond = next + sizeAt(code, next);
    if (op === Op.StrictEqI || op === Op.StrictNeI) return ops[next + 2] === r && ops[next + 3] === 0 && (ops[next + 1] === r || isGone(beyond));
    const jumps = op === Op.JTrue || op === Op.JFalse, compares = (op === Op.JStrictEqI || op === Op.JStrictNeI) && ops[next + 2] === 0;
    return (jumps || compares) && ops[next + 1] === r && isGone(beyond) && isGone(wide(ops, next + (jumps ? 2 : 3)));
  }

  /** By the next instruction, which may leave a fraction */
  isOnlyDivided(): boolean {
    const [code, terrain, r] = [this.frame.code, this.frame.course.terrain, this.unit(1)];
    const [op, after] = [E.opAt(code, this.after), this.after], loads = op === Op.LoadI || op === Op.LoadK || (op >= Op.GetScoped0 && op <= Op.GetScoped);
    const next = loads && code.ops[after + 1] !== r ? after + sizeAt(code, after) : after;
    if (E.opAt(code, next) !== Op.Div || code.ops[next + 2] !== r || code.ops[next + 3] === r) return false;
    const [beyond, into] = [next + sizeAt(code, next), code.ops[next + 1]];
    return (into === r || !terrain.isLive(beyond, r)) && !terrain.wants(Wanted.Integer, beyond, into);
  }

  private isSummed(): boolean {
    const [code, terrain] = [this.frame.code, this.frame.course.terrain];
    let into = this.unit(1);
    for (let pc = this.after, left = 60; left > 0 && terrain.isLabel[pc] === 0 && terrain.goesOn(pc); pc += sizeAt(code, pc), left--) {
      let reads = false;
      terrain.eachOperand(pc, k => void (reads ||= code.ops[pc + k] === into));
      if (!reads) continue;
      const op = E.opAt(code, pc);
      if ((op >= Op.Shl && op <= Op.Xor) || (op >= Op.ShlI && op <= Op.OrI)) return true;
      if (op !== Op.Add && op !== Op.Sub && op !== Op.AddI && op !== Op.SubI && op !== Op.Mov) return false;
      into = code.ops[pc + 1];
    }
    return false;
  }

  /** Whether it can be taken for a whole number, of whatever size. */
  private has32Bits(n: i32): boolean {
    return g.rep[n] === Rep.Real && g.isConstant(n) && g.numberOf(n) > MOST && g.numberOf(n) === g.numberOf(n) >>> 0;
  }

  private seemsWhole(n: i32): boolean {
    const seen = g.sample[n];
    return this.isWhole(n) || (g.rep[this.unboxed(n)] === Rep.Value && (typeof seen !== "number" || Number.isInteger(seen)));
  }

  private whole53(n: i32, k: int): i32 {
    if (g.rep[n] !== Rep.Value) return n;
    if (this.unboxed(n) !== n || this.recall(K.AsInt, n, 0, 0) !== 0 || (this.likely(n, k) & Seen.Real) === 0) return this.unboxed(n) !== n ? this.unboxed(n) : this.int(n, k);
    return this.asLong(n, 48, Why.Overflow);
  }

  asLong(n: i32, bits: int, why: Why): i32 {
    if (this.unboxed(n) !== n && this.isWhole(this.unboxed(n))) return this.long(this.unboxed(n));
    if (g.rep[n] === Rep.Real) return this.realAsLong(n, bits, why);
    const it = this.compute((this.mixtureIn(n) & ~Mixture.Whole) !== 0 ? K.AsMixedLong : K.AsLong, Rep.Long, n, 0, Heap.Nothing, why, 1022 + bits);
    g.high[it] = bits;
    this.narrow(n, Seen.Number);
    return this.seen(it, g.sample[n]);
  }

  private realAsLong(n: i32, bits: int, why: Why): i32 {
    const it = this.compute(K.RealAsLong, Rep.Long, n, 0, Heap.Nothing, why, bits - 1);
    g.high[it] = bits;
    this.unsigned.add(it);
    return this.seen(it, g.sample[n]);
  }

  /** Of what is taken to be whole. It is no number for scripts. */
  allOf(given: i32): i32 {
    const n = this.unboxed(given);
    if (g.rep[n] !== Rep.Real) return g.rep[n] === Rep.Value ? this.compute(K.WordOf, Rep.Long, n, 0, Heap.Nothing, Why.Bounds) : this.long(n);
    const it = this.compute(K.RealAsLong, Rep.Long, n, 0, Heap.Nothing, Why.Bounds, WIDEST - 1);
    g.high[it] = WIDEST;
    return it;
  }

  bitsIn(n: i32): int {
    return g.rep[n] === Rep.Long ? g.high[n] : g.rep[n] === Rep.Uint ? 33 : 33 - Math.clz32(Math.max(this.highest(n), ~this.lowest(n), 1));
  }

  /** And its lower 32 bits for who wants no more. */
  private longly(op: K, x: i32, y: i32, bits: int): i32 {
    const [a, b] = [this.long(x), this.long(y)];
    const n = this.compute(op, Rep.Long, a, b);
    if (n !== g.count - 1) return n;
    [g.high[n], g.heap[n]] = [bits, 0];
    if (op !== K.SubLong && !this.isSigned(x) && !this.isSigned(y)) this.unsigned.add(n);
    this.note(K.LongToBits, n, 0, 0, this.compute(op + K.AddWrap - K.AddLong, Rep.Int, this.bits(a), this.bits(b)));
    return n;
  }

  /** What may have more bits than a number holds is taken not to. Or 0. */
  private exactly(op: K, x: i32, y: i32, bits: int): i32 {
    if (bits > 64 || this.has(Why.Bounds)) return 0;
    const n = this.longly(op, x, y, WIDEST);
    this.demand(K.IsExact, Why.Bounds, n);
    return n;
  }

  private isDivisor(n: i32): boolean {
    return g.isConstant(n) && g.rep[n] !== Rep.Value && g.rep[n] !== Rep.Bool && g.numberOf(n) >= 2 && g.numberOf(n) <= 2 ** 32 && Number.isInteger(g.numberOf(n));
  }

  isSigned(n: i32): boolean {
    return g.isConstant(n) ? g.numberOf(n) < 0 : g.rep[n] === Rep.Long ? !this.unsigned.has(n) : g.rep[n] !== Rep.Uint && this.lowest(n) < 0;
  }

  private positiveLong(n: i32): void {
    if (this.isSigned(n)) this.demand(K.IsPositiveLong, Why.Bounds, n);
  }

  /** Rounded down, of what is taken not to be negative. It has 61 bits at most. */
  private quotientOf(x: i32, y: i32): i32 {
    const [by, long] = [g.numberOf(y), this.long(x)];
    if (g.rep[x] === Rep.Long) this.positiveLong(x);
    else if (g.rep[x] === Rep.Int && this.lowest(x) < 0) this.demand(K.IsPositive, Why.Bounds, x);
    const known = this.recall(K.DividedLong, long, y, 0);
    if (known !== 0) return this.found(known);
    const shift = by === 2 ** 32 ? 32 : 31 - Math.clz32(by), isPower = 2 ** shift === by, more = Math.max(shift - 2, 0);
    const n = this.add(isPower ? K.ShrLong : K.DividedLong, Rep.Long, 0, long);
    const [above, divisor] = [u64(1) << u64(32 + more), u64(by as int)];
    const factor = ((above / divisor) << 32n) + ((above % divisor) << 32n) / divisor + 1n;
    if (isPower) g.unit[8 * n + 5] = shift;
    else g.setWide(n, 3, int(factor & 0xffffffffn)), g.setWide(n, 5, int(factor >> 32n)), (g.unit[8 * n + 7] = more);
    g.high[n] = Math.max(this.bitsIn(x) - shift, 2);
    this.unsigned.add(n);
    this.note(K.DividedLong, long, y, 0, n);
    return n;
  }

  private remainderOfLongs(x: i32, y: i32, kx: int, ky: int): i32 {
    const [a, b] = [g.rep[x] === Rep.Value ? this.int(x, kx) : x, g.rep[y] === Rep.Value ? this.int(y, ky) : y];
    if (g.rep[a] === Rep.Uint && g.rep[b] === Rep.Int) return this.range(this.compute(K.ModUint, Rep.Int, a, b, Heap.Nothing, Why.Bounds), 0, Math.max(g.high[b] - 1, 0));
    const n = this.compute(K.ModLong, Rep.Long, this.long(a), this.long(b), Heap.Nothing, Why.Bounds);
    g.high[n] = Math.min(this.bitsIn(a), this.bitsIn(b));
    this.unsigned.add(n);
    return g.high[n] > 32 ? n : this.range(this.bits(n), 0, MOST);
  }

  private remainderOfLong(x: i32, y: i32): i32 {
    const by = g.numberOf(y), isPower = (by & (by - 1)) === 0;
    if (isPower && g.rep[x] === Rep.Long) this.positiveLong(x);
    const low = this.bits(x);
    if (isPower) return this.bitwise(by > MOST + 1 ? Arith.UShr : Arith.And, low, this.constant(by > MOST + 1 ? 0 : by - 1), 0, 0);
    const taken = this.compute(K.MulWrap, Rep.Int, this.bits(this.quotientOf(x, y)), this.constant(by | 0));
    if (by <= MOST) return this.unchecked(K.SubWrap, low, taken, 0, by - 1, false);
    return this.bitwise(Arith.UShr, this.compute(K.SubWrap, Rep.Int, low, taken), this.constant(0), 0, 0);
  }

  /** `Math.floor` of a quotient of whole numbers, or 0. */
  floorOfWhole(n: i32): i32 {
    const [a, b] = [g.input[4 * n + 1], g.input[4 * n + 2]];
    if ((g.op[n] !== K.DivReal && g.op[n] !== K.MulReal) || !g.isConstant(b) || this.has(Why.Bounds)) return 0;
    const by = this.constant(g.op[n] === K.DivReal ? g.numberOf(b) : 1 / g.numberOf(b));
    const isExact = g.op[n] === K.DivReal || 2 ** Math.round(Math.log2(g.numberOf(by))) === g.numberOf(by);
    if ((g.op[a] !== K.LongToReal && g.op[a] !== K.UintToReal) || !isExact || !this.isDivisor(by)) return 0;
    const it = this.quotientOf(g.input[4 * a + 1], by);
    return g.high[it] > 32 ? it : this.range(this.bits(it), 0, MOST);
  }

  private really(op: K, x: i32, y: i32, kx: int, ky: int): i32 {
    const [a, b] = [this.real(x, kx), this.real(y, ky)];
    const turned = op !== K.MulReal ? 0 : this.is(a, -1) ? b : this.is(b, -1) ? a : 0;
    const n = turned !== 0 ? this.compute(K.NegReal, Rep.Real, turned) : this.compute(op, Rep.Real, a, b);
    const [p, q] = [g.sample[a], g.sample[b]];
    if (typeof p === "number" && typeof q === "number") this.seen(n, op === K.AddReal ? p + q : op === K.SubReal ? p - q : op === K.MulReal ? p * q : p / q);
    return n;
  }

  /** A factor that is the same in all rounds of a loop is taken to stay 1 if it has been. */
  private isOne(n: i32): boolean {
    const v = this.origin(n);
    if (g.isConstant(n)) return this.is(n, 1);
    if (g.rep[v] !== Rep.Value || g.sample[v] !== 1 || g.block[v] >= this.loop || this.has(Why.Callee) || this.has(Why.Early)) return false;
    this.demandThis(v, 1, Why.Callee);
    return true;
  }

  /** What only holds by what is known here stays here. */
  private unchecked(op: K, a: i32, b: i32, low: number, high: number, isSure: boolean): i32 {
    const n = this.range(this.compute(op, Rep.Int, a, b), low, high);
    if (!isSure) this.pinBefore(n);
    return n;
  }

  /** Its limits follow from those of its operands. */
  private pinBefore(n: i32): void {
    if (n !== g.count - 1) return;
    const last = Math.max(this.narrowedIn(g.input[4 * n + 1]), this.narrowedIn(g.input[4 * n + 2]));
    if (last === this.block) g.heap[n] = 0;
    else if (last >= 0) this.guarded(n, g.last[last]);
  }

  sum(isAdd: boolean, x: i32, y: i32, kx: int, ky: int): i32 {
    const isPlain = g.rep[x] !== Rep.Uint && g.rep[x] !== Rep.Long && g.rep[y] !== Rep.Uint && g.rep[y] !== Rep.Long;
    const [p, q] = [g.rep[x] === Rep.Value ? this.int(x, kx) : x, g.rep[y] === Rep.Value ? this.int(y, ky) : y];
    const bits = Math.max(this.bitsIn(p), this.bitsIn(q)) + 1;
    if (bits > WIDEST) return this.exactly(isAdd ? K.AddLong : K.SubLong, p, q, bits) || this.really(isAdd ? K.AddReal : K.SubReal, p, q, 0, 0);
    const [a, b] = isAdd && g.isConstant(p) ? [q, p] : [p, q];
    if (isPlain) {
      const low = isAdd ? this.lowest(a) + this.lowest(b) : this.lowest(a) - this.highest(b);
      const high = isAdd ? this.highest(a) + this.highest(b) : this.highest(a) - this.lowest(b);
      if (low === high && fitsInt(low, high) && g.isConstant(a) && g.isConstant(b)) return this.constant(low);
      if (g.rep[a] === Rep.Int && this.is(b, 0)) return a;
      const checked = this.recall(isAdd ? K.Add : K.Sub, a, b, 0);
      if (checked !== 0) return this.found(checked);
      const isSure = isAdd ? fitsInt(g.low[a] + g.low[b], g.high[a] + g.high[b]) : fitsInt(g.low[a] - g.high[b], g.high[a] - g.low[b]);
      if (fitsInt(low, high)) return this.counted(this.unchecked(isAdd ? K.AddWrap : K.SubWrap, a, b, low, high, isSure && low === g.low[a] + (isAdd ? g.low[b] : 0 - g.high[b]) && high === g.high[a] + (isAdd ? g.high[b] : 0 - g.low[b])), a, b, isAdd);
      if (isAdd && this.canOnlyBeTooFar(a, b)) return this.counted(this.sumWithoutSign(a, b), a, b, true);
      if (!this.isCut(bits) && !this.has(Why.Overflow) && (!this.hasMissed || (this.seemsSmall(a) && this.seemsSmall(b))) && (this.frame.isWoven || !this.isSummed())) {
        const n = this.compute(isAdd ? K.Add : K.Sub, Rep.Int, a, b, Heap.Nothing, Why.Overflow);
        if (low > g.low[a] + (isAdd ? g.low[b] : 0 - g.high[b]) || high < g.high[a] + (isAdd ? g.high[b] : 0 - g.low[b])) this.pinBefore(n);
        return this.counted(this.range(n, Math.max(low, LEAST), Math.min(high, MOST)), a, b, isAdd);
      }
    }
    if (this.isCut(bits)) return this.compute(isAdd ? K.AddWrap : K.SubWrap, Rep.Int, this.bits(a), this.bits(b));
    return this.longly(isAdd ? K.AddLong : K.SubLong, a, b, bits);
  }

  staysInLoop(n: i32, depth: int = 0): boolean {
    if (n <= 0 || g.block[n] < this.loop) return true;
    return depth < 3 && g.heap[n] === Heap.Nothing + 2 && this.staysInLoop(g.input[4 * n + 1], depth + 1) && this.staysInLoop(g.input[4 * n + 2], depth + 1);
  }

  private sumWithoutSign(a: i32, b: i32): i32 {
    const known = this.recall(K.OfUint, a, b, 0);
    if (known !== 0) return this.found(known);
    const n = this.add(K.AddWrap, Rep.Uint, 0, a, b);
    this.note(K.OfUint, a, b, 0, n);
    return n;
  }

  private seemsCount(n: i32): boolean {
    const [seen, op] = [g.sample[n], g.op[n]];
    if (typeof seen === "number") return seen >= 0;
    return this.lowest(n) >= 0 || op === K.Mul || op === K.MulAnySign || (op === K.Add && this.seemsCount(g.input[4 * n + 1]) && this.seemsCount(g.input[4 * n + 2]));
  }

  /** The sum is only a key, and neither is negative. */
  private canOnlyBeTooFar(a: i32, b: i32): boolean {
    if (this.loop < 0 || this.op !== Op.Add || (g.isConstant(b) && Math.min(this.lowest(a), g.low[b]) < 0) || this.has(Why.Callee) || this.has(Why.Early) || this.recall(K.Add, a, b, 0) !== 0) return false;
    const open = [a, b].filter(n => this.lowest(n) < 0), seemsSo = (n: i32): boolean => this.seemsCount(n) && this.staysInLoop(n);
    if (!open.every(seemsSo) || (this.staysInLoop(a) && this.staysInLoop(b)) || this.frame.course.terrain.wants(Wanted.More, this.after, this.unit(1))) return false;
    for (const n of open) this.demand(K.IsPositive, Why.Callee, n), this.isBetween(n, 0, MOST);
    return true;
  }

  seemsSmall(n: i32): boolean {
    const seen = g.sample[n];
    return typeof seen === "number" && Math.abs(seen) < SMALL;
  }

  private counted(n: i32, a: i32, b: i32, isAdd: boolean): i32 {
    const [p, q] = [g.sample[a], g.sample[b]];
    return typeof p === "number" && typeof q === "number" ? this.seen(n, (isAdd ? p + q : p - q) | 0) : n;
  }

  /** So the sign of a zero does not matter. */
  private isAddedToWhole(): boolean {
    const [code, next, into] = [this.frame.code, this.after, this.unit(1)];
    if (E.opAt(code, next) !== Op.Add || this.frame.course.terrain.isLabel[next] !== 0 || (code.ops[next + 3] === into) === (code.ops[next + 2] === into)) return false;
    const other = code.ops[next + (code.ops[next + 2] === into ? 3 : 2)];
    return (code.ops[next + 1] === into || !this.frame.course.terrain.isLive(next + 4, into)) && this.isWhole(this.frame.values[other]);
  }

  private wantsSign(): boolean {
    return this.frame.course.terrain.wants(Wanted.SignOfZero, this.after, this.unit(1));
  }

  private product(x: i32, y: i32, kx: int, ky: int): i32 {
    const [p, q] = [g.rep[x] === Rep.Value ? this.int(x, kx) : x, g.rep[y] === Rep.Value ? this.int(y, ky) : y];
    const [a, b] = g.isConstant(p) ? [q, p] : [p, q];
    const isNever0 = (n: i32): boolean => g.rep[n] === Rep.Int && (this.lowest(n) > 0 || this.highest(n) < 0);
    const mayLoseSign = ((this.isSigned(a) && !isNever0(b)) || (this.isSigned(b) && !isNever0(a))) && a !== b && !this.isAddedToWhole() && this.wantsSign();
    const bits = this.bitsIn(a) + this.bitsIn(b) - (this.isSigned(a) && this.isSigned(b) ? 0 : 1);
    if (bits <= WIDEST && this.isCut(bits)) return this.compute(K.MulWrap, Rep.Int, this.bits(a), this.bits(b));
    const isPlain = g.rep[a] !== Rep.Uint && g.rep[a] !== Rep.Long && g.rep[b] !== Rep.Uint && g.rep[b] !== Rep.Long;
    const ends = [times(this.lowest(a), this.lowest(b)), times(this.lowest(a), this.highest(b)), times(this.highest(a), this.lowest(b)), times(this.highest(a), this.highest(b))];
    const [low, high] = [Math.min(...ends), Math.max(...ends)];
    if (isPlain && !mayLoseSign && fitsInt(low, high)) return this.unchecked(K.MulWrap, a, b, low, high, false);
    const [u, v] = [g.sample[a], g.sample[b]];
    const seen = typeof u === "number" && typeof v === "number" ? Math.abs(u * v) : NaN;
    if (isPlain && !this.has(Why.Overflow) && (!this.hasMissed || (!mayLoseSign && seen < SMALL))) {
      const n = this.compute(mayLoseSign ? K.MulAnySign : K.Mul, Rep.Int, a, b, Heap.Nothing, Why.Overflow);
      this.pinBefore(n);
      if (seen <= MOST) this.seen(n, ((u as number) * (v as number)) | 0);
      return this.range(n, Math.max(low, LEAST), Math.min(high, MOST));
    }
    if (bits <= WIDEST && !mayLoseSign) return this.longly(K.MulLong, a, b, bits);
    const isLimb = (n: i32, like: E.JS | Empty): boolean => !g.isConstant(n) && (typeof like !== "number" || Math.abs(like) < 2 ** 26);
    const seemsExact = (seen === seen ? seen < 2 ** 51 : !isPlain) || (isPlain && isLimb(a, u) && isLimb(b, v) && this.isCountedWith());
    return (seemsExact && !mayLoseSign && this.exactly(K.MulLong, a, b, bits)) || this.really(K.MulReal, a, b, 0, 0);
  }

  notNegative(a: i32): i32 {
    if (this.lowest(a) < 0) this.demand(K.IsPositive, Why.Bounds, a);
    this.isBetween(a, 0, MOST);
    return a;
  }

  /** `Math.floor(x)`, if that is an integer divided by a constant one. Else 0. */
  flooredQuotient(x: i32): i32 {
    const [a, c] = [g.input[4 * x + 1], g.input[4 * x + 2]];
    if ((g.op[x] !== K.DivReal && g.op[x] !== K.MulReal) || g.op[a] !== K.IntToReal || !g.isConstant(c) || this.has(Why.Bounds)) return 0;
    const by = g.op[x] === K.DivReal ? g.numberOf(c) : 1 / g.numberOf(c);
    const isExact = g.op[x] === K.DivReal || (by & (by - 1)) === 0;
    return by > 1 && by <= MOST && Number.isInteger(by) && isExact ? this.divided(this.notNegative(g.input[4 * a + 1]), by | 0) : 0;
  }

  power(x: i32, y: i32): i32 {
    const times = (a: i32, b: i32): i32 => this.compute(K.MulReal, Rep.Real, a, b);
    if (this.is(y, 1)) return x;
    if (this.is(y, 2)) return times(x, x);
    if (this.is(y, 3)) return times(x, times(x, x));
    if (this.is(y, 4)) return times(times(x, x), times(x, x));
    if (this.is(y, 0.5)) return this.add(K.Root, Rep.Real, 0, x);
    if (this.is(x, 2) && g.rep[y] === Rep.Int && !this.has(Why.Bounds)) return this.compute(K.TwoTo, Rep.Real, y, 0, Heap.Nothing, Why.Bounds);
    if (this.is(x, 10) && g.rep[y] === Rep.Int && !this.has(Why.Bounds)) return this.compute(K.TenTo, Rep.Real, y, 0, Heap.Nothing, Why.Bounds);
    return this.ofTwo(Two.Pow, x, this.real(y));
  }

  /** Of a number that is not negative. */
  private divided(a: i32, by: i32): i32 {
    if ((by & (by - 1)) === 0) return this.unchecked(K.Shr, a, this.constant(31 - Math.clz32(by)), 0, Math.floor(MOST / by), false);
    const known = this.recall(K.Scaled, a, by, 0);
    if (known !== 0) return this.found(known);
    const bits = 31 + 32 - Math.clz32(by - 1);
    const n = this.range(this.add(K.Scaled, Rep.Int, 0, a), 0, Math.floor(MOST / by));
    this.note(K.Scaled, a, by, 0, n);
    g.unit[8 * n + 5] = bits;
    g.setWide(n, 6, Number((1n << BigInt(bits)) / BigInt(by) + 1n) as int);
    return n;
  }

  readonly rests = new Set<i32>();

  /** Whether `n` is a remainder of the sum of `part` and what is no more than the divisor */
  isRestOf(n: i32, part: i32): boolean {
    const sum = g.input[4 * n + 1], [a, b] = [g.input[4 * sum + 1], g.input[4 * sum + 2]], other = a === part ? b : a;
    const isSum = this.rests.has(n) && (g.op[sum] === K.Add || g.op[sum] === K.AddWrap) && (a === part || b === part);
    return isSum && this.lowest(other) >= 0 && this.highest(other) <= g.high[n] + 1;
  }

  private remainder(x: i32, y: i32, kx: int, ky: int): i32 {
    const [a, b] = [this.int(x, kx, Why.Overflow), this.int(y, ky, Why.Overflow)];
    const by = g.low[b];
    if (g.isConstant(b) && by > 0) {
      if ((by & (by - 1)) === 0 && this.isOnlyTested()) return this.unchecked(K.And, a, this.constant(by - 1), 0, by - 1, true);
      if (this.lowest(a) < 0) this.demand(K.IsPositive, Why.Overflow, a);
      this.isBetween(a, 0, MOST);
      if ((by & (by - 1)) === 0) return this.unchecked(K.And, a, this.constant(by - 1), 0, by - 1, false);
      if (this.highest(a) < 2 * by) return this.unchecked(K.LessOnce, a, b, 0, by - 1, false);
      if (by > 1 << 28 && g.op[a] === K.Add && !this.has(Why.Bounds)) {
        const once = this.unchecked(K.LessOnce, a, b, 0, MOST, false);
        this.try(K.IsBelow, Why.Bounds, Rep.None, once, b);
        this.isBetween(once, 0, by - 1);
        return once;
      }
      const rest = this.unchecked(K.SubWrap, a, this.unchecked(K.MulWrap, this.divided(a, by), b, 0, MOST, false), 0, by - 1, false);
      this.rests.add(rest);
      return rest;
    }
    const isSum = g.op[a] === K.Add || g.op[a] === K.AddWrap || g.op[a] === K.Sub || g.op[a] === K.SubWrap;
    return this.range(this.compute(isSum ? K.ModOfSum : K.Mod, Rep.Int, a, b, Heap.Nothing, Why.Overflow), 0, Math.max(g.high[b] - 1, 0));
  }

  private remainderBy(y: i32, x: i32): i32 {
    const [by, seen] = [g.numberOf(y), g.sample[x]];
    const isPower = 2 ** Math.round(Math.log2(by)) === by, bits = isPower ? 63 : 61;
    const seemsSo = typeof seen === "number" ? Number.isInteger(seen) && seen >= 0 && seen < 2 ** bits : isPower;
    if (seemsSo && this.isDivisor(y) && !this.has(Why.Bounds)) return this.remainderOfLong(this.realAsLong(x, bits + 1, Why.Bounds), y);
    if (isPower && by >= 1) return this.remainderByPower(x, by);
    return this.remainderOfSizes(K.ModByKnown, x, this.real(this.constant(by)), this.real(this.constant(1 / by)), isPower ? 0x7ff0 : 0x4330);
  }

  /** Each step is exact. */
  private remainderByPower(x: i32, by: number): i32 {
    const times = (n: i32, factor: number): i32 => (factor === 1 ? n : this.compute(K.MulReal, Rep.Real, n, this.real(this.constant(factor))));
    const rest = this.compute(K.SubReal, Rep.Real, x, times(this.compute(K.Trunc, Rep.Real, times(x, 1 / by)), by));
    return this.wantsSign() ? this.compute(K.WithSignOf, Rep.Real, rest, x) : rest;
  }

  private remainderOfReals(x: i32, y: i32): i32 {
    const [seen, by] = [g.sample[x], g.isConstant(y) ? g.numberOf(y) : g.sample[y]];
    const isFar = typeof seen === "number" && typeof by === "number" && !(Math.abs(seen) < 2 * Math.abs(by));
    return isFar ? this.ofTwo(Two.Mod, x, y) : this.remainderOfSizes(K.ModNear, x, y, 0, 0);
  }

  private remainderOfSizes(op: K, x: i32, y: i32, inverse: i32, limit: int): i32 {
    const seen = g.sample[x], hasSign = this.has(Why.Callee) || (typeof seen === "number" && seen < 0);
    const size = (n: i32): i32 => (hasSign && !g.isConstant(n) ? this.compute(K.AbsReal, Rep.Real, n) : hasSign ? this.real(this.constant(Math.abs(g.numberOf(n)))) : n);
    const n = this.try(op, Why.Callee, Rep.Real, 0, size(x), size(y), inverse);
    g.unit[8 * n + 5] = limit;
    return hasSign ? this.compute(K.WithSignOf, Rep.Real, n, x) : n;
  }

  private remainderOfSigned(a: i32, b: i32): i32 {
    const most = Math.max(Math.abs(g.low[b]), Math.abs(g.high[b]), 1) - 1;
    if (g.isConstant(b) && g.low[b] !== 0 && (most & (most + 1)) === 0 && this.isOnlyTested()) return this.unchecked(K.And, a, this.constant(most), 0, most, true);
    const rest = g.isConstant(b) && most > 0 && most < MOST ? this.restOfSize(a, most + 1) : this.compute(K.ModAnySign, Rep.Int, a, b, Heap.Nothing, Why.Callee);
    this.range(rest, 0 - most, most);
    if (this.isAddedToWhole() || !this.wantsSign()) return rest;
    if (this.has(Why.NoData)) return this.compute(K.WithSignOf, Rep.Real, this.compute(K.AbsReal, Rep.Real, this.real(rest)), this.real(a));
    this.try(K.KeepsSign, Why.NoData, Rep.None, rest, a);
    return rest;
  }

  private quotientOfSize(a: i32, by: i32): i32 {
    const of = (op: K, x: i32, y: i32): i32 => this.add(op, Rep.Int, 0, x, y);
    const sign = of(K.Shr, a, this.constant(31)), size = of(K.SubWrap, of(K.Xor, a, sign), sign), most = Math.floor(MOST / by);
    this.try(K.IsPositive, Why.Callee, Rep.None, size);
    return this.range(of(K.SubWrap, of(K.Xor, this.divided(size, by), sign), sign), 0 - most, most);
  }

  private restOfSize(a: i32, by: int): i32 {
    const of = (op: K, x: i32, y: i32): i32 => this.add(op, Rep.Int, 0, x, y);
    const sign = of(K.Shr, a, this.constant(31)), size = of(K.SubWrap, of(K.Xor, a, sign), sign), isPower = (by & (by - 1)) === 0;
    if (!isPower) this.try(K.IsPositive, Why.Callee, Rep.None, size);
    const rest = isPower ? of(K.And, size, this.constant(by - 1)) : of(K.SubWrap, size, of(K.MulWrap, this.divided(size, by | 0), this.constant(by)));
    return of(K.SubWrap, of(K.Xor, rest, sign), sign);
  }

  ofTwo(which: Two, x: i32, y: i32): i32 {
    const n = this.add(K.OfTwo, Rep.Real, 0, x, y);
    g.unit[8 * n + 5] = which;
    return n;
  }

  /** The first operand, if it is that with a number. Or 0. */
  private before(n: i32, op: K, by: int): i32 {
    return g.op[n] === op && this.is(g.input[4 * n + 2], by) ? g.input[4 * n + 1] : 0;
  }

  /** What these are the halves of, or 0. */
  private fromHalves(high: i32, low: i32): i32 {
    if (g.isConstant(high) && g.isConstant(low)) return g.low[low] >>> 16 === 0 ? this.constant((g.low[high] << 16) | g.low[low]) : 0;
    const whole = this.before(low, K.And, 0xffff);
    return whole !== 0 && whole === (this.before(high, K.Shr, 16) || this.before(high, K.UShr, 16)) ? whole : 0;
  }

  /** What has been shifted left, with the rest: a rotation, a sum by halves, or 0. */
  private joined(left: i32, right: i32): i32 {
    if (g.op[left] !== K.Shl || !g.isConstant(g.input[4 * left + 2])) return 0;
    const [n, by, lows] = [g.input[4 * left + 1], g.low[g.input[4 * left + 2]], this.before(right, K.And, 0xffff)];
    if (this.before(right, K.UShr, 32 - by) === n) return this.compute(K.Rotated, Rep.Int, n, 0, Heap.Nothing, Why.Kind, 32 - by);
    if (by !== 16 || g.op[lows] !== K.AddWrap || g.op[n] !== K.AddWrap) return 0;
    const [highs, carry] = [g.input[4 * n + 1], g.input[4 * n + 2]];
    if (g.op[highs] !== K.AddWrap || (this.before(carry, K.Shr, 16) || this.before(carry, K.UShr, 16)) !== lows) return 0;
    const [x, y] = [1, 2].map(k => this.fromHalves(g.input[4 * highs + k], g.input[4 * lows + k]));
    return x === 0 || y === 0 ? 0 : this.compute(K.AddWrap, Rep.Int, x, y);
  }

  /** `(n << by) >> by` */
  private signedPart(n: i32, by: int): i32 {
    const most = MOST >> by;
    if (g.rep[n] === Rep.Int && g.low[n] >= ~most && g.high[n] <= most) return n;
    return this.range(this.compute(by === 24 ? K.Signed8 : K.Signed16, Rep.Int, n), ~most, most);
  }

  /** What an element of that kind is when it has been given these bits */
  asStoredIn(kind: E.Elem, n: i32): i32 {
    if (kind === E.Elem.I32 || kind === E.Elem.U32) return this.bitwise(kind === E.Elem.I32 ? Arith.Or : Arith.UShr, n, this.constant(0), 0, 0);
    if (kind === E.Elem.I8 || kind === E.Elem.I16) return g.isConstant(n) ? 0 : this.signedPart(n, kind === E.Elem.I8 ? 24 : 16);
    const most = kind === E.Elem.U16 ? 65535 : 255;
    if (g.rep[n] === Rep.Int && g.low[n] >= 0 && g.high[n] <= most) return n;
    return kind === E.Elem.Clamped ? 0 : this.bitwise(Arith.And, n, this.constant(most), 0, 0);
  }

  /** As `Direct.bits` says */
  cutTo(n: i32, bits: int): i32 {
    if (bits % 32 === 0) return n;
    if (bits < 0) return this.signedPart(n, 32 + bits);
    const most = bits === 16 ? 65535 : 255, low = this.range(this.add(K.And, Rep.Int, 0, n, this.constant(most)), 0, most);
    return bits > 1 ? low : this.range(this.add(K.Ne, Rep.Bool, 0, low, this.constant(0)), 0, 1);
  }

  private bitwise(op: Arith, x: i32, y: i32, kx: int, ky: int): i32 {
    const [p, q] = [this.bits(x, kx), this.bits(y, ky)];
    const [a, b] = op >= Arith.And && g.isConstant(p) ? [q, p] : [p, q];
    if (g.isConstant(a) && g.isConstant(b)) return this.constant(E.arithmetic(op, g.low[a], g.low[b]));
    const by = g.isConstant(b) ? g.low[b] : -1;
    const isNeutral = g.isConstant(b) && (op <= Arith.UShr ? (by & 31) === 0 : by === (op === Arith.And ? -1 : 0));
    if (isNeutral && g.rep[a] === (op === Arith.UShr ? Rep.Uint : Rep.Int)) return a;
    if (isNeutral && op === Arith.UShr && g.rep[a] === Rep.Int && g.low[a] >= 0) return a;
    const shift = op <= Arith.UShr && g.isConstant(b) ? by & 31 : -1;
    if (op === Arith.Shr && (shift === 24 || shift === 16) && g.op[a] === K.Shl && this.is(g.input[4 * a + 2], shift)) return this.signedPart(g.input[4 * a + 1], shift);
    const joined = op === Arith.Or || op === Arith.Xor ? this.joined(a, b) || this.joined(b, a) : 0;
    if (joined !== 0) return joined;
    const rep = op === Arith.UShr && shift <= 0 && g.low[a] < 0 ? Rep.Uint : Rep.Int;
    const n = this.compute(K.And + (op <= Arith.UShr ? op - Arith.Shl + 3 : op - Arith.And), rep, a, shift >= 0 ? this.constant(shift) : b);
    const ones = (v: int): int => (v <= 0 ? 0 : 0xffffffff >>> Math.clz32(v));
    if (op === Arith.And && (g.low[a] >= 0 || g.low[b] >= 0)) return this.range(n, 0, Math.min(g.low[a] >= 0 ? g.high[a] : MOST, g.low[b] >= 0 ? g.high[b] : MOST));
    if (op > Arith.And && g.low[a] >= 0 && g.low[b] >= 0) return this.range(n, 0, ones(g.high[a] | g.high[b]));
    if (op === Arith.Shr) return shift >= 0 ? this.range(n, g.low[a] >> shift, g.high[a] >> shift) : this.range(n, Math.min(g.low[a], 0), Math.max(g.high[a], 0));
    if (op === Arith.UShr && g.low[a] >= 0) return this.range(n, 0, g.high[a] >> Math.max(shift, 0));
    if (op === Arith.UShr && shift > 0) return this.range(n, 0, 0xffffffff >>> shift);
    if (op === Arith.Shl && shift >= 0 && fitsInt(times(g.low[a], 2 ** shift), times(g.high[a], 2 ** shift))) return this.range(n, g.low[a] << shift, g.high[a] << shift);
    return n;
  }

  anyhow(op: int, x: i32, y: i32): i32 {
    const n = this.far(K.Binary, Rep.Value, 0, this.value(x), this.value(y));
    g.unit[8 * n + 5] = op;
    return n;
  }

  concat(x: i32, y: i32): i32 {
    this.text(x);
    this.text(y);
    if (g.isConstant(y) && g.constantIn(y) === "") return x;
    if (g.isConstant(x) && g.constantIn(x) === "") return y;
    const [head, tail] = [g.constantIn(x), g.constantIn(y)];
    if (g.isConstant(x) && g.isConstant(y) && typeof head === "string" && typeof tail === "string" && head.length + tail.length < 256) return this.constant(head + tail);
    const n = this.mayThrow(this.add(K.Concat, Rep.Value, 0, x, y));
    return typeof head === "string" && typeof tail === "string" && head.length + tail.length <= 16 ? this.seen(n, head + tail) : n;
  }

  concat3(x: i32, y: i32, z: i32): i32 {
    for (const n of [x, y, z]) this.text(n);
    if (g.isConstant(y) && (g.isConstant(x) || g.isConstant(z))) return g.isConstant(x) ? this.concat(this.concat(x, y), z) : this.concat(x, this.concat(y, z));
    return this.mayThrow(this.add(K.Concat3, Rep.Value, 0, x, y, z));
  }

  textOfInt(n: i32): i32 {
    if (g.low[n] === g.high[n]) return this.constant(String(g.low[n]));
    const seen = g.sample[n], isFar = typeof seen === "number" && (seen < 0 || seen >= 1024);
    const text = this.compute(isFar ? K.TextOfFar : K.TextOfInt, Rep.Value, n);
    g.can[text] = Seen.Text;
    return this.seen(text, "?");
  }

  /** If so, they are from here on. */
  areTakenForBig(x: i32, y: i32, kx: int, ky: int): boolean {
    const [lx, ly] = [this.likely(x, kx), this.likely(y, ky)];
    const canBe = (n: i32): boolean => g.rep[n] === Rep.Value && (this.kinds(n) & Seen.Other) !== 0 && !(g.sample[n] instanceof E.JSSymbol);
    if ((lx | ly) !== Seen.Other || this.has(Why.Kind) || !canBe(x) || !canBe(y)) return false;
    for (const n of [x, y]) if (g.op[n] !== K.OfBigs && !(g.constantIn(n) instanceof E.JSBigInt && g.isConstant(n))) this.demand(K.IsBig, Why.Kind, n);
    return true;
  }

  private ofBigs(op: Arith, x: i32, y: i32): i32 {
    const n = this.mayThrow(this.add(K.OfBigs, Rep.Value, 0, this.value(x), this.value(y)));
    g.unit[8 * n + 5] = op;
    g.can[n] = Seen.Other;
    return n;
  }

  /** 0 if there may be objects. */
  private addedPlainly(x: i32, y: i32, kx: int, ky: int): i32 {
    const [likely, times] = [this.likely(x, kx) | this.likely(y, ky), this.frame.notes.timesAt(this.pc)];
    if ((likely & (Seen.Object | Seen.Other)) !== 0 || times > 2) return 0;
    if ((likely & ~Seen.Text) === 0 && this.met === Met.Others && !this.has(Why.Kind) && this.mayBe(x, Type.Text) && this.mayBe(y, Type.Text)) return this.concat(x, y);
    const isText = (n: i32, k: int): boolean => this.kinds(n) === Seen.Text || (times < 2 && this.likely(n, k) === Seen.Text && this.mayBe(n, Type.Text));
    const isInt = (n: i32, k: int): boolean => g.rep[n] === Rep.Int || (times < 2 && g.rep[n] === Rep.Value && this.likely(n, k) === Seen.Int);
    if (isText(x, kx) && isInt(y, ky)) return this.concat(x, this.textOfInt(this.int(y, ky)));
    if (isText(y, ky) && isInt(x, kx)) return this.concat(this.textOfInt(this.int(x, kx)), y);
    for (const n of [x, y]) if ((this.kinds(n) & Seen.Object) !== 0) this.demand(K.IsPrimitive, Why.Kind, n);
    if (this.is(x, "") || this.is(y, "")) return this.textOfPrimitive(this.is(x, "") ? y : x);
    const n = this.mayThrow(this.add(K.AddPlain, Rep.Value, 0, this.value(x), this.value(y)));
    g.can[n] = this.kinds(x) === Seen.Text || this.kinds(y) === Seen.Text ? Seen.Text : Seen.Text | Seen.Number | Seen.Other;
    return (likely & Seen.Text) !== 0 ? this.seen(n, "?") : n;
  }

  abstract textOfPrimitive(v: i32): i32;

  /** What a date is as a number. Else the same. */
  abstract timeIn(n: i32): i32;

  /** The number that it spells, if it seems to be a text */
  /** If it is a single character, which seems to be one. Else 0. */
  digitIn(n: i32): i32 {
    const seen = g.sample[n];
    if (g.op[n] !== K.FromCharCode || this.has(Why.Overflow) || (typeof seen === "string" && !(seen >= "0" && seen <= "9"))) return 0;
    const it = this.compute(K.AddWrap, Rep.Int, g.input[4 * n + 1], this.constant(-48));
    this.try(K.IsBelow, Why.Overflow, Rep.None, it, this.constant(10));
    this.isBetween(it, 0, 9);
    return it;
  }

  /** `isFirst`: nothing that is converted ahead of it runs code. */
  readOut(n: i32, k: int, isFirst = true): i32 {
    if (g.rep[n] === Rep.Value && isFirst && g.sample[n] instanceof E.JSObject) return this.timeIn(n);
    if (g.rep[n] !== Rep.Value || this.likely(n, k) !== Seen.Text || !this.mayBe(n, Type.Text) || this.frame.notes.timesAt(this.pc) > 2) return n;
    if (g.isConstant(n)) return this.constant(E.toNumber(g.constantIn(n)));
    const digit = this.digitIn(n), isText = digit === 0 ? this.text(n) : 0;
    return digit || this.guarded(this.compute(K.RealOfText, Rep.Real, n), isText);
  }

  /** The last unit says whether single precision will do. */
  private widened(n: i32): i32 {
    const rep = g.rep[n], it = this.compute(rep === Rep.Uint ? K.UintToReal : rep === Rep.Long ? K.LongToReal : K.IntToReal, Rep.Real, n);
    g.unit[8 * it + 7] = Number(rep === Rep.Int && g.op[n] !== N.Phi && g.low[n] >= -0x1000000 && g.high[n] <= 0x1000000);
    return it;
  }

  /** An object where woven code has only met numbers belongs to another way. */
  forgetIfOdd(n: i32): void {
    if (!(g.sample[n] instanceof E.JSObject) || g.isConstant(n) || g.op[n] === N.Unborn || this.frame.code.lessons == null || this.has(Why.Kind)) return;
    const met = this.met;
    if (met === Met.Nothing || met === Met.Numbers || met === Met.Usual) g.sample[n] = EMPTY;
  }

  /** `kx`, `ky`: which operands they are, or 0. */
  arithmetic(op: Arith, p: i32, q: i32, kx: int, ky: int): i32 {
    this.lookAround(p, kx);
    this.lookAround(q, ky);
    this.forgetIfOdd(p);
    this.forgetIfOdd(q);
    const likely = this.likely(p, kx) | this.likely(q, ky);
    this.seemNumbers = likely !== 0 && (likely & ~Seen.Number) === 0;
    const [bp, bq] = [this.asBool(p, kx), this.asBool(q, ky)], [np, nq] = [this.besideBool(bp, bq, kx), this.besideBool(bq, bp, ky)];
    if (np !== p || nq !== q) return this.arithmetic(op, np, nq, np === p ? kx : 0, nq === q ? ky : 0);
    const isWide = g.rep[p] === Rep.Uint || g.rep[p] === Rep.Long, isUntold = g.rep[q] === Rep.Value && this.likely(q, ky) === 0 && (this.kinds(q) & Seen.Int) !== 0;
    if (op === Arith.Mod && isWide && isUntold && this.frame.notes.timesAt(this.pc) === 0) return this.arithmetic(op, p, this.int(q), kx, 0);
    if (op <= Arith.Sub && this.has32Bits(p) !== this.has32Bits(q) && this.isSummed()) {
      const [isFirst, other] = [this.has32Bits(p), this.has32Bits(p) ? this.expected(q, ky) : this.expected(p, kx)];
      if (other === Rep.Int) return this.sum(op === Arith.Add, isFirst ? this.long(p) : p, isFirst ? q : this.long(q), kx, ky);
    }
    const [x, y] = op <= Arith.Mul ? [this.wholeIfUsual(p), this.wholeIfUsual(q)] : [p, q];
    if (op === Arith.Add && this.likely(x, kx) === Seen.Text && this.likely(y, ky) === Seen.Text) return this.concat(x, y);
    if (this.areTakenForBig(x, y, kx, ky)) return this.ofBigs(op, x, y);
    if (op >= Arith.Shl && this.canBeCut(x, kx) && this.canBeCut(y, ky)) return this.bitwise(op, x, y, kx, ky);
    const [ex, ey] = [this.expected(x, kx), this.expected(y, ky)];
    if (ex === Rep.Value || ey === Rep.Value) {
      const isMissing = (this.mayBeMissing(x, kx) || this.mayBeMissing(y, ky)) && this.mayBeCompared(x, y, kx, ky);
      if (isMissing) return this.arithmetic(op, g.rep[x] === Rep.Value ? this.compared(x) : x, g.rep[y] === Rep.Value ? this.compared(y) : y, 0, 0);
      const a = op === Arith.Add ? x : this.readOut(x, kx), b = op === Arith.Add ? y : this.readOut(y, ky, a !== x || ex !== Rep.Value);
      if (a !== x || b !== y) return this.arithmetic(op, a, b, a === x ? kx : 0, b === y ? ky : 0);
      return (op === Arith.Add && this.addedPlainly(x, y, kx, ky)) || this.anyhow(op, x, y);
    }
    if (g.isConstant(x) && g.isConstant(y)) return this.constant(E.arithmetic(op, g.constantIn(x), g.constantIn(y)));
    const areWhole = ex === Rep.Int && ey === Rep.Int;
    if (op <= Arith.Sub && !areWhole && !this.has(Why.Overflow) && this.seemsWhole(x) && this.seemsWhole(y) && this.isSummed()) {
      return this.sum(op === Arith.Add, this.whole53(x, kx), this.whole53(y, ky), 0, 0);
    }
    if (op <= Arith.Sub) return areWhole ? this.sum(op === Arith.Add, x, y, kx, ky) : this.really(op === Arith.Add ? K.AddReal : K.SubReal, x, y, kx, ky);
    if (op === Arith.Mul && !areWhole && this.isOne(x)) return this.real(y, ky);
    if (op === Arith.Mul && !areWhole && this.isOne(y)) return this.real(x, kx);
    if (op === Arith.Mul) return areWhole ? this.product(x, y, kx, ky) : this.really(K.MulReal, x, y, kx, ky);
    const isLong = (g.rep[x] === Rep.Long || g.rep[x] === Rep.Uint) && this.isDivisor(y) && !this.has(Why.Bounds);
    if (isLong && op === Arith.Mod) return this.remainderOfLong(x, y);
    if (isLong && op === Arith.Div && this.isCut()) return this.bits(this.quotientOf(x, y));
    const areLong = [x, y].some(n => g.rep[n] === Rep.Long || g.rep[n] === Rep.Uint);
    if (op === Arith.Mod && areWhole && areLong && !this.has(Why.Bounds)) return this.remainderOfLongs(x, y, kx, ky);
    const isUsual = areWhole && !this.has(Why.Overflow);
    if (op === Arith.Mod && isUsual && !this.hasMissed) return this.remainder(x, y, kx, ky);
    const areShort = areWhole && [x, y].every(n => g.rep[n] === Rep.Int || g.rep[n] === Rep.Value);
    if (op === Arith.Mod && areShort && !this.has(Why.Callee)) return this.remainderOfSigned(this.int(x, kx, Why.Callee), this.int(y, ky, Why.Callee));
    const modulus = op === Arith.Mod && g.isConstant(y) ? g.numberOf(y) : 0;
    if (modulus >= 1 && modulus < 2 ** 52 && Number.isInteger(modulus)) return this.remainderBy(y, this.real(x, kx));
    if (op === Arith.Mod) return g.rep[y] === Rep.Int ? this.remainderOfSizes(K.ModByWhole, this.real(x, kx), this.real(y, ky), 0, 0) : this.remainderOfReals(this.real(x, kx), this.real(y, ky));
    if (op === Arith.Pow) return this.power(this.real(x, kx), ey === Rep.Int ? this.int(y, ky) : this.real(y, ky));
    if (isUsual && this.isCut() && g.isConstant(y) && g.low[y] > 1 && !this.has(Why.Bounds)) return this.divided(this.notNegative(this.int(x, kx, Why.Overflow)), g.low[y]);
    if (isUsual && this.isCut() && g.isConstant(y) && g.low[y] > 1 && !this.has(Why.Callee)) return this.quotientOfSize(this.int(x, kx, Why.Overflow), g.low[y]);
    if (isUsual && this.isCut()) return this.compute(K.Quotient, Rep.Int, this.int(x, kx, Why.Overflow), this.int(y, ky, Why.Overflow), Heap.Nothing, Why.Overflow);
    const it = g.isConstant(y) ? g.constantIn(y) : 0;
    const by = typeof it === "number" ? it : 0;
    const isPowerOf2 = by >= 2 && by <= 2 ** 62 && 2 ** Math.round(Math.log2(by)) === by;
    if (isPowerOf2 && isLong && by <= MOST && g.rep[x] === Rep.Long && this.frame.course.terrain.wants(Wanted.Integer, this.after, this.unit(1))) {
      const n = this.compute(K.PartOfLong, Rep.Long, x, 0, Heap.Nothing, Why.Bounds, 31 - Math.clz32(by));
      g.setWide(n, 6, (by - 1) | 0);
      g.high[n] = Math.max(g.high[x] - g.unit[8 * n + 5], 2);
      if (!this.isSigned(x)) this.unsigned.add(n);
      return n;
    }
    return isPowerOf2 ? this.really(K.MulReal, x, this.constant(1 / by), kx, 0) : this.really(K.DivReal, x, y, kx, ky);
  }

  unary(op: Op, x: i32): i32 {
    const n = this.far(K.Unary, Rep.Value, 0, this.value(x));
    g.unit[8 * n + 5] = op;
    return n;
  }

  step(by: i32): i32 {
    const x = this.get(1);
    const how = this.expected(x, 1);
    if (how === Rep.Value || g.rep[x] === Rep.Bool) return this.unary(by > 0 ? Op.Inc : Op.Dec, x);
    return how === Rep.Int ? this.sum(true, x, this.constant(by), 1, 0) : this.really(K.AddReal, x, this.constant(by), 1, 0);
  }

  negated(given: i32): i32 {
    const x = this.asBool(given, 2);
    const how = this.expected(x, 2);
    if (how === Rep.Value) return this.mayBeMissing(x, 2) ? this.compute(K.NegReal, Rep.Real, this.compared(x)) : this.unary(Op.Neg, x);
    if (g.isConstant(x)) return this.constant(-g.numberOf(x));
    if (how === Rep.Int && g.rep[x] !== Rep.Long && this.isCut(33)) return this.compute(K.SubWrap, Rep.Int, this.constant(0), g.rep[x] === Rep.Value ? this.int(x, 2) : this.bits(x));
    if (how === Rep.Real || this.hasMissed || this.has(Why.Overflow)) return this.compute(K.NegReal, Rep.Real, this.real(x, 2));
    return this.compute(K.Neg, Rep.Int, this.int(x, 2, Why.Overflow), 0, Heap.Nothing, Why.Overflow);
  }

  complement(given: i32): i32 {
    const x = this.asBool(given, 2);
    return this.canBeCut(x, 2) ? this.compute(K.Not, Rep.Int, this.bits(x, 2)) : this.unary(Op.BitNot, x);
  }

  numeric(op: Op, given: i32): i32 {
    const x = this.asBool(given, 2);
    if (g.rep[x] === Rep.Bool) return this.asCount(x);
    if ((this.kinds(x) & ~Seen.Number) === 0) return x;
    const how = this.expected(x, 2);
    const read = how === Rep.Value ? this.readOut(x, 2) : x;
    if (read !== x) return g.rep[read] === Rep.Real ? this.value(read) : read;
    if (how === Rep.Value) return this.digitIn(x) || (this.mayBeMissing(x, 2) ? this.compared(x) : this.unary(op, x));
    return how === Rep.Int ? this.int(x, 2) : this.real(x, 2);
  }

  /** What a built-in function makes of its argument, or 0. */
  coerced(given: i32): i32 {
    const n = this.asCount(this.asBool(given, 0));
    const likely = this.likely(n, 0), seemsMissing = (likely & Seen.Nullish) !== 0 || this.frame.notes.timesAt(this.pc) === 2;
    const isPlain = g.rep[n] === Rep.Value && (this.kinds(n) & Seen.Nullish) !== 0 && (likely & ~(Seen.Number | Seen.Nullish)) === 0;
    return isPlain && seemsMissing ? this.compared(n) : this.number(n);
  }

  /** An argument of a built-in function as a number, or 0. */
  number(n: i32): i32 {
    if (g.rep[n] !== Rep.Value) return n;
    const likely = this.likely(n, 0);
    if ((likely & ~Seen.Number) !== 0 || (this.kinds(n) & Seen.Number) === 0 || this.frame.notes.timesAt(this.pc) > 2) return 0;
    return likely === Seen.Int && !this.has(Why.Kind) ? this.int(n) : this.real(n);
  }
}

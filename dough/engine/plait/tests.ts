"use dough";
// Comparisons, and what follows from them.
import { atom, EMPTY, heldAsInt32, isAtom } from "dough";
import * as E from "../index.ts";
import { Op } from "../index.ts";
import type { JS } from "../index.ts";
import { K, Test, Type } from "./cases.ts";
import { outlookOf } from "./chance.ts";
import { Frame } from "./frame.ts";
import { g, Heap, N, Outlook, Rep, Unfit } from "./graph.ts";
import { kindOf, Seen, Why } from "./notes.ts";
import { Fact } from "./state.ts";
import { LEAST, Met, MOST, Numbers } from "./numbers.ts";
import { sizeAt, Wanted, wide } from "./terrain.ts";

/** What is no string is taken for this one. */
const NO_TEXT = atom("\0none");

export abstract class Tests extends Numbers {
  /** A case that branches, or 0 if the outcome is `holds`. */
  test: int = 0;
  left: i32 = 0;
  right: i32 = 0;
  sewnForTest: int = 0;
  holds = false;

  asks(test: K, left: i32, right: i32 = 0, sewn: int = 0): void {
    [this.test, this.left, this.right, this.sewnForTest] = [test, left, right, sewn];
  }

  /** What stands for the text `x`, which is compared with `c` */
  abstract nameLike(x: i32, c: string): i32;

  /** How many rounds are left if that test ends a loop, and where it is. */
  gap = 0;
  gapAt = -1;
  gapIn: Frame | null = null;

  noteGap(gap: number): void {
    [this.gap, this.gapAt, this.gapIn] = [Math.max(Math.min(gap, 1000), 0) | 0, this.pc, this.frame];
  }

  knows(holds: boolean): void {
    this.test = 0;
    this.holds = holds;
  }

  turn(): void {
    this.holds = !this.holds;
    if (this.test !== 0) this.test = K.JLt + ((this.test - K.JLt) ^ 1);
  }

  private asksAnyhow(which: Test, x: i32, y: i32): void {
    const n = this.range(this.far(K.Compare, Rep.Bool, 0, this.value(x), this.value(y)), 0, 1);
    g.unit[8 * n + 5] = which;
    this.asks(K.JNotNought, n);
  }

  isOrIsIn(which: Test, x: i32, y: i32): void {
    this.asksAnyhow(which, x, y);
  }

  private orderOfBigs(x: i32, y: i32): i32 {
    const c = g.constantIn(y), isZero = g.isConstant(y) && c instanceof E.JSBigInt && c.isZero();
    return isZero ? this.compute(K.SignOfBig, Rep.Int, this.value(x)) : this.compute(K.OrderOfBigs, Rep.Int, this.value(x), this.value(y));
  }

  /** Symbols look the same from afar. */
  private areKnownAsBig(x: i32, y: i32, kx: int, ky: int): boolean {
    return [x, y].some(n => g.op[n] === K.OfBigs || g.sample[n] instanceof E.JSBigInt) && this.areTakenForBig(x, y, kx, ky);
  }

  unitIn(n: i32): i32 {
    return this.lowest(n) >= 0 && this.highest(n) < 65536 ? n : this.range(this.compute(K.And, Rep.Int, n, this.constant(65535)), 0, 65535);
  }

  /** Of a text that has just one, or 0. */
  onlyUnit(n: i32): i32 {
    if (g.op[n] === K.FromCharCode) return g.input[4 * n + 1];
    const c = g.isConstant(n) ? g.constantIn(n) : undefined;
    return typeof c === "string" && c.length === 1 ? this.constant(c.charCodeAt(0)) : 0;
  }

  order(which: Test, first: i32, second: i32, kx: int, ky: int): void {
    if (this.onlyUnit(first) !== 0 && this.onlyUnit(second) !== 0) return this.order(which, this.onlyUnit(first), this.onlyUnit(second), 0, 0);
    const [one, other] = [this.asBool(first, kx), this.asBool(second, ky)], [p, q] = [this.besideBool(one, other, kx), this.besideBool(other, one, ky)];
    if (p !== first || q !== second) return this.order(which, p, q, p === first ? kx : 0, q === second ? ky : 0);
    const [x, y] = [this.wholeIfUsual(first), this.wholeIfUsual(second)];
    const [ex, ey] = [this.expected(x, kx), this.expected(y, ky)];
    const supposed = this.met === Met.Others ? Seen.Text : 0;
    const areTexts = [x, y].every((n, i) => (this.likely(n, i === 0 ? kx : ky) || supposed) === Seen.Text && this.mayBe(n, Type.Text)) && !this.has(Why.Kind);
    if (areTexts) return this.text(x), this.text(y), this.order(which, this.compute(K.OrderOfUnits, Rep.Int, x, y), this.constant(0), 0, 0);
    if (this.areTakenForBig(x, y, kx, ky)) return this.order(which, this.orderOfBigs(x, y), this.constant(0), 0, 0);
    const a0 = ex === Rep.Value ? this.timeIn(x) : x, b0 = ey === Rep.Value && (a0 !== x || ex !== Rep.Value) ? this.timeIn(y) : y;
    if (a0 !== x || b0 !== y) return this.order(which, a0, b0, a0 === x ? kx : 0, b0 === y ? ky : 0);
    if ((ex === Rep.Value || ey === Rep.Value) && !this.mayBeCompared(x, y, kx, ky)) return this.asksAnyhow(which, x, y);
    const isTurned = which >= Test.Gt;
    const isStrict = which === Test.Lt || which === Test.Gt;
    if (ex !== Rep.Int || ey !== Rep.Int) {
      const [a, b] = [ex === Rep.Value ? this.compared(x) : this.real(x, kx), ey === Rep.Value ? this.compared(y) : this.real(y, ky)];
      return this.asks(isStrict ? K.JLtReal : K.JLeReal, isTurned ? b : a, isTurned ? a : b);
    }
    const [a, b] = [g.rep[x] === Rep.Value ? this.int(x, kx) : x, g.rep[y] === Rep.Value ? this.int(y, ky) : y];
    if (g.rep[a] >= Rep.Long || g.rep[b] >= Rep.Long || g.rep[a] === Rep.Uint || g.rep[b] === Rep.Uint) {
      const isUnsigned = (n: i32): boolean => g.rep[n] === Rep.Uint || (g.rep[n] !== Rep.Long && g.low[n] >= 0);
      const isShort = isUnsigned(a) && isUnsigned(b);
      const [p, q] = isShort ? [a, b] : [this.long(a), this.long(b)];
      const swaps = isTurned === isStrict;
      return this.asks((isShort ? K.JBelow : K.JLtLong) + (isStrict ? 0 : 1), swaps ? q : p, swaps ? p : q);
    }
    const [low, high] = isTurned ? [b, a] : [a, b];
    const [start, ahead, end] = [this.startOf(low), this.ahead, this.startOf(high)];
    if (start === end && !g.isConstant(end)) {
      const gap = this.ahead - ahead + Number(!isStrict);
      this.noteGap(gap);
      if (gap > 0) this.learn(isStrict ? K.JLt : K.JLe, low, high);
      return this.knows(gap > 0);
    }
    if (g.isConstant(low) && g.isConstant(high)) this.noteGap(g.low[high] - g.low[low] + Number(!isStrict));
    if (this.highest(low) + Number(isStrict) <= this.lowest(high) && g.isConstant(low)) {
      this.learn(isStrict ? K.JLt : K.JLe, low, high);
      return this.knows(true);
    }
    if (this.lowest(low) + Number(isStrict) > this.highest(high) && g.isConstant(low) && g.isConstant(high)) return this.knows(false);
    if (g.isConstant(a)) this.asks([K.JGt, K.JGe, K.JLt, K.JLe][which], b, a);
    else this.asks([K.JLt, K.JLe, K.JGt, K.JGe][which], a, b);
  }

  /** How far what `startOf` has been given is ahead of what it has returned */
  private ahead: number = 0;

  private startOf(n: i32): i32 {
    this.ahead = 0;
    for (let at = n; ; at = g.input[4 * at + 1]) {
      const [op, from, by] = [g.op[at], g.input[4 * at + 1], g.input[4 * at + 2]], isAdd = op === K.Add || op === K.AddWrap;
      if ((!isAdd && op !== K.Sub && op !== K.SubWrap) || g.rep[at] !== Rep.Int || !g.isConstant(by) || g.rep[from] !== Rep.Int) return at;
      const step = isAdd ? g.low[by] : 0 - g.low[by], isExact = this.highest(from) + step <= 2147483647 && this.lowest(from) + step >= -2147483648;
      if (op !== K.Add && op !== K.Sub && !isExact) return at;
      this.ahead += step;
    }
  }

  /** With document.all around, the usual tests hold for all else. */
  ordinary(n: i32): boolean {
    if (!E.documentAll.exists || (this.kinds(n) & (Seen.Loose | Seen.OtherObject)) === 0) return true;
    if (this.has(Why.Unboxed)) return false;
    this.demand(K.IsOrdinary, Why.Unboxed, n);
    return true;
  }

  private isWord(x: i32, v: JS): void {
    if ((this.kinds(x) & kindOf(v)) === 0) return this.knows(false);
    if (g.isConstant(x)) return this.knows(g.sample[x] === v);
    if (g.rep[x] === Rep.Bool) return v === true ? this.truth(x, 0) : this.asks(K.JNought, x);
    if (v === undefined || v === null || v === true) return this.asks(v === true ? K.JTrue : v === null ? K.JNull : K.JUndefined, x);
    this.asks(K.JThis, x, 0, this.sew(v));
  }

  typeOf(x: i32): i32 {
    const kinds = this.kinds(x);
    const isOf = (these: int): boolean => (kinds & ~these) === 0;
    const isObject = isOf(Seen.Plain | Seen.Array | Seen.Doubles | Seen.Typed | Seen.Null);
    const name = isOf(Seen.Number) ? "number" : isOf(Seen.Text) ? "string" : isOf(Seen.Bool) ? "boolean" : isOf(Seen.Undefined) ? "undefined" : isOf(Seen.Closure) ? "function" : "";
    return name !== "" || isObject ? this.constant(atom(name || "object")) : this.compute(K.TypeOf, Rep.Value, x);
  }

  typeTest(x: i32, name: JS): void {
    const isTold = g.isConstant(x) && ((this.kinds(x) & Seen.Object) !== 0 || g.constantIn(x) instanceof E.JSSymbol);
    if (isTold) return this.knows(E.typeOf(g.constantIn(x)) === name);
    const [kinds, all] = [this.kinds(x), ["string", "number", "boolean", "undefined"].indexOf(name as string)];
    if (all >= 0 && (all < 3 || this.ordinary(x))) {
      const wanted = [Seen.Text, Seen.Number, Seen.Bool, Seen.Undefined][all];
      if ((kinds & wanted) === 0 || (kinds & ~wanted) === 0) return this.knows((kinds & wanted) !== 0);
      return this.asks([K.JString, K.JNumber, K.JBoolean, K.JUndefined][all], x);
    }
    const mayBeCalled = (kinds & (Seen.Closure | Seen.Loose | Seen.OtherObject)) !== 0;
    if (name === "function" && this.ordinary(x)) return kinds === Seen.Closure || !mayBeCalled ? this.knows(mayBeCalled) : this.asks(K.JFunction, x);
    if (name === "object" && this.ordinary(x)) {
      const mayBe = (kinds & (Seen.Object | Seen.Null) & ~Seen.Closure) !== 0;
      return !mayBe || (!mayBeCalled && (kinds & ~(Seen.Object | Seen.Null)) === 0) ? this.knows(mayBe) : this.asks(K.JPlain, x);
    }
    if ((name === "bigint" || name === "symbol") && (kinds & Seen.Other) === 0) return this.knows(false);
    if (name === "bigint" || name === "symbol") return this.asks(name === "symbol" ? K.JSymbol : K.JBigInt, x);
    const type = this.typeOf(x);
    if (g.isConstant(type)) this.knows(g.constantIn(type) === name);
    else this.asks(K.JText, type, 0, this.sew(name));
  }

  strictly(x: i32, y: i32, kx: int, ky: int): void {
    if (g.isConstant(x) && !g.isConstant(y)) return this.strictly(y, x, ky, kx);
    if (g.op[x] === K.TypeOf && g.isConstant(y) && g.type[y] === Type.Text) return this.typeTest(g.input[4 * x + 1], g.constantIn(y));
    if (g.op[x] === K.TypeOf && g.op[y] === K.TypeOf) return this.asks(K.JSame, x, y);
    if (g.op[x] === K.FromCharCode && this.onlyUnit(y) !== 0) return this.equalNumbers(this.onlyUnit(x), this.onlyUnit(y), 0, 0);
    if (g.op[x] === K.FromCharCode && g.isConstant(y)) return this.knows(false);
    const [cx, cy] = [this.kinds(x), this.kinds(y)];
    const numbers = (kinds: int): int => ((kinds & Seen.Number) !== 0 ? kinds | Seen.Number : kinds);
    const objects = (kinds: int): int => ((kinds & Seen.Object) !== 0 ? kinds | Seen.Object : kinds);
    const both = objects(numbers(cx)) & objects(numbers(cy));
    if (both === 0) return this.knows(false);
    const c = g.constantIn(y);
    if (g.isConstant(x)) return this.knows(E.strictEquals(g.constantIn(x), c));
    const isBig = g.isConstant(y) ? c instanceof E.JSBigInt : (both & Seen.Other) !== 0;
    if ((both & (Seen.Number | Seen.Text)) === 0 && !isBig) {
      if (g.isConstant(y)) return this.isWord(x, c);
      return g.rep[x] === Rep.Bool && g.rep[y] === Rep.Bool ? this.asks(K.JEq, x, y) : this.asks(K.JSame, this.value(x), this.value(y));
    }
    if (isBig && this.areKnownAsBig(x, y, kx, ky)) return this.asks(K.JNought, this.orderOfBigs(x, y));
    if (g.isConstant(y) && typeof c === "string" && c.length < 65536) {
      const seemsText = this.likely(x, kx) === Seen.Text;
      if (cx !== Seen.Text && seemsText && this.isCareful && c !== NO_TEXT) {
        return this.asks(K.JText, this.compute(K.TextOrNone, Rep.Value, x, 0, Heap.Nothing, Why.Kind, this.sew(NO_TEXT)), 0, this.sew(c));
      }
      const isText = cx === Seen.Text || (seemsText && !this.has(Why.Kind));
      const [seen, check] = [g.sample[x], isText ? this.text(x) : 0];
      const seemsAtom = isText && typeof seen === "string" && seen !== "?" && isAtom(seen) && !this.isCareful && !this.frame.notes.doubtsAtoms;
      if (isText && !seemsAtom) this.wantsAtom(x);
      if (seemsAtom) this.guarded(this.demand(K.IsAtom, Why.Label, x), check);
      else if (isText && this.it.isRich) return this.asks(K.JSameText, this.nameLike(x, c), y);
      return this.asks(seemsAtom ? K.JThis : isText ? K.JText : K.JWords, x, 0, this.sew(c));
    }
    if (g.rep[x] === Rep.Value && g.isConstant(y) && typeof c === "number" && c === c) {
      const isWord = this.likely(x, kx) !== Seen.Int || (this.isCareful && this.recall(K.AsInt, x, 0, 0) === 0);
      if (isWord && c !== 0) return this.asks(K.JThis, x, 0, this.sew(c));
      if (isWord && this.isCareful && (cx & ~Seen.Number) !== 0) return this.asks(K.JStrictly, x, this.value(y));
    }
    const [lx, ly] = [this.likely(x, kx), this.likely(y, ky)];
    const isFresh = this.frame.notes.timesAt(this.pc) < 2;
    const seemsNumber = (n: i32, likely: int, other: int): boolean =>
      g.rep[n] !== Rep.Value ? g.rep[n] !== Rep.Bool : (likely & ~Seen.Number) === 0 && isFresh && (likely !== 0 || ((other & ~Seen.Number) === 0 && other !== 0 && !this.has(Why.Kind) && this.met !== Met.Others && this.met !== Met.Objects && this.met !== 255));
    if (seemsNumber(x, lx, ly) && seemsNumber(y, ly, lx)) return this.equalNumbers(x, y, kx, ky);
    if (lx === Seen.Text && ly === Seen.Text && isFresh) {
      this.text(x);
      this.text(y);
      return this.asks(K.JSameText, x, y);
    }
    if (isFresh && !this.has(Why.Kind) && (((lx & ~Seen.Object) === 0 && lx !== 0) || ((ly & ~Seen.Object) === 0 && ly !== 0))) {
      this.demand(K.IsObject, Why.Kind, (lx & ~Seen.Object) === 0 && lx !== 0 ? x : y);
      return this.asks(K.JSame, this.value(x), this.value(y));
    }
    const seemObjects = (lx & ~(Seen.Object | Seen.Nullish)) === 0 && this.met === Met.Objects && !this.has(Why.Kind) && g.rep[x] === Rep.Value;
    if (seemObjects) this.demand(K.IsObjectOrNothing, Why.Kind, x);
    this.asks(seemObjects ? K.JSame : K.JStrictly, this.value(x), this.value(y));
  }

  private equalNumbers(x: i32, y: i32, kx: int, ky: int): void {
    const isReal = (n: i32, k: int): boolean => g.rep[n] === Rep.Real || (g.rep[n] === Rep.Value && ((this.likely(n, k) & Seen.Real) !== 0 || this.met === Met.Numbers));
    if (isReal(x, kx) || isReal(y, ky)) return this.asks(K.JEqReal, this.real(x, kx), this.real(y, ky));
    const [a, b] = [g.rep[x] === Rep.Value ? this.int(x, kx) : x, g.rep[y] === Rep.Value ? this.int(y, ky) : y];
    const isShort = g.rep[a] !== Rep.Long && g.rep[b] !== Rep.Long && (g.rep[a] === g.rep[b] || g.low[g.rep[a] === Rep.Int ? a : b] >= 0);
    if (!isShort) return this.asks(K.JEqLong, this.long(a), this.long(b));
    if (a === b || this.lowest(a) > this.highest(b) || this.highest(a) < this.lowest(b)) return this.knows(a === b);
    if (this.is(b, 0) && g.op[a] === K.And) this.asks(K.JNotAnd, g.input[4 * a + 1], g.input[4 * a + 2]);
    else if (this.is(b, 0)) this.asks(K.JNought, a);
    else this.asks(K.JEq, a, b);
  }

  nullish(x: i32): void {
    const kinds = this.kinds(x);
    if ((kinds & Seen.Nullish) === 0 || (kinds & ~Seen.Nullish) === 0) return this.knows((kinds & Seen.Nullish) !== 0);
    this.asks(K.JNullish, x);
  }

  equalsNull(x: i32): void {
    if (this.ordinary(x)) this.nullish(x);
    else this.asksAnyhow(Test.Eq, x, this.constant(null));
  }

  loosely(x: i32, y: i32, kx: int, ky: int): void {
    if (this.kinds(x) === Seen.Text && this.kinds(y) === Seen.Text) return this.strictly(x, y, kx, ky);
    if (g.rep[x] !== Rep.Value && g.rep[y] !== Rep.Value) return this.equalNumbers(x, y, kx, ky);
    if ((this.kinds(y) & ~Seen.Nullish) === 0) return this.equalsNull(x);
    if ((this.kinds(x) & ~Seen.Nullish) === 0) return this.equalsNull(y);
    const [lx, ly] = [this.likely(x, kx), this.likely(y, ky)];
    const isFresh = this.frame.notes.timesAt(this.pc) < 2;
    const areOf = (these: int): boolean => ((lx | ly) & ~these) === 0 && (lx | ly) !== 0 && isFresh && ((lx !== 0 && ly !== 0) || !this.has(Why.Kind));
    if (areOf(Seen.Number) || ((lx | ly) === 0 && !this.hasMissed && !this.has(Why.Kind))) return this.equalNumbers(x, y, kx, ky);
    if (areOf(Seen.Text) && this.mayBe(x, Type.Text) && this.mayBe(y, Type.Text)) {
      this.text(x);
      this.text(y);
      return this.asks(K.JSameText, x, y);
    }
    if (areOf(Seen.Object) && g.rep[x] === Rep.Value && g.rep[y] === Rep.Value) {
      for (const n of [x, y]) if ((this.kinds(n) & ~Seen.Object) !== 0) this.demand(K.IsObject, Why.Kind, n);
      return this.asks(K.JSame, x, y);
    }
    const seemObjects = ((lx | ly) & ~(Seen.Object | Seen.Nullish)) === 0 && this.met === Met.Objects && !this.has(Why.Kind);
    if ((seemObjects || areOf(Seen.Object | Seen.Nullish)) && g.rep[x] === Rep.Value && g.rep[y] === Rep.Value && !E.documentAll.exists) {
      for (const n of [x, y]) if ((this.kinds(n) & ~(Seen.Object | Seen.Nullish)) !== 0) this.demand(K.IsObjectOrNothing, Why.Kind, n);
      return this.asks(K.JAlike, this.escaped(x), this.escaped(y));
    }
    if (areOf(Seen.Bool) && (this.kinds(x) & this.kinds(y) & Seen.Bool) !== 0) return this.asks(K.JEq, this.bool(x), this.bool(y));
    const [one, another] = [this.asBool(x, kx), this.asBool(y, ky)], [p, q] = [this.besideBool(one, another, kx), this.besideBool(another, one, ky)];
    if (g.rep[p] !== Rep.Value && g.rep[q] !== Rep.Value) return this.equalNumbers(p, q, 0, 0);
    if (this.areKnownAsBig(x, y, kx, ky)) return this.asks(K.JNought, this.orderOfBigs(x, y));
    const sorts = [Seen.Number, Seen.Text, Seen.Object].filter(it => ((lx | ly) & it) !== 0).length;
    const isPlain = sorts < 2 && ((lx | ly) & (Seen.Bool | Seen.Other)) === 0 && ((lx | ly) !== 0 || !this.has(Why.Kind)) && this.frame.notes.timesAt(this.pc) < 4;
    if (isPlain && this.ordinary(x) && this.ordinary(y)) return this.asks(K.JNotNought, this.range(this.try(K.Loosely, Why.Kind, Rep.Bool, 0, this.value(x), this.value(y)), 0, 1));
    const isSymbol = (n: i32): boolean => g.isConstant(n) && g.constantIn(n) instanceof E.JSSymbol;
    const other = isSymbol(y) ? x : isSymbol(x) ? y : 0;
    if (other === 0 || ((lx | ly) & Seen.Object) !== 0 || this.has(Why.Kind)) return this.asksAnyhow(Test.Eq, x, y);
    if ((this.kinds(other) & Seen.Object) !== 0) this.demand(K.IsPrimitive, Why.Kind, other);
    this.strictly(x, y, kx, ky);
  }

  truth(x: i32, k: int): void {
    const op = g.op[x];
    if (g.isConstant(x)) return this.knows(E.toBoolean(g.constantIn(x)));
    if (op >= K.Lt && op <= K.Other && g.block[x] === this.block) {
      return this.asks([K.JLt, K.JLe, K.JEq, K.JNe, K.JLtReal, K.JLeReal, K.JEqReal, K.JNeReal, K.JSame, K.JOther][op - K.Lt], g.input[4 * x + 1], g.input[4 * x + 2]);
    }
    if (g.rep[x] === Rep.Long) return this.asks(K.JNeLong, x, this.long(this.constant(0)));
    if (g.rep[x] === Rep.Real) return this.asks(K.JLtReal, this.real(this.constant(0)), this.compute(K.AbsReal, Rep.Real, x));
    if (g.rep[x] === Rep.Bool && this.lowest(x) === this.highest(x)) return this.knows(this.lowest(x) !== 0);
    if (g.rep[x] !== Rep.Value) return this.asks(K.JNotNought, x);
    const [kinds, likely] = [this.kinds(x), this.likely(x, k)];
    const known = this.recall(Fact.Truth, x, 0, 0);
    if (known !== 0) return this.knows(this.found(known) === 1);
    if (kinds === Seen.Bool) return this.asks(K.JTrue, x);
    if (!this.ordinary(x)) throw new Unfit("document.all");
    if ((kinds & ~Seen.Object) === 0) return this.knows(true);
    if ((kinds & ~(Seen.Object | Seen.Nullish)) === 0) return this.asks(K.JNotNullish, x);
    if (!this.has(Why.Kind) && !this.isCareful && likely === Seen.Int && k !== 0 && (this.met === Met.Nothing || this.met === 2)) return this.asks(K.JNotNought, this.int(x, k));
    const isBroken = (likely & ~Seen.Int) === Seen.Real || (likely === Seen.Int && this.frame.notes.hasMixtures);
    const seemsReal = isBroken && k !== 0 && !this.isCareful && this.frame.notes.timesAt(this.pc) < 2;
    if (seemsReal) return this.asks(K.JLtReal, this.real(this.constant(0)), this.compute(K.AbsReal, Rep.Real, this.real(x, k)));
    if ((likely & Seen.Number) !== 0 && (likely & (Seen.Object | Seen.Bool)) === 0) return this.asks(K.JCounts, x);
    if (this.areKnownAsBig(x, x, k, k)) return this.asks(K.JNotNought, this.compute(K.SignOfBig, Rep.Int, x));
    this.asks((likely & (Seen.Object | Seen.Nullish)) !== 0 || (k !== 0 && this.met === 1) ? K.JSomething : K.JTruthy, x);
  }

  /** What follows from the outcome of the test, in the block to which only that leads. */
  learn(test: int, a: i32, b: i32): void {
    const [low, high] = test === K.JLt || test === K.JLe ? [a, b] : [b, a];
    if (test >= K.JTruthy && test <= K.JNotCounts) this.note(Fact.Truth, a, 0, 0, 1 + ((test - K.JTruthy) & 1));
    if (test === K.JFunction) this.note(K.IsCallable, a, 0, this.epochOf(Heap.Nothing), a);
    if (test >= K.JLt && test <= K.JGt) {
      const gap = test === K.JLt || test === K.JGt ? 1 : 0;
      const [least, most] = [this.lowest(low), this.highest(high)];
      if (most - gap >= LEAST) this.note(Fact.Below, low, 0, 0, (most - gap) | 0);
      this.note(Fact.Above, high, 0, 0, 1);
      this.isBetween(low, LEAST, most - gap);
      this.isBetween(high, least + gap, MOST);
    } else if (g.op[a] === K.IsArray) this.narrow(g.input[4 * a + 1], test === K.JNotNought ? Seen.Array | Seen.Doubles | Seen.OtherObject : ~(Seen.Array | Seen.Doubles));
    else if ((test === K.JNotNought || (test === K.JNe && this.is(b, 0))) && this.lowest(a) === 0) this.isBetween(a, 1, MOST);
    else if (test === K.JNought || (test === K.JEq && this.is(b, 0))) this.isBetween(a, 0, 0);
    else if (test === K.JUndefined || test === K.JNotUndefined) this.narrow(a, test === K.JUndefined ? Seen.Undefined : ~Seen.Undefined);
    else if (test === K.JNull || test === K.JNotNull) this.narrow(a, test === K.JNull ? Seen.Null : ~Seen.Null);
    else if (test === K.JNullish || test === K.JNotNullish) this.narrow(a, test === K.JNullish ? Seen.Nullish : ~Seen.Nullish);
    else if (test === K.JString || test === K.JNotString) this.narrow(a, test === K.JString ? Seen.Text : ~Seen.Text);
    else if (test === K.JNumber || test === K.JNotNumber) this.narrow(a, test === K.JNumber ? Seen.Number : ~Seen.Number);
    else if (test === K.JObject || test === K.JNotObject) this.narrow(a, test === K.JObject ? Seen.Object : ~Seen.Object);
    else if (test >= K.JTruthy && test <= K.JNotCounts) this.narrow(a, ((test - K.JTruthy) & 1) === 0 ? ~Seen.Nullish : ~Seen.Object);
    else if (test === K.JFunction || test === K.JNotFunction) this.narrow(a, test === K.JFunction ? Seen.Object : ~Seen.Closure);
    else if (test === K.JPlain) this.narrow(a, (Seen.Object & ~Seen.Closure) | Seen.Null);
    else if (test === K.JNotPlain) this.narrow(a, ~(Seen.Plain | Seen.Array | Seen.Doubles | Seen.Typed | Seen.Null));
    else if (test === K.JBoolean || test === K.JNotBoolean) this.narrow(a, test === K.JBoolean ? Seen.Bool : ~Seen.Bool);
    else if (test === K.JSymbol || test === K.JBigInt) this.narrow(a, Seen.Other);
    else if (test === K.JTrue) this.narrow(a, Seen.Bool);
    else if (test === K.JWords) this.narrow(a, Seen.Text);
    else if (test === K.JAlong) this.narrow(a, Seen.OtherObject);
    else if (test === K.JText && g.op[a] === K.TextOrNone) this.narrow(g.input[4 * a + 1], Seen.Text);
  }

  /** Ends the block with the test. Way 0 is taken if it holds. */
  branch(): i32 {
    const n = this.add(this.test, Rep.None, this.left, this.right);
    g.unit[8 * n + 5] = this.sewnForTest;
    if (this.loop >= 0 && this.test <= K.JNeReal) g.unit[8 * n] = outlookOf(this.test, this.left, this.right, this.loop) || (E.isEager ? Outlook.IsChance : Outlook.IsOpen);
    if (this.test === K.JInherits || this.test === K.JNotInherits) g.unit[8 * n + 6] = (this.constants[this.sewnForTest] as E.Lineage).depth;
    if (this.test >= K.JText && this.test <= K.JNotWords) g.unit[8 * n + 6] = (this.constants[this.sewnForTest] as string).length;
    const from = this.block;
    g.ways[from].push(-1, -1);
    return from;
  }

  private readonly one: Gc<Int32Array> = new Int32Array(1);

  /** Ends the block with a way that carries one value. */
  give(n: i32, others: i32): i32 {
    this.one[0] = n;
    return this.go(this.one, others);
  }

  /** 0 if nothing leads here. */
  take(ways: i32): i32 {
    const blocks = g.blocks;
    if (!this.arrive(ways, this.one, -1)) return 0;
    const n = this.one[0];
    if (this.block < blocks || n !== g.phis[this.block].at(0)) return n;
    [this.taken, this.takenFrom, this.takenAt, this.takenBy] = [n, ways, this.recorded, this.pc];
    this.takenIn = this.frame;
    return n;
  }

  /** The last phi that has come of it, the ways, what was on record, and the instruction */
  taken: i32 = 0;
  private takenFrom: i32 = 0;
  private takenAt = 0;
  private takenBy: u32 = 0;
  private takenIn: Frame | null = null;

  /** Nothing has been done since, and some of what it stands for tells how the test comes out. */
  private isJustTaken(n: i32): boolean {
    const b = this.block;
    if (n !== this.taken || this.recorded !== this.takenAt || b !== g.block[n] || b !== g.blocks - 1 || g.first[b] !== 0) return false;
    if (!this.isNextToTaking) return false;
    for (let later = n + 1; later < g.count; later++) if (g.op[later] === N.Unborn) return false;
    const tells = (it: i32): boolean => g.sample[it] !== EMPTY && (this.asksForTruth || this.holdsFor(it) >= 0);
    return g.phis[b].length === 1 && n !== this.right && g.given[b].some(it => g.isConstant(it)) && g.given[b].every(it => !g.isConstant(it) || tells(it));
  }

  private get isNextToTaking(): boolean {
    return this.frame === this.takenIn && (this.pc === this.takenBy || this.pc === this.takenBy + sizeAt(this.frame.code, this.takenBy));
  }

  /** The current instruction leaves all but registers as it is. */
  passesBy(): void {
    if (this.isNextToTaking) this.takenBy = this.pc;
  }

  private get asksForTruth(): boolean {
    const test = this.test;
    return (test >= K.JTruthy && test <= K.JNotCounts) || test === K.JNought || test === K.JNotNought;
  }

  /** With that constant on the left: 1 or 0, or else -1 */
  private holdsFor(n: i32): int {
    const [v, turns] = [g.constantIn(n), (this.test - K.JLt) & 1], test = this.test - turns;
    if (test <= K.JEq) {
      const [x, y] = [g.low[n], g.low[this.right]];
      return g.rep[n] === Rep.Int && g.rep[this.right] === Rep.Int && g.isConstant(this.right) ? Number(test === K.JLt ? x < y : test === K.JLe ? x <= y : x === y) ^ turns : -1;
    }
    if (test === K.JThis) return Number(g.sample[n] === this.constants[this.sewnForTest]) ^ turns;
    if (test === K.JUndefined || test === K.JNull || test === K.JTrue) return Number(v === (test === K.JTrue ? true : test === K.JNull ? null : undefined)) ^ turns;
    const kinds = test === K.JNullish ? Seen.Nullish : test === K.JString ? Seen.Text : test === K.JNumber ? Seen.Number : test === K.JObject ? Seen.Object : 0;
    return kinds === 0 || kindOf(v) === Seen.Other ? -1 : Number((kindOf(v) & kinds) !== 0) ^ turns;
  }

  /** That the test leaves open. `left`: what stands for its left operand there. */
  eachWay(visit: (holds: boolean, isLast: boolean, left: i32) => void): void {
    const [test, a, b, sewn, isUnsettled, asksForTruth] = [this.test, this.left, this.right, this.sewnForTest, this.isUnsettled, this.asksForTruth];
    if (test === 0 || !this.isJustTaken(a)) return this.bothWays(visit, true, a);
    const [values, having] = [this.frame.values, [] as int[]];
    for (let r = 0; r < values.length; r++) if (values[r] === a) having.push(r);
    this.taken = 0;
    this.eachThatHasMet(this.takenFrom, (n, converted, isLast) => {
      for (const r of having) this.put(r, n);
      this.isUnsettled = isUnsettled;
      this.asks(test, converted, b, sewn);
      if (asksForTruth) {
        this.truth(n, 0);
        if ((test === K.JNought) !== (test >= K.JTruthy && ((test - K.JTruthy) & 1) !== 0)) this.turn();
      } else if (g.isConstant(converted)) this.knows(this.holdsFor(converted) === 1);
      this.bothWays(visit, isLast, n);
    });
  }

  private bothWays(visit: (holds: boolean, isLast: boolean, left: i32) => void, isLast: boolean, left: i32): void {
    const [test, a, b, isUnsettled] = [this.test, this.left, this.right, this.isUnsettled];
    if (test === 0) return visit(this.holds, isLast, left);
    const from = this.branch();
    this.atBranch.set(this.epochs);
    this.follow(from, 0);
    this.learn(test, a, b);
    visit(true, false, left);
    this.epochs.set(this.atBranch);
    this.isUnsettled = isUnsettled;
    this.follow(from, 1);
    this.learn(K.JLt + ((test - K.JLt) ^ 1), a, b);
    visit(false, isLast, left);
  }

  private readonly atBranch: Inline<Int32Array, 31> = new Int32Array(Heap.Count);

  takeIn(b: i32, n: i32): i32 {
    this.one[0] = n;
    this.goOnIn(b, this.one, -1);
    return this.one[0];
  }

  either(test: K, a: i32, b: i32, yes: () => i32, no: () => i32): i32 {
    this.asks(test, a, b);
    const from = this.branch();
    this.follow(from, 0);
    const ways = this.give(yes(), 0);
    this.follow(from, 1);
    return this.take(this.give(no(), ways));
  }

  /** The outcome of the test as a value. */
  outcome(): i32 {
    const flag = this.flag();
    if (flag !== 0) return flag;
    const from = this.branch();
    this.follow(from, 0);
    const yes = this.give(this.constant(true), 0);
    this.follow(from, 1);
    return this.take(this.give(this.constant(false), yes));
  }

  /** The same, or 0 if that takes a branch */
  flag(): i32 {
    const [test, a, b] = [this.test, this.left, this.right];
    if (test === 0) return this.constant(this.holds);
    if (test === K.JNotNought && g.rep[a] === Rep.Bool) return a;
    if (test === K.JStrictly) return this.sets(K.Strictly, a, b);
    if (test === K.JNought) return g.rep[a] === Rep.Bool ? this.range(this.compute(K.Xor, Rep.Bool, a, this.constant(1)), 0, 1) : this.sets(K.Eq, a, this.constant(0));
    if (test === K.JNotNought) return this.sets(K.Ne, a, this.constant(0));
    if (test === K.JLt || test === K.JLe || test === K.JEq || test === K.JNe) return this.sets(test === K.JLt ? K.Lt : test === K.JLe ? K.Le : test === K.JEq ? K.Eq : K.Ne, a, b);
    if (test === K.JGt || test === K.JGe) return this.sets(test === K.JGt ? K.Lt : K.Le, b, a);
    if (test === K.JLtReal || test === K.JLeReal) return this.sets(test === K.JLtReal ? K.LtReal : K.LeReal, a, b);
    if (test === K.JEqReal || test === K.JNeReal) return this.sets(test === K.JEqReal ? K.EqReal : K.NeReal, a, b);
    if (test === K.JSame || test === K.JOther) return this.sets(test === K.JSame ? K.Same : K.Other, a, b);
    if (test === K.JNLtReal || test === K.JNLeReal) return this.range(this.compute(K.Xor, Rep.Bool, this.sets(test === K.JNLtReal ? K.LtReal : K.LeReal, a, b), this.constant(1)), 0, 1);
    if (test === K.JAnd || test === K.JNotAnd) return this.sets(test === K.JAnd ? K.Ne : K.Eq, this.compute(K.And, Rep.Int, a, b), this.constant(0));
    return 0;
  }

  /** What one of the instructions from `JTrue` to `JNeNull` is going to find: 1 if it jumps, 0 if not, or else -1. */
  foreseen(op: Op, n: i32): int {
    const [kinds, isNothing] = [this.kinds(n), (this.kinds(n) & ~Seen.Nullish) === 0];
    const isOdd = E.documentAll.exists && (kinds & (Seen.Loose | Seen.OtherObject)) !== 0;
    let holds = -1;
    if (op >= Op.JUndefined && op <= Op.JNotUndefined) holds = kinds === Seen.Undefined ? 1 : (kinds & Seen.Undefined) === 0 ? 0 : -1;
    else if (op > Op.JFalse) holds = isNothing ? 1 : (kinds & Seen.Nullish) === 0 && !(isOdd && op >= Op.JEqNull) ? 0 : -1;
    else if (g.isConstant(n)) holds = E.toBoolean(g.constantIn(n)) ? 1 : 0;
    else if (isNothing || (kinds & ~Seen.Object) === 0) holds = isNothing ? 0 : isOdd ? -1 : 1;
    else if (g.rep[n] === Rep.Int && (this.lowest(n) > 0 || this.lowest(n) === this.highest(n))) holds = this.lowest(n) === 0 ? 0 : 1;
    else if (this.recall(Fact.Truth, n, 0, 0) !== 0) holds = this.found(this.recall(Fact.Truth, n, 0, 0)) & 1;
    return holds < 0 ? -1 : holds ^ ((op - Op.JTrue) & 1);
  }

  /** Where two short ways meet, if they have become one. Else 0. */
  spliced(target: u32, next: u32): u32 {
    const f = this.frame, ops = f.code.ops, test = this.test, [r, after] = [ops[next + 1], next + sizeAt(f.code, next)];
    if (target < after || this.isUnsettled || test > K.JOther || test === K.JBelow || test === K.JNotBelow || (test >= K.JLtLong && test <= K.JNeLong)) return 0;
    const isAlone = target === after, end = (isAlone ? target : target + sizeAt(f.code, target)) >>> 0;
    if (!isAlone && (E.opAt(f.code, after) !== Op.Jump || target !== after + sizeAt(f.code, after) || wide(ops, after + 1) !== end || ops[target + 1] !== r)) return 0;
    const op = E.opAt(f.code, next), moves = op === Op.Inc || op === Op.Dec || op === Op.AddI || op === Op.SubI;
    if (!moves && op !== Op.Mov && op !== Op.LoadI && op !== Op.LoadK && op !== Op.LoadTrue && op !== Op.LoadFalse) return 0;
    if ((f.tested !== null && E.opAt(f.code, end) === Op.Return) || r >= f.code.registers || f.course.terrain.wants(Wanted.Place, end, r)) return 0;
    const [otherwise, kept] = [this.loadedAt(next), isAlone ? f.values[r] : this.loadedAt(target)];
    const it = otherwise !== 0 ? this.chosen(kept, otherwise, isAlone) : this.turnedUnless(next, kept) || (isAlone ? this.movedUnless(next) : 0);
    if (it !== 0) this.put(r, it);
    return it === 0 ? 0 : end;
  }

  /** What an instruction puts into its register, if that takes nothing. Else 0. */
  private loadedAt(pc: int): i32 {
    const code = this.frame.code, [op, it] = [E.opAt(code, pc), code.ops[pc + 2]];
    if (op === Op.LoadTrue || op === Op.LoadFalse) return this.constant(op === Op.LoadTrue);
    if (op === Op.LoadK) return heldAsInt32(code.constants[it]) ? this.constant(code.constants[it]) : 0;
    return op === Op.LoadI ? this.constant((it << 16) >> 16) : op === Op.Mov ? this.frame.values[it] : 0;
  }

  /** `by` if the test holds, else 0 */
  private times(by: int): i32 {
    const count = this.asCount(this.outcome());
    return by === 1 ? count : this.range(this.compute(K.MulWrap, Rep.Int, count, this.constant(by)), Math.min(by, 0), Math.max(by, 0));
  }

  /** The first if the test holds, else the second. 0 if that takes a branch. */
  private chosen(x: i32, y: i32, replaces: boolean): i32 {
    if (x <= 0 || y <= 0 || g.rep[x] === Rep.Value || g.rep[y] === Rep.Value) return 0;
    const [test, a, b] = [this.test, this.left, this.right];
    if (g.isConstant(x) && g.isConstant(y) && g.rep[x] === g.rep[y] && (g.rep[x] === Rep.Int || g.rep[x] === Rep.Bool)) {
      const [p, q] = [g.low[x], g.low[y]];
      if (p === q || Math.abs(p - q) > MOST) return 0;
      if (p < q) this.turn();
      if (g.rep[x] === Rep.Bool) return this.outcome();
      const more = this.times(Math.abs(p - q));
      return Math.min(p, q) === 0 ? more : this.sum(true, more, p < q ? x : y, 0, 0);
    }
    const isSame = (n: i32, it: i32): boolean => n === it || (g.isConstant(n) && g.isConstant(it) && g.rep[n] !== Rep.Bool && Object.is(g.numberOf(n), g.numberOf(it)));
    const isInOrder = isSame(x, a) && isSame(y, b);
    if ((!isInOrder && !(isSame(x, b) && isSame(y, a))) || (replaces && g.op[this.origin(x)] === N.Phi)) return 0;
    if (test <= K.JGt && g.rep[x] === Rep.Int && g.rep[y] === Rep.Int) {
      const isLeast = (test === K.JLt || test === K.JLe) === isInOrder, pick = (p: int, q: int): int => (isLeast ? Math.min(p, q) : Math.max(p, q));
      return this.range(this.compute(isLeast ? K.Min : K.Max, Rep.Int, g.isConstant(a) ? b : a, g.isConstant(a) ? a : b), pick(g.low[a], g.low[b]), pick(g.high[a], g.high[b]));
    }
    if ((test !== K.JLtReal && test !== K.JNLtReal) || [x, y].some(n => g.rep[n] !== Rep.Real && !g.isConstant(n))) return 0;
    return isInOrder === (test === K.JLtReal) ? this.compute(K.Lesser, Rep.Real, a, b) : this.compute(K.Greater, Rep.Real, b, a);
  }

  /** Of a number that changes its sign if it is below zero. 0 if it is none. */
  private turnedUnless(pc: u32, x: i32): i32 {
    const [code, test, a, b] = [this.frame.code, this.test, this.left, this.right];
    if (x <= 0 || E.opAt(code, pc) !== Op.Neg || this.frame.values[code.ops[pc + 2]] !== x || a !== x || !g.isConstant(b) || g.numberOf(b) !== 0) return 0;
    if (test === K.JNLtReal && g.rep[x] === Rep.Real) return this.compute(K.Greater, Rep.Real, this.compute(K.NegReal, Rep.Real, x), x);
    if (test !== K.JGe || g.rep[x] !== Rep.Int || this.has(Why.Overflow)) return 0;
    return this.range(this.compute(K.Abs, Rep.Int, x, 0, Heap.Nothing, Why.Overflow), 0, MOST);
  }

  /** Of a counter that moves unless the test holds. 0 if it is none. */
  private movedUnless(pc: u32): i32 {
    const code = this.frame.code, [op, r] = [E.opAt(code, pc), code.ops[pc + 1]], hasNumber = op === Op.AddI || op === Op.SubI;
    if (hasNumber ? code.ops[pc + 2] !== r : op !== Op.Inc && op !== Op.Dec) return 0;
    const [old, by] = [this.frame.values[r], hasNumber ? (code.ops[pc + 3] << 16) >> 16 : 1];
    if (old <= 0 || (g.rep[old] !== Rep.Int && g.rep[old] !== Rep.Long) || old === this.left || old === this.right || by === 0) return 0;
    if (this.has(Why.Overflow) || this.has(Why.Bounds)) return 0;
    this.turn();
    const step = this.times(by);
    this.moveOn(pc);
    return this.sum(op === Op.AddI || op === Op.Inc, old, step, 0, 0);
  }

  private sets(op: K, a: i32, b: i32): i32 {
    return this.range(this.compute(op, Rep.Bool, a, b), 0, 1);
  }
}

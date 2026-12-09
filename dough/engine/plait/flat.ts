"use dough";
"use on demand";
// Choices between values in place of choices between short ways, where the processor would often guess wrong.
import { whole } from "./brief.ts";
import { K, Type } from "./cases.ts";
import { bare, branches, g, givesUp, Heap, long, N, Outlook, Rep, writes } from "./graph.ts";

const MOST_WASTED = 7;
const TOO_DEAR = 100;

const isSum = (op: int): boolean => op === K.Add || op === K.Sub;
const isAmong = (op: int, first: K, last: K): boolean => op >= first && op <= last;
const isPlain = (op: int): boolean =>
  isAmong(op, K.OfInt, K.RealToBits) || isAmong(op, K.AddWrap, K.FloorAsInt) || isAmong(op, K.Lt, K.EqAsReal) || op === K.Move;
const STIRRING: int[] = [K.Mul, K.MulAnySign, K.MulWrap, K.MulLong, K.MulReal, K.Xor, K.Rotated, K.Shl];
const isWhole = (n: i32, v: int): boolean => g.isConstant(n) && g.rep[n] === Rep.Int && g.low[n] === v;
const isNought = (n: i32): boolean => isWhole(n, 0) || (g.isConstant(n) && g.unit[8 * n] === K.ZeroReal);
const isBit = (n: i32): boolean => g.rep[n] === Rep.Bool || (g.op[n] === K.And && isWhole(g.input[4 * n + 2], 1));
const spoolOf = (n: i32): int => (g.rep[n] === Rep.Uint || g.rep[n] === Rep.Bool ? Rep.Int : g.rep[n]);
const isSame = (a: i32, b: i32): boolean => a === b || (isNought(a) && isNought(b) && g.rep[a] === g.rep[b]);

function givenTo(phi: i32): i32[] {
  const [phis, given, all] = [g.phis[g.block[phi]], g.given[g.block[phi]], [] as i32[]];
  for (let k = phis.indexOf(phi); k < given.length; k += phis.length) all.push(given[k]);
  return all;
}

const sourcesOf = (n: i32): i32[] => (g.op[n] === N.Phi ? givenTo(n) : [g.input[4 * n + 1], g.input[4 * n + 2], g.input[4 * n + 3]]);
const isComputed = (op: int): boolean => isPlain(op) || isAmong(op, K.Add, K.Abs) || isAmong(op, K.AsInt, K.LongAsInt);

/** It follows from counters alone. */
function isForeseen(n: i32, head: i32, isStirred: boolean, seen: Set<i32>): boolean {
  const op = g.op[n];
  if (n <= 0 || g.block[n] < head) return true;
  if (seen.has(n)) return op !== N.Phi || !isStirred;
  seen.add(n);
  if (seen.size > 40 || (op !== N.Phi && !isComputed(op))) return false;
  return sourcesOf(n).every(it => isForeseen(it, head, op !== N.Phi && (isStirred || STIRRING.includes(op)), seen));
}

/** Within one round */
function comesFrom(n: i32, origin: i32, head: i32, seen: Set<i32>): boolean {
  if (n === origin) return true;
  if (n <= 0 || g.block[n] < head || seen.has(n) || seen.size > 40) return false;
  if (g.op[n] === N.Phi && g.loop[g.block[n]] === g.block[n]) return false;
  seen.add(n);
  return sourcesOf(n).some(it => comesFrom(it, origin, head, seen));
}

function bared(n: i32): i32 {
  return g.op[n] === K.Move || g.op[n] === K.IntToReal ? bared(g.input[4 * n + 1]) : n;
}

class Fork {
  /** By way: its blocks, and 1 if it is taken, else 0. The first is taken if the test holds. */
  private readonly ways: Gc<Gc<i32[]>[]> = [[], []];
  private readonly bits: Gc<i32[]> = [0, 0];
  private mark: i32 = 0;
  private at: i32 = 0;
  private join: i32 = 0;
  /** It keeps the greater or the lesser of what it compares, few times in a row. */
  private keepsBest = false;
  private test: int = 0;
  private a: i32 = 0;
  private b: i32 = 0;

  private goDown(from: i32, blocks: Gc<i32[]>): i32 {
    let b = from;
    for (blocks.length = 0; g.from[b].length === 1 && g.phis[b].length === 0 && g.op[g.last[b]] === N.Goto; b = g.ways[b][0]) {
      if (g.isAside[b] || g.loop[b] !== g.loop[this.at] || blocks.push(b) > 12) return -1;
    }
    return blocks.length === 0 ? -1 : b;
  }

  private turnsSign(n: i32, way: int): boolean {
    return g.op[n] === K.Neg && way === 0 && this.test === K.JLt && g.input[4 * n + 1] === this.a && isNought(this.b);
  }

  private priceOf(n: i32, way: int): int {
    const op = g.op[n];
    if (op === N.Goto || op === K.Move) return 0;
    if (g.rescue[n] !== 0) return TOO_DEAR;
    if (this.turnsSign(n, way) || (op === K.NegReal && g.input[4 * n + 1] === this.a && isNought(this.b))) return 0;
    if (isSum(op) || op === K.IsExact || op === K.IsExactIf) return 2;
    if (!isPlain(op) || g.exit[n] !== 0 || givesUp[op] + branches[op] + long[op] + bare[op] !== 0) return TOO_DEAR;
    return op === K.DivReal || op === K.Sqrt ? 4 : op === K.OfReal || op === K.Round || op === K.Clamp ? 3 : 1;
  }

  private mayBeRare(): boolean {
    const [test, a, b] = [this.test, this.a, this.b], other = g.op[bared(g.isConstant(a) ? b : a)];
    if ((test !== K.JEq && test !== K.JEqReal) || !(g.isConstant(a) || g.isConstant(b))) return false;
    return other !== K.And && other !== K.Mod && other !== K.SubWrap && other !== K.SubReal;
  }

  /** The next test has to wait for the choice. */
  private isAwaited(phi: i32): boolean {
    const head = g.loop[this.at], from = (n: i32, origin: i32): boolean => comesFrom(n, origin, head, new Set<i32>());
    return g.phis[head].some(it => (from(this.a, it) || from(this.b, it)) && (it === phi || givenTo(it).some(back => from(back, phi))));
  }

  private priceOfChoice(phi: i32, x: i32, y: i32): int {
    if (x === y) return 0;
    if ([x, y].some(n => n <= 0 || g.op[n] > N.Given || spoolOf(n) !== spoolOf(phi))) return TOO_DEAR;
    if (g.rep[phi] === Rep.Part || (g.rep[phi] === Rep.Value && g.type[phi] !== Type.Value)) return TOO_DEAR;
    const isTested = (n: i32): boolean => bared(n) === bared(this.a) || bared(n) === bared(this.b);
    const isBest = isTested(x) && isTested(y) && [x, y].some(n => g.op[bared(n)] === N.Phi);
    if ((g.isFloat(phi) || isBest) && !this.keepsBest && this.isAwaited(phi)) return TOO_DEAR;
    const isOrder = this.test === (g.isFloat(phi) ? K.JLtReal : K.JLt) || (this.test === K.JLe && g.rep[phi] === Rep.Int);
    if (isOrder && ((isSame(x, this.a) && isSame(y, this.b)) || (isSame(x, this.b) && isSame(y, this.a)))) return 0;
    if (y === this.a && (this.turnsSign(x, 0) || (g.op[x] === K.NegReal && this.test === K.JLtReal && this.priceOf(x, 0) === 0))) return 0;
    return g.isFloat(phi) ? 2 : 1;
  }

  private givenBy(way: int, k: int): i32 {
    return g.given[this.join][g.from[this.join].indexOf(this.ways[way].at(-1)!) * g.phis[this.join].length + k];
  }

  isWorthIt(at: i32): boolean {
    const [n, head] = [g.last[at], g.loop[at]], op = g.op[n];
    if (head < 0 || g.isAside[at] || !isAmong(op, K.JLt, K.JNeReal)) return false;
    if (isAmong(op, K.JBelow, K.JNotBelow) || isAmong(op, K.JLtLong, K.JNeLong)) return false;
    const isTurned = ((op - K.JLt) & 1) !== 0;
    [this.at, this.test, this.a, this.b] = [at, isTurned ? op - 1 : op, g.input[4 * n], g.input[4 * n + 1]];
    const join = (this.join = this.goDown(g.ways[at][isTurned ? 1 : 0], this.ways[0]));
    if (join < 0 || join !== this.goDown(g.ways[at][isTurned ? 0 : 1], this.ways[1])) return false;
    if (join !== head && (join < at || g.loop[join] === join)) return false;
    const isEither = (phi: i32, k: int): boolean => g.isFloat(phi) && [0, 1].every(way => this.givenBy(way, k) === this.a || this.givenBy(way, k) === this.b);
    this.keepsBest = g.unit[8 * n] === Outlook.IsBrief && g.phis[join].some(isEither);
    const most = g.unit[8 * n] === Outlook.IsChance || this.keepsBest ? MOST_WASTED : 0;
    let price = 0;
    for (const way of [0, 1]) {
      for (const b of this.ways[way]) for (let it = g.first[b]; it !== 0; it = g.next[it]) price += this.priceOf(it, way);
    }
    if (price > most || this.mayBeRare()) return false;
    const seen = new Set<i32>();
    if (isForeseen(this.a, head, false, seen) && isForeseen(this.b, head, false, seen)) return false;
    for (const [k, phi] of g.phis[join].entries()) price += this.priceOfChoice(phi, this.givenBy(0, k), this.givenBy(1, k));
    return price <= most;
  }

  private make(op: K, rep: Rep, b: i32, c: i32 = 0, d: i32 = 0): i32 {
    const n = g.make(op, rep, writes[op], 0, b, c, d);
    [g.heap[n], g.code[n], g.pc[n]] = [Heap.Nothing + 2, g.code[g.last[this.at]], g.pc[g.last[this.at]]];
    return n;
  }

  private atEndOf(b: i32, n: i32): i32 {
    g.insert(b, n);
    return n;
  }

  private bit(way: int): i32 {
    if (this.bits[way] !== 0) return this.bits[way];
    const [test, a, b] = [this.test, this.a, this.b];
    const of = (op: K, x: i32, y: i32): i32 => this.atEndOf(this.at, this.make(op, Rep.Bool, x, y));
    if (test === K.JLt) this.bits[way] = way === 0 ? of(K.Lt, a, b) : of(K.Le, b, a);
    else if (test === K.JLe) this.bits[way] = way === 0 ? of(K.Le, a, b) : of(K.Lt, b, a);
    else if (test === K.JEq) this.bits[way] = of(way === 0 ? K.Eq : K.Ne, a, b);
    else if (test === K.JNought) this.bits[way] = way === 1 && isBit(a) ? a : of(way === 0 ? K.Eq : K.Ne, a, whole(0));
    else if (way === 1) this.bits[way] = of(K.Xor, this.bit(0), whole(1));
    else this.bits[way] = of(test === K.JLtReal ? K.LtReal : test === K.JLeReal ? K.LeReal : K.EqReal, a, b);
    return this.bits[way];
  }

  /** The same as a float, for the first way */
  private marked(): i32 {
    const [test, a, b] = [this.test, this.a, this.b];
    const op = test === K.JLtReal ? K.LtAsReal : test === K.JLeReal ? K.LeAsReal : K.EqAsReal;
    this.mark ||= this.atEndOf(this.at, test >= K.JLtReal ? this.make(op, Rep.Real, a, b) : this.make(K.IntToReal, Rep.Real, this.bit(0)));
    return this.mark;
  }

  /** `x` if `way` is taken, else `y` */
  private picked(op: K, rep: Rep, way: int, x: i32, y: i32): i32 {
    if (this.test === K.JNought) return way === 1 ? this.make(op, rep, this.a, x, y) : this.make(op, rep, this.a, y, x);
    const isOther = this.bits[way] === 0 && (this.bits[1 - way] !== 0 || (way === 1 && this.test >= K.JLtReal));
    return isOther ? this.make(op, rep, this.bit(1 - way), y, x) : this.make(op, rep, this.bit(way), x, y);
  }

  /** Off its way it adds nothing, so that it only gives up on it. */
  private disarm(b: i32, way: int): void {
    for (let n = g.first[b], before = 0; n !== 0; before = n, n = g.next[n]) {
      const [op, first, second] = [g.op[n], g.input[4 * n + 1], g.input[4 * n + 2]];
      if (op === K.Add && g.op[first] !== N.Phi && g.op[second] === N.Phi) [g.input[4 * n + 1], g.input[4 * n + 2]] = [second, first];
      if (this.turnsSign(n, way)) g.op[n] = K.Abs;
      if (op === K.IsExact) [g.op[n], g.input[4 * n + 1]] = [K.IsExactIf, this.bit(way)];
      if (op === K.IsExactIf) g.input[4 * n + 1] = this.ahead(b, before, n, this.make(K.And, Rep.Int, g.input[4 * n + 1], this.bit(way)));
      if (!isSum(op)) continue;
      const by = g.input[4 * n + 2];
      if (isWhole(by, 1)) g.input[4 * n + 2] = this.bit(way);
      else g.input[4 * n + 2] = this.ahead(b, before, n, this.picked(K.PickInt, Rep.Int, way, by, whole(0)));
    }
  }

  private ahead(b: i32, before: i32, n: i32, it: i32): i32 {
    [g.block[it], g.next[it]] = [b, n];
    if (before === 0) g.first[b] = it;
    else g.next[before] = it;
    return it;
  }

  private isDisarmed(n: i32, from: i32, way: int): boolean {
    return (isSum(g.op[n]) || g.op[n] === K.Abs) && g.input[4 * n + 1] === from && this.ways[way].includes(g.block[n]);
  }

  private chosen(phi: i32, x: i32, y: i32, last: i32): i32 {
    if (x === y || this.isDisarmed(x, y, 0)) return x;
    if (this.isDisarmed(y, x, 1)) return y;
    const [test, a, b, rep] = [this.test, this.a, this.b, g.rep[phi] as Rep];
    const [isInOrder, isReversed] = [isSame(x, a) && isSame(y, b), isSame(x, b) && isSame(y, a)];
    const put = (n: i32): i32 => this.atEndOf(last, n);
    if (rep === Rep.Int && (test === K.JLt || test === K.JLe) && (isInOrder || isReversed)) {
      return put(this.make(isInOrder ? K.Min : K.Max, rep, g.isConstant(a) ? b : a, g.isConstant(a) ? a : b));
    }
    if (test === K.JLtReal && rep === Rep.Real) {
      if (isInOrder || isReversed) return put(isInOrder ? this.make(K.Lesser, rep, a, b) : this.make(K.Greater, rep, b, a));
      if (g.op[x] === K.NegReal && g.input[4 * x + 1] === a && y === a && isNought(b)) return put(this.make(K.Greater, rep, x, y));
    }
    for (let way = 0; way < 2 && test >= K.JLtReal && rep === Rep.Real; way++) {
      const [sum, from] = way === 0 ? [x, y] : [y, x];
      const [op, first, second] = [g.op[sum], g.input[4 * sum + 1], g.input[4 * sum + 2]];
      if (op === K.AddReal ? first !== from && second !== from : op !== K.SubReal || first !== from) continue;
      const by = op === K.SubReal ? put(this.make(K.NegReal, rep, second)) : first === from ? second : first;
      return put(this.make(K.AddReal, rep, from, put(this.make(K.IfLtReal + test - K.JLtReal + way, rep, a, b, by))));
    }
    if (rep === Rep.Real) return put(this.make(K.PickReal, rep, this.marked(), x, y));
    return put(this.picked(rep === Rep.Value ? K.PickValue : rep === Rep.Long ? K.PickLong : K.PickInt, rep, 0, x, y));
  }

  /** Both ways are gone, one block after the other. */
  close(): void {
    const [at, join] = [this.at, this.join], all = [...this.ways[0], ...this.ways[1]].sort((p, q) => p - q), last = all.at(-1)!;
    this.bits[0] = this.bits[1] = this.mark = 0;
    if (this.test === K.JAnd) {
      [this.test, this.a, this.b] = [K.JNought, this.atEndOf(at, this.make(K.And, Rep.Int, this.a, this.b)), 0];
      this.ways.reverse();
    }
    for (const way of [0, 1]) for (const b of this.ways[way]) this.disarm(b, way);
    const phis = g.phis[join], values = phis.map((phi, k) => this.chosen(phi, this.givenBy(0, k), this.givenBy(1, k), last));
    const [stays, goes] = [g.from[join].indexOf(last), g.from[join].indexOf(this.ways[this.ways[0].includes(last) ? 1 : 0].at(-1)!)];
    for (const [k, it] of values.entries()) g.given[join][stays * phis.length + k] = it;
    if (phis.length > 0) g.given[join].splice(goes * phis.length, phis.length);
    g.from[join].splice(goes, 1);
    g.op[g.last[at]] = N.Goto;
    g.input.fill(0, 4 * g.last[at], 4 * g.last[at] + 4);
    g.ways[at].length = 1;
    let before = at;
    for (const b of all) [g.ways[before][0], g.from[b][0], g.above[b], before] = [b, before, before, b];
    if (g.from[join].length > 1) return;
    g.above[join] = last;
    for (const [k, phi] of phis.entries()) {
      [g.op[phi], g.input[4 * phi + 1], g.heap[phi]] = [K.Move, values[k], Heap.Nothing + 2];
      this.ahead(join, 0, g.first[join], phi);
    }
    g.phis[join] = [];
    g.given[join] = [];
  }
}

const fork = new Fork();

/** Whether there has been anything to do. */
export function flatten(): boolean {
  let count = 0;
  for (let b = g.blocks - 1; b > 0; b--) if (fork.isWorthIt(b)) fork.close(), count++;
  return count > 0;
}

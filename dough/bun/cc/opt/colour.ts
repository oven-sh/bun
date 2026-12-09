// Which register a value should have for each stretch that it spends in one. What hardly ever runs has no say.
import { Base, bit, Form, frequencyOf, How, M, Machine, MBlock, Mf, R } from "./machine.ts";
import type { Residence } from "./spill.ts";

/** How much more it counts what is lost by choosing late than how often a value is used. */
const URGENCY = 4;

export class Hints {
  /** By operand that is a result. */
  readonly ofResult: Int32Array;
  /** By block, beside what is in registers at its start. */
  readonly atEntry: i32[][];
  /** At `symbol` of an eviction: how many begin anew, then values and stretches in turns. */
  readonly renewed: i32[] = [0];
  /** By stretch. */
  colour: Int8Array = new Int8Array(0);
  /** By value: a register in which something wants it, or -1. */
  readonly wish: Int8Array;

  constructor(m: Machine) {
    this.ofResult = new Int32Array(m.value.length);
    this.atEntry = m.blocks.map((): i32[] => []);
    this.wish = new Int8Array(m.kind.length);
    this.wish.fill(-1);
  }
}

/** Pairs of numbers, by the first. */
class Table {
  readonly start: Int32Array;
  readonly other: Int32Array;
  readonly pair: Int32Array;

  constructor(size: int, one: i32[], other: i32[]) {
    this.start = new Int32Array(size + 2);
    this.other = new Int32Array(one.length * 2);
    this.pair = new Int32Array(one.length * 2);
    for (let k = 0; k < one.length; k++) {
      this.start[one[k] + 2]++;
      this.start[other[k] + 2]++;
    }
    for (let k = 2; k < size + 2; k++) this.start[k] += this.start[k - 1];
    for (let k = 0; k < one.length; k++) {
      this.pair[this.start[one[k] + 1]] = this.pair[this.start[other[k] + 1] + (one[k] === other[k] ? 1 : 0)] = k;
      this.other[this.start[one[k] + 1]++] = other[k];
      this.other[this.start[other[k] + 1]++] = one[k];
    }
  }
}

class Painter {
  readonly hints: Hints;
  // By stretch.
  private readonly owner: i32[] = [0];
  private readonly same: i32[] = [0];
  private readonly barred: u32[] = [0];
  private readonly weight: number[] = [0];
  private readonly isLong: boolean[] = [false];
  /** Where the prices of the registers ahead of `R.X16` begin, or zero. */
  private readonly pricesAt: i32[] = [0];
  private readonly prices: number[] = [0];
  /** Of each register from `R.X16` on. */
  private readonly priceAbove: number[] = [0];
  /** For the two that need a distance as the base of an address, which makes `lea` take two steps. */
  private readonly priceOfDistance: number[] = [0];
  // Stretches that overlap, and those that had better have the same register.
  private readonly clashA: i32[] = [];
  private readonly clashB: i32[] = [];
  private readonly likeA: i32[] = [];
  private readonly likeB: i32[] = [];
  private readonly likeBy: number[] = [];
  private readonly atExit: i32[][];
  // While a block is walked.
  private readonly held: i32[][] = [[], []];
  private readonly now: Int32Array;
  private readonly stamp: Int32Array;
  private clock = 0;
  private keptNow: u32 = 0;
  /** What can had better leave the low vector registers to others. */
  private isCrowded = false;
  private frequency: number = 0.0;
  // How many numbers there are for integers, and for vectors ahead of `R.X16`.
  private readonly width: int;
  private readonly low: int;

  constructor(
    private readonly m: Machine,
    private readonly where: Residence,
  ) {
    this.hints = new Hints(m);
    this.width = m.file.firstVector;
    this.low = R.X16 - this.width;
    this.isCrowded = m.isArm64 && m.hasUpper;
    this.atExit = m.blocks.map((): i32[] => []);
    this.now = new Int32Array(m.kind.length);
    this.stamp = new Int32Array(m.kind.length);
  }

  private find(p: i32): i32 {
    while (this.same[p] !== p) p = this.same[p] = this.same[this.same[p]];
    return p;
  }

  private charge(p: i32, r: int, by: number): void {
    if (this.pricesAt[p] === 0) {
      this.pricesAt[p] = this.prices.length;
      for (let k = 0; k < this.width; k++) this.prices.push(0);
    }
    this.prices[this.pricesAt[p] + (r < this.width ? r : r - this.width)] += by;
  }

  private chargeAll(p: i32, registers: u32, by: number): void {
    for (let left = registers; left !== 0; left = (left & (left - 1)) >>> 0) this.charge(p, 31 - Math.clz32(left & -left), by);
  }

  private like(a: i32, b: i32, by: number): void {
    if (a === 0 || b === 0) return;
    this.likeA.push(a);
    this.likeB.push(b);
    this.likeBy.push(by);
  }

  /** What the caller gets back has its register, and no stretch. */
  private begin(v: i32): i32 {
    const [c, kept] = [this.m.kind[v] & 1, this.m.kept[v]];
    if (kept >= 0) {
      this.keptNow = (this.keptNow | bit(kept)) >>> 0;
      for (const p of this.held[c]) this.barred[p] = (this.barred[p] | bit(kept)) >>> 0;
      return (this.now[v] = 0);
    }
    const p = this.owner.push(v) - 1;
    this.same.push(p);
    this.barred.push(this.keptNow);
    this.weight.push(0);
    this.isLong.push(false);
    this.pricesAt.push(0);
    this.priceAbove.push(0);
    this.priceOfDistance.push(0);
    for (const q of this.held[c]) {
      this.clashA.push(p);
      this.clashB.push(q);
    }
    this.held[c].push(p);
    return (this.now[v] = p);
  }

  private finish(v: i32): void {
    const [c, p] = [this.m.kind[v] & 1, this.now[v]];
    if (this.m.kept[v] >= 0) this.keptNow = (this.keptNow & ~bit(this.m.kept[v])) >>> 0;
    if (p === 0) return;
    this.held[c][this.held[c].indexOf(p)] = this.held[c][this.held[c].length - 1];
    this.held[c].pop();
    this.now[v] = 0;
  }

  /** `now` has what is in registers at the end of the block, where `stamp` says so. */
  private recall(from: MBlock): void {
    this.clock++;
    this.where.exit[from.index].forEach((it, k) => {
      this.stamp[it >> 1] = this.clock;
      this.now[it >> 1] = this.atExit[from.index][k];
    });
  }

  private connect(from: MBlock, to: MBlock, among: int): void {
    const entersLoop = to.of.headsLoop && from.index < to.index;
    const often = frequencyOf(from, to);
    this.recall(from);
    const entry = this.hints.atEntry[to.index];
    const first = to.params.length === 0 ? -1 : to.params[0];
    this.where.entry[to.index].forEach((it, k) => {
      const param = (it >> 1) - first;
      const isParam = first >= 0 && param >= 0 && param < to.params.length;
      const v = isParam ? to.brought[among][param] : it >> 1;
      if (this.stamp[v] !== this.clock || entry[k] === 0 || this.now[v] === 0) return;
      if (isParam || entersLoop) this.like(this.now[v], entry[k], often * 1.5);
      else this.same[this.find(this.now[v])] = this.find(entry[k]);
    });
    for (const it of this.where.exit[from.index]) this.now[it >> 1] = 0;
  }

  private follow(b: MBlock): void {
    const from = b.pred[0].index;
    let at = 0;
    this.keptNow = 0;
    this.hints.atEntry[b.index] = this.where.entry[b.index].map((it): i32 => {
      while (this.where.exit[from][at] !== it) at++;
      const [v, p] = [it >> 1, this.atExit[from][at]];
      if (p === 0) this.keptNow = (this.keptNow | bit(this.m.kept[v])) >>> 0;
      else this.held[this.m.kind[v] & 1].push(p);
      this.isLong[p] = true;
      return (this.now[v] = p);
    });
  }

  private enter(b: MBlock): void {
    if (b.follows && !b.pred[0].isCold) return this.follow(b);
    let first: MBlock | null = null;
    for (const from of b.of.headsLoop ? [] : b.pred)
      if (from.index < b.index && !from.isCold && (first === null || from.frequency > first.frequency)) first = from;
    this.clock++;
    if (first !== null) this.recall(first);
    const entry: i32[] = this.where.entry[b.index].map((it): i32 =>
      this.stamp[it >> 1] === this.clock && !b.params.includes(it >> 1) ? this.now[it >> 1] : 0,
    );
    if (first !== null) for (const it of this.where.exit[first.index]) this.now[it >> 1] = 0;
    this.keptNow = 0;
    for (const p of entry) if (p !== 0) this.held[this.m.kind[this.owner[p]] & 1].push(p);
    this.where.entry[b.index].forEach((it, k) => void (entry[k] === 0 && (entry[k] = this.begin(it >> 1))));
    for (const p of entry) this.isLong[p] = true;
    this.hints.atEntry[b.index] = entry.slice();
    b.pred.forEach((from, k) => void (from.index < b.index && !from.isCold && this.connect(from, b, k)));
    this.where.entry[b.index].forEach((it, k) => void (this.now[it >> 1] = this.hints.atEntry[b.index][k]));
  }

  /** A register has become free that calls leave alone, so from here on values may be better off elsewhere. */
  private renew(marker: M): void {
    const old = this.held[0].slice();
    this.held[0].length = 0;
    marker.symbol = this.hints.renewed.length;
    this.hints.renewed.push(old.length);
    for (const p of old) {
      const again = this.begin(this.owner[p]);
      this.isLong[again] = true;
      this.like(p, again, this.frequency);
      this.hints.renewed.push(this.owner[p], again);
    }
  }

  private constrain(it: M): void {
    const m = this.m;
    let [taken, wanted] = [it.clobbers, 0];
    for (let n = it.at; n < it.at + it.count; n++) {
      if ((m.how[n] & How.Fixed) === 0) continue;
      if (n < it.at + it.defs) taken = (taken | bit(m.how[n] & 31)) >>> 0;
      else wanted = (wanted | bit(m.how[n] & 31)) >>> 0;
    }
    if ((taken | wanted) === 0) return;
    this.clock++;
    for (let n = it.at + it.defs; n < it.at + it.count; n++) {
      const [p, how] = [this.now[m.value[n]], m.how[n]];
      if (p === 0) continue;
      const mine = m.isVector(m.value[n]) ? m.file.vectors : m.file.integers;
      if ((how & How.Dies) !== 0) this.stamp[m.value[n]] = this.clock;
      if ((how & How.Fixed) === 0) {
        if ((how & How.Dies) !== 0) this.chargeAll(p, (((how & How.Apart) !== 0 ? taken | wanted : wanted) & mine) >>> 0, this.frequency);
      } else if ((how & How.Dies) !== 0) this.charge(p, how & 31, -this.frequency);
      else if ((taken & bit(how & 31)) === 0) this.charge(p, how & 31, -3 * this.frequency);
    }
    for (const c of [0, 1]) {
      const registers = ((taken | wanted) & (c === 0 ? m.file.integers : m.file.vectors)) >>> 0;
      if (registers !== 0)
        for (const p of this.held[c]) if (this.stamp[this.owner[p]] !== this.clock) this.chargeAll(p, registers, 2 * this.frequency);
    }
  }

  private chargeAbove(it: M, from: int, to: int): void {
    const by = (it.fl & Mf.StaysLow) !== 0 ? this.frequency : 0;
    this.isCrowded ||= this.held[1].length > 14;
    for (let n = from; n < to; n++) this.priceAbove[this.now[this.m.value[n]]] += (this.m.how[n] & How.Dies) !== 0 ? by : 2 * by;
    if (it.form === Form.Call) for (const p of this.held[1]) this.priceAbove[p] += this.frequency;
  }

  private step(it: M, next: M): void {
    const m = this.m;
    if (it.form === Form.Evict) {
      const v = m.value[it.at];
      if ((it.x & 2) === 0) this.finish(v);
      if (m.kept[v] >= 0 && !(next.form === Form.Evict && m.kept[m.value[next.at]] >= 0)) this.renew(it);
      return;
    }
    this.constrain(it);
    const first = it.at + it.defs;
    if (m.hasUpper) this.chargeAbove(it, first, it.at + it.count);
    if (it.form === Form.Lea && it.disp === 0 && it.shift > 0 && it.base === Base.Register && it.baseAt >= 0)
      this.priceOfDistance[this.now[m.value[it.at + it.baseAt]]] += this.frequency;
    const dying = (n: int): i32 => (n < it.at + it.count && (m.how[n] & How.Dies) !== 0 ? this.now[m.value[n]] : 0);
    const [one, other] = [dying(first), dying(first + 1)];
    for (let n = first; n < it.at + it.count; n++) this.weight[this.now[m.value[n]]] += this.frequency;
    const commutes = (it.fl & Mf.Commutes) !== 0;
    const of = this.hints.ofResult;
    let spares = false;
    for (let n = it.at; n < first; n++) {
      const isTied = (m.how[n] & How.Tied) !== 0;
      const partner = isTied ? dying(it.at + (m.how[n] & 31)) || (commutes ? other : 0) : 0;
      // Without one, the operand is copied ahead of the instruction.
      if ((m.how[n] & How.Apart) !== 0 || (isTied && partner === 0)) of[n] = this.begin(m.value[n]);
      else of[n] = -partner;
      spares ||= partner !== 0 && !commutes;
    }
    const isPartner = (p: i32): boolean => {
      for (let n = it.at; n < first; n++) if (of[n] === -p) return true;
      return false;
    };
    for (let n = first; n < it.at + it.count; n++)
      if ((m.how[n] & (How.Dies | How.Apart)) === How.Dies && (!spares || isPartner(this.now[m.value[n]]))) this.finish(m.value[n]);
    for (let n = it.at; n < first; n++) {
      const known = of[n];
      const p = known > 0 ? known : (of[n] = this.begin(m.value[n]));
      if (p === 0) continue;
      this.weight[p] += this.frequency;
      if ((m.how[n] & How.Fixed) !== 0) this.charge(p, m.how[n] & 31, -this.frequency);
      else if (known < 0) this.like(p, -known, this.frequency);
      if (known === -one && known < 0 && commutes) this.like(p, other, 0.9 * this.frequency);
    }
    if (m.hasUpper) this.chargeAbove(it, it.at, first);
    if (it.form >= Form.Add && it.form <= Form.ShlImm) this.like(of[it.at], one, 0.3 * this.frequency);
    if (it.form === Form.Add) this.like(of[it.at], other, 0.29 * this.frequency);
    for (let n = it.at; n < it.at + it.count; n++) if ((m.how[n] & How.Dies) !== 0) this.finish(m.value[n]);
  }

  private noteWishes(b: MBlock): void {
    const m = this.m;
    for (let k = b.code.length - 1; k >= 0; k--) {
      const it = b.code[k];
      for (let n = it.at + it.defs; n < it.at + it.count; n++)
        if ((m.how[n] & How.Fixed) !== 0) this.hints.wish[m.value[n]] = m.how[n] & 31;
      const tied = it.at + (m.how[it.at] & 31);
      if (it.defs === 1 && (m.how[it.at] & How.Tied) !== 0 && (m.how[tied] & How.Dies) !== 0)
        this.hints.wish[m.value[tied]] = this.hints.wish[m.value[it.at]];
    }
  }

  private walk(): void {
    for (const b of this.m.blocks) {
      if (b.isCold) {
        this.noteWishes(b);
        continue;
      }
      this.frequency = b.frequency;
      this.enter(b);
      for (let k = 0; k < b.code.length; k++) this.step(b.code[k], b.code[Math.min(k + 1, b.code.length - 1)]);
      this.atExit[b.index] = this.where.exit[b.index].map(it => this.now[it >> 1]);
      for (const c of [0, 1]) while (this.held[c].length > 0) this.now[this.owner[this.held[c].pop()!]] = 0;
      b.succ.forEach((to, k) => void (to.index <= b.index && !to.isCold && this.connect(b, to, b.among[k])));
    }
  }

  private absorb(into: i32, p: i32): void {
    this.barred[into] = (this.barred[into] | this.barred[p]) >>> 0;
    this.weight[into] += this.weight[p];
    this.isLong[into] ||= this.isLong[p];
    this.priceAbove[into] += this.priceAbove[p];
    this.priceOfDistance[into] += this.priceOfDistance[p];
    if (this.pricesAt[p] !== 0) for (let r = 0; r < this.width; r++) this.charge(into, r, this.prices[this.pricesAt[p] + r]);
  }

  private allowedFor(p: i32): u32 {
    const all = this.m.usable & ~this.barred[p];
    return this.m.isVector(this.owner[p]) ? ((all >>> this.width) | (this.m.hasUpper ? 0xffff << this.low : 0)) >>> 0 : all & this.m.file.integers;
  }

  private pricedFor(p: i32): int {
    return this.m.isVector(this.owner[p]) ? this.low : this.width;
  }

  private cheapest(a: i32, b: i32): number {
    const allowed = this.allowedFor(a) & this.allowedFor(b);
    const priced = this.pricedFor(a);
    let least = allowed >>> priced === 0 ? Infinity : this.priceAbove[a] + (a === b ? 0 : this.priceAbove[b]);
    for (let r = 0; r < priced; r++) {
      if ((allowed & (1 << r)) === 0) continue;
      least = Math.min(
        least,
        (this.pricesAt[a] === 0 ? 0 : this.prices[this.pricesAt[a] + r]) +
          (this.pricesAt[b] === 0 || a === b ? 0 : this.prices[this.pricesAt[b] + r]),
      );
    }
    return least;
  }

  /** What it loses by a register that does not suit it. */
  private stakeOf(p: i32): number {
    let most: number = 0.0;
    for (let r = 0; r < this.width && this.pricesAt[p] !== 0; r++) most = Math.max(most, this.prices[this.pricesAt[p] + r]);
    return Math.max(most - this.cheapest(p, p), 0);
  }

  glance(): Hints {
    for (const b of this.m.blocks) {
      this.noteWishes(b);
      this.hints.atEntry[b.index] = this.where.entry[b.index].map((): i32 => 0);
    }
    return this.hints;
  }

  run(): Hints {
    this.walk();
    const count = this.owner.length;
    for (let p = 1; p < count; p++) if (this.find(p) !== p) this.absorb(this.find(p), p);
    for (let k = 0; k < this.clashA.length; k++) [this.clashA[k], this.clashB[k]] = [this.find(this.clashA[k]), this.find(this.clashB[k])];
    for (let k = 0; k < this.likeA.length; k++) [this.likeA[k], this.likeB[k]] = [this.find(this.likeA[k]), this.find(this.likeB[k])];
    const colour = this.paint(new Table(count, this.clashA, this.clashB), new Table(count, this.likeA, this.likeB));
    this.hints.colour = new Int8Array(count);
    for (let p = 1; p < count; p++) this.hints.colour[p] = colour[this.find(p)] + (this.m.isVector(this.owner[p]) ? this.width : 0);
    return this.hints;
  }

  private paint(clashes: Table, likes: Table): Int8Array {
    const count = this.owner.length;
    // The members of a group form a ring. A group of several has a stretch of its own for the sums.
    const [group, ring, size] = [new Int32Array(count), new Int32Array(count), new Int32Array(count)];
    const sums = new Int32Array(count);
    for (let p = 1; p < count; p++) {
      group[p] = ring[p] = sums[p] = p;
      size[p] = clashes.start[p + 1] - clashes.start[p] + 1;
    }
    const order = this.likeBy.map((_, k): i32 => k).sort((x, y) => this.likeBy[y] - this.likeBy[x] || x - y);
    for (const k of order) {
      let [a, b] = [group[this.likeA[k]], group[this.likeB[k]]];
      if (a === b) continue;
      if (size[a] > size[b]) [a, b] = [b, a];
      if (this.cheapest(sums[a], sums[b]) > this.cheapest(sums[a], sums[a]) + this.cheapest(sums[b], sums[b]) + this.likeBy[k]) continue;
      let clash = false;
      for (let p = ring[a], isDone = false; !isDone && !clash; isDone = p === a, p = ring[p])
        for (let n = clashes.start[p]; n < clashes.start[p + 1] && !clash; n++) clash = group[clashes.other[n]] === b;
      if (clash) continue;
      if (sums[b] === b) {
        sums[b] = this.owner.push(this.owner[b]) - 1;
        this.barred.push(0);
        this.weight.push(0);
        this.isLong.push(false);
        this.pricesAt.push(0);
        this.priceAbove.push(0);
        this.priceOfDistance.push(0);
        this.absorb(sums[b], b);
      }
      this.absorb(sums[b], sums[a]);
      for (let p = ring[a], isDone = false; !isDone; isDone = p === a, p = ring[p]) group[p] = b;
      [ring[a], ring[b]] = [ring[b], ring[a]];
      size[b] += size[a];
    }
    // By group: the register that it gains by, and how much.
    const [wish, gain] = [new Int8Array(count), new Float64Array(count)];
    // By group: what it loses without a register that calls leave alone. The greatest of those around, in descending order.
    const { preferred, leftAlone } = this.m.file;
    const safe = preferred.filter(r => (leftAlone & bit(r)) !== 0);
    const [need, needs] = [new Float64Array(count), new Float64Array(safe.length)];
    const leaders: i32[] = [];
    for (let p = 1; p < count; p++) {
      if (group[p] !== p || this.same[p] !== p) continue;
      leaders.push(p);
      const at = this.pricesAt[sums[p]];
      if (at !== 0 && !this.m.isVector(this.owner[p])) need[p] = Math.min(this.prices[at + 8], this.prices[at + 9], this.prices[at + 10]);
      for (let r = 0; at !== 0 && r < this.width; r++)
        if (-this.prices[at + r] > gain[p] && (this.allowedFor(sums[p]) & (1 << r)) !== 0) [wish[p], gain[p]] = [r, -this.prices[at + r]];
    }
    const colour = new Int8Array(count);
    colour.fill(-1);
    const price = new Float64Array(32);
    const [above, first] = [this.m.hasUpper ? 16 : 0, this.isCrowded ? this.low : 0];
    const seen = new Int32Array(count);
    let clock = 0;
    let distance: number = 0.0;
    const chargeDistance = (by: number): void => {
      price[R.Bp] += by;
      price[R.Bp + 8] += by;
    };
    /** Adds to the prices, and returns the registers of what overlaps. */
    const lookAround = (p: i32): u32 => {
      let used = 0;
      for (let n = clashes.start[p]; n < clashes.start[p + 1]; n++) {
        const q = clashes.other[n];
        if (colour[q] >= 0) used |= 1 << colour[q];
        else if (seen[group[q]] !== clock) {
          seen[group[q]] = clock;
          price[wish[group[q]]] += gain[group[q]] / 2;
          distance = Math.max(distance, this.priceOfDistance[sums[group[q]]]);
          for (let [k, it] = [0, need[group[q]]]; k < needs.length && it > 0; k++) if (it > needs[k]) [needs[k], it] = [it, needs[k]];
        }
      }
      for (let n = likes.start[p]; n < likes.start[p + 1]; n++)
        if (colour[likes.other[n]] >= 0) price[colour[likes.other[n]]] -= this.likeBy[likes.pair[n]];
      return used >>> 0;
    };
    const best = (p: i32, allowed: u32): int => {
      const isVector = this.m.isVector(this.owner[p]);
      let found = -1;
      chargeDistance(-distance / 2);
      const free = isVector ? [] : safe.filter(r => (allowed & (1 << r)) !== 0);
      for (const r of free) price[r] += needs[free.length - 1];
      for (let k = 0; k < (isVector ? this.low + above : preferred.length); k++) {
        const r = isVector ? (k + first) % (this.low + above) : preferred[k];
        if ((allowed & (1 << r)) !== 0 && (found < 0 || price[r] < price[found])) found = r;
      }
      return found;
    };
    const start = (p: i32): void => {
      clock++;
      distance = 0;
      needs.fill(0);
      const priced = this.pricedFor(p);
      for (let r = 0; r < priced; r++) price[r] = this.pricesAt[p] === 0 ? 0 : this.prices[this.pricesAt[p] + r];
      for (let r = priced; r < priced + above && r < 32; r++) price[r] = this.priceAbove[p];
      chargeDistance(this.priceOfDistance[p]);
    };
    const alone = (p: i32): void => {
      start(p);
      colour[p] = best(p, (this.allowedFor(p) & ~lookAround(p)) >>> 0);
      if (colour[p] >= 0) return;
      for (let n = clashes.start[p]; n < clashes.start[p + 1]; n++)
        if (colour[clashes.other[n]] >= 0) price[colour[clashes.other[n]]] += this.weight[clashes.other[n]];
      colour[p] = Math.max(best(p, this.allowedFor(p)), 0);
    };
    for (const p of leaders) this.weight[sums[p]] += this.stakeOf(sums[p]) * URGENCY;
    const long = leaders.filter(p => this.isLong[sums[p]]).sort((x, y) => this.weight[sums[y]] - this.weight[sums[x]] || x - y);
    for (const g of [...long, ...leaders.filter(p => !this.isLong[sums[p]])]) {
      start(sums[g]);
      let allowed = this.allowedFor(sums[g]);
      for (let p = ring[g], isDone = false; !isDone; isDone = p === g, p = ring[p]) allowed = (allowed & ~lookAround(p)) >>> 0;
      const found = best(g, allowed);
      const members: i32[] = [];
      for (let p = ring[g], isDone = false; !isDone; isDone = p === g, p = ring[p]) found >= 0 ? (colour[p] = found) : members.push(p);
      members.sort((x, y) => this.weight[y] - this.weight[x] || x - y);
      for (const p of members) alone(p);
    }
    this.owner.length = count;
    return colour;
  }
}

export const paint = (m: Machine, where: Residence, isQuick: boolean): Hints =>
  isQuick ? new Painter(m, where).glance() : new Painter(m, where).run();

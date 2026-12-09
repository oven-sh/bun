"use dough";
// For how long values are needed.
import { K } from "./cases.ts";
import { g, isSpread, N, numberFor, Pool, Rep } from "./graph.ts";

export const FAR = 0x3fffffff;

const NEARBY = 32;
const CROWD = 7;

export const commutes = (op: int): boolean =>
  op === K.Add || op === K.AddWrap || op === K.Mul || op === K.MulAnySign || op === K.MulWrap || (op >= K.And && op <= K.Xor) || op === K.AddLong || op === K.AddReal || op === K.MulReal || op === K.AddOdd || op === K.MulOdd || op === K.AddSingle || op === K.MulSingle;

/** By node: where it comes, and the last place at which it is needed. */
const placed = new Int32Array(g.MOST);
const until = new Int32Array(g.MOST);
/** By place. */
const nodes = new Int32Array(g.MOST);
const tails = new Int32Array(g.MOST);
/** One more than its number among those that other blocks need, or 0. */
const number = new Int32Array(g.MOST);
/** Where it has to be in a register: the first of a list of places. */
const wanted = new Int32Array(g.MOST);
const last = new Int32Array(g.MOST);
const lastIn = new Int32Array(g.MOST);
/** By place: how many words and how many floats begin to be needed. */
const busy = new Int32Array(2 * g.MOST);
/** By value: a phi that gets it. */
const fed = new Int32Array(g.MOST);

export class Life {
  private readonly places = new Pool();
  private readonly shared: Gc<i32[]> = [];
  private words = 0;
  private atStart: Gc<Uint32Array> = new Uint32Array(0);
  private atEnd: Gc<Uint32Array> = new Uint32Array(0);
  /** By block: the place of what ends it. */
  readonly ends: Gc<i32[]> = [];
  private block: i32 = -1;

  get place(): View<Int32Array> {
    return placed;
  }

  get end(): View<Int32Array> {
    return until;
  }

  get feeds(): View<Int32Array> {
    return fed;
  }

  private eachUse(n: i32, visit: (v: i32) => void): void {
    for (let k = 4 * n; k < 4 * n + 4; k++) if (g.input[k] > 0) visit(g.input[k]);
    g.eachInExits(n, visit);
  }

  /** What the phis of `to` get on the way from `b`. */
  eachGiven(b: i32, to: i32, visit: (phi: i32, v: i32) => void): void {
    const phis = g.phis[to];
    if (phis.length === 0) return;
    const at = g.from[to].indexOf(b) * phis.length;
    for (let k = 0; k < phis.length; k++) visit(phis[k], g.given[to][at + k]);
  }

  private gather(b: i32, into: Uint32Array): void {
    into.fill(0, 0, this.words);
    for (const to of g.ways[b]) {
      for (let k = 0; k < this.words; k++) into[k] |= this.atStart[to * this.words + k];
      this.eachGiven(b, to, (phi, v) => this.mark(into, v));
    }
  }

  private mark(set: Uint32Array, v: i32): void {
    const i = number[v] - 1;
    if (i >= 0) set[i >> 5] |= 1 << (i & 31);
  }

  find(): void {
    until.fill(0, 0, g.count);
    number.fill(0, 0, g.count);
    wanted.fill(0, 0, g.count);
    fed.fill(0, 0, g.count);
    lastIn.fill(-1, 0, g.count);
    this.shared.length = this.ends.length = 0;
    this.places.size = 1;
    this.surveyed = 0;
    let at = 0;
    const share = (v: i32): void => void (number[v] === 0 && !g.isConstant(v) && (number[v] = this.shared.push(v)));
    tails.fill(0, 0, g.count);
    const want = (v: i32): void => {
      const it = this.places.take(2);
      [this.places.all[it], this.places.all[it + 1]] = [at, 0];
      if (tails[v] === 0) wanted[v] = it;
      else this.places.all[tails[v] + 1] = it;
      tails[v] = it;
    };
    for (let b = 0; b < g.blocks; b++) {
      for (const phi of g.phis[b]) {
        share(phi);
        placed[phi] = at + 1;
      }
      let latest = 0;
      const use = (v: i32): void => {
        until[v] = Math.max(until[v], latest);
        if (g.block[v] !== b) share(v);
      };
      const before = at;
      for (let n = g.first[b]; n !== 0; n = g.next[n]) {
        nodes[(placed[n] = ++at)] = n;
        for (let k = 0; k < 4; k++) {
          const v = g.input[4 * n + k];
          if (v > 0 && !(k === 3 && isSpread(g.type[v])) && !(g.isConstant(v) && (g.op[n] >= N.Constant || numberFor[g.op[n]] === k + 1))) want(v);
        }
      }
      latest = at;
      for (const to of g.ways[b]) this.eachGiven(b, to, (phi, v) => (share(v), use(v), want(v), void (fed[v] ||= phi)));
      g.lookAnew();
      for (let k = at; k > before; k--) {
        latest = g.op[nodes[k]] === N.Argument ? (k + 6 - g.unit[8 * nodes[k] + 1]) | 0 : k;
        this.eachUse(nodes[k], use);
      }
      this.ends.push(at);
    }
    for (let k = at; k > 0; k--) this.passOn(nodes[k], k);
    const words = (this.words = (this.shared.length + 31) >> 5);
    if (this.atStart.length < words * g.blocks) this.atStart = new Uint32Array(words * g.blocks * 2);
    if (this.atEnd.length < words) this.atEnd = new Uint32Array(words * 2);
    this.atStart.fill(0, 0, words * g.blocks);
    const now = this.atEnd;
    for (let b = g.blocks - 1; b >= 0; b--) {
      this.gather(b, now);
      g.lookAnew();
      for (let n = g.first[b]; n !== 0; n = g.next[n]) this.eachUse(n, v => this.mark(now, v));
      const drop = (v: i32): void => void (number[v] !== 0 && (now[(number[v] - 1) >> 5] &= ~(1 << ((number[v] - 1) & 31))));
      for (let n = g.first[b]; n !== 0; n = g.next[n]) drop(n);
      for (const phi of g.phis[b]) drop(phi);
      for (let k = 0; k < words; k++) this.atStart[b * words + k] = now[k];
      if (g.loop[b] !== b) continue;
      for (const inner of g.onTheWay(b)) for (let k = 0; k < words; k++) this.atStart[inner * words + k] |= now[k];
      const lasts = (v: i32): void => void (until[v] = Math.max(until[v], this.ends[g.end[b]]));
      this.eachAtStart(b, lasts);
      for (const phi of g.phis[b]) lasts(phi);
    }
    this.count(at);
  }

  /** To the operand whose register it can take over. */
  private passOn(n: i32, at: i32): void {
    if (fed[n] === 0 || g.op[n] < K.Add || g.op[n] > K.DivReal) return;
    const can = (v: i32): boolean => v > 0 && until[v] === at && g.rep[v] === g.rep[n] && g.op[v] < N.Constant && g.block[v] === g.block[n];
    const [a, b] = [g.input[4 * n + 1], g.input[4 * n + 2]];
    if (can(a)) fed[a] ||= n;
    else if (can(b) && commutes(g.op[n])) fed[b] ||= n;
  }

  private count(places: i32): void {
    busy.fill(0, 0, 2 * places + 6);
    const note = (v: i32): void => {
      if (g.rep[v] === Rep.None || until[v] <= placed[v]) return;
      busy[2 * placed[v] + (g.isFloat(v) ? 1 : 0)]++;
      busy[2 * until[v] + (g.isFloat(v) ? 1 : 0)]--;
    };
    for (let b = 0; b < g.blocks; b++) {
      for (const phi of g.phis[b]) note(phi);
      for (let n = g.first[b]; n !== 0; n = g.next[n]) note(n);
    }
    for (let k = 2; k < 2 * places + 4; k++) busy[k] += busy[k - 2];
  }

  startOf(b: i32): i32 {
    return b === 0 ? 1 : this.ends[b - 1] + 1;
  }

  /** Where that loop begins, be they needed or not */
  private countedAt(head: i32, isFloat: boolean): int {
    const [n, at] = [g.first[head], this.startOf(head)];
    return busy[2 * at + (isFloat ? 1 : 0)] - (g.rep[n] !== Rep.None && until[n] > at && g.isFloat(n) === isFloat ? 1 : 0);
  }

  /** How many more than at its beginning are needed at a time in that loop, at most. */
  moreIn(head: i32, round: Set<i32>, isFloat: boolean): int {
    let most = 0;
    for (const b of round) {
      for (let at = this.startOf(b); at <= this.ends[b] && !g.isAside[b]; at++) most = Math.max(most, busy[2 * at + (isFloat ? 1 : 0)]);
    }
    return most - this.countedAt(head, isFloat);
  }

  /** What is made in the current loop needs all registers but one on the way there. */
  isBusyUntil(end: i32, from: i32, isFloat: boolean): boolean {
    const [head, which] = [g.loop[this.block], isFloat ? 1 : 0];
    if (head <= 0) return false;
    if (this.surveyed !== head) {
      this.surveyed = head;
      for (const k of [0, 1]) this.outsiders[k] = this.countedAt(head, k === 1);
      for (const phi of g.phis[head]) this.outsiders[g.isFloat(phi) ? 1 : 0]--;
    }
    for (let at = from + 1; at < end && at < from + NEARBY; at++) if (busy[2 * at + which] - this.outsiders[which] >= CROWD) return true;
    return false;
  }

  private surveyed: i32 = 0;
  private readonly outsiders: Gc<Int32Array> = new Int32Array(2);

  /** It has been put off. */
  isToCome(v: i32, now: i32): boolean {
    return g.block[v] === this.block && placed[v] > now;
  }

  /** But for its phis. */
  eachAtStart(b: i32, visit: (v: i32) => void): void {
    for (let k = 0; k < this.words; k++) {
      for (let set = this.atStart[b * this.words + k] | 0; set !== 0; set &= set - 1) visit(this.shared[k * 32 + 31 - Math.clz32(set & -set)]);
    }
  }

  isNeededBy(b: i32, v: i32): boolean {
    const i = number[v] - 1;
    return i >= 0 && ((this.atStart[b * this.words + (i >> 5)] >>> (i & 31)) & 1) !== 0;
  }

  /** The questions that follow are about that block. */
  begin(b: i32): void {
    this.block = b;
    this.gather(b, this.atEnd);
    g.lookAnew();
    for (let k = this.ends[b], first = this.startOf(b); k >= first; k--) {
      const n = nodes[k];
      const at = g.op[n] === N.Argument ? k + 5 - g.unit[8 * n + 1] : k;
      this.eachUse(n, v => void (lastIn[v] !== b && ((last[v] = at), (lastIn[v] = b))));
    }
  }

  isNeededAfter(v: i32, place: i32): boolean {
    if (lastIn[v] === this.block && last[v] > place) return true;
    const i = number[v] - 1;
    return i >= 0 && ((this.atEnd[i >> 5] >>> (i & 31)) & 1) !== 0;
  }

  /** The places that are asked about do not go back. */
  nextWanted(v: i32, from: i32): i32 {
    const all = this.places.all;
    let at = wanted[v];
    while (at !== 0 && all[at] < from) at = all[at + 1];
    wanted[v] = at;
    return at === 0 ? FAR : all[at];
  }
}

"use dough";
// From the graph to stitches.
import * as E from "../index.ts";
import { AMONG_ANYTHING, Held, K, SHIFT_OF_HELD, Type } from "./cases.ts";
import { isSingle } from "./single.ts";
import { Term, terms } from "./draft.ts";
import { alters, At, AT_LENGTH, bare, branches, disturbs, fits, g, givesUp, isClean, keptForm, long, losesFloats, MARKED, IS_AHEAD, markFor, N, numberFor, owners, placeIn, Pool, provenForm, quickForm, reads, Recipe, Rep, SETTLED, unmarked } from "./graph.ts";
import { isSpread, isStaged, isTold, markIn, Staged, MOST_MARKS, MOST_ROOM, TOLD, roomAtBirth, roomIn, roomOfBadge, showsRoom, sureForm, triesAgain, Unfit, withMark, withoutRoom, withRoom, writes } from "./graph.ts";
import { Exit, Framed, Head, Kind } from "./leave.ts";
import { commutes, FAR } from "./life.ts";
import { Why } from "./notes.ts";
import { ASIDE, FLOATS, FRAME, NOWHERE, PLACES, Plan, ROW, Word } from "./plan.ts";
import { isNumberInField } from "./pairs.ts";
import { blamedFor } from "./tidy.ts";

const DOOR = 0x80000000;
const MOST_HALVED = 17;
const AT_A_GATE = 6;
/** A constant that is wanted again within so many nodes is worth its register. */
const NEAR = 24;
/** What follows a block on the way to another. */
const enum Way {
  Next,
  From,
  State,
  Loose,
  Declares,
  Size,
}
/** What all share. */
const enum Tail {
  Back,
  Unwind,
  Never,
}
const enum Taken {
  Why,
  Stitch,
  End,
  IsShared,
  Size,
}

const isTest = (op: int): boolean => op >= K.JLt && op <= K.JNotShapeOf3;

const isCall = (op: int): boolean => op === K.Call || op === K.CallClosure || op === K.CallHeard || op === K.CallMaker || op === K.Resume;

/** The way that a value of that type takes at such a test, or -1. */
function wayOf(test: int, type: int): int {
  const isTurned = (test - K.JLt) & 1, plain = test - isTurned;
  const isObject = fits(type, Type.Loose);
  if (!isObject && type !== Type.Text) return -1;
  if (plain === K.JUndefined || plain === K.JNull || plain === K.JNullish) return 1 - isTurned;
  if (!isObject) return plain === K.JString ? isTurned : -1;
  const isCalled = type === Type.Closure && (plain === K.JFunction || plain === K.JClosure);
  return isCalled || plain === K.JTruthy || plain === K.JSomething || plain === K.JObject ? isTurned : -1;
}

const goesByBadges = (n: i32): boolean => ((g.op[n] >= K.HasShape && g.op[n] <= K.HasShapeOf3) || (g.op[n] >= K.JShape && g.op[n] <= K.JNotShapeOf3)) && g.unit[8 * n + 3] !== 0;
const isStore = (op: int): boolean => (op >= K.SetWithin && op <= K.SetWithinUndefined) || (op >= K.SetVar && op <= K.SetVarFraction) || storesTwo(op);
const storesTwo = (op: int): boolean => op === K.SetTwoWithin || op === K.SetTwoWithinSoFar;
const isOfField = (op: int): boolean => op >= K.ValueInField && op <= K.GoToStage;
/** What has been seen ahead of it is of no use behind it. */
const runsAnything = (op: int): boolean => isCall(op) || (op < N.Constant && bare[op] !== 0 && branches[op] !== 0);
const isBirth = (op: int): boolean => op === K.BornFitted;
const holderOf = (n: i32): i32 => g.input[4 * n + (writes[g.op[n]] !== 0 ? 1 : 0)];
function altersTwin(n: i32): boolean {
  for (let k = 1; alters[g.op[n]] >> k !== 0; k++) {
    const v = g.input[4 * n + k];
    if (((alters[g.op[n]] >> k) & 1) !== 0 && v > 0 && [0, 1, 2, 3].some(j => j !== k && g.input[4 * n + j] === v)) return true;
  }
  return false;
}

const letsIn = (op: int): boolean => op < N.Constant && disturbs[op] !== 0;
const TO_TELL = 3, MOST_TOLD = 32, BLOCKS_AHEAD = 12;
const saysNoMore = (test: int): boolean => test === K.JString || test === K.JNotString || test === K.JClosure || test === K.JNotClosure;

const needs = new Int32Array(g.MOST);

export class Sewing extends Plan {
  readonly exits = new Pool();
  /** The arrangements that are declared. */
  private readonly declared: Gc<i32[]> = [];
  private readonly ways = new Pool();
  // By block.
  private readonly arriving: Gc<i32[]> = [];
  private readonly anchors: Gc<u32[]> = [];
  private readonly states: Gc<i32[]> = [];
  private readonly promises: Gc<int[]> = [];
  private readonly tails: Gc<i32[]> = [0, 0, 0];
  /** The stitches that have the size of the frame. */
  private readonly sized: Gc<u32[]> = [];
  /** Stitches that test, each with its opposite. */
  private readonly tests: Gc<u32[]> = [];
  private readonly passed: Gc<i32[]> = [0, 0, 0, 0, 0, 0];
  private readonly units: Gc<Uint16Array> = new Uint16Array(8);
  private isDeep = false;

  sew(): void {
    this.begin();
    this.exits.size = 0;
    this.ways.size = this.taken.size = 1;
    this.declared.length = this.arriving.length = this.anchors.length = this.states.length = this.promises.length = this.sized.length = this.tests.length = 0;
    this.tails.fill(0);
    this.asked.clear();
    this.rows.clear();
    this.marks.clear();
    this.lasting.clear();
    this.stages.length = 3;
    this.isDeep = terms.all[Term.IsDeep] !== 0;
    this.survey();
    if (terms.all[Term.OwnGate] !== 0) this.door(terms.all[Term.OwnGate] >>> 0);
    this.forOwner = this.loose;
    this.loose = 0;
    this.door(terms.all[Term.Gate] >>> 0);
    if (terms.all[Term.AdmitsOwner] !== 0 || g.op[g.next[AT_A_GATE]] === K.Handed) this.admitOwner();
    for (let b = 0; b < g.blocks; b++) {
      if (b > 0 && g.from[b].length === 0) continue;
      if (b > 0) this.arrive(b);
      this.life.begin(b);
      for (let n = g.first[b]; n !== 0; n = g.next[n]) {
        this.at = this.life.place[n];
        this.locked = 0;
        this.node(b, n);
      }
    }
    this.finish();
  }

  private door(gate: u32): void {
    this.words[this.stitch(ROW + 1) * Word.Count + Word.Place] = (DOOR + gate) >>> 0;
  }

  /** Where a call goes, the processor guesses from how the tests ahead of it have come out. */
  private spell(n: i32): void {
    const r = this.load(g.input[4 * n]);
    if (!fits(this.types[r], Type.Closure)) throw new Unfit("it is not known to be a closure");
    for (const bit of [1, 2, 4]) this.loose = this.end(this.stitch(quickForm(K.Spell, 0, false), r, 0, 0, 0, bit), Word.Target, this.loose);
  }

  private forOwner: i32 = 0;

  private admitOwner(): void {
    this.loose = this.both(this.forOwner, this.loose);
    this.forOwner = 0;
  }

  private survey(): void {
    this.needed.fill(0, 0, g.count);
    this.lastAt.clear();
    for (let b = g.blocks - 1; b > 0; b--) g.isAside[b] ||= g.ways[b].length > 0 && g.ways[b].every(to => to > b && g.isAside[to]);
    for (let b = 0; b < g.blocks; b++) {
      g.isAside[b] ||= b > 0 && g.from[b].every(from => from >= b || g.isAside[from]);
      this.arriving.push(0);
      this.anchors.push(0);
      this.states.push(0);
      this.promises.push(0);
      for (let n = g.first[b]; n !== 0; n = g.next[n]) {
        if (g.op[n] === N.Argument && !g.isAside[b]) this.prefer(g.input[4 * n + 1], g.unit[8 * n + 1]);
        const scope = g.op[n] >= K.GetVar && g.op[n] <= K.SetVarFraction ? g.input[4 * n + (g.op[n] === K.GetVar ? 1 : 0)] : 0;
        if (g.op[n] < N.Constant && placeIn[g.op[n]] !== 0 && g.input[4 * n + 3] !== 0) this.notePlace(n);
        if (scope > 0) this.needed[scope] = Math.max(this.needed[scope], g.unit[8 * n + 5] + 1);
      }
    }
  }

  /** By place and mark */
  private readonly lastAt = new Map<number, i32>();

  private markOf(n: i32): int {
    const op = g.op[n], begin = g.input[4 * n + placeIn[op] - 2];
    return markFor(g.unit[8 * begin + 5] + (g.isConstant(begin) ? SETTLED : 0), reads[op * 4 + 3] - Type.Count);
  }

  /** It is worth a mark if it is asked for again. */
  private notePlace(n: i32): void {
    const key = g.input[4 * n + placeIn[g.op[n]] - 1] * 256 + this.markOf(n), last = this.lastAt.get(key) ?? 0;
    if (last !== 0) g.unit[8 * last + 5] = 1;
    g.unit[8 * n + 5] = 0;
    this.lastAt.set(key, n);
  }

  /** By scope: how many variables it has at least. */
  private get needed(): View<Int32Array> {
    return needs;
  }

  private prefer(v: i32, r: int): void {
    if (this.preferred[v] !== NOWHERE) return;
    this.preferred[v] = r;
    if (g.op[v] !== N.Phi) return;
    const [phis, given] = [g.phis[g.block[v]], g.given[g.block[v]]];
    for (let k = phis.indexOf(v); k < given.length; k += phis.length) this.prefer(given[k], r);
  }

  /** Also of what it gets in that loop */
  private forgetWish(v: i32, head: i32): void {
    const had = this.preferred[v] !== NOWHERE;
    this.preferred[v] = NOWHERE;
    if (g.op[v] !== N.Phi || g.block[v] < head || (!had && g.block[v] !== head)) return;
    const [phis, given] = [g.phis[g.block[v]], g.given[g.block[v]]];
    for (let k = phis.indexOf(v); k < given.length; k += phis.length) {
      if (g.block[given[k]] >= head && (g.op[given[k]] !== N.Phi || g.block[given[k]] !== head)) this.forgetWish(given[k], head);
    }
  }

  // ── blocks ──

  private declare(state: i32): void {
    this.declares = this.declared.push(state);
  }

  private go(from: i32, to: i32, state: i32): void {
    if (to <= from) {
      this.follow(from, to);
      this.reach(this.states[to]);
      return this.tie(this.anchors[to]);
    }
    const at = this.ways.take(Way.Size);
    const all = this.ways.all;
    all[at + Way.Next] = this.arriving[to];
    all[at + Way.From] = from;
    all[at + Way.State] = state || this.save();
    all[at + Way.Loose] = this.loose;
    all[at + Way.Declares] = this.declares;
    this.arriving[to] = at;
    this.loose = this.declares = 0;
  }

  private resume(way: i32, to: i32): void {
    const all = this.ways.all;
    this.restore(all[way + Way.State]);
    this.follow(all[way + Way.From], to);
    this.key = all[way + Way.From];
    this.isAside = g.isAside[this.key];
    this.loose = all[way + Way.Loose];
    this.declares = all[way + Way.Declares] >>> 0;
  }

  private arrive(b: i32): void {
    const first = this.arriving[b];
    this.at = this.life.startOf(b);
    this.locked = 0;
    if (g.loop[b] === b && g.from[b].length > 1) this.open(b, first);
    else if (this.ways.all[first + Way.Next] !== 0 || g.phis[b].length > 0) this.meet(b, first);
    else this.resume(first, b);
    this.key = b;
    this.isAside = g.isAside[b];
    this.isPromised = g.loop[b] < 0 ? 0 : this.promises[g.loop[b]];
    if (this.states[b] !== 0) this.anchors[b] = this.plain(K.Jump);
  }

  /** `spared`: a bit for each that is only taken if there is no other */
  private freeIn(state: i32, isFloat: boolean, preferred: int, spared = 0): int {
    const first = isFloat ? FLOATS : 0;
    if (preferred !== NOWHERE && preferred >> 3 === first >> 3 && this.valueIn(state, preferred) === 0) return preferred;
    for (let r = first + 7; r >= first && spared !== 0; r--) if (((spared >> r) & 1) === 0 && this.valueIn(state, r) === 0) return r;
    for (let r = first + 7; r >= first; r--) if (this.valueIn(state, r) === 0) return r;
    return NOWHERE;
  }

  /** How many registers have what the loop wants there the next time round. */
  private likeHead(b: i32, state: i32): int {
    let count = 0;
    for (let r = 0; r < FRAME && g.loop[b] >= 0; r++) {
      const wanted = this.valueIn(this.states[g.loop[b]], r);
      let v = this.valueIn(state, r);
      for (let left = 4; left > 0 && v !== wanted && v !== 0; left--) v = this.life.feeds[v];
      if (v !== 0 && v === wanted) count++;
    }
    return count;
  }

  private meet(b: i32, first: i32): void {
    const next = (way: i32): i32 => this.ways.all[way + Way.Next];
    let [model, most] = [first, -1];
    for (let way = first; way !== 0; way = next(way)) {
      const from = this.ways.all[way + Way.From];
      let alike = g.isAside[from] ? -4 : 4 * this.likeHead(b, this.ways.all[way + Way.State]);
      this.life.eachGiven(from, b, (_, v) => void (alike += g.isConstant(v) || (alike & 3) === 3 ? 0 : 1));
      if (alike > most) [model, most] = [way, alike];
    }
    this.resume(model, b);
    const state = this.blank();
    for (let p = 0; p < FRAME + this.slots; p++) if (this.holds[p] !== 0 && this.life.isNeededBy(b, this.holds[p])) this.want(state, p, this.holds[p], unmarked(this.types[p]));
    const isEverywhere = (r: int): boolean => {
      let way = first;
      while (way !== 0 && (g.isAside[this.ways.all[way + Way.From]] || this.valueIn(this.ways.all[way + Way.State], r) === this.holds[r])) way = next(way);
      return way === 0;
    };
    const homeless = g.phis[b].filter(phi => {
      const r = this.register[this.meant(phi)];
      if (r === NOWHERE || this.valueIn(state, r) !== 0) return true;
      this.want(state, r, phi, g.isShort(phi) && !isClean(this.types[r]) ? Type.Raw : this.commonTo(phi, this.types[r]));
      return false;
    });
    let constants = 0;
    for (let r = 0; r < FRAME; r++) if (g.isConstant(this.holds[r]) && isEverywhere(r)) constants |= 1 << r;
    for (const phi of homeless) {
      const r = this.life.nextWanted(phi, this.at) > this.life.end[phi] ? NOWHERE : this.freeIn(state, g.isFloat(phi), this.preferred[phi], constants);
      this.want(state, r === NOWHERE ? this.homeOf(phi) : r, phi, this.commonTo(phi, withRoom(Type.Ordinary | TOLD, MOST_ROOM)));
    }
    for (let r = 0; r < FRAME; r++) if (this.valueIn(state, r) === 0 && ((constants >> r) & 1) !== 0) this.want(state, r, this.holds[r], withoutRoom(this.types[r]));
    for (let way = first; way !== 0; way = next(way)) {
      if (way === model) continue;
      this.resume(way, b);
      this.weaken(state, this.isAside && !g.isAside[b]);
    }
    let loose = 0;
    for (let way = first; way !== 0; way = next(way)) {
      this.resume(way, b);
      this.reach(state);
      loose = this.both(this.loose, loose);
    }
    this.restore(state);
    this.loose = loose;
    this.declare(state);
  }

  /** Where it calls first, but for what is seldom run. */
  private firstCall(head: i32, round: Set<i32>): i32 {
    for (let b = head; b <= g.end[head]; b++) {
      for (let n = g.isAside[b] || !round.has(b) ? 0 : g.first[b]; n !== 0; n = g.next[n]) if (isCall(g.op[n]) || (g.op[n] < N.Constant && bare[g.op[n]] !== 0)) return this.life.place[n];
    }
    return 0;
  }

  /** Constants and counts, with how often the loop asks for them */
  private welcomeIn(head: i32): Map<i32, int> {
    const uses = new Map<i32, int>();
    for (let b = head; b <= g.end[head]; b++) {
      for (let n = g.isAside[b] ? 0 : g.first[b]; n !== 0; n = g.next[n]) {
        for (let k = 0; k < 4 && g.op[n] < N.Constant; k++) {
          const v = g.input[4 * n + k];
          const isWelcome = g.isConstant(v) ? numberFor[g.op[n]] !== k + 1 : k === 3 && isSpread(g.type[v]) && g.block[v] < head;
          if (v > 0 && isWelcome) uses.set(v, (uses.get(v) ?? 0) + 1);
        }
      }
    }
    return uses;
  }

  /** Those that are used most, as long as there is room. */
  private welcome(uses: Map<i32, int>, room: int[], state: i32): void {
    for (const v of [...uses.keys()].sort((a, b) => uses.get(b)! - uses.get(a)!)) {
      const r = this.freeIn(state, g.isFloat(v), this.register[v]);
      if (r === NOWHERE || (room[r >> 3]-- <= 0 && (uses.get(v)! < 4 || !g.isConstant(v)))) continue;
      this.want(state, r, v, g.isConstant(v) ? g.typeOfConstant(v) : this.types[this.find(v)]);
    }
  }

  private open(head: i32, way: i32): void {
    this.resume(way, head);
    const [state, life, all] = [this.blank(), this.life, g.phis[head].slice()];
    life.eachAtStart(head, v => void all.push(v));
    const round = g.onTheWay(head), [call, end] = [this.firstCall(head, round), life.ends[g.end[head]]];
    const wanted = new Map<i32, i32>();
    for (const v of all) wanted.set(v, life.nextWanted(v, this.at));
    const rank = (v: i32): int => wanted.get(v)! - (g.block[v] === head && wanted.get(v)! <= end ? FAR : 0);
    all.sort((a, b) => rank(a) - rank(b));
    const [constants, spare] = [call === 0 ? this.welcomeIn(head) : new Map<i32, int>(), [] as int[]];
    for (const isFloat of [false, true]) {
      const these = all.filter(v => g.isFloat(v) === isFloat);
      const most = these.length + life.moreIn(head, round, isFloat);
      const isTight = most > 8 || call !== 0 || (isFloat && g.calls[head]);
      const idle = these.filter(v => wanted.get(v)! > end).length;
      const makeWay = isTight ? idle : Math.max(Math.min(most - 8 + [...constants.keys()].filter(v => g.isFloat(v) === isFloat).length, idle), 0);
      spare.push(isFloat && g.calls[head] ? 0 : 8 - most + makeWay);
      const room = most > 8 ? Math.max(8 - most + these.length, Math.min(Math.max(these.filter(v => g.block[v] === head).length, 3), 6)) : these.length - (isTight ? 0 : makeWay);
      const chosen = these.filter((v, i) => i < room && (!isTight || wanted.get(v)! <= (call !== 0 && g.block[v] !== head ? call : end)));
      const typeOf = (v: i32): int => (g.block[v] === head || g.isShort(v) ? g.type[v] : this.types[this.find(v)]);
      const moving = chosen.filter(v => {
        const r = this.register[this.meant(v)];
        if (r === NOWHERE || this.valueIn(state, r) !== 0 || (r !== this.register[v] && chosen.includes(this.holds[r]))) return true;
        this.want(state, r, v, typeOf(v));
        return false;
      });
      for (const v of moving) this.want(state, this.freeIn(state, isFloat, this.preferred[v]), v, typeOf(v));
      for (const v of chosen) constants.delete(v);
      for (const v of these) {
        if (!chosen.includes(v) || (g.block[v] !== head && isTight)) this.want(state, this.homeOf(v), v, typeOf(v));
        else if (g.block[v] !== head && this.isAtHome(v)) this.want(state, this.home[v], v, this.types[this.home[v]]);
      }
    }
    this.welcome(constants, spare, state);
    if (this.marks.size > 0) this.onlyWhatStays(head, state);
    const written = this.writtenIn(head);
    for (let p = 0; p < FRAME + this.slots; p++) {
      const [v, type] = [this.valueIn(state, p), this.typeIn(state, p)];
      const canBe = p < FRAME && written.has(v) && g.block[v] !== head && (fits(type, Type.Plain) || fits(type, Type.Scope));
      if (canBe || isTold(type)) this.want(state, p, v, canBe ? type | TOLD : type & ~TOLD);
    }
    this.reach(state);
    this.restore(state);
    this.declare(state);
    this.states[head] = state;
    for (let r = 0; r < FRAME; r++) {
      if (this.holds[r] === 0) continue;
      this.promises[head] |= 1 << r;
      this.forgetWish(this.holds[r], head);
      this.prefer(this.holds[r], r);
    }
  }

  // ── ways out ──

  private toTail(which: Tail): void {
    this.tails[which] = this.both(this.loose, this.tails[which]);
    this.loose = 0;
  }

  private whereIs(v: i32): int {
    if (g.isConstant(v)) return (Held.Constant << SHIFT_OF_HELD) | this.sewIn(v, false);
    if (g.op[v] === K.AddWrap && this.life.isToCome(v, this.at)) return this.whereIs(g.input[4 * v + 1]) | ((g.low[g.input[4 * v + 2]] & 31) << 8);
    const [place, rep] = [this.find(v), g.rep[v]];
    if (rep === Rep.Value && !fits(this.types[place], Type.Value)) throw new Unfit("it is no value");
    this.taken.push(place | 0);
    this.taken.push(v);
    if (place >= FLOATS && place < FRAME) return (Held.Real << SHIFT_OF_HELD) | (isSingle(v) ? 256 : 0) | (place & 7);
    const how = rep === Rep.Value ? Held.Value : rep === Rep.Real ? Held.RealInFrame : rep === Rep.Long ? Held.Long : Held.Int + (rep - Rep.Int);
    return (how << SHIFT_OF_HELD) | (isSingle(v) ? 256 : 0) | (place < FRAME ? place : place - FLOATS);
  }

  private readonly chain: Gc<i32[]> = [];
  /** Recipes, each with a place that gets the result. */
  private readonly orders: Gc<int[]> = [];

  /** By exit: what `Taken` has, and then the places that it looks at, each with what is there. */
  private readonly taken = new Pool();

  /** Whether the last stitch for that exit will do. */
  private leaveAsBefore(n: i32, exit: i32, why: Why): boolean {
    const [at, all] = [g.exits.all[exit + At.Sewn], this.taken.all];
    if (exit === 0 || at === 0) return false;
    const [first, end, word] = [at + Taken.Size, all[at + Taken.End], all[at + Taken.Stitch] * Word.Count + Word.Place];
    for (let k = first; k < end; k += 2) if (this.holds[all[k]] !== all[k + 1]) return false;
    if ((this.words[word] & ~ASIDE) === 0) {
      const state = this.blank();
      for (let k = first; k < end; k += 2) this.want(state, all[k], all[k + 1], g.rep[all[k + 1]] === Rep.Value ? Type.Value : Type.Raw);
      this.words[word] = (this.words[word] | this.declared.push(state)) >>> 0;
    } else if (all[at + Taken.IsShared] === 0) return false;
    all[at + Taken.IsShared] = 1;
    if (why !== all[at + Taken.Why] || why === Why.Early || g.op[n] === N.Beside || g.unit[8 * n] === IS_AHEAD) this.stitch(quickForm(K.Because, 0, false), why, g.code[n] + 1, g.pc[n] & 0xffff, blamedFor(n));
    this.tie(all[at + Taken.Stitch] >>> 0);
    return true;
  }

  private leave(n: i32, exit: i32, why: Why): void {
    const minds = this.mindsSpread;
    this.mindsSpread = false;
    if (!this.leaveAsBefore(n, exit, why)) this.leaveAnew(n, exit, why);
    this.mindsSpread = minds;
  }

  private leaveAnew(n: i32, exit: i32, why: Why): void {
    const noted = this.taken.take(Taken.Size);
    const [chain, from, exits] = [this.chain, g.exits.all, this.exits];
    chain.length = this.orders.length = 0;
    for (let at = exit; at !== 0; at = from[at]) chain.push(at);
    const begin = exits.take(Exit.Size + Framed.Size * chain.length);
    let [room, count] = [0, 0];
    exits.all[begin + Exit.Frames] = chain.length;
    const entry = (index: int, v: i32): void => {
      if (g.isConstant(v) && g.unit[8 * v] === K.Undefined) return;
      const recipe = exit === 0 ? 0 : g.recipeFor(exit, v);
      if (recipe !== 0) return void this.orders.push(recipe, index);
      exits.push(index | 0);
      exits.push(this.whereIs(v) | 0);
      count++;
    };
    for (let f = begin + Exit.Size; chain.length > 0; f += Framed.Size) {
      const at = chain.pop()!;
      const base = room + from[at + At.Given];
      const head = base + terms.all[Term.Registers + from[at + At.Code]];
      room = head + Head.Size;
      exits.all[f + Framed.Code] = from[at + At.Code];
      exits.all[f + Framed.Pc] = from[at + At.Pc] & 0xffff;
      exits.all[f + Framed.Pc + 1] = from[at + At.Pc] >>> 16;
      exits.all[f + Framed.Base] = base;
      for (let k = 0; k < 4; k++) exits.all[f + Framed.Into + k] = from[at + At.Into + k];
      for (let k = 0; k < Head.Size; k++) entry(head + k, from[at + At.Head + k]);
      for (let k = at + At.Size, end = k + 2 * from[at + At.Count]; k < end; k += 2) entry(base + from[k], from[k + 1]);
    }
    const [made, recipes] = [[] as int[], [] as i32[]];
    for (let at = exit === 0 ? 0 : from[exit + At.Recipes]; at !== 0; at = from[at]) if (g.isToBeMade(at)) recipes.push(at);
    const depthOf = (at: i32): int => {
      let most = 0;
      for (let k = 0; at !== 0 && k < from[at + Recipe.Count]; k++) most = Math.max(most, depthOf(g.recipeFor(exit, from[at + Recipe.Size + k])));
      return at === 0 ? 0 : most + 1;
    };
    recipes.sort((a, b) => depthOf(a) - depthOf(b));
    let next = room;
    for (const at of recipes) for (let k = 0; k < from[at + Recipe.Count]; k++) entry(room++, from[at + Recipe.Size + k]);
    for (const at of recipes) {
      const [o, parts] = [from[at + Recipe.For], from[at + Recipe.Count]];
      const places = this.orders.filter((_, k) => (k & 1) === 1 && this.orders[k - 1] === at);
      const kind = g.rep[o] === Rep.Long || g.rep[o] === Rep.Int ? Kind.Sum : g.unit[8 * o] === N.Driver ? Kind.Driver : g.type[o] === Type.Generator ? Kind.Generator : g.unit[8 * o] === K.NewAccessor ? Kind.Accessor : g.unit[8 * o] === K.NewArguments ? Kind.Arguments : g.unit[8 * o] === K.MatchFound ? Kind.Match : g.unit[8 * o] === K.NewStepper || g.unit[8 * o] === K.NewScripted ? Kind.Stepper : g.unit[8 * o] === K.NewWalker ? Kind.Walker : g.unit[8 * o] === K.CopyArray ? Kind.Copy : g.type[o] === Type.Array ? Kind.List : g.type[o] === Type.Typed ? Kind.Typed : g.type[o] === Type.Closure ? Kind.Closure : g.type[o] === Type.Scope ? Kind.Scope : g.type[o] !== Type.Loose ? Kind.Object : g.unit[8 * o] === K.Wrap ? Kind.Wrapper : Kind.Pattern;
      made.push(kind, from[at + Recipe.What], g.unit[8 * o + 6], next, parts, places.length, ...places);
      next += parts;
    }
    exits.push(made.length | 0);
    for (const it of made) exits.push(it | 0);
    if (room > E.ROOM) throw new Unfit("too many registers");
    const all = exits.all;
    all[begin + Exit.Count] = count;
    all[begin + Exit.Why] = why;
    all[begin + Exit.IsShallow] = this.isDeep ? 0 : 1;
    all[begin + Exit.Room] = room;
    all[begin + Exit.Blamed] = why === Why.Early ? g.code[n] + 1 : 0;
    all[begin + Exit.Blamed + 1] = g.pc[n] & 0xffff;
    all[begin + Exit.Blamed + 2] = blamedFor(n);
    const it = this.stitch(long[K.Leave], 0, begin & 0xffff, begin >>> 16, terms.all[Term.Id]);
    const taken = this.taken.all;
    [taken[noted], taken[noted + Taken.Stitch], taken[noted + Taken.End], taken[noted + Taken.IsShared]] = [why, it | 0, this.taken.size, 0];
    if (exit !== 0) from[exit + At.Sewn] = noted;
    this.loose = this.end(it, Word.Target, this.loose);
    this.toTail(Tail.Back);
  }

  private giveUp(n: i32): void {
    if (g.exit[n] > 0) this.leave(n, g.exit[n], g.why[n]);
    else if (g.exit[n] < 0 && givesUp[g.op[n]] !== 0) this.toTail(Tail.Never);
    else throw new Unfit("no way out of " + g.op[n]);
  }

  private fail(n: i32): void {
    if (g.rescue[n] > 0) this.leave(n, g.rescue[n], Why.Thrown);
    else this.toTail(Tail.Unwind);
  }

  private goBack(r: int): void {
    if (this.isDeep) this.plain(K.Higher);
    this.sized.push(this.plain(K.Close));
    this.plain(K.Return, r);
    this.loose = 0;
  }

  // ── nodes ──

  private enter(n: i32): void {
    const [sole, realm, isCalled] = [g.unit[8 * n + 5], terms.all[Term.Realm], terms.all[Term.IsCalled] !== 0];
    const one = (which: K, x: int): void => void this.stitch(quickForm(which, 0, false), 1, 0, 0, 0, x, terms.all[Term.Deepest]);
    if (terms.all[Term.Enough] !== 0) one(K.HasEnough, terms.all[Term.Enough]);
    if (!isCalled) this.plain(K.Deeper);
    else if (sole !== 0) one(K.IsSole, sole);
    this.admitOwner();
    const takes = terms.all[Term.Takes];
    if (takes !== 0) one(takes === 1 ? K.AreLaid : takes === 2 ? K.AreFew : K.AreSoMany, Math.max(takes - 3, 0));
    if (terms.all[Term.Tallies] !== 0) one(K.IsUnripe, terms.all[Term.Id]);
    if (isCalled && terms.all[Term.CalledAt] !== 0) one(K.IsCalled, terms.all[Term.CalledAt]);
    if (isCalled && this.isDeep) one(realm !== 0 ? K.EnterAmong : K.Enter, Math.max(realm - 1, 0));
    this.sized.push(this.plain(K.Open));
  }

  private keepAll(from: int, to: int): void {
    for (let r = from; r < to; r++) if (this.isNeeded(r, this.at - 1)) this.keep(r);
  }

  private call(n: i32): void {
    this.keepAll(0, FRAME);
    this.forgetMoves();
    const asked = g.op[n] === K.Call ? -1 : g.op[n] === K.Resume ? 4 : 1;
    for (let i = 0; i < AT_A_GATE; i++) {
      if (g.unit[8 * this.passed[i] + 2] !== 0 && fits(this.types[i], Type.Value)) continue;
      if (!fits(this.bring(g.input[4 * this.passed[i] + 1], i), i === asked ? reads[g.op[n] * 4 + 1] : Type.Value)) throw new Unfit("an argument does not fit");
    }
    this.move(0);
    this.empty(0, FRAME);
    const [wish, at] = [this.wish(n), 8 * n];
    const r = wish === NOWHERE || wish === asked || wish >= FLOATS ? 0 : wish;
    const it = this.stitch(quickForm(g.op[n], 0, false), r, asked < 0 ? g.unit[at + 2] : asked, g.unit[at + 3], g.op[n] === K.CallHeard ? g.unit[at + 4] : 0, g.unit[at + 5], g.unit[at + 6], g.unit[at + 7]);
    const [after, wasAside] = [this.loose, this.isAside];
    this.isAside = true;
    if (triesAgain[quickForm(g.op[n], 0, false) - 1] !== 0) this.tails[Tail.Never] = this.end(it, Word.Again, this.tails[Tail.Never]);
    this.loose = this.end(it, Word.Target);
    if (g.op[n] === K.Resume) this.stitch(long[K.HasStopped], this.load(g.input[4 * n + 2]));
    if (g.op[n] === K.Resume && g.input[4 * n + 3] !== 0) this.stitch(quickForm(K.SetDone, 0, false), this.load(g.input[4 * n + 3]), 0, 0, 0, 1);
    this.empty(0, FRAME);
    this.fail(n);
    [this.loose, this.isAside] = [after, wasAside];
    this.settle(r, n);
  }

  private wish(v: i32): int {
    let it = v;
    for (let left = 4; left > 0 && this.preferred[it] === NOWHERE && this.life.feeds[it] !== 0; left--) it = this.life.feeds[it];
    return this.preferred[it];
  }

  private settle(r: int, n: i32): void {
    if (g.isShort(n) && g.op[n] < N.Constant) return this.put(r, n, writes[g.op[n]]);
    this.put(r, n, withMark(g.op[n] < N.Constant && writes[g.op[n]] === Type.Ordinary ? Type.Ordinary : g.type[n], isSpread(g.type[n]) ? g.unit[8 * n + 5] : g.op[n] < N.Constant ? roomAtBirth[g.op[n]] : 0));
    if (g.op[n] >= N.Constant || roomAtBirth[g.op[n]] === 0 || isSpread(g.type[n])) return;
    this.isKnownAs(r, this.types[r] | TOLD);
    this.mindsTold = true;
    if (this.life.feeds[n] !== 0) this.prefer(this.life.feeds[n], r);
  }

  private rename(n: i32): void {
    const v = g.input[4 * n + 1];
    const from = this.load(v);
    const to = g.isConstant(v) || !this.life.isNeededAfter(v, this.at) ? from : this.take(g.isFloat(n), this.wish(n));
    const type = to !== from ? this.carry(n, to, from) : this.types[from];
    if (!g.isShort(n)) return this.settle(to, n);
    this.put(to, n, type);
    if (this.life.feeds[n] !== 0) this.prefer(this.life.feeds[n], to);
  }

  /** It takes nothing to get it from its operand. */
  private isThere(n: i32): boolean {
    const [v, op] = [g.input[4 * n + 1], g.op[n]];
    if (op === K.OfInt) return this.register[v] !== NOWHERE && this.types[this.register[v]] === Type.Value;
    return op === K.LongToBits && this.register[v] !== NOWHERE && !g.isConstant(v) && !this.life.isNeededAfter(v, this.at);
  }

  private spreadOut(n: i32): void {
    const from = this.load(g.input[4 * n + 2]), r = this.take(false, this.wish(n));
    if (!fits(this.types[from], reads[g.op[n] * 4 + 2])) throw new Unfit("it cannot be spread");
    this.locked |= 1 << r;
    const other = this.take(false, NOWHERE);
    this.stitch(quickForm(g.op[n], 0, false), r, other, from, 0, g.unit[8 * n + 5]);
    const number = g.unit[8 * n + 5];
    for (let p = 0; p < FLOATS && number < MARKED; p++) if (isClean(this.types[p]) && this.types[p] >> 8 === number) this.isKnownAs(p, Type.Int);
    this.settle(r, n);
    this.settle(other, g.next[n]);
    this.mindsSpread = true;
  }

  /** One after the other if they are not both what is usual */
  private fetchTwo(n: i32, other: i32): void {
    const [op, from, last] = [g.op[n], this.load(g.input[4 * n + 1]), Math.max(g.unit[8 * n + 5], g.unit[8 * other + 5])];
    if (!fits(this.types[from], reads[op * 4 + 1])) throw new Unfit(`an operand of ${op} does not fit`);
    const isList = op === K.GetNearFraction || op === K.GetNearMixed;
    if (!isList && roomIn(this.types[from]) <= last) {
      this.isKnownAs(from, withRoom(this.types[from], Math.min(Math.max(g.unit[8 * n + 7], last + 1), MOST_ROOM)));
      this.showRoom(from, this.types[from]);
    }
    const r = this.take(true, this.wish(n));
    this.locked |= 1 << r;
    const q = this.take(true, this.wish(other)), [lower, upper] = last === g.unit[8 * n + 5] ? [q, r] : [r, q];
    const isMixed = Math.max(op, g.unit[8 * other]) >= (isList ? K.GetNearMixed : K.GetSlotMixed);
    const form = isList ? quickForm(isMixed ? K.GetTwoNearMixed : K.GetTwoNear, 0, false) : sureForm(K.GetTwoSlots + ((op - K.GetSlotFraction) & 1) + (isMixed ? 2 : 0), 0, false);
    const both = this.stitch(form, lower & 7, upper & 7, from, 0, isList ? last - 1 : last);
    const [after, wasAside] = [this.loose, this.isAside];
    this.isAside = true;
    this.loose = this.end(both, Word.Again);
    for (const [it, to] of [[n, r], [other, q]]) {
      const one = this.stitch((isList ? quickForm : sureForm)(it === n ? op : g.unit[8 * it], 0, false), to & 7, from, 0, g.unit[8 * it + 4], g.unit[8 * it + 5]), next = this.loose;
      this.loose = this.end(one, Word.Again);
      this.leave(it, g.exit[n], Why.Unboxed);
      this.loose = next;
    }
    [this.loose, this.isAside] = [this.both(this.loose, after), wasAside];
    this.settle(r, n);
    this.settle(q, other);
  }

  private showRoomFor(n: i32): void {
    const [r, most] = [this.load(g.input[4 * n]), Math.min(g.unit[8 * n + 5] + 1, MOST_ROOM)];
    if (!fits(this.types[r], Type.Plain) || roomIn(this.types[r]) >= most) return;
    this.isKnownAs(r, withRoom(this.types[r], most));
    this.showRoom(r, this.types[r]);
  }

  /** The unit of the current node that names a word of the frame, or 0. */
  private kept = 0;

  private staysInFrame(n: i32, k: int): boolean {
    const [op, v] = [g.op[n], g.input[4 * n + k]];
    if (this.register[v] !== NOWHERE || g.isConstant(v) || keptForm(op, 0, false, false, k + 1) === 0 || (g.rep[n] === Rep.None && writes[op] !== 0)) return false;
    if (v === g.input[4 * n + ((k + 1) & 3)] || v === g.input[4 * n + ((k + 2) & 3)] || v === g.input[4 * n + ((k + 3) & 3)]) return false;
    if ((op === K.Add || op === K.Sub) && keptForm(K.SubWrap, 0, false, false, 3) * keptForm(K.SubWrap, 0, false, false, 2) * keptForm(K.AddWrap, 0, false, false, 3) === 0) return false;
    return this.isAtHome(v) && fits(g.isShort(v) ? Type.Int : this.types[this.home[v]], reads[op * 4 + k]) && !this.isWorthARegister(v, this.needsAnother(n, v));
  }

  /** For its result. */
  private needsAnother(n: i32, beside: i32): int {
    if (writes[g.op[n]] === 0 || g.isFloat(n) !== g.isFloat(beside)) return 0;
    for (let k = 1; k < 4; k++) {
      const v = g.input[4 * n + k];
      if (v > 0 && this.register[v] !== NOWHERE && g.isFloat(v) === g.isFloat(n) && !g.isConstant(v) && !this.life.isNeededAfter(v, this.at)) return 0;
    }
    return 1;
  }

  /** The place of the current node is known to be there. */
  private isProven = false;

  private hasMark(n: i32): boolean {
    const op = g.op[n], r = placeIn[op] === 0 ? NOWHERE : this.register[g.input[4 * n + placeIn[op] - 1]];
    if (r === NOWHERE || this.types[r] >> 6 === 0 || g.isConstant(this.holds[r])) return false;
    return this.types[r] === withMark(Type.Int, this.markOf(n)) && provenForm(op, 0, false, 0) !== 0;
  }

  private formOf(op: int, tie: int, hasNumber: boolean, isSure: boolean): int {
    if (this.isProven || this.isFresh) return provenForm(op, tie, hasNumber, this.kept);
    if (this.kept !== 0) return keptForm(op, tie, hasNumber, isSure, this.kept);
    return isSure ? sureForm(op, tie, hasNumber) : quickForm(op, tie, hasNumber);
  }

  /** Whether the last two units have one of them. */
  private loadOperands(n: i32): boolean {
    const [op, units] = [g.op[n], this.units];
    let hasNumber = false;
    this.kept = 0;
    for (let k = 1; k < 8; k++) units[k] = g.unit[8 * n + k];
    for (let k = 0; k < 4; k++) if (g.input[4 * n + k] > 0 && this.register[g.input[4 * n + k]] !== NOWHERE) this.locked |= 1 << this.register[g.input[4 * n + k]];
    this.isProven = this.hasMark(n);
    const count = this.isProven ? 0 : g.input[4 * n + 3];
    if (count > 0 && isSpread(g.type[count]) && this.register[count] === NOWHERE && keptForm(op, 0, false, false, 4) !== 0) units[(this.kept = 4)] = this.find(count) - FRAME;
    for (let k = 0; k < (this.kept === 4 || this.isProven ? 3 : 4); k++) {
      const v = g.input[4 * n + k];
      if (v <= 0) continue;
      if (numberFor[op] === k + 1 && g.isConstant(v) && quickForm(op, 0, true) !== 0) {
        hasNumber = true;
        units[6] = g.low[v] & 0xffff;
        units[7] = g.low[v] >>> 16;
        continue;
      }
      if (this.kept === 0 && this.staysInFrame(n, k)) {
        units[(this.kept = k + 1)] = this.home[v] - FRAME;
        continue;
      }
      const r = this.loadAs(v, reads[op * 4 + k], this.placeToClean(n, k));
      if (!fits(this.types[r], reads[op * 4 + k])) throw new Unfit(`an operand of ${op} does not fit`);
      units[k + 1] = r & 7;
    }
    return hasNumber;
  }

  private freeWord(): int {
    for (let r = 0; r < FLOATS; r++) if ((((this.locked | this.isPromised) >> r) & 1) === 0 && !this.isNeeded(r, this.at - 1) && !g.isConstant(this.holds[r])) return r;
    return NOWHERE;
  }

  /** For an integer that goes round */
  private placeToClean(n: i32, k: int): int {
    const v = g.input[4 * n + k], r = this.register[v];
    if (g.op[v] !== N.Phi || g.block[v] !== g.loop[g.block[n]] || r === NOWHERE || r >= FLOATS || isClean(this.types[r])) return NOWHERE;
    return [1, 2, 3].some(by => g.input[4 * n + ((k + by) & 3)] === v) ? NOWHERE : this.freeWord();
  }

  /** A word would have to be stored to get its register. */
  private isCrowded(): boolean {
    for (let r = 0; r < FLOATS; r++) if (((this.locked >> r) & 1) === 0 && (!this.isNeeded(r, this.at - 1) || this.isAtHome(this.holds[r]))) return false;
    return true;
  }

  /** The unit of one that can be fetched again, or 0. */
  private spareOperand(n: i32, hasNumber: boolean): int {
    for (let k = 1; k < 4; k++) {
      const v = g.input[4 * n + k], r = v > 0 ? this.register[v] : NOWHERE;
      if (r === NOWHERE || r >= FLOATS || g.isConstant(v) || !this.isAtHome(v) || (!g.isShort(v) && this.types[this.home[v]] !== this.types[r])) continue;
      if (v !== g.input[4 * n + (k % 3) + 1] && v !== g.input[4 * n + ((k + 1) % 3) + 1] && this.formOf(g.op[n], k + 1, hasNumber, false) !== 0) return k + 1;
    }
    return 0;
  }

  private isStillOfUse(v: i32): boolean {
    if (!g.isConstant(v)) return this.life.isNeededAfter(v, this.at);
    return ((this.isPromised >> this.register[v]) & 1) !== 0 || this.life.nextWanted(v, this.at + 1) < this.at + NEAR;
  }

  /** The unit in whose register the result goes, or 0. A product that is tested would have to be moved there afterwards. */
  private tieFor(n: i32, hasNumber: boolean, isQuick: boolean): int {
    if (g.rescue[n] > 0) return 0;
    const wish = this.wish(n);
    let tie = 0;
    for (let k = 3; k > 0; k--) {
      const v = g.input[4 * n + k];
      if (v <= 0 || this.register[v] === NOWHERE || g.isFloat(v) !== g.isFloat(n) || (hasNumber && numberFor[g.op[n]] === k + 1)) continue;
      if ((isQuick && quickForm(g.op[n], k + 1, hasNumber) === 0) || this.isStillOfUse(v)) continue;
      if (v === g.input[4 * n + (k % 3) + 1] || v === g.input[4 * n + ((k + 1) % 3) + 1]) continue;
      if (this.register[v] === wish) return k + 1;
      if (tie === 0 || k === 1) tie = k + 1;
    }
    if ((g.op[n] === K.Mul || g.op[n] === K.MulAnySign) && this.freeWord() !== NOWHERE) return 0;
    if (tie === 0 && isQuick && !g.isFloat(n) && this.isCrowded()) return this.spareOperand(n, hasNumber);
    const isBetter = wish !== NOWHERE && wish >> 3 === (g.isFloat(n) ? 1 : 0) && ((this.locked >> wish) & 1) === 0 && !this.isNeeded(wish, this.at - 1);
    return isBetter ? 0 : tie;
  }

  /** The register of the number that it stores, if that is the last of it */
  private spentBy(n: i32, isSure: boolean): int {
    if (quickForm(g.op[n], 1, false) === 0) return NOWHERE;
    let k = 3;
    while (k > 0 && !g.isShort(g.input[4 * n + k])) k--;
    const v = g.input[4 * n + k], r = this.register[v];
    const isAlone = v !== g.input[4 * n + ((k + 1) & 3)] && v !== g.input[4 * n + ((k + 2) & 3)] && v !== g.input[4 * n + ((k + 3) & 3)];
    return r !== NOWHERE && isClean(this.types[r]) && isAlone && !this.isStillOfUse(v) && this.formOf(g.op[n], 1, false, isSure) !== 0 ? r : NOWHERE;
  }

  private with(form: int): u32 {
    const u = this.units;
    return this.stitch(form, u[1], u[2], u[3], u[4], u[5], u[6], u[7]);
  }

  private computeElsewhere(n: i32): void {
    const op = g.op[n];
    this.loadOperands(n);
    for (let r = 0; r < FRAME; r++) if (this.isNeeded(r, g.rescue[n] > 0 ? this.at - 1 : this.at)) this.keep(r);
    this.empty(0, FRAME);
    let r = this.wish(n);
    const among = ~this.locked & (g.isFloat(n) ? 255 << FLOATS : 255);
    if (r === NOWHERE || ((among >> r) & 1) === 0) r = 31 - Math.clz32(among);
    if (writes[op] !== 0) this.units[1] = r & 7;
    const it = this.with(bare[op]);
    const [after, wasAside] = [this.loose, this.isAside];
    if (branches[op] !== 0) {
      this.isAside = true;
      this.loose = this.end(it, Word.Target);
      this.fail(n);
    }
    [this.loose, this.isAside] = [after, wasAside];
    if (writes[op] !== 0) this.settle(r, n);
  }

  /** If more is going to be needed, it is shown at once. */
  private hasRoom(n: i32, tie: int): boolean {
    const [op, slot] = [g.op[n], this.units[5]];
    const r = this.units[owners[op]];
    if (owners[op] === this.kept) return roomIn(this.types[FRAME + r]) > slot;
    const most = Math.min(fits(this.types[r], Type.Scope) ? this.needed[this.holds[r]] : g.unit[8 * n + 7], MOST_ROOM);
    if (roomIn(this.types[r]) > slot) return true;
    if (roomIn(withRoom(this.types[r], most)) <= slot + 1 || tie === owners[op]) return false;
    this.isKnownAs(r, withRoom(this.types[r], most));
    this.showRoom(r, this.types[r]);
    return true;
  }

  private compute(n: i32): void {
    const op = g.op[n];
    if (bare[op] !== 0) return this.computeElsewhere(n);
    const isCheck = g.rep[n] === Rep.None && writes[op] !== 0;
    const hasNumber = this.loadOperands(n);
    const isQuick = quickForm(op, 0, hasNumber) !== 0 && !altersTwin(n);
    if (!isQuick && long[op] === 0) throw new Unfit("one register has two names");
    if (isCheck && fits(this.types[this.units[2]], writes[op])) return;
    if (!isQuick && losesFloats[op] !== 0) {
      this.keepAll(FLOATS, FRAME);
      this.empty(FLOATS, FRAME);
    }
    let tie = isCheck ? 2 : writes[op] !== 0 ? this.tieFor(n, hasNumber, isQuick) : 0;
    const r = tie !== 0 ? this.register[g.input[4 * n + tie - 1]] : writes[op] !== 0 ? this.take(g.isFloat(n), this.wish(n)) : NOWHERE;
    if (r !== NOWHERE) this.units[1] = r & 7;
    if (tie === 3 && commutes(op)) [tie, this.kept, this.units[2], this.units[3]] = [2, this.kept === 2 ? 3 : this.kept, this.units[3], this.units[2]];
    const isSure = isQuick && (isOfField(op) ? this.isSeen : owners[op] !== 0 ? this.hasRoom(n, tie) : ((op >= K.GetInt8In && op < K.SetTrueIn) || op === K.GetSingleIn || op === K.SetSingleIn) && g.input[4 * n + 3] === 0);
    const spent = isQuick && writes[op] === 0 && !hasNumber ? this.spentBy(n, isSure) : NOWHERE;
    let form = isQuick ? this.formOf(op, spent === NOWHERE ? tie : 1, hasNumber, isSure) : long[op];
    let it = this.with(form);
    let after = this.loose;
    const wasAside = this.isAside;
    this.isAside = true;
    if (isQuick && triesAgain[form - 1] !== 0 && long[op] !== 0 && !this.isFresh) {
      this.loose = this.end(it, Word.Again);
      it = this.with((form = this.isProven ? provenForm(op, AT_LENGTH, false, 0) : long[op]));
      after = this.both(this.loose, after);
    }
    if (triesAgain[form - 1] !== 0) {
      this.loose = this.end(it, Word.Again);
      this.giveUp(n);
    }
    if (branches[op] !== 0 && form === long[op]) {
      this.loose = this.end(it, Word.Target);
      this.fail(n);
    } else if (op === K.Add || op === K.Sub) {
      this.loose = this.end(it, Word.Target);
      if (tie !== 0) this.with(this.formOf(op === K.Add || tie === 3 ? K.SubWrap : K.AddWrap, tie, hasNumber, false));
      this.giveUp(n);
    }
    [this.loose, this.isAside] = [after, wasAside];
    const owner = this.units[owners[op]];
    if (showsRoom[op] !== 0 && !isSure && owners[op] !== this.kept && this.units[5] < MOST_ROOM) this.isKnownAs(owner, withRoom(this.types[owner], this.units[5] + 1));
    const place = placeIn[op], isShown = place !== 0 && place !== this.kept && !this.isProven && !(hasNumber && numberFor[op] === place);
    if (isShown && (isSure || this.units[5] !== 0)) this.isKnownAs(this.units[place], withMark(Type.Int, this.markOf(n)));
    this.isProven = false;
    if (spent !== NOWHERE) this.put(spent, 0, Type.Raw);
    if (isCheck) this.isKnownAs(r, writes[op]);
    else if (r !== NOWHERE) this.settle(r, n);
  }

  /** The numbers for three stages each, and these */
  private readonly marks = new Map<number, int>();
  private readonly stages: Gc<u16[]> = [0, 0, 0];
  private isSeen = false;

  private markBy(n: i32): int {
    const goes = g.op[n] === K.GoToStage, first = g.unit[8 * n + (goes ? 7 : isBirth(g.op[n]) ? 3 : 6)];
    const [second, third] = goes || isBirth(g.op[n]) ? [first, first] : [g.unit[8 * n + 3], g.unit[8 * n + 4]], key = (first * 65536 + second) * 65536 + third;
    if (!this.marks.has(key) && this.marks.size < MOST_MARKS) this.marks.set(key, Math.trunc(this.stages.push(first, second, third) / 3) - 1);
    const mark = this.marks.get(key) ?? 0;
    if ((g.unit[8 * n + (isBirth(g.op[n]) ? 2 : 0)] & Staged.Lasts) !== 0) this.lasting.add(mark);
    return mark;
  }

  /** Those that are of use whatever is called */
  private readonly lasting = new Set<int>();

  /** What comes next looks at it. */
  private isLookedAt(n: i32): boolean {
    for (let at = g.next[n], left = 4; at !== 0 && left > 0; at = g.next[at], left--) {
      const op = g.op[at], isCheck = op < N.Constant && g.rep[at] === Rep.None && writes[op] !== 0;
      if (isOfField(op) ? holderOf(at) === n : isTest(op) ? g.input[4 * at] === n : isCheck && g.input[4 * at + 1] === n) return true;
    }
    return false;
  }

  /** To give up is the other way. */
  private testStage(b: i32, n: i32): void {
    const [r, at] = [this.load(g.input[4 * n]), 8 * n], isOne = g.unit[at + 3] === g.unit[at + 6] && g.unit[at + 4] === g.unit[at + 6];
    const mark = this.types[r] === Type.Value || isStaged(this.types[r]) ? this.markBy(n) : 0;
    const which = !isOne ? K.IsAtStages : (g.unit[at] & Staged.IsObject) !== 0 ? K.IsAtStage : K.IsAtStageIfAny;
    const it = this.stitch(quickForm(which, 0, false), r, 0, g.unit[at + 3], g.unit[at + 4], mark << 8, g.unit[at + 6]);
    const [before, rest] = [this.save(), this.end(it, Word.Again)];
    if (mark !== 0) this.isKnownAs(r, withMark(Type.Staged, mark));
    this.go(b, g.ways[b][0], 0);
    this.restore(before);
    this.loose = rest;
    this.go(b, g.ways[b][1], before);
  }

  /** It need not look, and what is `known` shows that. */
  private trusts(n: i32, known: int): boolean {
    if ((g.unit[8 * n] & Staged.IsShown) === 0 || !isStaged(known)) return false;
    const at = 3 * roomIn(known), isOwn = (it: u16): boolean => it === g.unit[8 * n + 6] || it === g.unit[8 * n + 3] || it === g.unit[8 * n + 4];
    const [first, second, third] = [this.stages[at], this.stages[at + 1], this.stages[at + 2]];
    return isOwn(first) && isOwn(second) && isOwn(third) && (long[g.op[n]] === 0 || (first === second && first === third));
  }

  private touch(n: i32): void {
    if ((g.op[n] === K.ValueInField || g.op[n] === K.ValueInFields) && this.isLookedAt(n)) g.op[n] += K.CellInField - K.ValueInField;
    const v = holderOf(n), unit = writes[g.op[n]] !== 0 ? 2 : 1;
    const known = g.isConstant(v) && this.register[v] === NOWHERE ? g.typeOfConstant(v) : this.types[this.find(v)];
    this.isSeen = this.trusts(n, known);
    const mark = this.isSeen ? roomIn(known) : known === Type.Value || isStaged(known) ? this.markBy(n) : 0;
    if (this.isSeen && g.op[n] >= K.ValueInFields && g.op[n] < K.PutCellInField) g.op[n] -= K.ValueInFields - K.ValueInField;
    if (this.isSeen) [g.unit[8 * n + 6], g.unit[8 * n + 3], g.unit[8 * n + 4]] = [this.stages[3 * mark], this.stages[3 * mark + 1], this.stages[3 * mark + 2]];
    g.unit[8 * n + 5] = (g.unit[8 * n + 5] & 255) | (mark << 8);
    this.isFresh = this.isSeen && isTold(known) && provenForm(g.op[n], 0, false, 0) !== 0;
    this.compute(n);
    this.isFresh = false;
    const place = this.kept === unit ? this.home[v] : this.register[v];
    if (mark !== 0 && place !== NOWHERE) this.isKnownAs(place, withMark(Type.Staged | (isStaged(known) ? known & TOLD : 0), mark));
  }

  private isFresh = false;

  /** The node has the two stages elsewhere: exits want to know how it was to be born. */
  private bearAtStage(n: i32): void {
    const [at, mark] = [8 * n, this.markBy(n)], born = g.unit[at + 6];
    [g.unit[at + 5], g.unit[at + 6], g.unit[at + 7]] = [mark << 8, g.unit[at + 3], g.unit[at + 4]];
    this.compute(n);
    g.unit[at + 6] = born;
    if (mark !== 0) this.isKnownAs(this.register[n], withMark(Type.Staged | TOLD, mark));
    this.mindsTold = true;
  }

  private forgetStages(): void {
    for (let p = 0; p < FRAME + this.slots; p++) if (isStaged(this.types[p]) && !this.lasting.has(roomIn(this.types[p]))) this.isKnownAs(p, Type.Value);
  }

  /** The next round has to begin with it as well. */
  private onlyWhatStays(head: i32, state: i32): void {
    const seen = new Map<i32, int>();
    for (let p = 0; p < FRAME + this.slots; p++) {
      const [v, type] = [this.valueIn(state, p), this.typeIn(state, p)];
      if (isStaged(type)) seen.set(v, (seen.get(v) ?? unmarked(type)) === unmarked(type) ? unmarked(type) : Type.Value);
    }
    for (let b = head; seen.size > 0 && b <= g.end[head]; b++) {
      for (let n = g.first[b]; n !== 0; n = g.next[n]) {
        const op = g.op[n], known = isOfField(op) || op === K.JStage ? seen.get(holderOf(n)) : undefined;
        if (runsAnything(op)) for (const [v, type] of seen) if (!this.lasting.has(roomIn(type))) seen.set(v, Type.Value);
        if (known !== undefined && !this.trusts(n, known) && known !== withMark(Type.Staged, this.markBy(n))) seen.set(holderOf(n), Type.Value);
        const tells = op < N.Constant && ((g.rep[n] === Rep.None && writes[op] !== 0) || goesByBadges(n) || op === K.Award || op === K.SetShape);
        for (let k = 4 * n; tells && k < 4 * n + 4; k++) if (seen.has(g.input[k])) seen.set(g.input[k], Type.Value);
      }
    }
    for (let p = 0; seen.size > 0 && p < FRAME + this.slots; p++) {
      const v = this.valueIn(state, p);
      if (isStaged(this.typeIn(state, p)) && seen.get(v) === Type.Value) this.want(state, p, v, Type.Value);
    }
  }

  /** The next node tells all that it does. */
  private isToldByBadge(check: i32): boolean {
    const next = g.next[check];
    if (g.op[check] !== K.AsPlain && g.op[check] !== K.AsRoomy) return false;
    if (!goesByBadges(next) || isTest(g.op[next]) || g.input[4 * next] !== g.input[4 * check + 1]) return false;
    return g.exit[next] === g.exit[check] || !fits(this.types[this.find(g.input[4 * next])], Type.Plain);
  }

  /** Returns the ways on which one has been found. What follows is for the others, in block `key`. */
  private askBadges(n: i32, r: int, op: K, key: i32, isAside: boolean): i32 {
    let found = 0;
    for (let k = 0; k < g.unit[8 * n + 3]; k++) {
      const it = this.stitch(quickForm(op, 2, false), r, r, 0, 0, 0, 0, g.unit[8 * n + 5 + k]);
      found = this.both(this.loose, found);
      this.loose = this.end(it, Word.Again);
      [this.key, this.isAside] = [key, isAside];
    }
    return found;
  }

  private shows(n: i32, r: int): void {
    let least = 255;
    for (let k = 0; k < g.unit[8 * n + 3]; k++) least = Math.min(least, roomOfBadge(g.unit[8 * n + 5 + k]));
    const had = fits(this.types[r], Type.Plain) ? this.types[r] : 0;
    this.isKnownAs(r, withRoom(Type.Ordinary | (had & TOLD), Math.max(least, roomIn(had))));
    if (g.unit[8 * n + 3] > 1) this.declareWhatIsNeeded();
  }

  private declareWhatIsNeeded(): i32 {
    const state = this.blank();
    for (let p = 0; p < FRAME + this.slots; p++) if (g.isConstant(this.holds[p]) || this.isNeeded(p, this.at - 1)) this.want(state, p, this.holds[p], unmarked(this.types[p]));
    this.restore(state);
    this.declare(state);
    return state;
  }

  /** It may not have got it yet. Returns the ways on which it is found. `check`: what has been left out ahead of it, or 0. */
  private askAgain(n: i32, r: int, check: i32): i32 {
    let found = 0;
    if (check !== 0 && g.exit[check] !== g.exit[n]) {
      const it = this.stitch(quickForm(g.op[check], 2, false), r, r), after = this.loose;
      this.loose = this.end(it, Word.Again);
      this.giveUp(check);
      this.loose = after;
    }
    if (g.unit[8 * n + 1] !== 0) {
      this.plain(K.TakeBadge, r);
      found = this.askBadges(n, r, K.AsBadgedIfAny, this.key, true);
    }
    for (let k = 0; k < g.unit[8 * n + 3]; k++) {
      const it = this.stitch(k === 0 ? long[K.AsBadged] : quickForm(K.AsBadgedIfAny, 2, false), r, r, 0, 0, 0, 0, g.unit[8 * n + 5 + k]);
      found = this.both(this.loose, found);
      this.loose = this.end(it, Word.Again);
    }
    this.giveUp(n);
    return found;
  }

  private checkBadges(n: i32, check: i32): void {
    if (this.asked.has(n)) return;
    this.asked.add(n);
    const [r, wasAside] = [this.load(g.input[4 * n]), this.isAside];
    const found = this.askBadges(n, r, K.AsBadged, this.key, true);
    [this.loose, this.isAside] = [this.both(this.askAgain(n, r, check), found), wasAside];
    this.shows(n, r);
  }

  /** Ahead of the test that leads to them */
  private readonly asked = new Set<i32>();
  /** By the first of several tests: its state, and its stitch. */
  private readonly rows = new Map<i32, Gc<i32[]>>();

  private testBadges(b: i32, n: i32): void {
    const r = this.load(g.input[4 * n]);
    if (g.unit[8 * n + 4] !== 0) this.rows.set(n, [this.declareWhatIsNeeded(), this.count | 0]);
    const before = this.save(), other = g.ways[b][1];
    const found = this.askBadges(n, r, g.unit[8 * n + 4] === AMONG_ANYTHING ? K.AsBadgedIfAny : K.AsBadged, other, g.isAside[other]), rest = this.loose;
    this.loose = found;
    this.shows(n, r);
    this.go(b, g.ways[b][0], 0);
    this.restore(before);
    this.loose = rest;
    this.go(b, other, before);
  }

  /** And the tests are made again, if all is where it was. */
  private award(n: i32): void {
    const r = this.load(g.input[4 * n]);
    const [state, first] = this.rows.get(g.unit[8 * n + 6] | (g.unit[8 * n + 7] << 16))!;
    let isSame = true;
    for (let p = 0; p < FRAME + this.slots; p++) isSame &&= this.valueIn(state, p) === 0 || (this.holds[p] === this.valueIn(state, p) && fits(this.types[p], this.typeIn(state, p)));
    const quick = this.stitch(quickForm(K.Award, 0, false), r, 0, 0, 0, g.unit[8 * n + 5]);
    const [after, wasAside] = [this.loose, this.isAside];
    this.isAside = true;
    this.loose = this.end(quick, Word.Again);
    const slow = this.stitch(long[K.Award], r, 0, 0, 0, g.unit[8 * n + 5]), rest = this.both(this.loose, after);
    this.loose = this.end(slow, Word.Target);
    if (isSame) this.tie(first >>> 0);
    [this.loose, this.isAside] = [this.both(this.loose, rest), wasAside];
  }

  private setShape(n: i32): void {
    const [r, badge] = [this.load(g.input[4 * n]), g.unit[8 * n + 7]];
    const [known, other] = [this.types[r], g.unit[8 * n + 6]];
    if (other === 0 && fits(known, withRoom(Type.Ordinary, roomOfBadge(badge)))) g.op[n] = isTold(known) ? K.PutBadged : K.SetBadged;
    else if (fits(known, Type.Ordinary)) [g.op[n], g.unit[8 * n + 6], g.unit[8 * n + 7]] = [K.SetAndAward, badge, other];
    this.compute(n);
  }

  /** What the tests take that it makes for the collector */
  private priceOf(n: i32): int {
    const op = g.op[n];
    if (op === K.SetShape) return g.unit[8 * n + 7] !== 0 && g.unit[8 * n + 6] === 0 ? TO_TELL : 0;
    if (g.unit[8 * n + 5] >= MOST_TOLD) return 0;
    return op === K.SetWithin || op === K.SetVar ? TO_TELL : isStore(op) ? 1 : 0;
  }

  private readonly shares: Gc<Float64Array> = new Float64Array(BLOCKS_AHEAD);

  /** From `n` on, until the collector may run. */
  private savedByTelling(b: i32, n: i32): number {
    const [o, shares] = [g.input[4 * n], this.shares];
    let sum = 0;
    shares.fill(0);
    shares[0] = 1;
    for (let at = b; at < Math.min(b + BLOCKS_AHEAD, g.blocks); at++) {
      const share = shares[at - b];
      let it = at === b ? n : g.first[at];
      if (share === 0 || (at > b && (g.loop[at] === at || g.from[at].some(from => from < b)))) continue;
      for (; it !== 0 && !letsIn(g.op[it]); it = g.next[it]) if (g.input[4 * it] === o && g.op[it] < N.Constant) sum += share * this.priceOf(it);
      const ways = it !== 0 ? 0 : g.ways[at].reduce<int>((count, to) => count + (g.isAside[to] ? 0 : 1), 0);
      for (const to of g.ways[at]) if (ways > 0 && to > at && to < b + BLOCKS_AHEAD && !g.isAside[to]) shares[to - b] += share / ways;
    }
    return sum;
  }

  private write(b: i32, n: i32): void {
    const r = this.priceOf(n) === 0 ? NOWHERE : this.load(g.input[4 * n]);
    if (r !== NOWHERE && !isTold(this.types[r]) && !this.isAside && this.savedByTelling(b, n) > TO_TELL + 0.4) {
      this.tell(r, this.types[r]);
      this.isKnownAs(r, this.types[r] | TOLD);
    }
    if (r !== NOWHERE && isTold(this.types[r])) g.op[n] += storesTwo(g.op[n]) ? 1 : g.op[n] >= K.SetVar ? K.PutVar - K.SetVar : K.PutWithin - K.SetWithin;
    this.compute(n);
  }

  /** What the loop writes to, if the collector does not run in it as a rule */
  private writtenIn(head: i32): Set<i32> {
    const all = new Set<i32>();
    for (let b = head; b <= g.end[head]; b++) {
      for (let n = g.isAside[b] ? 0 : g.first[b]; n !== 0; n = g.next[n]) {
        if (letsIn(g.op[n])) return new Set<i32>();
        if (g.op[n] < N.Constant && this.priceOf(n) !== 0) all.add(g.input[4 * n]);
      }
    }
    return all;
  }

  private bear(n: i32): void {
    this.compute(n);
    if (g.unit[8 * n + 6] !== 0) this.stitch(quickForm(K.SetBorn, 0, false), this.register[n], 0, 0, 0, g.unit[8 * n + 6]);
  }

  /** It seldom has the second shape. */
  private checkMostly(n: i32): void {
    const [r, form] = [this.load(g.input[4 * n]), quickForm(K.HasShape, 0, false)];
    const first = this.stitch(form, r, 0, 0, 0, g.unit[8 * n + 5]);
    const [after, wasAside] = [this.loose, this.isAside];
    this.isAside = true;
    this.loose = this.end(first, Word.Again);
    const second = this.stitch(form, r, 0, 0, 0, g.unit[8 * n + 6]);
    const both = this.both(this.loose, after);
    this.loose = this.end(second, Word.Again);
    this.giveUp(n);
    [this.loose, this.isAside] = [both, wasAside];
  }

  /** The check of what is tested with which that way begins, if all that passes it goes there. */
  private checkAfter(b: i32, n: i32, way: int): i32 {
    for (let to = g.ways[b][way]; to > b && g.from[to].length === 1 && g.phis[to].length === 0 && !g.isAside[to]; to = g.ways[to][0]) {
      const first = g.first[to], op = g.op[first];
      if (op === N.Goto) continue;
      const isCheck = op < N.Constant && g.rep[first] === Rep.None && writes[op] !== 0 && g.input[4 * first + 1] === g.input[4 * n];
      if (!isCheck || g.exit[first] <= 0 || wayOf(g.op[n], writes[op]) !== way) return 0;
      const has = this.types[this.load(g.input[4 * n])];
      return fits(has, writes[op]) && !fits(writes[op], has) ? 0 : first;
    }
    return 0;
  }

  /** What fails is left. */
  private checkAhead(b: i32, check: i32, way: int): void {
    const r = this.load(g.input[4 * check + 1]);
    const before = this.save();
    if (this.isToldByBadge(check)) {
      const other = g.ways[b][1 - way], isAside = (g.isAside[other] ||= other < g.ways[b][way] && g.op[g.first[other]] === N.Goto);
      const found = this.askBadges(g.next[check], r, K.AsBadgedIfAny, other, isAside), rest = this.loose;
      this.loose = found;
      this.goOnShown(b, way, check, r);
      this.restore(before);
      this.loose = rest;
      return;
    }
    const it = this.stitch(quickForm(g.op[check], 2, false), r, r);
    this.isKnownAs(r, writes[g.op[check]]);
    this.go(b, g.ways[b][way], 0);
    this.restore(before);
    this.loose = this.end(it, Word.Again);
    this.key = g.ways[b][1 - way];
    this.isAside = g.isAside[this.key] ||= this.key < g.ways[b][way] && g.op[g.first[this.key]] === N.Goto;
  }

  private goOnShown(b: i32, way: int, check: i32, r: int): void {
    this.shows(g.next[check], r);
    this.asked.add(g.next[check]);
    this.go(b, g.ways[b][way], 0);
  }

  private failAhead(b: i32, way: int, check: i32, state: i32): void {
    if (!this.isToldByBadge(check)) return this.giveUp(check);
    const r = this.register[g.input[4 * check + 1]];
    this.loose = this.askAgain(g.next[check], r, check);
    this.goOnShown(b, way, check, r);
    this.restore(state);
  }

  /** What the next round wants in registers that are free, so that the way back is one jump */
  private moveAhead(back: i32): void {
    const state = this.states[g.ways[back][0]];
    this.follow(back, g.ways[back][0]);
    for (let left = 2 * FRAME; left > 0; left--) {
      const p = left % FRAME, v = this.meant(this.valueIn(state, p));
      if (v === 0 || this.holds[p] === v || this.isNeeded(p, this.at - 1)) continue;
      const from = g.isConstant(v) && this.register[v] === NOWHERE ? NOWHERE : this.find(v), type = from === NOWHERE ? g.typeOfConstant(v) : this.types[from];
      if (isSpread(type) || (from !== NOWHERE && from < FRAME && this.meant(this.valueIn(state, from)) === v)) continue;
      const now = from === NOWHERE ? this.materialize(v, p) : this.carry(v, p, from);
      if (from !== NOWHERE && from < FRAME) this.put(from, 0, Type.Raw);
      this.put(p, v, now);
    }
  }

  private test(b: i32, n: i32): void {
    const isWorthIt = g.ways[b][0] > b && g.ways[b][1] > b && g.op[n] >= K.JUndefined && g.op[n] <= K.JNotClosure;
    const checks = [isWorthIt ? this.checkAfter(b, n, 0) : 0, isWorthIt ? this.checkAfter(b, n, 1) : 0];
    const way = checks[0] !== 0 ? 0 : 1;
    if (checks[way] !== 0) this.checkAhead(b, checks[way], way);
    if (checks[way] !== 0 && saysNoMore(g.op[n])) return this.go(b, g.ways[b][1 - way], 0);
    for (const [k, to] of g.ways[b].entries()) if (to > b && g.op[g.first[to]] === N.Goto && g.ways[to][0] <= b && g.ways[b][1 - k] > g.end[g.ways[to][0]]) this.moveAhead(to);
    const hasNumber = this.loadOperands(n);
    const it = this.with(this.formOf(g.op[n], 0, hasNumber, false));
    this.tests.push(it, this.formOf(K.JLt + ((g.op[n] - K.JLt) ^ 1), 0, hasNumber, false));
    const [state, after, wasAside] = [this.save(), this.loose, this.isAside];
    let [holds, fails] = [this.end(it, Word.Target), after];
    if (long[g.op[n]] !== 0) {
      this.isAside = true;
      this.loose = this.end(it, Word.Again);
      holds = this.end(this.with(long[g.op[n]]), Word.Target, holds);
      fails = this.both(this.loose, fails);
      this.isAside = wasAside;
    }
    for (const k of [0, 1]) {
      this.loose = k === 0 ? holds : fails;
      this.isAside = wasAside || checks[k] !== 0;
      if (checks[k] !== 0) this.failAhead(b, k, checks[k], state);
      else this.go(b, g.ways[b][k], state);
    }
  }

  /** Among the rows from `starts[from]` up to `starts[to]`. The processor learns from tests what it does not learn from a jump. */
  private halve(r: int, ways: i32[], starts: int[], from: int, to: int, rows: Map<i32, i32>): void {
    const way = ways[starts[from]];
    if (to - from === 1) return void rows.set(way, this.both(this.loose, rows.get(way) ?? 0));
    const isSingle = to - from <= 5 && to - from >= 3 && starts[from + 2] - starts[from + 1] === 1 && ways[starts[from + 2]] === way;
    const [op, at] = isSingle ? [K.JEq, from + 1] : [K.JNotBelow, (from + to) >> 1];
    const it = this.stitch(quickForm(op, 0, true), r & 7, 0, 0, 0, 0, starts[at], 0), holds = this.end(it, Word.Target);
    this.tests.push(it, quickForm(isSingle ? K.JNe : K.JBelow, 0, true));
    this.halve(r, ways, starts, isSingle ? at + 1 : from, isSingle ? to : at, rows);
    this.loose = holds;
    this.halve(r, ways, starts, at, isSingle ? at + 1 : to, rows);
  }

  private choose(b: i32, n: i32): void {
    const [r, ways, rows, starts] = [this.loadAs(g.input[4 * n], Type.Int), g.ways[b], new Map<i32, i32>(), [] as int[]];
    for (const [k, to] of ways.entries()) if (k === 0 || to !== ways[k - 1]) starts.push(k);
    const isHalved = starts.length > 1 && starts.length <= (g.unit[8 * n + 5] || MOST_HALVED);
    if (!isHalved) this.plain(K.Table, r), (this.tails[Tail.Never] = this.both(this.loose, this.tails[Tail.Never]));
    const state = this.save();
    if (isHalved) this.halve(r, ways, starts, 0, starts.length, rows);
    for (let k = 0; k < ways.length && !isHalved; k++) {
      this.loose = 0;
      this.stitch(ROW + 1);
      rows.set(ways[k], this.both(this.loose, rows.get(ways[k]) ?? 0));
    }
    for (const [to, loose] of rows) {
      this.loose = loose;
      this.go(b, to, state);
    }
  }

  /** Ahead of a node of which some ways leave it as it is and others do not. */
  private dropSpread(): void {
    let has = false;
    for (let p = 0; p < FRAME + this.slots; p++) has ||= isSpread(this.types[p]);
    if (!has) return;
    const state = this.blank();
    for (let p = 0; p < FRAME + this.slots; p++) {
      if (!g.isConstant(this.holds[p]) && !this.isNeeded(p, this.at - 1)) continue;
      if (isSpread(this.types[p])) throw new Unfit("what is spread is lost");
      this.want(state, p, this.holds[p], unmarked(this.types[p]));
    }
    this.restore(state);
    this.declare(state);
  }

  private node(b: i32, n: i32): void {
    const op = g.op[n];
    if (letsIn(op)) this.forgetTold();
    if (this.marks.size > 0 && runsAnything(op)) this.forgetStages();
    if (this.mindsSpread && op < N.Constant && disturbs[op] !== 0 && !isCall(op)) this.dropSpread();
    if (op === N.Given) this.put(g.unit[8 * n + 1], n, Type.Value);
    else if (op === N.Argument) this.passed[g.unit[8 * n + 1]] = n;
    else if (op === N.Goto) this.go(b, g.ways[b][0], 0);
    else if (op === K.Enter) this.enter(n);
    else if (isCall(op)) this.call(n);
    else if (op === K.Move || this.isThere(n)) this.rename(n);
    else if (op === K.RoomWithin) this.showRoomFor(n);
    else if (op >= K.Spread && op <= K.SpreadDoubles) this.spreadOut(n);
    else if (op === N.Beside) return;
    else if ((isNumberInField(op) || op === K.GetNearFraction || op === K.GetNearMixed) && g.op[g.next[n]] === N.Beside) this.fetchTwo(n, g.next[n]);
    else if (op === K.Return) this.goBack(this.load(g.input[4 * n]));
    else if (op === K.Leave) this.leave(n, g.exit[n], g.why[n]);
    else if (op === K.Never) this.toTail(Tail.Never);
    else if (op === K.Table) this.choose(b, n);
    else if (goesByBadges(n)) isTest(op) ? this.testBadges(b, n) : this.checkBadges(n, 0);
    else if (op === K.Award) this.award(n);
    else if (op === K.Spell) this.spell(n);
    else if (op === K.JStage) this.testStage(b, n);
    else if (isTest(op)) this.test(b, n);
    else if (op === K.HasShapeOf2 && g.unit[8 * n + 2] !== 0) this.checkMostly(n);
    else if (op === K.SetShape && g.unit[8 * n + 7] !== 0) this.setShape(n);
    else if (isStore(op)) this.write(b, n);
    else if ((op >= K.New2 && op <= K.With16) || (op >= K.New20 && op <= K.New28)) this.bear(n);
    else if (isOfField(op)) this.touch(n);
    else if (isBirth(op)) this.bearAtStage(n);
    else if (this.isToldByBadge(n)) this.checkBadges(g.next[n], n);
    else if (op !== K.Note || this.isDeep) this.compute(n);
  }

  // ── the result ──

  plan: Gc<Uint32Array> = new Uint32Array(0);
  private readonly room = new Pool();
  known: Gc<Uint8Array> = new Uint8Array(0);

  private beginTail(which: Tail): boolean {
    this.loose = this.tails[which];
    if (this.loose !== 0) this.declare(this.blank());
    return this.loose !== 0;
  }

  private finish(): void {
    [this.key, this.isAside, this.mindsSpread] = [g.blocks, true, false];
    if (this.beginTail(Tail.Unwind)) {
      this.leave(0, 0, Why.Thrown);
    }
    if (this.beginTail(Tail.Back)) {
      this.want(this.declared[this.declared.length - 1], 0, 0, Type.Value);
      this.goBack(0);
    }
    if (this.beginTail(Tail.Never)) this.plain(K.Never);
    const [words, size] = [this.words, this.slots | 1];
    for (const it of this.sized) words[it * Word.Count] = (words[it * Word.Count] | (size << 16)) >>> 0;
    const known: Gc<Uint8Array> = new Uint8Array(this.declared.length * 2 * PLACES);
    this.known = known;
    for (const [i, state] of this.declared.entries()) {
      const at = 2 * i * PLACES;
      for (let p = 0; p < FRAME + size; p++) [known[at + p], known[at + PLACES + p]] = [this.typeIn(state, p) & 63, markIn(this.typeIn(state, p)) | (isTold(this.typeIn(state, p)) ? TOLD >> 6 : 0)];
      known[at + PLACES - 1] = size;
    }
    this.arrange();
  }

  /** By blocks. */
  private arrange(): void {
    if (this.plan.length < this.words.length) this.plan = new Uint32Array(this.words.length);
    const words = this.words, keys = this.keys.all, count = this.count;
    this.room.size = 0;
    this.room.take(g.blocks + 2 + 2 * count);
    this.room.all.fill(0, 0, g.blocks + 2);
    const starts = this.room.all.subarray(0, g.blocks + 2), order = this.room.all.subarray(g.blocks + 2), follows = this.room.all.subarray(g.blocks + 2 + count);
    for (let i = 0; i < count; i++) starts[keys[i] + 1]++;
    for (let b = 0; b <= g.blocks; b++) starts[b + 1] += starts[b];
    for (let i = 0; i < count; i++) order[i] = starts[keys[i]]++;
    const plan = this.plan;
    for (let i = 0; i < count; i++) {
      const [from, to] = [i * Word.Count, order[i] * Word.Count];
      if ((words[from] & ROW) !== ROW && triesAgain[words[from] & ROW] !== 0 && words[from + Word.Again] === 0) throw new Unfit("a loose end");
      for (let k = 0; k < Word.Next; k++) plan[to + k] = words[from + k];
      for (let k = Word.Next; k < Word.Count; k++) plan[to + k] = order[words[from + k]];
    }
    const last = [0, 0];
    for (let i = count - 1; i >= 0; i--) {
      const region = (plan[i * Word.Count + Word.Place] & ASIDE) !== 0 ? 1 : 0;
      follows[i] = last[region];
      last[region] = i;
    }
    for (let k = 0; k < this.tests.length; k += 2) {
      const at = order[this.tests[k]] * Word.Count;
      if (plan[at + Word.Target] !== follows[order[this.tests[k]]] || this.tests[k + 1] === 0) continue;
      plan[at] = ((plan[at] & 0xffff0000) | (this.tests[k + 1] - 1)) >>> 0;
      [plan[at + Word.Next], plan[at + Word.Target]] = [plan[at + Word.Target], plan[at + Word.Next]];
    }
  }
}

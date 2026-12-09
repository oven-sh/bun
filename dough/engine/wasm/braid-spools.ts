"use dough";
// What the registers of the processor have while a function is braided.
import { ctz64, int, makeRoom, popcount64, u64, wrapU64 } from "dough";
import { but, Flow, Forms, HALF, In, key, one, Op } from "./index.ts";

const SPOOLS = 2 * HALF;
const DOOR = 0x80000000;
export const NO_STENCIL_AT_ALL = 0xffff;
const LOOKS_AHEAD = 48;
const MOST_SPARE = 3;
/** In the first way of a stitch */
const SHIFT_OF_SMALL = 24;

/** Where a stitch leads, times four, plus this. */
export const enum To {
  Next,
  Instruction,
  Main,
  Aside,
}

export class State {
  /** By spool: the number of what it has, or -1. */
  readonly held = new Int8Array(SPOOLS);
  /** The frame does not have these. */
  owed: u64 = 0n;
  /** They are vectors. */
  wide: u64 = 0n;
  /** They are structs or `NOTHING`, and these are known to be something. */
  tight: u64 = 0n;
  firm: u64 = 0n;

  constructor() {
    this.held.fill(-1);
  }

  copy(): State {
    const it = new State();
    it.held.set(this.held);
    it.owed = this.owed;
    it.wide = this.wide;
    it.tight = this.tight;
    it.firm = this.firm;
    return it;
  }

  get all(): u64 {
    let all: u64 = 0n;
    for (const n of this.held) if (n >= 0) all |= one(n);
    return all;
  }
}

export const NOWHERE = new State();

class Loop implements Value {
  constructor(
    readonly head: State,
    readonly wanted: u64,
    readonly end: int,
  ) {}
}

export abstract class Spools {
  protected readonly code: Fixed<u16>;
  protected readonly forms: Forms;
  protected readonly main: u32[] = [];
  protected readonly aside: u32[] = [];
  protected readonly doors: u32[] = [];
  protected isAside = false;
  protected now = new State();
  /** By number: the spool that has it or -1, the one that last had it. */
  protected readonly spools = new Int8Array(64);
  protected readonly lately = new Int8Array(64);
  // By instruction.
  protected readonly states: (State | null)[] = [];
  protected readonly starts: Int32Array;
  protected readonly loops: Loop[] = [];
  protected loop = new Loop(NOWHERE, 0n, 1 << 30);
  /** Spools that the instruction at hand needs. */
  protected locked = 0;
  protected readonly units = new Uint16Array(8);
  /** Spools whose upper half is clear, and above them those with structs. And what holds on a way that leads back to `rejoined`. */
  protected small = 0;
  private smallAside = 0;
  private rejoined = -1;
  /** The spool that the next stitch overwrites without having looked into it, or -1 */
  protected spoiled = -1;
  /** The loops that have got a gate, in that order */
  readonly rounds: u32[] = [];

  constructor(
    protected readonly flow: Flow,
    private readonly newGate: () => u32,
    /** Other threads can make the memory grow. */
    protected readonly isShared: boolean,
  ) {
    this.code = flow.code;
    this.forms = flow.forms;
    this.starts = new Int32Array(flow.count);
    this.spools.fill(-1);
    this.lately.fill(-1);
    makeRoom(this.states, flow.count >>> 0), makeRoom(this.main, Math.imul(flow.count, 12) >>> 0);
    for (let i = 0; i < flow.count; i++) this.states.push(null);
  }

  // ── stitches ──

  protected get here(): int {
    return this.isAside ? (this.aside.length >>> 1) + To.Aside : (this.main.length >>> 1) + To.Main;
  }

  /** With `units`. */
  protected stitch(usual: u16, place: u32, target: int = 0, again: int = 0): void {
    const u = this.units, to = this.isAside ? this.aside : this.main, stencil = this.forms.bestFor(usual, u, this.small);
    to.push((stencil | (u[1] << 16)) >>> 0, (u[2] | (u[3] << 16)) >>> 0, (u[4] | (u[5] << 16)) >>> 0, (u[6] | (u[7] << 16)) >>> 0);
    to.push(place, (To.Next | (this.small << SHIFT_OF_SMALL)) >>> 0, (target | ((this.small >> 8) << SHIFT_OF_SMALL)) >>> 0, again >>> 0);
    this.small = this.forms.smallAfter(stencil, u, this.small);
    if (this.here === this.rejoined) this.small &= this.smallAside;
    if (!this.isAside) this.spoiled = -1;
  }

  /** From what lies apart to where the main line is about to get */
  protected rejoin(after: int): void {
    this.plain(Op.Jump, 0, after);
    this.smallAside = this.small;
    this.rejoined = after;
  }

  private spoolsWith(some: u64): int {
    let all = 0;
    for (let s = 0; s < HALF && some !== 0n; s++) if (this.now.held[s] >= 0 && (some & one(this.now.held[s])) !== 0n) all |= 1 << s;
    return all;
  }

  private get pointersHeld(): int {
    return this.spoolsWith(this.flow.pointers) | (this.spoolsWith(this.now.tight) << 8);
  }

  /** For where the next stitch goes if it gives up */
  protected get structsKept(): int {
    return (this.spoolsWith(this.now.tight) & ~(this.spoiled < 0 ? 0 : 1 << this.spoiled)) << 8;
  }

  protected pair(op: Op, a: int, b: int, place: u32 = 0, again: int = 0): void {
    this.units[1] = a;
    this.units[2] = b;
    this.stitch(this.forms.inSpools(op), place, 0, again);
  }

  protected isTight(n: int): boolean {
    return (this.now.tight & one(n)) !== 0n;
  }

  protected holdStruct(spool: int, n: int, isFirm: boolean): void {
    this.hold(spool, n);
    this.now.tight |= one(n);
    if (isFirm) this.now.firm |= one(n);
  }

  /** From the frame, or in place */
  private cut(spool: int, from: In, register: int): void {
    this.units[1] = spool;
    this.units[2] = register;
    this.stitch(this.forms.stencil(Op.ZeroExtend32, key(In.Word, from)), 0);
  }

  protected keepSmall(spool: int, n: int): void {
    if (spool < HALF && ((this.small >> spool) & 1) === 0 && (this.flow.pointers & one(n)) !== 0n) this.cut(spool, In.First, spool);
  }

  protected plain(op: Op, place: u32, target: int = 0, again: int = 0): void {
    this.stitch(this.forms.stencil(op, 0), place, target, again);
  }

  protected unitsOf(pc: u32): void {
    for (let k = 1; k < 8; k++) this.units[k] = this.code[pc + k];
  }

  protected move(to: In, a: int, from: In, b: int): void {
    this.units[1] = a;
    this.units[2] = b;
    this.stitch(this.forms.stencil(to === In.Vector || from === In.Vector ? Op.MovWide : Op.Mov, key(to, from)), 0);
  }

  protected constant(register: int, value: u64): void {
    this.units[1] = register;
    for (let k = 0; k < 4; k++) this.units[k + 2] = int((value >> u64(k * 16)) & 0xffffn);
    this.plain(value < 0x80000000n ? Op.Small : Op.Const64, 0);
  }

  protected kindOf(spool: int, isWide: boolean = false): In {
    return spool < HALF ? In.Word : isWide ? In.Vector : In.Double;
  }

  protected isWide(n: int): boolean {
    return (this.now.wide & one(n)) !== 0n;
  }

  /** What `make` writes lies apart, and leaves the state as it is. Where it begins. */
  protected apart(make: () => void, smallThere: int = 0): int {
    const [before, spools, small] = [this.now, this.spools.slice(), this.small];
    this.now = before.copy();
    this.small = smallThere;
    this.isAside = true;
    const start = this.here;
    make();
    this.isAside = false;
    this.now = before;
    this.small = small;
    this.spools.set(spools);
    return start;
  }

  // ── spools ──

  protected hold(spool: int, n: int, isWide: boolean = false): void {
    if (isWide) this.now.wide |= one(n);
    this.now.held[spool] = n;
    this.spools[n] = this.lately[n] = spool;
  }

  protected drop(spool: int): void {
    const n = this.now.held[spool];
    if (n < 0) return;
    this.now.held[spool] = this.spools[n] = -1;
    this.now.owed = but(this.now.owed, one(n));
    this.now.wide = but(this.now.wide, one(n));
    this.now.tight = but(this.now.tight, one(n));
    this.now.firm = but(this.now.firm, one(n));
  }

  protected store(n: int): void {
    if (this.isTight(n)) this.putAway(this.flow.registers[n], this.spools[n], (this.now.firm & one(n)) !== 0n);
    else this.move(In.Window, this.flow.registers[n], this.kindOf(this.spools[n], this.isWide(n)), this.spools[n] & 7);
    this.now.owed = but(this.now.owed, one(n));
  }

  protected putAway(register: int, spool: int, isFirm: boolean): void {
    this.pair(isFirm ? Op.PutBack : Op.Loosen, register, spool);
  }

  /** As it is there */
  protected loadLike(state: State, spool: int): void {
    const n = state.held[spool];
    if ((state.tight & one(n)) === 0n) return this.load(spool, n, (state.wide & one(n)) !== 0n);
    this.pair(Op.Tighten, spool, this.flow.registers[n]);
    this.holdStruct(spool, n, (state.firm & one(n)) !== 0n);
  }

  protected load(spool: int, n: int, isWide: boolean = false): void {
    if (isWide) this.storeAll(this.flow.only(this.flow.registers[n] + 1));
    if (spool < HALF && (this.flow.pointers & one(n)) !== 0n) this.cut(spool, In.Window, this.flow.registers[n]);
    else this.move(this.kindOf(spool, isWide), spool & 7, In.Window, this.flow.registers[n]);
    this.hold(spool, n, isWide);
  }

  protected storeAll(some: u64): void {
    for (let left = this.now.owed & some; left !== 0n; left &= wrapU64(left - 1n)) this.store(ctz64(left));
  }

  protected dropAll(some: u64): void {
    for (let s = 0; s < SPOOLS; s++) if (this.now.held[s] >= 0 && (some & one(this.now.held[s])) !== 0n) this.drop(s);
  }

  protected adopt(state: State): void {
    this.dropAll(this.now.all);
    for (let s = 0; s < SPOOLS; s++) if (state.held[s] >= 0) this.hold(s, state.held[s]);
    this.now.owed = state.owed;
    this.now.wide = state.wide;
    this.now.tight = state.tight;
    this.now.firm = state.tight & this.flow.firm;
    this.small = this.pointersHeld;
  }

  protected worth(n: int, soon: u64): int {
    if ((soon & one(n)) === 0n) return (this.now.owed & one(n)) === 0n ? 1 : 2;
    return (this.flow.temporaries & one(n)) !== 0n ? 6 : (this.loop.wanted & one(n)) !== 0n ? 5 : (this.now.owed & one(n)) === 0n ? 3 : 4;
  }

  /** One that is free, or can be had for less than `price`. Or else -1. */
  protected spoolFor(n: int, isFloat: boolean, price: int, live: u64, soon: u64): int {
    const first = isFloat ? HALF : 0;
    let [best, least] = [-1, price * 4];
    for (let s = first; s < first + HALF; s++) {
      if (((this.locked >> s) & 1) !== 0) continue;
      const [it, home] = [this.now.held[s], this.loop.head.held[s]];
      const cost = (it < 0 || (live & one(it)) === 0n ? 0 : this.worth(it, soon) * 4) + (home === n ? 0 : home >= 0 ? 3 : n >= 0 && this.lately[n] === s ? 1 : 2);
      if (cost < least) [best, least] = [s, cost];
    }
    if (best < 0) return best;
    if (this.now.held[best] >= 0) this.storeAll(one(this.now.held[best]) & live);
    this.drop(best);
    return best;
  }

  // ── where ways join ──

  protected conform(to: State, live: u64): void {
    const differ = (this.now.wide ^ to.wide) & to.all;
    this.storeAll(but(live, to.owed) | differ);
    this.dropAll(differ);
    for (let moved = true; moved; ) {
      moved = false;
      for (let s = 0; s < SPOOLS; s++) {
        const [n, there] = [to.held[s], this.now.held[s]];
        const from = n < 0 ? -1 : this.spools[n];
        if (from < 0 || from === s || from < HALF !== s < HALF || (there >= 0 && to.held.includes(there))) continue;
        const [owed, isWide, isTight, isFirm] = [this.now.owed & one(n), this.isWide(n), this.isTight(n), (this.now.firm & one(n)) !== 0n];
        this.drop(s);
        if (isTight) this.pair(Op.MovTight, s, from);
        else this.move(this.kindOf(s, isWide), s & 7, this.kindOf(s, isWide), from & 7);
        this.drop(from);
        if (isTight) this.holdStruct(s, n, isFirm);
        else this.hold(s, n, isWide);
        this.now.owed |= owed;
        moved = true;
      }
    }
    for (let s = 0; s < SPOOLS; s++) {
      const n = to.held[s];
      if (n < 0 || this.spools[n] < 0 || this.spools[n] === s) continue;
      this.storeAll(one(n));
      this.drop(this.spools[n]);
    }
    for (let s = 0; s < SPOOLS; s++) {
      if (to.held[s] < 0 || this.now.held[s] === to.held[s]) continue;
      this.drop(s);
      this.loadLike(to, s);
    }
  }

  /** On the way to a jump that is likely to be taken. */
  protected prepare(to: State, live: u64, liveHere: u64): void {
    for (let s = 0; s < SPOOLS; s++) if (to.held[s] >= 0 && this.now.held[s] >= 0) this.storeAll(but(one(this.now.held[s]) & liveHere, live));
    this.conform(to, live);
  }

  protected agreesWith(to: State, live: u64): boolean {
    if ((but(this.now.owed & live, to.owed) | ((this.now.wide ^ to.wide) & to.all)) !== 0n) return false;
    for (let s = 0; s < SPOOLS; s++) if (to.held[s] >= 0 && this.now.held[s] !== to.held[s]) return false;
    return true;
  }

  /** The first to get there says how it is there. */
  protected stateAt(to: int, from: int): State {
    const known = this.states[to];
    if (known !== null) return known;
    const [state, flow, head] = [new State(), this.flow, this.loop.head];
    const missing = to <= this.loop.end ? but(this.loop.wanted & flow.soon[to], this.now.all | but(flow.structs[to], flow.tight)) : u64(0);
    const kept = but(flow.live[to] & (flow.soon[to] | this.now.owed), but(this.now.tight, flow.tight));
    let written: u64 = 0n;
    for (let i = from + 1; i < to && i < from + LOOKS_AHEAD; i++) written |= flow.defs[i];
    for (let s = 0; s < SPOOLS; s++) {
      const [n, home] = [this.now.held[s], head.held[s]];
      if (n >= 0 && (kept & one(n)) !== 0n) state.held[s] = n;
      else if (home >= 0 && (missing & one(home)) !== 0n) state.held[s] = home;
    }
    state.owed = but(this.now.owed | written | (head.owed & missing), flow.through) & state.all;
    state.wide = (this.now.wide | (head.wide & missing)) & state.all;
    state.tight = flow.tight & state.all;
    return (this.states[to] = state);
  }

  /** For a jump that may not be taken. */
  protected wayTo(to: int, from: int): int {
    const [state, live] = [this.stateAt(to, from), this.flow.live[to]];
    if (this.agreesWith(state, live)) return to * 4 + To.Instruction;
    return this.apart(() => {
      this.conform(state, live);
      this.plain(Op.Jump, 0, to * 4 + To.Instruction);
    }, this.pointersHeld);
  }

  protected headOf(i: int): State {
    const flow = this.flow, end = flow.loopEnds[i];
    const counts = new Float64Array(64);
    let [written, words, floats] = [u64(0), 0, 0];
    for (let k = i; k <= end; k++) {
      written |= flow.defs[k];
      for (let left = flow.takes[k] | flow.defs[k]; left !== 0n; left &= wrapU64(left - 1n)) counts[ctz64(left)] += flow.weights[k];
      const passing = but(flow.soon[k], flow.live[i]);
      floats = Math.max(floats, popcount64(passing & flow.floats[k]));
      words = Math.max(words, popcount64(but(passing, flow.floats[k])));
    }
    const room = [HALF - Math.min(words, MOST_SPARE), HALF - Math.min(floats, MOST_SPARE)];
    const chosen: int[] = [];
    const possible = but(flow.live[i] & flow.soon[i], but(flow.structs[i] | this.now.tight, flow.tight));
    for (let left = possible; left !== 0n; left &= wrapU64(left - 1n)) if (counts[ctz64(left)] > 0) chosen.push(ctz64(left));
    chosen.sort((x, y) => counts[y] - counts[x]);
    const state = new State();
    const half = (n: int): int => ((flow.floats[i] & one(n)) === 0n ? 0 : 1);
    const lucky = chosen.filter(n => room[half(n)]-- > 0);
    const stays = (n: int): boolean => this.spools[n] >= 0 && this.spools[n] >> 3 === half(n);
    for (const n of lucky) if (stays(n)) state.held[this.spools[n]] = n;
    for (let s = 0; s < SPOOLS; s++) {
      const n = this.now.held[s];
      if (n >= 0 && counts[n] === 0 && (possible & one(n)) !== 0n && room[s >> 3]-- > 0) state.held[s] = n;
    }
    for (const n of lucky) if (!stays(n)) state.held[state.held.indexOf(-1, half(n) * HALF)] = n;
    state.owed = but(this.now.owed | written, flow.through) & state.all;
    let wanted: u64 = 0n;
    for (const n of lucky) wanted |= one(n);
    state.wide = ((flow.wides[i] & wanted) | but(this.now.wide, wanted)) & state.all;
    state.tight = flow.tight & state.all;
    this.loops.push(this.loop);
    this.loop = new Loop(state, wanted, end);
    return state;
  }

  protected door(gate: u32, to: int): void {
    this.small = 0;
    this.doors.push(NO_STENCIL_AT_ALL, 0, 0, 0, (gate | DOOR) >>> 0, to >>> 0, 0, 0);
  }

  /** `gate`: of the way in for the interpreter. */
  protected look(pc: u32, gate: u32): void {
    const after = this.here + 4;
    const over = gate === 0 ? 0 : this.apart(() => this.plain(Op.Leave, pc - 5));
    const again = this.apart(() => {
      const state = this.now.copy();
      this.storeAll(state.owed);
      this.units[1] = (pc + 3) & 0xffff;
      this.units[2] = (pc + 3) >>> 16;
      this.plain(gate === 0 ? Op.Step : Op.StepOrJump, pc, over);
      if (gate !== 0) this.door(gate, this.here);
      for (let s = 0; s < SPOOLS; s++) if (state.held[s] >= 0) this.loadLike(state, s);
      this.rejoin(after);
    }, this.structsKept);
    this.plain(Op.Look, pc, 0, again);
  }

  protected round(i: int, pc: u32, isReached: boolean): void {
    const head = this.headOf(i);
    if (isReached) this.conform(head, this.flow.live[i]);
    this.adopt((this.states[i] = head));
    this.starts[i] = this.here;
    this.rounds.push(pc);
    this.look(pc, this.newGate());
  }
}

"use dough";
// Machine code for a function, put together from the cases of the interpreter. Nothing depends on this but what the function computes.
import { braid, braidAhead, ctz64, formOf, getenv, int, isPreserved, u64, wrapU64 } from "dough";
import { Instead, AS_IT_IS, Body, branches, but, eachPassed, ends, FLOATS, Flow, Forms, HALF, In, insteadOf, interpreter, Is, isCall, key } from "./index.ts";
import { linkTo, longAt, Module, NO_STENCIL, NO_STENCIL_AT_ALL, NOWHERE, one, Op, OUTSIDE, PASSED, sizeAt, spoolOfResult } from "./index.ts";
import { heapOf, isInARow, isNullable, isTight, refsRead, refsTaken, refsWritten, structsRead } from "./index.ts";
import { Jumps, State, To, TOO_DEEP, touchesMemory, wideAt } from "./index.ts";

const MOST_ZEROS = 24;
const ANY_PRICE = 8;
/** What so many instructions take does not make room for what the next takes. */
const NEXT_FEW = 8;
/** In stitches: a loop that is kept together, the beginning of a longer one, and of what is only jumped to */
const TOGETHER = 64;
const BEGINNING = 6;
const APART = 3;
const MANY_CALLS = 1000;
const LANES: u64 = 0x0f0f0f0f0f0f0f0fn;

class Braider extends Jumps {
  private outside = 0;
  private tooDeep = 0;
  private readonly callsMuch: boolean = this.flow.countOf(Op.Call) >= MANY_CALLS && this.forms.has(Op.DescendAside);
  /** By gate */
  private readonly waysThrough = new Map<int, int>();
  /** The instruction that does without the constant at the place `leftOut`. It has it as a number, unless it does something else `instead`. */
  private leftFor = -1;
  private leftOut: u32 = 0;
  private instead: Instead = AS_IT_IS;

  /** Where it finds the operand. `from` gets the spool. */
  private operand(i: int, k: int, places: int, soon: u64): In {
    const flow = this.flow, register = this.names[k], n = flow.numberOf(register);
    const hasNumber = this.takesNumber(i), insists = hasNumber || (places & (1 << In.Window)) === 0, isWide = (places & (1 << In.Vector)) !== 0;
    if (hasNumber && register === this.code[this.leftOut + 1]) return In.Number;
    const isZero = n < 0 && flow.body.hasZero && register + 1 === flow.body.temporaries;
    if (n < 0 && !insists) return isZero && (places & (1 << In.Zero)) !== 0 ? In.Zero : In.Window;
    const fits = (s: int): boolean => (places & (s < HALF ? 1 << In.Word : FLOATS)) !== 0;
    let s: int = n < 0 ? -1 : this.spools[n];
    if (s >= 0 && (!fits(s) || this.isWide(n) !== isWide)) {
      this.storeAll(one(n));
      this.drop(s);
      s = -1;
    }
    if (s < 0) {
      const isFloat = (places & FLOATS) !== 0 && (!fits(0) || (n >= 0 && (flow.floats[i] & one(n)) !== 0n));
      const isWorth = n >= 0 && (but(soon, flow.defs[i]) & one(n)) !== 0n && fits(isFloat ? HALF : 0);
      if (insists || isWorth) s = this.spoolFor(n, isFloat, insists ? ANY_PRICE : (this.loop.wanted & one(n)) !== 0n ? 5 : 3, flow.live[i], soon);
      if (s < 0 && isWide) this.storeAll(flow.only(register + 1));
      if (s < 0) return In.Window;
      if (n >= 0) this.load(s, n, isWide);
      else this.storeAll(flow.only(register + 1));
      if (n < 0) this.move(this.kindOf(s, isWide), s & 7, In.Window, register);
    }
    this.locked |= 1 << s;
    this.from[k] = s;
    return s < HALF ? In.Word : isWide ? In.Vector : (places & (1 << In.Double)) !== 0 ? In.Double : In.Single;
  }

  /** The spool for the result, or -1. */
  private result(i: int, place: In, insists: boolean, live: u64, soon: u64): int {
    const flow = this.flow, n = flow.numberOf(this.names[1]);
    const isFloat = place !== In.Word, first = isFloat ? HALF : 0;
    if (n < 0 || (soon & one(n)) === 0n) return insists ? this.spoolFor(n, isFloat, ANY_PRICE, flow.live[i], soon) : -1;
    const isAlike = !isFloat || this.places[2] === place || this.places[2] <= In.Word;
    const fits = (s: int): boolean => s >= first && s < first + HALF && (isAlike || ((this.locked >> s) & 1) === 0);
    const home = this.loop.head.held.indexOf(n), wish = flow.wishes[i];
    const isFree = (s: int): boolean => this.now.held[s] < 0 || (live & one(this.now.held[s])) === 0n;
    if (fits(wish) && (isFree(wish) || (soon & one(this.now.held[wish])) === 0n)) {
      if (!isFree(wish)) this.storeAll(one(this.now.held[wish]));
      return wish;
    }
    if (fits(this.spools[n])) return this.spools[n];
    if (fits(home) && isFree(home)) return home;
    for (let left = but(flow.takes[i], live); left !== 0n; left &= wrapU64(left - 1n)) {
      const s = this.spools[ctz64(left)];
      if (fits(s) && this.loop.head.held[s] < 0) return s;
    }
    if (insists) return this.spoolFor(n, isFloat, ANY_PRICE, flow.live[i], soon);
    const s = this.spoolFor(n, isFloat, this.worth(n, soon) + 1, flow.live[i], soon);
    if (s >= 0 || !this.goesOn(i) || (flow.takes[i + 1] & one(n)) === 0n) return s;
    const locked = this.locked;
    let near: u64 = 0n;
    for (let k = i + 1; k <= i + NEXT_FEW && k < flow.count; k++) near |= flow.takes[k];
    for (let t = first; t < first + HALF; t++) if ((near & one(this.now.held[t])) !== 0n) this.locked |= 1 << t;
    const freed = this.spoolFor(n, isFloat, ANY_PRICE, flow.live[i], soon);
    this.locked = locked;
    return freed;
  }

  private takesNumber(i: int): boolean {
    return this.leftFor === i && this.instead.op === Op.Unreachable;
  }

  private storeLeftOut(i: int): void {
    if (this.leftFor !== i) return;
    const [at, code] = [this.leftOut, this.code];
    const isWide = code[at] === Op.ConstWide;
    this.unitsOf(at);
    this.plain(isWide ? Op.Const64 : (code[at] as Op), 0);
    if (!isWide) return;
    this.unitsOf(at + 4);
    this.units[1] = code[at + 1] + 1;
    this.plain(Op.Const64, 0);
  }

  private again(i: int, op: int): int {
    if (this.forms.givesUp[op] === 0) return 0;
    if (touchesMemory(op) && !this.isShared) return (this.outside ||= this.apart(() => this.plain(Op.Leave, OUTSIDE)));
    return this.apart(() => {
      this.storeAll(this.flow.live[i]);
      this.storeLeftOut(i);
      this.plain(Op.Leave, this.flow.places[i]);
    }, this.structsKept);
  }

  // By unit of the instruction at hand: where the register is that it names, and in which spool.
  private readonly places = new Uint8Array(5);
  private readonly from = new Int8Array(5);
  /** A bit for each unit that names a struct. `from` has the spool already. */
  private gripped = 0;

  private usual(i: int, op: int, gives: Gives = Gives.Number, to: int = this.flow.targets[i]): void {
    const { flow, forms, places, names } = this;
    const pc = flow.places[i], reads = forms.reads[op], writes = (forms.writes[op] & 1) !== 0;
    const [live, soon] = [flow.liveAfter(i), flow.soonAfter(i)];
    if (this.gripped === 0) this.prepareToGoBack(i);
    const n = writes ? flow.numberOf(names[1]) : -1;
    const allowed = forms.places[op * 4];
    const picksFloats = op === Op.Select && Math.max(this.spoolOf(2), this.spoolOf(3)) >= HALF;
    const isWanted = n >= 0 && ((flow.floatsAfter(i) & one(n)) !== 0n || picksFloats);
    const isFloat = (allowed & FLOATS) !== 0 && ((allowed & (1 << In.Word)) === 0 || isWanted);
    const place = !isFloat ? In.Word : (allowed & (1 << In.Vector)) !== 0 ? In.Vector : (allowed & (1 << In.Double)) !== 0 ? In.Double : In.Single;
    this.lockOperands(i);
    for (let k = 1; k <= 4; k++) {
      const all = forms.places[op * 4 + k - 1];
      const isLike = op === Op.Select && k < 4;
      if (((this.gripped >> k) & 1) !== 0) places[k] = In.Word;
      else if (((reads >> (k - 1)) & 1) === 0) places[k] = In.Window;
      else places[k] = this.operand(i, k, isLike ? all & (isFloat ? ~(1 << In.Word) : ~FLOATS) : all, soon);
    }
    if ((op === Op.Mov || op === Op.MovWide) && this.renames(i, n, isFloat, live, soon)) return;
    const s = writes ? this.result(i, place, this.takesNumber(i) || (allowed & (1 << In.Window)) === 0, live, soon) : -1;
    this.spoiled = s;
    for (let k = 1; k <= 4; k++) if (((this.gripped >> k) & 1) !== 0 && this.from[k] === s) this.spoiled = -1;
    const isRare = (op >= Op.SqrtF32 && op < Op.PassIndirect) || this.code[pc] === Op.Unary;
    const isDoneThere = isRare || this.code[pc] >= Op.Null || op === Op.MovRef;
    const resumes = isDoneThere && forms.givesUp[op] !== 0, again = resumes ? 0 : this.again(i, op);
    const target = to < 0 ? 0 : this.wayTo(to, i);
    this.unitsOf(pc);
    for (let k = 1; k <= 4; k++) {
      const isHeld = places[k] !== In.Window && places[k] !== In.Zero && places[k] !== In.Number;
      if (places[k] === In.Number) this.units.set([this.code[this.leftOut + 2], this.code[this.leftOut + 3]], 6);
      if (isHeld && k > 1 && this.from[k] === s) places[k] = In.First;
      this.units[k] = isHeld ? this.from[k] & 7 : names[k];
    }
    if (s >= 0) {
      places[1] = place;
      this.units[1] = s & 7;
    }
    const number = this.code[pc] === Op.Access ? pc + 4 : pc + 3;
    if (isInARow(this.code[pc])) this.units.set([this.code[number], this.code[number + 1]], 5);
    if (op >= Op.JFitsTight && op <= Op.FitsTight) {
      const at = op === Op.FitsTight ? 3 : 2, type = wideAt(this.code, pc + at);
      this.units.set([heapOf(type) & 0xffff, heapOf(type) >>> 16, isNullable(type) ? 1 : 0], at);
    }
    const isStoredAtOnce = op === Op.Const32 && s < 0 && wideAt(this.code, pc + 2) >= 0;
    const isCut = op === Op.Mov && s >= 0 && s < HALF && places[2] === In.Word && (flow.pointers & flow.defs[i]) !== 0n;
    const stencil = forms.stencil(isStoredAtOnce ? Op.Small : isCut ? Op.ZeroExtend32 : op, key(places[1], places[2], places[3], places[4]));
    if (stencil === NO_STENCIL) return this.otherwise(i, op, target, resumes ? this.again(i, op) : again);
    this.stitch(stencil, pc, target, resumes ? this.stepped(i, s, 1, gives) : again);
    this.dropAll(but(flow.takes[i], live) | flow.defs[i]);
    if (gives !== Gives.Number) this.madeStruct(s, names[1], gives === Gives.Something);
    else if (s >= 0) this.made(s, names[1], place === In.Vector);
  }

  private lockOperands(i: int): void {
    for (let left = this.flow.takes[i]; left !== 0n; left &= wrapU64(left - 1n)) {
      if (this.spools[ctz64(left)] >= 0) this.locked |= 1 << this.spools[ctz64(left)];
    }
  }

  private prepareToGoBack(i: int): void {
    const to = this.flow.targets[i];
    if (to >= 0 && to <= i) this.prepare(this.states[to]!, this.flow.live[to], this.flow.live[i]);
  }

  private madeStruct(s: int, register: int, isFirm: boolean): void {
    const n = this.flow.numberOf(register);
    this.drop(s);
    if (n < 0) return this.putAway(register, s, isFirm);
    this.holdStruct(s, n, isFirm);
    this.now.owed |= one(n);
  }

  /** The interpreter does what the next stitches cannot, whose result goes to `s`. */
  private stepped(i: int, s: int, count: int = 1, gives: Gives = Gives.Number): int {
    const after = this.here + 4 * count, units = this.units.slice();
    const way = this.apart(() => {
      const state = this.now.copy();
      this.storeAll(this.flow.live[i]);
      this.storeLeftOut(i);
      this.plain(Op.Step, this.flow.places[i]);
      for (const [t, n] of [...state.held].entries()) if (n >= 0 && t !== s) this.loadLike(state, t);
      if (gives !== Gives.Number) this.pair(Op.Tighten, s, this.names[1]);
      else if (s >= 0) this.move(this.kindOf(s), s & 7, In.Window, this.names[1]);
      this.rejoin(after);
    }, this.structsKept);
    this.units.set(units);
    return way;
  }

  private made(s: int, register: int, isWide: boolean): void {
    const n = this.flow.numberOf(register);
    this.drop(s);
    if (n < 0) return this.move(In.Window, register, this.kindOf(s, isWide), s & 7);
    this.hold(s, n, isWide);
    this.now.owed |= one(n);
    this.keepSmall(s, n);
  }

  /** Whether the next instruction, which is the last to need the constant, can do without it. */
  private leavesOut(i: int, op: int): boolean {
    const { code, flow } = this;
    const pc = flow.places[i], to = code[pc + 1], next = flow.places[i + 1], user = code[next], low = wideAt(code, pc + 2);
    if (this.states[i + 1] !== null || flow.kinds[i + 1] !== Is.Plain || to < flow.body.temporaries) return false;
    if ((but(flow.liveAfter(i + 1), flow.defs[i + 1]) & flow.defs[i]) !== 0n) return false;
    this.instead = user === Op.Vector ? insteadOf(code, pc, next) : AS_IT_IS;
    if (this.instead.op === Op.Unreachable || !this.forms.has(this.instead.op)) {
      this.instead = AS_IT_IS;
      if (op === Op.ConstWide || (this.forms.places[flow.cases[i + 1] * 4 + 1] & (1 << In.Number)) === 0) return false;
      const isNarrow = user <= Op.Rotr32 || (user >= Op.Eq32 && user <= Op.LeU32);
      if (op === Op.Const32 ? low < 0 && !isNarrow : wideAt(code, pc + 4) !== low >> 31) return false;
      if ((code[next + 2] === to) === (code[next + 3] === to) || (flow.soonAfter(i + 1) & flow.defs[i + 1]) === 0n) return false;
    }
    this.dropAll(flow.defs[i]);
    this.leftFor = i + 1;
    this.leftOut = pc;
    if (this.instead.op !== Op.Shuffle) return true;
    this.vector(i, to, longAt(code, pc + 2) & LANES, longAt(code, pc + 6) & LANES, one(flow.numberOf(to)));
    return true;
  }

  private vector(i: int, register: int, low: u64, high: u64, soon: u64): void {
    const n = this.flow.numberOf(register);
    this.dropAll(this.flow.only(register) | this.flow.only(register + 1));
    const home = n < 0 ? -1 : this.loop.head.held.indexOf(n);
    const s = home >= HALF && this.now.held[home] < 0 ? home : this.spoolFor(n, true, ANY_PRICE, this.flow.live[i], soon);
    const half = (op: Op, value: u64): void => {
      this.units[1] = s & 7;
      for (let k = 0; k < 4; k++) this.units[k + 2] = int((value >> u64(k * 16)) & 0xffffn);
      this.stitch(this.forms.stencil(op, In.Vector), 0);
    };
    if (low === high && (low === 0n || low === 0xffffffffffffffffn)) half(low === 0n ? Op.NoBits : Op.AllBits, 0n);
    else {
      half(Op.LowHalf, low);
      if (high !== 0n) half(Op.HighHalf, high);
    }
    this.made(s, register, true);
  }

  /** There is nothing to move if the source is not needed any more. */
  private renames(i: int, n: int, isFloat: boolean, live: u64, soon: u64): boolean {
    const from = this.flow.numberOf(this.code[this.flow.places[i] + 2]);
    const s = from < 0 ? -1 : this.spools[from];
    if (s < 0 || n < 0 || (live & one(from)) !== 0n || (soon & one(n)) === 0n || s < HALF === isFloat) return false;
    if (this.loop.head.held.includes(n) && this.loop.head.held[s] !== n) return false;
    const isWide = this.isWide(from);
    this.dropAll(one(from) | this.flow.defs[i]);
    this.hold(s, n, isWide);
    this.now.owed |= one(n);
    this.keepSmall(s, n);
    return true;
  }

  /** There is no stencil for where the operands are. */
  private otherwise(i: int, op: int, target: int, again: int): void {
    const pc = this.flow.places[i];
    this.storeAll(this.flow.uses[i]);
    if (this.leftFor === i) this.dropAll(this.flow.defs[i - 1]);
    this.storeLeftOut(i);
    if (this.forms.stencil(op, 0) === NO_STENCIL) return this.barrier(i, pc, this.code[pc]);
    this.unitsOf(pc);
    this.plain(op as Op, pc, target, again);
    this.dropAll(this.flow.defs[i]);
  }

  private clear(i: int, pc: u32): void {
    const flow = this.flow, live = flow.liveAfter(i), soon = flow.soonAfter(i), left: int[] = [];
    for (let r: int = this.code[pc + 1]; r < this.code[pc + 2]; r++) if (flow.numberOf(r) < 0 || (live & flow.only(r)) !== 0n) left.push(r);
    const isWorth = (r: int): boolean => (flow.only(r) & flow.tight & soon) !== 0n, inFrame = left.filter(r => !isWorth(r));
    const again = inFrame.length === 0 ? 0 : this.stepped(i, -1, inFrame.length);
    for (const r of inFrame) {
      this.units[1] = r;
      this.plain(Op.Null, pc, 0, again);
    }
    for (const r of left.filter(isWorth)) {
      const s = this.spoolFor(flow.numberOf(r), false, ANY_PRICE, live, soon);
      this.pair(Op.Nothing, s, 0);
      this.madeStruct(s, r, false);
    }
  }

  private zero(i: int, pc: u32): void {
    const [first, end, live, soon] = [this.code[pc + 1], this.code[pc + 2], this.flow.liveAfter(i), this.flow.soonAfter(i)];
    if (end - first > MOST_ZEROS) return this.barrier(i, pc, Op.Zero);
    for (let r = first; r < end; r++) {
      const n = this.flow.numberOf(r);
      if (n >= 0 && (but(live, this.flow.tight) & one(n)) === 0n) continue;
      if (n >= 0 && (this.flow.widesAfter(i) & one(n)) !== 0n) {
        this.vector(i, r++, 0n, 0n, soon);
        continue;
      }
      const isFloat = n >= 0 && (this.flow.floatsAfter(i) & one(n)) !== 0n;
      const s = n < 0 || isFloat || (soon & one(n)) === 0n ? -1 : this.spoolFor(n, false, 1, live, soon);
      this.units.fill(0);
      this.units[1] = s < 0 ? r : s;
      this.stitch(this.forms.stencil(s < 0 ? Op.Small : Op.Const32, key(s < 0 ? In.Window : In.Word, In.Window)), pc);
      if (s < 0) continue;
      this.made(s, r, false);
    }
  }

  private call(i: int, pc: u32, op: int): void {
    const { code, flow } = this;
    const type = flow.calleeAt(pc), first = code[pc + 1];
    if (type === null) return this.barrier(i, pc, op);
    const passing = new State();
    let taken = 0;
    eachPassed(type, (r, spool) => {
      passing.held[spool] = flow.numberOf(first + r);
      taken |= 1 << spool;
    });
    const index = op !== Op.CallIndirect ? -1 : flow.numberOf(code[pc + 3]);
    const from = index < 0 ? -1 : this.spools[index];
    const s = from >= 0 && from < HALF && ((taken >> from) & 1) === 0 ? from : HALF - 1;
    passing.held[s] = index;
    if (from >= 0 && from < HALF) passing.owed = but(one(index), but(flow.liveAfter(i), flow.defs[i]));
    this.conform(passing, flow.live[i]);
    if (op === Op.CallIndirect && index < 0) this.move(In.Word, s, In.Window, code[pc + 3]);
    eachPassed(type, (r, spool) => void (passing.held[spool] < 0 && this.move(this.kindOf(spool), spool & 7, In.Window, first + r)));
    this.constant(code[pc + 2], linkTo(pc + sizeAt(code, pc) - 1, first));
    const after = this.here + 4;
    const back = (flow.soonAfter(i) & flow.only(first)) === 0n ? -1 : spoolOfResult(type);
    const atLength = (): void => {
      if (op === Op.CallIndirect) this.move(In.Window, code[pc + 3], In.Word, s);
      this.plain(Op.Step, pc);
      if (back >= 0) this.move(this.kindOf(back), 0, In.Window, first);
      this.rejoin(after);
    };
    const again = op === Op.Call ? (this.tooDeep ||= this.apart(() => this.plain(Op.Leave, TOO_DEEP))) : this.apart(atLength);
    const gate = wideAt(code, pc + 3) + PASSED, shared = op === Op.Call && this.callsMuch ? this.wayThrough(gate, pc) : 0;
    this.units.set(op === Op.Call ? [first, gate & 0xffff, gate >>> 16] : [first, op === Op.CallRef ? code[pc + 3] : s, code[pc + 4], code[pc + 5]], 1);
    if (op === Op.CallIndirect) this.stitch(this.forms.stencil(Op.DescendIndirect, key(In.Window, In.Word)), pc, 0, again);
    else this.plain(shared !== 0 ? Op.DescendAside : op === Op.Call ? Op.Descend : Op.DescendRef, pc, shared, again);
    this.dropAll(this.now.all);
    if (back >= 0) this.hold(back, flow.numberOf(first));
  }

  /** The processor does not remember where so many calls have led, but it can see where these do. */
  private wayThrough(gate: int, pc: u32): int {
    if (!this.waysThrough.has(gate)) this.waysThrough.set(gate, this.apart(() => (this.units.set([gate & 0xffff, gate >>> 16], 1), this.plain(Op.PassOn, pc))));
    return this.waysThrough.get(gate)!;
  }

  private barrier(i: int, pc: u32, op: int): void {
    const flow = this.flow;
    this.storeAll(flow.live[i]);
    this.dropAll(this.now.all);
    this.unitsOf(pc);
    if (op === Op.Return0) this.plain(Op.Back, pc);
    else if (op === Op.TailCall) this.plain(op, pc);
    else if (op === Op.TailRef && this.forms.has(Op.PassRef)) this.passOn(pc, Op.PassRef, 0);
    else if (op === Op.TailIndirect && flow.linkBehind(pc) >= 0) this.passOn(pc, Op.PassIndirect, flow.linkBehind(pc));
    else if (ends(op)) this.plain(Op.Leave, pc);
    else if (!branches(op)) this.plain(Op.Step, pc);
    else {
      const [target, next] = [this.wayTo(flow.targets[i], i), pc + sizeAt(this.code, pc)];
      this.units[1] = next & 0xffff;
      this.units[2] = next >>> 16;
      this.plain(Op.StepOrJump, pc, target);
    }
  }

  /** All is in the frame. */
  private passOn(pc: u32, op: Op, link: int): void {
    const again = this.apart(() => this.plain(Op.Leave, pc));
    this.move(In.Word, 0, In.Window, this.code[pc + 1]);
    if (op === Op.PassIndirect) this.move(In.Word, 1, In.Window, this.code[pc + 2]);
    this.unitsOf(pc);
    this.units[5] = link;
    this.pair(op, 0, op === Op.PassIndirect ? 1 : this.code[pc + 2], pc, again);
  }

  private giveBack(i: int, pc: u32): void {
    const [from, back] = [this.code[pc + 2], spoolOfResult(this.flow.body.type)];
    const s = this.flow.takes[i] === 0n ? -1 : this.spools[ctz64(this.flow.takes[i])];
    if (s < 0) this.move(this.kindOf(back), 0, In.Window, from);
    else if (s !== back) this.move(this.kindOf(back), 0, this.kindOf(s), s & 7);
    if (from !== 0 || (this.now.owed & this.flow.takes[i]) !== 0n) this.move(In.Window, 0, this.kindOf(back), 0);
    this.plain(Op.Back, pc);
  }

  private spoolOf(k: int): int {
    const n = this.flow.numberOf(this.names[k]);
    return n < 0 ? -1 : this.spools[n];
  }

  private isAmong(some: u64, k: int): boolean {
    return (some & this.flow.only(this.names[k])) !== 0n;
  }

  /** What the unit names is a struct or null. If it `mustBe`, the instruction would trap otherwise. */
  private grip(i: int, k: int, mustBe: boolean): void {
    const flow = this.flow, register = this.names[k], n = flow.numberOf(register);
    let s = this.spoolOf(k);
    mustBe &&= !this.isAmong(this.now.firm | flow.firm, k);
    if (s < 0) {
      s = this.spoolFor(n, false, ANY_PRICE, flow.live[i], flow.soon[i]);
      this.pair(mustBe ? Op.Take : Op.Tighten, s, register, flow.places[i], mustBe ? this.again(i, Op.Take) : 0);
      if (n >= 0) this.holdStruct(s, n, mustBe || this.isAmong(flow.firm, k));
    } else if (mustBe) this.pair(Op.Something, s, 0, flow.places[i], this.again(i, Op.Something));
    if (mustBe) this.now.firm |= flow.only(register);
    this.locked |= 1 << s;
    this.from[k] = s;
    this.gripped |= 1 << k;
  }

  /** It is at hand, or worth fetching. */
  private isWithinReach(k: int, isSure: boolean, soon: u64): boolean {
    return this.spoolOf(k) >= 0 || (this.isAmong(soon, k) && (isSure || this.isAmong(this.flow.tight, k)));
  }

  private moveStruct(i: int, live: u64, soon: u64): boolean {
    const flow = this.flow, [to, from] = [this.names[1], this.names[2]], n = flow.numberOf(to);
    const isWanted = this.isAmong(soon, 1) && (this.isAmong(flow.tight, 1) || this.isAmong(flow.tight, 2));
    if (!isWanted && !this.isWithinReach(2, false, soon)) return false;
    this.grip(i, 2, false);
    const isFirm = this.isAmong(this.now.firm, 2), isLeft = !this.isAmong(live, 2), home = n < 0 ? -1 : this.loop.head.held.indexOf(n);
    if (to === from) return true;
    if (this.isAmong(soon, 1) && !(isLeft && (home < 0 || home === this.from[2]))) {
      this.usual(i, Op.MovTight, isFirm ? Gives.Something : Gives.Struct);
      return true;
    }
    this.dropAll(flow.defs[i]);
    if (isLeft) this.madeStruct(this.from[2], to, isFirm);
    else this.putAway(to, this.from[2], isFirm);
    return true;
  }

  private takeCast(i: int, pc: u32): void {
    const s = this.spoolFor(this.flow.numberOf(this.names[1]), false, ANY_PRICE, this.flow.live[i], this.flow.soon[i]);
    const way = this.stepped(i, s, 1, Gives.Something);
    const heap = heapOf(wideAt(this.code, pc + 2));
    this.units.set([s, heap & 0xffff, heap >>> 16, this.names[1]], 1);
    this.stitch(this.forms.inSpools(Op.TakeCast), pc, 0, way);
    this.holdStruct(s, this.flow.numberOf(this.names[1]), true);
  }

  /** Whether that has been done with structs in spools */
  private withStructs(i: int, pc: u32, op: int, how: int): boolean {
    const flow = this.flow, live = flow.liveAfter(i), later = flow.soonAfter(i), soon = but(later, flow.defs[i]), sure = structsRead[op];
    this.prepareToGoBack(i);
    this.lockOperands(i);
    if (op === Op.MovRef) return this.moveStruct(i, live, later);
    const isWanted = refsWritten[op] !== 0 && this.isAmong(later, 1), taken = refsTaken(op);
    const type = op === Op.Cast ? wideAt(this.code, pc + 2) : 0, isStrict = op === Op.NotNull || (op === Op.Cast && !isNullable(type));
    const isToFetch = op === Op.Cast && isStrict && this.spoolOf(1) < 0 && this.isAmong(soon, 1);
    if (isToFetch && flow.isTightThere(type)) return this.takeCast(i, pc), true;
    let [some, all] = [isWanted && (op === Op.GetRef || op === Op.ElementTight), true];
    for (let k = 1; k <= 3; k++) {
      if (((taken >> (k - 1)) & 1) === 0) continue;
      const isSure = ((sure >> (k - 1)) & 1) !== 0;
      some ||= this.isWithinReach(k, isSure, soon);
      all &&= isSure || this.spoolOf(k) >= 0 || this.isAmong(flow.tight, k);
    }
    if (op === Op.CellGet && !isTight(flow.module.globals[wideAt(this.code, pc + 2)].type)) return false;
    if (taken === 0 ? !isWanted || !TIGHT.has(op) : !some || !all) return false;
    const isNear = op === Op.GetNear || op === Op.SetNear, first = 2 - (taken & 1);
    const mustBe = isNear || op === Op.Length || op === Op.GetLoose || op === Op.SetLoose || op === Op.NotNull;
    for (let k = 1; k <= 3; k++) if (((taken >> (k - 1)) & 1) !== 0) this.grip(i, k, mustBe);
    if (op === Op.NotNull) return true;
    const looked = sure !== 0 || isStrict ? flow.only(this.names[first]) : u64(0);
    this.storeAll(but(flow.uses[i], flow.takes[i]) | (op === Op.SetLoose ? flow.only(this.names[2]) : u64(0)));
    const usual = op === Op.CellGet && flow.module.globals[wideAt(this.code, pc + 2)].isAtHand ? Op.TightAtHand : TIGHT.get(op);
    const tight = !isNear ? usual! : op === Op.GetNear ? Op.TightN0 + how - Op.GetN0 : Op.PutN0 + how - Op.SetN0;
    const gives = (this.forms.writes[tight] & refsWritten[op]) === 0 ? Gives.Number : op === Op.Blank ? Gives.Something : Gives.Struct;
    this.usual(i, tight, gives);
    this.now.firm |= but(looked | (op === Op.JNull ? flow.only(this.names[1]) : u64(0)), flow.defs[i]) & this.now.tight;
    return true;
  }

  protected jumpIf(i: int, op: int, to: int): void {
    this.usual(i, op, Gives.Number, to);
  }

  protected instruction(i: int, pc: u32, op: int): void {
    const { code, names } = this;
    this.locked = 0;
    this.gripped = 0;
    if (this.now.tight !== 0n) this.dropAll(but(this.now.tight, this.flow.live[i]));
    if ((op === Op.Const32 || op === Op.Const64 || op === Op.ConstWide) && this.leavesOut(i, op)) return;
    if (isCall(op)) return this.call(i, pc, op);
    if (this.flow.kinds[i] === Is.Barrier) return this.barrier(i, pc, op);
    if (op === Op.Jump) return this.jump(i);
    if (op === Op.BrTable) return this.table(i, pc);
    if (op === Op.Return1) return this.giveBack(i, pc);
    if (op === Op.Zero) return this.zero(i, pc);
    if (op === Op.ClearRefs) return this.clear(i, pc);
    if (op === Op.ConstWide) return this.vector(i, code[pc + 1], longAt(code, pc + 2), longAt(code, pc + 6), this.flow.soonAfter(i));
    if (op === Op.Look || op === Op.Round || op === Op.GoOver) return;
    const how = this.flow.cases[i], other = this.leftFor === i ? this.instead : AS_IT_IS;
    for (let k = 1; k <= 4; k++) names[k] = this.flow.nameAt(pc, k);
    if (isInARow(op)) this.storeAll(this.flow.uses[i] & this.now.tight);
    if (how >= Op.Extract8S && how <= Op.Replace64) names[how < Op.Replace8 ? 3 : 4] = code[pc + 6];
    if (this.flow.hasStructs && (refsRead[op] | refsWritten[op]) !== 0) {
      if (this.withStructs(i, pc, op, how)) return;
      this.storeAll(this.flow.uses[i] & this.now.tight);
    }
    if (other.op !== Op.Unreachable) names.set([other.a, other.b, other.c], 2);
    if (this.leftFor === i || !this.turnRound(i, op)) this.usual(i, other.op !== Op.Unreachable ? other.op : how);
  }

  plan(): Gc<Uint32Array> {
    const flow = this.flow;
    this.door(flow.body.entry, this.here);
    eachPassed(flow.body.type, (r, spool) => void ((flow.soon[0] & flow.only(r)) !== 0n && this.load(spool, flow.numberOf(r))));
    this.door(flow.body.entry + PASSED, this.here);
    this.look(flow.places[0], 0);
    for (let s = 0; s < HALF; s++) if (this.now.held[s] >= 0) this.keepSmall(s, this.now.held[s]);
    let isReached = true;
    const apart: int[] = [];
    for (let i = 1; i < flow.count; i++) {
      const pc = flow.places[i], op = this.code[pc], state = this.states[i];
      while (i > this.loop.end) this.loop = this.loops.pop()!;
      const follows = isReached;
      this.turned = -1;
      if (state !== null && isReached) this.conform(state, flow.live[i]);
      if (state !== null) this.adopt(state);
      else if (!isReached) this.adopt(NOWHERE);
      isReached ||= state !== null;
      if (!follows && isReached) apart.push(this.main.length);
      this.starts[i] = this.here;
      if (flow.loopEnds[i] > 0) this.round(i, pc, isReached);
      else if (isReached) this.instruction(i, pc, op);
      if ((this.now.owed & flow.through) !== 0n) this.storeAll(flow.defs[i] & flow.through & flow.liveAfter(i));
      isReached = flow.loopEnds[i] > 0 || (isReached && !ends(op) && this.turned !== i);
    }
    const keep = (at: int, count: int): void => void (at < this.main.length && (this.main[at + 7] = ((this.main[at + 7] & 0xffffff) | (count << 24)) >>> 0));
    for (const at of apart) keep(at, APART);
    for (let i = 1; i < flow.count - 1; i++) {
      const count = flow.loopEnds[i] > 0 ? (this.starts[flow.loopEnds[i] + 1] - this.starts[i]) >> 2 : 0;
      if (count > 0) keep((this.starts[i] >> 2) * 8, count <= TOGETHER ? count : BEGINNING);
    }
    const plan = new Uint32Array(this.main.length + this.aside.length + this.doors.length);
    plan.set(this.main);
    plan.set(this.aside, this.main.length);
    plan.set(this.doors, this.main.length + this.aside.length);
    const firstAside = this.main.length >>> 3;
    for (let at = 0; at < plan.length; at++) {
      if ((at & 7) < 5) continue;
      const way = plan[at] & 0xffffff, to = (way & 3) === To.Instruction ? this.starts[way >>> 2] : way;
      plan[at] += ((to & 3) === To.Next ? (at >>> 3) + 1 : (to & 3) === To.Main ? to >>> 2 : firstAside + (to >>> 2)) - way;
    }
    return plan;
  }
}

const enum Gives {
  Number,
  /** Or `NOTHING` */
  Struct,
  Something,
}

const TIGHT = new Map<int, int>([
  [Op.SelectRef, Op.SelectTight],
  [Op.Null, Op.Nothing],
  [Op.Blank, Op.BlankTight],
  [Op.IsNull, Op.IsNothing],
  [Op.Same, Op.SameTight],
  [Op.JNull, Op.JNothing],
  [Op.JNotNull, Op.JSomething],
  [Op.JFits, Op.JFitsTight],
  [Op.JNotFits, Op.JNotFitsTight],
  [Op.Cast, Op.CastTight],
  [Op.Fits, Op.FitsTight],
  [Op.CellGet, Op.TightCell],
  [Op.CellSet, Op.PutCell],
  [Op.Length, Op.TightN0],
  [Op.GetMore, Op.TightMore],
  [Op.GetRef, Op.TightRef],
  [Op.GetBoxed, Op.TightBoxed],
  [Op.GetLoose, Op.TightLoose],
  [Op.ElementTight, Op.TightElement],
  [Op.SetMore, Op.PutMore],
  [Op.SetRef, Op.PutRef],
  [Op.SetLoose, Op.PutLoose],
  [Op.SetElementTight, Op.PutElement],
]);
/** The highest byte of a way is for something else. */
const MOST_INSTRUCTIONS = 1 << 20;

export const CAN = formOf(interpreter, 0) !== 0;
/** For tests: once in so many words the plan is wrong. */
const SABOTAGE = Number(getenv("DOUGH_BRAID_SABOTAGE") ?? getenv("DOUGH_WEAVE_SABOTAGE") ?? 0) >>> 0;
const FIRST_SEED = (Number(getenv("DOUGH_WEAVE_SEED") ?? 1) | 1) >>> 0;
let seed = FIRST_SEED;
let withTests: Forms | null = null;
let without: Forms | null = null;

function below(n: u32): u32 {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return (seed >>> 8) % n;
}

/** Mostly so that it is not refused. */
function tamper(plan: Uint32Array): void {
  for (let at = 0; at < plan.length; at++) {
    if (below(SABOTAGE) !== 0) continue;
    const [word, other, isRow] = [at & 7, below(plan.length >>> 3), (plan[at & ~7] & 0xffff) === NO_STENCIL_AT_ALL];
    if ((plan[other * 8] & 0xffff) === NO_STENCIL_AT_ALL || (isRow && word === 0)) continue;
    if (word > 4 && below(4) === 0) plan[at] ^= 1 << (24 + below(8));
    else if (word > 4) plan[at] = (other | (plan[at] & 0xff000000)) >>> 0;
    else if (word === 4) plan[at] = isRow ? plan[at] ^ (8 << below(8)) : plan[other * 8 + 4];
    else if (word > 0 && below(3) !== 0) plan[at] ^= below(4 << below(15)) << (16 * below(2));
    else plan[at] = plan[other * 8 + word];
  }
}

export function canBraid(): boolean {
  return CAN && !isPreserved() && getenv("DOUGH_WEAVE") !== "0";
}

/** With a ticket, for another thread. `rounds` gets the loops that have got a gate. */
export function braided(code: Fixed<u16>, module: Module, body: Body, isShared: boolean, newGate: () => u32, rounds: u32[], ticket: u32): u32 {
  const forms = module.needsTests ? (withTests ??= new Forms(false)) : (without ??= new Forms(true));
  if (SABOTAGE > 0 && (FIRST_SEED & 2) !== 0) forms.hasTwins = false;
  if (body.last - body.plain > 2 * MOST_INSTRUCTIONS) return 0;
  const braider = new Braider(new Flow(code, module, body, forms), newGate, isShared), plan = braider.plan();
  rounds.push(...braider.rounds);
  if (SABOTAGE > 0) tamper(plan);
  return ticket === 0 ? braid(interpreter, plan) : braidAhead(interpreter, plan, ticket) ? 1 : 0;
}

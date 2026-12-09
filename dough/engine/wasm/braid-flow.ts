"use dough";
// What is needed where in the translation of a function.
import { ctz64, makeRoom, u64, wrapU64 } from "dough";
import { Body, branches, caseFor, definitionOf, DefType, ends, Forms, isCall, isInARow, Module, Op, Site, sizeAt } from "./index.ts";
import { H, heapOf, isNullable, isTight, ref, refsRead, refsTaken, refsWritten } from "./index.ts";
import { slotsOf, structsRead, T, topOf, touchesMemory, wideAt } from "./index.ts";
import type { ValType } from "./index.ts";

const EVERYTHING: u64 = 0xffffffffffffffffn;
const FOLLOWED = 64;
const DEEPEST = 4;

export const enum Is {
  Plain,
  /** All that matters is in the frame. */
  Barrier,
}

export function one(n: int): u64 {
  "use inline";
  return wrapU64(1n << u64(n & 63));
}

export function but(all: u64, some: u64): u64 {
  "use inline";
  return wrapU64(all & ~some);
}

/** Registers of the processor: so many for words, then as many for floats. */
export const HALF = 8;
const MOST_PASSED = 6;
const MOST_CLEARED = 24;

export function eachPassed(type: DefType, visit: (register: int, spool: int) => void): void {
  let [register, words, floats] = [0, 0, 0];
  for (const t of type.params) {
    if ((t === T.I32 || t === T.I64) && words < MOST_PASSED) visit(register, words++);
    if ((t === T.F32 || t === T.F64) && floats < MOST_PASSED) visit(register, HALF + floats++);
    register += slotsOf(t);
  }
}

/** Or -1. */
export function spoolOfResult(type: DefType): int {
  const t = type.results.length === 1 ? type.results[0] : T.V128;
  return t === T.I32 || t === T.I64 ? 0 : t === T.F32 || t === T.F64 ? HALF : -1;
}

/** Sets are sets of the registers that are followed. */
export class Flow {
  // By instruction.
  readonly places: u32[] = [];
  readonly cases: u16[] = [];
  readonly kinds: Is[] = [];
  /** The instruction to which it jumps, or -1. */
  readonly targets: i32[] = [];
  /** Of the head of a loop: its last instruction. Or else 0. */
  readonly loopEnds: u32[] = [];
  readonly weights: u32[] = [];
  readonly uses: u64[] = [];
  readonly defs: u64[] = [];
  /** What it can take from a register of the processor. */
  readonly takes: u64[] = [];
  // Ahead of it. What is read again, what is before the next barrier, what is as a float or a vector, and as a vector.
  readonly live: BigUint64Array;
  readonly soon: BigUint64Array;
  readonly floats: BigUint64Array;
  readonly wides: BigUint64Array;
  /** It only leads to the next one. */
  private readonly isStraight: Uint8Array;
  /** The register of the processor in which its result is going to be handed on, or -1. */
  readonly wishes: Int8Array;
  /** By place. */
  private readonly indices: Int32Array;
  /** By register: its number among those that are followed, or -1. */
  readonly numbers: Int8Array;
  readonly registers: u16[] = [];
  /** By register: those from there on. */
  private readonly from: u64[] = [];
  temporaries: u64 = 0n;
  /** Locals of 32 bits that are used as addresses again and again. The upper half of a register of the processor that has one is kept clear. */
  pointers: u64 = 0n;
  /** Locals that can only have a struct or null, and those that cannot be null either */
  tight: u64 = 0n;
  firm: u64 = 0n;
  /** Locals that are kept over a call twice as often as they are written. They are stored at once. */
  through: u64 = 0n;
  /** Whether references are followed, too */
  hasStructs = false;
  /** Like `floats`, for them */
  readonly structs: BigUint64Array;

  constructor(
    readonly code: Fixed<u16>,
    readonly module: Module,
    readonly body: Body,
    readonly forms: Forms,
  ) {
    this.indices = new Int32Array(body.last - body.plain);
    this.cut();
    this.numbers = this.choose();
    this.lookAtLocals();
    for (let i = 0; i < this.places.length; i++) this.describe(i);
    const none = (): BigUint64Array => new BigUint64Array(this.places.length + 1);
    [this.live, this.soon, this.floats, this.wides, this.structs] = [none(), none(), none(), none(), none()];
    this.isStraight = new Uint8Array(this.places.length);
    this.lookBack();
    this.wishes = new Int8Array(this.places.length);
    this.wish();
    this.weigh();
  }

  private weigh(): void {
    const balance = new Float64Array(FOLLOWED);
    for (let i = 0; i < this.places.length; i++) {
      const isPlain = this.kinds[i] === Is.Plain, some = isPlain ? this.defs[i] : but(this.liveAfter(i), this.defs[i]);
      const by = isPlain ? 0 - 2 * this.weights[i] : this.weights[i];
      for (let left = but(some, this.temporaries); left !== 0n; left &= wrapU64(left - 1n)) balance[ctz64(left)] += by;
    }
    for (let n = 0; n < this.registers.length; n++) if (balance[n] > 0) this.through |= one(n);
  }

  private wish(): void {
    const wanted = new Int8Array(FOLLOWED + 1);
    wanted.fill(-1);
    for (let i = this.places.length - 1; i >= 0; i--) {
      const pc = this.places[i], a = this.code[pc + 1], callee = this.calleeAt(pc);
      this.wishes[i] = wanted[this.numberOf(a) + 1];
      if (this.kinds[i] === Is.Barrier || ends(this.code[pc])) wanted.fill(-1);
      else if (but(this.defs[i], this.uses[i]) !== 0n) wanted[this.numberOf(a) + 1] = -1;
      if (callee !== null) eachPassed(callee, (r, spool) => void (wanted[this.numberOf(a + r) + 1] = spool));
      if (this.code[pc] === Op.Return1) wanted[this.numberOf(this.code[pc + 2]) + 1] = spoolOfResult(this.body.type);
    }
  }

  get count(): int {
    return this.places.length;
  }

  rows(pc: u32): int {
    return (wideAt(this.code, pc + 2) >>> 0) + 1;
  }

  row(pc: u32, k: int): i32 {
    return this.reachedFrom(pc, wideAt(this.code, pc + 4 + k * 2));
  }

  /** A loop begins with its `Look`. */
  private reachedFrom(pc: u32, far: i32): i32 {
    return (this.indices[pc + far - this.body.plain] + (far < 0 ? 1 : 0)) | 0;
  }

  private cut(): void {
    const { code, body } = this;
    let room: u32 = 1;
    for (let pc = body.plain; pc < body.last; pc += sizeAt(code, pc)) room++;
    makeRoom(this.places, room), makeRoom(this.cases, room), makeRoom(this.kinds, room), makeRoom(this.targets, room), makeRoom(this.loopEnds, room);
    makeRoom(this.weights, room), makeRoom(this.uses, room), makeRoom(this.defs, room), makeRoom(this.takes, room);
    for (let pc = body.plain; pc < body.last; pc += sizeAt(code, pc)) {
      this.indices[pc - body.plain] = this.places.push(pc) - 1;
      this.cases.push(this.isUnusual(pc) ? code[pc] : caseFor(code, pc));
      this.loopEnds.push(0);
      this.hasStructs ||= structsRead[code[pc] & 255] !== 0 && this.forms.has(Op.Tighten);
    }
    for (let i = 0; i < this.places.length; i++) {
      const pc = this.places[i], op = code[pc];
      const to = op === Op.Jump || branches(op) ? this.reachedFrom(pc, wideAt(code, pc + sizeAt(code, pc) - 2)) : -1;
      this.targets.push(to);
      if (to >= 0 && to <= i) this.loopEnds[to] = i;
      for (let k = 0; op === Op.BrTable && k < this.rows(pc); k++) if (this.row(pc, k) <= i) this.loopEnds[this.row(pc, k)] = i;
    }
    const open: u32[] = [];
    for (let i = 0; i < this.places.length; i++) {
      while (open.length > 0 && open[open.length - 1] < i) open.pop();
      if (this.loopEnds[i] > 0) open.push(this.loopEnds[i]);
      this.weights.push(1 << (3 * Math.min(open.length, DEEPEST)));
    }
  }

  /** Of the function that is called there, if it can be handed its arguments. */
  calleeAt(pc: u32): DefType | null {
    const code = this.code;
    if (code[pc] === Op.Call) return this.module.funcs[wideAt(code, wideAt(code, pc + 3) + 2)];
    const can = code[pc] === Op.CallRef || (code[pc] === Op.CallIndirect && wideAt(code, pc + 6) === 0 && !this.module.tables[0].limits.is64);
    return can ? (this.module.typesInCode.get(wideAt(code, pc + 4)) ?? definitionOf(wideAt(code, pc + 4))) : null;
  }

  private isUnusual(pc: u32): boolean {
    const code = this.code;
    if (code[pc] === Op.Access) return this.module.memories[0].is64;
    if (code[pc] !== Op.Other || (code[pc + 2] !== 0x25 && code[pc + 2] !== 0x26)) return false;
    const table = this.module.tables[wideAt(code, pc + 3)];
    return table.limits.is64 || topOf(heapOf(table.elem)) === H.Func;
  }

  /** Of what a `TailIndirect` calls, or -1 */
  linkBehind(pc: u32): int {
    const id = wideAt(this.code, pc + 3);
    if (wideAt(this.code, pc + 5) !== 0 || this.module.tables[0].limits.is64 || !this.forms.has(Op.PassIndirect)) return -1;
    return (this.module.typesInCode.get(id) ?? definitionOf(id)).link;
  }

  /** What is used most. */
  private choose(): Int8Array {
    const { code, forms } = this;
    const counts: number[] = [];
    for (let i = 0; i < this.places.length; i++) {
      const pc = this.places[i];
      const refs = this.hasStructs ? refsTaken(code[pc]) | refsWritten[code[pc] & 255] : 0;
      const usual = forms.reads[this.cases[i]] | forms.writes[this.cases[i]] | refs;
      const named = code[pc] === Op.Return1 ? 2 : code[pc] === Op.BrTable ? 1 : usual;
      const count = (r: int): void => {
        while (counts.length <= r) counts.push(0);
        counts[r] += this.weights[i];
      };
      for (let k = 0; k < 4; k++) if (((named >> k) & 1) !== 0) count(this.nameAt(pc, k + 1));
      const callee = this.calleeAt(pc);
      if (callee === null) continue;
      if (code[pc] === Op.CallIndirect) count(code[pc + 3]);
      if (spoolOfResult(callee) >= 0) count(code[pc + 1]);
      eachPassed(callee, r => count(code[pc + 1] + r));
    }
    eachPassed(this.body.type, r => void (r < counts.length && counts[r]++));
    if (this.body.hasZero && this.body.temporaries <= counts.length) counts[this.body.temporaries - 1] = 0;
    for (let r = 0; r < counts.length; r++) if (counts[r] > 1) this.registers.push(r & 0xffff);
    if (this.registers.length > FOLLOWED) this.registers.sort((x, y) => counts[y] - counts[x]).length = FOLLOWED;
    const numbers = new Int8Array(counts.length);
    numbers.fill(-1);
    for (let n = 0; n < this.registers.length; n++) numbers[this.registers[n]] = n;
    for (let r = 0; r <= counts.length; r++) this.from.push(0n);
    for (let r = counts.length - 1; r >= 0; r--) this.from[r] = this.from[r + 1] | (numbers[r] < 0 ? u64(0) : one(numbers[r]));
    this.temporaries = this.between(this.body.temporaries, counts.length);
    return numbers;
  }

  /** As the code names it */
  isTightThere(type: ValType): boolean {
    const known = this.module.typesInCode.get(heapOf(type));
    return known === undefined ? isTight(type) : isTight(ref(known.id, true));
  }

  private lookAtLocals(): void {
    const { code, body } = this, bytes = this.module.bytes, counts = new Float64Array(FOLLOWED + 1);
    for (let i = 0; i < this.places.length; i++) {
      const pc = this.places[i], op = code[pc];
      if (op >= Op.Load8S && op <= Op.Store128) counts[this.numberOf(code[pc + 2]) + 1] += this.weights[i];
      if (op >= Op.Store8I && op <= Op.Store64I) counts[this.numberOf(code[pc + 1]) + 1] += this.weights[i];
    }
    let [register, at] = [0, body.start];
    const note = (t: ValType): void => {
      if (t === T.I32 && this.forms.hasTwins && counts[this.numberOf(register) + 1] > 1) this.pointers |= this.only(register);
      if (this.hasStructs && isTight(t)) this.tight |= this.only(register);
      if (this.hasStructs && isTight(t) && !isNullable(t)) this.firm |= this.only(register);
      register += slotsOf(t);
    };
    const next = (): u32 => {
      let value = 0;
      for (let shift = 0; ; shift += 7) {
        value |= (bytes[at] & 127) << shift;
        if (bytes[at++] < 128) return value >>> 0;
      }
    };
    for (const t of body.type.params) note(t);
    register = body.type.link + 1;
    for (let groups = body.isConstant ? 0 : next(); groups > 0; groups--) {
      const count = next(), first = next(), isLong = first === 0x63 || first === 0x64, heap = isLong ? next() : first;
      const isDefined = isLong && (bytes[at - 1] & 64) === 0, other = (heap & 127) === 0x6b ? H.Struct : H.Any;
      const type = first >= 0x7b ? first - 128 : ref(isDefined ? this.module.types[heap].id : other, first !== 0x64);
      for (let k = 0; k < count; k++) note(type);
    }
  }

  /** The register for that unit of the stencil */
  nameAt(pc: u32, unit: int): u16 {
    return isInARow(this.code[pc]) ? (this.code[pc + 1] + Math.max(unit - 2, 0)) & 0xffff : this.code[pc + unit];
  }

  numberOf(register: int): int {
    return register < this.numbers.length ? this.numbers[register] : -1;
  }

  only(register: int): u64 {
    return this.numberOf(register) < 0 ? 0n : one(this.numberOf(register));
  }

  private between(first: int, end: int): u64 {
    return but(this.from[Math.min(first, this.from.length - 1)], this.from[Math.min(end, this.from.length - 1)]);
  }

  private named(pc: u32, units: int, ahead: int = 0): u64 {
    let all: u64 = 0n;
    for (let k = 1, left = units & 15; left !== 0; k++, left >>= 1) if ((left & 1) !== 0) all |= this.only(this.nameAt(pc, k) + ahead);
    return all;
  }

  private note(kind: Is, uses: u64, defs: u64, takes: u64): void {
    this.kinds.push(kind);
    this.uses.push(uses);
    this.defs.push(defs);
    this.takes.push(takes);
  }

  private isFar(pc: u32, op: int): boolean {
    return touchesMemory(op) && wideAt(this.code, pc + (op < Op.Load8SSum ? 3 : op < Op.Store8I ? 4 : 2)) >>> 29 !== 0;
  }

  private describe(i: int): void {
    const { code, forms, body } = this;
    const pc = this.places[i], op = code[pc], a = code[pc + 1];
    const how = this.cases[i];
    if (isCall(op)) {
      const isCaught = wideAt(code, pc + sizeAt(code, pc) - Site.Try) !== 0;
      const link = op === Op.CallImport ? a + this.module.funcs[wideAt(code, pc + 2)].link : code[pc + 2];
      const index = op === Op.CallIndirect || op === Op.CallRef ? this.only(code[pc + 3]) : u64(0);
      let passed = op === Op.CallRef ? u64(0) : index;
      const callee = this.calleeAt(pc);
      if (callee !== null) eachPassed(callee, r => void (passed |= this.only(a + r)));
      return this.note(Is.Barrier, isCaught ? EVERYTHING : this.between(a, link) | index, this.between(a, 65536), passed);
    }
    if (op === Op.Return1) return this.note(Is.Plain, this.only(code[pc + 2]), 0n, this.only(code[pc + 2]));
    if (op === Op.Return0) return this.note(Is.Barrier, this.between(0, body.type.link), 0n, 0n);
    if (op === Op.BrTable) return this.note(Is.Plain, this.only(a), 0n, this.only(a));
    if (op === Op.Round || op === Op.GoOver || op === Op.Look || op === Op.Jump) return this.note(Is.Plain, 0n, 0n, 0n);
    const areFew = op === Op.ClearRefs && code[pc + 2] - a <= MOST_CLEARED && forms.has(Op.Null);
    if (op === Op.Zero || areFew) return this.note(Is.Plain, 0n, this.between(a, code[pc + 2]), 0n);
    if (op <= Op.Outside) return this.note(Is.Barrier, 0n, 0n, 0n);
    if (op === Op.Throw || op === Op.ThrowRef) return this.note(Is.Barrier, EVERYTHING, 0n, 0n);
    if (ends(op)) return this.note(Is.Barrier, this.between(0, a + 1) | this.only(code[pc + 2]), 0n, 0n);
    if (isInARow(op) && !forms.has(how)) return this.note(Is.Barrier, this.between(a, 65536), 0n, 0n);
    if (isInARow(op)) {
      const taken = this.named(pc, forms.reads[how]), looksInto = how === Op.SmallS || how === Op.SmallU;
      return this.note(Is.Plain, looksInto ? this.only(a) : how === Op.PutValue ? this.between(a, a + 2) : taken, this.only(a), taken);
    }
    if (!forms.has(how) || this.isFar(pc, op)) return this.note(Is.Barrier, this.named(pc, 15) | this.named(pc, 15, 1), 0n, 0n);
    const [reads, writes, wide] = [op === Op.ConstWide ? 0 : forms.reads[how], forms.writes[how], forms.wide[how]];
    const taken = this.named(pc, reads) | this.structsTaken(pc);
    const more = this.named(pc, reads & wide, 1) | this.named(pc, refsRead[op & 255]);
    this.note(Is.Plain, taken | more, this.named(pc, writes | refsWritten[op & 255]) | this.named(pc, writes & wide, 1), taken);
  }

  private structsTaken(pc: u32): u64 {
    const op = this.code[pc] & 255;
    if (!this.hasStructs || refsRead[op] === 0) return 0n;
    return this.named(pc, structsRead[op]) | (this.named(pc, refsTaken(op)) & (this.tight | this.temporaries));
  }

  liveAfter(i: int): u64 {
    return this.after(this.live, i);
  }

  countOf(op: Op): int {
    let count = 0;
    for (let i = 0; i < this.count; i++) if (this.code[this.places[i]] === op) count++;
    return count;
  }

  soonAfter(i: int): u64 {
    return this.after(this.soon, i);
  }

  floatsAfter(i: int): u64 {
    return this.after(this.floats, i);
  }

  widesAfter(i: int): u64 {
    return this.after(this.wides, i);
  }

  private after(sets: BigUint64Array, i: int): u64 {
    "use inline";
    return this.isStraight[i] !== 0 ? sets[i + 1] : this.afterBranch(sets, i);
  }

  private afterBranch(sets: BigUint64Array, i: int): u64 {
    const pc = this.places[i], op = this.code[pc];
    let all = ends(op) ? u64(0) : sets[i + 1];
    if (this.targets[i] >= 0) all |= sets[this.targets[i]];
    for (let k = 0; op === Op.BrTable && k < this.rows(pc); k++) all |= sets[this.row(pc, k)];
    return all;
  }

  private takenAsFloats(i: int, units: Uint8Array): u64 {
    const pc = this.places[i];
    let all: u64 = 0n;
    for (let k = 0, left = units[this.cases[i]]; left !== 0; k++, left >>= 1) if ((left & 1) !== 0) all |= this.only(this.code[pc + 1 + k]);
    return all;
  }

  private passedAsFloats(pc: u32): u64 {
    const callee = this.calleeAt(pc);
    let all: u64 = 0n;
    if (callee !== null) eachPassed(callee, (r, spool) => void (all |= spool < HALF ? u64(0) : this.only(this.code[pc + 1] + r)));
    return all;
  }

  /** By instruction. Nothing if it is nothing for all of them. */
  private gather(what: (i: int, pc: u32) => u64): u64[] {
    const all: u64[] = [];
    for (let i = 0; i < this.places.length; i++) {
      const some = what(i, this.places[i]);
      if (some === 0n) continue;
      while (all.length < i) all.push(0n);
      all.push(some);
    }
    return all;
  }

  private lookBack(): void {
    const { code, forms, kinds } = this, givesFloat = spoolOfResult(this.body.type) === HALF;
    for (let i = 0; i < this.places.length; i++) {
      const op = code[this.places[i]];
      if (this.targets[i] < 0 && op !== Op.BrTable && !ends(op)) this.isStraight[i] = 1;
    }
    this.spread(this.live, this.uses, [], false);
    this.spread(this.soon, this.takes, [], true);
    const ofPlain = (what: (i: int, pc: u32) => u64): u64[] => this.gather((i, pc) => (kinds[i] === Is.Plain ? what(i, pc) : 0n));
    const surely = (i: int, pc: u32): u64 => (givesFloat && code[pc] === Op.Return1 ? this.takes[i] : this.takenAsFloats(i, forms.onlyFloats));
    const floats = this.gather((i, pc) => (kinds[i] === Is.Plain ? surely(i, pc) : this.passedAsFloats(pc)));
    if (floats.length > 0) this.spread(this.floats, floats, ofPlain(i => this.takenAsFloats(i, forms.alsoFloats)), false);
    this.spread(this.wides, ofPlain((i, pc) => this.named(pc, forms.reads[this.cases[i]] & forms.wide[this.cases[i]])), [], false);
    if (this.hasStructs) this.spread(this.structs, ofPlain((i, pc) => this.structsTaken(pc)), [], false);
  }

  /** `more` is taken if the result is in the set. */
  private spread(sets: BigUint64Array, taken: u64[], more: u64[], stops: boolean): void {
    for (let isNew = taken.length > 0; isNew; ) {
      isNew = false;
      for (let i = this.places.length - 1; i >= 0; i--) {
        const after = stops && this.kinds[i] === Is.Barrier ? u64(0) : this.after(sets, i);
        let all = but(after, this.defs[i]) | (i < taken.length ? taken[i] : u64(0));
        if (i < more.length && (after & this.defs[i]) !== 0n) all |= more[i];
        isNew ||= this.loopEnds[i] > 0 && all !== sets[i];
        sets[i] = all;
      }
    }
  }
}

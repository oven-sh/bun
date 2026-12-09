"use dough";
import { atLeast, bitsOf, bitsOf32, check, ctz64, floatOf, i64, int, load16, load32, load64, rawEquals, rawOf, rawOf32, rawSqrt } from "dough";
import { clz64, floatOf32, isInt32, popcount64, truncated } from "dough";
import { rotl32, rotl64, stackGuard, store16, store32, store64, u64, windowOf, wrapI64, wrapU64 } from "dough";
import { anyLength, anywhere, ascend, byRow, caseAmong, descend, descendAside, fitsAbove, grasp, grasped, isAsked, isBraided, isNested, isOpen, passOn, roomOnStack, startIn } from "dough";
import { distance, isSameWord, stay, unitsIn, usually, windowAbove, windowBelow, windowBeside } from "dough";
import { among, as16, as32, as64, as8, chosen, lane, load, mix32, numberFrom, pick32, setWide, shl, shr, shrSigned } from "dough";
import { shuffle, simd128, slide, store, u64x2, wideAt, withLane } from "dough";
import * as E from "../index.ts";
import { access, binary, CODE_SIZE, divS32, divS64, divU32, divU64, EXIT, extended, fits, Func, Instance, low, Machine, Op, other } from "./index.ts";
import { remS32, remS64, remU32, remU64, RESTORE, shiftRightSigned, signed, TableObject, thrownBy, thrownAgain, trap, truncS32, truncU32 } from "./index.ts";
import { framesBelow, linkTo, PASSED, placeIn, simd, zipped } from "./index.ts";
import { plainlyInPlace, toHostPlainly, definitionOf, copyFew, copyMemory, isI31, fillBytes, fillFew, fillMemory, tryCopy, tryFill, askedIn, braidAt, comeBack, DEPTH, entered, enteredOnTrial, NO_FUNC, refuel, takenOver, outOfBounds, Suspension, unary, Unwinding, vector } from "./index.ts";
import { braidAtLoop, FIRST_FREE, HEAD } from "./index.ts";
import { GcObject, H, heapOf, isNullable, loadSized, loosened, makeBlanks, NOTHING, NumberArray, ref, RefArray, signExtended, storeSized, Struct, tightened } from "./index.ts";
import { aim, canSuspend, viaRegisters, WasmFunc, withdraw } from "./index.ts";


function wide(code: Fixed<u16>, at: int): i32 {
  "use inline";
  return code[at] | (code[at + 1] << 16);
}

function long(code: Fixed<u16>, at: int): u64 {
  "use inline";
  return u64(wide(code, at) >>> 0) | wrapU64(u64(wide(code, at + 2) >>> 0) << 32n);
}

/** What has a larger one is not braided. */
function offset(code: Fixed<u16>, at: int): u32 {
  "use inline";
  return usually<u32>(wide(code, at) >>> 0, wide(code, at) & 0x1fffffff);
}

/** For a call that ends there. A braid that has asked for it waits for its end. */
function returnTo(pc: u32, isAwaited: boolean): u32 {
  "use inline";
  return isAwaited ? (pc - 1) >>> 0 : pc;
}

export function tooDeep(): never {
  "use cold";
  E.throwRange("Maximum call stack size exceeded.");
}

/** `free`: the first register that is not in use. */
function translateAt(m: Machine, instance: Instance, func: u32, free: u32): void {
  "use noinline";
  m.uses(free);
  m.plainEntryOf(instance.module, instance.bodyOf(func));
  m.writeHead(instance.bodyOf(func));
}

export function chosenIn(instance: Instance, table: TableObject, type: i32): Func {
  "use noinline";
  const i = table.is64 ? instance.chosen : instance.chosen & 0xffffffffn;
  if (i >= u64(table.funcs.length)) trap("Out of bounds call_indirect");
  const f = table.funcs[int(i)];
  if (f === null || (f.typeId !== type && !f.type.isSubtypeOf(definitionOf(type)))) trap("call_indirect to a signature that does not match");
  if (f.rank !== 0 && f.instance === instance && table === instance.table) table.noteRank(instance, low(i), f);
  return f;
}

/** `first`: the register with the first argument. */
function calledFrom(m: Machine, instance: Instance, table: u32, type: i32, first: u32): Func {
  "use noinline";
  const f = chosenIn(instance, instance.tables[table], type);
  if (table !== 0 || f.typeId !== type || f.instance !== instance || f.entry === 0 || instance.tables[0].is64) return f;
  m.uses(first + f.type.link);
  instance.tables[0].noteOwn(instance, low(instance.chosen), u64(f.entry + PASSED) | wrapU64(u64(type >>> 0) << 32n));
  return f;
}

function referredTo(m: Machine, at: u32): Func {
  "use noinline";
  return (m.refs[at] as Func | null) ?? trap("call_ref to a null reference");
}

export function nothing(): never {
  "use cold";
  "use noinline";
  trap("access to a null reference");
}

export function nullAsNonNull(): never {
  "use cold";
  "use noinline";
  trap("ref.as_non_null to a null reference");
}

export function doesNotFit(isNothing: boolean): never {
  "use cold";
  "use noinline";
  if (isNothing) nothing();
  trap("ref.cast failed to cast reference to target heap type");
}

export function outsideOfArray(what: string): never {
  "use cold";
  "use noinline";
  trap("Out of bounds array." + what);
}

function structOf(v: E.JS): Struct {
  "use inline";
  return v instanceof Struct ? v : nothing();
}

function numbersOf(v: E.JS): NumberArray {
  "use inline";
  return v instanceof NumberArray ? v : nothing();
}

function referencesOf(v: E.JS): RefArray {
  "use inline";
  return v instanceof RefArray ? v : nothing();
}

function something(s: Struct): Struct {
  "use inline";
  return s !== NOTHING ? s : nothing();
}

function isOf(v: E.JS, type: i32): boolean {
  "use inline";
  if (v instanceof Struct && v.type.id === heapOf(type)) return true;
  if (v instanceof GcObject && heapOf(type) >= H.Defined) return v.type.isSubtypeOf(definitionOf(heapOf(type)));
  return v === null ? isNullable(type) : fits(v, type);
}

function fitting64(x: raw64): u64 {
  "use inline";
  const whole = wrapU64(truncated(x));
  return whole === 0x8000000000000000n ? nothing() : whole;
}

function isTightOf(s: Struct, heap: i32, fitsNull: u16): boolean {
  "use inline";
  if (s.type.id === heap) return true;
  if (s === NOTHING) return fitsNull !== 0;
  return heap >= H.Defined ? s.type.isSubtypeOf(definitionOf(heap)) : fits(s, ref(heap, false));
}

function prepare(m: Machine, f: Func, base: u32): u32 {
  "use noinline";
  m.uses(base + f.type.link);
  return (f.entry = m.entryOf(f.instance!.module, (f as WasmFunc).body));
}

function plainly(m: Machine, instance: Instance, func: u32, base: u32): u32 {
  "use noinline";
  const body = instance.bodyOf(func);
  m.uses(base + body.type.link + 1);
  return m.plainEntryOf(instance.module, body);
}

/** `isInstead`: of a copy that could not be made */
export function interpret(m: Machine, f: Func, at: u32, isInstead: boolean): void {
  "use noinline";
  if (isInstead) m.uses(at + f.type.link + 1);
  if (isInstead && f.call !== viaRegisters) withdraw(f);
  m.waysOut = (m.waysOut + 1) >>> 0;
  begin(m, f, at);
}

export function callOut(m: Machine, f: Func, at: u32): void {
  "use noinline";
  m.leave(at + f.type.link + 1);
  if (!f.isPlainHost) return f.invoke(at);
  const R = windowOf(m.words, at);
  R.set(0, toHostPlainly(f, R.get(0), R.get(1), R.get(2), R.get(3)));
}

/** To a plain host */
const MOST_GIVEN = 4;

function plainHostAt(table: TableObject, i: u32, type: i32): Func | null {
  "use inline";
  const f = i < table.funcs.length && !table.is64 ? table.funcs[i] : null;
  return f !== null && f.isPlainHost && f.typeId === type ? f : null;
}

function callPlainly(m: Machine, f: Func, at: u32): void {
  "use noinline";
  const R = windowOf(m.words, at);
  m.leave(at + MOST_GIVEN + 1);
  R.set(0, plainlyInPlace(f, R.get(0), R.get(1), R.get(2), R.get(3)));
}

function clearRefs(refs: Stack, from: u32, to: u32): void {
  "use noinline";
  for (let i = from; i < to; i++) refs[i] = null;
}

/** The arguments are in the registers from `at` on, and there the results go. */
export function begin(m: Machine, f: Func, at: u32): void {
  "use inline";
  m.words[at + f.type.link] = u64(EXIT);
  run(m, f.instance!, f.entry !== 0 ? f.entry : prepare(m, f, at), at, m.callers.length);
}

/** Of the stack, in bytes. Tail calls that go to and fro between copies and braids use it up. With less, they stay here. */
export const FOR_COPIES = 1 << 17;

/** `callers`: how many of them are from before. */
export const run: (m: Machine, first: Instance, entry: u32, start: u32, callers: u32) => void = interpreter;

export function interpreter(m: Machine, first: Instance, entry: u32, start: u32, callers: u32): void {
  "use threaded";
  "use braided";
  stackGuard();
  const code = atLeast(unitsIn(m.code), 33554464);
  const words = m.words;
  const refs = m.refs;
  const apart = distance(words, refs);
  const lowest = windowOf(words, 0);
  const highest = windowOf(words, Math.min(start + (roomOnStack() >>> 5), DEPTH));
  const isDeep = roomOnStack() < FOR_COPIES;
  const top = E.vm.top;
  const depth = E.vm.depth;
  const realm = E.realm;
  let instance = first;
  let pc: u32 = entry;
  let R = windowOf(words, start);
  let mem = instance.memory.block.contents();
  let callee = NO_FUNC;
  let link: u64 = 0n;
  let above: u16 = 0;
  let gate: u32 = 0;
  body: for (;;) {
    try {
      for (;;) {
        outside: {
          call: {
            enter: {
              pc = anywhere(pc);
              mem = anyLength(mem);
              check(pc < CODE_SIZE);
              const a = code[pc + 1];
              switch (caseAmong(code[pc])) {
                case Op.Exit:
                  link = 0n;
                  break body;
                case Op.Restore:
                  instance = m.callers.pop()!;
                  link = m.links.pop()!;
                  mem = instance.memory.block.contents();
                  R = windowBelow(R, framesBelow(link), lowest);
                  pc = placeIn(link);
                  continue;
                case Op.TooLarge:
                  tooDeep();
                case Op.Ascend:
                  ascend(R.get(code[(pc - 1) & 0x1ffffff]));
                  pc += 1;
                  continue;
                case Op.Back:
                  ascend(0n);
                  continue;
                case Op.First:
                  translateAt(m, instance, wide(code, pc + 2) >>> 0, startIn(R, words) + a + 1);
                  mem = instance.memory.block.contents();
                  continue;
                case Op.Enter: {
                  gate = pc;
                  above = a;
                  if (isOpen(pc)) break enter;
                  const func = wide(code, pc + 2) >>> 0;
                  const left = code[pc + 6];
                  if (left > 0) code[pc + 6] = left - 1;
                  if (left === 1) {
                    code[pc + 6] = braidAt(m, instance, func, startIn(R, words) + a + 1);
                    mem = instance.memory.block.contents();
                    continue;
                  }
                  if (func < instance.module.work.length) instance.module.work[func]++;
                  pc = (wide(code, pc + 4) + 3) >>> 0;
                  if (--m.fuel >= 0) continue;
                  refuel(m, instance, func, 0, startIn(R, words));
                  mem = instance.memory.block.contents();
                  continue;
                }
                case Op.Native: {
                  const at = startIn(R, words);
                  if (canSuspend || isDeep) {
                    pc = plainly(m, instance, wide(code, pc + 2) >>> 0, at);
                    continue;
                  }
                  const back = R.get(a);
                  const func = wide(code, pc + 2) >>> 0;
                  R = windowBelow(R, framesBelow(back), lowest);
                  pc = placeIn(back);
                  m.leave(at + a + 1);
                  if (--m.untilTimed < 0) enteredOnTrial(instance, at, func);
                  else entered(instance, at, func);
                  mem = instance.memory.block.contents();
                  continue;
                }
                case Op.Relay: {
                  if (code[(pc - PASSED) & 0x1ffffff] !== Op.Native || canSuspend || isDeep || m.untilTimed <= 0 || !isNested()) {
                    pc = (pc - PASSED) >>> 0;
                    continue;
                  }
                  const f = instance.funcs[wide(code, pc + 5) >>> 0];
                  if (f.call === viaRegisters) {
                    pc = (pc - PASSED) >>> 0;
                    continue;
                  }
                  pc += 7;
                  link = R.get(a);
                  m.untilTimed--;
                  m.leave((startIn(R, words) + (code[pc] >> 8)) >>> 0);
                  aim(instance);
                  R.set(0, f.call(f, R.get(0), R.get(1), R.get(2), R.get(3)));
                  mem = instance.memory.block.contents();
                  ascend(R.get(0));
                  continue;
                }
                case Op.Round: {
                  gate = wide(code, pc + 2) >>> 0;
                  above = a;
                  if (isOpen(gate)) break enter;
                  const func = wide(code, pc + 6) >>> 0;
                  const left = code[pc + 4];
                  if (left > 0) code[pc + 4] = left - 1;
                  if (left === 1) {
                    code[pc + 4] = braidAtLoop(m, instance, func, startIn(R, words) + 65536);
                    mem = instance.memory.block.contents();
                    continue;
                  }
                  if (func < instance.module.work.length) instance.module.work[func]++;
                  pc += 8;
                  if (--m.fuel >= 0) continue;
                  refuel(m, instance, func, pc - 8, startIn(R, words));
                  mem = instance.memory.block.contents();
                  continue;
                }
                case Op.GoOver: {
                  if (canSuspend || isDeep) {
                    gate = wide(code, pc + 2) >>> 0;
                    above = a;
                    if (isOpen(gate)) break enter;
                    pc += 8;
                    continue;
                  }
                  const at = startIn(R, words);
                  const back = R.get(a);
                  const from = pc;
                  R = windowBelow(R, framesBelow(back), lowest);
                  pc = placeIn(back);
                  takenOver(instance, at, wide(code, from + 6) >>> 0, from);
                  mem = instance.memory.block.contents();
                  continue;
                }
                case Op.Look: {
                  if (!isAsked()) {
                    pc += 3;
                    continue;
                  }
                  const elsewhere = askedIn(m, instance, wide(code, pc + 1) >>> 0, pc, startIn(R, words));
                  mem = instance.memory.block.contents();
                  pc = elsewhere === 0 ? pc + 3 : elsewhere;
                  continue;
                }
                case Op.Zero:
                  pc += 3;
                  for (let i: int = a; i < code[pc - 1]; i++) R.set(i & 0xffff, 0n);
                  continue;
                case Op.Jump:
                  pc = (pc + wide(code, pc + 1)) >>> 0;
                  continue;
                case Op.BrTable: {
                  const entry = pc + 4 + Math.min(low(R.get(a)), wide(code, pc + 2) >>> 0) * 2;
                  check(entry < CODE_SIZE);
                  pc = (pc + wide(code, entry)) >>> 0;
                  continue;
                }
                case Op.ByRow:
                  byRow(low(R.get(a)));
                  continue;
                case Op.Outside:
                  outOfBounds();
                case Op.Return0: {
                  const back = R.get(a);
                  R = windowBelow(R, framesBelow(back), lowest);
                  pc = placeIn(back);
                  continue;
                }
                case Op.Return1: {
                  const back = R.get(a);
                  R.set(0, R.get(code[pc + 2]));
                  R = windowBelow(R, framesBelow(back), lowest);
                  pc = placeIn(back);
                  continue;
                }
                case Op.Call:
                  if (!fitsAbove(R, a, highest)) tooDeep();
                  R.set(code[pc + 2], linkTo(pc + 10, a));
                  R = windowAbove(R, a, highest);
                  pc = wide(code, pc + 3) >>> 0;
                  continue;
                case Op.Descend:
                  if (!fitsAbove(R, a, highest)) tooDeep();
                  descend(wide(code, pc + 2) >>> 0, windowAbove(R, a, highest));
                  pc += 1;
                  continue;
                case Op.DescendAside:
                  if (!fitsAbove(R, a, highest)) tooDeep();
                  descendAside(windowAbove(R, a, highest));
                  pc += 1;
                  continue;
                case Op.PassOn:
                  passOn(wide(code, pc + 1) >>> 0);
                  continue;
                case Op.CallImport:
                  callee = instance.funcs[wide(code, pc + 2)];
                  if (callee.isPlainHost && fitsAbove(R, a, highest)) {
                    pc += 9;
                    callPlainly(m, callee, startIn(R, words) + a);
                    mem = instance.memory.block.contents();
                    continue;
                  }
                  link = linkTo(returnTo(pc + 9, stay()), a);
                  above = a;
                  break call;
                case Op.CallIndirect: {
                  const i = low(R.get(code[pc + 3]));
                  const own = i < instance.own.length && wide(code, pc + 6) === 0 ? instance.own[i] : u64(0);
                  if (signed(own >> 32n) === wide(code, pc + 4) && fitsAbove(R, a, highest)) {
                    R.set(code[pc + 2], linkTo(returnTo(pc + 13, stay()), a));
                    R = windowAbove(R, a, highest);
                    pc = low(own) - PASSED;
                    continue;
                  }
                  const host = wide(code, pc + 6) === 0 ? plainHostAt(instance.table, i, wide(code, pc + 4)) : null;
                  if (host !== null && fitsAbove(R, a, highest)) {
                    pc += 13;
                    callPlainly(m, host, startIn(R, words) + a);
                    mem = instance.memory.block.contents();
                    continue;
                  }
                  instance.chosen = R.get(code[pc + 3]);
                  callee = calledFrom(m, instance, wide(code, pc + 6) >>> 0, wide(code, pc + 4), startIn(R, words) + a);
                  link = linkTo(returnTo(pc + 13, stay()), a);
                  above = a;
                  break call;
                }
                case Op.DescendIndirect: {
                  const all = instance.own;
                  const i = low(R.get(code[pc + 2]));
                  if (i >= all.length || !fitsAbove(R, a, highest)) break outside;
                  const own = all[i];
                  if (signed(own >> 32n) !== wide(code, pc + 3)) break outside;
                  descend(low(own), windowAbove(R, a, highest));
                  pc += 1;
                  continue;
                }
                case Op.CallRef:
                  callee = referredTo(m, startIn(R, words) + code[pc + 3]);
                  link = linkTo(returnTo(pc + 11, stay()), a);
                  above = a;
                  break call;
                case Op.DescendRef: {
                  const f = windowBeside(R, apart).get(code[pc + 2]);
                  if (!(f instanceof Func) || f.instance !== instance || f.entry === 0 || !fitsAbove(R, a, highest)) break outside;
                  descend((f.entry + PASSED) >>> 0, windowAbove(R, a, highest));
                  pc += 1;
                  continue;
                }
                case Op.TailCall:
                  R.set(code[pc + 2], R.get(a));
                  pc = wide(code, pc + 3) >>> 0;
                  if (isBraided()) passOn(pc);
                  continue;
                case Op.TailImport:
                  callee = instance.funcs[wide(code, pc + 2)];
                  link = R.get(a);
                  above = 0;
                  break call;
                case Op.TailIndirect:
                  instance.chosen = R.get(code[pc + 2]);
                  callee = calledFrom(m, instance, wide(code, pc + 5) >>> 0, wide(code, pc + 3), startIn(R, words) + a);
                  link = R.get(a);
                  above = 0;
                  break call;
                case Op.TailRef:
                  callee = referredTo(m, startIn(R, words) + code[pc + 2]);
                  link = R.get(a);
                  above = 0;
                  break call;
                case Op.Mov:
                  R.set(a, R.get(code[pc + 2]));
                  pc += 3;
                  continue;
                case Op.MovWide:
                  setWide(R, a, wideAt(R, code[pc + 2]));
                  pc += 3;
                  continue;
                case Op.MovRef:
                  windowBeside(R, apart).set(a, windowBeside(R, apart).get(code[pc + 2]));
                  pc += 3;
                  continue;
                case Op.Const32:
                  R.set(a, u64(wide(code, pc + 2) >>> 0));
                  pc += 4;
                  continue;
                case Op.Small:
                  R.set(a, extended(wide(code, pc + 2)));
                  pc += 4;
                  continue;
                case Op.Const64:
                  R.set(a, long(code, pc + 2));
                  pc += 6;
                  continue;
                case Op.Select: {
                  const first = R.get(code[pc + 2]);
                  const second = R.get(code[pc + 3]);
                  R.set(a, low(R.get(code[pc + 4])) !== 0 ? first : second);
                  pc += 5;
                  continue;
                }
                case Op.SelectWide: {
                  const first = wideAt(R, code[pc + 2]);
                  const second = wideAt(R, code[pc + 3]);
                  setWide(R, a, low(R.get(code[pc + 4])) !== 0 ? first : second);
                  pc += 5;
                  continue;
                }
                case Op.ConstWide:
                  setWide(R, a, u64x2(long(code, pc + 2), long(code, pc + 6)));
                  pc += 10;
                  continue;
                case Op.Widen:
                  setWide(R, a, u64x2(R.get(code[pc + 2]), 0n));
                  pc += 3;
                  continue;
                case Op.SelectRef:
                  windowBeside(R, apart).set(a, windowBeside(R, apart).get(low(R.get(code[pc + 4])) !== 0 ? code[pc + 2] : code[pc + 3]));
                  pc += 5;
                  continue;
                case Op.GlobalGet:
                  R.set(a, instance.words[wide(code, pc + 2) >>> 0]);
                  pc += 4;
                  continue;
                case Op.GlobalSet:
                  instance.words[wide(code, pc + 2) >>> 0] = R.get(a);
                  pc += 4;
                  continue;
                case Op.NearGet:
                  R.set(a, instance.words[code[pc + 2] & 255]);
                  pc += 4;
                  continue;
                case Op.NearSet:
                  instance.words[code[pc + 2] & 255] = R.get(a);
                  pc += 4;
                  continue;
                case Op.SharedGet:
                  R.set(a, instance.globals[wide(code, pc + 2) >>> 0].low);
                  pc += 4;
                  continue;
                case Op.SharedSet:
                  instance.globals[wide(code, pc + 2) >>> 0].low = R.get(a);
                  pc += 4;
                  continue;
                case Op.ClearRefs:
                  clearRefs(refs, startIn(R, words) + a, startIn(R, words) + code[pc + 2]);
                  pc += 3;
                  continue;
                case Op.Throw:
                  pc += 9;
                  throw thrownBy(m, instance.tags[wide(code, pc - 7)], startIn(R, words) + a);
                case Op.ThrowRef:
                  pc += 7;
                  throw thrownAgain(m, startIn(R, words) + a);
                case Op.JNull:
                  if (windowBeside(R, apart).get(a) === null) pc = (pc + wide(code, pc + 2)) >>> 0;
                  else pc += 4;
                  continue;
                case Op.JNotNull:
                  if (windowBeside(R, apart).get(a) !== null) pc = (pc + wide(code, pc + 2)) >>> 0;
                  else pc += 4;
                  continue;
                case Op.JFits:
                  if (isOf(windowBeside(R, apart).get(a), wide(code, pc + 2))) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JNotFits:
                  if (!isOf(windowBeside(R, apart).get(a), wide(code, pc + 2))) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.Other:
                  other(m, instance, code[pc + 2], wide(code, pc + 3) >>> 0, wide(code, pc + 5) >>> 0, startIn(R, words) + a);
                  mem = instance.memory.block.contents();
                  pc += 7;
                  continue;
                case Op.Access:
                  access(m, instance.memories[code[pc + 3] & 255], code[pc + 2], code[pc + 3] >> 8, long(code, pc + 4), startIn(R, words) + a);
                  mem = instance.memory.block.contents();
                  pc += 8;
                  continue;
                case Op.Copy: {
                  const to = low(R.get(a)), from = low(R.get(code[pc + 2])), count = low(R.get(code[pc + 3]));
                  if (to + count <= mem.length && from + count <= mem.length) mem.set(mem.subarray(from, from + count), to);
                  else {
                    copyMemory(instance.memory, to, instance.memory, from, count);
                    mem = instance.memory.block.contents();
                  }
                  pc += 4;
                  continue;
                }
                case Op.Fill: {
                  const to = low(R.get(a)), value = low(R.get(code[pc + 2])) & 255, count = low(R.get(code[pc + 3]));
                  if (to + count <= mem.length) fillBytes(mem, to, value, count);
                  else {
                    fillMemory(instance.memory, to, value, count);
                    mem = instance.memory.block.contents();
                  }
                  pc += 4;
                  continue;
                }
                case Op.TryCopy:
                  R.set(a, u64(tryCopy(mem, low(R.get(code[pc + 2])), low(R.get(code[pc + 3])), low(R.get(code[pc + 4])), code[pc + 5]) >>> 0));
                  pc += 6;
                  continue;
                case Op.TryFill:
                  R.set(a, u64(tryFill(mem, low(R.get(code[pc + 2])), R.get(code[pc + 3]), low(R.get(code[pc + 4])), code[pc + 5]) >>> 0));
                  pc += 6;
                  continue;
                case Op.Vector:
                  vector(R, code[pc + 5], code[pc + 6] & 15, a, code[pc + 2], code[pc + 3], code[pc + 4]);
                  pc += 7;
                  continue;
                case Op.Unary:
                  R.set(a, unary(code[pc + 3], R.get(code[pc + 2])));
                  pc += 4;
                  continue;
                case Op.Binary:
                  R.set(a, binary(code[pc + 4], R.get(code[pc + 2]), R.get(code[pc + 3])));
                  pc += 5;
                  continue;
                case Op.Add32:
                  R.set(a, u64((signed(R.get(code[pc + 2])) + signed(R.get(code[pc + 3]))) >>> 0));
                  pc += 4;
                  continue;
                case Op.Sub32:
                  R.set(a, u64((signed(R.get(code[pc + 2])) - signed(R.get(code[pc + 3]))) >>> 0));
                  pc += 4;
                  continue;
                case Op.Mul32:
                  R.set(a, u64(Math.imul(signed(R.get(code[pc + 2])), signed(R.get(code[pc + 3]))) >>> 0));
                  pc += 4;
                  continue;
                case Op.DivS32:
                  R.set(a, u64(divS32(signed(R.get(code[pc + 2])), signed(R.get(code[pc + 3]))) >>> 0));
                  pc += 4;
                  continue;
                case Op.DivU32:
                  R.set(a, u64(divU32(low(R.get(code[pc + 2])), low(R.get(code[pc + 3]))) >>> 0));
                  pc += 4;
                  continue;
                case Op.RemS32:
                  R.set(a, u64(remS32(signed(R.get(code[pc + 2])), signed(R.get(code[pc + 3]))) >>> 0));
                  pc += 4;
                  continue;
                case Op.RemU32:
                  R.set(a, u64(remU32(low(R.get(code[pc + 2])), low(R.get(code[pc + 3]))) >>> 0));
                  pc += 4;
                  continue;
                case Op.And32:
                  R.set(a, u64((signed(R.get(code[pc + 2])) & signed(R.get(code[pc + 3]))) >>> 0));
                  pc += 4;
                  continue;
                case Op.Or32:
                  R.set(a, u64((signed(R.get(code[pc + 2])) | signed(R.get(code[pc + 3]))) >>> 0));
                  pc += 4;
                  continue;
                case Op.Xor32:
                  R.set(a, u64((signed(R.get(code[pc + 2])) ^ signed(R.get(code[pc + 3]))) >>> 0));
                  pc += 4;
                  continue;
                case Op.Shl32:
                  R.set(a, u64((signed(R.get(code[pc + 2])) << signed(R.get(code[pc + 3]))) >>> 0));
                  pc += 4;
                  continue;
                case Op.ShrS32:
                  R.set(a, u64((signed(R.get(code[pc + 2])) >> signed(R.get(code[pc + 3]))) >>> 0));
                  pc += 4;
                  continue;
                case Op.ShrU32:
                  R.set(a, u64((signed(R.get(code[pc + 2])) >>> signed(R.get(code[pc + 3]))) >>> 0));
                  pc += 4;
                  continue;
                case Op.Rotl32:
                  R.set(a, u64(rotl32(low(R.get(code[pc + 2])), signed(R.get(code[pc + 3])) & 31) >>> 0));
                  pc += 4;
                  continue;
                case Op.Rotr32:
                  R.set(a, u64(rotl32(low(R.get(code[pc + 2])), -signed(R.get(code[pc + 3])) & 31) >>> 0));
                  pc += 4;
                  continue;
                case Op.Add64:
                  R.set(a, wrapU64(R.get(code[pc + 2]) + R.get(code[pc + 3])));
                  pc += 4;
                  continue;
                case Op.Sub64:
                  R.set(a, wrapU64(R.get(code[pc + 2]) - R.get(code[pc + 3])));
                  pc += 4;
                  continue;
                case Op.Mul64:
                  R.set(a, wrapU64(R.get(code[pc + 2]) * R.get(code[pc + 3])));
                  pc += 4;
                  continue;
                case Op.DivS64:
                  R.set(a, divS64(R.get(code[pc + 2]), R.get(code[pc + 3])));
                  pc += 4;
                  continue;
                case Op.DivU64:
                  R.set(a, divU64(R.get(code[pc + 2]), R.get(code[pc + 3])));
                  pc += 4;
                  continue;
                case Op.RemS64:
                  R.set(a, remS64(R.get(code[pc + 2]), R.get(code[pc + 3])));
                  pc += 4;
                  continue;
                case Op.RemU64:
                  R.set(a, remU64(R.get(code[pc + 2]), R.get(code[pc + 3])));
                  pc += 4;
                  continue;
                case Op.And64:
                  R.set(a, R.get(code[pc + 2]) & R.get(code[pc + 3]));
                  pc += 4;
                  continue;
                case Op.Or64:
                  R.set(a, R.get(code[pc + 2]) | R.get(code[pc + 3]));
                  pc += 4;
                  continue;
                case Op.Xor64:
                  R.set(a, R.get(code[pc + 2]) ^ R.get(code[pc + 3]));
                  pc += 4;
                  continue;
                case Op.Shl64:
                  R.set(a, wrapU64(R.get(code[pc + 2]) << (R.get(code[pc + 3]) & 63n)));
                  pc += 4;
                  continue;
                case Op.ShrS64:
                  R.set(a, shiftRightSigned(R.get(code[pc + 2]), R.get(code[pc + 3])));
                  pc += 4;
                  continue;
                case Op.ShrU64:
                  R.set(a, R.get(code[pc + 2]) >> (R.get(code[pc + 3]) & 63n));
                  pc += 4;
                  continue;
                case Op.Rotl64:
                  R.set(a, rotl64(R.get(code[pc + 2]), signed(R.get(code[pc + 3])) & 63));
                  pc += 4;
                  continue;
                case Op.Rotr64:
                  R.set(a, rotl64(R.get(code[pc + 2]), -signed(R.get(code[pc + 3])) & 63));
                  pc += 4;
                  continue;
                case Op.Add32I:
                  R.set(a, u64((signed(R.get(code[pc + 2])) + wide(code, pc + 3)) >>> 0));
                  pc += 5;
                  continue;
                case Op.Mul32I:
                  R.set(a, u64(Math.imul(signed(R.get(code[pc + 2])), wide(code, pc + 3)) >>> 0));
                  pc += 5;
                  continue;
                case Op.And32I:
                  R.set(a, u64((signed(R.get(code[pc + 2])) & wide(code, pc + 3)) >>> 0));
                  pc += 5;
                  continue;
                case Op.Or32I:
                  R.set(a, u64((signed(R.get(code[pc + 2])) | wide(code, pc + 3)) >>> 0));
                  pc += 5;
                  continue;
                case Op.Xor32I:
                  R.set(a, u64((signed(R.get(code[pc + 2])) ^ wide(code, pc + 3)) >>> 0));
                  pc += 5;
                  continue;
                case Op.Shl32I:
                  R.set(a, u64((signed(R.get(code[pc + 2])) << code[pc + 3]) >>> 0));
                  pc += 5;
                  continue;
                case Op.ShrS32I:
                  R.set(a, u64((signed(R.get(code[pc + 2])) >> code[pc + 3]) >>> 0));
                  pc += 5;
                  continue;
                case Op.ShrU32I:
                  R.set(a, u64((signed(R.get(code[pc + 2])) >>> code[pc + 3]) >>> 0));
                  pc += 5;
                  continue;
                case Op.Rotl32I:
                  R.set(a, u64(rotl32(low(R.get(code[pc + 2])), code[pc + 3] & 31) >>> 0));
                  pc += 5;
                  continue;
                case Op.SubFrom32I:
                  R.set(a, u64((wide(code, pc + 3) - signed(R.get(code[pc + 2]))) >>> 0));
                  pc += 5;
                  continue;
                case Op.Add64I:
                  R.set(a, wrapU64(R.get(code[pc + 2]) + extended(wide(code, pc + 3))));
                  pc += 5;
                  continue;
                case Op.Mul64I:
                  R.set(a, wrapU64(R.get(code[pc + 2]) * extended(wide(code, pc + 3))));
                  pc += 5;
                  continue;
                case Op.And64I:
                  R.set(a, R.get(code[pc + 2]) & extended(wide(code, pc + 3)));
                  pc += 5;
                  continue;
                case Op.Or64I:
                  R.set(a, R.get(code[pc + 2]) | extended(wide(code, pc + 3)));
                  pc += 5;
                  continue;
                case Op.Xor64I:
                  R.set(a, R.get(code[pc + 2]) ^ extended(wide(code, pc + 3)));
                  pc += 5;
                  continue;
                case Op.Shl64I:
                  R.set(a, wrapU64(R.get(code[pc + 2]) << (u64(code[pc + 3]) & 63n)));
                  pc += 5;
                  continue;
                case Op.ShrS64I:
                  R.set(a, shiftRightSigned(R.get(code[pc + 2]), u64(code[pc + 3])));
                  pc += 5;
                  continue;
                case Op.ShrU64I:
                  R.set(a, R.get(code[pc + 2]) >> (u64(code[pc + 3]) & 63n));
                  pc += 5;
                  continue;
                case Op.Rotl64I:
                  R.set(a, rotl64(R.get(code[pc + 2]), code[pc + 3] & 63));
                  pc += 5;
                  continue;
                case Op.AddF32:
                  R.set(a, u64(bitsOf32(Math.fround(rawOf32(low(R.get(code[pc + 2]))) + rawOf32(low(R.get(code[pc + 3])))))));
                  pc += 4;
                  continue;
                case Op.SubF32:
                  R.set(a, u64(bitsOf32(Math.fround(rawOf32(low(R.get(code[pc + 2]))) - rawOf32(low(R.get(code[pc + 3])))))));
                  pc += 4;
                  continue;
                case Op.MulF32:
                  R.set(a, u64(bitsOf32(Math.fround(rawOf32(low(R.get(code[pc + 2]))) * rawOf32(low(R.get(code[pc + 3])))))));
                  pc += 4;
                  continue;
                case Op.DivF32:
                  R.set(a, u64(bitsOf32(Math.fround(rawOf32(low(R.get(code[pc + 2]))) / rawOf32(low(R.get(code[pc + 3])))))));
                  pc += 4;
                  continue;
                case Op.AddF64:
                  R.set(a, bitsOf(rawOf(R.get(code[pc + 2])) + rawOf(R.get(code[pc + 3]))));
                  pc += 4;
                  continue;
                case Op.SubF64:
                  R.set(a, bitsOf(rawOf(R.get(code[pc + 2])) - rawOf(R.get(code[pc + 3]))));
                  pc += 4;
                  continue;
                case Op.MulF64:
                  R.set(a, bitsOf(rawOf(R.get(code[pc + 2])) * rawOf(R.get(code[pc + 3]))));
                  pc += 4;
                  continue;
                case Op.DivF64:
                  R.set(a, bitsOf(rawOf(R.get(code[pc + 2])) / rawOf(R.get(code[pc + 3]))));
                  pc += 4;
                  continue;
                case Op.AddF64I:
                  R.set(a, bitsOf(rawOf(R.get(code[pc + 2])) + rawOf(long(code, pc + 3))));
                  pc += 7;
                  continue;
                case Op.MulF64I:
                  R.set(a, bitsOf(rawOf(R.get(code[pc + 2])) * rawOf(long(code, pc + 3))));
                  pc += 7;
                  continue;
                case Op.DivF64I:
                  R.set(a, bitsOf(rawOf(R.get(code[pc + 2])) / rawOf(long(code, pc + 3))));
                  pc += 7;
                  continue;
                case Op.Eq32:
                  R.set(a, low(R.get(code[pc + 2])) === low(R.get(code[pc + 3])) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.Ne32:
                  R.set(a, low(R.get(code[pc + 2])) !== low(R.get(code[pc + 3])) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.LtS32:
                  R.set(a, signed(R.get(code[pc + 2])) < signed(R.get(code[pc + 3])) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.LtU32:
                  R.set(a, low(R.get(code[pc + 2])) < low(R.get(code[pc + 3])) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.LeS32:
                  R.set(a, signed(R.get(code[pc + 2])) <= signed(R.get(code[pc + 3])) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.LeU32:
                  R.set(a, low(R.get(code[pc + 2])) <= low(R.get(code[pc + 3])) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.Eq64:
                  R.set(a, R.get(code[pc + 2]) === R.get(code[pc + 3]) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.Ne64:
                  R.set(a, R.get(code[pc + 2]) !== R.get(code[pc + 3]) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.LtS64:
                  R.set(a, wrapI64(R.get(code[pc + 2])) < wrapI64(R.get(code[pc + 3])) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.LtU64:
                  R.set(a, R.get(code[pc + 2]) < R.get(code[pc + 3]) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.LeS64:
                  R.set(a, wrapI64(R.get(code[pc + 2])) <= wrapI64(R.get(code[pc + 3])) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.LeU64:
                  R.set(a, R.get(code[pc + 2]) <= R.get(code[pc + 3]) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.EqF32:
                  R.set(a, rawEquals(+rawOf32(low(R.get(code[pc + 2]))), +rawOf32(low(R.get(code[pc + 3])))) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.NeF32:
                  R.set(a, !rawEquals(+rawOf32(low(R.get(code[pc + 2]))), +rawOf32(low(R.get(code[pc + 3])))) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.LtF32:
                  R.set(a, rawOf32(low(R.get(code[pc + 2]))) < rawOf32(low(R.get(code[pc + 3]))) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.LeF32:
                  R.set(a, rawOf32(low(R.get(code[pc + 2]))) <= rawOf32(low(R.get(code[pc + 3]))) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.EqF64:
                  R.set(a, rawEquals(rawOf(R.get(code[pc + 2])), rawOf(R.get(code[pc + 3]))) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.NeF64:
                  R.set(a, !rawEquals(rawOf(R.get(code[pc + 2])), rawOf(R.get(code[pc + 3]))) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.LtF64:
                  R.set(a, rawOf(R.get(code[pc + 2])) < rawOf(R.get(code[pc + 3])) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.LeF64:
                  R.set(a, rawOf(R.get(code[pc + 2])) <= rawOf(R.get(code[pc + 3])) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.JEq32:
                  if (low(R.get(a)) === low(R.get(code[pc + 2]))) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JNe32:
                  if (low(R.get(a)) !== low(R.get(code[pc + 2]))) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JLtS32:
                  if (signed(R.get(a)) < signed(R.get(code[pc + 2]))) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JLtU32:
                  if (low(R.get(a)) < low(R.get(code[pc + 2]))) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JLeS32:
                  if (signed(R.get(a)) <= signed(R.get(code[pc + 2]))) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JLeU32:
                  if (low(R.get(a)) <= low(R.get(code[pc + 2]))) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JEq64:
                  if (R.get(a) === R.get(code[pc + 2])) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JNe64:
                  if (R.get(a) !== R.get(code[pc + 2])) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JLtS64:
                  if (wrapI64(R.get(a)) < wrapI64(R.get(code[pc + 2]))) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JLtU64:
                  if (R.get(a) < R.get(code[pc + 2])) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JLeS64:
                  if (wrapI64(R.get(a)) <= wrapI64(R.get(code[pc + 2]))) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JLeU64:
                  if (R.get(a) <= R.get(code[pc + 2])) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JEqF32:
                  if (rawEquals(+rawOf32(low(R.get(a))), +rawOf32(low(R.get(code[pc + 2]))))) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JNeF32:
                  if (!rawEquals(+rawOf32(low(R.get(a))), +rawOf32(low(R.get(code[pc + 2]))))) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JLtF32:
                  if (rawOf32(low(R.get(a))) < rawOf32(low(R.get(code[pc + 2])))) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JLeF32:
                  if (rawOf32(low(R.get(a))) <= rawOf32(low(R.get(code[pc + 2])))) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JNotLtF32:
                  if (!(rawOf32(low(R.get(a))) < rawOf32(low(R.get(code[pc + 2]))))) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JNotLeF32:
                  if (!(rawOf32(low(R.get(a))) <= rawOf32(low(R.get(code[pc + 2]))))) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JEqF64:
                  if (rawEquals(rawOf(R.get(a)), rawOf(R.get(code[pc + 2])))) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JNeF64:
                  if (!rawEquals(rawOf(R.get(a)), rawOf(R.get(code[pc + 2])))) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JLtF64:
                  if (rawOf(R.get(a)) < rawOf(R.get(code[pc + 2]))) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JLeF64:
                  if (rawOf(R.get(a)) <= rawOf(R.get(code[pc + 2]))) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JNotLtF64:
                  if (!(rawOf(R.get(a)) < rawOf(R.get(code[pc + 2])))) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JNotLeF64:
                  if (!(rawOf(R.get(a)) <= rawOf(R.get(code[pc + 2])))) pc = (pc + wide(code, pc + 3)) >>> 0;
                  else pc += 5;
                  continue;
                case Op.JEq32I:
                  if (signed(R.get(a)) === wide(code, pc + 2)) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JNe32I:
                  if (signed(R.get(a)) !== wide(code, pc + 2)) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JLtS32I:
                  if (signed(R.get(a)) < wide(code, pc + 2)) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JLtU32I:
                  if (low(R.get(a)) < wide(code, pc + 2) >>> 0) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JGtS32I:
                  if (signed(R.get(a)) > wide(code, pc + 2)) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JGtU32I:
                  if (low(R.get(a)) > wide(code, pc + 2) >>> 0) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JLeS32I:
                  if (signed(R.get(a)) <= wide(code, pc + 2)) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JLeU32I:
                  if (low(R.get(a)) <= wide(code, pc + 2) >>> 0) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JGeS32I:
                  if (signed(R.get(a)) >= wide(code, pc + 2)) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JGeU32I:
                  if (low(R.get(a)) >= wide(code, pc + 2) >>> 0) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JEq64I:
                  if (wrapI64(R.get(a)) === i64(wide(code, pc + 2))) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JNe64I:
                  if (wrapI64(R.get(a)) !== i64(wide(code, pc + 2))) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JLtS64I:
                  if (wrapI64(R.get(a)) < i64(wide(code, pc + 2))) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JLtU64I:
                  if (R.get(a) < extended(wide(code, pc + 2))) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JGtS64I:
                  if (wrapI64(R.get(a)) > i64(wide(code, pc + 2))) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JGtU64I:
                  if (R.get(a) > extended(wide(code, pc + 2))) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JLeS64I:
                  if (wrapI64(R.get(a)) <= i64(wide(code, pc + 2))) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JLeU64I:
                  if (R.get(a) <= extended(wide(code, pc + 2))) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JGeS64I:
                  if (wrapI64(R.get(a)) >= i64(wide(code, pc + 2))) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JGeU64I:
                  if (R.get(a) >= extended(wide(code, pc + 2))) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JAnd32I:
                  if ((signed(R.get(a)) & wide(code, pc + 2)) !== 0) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JNotAnd32I:
                  if ((signed(R.get(a)) & wide(code, pc + 2)) === 0) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JZero:
                  if (low(R.get(a)) === 0) pc = (pc + wide(code, pc + 2)) >>> 0;
                  else pc += 4;
                  continue;
                case Op.JNotZero:
                  if (low(R.get(a)) !== 0) pc = (pc + wide(code, pc + 2)) >>> 0;
                  else pc += 4;
                  continue;
                case Op.Eqz32:
                  R.set(a, low(R.get(code[pc + 2])) === 0 ? 1n : 0n);
                  pc += 3;
                  continue;
                case Op.Eqz64:
                  R.set(a, R.get(code[pc + 2]) === 0n ? 1n : 0n);
                  pc += 3;
                  continue;
                case Op.Clz32:
                  R.set(a, u64(Math.clz32(low(R.get(code[pc + 2])))));
                  pc += 3;
                  continue;
                case Op.Ctz32:
                  R.set(a, u64(ctz64(R.get(code[pc + 2]) | 0x100000000n)));
                  pc += 3;
                  continue;
                case Op.Extend8:
                  R.set(a, extended((signed(R.get(code[pc + 2])) << 24) >> 24));
                  pc += 3;
                  continue;
                case Op.Extend16:
                  R.set(a, extended((signed(R.get(code[pc + 2])) << 16) >> 16));
                  pc += 3;
                  continue;
                case Op.Extend32:
                  R.set(a, extended(signed(R.get(code[pc + 2]))));
                  pc += 3;
                  continue;
                case Op.ZeroExtend32:
                  R.set(a, R.get(code[pc + 2]) & 0xffffffffn);
                  pc += 3;
                  continue;
                case Op.NegF32:
                  R.set(a, R.get(code[pc + 2]) ^ 0x80000000n);
                  pc += 3;
                  continue;
                case Op.AbsF32:
                  R.set(a, R.get(code[pc + 2]) & 0x7fffffffn);
                  pc += 3;
                  continue;
                case Op.NegF64:
                  R.set(a, R.get(code[pc + 2]) ^ 0x8000000000000000n);
                  pc += 3;
                  continue;
                case Op.AbsF64:
                  R.set(a, R.get(code[pc + 2]) & 0x7fffffffffffffffn);
                  pc += 3;
                  continue;
                case Op.SqrtF64:
                  R.set(a, bitsOf(rawSqrt(rawOf(R.get(code[pc + 2])))));
                  pc += 3;
                  continue;
                case Op.F64OfS32:
                  R.set(a, bitsOf(signed(R.get(code[pc + 2]))));
                  pc += 3;
                  continue;
                case Op.F64OfU32:
                  R.set(a, bitsOf(low(R.get(code[pc + 2]))));
                  pc += 3;
                  continue;
                case Op.F64OfS64:
                  R.set(a, bitsOf(Number(wrapI64(R.get(code[pc + 2])))));
                  pc += 3;
                  continue;
                case Op.F32OfS32:
                  R.set(a, u64(bitsOf32(Math.fround(signed(R.get(code[pc + 2]))))));
                  pc += 3;
                  continue;
                case Op.S32OfF64:
                  R.set(a, extended(truncS32(rawOf(R.get(code[pc + 2])))));
                  pc += 3;
                  continue;
                case Op.Promote:
                  R.set(a, bitsOf(+rawOf32(low(R.get(code[pc + 2])))));
                  pc += 3;
                  continue;
                case Op.Demote:
                  R.set(a, u64(bitsOf32(Math.fround(rawOf(R.get(code[pc + 2]))))));
                  pc += 3;
                  continue;
                case Op.Load8S: {
                  const at = low(R.get(code[pc + 2])) + offset(code, pc + 3);
                  if (at + 1 > mem.length) break outside;
                  R.set(a, extended((mem[at] << 24) >> 24));
                  pc += 5;
                  continue;
                }
                case Op.Load8U: {
                  const at = low(R.get(code[pc + 2])) + offset(code, pc + 3);
                  if (at + 1 > mem.length) break outside;
                  R.set(a, u64(mem[at]));
                  pc += 5;
                  continue;
                }
                case Op.Load16S: {
                  const at = low(R.get(code[pc + 2])) + offset(code, pc + 3);
                  if (at + 2 > mem.length) break outside;
                  R.set(a, extended((load16(mem, at) << 16) >> 16));
                  pc += 5;
                  continue;
                }
                case Op.Load16U: {
                  const at = low(R.get(code[pc + 2])) + offset(code, pc + 3);
                  if (at + 2 > mem.length) break outside;
                  R.set(a, u64(load16(mem, at)));
                  pc += 5;
                  continue;
                }
                case Op.Load32S: {
                  const at = low(R.get(code[pc + 2])) + offset(code, pc + 3);
                  if (at + 4 > mem.length) break outside;
                  R.set(a, extended(load32(mem, at) | 0));
                  pc += 5;
                  continue;
                }
                case Op.Load32U: {
                  const at = low(R.get(code[pc + 2])) + offset(code, pc + 3);
                  if (at + 4 > mem.length) break outside;
                  R.set(a, u64(load32(mem, at)));
                  pc += 5;
                  continue;
                }
                case Op.Load64: {
                  const at = low(R.get(code[pc + 2])) + offset(code, pc + 3);
                  if (at + 8 > mem.length) break outside;
                  R.set(a, load64(mem, at));
                  pc += 5;
                  continue;
                }
                case Op.Store8: {
                  const at = low(R.get(code[pc + 2])) + offset(code, pc + 3);
                  if (at + 1 > mem.length) break outside;
                  mem[at] = signed(R.get(a));
                  pc += 5;
                  continue;
                }
                case Op.Store16: {
                  const at = low(R.get(code[pc + 2])) + offset(code, pc + 3);
                  if (at + 2 > mem.length) break outside;
                  store16(mem, at, signed(R.get(a)) & 0xffff);
                  pc += 5;
                  continue;
                }
                case Op.Store32: {
                  const at = low(R.get(code[pc + 2])) + offset(code, pc + 3);
                  if (at + 4 > mem.length) break outside;
                  store32(mem, at, low(R.get(a)));
                  pc += 5;
                  continue;
                }
                case Op.Store64: {
                  const at = low(R.get(code[pc + 2])) + offset(code, pc + 3);
                  if (at + 8 > mem.length) break outside;
                  store64(mem, at, R.get(a));
                  pc += 5;
                  continue;
                }
                case Op.Load128: {
                  const at = low(R.get(code[pc + 2])) + offset(code, pc + 3);
                  if (at + 16 > mem.length) break outside;
                  setWide(R, a, as64(load(simd128(), mem, at)));
                  pc += 5;
                  continue;
                }
                case Op.Store128: {
                  const at = low(R.get(code[pc + 2])) + offset(code, pc + 3);
                  if (at + 16 > mem.length) break outside;
                  store(mem, at, as8(wideAt(R, a)));
                  pc += 5;
                  continue;
                }
                case Op.Load8SSum: {
                  const at = ((signed(R.get(code[pc + 2])) + signed(R.get(code[pc + 3]))) >>> 0) + offset(code, pc + 4);
                  if (at + 1 > mem.length) break outside;
                  R.set(a, extended((mem[at] << 24) >> 24));
                  pc += 6;
                  continue;
                }
                case Op.Load8USum: {
                  const at = ((signed(R.get(code[pc + 2])) + signed(R.get(code[pc + 3]))) >>> 0) + offset(code, pc + 4);
                  if (at + 1 > mem.length) break outside;
                  R.set(a, u64(mem[at]));
                  pc += 6;
                  continue;
                }
                case Op.Load16SSum: {
                  const at = ((signed(R.get(code[pc + 2])) + signed(R.get(code[pc + 3]))) >>> 0) + offset(code, pc + 4);
                  if (at + 2 > mem.length) break outside;
                  R.set(a, extended((load16(mem, at) << 16) >> 16));
                  pc += 6;
                  continue;
                }
                case Op.Load16USum: {
                  const at = ((signed(R.get(code[pc + 2])) + signed(R.get(code[pc + 3]))) >>> 0) + offset(code, pc + 4);
                  if (at + 2 > mem.length) break outside;
                  R.set(a, u64(load16(mem, at)));
                  pc += 6;
                  continue;
                }
                case Op.Load32SSum: {
                  const at = ((signed(R.get(code[pc + 2])) + signed(R.get(code[pc + 3]))) >>> 0) + offset(code, pc + 4);
                  if (at + 4 > mem.length) break outside;
                  R.set(a, extended(load32(mem, at) | 0));
                  pc += 6;
                  continue;
                }
                case Op.Load32USum: {
                  const at = ((signed(R.get(code[pc + 2])) + signed(R.get(code[pc + 3]))) >>> 0) + offset(code, pc + 4);
                  if (at + 4 > mem.length) break outside;
                  R.set(a, u64(load32(mem, at)));
                  pc += 6;
                  continue;
                }
                case Op.Load64Sum: {
                  const at = ((signed(R.get(code[pc + 2])) + signed(R.get(code[pc + 3]))) >>> 0) + offset(code, pc + 4);
                  if (at + 8 > mem.length) break outside;
                  R.set(a, load64(mem, at));
                  pc += 6;
                  continue;
                }
                case Op.Store8I: {
                  const at = low(R.get(a)) + offset(code, pc + 2);
                  if (at + 1 > mem.length) break outside;
                  mem[at] = code[pc + 4];
                  pc += 6;
                  continue;
                }
                case Op.Store16I: {
                  const at = low(R.get(a)) + offset(code, pc + 2);
                  if (at + 2 > mem.length) break outside;
                  store16(mem, at, code[pc + 4]);
                  pc += 6;
                  continue;
                }
                case Op.Store32I: {
                  const at = low(R.get(a)) + offset(code, pc + 2);
                  if (at + 4 > mem.length) break outside;
                  store32(mem, at, wide(code, pc + 4) >>> 0);
                  pc += 6;
                  continue;
                }
                case Op.Store64I: {
                  const at = low(R.get(a)) + offset(code, pc + 2);
                  if (at + 8 > mem.length) break outside;
                  store64(mem, at, extended(wide(code, pc + 4)));
                  pc += 6;
                  continue;
                }
                case Op.AddShifted32:
                  R.set(a, u64((signed(R.get(code[pc + 2])) + (signed(R.get(code[pc + 3])) << code[pc + 4])) >>> 0));
                  pc += 5;
                  continue;
                case Op.Low8:
                  R.set(a, u64(low(R.get(code[pc + 2])) & 255));
                  pc += 5;
                  continue;
                case Op.Low16:
                  R.set(a, u64(low(R.get(code[pc + 2])) & 65535));
                  pc += 5;
                  continue;
                case Op.AddTwice32:
                  R.set(a, u64((signed(R.get(code[pc + 2])) + (signed(R.get(code[pc + 3])) << 1)) >>> 0));
                  pc += 5;
                  continue;
                case Op.AddFourTimes32:
                  R.set(a, u64((signed(R.get(code[pc + 2])) + (signed(R.get(code[pc + 3])) << 2)) >>> 0));
                  pc += 5;
                  continue;
                case Op.AddEightTimes32:
                  R.set(a, u64((signed(R.get(code[pc + 2])) + (signed(R.get(code[pc + 3])) << 3)) >>> 0));
                  pc += 5;
                  continue;
                case Op.LowHalf:
                  setWide(R, a, u64x2(long(code, pc + 2), 0n));
                  pc += 6;
                  continue;
                case Op.HighHalf:
                  setWide(R, a, withLane(wideAt(R, a), 1, long(code, pc + 2)));
                  pc += 6;
                  continue;
                case Op.NoBits:
                  setWide(R, a, u64x2(0n, 0n));
                  pc += 2;
                  continue;
                case Op.AllBits:
                  setWide(R, a, u64x2(0xffffffffffffffffn, 0xffffffffffffffffn));
                  pc += 2;
                  continue;
                case Op.Pick:
                  setWide(R, a, as64(pick32(as32(wideAt(R, code[pc + 2])), 3, 2, 1, 0)));
                  numberFrom(code[pc + 3]);
                  pc += 4;
                  continue;
                case Op.Slide:
                  setWide(R, a, as64(slide(as8(wideAt(R, code[pc + 2])), as8(wideAt(R, code[pc + 3])), 3)));
                  numberFrom(code[pc + 4]);
                  pc += 5;
                  continue;
                case Op.Mix32:
                  setWide(R, a, as64(mix32(as32(wideAt(R, code[pc + 2])), as32(wideAt(R, code[pc + 3])), 3, 2, 1, 0)));
                  numberFrom(code[pc + 4]);
                  pc += 5;
                  continue;
                case Op.Shuffle:
                  setWide(R, a, as64(shuffle(as8(wideAt(R, code[pc + 2])), as8(wideAt(R, code[pc + 3])))));
                  pc += 4;
                  continue;
                case among(Op.ZipLow8, 8):
                  setWide(R, a, zipped(chosen(), wideAt(R, code[pc + 2]), wideAt(R, code[pc + 3])));
                  pc += 4;
                  continue;
                case Op.Extract8S:
                  R.set(a, extended((lane(as8(wideAt(R, code[pc + 2])), 1) << 24) >> 24));
                  numberFrom(code[pc + 3]);
                  pc += 4;
                  continue;
                case Op.Extract8U:
                  R.set(a, u64(lane(as8(wideAt(R, code[pc + 2])), 1)));
                  numberFrom(code[pc + 3]);
                  pc += 4;
                  continue;
                case Op.Extract16S:
                  R.set(a, extended((lane(as16(wideAt(R, code[pc + 2])), 1) << 16) >> 16));
                  numberFrom(code[pc + 3]);
                  pc += 4;
                  continue;
                case Op.Extract16U:
                  R.set(a, u64(lane(as16(wideAt(R, code[pc + 2])), 1)));
                  numberFrom(code[pc + 3]);
                  pc += 4;
                  continue;
                case Op.Extract32:
                  R.set(a, u64(lane(as32(wideAt(R, code[pc + 2])), 1)));
                  numberFrom(code[pc + 3]);
                  pc += 4;
                  continue;
                case Op.Extract64:
                  R.set(a, lane(wideAt(R, code[pc + 2]), 1));
                  numberFrom(code[pc + 3]);
                  pc += 4;
                  continue;
                case Op.Replace8:
                  setWide(R, a, as64(withLane(as8(wideAt(R, code[pc + 2])), 1, low(R.get(code[pc + 3])) & 255)));
                  numberFrom(code[pc + 4]);
                  pc += 5;
                  continue;
                case Op.Replace16:
                  setWide(R, a, as64(withLane(as16(wideAt(R, code[pc + 2])), 1, low(R.get(code[pc + 3])) & 0xffff)));
                  numberFrom(code[pc + 4]);
                  pc += 5;
                  continue;
                case Op.Replace32:
                  setWide(R, a, as64(withLane(as32(wideAt(R, code[pc + 2])), 1, low(R.get(code[pc + 3])))));
                  numberFrom(code[pc + 4]);
                  pc += 5;
                  continue;
                case Op.Replace64:
                  setWide(R, a, withLane(wideAt(R, code[pc + 2]), 1, R.get(code[pc + 3])));
                  numberFrom(code[pc + 4]);
                  pc += 5;
                  continue;
                case Op.Shl16By:
                  setWide(R, a, as64(shl(as16(wideAt(R, code[pc + 2])), 3)));
                  numberFrom(code[pc + 3]);
                  pc += 4;
                  continue;
                case Op.ShrS16By:
                  setWide(R, a, as64(shrSigned(as16(wideAt(R, code[pc + 2])), 3)));
                  numberFrom(code[pc + 3]);
                  pc += 4;
                  continue;
                case Op.ShrU16By:
                  setWide(R, a, as64(shr(as16(wideAt(R, code[pc + 2])), 3)));
                  numberFrom(code[pc + 3]);
                  pc += 4;
                  continue;
                case Op.Shl32By:
                  setWide(R, a, as64(shl(as32(wideAt(R, code[pc + 2])), 3)));
                  numberFrom(code[pc + 3]);
                  pc += 4;
                  continue;
                case Op.ShrS32By:
                  setWide(R, a, as64(shrSigned(as32(wideAt(R, code[pc + 2])), 3)));
                  numberFrom(code[pc + 3]);
                  pc += 4;
                  continue;
                case Op.ShrU32By:
                  setWide(R, a, as64(shr(as32(wideAt(R, code[pc + 2])), 3)));
                  numberFrom(code[pc + 3]);
                  pc += 4;
                  continue;
                case Op.Shl64By:
                  setWide(R, a, shl(wideAt(R, code[pc + 2]), 3));
                  numberFrom(code[pc + 3]);
                  pc += 4;
                  continue;
                case Op.ShrU64By:
                  setWide(R, a, shr(wideAt(R, code[pc + 2]), 3));
                  numberFrom(code[pc + 3]);
                  pc += 4;
                  continue;
                case among(Op.Lanes, 276): {
                  const op = chosen();
                  const last = op >= 0x60 && op < 0xe0 ? op & 31 : op >= 0xe0 && op < 0xf8 && (op - 0xe0) % 12 < 4 ? 0 : 32;
                  const spreads = op >= 0x0f && op < 0x15;
                  const rounds = op === 0x74 || op === 0x75 || op === 0x7a || op === 0x94 || (op >= 0x7c && op <= 0x7f);
                  const converts = op === 0x5e || op === 0x5f || (op >= 0xf8 && op <= 0x104 && op !== 0x100);
                  const hasOne = spreads || rounds || converts || op === 0x4d || op === 0x53 || op === 0x62 || (last < 11 && last !== 2 && last !== 5 && last !== 6);
                  const hasThree = op === 0x0d || op === 0x52 || (op >= 0x105 && op <= 0x10c) || op === 0x113;
                  const x = spreads ? u64x2(R.get(code[pc + 2]), 0n) : wideAt(R, code[pc + 2]);
                  const y = hasOne ? x : last >= 0x0b && last <= 0x0d ? u64x2(R.get(code[pc + 3]), 0n) : wideAt(R, code[pc + 3]);
                  const result = simd(op, 0, x, y, hasThree ? wideAt(R, code[pc + 4]) : x);
                  if (op === 0x53 || last === 3 || last === 4) R.set(a, lane(result, 0));
                  else setWide(R, a, result);
                  pc += 5;
                  continue;
                }
                case Op.Null:
                  windowBeside(R, apart).set(a, null);
                  pc += 2;
                  continue;
                case Op.NotNull:
                  if (windowBeside(R, apart).get(a) === null) nullAsNonNull();
                  pc += 2;
                  continue;
                case Op.IsNull:
                  R.set(a, windowBeside(R, apart).get(code[pc + 2]) === null ? 1n : 0n);
                  pc += 3;
                  continue;
                case Op.Length: {
                  const v = windowBeside(R, apart).get(code[pc + 2]);
                  R.set(a, u64(v instanceof GcObject ? v.n0 : nothing()));
                  pc += 3;
                  continue;
                }
                case Op.Same: {
                  const x = windowBeside(R, apart).get(code[pc + 2]), y = windowBeside(R, apart).get(code[pc + 3]);
                  R.set(a, isSameWord(x, y) || (typeof x === "number" && x === y) ? 1n : 0n);
                  pc += 4;
                  continue;
                }
                case Op.CellGet:
                  windowBeside(R, apart).set(a, instance.globals[wide(code, pc + 2) >>> 0].ref);
                  pc += 4;
                  continue;
                case Op.CellSet:
                  instance.hold(wide(code, pc + 2) >>> 0, windowBeside(R, apart).get(a));
                  pc += 4;
                  continue;
                case Op.Cast:
                  if (!isOf(windowBeside(R, apart).get(a), wide(code, pc + 2))) doesNotFit(windowBeside(R, apart).get(a) === null);
                  pc += 4;
                  continue;
                case Op.Fits:
                  R.set(a, isOf(windowBeside(R, apart).get(code[pc + 2]), wide(code, pc + 3)) ? 1n : 0n);
                  pc += 5;
                  continue;
                case Op.GetNear:
                  R.set(a, structOf(windowBeside(R, apart).get(code[pc + 2])).word(code[pc + 3] & 7));
                  pc += 4;
                  continue;
                case Op.GetMore:
                  R.set(a, structOf(windowBeside(R, apart).get(code[pc + 2])).extra.words[code[pc + 3]]);
                  pc += 4;
                  continue;
                case Op.GetRef:
                  windowBeside(R, apart).set(a, loosened(structOf(windowBeside(R, apart).get(code[pc + 2])).refs[code[pc + 3]]));
                  pc += 4;
                  continue;
                case Op.SetNear:
                  structOf(windowBeside(R, apart).get(a)).setWord(code[pc + 3] & 7, R.get(code[pc + 2]));
                  pc += 4;
                  continue;
                case Op.SetMore:
                  structOf(windowBeside(R, apart).get(a)).extra.words[code[pc + 3]] = R.get(code[pc + 2]);
                  pc += 4;
                  continue;
                case Op.SetRef:
                  structOf(windowBeside(R, apart).get(a)).refs[code[pc + 3]] = tightened(windowBeside(R, apart).get(code[pc + 2]));
                  pc += 4;
                  continue;
                case among(Op.GetN0, 7): {
                  const s = structOf(windowBeside(R, apart).get(code[pc + 2])), k = chosen();
                  R.set(a, k === 6 ? s.w1 : k === 5 ? s.w0 : u64(s.narrow(k)));
                  pc += 4;
                  continue;
                }
                case among(Op.GetF0, 5): {
                  const s = structOf(windowBeside(R, apart).get(code[pc + 2]));
                  R.set(a, u64(bitsOf32(rawOf32(s.narrow(chosen())))));
                  pc += 4;
                  continue;
                }
                case Op.SqrtF32:
                  R.set(a, u64(bitsOf32(Math.fround(rawSqrt(+rawOf32(low(R.get(code[pc + 2]))))))));
                  pc += 4;
                  continue;
                case Op.S32OfF32:
                  R.set(a, extended(truncS32(+rawOf32(low(R.get(code[pc + 2]))))));
                  pc += 4;
                  continue;
                case Op.U32OfF32:
                  R.set(a, u64(truncU32(+rawOf32(low(R.get(code[pc + 2]))))));
                  pc += 4;
                  continue;
                case Op.U32OfF64:
                  R.set(a, u64(truncU32(rawOf(R.get(code[pc + 2])))));
                  pc += 4;
                  continue;
                case Op.S64OfF32:
                  R.set(a, fitting64(+rawOf32(low(R.get(code[pc + 2])))));
                  pc += 4;
                  continue;
                case Op.S64OfF64:
                  R.set(a, fitting64(rawOf(R.get(code[pc + 2]))));
                  pc += 4;
                  continue;
                case Op.F32OfU32:
                  R.set(a, u64(bitsOf32(Math.fround(low(R.get(code[pc + 2]))))));
                  pc += 4;
                  continue;
                case Op.Clz64:
                  R.set(a, u64(clz64(R.get(code[pc + 2]))));
                  pc += 4;
                  continue;
                case Op.Ctz64:
                  R.set(a, u64(ctz64(R.get(code[pc + 2]))));
                  pc += 4;
                  continue;
                case Op.Ones32:
                  R.set(a, u64(popcount64(R.get(code[pc + 2]) & 0xffffffffn)));
                  pc += 4;
                  continue;
                case Op.Ones64:
                  R.set(a, u64(popcount64(R.get(code[pc + 2]))));
                  pc += 4;
                  continue;
                case among(Op.CeilF32, 3): {
                  const x = floatOf32(low(R.get(code[pc + 2]))), k = chosen();
                  R.set(a, u64(bitsOf32(Math.fround(k === 0 ? Math.ceil(x) : k === 1 ? Math.floor(x) : Math.trunc(x)))));
                  pc += 4;
                  continue;
                }
                case among(Op.CeilF64, 3): {
                  const x = floatOf(R.get(code[pc + 2])), k = chosen();
                  R.set(a, bitsOf(k === 0 ? Math.ceil(x) : k === 1 ? Math.floor(x) : Math.trunc(x)));
                  pc += 4;
                  continue;
                }
                case among(Op.MinF32, 2): {
                  const x = rawOf32(low(R.get(code[pc + 2]))), y = rawOf32(low(R.get(code[pc + 3])));
                  if (((bitsOf32(Math.fround(x - y)) << 1) - 1) >>> 0 >= 0xff000000 && !(x <= y && (x < 0 || x > 0))) nothing();
                  R.set(a, u64(bitsOf32(chosen() === 0 ? (x < y ? x : y) : x > y ? x : y)));
                  pc += 5;
                  continue;
                }
                case Op.SignF32:
                  R.set(a, (R.get(code[pc + 2]) & 0x7fffffffn) | (R.get(code[pc + 3]) & 0x80000000n));
                  pc += 5;
                  continue;
                case among(Op.MinF64, 2): {
                  const x = rawOf(R.get(code[pc + 2])), y = rawOf(R.get(code[pc + 3]));
                  if (wrapU64(wrapU64(bitsOf(x - y) << 1n) - 1n) >= 0xffe0000000000000n && !(x <= y && (x < 0 || x > 0))) nothing();
                  R.set(a, bitsOf(chosen() === 0 ? (x < y ? x : y) : x > y ? x : y));
                  pc += 5;
                  continue;
                }
                case Op.SignF64:
                  R.set(a, (R.get(code[pc + 2]) & 0x7fffffffffffffffn) | (R.get(code[pc + 3]) & 0x8000000000000000n));
                  pc += 5;
                  continue;
                case Op.CopyFew: {
                  const to = low(R.get(a)), from = low(R.get(code[pc + 2])), count = low(R.get(code[pc + 3]));
                  if (count < 1 || count > 128 || to + count > mem.length || from + count > mem.length) nothing();
                  copyFew(mem, to, from, count);
                  pc += 4;
                  continue;
                }
                case Op.FillFew: {
                  const to = low(R.get(a)), count = low(R.get(code[pc + 3])), x = wrapU64((R.get(code[pc + 2]) & 255n) * 0x101010101010101n);
                  if (count < 4 || count > 64 || to + count > mem.length) nothing();
                  fillFew(mem, to, x, count);
                  pc += 4;
                  continue;
                }
                case Op.TryUpFew: {
                  const to = low(R.get(code[pc + 2])), from = low(R.get(code[pc + 3])), count = low(R.get(code[pc + 4]));
                  if (count < 1 || count > 128 || to + count > mem.length || from + count > mem.length) nothing();
                  if ((to - from) >>> 0 < count) nothing();
                  copyFew(mem, to, from, count);
                  R.set(a, 1n);
                  pc += 6;
                  continue;
                }
                case Op.TryDownFew: {
                  const to = low(R.get(code[pc + 2])), from = low(R.get(code[pc + 3])), count = low(R.get(code[pc + 4]));
                  if (count < 1 || count > 128 || to + count > mem.length || from + count > mem.length) nothing();
                  if ((from - to) >>> 0 < count) nothing();
                  copyFew(mem, to, from, count);
                  R.set(a, 1n);
                  pc += 6;
                  continue;
                }
                case Op.TryFillFew: {
                  const to = low(R.get(code[pc + 2])), count = low(R.get(code[pc + 4]));
                  const x = wrapU64((R.get(code[pc + 3]) & 255n) * 0x101010101010101n);
                  if (count < 4 || count > 64 || to + count > mem.length) nothing();
                  fillFew(mem, to, x, count);
                  R.set(a, 1n);
                  pc += 6;
                  continue;
                }
                case Op.PassIndirect: {
                  const all = instance.own, i = low(R.get(code[pc + 2]));
                  if (i >= all.length) nothing();
                  const own = all[i];
                  if (signed(own >> 32n) !== wide(code, pc + 3)) nothing();
                  R.set(code[pc + 5], R.get(a));
                  passOn((low(own) - PASSED) >>> 0);
                  continue;
                }
                case Op.PassRef: {
                  const f = windowBeside(R, apart).get(code[pc + 2]);
                  if (!(f instanceof Func) || f.instance !== instance || f.entry === 0) nothing();
                  R.set(f.type.link, R.get(a));
                  passOn(f.entry);
                  continue;
                }
                case Op.IsSmall:
                  R.set(a, isI31(windowBeside(R, apart).get(code[pc + 2])) ? 1n : 0n);
                  pc += 5;
                  continue;
                case Op.CastSmall:
                  if (!isI31(windowBeside(R, apart).get(a))) nothing();
                  pc += 4;
                  continue;
                case Op.JSmall:
                  if (isI31(windowBeside(R, apart).get(a))) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JNotSmall:
                  if (!isI31(windowBeside(R, apart).get(a))) pc = (pc + wide(code, pc + 4)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.MakeSmall:
                  windowBeside(R, apart).set(a, (signed(R.get(code[pc + 2])) << 1) >> 1);
                  pc += 7;
                  continue;
                case among(Op.SmallS, 2): {
                  const v = windowBeside(R, apart).get(code[pc + 2]);
                  if (!isInt32(v)) nothing();
                  R.set(a, chosen() === 0 ? extended(v) : u64(v & 0x7fffffff));
                  pc += 7;
                  continue;
                }
                case Op.Pages:
                  if (instance.memory.limits.isShared) nothing();
                  R.set(a, u64(instance.view.length) >> 16n);
                  pc += 7;
                  continue;
                case Op.FuncAt:
                  windowBeside(R, apart).set(a, instance.funcs[wide(code, pc + 5) >>> 0]);
                  pc += 7;
                  continue;
                case Op.ValueAt: {
                  const all = instance.tables[wide(code, pc + 5) >>> 0].values, i = low(R.get(code[pc + 2]));
                  if (i >= all.length) nothing();
                  windowBeside(R, apart).set(a, all[i]);
                  pc += 7;
                  continue;
                }
                case Op.PutValue: {
                  const all = instance.tables[wide(code, pc + 5) >>> 0].values, i = low(R.get(code[pc + 2]));
                  if (i >= all.length) nothing();
                  all[i] = windowBeside(R, apart).get(code[pc + 3]);
                  pc += 7;
                  continue;
                }
                case among(Op.AtomicLoad8, 4): {
                  const at = low(R.get(code[pc + 2])) + (wide(code, pc + 5) & 0x1fffffff), k = chosen();
                  if (at + 8 > mem.length || (at & ((1 << k) - 1)) !== 0) nothing();
                  R.set(a, k === 0 ? u64(mem[at]) : k === 1 ? u64(load16(mem, at)) : k === 2 ? u64(load32(mem, at)) : load64(mem, at));
                  pc += 8;
                  continue;
                }
                case Op.Tighten:
                  grasp<Struct>(R, a, tightened(windowBeside(R, apart).get(code[pc + 2])));
                  pc += 3;
                  continue;
                case Op.Loosen:
                  windowBeside(R, apart).set(a, loosened(grasped<Struct>(R, code[pc + 2])));
                  pc += 3;
                  continue;
                case Op.PutBack:
                  windowBeside(R, apart).set(a, grasped<Struct>(R, code[pc + 2]));
                  pc += 3;
                  continue;
                case Op.Take:
                  grasp<Struct>(R, a, structOf(windowBeside(R, apart).get(code[pc + 2])));
                  pc += 3;
                  continue;
                case Op.TakeCast: {
                  const s = structOf(windowBeside(R, apart).get(code[pc + 4]));
                  if (!isTightOf(s, wide(code, pc + 2), 0)) nothing();
                  grasp<Struct>(R, a, s);
                  pc += 4;
                  continue;
                }
                case Op.MovTight:
                  grasp<Struct>(R, a, grasped<Struct>(R, code[pc + 2]));
                  pc += 3;
                  continue;
                case Op.SelectTight: {
                  const first = grasped<Struct>(R, code[pc + 2]), second = grasped<Struct>(R, code[pc + 3]);
                  grasp<Struct>(R, a, low(R.get(code[pc + 4])) !== 0 ? first : second);
                  pc += 5;
                  continue;
                }
                case Op.Nothing:
                  grasp<Struct>(R, a, NOTHING);
                  pc += 2;
                  continue;
                case Op.Something:
                  something(grasped<Struct>(R, a));
                  pc += 2;
                  continue;
                case Op.IsNothing:
                  R.set(a, grasped<Struct>(R, code[pc + 2]) === NOTHING ? 1n : 0n);
                  pc += 3;
                  continue;
                case Op.SameTight:
                  R.set(a, grasped<Struct>(R, code[pc + 2]) === grasped<Struct>(R, code[pc + 3]) ? 1n : 0n);
                  pc += 4;
                  continue;
                case Op.JNothing:
                  if (grasped<Struct>(R, a) === NOTHING) pc = (pc + wide(code, pc + 2)) >>> 0;
                  else pc += 4;
                  continue;
                case Op.JSomething:
                  if (grasped<Struct>(R, a) !== NOTHING) pc = (pc + wide(code, pc + 2)) >>> 0;
                  else pc += 4;
                  continue;
                case Op.JFitsTight:
                  if (isTightOf(grasped<Struct>(R, a), wide(code, pc + 2), code[pc + 4])) pc = (pc + wide(code, pc + 5)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.JNotFitsTight:
                  if (!isTightOf(grasped<Struct>(R, a), wide(code, pc + 2), code[pc + 4])) pc = (pc + wide(code, pc + 5)) >>> 0;
                  else pc += 6;
                  continue;
                case Op.CastTight:
                  if (!isTightOf(grasped<Struct>(R, a), wide(code, pc + 2), code[pc + 4])) nothing();
                  pc += 4;
                  continue;
                case Op.FitsTight:
                  R.set(a, isTightOf(grasped<Struct>(R, code[pc + 2]), wide(code, pc + 3), code[pc + 5]) ? 1n : 0n);
                  pc += 5;
                  continue;
                case Op.TightCell:
                  grasp<Struct>(R, a, instance.globals[wide(code, pc + 2) >>> 0].tight);
                  pc += 4;
                  continue;
                case Op.TightAtHand:
                  grasp<Struct>(R, a, instance.structs.all[code[pc + 2] & 8191]);
                  pc += 4;
                  continue;
                case Op.PutCell: {
                  const k = wide(code, pc + 2) >>> 0, cell = instance.globals[k], s = grasped<Struct>(R, a);
                  cell.tight = s;
                  cell.ref = loosened(s);
                  if (k < instance.atHand) instance.structs.all[k] = s;
                  pc += 4;
                  continue;
                }
                case Op.BlankTight: {
                  const k = wide(code, pc + 4) >>> 0, made = instance.blanks[k], next = made.loose;
                  if (!(next instanceof Struct)) nothing();
                  made.type = instance.types[wide(code, pc + 2) >>> 0];
                  instance.blanks[k] = next;
                  made.loose = null;
                  grasp<Struct>(R, a, made);
                  pc += 6;
                  continue;
                }
                case among(Op.TightN0, 7): {
                  const s = grasped<Struct>(R, code[pc + 2]), k = chosen();
                  R.set(a, k === 6 ? s.w1 : k === 5 ? s.w0 : u64(s.narrow(k)));
                  pc += 4;
                  continue;
                }
                case among(Op.TightF0, 5):
                  R.set(a, u64(bitsOf32(rawOf32(grasped<Struct>(R, code[pc + 2]).narrow(chosen())))));
                  pc += 4;
                  continue;
                case Op.TightMore: {
                  const all = grasped<Struct>(R, code[pc + 2]).extra.words;
                  if (code[pc + 3] >= all.length) nothing();
                  R.set(a, all[code[pc + 3]]);
                  pc += 4;
                  continue;
                }
                case Op.TightRef: {
                  const all = grasped<Struct>(R, code[pc + 2]).refs;
                  if (code[pc + 3] >= all.length) nothing();
                  grasp<Struct>(R, a, all[code[pc + 3]]);
                  pc += 4;
                  continue;
                }
                case Op.TightBoxed: {
                  const all = grasped<Struct>(R, code[pc + 2]).refs;
                  if (code[pc + 3] >= all.length) nothing();
                  windowBeside(R, apart).set(a, all[code[pc + 3]].loose);
                  pc += 4;
                  continue;
                }
                case Op.TightLoose:
                  windowBeside(R, apart).set(a, grasped<Struct>(R, code[pc + 2]).loose);
                  pc += 3;
                  continue;
                case Op.TightElement: {
                  const all = grasped<Struct>(R, code[pc + 2]).refs, i = low(R.get(code[pc + 3]));
                  if (i >= all.length) outsideOfArray("get");
                  grasp<Struct>(R, a, all[i]);
                  pc += 4;
                  continue;
                }
                case among(Op.PutN0, 7): {
                  const s = grasped<Struct>(R, a), k = chosen(), x = R.get(code[pc + 2]);
                  if (k === 6) s.w1 = x;
                  else if (k === 5) s.w0 = x;
                  else s.setNarrow(k, low(x));
                  pc += 4;
                  continue;
                }
                case among(Op.PutF0, 5):
                  grasped<Struct>(R, a).setNarrow(chosen(), bitsOf32(rawOf32(low(R.get(code[pc + 2])))));
                  pc += 4;
                  continue;
                case Op.PutMore: {
                  const all = grasped<Struct>(R, a).extra.words;
                  if (code[pc + 3] >= all.length) nothing();
                  all[code[pc + 3]] = R.get(code[pc + 2]);
                  pc += 4;
                  continue;
                }
                case Op.PutRef: {
                  const all = grasped<Struct>(R, a).refs;
                  if (code[pc + 3] >= all.length) nothing();
                  all[code[pc + 3]] = grasped<Struct>(R, code[pc + 2]);
                  pc += 4;
                  continue;
                }
                case Op.PutLoose:
                  grasped<Struct>(R, a).loose = windowBeside(R, apart).get(code[pc + 2]);
                  pc += 3;
                  continue;
                case Op.PutElement: {
                  const all = grasped<Struct>(R, a).refs, i = low(R.get(code[pc + 2]));
                  if (i >= all.length) outsideOfArray("set");
                  all[i] = grasped<Struct>(R, code[pc + 3]);
                  pc += 4;
                  continue;
                }
                case among(Op.SetN0, 7): {
                  const s = structOf(windowBeside(R, apart).get(a)), k = chosen(), x = R.get(code[pc + 2]);
                  if (k === 6) s.w1 = x;
                  else if (k === 5) s.w0 = x;
                  else s.setNarrow(k, low(x));
                  pc += 4;
                  continue;
                }
                case among(Op.SetF0, 5): {
                  const s = structOf(windowBeside(R, apart).get(a));
                  s.setNarrow(chosen(), bitsOf32(rawOf32(low(R.get(code[pc + 2])))));
                  pc += 4;
                  continue;
                }
                case Op.GetBoxed:
                  windowBeside(R, apart).set(a, structOf(windowBeside(R, apart).get(code[pc + 2])).refs[code[pc + 3]].loose);
                  pc += 4;
                  continue;
                case Op.GetLoose:
                  windowBeside(R, apart).set(a, structOf(windowBeside(R, apart).get(code[pc + 2])).loose);
                  pc += 3;
                  continue;
                case Op.SetLoose:
                  structOf(windowBeside(R, apart).get(a)).loose = windowBeside(R, apart).get(code[pc + 2]);
                  pc += 3;
                  continue;
                case Op.ElementTight: {
                  const all = structOf(windowBeside(R, apart).get(code[pc + 2])).refs, i = low(R.get(code[pc + 3]));
                  if (i >= all.length) outsideOfArray("get");
                  windowBeside(R, apart).set(a, loosened(all[i]));
                  pc += 4;
                  continue;
                }
                case Op.SetElementTight: {
                  const all = structOf(windowBeside(R, apart).get(a)).refs, i = low(R.get(code[pc + 2]));
                  if (i >= all.length) outsideOfArray("set");
                  all[i] = tightened(windowBeside(R, apart).get(code[pc + 3]));
                  pc += 4;
                  continue;
                }
                case Op.ElementRef: {
                  const all = referencesOf(windowBeside(R, apart).get(code[pc + 2])).refs, i = low(R.get(code[pc + 3]));
                  if (i >= all.length) outsideOfArray("get");
                  windowBeside(R, apart).set(a, all[i]);
                  pc += 4;
                  continue;
                }
                case Op.SetElementRef: {
                  const all = referencesOf(windowBeside(R, apart).get(a)).refs, i = low(R.get(code[pc + 2]));
                  if (i >= all.length) outsideOfArray("set");
                  all[i] = windowBeside(R, apart).get(code[pc + 3]);
                  pc += 4;
                  continue;
                }
                case Op.Element: {
                  const all = numbersOf(windowBeside(R, apart).get(code[pc + 2])).bytes, size = code[pc + 4] < 4 ? 1 + (code[pc + 4] >> 1) : code[pc + 4] * 4 - 12, at = low(R.get(code[pc + 3])) * size;
                  if (at + size > all.length) outsideOfArray("get");
                  R.set(a, (code[pc + 4] & 5) === 0 ? signExtended(loadSized(all, at, size), size) : loadSized(all, at, size));
                  pc += 5;
                  continue;
                }
                case Op.SetElement: {
                  const all = numbersOf(windowBeside(R, apart).get(a)).bytes, size = 1 << (code[pc + 4] & 3), at = low(R.get(code[pc + 2])) * size;
                  if (at + size > all.length) outsideOfArray("set");
                  storeSized(all, at, size, R.get(code[pc + 3]));
                  pc += 5;
                  continue;
                }
                case among(Op.Element8S, 6): {
                  const k = chosen(), size = k < 2 ? 1 : k < 4 ? 2 : k === 4 ? 4 : 8;
                  const all = numbersOf(windowBeside(R, apart).get(code[pc + 2])).bytes, at = low(R.get(code[pc + 3])) * size;
                  if (at + size > all.length) outsideOfArray("get");
                  if (k < 2) R.set(a, k === 0 ? extended((all[at] << 24) >> 24) : u64(all[at]));
                  else if (k < 4) R.set(a, k === 2 ? extended((load16(all, at) << 16) >> 16) : u64(load16(all, at)));
                  else R.set(a, k === 4 ? u64(load32(all, at)) : load64(all, at));
                  pc += 5;
                  continue;
                }
                case among(Op.SetElement8, 4): {
                  const k = chosen(), size = k === 0 ? 1 : k === 1 ? 2 : k === 2 ? 4 : 8, x = R.get(code[pc + 3]);
                  const all = numbersOf(windowBeside(R, apart).get(a)).bytes, at = low(R.get(code[pc + 2])) * size;
                  if (at + size > all.length) outsideOfArray("set");
                  if (k === 0) all[at] = low(x);
                  else if (k === 1) store16(all, at, low(x) & 0xffff);
                  else if (k === 2) store32(all, at, low(x));
                  else store64(all, at, x);
                  pc += 5;
                  continue;
                }
                case Op.Blank: {
                  const k = wide(code, pc + 4) >>> 0;
                  if (instance.blanks[k].loose === null) makeBlanks(m, instance, k, startIn(R, words) + a);
                  const made = instance.blanks[k], next = made.loose;
                  if (!(next instanceof Struct)) nothing();
                  made.type = instance.types[wide(code, pc + 2) >>> 0];
                  instance.blanks[k] = next;
                  made.loose = null;
                  windowBeside(R, apart).set(a, made);
                  pc += 6;
                  continue;
                }
                default:
                  trap("Unreachable code should not be executed");
              }
            }
            const inner = R;
            const back = R.get(above);
            if (isNested() ? code[placeIn(back)] === Op.Ascend : placeIn(back) === EXIT) {
              passOn(gate);
              continue;
            }
            if (code[placeIn(back)] !== Op.Ascend) R.set(above, wrapU64(back - 1n));
            R = windowBelow(R, framesBelow(back), lowest);
            pc = placeIn(back);
            descend(gate, inner);
            continue;
          }
          if (!fitsAbove(R, above, highest)) tooDeep();
          R = windowAbove(R, above, highest);
          const owner = callee.instance;
          if (owner === null) {
            const at = startIn(R, words);
            R = windowBelow(R, framesBelow(link), lowest);
            pc = placeIn(link);
            callOut(m, callee, at);
          } else {
            if (owner !== instance && link !== u64(RESTORE) && link !== u64(RESTORE - 1)) {
              m.callers.push(instance);
              m.links.push(link);
              link = u64(RESTORE);
            }
            instance = owner;
            R.set(callee.type.link, link);
            pc = callee.entry !== 0 ? callee.entry : prepare(m, callee, startIn(R, words));
          }
          mem = instance.memory.block.contents();
          continue;
        }
        const seen = mem.length;
        if (instance.memory.size() === seen) outOfBounds();
        mem = instance.memory.block.contents();
      }
    } catch (e) {
      const base = startIn(R, words);
      m.uses(base + 65536);
      // A copy has used the registers.
      if (pc < FIRST_FREE && (pc & (HEAD - 1)) === HEAD - 1) R.set(code[pc - 6], link);
      const found = new Unwinding(m, instance, pc, base);
      if (e instanceof Suspension) e.putAside(found, callers);
      if (!found.catches(e)) {
        m.callers.length = m.links.length = callers;
        throw e;
      }
      comeBack(top, depth, realm);
      instance = found.instance;
      pc = found.pc;
      R = windowOf(words, found.base);
      mem = instance.memory.block.contents();
    }
  }
}

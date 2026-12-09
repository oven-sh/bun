// Made by tools/from-rust/cc.sh.
import { bitOf, ctz64, i64, int, latin1, load32, popcount64, store32, swap, u64, wrapI64, wrapU64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { ctz32 } from "../rust/numbers.ts";
import { Buf } from "./own/buf.ts";
import { bytesOf32, bytesOf64 } from "../rust/buf.ts";
import { anyFrom } from "../rust/lists.ts";
import { rotateRightU32, unsignedAbsI64 } from "../rust/integers.ts";
import {
  A64_EQ,
  A64_NE,
  ADD_IMM,
  ADD_REG,
  ADR,
  ADRP,
  ANDS_REG,
  ARM64_NONE,
  ARM64_PLACED,
  A_FPR,
  BL,
  BR_REG,
  B_COND,
  B_IMM,
  CODE,
} from "./constants.ts";
import { EXT, EXTENDS, F80, FMOV, FN_ALLOCA, FN_ASM, FP, F_CALL, GPRS, I16, I32, I64, I8, IF_NOT_ZERO } from "./constants-2.ts";
import {
  MOVK,
  MOVZ,
  NODES_IN_32_KB,
  NOT_FOR_ARGUMENTS,
  NOT_SCALED,
  ORR_REG,
  SBFM,
  SETS_FLAGS,
  STUBS,
  SUB_IMM,
  SUB_REG,
} from "./constants-3.ts";
import { TBZ, TO_IMM, TRUNC, UBFM, UXTW, UXTX, V0, V31, WANTS_ADDRESS, WIDE, X0, X16, X17, ZR } from "./constants-4.ts";
import { Arm64, Arm64Generator } from "./records.ts";
import { Depends } from "./records-2.ts";
import { FnIr } from "./records-3.ts";
import { Ir, Link, Mem, Node } from "./records-4.ts";
import { Reach } from "./records-5.ts";
import { Side } from "./records-6.ts";
import { Tuning, Var } from "./records-7.ts";
import { MT_SIZE } from "./tables.ts";
import { A64_LOADS } from "./tables-2.ts";
import { A64_STORES, LOG_OF_SIZE } from "./tables-3.ts";
import { uVecAddU32 } from "./util.ts";
import { irResolve, nodeNeed } from "./ir.ts";
import { arm64Val } from "./arm64-2.ts";
import { arm64Function } from "./arm64-5.ts";
import { a64Wide, aimed, bitmask, double, rrr, setToNumber } from "./a64.ts";
import { fail, linkName, linkNoteDistance, linkWrite, readArray1, readArray4 } from "./link.ts";
import { bump } from "./link-2.ts";

export function bit(r: u8): u64 {
  "use inline";
  return wrapU64(1n << u64(r & 63));
}

export function argReg(place: u32): u8 {
  return (place & 255) + (place < A_FPR ? X0 : V0);
}

export function adrp(d: u8, at: u32, target: i64): u32 {
  const pages = int(((target >> 12n) - i64(at >>> 12)) & 0xffffffffn);
  return (ADRP | ((pages & 3) << 29) | (((pages >>> 2) & 0x7ffff) << 5) | d) >>> 0;
}

export function addressIn(d: u8, at: u32, target: u32): [u32, u32] {
  const add = rrr((WIDE | ADD_IMM | ((target & 0xfff) << 10)) >>> 0, d, d, 0);
  return [adrp(d, at, i64(target)), add];
}

export function wordIn(d: u8, at: u32, slot: u32): [u32, u32] {
  const load = rrr((A64_LOADS[I64] | (((slot & 0xfff) >> 3) << 10)) >>> 0, d, d, 0);
  return [adrp(d, at, i64(slot)), load];
}

export function writeCode(l: Link, at: u32, code: u32[]): void {
  for (let i = 0; i < code.length; i++) {
    const ins = code[i];
    linkWrite(l, at + (i >>> 0) * 4, bytesOf32(ins));
  }
}

/** A jump through the slot, and what the slot leads to at first. */
export function arm64WriteStub(l: Link, slot: u32, g: u32): u32 {
  const at = bump(l, STUBS, 24n, u64(Math.max(l.syms[g].align, 8)));
  const x: [u32, u32] = wordIn(X16, at, slot);
  const page = x[0];
  const load = x[1];
  const code: Gc<u32[]> = [
    page,
    load,
    rrr(BR_REG, 0, X16, 0),
    MOVZ | ((g & 0xffff) << 5) | X17,
    MOVK | 0x200000 | ((g >>> 16) << 5) | X17,
    aimed(B_IMM, at + 20, l.firstCall)!,
  ];
  writeCode(l, at, code);
  linkWrite(l, slot, bytesOf64(l.base + u64(at) + 12n));
  return at;
}

export function arm64WriteJumpThrough(l: Link, area: usize, slot: u32): u32 {
  const at = bump(l, area, 12n, 4n);
  const x: [u32, u32] = wordIn(X16, at, slot);
  const page = x[0];
  const load = x[1];
  writeCode(l, at, [page, load, rrr(BR_REG, 0, X16, 0)]);
  linkNoteDistance(l, at, Depends.Page21, slot);
  return at;
}

export function arm64WriteJumpWithArgument(l: Link, argument: u32, slot: u32): u32 {
  const at = bump(l, CODE, 8n, 4n);
  const parts: [u32, u32] = addressIn(0, at, argument);
  writeCode(l, at, [parts[0], parts[1]]);
  linkNoteDistance(l, at, Depends.Page21, argument);
  arm64WriteJumpThrough(l, CODE, slot);
  return at;
}

export function arm64Patch(l: Link, at: u32, target: u32): void {
  while (at !== 0) {
    const link = load32(readArray4(l, at), 0);
    if ((link & WANTS_ADDRESS) !== 0) {
      const x: Bytes = readArray1(l, at + 4);
      const d = x[0];
      const parts: [u32, u32] = addressIn(d, at, target);
      writeCode(l, at, [parts[0], parts[1]]);
      linkNoteDistance(l, at, Depends.Page21, target);
    } else {
      writeCode(l, at, [aimed(BL, at, target) ?? 0]);
    }
    at = (link & ~WANTS_ADDRESS) >>> 0;
  }
}

export function arm64Mem(base: u8, disp: i32): Mem {
  "use inline";
  return new Mem(base, ARM64_NONE, 0, disp);
}

export function memPlus(mem: Mem, d: i32): Mem {
  return arm64Mem(mem.base, (mem.disp + d) | 0);
}

export function arm64GeneratorDefault(): Arm64Generator {
  return new Arm64Generator([], [], [], [], [], [], [], 0);
}

export function arm64GeneratorGenerate(arm64Generator: Arm64Generator, ir: Ir, f: FnIr, link: Link, tuning: Tuning): void {
  arm64Generator.exit = uVecAddU32(ir.alias, 0);
  ir.back.push(0);
  const old = link.pieces[CODE].bytes;
  link.pieces[CODE].bytes = new Buf();
  const x = link.pieces[CODE].at;
  const x2: Gc<[u32, u32][]> = [];
  const x3 = f.out !== 0 || (f.flags & (FN_ALLOCA | FN_ASM)) !== 0;
  const x4: Gc<[u32, u32, u32, u32][]> = [];
  const x5 = 64 * 0;
  const x6 = f.node1 + f.stmt1 < NODES_IN_32_KB ? Reach.Within32Kb : Reach.Within1Mb;
  const x7 = ((f.out | 0) + 15) & -16;
  const x8 = f.func;
  const old2 = arm64Generator.moved();
  arm64Generator.become(arm64GeneratorDefault());
  const g = new Arm64(
    0,
    old,
    x,
    x2,
    ir.nodes,
    ir.vars,
    ir.scopes,
    ir.extra,
    ir.alias,
    link,
    tuning,
    0n,
    0n,
    0n,
    Side.AboveFramePointer,
    false,
    x3,
    true,
    false,
    0,
    x4,
    x5,
    x6,
    false,
    false,
    0,
    0,
    x7,
    0,
    x8,
    old2,
  );
  arm64Function(g, ir.stmts, 0, f.stmt1, ir.back, f);
  g.link.pieces[CODE].bytes = g.code;
  arm64Generator.become(g.s);
}

export function arm64GeneratorPlaceOf(arm64Generator: Arm64Generator, ir: Ir, l: u32): u32 {
  return arm64Generator.labels[irResolve(ir.alias, l === 0 ? arm64Generator.exit : l)] & ~ARM64_PLACED;
}

export function arm64Grow(arm64: Arm64): void {
  "use cold";
  arm64.code.resize(arm64.pc + 0x4000, 0);
}

export function arm64Ins(arm64: Arm64, ins: u32): void {
  "use inline";
  if (arm64.pc + 4 > arm64.code.length) arm64Grow(arm64);
  store32(arm64.code.room, arm64.pc, ins);
  arm64.pc += 4;
}

export function arm64Rrr(arm64: Arm64, ins: u32, d: u8, n: u8, m: u8): void {
  "use inline";
  arm64Ins(arm64, rrr(ins, d, n, m));
}

export function arm64Rr(arm64: Arm64, ins: u32, d: u8, n: u8): void {
  "use inline";
  arm64Ins(arm64, rrr(ins, d, n, 0));
}

export function arm64Here(arm64: Arm64): u32 {
  "use inline";
  return (arm64.origin + (arm64.pc >>> 0)) >>> 0;
}

export function arm64Word(arm64: Arm64, at: u32): u32 {
  const at6 = at - arm64.origin;
  return load32(arm64.code.room, at6);
}

export function arm64SetWord(arm64: Arm64, at: u32, v: u32): void {
  const at6 = at - arm64.origin;
  store32(arm64.code.room, at6, v);
}

export function arm64Mov(arm64: Arm64, ty: u8, d: u8, s: u8): void {
  if (ty <= 5) {
    arm64Rrr(arm64, (a64Wide(ty) | ORR_REG) >>> 0, d, ZR, s);
    return;
  }
  if (ty >= 8) {
    arm64Rrr(arm64, 0x4ea01c00, d, s, s);
    return;
  }
  arm64Rr(arm64, (FMOV | double(ty)) >>> 0, d, s);
}

export function arm64MovImm(arm64: Arm64, ty: u8, d: u8, v: i64): void {
  setToNumber(ty, d, v, (it: u32): void => {
    arm64Ins(arm64, it);
  });
}

export function arm64AddImm(arm64: Arm64, ty: u8, d: u8, n: u8, c: i64): void {
  const c2: i64 = ty === I64 ? c : i64(int(c & 0xffffffffn) | 0);
  const magnitude: u64 = unsignedAbsI64(c2);
  const ins = c2 < 0n ? SUB_IMM : ADD_IMM;
  if (magnitude < 0x1000n) {
    arm64Rr(arm64, (a64Wide(ty) | ins | (int(magnitude & 0xffffffffn) << 10)) >>> 0, d, n);
    return;
  }
  if (magnitude < 0x1000000n) {
    const high = int(magnitude & 0xffffffffn) >>> 12;
    const low = int(magnitude & 0xffffffffn) & 0xfff;
    arm64Rr(arm64, (a64Wide(ty) | ins | 0x400000 | (high << 10)) >>> 0, d, n);
    if (low !== 0) arm64Rr(arm64, (a64Wide(ty) | ins | (low << 10)) >>> 0, d, d);
    return;
  }
  arm64MovImm(arm64, ty, X17, c2);
  const whole = ty === I64 ? UXTX : UXTW;
  arm64Rrr(arm64, (a64Wide(ty) | ADD_REG | EXTENDS | whole) >>> 0, d, n, X17);
}

export function arm64CompareWith(arm64: Arm64, ty: u8, r: u8, c: i64): void {
  const c2: i64 = ty === I64 ? c : i64(int(c & 0xffffffffn) | 0);
  const magnitude: u64 = unsignedAbsI64(c2);
  const ins = c2 < 0n ? ADD_IMM : SUB_IMM;
  if (magnitude < 0x1000n) {
    arm64Rr(arm64, (a64Wide(ty) | ins | SETS_FLAGS | (int(magnitude & 0xffffffffn) << 10)) >>> 0, ZR, r);
    return;
  }
  if (magnitude < 0x1000000n && (magnitude & 0xfffn) === 0n) {
    const shifted = 0x400000 | (int(magnitude & 0xffffffffn) >>> 2);
    arm64Rr(arm64, (a64Wide(ty) | ins | SETS_FLAGS | shifted) >>> 0, ZR, r);
    return;
  }
  arm64MovImm(arm64, ty, X16, c2);
  arm64Rrr(arm64, (a64Wide(ty) | SUB_REG | SETS_FLAGS) >>> 0, ZR, r, X16);
}

export function arm64LogicalImm(arm64: Arm64, ins: u32, ty: u8, d: u8, n: u8, c: i64): void {
  const mask: u32 | null = bitmask(ty, c);
  if (mask !== null) {
    arm64Rr(arm64, (a64Wide(ty) | (ins ^ TO_IMM) | mask) >>> 0, d, n);
    return;
  }
  arm64MovImm(arm64, ty, X17, c);
  arm64Rrr(arm64, (a64Wide(ty) | ins) >>> 0, d, n, X17);
}

export function arm64Bitfield(arm64: Arm64, ins: u32, ty: u8, d: u8, n: u8, immr: u32, imms: u32): void {
  arm64Rr(arm64, (a64Wide(ty) | (a64Wide(ty) >>> 9) | ins | (immr << 16) | (imms << 10)) >>> 0, d, n);
}

export function arm64Extend(arm64: Arm64, mt: u8, d: u8, n: u8): void {
  const ins = mt === I8 || mt === I16 ? SBFM : UBFM;
  arm64Bitfield(arm64, ins, I32, d, n, 0, MT_SIZE[mt] * 8 - 1);
}

/** One that an instruction can name. */
export function arm64WithinReach(arm64: Arm64, m: Mem, log: u8): Mem {
  "use inline";
  if (m.how !== 0 || rotateRightU32(m.disp >>> 0, log) < 0x1000 || (m.disp >= -0x100 && m.disp < 0x100)) return m;
  return arm64ByWayOfX16(arm64, m, log);
}

export function arm64ByWayOfX16(arm64: Arm64, m: Mem, log: u8): Mem {
  "use noinline";
  if (Math.abs(m.disp) >= 0xfff000) {
    arm64MovImm(arm64, I64, X16, i64(m.disp));
    arm64Rrr(arm64, (WIDE | ADD_REG | EXTENDS | UXTX) >>> 0, X16, m.base, X16);
    return arm64Mem(X16, 0);
  }
  const isAligned = ctz32(m.disp >>> 0) >= log;
  const low = isAligned ? m.disp & 0xfff : 0;
  arm64AddImm(arm64, I64, X16, m.base, i64(m.disp - low));
  return arm64Mem(X16, low);
}

export function arm64Access(arm64: Arm64, ins: u32, log: u8, r: u8, m: Mem): void {
  const m2 = arm64WithinReach(arm64, m, log);
  const scaled = rotateRightU32(m2.disp >>> 0, log);
  if (m2.index !== ARM64_NONE) {
    const ins2 = ((ins & NOT_SCALED) | 0x200800 | m2.how) >>> 0;
    arm64Rrr(arm64, ins2, r, m2.base, m2.index);
    return;
  }
  if (m2.how === 0 && scaled < 0x1000) {
    arm64Rr(arm64, (ins | (scaled << 10)) >>> 0, r, m2.base);
    return;
  }
  if (m2.how !== 0 && r === m2.base) {
    arm64Rr(arm64, ins, r, m2.base);
    if (((ins >>> 22) & 3) === 0) {
      arm64AddImm(arm64, I64, r, r, i64(m2.disp));
      return;
    }
    return;
  }
  const ins2 = ((ins & NOT_SCALED) | ((m2.disp & 0x1ff) << 12) | m2.how) >>> 0;
  arm64Rr(arm64, ins2, r, m2.base);
}

export function arm64Load(arm64: Arm64, mt: u8, d: u8, m: Mem): void {
  "use inline";
  arm64Access(arm64, A64_LOADS[mt], LOG_OF_SIZE[mt], d, m);
}

export function arm64Store(arm64: Arm64, mt: u8, m: Mem, v: u8): void {
  "use inline";
  arm64Access(arm64, A64_STORES[mt], LOG_OF_SIZE[mt], v, m);
}

export function arm64Pair(arm64: Arm64, ins: u32, log: u8, a: u8, b: u8, m: Mem): void {
  const ins2 = (ins | (((m.disp >> log) & 127) << 15) | ((b & 31) << 10)) >>> 0;
  arm64Rr(arm64, ins2, a, m.base);
}

/** What lies in the memory of the program. */
export function arm64PageOf(arm64: Arm64, d: u8, target: i64): Mem {
  if (arm64.link.memory === null) arm64.distances.push([arm64Here(arm64), int(target & 0xffffffffn)]);
  arm64Ins(arm64, adrp(d, arm64Here(arm64), target));
  return arm64Mem(d, (int(target & 0xffffffffn) | 0) & 0xfff);
}

export function arm64Resolve(arm64: Arm64, l: u32): u32 {
  "use inline";
  return irResolve(arm64.alias, l);
}

export function arm64Target(arm64: Arm64, l: u32): u32 {
  return arm64.s.labels[arm64Resolve(arm64, l)] & ~ARM64_PLACED;
}

/** The opposite, across the next instruction. */
export function arm64SkipUnless(arm64: Arm64, ins: u32): void {
  const isOnFlags = (ins & 0xff000000) >>> 0 === B_COND;
  arm64Ins(arm64, ((ins ^ (isOnFlags ? 1 : IF_NOT_ZERO)) | 64) >>> 0);
}

/** Returns what is to be aimed. */
export function arm64Forward(arm64: Arm64, ins: u32): u32 {
  if (arm64.reach === Reach.Anywhere && ins !== B_IMM) {
    arm64SkipUnless(arm64, ins);
    ins = B_IMM;
  }
  arm64Ins(arm64, ins);
  return arm64Here(arm64) - 4;
}

export function arm64Aim(arm64: Arm64, at: u32, target: u32): void {
  const ins = arm64Word(arm64, at);
  const ins2: u32 | null = aimed(ins, at, target);
  if (ins2 !== null) {
    arm64SetWord(arm64, at, ins2);
    return;
  }
  if (ins !== B_IMM) {
    arm64ReachFurther(arm64, (ins & 0x7e000000) === TBZ ? Reach.Within1Mb : Reach.Anywhere);
    return;
  }
}

export function arm64ReachFurther(arm64: Arm64, reach: Reach): void {
  "use cold";
  arm64.failed = true;
  if (reach > arm64.reach) {
    arm64.reach = reach;
    return;
  }
}

export function arm64Jump(arm64: Arm64, ins: u32, l: u32): void {
  const l2 = arm64Resolve(arm64, l);
  const state = arm64.s.labels[l2];
  if ((state & ARM64_PLACED) === 0) {
    arm64.s.labels[l2] = 1;
    const at = arm64Forward(arm64, ins);
    arm64.s.jumps.push([at, l2]);
    return;
  }
  const ins2: u32 | null = aimed(ins, arm64Here(arm64), state & ~ARM64_PLACED);
  if (ins2 !== null) {
    arm64Ins(arm64, ins2);
    return;
  }
  arm64SkipUnless(arm64, ins);
  arm64Ins(arm64, aimed(B_IMM, arm64Here(arm64), state & ~ARM64_PLACED) ?? 0);
}

export function arm64JumpIf(arm64: Arm64, cc: u8, l: u32): void {
  arm64Jump(arm64, B_COND | cc, l);
}

export function arm64JumpOnBit(arm64: Arm64, r: u8, number: u32, isSet: boolean, l: u32): void {
  if (arm64.reach !== Reach.Within32Kb && (arm64.s.labels[arm64Resolve(arm64, l)] & ARM64_PLACED) === 0) {
    arm64LogicalImm(arm64, ANDS_REG, I64, ZR, r, wrapI64(1n << i64(number)));
    arm64JumpIf(arm64, isSet ? A64_NE : A64_EQ, l);
    return;
  }
  const ins = (TBZ | (bitOf(isSet) << 24) | ((number >>> 5) << 31) | ((number & 31) << 19)) >>> 0;
  arm64Jump(arm64, (ins | r) >>> 0, l);
}

export function arm64Place(arm64: Arm64, l: u32): void {
  arm64.s.labels[l] = (arm64Here(arm64) | ARM64_PLACED) >>> 0;
}

/** Of something in this function. Returns what is to be aimed. */
export function arm64AddressOfCode(arm64: Arm64, d: u8): u32 {
  const at = arm64Here(arm64);
  if (arm64.reach === Reach.Anywhere) arm64Ins(arm64, (ADRP | d) >>> 0);
  arm64Ins(arm64, ADR | d);
  return at;
}

export function arm64AimAddress(arm64: Arm64, at: u32, target: u32): void {
  const ins = arm64Word(arm64, at);
  const distance = (target - at) >>> 0;
  if ((ins & ADRP) >>> 0 === ADRP) {
    const x: [u32, u32] = addressIn(ins & 255, at, target);
    const page = x[0];
    const add = x[1];
    arm64SetWord(arm64, at, page);
    arm64SetWord(arm64, at + 4, add);
    return;
  }
  if ((distance + 0x100000) >>> 0 < 0x200000) {
    arm64SetWord(arm64, at, (ins | (((distance >>> 2) & 0x7ffff) << 5)) >>> 0);
    return;
  }
  arm64ReachFurther(arm64, Reach.Anywhere);
}

export function arm64N(arm64: Arm64, n: u32): Node {
  "use inline";
  return arm64.nodes[n];
}

export function arm64Var(arm64: Arm64, v: u32): View<Var> {
  "use inline";
  return arm64.vars[v];
}

export function arm64X(arm64: Arm64, i: u32): u32 {
  "use inline";
  return arm64.extra[i];
}

export function arm64IsTemp(arm64: Arm64, r: u8): boolean {
  "use inline";
  return (arm64.pool & bit(r)) !== 0n;
}

export function arm64IfTemp(arm64: Arm64, r: u8): u8 {
  "use inline";
  if (arm64IsTemp(arm64, r)) return r;
  return ARM64_NONE;
}

export function arm64Take(arm64: Arm64, r: u8): void {
  "use inline";
  arm64.free &= wrapU64(~bit(r));
}

export function arm64Release(arm64: Arm64, r: u8): void {
  "use inline";
  arm64.free |= bit(r) & arm64.pool;
}

export function arm64ReleaseAddress(arm64: Arm64, m: Mem): void {
  "use inline";
  arm64.free |= (bit(m.base) | bit(m.index)) & arm64.pool;
}

export function arm64Spare(arm64: Arm64): u32 {
  "use inline";
  return popcount64(arm64.free & GPRS);
}

export function arm64OutOfRegisters(arm64: Arm64): u8 {
  "use cold";
  const name = latin1(linkName(arm64.link, arm64.func));
  fail(arm64.link, `internal error: out of registers in "${name}"`);
  return X0;
}

export function arm64Alloc(arm64: Arm64, ty: u8): u8 {
  "use inline";
  const m: u64 = arm64.free & (ty <= I64 ? GPRS : wrapU64(~GPRS));
  if (m === 0n) return arm64OutOfRegisters(arm64);
  const best: u64 = m & NOT_FOR_ARGUMENTS;
  const r = ctz64(best !== 0n ? best : m);
  arm64Take(arm64, r);
  return r;
}

/** The register for a result: the one asked for if that can be had. If it is that of a variable, it is written last. */
export function arm64Dst(arm64: Arm64, ty: u8, hint: u8): u8 {
  "use inline";
  if ((arm64.free & bit(hint)) !== 0n) {
    arm64Take(arm64, hint);
    return hint;
  }
  if (hint !== ARM64_NONE && !arm64IsTemp(arm64, hint)) return hint;
  return arm64Alloc(arm64, ty);
}

export function arm64Slot(arm64: Arm64, size: i32): Mem {
  if (!arm64.framed) {
    arm64.failed = true;
    arm64.framed = true;
  }
  arm64.spill = ((arm64.spill + size - 1) & (0 - size)) + size;
  arm64.spillMax = Math.max(arm64.spillMax, arm64.spill);
  const x = arm64.side;
  if (x === Side.AboveFramePointer) return arm64Mem(FP, arm64.spill - size);
  return arm64Mem(FP, 0 - arm64.spill);
}

export function arm64SpillReg(arm64: Arm64, ty: u8, r: u8): Mem {
  const s = arm64Slot(arm64, ty >= F80 ? 16 : 8);
  arm64Store(arm64, ty, s, r);
  arm64Release(arm64, r);
  return s;
}

export function arm64LoadAny(arm64: Arm64, mt: u8, hint: u8, m: Mem): u8 {
  const d = arm64Dst(arm64, mt, hint);
  arm64Load(arm64, mt, d, m);
  return d;
}

/** Takes one register at most. It is read behind the other operands, which may set it. */
export function arm64IsLeaf(d: Node): boolean {
  "use inline";
  return d.fl < 16;
}

/** Whether `held` may not stay in its register while `d` is evaluated. */
export function arm64Crowds(arm64: Arm64, d: Node, held: u8): boolean {
  "use inline";
  return (
    arm64IsTemp(arm64, held) &&
    ((d.fl & F_CALL) !== 0 || arm64Spare(arm64) < Math.min(nodeNeed(d) + 2, 4) || popcount64(arm64.free >> 32n) < 3)
  );
}

export function arm64Into(arm64: Arm64, n: u32, r: u8): void {
  "use inline";
  const v = arm64Val(arm64, n, r);
  if (v !== r) {
    arm64Mov(arm64, arm64N(arm64, n).ty, r, v);
    arm64Release(arm64, v);
    arm64Take(arm64, r);
    return;
  }
}

/** All at once. Each is where to, and where from. */
export function arm64MoveAll(arm64: Arm64, ty: u8, moves: Bytes[], movesFrom: usize, movesTo: usize): void {
  let left: usize = movesTo - movesFrom;
  while (left !== 0) {
    const isRead = (r: u8): boolean => {
      const to = movesFrom + left;
      return anyFrom(movesFrom, to, i => {
        const it = moves[i];
        return it[1] === r && it[0] !== r;
      });
    };
    const end = left;
    let found: usize | null = null;
    for (let item = 0; item < end; item++) {
      if (!isRead(moves[movesFrom + item][0])) {
        found = item;
        break;
      }
    }
    if (found !== null) {
      const x = moves[movesFrom + found];
      const to = x[0];
      const from = x[1];
      if (to !== from) arm64Mov(arm64, ty, to, from);
      left--;
      swap(moves, movesFrom + found, movesFrom + left);
    } else {
      const aside = ty <= I64 ? X16 : V31;
      const from = moves[movesFrom][1];
      arm64Mov(arm64, ty, aside, from);
      moves[movesFrom][1] = aside;
    }
  }
}

/** What only looks at the lower half needs no truncation. */
export function arm64Low(arm64: Arm64, n: u32): u32 {
  "use inline";
  const d = arm64N(arm64, n);
  if (d.op === TRUNC) return d.a;
  return n;
}

/** What is stored in `mt` needs no extension. */
export function arm64Narrow(arm64: Arm64, mt: u8, n: u32): u32 {
  "use inline";
  const d = arm64N(arm64, n);
  if (d.op === EXT && MT_SIZE[d.x] >= MT_SIZE[mt]) return arm64Low(arm64, d.a);
  return arm64Low(arm64, n);
}

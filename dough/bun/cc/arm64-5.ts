// Made by tools/from-rust/cc.sh.
import { bitOf, ctz64, i64, popcount64, store32, u64, wrapI64, wrapU64 } from "dough";
import { filled } from "../rust/core.ts";
import { kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { twoBytes, zeros } from "../rust/buf.ts";
import { anyFrom, at5, with4 } from "../rust/lists.ts";
import {
  A64_EQ,
  A64_GT,
  A64_LT,
  ADD_REG,
  ARM64_NONE,
  ARM64_PLACED,
  A_OFFSET,
  A_STACK,
  BLR,
  BR_REG,
  BYTES_LIKELY_TO_BE_SPILLED,
  B_COND,
  B_IMM,
  CALL_DIRECT,
  CALL_MULTI,
  CALL_NORETURN,
  CALL_PAIR,
  CODE,
} from "./constants.ts";
import {
  EXTENDS,
  F64,
  FMOV_TO_GPR,
  FN_ASM,
  FN_FRAME,
  FN_NAKED,
  FN_NO_TIER,
  FN_SAVE_ALL,
  FN_TRY,
  FN_VARARG,
  FP,
  F_CALL,
  GPRS,
  HI,
  I32,
  I64,
  IR_OPAQUE,
  LDP_X_AND_MOVE_BASE,
  LO,
  LOADS_IT,
  LR,
} from "./constants-2.ts";
import { MI, MOVES_BASE_FIRST, MOVK, MOVZ, NOREG, RET_LR, SCALES, SETS_FLAGS, SP, STP_D, STP_X, SUB_IMM, SUB_REG } from "./constants-3.ts";
import { S_RET, UXTW, UXTX, V0, V128, V31, VOID, V_ADDR, V_ZEXT, WANTS_ADDRESS, WIDE, X0, X16, X17, ZR } from "./constants-4.ts";
import { Arm64 } from "./records.ts";
import { Depends } from "./records-2.ts";
import { FnIr } from "./records-3.ts";
import { Mem, Node } from "./records-4.ts";
import { Side, Stmt } from "./records-6.ts";
import { Var, Variables } from "./records-7.ts";
import { A64_STORES, LOADS_TO_64_BITS, REGISTERS } from "./tables-3.ts";
import { handlerAt, irCase, irResolve } from "./ir.ts";
import { tuningStartOfCounter } from "./program.ts";
import { abiParts } from "./abi.ts";
import { variablesAllocate, variablesLayOut } from "./frame.ts";
import {
  argReg,
  arm64Access,
  arm64AddImm,
  arm64AddressOfCode,
  arm64Aim,
  arm64CompareWith,
  arm64Extend,
  arm64Forward,
  arm64Here,
  arm64IfTemp,
  arm64Ins,
  arm64Into,
  arm64Jump,
  arm64JumpIf,
  arm64Load,
  arm64Low,
  arm64Mem,
  arm64Mov,
  arm64MovImm,
  arm64MoveAll,
  arm64N,
  arm64PageOf,
  arm64Pair,
  arm64Resolve,
  arm64Rr,
  arm64Rrr,
  arm64SpillReg,
  arm64Store,
  arm64Take,
  arm64Var,
  arm64X,
  bit,
} from "./arm64.ts";
import { arm64Val } from "./arm64-2.ts";
import { arm64CallSymbol, arm64PassInTurns } from "./arm64-4.ts";
import { arm64Emit } from "./arm64-6.ts";
import { a64Wide, aimed } from "./a64.ts";
import { endFunction, linkNoteDistance, linkStore, writeAddressesOfLabels } from "./link.ts";
import { bump, callSlot, want } from "./link-2.ts";

export function arm64Call(arm64: Arm64, d: Node): u8 {
  const first = d.b + 4;
  const count = d.c;
  let calls: u32 = 0;
  let heavy: boolean = false;
  for (let i = 0; i < count; i++) {
    const fl = arm64N(arm64, arm64X(arm64, first + i * 2)).fl;
    calls += fl & F_CALL;
    heavy ||= fl >= 32;
  }
  const direct = (d.x & CALL_DIRECT) !== 0;
  const onStack = arm64X(arm64, d.b) !== 0;
  let target: Mem | null = null;
  if (!direct && ((arm64N(arm64, d.a).fl & F_CALL) !== 0 || arm64N(arm64, d.a).fl >= 32)) {
    const r = arm64Val(arm64, d.a, ARM64_NONE);
    target = arm64SpillReg(arm64, I64, r);
  }
  if (calls === 0 && !heavy && !onStack) {
    for (let i = 0; i < count; i++) {
      const n = arm64Low(arm64, arm64X(arm64, first + i * 2));
      arm64Into(arm64, n, argReg(arm64X(arm64, first + i * 2 + 1)));
    }
  } else {
    arm64PassInTurns(arm64, first, count, calls, onStack);
  }
  if (direct) {
    arm64CallSymbol(arm64, d.a);
  } else {
    const s = target;
    if (s !== null) {
      arm64Load(arm64, I64, X16, s);
      arm64Rr(arm64, BLR, 0, X16);
    } else {
      const r = arm64Val(arm64, d.a, ARM64_NONE);
      arm64Rr(arm64, BLR, 0, r);
    }
  }
  arm64.free = arm64.pool;
  if ((d.x & CALL_NORETURN) !== 0) arm64.live = false;
  if ((d.x & CALL_MULTI) !== 0) {
    const result = arm64X(arm64, d.b + 2);
    const abi = arm64X(arm64, d.b + 3);
    const all = abiParts(abi & 255);
    for (let i = 0; i < all.length; i++) {
      const x = all[i];
      const off = x[0];
      const mt = x[1];
      const from = (i & 255) + (mt === I64 ? X0 : V0);
      if ((d.x & CALL_PAIR) !== 0) {
        arm64Put(arm64, arm64Var(arm64, [result, abi >>> 8][i]).copy(), mt, from);
      } else {
        arm64Store(arm64, mt, arm64Mem(FP, arm64Var(arm64, result).off + (off | 0)), from);
      }
    }
    return ARM64_NONE;
  }
  let r: u8;
  if (d.ty === I32 || d.ty === I64) {
    r = X0;
  } else {
    if (d.ty === VOID) return ARM64_NONE;
    r = V0;
  }
  arm64Take(arm64, r);
  return r;
}

/** The bits of a register that holds an `mt`. */
export function arm64Put(arm64: Arm64, v: Var, mt: u8, from: u8): void {
  if (v.reg === NOREG) {
    arm64Store(arm64, mt, arm64Mem(FP, v.off), from);
    return;
  }
  if (v.mt < I32) {
    arm64Extend(arm64, v.mt, v.reg, from);
    return;
  }
  if (v.reg < V0 !== from < V0) {
    arm64Rr(arm64, (a64Wide(v.mt) | (a64Wide(v.mt) >>> 9) | FMOV_TO_GPR) >>> 0, v.reg, from);
    return;
  }
  if (v.reg !== from || (v.mt === I32 && (v.fl & V_ZEXT) !== 0)) {
    arm64Mov(arm64, v.mt, v.reg, from);
    return;
  }
}

export function arm64Case(arm64: Arm64, at: u32, i: u32): [i64, i64, u32] {
  return irCase(arm64.extra, at, i);
}

export function arm64Cases(arm64: Arm64, s: Stmt, ty: u8, r: u8, a: u32, b: u32): void {
  const at = s.b + 1;
  const n = b - a;
  let below: u8;
  let above: u8;
  if (s.x !== 0) {
    below = LO;
    above = HI;
  } else {
    below = A64_LT;
    above = A64_GT;
  }
  if (n >= 4) {
    const lo: i64 = arm64Case(arm64, at, a)[0];
    const hi: i64 = arm64Case(arm64, at, b - 1)[1];
    const range: u64 = wrapU64(wrapI64(hi - lo));
    if (range < u64(n) * 4n + 8n) {
      let index: u8 = r;
      if (lo !== 0n) {
        index = X17;
        arm64AddImm(arm64, ty, X17, r, wrapI64(0n - lo));
      }
      arm64CompareWith(arm64, ty, index, wrapI64(range));
      arm64JumpIf(arm64, HI, s.c);
      const table = arm64AddressOfCode(arm64, X16);
      arm64.s.tables.push([table, at, a, b, s.c]);
      const how = SCALES | (ty === I64 ? UXTX : UXTW);
      const base = arm64Mem(X16, 0);
      const entry = new Mem(base.base, index, how, base.disp);
      arm64Access(arm64, at5(LOADS_TO_64_BITS, I32), 2, X17, entry);
      arm64Rrr(arm64, (WIDE | ADD_REG) >>> 0, X16, X16, X17);
      arm64Rr(arm64, BR_REG, 0, X16);
      for (let i = a; i < b; i++) {
        const l = arm64Resolve(arm64, arm64Case(arm64, at, i)[2]);
        arm64.s.labels[l] = Math.max(arm64.s.labels[l], 1);
      }
      return;
    }
    const mid = a + (0 + Math.trunc(n / 2));
    arm64CompareWith(arm64, ty, r, arm64Case(arm64, at, mid)[0]);
    const upper2 = arm64Forward(arm64, B_COND | (below ^ 1));
    arm64Cases(arm64, s, ty, r, a, mid);
    arm64Aim(arm64, upper2, arm64Here(arm64));
    arm64Cases(arm64, s, ty, r, mid, b);
    return;
  }
  for (let i = a; i < b; i++) {
    const x: [i64, i64, u32] = arm64Case(arm64, at, i);
    const lo: i64 = x[0];
    const hi: i64 = x[1];
    const l = x[2];
    arm64CompareWith(arm64, ty, r, lo);
    if (lo === hi) {
      arm64JumpIf(arm64, A64_EQ, l);
    } else {
      arm64JumpIf(arm64, below, s.c);
      arm64CompareWith(arm64, ty, r, hi);
      arm64JumpIf(arm64, above ^ 1, l);
    }
  }
  arm64Jump(arm64, B_IMM, s.c);
}

export function arm64GiveBack(arm64: Arm64, s: Stmt): void {
  const x = arm64N(arm64, s.a);
  const y = arm64N(arm64, s.b);
  const first = x.ty <= I64 ? X0 : V0;
  if (s.op === S_RET) {
    arm64Into(arm64, arm64Low(arm64, s.a), first);
    return;
  }
  const values: [u32, u32, u32, u32] = x.op === IR_OPAQUE ? [x.a, x.b, y.a, y.b] : [s.a, s.b, 0, 0];
  const x2: Bytes = zeros(2);
  let moves: [Bytes, Bytes, Bytes, Bytes] = [x2, x2, x2, x2];
  let count: usize = 0;
  const all: u32[] = [values[0], values[1], values[2], values[3]];
  for (let i = 0; i < 4; i++) {
    const item = first + i;
    const item2 = all[i];
    if (item2 === 0) continue;
    const next = arm64Val(arm64, item2, arm64IfTemp(arm64, item));
    const at = count;
    moves = with4(moves, at, twoBytes(item, next));
    count++;
  }
  arm64MoveAll(arm64, Math.max(x.ty, I64), [kept(moves[0]), kept(moves[1]), kept(moves[2]), kept(moves[3])], 0, count);
}

export function arm64BytesSaved(arm64: Arm64): i32 {
  return (popcount64(arm64.saved) * 8 + 15) & -16;
}

export function arm64SaveOrRestore(arm64: Arm64, loads: u32): void {
  const x = arm64.side;
  const at = x === Side.AboveFramePointer ? 16 : 0 - arm64BytesSaved(arm64);
  arm64SaveOrRestoreAt(arm64, loads, FP, at);
}

export function arm64SaveOrRestoreAt(arm64: Arm64, loads: u32, base: u8, at: i32): void {
  const all: [u64, u32, u8][] = [
    [GPRS, STP_X, I64],
    [wrapU64(~GPRS), STP_D, F64],
  ];
  for (const item of all) {
    const class_ = item[0];
    const pair = item[1];
    const mt = item[2];
    let left: u64 = arm64.saved & class_;
    while (left !== 0n) {
      const first = ctz64(left);
      left &= left - 1n;
      if (left === 0n) {
        arm64Access(arm64, (A64_STORES[mt] | loads) >>> 0, 3, first, arm64Mem(base, at));
        at += 8;
        break;
      }
      arm64Pair(arm64, (pair | loads) >>> 0, 3, first, ctz64(left), arm64Mem(base, at));
      left &= left - 1n;
      at += 16;
    }
  }
}

/** How many instructions it takes to make room on the stack. */
export function arm64FormOfFrame(arm64: Arm64, bytes: i32): u32 {
  if (bytes <= 504 && arm64.side === Side.AboveFramePointer) return 0;
  if (bytes >= 0x800 && arm64.probesStack) return 9;
  if (bytes <= 0xfff) return 1;
  return 3;
}

export function arm64LowerStackPointerByX16(arm64: Arm64): void {
  if (!arm64.probesStack) {
    arm64Rrr(arm64, (WIDE | SUB_REG | EXTENDS | UXTX) >>> 0, SP, SP, X16);
    return;
  }
  arm64Rrr(arm64, (WIDE | SUB_REG | EXTENDS | UXTX) >>> 0, X16, SP, X16);
  const top = arm64Here(arm64);
  arm64Load(arm64, I64, ZR, arm64Mem(SP, 0));
  arm64AddImm(arm64, I64, SP, SP, -0x1000n);
  arm64Rrr(arm64, (WIDE | SUB_REG | SETS_FLAGS | EXTENDS | UXTX) >>> 0, ZR, SP, X16);
  const again: u32 | null = aimed(B_COND | HI, arm64Here(arm64), top);
  arm64Ins(arm64, again!);
  arm64AddImm(arm64, I64, SP, X16, 0n);
  arm64Load(arm64, I64, ZR, arm64Mem(SP, 0));
}

/** Returns where the size goes. */
export function arm64Prologue(arm64: Arm64, form: u32): u32 {
  arm64.beginOfPrologue = arm64Here(arm64);
  if (0 !== 0) {
    arm64Pair(arm64, (STP_X | MOVES_BASE_FIRST) >>> 0, 3, 0, 1, arm64Mem(SP, -64));
    const all: u8[] = [2, 4, 6];
    for (const item of all) {
      arm64Pair(arm64, STP_X, 3, item, item + 1, arm64Mem(SP, item * 8));
    }
  }
  if (arm64.side === Side.BelowFramePointer) {
    arm64Pair(arm64, (STP_X | MOVES_BASE_FIRST) >>> 0, 3, FP, LR, arm64Mem(SP, -16));
    const saved: i64 = i64(arm64BytesSavedFirst(arm64));
    if (saved !== 0n) {
      arm64AddImm(arm64, I64, SP, SP, -saved);
      arm64SaveOrRestoreAt(arm64, 0, SP, 0);
    }
    arm64AddImm(arm64, I64, FP, SP, saved);
  }
  const at = arm64Here(arm64);
  for (let item = 0; item < form; item++) {
    arm64Ins(arm64, 0);
  }
  if (arm64.side === Side.AboveFramePointer) {
    arm64Pair(arm64, STP_X, 3, FP, LR, arm64Mem(SP, 0));
    arm64AddImm(arm64, I64, FP, SP, 0n);
  }
  arm64SaveOrRestore(arm64, 0);
  if (arm64.side === Side.AboveFramePointer && arm64.out !== 0) arm64AddImm(arm64, I64, SP, SP, i64(0 - arm64.out));
  return at;
}

/** Ahead of the frame pointer, which is what can be described. */
export function arm64BytesSavedFirst(arm64: Arm64): i32 {
  return 0 + 0 * arm64BytesSaved(arm64);
}

export function arm64BytesOfFrame(arm64: Arm64): i32 {
  const x = arm64.side;
  const out = x === Side.AboveFramePointer ? 0 : arm64.out - arm64BytesSavedFirst(arm64);
  return ((arm64.spillMax + 15) & -16) + out;
}

export function arm64SetSizeOfFrame(arm64: Arm64, at: u32, form: u32): void {
  const bytes = arm64BytesOfFrame(arm64);
  const end = arm64.pc;
  arm64.failed ||= arm64FormOfFrame(arm64, bytes) > form;
  arm64.pc = at - arm64.origin;
  if (form === 0) {
    arm64Pair(arm64, (STP_X | MOVES_BASE_FIRST) >>> 0, 3, FP, LR, arm64Mem(SP, 0 - bytes));
  } else if (form === 1) {
    arm64Rr(arm64, (WIDE | SUB_IMM | ((bytes & 0xfff) << 10)) >>> 0, SP, SP);
  } else {
    arm64Ins(arm64, MOVZ | ((bytes & 0xffff) << 5) | X16);
    arm64Ins(arm64, MOVK | 0x200000 | ((bytes >>> 16) << 5) | X16);
    arm64LowerStackPointerByX16(arm64);
  }
  arm64.pc = end;
}

export function arm64Epilogue(arm64: Arm64): void {
  if (arm64.framed) {
    arm64SaveOrRestore(arm64, LOADS_IT);
    const x = arm64.side;
    const bytes = x === Side.AboveFramePointer ? arm64BytesOfFrame(arm64) : 16 + 0;
    if (arm64.movesSp || arm64.side === Side.BelowFramePointer) arm64AddImm(arm64, I64, SP, FP, 0n);
    if (bytes <= 504) {
      arm64Pair(arm64, LDP_X_AND_MOVE_BASE, 3, FP, LR, arm64Mem(SP, bytes));
    } else {
      arm64Pair(arm64, (STP_X | LOADS_IT) >>> 0, 3, FP, LR, arm64Mem(SP, 0));
      arm64AddImm(arm64, I64, SP, SP, i64(bytes));
    }
  }
  arm64Ins(arm64, RET_LR);
}

export function arm64Receive(arm64: Arm64, f: FnIr): void {
  const parameterIn: Gc<u32[]> = filled<u32>(40, 0);
  let waiting: u64 = 0n;
  const end = f.params + f.nparams * 4;
  for (let p = f.params; p < end; p += 4) {
    const d = arm64.vars[arm64.extra[p]].copy();
    const place = arm64.extra[p + 1];
    if (place >= A_STACK || (d.weight === 0 && (d.fl & V_ADDR) === 0)) continue;
    const from = argReg(place);
    if (d.reg === NOREG) {
      const to = arm64Mem(FP, d.off + (arm64.extra[p + 2] | 0));
      arm64Store(arm64, arm64.extra[p + 3] & 255, to, from);
    } else {
      waiting |= bit(from);
      parameterIn[from] = arm64.extra[p];
    }
  }
  let sources: u64 = waiting;
  let moved: u8 = ARM64_NONE;
  const aside = (r: u8): [u8, u8] => {
    if (r < V0) return [I64, X16];
    return [V128, V31];
  };
  while (waiting !== 0n) {
    const before = waiting;
    let left: u64 = waiting;
    while (left !== 0n) {
      const from = ctz64(left);
      left &= left - 1n;
      const d = arm64.vars[parameterIn[from]].copy();
      if (d.reg === from || (sources & bit(d.reg)) === 0n) {
        arm64Put(arm64, d, d.mt, from === moved ? aside(from)[1] : from);
        sources &= wrapU64(~bit(from));
        waiting &= wrapU64(~bit(from));
      }
    }
    if (waiting === before) {
      moved = ctz64(waiting);
      arm64Mov(arm64, aside(moved)[0], aside(moved)[1], moved);
      sources &= wrapU64(~bit(moved));
    }
  }
  const end2 = f.params + f.nparams * 4;
  for (let p = f.params; p < end2; p += 4) {
    const d = arm64.vars[arm64.extra[p]].copy();
    const place = arm64.extra[p + 1];
    if (place >= A_STACK && d.reg !== NOREG) arm64Load(arm64, d.mt, d.reg, arm64Mem(FP, 16 + (place & A_OFFSET)));
  }
}

export function arm64Count(arm64: Arm64, amount: i32, id: u32): void {
  const amount2 = Math.min(amount, 0xffffff) >>> 0;
  const m = arm64PageOf(arm64, X16, i64(arm64.counter));
  arm64Load(arm64, I32, X17, m);
  if (amount2 >>> 12 !== 0) arm64Rr(arm64, SUB_IMM | 0x400000 | ((amount2 >>> 12) << 10), X17, X17);
  arm64Rr(arm64, SUB_IMM | SETS_FLAGS | ((amount2 & 0xfff) << 10), X17, X17);
  arm64Store(arm64, I32, m, X17);
  const at = arm64Forward(arm64, B_COND | MI);
  arm64.s.cold.push([at, id]);
}

export function arm64Variables(arm64: Arm64, f: FnIr): Variables {
  return new Variables(f.copy(), arm64.vars, arm64.scopes, arm64.extra);
}

export function arm64Function(arm64: Arm64, stmts: Stmt[], stmtsFrom: usize, stmtsTo: usize, back: Buf, f: FnIr): void {
  const old = arm64.s.order;
  arm64.s.order = [];
  arm64.saved = variablesAllocate(arm64Variables(arm64, f), REGISTERS, old);
  arm64.s.order = old;
  if ((f.flags & FN_SAVE_ALL) !== 0) arm64.saved = REGISTERS.saved[0] | REGISTERS.saved[1];
  let naked: FnIr;
  const isNaked = (f.flags & FN_NAKED) !== 0;
  let f2: View<FnIr>;
  if (isNaked) {
    arm64.saved = 0n;
    naked = new FnIr(f.stmt1, f.var1, f.scope0, f.scope1, f.label1, f.node1, f.params, 0, f.flags, f.gprs, 0, f.out, f.func);
    f2 = naked;
  } else {
    f2 = f;
  }
  if (arm64.tuning.counts && (f2.flags & (FN_TRY | FN_NO_TIER)) === 0) {
    arm64.counter = callSlot(arm64.link, f2.func) + 8;
    linkStore(arm64.link, arm64.counter, tuningStartOfCounter(arm64.tuning, f2));
  }
  let start: u32 = (arm64BytesSaved(arm64) >>> 0) + 16;
  let holds = (f2.flags & FN_VARARG) !== 0;
  if (!holds) {
    const end = f2.nparams;
    holds = anyFrom(0, end, i => arm64.extra[f2.params + i * 4 + 1] >= A_STACK);
  }
  const hasArgumentsAbove = holds;
  if (hasArgumentsAbove || (f2.flags & FN_FRAME) !== 0) {
    arm64.side = Side.BelowFramePointer;
    start -= 16;
  }
  const side = arm64.side;
  const x: [u32, boolean] = variablesLayOut(arm64Variables(arm64, f2), side, start, 16);
  const bytes = x[0];
  arm64.framed =
    arm64.scopes[f2.scope0].calls !== 0 ||
    (f2.flags & (FN_FRAME | FN_ASM)) !== 0 ||
    hasArgumentsAbove ||
    bytes !== 16 * bitOf(side === Side.AboveFramePointer);
  arm64.framed &&= !isNaked;
  arm64.spillMax = (bytes | 0) + BYTES_LIKELY_TO_BE_SPILLED;
  const l = arm64.link;
  const start2 = bump(l, CODE, 0n, u64(Math.max(l.syms[f2.func].align, 16)));
  l.syms[f2.func].addr = l.base + u64(start2);
  arm64.failed = l.error === null;
  for (;;) {
    const old2 = arm64.failed;
    arm64.failed = false;
    if (!old2) break;
    arm64.pc = start2 - arm64.origin;
    arm64.distances.length = 0;
    arm64Emit(arm64, stmts, stmtsFrom, stmtsTo, back, f2, bytes | 0);
  }
  if (arm64.link.error !== null) return;
  for (const item of arm64.distances) {
    const at = item[0];
    const to = item[1];
    linkNoteDistance(arm64.link, at, Depends.Page21, to);
  }
  for (const item of arm64.s.awaited) {
    const at = item[0];
    const g = item[1];
    const old2 = arm64.link.syms[g].fix;
    arm64.link.syms[g].fix = (at & ~WANTS_ADDRESS) >>> 0;
    const word = ((at & ~WANTS_ADDRESS) >>> 0) - arm64.origin;
    store32(arm64.code.room, word, (old2 | (at & WANTS_ADDRESS)) >>> 0);
    want(arm64.link, g);
  }
  endFunction(arm64.link, arm64.origin + arm64.pc);
  const labels = arm64.s.labels;
  const alias = arm64.alias;
  writeAddressesOfLabels(arm64.link, (l2: u32): u32 => labels[irResolve(alias, l2)] & ~ARM64_PLACED);
  arm64.link.syms[f2.func].size = arm64Here(arm64) - start2;
}

export function arm64BeginHandler(arm64: Arm64, s: Stmt): void {
  const handler = handlerAt(arm64.extra, s.c);
  const x = handler.labels;
  const begin = x[0];
  const end = x[1];
  const target = x[2];
  if (begin !== 0) arm64.tries.push([begin, end, s.a, target]);
  arm64Pair(arm64, (STP_X | MOVES_BASE_FIRST) >>> 0, 3, FP, LR, arm64Mem(SP, -16));
  arm64Mov(arm64, I64, FP, X0 + 1);
  const argument = arm64.vars[handler.argument].copy();
  const sp = arm64.vars[handler.stackPointer].copy();
  arm64Store(arm64, argument.mt, arm64Mem(FP, argument.off), X0);
  arm64AddImm(arm64, I64, X0, SP, 0n);
  arm64Store(arm64, I64, arm64Mem(FP, sp.off), X0);
  const room: i64 = i64((arm64.out + 15) & -16);
  if (room < 0x800n) {
    arm64AddImm(arm64, I64, SP, SP, -room);
    return;
  }
  arm64MovImm(arm64, I64, X16, room);
  arm64LowerStackPointerByX16(arm64);
}

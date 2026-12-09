// Made by tools/from-rust/cc.sh.
import { i64, wrapI64, wrapU64 } from "dough";
import { unreachable } from "../rust/core.ts";
import { Buf } from "./own/buf.ts";
import { allFrom } from "../rust/lists.ts";
import { ADR, ARM64_NONE, ARM64_PLACED, ARM64_REGISTER_OF_TARGET, BEGINS_HANDLER, BR_REG, B_IMM, DISPATCH } from "./constants.ts";
import { ENDS_HANDLER, FN_NAKED, FP, HAS_ADDRESS, I64, LDP_X_AND_MOVE_BASE, LR } from "./constants-2.ts";
import { NOWHERE, NO_OPERATION, RET_LR, SP, STP_Q, STP_X } from "./constants-3.ts";
import {
  S_BRF,
  S_BRT,
  S_EVAL,
  S_IJMP,
  S_JMP,
  S_LABEL,
  S_NOP,
  S_RET,
  S_RET2,
  S_SCOPE,
  S_SWITCH,
  TEMPS,
  TUNING_COST_OF_CALL,
  TUNING_COST_OF_TURN,
  X16,
  X17,
} from "./constants-4.ts";
import { Arm64 } from "./records.ts";
import { FnIr } from "./records-3.ts";
import { Stmt } from "./records-6.ts";
import { uVecFill } from "./util.ts";
import { fallsInto, hasAddressOfItsOwn } from "./ir.ts";
import { arm } from "./expr-4.ts";
import {
  addressIn,
  arm64AddImm,
  arm64Aim,
  arm64AimAddress,
  arm64Here,
  arm64Ins,
  arm64Into,
  arm64Jump,
  arm64Load,
  arm64Mem,
  arm64N,
  arm64Pair,
  arm64Place,
  arm64Release,
  arm64Resolve,
  arm64Rr,
  arm64Target,
  arm64X,
} from "./arm64.ts";
import { arm64Val } from "./arm64-2.ts";
import { arm64Branch, arm64Effect } from "./arm64-3.ts";
import {
  arm64BeginHandler,
  arm64BytesOfFrame,
  arm64Case,
  arm64Cases,
  arm64Count,
  arm64Epilogue,
  arm64FormOfFrame,
  arm64GiveBack,
  arm64Prologue,
  arm64Receive,
  arm64SetSizeOfFrame,
} from "./arm64-5.ts";
import { aimed } from "./a64.ts";

export function arm64Emit(arm64: Arm64, stmts: Stmt[], stmtsFrom: usize, stmtsTo: usize, back: Buf, f: FnIr, bytes: i32): void {
  uVecFill(arm64.s.labels, arm64.alias.length, 0);
  arm64.s.jumps.length = 0;
  arm64.s.tables.length = 0;
  arm64.s.addresses.length = 0;
  arm64.s.cold.length = 0;
  arm64.s.awaited.length = 0;
  arm64.link.statementsPlaced.length = 0;
  arm64.tries.length = 0;
  if (arm64.counter !== 0) arm64Count(arm64, TUNING_COST_OF_CALL, 0);
  const form = arm64FormOfFrame(arm64, arm64BytesOfFrame(arm64));
  const frame: u32 | null = arm64.framed ? arm64Prologue(arm64, form) : null;
  if (f.saveArea !== 0) {
    arm64AddImm(arm64, I64, X16, FP, i64(arm64.vars[f.saveArea].off));
    const from = f.gprs & 255 & 254;
    for (let i = from; i < 8; i += 2) {
      arm64Pair(arm64, STP_X, 3, i, i + 1, arm64Mem(X16, i * 8));
    }
    for (let i = 0; i < 8; i += 2) {
      arm64Pair(arm64, STP_Q, 4, i, i + 1, arm64Mem(X16, 64 + i * 16));
    }
  }
  arm64Receive(arm64, f);
  arm64.pool = TEMPS & wrapU64(~arm64.scopes[f.scope0].down);
  arm64.free = arm64.pool;
  arm64.spillMax = bytes;
  arm64.live = true;
  const exit = arm64.s.exit;
  let i: usize = 0;
  let behindNeedlessJump: usize = 0;
  let lastAddress: u32 = 0;
  while (i < stmtsTo - stmtsFrom) {
    const s = stmts[stmtsFrom + i];
    i++;
    if (s.op === S_LABEL) {
      arm64.live =
        arm64.live || arm64.s.labels[s.a] !== 0 || back.room[s.a] !== 0 || (s.b !== 0 && arm64.s.labels[arm64Resolve(arm64, s.b)] !== 0);
      if (arm64.live) {
        if (hasAddressOfItsOwn(back.room[s.a]) && lastAddress === arm64Here(arm64)) arm64Ins(arm64, NO_OPERATION);
        if ((back.room[s.a] & HAS_ADDRESS) !== 0) lastAddress = arm64Here(arm64);
        arm64Place(arm64, s.a);
        if (s.x === BEGINS_HANDLER) {
          bytes = arm64.spillMax;
          arm64BeginHandler(arm64, s);
        }
        if (s.x === 1 && arm64.counter !== 0) arm64Count(arm64, TUNING_COST_OF_TURN, s.c !== 0 ? s.c : NOWHERE);
      }
      continue;
    }
    if (s.op === S_SCOPE) {
      arm64.pool = TEMPS & wrapU64(~arm64.scopes[s.a].down);
      arm64.free = arm64.pool;
      continue;
    }
    if (!arm64.live) continue;
    arm64.spill = bytes;
    matched: {
      arm: {
        switch (s.op) {
          case S_EVAL: {
            arm64Effect(arm64, s.a);
            break matched;
          }
          case S_BRT:
          case S_BRF: {
            let j: usize = i;
            while (stmts[stmtsFrom + j].op === S_SCOPE || stmts[stmtsFrom + j].op === S_NOP) {
              j++;
            }
            if (stmts[stmtsFrom + j].op === S_JMP && fallsInto(stmts, stmtsFrom, stmtsTo, j + 1, arm64Resolve(arm64, s.b))) {
              arm64Branch(arm64, s.a, s.op !== S_BRT, stmts[stmtsFrom + j].b);
              behindNeedlessJump = j + 1;
            } else {
              arm64Branch(arm64, s.a, s.op === S_BRT, s.b);
            }
            break matched;
          }
          case S_JMP: {
            if (i !== behindNeedlessJump && !fallsInto(stmts, stmtsFrom, stmtsTo, i, arm64Resolve(arm64, s.b))) {
              arm64Jump(arm64, B_IMM, s.b);
              arm64.live = false;
            }
            break matched;
          }
          case S_RET: {
            if ((f.flags & FN_NAKED) !== 0) {
              arm64Ins(arm64, 0xd4200020);
              arm64.live = false;
              break matched;
            }
            break arm;
          }
          case S_RET2: {
            break arm;
          }
          case S_SWITCH: {
            const r = arm64Val(arm64, s.a, ARM64_NONE);
            arm64Cases(arm64, s, arm64N(arm64, s.a).ty, r, 0, arm64X(arm64, s.b));
            arm64Release(arm64, r);
            arm64.live = false;
            break matched;
          }
          case S_IJMP: {
            let r: u8 = ARM64_REGISTER_OF_TARGET;
            if (arm64.counter !== 0) {
              arm64Into(arm64, s.a, r);
              arm64Count(arm64, TUNING_COST_OF_TURN, DISPATCH);
            } else {
              r = arm64Val(arm64, s.a, ARM64_NONE);
            }
            arm64Rr(arm64, BR_REG, 0, r);
            arm64Release(arm64, r);
            arm64.live = false;
            break matched;
          }
          default: {
            break matched;
          }
        }
        unreachable();
      }
      if (s.a !== 0) arm64GiveBack(arm64, s);
      arm64.free = arm64.pool;
      if (s.x === ENDS_HANDLER) {
        arm64Load(arm64, I64, X16, arm64Mem(FP, arm64.vars[s.b].off));
        arm64AddImm(arm64, I64, SP, X16, 0n);
        arm64Pair(arm64, LDP_X_AND_MOVE_BASE, 3, FP, LR, arm64Mem(SP, 16));
        arm64Ins(arm64, RET_LR);
        arm64.live = false;
      }
      const isNothing = (s2: Stmt): boolean => {
        if (s2.op === S_SCOPE || s2.op === S_NOP || s2.op === S_RET) return true;
        return false;
      };
      let holds = arm64.live && stmtsTo - stmtsFrom - i <= 6;
      if (holds) {
        const from = stmtsFrom + i;
        holds = allFrom(from, stmtsTo, i2 => isNothing(stmts[i2]));
      }
      if (holds) break;
      if (arm64.live && arm64.framed) {
        arm64Jump(arm64, B_IMM, exit);
      } else if (arm64.live) {
        arm64Ins(arm64, RET_LR);
      }
      arm64.live = false;
    }
  }
  if (arm64.live || arm64.s.labels[exit] !== 0 || arm64.counter !== 0) {
    arm64Place(arm64, exit);
    arm64Epilogue(arm64);
  }
  if (frame !== null) arm64SetSizeOfFrame(arm64, frame, form);
  const end = arm64.s.jumps.length;
  for (let i2 = 0; i2 < end; i2++) {
    const x = arm64.s.jumps[i2];
    const at = x[0];
    const l = x[1];
    arm64Aim(arm64, at, arm64.s.labels[l] & ~ARM64_PLACED);
  }
  const end2 = arm64.s.cold.length;
  for (let i2 = 0; i2 < end2; i2++) {
    const x = arm64.s.cold[i2];
    const at = x[0];
    const id = x[1];
    arm64Aim(arm64, at, arm64Here(arm64));
    arm64Ins(arm64, ADR | 128 | X17);
    const parts: [u32, u32] = addressIn(X16, arm64Here(arm64), arm64.link.counterRanOut);
    for (const ins of [parts[0], parts[1]] as const) {
      arm64Ins(arm64, ins);
    }
    arm64Rr(arm64, BR_REG, 0, X16);
    arm64Ins(arm64, id);
    arm64Ins(arm64, f.func);
    arm64Ins(arm64, aimed(B_IMM, arm64Here(arm64), at + 4) ?? 0);
  }
  const end3 = arm64.s.tables.length;
  for (let i2 = 0; i2 < end3; i2++) {
    const x = arm64.s.tables[i2];
    const at = x[0];
    const cases = x[1];
    const a = x[2];
    const b = x[3];
    const default_ = x[4];
    const table = arm64Here(arm64);
    arm64AimAddress(arm64, at, table);
    let next: i64 = arm64Case(arm64, cases, a)[0];
    const other = (arm64Target(arm64, default_) - table) >>> 0;
    for (let i3 = a; i3 < b; i3++) {
      const x2: [i64, i64, u32] = arm64Case(arm64, cases, i3);
      const lo: i64 = x2[0];
      const hi: i64 = x2[1];
      const to = x2[2];
      while (next !== lo) {
        arm64Ins(arm64, other);
        next = wrapI64(next + 1n);
      }
      const to2 = (arm64Target(arm64, to) - table) >>> 0;
      const end4 = wrapI64(hi - lo) + 1n;
      for (let i4: i64 = 0n; i4 < end4; i4++) {
        arm64Ins(arm64, to2);
      }
      next = wrapI64(hi + 1n);
    }
  }
  const end4 = arm64.s.addresses.length;
  for (let i2 = 0; i2 < end4; i2++) {
    const x = arm64.s.addresses[i2];
    const at = x[0];
    const label = x[1];
    arm64AimAddress(arm64, at, arm64Target(arm64, label));
  }
}

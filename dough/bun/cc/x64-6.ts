// Made by tools/from-rust/cc.sh.
import { bitOf, ctz64, i64, u64, wrapI64, wrapU64 } from "dough";
import { filled, unreachable } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { ctz32 } from "../rust/numbers.ts";
import { Buf } from "./own/buf.ts";
import { zeros } from "../rust/buf.ts";
import { anyFrom } from "../rust/lists.ts";
import { A_OFFSET, A_STACK, BEGINS_HANDLER, BOUNDS_TRY, CODE, DISPATCH } from "./constants.ts";
import {
  E0F,
  ENDS_HANDLER,
  F80,
  FN_ALLOCA,
  FN_ASM,
  FN_FRAME,
  FN_LABELADDR,
  FN_LOOPS,
  FN_NAKED,
  FN_NO_TIER,
  FN_SAVE_ALL,
  FN_TRY,
  FN_VARARG,
  HAS_ADDRESS,
  I32,
  I64,
  K_IMM,
} from "./constants-2.ts";
import { NONE, NOREG, NOWHERE, PAGE, PLACED, R11, RAX, RBP, RCX, RDX, RIP } from "./constants-3.ts";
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
  TUNING_COST_OF_CALL,
  TUNING_COST_OF_TURN,
  V128,
  V_ADDR,
  V_ZEXT,
  W,
  X64_RSP,
  XMM0,
} from "./constants-4.ts";
import { Depends } from "./records-2.ts";
import { FnIr, Gen } from "./records-3.ts";
import { Op } from "./records-5.ts";
import { Side, Stmt } from "./records-6.ts";
import { Variables } from "./records-7.ts";
import { uVecFill } from "./util.ts";
import { fallsInto, handlerAt, hasAddressOfItsOwn, irResolve } from "./ir.ts";
import { tuningStartOfCounter } from "./program.ts";
import { variablesAllocate, variablesLayOut } from "./frame.ts";
import { arm } from "./expr-4.ts";
import {
  alu,
  b,
  bytes,
  genHere,
  genJump,
  genLoad,
  genPatch,
  genPlace,
  genResolve,
  genStore,
  grow,
  imm,
  land,
  lea,
  mem,
  mov,
  opPlus,
  reg,
  rm,
  rulesRegisterOf,
  setWord,
  short,
  target,
} from "./x64.ts";
import { genRelease, into, low, operand, toReg, val, x } from "./x64-2.ts";
import { effect } from "./x64-3.ts";
import { branch, clearUpperHalves } from "./x64-4.ts";
import { bytesSaved, cases, genCase, lowerStackPointerToR11, moveSavedFprs, put } from "./x64-5.ts";
import { endFunction, linkNoteDistance, linkStore, writeAddressesOfLabels } from "./link.ts";
import { bump, callSlot } from "./link-2.ts";

export function epilogue(gen: Gen): void {
  if (gen.hasHandler) b(gen, 144);
  if (gen.fp === RBP) {
    moveSavedFprs(gen, 16);
    if (gen.saved === 0) {
      bytes(gen, 50121n, 2);
      return;
    }
    lea(gen, W, X64_RSP, mem(RBP, 0 + -8 * (gen.saved | 0)));
  }
  const end = gen.saved;
  for (let i = end - 1; i >= 0; i--) {
    const r = gen.pushed[i];
    if (r >= 8) {
      bytes(gen, 22593n | wrapU64(u64(r & 7) << 8n), 2);
    } else {
      b(gen, 88 | r);
    }
  }
  if (gen.fp === RBP) {
    bytes(gen, 50013n, 2);
    return;
  }
  b(gen, 195);
}

export function receive(gen: Gen, f: FnIr, incoming: i32): void {
  const parameterIn: Gc<u32[]> = filled<u32>(32, 0);
  let waiting: u32 = 0;
  const end = f.nparams;
  for (let i = 0; i < end; i++) {
    const p = f.params + i * 4;
    const mt = gen.extra[p + 3] & 255;
    const d = gen.vars[gen.extra[p]].copy();
    const place = gen.extra[p + 1];
    if (place >= A_STACK || (d.weight === 0 && (d.fl & V_ADDR) === 0)) continue;
    const from = rulesRegisterOf(gen.rules, place);
    if (d.reg === NOREG) {
      genStore(gen, mt, mem(gen.fp, d.off + (gen.extra[p + 2] | 0)), reg(from));
    } else {
      waiting = (waiting | (1 << from)) >>> 0;
      parameterIn[from] = p;
    }
  }
  let sources: u32 = waiting;
  let moved: u8 = NONE;
  while (waiting !== 0) {
    let progress: boolean = false;
    let left: u32 = waiting;
    while (left !== 0) {
      const from = ctz32(left);
      left = (left & (left - 1)) >>> 0;
      const d = gen.vars[gen.extra[parameterIn[from]]].copy();
      if (d.reg !== from && ((sources >>> d.reg) & 1) !== 0) continue;
      const at = from === moved ? R11 : from;
      if (d.mt < I32) {
        genLoad(gen, d.mt, d.reg, reg(at));
      } else if (d.reg < XMM0 && at >= XMM0) {
        put(gen, d, at);
      } else if (d.reg !== at || (d.mt === I32 && (d.fl & V_ZEXT) !== 0)) {
        mov(gen, d.mt, d.reg, at);
      }
      sources = (sources & ~(1 << from)) >>> 0;
      waiting = (waiting & ~(1 << from)) >>> 0;
      progress = true;
    }
    if (!progress) {
      moved = ctz32(waiting);
      mov(gen, I64, R11, moved);
      sources = (sources & ~(1 << moved)) >>> 0;
    }
  }
  const end2 = f.nparams;
  for (let i = 0; i < end2; i++) {
    const p = f.params + i * 4;
    const d = gen.vars[gen.extra[p]].copy();
    const place = gen.extra[p + 1];
    if (place >= A_STACK && d.reg !== NOREG) genLoad(gen, d.mt, d.reg, mem(gen.fp, incoming + (place & A_OFFSET)));
  }
}

export function count(gen: Gen, amount: i32, id: u32): void {
  alu(gen, 5, I32, mem(RIP, gen.counter | 0), imm(amount));
  bytes(gen, 34831n, 6);
  gen.cold.push([genHere(gen) - 4, id]);
}

/** The way into the compiler only sees to 128 bits. */
export function keepWideVectors(gen: Gen, isAhead: boolean): void {
  if (gen.avoidsSse === 0) return;
  if (isAhead) lea(gen, W, X64_RSP, mem(X64_RSP, -0x400));
  for (let i = 0; i < 16; i++) {
    if (isAhead) {
      genStore(gen, gen.widest, mem(X64_RSP, i * 64), reg(XMM0 + i));
    } else {
      genLoad(gen, gen.widest, XMM0 + i, mem(X64_RSP, i * 64));
    }
  }
  if (isAhead) {
    clearUpperHalves(gen);
    return;
  }
  lea(gen, W, X64_RSP, mem(X64_RSP, 0x400));
}

export function variables(gen: Gen, f: FnIr): Variables {
  return new Variables(f.copy(), gen.vars, gen.scopes, gen.extra);
}

export function genFunction(gen: Gen, stmts: Stmt[], stmtsFrom: usize, stmtsTo: usize, back: Buf, f: FnIr): void {
  const old = gen.order;
  gen.order = [];
  const registers = gen.rules.variables;
  let used: u64 = variablesAllocate(variables(gen, f), registers, old);
  gen.order = old;
  if ((f.flags & FN_SAVE_ALL) !== 0) {
    used = registers.saved[0] | registers.saved[1];
  } else if ((f.flags & FN_NAKED) !== 0) {
    used = 0n;
  }
  gen.savedFprs = used & registers.saved[1];
  used &= registers.saved[0];
  while (used !== 0n) {
    gen.pushed[gen.saved] = ctz64(used);
    gen.saved++;
    used &= used - 1n;
  }
  if (gen.tuning.counts && (f.flags & (FN_TRY | FN_NO_TIER)) === 0) {
    gen.counter = callSlot(gen.link, f.func) + 8;
    linkStore(gen.link, gen.counter, tuningStartOfCounter(gen.tuning, f));
  }
  let framed: boolean =
    gen.scopes[f.scope0].calls !== 0 ||
    gen.savedFprs !== 0n ||
    (f.flags & (FN_VARARG | FN_ALLOCA | FN_FRAME | FN_ASM)) !== 0 ||
    (gen.counter !== 0 && (f.flags & (FN_LOOPS | FN_LABELADDR)) !== 0);
  if ((f.flags & FN_NAKED) !== 0) {
    variablesLayOut(variables(gen, f), Side.BelowFramePointer, 0, 8);
    gen.fp = X64_RSP;
    genEmit(
      gen,
      stmts,
      stmtsFrom,
      stmtsTo,
      back,
      new FnIr(f.stmt1, f.var1, f.scope0, f.scope1, f.label1, f.node1, f.params, 0, FN_NAKED, f.gprs, 0, f.out, f.func),
      0,
      8,
    );
    return;
  }
  for (;;) {
    const incoming = framed ? 16 : 8 + (0 + 8 * (gen.saved | 0));
    const start = gen.savedFprs === 0n ? bitOf(framed) * gen.saved * 8 : bytesSaved(gen) >>> 0;
    const x: [u32, boolean] = variablesLayOut(variables(gen, f), Side.BelowFramePointer, start, incoming);
    const bytes = x[0];
    const aligned = x[1];
    const room = 0 + Math.trunc((0 + gen.rules.bytesBelowStackPointer * 3) / 4);
    if (framed || ((bytes | 0) <= room && !aligned)) {
      gen.fp = framed ? RBP : X64_RSP;
      gen.failed = false;
      genEmit(gen, stmts, stmtsFrom, stmtsTo, back, f, bytes | 0, incoming);
      if (!gen.failed) return;
    }
    framed = true;
  }
}

export function genBeginHandler(gen: Gen, s: Stmt): void {
  const handler = handlerAt(gen.extra, s.c);
  const x = handler.labels;
  const begin = x[0];
  const end = x[1];
  const target = x[2];
  if (begin !== 0) gen.tries.push([begin, end, s.a, target]);
  b(gen, 80 | RBP);
  lea(gen, W, RBP, mem(RDX, bytesSaved(gen)));
  const all: [u32, u8][] = [
    [handler.argument, RCX],
    [handler.stackPointer, X64_RSP],
  ];
  for (const item of all) {
    const v = item[0];
    const from = item[1];
    const v2 = gen.vars[v].copy();
    genStore(gen, v2.mt, mem(RBP, v2.off), reg(from));
  }
  const room = mem(X64_RSP, 0 - ((gen.out + 15) & -16));
  if (gen.out < PAGE) {
    lea(gen, W, X64_RSP, room);
    return;
  }
  lea(gen, W, R11, room);
  lowerStackPointerToR11(gen);
}

export function genEmit(gen: Gen, stmts: Stmt[], stmtsFrom: usize, stmtsTo: usize, back: Buf, f: FnIr, bytes2: i32, incoming: i32): void {
  const l = gen.link;
  const start = bump(l, CODE, 0n, u64(Math.max(l.syms[f.func].align, 16)));
  if (l.error !== null) return;
  gen.pc = start - gen.origin;
  l.syms[f.func].addr = l.base + u64(start);
  uVecFill(gen.labels, gen.alias.length, 0);
  gen.tables.length = 0;
  gen.addresses.length = 0;
  gen.cold.length = 0;
  gen.distances.length = 0;
  gen.tries.length = 0;
  if (gen.counter !== 0) count(gen, TUNING_COST_OF_CALL, 0);
  gen.hasHandler = false;
  if (gen.fp === RBP) bytes(gen, 0xe5894855n, 4);
  const end = gen.saved;
  for (let i = 0; i < end; i++) {
    const r = gen.pushed[i];
    if (r >= 8) {
      bytes(gen, 20545n | wrapU64(u64(r & 7) << 8n), 2);
    } else {
      b(gen, 80 | r);
    }
  }
  let taken: i32 = 0 + (gen.saved | 0) * 8;
  if (gen.savedFprs !== 0n) {
    taken = bytesSaved(gen);
    lea(gen, W, X64_RSP, mem(RBP, 0 - taken));
    moveSavedFprs(gen, 17);
  }
  let frame: u32 = 0;
  if (gen.fp === RBP) {
    bytes(gen, 0xec8148n, 7);
    frame = genHere(gen) - 4;
  }
  if ((f.flags & FN_VARARG) !== 0 && f.saveArea !== 0) {
    let area: Op;
    if (f.saveArea === 0) {
      area = mem(RBP, incoming);
    } else {
      const v = f.saveArea;
      area = mem(RBP, gen.vars[v].off);
    }
    for (let i = f.gprs; i < gen.rules.arguments_.length; i++) {
      const r = gen.rules.arguments_[i];
      genStore(gen, I64, opPlus(area, 0 + (i | 0) * 8), reg(r));
    }
  }
  if (f.saveArea !== 0) {
    const area = mem(RBP, gen.vars[f.saveArea].off);
    bytes(gen, 49284n, 2);
    const none = short(gen, 4);
    for (let i = 0; i < 8; i++) {
      rm(gen, E0F | 41, 0, XMM0 + i, opPlus(area, 48 + i * 16));
    }
    land(gen, none);
  }
  receive(gen, f, incoming);
  gen.pool = gen.rules.temps & wrapU64(~gen.scopes[f.scope0].down);
  gen.free = gen.pool;
  gen.spillMax = bytes2;
  gen.live = true;
  let i: usize = 0;
  let behindNeedlessJump: usize = 0;
  let lastAddress: u32 = 0;
  while (i < stmtsTo - stmtsFrom) {
    const s = stmts[stmtsFrom + i];
    i++;
    if (s.op === S_LABEL) {
      gen.live = gen.live || gen.labels[s.a] !== 0 || back.room[s.a] !== 0 || (s.b !== 0 && gen.labels[genResolve(gen, s.b)] !== 0);
      if (gen.live) {
        const isTaken = hasAddressOfItsOwn(back.room[s.a]) && lastAddress === genHere(gen);
        if (s.x === BOUNDS_TRY || isTaken) b(gen, 144);
        if ((back.room[s.a] & HAS_ADDRESS) !== 0) lastAddress = genHere(gen);
        genPlace(gen, s.a);
        if (s.x === BEGINS_HANDLER) {
          bytes2 = gen.spillMax;
          genBeginHandler(gen, s);
        }
        if (s.x === 1 && gen.counter !== 0) count(gen, TUNING_COST_OF_TURN, s.c !== 0 ? s.c : NOWHERE);
      }
      continue;
    }
    if (s.op === S_SCOPE) {
      gen.pool = gen.rules.temps & wrapU64(~gen.scopes[s.a].down);
      gen.free = gen.pool;
      continue;
    }
    if (!gen.live) continue;
    gen.spill = bytes2;
    matched: {
      arm: {
        switch (s.op) {
          case S_EVAL: {
            effect(gen, s.a);
            break matched;
          }
          case S_BRT:
          case S_BRF: {
            let j: usize = i;
            while (stmts[stmtsFrom + j].op === S_SCOPE || stmts[stmtsFrom + j].op === S_NOP) {
              j++;
            }
            if (stmts[stmtsFrom + j].op === S_JMP && fallsInto(stmts, stmtsFrom, stmtsTo, j + 1, genResolve(gen, s.b))) {
              branch(gen, s.a, s.op !== S_BRT, stmts[stmtsFrom + j].b);
              behindNeedlessJump = j + 1;
            } else {
              branch(gen, s.a, s.op === S_BRT, s.b);
            }
            break matched;
          }
          case S_JMP: {
            if (i !== behindNeedlessJump && !fallsInto(stmts, stmtsFrom, stmtsTo, i, genResolve(gen, s.b))) {
              genJump(gen, 16, s.b);
              gen.live = false;
            }
            break matched;
          }
          case S_RET: {
            if ((f.flags & FN_NAKED) !== 0) {
              bytes(gen, 2831n, 2);
              gen.live = false;
              break matched;
            }
            break arm;
          }
          case S_RET2: {
            break arm;
          }
          case S_SWITCH: {
            const r = val(gen, s.a, NONE);
            cases(gen, s, gen.nodes[s.a].ty, r, 0, x(gen, s.b));
            genRelease(gen, reg(r));
            gen.live = false;
            break matched;
          }
          case S_IJMP: {
            if (gen.counter !== 0) {
              into(gen, s.a, RAX);
              count(gen, TUNING_COST_OF_TURN, DISPATCH);
              rm(gen, 255, 0, 4, reg(RAX));
              gen.free = gen.pool;
              gen.live = false;
              break matched;
            }
            const o = operand(gen, s.a, NONE);
            const o2 = o.k === K_IMM ? reg(toReg(gen, I64, o, NONE)) : o;
            rm(gen, 255, 0, 4, o2);
            genRelease(gen, o2);
            gen.live = false;
            break matched;
          }
          default: {
            break matched;
          }
        }
        unreachable();
      }
      if (s.op === S_RET2 && gen.nodes[s.b].ty === F80) {
        val(gen, s.b, NONE);
      } else if (s.op === S_RET2) {
        const x2 = gen.nodes[s.a].ty <= I64;
        const y = gen.nodes[s.b].ty <= I64;
        into(gen, s.b, y ? (x2 ? RDX : RAX) : x2 ? XMM0 : XMM0 + 1);
      }
      if (s.a !== 0) {
        const ty = gen.nodes[s.a].ty;
        if (ty === F80) {
          val(gen, s.a, NONE);
        } else {
          into(gen, low(gen, s.a), ty <= I64 ? RAX : XMM0);
        }
      }
      gen.free = gen.pool;
      if (gen.live) {
        if (gen.nodes[s.a].ty <= V128 || s.a === 0) clearUpperHalves(gen);
        if (s.x === ENDS_HANDLER) {
          genLoad(gen, I64, X64_RSP, mem(RBP, gen.vars[s.b].off));
          bytes(gen, 50013n, 2);
        } else if (gen.saved === 0 && gen.savedFprs === 0n) {
          epilogue(gen);
        } else {
          const from = stmtsFrom + i;
          const count2 = Math.min(stmtsTo - from, 6);
          if (
            anyFrom(0, count2, i2 => {
              const s2 = stmts[from + i2];
              return !(s2.op === S_SCOPE || s2.op === S_NOP || s2.op === S_RET);
            }) ||
            stmtsTo - stmtsFrom - i > 6
          ) {
            genJump(gen, 16, gen.exit);
          } else {
            break;
          }
        }
      }
      gen.live = false;
    }
  }
  if (gen.live || gen.labels[gen.exit] !== 0 || gen.counter !== 0) {
    genPlace(gen, gen.exit);
    epilogue(gen);
  }
  if (frame !== 0) {
    const size = ((gen.spillMax + gen.out + 15) & -16) - taken;
    setWord(gen, frame, size >>> 0);
  }
  const counterRanOut = gen.link.counterRanOut;
  const end2 = gen.cold.length;
  for (let i2 = 0; i2 < end2; i2++) {
    const x2 = gen.cold[i2];
    const at = x2[0];
    const id = x2[1];
    genPatch(gen, at, genHere(gen));
    keepWideVectors(gen, true);
    bytes(gen, 104n | wrapU64(u64(id) << 8n), 5);
    bytes(gen, 104n | wrapU64(u64(gen.counter) << 8n), 5);
    bytes(gen, 232n | wrapU64(u64((counterRanOut - (genHere(gen) + 5)) >>> 0) << 8n), 5);
    keepWideVectors(gen, false);
    bytes(gen, 233n | wrapU64(u64((at + 4 - (genHere(gen) + 5)) >>> 0) << 8n), 5);
  }
  const end3 = gen.tables.length;
  for (let i2 = 0; i2 < end3; i2++) {
    const x2 = gen.tables[i2];
    const at = x2[0];
    const cases2 = x2[1];
    const a = x2[2];
    const b2 = x2[3];
    const default_ = x2[4];
    gen.pc += (0 - genHere(gen)) & 3;
    const table = genHere(gen);
    setWord(gen, at, table - (at + 4));
    let next: i64 = genCase(gen, cases2, a)[0];
    const other = (target(gen, default_) - table) >>> 0;
    for (let i3 = a; i3 < b2; i3++) {
      const x3: [i64, i64, u32] = genCase(gen, cases2, i3);
      const lo: i64 = x3[0];
      const hi: i64 = x3[1];
      const to2 = x3[2];
      while (next !== lo) {
        bytes(gen, u64(other), 4);
        next = wrapI64(next + 1n);
      }
      const to3 = (target(gen, to2) - table) >>> 0;
      const end4 = wrapI64(hi - lo) + 1n;
      for (let i4: i64 = 0n; i4 < end4; i4++) {
        bytes(gen, u64(to3), 4);
      }
      next = wrapI64(hi + 1n);
    }
  }
  const end4 = gen.addresses.length;
  for (let i2 = 0; i2 < end4; i2++) {
    const x2 = gen.addresses[i2];
    const at = x2[0];
    const label = x2[1];
    setWord(gen, at, (target(gen, label) - (at + 4)) >>> 0);
  }
  const next: Bytes = zeros(16);
  if (gen.pc + 16 > gen.code.length) grow(gen);
  gen.code.room.set(next, gen.pc);
  endFunction(gen.link, gen.origin + gen.pc);
  if (gen.failed) return;
  for (const item of gen.distances) {
    const at = item[0];
    const to2 = item[1];
    linkNoteDistance(gen.link, at, Depends.Distance32, to2);
  }
  const labels = gen.labels;
  const alias = gen.alias;
  writeAddressesOfLabels(gen.link, (l2: u32): u32 => labels[irResolve(alias, l2)] & ~PLACED);
  const size = genHere(gen) - start;
  gen.link.syms[f.func].size = size;
}

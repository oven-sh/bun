// Made by tools/from-rust/cc.sh.
import { bitOf, ctz64, i64, int, popcount64, u64, wrapI64, wrapU64 } from "dough";
import { truncate, unreachable, wrappingSub } from "../rust/core.ts";
import { bytesOf64 } from "../rust/buf.ts";
import { anyFrom } from "../rust/lists.ts";
import { divCeil, log32, popcount32, usizeOfInt } from "../rust/integers.ts";
import {
  ABI_X87,
  ADD,
  ATOMIC,
  A_COPY,
  A_OFFSET,
  A_STACK,
  BYTE_REG,
  CALL_DIRECT,
  CALL_MULTI,
  CALL_NORETURN,
  CALL_PAIR,
  CALL_VARARG,
  CMPXCHG,
  DIV,
} from "./constants.ts";
import {
  E0F,
  F2F,
  F2I,
  F2U,
  F32,
  F64,
  F80,
  FABS,
  FCONST,
  F_CALL,
  G_DEFINED,
  I2F,
  I32,
  I64,
  IR_OPAQUE,
  K_IMM,
  K_MEM,
  LADDR,
} from "./constants-2.ts";
import { MUL, NEG, NONE, NOP, NOREG, P66, POSTSET, R11, RAX, RBP, RCX, RDX, RIP, SQRT, ST0, SUB } from "./constants-3.ts";
import { U2F, U8, V128, VOID, V_SAME, W, X64_RDI, X64_RSI, X64_RSP, XMM0 } from "./constants-4.ts";
import { Gen } from "./records-3.ts";
import { Node } from "./records-4.ts";
import { Op } from "./records-5.ts";
import { Stmt } from "./records-6.ts";
import { Var } from "./records-7.ts";
import { BYTES_MEMCPY, BYTES_MEMSET } from "./literals.ts";
import { UNITS_OF_TABLE } from "./tables.ts";
import { irCase, nodeImm, nodeNeed } from "./ir.ts";
import { abiParts } from "./abi.ts";
import { arm } from "./expr-4.ts";
import {
  alu,
  b,
  bytes,
  fits32,
  genHere,
  genJump,
  genLoad,
  genNoteDistance,
  genPatch,
  genResolve,
  genStore,
  imm,
  land,
  lea,
  loadOp,
  mem,
  mov,
  movImm,
  opPlus,
  reg,
  rm,
  rr,
  rulesRegisterOf,
  short,
  x64AluCode,
  x64Wide,
} from "./x64.ts";
import {
  addr,
  addrVal,
  alloc,
  awaitSymbol,
  collapse,
  dst,
  genRelease,
  genSlot,
  into,
  isLeaf,
  loadAny,
  low,
  operand,
  regOrImm,
  spare,
  spillReg,
  storeAny,
  take,
  two,
  val,
  x,
} from "./x64-2.ts";
import { genSetVar } from "./x64-3.ts";
import { clearUpperHalves, twoX87 } from "./x64-4.ts";
import { linkGlobal } from "./link.ts";
import { callSlot, linkLiteral } from "./link-2.ts";

export function genAtomic(gen: Gen, d: Node, hint: u8): u8 {
  const size = (opc: u32): u32 => {
    if (d.x <= U8) return ((opc - 1) | BYTE_REG) >>> 0;
    if (d.x < I32) return (opc | P66) >>> 0;
    return opc;
  };
  const w = x64Wide(d.ty);
  const op = d.c & 255;
  const x = addrVal(gen, d.a, d.b, NONE);
  const m = x.m;
  const v = x.v;
  const m2 = collapse(gen, m);
  if (d.op === ATOMIC && (op === NOP || op === ADD || op === SUB)) {
    loadOp(gen, d.ty, R11, v);
    if (op === SUB) rr(gen, 247, w, 3, R11);
    if (op !== NOP) b(gen, 240);
    rm(gen, size(op === NOP ? 135 : E0F | 193), w, R11, m2);
    genRelease(gen, m2);
    genRelease(gen, v);
    const r = dst(gen, d.ty, hint);
    genLoad(gen, d.x, r, reg(R11));
    return r;
  }
  lea(gen, W, R11, m2);
  const p = genSlot(gen, 8);
  const q = genSlot(gen, 8);
  const a = genSlot(gen, 8);
  const c = genSlot(gen, 8);
  genStore(gen, I64, p, reg(R11));
  genStore(gen, I64, q, v);
  genRelease(gen, m2);
  genRelease(gen, v);
  const new_ = d.op === CMPXCHG ? val(gen, d.c, NONE) : RAX;
  genStore(gen, I64, a, reg(RAX));
  genStore(gen, I64, c, reg(RCX));
  mov(gen, I64, R11, new_);
  if (d.op === CMPXCHG) genRelease(gen, reg(new_));
  genLoad(gen, I64, RCX, p);
  if (d.op === CMPXCHG) {
    genLoad(gen, I64, RAX, q);
    b(gen, 240);
    rm(gen, size(E0F | 177), w, R11, mem(RCX, 0));
  } else {
    genLoad(gen, d.x, RAX, mem(RCX, 0));
    const top = gen.pc;
    mov(gen, I64, R11, RAX);
    alu(gen, x64AluCode(op), d.ty, reg(R11), q);
    b(gen, 240);
    rm(gen, size(E0F | 177), w, R11, mem(RCX, 0));
    const back = wrappingSub(top, gen.pc + 2);
    bytes(gen, 117n | wrapU64(u64(back & 255) << 8n), 2);
  }
  genLoad(gen, d.x, R11, reg(RAX));
  genLoad(gen, I64, RAX, a);
  genLoad(gen, I64, RCX, c);
  const r = dst(gen, d.ty, hint);
  mov(gen, I64, r, R11);
  return r;
}

export function x87(gen: Gen, d: Node, hint: u8): u8 {
  "use noinline";
  matched: {
    arm: {
      switch (d.op) {
        case FCONST: {
          const at = linkLiteral(gen.link, bytesOf64(wrapU64(nodeImm(d))), 8n);
          rm(gen, 221, 0, 0, mem(RIP, at | 0));
          break matched;
        }
        case ADD:
        case SUB:
        case MUL:
        case DIV: {
          twoX87(gen, d.a, d.b);
          let x: u64;
          switch (d.op) {
            case ADD: {
              x = 193n;
              break;
            }
            case SUB: {
              x = 233n;
              break;
            }
            case MUL: {
              x = 201n;
              break;
            }
            default: {
              x = 249n;
            }
          }
          bytes(gen, 222n | wrapU64(x << 8n), 2);
          break matched;
        }
        case NEG:
        case FABS:
        case SQRT: {
          val(gen, d.a, NONE);
          bytes(gen, 217n | wrapU64((d.op === NEG ? 224n : d.op === FABS ? 225n : 250n) << 8n), 2);
          break matched;
        }
        case F2F: {
          if (d.ty === F80) {
            const from = gen.nodes[d.a].ty;
            const r = val(gen, d.a, NONE);
            const s = spillReg(gen, from, r);
            rm(gen, from === F32 ? 217 : 221, 0, 0, s);
            break matched;
          }
          break arm;
        }
        case I2F:
        case U2F: {
          const from = gen.nodes[d.a].ty;
          const r = val(gen, d.a, NONE);
          const s = spillReg(gen, from, r);
          if (from === I32) {
            rm(gen, 219, 0, 0, s);
          } else {
            rm(gen, 223, 0, 5, s);
          }
          if (d.op === U2F) {
            alu(gen, 7, I64, s, imm(0));
            const done2 = short(gen, 9);
            rm(gen, 216, 0, 0, mem(RIP, (gen.masks | 0) + 68));
            land(gen, done2);
          }
          break matched;
        }
        case F2I:
        case F2U: {
          break arm;
        }
        case POSTSET: {
          rm(gen, 219, 0, 5, mem(gen.fp, gen.vars[d.a].off));
          genSetVar(gen, d, false, NONE);
          break matched;
        }
        default: {
          val(gen, d.a, NONE);
          break matched;
        }
      }
      unreachable();
    }
    val(gen, d.a, NONE);
    const s = genSlot(gen, 8);
    if (d.op === F2U) {
      rm(gen, 217, 0, 0, mem(RIP, (gen.masks | 0) + 64));
      rr(gen, 49, 0, R11, R11);
      bytes(gen, 59867n, 2);
      const small = short(gen, 7);
      bytes(gen, 59868n, 2);
      movImm(gen, R11, -0x8000000000000000n, I64, true);
      land(gen, small);
      bytes(gen, 55517n, 2);
    }
    let opc: u32;
    let code: u8;
    switch (d.ty) {
      case F32: {
        opc = 217;
        code = 3;
        break;
      }
      case F64: {
        opc = 221;
        code = 3;
        break;
      }
      case I32: {
        opc = 219;
        code = 1;
        break;
      }
      default: {
        opc = 221;
        code = 1;
      }
    }
    rm(gen, opc, 0, code, s);
    const r = loadAny(gen, d.ty, hint, s);
    if (d.op === F2U) alu(gen, 6, I64, reg(r), reg(R11));
    return r;
  }
  return ST0;
}

export function callSymbol(gen: Gen, g: u32): void {
  const l = gen.link;
  if (l.indirect) {
    const slot = callSlot(l, g);
    rm(gen, 255, 0, 2, mem(RIP, slot | 0));
    return;
  }
  const s = l.syms[g];
  if ((s.fl & G_DEFINED) !== 0 && s.addr !== 0n) {
    const to = int((s.addr - l.base) & 0xffffffffn);
    bytes(gen, 232n | wrapU64(u64((to - (genHere(gen) + 5)) >>> 0) << 8n), 5);
    genNoteDistance(gen, genHere(gen) - 4, mem(RIP, to | 0));
    return;
  }
  bytes(gen, 232n, 5);
  awaitSymbol(gen, g);
}

/** Two addresses, in the registers of the first two arguments. */
export function passPair(gen: Gen, a: u32, b: u32): void {
  const first = gen.rules.arguments_[0];
  const second = gen.rules.arguments_[1];
  const x: [u8, Op] = two(gen, a, b, first, second, true);
  const l = x[0];
  const r = x[1];
  mov(gen, I64, R11, r.base);
  if (l !== first) mov(gen, I64, first, l);
  mov(gen, I64, second, R11);
  genRelease(gen, r);
  genRelease(gen, reg(l));
}

export function moveBytes(gen: Gen, to: Op, from: Op | null, size: i32, fill: u8): void {
  const pattern: u64 = u64(fill) * 0x101010101010101n;
  let at: i32 = 0;
  const step =
    size >= 16 && fill === 0 && !(size <= 32 && from !== null && from.base === gen.fp)
      ? 16
      : size >= 8
        ? 8
        : size >= 4
          ? 4
          : size >= 2
            ? 2
            : 1;
  if (from !== null && size === 16 && step === 8) {
    genLoad(gen, I64, R11, from);
    genLoad(gen, F64, gen.rules.scratch, opPlus(from, 8));
    genStore(gen, I64, to, reg(R11));
    genStore(gen, F64, opPlus(to, 8), reg(gen.rules.scratch));
    return;
  }
  if (from === null) {
    if (step === 16) {
      rm(gen, E0F | 87, 0, gen.rules.scratch, reg(gen.rules.scratch));
    } else if (fill !== 0) {
      movImm(gen, R11, wrapI64(pattern), I64, false);
    }
  }
  while (at < size) {
    const left = size - at;
    const n = left >= step ? step : popcount32(left >>> 0) === 1 ? left : Math.min(log32(Math.max(left, 1) >>> 0), 3) + 1;
    const n2 = left >= step || popcount32(left >>> 0) === 1 ? n : Math.min(1 << n, step);
    const o = Math.min(at, size - n2);
    if (n2 === 16) {
      if (from !== null) rm(gen, E0F | 16, 0, gen.rules.scratch, opPlus(from, o));
      rm(gen, E0F | 17, 0, gen.rules.scratch, opPlus(to, o));
    } else {
      const mt = UNITS_OF_TABLE[usizeOfInt(n2) - 1];
      if (from !== null) genLoad(gen, mt, R11, opPlus(from, o));
      genStore(gen, mt, opPlus(to, o), from === null && fill === 0 ? imm(0) : reg(R11));
    }
    at = o + n2;
  }
}

export function genCopy(gen: Gen, d: Node): void {
  if (gen.nodes[d.a].op === LADDR && (gen.vars[gen.nodes[d.a].a].fl & V_SAME) !== 0) return;
  if (d.c > 64) {
    passPair(gen, d.a, d.b);
    movImm(gen, gen.rules.arguments_[2], i64(d.c), I32, false);
    const g = linkGlobal(gen.link, BYTES_MEMCPY, true);
    clearUpperHalves(gen);
    callSymbol(gen, g);
    return;
  }
  const x = gen.nodes[d.a];
  const y = gen.nodes[d.b];
  let to: Op;
  let from: Op;
  if (x.op === LADDR || ((y.fl & F_CALL) !== 0 && isLeaf(x))) {
    from = addr(gen, d.b);
    to = addr(gen, d.a);
  } else if ((((x.fl | y.fl) & F_CALL) === 0 && spare(gen, I64) >= 4 + Math.max(nodeNeed(x), nodeNeed(y))) || y.op === LADDR) {
    to = addr(gen, d.a);
    from = addr(gen, d.b);
  } else {
    const x2: [u8, Op] = two(gen, d.a, d.b, NONE, NONE, true);
    const l = x2[0];
    const r = x2[1];
    const next = mem(r.base, 0);
    to = mem(l, 0);
    from = next;
  }
  moveBytes(gen, to, from, d.c | 0, 0);
  genRelease(gen, to);
  genRelease(gen, from);
}

export function genZero(gen: Gen, d: Node): void {
  if (d.c > 128) {
    const arguments_ = gen.rules.arguments_;
    into(gen, d.a, arguments_[0]);
    genRelease(gen, reg(arguments_[0]));
    movImm(gen, arguments_[1], 0n, I32, false);
    movImm(gen, arguments_[2], i64(d.c), I32, false);
    const g = linkGlobal(gen.link, BYTES_MEMSET, true);
    clearUpperHalves(gen);
    callSymbol(gen, g);
    return;
  }
  const m = addr(gen, d.a);
  moveBytes(gen, m, null, d.c | 0, d.b & 255);
  genRelease(gen, m);
}

export function passOnStack(gen: Gen, n: u32, place: u32, kept2: i32): void {
  "use noinline";
  const to = mem(X64_RSP, place & A_OFFSET);
  const d = gen.nodes[n];
  if (place >= A_COPY) {
    const size = gen.nodes[d.b].b | 0;
    const from = kept2 !== 0 ? mem(loadAny(gen, I64, NONE, mem(gen.fp, kept2)), 0) : addr(gen, d.a);
    if (size <= 64) {
      moveBytes(gen, to, from, size, 0);
    } else {
      lea(gen, W, X64_RSI, from);
      lea(gen, W, X64_RDI, to);
      movImm(gen, RCX, i64(size), I32, false);
      bytes(gen, 42227n, 2);
    }
    genRelease(gen, from);
    return;
  }
  const v = kept2 !== 0 ? reg(loadAny(gen, d.ty, NONE, mem(gen.fp, kept2))) : regOrImm(gen, n, NONE);
  storeAny(gen, d.ty, to, v, false);
  genRelease(gen, v);
}

export function genCall(gen: Gen, d: Node): u8 {
  const first = d.b + 4;
  const count = d.c;
  let calls: u32 = 0;
  let heavy: boolean = false;
  for (let i = 0; i < count; i++) {
    const fl = gen.nodes[x(gen, first + i * 2)].fl;
    calls += fl & F_CALL;
    heavy ||= fl >= 32;
  }
  const direct = (d.x & CALL_DIRECT) !== 0;
  const onStack = x(gen, d.b) > gen.rules.bytesOfHome;
  let target: Op | null = null;
  if (!direct && ((gen.nodes[d.a].fl & F_CALL) !== 0 || gen.nodes[d.a].fl >= 32)) {
    const r = val(gen, d.a, NONE);
    target = spillReg(gen, I64, r);
  }
  if (calls === 0 && !heavy && !onStack) {
    for (let i = 0; i < count; i++) {
      const n = low(gen, x(gen, first + i * 2));
      into(gen, n, rulesRegisterOf(gen.rules, x(gen, first + i * 2 + 1)));
    }
  } else {
    const base = gen.order.length;
    for (let i = 0; i < count; i++) {
      const n = x(gen, first + i * 2);
      const place = x(gen, first + i * 2 + 1);
      const x2 = gen.nodes[n];
      let kept2: i32 = 0;
      if ((x2.fl & F_CALL) !== 0) {
        calls--;
        if (calls === 0 && !onStack) {
          into(gen, n, rulesRegisterOf(gen.rules, place));
          kept2 = 1;
        } else {
          const r = val(gen, x2.op === IR_OPAQUE ? x2.a : n, NONE);
          kept2 = spillReg(gen, x2.ty, r).disp;
        }
      }
      gen.order.push(u64(kept2 >>> 0));
    }
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < count; i++) {
        const n = x(gen, first + i * 2);
        const place = x(gen, first + i * 2 + 1);
        const kept2 = int(gen.order[base + i] & 0xffffffffn) | 0;
        const x2 = gen.nodes[n];
        if (place >= A_STACK) {
          if (pass === 0) {
            passOnStack(gen, n, place, kept2);
          }
        } else if (kept2 === 0 && pass === 2 - bitOf(x2.fl >= 32)) {
          into(gen, low(gen, n), rulesRegisterOf(gen.rules, place));
        } else if (kept2 < 0 && pass === 2) {
          loadAny(gen, x2.ty, rulesRegisterOf(gen.rules, place), mem(gen.fp, kept2));
        }
      }
    }
    truncate(gen.order, base);
  }
  if (!direct && target === null) {
    if ((d.x & CALL_VARARG) !== 0) {
      const r = val(gen, d.a, NONE);
      mov(gen, I64, R11, r);
      target = reg(R11);
    } else {
      target = operand(gen, d.a, NONE);
    }
  }
  if ((d.x & CALL_VARARG) !== 0) movImm(gen, RAX, i64(x(gen, d.b + 1)), I32, false);
  const isWide = (i: u32): boolean => x(gen, first + i * 2 + 1) < A_STACK && gen.nodes[x(gen, first + i * 2)].ty > V128;
  if (gen.widest !== 0 && !anyFrom(0, count, i => isWide(i))) clearUpperHalves(gen);
  const o = target;
  if (o !== null && o.k === K_IMM) {
    loadOp(gen, I64, R11, o);
    rm(gen, 255, 0, 2, reg(R11));
  } else if (o !== null) {
    rm(gen, 255, 0, 2, o);
  } else {
    callSymbol(gen, d.a);
  }
  gen.free = gen.pool;
  if ((d.x & CALL_NORETURN) !== 0) gen.live = false;
  if ((d.x & CALL_PAIR) !== 0) {
    const abi = x(gen, d.b + 3);
    let gpr: u8 = RAX;
    let fpr: u8 = XMM0;
    const all = abiParts(abi & 255);
    for (const item of all) {
      const off = item[0];
      const mt = item[1];
      let from: u8;
      if (mt === I64) {
        const old = gpr;
        gpr = RDX;
        from = old;
      } else {
        const old = fpr;
        fpr = XMM0 + 1;
        from = old;
      }
      const v = off === 0 ? x(gen, d.b + 2) : abi >>> 8;
      put(gen, gen.vars[v].copy(), from);
    }
    return NONE;
  }
  if ((d.x & CALL_MULTI) !== 0) {
    const m = mem(gen.fp, gen.vars[x(gen, d.b + 2)].off);
    const abi = x(gen, d.b + 3) & 255;
    if (abi >= ABI_X87) {
      const end = abi - ABI_X87 + 1;
      for (let i = 0; i < end; i++) {
        rm(gen, 219, 0, 7, opPlus(m, i * 16));
      }
      return NONE;
    }
    let gpr: u8 = RAX;
    let fpr: u8 = XMM0;
    const all = abiParts(abi);
    for (const item of all) {
      const off = item[0];
      const mt = item[1];
      let from: u8;
      if (mt === I64) {
        const old = gpr;
        gpr = RDX;
        from = old;
      } else {
        const old = fpr;
        fpr = XMM0 + 1;
        from = old;
      }
      genStore(gen, mt, opPlus(m, off | 0), reg(from));
    }
    return NONE;
  }
  let r: u8;
  switch (d.ty) {
    case I32:
    case I64: {
      r = RAX;
      break;
    }
    case F80: {
      return ST0;
    }
    case VOID: {
      return NONE;
    }
    default: {
      r = XMM0;
    }
  }
  take(gen, r);
  return r;
}

/** Eight bytes from a register of either kind, or a vector. */
export function put(gen: Gen, v: Var, from: u8): void {
  if (v.reg === NOREG) {
    genStore(gen, from < XMM0 ? I64 : Math.max(v.mt, F64), mem(gen.fp, v.off), reg(from));
    return;
  }
  if (v.reg < XMM0 === from < XMM0) {
    mov(gen, v.mt, v.reg, from);
    return;
  }
  rm(gen, P66 | E0F | 126, W, from, reg(v.reg));
}

export function genCase(gen: Gen, at: u32, i: u32): [i64, i64, u32] {
  return irCase(gen.extra, at, i);
}

export function compareWith(gen: Gen, ty: u8, r: u8, v: i64): void {
  if (ty === I32 || fits32(v)) {
    alu(gen, 7, ty, reg(r), imm(int(v & 0xffffffffn) | 0));
    return;
  }
  movImm(gen, R11, v, I64, false);
  alu(gen, 7, ty, reg(r), reg(R11));
}

export function cases(gen: Gen, s: Stmt, ty: u8, r: u8, a: u32, b: u32): void {
  const at = s.b + 1;
  const n = b - a;
  let below: u8;
  let above: u8;
  if (s.x !== 0) {
    below = 2;
    above = 7;
  } else {
    below = 12;
    above = 15;
  }
  if (n >= 4) {
    const lo: i64 = genCase(gen, at, a)[0];
    const hi: i64 = genCase(gen, at, b - 1)[1];
    const range: u64 = wrapU64(wrapI64(hi - lo));
    if (range < u64(n) * 4n + 8n && (ty === I32 || fits32(wrapI64(0n - lo)))) {
      const t = alloc(gen, I64);
      if (lo === 0n) {
        mov(gen, ty, t, r);
      } else {
        lea(gen, x64Wide(ty), t, mem(r, (0 - (int(lo & 0xffffffffn) | 0)) | 0));
      }
      alu(gen, 7, ty, reg(t), imm(int(range & 0xffffffffn) | 0));
      genJump(gen, 7, s.c);
      lea(gen, W, R11, mem(RIP, 0));
      gen.tables.push([genHere(gen) - 4, at, a, b, s.c]);
      rm(gen, 99, W, t, new Op(K_MEM, R11, t, 2, 0));
      alu(gen, 0, I64, reg(t), reg(R11));
      rm(gen, 255, 0, 4, reg(t));
      genRelease(gen, reg(t));
      for (let i = a; i < b; i++) {
        const l = genResolve(gen, genCase(gen, at, i)[2]);
        gen.labels[l] = Math.max(gen.labels[l], 1);
      }
      return;
    }
    const mid = a + (0 + Math.trunc(n / 2));
    compareWith(gen, ty, r, genCase(gen, at, mid)[0]);
    bytes(gen, 32783n | wrapU64(u64(below ^ 1) << 8n), 6);
    const upper2 = genHere(gen) - 4;
    cases(gen, s, ty, r, a, mid);
    genPatch(gen, upper2, genHere(gen));
    cases(gen, s, ty, r, mid, b);
    return;
  }
  for (let i = a; i < b; i++) {
    const x: [i64, i64, u32] = genCase(gen, at, i);
    const lo: i64 = x[0];
    const hi: i64 = x[1];
    const l = x[2];
    compareWith(gen, ty, r, lo);
    if (lo === hi) {
      genJump(gen, 4, l);
    } else {
      genJump(gen, below, s.c);
      compareWith(gen, ty, r, hi);
      genJump(gen, above ^ 1, l);
    }
  }
  genJump(gen, 16, s.c);
}

/** `test [rsp], eax; sub rsp, 4096; cmp rsp, r11; ja` to the test, then `mov rsp, r11; test [rsp], eax` */
export function lowerStackPointerToR11(gen: Gen): void {
  bytes(gen, 0x1000ec8148240485n, 8);
  bytes(gen, 0xf177dc394c0000n, 7);
  bytes(gen, 0x240485dc894cn, 6);
}

export function bytesSaved(gen: Gen): i32 {
  return 0 + ((divCeil(gen.saved, 2) + popcount64(gen.savedFprs)) | 0) * 16;
}

/** They lie below those that are pushed. */
export function moveSavedFprs(gen: Gen, opcode: u32): void {
  const at = 0 - bytesSaved(gen);
  let left: u64 = gen.savedFprs;
  let at6: i32 = at;
  while (left !== 0n) {
    rm(gen, (E0F | opcode) >>> 0, 0, ctz64(left), mem(RBP, at6));
    left &= left - 1n;
    at6 += 16;
  }
}

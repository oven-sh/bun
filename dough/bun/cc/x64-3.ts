// Made by tools/from-rust/cc.sh.
import { u64, wrapU64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { ctz32 } from "../rust/numbers.ts";
import { at2, with2 } from "../rust/lists.ts";
import { isPowerOfTwoU64, nextMultipleOf } from "../rust/integers.ts";
import { ADD, AND, ASM, BYTE_RM, CALL, CMP, CONST, COPY, C_B, C_GE, C_GT, C_LT, C_NE, DIV } from "./constants.ts";
import {
  E0F,
  F64,
  FCONST,
  FENCE,
  F_SIDE,
  F_VOL,
  HAS_CODE,
  I16,
  I32,
  I64,
  I8,
  IMM32,
  IMM8,
  IR_COMMA,
  IR_SHL,
  K_IMM,
  K_MEM,
  K_REG,
  LADDR,
  LOAD,
} from "./constants-2.ts";
import {
  MOD,
  MUL,
  MULHI,
  NONE,
  NOREG,
  OR,
  POSTSET,
  PREFETCH,
  R11,
  RAX,
  RCX,
  RDX,
  RMW,
  SELECT,
  SETVAR,
  SPRESTORE,
  ST0,
  STORE,
  SUB,
} from "./constants-3.ts";
import { TRAP, U16, U8, UDIV, UMOD, VAR, V_SAME, V_ZEXT, W, X64_RSP, XOR, ZERO } from "./constants-4.ts";
import { Gen } from "./records-3.ts";
import { Node } from "./records-4.ts";
import { Op } from "./records-5.ts";
import { COMPARE_TABLE, MT_SIZE, SHIFT_TABLE } from "./tables.ts";
import { X64_CC } from "./tables-2.ts";
import { labelsOfAsm, nodeImm } from "./ir.ts";
import { codeOfStatement } from "./object-assembled.ts";
import {
  alu,
  b,
  bytes,
  fits32,
  genHere,
  genLoad,
  genResolve,
  genStore,
  imm,
  lea,
  loadOp,
  mem,
  mov,
  opPlus,
  opUses,
  reg,
  rm,
  rr,
  shiftImm,
  x64AluCode,
  x64Wide,
} from "./x64.ts";
import {
  addr,
  addrVal,
  alloc,
  dst,
  genRelease,
  genSlot,
  indexed,
  into,
  isFree,
  isLeaf,
  isTemp,
  low,
  narrow,
  operand,
  regOrImm,
  spare,
  storeAny,
  take,
  toReg,
  two,
  val,
} from "./x64-2.ts";
import { compareFloat } from "./x64-4.ts";
import { genCall, genCopy, genZero } from "./x64-5.ts";

export function arithmetic(gen: Gen, d: Node, hint: u8): u8 {
  let a: u32;
  let b: u32;
  if (d.ty === I32) {
    a = low(gen, d.a);
    b = low(gen, d.b);
  } else {
    a = d.a;
    b = d.b;
  }
  const w = x64Wide(d.ty);
  const x = gen.nodes[a];
  const y = gen.nodes[b];
  if (y.op === CONST && fits32(nodeImm(y))) {
    const c = y.b | 0;
    if (d.op === MUL) {
      const o = c === 3 || c === 5 || c === 9 || x.op === CONST ? reg(val(gen, a, hint)) : operand(gen, a, hint);
      genRelease(gen, o);
      const r = o.k === K_REG && o.base === hint && !isTemp(gen, hint) ? hint : dst(gen, d.ty, hint);
      if (c === 3 || c === 5 || c === 9) {
        lea(gen, w, r, new Op(K_MEM, o.base, o.base, ctz32((c - 1) >>> 0), 0));
      } else {
        rm(gen, 105 | IMM32, w, r, o);
        bytes(gen, u64(c >>> 0), 4);
      }
      return r;
    }
    if (d.op === AND && (c === 255 || c === 0xffff)) {
      const o = x.op === CONST ? reg(val(gen, a, NONE)) : operand(gen, a, isTemp(gen, hint) ? hint : NONE);
      genRelease(gen, o);
      const r = dst(gen, d.ty, hint);
      genLoad(gen, c === 255 ? U8 : U16, r, o);
      return r;
    }
    if (d.op === ADD && d.ty === I64 && x.op === ADD && spare(gen, I64) >= 2) {
      const m = opPlus(indexed(gen, x), c);
      genRelease(gen, m);
      const r = dst(gen, I64, hint);
      lea(gen, W, r, m);
      return r;
    }
    const l = val(gen, a, hint);
    if (!isTemp(gen, l) && l !== hint) {
      const r = dst(gen, d.ty, hint);
      if (d.op === ADD) {
        lea(gen, w, r, mem(l, c));
        return r;
      }
      mov(gen, d.ty, r, l);
      return genApply(gen, d, r, imm(c));
    }
    return genApply(gen, d, l, imm(c));
  }
  if (d.op === ADD && d.ty === I64 && (y.op === IR_SHL || x.op === IR_SHL || x.op === LADDR) && spare(gen, I64) >= 2) {
    const m = indexed(gen, d);
    genRelease(gen, m);
    if (m.scale === 0 && m.disp === 0 && isTemp(gen, m.index) && !isFree(gen, hint) && (hint === NONE || isTemp(gen, hint))) {
      take(gen, m.index);
      return genApply(gen, d, m.index, reg(m.base));
    }
    const r = dst(gen, I64, hint);
    lea(gen, W, r, m);
    return r;
  }
  if (d.op !== SUB) {
    const isHint = (s: Gen, n: Node): boolean => n.op === VAR && s.vars[n.a].reg === hint;
    if (isHint(gen, y) || (isLeaf(x) && !isLeaf(y) && !isHint(gen, x))) {
      const old = a;
      a = b;
      b = old;
    }
  }
  const x2: [u8, Op] = two(gen, a, b, hint, NONE, false);
  const l = x2[0];
  const r = x2[1];
  if (isTemp(gen, l) || l === hint) {
    genRelease(gen, r);
    return genApply(gen, d, l, r);
  }
  if (d.op !== SUB && r.k === K_REG && isTemp(gen, r.base) && !isFree(gen, hint) && (hint === NONE || isTemp(gen, hint)))
    return genApply(gen, d, r.base, reg(l));
  if (d.op === ADD && r.k === K_REG) {
    genRelease(gen, r);
    const t = dst(gen, d.ty, hint);
    lea(gen, w, t, new Op(K_MEM, l, r.base, 0, 0));
    return t;
  }
  const t = dst(gen, d.ty, opUses(r, hint) ? NONE : hint);
  mov(gen, d.ty, t, l);
  genRelease(gen, r);
  return genApply(gen, d, t, r);
}

export function genApply(gen: Gen, d: Node, l: u8, r: Op): u8 {
  "use inline";
  if (d.op === MUL) {
    rm(gen, E0F | 175, x64Wide(d.ty), l, r);
  } else {
    alu(gen, x64AluCode(d.op), d.ty, reg(l), r);
    gen.flagsPc = gen.pc;
    gen.flagsReg = l | ((x64Wide(d.ty) << 4) & 255);
  }
  return l;
}

export function shift(gen: Gen, d: Node, hint: u8): u8 {
  const code = SHIFT_TABLE[d.op - IR_SHL];
  const a = d.ty === I32 ? low(gen, d.a) : d.a;
  const y = gen.nodes[d.b];
  if (y.op === CONST) {
    const c = y.b & 255 & (d.ty === I64 ? 63 : 31);
    const l = val(gen, a, hint);
    if (isTemp(gen, l) || l === hint) {
      shiftImm(gen, code, d.ty, l, c);
      return l;
    }
    const r = dst(gen, d.ty, hint);
    if (d.op === IR_SHL && c === 1) {
      lea(gen, x64Wide(d.ty), r, new Op(K_MEM, l, l, 0, 0));
      return r;
    }
    mov(gen, d.ty, r, l);
    shiftImm(gen, code, d.ty, r, c);
    return r;
  }
  const x: [u8, Op] = two(gen, a, low(gen, d.b), hint === RCX ? NONE : hint, RCX, true);
  let l: u8 = x[0];
  const r = x[1];
  let borrowed: boolean = false;
  if (r.base !== RCX) {
    if (l === RCX && isTemp(gen, r.base)) {
      rr(gen, 135, W, RCX, r.base);
      l = r.base;
    } else {
      if (l === RCX) {
        l = alloc(gen, I64);
        mov(gen, I64, l, RCX);
      } else if (isFree(gen, RCX)) {
        take(gen, RCX);
      } else {
        borrowed = true;
        mov(gen, I64, R11, RCX);
      }
      mov(gen, I32, RCX, r.base);
      genRelease(gen, r);
    }
  }
  if (!isTemp(gen, l) && l !== hint) {
    const t = dst(gen, d.ty, hint);
    mov(gen, d.ty, t, l);
    l = t;
  }
  rr(gen, 211, x64Wide(d.ty), code, l);
  if (borrowed) {
    mov(gen, I64, RCX, R11);
  } else {
    genRelease(gen, reg(RCX));
  }
  return l;
}

/** What works on rdx:rax. */
export function divide(gen: Gen, d: Node, hint: u8): u8 {
  const w = x64Wide(d.ty);
  const y = gen.nodes[d.b];
  if (d.op === DIV && y.op === CONST && nodeImm(y) > 1n && fits32(nodeImm(y)) && isPowerOfTwoU64(wrapU64(nodeImm(y)))) {
    const l = val(gen, d.a, NONE);
    const r = dst(gen, d.ty, hint);
    lea(gen, w, R11, mem(l, (y.b | 0) - 1));
    rr(gen, 133, w, l, l);
    rm(gen, E0F | 73, w, R11, reg(l));
    shiftImm(gen, 7, d.ty, R11, ctz32(y.b));
    mov(gen, d.ty, r, R11);
    genRelease(gen, reg(l));
    return r;
  }
  const x: [u8, Op] = two(gen, d.a, d.b, RAX, RCX, false);
  const l = x[0];
  let r: Op = x[1];
  if (r.k === K_IMM || opUses(r, RAX) || opUses(r, RDX)) {
    loadOp(gen, d.ty, R11, r);
    genRelease(gen, r);
    r = reg(R11);
  }
  genRelease(gen, reg(l));
  let kept2: [Op | null, Op | null] = [null, null];
  const all: u8[] = [RAX, RDX];
  for (let i = 0; i < 2; i++) {
    const f = all[i];
    if (!isFree(gen, f)) {
      const s = genSlot(gen, 8);
      genStore(gen, I64, s, reg(f));
      kept2 = with2(kept2, i, s);
    }
  }
  if (l !== RAX) mov(gen, d.ty, RAX, l);
  let code: u8;
  switch (d.op) {
    case DIV:
    case MOD: {
      if (w !== 0) {
        bytes(gen, 39240n, 2);
      } else {
        b(gen, 153);
      }
      code = 7;
      break;
    }
    case UDIV:
    case UMOD: {
      rr(gen, 49, 0, RDX, RDX);
      code = 6;
      break;
    }
    case MULHI: {
      code = 5;
      break;
    }
    default: {
      code = 4;
    }
  }
  rm(gen, 247, w, code, r);
  genRelease(gen, r);
  const got = d.op === DIV || d.op === UDIV ? RAX : RDX;
  const res = isFree(gen, got) ? dst(gen, d.ty, got) : dst(gen, d.ty, hint);
  if (res !== got) mov(gen, d.ty, res, got);
  const all2: u8[] = [RAX, RDX];
  for (let i = 0; i < 2; i++) {
    const f = all2[i];
    const s = at2(kept2, i);
    if (s !== null) genLoad(gen, I64, f, s);
  }
  return res;
}

export function genSetVar(gen: Gen, d: Node, value: boolean, hint: u8): u8 {
  const v = gen.vars[d.a].copy();
  if (v.reg !== NOREG) {
    const r = val(gen, d.b, v.reg);
    if (r !== v.reg) {
      mov(gen, d.ty, v.reg, r);
      genRelease(gen, reg(r));
    } else {
      let holds = d.ty === I32 && (v.fl & V_ZEXT) !== 0;
      if (holds) {
        const x2 = gen.nodes[d.b].op;
        holds = x2 === IR_COMMA || x2 === ASM || x2 === STORE || x2 === SETVAR;
      }
      if (holds) mov(gen, I32, r, r);
    }
    return v.reg;
  }
  if ((v.fl & V_SAME) !== 0) return NONE;
  const m = mem(gen.fp, v.off);
  if (value) {
    const r = val(gen, d.b, isTemp(gen, hint) ? hint : NONE);
    storeAny(gen, d.x, m, reg(r), true);
    return r;
  }
  const b = narrow(gen, d.x, d.b);
  const y = gen.nodes[b];
  let holds = y.ty <= I64;
  if (holds) {
    let x: boolean;
    switch (y.op) {
      case ADD:
      case SUB:
      case AND:
      case OR:
      case XOR: {
        x = true;
        break;
      }
      default: {
        x = false;
      }
    }
    holds = x;
  }
  if (holds && gen.nodes[y.a].op === VAR && gen.nodes[y.a].a === d.a) {
    const o = regOrImm(gen, lowIf(gen, y.ty, y.b), NONE);
    alu(gen, x64AluCode(y.op), d.x, m, o);
    genRelease(gen, o);
    return NONE;
  }
  const o = regOrImm(gen, b, NONE);
  storeAny(gen, d.x, m, o, false);
  genRelease(gen, o);
  return NONE;
}

export function lowIf(gen: Gen, ty: u8, n: u32): u32 {
  "use inline";
  if (ty === I32) return low(gen, n);
  return n;
}

export function effect(gen: Gen, n: u32): void {
  const d = gen.nodes[n];
  {
    switch (d.op) {
      case SETVAR:
      case POSTSET: {
        genSetVar(gen, d, false, NONE);
        return;
      }
      case STORE: {
        const b = narrow(gen, d.x, d.b);
        const y = gen.nodes[b];
        if (y.op === FCONST && nodeImm(y) === 0n && d.x <= F64) {
          const m = addr(gen, d.a);
          genStore(gen, d.x, m, imm(0));
          genRelease(gen, m);
          return;
        }
        const x = addrVal(gen, d.a, b, NONE);
        const m = x.m;
        const v = x.v;
        storeAny(gen, d.x, m, v, false);
        genRelease(gen, m);
        genRelease(gen, v);
        return;
      }
      case CALL: {
        const r = genCall(gen, d);
        dropValue(gen, r);
        return;
      }
      case RMW: {
        const x = addrVal(gen, d.a, narrow(gen, d.x, d.b), NONE);
        const m = x.m;
        const v = x.v;
        alu(gen, x64AluCode(d.c & 255), d.x, m, v);
        genRelease(gen, m);
        genRelease(gen, v);
        return;
      }
      case COPY: {
        genCopy(gen, d);
        return;
      }
      case ZERO: {
        genZero(gen, d);
        return;
      }
    }
    if ((d.fl & F_SIDE) === 0) return;
    if (d.op >= 12 && d.op <= 47 && (d.fl & F_VOL) !== 0) {
      const r = val(gen, n, NONE);
      dropValue(gen, r);
      return;
    }
    switch (d.op) {
      case IR_COMMA:
      case 12:
      case 13:
      case 14:
      case 15:
      case 16:
      case 17:
      case 18:
      case 19:
      case 20:
      case 21:
      case 22:
      case 23:
      case 24:
      case 25:
      case 26:
      case 27:
      case 28:
      case CMP: {
        effect(gen, d.a);
        effect(gen, d.b);
        return;
      }
      case 29:
      case 30:
      case 31:
      case 32:
      case 33:
      case 34:
      case 35:
      case 36:
      case 38:
      case 39:
      case 40:
      case 41:
      case 42:
      case 43:
      case 44:
      case 45:
      case 46:
      case 47: {
        effect(gen, d.a);
        return;
      }
      case LOAD: {
        if ((d.fl & F_VOL) === 0) {
          effect(gen, d.a);
          return;
        }
        break;
      }
      case SELECT: {
        effect(gen, d.a);
        return;
      }
      case FENCE: {
        if (d.x !== 0) {
          bytes(gen, 0xf0ae0fn, 3);
          return;
        }
        return;
      }
      case TRAP: {
        if (d.x === 0) bytes(gen, 2831n, 2);
        gen.live = false;
        return;
      }
      case PREFETCH: {
        const m = addr(gen, d.a);
        rm(gen, E0F | 24, 0, 1, m);
        genRelease(gen, m);
        return;
      }
      case SPRESTORE: {
        into(gen, d.a, X64_RSP);
        return;
      }
      case ASM: {
        if (d.x === HAS_CODE) {
          assembly(gen, n);
          return;
        }
        break;
      }
    }
    const r = val(gen, n, NONE);
    dropValue(gen, r);
    return;
  }
}

export function assembly(gen: Gen, n: u32): void {
  "use cold";
  const d = gen.nodes[n];
  const here = genHere(gen);
  const x: [Bytes, u32] = codeOfStatement(gen.link, d.a);
  const bytes: Bytes = x[0];
  const align = x[1];
  const at = nextMultipleOf(here, align);
  const start = at - gen.origin;
  const end = start + bytes.length;
  gen.code.resize(Math.max(gen.code.length, end), 0);
  const from = gen.pc;
  gen.code.room.fill(144, from, start);
  gen.code.room.set(bytes, start);
  gen.pc = end;
  gen.link.statementsPlaced.push([n, at]);
  const all = labelsOfAsm(gen.extra, d);
  for (const l of all) {
    const l2 = genResolve(gen, l);
    gen.labels[l2] = Math.max(gen.labels[l2], 1);
  }
}

export function dropValue(gen: Gen, r: u8): void {
  if (r === ST0) {
    bytes(gen, 55517n, 2);
    return;
  }
  genRelease(gen, reg(r));
}

export function test(gen: Gen, n: u32): void {
  const d = gen.nodes[n];
  if (d.op === AND) {
    const a = lowIf(gen, d.ty, d.a);
    const b2 = lowIf(gen, d.ty, d.b);
    const x = gen.nodes[a];
    const y = gen.nodes[b2];
    if (y.op === CONST && fits32(nodeImm(y))) {
      const c = y.b;
      const inMemory = x.op === VAR && gen.vars[x.a].reg === NOREG;
      if ((x.op === LOAD && (x.fl & F_VOL) === 0) || inMemory) {
        const mask: u64 = d.ty === I32 ? u64(c) : wrapU64(nodeImm(y));
        const at = Math.min(0 + Math.trunc(ctz32(c) / 8), 3);
        if (mask >> u64(at * 8) <= 255n && at < MT_SIZE[x.x]) {
          const m = inMemory ? mem(gen.fp, gen.vars[x.a].off) : addr(gen, x.a);
          rm(gen, 246 | IMM8, 0, 0, opPlus(m, at));
          b(gen, (c >>> (at * 8)) & 255);
          genRelease(gen, m);
          return;
        }
      }
      const o = operand(gen, a, NONE);
      if (c <= 127 && o.k === K_REG) {
        rm(gen, 246 | BYTE_RM, 0, 0, o);
        b(gen, c & 255);
      } else {
        rm(gen, 247 | IMM32, (c | 0) < 0 ? x64Wide(d.ty) : 0, 0, o);
        bytes(gen, u64(c), 4);
      }
      genRelease(gen, o);
      return;
    }
    const x2: [u8, Op] = two(gen, a, b2, NONE, NONE, false);
    const l = x2[0];
    const r = x2[1];
    rm(gen, 133, x64Wide(d.ty), l, r);
    genRelease(gen, r);
    genRelease(gen, reg(l));
    return;
  }
  if (d.op === LOAD || (d.op === VAR && gen.vars[d.a].reg === NOREG)) {
    const m = d.op === LOAD ? addr(gen, d.a) : mem(gen.fp, gen.vars[d.a].off);
    alu(gen, 7, d.x, m, imm(0));
    genRelease(gen, m);
    return;
  }
  const r = val(gen, low(gen, n), NONE);
  if (gen.flagsPc !== gen.pc || gen.flagsReg !== (r | ((x64Wide(d.ty) << 4) & 255))) rr(gen, 133, x64Wide(d.ty), r, r);
  genRelease(gen, reg(r));
}

/** Sets the flags and returns the condition. 20 and 21: equal and not equal, with regard to parity. */
export function genCompare(gen: Gen, d: Node): u8 {
  const x = gen.nodes[d.a];
  const y = gen.nodes[d.b];
  if (x.ty > I64) return compareFloat(gen, d);
  const cc = X64_CC[d.x];
  if (y.op === CONST && fits32(nodeImm(y))) {
    const c = y.b | 0;
    if (c === 0 && d.x <= C_GE && (d.x <= C_NE || !(x.op === AND || x.op === LOAD || x.op === VAR))) {
      test(gen, d.a);
      return COMPARE_TABLE[d.x];
    }
    const inMemory = x.op === VAR && gen.vars[x.a].reg === NOREG;
    if (x.op === LOAD || inMemory) {
      const unsigned = x.x === U8 || x.x === U16;
      let ok: boolean;
      switch (x.x) {
        case I8: {
          ok = (c << 24) >> 24 === c && d.x < C_B;
          break;
        }
        case U8: {
          ok = (c & 255) === c;
          break;
        }
        case I16: {
          ok = (c << 24) >> 24 === c && d.x < C_B;
          break;
        }
        case U16: {
          ok = c >= 0 && c < 128;
          break;
        }
        default: {
          ok = true;
        }
      }
      if (ok) {
        const m = inMemory ? mem(gen.fp, gen.vars[x.a].off) : addr(gen, x.a);
        alu(gen, 7, x.x, m, imm(c));
        genRelease(gen, m);
        if (unsigned && d.x >= C_LT && d.x <= C_GT) return X64_CC[d.x + 4];
        return cc;
      }
    }
    const l = val(gen, low(gen, d.a), NONE);
    if (c === 0) {
      rr(gen, 133, x64Wide(x.ty), l, l);
    } else {
      alu(gen, 7, x.ty, reg(l), imm(c));
    }
    genRelease(gen, reg(l));
    return cc;
  }
  const a = low(gen, d.a);
  const b = low(gen, d.b);
  if (y.op === VAR && gen.vars[y.a].reg !== NOREG) {
    const o = operand(gen, a, NONE);
    const o2 = o.k === K_IMM ? reg(toReg(gen, x.ty, o, NONE)) : o;
    alu(gen, 7, x.ty, o2, reg(gen.vars[y.a].reg));
    genRelease(gen, o2);
    return cc;
  }
  const x2: [u8, Op] = two(gen, a, b, NONE, NONE, false);
  const l = x2[0];
  const r = x2[1];
  alu(gen, 7, x.ty, reg(l), r);
  genRelease(gen, r);
  genRelease(gen, reg(l));
  return cc;
}

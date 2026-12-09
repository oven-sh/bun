// Made by tools/from-rust/cc.sh.
import { bitOf, bitsOf, bitsOf32, ctz64, i64, int, latin1, popcount64, rawOf, u64, wrapI64, wrapU64 } from "dough";
import { USIZE_MAX } from "../rust/core.ts";
import { bytesOf32, bytesOf64 } from "../rust/buf.ts";
import { unsignedAbsI64 } from "../rust/integers.ts";
import { ADD, AND, ASIDE, BSWAP, BYTE_REG, BYTE_RM, CALL, CMP, CONST } from "./constants.ts";
import {
  E0F,
  EXT,
  F32,
  F64,
  F80,
  FCONST,
  F_CALL,
  GADDR,
  G_FUNC,
  G_IMPORT,
  G_LOCAL,
  I32,
  I64,
  IR_COMMA,
  IR_NOT,
  IR_SHL,
  K_MEM,
  K_REG,
  LADDR,
  LOAD,
} from "./constants-2.ts";
import { MUL, NEG, NONE, NOREG, OR, POSTSET, R11, RAX, RIP, SELECT, SETVAR, SEXT, SLOTS, ST0, STORE, SUB } from "./constants-3.ts";
import { TRUNC, U8, VAR, W, X64_RSP, XOR, ZEXT } from "./constants-4.ts";
import { Access } from "./records.ts";
import { Gen } from "./records-3.ts";
import { Node } from "./records-4.ts";
import { Op, Ops } from "./records-5.ts";
import { MT_SIZE } from "./tables.ts";
import { X64_LOADS } from "./tables-2.ts";
import { nodeImm, nodeNeed } from "./ir.ts";
import { arm } from "./expr-4.ts";
import {
  alu,
  bytes,
  fits32,
  genHere,
  genLoad,
  genPatch,
  genStore,
  imm,
  land,
  lea,
  loadOp,
  mem,
  mov,
  movImm,
  opPlus,
  opUses,
  reg,
  rm,
  setWord,
} from "./x64.ts";
import { arithmetic, effect, genCompare, genSetVar, shift } from "./x64-3.ts";
import { valRare } from "./x64-4.ts";
import { genCall } from "./x64-5.ts";
import { areaOf, fail, linkName, placeBeside } from "./link.ts";
import { bump, finalAddress, hasAddressToCome, linkLiteral, linkSlot, want } from "./link-2.ts";

export function landBehind(gen: Gen, n: u32, from: usize): void {
  if (isLeaf(gen.nodes[n])) {
    land(gen, from);
    return;
  }
  genPatch(gen, gen.origin + (from >>> 0) - 4, genHere(gen));
  gen.flagsPc = USIZE_MAX;
}

export function x(gen: Gen, i: u32): u32 {
  "use inline";
  return gen.extra[i];
}

export function isTemp(gen: Gen, r: u8): boolean {
  "use inline";
  return ((gen.pool >> u64(r)) & 1n) !== 0n;
}

export function isFree(gen: Gen, r: u8): boolean {
  "use inline";
  return ((gen.free >> u64(r)) & 1n) !== 0n;
}

export function take(gen: Gen, r: u8): void {
  "use inline";
  gen.free &= wrapU64(~wrapU64(1n << u64(r)));
}

export function genRelease(gen: Gen, o: Op): void {
  "use inline";
  gen.free |= (wrapU64(1n << u64(o.base)) | wrapU64(1n << u64(o.index))) & gen.pool;
}

export function spare(gen: Gen, ty: u8): u32 {
  "use inline";
  return popcount64(gen.free & (ty <= I64 ? 0xffffn : 0xffff0000n));
}

export function outOfRegisters(gen: Gen): u8 {
  "use cold";
  const name = latin1(linkName(gen.link, gen.func));
  fail(gen.link, `internal error: out of registers in "${name}"`);
  return RAX;
}

export function alloc(gen: Gen, ty: u8): u8 {
  "use inline";
  const m: u64 = gen.free & (ty <= I64 ? 0xffffn : 0xffff0000n);
  if (m === 0n) return outOfRegisters(gen);
  const rest: u64 = m & 0xfffffffffffffff9n;
  const r = ctz64(rest !== 0n ? rest : (m & wrapU64(m - 1n)) | (u64(bitOf(m === 2n)) * 2n) | (m & 4n));
  take(gen, r);
  return r;
}

/** The register for a result: the one asked for if that can be had. */
export function dst(gen: Gen, ty: u8, hint: u8): u8 {
  "use inline";
  if (isFree(gen, hint)) {
    take(gen, hint);
    return hint;
  }
  if (hint !== NONE && !isTemp(gen, hint)) return hint;
  return alloc(gen, ty);
}

export function genSlot(gen: Gen, size: i32): Op {
  gen.spill += size;
  gen.spillMax = Math.max(gen.spillMax, gen.spill);
  if (gen.fp === X64_RSP && gen.spill > gen.rules.bytesBelowStackPointer) gen.failed = true;
  return mem(gen.fp, 0 - gen.spill);
}

export function spillReg(gen: Gen, ty: u8, r: u8): Op {
  if (ty === F80) {
    const s = genSlot(gen, 16);
    rm(gen, 219, 0, 7, s);
    return s;
  }
  const s = genSlot(gen, Math.max(MT_SIZE[ty], 8));
  genStore(gen, ty, s, reg(r));
  genRelease(gen, reg(r));
  return s;
}

/** Whether nothing may be kept in a register while `d` is evaluated. */
export function crowds(gen: Gen, d: Node): boolean {
  "use inline";
  return (
    (d.fl & F_CALL) !== 0 ||
    (d.fl >= 16 && (popcount64(gen.free & 0xffffn) < Math.min(nodeNeed(d) + 1, 3) || popcount64(gen.free >> 16n) < 3))
  );
}

export function isLeaf(d: Node): boolean {
  "use inline";
  return d.op <= VAR;
}

export function own(gen: Gen, n: u32, hint: u8): u8 {
  "use inline";
  const r = val(gen, n, hint);
  if (isTemp(gen, r) || r === hint) return r;
  const ty = gen.nodes[n].ty;
  const d = dst(gen, ty, hint);
  mov(gen, ty, d, r);
  return d;
}

export function into(gen: Gen, n: u32, r: u8): void {
  "use inline";
  const v = val(gen, n, r);
  if (v !== r) {
    mov(gen, gen.nodes[n].ty, r, v);
    genRelease(gen, reg(v));
    take(gen, r);
    return;
  }
}

/** What only looks at the lower half needs no truncation. */
export function low(gen: Gen, n: u32): u32 {
  "use inline";
  const d = gen.nodes[n];
  if (d.op === TRUNC) return d.a;
  return n;
}

/** What is stored in `mt` needs no extension. */
export function narrow(gen: Gen, mt: u8, n: u32): u32 {
  "use inline";
  const d = gen.nodes[n];
  if (d.op === EXT && MT_SIZE[d.x] >= MT_SIZE[mt]) return low(gen, d.a);
  if (d.op === TRUNC) return d.a;
  return n;
}

export function constant(gen: Gen, d: Node): Op {
  const v: raw64 = rawOf(wrapU64(nodeImm(d)));
  const l = gen.link;
  return mem(RIP, (d.ty === F32 ? linkLiteral(l, bytesOf32(bitsOf32(Math.fround(v))), 4n) : linkLiteral(l, bytesOf64(bitsOf(v)), 8n)) | 0);
}

/** A register, a place in memory of the width of the value, or an immediate. */
export function operand(gen: Gen, n: u32, hint: u8): Op {
  const d = gen.nodes[n];
  {
    switch (d.op) {
      case CONST: {
        if (fits32(nodeImm(d))) return imm(d.b | 0);
        break;
      }
      case VAR: {
        const v = gen.vars[d.a];
        if (v.reg !== NOREG) return reg(v.reg);
        if (d.x >= I32 && d.x !== F80) return mem(gen.fp, v.off);
        return reg(val(gen, n, hint));
      }
      case LOAD: {
        if (d.x >= I32 && d.x !== F80) return addr(gen, d.a);
        break;
      }
      case FCONST: {
        if (d.ty <= F64) return constant(gen, d);
        break;
      }
    }
    return reg(val(gen, n, hint));
  }
}

export function regOrImm(gen: Gen, n: u32, hint: u8): Op {
  const d = gen.nodes[n];
  if (d.op === CONST && fits32(nodeImm(d))) return imm(d.b | 0);
  return reg(val(gen, n, hint));
}

/** The first in a register, the second anywhere unless `in_reg`. */
export function two(gen: Gen, a: u32, b: u32, hint: u8, bhint: u8, inReg: boolean): [u8, Op] {
  "use inline";
  const p = twoPacked(gen, a, b, hint, bhint, inReg);
  return [p.first.base, p.second];
}

export function twoPacked(gen: Gen, a: u32, b: u32, hint: u8, bhint: u8, inReg: boolean): Ops {
  const x: [u8, Op] = twoInline(gen, a, b, hint, bhint, inReg);
  const l = x[0];
  const r = x[1];
  return new Ops(reg(l), r);
}

export function twoInline(gen: Gen, a: u32, b: u32, hint: u8, bhint: u8, inReg: boolean): [u8, Op] {
  "use inline";
  const x = gen.nodes[a];
  const y = gen.nodes[b];
  const toVar = hint !== NONE && !isTemp(gen, hint);
  if (isLeaf(y)) {
    const clash = toVar && y.op === VAR && gen.vars[y.a].reg === hint;
    const l = val(gen, a, clash ? NONE : hint);
    return [l, inReg ? reg(val(gen, b, bhint)) : operand(gen, b, bhint)];
  }
  if (!isLeaf(x) && ((x.fl & F_CALL) !== 0 || ((y.fl & F_CALL) === 0 && !toVar && nodeNeed(x) >= nodeNeed(y)))) {
    const l = val(gen, a, toVar ? NONE : hint);
    if (!crowds(gen, y) || !isTemp(gen, l)) return [l, inReg || spare(gen, I64) < 2 ? reg(val(gen, b, bhint)) : operand(gen, b, bhint)];
    const s = spillReg(gen, x.ty, l);
    const r = reg(val(gen, b, bhint));
    const l2 = dst(gen, x.ty, opUses(r, hint) ? NONE : hint);
    genLoad(gen, x.ty, l2, s);
    return [l2, r];
  }
  let r: Op = inReg || spare(gen, I64) < 3 ? reg(val(gen, b, bhint)) : operand(gen, b, bhint);
  if (crowds(gen, x) && (isTemp(gen, r.base) || isTemp(gen, r.index))) {
    if (r.k === K_MEM) {
      genRelease(gen, r);
      const t = alloc(gen, y.ty);
      genLoad(gen, y.ty, t, r);
      r = reg(t);
    }
    r = spillReg(gen, y.ty, r.base);
    const l = val(gen, a, hint);
    if (inReg) {
      const t = dst(gen, y.ty, bhint);
      genLoad(gen, y.ty, t, r);
      r = reg(t);
    }
    return [l, r];
  }
  return [val(gen, a, opUses(r, hint) ? NONE : hint), r];
}

export function genGlobal(gen: Gen, d: Node, hint: u8): Op {
  const off: i64 = nodeImm(d);
  const s = gen.link.syms[d.a].copy();
  const base = gen.link.base;
  const inside = s.addr !== 0n && (s.fl & G_IMPORT) === 0;
  if ((s.fl & G_FUNC) === 0 && inside) {
    const place: u32 | null = placeBeside(gen.link, d.a, off);
    if (place !== null) return mem(RIP, place | 0);
  }
  const t = dst(gen, I64, hint);
  const l = gen.link;
  if (l.indirect && hasAddressToCome(l, d.a)) {
    const slot = bump(l, SLOTS, 8n, 8n);
    l.pending.push([slot, d.a]);
    genLoad(gen, I64, t, mem(RIP, slot | 0));
  } else if (l.indirect) {
    const a: u64 = finalAddress(l, d.a);
    if (wrapU64(a - base) < 0x80000000n) {
      lea(gen, W, t, mem(RIP, int((a - base) & 0xffffffffn) | 0));
    } else {
      movImm(gen, t, wrapI64(a), I64, true);
    }
  } else if (inside && areaOf(int((s.addr - base) & 0xffffffffn)) !== ASIDE) {
    lea(gen, W, t, mem(RIP, int((s.addr - base) & 0xffffffffn) | 0));
  } else if ((s.fl & (G_FUNC | G_LOCAL)) === (G_FUNC | G_LOCAL)) {
    lea(gen, W, t, mem(RIP, 0));
    awaitSymbol(gen, d.a);
  } else {
    const slot = linkSlot(l, d.a);
    genLoad(gen, I64, t, mem(RIP, slot | 0));
  }
  if (!fits32(off)) {
    movImm(gen, R11, off, I64, true);
    lea(gen, W, t, new Op(K_MEM, t, R11, 0, 0));
    return mem(t, 0);
  }
  return mem(t, int(off & 0xffffffffn) | 0);
}

export function awaitSymbol(gen: Gen, g: u32): void {
  if (gen.fp === X64_RSP) {
    gen.failed = true;
    return;
  }
  const at = genHere(gen) - 4;
  const old = gen.link.syms[g].fix;
  gen.link.syms[g].fix = at;
  setWord(gen, at, old);
  want(gen.link, g);
}

export function addr(gen: Gen, n: u32): Op {
  const d = gen.nodes[n];
  {
    switch (d.op) {
      case VAR: {
        if (gen.vars[d.a].reg !== NOREG) return mem(gen.vars[d.a].reg, 0);
        break;
      }
      case LADDR: {
        return mem(gen.fp, (gen.vars[d.a].off + (d.b | 0)) | 0);
      }
      case GADDR: {
        return genGlobal(gen, d, NONE);
      }
      case ADD: {
        const y = gen.nodes[d.b];
        if (y.op === CONST) {
          const c: i64 = nodeImm(y);
          if (c >= -0x20000000n && c < 0x20000000n) {
            const x = gen.nodes[d.a];
            if (x.op === VAR) {
              const r = gen.vars[x.a].reg;
              return mem(r !== NOREG ? r : val(gen, d.a, NONE), int(c & 0xffffffffn) | 0);
            }
            return opPlus(addr(gen, d.a), int(c & 0xffffffffn) | 0);
          }
        }
        if (spare(gen, I64) < 2) return mem(val(gen, n, NONE), 0);
        return indexed(gen, d);
      }
      case POSTSET: {
        const r = gen.vars[d.a].reg;
        const y = gen.nodes[d.b];
        if (
          r !== NOREG &&
          y.op === ADD &&
          gen.nodes[y.a].op === VAR &&
          gen.nodes[y.b].op === CONST &&
          unsignedAbsI64(nodeImm(gen.nodes[y.b])) >> 31n === 0n
        ) {
          const c = gen.nodes[y.b].b | 0;
          alu(gen, 0, I64, reg(r), imm(c));
          return mem(r, 0 - c);
        }
        return mem(val(gen, n, NONE), 0);
      }
    }
    return mem(val(gen, n, NONE), 0);
  }
}

export function indexed(gen: Gen, d: Node): Op {
  let a: u32 = d.a;
  let b: u32 = d.b;
  const scaled = (s: Gen, n: u32): boolean => {
    const x = s.nodes[n];
    return x.op === IR_SHL && s.nodes[x.b].op === CONST && s.nodes[x.b].b <= 3;
  };
  if (scaled(gen, a) && !scaled(gen, b)) {
    const old = a;
    a = b;
    b = old;
  }
  let scale: u8 = 0;
  let disp: i32 = 0;
  if (scaled(gen, b)) {
    scale = gen.nodes[gen.nodes[b].b].b & 255;
    b = gen.nodes[b].a;
  }
  const x = gen.nodes[a];
  if (x.op === LADDR) {
    const index = val(gen, b, NONE);
    return new Op(K_MEM, gen.fp, index, scale, (gen.vars[x.a].off + (x.b | 0)) | 0);
  }
  let holds = x.op === ADD && gen.nodes[x.b].op === CONST;
  if (holds) {
    const x2 = nodeImm(gen.nodes[x.b]);
    holds = x2 >= -0x20000000n && x2 < 0x20000000n;
  }
  if (holds) {
    disp = gen.nodes[x.b].b | 0;
    a = x.a;
  }
  const x2: [u8, Op] = two(gen, a, b, NONE, NONE, true);
  const base = x2[0];
  const index = x2[1];
  return new Op(K_MEM, base, index.base, scale, disp);
}

export function addrVal(gen: Gen, a: u32, b: u32, hint: u8): Access {
  const x = gen.nodes[a];
  const y = gen.nodes[b];
  if (isLeaf(y) && y.ty <= F64) {
    const m = addr(gen, a);
    const m2 = spare(gen, I64) === 0 ? collapse(gen, m) : m;
    const v = regOrImm(gen, b, hint);
    return new Access(m2, v);
  }
  if ((x.fl & F_CALL) !== 0) {
    const p = val(gen, a, NONE);
    const s = spillReg(gen, I64, p);
    const v = val(gen, b, hint);
    const p2 = alloc(gen, I64);
    genLoad(gen, I64, p2, s);
    const m = mem(p2, 0);
    const v2 = reg(v);
    return new Access(m, v2);
  }
  const v = val(gen, b, hint);
  if (crowds(gen, x) && (isTemp(gen, v) || (v === ST0 && x.fl >= 32))) {
    const s = spillReg(gen, y.ty, v);
    const p = val(gen, a, NONE);
    const m = mem(p, 0);
    const v2 = reg(loadAny(gen, y.ty, hint, s));
    return new Access(m, v2);
  }
  const m = addr(gen, a);
  const v2 = reg(v);
  return new Access(m, v2);
}

export function collapse(gen: Gen, m: Op): Op {
  if (m.index === X64_RSP || !isTemp(gen, m.index) || !isTemp(gen, m.base)) return m;
  lea(gen, W, m.base, m);
  genRelease(gen, reg(m.index));
  return mem(m.base, 0);
}

export function loadAny(gen: Gen, mt: u8, hint: u8, m: Op): u8 {
  if (mt === F80) {
    rm(gen, 219, 0, 5, m);
    return ST0;
  }
  const d = dst(gen, mt, hint);
  genLoad(gen, mt, d, m);
  return d;
}

export function storeAny(gen: Gen, mt: u8, m: Op, v: Op, keep: boolean): void {
  if (mt !== F80) {
    genStore(gen, mt, m, v);
    return;
  }
  if (keep) bytes(gen, 49369n, 2);
  rm(gen, 219, 0, 7, m);
}

export function toReg(gen: Gen, ty: u8, o: Op, hint: u8): u8 {
  if (o.k === K_REG) return o.base;
  genRelease(gen, o);
  const d = dst(gen, ty, hint);
  loadOp(gen, ty, d, o);
  return d;
}

export function val(gen: Gen, n: u32, hint: u8): u8 {
  "use inline";
  const d = gen.nodes[n];
  if (d.op === VAR && gen.vars[d.a].reg !== NOREG) return gen.vars[d.a].reg;
  return genCompute(gen, n, hint);
}

export function genCompute(gen: Gen, n: u32, hint: u8): u8 {
  const d = gen.nodes[n];
  {
    arm: {
      switch (d.op) {
        case VAR: {
          const v = gen.vars[d.a];
          const m = mem(gen.fp, v.off);
          return loadAny(gen, d.x, hint, m);
        }
        case LOAD: {
          const m = addr(gen, d.a);
          genRelease(gen, m);
          return loadAny(gen, d.x, hint, m);
        }
        case CONST: {
          const r = dst(gen, d.ty, hint);
          movImm(gen, r, nodeImm(d), d.ty, false);
          return r;
        }
        case LADDR:
        case GADDR: {
          const m = d.op === GADDR ? genGlobal(gen, d, hint) : addr(gen, n);
          if (d.op === GADDR && m.base !== RIP) {
            if (m.disp !== 0) lea(gen, W, m.base, m);
            return m.base;
          }
          const r = dst(gen, I64, hint);
          lea(gen, W, r, m);
          return r;
        }
        case ADD:
        case SUB:
        case MUL:
        case AND:
        case OR:
        case XOR: {
          if (d.ty <= I64) return arithmetic(gen, d, hint);
          break;
        }
        case 22:
        case 23:
        case 24:
        case 25:
        case 26: {
          return shift(gen, d, hint);
        }
        case CALL: {
          return genCall(gen, d);
        }
        case SETVAR: {
          return genSetVar(gen, d, true, hint);
        }
        case CMP: {
          const cc = genCompare(gen, d);
          const r = dst(gen, I32, hint);
          rm(gen, E0F | 144 | (cc & 15) | BYTE_RM, 0, 0, reg(r));
          if (cc >= 16) {
            rm(gen, E0F | (cc === 20 ? 155 : 154) | BYTE_RM, 0, 0, reg(R11));
            rm(gen, (cc === 20 ? 32 : 8) | BYTE_RM | BYTE_REG, 0, R11, reg(r));
          }
          genLoad(gen, U8, r, reg(r));
          return r;
        }
        case EXT:
        case SEXT: {
          const a = d.op === EXT ? narrow(gen, d.x, d.a) : low(gen, d.a);
          const x = gen.nodes[a];
          let opc: u32;
          let w: u8;
          if (d.op === EXT) {
            opc = X64_LOADS[d.x];
            w = 0;
          } else {
            opc = 99;
            w = W;
          }
          let o: Op;
          if (x.op === LOAD && x.x < I32 && d.op === SEXT) {
            opc = X64_LOADS[x.x];
            o = addr(gen, x.a);
          } else if (x.op === LOAD && d.op === EXT && MT_SIZE[x.x] >= MT_SIZE[d.x]) {
            o = addr(gen, x.a);
          } else if (x.op === CONST) {
            o = reg(val(gen, a, NONE));
          } else {
            o = operand(gen, a, isTemp(gen, hint) ? hint : NONE);
          }
          genRelease(gen, o);
          const r = dst(gen, d.ty, hint);
          rm(gen, opc, w, r, o);
          return r;
        }
        case ZEXT: {
          const x2 = gen.nodes[d.a].op;
          let x: boolean;
          switch (x2) {
            case VAR:
            case LOAD:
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
            case NEG:
            case IR_NOT:
            case CMP:
            case EXT:
            case TRUNC:
            case SELECT:
            case BSWAP: {
              x = true;
              break;
            }
            default: {
              x = false;
            }
          }
          if (x) return val(gen, d.a, hint);
          break arm;
        }
        case TRUNC: {
          break arm;
        }
        case STORE: {
          const x = addrVal(gen, d.a, d.b, NONE);
          const m = x.m;
          const v = x.v;
          storeAny(gen, d.x, m, v, true);
          genRelease(gen, m);
          return toReg(gen, d.ty, v, hint);
        }
        case IR_COMMA: {
          effect(gen, d.a);
          return val(gen, d.b, hint);
        }
      }
      return valRare(gen, n, d, hint);
    }
    const o = operand(gen, d.a, hint);
    genRelease(gen, o);
    const r = dst(gen, d.ty, hint);
    rm(gen, 139, 0, r, o);
    return r;
  }
}

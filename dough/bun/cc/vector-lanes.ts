// Made by tools/from-rust/cc.sh.
import { bitOf, i64, int, load64, u64, wrapI64 } from "dough";
import { truncate } from "../rust/core.ts";
import { bytesOf, isSame, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { utf8Of, zeros } from "../rust/buf.ts";
import { allFrom, anyFrom, appendPart, lastPositionFrom, remove } from "../rust/lists.ts";
import { log32, log64 } from "../rust/integers.ts";
import { stackIsExhausted } from "./own/host.ts";
import { ALIGNED, ASM, ATOMIC, BITCAST, CALL, CALL_DIRECT, CMP, CMPXCHG, CONST, COPY } from "./constants.ts";
import {
  F32,
  F64,
  FCONST,
  FENCE,
  FN_NEEDS_CONSTANTS,
  FRAMEADDR,
  F_CALL,
  F_SIDE,
  F_TRAP,
  F_VOL,
  HAS_CODE,
  H_APART,
  H_NUMBER,
  H_OR_REGISTER,
  I16,
  I32,
  I64,
  I8,
  INHERITED,
  INSN,
  IR_COMMA,
  IR_OPAQUE,
  IR_SHR,
  LOAD,
} from "./constants-2.ts";
import {
  MEANING,
  MEANS_EXTRACT,
  MEANS_FIRST,
  MEANS_FUNCTION,
  MEANS_INSERT,
  MEANS_JOIN,
  MEANS_SPLAT,
  POSTSET,
  P_KEEPS_BITS,
  P_READS,
  P_STAYS,
  P_WRITES,
  RMW,
  SELECT,
  SETVAR,
  SHIFT_OF_SIZE,
  SPSAVE,
  STORE,
} from "./constants-3.ts";
import { S_EVAL, S_JMP, S_LABEL, S_NOP, S_SCOPE, TRAP, U16, U8, V128, V256, VAR, V_ADDR, V_VOLATILE } from "./constants-4.ts";
import { DynRegisters } from "./abstract.ts";
import { Arch } from "./records.ts";
import { FnIr } from "./records-3.ts";
import { Node } from "./records-4.ts";
import { Stmt } from "./records-6.ts";
import { Tu } from "./records-7.ts";
import { SPLAT_TABLE } from "./tables.ts";
import { VECTOR_UNSIGNED } from "./tables-2.ts";
import { lanes } from "./vector-arm64.ts";
import { splatOnX64 } from "./vector-x64.ts";
import { nodeImm, nodeNeed, vtOf } from "./ir.ts";
import { archOf, inRegister, registers, sizeOf } from "./vector.ts";
import { tuBytesOfConstant } from "./vector-2.ts";
import { fromBits, rawBits } from "./sroa.ts";
import { patternsAt, patternsDescribedBy, patternsHow } from "./asm-pattern.ts";
import { addOff, fold, gaddr, iconst, load, mk } from "./expr.ts";
import { bin, isSimple, stash } from "./expr-2.ts";
import { trunc, widen } from "./expr-3.ts";
import { linkString } from "./link-2.ts";

/** In a description. */
export function lanesLetterFor(size: u32): u32 {
  return "bwdqxy".charCodeAt(log32(size));
}

export function tuInsn(tu: Tu, ty: u8, description: string, operands: u32[], operandsFrom: usize, operandsTo: usize): u32 {
  const arch = archOf(tu);
  const base = tu.args.length;
  const pattern: u32 | null = patternsDescribedBy(tu.g.link.patterns, bytesOf(description), arch);
  appendPart(tu.args, operands, operandsFrom, operandsTo);
  return instructionFrom(tu, pattern!, ty, base);
}

/** Takes the operands from `args`, and behind them the variables for results. */
export function instructionFrom(tu: Tu, pattern: u32, ty: u8, base: u32): u32 {
  const p = patternsAt(tu.g.link.patterns, pattern);
  const count = p.operands;
  if ((p.effects & (MEANING | P_KEEPS_BITS)) !== 0 && (p.effects & MEANING) !== MEANS_FUNCTION) {
    const n: u32 | null = foldInstruction(tu, p.effects, ty, base);
    if (n !== null) {
      truncate(tu.args, base);
      return n;
    }
  }
  const at = tu.ir.extra.length;
  const registers: Bytes = zeros(2);
  let fl: u8 = 0;
  let most: u8 = 0;
  for (let i = 0; i < count; i++) {
    const how = patternsHow(tu.g.link.patterns, p, p.results + i);
    const n = tu.args[base + i];
    const d = tu.ir.nodes[n];
    fl |= d.fl & INHERITED;
    most = Math.max(most, nodeNeed(d));
    if ((how & H_NUMBER) === 0 || d.op !== CONST) registers[bitOf(d.ty > I64)]++;
    if ((how & (H_NUMBER | H_OR_REGISTER)) === H_NUMBER && d.op !== CONST) tu.f.flags = (tu.f.flags | FN_NEEDS_CONSTANTS) >>> 0;
    tu.ir.extra.push(n);
  }
  appendPart(tu.ir.extra, tu.args, base + count, tu.args.length);
  truncate(tu.args, base);
  if (p.results !== 0 && (patternsHow(tu.g.link.patterns, p, 0) & H_APART) !== 0) registers[bitOf(ty > I64)]++;
  if ((p.effects & (P_WRITES | P_STAYS)) !== 0 || p.results > 1) fl |= F_SIDE;
  if ((p.effects & (P_READS | P_WRITES)) !== 0) fl |= F_TRAP;
  if (Math.max(registers[0], registers[1]) > 3) fl |= F_CALL;
  const need = Math.min(Math.max(Math.max(most + bitOf(count > 1), registers[0]), 1), 15);
  return mk(tu, INSN, ty, fl | ((need << 4) & 255), 0, pattern, at, count);
}

/** The value that an operand of this statement has whenever it runs. */
export function valueIn(tu: Tu, f: FnIr, statement: u32, n: u32): i64 | null {
  const d = tu.ir.nodes[n];
  {
    if (stackIsExhausted()) return null;
    switch (d.op) {
      case CONST: {
        return nodeImm(d);
      }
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
      case 24: {
        if (d.ty === I32) {
          const x: i64 | null = valueIn(tu, f, statement, d.a);
          if (x === null) return null;
          const x2: i64 | null = valueIn(tu, f, statement, d.b);
          if (x2 === null) return null;
          const x3: i64 | null = fold(tu, d.op, d.ty, x, x2);
          return x3 !== null ? i64(int(x3 & 0xffffffffn) | 0) : null;
        }
        break;
      }
      case VAR: {
        if ((tu.ir.vars[d.a].fl & (V_ADDR | V_VOLATILE)) === 0) {
          const sets = (it: Node): boolean => (it.op === SETVAR || it.op === POSTSET) && it.a === d.a;
          const isSetBy = (it: Stmt): boolean => it.op === S_EVAL && sets(tu.ir.nodes[it.a]);
          const all = tu.ir.stmts;
          const x: usize | null = lastPositionFrom(0, statement, i => isSetBy(all[i]));
          if (x === null) return null;
          let count = 0;
          for (const item of tu.ir.nodes) {
            if (!sets(item)) continue;
            count++;
          }
          const isStraight = (): boolean => {
            let count2 = 0;
            for (const item of all) {
              if (!isSetBy(item)) continue;
              count2++;
            }
            return count === count2 && allFrom(x, statement, i => all[i].op !== S_LABEL);
          };
          const end = f.nparams;
          const isParameter = anyFrom(0, end, i => tu.ir.extra[f.params + i * 4] === d.a);
          const value = tu.ir.nodes[all[x].a].b;
          const x2: i64 | null | undefined = (count === 1 && !isParameter) || isStraight() ? valueIn(tu, f, x >>> 0, value) : undefined;
          if (x2 === undefined) return null;
          return x2;
        }
        break;
      }
    }
    return null;
  }
}

export function findConstantsIn(tu: Tu, f: FnIr, statement: u32, n: u32): void {
  const d = tu.ir.nodes[n];
  matched: {
    switch (d.op) {
      case 0:
      case 1:
      case 2:
      case 3:
      case 4:
      case 5:
      case 6:
      case SPSAVE:
      case FRAMEADDR:
      case FENCE:
      case TRAP: {
        break matched;
      }
      case SETVAR:
      case POSTSET: {
        const c = d.b;
        findConstantsIn(tu, f, statement, c);
        break matched;
      }
      case CALL: {
        const from = bitOf((d.x & CALL_DIRECT) !== 0);
        const end = d.c + 1;
        for (let i = from; i < end; i++) {
          const c = i === 0 ? d.a : tu.ir.extra[d.b + 2 + i * 2];
          findConstantsIn(tu, f, statement, c);
        }
        break matched;
      }
      case ASM: {
        if (d.x === HAS_CODE) {
          const end = d.c + 1;
          for (let i = 1; i < end; i++) {
            const c = tu.ir.extra[d.b + i];
            findConstantsIn(tu, f, statement, c);
          }
          break matched;
        }
        break;
      }
      case INSN: {
        const end = d.c;
        for (let i = 0; i < end; i++) {
          const c = tu.ir.extra[d.b + i];
          findConstantsIn(tu, f, statement, c);
        }
        break matched;
      }
      case SELECT:
      case CMPXCHG: {
        const all: u32[] = [d.a, d.b, d.c];
        for (const c of all) {
          findConstantsIn(tu, f, statement, c);
        }
        break matched;
      }
      case STORE:
      case RMW:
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
      case CMP:
      case IR_COMMA:
      case COPY:
      case ATOMIC:
      case IR_OPAQUE: {
        const all: u32[] = [d.a, d.b];
        for (const c of all) {
          findConstantsIn(tu, f, statement, c);
        }
        break matched;
      }
    }
    const c = d.a;
    findConstantsIn(tu, f, statement, c);
  }
  if (d.op !== INSN) return;
  const p = patternsAt(tu.g.link.patterns, d.a);
  const end = d.c;
  for (let i = 0; i < end; i++) {
    const operand = tu.ir.nodes[tu.ir.extra[d.b + i]];
    if ((patternsHow(tu.g.link.patterns, p, p.results + i) & (H_NUMBER | H_OR_REGISTER)) === H_NUMBER && operand.op !== CONST) {
      const value: i64 | null = valueIn(tu, f, statement, tu.ir.extra[d.b + i]);
      if (value !== null) {
        const next = iconst(tu, operand.ty, value);
        const at = d.b + i;
        tu.ir.extra[at] = next;
      }
    }
  }
}

/** For operands that have to be numbers. */
export function findConstants(tu: Tu, f: FnIr): void {
  "use cold";
  const end = tu.ir.stmts.length;
  for (let i = 0; i < end; i++) {
    const s = tu.ir.stmts[i];
    if (!(s.op === S_NOP || s.op === S_LABEL || s.op === S_JMP || s.op === S_SCOPE)) findConstantsIn(tu, f, i, s.a);
  }
}

export function foldInstruction(tu: Tu, effects: u32, ty: u8, base: u32): u32 | null {
  const first = tu.args[base];
  const size = 1 << ((effects >>> SHIFT_OF_SIZE) & 7);
  const d = tu.ir.nodes[first];
  if ((effects & P_KEEPS_BITS) !== 0) {
    if (d.ty === ty) return first;
    if (hasEffects(tu, d, P_KEEPS_BITS)) return tuSameBits(tu, tu.ir.extra[d.b], ty);
  }
  const last = tu.ir.nodes[tu.args[tu.args.length - 1]];
  const number: usize | null = last.op === CONST ? last.b : null;
  const lanes = Math.max(0 + Math.trunc(sizeOf(d.ty) / size), 1);
  const isPart = (effects & MEANING) === MEANS_EXTRACT;
  if (isPart && ty >= F32 && number !== null && number % lanes === 0) return tuSameBits(tu, first, ty);
  if (d.op === LOAD && (d.fl & F_VOL) === 0 && (isPart || (ty < d.ty && (effects & MEANING) === 0))) {
    let at: usize;
    if (isPart) {
      if (number === null) return null;
      at = (number % lanes) * size;
    } else {
      at = 0;
    }
    const mt = ty === I32 ? VECTOR_UNSIGNED[log64(u64(size))] : ty;
    const address = addOff(tu, d.a, i64(at));
    const n = load(tu, mt, address, false);
    tu.ir.nodes[n] = tu.ir.nodes[n].withC(mt >= V128 ? d.c : 0);
    const known: Bytes | null = tuBytesOfConstant(tu, n);
    let x: u32;
    if (known !== null) {
      const it = kept(known);
      x = tuValueOfBytes(tu, mt, it);
    } else {
      x = n;
    }
    return x;
  }
  const x: Bytes | null = tuBytesOfConstant(tu, first);
  if (x === null) return null;
  const x2 = effects & MEANING;
  switch (x2) {
    case MEANS_SPLAT: {
      for (let item = size; item < 64; item++) {
        x[item] = x[item - size];
      }
      break;
    }
    case MEANS_FIRST: {
      x.fill(0, size, 64);
      break;
    }
    case MEANS_EXTRACT: {
      if (number === null) return null;
      const at = (number % lanes) * size;
      x.copyWithin(0, at, at + size);
      x.fill(0, size, 64);
      break;
    }
    case MEANS_INSERT:
    case MEANS_JOIN: {
      const x3: Bytes | null = tuBytesOfConstant(tu, tu.args[base + 1]);
      if (x3 === null) return null;
      let lane: usize;
      if ((effects & MEANING) === MEANS_JOIN) {
        lane = 1;
      } else {
        if (number === null) return null;
        lane = number % lanes;
      }
      x.set(x3.subarray(0, size), lane * size);
      break;
    }
  }
  return tuValueOfBytes(tu, ty, x);
}

export function hasEffects(tu: Tu, d: Node, effects: u32): boolean {
  return d.op === INSN && (patternsAt(tu.g.link.patterns, d.a).effects & effects) !== 0;
}

export function tuValueOfBytes(tu: Tu, mt: u8, bytes: Bytes): u32 {
  const bytes2 = bytes.subarray(0, sizeOf(mt));
  const low: Bytes = zeros(8);
  const bytes3 = bytes2;
  if (mt <= F64) {
    low.set(bytes3);
    const n = iconst(tu, I64, wrapI64(load64(low, 0)));
    return fromBits(tu, n, mt);
  }
  const first = bytes3[0];
  if ((first === 0 || first === 255) && bytes3.every(x => x === first)) {
    const all = ((first << 24) >> 24) >>> 0;
    return mk(tu, FCONST, mt, 16, 0, 0, all, all);
  }
  const at = linkString(tu.g.link, bytes3, u64(bytes3.length));
  const address = gaddr(tu, 0, i64(at));
  const n = load(tu, mt, address, false);
  tu.ir.nodes[n] = tu.ir.nodes[n].withFl(tu.ir.nodes[n].fl & (~F_TRAP & 255));
  tu.ir.nodes[n] = tu.ir.nodes[n].withC(ALIGNED);
  return n;
}

/** A node that may be used any number of times. */
export function tuRereadable(tu: Tu, n: u32): u32 {
  const d = tu.ir.nodes[n];
  const isCheap = (it: Tu, n2: u32): boolean => isSimple(it, n2) || it.ir.nodes[n2].op === FCONST;
  if (isCheap(tu, n) || (hasEffects(tu, d, P_KEEPS_BITS) && isCheap(tu, tu.ir.extra[d.b])) || tuBytesOfConstant(tu, n) !== null) return n;
  return stash(tu, n);
}

/** What there is more is undefined. */
export function tuSameBits(tu: Tu, n: u32, to: u8): u32 {
  const to2 = vtOf(to);
  const d = tu.ir.nodes[n];
  if (d.ty === to2) return n;
  if (d.ty === I32 && to2 === I64) return widen(tu, n, true);
  if (d.ty === I64 && to2 === I32) return trunc(tu, n);
  if (d.ty <= 5) {
    const n2 =
      d.op === LOAD && d.x === d.ty && (d.fl & F_VOL) === 0
        ? load(tu, d.ty + 2, d.a, false)
        : d.op === BITCAST
          ? d.a
          : fromBits(tu, n, d.ty + 2);
    return tuSameBits(tu, n2, to2);
  }
  if (to2 <= 5) {
    const n2 = tuSameBits(tu, n, to2 + 2);
    const d2 = tu.ir.nodes[n2];
    if (d2.op === LOAD && (d2.fl & F_VOL) === 0) return load(tu, to2, d2.a, false);
    const d3 = tu.ir.nodes[n2];
    if (d3.op === BITCAST) return d3.a;
    return rawBits(tu, n2);
  }
  const all: u32[] = [n];
  return tuInsn(tu, to2, "=tk ", all, 0, 1);
}

export function sourceOfSplat(tu: Tu, n: u32, mt: u8): u32 | null {
  const d = tu.ir.nodes[n];
  if (hasEffects(tu, d, P_KEEPS_BITS)) return sourceOfSplat(tu, tu.ir.extra[d.b], mt);
  if (d.op !== INSN) return null;
  const effects = patternsAt(tu.g.link.patterns, d.a).effects;
  const source = tu.ir.extra[d.b];
  return (effects & MEANING) === MEANS_SPLAT && 1 << ((effects >>> SHIFT_OF_SIZE) & 7) === sizeOf(mt) && tu.ir.nodes[source].ty === vtOf(mt)
    ? source
    : null;
}

/** No more than 16 bytes, of scalars of one type. What is missing is zero. */
export function registerFrom(tu: Tu, size: u32, mt: u8, values: u32[], valuesFrom: usize, valuesTo: usize): u32 {
  const ty = inRegister(size);
  const each = sizeOf(mt);
  const bytes: Bytes = zeros(16);
  const unknown_: Gc<usize[]> = [];
  const count = valuesTo - valuesFrom;
  for (let i = 0; i < count; i++) {
    const n = values[valuesFrom + i];
    const known: Bytes | null = tuBytesOfConstant(tu, n);
    if (known !== null) {
      bytes.set(known.subarray(0, each), i * each);
    } else {
      unknown_.push(i);
    }
  }
  const first = tu.ir.nodes[values[valuesFrom]];
  const isFull = unknown_.length * each === size;
  const isFirst = (given: u32): boolean => {
    const d = tu.ir.nodes[given];
    return isSimple(tu, given) && d.op === first.op && d.a === first.a && d.b === first.b && d.c === first.c;
  };
  if (isFull && allFrom(valuesFrom, valuesTo, i => isFirst(values[i]))) return splat(registers(tu), ty, mt, values[valuesFrom]);
  let x: u32;
  if (isFull) {
    remove(unknown_, 0);
    x = tuSameBits(tu, values[valuesFrom], ty);
  } else if (isSame(bytes, zeros(16)) && unknown_.length > 0 && unknown_[0] === 0 && each >= 4) {
    remove(unknown_, 0);
    x = withZeros(registers(tu), ty, mt, values[valuesFrom]);
  } else {
    x = tuValueOfBytes(tu, ty, bytes);
  }
  let n: u32 = x;
  for (const item of unknown_) {
    n = withLane(registers(tu), n, mt, item >>> 0, values[valuesFrom + item]);
  }
  return n;
}

/** The part with this number, of those that have this type. */
export function lane(tu: Tu, n: u32, mt: u8, i: u32): u32 {
  const ty = tu.ir.nodes[n].ty;
  if (ty > I64 || mt > F64) return lanesLane(registers(tu), n, mt, i);
  const shift = iconst(tu, I32, i64(i * sizeOf(mt) * 8));
  const n2 = bin(tu, IR_SHR, ty, n, shift);
  return fromBits(tu, n2, mt);
}

/** The same few bytes over and over. */
export function lanesRepeated(self: DynRegisters, ty: u8, unit: Bytes): u32 {
  const all = new Buf();
  for (let i = 0; i < 64; i++) {
    all.push(unit[i % unit.length]);
  }
  const bytes: Bytes = all.bytes();
  return self.valueOfBytes(ty, bytes);
}

/** The part with this number, of those that have this type. */
export function lanesLane(self: DynRegisters, n: u32, mt: u8, i: u32): u32 {
  const ty = self.typeOf(n);
  const size = sizeOf(mt);
  if (i === 0) {
    const n2 = self.sameBits(n, mt);
    if (mt < I32) return self.ext(mt, n2);
    return n2;
  }
  if (ty > V128 && (mt < V128 || self.arch() === Arch.Arm64)) {
    const n2 = lanesLane(self, n, V128, 0 + Math.trunc((i * size) / 16));
    return lanesLane(self, n2, mt, i % (0 + Math.trunc(16 / size)));
  }
  const x = self.arch();
  const description =
    x === Arch.X64 && (mt === I8 || mt === U8)
      ? "=rieb ~pextrb %2,%x1,%k0"
      : x === Arch.X64 && (mt === I16 || mt === U16)
        ? "=riew ~pextrw %2,%x1,%k0"
        : x === Arch.X64 && mt === I32
          ? "=ried ~pextrd %2,%x1,%k0"
          : x === Arch.X64 && mt === I64
            ? "=rieq ~pextrq %2,%x1,%q0"
            : x === Arch.X64 && mt === F32
              ? "=ried ~pshufd %2,%1,%0"
              : x === Arch.X64 && mt === F64
                ? "=rieq ~pshufd $238,%1,%0"
                : x === Arch.X64 && mt === V128 && ty === V256
                  ? "=riex vextractf128 %2,%1,%0"
                  : x === Arch.X64 && mt === V128
                    ? "=riex vextractf32x4 %2,%1,%0"
                    : x === Arch.X64
                      ? "=riey vextractf64x4 %2,%1,%0"
                      : mt === I8 || mt === U8
                        ? "=rieb umov %w0,%1.b[%2]"
                        : mt === I16 || mt === U16
                          ? "=riew umov %w0,%1.h[%2]"
                          : mt === I32
                            ? "=ried umov %w0,%1.s[%2]"
                            : mt === I64
                              ? "=rieq umov %x0,%1.d[%2]"
                              : mt === F32
                                ? "=ried mov %s0,%1.s[%2]"
                                : "=rieq mov %d0,%1.d[%2]";
  const i2 = self.number(i64(i));
  const n2 = self.insn(vtOf(mt), description, [n, i2]);
  if (mt < I32) return self.ext(mt, n2);
  return n2;
}

/** If the register is wider than 128 bits and the part is narrower, `n` is read twice. */
export function withLane(self: DynRegisters, n: u32, mt: u8, i: u32, new_: u32): u32 {
  const ty = self.typeOf(n);
  const size = sizeOf(mt);
  if (ty > V128 && mt < V128) {
    const part = lanesLane(self, n, V128, 0 + Math.trunc((i * size) / 16));
    const part2 = withLane(self, part, mt, i % (0 + Math.trunc(16 / size)), new_);
    return withLane(self, n, V128, 0 + Math.trunc((i * size) / 16), part2);
  }
  const x = self.arch();
  const description =
    x === Arch.X64 && (mt === I8 || mt === U8)
      ? "=0oipb ~pinsrb %3,%k2,[%1,]%0"
      : x === Arch.X64 && (mt === I16 || mt === U16)
        ? "=0oipw ~pinsrw %3,%k2,[%1,]%0"
        : x === Arch.X64 && mt === I32
          ? "=0oipd ~pinsrd %3,%2,[%1,]%0"
          : x === Arch.X64 && mt === I64
            ? "=0oipq ~pinsrq %3,%2,[%1,]%0"
            : x === Arch.X64 && mt === F32
              ? "=0oipd ~insertps $%c3<<4,%2,[%1,]%0"
              : x === Arch.X64 && mt === F64 && i === 0
                ? "=0Oipq ~movlps %2,[%1,]%0|~movsd %2,[%1,]%0"
                : x === Arch.X64 && mt === F64
                  ? "=0Oipq ~movhps %2,[%1,]%0|~movlhps %2,[%1,]%0"
                  : x === Arch.X64 && mt === V128 && ty === V256
                    ? "=roipx vinsertf128 %3,%2,%1,%0"
                    : x === Arch.X64 && mt === V128
                      ? "=roipx vinsertf32x4 %3,%2,%1,%0"
                      : x === Arch.X64
                        ? "=roipy vinsertf64x4 %3,%2,%1,%0"
                        : mt === I8 || mt === U8
                          ? "=tripb mov %0.b[%3],%w2"
                          : mt === I16 || mt === U16
                            ? "=tripw mov %0.h[%3],%w2"
                            : mt === I32
                              ? "=tripd mov %0.s[%3],%w2"
                              : mt === I64
                                ? "=tripq mov %0.d[%3],%x2"
                                : mt === F32
                                  ? "=tRipd mov %0.s[%3],%2.s[0]"
                                  : "=tRipq mov %0.d[%3],%2.d[0]";
  const i2 = self.number(i64(i));
  return self.insn(ty, description, [n, new_, i2]);
}

/** Of two halves, each of so many bytes. */
export function join(self: DynRegisters, low: u32, high: u32, size: u32): u32 {
  const ty = inRegister(size * 2);
  if (self.typeOf(high) === I64) {
    const low2 = self.sameBits(low, ty);
    return withLane(self, low2, I64, 1, high);
  }
  const x = self.arch();
  const description =
    x === Arch.X64 && size === 1
      ? "=0rjb ~punpcklbw %2,[%1,]%0"
      : x === Arch.X64 && size === 2
        ? "=0rjw ~punpcklwd %2,[%1,]%0"
        : x === Arch.X64 && size === 4
          ? "=0Ojd ~insertps $16,%2,[%1,]%0|~unpcklps %2,[%1,]%0"
          : x === Arch.X64 && size === 8
            ? "=0Ojq ~movhps %2,[%1,]%0|~movlhps %2,[%1,]%0"
            : x === Arch.X64 && size === 16
              ? "=rojx vinsertf128 $1,%2,%t1,%0"
              : x === Arch.X64
                ? "=rojy vinsertf64x4 $1,%2,%g1,%0"
                : size === 1
                  ? "=rrjb zip1 %0.8b,%1.8b,%2.8b"
                  : size === 2
                    ? "=rrjw zip1 %0.4h,%1.4h,%2.4h"
                    : size === 4
                      ? "=rrjd zip1 %0.2s,%1.2s,%2.2s"
                      : "=rrjq zip1 %0.2d,%1.2d,%2.2d";
  return self.insn(ty, description, [low, high]);
}

/** A scalar in every lane. */
export function splat(self: DynRegisters, ty: u8, mt: u8, scalar: u32): u32 {
  if (sizeOf(mt) === sizeOf(ty)) return self.sameBits(scalar, ty);
  const x = self.arch();
  if (x === Arch.X64) return splatOnX64(self, ty, mt, scalar);
  const letter = lanesLetterFor(sizeOf(mt));
  const lanes2 = lanes(ty, sizeOf(mt));
  const text = `=rs${utf8Of(letter)} dup %0.${lanes2},${SPLAT_TABLE[mt]}`;
  return self.insn(ty, text, [scalar]);
}

/** A scalar of four or eight bytes in the first lane. */
export function withZeros(self: DynRegisters, ty: u8, mt: u8, scalar: u32): u32 {
  if (mt === F32 && self.isLoad(scalar)) {
    const bits = self.sameBits(scalar, I32);
    return withZeros(self, ty, I32, bits);
  }
  const x = self.arch();
  const description =
    x === Arch.X64 && mt === I32
      ? "=ofd ~movd %1,%x0"
      : x === Arch.X64 && mt === F32
        ? "=0fd ~insertps $14,%1,[%1,]%0"
        : x === Arch.X64
          ? "=ofq ~movq %1,%x0"
          : mt === I32
            ? "=rfd fmov %s0,%w1"
            : mt === I64
              ? "=rfq fmov %d0,%x1"
              : mt === F32
                ? "=rfd fmov %s0,%s1"
                : "=rfq fmov %d0,%d1";
  return self.insn(ty, description, [scalar]);
}

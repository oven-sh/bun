// Made by tools/from-rust/cc.sh.
import { bitOf, bitsOf, bitsOf32, i64, int, rawEquals, rawOf, rawOf32, u64, wrapI64, wrapU64 } from "dough";
import { append, truncate } from "../rust/core.ts";
import { ctz32 } from "../rust/numbers.ts";
import { Wide } from "../rust/wide.ts";
import { at3, lastPositionFrom, with3 } from "../rust/lists.ts";
import { absDiff, divCeil, isPowerOfTwo, log32 } from "../rust/integers.ts";
import { ABI_X87, AGG, AND, ASM, ATOMIC, BITCAST, CALL, CALL_DIRECT, CALL_MULTI, CMP, CMPXCHG, COPY } from "./constants.ts";
import {
  F32,
  F64,
  F80,
  FCONST,
  FENCE,
  FRAMEADDR,
  F_SIDE,
  F_VOL,
  HAS_CODE,
  I16,
  I32,
  I64,
  I8,
  INSN,
  IR_COMMA,
  IR_OPAQUE,
  IR_SHL,
  IR_SHR,
  LADDR,
  LOAD,
} from "./constants-2.ts";
import { OR, POSTSET, RMW, SELECT, SETVAR, SPSAVE, STORE } from "./constants-3.ts";
import { TRAP, V128, V_ADDR, ZERO } from "./constants-4.ts";
import { SroaPiece } from "./records-6.ts";
import { Tu } from "./records-7.ts";
import { MT_SIZE } from "./tables.ts";
import { SROA_UNSIGNED } from "./tables-2.ts";
import { join, lane, withLane } from "./vector-lanes.ts";
import { newVar } from "./stmt.ts";
import { nodeImm } from "./ir.ts";
import { registers } from "./vector.ts";
import { abiParts } from "./abi.ts";
import { comma, fconst, fval, iconst, isConst, setVar, un, varNode } from "./expr.ts";
import { bin, isSimple } from "./expr-2.ts";
import { trunc, tuExt, widen } from "./expr-3.ts";

export function bits(a: u32, b: u32): Wide {
  if (a >= b) return new Wide(0n, 0n);
  return new Wide(0xffffffffffffffffn, 0xffffffffffffffffn).shr(128 - (b - a)).shl(a);
}

export function cutOf(tu: Tu, n: u32): [u32, u32] | null {
  "use inline";
  const d = tu.ir.nodes[n];
  return d.op === LADDR && tu.ir.vars[d.a].addrs !== 0 ? [tu.ir.vars[d.a].addrs - 1, d.b] : null;
}

export function touch(tu: Tu, c: u32, off: u32, size: u32, mt: u8): void {
  const whole = tu.ir.vars[tu.cuts[c].var_].size;
  const cut = tu.cuts[c];
  if (off > whole || size > whole - off) {
    cut.bad = true;
    return;
  }
  cut.isAskew ||= mt !== AGG && !(off % size === 0);
  if (ctz32((off | size) >>> 0) < cut.shift) {
    cut.bad = true;
    return;
  }
  const off2 = off >>> cut.shift;
  const size2 = size >>> cut.shift;
  cut.edges = cut.edges.or(new Wide(1n, 0n).shl(off2).or(new Wide(1n, 0n).shl(off2 + size2)));
  if (mt >= V128 && mt < AGG) {
    const at = mt - V128;
    cut.vectors = with3(cut.vectors, at, at3(cut.vectors, at).or(new Wide(1n, 0n).shl(off2)));
    return;
  }
  if (mt !== AGG) {
    cut.inner = cut.inner.or(bits(off2 + 1, off2 + size2));
    const isFirst2 = mt >= F32;
    if (isFirst2) {
      cut.floats = (isFirst2 ? cut.floats : cut.ints).or(new Wide(1n, 0n).shl(off2));
    } else {
      cut.ints = (isFirst2 ? cut.floats : cut.ints).or(new Wide(1n, 0n).shl(off2));
    }
    cut.signed = cut.signed.or(new Wide(u64(bitOf(mt === I8 || mt === I16)), 0n).shl(off2));
    cut.bad ||= mt === F80;
    return;
  }
}

export function touchByRegister(tu: Tu, c: u32, off: u32, mt: u8): void {
  touch(tu, c, off, MT_SIZE[mt], mt);
  tu.cuts[c].brought = Math.min(tu.cuts[c].brought, mt);
  tu.cuts[c].halves = tu.cuts[c].halves.or(new Wide(u64(bitOf(mt === F32)), 0n).shl(off & 127));
}

export function surveyCuts(tu: Tu, n: u32): void {
  const d = tu.ir.nodes[n];
  let skip: [u32, u32] = [0, 0];
  matched: {
    switch (d.op) {
      case LADDR: {
        const x: [u32, u32] | null = cutOf(tu, n);
        if (x !== null) {
          const c = x[0];
          tu.cuts[c].bad = true;
        }
        return;
      }
      case LOAD:
      case STORE:
      case RMW: {
        const x: [u32, u32] | null = cutOf(tu, d.a);
        if (x !== null) {
          const c = x[0];
          const off = x[1];
          touch(tu, c, off, MT_SIZE[d.x], d.x);
          tu.cuts[c].bad ||= d.op !== RMW && (d.fl & F_VOL) !== 0;
          skip = [d.a, skip[1]];
        }
        break matched;
      }
      case COPY:
      case ZERO: {
        const to: [u32, u32] | null = cutOf(tu, d.a);
        const from: [u32, u32] | null = d.op === COPY ? cutOf(tu, d.b) : null;
        if (to !== null) {
          const c = to[0];
          const off = to[1];
          touch(tu, c, off, d.c, AGG);
          skip = [d.a, skip[1]];
        }
        if (from !== null) {
          const c = from[0];
          const off = from[1];
          touch(tu, c, off, d.c, AGG);
          tu.cuts[c].copied = true;
          tu.cuts[c].bad ||= to !== null && to[0] === c;
          skip = [skip[0], d.b];
          if (to !== null) {
            const other = to[0];
            const at = to[1];
            const both2: [[u32, u32, u32, u32, u32], [u32, u32, u32, u32, u32]] = [
              [c, off, other, at, d.c],
              [other, at, c, off, d.c],
            ];
            append(tu.copiesBetweenCuts, [both2[0], both2[1]]);
          }
        }
        break matched;
      }
      case CALL: {
        if ((d.x & CALL_MULTI) !== 0) {
          const abi = tu.ir.extra[d.b + 3] & 255;
          const c = tu.ir.vars[tu.ir.extra[d.b + 2]].addrs;
          if (c !== 0) {
            let holds = abi >= ABI_X87;
            if (!holds) {
              const all = abiParts(abi);
              holds = all.length > 2;
            }
            tu.cuts[c - 1].bad ||= holds;
            const all = abiParts(abi);
            for (const item of all) {
              const off = item[0];
              const mt = item[1];
              touchByRegister(tu, c - 1, off, mt);
            }
          }
          break matched;
        }
        break;
      }
    }
  }
  matched2: {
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
        break matched2;
      }
      case SETVAR:
      case POSTSET: {
        const c = d.b;
        if (c !== skip[0] && c !== skip[1]) surveyCuts(tu, c);
        break matched2;
      }
      case CALL: {
        const from = bitOf((d.x & CALL_DIRECT) !== 0);
        const end = d.c + 1;
        for (let i = from; i < end; i++) {
          const c = i === 0 ? d.a : tu.ir.extra[d.b + 2 + i * 2];
          if (c !== skip[0] && c !== skip[1]) surveyCuts(tu, c);
        }
        break matched2;
      }
      case ASM: {
        if (d.x === HAS_CODE) {
          const end = d.c + 1;
          for (let i = 1; i < end; i++) {
            const c = tu.ir.extra[d.b + i];
            if (c !== skip[0] && c !== skip[1]) surveyCuts(tu, c);
          }
          break matched2;
        }
        break;
      }
      case INSN: {
        const end = d.c;
        for (let i = 0; i < end; i++) {
          const c = tu.ir.extra[d.b + i];
          if (c !== skip[0] && c !== skip[1]) surveyCuts(tu, c);
        }
        break matched2;
      }
      case SELECT:
      case CMPXCHG: {
        const all: u32[] = [d.a, d.b, d.c];
        for (const c of all) {
          if (c !== skip[0] && c !== skip[1]) surveyCuts(tu, c);
        }
        break matched2;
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
          if (c !== skip[0] && c !== skip[1]) surveyCuts(tu, c);
        }
        break matched2;
      }
    }
    const c = d.a;
    if (c !== skip[0] && c !== skip[1]) surveyCuts(tu, c);
  }
}

/** What is only passed on is cut like where it comes from or goes to. */
export function spreadVectors(tu: Tu): void {
  const old = tu.copiesBetweenCuts;
  tu.copiesBetweenCuts = [];
  const all: Gc<[u32, u32, u32, u32, u32][]> = [];
  for (const item of old) {
    all.push(item);
  }
  for (let i = old.length - 1; i >= 0; i--) {
    all.push(old[i]);
  }
  const all2 = all;
  for (const item of all2) {
    const from = item[0];
    const off = item[1];
    const to = item[2];
    const at = item[3];
    const size = item[4];
    const known = tu.cuts[from].copy();
    const other = tu.cuts[to].copy();
    const x = new Wide(0n, 0n);
    if (
      (known.vectors[0].equals(x) && known.vectors[1].equals(x) && known.vectors[2].equals(x)) ||
      known.bad ||
      other.bad ||
      ((off | at) >>> 0) % 16 !== 0
    )
      continue;
    for (let i = 0; i < size; i += 16) {
      const starts = (it: Wide): boolean =>
        !it
          .shr((off + i) >>> known.shift)
          .and(new Wide(1n, 0n))
          .isZero();
      const all3: Wide[] = [known.vectors[0], known.vectors[1], known.vectors[2]];
      const widest: usize | null = lastPositionFrom(0, 3, i2 => starts(all3[i2]));
      if (widest === null) continue;
      const mt = V128 + (widest & 255);
      const bytes = (16 << widest) >>> 0;
      const range = bits((at + i) >>> other.shift, (at + i + bytes) >>> other.shift);
      if (
        i + bytes <= size &&
        (at + i) % bytes === 0 &&
        other.brought >= mt &&
        !other.isAskew &&
        other.floats.or(other.ints).and(range).isZero()
      )
        touch(tu, to, at + i, bytes, mt);
    }
  }
}

export function plan(tu: Tu, c: u32): void {
  const cut = tu.cuts[c].copy();
  const v = tu.ir.vars[cut.var_].copy();
  tu.cuts[c].first = tu.pieces.length;
  if (v.mt !== AGG) {
    tu.cuts[c].bad ||= v.mt >= 9 ? cut.isAskew : !cut.edges.and(bits(1, v.size)).isZero();
    tu.pieces.push(new SroaPiece(cut.var_, 0, cut.var_));
  }
  let at: u32 = v.mt === AGG ? 0 : v.size;
  const all: Wide[] = [cut.vectors[0], cut.vectors[1], cut.vectors[2]];
  const widest: usize | null = lastPositionFrom(0, 3, i => !all[i].isZero());
  if (widest !== null && (cut.isAskew || cut.brought < V128 + (widest & 255))) {
    tu.cuts[c].bad = true;
    at = v.size;
  }
  while (at < v.size) {
    const starts = (it: Wide): boolean =>
      !it
        .shr(at >>> cut.shift)
        .and(new Wide(1n, 0n))
        .isZero();
    const all2: Wide[] = [cut.vectors[0], cut.vectors[1], cut.vectors[2]];
    const widest2: usize | null = lastPositionFrom(0, 3, i => starts(all2[i]));
    if (widest2 !== null || cut.shift !== 0) {
      const mt = V128 + ((widest2 ?? 0) & 255);
      const size = MT_SIZE[mt];
      if (widest2 !== null || cut.copied) {
        const var_ = newVar(tu, mt, size, 16);
        tu.ir.vars[var_].scope = v.scope;
        const of = cut.var_;
        const off = at;
        tu.pieces.push(new SroaPiece(of, off, var_));
      }
      at += size;
      continue;
    }
    const cellEnd = Math.min(((at | 7) >>> 0) + 1, v.size);
    const stays =
      ((v.numbers >>> (0 + Math.trunc(at / 8))) & 1) === 0 && cellEnd - at === 8 && !cut.edges.and(bits(at + 1, cellEnd)).isZero();
    const mixed =
      stays ||
      !cut.edges
        .and(cut.inner)
        .and(bits((at & 0xfffffff8) >>> 0, cellEnd))
        .isZero();
    let end: u32 = mixed
      ? cellEnd
      : cut.edges
          .and(bits(at + 1, cellEnd))
          .or(new Wide(1n, 0n).shl(cellEnd))
          .trailingZeros();
    const accessed = mixed || !cut.floats.or(cut.ints).shr(at).and(new Wide(1n, 0n)).isZero();
    if (!accessed) end = at + ((1 << Math.min(log32(end - at), ctz32((at | 8) >>> 0))) >>> 0);
    const size = end - at;
    if (
      !cut.inner.shr(cellEnd).and(new Wide(1n, 0n)).isZero() ||
      !isPowerOfTwo(size) ||
      (mixed && !cut.halves.and(bits((at & 0xfffffff8) >>> 0, cellEnd)).isZero())
    ) {
      tu.cuts[c].bad = true;
      break;
    }
    if (accessed || cut.copied) {
      const mt =
        !mixed && !cut.floats.shr(at).and(new Wide(1n, 0n)).isZero() && cut.ints.shr(at).and(new Wide(1n, 0n)).isZero()
          ? size === 4
            ? F32
            : F64
          : SROA_UNSIGNED[size] - bitOf(size <= 2 && !cut.signed.shr(at).and(new Wide(1n, 0n)).isZero());
      const var_ = newVar(tu, mt, size, size);
      tu.ir.vars[var_].scope = v.scope;
      tu.pieces.push(new SroaPiece(cut.var_, at, var_));
    }
    at = end;
  }
  if (tu.cuts[c].bad) {
    truncate(tu.pieces, tu.cuts[c].first);
    tu.ir.vars[cut.var_].addrs = 0;
    return;
  }
  tu.cuts[c].count = tu.pieces.length - tu.cuts[c].first;
  tu.ir.vars[cut.var_].fl &= ~V_ADDR & 255;
}

/** The bits of a value, in an integer of 32 or 64 bits. */
export function rawBits(tu: Tu, n: u32): u32 {
  const ty = tu.ir.nodes[n].ty;
  if (ty <= I64) return n;
  if (tu.ir.nodes[n].op === FCONST) {
    const v: raw64 = fval(tu, n);
    if (ty === F32) return iconst(tu, I32, i64(bitsOf32(Math.fround(v))));
    return iconst(tu, I64, wrapI64(bitsOf(v)));
  }
  return un(tu, BITCAST, ty - 2, 0, n);
}

/** The lower bits of an integer as a value of a type. */
export function fromBits(tu: Tu, n: u32, mt: u8): u32 {
  const want = MT_SIZE[mt] === 8 ? I64 : I32;
  const n2 = tu.ir.nodes[n].ty === want ? n : trunc(tu, n);
  if (mt < I32) return tuExt(tu, mt, n2);
  if (mt <= I64) return n2;
  if (isConst(tu, n2)) {
    const v: i64 = nodeImm(tu.ir.nodes[n2]);
    let holds = mt === F32;
    if (holds) {
      const x = +rawOf32(int(v & 0xffffffffn));
      holds = !rawEquals(x, x);
    }
    if (holds) return un(tu, BITCAST, mt, 0, n2);
    return fconst(tu, mt, mt === F32 ? +rawOf32(int(v & 0xffffffffn)) : rawOf(wrapU64(v)));
  }
  return un(tu, BITCAST, mt, 0, n2);
}

export function wideBits(tu: Tu, n: u32, size: u32): u32 {
  const n2 = rawBits(tu, n);
  if (size === 8) return n2;
  const n3 = size < 4 ? tuExt(tu, SROA_UNSIGNED[size], n2) : n2;
  return widen(tu, n3, true);
}

export function read(tu: Tu, c: u32, off: u32, mt: u8): u32 {
  const size = MT_SIZE[mt];
  const cut = tu.cuts[c].copy();
  let sum: u32 = 0;
  const end = cut.first + cut.count;
  for (let i = cut.first; i < end; i++) {
    const p = tu.pieces[i];
    const v = tu.ir.vars[p.var_].copy();
    if (p.off >= off + size || p.off + v.size <= off) continue;
    if (mt >= V128 && (p.off > off || v.size < size || !((off - p.off) % size === 0))) break;
    const n = varNode(tu, p.var_);
    if (v.mt >= V128 && v.mt !== mt && p.off <= off && (off - p.off) % size === 0)
      return lane(tu, n, mt, 0 + Math.trunc((off - p.off) / size));
    if (v.mt >= V128 && v.mt !== mt) {
      const first = Math.max(off, p.off);
      const end2 = Math.min(off + size, p.off + v.size);
      const from = 0 + Math.trunc((first - p.off) / 8);
      const end3 = divCeil(end2 - p.off, 8);
      for (let cell = from; cell < end3; cell++) {
        const n2 = lane(tu, n, I64, cell);
        sum = addBits(tu, sum, n2, p.off + cell * 8, off);
      }
      continue;
    }
    if (p.off === off && v.size === size) {
      if (v.mt === mt) return n;
      const n2 = rawBits(tu, n);
      return fromBits(tu, n2, mt);
    }
    let n2: u32 = wideBits(tu, n, v.size);
    if (v.size < 8 && p.off + v.size < off + size) {
      const mask = iconst(tu, I64, wrapI64(1n << i64(v.size * 8)) - 1n);
      n2 = bin(tu, AND, I64, n2, mask);
    }
    sum = addBits(tu, sum, n2, p.off, off);
  }
  if (mt >= V128) {
    const half = mt === V128 ? I64 : mt - 1;
    const low = read(tu, c, off, half);
    const high = read(tu, c, off + (0 + Math.trunc(size / 2)), half);
    return join(registers(tu), low, high, 0 + Math.trunc(size / 2));
  }
  if (sum === 0) sum = iconst(tu, I64, 0n);
  return fromBits(tu, sum, mt);
}

/** `n` has the bytes from `at` on, and `sum` those from `off` on. */
export function addBits(tu: Tu, sum: u32, n: u32, at: u32, off: u32): u32 {
  const s = iconst(tu, I32, i64(absDiff(off, at)) * 8n);
  const n2 = bin(tu, at < off ? IR_SHR : IR_SHL, I64, n, s);
  if (sum === 0) return n2;
  return bin(tu, OR, I64, sum, n2);
}

/** The bytes lie within one piece. */
export function write(tu: Tu, c: u32, off: u32, mt: u8, val: u32): u32 {
  const size = MT_SIZE[mt];
  const cut = tu.cuts[c].copy();
  const from = cut.first;
  const to = from + cut.count;
  let found: SroaPiece | null = null;
  for (let i = from; i < to; i++) {
    const item = tu.pieces[i];
    if (item.off <= off && off < item.off + tu.ir.vars[item.var_].size) {
      found = item;
      break;
    }
  }
  if (found === null) return val;
  const v = tu.ir.vars[found.var_].copy();
  if (v.size === size) {
    if (v.mt === mt) {
      const val2 = mt < I32 ? tuExt(tu, mt, val) : val;
      return setVar(tu, found.var_, val2);
    }
    const n = rawBits(tu, val);
    const n2 = fromBits(tu, n, v.mt);
    const n3 = setVar(tu, found.var_, n2);
    const n4 = rawBits(tu, n3);
    return fromBits(tu, n4, mt);
  }
  if (v.mt >= V128) {
    let first: u32 = 0;
    let val2: u32 = val;
    if ((tu.ir.nodes[val2].fl & F_SIDE) !== 0) {
      const ty = tu.ir.nodes[val2].ty;
      const t = newVar(tu, ty, Math.max(size, 8), 8);
      const next = setVar(tu, t, val2);
      const next2 = varNode(tu, t);
      first = next;
      val2 = next2;
    }
    const old = varNode(tu, found.var_);
    const n = withLane(registers(tu), old, mt, 0 + Math.trunc((off - found.off) / size), val2);
    const n2 = setVar(tu, found.var_, n);
    const back = read(tu, c, off, mt);
    const n3 = comma(tu, n2, back);
    return comma(tu, first, n3);
  }
  const shift = (off - found.off) * 8;
  const new_ = wideBits(tu, val, size);
  const old = varNode(tu, found.var_);
  const old2 = wideBits(tu, old, v.size);
  const s = iconst(tu, I32, i64(shift));
  const keep = iconst(tu, I64, wrapI64(wrapU64(~wrapU64((wrapU64(1n << u64(size * 8)) - 1n) << u64(shift)))));
  const new2 = bin(tu, IR_SHL, I64, new_, s);
  const old3 = bin(tu, AND, I64, old2, keep);
  const n = bin(tu, OR, I64, old3, new2);
  const n2 = fromBits(tu, n, v.mt);
  const n3 = setVar(tu, found.var_, n2);
  const back = read(tu, c, off, mt);
  return comma(tu, n3, back);
}

/** Calls `f` with the place and the type of each part of a range of bytes. */
export function parts(tu: Tu, c: u32, off: u32, size: u32, f: (a: Tu, b: u32, c: u8) => u32): u32 {
  const cut = tu.cuts[c].copy();
  let all: u32 = 0;
  const end = cut.first + cut.count;
  for (let i = cut.first; i < end; i++) {
    const p = tu.pieces[i];
    const v = tu.ir.vars[p.var_].copy();
    const at = Math.max(p.off, off);
    const end2 = Math.min(p.off + v.size, off + size);
    let at6: u32 = at;
    while (at6 < end2) {
      let n: u32 = (1 << log32(end2 - at6)) >>> 0;
      if (v.mt >= V128) n = Math.min(n, (1 << ctz32(((at6 - p.off) | v.size) >>> 0)) >>> 0);
      const s = f(tu, at6, n === v.size ? v.mt : n > 8 ? V128 + ((0 + Math.trunc(n / 32)) & 255) : SROA_UNSIGNED[n]);
      all = comma(tu, all, s);
      at6 += n;
    }
  }
  return all;
}

export function reusable(tu: Tu, n: u32): [u32, u32] {
  if (isSimple(tu, n)) return [0, n];
  const t = newVar(tu, I64, 8, 8);
  return [setVar(tu, t, n), varNode(tu, t)];
}

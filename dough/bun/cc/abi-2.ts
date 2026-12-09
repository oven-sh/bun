// Made by tools/from-rust/cc.sh.
import { i64, int, u64, wrapI64, wrapU64 } from "dough";
import { unreachable } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { twoBytes } from "../rust/buf.ts";
import { at3, with3 } from "../rust/lists.ts";
import { minU64 } from "../rust/integers.ts";
import {
  ABI_FLOATS,
  ABI_HALVES,
  ABI_KNOWN,
  ABI_MEM,
  ADD,
  AGG,
  AND,
  A_OFFSET,
  CL_INT,
  CL_NONE,
  CL_SSE,
  C_A,
  C_GE,
  C_GT,
} from "./constants.ts";
import { F32, F80, FRAMEADDR, I32, I64, KARRAY, KSTRUCT, KVECTOR, KVLA } from "./constants-2.ts";
import { SWIFT } from "./constants-3.ts";
import { S_BRT, TF_HAS_POINTERS, T_CHAR, T_INT, T_U128, T_UINT, U16, V256, V512, X_TEMP } from "./constants-4.ts";
import { Convention, Ex, Floats } from "./records-2.ts";
import { PassedKind, Places } from "./records-5.ts";
import type { Passed } from "./records-5.ts";
import { Tu, TypesMember } from "./records-7.ts";
import { BYTES_FP__OFFSET, BYTES_GP__OFFSET } from "./literals.ts";
import {
  BYTES_OVERFLOW__ARG__AREA,
  BYTES_REG__SAVE__AREA,
  BYTES___GR__OFFS,
  BYTES___GR__TOP,
  BYTES___STACK,
  BYTES___VR__OFFS,
  BYTES___VR__TOP,
} from "./literals-2.ts";
import { MT_SIZE } from "./tables.ts";
import { errAboutEx } from "./checks.ts";
import { internStr } from "./lex-2.ts";
import { exprScope, jmp, label, newVar, place, stmt, temp, tuEval } from "./stmt.ts";
import { alignUp } from "./util.ts";
import { abiParts, classify, isSoleDouble, placesRoom, placesTakesVectorsForIntegers, typeInCalls } from "./abi.ts";
import { partsForSwift } from "./more.ts";
import { addOff, iconst, laddr, load, memx, mk, setVar, store, varNode } from "./expr.ts";
import { addressOfTemp, bin, cmp, rv, stash, tempAgg } from "./expr-2.ts";
import { widen } from "./expr-3.ts";
import { arm } from "./expr-4.ts";
import { isWide, newType, ptrTo, requireObjectType } from "./types.ts";

/** Though it is a value, which comes back in a register. */
export function isValueByReference(tu: Tu, ty: u32): boolean {
  const t = tu.types[ty >>> 2];
  return (
    tu.convention === Convention.WindowsX64 && (t.mt === F80 || (t.kind === KVECTOR && t.mt > I64 && t.size > tu.types[t.base >>> 2].size))
  );
}

/** On the stack. An aggregate has been classified. */
export function alignmentOfArgument(tu: Tu, ty: u32): u32 {
  const t = tu.types[ty >>> 2];
  let counts: u32;
  if (tu.convention === Convention.Aapcs && t.mt === AGG) {
    counts = t.alignOfMembers;
  } else if (tu.convention === Convention.Aapcs) {
    counts = int(t.size & 0xffffffffn);
  } else {
    let holds = tu.convention !== Convention.SystemV;
    if (holds) {
      const x = t.abi & (~ABI_KNOWN & 255);
      holds = x >= ABI_FLOATS && x < ABI_MEM;
    }
    if (holds) {
      const all = abiParts(t.abi & (~ABI_KNOWN & 255));
      let sum: u32 = 8;
      for (const item of all) {
        sum = MT_SIZE[item[1]];
      }
      counts = sum;
    } else {
      counts = t.align;
    }
  }
  const most = tu.convention === Convention.SystemV ? 0xffffffff : 16;
  return Math.min(Math.max(counts, 8), most);
}

/** Where floating point numbers go like integers. */
export function classifyBySize(tu: Tu, ty: u32): u8 {
  const x = classify(tu, ty);
  const x2: i64 = tu.types[ty >>> 2].size;
  if (x === CL_NONE) return CL_NONE;
  if (x === ABI_MEM || x2 >= 17n) return ABI_MEM;
  if (x2 >= 9n) return CL_INT | (CL_INT << 2);
  return CL_INT;
}

export function pass(tu: Tu, p: Places, ty: u32): Passed {
  if (p.how === SWIFT && !isWide(tu, ty)) {
    const x: Gc<[u32, u8][]> | null = partsForSwift(tu, ty);
    return x !== null ? { kind: PassedKind.InParts, value: x } : { kind: PassedKind.ByReference };
  }
  const x = p.floats;
  const abi = x === Floats.LikeIntegers ? classifyBySize(tu, ty) : classify(tu, ty);
  const t = tu.types[ty >>> 2];
  if (abi === CL_NONE) {
    return { kind: PassedKind.NotAtAll };
  }
  if (abi === ABI_MEM && p.convention !== Convention.SystemV) {
    return { kind: PassedKind.ByReference };
  }
  const size: u64 = alignUp(wrapU64(t.size), 8n);
  const align = alignmentOfArgument(tu, ty);
  let size2: u64 = size;
  let align2: u32 = align;
  const all = abiParts(abi);
  let count = 0;
  for (const item of all) {
    if (item[1] !== I64) continue;
    count++;
  }
  const gprs = count >>> 0;
  const all2 = abiParts(abi);
  const fprs = (all2.length >>> 0) - gprs;
  if (placesTakesVectorsForIntegers(p)) {
    if (p.gpr < p.gprs) {
      return { kind: PassedKind.InRegisters, value: abi };
    }
    align2 = 8;
  } else {
    const x3 = p.convention;
    if ((x3 === Convention.Aapcs || x3 === Convention.WindowsArm64) && gprs !== 0 && align2 === 16) p.gpr += p.gpr & 1;
  }
  let holds = abi < ABI_MEM && p.gpr + gprs <= p.gprs && p.fpr + fprs <= p.fprs;
  if (holds) {
    const all3 = abiParts(abi);
    holds = all3.every(x2 => ((p.inFpr >> x2[1]) & 1) !== 0);
  }
  if (holds) {
    return { kind: PassedKind.InRegisters, value: abi };
  }
  if (p.convention !== Convention.SystemV && gprs !== 0) {
    p.gpr = p.gprs;
  } else if (p.convention !== Convention.SystemV) {
    p.fpr = p.fprs;
  }
  if (p.packs && fprs !== 0) {
    const next = 0 + Math.trunc(int(t.size & 0xffffffffn) / fprs);
    size2 = wrapU64(t.size);
    align2 = next;
  }
  return { kind: PassedKind.OnStack, value: placesRoom(p, int(minU64(size2, u64(A_OFFSET))), align2) };
}

/** Of `va_list`. */
export function typeOfUnnamedArguments(tu: Tu): u32 {
  const x2 = tu.convention;
  if (!(x2 === Convention.SystemV || x2 === Convention.Aapcs)) return ptrTo(tu, T_CHAR);
  const first = tu.members.length;
  const address = tu.tVoidp;
  let off: u32 = 0;
  const x3 = tu.convention;
  const members: Gc<[Bytes, u32][]> =
    x3 === Convention.Aapcs
      ? [
          [BYTES___STACK, address],
          [BYTES___GR__TOP, address],
          [BYTES___VR__TOP, address],
          [BYTES___GR__OFFS, T_INT],
          [BYTES___VR__OFFS, T_INT],
        ]
      : [
          [BYTES_GP__OFFSET, T_UINT],
          [BYTES_FP__OFFSET, T_UINT],
          [BYTES_OVERFLOW__ARG__AREA, address],
          [BYTES_REG__SAVE__AREA, address],
        ];
  for (const item of members) {
    const name = item[0];
    const ty = item[1];
    const name2 = internStr(tu, name);
    tu.members.push(new TypesMember(name2, ty, off, 0, 0, false, 0));
    tu.memberNames.push(name2);
    off += int(tu.types[ty >>> 2].size & 0xffffffffn);
  }
  const size: i64 = i64(off);
  const n = members.length;
  const tag = newType(tu, KSTRUCT, AGG, size, 8, 0);
  const t = tu.types[tag >>> 2];
  t.first = first;
  t.n = n;
  t.nall = n;
  t.fl = TF_HAS_POINTERS;
  if (tu.convention === Convention.Aapcs) {
    tu.types[tag >>> 2].abi = ABI_MEM | ABI_KNOWN;
    return tag;
  }
  const array = newType(tu, KARRAY, AGG, size, 8, tag);
  tu.types[array >>> 2].len = 1n;
  return array;
}

/** Where a function with variable arguments keeps the registers that may hold them. */
export function bytesOfSaveArea(tu: Tu): u32 {
  const x = tu.convention;
  switch (x) {
    case Convention.SystemV: {
      return 176;
    }
    case Convention.Aapcs: {
      return 192;
    }
    default: {
      return 0;
    }
  }
}

export function vaStart(tu: Tu, ap: u32): void {
  const gprs: i64 = i64(tu.f.gprs);
  const fprs: i64 = i64(tu.f.fprs);
  const area = tu.f.saveArea;
  const frame = mk(tu, FRAMEADDR, I64, 16, 0, 0, 0, 0);
  const stack: i64 = 16n + wrapI64(alignUp(u64(tu.f.stack), 8n));
  const x2 = tu.convention;
  let x: Gc<[u8, i64, u32][]>;
  matched: {
    arm: {
      switch (x2) {
        case Convention.SystemV: {
          x = [
            [I32, 0n, iconst(tu, I32, gprs * 8n)],
            [I32, 4n, iconst(tu, I32, 48n + fprs * 16n)],
            [I64, 8n, addOff(tu, frame, stack)],
            [I64, 16n, laddr(tu, area, 0)],
          ];
          break matched;
        }
        case Convention.Aapcs: {
          x = [
            [I64, 0n, addOff(tu, frame, stack)],
            [I64, 8n, laddr(tu, area, 64)],
            [I64, 16n, laddr(tu, area, 192)],
            [I32, 24n, iconst(tu, I32, (gprs - 8n) * 8n)],
            [I32, 28n, iconst(tu, I32, (fprs - 8n) * 16n)],
          ];
          break matched;
        }
        case Convention.WindowsX64: {
          if (gprs < 4n) {
            x = [[I64, 0n, addOff(tu, frame, stack - 32n + gprs * 8n)]];
            break matched;
          }
          break arm;
        }
        default: {
          break arm;
        }
      }
      unreachable();
    }
    x = [[I64, 0n, addOff(tu, frame, stack)]];
  }
  for (const item of x) {
    const mt = item[0];
    const off = item[1];
    const v = item[2];
    const a = addOff(tu, ap, off);
    const s = store(tu, mt, a, v, false);
    tuEval(tu, s);
  }
}

export function vaArgFromRegistersOfSystemV(tu: Tu, ap: u32, abi: u8, at: u32, other: u32): void {
  const classes: Bytes = twoBytes(abi & 3, abi >> 2);
  let offsets: [u32, u32, u32] = [0, 0, 0];
  const all: [u8, i64, i64, i64][] = [
    [CL_INT, 0n, 48n, 8n],
    [CL_SSE, 4n, 176n, 16n],
  ];
  for (const item of all) {
    const c = item[0];
    const field = item[1];
    const limit = item[2];
    const step = item[3];
    let count = 0;
    for (const item2 of classes) {
      if (item2 !== c) continue;
      count++;
    }
    const n: i64 = i64(count);
    if (n !== 0n) {
      const a = addOff(tu, ap, field);
      const v = load(tu, I32, a, false);
      const next = stash(tu, v);
      offsets = with3(offsets, c, next);
      const l = iconst(tu, I32, limit - n * step);
      const x = cmp(tu, C_A, at3(offsets, c), l);
      stmt(tu, S_BRT, 0, x, other);
    }
  }
  const a = addOff(tu, ap, 16n);
  const area = load(tu, I64, a, false);
  const area2 = stash(tu, area);
  const tmp = classes[1] !== 0 ? tempAgg(tu, T_U128) : 0;
  for (let i = 0; i < 2; i++) {
    if (classes[i] === 0) continue;
    const c = classes[i];
    const o = widen(tu, at3(offsets, c), true);
    const from = bin(tu, ADD, I64, area2, o);
    let s: u32;
    if (tmp === 0) {
      s = setVar(tu, at, from);
    } else {
      const v = load(tu, I64, from, false);
      const to = laddr(tu, tmp, 0 + (i | 0) * 8);
      s = store(tu, I64, to, v, false);
    }
    tuEval(tu, s);
    const next = addOff(tu, at3(offsets, c), c === CL_INT ? i64(8) : i64(16));
    offsets = with3(offsets, c, next);
  }
  const all2: [u8, i64][] = [
    [CL_INT, 0n],
    [CL_SSE, 4n],
  ];
  for (const item of all2) {
    const c = item[0];
    const field = item[1];
    if (at3(offsets, c) !== 0) {
      const a2 = addOff(tu, ap, field);
      const s = store(tu, I32, a2, at3(offsets, c), false);
      tuEval(tu, s);
    }
  }
  if (tmp !== 0) {
    const a2 = laddr(tu, tmp, 0);
    const s = setVar(tu, at, a2);
    tuEval(tu, s);
    return;
  }
}

export function vaArgFromRegistersOfAapcs(tu: Tu, ap: u32, abi: u8, align: i64, at: u32, other: u32): void {
  const isFloat = abi >= ABI_FLOATS;
  let top: i64;
  let field: i64;
  let step: i64;
  if (isFloat) {
    top = 16n;
    field = 28n;
    step = 16n;
  } else {
    top = 8n;
    field = 24n;
    step = 8n;
  }
  const field2 = addOff(tu, ap, field);
  const zero = iconst(tu, I32, 0n);
  const offset = load(tu, I32, field2, false);
  let offset2: u32 = stash(tu, offset);
  const areUsedUp = cmp(tu, C_GE, offset2, zero);
  stmt(tu, S_BRT, 0, areUsedUp, other);
  if (!isFloat && align === 16n) {
    const up = addOff(tu, offset2, 15n);
    const mask = iconst(tu, I32, -16n);
    const aligned = bin(tu, AND, I32, up, mask);
    offset2 = stash(tu, aligned);
  }
  const all = abiParts(abi);
  const count: i64 = i64(all.length);
  const next = addOff(tu, offset2, count * step);
  const next2 = store(tu, I32, field2, next, false);
  const doNotSuffice = cmp(tu, C_GT, next2, zero);
  stmt(tu, S_BRT, 0, doNotSuffice, other);
  const top2 = addOff(tu, ap, top);
  const top3 = load(tu, I64, top2, false);
  const offset3 = widen(tu, offset2, false);
  let from: u32 = bin(tu, ADD, I64, top3, offset3);
  if (isFloat && count > 1n) {
    const first = stash(tu, from);
    exprScope(tu);
    const gathered = newVar(tu, AGG, 64, 16);
    const all2 = abiParts(abi);
    for (let i = 0; i < all2.length; i++) {
      const x = all2[i];
      let off: u32 = x[0];
      let mt: u8 = x[1];
      if (abi >= ABI_HALVES) {
        off = 0 + Math.trunc(off / 2);
        mt = U16;
      }
      const a = addOff(tu, first, i64(i) * step);
      const v = load(tu, mt, a, false);
      const to = laddr(tu, gathered, off | 0);
      const s = store(tu, mt, to, v, false);
      tuEval(tu, s);
    }
    from = laddr(tu, gathered, 0);
  }
  const s = setVar(tu, at, from);
  tuEval(tu, s);
}

export function vaArg(tu: Tu, ap: u32, ty: u32): Ex {
  requireObjectType(tu, ty);
  const t = tu.types[ty >>> 2].copy();
  if (t.kind === KVLA) return errAboutEx(tu, "no argument is of type", ty);
  const mt = typeInCalls(tu, ty);
  const x = tu.convention;
  let abi: u8;
  if (isValueByReference(tu, ty)) {
    abi = ABI_MEM;
  } else if (t.kind === KVECTOR && isSoleDouble(tu, ty)) {
    abi = ABI_MEM;
  } else if (mt === AGG && x === Convention.SystemV) {
    const abi2 = classify(tu, ty);
    if (abi2 >= 32 && abi2 < 64 && t.size === 16n) {
      abi = CL_SSE;
    } else if (abi2 >= 32 && abi2 < 64) {
      abi = ABI_MEM;
    } else {
      abi = abi2;
    }
  } else if (mt === AGG && x === Convention.WindowsArm64) {
    abi = classifyBySize(tu, ty);
  } else if (mt === AGG) {
    abi = classify(tu, ty);
  } else if (mt <= 5) {
    abi = CL_INT;
  } else if ((mt === F80 || mt === V256 || mt === V512) && x === Convention.SystemV) {
    abi = ABI_MEM;
  } else if (x === Convention.SystemV) {
    abi = CL_SSE;
  } else {
    abi = ABI_FLOATS | (((mt - F32) << 2) & 255);
  }
  if (abi === ABI_MEM && tu.convention !== Convention.SystemV) {
    const address = vaArg(tu, ap, tu.tVoidp);
    const address2 = rv(tu, address).n;
    const base = memx(address2, ty);
    return new Ex(base.n, base.ty, base.aux, base.path, base.k, X_TEMP, base.bfo, base.bfw);
  }
  if (abi === CL_NONE) {
    tuEval(tu, ap);
    const nothing = addressOfTemp(tu, ty);
    const base = memx(nothing, ty);
    return new Ex(base.n, base.ty, base.aux, base.path, base.k, X_TEMP, base.bfo, base.bfw);
  }
  const x2 = tu.convention;
  const align: i64 = x2 === Convention.WindowsX64 || x2 === Convention.WindowsArm64 ? i64(8) : i64(alignmentOfArgument(tu, ty));
  const at = temp(tu, I64);
  const end = label(tu);
  let holds = abi < ABI_MEM;
  if (holds) {
    const x4 = tu.convention;
    holds = x4 === Convention.SystemV || x4 === Convention.Aapcs;
  }
  if (holds) {
    const other = label(tu);
    if (tu.convention === Convention.SystemV) {
      vaArgFromRegistersOfSystemV(tu, ap, abi, at, other);
    } else {
      vaArgFromRegistersOfAapcs(tu, ap, abi, align, at, other);
    }
    jmp(tu, end);
    place(tu, other);
  }
  const field = addOff(tu, ap, tu.convention === Convention.SystemV ? i64(8) : i64(0));
  let p: u32 = load(tu, I64, field, false);
  if (align > 8n) {
    p = addOff(tu, p, align - 1n);
    const m = iconst(tu, I64, -align);
    p = bin(tu, AND, I64, p, m);
  }
  const s = setVar(tu, at, p);
  tuEval(tu, s);
  const p2 = varNode(tu, at);
  const next = addOff(tu, p2, wrapI64(alignUp(wrapU64(t.size), 8n)));
  const s2 = store(tu, I64, field, next, false);
  tuEval(tu, s2);
  place(tu, end);
  const base = memx(p2, ty);
  return new Ex(base.n, base.ty, base.aux, base.path, base.k, X_TEMP, base.bfo, base.bfw);
}

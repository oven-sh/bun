// Made by tools/from-rust/cc.sh.
import { bitOf, bitsOf, clz64, ctz64, i64, int, popcount64, rawOf, rawOf32, u64, wrapI64, wrapU64 } from "dough";
import { unreachable } from "../rust/core.ts";
import { kept } from "../rust/bytes.ts";
import { maxU64, minU64, swapBytesU64, u64OfFloat } from "../rust/integers.ts";
import {
  ADDRESS_OF,
  ADD_O,
  ALLOCA_,
  ALLOCA_UNINITIALIZED,
  AND,
  ANDAND,
  ASSUME_ALIGNED,
  A_CLEAR,
  A_SIGNAL_FENCE,
  A_TAS,
  A_THREAD_FENCE,
  BIT_CAST,
  BSWAP,
  BSWAP16,
  BUILTIN_FRAME,
  C23_VA_START,
  CALL_TWICE,
  CF_STRING,
  CHOOSE,
  CLASSIFY,
  CLEAR_CACHE,
  CLZ,
  CLZ_,
  CMP,
  COMPATIBLE,
  COMPLEX,
  CONSTANT_P,
  CONVERTVECTOR,
  CPU_INIT,
  CPU_SUPPORTS,
  CTZ,
  C_EQ,
  C_GE,
  C_GT,
  C_LT,
  C_UNORD,
  DOT,
  DYNAMIC_OBJECT_SIZE,
} from "./constants.ts";
import {
  EXPECT,
  EXPECT_WITH,
  EXTRACT_RETURN,
  F32,
  F80,
  FABS,
  FCONST,
  FENCE,
  FN_FRAME,
  FN_NO_TIER,
  FN_SAVE_ALL,
  FN_TWICE,
  FN_VARARG,
  FRAMEADDR,
  FROB_RETURN,
  F_CALL,
  F_SIDE,
  GADDR,
  I16,
  I32,
  I64,
  INF,
  INHERITED,
  IR_SHL,
  ISFINITE,
  ISGREATER,
  ISINF,
  ISLESSGREATER,
  ISNAN,
  ISNORMAL,
  KARRAY,
  KBOOL,
  KCOMPLEX,
  KFUNC,
  KHALF,
  KPTR,
  KSTRUCT,
  KUNION,
  KVECTOR,
  KVLA,
  KVOID,
  LEX_COMMA,
  LONGJMP,
} from "./constants-2.ts";
import {
  MUL_O,
  NAN,
  NANS,
  NEVER,
  NONTEMPORAL_LOAD,
  NONTEMPORAL_STORE,
  NOP,
  OBJECT_SIZE,
  OFFSETOF,
  OR,
  OROR,
  POPCNT,
  PREFETCH,
  PREFETCH_,
  QUEST,
  RETURN,
  RP,
  SAR,
  SETJMP,
  SHUFFLE,
  SHUFFLEVECTOR,
  STEPS_OF_CHANCE,
  SUB,
} from "./constants-3.ts";
import {
  S_SYNC,
  TF_ENUM,
  TRAP,
  TRAP_,
  T_BOOL,
  T_BRAIN,
  T_DOUBLE,
  T_FLOAT,
  T_INT,
  T_LDOUBLE,
  T_LONG,
  T_UCHAR,
  T_UINT,
  T_ULLONG,
  T_USHORT,
  T_VOID,
  UNREACHABLE,
  UNWIND_INIT,
  VA_ARG,
  VA_COPY,
  VA_END,
  VA_START,
  VOID,
  XOR,
  X_BITFIELD,
  X_LIKELY,
  X_UNLIKELY,
} from "./constants-4.ts";
import { Arch } from "./records.ts";
import { Convention, Ex, ExKind } from "./records-2.ts";
import { Format } from "./records-3.ts";
import { LongDouble } from "./records-4.ts";
import { Tu } from "./records-7.ts";
import {
  BUILTIN_VALUE_TABLE,
  BUILTIN_VALUE_TABLE_2,
  BUILTIN_VALUE_TABLE_3,
  BUILTIN_VALUE_TABLE_4,
  BUILTIN_VALUE_TABLE_5,
  MT_SIZE,
} from "./tables.ts";
import { tuInsn } from "./vector-lanes.ts";
import { halfAsFloat, isHalf, rounded } from "./half.ts";
import { tokK, tokWithK } from "./lex.ts";
import { shuffleByVector, shufflevector } from "./vector-shuffle-2.ts";
import { allocaUntilReturn, hasEffectsSince, isOutsideOfCode, mark, rewind } from "./stmt.ts";
import { nodeImm, vtOf } from "./ir.ts";
import { convertVector } from "./vector-2.ts";
import { conventionOfFunction, followingFor6 } from "./abi.ts";
import { vaArg, vaStart } from "./abi-2.ts";
import { rawBits } from "./sroa.ts";
import { longDoubleSmallestNormal, longDoubleToF64 } from "./float.ts";
import { knownLongDouble } from "./init.ts";
import { complexFrom, complexOf, isKnown } from "./complex.ts";
import { cpuSupports } from "./features.ts";
import { err } from "./pp.ts";
import { addOff, comma, fconst, fval, iconst, isConst, load, memx, mk, rvx, store, un } from "./expr.ts";
import { addressOfTemp, bin, cmp, isSimple, rv, stash, tuCopy } from "./expr-2.ts";
import { cast, commonType, conv, discard } from "./expr-3.ts";
import { addressOf, arm, assign, assignment, deref } from "./expr-4.ts";
import { longDouble } from "./expr-5.ts";
import { callRuntime, constInt, postfix } from "./expr-6.ts";
import { startsType } from "./decl.ts";
import { typeName } from "./decl-3.ts";
import { targetLongDouble } from "./target.ts";
import { compatible, isFloat, isRecord, kind, ptrTo, withoutAtomic } from "./types.ts";
import { arg, keptArg, keptPointerArg, pointerArg, select } from "./builtin.ts";
import { atomic, bitCast, dropArgs, listArg, notANumber, overflow } from "./builtin-2.ts";
import { stringOfCoreFoundation } from "./builtin-4.ts";
import { expect, peek } from "./unit.ts";

export function builtinValue(tu: Tu, b: u32): Ex {
  const int_ = (s: Tu, v: i64): Ex => rvx(iconst(s, I32, v), T_INT);
  const void_ = (n: u32): Ex => rvx(n, T_VOID);
  {
    arm: {
      switch (b) {
        case EXPECT:
        case EXPECT_WITH: {
          const e = assignment(tu);
          expect(tu, LEX_COMMA);
          const c = arg(tu);
          let hint: u8 = !isConst(tu, c.n) ? 0 : nodeImm(tu.ir.nodes[c.n]) !== 0n ? X_LIKELY : X_UNLIKELY;
          discard(tu, c);
          let bfo: u8 = 0;
          if (b === EXPECT_WITH && hint !== 0 && tokK(tu.tok) !== RP) {
            const p = arg(tu);
            if (tu.ir.nodes[p.n].op === FCONST) {
              const steps = int(minU64(maxU64(u64OfFloat(fval(tu, p.n) * 252 + 0.5), 0n), u64(STEPS_OF_CHANCE)) & 255n);
              bfo = NEVER + (hint === X_LIKELY ? steps : STEPS_OF_CHANCE - steps);
              hint = X_LIKELY | X_UNLIKELY;
            }
            discard(tu, p);
          }
          dropArgs(tu);
          if (e.k === ExKind.E_COND) return new Ex(e.n, e.ty, e.aux, e.path, e.k, hint, bfo, e.bfw);
          const e2 = rv(tu, e);
          let holds = tu.ir.nodes[e2.n].op === CMP && tokK(tu.tok) === RP;
          if (holds) {
            const x2 = tokK(peek(tu));
            holds = x2 === RP || x2 === QUEST || x2 === ANDAND || x2 === OROR;
          }
          if (holds) return new Ex(e2.n, e2.ty, e2.aux, e2.path, e2.k, hint, bfo, e2.bfw);
          const base = cast(tu, e2, T_LONG);
          return new Ex(base.n, base.ty, base.aux, base.path, base.k, hint, bfo, base.bfw);
        }
        case ADDRESS_OF: {
          const e = assignment(tu);
          return addressOf(tu, e);
        }
        case BIT_CAST: {
          const ty = typeName(tu);
          expect(tu, LEX_COMMA);
          const e2 = assignment(tu);
          const e = kind(tu, e2.ty) === KARRAY && e2.k === ExKind.E_MEM ? e2 : rv(tu, e2);
          return bitCast(tu, e, (ty & 0xfffffffc) >>> 0);
        }
        case COMPLEX: {
          const real = keptArg(tu);
          const imaginary = arg(tu);
          const ty = complexOf(tu, real.ty);
          return complexFrom(tu, real, imaginary, ty);
        }
        case UNWIND_INIT: {
          tu.f.flags = (tu.f.flags | (FN_SAVE_ALL | FN_NO_TIER)) >>> 0;
          return void_(0);
        }
        case CONSTANT_P: {
          const mark2 = mark(tu);
          const folds = tu.f.folds;
          let e: Ex = assignment(tu);
          if (e.k !== ExKind.E_MEM || !isRecord(tu, e.ty)) e = rv(tu, e);
          const hasToRun = folds !== tu.f.folds || hasEffectsSince(tu, mark2);
          rewind(tu, mark2);
          const d = tu.ir.nodes[e.n];
          const k = e.k;
          const yes =
            !hasToRun &&
            (k === ExKind.E_PAIR
              ? isKnown(tu, e.n) && isKnown(tu, e.aux)
              : k === ExKind.E_RV && (isKnown(tu, e.n) || (d.op === GADDR && d.a === 0)));
          const mayTurnOut = !yes && !hasToRun && e.k === ExKind.E_RV && d.ty <= I64 && (d.fl & (F_CALL | F_SIDE)) === 0;
          if (mayTurnOut && tu.g.tier.isOptimizing && tu.wantsConstant === 0 && !isOutsideOfCode(tu)) {
            const all: u32[] = [e.n];
            return rvx(tuInsn(tu, I32, "=r xorl %k0,%k0", all, 0, 1), T_INT);
          }
          return int_(tu, i64(bitOf(yes)));
        }
        case CPU_INIT: {
          return int_(tu, 0n);
        }
        case CPU_SUPPORTS: {
          return cpuSupports(tu);
        }
        case NONTEMPORAL_LOAD: {
          const p = pointerArg(tu);
          const e = deref(tu, p);
          return rv(tu, e);
        }
        case NONTEMPORAL_STORE: {
          const value = keptArg(tu);
          const p = pointerArg(tu);
          const to = deref(tu, p);
          const e = assign(tu, to, value);
          return cast(tu, e, T_VOID);
        }
        case SHUFFLEVECTOR: {
          return shufflevector(tu);
        }
        case SHUFFLE: {
          return shuffleByVector(tu);
        }
        case CONVERTVECTOR: {
          const e = arg(tu);
          const ty = typeName(tu);
          return convertVector(tu, e, ty);
        }
        case OFFSETOF: {
          const ty = typeName(tu);
          const z = iconst(tu, I64, 0n);
          tu.tok = tokWithK(tu.tok, DOT);
          const e = postfix(tu, memx(z, ty));
          if (e.k !== ExKind.E_MEM || (e.fl & X_BITFIELD) !== 0) return err(tu, "this has no offset");
          return rvx(e.n, tu.tSize);
        }
        case VA_START:
        case C23_VA_START: {
          if ((tu.f.flags & FN_VARARG) === 0) return err(tu, "va_start in a function without variable arguments");
          const x: [u32, Convention] = listArg(tu);
          const ap = x[0];
          const convention = x[1];
          if (convention !== conventionOfFunction(tu)) return err(tu, "the list is for another calling convention");
          const ap2 = stash(tu, ap);
          const mark2 = mark(tu);
          dropArgs(tu);
          rewind(tu, mark2);
          const old = tu.convention;
          tu.convention = convention;
          vaStart(tu, ap2);
          tu.convention = old;
          return void_(0);
        }
        case VA_ARG: {
          const x: [u32, Convention] = listArg(tu);
          const ap = x[0];
          const convention = x[1];
          const ap2 = isSimple(tu, ap) ? ap : stash(tu, ap);
          const ty = typeName(tu);
          return followingFor6(tu, convention, (it: Tu): Ex => vaArg(it, ap2, ty));
        }
        case VA_COPY: {
          const x: [u32, Convention] = listArg(tu);
          const x2: [u32, Convention] = listArg(tu);
          const d = x[0];
          const convention = x[1];
          const s = x2[0];
          const size: i64 = convention === Convention.WindowsX64 ? i64(8) : tu.types[tu.tValist >>> 2].size;
          return void_(tuCopy(tu, d, s, size));
        }
        case CLEAR_CACHE: {
          if (tu.g.options.target === Arch.Arm64) {
            const range = keptPointerArg(tu).n;
            const range2 = keptPointerArg(tu).n;
            return void_(callRuntime(tu, "__bun_cc_clear_cache", VOID, [range, range2]));
          }
          break arm;
        }
        case VA_END:
        case A_SIGNAL_FENCE: {
          break arm;
        }
        case COMPATIBLE: {
          const a = typeName(tu);
          expect(tu, LEX_COMMA);
          const c = typeName(tu);
          const a2 = (withoutAtomic(tu, a) | 3) >>> 0;
          const c2 = (withoutAtomic(tu, c) | 3) >>> 0;
          const yes = compatible(tu, a2, c2);
          return int_(tu, i64(bitOf(yes)));
        }
        case CHOOSE: {
          const yes = constInt(tu) !== 0n;
          expect(tu, LEX_COMMA);
          const mark2 = mark(tu);
          const x = assignment(tu);
          if (!yes) rewind(tu, mark2);
          expect(tu, LEX_COMMA);
          const mark3 = mark(tu);
          const y = assignment(tu);
          if (yes) rewind(tu, mark3);
          return yes ? x : y;
        }
        case UNREACHABLE:
        case TRAP_: {
          return void_(mk(tu, TRAP, VOID, F_SIDE, bitOf(b === UNREACHABLE), 0, 0, 0));
        }
        case ALLOCA_:
        case ALLOCA_UNINITIALIZED: {
          const e = arg(tu);
          const n = conv(tu, e, T_ULLONG);
          return rvx(allocaUntilReturn(tu, n), tu.tVoidp);
        }
        case BUILTIN_FRAME:
        case RETURN: {
          const level: i64 = constInt(tu);
          if (!(level >= 0n && level <= 0xffffn)) return err(tu, "bad number of frames");
          tu.f.flags = (tu.f.flags | FN_FRAME) >>> 0;
          let n: u32 = mk(tu, FRAMEADDR, I64, 16, 0, 0, 0, 0);
          for (let i: i64 = 0n; i < level; i++) {
            n = load(tu, I64, n, false);
          }
          if (b === RETURN) {
            const a = addOff(tu, n, 8n);
            n = load(tu, I64, a, false);
          }
          return rvx(n, tu.tVoidp);
        }
        case PREFETCH_: {
          const p = arg(tu);
          const p2 = conv(tu, p, T_ULLONG);
          const how = kept(BUILTIN_VALUE_TABLE);
          for (let i = 0; i < 2; i++) {
            if (tokK(tu.tok) !== RP) {
              const e = arg(tu);
              how[i] = isConst(tu, e.n) ? int(nodeImm(tu.ir.nodes[e.n]) & 255n) & 3 : how[i];
              discard(tu, e);
            }
          }
          dropArgs(tu);
          const fl = tu.ir.nodes[p2].fl;
          return void_(
            mk(tu, PREFETCH, VOID, (fl & INHERITED) | F_SIDE | Math.max(fl & 240, 16), (how[0] & 1) | ((3 - how[1]) << 1), p2, 0, 0),
          );
        }
        case ASSUME_ALIGNED:
        case EXTRACT_RETURN:
        case FROB_RETURN: {
          const p = arg(tu);
          const p2 = conv(tu, p, T_ULLONG);
          dropArgs(tu);
          return rvx(p2, tu.tVoidp);
        }
        case OBJECT_SIZE:
        case DYNAMIC_OBJECT_SIZE: {
          const mark2 = mark(tu);
          arg(tu);
          rewind(tu, mark2);
          const kind2: i64 = constInt(tu);
          return rvx(iconst(tu, I64, (kind2 & 2n) !== 0n ? i64(0) : -1n), tu.tSize);
        }
        case 25:
        case 26:
        case 27:
        case 28:
        case 29:
        case 30:
        case 31:
        case 32:
        case 33:
        case 34:
        case 35:
        case 36:
        case 37:
        case 38:
        case 39:
        case 40:
        case 41:
        case 42: {
          const ty = BUILTIN_VALUE_TABLE_2[(b - CLZ_) % 3];
          const which = 0 + Math.trunc((b - CLZ_) / 3);
          const long = tu.types[ty >>> 2].mt === I64;
          let vt: u8;
          let bits: u32;
          if (long) {
            vt = I64;
            bits = 64;
          } else {
            vt = I32;
            bits = 32;
          }
          const e = arg(tu);
          let n: u32 = conv(tu, e, ty);
          if (isConst(tu, n)) {
            const v: i64 = nodeImm(tu.ir.nodes[n]);
            const u: u64 = long ? wrapU64(v) : u64(int(v & 0xffffffffn));
            let r: u32;
            switch (which) {
              case 0: {
                r = clz64(u) - (64 - bits);
                break;
              }
              case 1: {
                r = Math.min(ctz64(u), bits);
                break;
              }
              case 2: {
                r = popcount64(u);
                break;
              }
              case 3: {
                r = popcount64(u) & 1;
                break;
              }
              case 4: {
                if (u === 0n) {
                  r = 0;
                } else {
                  r = ctz64(u) + 1;
                }
                break;
              }
              default: {
                r = clz64(wrapU64(wrapI64(v ^ (v >> 63n)))) - (64 - bits) - 1;
              }
            }
            return int_(tu, i64(r));
          }
          if (which >= 4) n = stash(tu, n);
          let r: u32;
          switch (which) {
            case 0:
            case 1:
            case 2: {
              r = un(tu, CLZ + (which & 255), I32, 0, n);
              break;
            }
            case 3: {
              const c = un(tu, POPCNT, I32, 0, n);
              const one = iconst(tu, I32, 1n);
              r = bin(tu, AND, I32, c, one);
              break;
            }
            case 4: {
              const c = un(tu, CTZ, I32, 0, n);
              const z = iconst(tu, I32, 0n);
              const c2 = addOff(tu, c, 1n);
              r = select(tu, n, c2, z);
              break;
            }
            default: {
              const s = iconst(tu, I32, i64(bits) - 1n);
              const one = iconst(tu, I32, 1n);
              const low = iconst(tu, vt, 1n);
              const sign = bin(tu, SAR, vt, n, s);
              const x = bin(tu, XOR, vt, n, sign);
              const x2 = bin(tu, IR_SHL, vt, x, one);
              const x3 = bin(tu, OR, vt, x2, low);
              r = un(tu, CLZ, I32, 0, x3);
            }
          }
          return rvx(r, T_INT);
        }
        case 43:
        case 44:
        case 45: {
          const long = tu.tSize;
          const ty: u32 = [T_USHORT, T_UINT, long][b - BSWAP16];
          const e = arg(tu);
          const n = conv(tu, e, ty);
          const mt = tu.types[ty >>> 2].mt;
          if (isConst(tu, n)) {
            const v: u64 = swapBytesU64(wrapU64(nodeImm(tu.ir.nodes[n]))) >> u64(64 - 8 * MT_SIZE[mt]);
            return rvx(iconst(tu, vtOf(mt), wrapI64(v)), ty);
          }
          return rvx(un(tu, BSWAP, vtOf(mt), mt, n), ty);
        }
        case 46:
        case 47:
        case 48:
        case 49:
        case 50:
        case 51: {
          return overflow(tu, BUILTIN_VALUE_TABLE_3[(b - ADD_O) % 3], b <= MUL_O);
        }
        case 52:
        case 53:
        case 54:
        case 55:
        case 56:
        case 57:
        case 58:
        case 59:
        case 60:
        case 61:
        case 62:
        case 63: {
          const ty = BUILTIN_VALUE_TABLE_4[(b - INF) % 3];
          if (b >= NAN) return notANumber(tu, ty, b < NANS);
          return rvx(fconst(tu, tu.types[ty >>> 2].mt, Infinity), ty);
        }
        case 64:
        case 65:
        case 66:
        case 67:
        case 68: {
          const e = keptArg(tu);
          const smallest: raw64 = +rawOf32(0x800000);
          let e2: Ex = e;
          let smallest2: raw64 = smallest;
          if (isHalf(tu, e2.ty)) {
            if (tu.types[e2.ty >>> 2].base !== T_BRAIN) smallest2 = 1 / 16384;
            e2 = rounded(tu, e2);
            e2 = halfAsFloat(tu, e2);
            const next = stash(tu, e2.n);
            e2 = e2.withN(next);
          }
          if (!isFloat(tu, e2.ty)) return err(tu, "floating point number required");
          const vt = tu.ir.nodes[e2.n].ty;
          const abs = un(tu, FABS, vt, 0, e2.n);
          const inf = fconst(tu, vt, Infinity);
          let n: u32;
          switch (b) {
            case ISNAN: {
              n = cmp(tu, C_UNORD, e2.n, e2.n);
              break;
            }
            case ISINF: {
              n = cmp(tu, C_EQ, abs, inf);
              break;
            }
            case ISFINITE: {
              n = cmp(tu, C_LT, abs, inf);
              break;
            }
            case ISNORMAL: {
              const format: Format | null = targetLongDouble(tu.g.options.target);
              const min =
                vt === F80 && format !== null
                  ? longDouble(tu, longDoubleSmallestNormal(format))
                  : fconst(tu, vt, vt === F32 ? smallest2 : rawOf(0x10000000000000n));
              const x = cmp(tu, C_LT, abs, inf);
              const y = cmp(tu, C_GE, abs, min);
              n = bin(tu, AND, I32, x, y);
              break;
            }
            default: {
              const minus = fconst(tu, vt, -Infinity);
              const x = cmp(tu, C_EQ, e2.n, inf);
              const y = cmp(tu, C_EQ, e2.n, minus);
              n = bin(tu, SUB, I32, x, y);
            }
          }
          return rvx(n, T_INT);
        }
        case 69:
        case 70:
        case 71: {
          const e = arg(tu);
          const x = isFloat(tu, e.ty);
          const n = x ? e.n : conv(tu, e, T_DOUBLE);
          const known: LongDouble | null = knownLongDouble(tu, n);
          let bits: u32;
          if (known !== null) {
            bits = iconst(tu, I64, wrapI64(bitsOf(longDoubleToF64(known))));
          } else if (tu.ir.nodes[n].ty === F80) {
            const room = addressOfTemp(tu, T_LDOUBLE);
            const s = store(tu, F80, room, n, false);
            const top = addOff(tu, room, 8n);
            const isX87 = tu.g.options.target === Arch.X64;
            const top2 = load(tu, isX87 ? I16 : I64, top, false);
            bits = comma(tu, s, top2);
          } else {
            bits = rawBits(tu, n);
          }
          const z = iconst(tu, tu.ir.nodes[bits].ty, 0n);
          return rvx(cmp(tu, C_LT, bits, z), T_INT);
        }
        case 72:
        case 73:
        case 74:
        case 75:
        case 76:
        case 77: {
          const x = keptArg(tu);
          const y = keptArg(tu);
          const ty = commonType(tu, x.ty, y.ty);
          const ty2 = isHalf(tu, ty) ? T_FLOAT : ty;
          if (!isFloat(tu, ty2)) return err(tu, "floating point number required");
          const x2 = conv(tu, x, ty2);
          const y2 = conv(tu, y, ty2);
          if (b === ISLESSGREATER) {
            const p = cmp(tu, C_LT, x2, y2);
            const q = cmp(tu, C_GT, x2, y2);
            return rvx(bin(tu, OR, I32, p, q), T_INT);
          }
          return rvx(cmp(tu, BUILTIN_VALUE_TABLE_5[b - ISGREATER], x2, y2), T_INT);
        }
        case SETJMP:
        case LONGJMP: {
          const p = pointerArg(tu);
          dropArgs(tu);
          const n = callRuntime(tu, b === SETJMP ? "__bun_cc_setjmp" : "__bun_cc_longjmp", I32, [p.n]);
          if (b === SETJMP) {
            tu.f.flags = (tu.f.flags | (FN_TWICE | FN_SAVE_ALL)) >>> 0;
            tu.ir.nodes[n] = tu.ir.nodes[n].withX(tu.ir.nodes[n].x | CALL_TWICE);
          }
          return rvx(n, T_INT);
        }
        case CLASSIFY: {
          const mark2 = mark(tu);
          const isType = startsType(tu, tu.tok);
          const ty = isType ? typeName(tu) : arg(tu).ty;
          rewind(tu, mark2);
          const x = kind(tu, ty);
          let c: i64;
          matched2: {
            if (isType && (tu.types[ty >>> 2].fl & TF_ENUM) !== 0) {
              c = 3n;
              break matched2;
            }
            switch (x) {
              case KBOOL: {
                if (isType) {
                  c = 4n;
                  break matched2;
                }
                break;
              }
              case KFUNC: {
                c = 10n;
                break matched2;
              }
              case KARRAY:
              case KVLA: {
                c = 14n;
                break matched2;
              }
              case KPTR: {
                c = 5n;
                break matched2;
              }
              case 15:
              case 16:
              case 17:
              case KHALF: {
                c = 8n;
                break matched2;
              }
              case KSTRUCT: {
                c = 12n;
                break matched2;
              }
              case KUNION: {
                c = 13n;
                break matched2;
              }
              case KCOMPLEX: {
                c = 9n;
                break matched2;
              }
              case KVECTOR: {
                c = 19n;
                break matched2;
              }
              case KVOID: {
                c = 0n;
                break matched2;
              }
            }
            c = 1n;
          }
          return int_(tu, c);
        }
        case CF_STRING: {
          return stringOfCoreFoundation(tu);
        }
        case A_THREAD_FENCE:
        case S_SYNC: {
          dropArgs(tu);
          return void_(mk(tu, FENCE, VOID, F_SIDE, 1, 0, 0, 0));
        }
        case A_CLEAR:
        case A_TAS: {
          const p = rvx(pointerArg(tu).n, ptrTo(tu, T_UCHAR));
          dropArgs(tu);
          const v = int_(tu, i64(bitOf(b === A_TAS)));
          const old = atomic(tu, p, v, NOP);
          return cast(tu, old, b === A_TAS ? T_BOOL : T_VOID);
        }
        default: {
          const size: i64 = constInt(tu);
          expect(tu, LEX_COMMA);
          const mark2 = mark(tu);
          const p = arg(tu);
          rewind(tu, mark2);
          const object = tu.types[tu.types[p.ty >>> 2].base >>> 2];
          const isAligned = kind(tu, p.ty) !== KPTR || object.kind === KVOID || i64(object.align) >= size;
          let holds = isAligned;
          if (holds) {
            let x: boolean;
            switch (size) {
              case 1n:
              case 2n:
              case 4n:
              case 8n:
              case 16n: {
                x = true;
                break;
              }
              default: {
                x = false;
              }
            }
            holds = x;
          }
          const yes = holds;
          return rvx(iconst(tu, I32, i64(bitOf(yes))), T_BOOL);
        }
      }
      unreachable();
    }
    dropArgs(tu);
    return void_(mk(tu, FENCE, VOID, F_SIDE, 0, 0, 0, 0));
  }
}

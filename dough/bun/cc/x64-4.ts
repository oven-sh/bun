// Made by tools/from-rust/cc.sh.
import { bitOf, load32, load64, store32, swap, u64, wrapU64 } from "dough";
import { filled } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed, zeros } from "../rust/buf.ts";
import { anyFrom } from "../rust/lists.ts";
import {
  ADD,
  ALIGNED,
  ALLOCA,
  ASM,
  ATOMIC,
  BITCAST,
  BITS_256,
  BSWAP,
  CLZ,
  CMP,
  CMPXCHG,
  CONST,
  CTZ,
  C_EQ,
  C_GT,
  C_LE,
  C_LT,
  C_NE,
  C_ORD,
  C_UNORD,
} from "./constants.ts";
import {
  E0F,
  ESTABLISHER_FRAME,
  F2F,
  F2I,
  F2U,
  F32,
  F64,
  F80,
  FABS,
  FCONST,
  FRAMEADDR,
  FRAME_FOR_HANDLER,
  F_CALL,
  F_POST,
  F_SIDE,
  F_VOL,
  HAS_TO_BE_CONSTANT,
  H_APART,
  H_CONTINUES,
  H_MEMORY,
  H_NUMBER,
  H_OR_MEMORY,
  H_OR_REGISTER,
  H_UNLESS_VEX,
  I2F,
  I32,
  I64,
  INSN,
  IR_COMMA,
  IR_NOT,
  K_REG,
  LABELADDR,
  LOAD,
} from "./constants-2.ts";
import {
  MUL,
  MULHI,
  NEG,
  NONE,
  NOP,
  NOREG,
  P66,
  PF3,
  POPCNT,
  POSTSET,
  P_COMMUTES,
  P_KEEPS_BITS,
  R11,
  RBP,
  RIP,
  RMW,
  SELECT,
  SEXT,
  SPSAVE,
  SQRT,
  ST0,
  SUB,
} from "./constants-3.ts";
import { U16, U2F, UMULHI, V128, V256, V512, VAR, W, X64_RSP, ZEXT } from "./constants-4.ts";
import { Bound } from "./records-2.ts";
import { Gen } from "./records-3.ts";
import { Manner, Node } from "./records-4.ts";
import { Op } from "./records-5.ts";
import { ThrownDiagnostic } from "./records-8.ts";
import { BYTES_3D_R_20_VPTERNLOGD_20_24_255_2C_25_0_2C_25_0_2C_25_0 } from "./literals.ts";
import { nodeImm, nodeNeed, operandsInOrder } from "./ir.ts";
import { encode, patternsAt, patternsHow } from "./asm-pattern.ts";
import { arm } from "./expr-4.ts";
import {
  alu,
  b,
  bound,
  bytes,
  genHere,
  genJump,
  genLoad,
  genNoteDistance,
  imm,
  jumpOver,
  land,
  lea,
  mem,
  mov,
  move512Bits,
  opUses,
  prefixOfVex,
  reg,
  rm,
  rr,
  shiftImm,
  short,
  x64AluCode,
  x64Wide,
  x64X64Sse,
} from "./x64.ts";
import {
  addr,
  addrVal,
  alloc,
  collapse,
  constant,
  crowds,
  dst,
  genRelease,
  into,
  isLeaf,
  isTemp,
  landBehind,
  loadAny,
  operand,
  own,
  spare,
  spillReg,
  two,
  val,
  x,
} from "./x64-2.ts";
import { divide, effect, genCompare, genSetVar, test } from "./x64-3.ts";
import { bytesSaved, genAtomic, x87 } from "./x64-5.ts";
import { fail } from "./link.ts";

export function compareFloat(gen: Gen, d: Node): u8 {
  "use noinline";
  const cc = d.x & 15;
  let a: u32;
  let b: u32;
  if (cc === C_LT || cc === C_LE) {
    a = d.b;
    b = d.a;
  } else {
    a = d.a;
    b = d.b;
  }
  const ty = gen.nodes[a].ty;
  if (ty === F80) {
    twoX87(gen, b, a);
    bytes(gen, 0xd8dde9dfn + wrapU64(u64(d.c) << 11n), 4);
  } else {
    const x: [u8, Op] = two(gen, a, b, NONE, NONE, false);
    const l = x[0];
    const r = x[1];
    rm(gen, (E0F | 46 | d.c | (ty === F64 ? P66 : 0)) >>> 0, 0, l, r);
    genRelease(gen, r);
    genRelease(gen, reg(l));
  }
  switch (cc) {
    case C_EQ: {
      return 20;
    }
    case C_NE: {
      return 21;
    }
    case C_UNORD: {
      return 10;
    }
    case C_ORD: {
      return 11;
    }
    default: {
      return (cc === C_LT || cc === C_GT ? 7 : 3) ^ (d.x >> 4);
    }
  }
}

/** The first below the second on the stack of the x87. */
export function twoX87(gen: Gen, a: u32, b: u32): void {
  val(gen, a, NONE);
  const y = gen.nodes[b];
  if ((y.fl & F_CALL) === 0 && nodeNeed(y) < 2) {
    val(gen, b, NONE);
    return;
  }
  const s = spillReg(gen, F80, ST0);
  val(gen, b, NONE);
  rm(gen, 219, 0, 5, s);
  bytes(gen, 51673n, 2);
}

export function branch(gen: Gen, n: u32, want: boolean, l: u32): void {
  const d = gen.nodes[n];
  if (d.op === CMP) {
    const cc = genCompare(gen, d) ^ bitOf(!want);
    if (cc === 20) {
      const s = short(gen, 10);
      genJump(gen, 4, l);
      land(gen, s);
      return;
    }
    if (cc === 21) {
      genJump(gen, 10, l);
      genJump(gen, 5, l);
      return;
    }
    genJump(gen, cc, l);
    return;
  }
  if (d.op === IR_COMMA) {
    effect(gen, d.a);
    branch(gen, d.b, want, l);
    return;
  }
  if (d.op === ZEXT || d.op === SEXT) {
    branch(gen, d.a, want, l);
    return;
  }
  test(gen, n);
  genJump(gen, 4 | bitOf(want), l);
}

export function genSelect(gen: Gen, d: Node, hint: u8): u8 {
  const c = gen.nodes[d.a];
  const early =
    (c.fl & (F_SIDE | F_CALL)) !== 0 || nodeNeed(c) > 1 || spare(gen, I64) < 4 || (c.op === CMP && gen.nodes[c.a].ty > I64 && c.x <= C_NE);
  const y = gen.nodes[d.c];
  const inPlace = y.op === VAR && gen.vars[y.a].reg === hint;
  if (early) {
    let isFalse: u8;
    if (c.op === CMP && !(gen.nodes[c.a].ty > I64 && c.x <= C_NE)) {
      isFalse = genCompare(gen, c) ^ 1;
    } else {
      test(gen, d.a);
      isFalse = 4;
    }
    const other = jumpOver(gen, isFalse, d.b);
    const r = dst(gen, d.ty, hint);
    genRelease(gen, reg(r));
    into(gen, d.b, r);
    if (inPlace) {
      landBehind(gen, d.b, other);
      return r;
    }
    genRelease(gen, reg(r));
    const done2 = jumpOver(gen, 16, d.c);
    landBehind(gen, d.b, other);
    into(gen, d.c, r);
    landBehind(gen, d.c, done2);
    return r;
  }
  const r = inPlace ? hint : own(gen, d.c, isTemp(gen, hint) ? hint : NONE);
  const o = val(gen, d.b, NONE);
  let cc: u8;
  if (c.op === CMP) {
    cc = genCompare(gen, c);
  } else {
    test(gen, d.a);
    cc = 5;
  }
  rm(gen, E0F | 64 | cc, x64Wide(d.ty), r, reg(o));
  genRelease(gen, reg(o));
  return r;
}

export function valRare(gen: Gen, n: u32, d: Node, hint: u8): u8 {
  "use noinline";
  if (d.ty === F80 || ((d.op === F2I || d.op === F2U || d.op === F2F) && gen.nodes[d.a].ty === F80)) return x87(gen, d, hint);
  const temp = isTemp(gen, hint) ? hint : NONE;
  {
    arm5: {
      arm4: {
        arm3: {
          arm2: {
            arm: {
              switch (d.op) {
                case 15: {
                  if (d.ty <= I64) break arm;
                  break arm2;
                }
                case 16:
                case 17:
                case 18:
                case MULHI:
                case UMULHI: {
                  if (d.ty <= I64) break arm;
                  break;
                }
                case ADD:
                case SUB:
                case MUL: {
                  break arm2;
                }
                case FCONST: {
                  const r = dst(gen, d.ty, hint);
                  if (nodeImm(d) === 0n) {
                    const bits = d.ty > V128 ? BITS_256 : 0;
                    rm(gen, bits | E0F | 87, 0, r, reg(r));
                  } else if (d.ty === V512) {
                    move512Bits(gen, BYTES_3D_R_20_VPTERNLOGD_20_24_255_2C_25_0_2C_25_0_2C_25_0, r, reg(r));
                  } else if (d.ty === V256) {
                    rm(gen, BITS_256 | E0F | 87, 0, r, reg(r));
                    const x: Bytes = prefixOfVex(BITS_256 | 87, ((r >> 3) & 1) | ((r >> 1) & 4), r);
                    const a = x[0];
                    const b2 = x[1];
                    const c = x[2];
                    bytes(gen, load64(listed([a, b2, c, 194, 192 | ((r & 7) * 9), 15, 0, 0]), 0), 6);
                  } else if (d.ty === V128) {
                    rm(gen, P66 | E0F | 118, 0, r, reg(r));
                  } else {
                    const m = constant(gen, d);
                    genLoad(gen, d.ty, r, m);
                  }
                  return r;
                }
                case POSTSET: {
                  const v = gen.vars[d.a].copy();
                  let r: u8;
                  if (v.reg !== NOREG) {
                    const r2 = dst(gen, d.ty, hint === v.reg ? NONE : hint);
                    mov(gen, d.ty, r2, v.reg);
                    r = r2;
                  } else {
                    r = loadAny(gen, d.x, hint, mem(gen.fp, v.off));
                  }
                  genSetVar(gen, d, false, NONE);
                  return r;
                }
                case RMW: {
                  const x = addrVal(gen, d.a, d.b, NONE);
                  const m = x.m;
                  const v = x.v;
                  const post = (d.fl & F_POST) !== 0;
                  const code = x64AluCode(d.c & 255);
                  if (spare(gen, I64) === 0 || opUses(m, hint) || opUses(v, hint) || !post) {
                    if (!post) {
                      alu(gen, code, d.x, m, v);
                      genRelease(gen, m);
                      genRelease(gen, v);
                      return loadAny(gen, d.x, hint, m);
                    }
                    genLoad(gen, d.x, R11, m);
                    alu(gen, code, d.x, m, v);
                    genRelease(gen, m);
                    genRelease(gen, v);
                    const r = dst(gen, d.ty, hint);
                    mov(gen, d.ty, r, R11);
                    return r;
                  }
                  const r = loadAny(gen, d.x, hint, m);
                  alu(gen, code, d.x, m, v);
                  genRelease(gen, m);
                  genRelease(gen, v);
                  return r;
                }
                case SELECT: {
                  return genSelect(gen, d, hint);
                }
                case NEG: {
                  if (d.ty <= I64) break arm3;
                  break arm4;
                }
                case IR_NOT: {
                  if (d.ty <= I64) break arm3;
                  break;
                }
                case FABS: {
                  break arm4;
                }
                case SQRT:
                case F2F:
                case I2F:
                case F2I:
                case CLZ:
                case CTZ:
                case POPCNT:
                case BITCAST: {
                  const from = gen.nodes[d.a].ty;
                  const o = d.op === BITCAST || gen.nodes[d.a].op === CONST ? reg(val(gen, d.a, NONE)) : operand(gen, d.a, NONE);
                  genRelease(gen, o);
                  const r = dst(gen, d.ty, hint);
                  matched2: {
                    switch (d.op) {
                      case SQRT: {
                        rm(gen, (x64X64Sse(d.ty) | 81) >>> 0, 0, r, o);
                        break matched2;
                      }
                      case F2F: {
                        rm(gen, (x64X64Sse(from) | 90) >>> 0, 0, r, o);
                        break matched2;
                      }
                      case I2F: {
                        rm(gen, E0F | 87, 0, r, reg(r));
                        rm(gen, (x64X64Sse(d.ty) | 42) >>> 0, x64Wide(from), r, o);
                        break matched2;
                      }
                      case F2I: {
                        rm(gen, (x64X64Sse(from) | 44) >>> 0, x64Wide(d.ty), r, o);
                        break matched2;
                      }
                      case CLZ: {
                        rm(gen, E0F | 189, x64Wide(from), r, o);
                        alu(gen, 6, I32, reg(r), imm(from === I64 ? 63 : 31));
                        break matched2;
                      }
                      case CTZ: {
                        rm(gen, PF3 | E0F | 188, x64Wide(from), r, o);
                        break matched2;
                      }
                      case POPCNT: {
                        rm(gen, PF3 | E0F | 184, x64Wide(from), r, o);
                        break matched2;
                      }
                    }
                    if (d.ty <= I64) {
                      rm(gen, P66 | E0F | 126, x64Wide(d.ty), o.base, reg(r));
                      break matched2;
                    }
                    rm(gen, P66 | E0F | 110, x64Wide(from), r, o);
                  }
                  return r;
                }
                case BSWAP: {
                  const r = own(gen, d.a, hint);
                  if (d.x === U16) {
                    rm(gen, P66 | 193, 0, 0, reg(r));
                    b(gen, 8);
                  } else {
                    const rex = x64Wide(d.ty) | (r >> 3);
                    if (rex !== 0) b(gen, 64 | rex);
                    bytes(gen, 51215n | wrapU64(u64(r & 7) << 8n), 2);
                  }
                  return r;
                }
                case U2F: {
                  const s = own(gen, d.a, NONE);
                  const r = dst(gen, d.ty, hint);
                  rm(gen, E0F | 87, 0, r, reg(r));
                  rr(gen, 133, W, s, s);
                  const big = short(gen, 8);
                  rm(gen, (x64X64Sse(d.ty) | 42) >>> 0, W, r, reg(s));
                  const done = short(gen, 16);
                  land(gen, big);
                  mov(gen, I64, R11, s);
                  shiftImm(gen, 5, I64, R11, 1);
                  alu(gen, 4, I32, reg(s), imm(1));
                  alu(gen, 1, I64, reg(R11), reg(s));
                  rm(gen, (x64X64Sse(d.ty) | 42) >>> 0, W, r, reg(R11));
                  rm(gen, (x64X64Sse(d.ty) | 88) >>> 0, 0, r, reg(r));
                  land(gen, done);
                  genRelease(gen, reg(s));
                  return r;
                }
                case F2U: {
                  const from = gen.nodes[d.a].ty;
                  const s = val(gen, d.a, NONE);
                  const r = dst(gen, I64, hint);
                  const limit = mem(RIP, (gen.masks + (from === F32 ? 64 : 72)) | 0);
                  rm(gen, E0F | 46 | (from === F64 ? P66 : 0), 0, s, limit);
                  const large = short(gen, 3);
                  rm(gen, (x64X64Sse(from) | 44) >>> 0, W, r, reg(s));
                  const done = short(gen, 16);
                  land(gen, large);
                  mov(gen, from, gen.rules.scratch, s);
                  rm(gen, (x64X64Sse(from) | 92) >>> 0, 0, gen.rules.scratch, limit);
                  rm(gen, (x64X64Sse(from) | 44) >>> 0, W, r, reg(gen.rules.scratch));
                  rm(gen, E0F | 186, W, 7, reg(r));
                  b(gen, 63);
                  land(gen, done);
                  genRelease(gen, reg(s));
                  return r;
                }
                case LABELADDR: {
                  const r = dst(gen, I64, hint);
                  lea(gen, W, r, mem(RIP, 0));
                  gen.addresses.push([genHere(gen) - 4, d.a]);
                  return r;
                }
                case ALLOCA: {
                  const r = own(gen, d.a, NONE);
                  alu(gen, 0, I64, reg(r), imm(15));
                  alu(gen, 4, I64, reg(r), imm(-16));
                  alu(gen, 5, I64, reg(X64_RSP), reg(r));
                  lea(gen, W, r, mem(X64_RSP, gen.out));
                  return r;
                }
                case FRAMEADDR: {
                  if (d.x === ESTABLISHER_FRAME || d.x === FRAME_FOR_HANDLER) {
                    const r = dst(gen, I64, hint);
                    lea(gen, W, r, mem(RBP, 0 - bytesSaved(gen)));
                    return r;
                  }
                  break arm5;
                }
                case SPSAVE: {
                  break arm5;
                }
                case ASM: {
                  return val(gen, d.a, hint);
                }
                case INSN: {
                  return instruction(gen, d, hint);
                }
                case ATOMIC:
                case CMPXCHG: {
                  return genAtomic(gen, d, temp);
                }
                case NOP: {
                  return NONE;
                }
              }
              effect(gen, n);
              return NONE;
            }
            return divide(gen, d, hint);
          }
          let a: u32 = d.a;
          let b2: u32 = d.b;
          const x = gen.nodes[a];
          const y = gen.nodes[b2];
          if (
            (d.op === ADD || d.op === MUL) &&
            ((y.op === VAR && gen.vars[y.a].reg === hint) || (isLeaf(x) && !isLeaf(y) && !(x.op === VAR && gen.vars[x.a].reg === hint)))
          ) {
            const old = a;
            a = b2;
            b2 = old;
          }
          const x2: [u8, Op] = two(gen, a, b2, hint, NONE, false);
          let l: u8 = x2[0];
          const r = x2[1];
          if (!isTemp(gen, l) && l !== hint) {
            const t = dst(gen, d.ty, opUses(r, hint) ? NONE : hint);
            mov(gen, d.ty, t, l);
            l = t;
          }
          const x4 = x64X64Sse(d.ty);
          let x3: u32;
          switch (d.op) {
            case ADD: {
              x3 = 88;
              break;
            }
            case SUB: {
              x3 = 92;
              break;
            }
            case MUL: {
              x3 = 89;
              break;
            }
            default: {
              x3 = 94;
            }
          }
          rm(gen, (x4 | x3) >>> 0, 0, l, r);
          genRelease(gen, r);
          return l;
        }
        const r = own(gen, d.a, hint);
        rr(gen, 247, x64Wide(d.ty), d.op === NEG ? 3 : 2, r);
        return r;
      }
      const r = own(gen, d.a, hint);
      const m = gen.masks + (d.op === NEG ? 0 : 32) + (d.ty === F32 ? 0 : 16);
      rm(gen, E0F | (d.op === NEG ? 87 : 84), 0, r, mem(RIP, m | 0));
      return r;
    }
    const r = dst(gen, I64, hint);
    mov(gen, I64, r, d.op === SPSAVE ? X64_RSP : RBP);
    return r;
  }
}

/** `near` is the operand that may lie near the code. */
export function putTogether(gen: Gen, pattern: u32, bound: Bound[], boundFrom: usize, boundTo: usize, near: Op): void {
  const manner = new Manner(gen.hasVex, gen.rules.scratch, R11);
  let result: [Bytes, u32] | ThrownDiagnostic;
  try {
    result = encode(gen.link, pattern, bound, boundFrom, boundTo, manner);
  } catch (e) {
    if (!(e instanceof ThrownDiagnostic)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownDiagnostic)) {
    const bytes: Bytes = result[0];
    const distanceAt = result[1];
    const end = gen.pc + bytes.length;
    const start = gen.pc;
    if (end > gen.code.length) gen.code.resize(end + 0x4000, 0);
    gen.code.room.set(bytes, start);
    gen.pc = end;
    if (distanceAt !== 0) {
      const distance = ((near.disp >>> 0) - genHere(gen)) >>> 0;
      const at = start + distanceAt;
      const place: Bytes = gen.code.room.subarray(at, at + 4);
      store32(place, 0, (distance + load32(place, 0)) >>> 0);
      genNoteDistance(gen, gen.origin + (start >>> 0) + distanceAt, near);
      return;
    }
    return;
  }
  const error = result.error;
  fail(gen.link, error.message);
}

/** Where an instruction can read the value without a register. */
export function placeToRead(gen: Gen, x: Node): Op | null {
  if (x.op === LOAD && (x.fl & F_VOL) === 0 && (x.c === ALIGNED || gen.hasVex || x.x !== V128)) return x.x >= I32 ? addr(gen, x.a) : null;
  if (x.op === VAR && gen.vars[x.a].reg === NOREG && x.x >= I32) {
    const v = gen.vars[x.a];
    return gen.hasVex || x.x !== V128 || (gen.fp === RBP && 0 + (v.off % 16) === 0) ? mem(gen.fp, v.off) : null;
  }
  return null;
}

export function instruction(gen: Gen, d: Node, hint: u8): u8 {
  "use noinline";
  const p = patternsAt(gen.link.patterns, d.a);
  const count = d.c;
  if ((p.effects & P_KEEPS_BITS) !== 0) return val(gen, x(gen, d.b), hint);
  const at: Gc<Op[]> = filled<Op>(7, imm(0));
  const types: Bytes = zeros(7);
  const hows: Gc<u32[]> = filled<u32>(7, 0);
  const kept2: Gc<(Op | null)[]> = filled<Op | null>(7, null);
  let isTied: boolean = false;
  let isApart: boolean = false;
  const all = operandsInOrder(gen.nodes, gen.extra, d);
  for (const item of all) {
    const n = x(gen, d.b + (item >>> 0));
    const how = patternsHow(gen.link.patterns, p, p.results + (item >>> 0));
    const x2 = gen.nodes[n];
    const continues = (how & H_CONTINUES) !== 0 && !((how & H_UNLESS_VEX) !== 0 && gen.hasVex);
    isTied ||= continues;
    isApart ||= (how & H_APART) !== 0;
    types[item] = x2.ty;
    hows[item] = how;
    if ((how & H_NUMBER) !== 0 && x2.op === CONST) {
      at[item] = imm(x2.b | 0);
      continue;
    }
    if ((how & (H_NUMBER | H_OR_REGISTER)) === H_NUMBER) {
      fail(gen.link, HAS_TO_BE_CONSTANT);
      return NONE;
    }
    for (let j = 0; j < count; j++) {
      const o = at[j];
      if (!(isTemp(gen, o.base) || isTemp(gen, o.index)) || kept2[j] !== null) continue;
      if (!crowds(gen, x2)) {
        const next = spare(gen, I64) === 0 ? collapse(gen, o) : o;
        at[j] = next;
      } else if (o.k === K_REG) {
        const next = spillReg(gen, types[j], o.base);
        kept2[j] = next;
      } else if ((hows[j] & H_MEMORY) !== 0) {
        lea(gen, W, R11, o);
        genRelease(gen, o);
        const next = spillReg(gen, I64, R11);
        kept2[j] = next;
      } else {
        genRelease(gen, o);
        const r = loadAny(gen, types[j], NONE, o);
        const next = spillReg(gen, types[j], r);
        kept2[j] = next;
      }
    }
    let x3: Op;
    if ((how & H_MEMORY) !== 0) {
      const m = addr(gen, n);
      if (m.base === RIP) {
        const r = alloc(gen, I64);
        lea(gen, W, r, m);
        x3 = mem(r, 0);
      } else {
        x3 = m;
      }
    } else {
      done2: {
        if ((how & H_OR_MEMORY) !== 0) {
          const m: Op | null = placeToRead(gen, x2);
          if (m !== null) {
            x3 = m;
            break done2;
          }
        }
        const isWanted = continues && isTemp(gen, hint);
        x3 = reg(val(gen, n, isWanted ? hint : NONE));
      }
    }
    at[item] = x3;
  }
  for (let i = 0; i < 7; i++) {
    const s = kept2[i];
    if (s !== null) {
      const r = loadAny(gen, types[i], NONE, s);
      at[i] = (hows[i] & H_MEMORY) !== 0 ? mem(r, 0) : reg(r);
    }
  }
  const mayBeLost = (o: Op): boolean => o.k === K_REG && (isTemp(gen, o.base) || o.base === hint);
  if (isTied && (p.effects & P_COMMUTES) !== 0 && !mayBeLost(at[0]) && mayBeLost(at[1])) swap(at, 0, 1);
  const from = bitOf(isTied);
  const pair: [usize, usize] = [from, count];
  const from2 = pair[0];
  const to = pair[1];
  const isRead = anyFrom(from2, to, i => opUses(at[i], hint));
  const ifUnused = isRead ? NONE : hint;
  let r: u8 = NONE;
  if (isTied) {
    r = at[0].base;
    if (!isTemp(gen, r) && r !== (isApart ? ifUnused : hint)) {
      r = dst(gen, d.ty, ifUnused);
      mov(gen, types[0], r, at[0].base);
      at[0] = reg(r);
    }
  } else if (p.results !== 0 && (isApart || (patternsHow(gen.link.patterns, p, 0) & H_APART) !== 0)) {
    r = dst(gen, d.ty, ifUnused);
  }
  for (let i = from; i < count; i++) {
    const it = at[i];
    genRelease(gen, it);
  }
  if (p.results !== 0 && r === NONE) r = dst(gen, d.ty, hint);
  const all2: Gc<Bound[]> = filled<Bound>(8, bound(reg(r), d.ty));
  for (let i = 0; i < count; i++) {
    all2[1 + i] = bound(at[i], types[i]);
  }
  let found: Op | null = null;
  for (const item of at) {
    if (item.base === RIP) {
      found = item;
      break;
    }
  }
  const from3 = 1 - p.results;
  const to2 = 1 + count;
  putTogether(gen, d.a, all2, from3, to2, found ?? at[0]);
  return r;
}

/** What may have been compiled without VEX is about to run. */
export function clearUpperHalves(gen: Gen): void {
  "use inline";
  if (gen.avoidsSse !== 0) {
    bytes(gen, 0x77f8c5n, 3);
    return;
  }
}

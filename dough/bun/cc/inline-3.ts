// Made by tools/from-rust/cc.sh.
import { bitOf, i64, wrapI64 } from "dough";
import { AGAIN, ASM, ATOMIC, CALL, CALL_DIRECT, CMP, CMPXCHG, CONST, COPY, C_NEG } from "./constants.ts";
import {
  EXT,
  FCONST,
  FENCE,
  FN_ASM,
  FRAMEADDR,
  F_SIDE,
  F_VOL,
  GADDR,
  HAS_CODE,
  INSN,
  IR_COMMA,
  IR_NOT,
  IR_OPAQUE,
  LADDR,
  LOAD,
} from "./constants-2.ts";
import { NEG, NOP, NOREG, ORDERED, POSTSET, RMW, SELECT, SETVAR, SEXT, SPSAVE, SQRT, STORE } from "./constants-3.ts";
import { TRAP, TRUNC, UNSEEN, VAR, V_ESCAPES, V_VOLATILE, ZERO, ZEXT } from "./constants-4.ts";
import { Cloner } from "./records-2.ts";
import { Tu } from "./records-7.ts";
import { instructionFrom } from "./vector-lanes.ts";
import { uVecAddNode } from "./util.ts";
import { irResolve, labelsOfAsm, nodeImm } from "./ir.ts";
import { patternsAt } from "./asm-pattern.ts";
import { comma, convert, gaddr, iconst, isConst, laddr, load, loadAtomic, mk, mk2, setVar, store, un, varNode } from "./expr.ts";
import { binWith, cmp, constantAt, negate, tuCopy, zero } from "./expr-2.ts";
import { trunc, tuExt, widen } from "./expr-3.ts";
import { emitCall } from "./expr-6.ts";
import { copyOfAsm } from "./asm-statement-3.ts";
import { select } from "./builtin.ts";

export function cloneNode(tu: Tu, c: Cloner, n: u32): u32 {
  const d = c.t.ir.nodes[n];
  matched: {
    switch (d.op) {
      case NOP: {
        return 0;
      }
      case VAR: {
        if (tu.subst[c.map + d.a] !== 0) return tu.subst[c.map + d.a];
        return varNode(tu, d.a + c.var0);
      }
      case LADDR: {
        return laddr(tu, d.a + c.var0, d.b | 0);
      }
      case CONST:
      case FCONST:
      case GADDR:
      case FENCE:
      case TRAP: {
        return uVecAddNode(tu.ir.nodes, d);
      }
      case SETVAR:
      case POSTSET: {
        const v = cloneNode(tu, c, d.b);
        const s = setVar(tu, d.a + c.var0, v);
        tu.ir.nodes[s] = tu.ir.nodes[s].withOp(d.op);
        const var_ = c.t.ir.vars[d.a].copy();
        const uses = c.t.uses.room[d.a];
        const isKnown =
          isConst(tu, v) &&
          tu.ir.nodes[v].ty === var_.mt &&
          (uses & UNSEEN) === 0 &&
          (var_.fl & (V_VOLATILE | V_ESCAPES)) === 0 &&
          var_.reg === NOREG &&
          (c.t.f.flags & FN_ASM) === 0;
        const at = c.map + d.a;
        tu.subst[at] = isKnown ? v : 0;
        if (isKnown && (uses & AGAIN) !== 0) tu.assigned.push(c.map + d.a);
        return s;
      }
      case CALL: {
        const x = c.t.ir.extra;
        const base = tu.args.length;
        const end = d.c;
        for (let i = 0; i < end; i++) {
          const a = cloneNode(tu, c, x[d.b + 4 + i * 2]);
          tu.args.push(a);
          tu.args.push(x[d.b + 5 + i * 2]);
        }
        const target = (d.x & CALL_DIRECT) !== 0 ? gaddr(tu, d.a, 0n) : cloneNode(tu, c, d.a);
        let result: u32 = x[d.b + 2];
        if (result !== 0) {
          result += c.var0;
          laddr(tu, result, 0);
        }
        return emitCall(tu, target, base, d.x & (~CALL_DIRECT & 255), d.ty, x[d.b], x[d.b + 1], result, x[d.b + 3] & 255);
      }
      case ASM: {
        if (d.x === HAS_CODE) {
          const nodes: Gc<u32[]> = [];
          const labels: Gc<u32[]> = [];
          const ir = c.t.ir;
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
                const it = d.b;
                nodes.push(cloneNode(tu, c, it));
                break matched2;
              }
              case CALL: {
                const from = bitOf((d.x & CALL_DIRECT) !== 0);
                const end = d.c + 1;
                for (let i = from; i < end; i++) {
                  const it = i === 0 ? d.a : ir.extra[d.b + 2 + i * 2];
                  nodes.push(cloneNode(tu, c, it));
                }
                break matched2;
              }
              case ASM: {
                if (d.x === HAS_CODE) {
                  const end = d.c + 1;
                  for (let i = 1; i < end; i++) {
                    const it = ir.extra[d.b + i];
                    nodes.push(cloneNode(tu, c, it));
                  }
                  break matched2;
                }
                break;
              }
              case INSN: {
                const end = d.c;
                for (let i = 0; i < end; i++) {
                  const it = ir.extra[d.b + i];
                  nodes.push(cloneNode(tu, c, it));
                }
                break matched2;
              }
              case SELECT:
              case CMPXCHG: {
                const all: u32[] = [d.a, d.b, d.c];
                for (const it of all) {
                  nodes.push(cloneNode(tu, c, it));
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
                for (const it of all) {
                  nodes.push(cloneNode(tu, c, it));
                }
                break matched2;
              }
            }
            const it = d.a;
            nodes.push(cloneNode(tu, c, it));
          }
          const all = labelsOfAsm(ir.extra, d);
          for (const l of all) {
            const at = c.seen + irResolve(ir.alias, l);
            tu.subst[at] += 2;
            labels.push(l + c.label0);
          }
          return copyOfAsm(tu, d.a, nodes, labels);
        }
        break;
      }
      case INSN: {
        const base = tu.args.length;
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
              const it = d.b;
              const n2 = cloneNode(tu, c, it);
              tu.args.push(n2);
              break matched2;
            }
            case CALL: {
              const from = bitOf((d.x & CALL_DIRECT) !== 0);
              const end = d.c + 1;
              for (let i = from; i < end; i++) {
                const it = i === 0 ? d.a : c.t.ir.extra[d.b + 2 + i * 2];
                const n2 = cloneNode(tu, c, it);
                tu.args.push(n2);
              }
              break matched2;
            }
            case ASM: {
              if (d.x === HAS_CODE) {
                const end = d.c + 1;
                for (let i = 1; i < end; i++) {
                  const it = c.t.ir.extra[d.b + i];
                  const n2 = cloneNode(tu, c, it);
                  tu.args.push(n2);
                }
                break matched2;
              }
              break;
            }
            case INSN: {
              const end = d.c;
              for (let i = 0; i < end; i++) {
                const it = c.t.ir.extra[d.b + i];
                const n2 = cloneNode(tu, c, it);
                tu.args.push(n2);
              }
              break matched2;
            }
            case SELECT:
            case CMPXCHG: {
              const all: u32[] = [d.a, d.b, d.c];
              for (const it of all) {
                const n2 = cloneNode(tu, c, it);
                tu.args.push(n2);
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
              for (const it of all) {
                const n2 = cloneNode(tu, c, it);
                tu.args.push(n2);
              }
              break matched2;
            }
          }
          const it = d.a;
          const n2 = cloneNode(tu, c, it);
          tu.args.push(n2);
        }
        const end = patternsAt(tu.g.link.patterns, d.a).results;
        for (let i = 1; i < end; i++) {
          tu.args.push(c.t.ir.extra[d.b + d.c + i - 1] + c.var0);
        }
        return instructionFrom(tu, d.a, d.ty, base);
      }
      case SELECT:
      case CMPXCHG: {
        const a = cloneNode(tu, c, d.a);
        const x = cloneNode(tu, c, d.b);
        const y = cloneNode(tu, c, d.c);
        if (d.op === SELECT) return select(tu, a, x, y);
        return mk(tu, CMPXCHG, d.ty, d.fl, d.x, a, x, y);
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
        const a = cloneNode(tu, c, d.a);
        const b = cloneNode(tu, c, d.b);
        switch (d.op) {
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
          case 28: {
            return binWith(tu, d.op, d.ty, d.x, a, b);
          }
          case CMP: {
            const n2 = cmp(tu, d.x & (~C_NEG & 255), a, b);
            if (d.c !== 0 && tu.ir.nodes[n2].op === CMP) tu.ir.nodes[n2] = tu.ir.nodes[n2].withC(d.c);
            if ((d.x & C_NEG) === 0) return n2;
            return negate(tu, n2);
          }
          case IR_COMMA: {
            return comma(tu, a, b);
          }
          case COPY: {
            return tuCopy(tu, a, b, i64(d.c));
          }
          case STORE: {
            const s = store(tu, d.x, a, b, (d.fl & F_VOL) !== 0);
            tu.ir.nodes[s] = tu.ir.nodes[s].withC(d.c);
            return s;
          }
          default: {
            return mk2(tu, d.op, d.ty, d.fl & (d.op === ATOMIC ? 62 : 14), d.x, a, b, d.c);
          }
        }
        break matched;
      }
    }
    const a = cloneNode(tu, c, d.a);
    {
      switch (d.op) {
        case LOAD: {
          if (d.c === ORDERED) return loadAtomic(tu, d.x, a);
          if ((d.fl & F_VOL) === 0) {
            const known: u32 | null = constantAt(tu, d.x, a);
            if (known !== null) return known;
          }
          const n2 = load(tu, d.x, a, (d.fl & F_VOL) !== 0);
          tu.ir.nodes[n2] = tu.ir.nodes[n2].withC(d.c);
          return n2;
        }
        case 42:
        case 43:
        case 44:
        case 45:
        case 46:
        case SQRT: {
          const n2 = convert(tu, d.op, d.ty, a);
          if (tu.ir.nodes[n2].op === d.op) tu.ir.nodes[n2] = tu.ir.nodes[n2].withX(d.x);
          return n2;
        }
        case EXT: {
          return tuExt(tu, d.x, a);
        }
        case SEXT:
        case ZEXT: {
          return widen(tu, a, d.op === ZEXT);
        }
        case TRUNC: {
          return trunc(tu, a);
        }
        case ZERO: {
          const z = zero(tu, a, i64(d.c));
          tu.ir.nodes[z] = tu.ir.nodes[z].withB(d.b);
          return z;
        }
        case NEG:
        case IR_NOT: {
          if (isConst(tu, a)) return iconst(tu, d.ty, d.op === NEG ? wrapI64(0n - nodeImm(tu.ir.nodes[a])) : ~nodeImm(tu.ir.nodes[a]));
          break;
        }
      }
      const r = un(tu, d.op, d.ty, d.x, a);
      tu.ir.nodes[r] = tu.ir.nodes[r].withFl(tu.ir.nodes[r].fl | (d.fl & F_SIDE));
      return r;
    }
  }
}

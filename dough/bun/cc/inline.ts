// Made by tools/from-rust/cc.sh.
import { bitOf, i64, u64 } from "dough";
import { filled, truncate, wrappingSub } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { allFrom, at2, with2 } from "../rust/lists.ts";
import { saturatingMulU32 } from "../rust/integers.ts";
import { AGAIN, AGG, ASM, ATOMIC, B_BUSY, B_REFUSED, CALL, CALL_DIRECT, CMP, CMPXCHG, COME_BACK_TO, COPY } from "./constants.ts";
import {
  FENCE,
  FN_ALLOCA,
  FN_FRAME,
  FN_LABELADDR,
  FN_LOOPS,
  FN_NEEDS_CONSTANTS,
  FN_NO_TIER,
  FN_PUTS_OFF,
  FN_TOO_DEEP,
  FN_TWICE,
  FN_VARARG,
  FRAMEADDR,
  F_SIDE,
  GADDR,
  G_DEFINED,
  HAS_CODE,
  INSN,
  IR_COMMA,
  IR_OPAQUE,
  LADDR,
  LOAD,
} from "./constants-2.ts";
import {
  MOST_TEMPLATES_BEING_READ,
  NOREG,
  ONCE,
  PASSED,
  POSTSET,
  READ,
  RMW,
  SELECT,
  SETVAR,
  SF_ALWAYS_INLINE,
  SF_NOINLINE,
  SPSAVE,
  STORE,
} from "./constants-3.ts";
import { S_BRF, S_BRT, S_JMP, S_LABEL, S_NOP, S_SCOPE, S_SWITCH, TRAP, UNOPTIMIZED, UNSEEN, VAR, WRITTEN } from "./constants-4.ts";
import { Ex } from "./records-2.ts";
import { Ir } from "./records-4.ts";
import { Patterns } from "./records-5.ts";
import { Template } from "./records-6.ts";
import { Tu } from "./records-7.ts";
import { beginBody } from "./stmt.ts";
import { functionBody } from "./stmt-3.ts";
import { beginLate, endLate } from "./stmt-4.ts";
import { irResolve, irWithRoom } from "./ir.ts";
import { patternsAt } from "./asm-pattern.ts";
import { featuresFor } from "./features.ts";
import { mayNeedConstants } from "./asm-statement-3.ts";
import { isWide } from "./types.ts";
import { turnInto, unit } from "./unit.ts";

/** Operands lie ahead of what is done with them. */
export function irIsDeeperThan(ir: Ir, limit: u32): boolean {
  if (ir.nodes.length <= limit) return false;
  const depths: Gc<u32[]> = filled<u32>(ir.nodes.length, 0);
  let found: boolean = false;
  for (let item = 0; item < ir.nodes.length; item++) {
    const d = ir.nodes[item];
    let depth: u32 = 1;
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
          depth = Math.max(depth, depths[c] + 1);
          break matched;
        }
        case CALL: {
          const from = bitOf((d.x & CALL_DIRECT) !== 0);
          const end = d.c + 1;
          for (let i = from; i < end; i++) {
            const c = i === 0 ? d.a : ir.extra[d.b + 2 + i * 2];
            depth = Math.max(depth, depths[c] + 1);
          }
          break matched;
        }
        case ASM: {
          if (d.x === HAS_CODE) {
            const end = d.c + 1;
            for (let i = 1; i < end; i++) {
              const c = ir.extra[d.b + i];
              depth = Math.max(depth, depths[c] + 1);
            }
            break matched;
          }
          break;
        }
        case INSN: {
          const end = d.c;
          for (let i = 0; i < end; i++) {
            const c = ir.extra[d.b + i];
            depth = Math.max(depth, depths[c] + 1);
          }
          break matched;
        }
        case SELECT:
        case CMPXCHG: {
          const all: u32[] = [d.a, d.b, d.c];
          for (const c of all) {
            depth = Math.max(depth, depths[c] + 1);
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
            depth = Math.max(depth, depths[c] + 1);
          }
          break matched;
        }
      }
      const c = d.a;
      depth = Math.max(depth, depths[c] + 1);
    }
    depths[item] = depth;
    if (depth > limit) {
      found = true;
      break;
    }
  }
  return found;
}

export function templateSurvey(template: Template, patterns: Patterns, uses: Bytes, n: u32, early: boolean, reads: boolean): void {
  const d = template.ir.nodes[n];
  switch (d.op) {
    case VAR: {
      uses[d.a] = (uses[d.a] & (WRITTEN | AGAIN | UNSEEN)) | ((uses[d.a] & (ONCE | READ)) === 0 && early ? ONCE : READ);
      break;
    }
    case LADDR: {
      uses[d.a] |= reads && template.ir.vars[d.a].mt === AGG ? READ : WRITTEN | UNSEEN;
      break;
    }
    case SETVAR:
    case POSTSET: {
      uses[d.a] |= ((uses[d.a] & WRITTEN) << 1) | WRITTEN;
      break;
    }
    case CALL: {
      uses[template.ir.extra[d.b + 2]] |= UNSEEN;
      break;
    }
    case INSN: {
      const end = patternsAt(patterns, d.a).results;
      for (let i = 1; i < end; i++) {
        uses[template.ir.extra[d.b + d.c + i - 1]] |= UNSEEN;
      }
      break;
    }
  }
  const early2 = early && !(d.op === SETVAR && template.ir.vars[d.a].reg !== NOREG);
  let isFirst: boolean = true;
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
        const old = isFirst;
        isFirst = false;
        const reads2 = d.op === LOAD || d.op === (old ? IR_OPAQUE : COPY);
        templateSurvey(template, patterns, uses, c, early2 && (d.op !== SELECT || old), reads2);
        break matched;
      }
      case CALL: {
        const from = bitOf((d.x & CALL_DIRECT) !== 0);
        const end = d.c + 1;
        for (let i = from; i < end; i++) {
          const c = i === 0 ? d.a : template.ir.extra[d.b + 2 + i * 2];
          const old = isFirst;
          isFirst = false;
          const reads2 = d.op === LOAD || d.op === (old ? IR_OPAQUE : COPY);
          templateSurvey(template, patterns, uses, c, early2 && (d.op !== SELECT || old), reads2);
        }
        break matched;
      }
      case ASM: {
        if (d.x === HAS_CODE) {
          const end = d.c + 1;
          for (let i = 1; i < end; i++) {
            const c = template.ir.extra[d.b + i];
            const old = isFirst;
            isFirst = false;
            const reads2 = d.op === LOAD || d.op === (old ? IR_OPAQUE : COPY);
            templateSurvey(template, patterns, uses, c, early2 && (d.op !== SELECT || old), reads2);
          }
          break matched;
        }
        break;
      }
      case INSN: {
        const end = d.c;
        for (let i = 0; i < end; i++) {
          const c = template.ir.extra[d.b + i];
          const old = isFirst;
          isFirst = false;
          const reads2 = d.op === LOAD || d.op === (old ? IR_OPAQUE : COPY);
          templateSurvey(template, patterns, uses, c, early2 && (d.op !== SELECT || old), reads2);
        }
        break matched;
      }
      case SELECT:
      case CMPXCHG: {
        const all: u32[] = [d.a, d.b, d.c];
        for (const c of all) {
          const old = isFirst;
          isFirst = false;
          const reads2 = d.op === LOAD || d.op === (old ? IR_OPAQUE : COPY);
          templateSurvey(template, patterns, uses, c, early2 && (d.op !== SELECT || old), reads2);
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
          const old = isFirst;
          isFirst = false;
          const reads2 = d.op === LOAD || d.op === (old ? IR_OPAQUE : COPY);
          templateSurvey(template, patterns, uses, c, early2 && (d.op !== SELECT || old), reads2);
        }
        break matched;
      }
    }
    const c = d.a;
    const old = isFirst;
    isFirst = false;
    const reads2 = d.op === LOAD || d.op === (old ? IR_OPAQUE : COPY);
    templateSurvey(template, patterns, uses, c, early2 && (d.op !== SELECT || old), reads2);
  }
}

/** Reads the function if that has not been done yet. */
export function templateOf(tu: Tu, body: u32): Template | null {
  "use noinline";
  const b = tu.g.bodies[body].copy();
  if ((b.state & (B_BUSY | B_REFUSED)) !== 0) return null;
  const tier = bitOf(tu.g.tier.isOptimizing);
  if (at2(b.templates, tier) === 0) {
    if (tu.g.templatesBeingRead === MOST_TEMPLATES_BEING_READ) return null;
    tu.g.bodies[body].state |= B_BUSY;
    tu.g.templatesBeingRead++;
    const me = turnInto(tu, b.tu);
    const t = readTemplate(tu, body);
    turnInto(tu, me);
    tu.g.templatesBeingRead--;
    tu.g.bodies[body].state &= ~B_BUSY & 255;
    if ((t.f.flags & (FN_VARARG | FN_TWICE | FN_ALLOCA | FN_LABELADDR | FN_FRAME | FN_TOO_DEEP)) !== 0) {
      tu.g.bodies[body].state |= B_REFUSED;
      return null;
    }
    tu.g.templates.push(t);
    tu.g.bodies[body].templates = with2(tu.g.bodies[body].templates, tier, tu.g.templates.length);
  }
  return tu.g.templates[at2(tu.g.bodies[body].templates, tier) - 1];
}

/** A declaration may disagree with the definition, above all in another translation unit. */
export function shapeOf(tu: Tu, function_: u32): Gc<[u8, boolean, i64][]> {
  const f = tu.types[function_ >>> 2];
  const all: u32[] = [f.base];
  const from = f.first;
  const to = from + f.n;
  const all2: Gc<u32[]> = [];
  for (const item of all) {
    all2.push(item);
  }
  for (let i = from; i < to; i++) {
    all2.push(tu.params[i].ty);
  }
  const all3 = all2;
  const all4: Gc<[u8, boolean, i64][]> = [];
  for (const item of all3) {
    all4.push([tu.types[item >>> 2].mt, isWide(tu, item), tu.types[item >>> 2].size]);
  }
  return all4;
}

export function fits(tu: Tu, t: Template, function_: u32): boolean {
  const all = shapeOf(tu, function_);
  const count = all.length;
  return (
    count === t.shape.length &&
    allFrom(0, count, i => {
      const pair: [u8, boolean, i64] = all[i];
      const pair2: [u8, boolean, i64] = t.shape[i];
      return pair[0] === pair2[0] && pair[1] === pair2[1] && pair[2] === pair2[2];
    })
  );
}

export function readTemplate(tu: Tu, body: u32): Template {
  "use noinline";
  const b = tu.g.bodies[body].copy();
  const next = tu.g.spare.length > 0 ? tu.g.spare.pop()! : irWithRoom();
  const old = tu.ir;
  tu.ir = next;
  const labels = tu.g.link.labels.length;
  const features = tu.f.features;
  const state = beginLate(tu, b);
  beginBody(tu, b);
  tu.f.template = true;
  tu.f.features = features;
  const f = functionBody(tu, b.sym, b.ty, body);
  endLate(tu, state);
  truncate(tu.g.link.labels, labels);
  const old2 = tu.ir;
  tu.ir = old;
  const x = old2.clone();
  const x2 = f.copy();
  const x3 = old2.nodes.length + old2.stmts.length;
  let sum: u64 = 0n;
  for (const item of old2.vars) {
    sum = sum + u64(item.size);
  }
  const all = shapeOf(tu, b.ty);
  const t = new Template(x, x2, x3, sum, new Buf(), new Buf(), all);
  tu.g.spare.push(old2);
  const uses = Buf.filled(t.ir.vars.length, 0);
  let early: boolean = true;
  for (const s of t.ir.stmts) {
    if (s.op === S_NOP || s.op === S_SCOPE || (f.flags & FN_TOO_DEEP) !== 0) continue;
    if (s.op !== S_LABEL && s.op !== S_JMP) {
      const d = t.ir.nodes[s.a];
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
            early &&= (t.ir.nodes[c].fl & F_SIDE) === 0;
            break matched;
          }
          case CALL: {
            const from = bitOf((d.x & CALL_DIRECT) !== 0);
            const end = d.c + 1;
            for (let i = from; i < end; i++) {
              const c = i === 0 ? d.a : t.ir.extra[d.b + 2 + i * 2];
              early &&= (t.ir.nodes[c].fl & F_SIDE) === 0;
            }
            break matched;
          }
          case ASM: {
            if (d.x === HAS_CODE) {
              const end = d.c + 1;
              for (let i = 1; i < end; i++) {
                const c = t.ir.extra[d.b + i];
                early &&= (t.ir.nodes[c].fl & F_SIDE) === 0;
              }
              break matched;
            }
            break;
          }
          case INSN: {
            const end = d.c;
            for (let i = 0; i < end; i++) {
              const c = t.ir.extra[d.b + i];
              early &&= (t.ir.nodes[c].fl & F_SIDE) === 0;
            }
            break matched;
          }
          case SELECT:
          case CMPXCHG: {
            const all2: u32[] = [d.a, d.b, d.c];
            for (const c of all2) {
              early &&= (t.ir.nodes[c].fl & F_SIDE) === 0;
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
            const all2: u32[] = [d.a, d.b];
            for (const c of all2) {
              early &&= (t.ir.nodes[c].fl & F_SIDE) === 0;
            }
            break matched;
          }
        }
        const c = d.a;
        early &&= (t.ir.nodes[c].fl & F_SIDE) === 0;
      }
      templateSurvey(t, tu.g.link.patterns, uses.bytes(), s.a, early, false);
    }
    early = false;
  }
  const end = t.f.nparams;
  for (let i = 0; i < end; i++) {
    const v = t.ir.extra[t.f.params + i * 4];
    uses.room[v] |= (uses.room[v] & WRITTEN) << 1;
  }
  const places = Buf.filled(t.ir.alias.length, 0);
  for (const s of t.ir.stmts) {
    const jump = (l: u32): void => {
      const l2 = irResolve(t.ir.alias, l);
      places.room[l2] |= (places.room[l2] << 1) & 255 & COME_BACK_TO;
    };
    switch (s.op) {
      case S_JMP:
      case S_BRT:
      case S_BRF: {
        jump(s.b);
        break;
      }
      case S_SWITCH: {
        jump(s.c);
        const end2 = t.ir.extra[s.b];
        for (let i = 0; i < end2; i++) {
          jump(t.ir.extra[s.b + 5 + i * 5]);
        }
        break;
      }
      case S_LABEL: {
        places.room[s.a] |= PASSED;
        break;
      }
    }
  }
  t.uses = uses;
  t.places = places;
  return t;
}

export function inlineCandidate(tu: Tu, callee: Ex): Template | null {
  "use inline";
  const d = tu.ir.nodes[callee.n];
  if (d.op !== GADDR) return null;
  const s = tu.g.link.syms[d.a];
  if (s.body === 0) return null;
  let holds = tu.g.tier.readsAgain && (s.fl & G_DEFINED) === 0;
  if (holds) {
    const pair: [u32, u32] = tu.g.bodies[s.body].templates;
    holds = pair[0] === 0 && pair[1] === 0;
  }
  if (holds) return null;
  return worthInlining(tu, s.body);
}

export function worthInlining(tu: Tu, body: u32): Template | null {
  "use noinline";
  const b = tu.g.bodies[body].copy();
  const o = tu.g.tuning;
  const unit2 = unit(tu, b.tu);
  const fl = unit2.syms[b.sym].fl;
  const reserved = unit2.asm.reserved;
  const ofCallee = featuresFor(unit2, b.sym);
  const missing = ofCallee.and(tu.f.features.or(tu.g.featuresOfMachine).not());
  const limit = (fl & SF_ALWAYS_INLINE) !== 0 ? o.inlineAlways : o.inline;
  const mayHaveTo = (fl & SF_ALWAYS_INLINE) !== 0 && mayNeedConstants(tu);
  const before = tu.f.flags;
  if ((fl & SF_ALWAYS_INLINE) !== 0 && o.counts) tu.f.flags = (tu.f.flags | FN_PUTS_OFF) >>> 0;
  const isUnoptimized = !ofCallee.or(tu.f.features).and(UNOPTIMIZED).isZero();
  if (
    (fl & SF_NOINLINE) !== 0 ||
    ((!missing.isZero() || isUnoptimized) && (fl & SF_ALWAYS_INLINE) === 0) ||
    (!mayHaveTo && (b.bytes > saturatingMulU32(limit, 24) || b.size > limit)) ||
    !reserved.and(tu.asm.reserved.not()).isZero() ||
    tu.depth === 0 ||
    tu.inStatic !== 0 ||
    (tu.ir.nodes.length > 0x30d40 && !tu.g.tier.isOptimizing)
  )
    return null;
  const unwelcome = (o.counts ? FN_LOOPS : 0) | (tu.g.tier.isOptimizing || tu.g.tier.readsAgain ? FN_NO_TIER : 0);
  const at = wrappingSub(b.templates[0], 1);
  const first: Template | null = at < tu.g.templates.length ? tu.g.templates[at] : null;
  const flags = first !== null ? first.f.flags : 0;
  const x: Template | null = templateOf(tu, body);
  const template: Template | null =
    x !== null &&
    (((x.f.flags | flags) & FN_NEEDS_CONSTANTS) !== 0 ||
      (x.size <= limit && (x.f.flags & unwelcome) === 0 && ((fl & SF_ALWAYS_INLINE) !== 0 || x.ir.vars.every(x2 => x2.size < 0x1000))))
      ? x
      : null;
  if (template !== null) tu.f.flags = (tu.f.flags & (before | ~FN_PUTS_OFF)) >>> 0;
  return template;
}

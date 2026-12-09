// Made by tools/from-rust/cc.sh.
import { bitOf, i64, u64 } from "dough";
import { Ref, filled } from "../rust/core.ts";
import { Buf } from "./own/buf.ts";
import { positionFrom, rotate } from "../rust/lists.ts";
import { rotateLeftU32 } from "../rust/integers.ts";
import {
  ADD,
  AGG,
  AND,
  ARM64_FIRST_FPR,
  ARM64_REGISTER_OF_TARGET,
  ASM,
  ATOMIC,
  A_GPR,
  CALL,
  CALL_DIRECT,
  CMP,
  CMPXCHG,
  COMPARES_PLACE_IN_FRAME_FRAME,
  COPY,
  C_NE,
  DISPATCH,
} from "./constants.ts";
import {
  FENCE,
  FN_ASKS,
  FN_ASM,
  FN_CALLS,
  FN_COMPARES_WORDS,
  FN_ENTRY_POINT,
  FN_FRAME,
  FN_LABELADDR,
  FN_LOOPS,
  FN_NO_TIER,
  FN_VARARG,
  FRAMEADDR,
  GADDR,
  G_DEFINED,
  G_LABELS,
  HAS_CODE,
  I64,
  INSN,
  IR_COMMA,
  IR_OPAQUE,
  LADDR,
  LOAD,
} from "./constants-2.ts";
import { NOREG, OFFSET_OF_WIDE_VECTORS, POSTSET, RMW, SELECT, SETVAR, SPSAVE, STORE } from "./constants-3.ts";
import {
  S_EVAL,
  S_IJMP,
  S_JMP,
  S_LABEL,
  S_NOP,
  S_RET2,
  S_SCOPE,
  THROUGH_WORD,
  TRAP,
  V128,
  VAR,
  VARIABLE,
  V_ADDR,
  V_VOLATILE,
  X64_FIRST_FPR,
  X64_REGISTER_OF_TARGET,
} from "./constants-4.ts";
import { Arch } from "./records.ts";
import { Depths } from "./records-2.ts";
import { FnIr } from "./records-3.ts";
import { Home, Job, Link, Node } from "./records-4.ts";
import { TierEntry, TierFunction, TierState } from "./records-6.ts";
import { Tu, Var } from "./records-7.ts";
import { newVar, stmt } from "./stmt.ts";
import { globalPlaceOf } from "./program.ts";
import { leaveBehind } from "./sroa-2.ts";
import { addOff, iconst, isConst, laddr, load, setVar, store, varNode } from "./expr.ts";
import { bin, tuCopy } from "./expr-2.ts";
import { isWithin, labelAheadOfLoop } from "./tier-2.ts";
import { linkName, linkStore, local } from "./link.ts";
import { aliased, defines, finalAddress, linkSlot, wantForOptimizer } from "./link-2.ts";

export function jobFunction(job: Job): TierFunction {
  const x = job.memcpyAndMemset;
  const symbolOfMemcpy = x[0];
  const symbolOfMemset = x[1];
  return new TierFunction(
    job.ir.nodes,
    job.ir.stmts,
    job.ir.vars,
    job.ir.scopes,
    job.ir.extra,
    job.ir.alias,
    job.header.copy(),
    job.labels,
    job.frameThatIsLeft,
    symbolOfMemcpy,
    symbolOfMemset,
    job.features,
    job.followsWindows,
  );
}

export function tierEntryDefault(): TierEntry {
  return new TierEntry(0, 0, 0n, 0, 0n, false);
}

export function onlyMarksPlace(d: Var): boolean {
  return (d.fl & V_ADDR) !== 0 && d.mt < AGG && d.weight === 0;
}

export function depthsDefault(): Depths {
  return new Depths(false, [], []);
}

export function depthsWhoCompares(depths: Depths): Gc<u32[]> {
  const of = (given: u32): Gc<[u32, u32][]> => {
    const all: Gc<[u32, u32][]> = [];
    for (const item of depths.results) {
      if (item[1] !== given) continue;
      all.push(item);
    }
    return all;
  };
  const all: Gc<u32[]> = [];
  for (const part of depths.toldBy) {
    const all2 = of(part);
    for (const item of all2) {
      all.push(item[0]);
    }
  }
  return all;
}

export function tierStateDefault(): TierState {
  return new TierState([], [], [], 0, 0, [], false, false, depthsDefault());
}

export function tierStateHasWork(tierState: TierState): boolean {
  return tierState.taken < tierState.entries.length;
}

export function tierStateLeaveWork(tierState: TierState): void {
  tierState.jobs.length = 0;
}

export function tierStateNumberOfEntry(tierState: TierState, func: u32, place: u32): usize | null {
  return positionFrom(0, tierState.entries.length, i => {
    const it = tierState.entries[i];
    return it.func === func && it.place === place;
  });
}

export function aimCall(link: Link, d: Ref<Node>, caller: u32): void {
  d.value = d.value.withA(aliased(link, d.value.a));
  if (!defines(link, d.value.a)) {
    d.value = d.value.withX(d.value.x | THROUGH_WORD);
    putAddressIntoSlot(link, d.value.a);
    return;
  }
  if (!link.indirect) {
    wantForOptimizer(link, d.value.a);
    return;
  }
  if (d.value.a !== caller) {
    finalAddress(link, d.value.a);
    link.considered.push(d.value.a);
    return;
  }
}

export function aimAddress(link: Link, d: Ref<Node>): void {
  d.value = d.value.withA(aliased(link, d.value.a));
  if (!defines(link, d.value.a)) {
    d.value = d.value.withX(THROUGH_WORD);
    putAddressIntoSlot(link, d.value.a);
    return;
  }
  if (!link.indirect) {
    wantForOptimizer(link, d.value.a);
    return;
  }
  finalAddress(link, d.value.a);
  link.considered.push(d.value.a);
}

export function putAddressIntoSlot(link: Link, g: u32): void {
  if (link.indirect) {
    const address: u64 = finalAddress(link, g);
    const slot = linkSlot(link, g);
    linkStore(link, slot, address);
    return;
  }
}

export function functionThatCountsAt(link: Link, counter: u32): u32 {
  const to = link.stubbed.length;
  let from: u32 = 0;
  let to2: u32 = to;
  while (to2 - from > 1) {
    const middle = 0 + Math.trunc((from + to2) / 2);
    if (link.syms[link.stubbed[middle]].slot <= counter) {
      from = middle;
    } else {
      to2 = middle;
    }
  }
  return link.stubbed[from];
}

export function namesTableOfLabels(tu: Tu, n: u32): boolean {
  const d = tu.ir.nodes[n];
  let found: boolean = d.op === GADDR && (tu.g.link.syms[d.a].fl & G_LABELS) !== 0;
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
        found ||= namesTableOfLabels(tu, c);
        break matched;
      }
      case CALL: {
        const from = bitOf((d.x & CALL_DIRECT) !== 0);
        const end = d.c + 1;
        for (let i = from; i < end; i++) {
          const c = i === 0 ? d.a : tu.ir.extra[d.b + 2 + i * 2];
          found ||= namesTableOfLabels(tu, c);
        }
        break matched;
      }
      case ASM: {
        if (d.x === HAS_CODE) {
          const end = d.c + 1;
          for (let i = 1; i < end; i++) {
            const c = tu.ir.extra[d.b + i];
            found ||= namesTableOfLabels(tu, c);
          }
          break matched;
        }
        break;
      }
      case INSN: {
        const end = d.c;
        for (let i = 0; i < end; i++) {
          const c = tu.ir.extra[d.b + i];
          found ||= namesTableOfLabels(tu, c);
        }
        break matched;
      }
      case SELECT:
      case CMPXCHG: {
        const all: u32[] = [d.a, d.b, d.c];
        for (const c of all) {
          found ||= namesTableOfLabels(tu, c);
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
          found ||= namesTableOfLabels(tu, c);
        }
        break matched;
      }
    }
    const c = d.a;
    found ||= namesTableOfLabels(tu, c);
  }
  return found;
}

/** Each compilation has tables of its own, so an address may only go from a table straight to `goto`. */
export function keepsLabelsInTables(tu: Tu): boolean {
  let found: boolean = true;
  for (const item of tu.ir.stmts) {
    let x: boolean;
    switch (item.op) {
      case S_NOP:
      case S_LABEL:
      case S_JMP:
      case S_SCOPE: {
        x = true;
        break;
      }
      case S_RET2: {
        x = !namesTableOfLabels(tu, item.a) && !namesTableOfLabels(tu, item.b);
        break;
      }
      case S_IJMP: {
        const isTable = (n: u32): boolean => tu.ir.nodes[n].op === GADDR && namesTableOfLabels(tu, n);
        const isElement = (at: Node): boolean => at.op === ADD && isTable(at.a) && !namesTableOfLabels(tu, at.b);
        const target = tu.ir.nodes[item.a];
        x = target.op === LOAD && (isTable(target.a) || isElement(tu.ir.nodes[target.a]));
        break;
      }
      default: {
        x = !namesTableOfLabels(tu, item.a);
      }
    }
    if (!x) {
      found = false;
      break;
    }
  }
  return found;
}

/** The coroutines of Tcl want to find the stack as deep as they have left it. */
export function lookForComparisonOfDepths(tu: Tu, f: FnIr): void {
  const calls = tu.ir.scopes[f.scope0].calls;
  if ((f.flags & FN_FRAME) !== 0 && f.nparams + calls === 0) tu.g.tier.depths.toldBy.push(f.func);
  if ((f.flags & FN_COMPARES_WORDS) !== 0 && ((f.flags & (FN_FRAME | FN_ASKS)) !== 0 || tu.ir.vars.some(x => onlyMarksPlace(x)))) {
    const compares = comparesPlaceInFrame(tu, f.func);
    f.flags = (f.flags | (bitOf(compares) * FN_NO_TIER)) >>> 0;
    tu.g.tier.depths.areCompared ||= compares;
    return;
  }
}

/** For being the same as another. The results of calls with which it does that are noted. */
export function comparesPlaceInFrame(tu: Tu, function_: u32): boolean {
  "use cold";
  const nodes: Gc<u32[]> = filled<u32>(tu.ir.nodes.length, 0);
  const vars: Gc<u32[]> = filled<u32>(tu.ir.vars.length, 0);
  let frame: boolean = false;
  let variable: boolean = false;
  let isUsed: boolean = false;
  for (let n = 0; n < tu.ir.nodes.length; n++) {
    const d = tu.ir.nodes[n];
    const at = d.a;
    const x = at < nodes.length ? nodes[at] : 0;
    const at6 = d.b;
    const x2 = at6 < nodes.length ? nodes[at6] : 0;
    let x3: u32;
    matched: {
      switch (d.op) {
        case FRAMEADDR: {
          x3 = COMPARES_PLACE_IN_FRAME_FRAME;
          break matched;
        }
        case LADDR: {
          x3 = bitOf(onlyMarksPlace(tu.ir.vars[d.a])) * VARIABLE;
          break matched;
        }
        case CALL: {
          if ((d.x & CALL_DIRECT) !== 0 && d.c === 0) {
            x3 = d.a;
            break matched;
          }
          break;
        }
        case VAR: {
          x3 = vars[d.a];
          break matched;
        }
        case SETVAR: {
          vars[d.a] = Math.max(x2, vars[d.a]);
          x3 = x2;
          break matched;
        }
        case IR_COMMA: {
          x3 = x2;
          break matched;
        }
        case STORE: {
          if (x !== VARIABLE) {
            x3 = x2;
            break matched;
          }
          break;
        }
        case CMP: {
          if (d.x <= C_NE && x !== x2 && !isConst(tu, d.b)) {
            const all: u32[] = [x, x2];
            for (const it of all) {
              switch (it) {
                case 0: {
                  break;
                }
                case COMPARES_PLACE_IN_FRAME_FRAME: {
                  frame = true;
                  break;
                }
                case VARIABLE: {
                  variable = true;
                  break;
                }
                default: {
                  tu.g.tier.depths.results.push([function_, it]);
                }
              }
            }
            x3 = 0;
            break matched;
          }
          x3 = 0;
          break matched;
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
            isUsed ||= nodes[c] === VARIABLE;
            break matched2;
          }
          case CALL: {
            const from = bitOf((d.x & CALL_DIRECT) !== 0);
            const end = d.c + 1;
            for (let i = from; i < end; i++) {
              const c = i === 0 ? d.a : tu.ir.extra[d.b + 2 + i * 2];
              isUsed ||= nodes[c] === VARIABLE;
            }
            break matched2;
          }
          case ASM: {
            if (d.x === HAS_CODE) {
              const end = d.c + 1;
              for (let i = 1; i < end; i++) {
                const c = tu.ir.extra[d.b + i];
                isUsed ||= nodes[c] === VARIABLE;
              }
              break matched2;
            }
            break;
          }
          case INSN: {
            const end = d.c;
            for (let i = 0; i < end; i++) {
              const c = tu.ir.extra[d.b + i];
              isUsed ||= nodes[c] === VARIABLE;
            }
            break matched2;
          }
          case SELECT:
          case CMPXCHG: {
            const all: u32[] = [d.a, d.b, d.c];
            for (const c of all) {
              isUsed ||= nodes[c] === VARIABLE;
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
              isUsed ||= nodes[c] === VARIABLE;
            }
            break matched2;
          }
        }
        const c = d.a;
        isUsed ||= nodes[c] === VARIABLE;
      }
      x3 = 0;
    }
    nodes[n] = x3;
  }
  return frame || (variable && !isUsed);
}

export function hashOfVariables(tu: Tu): u32 {
  const from = tu.namedBase;
  let sum: u32 = tu.userLabels.length;
  for (let i = from; i < tu.named.length; i++) {
    const d = tu.ir.vars[tu.named[i]];
    sum = Math.imul((rotateLeftU32(sum, 7) ^ d.size ^ (d.mt << 24)) >>> 0, 0x9e3779b1) >>> 0;
  }
  return sum;
}

export function noteHomes(tu: Tu, f: FnIr, body: u32): void {
  const s = tu.g.tier;
  const b = tu.g.bodies[body];
  b.flags = (f.flags | (tu.ir.scopes[f.scope0].calls * FN_CALLS)) >>> 0;
  if (body === 0 || (f.flags & (FN_LOOPS | FN_LABELADDR)) === 0) return;
  b.homes = [s.homes.length, b.homes[1]];
  const from = tu.namedBase;
  const count = tu.named.length - from;
  for (let i = 0; i < count; i++) {
    const v = tu.named[from + i];
    const d = tu.ir.vars[v].copy();
    if (d.mt === AGG && (d.fl & V_ADDR) === 0) {
      for (const p of tu.pieces) {
        if (p.of !== v) continue;
        const d2 = tu.ir.vars[p.var_].copy();
        if (d2.weight !== 0) s.homes.push(new Home(i >>> 0, d2.off, p.off & 0xffff, d2.mt, d2.reg, false, false));
      }
    } else if (d.weight !== 0 || (d.fl & V_ADDR) !== 0) {
      s.homes.push(new Home(i >>> 0, d.off, 0, d.mt, d.reg, (d.fl & (V_ADDR | V_VOLATILE)) !== 0, tu.realigned.includes(v)));
    }
  }
  b.homes = [b.homes[0], s.homes.length];
  b.labels = [s.labels.length, b.labels[1]];
  b.labels = [b.labels[0], b.labels[0] + tu.userLabels.length];
  for (const l of tu.userLabels) {
    const address: u64 = tu.g.link.base + u64(globalPlaceOf(tu.g, tu.ir, l));
    tu.g.tier.labels.push(address);
  }
  tu.g.bodies[body].exit = globalPlaceOf(tu.g, tu.ir, 0);
}

/** The one with the target of a computed `goto`, and the first for floating point numbers. */
export function registersOfBaseline(tu: Tu): [u8, u8] {
  const x = tu.g.options.target;
  if (x === Arch.X64) return [X64_REGISTER_OF_TARGET, X64_FIRST_FPR];
  return [ARM64_REGISTER_OF_TARGET, ARM64_FIRST_FPR];
}

/** Turns the function into one that takes the registers and the frame of the baseline and starts at `place`. */
export function enterAt(tu: Tu, f: FnIr, body: u32, place: u32): boolean {
  const b = tu.g.bodies[body].copy();
  if (b.hashOfVariables !== hashOfVariables(tu)) return false;
  let head: u32 = 0;
  let scope: u32 = f.scope0;
  const end = tu.ir.stmts.length;
  for (let i = 0; i < end; i++) {
    const s = tu.ir.stmts[i];
    if (s.op === S_LABEL && s.c === place) {
      head = labelAheadOfLoop(tu, i);
      break;
    }
    if (s.op === S_SCOPE) scope = s.a;
  }
  if ((head === 0 && place !== DISPATCH) || (f.flags & FN_ASM) !== 0) return false;
  tu.f.scope = f.scope0;
  tu.f.weight = 1;
  const vars = newVar(tu, I64, 8, 8);
  const vars2 = newVar(tu, I64, 8, 8);
  const vars3 = newVar(tu, I64, 8, 8);
  f.params = tu.ir.extra.length;
  f.nparams = 3;
  const all: u32[] = [vars, vars2, vars3];
  for (let i = 0; i < 3; i++) {
    const v = all[i];
    tu.ir.extra.push(v, (A_GPR | i) >>> 0, 0, I64);
  }
  const gprs = varNode(tu, vars);
  const fprs = varNode(tu, vars2);
  const frame = varNode(tu, vars3);
  const x: [u8, u8] = registersOfBaseline(tu);
  const target = x[0];
  const firstFpr = x[1];
  const old = tu.ir.stmts.length;
  const shared: Gc<[u32, u32][]> = [];
  const from = b.homes[0];
  const end2 = b.homes[1];
  for (let i = from; i < end2; i++) {
    const h = tu.g.tier.homes[i];
    const v = tu.named[tu.namedBase + h.named];
    const d = tu.ir.vars[v].copy();
    if (place === DISPATCH) {
      tu.ir.vars[v].scope = f.scope0;
    } else if (!isWithin(tu, scope, d.scope, f.scope0)) {
      continue;
    }
    let from2: u32;
    if (h.isRealigned) {
      const end3 = addOff(tu, frame, i64(h.at + (d.align | 0) - 1));
      const mask = iconst(tu, I64, -i64(d.align));
      from2 = bin(tu, AND, I64, end3, mask);
    } else if (h.reg === NOREG) {
      from2 = addOff(tu, frame, i64(h.at));
    } else if (h.reg < firstFpr) {
      from2 = addOff(tu, gprs, i64(h.reg) * 8n);
    } else if (h.mt > V128) {
      const number: i64 = i64(h.reg - firstFpr);
      from2 = addOff(tu, gprs, OFFSET_OF_WIDE_VECTORS + number * 64n);
    } else {
      from2 = addOff(tu, fprs, i64(h.reg - firstFpr) * 16n);
    }
    let n: u32;
    if (h.addressed) {
      const pointer = newVar(tu, I64, 8, 8);
      shared.push([v, pointer]);
      n = setVar(tu, pointer, from2);
    } else if (h.mt === AGG) {
      const to = laddr(tu, v, 0);
      n = tuCopy(tu, to, from2, i64(d.size));
    } else {
      const value = load(tu, h.mt, from2, false);
      if (d.mt === AGG) {
        const to = laddr(tu, v, h.off);
        n = store(tu, h.mt, to, value, false);
      } else {
        n = setVar(tu, v, value);
      }
    }
    stmt(tu, S_EVAL, 0, n, 0);
  }
  if (place === DISPATCH) {
    const n = addOff(tu, gprs, i64(target) * 8n);
    const n2 = load(tu, I64, n, false);
    stmt(tu, S_IJMP, 0, n2, 0);
  } else {
    stmt(tu, S_JMP, 0, 0, head);
  }
  leaveBehind(tu, old, vars3, shared);
  tu.ir.back.room.fill(1, 0, tu.ir.back.length);
  const n = tu.ir.stmts.length;
  rotate(tu.ir.stmts, 0, n, old);
  f.stmt1 = n;
  f.var1 = tu.ir.vars.length;
  f.node1 = tu.ir.nodes.length;
  f.saveArea = 0;
  f.label1 = tu.ir.alias.length;
  f.flags = (f.flags & ~(FN_VARARG | FN_ENTRY_POINT)) >>> 0;
  const name = Buf.of(linkName(tu.g.link, f.func));
  f.func = local(tu.g.link, name.bytes(), true);
  tu.g.link.syms[f.func].fl = (tu.g.link.syms[f.func].fl | G_DEFINED) >>> 0;
  return true;
}

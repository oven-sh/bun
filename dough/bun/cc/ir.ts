// Made by tools/from-rust/cc.sh.
import { bitOf, i64, int, u64, wrapI64, wrapU64 } from "dough";
import { filled, reserve } from "../rust/core.ts";
import { Buf } from "./own/buf.ts";
import { lastPositionFrom } from "../rust/lists.ts";
import { AGG, CALL, CALL_DIRECT } from "./constants.ts";
import { F_CALL, GADDR, HAS_ADDRESS, I32 } from "./constants-2.ts";
import { NOP, NOREG, SHARES_ADDRESS } from "./constants-3.ts";
import { S_LABEL, S_NOP, S_SCOPE, VOID } from "./constants-4.ts";
import { FnIr, Handler } from "./records-3.ts";
import { Ir, Node } from "./records-4.ts";
import { Scope } from "./records-5.ts";
import { Stmt } from "./records-6.ts";
import { Var } from "./records-7.ts";

export function vtOf(mt: u8): u8 {
  "use inline";
  return Math.max(mt, I32);
}

export function nodeImm(node: Node): i64 {
  "use inline";
  return wrapI64(u64(node.b) | wrapU64(u64(node.c) << 32n));
}

export function nodeNeed(node: Node): u8 {
  "use inline";
  return node.fl >> 4;
}

export function handlerAt(extra: u32[], at: u32): Handler {
  return new Handler(extra[at], extra[at + 1], [extra[at + 2], extra[at + 3], extra[at + 4]]);
}

export function newScope(parent: u32, calls: boolean): Scope {
  return new Scope(parent, bitOf(calls), 0n, 0n, [0, 0]);
}

export function fnIrDefault(): FnIr {
  return new FnIr(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
}

export function irResolve(alias: u32[], l: u32): u32 {
  "use inline";
  while (alias[l] !== 0) {
    l = alias[l];
  }
  return l;
}

export function hasAddressOfItsOwn(back: u8): boolean {
  return (back & (HAS_ADDRESS | SHARES_ADDRESS)) === HAS_ADDRESS;
}

/** Whether nothing but labels lies between here and the label. */
export function fallsInto(stmts: Stmt[], stmtsFrom: usize, stmtsTo: usize, i: usize, l: u32): boolean {
  "use inline";
  for (;;) {
    const s = stmts[stmtsFrom + i];
    if (s.op === S_LABEL) {
      if (s.a === l) {
        return true;
      }
    } else if (s.op !== S_SCOPE && s.op !== S_NOP) {
      return false;
    }
    i++;
  }
}

export function labelsOfAsm(extra: u32[], d: Node): Gc<u32[]> {
  const first = d.b + 1 + d.c;
  return extra.slice(first, first + extra[d.b]);
}

/** What takes the most registers comes first. */
export function operandsInOrder(nodes: Node[], extra: u32[], d: Node): Gc<usize[]> {
  const order: Gc<usize[]> = filled<usize>(7, 0);
  const from = d.b;
  const to = from + d.c;
  const count = to - from;
  for (let i = 0; i < count; i++) {
    const n = extra[from + i];
    const x = nodes[n];
    const key = int(u64((nodeNeed(x) | ((x.fl & F_CALL) << 4)) << 8) | u64(i));
    let at: usize = i;
    while (at !== 0 && int(u64(order[at - 1]) >> 8n) < int(u64(key) >> 8n)) {
      order[at] = order[at - 1];
      at--;
    }
    order[at] = key;
  }
  const count2 = Math.min(7, d.c);
  const all: Gc<usize[]> = [];
  for (let i = 0; i < count2; i++) {
    all.push(order[i] & 255);
  }
  return all;
}

/** The first value, the last one and the label. */
export function irCase(extra: u32[], at: u32, i: u32): [i64, i64, u32] {
  const p = at + i * 5;
  const value = (p2: u32): i64 => wrapI64(u64(extra[p2]) | wrapU64(u64(extra[p2 + 1]) << 32n));
  return [value(p), value(p + 2), extra[p + 4]];
}

export function irDefault(): Ir {
  return new Ir([], [], [], [], [], [], new Buf());
}

export function irWithRoom(): Ir {
  const ir = new Ir([], [], [], [], [], [], new Buf(0x400));
  reserve(ir.nodes, 0x1000);
  reserve(ir.stmts, 0x1000);
  irReset(ir);
  return ir;
}

export function irSymbolsNamed(ir: Ir): Gc<u32[]> {
  const all: Gc<u32[]> = [];
  for (const item of ir.nodes) {
    if (!(item.op === GADDR || (item.op === CALL && (item.x & CALL_DIRECT) !== 0))) continue;
    all.push(item.a);
  }
  return all;
}

/** All others have their own, for interpreters tell from an address which label it is. */
export function irFindLabelsThatShareAddresses(ir: Ir): void {
  let followsOne: boolean = false;
  for (const s of ir.stmts) {
    if (s.op === S_LABEL && (ir.back.room[s.a] & HAS_ADDRESS) !== 0) {
      const at = s.a;
      ir.back.room[at] |= bitOf(followsOne) * SHARES_ADDRESS;
      followsOne = true;
    }
    followsOne &&= s.op === S_LABEL || s.op === S_NOP || s.op === S_SCOPE;
  }
}

/** Each `&&` of a chain adds a link. */
export function irShortenChainsOfLabels(ir: Ir): void {
  const end = ir.alias.length;
  for (let first = 1; first < end; first++) {
    let last: u32 = first;
    while (ir.alias[last] !== 0) {
      last = ir.alias[last];
    }
    let l: u32 = first;
    while (l !== last) {
      const at = l;
      const old = ir.alias[at];
      ir.alias[at] = last;
      l = old;
    }
  }
}

export function irLastButForScopes(ir: Ir): u32 | null {
  "use inline";
  const at: usize | null = lastPositionFrom(0, ir.stmts.length, i => ir.stmts[i].op !== S_SCOPE);
  return at !== null ? at >>> 0 : null;
}

export function irReset(ir: Ir): void {
  ir.nodes.length = 0;
  ir.nodes.push(new Node(NOP, VOID, 0, 0, 0, 0, 0));
  ir.stmts.length = 0;
  ir.vars.length = 0;
  ir.vars.push(new Var(AGG, 0, NOREG, NOREG, 0, 1, 0, 0, 0, 0, 0, 0));
  ir.scopes.length = 0;
  ir.scopes.push(newScope(0, false));
  ir.extra.length = 0;
  ir.alias.length = 0;
  ir.alias.push(0);
  ir.back.length = 0;
  ir.back.push(0);
}

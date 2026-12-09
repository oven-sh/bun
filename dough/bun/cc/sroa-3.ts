// Made by tools/from-rust/cc.sh.
import { Wide } from "../rust/wide.ts";
import { AGG, A_STACK } from "./constants.ts";
import { F80, FN_TWICE } from "./constants-2.ts";
import { S_JMP, S_LABEL, S_NOP, S_RET2, S_SCOPE, V_ADDR, V_ESCAPES, V_VOLATILE } from "./constants-4.ts";
import { Cut } from "./records-2.ts";
import { FnIr } from "./records-3.ts";
import { Tu } from "./records-7.ts";
import { uVecAddCut } from "./util.ts";
import { plan, spreadVectors, surveyCuts, touchByRegister } from "./sroa.ts";
import { pieceAt, rewrite } from "./sroa-2.ts";

/** A variable in memory that is only accessed directly becomes a number of scalars. */
export function split(tu: Tu, f: FnIr, all: boolean): void {
  tu.cuts.length = 0;
  tu.pieces.length = 0;
  const end = f.var1;
  for (let v = 1; v < end; v++) {
    const d = tu.ir.vars[v];
    d.addrs = 0;
    if (
      (d.fl & (V_ADDR | V_VOLATILE)) === V_ADDR &&
      ((d.size >= 1 && d.size <= 120) || (d.align >= 16 && d.size <= 1920 && d.size % 16 === 0 && d.size !== 0)) &&
      d.mt !== F80 &&
      (all || (d.fl & V_ESCAPES) === 0) &&
      v !== f.saveArea
    ) {
      const x = new Wide(0n, 0n);
      d.addrs =
        uVecAddCut(
          tu.cuts,
          new Cut(
            v,
            new Wide(0n, 0n),
            new Wide(0n, 0n),
            new Wide(0n, 0n),
            new Wide(0n, 0n),
            new Wide(0n, 0n),
            new Wide(0n, 0n),
            [x, x, x],
            AGG,
            d.size > 120 ? 4 : 0,
            false,
            false,
            false,
            0,
            0,
          ),
        ) + 1;
    }
  }
  if (tu.cuts.length === 0 || (f.flags & FN_TWICE) !== 0) return;
  const end2 = f.nparams;
  for (let i = 0; i < end2; i++) {
    const p = tu.ir.extra[f.params + i * 4 + 0];
    const p2 = tu.ir.extra[f.params + i * 4 + 1];
    const p3 = tu.ir.extra[f.params + i * 4 + 2];
    const p4 = tu.ir.extra[f.params + i * 4 + 3];
    const c = tu.ir.vars[p].addrs;
    if (c !== 0 && tu.ir.vars[p].mt === AGG) {
      if (p2 >= A_STACK) {
        tu.cuts[c - 1].bad = true;
      } else {
        touchByRegister(tu, c - 1, p3, p4 & 255);
      }
    }
  }
  const end3 = f.stmt1;
  for (let i = 0; i < end3; i++) {
    const s = tu.ir.stmts[i];
    switch (s.op) {
      case S_NOP:
      case S_LABEL:
      case S_JMP:
      case S_SCOPE: {
        break;
      }
      case S_RET2: {
        const all2: u32[] = [s.a, s.b];
        for (const item of all2) {
          surveyCuts(tu, item);
        }
        break;
      }
      default: {
        surveyCuts(tu, s.a);
      }
    }
  }
  spreadVectors(tu);
  const end4 = tu.cuts.length;
  for (let c = 0; c < end4; c++) {
    if (tu.cuts[c].bad) {
      tu.ir.vars[tu.cuts[c].var_].addrs = 0;
    } else {
      plan(tu, c);
    }
  }
  if (tu.cuts.every(x => x.bad)) return;
  tu.f.weight = 16;
  const end5 = f.nparams;
  for (let i = 0; i < end5; i++) {
    const at = f.params + i * 4;
    const d = tu.ir.vars[tu.ir.extra[at]].copy();
    if (d.addrs !== 0 && d.mt === AGG) {
      const next = pieceAt(tu, d.addrs - 1, tu.ir.extra[at + 2]);
      tu.ir.extra[at] = next;
      const at6 = at + 2;
      tu.ir.extra[at6] = 0;
    }
  }
  tu.f.scope = f.scope0;
  const end6 = f.stmt1;
  for (let i = 0; i < end6; i++) {
    const s = tu.ir.stmts[i];
    tu.f.weight = s.pad;
    switch (s.op) {
      case S_NOP:
      case S_LABEL:
      case S_JMP: {
        break;
      }
      case S_SCOPE: {
        tu.f.scope = s.a;
        break;
      }
      case S_RET2: {
        const all2: u32[] = [s.a, s.b];
        for (const item of all2) {
          rewrite(tu, item);
        }
        break;
      }
      default: {
        rewrite(tu, s.a);
      }
    }
  }
  for (const c of tu.cuts) {
    const d = tu.ir.vars[c.var_].copy();
    if (d.mt === AGG && d.same !== 0 && (!c.bad || tu.ir.vars[d.same].addrs !== 0)) tu.ir.vars[c.var_].same = 0;
  }
  const end7 = f.var1;
  for (let v = 1; v < end7; v++) {
    const d = tu.ir.vars[v].copy();
    if (d.mt === AGG && d.same !== 0 && tu.ir.vars[d.same].addrs !== 0) tu.ir.vars[v].same = 0;
  }
  f.var1 = tu.ir.vars.length;
  f.node1 = tu.ir.nodes.length;
}

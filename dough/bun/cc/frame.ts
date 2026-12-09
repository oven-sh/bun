// Made by tools/from-rust/cc.sh.
import { bitOf, clz64, ctz64, int, popcount64, u64, wrapU64 } from "dough";
import { at2, sortPart, with2 } from "../rust/lists.ts";
import { nextMultipleOf } from "../rust/integers.ts";
import { AGG, A_OFFSET, A_STACK } from "./constants.ts";
import { F80, FN_ASM, FN_ENTRY_POINT, FN_INLINED, FN_TRY, FN_TWICE, I64 } from "./constants-2.ts";
import { NOREG } from "./constants-3.ts";
import { V_ADDR, V_ESCAPES, V_FIXED, V_PARAM, V_SAME, V_SHORT, V_VOLATILE, V_ZEXT } from "./constants-4.ts";
import { FrameRegisters } from "./records-3.ts";
import { Side } from "./records-6.ts";
import { Var, Variables } from "./records-7.ts";
import { alignUp } from "./util.ts";
import { x } from "./x64-2.ts";

/** The variables that are used most get the registers. Scopes that do not overlap share them. Returns those that have to be saved. */
export function variablesAllocate(variables: Variables, registers: FrameRegisters, order: u64[]): u64 {
  const f = variables.f;
  order.length = 0;
  const end = f.nparams;
  for (let i = 0; i < end; i++) {
    const v = variables.extra[f.params + i * 4];
    const place = variables.extra[f.params + i * 4 + 1];
    const d = variables.vars[v];
    d.fl |= V_PARAM;
    if (place < A_STACK) {
      d.hint = registers.ofArgument(place);
      d.weight += d.weight !== 0 ? 16 : 0;
    }
  }
  if ((f.flags & FN_INLINED) !== 0) {
    const end2 = f.var1;
    for (let v = 1; v < end2; v++) {
      const d = variables.vars[v].copy();
      if (d.same !== 0 && (variables.vars[d.same].fl & (d.mt === AGG ? V_ESCAPES : V_ADDR | V_VOLATILE)) === 0) {
        variables.vars[v].fl |= V_SAME | V_FIXED;
        order.push(u64(v));
      }
    }
    for (const v of order) {
      const d = variables.vars[int(v & 0xffffffffn)].copy();
      const into = d.off >>> 0;
      let of: u32 = d.same;
      let into2: u32 = into;
      while ((variables.vars[of].fl & V_SAME) !== 0) {
        into2 = into2 + (variables.vars[of].off >>> 0);
        of = variables.vars[of].same;
      }
      variables.vars[of].weight += d.weight;
      variables.vars[of].fl |= d.fl & V_ZEXT;
      variables.vars[int(v & 0xffffffffn)].scope = of;
      variables.vars[int(v & 0xffffffffn)].addrs = into2;
      variables.vars[int(v & 0xffffffffn)].weight = 0;
    }
    order.length = 0;
  }
  let used: u64 = 0n;
  if ((f.flags & FN_ASM) !== 0) {
    const from = f.scope0 + 1;
    const end2 = f.scope1;
    for (let s = end2 - 1; s >= from; s--) {
      const d = variables.scopes[s].copy();
      variables.scopes[d.parent].down |= d.own | d.down;
    }
    const all = variables.scopes[f.scope0].copy();
    const x2 = f.flags & FN_ENTRY_POINT;
    used = (x2 === 0 ? all.down & wrapU64(~all.own) : all.down | all.own) & (registers.saved[0] | registers.saved[1]);
  }
  if ((f.flags & FN_TWICE) === 0) {
    const end2 = f.var1;
    for (let v = 1; v < end2; v++) {
      const d = variables.vars[v];
      if ((d.fl & (V_ADDR | V_VOLATILE)) === 0 && d.mt < AGG && d.mt !== F80 && d.weight !== 0 && d.reg === NOREG)
        order.push(wrapU64(u64(~d.weight >>> 0) << 32n) | u64(v));
    }
  }
  sortPart(order, 0, order.length, (x, y) => (x < y ? -1 : bitOf(x > y)));
  for (const e of order) {
    const d = variables.vars[int(e & 0xffffffffn)].copy();
    const s = variables.scopes[d.scope].copy();
    let busy: u64 = s.own | s.down;
    let p: u32 = s.parent;
    while (p !== 0) {
      busy |= variables.scopes[p].own;
      p = variables.scopes[p].parent;
    }
    const class_ = bitOf(d.mt > I64);
    const saved = at2(registers.saved, class_);
    let room: u64 = 0n;
    if (s.calls === 0) {
      room = wrapU64(~busy) & at2(registers.betweenCalls, class_);
    } else if ((d.fl & V_SHORT) !== 0) {
      room = wrapU64(~busy) & at2(registers.ofNoArgument, class_);
    }
    if (room === 0n && (d.mt <= registers.widestSaved || s.calls === 0)) {
      room = wrapU64(~busy) & used & saved;
      const isOdd = popcount64(used & saved) & 1;
      if (room === 0n && d.weight >= at2(registers.weightWorthSaving, isOdd)) room = wrapU64(~busy) & saved;
    }
    if (room === 0n) continue;
    const r = d.hint < 64 && ((room >> u64(d.hint)) & 1n) !== 0n ? d.hint : (room & saved) !== 0n ? ctz64(room) : 63 - clz64(room);
    used |= wrapU64(1n << u64(r)) & saved;
    variables.vars[int(e & 0xffffffffn)].reg = r;
    variables.scopes[d.scope].own |= wrapU64(1n << u64(r));
    let p2: u32 = s.parent;
    while (p2 !== 0 && ((variables.scopes[p2].down >> u64(r)) & 1n) === 0n) {
      variables.scopes[p2].down |= wrapU64(1n << u64(r));
      p2 = variables.scopes[p2].parent;
    }
  }
  order.length = 0;
  return used;
}

/** Begins `start` bytes from the frame pointer. Returns where it ends, and whether something wants more than eight bytes. */
export function variablesLayOut(variables: Variables, side: Side, start: u32, incoming: i32): [u32, boolean] {
  const f = variables.f;
  const end = f.nparams;
  for (let i = 0; i < end; i++) {
    const v = variables.extra[f.params + i * 4];
    const place = variables.extra[f.params + i * 4 + 1];
    if (place >= A_STACK && variables.vars[v].reg === NOREG) {
      variables.vars[v].fl |= V_FIXED;
      variables.vars[v].off = incoming + (place & A_OFFSET);
    }
  }
  const isLarge = (d: Var): usize => bitOf(d.size > 8 || d.align > 8);
  const end2 = f.scope1;
  for (let s = f.scope0; s < end2; s++) {
    variables.scopes[s].bytes = [0, 0];
  }
  const end3 = f.var1;
  for (let v = 1; v < end3; v++) {
    const d = variables.vars[v];
    if (d.reg === NOREG && (d.fl & V_FIXED) === 0 && (d.weight !== 0 || (d.fl & V_ADDR) !== 0)) {
      const at = isLarge(d);
      const align: u64 = u64(Math.min(Math.max(d.align, 1), 16));
      if (side === Side.BelowFramePointer) {
        variables.scopes[d.scope].bytes = with2(
          variables.scopes[d.scope].bytes,
          at,
          int(alignUp(u64(at2(variables.scopes[d.scope].bytes, at) + d.size), align) & 0xffffffffn),
        );
        d.off = at2(variables.scopes[d.scope].bytes, at) | 0;
      } else {
        d.off = int(alignUp(u64(at2(variables.scopes[d.scope].bytes, at)), align) & 0xffffffffn) | 0;
        variables.scopes[d.scope].bytes = with2(variables.scopes[d.scope].bytes, at, (d.off >>> 0) + d.size);
      }
    }
  }
  let most: [u32, u32] = [0, 0];
  if ((f.flags & FN_TRY) !== 0) {
    const from = f.scope0 + 1;
    const end4 = f.scope1;
    for (let item = from; item < end4; item++) {
      variables.scopes[item].parent = item - 1;
    }
  }
  const end4 = f.scope1;
  for (let s = f.scope0; s < end4; s++) {
    const p = variables.scopes[variables.scopes[s].parent].copy();
    const d = variables.scopes[s];
    d.down = p.down | d.own;
    const all: u32[] = [8, 16];
    for (let i = 0; i < 2; i++) {
      const unit = all[i];
      most = with2(most, i, Math.max(at2(most, i), at2(p.bytes, i) + at2(d.bytes, i)));
      d.bytes = with2(d.bytes, i, at2(p.bytes, i) + nextMultipleOf(at2(d.bytes, i), unit));
    }
  }
  const hasLarge = most[1] !== 0;
  const unit = hasLarge ? 16 : 8;
  const starts = nextMultipleOf(start + most[0], unit);
  const end5 = f.var1;
  for (let v = 1; v < end5; v++) {
    const d = variables.vars[v];
    if (d.reg === NOREG && (d.fl & V_FIXED) === 0) {
      const outer2 = variables.scopes[variables.scopes[d.scope].parent];
      const more = ([start, starts][isLarge(d)] + at2(outer2.bytes, isLarge(d))) | 0;
      d.off += more;
      if (side === Side.BelowFramePointer) d.off = 0 - d.off;
    }
  }
  if ((f.flags & FN_INLINED) !== 0) {
    const end6 = f.var1;
    for (let v = 1; v < end6; v++) {
      const d = variables.vars[v].copy();
      if ((d.fl & V_SAME) !== 0) {
        const next = variables.vars[d.scope].off + (d.addrs | 0);
        variables.vars[v].reg = variables.vars[d.scope].reg;
        variables.vars[v].off = next;
      }
    }
  }
  return [starts + nextMultipleOf(most[1], 8), hasLarge];
}

"use dough";
import { countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, Op, Place, Proj, successors, VK, Var } from "./ir.ts";
import { Bits } from "./moves.ts";
import { Cell, State } from "./facts.ts";
import { Certificate } from "./recall.ts";
import { TK, Types } from "./types.ts";

/** By block: the variables that may not be set at its start. */
function unsetAt(ts: Types, fn: Fn): Map<Block, Bits> {
  const unset = new Map<Block, Bits>();
  const enter = (b: Block, s: Bits): void => {
    if (!unset.has(b)) unset.set(b, new Bits(fn.vars.length));
    if (unset.get(b)!.addAll(s) || !todo.includes(b) && !seen.has(b)) todo.push(b);
  };
  const todo: Block[] = [], seen = new Set<Block>(), s = new Bits(fn.vars.length);
  for (const v of fn.vars) if (v.kind !== VK.Param) s.add(v.id);
  enter(fn.blocks[0], s);
  while (todo.length > 0) {
    const b = todo.pop()!;
    seen.add(b);
    s.assign(unset.get(b)!);
    for (const ins of b.ins) {
      for (const v of [ins.a, ...ins.args]) if (v !== null && v.kind < VK.Global && !ts.isCopy(v.type)) s.add(v.id);
      if (ins.op === Op.MoveOut && !ins.place!.deref && ins.place!.base.kind < VK.Global) s.add(ins.place!.base.id);
      if (ins.throws && ins.handler !== null) enter(ins.handler, s);
      if (ins.dst !== null) s.delete(ins.dst.id);
      if ((ins.op === Op.Store || ins.op === Op.MoveIn) && ins.place!.isVar() && ins.place!.base.kind < VK.Global) s.delete(ins.place!.base.id);
    }
    successors(b.last(), to => enter(to, s));
  }
  return unset;
}

/** The program tests what the certifier has let pass for the starts of blocks, beyond what is `meant`. */
export function insist(ts: Types, fn: Fn, said: Certificate, meant: Map<Block, State>): void {
  for (const [b, unset] of unsetAt(ts, fn)) {
    const s = said.starts.get(b), tests: Ins[] = [];
    if (s === undefined || fn.isCtor || b === fn.blocks[0]) continue;
    const old = meant.get(b)!, done = new Set<string>();
    const isNews = (isKnown: boolean, key: string): boolean => !isKnown && done.size < done.add(key).size;
    const isSet = (v: Var): boolean => v.kind === VK.Const || (v.kind < VK.Global && !v.isGhost && fn.vars[v.id] === v && !unset.has(v.id));
    const add = (op: Op, sub: B, dst: Var, a: Var | null, other: Var | null): Ins => {
      const ins = new Ins(op, b.ins[0].pos);
      ins.dst = dst;
      ins.sub = sub;
      ins.a = a;
      ins.b = other;
      dst.id = fn.vars.push(dst) - 1;
      tests.push(ins);
      return ins;
    };
    const must = (test: B, a: Var, other: Var): void => {
      const ins = add(Op.Conv, B.Add, new Var(0, VK.Temp, ts.yes), add(Op.Bin, test, new Var(0, VK.Temp, ts.bool), a, other).dst, null);
      ins.checked = ins.doubted = true;
    };
    const number = (n: number): Var => {
      const v = new Var(-1, VK.Const, ts.range(n, n));
      v.num = n;
      return v;
    };
    const below = (a: Var | null, other: Var | null, c: number): void => {
      if (a === null || other === null) return;
      if (c === 0) must(B.Le, a, other);
      else must(B.Le, add(Op.Bin, B.Sub, new Var(0, VK.Temp, ts.int), a, other).dst!, number(c));
    };
    const read = (c: Cell, wasRead: boolean): Var | null => {
      const steps = c.place.projs.slice(0, c.steps), first = steps.at(0);
      const from = first === undefined ? c.place.base.type : first.from.kind === TK.Class ? first.field!.owner.type! : first.from;
      let base = c.place.base;
      const type = steps.at(-1)?.type ?? (c.place.deref && base.type.kind === TK.Ref ? base.type.elem! : base.type);
      if ((base.kind === VK.Global ? base.home?.isLib !== false : !isSet(base)) || base.checkedInit || steps.some(p => (p.index !== null && !isSet(p.index)) || p.field?.isGhost === true)) return null;
      if (c.isLength ? type.kind < TK.Fixed || type.kind > TK.Slice || type.kind === TK.Box || type.elem === null : type.kind !== TK.Int && type.kind !== TK.Class) return null;
      if (from.isCell() && !ts.isSubtype(base.type, from)) {
        if (!wasRead) return null;
        const narrowed = add(Op.Conv, B.Add, new Var(0, VK.Temp, from), base, null);
        narrowed.checked = narrowed.doubted = true;
        base = narrowed.dst!;
      }
      if (c.place.deref && base.type.kind !== TK.Ref && !base.type.isCell()) return null;
      if (first?.from.kind === TK.Class) steps[0] = new Proj(first.kind, first.field, null, base.type, first.type);
      const ins = add(c.isLength ? Op.Len : Op.Load, B.Add, new Var(0, VK.Temp, c.isLength ? ts.len : type), null, null);
      ins.place = new Place(base, c.place.deref, steps, type);
      ins.doubted = true;
      ins.claimed = 255;
      return ins.dst;
    };
    const real = (v: Var): Var | null => (isSet(v) && v.type.kind === TK.Int ? v : null);
    const room = (v: Var): Var | null => {
      const c = v.isGhost ? (said.origins.get(v) ?? null) : null;
      return c !== null && c.isLength ? read(c, false) : real(v);
    };
    for (const r of s.ranges) {
      if (isNews(r.lo <= r.v.type.lo || old.ranges.some(o => o.v === r.v && o.lo >= r.lo), r.v.id + ">" + r.lo)) below(number(r.lo), room(r.v), 0);
      if (isNews(r.hi >= r.v.type.hi || old.ranges.some(o => o.v === r.v && o.hi <= r.hi), r.v.id + "<" + r.hi)) below(real(r.v), number(r.hi), 0);
    }
    for (const d of s.below) {
      const isKnown = real(d.a) === null || d.a.type.hi - d.b.type.lo <= d.c || old.below.some(o => o.a === d.a && o.b === d.b && o.c <= d.c);
      if (isNews(isKnown, d.a.id + "-" + d.b.id + "<" + d.c)) below(d.a, room(d.b), d.c);
    }
    for (const d of s.aliases) {
      if (!isNews(old.aliases.some(o => o.a === d.a && o.b === d.b && o.c === d.c), d.a.id + "-" + d.b.id + "=" + d.c)) continue;
      below(real(d.a), real(d.b), d.c);
      below(real(d.b), real(d.a), -d.c);
    }
    let at = 0;
    for (const h of s.held) {
      if (s.held.findIndex(o => o.cell === h.cell && o.v === h.v) < at++ || old.held.some(o => o.cell === h.cell && o.v === h.v)) continue;
      const there = isSet(h.v) && h.v.type.kind === (h.cell.isLength ? TK.Int : h.cell.place.type.kind) ? read(h.cell, true) : null;
      if (there !== null) must(h.cell.isLength ? B.Le : B.Eq, h.v, there);
    }
    const first = b.ins[0].op === Op.Catch ? 1 : 0;
    b.ins = [...b.ins.slice(0, first), ...tests, ...b.ins.slice(first)];
  }
  countDefinitions(fn);
}

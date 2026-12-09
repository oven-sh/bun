"use dough";
import { isFiller } from "./inline.ts";
import { Fn, Ins, Op, PK, Place, Proj, VK, Var } from "./ir.ts";
import type { Program } from "./program.ts";
import { Field, Rep, TK, Type, Types } from "./types.ts";

export function isPlain(t: Type): boolean {
  if (t.kind === TK.Struct) return t.cls!.fields.length > 0 && t.cls!.fields.every(f => isPlain(f.type));
  return t.kind === TK.Simd || t.isWord64();
}

/** How many numbers it consists of, all of which may be 0. Many, if it has anything else. */
function numbersIn(t: Type): int {
  if (t.kind === TK.Struct) return t.cls!.fields.length === 0 ? 99 : t.cls!.fields.reduce<int>((sum, f) => sum + numbersIn(f.type), 0);
  const isNumber = t.kind === TK.Int ? t.lo <= 0 && t.hi > 0 : t.isWord64() || t.kind === TK.F64 || t.kind === TK.F32 || t.kind === TK.Bool;
  return isNumber && !t.isSingleton() ? 1 : 99;
}

function isReference(t: Type): boolean {
  return (t.kind === TK.Str && !t.lit) || t.kind === TK.Class || (t.kind === TK.Union && t.rep === Rep.Ptr && t.members.every(m => m.kind <= TK.Class));
}

/** A load that is wider than the stores before it has to wait until they are done. */
function isBetterInParts(t: Type): boolean {
  if (t.kind !== TK.Struct) return false;
  return isPlain(t) || numbersIn(t) <= 8 || (t.cls!.fields.length > 0 && t.cls!.fields.reduce<int>((sum, f) => sum + (isReference(f.type) ? 1 : numbersIn(f.type)), 0) <= 6);
}

/** The references in what `all[at]` clears are set before anything looks at it. */
function isFilledAtOnce(all: Ins[], at: int): boolean {
  const v = all[at].dst!, missing = new Set<Field>(v.type.cls!.fields.filter(f => isReference(f.type)));
  for (let i = at + 1; i < all.length && missing.size > 0; i++) {
    const ins = all[i], place = ins.place;
    if (ins.a === v || ins.b === v || ins.dst === v || ins.args.includes(v) || ins.throws) return false;
    if (place?.base !== v) continue;
    if (ins.op !== Op.Store || place!.projs.length !== 1) return false;
    missing.delete(place!.projs[0].field!);
  }
  return missing.size === 0;
}

function whole(v: Var): Place {
  return new Place(v, false, [], v.type);
}

function isTest(ins: Ins): boolean {
  return ins.op !== Op.Nop && (ins.checked || (ins.place !== null && (ins.place.base.checkedInit || !ins.isProven())));
}

/** A proof may lean on any test that the certifier has left. */
export function keepingTests(p: Program, fn: Fn, work: () => void): void {
  const before = fn.blocks.flatMap(b => b.ins.filter(isTest));
  work();
  const after = new Set<Ins>(fn.blocks.flatMap(b => b.ins.filter(isTest))), lost = before.find(ins => !after.has(ins));
  if (lost !== undefined) p.fail("verify", "A test has got lost", lost.module ?? fn.module, lost.pos);
}

/** Inlining leaves them behind. */
export function dropUnusedAddresses(fn: Fn): void {
  const used = new Set<Var>();
  for (const b of fn.blocks) {
    for (const ins of b.ins) {
      if (isFiller(ins)) continue;
      for (const v of [ins.a, ins.b, ins.place?.base ?? null]) if (v !== null) used.add(v);
      for (const a of ins.args) used.add(a);
    }
  }
  let isDone = true;
  for (const b of fn.blocks) {
    const before = b.ins.length;
    b.ins = b.ins.filter(ins => !isFiller(ins) && (ins.dst?.type.kind !== TK.Ref || used.has(ins.dst!) || ins.op > Op.Addr || isTest(ins)));
    isDone &&= before === b.ins.length;
  }
  if (!isDone) dropUnusedAddresses(fn);
}

/** A call puts its result where it goes next. */
function skipCopies(fn: Fn): void {
  for (const v of fn.vars) v.uses = 0;
  for (const b of fn.blocks) {
    for (const ins of b.ins) {
      for (const v of [ins.a, ins.b, ins.place?.base ?? null]) if (v !== null) v.uses++;
      for (const a of ins.args) a.uses++;
    }
  }
  for (const b of fn.blocks) {
    const out: Ins[] = [];
    for (const ins of b.ins) {
      const made = ins.op === Op.Mov ? out.at(-1) : undefined;
      if (made?.op === Op.Call && made!.handler === null && made!.dst === ins.a && ins.a!.uses === 1 && ins.a!.type === ins.dst!.type && ins.a!.type.kind === TK.Struct && isPlain(ins.a!.type)) made!.dst = ins.dst;
      else out.push(ins);
    }
    b.ins = out;
  }
  for (const v of fn.vars) v.uses = 0;
}

/** Makes a variable of each field of a value that is only copied and looked into. Bun's C compiler leaves the large ones in memory. */
export function split(ts: Types, fn: Fn, first: int = 0): void {
  const parts = new Map<Var, Var[]>();
  const kept = new Set<Var>();
  const count = fn.vars.length;
  if (!fn.vars.some(v => isBetterInParts(v.type))) return;
  dropUnusedAddresses(fn);
  skipCopies(fn);
  for (const b of fn.blocks) {
    for (const [at, ins] of b.ins.entries()) {
      if (ins.op === Op.Zero && ins.dst!.type.kind === TK.Struct && (ins.dst!.zeroed ? ins.dst!.type.cls!.fields.some(f => isReference(f.type)) : !isFilledAtOnce(b.ins, at))) kept.add(ins.dst!);
      const isCopy = ins.op === Op.Mov || ((ins.op === Op.Load || ins.op === Op.Store || ins.op === Op.MoveIn) && ins.isProven() && !ins.place!.base.checkedInit && !(ins.init && ins.place!.base.kind === VK.Global));
      if (ins.dst !== null && !isCopy && ins.op !== Op.Zero) kept.add(ins.dst);
      if (ins.a !== null && (!isCopy || (ins.dst === null && ts.holdsAddress(ins.a.type) && !ins.place!.isInVariable(ins.place!.projs.length)))) kept.add(ins.a);
      if (ins.b !== null) kept.add(ins.b);
      for (const a of ins.args) kept.add(a);
      if (ins.place !== null && !isCopy) kept.add(ins.place.base);
    }
  }
  for (const v of fn.vars.slice(first)) {
    if (v.kind > VK.Local || kept.has(v) || !isBetterInParts(v.type)) continue;
    const list = v.type.cls!.fields.map(f => new Var(0, VK.Temp, ts.fieldType(v.type, f)));
    for (const part of list) {
      part.id = fn.vars.length;
      part.zeroed = v.zeroed;
      fn.vars.push(part);
    }
    parts.set(v, list);
  }
  if (parts.size === 0) return;
  const fieldOf = (place: Place, i: int): Place => {
    const list = place.isVar() ? parts.get(place.base) : undefined;
    const f = place.type.cls!.fields[i];
    return list !== undefined ? whole(list[i]) : place.extend(new Proj(PK.Field, f, null, place.type, ts.fieldType(place.type, f)));
  };
  for (const b of fn.blocks) {
    const out: Ins[] = [];
    for (const ins of b.ins) {
      const inner = ins.place === null || ins.place.deref || ins.place.isVar() ? undefined : parts.get(ins.place.base);
      if (inner !== undefined) ins.place = new Place(inner[ins.place!.projs[0].field!.index], false, ins.place!.projs.slice(1), ins.place!.type);
      const to = ins.dst !== null ? whole(ins.dst) : ins.place;
      const from = ins.a !== null ? whole(ins.a) : ins.place;
      const isSplit = (place: Place | null): boolean => place !== null && place.isVar() && parts.has(place.base);
      if (!isSplit(to) && !isSplit(from)) {
        out.push(ins);
        continue;
      }
      for (let i = 0; i < to!.type.cls!.fields.length; i++) {
        const target = fieldOf(to!, i);
        const source = from === null ? null : fieldOf(from, i);
        if (source === null && isReference(target.type)) continue;
        const step = ins.clone();
        step.module = ins.module;
        step.op = source === null ? Op.Zero : !target.isVar() ? Op.Store : source.isVar() ? Op.Mov : Op.Load;
        step.dst = target.isVar() ? target.base : null;
        step.a = source?.isVar() === true ? source!.base : null;
        step.place = step.op === Op.Store ? target : step.op === Op.Load ? source : null;
        out.push(step);
      }
    }
    b.ins = out;
  }
  split(ts, fn, count);
}

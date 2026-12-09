"use dough";
import { B, Fn, Ins, Op, PK, Place, VK, Var } from "./ir.ts";
import { eachOperand } from "./template.ts";
import { Rep, TK, Type, Types } from "./types.ts";

/** By `Op`: what it has of result, `a`, `b`, place, function, slot, type, `to` and `other`. A capital: perhaps. */
const SHAPES = ". da da dp ap dp dp dp ap a d dp dab da dat dA Df Ds Dt DTF - - d . - - - j ajo ao A a .".split(" ");
const bitsIn = (letters: string): int[] => SHAPES.map(shape => [...letters].reduce<int>((bits, c, i) => bits | (+shape.includes(c) << i), 0));
const NEEDS = bitsIn("dabpfstjo-"), MAY = bitsIn("DABPFSTJO");

function membersOf(t: Type): Type[] {
  return t.kind === TK.Union ? t.members.slice() : [t];
}

function isObject(t: Type): boolean {
  return t.kind === TK.Str || t.kind === TK.Class;
}

function isWhole(t: Type): boolean {
  return t.kind === TK.Int || t.isWord64();
}

/** What layout.ts writes to find out whether a `from` is a `to` has the right answer. */
export function canTell(ts: Types, from: Type, to: Type, isTest: boolean = false, isPart: boolean = false): boolean {
  if (from.open !== null) return canTell(ts, from.open, ts.plain(to), isTest, isPart);
  if (from.isBoxed()) return membersOf(to).every(m => m.kind <= TK.Int || m === ts.f64 || m.kind === TK.Any || isObject(m));
  if (to.has(TK.Any)) return false;
  if (from.kind === TK.Union) return ts.remembered(from, to, isTest ? 1 : 0, () => from.members.every(m => m.isUnit() || ts.isSubtype(m, to) || canTell(ts, m, to, isTest, true)));
  return membersOf(to).every(m => {
    if (isPart && from.isWord64() !== m.isWord64()) return isTest || !(isWhole(from) && isWhole(m));
    if (from.kind === TK.U64 && m.kind === TK.Int) return m.lo <= 0 && m.hi >= 0;
    if (from.isWord64() || m.isWord64()) return from.kind !== m.kind && isWhole(m) && (isWhole(from) || from.kind === TK.F64);
    if ((from.isNumber() || from.kind === TK.F64) && m.isNumber()) return m.kind === TK.Int;
    if (from.kind === TK.Iface) return !m.isCell() || isObject(m);
    if (from.kind === TK.Bool && m.kind === TK.Bool) return m.lit;
    if (!isObject(from) || !isObject(m)) return m.kind !== TK.Iface && !ts.isSubtype(from, m) && !ts.isSubtype(m, from);
    if (from.kind === TK.Str) return m.kind === TK.Class || m.lit || from === ts.str || from === m;
    return m.kind === TK.Class && m.cls!.extendsClass(from.cls!)
      ? true
      : !from.cls!.extendsClass(m.cls!) && !m.cls!.extendsClass(from.cls!);
  });
}

/** An object passes for an interface, and a string is looked up among literals. */
export function takes(ts: Types, from: Type, to: Type, declared: Type = from): boolean {
  const looksUp = to.member(TK.Str)?.lit === true && (declared.has(TK.Any) || declared.member(TK.Str) === ts.str);
  const conforms = (m: Type): boolean =>
    m.kind === TK.Class && to.member(TK.Iface)?.cls!.implementers.some(c => m.cls!.extendsClass(c)) === true;
  const rest = ts.filter(from, m => !conforms(m) && !(m.kind === TK.Str && looksUp));
  return ts.isSubtype(ts.plain(rest), ts.plain(to));
}

/** It makes something of every value of its operand, or faults at a small number in place of an address. */
export function isChangeOfForm(ts: Types, ins: Ins): boolean {
  const from = ins.a!.type;
  const to = ins.dst!.type;
  const size = to.hi - to.lo + 1;
  if (ins.wraps && to.kind !== TK.Int) return (to.isWord64() || to.isNumber()) && (from.isWord64() || from.isNumber());
  if (ins.wraps) return isWhole(from) && (size === 256 || size === 65536 || size === 2 ** 32) && (to.lo === 0 || to.lo === -size / 2);
  if (to.kind === TK.Box) return ts.isSubtype(from, to.elem!);
  if (from === ts.raw32) return to === ts.raw64;
  if (to.kind === TK.F32)
    return (from.kind === TK.F64 && (to.isRaw || !from.isRaw)) || (from.kind === TK.Int && Math.max(-from.lo, from.hi) <= 2 ** 24);
  if (from.kind === TK.Str && from.lit && to.cls?.name === "Str8" && to.cls.module!.isLib) return from.isNarrow;
  if (from.kind === TK.Str && to.kind === TK.Class && from.cls!.extendsClass(to.cls!)) return true;
  if (to.lasts) return ts.isSubtype(from, to) || ts.canLeave(from, to);
  if (from.kind === TK.Class && from.cls!.isClosure) return from.cls!.fnType === to;
  if (from.kind === TK.U64 && to.kind === TK.Int) {
    const made = ins.a!.defs === 1 && ins.a!.def?.op === Op.Bin && ins.a!.def.b!.kind === VK.Const ? ins.a!.def : null;
    const n = Number(made?.b!.str ?? -1);
    return n >= 0 && to.lo <= 0 && (made!.sub === B.And ? n <= to.hi : made!.sub === B.Shr && 2 ** (64 - n) - 1 <= to.hi);
  }
  const isWord = from.isBoxed() || (from.kind === TK.Union && from.rep === Rep.Ptr);
  const lacksUnits = isWord && membersOf(to).every(m => m.isCell() || m.isUnit() || m.kind === TK.Ref || m.kind === TK.Any);
  return takes(ts, lacksUnits ? ts.filter(from, m => !m.isUnit()) : from, to);
}

/** Whether one that is not checked can fail is for the certifier. */
export function isConversion(ts: Types, ins: Ins): boolean {
  const from = ins.a!.type;
  const to = ins.dst!.type;
  if (ins.wraps || (ins.checked && from.kind === TK.F64 && to.kind === TK.F32)) return isChangeOfForm(ts, ins);
  if (ins.checked) return canTell(ts, from, to);
  return ts.isSubtype(from, to) || isChangeOfForm(ts, ins) || ts.remembered(from, to, 2, () => canNarrow(ts, from, to));
}

function canNarrow(ts: Types, from: Type, to: Type): boolean {
  const isNumber = (t: Type): boolean => isWhole(t) || t.kind === TK.F64 || t.kind === TK.F32;
  const meets = (m: Type, w: Type): boolean =>
    ts.isSubtype(m, w) || ts.isSubtype(w, m) || (isNumber(m) && isWhole(w)) || (m.isCell() && w.kind === TK.Class) || takes(ts, m, w);
  const all = membersOf(from);
  if (all.some(m => !ts.isSubtype(m, to) && ts.isSubtype(ts.borrowed(m), ts.borrowed(to)))) return false;
  return all.some(m => membersOf(to).some(w => meets(m, w))) && (canTell(ts, from, to) || ts.isSubtype(to, from) || from.kind === TK.Fn);
}

function isConstant(v: Var): boolean {
  const t = v.type;
  if (v.cell !== null) return v.cell!.isClosure && v.cell!.fields.length === 0 && !v.cell!.isForgotten && (t === v.cell!.type || t === v.cell!.fnType);
  if (t.kind === TK.Int) return Number.isInteger(v.num) && v.num >= t.lo && v.num <= t.hi;
  if (t.kind === TK.Bool && !t.lit) return v.num === 0 || v.num === 1;
  if (t.isWord64()) return v.str !== "" && [...v.str].every(c => "-x0123456789abcdefABCDEF".includes(c));
  return t.isSingleton() || t.kind === TK.F64 || t.kind === TK.F32;
}

export function isOwn(fn: Fn, v: Var): boolean {
  if (v.kind >= VK.Global || fn.vars.at(v.id) !== v || (v.kind === VK.Param) !== fn.params.includes(v)) return false;
  return v.cell === null && !v.isGhost && !v.checkedInit;
}

export function hasOperands(fn: Fn, ins: Ins): boolean {
  let all = ins.dst === null || isOwn(fn, ins.dst);
  const global = ins.place?.base.kind === VK.Global && !ins.place.deref ? ins.place.base : null;
  let globals = 0;
  eachOperand(ins, v => {
    if (v === global) globals++;
    else all &&= v.kind === VK.Const ? isConstant(v) : isOwn(fn, v);
  });
  return all && (global === null || globals === 1);
}

export function hasShape(ins: Ins): boolean {
  if (ins.args.length > 0 && (ins.op < Op.Call || ins.op > Op.Prim)) return false;
  if (ins.op !== Op.Switch && (ins.targets.length > 0 || (ins.cases.length > 0 && ins.op !== Op.Prim))) return false;
  const operands = +(ins.dst !== null) | (+(ins.a !== null) << 1) | (+(ins.b !== null) << 2) | (+(ins.place !== null) << 3);
  const names = +(ins.fn !== null) | (+(ins.slot !== null) << 1) | (+(ins.ty !== null) << 2) | (+(ins.to !== null) << 3) | (+(ins.other !== null) << 4);
  return (((operands | (names << 4)) ^ NEEDS[ins.op]) & ~MAY[ins.op]) === 0;
}

/** What emit.ts takes for the address of an object is one. */
export function isPlace(ins: Ins, place: Place): boolean {
  const steps = place.projs;
  const isCell = place.base.type.isCell();
  if (place.base.kind === VK.Const && !place.deref) return false;
  if (ins.op !== Op.Load && steps.at(0)?.field?.name === "$final") return false;
  if (ins.op === Op.Len && place.type.kind === TK.Fixed) return isCell && steps.length === 0 && place.type.name !== "Window";
  if (isCell && place.deref !== steps.length > 0) return false;
  return steps.every((s, i) => {
    if ((s.kind === PK.Field) !== (s.field !== null) || (s.kind === PK.Index) !== (s.index !== null)) return false;
    if (s.kind === PK.Index && s.from.kind === TK.Ref) return false;
    if (!s.from.isCell()) return true;
    return i === 0 ? isCell : s.kind === PK.Index && steps[i - 1].kind !== PK.Unbox;
  });
}

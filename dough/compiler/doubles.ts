"use dough";
import { countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, Op, VK, Var } from "./ir.ts";
import { eachNext } from "./order.ts";
import { Program } from "./program.ts";
import { eachOperand } from "./template.ts";
import { TK, Type } from "./types.ts";

function isOrNaN(ins: Ins): boolean {
  return ins.op === Op.Prim && ins.name === "orNaN";
}

function move(dst: Var, from: Var, like: Ins): Ins {
  const ins = new Ins(Op.Mov, like.pos);
  ins.dst = dst;
  ins.a = from;
  ins.origin = like.origin;
  return ins;
}

/** A variable for a double or `undefined`, of which only the number is asked, is one for a double. */
export function keepAsDoubles(p: Program, fn: Fn): void {
  const all = fn.blocks.flatMap(b => b.ins.slice()), model = all.find(isOrNaN);
  if (model === undefined) return;
  countDefinitions(fn);
  const either = model.args[0].type, double = p.types.f64, kept = new Set<Var>(fn.vars.filter(v => v.type === either && v.kind <= VK.Local && !v.addressed && !v.zeroed));
  for (let size = -1; size !== kept.size; ) {
    size = kept.size;
    for (const ins of all) if (!isOrNaN(ins) && (ins.op !== Op.Mov || !kept.has(ins.dst!))) eachOperand(ins, v => void kept.delete(v));
  }
  for (const b of fn.blocks) {
    for (const ins of b.ins.splice(0)) {
      const from = ins.op === Op.Mov || ins.op === Op.Conv ? ins.a!.type : null;
      if (isOrNaN(ins) && kept.has(ins.args[0])) b.ins.push(move(ins.dst!, ins.args[0], ins));
      else if (ins.dst === null || !kept.has(ins.dst) || (ins.op === Op.Mov && kept.has(ins.a!))) b.ins.push(ins);
      else if (from === double || from === p.types.mostly) b.ins.push(move(ins.dst, ins.a!, ins));
      else if (from?.kind === TK.Undef) b.ins.push(move(ins.dst, p.constant(double, NaN, ""), ins));
      else {
        const found = new Var(fn.vars.length, VK.Temp, either), asked = model.clone();
        fn.vars.push(found);
        asked.dst = ins.dst;
        asked.args = [found];
        ins.dst = found;
        b.ins.push(ins, asked);
      }
    }
  }
  for (const v of kept) v.type = double;
}

function integerIn(t: Type): Type | null {
  const all = t.members.filter(m => !m.isNullish());
  return all.length === 1 && all[0].kind === TK.Int && all[0].enm === null ? all[0] : null;
}

/** A variable for an integer or nothing that gets nothing but integers is one for an integer. */
export function keepAsIntegers(p: Program, fn: Fn): void {
  const kept = new Set<Var>(fn.vars.filter(v => v.type.kind === TK.Union && v.kind <= VK.Local && !v.zeroed && integerIn(v.type) !== null));
  if (kept.size === 0 || fn.resumable) return;
  countDefinitions(fn);
  const all = fn.blocks.flatMap(b => b.ins.slice()), isCopy = (ins: Ins): boolean => ins.op === Op.Mov || (ins.op === Op.Conv && !ins.wraps);
  const isTold = (ins: Ins): boolean => ins.op === Op.Is && ins.name === "" && (ins.ty!.isNullish() || ins.ty === integerIn(ins.a!.type));
  for (let size = -1; size !== kept.size; ) {
    size = kept.size;
    for (const ins of all) {
      if (ins.dst !== null && kept.has(ins.dst) && (ins.dst.addressed || !isCopy(ins) || (ins.a!.type.kind !== TK.Int && !kept.has(ins.a!)))) kept.delete(ins.dst);
      const isFine = ins.a !== null && kept.has(ins.a) && (isCopy(ins) ? !ins.checked || ins.dst!.type.isNumber() || kept.has(ins.dst!) : isTold(ins));
      if (!isFine) eachOperand(ins, v => void kept.delete(v));
    }
  }
  for (const b of fn.blocks) {
    for (const [i, ins] of b.ins.entries()) {
      if (ins.a === null || !kept.has(ins.a)) continue;
      if (ins.op === Op.Is) b.ins[i] = move(ins.dst!, p.constant(p.types.bool, ins.ty!.isNullish() ? 0 : 1, ""), ins);
      else if (ins.op === Op.Mov && !kept.has(ins.dst!)) ins.op = Op.Conv;
      else if (ins.dst!.type.kind === TK.F64) ins.checked = false;
    }
  }
  for (const v of kept) v.type = integerIn(v.type)!;
}

/** `r = v === undefined ? 0 : v`, as `b` ends: what looks at `v` for that */
function orZero(b: Block, ways: Map<Block, int>, uses: Map<Var, int>): Ins[] {
  const end = b.last(), test = b.ins.at(-2), yes = end.to, no = end.other, source = (v: Var): Var => (v.defs === 1 && v.def?.op === Op.Mov && b.ins.includes(v.def!) ? v.def!.a! : v);
  if (end.op !== Op.Br || test?.op !== Op.Is || test!.dst !== end.a || uses.get(test!.dst!) !== 1 || test!.name !== "" || test!.ty!.kind !== TK.Undef || ways.get(yes!) !== 1 || ways.get(no!) !== 1) return [];
  const zero = yes!.ins[0], chain = no!.ins.slice(0, -1), v = source(test!.a!);
  if (yes!.ins.length !== 2 || zero.op !== Op.Mov || zero.a!.kind !== VK.Const || zero.a!.type.kind !== TK.Int || zero.a!.num !== 0 || yes!.last().op !== Op.Jmp || no!.last().op !== Op.Jmp || yes!.last().to !== no!.last().to) return [];
  const isPassedOn = (ins: Ins, i: int): boolean => (ins.op === Op.Mov || ins.op === Op.Conv || (ins.op === Op.Un && ins.sub === B.ToInt32)) && !ins.checked && ins.dst!.type.kind === TK.Int && ins.dst!.type.lo <= 0 && ins.dst!.type.hi >= 0 && (i === 0 ? source(ins.a!) === v : ins.a === chain[i - 1].dst) && (i === chain.length - 1 || (ins.dst!.defs === 1 && uses.get(ins.dst!) === 1));
  return chain.length > 0 && chain.every(isPassedOn) && chain[chain.length - 1].dst === zero.dst && !b.ins.some(ins => ins.dst === v) ? [test!, chain[0]] : [];
}

/** A variable for an integer or `undefined`, which is only ever taken for 0, is one for an integer. */
export function keepOrZero(p: Program, fn: Fn): void {
  const isFit = (v: Var): boolean => v.type.kind === TK.Union && v.type.members.length === 2 && v.type.has(TK.Undef) && v.kind <= VK.Local && !v.zeroed && (integerIn(v.type)?.lo ?? 1) <= 0 && integerIn(v.type)!.hi >= 0;
  const kept = new Set<Var>(fn.vars.filter(isFit)), ways = new Map<Block, int>(), uses = new Map<Var, int>();
  if (kept.size === 0 || fn.resumable) return;
  countDefinitions(fn);
  for (const b of fn.blocks) eachNext(b, to => void ways.set(to, (ways.get(to) ?? 0) + 1));
  const all = fn.blocks.flatMap(b => b.ins.slice()), isCopy = (ins: Ins): boolean => ins.op === Op.Mov || (ins.op === Op.Conv && !ins.wraps && !ins.checked);
  for (const ins of all) eachOperand(ins, v => void uses.set(v, (uses.get(v) ?? 0) + 1));
  const blind = new Set<Ins>(fn.blocks.flatMap(b => orZero(b, ways, uses)));
  for (let size = blind.size === 0 ? 0 : -1; size !== kept.size && size !== 0; ) {
    size = kept.size;
    for (const ins of all) {
      if (ins.dst !== null && kept.has(ins.dst) && (ins.dst.addressed || !isCopy(ins) || (ins.a!.type.kind !== TK.Int && ins.a!.type.kind !== TK.Undef && !(kept.has(ins.a!) && ins.a!.type === ins.dst.type)))) kept.delete(ins.dst);
      if (!blind.has(ins) && !(isCopy(ins) && kept.has(ins.dst!))) eachOperand(ins, v => void kept.delete(v));
    }
  }
  for (const b of blind.size === 0 ? [] : fn.blocks) {
    const split = orZero(b, ways, uses);
    if (split.length > 0 && kept.has(split[0].a!) !== kept.has(split[1].a!)) return;
  }
  for (const b of blind.size === 0 ? [] : fn.blocks) {
    for (const [i, ins] of b.ins.entries()) {
      if (ins.op === Op.Is && kept.has(ins.a!)) b.ins[i] = move(ins.dst!, p.constant(p.types.bool, 0, ""), ins);
      else if (ins.dst !== null && kept.has(ins.dst) && ins.a!.type.kind === TK.Undef) ins.a = p.constant(p.types.range(0, 0), 0, "");
      if (ins.dst !== null && kept.has(ins.dst) && !kept.has(ins.a!)) ins.op = Op.Conv;
    }
  }
  for (const v of blind.size === 0 ? [] : [...kept]) v.type = integerIn(v.type)!;
}

/** Doubles that have been made of integers are compared, and taken for integers, as those. */
export function lookBehindDoubles(p: Program, fn: Fn): void {
  countDefinitions(fn);
  const behind = (v: Var): Var | null => {
    const def = v.defs === 1 && !v.addressed && v.kind === VK.Temp ? v.def : null, from = def?.a ?? null;
    if (from === null || v.type.kind !== TK.F64 || from.addressed || from.defs > 1 || from.kind === VK.Global || from.kind === VK.Local) return null;
    if (def!.op === Op.Mov) return behind(from);
    return def!.op === Op.Conv && from.type.kind === TK.Int && Math.max(-from.type.lo, from.type.hi) <= 2 ** 53 ? from : null;
  };
  const whole = (v: Var): Var | null => (v.kind === VK.Const && Number.isSafeInteger(v.num) ? p.constant(p.types.range(v.num + 0, v.num + 0), v.num + 0, "") : behind(v));
  for (const b of fn.blocks) {
    for (const ins of b.ins) {
      if (ins.a?.type.kind !== TK.F64) continue;
      if (ins.op === Op.Conv && ins.dst!.type.kind === TK.Int) ins.a = behind(ins.a!) ?? ins.a;
      if (ins.op !== Op.Bin || ins.sub < B.Lt || ins.sub > B.Ne || ins.b!.type.kind !== TK.F64) continue;
      const left = whole(ins.a!), right = whole(ins.b!);
      if (left !== null && right !== null) (ins.a = left), (ins.b = right);
    }
  }
}

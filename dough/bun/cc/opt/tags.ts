// Numbers that stencils find in registers: the first of those that are always there, and in woven code the second too.
import { wrapI64 } from "dough";
import type { i64, int } from "dough";
import { isSum } from "./address.ts";
import { uses } from "./carries.ts";
import { forgetEdge, splitEdge } from "./edges.ts";
import { Mend, paramIn, SHIFT_OF_MEND, Stands } from "./holes.ts";
import { Block, Cc, drop, eachOperand, Fl, Fn, Ins, insertBefore, mapOperands, Op, Site, Ty } from "./ir.ts";
import { R } from "./machine.ts";
import { order } from "./order.ts";
import { isPlait, OF_STRAND, PLAIT } from "./plaits.ts";
import { isStrand } from "./spools.ts";
import { Refused } from "./variables.ts";
import type { World } from "./world.ts";

/** In the name of a stencil of plaits */
const KEEPS_TAG = 8;
export const PLACES_OF_TAGS = [R.Bx, R.Bp];
/** Which argument it is in plaits */
const PLACE_OF_TAG = 14;
/** Which result of a call it is */
export const TAG_AGAIN = 9;

const put = (i: Ins, ahead: Ins): Ins => insertBefore(ahead, i);

function change(i: Ins, from: Ins, to: Ins): void {
  mapOperands(i, v => (v !== from ? v : (from.uses--, to.uses++, to)));
}

function useTag(fn: Fn, i: Ins, tag: i64, it: Ins): void {
  if (i.n !== 2 || i.b.ty !== Ty.I64 || !i.b.isConst || i.a.isConst) return;
  const [b, isBelow] = [i.b, i.x === Cc.B || i.x === Cc.Be];
  const least = i.x === Cc.A || i.x === Cc.Be ? wrapI64(b.imm + 1n) : b.imm;
  if (i.op === Op.Cmp && i.x >= Cc.B && i.x <= Cc.A && least === tag) i.x = isBelow ? Cc.B : Cc.Ae;
  else if (i.op === Op.Cmp && i.x >= Cc.B && i.x <= Cc.A && least === -tag && (least & (least - 1n)) === 0n) {
    change(i, i.a, put(fn.make2(Op.And, Ty.I64, i.a, it), i));
    i.x = isBelow ? Cc.Eq : Cc.Ne;
    return change(i, b, fn.const(Ty.I64, 0n));
  } else if (isSum(i) && b.imm === -tag) [i.op, i.fl] = [Op.Sub, 0];
  else if (b.imm !== tag) return;
  change(i, b, it);
}

/** On all ways to `i`. */
function behind(ahead: Ins, i: Ins): boolean {
  if (ahead.block !== i.block) return ahead.block.dominates(i.block);
  for (let k = i.prev; k !== null; k = k.prev) if (k === ahead) return true;
  return false;
}

/** A word that is not below the tag has a number of 32 bits more than that. To take the tag away is the test as well. */
function takeTagAway(fn: Fn, c: Ins, it: Ins): void {
  const [v, b] = [c.a, c.block];
  if ((c.x !== Cc.B && c.x !== Cc.Ae) || c.uses !== 1 || b.end.op !== Op.Branch || b.end.a !== c || (v.fl & Fl.Stays) !== 0) return;
  const [yes, no] = c.x === Cc.Ae ? [b.succ[0], b.succ[1]] : [b.succ[1], b.succ[0]];
  if (yes.pred.length > 1 || no.phis.length > 0) return;
  const [cuts, wides, others]: [Ins[], Ins[], Ins[]] = [[], [], []];
  for (const at of fn.blocks) {
    if (at.phis.some(phi => uses(phi, v))) return;
    for (let i = at.first; i !== null; i = i.next) {
      if (i.op === Op.Zext && i.a.op === Op.Trunc && i.a.a === v && i.a.ty === Ty.I32 && yes.dominates(at)) wides.push(i);
      if (i === c || !uses(i, v)) continue;
      if (i.op === Op.Trunc && yes.dominates(at)) cuts.push(i);
      else others.push(i);
    }
  }
  const isOnASide = (at: Block): boolean => yes.dominates(at) || (no.pred.length === 1 && no.dominates(at)) || !b.dominates(at);
  const leaves = no.pred.length > 1 && no.first === no.end;
  if (wides.length === 0 || !others.every(i => behind(i, c) || (i.block.isCold && (isOnASide(i.block) || (leaves && i === no.end)))))
    return;
  const way = leaves && uses(no.end, v) ? splitOff(fn, b, no) : no;
  if (way !== no) others.push(way.end);
  const less = put(fn.make2(Op.Sub, Ty.I64, v, it), c);
  for (const i of cuts) change(i, v, less);
  for (const wide of wides) {
    for (const at of fn.blocks) {
      for (const phi of at.phis) change(phi, wide, less);
      for (let i = at.first; i !== null; i = i.next) change(i, wide, less);
    }
    drop(wide);
  }
  for (const i of cuts) if (i.uses === 0) drop(i);
  // It may be an address, which the collector has to find.
  const atOnce = others.filter(i => way.pred.length === 1 && way.dominates(i.block));
  const head = way.first!;
  const back = atOnce.length > 0 ? put(fn.make1(Op.Opaque, Ty.I64, put(fn.make2(Op.Add, Ty.I64, less, it), head)), head) : v;
  for (const i of atOnce) change(i, v, back);
  for (const i of others) if (yes.dominates(i.block)) change(i, v, put(fn.make2(Op.Add, Ty.I64, less, it), i));
}

/** The way from `from` gets its own copy of a block that does nothing but leave. */
function splitOff(fn: Fn, from: Block, to: Block): Block {
  const copy = splitEdge(fn, from, to);
  forgetEdge(copy, to);
  copy.succ.length = 0;
  const jump = copy.end;
  eachOperand(put(fn.clone(to.end), jump), v => void v.uses++);
  drop(jump);
  copy.isCold = true;
  copy.frequency = 0.0;
  order(fn);
  return copy;
}

function arriving(fn: Fn, place: int, number: i64): Ins {
  const it = paramIn(fn, place);
  if (number !== 0n) [it.fl, it.imm] = [Fl.Fixed, number];
  return it;
}

/** `tag`: zero if it is not known. */
function inPlait(fn: Fn, tag: i64, stands: u16[]): void {
  const first = arriving(fn, R.Bx, tag);
  const atEnd = new Map<Block, Ins>();
  const tests: Ins[] = [];
  for (const b of fn.blocks) {
    let it = b === fn.entry ? first : atEnd.get(b.pred.find(from => from.order < b.order)!)!;
    for (let i = b.first; i !== null; i = i.next) {
      if (tag !== 0n) useTag(fn, i, tag, it);
      if (i.op === Op.Cmp && i.b === first && (i.fl & Fl.Tells) !== 0) tests.push(i);
      if (i.op !== Op.Call && i.op !== Op.Tail) continue;
      if (fn.sites[i.y].convention !== PLAIT) throw new Refused("a call");
      const isFunction = (i.fl & Fl.Direct) !== 0 && (stands[i.x] & (OF_STRAND - 1)) === 0;
      if (!isFunction && i.args[PLACE_OF_TAG].op !== Op.Undef) throw new Error("the place of the tag is taken");
      if (!isFunction) (i.args[PLACE_OF_TAG] = it).uses++;
      if (i.op === Op.Tail || (i.fl & Fl.HasToJump) !== 0) continue;
      it = put(fn.make1(Op.Result, Ty.I64, i), i.next!);
      it.x = TAG_AGAIN;
    }
    atEnd.set(b, it);
  }
  for (const b of fn.blocks)
    if (b.pred.some(from => atEnd.get(from) !== atEnd.get(b.pred[0]))) throw new Refused("ways join behind a call");
  if ([...atEnd.values()].every(it => it === first)) for (const c of tests) takeTagAway(fn, c, first);
}

function inCloth(fn: Fn, numbers: i64[]): void {
  const all = numbers.map((it, k) => (fn.above < 0 ? fn.const(Ty.I64, it) : arriving(fn, PLACES_OF_TAGS[k], it)));
  const tests: Ins[] = [];
  for (const b of fn.blocks) {
    for (let i = b.first; i !== null; i = i.next) {
      if (fn.above > 0) useTag(fn, i, numbers[0], all[0]);
      if (i.op === Op.And && i.b.is(numbers[1]) && i.ty === Ty.I64) change(i, i.b, all[1]);
      if (i.op === Op.Cmp && i.b === all[0] && (i.fl & Fl.Tells) !== 0 && fn.above > 0) tests.push(i);
      const mend = i.imm >> BigInt(SHIFT_OF_MEND);
      if (i.op !== Op.Tail || (i.fl & Fl.Direct) === 0 || mend < BigInt(Mend.Next) || mend > BigInt(Mend.Again)) continue;
      const site = fn.sites[i.y];
      i.y = fn.sites.push(new Site(site.convention, site.stack, site.vectors, [...site.places, ...PLACES_OF_TAGS], site.results)) - 1;
      for (const it of all) it.uses += i.args.push(it) > 0 ? 1 : 0;
    }
  }
  for (const c of tests) takeTagAway(fn, c, all[0]);
}

export function keepTags(world: World, fn: Fn): void {
  const standing = world.stands[fn.symbol];
  if (isPlait(standing) && (standing & KEEPS_TAG) !== 0) inPlait(fn, world.always.at(1) ?? 0n, world.stands);
  else if (!isStrand(standing) && world.clothsKeepTags && world.always.length > 2) inCloth(fn, world.always.slice(1, 3));
}

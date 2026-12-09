// Plaits: braids whose registers have types. All their parts take the same arguments.
import { i64 } from "dough";
import { MEANING, MEANS_FIRST } from "../all.ts";
import { Place } from "./build.ts";
import { Refused } from "./variables.ts";
import { forgetEdge, goOnly, retarget } from "./edges.ts";
import { Stands } from "./holes.ts";
import { Block, eachOperand, Fl, Fn, Ins, insertBefore, mapOperands, Op, Ty } from "./ir.ts";
import { OF_ARM64, R } from "./machine.ts";
import { order, sweep } from "./order.ts";
import type { World } from "./world.ts";

/** A convention. */
export const PLAIT = 7;
export const KEPT_BY_PLAITS: u32 = 0x3020;
export const KEPT_BY_PLAITS_ON_ARM64: u32 = 0x32000;
/** The argument that says where to go. */
export const PLACE_IN_PLAITS = 11;
// In the names.
const OF_STENCIL = 80;
export const OF_STRAND = 8;
const AS_USUAL = [R.R12, R.R13, R.R14, R.R15, R.Di, R.Si, R.Dx, R.Cx, R.R8, R.R9, R.R11, R.Ax];
/** The context, the window, the depth, eight spools, and four that do not last. */
const PLACES = [R.R13, R.Bp, R.R12, R.R8, R.R9, R.R10, R.R11, R.Si, R.Di, R.R14, R.R15, R.Ax, R.Cx, R.Dx, R.Bx];
const AS_USUAL_ON_ARM64 = [16, 13, 17, 18, 19, 20, 21, 22, 23, 0, 1, 2, 3, 4, 5];
const PLACES_ON_ARM64 = [13, 16, 17, 4, 5, 6, 7, 8, 9, 10, 11, 0, 1, 2, 3];

export const isPlait = (standing: int): boolean =>
  standing >= Stands.IsStencil
    ? (standing & OF_STENCIL) === OF_STENCIL
    : standing >> 8 === Stands.ForStrand >> 8 && (standing & OF_STRAND) !== 0;

/** For where `preserve_none` has it. */
export function placeInPlait(place: u32, isArm64: boolean): u32 {
  if ((place & Place.Stack) !== 0) return PLACES[AS_USUAL.length + (place >>> 15)];
  const r = place & 31;
  if (isArm64) return r >= OF_ARM64.firstVector ? place : (place - r + PLACES_ON_ARM64[AS_USUAL_ON_ARM64.indexOf(r)]) >>> 0;
  return (place - r + (r >= R.X0 ? r + 8 : PLACES[AS_USUAL.indexOf(r)])) >>> 0;
}

/** Says of an argument that it has 32 bits, or 16. */
export function noteWidth(v: Ins, standing: int): Ins {
  if (v.op === Op.Param) v.imm = i64((standing & 1) === 0 ? 0xffffffff : 0xffff);
  return v;
}

/** An address becomes a part of what accesses it. Who computes with it gets one of his own. */
export function copyAddresses(fn: Fn): void {
  const addresses = new Set<Ins>();
  const isAccess = (i: Ins): boolean => i.op === Op.Load || i.op === Op.Store;
  for (const b of fn.blocks) for (let i = b.first; i !== null; i = i.next) if (isAccess(i) && i.a.op === Op.Add) addresses.add(i.a);
  for (const b of fn.blocks) {
    for (let i = b.first; i !== null; i = i.next) {
      if (i.op !== Op.Shr || !addresses.has(i.a) || i.a.b.isConst) continue;
      i.a.uses--;
      i.a = insertBefore(i, fn.make2(Op.Add, i.a.ty, i.a.a, i.a.b));
      i.a.uses = 1;
    }
  }
}

/** What is loaded into the first lane of a vector goes there at once. Who seldom wants the bits gets them from there. */
export function loadFloats(world: World, fn: Fn): void {
  const isWord = (v: Ins): boolean => v.op === Op.Load && v.ty === Ty.I64 && v.x === Ty.I64 && !v.writes && !v.block.isCold;
  const takes = (i: Ins): boolean => i.op === Op.Insn && (world.link.patterns.words[i.x + 2] & MEANING) === MEANS_FIRST && i.ty === Ty.V128 && isWord(i.args[0]);
  const [taken, seldom] = [new Set<Ins>(), new Map<Ins, int>()];
  for (const b of fn.blocks) {
    for (let i = b.first; i !== null; i = i.next) {
      if (takes(i)) taken.add(i.args[0]);
      if (takes(i) || b.isCold) eachOperand(i, v => void seldom.set(v, (seldom.get(v) ?? 0) + 1));
    }
  }
  for (const v of [...taken]) if (seldom.get(v) !== v.uses || v.uses === 1) taken.delete(v);
  for (const b of taken.size === 0 ? [] : fn.blocks) {
    for (let i = b.first; i !== null; i = i.next) {
      const it = i;
      if (takes(it) && taken.has(it.args[0])) it.to = insertBefore(it, fn.make1(Op.Bitcast, Ty.V128, it.args[0]));
      else mapOperands(it, v => (taken.has(v) ? insertBefore(it, fn.make1(Op.Bitcast, Ty.I64, v)) : v));
    }
  }
  for (const v of taken) [v.ty, v.x, v.known, v.facts] = [Ty.F64, Ty.F64, null, null];
  if (taken.size > 0) sweep(fn);
}

function has(b: Block, test: (i: Ins) => boolean): boolean {
  for (let i = b.first; i !== null; i = i.next) if (test(i)) return true;
  return false;
}

function cutSome(fn: Fn, isCall: (i: Ins) => boolean, again: Block): boolean {
  const isTouched = new Uint8Array(fn.blocks.length);
  for (let isNews = true; isNews;) {
    isNews = false;
    for (const b of fn.blocks) {
      if (isTouched[b.order] === 1 || !(b.pred.some(from => isTouched[from.order] === 1) || has(b, i => i.changes))) continue;
      isTouched[b.order] = 1;
      isNews = true;
    }
  }
  const mustCall = (b: Block): boolean =>
    has(b, isCall) ||
    (isTouched[b.order] === 0 && b.succ.length > 0 && b.succ.every(to => to === again || (to.order > b.order && mustCall(to))));
  let did = false;
  for (const b of fn.blocks) {
    for (const to of isTouched[b.order] === 0 && b.succ.length > 1 ? b.succ.slice() : []) {
      if (!mustCall(to) || b.succ.includes(again)) continue;
      forgetEdge(b, to);
      retarget(fn, b, to, again);
      again.pred.push(b);
      did = true;
    }
  }
  return did;
}

/** What needs a call is left to the long form, which starts over. So nothing must have been written by then. */
export function leaveCalls(fn: Fn, stands: u16[], isTrained: boolean): void {
  const isCall = (i: Ins): boolean =>
    i.op === Op.Call && fn.sites[i.y].convention !== PLAIT && ((i.fl & Fl.Direct) === 0 || stands[i.x] === 0);
  const never = fn.blocks.find(b => has(b, i => i.op === Op.Call && (i.fl & Fl.Direct) !== 0 && stands[i.x] >> 8 === Stands.ForNever >> 8));
  if (never === undefined) return;
  const again = never.succ.find(b => b.first!.op === Op.Call && (b.first!.fl & Fl.HasToJump) !== 0 && b.phis.length === 0);
  if (again === undefined) throw new Refused("no way to start over");
  const hasNowhereToGo = has(never, i => i.op === Op.Call && (i.fl & Fl.Direct) !== 0 && stands[i.x] === Stands.ForNever + 2);
  if (hasNowhereToGo && !isTrained && fn.blocks.some(b => has(b, isCall))) throw new Error("this case of a plait takes a call, but has no long form: say atLength() in it");
  while (cutSome(fn, isCall, again)) {
    order(fn);
    sweep(fn);
  }
  goOnly(
    never,
    never.succ.find(b => b !== again)!,
  );
  order(fn);
  sweep(fn);
}

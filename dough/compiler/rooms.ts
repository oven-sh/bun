"use dough";
import { Fn, Ins, Op, VK, Var } from "./ir.ts";
import { Program } from "./program.ts";
import { Reach } from "./reach.ts";
import { TK } from "./types.ts";

const LARGEST = 1 << 20;

/** It leaves the address and the length as they are. */
export function isOnlyUsed(ins: Ins): boolean {
  return ins.place!.projs.length > 0 ? ins.op !== Op.Addr : ins.op === Op.Len || ins.op === Op.Nop || (ins.op === Op.Borrow && ins.dst!.type.kind === TK.Slice);
}

/** A closure that has been put in place stores to the number. */
function isStoredTo(fn: Fn, v: Var): boolean {
  return v.addressed || fn.blocks.some(b => b.ins.some(ins => ins.place?.base === v && ins.op !== Op.Load));
}

/** A guess, which the program tests. */
function most(fn: Fn, v: Var, depth: int): number {
  if (v.kind === VK.Const) return v.num;
  if (v.kind === VK.Param || isStoredTo(fn, v)) return Infinity;
  const defs = fn.blocks.flatMap(b => (b.reachable ? b.ins.filter(ins => ins.dst === v) : []));
  const results = (t: Fn): number[] => t.blocks.filter(b => b.reachable && b.last().op === Op.Ret).map(b => most(t, b.last().a!, depth + 1));
  const of = (ins: Ins): number => (ins.op === Op.Mov || ins.op === Op.Conv ? most(fn, ins.a!, depth + 1) : ins.op === Op.Call ? Math.max(0, ...results(ins.fn!)) : Infinity);
  return depth > 8 || defs.length === 0 ? Infinity : Math.max(...defs.map(of));
}

/** What makes the value that `put` stores, if that goes nowhere else. */
function makerOf(fn: Fn, put: Ins): Ins | null {
  const all = fn.blocks.flatMap(b => b.ins.slice());
  const isOnce = (ins: Ins): boolean => !fn.blocks.some(l => l.isLoop && fn.blocks.some(b => l.order <= b.order && b.order < l.loopEnd && b.ins.includes(ins)));
  for (let user = put; user.a !== null && isOnce(user); ) {
    const v = user.a, defs = all.filter(ins => ins.dst === v);
    if (defs.length !== 1 || all.some(ins => ins !== user && (ins.a === v || ins.b === v || ins.args.includes(v) || (ins.place?.base === v && !isOnlyUsed(ins))))) return null;
    if (defs[0].op !== Op.Mov) return defs[0].op === Op.Prim && defs[0].name === "typedNew" && isOnce(defs[0]) ? defs[0] : null;
    user = defs[0];
  }
  return null;
}

/** The typed arrays that a module makes once and keeps get their room among the globals, so that it is known where they are. Each thread has its own globals. */
export function settle(p: Program, reach: Reach): Var[] {
  const makers = new Map<Var, Ins | null>(), setters = new Map<Var, Fn>();
  for (const fn of reach.fns) {
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        const g = ins.place?.base;
        if (g === undefined || g.kind !== VK.Global || g.type.kind !== TK.Typed || g.type.room > 0 || isOnlyUsed(ins)) continue;
        makers.set(g, ins.op === Op.MoveIn && ins.init && !fn.resumable && !makers.has(g) && (fn.module.init === fn || fn.module.pieces.includes(fn)) ? makerOf(fn, ins) : null);
        setters.set(g, fn);
      }
    }
  }
  const all: Var[] = [];
  for (const [g, maker] of makers) {
    if (maker === null || !g.own || g.isSeenByTasks || g.isCache || g.home === null || p.isPolicy(g.home!) || p.types.holdsSecret(g.type)) continue;
    const room = most(setters.get(g)!, maker.args[0], 0);
    if (room < 1 || room > (p.guest === null ? LARGEST : 4096)) continue;
    g.room = room | 0;
    maker.home = g;
    all.push(g);
  }
  all.sort((a, b) => a.room - b.room);
  return all;
}

/** Small typed arrays that have no other owners than variables get their room on the stack. Escapes takes it back unless it can tell that no view outlives the call. */
export function keepNearby(p: Program, fn: Fn): void {
  if (fn.resumable || fn.blocks.length > 400 || !fn.blocks.some(b => b.ins.some(ins => ins.name === "typedNew"))) return;
  const all = fn.blocks.flatMap(b => b.ins.slice()), defsOf = (v: Var): Ins[] => all.filter(ins => ins.dst === v);
  let left = 4;
  for (const made of all.filter(ins => ins.name === "typedNew")) {
    let size = made.args[0];
    while (size.kind <= VK.Local && defsOf(size).length === 1 && !isStoredTo(fn, size) && !size.zeroed && defsOf(size)[0].op <= Op.Conv && !defsOf(size)[0].wraps) size = defsOf(size)[0].a!;
    const type = made.dst!.type, elem = type.elem!, bytes = elem.kind !== TK.Int ? 8 : elem.hi < 256 ? 1 : elem.hi < 65536 ? 2 : 4;
    if (size.kind !== VK.Const || size.num < 1 || size.num * bytes > 256 || p.types.holdsSecret(type) || left === 0) continue;
    const owners = new Set<Var>([made.dst!]);
    let stays = true;
    for (const v of owners) {
      for (const ins of all) {
        if (ins.a === v && ins.op === Op.Mov) owners.add(ins.dst!);
        else if (ins.place?.base === v) stays &&= isOnlyUsed(ins) && ins.op !== Op.MoveIn && ins.op !== Op.MoveOut;
        else if (ins.a === v || ins.b === v || ins.args.includes(v)) stays &&= ins.op === Op.Drop;
      }
      stays &&= defsOf(v).length === 1 && v.type === type && v.kind <= VK.Local;
    }
    if (!stays) continue;
    for (const v of owners) v.nearby = v === made.dst ? size.num | 0 : 0;
    left--;
  }
}

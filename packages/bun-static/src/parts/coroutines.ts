// The rules of borrows.ts for functions that suspend. See "Futures" in DESIGN.md.
//
// A generator is one more object that holds what its frame has. An async function may keep an operand if its caller waits for it.

import type { Reg } from "../lower";
import type { Body } from "./bodies";
import { leafOf, sortOf, within, type Hold, type Walk } from "./borrows";
import { isIdle } from "./idle";
import { IS_ASYNC, IS_GENERATOR, type IrBlock, type IrInstr } from "./ir";

const generator = () => sortOf("iterator", "%generator");
const variantOf = ({ fn }: Body) => fn.flags & (IS_ASYNC | IS_GENERATOR);
const endOf = (b: IrBlock) => b.instrs.at(-1)!.op;

/** Whether its generators inherit them. One that gets a method of its own is noticed as it is followed. */
function hasUsualMethods({ body, prover }: Walk) {
  const start = body.fn.blocks.findLast(b => b.instrs[0].op === "frame")!;
  return (
    (prover.trusts && body.facts.result.isPlain) ||
    start.instrs.some(i => body.builtinIn(i.args[3]) === "PASSING_PROTOTYPES[0]")
  );
}
/** The key is "[]" for what it yields or returns. */
function putInGenerator(walk: Walk, key: string, hold: Hold) {
  if (!hasUsualMethods(walk)) return walk.fail("generator may get a method");
  // Nothing comes out of "$source", so a recursion need not nest them.
  if (key === "$source") hold = leafOf(hold).itself;
  walk.summary.returned.add(within(generator(), key, hold));
}
/** The function needs the object after it has suspended. */
export function holdInSuspension(walk: Walk, hold: Hold) {
  if (!walk.caller) walk.suspends = true;
  else if (variantOf(walk.body) === IS_GENERATOR) putInGenerator(walk, "$source", hold);
  else if (variantOf(walk.body) === IS_ASYNC) walk.summary.lasts = true;
  else walk.fail("callee suspends");
}
/** The callee of the current instruction needs the object until its promise is settled. */
export function lendUntilSettled(walk: Walk, hold: Hold) {
  const { body, at } = walk;
  const users = body.usersOf(at.dst);
  const [next, last] = [users[0], users.at(-1)!];
  if (next?.index !== at.index + 1) return walk.fail("not awaited");
  if (last.op === "runtime" && last.x === "await" && (next === last || next.x === "go_on")) {
    let b = body.blockOf[last.index];
    while (endOf(b) !== "suspend") b = b.succs[0];
    return ((walk.waits ??= new Set()).add(b), holdInSuspension(walk, hold));
  }
  const passesOn = next.op === "ret" || (next.op === "call" && body.builtinIn(next.args[0]) === "resolvePromise");
  passesOn && walk.caller ? (walk.summary.lasts = true) : walk.fail("not awaited");
}

/** Returns whether it has a rule for this use. */
export function useInCoroutine(walk: Walk, i: IrInstr, n: number, hold: Hold): boolean {
  const [{ body }, { op, args, dst }] = [walk, i];
  if (isIdle(i) && (variantOf(body) !== IS_ASYNC || !body.facts.at(i.index).isBarren)) walk.keptBy ??= i;
  if (op === "store" && n && body.isFrame(args[0]))
    return (walk.caller ? putInGenerator(walk, "[]", hold) : walk.fail("yielded"), true);
  if (hold.sort.target !== "%generator") return false;
  if (op !== "call") return op === "get" && !n;
  const read = n === 1 && body.setterOf(args[0]);
  if (read && read.op === "get" && read.args[0] === args[1] && body.builtinIn(read.args[1]) === "Symbol.iterator")
    return (walk.add(dst, hold), true);
  const steps =
    n === 1 ? /^(next|return|throw)$/.test(body.methodOf(i)!) : n === 2 && body.builtinIn(args[0]) === "delegateStep";
  if (steps && hold.key === "[]")
    walk.add(dst, within(sortOf("object", undefined, [[".value", 0]]), ".value", hold.inner!));
  return steps;
}

/** The blocks at whose end the object of a site is dropped: each first exit or suspension at which nothing needs it. */
export function dropsOf({ body, holds, waits }: Walk, site: IrInstr) {
  const isNeeded = (b: IrBlock) => waits?.has(b) || holds.keys().some((r: Reg) => body.liveAt(r).has(b.succs[0]));
  const [reached, drops] = [new Set([body.blockOf[site.index]]), [] as number[]];
  for (const b of reached) {
    if (b.handler) reached.add(b.handler);
    if (endOf(b) === "ret" || (endOf(b) === "suspend" && !isNeeded(b))) drops.push(b.id);
    else for (const to of b.succs) reached.add(to);
  }
  return drops;
}

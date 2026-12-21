// Calls of coroutines whose result nothing else can get hold of. See "Futures" in DESIGN.md.

import type { RegInstr } from "../ssa";
import type { Block, Flow } from "./flow";
import { flagsOf, IS_ASYNC, IS_GENERATOR } from "./ir";
import { factOf } from "./proven";

/** What stands for a helper of async functions. Their "promise" may be the frame of the caller. */
export const FOR_SINKS = new Map([
  ["pnewPromise", "sink"],
  ["presolvePromise", "deliver"],
  ["prejectPromise", "deliver_error"],
]);
/** The shortcuts of these helpers look neither at the count of their arguments, nor at those that are not given. */
export const BARE_STEPS = new Map([
  ["pnewGenerator", "new_generator"],
  ["pdelegateStep", "delegate_step"],
  ["pMETHODS.yield", "async_yield"],
  ["pMETHODS.mode", "async_mode"],
  ["pMETHODS.given", "async_given"],
]);
/** A frame has its integers with this added. They pass for some number then, and need no conversion. */
export const INTEGER_BIAS = 2n ** 62n;
/** As in steps.h. */
export const [TAKES_ITEM, IS_UNSEALED] = [1, 2];

/** IS_ASYNC, IS_GENERATOR, both or neither. Undefined unless the callee is known. */
export function variantOf(i: RegInstr) {
  const callees = i.op !== "call" ? [] : i.x.known ? [i.x.known.id] : (factOf(i).callees ?? []);
  const all = new Set(
    callees.map(id => (typeof id === "number" ? flagsOf(id) & (IS_ASYNC | IS_GENERATOR) : undefined)),
  );
  return all.size === 1 ? [...all][0] : undefined;
}

/** "go_on" is followed by the "await" itself. */
export const isAwaitedAtOnce = (flow: Flow, call: RegInstr, next: RegInstr) =>
  next.op === "runtime" &&
  (next.x === "await" || next.x === "await_step" || next.x === "go_on") &&
  next.args[1] === call.dst &&
  flow.uses[call.dst] === (next.x === "go_on" ? 2 : 1);

/** An "await" ends its block. */
export function isAwaitedMethod(flow: Flow, { instrs }: Block, read: RegInstr) {
  const last = instrs.slice(-6);
  return last.some((i, n) => i.op === "call" && i.args[0] === read.dst && isAwaitedAtOnce(flow, i, last[n + 1]));
}

/** Whether the block suspends a `for await` or a `yield*`, whose step is often there already. */
export const awaitsStep = ({ preds, instrs }: Block) =>
  instrs.at(-1)!.op === "suspend" && preds[0].instrs.at(-2)?.x === "await_step";

export const isIteratedAtOnce = (flow: Flow, call: RegInstr | undefined, next: RegInstr) =>
  call?.dst === next.args[0] && flow.uses[call.dst] === 1 && variantOf(call) === IS_GENERATOR;

export const isDelegatedStep = (flow: Flow, i: RegInstr) =>
  i.op === "call" && flow.constants[i.args[0]]?.x?.name === "pdelegateStep";
/** Whether it is the operand of `yield*`, which gets its iterator with the two instructions behind it. */
export function isDelegatedTo(flow: Flow, call: RegInstr, read: RegInstr, start?: RegInstr) {
  if (read.op !== "get" || read.args[0] !== call.dst || start?.args[1] !== call.dst) return false;
  const steps = (i: RegInstr) => isDelegatedStep(flow, i);
  return flow.uses[call.dst] === 2 && variantOf(call) === IS_GENERATOR && flow.usersOf(start.dst).some(steps);
}

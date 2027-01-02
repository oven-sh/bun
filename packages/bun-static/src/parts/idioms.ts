// Pairs of built-in operations of a sealed program that need nothing between them. static_tier/idioms.h has what they become.

import type { Reg } from "../lower";
import type { RegInstr } from "../ssa";
import { STRING, type Flow } from "./flow";

const isPlainCall = ({ op, x }: RegInstr) => op === "call" && !x.spread && !x.isCounted;
/** Those that only refuse undefined come last. */
function usesOf(flow: Flow, r: Reg): RegInstr[] | undefined {
  if (flow.sets[r] === 1 && !flow.slots.has(r))
    return flow.usersOf(r).toSorted((a, b) => +(a.op === "nonnull") - +(b.op === "nonnull"));
}

/** The call in `/literal/.test(x)`, and what else deals with the pattern. */
export function testOf(flow: Flow, pattern: RegInstr) {
  const [read, call, ...others] = usesOf(flow, pattern.dst) ?? [];
  if (!call || read.op !== "get" || flow.constants[read.args[1]]?.x !== "test" || usesOf(flow, read.dst)?.length !== 1)
    return;
  const isTest =
    isPlainCall(call) && call.args.length === 3 && call.args[0] === read.dst && others.every(i => i.op === "nonnull");
  return isTest ? { call, key: read.args[1], needless: [read, ...others] } : undefined;
}
/** Whether the call of that method gives its receiver back if the literal does not match. */
export const replacesWith = (flow: Flow, pattern: RegInstr, call: RegInstr, method?: string) =>
  /^String.prototype.replace(All)?$/.test(method!) &&
  (method!.endsWith("All") ? /^r\w*g/ : /^r/).test(flow.constants[pattern.args[1]]!.x.name) &&
  flow.uses[pattern.dst] === 1 &&
  call.args.length === 4 &&
  call.args[2] === pattern.dst &&
  flow.types[call.args[3]] === STRING;

/** The stub that does both for `...map.values()` or `...new Set(list)`, and its operand. */
export function spreadOf(flow: Flow, i: RegInstr, next: RegInstr, method?: string): [string, Reg] | undefined {
  if (next.op !== "runtime" || next.x !== "append" || next.args[1] !== i.dst || flow.uses[i.dst] !== 1 || i.x.spread)
    return;
  const part = /^Map.prototype.(keys|values|entries)$/.exec(method!)?.[1];
  if (part) return [`append_${part}`, i.args[1]];
  if (i.op === "new" && !i.x.hasTarget && i.args.length === 3 && flow.constants[i.args[0]]?.x?.name === "pSet")
    return ["append_distinct", i.args[2]];
}

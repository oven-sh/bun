// The function that a call is expected to run.

import { FUNCTIONS, SHORTCUTS } from "../../runtime";
import { CONSTRUCTS, functionOf } from "../ir";
import type { Prediction } from "../predict";
import { FINDS_CLOSURE, OF_LIST, OF_OBJECT, OF_OTHER, OF_STRING } from "../profile";
import { labelOf } from "../shelf";

/** As a profile does, it expects what it finds so often. */
export const USUAL_SHARE = 0.75;

export interface Target {
  /** The id of a function, or of the stub for a built-in. */
  callee: number;
  /** FINDS_CLOSURE or 0. */
  kinds: number;
  /** Of a built-in. */
  name?: string;
  /** It is written as a method or an accessor, so a prototype has not got it by an assignment. */
  isMember?: boolean;
}

const closures = new Map<number, Set<number>>();
const closuresIn = (id: number) =>
  new Set<number>(functionOf(id)?.blocks.flatMap(b => b.instrs.flatMap(i => (i.op === "closure" ? i.x : []))));

const targets = new Map<number | string, Target | undefined>();
function describe(target: number | string): Target | undefined {
  if (typeof target === "string") {
    const stub = FUNCTIONS.get(`part_${SHORTCUTS.get(target)}`);
    return stub && { callee: stub.index + 1, kinds: 0, name: target };
  }
  const label = labelOf(target);
  if (!label?.callee && !label?.description.constructs) return;
  const { captures, parent, flags } = functionOf(target)!;
  const isClosure = captures || closures.getOrInsertComputed(parent, closuresIn).has(target);
  return { callee: target, kinds: isClosure ? FINDS_CLOSURE : 0, isMember: !(flags & CONSTRUCTS) };
}
export const forgetCallees = () => (closures.clear(), targets.clear());

/** "key" is that of the method, if it is one. */
export function targetOf(prediction: Prediction | undefined, key?: string) {
  // The targets of these are what they call in turn.
  if (key === "call" || key === "apply") return;
  const [target, share] = prediction?.targets[0] ?? [];
  return target && share! >= USUAL_SHARE ? targets.getOrInsertComputed(target, describe) : undefined;
}

/** What a built-in method is read from. */
export function kindOfHolder(name: string) {
  const holder = /^(\w+)\.prototype/.exec(name)?.[1];
  if (holder === "Array" || holder === "TypedArray" || holder === "Buffer") return OF_LIST;
  return holder === "String" ? OF_STRING : holder === "Number" ? OF_OTHER : OF_OBJECT;
}

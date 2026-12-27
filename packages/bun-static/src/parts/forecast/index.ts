// What a profile would probably say of each instruction, by what is predicted of its values. Generated code checks all of it.

import { STRING_TAG } from "../../image";
import type { RegInstr } from "../../ssa";
import type { Flow } from "../flow";
import type { IrInstr } from "../ir";
import { VIEWS } from "../numbers";
import { FIRST_FUNCTION } from "../outline";
import { heatOf, KINDS, originOf, type Origin, type Prediction } from "../predict";
import { OF_LIST, OF_OTHER, type Facts } from "../profile";
import { SEEN } from "../seen";
import { forgetCallees, kindOfHolder, targetOf } from "./callees";
import { forgetLayouts, layoutsAt, startOf, structOf } from "./layouts";
import { areInstances, ofProperty } from "./properties";
import { predictionOf } from "./scramble";

const NO_FACTS: Facts = { changes: 0, kinds: 0, whereabouts: 0, shape: 0, slot: -1, claims: 0 };
const SEEN_AS = [
  [KINDS.nullish, SEEN.nullish],
  [KINDS.boolean, SEEN.boolean],
  [KINDS.number, SEEN.number],
  [KINDS.string, SEEN.string],
  [KINDS.record, SEEN.record],
  [KINDS.array, SEEN.list],
  [KINDS.view | KINDS.function | KINDS.other, SEEN.other],
];

const predictionFor = (flow: Flow, i: RegInstr) => predictionOf(flow.code.id, (i as IrInstr).index);

/** Unless it is proven not to be called. */
function calleeOf(flow: Flow, call: RegInstr, key?: string) {
  const [target, proven] = [targetOf(predictionFor(flow, call), key), call.fact?.callees];
  return target && (!proven || target.callee < FIRST_FUNCTION || proven.includes(target.callee)) ? target : undefined;
}
/** Its "position" is the tag of the object, or 0 if the key is a name. */
function ofComputed({ operands: [object, key] }: Prediction): Partial<Facts> | undefined {
  const isName = key && !(key & KINDS.number) && !(object & (KINDS.array | KINDS.view | KINDS.string));
  if (isName) return { position: 0 };
  if ((object & ~KINDS.nullish) === KINDS.string) return { position: STRING_TAG };
}
function ofAccess(flow: Flow, i: IrInstr, key: string): Partial<Facts> | undefined {
  const prediction = predictionFor(flow, i);
  if (!key) return prediction && ofComputed(prediction);
  if (key === "length" && i.op === "get")
    return (prediction?.operands[0]! & ~KINDS.nullish) === KINDS.record ? { kinds: OF_OTHER } : undefined;
  const call = i.op === "get" && flow.usersOf(i.dst).find(use => use.op === "call" && use.args[0] === i.dst);
  const method = call ? calleeOf(flow, call, key) : undefined;
  if (method?.name?.endsWith(`.${key}`)) {
    const kinds = kindOfHolder(method.name);
    // Without facts, the read has a way for each.
    const mayBeText = kinds === OF_LIST && key in String.prototype && prediction?.operands[0]! & KINDS.string;
    return mayBeText ? undefined : { callee: method.callee, kinds };
  }
  return prediction && ofProperty(flow, i, key, prediction, method);
}

export const forecast = {
  /** As that of a `Profile`. A number is the key of the callee. */
  factsOf(flow: Flow, i: RegInstr, key: string | number): Facts | undefined {
    const facts =
      typeof key === "number" ? calleeOf(flow, i, i.node.callee?.property?.name) : ofAccess(flow, i as IrInstr, key);
    return facts && { ...NO_FACTS, ...facts };
  },
  /** The `f` of `f.call()` or `f.apply()`. */
  forwardedBy(flow: Flow, call: RegInstr): Facts | undefined {
    const target = calleeOf(flow, call);
    return target && { ...NO_FACTS, ...target };
  },
  callersOf: (id: number) => heatOf(id)?.callers || Infinity,
  seemsToCall: (flow: Flow, call: RegInstr, id: number) => targetOf(predictionFor(flow, call))?.callee === id,
  areObjects(flow: Flow, i: RegInstr) {
    const [a = 0, b = 0] = predictionFor(flow, i)?.operands ?? [];
    return !!((a | b) & (KINDS.record | KINDS.array | KINDS.function)) && !((a | b) & (KINDS.number | KINDS.string));
  },
  isBoolean: (flow: Flow, i: RegInstr, r: number) =>
    (predictionFor(flow, i)?.operands[i.args.indexOf(r)]! & ~KINDS.nullish) === KINDS.boolean,
  whereIs: (flow: Flow, read: RegInstr) => predictionFor(flow, read)?.where,
  /** Of the object of a read. */
  seemsNoStruct(flow: Flow, read: RegInstr) {
    const prediction = predictionFor(flow, read);
    if (!prediction?.receivers.length) return false;
    return !areInstances(layoutsAt(flow.code.id, (read as IrInstr).index, prediction));
  },
  /** Likewise. */
  seemsNoArray(flow: Flow, read: RegInstr) {
    const isArray = ({ kind, name }: Origin) => kind === "builtin" && name === "Array";
    const receivers = predictionFor(flow, read)?.receivers ?? [];
    return receivers.reduce((lead, [n, share]) => lead + (isArray(originOf(n)) ? share : -share), 0) < 0;
  },
  /** Of an operand, as bits of SEEN, or 0. That mostly saves code, which is not worth a risk in a loop. */
  kindsOf(flow: Flow, i: RegInstr, r: number, isInLoop: boolean) {
    let kinds = predictionFor(flow, i)?.operands[i.args.indexOf(r)] ?? 0;
    if (i.op === "runtime" || i.op === "next") return r === i.args[0] && kinds & KINDS.array ? SEEN.list : 0;
    // What starts as false is often given a number by a store that is not followed.
    if (i.op === "binary" && forecast.isBoolean(flow, i, r)) kinds = KINDS.number;
    // A program that asks for a type has reason to expect several.
    const isLink = (i.op === "br" || i.op === "not") && (kinds & ~KINDS.nullish) === KINDS.record;
    if (i.op === "is" || !kinds || (isInLoop && !isLink)) return 0;
    if (i.op === "seq" && i.args.some(r => typeof flow.constants[r]?.x === "string")) return 0;
    if (i.op === "br" || i.op === "not") kinds |= KINDS.nullish;
    else if (i.op !== "seq" && i.op !== "leq") kinds &= ~KINDS.nullish;
    const seen = SEEN_AS.reduce((all, [bits, seen]) => (kinds & bits ? all | seen : all), 0);
    // The code for a mixture is no better than that for anything.
    const sorts = [SEEN.number, SEEN.string, SEEN.object].filter(bits => seen & bits);
    return sorts.length > 1 || seen === SEEN.nullish ? 0 : seen;
  },
  /** What an element is taken to be in. "views" are typed arrays, as positions in VIEWS. "someViews" are among unknown ones. */
  listsOf(flow: Flow, i: RegInstr): { isArray: boolean; views: number[]; someViews?: number[] } {
    const prediction = predictionFor(flow, i);
    if (!prediction) return { isArray: false, views: [] };
    const { receivers, operands } = prediction;
    const views = new Set<number>();
    // By how much arrays outweigh typed ones.
    let lead = 0;
    for (const [n, share] of receivers) {
      const origin = originOf(n);
      if (origin.kind !== "builtin") continue;
      const name = origin.name === "Buffer" ? "Uint8Array" : origin.name;
      const view = VIEWS.findIndex(view => `${view}Array` === name);
      if (view >= 0) (views.add(view), (lead -= share));
      else if (name === "Array") lead += share;
    }
    if (prediction.unknownReceivers) return { isArray: false, views: [], someViews: [...views] };
    return { isArray: views.size ? lead > 0.5 : (operands[0] & ~KINDS.nullish) === KINDS.array, views: [...views] };
  },
  structOf,
  startOf,
  clear: () => (forgetLayouts(), forgetCallees()),
};
export type Forecast = typeof forecast;

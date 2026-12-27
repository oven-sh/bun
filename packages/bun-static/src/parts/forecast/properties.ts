// The way to a property that suits the shapes that are expected: by one shape, by a roster or by a column. Otherwise it is by a site.

import { RUNTIME } from "../../runtime";
import { HIDDEN } from "../../scope";
import type { Flow } from "../flow";
import type { IrInstr } from "../ir";
import { originOf, type Prediction } from "../predict";
import { FINDS_CLOSURE, IS_ELSEWHERE, IS_OWN, OF_OBJECT, RUNS_CODE, type Facts } from "../profile";
import { learningRoster, rosterOfKeys, rosterOfMember, type Claim } from "../rosters";
import { targetOf, USUAL_SHARE, type Target } from "./callees";
import { instanceOf, layoutsAt, type Layout } from "./layouts";
import { predictionOf } from "./scramble";

const { ABSENT, CLAIMS_WRITES, CLAIMS_INSIDE, CLAIMS_METHOD, CLAIMS_GETTER, CLAIMS_NOTHING_ABOVE, CLAIMS_ANSWER } =
  RUNTIME;
/** A miss costs several times what a hit saves. */
const SURE_SHARE = 0.9;
const OWN = { kinds: OF_OBJECT, whereabouts: IS_OWN };

/** For an instance under construction. Finished objects are left to rosters, since so many get more keys in ways that are not foreseen. */
function byShape(i: IrInstr, key: string, { where }: Prediction, layout: Layout): Partial<Facts> | undefined {
  const { stage, family, isEarly, share } = layout;
  const [{ keys }, shape] = [stage, stage.nameFrom(family.root)];
  if (!isEarly || !shape || share < SURE_SHARE) return;
  const slot = keys.indexOf(key);
  if (slot >= 0) return { ...OWN, shape, slot, claims: keys.length <= family.room ? CLAIMS_INSIDE : 0 };
  const added = i.op === "set" ? 1 : i.op === "fields" ? i.x.keys.length : 0;
  if (!added || keys.length + added > family.room) return;
  if (i.x) return { shape, slot: ABSENT + keys.length, claims: CLAIMS_INSIDE };
  if (where !== "inherited" && where !== "getter")
    return { shape, slot: ABSENT + keys.length, claims: CLAIMS_INSIDE | CLAIMS_NOTHING_ABOVE };
}

/** The keys that a function reads or stores to, and by register those that it stores to in that object. */
const uses = new WeakMap<Flow, ReturnType<typeof usesIn>>();
function usesIn({ blocks, constants }: Flow) {
  const [used, stored] = [new Set<unknown>(), new Map<number, Set<unknown>>()];
  for (const { instrs } of blocks)
    for (const { op, args } of instrs) {
      if (op === "get" || op === "set") used.add(constants[args[1]]?.x);
      if (op === "set") stored.getOrInsert(args[0], new Set()).add(constants[args[1]]?.x);
    }
  return { used, stored };
}
/** Where the shapes have the key in the same slot. */
function bySlot(flow: Flow, i: IrInstr, key: string, layouts: Layout[]): Partial<Facts> | undefined {
  const { keys } = layouts[0].stage;
  const slot = keys.indexOf(key);
  if (slot < 0 || slot >= ABSENT) return;
  const alike = layouts.filter(({ stage }) => stage.keys[slot] === key);
  if (alike.reduce((sum, { share }) => sum + share, 0) < SURE_SHARE) return;
  // With the other keys that the function uses, all its accesses to the object have one check.
  const { used, stored } = uses.getOrInsertComputed(flow, usesIn);
  const claims = keys.slice(0, ABSENT).flatMap((other, n): Claim[] => {
    if (n !== slot && !(used.has(other) && alike.every(({ stage }) => stage.keys[n] === other))) return [];
    const writes = (n === slot && i.op === "set") || stored.get(i.args[0])?.has(other);
    return [[other, n, writes ? CLAIMS_WRITES : 0]];
  });
  return { ...OWN, slot, roster: rosterOfKeys(claims) };
}

/** The origin of the objects, if they all seem to have the key in the same slot, whichever that is. */
function originWith(i: IrInstr, key: unknown, prediction?: Prediction) {
  if (prediction?.where !== "own" || !(i.op === "get" || (i.op === "set" && !i.x))) return;
  if (typeof key !== "string" || /^(length|lastIndex|prototype|\d.*|)$/.test(key)) return;
  const { receivers, manyReceivers } = prediction;
  const origins = receivers.map(([number]) => originOf(number));
  if (manyReceivers || !origins.length || origins.some(({ kind }) => kind !== "instance")) return;
  const [turn, ...others] = origins.map(({ fn }) => instanceOf(fn).turns.get(key));
  const areAlike =
    turn === undefined
      ? !others.length && origins[0].keys.some(([name, odds]) => name === key && odds > 0.5)
      : others.every(other => other === turn);
  return areAlike ? receivers[0][0] : undefined;
}
/** By that origin, the keys that a function uses, with CLAIMS_WRITES or 0. */
const keysByOrigin = new WeakMap<Flow, ReturnType<typeof keysByOriginIn>>();
function keysByOriginIn({ blocks, constants, code }: Flow) {
  const all = new Map<number, Map<string, number>>();
  for (const { instrs } of blocks)
    for (const i of instrs as IrInstr[]) {
      const key = (i.op === "get" || i.op === "set") && constants[i.args[1]]?.x;
      const origin = key ? originWith(i, key, predictionOf(code.id, i.index)) : undefined;
      const keys = origin === undefined ? undefined : all.getOrInsert(origin, new Map());
      keys?.set(key, keys.get(key)! | (i.op === "set" ? CLAIMS_WRITES : 0));
    }
  return all;
}
function byLearning(flow: Flow, i: IrInstr, key: string, prediction: Prediction): Partial<Facts> | undefined {
  const origin = originWith(i, key, prediction);
  const keys = origin === undefined ? undefined : keysByOrigin.getOrInsertComputed(flow, keysByOriginIn).get(origin);
  // A single read does as well with a site.
  if (keys?.has(key) && (keys.size > 1 || keys.get(key)))
    return { kinds: OF_OBJECT, learner: learningRoster(keys, `${flow.code.id} ${origin}`) };
}

export const areInstances = (layouts: Layout[]) =>
  layouts.reduce((sum, { family, share }) => (family.keepsStruct ? sum + share : sum), 0) >= USUAL_SHARE;
/** Where the objects are instances that inherit one method or getter. */
function byMember(key: string, claims: number, layouts: Layout[], member?: Target): Partial<Facts> | undefined {
  if (!member || key.startsWith(HIDDEN) || !areInstances(layouts)) return;
  const { callee, kinds } = member;
  const roster = rosterOfMember(key, claims | (kinds & FINDS_CLOSURE ? CLAIMS_ANSWER : 0), callee);
  return { roster, slot: ABSENT, claims, callee, kinds: OF_OBJECT | kinds, whereabouts: IS_ELSEWHERE };
}

/** "method" is what the value is expected to be, if it is called. */
export function ofProperty(
  flow: Flow,
  i: IrInstr,
  key: string,
  prediction: Prediction,
  method?: Target,
): Partial<Facts> | undefined {
  const layouts = layoutsAt(flow.code.id, i.index, prediction);
  // Beside unknown objects, a literal is often only a default. So is an instance beside JSON.
  const isKnown = !(layouts[0]?.family.instance ? prediction.parsedReceivers : prediction.unknownReceivers);
  const isPlain = isKnown && (i.op === "get" || (i.op === "set" && !i.x));
  const own = layouts[0] && (byShape(i, key, prediction, layouts[0]) ?? (isPlain && bySlot(flow, i, key, layouts)));
  if (own) return own;
  const learned = byLearning(flow, i, key, prediction);
  if (learned) return learned;
  if (i.op !== "get") return;
  switch (prediction.where) {
    case "inherited":
      if (method || i.node.type !== "CallExpression") return byMember(key, CLAIMS_METHOD, layouts, method);
      return areInstances(layouts) ? { kinds: OF_OBJECT, isOnMenu: true } : undefined;
    case "getter": {
      const getter = targetOf(prediction);
      const kinds = OF_OBJECT | RUNS_CODE | (getter?.kinds ?? 0);
      return {
        ...byMember(key, CLAIMS_GETTER, layouts, getter),
        callee: getter?.callee,
        kinds,
        whereabouts: IS_ELSEWHERE,
      };
    }
    case "own":
      // That is what a profile says of a read that needs a column.
      if (
        !prediction.unknownReceivers &&
        i.node.type !== "CallExpression" &&
        (prediction.manyReceivers || layouts.length > 1)
      )
        return { ...OWN, slot: 0 };
  }
}

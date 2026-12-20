// The way to a property that suits the shapes that are expected: by one shape, by a roster or by a column. Otherwise it is by a site.

import { RUNTIME } from "../../runtime";
import { HIDDEN } from "../../scope";
import type { Flow } from "../flow";
import type { IrInstr } from "../ir";
import type { Prediction } from "../predict";
import { FINDS_CLOSURE, IS_ELSEWHERE, IS_OWN, OF_OBJECT, RUNS_CODE, type Facts } from "../profile";
import { rosterOfKeys, rosterOfMember, type Claim } from "../rosters";
import { targetOf, USUAL_SHARE, type Target } from "./callees";
import { layoutsAt, type Layout } from "./layouts";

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

/** Where the objects are instances that inherit one method or getter. */
function byMember(key: string, claims: number, layouts: Layout[], member?: Target): Partial<Facts> | undefined {
  const ofInstances = layouts.reduce((sum, { family, share }) => (family.keepsStruct ? sum + share : sum), 0);
  if (!member?.isMember || key.startsWith(HIDDEN) || ofInstances < USUAL_SHARE) return;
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
  // Beside unknown objects, a literal is often only a default.
  const isKnown = !prediction.unknownReceivers || !!layouts[0]?.family.instance;
  const isPlain = isKnown && (i.op === "get" || (i.op === "set" && !i.x));
  const own = layouts[0] && (byShape(i, key, prediction, layouts[0]) ?? (isPlain && bySlot(flow, i, key, layouts)));
  if (own) return own;
  if (i.op !== "get") return;
  switch (prediction.where) {
    case "inherited":
      return byMember(key, CLAIMS_METHOD, layouts, method);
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

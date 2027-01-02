// Puts what the solver has proven into a Flow, in the terms of the emitter.

import { STRING_TAG } from "../image";
import { MAX_IDLE } from "../lower";
import { TAG } from "../open/image";
import type { RegInstr } from "../ssa";
import { either, FunctionFacts, MAY, NO_FACT, UNKNOWN, type Fact, type Known } from "./facts";
import { INTEGER, within, type Flow } from "./flow";
import { isIdle } from "./idle";
import type { IrInstr } from "./ir";
import { CAPTURES } from "./lower";
import { SEEN } from "./seen";

export const NULLISH = MAY.undefined | MAY.null;
export const SMALL = NULLISH | MAY.false | MAY.true | MAY.hole;
const REFERENCE = MAY.string | MAY.symbol | MAY.bigint | MAY.object | MAY.function;

export interface Proofs {
  of: FunctionFacts;
  /** By register. */
  known: (Known | undefined)[];
  /** It only has values that come from memory or from calls, and converting those could be in vain. */
  isBoxed: Uint8Array;
}
export const factOf = (i: RegInstr): Fact => i.fact ?? NO_FACT;
export const runsNoCode = (i: RegInstr) => factOf(i).callees?.length === 0;

/** Those that the references among its values may have. */
export function provenTags({ may, kind, functions }: Known = UNKNOWN): [number, number] | undefined {
  may &= REFERENCE;
  if (may === MAY.string) return [STRING_TAG, STRING_TAG];
  if (may === MAY.function) return [TAG.function, TAG.function + +!functions];
  if (may === MAY.object && kind) return kind === "array" ? [TAG.array, TAG.array] : [TAG.object, TAG.object];
  if (may && within(may, MAY.object | MAY.function)) return [TAG.object, TAG.bytes];
}
/** As a profile would have it. */
export function provenKinds({ may, kind }: Known) {
  const ofObjects = !kind ? SEEN.object : kind === "array" ? SEEN.list : SEEN.record;
  return (
    (may & NULLISH && SEEN.nullish) |
    (may & (MAY.false | MAY.true) && SEEN.boolean) |
    (may & (MAY.int | MAY.double) && SEEN.number) |
    (may & MAY.string && SEEN.string) |
    (may & MAY.object && ofObjects) |
    (may & (MAY.function | MAY.symbol | MAY.bigint) && SEEN.other)
  );
}
export const isPlainList = (v?: Known) => v?.may === MAY.object && v.kind === "array" && v.isPlain;
/** The function that it is, unless it is one of SMALL. */
export const onlyFunction = (v?: Known) =>
  v?.functions?.length === 1 && (v.may & ~SMALL) === MAY.function ? v.functions[0] : undefined;
/** Whether the result is a value of the program, of which the function alone shows nothing. */
const isOpaque = ({ op, x }: RegInstr) => OPAQUE.has(op === "runtime" ? x : op);
const OPAQUE = new Set(
  "get call param argument load field lazy next element awaited taken go_on stepped clone cast".split(" "),
);
const OTHER_VALUES = new Set(
  "mov const object packed construct array closure new rest binary tostring concat tonumber".split(" "),
);

export function useProofs(flow: Flow, id: number) {
  const of = new FunctionFacts(id);
  if (of.at(0) === NO_FACT) return;
  const [before, known] = [flow.types, new Array<Known | undefined>(flow.types.length)];
  const isBoxed = new Uint8Array(before.length).fill(1);
  let index = 0;
  for (const b of flow.blocks)
    for (const i of b.instrs) {
      const { op, x, dst, args } = i;
      const { result, subject, isReached } = (i.fact = of.at(index++));
      if (dst < 0 || !isReached) continue;
      const opaque = isOpaque(i);
      if (opaque && result.may && !(result.may & MAY.word)) i.type = result.type;
      // An array is its own iterator.
      const isSame = op === "runtime" && x === "iterate" && isPlainList(subject);
      const made = isSame ? subject : opaque || OTHER_VALUES.has(op) ? result : UNKNOWN;
      known[dst] = known[dst] && known[dst] !== made ? either(known[dst], made) : made;
      if (!opaque && (op !== "mov" || !isBoxed[args[0]])) isBoxed[dst] = 0;
    }
  flow.proofs = { of, known, isBoxed };
  const types = (flow.types = before.map((type, r) => (flow.sets[r] && !flow.constants[r] ? 0 : type)));
  flow.inferTypes(flow.blocks);
  for (let r = 0; r < types.length; r++) if (types[r] === before[r]) isBoxed[r] = 0;

  for (const b of flow.blocks) {
    const { scan } = b;
    if (b !== scan?.blocks[0]) continue;
    scan.counters = scan.counters.filter(r => !within(types[r], INTEGER));
    if (!scan.counters.length) for (const b of scan.blocks) b.scan = undefined;
    else scan.types = scan.types.map((type, r) => (type === before[r] ? types[r] : ((isBoxed[r] = 0), type)));
  }
}

/** Each suspension forgets what is proven to lead to no weak target, as borrows.ts expects, and lists the other idle slots. */
export function settleIdle(flow: Flow) {
  if (!flow.resume) return;
  const [facts, { slots }] = [new FunctionFacts(flow.code.id), flow];
  const waits = flow.blocks.flatMap(({ instrs: [forget, end] }) =>
    end?.op === "suspend" ? { forget, end, keeps: flow.resume!.succs[end.x + 1].instrs.filter(isIdle) } : [],
  );
  const factOf = (i: RegInstr) => facts.at((i as unknown as IrInstr).index);
  const barren = Map.groupBy(
    waits.flatMap(({ keeps }) => [...new Set(keeps.flatMap(i => (factOf(i).isBarren ? i.args : [])))]),
    r => r,
  );
  for (const { forget, end, keeps } of waits)
    for (const i of keeps) {
      const [r, { isBarren, subject }] = [i.args[0], factOf(i)];
      const slot = (slots.get(r)! - CAPTURES) / 8;
      if (!isBarren) end.idle = (end.idle ?? 0) | (slot < MAX_IDLE ? 1 << slot : 0);
      else if (barren.get(r)!.length === waits.length && !flow.saved.includes(r)) slots.delete(r);
      else if (slot && subject.may & REFERENCE) forget.x |= 1n << BigInt(slot);
      if (isBarren) Object.assign(i, { op: "forget", x: 0n, args: [], dst: -1 });
    }
}

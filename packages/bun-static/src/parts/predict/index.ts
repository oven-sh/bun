// Predicts what a profile would show, without running the program: the kinds of values, the objects that an access meets, and the
// functions that a call goes to. None of it is certain, so code that relies on it has to check.

import { functionOf } from "../ir";
import { CLASSES } from "./builtins";
import { Exhausted } from "./graph";
import { explore } from "./recover";
import { Reader, resultsOf, type Results } from "./results";
import { Solver, Stage } from "./solve";
import { Key, Type } from "./steps";
import type { Summaries } from "./summarize";
import { Weigher } from "./weigh";

export { KINDS } from "./steps";
export { summarize } from "./summarize";

/** A share is the odds that a run of the instruction meets that origin or target. The likeliest are first. */
export interface Prediction {
  /** The likely KINDS of its result and of its first two arguments, or 0 if they are not known. */
  result: number;
  operands: number[];
  /** Of an access. See "originOf". */
  receivers: [origin: number, share: number][];
  /** There are more than those. */
  manyReceivers?: boolean;
  /** Others come from data such as JSON, or from somewhere that is not followed. They may be the most. */
  unknownReceivers?: boolean;
  /** They all come from such data. Where not every origin is followed, data often only seems to arrive. */
  parsedReceivers?: boolean;
  /**
   * What is called, or the getter or the function that is read: its id, or the name of a built-in such as "Array.prototype.push".
   * For f.call() and f.apply() it is f.
   */
  targets: [target: number | string, share: number][];
  /** Where the likeliest receiver has the property. For a store, that of a prototype counts first. */
  where?: "own" | "inherited" | "absent" | "getter";
}

/** The objects that the same code makes. */
export interface Origin {
  kind: "literal" | "instance" | "function" | "prototype" | "builtin" | "other";
  /** The id of the function that has the literal, of the constructor that "new" is used on, or of the function itself. */
  fn: number;
  /** That of the instruction of a literal. */
  index: number;
  /** Of a built-in object such as "Math", or of its class such as "Map" or "Uint8Array". */
  name?: string;
  /** Roughly how many there are. */
  made: number;
  /** Its own properties with the odds that one of them has each, whether from the start or later. */
  keys: [key: string, odds: number][];
  /** It may have others, under symbols or under keys that are not known. */
  hasComputedKeys: boolean;
}

export interface Heat {
  /** Whether calls lead to it from the start of the program, or only by a guess, or none was found, or it is not even made. */
  reach: "entry" | "escaping" | "forcing" | "never";
  /** Roughly how often it is called, and from how many places. */
  calls: number;
  callers: number;
}

/** The room and the time of the solver for each word of the summaries, and for how many words there is any. */
const SETS_PER_WORD = 1;
const WORK_PER_WORD = 16;
const [MIN_WORDS, MAX_WORDS] = [1 << 18, 1 << 24];

/** The parts have to be in the order of their functions. */
export function predict(parts: Summaries[], modules: number[]): Results {
  const code = new Int32Array(parts.reduce((sum, { words }) => sum + words.length, 1));
  let end = 1;
  for (const { words } of parts) {
    code.set(words, end);
    end += words.length;
  }
  const words = Math.min(Math.max(code.length, MIN_WORDS), MAX_WORDS);
  const solver = new Solver(code, SETS_PER_WORD * words, WORK_PER_WORD * words);
  try {
    explore(solver, modules);
    solver.isComplete = true;
  } catch (error) {
    if (!(error instanceof Exhausted)) throw error;
  }
  return resultsOf(solver, parts);
}

let results: Results | undefined;
let reader: Reader | undefined;
/** By id. */
const weighers = new Map<number, Weigher | undefined>();
const origins = new Map<number, Origin>();

export function usePredictions(given: Results | undefined) {
  results = given;
  forgetPredictions();
}
/** Frees what has been decoded. */
export function forgetPredictions() {
  reader = results && new Reader(results);
  weighers.clear();
  origins.clear();
}

function weigherOf(id: number) {
  if (!reader) return;
  return weighers.getOrInsertComputed(id, () => {
    const found = reader!.function(id);
    return found && new Weigher(reader!, found, functionOf(id)!);
  });
}
/** For an instruction by its index, as in ir.ts. */
export const predictionOf = (id: number, index: number): Prediction | undefined => weigherOf(id)?.predictionOf(index);
/** Those that the operands mostly have, or for a call its first arguments. */
export const usualOriginsAt = (id: number, index: number) => weigherOf(id)?.usualOriginsAt(index) ?? [];
/** The KINDS of the values of a literal, or of that of a store. */
export const storedAt = (id: number, index: number) => weigherOf(id)?.storedAt(index);

const ORIGIN_KINDS = new Map<Type, Origin["kind"]>([
  [Type.Literal, "literal"],
  [Type.Instance, "instance"],
  [Type.Function, "function"],
  [Type.Prototype, "prototype"],
  [Type.Object, "other"],
  [Type.Bound, "other"],
]);
export function originOf(number: number): Origin {
  return origins.getOrInsertComputed(number, () => {
    const found = reader!.origin(number);
    const { type, fn, index, made } = found;
    const origin: Origin = {
      kind: ORIGIN_KINDS.get(type) ?? "builtin",
      fn,
      index,
      made,
      keys: [],
      hasComputedKeys: false,
    };
    if (type === Type.Global) origin.name = "globalThis";
    else if (origin.kind === "builtin") origin.name = index < 0 ? CLASSES.get(type) : reader!.nameOfBuiltin(found);
    for (const [key, { odds }] of found.properties) {
      const name = key === Key.Element ? undefined : reader!.nameOfKey(key);
      if (name === undefined) origin.hasComputedKeys = true;
      else origin.keys.push([name, odds]);
    }
    return origin;
  });
}

/** Nothing if there are no predictions, or if their budget ran out before the function. */
export function heatOf(id: number): Heat | undefined {
  if (!reader) return;
  const found = reader.function(id);
  if (!found) return results!.isComplete ? { reach: "never", calls: 0, callers: 0 } : undefined;
  const { stage, calls, callers } = found;
  return {
    reach: stage === Stage.Following ? "entry" : stage === Stage.Guessing ? "escaping" : "forcing",
    calls,
    callers,
  };
}

// Has BunStaticOptimizer.cpp take the repeated checks, loads and conversions out of the functions that have fast paths.

import { HOME } from "../home";
import { RUNTIME } from "../runtime";
import type { Place } from "./places";

/** Heaps of loads and stores: the tag and the shape of an object, whatever is surely neither, and what is never loaded. */
export const [LAYOUTS, CONTENTS, CARDS] = [1, 2, 3];
/** With BUN_STATIC_RECHECK=1, the program still does each load, operation and test that is taken out, and ends if that gives something else. */
export const RECHECK = !!process.env.BUN_STATIC_RECHECK;
/** In its copy of the compiler, a test asks for a mistake here. */
const PLANTED = 0;
/** What DToI makes on x64 of a double that does not fit. */
export const LEAST_INTEGER = String(-(2n ** 63n));

/** A variable is expected to have an integer of so many bits with its sign, or one of the two below. */
export type Hunch = [variable: number, bits: number];
/** A reference is only expected of what a loop does not set. */
export const [ANY_NUMBER, REFERENCE] = [0, -1];
/**
 * Blocks that read a value in one of several ways, from the label "start" up to the label "end". Where they call nothing, they only set
 * the variable "result", and to the same for the same name, operands and contents of those places.
 */
interface Read {
  name: string;
  start: number;
  end: number;
  /** One variable or two. */
  operands: number[];
  result: number;
  places: Place[];
}
/** What the emitter says about numbers. */
export class Hints {
  // These may be wrong.

  /** By the label of a block. Each is tested there, unless that is the head of a loop. */
  hunches = new Map<number, Hunch[]>();
  /** The same for heads. The lines may have no way back to one, and then it has none. */
  rounds = new Map<number, Hunch[]>();
  /** The labels of slow paths that may well be taken in each round, and so stay in their lane. */
  detours: number[] = [];
  /** The lines that mostly compute. */
  dense: [from: number, to: number][] = [];

  // These are trusted.

  /** The variables of registers whose type is INT. */
  ints = new Set<number>();
  /** Those with a hunch that have no box, but an integer that a double holds exactly. */
  counters = new Set<number>();
  /** The labels of blocks that end with a check whose second successor is right in any case. A cold way goes there. */
  extras: number[] = [];
  /** By line. */
  places = new Map<number, Place>();
  reads: Read[] = [];
}
function textOf({ ints, counters, detours, extras, places, reads, dense, hunches, rounds }: Hints) {
  const list = (all: unknown[]) => [all.length, ...all.flat()].join(" ");
  const byLabel = (map: Map<number, Hunch[]>) => Array.from(map, ([label, all]) => [label, list(all)]);
  const names = new Map<string, number>();
  const wordsOfReads = reads.map(({ name, start, end, operands, result, places }) => {
    // Another read of the same operands may have ways to other places, and so go stale at other times.
    const number = names.getOrInsert(name + " " + places.toSorted(), names.size);
    return [number, start, end, result, list(operands), list(places)];
  });
  const trusted = [[...ints], [...counters], extras, [...places], wordsOfReads];
  return [...trusted, detours, dense, byLabel(hunches), byLabel(rounds)].map(list).join(" ");
}

/** "budget" is how many instructions may be copied to spare one check. For RECHECK, "comparer" is the start of a call. */
export const requestOf = (budget: number, comparer = "", hints?: Hints) =>
  `${budget} ${comparer}\n${hints ? textOf(hints) : ""}\n`;

/** The text of a function, which ends in an empty line. Without a request, it stays as it is. */
export type Written = { text: string; request?: string };
/** Returns all texts and the length of each. "keepsLayouts" has the callees that change the tag or the shape of no object. */
export function optimizeAll(functions: Written[], keepsLayouts: Set<number>) {
  const input = functions.flatMap(({ text, request }) => (request ? [request, text] : []));
  let output: Buffer = Buffer.alloc(0);
  const count = input.length / 2;
  if (count) {
    input.unshift([PLANTED, RUNTIME.IMAGE, RUNTIME.HEAP - 1, ...keepsLayouts].join(" ") + "\n");
    const stdin = Buffer.from(input.join(""), "latin1");
    const { success, stdout, stderr } = Bun.spawnSync([HOME.bun, "--static-tier", "--optimize"], { stdin });
    if (!success) throw new Error(`bun --static-tier failed:\n${stderr}`);
    output = stdout;
  }
  let [from, to, lengths] = [0, 0, output.length - 4 * count];
  const all = Buffer.allocUnsafe(functions.reduce((sum, f) => sum + (f.request ? 0 : f.text.length), lengths));
  const sizes = functions.map(({ text, request }) => {
    const size = request
      ? output.copy(all, to, from, (from += output.readUInt32LE((lengths += 4) - 4)))
      : all.write(text, to, "latin1");
    return ((to += size), size);
  });
  return { text: all, sizes };
}

/** One function, for tests. */
export function optimize(lines: string[], keepsLayouts: Set<number>, ...request: Parameters<typeof requestOf>) {
  const text = lines.join("\n") + "\n\n";
  const result = optimizeAll([{ text, request: requestOf(...request) }], keepsLayouts).text.toString();
  return result === text ? lines : result.slice(0, -2).split("\n");
}

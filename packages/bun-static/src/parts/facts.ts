// What static_tier/solver has proven of the whole program. Each answer holds in every run, for every caller.

import { BIGINT, BOOL, DOUBLE, INT, NUMBER, OBJECT, OTHER, STRING, WORD } from "./flow";
import { functionOf, numberOfFunction, type IrFunction } from "./ir";
import { liarFor, LIES } from "./lies";

/** What a value may be. An "int" is as INT of flow.ts, a "double" is any number, and an "object" is no function. */
export const MAY = Object.fromEntries(
  "undefined null false true hole int double string symbol bigint object function word"
    .split(" ")
    .map((name, n) => [name, 1 << n]),
);
const TYPES = [OTHER, OTHER, BOOL, BOOL, OTHER, INT, NUMBER | DOUBLE, STRING, OBJECT, BIGINT, OBJECT, OBJECT, WORD];
export const typeOfMay = (may: number) => TYPES.reduce((all, type, n) => ((may >> n) & 1 ? all | type : all), 0);
export const mayOfType = (type: number) =>
  TYPES.reduce((may, bits, n) => (bits & type ? may | (1 << n) : may), 0) & ~MAY.hole;
export const KINDS = [
  undefined,
  "object",
  "array",
  "function",
  "map",
  "set",
  "weakMap",
  "weakSet",
  "regexp",
  "promise",
  "generator",
  "asyncGenerator",
  "iterator",
] as const;
/** The id of a function, or the code of a built-in, as "Array.prototype.map". */
export type Target = number | string;

export interface Known {
  /** Bits of MAY. With none, there is never such a value. */
  may: number;
  /** The same in the bits of flow.ts. */
  type: number;
  /** Of all the objects and functions among them. None of those is a proxy. */
  kind: (typeof KINDS)[number];
  /** They have the built-in prototype of that kind and no accessors. Unless the kind is "object", they have no named keys that hide a method, and are not frozen. */
  isPlain: boolean;
  /** The number of the declared struct that all the objects are, or 0. There are no functions then. */
  struct: number;
  /** All the functions among them. */
  functions?: Target[];
}
/** Of an instruction. What it says of an operand leaves out null and undefined, for which it may still throw. */
export interface Fact {
  isReached: boolean;
  result: Known;
  /** The first operand, or the "this" of a call, as the tests before have narrowed it. */
  subject: Known;
  /** All that it calls directly: callees, getters, setters, conversions and iterators. If that is empty, it runs no code. */
  callees?: Target[];
  /** Of a read or a store: each subject is of the kind "object", and has the key there as its own, with a value. For a store, that is writable. */
  slot?: number;
  /** With a slot: no subject gets more keys than its literal has. */
  isInline: boolean;
  /** Of a read: neither a subject nor a prototype has the key. */
  isAbsent: boolean;
  /** Of an idle parameter: it never leads to the target of a weak reference. */
  isBarren: boolean;
  /** Only for doubts.ts. Each object that the result may be has one of these bits, which is the first if it has escaped. */
  origins: number;
}

export const UNKNOWN: Known = {
  may: MAY.word - 1,
  type: WORD - 1,
  kind: undefined,
  isPlain: false,
  struct: 0,
  functions: undefined,
};
export const NO_FACT: Fact = {
  isReached: true,
  result: UNKNOWN,
  subject: UNKNOWN,
  callees: undefined,
  slot: undefined,
  isInline: false,
  isAbsent: false,
  isBarren: false,
  origins: -1,
};

/** The words start with where the record of each function is. See static_tier/solver/facts.h. */
export interface Proven {
  words: Int32Array;
  builtins: string[];
}
let proven: Proven | undefined;
const decoded = new Map<number, Fact>();
export const useFacts = (given?: Proven) => void ((proven = given), decoded.clear());

function targetsAt(at: number) {
  const { words, builtins } = proven!;
  return at ? Array.from(words.subarray(at + 1, at + 1 + words[at]), n => (n < 0 ? builtins[~n] : n)) : undefined;
}
function knownAt(at: number): Known {
  const bits = proven!.words[at];
  const may = bits & (2 * MAY.word - 1);
  const struct = (bits >> 15) & 1 && bits >> 16;
  return {
    may,
    type: typeOfMay(may),
    kind: struct ? "object" : KINDS[(bits >> 16) & 31],
    isPlain: !struct && !!((bits >> 21) & 1),
    struct,
    functions: targetsAt(proven!.words[at + 1]),
  };
}
function factAt(at: number): Fact {
  const bits = proven!.words[at];
  return {
    isReached: !!(bits & 1),
    result: knownAt(at + 1),
    subject: knownAt(at + 3),
    callees: targetsAt(proven!.words[at + 5]),
    slot: bits >> 8 ? (bits >> 8) - 1 : undefined,
    isInline: !!(bits & 2),
    isAbsent: !!(bits & 4),
    isBarren: !!(bits & 8),
    origins: proven!.words[at + 6],
  };
}
export function either(a: Known, b: Known): Known {
  const [x, y] = [a, b].map(v => (v.may & (MAY.object | MAY.function) ? v : v === a ? b : a));
  const kind = x.kind === y.kind ? x.kind : undefined;
  const functions = a.functions && b.functions && [...new Set([...a.functions, ...b.functions])];
  return {
    may: a.may | b.may,
    type: a.type | b.type,
    kind,
    isPlain: !!kind && x.isPlain && y.isPlain,
    struct: x.struct === y.struct ? x.struct : 0,
    functions,
  };
}

/** For tests, the name of a function that is wrongly taken for dead. */
const PLANTED = process.env.BUN_STATIC_PLANT_REMOVAL;
/** The ids of some blocks that never run, with 0 if none does. Unlike the other facts, any function has these. */
export function unreachedBlocksOf(id: number): ArrayLike<number> & Iterable<number> {
  const number = proven ? numberOfFunction(id) : -1;
  if (number < 0) return [];
  const [words, at] = [proven!.words, proven!.words[number]];
  if (PLANTED && functionOf(id)!.name === PLANTED) return [0];
  return words[at] & 1 ? words.subarray(at - 1 - words[at - 1], at - 1) : [0];
}

export class FunctionFacts {
  #at: number;
  #lie?: ReturnType<typeof liarFor>;
  /** If not, it is never called, though it may exist as a value. */
  isReached: boolean;
  /** Each of its calls is a "call" or a "new" without a spread, whose "callees" have nothing else. */
  hasKnownCallers: boolean;
  /** Nor can anything that it calls. */
  cannotRecurse: boolean;

  constructor(id: number) {
    const number = proven ? numberOfFunction(id) : -1;
    this.#at = number < 0 ? 0 : proven!.words[number];
    const bits = this.#at ? proven!.words[this.#at] : 1;
    this.isReached = !!(bits & 1);
    if (!(bits & 32)) this.#at = 0;
    this.hasKnownCallers = !!(bits & 2);
    this.cannotRecurse = !!(bits & 4);
    if (LIES && this.#at) this.#lie = liarFor(functionOf(id)!);
  }
  /** "index" counts the instructions of a new Flow, in the order of its blocks. A parameter is the result of "param" or "argument". */
  at(index: number): Fact {
    if (!this.#at || !this.isReached) return NO_FACT;
    const fact = decoded.getOrInsertComputed(proven!.words[this.#at + 2 + index], factAt);
    return this.#lie ? this.#lie(fact, index) : fact;
  }
  /** What a call returns. */
  get result() {
    return this.at(-1).result;
  }
  /** By register, over all that set it. Constants are left out. */
  registers({ blocks }: { blocks: { instrs: Pick<IrFunction["blocks"][0]["instrs"][0], "dst">[] }[] }) {
    const all: (Known | undefined)[] = [];
    let index = 0;
    for (const b of blocks)
      for (const { dst } of b.instrs) {
        const { result } = this.at(index++);
        if (dst >= 0) all[dst] = all[dst] ? either(all[dst], result) : result;
      }
    return all;
  }
}

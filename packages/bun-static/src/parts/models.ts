// What built-ins and operations of the runtime do with their operands, for the proofs about a sealed program.
//
// In models.txt, a heading has a prefix and the kind of the receiver. A line has names, parameters and statements, which have no order.
// A parameter is "_" for anything, the kinds that the line is for, or one of PARAMETERS. The statements are
//
//   place = source | source    A flow. One into an operand also changes it, and may make it grow.
//   place ~ place              A string on the left may be the one on the right, or a view of it.
//   place(receiver, sources)   Any number of calls, all before the built-in returns. "k" is their result.
//   use place place            See "Use".
//   sends place                If that operand is an object of the engine, so is the call, with all its arguments.
//   quiet, varies, matches     See "Model".

import { NATIVE_RESULTS } from "../runtime";
import TEXT from "./models.txt";
import { unsealed } from "./sealed";

export const PRIMITIVES = ["undefined", "null", "boolean", "number", "string", "symbol", "bigint"] as const;
/**
 * From "array" on, such an object has the standard prototype, no accessors, and no own member that hides one of the prototype.
 * An "iterator" comes from a model. "json" is a tree of new plain objects, arrays and primitives, or only a primitive.
 */
const OBJECTS = [
  "object",
  "function",
  "array",
  "map",
  "set",
  "weakMap",
  "weakSet",
  "regexp",
  "date",
  "typed",
  "iterator",
  "json",
] as const;
export type Kind = (typeof PRIMITIVES)[number] | (typeof OBJECTS)[number];
/** A "reference" is any object, and "itself" the holder of the function. An argument that is left out is both "undefined" and "absent". */
export type Need = Kind | "reference" | "itself" | "absent" | "present";

/** The arguments "a" to "d" are 1 to 4. REST is each one behind those that the model names. */
export const [THIS, REST, RESULT, CALLED] = [0, 5, 6, 7];
const ROOTS = ["this", "a", "b", "c", "d", "rest", "r", "k"];
/**
 * A step means what that access would in the program, so it runs the getters, setters and traps of an object that has some.
 *
 * - "[]": an element, a value of a Map, a member of a Set, or what an iterator gives. An array may have holes besides.
 * - "0", "1" and other names: that property. Those two are elements too.
 * - "*": any own property or element. "&": the same, under the same name on both sides.
 * - "$key": a key of a Map. "$prototype". "$source": what an iterator keeps alive and looks into.
 * - "$each": what "for of" gets, which is nothing for undefined and null. Anything but an array is HELD meanwhile.
 * - "$listed": the same if it has an iterator, and otherwise its elements or undefined, after converting its length.
 * - "$flat": the elements of an array, and any other value itself.
 */
export interface Place {
  root: number;
  path: string[];
}
/** A "new" one below the result stands for many, each of which has no other reference. Those of an iterator are made as it goes. */
export type Source = Place | { kind: Kind | "hole" | "unknown"; isNew: boolean };

/** Without any of these and without a flow, an object is only compared, or looked at during the call. */
export const Use = {
  read: 0,
  /** Its keys or its prototype, which a proxy notices. */
  inspect: 1,
  /** It calls "toString", "valueOf" or what is under a well-known symbol. For an array, that converts the elements. */
  convert: 2,
  /** As JSON does: "toJSON" and all properties, at any depth. All that it reaches is also held. */
  serialize: 4,
  /** Elements may move or go, and the state of a pattern or an iterator may change. */
  change: 8,
  grow: 8 | 16,
  /** It gets other attributes. */
  reshape: 32,
  /** A temporary object on the heap may have it. That is garbage when the call ends, but may be freed later. */
  hold: 64,
  /** The heap keeps it, but the program gets it back only by the flows. */
  count: 128,
  /** Unknown code may get it. */
  keep: 256,
  /** A string there is only read, apart from "shares", even if an object would be kept. Any other may become a key, or go to a cache. */
  text: 512,
  /** The engine may have a handle of it for longer. It takes a string by value. */
  send: 1024,
};
/** Compared, made a number, read as a string, made a string or a key, read as a string that must be no pattern, and spread by "concat". */
const PARAMETERS: Record<string, number> = {
  "=": Use.text,
  n: Use.convert | Use.text,
  s: Use.convert | Use.text,
  S: Use.convert,
  m: Use.convert | Use.text,
  c: Use.convert | Use.hold,
};

export interface Model {
  name: string;
  /** How many arguments it names. It ignores the others, unless it has a rest. */
  params: number;
  hasRest: boolean;
  /** By root. The model is only for operands of these kinds. A call with values for which no model is may do anything. */
  needs: (Need[] | undefined)[];
  /** Without one into RESULT, it never returns. */
  flows: [to: Place, from: Source][];
  shares: [to: Place, from: Place][];
  uses: [Place, number][];
  /** Each of "args" has alternatives, and the first is the receiver. With "repeats", the last stands for any number. */
  call?: { callee: Place; args: Source[][]; repeats: boolean };
  /** It cannot throw. What the others throw by themselves is new, and has none of their operands. */
  quiet: boolean;
  /** It reads the clock or the process. */
  varies: boolean;
  /** It may set the latest match, and convert the "lastIndex" of a pattern. */
  matches: boolean;
}

const MATCH =
  "$1 = new array; $1[] = string | undefined; $1.index = number; $1.input = string; $1.indices = unknown; " +
  "$1.groups = undefined | new object; $1.groups.$$prototype = null; $1.groups.* = string | undefined; $1[] ~ $2; $1.input ~ $2; $1.groups.* ~ $2";
function placeOf(text: string): Place {
  const [root, ...path] = text
    .replace(/\[(\d)\]/g, ".$1")
    .replaceAll("[]", ".[]")
    .split(".");
  if (!ROOTS.includes(root)) throw new Error("a model has no place " + text);
  return { root: ROOTS.indexOf(root), path };
}
function kindsOf(word: string, ...others: string[]): any[] {
  if (word === "primitive") return [...PRIMITIVES];
  if (![...PRIMITIVES, ...OBJECTS, ...others].includes(word)) throw new Error("a model has no kind " + word);
  return [word];
}
const needsOf = (text: string): Need[] =>
  text.split("/").flatMap(word => kindsOf(word, "reference", "itself", "absent", "present"));
const sourcesOf = (text: string) =>
  text.split(" | ").flatMap((one): Source[] => {
    if (ROOTS.includes(/^\w+/.exec(one)![0])) return [placeOf(one)];
    return kindsOf(one.split(" ").at(-1)!, "hole", "unknown").map(kind => ({ kind, isNew: one.startsWith("new ") }));
  });

function modelOf(name: string, receiver: string, params: string[], body: string): Model {
  const hasRest = !!params.at(-1)?.startsWith("...");
  const model: Model = {
    ...{ name, params: params.length - +hasRest, hasRest, needs: [], flows: [], shares: [], uses: [] },
    ...{ quiet: false, varies: false, matches: false },
  };
  if (receiver !== "any") model.needs[THIS] = needsOf(receiver);
  for (const [n, param] of params.entries()) {
    const [root, word] = n < model.params ? [n + 1, param] : [REST, param.slice(3)];
    if (word in PARAMETERS) model.uses.push([{ root, path: [] }, PARAMETERS[word]]);
    else if (word !== "_") model.needs[root] = needsOf(word);
  }
  for (const statement of body
    .replace(/MATCH\((.*?), (\w+)\)/, MATCH)
    .split("; ")
    .filter(Boolean)) {
    const [first, ...words] = statement.split(" ");
    const [, callee, args] = /^(\w+)\((.*)\)$/.exec(statement) ?? [];
    if (callee)
      model.call = {
        callee: placeOf(callee),
        args: args.replace("...", "").split(", ").map(sourcesOf),
        repeats: args.includes("..."),
      };
    else if (first === "quiet" || first === "varies" || first === "matches") model[first] = true;
    else if (first === "sends") {
      model.hasRest = true;
      for (const root of [...Array.from({ length: model.params }, (_, n) => n + 1), REST])
        if (root !== placeOf(words[0]).root) model.uses.push([{ root, path: [] }, Use.send]);
    } else if (first in Use) for (const word of words) model.uses.push([placeOf(word), Use[first as keyof typeof Use]]);
    else if (words[0] === "~") {
      model.shares.push([placeOf(first), placeOf(words[1])]);
      model.uses.push([placeOf(words[1]), Use.text]);
    } else {
      const to = placeOf(first);
      for (const from of sourcesOf(words.slice(1).join(" "))) model.flows.push([to, from]);
      if (to.root < RESULT) model.uses.push([{ root: to.root, path: to.path.slice(0, -1) }, Use.grow]);
    }
  }
  return model;
}
export function parseModels(text: string) {
  const models: Model[] = [];
  let [prefix, receiver] = ["", ""];
  for (const line of text.split("\n")) {
    const [, names, params, body] = /^ +(.*?)\((.*?)\) *(.*)/.exec(line) ?? [];
    if (/^[^ #]/.test(line)) [prefix, receiver = "any"] = line.split(" ");
    for (const name of names?.split(" ") ?? [])
      models.push(
        modelOf(
          ({ global: "", new: "new " }[prefix] ?? prefix) + name,
          receiver,
          params ? params.split(", ") : [],
          body,
        ),
      );
  }
  return Map.groupBy(models, model => model.name);
}

/** Their names are "native:" and the number. */
function ofNatives() {
  const result = (kind: string) => (kind === "array" ? "new array; r[] = unknown" : kind);
  return ["\nnative:", ...[...NATIVE_RESULTS].map(([n, kind]) => `  ${n}(...=) varies; r = ${result(kind)}`)].join(
    "\n",
  );
}

let all: Map<string, Model[]>;
/** By code of the prelude, as "Array.prototype.map", or by "new Map", "Map.prototype.get:size", "%iterator.next" and "runtime:append". */
export const allModels = () => (all ??= parseModels(TEXT + ofNatives()));
/** Each that the operands may meet the needs of applies. */
export const modelsOf = (name: string): Model[] | undefined => (isModeled(name) ? allModels().get(name) : undefined);
export const isModeled = (name: string) =>
  !unsealed.some(code => code === name || (name === "JSON.stringify" && code.endsWith(".toJSON")));
/** What is in front of the names of the methods of a kind. */
export const prefixOf = (kind: Kind) =>
  kind === "iterator" ? "%iterator." : kind[0].toUpperCase() + kind.slice(1) + ".prototype.";
/** All that a model does with the operand itself. */
export const useOf = (model: Model, root: number) =>
  model.uses.reduce((sum, [place, use]) => (place.root === root && !place.path.length ? sum | use : sum), 0);

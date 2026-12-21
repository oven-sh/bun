// Structs that nobody has declared, but that are seen or expected to be many. See "Packing" in DESIGN.md. packing.h is the other side.

import { RUNTIME } from "../runtime";
import { children, isFunction, type Fn, type Node } from "../scope";
import type { RegInstr } from "../ssa";
import { annotations, isFieldName, layOut, MAX_FIELDS, TYPES, type Struct } from "./annotations";
import type { Facts } from "./profile";

/** "name" is that of the shape, and "types" are those that its keys have had. */
export type Guess = { name: number; isInstance: boolean; keys: string[]; types: number[] };

/** For tests. With 1, whatever can be packed is. With more, that is a seed for wrong types. */
export const PACKS_ALL = +(process.env.BUN_STATIC_PACK_ALL ?? 0);
const [BYTE, HALF] = [TYPES.undefined | TYPES.null | TYPES.boolean, TYPES.any & ~TYPES.number];
/** In bytes, at the peak of some run. */
const MIN_SAVING = 2048;
const TYPES_IN_ROW = 16;

/** The widest type of the smallest size. What has only been null or undefined is waiting for something else. */
const widened = (type: number) =>
  type === TYPES.int ? type : type & TYPES.number ? TYPES.any : type & TYPES.boolean && !(type & ~BYTE) ? BYTE : HALF;
function structOfGuess({ name, isInstance, keys, types }: Guess, number = 0, usesDecoys = true): Struct {
  const fields = keys.map((key, n) => ({
    name: key,
    key,
    type: widened(types[n]),
    rule: "",
    isReadOnly: false,
    isRare: false,
    offset: 0,
    size: 0,
  }));
  const struct = {
    name: "",
    rule: "",
    number,
    id: name,
    isClass: isInstance,
    isGuessed: true,
    isBodiless: !isInstance && usesDecoys,
    fields,
    names: keys,
    owned: [],
    size: 20,
  };
  layOut(struct, false);
  // It may have to take a Body.
  return { ...struct, size: Math.max(struct.size, 20) };
}
/** Other values have their own stubs for the last two. */
export const arePackable = (keys: string[]) =>
  keys.length > 0 &&
  keys.length <= MAX_FIELDS &&
  new Set(keys).size === keys.length &&
  keys.every(key => typeof key === "string" && isFieldName(key) && !/^(#|length$|lastIndex$)/.test(key));

export const lieAbout = (key: string, keys: string[]) =>
  PACKS_ALL > 1 && [BYTE, HALF, TYPES.int][Bun.hash.xxHash32(key, PACKS_ALL) % (3 * keys.length)];
/** In bytes, of each object. */
export const savingOf = (guess: Guess) => 20 + 8 * guess.keys.length - structOfGuess(guess).size;

/** Those of a recording that pay. "lines" have the keys, and "rowAt" gives a row of `Sightings`. */
export function guessesIn(lines: string[], rowAt: (name: number, from: number) => Uint32Array | undefined): Guess[] {
  return lines.flatMap(line => {
    const [name, isInstance, ...keys]: [number, number, ...string[]] = JSON.parse(line);
    const [, , made, changed, uses, detours, peak] = rowAt(name, ~0 >>> 0) ?? [];
    if ((!peak && !PACKS_ALL) || !arePackable(keys)) return [];
    const types = keys.map((key, n) => {
      const row = rowAt(name, ~(1 + n / TYPES_IN_ROW) >>> 0);
      return lieAbout(key, keys) || (row?.[2 + ((n % TYPES_IN_ROW) >> 1)]! >>> (16 * (n & 1))) & 0xffff;
    });
    const guess = { name, isInstance: !!isInstance, keys, types };
    const saved = savingOf(guess);
    const cost = detours + (isInstance ? made * keys.length : 0);
    const pays = peak * saved >= MIN_SAVING && 16 * changed <= made && cost <= 16 * peak * saved;
    return pays || PACKS_ALL ? guess : [];
  });
}

/** Their numbers follow those of the declared ones. */
export let guessed: Struct[] = [];
/** They are those of forecast/nodes.ts. */
export let areForecast = false;
let [byShape, byKeys, byKey] = [new Map<number, Struct>(), new Map<string, Struct>(), new Map<string, Struct[]>()];
const firstGuessed = () => annotations?.structs.length ?? 1;
export function useGuesses(guesses: Guess[], without: string[] = [], forecast = false) {
  areForecast = forecast;
  const all = guesses.filter(({ keys }) => arePackable(keys)).slice(0, RUNTIME.MAX_DECLARED - firstGuessed());
  guessed = all.map((guess, n) => structOfGuess(guess, firstGuessed() + n, !without.includes("decoys")));
  [byShape, byKeys, byKey] = [new Map(), new Map(), new Map()];
  for (const struct of guessed) {
    byShape.set(struct.id, struct);
    if (!struct.isClass) byKeys.set(`${struct.names}`, struct);
    for (const key of struct.names) byKey.getOrInsert(key, []).push(struct);
  }
}
export const explainGuesses = () =>
  guessed.map(({ names, size }) => [
    `packed in ${size} bytes instead of ${20 + 8 * names.length}: { ${names.join(", ")} }`,
  ]);
/** Declared or guessed, by number. */
export const allStructs = () => [...(annotations?.structs ?? [undefined!]), ...guessed];
export const guessedIn = (header: number): Struct | undefined =>
  guessed[(header >> RUNTIME.STRUCT_SHIFT) - firstGuessed()];
export const guessedAs = (facts?: Facts) => (areForecast ? undefined : byShape.get(facts?.shape!));
export const guessedWithName = (name?: number) => byShape.get(name!);
export const guessedWithKeys = (keys: string[]) => byKeys.get(`${keys}`);
/** Those that a use of the key is likely to meet. */
export function guessedWith(key: string, facts?: Facts) {
  const wasMet = ({ id }: Struct) =>
    facts!.shape
      ? id === facts!.shape
      : (facts!.shapeBits! << (id % RUNTIME.SHAPE_BITS)) & (1 << (RUNTIME.SHAPE_BITS - 1));
  return byKey.get(key)?.filter(struct => !facts || wasMet(struct)) ?? [];
}
/** The solver knows nothing of packing, so its word for a slot only counts if no such object has the key there. */
export const mayBePacked = (key: string, slot?: number) => !!byKey.get(key)?.some(({ names }) => names[slot!] === key);

/** The runtime takes a literal that is not finished for an ordinary object. */
export const isWholeLiteral = ({ x }: RegInstr) => x.isWhole && arePackable(x.keys);

/** Whether a constructor returns its own instance, and does no more with that than to store under names. */
export function hidesThis({ node, classNode }: Fn) {
  function hides(n: Node, isNested: boolean): boolean {
    if (n.type === "ThisExpression" || n.type === "Super" || n.name === "eval") return false;
    if (n.type === "ReturnStatement" && n.argument && !isNested) return false;
    const isStore =
      n.operator === "=" &&
      n.left.object?.type === "ThisExpression" &&
      !n.left.computed &&
      n.left.property.type === "Identifier";
    if (isStore && !isNested) return hides(n.right, false);
    return children(n).every(child => hides(child, isNested || isFunction(n)));
  }
  const fields: Node[] = classNode?.body.body.filter((m: Node) => !m.static && !m.kind && m.value) ?? [];
  return !classNode?.superClass && [...children(node), ...fields.map(m => m.value)].every(n => hides(n, false));
}

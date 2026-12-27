// The patterns of a program in parts. They are compiled apart from the prelude, by its own code.

import type { Image } from "../image";
import { casePairs } from "../library";
import { linearize } from "../linearize";
import { YES } from "../lir";
import { hashOfPattern, Patterns, QUIET, withSharedSets, type Tables } from "../patterns";
import { place, store } from "../primitives";
import { RUNTIME } from "../runtime";
import { assembleUnlinked } from "../tools";
import { spellingOf, withAddresses } from "./assemble";
import { BUILT, UNUSED } from "./groups";
import { loader } from "./regexp";

/** Without code, it is left to run time. */
export interface CompiledPattern {
  source: string;
  flags: string;
  code?: Int32Array;
  names?: string[];
}
/** A longer pattern is interpreted. */
const MAX_INSTRUCTIONS = 8000;
/** A search only touches a little of a longer code or table. */
const MAX_HOT_BYTES = 2048;

let compiler: {
  Pattern: any;
  runOf(ranges: number[]): number[];
  rangesFromHost(atom: string, flags: string): number[];
  wordsOfBigInt(x: bigint): string;
};
const loadCompiler = () => loader()(Object, casePairs);
/** Its name is the flags, a slash and the text. */
export function compilePattern(name: string): CompiledPattern {
  const slash = name.indexOf("/");
  const given = { source: name.slice(slash + 1), flags: name.slice(0, slash).replace(QUIET, "") };
  const { Pattern } = (compiler ??= loadCompiler());
  try {
    const { source, flags, code, names, error } = new Pattern(
      new RegExp(given.source, given.flags).source,
      given.flags,
    );
    if (error && name.startsWith(QUIET)) throw new Error(`the system library has ${error}: /${source}/`);
    return error ? given : { source, flags, code, names };
  } catch (error) {
    // One that is nested very deeply may be too much for this thread's stack.
    if (error instanceof SyntaxError || error instanceof RangeError) return given;
    throw error;
  }
}
export const wordsOfBigInt = (x: bigint) => (compiler ??= loadCompiler()).wordsOfBigInt(x);
/** Undefined if Unicode has no such property. */
export function rangesOf(property: string) {
  try {
    return (compiler ??= loadCompiler()).rangesFromHost(`\\p{${property}}`, "u");
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
}

/** The counter of a profile for what is known by a hash. */
export const markOf = (hash: number) => (Math.imul(hash, 0x9e3779b1) >>> 7) % RUNTIME.MARKS;
export const marking =
  (hashOf: (name: string) => number, inLane: (offset: number) => number | string) => (name: string) =>
    store(place("B", inLane(4 * markOf(hashOf(name))), 0, "mark"), YES);
export function marksOfMatchers(patterns: Map<Int32Array, string>) {
  const marks = new Map<string, number>();
  for (const [code, name] of patterns) marks.set(name, hashOfPattern(code)).set(`wide_${name}`, ~hashOfPattern(code));
  return marks;
}

type LinkKind = Exclude<keyof Tables, "lengthOfCode"> | "lane";
/** For the busy ones of these, and then the shortest. Its text has links to their tables, so this need not wait for the image. */
export function lowerMatchers(
  codes: Int32Array[],
  records: boolean,
  areBusy: boolean[],
  sharesSets: boolean,
  isProfiled: boolean,
) {
  const [links, positions] = [[] as [LinkKind, any][], new Map(codes.map((code, n) => [code, n]))];
  const link = (kind: LinkKind) => (value: any) => spellingOf(links.push([kind, positions.get(value) ?? value]) - 1);
  const tables = { array: link("array"), bytes: link("bytes"), dataOf: link("dataOf") } as Tables;
  if (sharesSets) tables.lengthOfCode = code => withSharedSets(code, () => 0).length;
  const busy = new Set(codes.filter((_, n) => areBusy[n]));
  const patterns = new Patterns(tables, codes, (compiler ??= loadCompiler()).runOf, MAX_INSTRUCTIONS, busy, isProfiled);
  const [marks, roots] = [marksOfMatchers(patterns.names), [...patterns.names.values()]];
  const prologue = records ? marking(name => marks.get(name) ?? 0, link("lane")) : undefined;
  const { text, names, order } = linearize(patterns.procedures, roots, new Set(), 0, 150, { prologue });
  const chosen = Array.from(patterns.names.keys(), code => positions.get(code)!);
  const areSimple = Array.from(patterns.names.keys(), code => patterns.simple.has(code));
  return { text, links, chosen, areSimple, names, order, marks: names.map(name => marks.get(name)) };
}
export type LoweredMatchers = ReturnType<typeof lowerMatchers>;
export type Matchers = Awaited<Awaited<ReturnType<typeof placeMatchers>>["code"]>;
/** "addresses" says where the codes are, and "used" where those are that a profile has read. */
export async function placeMatchers(
  image: Image,
  codes: Int32Array[],
  lane: number,
  lowered: LoweredMatchers,
  literals: Map<Int32Array, number>,
  placeOf: (mark: number) => number,
  asStored: (code: Int32Array) => Int32Array,
) {
  const stored = codes.map(asStored);
  const { text, links, chosen, areSimple, ...rest } = lowered;
  const lines = Buffer.from(await text.arrayBuffer());
  // Codes and tables are in the order of the searches that read them. A matcher seldom needs its code.
  const places = new Uint32Array(links.length).fill(UNUSED);
  for (let [n, end, at] = [0, 0, lines.indexOf("@")]; at >= 0; at = lines.indexOf("@", at + 1)) {
    while (end <= at) ((end = lines.indexOf("\n\n", end + 1) >>> 0), n++);
    const link = +lines.toString("latin1", at + 1, at + 10);
    places[link] = Math.min(places[link], placeOf(rest.marks[n - 1] ?? 0));
  }
  const [found, addresses, isChosen] = [new Int32Array(links.length), codes.map(() => 0), new Set(chosen)];
  const rank = (place: number, bytes: number) => place + (bytes > MAX_HOT_BYTES ? BUILT : 0);
  const steps = [
    ...links.map(([kind, value], n) => ({
      place: kind === "dataOf" ? Infinity : rank(places[n], kind === "array" ? 4 * value.length : 0),
      run: () => (found[n] = kind === "lane" ? lane + value : image[kind](kind === "dataOf" ? stored[value] : value)),
    })),
    ...stored.map((code, n) => ({
      place: rank(placeOf(hashOfPattern(codes[n])), isChosen.has(n) ? Infinity : code.byteLength),
      run: () => (addresses[n] = isChosen.has(n) ? image.dataOf(code) : image.numbers(code)),
    })),
  ];
  const used: [from: number, to: number] = [image.reserve(0), 0];
  for (const { place, run } of steps.sort((a, b) => a.place - b.place || 0))
    if ((run(), place < BUILT)) used[1] = image.reserve(0);
  const fixups = chosen.flatMap((at, n) => [
    [image.dataOf(stored[at]) + stored[at].byteLength - 4, n],
    [literals.get(codes[at])!, n, +areSimple[n]],
  ]);
  const assemble = async () => assembleUnlinked(new Blob([withAddresses(lines, found)]));
  const unlinked = chosen.length ? assemble() : Promise.resolve(Buffer.alloc(0));
  return {
    addresses,
    used,
    code: unlinked.then(unlinked => ({ ...rest, fixups, unlinked })),
  };
}

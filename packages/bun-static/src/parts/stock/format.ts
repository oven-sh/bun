// A stock is a prelude that build.ts has compiled for no program in particular, with all that any may need.
// compile.ts makes the stocks, and link.ts takes from one what a program reaches. That gives what ../prelude.ts would deliver.
//
// The code has addresses as constants, so whatever it names stays where it is. Most dynamic objects are only named by others.
// Those have no place yet, and none has its members yet, since these depend on the program too.
//
// A node is a procedure, a piece of the image, a dynamic object or a name. An edge says that one needs another.

import { deserialize, serialize } from "bun:jsc";
import { readFileSync, writeFileSync } from "node:fs";
import { mayEvaluate, postsMessages, USES_HASHES } from "../../library";
import type { SavedShapes } from "../../open/image";
import type { ProgramText } from "../../text";
import { runsWebAssembly } from "../../webassembly/find";
import type { Stages } from "../prelude";

/** These change the source of the prelude, so there is a stock for each combination. Each has a text that passes its test. */
export const LAYERS: [example: string, test: (text: ProgramText) => boolean][] = [
  ["eval(text)", text => mayEvaluate(text.own)],
  ["WebAssembly.Memory", runsWebAssembly],
  [USES_HASHES, text => text.has(USES_HASHES)],
  ["BroadcastChannel", postsMessages],
];
/** The number of a stock has a bit for each. */
export const numberOfStock = (text: ProgramText) => LAYERS.reduce((bits, [, test], n) => bits | (+test(text) << n), 0);

/** Compressed, the files take a fifth of the room, and a few milliseconds more to read. */
export const compress = (bytes: Uint8Array) => Bun.zstdCompress(bytes, { level: 9 });
export const writeStockFile = async (path: string, value: unknown) =>
  writeFileSync(path, await compress(serialize(value, { binaryType: "nodebuffer" })));
export const readStockFile = (path: string) => deserialize(Bun.zstdDecompressSync(readFileSync(path)));

/** Only such a program has them on its global object. */
export const READS_ANNOTATIONS = "globalThis.__annotations";

/** A node in brackets is an object. What JSON lacks has its text in braces. */
export type Value = string | number | boolean | null | [node: number] | { text?: string };
export type Member = [key: Value, attributes: number, value: Value, setter?: Value];
/** Of a program that spells the word, or does so outside of the library, that has the text, or whose library supplies the path, and of the others. */
export type Choice =
  Member | { word?: string; ownWord?: string; text?: string; path?: string; yes: Choice; no?: Choice };

export interface StockObject {
  kind: string;
  /** Its address, if it has one. */
  at?: number;
  header: number;
  size: number;
  /** That of its body. */
  offset: number;
  flags: number;
  proto: Value;
  members: Choice[];
  isStub: boolean;
  /** Of a built-in, with what the engine knows it by. */
  path?: unknown[];
  mark?: object;
  /** The path leads through a member that the engine only has if the program spells this. */
  word?: string;
  /** Of a function, the node of its description. That of "compiled" comes first, if it is reached. */
  info?: number;
  compiled?: number;
  /** Such nodes, which it needs if the name is spelled. */
  compiles: [node: number, name?: string][];
}

/** What the compiler has taken for granted. A program that differs gets a prelude of its own. */
export interface Premises {
  /** Neither the text has these, nor the program's own part of it. */
  absent: [isOwn: boolean, pattern: RegExp | string][];
  unmentioned: Set<string>;
  /** The optimizations that are on. */
  optimizations: Set<string>;
}

export type Code = Omit<Stages["code"], "caveats">;
/** The same procedures as a build with a profile has them, in which more is inlined, and their compressed text. */
export interface Profiled {
  code: Code;
  text: Uint8Array;
}

export interface Stock {
  premises: Premises;
  image: SavedShapes;
  /** These come last, so that they do not spread the objects over more pages. Each pointer has its address and its offset. */
  views: { bytes: Uint8Array; pointers: number[][] };
  data: Pick<Stages["data"], "fields" | "helpers" | "thrown">;
  /** The edges of node n are those from starts[n] to starts[n + 1]. */
  starts: Uint32Array;
  edges: Uint32Array;
  /** Every program needs it. The first nodes are the assembled procedures. */
  root: number;
  /** By node. */
  addresses: Uint32Array;
  /** By node, each as JSON. A program reaches few of them. */
  objects: Map<number, string>;
  /** The kinds of the other objects. */
  kinds: Map<number, string>;
  /** The nodes of the names that the prelude's own code looks up. */
  names: Map<string, number>;
  /** By the expression of the prelude. */
  values: Map<string, Value>;
  modules: Map<string, Value>;
  exports: Map<string, string>;
  ranges: Map<string, number[] | undefined>;
  /** The address of each of `__mentions` that the code reads. */
  switches: Map<string, number>;
  /** The headers of zero and of any other BigInt. */
  bigints: number[];
  /** As in `Stages`, behind the node that has the address. */
  shortcuts: [node: number, at: number, name: string][];
  fixups: [node: number, at: number, procedure: number][];
  order: number[];
}

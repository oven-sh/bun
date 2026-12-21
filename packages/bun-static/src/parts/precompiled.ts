// Most of the system library compiles to the same in all programs, once its files have fixed positions in the source.
// So build.ts compiles all of it, and a helper reads the result of each step instead of taking it. See "The precompiled library" in DESIGN.md.

import { deserialize, serialize } from "bun:jsc";
import { linkSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { lastUpTo } from "../origins";
import { RUNTIME } from "../runtime";
import { translate, withAddresses, type Procedure, type Translated } from "./assemble";
import { FIRST_FUNCTION, positionOfId } from "./outline";
import type { Profile } from "./profile";
import { findRelocations, madeUpAddresses, relocate, sharesCard } from "./relocations";
import type { Description } from "./worker";

export interface Precompiled {
  directory: string;
  /** Where each part of the library starts, and then the program. */
  starts: number[];
  /** Of those, the ones that are files, and so have the same text in all programs. */
  fixed: number[];
  /** This build is that of build.ts, and has every file. */
  writes: boolean;
}

let library: Precompiled | undefined;
let fixed = new Set<number>();
export function usePrecompiled(given: Precompiled) {
  [library, fixed] = [given, new Set(given.fixed)];
}
const partAt = (position: number) => library!.starts[lastUpTo(library!.starts, position)];
const isFixed = (position: number) => !!library && fixed.has(partAt(position));
const read = (name: string) => deserialize(Bun.zstdDecompressSync(readFileSync(`${library!.directory}/${name}`)));

/** The typed arrays in it are then views of one buffer, which has nothing else. */
function write(name: string, value: unknown) {
  function copy(x: any, ofView: (view: Uint8Array) => unknown): unknown {
    if (ArrayBuffer.isView(x)) return ofView(x as Uint8Array);
    if (Array.isArray(x)) return x.map(item => copy(item, ofView));
    if (x?.constructor !== Object) return x;
    return Object.fromEntries(Object.keys(x).map(key => [key, copy(x[key], ofView)]));
  }
  const roomFor = (view: Uint8Array) => (view.byteLength + 7) & ~7;
  let [size, at] = [0, 0];
  copy(value, view => (size += roomFor(view)));
  const buffer = new ArrayBuffer(size);
  const compact = copy(value, view => {
    const moved = new (view.constructor as Uint8ArrayConstructor)(buffer, at, view.length);
    return (moved.set(view), (at += roomFor(view)), moved);
  });
  const [path, bytes] = [`${library!.directory}/${name}`, serialize(compact, { binaryType: "nodebuffer" })];
  // The builds of both variants write most of them.
  const own = `${path}.${process.pid}`;
  writeFileSync(own, Bun.zstdCompressSync(bytes, { level: 9 }));
  try {
    linkSync(own, path);
  } catch {
    if (!Bun.deepEquals(read(name), deserialize(bytes))) throw new Error(`${path} depends on the program`);
  }
  unlinkSync(own);
}

/** The result of a step for the code at a position. In a file of the library, it must not depend on the program. */
export function stored<T>(step: string, position: number, compute: () => T, restore = (value: T) => value): T {
  if (!isFixed(position)) return compute();
  if (!library!.writes) return restore(read(`${position}.${step}`));
  const value = compute();
  return (write(`${position}.${step}`, value), value);
}

/** The parts that the emitter has looked at for the function at hand. In a program that lacks one, it would emit other code. */
const consulted = new Set<number>();
export function noteConsulted(id: number) {
  if (library?.writes) consulted.add(partAt(positionOfId(id)));
}
/** A saved profile only names a callee that the program has. */
export function watchCallees(profile: Profile) {
  if (!library?.writes) return;
  const factsOf = profile.factsOf.bind(profile);
  profile.factsOf = (i, key) => {
    const facts = factsOf(i, key);
    if (facts?.callee! >= FIRST_FUNCTION) noteConsulted(facts!.callee!);
    return facts;
  };
}

interface StoredProcedure {
  procedure: Procedure;
  description: Description;
  /** Positions among the links of its batch, in the order in which it has needed them, and the first group that needs each. */
  links: Uint32Array;
  groups: Uint16Array;
  saves: Translated[0][1];
  whole: Translated[0][2];
  relocations: Int32Array;
  /** The number of different addresses that its links have had. */
  distinct: number;
  /** Where it is in the text of its batch. */
  text: [from: number, to: number];
}
interface StoredBatch {
  /** As in a `Lowered`. */
  links: string[];
  ids: number[];
  functions: [id: number, consulted: number[], StoredProcedure[]][];
}

function countDistinct(links: Uint32Array, addresses: Int32Array) {
  const all = new Set<number>();
  for (const link of links) all.add(addresses[link]);
  return all.size;
}

/** The machine code of a batch, for those of its functions that would be the same in this program. */
export class BatchReader {
  /** Its code has numbers for them. */
  readonly ids: number[];
  #names: string[];
  /** The position of each link among those of the batch in this program. */
  #positions: Uint32Array;
  #functions = new Map<number, StoredProcedure[]>();
  #taken = new Map<Procedure, StoredProcedure>();

  constructor(private name: string) {
    const { links, ids, functions }: StoredBatch = read(name);
    [this.ids, this.#names, this.#positions] = [ids, links, new Uint32Array(links.length)];
    for (const [id, parts, procedures] of functions)
      if (parts.every(start => fixed.has(start))) this.#functions.set(id, procedures);
  }
  /** Asks for the links as the emitter would. */
  take(id: number, link: (name: string, group: number) => number) {
    const procedures = this.#functions.get(id);
    for (const p of procedures ?? []) {
      const { links, groups } = p;
      for (let n = 0; n < links.length; n++) this.#positions[links[n]] = link(this.#names[links[n]], groups[n]);
      this.#taken.set(p.procedure, p);
    }
    return procedures;
  }
  /**
   * Returns what is left for the back end, and how to put its result among the rest. A procedure is translated again
   * if the addresses might change more than its constants. A value of the prelude may be undefined, and so no address at all.
   */
  link<P extends Procedure>(procedures: P[], text: Buffer, addresses: Int32Array) {
    const own = Int32Array.from(this.#positions, position => addresses[position]);
    const again = [...this.#taken.values()].filter(
      ({ links, distinct, whole, relocations }) =>
        links.some(link => own[link] < RUNTIME.IMAGE) ||
        ![distinct, links.length].includes(countDistinct(links, own)) ||
        sharesCard(relocations, own) ||
        !relocate(whole.code, relocations, own),
    );
    if (again.length) {
      const all = Buffer.from(read(`${this.name}.text`), "latin1");
      text = Buffer.concat([text, ...again.map(p => withAddresses(all.subarray(...p.text), own))]);
    }
    const left = [...procedures.filter(p => !this.#taken.has(p)), ...again.map(p => p.procedure as P)];
    const merge = (translated: Translated): Translated => {
      const byProcedure = new Map(left.map((procedure, n) => [procedure, translated[n]]));
      return procedures.map(procedure => {
        if (byProcedure.has(procedure)) return byProcedure.get(procedure)!;
        const { saves, whole } = this.#taken.get(procedure)!;
        return [procedure, saves, whole];
      });
    };
    return { procedures: left, text, merge };
  }
}

/** Sets of addresses besides the real ones. */
const SEEDS = [1, 2, 3];
export class BatchWriter {
  #emitted: ({ id: number; parts: number[] } & Pick<StoredProcedure, "description" | "links" | "groups">)[] = [];

  constructor(
    private name: string,
    private batch: Pick<StoredBatch, "links" | "ids">,
  ) {
    consulted.clear();
  }
  /** After each procedure. "needed" has the group of each link. */
  add(id: number, description: Description, needed: Map<number, number>) {
    const [links, groups] = [Uint32Array.from(needed.keys()), Uint16Array.from(needed.values())];
    this.#emitted.push({ id, parts: [...consulted], description, links, groups });
    consulted.clear();
  }
  /** Among the real addresses some are equal, and the back end may make use of that. Such a function is left out. */
  finish(procedures: (Procedure & { size: number })[], text: Buffer, real: Int32Array) {
    write(`${this.name}.text`, text.toString("latin1"));
    const sets = [...SEEDS.map(seed => madeUpAddresses(real.length, seed)), real];
    const versions = sets.map(some => translate([{ procedures, text: withAddresses(Buffer.from(text), some) }])[0]);
    let at = 0;
    const all = this.#emitted.map(({ id, parts, ...rest }, n) => {
      const samples = sets.map((addresses, set) => ({ addresses, code: versions[set][n][2].code }));
      const [procedure, saves, whole] = versions[0][n];
      const relocations = findRelocations(samples, rest.links)!;
      const text: StoredProcedure["text"] = [at, (at += procedures[n].size)];
      const distinct = countDistinct(rest.links, real);
      return { id, parts, result: { ...rest, procedure, saves, whole, relocations, distinct, text } };
    });
    const functions: StoredBatch["functions"] = [];
    for (const [id, own] of Map.groupBy(all, p => p.id))
      if (own.every(p => p.result.relocations)) functions.push([id, own.flatMap(p => p.parts), own.map(p => p.result)]);
    write(this.name, { links: this.batch.links, ids: this.batch.ids, functions } satisfies StoredBatch);
  }
}

/** "key" is the id of the first function, and "variant" stands for all that the emitter is told about the program. */
export function openBatch(key: number, variant: string, batch: Pick<StoredBatch, "links" | "ids">) {
  if (!isFixed(positionOfId(key))) return {};
  const name = `${key}.${variant}`;
  return library!.writes ? { writer: new BatchWriter(name, batch) } : { reader: new BatchReader(name) };
}

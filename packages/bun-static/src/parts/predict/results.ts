// What the solver has found, in shared memory that every thread can read.
// The frames of a function are joined there, and so are the things that the same code makes. Such a group is an "origin".

import { lastUpTo } from "../../origins";
import { readerOf, tableOf, type Table } from "../table";
import { frequenciesOf } from "./frequency";
import { IS_FULL, IS_GUESSED, NOTHING } from "./graph";
import { NO_MODEL } from "./objects";
import { CallWord, Frame, type Solver, type Stage } from "./solve";
import { CERTAIN, Header, isNamed, Key, KIND_OF, KINDS, Type } from "./steps";
import type { Summaries } from "./summarize";
import { IS_ACCESSOR } from "./things";

export interface Results {
  /** Of the functions that were followed, in order. */
  ids: Int32Array;
  /** Where the words of each of those are: its Stage, calls, callers, and a list for each local. A list is a count and origins. */
  functions: Int32Array;
  /** Where the words of each origin are: those of a FoundOrigin, with a count before the properties. */
  origins: Int32Array;
  words: Int32Array;
  /** As JSON: the names of keys, and those of built-ins after a "#". */
  names: Table;
  /** Otherwise the budget ran out. */
  isComplete: boolean;
}
export interface FoundFunction {
  /** The first in which it was called. */
  stage: Stage;
  calls: number;
  callers: number;
  originsOf(local: number): Int32Array;
}
export interface Property {
  odds: number;
  isAccessor: boolean;
  /** Its id, or 0. */
  getter: number;
  /** Its origins, if they are functions. */
  functions: Int32Array;
}
/** Those that their type says all about have its number. */
export interface FoundOrigin {
  type: Type;
  /** The id of the function that it is, or that makes it. */
  fn: number;
  /** That of the instruction, or the number of a built-in. */
  index: number;
  made: number;
  prototypes: Int32Array;
  /** By key. */
  properties: Map<number, Property>;
}

/** Of a local, from all its frames. */
const MAX_ORIGINS = 48;
/** How many things of an origin, frames of a function and fields of a thing are looked at. */
const MAX_JOINED = 64;
const MAX_FIELDS = 4096;
/** How many prototypes of an origin are searched for a key. */
const MAX_PROTOTYPES = 16;
/** An origin that seems to get more keys after it is made stands for several kinds of objects, like the nodes of a syntax tree. */
const MAX_LATER_KEYS = 8;
const OWN_ORIGIN = [
  Type.View,
  Type.Literal,
  Type.Instance,
  Type.Prototype,
  Type.Object,
  Type.Function,
  Type.Builtin,
  Type.Holder,
];
/** Counts are kept as logarithms. */
const pack = (count: number) => Math.round(16 * Math.log2(count + 1e-6));
const unpack = (word: number) => 2 ** (word / 16);

function mix(hash: number, word: number) {
  const mixed = Math.imul(Math.imul(hash, 0x9e3779b1) + word, 0x85ebca6b);
  return mixed ^ (mixed >>> 15);
}
function shared(words: ArrayLike<number>) {
  const array = new Int32Array(new SharedArrayBuffer(4 * words.length));
  array.set(words);
  return array;
}

class Writer {
  #solver: Solver;
  /** It starts with the empty list. */
  #words = new Int32Array(1 << 16);
  #end = 1;
  #frequencies: Float32Array;
  /** The things of each origin. */
  #origins: number[][] = Array.from({ length: Type.Holder + 1 }, () => []);
  #originOfThing: Int32Array;
  #originOfPlace = new Map<number, number>();
  #listOfSet: Int32Array;
  /** By hash. */
  #lists = new Map<number, number>();
  #keys = new Set<number>();

  constructor(solver: Solver) {
    this.#solver = solver;
    this.#frequencies = frequenciesOf(solver);
    this.#originOfThing = new Int32Array(solver.things.count);
    this.#listOfSet = new Int32Array(solver.graph.count);
    this.#origins[Type.Global].push(Type.Global);
  }

  write(parts: Summaries[]): Results {
    const { calls, code, frames, lastFrames } = this.#solver;
    const callers = new Map<number, number>();
    for (let at = 1; at < calls.end; at += CallWord.Count) {
      const summary = frames.words[calls.words[at + CallWord.Callee] + Frame.Summary];
      if (calls.words[at + CallWord.Caller]) callers.set(summary, (callers.get(summary) ?? 0) + 1);
    }
    const summaries = Int32Array.from(lastFrames.keys()).sort();
    const functions = summaries.map(summary => this.#writeFunction(summary, callers.get(summary) ?? 0));
    const origins: number[] = [];
    while (origins.length < this.#origins.length) origins.push(this.#writeOrigin(origins.length));
    return {
      ids: shared(summaries.map(summary => code[summary + Header.Id])),
      functions: shared(functions),
      origins: shared(origins),
      words: shared(this.#words.subarray(0, this.#end)),
      names: this.#names(parts),
      isComplete: this.#solver.isComplete,
    };
  }
  #append(words: number[]) {
    const at = this.#end;
    this.#end += words.length;
    if (this.#end > this.#words.length) this.#words = new Int32Array(this.#words.buffer.transfer(8 * this.#end));
    for (let n = 0; n < words.length; n++) this.#words[at + n] = words[n];
    return at;
  }
  #list(origins: number[]) {
    if (!origins.length) return 0;
    let hash = 0;
    for (const origin of origins) hash = mix(hash, origin);
    const known = this.#lists.get(hash) ?? 0;
    const words = this.#words;
    let same = 0;
    while (same < words[known] && words[known + 1 + same] === origins[same]) same++;
    if (same === origins.length && same === words[known]) return known;
    const list = this.#append([origins.length]);
    this.#append(origins);
    this.#lists.set(hash, list);
    return list;
  }
  #addOrigins(origins: number[], set: number) {
    const { graph } = this.#solver;
    for (let n = 0; n < graph.sizeOf(set); n++) {
      const thing = graph.member(set, n);
      const origin = origins.length < MAX_ORIGINS || thing < Type.Global ? this.#originOf(thing) : Type.Many;
      if (!origins.includes(origin)) origins.push(origin);
    }
    if (graph.doubts[set] & IS_FULL && !origins.includes(Type.Many)) origins.push(Type.Many);
    if (graph.doubts[set] & IS_GUESSED && !origins.includes(Type.Guessed)) origins.push(Type.Guessed);
    return origins;
  }

  #originOf(thing: number) {
    return (this.#originOfThing[thing] ||= this.#findOrigin(thing));
  }
  #findOrigin(thing: number) {
    const type: Type = this.#solver.things.type[thing];
    if (KIND_OF[type] === KINDS.string) return Type.String;
    if (KIND_OF[type] === KINDS.array) return Type.Array;
    if (thing <= Type.Global || !OWN_ORIGIN.includes(type)) return type;
    if (type === Type.Holder && this.#solver.things.detail[thing] === NO_MODEL) return Type.Unknown;
    const place =
      this.#summaryOf(thing) * 2 ** 26 + (mix(mix(this.#likenessOf(thing, 2), this.#indexOf(thing)), type) >>> 6);
    const origin = this.#originOfPlace.getOrInsertComputed(place, () => this.#origins.push([]) - 1);
    if (this.#origins[origin].length < MAX_JOINED) this.#origins[origin].push(thing);
    return origin;
  }
  /** A hash of its keys and its methods. A helper may make the exports of all modules, or the prototypes of all classes. */
  #likenessOf(thing: number, levels: number): number {
    const { fields, graph, things } = this.#solver;
    let likeness = 0;
    for (let field = things.lastField[thing], n = 0; field && n < MAX_JOINED; field = fields.previous[field], n++) {
      const key = fields.key[field];
      const values = fields.values[field];
      const first = graph.member(values, 0);
      if (key === Key.Prototype && levels)
        for (const prototype of graph.membersOf(values).slice(0, 2))
          likeness += mix(this.#likenessOf(prototype, levels - 1), key);
      else if (isNamed(key)) likeness += mix(key, things.type[first] === Type.Function ? things.detail[first] : 0);
    }
    return likeness | 0;
  }
  #summaryOf(thing: number) {
    const { frames, things } = this.#solver;
    const type = things.type[thing];
    if (type === Type.Instance) return things.detail[things.detail[thing]];
    if (type === Type.Function || (type === Type.Prototype && !things.frame[thing])) return things.detail[thing];
    return frames.words[things.frame[thing] + Frame.Summary];
  }
  #indexOf(thing: number) {
    const { things } = this.#solver;
    const type = things.type[thing];
    return type >= Type.Builtin || type === Type.View || (type !== Type.Function && things.frame[thing])
      ? things.detail[thing]
      : -1;
  }

  #writeFunction(summary: number, callers: number) {
    const { code, frames, lastFrames } = this.#solver;
    const { words } = frames;
    const all: number[] = [];
    let calls = 0;
    for (let frame = lastFrames.get(summary)!; frame; frame = words[frame + Frame.Previous]) {
      all.push(frame);
      calls += this.#frequencies[frame];
    }
    const record = [words[all.at(-1)! + Frame.Stage], pack(calls), callers];
    const busiest = all.sort((a, b) => this.#frequencies[b] - this.#frequencies[a]).slice(0, MAX_JOINED);
    for (let local = Frame.Locals; local < Frame.Locals + code[summary + Header.Locals]; local++) {
      const set = words[all[0] + local];
      if (all.length === 1) record.push((this.#listOfSet[set] ||= this.#list(this.#addOrigins([], set))));
      else {
        const origins = this.#addOrigins([], set);
        for (const frame of busiest) if (words[frame + local] !== set) this.#addOrigins(origins, words[frame + local]);
        record.push(this.#list(origins));
      }
    }
    return this.#append(record);
  }
  #madeOf(thing: number) {
    const { things } = this.#solver;
    const frame = things.type[thing] === Type.Instance ? things.sharedFrame[things.detail[thing]] : things.frame[thing];
    return (this.#frequencies[frame] * (things.weight[thing] || CERTAIN)) / CERTAIN;
  }
  #writeOrigin(origin: number) {
    const { code, fields, graph, things } = this.#solver;
    const members = this.#origins[origin];
    const type = members.length ? things.type[members[0]] : origin;
    const prototypes: number[] = [];
    const properties = new Map<number, { odds: number; flags: number; getter: number; functions: number[] }>();
    let made = 0;
    for (const thing of members) {
      made += this.#madeOf(thing);
      for (const field of this.#solver.ownFields(thing).slice(0, MAX_FIELDS)) {
        const key = fields.key[field];
        const values = fields.values[field];
        if (key === Key.Prototype) this.#addOrigins(prototypes, values);
        if (!isNamed(key) && key !== Key.Element) continue;
        const property = properties.getOrInsertComputed(key, () => ({ odds: 0, flags: 0, getter: 0, functions: [] }));
        property.odds += this.#oddsOf(field);
        property.flags |= fields.flags[field];
        if (fields.flags[field] & IS_ACCESSOR) property.getter ||= this.#getterOf(field);
        if (KIND_OF[things.type[graph.member(values, 0)]] === KINDS.function)
          this.#addOrigins(property.functions, values);
        this.#keys.add(key);
      }
    }
    const builtin = this.#originOf(this.#solver.prototypes[type]);
    if (builtin !== origin && !prototypes.includes(builtin)) prototypes.push(builtin);
    const summary = members.length && this.#summaryOf(members[0]);
    const index = members.length ? this.#indexOf(members[0]) : -1;
    const record = [
      type,
      summary && code[summary + Header.Id],
      index,
      pack(made),
      this.#list(prototypes),
      properties.size,
    ];
    let later = 0;
    for (const property of properties.values()) {
      property.odds /= members.length;
      if (property.odds < CERTAIN) later += property.odds / CERTAIN;
    }
    const scale = type === Type.Instance || type === Type.Literal ? Math.min(1, MAX_LATER_KEYS / later) : 1;
    for (const [key, { odds, flags, getter, functions }] of properties) {
      const scaled = odds < CERTAIN ? Math.ceil(odds * scale) : CERTAIN;
      record.push(key, (scaled << 8) | flags, this.#list(functions), getter);
    }
    return this.#append(record);
  }
  #getterOf(field: number) {
    const { code, firstGetters, graph, things } = this.#solver;
    const getter = graph.member(firstGetters.get(field) ?? NOTHING, 0);
    return things.type[getter] === Type.Function ? code[things.detail[getter] + Header.Id] : 0;
  }
  /** An assignment to a set of many things is likely to be meant for some of them. */
  #oddsOf(field: number) {
    const { fields, graph } = this.#solver;
    const among = fields.among[field];
    const doubt = graph.doubts[among] ? 2 : 1;
    return fields.odds[field] / doubt / Math.max(1, graph.sizeOf(among) / 3);
  }
  #names(parts: Summaries[]) {
    let entries = this.#solver.builtins.all.map(({ name }, n) => name && `#${n}\t${JSON.stringify(name)}\n`).join("");
    for (const part of parts) {
      const names: string[] = JSON.parse(part.names);
      part.keys.forEach((key, n) => {
        if (key < 0 && this.#keys.delete(key)) entries += `${key}\t${JSON.stringify(names[n])}\n`;
      });
    }
    return tableOf(entries);
  }
}
export const resultsOf = (solver: Solver, parts: Summaries[]) => new Writer(solver).write(parts);

export class Reader {
  #results: Results;
  #nameOf: (key: string) => string;
  #origins = new Map<number, FoundOrigin>();
  /** By origin and key. */
  #properties = new Map<number, Map<number, Property | undefined>>();

  constructor(results: Results) {
    this.#results = results;
    this.#nameOf = readerOf(results.names);
  }
  /** A symbol has none. */
  nameOfKey(key: number | string): string | undefined {
    const name = this.#nameOf(String(key));
    return name ? JSON.parse(name) : undefined;
  }
  nameOfBuiltin({ index }: FoundOrigin) {
    return this.nameOfKey("#" + index);
  }
  #list(at: number) {
    const { words } = this.#results;
    return words.subarray(at + 1, at + 1 + words[at]);
  }
  function(id: number): FoundFunction | undefined {
    const { ids, functions, words } = this.#results;
    const position = lastUpTo(ids, id);
    if (ids[position] !== id) return;
    const at = functions[position];
    const originsOf = (local: number) => this.#list(words[at + 3 + local]);
    return { stage: words[at], calls: unpack(words[at + 1]), callers: words[at + 2], originsOf };
  }
  /** Its own or an inherited one. */
  propertyOf(origin: number, key: number) {
    const known = this.#properties.getOrInsertComputed(origin, () => new Map());
    return known.getOrInsertComputed(key, () => this.#findProperty(origin, key));
  }
  #findProperty(origin: number, key: number) {
    const chain = [origin];
    for (const holder of chain) {
      const { properties, prototypes } = this.origin(holder);
      const property = properties.get(key);
      if (property) return property;
      for (const prototype of prototypes)
        if (chain.length < MAX_PROTOTYPES && !chain.includes(prototype)) chain.push(prototype);
    }
  }
  typeOf(origin: number): Type {
    return this.#results.words[this.#results.origins[origin]];
  }
  origin(origin: number) {
    let found = this.#origins.get(origin);
    if (found) return found;
    const words = this.#results.words.subarray(this.#results.origins[origin]);
    const [type, fn, index, made, prototypes, count] = words;
    const properties = new Map<number, Property>();
    for (let at = 6; properties.size < count; at += 4)
      properties.set(words[at], {
        odds: (words[at + 1] >> 8) / CERTAIN,
        isAccessor: !!(words[at + 1] & IS_ACCESSOR),
        functions: this.#list(words[at + 2]),
        getter: words[at + 3],
      });
    found = { type, fn, index, made: unpack(made), prototypes: this.#list(prototypes), properties };
    this.#origins.set(origin, found);
    return found;
  }
}

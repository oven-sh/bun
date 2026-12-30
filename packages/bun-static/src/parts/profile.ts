// How often each block has run, and what each read has found. A program that records maps the file, so runs add up however they end.
//
// The words are a hash of the source, the numbers of functions and of runs, the size of a lane, the table of "Facts" of parts.h, then for
// each function its id and where its counters begin in a lane. The runs take turns in the lanes, which follow.
// A lane begins with counters for what is known by a hash, and a clock that counts calls. In front of a function's counters is the time of its last one.
// They go up by 2. What a sealed build is going to do itself only sets their lowest bit, and is taken to run once.
//
// Such a recording is large, and fits one source and one compiler. A saved profile has what a build has read of it, by anchors.
// It is a compressed `Table` with an entry for each chunk that has run.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { ownFile } from "../home";
import { nameOfKey } from "../open/image";
import { FUNCTIONS, RUNTIME } from "../runtime";
import type { Node } from "../scope";
import type { RegInstr } from "../ssa";
import { Anchors, type Anchor } from "./anchors";
import { chunkAt, chunks } from "./chunks";
import type { Block, Flow } from "./flow";
import { BUILT, groupsOf, Sets, turnsOf, UNUSED } from "./groups";
import { BRANCHES, leaningsOf } from "./leanings";
import { idOf } from "./lower";
import { markOf } from "./matchers";
import { mergedOrder } from "./orders";
import { FIRST_FUNCTION, idAt, positionOfId } from "./outline";
import { guessesIn, type Guess } from "./packing";
import { shelvedCounts } from "./shelf";
import { readerOf, tableOf, type Table } from "./table";
import { lowerPeaks } from "./thrift";
import type { Whereabouts } from "./unsteady";

/** The facts name functions of the runtime by their numbers. */
export const hashOf = (source: string) => (Bun.hash.crc32(source) ^ RUNTIME.INTERFACE ^ FIRST_FUNCTION) >>> 0;
export const [OF_OBJECT, OF_LIST, OF_STRING, OF_OTHER, RUNS_CODE, FINDS_CLOSURE, OF_ARRAY] = [1, 2, 4, 8, 16, 32, 64];
/** Elsewhere is anything but a plain property of the object, or none at all in a plain object. */
export const [IS_OWN, IS_ABSENT, IS_ELSEWHERE] = [1, 2, 4];
/** The slots were not inside the object. */
export const HAS_MOVED = 8;
/** It was a field of a declared struct. */
export const IS_PACKED = 16;
/** From these counts on, a block has the fast paths that are short, all of them, and larger functions inlined. */
export const [WARM, HOT, VERY_HOT] = [12, 200, 1000];
export const CLOCK = RUNTIME.MARKS;
/** Where the counters of the prelude's branches and those of the blocks begin. */
export const [FIRST_BRANCH, FIRST_BLOCK] = [CLOCK + 1, CLOCK + 1 + 2 * BRANCHES];
const [FACTS, ROW] = [4, 10];
const ENTRIES = FACTS + ROW * RUNTIME.FACT_ROWS;

/** They are only guesses, which generated code checks. */
export interface Facts {
  /** How often the shape or the prototype was not that of the time before. */
  changes: number;
  kinds: number;
  /** If it was always a plain property of the object, in one place. */
  position?: number;
  /** If it was always one function, or closures of one. */
  callee?: number;
  whereabouts: number;
  /** The name of the shape that it nearly always had, or 0. See shapes.ts. */
  shape: number;
  /** The position there, ABSENT, or -1. A definition that adds the key has ABSENT plus its position. */
  slot: number;
  /** What else can be claimed of that shape. */
  claims?: number;
  /** One for each shape that it had, by name. They are saved above the whereabouts. */
  shapeBits?: number;
  /** In place of a shape, if it has been predicted. See rosters.ts. */
  roster?: string;
  /** A roster that finds the slot at run time. */
  learner?: string;
  /** It is predicted to be one of several methods that instances inherit. */
  isOnMenu?: boolean;
}

const inSegments = (words: number) => ((4 * words + RUNTIME.SEGMENT) & -RUNTIME.SEGMENT) / 4;
const shared = (length: number) => new Uint32Array(new SharedArrayBuffer(4 * length));

/** The bytes of a lane. */
export const roomFor = (blocks: number) => 4 * inSegments(FIRST_BLOCK + blocks);
export function emptyProfile(source: string, functions: { id: number; blocks: number }[]) {
  let size = FIRST_BLOCK;
  const offsets = new Map(functions.map(({ id, blocks }) => [id, (size += 1 + blocks) - blocks]));
  const words = new Uint32Array(inSegments(ENTRIES + 2 * offsets.size));
  words.set([hashOf(source), offsets.size, 0, 4 * inSegments(size)]);
  words.set([...offsets].flat(), ENTRIES);
  return { words, offsets, laneSize: words[3] };
}
export interface Summary {
  /** The group of each mark, and the place and the number of runs of each group. */
  marks: Uint16Array;
  places: Uint16Array;
  runs: Uint8Array;
  /** For each counter, its sum, the most that one run has counted, and its group. For each function, its turn. */
  recording?: Record<"words" | "totals" | "peaks" | "groups" | "turns", Uint32Array>;
  saved?: Table;
  /** The flags and the source of those that were made at run time and used. */
  patterns?: string[];
  /** The variables whose value was not the one that a sealed build finds. Missing if a recording has lost that file. */
  unsteady?: string[];
  /** Where a saved profile has had those. */
  whereabouts?: Whereabouts[];
  /** That of the build that has recorded, or "" if it evaluates nothing. Older profiles do not say. */
  encapsulation?: Encapsulation;
  leanings?: number[];
  guesses?: Guess[];
  /** For "foresee_shapes" of foreseen_shapes.h, if that is asked for. */
  shapeSteps?: number[];
  /** See orders.ts. */
  engineOrder?: string;
  /** See thrift.ts. */
  hasThrift?: true;
}
export type Encapsulation = "with" | "without" | "";
export const encapsulationBeside = (path: string) => `${path}.encapsulation`;
/** "note_declaration" of prebuilt.h adds to it. */
export const mismatchesBeside = (path: string) => `${path}.mismatches`;
/** "record_pattern" of patterns.h adds to it. */
export const patternsBeside = (path: string) => `${path}.patterns`;
/** And "part_noting_made" of packing.h. */
export const shapesBeside = (path: string) => `${path}.shapes`;
const linesOf = (path: string) =>
  [...new Set(existsSync(path) ? readFileSync(path, "utf8").split("\n").slice(0, -1) : [])].sort();
/** And "record_step" of foreseen_shapes.h. */
export const stepsBeside = (path: string) => `${path}.steps`;
const MAX_STEPS = 2 ** 16;
/** Those that more runs have taken come first. So each comes after the one that has led to its shape. */
function stepsIn(path: string) {
  const counts = new Map<string, number>();
  for (const line of (existsSync(path) && readFileSync(path, "utf8").match(/^\d+( \d+ \d+)+$/gm)) || [])
    counts.set(line, (counts.get(line) ?? 0) + 1);
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_STEPS)
    .map(([line]) => line.split(" ").map(Number))
    .flatMap(words => [words.length >> 1, ...words]);
}
function rowAt(words: Uint32Array, place: number, from: number) {
  for (let n = 0; n < 64; n++) {
    const at = FACTS + ROW * (((Math.imul(place, 0x9e3779b1) >>> 7) + n) % RUNTIME.FACT_ROWS);
    if (!words[at]) return;
    if (words[at] === place && words[at + 1] === from) return words.subarray(at, at + ROW);
  }
}
const [ZSTD, FORMAT] = [0xfd2fb528, "static profile 2"];
/** Undefined for another format. */
function readSaved(file: Buffer): Summary | undefined {
  const text = `${Bun.zstdDecompressSync(file)}`;
  if (!text.startsWith(`${FORMAT}\t`)) return;
  const saved = tableOf(text);
  const { marks, places, runs, ...rest } = JSON.parse(readerOf(saved)(FORMAT));
  const [ofMarks, ofGroups] = [marks, places].map(list => new Uint16Array(list).map(n => n - 1));
  return { ...rest, saved, marks: ofMarks, places: ofGroups, runs: new Uint8Array(runs) };
}
/** A saved profile of the system library alone. train.ts makes it. */
export const TRAINING = ownFile("../runtime/system.profile");
export const readTraining = () => readSaved(readFileSync(TRAINING));
export function readProfile(path: string, source: string, withShapes = false, withThrift = false): Summary {
  const file = readFileSync(path);
  if (file.length > 4 && file.readUInt32LE() === ZSTD) {
    const summary = readSaved(file);
    if (!summary) throw new Error(`"${path}" is not a profile that this compiler can read`);
    if (!withShapes) delete summary.shapeSteps;
    if (withThrift && !summary.hasThrift) throw new Error(`"${path}" was not saved by a build with --with thrift`);
    return summary;
  }
  const all = new Uint32Array(file.buffer, file.byteOffset, Math.floor(file.length / 4));
  if (all[0] !== hashOf(source)) throw new Error(`"${path}" is not a profile of this program`);
  const [words, totals, peaks] = [inSegments(ENTRIES + 2 * all[1]), all[3] / 4, all[3] / 4].map(shared);
  words.set(all.subarray(0, words.length));
  const [runs, builds] = [0, 1].map(() => new Uint32Array(totals.length));
  const sets = new Sets();
  for (let lane = 0, at = words.length; at < all.length; lane++)
    for (let n = 0; n < totals.length; n++, at++) {
      if (!all[at]) continue;
      const count = n < CLOCK ? 1 : all[at] >>> 1;
      totals[n] = Math.min(totals[n] + count, 2 ** 32 - 1);
      peaks[n] = Math.max(peaks[n], count || 1);
      const among = count ? runs : builds;
      among[n] = sets.with(among[n], lane);
    }
  for (let n = 0; n < runs.length; n++) if (!totals[n]) runs[n] = builds[n];
  runs.fill(0, FIRST_BRANCH, FIRST_BLOCK);
  const { groups, ...rest } = groupsOf(runs, sets);
  for (let n = 0; n < totals.length; n++) if (peaks[n] > totals[n]) ((totals[n] = 1), (groups[n] += BUILT));
  const recording = { words, totals, peaks, groups: shared(groups.length), turns: shared(words[1]) };
  recording.groups.set(groups);
  const lanes = Array.from({ length: (all.length - words.length) / totals.length }, (_, n) =>
    all.subarray(words.length + n * totals.length),
  ).sort((a, b) => b[CLOCK] - a[CLOCK]);
  const firsts = recording.turns.map((_, n) => words[ENTRIES + 2 * n + 1]);
  if (withThrift) lowerPeaks(peaks, lanes, firsts);
  const times = Float64Array.from(firsts, at => {
    const longest = totals[at] ? lanes.findIndex(lane => lane[at]) : -1;
    return longest < 0 ? 0 : longest * 2 ** 32 + lanes[longest][at - 1];
  });
  recording.turns.set(turnsOf(times));
  const mismatches = existsSync(mismatchesBeside(path)) && readFileSync(mismatchesBeside(path), "utf8");
  const patterns = linesOf(patternsBeside(path)).map(line => JSON.parse(line));
  return {
    ...rest,
    patterns,
    guesses: guessesIn(linesOf(shapesBeside(path)), (name, from) => rowAt(words, name, from)),
    unsteady: mismatches === false ? undefined : [...new Set(mismatches.match(/(?<=^fatal: )\S+/gm))].sort(),
    encapsulation: linesOf(encapsulationBeside(path))[0] as Encapsulation | undefined,
    marks: groups.slice(0, RUNTIME.MARKS),
    leanings: leaningsOf(totals.subarray(FIRST_BRANCH)),
    shapeSteps: withShapes ? stepsIn(stepsBeside(path)) : undefined,
    engineOrder: mergedOrder(path),
    hasThrift: withThrift || undefined,
    recording,
  };
}
/** The first function with a removed block that has run. A recording is made without the solver, so it can refute that. */
export function wronglyRemoved<F extends { blocks: number; removed?: number[] }>(
  { recording }: Summary,
  functions: Map<number, F>,
) {
  if (!recording) return;
  const { words, totals } = recording;
  for (let n = 0; n < words[1]; n++) {
    const [id, at, , next] = words.subarray(ENTRIES + 2 * n, ENTRIES + 2 * n + 4);
    const f = functions.get(id);
    // Such a variant of a function has no counters.
    if (!f?.blocks) continue;
    // A recording with other flags may have other blocks.
    if (f.removed?.some(block => totals[at + block] && (!block || next === at + f.blocks + 1))) return f;
  }
}
/** By the slot of a chunk and a key. */
export type Entries = Map<number, Record<string, any>>;
export function saveProfile(path: string, { recording, saved, marks, places, runs, ...rest }: Summary, all: Entries[]) {
  const [ofMarks, ofGroups] = [marks, places].map(list => [...list.map(n => n + 1)]);
  const entries: Entries = new Map();
  for (const some of all) for (const [slot, values] of some) Object.assign(entries.getOrInsert(slot, {}), values);
  const lines = [...chunks.slots].flatMap(slot =>
    entries.has(slot) ? `${slot}\t${JSON.stringify(entries.get(slot), Object.keys(entries.get(slot)!).sort())}\n` : [],
  );
  const head = JSON.stringify({ ...rest, marks: ofMarks, places: ofGroups, runs: [...runs] });
  const text = Buffer.from(`${FORMAT}\t${head}\n${lines.join("")}`);
  const frame = Bun.zstdCompressSync(text, { level: 15 });
  // Zstandard's own checksum, for which Bun has no option.
  frame[4] |= 4;
  writeFileSync(path, Buffer.concat([frame, Buffer.from(BigUint64Array.of(Bun.hash.xxHash64(text)).buffer, 0, 4)]));
}

/** Of one function. "named" is the group of the runs that have asked for its name or prototype, or changed it. */
export type Counts = { named: number; turn?: number } & Partial<Record<"totals" | "peaks" | "groups", Uint32Array>>;
const NAMES = [...FUNCTIONS.keys()];
const keyOf = (...numbers: number[]) => (Bun.hash.crc32(`${numbers}`) >>> 1).toString(36);

/** The training only says what may be hot. Where that goes is still up to the runs of the program. */
function withTraining(own: Counts | undefined, { totals, peaks }: Partial<Counts> = {}): Counts | undefined {
  if (!totals || !peaks) return own;
  if (!own?.totals) return { named: UNUSED, ...own, totals, peaks, groups: totals.map(() => UNUSED) };
  // The odds of the branches are from the one that has seen more calls.
  const [more, fewer] = own.totals[0] >= peaks[0] ? [own.totals, totals] : [totals, own.totals];
  return {
    ...own,
    totals: more.map((count, n) => count || Math.min(fewer[n], 1)),
    peaks: peaks.map((count, n) => Math.max(count, own.peaks![n])),
  };
}

export abstract class Profile {
  /** That of the system library, for what the runs of the program have done little of. */
  training?: Profile;
  #counts = new Map<number, Partial<Counts> | undefined>();
  protected anchors: Anchors;
  constructor(
    protected summary: Summary,
    source: string,
  ) {
    this.anchors = new Anchors(source);
  }
  /** Without blocks, only the first is counted. */
  protected abstract find(id: number, blocks?: Block[]): Counts | undefined;
  abstract factsAt(span: Node, key: number): Facts | undefined;
  /** "key" is that of a property, or a small number. The runtime only has the span of the note. */
  factsOf(i: RegInstr, key: string | number) {
    const [start, end] = i.node.quote;
    const name = typeof key === "number" ? key : key && i.op === "set" ? 2 * nameOfKey(key) + 1 : nameOfKey(key);
    const facts = this.factsAt({ start, end }, name) ?? this.training?.factsAt({ start, end }, name);
    // The check of any other number would drop some of its bits.
    const fits = (n = 0) => Number.isInteger(n) && n >= 0 && n < 1 << 16;
    const isValid = facts && facts.shape >>> 0 === facts.shape && (facts.slot === -1 || fits(facts.slot));
    if (!isValid || !fits(facts.position)) return;
    facts.claims = facts.slot < 0 ? 0 : (facts.slot >> 10) & (RUNTIME.CLAIMS_INSIDE | RUNTIME.CLAIMS_ABOVE);
    if (facts.slot >= 0) facts.slot &= 1023;
    if (facts.claims & RUNTIME.CLAIMS_ABOVE && !facts.shape) facts.slot = -1;
    if (!facts.shape) facts.claims = 0;
    facts.shapeBits = facts.whereabouts >> (16 - RUNTIME.SHAPE_BITS);
    facts.whereabouts &= 0xffff >> RUNTIME.SHAPE_BITS;
    return facts;
  }

  clear() {
    this.#counts.clear();
  }
  /** Comes before any question about the later blocks of a function. */
  meet({ lowering, blocks }: Flow) {
    let counts = this.find(idOf(lowering.fn), blocks);
    if (lowering.part.isSystem) counts = withTraining(counts, this.training?.find(idOf(lowering.fn), blocks));
    return (this.#counts.set(idOf(lowering.fn), counts), counts);
  }
  countsOf(id: number, blocks: number, kind: "totals" | "peaks" | "groups" = "totals") {
    return this.#counts.getOrInsertComputed(id, shelvedCounts)?.[kind]?.subarray(0, blocks);
  }
  groupOf(id: number) {
    return this.#counts.get(id)?.groups?.[0] ?? UNUSED;
  }
  turnOf(id: number) {
    return this.#counts.get(id)?.turn ?? 0;
  }
  namedGroupOf(id: number) {
    return this.#counts.get(id)?.named ?? UNUSED;
  }

  keyOfFunction(id: number) {
    return keyOf(...this.anchors.at(positionOfId(id)), id % 8);
  }
  protected keyOfFacts({ start, end }: Node, key: number) {
    return keyOf(...this.anchors.at(end - 1), this.anchors.at(start)[2], key);
  }
  /** Enough of the line that each block ends in to find the block in a function that has changed. */
  protected linesOf(id: number, blocks: Block[]) {
    const [start, end] = [positionOfId(id), chunks.cuts[chunkAt(positionOfId(id)) + 1]];
    const positions = blocks.map(b => b.instrs.at(-1)!.node?.start);
    return positions.map(at => (start <= at && at < end ? this.anchors.lineAt(at) % 997 : 0));
  }
}

export class SavedProfile extends Profile {
  #read = readerOf(this.summary.saved!);
  #entries: Entries = new Map();

  override clear() {
    super.clear();
    this.#entries.clear();
  }
  #at(position: number) {
    return this.#entries.getOrInsertComputed(chunks.slots[chunkAt(position)], slot =>
      JSON.parse(this.#read(`${slot}`) || "null"),
    );
  }
  protected find(id: number, blocks?: Block[]) {
    const [named, lines, ...lists]: [number, ...number[][]] =
      this.#at(positionOfId(id))?.[this.keyOfFunction(id)] ?? [];
    if (!lines) return named === undefined ? undefined : { named };
    const olds = [...(blocks?.keys() ?? [0])];
    if (blocks && lines.length !== blocks.length) {
      // A new block is taken to run as often as the one that leads to it.
      const left = Map.groupBy(lines.keys(), n => lines[n]);
      this.linesOf(id, blocks).forEach((line, n) => {
        const old = left.get(line)?.shift() ?? olds[blocks[n].preds.find(b => b.id < n)?.id ?? 0];
        olds[n] = n && old;
      });
    }
    const [totals, peaks, groups] = lists.slice(0, 3).map(list => Uint32Array.from(olds, old => list[old]));
    return { named, turn: lists[3]?.[0], totals, peaks, groups: groups.map(n => (n - 1) & UNUSED) };
  }
  factsAt(node: Node, key: number) {
    const found = node.end && this.#at(node.start)?.[this.keyOfFacts(node, key)];
    if (found?.length !== 7) return;
    const [changes, kinds, position, callee, whereabouts, shape, slot] = found;
    return {
      changes,
      kinds,
      whereabouts,
      shape,
      slot,
      position: position ?? undefined,
      callee: this.#calleeOf(callee),
    };
  }
  /** It may be no function any more, and then no value passes the test for it. */
  #calleeOf(saved: string | [Anchor, number] | null) {
    if (!Array.isArray(saved)) return NAMES.indexOf(saved!) + 1 || undefined;
    const position = this.anchors.positionOf(saved[0]);
    return position === undefined ? undefined : idAt(position, saved[1]);
  }
}

export class Recording extends Profile {
  /** The position of each function. */
  #numbers = new Map<number, number>();
  words = this.summary.recording!.words;
  /** What has been read of it, if that is to be saved. */
  entries?: Entries;

  constructor(summary: Summary, source: string) {
    super(summary, source);
    for (let n = 0; n < this.words[1]; n++) this.#numbers.set(this.words[ENTRIES + 2 * n], n);
  }
  #save(position: number, key: string, value: unknown) {
    this.entries!.getOrInsert(chunks.slots[chunkAt(position)], {})[key] = value;
  }
  protected find(id: number, blocks?: Block[]) {
    const [n, { marks, recording }] = [this.#numbers.get(id), this.summary];
    if (n === undefined) return;
    const [at, named] = [this.words[ENTRIES + 2 * n + 1], marks[markOf(n)]];
    const hasRun = !!recording!.totals[at];
    if (!hasRun && named === UNUSED) return;
    const [totals, peaks, groups] = (["totals", "peaks", "groups"] as const).map(kind =>
      recording![kind].subarray(at, at + (blocks?.length ?? 1)),
    );
    if (this.entries && blocks) {
      const lists = hasRun
        ? [this.linesOf(id, blocks), totals, peaks, groups.map(n => (n + 1) & UNUSED), [recording!.turns[n]]]
        : [];
      this.#save(positionOfId(id), this.keyOfFunction(id), [named, ...lists.map(list => [...list])]);
    }
    return hasRun ? { named, turn: recording!.turns[n], totals, peaks, groups } : { named };
  }
  factsAt(node: Node, key: number) {
    const facts = this.#rowOf(node, key);
    if (!facts) return;
    const { changes, kinds, position, callee = 0, whereabouts, shape, slot } = facts;
    const start = (callee - FIRST_FUNCTION) >> 3;
    const saved = this.entries && (start < 0 ? NAMES[callee - 1] : [this.anchors.at(start), callee & 7]);
    if (this.entries && node.end)
      this.#save(node.start, this.keyOfFacts(node, key), [changes, kinds, position, saved, whereabouts, shape, slot]);
    return facts;
  }
  #rowOf({ start, end }: Node, key: number): Facts | undefined {
    const place = ((start * 251 + end - start) * 61 + key) >>> 0 || 1;
    const [found, , changes, kinds, position, callee, shape, slot, votes, count] =
      rowAt(this.words, place, start) ?? [];
    if (!found) return;
    return {
      changes,
      kinds: count ? kinds & 0xffff : kinds,
      whereabouts: count && kinds >>> 16,
      shape: votes >= 0.9 * count ? shape : 0,
      slot: slot | 0,
      position: (position | 0) > 0 ? position - 1 : undefined,
      callee: (~callee && callee) || undefined,
    };
  }
}

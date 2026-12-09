"use dough";
// Which part of the heap a name stands for. Names that are written over share their parts with no others.
import * as E from "../index.ts";
import { Code, Op, opAt } from "../index.ts";
import type { Key } from "../index.ts";
import { Heap } from "./graph.ts";
import { Terrain } from "./terrain.ts";

const FIRST_QUIET = Heap.Count - 6;
const parts: Gc<Uint8Array> = new Uint8Array(4096);
const waiting: Gc<int[]> = [];
let quiet = 0;
let written = 0;

const placeOf = (key: Key): int => (typeof key === "number" ? key : E.hashOfName(key) >>> 3) & 4095;
/** Names that are used together are met one after the other. The first variables of scopes go by their numbers. */
const nextWritten = (at: int): int => Heap.Field + (at < FIRST_QUIET - Heap.Field ? at : (written = (written + 1) % (FIRST_QUIET - Heap.Field)));

/** It is not 0, and tells the name from most others. */
export const markOf = (key: Key): i32 => (typeof key === "number" ? key : E.hashOfName(key)) | 1;

export function fieldOf(key: Key): int {
  const at = placeOf(key);
  if (parts[at] === 0) parts[at] = FIRST_QUIET + (quiet = (quiet + 1) % (Heap.Count - FIRST_QUIET));
  return parts[at];
}

export function writtenField(key: Key): int {
  const at = placeOf(key);
  if (parts[at] === 0) parts[at] = nextWritten(at);
  else if (parts[at] >= FIRST_QUIET && !waiting.includes(at)) waiting.push(at);
  return parts[at];
}

export function noteWritten(code: Code, terrain: Terrain): void {
  for (const pc of terrain.starts) {
    const op = opAt(code, pc);
    if (op === Op.SetScoped0 || op === Op.SetScoped) writtenField(code.ops[pc + (op === Op.SetScoped0 ? 1 : 2)]);
    else if (op === Op.SetGlobal) writtenField(code.caches[code.ops[pc + 1]].key);
    else if ((op === Op.SetProp || op === Op.InitProp || op === Op.SetPrivate) && code.caches[code.ops[pc + 2]].own !== E.NO_SHAPE) writtenField(code.caches[code.ops[pc + 2]].key);
  }
}

export const numbering = { edition: 0 };

/** Not while a graph is being made. */
export function renumber(): void {
  if (waiting.length === 0) return;
  for (const at of waiting) parts[at] = nextWritten(at);
  waiting.length = 0;
  numbering.edition++;
}

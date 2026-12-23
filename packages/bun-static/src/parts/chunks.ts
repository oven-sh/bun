// A chunk is a top-level declaration with the statements that follow it. It has a slot, which is a hash of its file and its name.
// By that, a saved profile finds it in another version of the program.

import { lastUpTo } from "../origins";
import { useLasting } from "../scope";

/** A longer chunk has several slots. */
const [SPAN, SLOTS] = [2 ** 20, 2 ** 29];
const NAME = /(?:(?:async )?function\*?|var|let|const|class) ?([\w$]*)/y;
const WRAPPER = / __(?:esm|commonJS)\d*\((?<=([\w$]+) = +\w+\()/;
const FILE = /(?<=\n\/\/ (.*)\n)/y;

/** The bundler numbers the names that collide, and so an edit changes those of other files. */
export const withoutDigits = (text: string) => text.replace(/\d+/g, "");
export function shared(numbers: ArrayLike<number>) {
  const words = new Uint32Array(new SharedArrayBuffer(4 * numbers.length));
  return (words.set(numbers), words);
}

export interface ChunkTables {
  /** Where each chunk starts and the last one ends. */
  cuts: Uint32Array;
  slots: Uint32Array;
  /** An open table of each slot and the position of its span. */
  index: Uint32Array;
}
function placeOf(index: Uint32Array, slot: number) {
  let at = (2 * slot) & (index.length - 1);
  while (index[at] && index[at] !== slot) at = (at + 2) & (index.length - 1);
  return at;
}
/** The path in the bundler's comment, if that is in front of this chunk. */
export function fileStartingAt(source: string, start: number) {
  FILE.lastIndex = start;
  return source[start - 2] !== ";" && FILE.exec(source)?.[1];
}
export function chunksOf(source: string, starts: number[]): ChunkTables {
  const cuts = shared([...starts, source.length]);
  const index = new Uint32Array(new SharedArrayBuffer(16 << (32 - Math.clz32(starts.length + source.length / SPAN))));
  const namesakes = new Map<number, number>();
  let file = 0;
  const slots = starts.map((start, n) => {
    NAME.lastIndex = start;
    const path = fileStartingAt(source, start);
    if (path) file = Bun.hash.crc32(withoutDigits(path));
    const name = (source[start] === "v" && WRAPPER.exec(source.slice(start, cuts[n + 1]))) || NAME.exec(source);
    const hash = Bun.hash.crc32(withoutDigits(name?.[1] ?? ""), file);
    const spans = Math.ceil((cuts[n + 1] - start + 1) / SPAN);
    search: for (let attempt = namesakes.get(hash) ?? 0; ; attempt++) {
      const slot = 1 + (((hash + Math.imul(attempt, 0x9e3779b1)) >>> 0) % SLOTS);
      for (let span = 0; span < spans; span++) if (index[placeOf(index, slot + span)]) continue search;
      for (let span = 0; span < spans; span++) {
        const at = placeOf(index, slot + span);
        [index[at], index[at + 1]] = [slot + span, start + span * SPAN];
      }
      if (attempt) namesakes.set(hash, attempt);
      return slot;
    }
  });
  return { cuts, slots: shared(slots), index };
}

export let chunks: ChunkTables;
let last = 0;
export function useChunks(given: ChunkTables) {
  chunks = given;
  useLasting(position => given.slots[chunkAt(position)] * SPAN + position - given.cuts[last]);
}
export function chunkAt(position: number) {
  const { cuts } = chunks;
  if (cuts[last] <= position && position < cuts[last + 1]) return last;
  return (last = Math.min(lastUpTo(cuts, position), cuts.length - 2));
}
/** -1 if this program has no such slot. */
export function startOf(slot: number) {
  const at = placeOf(chunks.index, slot);
  return chunks.index[at] ? chunks.index[at + 1] : -1;
}

/** Where each part ends. The chunks that have the same unit make up one. */
export function partEnds(size: number, bounds: number[], unitAt: (position: number) => unknown) {
  const [{ cuts }, ends] = [chunks, [] as number[]];
  for (let n = 1; n < cuts.length; n++) {
    const [unit, isFull] = [unitAt(cuts[n]), cuts[n + 1] - (ends.at(-1) ?? 0) > size];
    if (bounds.includes(cuts[n]) || n + 1 === cuts.length || unit !== unitAt(cuts[n - 1]) || (isFull && !unit))
      ends.push(cuts[n]);
  }
  return ends;
}

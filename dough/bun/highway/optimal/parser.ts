"use dough";
// What the translated encoder calls
import { bitOf, check, either, eq, join, load16, load32, permute32, repeat, requires, store, store32, sub, u32x4 } from "dough";
import { all, bitsOfMask, four, lowest, signed32 } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { ALL_PARTS, BIT, COMMITTED, LITERALS, LONG, MATCH_RING, MATCHES, PARTS, Paths, SPOTS, STEP, STEPS, WORK } from "./layout.ts";
import type { Position } from "./layout.ts";
import { addCommand, addLiteral, bitsFor, forgetContexts, guess, resetModel, setPrices, symbolFor } from "./model.ts";
import { find } from "./paths.ts";
import type { Help } from "./paths.ts";
import { pushedIf } from "./steps.ts";

export { hasOptimalTables, Paths, setOptimalConstants } from "./layout.ts";
export { shortDistance, tryFarCopy } from "./paths.ts";
export { forgetContexts };

/** Makes a command. Its symbol, and above 16 bits the context of its distance */
type Push = (inserted: usize, copied: usize, coded: usize, code: usize) => u32;

export function resetPaths(p: Paths): void {
  p.starts.fill(0n, 0, 4 * Math.min(p.searched, MATCH_RING));
  resetModel(p);
  p.longEnds.fill(0);
  p.extraMargin = 0;
}

export function lookAtBlock(p: Paths, mask: u32, start: usize, end: usize, isLast: boolean, isText: boolean): void {
  p.mask = mask;
  p.blockStart = start;
  p.end = end;
  p.isLast = isLast;
  guess(p, p.w, isText);
}

export function setReach(p: Paths, backward: usize, streamOffset: usize, dictionary: usize, hasDictionary: boolean, most: usize): void {
  p.maxBackward = backward;
  p.streamOffset = streamOffset;
  p.dictionarySize = dictionary;
  p.hasDictionary = hasDictionary;
  p.maxDistance = most;
  p.patience = hasDictionary ? 0xffffffff : 12;
}

/** `contexts` are none, those for text, or those for numbers. */
export function startAt(p: Paths, position: usize, isQuick: boolean, contexts: Int<0, 2>, last: [i32, i32, i32, i32]): void {
  for (const i of [0, 1, 2, 3] as const) store32(p.w, COMMITTED + 4 * i, last[i] >>> 0);
  p.enough = isQuick ? 8 : 12;
  p.margin = isQuick ? 6 * BIT : BIT;
  p.w.copyWithin(PARTS, ALL_PARTS + 1024 * contexts, ALL_PARTS + 1024 * contexts + 1024);
  p.w.fill(0, MATCHES + 32 * 63, MATCHES + 32 * 64);
  p.searched = position;
}

/** How many bytes of `data`, which is at `position` in the ring, it covers */
export function findPath(
  d: D,
  p: Paths,
  ring: Uint8Array,
  data: Uint8Array,
  position: usize,
  isFirst: boolean,
  pending: usize,
  help: Help,
): usize {
  const w = p.w;
  check(w.length >= WORK);
  setPrices(d, p, w, data, position);
  store(w, STEPS, four(d, w, COMMITTED));
  find(d, p, w, ring, position, isFirst, pending >>> 0, help);
  const length = p.offset - p.origin;
  p.extraMargin = (p.extraMargin + Math.trunc((p.stepCount * BIT) / length) - Math.trunc(p.extraMargin / 4)) | 0;
  return length;
}

export function lastDistance(p: Paths, i: Int<0, 3>): i32 {
  return load32(p.w, COMMITTED + 4 * i) | 0;
}

let first: Int<0, 2047> = 0;

/** Each step gets the step after it, and where its copy ends. How many there are */
export function turnAround(p: Paths): usize {
  const w = p.w;
  check(w.length >= WORK);
  let next: Int<0, 2047> = 0,
    count: u16 = 0;
  let { cost, length, offset: end } = p;
  while ((cost & STEP) !== 0) {
    const index = cost & STEP;
    const step = STEPS + 32 * index,
      copyEnd = (end - length) >>> 0;
    end = load32(w, step + 24);
    length = load32(w, step + 16);
    cost = signed32(w, step + 20);
    store32(w, step + 16, copyEnd);
    store32(w, step + 20, next);
    next = index;
    count = (count + 1) & 0xffff;
  }
  first = next;
  p.newCommands += count;
  return count;
}

function countLiterals(p: Paths, w: Uint8Array, start: u32, end: u32): void {
  "use inline";
  requires(w.length >= WORK);
  p.newLiterals += end - start;
  const stop = p.base + end;
  for (let at = p.base + start; at < stop; at++) addLiteral(w, load16(w, LITERALS + 2 * (at & (SPOTS - 1))) & 16383);
}

/** Up to `max` bytes. A copy of what was a long copy itself is found late. */
function matchingBefore(p: Paths, ring: Uint8Array, position: Position, distance: u32, max: usize): usize {
  "use cold";
  let count = 0;
  for (let at = position - 1; at >= p.blockStart && count < max && distance <= Math.min(at, p.maxBackward); at--, count++) {
    if (ring[(at & p.mask) >>> 0] !== ring[((at - distance) & p.mask) >>> 0]) break;
  }
  return count;
}

/** The first one, or 32 */
function shortCodeFor(d: D, distance: u32, last: u32x4): Int<0, 63> {
  "use inline";
  const apart = sub(all(d, distance), repeat(d, last));
  const some = permute32(d, apart, join(d, u32x4(0, 1, 2, 3), u32x4(0, 0, 0, 0))),
    more = permute32(d, apart, join(d, u32x4(0, 0, 1, 1), u32x4(1, 1, 1, 1)));
  const near = join(d, u32x4(0, 0, 0, 0), u32x4(0xffffffff, 1, 0xfffffffe, 2)),
    far = join(d, u32x4(0xfffffffd, 3, 0xffffffff, 1), u32x4(0xfffffffe, 2, 0xfffffffd, 3));
  return lowest(bitsOfMask(eq(some, near)) | (bitsOfMask(eq(more, far)) << 8));
}

/** How many literals are left after the last command */
export function commit(d: D, p: Paths, ring: Uint8Array, before: usize, push: Push): usize {
  "use inline";
  const w = p.w;
  check(w.length >= WORK);
  let last = four(d, w, COMMITTED),
    insertStart: u32 = p.origin,
    pending = before;
  for (let next = first; next !== 0; next = load32(w, STEPS + 32 * next + 20) & STEP) {
    const step = STEPS + 32 * next;
    const latest = load32(w, step),
      copyStart = load32(w, step + 24),
      copyEnd = load32(w, step + 16),
      word = load32(w, step + 28);
    countLiterals(p, w, insertStart, copyStart);
    const position: Position = p.base + copyStart;
    let inserted: usize = copyStart - insertStart + pending,
      copied = (copyEnd - copyStart) >>> 0;
    pending = 0;
    if (copied > LONG) {
      const more = matchingBefore(p, ring, position, latest, inserted);
      inserted -= more;
      copied = (copied + more) >>> 0;
    }
    const isWord = word !== 0;
    const distance = either(isWord, (p.maxCopyDistance(position) + 1 + (word >>> 5)) >>> 0, latest);
    const short = shortCodeFor(d, distance, last) + 16 * bitOf(isWord);
    const code = either(short < 16, short, (distance + 15) >>> 0);
    last = pushedIf(d, (bitOf(code !== 0) & bitOf(!isWord)) !== 0, last, distance);
    const made = push(inserted, copied, either(isWord, word & 31, copied), code);
    addCommand(
      p,
      w,
      Math.min(made & 1023, 703),
      (made >>> 16) & 3,
      either(short < 16, short, symbolFor(distance, bitsFor(distance))) & 127,
    );
    insertStart = copyEnd;
  }
  store(w, COMMITTED, last);
  countLiterals(p, w, insertStart, p.offset);
  return pending + p.offset - insertStart;
}

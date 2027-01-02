// The order, the dominators and the likely frequencies of the blocks of a function, as if it never suspended.

import type { IrBlock, IrFunction } from "../ir";

const ROUNDS_OF_LOOP = 6;
const MAX_LOOP_DEPTH = 4;
const ODDS_OF_THROW = 1 / 128;
/** How many of the latest entries of a key are looked at. */
const MAX_PROBES = 48;

function successorsOf(fn: IrFunction, block: IrBlock) {
  const { instrs, succs } = block;
  const last = instrs.at(-1);
  const test = instrs.at(-2);
  const resumed = fn.blocks.at(-1)!.succs;
  if (last?.op === "suspend") return resumed.slice(last.x + 1, last.x + 2);
  if (last?.op === "ret" && instrs.some(instr => instr.op === "frame")) return resumed.slice(1, 2);
  // A constructor asks what it returns even if that is nothing.
  if (last?.op === "br" && test?.op === "is" && test.dst === last.args[0]) {
    const constant = fn.constants[test.args[0]];
    if (constant && constant.x === undefined) return [succs[test.x === "undefined" || test.x === "%nullish" ? 0 : 1]];
  }
  return succs;
}
function throws(block: IrBlock) {
  const op = block.instrs.at(-1)?.op;
  return op === "throw" || op === "unreachable";
}

export class Place {
  /** Its position in reverse postorder, where the blocks of a loop come before what follows the loop. */
  rank = -1;
  next: Place[] = [];
  /** From the highest rank. */
  previous: Place[] = [];
  dominator: Place = this;
  /** How many dominate it, and one of those. By such jumps any of them is reached in logarithmic time. */
  depth = 0;
  jump: Place = this;
  /** The places that it dominates are numbered from "first", and there are "count" of them. */
  first = 0;
  count = 1;
  loops = 0;
  /** That a call of the function gets here. */
  odds = 0;
  /** What has last walked over it. */
  mark = -1;
  block: IrBlock;

  constructor(block: IrBlock) {
    this.block = block;
  }
  dominates(other: Place) {
    return other.first >= this.first && other.first < this.first + this.count;
  }
  /** How often it runs in a call of the function. */
  get weight() {
    return this.odds * ROUNDS_OF_LOOP ** Math.min(this.loops, MAX_LOOP_DEPTH);
  }
}

function ranked(entry: Place, mark: number) {
  const order: Place[] = [];
  const stack = [entry];
  const visited = [0];
  entry.mark = mark;
  while (stack.length) {
    const { next } = stack[stack.length - 1];
    const at = visited[visited.length - 1]++;
    if (at === next.length) {
      order.push(stack.pop()!);
      visited.pop();
    } else if (next[at].mark !== mark) {
      next[at].mark = mark;
      stack.push(next[at]);
      visited.push(0);
    }
  }
  order.reverse().forEach((place, rank) => (place.rank = rank));
  return order;
}

/** Says whether there are any. */
function countLoops(order: Place[]) {
  let hasLoops = false;
  for (const header of order) {
    const pending = header.previous.filter(place => place.rank >= header.rank);
    hasLoops ||= pending.length > 0;
    for (let place; (place = pending.pop());) {
      if (place.mark === header.rank || place.rank < header.rank || place.loops > 4 * MAX_LOOP_DEPTH) continue;
      place.mark = header.rank;
      place.loops++;
      if (place !== header) for (const before of place.previous) pending.push(before);
    }
  }
  return hasLoops;
}

function commonDominator(a: Place, b: Place) {
  if (a.depth < b.depth) [a, b] = [b, a];
  while (a.depth > b.depth) a = a.jump.depth < b.depth ? a.dominator : a.jump;
  while (a !== b) [a, b] = a.jump === b.jump ? [a.dominator, b.dominator] : [a.jump, b.jump];
  return a;
}
function findDominators(order: Place[]) {
  const rest = order.slice(1);
  for (const place of rest) {
    let common: Place | undefined;
    for (const other of place.previous.sort((a, b) => b.rank - a.rank))
      if (other.rank < place.rank) common = common ? commonDominator(common, other) : other;
    const { depth, jump } = (place.dominator = common!);
    place.depth = depth + 1;
    place.jump = depth - jump.depth === jump.depth - jump.jump.depth ? jump.jump : common!;
  }
  for (let n = rest.length; n--;) rest[n].dominator.count += rest[n].count;
  const taken = new Int32Array(order.length);
  for (const place of rest) {
    place.first = place.dominator.first + 1 + taken[place.dominator.rank];
    taken[place.dominator.rank] += place.count;
  }
}

function estimateOdds(order: Place[]) {
  order[0].odds = 1;
  for (const place of order) {
    const odds = (place.odds = Math.min(place.odds, place.dominator.odds));
    const isRare = ({ block }: Place) => block === place.block.handler || throws(block);
    let ways = 0;
    for (const next of place.next) if (!isRare(next) && next.loops >= place.loops) ways++;
    for (const next of place.next) {
      if (next.rank <= place.rank) continue;
      next.odds += isRare(next) ? odds * ODDS_OF_THROW : next.loops < place.loops ? odds : odds / ways;
    }
  }
}

/** Those that can be reached, by rank. */
export function placesOf(fn: IrFunction) {
  const places = fn.blocks.map(block => new Place(block));
  for (const place of places) {
    const { block } = place;
    place.next = successorsOf(fn, block).map(({ id }) => places[id]);
    if (block.handler) place.next.unshift(places[block.handler.id]);
  }
  let order = ranked(places[0], -2);
  for (const place of order) for (const next of place.next) next.previous.push(place);
  if (countLoops(order)) {
    for (const place of order) place.next.sort((a, b) => a.loops - b.loops);
    order = ranked(places[0], -3);
  }
  if (order.length > 1) findDominators(order);
  estimateOdds(order);
  return order;
}

interface Entry<Value> {
  place: Place;
  value: Value;
  earlier: Entry<Value> | undefined;
}
/** A map whose entries hold in the places that theirs dominates. They have to be added by rank. */
export class Scoped<Value> {
  #latest = new Map<number, Entry<Value>>();

  set(key: number, place: Place, value: Value) {
    this.#latest.set(key, { place, value, earlier: this.#latest.get(key) });
  }
  get(key: number, place: Place) {
    let entry = this.#latest.get(key);
    for (let probes = MAX_PROBES; entry && probes--; entry = entry.earlier)
      if (entry.place.dominates(place)) return entry.value;
  }
}

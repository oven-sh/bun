// What the same runs of a profile have needed is laid out together, so that a run touches few pages.

import { lastUpTo } from "../origins";

/** The others count up from what most runs need. */
export const UNUSED = 0xffff;

/** Of the pieces that are cut from code which has run, and are too small or too likely to run for UNUSED. */
export const SPARE = UNUSED - 1;
/** Added to the group of a call on a slow path that no run would have taken. */
export const NOT_TAKEN = UNUSED + 1;
/** Added to that of a call that runs so seldom that its size matters more than a jump. See leads.ts. */
export const SELDOM = 2 * NOT_TAKEN;

/** The order of more would take too long to find, so those with the fewest counters join their like. */
const MAX_GROUPS = 8192;
/** Added to the group and to the place of what has only run for declarations that a build evaluates. */
export const BUILT = MAX_GROUPS;
/** The group and the place behind all that the runs have needed. */
export const FRINGE = BUILT - 1;

function bitsIn(n: number) {
  n -= (n >>> 1) & 0x55555555;
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return Math.imul((n + (n >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

/**
 * Within a group, functions are in the order of their last calls in the longest run. So those that only serve the start are apart,
 * and a round of the main loop goes through memory in one direction. Returns ranks of 16 bits for such times.
 */
export function turnsOf(times: Float64Array) {
  const sorted = times.filter(Boolean).sort();
  return Uint16Array.from(times, time => time && (lastUpTo(sorted, time) * UNUSED) / sorted.length);
}

/** Numbers the sets of runs that have counted something. 0 is the empty one. */
export class Sets {
  #rests = [0];
  #lasts = [-1];
  #nexts = [0];
  /** The runs come in order. */
  with(set: number, run: number) {
    if (this.#lasts[this.#nexts[set]] !== run)
      (this.#rests.push(set), this.#lasts.push(run), (this.#nexts[set] = this.#nexts.push(0) - 1));
    return this.#nexts[set];
  }
  describe(set: number) {
    const found = { bits: new Int32Array((this.#lasts.at(-1)! >> 5) + 1), size: 0, counters: 0, group: 0 };
    for (; set; set = this.#rests[set], found.size++) found.bits[this.#lasts[set] >> 5] |= 1 << this.#lasts[set];
    return found;
  }
}
type Runs = ReturnType<Sets["describe"]>;
/** The index of the one that differs in the fewest runs, less the bonus for each run that it has. */
function mostLike({ bits }: Runs, others: Runs[], bonus: number) {
  let [best, least] = [0, Infinity];
  for (let n = 0; n < others.length; n++) {
    let cost = -bonus * others[n].size;
    for (let at = 0; at < bits.length && cost < least; at++) cost += bitsIn(bits[at] ^ others[n].bits[at]);
    if (cost < least) ((best = n), (least = cost));
  }
  return best;
}

/** Takes a set of runs for each counter. Returns the group of each, and the place and the number of runs of each group. */
export function groupsOf(runs: Uint32Array, numbered: Sets) {
  const known = new Map<number, Runs>();
  for (const set of runs.filter(Boolean)) known.getOrInsertComputed(set, () => numbered.describe(set)).counters++;
  const light = new Set([...known.values()].sort((a, b) => b.counters - a.counters).slice(MAX_GROUPS - 1));
  const sets = [...known.values().filter(set => !light.has(set))].sort((a, b) => b.size - a.size);
  sets.forEach((set, n) => (set.group = n));
  // However many they are, this takes no longer than the order.
  const step = Math.ceil((2 * light.size) / MAX_GROUPS);
  const hosts = sets.filter((_, n) => n % step === 0);
  for (const set of light) set.group = hosts[mostLike(set, hosts, 0)].group;
  const places = new Uint16Array(UNUSED + 1).fill(UNUSED);
  // Next comes the one that is most like the last. Another input is likelier to need what many runs have.
  const left = [...sets];
  for (let place = 0, last = sets[0]; left.length; place++) {
    [last] = left.splice(mostLike(last, left, 1), 1);
    [places[last.group], places[BUILT + last.group]] = [place, BUILT + place];
  }
  return {
    groups: Uint16Array.from(runs, set => (set ? known.get(set)!.group : UNUSED)),
    places,
    runs: Uint8Array.from(places, (place, n) => (place < BUILT ? sets[n].size : 0)),
  };
}

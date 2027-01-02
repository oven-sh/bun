// Most of the code that seldom runs is calls, and the moves in front of them. Such moves are the "lead" of a call. One that many calls
// have is there only once, followed by a jump to the callee. That gets the same registers, stack and return address as without it.
//
// All threads first count the leads that each call could have, and then give it the longest one that is frequent.

import { ALWAYS, MEMORY, type Instruction } from "./machine";
import { MACHINE } from "./split";

const MAX_MOVES = 8;
/** A call that has run takes memory, and another one only takes room in the file. */
export const WEIGHT_IF_USED = 4;
const FREQUENT = +(process.env.BUN_STATIC_FREQUENT_LEAD ?? 64);

/** Each lead has two counters, which others share. */
export const countersFor = (sourceLength: number) =>
  new Uint8Array(new SharedArrayBuffer(2 ** (32 - Math.clz32(sourceLength / 4 + 2 ** 16))));

// Of the call at hand. Where it starts, and then each instruction in front of it.
const starts = new Int32Array(MAX_MOVES + 1);
// Of those that are moves. Addresses and memory vary most, so each has a bit in "variety".
const reads = new Int32Array(MAX_MOVES);
const writes = new Int32Array(MAX_MOVES);
const variety = new Int32Array(MAX_MOVES);
const hashes = new Int32Array(MAX_MOVES);
// Of the leads that it could have. A mask has a bit for each move.
const masks = new Int32Array(4 * MAX_MOVES);
const sizes = new Int32Array(4 * MAX_MOVES);
const keys = new Int32Array(4 * MAX_MOVES);
const recent = new Int32Array(16);
const spelled = Buffer.alloc(16 * MAX_MOVES);

/** Takes how many instructions are in front, and returns the number of leads. What varies may also stay, if the others can pass it. */
function findLeads(code: Buffer, most: number, id: number) {
  let [moves, count, varies] = [0, 0, 0];
  for (let move; moves < most && (move = MACHINE.moveAt(code, starts[moves + 1], starts[moves])); moves++) {
    let hash = 0;
    for (let at = starts[moves + 1]; at < starts[moves]; at++)
      hash = Math.imul((hash ^ (hash >>> 13)) + (code[at] | 0), 0x85ebca6b);
    ((hashes[moves] = hash), (reads[moves] = move.reads), (writes[moves] = move.writes));
    varies |= variety[moves] = +move.isAddress | ((move.reads | move.writes) & MEMORY ? 2 : 0);
  }
  for (let skips = 0; skips < 4; skips++)
    for (
      let n = skips & ~varies ? moves : 0, hash = id | 0, mask = 0, size = 0, read = 0, written = 0;
      n < moves;
      n++
    ) {
      if (skips & variety[n] || writes[n] & (read | written) || reads[n] & written) {
        ((read |= reads[n]), (written |= writes[n]));
        continue;
      }
      hash = Math.imul((hash ^ (hash >>> 15)) + hashes[n], 0x9e3779b1);
      masks[count] = mask |= 1 << n;
      sizes[count] = size += starts[n] - starts[n + 1];
      let first = 0;
      while (masks[first] !== mask) first++;
      if (first === count) keys[count++] = hash;
    }
  return count;
}
const secondKey = (key: number) => Math.imul(key ^ (key >>> 16), 0xc2b2ae35);

export class Leads {
  #shift: number;
  /** By their keys. */
  #spellings = new Map<number, string>();
  constructor(
    private counters: Uint8Array,
    /** Gives a callee the same number in all parts. */
    private idOf: (callee: number) => number,
  ) {
    this.#shift = Math.clz32(counters.length) + 1;
  }
  #raise(key: number, weight: number) {
    for (let old, counter = key >>> this.#shift; (old = this.counters[counter]) < FREQUENT;)
      if (Atomics.compareExchange(this.counters, counter, old, old + weight) === old) return;
  }
  #isFrequent(key: number) {
    return this.counters[key >>> this.#shift] >= FREQUENT;
  }
  /** Takes instructions that end in a direct call. */
  count(code: Buffer, start: number, end: number, callee: number, weight: number) {
    let last = -1;
    while (start < end)
      start = MACHINE.skip(code, (recent[++last & 15] = start)) || (MACHINE.decode(code, start)?.end ?? end + 1);
    if (start > end) return;
    for (let n = 0; n <= MAX_MOVES; n++) starts[n] = recent[(last - n) & 15];
    for (let n = findLeads(code, Math.min(last, MAX_MOVES), this.idOf(callee)); n--;)
      (this.#raise(keys[n], weight), this.#raise(secondKey(keys[n]), weight));
  }
  /** Likewise, and nothing may jump between them. Gives them their "lead" and the "bytes" that are left, and returns the size of the former. */
  take(code: Buffer, isBoundary: Uint8Array, run: Instruction, callee: number) {
    let [last, best, most] = [-1, 0, 0];
    for (let at = run.end; at-- > run.start && last < MAX_MOVES;) if (isBoundary[at]) starts[++last] = at;
    for (let n = findLeads(code, last, this.idOf(callee)); n--;)
      if (sizes[n] >= most && this.#isFrequent(keys[n]) && this.#isFrequent(secondKey(keys[n])))
        most = sizes[(best = n)];
    if (!most) return 0;
    const [bytes, known] = [[] as number[], this.#spellings.get(keys[best]) ?? ""];
    let [at, size, isKnown] = [run.start, 0, known.length === most];
    for (let n = last; n--;) {
      if (!((masks[best] >> n) & 1)) continue;
      while (at < starts[n + 1]) bytes.push(code[at++]);
      for (; at < starts[n]; size++) if ((spelled[size] = code[at++]) !== known.charCodeAt(size)) isKnown = false;
    }
    while (at < run.end) bytes.push(code[at++]);
    ((run.bytes = bytes), (run.lead = known));
    if (!isKnown) this.#spellings.set(keys[best], (run.lead = spelled.toString("latin1", 0, size)));
    return size;
  }
}

/** Of one part. The more its calls weigh, the likelier a run needs it. */
export interface Lead {
  bytes: string;
  callee: number;
  weight: number;
}
/** Those of all parts. */
export class LeadTable<Callee> {
  all: { bytes: string; callee: Callee; weight: number; offset: number }[] = [];
  size = 0;
  #known = new Map<Callee, Map<string, this["all"][0]>>();
  #sizeOfJump = MACHINE.sizeOfJump(ALWAYS, Infinity);
  add({ bytes, weight }: Lead, callee: Callee) {
    const lead = this.#known
      .getOrInsertComputed(callee, () => new Map())
      .getOrInsertComputed(bytes, () => {
        this.size += bytes.length + this.#sizeOfJump;
        return this.all[this.all.push({ bytes, callee, weight: 0, offset: 0 }) - 1];
      });
    return ((lead.weight += weight), lead);
  }
  /** Yields the end and the callee of each jump. */
  *write(code: Buffer, at: number) {
    for (const lead of this.all.sort((a, b) => b.weight - a.weight)) {
      at = (lead.offset = at) + code.write(lead.bytes, at, "latin1") + this.#sizeOfJump;
      MACHINE.writeJump(code, at, this.#sizeOfJump, ALWAYS, 0);
      yield [at, lead.callee] as const;
    }
  }
}

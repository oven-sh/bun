// The profile of the prelude's branches. Most of them run too seldom for the processor to remember them, and it then expects them to fall through.
//
// A branch is known by a hash, so what is said of it may be meant for another. That only affects where the blocks are.

import type { Line } from "../linearize";
import { NO_WORDS, readUnlinked } from "../stale";
import { B } from "./arm64";
import { CALLEE, END, FIXUP, HANDLER, type Piece } from "./assemble";
import { FIRST_PIECE, split } from "./split";

/** Each has two counters. */
export const BRANCHES = 2 ** 18;
const [MAX_WEIGHT, SIDE, SLOT] = [254, 256, 512];

/** For each branch that has run: its slot, the side that it takes less often, and the weight of that. */
export function leaningsOf(counts: Uint32Array) {
  const found: number[] = [];
  for (let slot = 0; slot < BRANCHES; slot++) {
    const [yes, no] = [counts[2 * slot], counts[2 * slot + 1]];
    const weight = Math.min(Math.ceil(8 * Math.log2(1 + Math.min(yes, no))), MAX_WEIGHT);
    if (yes || no) found.push(slot * SLOT + +(no <= yes) * SIDE + weight);
  }
  return found;
}

/** Puts lines on the edges of each branch. */
function onEdges(lines: Line[], hash: number, linesFor: (slot: number, side: number) => Line[] | undefined) {
  let label = 0;
  for (const line of lines)
    if (line[0] === "Block") label = Math.max(label, line[1] as number);
    else if (line[0] === "Branch") hash += 4099;
  const out: Line[] = [];
  for (const line of lines) {
    if ((out.push(line), line[0] !== "Branch")) continue;
    const slot = Math.imul(hash++, 0x9e3779b1) >>> (32 - Math.log2(BRANCHES));
    for (const side of [0, 1]) {
      const [more, to] = [linesFor(slot, side), line[2 + side] as number];
      if (!more) continue;
      line[2 + side] = to < 0 ? -++label : ++label;
      out.push(["Block", label], ...more, ["Jump", Math.abs(to)]);
    }
  }
  return out;
}
/** The counters are at this address, and count in twos like the others. */
export const counting = (lines: Line[], hash: number, address: number) =>
  onEdges(lines, hash, (slot, side) => {
    const [at, two]: Line[] = [
      ["Const", "i", address + 8 * slot + 4 * side],
      ["Const", "w", 2],
    ];
    const count: Line = ["Load", "w", at, 0, 0];
    const sum: Line = ["Add", count, two];
    return [at, two, count, sum, ["Store", sum, at, 0, 0]];
  });

export class Leanings {
  #bySlot = new Int16Array(BRANCHES).fill(-1);
  #weighed = new Set<string>();
  constructor(all: number[]) {
    for (const n of all) this.#bySlot[Math.floor(n / SLOT)] = n % SLOT;
  }
  weigh(name: string, lines: Line[], hash: number): Line[] {
    this.#weighed.add(name);
    const mark = (slot: number, side: number) =>
      this.#bySlot[slot] >> 8 === side ? [["Mark", this.#bySlot[slot] % SIDE]] : undefined;
    return [["Mark", MAX_WEIGHT], ...onEdges(lines, hash, mark)];
  }
  reorder(unlinked: Uint8Array, names: string[], spares: boolean) {
    return splitAll(unlinked, (whole, n) =>
      this.#weighed.has(names[n]) ? split(whole, () => 0, spares ? undefined : new Uint8Array(1)) : [whole],
    );
  }
}
/** Takes and gives what "--assemble --unlinked" does. The ways that no run has taken follow as more procedures, and "spared" has whose they are. */
export function splitAll(unlinked: Uint8Array, piecesOf: (whole: Piece, n: number) => Piece[]) {
  const [functions, pieces, spared] = [readUnlinked(unlinked), [] as Piece[], [] as number[]];
  functions.forEach((f, n) => {
    const own = piecesOf({ group: 0, ...f }, n);
    const numbers = own.map((_, piece) => (piece ? functions.length + spared.push(n) - 1 : n));
    own.forEach((p, piece) => (pieces[numbers[piece]] = withJumpsAsCalls(p, numbers)));
  });
  const out = pieces.flatMap(({ code, alignment, fixups, live = NO_WORDS }, n) => {
    const { saves } = functions[n] ?? functions[spared[n - functions.length]];
    const head = Uint32Array.of(code.length, alignment | (live.length << 8), saves.length / 2, fixups.length / FIXUP);
    return [head, saves, fixups, code, new Uint8Array(-code.length & 3), live];
  });
  return { unlinked: new Uint8Array(Bun.concatArrayBuffers(out)), spared };
}
/** For `linkProcedures`. */
function withJumpsAsCalls(piece: Piece, numbers: number[]) {
  const [{ fixups }, code] = [piece, piece.code as Buffer];
  for (let at = 0; at < fixups.length; at += FIXUP) {
    if (fixups[at + CALLEE] < FIRST_PIECE) continue;
    fixups[at + CALLEE] = numbers[fixups[at + CALLEE] - FIRST_PIECE] + 1;
    fixups[at + HANDLER] = code.readInt32LE(fixups[at + END] - 4);
    code.writeInt32LE(B, fixups[at + END] - 4);
  }
  return piece;
}

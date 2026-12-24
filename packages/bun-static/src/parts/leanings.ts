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

/** Operands are the numbers of lines, so a finished text only takes more at its end, and in place of these. */
export const withRoom = (lines: Line[]) => [0, 1, 2].map((): Line => ["Const", "w", 1]).concat(lines);
const roomIn = (lines: string[]) => lines.indexOf("Const w 1");

/** Puts lines on the edges of each branch. "first" is the number that the first of them gets. */
function onEdges(
  lines: string[],
  hash: number,
  linesFor: (slot: number, side: number, first: number) => string[] | undefined,
) {
  let label = 0;
  const branches: number[] = [];
  lines.forEach((line, n) => {
    if (line.startsWith("Block ")) label = Math.max(label, +line.slice("Block ".length));
    else if (line.startsWith("Branch ")) branches.push(n);
  });
  hash += 4099 * branches.length;
  for (const n of branches) {
    const [slot, words] = [Math.imul(hash++, 0x9e3779b1) >>> (32 - Math.log2(BRANCHES)), lines[n].split(" ")];
    for (const side of [0, 1]) {
      const [more, to] = [linesFor(slot, side, lines.length + 1), +words[2 + side]];
      if (!more) continue;
      words[2 + side] = `${to < 0 ? -++label : ++label}`;
      lines.push(`Block ${label}`, ...more, `Jump ${Math.abs(to)}`);
    }
    lines[n] = words.join(" ");
  }
}
/** Has a procedure set the byte at "mark". The counters are at the other address, and count in twos like the others. */
export function addCounters(lines: string[], hash: number, mark: number, counters: number) {
  const room = roomIn(lines);
  lines.splice(room + 1, 2, `Const i ${mark}`, `Store8 ${room} ${room + 1} 0 0`);
  onEdges(lines, hash, (slot, side, at) => [
    `Const i ${counters + 8 * slot + 4 * side}`,
    "Const w 2",
    `Load w ${at} 0 0`,
    `Add ${at + 2} ${at + 1}`,
    `Store ${at + 3} ${at} 0 0`,
  ]);
}

export class Leanings {
  #bySlot = new Int16Array(BRANCHES).fill(-1);
  #weighed = new Set<string>();
  constructor(all: number[]) {
    for (const n of all) this.#bySlot[Math.floor(n / SLOT)] = n % SLOT;
  }
  weigh(name: string, lines: string[], hash: number) {
    this.#weighed.add(name);
    const mark = (slot: number, side: number) =>
      this.#bySlot[slot] >> 8 === side ? [`Mark ${this.#bySlot[slot] % SIDE}`] : undefined;
    lines.splice(roomIn(lines), 1, `Mark ${MAX_WEIGHT}`);
    onEdges(lines, hash, mark);
  }
  /** Takes and gives what "--assemble --unlinked" does. The ways that no run has taken follow as more procedures, and "spared" has whose they are. */
  reorder(unlinked: Uint8Array, names: string[], spares: boolean) {
    const [functions, pieces, spared] = [readUnlinked(unlinked), [] as Piece[], [] as number[]];
    names.forEach((name, n) => {
      const whole = { group: 0, ...functions[n] };
      const own = this.#weighed.has(name) ? split(whole, () => 0, spares ? undefined : new Uint8Array(1)) : [whole];
      const numbers = own.map((_, piece) => (piece ? names.length + spared.push(n) - 1 : n));
      own.forEach((p, piece) => (pieces[numbers[piece]] = withJumpsAsCalls(p, numbers)));
    });
    const out = pieces.flatMap(({ code, alignment, fixups, live = NO_WORDS }, n) => {
      const { saves } = functions[n] ?? functions[spared[n - names.length]];
      const head = Uint32Array.of(code.length, alignment | (live.length << 8), saves.length / 2, fixups.length / FIXUP);
      return [head, saves, fixups, code, new Uint8Array(-code.length & 3), live];
    });
    return { unlinked: new Uint8Array(Bun.concatArrayBuffers(out)), spared };
  }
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

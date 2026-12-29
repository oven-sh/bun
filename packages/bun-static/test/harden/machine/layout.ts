// Takes functions from the back end through the real splitting, leads, notes and islands, with a random profile, and checks the result.

import { linkProcedures } from "../../../src/frames";
import { B, BL } from "../../../src/parts/arm64";
import * as A from "../../../src/parts/assemble";
import { BUILT, NOT_TAKEN, SELDOM, UNUSED } from "../../../src/parts/groups";
import { Island } from "../../../src/parts/island";
import { Leads, LeadTable } from "../../../src/parts/leads";
import { Leanings, splitAll } from "../../../src/parts/leanings";
import { checkLinked, originalsOf } from "../../../src/parts/linked";
import { FIRST_FUNCTION } from "../../../src/parts/outline";
import { FIRST_PIECE, MACHINE, split } from "../../../src/parts/split";
import { RUNTIME } from "../../../src/runtime";
import { times, type Dice } from "./dice";

const RUNS = new Uint8Array(UNUSED + 1);
RUNS.set([40, 35, 20, 9, 4, 1]);
const GROUPS = [0, 1, 2, 3, 4, 5, BUILT, BUILT + 2, UNUSED];
const MARKS = Uint8Array.from({ length: 4093 }, (_, n) => [0, 2, 1, 1, 1, 1][Bun.hash.crc32(`${n}`) % 6]);
const coverageOf = ({ oneIn, below }: Dice) => ({ marks: MARKS, records: oneIn(3), name: below(2 ** 30) });

/** Takes whether each note may throw. */
export function procedureOf(dice: Dice, name: string, throws: boolean[], hasSpans: boolean): A.Procedure {
  const { pick, oneIn, size, favor } = dice;
  const [groups, seldom, steady] = [favor(GROUPS), pick([1, 2, 1000]), pick([1, 2, 5])];
  let [group, from] = [0, 0];
  const calls = Uint32Array.from(throws, may => {
    if (oneIn(steady)) group = pick(groups) + NOT_TAKEN * +oneIn(5);
    return 2 * (group + SELDOM * +oneIn(seldom)) + +may;
  });
  const spans = Uint32Array.from(throws.flatMap(() => [(from = size(1e8)), from + size(1000), size(255)]));
  return {
    name: name + pick(["", "", "\xe9", "\u3042", " ".repeat(70)]),
    hasTrap: oneIn(8),
    group: pick([0, 0, 1, pick(GROUPS)]),
    coverage: oneIn(3) ? coverageOf(dice) : undefined,
    calls,
    spans: hasSpans ? spans : undefined,
    frames: new Uint32Array(throws.length + 1),
  };
}

/** As the linker of parts does. Callees count from FIRST_FUNCTION. */
export function linkParts(dice: Dice, functions: A.Translated) {
  const shared = dice.oneIn(5) ? undefined : new Leads(new Uint8Array(2 ** (6 + dice.below(12))), id => id);
  if (shared) A.countLeads(functions, shared);
  const done = A.assemble(functions, dice.oneIn(20) ? undefined : RUNS, shared);
  const count = done.pieces.length / A.COLUMNS - 1;
  const column = (n: number, which: number) => done.pieces[n * A.COLUMNS + which];
  const [order, starts, table] = [dice.shuffled(times(count, n => n)), new Uint32Array(count), new LeadTable<number>()];
  const leads = done.leads.map(lead => table.add(lead, lead.callee));
  let size = 16;
  for (const n of order) {
    starts[n] = Math.ceil(size / column(n, A.ALIGNMENT)) * column(n, A.ALIGNMENT);
    size = starts[n] + column(n + 1, A.CODE) - column(n, A.CODE);
  }
  const jumps = () => done.calls.filter(word => word >= FIRST_PIECE).length + table.all.length;
  const island = new Island(starts, 16, size, table.size, jumps);
  const code = Buffer.alloc(size + island.size + table.size + 16);
  const entries = [...starts.filter((_, n) => !column(n, A.PIECE))];
  const targetOf = (callee: number) => entries[callee - FIRST_FUNCTION];
  const connect = (end: number, target: number, op: number) =>
    code.writeInt32LE(process.arch === "x64" ? target - end : op | island.route(code, end - 4, target), end - 4);
  for (const [end, callee] of table.write(code, size + island.size)) connect(end, targetOf(callee), B);
  for (const n of order) {
    code.set(done.code.subarray(column(n, A.CODE), column(n + 1, A.CODE)), starts[n]);
    for (let at = column(n, A.CALLS); at < column(n + 1, A.CALLS); at += 2) {
      const [end, callee] = [starts[n] + done.calls[at], done.calls[at + 1]];
      if (callee < FIRST_PIECE) connect(end, leads[done.leadOfCall[at / 2] - 1]?.offset ?? targetOf(callee), BL);
      else connect(end, starts[n - column(n, A.PIECE) + callee - FIRST_PIECE] + code.readInt32LE(end - 4), B);
    }
  }
  const index = order.map(n => RUNTIME.CODE + starts[n]).concat(order.map(n => 8 * count + column(n, A.NOTES)));
  const notes = Buffer.concat([new Uint8Array(Uint32Array.from(index).buffer), done.notes]);
  const met = checkLinked(
    code,
    functions.map(([{ name, calls }, saves, whole], n) => ({
      ...whole,
      name,
      calls,
      saves,
      entry: entries[n],
      targetOf,
    })),
    { bytes: notes, count, base: RUNTIME.CODE },
  );
  return { code, notes, entries, met: { ...met, pieces: count } };
}

/** As for the prelude. Callees count from 1. */
export function linkInferred(dice: Dice, functions: A.Translated) {
  const chunks = functions.flatMap(([, saves, { code, alignment, fixups }]) => [
    Uint32Array.of(code.length, alignment, saves.length / 2, fixups.length / A.FIXUP),
    ...[saves, fixups, code, new Uint8Array(-code.length & 3)],
  ]);
  const [original, leanings] = [new Uint8Array(Bun.concatArrayBuffers(chunks)), new Leanings([])];
  const names = functions.map(([p]) => p.name);
  for (const name of names) if (!dice.oneIn(8)) leanings.weigh(name, [], 0);
  const { unlinked, spared } = dice.oneIn(3)
    ? splitAll(original, whole => split(whole, () => 0, undefined, MACHINE, undefined, coverageOf(dice)))
    : leanings.reorder(original, names, !dice.oneIn(4));
  const order = dice.shuffled(times(names.length + spared.length, n => n));
  const { code, starts } = linkProcedures([unlinked], order, () => {});
  const met = checkLinked(code, originalsOf(original, names, starts, RUNTIME.CODE));
  const entries = starts.map(address => address - RUNTIME.CODE);
  return { code, notes: Buffer.alloc(8), entries, met: { ...met, pieces: order.length } };
}

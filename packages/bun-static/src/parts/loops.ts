// Loops that count through an array or a string. How long they run depends on the input, so a profile says little about them.

import type { Reg } from "../lower";
import type { RegInstr } from "../ssa";
import { INT, INTEGER, NUMBER, within, type Block, type Flow } from "./flow";

/** A loop whose counters stay integers if they start as such, which nothing shows. */
export interface Scan {
  /** In order, from the head on. */
  blocks: Block[];
  counters: Reg[];
  /** What the registers then have. */
  types: Uint16Array;
}
const [MAX_BLOCKS, MAX_TIGHT] = [80, 16];
export const readsCode = (i: RegInstr) =>
  i.op === "call" && /^(charCode|codePoint)At$/.test(i.node.callee?.property?.name);
const FREE = new Set("mov const jmp br not tonumber nonnull".split(" "));
const OF_NUMBERS = new Set("binary seq lt le gt ge".split(" "));
const CHEAP = new Set([
  ...FREE,
  ...OF_NUMBERS,
  ..."get set load lazy is field put inner extent elements row rows next_row has_row".split(" "),
]);
const isCheap = (i: RegInstr) => CHEAP.has(i.op) || readsCode(i);

export function blocksOf(head: Block, most = MAX_BLOCKS) {
  const blocks = new Set([head, ...head.preds.filter(b => b.id >= head.id)]);
  for (const b of blocks)
    for (const from of b === head ? [] : b.preds) if (from.id < head.id || blocks.add(from).size > most) return;
  return [...blocks].sort((a, b) => a.id - b.id);
}
/** Whether an element is compared with a number or a character. */
function tellsCodes({ constants }: Flow, instrs: RegInstr[], reads: RegInstr[]) {
  const elements = new Set(reads.map(i => i.dst));
  const isCode = (x: unknown) => typeof x === "number" || (typeof x === "string" && x.length === 1);
  for (const { op, args, dst } of instrs) if (op === "mov" && elements.has(args[0])) elements.add(dst);
  return instrs.some(
    ({ op, args }) => OF_NUMBERS.has(op) && args.some(r => elements.has(r)) && args.some(r => isCode(constants[r]?.x)),
  );
}

/** Sets "isTight" and "scan" in the blocks of a loop. Inner loops come first. */
export function markLoop(flow: Flow, head: Block, suspensions: Set<Block>) {
  const blocks = blocksOf(head);
  if (!blocks || blocks.some(b => suspensions.has(b))) return;
  const instrs = blocks.flatMap(b => b.instrs);
  const indexOf = (i: RegInstr) =>
    i.op === "get" || i.op === "set" ? i.args[1] : readsCode(i) ? i.args[2] : undefined;
  const accesses = instrs.filter(i => indexOf(i) !== undefined && flow.types[indexOf(i)!] & NUMBER);
  if (!accesses.length) return;
  const [indices, sets] = [new Set(accesses.map(i => indexOf(i)!)), Map.groupBy(instrs, i => i.dst)];
  for (const r of indices)
    for (const { op, args } of sets.get(r) ?? [])
      if (op === "mov" || op === "tonumber" || op === "binary") for (const from of args) indices.add(from);
  const isLocal = (r: Reg) => sets.get(r)!.length === flow.sets[r];
  const isStep = (i: RegInstr) => i.op === "mov" && sets.get(i.args[0])?.every(i => i.op === "binary");
  let counters = [...indices].filter(r => sets.get(r)?.some(isStep) && !isLocal(r));
  if (!counters.length) return;

  const work = instrs.filter(i => !FREE.has(i.op));
  if (!(work.length <= MAX_TIGHT && work.every(isCheap)) && !tellsCodes(flow, instrs, accesses)) return;
  // Behind a call, fast paths make little difference.
  for (const b of blocks) b.isTight ||= (b === head || b.preds.some(from => from.isTight)) && b.instrs.every(isCheap);

  if (blocks.some(b => b.scan)) return;
  let { types } = flow;
  counters = counters.filter(r => !within(types[r], INTEGER) && !flow.slots.has(r));
  for (let count = 0; count !== (count = counters.length) && count;) {
    types = flow.types.slice();
    for (const r of sets.keys()) if (isLocal(r)) types[r] = 0;
    for (const r of counters) types[r] = INT;
    flow.assuming(types, () => flow.inferTypes(blocks));
    counters = counters.filter(r => within(types[r], INTEGER));
  }
  const scan = { blocks, counters, types };
  if (counters.length && head.isTight) for (const b of blocks) b.scan = scan;
}

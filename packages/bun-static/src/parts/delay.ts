// Moves the making of a closure, a cell, a literal or an empty table down to the last block that all its uses come after. The other ways make none.
//
// Nothing can see an object before its first use, and making one has no effect. Its operands stay the same, since each is set in
// one place, which comes before the old one on every way. And it is not made twice, since it does not go into a loop.

import type { RegInstr } from "../ssa";
import type { Block } from "./flow";

/** An operand stays alive until the object is made. For one object, and for all that move in a function. */
const [MAX_OPERANDS, MAX_MOVED_OPERANDS] = [8, 64];
/** For each block and instruction of the function, so that the work is linear. */
const STEPS = 16;

const isTable = ({ op, x }: RegInstr) => op === "const" && (x?.name === "pMap" || x?.name === "pSet");
const isBare = ({ op, x, args }: RegInstr) => op === "new" && args.length === 2 && !x.hasTarget && !x.spread;
const isMaker = ({ op, x, args }: RegInstr) =>
  args.length <= MAX_OPERANDS &&
  (op === "closure" ||
    (op === "array" && !x) ||
    (op === "runtime" && x === "cell") ||
    (op === "object" && x.keys.every((key: unknown) => typeof key === "string")));

/** The blocks are in reverse postorder. Registers below "first" are also set from outside. */
export function delayMakers(blocks: Block[], suspensions: Set<Block>, first: number, registers: number) {
  if (blocks.length < 3 || !blocks.some(b => b.succs.length && b.instrs.some(i => isMaker(i) || isBare(i)))) return;
  let steps = blocks.reduce((sum, b) => sum + STEPS * (b.instrs.length + 1), 0);

  // The last block that has run to its end on every way to each, or -1. A handler does not see what its block has set.
  const above = new Int32Array(blocks.length);
  const common = (a: number, b: number) => {
    while (a !== b) {
      if (steps-- < 0) return -1;
      a > b ? (a = above[a]) : (b = above[b]);
    }
    return a;
  };
  for (const b of blocks) {
    let found: number | undefined;
    for (const p of b.preds) {
      const from = p.handler === b ? above[p.id] : p.id;
      if (p.id < b.id) found = found === undefined ? from : common(found, from);
    }
    above[b.id] = found ?? -1;
  }
  // The head of the innermost loop around each.
  const heads = new Int32Array(blocks.length).fill(-1);
  // The body of a loop may have higher numbers than what follows it, so its head stands for its suspensions.
  const barriers = new Set(suspensions);
  for (const head of blocks) {
    const pending = head.preds.filter(p => p.id >= head.id);
    if (pending.length) heads[head.id] = head.id;
    for (const b of pending) {
      // With a second entrance to a loop, "above" would be wrong.
      if (b.id < head.id || steps-- < 0) return;
      if (suspensions.has(b)) barriers.add(head);
      if (heads[b.id] !== head.id) ((heads[b.id] = head.id), b.preds.forEach(p => pending.push(p)));
    }
  }

  const [UNSET, MANY] = [-2, -1];
  const [setIn, usedBelow] = [0, 1].map(() => new Int32Array(registers).fill(UNSET));
  const [isMade, tables] = [new Uint8Array(registers), new Set<number>()];
  setIn.fill(MANY, 0, first);
  for (const b of blocks)
    for (const i of b.instrs) {
      // What may be used before it is set is like a variable.
      for (const r of i.args) if (setIn[r] === UNSET) setIn[r] = MANY;
      setIn[i.dst] = setIn[i.dst] === UNSET ? b.id : MANY;
      if (isTable(i)) tables.add(i.dst);
      if (isMaker(i) || (isBare(i) && tables.has(i.args[0])) || (i.op === "mov" && isMade[i.args[0]]))
        isMade[i.dst] = 1;
    }
  const takes = (to: Block, from: Block) => to.handler === from.handler && to.instrs[0].op !== "catch";
  // No object passes a suspension, where a coroutine would have to save all the operands.
  let [barrier, operands] = [blocks.length, MAX_MOVED_OPERANDS];
  function placeOf({ dst, args }: RegInstr, here: number) {
    if (setIn[dst] !== here || usedBelow[dst] <= here || args.length > operands) return here;
    if (!args.every(r => setIn[r] >= 0 && common(setIn[r], here) === setIn[r])) return here;
    let [place, at] = [here, usedBelow[dst]];
    for (; at > here && steps-- > 0; at = above[at])
      if (place === here && at < barrier && heads[at] <= here && takes(blocks[at], blocks[here])) place = at;
    return at === here ? place : here;
  }
  const arrivals = new Map<Block, RegInstr[]>();
  for (const b of blocks.toReversed()) {
    let moved: Set<RegInstr> | undefined;
    if (suspensions.has(b)) barrier = b.id;
    for (let n = b.instrs.length; n--;) {
      const i = b.instrs[n];
      const place = isMade[i.dst] ? placeOf(i, b.id) : b.id;
      if (place !== b.id) {
        arrivals.getOrInsert(blocks[place], []).push(i);
        (moved ??= new Set()).add(i);
        operands -= i.args.length;
      }
      for (const r of i.args)
        if (isMade[r]) usedBelow[r] = usedBelow[r] === UNSET ? place : common(usedBelow[r], place);
    }
    if (barriers.has(b)) barrier = b.id;
    if (moved) b.instrs = b.instrs.filter(i => !moved.has(i));
  }
  for (const [b, all] of arrivals) b.instrs = all.reverse().concat(b.instrs);
}

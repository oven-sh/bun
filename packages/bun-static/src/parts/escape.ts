// Literals that need no allocation, because nothing keeps, changes or compares them. This looks into short functions that get one.

import type { Reg } from "../lower";
import type { RegInstr } from "../ssa";
import type { Block, Flow } from "./flow";
import { WALKS } from "./sealed";

/** Whether an instruction can do with it as its operand `n`. */
export type Use = (i: RegInstr, n: number, flow: Flow) => boolean;
const MAX_DEPTH = 3;

const keyOf = (read: RegInstr, flow: Flow) => flow.constants[read.args[1]]?.x;
const isTest: Use = ({ op, args }, n, flow) =>
  /^(br|not|is|nonnull)$/.test(op) || (op === "seq" && flow.constants[args[1 - n]]?.op === "const");

export const calls: Use = (i, n) => i.op === "call" && !n && !i.x.spread && !i.x.isCounted;
/** This and the next need sealed built-ins. */
export const readsObject: Use = ({ op, x }, n) =>
  (op === "get" && !n) || (op === "runtime" && x === "spread" && n === 1);
export const readsList = readsOnly("length", "includes", "indexOf", "join");
export const readsEmptyList = readsOnly("length", "includes", "indexOf", "join", "reduce", "at", ...WALKS);
function readsOnly(...keys: string[]): Use {
  const isRead = (i: RegInstr, flow: Flow) => i.op === "get" && keys.includes(keyOf(i, flow));
  return (i, n, flow) =>
    i.op === "runtime"
      ? i.x === "iterate" || (i.x === "append" && n === 1)
      : i.op === "call"
        ? n === 1 && flow.usersOf(i.args[1]).some(read => read.dst === i.args[0] && isRead(read, flow))
        : !n && isRead(i, flow);
}

/** Whether the function goes on to return the result, and does nothing else. */
export function isReturnedAtOnce(block: Block, made: RegInstr) {
  for (let [r, n, jumps] = [made.dst, block.instrs.indexOf(made) + 1, 0]; jumps < 8; n++) {
    const { op, args, dst } = block.instrs[n];
    if (op === "jmp") [block, n, jumps] = [block.succs[0], -1, jumps + 1];
    else if (op === "mov" && args[0] === r) r = dst;
    else return op === "ret" && args[0] === r;
  }
  return false;
}

/** `mayReturn` answers the same question for the caller of an inlined function. */
export function isOnlyUsed(
  flow: Flow,
  first: Reg,
  use: Use,
  other: (id: number) => Flow | undefined,
  mayReturn?: (use: Use) => boolean,
  depth = 0,
): boolean {
  function isBorrowed({ op, x }: RegInstr, n: number) {
    const callee: Flow | false | undefined =
      op === "call" && x.known && !x.spread && n >= 2 && depth < MAX_DEPTH && other(x.known.id);
    if (!callee) return false;
    const keeps = (i: RegInstr) =>
      /^(rest|many|count)$/.test(i.op) ||
      (((i.op === "argument" && i.x === n - 2) || (i.op === "param" && i.x === n)) &&
        !isOnlyUsed(callee, i.dst, use, other, undefined, depth + 1));
    return !callee.blocks.some(b => b.instrs.some(keeps));
  }
  const copies = new Set([first]);
  for (const r of copies) {
    // A closure is on the stack, in a place that the next round of a loop takes again.
    if (use === calls && (flow.slots.has(r) || (!depth && flow.sets[r] > 1))) return false;
    for (const i of flow.usersOf(r))
      if (i.op === "mov" || (i.op === "cast" && use === readsObject)) copies.add(i.dst);
      else if (i.op === "ret" && mayReturn?.(use)) continue;
      else if (i.args.some((a, n) => a === r && !use(i, n, flow) && !isTest(i, n, flow) && !isBorrowed(i, n)))
        return false;
  }
  return true;
}

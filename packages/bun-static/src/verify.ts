// For BUN_STATIC_VERIFY. The back end accepts a read of a variable that has no value yet, and gives it whatever a register holds.

import { NO, wordsOf, YES, type Node } from "./lir";

/** Every bit is set in the state of code that nothing leads to. */
const UNREACHED = -1n;

/** The variables that some path through `body` reads before it has set them. */
export function unsetReads(body: Node): Node[] {
  const [bits, labels, unset] = [new Map<Node, bigint>(), new Map<string, bigint>(), new Set<Node>()];
  const bitOf = (v: Node) => bits.getOrInsertComputed(v, () => 1n << BigInt(bits.size));
  let changed = true;
  function branch(n: Node, state: bigint): [yes: bigint, no: bigint] {
    if (n.op === "likely" || n.op === "unlikely") return branch(n.args[0], state);
    if (n.op === "let") return branch(n.args[2], walk(n.args[1], state));
    if (n.op !== "if") return [n === NO ? UNREACHED : (state = walk(n, state)), n === YES ? UNREACHED : state];
    const [a, b] = branch(n.args[0], state).map((side, at) => branch(n.args[at + 1], side));
    return [a[0] & b[0], a[1] & b[1]];
  }
  const all = (nodes: Node[], state: bigint) => nodes.reduce((before, n) => walk(n, before), state);
  function walk(n: Node, state: bigint): bigint {
    const [first, ...rest] = n.args;
    switch (n.op) {
      case "variable":
        return (state & bitOf(n) || unset.add(n), state);
      case "set":
      case "call":
        return wordsOf(first).reduce((after, v) => after | bitOf(v), all(rest, state));
      case "if":
        return branch(first, state).reduce((after, side, at) => after & walk(rest[at], side), UNREACHED);
      case "switch":
        state = walk(first, state);
        return rest.reduce((after, arm) => after & walk(arm, state), UNREACHED);
      case "loop": {
        const [inside, after] = branch(first, state);
        return (walk(rest[0], inside), after);
      }
      case "label":
        return state & (labels.get(n.x) ?? UNREACHED);
      case "goto": {
        const before = labels.get(n.x) ?? UNREACHED;
        changed ||= before !== (before & state);
        return (labels.set(n.x, before & state), UNREACHED);
      }
      case "oops":
      case "return":
        return (all(n.args, state), UNREACHED);
    }
    return all(n.args, state);
  }
  while (changed) ((changed = false), walk(body, 0n));
  return [...unset];
}

// How often each frame is likely to run, by the calls that lead to it. It is only good for putting functions in a rough order.

import { CallWord, type Solver } from "./solve";
import { CERTAIN } from "./steps";

/** Exponents, since a chain of calls is far less extreme than the product of its loops and its conditions. */
const [OF_CALLER, OF_CONDITIONS, OF_CALLEES] = [0.85, 0.25, 0.5];
const MAX_CALLS = 1e7;
/** The calls are in the order in which they were found, so later passes are only for those that go back. */
const PASSES = 4;

/** By frame. */
export function frequenciesOf({ calls, frames, graph }: Solver) {
  const { words } = calls;
  const count = (calls.end - 1) / CallWord.Count;
  const factors = new Float32Array(count).map((_, call) => {
    const at = 1 + call * CallWord.Count;
    const weight = words[at + CallWord.Weight] / CERTAIN;
    return Math.max(weight, weight ** OF_CONDITIONS) / graph.sizeOf(words[at + CallWord.Callees]) ** OF_CALLEES;
  });
  const frequencies = new Float32Array(frames.end);
  const passed = new Float32Array(count);
  frequencies[0] = 1;
  for (let pass = 0; pass < PASSES; pass++)
    for (let call = 0, at = 1; call < count; call++, at += CallWord.Count) {
      const times = Math.min(frequencies[words[at + CallWord.Caller]], MAX_CALLS) ** OF_CALLER * factors[call];
      frequencies[words[at + CallWord.Callee]] += Math.max(0, times - passed[call]);
      passed[call] = times;
    }
  return frequencies;
}

"use dough";
// The samples of arrays are as long as it takes to hold one of each.
import { Code, JSArray, LENGTHS, Op, opAt, placeOfLength, SPARE, VARIES } from "./index.ts";
import { terrainOf, writesFirst } from "./foresee-forms.ts";
import { Samples, traitsOf } from "./foresee-samples.ts";

/** By position, as `lengthMet` says it. */
const lengths = new Map<Code, Gc<Map<int, int>>>();

export function noteLengthOf(code: Code, pc: int, lists: Samples): void {
  if (!lengths.has(code)) lengths.set(code, new Map<int, int>());
  const all = lengths.get(code)!;
  if (lists.isUnknown || lists.isFull) all.set(pc, VARIES);
  for (const v of lists.values) {
    if (v == null) continue;
    const c = traitsOf(v).contents();
    const met = v instanceof JSArray && !c.grows && c.length >= 0 && c.length <= SPARE ? c.length + 1 : VARIES;
    all.set(pc, (all.get(pc) ?? met) === met ? met : VARIES);
  }
}

/** Of the list that is put together in `r` before the `i`th instruction. */
function lengthOfList(code: Code, i: int, r: int): int {
  let met = 1;
  for (let k = i - 1; k >= 0 && terrainOf(code).isTarget[code.starts[k + 1]] === 0; k--) {
    const pc = code.starts[k];
    const op = opAt(code, pc);
    if (code.ops[pc + 1] !== r) continue;
    if (op === Op.NewArray) return met + code.ops[pc + 3] <= SPARE + 1 ? met + code.ops[pc + 3] : VARIES;
    if (op === Op.ArrayPush) met++;
    else if (op === Op.ArraySpread) met += (lengths.get(code)!.get(pc) ?? VARIES) - 1;
    else if (writesFirst(op) || op === Op.ArrayHole) break;
  }
  return VARIES;
}

export function settleLengths(): void {
  for (const [code, all] of lengths) {
    for (let i = 0; i < code.starts.length; i++) {
      const pc = code.starts[i];
      const op = opAt(code, pc);
      const met = op === Op.CallSpread ? lengthOfList(code, i, code.ops[pc + 4]) : (all.get(pc) ?? 0);
      if (met !== 0 && code.observed!.callees[pc + placeOfLength(op)] > LENGTHS) code.observed!.callees[pc + placeOfLength(op)] = LENGTHS + met;
    }
  }
}

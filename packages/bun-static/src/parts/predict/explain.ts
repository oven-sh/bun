// For BUN_STATIC_PREDICTIONS: the predictions of some functions, as a line of JSON for each.

import { heatOf, KINDS, originOf, predictionOf } from ".";
import { functionOf } from "../ir";

const nameOf = (target: number | string) => (typeof target === "string" ? target : functionOf(target)?.name);
const namesOfKinds = (kinds: number) =>
  Object.entries(KINDS)
    .flatMap(([name, kind]) => (kinds & kind ? name : []))
    .join("|");
const rounded = (odds: number) => +odds.toPrecision(2);

function describeOrigin(number: number) {
  const { kind, fn, name, keys } = originOf(number);
  const likely = keys.map(([key, odds]) => (odds > 0.5 ? key : key + "?"));
  return kind === "builtin" ? name : `${kind === "literal" || kind === "other" ? "" : nameOf(fn)}{${likely}}`;
}

export function explainPredictions(ids: Int32Array, pattern: string) {
  const matcher = new RegExp(pattern);
  return [...ids].flatMap(id => {
    const { name, blocks, constants } = functionOf(id)!;
    if (!matcher.test(name)) return [];
    const instrs = blocks
      .flatMap(block => block.instrs)
      .flatMap(({ op, args, index }) => {
        const prediction = predictionOf(id, index);
        if (!prediction) return [];
        const key = constants[args[1]]?.x;
        return {
          op,
          key: typeof key === "string" ? key : undefined,
          ...prediction,
          result: namesOfKinds(prediction.result),
          operands: prediction.operands.map(namesOfKinds),
          receivers: prediction.receivers.map(([origin, share]) => [describeOrigin(origin), rounded(share)]),
          targets: prediction.targets.map(([target, share]) => [nameOf(target), rounded(share)]),
        };
      });
    return JSON.stringify({ name, ...heatOf(id), instrs });
  });
}

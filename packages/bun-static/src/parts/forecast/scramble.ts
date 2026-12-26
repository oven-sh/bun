// For BUN_STATIC_SCRAMBLE=<seed>:<one in so many>. This falsifies predictions, which must not change what a program does.

import { SHORTCUTS } from "../../runtime";
import { functionOf } from "../ir";
import { KINDS, predictionOf as truePredictionOf, type Prediction } from "../predict";

const [SEED, RARITY = 1] = process.env.BUN_STATIC_SCRAMBLE?.split(":") ?? [];

/** What the function and the one around it have to do with. That is likelier to pass a check than anything else. */
const surroundings = new Map<number, ReturnType<typeof surroundingsOf>>();
function surroundingsOf(id: number) {
  const codes = [functionOf(id)!, functionOf(functionOf(id)!.parent) ?? []].flat();
  const all = codes.flatMap(({ id, blocks }) =>
    blocks.flatMap(b => b.instrs.flatMap(i => truePredictionOf(id, i.index) ?? [])),
  );
  const links = codes.flatMap(code => code.constants.flatMap(i => (i?.x?.name?.[0] === "f" ? +i.x.name.slice(1) : [])));
  return {
    receivers: [...new Set(all.flatMap(p => p.receivers.map(([origin]) => origin)))],
    targets: [...codes.map(code => code.id), ...links, ...new Set(all.flatMap(p => p.targets.map(([id]) => id)))],
  };
}

function scrambled(id: number, index: number): Prediction | undefined {
  let rolls = 0;
  const below = (n: number) => Bun.hash.xxHash32([SEED, id, index, rolls++].join()) % n;
  const pick = <T>(all: readonly T[]) => all[below(all.length)];
  const some = <T>(all: T[], length = all.length && pick([0, 1, 1, 1, 2, 3])) =>
    Array.from({ length }, () => [pick(all), 1 / length] as [T, number]);
  const kinds = () => some(Object.values(KINDS)).reduce((all, [bit]) => all | bit, 0);

  const truth = truePredictionOf(id, index);
  if (below(+RARITY)) return truth;
  const { receivers, targets } = surroundings.getOrInsertComputed(id, surroundingsOf);
  const lies: Prediction = {
    result: kinds(),
    operands: [kinds(), kinds(), kinds()],
    receivers: some(receivers),
    manyReceivers: !below(8),
    unknownReceivers: false,
    targets: some(below(4) ? targets : [...SHORTCUTS.keys()]),
    where: pick(["own", "own", "inherited", "absent", "getter"]),
  };
  // Half of the truth goes further.
  return { ...lies, ...Object.fromEntries(Object.entries(truth ?? {}).filter(([key]) => !(key in lies) || below(2))) };
}

export const predictionOf = SEED ? scrambled : truePredictionOf;

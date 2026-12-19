// For BUN_STATIC_LIES=<seed>:<one in so many>:<pattern>. This falsifies facts in the functions whose names match.
// A build without trust then has to stay right, or to end at a guard. See test/harden/lies.ts.

import { MAY, typeOfMay, UNKNOWN, type Fact, type Known } from "./facts";
import { IS_SYSTEM, type IrFunction } from "./ir";

export const [LIES, RARITY, NAMES] = process.env.BUN_STATIC_LIES?.split(":") ?? [];

export function liarFor({ id, name, flags, blocks, constants }: IrFunction) {
  if (flags & IS_SYSTEM || !name.match(NAMES)) return;
  const instrs = blocks.flatMap(b => b.instrs);
  const functions = [
    id,
    ...instrs.flatMap(({ op, x }) => (op === "closure" ? x : [])),
    ...constants.flatMap(i => (i?.x?.name?.[0] === "f" ? +i.x.name.slice(1) : [])),
  ];
  return (fact: Fact, index: number): Fact => {
    let rolls = 0;
    const below = (n: number) => Bun.hash.xxHash32([LIES, id, index, rolls++].join()) % n;
    const pick = <T>(all: readonly T[]) => all[below(all.length)];
    const only = (may: number, more?: Partial<Known>) => ({
      ...UNKNOWN,
      may,
      type: typeOfMay(may),
      functions: [],
      ...more,
    });
    /** As if the solver had missed all other values. */
    function narrow(known: Known): Known {
      const all = [
        ...[MAY.undefined, MAY.false | MAY.true, MAY.int, MAY.int | MAY.double, MAY.string].map(may => only(may)),
        ...(["array", "object", pick(["map", "set", "regexp"] as const)] as const).map(kind =>
          only(MAY.object, { kind, isPlain: true }),
        ),
        only(MAY.function, {
          kind: "function",
          functions: [pick(known.functions?.length ? known.functions : functions)],
        }),
      ];
      return known.may & MAY.word ? known : (pick(all.filter(({ may }) => !(may & ~known.may))) ?? known);
    }
    if (below(+RARITY) || !fact.isReached) return fact;
    if (!below(20)) return { ...fact, isReached: false };
    if (below(2)) return { ...fact, result: narrow(fact.result) };
    const [subject, op] = [narrow(fact.subject), instrs[index]?.op];
    if (subject.kind !== "object" || (op !== "get" && op !== "set")) return { ...fact, subject };
    return { ...fact, subject, callees: [], ...pick([{ slot: below(3) }, { isAbsent: op === "get" }, {}]) };
  };
}

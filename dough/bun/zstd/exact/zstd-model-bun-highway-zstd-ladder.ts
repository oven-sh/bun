// Made by tools/from-rust/bun.sh.
import { copyOver, subarray } from "dough";
import { Ref } from "../../rust/core.ts";
import type { D } from "../../highway/lanes.ts";
import { Rungs, allowRung, countOfRungs, makeRoomForRungs } from "../../highway/ladder/rungs.ts";
import { Vec } from "../../rust/vec.ts";
import { aimRungs, giveCounts, repeatAfterRungs, searchRungs, takeCounts } from "../../highway/ladder/search.ts";
import { Counts } from "./records.ts";
import { ThrownAllocError, ZstdLadderSearch } from "./records-3.ts";

export function ladderDefault(cpu: D): Rungs {
  return new Rungs();
}

export function ladderMakeRoom_Fn(cpu: D, ladder: Ref<Rungs>, logOf: (a: usize) => u32): void {
  const end = countOfRungs(ladder.value);
  for (let number = 0; number < end; number++) {
    allowRung(ladder.value, number, logOf(number));
  }
  const x: true | null = makeRoomForRungs(ladder.value) || null;
  if (x === null) throw new ThrownAllocError(true);
}

export function ladderSearch_Sequence(
  cpu: D,
  ladder: Ref<Rungs>,
  search: Pinned<ZstdLadderSearch>,
  counts: Pinned<Counts>,
  repeats: Lasting<u32[]>,
  found: Pinned<Vec<u32>>,
): usize {
  let attached: Rungs;
  let attachedIndex: u32;
  const x = search.attached;
  if (x !== null) {
    const it = x[0];
    const index = x[1];
    attached = it;
    attachedIndex = index;
  } else {
    attached = ladder.value;
    attachedIndex = 0;
  }
  const a = repeats[0];
  const b = repeats[1];
  const c = repeats[2];
  const limits = search.maxDistance;
  const limits2 = search.niceLen;
  const limits3 = search.caution;
  const limits4 = search.patience;
  const limits5 = search.parser;
  aimRungs(
    ladder.value,
    search.index,
    attached,
    attachedIndex,
    subarray(search.hints, 0, Math.trunc(search.hints.length / 3) * 3),
    [a, b, c],
    [limits, limits2, limits3, limits4, limits5],
  );
  takeCounts(counts.literals, counts.literalLens, counts.matchLens, counts.offsets);
  const end = searchRungs(cpu, search.prefix, search.start, search.older, found);
  giveCounts(counts.literals, counts.literalLens, counts.matchLens, counts.offsets);
  copyOver(repeats, 0, [repeatAfterRungs(0), repeatAfterRungs(1), repeatAfterRungs(2)]);
  return end;
}

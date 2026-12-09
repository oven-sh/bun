"use on demand";
import { positionFrom } from "../../rust/lists.ts";
import { Vec } from "../../rust/vec.ts";
import { bitOf, int, u64 } from "dough";
import { chooseCuts } from "./cut-choice.ts";
import type { AddressRange, ExecutableFormat } from "./image.ts";

export class RemovableBytes implements Value {
  constructor(
    readonly range: AddressRange,
    readonly isCode: boolean,
    readonly canBeCut: boolean,
    readonly canBeFilled: boolean,
  ) {}
}

export class Fill implements Value {
  constructor(
    readonly range: AddressRange,
    readonly isCode: boolean,
  ) {}
}

function FromFrom(noCutReason: NoCutReason): string {
  "use inline";
  switch (noCutReason) {
    case NoCutReason.HeadersUnreadable:
      return "HeadersUnreadable";
    case NoCutReason.HeaderRoomExhausted:
      return "HeaderRoomExhausted";
    case NoCutReason.SectionHeadersMissing:
      return "SectionHeadersMissing";
    default:
      return "SegmentsNotCongruent";
  }
}

export const enum NoCutReason {
  HeadersUnreadable,
  HeaderRoomExhausted,
  SectionHeadersMissing,
  SegmentsNotCongruent,
}

export const enum CutCapacityKind {
  Cuts,
  NoCuts,
}
export type CutCapacity =
  { readonly kind: CutCapacityKind.Cuts; readonly value: usize } | { readonly kind: CutCapacityKind.NoCuts; readonly value: NoCutReason };

export function cutCapacityFromFreeSlots(freeSlots: usize): CutCapacity {
  "use inline";
  if (freeSlots === 0) return { kind: CutCapacityKind.NoCuts, value: NoCutReason.HeaderRoomExhausted };
  return { kind: CutCapacityKind.Cuts, value: freeSlots };
}

/** A table in which a cut takes more than one slot, and fewer where it touches the end of a piece or what is cut already. */
export class SlotCosts implements Value {
  constructor(
    readonly freeSlots: usize,
    readonly slotsForACut: usize,
    /** For each of `cuttableSpans`: what a cut saves that begins where the span begins, and one that ends where it ends. */
    readonly savedAtEnds: Pinned<Vec<[usize, usize]>>,
  ) {}
}

export class CutModel implements Value {
  constructor(
    readonly alignment: u64,
    readonly capacity: CutCapacity,
    readonly cuttableSpans: Inline<Pinned<Vec<AddressRange>>>,
    /** What is left of each stays one piece: a cut inside it reaches its end. */
    readonly spansCutOnlyAtEnd: Inline<Pinned<Vec<AddressRange>>>,
    /** `null`: every cut takes one of `capacity`. */
    readonly slotCosts: SlotCosts | null,
  ) {}

  static withoutCuts(format: ExecutableFormat, alignment: u64, reason: NoCutReason): Pinned<CutModel> {
    "use inline";
    return new CutModel(
      alignment,
      { kind: CutCapacityKind.NoCuts, value: reason },
      /* cuttableSpans */ new Vec<AddressRange>(),
      /* spansCutOnlyAtEnd */ new Vec<AddressRange>(),
      /* slotCosts */ null,
    );
  }

  maxCuts(this: Pinned<CutModel>): usize {
    "use inline";
    const capacity = this.capacity;
    if (capacity.kind === CutCapacityKind.Cuts) return capacity.value;
    return 0;
  }

  freeSlots(this: Pinned<CutModel>): int {
    "use inline";
    const costs = this.slotCosts;
    const freeSlots = costs !== null ? costs.freeSlots : this.maxCuts();
    return freeSlots;
  }

  /** Below zero: the cut gives slots back. */
  slotsFor(this: Pinned<CutModel>, cut: AddressRange): int {
    const costs = this.slotCosts;
    if (costs === null) return 1;
    const all = this.cuttableSpans.all();
    const span = positionFrom(0, all.length, i => all[i].contains(cut));
    const [atStart, atEnd]: [usize, usize] = span !== null ? costs.savedAtEnds.room[span] : [0, 0];
    let saved: usize;
    if (span !== null) {
      const span2 = this.cuttableSpans.room[span];
      saved = bitOf(cut.start === span2.start) * atStart + bitOf(cut.end === span2.end) * atEnd;
    } else {
      saved = 0;
    }
    return costs.slotsForACut - saved;
  }

  choose(this: Pinned<CutModel>, removable: Lasting<RemovableBytes[]>): CutPlan {
    return chooseCuts(this, removable);
  }
}

export const enum UncutReasonKind {
  NoCuts,
  BudgetSpent,
}
export type UncutReason =
  { readonly kind: UncutReasonKind.NoCuts; readonly value: NoCutReason } | { readonly kind: UncutReasonKind.BudgetSpent };

export function uncutReasonName(self: UncutReason): string {
  if (self.kind === UncutReasonKind.NoCuts) {
    const reason = self.value;
    return FromFrom(reason);
  }
  return "BudgetSpent";
}

export class Uncut implements Value {
  constructor(
    readonly reason: UncutReason,
    readonly bytes: u64,
  ) {}
}

export class CutPlan implements Value {
  constructor(
    readonly cuts: Pinned<Vec<AddressRange>>,
    readonly fills: Pinned<Vec<Fill>>,
    readonly uncut: Uncut | null,
  ) {}

  cutBytes(): u64 {
    "use inline";
    const all = this.cuts.all();
    let sum: u64 = 0n;
    for (const item of all) sum += item.len();
    return sum;
  }

  filledBytes(): u64 {
    "use inline";
    const all = this.fills.all();
    let sum: u64 = 0n;
    for (const item of all) sum += item.range.len();
    return sum;
  }
}

export class ThrownNoCutReason {
  constructor(readonly error: NoCutReason) {}
}

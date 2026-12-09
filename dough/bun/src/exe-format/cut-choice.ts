"use on demand";
import { orderOf, unreachable } from "../../rust/core.ts";
import { checkedAddU64, isPowerOfTwoU64, maxU64, minU64 } from "../../rust/integers.ts";
import { Vec, pinned, roomy, sortPart } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { bitOf, i64, int, u64, wrapU64 } from "dough";
import {
  CutCapacityKind,
  type CutModel,
  CutPlan,
  Fill,
  NoCutReason,
  type RemovableBytes,
  Uncut,
  type UncutReason,
  UncutReasonKind,
} from "./cut-model.ts";
import { AddressRange } from "./image.ts";

export function chooseCuts(model: Pinned<CutModel>, removable: Lasting<RemovableBytes[]>): CutPlan {
  const runs = pinned(findRuns(removable));
  const alignment = model.alignment;
  if (!isPowerOfTwoU64(alignment)) {
    const all = runs.all();
    let bytes: u64 = 0n;
    for (const item of all) bytes += item.len();
    return planWithoutCuts(removable, NoCutReason.HeadersUnreadable, bytes);
  }
  const capacity = model.capacity;
  if (capacity.kind !== CutCapacityKind.Cuts) {
    const reason = capacity.value;
    const all = runs.all();
    let bytes: u64 = 0n;
    for (const item of all) {
      const inward = alignInward(item, alignment);
      if (inward === null) continue;
      bytes += inward.len();
    }
    return planWithoutCuts(removable, reason, bytes);
  }
  const maxCuts = capacity.value;
  const all = clipToSpans(runs.all(), model.cuttableSpans.all()).all();
  const cuts = pinned(new Vec<AddressRange>());
  for (const item of all) {
    const candidate = alignInward(item, alignment);
    if (candidate === null) continue;
    if (!leavesOnePiece(candidate, model.spansCutOnlyAtEnd.all())) continue;
    cuts.push(candidate);
  }
  const slotCosts = model.slotCosts;
  let overBudget: Pinned<Vec<AddressRange>>;
  if (slotCosts === null) {
    sortPart(cuts.room, 0, cuts.length, (x, y) => {
      return orderOf(y.len(), x.len()) || orderOf(x.start, y.start);
    });
    overBudget = cuts.splitOff(Math.min(maxCuts, cuts.length));
  } else {
    overBudget = takeWhatSlotsPayFor(model, cuts);
  }
  let uncut: Uncut | null;
  if (overBudget.length !== 0) {
    const reason: UncutReason = { kind: UncutReasonKind.BudgetSpent };
    const addressRanges = overBudget.all();
    let bytes: u64 = 0n;
    for (const addressRange of addressRanges) bytes += addressRange.len();
    uncut = new Uncut(reason, bytes);
  } else {
    uncut = null;
  }
  sortPart(cuts.room, 0, cuts.length, (x, y) => orderOf(x.start, y.start));
  const fills = pinned(computeFills(removable, cuts.all()));
  return new CutPlan(cuts, fills, uncut);
}

/** Leaves in `cuts` what the free slots pay for, the most bytes for a slot first, and returns the rest. */
function takeWhatSlotsPayFor(model: Pinned<CutModel>, cuts: Pinned<Vec<AddressRange>>): Vec<AddressRange> {
  const all = cuts.drainFrom(0);
  const priced = pinned(new Vec<[AddressRange, int]>());
  priced.reserve(all.length);
  for (const item of all) priced.push([item, model.slotsFor(item)]);
  let freeSlots = model.freeSlots();
  priced.retain(([cut, slots]) => {
    if (slots <= 0) {
      freeSlots -= slots;
      cuts.push(cut);
    }
    return slots > 0;
  });
  sortPart(priced.room, 0, priced.length, (x, y) => {
    const [a, aSlots] = x;
    const [b, bSlots] = y;
    const bytesForASlot = (cut: AddressRange, otherSlots: int): Wide => new Wide(cut.len(), 0n).mul(Wide.signed(i64(otherSlots)));
    const bytesForASlot2 = bytesForASlot(b, aSlots);
    const bytesForASlot3 = bytesForASlot(a, bSlots);
    const order = bytesForASlot2.isBelow(bytesForASlot3) ? -1 : bitOf(bytesForASlot3.isBelow(bytesForASlot2));
    return order !== 0 ? order : orderOf(a.start, b.start);
  });
  const overBudget = pinned(new Vec<AddressRange>());
  const addressRanges = priced.all();
  for (const [cut, slots] of addressRanges) {
    if (slots <= freeSlots) {
      freeSlots -= slots;
      cuts.push(cut);
    } else {
      overBudget.push(cut);
    }
  }
  return overBudget.moved();
}

function planWithoutCuts(removable: Lasting<RemovableBytes[]>, reason: NoCutReason, bytes: u64): CutPlan {
  "use inline";
  return new CutPlan(
    new Vec<AddressRange>(),
    computeFills(removable, []),
    bytes > 0n ? new Uncut({ kind: UncutReasonKind.NoCuts, value: reason }, bytes) : null,
  );
}

function findRuns(removable: Lasting<RemovableBytes[]>): Vec<AddressRange> {
  const runs = pinned(new Vec<AddressRange>());
  let openRun: AddressRange | null = null;
  for (const element of removable) {
    if (!element.canBeCut) {
      const old = openRun;
      openRun = null;
      if (old !== null) runs.push(old);
      continue;
    }
    const range = element.range;
    const run = openRun;
    if (run === null) {
      openRun = range;
    } else if (run !== null && run.end === range.start) {
      openRun = new AddressRange(run.start, range.end);
    } else {
      if (run === null) unreachable();
      runs.push(run);
      openRun = range;
    }
  }
  if (openRun !== null) runs.push(openRun);
  return runs.moved();
}

function clipToSpans(runs: Lasting<AddressRange[]>, spans: Lasting<AddressRange[]>): Vec<AddressRange> {
  const pieces = pinned(roomy<AddressRange>(runs.length));
  let nextSpan: usize = 0;
  for (const run of runs) {
    for (;;) {
      if (nextSpan >= spans.length) break;
      const span = spans[nextSpan];
      if (span.start >= run.end) break;
      const start = maxU64(run.start, span.start);
      const end = minU64(run.end, span.end);
      if (start < end) pieces.push(new AddressRange(start, end));
      if (span.end > run.end) break;
      nextSpan++;
    }
  }
  return pieces.moved();
}

function leavesOnePiece(candidate: AddressRange, spansCutOnlyAtEnd: Lasting<AddressRange[]>): boolean {
  "use inline";
  return spansCutOnlyAtEnd.every(x => !x.contains(candidate) || candidate.end === x.end);
}

function alignInward(run: AddressRange, alignment: u64): AddressRange | null {
  const mask = wrapU64(alignment - 1n);
  const checkedAddU642 = checkedAddU64(run.start, mask);
  if (checkedAddU642 === null) return null;
  const start: u64 = checkedAddU642 & wrapU64(~mask);
  const end: u64 = run.end & wrapU64(~mask);
  return start < end ? new AddressRange(start, end) : null;
}

function computeFills(removable: Lasting<RemovableBytes[]>, cuts: Lasting<AddressRange[]>): Vec<Fill> {
  const fills = pinned(roomy<Fill>(removable.length));
  let nextCut: usize = 0;
  for (const element of removable) {
    const end = element.range.end;
    let start = element.range.start;
    const pushFill = (start: u64, end: u64): void => {
      if (element.canBeFilled && start < end) {
        fills.push(new Fill(new AddressRange(start, end), element.isCode));
        return;
      }
    };
    for (;;) {
      if (nextCut >= cuts.length) break;
      const cut = cuts[nextCut];
      if (cut.start >= end) break;
      pushFill(start, cut.start);
      start = maxU64(start, cut.end);
      if (cut.end > end) break;
      nextCut++;
    }
    pushFill(start, end);
  }
  return fills.moved();
}

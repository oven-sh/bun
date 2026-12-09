"use on demand";
import { orderOf } from "../../rust/core.ts";
import { allFrom } from "../../rust/lists.ts";
import { pinned, roomy, sortPart } from "../../rust/vec.ts";
import { int, swap, u64 } from "dough";
import { numberOfPair } from "../sort-by-number/index.ts";

export function sortByU32<T>(all: Lasting<T[]>, number: (a: T) => u32): void {
  const order = pinned(roomy<u64>(all.length));
  for (let i = 0; i < all.length; i++) order.push(numberOfPair(number(all[i]), i >>> 0));
  if (!isChangedBySorting(order.all())) return;
  const end = order.length;
  for (let start = 0; start < end; start++) {
    let place: usize = start as usize;
    for (;;) {
      const from = int(order.room[place] & 0xffffffffn);
      order.room[place] = u64(place);
      if (from === start) break;
      swap(all, place, from);
      place = from;
    }
  }
}

function isChangedBySorting(order: Lasting<u64[]>): boolean {
  "use noinline";
  const isChanged = !allFrom(1, order.length, i => order[i - 1] <= order[i]);
  if (isChanged) sortPart(order, 0, order.length, (x, y) => orderOf(x, y));
  return isChanged;
}

export function sortByU64<T>(all: Lasting<T[]>, number: (a: T) => u64): void {
  "use inline";
  sortPart(all, 0, all.length, (x, y) => {
    return orderOf(number(x), number(y));
  });
}

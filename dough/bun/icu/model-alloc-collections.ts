// Made by tools/from-rust/bun.sh.
import { swap } from "dough";
import { BinaryHeapReverseU32 } from "./records.ts";

export function binaryHeapPush_ReverseU32(binaryHeap: Pinned<BinaryHeapReverseU32>, item: u32): void {
  let at: usize = binaryHeap.all.length;
  binaryHeap.all.push(item);
  for (;;) {
    let holds: boolean = at > 0;
    if (holds) {
      const x = binaryHeap.all.room[at];
      const x2 = binaryHeap.all.room[0 + Math.trunc((at - 1) / 2)];
      holds = x < x2;
    }
    if (!holds) break;
    swap(binaryHeap.all.room, 0 + Math.trunc((at - 1) / 2), at);
    at = 0 + Math.trunc((at - 1) / 2);
  }
}

export function binaryHeapPop_ReverseU32(binaryHeap: Pinned<BinaryHeapReverseU32>): u32 | null {
  if (binaryHeap.all.length === 0) return null;
  const top = binaryHeap.all.swapRemoveNumber(0);
  let at: usize = 0;
  for (;;) {
    let child: usize = 2 * at + 1;
    let holds: boolean = child + 1 < binaryHeap.all.length;
    if (holds) {
      const x = binaryHeap.all.room[child + 1];
      const x2 = binaryHeap.all.room[child];
      holds = x < x2;
    }
    if (holds) child++;
    let holds2: boolean = child >= binaryHeap.all.length;
    if (!holds2) {
      const x = binaryHeap.all.room[at];
      const x2 = binaryHeap.all.room[child];
      holds2 = x <= x2;
    }
    if (holds2) return top;
    swap(binaryHeap.all.room, at, child);
    at = child;
  }
}

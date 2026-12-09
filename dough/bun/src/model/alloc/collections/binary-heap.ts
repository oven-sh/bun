"use on demand";
import { type ListLike, Vec } from "../../../../rust/vec.ts";
import { swap } from "dough";
import { OfPackQueueItem } from "../../../ahead.ts";
import type { PackQueueItem } from "../../../runtime/cli/pack-command.ts";

export class BinaryHeap<T, OfT extends { lt(self: T, other: T): boolean; le(self: T, other: T): boolean }> implements Value {
  constructor(
    readonly all: Inline<Pinned<Vec<T>>>,
    readonly ofT: OfT,
  ) {}

  moved(): BinaryHeap<T, OfT> {
    return new BinaryHeap<T, OfT>(this.all.moved(), this.ofT);
  }

  become(this: Pinned<BinaryHeap<T, OfT>>, other: BinaryHeap<T, OfT>): void {
    this.all.become(other.all);
  }

  static default(): BinaryHeap<PackQueueItem, typeof OfPackQueueItem> {
    "use inline";
    return new BinaryHeap<PackQueueItem, typeof OfPackQueueItem>(new Vec<PackQueueItem>(), OfPackQueueItem);
  }

  extend<I extends ListLike<T>>(this: Pinned<BinaryHeap<T, OfT>>, all: I): void {
    "use inline";
    for (const it of all.all()) this.push(it);
  }

  push(this: Pinned<BinaryHeap<T, OfT>>, item: T): void {
    let at: usize = this.all.length;
    this.all.push(item);
    while (at > 0 && this.ofT.lt(this.all.room[Math.trunc((at - 1) / 2)], this.all.room[at])) {
      swap(this.all.room, Math.trunc((at - 1) / 2), at);
      at = Math.trunc((at - 1) / 2);
    }
  }

  pop(this: Pinned<BinaryHeap<T, OfT>>): T | null {
    if (this.all.length === 0) return null;
    const top = this.all.swapRemove(0);
    let at: usize = 0;
    for (;;) {
      let child: usize = 2 * at + 1;
      if (child + 1 < this.all.length && this.ofT.lt(this.all.room[child], this.all.room[child + 1])) child++;
      if (child >= this.all.length || this.ofT.le(this.all.room[child], this.all.room[at])) return top;
      swap(this.all.room, at, child);
      at = child;
    }
  }

  pop_2(this: Pinned<BinaryHeap<T, OfT>>): T | null {
    if (this.all.length === 0) return null;
    const top = this.all.swapRemoveNumber(0);
    let at: usize = 0;
    for (;;) {
      let child: usize = 2 * at + 1;
      if (child + 1 < this.all.length && this.ofT.lt(this.all.room[child], this.all.room[child + 1])) child++;
      if (child >= this.all.length || this.ofT.le(this.all.room[child], this.all.room[at])) return top;
      swap(this.all.room, at, child);
      at = child;
    }
  }
}

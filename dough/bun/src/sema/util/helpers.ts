"use on demand";
"use among threads";
import { Ref } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import type { StmtId } from "../hir.ts";

let LENT_HERE: PerThread<Gc<Ref<((a: usize, b: (a: usize) => void) => void) | null>> | null> = null;
function LENT(): Gc<Ref<((a: usize, b: (a: usize) => void) => void) | null>> {
  return (LENT_HERE ??= boxed(null));
}

class Restore implements Value {
  unused: u8 = 0;

  constructor(readonly value: ((a: usize, b: (a: usize) => void) => void) | null) {}

  drop(this: Pinned<Restore>): void {
    "use inline";
    const mine = LENT();
    mine.value = this.value;
  }

  [Symbol.dispose](this: Pinned<Restore>): void {
    "use inline";
    this.drop();
  }
}

/** `withHelpers` on this thread gets `inParallel` until `then` returns. */
export function lendHelpers(inParallel: (a: usize, b: (a: usize) => void) => void, then: () => boolean): boolean {
  "use inline";
  const mine = LENT();
  const old = mine.value;
  mine.value = inParallel;
  using restore = pinned(new Restore(old));
  return then();
}

export function withHelpers(then: (a: (a: usize, b: (a: usize) => void) => void) => Pinned<Vec<StmtId>>): Vec<StmtId> {
  const mine = LENT();
  const lent: ((a: usize, b: (a: usize) => void) => void) | null = mine.value;
  if (lent !== null) return then(lent).moved();
  return then((count, work) => {
    for (let item = 0; item < count; item++) work(item);
  }).moved();
}

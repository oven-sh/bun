"use on demand";
import { Vec, pinned } from "../../rust/vec.ts";
import { LinearFifo2 } from "../collections/index.ts";

/**
 * Builds a wrapped `LinearFifo` for the requested scenario, removes one item,
 * and returns the live items (FIFO order) as a JS `number[]`.
 *
 * Scenarios mirror issue #31563:
 *   0 — tail sub-branch (`index >= head`), `head < count`:
 *       write 12, read 8, write 10 → head=8 count=14, remove offset 6.
 *   1 — wrapped-prefix sub-branch (`index < head`), `head > count`:
 *       write 12, read 12, write 8 → head=12 count=8, remove offset 5.
 *
 * Any other scenario value returns an empty array.
 */
export function orderedRemoveProbe(scenario: i32): Lasting<i32[]> {
  const fifo = pinned(LinearFifo2.init());
  if (scenario === 0) {
    for (let v = 0; v < 12; v++) fifo.writeItem<i32, i32>(v);
    for (let i = 0; i < 8; i++) fifo.readItem()!;
    for (let v = 100; v < 110; v++) fifo.writeItem<i32, i32>(v);
    fifo.orderedRemoveItem(6);
  } else if (scenario === 1) {
    for (let v = 0; v < 12; v++) fifo.writeItem<i32, i32>(v);
    for (let i = 0; i < 12; i++) fifo.readItem()!;
    for (let v = 200; v < 208; v++) fifo.writeItem<i32, i32>(v);
    fifo.orderedRemoveItem(5);
  }
  const end = fifo.count;
  const all = pinned(new Vec<i32>());
  all.reserve(end);
  for (let i = 0; i < end; i++) all.push(fifo.peekItem(i));
  return all.all();
}

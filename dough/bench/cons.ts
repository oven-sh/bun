import { measure } from "./harness.ts";

class Cell {
  constructor(
    readonly head: i32,
    readonly tail: Cell | null,
  ) {}
}

function map(list: Cell | null, f: (x: i32) => i32): Cell | null {
  return list === null ? null : new Cell(f(list.head), map(list.tail, f));
}

function filter(list: Cell | null, keep: (x: i32) => boolean): Cell | null {
  if (list === null) return null;
  return keep(list.head) ? new Cell(list.head, filter(list.tail, keep)) : filter(list.tail, keep);
}

function reverse(list: Cell | null): Cell | null {
  let out: Cell | null = null;
  for (let at = list; at !== null; at = at.tail) out = new Cell(at.head, out);
  return out;
}

measure(8, () => {
  let base: Cell | null = null, sum = 0;
  for (let i = 0; i < 1000; i++) base = new Cell(i, base);
  for (let round = 0; round < 5000; round++) {
    const result = reverse(filter(map(base, x => (x + round) & 1023), x => (x & 3) !== 0));
    for (let at = result, i = 0; at !== null && i < 5; at = at.tail, i++) sum += at.head;
  }
  return sum;
});

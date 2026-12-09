"use dough";

function append(into: { n: int }[], item: { n: int }): int {
  into.push({ n: 0 });
  return item.n;
}

const list = [{ n: 1 }];
const other = [{ n: 2 }];
append(list, other[0]);
append(list, list[0]);

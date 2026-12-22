// The list is made between numbers that are guessed, so it has a name on each way into the loop. The versions of the loop are walked more than once.
const g: any = globalThis;
g.load = (n: number, out: number[]) => out.push(n);
g.seen = 0;
g.done = () => g.seen++;
interface Row {
  id: number;
}
function small(v: number) {
  return v < 1;
}
function upToItsLength(row: any) {
  const h = (row.a - 1) / 4,
    w = row.a - row.b / 2 + 1,
    list: number[] = [];
  g.load(g.saved ?? w, list, h);
  for (let j = 0; j < list.length; j++) if (small(list[j])) g.seen++;
  g.done(row);
}
function upToAField(row: any) {
  const h = (row.a - 1) / 4,
    w = row.a - row.b / 2 + 1,
    list: number[] = [];
  g.load(g.saved ?? w, list, h);
  for (let j = 0; j < row.n; j++) {
    if (small(list[j])) g.seen++;
    g.last = list;
  }
  g.done(row);
}
function behindABranch(row: any) {
  const h = (row.a - 1) / 4,
    w = row.a - row.b / 2 + 1,
    list: number[] = [0];
  if (g.saved) g.load(1, list, h);
  else g.load(w, list, h);
  for (let j = 0; j < list.length; j++) if (small(list[j])) g.seen++;
  g.done(row);
}
for (const id of [1, 2]) upToItsLength({ id, a: 9, b: 4 } as Row);
console.log(g.seen);
for (const n of [0, 1, 3]) upToAField({ id: n, a: 2, b: 5, n } as Row);
console.log(g.seen, g.last);
for (const id of [1, 2]) behindABranch({ id, a: 9, b: 4 } as Row);
console.log(g.seen);

// STATISTIC: SortComparatorCallsElided >= 2
class P {
  constructor(x, name) {
    this.x = x;
    this.name = name;
  }
}
const of = xs => xs.map((x, i) => new P(x, "p" + i));
let asked = 0;
const noted = {
  valueOf() {
    asked++;
    return 1;
  },
};
const lists = [
  of([3, 1, 2]),
  of([]),
  of([1]),
  of([1, 1, 0, 1, 0]),
  of([1.5, -0, 0, -1.5]),
  of([1, Infinity, -Infinity, NaN, 2]),
  of(Array.from({ length: 300 }, (_, i) => (i * 7919) % 101)),
  of(Array.from({ length: 300 }, (_, i) => ((i * 7919) % 101) / 4)),
  of([2, "1", 3]),
  of([2, null, 1]),
  of([2, undefined, 1]),
  of([2, noted, 3]),
  of([3, 2, 1]),
];
const names = list => list.map(p => (p ? p.name : "none")).join();
const up = list => list.toSorted((a, b) => a.x - b.x);
const down = list => list.toSorted((a, b) => b.x - a.x);
for (let turn = 0; turn < 3; turn++)
  for (const list of lists) {
    const before = names(list);
    const a = up(list),
      b = down(list);
    console.log(
      names(a),
      "|",
      names(b),
      "|",
      before === names(list),
      a !== list,
      a !== b,
      a.length,
      b.length,
      Array.isArray(a),
      Object.isFrozen(a),
      1 in a,
    );
    a.push(new P(9, "pushed"));
    if (a.length > 1) a[0] = a[1];
    console.log(names(a), list.length);
  }
console.log(asked > 0);
for (const odd of [of([2, 1n]), of([2, Symbol(), 1])]) {
  const before = names(odd);
  try {
    up(odd);
  } catch (error) {
    console.log(error.name, before === names(odd));
  }
}

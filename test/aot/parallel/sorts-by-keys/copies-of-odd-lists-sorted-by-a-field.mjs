class P {
  constructor(x, name) {
    this.x = x;
    this.name = name;
  }
}
const of = values => values.map((x, i) => new P(x, "p" + i));
const up = list => list.toSorted((a, b) => a.x - b.x);
const down = list => list.toSorted((a, b) => b.x - a.x);
const names = list => list.map(p => (p === undefined ? "undefined" : p.name)).join();
const many = [];
for (let i = 0; i < 300; i++) many.push((i * 7919) % 101);
const lists = [
  of([]),
  of([1]),
  of([3, 1, 2]),
  of([1, 1, 0, 1, 0]),
  of([1.5, -0, 0, -1.5, Infinity, -Infinity]),
  of(many),
  of(many.map(x => x / 4)),
  of([2, NaN, 1]),
  of([2, "1", 3]),
  of([2, undefined, 1]),
  of([2, null, 1]),
];
const gaps = of([3, 2, 1]);
delete gaps[1];
lists.push(gaps, [...of([3, 1]), undefined, ...of([0])], Object.freeze(of([2, 1])));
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
      1 in a,
    );
    a.push(new P(9, "pushed"));
    if (a.length > 1) a[0] = a[1];
    console.log(names(a), list.length);
  }
let asked = 0;
const noted = of([2, 1, 3]);
noted[1].x = {
  valueOf() {
    asked++;
    return 1;
  },
};
console.log(names(up(noted)), asked > 0);
for (const odd of [Symbol(), 1n]) {
  noted[1].x = odd;
  try {
    console.log(names(up(noted)));
  } catch (e) {
    console.log(e.name);
  }
}
for (const other of [null, undefined, 5]) {
  noted[1] = other;
  try {
    console.log(up(noted).length);
  } catch (e) {
    console.log(e.name);
  }
}
class L extends Array {}
const own = L.from(of([2, 1]));
console.log(up(own) instanceof L, names(up(own)));
Object.defineProperty(noted, 1, {
  get() {
    asked = -1;
    return new P(0, "got");
  },
  configurable: true,
});
console.log(names(up(noted)), asked);

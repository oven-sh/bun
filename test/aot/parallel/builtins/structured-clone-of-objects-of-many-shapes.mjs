// More shapes of objects in one value than the copier remembers, the same ones again, and copies on both sides of a collection.
const make = i => [
  { a0: i, b0: "b0", list: [i, 0] },
  { a1: i, b1: "b1", c0: 0, inner: { k1: i } },
  { a2: i, b2: "b2", c0: 0, c1: 1, on: true },
  { a3: i, b3: "b3", c0: 0, c1: 1, c2: 2, list: [i, 3] },
  { a4: i, b4: "b4", c0: 0, c1: 1, c2: 2, c3: 3, inner: { k4: i } },
  { a5: i, b5: "b5", on: true },
  { a6: i, b6: "b6", c0: 0, list: [i, 6] },
  { a7: i, b7: "b7", c0: 0, c1: 1, inner: { k7: i } },
  { a8: i, b8: "b8", c0: 0, c1: 1, c2: 2, on: true },
  { a9: i, b9: "b9", c0: 0, c1: 1, c2: 2, c3: 3, list: [i, 9] },
  { a10: i, b10: "b10", inner: { k10: i } },
  { a11: i, b11: "b11", c0: 0, on: true },
  { a12: i, b12: "b12", c0: 0, c1: 1, list: [i, 12] },
  { a13: i, b13: "b13", c0: 0, c1: 1, c2: 2, inner: { k13: i } },
  { a14: i, b14: "b14", c0: 0, c1: 1, c2: 2, c3: 3, on: true },
  { a15: i, b15: "b15", list: [i, 15] },
  { a16: i, b16: "b16", c0: 0, inner: { k16: i } },
  { a17: i, b17: "b17", c0: 0, c1: 1, on: true },
  { a18: i, b18: "b18", c0: 0, c1: 1, c2: 2, list: [i, 18] },
  { a19: i, b19: "b19", c0: 0, c1: 1, c2: 2, c3: 3, inner: { k19: i } },
  { a20: i, b20: "b20", on: true },
  { a21: i, b21: "b21", c0: 0, list: [i, 21] },
  { a22: i, b22: "b22", c0: 0, c1: 1, inner: { k22: i } },
  { a23: i, b23: "b23", c0: 0, c1: 1, c2: 2, on: true },
  { a24: i, b24: "b24", c0: 0, c1: 1, c2: 2, c3: 3, list: [i, 24] },
  { a25: i, b25: "b25", inner: { k25: i } },
  { a26: i, b26: "b26", c0: 0, on: true },
  { a27: i, b27: "b27", c0: 0, c1: 1, list: [i, 27] },
  { a28: i, b28: "b28", c0: 0, c1: 1, c2: 2, inner: { k28: i } },
  { a29: i, b29: "b29", c0: 0, c1: 1, c2: 2, c3: 3, on: true },
  { a30: i, b30: "b30", list: [i, 30] },
  { a31: i, b31: "b31", c0: 0, inner: { k31: i } },
  { a32: i, b32: "b32", c0: 0, c1: 1, on: true },
  { a33: i, b33: "b33", c0: 0, c1: 1, c2: 2, list: [i, 33] },
  { a34: i, b34: "b34", c0: 0, c1: 1, c2: 2, c3: 3, inner: { k34: i } },
  { a35: i, b35: "b35", on: true },
  { a36: i, b36: "b36", c0: 0, list: [i, 36] },
  { a37: i, b37: "b37", c0: 0, c1: 1, inner: { k37: i } },
  { a38: i, b38: "b38", c0: 0, c1: 1, c2: 2, on: true },
  { a39: i, b39: "b39", c0: 0, c1: 1, c2: 2, c3: 3, list: [i, 39] },
];
const print = value => console.log(JSON.stringify(value));

for (let i = 0; i < 3; i++) {
  const value = make(i);
  const copy = structuredClone(value);
  print(copy);
  for (const [k, object] of copy.entries()) {
    if (object === value[k] || Object.getPrototypeOf(object) !== Object.prototype) console.log("not a copy", k);
    object.added = i;
    if ("added" in value[k]) console.log("the original has changed", k);
  }
  if (i === 1) Bun.gc(true);
}

// The same names in another order, and one name fewer.
const inOrder = i => ({ x: i, y: 2, z: 3 });
const turned = i => ({ z: 3, y: 2, x: i });
const shorter = i => ({ x: i, y: 2 });
for (let i = 0; i < 4; i++) print(structuredClone({ first: inOrder(i), second: turned(i), third: shorter(i), fourth: inOrder(-i) }));

// Four shapes that take turns with others.
for (let i = 0; i < 3; i++) print(structuredClone([{ user: { id: i, name: "n" }, pos: { x: 1, y: 2 }, meta: { tags: ["a"], on: true }, n: i }, ...make(i).slice(i * 10, i * 10 + 10)]));

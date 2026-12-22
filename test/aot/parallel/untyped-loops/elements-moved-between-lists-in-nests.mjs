// A nest that moves elements of one list into another: the list that is compared may have holes, and a comparison with a hole is false.
// STATISTIC: RelationsFailedByHoles >= 1
function show(l) {
  let t = "[";
  for (let i = 0; i < Math.min(l.length, 40); i++)
    t +=
      (i ? "," : "") +
      (Object.hasOwn(l, i) ? (Object.is(l[i], -0) ? "-0" : typeof l[i] === "string" ? "'" + l[i] : String(l[i])) : "_");
  return t + "]" + Object.keys(l).length;
}
function other(l, m) {
  for (let i = 1; i < l.length; i++) {
    const x = m[i];
    let j = i - 1;
    while (j >= 0 && l[j] > x) {
      m[j + 1] = l[j];
      j--;
    }
    l[j + 1] = x;
  }
  return l;
}
const special = Object.create(Array.prototype, {
  1: { value: 6, writable: true },
  4: {
    get() {
      return 8;
    },
    set(v) {},
  },
});
const makes = [
  () => [],
  () => [3],
  () => [2, 1],
  () => [5, 3, 9, 1, 7, 2, 8, 4],
  () => [5, , 9, 1, , 2],
  () => [5.5, 3, 9.25, -0, 0],
  () => ["b", "a", 3, "c"],
  () => [5, undefined, 1, NaN, 2],
  () => Array.from({ length: 30 }, (_, i) => (i * 17) % 31),
  () => Object.freeze([3, 2, 1]),
  () => Object.setPrototypeOf([9, , 7, 6, , 4], special),
  () => [2147483647, -2147483648, 0],
  () => Int32Array.from([4, 3, 9, 1]),
];
for (let turn = 0; turn < 3; turn++)
  for (const make of makes)
    for (const f of [other]) {
      const l = make(),
        m = turn === 1 ? l : make();
      try {
        console.log(f.name, show(f(l, m)), show(m));
      } catch (e) {
        console.log(f.name, e.name, show(l), show(m));
      }
    }

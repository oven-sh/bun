// Lists of one element that nothing is pushed onto have room for one, also where the function pushes onto another list.
// STATISTIC: ArrayLiteralsAllocatedWithCapacity = 0
const T = {
  one(a) {
    return [a];
  },
  beside(a, b) {
    const l = [a],
      other = [];
    other.push(b);
    return l.concat(other);
  },
};
const key = JSON.parse('["one", "beside"]');
const values = [{}, null, undefined, 1, 1.5, "text", -0, [], Symbol.iterator];
for (let turn = 0; turn < 3; turn++)
  for (const name of key)
    for (const a of values)
      for (const b of values) {
        const l = T[name](a, b);
        console.log(
          name,
          l.length,
          l.map(x => (Object.is(x, -0) ? "-0" : typeof x === "object" && x ? "object" : String(x))).join(),
        );
      }

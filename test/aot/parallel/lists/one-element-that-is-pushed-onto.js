// A list that begins with one element and is pushed onto has room for more at once.
// STATISTIC: ArrayLiteralsAllocatedWithCapacity >= 2
const T = {
  pair(a, b) {
    const l = [a];
    l.push(b);
    return l;
  },
  some(a, b) {
    const l = [a];
    if (b) l.push(b);
    for (let i = 0; i < 5; i++) l.push(a);
    return l;
  },
};
const key = JSON.parse('["pair", "some"]');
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

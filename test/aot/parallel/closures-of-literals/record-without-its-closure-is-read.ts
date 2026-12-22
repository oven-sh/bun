type Options = { name: string; isExpected?: (e: unknown) => boolean };
const kept: Options[] = [];
function one(k: number): Options {
  let n = k;
  const o: Options = {
    name: "a",
    isExpected: e => {
      n++;
      return n > 1;
    },
  };
  kept.push(o);
  return o;
}
function two(): Options {
  const o: Options = { name: "b" };
  kept.push(o);
  return o;
}
const a = one(0),
  b = two();
console.log(typeof a.isExpected, typeof b.isExpected, b.isExpected === undefined, a.isExpected === a.isExpected);

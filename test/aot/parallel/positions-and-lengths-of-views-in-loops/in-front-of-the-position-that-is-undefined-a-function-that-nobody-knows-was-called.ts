// What a turn has done in front of the read is done once.
const show = (value: any): string =>
  Object.is(value, -0)
    ? "-0"
    : typeof value === "bigint"
      ? value + "n"
      : typeof value === "string"
        ? JSON.stringify(value)
        : String(value);
let calls = 0;
const hooks = [
  () => {
    calls++;
  },
  () => {
    calls += 10;
  },
];
function sum(words: Int32Array, table: Int32Array, turns: number): number {
  let total = 0;
  for (let at = 0; at < turns; at++) {
    hooks[at & 1]!();
    total = (Math.imul(total, 31) + (words[table[at]!]! >>> 1)) | 0;
  }
  return total;
}
const words = new Int32Array([10, 20, 30, 40]);
(words as any).undefined = 2000;
const table = new Int32Array([0, 3, 1]);
for (let round = 0; round < 3; round++) console.log(sum(words, table, 3), sum(words, table, 6), calls);

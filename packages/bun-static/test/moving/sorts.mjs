// A sort gets more and more room, so each of its copies is at some time the one that does not fit.
const COUNT = 2 ** 20;
const ballast = [];
function check(list, sort, isInOrder) {
  try {
    while (ballast.length < 2048) ballast.push(new Uint8Array(2 ** 21));
  } catch {}
  for (const first = list[1]; ; ballast.pop())
    try {
      sort(list);
      break;
    } catch (error) {
      if (!(error instanceof RangeError) || list[1] !== first || !ballast.length) throw error;
    }
  const isSorted = list.every((x, n) => !n || isInOrder(list[n - 1], x));
  console.log(isSorted && list.length === COUNT && ballast.every(x => !x[0]) ? "done" : "wrong");
}
const name = process.argv[2];
const numbers = Array.from({ length: COUNT }, (_, n) => ((n * 7919) % 1000) + 1000.5);
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const rises = (a, b) => a <= b;
if (name === "default") check(numbers, list => list.sort(), rises);
if (name === "texts") check(numbers.map(String), list => list.sort(), rises);
if (name === "difference") check(numbers, list => list.sort((a, b) => a - b), rises);
if (name === "function") check(numbers, list => list.sort(compare), rises);
if (name === "typed") check(new Float64Array(numbers), list => list.sort(), rises);
if (name === "typed-function") check(new Float64Array(numbers), list => list.sort(compare), rises);

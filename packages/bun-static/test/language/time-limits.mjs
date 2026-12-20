import vm from "node:vm";

let turns = process.argv.length;
const twice = n => (n ? twice(n - 1) + twice(n - 1) : 1);
function* endless() {
  for (;;) yield 1;
}
const ones = Array(3e5).fill(1);
const hasPair = (list, sum) => list.some(x => list.some(y => x + y === sum));
const unmatched = list => list.filter(x => !list.includes(-x));
// Only a later call takes the loop that is made for a walk.
console.log(hasPair([turns], 0), unmatched([turns]).length);
for (const spin of [
  () => console.log(hasPair(ones, 0)),
  () => console.log(unmatched(ones).length),
  () => {
    for (;;);
  },
  () => {
    do turns++;
    while (turns);
  },
  () => twice(100),
  () => new Promise(() => twice(100)),
  () => new Set({ [Symbol.iterator]: () => ({ next: () => ({ value: 1 }) }) }),
  () => new Function("for (;;) " + turns)(),
  () =>
    [1].forEach(() => {
      for (const n of endless()) turns += n;
    }),
  () => {
    for (;;)
      try {
        for (;;);
      } catch {
        console.log("caught");
      } finally {
        console.log("finally");
      }
  },
]) {
  try {
    vm.runInNewContext("spin()", { spin }, { timeout: 30 });
  } catch (error) {
    console.log(error.code);
  }
  console.log(vm.runInNewContext("twice(4)", { twice }, { timeout: 60_000 }));
}

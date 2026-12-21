import vm from "node:vm";

let turns = process.argv.length;
const twice = n => (n ? twice(n - 1) + twice(n - 1) : 1);
const list = [1, 2, 3];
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
  () => {
    let sum = 0;
    for (let n = 0; n >= 0; n++) sum += list[1] * list[2] + list.length;
    return sum;
  },
  () => {
    for (let n = 1, bits = 0; ; n *= 3) bits ^= (n & 7) << (n >> 2);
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

// Prints how much longer it takes to find the handles of the last of very many arrays than those of the first few.
const list = new Headers().keys().toArray();
list.length = 1_600_000;
const [pairs, kept] = [list.entries().toArray(), []];
function timeWith(count) {
  while (kept.length < count) kept.push(pairs[kept.length]);
  let least = Infinity;
  for (let round = 0; round < 9; round++) {
    const start = performance.now();
    for (let n = count - 50_000; n < count; n++) kept[n] = pairs[n];
    least = Math.min(least, performance.now() - start);
  }
  return least;
}
const few = timeWith(50_000);
console.log("" + timeWith(list.length) / few);

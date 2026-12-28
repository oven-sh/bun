// Keeps equal parts of many texts. Full collections free those texts, but only a move merges the parts.
const size = () => process.memoryUsage().heapUsed;
// In a smaller heap, the texts would stay.
const ballast = Array.from({ length: 100_000 + process.argv.length }, (_, id) => ({ id }));
const [kept, recent] = [[], []];
for (let n = 0; n < 15_000; n++) {
  kept.push((n + "-abcdefghi".repeat(400)).toUpperCase().slice(-600, -100));
  if (n % 200 === 0) Bun.gc(true);
}
for (let n = 0; n < 3; n++) Bun.gc(true);
const wanted = size() - 2e6;
let hasShrunk = false;
// It never waits, since a rest would move the cells too.
for (const end = Date.now() + 20e3; !hasShrunk && Date.now() < end; hasShrunk = size() < wanted) {
  for (let n = 0; n < 1000; n++) recent[0] = { n };
  await new Promise(resolve => setImmediate(resolve));
}
console.log(hasShrunk, new Set(kept).size, ballast[7].id);

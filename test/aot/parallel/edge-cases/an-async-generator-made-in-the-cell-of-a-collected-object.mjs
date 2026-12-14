// An async generator that takes the cell of a collected object keeps nothing of it: the collector visits the generator.
// An object of ten properties and an async generator take cells of one size, and the last word of the generator's
// cell says how many more values the collector finds behind it. Each object below leaves a large number there.
function fill(count) {
  const objects = [];
  for (let i = 0; i < count; i++)
    objects.push({ a: i, b: i, c: i, d: i, e: i, f: i, g: i, h: i, i: i, j: 0x7fffffff });
  return objects.length;
}

async function* numbers(limit) {
  for (let i = 0; i < limit; i++)
    yield i;
}

let sum = 0;
for (let round = 0; round < 3; round++) {
  sum += fill(2000);
  Bun.gc(true);
  const generators = [];
  for (let i = 0; i < 500; i++)
    generators.push(numbers(3));
  Bun.gc(true);
  for (const generator of generators) {
    for await (const value of generator)
      sum += value;
  }
}
console.log(sum);

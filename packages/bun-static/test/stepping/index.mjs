// Prints how much longer it takes to find the handles of the last of very many arrays than those of the first few.
const headers = { "content-type": "application/x-www-form-urlencoded" };
const form = await new Response("a=1&".repeat(1_600_000), { headers }).formData();
const [pairs, kept] = [form.entries().toArray(), []];
function timeWith(count) {
  while (kept.length < count) kept.push(pairs[kept.length]);
  let least = Infinity;
  for (let round = 0; round < 5; round++) {
    const start = performance.now();
    for (let n = count - 50_000; n < count; n++) kept[n] = pairs[n];
    least = Math.min(least, performance.now() - start);
  }
  return least;
}
const few = timeWith(50_000);
let most = 0;
for (let count = 200_000; count <= pairs.length; count += 100_000) most = Math.max(most, timeWith(count));
console.log("" + most / few);

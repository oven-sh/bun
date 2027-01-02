// default, parts, parts check
const count = 500000 * process.argv.length;
const queue = new Set();
for (let round = 0; round < 2; round++) {
  for (let n = 0; n < count; n++) queue.add(n);
  for (let n = 0; n < 1.5 * count; n++) {
    const first = queue.values().next().value;
    if (first !== n) throw new Error(first + " for " + n);
    queue.delete(first);
    queue.add(count + n);
  }
  if (new Set(queue).values().next().value !== 1.5 * count) console.log("the copy starts elsewhere");
  queue.clear();
}
console.log("done");

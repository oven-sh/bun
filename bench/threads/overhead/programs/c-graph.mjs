import { random } from "./lib/work.mjs";
import { parallelFor } from "./lib/parallel.mjs";
const r = random(7),
  graph = new Map(),
  names = Array.from({ length: 5000 }, (_, i) => "n" + i);
for (const name of names)
  graph.set(name, { name, edges: Array.from({ length: 5 }, () => names[Math.floor(r() * names.length)]) });
function farthest(start) {
  const depth = new Map([[start, 0]]),
    queue = [start];
  let most = 0;
  for (let i = 0; i < queue.length; i++)
    for (const to of graph.get(queue[i]).edges)
      if (!depth.has(to)) {
        depth.set(to, (most = depth.get(queue[i]) + 1));
        queue.push(to);
      }
  return most;
}
const found = [],
  lock = new Lock();
parallelFor(200, i => {
  const most = farthest(names[i]);
  lock.hold(() => found.push(most));
});
console.log(found.reduce((a, b) => a + b));

// An emptied queue points at the end of its storage, where a page of objects may begin.
const queues = Array.from({ length: 200 }, () => []);
const [nodes, lists] = [[], []];
let wrong = 0;
for (let round = 0; round < 4 * process.argv.length; round++) {
  for (const queue of queues) {
    for (let n = 0; n < 16 << round; n++) queue.push(n + 0.5);
    for (let n = 0; n < 600; n++) nodes.push({ n, round });
    for (let n = 0; queue.length; n++) if (queue.shift() !== n + 0.5) wrong++;
  }
  for (let n = 0; n < 1e6; n++) nodes[n % nodes.length] = { n, round };
  for (let n = 0; n < 400; n++) lists.push(new Array(16 << round).fill(0.25));
}
console.log(
  wrong,
  lists.every(list => list.every(x => x === 0.25)),
  nodes.at(-1).round,
);

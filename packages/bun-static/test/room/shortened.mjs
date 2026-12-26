import { readFileSync } from "node:fs";

const [count, length] = process.argv.slice(2).map(Number);
const [numbers, objects, texts, queues] = [[], [], [], []];
for (let n = 0; n < count; n++) {
  const [a, b, c, d] = [[], [], [], []];
  const text = "t" + n;
  for (let i = 0; i < length; i++) (a.push(i + 0.5), b.push({ n, i }), c.push(text), d.push(i));
  d.shift();
  a.length = b.length = c.length = d.length = n % 7;
  if (n % 3) (a.push(n), b.push({ n, i: -1 }), c.unshift("first"), d.unshift(n));
  (numbers.push(a), objects.push(b), texts.push(c), queues.push(d));
}
console.log(JSON.stringify([numbers.slice(-21), objects.slice(-21), texts.slice(-21), queues.slice(-21)]));

// In the middle of whatever walks the array.
for (const walk of [
  (list, cut) => list.map(cut),
  (list, cut) => list.filter(cut),
  (list, cut) => list.flatMap(cut),
  (list, cut) => [list.findLast(x => !x || !cut(x))],
  (list, cut) => [list.reduceRight((_, x) => cut(x))],
  (list, cut) => list.sort((x, y) => cut(y).i - x.i),
  (list, cut) => Array.from(list, cut),
  (list, cut) => [list[299], cut(list[298]), list[297]],
]) {
  const list = [];
  for (let i = 0; i < 300; i++) list.push({ i: i + count });
  console.log(JSON.stringify([walk(list, x => ((list.length = 2), x)), list]));
}

const reused = [];
for (let round = 0; round < 8; round++) {
  for (let i = 0; i < length; i++) reused.push("r" + round);
  reused.length = round;
  reused.length += 2;
  console.log(reused.join());
}
console.log(parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10);

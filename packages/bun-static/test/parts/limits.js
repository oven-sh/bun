// A time limit stops code that the profile has seen end.
import { runInThisContext } from "node:vm";

const one = () => 1;
function nested(list) {
  let sum = 0;
  for (const a of list) for (const b of list) for (const c of list) for (const d of list) sum += a + b + c + d;
  return sum;
}
const asks = o => o.set.has(o.next) || o.set.has(o.next);
const walks = o => o.list.some(o.test);
class Tree {
  get size() {
    return this.next ? this.next.size + this.next.size : one();
  }
}
const chain = (length, last, link) => Array.from({ length }).reduce(link, last);
const [asked, walked] = [
  { set: new Set(), next: 0 },
  { list: [0], test: Boolean },
];
const tree = length => chain(length, new Tree(), next => Object.assign(new Tree(), { next }));
for (let n = 0; n < 3000; n++) (nested([n, n]), asks(asked), walks(walked), tree(2).size);

const endless = [
  () => nested(Array(10000).fill(1)),
  () => asks(chain(80, asked, next => ({ set: { has: asks }, next }))),
  () => walks(chain(80, walked, next => ({ list: [next, next], test: walks }))),
  () => tree(80).size,
];
for (globalThis.spin of process.argv[2] ? endless : [])
  try {
    runInThisContext("spin()", { timeout: 20 });
  } catch (error) {
    console.log(error.code);
  }

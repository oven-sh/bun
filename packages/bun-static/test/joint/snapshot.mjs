// The first collection after a heap snapshot follows a chain through both heaps to the engine's compiled closures.
import "node:util";
import { runInThisContext as run } from "node:vm";

const link = run("next => ({ next })");
const makeClosures = run(`() => {
  const { promisify } = process.getBuiltinModule("util");
  return Array.from({ length: 1000 }, (_, n) => promisify(done => done(null, n)));
}`);
function makeChain() {
  let chain = makeClosures();
  for (let n = 0; n < 50; n++) chain = { next: link(chain) };
  return chain;
}
const turn = () => new Promise(setImmediate);
let wrong = 0;
for (let round = 0; round < 20; round++) {
  // Most of these die in the snapshot, and the next ones take their places.
  run("make => void (globalThis.few = make().filter((_, n) => n % 50 === 0), Bun.generateHeapSnapshot())")(
    makeClosures,
  );
  let chain = makeChain();
  await turn();
  Bun.gc(true);
  run("void (globalThis.litter = Array.from({ length: 5000 }, (_, n) => done => done(null, ~n)))");
  while (chain.next) chain = chain.next;
  for (let n = 0; n < chain.length; n++) if ((await chain[n]()) !== n) wrong++;
}
console.log(wrong);

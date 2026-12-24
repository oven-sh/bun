// usage: <case> <elements for each call> [depth]. Prints how it ended, the number of calls and the peak.
import { peak } from "./peak.mjs";

const [size, end] = [+process.argv[3], +(process.argv[4] ?? Infinity)];
const all = [];
let calls = 0;
const make = () => new Array(size).fill(calls + 0.5);
const count = n => (n ? count(n - 1) + 1 : 0);

function holds() {
  const held = make();
  if (++calls >= end) return 0;
  const result = holds();
  return result + Math.floor(held[result % size]);
}
function maps() {
  const held = make();
  return ++calls >= end ? 0 : [1].map(() => maps() + 1)[0] + held[calls % size];
}
function endsInMap() {
  all.push(make());
  return ++calls >= end ? 0 : [1].map(endsInMap);
}
function ignores() {
  const held = make();
  try {
    count(size % 7);
  } catch {}
  if (++calls < end) ignores();
  all[0] = held;
}
function gathers() {
  all.push(make());
  if (++calls < end) gathers();
}
function walks(link) {
  all.push(make());
  if (++calls < end) walks(link.next);
}
function drops() {
  all[0] = make();
  if (++calls < end) drops();
}
function loops(held) {
  all.push(held);
  return ++calls >= end ? 0 : loops(make());
}
function newChain() {
  let link = { next: null };
  for (let n = 0; n < end; n++) link = { next: link };
  return link;
}

const CASES = {
  holds,
  maps,
  endsInMap,
  ignores,
  gathers,
  drops,
  walks: () => walks(newChain()),
  loops: () => loops(make()),
};
let outcome = "returned";
for (let round = 0; round < 2; round++) {
  all.length = calls = 0;
  try {
    CASES[process.argv[2]]();
  } catch (error) {
    outcome = error.name;
  }
  if (outcome === "returned") break;
}
// All of the stack is there again.
console.log(outcome, calls, peak(), count(300000 + process.argv.length) > 0);

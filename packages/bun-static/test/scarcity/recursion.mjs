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
function lends(list) {
  all.push(make());
  if ((calls += list.length / size) < end) lends(make());
}
function wraps() {
  const held = make();
  try {
    if (++calls < end) wraps();
  } catch (error) {
    all[0] = [held.slice(0, 20), held];
    throw error;
  }
}
// It only allocates at the bottom.
function dives(n, a, b, c) {
  if (!n) return rests();
  const result = dives(n - 1, b / 3, c / 5, a + 1);
  return ((result * a + b) * c + n) % 7;
}
function rests() {
  for (let k = 0; k < 30000; k++) stirs(3);
  return 0;
}
function stirs(n) {
  if (n) stirs(n - 1);
  all[0] = make();
}
const divesAfter = endless => () => {
  try {
    endless();
  } catch {}
  dives(300000, 1, 2, size);
};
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
  wraps,
  lends: () => lends(make()),
  divesAfterHolds: divesAfter(holds),
  divesAfterIgnores: divesAfter(ignores),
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

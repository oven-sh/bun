// Each loop does one thing to operands that the compiler does not know.
import * as kinds from "./kinds.js";

const kept = [];
const diagonals = [], named = [];
const names = Array.from({ length: 2048 }, (_, i) => "d" + i);
for (let i = 0; i < 2048; i++) diagonals[~i] = named[names[i]] = 0;
const [none, one, nothing, record] = JSON.parse('[[], [["a", 1]], null, {"a":1,"b":2,"c":3,"d":4,"e":5,"f":6,"g":7,"h":8}]');

const loops = {
  "an array under names": i => (named[names[i & 2047]] = named[names[i & 2047]] + 1),
  "an array under negative indices": i => (diagonals[~(i & 2047)] = diagonals[~(i & 2047)] + 1),
  "a map of one entry": i => (kept[i & 1] = new Map(one)).size,
  "a map of no entries": i => (kept[i & 1] = new Map(none)).size,
  "a map of null": i => (kept[i & 1] = new Map(nothing)).size,
  "a set of null": i => (kept[i & 1] = new Set(nothing)).size,
  "the entries of a record": i => (kept[i & 1] = Object.entries(record)).length,
  "the values of a namespace": i => (kept[i & 1] = Object.values(kinds)).length,
  "the entries of a namespace": i => (kept[i & 1] = Object.entries(kinds)).length,
};

function run(name, turns) {
  const turn = loops[name];
  let sum = 0;
  for (let i = 0; i < turns; i++) sum = (sum + turn(i)) | 0;
  console.log(name, sum, kept.length);
}
if (process.argv[3]) run(process.argv[3], Number(process.argv[4]));
else for (const name in loops) run(name, 5000);

import { peak } from "./peak.mjs";

const names = Array.from({ length: 99 }, (_, n) => "name " + n * process.argv.length);
const make = {
  // A move would give each of them its own characters.
  slices: n =>
    Buffer.alloc(1e6, n + ",")
      .toString("latin1")
      .slice(1, 7e5),
  // It would list all their places.
  references: n => Array.from({ length: 1 << 17 }, (_, k) => names[(n + k) % 99]),
}[process.argv[2]];
const kept = Array.from({ length: 160 }, (_, n) => make(n));
let garbage;
for (let turn = 0; turn < 15000; turn++) {
  garbage = Array.from({ length: 3000 }, (_, n) => ({ n, turn }));
  await new Promise(setImmediate);
}
// It only rests after a second without any work.
await new Promise(done => setTimeout(done, 4000));
const most = peak();
console.log(garbage.length && kept.every((item, n) => item.at(-1) === make(n).at(-1)) && most);

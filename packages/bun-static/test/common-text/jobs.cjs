// Flat strings of the engine that cross in one job after another. In between, their copies are merged, compressed or shelved.
function engine(take, pause) {
  function textOf(n) {
    const bytes = Buffer.alloc(40000, "a");
    return ((bytes[1002] = n % 100), bytes.toString("latin1"));
  }
  const texts = [0, 0, 1, 1, 2, 3].map(textOf);
  pause(round => {
    // It may get the address that a copy has left.
    take(textOf(round));
    for (const text of texts) take(text);
  });
}
let hash = 0;
const kept = [];
function take(text) {
  hash = (hash * 31 + text.charCodeAt(1002) + (kept[hash & 15]?.charCodeAt(1002) ?? 0)) % 1000003;
  kept[hash & 15] = text;
}
function pause(job, round = 0) {
  job(round);
  if (round < 300) setImmediate(pause, job, round + 1);
  else console.log(hash);
}
// The comment leaves the text to the engine.
require("node:vm").runInThisContext(`/* bun:jsc */ (${engine})`)(take, pause);

// Flat strings of the engine that cross over and over. Takes their length, the rounds, the calls in each, and whether to keep any.
function engine(take, pause) {
  const [length, rounds, calls] = process.argv.slice(2).map(Number);
  // Neighbors only differ in a character that is no sample.
  function textOf(n) {
    const bytes = Buffer.alloc(length + (n & 6), "a");
    return ((bytes[1002] = 48 + (n & 1)), bytes.toString(n & 6 ? "latin1" : "utf16le"));
  }
  const texts = (process.argv[5] ? [0, 0, 1, 2, 2, 3, 4] : [2, 3, 4]).map(textOf);
  for (let round = 1; round <= rounds; round++) {
    for (let n = 0; n < calls; n++) take(texts[n % texts.length]);
    // The next one may get its address.
    texts.shift();
    if (round % 2) Bun.gc(true);
    texts.push(textOf((round * round) % 23));
    // Those become atoms, with the characters of an equal one.
    if (round % 16 === 0) texts.keys = { [textOf(2)]: 1, [texts[2]]: 2, [texts[4]]: 3 };
    pause(round);
  }
}
let hash = 0;
let kept = [];
function take(text) {
  hash = (hash * 31 + text.length + text.charCodeAt(501) + text.charCodeAt(1002)) % 1000003;
  if (process.argv[5]) kept[hash & 63] = text;
}
function pause(round) {
  console.log(hash);
  if (round % 5 === 0) kept = [];
}
// The comment leaves the text to the engine.
require("node:vm").runInThisContext(`/* bun:jsc */ (${engine})`)(take, pause);

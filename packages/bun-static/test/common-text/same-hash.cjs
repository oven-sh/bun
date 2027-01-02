// Some strings go to the engine in turn, and are kept there. Without a seed, all of them have the same hash.
// The comment leaves the text to the engine.
const engine = require("node:vm").runInThisContext(`/* bun:jsc */ {
  const kept = [];
  ({
    keep: text => void kept.push(text),
    wrong: () => kept.filter((text, n) => text.charCodeAt(4) !== n % 100).length,
  });
}`);
const texts = Array.from({ length: 100 }, (_, n) => {
  const bytes = Buffer.alloc(10_000, "a");
  // These are the words of XXH3's key for those places. Of the word after each, only the sum counts.
  bytes.writeUInt32LE(0x396cfeb8, 0);
  bytes.writeUInt32LE(n, 4);
  bytes.writeUInt32LE(0x2c81017c, 64 + 0);
  bytes.writeUInt32LE(100 - n, 64 + 4);
  return bytes.latin1Slice();
});
if (new Set(texts.map(text => Bun.hash.xxHash3(Buffer.from(text, "latin1")))).size > 1)
  throw new Error("The hashes differ");
for (let n = 0; n < 150_000; n++) engine.keep(texts[n % 100]);
const megabytes = /VmHWM:\s*(\d+)/.exec(require("node:fs").readFileSync("/proc/self/status"))[1] >> 10;
console.log(engine.wrong(), megabytes > process.env.MOST_MEGABYTES && megabytes);

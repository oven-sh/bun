// Long strings of the engine, in a heap that is nearly full. Each case runs in a process of its own.
import assert from "node:assert";
import vm from "node:vm";

const MB = 2 ** 20;
const LENGTH = 96 * MB;
const ballast = [];
function leave(megabytes) {
  try {
    while (ballast.length < 256) ballast.push(new Uint8Array(16 * MB));
  } catch {}
  ballast.fill(null, -megabytes / 16);
}
const engine = vm.runInThisContext(`length => {
  const text = "a".repeat(length);
  return {
    text,
    list: [text],
    result: () => text,
    // Equal ones would be copied only once.
    numbered: n => String(n).padEnd(length, "a"),
    rope: () => text.slice(1) + "字",
    now: async () => text,
    later: () => new Promise(resolve => setImmediate(resolve, text)),
    call: f => f(text),
    pieces: f => f(...Array(12).fill(text.slice(0, length / 12))),
    same: x => x,
  };
}`)(LENGTH);

const lengthOf = text => text.length;
const bytes = Buffer.alloc(LENGTH + 4, "a");
(bytes.write('["'), bytes.write('"]', LENGTH + 2));
const ways = {
  result: () => engine.result().length,
  rope: () => engine.rope().length,
  member: () => engine.text.length,
  element: () => engine.list[0].length,
  argument: () => engine.call(lengthOf),
  arguments: () => engine.pieces((...all) => all.length * all[11].length),
  "fulfilled promise": async () => (await engine.now()).length,
  "pending promise": () => engine.later().then(lengthOf),
  "two reactions": () => new Promise((resolve, reject) => engine.later().then(x => resolve(x.length), reject)),
  text: async () => (await new Response(bytes).text()).length - 4,
  JSON: async () => (await new Response(bytes).json())[0].length,
};
async function check(way) {
  // This way leaves a stale word near 2 ** 31, which would keep a string that lies there.
  if (way === ways["fulfilled promise"]) while (ballast.length < 40) ballast.push(new Uint8Array(16 * MB));
  const own = bytes.toString("latin1", 0, LENGTH / 2);
  // The second read of a member needs no request.
  assert.equal(await way(), LENGTH);
  Bun.gc(true);
  leave(32);
  await assert.rejects(async () => way(), /Out of memory/);
  assert(engine.same(own) === own);
  // Only a collection finds this room.
  ballast.fill(null, 40, 80);
  for (let n = 0; n < 10; n++) assert.equal(await way(), LENGTH);
  console.log("done");
}
// A string fits where another of its length has been.
function fillGap() {
  const kept = [];
  leave(960);
  assert.throws(() => {
    for (;;) kept.push(engine.numbered(kept.length));
  }, /Out of memory/);
  kept[2] = kept[4] = kept[6] = "";
  assert.equal(engine.numbered(kept.length).length, LENGTH);
  assert.equal(kept.filter(text => text.endsWith("a")).length, kept.length - 3);
  console.log("done");
}
if (process.argv[2]) setTimeout(process.argv[2] === "gap" ? fillGap : check, 0, ways[process.argv[2]]);
else console.log([...Object.keys(ways), "gap"].join("\n"));

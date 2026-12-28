// The storage of detached views counts towards a joint collection, but only once, and only if that could free it.
import vm from "node:vm";

const engine = vm.runInThisContext(`{
  const kept = [];
  ({ take: view => view.buffer.transfer().byteLength, keep: x => void kept.push(x), see: x => typeof x });
}`);
const turn = () => new Promise(setImmediate);

async function giveAway() {
  for (let n = 0; n < 10_000; n++) {
    engine.take(new Uint8Array(1 << 16));
    if (n % 16 === 0) await turn();
  }
}
function leaveViews() {
  const buffer = new ArrayBuffer(1 << 20);
  engine.keep({ views: Array.from({ length: 1000 }, (_, at) => new Uint8Array(buffer, at, 1)) });
  return buffer.transfer();
}
async function workOn(moved) {
  const ring = new Array(200_000).fill(null);
  for (let round = 0, at = 0; round < 100; round++) {
    for (let n = 0; n < 100_000; n++) ring[at++ % ring.length] = { n, list: [round, n] };
    (engine.see({ round }), await turn());
  }
  console.log(ring.length, moved.byteLength);
}
await (process.argv[2] === "given away" ? giveAway() : workOn(leaveViews()));

// Passes views back and forth at random, and prints what each side sees of them.
import { promisify } from "node:util";
import { createContext, runInThisContext } from "node:vm";
import { gzip } from "node:zlib";
import { newSide } from "./side.mjs";
import source from "./side.mjs?text" with { type: "text" };

let seed = Number(process.argv[2]);
const random = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
const [SLOTS, COUNT] = [[8, 40, 200][seed % 3], Number(process.argv[3])];
// The bridge is more careful once there is another realm.
if (seed & 1) createContext();
const sides = [newSide(), runInThisContext(`(${source.replace("export ", "")})`)()];
for (const side of sides) side.begin(SLOTS);
const zip = promisify(gzip);
const zipInEngine = runInThisContext(
  `(x, done) => process.getBuiltinModule("node:zlib").gzip(x, (error, bytes) => done(bytes.toString("hex")))`,
);
// prettier-ignore
const WEIGHTS = {
  make: 40, drop: 5, look: 30, write: 10, fill: 3, find: 8, findBuffer: 1, buffer: 2, slice: 3, detach: 1, note: 2, noted: 10,
  refer: 2, referred: 8, churn: 2, copy: 20, move: 40, show: 5, visit: 5, collect: 2, wait: 3, zip: 1,
};
const NAMES = Object.entries(WEIGHTS).flatMap(([name, count]) => Array(count).fill(name));

function step(name, side, other, at, a, b) {
  if (name === "collect") return void Bun.gc(a % 4 > 0);
  if (name === "show") return other.describe(side.get(at));
  // The program only learns that the engine has detached a buffer when that crosses again.
  if (name === "detach") return sides[1].describe(side.step(name, at, a, b));
  if (name === "visit") return side.visit(at, x => (other.set(a % SLOTS, x), other.step("find", a % SLOTS, 0, 0)));
  if (name !== "copy" && name !== "move") return side.step(name, at, a, b);
  other.set(a % SLOTS, side.get(at));
  if (name === "move") side.step("drop", at, 0, 0);
}
// A native job holds it for a while.
async function zipped(x, isInEngine) {
  if (!x?.length) return;
  const text = isInEngine ? new Promise(done => zipInEngine(x, done)) : zip(x).then(bytes => bytes.toString("hex"));
  return (await text).slice(-16);
}
for (let n = 0; n < COUNT; n++) {
  const [name, side, at, a, b] = [NAMES[random(NAMES.length)], random(2), random(SLOTS), random(1e6), random(1e6)];
  let result;
  if (name === "wait") await new Promise(setImmediate);
  else if (name === "zip") result = await zipped(sides[side].get(at), a & 1);
  else result = step(name, sides[side], sides[1 - side], at, a, b);
  if (result !== undefined) console.log(`${n} ${name} ${side} ${at} ${result}`);
}

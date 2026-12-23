// As endings.mjs, with only what a program has without the system library.
import { numbersFrom, spin } from "./random.mjs";

const [first, engineAt] = [+process.argv[2], +process.argv[3]];
const startEngine = () => void new Bun.Transpiler();
let steps = 0;
function step(text) {
  if (++steps === engineAt) startEngine();
  console.log(text);
}
process.nextTick(() => {});
if (!engineAt) startEngine();

const ways = [
  f => (setTimeout(f, 1), spin()),
  f => (setTimeout(f, 1), spin()),
  f => (setTimeout(f, 1).unref(), spin()),
  f => process.nextTick(f),
  f => queueMicrotask(f),
  f => void setImmediate(f),
  f => void setImmediate(f),
  f => void setImmediate(f).unref(),
];
/** Otherwise the acts have immediates. */
const hasRejections = first % 4 < 2;
const unhandled = [];
function act(name, seed, depth) {
  const below = numbersFrom(seed);
  if (below(6)) while (unhandled.length) unhandled.pop().catch(() => {});
  if (hasRejections && !below(6)) unhandled.push(Promise.reject(name));
  for (let n = depth && 1 + below(2); n--;) {
    const [kind, next] = [below(ways.length - (hasRejections ? 3 : 0)), below(1e6)];
    const child = `${name}/${kind}.${n}`;
    ways[kind](() => (step(child), act(child, next, depth - 1)));
  }
}

const below = numbersFrom(first + 999);
act("top", first, 1 + below(3));
if (first % 2) {
  for (let n = below(4); n--;) await new Promise(resolve => ways[below(ways.length)](() => resolve()));
  (step("end"), act("end", first + 5, 2));
  if (!below(5)) throw "top";
}

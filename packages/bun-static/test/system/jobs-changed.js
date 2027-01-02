// The shortcuts for promises give way when the program could see a step.
import { checkpoint, log } from "./common.js";

let seen = [];
const note = x => void (seen[seen.length] = x);
async function* two() {
  yield 1;
  yield Promise.resolve(2);
}
const GENERATOR = Object.getPrototypeOf(two.prototype);
const adopt = async p => p;
const USES = [
  p => Promise.all([p, 2, {}]),
  p => Promise.all([, p]),
  p => Promise.all([]),
  p => Promise.race([p, 2]),
  p => Promise.resolve(p),
  p => p.catch(() => {}),
  p => p.then(),
  adopt,
  async () => {
    for (let n = 0; n < 3; n++) note(await adopt(n));
  },
  async () => {
    for await (const x of two()) note(x);
  },
  async () => {
    for await (const x of (async function* () {
      yield* two();
    })())
      note(x);
  },
];
for (const [o, key] of [
  [undefined, "then"],
  [undefined, "constructor"],
  [Promise, "resolve"],
  [Promise.prototype, "then"],
  [Promise.prototype, "constructor"],
  [Promise, Symbol.species],
  [Array.prototype, "then"],
  [Array.prototype, Symbol.iterator],
  [GENERATOR, "next"],
  [two.prototype, Symbol.asyncIterator],
]) {
  for (const use of USES) {
    // Following a plain promise does not look for its species.
    if (use === adopt && o && (key === "constructor" || key === Symbol.species)) continue;
    const p = Promise.resolve(1);
    const target = o ?? p;
    const [before, value] = [Object.getOwnPropertyDescriptor(target, key), target[key]];
    const restore = () => (before ? Object.defineProperty(target, key, before) : delete target[key]);
    let result;
    await new Promise(resolve => {
      queueMicrotask(() => {
        Object.defineProperty(target, key, { get: () => (note("get"), value), configurable: true });
        ((seen = []), (result = use(p)));
        const wait = n => (n ? queueMicrotask(() => wait(n - 1)) : (restore(), resolve()));
        wait(30);
      });
    });
    log(String(key), USES.indexOf(use), seen.join(), await result);
  }
  if (key === "resolve") checkpoint();
}

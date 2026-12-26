const one = process.argv.length - 1;
function attempt(name, f) {
  try {
    console.log(name, `${f()}`);
  } catch (error) {
    console.log(name, error.name, error.message);
  }
}

const count = (...all) => all.length;
class Counter {
  constructor(...all) {
    this.count = all.length;
  }
}
class Heir extends Counter {}
for (const length of [1000, 2 ** 20 + one]) {
  const list = new Array(length).fill(one);
  attempt("spread", () => count(...list));
  attempt("apply", () => count.apply(null, list));
  attempt("new", () => new Heir(...list).count);
  attempt("max", () => Math.max(...list));
  attempt("push", () => [0].push(...list));
}

let text = "ab".repeat(one);
try {
  for (;;) text += text;
} catch (error) {
  console.log(error.name, error.message, text.length >= 2 ** 28);
}
text = "";

attempt("no new", () => [one].map(Uint8Array));
const empty = Object.freeze([one].slice(1));
attempt("pop", () => empty.pop());
attempt("shift", () => empty.shift());
attempt("splice", () => empty.splice(0, 0));
attempt("sealed", () => Object.seal([one].slice(1)).pop());

for (const list of [[], [undefined], [one]]) {
  const [a = list.push(7, 8, 9), b, ...rest] = list;
  console.log(`${a} ${b} ${rest}`);
}

// More symbols than there is room for. Each of those that are kept is only in one place.
const [listed, mapped, keyed, captured] = [[], new Map(), {}, []];
const local = Symbol(`local ${one}`);
let clashes = 0;
for (let i = 0; i < 9e6 * one; i++) {
  const symbol = i % 1000 < 4 ? Symbol(`number ${i}`) : Symbol();
  if (symbol === local || mapped.has(symbol) || symbol in keyed) clashes++;
  if (i % 1e6 === 0) listed.push(symbol);
  if (i % 1e6 === 1) mapped.set(symbol, i);
  if (i % 1e6 === 2) keyed[symbol] = i;
  if (i % 1e6 === 3) captured.push(() => symbol);
}
for (const symbols of [
  [local],
  listed,
  [...mapped.keys()],
  Object.getOwnPropertySymbols(keyed),
  captured.map(f => f()),
])
  console.log(clashes, symbols.map(symbol => symbol.description).join());

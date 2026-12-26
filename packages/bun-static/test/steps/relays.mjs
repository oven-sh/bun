// Chains of `yield*`, whose outer frames stay suspended while the innermost generator runs.
let seed = 1;
const below = n => (seed = (seed * 48271) % 0x7fffffff) % n;
let [log, shared] = [[], []];
const show = x => (x instanceof Error ? x.name : JSON.stringify(x));
function attempt(g, method = ["next", "next", "next", "next", "next", "next", "return", "throw"][below(8)]) {
  try {
    log.push(show(g[method](below(100))));
  } catch (error) {
    log.push(`thrown ${show(error)}`);
  }
}
const share = g => (shared.push(g), g);
function* even(depth) {
  for (let n = below(4); n--;) {
    const choice = below(depth ? 14 : 6);
    if (choice < 2) log.push(yield depth);
    else if (choice === 2) log.push(new Error().stack.match(/(?<=at )(even|odd|guarded|attempt)\b/g)?.join("<"));
    else if (choice === 3) attempt(shared[below(shared.length)]);
    else if (choice === 4) below(4) ? yield* [1, 2] : null.fails;
    else if (choice === 5) below(4) ? yield {} : (shared[below(shared.length)].other = 1);
    else if (choice < 9) log.push(yield* odd(depth - 1));
    else if (choice < 11) log.push(yield* share(even(depth - 1)));
    else if (choice < 13) log.push(yield* guarded(depth - 1));
    else log.push(yield* shared[below(shared.length)]);
  }
  return `even ${depth}`;
}
function* odd(depth) {
  return `odd ${yield* even(depth)}`;
}
function* guarded(depth) {
  try {
    return yield* even(depth);
  } catch (error) {
    yield `caught ${show(error)}`;
  } finally {
    log.push(yield* even(depth));
  }
}
Error.stackTraceLimit = 200;
for (let n = 0; n < 3000; n++) {
  [log, shared] = [[n], []];
  const g = share(guarded(below(6)));
  for (let steps = 20; steps--;) below(6) ? attempt(g, "next") : attempt(shared[below(shared.length)]);
  console.log(log.join().replaceAll(',{"done":true}', "."));
}

function* deep(n) {
  yield n;
  if (n) yield* deep(n - 1);
}
console.log([...deep(500)].length);
function* endless() {
  yield* endless();
}
attempt(endless(), "next");
console.log(log.at(-1));

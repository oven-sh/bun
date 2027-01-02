const attempt = f => {
  try {
    return f();
  } catch (error) {
    return error.name;
  }
};
function* early() {
  try {
    yield 1;
    yield 2;
  } finally {
    console.log("finally");
  }
}
early.prototype.extra = "extra";
const shared = Object.getPrototypeOf(early).prototype;
shared.sum = function () {
  return [...this].reduce((a, b) => a + b);
};
console.log("start");

const make = () =>
  function* () {
    yield* [1, 2, 3];
  };
const [one, two] = [make(), make()];
console.log(early().extra, early().sum(), one().sum(), one() instanceof one, one() instanceof two);
console.log(Object.getPrototypeOf(Object.getPrototypeOf((function* () {})())) === shared, `${one()}`);
console.log(Object.getPrototypeOf(shared) === Iterator.prototype, shared.constructor === Object.getPrototypeOf(one));
one.prototype.next = () => ({ done: true });
console.log(
  [...one()],
  [...two()],
  two()
    .map(x => x * 2)
    .toArray(),
);
for (const x of early()) {
  early.prototype.return = () => (console.log("own return"), {});
  break;
}
const running = two();
for (const x of running) console.log(x, Object.setPrototypeOf(running, null) === running);
two.prototype = {};
console.log(
  attempt(() => [...two()]),
  shared.next.call(two()),
  attempt(() => shared.next.call(Object.create(one()))),
);
two.prototype = null;
console.log(Object.getPrototypeOf(two()) === shared);

async function* ticks() {
  yield 1;
}
const { next } = ticks.prototype;
ticks.prototype.next = function () {
  return (console.log("own next"), next.call(this));
};
for await (const x of ticks()) console.log(x, ticks() instanceof ticks);
console.log(await next.call({}).catch(error => error.message));

let conversions = 0;
const counts = { a: 1 };
counts[{ toString: () => (conversions++, "a") }] += await 1;
console.log(counts, conversions);

// Each tier steps the generators of the other.
{
  function* pairs() {
    yield ["a", String(process.argv.length)];
  }
  const theirs = (0, eval)("/* bun:jsc */ (function* (other) { yield* other; yield other.next().done; })");
  console.log([...theirs(pairs())], theirs([1]).next(), Array.from(theirs([2].values())), [...new Headers(pairs())]);
  console.log(Object.getPrototypeOf(theirs.prototype) === Object.getPrototypeOf(pairs.prototype));
  for (const x of theirs(pairs())) if (x) break;
  console.log(theirs(pairs()).map(String).toArray());
}

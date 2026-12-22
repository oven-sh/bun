// An untyped package and a program of it (coroutines): iterators and generators by hand: lazy chains, closing, delegation, coroutines, walkers, asynchronous streams
const lib = require("./index.js");
function say() {
  console.log(Array.prototype.join.call(arguments, " "));
}
const s = new lib.Scheduler();
s.spawn(
  "A",
  function* (n) {
    for (let i = 0; i < n; i++) {
      yield "a" + i;
      yield 2;
    }
    return n * n;
  },
  3,
)
  .spawn("B", function* () {
    try {
      yield 1;
      yield new Error("inside");
    } catch (e) {
      yield "caught " + e.message;
    } finally {
      yield "cleanup";
    }
    return (yield { ask: 1 }) + "!";
  })
  .spawn("C", function* () {
    yield 3;
    this.spawn(
      "D",
      function* (x) {
        yield x;
        throw new Error("D fails " + this.now);
      },
      "from C",
    );
    yield 1;
    const who = yield { ask: true };
    yield* (function* () {
      yield "inner " + who;
      return 5;
    })();
  });
s.run().forEach(l => say(l));
say(s.now, s.tasks.length);
(async () => {
  const out = [];
  async function* ticks(n, name, wait) {
    try {
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < wait; k++) await null;
        yield name + i;
      }
    } finally {
      out.push("end " + name);
    }
  }
  const got = [];
  for await (const x of lib.merge(ticks(4, "p", 1), ticks(3, "q", 5), [1, 2])) got.push(x);
  say(got.length, got.slice().sort().join(), out.join());
  out.length = 0;
  let n = 0;
  for await (const x of lib.merge(ticks(9, "r", 1), ticks(9, "s", 2))) {
    if (++n === 5) break;
  }
  say(n, out.sort().join());
  try {
    for await (const x of lib.merge(
      (async function* () {
        yield 1;
        throw new TypeError("in a source");
      })(),
      ticks(3, "t", 3),
    ))
      say(x);
  } catch (e) {
    say(e.name, e.message, out.join());
  }
})();

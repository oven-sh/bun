import { AsyncLocalStorage } from "node:async_hooks";
const als = new AsyncLocalStorage(),
  s = () => String(als.getStore());

const cases = {
  async afterAwait(log) {
    async function* g() {
      await 0;
      als.enterWith("in");
      yield 1;
      log("g", s());
      yield 2;
      als.enterWith("end");
    }
    for await (const x of g()) log(x, s());
    log(s());
  },
  async beforeAwait(log) {
    async function* g() {
      als.enterWith("in");
      yield 1;
      await 0;
      als.enterWith("in2");
      yield 2;
    }
    for await (const x of g()) log(x, s());
    log(s());
  },
  async throws(log) {
    async function* g() {
      await 0;
      als.enterWith("in");
      throw 1;
    }
    try {
      for await (const x of g()) log(x, s());
    } catch {
      log(s());
    }
  },
  async delegates(log) {
    async function* g() {
      await 0;
      als.enterWith("in");
      yield 1;
      await 0;
      als.enterWith("in2");
    }
    async function* h() {
      yield* g();
      log("h", s());
    }
    for await (const x of h()) log(x, s());
    log(s());
  },
  async nested(log) {
    async function* g() {
      await 0;
      als.enterWith("in");
      yield 1;
    }
    async function* h() {
      for await (const x of g()) {
        log("h", s());
        yield x;
      }
    }
    for await (const x of h()) log(x, s());
    log(s());
  },
  async byHand(log) {
    async function* g() {
      await 0;
      als.enterWith("in");
      yield 1;
    }
    await g().next();
    log(s());
  },
  async sync(log) {
    function* g() {
      als.enterWith("in");
      yield 1;
      als.enterWith("in2");
      yield Promise.resolve(2);
    }
    for await (const x of g()) log(x, s());
    log(s());
  },
  async syncCloses(log) {
    function* g() {
      try {
        yield Promise.reject(1);
      } finally {
        als.enterWith("closing");
      }
    }
    try {
      for await (const x of g()) log(x, s());
    } catch {
      log(s());
    }
  },
  async twoLoops(log) {
    async function* g() {
      for (let i = 0; i < 4; i++) {
        await 0;
        yield i;
      }
    }
    const it = g();
    await Promise.all(
      ["a", "b"].map(n =>
        als.run(n, async () => {
          for await (const x of it) log(n, x, s());
          log(n, s());
        }),
      ),
    );
  },
  async breaks(log) {
    async function* g() {
      try {
        await 0;
        als.enterWith("in");
        yield 1;
      } finally {
        await 0;
        als.enterWith("finally");
      }
    }
    for await (const x of g()) break;
    log(s());
  },
  async timer(log) {
    async function* g() {
      await new Promise(r => setImmediate(r));
      als.enterWith("in");
      yield 1;
    }
    for await (const x of g()) log(x, s());
    log(s());
  },
  async exits(log) {
    async function* g() {
      await 0;
      als.disable();
      yield 1;
    }
    for await (const x of g()) log(x, s());
    log(s());
  },
  async fromAsync(log) {
    async function* g() {
      await 0;
      als.enterWith("in");
      yield 1;
    }
    await Array.fromAsync(g(), x => log(x, s()));
    log(s());
  },
};
// Compiled code begins to track the context at the first store, which here is in the middle of a step.
{
  const l = [];
  await (async () => {
    await 0;
    await cases.afterAwait((...a) => l.push(a.join(":")));
  })();
  console.log("first", l.join(" "));
}
for (const name in cases) {
  const l = [];
  await als.run("out", () => cases[name]((...a) => l.push(a.join(":"))));
  console.log(name, l.join(" "));
}
async function* g() {
  await 0;
  als.enterWith("in");
  yield 1;
}
for await (const x of g()) console.log("module", s());

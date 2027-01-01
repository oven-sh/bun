// Threads of one VM end while the bundler posts requests for a plugin to it. With few cores the two rarely meet.
import assert from "node:assert";

using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
const { hostname, port } = server;
const files = { "/entry.js": Array.from({ length: 3000 }, (_, i) => `import "m${i}";`).join("") };
const count = 50;

for (let round = 0, end = performance.now() + 1000; round < 20 && performance.now() < end; round++) {
  const state = { closing: 0, requests: 0 };
  const ranOn = [];

  async function leaveSocketOpen(index) {
    function close() {
      setImmediate(() => (ranOn[index] = Thread.current));
      Atomics.add(state, "closing", 1);
      Atomics.wait(state, "requests", 0);
    }
    (await Bun.connect({ hostname, port, socket: { data() {}, close } })).unref();
  }

  function resolve({ path }) {
    if (Atomics.add(state, "requests", 1) < count) {
      Atomics.notify(state, "requests");
      // Gives way to the next Thread, with the other requests still to come.
      Atomics.wait(state, "closing", count, 0.001);
    }
    return { path, external: true };
  }

  const threads = Array.from({ length: count }, (_, i) => new Thread(leaveSocketOpen, i));
  for (const deadline = performance.now() + 30_000; Atomics.load(state, "closing") < count; await Bun.sleep(1))
    assert(performance.now() < deadline, `only ${state.closing} Threads of round ${round} are closing`);
  const plugins = [{ name: "external", setup: build => build.onResolve({ filter: /^m\d/ }, resolve) }];
  await new Thread(() => Bun.build({ entrypoints: ["/entry.js"], files, plugins })).asyncJoin();
  for (const [index, thread] of threads.entries()) {
    await thread.asyncJoin();
    assert(ranOn[index] === thread, `a Thread of round ${round} has not run its immediate`);
  }
}
console.log("ok");

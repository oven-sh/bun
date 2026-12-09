// In which order ports and channels are told their news, and what goes before the immediates.
require("node:worker_threads");
const pair = () => (({ port1, port2 }) => [port1, port2])(new MessageChannel());
let seen = [];
const note = x => void seen.push(x);
const on = (port, name, type = "message") => port.on(type, data => (note(name + (type === "close" ? "X" : data)), process.nextTick(note, "t"), undefined));
const ends = all => Object.entries(all).forEach(([name, port]) => on(port, name, "close"));
process.on("unhandledRejection", reason => note("rejected" + reason));
const cases = {
  "listen, close": ({ a, b }) => (ends({ b, a }), a.close()),
  "close, listen": ({ a, b }) => (a.close(), ends({ b, a })),
  "close, post": ({ a, b, c, d }) => (ends({ a, b }), on(d, "d"), a.close(), c.postMessage(1)),
  "post, close, post": ({ a, b, c, d }) => (ends({ a, b }), on(d, "d"), c.postMessage(1), a.close(), c.postMessage(2)),
  "post and leave": ({ a, b }) => (ends({ a, b }), on(b, "b"), a.postMessage(1), a.postMessage(2), a.close()),
  "two channels": ({ a, b, c, d }) => (ends({ a, b, c, d }), d.close(), a.close()),
  "in a listener": ({ a, b, c, d }) => (ends({ a, b }), on(d, "d"), d.once("message", () => (a.close(), c.postMessage(3))), c.postMessage(1), c.postMessage(2)),
  "in its own listener": ({ a, b }) => (ends({ a, b }), on(b, "b"), b.once("message", () => b.close()), a.postMessage(1), a.postMessage(2)),
  "the sender in a listener": ({ a, b }) => (ends({ a, b }), on(b, "b"), b.once("message", () => a.close()), a.postMessage(1), a.postMessage(2)),
  "at the end of another": ({ a, b, c, d }) => (ends({ a, b, c, d }), a.once("close", () => c.close()), a.close()),
  "lost on the way": ({ a, b, c, d }) => (ends({ a, b, d }), c.close(), c.postMessage(1, [a])),
  "passed on": ({ a, b, c, d }) => (b.on("message", m => (note("b" + m), Promise.reject(m), c.postMessage(2), undefined)), on(d, "d"), a.postMessage(1)),
  "a call that follows up": ({ a, b }) => {
    b.on("message", () => {
      const client = new Bun.RedisClient("redis://127.0.0.1:1");
      queueMicrotask(() => note("job"));
      client.get("a").catch(() => {});
      client.close();
      note("listener");
    });
    a.postMessage(1);
  },
  "waiter, module, server"() {
    const cell = new Int32Array(new SharedArrayBuffer(4));
    Atomics.waitAsync(cell, 0, 0).value.then(note);
    Atomics.notify(cell, 0);
    WebAssembly.compile(new Uint8Array(1)).catch(() => note("module"));
    Bun.serve({ port: 0, fetch() {} }).stop().then(() => setImmediate(note, "stopped"));
    (async () => (await 0, await 0, await 0, note("jobs")))();
  },
  references: ({ a, b }) => (on(b, "b"), a.close(), note(b.hasRef()), setImmediate(() => note(b.hasRef()))),
  broadcast({ a, b }) {
    const [x, y, z] = [1, 2, 3].map(() => new BroadcastChannel("turns"));
    y.onmessage = e => (note("y" + e.data), process.nextTick(note, "t"), e.data === 1 && y.postMessage(5));
    z.onmessage = e => note("z" + e.data);
    x.onmessage = e => note("x" + e.data);
    ends({ a }), on(b, "b"), x.postMessage(1), a.postMessage(2), x.postMessage(3), a.close();
    return () => [x, y, z].forEach(each => each.close());
  },
};
const from = { timer: go => setTimeout(go, 1), immediate: setImmediate, message: go => (([a, b]) => (a.once("message", go), b.postMessage(0)))(pair()) };
const turns = async count => {
  while (count-- > 0) await new Promise(setImmediate);
};
const dispatched = target => {
  let count = 0;
  target.addEventListener("x", () => count++, { once: true });
  return [target.dispatchEvent(new Event("x")), count].join();
};
(async () => {
  for (const [place, start] of Object.entries(from)) {
    for (const [name, run] of Object.entries(cases)) {
      const [[a, b], [c, d]] = [pair(), pair()];
      await new Promise(start);
      const end = run({ a, b, c, d });
      setImmediate(note, "immediate");
      await turns(6);
      console.log(place, name + ":", seen.join(" "));
      for (const port of [a, b, c, d]) port.removeAllListeners(), port.close();
      if (typeof end === "function") end();
      await turns(3);
      seen = [];
    }
  }
  let made = 0;
  const make = () => (([a, b]) => ((a.onmessage = () => (a.close(), ++made < 20 && make())), b.postMessage(0)))(pair());
  await new Promise(setImmediate);
  make();
  await turns(1);
  console.log("rounds in a turn", made);
  await turns(4);

  const [[a, b], [c, d], [e, f]] = [pair(), pair(), pair()];
  b.on("message", () => {});
  a.close();
  c.postMessage(0, [e]);
  console.log("closed", dispatched(a), "left", dispatched(b), "gone", dispatched(e));
  await turns(3);
  console.log("left", dispatched(b), c.postMessage(0, [b]), dispatched(b));
  const worker = new Worker("data:text/javascript,");
  worker.dispatchEvent = c.dispatchEvent = () => console.log("never");
  await new Promise(done => (worker.addEventListener("close", done), c.close()));
  delete worker.dispatchEvent;
  await turns(1);
  console.log("over", dispatched(worker));
  for (const port of [d, f]) port.close();
})();

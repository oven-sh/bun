// A message is cut, by the program or by the engine, after some of its values have had effects.
import http from "node:http";
import vm from "node:vm";
import { attempt } from "./room.mjs";

const engine = vm.runInThisContext(`/* bun:jsc */ ({
  count: (...all) => all.length,
  objects: Array.from({ length: 50000 }, () => ({})),
  wait: async promise => await promise,
  hasBuffer(buffer) { return this.kept.buffer === buffer; },
  isMessage: x => x instanceof process.getBuiltinModule("http").OutgoingMessage,
})`);
const [query, long] = [new URLSearchParams(), Buffer.alloc(2 ** 20, "%").toString()];
for (let n = 0; n < 128; n++) query.append("a", long);
let deep = {};
for (let n = 0; n < 5000; n++) deep = new Proxy(deep, {});
const obstacle = process.argv[2] === "program" ? query : deep;
const around = x => (obstacle === query ? [x, query] : [deep, x]);
const send = (name, x) => attempt(name, () => engine.count(...around(x)));

const cases = {
  async timers() {
    await new Promise(resolve => send("timeout", setTimeout(resolve, 1)));
    await new Promise(resolve => send("immediate", setImmediate(resolve)));
    const timer = setTimeout(() => console.log("it was cleared"), 1);
    send("cleared", timer);
    clearTimeout(timer);
    console.log("fired");
  },
  instances() {
    const message = new http.OutgoingMessage();
    send("message", message);
    console.log(engine.isMessage(message), engine.isMessage(new http.OutgoingMessage()));
  },
  async objects() {
    const references = [];
    for (let n = 0; n < 4; n++) {
      const o = { n };
      references.push(new WeakRef(o));
      send("object", o);
    }
    for (let n = 0; n < 3; n++) (await Bun.sleep(1), Bun.gc(true));
    console.log(references.filter(reference => reference.deref()).length < 3);
  },
  async promises() {
    const { promise, resolve } = Promise.withResolvers();
    attempt("promises", () => engine.count(Promise.resolve(obstacle), promise));
    const waiting = engine.wait(promise);
    resolve("settled");
    console.log(await waiting);
  },
  buffers() {
    const view = new Uint8Array([1, 2]);
    engine.kept = view;
    const { count, objects } = engine;
    const [first, second] = around(view.buffer);
    attempt("buffer", () => count(first, second));
    // So many handles lead to a sweep, before the next message.
    for (let n = 0; n < objects.length; n++) if (!objects[n]) console.log("missing");
    console.log(engine.hasBuffer(view.buffer));
  },
  proxies() {
    attempt("proxy", () => engine.count(new Proxy(obstacle, {})));
    let count = 0;
    for (let n = 0; n < 5000; n++) count += engine.count(new Proxy({}, {}));
    console.log(count);
  },
};
await cases[process.argv[3]]();

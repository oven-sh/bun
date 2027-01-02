// Objects of both heaps in one call.
import assert from "node:assert";
import { isUtf8 } from "node:buffer";
import EventEmitter from "node:events";
import http from "node:http";
import net from "node:net";
import { PerformanceObserver } from "node:perf_hooks";
import { inspect } from "node:util";
import vm from "node:vm";
import { log } from "../system/common.js";

function show(f) {
  try {
    log(f());
  } catch (error) {
    log(error.name, error.code, error.message);
  }
}

performance.mark("early", { startTime: 100 });
show(() => performance.measure("measure", {}, "early").duration);
vm.runInNewContext("performance.mark('there', { startTime: 200 })", { performance });
new Function("/* bun:jsc */ performance.mark('in the engine', { startTime: 300 })")();
const buffered = await new Promise(f => new PerformanceObserver(f).observe({ type: "mark", buffered: true }));
log(buffered.getEntries().map(entry => [entry.name, entry.startTime]));
const foreign = vm.runInNewContext("(list, observer) => (log(list.getEntries().length), observer.disconnect())", {
  log,
});
new PerformanceObserver(foreign).observe({ type: "measure", buffered: true });
log(performance.toJSON().timeOrigin === performance.timeOrigin);

for (const C of [Error, EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError])
  show(() => assert.deepStrictEqual(new Function(`/* bun:jsc */ return new ${C.name}("same")`)(), new C("same")));

log(Bun.deepEquals(Object.assign(new String("ab"), { 5: "x" }), new String("ab"), true));

log(inspect(Object.defineProperty(new Float32Array(2), "length", { value: -1 })));
log(Bun.deepEquals(new (class A {})(), new (class B {})(), true, true));
const texts = [new String("a"), new (class Text extends String {})("a")];
log([[], [true], [true, true]].map(options => Bun.deepEquals(...texts, ...options)));
log(inspect(vm.runInNewContext("[new Int16Array(1), new Float16Array(1)]")));

const element = (type, props) => ({ $$typeof: Symbol.for("react.element"), type, key: null, ref: null, props });
const child = element("b", { children: "text" });
log(Bun.inspect(element("p", { children: child })), Bun.inspect(element("p", { children: [child, child] })));

show(() => Buffer.prototype.readInt8.call(undefined));
show(() => Buffer.prototype.writeInt8.call({}, 1));
show(() => Buffer.from(new Boolean(true)));
for (const far of [{ 200000: Buffer.from("b") }, { length: 1e6 }])
  show(() => Buffer.concat(Object.assign([Buffer.from("a")], far)).length);
const detached = new ArrayBuffer(1);
show(() => (detached.transfer(), isUtf8(detached)));
show(() => Buffer.from({ buffer: vm.runInNewContext("new ArrayBuffer(1)") }).length);
show(() => new EventEmitter().emit("error", { [inspect.custom]: () => assert.fail() }));
show(
  () => Object.defineProperty(process.env, "NO_VALUE", { writable: true, enumerable: true, configurable: true }) && 1,
);

const server = net.createServer(socket => socket.end()).listen(0, "127.0.0.1");
await new Promise(resolve => {
  new PerformanceObserver(list => resolve(log(list.getEntries()[0] instanceof PerformanceEntry))).observe({
    type: "net",
  });
  server.on("listening", () =>
    net
      .connect(server.address().port, "127.0.0.1", () => server.close())
      .on("error", Object)
      .resume(),
  );
});

const observing = `new PerformanceObserver(list => resolve(list.getEntries()[0].name)).observe({ type: "mark" });
  performance.mark("in a context")`;
log(await new Promise(resolve => vm.runInNewContext(observing, { PerformanceObserver, performance, resolve })));

http.OutgoingMessage.prototype.cork = null;
show(() => new http.ServerResponse(new http.IncomingMessage()).cork());

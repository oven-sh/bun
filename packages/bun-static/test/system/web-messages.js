import { MessageChannel as Channel, receiveMessageOnPort } from "node:worker_threads";
import { checkpoint } from "./common.js";
import { outcomes, turn } from "./peers/outcomes.js";

const early = new MessageChannel();
early.port1.postMessage("before");
const radios = [1, 2, 3].map(() => new BroadcastChannel("a").unref());
checkpoint();

const next = port => new Promise(resolve => (port.onmessage = resolve));
const heard = [];
await outcomes({
  "the global object gets listeners"() {
    function listener(event) {
      heard.push([this, event.target, event.currentTarget, ...event.composedPath()].map(x => x === globalThis));
    }
    addEventListener("a", listener);
    addEventListener("a", listener);
    globalThis.addEventListener("a", event => (heard.push("once"), event.preventDefault()), { once: true });
    addEventListener("a", { handleEvent: event => heard.push(event.detail) }, true);
    addEventListener("b", listener);
    removeEventListener("b", listener);
  },
  "the global object dispatches": () => [
    dispatchEvent(new CustomEvent("a", { detail: 1, cancelable: true })),
    globalThis.dispatchEvent(new Event("b")),
    heard.splice(0),
  ],
  "the global object dispatches again": () => [dispatchEvent(new MessageEvent("a", { cancelable: true })), heard],
  paths: () =>
    ["/", "/a b/../c.d/", "a/./b", "../@a+b"].map(path =>
      Bun.pathToFileURL(path).href.replace(process.cwd(), "").slice(-5),
    ),
  values: () =>
    structuredClone([-0, 1n, "é", undefined, [1, , 2], new Date(5), /a/gi, new Map([[{}, new Set([1])]]), Object(1)]),
  errors: () => structuredClone([new RangeError("a"), new DOMException("b", "AbortError")]),
  blobs: () => structuredClone([new Blob(["a"], { type: "a/b" }), new File(["bc"], "name")]),
  graphs() {
    const [o, { buffer }] = [{}, Uint8Array.of(1, 2, 3, 4)];
    const copy = structuredClone(Object.assign(o, { o, a: new Uint16Array(buffer, 2), b: new DataView(buffer) }));
    return [copy, copy.a.buffer === copy.b.buffer];
  },
  transfer: (buffer = Uint8Array.of(1).buffer) => [structuredClone(buffer, { transfer: [buffer] }), buffer],
  function: () => structuredClone({ f() {} }),
  symbol: () => structuredClone(Symbol("s")),
  events() {
    const message = new MessageEvent("a", { data: 1, origin: "o", lastEventId: "2", bubbles: true });
    const [close, error] = [
      new CloseEvent("b", { code: 65537, reason: 1 }),
      new ErrorEvent("c", { message: "m", lineno: 3 }),
    ];
    return [
      [message.type, message.data, message.origin, message.lastEventId, message.source, message.ports, message.bubbles],
      [close.code, close.reason, close.wasClean, close instanceof Event, close.isTrusted],
      [error.message, error.lineno, error.colno, error.filename, error.error],
    ];
  },
  async early() {
    const event = await next(early.port2);
    return [event.data, event.isTrusted, event.target === early.port2, event instanceof MessageEvent];
  },
  async ports() {
    const inner = new MessageChannel();
    (inner.port1.postMessage("waiting"), early.port1.postMessage({ port: inner.port2 }, [inner.port2]));
    const { data, ports } = await next(early.port2);
    checkpoint();
    return [data.port === ports[0], data.port === inner.port2, (await next(data.port)).data, data.port.close()];
  },
  "closed port"({ port1, port2 } = new MessageChannel()) {
    (port1.close(), new MessageChannel().port1.postMessage(1, [port2, port1]));
  },
  "port that a getter closes"({ port1 } = new MessageChannel()) {
    const message = Object.defineProperty({}, "a", { get: () => port1.close(), enumerable: true });
    new MessageChannel().port1.postMessage(message, [port1]);
  },
  // The engine refuses it.
  "own port": () => process.env.ENGINE_AT && early.port1.postMessage(1, [early.port1]),
  async "as in Node"() {
    const [{ port1, port2 }, seen] = [new Channel(), []];
    for (const n of [1, 2, 3]) port1.postMessage(n);
    seen.push(receiveMessageOnPort(port2));
    port2.on("message", n => (seen.push(n), queueMicrotask(() => seen.push("job"))));
    await new Promise(resolve => (port2.once("close", resolve), port1.close()));
    return seen;
  },
  async broadcast() {
    const [first, second, third] = radios.map(radio => radio.ref());
    const heard = [next(second), next(third)];
    first.onmessage = () => console.log("heard itself");
    first.postMessage({ a: 1 });
    checkpoint();
    const [a, b] = await Promise.all(heard);
    const late = new (class extends BroadcastChannel {})("a");
    (first.close(), third.close(), late.postMessage(2));
    return [
      a.data,
      a.data === b.data,
      a.target === second,
      late.name,
      (await next(second)).data,
      late.close(),
      second.close(),
    ];
  },
  "closed broadcast": () => radios[0].postMessage(1),
  async "a message comes before an immediate"() {
    const { port1, port2 } = new MessageChannel();
    await turn();
    const message = next(port2);
    port1.postMessage(1);
    const immediate = new Promise(resolve => setImmediate(resolve, {}));
    return [(await Promise.race([immediate, message])).data, port2.close()];
  },
  async "timers run between messages"() {
    const { port1, port2 } = new MessageChannel();
    port2.onmessage = () => port1.postMessage(0);
    (port1.postMessage(0), await turn(), port2.close());
  },
});
early.port1.close();

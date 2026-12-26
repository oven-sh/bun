// The engine gets an event, and its target later or never.
import { AsyncLocalStorage } from "node:async_hooks";
import { getEventListeners } from "node:events";
import { runInNewContext } from "node:vm";
import { receiveMessageOnPort } from "node:worker_threads";

const inEngine = body => new Function("event", `/* bun:jsc */ ${body}`);
const show = inEngine("return event.type");
const [target, event] = [new EventTarget(), new Event("a")];
let count = 0;
function showSome(event) {
  if (count++ % 500) return;
  show(event);
  console.log(
    [event.target, event.currentTarget, event.srcElement, ...event.composedPath()].map(x => x === this).join(),
  );
}
const next = (port, type) => new Promise(resolve => port.addEventListener(type, resolve, { once: true }));
function limited(timeout, f) {
  try {
    runInNewContext("/* bun:jsc */ f()", { f }, { timeout });
  } catch (error) {
    console.log(error.code);
  }
}
function spin() {
  for (;;);
}
const cases = {
  timeoutInMove() {
    for (let n = 0; n < 3000; n++) target.addEventListener("b", () => void count++);
    target.dispatchEvent(event);
    limited(1e6, inEngine(""));
    limited(3, inEngine("return () => { for (event.target; ; ); }")(event));
    console.log(target.dispatchEvent(new Event("b")), count);
  },
  timeoutInListener() {
    target.addEventListener("a", () => spin(show(event)), { once: true });
    limited(1000, () => target.dispatchEvent(event));
    console.log(event.eventPhase, target.dispatchEvent(event));
  },
  timeoutAfterStop() {
    const controller = new AbortController();
    controller.signal.addEventListener("abort", event => spin(show(event), event.stopImmediatePropagation()));
    controller.signal.addEventListener("abort", () => console.log("stopped"));
    limited(1000, () => controller.abort());
  },
  async timeoutInClose() {
    const { port1, port2 } = new MessageChannel();
    const ask = inEngine("return event.target");
    port1.onmessage = event => (event.data ? spin(ask(event)) : limited(1000, () => port1.close()));
    for (let n = 0; n < 3; n++) port2.postMessage(n);
    port2.addEventListener("close", () => console.log("closed"));
  },
  async contexts() {
    const storage = new AsyncLocalStorage();
    for (const isTaken of [false, true]) {
      const carrier = new MessageChannel();
      const { port1, port2 } = storage.run("made", () => new MessageChannel());
      storage.run("sent", () => carrier.port1.postMessage(port2, [port2]));
      const received = isTaken
        ? storage.run("taken", receiveMessageOnPort, carrier.port2).message
        : (await next(carrier.port2, "message")).data;
      received.onmessage = port1.onmessage = () => console.log(storage.getStore());
      for (const [from, to] of [
        [port1, received],
        [port1, received],
        [received, port1],
      ]) {
        from.postMessage(0);
        inEngine("return event.target")(await next(to, "message"));
      }
      port1.close();
    }
  },
  async graph() {
    const graph = new Bun.ModuleGraph();
    const { port1, port2 } = graph.run(() => new MessageChannel());
    port1.onmessage = () => console.log(Bun.ModuleGraph.current === graph);
    port2.postMessage(0);
    await next(port1, "message");
    graph.dispose();
    console.log(port1.hasRef());
    port1.close();
  },
  async closedLongAgo() {
    const { port1, port2 } = new MessageChannel();
    port1.close();
    const [event] = await Promise.all([next(port1, "close"), next(port2, "close")]);
    await new Promise(setImmediate);
    (show(event), port1.addEventListener("close", () => console.log("heard")));
    inEngine("return event.target")(event);
    await new Promise(setImmediate);
    console.log(getEventListeners(port1, "close").length, port1.dispatchEvent(new Event("close")));
  },
  events() {
    target.addEventListener("a", showSome);
    while (count < 2000) target.dispatchEvent(new Event("a"));
  },
  messages() {
    const { port1, port2 } = new MessageChannel();
    port1.addEventListener("message", showSome);
    port1.onmessage = () => (count < 2000 ? port2.postMessage(count) : port1.close());
    port2.postMessage(0);
  },
  frequent() {
    const [ask, events] = [inEngine("return event.target"), []];
    for (let n = 0; n < 400; n++) {
      const each = n < 200 ? target : new EventTarget();
      each.addEventListener("a", show);
      each.addEventListener("a", event => event.currentTarget === each && events.push([event, each]), { once: true });
      each.dispatchEvent(new Event("a"));
    }
    console.log(events.filter(([event, each]) => ask(event) === each).length);
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = event =>
      console.log(show(event), event.data, event.target === port1, event.data || port1.close());
    for (let n = 200; n--;) port2.postMessage(n);
  },
  overflow() {
    const ask = inEngine("function f() { try { return f(); } catch { return event.target; } } return f();");
    target.addEventListener("a", () => console.log(ask(event) === target));
    target.addEventListener("a", () => console.log("second"));
    target.dispatchEvent(event);
  },
  async collection() {
    const ask = (() => {
      const target = new EventTarget();
      target.addEventListener("b", () => console.log("heard"));
      const event = new Event("a");
      return (target.dispatchEvent(event), inEngine("return () => event.target")(event));
    })();
    for (let n = 0; n < 3; n++) (await new Promise(setImmediate), Bun.gc(true));
    ask().dispatchEvent(new Event("b"));
  },
  context() {
    target.addEventListener("a", () =>
      console.log(runInNewContext("/* bun:jsc */ event.composedPath()[0]", { event }) === target),
    );
    target.dispatchEvent(event);
  },
  printing() {
    target.addEventListener("a", () => console.log(inEngine("return Bun.inspect(event)")(event)));
    target.dispatchEvent(event);
  },
  closing() {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = event => {
      console.log(event.data);
      if (event.data === 0) port1.close();
      if (event.data === 1)
        console.log(
          inEngine("try { structuredClone(0, { transfer: [event.target] }); } catch (e) { return e.name; }")(event),
        );
    };
    for (let n = 0; n < 3; n++) port2.postMessage(n);
  },
  closedThere() {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = event => console.log(inEngine("return event.target.close(), event.data")(event));
    for (let n = 0; n < 3; n++) port2.postMessage(n);
  },
};
await cases[process.argv[2]]();

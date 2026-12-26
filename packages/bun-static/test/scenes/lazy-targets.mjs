// The engine gets an event, and its target later or never.
import { runInNewContext } from "node:vm";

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
const cases = {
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

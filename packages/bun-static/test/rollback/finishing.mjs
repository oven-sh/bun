// What is the first to come upon a target whose move has been cut.
import vm from "node:vm";

/** A channel is only static before the engine has started. */
const take = x => vm.runInThisContext("/* bun:jsc */ () => {}")(x);
let deep = {};
for (let n = 0; n < 5000; n++) deep = new Proxy(deep, {});
const [obstacle, heard] = [new Date(), []];
function cut(x, at = obstacle) {
  at.x = deep;
  try {
    take(x);
  } catch {
    heard.push("cut");
  }
  at.x = 0;
}
const [controller, target] = [new AbortController(), new EventTarget()];
const fire = () => target.dispatchEvent(new Event("a"));
function newDependent() {
  const signal = AbortSignal.any([controller.signal]);
  return (signal.addEventListener("never", obstacle), signal);
}
/** The listener stays until the listeners of the source have been called. */
function removeInTurn(pick) {
  const signal = newDependent();
  target.addEventListener("a", () => heard.push("a"), { signal });
  controller.signal.addEventListener("abort", fire);
  (cut(pick(signal)), controller.abort(), fire());
}
const cases = {
  itself: () => cases.owner(target),
  owner(listener = () => heard.push("a")) {
    Object.assign(target, { obstacle, controller });
    target.addEventListener("a", listener, { signal: controller.signal });
    controller.signal.addEventListener("abort", () => heard.push("aborted"));
    (cut(target), controller.abort(), fire());
  },
  list() {
    const nodes = Array.from({ length: 20000 }, () => new EventTarget());
    let count = 0;
    nodes.forEach((node, n) => ((node.next = nodes[n + 1]), node.addEventListener("a", () => count++)));
    cut(nodes[0]);
    for (const node of nodes) node.dispatchEvent(new Event("a"));
    heard.push(count);
  },
  turnOfSignal: () => removeInTurn(signal => signal),
  turnOfTarget: () => removeInTurn(() => target),
  async pipe() {
    const signal = newDependent();
    const piped = new ReadableStream().pipeTo(new WritableStream(), { signal });
    controller.signal.addEventListener("abort", () => cut(signal));
    controller.abort("why");
    await piped.catch(reason => heard.push(reason));
  },
  async release() {
    const signals = Array.from({ length: 20 }, () => AbortSignal.any([controller.signal])).map(signal => {
      const [target, listener] = [new EventTarget(), new Date()];
      target.addEventListener("a", listener, { signal });
      (cut(target, listener), target.removeEventListener("a", listener));
      return new WeakRef(signal);
    });
    for (let n = 0; n < 8; n++) (await new Promise(setImmediate), Bun.gc(true));
    heard.splice(0, 20, heard.length, signals.filter(signal => signal.deref()).length < 10, controller.signal.aborted);
  },
  async ports() {
    const { port1, port2 } = new MessageChannel();
    const received = new Promise(resolve => Object.assign(port2, { obstacle, onmessage: resolve }));
    (cut(port2), take(port2), take(port1));
    port1.postMessage("message");
    heard.push((await received).data);
    (port1.close(), port2.close());
  },
  handler() {
    const channel = Object.assign(new BroadcastChannel("finishing"), { obstacle });
    cut(channel);
    channel.onmessage = () => heard.push("message");
    channel.dispatchEvent(new Event("message"));
    channel.onmessage = null;
    (channel.dispatchEvent(new Event("message")), channel.close());
  },
};
await cases[process.argv[2]]();
console.log(heard.join());

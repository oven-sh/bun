// Each runs in a process of its own, with or without the engine.
import { writeSync } from "node:fs";
import { runInThisContext } from "node:vm";
import { MessageChannel } from "node:worker_threads";

const log = (...args) => writeSync(1, `${args.join(" ")}\n`);
const show = x => new Function("x", "/* bun:jsc */")(x);
const sleep = () => new Promise(resolve => setTimeout(resolve, 10));
function withTimeout(f) {
  globalThis.timed = () => (f(), log("not stopped"));
  try {
    runInThisContext("timed()", { timeout: 100 });
  } catch (error) {
    log(error.code);
  }
}
function forever() {
  for (;;);
}
const cases = {
  "a timeout in a listener"() {
    const target = new EventTarget();
    (target.addEventListener("a", forever), target.addEventListener("a", () => log("second")));
    withTimeout(() => target.dispatchEvent(new Event("a")));
  },
  "a timeout in an abort"() {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal]);
    controller.signal.addEventListener("abort", forever);
    controller.signal.addEventListener("abort", () => log("second"));
    signal.onabort = () => log("dependent");
    new ReadableStream().pipeTo(new WritableStream(), { signal }).catch(log);
    withTimeout(() => controller.abort("reason"));
  },
  "a listener that stops the event of an abort"() {
    const controller = new AbortController();
    controller.signal.addEventListener("abort", event => event.stopImmediatePropagation());
    new ReadableStream().pipeTo(new WritableStream(), controller).catch(log);
    (controller.signal.dispatchEvent(new Event("abort")), log("not aborted"));
    setTimeout(() => controller.abort("reason"), 5);
  },
  "a pipe whose signal the engine gets"() {
    const controller = new AbortController();
    controller.signal.addEventListener("abort", event => event.stopImmediatePropagation(), true);
    new ReadableStream().pipeTo(new WritableStream(), controller).catch(log);
    (show(controller.signal), controller.abort("reason"));
  },
  "a global listener that starts the engine"() {
    const third = () => log("third");
    addEventListener("a", () => log("once"), { once: true, capture: true });
    addEventListener("a", event => (show(), log("first"), removeEventListener("a", third), event.preventDefault()));
    addEventListener("a", event => log("second", event.eventPhase, event.defaultPrevented), { once: true });
    addEventListener("a", third);
    for (let n = 0; n < 2; n++) log(dispatchEvent(new Event("a", { cancelable: true })));
  },
  "missing arguments"() {
    const target = new EventTarget();
    for (const key of ["addEventListener", "removeEventListener", "dispatchEvent"])
      for (const args of [[], ["a"], ["a", 1]])
        try {
          log(target[key](...args));
        } catch (error) {
          log(error.code, error.message);
        }
  },
  async "a port that moves after its peer has closed"() {
    let { port1, port2 } = new MessageChannel();
    for (const name of ["first", "moved"]) {
      port1.on("message", log).on("close", () => log("closed", name));
      (port2.close(), await sleep());
      if (name === "first") port1 = structuredClone(port1, { transfer: [port1] });
    }
    port1.close();
  },
  "a rejection that a message handles"() {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => (promise.catch(log), port1.close());
    port2.postMessage(1);
    const promise = Promise.reject("handled");
  },
};
const [name, engineAt] = process.argv.slice(2);
if (engineAt) show();
name ? await cases[name]() : Object.keys(cases).forEach(name => log(name));

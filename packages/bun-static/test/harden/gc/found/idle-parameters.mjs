// sealed, parts, open
// A parameter that is not used again keeps the weak targets that it leads to, but not the rest.
import { readFileSync } from "node:fs";

const status = name => RegExp(name + ":\\s+(\\d+)").exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10;
const [weak, owners] = [[], new WeakMap()];
function controller() {
  const made = new AbortController();
  return (weak.push(new WeakRef(made)), made);
}
function ticket() {
  const made = {};
  return (owners.set(made, controller()), made);
}
const numbers = n => new Array(4000).fill(n + 0.5);
async function request(options, until) {
  await until;
}
async function follow(head, until) {
  let n = 0;
  // It only gets a controller once the start of the list is gone.
  for (let last = head; n < 6000; await new Promise(setImmediate))
    last = last.next = { data: numbers(n), next: null, controller: ++n % 500 ? null : controller() };
  await until();
}
async function alive() {
  for (let n = 0; n < 4; n++) (await new Promise(go => setTimeout(go, 2)), Bun.gc(true));
  return weak.filter(ref => ref.deref()).length;
}
setTimeout(async () => {
  const { promise, resolve } = Promise.withResolvers();
  for (let n = 0; n < 2000; n++) {
    request(numbers(n), promise);
    const shared = { data: numbers(n), inner: [n % 2 ? controller() : ticket()] };
    (request({ data: numbers(n), shared }, promise), request([shared], promise));
  }
  await new Promise(go => follow({ data: [], next: null, controller: null }, () => (go(), promise)));
  const [during, megabytes] = [await alive(), status("VmHWM") - status("RssFile")];
  resolve();
  // A word on the stack may keep some.
  const after = await alive();
  console.log(during === weak.length && after < 20 && megabytes < 60 ? "done" : [during, after, megabytes].join());
});

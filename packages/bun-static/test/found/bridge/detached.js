// The engine keeps a buffer, and detaches it later.

import { runInNewContext, runInThisContext } from "node:vm";

const inEngine = text => runInThisContext(text + " ".repeat(process.argv.length));
function attempt(f) {
  try {
    return f();
  } catch (error) {
    return error.name;
  }
}
function stateOf(view, other) {
  view[0] = 1;
  const sizes = [view.length, view[0], view.buffer.byteLength, view.buffer.detached, other.length, other.byteOffset];
  return [...sizes, attempt(() => view.fill(2).length), attempt(() => new Uint8Array(view.buffer).length)].join();
}

// This one crosses before the engine has run any code.
const early = new Uint8Array(8);
const holder = new DOMException("", { cause: early });
inEngine("holder => holder.cause.buffer.transfer()")(holder);
console.log("early", early.length);

const WAYS = [
  "b.transfer()",
  "b.transfer(2 * b.byteLength)",
  "structuredClone(b, { transfer: [b] })",
  "(new ReadableStream({ type: 'bytes', start: c => c.enqueue(new Uint8Array(b)) }), new ArrayBuffer(1))",
];
const TIMES = {
  call: "o.look(go())",
  getter: "(go(), o.seen)",
  setter: "o.seen = go()",
  json: "(go(), JSON.stringify(o))",
  job: "Promise.resolve().then(go).then(o.look)",
  tick: "(process.nextTick(go), process.nextTick(o.look))",
  timer: "(setTimeout(go, 1), setTimeout(o.look, 1))",
  immediate: "(setImmediate(go), setImmediate(o.look))",
  collected: "(go(), b = null, Bun.gc(true), o.look())",
};
async function main() {
  for (const way of WAYS)
    for (const size of [16, 70_000]) {
      const keep = (view, text) => inEngine(`b => { const go = () => ${way}; return o => ${text}; }`)(view.buffer);
      const pair = (view = new Uint8Array(size).fill(7)) => [view, view.subarray(4)];
      const [view, other] = pair();
      const moved = new Uint8Array(keep(view, "go()")());
      console.log("returned", stateOf(view, other), moved[0]);
      for (const name in TIMES) {
        const [view, other] = pair();
        const { promise, resolve } = Promise.withResolvers();
        const look = () => resolve(stateOf(view, other));
        keep(view, TIMES[name])(Object.defineProperty({ look, toJSON: look }, "seen", { get: look, set: look }));
        console.log(name, await promise);
      }
      for (const wait of [f => setTimeout(f, 1), f => setImmediate(f), f => queueMicrotask(f)]) {
        const [view, other] = pair();
        wait(keep(view, "void go()"));
        console.log("own turn", await new Promise(resolve => wait(() => resolve(stateOf(view, other)))));
      }
    }

  // A short view crosses without its buffer. Either side may ask for that first, also after static code has dropped the view.
  const keepView = inEngine("v => n => (n === 0 ? v : n === 1 ? void v.buffer : v.buffer.transfer())");
  for (const isDropped of [false, true])
    for (const first of ["neither", "engine", "program"]) {
      let views = Array.from({ length: 50 }, () => new Uint8Array(16).fill(7));
      const keepers = views.map(view => keepView(view));
      if (first === "engine") keepers.forEach(keeper => keeper(1));
      if (first === "program") console.log(new Set(views.map(view => view.buffer)).size);
      if (isDropped) views = [];
      await Bun.sleep(1);
      Bun.gc(true);
      if (isDropped) views = keepers.map(keeper => keeper(0));
      const states = views.map((view, n) => {
        const moved = new Uint8Array(keepers[n](2));
        return [view.length, stateOf(view, view), moved[0]].join();
      });
      console.log("short", isDropped, first, ...new Set(states));
    }

  const walked = new Int32Array(100).fill(1);
  const step = runInNewContext("v => n => void (n === 9 && v.buffer.transfer())")(walked);
  let sum = 0;
  for (let n = 0; n < walked.length; n++) ((sum += walked[n]), step(n));
  console.log("loop", sum);

  // Only those, although the watches are used again.
  const { add, drop } = inEngine(`(all => ({
    add: v => all.push(v),
    drop: k => all.splice(0).forEach((v, n) => n % k || v.buffer.transfer()),
  }))([])`);
  for (const k of [2, 7, 1000]) {
    const views = Array.from({ length: 3000 }, () => new Uint8Array(4));
    views.forEach(view => add(view));
    drop(k);
    console.log("many", views.filter((view, n) => view.length !== (n % k && 4)).length);
    Bun.gc(true);
  }
}
main();

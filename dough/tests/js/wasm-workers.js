// Workers run the same module at the same time and after each other. Some are ended in the middle of it.
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
const u = n => (n < 128 ? [n] : [(n % 128) | 128, ...u(Math.floor(n / 128))]), section = (id, a) => [id, ...u(a.length), ...a], sized = c => [...u(c.length), ...c];
const get = n => [0x20, n], set = n => [0x21, n], num = n => [0x41, n], I = 0x7f, call = name => ({ name }), list = a => [...u(a.length), ...a.flat(9)];
const times = body => [0x03, 0x40, body, get(0), num(1), 0x6b, 0x22, 0, 0x0d, 0, 0x0b, get(1)];
const funcs = {
  mix: [get(0), num(31), 0x6c, get(1), num(5), 0x77, 0x73, 0x23, 0, 0x6a],
  poke: [get(0), num(2), 0x74, 0x41, 0xfc, 0x1f, 0x71, get(1), 0x36, 2, 0, get(1)],
  peek: [get(0), 0x28, 2, 0, get(1), 0x6a],
  sums: times([get(0), get(1), call("mix"), set(1), get(0), get(1), call("poke"), get(0), num(60), 0x71, call("mix"), set(1)]),
  chosen: times([get(0), get(1), get(0), num(1), 0x71, 0x11, 1, 0, set(1)]),
  boxes: times([get(1), get(0), 0x6a, 0xfb, 0, 0, 0x24, 1, 0x23, 1, 0xfb, 2, 0, 0, set(1)]),
  asks: times([get(0), get(1), 0x10, 0, set(1)]),
  deep: [get(0), 0x45, 0x04, I, get(1), 0x05, get(0), num(1), 0x6b, get(1), call("deep"), num(1), 0x6a, 0x0b],
  endless: [get(0), get(1), call("endless"), num(1), 0x6a],
  passes: [get(0), 0x45, 0x04, 0x40, get(1), 0x0f, 0x0b, get(0), num(1), 0x6b, get(1), get(0), 0x73, num(2), 0x13, 1, 0],
  throws: [0x02, I, 0x1f, 0x40, 1, 0, 0, 0, get(0), 0x08, 0, 0x0b, 0, 0x0b, get(1), 0x6a],
  divides: [get(1), get(0), 0x6d],
  empty: [0xd0, 0, 0xd4, 0xfb, 2, 0, 0],
  casts: [get(0), 0xfb, 28, 0xfb, 22, 0, 0xfb, 2, 0, 0],
  grows: [num(1), 0x40, 0],
  seed: [get(0), 0x24, 0, num(0)],
};
const names = Object.keys(funcs), at = name => 1 + names.indexOf(name), code = n => [0, funcs[n], 0x0b].flat(9).flatMap(b => (b.name ? [0x10, at(b.name)] : [b]));
const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, section(1, list([[0x5f, 1, I, 0], [0x60, 2, I, I, 1, I], [0x60, 1, I, 0]])), section(2, [1, 1, 109, 1, 102, 0, 1]),
  section(3, list(names.map(() => 1))), section(4, [1, 0x70, 0, 3]), section(5, [1, 1, 1, 3]), section(13, [1, 0, 2]), section(6, list([[I, 1, num(0), 0x0b], [0x63, 0, 1, 0xd0, 0, 0x0b]])),
  section(7, list(names.map(n => [sized([...Buffer.from(n)]), 0, at(n)]))), section(9, [1, 0, 0x41, 0, 0x0b, 3, at("mix"), at("poke"), at("passes")]),
  section(10, list(names.map(n => sized(code(n)))))].flat(9));
const tried = f => { try { return f(); } catch (e) { return e.constructor.name; } };
function work(module, k) {
  const e = new WebAssembly.Instance(module, { m: { f: (a, b) => (a * k + b) | 0 } }).exports, said = [];
  e.seed(k);
  for (let round = 0; round < 12; round++) {
    const now = [e.sums(200000, 1), e.chosen(200000, 2), e.boxes(100000, 3), e.asks(20000, 4), e.deep(2000, 5), e.passes(400000, 6), e.throws(7, 8), tried(() => e.endless())];
    for (const [f, a] of [[e.peek, 65533], [e.peek, -4], [e.divides, 0], [e.divides, 3], [e.empty, 0], [e.casts, 1]]) for (let i = 0; i < 300; i++) now[8 + (a & 7)] = tried(() => f(a, 9));
    if (said.at(-1) !== now.join()) said.push(now.join());
  }
  return [k, ...said, e.grows(), e.peek(65533, 1), tried(() => e.peek(131069, 1))].join(" ");
}
if (isMainThread) {
  const module = new WebAssembly.Module(bytes), start = (k, more) => new Worker(__filename, { workerData: { k, module: k % 2 === 0 ? module : null, ...more } });
  const answer = k => new Promise(done => start(k).once("message", done)), ended = k => new Promise(done => { const w = start(k, { spins: true }); w.once("message", () => setTimeout(() => done(w.terminate()), 5 * k)); });
  (async () => {
    console.log((await Promise.all([answer(1), answer(2), ended(3), answer(4), ended(8)])).join("\n"));
    console.log(work(module, 5));
    for (const k of [6, 7]) console.log(await answer(k), await ended(k));
  })();
} else {
  const module = workerData.module ?? new WebAssembly.Module(bytes);
  if (!workerData.spins) parentPort.postMessage(work(module, workerData.k));
  else for (parentPort.postMessage(0); ; ) work(module, 0);
}

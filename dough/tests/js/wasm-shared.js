// Memory that threads share: what one has added, the other can use.
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
const u = n => (n < 128 ? [n] : [(n % 128) | 128, ...u(Math.floor(n / 128))]), section = (id, a) => [id, ...u(a.length), ...a], sized = c => [...u(c.length), ...c];
const get = n => [0x20, n], num = n => [0x41, n], I = 0x7f, atomic = (n, log2 = 2) => [0xfe, n, log2, 0];
const funcs = {
  load: [get(0), 0x28, 2, 0], store: [get(0), get(1), 0x36, 2, 0, num(0)], size: [0x3f, 0], grow: [get(0), 0x40, 0],
  read: [get(0), atomic(0x10)], write: [get(0), get(1), atomic(0x17), num(0)], add: [get(0), get(1), atomic(0x1e)], or: [get(0), get(1), atomic(0x33)],
  swap: [get(0), num(0), get(1), atomic(0x48)], fill: [get(0), num(7), get(1), 0xfc, 11, 0, num(0)], copy: [get(0), get(1), num(24), 0xfc, 10, 0, 0, num(0)],
  // It adds 1 so many times, with and without a lock at 8.
  count: [0x03, 0x40, num(0), num(1), atomic(0x1e), 0x1a, 0x03, 0x40, num(8), num(0), num(1), atomic(0x48), 0x0d, 0, 0x0b,
    num(4), num(4), 0x28, 2, 0, num(1), 0x6a, 0x36, 2, 0, num(8), num(0), atomic(0x17), get(0), num(1), 0x6b, 0x22, 0, 0x0d, 0, 0x0b, num(0)],
  // It waits for an address at 16, and uses it in all ways.
  follow: [0x03, 0x40, num(16), atomic(0x10), 0x22, 0, 0x45, 0x0d, 0, 0x0b, get(0), num(3), num(40), 0xfc, 11, 0, get(0), num(48), 0x6a, get(0), num(8), 0xfc, 10, 0, 0,
    get(0), num(1), atomic(0x1e), get(0), 0x28, 2, 48, 0x6a, 0x3f, 0, 0x6a],
};
const names = Object.keys(funcs);
const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, ...section(1, [1, 0x60, 2, I, I, 1, I]), ...section(2, [1, 1, 109, 1, 109, 2, 3, 1, 40]), ...section(3, sized(names.map(() => 0))),
  ...section(7, [names.length, ...names.flatMap((n, i) => [...sized([...Buffer.from(n)]), 0, i])]), ...section(10, [names.length, ...names.flatMap(n => sized([0, funcs[n], 0x0b].flat(9)))])]);
const on = m => new WebAssembly.Instance(new WebAssembly.Module(bytes), { m: { m } }).exports, tried = f => { try { return f(); } catch (e) { return e.constructor.name; } };
const PAGE = 65536, ROUNDS = 20000;
function beyond(e, at) {
  return ["load", "store", "read", "write", "add", "or", "swap", "fill", "copy"].map(n => tried(() => e[n](at, 24))).join();
}
if (isMainThread) {
  const m = new WebAssembly.Memory({ initial: 1, maximum: 40, shared: true }), e = on(m), first = m.buffer, other = on(structuredClone(m));
  for (let i = 0; i < 300; i++) beyond(e, 64), beyond(other, 128), e.size();
  console.log(beyond(e, PAGE - 2), beyond(e, PAGE), beyond(e, 66), e.grow(40), other.grow(1), e.size(), beyond(e, PAGE), first.byteLength, m.buffer.byteLength);
  const all = [0, 1, 2].map(k => new Worker(__filename, { workerData: { m, buffer: m.buffer, k } })), said = [];
  let left = all.length, isCounted = false;
  for (const w of all) w.on("message", text => {
    said.push(text);
    if (--left > 0) return;
    console.log(said.splice(0).sort().join("\n"));
    if (isCounted) return void all.forEach(each => each.terminate());
    console.log(e.load(0), e.load(4), e.size(), m.buffer.byteLength, beyond(e, 31 * PAGE), beyond(other, 32 * PAGE - 2), new Int32Array(first)[0]);
    [left, isCounted] = [1, true];
    all[0].postMessage("follow");
    setTimeout(() => e.write(16, e.grow(2) * PAGE + 4096), 20);
  });
  e.count(ROUNDS);
} else {
  const { m, buffer, k } = workerData, e = on(m);
  for (let i = 0; i < 10; i++) e.grow(1), e.count(ROUNDS / 10);
  parentPort.on("message", () => parentPort.postMessage("followed " + e.follow()));
  parentPort.postMessage([k, buffer instanceof SharedArrayBuffer, buffer.byteLength >= 2 * PAGE, new Int32Array(buffer)[0] >= ROUNDS].join());
}

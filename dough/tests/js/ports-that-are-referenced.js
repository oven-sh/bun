// A port is referenced until it has told of the end of the other one, and cannot be referenced afterwards. One that has not been started hears nothing.
const { MessageChannel, Worker, receiveMessageOnPort } = require("node:worker_threads");
const later = () => new Promise(go => setTimeout(go, 30)), nothing = () => {};
async function show(name, todo) {
  const { port1: a, port2: b } = new MessageChannel(), seen = [], note = what => seen.push(what + ":" + a.hasRef());
  await todo(a, b, note);
  note("at once");
  await later();
  note("later");
  console.log(name, seen.join(" "));
  a.close();
}
const inWorker = (b, code) => new Promise(go => new Worker(code, { eval: true, workerData: b, transferList: [b] }).on("exit", go)).then(later);
(async () => {
  for (const isPending of [false, true]) {
    const end = b => (isPending && b.postMessage(1), b.close());
    await show("closed, ref", (a, b) => (end(b), a.ref()));
    await show("closed, later ref", async (a, b) => (end(b), await later(), a.ref()));
    await show("ref, closed", (a, b) => (a.ref(), end(b)));
    await show("ref, closed, start", async (a, b) => (a.ref(), end(b), await later(), a.start()));
    await show("ref, closed, received", async (a, b) => (a.ref(), end(b), await later(), receiveMessageOnPort(a)));
    await show("start, ref, closed", (a, b) => (a.start(), a.ref(), end(b)));
    await show("start, closed, later ref", async (a, b) => (a.start(), end(b), await later(), a.ref()));
    await show("ref, waits", (a, b, note) => (a.ref(), a.on("close", () => note("close")), end(b)));
    await show("listens", (a, b, note) => (a.on("message", note).on("close", () => note("close")), end(b)));
    await show("closed, listens", (a, b, note) => (end(b), a.on("message", note).on("close", () => note("close"))));
    await show("told, listens", async (a, b, note) => (a.ref(), a.on("close", nothing), end(b), await later(), a.on("message", note)));
    await show("closes itself", (a, b, note) => (a.on("message", note).on("close", () => note("close")), isPending && b.postMessage(1), a.close()));
  }
  const f = () => {}, g = () => {};
  const steps = {
    A: p => p.addEventListener("message", f), R: p => p.removeEventListener("message", f), B: p => p.addEventListener("message", g), o: p => p.on("message", f), x: p => p.off("message", f),
    r: p => p.ref(), u: p => p.unref(), M: p => (p.onmessage = f), N: p => (p.onmessage = null), O: p => (p.onmessage = {}), s: p => p.start(),
  };
  for (const order of "AR AurR ArR rAR rARu ABR AuB AuRA rARA ox orx oux MN MrN rMN MuM AMR AMN MNA NA uA uM MNAr uArR MO OA srAR".split(" ")) {
    const { port1 } = new MessageChannel();
    console.log(order, Array.from(order, it => (steps[it](port1), +port1.hasRef())).join(""));
    port1.close();
  }
  await show("worker has ended, ref", async (a, b) => (await inWorker(b, "1"), a.ref()));
  await show("ref, worker ends", (a, b) => (a.ref(), inWorker(b, "1")));
  await show("listens, worker ends", (a, b, note) => (a.on("message", note).on("close", () => note("close")), inWorker(b, "1")));
})();

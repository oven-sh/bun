// What the host keeps to itself is not shown to a trap, and cannot be given
const { StringDecoder } = require("string_decoder"), fs = require("fs"), tty = require("tty");
const seen = [];
const note = name => (target, key, ...more) => (seen.push(name + " " + String(key)), Reflect[name](target, key, ...more));
const spy = target => new Proxy(target, Object.fromEntries(["get", "has", "set", "getOwnPropertyDescriptor", "defineProperty", "deleteProperty"].map(name => [name, note(name)])));
async function row(label, f) {
  seen.length = 0;
  let result = "";
  try {
    await f();
  } catch (e) {
    result = e.code ?? e.name;
  }
  console.log(label, result, [...new Set(seen)].filter(key => /[$@]|decoder|fdIsWriteOnly|defaultTimeout|sharedFd/.test(key)).join());
}
(async () => {
  await row("listener", () => new EventTarget().addEventListener("a", () => {}, spy({})));
  await row("listen", () => Bun.listen(spy({ hostname: "127.0.0.1", port: 0, socket: { data() {} } })).stop());
  await row("datagrams", async () => (await Bun.udpSocket(spy({ hostname: "127.0.0.1" }))).close());
  await row("stream", () => fs.createWriteStream("/dev/null", spy({})).destroy());
  await row("decoder", () => StringDecoder.prototype.write.call(spy(new StringDecoder()), Buffer.of(65)));
  await row("heir", () => StringDecoder.prototype.write.call(Object.create(spy({})), Buffer.of(65)));
  await row("terminal", () => tty.ReadStream.prototype.ref.call(spy({})));
  const itsOwn = new Proxy({}, { getPrototypeOf: () => itsOwn });
  await row("its own prototype", () => StringDecoder.prototype.write.call(itsOwn, Buffer.of(65)));
  await row("its own prototype", () => new MessageEvent("a", { ports: [itsOwn] }));

  const target = new EventTarget();
  target.addEventListener("a", e => e.stopImmediatePropagation());
  target.addEventListener("a", () => console.log("not stopped"), { $kResistStopPropagation: true });
  target.dispatchEvent(new Event("a"));
  const controller = new AbortController();
  controller.signal.addEventListener("abort", e => e.stopImmediatePropagation());
  require("events").addAbortListener(controller.signal, () => console.log("resists"));
  controller.abort();
})();

// Nor does the host call what has been put in the place of these
process.removeAllListeners("warning");
process.on("beforeExit", async function again() {
  process.off("beforeExit", again);
  for (const name of ["emitWarning", "memoryUsage", "resourceUsage"]) process[name] = () => console.log("process." + name);
  for (const name of ["isNaN", "parseInt", "decodeURIComponent", "encodeURIComponent", "structuredClone"]) globalThis[name] = () => console.log(name);
  setTimeout(() => {}, -1);
  new EventTarget().addEventListener("a", null);
  require("v8").getHeapStatistics();
  console.log(Bun.Cookie.parse("a=b; Max-Age=7").maxAge, require.resolve("file://" + __filename) === __filename);
  const { nextTick } = process;
  process.nextTick = () => console.log("process.nextTick");
  console.log(await new Promise(done => require("crypto").randomInt(1, (e, n) => done(n))));
  process.nextTick = nextTick;
  new BroadcastChannel("a").postMessage(1);
  process.exit();
});

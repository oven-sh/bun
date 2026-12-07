process.removeAllListeners("warning");
const { AsyncLocalStorage, AsyncResource, createHook } = require("async_hooks"),
  EE = require("events"),
  S = require("stream"),
  util = require("util"),
  dc = require("diagnostics_channel"),
  net = require("net"),
  http = require("http"),
  fs = require("fs");
const als = new AsyncLocalStorage();
const snap = als.run(3, () => AsyncLocalStorage.snapshot());
const ar = new AsyncResource("x");
let n = 0;
createHook({
  init() {
    n++;
  },
}).enable();
require("v8").promiseHooks.onInit(() => n++);
const c = new AbortController();
c.signal.onabort = () => n++;
EE.addAbortListener(c.signal, () => n++);
const any = AbortSignal.any([c.signal]);
const et = new EventTarget();
et.addEventListener("x", () => n++, { signal: c.signal });
EE.setMaxListeners(4, et);
const u = new URL("http://a/b?x=1"),
  sp = u.searchParams,
  h = new Headers({ a: "1" }),
  td = new TextDecoder(),
  te = new TextEncoder(),
  sd = new (require("string_decoder").StringDecoder)();
sd.write(Buffer.from([0xe2]));
const t = setTimeout((a, b) => n++, 5, 1, 2).unref(),
  done = setTimeout(() => n++, 1),
  im = setImmediate(() => {});
performance.mark("a", { detail: { x: 1 } });
performance.measure("m", "a");
new PerformanceObserver(() => n++).observe({ type: "mark" });
dc.subscribe("mine", () => n++);
const tc = dc.tracingChannel("t");
tc.subscribe({
  start() {
    n++;
  },
});
const d = require("domain").create();
d.on("error", () => n++);
const srv = net.createServer(s => s.end("x")),
  hs = http.createServer((q, r) => r.end("hi")),
  ag = new http.Agent({ keepAlive: false }),
  sock = new net.Socket();
const req = require("module").createRequire(__filename);
const nf = new Intl.NumberFormat("de");
const rev = Proxy.revocable({}, {});
const mi = new Map([
  [1, 2],
  [3, 4],
]).entries();
mi.next();
const si = new Set([1, 2]).values(),
  sti = "ab"[Symbol.iterator]();
const pt = new S.PassThrough(),
  w = new S.Writable({
    write(c, e, cb) {
      n++;
      cb();
    },
  }),
  dup = S.Duplex.from({ readable: new S.PassThrough(), writable: new S.PassThrough() });
pt.pipe(w);
const cons = new console.Console(w);
const mime = new util.MIMEType("a/b;c=d"),
  mp = mime.params;
const all = Promise.withResolvers();
const fin = all.promise.then(() => n++);
const cb = util.callbackify(async () => 1);
process.setUncaughtExceptionCaptureCallback(() => process.exit(3));
require("dns").setServers(["1.2.3.4"]);
require("v8").startupSnapshot.setDeserializeMainFunction(async () => {
  for (const f of [
    () => snap(() => als.getStore()),
    () => ar.runInAsyncScope(() => 1),
    () =>
      als.run(1, async () => {
        await null;
        return als.getStore();
      }),
    () => et.dispatchEvent(new Event("x")),
    () => c.abort(),
    () => any.aborted,
    () => {
      sp.append("a", "b");
      return u.href;
    },
    () => [...h],
    () => td.decode(te.encode("é")),
    () => sd.end(),
    () => done.refresh(),
    () => performance.mark("z"),
    () => dc.channel("mine").publish(1),
    () => tc.traceSync(() => 1, {}),
    () => d.run(() => 1),
    () =>
      new Promise(r =>
        srv.listen(0, () =>
          sock
            .connect(srv.address().port)
            .on("data", () => {})
            .on("close", () => {
              srv.close();
              r();
            }),
        ),
      ),
    () =>
      new Promise(r =>
        hs.listen(0, () =>
          http.get({ port: hs.address().port, agent: ag }, x =>
            x.resume().on("end", () => {
              hs.close();
              r();
            }),
          ),
        ),
      ),
    () => req("path"),
    () => nf.format(1.5),
    () => rev.revoke(),
    () => [...mi, ...si, ...sti],
    () => pt.end("a"),
    () => dup.end("a"),
    () => cons.log({ a: 1 }),
    () => mp.set("x", "y"),
    () => {
      all.resolve();
      return fin;
    },
    () => cb(() => {}),
    () => util.inspect([u, h, c, et, t, im, srv, pt, mime, ar, als, d], { depth: 4, showHidden: true }),
    () => Bun.gc(true),
  ]) {
    try {
      await f();
    } catch (e) {
      console.log("FAIL", String(f), e);
    }
  }
  console.log("ok", n > 10);
});

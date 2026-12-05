import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

const prelude = `
  const domain = require("domain"), zlib = require("zlib"), http = require("http");
  const where = () => (process.domain?.name ?? "-") + "[" + domain._stack.map(it => it.name) + "]";
  const silent = name => Object.assign(domain.create(), { name });
  const create = (name, then) => silent(name).on("error", e => (console.log(name, "got", e.message ?? e, where()), then?.()));
  const boom = message => () => { throw new Error(message); };
  const listen = () => process.on("uncaughtException", e => console.log("process got", e.message, where()));
`;

async function run(cmd: string[], cwd?: string) {
  await using proc = Bun.spawn({ cmd: [bunExe(), ...cmd], env: bunEnv, cwd, stderr: "ignore" });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  return [stdout.trimEnd().split("\n"), exitCode];
}

// The output is that of Node.js 26, except where a comment says so.
describe.concurrent("node:domain", () => {
  test.each<[string, string, string[], number?]>([
    [
      "a callback has the innermost domain alone",
      `create("a").run(() => create("b").run(() => zlib.gzip("", () => console.log(where())))); console.log(where());`,
      ["-[]", "b[b]"],
    ],
    [
      "the stack does not grow from callback to callback",
      `let i = 0; (function next() { create(i).run(() => ++i < 9 ? setImmediate(next) : console.log(where())); })();`,
      ["8[7,8]"],
    ],
    [
      "domains that run at the same time stay apart",
      `const gzip = require("util").promisify(zlib.gzip);
       Promise.all([..."abc"].map(it => create(it).run(async () => (await gzip(it), where())))).then(it => console.log(it.join()));`,
      ["a[a],b[b],c[c]"],
    ],
    [
      "an outer domain does not get the error of a callback",
      `listen(); create("a").run(() => silent("b").run(() => zlib.gzip("", () => { console.log(where()); boom("x")(); })));`,
      ["b[b]", "process got x -[]"],
    ],
    [
      "run() unwinds to the event loop",
      `setImmediate(() => console.log(where())); create("a").run(() => silent("b").run(boom("x"))); console.log("no");`,
      ["a got x -[]", "-[]"],
    ],
    ["a primitive thrown by the entry point", `create("a").run(() => { throw "x"; });`, ["a got x -[]"]],
    ["run() lets the caller catch", `try { create("a").run(boom("x")); } catch { console.log("caught"); }`, ["caught"]],
    [
      "an error that was caught belongs to the domain it is thrown in next",
      `const e = new Error("x"), a = create("a");
       try { a.run(() => { throw e; }); } catch { a.exit(); }
       create("b").run(() => zlib.gzip("", () => { throw e; }));`,
      ["b got x -[]"],
    ],
    [
      "a listener throws to the outer domain",
      `setImmediate(() => create("a").run(() => create("b", boom("y")).run(boom("x"))));`,
      ["b got x a[a]", "a got y -[]"],
    ],
    [
      "the last listener throws",
      `listen(); create("a", boom("y")).run(() => zlib.gzip("", boom("x")));`,
      ["a got x -[]"],
      7,
    ],
    [
      "what a listener starts is outside of its domain",
      `listen(); create("a", () => zlib.gzip("", boom("y"))).run(() => zlib.gzip("", boom("x")));`,
      ["a got x -[]", "process got y -[]"],
    ],
    [
      "nobody listens",
      `silent("a").run(() => zlib.gzip("", () => { console.log(where()); boom("x")(); }));`,
      ["a[a]"],
      1,
    ],
    [
      "enter() holds for callbacks from before, until an uncaught exception",
      `setTimeout(() => console.log(where()), 1); setTimeout(boom("x"), 2); setTimeout(() => console.log(where()), 3);
       create("a").enter();`,
      ["a[a]", "a got x -[]", "-[]"],
    ],
    [
      "exit() in one callback leaves the others alone",
      `const a = create("a");
       a.run(() => { setImmediate(() => { a.exit(); console.log(where()); a.enter(); }); setImmediate(() => console.log(where())); });
       setImmediate(() => console.log(where()));`,
      ["-[]", "a[a]", "-[]"],
    ],
    [
      "bind() and intercept() pass this, arguments and result",
      `console.log(create("a").bind(function (x) { return this.y + x + where(); }).call({ y: "y" }, "x"));
       console.log(create("b").intercept(x => x + where())("not an error", "x"));`,
      ["yxa[a]", "xb[b]"],
    ],
    [
      "bind() inside another domain",
      `create("a").run(() => zlib.gzip("", create("b").bind(boom("x"))));`,
      ["b got x a[a]"],
    ],
    [
      "process.domain can be set aside",
      `listen();
       create("a").run(function () {
         process.domain = domain.active = null;
         setImmediate(boom("x"));
         process.domain = domain.active = this;
         setImmediate(boom("y"));
       });
       console.log(where());`,
      ["-[]", "process got x -[]", "a got y -[]"],
    ],
    [
      "unhandled rejections",
      `process.on("unhandledRejection", e => console.log("process got", e.message));
       create("a").run(() => Promise.reject(new Error("x")));
       Promise.reject(new Error("y"));`,
      ["a got x -[]", "process got y"],
    ],
    [
      "a throw out of run() in a promise job",
      `Promise.resolve().then(() => create("a").run(() => silent("b").run(boom("x"))));`,
      ["a got x -[]"],
    ],
    [
      "assignments to process.domain do not pile up",
      `for (const d of [create("a"), create("b")]) {
         let i = 0;
         d.run(function next() { process.domain = create(++i); i < 9 ? setImmediate(next) : console.log(domain._stack.length); });
         setImmediate(() => console.log(where()));
       }
       create("c", function () { "use strict"; domain._stack = domain._stack; create("d").exit.call(null); }).run(boom("x"));`,
      ["c got x -[]", "-[]", "-[]", "1", "1"],
    ],
    [
      "an 'error' event nobody listens for",
      `create("a").run(() => zlib.createGunzip().end("junk"));`,
      ["a got incorrect header check -[]"],
    ],
    [
      "add() leaves an error to the emitter's own listener",
      `const e = new (require("events"))();
       create("b").add(e);
       create("a").add(e);
       e.emit("error", new Error("x"));
       e.on("error", () => console.log("own")).emit("error", new Error("y"));`,
      ["a got x -[]", "own"],
    ],
    [
      "'uncaughtExceptionMonitor' comes first",
      `process.on("uncaughtExceptionMonitor", () => console.log("monitor", where()));
       create("a").run(() => zlib.gzip("", boom("x")));`,
      ["monitor a[a]", "a got x -[]"],
    ],
    [
      // Node.js reports it from a tick: "b got x -[]" comes last.
      "an error reported inside run() leaves the stack alone",
      `create("a").run(() => {
         const target = new EventTarget();
         target.addEventListener("x", boom("x"));
         create("b").run(() => target.dispatchEvent(new Event("x")));
         console.log(where());
       });`,
      ["b got x a[a]", "a[a]"],
    ],
    [
      "a domain for each request",
      `const server = http.createServer((req, res) => {
         console.log(where());
         create(req.url, () => res.end()).run(req.url == "/sync" ? boom("x") : () => zlib.gzip("", boom("x")));
       });
       server.listen(0, "127.0.0.1", async () => {
         for (const path of ["/sync", "/async"]) await fetch("http://127.0.0.1:" + server.address().port + path);
         process.exit();
       });`,
      ["-[]", "/sync got x -[]", "-[]", "/async got x -[]"],
    ],
    [
      "an aborted response is no error",
      `const server = http.createServer((req, res) => res.write("x")).listen(0, "127.0.0.1", () => {
         create("a").run(() => http.get({ host: "127.0.0.1", port: server.address().port }, res => {
           res.resume().on("close", () => setImmediate(() => { console.log("close"); server.close(); }));
           server.closeAllConnections();
         }));
       });`,
      ["close"],
    ],
    [
      "in a Worker",
      `const { Worker, isMainThread } = require("worker_threads");
       if (isMainThread) new Worker(__filename).on("exit", code => console.log(code));
       else create("a").run(() => zlib.gzip("", boom("x")));`,
      ["a got x -[]", "0"],
    ],
  ])("%s", async (_, script, stdout, exitCode = 0) => {
    using dir = tempDir("domain", { "index.cjs": prelude + script });
    expect(await run(["index.cjs"], String(dir))).toEqual([stdout, exitCode]);
  });

  test.each([
    ["throw", ["a got x -[]"]],
    ["strict", ["process got x", "a got x -[]"]],
  ])("--unhandled-rejections=%s", async (mode, stdout) => {
    const script = `
      process.on("uncaughtException", e => console.log("process got", e.message));
      create("a").run(() => Promise.reject(new Error("x")));`;
    expect(await run(["--unhandled-rejections=" + mode, "-e", prelude + script])).toEqual([stdout, 0]);
  });

  test("comes before the test runner", async () => {
    using dir = tempDir("domain", {
      "a.test.js": `${prelude}
        test("throws", done => create("a", done).run(() => zlib.gzip("", boom("x"))));
        test("rejects", done => create("b", done).run(() => void Promise.reject(new Error("y"))));`,
      "b.test.js": `${prelude}
        test("throws", done => create("a", boom("y")).run(() => zlib.gzip("", boom("x"))));`,
      "c.test.js": `${prelude}
        test("passes", () => {});
        create("a").run(boom("x"));`,
    });
    expect(await Promise.all([..."abc"].map(it => run(["test", `./${it}.test.js`], String(dir))))).toEqual([
      [[expect.any(String), "a got x -[]", "b got y -[]"], 0],
      [[expect.any(String), "a got x -[]"], 1],
      [[expect.any(String)], 1],
    ]);
  });

  test("the onError of a Bun.ModuleGraph comes between the graph's domains and the host's", async () => {
    using dir = tempDir("domain", {
      "tenant.js": `${prelude}
        export const own = then => create("own", then).run(() => zlib.gzip("", boom("x")));
        export const rejects = then => create("own", then).run(async () => boom("x")());
        export const throwing = () => {
          const d = create("own", () => (d.enter(), d.run(boom("y"))));
          d.run(() => zlib.gzip("", boom("x")));
        };
        export const none = () => zlib.gzip("", boom("x"));
        export const enters = then => { create("own").enter(); then(); };`,
      "index.js": `${prelude}
        let next;
        const graph = new Bun.ModuleGraph({ onError: e => next(console.log("onError got", e.message)) });
        const tenant = await graph.import(import.meta.dir + "/tenant.js");
        const then = () => next(console.log(Bun.ModuleGraph.current === graph));
        for (const name of ["own", "rejects", "throwing", "none"])
          await new Promise(resolve => create("host").run(() => graph.run(() => tenant[name](then, (next = resolve)))));
        setImmediate(() => graph.run(() => tenant.enters(then)));
        setImmediate(() => console.log(where()));`,
    });
    const own = ["own got x -[]", "true"];
    expect(await run(["index.js"], String(dir))).toEqual([
      [...own, ...own, "own got x -[]", "onError got y", "onError got x", "true", "-[]"],
      0,
    ]);
  });

  test("lets go of domains that were left", async () => {
    const script = `
      const refs = [];
      (function next() {
        const d = silent("a");
        refs.push(new WeakRef(d));
        try {
          d.run(() => {
            setImmediate(refs.length < 200 ? next : () => console.log(where(), Bun.gc(true) && refs.filter(it => it.deref()).length < 50));
            if (refs.length % 2) boom("x")();
          });
        } catch {}
      })();`;
    expect(await run(["-e", prelude + script])).toEqual([["a[a] true"], 0]);
  });
});

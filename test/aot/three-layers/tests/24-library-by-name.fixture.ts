import { check } from "../src/show";
import { builtKey } from "fake-shapes";
const F = "24";
const how = (f: unknown) =>
  typeof f !== "function" ? typeof f : /\[native code\]/.test(Function.prototype.toString.call(f)) ? "no text" : "TEXT";
check(F, "library modules under computed names", () =>
  [
    "path/posix",
    "http",
    "child_process",
    "crypto",
    "perf_hooks",
    "dgram",
    "zlib",
    "assert",
    "worker_threads",
    "diagnostics_channel",
    "readline",
    "tty",
    "net",
    "os",
    "querystring",
    "string_decoder",
  ].map(name => {
    try {
      return [name, Object.keys(require(builtKey("node:", name))).length > 0];
    } catch (e) {
      return [name, String((e as Error).message).slice(0, 60)];
    }
  }),
);
check(F, "is the library compiled", () => {
  const all: Record<string, unknown> = {
    http: require("node:http").createServer,
    cp: require("node:child_process").spawn,
    zlib: require("node:zlib").gzipSync,
    crypto: require("node:crypto").createHash,
    assert: require("node:assert").strictEqual,
    wt: require("node:worker_threads").Worker,
    path: require("node:path").join,
    util: require("node:util").inspect,
    net: require("node:net").connect,
    tls: require("node:tls").connect,
    os: require("node:os").tmpdir,
    qs: require("node:querystring").parse,
  };
  const ways = new Set(Object.keys(all).map(k => how(all[k])));
  return ways.has("undefined") ? "a function is missing" : Object.keys(all).length;
});
check(F, "a worker starts", async () => {
  const { Worker } = require("node:worker_threads");
  return new Promise(resolve => {
    const w = new Worker(`require("worker_threads").parentPort.postMessage([1, "two"])`, { eval: true });
    w.on("message", (m: unknown) => {
      resolve(m);
      w.terminate();
    });
    w.on("error", (e: Error) => resolve("error: " + e.message.slice(0, 50)));
  });
});
check(F, "a global replaced by a computed name", () => {
  const saved: Record<string, unknown> = {};
  const target: any = globalThis;
  const out: unknown[] = [];
  for (const name of ["setTimeout", "setInterval", "clearTimeout", "Date"]) {
    saved[name] = target[name];
    try {
      target[name] = function fake() {
        return "fake " + name;
      };
      out.push(target[name]());
    } catch (e) {
      out.push(String((e as Error).message).slice(0, 40));
    }
    target[name] = saved[name];
  }
  return out;
});

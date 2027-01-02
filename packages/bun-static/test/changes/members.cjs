// Code from disk replaces each function of each module, and a method of each of its classes and objects. The program sees that, or is told.
const MODULES = {
  "assert": () => require("node:assert"),
  "async_hooks": () => require("node:async_hooks"),
  "buffer": () => require("node:buffer"),
  "child_process": () => require("node:child_process"),
  "cluster": () => require("node:cluster"),
  "crypto": () => require("node:crypto"),
  "dgram": () => require("node:dgram"),
  "diagnostics_channel": () => require("node:diagnostics_channel"),
  "dns": () => require("node:dns"),
  "dns/promises": () => require("node:dns/promises"),
  "events": () => require("node:events"),
  "fs": () => require("node:fs"),
  "fs/promises": () => require("node:fs/promises"),
  "http": () => require("node:http"),
  "http2": () => require("node:http2"),
  "https": () => require("node:https"),
  "net": () => require("node:net"),
  "os": () => require("node:os"),
  "path": () => require("node:path"),
  "perf_hooks": () => require("node:perf_hooks"),
  "querystring": () => require("node:querystring"),
  "readline": () => require("node:readline"),
  "readline/promises": () => require("node:readline/promises"),
  "stream": () => require("node:stream"),
  "stream/promises": () => require("node:stream/promises"),
  "stream/consumers": () => require("node:stream/consumers"),
  "string_decoder": () => require("node:string_decoder"),
  "timers": () => require("node:timers"),
  "timers/promises": () => require("node:timers/promises"),
  "tls": () => require("node:tls"),
  "tty": () => require("node:tty"),
  "url": () => require("node:url"),
  "util": () => require("node:util"),
  "v8": () => require("node:v8"),
  "vm": () => require("node:vm"),
  "worker_threads": () => require("node:worker_threads"),
  "zlib": () => require("node:zlib"),
};
const run = require(process.argv[2]);

function pathsIn(name) {
  const [paths, seen] = [[], new Set()];
  (function walk(o, path) {
    if (seen.has(o)) return;
    seen.add(o);
    let count = 0;
    for (const key of Object.getOwnPropertyNames(o)) {
      if (/^(constructor|caller|arguments|super_|_events)$/.test(key)) continue;
      const d = Object.getOwnPropertyDescriptor(o, key);
      const value = path.length ? d.value : o[key];
      if (typeof value === "function" && d.writable && (!path.length || !count++)) paths.push([...path, key].join("."));
      if (Object(value) === value && path.at(-1) !== "prototype" && path.length < 2) walk(value, [...path, key]);
    }
  })(process.getBuiltinModule(name), []);
  return paths.join(" ");
}
function replace(name, path) {
  const keys = path.split(".");
  const key = keys.pop();
  const o = keys.reduce((o, key) => o[key], process.getBuiltinModule(name));
  const old = o[key];
  o[key] = new Proxy(old, { get: (f, key) => key === "isNew" || f[key] });
  return () => void (o[key] = old);
}

let isTold;
process.removeAllListeners("warning");
process.on("warning", ({ message }) => (isTold ||= message.includes("was replaced")));
process.on("uncaughtException", ({ message }) => (isTold ||= message.includes("Cannot change")));
(async () => {
  const there = run(`({ pathsIn: ${pathsIn}, replace: ${replace} })`);
  for (const name in MODULES) {
    const missed = [];
    for (const path of there.pathsIn(name).split(" ")) {
      let undo;
      isTold = false;
      try {
        undo = there.replace(name, path);
      } catch {
        continue;
      }
      const { isNew } = path.split(".").reduce((o, key) => o[key], MODULES[name]());
      undo();
      await new Promise(resolve => setImmediate(resolve));
      if (!isNew && !isTold) missed.push(path);
    }
    console.log(name, missed);
  }
  run("require('stream').Readable.prototype.isPaused = () => 5");
  console.log(new (MODULES.stream().PassThrough)().isPaused());
})();

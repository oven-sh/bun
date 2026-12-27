// What the system library's versions have of their own is no change of the program's.
const modules = {
  "assert": require("node:assert"),
  "async_hooks": require("node:async_hooks"),
  "bun:sqlite": require("bun:sqlite"),
  "child_process": require("node:child_process"),
  "crypto": require("node:crypto"),
  "dgram": require("node:dgram"),
  "diagnostics_channel": require("node:diagnostics_channel"),
  "dns": require("node:dns"),
  "fs": require("node:fs"),
  "http": require("node:http"),
  "http2": require("node:http2"),
  "https": require("node:https"),
  "net": require("node:net"),
  "os": require("node:os"),
  "perf_hooks": require("node:perf_hooks"),
  "querystring": require("node:querystring"),
  "readline": require("node:readline"),
  "stream": require("node:stream"),
  "timers/promises": require("node:timers/promises"),
  "tls": require("node:tls"),
  "tty": require("node:tty"),
  "url": require("node:url"),
  "util": require("node:util"),
  "ws": require("ws"),
  "zlib": require("node:zlib"),
};
const touch = () => {
  for (const module of Object.values(modules))
    for (const key of Object.keys(module)) if (/^[A-Z]|^promises|^inspect/.test(key)) module[key]?.prototype;
  return [Response, Headers, Blob, ReadableStream, WebSocket, WeakRef, Bun.Glob, Bun.CryptoHasher, Intl.DateTimeFormat];
};
const kept = touch();
const run = require(process.argv[2]);
// Some of the engine's classes get a test for the library's instances.
const keysOf = "x => Reflect.ownKeys(x).filter(key => key !== Symbol.hasInstance).map(String).sort()";
const keys = `o => [o, o.prototype ?? {}].map(${keysOf}).join(" ")`;
for (const name in modules)
  console.log(
    run(`const o = require("${name}");
      [o, ...Object.keys(o).filter(key => /^[A-Z]|^promises|^inspect/.test(key)).map(key => Object(o[key]))].map(${keys}).join("\\n")`),
  );
console.log(
  kept.length,
  run(`[Response, Headers, Blob, WebSocket, Bun.Glob, Intl.DateTimeFormat].map(${keys}).join()`),
);

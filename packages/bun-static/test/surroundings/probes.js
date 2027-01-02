import cluster from "node:cluster";
import { rmSync, writeFileSync } from "node:fs";
import inspector from "node:inspector";
import { builtinModules, createRequire, isBuiltin } from "node:module";
import os from "node:os";
import { constants, eventLoopUtilization, PerformanceObserver as ObserverOfNode } from "node:perf_hooks";
import { Writable } from "node:stream";
import { isatty } from "node:tty";
import util from "node:util";
import v8 from "node:v8";
import { getEnvironmentData } from "node:worker_threads";
import { checkpoint, log } from "../system/common.js";

const listener = event => log(event.type);
addEventListener("offline", listener);
addEventListener("online", listener);
removeEventListener("online", listener);
process.setSourceMapsEnabled(true);
cluster.removeListener("message", listener).on("message", listener);
if (require.extensions) require.extensions[".page"] = listener;
globalThis.added = 1;
delete globalThis.alert;

const observer = new PerformanceObserver((list, self) => {
  log(self === observer, list instanceof PerformanceObserverEntryList, list.getEntriesByName("b").length);
  log(list.getEntries().map(entry => [entry.entryType, entry.name]));
});
observer.observe({ entryTypes: ["mark", "measure"] });
new ObserverOfNode(() => log("collected")).observe({ entryTypes: ["gc"] });
performance.mark("a");
checkpoint();
performance.mark("b");
await Bun.sleep(1);
performance.measure("c", "a", "b");
log(observer.takeRecords().length, observer.disconnect(), ObserverOfNode.supportedEntryTypes);

log(
  Object.keys(globalThis).sort(),
  Object.getOwnPropertyNames(globalThis)
    .filter(name => !name.startsWith("Shadow"))
    .sort(),
  globalThis instanceof Object,
);
log(navigator.platform, cluster.isPrimary, cluster.isWorker, inspector.url(), getEnvironmentData("a"), isatty(1));
log(
  constants,
  constants.NODE_PERFORMANCE_GC_MAJOR,
  eventLoopUtilization(),
  process.config,
  process.hasUncaughtExceptionCaptureCallback(),
);
log(
  Object.keys(process.binding("constants")),
  process.binding("constants").fs,
  v8.startupSnapshot.isBuildingSnapshot(),
);
log(
  Object.keys(v8.getHeapStatistics()),
  v8.getHeapSpaceStatistics().map(space => space.space_name),
);
log(os.cpus().map(cpu => [cpu.model, typeof cpu.speed, Object.keys(cpu.times)]));
log([process.dlopen, process.setuid, Bun.build, Bun.Transpiler].map(f => typeof f));
for (const { prototype } of [URL, URLSearchParams, AbortSignal])
  log(
    Object.entries(Object.getOwnPropertyDescriptors(prototype))
      .map(([key, d]) => [key, !!d.get, !!d.set])
      .sort(),
  );

log(cluster.listenerCount("message"), cluster.emit("message", { type: "of a worker" }), Buffer.from("ab").fill());

// As esbuild and Rollup import a module.
var describe = Object.getOwnPropertyDescriptor;
function copyOf(from, to = {}, found) {
  for (const key of Object.getOwnPropertyNames(from))
    Object.defineProperty(to, key, {
      get: () => from[key],
      enumerable: !(found = describe(from, key)) || found.enumerable,
    });
  return to;
}
function namespaceOf(from, to = {}) {
  for (const key of Object.keys(from)) {
    const found = Object.getOwnPropertyDescriptor(from, key);
    Object.defineProperty(to, key, found.get ? found : { enumerable: true, get: () => from[key] });
  }
  return to;
}
for (const copy of [copyOf, namespaceOf])
  log(copy(process).platform, Object.keys(copy(v8)).sort(), copy(cluster).isPrimary);

const load = createRequire(import.meta.url);
log(
  builtinModules,
  ["fs", "node:fs", "node:test", "test", "absent"].map(isBuiltin),
  process.getBuiltinModule("absent"),
);
for (const name of ["os", "node:os", "absent-package", "@absent/package/file.js"])
  for (const f of [load, load.resolve, name => import(name)])
    try {
      log(typeof (await f(name)));
    } catch (error) {
      log(error.name, error.code, error.message.replace(/ \/.*/, ""), error instanceof Error);
      for (const colors of [false, true]) log(Bun.inspect([error], { colors }).replace(/'\/.*'/, ""));
    }
for (const meta of [import.meta])
  log(typeof meta.resolve, meta.url === import.meta.url, "env" in meta, meta.hot, Object.keys(meta));
for (const meta of [import.meta]) log(String(meta), "valueOf" in meta, meta.hasOwnProperty("url"), meta.__proto__);

log(util.parseEnv(`A=1\n# no\nexport B = "é\\n2" # why\nC='$A'\nD=\n7=x\n__proto__=y\nA=3`), util.parseEnv(""));
const file = `${os.tmpdir()}/variables-${process.pid}`;
writeFileSync(file, "ADDED=1\nPATH=replaced");
log(process.loadEnvFile(file), process.env.ADDED, process.env.PATH === "replaced", rmSync(file));
try {
  process.loadEnvFile(file);
} catch (error) {
  log(error.code);
}

const stdout = new Writable({ write: (chunk, _, done) => done(log(`${chunk}`)) });
const own = new console.Console(stdout);
(own.group("a"), own.log("%s", 1, new Map([[1, {}]])), own.table([{ a: "日" }]));
log(util.styleText(["bold", "red"], "a", { validateStream: false }), util.styleText("red", "a"));
await new Promise(resolve => util.callbackify(() => Promise.reject(null))(error => resolve(log(error.code))));

log(["", "a", `<a b="c">'日'&`, 1, null].map(text => Bun.escapeHTML(text)));
log(Bun.escapeHTML(), Bun.escapeHTML.length);
const ids = Array.from({ length: 50 }, () => Bun.randomUUIDv7());
log(ids.every((id, n) => /^\w{8}-\w{4}-7\w{3}-[89ab]\w{3}-\w{12}$/.test(id) && !(id <= ids[n - 1])));
const pieces = [new Uint16Array([1, 2]).subarray(1), Uint8Array.of(3, 4).buffer];
log(Bun.concatArrayBuffers(pieces).byteLength, Bun.concatArrayBuffers(pieces, 3, true), Bun.allocUnsafe(2).length);

if (process.env.ENGINE_AT) for (const type of ["online", "offline"]) dispatchEvent(new Event(type));
if (process.env.ENGINE_AT) log(require.extensions[".page"] === listener, Object.keys(require.extensions));

import { check } from "../src/show";
import { libraryOfPackage, libraryByName } from "fake-shapes/ops";
import { required, namespaces, defaults } from "../src/library";
import * as fsHere from "node:fs";
import eventsHere, { EventEmitter } from "node:events";
import { AsyncLocalStorage } from "node:async_hooks";
import { Readable } from "node:stream";
const F = "46";
const names: Record<string, string> = {
  fs: "node:fs",
  events: "node:events",
  path: "node:path",
  util: "node:util",
  stream: "node:stream",
  perf: "node:perf_hooks",
  timers: "node:timers",
  http: "node:http",
  als: "node:async_hooks",
};
check(F, "one object for a library module, whoever asks", async () => {
  const out: unknown[] = [];
  for (const [short, name] of Object.entries(names)) {
    const here = require(name);
    const all = [
      libraryOfPackage(short),
      required(short),
      libraryByName(name),
      libraryByName(name.slice(5)),
      require(["node", name.slice(5)].join(":")),
      process.getBuiltinModule(name),
      (await import(name)).default,
      (await import(name.slice(5))).default,
      require("node:module").createRequire(import.meta.url)(name),
    ];
    out.push([short, all.map(x => x === here)]);
  }
  return out;
});
check(F, "members are the same functions", () => [
  fsHere.readFileSync === libraryOfPackage("fs").readFileSync,
  fsHere.watchFile === required("fs").watchFile,
  namespaces.fs.watchFile === fsHere.watchFile,
  EventEmitter === libraryOfPackage("events"),
  eventsHere === defaults.events,
  EventEmitter === required("events").EventEmitter,
  AsyncLocalStorage === libraryOfPackage("als").AsyncLocalStorage,
  namespaces.als.AsyncLocalStorage === AsyncLocalStorage,
  Readable === libraryOfPackage("stream").Readable,
  defaults.stream.Readable === Readable,
  new (libraryOfPackage("stream").Readable)({ read() {} }) instanceof Readable,
  new EventEmitter() instanceof required("events"),
]);
check(F, "state of a library module is one", () => {
  const old = EventEmitter.defaultMaxListeners;
  libraryOfPackage("events").defaultMaxListeners = 23;
  const seen = [
    EventEmitter.defaultMaxListeners,
    required("events").defaultMaxListeners,
    new EventEmitter().getMaxListeners(),
    new (libraryByName("events"))().getMaxListeners(),
  ];
  EventEmitter.defaultMaxListeners = old;
  const store = new AsyncLocalStorage<number>();
  const inPackage = store.run(5, () => libraryOfPackage("als").AsyncLocalStorage.snapshot()(() => store.getStore()));
  return [
    seen,
    inPackage,
    libraryOfPackage("util").inspect.defaultOptions === required("util").inspect.defaultOptions,
    libraryOfPackage("http").globalAgent === required("http").globalAgent,
    libraryOfPackage("http").globalAgent === require("node:http").globalAgent,
  ];
});
check(F, "watchers of one file", async () => {
  const file = require("node:path").join(
    require("node:os").tmpdir(),
    "border-46-" + process.pid + "-" + Math.random().toString(36).slice(2),
  );
  fsHere.writeFileSync(file, "a");
  let here = 0,
    there = 0;
  const a = () => {
      here++;
    },
    b = () => {
      there++;
    };
  fsHere.watchFile(file, { interval: 5 }, a);
  libraryOfPackage("fs").watchFile(file, { interval: 5 }, b);
  let size = 1;
  const grow = () => fsHere.writeFileSync(file, "b".repeat(++size));
  for (let i = 0; i < 400 && !(here && there); i++) {
    grow();
    await new Promise(r => setTimeout(r, 25));
  }
  required("fs").unwatchFile(file, a);
  await new Promise(r => setTimeout(r, 50));
  const atStop = here;
  const before = there;
  for (let i = 0; i < 400 && there === before; i++) {
    grow();
    await new Promise(r => setTimeout(r, 25));
  }
  libraryByName("fs").unwatchFile(file);
  fsHere.unlinkSync(file);
  return [atStop > 0, here === atStop, there > before];
});
check(F, "performance observers", async () => {
  const { PerformanceObserver, performance } = require("node:perf_hooks");
  let seen = 0;
  const o = new PerformanceObserver((l: any) => {
    seen += l.getEntries().length;
  });
  o.observe({ entryTypes: ["mark"] });
  libraryOfPackage("perf").performance.mark("m1");
  required("perf").performance.mark("m2");
  performance.mark("m3");
  for (let i = 0; i < 2000 && seen < 3; i++) await new Promise(r => setTimeout(r, 5));
  o.disconnect();
  return [seen, libraryOfPackage("perf").performance === performance, globalThis.performance === performance];
});

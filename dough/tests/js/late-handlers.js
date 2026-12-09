// What the listeners of unhandledRejection leave to be done, from where the promise has been rejected
const { spawnSync } = require("node:child_process");
const ways = {
  main: go => go(),
  tick: go => process.nextTick(go),
  job: go => queueMicrotask(go),
  timer: go => setTimeout(go, 1),
  immediate: go => setImmediate(go),
  file: go => require("node:fs").readFile(__filename, go),
  promisedFile: go => require("node:fs").promises.readFile(__filename).then(go),
  key: go => require("node:crypto").pbkdf2("a", "b", 1, 8, "sha1", go),
  digest: go => crypto.subtle.digest("SHA-1", new Uint8Array(1)).then(go),
  gzip: go => require("node:zlib").gzip("a", go),
  imported: go => import("node:os").then(go),
  port(go) {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => (go(), port1.close());
    port2.postMessage(1);
  },
  broadcast(go) {
    const a = new BroadcastChannel("a"), b = new BroadcastChannel("a");
    a.onmessage = () => (a.close(), b.close(), go());
    b.postMessage(1);
  },
};
const way = process.argv[2];
if (way === undefined) {
  for (const name in ways) console.log(name, `${spawnSync(process.execPath, [__filename, name]).stdout}`.trim());
} else {
  const log = [];
  process.on("unhandledRejection", (reason, promise) => {
    log.push("unhandled");
    promise.catch(() => log.push("caught"));
    process.nextTick(() => log.push("tick"));
    setImmediate(() => log.push("immediate"));
  });
  process.on("rejectionHandled", () => log.push("handled"));
  process.on("exit", () => console.log(log.join(" ")));
  ways[way](() => void Promise.reject(1));
}

// DOUGH_GC_SMALL_PAGES=1   A process ends while its workers compute, start processes and start threads.
const { Worker, isMainThread, parentPort, workerData } = require("worker_threads"), { spawnSync } = require("child_process"), { writeSync } = require("fs");
const how = isMainThread ? process.argv[2] : workerData;

function goOn() {
  const all = Array.from({ length: 50000 }, (_, i) => ({ i, text: "n" + i }));
  parentPort.postMessage(0);
  (function again() {
    for (let i = 0; i < all.length; i++) if (all[i].i !== i || all[i].text.length < 2) writeSync(1, "broken\n");
    if (how === "processes") spawnSync("true");
    if (how === "threads") new Worker(__filename, { workerData: "nothing" }).on("exit", again);
    else setImmediate(again);
  })();
}

function end() {
  const all = [];
  for (let i = 0; i < 1500000; i++) all.push({ i, next: null, more: i });
  let begun = 0;
  for (let i = 0; i < 3; i++) new Worker(__filename, { workerData: how }).on("message", () => ++begun === 3 && (console.log(all.length), process.exit(3)));
}

if (how == null) {
  for (const each of ["sums", "processes", "threads"]) {
    const { status, signal, stdout, stderr } = spawnSync(process.execPath, [__filename, each], { encoding: "utf8" });
    console.log(each, status, signal, stdout + stderr);
  }
} else if (isMainThread) end();
else if (how !== "nothing") goOn();

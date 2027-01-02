// A handler that comes after the report of a rejection is reported too, whatever has been collected in between.
const counts = { reported: 0, handled: 0 };
process.on("unhandledRejection", () => counts.reported++);
process.on("rejectionHandled", () => counts.handled++);
const turn = () => new Promise(resolve => setImmediate(resolve));
// This starts the engine.
console.log(new Intl.NumberFormat("en").format(process.argv.length));

const all = [];
for (let n = 0; n < 100; n++) all.push(Promise.reject(n));
for (let n = 0; n < 3; n++) (await turn(), Bun.gc(true));
for (let n = 0; n < 2; n++) {
  for (const promise of all) promise.catch(() => {});
  (await turn(), Bun.gc(true), await turn());
  console.log(counts.reported, counts.handled);
}

// The engine comes first with these, so a second handler is no news.
const others = [];
for (let n = 0; n < 20; n++) others.push(Promise.reject(n));
await Promise.allSettled(others.map(promise => WebAssembly.compileStreaming(promise)));
for (let n = 0; n < 3; n++) (await turn(), Bun.gc(true));
for (const promise of others) promise.catch(() => {});
(await turn(), await turn());
console.log(counts.reported, counts.handled);

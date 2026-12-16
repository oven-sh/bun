// Servers are collected while a Thread that never gets to its event loop is the current one of their native thread.
import assert from "node:assert";

const [kind, limitInMB] = process.argv.slice(2);
const hostname = "127.0.0.1";
const body = Buffer.alloc(1 << 20, "x");
const jobs = { left: 0, ended: false };

// Like a worker of a blocking pool. What is collected in its job is also destroyed there.
function work() {
  while (!Atomics.load(jobs, "ended")) {
    if (!Atomics.load(jobs, "left")) {
      Atomics.wait(jobs, "left", 0, 10);
      continue;
    }
    Bun.gc(true);
    Atomics.sub(jobs, "left", 1);
    Atomics.notify(jobs, "left");
  }
}
const worker = new Thread(
  kind === "function"
    ? work
    : async () => {
        await null;
        work();
      },
);

async function runJobs(count) {
  Atomics.add(jobs, "left", count);
  Atomics.notify(jobs, "left");
  for (let left; (left = Atomics.load(jobs, "left"));) await Atomics.waitAsync(jobs, "left", left).value;
}

async function startAndStop() {
  const server = Bun.serve({ hostname, port: 0, routes: { "/": new Response(body) } });
  const response = await fetch(server.url);
  assert.strictEqual((await response.arrayBuffer()).byteLength, body.length);
  await server.stop(true);
}

async function useServers(rounds) {
  for (let round = 0; round < rounds; round++) {
    const ended = new Thread(startAndStop);
    // Its server is collected while its event loop still runs.
    const running = new Thread(async () => {
      await startAndStop();
      await runJobs(1);
    });
    await Promise.all([ended.asyncJoin(), running.asyncJoin()]);
    await runJobs(1);
  }
}

const megabytes = () => process.memoryUsage().rss / (1 << 20);
await useServers(10);
const before = megabytes();
await useServers(40);
const grown = megabytes() - before;
assert(grown < Number(limitInMB), `80 servers left ${Math.round(grown)} MB`);
Atomics.store(jobs, "ended", true);
Atomics.notify(jobs, "left");
await worker.asyncJoin();
console.log("ok");

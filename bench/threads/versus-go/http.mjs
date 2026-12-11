// Serves `size` requests on 512 connections. Each looks up a symbol, counts the hit and answers with a suggestion in JSON.
// The client is in http.go, and runs on other cores.
import { cores, extra, lines, startClock, stopClock } from "./lib/harness.mjs";
import { sharedInts, startPool } from "./lib/pool.mjs";
import { suggest } from "./lib/text.mjs";
import { Channel, needThreads } from "./lib/threads.mjs";

const words = lines("words.txt");
const symbols = new Map(words.map((word, index) => [word, { index, hits: 0 }]));

function serve(port, countHit) {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port,
    reusePort: true,
    fetch({ url }) {
      const symbol = symbols.get(url.slice(url.lastIndexOf("/") + 1));
      const { index, distance } = suggest(words, symbol.index, 20);
      return Response.json({ suggestion: words[index], distance, hits: countHit(symbol) });
    },
  });
  return server.port;
}

let port;
if (VARIANT === "serial") {
  port = serve(0, symbol => ++symbol.hits);
} else if (VARIANT === "workers") {
  // Each Worker has a copy of the symbols, and the counts are in shared memory.
  const start = ({ port, hits }) => serve(port, symbol => Atomics.add(hits, symbol.index, 1) + 1);
  const pool = await startPool(start, cores - 1);
  const hits = sharedInts(words.length);
  port = start({ port: 0, hits });
  await Promise.all(pool.each({ port, hits }));
} else {
  needThreads(cores);
  const start = port => serve(port, symbol => Atomics.add(symbol, "hits", 1) + 1);
  const listening = new Channel(cores);
  port = start(0);
  for (let i = 1; i < cores; i++) new Thread(() => listening.send(start(port)));
  for (let i = 1; i < cores; i++) listening.receive();
}
startClock();
const load = Bun.spawn(["taskset", "-c", process.env.LOAD_CPUS, process.env.LOAD, "load", String(port)]);
Object.assign(extra, await load.stdout.json());
await load.exited;
stopClock(() => extra.checksum);

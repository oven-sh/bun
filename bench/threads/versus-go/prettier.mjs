// Formats `size` of Node's tests with unmodified Prettier. Threads share one instance of it. There is no version in Go.
import { readdirSync, readFileSync } from "node:fs";
import * as babel from "prettier/plugins/babel";
import * as estree from "prettier/plugins/estree";
import { format } from "prettier/standalone";
import { counter, size, startClock, stopClock, sum } from "./lib/harness.mjs";
import { sharedInts, startPool } from "./lib/pool.mjs";
import { threadPerCore } from "./lib/threads.mjs";

const directory = `${process.env.ROOT}/test/js/node/test/parallel/`;
const sources = readdirSync(directory)
  .filter(name => name.endsWith(".js"))
  .sort()
  .slice(0, size)
  .map(name => readFileSync(directory + name, "utf8"));

async function work(next) {
  let total = 0;
  for (let i; (i = next()) < sources.length;)
    total += Bun.hash.crc32(await format(sources[i], { parser: "babel", plugins: [babel, estree] }).catch(String));
  return total;
}

let totals;
if (VARIANT === "workers") {
  const pool = await startPool(next => work(() => Atomics.add(next, 0, 1)));
  startClock();
  totals = await Promise.all(pool.each(sharedInts(1)));
} else {
  startClock();
  if (VARIANT === "serial") totals = [await work(counter())];
  else totals = await Promise.all(threadPerCore(work).map(thread => thread.asyncJoin()));
}
stopClock(() => sum(totals));

// A signal for each job, beside one that lasts as long as the program. None of them may accumulate.
import { AsyncPool, Pool, rounds } from "./lib/shared.ts";

await using pool = new Pool(2);
await using asyncPool = new AsyncPool(2);
const shutdown = new AbortController();

function listenBriefly(signal) {
  const listener = () => {};
  signal.addEventListener("abort", listener);
  signal.removeEventListener("abort", listener);
}

for await (const r of rounds()) {
  const job = new AbortController();
  await pool.run(() => listenBriefly(job.signal));
  job.abort();
  (await pool.run(() => new AbortController())).abort();
  const either = AbortSignal.any([shutdown.signal, new AbortController().signal]);
  await asyncPool.run(() => listenBriefly(either));
  await new Thread(listenBriefly, either).asyncJoin();
  await Bun.sleep(1);
}

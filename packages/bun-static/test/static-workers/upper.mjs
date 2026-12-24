// Two threads pass a message back and forth, while one of them keeps so many megabytes.
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

const [megabytes, filler] = isMainThread ? process.argv.slice(2) : workerData;
const ROUNDS = 100;
const port = isMainThread ? new Worker(new URL(import.meta.url), { workerData: [megabytes, filler] }) : parentPort;
const [kept, received] = [[], []];

function messageFor(round) {
  const point = { x: round, ["key" + round]: "é€" + round, [round]: -1 };
  const shared = new SharedArrayBuffer(8 + (round % 4) * 100_000);
  return {
    round,
    points: [point, point, { ...point }, { x: 1 }, { x: 2 }],
    text: "long".repeat(40 * round),
    table: new Map([[point, new Set([2n ** 70n + BigInt(round)])]]),
    numbers: new Float64Array(20 * round).fill(round),
    big: new BigInt64Array([BigInt(round), -5n, 2n ** 40n]).sort().reverse(),
    counts: new Int32Array(shared, shared.byteLength - 8),
    total: new BigInt64Array(shared, shared.byteLength - 8),
  };
}

function summaryOf({ points, text, table, numbers, big, counts, total }) {
  const parts = [JSON.stringify(points), text.length, ...table.get(points[1]), numbers.at(-1)];
  return [...parts, big.join(), big.indexOf(-5n), big[0], counts[0], Atomics.load(total, 0)].join(" ");
}

port.on("message", message => {
  received.push(message);
  for (const { counts } of received) Atomics.add(counts, 0, 1);
  if (filler === (isMainThread ? "main" : "worker"))
    while (kept.length < (megabytes * 250 * message.round) / ROUNDS) kept.push(Array(500).fill(message));
  if (message.round > ROUNDS) return (console.log(received.map(summaryOf).join("\n")), port.terminate());
  const next = messageFor(message.round + 1);
  (received.push(next), port.postMessage(next));
});
if (isMainThread) port.on("exit", code => console.log("exit", code)).postMessage(messageFor(0));

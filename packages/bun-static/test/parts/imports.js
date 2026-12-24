// What packages do while they load.
import { SHARE_ENV, Worker } from "node:worker_threads";

console.log("start");
const copy = require("./copier.cjs");
for (const module of [require("node:process"), require("node:crypto"), require("node:events")])
  console.log(Object.keys(copy(module)).length === Object.keys(module).length);

const { env } = process;
((env.KEPT = "early"), (env.GONE = "early"), delete env.GONE);
console.log(SHARE_ENV, env.KEPT);
if (process.argv[2]) {
  const code = `process.env.SEEN = [process.env.KEPT, process.env.GONE].join()`;
  new Worker(code, { eval: true, env: SHARE_ENV }).on("exit", () => console.log(process.env.SEEN));
}

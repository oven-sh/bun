import { parentPort, workerData } from "node:worker_threads";

if (process.env.WITH_ENGINE) new Bun.Transpiler();
parentPort.postMessage("before");
if (workerData === "never") await new Promise(() => {});
const message = await new Promise(resolve => parentPort.once("message", resolve));
if (workerData === "reject") throw new RangeError("late");
parentPort.postMessage(message);

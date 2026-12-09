// What `isolate` starts.
import { threadId, workerData } from "node:worker_threads";
import { Port } from "./dough-isolate.ts";

process.on("exit", () => Atomics.store(workerData.ended, threadId + 1, 1));
require(workerData.entry).default(new Port(workerData.parent));

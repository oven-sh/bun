// The build cannot tell that this starts a worker, or from which file.
import threads from "node:worker_threads";

const start = (Thread, { file }) => new Thread(file);
if (threads.isMainThread) start(threads.Worker, { file: Bun.main }).on("message", console.log);
else threads.parentPort.postMessage("from the worker");

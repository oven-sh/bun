// A handle is transferred when a getter leads to it.
import { once } from "node:events";
import { open } from "node:fs/promises";
import { Worker } from "node:worker_threads";

const source = `const { workerData, parentPort } = require("node:worker_threads");
  workerData.handle.readFile("utf8").then(text => parentPort.postMessage(text)).then(() => workerData.handle.close());`;
// prettier-ignore
for (const optionsFor of [
  handle => ({ eval: true, workerData: { get handle() { return handle; } }, transferList: [handle] }),
  handle => ({ eval: true, get workerData() { return { handle }; }, transferList: [handle] }),
  handle => ({ eval: true, workerData: { handle }, get transferList() { return [handle]; } }),
]) {
  const handle = await open("variables");
  console.log(await once(new Worker(source, optionsFor(handle)), "message"), handle.fd);
}

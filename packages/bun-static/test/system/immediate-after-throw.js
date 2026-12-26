// The job comes too late to clear the second one, but nothing keeps the loop alive for that.
import { log } from "./common.js";

process.on("uncaughtException", error => log(error));
setImmediate(() => {
  queueMicrotask(() => clearImmediate(second));
  throw "first";
});
const second = setImmediate(() => log("second")).unref();

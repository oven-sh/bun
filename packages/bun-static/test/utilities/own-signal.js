// It needs no engine.
import { checkpoint, log } from "../system/common.js";

process.on("SIGWINCH", () => log("signal"));
checkpoint();
setTimeout(() => {
  process.kill(process.pid, "SIGWINCH");
  setImmediate(() => process.exit());
});

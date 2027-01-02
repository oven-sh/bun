// It needs no engine.
import { checkpoint, log } from "../system/common.js";

process.on("SIGHUP", () => log("signal"));
const { port1, port2 } = new MessageChannel();
const waits = [setImmediate, f => ((port1.onmessage = f), port2.postMessage(0))];
const fromOutside = () => Bun.spawnSync(["sh", "-c", 'kill -HUP "$0"', `${process.pid}`]);
(async () => {
  for (const send of [fromOutside, () => process.kill(process.pid, "SIGHUP")])
    for (const before of [...waits, setTimeout])
      for (const after of waits) {
        await new Promise(f => before(f));
        const next = new Promise(f => after(f));
        send();
        await next;
        log("next step");
      }
  (port1.close(), checkpoint());
})();

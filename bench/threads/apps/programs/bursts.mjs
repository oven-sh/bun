// Bursts of more threads than get a native thread of their own. Each opens a socket and closes it.
import { readdirSync } from "node:fs";
import { ok, par, rounds } from "./lib/shared.ts";

const size = 1000;
for await (const r of rounds()) {
  await par(size, async () => {
    const socket = await Bun.udpSocket({});
    await Bun.sleep(150);
    socket.close();
  });
  // Such growth levels off too early for run.mjs to see it. A thread needs three at most.
  const open = readdirSync("/proc/self/fd").length;
  ok(open < 3 * size, `${open} descriptors are open after burst ${r}`);
}

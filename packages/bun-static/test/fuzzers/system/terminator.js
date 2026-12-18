// Runs in plain Bun, until its input ends. See wire.js.

import net from "node:net";
import tls from "node:tls";
import { key, leaf, middle } from "../../system/peers/network.json";

const server = tls.createServer(
  { key, cert: leaf + middle, allowHalfOpen: true, noDelay: true, ALPNProtocols: ["http/1.1", "two"] },
  front => {
    const back = net.connect({ port: +process.argv[2], host: "127.0.0.1", allowHalfOpen: true, noDelay: true });
    front
      .on("error", () => back.destroy())
      .pipe(back)
      .on("error", () => front.end())
      .pipe(front);
  },
);
server.listen(0, "127.0.0.1", () => console.log(`${server.address().port}`));
process.stdin.on("end", () => process.exit()).resume();

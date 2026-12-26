// The engine listens on a handle that it has received through the method that the program has stored.
import { fork } from "node:child_process";
import net from "node:net";
import { checkpoint, log } from "../system/common.js";

const { listen } = net.Server.prototype;
let calls = 0;
net.Server.prototype.listen = function (...args) {
  return (calls++, listen.apply(this, args));
};
checkpoint();
if (process.send) process.on("message", (_, server) => process.send(calls, server, () => server.close()));
else {
  const server = net.createServer().listen(0, () => {
    const child = fork(process.argv[1]).on("message", (theirs, received) => {
      log(theirs, calls);
      (received.close(), server.close(), child.disconnect());
    });
    child.send("server", server);
  });
}

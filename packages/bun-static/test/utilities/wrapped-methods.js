// The engine's objects get all of their arguments through a wrapper of the program's.
import http from "node:http";
import net from "node:net";
import { checkpoint, log } from "../system/common.js";

checkpoint();
for (const [o, key] of [
  [net.Server.prototype, "listen"],
  [net.Socket.prototype, "connect"],
  [http.Agent.prototype, "createConnection"],
]) {
  const original = o[key];
  o[key] = function (...args) {
    return (log(key), original.apply(this, args));
  };
}
const serve = new Function(
  "done",
  `/* bun:jsc */ const server = process.getBuiltinModule("net").createServer(socket => socket.end());
  const agent = new (process.getBuiltinModule("http").Agent)();
  server.listen(0, () => agent.createConnection(server.address().port, "127.0.0.1", () => server.close(done)).resume());`,
);
await new Promise(serve);
log("closed");

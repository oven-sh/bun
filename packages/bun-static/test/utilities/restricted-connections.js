// The engine's modules connect through the method that the program has stored.
import { once } from "node:events";
import net from "node:net";
import { checkpoint, log } from "../system/common.js";

const server = net.createServer(socket => socket.destroy()).listen(0, "127.0.0.1");
await once(server, "listening");
const { connect } = net.Socket.prototype;
let isAllowed = false;
net.Socket.prototype.connect = function (...args) {
  if (!isAllowed) throw new Error("forbidden");
  return connect.apply(this, args);
};
checkpoint();
const open = new Function("name", "url", `/* bun:jsc */ return process.getBuiltinModule(name).connect(url)`);
for (isAllowed of [false, true])
  try {
    const session = open(["http", "2"].join(""), `http://127.0.0.1:${server.address().port}`).on("error", () => {});
    await once(server, "connection");
    (log("connected"), session.destroy());
  } catch (error) {
    log(error.message);
  }
server.close();

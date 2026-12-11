// A handle that has getpeername() and getsockname() answers for its socket, and a socket that gets another handle asks again.
import net from "node:net";
import { once } from "node:events";

const addressesOf = socket => [
  socket.remoteAddress ?? null,
  socket.remoteFamily ?? null,
  socket.remotePort ?? null,
  socket.localAddress ?? null,
  socket.localPort ?? null,
  JSON.stringify(socket.address()),
];
{
  const socket = new net.Socket();
  const receivers = [];
  let peer;
  socket.once("connectionAttempt", () => {
    const handle = socket._handle;
    handle.connect = req => {
      queueMicrotask(() => req.oncomplete(0, handle, req, true, true));
      return 0;
    };
    handle.getpeername = function (out) {
      receivers.push(this === handle);
      if (!peer) return -107;
      Object.assign(out, peer);
      return 0;
    };
    handle.getsockname = function (out) {
      receivers.push(this === handle);
      Object.assign(out, { address: "192.0.2.2", family: "IPv4", port: 2 });
      return 0;
    };
  });
  socket.connect({ host: "127.0.0.1", port: 1 });
  await once(socket, "connect");
  console.log("no peer yet:", addressesOf(socket).join(" "));
  peer = { address: "192.0.2.1", family: "IPv4", port: 1 };
  console.log("a peer:", addressesOf(socket).join(" "));
  console.log("asked:", receivers.join());
  socket.destroy();
}
{
  const server = net.createServer(socket => socket.resume());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  const real = net.connect(port, "127.0.0.1");
  await once(real, "connect");
  const sockets = {
    dialing() {
      const socket = new net.Socket();
      socket.on("error", () => {});
      socket.connect(port, "127.0.0.1");
      socket.connecting = false;
      return socket;
    },
    given() {
      return new net.Socket({
        handle: { readStart: () => 0, readStop: () => 0, close: callback => callback?.(), ref() {}, unref() {} },
      });
    },
  };
  for (const [name, make] of Object.entries(sockets)) {
    const socket = make();
    const before = socket.remoteAddress ?? null;
    socket._handle = real._handle;
    console.log(name, before, socket.remoteAddress, socket.remotePort === port);
  }
  process.exit(0);
}

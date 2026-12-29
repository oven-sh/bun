// A client sends something and leaves while the server still has output for it. That output fails, but the input arrives.
import { AsyncLocalStorage } from "node:async_hooks";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import { WebSocketServer } from "ws";

const LARGE = Buffer.alloc(2e7);
const UPGRADE =
  "GET / HTTP/1.1\r\nHost: a\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n" +
  "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n";
const MESSAGE = Buffer.from("\x81\x83\0\0\0\0bye", "latin1");

async function connect(server, request) {
  await once(server.listen("socket").unref(), "listening");
  const client = net.connect("socket");
  await once(client, "connect");
  if (request) client.write(request);
  return client;
}
function print(socket, event = "data") {
  socket.on(event, bytes => console.log(String(bytes)));
  socket.on("error", error => console.log(error.code)).on("close", () => console.log("close"));
}
/** All before the server's next event. If the client had unread input, the server would get a reset instead. */
function leave(client, bytes) {
  const { fd } = client._handle;
  (fs.readSync(fd, Buffer.alloc(LARGE.length)), fs.writeSync(fd, bytes), client.destroy());
}
async function plain(options, onData = () => {}) {
  const server = net.createServer(options);
  const [[socket], client] = await Promise.all([once(server, "connection"), connect(server)]);
  await new Promise(setImmediate);
  print(socket);
  socket.on("data", () => onData(socket)).write(LARGE);
  leave(client, "bye");
}
async function webSocket(sendsAgain) {
  const server = http.createServer();
  const opened = once(new WebSocketServer({ server }), "connection");
  const [[socket], client] = await Promise.all([opened, connect(server, UPGRADE)]);
  await once(client, "data");
  print(socket, "message");
  socket.send(LARGE.subarray(0, 5e6));
  leave(client, MESSAGE);
  if (sendsAgain) socket.send("more");
}

/** The input and the reset come in one event. The store that a listener enters ends with that listener. */
async function enterStore(storeOfServer) {
  const storage = new AsyncLocalStorage();
  const listen = () => net.createServer().listen(0, "127.0.0.1").unref();
  const server = storeOfServer ? storage.run(storeOfServer, listen) : listen();
  await once(server, "listening");
  const client = net.connect(server.address().port, "127.0.0.1");
  const [[socket]] = await Promise.all([once(server, "connection"), once(client, "connect")]);
  for (const event of ["data", "error", "close"]) socket.on(event, () => console.log(event, storage.getStore()));
  socket.on("data", () => storage.enterWith("entered"));
  (client.write("bye"), client.resetAndDestroy());
}

const cases = {
  entersStore: () => enterStore(),
  entersAnotherStore: () => enterStore("server"),
  plain: () => plain({}),
  halfOpen: () => plain({ allowHalfOpen: true }),
  pausedByIt: () => plain({}, socket => socket.pause()),
  answered: () => plain({}, socket => socket.write("more")),
  async upgraded() {
    const server = http.createServer();
    const [[, socket], client] = await Promise.all([once(server, "upgrade"), connect(server, UPGRADE)]);
    await new Promise(setImmediate);
    print(socket);
    socket.write(LARGE);
    leave(client, "bye");
  },
  webSocket: () => webSocket(false),
  webSocketThatSendsAgain: () => webSocket(true),
};
if (process.argv[2]) await cases[process.argv[2]]();
else console.log(Object.keys(cases).join());

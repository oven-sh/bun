// Servers for websocket-tls.js. It prints their ports, and ends with its parent.
import { createHash } from "node:crypto";
import net from "node:net";
import tls from "node:tls";
import { key, leaf, middle } from "./network.json";

const identity = { key, cert: leaf + middle };
let leaks = 0;
/** Answers with the extensions and the frames that the request names. */
const scripted = socket =>
  socket
    .on("error", () => {})
    .once("data", request => {
      const field = name => RegExp(`${name}: (.*)`, "i").exec(request)?.[1] ?? "";
      leaks += request.includes("secret");
      const accept = createHash("sha1")
        .update(`${field("Key")}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest("base64");
      const extensions = field("x-terms") && `Sec-WebSocket-Extensions: ${field("x-terms")}\r\n`;
      const facts = `${leaks} ${socket.servername} ${socket.authorized} ${field("Extensions")}`;
      socket.write(
        `HTTP/1.1 101 OK\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n${extensions}Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
      );
      socket.write(`\x81${String.fromCharCode(facts.length)}${facts}`, "latin1");
      socket.end(field("x-frames"), "hex");
    });
const { root: ca } = require("./network.json");
const servers = [
  tls.createServer({ ...identity, ca, requestCert: true, rejectUnauthorized: false }, scripted),
  net.createServer(socket => socket.on("error", () => {}).once("data", () => socket.end("HTTP/1.1 400 No\r\n\r\n"))),
  net.createServer(socket => socket.on("error", () => {}).once("data", () => socket.end())),
];
await Promise.all(servers.map(server => new Promise(resolve => server.listen(0, "127.0.0.1", resolve))));
const echoes = [
  false,
  true,
  { compress: "dedicated", decompress: "dedicated" },
  { compress: "4KB", decompress: "4KB" },
].map(perMessageDeflate =>
  Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    tls: identity,
    fetch: (request, server) => void server.upgrade(request),
    websocket: {
      perMessageDeflate,
      message: (socket, data) =>
        data === "end"
          ? socket.close(4000, "bye")
          : socket.send(data === "bomb" ? Buffer.alloc(2 ** 27 + 1) : data, true),
    },
  }),
);
console.log(JSON.stringify([...servers.map(server => server.address().port), ...echoes.map(server => server.port)]));
const parent = process.ppid;
setInterval(() => process.ppid === parent || process.exit(), 500);

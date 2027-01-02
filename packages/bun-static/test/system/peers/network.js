// Servers of TLS for network-tls.js. It prints their ports, and ends with its parent.
import https from "node:https";
import tls from "node:tls";
import { key, leaf, middle, root } from "./network.json";

const options = { key, cert: leaf + middle, ca: root, requestCert: true, rejectUnauthorized: false };
let [leaks, identified] = [0, 0];
function echo(socket) {
  identified += socket.authorized;
  socket.on("error", () => {}).on("data", bytes => (leaks += bytes.includes("secret")));
  socket.write(`${socket.servername} ${socket.authorized} `);
  socket.pipe(socket);
}
const servers = [
  tls.createServer({ ...options, ALPNProtocols: ["two"], allowHalfOpen: true }, echo),
  tls.createServer({ ...options, maxVersion: "TLSv1.2", allowHalfOpen: true }, echo),
  // A slow client would otherwise lose its idle connection, and open another.
  https.createServer({ ...options, keepAliveTimeout: 0 }, (request, response) =>
    request.url === "/seen" ? response.end(`${leaks} ${identified}`) : request.pipe(response),
  ),
];
await Promise.all(servers.map(server => new Promise(resolve => server.listen(0, "127.0.0.1", resolve))));
console.log(JSON.stringify(servers.map(server => server.address().port)));
const parent = process.ppid;
setInterval(() => process.ppid === parent || process.exit(), 500);

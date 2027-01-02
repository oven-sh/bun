// node:http, as a server.

import http from "node:http";
import net from "node:net";
import { chunk, drain, event, fields, nothing, record, repeat } from "./common.js";

let count = 0;
const server = http.createServer(async (request, response) => {
  const n = count++;
  if (request.headers["content-length"]) await (n % 5 ? event(request.on("data", nothing), "end") : drain(request));
  const body = JSON.stringify(record(n));
  if (n % 7 < 2) return response.writeHead(n % 11 ? 200 : 404, fields(n)).end(body);
  for (const [name, value] of Object.entries(fields(n))) response.setHeader(name, value);
  if (!response.hasHeader("content-type")) response.setHeader("Content-Type", "application/json");
  if (n % 7 === 2) response.on("finish", nothing).write(chunk(n));
  else if (n % 7 === 3) for (let k = 0; k < 4; k++) response.write(`data: ${k}\n\n`);
  else if (!response.getHeader("ETag")) response.setHeader("Content-Length", Buffer.byteLength(body));
  response.end(n % 5 ? body : Buffer.from(body));
});
await event(server.listen(0, "127.0.0.1"), "listening");

let socket;
await repeat(8000, async n => {
  if (n % 40 === 0) (socket?.end(), (socket = net.connect(server.address().port, "127.0.0.1").resume()));
  const body = n % 4 ? "" : JSON.stringify(record(n));
  const headers = { Host: "localhost", ...fields(n), ...(body && { "Content-Length": Buffer.byteLength(body) }) };
  const lines = Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`);
  socket.write(`${body ? "POST" : "GET"} /items/${n}?a=b HTTP/1.1\r\n${lines.join("")}\r\n${body}`);
  await event(socket, "data");
});

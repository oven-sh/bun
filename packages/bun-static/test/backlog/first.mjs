// A new server reads a large file for its first client, and is busy meanwhile. Answers 1 if the read sees a much later change.

import { ftruncateSync, openSync, writeSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";

const fd = openSync("file", "w");
ftruncateSync(fd, 240 << 20);
// The very first bytes are read before there is room for the rest.
const at = 1 << 20;

async function reply() {
  await new Promise(resolve => setTimeout(resolve, 1));
  const read = process.argv[2] === "readFile" ? readFile("file") : Bun.file("file").bytes();
  Bun.sleepSync(150);
  writeSync(fd, "\x01", at);
  return "HTTP/1.1 200 OK\r\nContent-Length: 1\r\n\r\n" + (await read)[at];
}
const server = createServer(socket => socket.once("data", async () => socket.end(await reply())));
server.listen(0, "127.0.0.1", () => console.log(server.address().port));

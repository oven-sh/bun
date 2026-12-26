// Answers with the length of what it has read, and its page faults so far.
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";

const read = {
  text: request => request.text(),
  bytes: request => request.bytes(),
  gunzip: async request => promisify(gunzip)(await request.bytes()),
  file: async request => readFile(await request.text()),
}[process.argv[2]];
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: async request => Response.json([(await read(request)).length, process.resourceUsage().minorPageFault]),
});
console.log(server.url.href);

// Keeps all that it reads. Prints by how many more bytes the process has grown at most.

import { writeFileSync } from "node:fs";
import { status } from "./memory.mjs";

const [isText, size] = [process.argv[2] === "text", 400_000];
writeFileSync("file", Buffer.alloc(size, "a"));
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") });

const [texts, bytes, reads, before] = [[], [], [], status("RssAnon")];
let most = 0;
const measure = () => void (most = Math.max(most, status("RssAnon") - before));
for (let n = 0; n < 75; n++) {
  const file = Bun.file("file");
  if (isText) reads.push(file.text().then(x => (texts.push(x), measure())));
  else reads.push(file.bytes().then(x => (bytes.push(x), measure())));
}
await Promise.all(reads);
const right = texts.filter(x => /^a+$/.test(x)).length + bytes.filter(x => x.every(byte => byte === 97)).length;
if (right !== reads.length) throw new Error("Wrong contents");
(console.log(1024 * most - right * size), server.stop());

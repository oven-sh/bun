// Its loop does not come round, since it only waits for what is in memory. That leaves garbage.
// Prints how many reads miss a file that is removed long after they were asked for.

import { unlinkSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { status } from "./memory.mjs";

const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") });
await Bun.password.hash("a", { algorithm: "bcrypt", cost: 11 });

const live = [];
while (status("RssAnon") < 850 << 10) live.push(new Uint8Array(1 << 20).fill(1));

let missing = 0;
const [take, miss] = [() => {}, () => void missing++];
for (let round = 0; round < 3; round++) {
  writeFileSync("file", Buffer.alloc(100_000, "a"));
  const reads = [];
  for (let n = 0; n < 200; n++) reads.push(readFile("file", "utf8").then(take, miss));
  for (const end = performance.now() + 600; performance.now() < end;)
    await new Request("http://a/", { method: "POST", body: "a" }).clone().text();
  unlinkSync("file");
  await Promise.all(reads);
}
(console.log(missing, live.length), server.stop());

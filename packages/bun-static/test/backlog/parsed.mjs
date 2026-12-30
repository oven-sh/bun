// To parse a file takes much longer than to read it. Prints how many reads miss it if it is removed once most have arrived.

import { unlinkSync, writeFileSync } from "node:fs";

writeFileSync("file", "[" + '{"a":1.5,"b":[1]},'.repeat(70_000) + "0]");
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") });

let [taken, missing] = [0, 0];
const take = () => void (++taken === 70 && unlinkSync("file"));
const miss = () => void missing++;
const reads = [];
for (let n = 0; n < 100; n++) reads.push(Bun.file("file").json().then(take, miss));
await Promise.all(reads);
(console.log(missing), server.stop());

// Little memory is left, but the files fit. Prints how many reads miss a file that is removed long after they were asked for.

import { unlinkSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { status } from "./memory.mjs";

writeFileSync("file", Buffer.alloc(500_000, "a"));
// From now on, the engine leads. And its threads have worked.
await Bun.zstdCompress("a");
await Bun.password.hash("a", { algorithm: "bcrypt", cost: 11 });

const live = [];
while (status("RssAnon") < 335 << 10) live.push(Buffer.alloc(1 << 20, 1));

let missing = 0;
const reads = [];
for (let n = 0; n < 80; n++)
  reads.push(
    readFile("file").then(
      () => {},
      () => void missing++,
    ),
  );
for (const end = performance.now() + 300; performance.now() < end;);
unlinkSync("file");
await Promise.all(reads);
console.log(missing, live[0][0]);

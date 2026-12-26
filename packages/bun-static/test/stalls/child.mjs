import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";

await writeFile("file", Buffer.alloc(2e6));
await Promise.all(Array.from({ length: 200 }, async () => void (await readFile("file"))));
console.log("" + spawnSync("sh", ["-c", "true | true"]).status);

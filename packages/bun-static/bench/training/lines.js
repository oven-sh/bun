// Streams of files, and node:readline.

import fs from "node:fs";
import readline from "node:readline";
import { chunk, drain, event, file, nothing, repeat } from "./common.js";

await repeat(400, async n => {
  const output = fs.createWriteStream(file(n));
  for (let k = 0; k < 40; k++) output.write(chunk(k)) || (await event(output, "drain"));
  await event(output.end(), "close");
  const input = fs.createReadStream(file(n), { highWaterMark: 64, encoding: n % 3 ? "utf8" : undefined });
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  await (n % 2 ? drain(lines) : event(lines.on("line", nothing), "close"));
});

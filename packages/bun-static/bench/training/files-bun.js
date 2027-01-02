// Bun.file and Bun.write.

import { chunk, file, pick, repeat } from "./common.js";

await repeat(4000, async n => {
  await Bun.write(file(n), chunk(n));
  if (await Bun.file(file(n)).exists()) await Bun.file(file(n))[pick(["text", "bytes", "arrayBuffer"], n)]();
});

// node:fs with promises and callbacks.

import fs from "node:fs";
import files from "node:fs/promises";
import { called, chunk, directory, file, nothing, pick, repeat } from "./common.js";

await repeat(4000, async n => {
  await files.mkdir(directory, { recursive: true });
  await (n % 4 ? files.writeFile(file(n), chunk(n)) : called(done => fs.writeFile(file(n), chunk(n), done)));
  await Promise.all([
    files.readFile(file(n), n % 2 ? "utf8" : undefined),
    files.readdir(directory, { withFileTypes: n % 2 > 0 }),
    files[pick(["stat", "lstat", "access"], n)](file(n) + (n % 5 ? "" : "~")).catch(nothing),
    called(done => fs[pick(["stat", "lstat", "readFile"], n)](file(n), done)),
    called(done => fs.readdir(directory, done)),
  ]);
  const handle = await files.open(file(n), "r+");
  (await handle.read(Buffer.alloc(9), 0, 9, 0), await handle.write(chunk(n)), await handle.close());
});

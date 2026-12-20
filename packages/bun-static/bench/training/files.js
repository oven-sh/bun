// The synchronous functions of node:fs.

import fs from "node:fs";
import { chunk, directory, file, pick, repeat, text } from "./common.js";

await repeat(4000, n => {
  fs.mkdirSync(directory, { recursive: true });
  (fs.writeFileSync(file(n), chunk(n)), fs.appendFileSync(file(n), text(n), "utf8"));
  fs.existsSync(file(n)) && fs.statSync(file(n)).isFile();
  fs.readFileSync(file(n), pick(["utf8", undefined, { encoding: "utf-8" }], n));
  for (const entry of fs.readdirSync(directory, n % 2 ? { withFileTypes: true } : undefined)) entry.isDirectory?.();
  const fd = fs.openSync(file(n), "r+");
  (fs.readSync(fd, Buffer.alloc(9), 0, 9, n % 2 ? 0 : null), fs.writeSync(fd, chunk(n)), fs.fstatSync(fd));
  (fs.closeSync(fd), fs.renameSync(file(n), file(n + 1)), n % 2 || fs.unlinkSync(file(n + 1)));
});

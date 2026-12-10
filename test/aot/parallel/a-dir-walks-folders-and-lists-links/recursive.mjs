// A recursive walk by `Dir` lists a symlink to a folder and does not enter it, by each way of reading.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const top = fs.mkdtempSync(path.join(os.tmpdir(), "dir-links-"));
try {
  const root = path.join(top, "root");
  fs.mkdirSync(path.join(root, "sub"), { recursive: true });
  fs.mkdirSync(path.join(top, "outside"));
  fs.writeFileSync(path.join(top, "outside", "secret.txt"), "x");
  fs.writeFileSync(path.join(root, "inside.txt"), "x");
  fs.writeFileSync(path.join(root, "sub", "a.txt"), "x");
  if (process.platform !== "win32") {
    fs.symlinkSync(path.join(top, "outside"), path.join(root, "link"));
    fs.symlinkSync("..", path.join(root, "sub", "up"));
    fs.symlinkSync("self", path.join(root, "self"));
  }
  const below = entry => path.relative(root, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/");

  const sync = fs.opendirSync(root, { recursive: true });
  const viaReadSync = [];
  for (let entry; (entry = sync.readSync());) viaReadSync.push(below(entry));
  sync.closeSync();
  console.log("readSync", viaReadSync.sort().join());

  const viaIterator = [];
  for await (const entry of await fs.promises.opendir(root, { recursive: true })) viaIterator.push(below(entry));
  console.log("for await", viaIterator.sort().join());

  const flat = fs.opendirSync(root);
  const viaFlat = [];
  for (let entry; (entry = flat.readSync());) viaFlat.push(entry.name);
  flat.closeSync();
  console.log("flat", viaFlat.sort().join());
} finally {
  fs.rmSync(top, { recursive: true });
}

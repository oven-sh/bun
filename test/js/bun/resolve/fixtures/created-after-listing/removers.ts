// Removes mod.js, which is listed beside mod.ts, in each of the ways that are named, and asks for ./mod.js.
// Usage: bun removers.ts <empty directory> <name>...
import { mkdirSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { rename, rm, unlink } from "node:fs/promises";
import { basename, join } from "node:path";

const root = realpathSync(process.argv[2]);
const removers: Record<string, (path: string) => unknown> = {
  "fs.rmSync": path => rmSync(path),
  "fs.unlinkSync": path => unlinkSync(path),
  "fs.promises.rm": path => rm(path),
  "fs.promises.unlink": path => unlink(path),
  "fs.renameSync": path => renameSync(path, path + "-renamed"),
  "fs.promises.rename": path => rename(path, path + "-renamed"),
  "Bun.file().delete()": path => Bun.file(path).delete(),
  "rm of Bun.$": path => Bun.$`rm ${path}`,
  "mv of Bun.$": path => Bun.$`mv ${path} ${path}-moved`,
};

for (const name of process.argv.slice(3)) {
  const dir = join(root, name.replaceAll(/\W/g, "-"));
  mkdirSync(dir);
  writeFileSync(join(dir, "mod.ts"), "");
  writeFileSync(join(dir, "mod.js"), "");
  const before = basename(Bun.resolveSync("./mod.js", dir));
  await removers[name](join(dir, "mod.js"));
  console.log(name + ":", before, basename(Bun.resolveSync("./mod.js", dir)));
}

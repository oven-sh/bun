// Creates mod.js beside a listed mod.ts in each of the ways that are named, and asks for ./mod.js.
// Usage: bun writers.ts <empty directory> <name>...
import {
  appendFileSync,
  closeSync,
  copyFileSync,
  cpSync,
  createWriteStream,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { cp, rename, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

const root = realpathSync(process.argv[2]);
// A file of another name in a folder that nothing resolves from.
const elsewhere = (dir: string) => {
  const path = dir + "-source";
  writeFileSync(path, "");
  return path;
};
const writers: Record<string, (dir: string, path: string) => unknown> = {
  "fs.writeFileSync": (dir, path) => writeFileSync(path, ""),
  "fs.appendFileSync": (dir, path) => appendFileSync(path, ""),
  "fs.openSync": (dir, path) => closeSync(openSync(path, "w")),
  "fs.readFileSync with a flag that creates": (dir, path) => readFileSync(path, { flag: "a+" }),
  "fs.promises.writeFile": (dir, path) => writeFile(path, ""),
  "fs.createWriteStream": (dir, path) => new Promise<void>(done => createWriteStream(path).end(done)),
  "Bun.write of a string": (dir, path) => Bun.write(path, ""),
  "Bun.write of a file": (dir, path) => Bun.write(path, Bun.file(elsewhere(dir))),
  "Bun.write of nothing": (dir, path) => Bun.write(path, new Blob([])),
  "Bun.file().writer()": (dir, path) => Bun.file(path).writer().end(),
  "fs.renameSync": (dir, path) => renameSync(elsewhere(dir), path),
  "fs.promises.rename": (dir, path) => rename(elsewhere(dir), path),
  "fs.copyFileSync": (dir, path) => copyFileSync(elsewhere(dir), path),
  "fs.cpSync": (dir, path) => cpSync(elsewhere(dir), path),
  "fs.cpSync of a folder": (dir, path) => {
    mkdirSync(dir + "-folder");
    writeFileSync(join(dir + "-folder", "mod.js"), "");
    // The file above has the same name. The resolver asks the disk about it here, so that only the copy is news.
    Bun.resolveSync("./mod.js", dir);
    cpSync(dir + "-folder", dir, { recursive: true });
  },
  "fs.promises.cp": (dir, path) => cp(elsewhere(dir), path),
  "fs.linkSync": (dir, path) => linkSync(elsewhere(dir), path),
  "fs.symlinkSync": (dir, path) => symlinkSync(elsewhere(dir), path),
  "a symlink to the directory": (dir, path) => {
    symlinkSync(dir, dir + "-link");
    writeFileSync(join(dir + "-link", "mod.js"), "");
  },
  "a redirect of Bun.$": (dir, path) => Bun.$`echo > ${path}`,
  "touch of Bun.$": (dir, path) => Bun.$`touch ${path}`,
  "mv of Bun.$": (dir, path) => Bun.$`mv ${elsewhere(dir)} ${path}`,
  "Bun.Archive.extract": async (dir, path) => void (await new Bun.Archive({ "mod.js": "" }).extract(dir)),
  "Bun.Archive.write": (dir, path) => Bun.Archive.write(path, { "file.txt": "" }),
};

for (const name of process.argv.slice(3)) {
  const dir = join(root, name.replaceAll(/\W/g, "-"));
  mkdirSync(dir);
  writeFileSync(join(dir, "mod.ts"), "");
  Bun.resolveSync("./mod.js", dir);
  await writers[name](dir, join(dir, "mod.js"));
  console.log(name + ":", basename(Bun.resolveSync("./mod.js", dir)));
}

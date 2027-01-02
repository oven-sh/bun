import { Glob } from "bun";
import fs from "node:fs";
import { checkpoint, show, showLater } from "./common.js";

const root = process.cwd();
fs.mkdirSync("a/b/.c", { recursive: true });
for (const name of ["x.js", ".y", "a/é.js", "a/b/z.txt", "a/b/.c/w.js"]) fs.writeFileSync(name, "");
fs.symlinkSync("a", "link");
fs.symlinkSync("missing", "a/broken");
const tidy = paths => [...paths].sort();

class Special extends Glob {
  isSpecial = true;
}
const all = new Special("**/*");
show(
  () => [Reflect.ownKeys(Glob.prototype).map(String).sort(), { ...Glob.prototype }, Glob, `${all}`],
  () => [all, all instanceof Glob, {} instanceof Glob, `${all.scanSync()}`, `${all.scan()}`],
);
for (const pattern of ["", "*", "**/*.{js,txt}", "a/?.js", "!*.js", "[a-x]*", "\\*", "\ud800", "a\0"])
  show(() => ["", "x.js", ".y", "a/é.js", "*", "\ufffd", "a\0"].map(path => new Glob(pattern).match(path)));

const pending = all.scan();
checkpoint();
await showLater(async () => tidy(await Array.fromAsync(pending)));
// prettier-ignore
const OPTIONS = [
  undefined, null, "", "a", "./a/", "a/b/..", "missing", "x.js", `${root}/a/`, [], { dot: 1 }, { cwd: null, onlyFiles: null },
  { onlyFiles: 0 }, { absolute: true }, { absolute: true, cwd: "a/../a/" }, { followSymlinks: true },
  { cwd: ".", followSymlinks: true, throwErrorOnBrokenSymlink: true },
];
for (const pattern of ["**/*", "*.js", "./*/", "", `${root}/a/*`])
  for (const options of OPTIONS) {
    show(() => tidy(new Glob(pattern).scanSync(options)));
    await showLater(async () => tidy(await Array.fromAsync(new Glob(pattern).scan(options))));
  }
process.chdir("a");
show(
  () => tidy(all.scanSync()),
  () => tidy(fs.globSync(["*.js", "b/**"], { exclude: ["**/*.txt"] })),
  () => fs.globSync("b/*", { withFileTypes: true }).map(entry => entry.isFile()),
);
await showLater(async () => tidy(await Array.fromAsync(fs.promises.glob("**"))));
process.chdir(root);

const glob = new Glob("*.js");
const inEngine = "glob => [glob instanceof Bun.Glob, glob.match('a.js')]";
show(() => (process.env.ENGINE_AT ? require("node:vm").runInThisContext(inEngine)(glob) : [true, true]));

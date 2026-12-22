// A program that runs for a while: files that are made, walked, copied and renamed.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
const top = fs.mkdtempSync(path.join(os.tmpdir(), "files-walk-"));
try {
  for (let i = 0; i < 300; i++) {
    const dir = path.join(top, "d" + (i % 7), "e" + (i % 3));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `f${i}.txt`), `file ${i}\n`.repeat(i % 10));
  }
  const walk = function* (dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) yield* walk(p);
      else yield p;
    }
  };
  let files = 0,
    bytes = 0,
    lines = 0;
  for (const p of walk(top)) {
    files++;
    bytes += fs.statSync(p).size;
    lines += fs.readFileSync(p, "utf8").split("\n").length - 1;
  }
  console.log(files, bytes, lines);
  const all = await Promise.all(
    [...walk(top)].slice(0, 100).map(async (p, i) => {
      const copy = p + ".copy";
      await fs.promises.copyFile(p, copy);
      await fs.promises.appendFile(copy, "more");
      if (i % 2) await fs.promises.rename(copy, p);
      return fs.promises.readFile(i % 2 ? p : copy).then(b => b.length);
    }),
  );
  console.log(all.reduce((a, b) => a + b, 0));
  console.log(fs.readdirSync(top, { recursive: true }).length, fs.existsSync(path.join(top, "none")));
  try {
    fs.readFileSync(path.join(top, "none"));
  } catch (e) {
    console.log(e.code, e.syscall);
  }
  const link = path.join(top, "link");
  fs.symlinkSync(path.join(top, "d0"), link);
  console.log(fs.lstatSync(link).isSymbolicLink(), path.basename(fs.realpathSync(link)));
  console.log(await new Bun.Glob("**/f1?.txt").scanSync(top).toArray().length);
} finally {
  fs.rmSync(top, { recursive: true });
}
console.log(fs.existsSync(top));

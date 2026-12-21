import { $ } from "bun";
import { expect, test } from "bun:test";
import { isRoot, isWindows, tempDir } from "harness";
import fs from "node:fs";
import path from "node:path";

const { COPYFILE_EXCL } = fs.constants;

// On macOS larger files are cloned.
const sizes = [4, 300_000];
const ways: [string, (from: string, to: string, mode?: number) => void | Promise<void>][] = [
  ["copyFileSync()", fs.copyFileSync],
  ["promises.copyFile()", fs.promises.copyFile],
];
const cases = sizes.flatMap(size => ways.map(([name, copy]) => [name, size, copy] as const));

test.each(cases)("%s of %d bytes onto itself leaves the file as it is", async (_, size, copy) => {
  const text = Buffer.alloc(size, "a").toString();
  using dir = tempDir("copy-file-onto-itself", { file: text });
  const inDir = (name: string) => path.join(String(dir), name);
  const file = inDir("file");
  const { ino } = fs.statSync(file);

  const names = [file, path.relative(process.cwd(), file), inDir("other name")];
  fs.linkSync(file, inDir("other name"));
  if (!isWindows) {
    fs.symlinkSync(file, inDir("link"));
    names.push(inDir("link"));
  }
  // Where the file system ignores case.
  if (fs.existsSync(inDir("FILE"))) names.push(inDir("FILE"));

  for (const name of names) {
    await copy(file, name);
    await copy(name, file);
    expect(fs.readFileSync(file, "utf8") === text).toBe(true);
    await expect((async () => copy(file, name, COPYFILE_EXCL))()).rejects.toMatchObject({ code: "EEXIST" });
  }
  expect(fs.statSync(file)).toMatchObject({ ino, nlink: 2 });
  if (!isWindows) expect(fs.lstatSync(inDir("link")).isSymbolicLink()).toBe(true);
  expect(fs.readFileSync(file, "utf8") === text).toBe(true);
});

test.each(cases)("%s of %d bytes to another file, a new one and a folder", async (_, size, copy) => {
  const text = Buffer.alloc(size, "a").toString();
  using dir = tempDir("copy-file-onto-itself", { file: text, old: "old", folder: { inside: "inside" } });
  const inDir = (name: string) => path.join(String(dir), name);
  for (const name of ["old", "new"]) {
    await copy(inDir("file"), inDir(name));
    expect(fs.readFileSync(inDir(name), "utf8") === text).toBe(true);
  }
  await expect((async () => copy(inDir("file"), inDir("folder")))()).rejects.toThrow();
  expect(fs.readdirSync(inDir("folder"))).toEqual(["inside"]);
});

// Windows has no such mode, and root can read every file.
test.skipIf(isWindows || isRoot).each(cases)(
  "%s of %d bytes that can't be read leaves the destination as it is",
  async (_, size, copy) => {
    using dir = tempDir("copy-file-onto-itself", { file: Buffer.alloc(size, "a").toString(), old: "old" });
    const [file, old] = ["file", "old"].map(name => path.join(String(dir), name));
    fs.chmodSync(file, 0);
    await expect((async () => copy(file, old))()).rejects.toMatchObject({ code: "EACCES" });
    expect(fs.readFileSync(old, "utf8")).toBe("old");
  },
);

test.skipIf(isWindows || isRoot).each(sizes)(
  "cp in the shell of %d bytes that can't be read leaves the destination as it is",
  async size => {
    using dir = tempDir("copy-file-onto-itself", { file: Buffer.alloc(size, "a").toString(), old: "old" });
    const [file, old] = ["file", "old"].map(name => path.join(String(dir), name));
    fs.chmodSync(file, 0);
    expect((await $`cp ${file} ${old}`.quiet().nothrow()).exitCode).not.toBe(0);
    expect(fs.readFileSync(old, "utf8")).toBe("old");
  },
);

test.skipIf(isWindows).each(sizes)("cp -R in the shell of %d bytes through a link to their own folder", async size => {
  const text = Buffer.alloc(size, "a").toString();
  using dir = tempDir("copy-file-onto-itself", { from: { sub: { file: text } }, to: { from: {} } });
  const sub = path.join(String(dir), "from", "sub");
  fs.symlinkSync(sub, path.join(String(dir), "to", "from", "sub"));
  await $`cp -R from to`.cwd(String(dir)).quiet().nothrow();
  expect(fs.readFileSync(path.join(sub, "file"), "utf8") === text).toBe(true);
});

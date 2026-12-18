import { describe, expect, test } from "bun:test";
import { isLinux, tempDir } from "harness";
import { constants, copyFileSync, cpSync, promises, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// XFS and btrfs copy a file by cloning its blocks, which leaves a longer target's end in place. Elsewhere these copies go
// another way. A clone that is refused turns cloning off for the process, so the lengths that it refuses come last.
const block = 64 * 1024;
const lengths = [
  [1, 0],
  [block, 0],
  [2 * block, block],
  [16 * block, block],
  [block, 2 * block],
  [block, 100],
  [100, block],
  [100, 100],
];

const ways: Record<string, (source: string, target: string) => unknown> = {
  "fs.copyFileSync()": copyFileSync,
  "fs.copyFileSync() with COPYFILE_FICLONE": (source, target) =>
    copyFileSync(source, target, constants.COPYFILE_FICLONE),
  "fs.promises.copyFile()": promises.copyFile,
  "fs.cpSync()": (source, target) => cpSync(source, target),
  "fs.promises.cp()": (source, target) => promises.cp(source, target),
  "Bun.write()": (source, target) => Bun.write(target, Bun.file(source)),
};

const write = (dir: string, before: number, after: number) => {
  const [source, target] = ["source", "target"].map(name => join(dir, name));
  writeFileSync(source, Buffer.alloc(after, "new"));
  writeFileSync(target, Buffer.alloc(before, "old"));
  return [source, target];
};

describe.each(lengths)("a file of %d bytes is replaced by one of %d", (before, after) => {
  test.each(Object.keys(ways))("%s", async way => {
    using dir = tempDir("copy-over-file", {});
    const [source, target] = write(String(dir), before, after);
    await ways[way](source, target);
    expect(statSync(target).size).toBe(after);
    expect(readFileSync(target).equals(readFileSync(source))).toBe(true);
  });
});

// Whether this folder is on a file system that clones.
const clones = (() => {
  if (!isLinux) return false;
  using dir = tempDir("copy-clones", {});
  const [source, target] = write(String(dir), 0, block);
  try {
    copyFileSync(source, target, constants.COPYFILE_FICLONE_FORCE);
    return true;
  } catch {
    return false;
  }
})();

test.skipIf(!clones).each(lengths)("COPYFILE_FICLONE_FORCE over %d bytes with %d", (before, after) => {
  using dir = tempDir("copy-force-clone", {});
  const [source, target] = write(String(dir), before, after);
  copyFileSync(source, target, constants.COPYFILE_FICLONE_FORCE);
  expect(statSync(target).size).toBe(after);
  expect(readFileSync(target).equals(readFileSync(source))).toBe(true);
});

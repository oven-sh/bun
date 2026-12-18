import { describe, expect, test } from "bun:test";
import { isWindows, tempDir } from "harness";
import { copyFileSync, cpSync, promises, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// A file that is written again is opened without O_TRUNC, and gets its size afterwards.
const ways: Record<string, (path: string, text: string, source: string) => unknown> = {
  "fs.writeFileSync()": (path, text) => writeFileSync(path, text),
  "fs.writeFileSync() with bytes": (path, text) => writeFileSync(path, Buffer.from(text)),
  "fs.promises.writeFile()": (path, text) => promises.writeFile(path, text),
  "fs.copyFileSync()": (path, _, source) => copyFileSync(source, path),
  "fs.cpSync()": (path, _, source) => cpSync(source, path),
  "Bun.write() with text": (path, text) => Bun.write(path, text),
  "Bun.write() with bytes": (path, text) => Bun.write(path, Buffer.from(text)),
  "Bun.write() with a file": (path, _, source) => Bun.write(path, Bun.file(source)),
};

describe.concurrent.each(Object.keys(ways))("%s", way => {
  const lengths = [0, 1, 100, 5000, 300_000];

  test("leaves nothing of what the file held", async () => {
    using dir = tempDir("file-size-after-write", {});
    const path = join(String(dir), "file");
    const source = join(String(dir), "source");
    for (const before of lengths) {
      for (const after of lengths) {
        const text = Buffer.alloc(after, "new").toString();
        writeFileSync(source, text);
        writeFileSync(path, Buffer.alloc(before, "old"));
        await ways[way](path, text, source);
        expect({ before, after, size: statSync(path).size }).toEqual({ before, after, size: after });
        expect(readFileSync(path, "utf8") === text).toBe(true);
      }
    }
  });
});

test.each(["fs.writeFileSync()", "fs.promises.writeFile()"])(
  "%s of nothing to an empty file sets its time",
  async way => {
    using dir = tempDir("file-time-after-write", { file: "" });
    const path = join(String(dir), "file");
    utimesSync(path, 1000, 1000);
    await ways[way](path, "", "");
    expect(statSync(path).mtimeMs).toBeGreaterThan(1_000_000);
  },
);

test.skipIf(isWindows)("a file that has no size can be written", async () => {
  writeFileSync("/dev/null", "text");
  await promises.writeFile("/dev/null", "text");
  expect(await Bun.write("/dev/null", "text")).toBe(4);
});

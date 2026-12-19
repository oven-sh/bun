import { describe, expect, test } from "bun:test";
import { isFreeBSD, isMacOS, tempDir } from "harness";
import fs from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const ways: Record<string, (path: string, text: string) => unknown> = {
  "fs.writeFileSync()": (path, text) => fs.writeFileSync(path, text),
  "fs.writeFile()": (path, text) => promisify(fs.writeFile)(path, text),
  "fs.promises.writeFile()": (path, text) => fs.promises.writeFile(path, text),
};

// kqueue reports no changes of the files in a folder.
describe.skipIf(isFreeBSD)("fs.watch() of a folder hears of a file that is written again by", () => {
  describe.each(Object.keys(ways))("%s", way => {
    test.each([
      ["a shorter", 10],
      ["a longer", 5000],
    ])("with %s text", async (_, length) => {
      const text = Buffer.alloc(length, "new ").toString();
      using dir = tempDir("fs-watch-writes", { "target.txt": Buffer.alloc(1000, "old ").toString() });
      const target = join(String(dir), "target.txt");
      const { promise, resolve } = Promise.withResolvers<void>();
      const watcher = fs.watch(String(dir), (_event, name) => {
        if (name === "target.txt") resolve();
      });
      try {
        // FSEvents starts late.
        if (isMacOS) await Bun.sleep(100);
        await ways[way](target, text);
        await promise;
      } finally {
        watcher.close();
      }
      expect(fs.readFileSync(target, "utf8")).toBe(text);
    });
  });
});

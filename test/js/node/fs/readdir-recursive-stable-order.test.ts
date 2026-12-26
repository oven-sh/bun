import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// https://github.com/oven-sh/bun/issues/51735
// The async recursive readdir fans subdirectories out over thread pool tasks and
// joined the per-directory batches in whatever order they finished, so two reads
// of the same unchanged tree could return different orders.
describe("fs.promises.readdir recursive", () => {
  it("returns a stable order across concurrent reads", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "readdir-stable-"));
    try {
      // Enough subdirectories that the pool finishes them in varying orders.
      for (let i = 0; i < 16; i++) {
        const sub = path.join(root, `sub${String(i).padStart(2, "0")}`);
        fs.mkdirSync(sub);
        for (let j = 0; j < 5; j++) {
          fs.writeFileSync(path.join(sub, `file${j}`), "");
        }
      }

      const read = () => fs.promises.readdir(root, { recursive: true, withFileTypes: true });
      // Fire concurrent reads so the thread pool has work to interleave.
      const reads = await Promise.all(Array.from({ length: 12 }, read));
      const keys = reads.map(entries =>
        entries
          .map(entry => entry.parentPath.slice(root.length) + "/" + entry.name)
          .join("\n"),
      );

      for (let i = 1; i < keys.length; i++) {
        expect(keys[i]).toBe(keys[0]);
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
import { spawn } from "bun";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, forEachLine, tempDir } from "harness";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

describe("--watch works", async () => {
  for (const watchedFile of ["entry.js", "tmp.js"]) {
    test(`with ${watchedFile}`, async () => {
      await using tmpdir_ = tempDir("watch-fixture", {
        "tmp.js": "console.log('hello #1')",
        "entry.js": "import './tmp.js'",
        "package.json": JSON.stringify({ name: "foo", version: "0.0.1" }),
      });
      await Bun.sleep(1000);
      const tmpfile = join(String(tmpdir_), "tmp.js");
      const process = spawn({
        cmd: [bunExe(), "--watch", join(String(tmpdir_), watchedFile)],
        cwd: tmpdir_,
        env: bunEnv,
        stdio: ["ignore", "pipe", "inherit"],
      });
      const { stdout } = process;

      const iter = (async function* () {
        for await (const line of forEachLine(stdout)) if (line.startsWith("hello")) yield line;
      })();
      let { value: line, done } = await iter.next();
      expect(done).toBe(false);
      expect(line).toBe("hello #1");

      for (let i = 2; i <= 5; i++) {
        // One system call. A write that also truncates can cause two reloads, or one that finds the file empty.
        await writeFile(tmpfile, `console.log('hello #${i}')`, { flag: "r+" });
        ({ value: line } = await iter.next());
        expect(line).toBe(`hello #${i}`);
      }

      process.kill("SIGKILL");
      await process.exited;
    });
  }
});

// Work that has to stay in proportion to its data. The first line of a program has its modes, and it only prints what fails.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { build, directory, kindOf, run } from "./fuzzers/memory/harness";
import { hasTier } from "./tier";

afterAll(() => rmSync(directory, { recursive: true, force: true }));
const programs = join(import.meta.dir, "found/growth");
for (const name of readdirSync(programs))
  for (const how of /^\/\/ (.*)/.exec(readFileSync(join(programs, name), "utf8"))![1].split(", "))
    test.concurrent.skipIf(!hasTier)(
      `${name}, ${how}`,
      async () => {
        const [mode, check] = how.split(" ");
        const cwd = mkdtempSync(join(directory, "test-"));
        const built = await build(join(programs, name), join(cwd, "program"), mode, !!check);
        expect(built.code && built.stderr).toBe(0);
        if (mode === "default") expect(kindOf(built)).toBe("closed");
        const limited = ["sh", "-c", "ulimit -t 40 && ulimit -n 256 && exec ./program"];
        // Otherwise a sanitized program hashes without a secret.
        const env = process.env.BUN_STATIC_TARGET ? { BUN_STATIC_LAYOUT: "2" } : {};
        const result = await run(limited, cwd, env);
        const usage = `${result.seconds.toFixed(1)} s of CPU and ${Math.round(result.maxRSS / 1e6)} MB`;
        const summary = `It has ended with ${result.code}, after ${usage}`;
        expect(result, summary).toMatchObject({ stdout: "done\n", stderr: "", code: 0 });
      },
      300e3,
    );

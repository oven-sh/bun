// What test/fuzzers/memory has found. The first line of a program has its modes, and it only prints what fails.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { build, directory, kindOf, run } from "./fuzzers/memory/harness";
import { hasTier } from "./tier";

afterAll(() => rmSync(directory, { recursive: true, force: true }));
const programs = join(import.meta.dir, "found/memory");
for (const name of readdirSync(programs))
  for (const how of /^\/\/ (.*)/.exec(readFileSync(join(programs, name), "utf8"))?.[1].split(", ") ?? [])
    test.concurrent.skipIf(!hasTier)(
      `${name}, ${how}`,
      async () => {
        const [mode, check] = how.split(" ");
        const cwd = mkdtempSync(join(directory, "test-"));
        const built = await build(join(programs, name), join(cwd, "program"), mode, !!check);
        expect(built.code && built.stderr).toBe(0);
        if (mode === "default") expect(kindOf(built)).toBe("closed");
        expect(await run([join(cwd, "program")], cwd)).toMatchObject({ stdout: "done\n", stderr: "", code: 0 });
      },
      300e3,
    );

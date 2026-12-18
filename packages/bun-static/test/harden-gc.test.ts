// What test/harden/gc.ts has found. The first line of a program has its modes, and it only prints what fails.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isASAN } from "../../../test/harness";
import { build, run } from "./fuzzers/memory/harness";
import { hasTier } from "./tier";

const directory = mkdtempSync(join(tmpdir(), "bun-static-harden-gc-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));
const programs = join(import.meta.dir, "harden/gc/found");
for (const name of readdirSync(programs))
  for (const mode of /^\/\/ (.*)/.exec(readFileSync(join(programs, name), "utf8"))![1].split(", "))
    test.concurrent.skipIf(!hasTier || (isASAN && readFileSync(join(programs, name), "utf8").includes("VmHWM")))(
      `${name}, ${mode}`,
      async () => {
        const cwd = mkdtempSync(join(directory, "test-"));
        const built = await build(join(programs, name), join(cwd, "program"), mode, false);
        expect(built.code && built.stderr).toBe(0);
        expect(await run([join(cwd, "program")], cwd)).toMatchObject({ stdout: "done\n", stderr: "", code: 0 });
      },
      300e3,
    );

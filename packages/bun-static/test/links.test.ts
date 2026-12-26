import { expect, test } from "bun:test";
import { join } from "node:path";
import { bunExe } from "../../../test/harness";
import { hasTier, run } from "./comparing";

const SILENT = { stdout: "", stderr: "", exitCode: 0 };

test.concurrent.skipIf(!hasTier)("the compiler finds what it takes from Bun", async () => {
  expect(await run([bunExe(), "links.ts"], import.meta.dir)).toEqual(SILENT);
});

test.concurrent("the package has no type errors", async () => {
  const tsc = join(import.meta.dir, "../../../node_modules/typescript/lib/tsc.js");
  expect(await run([bunExe(), tsc, "-p", "."], join(import.meta.dir, ".."))).toEqual(SILENT);
});

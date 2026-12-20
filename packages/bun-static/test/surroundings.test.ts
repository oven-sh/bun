import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunExe, tempDir } from "../../../test/harness";
import { buildInParts, expectSameAsBun, hasTier, run } from "./comparing";

describe.concurrent.skipIf(!hasTier)("without the engine", () => {
  test("errors for wrong arguments", () => expectSameAsBun("surroundings/refusals.js"));
  test("comparisons and failed assertions", () => expectSameAsBun("surroundings/assertions.js"));
  test("what packages look at while they load", () => expectSameAsBun("surroundings/probes.js"));
  test("a program that replaces things", () => expectSameAsBun("surroundings/replacements.js"));
  test("classes that are native in Bun", () => expectSameAsBun("surroundings/classes.js"));
});

test.concurrent.skipIf(!hasTier)("what is left to the engine", async () => {
  using directory = tempDir("bun-static-left", {});
  const [source, cwd] = [join(import.meta.dir, "surroundings/left.js"), `${directory}`];
  const expected = await run([bunExe(), "--no-install", source], cwd);
  expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
  expect(await run([await buildInParts(source, cwd, "--check")], cwd)).toEqual(expected);
});

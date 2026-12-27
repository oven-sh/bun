import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier, run } from "./comparing";
import { targetsASAN } from "./tier";

const WITHOUT = { inferred: "parts", open: "closed,parts", parts: "inference", engine: "inference,system" };
type Mode = keyof typeof WITHOUT | "closed";
const sourceOf = (name: string) => readFileSync(join(import.meta.dir, "promises", name), "utf8");

async function build(cwd: string, mode: Mode, flags: string[] = [], variables = {}) {
  const cmd = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main"];
  cmd.push(mode === "closed" ? "--strict" : "--without=" + WITHOUT[mode]);
  expect(await run([...cmd, ...flags], cwd, variables)).toMatchObject({ exitCode: 0 });
}
async function expectSameAsBun(source: string, mode: Mode, args: string[] = [], stress = {}) {
  using directory = tempDir("bun-static-promises", { "main.mjs": source });
  const cwd = String(directory);
  const expected = await run([bunExe(), "main.mjs", ...args], cwd);
  expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
  async function expectSameWith(settings: Record<string, string>) {
    for (const variables of Object.keys(stress).length ? [settings, { ...settings, ...stress }] : [settings])
      expect({ variables, ...(await run(["./main", ...args], cwd, variables)) }).toEqual({ variables, ...expected });
  }
  await build(cwd, mode, ["--check"]);
  await expectSameWith({});
  if (isASAN || targetsASAN) return;
  await build(cwd, mode, ["--check"], { BUN_STATIC_UPPER_HEAP: "soon" });
  for (const seed of ["0", "1", "2"]) await expectSameWith({ BUN_STATIC_UPPER_SEED: seed });
}

describe.concurrent.skipIf(!hasTier)("promises", () => {
  test.each<[Mode, string]>([
    ["inferred", "nothing"],
    ["open", "unhandled looks properties collections"],
    ["open", "unhandled stacks properties changes collections"],
    ["open", "unhandled contexts changes patches"],
    ["parts", "unhandled looks stacks properties collections"],
    ["parts", "contexts"],
    ["parts", "unhandled changes patches"],
    ["engine", "contexts properties"],
  ])(
    "do everything in the order of Bun: %s, with %s",
    async (mode, features) => {
      const keepIfWanted = (line: string, feature: string) => (features.split(" ").includes(feature) ? line : "");
      const source = sourceOf("random.mjs").replace(/^.* \/\/ (\w+)$/gm, keepIfWanted);
      await expectSameAsBun(source, mode, ["1", "240"], { BUN_STATIC_STRESS: "1" });
    },
    300_000,
  );

  test(
    "do everything in the order of Bun: closed",
    () => expectSameAsBun(sourceOf("closed.mjs"), "closed", ["1", "240"], { BUN_STATIC_STRESS: "1" }),
    300_000,
  );

  test.each<Mode>(["open", "parts"])(
    "keep what is not in their slots, and errors their frames: %s",
    mode => expectSameAsBun(sourceOf("special.mjs"), mode),
    300_000,
  );

  test.each<Mode>(["inferred", "open", "parts", "engine"])(
    "report a handler that comes after a collection: %s",
    mode =>
      expectSameAsBun(
        (mode === "parts" ? 'import vm from "node:vm"; vm.runInNewContext("0");' : "") + sourceOf("late.mjs"),
        mode,
      ),
    300_000,
  );

  test("can be prototypes in a build that observes its objects", async () => {
    using directory = tempDir("bun-static-promises", { "main.mjs": sourceOf("prototype.mjs") });
    await build(String(directory), "parts", ["--sealed", "--observe", "rows"]);
    expect(await run(["./main"], String(directory))).toEqual({
      stdout: "first 2\nsecond 2\n",
      stderr: "",
      exitCode: 0,
    });
  }, 300_000);

  test.skipIf(isASAN || targetsASAN).each<Mode>(["open", "parts"])(
    "and errors are small: %s",
    async mode => {
      using directory = tempDir("bun-static-promises", { "main.mjs": sourceOf("sizes.mjs") });
      await build(String(directory), mode);
      // prettier-ignore
      const most = { pending: 52, then: 85, catch: 85, shared: 80, await: 175, all: 64, race: 145, error: 75, deepError: 85 };
      const tooLarge = [];
      for (const [name, bytes] of Object.entries(most)) {
        const { stdout } = await run(["./main", name], String(directory));
        if (!(parseInt(stdout) <= bytes)) tooLarge.push([name, stdout]);
      }
      expect(tooLarge).toEqual([]);
    },
    300_000,
  );
});

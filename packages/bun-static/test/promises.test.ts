import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier, run } from "./comparing";
import { targetsASAN } from "./tier";

const WITHOUT = { closed: "parts", open: "closed,parts", parts: "inference", engine: "inference,system" };
type Mode = keyof typeof WITHOUT;
const sourceOf = (name: string) => readFileSync(join(import.meta.dir, "promises", name), "utf8");

async function build(cwd: string, mode: Mode, ...flags: string[]) {
  const cmd = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without", WITHOUT[mode]];
  expect(await run([...cmd, ...flags], cwd)).toMatchObject({ exitCode: 0 });
}
async function expectSameAsBun(source: string, mode: Mode, args: string[], settings: Record<string, string>[]) {
  using directory = tempDir("bun-static-promises", { "main.mjs": source });
  const cwd = String(directory);
  await build(cwd, mode, "--check");
  const expected = await run([bunExe(), "main.mjs", ...args], cwd);
  expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
  for (const variables of [{}, ...settings])
    expect({ variables, ...(await run(["./main", ...args], cwd, variables)) }).toEqual({ variables, ...expected });
}

describe.concurrent.skipIf(!hasTier)("promises", () => {
  const upper = isASAN || targetsASAN ? [] : [{ BUN_STATIC_UPPER_HEAP: "always" }, { BUN_STATIC_UPPER_HEAP: "soon" }];

  test.each<[Mode, string]>([
    ["closed", "nothing"],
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
      await expectSameAsBun(source, mode, ["1", "240"], [{ BUN_STATIC_STRESS: "1" }, ...upper]);
    },
    300_000,
  );

  test.each<Mode>(["open", "parts"])(
    "keep what is not in their slots, and errors their frames: %s",
    mode => expectSameAsBun(sourceOf("special.mjs"), mode, [], upper),
    300_000,
  );

  test.each<Mode>(["closed", "open", "parts", "engine"])(
    "report a handler that comes after a collection: %s",
    mode =>
      expectSameAsBun(
        (mode === "parts" ? 'import vm from "node:vm"; vm.runInNewContext("0");' : "") + sourceOf("late.mjs"),
        mode,
        [],
        upper,
      ),
    300_000,
  );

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

import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// When a mock ends, `bun test` takes the mocked file and whoever required it first out of require.cache. A test file among them runs again for the next require(). A compiled run that answers with what
// the file has computed before names the file.
const preloads = {
  "a preload that mocks the file": "",
  "a preload that loads the file and mocks it": `require("./fares.cjs").fare();\n`,
};
const shapes = { "bun test": [], "--isolate": ["--isolate"], "--rerun-each=2": ["--rerun-each=2"] };
const ends = { "vi.doUnmock()": `vi.doUnmock("./fares.cjs");`, "vi.unmock()": `vi.unmock("./fares.cjs");` };
const saidIn = (text: string) => text.split("\n").filter(line => /^(harbor|ticket) /.test(line));
const isNamed = (text: string) => /^ {2}harbor_test\.cjs[,:]/m.test(text);

for (const [shape, flags] of Object.entries(shapes)) {
  for (const [what, load] of Object.entries(preloads)) {
    for (const [how, end] of Object.entries(ends)) {
      test(`${shape}, ${what}, ${how}`, async () => {
        using dir = tempDir("aot-test-file-out-of-require-cache", {
          "bunfig.toml": `[test]\npreload = ["./before.cjs"]\n`,
          "before.cjs": `const { mock } = require("bun:test");\n${load}mock.module("./fares.cjs", () => ({ fare: () => "before" }));\n`,
          "fares.cjs": `exports.fare = () => "printed";\n`,
          "harbor_test.cjs": `const { test, vi } = require("bun:test");
globalThis.harborRuns = (globalThis.harborRuns ?? 0) + 1;
vi.doMock("./fares.cjs", () => ({ fare: () => "first" }));
const { fare } = require("./fares.cjs");
exports.run = globalThis.harborRuns;
if (!globalThis.isBelow) test("harbor", () => {
  console.log("harbor", fare());
});
`,
          "ticket_test.cjs": `const { test, vi } = require("bun:test");
globalThis.isBelow = true;
require("./fares.cjs");
test("ticket", () => {
  const before = require("./harbor_test.cjs").run;
  ${end}
  console.log("ticket", require("./harbor_test.cjs").run - before);
});
`,
        });
        const files = ["./harbor_test.cjs", "./ticket_test.cjs"];
        const [plain, compiled] = await Promise.all([
          run([bunExe(), "test", ...flags, ...files], String(dir), bunEnv),
          run([bunExe(), "test", "--aot", ...flags, ...files], String(dir), bunEnv),
        ]);
        const turns = flags.includes("--rerun-each=2") ? 2 : 1;
        expect(saidIn(plain.stdout)).toEqual([
          ...Array(turns).fill("harbor first"),
          ...Array(turns).fill("ticket 1"),
        ]);
        expect({ exitCode: compiled.exitCode, lines: saidIn(compiled.stdout).length }).toEqual({
          exitCode: plain.exitCode,
          lines: 2 * turns,
        });
        if (!isNamed(compiled.stderr)) expect(saidIn(compiled.stdout)).toEqual(saidIn(plain.stdout));
      });
    }
  }
}

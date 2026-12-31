import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A preload reads a module and mocks it. A test mocks it again and ends its own mock. In `bun test` the preload's mock stays for the importers of the preload.
const factory = (word: string) => `() => ({ name: () => "${word}" })`;
const mocks = {
  "vi.mock()": `import { vi } from "bun:test";\nvi.mock("./item.ts", ${factory("preload")});\n`,
  "mock.module()": `import { mock } from "bun:test";\nmock.module("./item.ts", ${factory("preload")});\n`,
  "a hook": `import { beforeEach, vi } from "bun:test";\nbeforeEach(() => {\n  vi.doMock("./item.ts", ${factory("hook")});\n});\n`,
};
const links = {
  "a namespace": `import * as item from "./item.ts";\nexport const read = () => item.name();\n`,
  "a name": `import { name } from "./item.ts";\nexport const read = () => name();\n`,
  "the result of require()": `const item = require("./item.ts");\nexport const read = () => item.name();\n`,
};
const ends = `vi.doMock("./item.ts", ${factory("test")});\n    vi.doUnmock("./item.ts");`;
const saidIn = (text: string) => text.split("\n").filter(line => line.startsWith("SAID"));

async function both(mocked: string, link: string, change: string) {
  using dir = tempDir("aot-end-over-preload", {
    "package.json": "{}\n",
    "item.ts": `export const name = () => "item";\n`,
    "link.ts": link,
    "first.ts": `import { read } from "./link";\nglobalThis.first = read();\n`,
    "hooks.ts": mocked,
    "a.test.ts": `import { test, vi } from "bun:test";\nfor (const each of ["one", "two"])\n  test(each, async () => {\n    const { read } = await import("./link");\n    console.log("SAID", each, read());\n    ${change}\n    console.log("SAID", each, read());\n  });\n`,
    "b.test.ts": `import { test } from "bun:test";\ntest("three", async () => {\n  const { read } = await import("./link");\n  console.log("SAID three", read());\n});\n`,
  });
  const args = ["--preload", "./first.ts", "--preload", "./hooks.ts", "./a.test.ts", "./b.test.ts"];
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "test", ...args], String(dir), bunEnv),
    run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
  ]);
  expect(compiled.exitCode).toBe(plain.exitCode);
  return { plain: saidIn(plain.stdout), compiled: saidIn(compiled.stdout), notices: compiled.stderr };
}

for (const [by, mocked] of Object.entries(mocks)) {
  for (const [name, link] of Object.entries(links)) {
    test(`a test ends its mock over the preload's, by ${by}, of a module held in ${name}`, async () => {
      const { plain, notices } = await both(mocked, link, ends);
      expect(plain).toHaveLength(5);
      expect(notices).toContain("item.ts: the end of a mock undid the mock of a preload under it, while a.test.ts ran");
    });

    test(`a test lays no mock over the preload's, by ${by}, of a module held in ${name}`, async () => {
      const { plain, compiled, notices } = await both(mocked, link, "");
      expect(plain).toHaveLength(5);
      expect(compiled).toEqual(plain);
      expect(notices).not.toContain("the end of a mock undid");
    });
  }
}

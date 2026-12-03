import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A preload runs a file, its hook mocks the file before each test, and a test mocks it again. In the next test file `bun test` runs the file again for vi.importActual().
const files = {
  "lamp.cjs": `globalThis.runs = (globalThis.runs ?? 0) + 1;\nconst run = globalThis.runs;\nexports.light = () => "lamp " + run;\n`,
  "lamp.mjs": `globalThis.runs = (globalThis.runs ?? 0) + 1;\nconst run = globalThis.runs;\nexport const light = () => "lamp " + run;\n`,
};
const holders = {
  "a constant": `const lamp = require("./LAMP");\nexport const lit = () => lamp.light();\n`,
  "a name": `const { light } = require("./LAMP");\nexport const lit = () => light();\n`,
};
const laid = {
  "a factory": `() => ({ light: () => "mock" })`,
  "a spy": `{ spy: true }`,
};
const hook = `import { beforeEach, vi } from "bun:test";\nbeforeEach(() => {\n  vi.doMock("./LAMP", { spy: true });\n});\n`;
const noHook = `import { vi } from "bun:test";\nvi.doMock("./LAMP", () => ({ light: () => "setup" }));\n`;
const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));

async function both(lamp: string, link: string, mock: string, setup: string) {
  const texts = {
    "package.json": "{}\n",
    "link.ts": link,
    "first.ts": `import { lit } from "./link";\nglobalThis.first = lit();\n`,
    "setup.ts": setup,
    "a.test.ts": `import { test, vi } from "bun:test";\nfor (const each of ["one", "two"])\n  test(each, async () => {\n    const { lit } = await import("./link");\n    vi.doMock("./LAMP", ${mock});\n    vi.doUnmock("./LAMP");\n    console.log("HEARD", each, lit());\n  });\n`,
    "b.test.ts": `import { test, vi } from "bun:test";\ntest("three", async () => {\n  const actual = await vi.importActual("./LAMP");\n  console.log("HEARD three", (actual.default?.light ?? actual.light)());\n});\n`,
  };
  using dir = tempDir("aot-actual-after-hook", {
    [lamp]: files[lamp],
    ...Object.fromEntries(Object.entries(texts).map(([name, text]) => [name, text.replaceAll("LAMP", lamp)])),
  });
  const args = ["--preload", "./first.ts", "--preload", "./setup.ts", "./a.test.ts", "./b.test.ts"];
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "test", ...args], String(dir), bunEnv),
    run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
  ]);
  expect(compiled.exitCode).toBe(plain.exitCode);
  return { plain: heardIn(plain.stdout), compiled: heardIn(compiled.stdout), notices: compiled.stderr };
}

for (const lamp of Object.keys(files)) {
  for (const [name, link] of Object.entries(holders)) {
    for (const [second, mock] of Object.entries(laid)) {
      test(`a hook mocks ${lamp}, which a file holds in ${name}, and a test lays ${second}`, async () => {
        const { plain, notices } = await both(lamp, link, mock, hook);
        expect(plain).toHaveLength(3);
        expect(notices).toContain(
          `${lamp}: an earlier test file mocked it over the mock of a preload's hook, while b.test.ts ran`,
        );
      });
    }

    if (lamp === "lamp.mjs") continue;
    test(`no hook mocks ${lamp}, which a file holds in ${name}`, async () => {
      const { plain, compiled, notices } = await both(lamp, link, laid["a factory"], noHook);
      expect(plain).toHaveLength(3);
      if (compiled.join("\n") === plain.join("\n")) expect(notices).not.toContain("over the mock of a preload's hook");
      else expect(notices).toContain(lamp);
    });
  }
}

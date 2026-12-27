import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

async function linesOf(project: Record<string, string>, ...flags: string[]) {
  using dir = tempDir("aot-importactual-of-a-package", project);
  const { stdout, stderr, exitCode } = await run([bunExe(), "test", ...flags], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  return {
    lines: stdout.split("\n").filter(line => line.startsWith("SAID")),
    exitCode,
    stderr: exitCode === 0 ? "" : stderr,
  };
}

const packageOf = (kind: string) => ({
  "package.json": `{ "name": "made-up", "private": true }\n`,
  "node_modules/rate/package.json": `{ "name": "rate", "version": "1.0.0", "main": "index.js"${kind === "ES" ? `, "type": "module"` : ""} }\n`,
  "node_modules/rate/index.js":
    kind === "ES"
      ? `export const rate = () => "real";\nexport const tag = "real";\n`
      : `exports.rate = () => "real";\nexports.tag = "real";\n`,
});

for (const kind of ["ES", "CommonJS"]) {
  for (const ask of [`await vi.importActual("rate")`, `jest.requireActual("rate")`]) {
    test.concurrent(`of ${kind} modules, behind a mock of the preload: ${ask}`, async () => {
      const project = {
        ...packageOf(kind),
        "bunfig.toml": `[test]\npreload = ["./setup.ts"]\n`,
        "setup.ts": `import { vi } from "bun:test";
vi.mock("rate");
await import("rate");
`,
        "a_test.ts": `import { test, vi } from "bun:test";
test("a", async () => {
  vi.doMock("rate", () => ({ rate: () => "of the first file", tag: "of the first file" }));
  console.log("SAID a", (await import("rate")).rate());
});
`,
        "b_test.ts": `import { jest, test, vi } from "bun:test";
test("b", async () => {
  vi.doMock("rate", () => ({ rate: () => "of the second file", tag: "of the second file" }));
  console.log("SAID b", (${ask}).rate(), (await import("rate")).rate());
});
`,
      };
      const plain = await linesOf(project);
      expect(plain).toEqual({
        lines: ["SAID a of the first file", "SAID b real of the second file"],
        exitCode: 0,
        stderr: "",
      });
      expect(await linesOf(project, "--aot")).toEqual(plain);
    });
  }
}

test.concurrent(
  "of ES modules, imported through a mock of a hook that was replaced meanwhile: it has run",
  async () => {
    const project = {
      ...packageOf("ES"),
      "node_modules/rate/index.js": `const kind = "real";\nexport function rate() { return kind; }\nexport const tag = "real";\n`,
      "bunfig.toml": `[test]\npreload = ["./setup.ts"]\n`,
      "setup.ts": `import { beforeEach, vi } from "bun:test";
beforeEach(() => {
  vi.doMock("rate", async () => ({ ...(await vi.importActual("rate")), tag: "of the hook" }));
});
`,
      "a_test.ts": `import { test, vi } from "bun:test";
const say = ({ rate, tag }) => console.log("SAID", rate(), tag);
test("a", async () => {
  say(await import("rate"));
  vi.doMock("rate", () => ({ rate: () => "mocked", tag: "mocked" }));
});
test("b", async () => {
  say(await import("rate"));
});
`,
    };
    const plain = await linesOf(project);
    expect(plain).toEqual({ lines: ["SAID real of the hook", "SAID real of the hook"], exitCode: 0, stderr: "" });
    expect(await linesOf(project, "--aot")).toEqual(plain);
  },
);

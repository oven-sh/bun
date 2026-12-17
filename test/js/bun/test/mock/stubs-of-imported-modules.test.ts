import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

// Each case has the modules that a.test.ts and b.test.ts both import, and the body of both files.
const cases: Record<string, { files: Record<string, string>; imports: string; body: string; args?: string[] }> = {
  "spyOn()": {
    files: {
      "mailer.ts": `export const mailer = { send: () => "sent" };`,
      "helper.ts": `
        import { spyOn } from "bun:test";
        import { mailer } from "./mailer";
        spyOn(mailer, "send").mockReturnValue("mocked");
      `,
    },
    imports: `import "./helper"; import { mailer } from "./mailer";`,
    body: `expect(mailer.send()).toBe("mocked");`,
  },
  "vi.spyOn(), after an await and through a function of another module": {
    files: {
      "mailer.ts": `export const mailer = { send: () => "sent" };`,
      "mock.ts": `
        import { vi } from "vitest";
        import { mailer } from "./mailer";
        export const mockMailer = () => vi.spyOn(mailer, "send").mockReturnValue("mocked");
      `,
      "helper.ts": `
        import { mockMailer } from "./mock";
        await 1;
        [0].forEach(() => mockMailer());
      `,
      "index.ts": `export * from "./helper"; export * from "./mailer";`,
    },
    imports: `import { mailer } from "./index";`,
    body: `expect(mailer.send()).toBe("mocked");`,
  },
  "spyOn() in a CommonJS module": {
    files: {
      "mailer.cjs": `exports.send = () => "sent";`,
      "helper.cjs": `
        const { spyOn } = require("bun:test");
        spyOn(require("./mailer.cjs"), "send").mockReturnValue("mocked");
      `,
    },
    imports: `import "./helper.cjs"; import mailer from "./mailer.cjs";`,
    body: `expect(mailer.send()).toBe("mocked");`,
  },
  "setSystemTime()": {
    files: { "helper.ts": `import { setSystemTime } from "bun:test"; setSystemTime(new Date("2020-01-01"));` },
    imports: `import "./helper";`,
    body: `expect(new Date().getUTCFullYear()).toBe(2020);`,
  },
  "jest.useFakeTimers()": {
    files: { "helper.ts": `import { jest } from "bun:test"; jest.useFakeTimers({ now: 0 });` },
    imports: `import "./helper";`,
    body: `expect(Date.now()).toBe(0);`,
  },
  "vi.stubGlobal() and vi.stubEnv()": {
    files: {
      "helper.ts": `
        import { vi } from "bun:test";
        vi.stubGlobal("stubbedByHelper", 1);
        vi.stubEnv("STUBBED_BY_HELPER", "1");
      `,
    },
    imports: `import "./helper";`,
    body: `expect([globalThis.stubbedByHelper, process.env.STUBBED_BY_HELPER]).toEqual([1, "1"]);`,
  },
  "spyOn(), beside a module mock": {
    files: {
      "dependency.ts": `export const name = "real";`,
      "mailer.ts": `export const mailer = { send: () => "sent" };`,
      "mocks.ts": `import { mock } from "bun:test"; mock.module("./dependency", () => ({ name: "mocked" }));`,
      "helper.ts": `
        import { spyOn } from "bun:test";
        import { mailer } from "./mailer";
        spyOn(mailer, "send").mockReturnValue("mocked");
      `,
    },
    imports: `import "./mocks"; import "./helper"; import { mailer } from "./mailer";`,
    body: `
      expect(mailer.send()).toBe("mocked");
      expect((await import("./dependency")).name).toBe("mocked");
    `,
  },
  // Nothing that their top-level code did is undone.
  "a module that only exports a function that calls spyOn(), or that a preload loaded, runs once": {
    files: {
      "mailer.ts": `export const mailer = { send: () => "sent" };`,
      "once.ts": `
        import { spyOn } from "bun:test";
        import { mailer } from "./mailer";
        globalThis.runs = (globalThis.runs ?? 0) + 1;
        export const mockMailer = () => spyOn(mailer, "send").mockReturnValue("mocked");
      `,
      "clock.ts": `
        import { setSystemTime } from "bun:test";
        globalThis.runsOfClock = (globalThis.runsOfClock ?? 0) + 1;
        setSystemTime(new Date("2020-01-01"));
      `,
    },
    args: ["--preload", "./clock.ts"],
    imports: `import "./clock"; import { mailer } from "./mailer"; import { mockMailer } from "./once"; mockMailer();`,
    body: `
      expect(mailer.send()).toBe("mocked");
      expect(new Date().getUTCFullYear()).toBe(2020);
      expect([globalThis.runs, globalThis.runsOfClock]).toEqual([1, 1]);
    `,
  },
};

async function run(files: Record<string, string>, args: string[]) {
  using dir = tempDir("stubs-of-imported-modules", files);
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", ...args, "./a.test.ts", "./b.test.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  return { stderr, exitCode };
}

describe.concurrent("what a module does when it is imported also applies to the next test file that imports it", () => {
  test.each(Object.keys(cases))("%s", async name => {
    const { files, imports, body, args = [] } = cases[name];
    const testFile = `
      import { expect, test } from "bun:test";
      ${imports}
      test("applies", async () => {
        ${body}
      });
    `;
    const { stderr, exitCode } = await run({ ...files, "a.test.ts": testFile, "b.test.ts": testFile }, args);
    expect(stderr).toContain(" 2 pass\n 0 fail\n");
    expect(exitCode).toBe(0);
  });

  test("the test file itself doesn't run again when the next one imports it", async () => {
    const { stderr, exitCode } = await run(
      {
        "helper.ts": `import { setSystemTime } from "bun:test"; setSystemTime(new Date("2020-01-01"));`,
        "a.test.ts": `
          import { test } from "bun:test";
          import "./helper";
          export const shared = {};
          test("a", () => {});
        `,
        "b.test.ts": `
          import { expect, test } from "bun:test";
          import { shared } from "./a.test";
          test("b", () => expect(shared).toEqual({}));
        `,
      },
      [],
    );
    expect(stderr).toContain(" 2 pass\n 0 fail\n");
    expect(exitCode).toBe(0);
  });
});

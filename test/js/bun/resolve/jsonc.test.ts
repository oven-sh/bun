import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, bunInRoot, bunRun, canChangeRoot, tempDir } from "harness";
import { join } from "path";
test.concurrent("empty jsonc - package.json", async () => {
  await using dir = tempDir("jsonc", {
    "package.json": ``,
    "index.ts": `
    import pkg from './package.json';
    if (JSON.stringify(pkg) !== '{}') throw new Error('package.json should be empty');
    `,
  });
  expect(await bunRun(join(dir, "index.ts"))).toSpawn();
});

test.concurrent("empty jsonc - tsconfig.json", async () => {
  await using dir = tempDir("jsonc", {
    "tsconfig.json": ``,
    "index.ts": `
    import tsconfig from './tsconfig.json';
    if (JSON.stringify(tsconfig) !== '{}') throw new Error('tsconfig.json should be empty');
    `,
  });
  expect(await bunRun(join(dir, "index.ts"))).toSpawn();
});

test.concurrent("import anything.jsonc as json", async () => {
  const jsoncFile = `{
    // comment
    "trailingComma": 0,
  }`;
  await using dir = tempDir("jsonc", {
    "anything.jsonc": jsoncFile,
    "index.ts": `
    import file from './anything.jsonc';
    const _file = ${jsoncFile}
    if (!Bun.deepEquals(file, _file)) throw new Error('anything.jsonc wasnt imported as jsonc');
    `,
  });
  expect(await bunRun(join(dir, "index.ts"))).toSpawn();
});

test.concurrent("imported JSON strings match JSON.parse exactly (escapes, lone surrogates, non-ASCII)", async () => {
  const json = `{"lone":"\\ud800","pair":"\\ud83d\\ude00","mix":"a\\udfffz","e":"caf\\u00e9\\ud800x","lit":"é🚀","esc\\nkey":"a\\n\\"b\\""}`;
  await using dir = tempDir("jsonc", {
    "weird.json": json,
    "weird.jsonc": json,
    "index.ts": `
    import w from "./weird.json";
    import c from "./weird.jsonc";
    const file = await Bun.file(import.meta.dir + "/weird.json").text();
    const expected = JSON.parse(file);
    const units = (o: any) => JSON.stringify(Object.entries(o).map(([k, v]) => [...(k + v as string)].map(s => s.codePointAt(0))));
    if (units(w) !== units(expected)) throw new Error("json import != JSON.parse: " + units(w) + " vs " + units(expected));
    if (units(c) !== units(expected)) throw new Error("jsonc import != JSON.parse");
    if (units(Bun.JSONC.parse(file)) !== units(expected)) throw new Error("Bun.JSONC.parse != JSON.parse");
    `,
  });
  expect(await bunRun(join(dir, "index.ts"))).toSpawn();
});

describe("in the filesystem root", () => {
  const commented = `{
    // comment
    "trailingComma": 0,
  }`;

  // The name of a File is the path of its module.
  test.each(["package.json", "bun.lock", "tsconfig.json", "tsconfig.base.json", "jsconfig.json"])(
    "a File named /%s is imported as jsonc",
    async name => {
      const url = URL.createObjectURL(new File([commented], "/" + name));
      try {
        expect((await import(url)).default).toEqual({ trailingComma: 0 });
      } finally {
        URL.revokeObjectURL(url);
      }
    },
  );

  describe.skipIf(!canChangeRoot())("files on disk", () => {
    const files = {
      "package.json": commented,
      "tsconfig.json": commented,
      "bun.lock": commented,
      "index.ts": `
        import pkg from "./package.json";
        const tsconfig = require("./tsconfig.json");
        const { default: lock } = await import("./bun.lock");
        console.log(JSON.stringify({ pkg, tsconfig, lock }));
      `,
    };
    const printed = JSON.stringify({
      pkg: { trailingComma: 0 },
      tsconfig: { trailingComma: 0 },
      lock: { trailingComma: 0 },
    });

    async function run(cmd: string[]) {
      await using proc = Bun.spawn({ cmd, env: bunEnv, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout: stdout.trim(), stderr: stderr.trim(), exitCode, signalCode: proc.signalCode };
    }

    test.concurrent("import and require", async () => {
      using dir = tempDir("jsonc-in-root", files);
      expect(await run(bunInRoot(String(dir), "/", ["index.ts"]))).toSpawn(printed);
    });

    test.concurrent("bun build", async () => {
      using dir = tempDir("jsonc-in-root-build", files);
      const build = await run(bunInRoot(String(dir), "/", ["build", "index.ts", "--target=bun", "--outfile=built.js"]));
      expect(build.stderr).toBe("");
      expect(await run([bunExe(), join(String(dir), "built.js")])).toSpawn(printed);
    });
  });
});

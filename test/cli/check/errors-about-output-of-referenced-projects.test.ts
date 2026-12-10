// A configuration file with only `references`: `bun check` writes nothing, so errors about what the projects would emit
// aren't reported, as under `tsc -b --noEmit`. `bun check -b` reports them.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const wrong = { "src/main.ts": `export const text: string = 1;\n` };
const right = { "src/main.ts": `export const text: string = "";\n` };
const inMain = ["src/main.ts TS2322"];

// The errors are those of TypeScript 7.0.2, with and without `--noEmit`.
test.concurrent.each([
  ["outDir", { outDir: "out" }, wrong, inMain, ["tsconfig.app.json TS5011"]],
  ["outDir, without a mistake", { outDir: "out" }, right, [], ["tsconfig.app.json TS5011"]],
  ["outDir and rootDir", { outDir: "out", rootDir: "src" }, wrong, inMain, inMain],
  ["outDir, composite", { outDir: "out", composite: true }, wrong, inMain, inMain],
  ["JavaScript", { allowJs: true }, { ...wrong, "src/script.js": "export const a = 1;\n" }, inMain, [" TS5055"]],
  ["allowImportingTsExtensions", { allowImportingTsExtensions: true }, wrong, inMain, ["tsconfig.app.json TS5096"]],
  [
    "a name that CommonJS reserves",
    { module: "commonjs", moduleResolution: "bundler" },
    { ...wrong, "src/require.ts": "export const require = 1;\n" },
    inMain,
    [...inMain, "src/require.ts TS2441"],
  ],
] as [string, object, Record<string, string>, string[], string[]][])(
  "errors about the output of a referenced project: %s",
  async (_, compilerOptions, files, checked, built) => {
    using dir = tempDir("check-referenced-project", {
      "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "./tsconfig.app.json" }] }),
      "tsconfig.app.json": JSON.stringify({
        compilerOptions: {
          strict: true,
          target: "es2022",
          module: "preserve",
          lib: ["es2022"],
          types: [],
          ...compilerOptions,
        },
        include: ["src"],
      }),
      ...files,
    });
    const errorsOf = async (...flags: string[]) => {
      const command = [bunExe(), "check", ...flags, "--no-pretty", "--all"];
      const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
      const errors = (stdout + stderr).matchAll(/^(?:(\S+)\(\d+,\d+\): )?error (TS\d+)/gm);
      return [[...errors].map(([, file, code]) => `${file ?? ""} ${code}`).sort(), exitCode];
    };
    expect(await errorsOf()).toEqual([checked, checked.length ? 1 : 0]);
    expect(await errorsOf("-b")).toEqual([built, 1]);
  },
);

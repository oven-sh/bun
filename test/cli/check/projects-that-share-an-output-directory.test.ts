// A project may have the output directory of a project that it references. Under `tsc -b` both write a `.tsbuildinfo` file
// there, which is an error. Without `-b`, `tsc` writes that file only for a composite or incremental project, but `bun check`
// reported the error for any project, and didn't check it.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const base = { strict: true, target: "es2022", module: "preserve", lib: ["es2022"], types: [], outDir: "../out" };
const inMain = ["app/main.ts TS2322"];
const inConfig = ["app/tsconfig.json TS6377"];

// The errors are those of `tsc -p app --noEmit` after `tsc -b lib`, in TypeScript 7.0.2.
test.concurrent.each([
  ["an application", {}, inMain],
  ["an application with an output file for the cache of its own", { tsBuildInfoFile: "./cache.tsbuildinfo" }, inMain],
  ["an incremental project", { incremental: true }, inConfig],
  ["a composite project", { composite: true }, inConfig],
] as [string, object, string[]][])(
  "a project that shares an output directory: %s",
  async (_, compilerOptions, errors) => {
    using dir = tempDir("check-shared-output-directory", {
      "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "lib" }, { path: "app" }] }),
      "lib/tsconfig.json": JSON.stringify({ compilerOptions: { ...base, composite: true }, include: ["*.ts"] }),
      "lib/index.ts": "export const number: number = 1;\n",
      "app/tsconfig.json": JSON.stringify({
        compilerOptions: { ...base, ...compilerOptions },
        include: ["*.ts"],
        references: [{ path: "../lib" }],
      }),
      "app/main.ts": `import { number } from "../lib/index";\nexport const text: string = number;\n`,
    });
    const errorsOf = async (...args: string[]) => {
      const command = [bunExe(), "check", ...args, "--no-pretty", "--all"];
      const { stdout, stderr } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
      const found = (stdout + stderr).matchAll(/^(?:(\S+)\(\d+,\d+\): )?error (TS\d+)/gm);
      return [...found].map(([, file, code]) => `${file ?? ""} ${code}`).sort();
    };
    expect(await errorsOf("-p", "app")).toEqual(errors);
    expect(await errorsOf("app/main.ts")).toEqual(errors);
    expect(await errorsOf()).toEqual(errors);
  },
);

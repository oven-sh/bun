// A build reports a type error only where `bun check` reports one too. `bun check` knows no type of a package that offers only its source to a
// build, nor of the module "bun" where Bun's types aren't installed, so a wrong use of one is the build's alone to report.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { test } from "./supported";

const source = `export function ok(): number {
  return 3;
}
export interface Shape {
  side: number;
}
export class Box {
  size: number = 1;
}
`;
const javaScript = `export function ok() {
  return 3;
}
export class Box {
  size = 1;
}
`;
const declarations = `export declare function ok(): string;
export interface Shape {
  side: string;
}
export declare class Box {
  size: string;
}
`;
const usesOfPackage = `import { Box, ok, type Shape } from "clean-lib";
const n: string = ok();
const s: Shape = { side: "wide" };
const b: string = new Box().size;
console.log(n, s, b);
`;
const strict = JSON.stringify({
  compilerOptions: {
    strict: true,
    target: "esnext",
    module: "preserve",
    moduleResolution: "bundler",
    noEmit: true,
    lib: ["esnext", "dom"],
    types: [],
  },
});
const notStrict = JSON.stringify({ compilerOptions: { ...JSON.parse(strict).compilerOptions, strict: false } });
const manifest = (exports: object) =>
  JSON.stringify({ name: "clean-lib", version: "1.0.0", type: "module", exports: { ".": exports } });
const packageWithSource = {
  "node_modules/clean-lib/package.json": manifest({ aot: "./index.aot.ts", default: "./index.js" }),
  "node_modules/clean-lib/index.aot.ts": source,
  "node_modules/clean-lib/index.js": javaScript,
};

const errorsOfPackage = ["main.ts(2,7): TS2322", "main.ts(3,20): TS2322", "main.ts(4,7): TS2322"];
const programs: Record<string, { files: Record<string, string>; errors: string[] }> = {
  "a package that offers only its source": {
    files: { ...packageWithSource, "main.ts": usesOfPackage },
    errors: errorsOfPackage,
  },
  "the same under a strict tsconfig.json": {
    files: { ...packageWithSource, "main.ts": usesOfPackage, "tsconfig.json": strict },
    errors: errorsOfPackage,
  },
  "the same where an untyped import is no error": {
    files: { ...packageWithSource, "main.ts": usesOfPackage, "tsconfig.json": notStrict },
    errors: errorsOfPackage,
  },
  "wrong calls and members of such a package": {
    files: {
      ...packageWithSource,
      "main.ts": `import { ok } from "clean-lib";\nok(1, 2, 3);\nok.nothing;\nok().length;\n`,
    },
    errors: ["main.ts(2,4): TS2554", "main.ts(3,4): TS2339", "main.ts(4,6): TS2339"],
  },
  "a type of such a package, through another file": {
    files: {
      ...packageWithSource,
      "shapes.ts": `export type { Shape } from "clean-lib";\n`,
      "main.ts": `import type { Shape } from "./shapes";\nconst s: Shape = { side: "wide" };\nconsole.log(s);\n`,
    },
    errors: ["main.ts(2,20): TS2322"],
  },
  "a package whose declarations differ from its source": {
    files: {
      ...packageWithSource,
      "node_modules/clean-lib/package.json": manifest({
        aot: "./index.aot.ts",
        types: "./index.d.ts",
        default: "./index.js",
      }),
      "node_modules/clean-lib/index.d.ts": declarations,
      "main.ts": usesOfPackage,
    },
    errors: [],
  },
  // The literal is of a JavaScript file, which nobody checks. The file that reads it is the program's own TypeScript.
  "a name that an object literal of the program's JavaScript does not have": {
    files: {
      "settings.cjs": `module.exports = { port: 1 };\n`,
      "main.ts": `import settings from "./settings.cjs";\nconsole.log(settings.port, settings.absent);\n`,
      "tsconfig.json": JSON.stringify({ compilerOptions: { ...JSON.parse(strict).compilerOptions, allowJs: true } }),
    },
    errors: ["main.ts(2,37): TS2339"],
  },
  "an int32 without Bun's types": {
    files: {
      "main.ts": `import type { int32 } from "bun";\nclass Cursor {\n  column: int32 = "zero";\n}\nconsole.log(new Cursor().column);\n`,
    },
    errors: ["main.ts(3,3): TS2322"],
  },
  "an int32 without Bun's types, through another file": {
    files: {
      "row.ts": `import type { int32 } from "bun";\nexport interface Row {\n  column: int32;\n}\n`,
      "main.ts": `import type { Row } from "./row";\nconst row: Row = { column: "zero" };\nconsole.log(row);\n`,
    },
    errors: ["main.ts(2,20): TS2322"],
  },
  "a type that the module bun does not have": {
    files: { "main.ts": `import type { Nothing } from "bun";\nconst n: Nothing = 1;\nconsole.log(n);\n` },
    errors: ["main.ts(1,15): TS2305"],
  },
  "what only Bun's types would tell": {
    files: {
      "main.ts": `import { file, version } from "bun";
const v: number = version;
const timer: number = setTimeout(() => {}, 1);
clearTimeout(timer);
console.log(v, file("x").name);
`,
    },
    errors: [],
  },
};

async function run(files: Record<string, string>, ...args: string[]) {
  using dir = tempDir("aot-untyped-imports", { "package.json": `{ "name": "app", "type": "module" }`, ...files });
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...args],
    cwd: String(dir),
    env: { ...bunEnv, NO_COLOR: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { said: stdout + stderr, exitCode };
}

for (const [what, { files, errors }] of Object.entries(programs)) {
  test.concurrent(what, async () => {
    const [checked, built] = await Promise.all([
      run(files, "check", "--aot", "--no-pretty", "./main.ts"),
      run(files, "build", "--compile", "--aot", "./main.ts", "--outfile", "app"),
    ]);
    const found = [...checked.said.matchAll(/^(\S+\(\d+,\d+\)): error (TS\d+)/gm)];
    expect(found.map(([, place, code]) => `${place}: ${code}`)).toEqual(errors);
    expect(checked.exitCode).toBe(errors.length > 0 ? 1 : 0);
    expect({ what, said: built.said, exitCode: built.exitCode }).toMatchObject({
      exitCode: errors.length > 0 ? 1 : 0,
    });
  });
}

// The other ways to build a program ask the same check.
test.concurrent("such a name stops Bun.build() and bun run --aot", async () => {
  const { files } = programs["a name that an object literal of the program's JavaScript does not have"];
  const build = `const result = await Bun.build({ entrypoints: ["./main.ts"], compile: { aot: true, outfile: "./out/app" }, throw: false });
console.log(result.success, result.logs.map(log => /TS\\d+/.exec(String(log.message))?.[0]).join(), await Bun.file("./out/app").exists());
`;
  const [built, ran] = await Promise.all([
    run({ ...files, "build.mjs": build }, "build.mjs"),
    run(files, "run", "--aot", "./main.ts"),
  ]);
  expect(built).toEqual({ said: "false TS2339 false\n", exitCode: 0 });
  expect(ran.said).toContain("error: TS2339: Property 'absent' does not exist on type '{ port: number; }'.");
  expect(ran.exitCode).toBe(1);
});

// `bun test --aot` prints a type error as a warning and runs the tests. A name that the file stores beside its
// module.exports is there when the program runs, and what a JavaScript file reads is not checked. tsc gives each literal of
// a union the names of the others, so a name of the other literal is no mistake where one literal is left.
test.concurrent("bun test --aot warns of such a name where TypeScript uses it", async () => {
  const tsconfig = JSON.stringify({
    compilerOptions: {
      strict: true,
      target: "ESNext",
      module: "Preserve",
      noEmit: true,
      allowJs: true,
      typeRoots: [join(import.meta.dir, "..", "..", "packages")],
      types: ["bun-types", "bun-types/test-globals"],
    },
  });
  const { said, exitCode } = await run(
    {
      "tsconfig.json": tsconfig,
      "settings.cjs": `module.exports = { port: 1 };\nmodule.exports.ports = [1];\n`,
      "reader.js": `import settings from "./settings.cjs";\nexport const absent = settings.absent;\n`,
      "choices.js": `export const choice = Date.now() > 0 ? { low: 1 } : { high: 2 };\n`,
      "a-reads.test.ts": `import settings from "./settings.cjs";
import { absent } from "./reader.js";
import { choice } from "./choices.js";
test("reads the literal", () => {
  expect([settings.port, settings.ports.length, absent]).toEqual([1, 1, undefined]);
  expect(settings.absent).toBeUndefined();
  expect("low" in choice ? choice.high : choice.low).toBeUndefined();
});
`,
    },
    "test",
    "--aot",
  );
  const reported = [...said.matchAll(/^(warn|error): (TS\d+): .*\n +at .*[\\/]([^\\/\n]+)$/gm)];
  expect(reported.map(([, kind, code, place]) => `${kind} ${place} ${code}`)).toEqual([
    "warn a-reads.test.ts:6:19 TS2339",
  ]);
  expect(said).toContain("(pass) reads the literal");
  expect(exitCode).toBe(0);
});

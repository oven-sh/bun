import { afterAll, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { endChildren, longLimit, spawn } from "../children";

afterAll(endChildren);

const files = {
  "app.ts": `import { label } from "./label";
import { untyped } from "./untyped.js";
import "./nothing-used";
const count: number = "one";
function neverCalled() {
  const inside: boolean = 1;
  return inside;
}
export const all = [count, label, untyped];
`,
  "label.ts": `export const label: string = 1;\n`,
  "nothing-used.ts": `export const unused: string = 1;\n`,
  // No type is written here, so there is none to be wrong.
  "untyped.js": `export const untyped = Math.max("one");\n`,
  "not-imported.ts": `export const alone: string = 1;\n`,
};

async function check(cwd: string, ...args: string[]) {
  await using proc = spawn({
    cmd: [bunExe(), "check", "--no-pretty", ...args],
    cwd,
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { errors: (stdout + stderr).match(/^\S+\(\d+,\d+\): error TS\d+/gm) ?? [], exitCode };
}

// A build computes a type only where it needs one. `bun check --aot` is asked what is wrong with the program.
test.concurrent.each(["--threads=1", "--threads=4"])(
  "bun check --aot reports the type errors of the program's own TypeScript, as bun check does, with %s",
  async threads => {
    using dir = tempDir("check-aot-reports-type-errors", files);
    const plain = await check(String(dir), threads, "app.ts");
    expect(plain).toEqual({
      errors: [
        "app.ts(4,7): error TS2322",
        "app.ts(6,9): error TS2322",
        "label.ts(1,14): error TS2322",
        "nothing-used.ts(1,14): error TS2322",
      ],
      exitCode: 1,
    });
    expect(await check(String(dir), threads, "--aot", "app.ts")).toEqual(plain);
  },
  longLimit,
);

const decorated = (options: object, line: string) => ({
  "tsconfig.json": JSON.stringify({
    compilerOptions: {
      strict: true,
      noEmit: true,
      target: "esnext",
      module: "esnext",
      moduleResolution: "bundler",
      types: [],
      skipLibCheck: true,
      ...options,
    },
  }),
  "main.ts": `function f(...args: any[]): any {}\n${line}\nconsole.log(typeof c);\n`,
});

// The decorator of a parameter isn't valid here, and what stands behind it is still checked. In code that a build
// folds away, neither is an error of the program.
test.concurrent(
  "bun check --aot reports a modifier behind a decorator that is not valid, and nothing in code that is folded away",
  async () => {
    using folded = tempDir("check-aot-decorator", decorated({}, "const c = true ? 1 : class { m(@f x: number) {} };"));
    expect(await check(String(folded), "--aot", "main.ts")).toEqual({ errors: [], exitCode: 0 });
    expect(await check(String(folded), "main.ts")).toEqual({ errors: ["main.ts(2,32): error TS1206"], exitCode: 1 });
    const legacy = { experimentalDecorators: true };
    using modifier = tempDir("check-aot-decorator", decorated(legacy, "const c = @f export class {};"));
    const plain = await check(String(modifier), "main.ts");
    expect(plain).toEqual({ errors: ["main.ts(2,14): error TS1184"], exitCode: 1 });
    expect(await check(String(modifier), "--aot", "main.ts")).toEqual(plain);
  },
  longLimit,
);

// A build reads this `await` as the operator, and its error for that is kept only if `bun check` has an error at the
// same place. `bun check` reads a name, as TypeScript does, and an error about a name that isn't found doesn't take the
// place of the other one. The class is not in the JavaScript, and the program runs.
test.concurrent(
  "bun check --aot reports nothing for an await behind declare, which bun check reads as a name",
  async () => {
    const line = "export {};\ndeclare class C extends (await (1)) {}\nconst c = 1;";
    using dir = tempDir("check-aot-declare", decorated({}, line));
    expect(await check(String(dir), "main.ts")).toEqual({ errors: ["main.ts(3,26): error TS2311"], exitCode: 1 });
    expect(await check(String(dir), "--aot", "main.ts")).toEqual({ errors: [], exitCode: 0 });
  },
  longLimit,
);

// lowered.mjs and requires.cjs are not checked, and they come before checked.ts in the program. To add one, requires.cjs needs the
// type of `level`, so lowering it is the first to evaluate the initializer in checked.ts. The error still belongs to
// checked.ts, and it is reported once.
const askedFirst = (wrong: string) => ({
  "tsconfig.json": JSON.stringify({
    compilerOptions: {
      allowJs: true,
      checkJs: false,
      strict: true,
      noEmit: true,
      target: "esnext",
      module: "esnext",
      moduleResolution: "bundler",
      types: [],
      skipLibCheck: true,
    },
  }),
  "package.json": `{ "name": "asked-first" }`,
  "main.cjs": `console.log(require("./checked.ts").level);\n`,
  "checked.ts": `import "./lowered.mjs";\nimport below from "./nothing.cjs";\nexport const level = ${wrong};\n`,
  "nothing.cjs": `throw new Error("nothing here");\n`,
  "lowered.mjs": `import above from "./requires.cjs";\nexport const level = above.level;\n`,
  "requires.cjs": `module.exports = { level: require("./checked.ts").level + 1 };\n`,
});

// Both are reported at the end of a file's check, because their messages print a type.
test.concurrent.each([
  ["a property that the type does not have", "below.level", "checked.ts(3,28): error TS2339"],
  ["a spread of a type that is not iterable", "[...below]", "checked.ts(3,26): error TS2488"],
])(
  "bun check --aot reports %s once if the lowering of a file that is not checked evaluates it first",
  async (_, wrong, error) => {
    using dir = tempDir("check-aot-asked-first", askedFirst(wrong));
    for (const threads of ["--threads=1", "--threads=8"]) {
      const plain = await check(String(dir), threads, "main.cjs");
      expect({ threads, ...plain }).toEqual({ threads, errors: [error], exitCode: 1 });
      expect({ threads, ...(await check(String(dir), threads, "--aot", "main.cjs")) }).toEqual({ threads, ...plain });
    }
  },
  longLimit,
);

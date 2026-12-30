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

// A build leaves dead code unchecked. The check of a class reports TS2500 on an element that it does not check itself.
test.concurrent.each(["--threads=1", "--threads=4"])(
  "bun check --aot reports TS2500 for a class expression, and not for one in dead code, with %s",
  async threads => {
    using dir = tempDir("check-aot-class-expression", {
      "app.ts": `declare const a: any;
function live() { if (1 > 2) { return class Z implements (a) {}; } return 1; }
const keep = class Y implements (a) {};
console.log(live(), keep);
`,
    });
    expect(await check(String(dir), threads, "--aot", "app.ts")).toEqual({
      errors: ["app.ts(3,33): error TS2500"],
      exitCode: 1,
    });
  },
  longLimit,
);

// The check of another file can be the first to ask for the type of a class expression in dead code.
test.concurrent.each(["--threads=1", "--threads=4"])(
  "bun check --aot reports nothing for a class expression in dead code that another file's check evaluates, with %s",
  async threads => {
    using dir = tempDir("check-aot-class-expression-in-dead-code", {
      "app.ts": `import { d } from "./b";
declare const a: any;
export function live() { if (1 > 2) { return class Z implements (a) {}; } return 1; }
console.log(d);
`,
      "b.ts": `import { live } from "./app";
export const d = live();
`,
    });
    expect(await check(String(dir), threads, "--aot", "app.ts")).toEqual({ errors: [], exitCode: 0 });
  },
  longLimit,
);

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

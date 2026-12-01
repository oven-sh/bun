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

// A build reports what keeps it from going on and stops. The last lines say which files were not type checked for that.
const wrongType = `export const count: number = "one";\n`;
const syntaxError = `const count: number = "one";\nexport const unfinished = ;\nexport { count };\n`;
const unresolved = `import { Missing } from "not-installed:anywhere";\nconst count: number = "one";\nexport { Missing, count };\n`;
const note = (files: string) => `note: Stopped before type checking ${files}. Fix the errors above to see the rest.`;

async function lastLines(files: Record<string, string>, ...args: string[]) {
  using dir = tempDir("check-aot-stopped", files);
  await using proc = spawn({
    cmd: [bunExe(), "check", "--no-pretty", "--aot", ...args],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return {
    errors: stdout.replaceAll("\\", "/").match(/^\S+\(\d+,\d+\): error TS\d+/gm) ?? [],
    closing: (stderr.match(/^(note: Stopped|Found |✓ No type errors in \d+ files?).*$/gm) ?? []).map(line =>
      line.replace(/^(✓ No type errors in \d+ files?),.*$/, "$1"),
    ),
    exitCode,
  };
}

const stopped: [string, Record<string, string>, string[], string[], string[]][] = [
  [
    "a syntax error in the only file",
    { "main.ts": syntaxError },
    ["main.ts"],
    ["main.ts(2,27): error TS1109"],
    [note("1 file"), "Found 1 error in 1 file, checked 0 files"],
  ],
  [
    "a syntax error in a file that imports a checked one",
    { "main.ts": `import "./wrong";\n${syntaxError}`, "wrong.ts": wrongType },
    ["main.ts"],
    ["main.ts(3,27): error TS1109", "wrong.ts(1,14): error TS2322"],
    [note("1 file"), "Found 2 errors in 2 files, checked 1 file"],
  ],
  [
    "a syntax error in one of two entry points",
    { "main.ts": syntaxError, "wrong.ts": wrongType },
    ["main.ts", "wrong.ts"],
    ["main.ts(2,27): error TS1109", "wrong.ts(1,14): error TS2322"],
    [note("1 file"), "Found 2 errors in 2 files, checked 1 file"],
  ],
  [
    "syntax errors in files that the entry point imports",
    {
      "main.ts": `import "./broken";\nimport "./wrong";\nimport "./script.js";\nimport "./unchecked";\nexport const fine: number = 1;\n`,
      "broken.ts": syntaxError,
      "wrong.ts": wrongType,
      "script.js": `export const unfinished = ;\n`,
      "unchecked.ts": `// @ts-nocheck\nexport const unfinished = ;\n`,
    },
    ["main.ts"],
    [
      "broken.ts(2,27): error TS1109",
      "script.js(1,27): error TS1109",
      "unchecked.ts(2,27): error TS1109",
      "wrong.ts(1,14): error TS2322",
    ],
    [note("3 files"), "Found 4 errors in 4 files, checked 2 files"],
  ],
  [
    "a syntax error in the TypeScript of a package",
    {
      "package.json": `{ "name": "app" }\n`,
      "node_modules/greeter/package.json": JSON.stringify({
        name: "greeter",
        version: "1.0.0",
        exports: { ".": { aot: "./index.aot.ts", default: "./index.js" } },
      }),
      "node_modules/greeter/index.aot.ts": syntaxError,
      "node_modules/greeter/index.js": `export const count = "one";\n`,
      "main.ts": `import { count } from "greeter";\nconsole.log(count);\n`,
    },
    ["main.ts"],
    ["node_modules/greeter/index.aot.ts(2,27): error TS1109"],
    [note("1 file"), "Found 1 error in 1 file, checked 1 file"],
  ],
  // The build can't check the types of this package at all, so the syntax error hides none of them.
  [
    "a syntax error in the TypeScript of a package whose options differ: not counted, and not in a note",
    {
      "package.json": `{ "name": "app" }\n`,
      "tsconfig.json": `{ "compilerOptions": { "strict": true } }\n`,
      "node_modules/loose/package.json": JSON.stringify({
        name: "loose",
        version: "1.0.0",
        compilerOptions: { strict: false },
        exports: { ".": { aot: "./index.aot.ts", default: "./index.js" } },
      }),
      "node_modules/loose/index.aot.ts": syntaxError,
      "node_modules/loose/index.js": `export const count = "one";\n`,
      "main.ts": `import { count } from "loose";\nconsole.log(count);\n`,
    },
    ["main.ts"],
    ["node_modules/loose/index.aot.ts(2,27): error TS1109"],
    ["Found 1 error in 1 file, checked 1 file"],
  ],
  [
    "an import that is not found, beside a package whose options differ: the package is not in the note",
    {
      "package.json": `{ "name": "app" }\n`,
      "tsconfig.json": `{ "compilerOptions": { "strict": true } }\n`,
      "node_modules/loose/package.json": JSON.stringify({
        name: "loose",
        version: "1.0.0",
        compilerOptions: { strict: false },
        exports: { ".": { aot: "./index.aot.ts", default: "./index.js" } },
      }),
      "node_modules/loose/index.aot.ts": wrongType,
      "node_modules/loose/index.js": `export const count = "one";\n`,
      "main.ts": `import { count } from "loose";\nimport "not-installed:anywhere";\nconsole.log(count);\n`,
    },
    ["main.ts"],
    ["main.ts(2,1): error TS100151"],
    [note("1 file"), "Found 1 error in 1 file, checked 0 files"],
  ],
  [
    "a syntax error that costs a file an export that another file imports",
    {
      "main.ts": `import { later } from "./broken";\nimport "./wrong";\nconsole.log(later);\n`,
      "broken.ts": `export function first() {\n  return 1;\n\nexport const later = 2;\n`,
      "wrong.ts": wrongType,
    },
    ["main.ts"],
    ["broken.ts(5,1): error TS1005"],
    [note("3 files"), "Found 1 error in 1 file, checked 0 files"],
  ],
  [
    "an import that is not found",
    { "main.ts": unresolved },
    ["main.ts"],
    ["main.ts(1,1): error TS100151"],
    [note("1 file"), "Found 1 error in 1 file, checked 0 files"],
  ],
  [
    "an import that is not found, beside one that is",
    { "main.ts": `import "./wrong";\n${unresolved}`, "wrong.ts": wrongType },
    ["main.ts"],
    ["main.ts(2,1): error TS100151"],
    [note("2 files"), "Found 1 error in 1 file, checked 0 files"],
  ],
  [
    "an import of a name that the file does not export",
    { "main.ts": `import { absent } from "./wrong";\nconsole.log(absent);\n`, "wrong.ts": wrongType },
    ["main.ts"],
    ["main.ts(1,10): error TS100200"],
    [note("2 files"), "Found 1 error in 1 file, checked 0 files"],
  ],
  [
    "an option of tsconfig.json that is not valid",
    {
      "tsconfig.json": `{ "compilerOptions": { "checkJs": true, "allowJs": false } }\n`,
      "main.ts": `import "./wrong";\nexport const fine: number = 1;\n`,
      "wrong.ts": wrongType,
    },
    ["main.ts"],
    ["tsconfig.json(1,24): error TS5052"],
    [note("2 files"), "Found 1 error in 1 file, checked 0 files"],
  ],
  [
    "a syntax error that the build lets pass, beside a type error: no note, and the file is not counted",
    {
      "main.ts": 'const name = process.argv[2] ?? "sound";\nconsole.log(await import(`./${name}.ts`));\n' + wrongType,
      "sound.ts": `export const fine: number = 1;\n`,
      "broken.ts": syntaxError,
    },
    ["main.ts"],
    ["main.ts(3,14): error TS2322"],
    ["Found 1 error in 1 file, checked 2 files"],
  ],
  [
    "type errors alone: nothing is left out",
    { "main.ts": `import "./wrong";\n${wrongType}`, "wrong.ts": wrongType },
    ["main.ts"],
    ["main.ts(2,14): error TS2322", "wrong.ts(1,14): error TS2322"],
    ["Found 2 errors in 2 files, checked 2 files"],
  ],
  [
    "an entry point that is not found, beside one that is: the build reads no file, so there is no count",
    { "main.ts": wrongType },
    ["absent.ts", "main.ts"],
    [],
    ["Found 1 error"],
  ],
];

test.concurrent.each(stopped)(
  "bun check --aot says how many files it did not type check: %s",
  async (_, files, args, errors, closing) => {
    expect(await lastLines(files, ...args)).toEqual({ errors, closing, exitCode: 1 });
  },
  longLimit,
);

// Only what runs the import finds the syntax error, so the build goes on. The file is in the executable, and its types are not checked.
test.concurrent(
  "bun check --aot does not count a file with a syntax error that only a computed import loads",
  async () => {
    const files = {
      "main.ts": 'const name = process.argv[2] ?? "sound";\nconsole.log(await import(`./${name}.ts`));\n',
      "sound.ts": `export const fine: number = 1;\n`,
      "broken.ts": syntaxError,
    };
    expect(await lastLines(files, "main.ts")).toEqual({
      errors: [],
      closing: ["✓ No type errors in 2 files"],
      exitCode: 0,
    });
  },
  longLimit,
);

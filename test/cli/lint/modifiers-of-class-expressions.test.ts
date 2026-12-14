// `bun check` reads `export` and `declare` behind the decorator of a class expression as TypeScript 7 does. The trees
// that `bun lint` lints stay as they were. With `--type-check` it prints the errors that the checker finds in those
// trees.
import { afterAll, expect, test } from "bun:test";
import { bunEnv, bunExe, normalizeBunSnapshot, tempDir } from "harness";
import { endChildren, spawn } from "../children";

afterAll(endChildren);

const env = { ...bunEnv, AGENT: "0", CLAUDECODE: undefined, GITHUB_ACTIONS: undefined };

// Returns the `name:line:column: message` lines of `bun lint -f unix`, and the exit code.
async function lint(files: Record<string, string>, ...args: string[]) {
  using dir = tempDir("bun-lint-modifiers-of-class-expressions", files);
  await using proc = spawn({
    cmd: [bunExe(), "lint", "-f", "unix", ...args],
    env,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // If a run fails or crashes, the assertion that fails is about something else, so print the real cause.
  if (exitCode !== 0 && exitCode !== 1) console.error(`bun lint ${args.join(" ")}: exit code ${exitCode}\n${stderr}`);
  const lines = normalizeBunSnapshot(stdout, String(dir)).split("\n");
  return { lines: lines.flatMap(line => line.match(/^(?:<dir>\/)?(\w+\.\w+:\d+:\d+: .*)/)?.[1] ?? []), exitCode };
}

const tsconfig = (options: object = {}) =>
  JSON.stringify({
    compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "esnext", lib: ["esnext"], ...options },
    include: ["*.ts"],
  });
const floating =
  "Promises must be awaited, end with a call to .catch, end with a call to .then with a rejection handler or be explicitly marked as ignored with the `void` operator. [Error/@typescript-eslint/no-floating-promises]";

test.concurrent("with --type-check, a modifier behind the decorator of a class expression is an error", async () => {
  const files = {
    "tsconfig.json": tsconfig({ experimentalDecorators: true }),
    "bunfig.toml": `[lint.rules]\n"typescript/no-floating-promises" = "error"\n`,
    "a.ts": `declare const f: unknown;\nconst a = @f export class {};\nexport const used = [a, f];\n`,
  };
  expect(await lint(files, "--type-aware", "--type-check", "a.ts")).toEqual({
    lines: ["a.ts:2:14: Modifiers cannot appear here. [Error/typescript/TS1184]"],
    exitCode: 1,
  });
});

// The parse that is linted is held back, the checker is not. So the TS1262 and the TS2311 of `bun check` are missing.
test.concurrent(
  "with --type-check, the errors beside a declare modifier are those of the tree that is linted",
  async () => {
    const files = {
      "tsconfig.json": tsconfig({ module: "commonjs" }),
      "bunfig.toml": `[lint.rules]\n"typescript/no-floating-promises" = "error"\n`,
      "a.ts": `declare const f: any;\nconst d = [@f declare class extends (await (f)) {}, await f];\nexport const used = d;\n`,
    };
    const { lines, exitCode } = await lint(files, "--type-aware", "--type-check", "a.ts");
    expect({ codes: lines.flatMap(line => line.match(/TS\d+/) ?? []), exitCode }).toEqual({
      codes: ["TS1184", "TS1378"],
      exitCode: 1,
    });
  },
);

// `bun check` prints TS8009 for this modifier, which is an error of the parser, and stops. The parse that is linted
// doesn't report it, so the checker reports the modifier as it does in a TypeScript file.
test.concurrent("with --type-check, a modifier of TypeScript in a JavaScript file is the checker's error", async () => {
  const files = {
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        target: "esnext",
        module: "esnext",
        lib: ["esnext"],
        checkJs: true,
      },
      include: ["*.js"],
    }),
    "bunfig.toml": `[lint.rules]\n"typescript/no-floating-promises" = "error"\n`,
    "a.js": `/** @type {any} */\nconst f = 0;\nexport const b = @f abstract class {};\n`,
  };
  const { lines, exitCode } = await lint(files, "--type-aware", "--type-check", "a.js");
  expect({ codes: lines.flatMap(line => line.match(/TS\d+/) ?? []), exitCode }).toEqual({
    codes: ["TS1184"],
    exitCode: 1,
  });
});

// TypeScript 7 reads this `await` as the operator, without an operand. The tree that is linted with types has a name.
test.concurrent("with types, a file with such a class is linted as before", async () => {
  const files = {
    "tsconfig.json": tsconfig(),
    "bunfig.toml": `[lint.rules]\n"typescript/no-floating-promises" = "error"\n`,
    "a.ts": `declare const f: unknown;\nexport {};\nconst c = @f export class { [await] = 1 };\nPromise.resolve(c);\n`,
  };
  expect(await lint(files, "--type-aware", "a.ts")).toEqual({ lines: [`a.ts:4:1: ${floating}`], exitCode: 1 });
});

// The `/` behind the `await` starts a regular expression for TypeScript 7, and `shared` would not be declared.
test.concurrent("with --infer-globals, a global that is declared behind such a class is found as before", async () => {
  const files = {
    "tsconfig.json": tsconfig({ lib: ["esnext", "dom"] }),
    "bunfig.toml": `[lint.rules]\n"no-undef" = "error"\n`,
    "a.ts": `declare const f: unknown;
declare const await: number;
declare const g: number;
const c = @f export class { [await / 1] = 1 }; var shared = 1; const d = class { x = [[], 1 /g] }
console.log(c, d);
`,
    "b.ts": `console.log(shared);\nexport {};\n`,
  };
  const { lines, exitCode } = await lint(files, "--infer-globals", "a.ts", "b.ts");
  expect({ undefinedNames: lines.filter(line => line.includes("no-undef")), exitCode }).toEqual({
    undefinedNames: [],
    exitCode: 0,
  });
});

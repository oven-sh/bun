import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const check = async (program: string, options: object = {}) => {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "esnext", types: [], ...options };
  using dir = tempDir("check", { "tsconfig.json": JSON.stringify({ compilerOptions }), "main.ts": program });
  const { stdout, stderr } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect(stdout + stderr).not.toContain("ran out of stack");
  const told = (stdout + stderr).matchAll(/^main\.ts\((\d+),\d+\): error (.*)$/gm);
  return [...told].map(([, line, text]) => `${line} ${text}`);
};

// The errors are those of TypeScript 7.0.2.
const repeat = (text: string, count: number) => Buffer.alloc(count * text.length, text).toString();
const nested = (depth: number, inner: string) => repeat("`${", depth) + inner + repeat("}`", depth);
const unused = { noUnusedLocals: true };
const depths = isDebug || isASAN ? [10] : [10, 3_000];

// The names in a template were looked up once for each template around it, and each time every template was evaluated anew.
test.concurrent.each(depths)("%d templates around a number", async depth => {
  expect(await check(`const x = ${nested(depth, "1")};\nexport {};\n`, unused)).toEqual([
    "1 TS6133: 'x' is declared but its value is never read.",
  ]);
});

test.concurrent.each(depths)("%d templates around a name without a constant value", async depth => {
  const program = `const a = Math.random();\nconst b = 1;\nexport const x = ${nested(depth, "a")};\n`;
  expect(await check(program, unused)).toEqual(["2 TS6133: 'b' is declared but its value is never read."]);
});

test("constants that are read in templates of templates", async () => {
  const program = `const a = 1;
const b = \`\${a}\`;
const c = \`\${b}\${\`\${b}\`}\`;
const d = \`\${c}\`;
const e = "e";
enum E { A = \`\${\`\${e}\`}\`, B = \`\${A}\` }
namespace N { export const f = 1; }
namespace M { export const g = 1; }
export const x = \`\${\`\${1 << N["f"]}\`}\`;
const h = \`\${\`\${h1}\`}\`;
const h1 = "h";
export { E };
`;
  expect(await check(program, unused)).toEqual([
    "4 TS6133: 'd' is declared but its value is never read.",
    "8 TS6133: 'M' is declared but its value is never read.",
    "10 TS6133: 'h' is declared but its value is never read.",
    "10 TS2448: Block-scoped variable 'h1' used before its declaration.",
    "10 TS2454: Variable 'h1' is used before being assigned.",
  ]);
});

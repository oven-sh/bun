import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(text: string) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  const files = { "a.ts": text, "tsconfig.json": JSON.stringify({ compilerOptions }) };
  using dir = tempDir("check-templates-of-intersections", files);
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from((stdout + stderr).matchAll(/a\.ts\((\d+),\d+\): error (.*)/g), m => `${m[1]} ${m[2]}`);
  return { errors, exitCode };
}

const types = `type Id = string & { brand: "id" };
type Key = string & { key: 1 };
type Pixels = number & { unit: "px" };
`;

test.concurrent.each([
  [
    "a parameter and string",
    'declare function f<U>(p: `${U & string}.x`): U;\nexport const v: { brand: "id" } = f(null! as `${Id}.x`);\n',
  ],
  [
    "string and a parameter",
    'declare function f<U>(p: `p-${string & U}`): U;\nexport const v: { brand: "id" } = f(null! as `p-${Id}`);\n',
  ],
  [
    "a parameter and number",
    'declare function f<U>(p: `${U & number}.x`): U;\nexport const v: { unit: "px" } = f(null! as `${Pixels}.x`);\n',
  ],
  [
    "two placeholders",
    'declare function f<U, V>(p: `${U & string}.${V & string}`): [U, V];\nexport const v: [{ brand: "id" }, { key: 1 }] = f(null! as `${Id}.${Key}`);\n',
  ],
  [
    "a key of what is inferred",
    "declare function f<U>(p: `p-${U & string}`, k: keyof U): U;\nexport const v: Date = f(null! as `p-${Date & string}`, null! as keyof Date);\n",
  ],
])("a template literal type infers from a placeholder: %s", async (_, text) => {
  expect(await check(types + text)).toEqual({ errors: [], exitCode: 0 });
});

test.concurrent("a placeholder's inferred type is the part that string doesn't match", async () => {
  const text = `declare function f<U>(p: \`\${U & string}.x\`): U;
declare function g<U>(p: \`\${U & string}.x\`, u: U): U;
export const v: { __p: 1 } = f(null! as \`\${Id}.x\`);
export const w: { __p: 1 } = g(null! as \`\${Id}.x\`, null! as Id);
`;
  expect(await check(types + text)).toEqual({
    errors: [
      `6 TS2741: Property '__p' is missing in type '{ brand: "id"; }' but required in type '{ __p: 1; }'.`,
      `7 TS2741: Property '__p' is missing in type '{ brand: "id"; }' but required in type '{ __p: 1; }'.`,
    ],
    exitCode: 1,
  });
});

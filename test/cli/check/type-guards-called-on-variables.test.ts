import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(text: string) {
  using dir = tempDir("check-guards-called-on-references", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
    "a.ts": text,
  });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  return Array.from(stdout.matchAll(/a\.ts\((\d+,\d+)\): error (TS\d+)/g), m => `${m[1]} ${m[2]}`);
}

test.each([
  "if ((x = [...x]).every((y: any) => typeof y === 'string')) x.map(y => y.length);",
  "if ((x = list)!.every((y): y is string => true)) x.map(y => y.length);",
  "while ((x = [...x]).every((y): y is string => true)) x.map(y => y.length);",
  "for (; (x = list).every((y): y is string => true); x = x.slice()) x.map(y => y.length);",
])("a type guard called on an assignment to a parameter of type any: %s", async text => {
  expect(await check(`function f(x: any, list: any[]) {\n  ${text}\n}\n`)).toEqual([]);
});

test.each([
  ["if (a) x = a; else if (x.match()) {}", ["3,50 TS18048"]],
  ["if (a) x = a; else if (x?.match()) {}", []],
  ["if (a) x = a; else if (x!.match()) {}", []],
  ["x = a; if (x.match()) {}", []],
])("a method of a variable that a loop assigns any to, called in a condition: %s", async (text, errors) => {
  const loop = `declare const a: any;\nfunction f() {\n  let x; while (a.more) { ${text} }\n}\n`;
  expect(await check(loop)).toEqual(errors);
});

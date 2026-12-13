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
const sizes = isDebug || isASAN ? [10] : [10, 20_000];
const members = (size: number, member: (i: number) => string) =>
  Array.from({ length: size }, (_, i) => member(i) + "\n").join("");

// A class is one statement, and every member of it walked down the chain again until the stack ran out.
test.concurrent.each(sizes)("%d accessors that each read the next", async size => {
  const accessor = (i: number) => `get a${i}() { return this.a${i + 1}; } set a${i}(v) {}`;
  const program = `class C {\n${members(size, accessor)}a${size} = 1;\n}\nnew C().a0.zz;\nexport {};\n`;
  expect(await check(program)).toEqual([`${size + 4} TS2339: Property 'zz' does not exist on type 'number'.`]);
});

test.concurrent.each(sizes)("%d static accessors that each read the next", async size => {
  const accessor = (i: number) => `static get a${i}() { return C.a${i + 1}; }`;
  const program = `class C {\n${members(size, accessor)}static a${size} = "";\n}\nC.a0.zz;\nexport {};\n`;
  expect(await check(program)).toEqual([`${size + 4} TS2339: Property 'zz' does not exist on type 'string'.`]);
});

test.concurrent.each(sizes)("%d fields that each read the next", async size => {
  const field = (i: number) => `a${i} = this.a${i + 1};`;
  const program = `class C {\n${members(size, field)}a${size} = 1;\n}\nnew C().a0.zz;\nexport {};\n`;
  expect(await check(program)).toEqual([
    ...Array.from(
      { length: size },
      (_, i) => `${i + 2} TS2729: Property 'a${i + 1}' is used before its initialization.`,
    ),
    `${size + 4} TS2339: Property 'zz' does not exist on type 'number'.`,
  ]);
});

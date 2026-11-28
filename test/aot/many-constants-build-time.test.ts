// Runs alone: it judges by the processor seconds of builds.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { reads } from "./harness/reads";
import { testOneByOne as test } from "./supported";

const isSlowBuild = isDebug || isASAN;

async function check(name: string, text: string, others: Record<string, string> = {}) {
  using dir = tempDir("aot-many-constants", { [name]: text, ...others });
  await using checked = Bun.spawn({
    cmd: [bunExe(), "check", "--aot", `./${name}`],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([checked.stdout.text(), checked.stderr.text(), checked.exited]);
  const seconds = Number(checked.resourceUsage()!.cpuTime.user) / 1e6;
  return { output: stdout + stderr, exitCode, seconds };
}

async function processorSecondsOfCheck(name: string, text: string) {
  const { output, exitCode, seconds } = await check(name, text);
  expect({ output: exitCode ? output : "", exitCode }).toEqual({ output: "", exitCode: 0 });
  return seconds;
}

const rows = (count: number, row: (index: number) => string) =>
  Array.from({ length: count }, (_, index) => row(index)).join("\n");

// Four times the constants take four times as long where the time is linear, and sixteen times as long where it is quadratic.
test("build time is linear in the number of object literals held by constants of one module", async () => {
  const few = isSlowBuild ? 1_000 : 15_000;
  const constants = (count: number) =>
    rows(
      count,
      index => `export const c${index} = { p: ${index} };\nexport function f${index}(): number { return c${index}.p; }`,
    );
  const withFew = await processorSecondsOfCheck("main.ts", constants(few));
  const withMany = await processorSecondsOfCheck("main.ts", constants(4 * few));
  reads("four times the constants", withMany / withFew, 8, "times the processor seconds");
  expect(withMany / withFew).toBeLessThan(8);
});

// For each piece the build read the whole function, the whole loop and every store of the string that the piece goes into.
test("build time is linear in the number of pieces that are appended to one string", async () => {
  const few = isSlowBuild ? 1_000 : 4_000;
  const pieces = (count: number) =>
    `function f(list) {\n  let whole = "";\n  for (const item of list) {\n${rows(
      count,
      index => `let s${index} = ""; s${index} += item; whole += s${index};`,
    )}\n  }\n  return whole;\n}\nconsole.log(f([1]).length);\n`;
  const withFew = await processorSecondsOfCheck("main.js", pieces(few));
  const withMany = await processorSecondsOfCheck("main.js", pieces(4 * few));
  reads("four times the pieces", withMany / withFew, 6, "times the processor seconds");
  expect(withMany / withFew).toBeLessThan(6);
});

// Each function followed all of the names behind its prototype object, and compared each with those before it.
test("build time is not cubic in the number of names of one prototype object", async () => {
  const few = isSlowBuild ? 800 : 2_000;
  const names = (count: number) =>
    `const p0 = { m() { return 1; } };\n${rows(
      count,
      index =>
        `const p${index + 1} = p${index}; function F${index}() { this.x = 1; } F${index}.prototype = p${index + 1};`,
    )}\nconsole.log(new F0().m());\n`;
  const withOne = await processorSecondsOfCheck("main.js", names(1));
  const withFew = await processorSecondsOfCheck("main.js", names(few));
  const withMany = await processorSecondsOfCheck("main.js", names(4 * few));
  const ratio = (withMany - withOne) / (withFew - withOne);
  reads("four times the names", ratio, 7, "times the processor seconds above those of one name");
  expect(ratio).toBeLessThan(7);
});

// The helpers as esbuild writes them.
const helpers = `
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
`;

// Each call of __toCommonJS read every expression of the file.
test("a call that copies an object of getters does not read the rest of the file", async () => {
  const copies = rows(
    isSlowBuild ? 500 : 2_000,
    index => `var x${index} = {}; __export(x${index}, { a: () => a }); var y${index} = __toCommonJS(x${index});`,
  );
  const numbers = Buffer.alloc(isSlowBuild ? 2_000_000 : 4_000_000, "1,").toString();
  const copiesAlone = await processorSecondsOfCheck("main.cjs", `${helpers}${copies}\nvar a = 1;\n`);
  const numbersAlone = await processorSecondsOfCheck("main.cjs", `${helpers}var b = [${numbers}];\n`);
  const both = await processorSecondsOfCheck("main.cjs", `${helpers}${copies}\nvar a = 1, b = [${numbers}];\n`);
  const ratio = both / (copiesAlone + numbersAlone);
  reads("both together", ratio, 1.3, "times the processor seconds of each alone");
  expect(ratio).toBeLessThan(1.3);
});

// The text of the last member would be 2 ** 59 letters long.
test("the members of an enum that name one another twice do not double for ever", async () => {
  const members = rows(59, index => `m${index + 1} = \`\${m${index}}\${m${index}}\`,`);
  const { output, exitCode } = await check("main.ts", `enum E { m0 = "x", ${members} }\nconsole.log(E.m1);\n`);
  expect(output).toContain("TS18033");
  expect(exitCode).toBe(1);
});

test("the member of an enum whose text is a megabyte long has a value, and one that is longer has none", async () => {
  const doublings = (count: number) => {
    const members = rows(count, index => `m${index + 1} = m${index} + m${index},`);
    return check("main.ts", `enum E { m0 = "x", ${members} }\nconsole.log(E.m1);\n`);
  };
  const [atLimit, beyond] = await Promise.all([doublings(20), doublings(21)]);
  expect({ output: atLimit.exitCode ? atLimit.output : "", exitCode: atLimit.exitCode }).toEqual({
    output: "",
    exitCode: 0,
  });
  expect(beyond.output).toContain("TS18033");
  expect(beyond.exitCode).toBe(1);
});

test("a text that is longer than that joins a member in another file, and does not double there", async () => {
  const text = Buffer.alloc(1_500_000, "t").toString();
  const lines = rows(1_500, () => ` + "${text.slice(0, 1_000)}"`);
  const others = {
    "again.ts": 'import { LOGO as L } from "./logo";\nexport const LOGO = L;\n',
    "logo.ts": `const V = "1";\nexport const LOGO = "${text}", LINES = "" ${lines};\nexport const PARTS = \`${text.slice(0, 800_000)}\${V}${text.slice(0, 800_000)}\`;\nexport const enum M { a = LOGO }\n`,
  };
  const imports = 'import { LOGO as B } from "./again";\nimport { LINES, M, PARTS } from "./logo";\n';
  const [joined, doubled] = await Promise.all([
    check(
      "main.ts",
      `${imports}const enum I { a = "data:" + B, b = \`data:\${B}\`, c = "data:" + M.a, d = LINES + "x", e = PARTS + "x" }\nconsole.log(I.a.length, I.b.length, I.c.length);\n`,
      others,
    ),
    check("main.ts", `${imports}enum I { a = B, b = a + a }\nconsole.log(I.b);\n`, others),
  ]);
  expect({ output: joined.exitCode ? joined.output : "", exitCode: joined.exitCode }).toEqual({
    output: "",
    exitCode: 0,
  });
  expect(doubled.output).toContain("TS18033");
  expect(doubled.exitCode).toBe(1);
});

test("a literal is joined twice in its own file, and with a text of another", async () => {
  const [short, long] = [Buffer.alloc(600_000, "s").toString(), Buffer.alloc(1_500_000, "l").toString()];
  const { output, exitCode } = await check(
    "main.ts",
    `import { A } from "./a";\nconst X = "${short}", B = "${long}";\nenum I { a = X + X, b = A + B }\nconsole.log(I.a.length, I.b.length);\n`,
    { "a.ts": `export const A = "${short}";\n` },
  );
  expect({ output: exitCode ? output : "", exitCode }).toEqual({ output: "", exitCode: 0 });
});

// The constants of two files name one another in turn, and each adds its part.
test("a text that goes from file to file does not grow for ever", async () => {
  const build = (part: string) => {
    const side = (of: number) =>
      `${of ? `import { ${Array.from({ length: 12 }, (_, i) => `c${2 * i}`)} } from "./main";` : `import { ${Array.from({ length: 12 }, (_, i) => `c${2 * i + 1}`)} } from "./other";`}\nconst P = "${part}";\n${rows(
        12,
        index => `export const c${2 * index + of} = ${2 * index + of ? `c${2 * index + of - 1} + ` : ""}P;`,
      )}\n${of ? "export enum E { last = c23 }" : 'import { E } from "./other";\nconsole.log(E.last);'}\n`;
    return check("main.ts", side(0), { "other.ts": side(1) });
  };
  const [short, long] = await Promise.all([build("0123456789"), build(Buffer.alloc(1_000_000, "p").toString())]);
  expect({ output: short.exitCode ? short.output : "", exitCode: short.exitCode }).toEqual({ output: "", exitCode: 0 });
  expect(long.output).toContain("TS18033");
  expect(long.exitCode).toBe(1);
});

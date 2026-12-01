// A program with a direct eval in sight has its functions looked through for those that evaluate, and each was compared with the body of every file that
// the run begins at: functions x test files, on one thread.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, tempDir } from "harness";
import "./analysis-scaling/measure-check";
import { without } from "./harness/capabilities";
import { test } from "./supported";

const upTo = (count: number, line: (index: number) => string) =>
  Array.from({ length: count }, (_, index) => line(index));
const functionsOfFile = 100;

function writeTestFile(file: number) {
  const names = upTo(functionsOfFile, index => `f${file}_${index}`);
  return [
    `import { expect, test } from "bun:test";`,
    ...(file ? [] : [`import evaluates from "../evaluates.cjs";`]),
    ...names.map((name, index) => `function ${name}(x) { return x + ${index}; }`),
    `const all = [${names.join(", ")}];`,
    `test("it runs", () => { expect(all.length).toBe(${functionsOfFile}); ${file ? "" : `expect(evaluates.run("2")).toBe(3); `}});`,
    "",
  ].join("\n");
}

async function millionsOutsideLoops(files: number) {
  using dir = tempDir("aot-many-test-files", {
    "package.json": `{ "name": "p", "type": "module" }\n`,
    "evaluates.cjs": "exports.run = function (text) { var own = 1; return eval(text) + own; };\n",
    ...Object.fromEntries(Array.from({ length: files }, (_, file) => [`files/a${file}.test.js`, writeTestFile(file)])),
  });
  await using child = Bun.spawn({
    cmd: [bunExe(), "test", "--aot", "files"],
    cwd: String(dir),
    env: { ...bunEnv, BUN_JSC_logAOTPhaseTimes: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [stdout, stderr, exitCode] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
  const step =
    /^AOT phase times: facts \| the flow beside the look at bodies and the sets declared for families \|.* outside loops ([0-9.]+) M/m;
  const counted = step.exec(stderr)?.[1];
  expect({
    counted,
    passed: stderr.includes(` ${files} pass`),
    exitCode,
    stdout,
    stderr: counted ? "" : stderr,
  }).toEqual({
    counted: expect.any(String),
    passed: true,
    exitCode: 0,
    stdout: expect.any(String),
    stderr: "",
  });
  return Number(counted);
}

test.skipIf(!isLinux || isDebug || isASAN || !!without("a counter of instructions"))(
  "twice as many test files of a hundred functions take about twice the instructions",
  async () => {
    const few = await millionsOutsideLoops(300);
    const many = await millionsOutsideLoops(600);
    console.error(`SCALING: 300 files: ${few} M instructions | 600: ${many} M | ${(many / few).toFixed(2)} times`);
    expect(many / few).toBeLessThan(2.1);
  },
  240_000,
);

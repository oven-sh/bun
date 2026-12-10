// Runs alone: it judges by the processor time of loops that take milliseconds.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./measures";

// Each program times its own loop, and the least of several runs is taken. The larger one does four times as much over four times as many modules or sites,
// so a walk over all of them at each step costs about four times as much a step.
const factor = 4;
const runs = 5;
// Windows counts processor time in steps of 15.6 ms.
const microseconds = isWindows
  ? "performance.now() * 1000"
  : "(({ user, system }) => user + system)(process.cpuUsage())";

const programs: Record<string, { size: number; files: (size: number) => Record<string, string> }> = {
  // require() inside a load asks whether the graph it loads leads back to a CommonJS file that runs.
  "a nested require() of a graph that was already searched": {
    size: 1_200,
    files: size => {
      const numbers = Array.from({ length: size }, (_, k) => k);
      const files: Record<string, string> = {
        "entry.cjs": `console.log(require("./outer.mjs").line);\n`,
        "outer.mjs": `import requires from "./requires.cjs";\nexport const line = requires.line;\n`,
        "requires.cjs": `let sum = 0;\nconst before = ${microseconds};\n${numbers.map(k => `sum += require("./root${k}.mjs").v;\n`).join("")}exports.line = sum + " " + (${microseconds} - before);\n`,
        "wide.mjs": `${numbers.map(k => `import "./leaf${k}.mjs";\n`).join("")}export const one = 1;\n`,
      };
      for (const k of numbers) {
        files[`leaf${k}.mjs`] = `export const l = ${k};\n`;
        files[`root${k}.mjs`] = `import { one } from "./wide.mjs";\nexport const v = one;\n`;
      }
      return files;
    },
  },
  // The rows of a function's handlers stand one behind the other, each as a distance from the one in front.
  "the first throw at each of a function's handlers, rising": { size: 1_600, files: size => throws(size, "k") },
  "the first throw at each of a function's handlers, falling": {
    size: 1_600,
    files: size => throws(size, `${size - 1} - k`),
  },
};

function throws(size: number, site: string) {
  const cases = Array.from({ length: size }, (_, k) => `    case ${k}: try { fails(k); } catch { caught++; } break;\n`);
  return {
    "entry.cjs": `let caught = 0;
function fails(k) { throw k; }
function all(k) {
  switch (k) {
${cases.join("")}  }
}
const before = ${microseconds};
for (let k = 0; k < ${size}; k++) all(${site});
console.log(caught + " " + (${microseconds} - before));
`,
  };
}

async function measured(files: Record<string, string>, size: number) {
  using dir = tempDir("aot-cost", files);
  const executable = join(String(dir), "compiled");
  const build = await run(
    [bunExe(), "build", "--no-install", "--compile", "--aot", "--production", "./entry.cjs", "--outfile", executable],
    String(dir),
    bunEnv,
  );
  expect({ exitCode: build.exitCode, stderr: build.exitCode ? build.stderr : "" }).toEqual({ exitCode: 0, stderr: "" });
  let least = Infinity;
  for (let turn = 0; turn < runs; turn++) {
    const { stdout, exitCode } = await run([executable], String(dir), bunEnv);
    const [answer, microseconds] = stdout.trim().split(" ").map(Number);
    expect({ answer, exitCode }).toEqual({ answer: size, exitCode: 0 });
    least = Math.min(least, microseconds);
  }
  return least / size;
}

test.each(Object.keys(programs))("%s costs as much in a larger program", async name => {
  const { size, files } = programs[name];
  const small = await measured(files(size), size);
  const large = await measured(files(factor * size), factor * size);
  expect(small).toBeGreaterThan(0);
  expect(large).toBeLessThanOrEqual(2 * small);
});

import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

// `new Worker(`./${name}.js`)` compiles every file that fits. Any of them may have nothing to do with the Worker, so one that is
// not a program stops no build: the build warns, and the Worker that starts from it fails.
const env = { ...bunEnv, NO_COLOR: "1" };
const job = `require("node:worker_threads").parentPort.postMessage("job");\n`;
const broken = "let x = = 2;\n";
const start = (path: string, before = "") => `const { Worker } = require("node:worker_threads");
${before}const name = process.argv[2];
const worker = new Worker(${path});
worker.on("message", data => console.log("SEEN", data)).on("error", () => console.log("SEEN error"));\n`;
const anyJob = "`./jobs/${name}.js`";
const jobs = { "jobs/job.js": job, "jobs/broken.js": broken };
const syntaxError = "Expression expected";

const cases: Record<string, { files: Record<string, string>; builds?: false }> = {
  "a file that fits the path": { files: { "main.js": start(anyJob), ...jobs } },
  "a URL": { files: { "main.js": start("new URL(`./jobs/${name}.js`, import.meta.url)"), ...jobs } },
  "a file that one of them imports": {
    files: {
      "main.js": start(anyJob),
      "jobs/job.js": job,
      "jobs/broken.js": `import "../lib.js";\n`,
      "lib.js": broken,
    },
  },
  "the file is also written in full": {
    files: { "main.js": start(anyJob, `if (!process.argv) new Worker("./jobs/broken.js");\n`), ...jobs },
    builds: false,
  },
  "the program also imports the file": {
    files: { "main.js": start(anyJob, `if (!process.argv) require("./jobs/broken.js");\n`), ...jobs },
    builds: false,
  },
};

test.concurrent.each(Object.entries(cases))("%s", async (_, { files, builds = true }) => {
  using folder = tempDir("aot-worker-beside-a-broken-file", files);
  const executable = join(String(folder), isWindows ? "program.exe" : "program");
  const command = [bunExe(), "build", "--compile", "--aot", "main.js", "--outfile", executable];
  const built = await run(command, String(folder), env);
  expect(built.stderr).toContain(syntaxError);
  expect(built.exitCode, built.stderr).toBe(builds ? 0 : 1);
  if (!builds) return;
  expect(built.stderr).not.toContain("error:");
  const runs = await Promise.all(["job", "broken"].map(name => run([executable, name], String(folder), env)));
  expect(runs.map(it => it.stdout)).toEqual(["SEEN job\n", "SEEN error\n"]);
});

test.concurrent("a file with a type error", async () => {
  using folder = tempDir("aot-worker-beside-a-type-error", {
    "main.js": start("`./jobs/${name}.ts`"),
    "jobs/job.ts": `import { parentPort } from "node:worker_threads";\nconst text: number = "text";\nparentPort?.postMessage(text);\n`,
  });
  const executable = join(String(folder), isWindows ? "program.exe" : "program");
  const command = [bunExe(), "build", "--compile", "--aot", "main.js", "--outfile", executable];
  const built = await run(command, String(folder), env);
  expect(built.exitCode, built.stderr).toBe(0);
  expect(built.stderr).toContain("TS2322");
  expect(built.stderr).not.toContain("error:");
  expect((await run([executable, "job"], String(folder), env)).stdout).toBe("SEEN text\n");
});

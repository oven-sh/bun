import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

// An executable only makes a transpiler, with its resolver, when something first needs one.
const files: Record<string, string> = {
  "main.js": `import { writeFileSync } from "node:fs";
import { join } from "node:path";
console.log("SEEN at start | " + process.env.FROM_DOTENV);
writeFileSync("data.json", '{ "value": 42 }');
if (!process.env.FROM_DOTENV) writeFileSync(".env", "FROM_DOTENV=too late\\n");
const path = join(process.cwd(), "data.json");
console.log("SEEN resolved | " + (Bun.resolveSync("./data.json", process.cwd()) === path));
console.log("SEEN data | " + (await import(path)).default.value);
try {
  Bun.resolveSync("no-such-package", process.cwd());
} catch (error) {
  console.log("SEEN missing | " + error.name);
}
await using server = Bun.serve({ port: 0, fetch: () => new Response("from the server") });
console.log("SEEN response | " + (await (await fetch(server.url)).text()));
const worker = new Worker(new URL("./worker.js", import.meta.url).href);
console.log("SEEN worker | " + (await new Promise(resolve => (worker.onmessage = event => resolve(event.data)))));
worker.terminate();
console.log("SEEN at the end | " + process.env.FROM_DOTENV);
`,
  "worker.js": `postMessage("from the worker, " + process.env.FROM_DOTENV);\n`,
};

const seenIn = (stdout: string) => stdout.split("\n").filter(line => line.startsWith("SEEN "));

test("an executable resolves, loads, serves and starts workers without a transpiler made at start", async () => {
  using dir = tempDir("aot-transpiler-at-first-need", files);
  using cwd = tempDir("aot-transpiler-at-first-need-cwd", {});
  const executable = join(String(dir), isWindows ? "main.exe" : "main");
  const built = await run(
    [bunExe(), "compile", "--compile-autoload-dotenv", "--outfile", executable, "main.js", "worker.js"],
    String(dir),
    bunEnv,
  );
  expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });

  const expected = (value: string | undefined) => [
    `SEEN at start | ${value}`,
    "SEEN resolved | true",
    "SEEN data | 42",
    "SEEN missing | ResolveMessage",
    "SEEN response | from the server",
    `SEEN worker | from the worker, ${value}`,
    `SEEN at the end | ${value}`,
  ];
  const seen = async () => {
    const ran = await run([executable], String(cwd), bunEnv);
    return { seen: seenIn(ran.stdout), exitCode: ran.exitCode };
  };
  expect(await seen()).toEqual({ seen: expected(undefined), exitCode: 0 });
  writeFileSync(join(String(cwd), ".env"), "FROM_DOTENV=in time\n");
  expect(await seen()).toEqual({ seen: expected("in time"), exitCode: 0 });
}, 120_000);

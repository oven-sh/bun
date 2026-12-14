import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

// Gives what the compiler has printed.
async function compareWithInterpreter(source: string, ...flags: string[]) {
  using dir = tempDir("threads-compiled-native-results", { "main.mjs": source, "words.txt": "one two" });
  const executable = join(String(dir), "main.exe");
  const built = await run(String(dir), bunExe(), "compile", ...flags, "main.mjs", "--outfile", executable);
  expect(built).toMatchObject({ exitCode: 0 });
  const interpreted = await run(String(dir), bunExe(), "--useJSThreads", "main.mjs");
  expect(interpreted).toMatchObject({ stderr: "", exitCode: 0 });
  expect(await run(String(dir), executable)).toEqual(interpreted);
  return built.stdout + built.stderr;
}

const imports = `import fs, { readFileSync } from "node:fs"; import { createRequire, syncBuiltinESMExports } from "node:module";`;

test.concurrent.each(["readFileSync", "fs.readFileSync"])(
  "the text that %s() gives is not shared",
  async read => {
    const report = await compareWithInterpreter(
      `import fs, { readFileSync } from "node:fs";
    const measure = words => words[0].length + words[1].charCodeAt(0);
    const words = ${read}("words.txt", "latin1").split(" ");
    console.log(new Thread(() => measure(words)).join());`,
      "--aot-testing=AnalyzeSharing",
      "--explain=sharing",
    );
    expect(report).not.toContain("main.mjs:2:");
  },
  120_000,
);

test.concurrent.each([
  ["by a store", `fs.readFileSync = fake;`, "fs.readFileSync"],
  ["under a computed key", `fs[["readFileSync"][process.argv.length - 2]] = fake;`, "fs.readFileSync"],
  ["by a definition", `Object.defineProperty(fs, "readFileSync", { get: () => fake });`, "fs.readFileSync"],
  ["by Object.assign()", `Object.assign(fs, { readFileSync: fake });`, "fs.readFileSync"],
  ["by Atomics", `Atomics.exchange(fs, "readFileSync", fake);`, "fs.readFileSync"],
  ["on another thread", `new Thread(() => void (fs.readFileSync = fake)).join();`, "fs.readFileSync"],
  ["by way of require()", `createRequire(import.meta.url)("node:fs").readFileSync = fake;`, "fs.readFileSync"],
  ["by way of process", `process.getBuiltinModule("fs").readFileSync = fake;`, "fs.readFileSync"],
  [
    "by evaluated code",
    `Function("fs", "fake", "fs.readFileSync = fake" + " ".repeat(process.argv.length))(fs, fake);`,
    "fs.readFileSync",
  ],
  ["for its importers", `fs.readFileSync = fake; syncBuiltinESMExports();`, "readFileSync"],
])(
  "what readFileSync() gives is followed if it is replaced %s",
  async (_, patch, read) => {
    await compareWithInterpreter(
      `${imports}
    const list = [], fake = () => list;
    ${patch}
    const result = ${read}("words.txt", "latin1");
    function fill() {
      for (let i = 0; i < 1000 && typeof result === "object"; i++) result.push(i);
    }
    for (const thread of [new Thread(fill), new Thread(fill)]) thread.join();
    console.log(result.length);`,
      "--aot-testing=CheckSharingAtRunTime",
    );
  },
  120_000,
);

test.concurrent.each([
  [["--aot-testing=AnalyzeSharing"]],
  [["--aot-testing=ShareEverything"]],
  [["--aot-testing=CheckSharingAtRunTime"]],
])(
  "a result is returned field by field in front of a shared store to it, with %j",
  async flags => {
    await compareWithInterpreter(
      `function make(text) { let match = null, n = 0; for (const c of text) { match = { c, prev: match }; n++; } return { n, match }; }
      function tree(text) {
        const result = text.length > 5 ? make(text + "q") : make(text);
        for (let i = 0; i < text.length; i++) { result.n += i; globalThis.hook?.(); }
        if (result.match === null) return result;
        let item = result.match;
        const host = (result.match = { list: [] });
        for (; item !== null; item = item.prev) host.list.push(item.c);
        return result;
      }
      function show(text) { let result = tree(text); if (!result.match) result = tree(text + "z"); return result.n + ":" + result.match.list; }
      const text = process.argv[2] ?? "ab";
      globalThis.api = { tree, show };
      console.log(show(""), tree(text).n + make(text).n, new Thread(() => show(text) + globalThis.api.tree("a").n++).join());`,
      ...flags,
    );
  },
  120_000,
);

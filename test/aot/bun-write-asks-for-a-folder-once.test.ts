import { expect } from "bun:test";
import { bunEnv, bunExe, libcAccessCalls, tempDir } from "harness";
import { existsSync, renameSync } from "node:fs";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

// `Bun.write()` makes the folder of its file where the disk lacks it. For a file or a folder that the executable holds the program
// is refused instead: EROFS. So the check in front of the write asks the disk for the folder: once, and only for a path that the
// compiled program may answer for. Where `libcAccessCalls` shows the calls, each test counts them between two calls of its own.
const shown = libcAccessCalls.available;
const between = (stderr: string, elsewhere: string) =>
  libcAccessCalls.between(stderr, join(elsewhere, "begin"), join(elsewhere, "end"));
const counted = (elsewhere: string, ...asked: string[]) =>
  shown ? [join(elsewhere, "begin"), ...asked, join(elsewhere, "end")] : [];

test("Bun.write() of a string asks for the folder of an embedded file once, and Bun.write() alone is refused where that folder is gone", async () => {
  using dir = tempDir("aot-write-asks-for-a-folder-once", {
    "app/main.mjs": `import { start } from "store"; await start();`,
    "app/node_modules/store/package.json": `{ "name": "store", "version": "1.0.0", "exports": "./index.cjs" }`,
    "app/node_modules/store/index.cjs": `const fs = require("node:fs"), path = require("node:path");
const at = name => path.join(__dirname, "data", name), elsewhere = name => path.join(process.argv[2], name);
const say = async (name, write) => {
  let said = "done";
  try { await write(); } catch (error) { said = error.code; }
  console.log(name, said);
};
exports.start = async () => {
  if (process.argv[3] === "away") {
    await say("Bun.write()", () => Bun.write(at("a.txt"), "x"));
    await say("of a Blob", () => Bun.write(at("a.txt"), new Blob(["x"])));
    await say("onto a folder", () => Bun.write(at("below"), "x"));
    await say("writeFileSync", () => fs.writeFileSync(at("a.txt"), "x"));
    await say("appendFileSync", () => fs.appendFileSync(at("a.txt"), "x"));
    await say("promises.writeFile", () => fs.promises.writeFile(at("a.txt"), "x"));
    console.log(fs.readFileSync(at("a.txt"), "utf8"), fs.readFileSync(at("below/d.txt"), "utf8"));
    return;
  }
  const files = [elsewhere("file.txt"), at("new.txt"), at("a.txt")];
  fs.existsSync(elsewhere("begin"));
  for (const file of files) await Bun.write(file, "x");
  fs.existsSync(elsewhere("end"));
  // The program removes a folder of its own. The executable holds the file in it no more, so Bun.write() makes the folder again.
  fs.rmSync(at("below"), { recursive: true });
  files.push(at("below/d.txt"));
  await Bun.write(files[3], "x");
  console.log(files.map(file => fs.readFileSync(file, "utf8")).join(" "));
};
`,
    "app/node_modules/store/data/a.txt": "a",
    "app/node_modules/store/data/below/d.txt": "d",
    "elsewhere/seed.txt": "",
  });
  const [app, elsewhere, outfile] = ["app", "elsewhere", "built.exe"].map(name => join(String(dir), name));
  const built = await run([bunExe(), "build", "--compile", "--aot", "./main.mjs", "--outfile", outfile], app);
  expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({
    stderr: "",
    exitCode: 0,
  });
  // Beside the sources the disk has the folder of the embedded file. The executable does not answer for the two files in front of it.
  const env = { ...(shown ? await libcAccessCalls.env() : bunEnv), BUN_JSC_crashIfInterpreterIsUsed: "1" };
  const beside = await run([outfile, elsewhere], String(dir), env);
  expect({ asked: between(beside.stderr, elsewhere), stdout: beside.stdout, exitCode: beside.exitCode }).toEqual({
    asked: counted(elsewhere, join(app, "node_modules/store/data")),
    stdout: "x x x x\n",
    exitCode: 0,
  });
  renameSync(app, join(String(dir), "moved-away"));
  // Only Bun.write() would make the folder, so the other calls fail as on any disk without it.
  const away = await run([outfile, elsewhere, "away"], String(dir), {
    ...bunEnv,
    BUN_JSC_crashIfInterpreterIsUsed: "1",
  });
  expect(away).toEqual({
    stdout: `Bun.write() EROFS
of a Blob EROFS
onto a folder EROFS
writeFileSync ENOENT
appendFileSync ENOENT
promises.writeFile ENOENT
a d
`,
    stderr: "",
    exitCode: 0,
  });
  expect(existsSync(app)).toBe(false);
}, 120_000);

test("in a test run Bun.write() asks once for a folder below the test files, and makes one that is missing there", async () => {
  using dir = tempDir("aot-test-run-writes", {
    "project/package.json": `{ "name": "project", "type": "module" }`,
    "project/a/write.test.js": `import { test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
const elsewhere = name => path.join(process.env.ELSEWHERE, name), here = name => path.join(import.meta.dir, name);
test("writes", async () => {
  const files = [elsewhere("file.txt"), here("file.txt")];
  fs.existsSync(elsewhere("begin"));
  for (const file of files) await Bun.write(file, "x");
  fs.existsSync(elsewhere("end"));
  files.push(here("made/file.txt"));
  await Bun.write(files[2], "x");
  console.log("says|", files.map(file => fs.readFileSync(file, "utf8")).join(" "));
});
`,
    // The run answers for every path below the folder that holds both test files.
    "project/b/other.test.js": `import { test } from "bun:test";
test("is there", () => {});
`,
    "elsewhere/seed.txt": "",
  });
  const [project, elsewhere] = ["project", "elsewhere"].map(name => join(String(dir), name));
  const env = { ...(shown ? await libcAccessCalls.env() : bunEnv), ELSEWHERE: elsewhere };
  const ran = await run([bunExe(), "test", "--aot"], project, env);
  expect({
    asked: between(ran.stderr, elsewhere),
    says: ran.stdout.split(/\r?\n/).filter(line => line.startsWith("says|")),
    exitCode: ran.exitCode,
  }).toEqual({
    asked: counted(elsewhere, join(project, "a")),
    says: ["says| x x x"],
    exitCode: 0,
  });
}, 120_000);

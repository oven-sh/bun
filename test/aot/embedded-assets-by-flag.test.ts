import { expect } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, tempDir } from "harness";
import { existsSync, mkdirSync, renameSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll } from "./harness/default-timeout";
import { bothWays, bothWaysIn, run } from "./harness/embedded-files";
import { describe, test } from "./supported";

// The build is what costs, so five builds have most of the cases: `casesOfOneBuild`. A case builds alone, with `bothWays` or
// `compiledIn`, where it asks what one build decides for its whole program: the root, the entry point, a flag, all that the build
// warns of, or what the executable finds on the disk.

const onlyCompiledCode = { ...bunEnv, BUN_JSC_crashIfInterpreterIsUsed: "1" };

/** `bun build --compile --aot` in `folder`, which is `app` or lies below it. All of `app` is moved away behind the build. */
async function buildIn(dir: string, folder: string, entryPoint: string, ...flags: string[]) {
  const outfile = join(dir, "built.exe");
  const cmd = [bunExe(), "build", "--compile", "--aot", entryPoint, ...flags, "--outfile", outfile];
  const built = await run(join(dir, folder), cmd);
  expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
  renameSync(join(dir, "app"), join(dir, "moved-away"));
  return built;
}

/** As `bothWaysIn`, but plain Bun is not started: for a build whose case holds nothing against it. */
async function compiledIn(dir: string, folder: string, entryPoint: string, ...flags: string[]) {
  const built = await buildIn(dir, folder, entryPoint, ...flags);
  return { built, compiled: await run(dir, ["./built.exe"], onlyCompiledCode) };
}

/** What a build says of assets that share a path in the executable. */
const sharedPaths = (built: { stdout: string; stderr: string }) =>
  (built.stdout + built.stderr)
    .split("\n")
    .filter(line => line.includes("share the path"))
    .map(line => (isWindows ? line.replaceAll("\\", "/") : line));

type Case = {
  /** As for `tempDir`. No two cases of a build name one file. */
  files: Record<string, string | Buffer>;
  /** What follows `--asset`, in this order. No two cases of a build give assets of one base name: an executable finds an asset by that name too. */
  assets: string[];
  /** The statements of the case. Above them the entry point declares `fs`, `path` and `here`, which is its own folder. */
  body: string;
  /** Statements for the top of the entry point. */
  imports?: string;
  /** Makes what `files` cannot say. It is called with `app`, and with the copy of it. */
  prepare?: (app: string) => void;
};

/**
 * The cases of one build. Each is a function of the entry point `main.<kind>` in `folder`, and the first word of the command line
 * says which of them runs. A case brings its files and its assets, and the executable holds those of every case. So each has names of
 * its own, and `add` refuses a case that has not.
 *
 * A case is a process of its own, of plain Bun and then of the executable. `app` is moved away behind the build, so plain Bun
 * runs over a copy of it, in `plain`.
 */
function casesOfOneBuild(name: string, folder: string, kind: "mjs" | "cjs") {
  const cases: Case[] = [];
  const owners = new Map<string, Case>();
  let dir: ReturnType<typeof tempDir> | undefined;
  let built: Promise<Awaited<ReturnType<typeof run>>> | undefined;

  // The folder goes when the cases are over and nothing of the build is under way. A case that passed its time limit goes on, and
  // so may its child in the folder: bun:test ends no child of a test that runs beside others.
  const underWay = new Set<Promise<unknown>>();
  let isOver = false;
  function removeWhenIdle() {
    if (isOver && underWay.size === 0) dir?.[Symbol.dispose]();
  }
  function held<T>(work: Promise<T>) {
    const ended = () => {
      underWay.delete(work);
      removeWhenIdle();
    };
    underWay.add(work);
    work.then(ended, ended);
    return work;
  }
  afterAll(() => {
    isOver = true;
    removeWhenIdle();
  });

  function entryPoint() {
    const modules =
      kind === "mjs"
        ? `import fs from "node:fs";\nimport path from "node:path";\n`
        : `const fs = require("node:fs");\nconst path = require("node:path");\n`;
    const imports = cases.map(it => it.imports ?? "").join("");
    const functions = cases.map(it => `  async () => {\n${it.body}  },\n`).join("");
    return `${modules}${imports}const here = ${kind === "mjs" ? "import.meta.dirname" : "__dirname"};
const cases = [
${functions}];
${kind === "mjs" ? "await " : ""}cases[process.argv[2]]?.();
`;
  }

  function sources() {
    if (dir) return String(dir);
    const files = Object.assign({ [`${folder}/main.${kind}`]: entryPoint() }, ...cases.map(it => it.files));
    const both = Object.entries(files).flatMap(([path, text]) => [
      [path, text],
      [`plain/${path}`, text],
    ]);
    dir = tempDir(name, Object.fromEntries(both));
    for (const copy of [".", "plain"]) for (const it of cases) it.prepare?.(join(String(dir), copy, "app"));
    return String(dir);
  }

  /**
   * When this answers, the executable has started once, without the number of a case: it does nothing then.
   * macOS looks at a new executable at its first start, and the cases start this one beside one another.
   */
  async function build() {
    const flags = cases.flatMap(it => it.assets.flatMap(asset => ["--asset", asset]));
    const { built, compiled } = await compiledIn(sources(), folder, `./main.${kind}`, ...flags);
    expect(compiled).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    return built;
  }
  /** The cases that wait for one build fail together. A build that wrote no executable left `app`: the next case that asks builds again. */
  const whenBuilt = () =>
    (built ??= held(build()).catch(error => {
      if (existsSync(join(sources(), "app"))) built = undefined;
      throw error;
    }));

  /** `isRun`: false on a platform that skips the case. The build has nothing of it there. */
  function add(it: Case, isRun = true) {
    if (dir) throw new Error(`the files of ${name} are written already`);
    if (!isRun) return () => Promise.reject(new Error(`${name} has not got this case`));
    const baseNames = it.assets.map(asset => `an asset named ${asset.replace(/\/+$/, "").split("/").at(-1)}`);
    for (const owned of [...Object.keys(it.files), ...baseNames]) {
      if (owners.has(owned) && owners.get(owned) !== it) throw new Error(`two cases of ${name} have ${owned}`);
      owners.set(owned, it);
    }
    const id = String(cases.push(it) - 1);
    async function bothWaysOf(words: string[]) {
      const root = sources();
      const inCopy = held(run(join(root, "plain", folder), [bunExe(), "run", `./main.${kind}`, id, ...words]));
      const [plain, built] = await Promise.all([inCopy, whenBuilt()]);
      const compiled = await run(root, ["./built.exe", id, ...words], onlyCompiledCode);
      return { plain, built, compiled };
    }
    /** `words` follow the number of the case on the command line. */
    return (...words: string[]) => held(bothWaysOf(words));
  }

  return { add };
}

describe.concurrent("--asset", () => {
  // Assets below the working directory, which the program reads by `__dirname`.
  const inside = casesOfOneBuild("aot-assets-in-app", "app", "cjs");
  // Assets from outside the root, which is the folder of the entry point. Each kind of entry point has a build of these cases.
  const kinds = ["mjs", "cjs"] as const;
  const outside = {
    mjs: casesOfOneBuild("aot-outside-assets-mjs", "app/server", "mjs"),
    cjs: casesOfOneBuild("aot-outside-assets-cjs", "app/server", "cjs"),
  };
  const ofBothKinds = (it: (kind: (typeof kinds)[number]) => Case) => ({
    mjs: outside.mjs.add(it("mjs")),
    cjs: outside.cjs.add(it("cjs")),
  });
  // One asset from outside the root, at its own path and at its base name. An ES module reads it.
  const paths = casesOfOneBuild("aot-outside-asset-paths", "app/server", "mjs");
  // Folders from outside the root that have one base name. An ES module reads them.
  const names = casesOfOneBuild("aot-outside-asset-names", "app/server", "mjs");

  test("a folder is as new as the newest file in it, and above the entry point it has no time", async () => {
    using dir = tempDir("aot-times-of-embedded-folders", {
      "app/src/main.cjs": `const fs = require("node:fs");
const { basename, join } = require("node:path");
for (const path of ["data", "data/deep", "data/old.txt", "data/deep/new.txt", "other", "..", "../shared", "../shared/deep", "../shared/deep/one.txt"]) {
  const found = fs.statSync(join(__dirname, path));
  fs.accessSync(join(__dirname, path));
  const listed = path === ".." ? "-" : found.isDirectory() ? fs.readdirSync(join(__dirname, path)).sort().join() : fs.readFileSync(join(__dirname, path), "utf8");
  console.log(path, found.mtimeMs, fs.existsSync(join(__dirname, path)), basename(fs.realpathSync(join(__dirname, path))) === basename(join(__dirname, path)), listed);
}
`,
      "app/src/data/old.txt": "old",
      "app/src/data/deep/new.txt": "new",
      "app/src/other/one.txt": "other",
      "app/shared/deep/one.txt": "one",
    });
    const times = {
      "src/data/old.txt": 1_000_000,
      "src/data/deep/new.txt": 2_000_000,
      "src/other/one.txt": 1_500_000,
      "shared/deep/one.txt": 1_700_000,
      "src/data/deep": 500_000,
      "src/data": 3_000_000,
      "src/other": 4_000_000,
      "shared/deep": 5_000_000,
      "shared": 6_000_000,
      "": 7_000_000,
    };
    for (const [path, time] of Object.entries(times)) utimesSync(join(String(dir), "app", path), time, time);
    const flags = ["data", "other/one.txt", "../shared/deep/one.txt"].flatMap(path => ["--asset", path]);
    // Under plain Bun a folder has the time of the disk: only the executable is asked.
    const { compiled } = await compiledIn(String(dir), "app/src", "./main.cjs", ...flags);
    expect(compiled).toEqual({
      stdout: `data 2000000000 true true deep,old.txt
data/deep 2000000000 true true new.txt
data/old.txt 1000000000 true true old
data/deep/new.txt 2000000000 true true new
other 1500000000 true true one.txt
.. 0 true true -
../shared 0 true true deep
../shared/deep 0 true true one.txt
../shared/deep/one.txt 0 true true one
`,
      stderr: "",
      exitCode: 0,
    });
  }, 120_000);

  const inAFolderOfAFolder = inside.add({
    files: { "app/outer/inner/note.txt": "a note", "app/deep/down/leaf.txt": "one file" },
    assets: ["./outer/inner", "deep/down/leaf.txt"],
    body: `for (const name of ["outer/inner/note.txt", "inner/note.txt", "outer/other.txt"]) console.log(name, fs.existsSync(path.join(__dirname, name)));
console.log(fs.readdirSync(path.join(__dirname, "outer")).join(), fs.readFileSync(path.join(__dirname, "outer", "inner", "note.txt"), "utf8"), fs.readFileSync(path.join(__dirname, "deep", "down", "leaf.txt"), "utf8"));
`,
  });
  test("an asset in a folder of a folder keeps its path", async () => {
    const { plain, compiled } = await inAFolderOfAFolder();
    expect(plain).toEqual({
      stdout: "outer/inner/note.txt true\ninner/note.txt false\nouter/other.txt false\ninner a note one file\n",
      stderr: "",
      exitCode: 0,
    });
    expect(compiled).toEqual(plain);
  }, 120_000);

  const opened = inside.add(
    {
      files: { "app/data/note.txt": "a note", "app/data/deep/empty.txt": "", "app/one.txt": "one file" },
      assets: ["data", "one.txt"],
      body: `const { join } = path;
const at = path => join(__dirname, path);
const same = (a, b) => [a.dev === b.dev, a.ino === b.ino, a.mode === b.mode, a.mtimeNs === b.mtimeNs, a.nlink === b.nlink, a.isFile() === b.isFile()].join();
const { O_RDONLY, O_DIRECTORY, O_NOFOLLOW } = fs.constants;
const big = { bigint: true };
const said = read => { try { return String(read()); } catch (error) { return error.code; } };
for (const [path, flags] of [["data/note.txt", O_RDONLY | O_NOFOLLOW], ["one.txt", O_RDONLY], ["data/deep/empty.txt", O_RDONLY], ["data", O_RDONLY | O_DIRECTORY], ["data/deep", O_RDONLY]]) {
  const before = fs.lstatSync(at(path), big);
  const fd = fs.openSync(at(path), flags);
  const opened = fs.fstatSync(fd, big);
  fs.closeSync(fd);
  console.log(path, same(before, opened), same(opened, fs.lstatSync(at(path), big)), before.dev > 0n, before.ino > 0n, before.nlink > 0n, before.mtimeNs > 0n);
}
console.log(new Set(["data/note.txt", "one.txt", "data/deep/empty.txt", "data", "data/deep"].map(path => fs.lstatSync(at(path)).ino)).size);
console.log(said(() => fs.openSync(at("one.txt"), O_RDONLY | O_DIRECTORY)), said(() => fs.openSync(at("data/nothing"), "r")));
(async () => {
  const handle = await fs.promises.open(at("data/note.txt"));
  console.log(same(await handle.stat(big), await fs.promises.lstat(at("data/note.txt"), big)), await handle.readFile("utf8"));
  await handle.close();
})();
`,
    },
    !isWindows,
  );
  test.skipIf(isWindows)(
    "opened asset matches lstat",
    async () => {
      const { plain, compiled } = await opened();
      const all = "true,true,true,true,true,true";
      const line = (path: string) => `${path} ${all} ${all} true true true true\n`;
      expect(plain).toEqual({
        stdout: `${["data/note.txt", "one.txt", "data/deep/empty.txt", "data", "data/deep"].map(line).join("")}5\nENOTDIR ENOENT\n${all} a note\n`,
        stderr: "",
        exitCode: 0,
      });
      expect(compiled).toEqual(plain);
    },
    120_000,
  );

  const reused = inside.add(
    {
      files: { "app/reused/note.txt": "a note" },
      assets: ["reused"],
      body: `const { join } = path;
const same = (a, b) => a.dev === b.dev && a.ino === b.ino && a.mode === b.mode && a.mtimeMs === b.mtimeMs && a.size === b.size;
const asset = join(__dirname, "reused", "note.txt");
let usedAgain = 0, wrong = 0;
for (let i = 0; i < 40; i++) {
  const path = i % 2 ? asset : join(asset, "..");
  const fd = fs.openSync(path, "r");
  if (!same({ ...fs.fstatSync(fd), size: 0 }, { ...fs.lstatSync(path), size: 0 })) wrong++;
  const held = [];
  do held.push(fs.openSync("/dev/null", "r")); while (held.at(-1) < fd);
  fs.closeSync(fd);
  const real = i % 3 ? process.cwd() : process.execPath;
  const next = fs.openSync(real, "r");
  if (next === fd) usedAgain++;
  if (!same(fs.fstatSync(next), fs.statSync(real))) wrong++;
  for (const each of [next, ...held]) fs.closeSync(each);
}
console.log(usedAgain, wrong);
`,
    },
    isLinux,
  );
  test.skipIf(!isLinux)(
    "reused descriptor reports its file",
    async () => {
      const { plain, compiled } = await reused();
      expect(plain).toEqual({ stdout: "40 0\n", stderr: "", exitCode: 0 });
      expect(compiled).toEqual(plain);
    },
    120_000,
  );

  // Plain Bun changes the file on the disk, in the copy. No other case reads it.
  const changed = inside.add(
    {
      files: { "app/changed/note.txt": "a note" },
      assets: ["changed"],
      body: `const { join } = path;
const asset = join(__dirname, "changed", "note.txt");
const isSameFile = fd => { const [a, b] = [fs.fstatSync(fd), fs.lstatSync(asset)]; return a.dev === b.dev && a.ino === b.ino && a.nlink === b.nlink; };
for (let i = 0; i < 20; i++) {
  const fd = fs.openSync(asset, "r");
  const before = fs.fstatSync(fd);
  fs.futimesSync(fd, 1000 + i, 2000 + i);
  const timed = fs.fstatSync(fd);
  fs.fchmodSync(fd, 0o640);
  const moded = fs.fstatSync(fd);
  console.log(timed.atimeMs, timed.mtimeMs, timed.mode === before.mode, timed.size, (moded.mode & 0o777).toString(8), moded.mtimeMs, isSameFile(fd));
  fs.fchmodSync(fd, before.mode & 0o777);
  fs.closeSync(fd);
}
`,
    },
    !isWindows,
  );
  test.skipIf(isWindows)(
    "descriptor changes show at once",
    async () => {
      const { plain, compiled } = await changed();
      const line = (i: number) => `${(1000 + i) * 1000} ${(2000 + i) * 1000} true 6 640 ${(2000 + i) * 1000} true\n`;
      expect(plain).toEqual({
        stdout: Array.from({ length: 20 }, (_, i) => line(i)).join(""),
        stderr: "",
        exitCode: 0,
      });
      expect(compiled).toEqual(plain);
    },
    120_000,
  );

  const aligned = inside.add({
    files: {
      "app/bytes/a-small.bin": "abc",
      "app/bytes/b-large.bin": Buffer.alloc((1 << 20) + 1, 1),
      "app/bytes/c-large.bin": Buffer.alloc((1 << 20) + 3, 2),
    },
    assets: ["bytes"],
    body: `const { join } = path;
const { ptr } = require("bun:ffi");
const buf = fs.readFileSync(join(__dirname, "bytes", "b-large.bin"));
console.log(fs.readFileSync(join(__dirname, "bytes", "a-small.bin")).length, buf.length, new Uint8Array(buf.buffer, buf.byteOffset).length);
console.log(ptr(buf) % 16);
const words = new Int32Array(buf.buffer, 0, 4);
console.log(Atomics.add(words, 1, 5), words[1]);
const wide = new BigInt64Array(buf.buffer, 0, 2);
console.log(String(Atomics.add(wide, 1, 7n)), String(wide[1]));
buf.fill(9);
const again = fs.readFileSync(join(__dirname, "bytes", "b-large.bin"));
const other = fs.readFileSync(join(__dirname, "bytes", "c-large.bin"));
console.log(again[0], again[again.length - 1], ptr(again) % 16, other[0], other[other.length - 1], other.length, ptr(other) % 16);
`,
  });
  test("the bytes of a large embedded file are aligned as an allocator's", async () => {
    const { plain, compiled } = await aligned();
    expect(plain).toEqual({
      stdout: `3 1048577 1048577\n0\n16843009 16843014\n72340172838076673 72340172838076680\n1 1 0 2 2 1048579 0\n`,
      stderr: "",
      exitCode: 0,
    });
    expect(compiled).toEqual(plain);
  }, 120_000);

  test("an asset is found through folders of which the disk has only some", async () => {
    using dir = tempDir("aot-asset-through-folders-partly-on-disk", {
      "app/main.cjs": `require("./src/deep/lib.cjs");
`,
      "app/src/deep/lib.cjs": `const fs = require("node:fs");
for (const up of ["/../..", "/../../../app"]) {
  const file = __dirname + up + "/shared/config.json";
  console.log(up, fs.existsSync(file), fs.existsSync(file) && JSON.parse(fs.readFileSync(file, "utf8")).limit);
}
console.log(fs.existsSync(__dirname + "/absent/../../../shared/config.json"));
`,
      "app/shared/config.json": `{ "limit": 99 }`,
    });
    const { plain, compiled } = await bothWays(String(dir), "./main.cjs", "--asset", "shared");
    expect(plain).toEqual({
      stdout: `/../.. true 99\n/../../../app true 99\n${isWindows}\n`,
      stderr: "",
      exitCode: 0,
    });
    expect(compiled).toEqual(plain);
    for (const folder of ["app", "app/src", "app/src/deep"]) {
      mkdirSync(join(String(dir), folder));
      const again = await run(String(dir), ["./built.exe"], { ...bunEnv, BUN_JSC_crashIfInterpreterIsUsed: "1" });
      expect({ folder, ...again }).toEqual({ folder, ...plain });
    }
  }, 120_000);

  test.skipIf(isWindows)(
    "an asset is not found past a link on the disk, whose parent is another folder",
    async () => {
      using dir = tempDir("aot-asset-past-a-link-on-disk", {
        "app/main.cjs": `require("./src/deep/lib.cjs");
`,
        "app/src/deep/lib.cjs": `const fs = require("node:fs");
const file = __dirname + "/../../link/../shared/config.json";
console.log(fs.existsSync(file) && JSON.parse(fs.readFileSync(file, "utf8")).limit);
`,
        "app/shared/config.json": `{ "limit": 99 }`,
        "elsewhere/dir/note.txt": "a note",
        "elsewhere/shared/config.json": `{ "limit": 7 }`,
      });
      symlinkSync("../elsewhere/dir", join(String(dir), "app/link"));
      const { plain, compiled } = await bothWays(String(dir), "./main.cjs", "--asset", "shared");
      expect(plain).toEqual({ stdout: "7\n", stderr: "", exitCode: 0 });
      // Where the disk has nothing, the executable has no folder `link` for the path to go through.
      expect(compiled).toEqual({ stdout: "false\n", stderr: "", exitCode: 0 });
      mkdirSync(join(String(dir), "app/src"), { recursive: true });
      symlinkSync("../elsewhere/dir", join(String(dir), "app/link"));
      // The disk cannot follow the path, which runs through a folder of the executable alone. The asset is another file than the one that is asked for.
      const again = await run(String(dir), ["./built.exe"], { ...bunEnv, BUN_JSC_crashIfInterpreterIsUsed: "1" });
      expect(again).toEqual({ stdout: "false\n", stderr: "", exitCode: 0 });
    },
    120_000,
  );

  const besideTheEntryPoint = inside.add({
    files: { "app/public/index.html": "<p>a page</p>", "app/data.json": "{}" },
    assets: ["./public", "./data.json"],
    body: `console.log(path.basename(__dirname), fs.readFileSync(path.join(__dirname, "public", "index.html"), "utf8"), fs.readFileSync(path.join(__dirname, "data.json"), "utf8"));
`,
  });
  test("an asset beside the entry point leaves the entry point at the root", async () => {
    const { plain, compiled } = await besideTheEntryPoint();
    expect(plain).toEqual({ stdout: "app <p>a page</p> {}\n", stderr: "", exitCode: 0 });
    // `__dirname` is the folder of the build, as with `bun build --compile`. That folder is gone, and the executable answers for what it holds of it.
    expect(compiled).toEqual(plain);
  }, 120_000);

  test("an asset beside the folder of the entry point is beside it in the executable", async () => {
    using dir = tempDir("aot-asset-beside-the-entry-point", {
      "app/dist/server/entry.mjs": `import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { name } from "./chunks/part.mjs";
const here = path.dirname(fileURLToPath(import.meta.url));
console.log(path.basename(here), name, import.meta.dir === here, path.basename(process.argv[1]), Bun.main === fileURLToPath(import.meta.url));
console.log(fs.readFileSync(path.join(here, "..", "client", "index.html"), "utf8"), fs.readdirSync(path.join(here, "..")).sort().join());
`,
      "app/dist/server/chunks/part.mjs": `export const name = "a part";\n`,
      "app/dist/client/index.html": "<p>a page</p>",
    });
    const { plain, compiled } = await bothWays(String(dir), "./dist/server/entry.mjs", "--asset", "dist/client");
    expect(plain).toEqual({
      stdout: "server a part true entry.mjs true\n<p>a page</p> client,server\n",
      stderr: "",
      exitCode: 0,
    });
    expect(compiled).toEqual(plain);
  }, 120_000);

  test("the folder of the entry point itself is an asset", async () => {
    using dir = tempDir("aot-asset-holds-the-entry-point", {
      "app/server/start.cjs": `const fs = require("node:fs");
const path = require("node:path");
console.log(path.basename(__dirname), fs.readFileSync(__filename, "utf8").split("\\n")[0], fs.readFileSync(path.join(__dirname, "note.txt"), "utf8"), fs.readdirSync(__dirname).sort().join());
`,
      "app/server/note.txt": "a note",
    });
    const { plain, compiled } = await bothWays(String(dir), "./server/start.cjs", "--asset", "server");
    expect(plain).toEqual({
      stdout: `server const fs = require("node:fs"); a note note.txt,start.cjs\n`,
      stderr: "",
      exitCode: 0,
    });
    expect(compiled).toEqual(plain);
  }, 120_000);

  test("only an asset at the top has to differ from the name of the executable", async () => {
    using dir = tempDir("aot-asset-named-like-the-executable", {
      "app/main.cjs": `console.log(require("node:fs").readFileSync(require("node:path").join(__dirname, "outer", "built.exe", "note.txt"), "utf8"));\n`,
      "app/outer/built.exe/note.txt": "a note",
      "app/built.exe/note.txt": "another",
    });
    const refused = await run(join(String(dir), "app"), [
      bunExe(),
      "build",
      "--compile",
      "--aot",
      "./main.cjs",
      "--asset",
      "./built.exe",
      "--outfile",
      "../built.exe",
    ]);
    expect({
      stderr: refused.stderr.split("\n").filter(line => line.startsWith("error")),
      exitCode: refused.exitCode,
    }).toEqual({
      stderr: [`error: asset "./built.exe" would embed at the same path as the entry point; use a different outfile`],
      exitCode: 1,
    });
    const { plain, compiled } = await bothWays(String(dir), "./main.cjs", "--asset", "./outer/built.exe");
    expect(plain).toEqual({ stdout: "a note\n", stderr: "", exitCode: 0 });
    expect(compiled).toEqual(plain);
  }, 120_000);

  test("--root decides what the paths start from", async () => {
    using dir = tempDir("aot-asset-under-a-written-root", {
      "app/packages/site/main.cjs": `const fs = require("node:fs");
const path = require("node:path");
console.log(path.basename(__dirname), path.basename(path.dirname(__dirname)), fs.readFileSync(path.join(__dirname, "..", "..", "shared", "data", "note.txt"), "utf8"));
`,
      "app/shared/data/note.txt": "a note",
    });
    const { plain, compiled } = await bothWays(
      String(dir),
      "./packages/site/main.cjs",
      "--root",
      ".",
      "--asset",
      "shared/data",
    );
    expect(plain).toEqual({ stdout: "site packages a note\n", stderr: "", exitCode: 0 });
    expect(compiled).toEqual(plain);
  }, 120_000);

  test("an asset from outside of the working directory lies beside the entry point by its name", async () => {
    using dir = tempDir("aot-asset-from-elsewhere", {
      "app/main.cjs": `const fs = require("node:fs");
const path = require("node:path");
console.log(fs.existsSync(path.join(__dirname, "..", "elsewhere", "note.txt")), fs.existsSync(path.join(__dirname, "elsewhere", "note.txt")));
`,
      "elsewhere/note.txt": "a note",
    });
    const { plain, compiled } = await bothWays(String(dir), "./main.cjs", "--asset", "../elsewhere");
    expect(plain).toEqual({ stdout: "true false\n", stderr: "", exitCode: 0 });
    // The first is the file on disk, beside the folder of the build, which `__dirname` names. The second is the one in the executable.
    expect(compiled).toEqual({ ...plain, stdout: "true true\n" });
  }, 120_000);

  const byBaseName = ofBothKinds(() => ({
    files: { "app/lib/data.txt": "the text", "app/elsewhere/sub/note.txt": "a note" },
    assets: ["../lib/data.txt", "../elsewhere"],
    body: `const at = (...names) => fs.existsSync(path.join(here, ...names));
console.log(at("data.txt"), at("elsewhere"), at("elsewhere", "sub", "note.txt"), at("sub"), at("note.txt"));
if (at("elsewhere")) console.log(fs.readdirSync(path.join(here, "elsewhere")).join(), fs.readFileSync(path.join(here, "elsewhere", "sub", "note.txt"), "utf8"));
`,
  }));
  test.each(kinds)(
    "an outside asset is also found by its base name from main.%s",
    async kind => {
      const { plain, compiled } = await byBaseName[kind]();
      expect(plain).toEqual({ stdout: "false false false false false\n", stderr: "", exitCode: 0 });
      expect(compiled).toEqual({ ...plain, stdout: "true true true false false\nsub a note\n" });
    },
    120_000,
  );

  const mounted = ofBothKinds(kind => ({
    files: {
      "app/mounted.txt": "the text",
      [`app/server/unused.${kind === "mjs" ? "cjs" : "mjs"}`]: "// No module imports this file.\n",
    },
    assets: ["../mounted.txt"],
    body: `const tidy = it => it.replaceAll("\\\\", "/");
console.log(fs.readdirSync(here).sort().join(), fs.readFileSync(path.join(here, "..", "mounted.txt"), "utf8"));
console.log("embedded", Bun.embeddedFiles.map(it => tidy(it.name)).filter(it => !it.startsWith("main")).sort().join());
console.log("glob", [...new Bun.Glob("**/*.txt").scanSync({ cwd: here })].map(tidy).sort().join());
console.log("globSync", fs.globSync("**/*.txt", { cwd: here }).map(tidy).sort().join());
`,
  }));
  test.each(kinds)(
    "an outside asset is mounted outside the root of main.%s",
    async kind => {
      const { plain, compiled } = await mounted[kind]();
      // Under plain Bun the root has what lies in it on the disk: the entry point, a file that is no part of the program, and the two
      // folders that cases of this build lay below it.
      const unused = `unused.${kind === "mjs" ? "cjs" : "mjs"}`;
      const onDisk = "held/folder/in.txt,pub/in.txt,pub/same.txt";
      expect(plain).toEqual({
        stdout: `held,main.${kind},pub,${unused} the text\nembedded \nglob ${onDisk}\nglobSync ${onDisk}\n`,
        stderr: "",
        exitCode: 0,
      });
      // In the executable it has what the program holds of that, and one name for each asset from outside, of every case.
      const root = ["alone", "both", "data.txt", "elsewhere", "held", `main.${kind}`, "mounted.txt", "page.txt", "pub"];
      // And these are all the assets. One that the name at the root does not lead to is named by its own path.
      const embedded = [
        ["_.._/one/held/file/in.txt", "_.._/one/held/folder", "_.._/one/pub/same.txt"],
        ["alone/a.txt", "alone/deep/c.txt", "both/a.txt", "both/b.txt", "both/deep/c.txt"],
        ["data.txt", "elsewhere/sub/note.txt"],
        [`held/code.${kind}`, "held/file", "held/folder/in.txt", "held/only.txt"],
        ["mounted.txt", "page.txt", "pub/deep/far.txt", "pub/in.txt", "pub/out.txt", "pub/same.txt"],
      ].flat();
      // A pattern that starts at the root finds each of them that a name at the root leads to.
      const found = embedded.filter(it => it.endsWith(".txt") && !it.startsWith("_.._/"));
      expect(compiled).toEqual({
        ...plain,
        stdout: `${root} the text\nembedded ${embedded}\nglob ${found}\nglobSync ${found}\n`,
      });
    },
    120_000,
  );

  const shareABaseName = names.add({
    files: { "app/one/pub/a.txt": "a", "app/two/pub/b.txt": "b" },
    assets: ["../one/pub", "../two/pub"],
    body: `const at = (...names) => fs.existsSync(path.join(import.meta.dirname, ...names));
console.log(at("..", "one", "pub", "a.txt"), at("..", "two", "pub", "b.txt"), at("pub", "a.txt"), at("pub", "b.txt"), at("pub", "c.txt"));
`,
  });
  test("outside folders may share a base name", async () => {
    const { plain, compiled } = await shareABaseName();
    expect(plain).toEqual({ stdout: "true true false false false\n", stderr: "", exitCode: 0 });
    expect(compiled).toEqual({ ...plain, stdout: "true true true true false\n" });
  }, 120_000);

  const listed = names.add({
    files: {
      "app/one/listed/a.txt": "a",
      "app/one/listed/deep/c.txt": "c",
      "app/two/listed/b.txt": "b",
      "app/two/listed/deep/d.txt": "d",
    },
    assets: ["../one/listed", "../two/listed"],
    body: `const attempt = run => {
  try {
    return run().sort().join();
  } catch (error) {
    return error.code;
  }
};
const at = (...names) => path.join(import.meta.dirname, ...names);
for (const folder of [at("listed"), at("listed", "deep"), at("..", "one", "listed"), at("..", "two", "listed")]) {
  console.log(attempt(() => fs.readdirSync(folder)));
}
console.log(attempt(() => (fs.existsSync(at("listed")) ? [...new Bun.Glob("*.txt").scanSync({ cwd: at("listed") })] : [])));
`,
  });
  test("a shared base name lists every folder", async () => {
    const { plain, built, compiled } = await listed();
    // The build warns of other cases: "a file name in two folders of one base name is warned of" has all that it says. None of it is of these folders.
    expect(sharedPaths(built).filter(line => line.includes(`"listed/`))).toEqual([]);
    const byOwnPlace = "a.txt,deep\nb.txt,deep\n";
    expect(plain).toEqual({ stdout: `ENOENT\nENOENT\n${byOwnPlace}\n`, stderr: "", exitCode: 0 });
    expect(compiled).toEqual({
      ...plain,
      stdout: `a.txt,b.txt,deep\nc.txt,d.txt\n${byOwnPlace}a.txt,b.txt\n`,
    });
  }, 120_000);

  const warnedOf = names.add({
    files: {
      "app/one/warned/same.txt": "of-one",
      "app/two/warned/same.txt": "of-two",
      "app/two/warned/only.txt": "only-in-two",
    },
    assets: ["../one/warned", "../two/warned"],
    body: `const read = (...names) => {
  try {
    return fs.readFileSync(path.join(import.meta.dirname, ...names), "utf8");
  } catch (error) {
    return error.code;
  }
};
console.log(read("..", "one", "warned", "same.txt"), read("..", "two", "warned", "same.txt"), read("..", "two", "warned", "only.txt"));
console.log(read("warned", "same.txt"), read("warned", "only.txt"));
`,
  });
  test("a file name in two folders of one base name is warned of", async () => {
    const { plain, built, compiled } = await warnedOf();
    // Of the cases of this build, this one and those of `behindAnEarlierEntry` put one path into two folders. The build warns of nothing else.
    expect(sharedPaths(built).sort()).toEqual(
      [
        `warn: assets "../one/warned/same.txt" and "../two/warned/same.txt" share the path "warned/same.txt" in the executable. That path reads "../one/warned/same.txt". Each asset is also at its own path`,
        ...behindAnEarlierEntry.map(row => row.warning),
      ].sort(),
    );
    expect(plain).toEqual({ stdout: "of-one of-two only-in-two\nENOENT ENOENT\n", stderr: "", exitCode: 0 });
    expect(compiled).toEqual({ stdout: "of-one of-two only-in-two\nof-one only-in-two\n", stderr: "", exitCode: 0 });
  }, 120_000);

  test("an asset that import.meta cannot reach is warned of", async () => {
    const say = `const say = (label, at) => {
  try {
    console.log(label, fs.readFileSync(at, "utf8"));
  } catch (error) {
    console.log(label, error.code);
  }
};`;
    const head = `import fs from "node:fs";\nimport path from "node:path";\n${say}`;
    using dir = tempDir("aot-asset-out-of-reach", {
      "app/middle/server/main.mjs": `${head}
import "./sub/below.mjs";
import "./build-path.mjs";
import "./own-dirname.mjs";
import "../beside/above.mjs";
import { createRequire } from "node:module";
say("entry", path.join(import.meta.dirname, "..", "..", "far", "a.txt"));
say("one folder up", path.join(import.meta.dirname, "..", "near", "b.txt"));
createRequire(import.meta.url)("./common.cjs");
`,
      "app/middle/server/sub/below.mjs": `${head}
say("below the root", path.join(import.meta.dirname, "..", "..", "..", "far", "a.txt"));
`,
      "app/middle/server/build-path.mjs": `${head}
say("__dirname", path.join(__dirname, "..", "..", "far", "a.txt"));
`,
      "app/middle/server/own-dirname.mjs": `${head}
import { fileURLToPath } from "node:url";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
say("a __dirname of its own", path.join(__dirname, "..", "..", "far", "a.txt"));
`,
      "app/middle/beside/above.mjs": `${head}
say("above the root", path.join(import.meta.dirname, "..", "..", "far", "a.txt"));
`,
      "app/middle/server/common.cjs": `const fs = require("node:fs"), path = require("node:path");
${say}
say("CommonJS", path.join(__dirname, "..", "..", "far", "a.txt"));
`,
      "app/far/a.txt": "far",
      "app/middle/near/b.txt": "near",
    });
    const flags = ["--asset", "../../far", "--asset", "../near"];
    const { plain, built, compiled } = await bothWaysIn(String(dir), "app/middle/server", "./main.mjs", ...flags);
    const imported = ["below the root", "__dirname", "a __dirname of its own", "above the root"];
    const order = [...imported, "entry", "one folder up", "CommonJS"];
    const text = (label: string) => (label === "one folder up" ? "near" : "far");
    expect(plain).toEqual({
      stdout: order.map(label => `${label} ${text(label)}\n`).join(""),
      stderr: "",
      exitCode: 0,
    });
    const isOutOfReach = (label: string) => ["entry", "below the root", "a __dirname of its own"].includes(label);
    expect(compiled).toEqual({
      stdout: order.map(label => `${label} ${isOutOfReach(label) ? "ENOENT" : text(label)}\n`).join(""),
      stderr: "",
      exitCode: 0,
    });
    const output = (built.stdout + built.stderr).replaceAll("\\", "/");
    expect({ warnings: output.split("TS100087").length - 1, others: output.split("TS100098").length - 1 }).toEqual({
      warnings: 3,
      others: 0,
    });
    // Each warning names the read of a module that is out of reach: the file, and what it reads.
    const outOfReach = (built: { stdout: string; stderr: string }) =>
      [
        ...(built.stdout + built.stderr)
          .replaceAll("\\", "/")
          .matchAll(
            /TS100087: This reads "([^"]+)", which is in the executable, but this path doesn't reach it[^\n]*\r?\n\s+at [^\n]*\/([^\n/]+):\d+:\d+/g,
          ),
      ]
        .map(it => `${it[2]} reads ${it[1]}`)
        .sort();
    expect(outOfReach(built)).toEqual(
      ["below.mjs", "main.mjs", "own-dirname.mjs"].map(file => `${file} reads ../../far/a.txt`),
    );

    renameSync(join(String(dir), "moved-away"), join(String(dir), "app"));
    // Plain Bun has run these files above.
    const obfuscated = await compiledIn(String(dir), "app/middle/server", "./main.mjs", ...flags, "--obfuscate");
    const isHidden = (label: string) => isOutOfReach(label) || ["__dirname", "CommonJS"].includes(label);
    expect(obfuscated.compiled).toEqual({
      stdout: order.map(label => `${label} ${isHidden(label) ? "ENOENT" : text(label)}\n`).join(""),
      stderr: "",
      exitCode: 0,
    });
    expect((obfuscated.built.stdout + obfuscated.built.stderr).split("TS100087").length - 1).toBe(5);
    expect(outOfReach(obfuscated.built)).toEqual(
      ["below.mjs", "build-path.mjs", "common.cjs", "main.mjs", "own-dirname.mjs"].map(
        file => `${file} reads ../../far/a.txt`,
      ),
    );
  }, 120_000);

  test.skipIf(isWindows)(
    "the written path decides whether import.meta reaches an asset",
    async () => {
      using dir = tempDir("aot-asset-reach-through-links", {
        "app/middle/server/main.mjs": `import fs from "node:fs";
import path from "node:path";
const say = (label, ask) => {
  try {
    console.log(label, String(ask()));
  } catch (error) {
    console.log(label, error.code);
  }
};
say("a link one up", () => fs.readFileSync(path.join(import.meta.dirname, "..", "near-link", "a.txt"), "utf8"));
say("a link two up", () => fs.readFileSync(path.join(import.meta.dirname, "..", "..", "far-link", "b.txt"), "utf8"));
say("a folder two up", () => fs.existsSync(path.join(import.meta.dirname, "..", "..", "far")));
say("its listing", () => fs.readdirSync(path.join(import.meta.dirname, "..", "..", "far")));
`,
        "app/far/a.txt": "far",
        "app/middle/near/b.txt": "near",
      });
      symlinkSync("../far", join(String(dir), "app/middle/near-link"));
      symlinkSync("middle/near", join(String(dir), "app/far-link"));
      const flags = ["../near-link", "../../far-link", "../../far"].flatMap(asset => ["--asset", asset]);
      const { plain, built, compiled } = await bothWaysIn(String(dir), "app/middle/server", "./main.mjs", ...flags);
      expect(plain).toEqual({
        stdout: "a link one up far\na link two up near\na folder two up true\nits listing a.txt\n",
        stderr: "",
        exitCode: 0,
      });
      expect(compiled).toEqual({
        stdout: "a link one up far\na link two up ENOENT\na folder two up false\nits listing ENOENT\n",
        stderr: "",
        exitCode: 0,
      });
      const output = built.stdout + built.stderr;
      const warned = [...output.matchAll(/TS100087: This reads "([^"]+)"/g)].map(it => it[1]).sort();
      expect(warned).toEqual(["../../far", "../../far", "../../far-link/b.txt"]);
    },
    120_000,
  );

  test.skipIf(isWindows)(
    "a read through a link inside an asset folder is warned of",
    async () => {
      const files = {
        "app/middle/server/main.mjs": `import fs from "node:fs";
import path from "node:path";
const here = import.meta.dirname;
const say = (label, read) => {
  try {
    console.log(label, read());
  } catch (error) {
    console.log(label, error.code);
  }
};
say("through a folder link", () => fs.readFileSync(path.join(here, "..", "box", "inner", "a.txt"), "utf8"));
say("through a file link", () => fs.readFileSync(path.join(here, "..", "box", "file-link.txt"), "utf8"));
say("beside them", () => fs.readFileSync(path.join(here, "..", "box", "own.txt"), "utf8"));
say("below the root", () => fs.readFileSync(path.join(here, "held", "inner", "a.txt"), "utf8"));
`,
        "app/far/a.txt": "far",
        "app/middle/box/own.txt": "own",
        "app/middle/server/held/own.txt": "own",
      };
      const links = (dir: string) => {
        symlinkSync("../../far", join(dir, "app/middle/box/inner"));
        symlinkSync("../../far/a.txt", join(dir, "app/middle/box/file-link.txt"));
        symlinkSync("../../../far", join(dir, "app/middle/server/held/inner"));
      };
      const asked = "through a folder link far\nthrough a file link far\nbeside them own\nbelow the root far\n";
      const given = ["--asset", "../box", "--asset", "held"];
      let advised: string[];
      {
        using dir = tempDir("aot-links-inside-assets", files);
        links(String(dir));
        const { plain, built, compiled } = await bothWaysIn(String(dir), "app/middle/server", "./main.mjs", ...given);
        expect(plain).toEqual({ stdout: asked, stderr: "", exitCode: 0 });
        expect(compiled).toEqual({
          stdout: "through a folder link ENOENT\nthrough a file link ENOENT\nbeside them own\nbelow the root ENOENT\n",
          stderr: "",
          exitCode: 0,
        });
        const warnings = /(TS\d+): This reads "([^"]+)"[^\n]*? Embed it with --asset (\S+)/g;
        const found = [...(built.stdout + built.stderr).matchAll(warnings)];
        expect(found.map(it => `${it[1]} ${it[2]} > ${it[3]}`).sort()).toEqual([
          "TS100165 ../box/file-link.txt > ../box/file-link.txt",
          "TS100165 ../box/inner/a.txt > ../box/inner",
          "TS100165 held/inner/a.txt > held/inner",
        ]);
        advised = found.map(it => it[3]);
      }
      {
        // What the messages advise, word for word. Plain Bun has run these files above.
        using dir = tempDir("aot-links-given-as-assets", files);
        links(String(dir));
        const flags = [...given, ...advised.flatMap(asset => ["--asset", asset])];
        const { built, compiled } = await compiledIn(String(dir), "app/middle/server", "./main.mjs", ...flags);
        expect(compiled).toEqual({ stdout: asked, stderr: "", exitCode: 0 });
        expect((built.stdout + built.stderr).split("\n").filter(line => line.includes("This reads"))).toEqual([]);
      }
    },
    240_000,
  );

  const withoutFiles = paths.add({
    files: {},
    assets: ["../empty"],
    prepare: app => mkdirSync(join(app, "empty")),
    body: `console.log(fs.readdirSync(import.meta.dirname).sort().join(), fs.existsSync(path.join(import.meta.dirname, "empty")));
`,
  });
  test("an outside folder without files gets no name in the root", async () => {
    const { plain, compiled } = await withoutFiles();
    // Under plain Bun the root has the entry point and what two cases of this build lay below it.
    expect(plain).toEqual({ stdout: "main.mjs,note.txt,sub false\n", stderr: "", exitCode: 0 });
    // In the executable it also has one name for each asset from outside that has a file, of every case.
    expect(compiled).toEqual({
      ...plain,
      stdout: "above.txt,data.txt,elsewhere,found.txt,main.mjs,note.txt,sub false\n",
    });
  }, 120_000);

  const sharesWithOutside = ofBothKinds(() => ({
    files: {
      "app/server/pub/in.txt": "in",
      "app/server/pub/same.txt": "own",
      "app/one/pub/out.txt": "out",
      "app/one/pub/same.txt": "outside",
      "app/one/pub/deep/far.txt": "far",
    },
    assets: ["../one/pub", "pub"],
    body: `const read = (...names) => {
  try {
    return fs.readFileSync(path.join(here, ...names), "utf8");
  } catch (error) {
    return error.code;
  }
};
const tidy = it => it.replaceAll("\\\\", "/");
console.log("own place", read("pub", "in.txt"), read("pub", "same.txt"), read("..", "one", "pub", "out.txt"), read("..", "one", "pub", "same.txt"));
console.log("base name", read("pub", "out.txt"), read("pub", "deep", "far.txt"), read("pub", "absent.txt"));
console.log("outside", fs.readdirSync(path.join(here, "..", "one", "pub")).sort().join());
console.log("listed", fs.readdirSync(path.join(here, "pub")).sort().join());
console.log("below", fs.readdirSync(path.join(here, "pub"), { recursive: true }).map(tidy).sort().join());
console.log("glob", [...new Bun.Glob("pub/**/*.txt").scanSync({ cwd: here })].map(tidy).sort().join());
console.log("embedded", Bun.embeddedFiles.map(it => tidy(it.name)).filter(it => /(^|\\/)pub\\//.test(it)).sort().join());
`,
  }));
  test.each(kinds)(
    "in %s a folder below the root shares its base name with one outside",
    async kind => {
      const { plain, built, compiled } = await sharesWithOutside[kind]();
      // No other case of this build puts one path into two folders.
      expect(sharedPaths(built)).toEqual([
        `warn: assets "pub/same.txt" and "../one/pub/same.txt" share the path "pub/same.txt" in the executable. That path reads "pub/same.txt". Each asset is also at its own path`,
      ]);
      const ownPlace = "own place in own out outside";
      const outside = "outside deep,out.txt,same.txt";
      expect(plain).toEqual({
        stdout: `${ownPlace}
base name ENOENT ENOENT ENOENT
${outside}
listed in.txt,same.txt
below in.txt,same.txt
glob pub/in.txt,pub/same.txt
embedded 
`,
        stderr: "",
        exitCode: 0,
      });
      expect(compiled).toEqual({
        stdout: `${ownPlace}
base name out far ENOENT
${outside}
listed deep,in.txt,out.txt,same.txt
below deep,deep/far.txt,in.txt,out.txt,same.txt
glob pub/deep/far.txt,pub/in.txt,pub/out.txt,pub/same.txt
embedded _.._/one/pub/same.txt,pub/deep/far.txt,pub/in.txt,pub/out.txt,pub/same.txt
`,
        stderr: "",
        exitCode: 0,
      });
    },
    120_000,
  );

  const hidesOutside = ofBothKinds(kind => ({
    files: {
      [`app/server/held/code.${kind}`]: kind === "mjs" ? "export {};\n" : "exports.loaded = true;\n",
      "app/server/held/folder/in.txt": "own in",
      "app/server/held/file": "own file",
      "app/one/held/folder": "outside file",
      "app/one/held/file/in.txt": "outside in",
      "app/one/held/only.txt": "only",
    },
    assets: ["../one/held", "held"],
    imports: kind === "mjs" ? `import "./held/code.mjs";\n` : `require("./held/code.cjs");\n`,
    body: `const say = (label, ask) => {
  try {
    console.log(label, String(ask()));
  } catch (error) {
    console.log(label, error.code);
  }
};
const at = (...names) => path.join(here, ...names);
const tidy = it => it.replaceAll("\\\\", "/");
const open = folder => {
  const opened = fs.opendirSync(folder);
  const first = opened.readSync().name;
  opened.closeSync();
  return first;
};
say("as plain: the own folder is one", () => fs.statSync(at("held", "folder")).isDirectory());
say("as plain: the own folder is read", () => fs.readFileSync(at("held", "folder"), "utf8"));
say("as plain: the own folder is listed", () => fs.readdirSync(at("held", "folder")).join());
say("as plain: the own folder is opened", () => open(at("held", "folder")));
say("as plain: the own file is read", () => fs.readFileSync(at("held", "file"), "utf8"));
say("as plain: below the own file", () => fs.readFileSync(at("held", "file", "in.txt"), "utf8"));
say("as plain: the outside file", () => fs.readFileSync(at("..", "one", "held", "folder"), "utf8"));
say("as plain: the outside folder", () => fs.readFileSync(at("..", "one", "held", "file", "in.txt"), "utf8"));
say("outside alone", () => fs.readFileSync(at("held", "only.txt"), "utf8"));
say("listed", () => fs.readdirSync(at("held")).sort().join());
say("below", () => fs.readdirSync(at("held"), { recursive: true }).map(tidy).sort().join());
`,
  }));
  test.each(kinds)(
    "in %s what the root holds hides an outside entry of its name",
    async kind => {
      const { plain, compiled } = await hidesOutside[kind]();
      const isAsPlain = (line: string) => line.startsWith("as plain: ");
      const asPlain = plain.stdout.split("\n").filter(isAsPlain);
      // Windows may name another code for a name below a file.
      const anyCodeOnWindows = (line: string) =>
        isWindows ? line.replace(/(below the own file) E[A-Z]+$/, "$1 a code") : line;
      expect(asPlain.map(anyCodeOnWindows)).toEqual(
        [
          "the own folder is one true",
          "the own folder is read EISDIR",
          "the own folder is listed in.txt",
          "the own folder is opened in.txt",
          "the own file is read own file",
          "below the own file ENOTDIR",
          "the outside file outside file",
          "the outside folder outside in",
        ].map(line => anyCodeOnWindows(`as plain: ${line}`)),
      );
      const restOf = (ran: typeof plain) => ({
        ...ran,
        stdout: ran.stdout
          .split("\n")
          .filter(line => !isAsPlain(line))
          .join("\n"),
      });
      // Under plain Bun the outside folder lies at its own place alone.
      expect(restOf(plain)).toEqual({
        stdout: `outside alone ENOENT\nlisted code.${kind},file,folder\nbelow code.${kind},file,folder,folder/in.txt\n`,
        stderr: "",
        exitCode: 0,
      });
      // A gap in CommonJS off Windows: a name below a file of the executable fails with ENOENT where `bun run` says ENOTDIR. The day it says ENOTDIR this fails: take the line out.
      const hasGap = kind === "cjs" && !isWindows;
      const expected = asPlain.map(line => (hasGap ? line.replace("own file ENOTDIR", "own file ENOENT") : line));
      expect(compiled.stdout.split("\n").filter(isAsPlain)).toEqual(expected);
      expect(restOf(compiled)).toEqual({
        stdout: `outside alone only
listed code.${kind},file,folder,only.txt
below code.${kind},file,folder,folder/in.txt,only.txt
`,
        stderr: "",
        exitCode: 0,
      });
    },
    120_000,
  );

  const earlierDecides = (
    [
      ["the file", "file-first", ["one", "two"], "file of one", "no file", "only.txt,x", "only.txt,x"],
      ["the folder", "folder-first", ["two", "one"], "EISDIR", "in two", "only.txt,x", "only.txt,x,x/in.txt"],
    ] as const
  ).map(([title, base, order, ...said]) => {
    const ran = names.add({
      files: {
        [`app/one/${base}/x`]: "file of one",
        [`app/one/${base}/only.txt`]: "only",
        [`app/two/${base}/x/in.txt`]: "in two",
      },
      assets: order.map(folder => `../${folder}/${base}`),
      body: `const say = (label, ask) => {
  try {
    console.log(label, String(ask()));
  } catch (error) {
    console.log(label, error.code === "ENOTDIR" || error.code === "ENOENT" ? "no file" : error.code);
  }
};
const at = (...names) => path.join(import.meta.dirname, "${base}", ...names);
say("entry", () => fs.readFileSync(at("x"), "utf8"));
say("below", () => fs.readFileSync(at("x", "in.txt"), "utf8"));
say("is a folder", () => fs.statSync(at("x")).isDirectory());
say("listed", () => fs.readdirSync(at()).sort().join());
say("listed below", () => fs.readdirSync(at(), { recursive: true }).map(it => it.replaceAll("\\\\", "/")).sort().join());
`,
    });
    return [title, ran, ...said] as const;
  });
  test.each(earlierDecides)(
    "of two outside folders the earlier one decides: %s",
    async (_, ran, entry, below, listed, listedBelow) => {
      const { plain, compiled } = await ran();
      // Under plain Bun neither folder lies beside the entry point.
      expect(plain).toEqual({
        stdout: ["entry", "below", "is a folder", "listed", "listed below"].map(label => `${label} no file\n`).join(""),
        stderr: "",
        exitCode: 0,
      });
      expect(compiled).toEqual({
        stdout: `entry ${entry}
below ${below}
is a folder ${entry === "EISDIR"}
listed ${listed}
listed below ${listedBelow}
`,
        stderr: "",
        exitCode: 0,
      });
    },
    120_000,
  );

  const behindAnEarlierEntry = (
    [
      ["a file", "behind-a-file", { "x": "file" }, "x/same.txt", "no file"],
      ["a folder", "behind-a-folder", { "x/in.txt": "in" }, "x", "EISDIR"],
      ["nothing", "behind-nothing", { "other.txt": "other" }, "x", "of one"],
    ] as const
  ).map(([title, base, earlier, shared, read]) => {
    const name = `${base}/${shared}`;
    const reads = read === "of one" ? `"../one/${name}"` : `none of them: "../zero/${base}/x" comes first`;
    const ran = names.add({
      files: {
        ...Object.fromEntries(Object.entries(earlier).map(([path, text]) => [`app/zero/${base}/${path}`, text])),
        [`app/one/${name}`]: "of one",
        [`app/two/${name}`]: "of two",
      },
      assets: ["zero", "one", "two"].map(folder => `../${folder}/${base}`),
      body: `try {
  console.log(fs.readFileSync(path.join(import.meta.dirname, ${JSON.stringify(name)}), "utf8"));
} catch (error) {
  console.log(error.code === "ENOTDIR" || error.code === "ENOENT" ? "no file" : error.code);
}
`,
    });
    const warning = `warn: assets "../one/${name}" and "../two/${name}" share the path "${name}" in the executable. That path reads ${reads}. Each asset is also at its own path`;
    return { title, base, read, ran, warning };
  });
  test.each(behindAnEarlierEntry.map(row => [row.title, row] as const))(
    "the warning on a shared path says what the path reads where %s comes first",
    async (_, { base, read, ran, warning }) => {
      const { plain, built, compiled } = await ran();
      // Under plain Bun no folder lies beside the entry point.
      expect(plain).toEqual({ stdout: "no file\n", stderr: "", exitCode: 0 });
      expect(compiled).toEqual({ stdout: `${read}\n`, stderr: "", exitCode: 0 });
      expect(sharedPaths(built).filter(line => line.includes(`"${base}/`))).toEqual([warning]);
    },
    120_000,
  );

  const namedAtRoot = (
    [
      [
        "a folder",
        ["../lib/alone"],
        "alone/a.txt",
        "../lib",
        ["alone/a.txt", "alone/deep/c.txt"],
        { "app/lib/alone/a.txt": "a", "app/lib/alone/deep/c.txt": "c" },
      ],
      ["a file", ["../lib/page.txt"], "page.txt", "../lib", ["page.txt"], { "app/lib/page.txt": "n" }],
      [
        "two folders",
        ["../lib/both", "../more/both"],
        "both/b.txt",
        "../more",
        ["both/a.txt", "both/b.txt", "both/deep/c.txt"],
        { "app/lib/both/a.txt": "a", "app/lib/both/deep/c.txt": "c", "app/more/both/b.txt": "b" },
      ],
    ] as const
  ).map(([title, assets, file, place, all, files]) => {
    const top = file.split("/")[0];
    const ran = ofBothKinds(() => ({
      files,
      assets: [...assets],
      body: `const tidy = it => it.replaceAll("\\\\", "/");
const isFile = at => {
  try {
    return fs.statSync(at, { throwIfNoEntry: false })?.isFile() ?? null;
  } catch (error) {
    return error.code;
  }
};
const ask = async at => [fs.existsSync(at), isFile(at), await Bun.file(at).exists()];
const spell = names => {
  const file = path.join(here, ...names), folder = path.dirname(file), base = path.basename(file);
  return {
    tidy: file,
    untidy: folder + "/./" + base,
    doubled: folder + "//" + base,
    slash: file + "/",
    separator: file + path.sep,
    backslash: file + "\\\\",
    climbs: file + "/../" + base,
    backslashes: here + "\\\\" + names.join("\\\\"),
    forward: tidy(file),
    lower: file[0].toLowerCase() + file.slice(1),
    upper: file[0].toUpperCase() + file.slice(1),
  };
};
// Of all that the cases of this build have in the executable, what lies at the base name.
const isNamed = it => it === ${JSON.stringify(top)} || it.startsWith(${JSON.stringify(top + "/")});
(async () => {
  const names = ${JSON.stringify(file.split("/"))};
  for (const [way, from] of [["short", []], ["own", ${JSON.stringify(place.split("/"))}]])
    for (const [name, at] of Object.entries(spell([...from, ...names]))) console.log(way, name, JSON.stringify(await ask(at)));
  console.log("embedded", Bun.embeddedFiles.map(it => tidy(it.name)).filter(isNamed).sort().join());
  console.log("root", fs.readdirSync(here).filter(isNamed).sort().join());
  console.log("glob", [...new Bun.Glob("**/*.txt").scanSync({ cwd: here })].map(tidy).filter(isNamed).sort().join());
  console.log("globSync", fs.globSync("**/*.txt", { cwd: here }).map(tidy).filter(isNamed).sort().join());
})();
`,
    }));
    return { title, top, all, ran };
  });
  test.each(namedAtRoot.flatMap(row => kinds.map(kind => [kind, row.title, row] as const)))(
    "in %s the base name of %s from outside answers as a path does",
    async (kind, _, { top, all, ran }) => {
      const { plain, compiled } = await ran[kind]();
      const linesOf = (ran: typeof plain) => ran.stdout.split("\n");
      const rowsOf = (ran: typeof plain, way: string) =>
        linesOf(ran)
          .filter(line => line.startsWith(way + " "))
          .map(line => line.slice(way.length + 1));
      // The platform decides what an untidy spelling names. Under plain Bun the asset lies at its own place alone: what is said of it there, the executable says by either name.
      const asPlain = rowsOf(plain, "own");
      const found = "[true,true,true]";
      const absent = "[false,null,false]";
      const noFolder = '[false,"ENOTDIR",false]';
      const onPosix = {
        tidy: found,
        untidy: found,
        doubled: found,
        slash: noFolder,
        separator: noFolder,
        backslash: absent,
      };
      const alsoOnPosix = { climbs: noFolder, backslashes: absent, forward: found, lower: found, upper: found };
      const said = Object.entries({ ...onPosix, ...alsoOnPosix }).map(([name, answer]) => `${name} ${answer}`);
      expect(isWindows ? asPlain.slice(0, 1) : asPlain).toEqual(isWindows ? said.slice(0, 1) : said);
      const restOf = (ran: typeof plain) => ({
        ...ran,
        stdout: linesOf(ran)
          .filter(line => !/^(short|own) /.test(line))
          .join("\n"),
      });
      // And nothing of it lies beside the entry point there.
      expect(restOf(plain)).toEqual({ stdout: "embedded \nroot \nglob \nglobSync \n", stderr: "", exitCode: 0 });
      // CI cuts the middle out of a long failure, so only the rows that differ are shown, each with both answers.
      const differing = ["short", "own"].flatMap(way => {
        const rows = rowsOf(compiled, way);
        const missing = rows.length === asPlain.length ? [] : [`${way}: ${rows.length} rows of ${asPlain.length}`];
        return [...missing, ...rows.filter((row, at) => row !== asPlain[at]).map(row => `${way} ${row}`)];
      });
      const differingInPlain = asPlain.filter(row => differing.some(it => it.split(" ")[1] === row.split(" ")[0]));
      expect({ executable: differing, plain: differingInPlain }).toEqual({ executable: [], plain: [] });
      expect(restOf(compiled)).toEqual({
        stdout: `embedded ${all.join()}
root ${top}
glob ${all.join()}
globSync ${all.join()}
`,
        stderr: "",
        exitCode: 0,
      });
    },
    120_000,
  );

  const withBackslash = names.add(
    {
      files: { "app/lib/web\\x/a.txt": "a", "app/server/in\\y/b.txt": "b", "app/lib/f\\g.txt": "g" },
      assets: ["../lib/web\\x", "in\\y", "../lib/f\\g.txt"],
      body: `const read = (...names) => {
  try {
    return fs.readFileSync(path.join(import.meta.dirname, ...names), "utf8");
  } catch (error) {
    return error.code;
  }
};
console.log(read("..", "lib", "web\\\\x", "a.txt"), read("in\\\\y", "b.txt"), read("..", "lib", "f\\\\g.txt"));
console.log(read("web\\\\x", "a.txt"), read("f\\\\g.txt"), read("web", "x", "a.txt"), read("in", "y", "b.txt"), read("g.txt"));
console.log(Bun.embeddedFiles.map(it => it.name).filter(it => it.includes("\\\\")).sort().join());
`,
    },
    !isWindows,
  );
  test.skipIf(isWindows)(
    "a backslash in an asset's name stays in it",
    async () => {
      const { plain, compiled } = await withBackslash();
      const byOwnPlace = "a b g\n";
      expect(plain).toEqual({ stdout: `${byOwnPlace}ENOENT ENOENT ENOENT ENOENT ENOENT\n\n`, stderr: "", exitCode: 0 });
      expect(compiled).toEqual({
        stdout: `${byOwnPlace}a g ENOENT ENOENT ENOENT\nf\\g.txt,in\\y/b.txt,web\\x/a.txt\n`,
        stderr: "",
        exitCode: 0,
      });
    },
    120_000,
  );

  // Windows drops `absent/..` from a path before it looks, so plain Bun finds these three there.
  const climbsOutOfNoFolder = ["/absent/../sub/memo.txt", "/../absent/../lib/data.txt", "/sub/memo.txt/../memo.txt"];
  const notFound = isWindows ? [] : climbsOutOfNoFolder;
  const untidy = paths.add({
    files: { "app/server/sub/memo.txt": "a note", "app/lib/data.txt": "the text" },
    assets: ["../lib/data.txt", "sub/memo.txt"],
    body: `const texts = ["/../lib/data.txt", "/../lib/./data.txt", "/../lib//data.txt", "/./sub/memo.txt", "/sub/../sub/memo.txt"];
for (const text of texts) console.log(text, fs.existsSync(import.meta.dirname + text), fs.readFileSync(import.meta.dirname + text, "utf8"));
for (const text of ${JSON.stringify(notFound)}) console.log(text, fs.existsSync(import.meta.dirname + text));
`,
  });
  test("an untidy path finds an embedded file", async () => {
    const { plain, compiled } = await untidy();
    expect(plain).toEqual({
      stdout: `/../lib/data.txt true the text
/../lib/./data.txt true the text
/../lib//data.txt true the text
/./sub/memo.txt true a note
/sub/../sub/memo.txt true a note
${notFound.map(text => text + " false\n").join("")}`,
      stderr: "",
      exitCode: 0,
    });
    expect(compiled).toEqual(plain);
  }, 120_000);

  // Both spellings read one asset. Each is a module above the root, and the second word of the command line says which one loads.
  const spellings = [
    [`"../server/note.txt"`, `"../server"`],
    [`"..", "server", "note.txt"`, `"..", "server"`],
  ];
  const fromAbove = paths.add({
    files: {
      "app/server/note.txt": "a note",
      ...Object.fromEntries(
        spellings.map(([file, folder], row) => [
          `app/loaders/load-${row}.mjs`,
          `import fs from "node:fs";
import path from "node:path";
const here = import.meta.dirname;
export function load() {
  const [file, folder] = [path.join(here, ${file}), path.join(here, ${folder})];
  console.log(fs.existsSync(file), fs.readFileSync(file, "utf8"), fs.existsSync(folder), fs.statSync(folder).isDirectory());
  console.log(fs.existsSync(path.join(here, "../servers/note.txt")), fs.existsSync(path.join(here, "../server/absent.txt")));
}
`,
        ]),
      ),
    },
    assets: ["note.txt"],
    imports: spellings.map((_, row) => `import { load as load${row} } from "../loaders/load-${row}.mjs";\n`).join(""),
    body: `[${spellings.map((_, row) => `load${row}`).join(", ")}][process.argv[3]]();\n`,
  });
  test.each(spellings.map(([file], row) => [file, String(row)]))(
    "a module above the root reads below it by path.join(here, %s)",
    async (_, row) => {
      const { plain, compiled } = await fromAbove(row);
      expect(plain).toEqual({ stdout: "true a note true true\nfalse false\n", stderr: "", exitCode: 0 });
      expect(compiled).toEqual(plain);
    },
    120_000,
  );

  const keepsItsPath = paths.add({
    files: { "app/elsewhere/sub/note.txt": "a note" },
    assets: ["../elsewhere"],
    body: `const folder = path.join(import.meta.dirname, "..", "elsewhere");
console.log(fs.readdirSync(folder).join(), fs.readFileSync(path.join(folder, "sub", "note.txt"), "utf8"));
`,
  });
  test("an outside folder keeps its path", async () => {
    const { plain, compiled } = await keepsItsPath();
    expect(plain).toEqual({ stdout: "sub a note\n", stderr: "", exitCode: 0 });
    expect(compiled).toEqual(plain);
  }, 120_000);

  // The second embeds the source of the compiled module too.
  test.each([[["--asset", "../lib/data.txt", "--asset", "../lib/sub"]], [["--asset", "../lib"]]])(
    "an asset beside an outside module keeps its path %j",
    async flags => {
      using dir = tempDir("aot-asset-beside-outside-module", {
        "app/server/main.mjs": `import "../lib/load.mjs";\n`,
        "app/lib/load.mjs": `import fs from "node:fs";
import path from "node:path";
const here = import.meta.dirname;
console.log(fs.readFileSync(path.join(here, "data.txt"), "utf8"), fs.readFileSync(path.join(here, "sub", "more.txt"), "utf8"));
console.log(fs.existsSync(path.join(here, "sub")), fs.existsSync(path.join(here, "absent.txt")), fs.statSync(path.join(here, "data.txt")).size);
console.log(fs.readdirSync(here).sort().join(), fs.readdirSync(path.join(here, "sub")).join());
`,
        "app/lib/data.txt": "the text",
        "app/lib/sub/more.txt": "more",
      });
      const { plain, compiled } = await bothWaysIn(String(dir), "app/server", "./main.mjs", ...flags);
      expect(plain).toEqual({
        stdout: "the text more\ntrue false 8\ndata.txt,load.mjs,sub more.txt\n",
        stderr: "",
        exitCode: 0,
      });
      expect(compiled).toEqual(plain);
    },
    120_000,
  );

  const aboveTheWorkingDirectory = paths.add({
    files: { "app/above.txt": "the text" },
    assets: ["../above.txt"],
    body: `console.log(fs.readFileSync(path.join(import.meta.dirname, "..", "above.txt"), "utf8"), fs.readFileSync(new URL("../above.txt", import.meta.url), "utf8"), await Bun.file(new URL("../above.txt", import.meta.url)).exists());
`,
  });
  test("an asset above the working directory keeps its path", async () => {
    const { plain, compiled } = await aboveTheWorkingDirectory();
    expect(plain).toEqual({ stdout: "the text the text true\n", stderr: "", exitCode: 0 });
    expect(compiled).toEqual(plain);
  }, 120_000);

  test.skipIf(isWindows)(
    "an asset in a linked package keeps its path",
    async () => {
      using dir = tempDir("aot-asset-in-linked-package", {
        "app/server/main.cjs": `console.log(require("pkg").load());\n`,
        "app/pkg/package.json": `{ "name": "pkg", "main": "index.cjs" }`,
        "app/pkg/index.cjs": `exports.load = () => require("node:fs").readFileSync(require("node:path").join(__dirname, "data.txt"), "utf8");\n`,
        "app/pkg/data.txt": "the text",
      });
      mkdirSync(join(String(dir), "app/server/node_modules"));
      symlinkSync("../../pkg", join(String(dir), "app/server/node_modules/pkg"));
      const { plain, compiled } = await bothWaysIn(
        String(dir),
        "app/server",
        "./main.cjs",
        "--asset",
        "../pkg/data.txt",
      );
      expect(plain).toEqual({ stdout: "the text\n", stderr: "", exitCode: 0 });
      expect(compiled).toEqual(plain);
    },
    120_000,
  );

  const filesOfOneBaseName = names.add({
    files: { "app/one/config.json": "1", "app/two/config.json": "2" },
    assets: ["../one/config.json", "../two/config.json"],
    body: `const read = (...names) => fs.readFileSync(path.join(import.meta.dirname, ...names), "utf8");
console.log(read("..", "one", "config.json"), read("..", "two", "config.json"), fs.existsSync(path.join(import.meta.dirname, "config.json")));
`,
  });
  test("outside assets may share a base name", async () => {
    const { plain, compiled } = await filesOfOneBaseName();
    expect(plain).toEqual({ stdout: "1 2 false\n", stderr: "", exitCode: 0 });
    expect(compiled).toEqual(plain);
  }, 120_000);

  const fileByBaseName = paths.add({
    files: { "app/lib/found.txt": "the text" },
    assets: ["../lib/found.txt"],
    body: `console.log(fs.existsSync(path.join(import.meta.dirname, "found.txt")), Bun.embeddedFiles.map(file => file.name.replaceAll("\\\\", "/")).sort().join());
`,
  });
  test("an outside file is also found by its base name", async () => {
    const { plain, compiled } = await fileByBaseName();
    expect(plain).toEqual({ stdout: "false \n", stderr: "", exitCode: 0 });
    // The executable holds the assets of every case of this build.
    expect(compiled).toEqual({
      ...plain,
      stdout: "true above.txt,data.txt,elsewhere/sub/note.txt,found.txt,note.txt,sub/memo.txt\n",
    });
  }, 120_000);

  // macOS and Windows have no such names.
  test.skipIf(!isLinux).each([[[]], [["--compile-in-place"]]])(
    "an asset whose name is not UTF-8 has U+FFFD in place of each such byte %j",
    async flags => {
      using dir = tempDir("aot-asset-name-is-not-utf-8", {
        "app/main.cjs": `const fs = require("node:fs");
const path = require("node:path");
console.log(fs.readFileSync(path.join(__dirname, "folder\\ufffd", "note.txt"), "utf8"), fs.readFileSync(path.join(__dirname, "file\\ufffd.txt"), "utf8"), fs.readdirSync(__dirname).sort().join());
`,
      });
      const app = join(String(dir), "app");
      const inApp = (before: string, byte: number, behind: string) =>
        Buffer.concat([Buffer.from(join(app, before)), Buffer.from([byte]), Buffer.from(behind)]);
      for (const [byte, text] of [
        [0xff, "a note"],
        [0xfe, "another note"],
      ] as const) {
        mkdirSync(inApp("folder", byte, ""));
        writeFileSync(inApp("folder", byte, "/note.txt"), text);
      }
      writeFileSync(inApp("file", 0xfe, ".txt"), "a file");
      const build = (...assets: string[]) =>
        run(app, [
          "sh",
          "-c",
          `exec "$0" build --compile --aot ./main.cjs "$@" ${assets.map(asset => `--asset "$(printf '${asset}')"`).join(" ")} --outfile ../built.exe`,
          bunExe(),
          ...flags,
        ]);
      const refused = await build("./folder\\377", "./folder\\376");
      expect({
        stderr: refused.stderr.split("\n").filter(line => line.startsWith("error")),
        exitCode: refused.exitCode,
      }).toEqual({
        stderr: [
          expect.stringMatching(/^error: asset .* collides with another embedded file at ".*folder\ufffd\/note\.txt"$/),
        ],
        exitCode: 1,
      });
      const built = await build("./folder\\377", "./file\\376.txt");
      expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({
        stderr: "",
        exitCode: 0,
      });
      renameSync(app, join(String(dir), "moved-away"));
      expect(await run(String(dir), ["./built.exe"], { ...bunEnv, BUN_JSC_crashIfInterpreterIsUsed: "1" })).toEqual({
        stdout: "a note a file file\ufffd.txt,folder\ufffd,main.cjs\n",
        stderr: "",
        exitCode: 0,
      });
    },
    120_000,
  );
});

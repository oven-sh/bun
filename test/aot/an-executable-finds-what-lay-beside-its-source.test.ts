// `__dirname` and `__filename` hold the folder of the build, as with `bun build --compile`. Where that folder is on the machine, a program finds there what `bun build --compile` finds.
// Where it is not, on the machine that the executable is shipped to, what the executable holds answers under those paths: its modules, and what --asset embedded.
import { Database } from "bun:sqlite";
import { expect } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { mkfifo } from "mkfifo";
import { join } from "path";
import { without } from "./harness/capabilities";
import { built, spawned, withoutDebugInformation } from "./harness/commands";
import { afterAll } from "./harness/default-timeout";
import { compileCommand } from "./harness/flags";
// One by one: the cases move and remove one folder that they share.
import { beforeAll, describe, testOneByOne as test } from "./supported";

const program = `const fs = require("node:fs"), path = require("node:path");
const show = async (what, answer) => {
  let value;
  try {
    value = await answer();
  } catch (error) {
    value = "throws " + (error.code ?? error.name);
  }
  console.log(what + ":", value);
};
const page = path.join(__dirname, "public", "index.html");
// With the FIFOs that it is given: every thread of the pool reads one and waits for its writer, so the scan starts after the second process.chdir().
const scanBeforeTheThreadsAreFree = async fifos => {
  const reads = fifos.map(fifo => fs.promises.readFile(fifo));
  const writers = [];
  let scan;
  try {
    const deadline = Date.now() + 30_000;
    for (const fifo of fifos) {
      for (;;) {
        try {
          // ENXIO until a thread of the pool has the FIFO open.
          writers.push(fs.openSync(fifo, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK));
          break;
        } catch (error) {
          if (error.code !== "ENXIO" || Date.now() > deadline) throw error;
          await new Promise(resolve => setImmediate(resolve));
        }
      }
    }
    process.chdir(__dirname);
    scan = Array.fromAsync(new Bun.Glob("*.html").scan({ cwd: "public" }));
    process.chdir(path.join(__dirname, "commands"));
  } finally {
    // A read ends when its FIFO has had a writer.
    const unopened = fifos.slice(writers.length);
    for (const writer of writers) fs.closeSync(writer);
    for (const fifo of unopened) fs.closeSync(fs.openSync(fifo, "w"));
    await Promise.all(reads);
  }
  await show("Bun.Glob, a relative folder and then process.chdir()", async () => (await scan).join());
};
const everything = async () => {
  await show("__dirname", () => path.basename(__dirname));
  await show("__filename", () => path.relative(__dirname, __filename));
  await show("readFileSync", () => fs.readFileSync(page, "utf8").trim());
  await show("promises.readFile", async () => (await fs.promises.readFile(page, "utf8")).trim());
  await show("existsSync", () => [fs.existsSync(page), fs.existsSync(path.dirname(page)), fs.existsSync(__filename)].join());
  await show("statSync", () => [fs.statSync(page).isFile(), fs.statSync(page).size, fs.statSync(path.dirname(page)).isDirectory()].join());
  await show("accessSync", () => fs.accessSync(page, fs.constants.R_OK) ?? "ok");
  await show("readdirSync", () => fs.readdirSync(path.dirname(page)).sort().join());
  await show("readdirSync, recursive", () => fs.readdirSync(path.dirname(page), { recursive: true }).map(name => name.replaceAll("\\\\", "/")).sort().join());
  await show("openSync and readSync", () => {
    const descriptor = fs.openSync(page, "r");
    const bytes = Buffer.alloc(8);
    fs.readSync(descriptor, bytes, 0, 8, 0);
    fs.closeSync(descriptor);
    return bytes.toString();
  });
  await show("createReadStream", () => new Promise((resolve, reject) => {
    let text = "";
    fs.createReadStream(page, "utf8").on("data", part => (text += part)).on("end", () => resolve(text.trim())).on("error", reject);
  }));
  await show("Bun.file", async () => [(await Bun.file(page).text()).trim(), Bun.file(page).size, await Bun.file(page).exists()].join());
  await show("Bun.Glob", () => [...new Bun.Glob("**/*.txt").scanSync({ cwd: path.dirname(page) })].map(name => name.replaceAll("\\\\", "/")).join());
  await show("files of a folder, listed and required", () => fs.readdirSync(path.join(__dirname, "commands")).sort().map(file => require(path.join(__dirname, "commands", file))).join());
  await show("require.resolve, then require", () => require(require.resolve("./commands/a.cjs")));
  await show("createRequire(__filename)", () => require("node:module").createRequire(__filename)("./commands/b.cjs"));
  await show("a Worker", () => new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, "worker.cjs"));
    worker.onmessage = event => resolve(event.data);
    worker.onerror = event => reject(new Error(event.message));
  }));
  await show("a file that nobody embedded", () => fs.readFileSync(path.join(__dirname, "beside", "plain.txt"), "utf8").trim());
  await show("process.chdir(__dirname)", () => (process.chdir(__dirname), fs.readFileSync("public/index.html", "utf8").trim()));
};
process.argv.length > 2 ? scanBeforeTheThreadsAreFree(process.argv.slice(2)) : everything();
`;

// Its entry point lies in bin/, so the commands lie above the folder in which it is built.
const tool = `const fs = require("node:fs"), path = require("node:path");
const folder = path.join(__dirname, "..", "commands");
console.log("existsSync:", [fs.existsSync(folder), fs.existsSync(path.join(folder, "a.cjs")), fs.existsSync(path.join(folder, "none.cjs"))].join());
console.log("statSync:", [fs.statSync(folder).isDirectory(), fs.statSync(path.join(folder, "b.cjs")).isFile()].join());
console.log("listed and required:", fs.readdirSync(folder).sort().map(file => require(path.join(folder, file))).join());
`;

const reader = `const { Database } = require("bun:sqlite"), path = require("node:path");
const [file = "names.db", ...folders] = process.argv.slice(2);
for (const folder of folders) process.chdir(path.resolve(__dirname, folder));
const folder = folders.length > 0 ? path.relative(path.resolve(__dirname, ...folders), __dirname) : __dirname;
try {
  const db = new Database(path.join(folder, "data", file.replace("%00", "\\0")), { readonly: true });
  console.log(db.query("select name from names").get().name);
} catch (error) {
  console.log("throws " + error.code);
}
`;
const writeDatabase = (folder: string, name: string, file = "names.db") => {
  mkdirSync(join(folder, "data"), { recursive: true });
  using db = new Database(join(folder, "data", file));
  if (file === "write-ahead.db") db.run("pragma journal_mode = wal");
  db.run("create table names (name)");
  db.run("insert into names values (?)", [name]);
  if (file === "write-ahead.db") db.run("pragma wal_checkpoint(truncate)");
};

describe("compile/aot/an executable finds what lay beside its source", () => {
  const root = String(tempDir("aot-beside-its-source", {}));
  const source = join(root, "the-folder-of-the-build");
  const away = join(root, "moved-away");
  const elsewhere = join(root, "elsewhere");
  const executable = (name: string) => join(elsewhere, isWindows ? name + ".exe" : name);
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  beforeAll(async () => {
    for (const folder of ["public/sub", "commands", "beside", "bin"])
      mkdirSync(join(source, folder), { recursive: true });
    mkdirSync(elsewhere);
    writeFileSync(join(source, "public", "index.html"), "embedded page\n");
    writeFileSync(join(source, "public", "sub", "deep.txt"), "deep\n");
    writeFileSync(join(source, "beside", "plain.txt"), "not embedded\n");
    writeFileSync(join(source, "commands", "a.cjs"), `module.exports = "command a";\n`);
    writeFileSync(join(source, "commands", "b.cjs"), `module.exports = "command b";\n`);
    writeFileSync(join(source, "worker.cjs"), `postMessage("the worker ran");\n`);
    writeFileSync(join(source, "server.cjs"), program);
    writeFileSync(join(source, "bin", "tool.cjs"), tool);
    writeFileSync(join(source, "reader.cjs"), reader);
    writeDatabase(source, "embedded");
    writeDatabase(source, "embedded too", "write-ahead.db");
    const files = ["./server.cjs", "--asset", "./public"];
    const builds = [
      [bunExe(), ...compileCommand, ...withoutDebugInformation(), ...files, "--outfile", executable("compiled")],
      [bunExe(), "build", "--compile", ...files, "--outfile", executable("bundled")],
      [bunExe(), ...compileCommand, ...withoutDebugInformation(), "./bin/tool.cjs", "--outfile", executable("tool")],
      [
        ...[bunExe(), ...compileCommand, ...withoutDebugInformation(), "./reader.cjs", "--asset", "./data"],
        ...["--outfile", executable("reader")],
      ],
    ];
    for (const build of await Promise.all(builds.map(build => spawned(build, source, bunEnv)))) built(build);
  }, 300_000);

  const linesOf = async (name: string, ...args: string[]) => {
    const run = await spawned([executable(name), ...args], elsewhere, bunEnv);
    expect({ stderr: run.stderr, exitCode: run.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    return run.stdout.trim().split("\n");
  };

  test("where it was built it prints what `bun build --compile` prints", async () => {
    const [compiled, bundled] = await Promise.all([linesOf("compiled"), linesOf("bundled")]);
    expect(compiled).toEqual(bundled);
    expect(compiled).toContain("__dirname: the-folder-of-the-build");
    expect(compiled).toContain("a file that nobody embedded: not embedded");
    expect(compiled.filter(line => line.includes("throws"))).toEqual([]);
  });

  test("where the folder of the build is gone it finds what it holds", async () => {
    const before = await linesOf("compiled");
    renameSync(source, away);
    try {
      const shipped = await linesOf("compiled");
      expect(shipped).toEqual(
        before.map(line =>
          line.startsWith("a file that nobody embedded:") ? "a file that nobody embedded: throws ENOENT" : line,
        ),
      );
    } finally {
      renameSync(away, source);
    }
  });

  // The working directory is on the disk, and "public" below it is in the executable alone. FIFOs need POSIX.
  test.skipIf(isWindows)(
    "a relative folder that it holds is the one of the working directory in which scan() was called",
    async () => {
      const poolThreads = 2;
      const fifos = Array.from({ length: poolThreads }, (_, index) => join(elsewhere, `fifo${index}`));
      for (const fifo of fifos) mkfifo(fifo);
      renameSync(join(source, "public"), join(root, "public-moved-away"));
      try {
        const environment = { ...bunEnv, UV_THREADPOOL_SIZE: String(poolThreads) };
        const run = await spawned([executable("compiled"), ...fifos], elsewhere, environment);
        expect(run).toMatchObject({
          stdout: "Bun.Glob, a relative folder and then process.chdir(): index.html\n",
          stderr: "",
          exitCode: 0,
        });
      } finally {
        renameSync(join(root, "public-moved-away"), join(source, "public"));
        for (const fifo of fifos) rmSync(fifo);
      }
    },
  );

  test("where the folder of the build is gone a tool in bin/ finds the commands beside bin/", async () => {
    const before = await linesOf("tool");
    expect(before).toEqual([
      "existsSync: true,true,false",
      "statSync: true,true",
      "listed and required: command a,command b",
    ]);
    renameSync(source, away);
    try {
      expect(await linesOf("tool")).toEqual(before);
    } finally {
      renameSync(away, source);
    }
  });

  test("where the folder of the build is gone it opens the database that it holds, and one on disk comes first", async () => {
    expect(await linesOf("reader")).toEqual(["embedded"]);
    renameSync(source, away);
    try {
      expect(await linesOf("reader")).toEqual(["embedded"]);
      expect(await linesOf("reader", "write-ahead.db")).toEqual(["embedded too"]);
      writeDatabase(source, "on disk");
      expect(await linesOf("reader")).toEqual(["on disk"]);
    } finally {
      rmSync(source, { recursive: true, force: true });
      renameSync(away, source);
    }
  });

  test.each([".", "data"])(
    "it opens a relative path after process.chdir() to %j below the folder of the build",
    async to => {
      expect(await linesOf("reader", "names.db", to)).toEqual(["embedded"]);
      renameSync(source, away);
      try {
        expect(await linesOf("reader", "names.db", to)).toEqual(["embedded"]);
      } finally {
        renameSync(away, source);
      }
    },
  );

  test("it opens no database by a name that nothing has", async () => {
    for (const [name, code] of [
      ["none.db", "SQLITE_CANTOPEN"],
      ["names.db%00", "ERR_INVALID_ARG_VALUE"],
    ]) {
      expect(await linesOf("reader", name)).toEqual(["throws " + code]);
      expect(await linesOf("reader", name, ".")).toEqual(["throws " + code]);
    }
  });

  test.skipIf(isWindows || !!without("non-root user"))(
    "where the user cannot read the folder of the build it opens the database that it holds",
    async () => {
      chmodSync(source, 0);
      try {
        expect(await linesOf("reader")).toEqual(["embedded"]);
      } finally {
        chmodSync(source, 0o755);
      }
    },
  );

  test.skipIf(isWindows)("where a link on disk leads nowhere it opens the database that it holds", async () => {
    renameSync(source, away);
    try {
      mkdirSync(join(source, "data"), { recursive: true });
      symlinkSync("none.db", join(source, "data", "names.db"));
      expect(await linesOf("reader")).toEqual(["embedded"]);
    } finally {
      rmSync(source, { recursive: true, force: true });
      renameSync(away, source);
    }
  });

  test("it holds the folder of the build, which the program names", () => {
    expect(readFileSync(executable("compiled")).includes("the-folder-of-the-build")).toBe(true);
  });
});

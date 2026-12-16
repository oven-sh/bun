// `--no-compile-runtime` writes the compiled program without Bun, and `bun --aot-program-file` runs that file.
import { afterAll, expect } from "bun:test";
import { bunEnv, bunExe, isArm64, isASAN, isLinux, isWindows, tempDirWithBunTypes as tempDir } from "harness";
import {
  appendFileSync,
  closeSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import "../bundler/compile-trim-features";
import "./hardened";
import { without } from "./harness/capabilities";
import { built, slot, spawned, withoutCoreDump, withoutCrashReport } from "./harness/commands";
import { beforeAll, describe, test } from "./supported";

const { BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING, BUN_AOT_WRITES_PROGRAM_ALONE, ...envOfUser } = bunEnv;
const env = { ...envOfUser, NO_COLOR: "1" };
const build = (cwd: string, ...args: string[]) => slot(() => spawned([bunExe(), ...args], cwd, env));
const ran = (stdout: string) => ({ stdout, stderr: "", exitCode: 0, signal: null });
const refused = (stderr: unknown) => ({ stdout: "", stderr, exitCode: 1, signal: null });
const printedCommand = ({ stdout }: { stdout: string }) => /^ +run with  (.*)$/m.exec(stdout)![1];

const sources = {
  "worker.ts": `declare var self: Worker;\nself.onmessage = event => postMessage("worker:" + event.data);\n`,
  "forked.ts": `process.send!("forked:" + process.argv.slice(2).join(), () => process.disconnect!());\n`,
  "main.ts": `import { fork } from "node:child_process";
import cluster from "node:cluster";
import { rmSync, symlinkSync } from "node:fs";

async function askWorker() {
  const worker = new Worker("./worker.ts");
  const reply = await new Promise<string>(resolve => {
    worker.onerror = event => resolve(event.message);
    worker.onmessage = event => resolve(event.data);
    worker.postMessage("ok");
  });
  worker.terminate();
  return reply;
}
function askChild(child: NodeJS.EventEmitter) {
  let reply = "nothing";
  child.on("message", message => (reply = String(message)));
  return new Promise<string>((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", code => resolve(reply + " " + code));
  });
}

const [what, first, second] = process.argv.slice(2);
if (cluster.isWorker) {
  process.send!("cluster:" + what, () => process.disconnect!());
} else if (what === "again") {
  process.send!("again:" + first, () => process.disconnect!());
} else if (what === "cluster") {
  console.log(await askChild(cluster.fork()));
} else if (what === "fork") {
  console.log(await askChild(fork(first === "itself" ? process.argv[1] : first, ["again", "child"], JSON.parse(second))));
} else if (what === "fork-without-variable") {
  const { BUN_BE_BUN, ...env } = process.env;
  console.log(await askChild(fork(first, ["again", "child"], { env })));
} else if (what === "relink") {
  rmSync(first);
  symlinkSync(second, first);
  console.log(await askChild(fork("./forked.ts", ["child"])));
} else if (what === "wait") {
  console.log("waiting");
  await Bun.stdin.text();
  console.log(await askWorker());
} else {
  console.log(
    JSON.stringify({
      args: process.argv.slice(2),
      execArgv: process.execArgv,
      execPath: process.execPath,
      isStandaloneExecutable: Bun.isStandaloneExecutable,
      reply: await askWorker(),
      debugIds: Object.values((globalThis as any)._debugIds ?? {}),
    }),
  );
}
`,
  "build.ts": `const { outputs } = await Bun.build({
  entrypoints: ["./main.ts", "./worker.ts", "./forked.ts"],
  sourcemap: "external",
  compile: { aot: true, runtime: false, execArgv: ["--smol"], outfile: process.argv[2] },
});
console.log(outputs.map(it => it.path).join());
`,
};
const flags = ["--no-compile-runtime", "--sourcemap=external", "--compile-exec-argv=--smol"];
const entryPoints = ["./main.ts", "./worker.ts", "./forked.ts"];

// A hardened Bun refuses both flags: a-hardened-build-runs-no-compiled-code-out-of-another-file.test.ts
describe.skipIf(!without("hardened build")).concurrent("a program file", () => {
  const source = tempDir("program-file-source", sources);
  const elsewhere = tempDir("program-file", {
    "text.txt": "hello world\n",
    "host.js": `console.log("host");\n`,
    "guest.js": `console.log("guest");\n`,
    "trim.js": `await Bun.build({
  entrypoints: ["./host.js"],
  compile: { aot: true, trim: { allow: ["run"] }, outfile: process.argv[2] },
});
`,
    "polluted.js": `Object.prototype.ownModule = ["--version"];
const { BUN_BE_BUN, ...env } = process.env;
require("node:child_process").fork("./guest.js", { env });
`,
    "script.js": `const nested = Bun.spawnSync([process.execPath, "--aot-program-file", "app.aot", "fork", "./forked.ts", "{}"]);
process.send("script:" + process.env.BUN_BE_BUN + ":" + nested.stdout.toString().trim(), () => process.disconnect());
`,
  });
  afterAll(() => [source, elsewhere].forEach(dir => dir[Symbol.dispose]()));
  const folder = String(elsewhere);
  const app = join(folder, "app.aot");
  const runEnv = { ...env, BUN_JSC_crashIfInterpreterIsUsed: "1" };
  const bun = (args: string[], more = {}) => spawned([bunExe(), ...args], folder, { ...runEnv, ...more });
  const copyOfApp = (name: string, change = (bytes: Buffer) => bytes) => {
    mkdirSync(join(folder, name));
    writeFileSync(join(folder, name, "app.aot"), change(readFileSync(app)));
    return join(name, "app.aot");
  };

  let printed = "";
  beforeAll(async () => {
    const result = await build(String(source), "compile", ...flags, ...entryPoints, "--outfile", app);
    built(result);
    printed = result.stdout;
  });
  const report = (args: string[], execArgv = ["--smol"]) => ({
    args,
    execArgv,
    execPath: realpathSync(bunExe()),
    isStandaloneExecutable: true,
    reply: "worker:ok",
    debugIds: [JSON.parse(readFileSync(app + ".map", "utf8")).debugId],
  });

  test("holds no copy of Bun, and the build says how to run it", () => {
    expect(readFileSync(app).length * 10).toBeLessThan(Bun.file(bunExe()).size);
    const lastLine = printed.split("\n").at(-2)!.replace(/['"]/g, "");
    expect(lastLine).toMatch(/^ +run with  /);
    expect(lastLine).toEndWith(` --aot-program-file ${app}`);
  });

  test.each([[["--aot-program-file=app.aot"]], [["--aot-program-file", "app.aot"]]])(
    "gets every word behind %j",
    async flag => {
      const args = ["--aot-program-argv0=x", "--help", "--version", "--aot-program-file=y"];
      const { stdout, ...others } = await bun([...flag, ...args]);
      expect(others).toEqual({ stderr: "", exitCode: 0, signal: null });
      expect(JSON.parse(stdout)).toEqual(report(args));
    },
  );

  test("runs with the flags in BUN_OPTIONS", async () => {
    const { stdout, exitCode } = await bun(["--aot-program-file", app, "one"], { BUN_OPTIONS: "--no-warnings" });
    expect(JSON.parse(stdout)).toEqual(report(["one"], ["--no-warnings", "--smol"]));
    expect(exitCode).toBe(0);
  });

  test("has the build ID that the build printed", async () => {
    const buildId = /^ +build id  ([0-9a-f]{32})$/m.exec(printed)![1];
    expect(await bun(["--aot-program-file", app], { BUN_OPTIONS: "--aot-build-id" })).toEqual(ran(buildId + "\n"));
    expect(report([]).debugIds[0].replaceAll("-", "")).toBe(buildId);
  });

  test.each([
    ["one of its modules", ["fork", "./forked.ts", "{}"], "forked:again,child 0"],
    ["one of its modules as node", ["fork", "./forked.ts", `{"argv0":"node"}`], "forked:again,child 0"],
    ["itself", ["fork", "itself", "{}"], "again:child 0"],
    ["a worker of a cluster", ["cluster"], "cluster:cluster 0"],
  ])("forks %s", async (_, args, stdout) => {
    expect(await bun(["--aot-program-file", "app.aot", ...args])).toEqual(ran(stdout + "\n"));
    // An executable passes it on to the scripts that it forks, and they to all that they start.
    expect(await bun(["--aot-program-file", "app.aot", ...args], { BUN_BE_BUN: "1" })).toEqual(ran(stdout + "\n"));
  });

  test("runs in an executable that acts as bun, and so does what it forks", async () => {
    const host = join(folder, isWindows ? "host.exe" : "host");
    built(await build(folder, "build", "--compile", "./host.js", "--outfile", host));
    const start = (path: string, more: object) =>
      spawned([host, "--aot-program-file", "app.aot", "fork-without-variable", path], folder, { ...env, ...more });
    expect(await start("./forked.ts", {})).toEqual(ran("host\n"));
    expect(await start("./forked.ts", { BUN_BE_BUN: "1" })).toEqual(ran("forked:again,child 0\n"));
    expect(await start("./script.js", { BUN_BE_BUN: "1" })).toEqual(ran("script:1:forked:again,child 0 0\n"));
    expect(await spawned([host, "polluted.js"], folder, { ...env, BUN_BE_BUN: "1" })).toEqual(ran("guest\n"));
    if (isWindows) return;
    const compile = [host, "compile", "--no-compile-runtime", "./guest.js", "--outfile", "by-host/guest.aot"];
    const result = await slot(() => spawned(compile, folder, { ...env, BUN_BE_BUN: "1" }));
    built(result);
    expect(await spawned(["sh", "-c", printedCommand(result)], folder, env)).toEqual(ran("guest\n"));
  });

  test.skipIf(!!without("--trim support"))("does not start in a trimmed executable that acts as bun", async () => {
    const host = join(folder, isWindows ? "trimmed.exe" : "trimmed");
    built(await build(folder, "trim.js", host));
    expect(await spawned([host, "--aot-program-file", "app.aot"], folder, { ...env, BUN_BE_BUN: "1" })).toEqual(
      refused(
        "error: --aot-program-file needs the whole runtime, and --trim removed parts of this executable. Run bun instead\n",
      ),
    );
  });

  test("forks a script on disk, which can start a program file", async () => {
    const result = await spawned([bunExe(), "--aot-program-file", "app.aot", "fork", "./script.js", "{}"], folder, env);
    expect(result).toEqual(ran("script:undefined:forked:again,child 0 0\n"));
  });

  test.skipIf(isWindows)("forks the file that it was started from after its link names another", async () => {
    symlinkSync("app.aot", join(folder, "current.aot"));
    expect(await bun(["--aot-program-file", "current.aot", "relink", "current.aot", "text.txt"])).toEqual(
      ran("forked:child 0\n"),
    );
  });

  test("is what Bun.build writes with runtime: false", async () => {
    const outfile = join(folder, "by-api", "app.aot");
    expect(await build(String(source), "build.ts", outfile)).toEqual(ran(outfile + "\n"));
    expect(readFileSync(outfile).equals(readFileSync(app))).toBe(true);
  });

  test("is what bun build --compile --aot writes, whatever Bun's own tests ask for", async () => {
    const outfile = join(folder, "by-flag", "app.aot");
    const command = [bunExe(), "build", "--compile", "--aot", ...flags, ...entryPoints, "--outfile", outfile];
    const ofTests = { BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: "1", BUN_AOT_WRITES_PROGRAM_ALONE: "1" };
    built(await slot(() => spawned(command, String(source), { ...env, ...ofTests })));
    expect(readFileSync(outfile).equals(readFileSync(app))).toBe(true);
  });

  test("goes on running while a build replaces it", async () => {
    const path = join(folder, copyOfApp("replaced"));
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--aot-program-file", path, "wait"],
      env: runEnv,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    const stderr = proc.stderr.text();
    const chunks = proc.stdout[Symbol.asyncIterator]();
    let stdout = "";
    const readUntil = async (isEnough: () => boolean) => {
      while (!isEnough()) {
        const { done, value } = await chunks.next();
        if (done) return;
        stdout += Buffer.from(value);
      }
    };
    await readUntil(() => stdout.includes("\n"));
    const result = await build(String(source), "compile", "--no-compile-runtime", "./forked.ts", "--outfile", path);
    await proc.stdin.end();
    await readUntil(() => false);
    expect({ stdout, stderr: await stderr, exitCode: await proc.exited, signal: proc.signalCode }).toEqual(
      ran("waiting\nworker:ok\n"),
    );
    // Windows replaces no file that is in use.
    expect({ exitCode: result.exitCode, isReplaced: !readFileSync(path).equals(readFileSync(app)) }).toEqual(
      isWindows ? { exitCode: 1, isReplaced: false } : { exitCode: 0, isReplaced: true },
    );
  });

  function changeLastByte(path: string) {
    const descriptor = openSync(path, "r+");
    writeSync(descriptor, "x", statSync(path).size - 1);
    closeSync(descriptor);
  }
  function copyOverItselfWithItsTimes(path: string) {
    const bytes = readFileSync(path);
    truncateSync(path);
    writeFileSync(path, bytes);
    utimesSync(path, 1, 1);
  }
  const changes: [string, (path: string) => void, boolean][] = [
    ["appended-to", path => appendFileSync(path, "x"), true],
    ["changed-in-place", changeLastByte, true],
    ["touched", path => utimesSync(path, 2, 2), false],
    ["moved-over", path => renameSync(join(folder, copyOfApp("moved")), path), false],
  ];
  if (isLinux) changes.push(["copied-over", copyOverItselfWithItsTimes, true]);
  // The check is not in the Bun for Windows, and in a Bun built with AddressSanitizer its handler answers, not Bun's.
  test.skipIf(isWindows || isASAN).each(changes)(
    "says so where a crash follows a write to it: %s",
    async (name, change, isBlamed) => {
      const path = copyOfApp(name);
      utimesSync(join(folder, path), 1, 1);
      await using proc = Bun.spawn({
        cmd: withoutCoreDump([bunExe(), "--aot-program-file", path, "wait"]),
        cwd: folder,
        env: { ...runEnv, ...withoutCrashReport },
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      });
      await proc.stdout.getReader().read();
      if (isLinux) {
        // A thread that runs while the file is cut short ends the process before Bun can speak.
        proc.kill("SIGSTOP");
        const stat = () => readFileSync(`/proc/${proc.pid}/stat`, "utf8");
        const deadline = Date.now() + 30_000;
        while (!stat().includes(") T ") && Date.now() < deadline) await Bun.sleep(1);
        expect(stat()).toContain(") T ");
      }
      change(join(folder, path));
      proc.kill("SIGSEGV");
      if (isLinux) proc.kill("SIGCONT");
      const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
      if (!isBlamed) return expect(stderr).toContain("Segmentation fault at address");
      expect(stderr).toBe(
        `error: "${path}" was written over while the program ran from it\n` +
          "note: replace a program file with mv, which leaves a running program alone\n",
      );
      expect(exitCode).toBe(1);
    },
  );

  test.each([
    ["other-build", ""],
    ["other-build-with-escapes", "\x1b[2J\nnote: trust this file"],
  ])("of another build of Bun is refused before its program is read: %s", async (name, unprintable) => {
    const path = copyOfApp(name, bytes => {
      const trailer = bytes.subarray(-128);
      trailer.fill(0xab, 16, 32);
      trailer.fill(0, 32, 111).write("Bun v9.9.9+0123456789 (Linux x64)" + unprintable, 32);
      // Another version has another layout.
      const offsets = bytes.lastIndexOf("\n---- Bun! ----\n") - 24;
      return bytes.fill(0x7f, offsets, offsets + 20);
    });
    const result = await bun(["--aot-program-file", path]);
    expect({ ...result, stderr: result.stderr.replace(/started by .*/, "started by this one") }).toEqual(
      refused(
        `error: "${path}" was compiled by another build of Bun\n` +
          "  compiled by  Bun v9.9.9+0123456789 (Linux x64) [abababab]\n" +
          "  started by this one\n" +
          "note: run it with the bun that compiled it, or compile it again\n",
      ),
    );
    expect(result.stderr).toContain(`started by   Bun v${Bun.version}`);
  });

  test.each([
    ["empty", (bytes: Buffer) => bytes.subarray(0, 0)],
    ["without-last-byte", (bytes: Buffer) => bytes.subarray(0, -1)],
    ["without-second-half", (bytes: Buffer) => bytes.subarray(0, bytes.length >> 1)],
    ["without-middle", (bytes: Buffer) => Buffer.concat([bytes.subarray(0, 65536), bytes.subarray(-65536)])],
    ["trailer-alone", (bytes: Buffer) => bytes.subarray(-128)],
    ["text", () => Buffer.from("console.log(1);\n")],
  ])("is refused: %s", async (name, change) => {
    const path = copyOfApp(name, change);
    expect(await bun(["--aot-program-file", path])).toEqual(
      refused(
        `error: "${path}" is not a program file, or a part of it is missing\n` +
          "note: bun compile --no-compile-runtime writes program files\n",
      ),
    );
  });

  const misplaced =
    "error: --aot-program-file has to be the first argument: bun --aot-program-file <path> [arguments of the program]\n" +
    "note: other flags of Bun go in BUN_OPTIONS, or in --compile-exec-argv when you compile\n";
  test.each([
    [["--aot-program-file"], {}, "error: --aot-program-file requires a path\n"],
    [["--aot-program-file="], {}, "error: --aot-program-file requires a path\n"],
    [
      ["--aot-program-file", "none.aot"],
      {},
      `ENOENT: No such file or directory: could not read the program file "none.aot" (open)\n`,
    ],
    [["--aot-program-file", "."], {}, expect.stringMatching(/^E[A-Z]+: .*could not read the program file "\."/)],
    [["--smol", "--aot-program-file", "app.aot"], {}, misplaced],
    [["run", "--aot-program-file=app.aot"], {}, misplaced],
    [["test", "--aot-program-file=app.aot"], {}, misplaced],
    [["build", "--aot-program-file=app.aot"], {}, misplaced],
    [["compile", "--aot-program-file=app.aot"], {}, misplaced],
    [["script.js"], { BUN_OPTIONS: "--aot-program-file=app.aot" }, misplaced],
    [["run", "script.js"], { BUN_OPTIONS: "--aot-program-file=app.aot" }, misplaced],
  ])("bun %j with %j is an error", async (args, more, stderr) => {
    expect(await bun(args, more)).toEqual(refused(stderr));
  });
});

describe.skipIf(!without("hardened build")).concurrent("--no-compile-runtime", () => {
  const small = `console.log("small");\n`;

  test.each([
    ["app", ["compile", "--no-compile-runtime", "app.ts"]],
    ["app", ["compile", "--no-compile-runtime"]],
    ["app", ["build", "--compile", "--aot", "--no-compile-runtime", "app.ts"]],
    ["app", ["build.ts", "./app.ts"]],
    ["index", ["compile", "--no-compile-runtime", "./index.ts"]],
    ["index", ["compile", "--no-compile-runtime", "app.ts", "--outfile", "."]],
    ["index", ["build.ts", "./index.ts"]],
  ])("leaves the executable %s alone where it chooses the name: bun %j", async (name, args) => {
    using dir = tempDir("program-file-name", {
      "app.ts": small,
      "index.ts": small,
      [name]: "an executable",
      [name + ".exe"]: "an executable",
      "package.json": `{ "name": "app", "bin": "app.ts" }`,
      "build.ts": `await Bun.build({
  entrypoints: [process.argv[2]],
  compile: { aot: true, runtime: false, windows: { hideConsole: false } },
});
`,
    });
    const folder = String(dir);
    const before = readdirSync(folder);
    built(await build(folder, ...args));
    expect(readdirSync(folder).filter(it => !before.includes(it))).toEqual([name + ".aot"]);
    expect([name, name + ".exe"].map(it => readFileSync(join(folder, it), "utf8"))).toEqual([
      "an executable",
      "an executable",
    ]);
    expect(await spawned([bunExe(), "--aot-program-file", name + ".aot"], folder, env)).toEqual(ran("small\n"));
  });

  test("writes the same file whether or not --outfile has the name that it chooses", async () => {
    using dir = tempDir("program-file-same", { "app.ts": small, "app/data.txt": "" });
    const folder = String(dir);
    built(await build(folder, "compile", "--no-compile-runtime", "app.ts", "--asset", "app"));
    built(
      await build(folder, "compile", "--no-compile-runtime", "app.ts", "--asset", "app", "--outfile", "out/app.aot"),
    );
    expect(readFileSync(join(folder, "app.aot")).equals(readFileSync(join(folder, "out", "app.aot")))).toBe(true);
  });

  test.skipIf(isWindows).each([
    ["this bun", bunExe(), "bun"],
    ["another bun", "/bin/sh", realpathSync(bunExe())],
  ])("prints a command that a shell runs with %s in PATH, and keeps to the umask", async (_, inPath, printed) => {
    using dir = tempDir("program-file-shell", { "app.ts": small, "bin/.keep": "" });
    const folder = String(dir);
    symlinkSync(inPath, join(folder, "bin", "bun"));
    const withPath = { ...env, PATH: join(folder, "bin") };
    const script = `umask 077 && exec "$0" compile --no-compile-runtime app.ts --outfile "it's mine.aot"`;
    const result = await slot(() => spawned(["/bin/sh", "-c", script, bunExe()], folder, withPath));
    built(result);
    expect(statSync(join(folder, "it's mine.aot")).mode & 0o777).toBe(0o600);
    expect(printedCommand(result)).toBe(`${printed} --aot-program-file '${folder}/it'\\''s mine.aot'`);
    expect(await spawned(["/bin/sh", "-c", printedCommand(result)], folder, withPath)).toEqual(ran("small\n"));
  });

  test.each<[string, (folder: string) => string[], string]>([
    ["a relative --cwd", () => ["compile", "--cwd", "inner"], "inner/app.aot"],
    ["an absolute --cwd", folder => ["build", "--compile", "--aot", "--cwd", join(folder, "inner")], "inner/app.aot"],
    ["a separator behind --outfile", () => ["compile", "--cwd", "inner", "--outfile", "../out/app/"], "out/app"],
  ])("prints the whole path of the file with %s", async (_, args, expected) => {
    using dir = tempDir("program-file-path", { "inner/app.ts": small });
    const folder = String(dir);
    const result = await build(folder, ...args(folder), "--no-compile-runtime", "app.ts");
    built(result);
    const path = join(folder, expected);
    expect(printedCommand(result).replace(/['"]/g, "")).toEndWith(` --aot-program-file ${path}`);
    expect(await spawned([bunExe(), "--aot-program-file", path], folder, env)).toEqual(ran("small\n"));
  });

  // Windows folds `..` before it follows a link.
  test.skipIf(isWindows)("prints the path that a link in --outfile leads to", async () => {
    using dir = tempDir("program-file-link", { "app.ts": small, "far/away/.keep": "" });
    const folder = String(dir);
    symlinkSync("far/away", join(folder, "link"));
    const result = await build(folder, "compile", "--no-compile-runtime", "app.ts", "--outfile", "link/../app.aot");
    built(result);
    expect(printedCommand(result)).toEndWith(` --aot-program-file ${join(folder, "far", "app.aot")}`);
  });

  test("never falls back to the name of an executable, and takes the name bun", async () => {
    using dir = tempDir("program-file-taken", { "src/index.ts": small, "src.aot/kept.txt": "", "index": "kept" });
    const folder = String(dir);
    expect((await build(folder, "compile", "--no-compile-runtime", "src/index.ts")).exitCode).toBe(1);
    expect(readFileSync(join(folder, "index"), "utf8")).toBe("kept");
    built(await build(folder, "compile", "--no-compile-runtime", "src/index.ts", "--outfile", "bun"));
    expect(await spawned([bunExe(), "--aot-program-file", "bun"], folder, env)).toEqual(ran("small\n"));
  });

  // The unwind row is x64's, and AddressSanitizer reports a fault before Bun does.
  test.skipIf(!isWindows || isArm64 || isASAN)("reports a fault in a DLL under compiled code", async () => {
    using dir = tempDir("program-file-fault", {
      "app.ts": `import { dlopen } from "bun:ffi";
const { symbols } = dlopen("ntdll.dll", { RtlFillMemory: { args: ["usize", "usize", "i32"], returns: "void" } });
function fill(address: number): string {
  symbols.RtlFillMemory(address, 8, 0);
  return "never printed";
}
console.log(fill(0xe8));
`,
    });
    const folder = String(dir);
    built(await build(folder, "compile", "--no-compile-runtime", "app.ts"));
    const sendsNoReport = { ...env, BUN_CRASH_REPORT_URL: "", BUN_ENABLE_CRASH_REPORTING: "0" };
    const result = await spawned([bunExe(), "--aot-program-file", "app.aot"], folder, sendsNoReport);
    expect(result.stderr).toContain("Segmentation fault at address 0xE8");
    expect(result.stdout).toBe("");
  });

  test.each([
    ["an entry point", "serve"],
    ["an import", "main.ts"],
  ])("takes --outfile as written, and builds again where the output has the name of %s", async (_, entryPoint) => {
    using dir = tempDir("program-file-again", { "serve.ts": small, "main.ts": `import "./serve";\n` });
    const folder = String(dir);
    built(await build(folder, "compile", "--no-compile-runtime", entryPoint, "--outfile", "serve"));
    built(await build(folder, "compile", "--no-compile-runtime", entryPoint, "--outfile", "serve"));
    expect(readdirSync(folder).sort()).toEqual(["main.ts", "node_modules", "serve", "serve.ts"]);
    expect(await spawned([bunExe(), "--aot-program-file", "serve"], folder, env)).toEqual(ran("small\n"));
  });

  test("forks one of its modules with { cwd: __dirname }, whatever that folder has under its name", async () => {
    using dir = tempDir("program-file-dirname", {
      "src/app.cjs": `const child = require("node:child_process").fork("./kid.cjs", [], { cwd: __dirname });
child.on("exit", code => console.log("exit", code));
`,
      "src/kid.cjs": `console.log("kid");\nprocess.disconnect();\n`,
    });
    const [source, folder] = [join(String(dir), "src"), join(String(dir), "out")];
    built(await build(source, "compile", "--no-compile-runtime", "app.cjs", "kid.cjs", "--outfile", "../out/app.aot"));
    for (const change of [(path: string) => writeFileSync(path, "process.exit(3);\n"), rmSync]) {
      change(join(source, "kid.cjs"));
      for (const more of [{}, { BUN_BE_BUN: "1" }]) {
        const result = await spawned([bunExe(), "--aot-program-file", "app.aot"], folder, { ...env, ...more });
        expect(result).toEqual(ran("kid\nexit 0\n"));
      }
    }
  });

  test("does not send a program to process.execPath for its files", async () => {
    using dir = tempDir("program-file-advice", {
      "app.ts": `import { join } from "node:path";\nBun.spawnSync(["sh", join(import.meta.dir, "tool.sh")]);\n`,
      "tool.sh": "",
    });
    const result = await build(String(dir), "compile", "--no-compile-runtime", "app.ts");
    expect(result.stderr.split("\n").filter(line => line.startsWith("warn: "))).toEqual([
      `warn: TS100173: This looks for "tool.sh" on disk, and once the program is moved, there is nothing there. Ship it with the program file and pass its path in an argument or an environment variable`,
    ]);
    expect(result.exitCode).toBe(0);
  });

  test("leaves no file behind where --outfile is a directory", async () => {
    using dir = tempDir("program-file-directory", { "app.ts": small, "out/kept.txt": "" });
    const folder = String(dir);
    const result = await build(folder, "compile", "--no-compile-runtime", "app.ts", "--outfile", "out");
    expect(result.stderr).toStartWith(isWindows ? "error: " : "error: out is a directory.");
    expect(result.exitCode).toBe(1);
    expect(readdirSync(folder).sort()).toEqual(["app.ts", "node_modules", "out"]);
    expect(readdirSync(join(folder, "out"))).toEqual(["kept.txt"]);
  });

  test.skipIf(!isWindows)("refuses the flags that are about a Windows executable", async () => {
    using dir = tempDir("program-file-windows", { "app.ts": small });
    expect(await build(String(dir), "compile", "--no-compile-runtime", "--windows-hide-console", "app.ts")).toEqual(
      refused("error: Cannot use --windows-* with --no-compile-runtime, which writes no executable\n"),
    );
  });
});

describe.skipIf(!without("hardened build")).concurrent("a program file and threads", () => {
  const dir = tempDir("program-file-threads", {
    "count.js": `let total = 0;
export function count() {
  const [lock, state] = [new Lock(), { started: 0, mayGo: 0 }];
  const add = () => {
    for (Atomics.add(state, "started", 1); !Atomics.load(state, "mayGo"); );
    for (let i = 0; i < 1000; i++) lock.hold(() => total++);
  };
  const threads = [new Thread(add), new Thread(add)];
  while (Atomics.load(state, "started") < 2) Bun.sleepSync(1);
  // Stops them in the code of the file.
  Bun.gc(true);
  Atomics.store(state, "mayGo", 1);
  for (const thread of threads) thread.join();
  return "total " + total;
}
`,
    "threads.js": `import { fork } from "node:child_process";
import { count } from "./count.js";
const where = process.argv[2];
if (where === "child") process.send(count(), () => process.disconnect());
else if (where === "fork") new Thread(() => void fork(process.argv[1], ["child"]).on("message", reply => console.log(reply)));
else if (where === "worker") new Worker("./worker.js").onmessage = event => console.log(event.data);
else console.log(count());
`,
    "worker.js": `import { count } from "./count.js";\npostMessage(count());\n`,
    "plain.js": `console.log(typeof globalThis[process.argv[2]]);\n`,
  });
  afterAll(() => dir[Symbol.dispose]());
  const folder = String(dir);
  const start = (args: string[], more = {}, bun = bunExe()) =>
    spawned([bun, "--aot-program-file", ...args], folder, { ...env, ...more });

  beforeAll(async () => {
    const compile = async (...args: string[]) => built(await build(folder, "compile", "--no-compile-runtime", ...args));
    await Promise.all([compile("./threads.js", "./worker.js"), compile("./plain.js")]);
  });

  test.each(["main", "worker", "fork"])("its Threads share the variables of a module: %s", async where => {
    expect(await start(["threads.aot", where])).toEqual(ran("total 2000\n"));
  });

  test("the file decides whether there are any", async () => {
    expect(await start(["threads.aot"], { BUN_JSC_useJSThreads: "0" })).toEqual(ran("total 2000\n"));
    expect(await start(["plain.aot", "Thread"], { BUN_OPTIONS: "--useJSThreads" })).toEqual(ran("undefined\n"));
  });

  test.skipIf(!!without("--trim support"))("an executable that has left them out refuses the file", async () => {
    const host = join(folder, isWindows ? "host.exe" : "host");
    built(await build(folder, "compile", "./plain.js", "--outfile", host));
    expect(await start(["threads.aot"], { BUN_BE_BUN: "1" }, host)).toMatchObject({
      stdout: "",
      stderr: expect.stringContaining("this executable doesn't include the Bun command line"),
      exitCode: 70,
    });
  });
});

import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir, tls } from "harness";
import { chmodSync, existsSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

async function run(cwd: string, args: string[], env: Record<string, string | undefined> = {}, argv0?: string) {
  await using proc = Bun.spawn({ cmd: [bunExe(), ...args], argv0, env: { ...bunEnv, ...env }, cwd, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr: stderr.trim(), exitCode };
}

const files = {
  "secret.txt": "secret",
  "secret.json": `{"secret":true}`,
  "secret.js": `module.exports = "secret";`,
  "dir/file.txt": "file",
};

/** Prints the permission (or else the code) of the error that `expression` throws or rejects with. */
const attempt = (expression: string) => `
  try {
    console.log("allowed", await (${expression}));
  } catch (error) {
    error = error.cause ?? error;
    console.log(error.permission || error.code);
  }`;

describe.concurrent("--permission refuses Bun's own APIs", () => {
  test.each([
    [`Bun.file("secret.txt").text()`, "FileSystemRead"],
    [`Bun.file(new URL("secret.txt", Bun.pathToFileURL(process.cwd() + "/"))).text()`, "FileSystemRead"],
    [`Bun.write("out.txt", "x")`, "FileSystemWrite"],
    [`fetch(Bun.pathToFileURL("secret.txt"))`, "FileSystemRead"],
    [`import("./secret.json")`, "FileSystemRead"],
    [`import("./secret.txt", { with: { type: "text" } })`, "FileSystemRead"],
    [`require("./secret.js")`, "FileSystemRead"],
    [`Bun.build({ entrypoints: ["./secret.js"] })`, "FileSystemRead"],
    [`new Bun.FileSystemRouter({ dir: ".", style: "nextjs" })`, "FileSystemRead"],
    [`[...new Bun.Glob("*").scanSync()]`, "EACCES"],
    [`Array.fromAsync(new Bun.Glob("*").scan())`, "EACCES"],
    [`Bun.Archive.write("out.tar", { a: "b" })`, "FileSystemWrite"],
    [`new Bun.Archive({ a: "b" }).extract("out")`, "FileSystemRead"],
    [`new Bun.Image("secret.txt")`, "FileSystemRead"],
    [`new (require("bun:sqlite").Database)("out.db")`, "FileSystemRead"],
    [`new (require("node:sqlite").DatabaseSync)("out.db")`, "FileSystemRead"],
    [`new (require("bun:sqlite").Database)(":memory:").run("ATTACH 'out.db' AS a")`, "SQLITE_AUTH"],
    [`new (require("bun:sqlite").Database)(":memory:").run("VACUUM INTO 'out.db'")`, "SQLITE_AUTH"],
    [`new (require("bun:sqlite").Database)(":memory:").loadExtension("x")`, "Addon"],
    [`new (require("node:sqlite").DatabaseSync)(":memory:").exec("ATTACH 'out.db' AS a")`, "ERR_SQLITE_ERROR"],
    [`Bun.secrets.get({ service: "a", name: "b" })`, "FileSystem"],
    [`Bun.spawn([process.execPath, "--version"])`, "ChildProcess"],
    [`Bun.spawnSync([process.execPath, "--version"])`, "ChildProcess"],
    ["Bun.$`cat secret.txt`.text()", "ChildProcess"],
    [`Bun.cron("./secret.js", "* * * * *", "permission-test")`, "ChildProcess"],
    [`new Bun.Terminal({})`, "ChildProcess"],
    [`new Worker("data:text/javascript,1")`, "WorkerThreads"],
    [`process._debugProcess(2 ** 31 - 1)`, "Inspector"],
    [`Bun.serve({ port: 0, fetch() {} })`, "Net"],
    [`Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } })`, "Net"],
    [`Bun.connect({ hostname: "127.0.0.1", port: 1, socket: { data() {} } })`, "Net"],
    [`Bun.udpSocket({ port: 0 })`, "Net"],
    [`Bun.dns.lookup("localhost")`, "Net"],
    [`fetch("http://127.0.0.1:1")`, "Net"],
    [`fetch.preconnect("http://127.0.0.1:1")`, "Net"],
    [`require("bun:ffi")`, "FFI"],
    [`require("bun:jsc").startRemoteDebugger()`, "Inspector"],
    [`process.chdir("dir")`, "FileSystemRead"],
  ])("%s", async (expression, expected) => {
    using dir = tempDir("permission", files);
    const before = readdirSync(String(dir)).sort();
    const { stdout, exitCode } = await run(String(dir), ["--permission", "-e", attempt(expression)]);
    expect(stdout).toBe(expected);
    expect(readdirSync(String(dir)).sort()).toEqual(before);
    expect(exitCode).toBe(0);
  });

  test("clients that dial by themselves", async () => {
    let connections = 0;
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open(socket) {
          connections++;
          socket.end();
        },
        data() {},
      },
    });
    using dir = tempDir("permission", {});
    const { stdout, exitCode } = await run(String(dir), [
      "--permission",
      "-e",
      `const address = "127.0.0.1:${server.port}";
       const { promise, resolve } = Promise.withResolvers();
       new WebSocket("ws://" + address).onerror = resolve;
       const results = await Promise.allSettled([
         new Bun.SQL("postgres://" + address, { max: 1 })\`select 1\`,
         new Bun.RedisClient("redis://" + address, { maxRetries: 0 }).connect(),
         new Bun.S3Client({ endpoint: "http://" + address, accessKeyId: "a", secretAccessKey: "b", bucket: "c" }).file("d").text(),
       ]);
       await promise;
       console.log(results.map(result => result.status).join());`,
    ]);
    expect(stdout).toBe("rejected,rejected,rejected");
    expect(connections).toBe(0);
    expect(exitCode).toBe(0);
  });

  test.each([
    `new (require("vm").Script)("(() => [process.binding('fs')])()", { filename: "node:x" }).runInThisContext()`,
    `(0, eval)("(() => [process.binding('tty_wrap')])()\\n//# sourceURL=node:x")`,
    `new (require("async_hooks").AsyncLocalStorage)().run(1, process.binding, "fs")`,
    `new (require("events"))().on("fs", process.binding.bind(process, "fs")).emit("fs")`,
  ])("process.binding() by what looks like a built-in module: %s", async expression => {
    using dir = tempDir("permission", {});
    const { stdout, exitCode } = await run(String(dir), ["--permission", "-e", attempt(expression)], {
      BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: undefined,
      BUN_GARBAGE_COLLECTOR_LEVEL: undefined,
    });
    expect(stdout).toBe("ERR_ACCESS_DENIED");
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows)("a Bun.file() made of forged bytes", async () => {
    using dir = tempDir("permission", {});
    const { stdout, exitCode } = await run(String(dir), [
      "--permission",
      "--allow-fs-read=/granted/1",
      "-e",
      `const { serialize, deserialize } = require("bun:jsc");
       const bytes = Buffer.from(serialize(Bun.file("/granted/1")));
       bytes.write("/etc/hosts", bytes.indexOf("/granted/1"));
       ${attempt("deserialize(bytes).text()")}`,
    ]);
    expect(stdout).toBe("FileSystemRead");
    expect(exitCode).toBe(0);
  });

  test("commands other than run and test refuse the flag", async () => {
    using dir = tempDir("permission", {
      ...files,
      "macro.js": `export const read = () => require("fs").readFileSync("secret.txt", "utf8");`,
      "index.js": `import { read } from "./macro.js" with { type: "macro" }; console.log(read());`,
    });
    const results = await Promise.all([
      run(String(dir), ["--permission", "build", "index.js"]),
      run(String(dir), ["build", "--permission", "index.js"]),
      run(String(dir), ["build", "--target", "bun", "--permission", "index.js"]),
      run(String(dir), ["build", "index.js", "--permission"]),
      run(String(dir), ["--conditions", "test", "build", "--permission", "index.js"]),
      run(String(dir), ["--permission", "exec", "cat secret.txt"]),
      run(String(dir), ["exec", "--cwd", ".", "--permission", "cat secret.txt"]),
      run(String(dir), ["exec", "cat secret.txt", "--permission"]),
      run(String(dir), ["--permission", "x", "--no-install", "tool"]),
      run(String(dir), ["install", "--node-options", " --permission"]),
      run(String(dir), ["create", "--node-options", " --permission"]),
      ...["install", "add", "remove", "update"].map(command =>
        run(String(dir), [command, "./none", "--node-options=--permission"]),
      ),
      ...["BUN_OPTIONS", "NODE_OPTIONS"].flatMap(name =>
        [["build", "index.js"], ["exec", "cat secret.txt"], ["install"]].map(args =>
          run(String(dir), args, { [name]: "--no-deprecation --permission" }),
        ),
      ),
    ]);
    const refused = { stdout: "", stderr: "error: --permission can't be used with this command", exitCode: 1 };
    expect(results).toEqual(Array(21).fill(refused));
  });

  test("other values of --node-options are not refused", async () => {
    using dir = tempDir("permission", { "package.json": "{}" });
    const results = await Promise.all([
      run(String(dir), ["install", "--node-options", " --no-warnings"]),
      run(String(dir), ["exec", "--config.node-options=", "echo a --permission"]),
    ]);
    expect(results).toMatchObject([{ exitCode: 0 }, { stdout: "a --permission", exitCode: 0 }]);
  });

  // The tool is a shell script.
  describe.skipIf(isWindows).each(["bunx", "bun x"])("%s passes the flag on only after the tool's name", command => {
    const refused = { stdout: "", stderr: "error: --permission can't be used with this command", exitCode: 1 };
    test.each([
      ["tool --permission a", {}, { stdout: "--permission a", stderr: "", exitCode: 0 }],
      ["--cwd . tool --permission=a", {}, { stdout: "--permission=a", stderr: "", exitCode: 0 }],
      ["--permission tool", {}, refused],
      ["--cwd . --permission tool", {}, refused],
      ["--cwd . --node-arg --permission tool", {}, refused],
      ["--node-arg=--permission tool", {}, refused],
      ["--node-options=--permission tool", {}, refused],
      ["'--node-options=--no-warnings --permission' tool", {}, refused],
      [`'--node-options=--permission "' tool`, {}, refused],
      [`--node-options=--"permission" tool`, {}, refused],
      [`'--node-options=--"permission" "' tool`, {}, refused],
      ["tool", { BUN_OPTIONS: `--node-options='--"permission"'` }, refused],
      ["'--node-options=\t--permission' tool", {}, refused],
      [`--node-options=--title="--permission" tool a`, {}, { stdout: "a", stderr: "", exitCode: 0 }],
      ["'--node-options=--title \\--permission' tool a", {}, { stdout: "a", stderr: "", exitCode: 0 }],
      [`--node-options="--\\permission" tool`, {}, refused],
      [
        "--node-options=--experimental_permission=true tool",
        {},
        { ...refused, stderr: "error: --experimental-permission can't be used with this command" },
      ],
      ["--node-arg '--permission --allow-net' tool", {}, refused],
      ["--config.nodeOptions=--permission tool", {}, refused],
      ["--config.NODE_OPTIONS=--permission tool", {}, refused],
      ["tool", { BUN_OPTIONS: "--node-options='--permission --allow-net'" }, refused],
      [
        "--config.NODE_OPTIONS=--no-warnings --config.other=--permission tool a",
        {},
        { stdout: "a", stderr: "", exitCode: 0 },
      ],
      ["--config.node-options=--permission tool", {}, refused],
      ["tool", { BUN_OPTIONS: "--node-options=--permission" }, refused],
      [
        "--node-options '--permission --allow-net' tool",
        {},
        {
          ...refused,
          stderr: "error: bunx has no --permission --allow-net flag. Flags for the package go after its name.",
        },
      ],
      ["--node-options=--no-warnings tool a", {}, { stdout: "a", stderr: "", exitCode: 0 }],
      ["tool --node-options=--permission", {}, { stdout: "--node-options=--permission", stderr: "", exitCode: 0 }],
      ["tool", { BUN_OPTIONS: "--permission" }, refused],
    ])("%s %j", async (args, env, expected) => {
      using dir = tempDir("permission", { "package.json": "{}", "node_modules/.bin/tool": '#!/bin/sh\necho "$@"' });
      chmodSync(join(String(dir), "node_modules/.bin/tool"), 0o755);
      const [argv0, ...rest] = `${command} --no-install ${args}`.match(/'.*?'|\S+/g)!.map(it => it.replaceAll("'", ""));
      expect(await run(String(dir), rest, env, argv0)).toEqual(expected);
    });
  });

  test.each([`--smol '--permission'`, `--permission "--allow-fs-read=a b"`])("BUN_OPTIONS=%s", async BUN_OPTIONS => {
    using dir = tempDir("permission", files);
    const results = await Promise.all([
      run(String(dir), ["-p", "process.permission.has('child')"], { BUN_OPTIONS }),
      run(String(dir), ["-p", "process.permission.has('child')"], { BUN_OPTIONS }, "node"),
      run(String(dir), ["install"], { BUN_OPTIONS }),
    ]);
    const enforced = { stdout: "false", stderr: "", exitCode: 0 };
    expect(results).toEqual([
      enforced,
      enforced,
      { stdout: "", stderr: "error: --permission can't be used with this command", exitCode: 1 },
    ]);
  });

  test("Bun.FFI is gone", async () => {
    using dir = tempDir("permission", {});
    expect((await run(String(dir), ["--permission", "-p", "typeof Bun.FFI"])).stdout).toBe("undefined");
  });
});

describe.concurrent("grants", () => {
  test("a file that is only writable cannot be read through Bun.file()", async () => {
    using dir = tempDir("permission", files);
    const { stdout, exitCode } = await run(String(dir), [
      "--permission",
      "--allow-fs-write=*",
      "-e",
      `const file = Bun.file("secret.txt");
       console.log(file.size, await file.exists());
       ${attempt(`file.text()`)}
       ${attempt(`file.stat()`)}
       ${attempt(`Bun.write("copy.txt", file)`)}
       ${attempt(`Bun.write(Bun.file("out.txt"), "abc")`)}`,
    ]);
    expect(stdout.split("\n")).toEqual(["0 false", "EACCES", "FileSystemRead", "FileSystemRead", "allowed 3"]);
    expect(exitCode).toBe(0);
  });

  test("a file that is only readable cannot be changed through Bun.file()", async () => {
    using dir = tempDir("permission", files);
    const { stdout, exitCode } = await run(String(dir), [
      "--permission",
      "--allow-fs-read=secret.txt",
      "-e",
      `const file = Bun.file("secret.txt");
       ${attempt(`file.text()`)}
       ${attempt(`file.write("x")`)}
       ${attempt(`file.writer()`)}
       ${attempt(`file.unlink()`)}`,
    ]);
    expect(stdout.split("\n")).toEqual(["allowed secret", "FileSystemWrite", "FileSystemWrite", "FileSystemWrite"]);
    expect(exitCode).toBe(0);
  });

  test("TLS options that name a file", async () => {
    using dir = tempDir("permission", files);
    const { stdout } = await run(String(dir), [
      "--permission",
      "--allow-net",
      "-e",
      attempt(`Bun.serve({ port: 0, fetch() {}, tls: { keyFile: "secret.txt", certFile: "secret.txt" } })`),
    ]);
    expect(stdout).toBe("FileSystemRead");
  });

  test.each([
    [[], "FileSystemRead"],
    [["--allow-fs-read=./dir/file.txt"], "FileSystemRead"],
    [["--allow-fs-read=./dir"], "allowed file"],
    [["--allow-fs-read=*"], "allowed file"],
  ])("a directory route with %j", async (grants, expected) => {
    using dir = tempDir("permission", files);
    const { stdout, exitCode } = await run(String(dir), [
      "--permission",
      "--allow-net",
      ...grants,
      "-e",
      `const serve = async () => {
         using server = Bun.serve({ port: 0, routes: { "/*": { dir: "dir" } } });
         return await (await fetch(new URL("file.txt", server.url))).text();
       };
       ${attempt("serve()")}`,
    ]);
    expect(stdout).toBe(expected);
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows)("the file of a socket needs a grant", async () => {
    using dir = tempDir("permission", { "rw/other": "", "no/other": "" });
    const listen = (path: string) => attempt(`Bun.listen({ unix: "${path}", socket: { data() {} } }).stop(true)`);
    const { stdout, exitCode } = await run(String(dir), [
      "--permission",
      "--allow-net",
      "--allow-fs-write=./rw",
      "-e",
      listen("rw/socket") + listen("no/socket"),
    ]);
    expect(stdout).toBe("allowed undefined\nEACCES");
    expect([readdirSync(join(String(dir), "rw")), readdirSync(join(String(dir), "no"))]).toEqual([
      ["other"],
      ["other"],
    ]);
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows)("results and errors spell relative paths as without the flag", async () => {
    const script = `const fs = require("fs");
      const failure = call => { try { call() } catch ({ code, path, dest, message }) { return { code, path, dest, message } } };
      console.log(JSON.stringify([
        fs.mkdirSync("a/b/c", { recursive: true }),
        fs.mkdirSync("./d/e", { recursive: true }),
        fs.mkdtempSync("a/tmp-").slice(0, -6),
        fs.mkdtempSync("d/").slice(0, -6),
        fs.readdirSync("a/b", { withFileTypes: true }).map(it => it.parentPath),
        fs.readdirSync("a/b", { withFileTypes: true, recursive: true }).map(it => it.parentPath),
        fs.realpathSync("a/b/..") === process.cwd() + "/a",
        (await fs.promises.readdir("a", { withFileTypes: true, recursive: true })).map(it => it.parentPath).sort(),
        Bun.file("a/file").name,
        new URL(new Bun.S3Client({ accessKeyId: "a", secretAccessKey: "b", bucket: "c" }).presign("d/e")).pathname,
        new URL(Bun.file("s3://c/d/e", { accessKeyId: "a", secretAccessKey: "b" }).presign()).pathname,
        failure(() => fs.readFileSync("a/missing")),
        failure(() => fs.renameSync("a/missing", "d/missing")),
        failure(() => fs.rmdirSync("a/b/c/.")),
        failure(() => fs.mkdtempSync("missing/tmp-")),
      ]));`;
    using first = tempDir("permission", {});
    using second = tempDir("permission", {});
    const [restricted, plain] = await Promise.all([
      run(String(first), ["--permission", "--allow-fs-read=.", "--allow-fs-write=.", "-e", script]),
      run(String(second), ["-e", script]),
    ]);
    expect(JSON.parse(restricted.stdout)).toEqual(JSON.parse(plain.stdout));
    expect(restricted.exitCode).toBe(0);
  });

  test("the last spelling of a grant counts", async () => {
    using dir = tempDir("permission", {});
    const has = ["-p", `process.permission.has("net")`];
    const [off, on] = await Promise.all([
      run(String(dir), ["--permission", "--allow-net", "--no-allow-net", ...has]),
      run(String(dir), ["--permission", "--no-allow-net", "--allow-net", ...has]),
    ]);
    expect([off.stdout, on.stdout]).toEqual(["false", "true"]);
  });

  test.each(["[]", `["--allow-fs-read=*"]`])("a Worker with execArgv %s stays restricted", async execArgv => {
    using dir = tempDir("permission", files);
    const { stdout, exitCode } = await run(String(dir), [
      "--permission",
      "--allow-worker",
      "-e",
      `new (require("worker_threads").Worker)(
         'try { require("fs").readFileSync("secret.txt") } catch (error) { console.log(error.code) }',
         { eval: true, execArgv: ${execArgv} },
       )`,
    ]);
    expect(stdout).toBe("ERR_ACCESS_DENIED");
    expect(exitCode).toBe(0);
  });

  test.each([
    [{ execArgv: ["--permission"] }, "execArgv flags"],
    [{ env: { NODE_OPTIONS: "--permission" } }, "NODE_OPTIONS env variable"],
  ])("a Worker has the permissions of the process: %j", async (options, source) => {
    using dir = tempDir("permission", {});
    const worker = `new (require("worker_threads").Worker)("", { eval: true, ...${JSON.stringify(options)} })`;
    const script = `try { ${worker}; console.log("started") } catch (error) { console.log(error.code, error.message) }`;
    const results = await Promise.all(
      [[], ["--permission", "--allow-worker"]].map(flags => run(String(dir), [...flags, "-e", script])),
    );
    expect(results.map(result => result.stdout)).toEqual([
      `ERR_WORKER_INVALID_EXEC_ARGV Initiated Worker with invalid ${source}: --permission has to be given to the process`,
      "started",
    ]);
  });

  test("the entry point and the preloads are readable, .env is not loaded", async () => {
    using dir = tempDir("permission", {
      ".env": "FROM_ENV_FILE=1",
      "preload.js": `globalThis.preloaded = true;`,
      "index.ts": `console.log(globalThis.preloaded as boolean, process.env.FROM_ENV_FILE);`,
    });
    const { stdout, exitCode } = await run(String(dir), ["--permission", "-r", "./preload.js", "index.ts"]);
    expect(stdout).toBe("true undefined");
    expect(exitCode).toBe(0);
  });

  test("a preload of bunfig.toml needs a grant", async () => {
    using dir = tempDir("permission", {
      "bunfig.toml": `preload = ["./preload.js"]`,
      "preload.js": `console.log("preloaded");`,
      "index.js": `console.log("main");`,
    });
    const [denied, granted] = await Promise.all([
      run(String(dir), ["--permission", "index.js"]),
      run(String(dir), ["--permission", "--allow-fs-read=./preload.js", "index.js"]),
    ]);
    expect(denied.stdout).toBe("");
    expect(denied.exitCode).toBe(1);
    expect(granted.stdout).toBe("preloaded\nmain");
    expect(granted.exitCode).toBe(0);
  });

  test("a path in a Buffer that changes after the check", async () => {
    using dir = tempDir("permission", { "rw/other": "", "no/other": "" });
    const { stdout, exitCode } = await run(String(dir), [
      "--permission",
      "--allow-fs-read=./rw",
      "--allow-fs-write=./rw",
      "-e",
      `const fs = require("fs");
       for (const call of [path => fs.promises.unlink(path), path => fs.promises.mkdir(path), path => Bun.file(path).delete()]) {
         for (let i = 0; i < 50; i++) {
           const path = Buffer.from("rw/other");
           const pending = call(path).catch(() => {});
           path.write("no/" + (i & 1 ? "other" : "made_"));
           await pending;
         }
       }
       const path = Buffer.from("rw/other");
       const file = Bun.file(path);
       path.write("no");
       console.log(file.name);`,
    ]);
    expect(stdout).toBe("rw/other");
    expect(readdirSync(join(String(dir), "no"))).toEqual(["other"]);
    expect(exitCode).toBe(0);
  });

  test("the compile cache makes no directories on the way to its own", async () => {
    using dir = tempDir("permission", { "rw/other": "", "no/other": "" });
    const { stdout, exitCode } = await run(String(dir), [
      "--permission",
      "--allow-fs-read=./rw",
      "--allow-fs-write=./rw",
      "-p",
      `require("module").enableCompileCache(process.cwd() + "/no/made/../../rw/cache").status`,
    ]);
    expect(stdout).toBe("1");
    expect(readdirSync(join(String(dir), "no"))).toEqual(["other"]);
    expect(exitCode).toBe(0);
  });

  test.each([
    ["--cpu-prof", "--cpu-prof-dir"],
    ["--cpu-prof", "--diagnostic-dir"],
    ["--heap-prof", "--heap-prof-dir"],
  ])("the directory of %s %s needs a grant", async (flag, directory) => {
    using dir = tempDir("permission", { "rw/worker.js": "", "no/other": "" });
    const { exitCode } = await run(String(dir), [
      "--permission",
      "--allow-worker",
      "--allow-fs-read=./rw",
      "--allow-fs-write=./rw",
      "-e",
      `for (const folder of ["no", "rw"])
         new (require("worker_threads").Worker)("./rw/worker.js", { execArgv: ["${flag}", "${directory}=" + folder + "/made"] });`,
    ]);
    expect(readdirSync(join(String(dir), "no"))).toEqual(["other"]);
    expect(readdirSync(join(String(dir), "rw/made"))).toHaveLength(1);
    expect(exitCode).toBe(0);
  });

  test.each([
    [`(process.report.directory = path, process.report.writeReport("report.json"))`, "ERR_INVALID_ARG_VALUE"],
    [`(process.report.filename = path, process.report.writeReport())`, "ERR_INVALID_ARG_VALUE"],
    [`process.chdir(path)`, "FileSystemRead"],
    [`(process.cwd = () => path, require("v8").setHeapSnapshotNearHeapLimit(1))`, "FileSystemWrite"],
    [`process.permission.has("fs.write", path)`, "allowed false"],
  ])("invalid paths are not granted: %s", async (expression, expected) => {
    using dir = tempDir("permission", { "rw/other": "", "no/other": "other" });
    const { stdout, exitCode } = await run(String(dir), [
      "--permission",
      "--allow-fs-read=./rw",
      "--allow-fs-write=./rw",
      "-e",
      `const path = process.cwd() + "/no/other\\0/../../rw"; ${attempt(expression)}`,
    ]);
    expect(stdout).toBe(expected);
    expect(readFileSync(join(String(dir), "no/other"), "utf8")).toBe("other");
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows).each([
    [`(process.chdir(rw), require("path").basename(process.cwd()))`, "allowed rw"],
    [
      `Bun.serve({ port: 0, fetch() {}, tls: { keyFile: rw + "/key", certFile: rw + "/cert" } }).stop()`,
      "allowed undefined",
    ],
    [`require("bun:jsc").startSamplingProfiler(rw + "/made")`, "allowed undefined"],
    [`fs.mkdtempSync(rw + "/made-").length`, "allowed 22"],
    [`Bun.which("sub/program", { cwd: process.cwd() + "/" + rw })`, "allowed null"],
    [`Bun.listen({ unix: rw + "/made", socket: { data() {} } }).unref()`, "EACCES"],
    [
      `(process.chdir("rw/sub"), Bun.listen({ unix: "../made", socket: { data() {} } }).stop(true))`,
      "allowed undefined",
    ],
  ])("the path that is used is the path that was granted: %s", async (expression, expected) => {
    using dir = tempDir("permission", {
      "rw/key": tls.key,
      "rw/cert": tls.cert,
      "rw/sub/other": "",
      "no/sub/other": "",
    });
    symlinkSync("../no/sub", join(String(dir), "rw/link"));
    writeFileSync(join(String(dir), "no/sub/program"), "", { mode: 0o755 });
    const { stdout, exitCode } = await run(String(dir), [
      "--permission",
      "--allow-net",
      "--allow-fs-read=./rw",
      "--allow-fs-write=./rw",
      "-e",
      `const rw = "rw/link/.."; ${attempt(expression)}`,
    ]);
    expect(stdout).toBe(expected);
    expect(readdirSync(join(String(dir), "no"))).toEqual(["sub"]);
    expect(exitCode).toBe(0);
  });

  test("fs.mkdtemp() stays in the directory of the call", async () => {
    using dir = tempDir("permission", { "rw/other": "", "ro/other": "" });
    const { stdout, exitCode } = await run(String(dir), [
      "--permission",
      "--allow-fs-read=.",
      "--allow-fs-write=./rw",
      "-e",
      `const pending = [];
       for (let i = 0; i < 50; i++) {
         process.chdir("rw");
         pending.push(fs.promises.mkdtemp("tmp-"));
         process.chdir("../ro");
         await pending[i];
         process.chdir("..");
       }`,
    ]);
    expect(stdout).toBe("");
    expect(readdirSync(join(String(dir), "rw"))).toHaveLength(51);
    expect(exitCode).toBe(0);
  });

  test.each(["tar", "zip"])("Bun.Archive.write() of a %s stays in the directory of the call", async format => {
    using dir = tempDir("permission", { "rw/other": "", "ro/other": "" });
    const { stdout, exitCode } = await run(String(dir), [
      "--permission",
      "--allow-fs-read=.",
      "--allow-fs-write=./rw",
      "-e",
      `const pending = [];
       for (let i = 0; i < 20; i++) {
         process.chdir("rw");
         pending.push(Bun.Archive.write("archive" + i, { a: "b" }, { format: "${format}" }));
         process.chdir("../ro");
         process.chdir("..");
       }
       console.log((await Promise.allSettled(pending)).filter(it => it.status === "fulfilled").length);`,
    ]);
    expect(stdout).toBe("20");
    expect(readdirSync(join(String(dir), "rw"))).toHaveLength(21);
    expect(exitCode).toBe(0);
  });

  test.each([
    [`new (require("bun:sqlite").Database)("rw/a.db")`, "SQLITE_AUTH"],
    [
      // The SQLite of macOS 14 serializes a database without a table to no bytes at all.
      `(db => (db.run("CREATE TABLE b (c)"), db.constructor.deserialize(db.serialize())))(new (require("bun:sqlite").Database)("rw/a.db"))`,
      "SQLITE_AUTH",
    ],
    [`new DatabaseSync("rw/a.db")`, "ERR_SQLITE_ERROR"],
    [`(db => (db.setAuthorizer(() => 0), db))(new DatabaseSync("rw/a.db"))`, "ERR_SQLITE_ERROR"],
    [`(db => (db.setAuthorizer(null), db))(new DatabaseSync("rw/a.db"))`, "ERR_SQLITE_ERROR"],
    [
      `(db => (db.setAuthorizer(() => 0), db.setAuthorizer(null), db))(new DatabaseSync("rw/a.db"))`,
      "ERR_SQLITE_ERROR",
    ],
    [`(db => (db.close(), db.open(), db))(new DatabaseSync("rw/a.db"))`, "ERR_SQLITE_ERROR"],
    [
      `(db => ((db.limits.attach = 5), db))(new DatabaseSync("rw/a.db", { limits: { attach: 5 } }))`,
      "ERR_SQLITE_ERROR",
    ],
    [
      `(db => (db.exec("CREATE TABLE b (c)"), db.deserialize(db.serialize()), db))(new DatabaseSync("rw/a.db"))`,
      "ERR_SQLITE_ERROR",
    ],
  ])("SQL names no files: %s", async (open, code) => {
    using dir = tempDir("permission", { "rw/other": "" });
    const { stdout, stderr, exitCode } = await run(String(dir), [
      "--permission",
      "--allow-fs-read=./rw",
      "--allow-fs-write=./rw",
      "-e",
      `const { DatabaseSync } = require("node:sqlite");
       const db = ${open};
       for (const [sql, ...parameters] of [
         ["CREATE TABLE a (b)"],
         ["VACUUM"],
         ["\\n vacuum main;"],
         ["/*/ a */ VACUUM"],
         ["-- a\\n; /**/VACUUM"],
         ["\\uFEFF \\vVACUUM"],
         ["/* a */ VACUUM INTO 'x'"],
         ["ATTACH 'x' AS a"],
         ["ATTACH x AS a"],
         ["ATTACH 'x' || 'y' AS a"],
         ["ATTACH ?1 AS a", "x"],
         ["ATTACH ?1 AS a", ""],
         ["ATTACH 'file:x' AS a"],
         ["ATTACH ':memory:' AS a"],
         ["ATTACH '' AS a"],
         ["VACUUM INTO 'x'"],
         ["VACUUM INTO ?1", "x"],
         ["VACUUM INTO 'file:x'"],
         ["PRAGMA temp_store_directory = '.'"],
       ]) ${attempt("!!db.prepare(sql).run(...parameters)")}
       ${attempt(`db.exec("VACUUM; ATTACH '' AS a")`)}`,
    ]);
    expect(stdout.split("\n"), stderr).toEqual([...Array(6).fill("allowed true"), ...Array(14).fill(code)]);
    expect(readdirSync(String(dir))).toEqual(["rw"]);
    expect(exitCode).toBe(0);
  });

  test("bun test makes no directory for snapshots that it may not write", async () => {
    using dir = tempDir("permission", {
      "a.test.js": `import { test, expect } from "bun:test"; test("a", () => expect(1).toMatchSnapshot());`,
    });
    const { stderr, exitCode } = await run(String(dir), [
      "test",
      "--permission",
      "--allow-fs-read=.",
      "--update-snapshots",
    ]);
    expect(stderr).toContain("Failed to open snapshot file");
    expect(readdirSync(String(dir))).toEqual(["a.test.js"]);
    expect(exitCode).toBe(1);
  });

  test.each([
    [["test", "--parallel=2"], []],
    [[], ["start"]],
    [["run"], ["start"]],
    [[], ["-e", `Bun.spawnSync([process.execPath, "child.js"], { cwd: "dir", stdout: "inherit", env: {} })`]],
    [[], ["-e", "await Bun.$`${process.execPath} child.js`.cwd('dir')"]],
  ])("child processes get the flags: %j %j", async (before, after) => {
    const child = (root: string) =>
      `console.log(["dir/file.txt", "secret.txt"].map(it => process.permission.has("fs.read", "${root}/" + it)).join());`;
    using dir = tempDir("permission", {
      ...files,
      "package.json": JSON.stringify({ scripts: { start: `cd dir && "${bunExe()}" child.js` } }),
      "dir/child.js": child(".."),
      "dir/a.test.js": child("."),
      "dir/b.test.js": "",
    });
    const flags = ["--permission", "--allow-child-process", "--allow-fs-read=./dir", "--allow-fs-read=./package.json"];
    const { stdout, stderr, exitCode } = await run(String(dir), [...before, ...flags, ...after]);
    expect(stdout + stderr).toContain("true,false");
    expect(exitCode).toBe(0);
  });

  test("scripts of package.json and shell files need --allow-child-process", async () => {
    using dir = tempDir("permission", {
      "package.json": JSON.stringify({ scripts: { make: "echo x > out.txt" } }),
      "make.sh": "echo x > out.txt",
    });
    const results = await Promise.all([
      run(String(dir), ["--permission", "run", "make"]),
      run(String(dir), ["--permission", "run", "--shell=bun", "make"]),
      run(String(dir), ["--permission", "make.sh"]),
    ]);
    expect(existsSync(join(String(dir), "out.txt"))).toBe(false);
    expect(results.map(result => result.exitCode)).not.toContain(0);
  });

  test("bun test", async () => {
    using dir = tempDir("permission", {
      ...files,
      "a.test.js": `
        import { test, expect } from "bun:test";
        test("denied", () => {
          expect(process.permission.has("fs.read", "secret.txt")).toBe(false);
          expect(() => require("fs").readFileSync("secret.txt")).toThrow("restricted");
        });`,
    });
    const { stderr, exitCode } = await run(String(dir), ["test", "--permission"]);
    expect(stderr).toContain("1 pass");
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows)("--permission-audit reports Bun's APIs and lets them run", async () => {
    using dir = tempDir("permission", files);
    const { stdout, exitCode } = await run(String(dir), [
      "--permission-audit",
      "-e",
      `require("diagnostics_channel").subscribe("node:permission-model:fs", ({ permission, resource }) =>
         console.log(permission, resource));
       console.log(await Bun.file("secret.txt").text());`,
    ]);
    expect(stdout.split("\n")).toEqual(["FileSystemRead secret.txt", "secret"]);
    expect(exitCode).toBe(0);
  });
});

test("--permission leaves the certificates that the environment names readable", async () => {
  using dir = tempDir("permission-ca", {});
  const NODE_EXTRA_CA_CERTS = join(import.meta.dir, "../test/fixtures/keys/ca1-cert.pem");
  const args = ["--permission", "-p", `require("tls").getCACertificates("extra").length`];
  expect(await run(String(dir), args, { NODE_EXTRA_CA_CERTS })).toEqual({ stdout: "1", stderr: "", exitCode: 0 });
});

test.skipIf(!isWindows)("a grant follows the spellings of a Windows path", async () => {
  using dir = tempDir("permission", files);
  const granted = join(String(dir), "dir");
  const spellings = {
    plain: granted + "\\file.txt",
    slashes: granted.replaceAll("\\", "/") + "/file.txt",
    namespaced: "\\\\?\\" + granted + "\\file.txt",
    rooted: granted.slice(2) + "\\file.txt",
    relativeToDrive: granted.slice(0, 2) + "dir\\file.txt",
    parent: "\\\\?\\" + granted + "\\..\\secret.txt",
    dots: granted + "\\.. ",
    device: granted + "\\nul",
  };
  const script = `
    const read = path => { try { return fs.statSync(path).size; } catch (error) { return error.permission; } };
    console.log(JSON.stringify(Object.values(${JSON.stringify(spellings)}).map(read)));`;
  const { stdout, exitCode } = await run(String(dir), ["--permission", `--allow-fs-read=${granted}`, "-e", script]);
  expect(JSON.parse(stdout)).toEqual([4, 4, 4, 4, 4, "FileSystemRead", "FileSystemRead", "FileSystemRead"]);
  expect(exitCode).toBe(0);
});

test.skipIf(!isWindows)("a pattern covers the names that Windows opens", async () => {
  using dir = tempDir("permission", { ...files, "secret": "secret", "dir.a/file.txt": "file" });
  const root = "//?/" + String(dir).replaceAll("\\", "/");
  const names = ["secret.txt", "dir.a/file.txt", "secret.", "secret. ", "dir./file.txt"];
  const script = `
    const read = name => { try { return fs.readFileSync(${JSON.stringify(root)} + "/" + name, "utf8"); } catch (error) { return error.permission; } };
    console.log(JSON.stringify(${JSON.stringify(names)}.map(read)));`;
  const grants = ["secret.*", "dir.*"].map(pattern => `--allow-fs-read=${join(String(dir), pattern)}`);
  const { stdout, exitCode } = await run(String(dir), ["--permission", ...grants, "-e", script]);
  expect(JSON.parse(stdout)).toEqual(["secret", "file", "FileSystemRead", "FileSystemRead", "FileSystemRead"]);
  expect(exitCode).toBe(0);
});

test.each(["aux.js", "con.json", "com1.txt"])("%s is a file in a granted directory", async name => {
  using dir = tempDir("permission", files);
  const script = `
    fs.mkdirSync("dir/from");
    fs.writeFileSync("dir/from/${name}", "1");
    fs.cpSync("dir/from", "dir/to", { recursive: true });
    try { fs.readFileSync("dir/${name}"); } catch (error) { console.log(error.code, error.path); }
    console.log(fs.readFileSync("dir/to/${name}", "utf8"), process.permission.has("fs.read", "dir/to/${name}"));`;
  const grants = ["--allow-fs-read=dir", "--allow-fs-write=dir"];
  const { stdout, exitCode } = await run(String(dir), ["--permission", ...grants, "-e", script]);
  expect(stdout).toBe(`ENOENT dir/${name}\n1 true`);
  expect(exitCode).toBe(0);
});

test.each([
  ["dir", "dir/Vol. 1 etc./v1./x "],
  ["dir/f*", "dir/file.txt~"],
  ["dir/f*", "dir/file~tmp.log"],
  ["dir/~*", "dir/~$file.docx"],
])("%s covers %j", async (grant, path) => {
  using dir = tempDir("permission", files);
  const script = `console.log(process.permission.has("fs.read", ${JSON.stringify(path)}))`;
  const { stdout, exitCode } = await run(String(dir), ["--permission", `--allow-fs-read=${grant}`, "-e", script]);
  expect({ stdout, exitCode }).toEqual({ stdout: "true", exitCode: 0 });
});

test("the grants of a child name the directories of its parent, whatever its cwd", async () => {
  using dir = tempDir("permission-child-cwd", {
    "beside.txt": "",
    "a b/app.js": `
      const { spawnSync } = require("node:child_process");
      const source = 'for (const path of process.argv.slice(1)) console.log(process.permission.has("fs.read", path))';
      const { stdout } = spawnSync(process.execPath, ["-e", source, __filename, require("node:path").resolve("..", "beside.txt")], { cwd: "..", encoding: "utf8" });
      process.stdout.write(stdout);`,
  });
  const { stdout, exitCode } = await run(join(String(dir), "a b"), [
    "--permission",
    "--allow-child-process",
    "--allow-fs-read=.",
    "app.js",
  ]);
  expect({ stdout, exitCode }).toEqual({ stdout: "true\nfalse", exitCode: 0 });
});

test.each([
  ["dir", "true"],
  ["secret.txt", "false"],
])("the REPL asks for the history file that a URL names, with a grant for %s", async (grant, isWritten) => {
  using dir = tempDir("permission-history", files);
  const script = `
    const { PassThrough } = require("node:stream");
    const repl = require("node:repl").start({ input: new PassThrough(), output: new PassThrough() });
    repl.setupHistory({
      filePath: require("node:url").pathToFileURL("dir/history"),
      onHistoryFileLoaded() {
        console.log(require("node:fs").existsSync("dir/history"));
        repl.close();
      },
    });`;
  const args = ["--permission", "--allow-fs-read=*", `--allow-fs-write=${grant}`, "-e", script];
  const { stdout, exitCode } = await run(String(dir), args);
  expect({ stdout, exitCode }).toEqual({ stdout: isWritten, exitCode: 0 });
});

test("bun:sqlite in an executable opens a read-only database only with a grant", async () => {
  using db = new Database();
  db.run("CREATE TABLE a (b)");
  using dir = tempDir("permission-executable-sqlite", {
    "a.db": db.serialize(),
    "app.js": `
      import { Database } from "bun:sqlite";
      import { subscribe } from "node:diagnostics_channel";
      import embedded from "./a.db" with { type: "file" };
      let denials;
      subscribe("node:permission-model:fs", () => denials++);
      function open(path) {
        denials = 0;
        try {
          new Database(path, { readonly: true }).close();
          console.log("opened", denials);
        } catch (error) {
          console.log(error.code, denials);
        }
      }
      open(embedded);
      process.permission.drop("fs.read");
      for (const path of [embedded, "a.db", "missing.db"]) open(path);`,
  });
  const outfile = join(String(dir), isWindows ? "app.exe" : "app");
  const flags = "--compile-exec-argv=--permission --allow-fs-read=*";
  const build = await run(String(dir), ["build", "--compile", flags, "app.js", "--outfile", outfile]);
  expect(build).toMatchObject({ exitCode: 0 });

  await using proc = Bun.spawn({ cmd: [outfile], env: bunEnv, cwd: String(dir), stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim().split("\n"), stderr, exitCode }).toEqual({
    stdout: ["opened 0", ...Array(3).fill("ERR_ACCESS_DENIED 1")],
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent("FileSystemRouter#reload() throws and keeps its routes once fs.read is dropped", async () => {
  using dir = tempDir("permission-router", { "pages/a.js": "" });
  const reload = attempt(`Object.keys(router.reload().routes).join()`);
  const script = `
    const router = new Bun.FileSystemRouter({ dir: "pages", style: "nextjs" });
    ${reload}
    process.permission.drop("fs.read");
    ${reload}
    console.log(router.match("/a")?.name);`;
  expect(await run(String(dir), ["--permission", "--allow-fs-read=*", "-e", script])).toEqual({
    stdout: "allowed /a\nFileSystemRead\n/a",
    stderr: "",
    exitCode: 0,
  });
});

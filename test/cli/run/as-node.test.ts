import { describe, expect, test } from "bun:test";
import { once } from "events";
import { chmodSync, constants, copyFileSync, linkSync, readFileSync, symlinkSync } from "fs";
import { open } from "fs/promises";
import { mkfifo } from "mkfifo";
import { connect, type AddressInfo } from "net";
import { join, sep } from "path";
import { createServer } from "tls";
import { bunEnv, bunExe, fakeNodeRun, isDebug, isLinux, isMacOS, isWindows, tempDir, tls } from "../../harness";

describe("fake node cli", () => {
  test("the node cli actually works", () => {
    using temp = tempDir("fake-node", {
      "index.ts": "console.log(Bun.version)",
    });
    expect(fakeNodeRun(temp, join(String(temp), "index.ts")).stdout).toBe(Bun.version);
  });
  test.each([
    [["--experimental-default-type", "module"]],
    [["--experimental-default-type=nope"]],
    [["--experimental-wasm-nope"]],
    [["--harmony-nope"]],
    [["--experimental-wasm-jspi=false"]],
    [["--huge-max-old-generation-size=1"]],
  ])("%j is a bad option", args => {
    using temp = tempDir("fake-node", { "index.js": "" });
    expect(() => fakeNodeRun(temp, [...args, "index.js"])).toThrow(`bad option: ${args[0]}`);
  });
  test("an unused call of Symbol.for() runs", () => {
    using temp = tempDir("fake-node", {
      "index.cjs": `const original = Symbol.for, keys = [];
        Symbol.for = key => keys.push(key);
        Symbol.for("a");
        Symbol.for = original;
        console.log(keys.join());`,
    });
    expect(fakeNodeRun(temp, "index.cjs").stdout).toBe("a");
  });
  test("an enum member without an initializer counts on from a computed number", () => {
    using temp = tempDir("fake-node", {
      "index.ts": `const n = 2;
        let calls = 0, text = "a";
        enum Length { A = "abc".length, B, C, D = C * 2, E = 20, F }
        const enum Constant { "é" = n, B }
        enum Call { Call = ++calls, B }
        enum NotNumber { A = "a", B, C = text, D, E = 1n, F, G = Symbol(), H, I = null, J, K }
        console.log(Length.B, Length.C, Length.D, Length.F, Length[4], Constant.B, Call.B, calls);
        console.log([..."BDFHJK"].every(key => NotNumber[key] === undefined));
        console.log(new Bun.Transpiler({ loader: "ts" }).transformSync("enum E { A = n, B }").includes("+ 1"));`,
    });
    expect(fakeNodeRun(temp, "index.ts")).toEqual({ stdout: "4 5 10 21 B 3 2 1\ntrue\nfalse", stderr: "" });
  });
  test("ignores the feature flags of earlier versions of Node.js", () => {
    const flags = [
      "--experimental-async-context-frame",
      "--experimental-default-type=commonjs",
      "--experimental-default-type=module",
      "--experimental-network-imports",
      "--experimental-transform-types",
      "--experimental-transform-types=true",
      "--experimental-wasm-bigint",
      "--experimental-wasm-imported-strings",
      "--experimental-wasm-jspi",
      "--experimental-wasm-simd",
      "--experimental-wasm-stack-switching",
      "--experimental-wasm-threads",
      "--harmony-import-assertions",
      "--harmony_top_level_await",
      "--huge-max-old-generation-size",
      "--trace-atomics-wait",
    ];
    using temp = tempDir("fake-node", {
      "index.ts": `require("child_process").fork("child.ts");`,
      "child.ts": "enum A { B = 1 } console.log(A.B, ...process.execArgv);",
    });
    expect(fakeNodeRun(temp, [...flags, "index.ts"])).toEqual({ stdout: `1 ${flags.join(" ")}`, stderr: "" });
  });
  test.each(["--experimental-nope", "--experimental-permission", "--experimental-policy=a.json"])(
    "refuses %s",
    flag => {
      using temp = tempDir("fake-node", { "index.js": "" });
      expect(() => fakeNodeRun(temp, [flag, "index.js"])).toThrow(`bad option: ${flag}`);
    },
  );
  describe("the feature flags of earlier versions of Node.js", () => {
    const negated = ["--no-experimental-transform-types", "--no_harmony_top_level_await"];
    test("are ignored in their --no- forms", () => {
      using temp = tempDir("fake-node", { "index.js": "console.log(...process.execArgv);" });
      expect(fakeNodeRun(temp, [...negated, "index.js"])).toEqual({ stdout: negated.join(" "), stderr: "" });
    });

    test.concurrent.each([
      ["bun", "bun", [], "true"],
      ["the shim", "bun", ["--bun", "node"], "true"],
      ["node", "node", [], "ERR_WORKER_INVALID_EXEC_ARGV"],
    ])("given to a Worker of %s", async (_, argv0, args, result) => {
      const ignored = [...negated, "--experimental-wasm-jspi", "--experimental-transform-types"];
      const refused = ["--permission", "--experimental-permission", "--experimental-policy=a.json", "--no-nope"];
      using temp = tempDir("fake-node", {
        "worker.cjs": `require("worker_threads").parentPort.postMessage(globalThis.preloaded);`,
        "preload.cjs": "globalThis.preloaded = true;",
        "index.mjs": `import { once } from "events";
          import { Worker } from "worker_threads";
          const run = async options => once(new Worker("./worker.cjs", options), "message");
          for (const last of ["--require=./preload.cjs", ...${JSON.stringify(refused)}]) {
            const execArgv = [...${JSON.stringify(ignored)}, last];
            const runs = [{ execArgv }, { env: { NODE_OPTIONS: execArgv.join(" ") } }].map(run);
            console.log((await Promise.allSettled(runs)).map(it => it.value ?? it.reason.code).join());
          }`,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), ...args, "index.mjs"],
        argv0: args.length ? undefined : argv0,
        cwd: String(temp),
        env: bunEnv,
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({
        stdout: [result, ...refused.map(() => "ERR_WORKER_INVALID_EXEC_ARGV")].map(it => `${it},${it}\n`).join(""),
        stderr: "",
        exitCode: 0,
      });
    });
  });
  test("doesnt resolve bins", () => {
    using temp = tempDir("fake-node", {
      "vite.js": "console.log('pass')",
      "node_modules/.bin/vite": "#!/usr/bin/sh\necho fail && exit 1",
    });
    expect(fakeNodeRun(temp, "vite").stdout).toBe("pass");
  });
  test("doesnt resolve scripts", () => {
    using temp = tempDir("fake-node", {
      "vite.js": "console.log('pass')",
      "package.json": '{"scripts":{"vite":"echo fail && exit 1"}}',
    });
    expect(fakeNodeRun(temp, "vite").stdout).toBe("pass");
  });
  test("can run a script named run.js", () => {
    using temp = tempDir("fake-node", {
      "run.js": "console.log('pass')",
      "run/index.js": "console.log('fail')",
      "node_modules/run/index.js": "console.log('fail')",
    });
    expect(fakeNodeRun(temp, "run").stdout).toBe("pass");
  });
  // A Windows command line is too short for a path longer than the path buffer.
  test.skipIf(isWindows)("reports module not found for a relative script path longer than PATH_MAX", () => {
    using temp = tempDir("fake-node-long", {});
    // The second is also past the length at which the resolver is not asked.
    for (const names of [21, 42]) {
      const long = Array(names).fill(Buffer.alloc(200, "a").toString()).join("/") + ".js";
      const { exitCode, stdout, stderr } = Bun.spawnSync({
        cmd: [bunExe(), "--bun", "node", long],
        cwd: String(temp),
        env: { ...bunEnv, NODE_ENV: undefined },
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(stdout.toString()).toBe("");
      expect(stderr.toString().split("\n")[0]).toBe(`Error: Cannot find module '${join(String(temp), long)}' {`);
      expect(exitCode).toBe(1);
    }
  });
  describe("entrypoint file extension picking", () => {
    // Bun supports JSX and TS, and node doesnt, so our behavior here differs a bit
    // Hopefully these priorization rules will not break any node apps.
    test("picks tsx over any other ext", () => {
      using temp = tempDir("fake-node", {
        "build.js": "console.log('fail (build.js)')",
        "build.jsx": "console.log('fail (build.jsx)')",
        "build.cjs": "console.log('fail (build.cjs)')",
        "build.mjs": "console.log('fail (build.mjs)')",
        "build.ts": "console.log('fail (build.ts)')",
        "build.cts": "console.log('fail (build.cts)')",
        "build.mts": "console.log('fail (build.mts)')",
        "build.tsx": "console.log('pass')",
      });
      expect(fakeNodeRun(temp, "build").stdout).toBe("pass");
    });
    test("picks jsx over ts", () => {
      using temp = tempDir("fake-node", {
        "build.js": "console.log('fail (build.js)')",
        "build.jsx": "console.log('pass')",
        "build.cjs": "console.log('fail (build.cjs)')",
        "build.mjs": "console.log('fail (build.mjs)')",
        "build.ts": "console.log('fail (build.ts)')",
        "build.cts": "console.log('fail (build.cts)')",
        "build.mts": "console.log('fail (build.mts)')",
      });
      expect(fakeNodeRun(temp, "build").stdout).toBe("pass");
    });
    test("picks mts over ts", () => {
      using temp = tempDir("fake-node", {
        "build.js": "console.log('fail (build.js)')",
        "build.cjs": "console.log('fail (build.cjs)')",
        "build.mjs": "console.log('fail (build.mjs)')",
        "build.ts": "console.log('fail (build.ts)')",
        "build.cts": "console.log('fail (build.cts)')",
        "build.mts": "console.log('pass')",
      });
      expect(fakeNodeRun(temp, "build").stdout).toBe("pass");
    });
    test("picks ts over js/cjs/etc", () => {
      using temp = tempDir("fake-node", {
        "build.js": "console.log('fail (build.js)')",
        "build.cjs": "console.log('fail (build.cjs)')",
        "build.mjs": "console.log('fail (build.mjs)')",
        "build.ts": "console.log('pass')",
        "build.cts": "console.log('fail (build.cts)')",
      });
      expect(fakeNodeRun(temp, "build").stdout).toBe("pass");
    });
  });

  test("node -e ", () => {
    using temp = tempDir("fake-node", {});
    expect(fakeNodeRun(temp, ["-e", "console.log('pass')"]).stdout).toBe("pass");
  });

  test("process args work", () => {
    using temp = tempDir("fake-node", {
      "index.js": "console.log(JSON.stringify(process.argv.slice(1)))",
    });
    expect(fakeNodeRun(temp, ["index", "a", "b", "c"]).stdout).toBe(
      // note: no extension here is INTENTIONAL
      JSON.stringify([join(String(temp), "index"), "a", "b", "c"]),
    );
  });

  test("a call in tail position keeps the frame of its caller", () => {
    using temp = tempDir("fake-node", {
      "index.js": `
        "use strict";
        const inner = () => new Error().stack.includes("at outer ");
        function outer() { return inner(); }
        console.log(outer() ? "kept" : "dropped");
      `,
    });
    expect(fakeNodeRun(temp, ["index.js"])).toEqual({ stdout: "kept", stderr: "" });
  });

  test.each([
    ["console.log(1)", "1\n"],
    ["", ""],
  ])("no args with piped stdin runs it: %j", (stdin, stdout) => {
    using temp = tempDir("fake-node", {});
    const result = Bun.spawnSync([bunExe(), "--bun", "node"], {
      cwd: temp,
      env: { ...bunEnv, NODE_ENV: undefined },
      stdin: Buffer.from(stdin),
    });
    expect({ stdout: result.stdout.toString(), stderr: result.stderr.toString() }).toEqual({ stdout, stderr: "" });
    expect(result.success).toBe(true);
  });
});

describe.concurrent("a restriction of Node.js that Bun does not have", () => {
  async function run(args: string[], env: Record<string, string | undefined> = {}) {
    using dir = tempDir("restrictions", {
      "ran.test.js": `console.log("ran");`,
      "certs/ca.pem": tls.cert,
      "package.json": JSON.stringify({ scripts: { show: "echo $NODE_OPTIONS" } }),
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...args],
      cwd: String(dir),
      env: { ...bunEnv, ...env },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  const refused = (flag: string) => ({
    stdout: "",
    stderr: `error: Bun does not support ${flag}\nnote: the program would run without this restriction\n`,
    exitCode: 1,
  });
  const ran = { stdout: "ran\n", stderr: "", exitCode: 0 };
  const asNode = ["--silent", "--bun", "node"];

  test.each([
    "--experimental-permission",
    "--experimental_permission",
    "--experimental-policy=policy.json",
    "--policy-integrity=sha384-x",
    "--enable-fips",
    "--force-fips",
    "--force_fips",
  ])("%s is refused", async flag => {
    expect(await run([flag, "ran.test.js"])).toEqual(refused(flag.split("=")[0].replace("_", "-")));
  });

  test.each([
    "run --enable-fips ran.test.js",
    "--enable-fips run ran.test.js",
    "--silent --bun node --enable-fips ran.test.js",
    "test --enable-fips",
    "build --enable-fips ran.test.js",
    "exec --enable-fips pwd",
    "repl --enable-fips -e 1",
    "--enable-fips -p 1",
    "--no-enable-fips --enable-fips ran.test.js",
  ])("bun %s", async command => {
    expect(await run(command.split(" "))).toEqual(refused("--enable-fips"));
  });

  test("in BUN_OPTIONS", async () => {
    expect(await run(["ran.test.js"], { BUN_OPTIONS: "--force-fips" })).toEqual(refused("--force-fips"));
  });

  test.each([`--no-warnings "--force-fips"`, `--force"-fips"`])(
    "in the NODE_OPTIONS %j of `node`",
    async NODE_OPTIONS => {
      expect(await run([...asNode, "ran.test.js"], { NODE_OPTIONS })).toEqual(refused("--force-fips"));
    },
  );

  test.each(["--experimental-permission", "--experimental-policy=policy.json", "--policy-integrity=sha384-x"])(
    "%s is not skipped as an unknown option in the NODE_OPTIONS of `node`",
    async NODE_OPTIONS => {
      expect(await run([...asNode, "ran.test.js"], { NODE_OPTIONS })).toEqual({
        stdout: "",
        stderr: expect.stringContaining(NODE_OPTIONS.replace(/=.*/, "=") + " is not allowed in NODE_OPTIONS"),
        exitCode: 9,
      });
    },
  );

  test("--no-enable-fips takes the flag back", async () => {
    expect(await run([...asNode, "--no-enable-fips", "ran.test.js"], { NODE_OPTIONS: "--enable-fips" })).toEqual(ran);
  });

  test("`bun` refuses the flag on its command line, and leaves the one in NODE_OPTIONS to Node.js", async () => {
    const env = { NODE_OPTIONS: "--enable-fips" };
    expect(await Promise.all([run(["ran.test.js"], env), run(["--enable-fips", "ran.test.js"], env)])).toEqual([
      ran,
      refused("--enable-fips"),
    ]);
  });

  test("a cipher list in NODE_OPTIONS that selects nothing stops `node`, and `bun` warns", async () => {
    const env = { NODE_OPTIONS: "--tls-cipher-list=x" };
    const invalid = { stdout: "", stderr: expect.stringContaining("Invalid value for --tls-cipher-list"), exitCode: 1 };
    expect(
      await Promise.all([
        run([...asNode, "ran.test.js"], env),
        run(["--tls-cipher-list=y", "ran.test.js"], env),
        run(["ran.test.js"], env),
      ]),
    ).toEqual([
      invalid,
      invalid,
      { ...ran, stderr: "warn: the --tls-cipher-list of NODE_OPTIONS has no effect in Bun\n" },
    ]);
  });

  test.each([`--title=--force-fips`, `--title "a \\" --force-fips"`])(
    "a value in the NODE_OPTIONS %j is no flag",
    async NODE_OPTIONS => {
      expect(await run([...asNode, "ran.test.js"], { NODE_OPTIONS })).toEqual(ran);
    },
  );

  test.each([
    [`--no-warnings\t--force-fips`, "--no-warnings\t--force-fips is not allowed in NODE_OPTIONS"],
    [`--title="x --force-fips`, "invalid value for NODE_OPTIONS (unterminated string)"],
  ])("the NODE_OPTIONS %j are split like in Node.js", async (NODE_OPTIONS, error) => {
    expect(await run([...asNode, "ran.test.js"], { NODE_OPTIONS })).toEqual({
      stdout: "",
      stderr: expect.stringContaining(error),
      exitCode: 9,
    });
  });

  const dlopen = `try { process.dlopen({ exports: {} }, "/none.node"); } catch (e) { e.code }`;
  const applied = [
    ["--tls-min-v1.3", "tls.DEFAULT_MIN_VERSION", "TLSv1.3"],
    ["--tls-cipher-list=AES128-SHA", `tls.DEFAULT_CIPHERS.split(":").slice(3).join()`, "AES128-SHA"],
    ["--no-addons", dlopen, "ERR_DLOPEN_DISABLED"],
    ["--disallow-code-generation-from-strings", `try { eval("1") } catch (e) { e.name }`, "EvalError"],
  ];
  test.each(applied)("%s in the NODE_OPTIONS of `node` applies", async (NODE_OPTIONS, script, expected) => {
    const result = await run([...asNode, "-p", script], { NODE_OPTIONS });
    expect(result).toEqual({ stdout: expected + "\n", stderr: "", exitCode: 0 });
  });

  test.each(applied)("%s applies with underscores", async (flag, script, expected) => {
    const spelled = flag.replace(/(?<=^--[^=]+)-/g, "_");
    expect(await run([spelled, "-p", script])).toEqual({ stdout: expected + "\n", stderr: "", exitCode: 0 });
  });

  // Only the system store of Linux has every file of $SSL_CERT_DIR.
  describe.skipIf(!isLinux)("the CA store", () => {
    const store = `const ids = tls.getCACertificates("default").map(pem => new crypto.X509Certificate(pem).fingerprint);
      !ids.length ? "openssl" : ids.includes(new crypto.X509Certificate(fs.readFileSync("certs/ca.pem")).fingerprint) ? "system" : "bundled"`;
    test.each([
      ["--use-openssl-ca", [], "openssl"],
      ["--use_openssl_ca", ["--use-openssl-ca"], "openssl"],
      ["--use-system-ca", [], "system"],
      ["--use-bundled-ca", [], "bundled"],
      ["--use-bundled-ca", ["--use-system-ca"], "system"],
      ["--use-system-ca --no-use-system-ca", [], "bundled"],
      ["--use-system-ca", ["--no-use-system-ca"], "bundled"],
      ["--use-system-ca", ["--no_use_system_ca"], "bundled"],
      ["--use-openssl-ca --no_use_openssl_ca", [], "bundled"],
      ["", ["--use-bundled-ca", "--use-system-ca"], "system"],
      ["", ["--use-system-ca", "--no-use-system-ca", "--use-bundled-ca"], "bundled"],
      ["", ["--use-openssl-ca", "--no_use_openssl_ca"], "bundled"],
      ["", ["--use-system-ca", "--no-use-openssl-ca"], "system"],
    ])("of `node` with the NODE_OPTIONS %j and %j is %s", async (NODE_OPTIONS, flags, expected) => {
      const env = {
        NODE_OPTIONS,
        SSL_CERT_DIR: "certs",
        NODE_EXTRA_CA_CERTS: undefined,
        NODE_USE_SYSTEM_CA: undefined,
      };
      const result = await run([...asNode, ...flags, "-p", store], env);
      expect(result).toEqual({ stdout: expected + "\n", stderr: "", exitCode: 0 });
    });
  });

  test("--use-openssl-ca in the NODE_OPTIONS of `node` refuses another CA store", async () => {
    expect(await run([...asNode, "--use-bundled-ca", "ran.test.js"], { NODE_OPTIONS: "--use-openssl-ca" })).toEqual({
      stdout: "",
      stderr: expect.stringContaining("either --use-openssl-ca or --use-bundled-ca can be used, not both"),
      exitCode: 9,
    });
  });

  test("in NODE_OPTIONS, is passed on to a script", async () => {
    const result = await run(["--silent", "run", "show"], { NODE_OPTIONS: "--force-fips" });
    expect(result).toEqual({ stdout: "--force-fips\n", stderr: "", exitCode: 0 });
  });

  test.each(["ran.test.js --force-fips", "run ran.test.js --force-fips", "--force-fipsy ran.test.js"])(
    "is not in bun %s",
    async command => {
      expect(await run(command.split(" "))).toEqual({ stdout: "ran\n", stderr: "", exitCode: 0 });
    },
  );

  test("--secure-heap=0 asks for nothing", async () => {
    expect(await run(["--secure-heap=0", "ran.test.js"])).toEqual(ran);
  });

  test("--secure-heap says that it does nothing", async () => {
    expect(await run(["--secure-heap=4096", "ran.test.js"])).toEqual({
      ...ran,
      stderr: "warn: --secure-heap has no effect in Bun\n",
    });
  });

  test.each([
    "--permission",
    "--force-fips",
    "--experimental-policy=x",
    "--tls-cipher-list=x",
    "--use-openssl-ca",
    "--zero-fill-buffers",
  ])("%s in the execArgv of a Worker", async flag => {
    const script = `try { new worker_threads.Worker("./ran.test.js", { execArgv: ["${flag}"] }); } catch (e) { console.log(e.code); }`;
    expect(await run(["-e", script])).toEqual({ stdout: "ERR_WORKER_INVALID_EXEC_ARGV\n", stderr: "", exitCode: 0 });
  });

  test.each([
    ["--no-addons", `process.dlopen({ exports: {} }, "/none.node")`, "ERR_DLOPEN_DISABLED"],
    ["--no-ffi-cc", `require("bun:ffi").cc({ source: "none.c" })`, "ERR_FFI_CC_DISABLED"],
  ])("%s after the value of another flag in the execArgv of a Worker", async (flag, load, code) => {
    const worker = `try { ${load}; } catch (e) { console.log(e.code); }`;
    const options = { eval: true, execArgv: ["--require", "node:fs", flag] };
    const script = `new worker_threads.Worker(${JSON.stringify(worker)}, ${JSON.stringify(options)})`;
    expect(await run(["-e", script])).toEqual({ stdout: code + "\n", stderr: "", exitCode: 0 });
  });

  test.each([
    ["--no_addons", `process.dlopen({ exports: {} }, "/none.node")`, "ERR_DLOPEN_DISABLED"],
    ["--no-addons=true", `process.dlopen({ exports: {} }, "/none.node")`, "ERR_DLOPEN_DISABLED"],
    ["--no-ffi-cc=true", `require("bun:ffi").cc({ source: "none.c" })`, "ERR_FFI_CC_DISABLED"],
  ])("%s in the execArgv of a Worker applies", async (flag, load, code) => {
    const worker = `try { ${load}; } catch (e) { console.log(e.code); }`;
    const options = { eval: true, execArgv: [flag] };
    const script = `new worker_threads.Worker(${JSON.stringify(worker)}, ${JSON.stringify(options)})`;
    expect(await run(["-e", script])).toEqual({ stdout: code + "\n", stderr: "", exitCode: 0 });
  });

  test.each(["--use-openssl-ca", "--zero-fill-buffers", "--tls-cipher-list=ECDHE-RSA-AES128-GCM-SHA256"])(
    "a Worker can repeat the restriction %s of its process",
    async flag => {
      const script = `new worker_threads.Worker("./ran.test.js", { execArgv: ["${flag}"] })`;
      expect(await run([flag, "-e", script])).toEqual({ stdout: "ran\n", stderr: "", exitCode: 0 });
    },
  );
});

test.concurrent.each([
  [["--network-family-autoselection-attempt-timeout=25.9"], "25"],
  [["--network-family-autoselection-attempt-timeout", "25.9"], "25"],
  [["--network-family-autoselection-attempt-timeout=3000000000"], "500"],
])("node:net loads with %j", async (flags, timeout) => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...flags, "-e", `console.log(require("net").getDefaultAutoSelectFamilyAttemptTimeout() + "")`],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: timeout + "\n", stderr: "", exitCode: 0 });
});

test.concurrent.each(["--tls-keylog", "--network-family-autoselection-attempt-timeout"])(
  "%s takes the next argument as its value",
  async flag => {
    using dir = tempDir("node-net-flags", {
      "value.mjs": `throw new Error("ran the flag's value as the script");`,
      "app.mjs": `console.log(JSON.stringify({ argv: process.argv.slice(2), execArgv: process.execArgv }));`,
    });
    for (const launcher of [[], ["run"], ["--bun", "node"]]) {
      await using proc = Bun.spawn({
        cmd: [bunExe(), ...launcher, flag, "./value.mjs", "app.mjs", "scriptarg"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
        stdout: JSON.stringify({ argv: ["scriptarg"], execArgv: [flag, "./value.mjs"] }),
        stderr: "",
        exitCode: 0,
      });
    }
  },
);

describe.concurrent("NODE_OPTIONS", () => {
  async function run(NODE_OPTIONS: string, ...args: string[]) {
    using dir = tempDir("node-options", {
      "pre load.js": `console.log("preloaded");`,
      "package.json": JSON.stringify({
        name: "root",
        scripts: { show: "echo $NODE_OPTIONS", "file.js": "echo script" },
      }),
      "file.js": `console.log("file");`,
      "bare.ts": `console.log("bare");`,
      "show.sh": "echo $NODE_OPTIONS",
      "sub/keep": "",
      "node_modules/.bin/tool": "#!/bin/sh\necho $NODE_OPTIONS",
    });
    chmodSync(join(String(dir), "node_modules/.bin/tool"), 0o755);
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...args],
      env: { ...bunEnv, NODE_OPTIONS },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr: stderr.replaceAll(bunExe(), "bun").replaceAll("\r\n", "\n"), exitCode };
  }

  test("is applied and stays out of process.execArgv", async () => {
    expect(await run(`--require "./pre load.js" --title=abc`, "-p", "process.title + process.execArgv.length")).toEqual(
      {
        stdout: "preloaded\nabc2\n",
        stderr: "",
        exitCode: 0,
      },
    );
  });

  test("the command line wins", async () => {
    const { stdout, stderr } = await run(
      "--no_warnings --max-http-header-size=1",
      ...["--warnings", "--max-http-header-size=2", "-e", "process.emitWarning('w'); console.log(http.maxHeaderSize)"],
    );
    expect(stdout).toBe("2\n");
    expect(stderr).toContain("Warning: w");
  });

  test("the words of a script that follow -e are skipped", async () => {
    expect(await run("-e a -- --help --title=abc", "-p", "process.title")).toEqual({
      stdout: "abc\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.each([
    "--abort-on-uncaught-exception",
    "--enable-source-maps",
    "--experimental-require-module",
    "--no-use-system-ca",
    "--no_addons",
    "--no_env_file",
    "--report-compact",
    "--trace-sync-io",
  ])("the value in %s=1 is ignored", async flag => {
    expect(await run("", `${flag}=1`, "-p", "1")).toEqual({ stdout: "1\n", stderr: "", exitCode: 0 });
  });

  test.each([
    ["install"],
    ["pm", "cache"],
    ["exec", "exit 0"],
    ["build", "a.js"],
    ["x", "--help"],
    ["upgrade", "--help"],
  ])("BUN_OPTIONS=--enable-source-maps=1 bun %s", async (...args) => {
    using dir = tempDir("bun-options-value", { "package.json": "{}", "a.js": "" });
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...args],
      cwd: String(dir),
      env: { ...bunEnv, BUN_OPTIONS: "--enable-source-maps=1 --no-use-system-ca=1 --trace-sync-io=0" },
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).not.toContain("does not take a value");
    expect(exitCode).toBe(0);
  });

  test.each([
    ["--no_env_file=false", "process.env.A", "1"],
    ["--expose_gc=false", "typeof gc", "undefined"],
    ["--entry_url=1 --no_experimental_websocket=1", "typeof WebSocket", "undefined"],
  ])("bun %s -p %j", async (flags, source, expected) => {
    using dir = tempDir("flag-with-value", { ".env": "A=1" });
    await using proc = Bun.spawn({ cmd: [bunExe(), ...flags.split(" "), "-p", source], cwd: String(dir), env: bunEnv });
    expect([await proc.stdout.text(), await proc.exited]).toEqual([expected + "\n", 0]);
  });

  test.each(["--abort-on-uncaught-exception=false", "--jitless=false"])("%s is no option", async flag => {
    for (const [argv0, NODE_OPTIONS, args, exitCode] of [
      ["bun", "", [flag], 1],
      ["bun", flag, [], 1],
      ["node", "", [flag], 9],
      ["node", flag, [], 9],
    ] as const) {
      await using proc = Bun.spawn({
        cmd: [bunExe(), ...args, "-e", `console.log(typeof WebAssembly); throw 1`],
        argv0,
        env: { ...bunEnv, NODE_OPTIONS },
        stderr: "ignore",
      });
      expect([await proc.stdout.text(), await proc.exited]).toEqual([exitCode === 1 ? "object\n" : "", exitCode]);
    }
  });

  test("--permission=0 is --permission", async () => {
    const { stdout } = await run("", "--permission=0", "-p", "process.permission.has('fs.read')");
    expect(stdout).toBe("false\n");
  });

  test("options of other Node versions are skipped", async () => {
    expect(await run("--not-an-option value --no-experimental-fetch --title=abc", "-p", "process.title")).toEqual({
      stdout: "abc\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("an option that Node does not allow there is refused", async () => {
    const { stdout, stderr, exitCode } = await run("--run=show", "-p", "1");
    expect(stderr).toEndWith(": --run= is not allowed in NODE_OPTIONS\n");
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 9 });
  });

  describe.each([
    [["--bun"]],
    [["-b"]],
    [["--smol", "--no-install", "--silent"]],
    [["-i"]],
    [["--env-file=.env.a", "--env-file-if-exists=.env.b"]],
    [["--no-env-file"]],
    [["--loader", ".a:text"]],
    [["-l=.a:text"]],
    [["--define", "A:1", "-d", "B:2"]],
    [["--preload", "./empty.js", "-r", "./empty.js"]],
    [["--config=bunfig.toml"]],
    [["--title", "name", "--zero-fill-buffers", "--expose-gc", "--stack-trace-limit=5", "--max-old-space-size=512"]],
    [["--no-experimental-fetch", "--not-an-option"]],
    [["--eval", `require("./main.js")`]],
    [[`-e=require( "./main.js")`]],
  ])("process.execArgv of bun %j can be handed on", flags => {
    test.each(["env of a Worker", "env of a child", "env of node", "env of a child's Worker", "execArgv of a Worker"])(
      "in the %s",
      async way => {
        using dir = tempDir("exec-argv-handed-on", {
          ".env.a": "",
          "bunfig.toml": "",
          "empty.js": "",
          "last.js": `globalThis.last = "applied";`,
          "leaf.js": `console.log(globalThis.last);`,
          "nested.js": `new (require("worker_threads").Worker)("./leaf.js", {
            env: { ...process.env, NODE_OPTIONS: process.env.NODE_OPTIONS + " --no-warnings" },
          });`,
          "main.js": `
            const { Worker } = require("worker_threads");
            const { spawnSync } = require("child_process");
            const last = "--require=./last.js";
            // As Next.js writes them, and as they are.
            const rewritten = [];
            for (const it of require("util").parseArgs({ args: process.execArgv, strict: false, tokens: true }).tokens) {
              if (it.kind === "positional") rewritten.push(rewritten.pop() + "=" + it.value);
              else rewritten.push("--" + it.name + (it.value === undefined ? "" : "=" + it.value));
            }
            (async () => {
              for (const words of [rewritten, process.execArgv]) {
                const env = { ...process.env, NODE_OPTIONS: [...words, last].map(it => JSON.stringify(it)).join(" ") };
                const spawn = (...args) => spawnSync(process.execPath, args, { env, stdio: "inherit" });
                const worker = options => require("events").once(new Worker("./leaf.js", options), "exit");
                await {
                  "env of a Worker": () => worker({ env }),
                  "env of a child": () => spawn("leaf.js"),
                  "env of node": () => spawn("--bun", "run", "--silent", "node", "leaf.js"),
                  "env of a child's Worker": () => spawn("nested.js"),
                  "execArgv of a Worker": () => worker({ execArgv: [...process.execArgv, last] }),
                }[process.env.WAY]();
              }
            })();`,
        });
        await using proc = Bun.spawn({
          cmd: [bunExe(), ...flags, ...(flags[0] === "--eval" ? [] : ["main.js"])],
          env: { ...bunEnv, WAY: way },
          cwd: String(dir),
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ stdout, stderr, exitCode }).toEqual({ stdout: "applied\napplied\n", stderr: "", exitCode: 0 });
      },
    );
  });

  test.each([
    [{ env: { NODE_OPTIONS: "--title=a" } }, "NODE_OPTIONS env variable: --title= is not allowed in NODE_OPTIONS"],
    [{ env: { NODE_OPTIONS: "--other" } }, "NODE_OPTIONS env variable: --other is not allowed in NODE_OPTIONS"],
    [{ execArgv: ["--stack-trace-limit=6"] }, "execArgv flags: --stack-trace-limit=6"],
    [
      { execArgv: ["--disallow-code-generation-from-strings"] },
      "execArgv flags: --disallow-code-generation-from-strings",
    ],
  ])("a Worker is refused %j", async (options, message) => {
    const { stdout } = await run(
      "",
      ...["--stack-trace-limit=5", "--disallow-code-generation-from-strings", "-e"],
      `try { new worker_threads.Worker("./file.js", ${JSON.stringify(options)}) } catch (e) { console.log(e.message) }`,
    );
    expect(stdout).toBe(`Initiated Worker with invalid ${message}\n`);
  });

  test("a Worker takes a -flag=value that the process was given", async () => {
    const { stdout } = await run(
      "-stack-size=2000",
      "-e",
      `new worker_threads.Worker("./file.js", { env: { NODE_OPTIONS: "-stack-size=2000 --no-warnings" } })`,
    );
    expect(stdout).toBe("file\n");
  });

  describe.each(["--run=show", "--permission", "--allow-net", "--require=./none.js", "--unhandled-rejections=x"])(
    "%s is only passed on by what runs no JavaScript itself",
    options => {
      // They would run scripts and macros without the restrictions.
      const isRefused = (command: string) =>
        options === "--permission" && /^(exec|install|build|pm) /.test(command + " ");
      // The shell of these is `bun exec` on Windows.
      const isShellRefused = (command: string) =>
        isWindows && options === "--permission" && /--filter|--parallel/.test(command);
      test.each([
        "run show",
        "show",
        "--silent run show",
        "--cwd=sub run show",
        "run --shell=bun show",
        "--filter=root show",
        "run --parallel show",
        "show.sh",
        "run ./show.sh",
        "exec ./show.sh",
        "exec --no-env-file ./show.sh",
        ...(isWindows ? [] : ["tool", "run tool", "x tool"]),
      ])("bun %s", async command => {
        const args = command.split(" ");
        if (args[0] === "exec") args[args.length - 1] = "echo $NODE_OPTIONS";
        const { stdout, stderr, exitCode } = await run(options, ...args);
        if (isShellRefused(command)) {
          expect(stdout + stderr).toContain("--permission can't be used with this command");
          return expect(exitCode).toBe(1);
        }
        if (isRefused(command)) return expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 1 });
        expect(stdout).toContain(options);
        expect(exitCode).toBe(0);
      });

      test.each(["--version", "--help", "run", "run file.js", "install", "build file.js", "pm pkg get name"])(
        "bun %s",
        async command => {
          expect(await run(options, ...command.split(" "))).toMatchObject({ exitCode: isRefused(command) ? 1 : 0 });
        },
      );
    },
  );

  test("the security scanner of an install only passes it on", async () => {
    using dir = tempDir("node-options-scanner", {
      "package.json": JSON.stringify({ dependencies: { dep: "file:dep" } }),
      "dep/package.json": JSON.stringify({ name: "dep", version: "1.0.0" }),
      "bunfig.toml": `[install.security]\nscanner = "./scanner.js"`,
      "scanner.js": `export const scanner = { version: "1", scan: () => (console.log(process.env.NODE_OPTIONS), []) };`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "install"],
      env: { ...bunEnv, NODE_OPTIONS: "--run=show" },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "inherit",
    });
    expect(await proc.stdout.text()).toContain("--run=show");
    expect(await proc.exited).toBe(0);
  });

  test.each(["file.js", "./file.js", "run ./file.js", "bare", "run bare", "run bare.ts", "--cwd=sub ../file.js"])(
    "bun %s reads it",
    async command => {
      expect(await run("--run=show", ...command.split(" "))).toMatchObject({ stdout: "", exitCode: 9 });
    },
  );

  test("a Node option that Bun has no use for still takes its value", async () => {
    expect(await run("", "--icu-data-dir", "dir", "-p", "JSON.stringify(process.execArgv.slice(0, 2))")).toEqual({
      stdout: `["--icu-data-dir","dir"]\n`,
      stderr: "",
      exitCode: 0,
    });
  });
});

describe.concurrent("started as node", () => {
  /** The same kind of link as `bun --bun` puts in PATH. */
  function linkNode(dir: string) {
    const link = join(dir, isWindows ? "node.exe" : "node");
    if (!isWindows) symlinkSync(bunExe(), link);
    else {
      try {
        linkSync(bunExe(), link);
      } catch {
        copyFileSync(bunExe(), link);
      }
    }
    return link;
  }

  async function node(files: Record<string, string>, args: string[], stdin?: string, env = {}) {
    using dir = tempDir("as-node", { "bin/.keep": "", ...files });
    const link = linkNode(join(String(dir), "bin"));
    await using proc = Bun.spawn({
      cmd: [link, ...args],
      cwd: String(dir),
      env: { ...bunEnv, ...env },
      stdin: stdin === undefined ? "ignore" : Buffer.from(stdin),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const clean = (text: string) =>
      text
        .replaceAll(link, "<node>")
        .replaceAll(String(dir), "<dir>")
        .replaceAll(JSON.stringify(dir + sep).slice(1, -1), "<dir>/")
        .replaceAll("\\", "/")
        .replaceAll("\r\n", "\n");
    return { stdout: clean(stdout), stderr: clean(stderr), exitCode };
  }

  test("advanced IPC and v8.serialize() write the own properties of a URL, and of classes like it", async () => {
    const files = {
      "child.js": `process.once("message", message => process.send(message, () => process.disconnect()));`,
      "main.js": `
        const { serialize, deserialize } = require("v8");
        const url = Object.assign(new URL("http://localhost/"), { own: 1 });
        const values = [url, url, url.searchParams, new Headers({ a: "b" }), new AbortController(), AbortSignal.abort(), new EventTarget()];
        const show = copy => console.log(JSON.stringify([copy[0] === copy[1], ...copy.slice(1)]));
        show(deserialize(serialize(values)));
        const child = require("child_process").fork("child.js", { serialization: "advanced" });
        require("assert").throws(() => child.send(new WeakMap()), /could not be cloned/);
        child.on("message", show).send(values);`,
    };
    const line = `[true,{"own":1},{},{},{},{},{}]\n`;
    expect(await node(files, ["main.js"])).toEqual({ stdout: line + line, stderr: "", exitCode: 0 });
  });

  test.each([
    [["-v"], `${process.version}\n`],
    [["--version"], `${process.version}\n`],
    [["-p", "[1, { a: 'b' }]"], "[ 1, { a: 'b' } ]\n"],
    [["-pe", "process.argv.slice(1).join()", "a", "--", "b"], "a,--,b\n"],
    [["-p", "process.execArgv.length", "--", "-x"], "2\n"],
    [["-p", "__filename + __dirname + module.id"], "[eval].[eval]\n"],
    [["-p", "var a = 1; globalThis.a"], "1\n"],
    [["-p", "let a: number = 1; a"], "1\n"],
    [["-e", "import os from 'node:os'; console.log(typeof os)"], "object\n"],
    [["-e", "import('node:os').then(os => console.log(typeof os))"], "object\n"],
    [["--harmony", "--no-opt", "--max_lazy", "--smol", "-p", "1"], "1\n"],
  ])("node %j", async (args, stdout) => {
    expect(await node({}, args)).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  test.each([
    [["--nope"], "<node>: bad option: --nope\n"],
    [["--experimental-transform-types"], "<node>: bad option: --experimental-transform-types\n"],
    [["--env-file=nope", "-p", "1"], "<node>: nope: not found\n"],
  ])("refuses node %j", async (args, stderr) => {
    expect(await node({}, args)).toEqual({ stdout: "", stderr, exitCode: 9 });
  });

  test.each(["./a.js", "node:zlib"])("require(%j) refuses the format wasm of a load hook", async specifier => {
    const source = `require("module").registerHooks({
      load: () => ({ format: "wasm", source: new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]), shortCircuit: true }),
    });
    try { require(${JSON.stringify(specifier)}); } catch (error) { console.log(error.code); }`;
    expect(await node({ "a.js": "", "main.js": source }, ["main.js"])).toEqual({
      stdout: "ERR_UNKNOWN_MODULE_FORMAT\n",
      stderr: "",
      exitCode: 0,
    });
  });

  // These need sh, /dev/null and a FIFO.
  describe.skipIf(isWindows).each([[[]], [["--check"]]])("a script on stdin, with %j", flags => {
    async function run(stdin: number) {
      using dir = tempDir("stdin-script", {});
      symlinkSync(bunExe(), join(String(dir), "node"));
      await using proc = Bun.spawn({
        // spawn() makes the standard streams block.
        cmd: ["sh", "-c", 'exec "$0" "$@" <&3', join(String(dir), "node"), ...flags],
        env: bunEnv,
        stdio: ["ignore", "pipe", "pipe", stdin],
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr, exitCode };
    }

    test("fails if it cannot be read", async () => {
      await using file = await open("/dev/null", "w");
      expect(await run(file.fd)).toEqual({ stdout: "", stderr: expect.stringContaining("EBADF"), exitCode: 1 });
    });

    test("is empty if it is a directory", async () => {
      await using directory = await open(import.meta.dir);
      expect(await run(directory.fd)).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    });

    test("is read to the end of a pipe that does not block", async () => {
      using dir = tempDir("stdin-fifo", {});
      const fifo = join(String(dir), "fifo");
      mkfifo(fifo);
      await using reader = await open(fifo, constants.O_RDONLY | constants.O_NONBLOCK);
      await using writer = await open(fifo, "w");
      await writer.write("/*");
      const result = run(reader.fd);
      await reader.close();
      // More than the pipe holds, in small writes, so that the child finds it empty.
      for (let i = 0; i < 256; i++) await writer.write(Buffer.alloc(512, " "));
      await writer.write('*/ console.log("end")');
      await writer.close();
      expect(await result).toEqual({ stdout: flags.length ? "" : "end\n", stderr: "", exitCode: 0 });
    });
  });

  test("runs what stdin holds", async () => {
    expect(await node({}, [], "console.log(__filename)")).toEqual({ stdout: "[stdin]\n", stderr: "", exitCode: 0 });
    expect(await node({}, ["-p", "-", "a"], "process.argv[2]")).toEqual({ stdout: "a\n", stderr: "", exitCode: 0 });
  });

  const compileNote = `note: use "bun build --compile" to build a single-file executable\n`;
  test.each([
    [["--build-sea", "a.json"], "--build-sea", compileNote],
    [["--experimental-sea-config=a.json"], "--experimental-sea-config", compileNote],
    [["--build-snapshot"], "--build-snapshot", ""],
    [["--build-snapshot-config", "a.json"], "--build-snapshot-config", ""],
    [["--prof-process"], "--prof-process", ""],
  ])("node %j fails and does not read stdin", async (args, name, note) => {
    expect(await node({}, args, "process.exit(3)")).toEqual({
      stdout: "",
      stderr: `error: Bun does not support ${name}\n${note}`,
      exitCode: 1,
    });
  });

  test.each([
    [["--snapshot-blob", "a.blob"], ""],
    [["--build-snapshot", "a.js"], ""],
    [["--build-snapshot", "-"], ""],
    [["--build-snapshot", "-i"], ""],
    [["--build-snapshot", "--no-build-snapshot"], ""],
    [["--build-snapshot-config", "a.json", "--no-build-snapshot"], ""],
    [[], "--snapshot-blob=a.blob"],
  ])("node %j with NODE_OPTIONS=%j runs the program", async (args, NODE_OPTIONS) => {
    const source = "process.exit(3)\n";
    expect(await node({ "a.js": source }, args, source, { NODE_OPTIONS })).toMatchObject({ stderr: "", exitCode: 3 });
  });

  test("--v8-options lists the options and does not read stdin", async () => {
    const { stdout, ...rest } = await node({}, ["--v8-options"], "process.exit(3)");
    // As the v8flags package reads it.
    const names = stdout.slice(stdout.indexOf("\nOptions:")).match(/(?<=^\s\s)--[\w-]+/gm);
    expect(names).toEqual(expect.arrayContaining(["--expose-gc", "--max-old-space-size"]));
    expect(rest).toEqual({ stderr: "", exitCode: 0 });
  });

  test("--check parses and does not run", async () => {
    const files = { "good.js": "throw 1", "bad.js": "var foo bar;" };
    expect(await node(files, ["-c", "good.js"])).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    const { stderr, exitCode } = await node(files, ["--check", "bad"]);
    expect(stderr).toStartWith(
      "<dir>/bad.js:1\nvar foo bar;\n        ^^^\n\nSyntaxError: Unexpected identifier 'bar'\n",
    );
    expect(exitCode).toBe(1);
  });

  test("--run", async () => {
    const files = {
      "package.json": JSON.stringify({ scripts: { a: "echo a", pre: "exit 3" } }),
    };
    expect(await node(files, ["--run", "a", "--", "b"])).toEqual({ stdout: "a b\n", stderr: "", exitCode: 0 });
    expect(await node(files, ["--run", "pre"])).toEqual({ stdout: "", stderr: "", exitCode: 3 });
    expect(await node(files, ["--run", "c"])).toEqual({
      stdout: "",
      stderr: `Missing script: "c" for <dir>/package.json\n\nAvailable scripts are:\n  a: echo a\n  pre: exit 3\n`,
      exitCode: 1,
    });
  });

  test.each(["a^b", "^", "%H:%M", "%A%", "%A:a=b%", "!A!", `a"b`, `a\\"b`, "a\\", "a&b", "a,b", "(a)", ""])(
    "--run passes %j on",
    async argument => {
      const files = {
        "package.json": JSON.stringify({ scripts: { a: `"${bunExe()}" print.js` } }),
        "print.js": `console.log(escape(process.argv[2]), process.argv.length)`,
      };
      // Node.js puts a caret there, which only a batch file drops.
      const received = isWindows ? argument.replaceAll("%", "^%") : argument;
      expect(await node(files, ["--run", "a", "--", argument], undefined, { A: "a" })).toEqual({
        stdout: `${escape(received)} 3\n`,
        stderr: "",
        exitCode: 0,
      });
    },
  );

  test.skipIf(!isWindows)("--run fails when the shell does not start", async () => {
    const files = { "package.json": JSON.stringify({ scripts: { a: "echo a" } }) };
    const script = `process.env.ComSpec = "Q:/none/cmd.exe"; process.exitCode = child_process.spawnSync(process.execPath, ["--run", "a"], { stdio: "inherit" }).status`;
    const { stdout, stderr, exitCode } = await node(files, ["-e", script]);
    expect(stderr).toContain("Failed to run script a");
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 1 });
  });

  test.skipIf(!isWindows).each([
    ["cmd", "Windows_NT a\n"],
    ["Q:/none/sh.exe", "%OS% a\n"],
    ["Q:/none/mycmd.exe", "%OS% a\n"],
  ])("--run with %j in ComSpec", async (ComSpec, stdout) => {
    const files = { "package.json": JSON.stringify({ scripts: { a: "echo %OS%" } }) };
    const script = `process.env.ComSpec = "${ComSpec}"; process.exitCode = child_process.spawnSync(process.execPath, ["--run", "a", "--", "a"], { stdio: "inherit" }).status`;
    expect(await node(files, ["-e", script])).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  test("Module.runMain() of a missing file", async () => {
    const script = `try { require("module").runMain(path.resolve("none.js")) } catch (error) { console.log(error.code) }`;
    expect((await node({ "a.js": `const path = require("path"); ${script}` }, ["a.js"])).stdout).toMatch(
      /^(ERR_)?MODULE_NOT_FOUND\n$/,
    );
  });

  test("--import reads a file URL as a URL", async () => {
    const files = { "a b/a.mjs": `console.log("decoded")`, "a%20b/a.mjs": `console.log("as written")` };
    const script = `child_process.spawnSync(process.execPath, ["--import", url.pathToFileURL("a b/a.mjs").href, "-e", ""], { stdio: "inherit" })`;
    expect((await node(files, ["-e", script])).stdout).toBe("decoded\n");
  });

  test.each([
    ["{", "Can't parse <dir>/package.json\n"],
    ["[]", "Root value unexpected not an object for <dir>/package.json\n\n"],
    ["{}", `Can't find "scripts" field in <dir>/package.json\n`],
  ])("--run with %s in package.json", async (text, stderr) => {
    expect(await node({ "package.json": text }, ["--run", "a"])).toEqual({ stdout: "", stderr, exitCode: 1 });
  });

  test.skipIf(isWindows)("--run adds the node_modules/.bin that exist to PATH", async () => {
    const files = {
      "a:b/node_modules/.bin/file": "",
      "a:b/dir/package.json": JSON.stringify({ scripts: { a: "echo $PATH" } }),
    };
    const script = `child_process.spawnSync(process.execPath, ["--run", "a"], { cwd: "a:b/dir", stdio: "inherit" })`;
    const { stdout } = await node(files, ["-e", script]);
    expect(stdout.match(/<dir>.*?\.bin/g)).toEqual(["<dir>/a:b/node_modules/.bin"]);
  });

  test("--env-file does not expand, and the last file wins", async () => {
    const files = { "a.env": "A=1\nB=$A\nC=a", "b.env": "A=2" };
    const args = ["--env-file=a.env", "--env-file-if-exists=b.env", "--env-file-if-exists=c.env"];
    expect(
      await node(files, [...args, "-p", "const { A, B, C } = process.env; A + B + C"], undefined, { C: "c" }),
    ).toEqual({
      stdout: "2$Ac\n",
      stderr: "c.env not found. Continuing without it.\n",
      exitCode: 0,
    });
  });

  test("prints an uncaught error after 'exit'", async () => {
    const source = `process.on("exit", code => console.error("exit", code));\nfunction f() { throw new TypeError("x"); }\nf();`;
    expect(await node({ "a.js": source }, ["a.js"])).toEqual({
      stdout: "",
      stderr: [
        "exit 1",
        "<dir>/a.js:2",
        `function f() { throw new TypeError("x"); }`,
        "               ^",
        "",
        "TypeError: x",
        "    at f (<dir>/a.js:2:22)",
        "    at Object.<anonymous> (<dir>/a.js:3:1)",
        "",
        `Node.js ${process.version}`,
        "",
      ].join("\n"),
      exitCode: 1,
    });
  });

  // A debug build always exposes its internals.
  test.skipIf(isDebug).each([
    ["internal/repl", [], "string string MODULE_NOT_FOUND\n"],
    ["internal/repl", ["--expose-internals"], "object object undefined\n"],
    ["internal/cluster/round_robin_handle", [], "string string MODULE_NOT_FOUND\n"],
    ["internal/cluster/round_robin_handle", ["--expose-internals"], "function function undefined\n"],
  ])("%s is a file of a package unless internals are exposed: %j", async (id, flags, stdout) => {
    const files = {
      [`node_modules/${id}.js`]: "module.exports = 'package'",
      "a.js": `let code;
try { require("internal/util/inspect"); } catch (e) { code = e.code; }
console.log(typeof require("${id}"), typeof require(process.argv[2]), code);`,
    };
    const env = { BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: undefined };
    const result = await node(files, [...flags, "a.js", id], undefined, env);
    expect(result).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  test("what a CommonJS entry point throws ends it ahead of ticks and jobs", async () => {
    const files = {
      "a.js": `process.nextTick(console.log, "tick"); queueMicrotask(() => console.log("job"));
process.on("uncaughtExceptionMonitor", () => {});
const error = new Error("boom");
throw error;`,
    };
    const { stdout, stderr, exitCode } = await node(files, ["a.js"]);
    expect(stderr).toStartWith("<dir>/a.js:4\nthrow error;\n^\n");
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 1 });
  });

  describe.each(["", "await new Promise(setImmediate);"])("what an ES module entry point throws after %j", start => {
    test.each(["file", "-e"])("ends it ahead of ticks (%s)", async way => {
      const source = `${start} process.nextTick(process.exit, 0); throw new Error("boom");`;
      const args = way === "file" ? ["a.mjs"] : ["--input-type=module", "-e", source];
      expect(await node({ "a.mjs": source }, args)).toEqual({
        stdout: "",
        stderr: expect.stringContaining("Error: boom"),
        exitCode: 1,
      });
    });

    test("reaches a handler once, ahead of ticks", async () => {
      const source = `process.on("uncaughtException", (e, origin) => console.log(e.message, origin));
        ${start} process.nextTick(console.log, "tick"); queueMicrotask(() => console.log("job")); throw new Error("boom");`;
      expect(await node({ "a.mjs": source }, ["a.mjs"])).toEqual({
        stdout: "job\nboom unhandledRejection\ntick\n",
        stderr: "",
        exitCode: 0,
      });
    });
  });

  test("what -e throws after a preload ends it ahead of ticks and jobs", async () => {
    const script = `process.nextTick(console.log, "tick"); queueMicrotask(() => console.log("job")); throw new Error("boom");`;
    const { stdout, stderr, exitCode } = await node({ "p.js": "" }, ["-r", "./p.js", "-e", script]);
    expect(stderr).toContain("Error: boom");
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 1 });
  });

  test("the call of what is not a name is at its parenthesis", async () => {
    const files = { "a.js": `!function () { console.log(new Error().stack.split("\\n")[2]); } ( (1) );` };
    expect((await node(files, ["a.js"])).stdout).toBe("    at Object.<anonymous> (<dir>/a.js:1:65)\n");
  });

  test("--enable-source-maps takes names and the line from the map", async () => {
    const map = {
      version: 3,
      sources: ["webpack:///original.js"],
      sourcesContent: ["function longName() {\n  throw new Error('boom');\n}\nlongName();\n"],
      names: ["longName"],
      mappings: "AAAA,aACE,MAAM,kBAERA",
    };
    const files = {
      "a.js": `function a(){throw new Error("boom")}a();\n//# sourceMappingURL=a.map`,
      "a.map": JSON.stringify(map),
    };
    expect((await node(files, ["a.js"])).stderr).toContain("    at a (<dir>/a.js:1:20)\n");
    const { stderr, exitCode } = await node(files, ["--enable-source-maps", "a.js"]);
    expect(stderr).toStartWith(
      "webpack:///original.js:2\n  throw new Error('boom');\n  ^\n\nError: boom\n" +
        "    at longName (webpack:///original.js:2:9)\n    at Object.<anonymous> (webpack:///original.js:4:1)\n",
    );
    expect(exitCode).toBe(1);
  });

  test("prints a value that is not an error", async () => {
    expect(await node({ "a.js": "throw 42" }, ["--no-extra-info-on-fatal-exception", "a.js"])).toEqual({
      stdout: "",
      stderr:
        "\n<dir>/a.js:1\nthrow 42\n^\n42\n(Use `node --trace-uncaught ...` to show where the exception was thrown)\n",
      exitCode: 1,
    });
  });

  test("a module that does not parse throws a SyntaxError", async () => {
    const files = { "a.js": "try { require('./b') } catch (e) { console.log(String(e)) }", "b.js": "var a b" };
    expect(await node(files, ["a.js"])).toEqual({
      stdout: "SyntaxError: Unexpected identifier 'b'\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("-e runs an ES module as it is written", async () => {
    const source = "console.log(typeof require, import.meta.main, import.meta.url.endsWith('/[eval1]'))";
    expect(await node({}, ["--input-type=module", "-e", source])).toEqual({
      stdout: "undefined true true\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("Error.captureStackTrace() reads the name and the message of an object", async () => {
    const source = `
      const object = { name: "A" };
      Error.captureStackTrace(object);
      object.message = "b";
      console.log(object.stack.split("\\n")[0], Object.keys(object).join());
    `;
    expect(await node({}, ["-e", source])).toEqual({ stdout: "A: b name,message\n", stderr: "", exitCode: 0 });
  });

  test("the stack has the code of the errors that Node.js throws from JavaScript only", async () => {
    const source = `
      for (const fn of [() => fs.readFileSync(null), () => crypto.timingSafeEqual(Buffer.alloc(1), Buffer.alloc(2))])
        try { fn(); } catch (error) { console.log(error.stack.split(":")[0]); }
    `;
    expect(await node({}, ["-e", `const crypto = require("crypto"); ${source}`])).toEqual({
      stdout: "TypeError [ERR_INVALID_ARG_TYPE]\nRangeError\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.each(["freeze", "seal", "preventExtensions"])("console works after Object.%s(console)", async method => {
    const source = `Object.${method}(console); console.group("a"); console.count(); console.log(Object.isExtensible(console));`;
    expect(await node({}, ["-e", source])).toEqual({ stdout: "a\n  default: 1\n  false\n", stderr: "", exitCode: 0 });
  });

  test("console works with --frozen-intrinsics", async () => {
    expect(await node({ "a.js": "console.log([1]);" }, ["--frozen-intrinsics", "--no-warnings", "a.js"])).toEqual({
      stdout: "[ 1 ]\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("console shows dates", async () => {
    const source = `
      const date = new Date(-1);
      console.log(date, { date }, [new Date(8.64e15)]);
      console.log([date, date, date]);
      console.log(new Date(NaN));
      console.log(Object.assign(new Date(0), { a: 1 }));
      console.log(new (class Day extends Date {})(0));
      Date.prototype[Symbol.for("nodejs.util.inspect.custom")] = () => "custom";
      console.log(date);
    `;
    expect((await node({ "a.js": source }, ["a.js"])).stdout).toMatchInlineSnapshot(`
      "1969-12-31T23:59:59.999Z { date: 1969-12-31T23:59:59.999Z } [ +275760-09-13T00:00:00.000Z ]
      [
        1969-12-31T23:59:59.999Z,
        1969-12-31T23:59:59.999Z,
        1969-12-31T23:59:59.999Z
      ]
      Invalid Date
      1970-01-01T00:00:00.000Z { a: 1 }
      Day 1970-01-01T00:00:00.000Z
      custom
      "
    `);
  });

  test.each(["-e", "-"])("%s resolves NODE_COMPILE_CACHE before the script runs", async flag => {
    const source = `const start = process.cwd();
      process.chdir("bin");
      console.log(require("path").relative(start, require("module").getCompileCacheDir() + "/.."));`;
    const stdin = flag === "-" ? source : undefined;
    expect(await node({}, [flag, source], stdin, { NODE_COMPILE_CACHE: "cache" })).toEqual({
      stdout: "cache\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("-e keeps the compile cache that it enables", async () => {
    const source = `const m = require("module"); m.enableCompileCache("cache"); require("./a.js"); console.log(typeof m.getCompileCacheDir());`;
    expect(await node({ "a.js": "" }, ["-e", source])).toEqual({ stdout: "string\n", stderr: "", exitCode: 0 });
  });

  test.each([`getCompileCacheDir()`, `enableCompileCache("other").directory`])(
    "-e finds NODE_COMPILE_CACHE in %s before it loads a file",
    async call => {
      const source = `console.log(require("module").${call}.split(require("path").sep).at(-2))`;
      expect(await node({}, ["-e", source], undefined, { NODE_COMPILE_CACHE: "cache" })).toEqual({
        stdout: "cache\n",
        stderr: "",
        exitCode: 0,
      });
    },
  );

  test("console shows the members of native classes", async () => {
    const source = `
      const form = new FormData();
      form.append("a", "b");
      form.append("a", "c");
      console.log({ form }, new Response(null, { status: 204 }), Response.prototype !== undefined);
      console.log(require("util").inspect(new Request("http://localhost/")).split("\\n").slice(0, 3).join("|"));
      try { require("./missing"); } catch (error) { console.log(error); }
    `;
    expect((await node({ "a.js": source }, ["a.js"])).stdout).toMatchInlineSnapshot(`
      "{ form: FormData { a: [ 'b', 'c' ] } } Response {
        status: 204,
        statusText: '',
        headers: Headers {},
        body: null,
        bodyUsed: false,
        ok: true,
        redirected: false,
        type: 'default',
        url: ''
      } true
      Request {|  method: 'GET',|  url: 'http://localhost/',
      Error: Cannot find module './missing'
      Require stack:
      - <dir>/a.js
          at Object.<anonymous> (<dir>/a.js:7:13) {
        code: 'MODULE_NOT_FOUND',
        requireStack: [ '<dir>/a.js' ]
      }
      "
    `);
  });

  test("an error of the loader has no frame that is not on the stack", async () => {
    expect(await node({}, ["missing.js"])).toEqual({
      stdout: "",
      stderr: `Error: Cannot find module '<dir>/missing.js' {\n  code: 'MODULE_NOT_FOUND',\n  requireStack: []\n}\n\nNode.js ${process.version}\n`,
      exitCode: 1,
    });
  });

  test("an uncaught error is printed after fs.writeSync() was replaced", async () => {
    const { stderr, exitCode } = await node({}, ["-e", `fs.writeSync = () => {}; throw new Error("seen");`]);
    expect(stderr).toContain("Error: seen");
    expect(exitCode).toBe(1);
  });

  test("the header of a stack comes from getters too", async () => {
    const source = `
      class Named extends Error { get name() { return "Named"; } }
      class Throws extends Error { get name() { throw 1; } }
      console.log(new Named("a").stack.split("\\n")[0], Object.assign(new Error("b"), { name: [1, 2] }).stack.split("\\n")[0]);
      console.log(new Throws("c").stack.split("\\n")[0]);
    `;
    expect(await node({}, ["-e", source])).toEqual({ stdout: "Named: a 1,2: b\nError: c\n", stderr: "", exitCode: 0 });
  });

  test("Error.captureStackTrace() of a node:vm context formats like V8's", async () => {
    const source = `
      const code = \`
        function inner(target) { Error.captureStackTrace(target, inner); return target.stack; }
        function outer(target) { return inner(target); }
        Error.stackTraceLimit = 1;
        [outer(new TypeError("a")), outer({ name: "b", message: "c" }), Error.captureStackTrace instanceof Function].join("|");
      \`;
      console.log(vm.runInNewContext(code, {}, "context.js"));
    `;
    expect(await node({}, ["-e", source])).toEqual({
      stdout: "TypeError: a\n    at outer (context.js:3:41)|b: c\n    at outer (context.js:3:41)|true\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("getThis() of a call site is undefined", async () => {
    const source = `
      Error.prepareStackTrace = (_, sites) => sites.filter(site => site.getThis() !== undefined).length;
      const object = { method() { return [0].map(function () { return new Error().stack; })[0]; } };
      const inner = async () => (await 0, new Error().stack);
      const outer = async () => await inner();
      outer().then(count => console.log(object.method(), count));
    `;
    expect(await node({}, ["-e", source])).toEqual({ stdout: "0 0\n", stderr: "", exitCode: 0 });
  });

  test("the header of a stack calls no getter for a node:vm context, nor once a timeout has ended", async () => {
    const source = `
      const code = "throw Object.defineProperty(new Error(), 'message', { get() { calls.push(1); } })";
      globalThis.calls = [];
      try { vm.runInNewContext(code, { calls }); } catch {}
      try { vm.runInThisContext(code, { timeout: 60000 }); } catch {}
      Error.captureStackTrace(vm.runInNewContext("({ get name() { calls.push(1); } })", { calls }));
      console.log(calls.length);
    `;
    expect(await node({}, ["-e", source])).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
  });

  test("the stack of an object whose name is no string has the default header", async () => {
    const source = `
      const own = {};
      Error.captureStackTrace(own);
      own.name = Symbol();
      Error.prepareStackTrace = () => "prepared";
      const given = vm.runInNewContext("o.name = Symbol(); Error.captureStackTrace(o); o", { o: {} });
      console.log(own.stack.split("\\n")[0], given.stack.split("\\n")[0]);
    `;
    expect(await node({}, ["-e", source])).toEqual({ stdout: "Error Error\n", stderr: "", exitCode: 0 });
  });

  test("a frame is named from the first objects of the prototype chain of its receiver", async () => {
    const source = `
      class A { a() { return new Error().stack.split("\\n")[1].trim().split(" ")[1]; } }
      const extend = (object, count) => (count ? extend(Object.create(object), count - 1) : object);
      console.log(extend(new A(), 100).a(), extend(new A(), 2000).a());
    `;
    expect(await node({}, ["-e", source])).toEqual({ stdout: "A.a Object.a\n", stderr: "", exitCode: 0 });
  });

  test("the initializer of a field does not get the position of one that has been collected", async () => {
    const letters = "abcdefgh";
    const files = {
      "a.js": `
        const assert = require("assert");
        function make(which) {
          ${[...letters].map(it => `if (which === "${it}") return class { field = assert.ok(!"${it}"); };`).join("\n")}
        }
        function getQuotedErrorText(which) {
          try { new (make(which))(); } catch (error) { return error.message.split('"')[1]; }
        }
        (async () => {
          let quoted = "";
          for (const which of "${letters}") {
            quoted += getQuotedErrorText(which);
            Bun.gc(true);
            Bun.shrink();
            await new Promise(setImmediate);
            Bun.gc(true);
          }
          console.log(quoted);
        })();
      `,
    };
    expect(await node(files, ["a.js"])).toEqual({ stdout: letters + "\n", stderr: "", exitCode: 0 });
  });

  describe("a collection before a stack is read", () => {
    test.each([
      ["in a context", `errors.push(require("vm").runInNewContext("(() => new Error('e'))()"))`, ""],
      [
        "in a microtask, before Error gets a property",
        `setImmediate(() => queueMicrotask(new Function("errors.push(new Error('e'))")))`,
        "Error.custom = 1",
      ],
      [
        "in a timer, before Error is frozen",
        `setImmediate(new Function("errors.push(new Error('e'))"))`,
        "Object.freeze(Error)",
      ],
    ])("formats an error made %s", async (_, make, change) => {
      const source = `
        globalThis.errors = [];
        for (let i = 0; i < 4; i++) ${make};
        setImmediate(() => setImmediate(() => {
          ${change};
          Bun.gc(true);
          console.log(errors.filter(error => error.stack.startsWith("Error: e\\n    at ")).length);
        }));
      `;
      expect(await node({ "a.js": source }, ["a.js"])).toEqual({ stdout: "4\n", stderr: "", exitCode: 0 });
    });

    test.each([
      ["no collection", ""],
      ["a collection", "Bun.gc(true)"],
      ["a collection under a limit of 0", "Error.stackTraceLimit = 0; Bun.gc(true); Error.stackTraceLimit = 10"],
      ["a limit of 0", "Error.stackTraceLimit = 0"],
    ])("the frame of the timers follows the limit at capture, after %s", async (_, between) => {
      const source = `
        globalThis.errors = [];
        globalThis.callbacks = [];
        (async () => {
          for (const schedule of [setTimeout, setImmediate])
            for (const limit of [1, 2])
              for (const recapture of ["", "Error.captureStackTrace(errors.at(-1));"])
                for (const outlivesTimer of [false, true])
                  await new Promise(resolve => {
                    globalThis.done = resolve;
                    const callback = new Function("errors.push(new Error());" + recapture + "done()");
                    if (outlivesTimer) callbacks.push(callback);
                    Error.stackTraceLimit = limit;
                    schedule(callback);
                  });
          Error.stackTraceLimit = 10;
          await new Promise(setImmediate);
          ${between};
          for (const { stack } of errors) console.log(stack.split("\\n    at ").slice(2).join() || "none");
        })();
      `;
      const stdout = [
        "none",
        "listOnTimeout (node:internal/timers:685:17)",
        "none",
        "process.processImmediate (node:internal/timers:574:21)",
      ]
        .map(line => `${line}\n`.repeat(4))
        .join("");
      expect(await node({ "a.js": source }, ["a.js"])).toEqual({ stdout, stderr: "", exitCode: 0 });
    });
  });

  test("call sites answer like those of V8", async () => {
    const files = {
      "a.js": `
        Error.prepareStackTrace = (_, sites) =>
          sites.map(site => [site.getFunctionName(), site.getFileName(), site.getLineNumber(), site.isToplevel()]);
        console.log(JSON.stringify([0].map(() => eval("new Error().stack"))[0]));
        console.log(JSON.stringify(require("./b.js")));
      `,
      "b.js": "module.exports = new Error().stack;",
    };
    const { stdout } = await node(files, ["a.js"]);
    expect(
      stdout
        .replaceAll("//", "/")
        .trim()
        .split("\n")
        .map(line => JSON.parse(line)),
    ).toEqual([
      [
        ["eval", null, 1, true],
        [null, "<dir>/a.js", 4, true],
        ["map", null, null, false],
        [null, "<dir>/a.js", 4, false],
      ],
      [
        [null, "<dir>/b.js", 1, false],
        ["require", null, null, true],
        [null, "<dir>/a.js", 5, false],
      ],
    ]);
  });

  test.each([
    ["JavaScript", "for (;;);"],
    [
      "WebAssembly",
      "new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array([0,97,115,109,1,0,0,0,1,4,1,96,0,0,3,2,1,0,7,5,1,1,102,0,0,10,9,1,7,0,3,64,12,0,11,11]))).exports.f();",
    ],
    ["Atomics.wait()", "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);"],
  ])("a worker that never returns from %s does not hold up the exit", async (_, loop) => {
    const source = `
      new worker_threads.Worker(${JSON.stringify(`require("worker_threads").parentPort.postMessage(0); ${loop}`)}, { eval: true })
        .on("message", () => process.exit(7));
    `;
    expect(await node({}, ["-e", source])).toEqual({ stdout: "", stderr: "", exitCode: 7 });
  });

  test("navigator is that of Node.js, and can be replaced before it is read", async () => {
    const source = `
      const { userAgent } = navigator;
      globalThis.Navigator = 1;
      console.log(userAgent, Navigator, Object.keys(globalThis).includes("navigator"));
    `;
    expect(await node({}, ["-e", source])).toEqual({
      stdout: `Node.js/${process.versions.node.split(".")[0]} 1 true\n`,
      stderr: "",
      exitCode: 0,
    });
    expect((await node({}, ["-p", "navigator = 2; navigator"])).stdout).toBe("2\n");
  });

  test("--no-strip-types", async () => {
    const { stderr, exitCode } = await node({ "a.ts": "let a: number;" }, ["--no-strip-types", "a.ts"]);
    expect(stderr).toContain("SyntaxError");
    expect(exitCode).toBe(1);
  });

  test.each([
    ["--tls-min-v1.1", [], "TLSv1.1"],
    ["--tls-min-v1.1", ["--no-tls-min-v1.1"], "TLSv1.2"],
    ["--tls-min-v1.1", ["--tls-min-v1.3"], "TLSv1.3"],
    ["--tls-min-v1.1", ["--tls_min_v1.3"], "TLSv1.3"],
    ["--tls-min-v1.1", ["--no_tls_min_v1.1"], "TLSv1.2"],
  ])("NODE_OPTIONS=%s %j", async (NODE_OPTIONS, flags, version) => {
    const args = [...flags, "-p", "tls.DEFAULT_MIN_VERSION"];
    expect(await node({}, args, undefined, { NODE_OPTIONS })).toEqual({
      stdout: version + "\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("--no-inspect switches off the inspector of NODE_OPTIONS", async () => {
    const env = { NODE_OPTIONS: "--inspect-brk=0" };
    expect(await node({}, ["--no-inspect", "-p", "1"], undefined, env)).toEqual({
      stdout: "1\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("NODE_OPTIONS adds to the config file", async () => {
    const files = { "c.json": JSON.stringify({ nodeOptions: { title: "a", "stack-trace-limit": 3 } }) };
    const args = ["--config-file=c.json", "-p", "process.title + Error.stackTraceLimit"];
    expect((await node(files, args, undefined, { NODE_OPTIONS: "--title=b" })).stdout).toBe("b3\n");
  });

  test.each([
    [
      "describes the call site of a promise combinator",
      `Error.prepareStackTrace = (_, sites) => sites;
      (async () => {
        for (const name of ["all", "allSettled", "any"])
          await Promise[name]([1, (async () => {
            await 1;
            const site = new Error().stack[1];
            console.log(String(site), site.getTypeName(), site.getFunctionName(), site.getMethodName(),
              site.isToplevel(), site.isNative(), site.isAsync(), site.isPromiseAll(), site.getPromiseIndex());
          })()].reverse());
      })()`,
      "async Promise.all (index 0) Promise all all false false true true 0\n" +
        "async Promise.allSettled (index 0) Promise allSettled allSettled false false true false 0\n" +
        "async Promise.any (index 0) Promise any any false false true false 0\n",
    ],
    [
      "gives the call site of an async arrow function the receiver of a plain call",
      `Error.prepareStackTrace = (_, sites) => sites;
      (function () {
        const inner = async () => { await 1; return new Error().stack[1] };
        const outer = async () => await inner();
        function keep() { return [inner, outer] }
        return outer();
      })().then(site => console.log(site.getTypeName(), site.isToplevel(), [undefined, globalThis].includes(site.getThis())))`,
      "null true true\n",
    ],
    [
      "calls prepareStackTrace for an error whose receivers were collected",
      `class Parser { parse() { return [0].map(make)[0] } }
      function make() { return new Error() }
      function parse() { return new Parser().parse() }
      const errors = Array.from({ length: 20 }, parse);
      Bun.gc(true);
      Error.prepareStackTrace = (_, sites) => sites.slice(1, 3).map(site => site.getTypeName() + " " + site.getMethodName()).join();
      console.log([...new Set(errors.map(error => error.stack))].join());`,
      "Array map,Parser parse\n",
    ],
    [
      "has no origin for an eval that a promise job calls",
      `Promise.all([Promise.resolve("new Error().stack").then(eval)]).then(([stack]) => console.log(stack.split("\\n")[1]))`,
      "    at eval (eval at <anonymous> (unknown source), <anonymous>:1:1)\n",
    ],
    [
      "names the value that it cannot destructure",
      `const o = { p: null };
      for (const f of [() => { const { a } = o.p }, ({ a }) => {}, () => { const { p: { a } } = o }]) try { f() } catch (e) { console.log(e.message) }`,
      "Cannot destructure property 'a' of 'o.p' as it is null.\n" +
        "Cannot destructure property 'a' of 'undefined' as it is undefined.\n" +
        "Cannot read properties of null (reading 'a')\n",
    ],
    [
      "reports the promise of an async function first, also when it ran before the hooks were set",
      `async function f() { return Promise.resolve(1) }
      f();
      const seen = [];
      const stop = require("v8").promiseHooks.onInit(promise => seen.push(promise));
      console.log(seen.indexOf(f()));
      stop();`,
      "0\n",
    ],
  ])("%s", async (_, source, stdout) => {
    expect(await node({ "a.js": source }, ["a.js"])).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  test("does not run bytecode that has tail calls", async () => {
    using dir = tempDir("as-node-bytecode", {
      "a.cjs": `"use strict";
        function inner() { return new Error().stack }
        function middle() { return inner() }
        console.log(middle().includes("middle"));`,
    });
    const built = await Bun.build({
      entrypoints: [join(String(dir), "a.cjs")],
      outdir: join(String(dir), "out"),
      target: "bun",
      format: "cjs",
      bytecode: true,
    });
    expect(await node({}, [built.outputs[0].path])).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
  });

  test("builds bytecode that bun runs", async () => {
    using dir = tempDir("as-node-bytecode", { "a.cjs": "console.log(1)" });
    const options = {
      entrypoints: [join(String(dir), "a.cjs")],
      outdir: join(String(dir), "out"),
      target: "bun",
      format: "cjs",
      bytecode: true,
    };
    expect(await node({}, ["-e", `Bun.build(${JSON.stringify(options)})`])).toEqual({
      stdout: "",
      stderr: "",
      exitCode: 0,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(options.outdir, "a.js")],
      env: { ...bunEnv, BUN_JSC_verboseDiskCache: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, hit: stderr.includes("Cache hit"), exitCode }).toEqual({ stdout: "1\n", hit: true, exitCode: 0 });
  });

  const sloppyThis = "(function () { return typeof this })()";
  test.each([
    ["a.js", `console.log(${sloppyThis})`, "object\n"],
    ["a.js", `import "node:os"; console.log(${sloppyThis})`, "undefined\n"],
    ["a.js", `console.log(typeof import.meta.url, ${sloppyThis})`, "string undefined\n"],
    ["a.mjs", `console.log(${sloppyThis})`, "undefined\n"],
    ["a.ts", "enum A { B }; export {}; console.log(A.B)", "0\n"],
    ["a.tsx", "/** @jsxRuntime classic @jsx h */\nconst h = (a: string) => a; console.log(<b />)", "b\n"],
  ])("runs %s: %s", async (name, source, stdout) => {
    expect(await node({ [name]: source }, [name])).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  test.each([{}, { type: "commonjs" }, { type: "module" }])(
    "the extension of an imported file outranks %j",
    async json => {
      const names = ["b.mjs", "b.mts", "b.cjs", "b.cts"];
      const files = {
        "package.json": JSON.stringify(json),
        "a.mjs": names.map(name => `await import("./${name}");`).join(""),
        ...Object.fromEntries(names.map(name => [name, `console.log(${sloppyThis})`])),
      };
      expect(await node(files, ["a.mjs"])).toEqual({
        stdout: "undefined\nundefined\nobject\nobject\n",
        stderr: "",
        exitCode: 0,
      });
    },
  );

  test("a data: URL is an ES module", async () => {
    const files = { "a.mjs": `import "data:text/javascript,${encodeURIComponent(`console.log(${sloppyThis})`)}";` };
    expect(await node(files, ["a.mjs"])).toEqual({ stdout: "undefined\n", stderr: "", exitCode: 0 });
  });

  test("the transpiler cache tells the same text in two module systems apart", async () => {
    const text = `console.log(${sloppyThis}); //` + Buffer.alloc(64 * 1024, "x");
    using dir = tempDir("as-node-cache", {
      "a.mjs": `await import("./b.mjs"); await import("./b.js");`,
      "b.mjs": text,
      "b.js": text,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "a.mjs"],
      argv0: "node",
      cwd: String(dir),
      env: {
        ...bunEnv,
        BUN_RUNTIME_TRANSPILER_CACHE_PATH: `${dir}/cache`,
        BUN_DEBUG_ENABLE_RESTORE_FROM_TRANSPILER_CACHE: "1",
      },
    });
    expect(await Promise.all([proc.stdout.text(), proc.exited])).toEqual(["undefined\nobject\n", 0]);
  });

  test("the transpiler cache of plain bun goes by the type of the package", async () => {
    const text = `console.log(${sloppyThis}); //` + Buffer.alloc(64 * 1024, "x");
    using dir = tempDir("as-bun-cache", {
      "module/package.json": `{ "type": "module" }`,
      "module/a.js": text,
      "commonjs/package.json": `{ "type": "commonjs" }`,
      "commonjs/a.js": text,
    });
    const env = {
      ...bunEnv,
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: `${dir}/cache`,
      BUN_DEBUG_ENABLE_RESTORE_FROM_TRANSPILER_CACHE: "1",
    };
    for (const [type, stdout] of Object.entries({ module: "undefined\n", commonjs: "object\n" })) {
      await using proc = Bun.spawn({ cmd: [bunExe(), `${type}/a.js`], cwd: String(dir), env });
      expect(await Promise.all([proc.stdout.text(), proc.exited])).toEqual([stdout, 0]);
    }
  });

  describe("modules", () => {
    const attempt = (code: string) => `try { console.log(${code}); } catch (e) { console.log(e.code); }`;
    const esmPackage = (json: object) => ({
      "node_modules/p/package.json": JSON.stringify({ type: "module", ...json }),
      "node_modules/p/index.js": "export default 1",
    });

    test.each([
      [
        "require() of a module with top-level await",
        {
          "a.cjs": `import("./b.mjs").then(() => { ${attempt(`require("./b.mjs").b`)} })`,
          "b.mjs": "export { b } from './c.mjs'",
          "c.mjs": "export const b = await 1",
        },
        "ERR_REQUIRE_ASYNC_MODULE\n",
        "1\n",
      ],
      [
        "require() of a module with top-level await, with a get on Object.prototype",
        {
          "a.cjs": `import("./b.mjs").then(() => { Object.prototype.get = () => {}; ${attempt(`require("./b.mjs").b`)} })`,
          "b.mjs": "export const b = await 1",
        },
        "ERR_REQUIRE_ASYNC_MODULE\n",
        "1\n",
      ],
      [
        "require() adds the extensions of Bun",
        { "a.cjs": attempt(`require("./b").b`), "b.ts": "export const b: number = 1" },
        "1\n",
        "1\n",
      ],
      [
        "a cycle with require() of an ES module",
        {
          "a.cjs": `require("./b.mjs")`,
          "b.mjs": `import "./c.cjs"; console.log("b")`,
          "c.cjs": attempt(`typeof require("./b.mjs")`),
        },
        undefined,
        undefined,
      ],
      ...[
        `import r from "./r.cjs"; import { c } from "./c.mjs";`,
        `import r from "./r.cjs"; import { c } from "./via-c.mjs";`,
        `import { c } from "./via-c.mjs"; import r from "./r.cjs";`,
        `import { r } from "./via-r.mjs"; import { c } from "./via-c.mjs";`,
      ].map(imports => [
        `CommonJS requires an ES module of the graph that imports it: ${imports}`,
        {
          "a.cjs": `require("./b.mjs")`,
          "b.mjs": `${imports} console.log(r === c)`,
          "c.mjs": `export const c = {}; console.log("c")`,
          "r.cjs": `module.exports = require("./c.mjs").c`,
          "via-c.mjs": `export { c } from "./c.mjs"`,
          "via-r.mjs": `export { default as r } from "./r.cjs"`,
        },
        "c\ntrue\n",
        "c\ntrue\n",
      ]),
      [
        "the export `module.exports`",
        { "a.cjs": `import("./b.cjs").then(b => console.log(Object.keys(b).join()))`, "b.cjs": "exports['a' + 1] = 1" },
        "a1,default,module.exports\n",
        "a1,default\n",
      ],
      [
        "a missing export read in a cycle",
        {
          "a.cjs": `process.on("warning", w => console.log(w.message)); require("./b.cjs")`,
          "b.cjs": `const a = require("./a.cjs"); console.log(a.x, Object.getPrototypeOf(a) === Object.prototype)`,
        },
        "undefined false\nAccessing non-existent property 'x' of module exports inside circular dependency\n",
        "undefined true\n",
      ],
      [
        "a `main` that names no file",
        {
          "a.cjs": `process.on("warning", w => console.log(w.code)); console.log(require("./p"))`,
          "p/package.json": `{ "main": "missing.js" }`,
          "p/index.js": "module.exports = 1",
        },
        "1\nDEP0128\n",
        "1\n",
      ],
      [
        "an entry point that threw is required",
        {
          "a.cjs": `if (!globalThis.ran) {
            globalThis.ran = true;
            process.on("uncaughtException", () => { ${attempt(`require("./a.cjs")`)} });
            throw Object.assign(new Error(), { code: "FIRST" });
          }
          module.exports = "again";`,
        },
        "again\n",
        "FIRST\n",
      ],
      [
        "process.abort()",
        {
          "a.cjs": `const { stderr } = process.platform === "win32"
              ? require("child_process").spawnSync(process.execPath, ["b.cjs"])
              : require("child_process").spawnSync("sh", ["-c", 'ulimit -c 0; exec "$0" b.cjs', process.execPath]);
            console.log(stderr.includes("Native stack trace"))`,
          "b.cjs": "process.abort()",
        },
        "true\n",
        "false\n",
      ],
      [
        "global folders",
        {
          "a.cjs": attempt(`require("p"), require("module").globalPaths.length`),
          "node_modules/.keep": "",
          ".node_modules/p.js": "module.exports = 'p'",
        },
        "p 3\n",
        "MODULE_NOT_FOUND\n",
      ],
      ["node:quic", { "a.cjs": attempt(`typeof require("node:quic")`) }, "ERR_UNKNOWN_BUILTIN_MODULE\n", "object\n"],
      [
        "import.meta.main in a Worker",
        {
          "a.cjs": `new (require("worker_threads").Worker)("./b.mjs")`,
          "b.mjs": "console.log(String(import.meta.main))",
        },
        "true\n",
        "false\n",
      ],
      [
        "require.cache",
        {
          "a.cjs": `import("./b.mjs").then(() => console.log(require.resolve("./b.mjs") in require.cache))`,
          "b.mjs": "",
        },
        "false\n",
        "true\n",
      ],
      [
        "JSON that is required and imported",
        {
          "a.cjs": `const b = require("./b.json"); import("./b.json", { with: { type: "json" } }).then(c => console.log(b === c.default))`,
          "b.json": "{}",
        },
        "true\n",
        undefined,
      ],
    ])("%s", async (_, files, asNode, asBun) => {
      using dir = tempDir("as-node-modules", { "bin/.keep": "", ...files });
      const [fromNode, fromBun] = await Promise.all(
        [linkNode(join(String(dir), "bin")), bunExe()].map(async executable => {
          await using proc = Bun.spawn({
            cmd: [executable, "--no-warnings", "a.cjs"],
            cwd: String(dir),
            env: { ...bunEnv, HOME: String(dir), USERPROFILE: String(dir), NODE_PATH: undefined },
            stderr: "inherit",
          });
          const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
          return { stdout, exitCode };
        }),
      );
      expect(fromBun).toEqual({ stdout: asBun ?? expect.any(String), exitCode: 0 });
      expect(fromNode).toEqual({ stdout: asNode ?? fromBun.stdout, exitCode: 0 });
    });

    test("imported CommonJS modules run in the order of the imports", async () => {
      const names = ["a", "b", "c", "d", "e", "f"];
      const files = {
        ...Object.fromEntries(names.map(name => [`${name}.js`, `console.log("${name}"); exports.name = "${name}";`])),
        "clear.js": "for (const key in require.cache) delete require.cache[key];",
        "main.mjs": `import "./clear.js"; ${names.map(name => `import { name as ${name} } from "./${name}.js";`).join("")}
          console.log(${names.join("+")});`,
      };
      expect(await node(files, ["main.mjs"])).toEqual({
        stdout: "a\nb\nc\nd\ne\nf\nabcdef\n",
        stderr: "",
        exitCode: 0,
      });
    });

    test.each([
      ["a", ". true\n"],
      ["b.mjs", "<dir>/a.js false\n"],
    ])("the id of a module and require.main: node %s", async (entry, stdout) => {
      const files = { "a.js": "console.log(module.id, require.main === module)", "b.mjs": "import './a.js'" };
      expect(await node(files, [entry])).toEqual({ stdout, stderr: "", exitCode: 0 });
    });

    test.each([
      ["a.mjs", "job\njob\ntick\n"],
      ["a.cjs", "tick\njob\njob\n"],
    ])("the first tick of %s", async (entry, stdout) => {
      const source = `process.nextTick(console.log, "tick");
        Promise.resolve().then(() => console.log("job")).then(() => console.log("job"));`;
      expect(await node({ [entry]: source }, [entry])).toEqual({ stdout, stderr: "", exitCode: 0 });
    });

    test("require() prefers .js to .ts", async () => {
      const files = {
        "a.js": "console.log(require('./b'))",
        "b.js": "module.exports = 'js'",
        "b.ts": "module.exports = 'ts'",
      };
      expect(await node(files, ["a.js"])).toEqual({ stdout: "js\n", stderr: "", exitCode: 0 });
    });

    test("import.meta.main is true when a resolve hook adds a query to the entry point", async () => {
      const files = {
        "hook.mjs": `import { registerHooks } from "node:module";
          registerHooks({ resolve: (specifier, context, next) => ({ url: next(specifier, context).url + "?v=1" }) });`,
        "a.mjs": `console.log(import.meta.main);`,
      };
      expect(await node(files, ["--import", "./hook.mjs", "a.mjs"])).toEqual({
        stdout: "true\n",
        stderr: "",
        exitCode: 0,
      });
    });

    test("--import refuses an encoded separator in the path of a file: URL only", async () => {
      using dir = tempDir("import-encoded", { "a/b.mjs": `console.log("loaded");` });
      const run = (name: string) =>
        node({ "main.mjs": "" }, ["--import", `${Bun.pathToFileURL(String(dir))}/${name}`, "main.mjs"]);
      expect(await Promise.all([run("a%2Fb.mjs"), run("a/b.mjs?c=%2F")])).toEqual([
        { stdout: "", stderr: expect.stringContaining("ERR_INVALID_MODULE_SPECIFIER"), exitCode: 1 },
        { stdout: "loaded\n", stderr: "", exitCode: 0 },
      ]);
    });

    test("without module hooks, a type that names no loader makes no second module", async () => {
      const files = {
        "main.mjs": `import "./a.mjs"; import "./a.mjs" with { type: "other" }; import { a } from "./b.mjs"; console.log(a);`,
        "a.mjs": `console.log("ran"); export const a = 1;`,
        "b.mjs": `export * from "./a.mjs"; export * from "./a.mjs" with { type: "other" };`,
      };
      expect(await node(files, ["main.mjs"])).toEqual({ stdout: "ran\n1\n", stderr: "", exitCode: 0 });
    });

    test("a file: URL with an encoded separator is refused", async () => {
      const files = {
        "a/b.mjs": `console.log("loaded");`,
        "main.mjs": `for (const name of ["a%2Fb.mjs", "c/..%2fa/b.mjs", "a%5Cb.mjs"])
          await import(new URL(name, import.meta.url)).catch(e => console.log(e.code));`,
      };
      const code = "ERR_INVALID_MODULE_SPECIFIER";
      expect(await node(files, ["main.mjs"])).toEqual({
        stdout: `${code}\n${code}\n${code}\n`,
        stderr: "",
        exitCode: 0,
      });
      expect(await node(files, ["--entry-url", "./a%2Fb.mjs"])).toEqual({
        stdout: "",
        stderr: expect.stringContaining(code),
        exitCode: 1,
      });
    });

    // On Windows the host names a share.
    test.skipIf(isWindows)("--entry-url refuses a host", async () => {
      using dir = tempDir("entry-url-host", { "a.mjs": `console.log("loaded");` });
      expect(await node({}, ["--entry-url", `file://host${dir}/a.mjs`])).toEqual({
        stdout: "",
        stderr: expect.stringContaining("ERR_INVALID_FILE_URL_HOST"),
        exitCode: 1,
      });
    });

    test("--conditions and --entry-url", async () => {
      const files = {
        "a b.mjs": `import p from "p"; console.log(p, new URL(import.meta.url).search);`,
        ...esmPackage({ exports: { own: "./own.js", default: "./index.js" } }),
        "node_modules/p/own.js": "export default 'own'",
      };
      expect(await node(files, ["--no-warnings", "-C", "own", "--entry-url", "./a%20b.mjs?q"])).toEqual({
        stdout: "own ?q\n",
        stderr: "",
        exitCode: 0,
      });
    });

    // Windows does not remove the working directory of a process.
    test.skipIf(isWindows).each([
      ["a URL", `[url("a.mjs")]`, "ran\n"],
      ["a path from the root", `["." + new URL(url("a.mjs")).pathname]`, "ran\n"],
      ["a link", `[url("link/m.mjs")]`, "real\n"],
      ["a link that is preserved", `["--preserve-symlinks-main", url("link/m.mjs")]`, "link\n"],
    ])("--entry-url in a folder that is gone: %s", async (_, args, stdout) => {
      const files = {
        "gone/.keep": "",
        "a.mjs": `console.log("ran")`,
        "real/m.mjs": `import "./dep.mjs"`,
        "real/dep.mjs": `console.log("real")`,
        "link/dep.mjs": `console.log("link")`,
        "start.js": `const url = name => require("url").pathToFileURL(name).href;
          require("fs").symlinkSync("../real/m.mjs", "link/m.mjs");
          const args = ["--no-warnings", "--entry-url", ...${args}];
          process.chdir("gone");
          require("fs").rmSync("../gone", { recursive: true });
          process.exitCode = require("child_process").spawnSync(process.execPath, args, { stdio: "inherit" }).status ?? 1;`,
      };
      expect(await node(files, ["start.js"])).toEqual({ stdout, stderr: "", exitCode: 0 });
    });

    test.skipIf(isWindows).each([
      ["--preserve-symlinks", "real.js true\n"],
      ["--preserve-symlinks-main", "index.js true\n"],
    ])("%s with a folder whose index.js is a link", async (flag, stdout) => {
      const files = {
        "real.js": `console.log(require("path").basename(__filename), __filename in require.cache)`,
        "folder/.keep": "",
        "a.js": `require("fs").symlinkSync("../real.js", "folder/index.js");
          require("child_process").spawnSync(process.execPath, ["${flag}", "folder"], { stdio: "inherit" });`,
      };
      expect(await node(files, ["a.js"])).toEqual({ stdout, stderr: "", exitCode: 0 });
    });

    test.skipIf(isWindows)("--preserve-symlinks-main with a worker in a folder that is a link", async () => {
      const files = {
        "real.js": `console.log(require("path").relative(process.cwd(), __filename))`,
        "folder/.keep": "",
        "b.js": `new (require("worker_threads").Worker)("./link/worker.js").on("exit", () => {
          console.log(require("path").relative(process.cwd(), require.resolve("./link/worker.js")));
        });`,
        "a.js": `require("fs").symlinkSync("../real.js", "folder/worker.js");
          require("fs").symlinkSync("folder", "link");
          require("child_process").spawnSync(process.execPath, ["--preserve-symlinks-main", "b.js"], { stdio: "inherit" });`,
      };
      expect(await node(files, ["a.js"])).toEqual({ stdout: "link/worker.js\nreal.js\n", stderr: "", exitCode: 0 });
    });

    test.skipIf(isWindows || process.getuid?.() === 0)(
      "a package.json that could not be read is read again",
      async () => {
        const files = {
          "folder/package.json": `{ "main": "main.js" }`,
          "folder/main.js": `module.exports = "main";`,
          "folder/index.js": `module.exports = "index";`,
          "a.js": `for (const mode of [0, 0, 0o644]) {
          require("fs").chmodSync("folder/package.json", mode);
          try {
            console.log(require("./folder"));
          } catch (error) {
            console.log(error.code);
          }
        }`,
        };
        expect(await node(files, ["a.js"])).toEqual({
          stdout: "ERR_INVALID_PACKAGE_CONFIG\nERR_INVALID_PACKAGE_CONFIG\nmain\n",
          stderr: "",
          exitCode: 0,
        });
      },
    );

    test("the thread of the hooks runs what NODE_OPTIONS requires", async () => {
      const files = {
        "preload.js": `require("fs").writeSync(1, require("worker_threads").isMainThread + "\\n");`,
        "hooks.mjs": "",
        "a.js": `require("module").register("./hooks.mjs", require("url").pathToFileURL(__filename));`,
      };
      expect(await node(files, ["--no-warnings", "a.js"], undefined, { NODE_OPTIONS: "-r ./preload.js" })).toEqual({
        stdout: "true\nfalse\n",
        stderr: "",
        exitCode: 0,
      });
    });

    test("hooks see the entry point imported after --import in NODE_OPTIONS", async () => {
      const files = {
        "hooks.mjs": `import { registerHooks } from "node:module";
          registerHooks({ resolve: (specifier, context, next) => (console.log(context.conditions.includes("import")), next(specifier)) });`,
        "a.js": "",
      };
      expect(await node(files, ["a.js"], undefined, { NODE_OPTIONS: "--import ./hooks.mjs" })).toEqual({
        stdout: "true\n",
        stderr: "",
        exitCode: 0,
      });
    });

    test.each([
      `setImmediate(() => { throw new Error("from the hooks"); })`,
      `Promise.reject(new Error("from the hooks"))`,
    ])("an uncaught error in the thread of the hooks is shown: %s", async fail => {
      const files = {
        "hooks.mjs": `export function resolve() { ${fail}; return new Promise(() => setInterval(() => {}, 1e6)); }`,
        "a.mjs": `import { register } from "node:module"; register("./hooks.mjs", import.meta.url); await import("./b.mjs");`,
      };
      expect(await node(files, ["--no-warnings", "a.mjs"])).toEqual({
        stdout: "",
        stderr: expect.stringContaining("Error: from the hooks\n"),
        exitCode: 1,
      });
    });
  });

  test.each([{}, { NODE_USE_ENV_PROXY: "1" }])("fetch() uses http_proxy with %j", async env => {
    const answer = (name: string) => (request: Request) => new Response(`${name} ${request.headers.get("user-agent")}`);
    using origin = Bun.serve({ port: 0, fetch: answer("origin") });
    using proxy = Bun.serve({ port: 0, fetch: answer("proxy") });
    const script = `fetch("${origin.url}").then(response => response.text()).then(console.log)`;
    const proxyEnv = { http_proxy: proxy.url.href, no_proxy: undefined, NO_PROXY: undefined };
    expect(await node({}, ["-e", script], undefined, { ...proxyEnv, ...env })).toEqual({
      stdout: "proxy node\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("fetch() follows the dispatchers of undici", async () => {
    const answer = (name: string) => (request: Request) =>
      new Response(`${name} ${request.headers.get("proxy-authorization")}`);
    using origin = Bun.serve({ port: 0, fetch: answer("origin") });
    using proxy = Bun.serve({ port: 0, fetch: answer("proxy") });
    const script = `
      import { Agent, EnvHttpProxyAgent, ProxyAgent, getGlobalDispatcher, setGlobalDispatcher } from "undici";
      const ask = async dispatcher => console.log(await (await fetch("${origin.url}", { dispatcher })).text());
      const original = getGlobalDispatcher();
      await ask(new ProxyAgent({ uri: "${proxy.url}", token: "Bearer x" }));
      setGlobalDispatcher(new EnvHttpProxyAgent());
      await ask();
      await ask(new Agent());
      setGlobalDispatcher(original);
      await ask();
    `;
    const proxyEnv = { http_proxy: proxy.url.href, no_proxy: undefined, NO_PROXY: undefined };
    expect(await node({ "main.mjs": script }, ["main.mjs"], undefined, proxyEnv)).toEqual({
      stdout: "proxy Bearer x\nproxy null\nproxy null\nproxy null\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.each([
    ["EnvHttpProxyAgent", { httpsProxy: "https://127.0.0.1:1", noProxy: "127.0.0.1" }, undefined],
    ["Agent", {}, "https://127.0.0.1:1"],
  ])("a direct request has the TLS options of its %s", async (name, options, http_proxy) => {
    using origin = Bun.serve({ port: 0, hostname: "127.0.0.1", tls, fetch: () => new Response("origin") });
    const script = `
      const connect = { ca: require("fs").readFileSync("ca.pem"), checkServerIdentity: () => console.log("checked") };
      const dispatcher = new (require("undici").${name})({ ...${JSON.stringify(options)}, connect });
      fetch("${origin.url}", { dispatcher }).then(response => response.text()).then(console.log);
    `;
    const inherited = Object.keys(bunEnv).filter(key => /_proxy$/i.test(key));
    const env = { ...Object.fromEntries(inherited.map(key => [key, undefined])), http_proxy };
    expect(await node({ "main.js": script, "ca.pem": tls.cert }, ["main.js"], undefined, env)).toEqual({
      stdout: "checked\norigin\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("an EnvHttpProxyAgent verifies the https: proxy that a redirect leads to", async () => {
    using origin = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => Response.redirect("http://example.test/"),
    });
    using proxy = Bun.serve({ port: 0, hostname: "127.0.0.1", tls, fetch: () => new Response("proxy") });
    const script = `
      const { EnvHttpProxyAgent } = require("undici");
      const connect = { rejectUnauthorized: false };
      const dispatcher = new EnvHttpProxyAgent({ httpProxy: "${proxy.url}", noProxy: "127.0.0.1", connect });
      fetch("${origin.url}", { dispatcher }).then(response => response.text(), error => error.cause.code).then(console.log);
    `;
    expect(await node({ "main.js": script }, ["main.js"])).toEqual({
      stdout: "DEPTH_ZERO_SELF_SIGNED_CERT\n",
      stderr: "",
      exitCode: 0,
    });
  });

  describe("with an https: proxy, the TLS options of a dispatcher", () => {
    const pem = (name: string) =>
      readFileSync(join(import.meta.dir, `../../js/node/test/fixtures/keys/${name}.pem`), "utf8");
    const files = {
      "origin-ca.pem": pem("ca1-cert"),
      "proxy.pem": tls.cert,
      "key.pem": pem("agent1-key"),
      "cert.pem": pem("agent1-cert"),
    };

    /** Asks twice, so the second request can find a pooled connection. The proxy redirects a request that is no CONNECT to the origin. */
    async function ask(name: string, options: string, { viaRedirect = false, trustsProxy = true } = {}) {
      using origin = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        tls: { key: files["key.pem"], cert: files["cert.pem"] },
        fetch: () => new Response("origin"),
      });
      const seen = new Set<string>();
      await using proxy = createServer({ ...tls, requestCert: true, rejectUnauthorized: false }, socket => {
        socket.on("error", () => {});
        socket.once("data", head => {
          const method = String(head).split(" ")[0];
          seen.add(socket.getPeerCertificate()?.subject ? `${method} with a certificate` : method);
          if (method !== "CONNECT") {
            return socket.end(
              `HTTP/1.1 302 Found\r\nLocation: ${origin.url}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`,
            );
          }
          const upstream = connect(origin.port!, "127.0.0.1", () => {
            socket.write("HTTP/1.1 200 OK\r\n\r\n");
            socket.pipe(upstream).pipe(socket);
          });
          upstream.on("error", () => socket.destroy());
          socket.on("close", () => upstream.destroy());
        });
      });
      await once(proxy.listen(0, "127.0.0.1"), "listening");
      const url = `https://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
      const script = `
        const read = name => require("fs").readFileSync(name);
        const ca = read("origin-ca.pem");
        const pin = (host, cert) => console.log("checked", cert.subject.CN);
        const dispatcher = new (require("undici").${name})({ connect: ${options} });
        const ask = () => fetch("${viaRedirect ? "http://example.test/" : origin.url}", { dispatcher })
          .then(response => response.text(), error => error.cause?.code ?? (error.cause ?? error).message);
        ask().then(async first => console.log(first, await ask()));
      `;
      const inherited = Object.keys(bunEnv).filter(key => /_proxy$/i.test(key));
      const { stdout, stderr, exitCode } = await node({ ...files, "main.js": script }, ["main.js"], undefined, {
        ...Object.fromEntries(inherited.map(key => [key, undefined])),
        http_proxy: url,
        https_proxy: url,
        no_proxy: viaRedirect ? "127.0.0.1" : undefined,
        NODE_EXTRA_CA_CERTS: trustsProxy ? "proxy.pem" : undefined,
      });
      expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
      return { lines: [...new Set(stdout.trim().split("\n"))], seen: [...seen] };
    }

    test("leave the connection to the proxy reusable after a redirect from a direct host", async () => {
      using origin = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        tls: { key: files["key.pem"], cert: files["cert.pem"] },
        fetch: () => Response.redirect("http://example.test/"),
      });
      using proxy = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        tls,
        fetch: (request, server) => new Response(String(server.requestIP(request)!.port)),
      });
      const script = `
        const connect = { ca: require("fs").readFileSync("origin-ca.pem"), checkServerIdentity() {} };
        const dispatcher = new (require("undici").EnvHttpProxyAgent)({ httpProxy: "${proxy.url}", noProxy: "127.0.0.1", connect });
        const ask = () => fetch("${origin.url}", { dispatcher }).then(response => response.text());
        ask().then(async first => console.log(first > 0, first === (await ask())));
      `;
      expect(
        await node({ ...files, "main.js": script }, ["main.js"], undefined, { NODE_EXTRA_CA_CERTS: "proxy.pem" }),
      ).toEqual({
        stdout: "true true\n",
        stderr: "",
        exitCode: 0,
      });
    });

    describe.each(["Agent", "EnvHttpProxyAgent"])("%s", name => {
      describe.each([
        ["in a tunnel", false, "CONNECT"],
        ["after a redirect to a direct host", true, "GET"],
      ])("apply to the origin %s", (_, viaRedirect, method) => {
        test("which they accept", async () => {
          expect(await ask(name, `{ ca, checkServerIdentity: pin }`, { viaRedirect })).toEqual({
            lines: ["checked agent1", "origin origin"],
            seen: [method],
          });
        });

        test("which they refuse", async () => {
          expect(await ask(name, `{ ca, checkServerIdentity: () => new Error("refused") }`, { viaRedirect })).toEqual({
            lines: ["refused refused"],
            seen: [method],
          });
        });
      });

      test.each([`{ ca: read("proxy.pem") }`, `{ rejectUnauthorized: false }`])(
        "do not verify the proxy: %s",
        async options => {
          expect(await ask(name, options, { trustsProxy: false })).toEqual({
            lines: ["DEPTH_ZERO_SELF_SIGNED_CERT DEPTH_ZERO_SELF_SIGNED_CERT"],
            seen: [],
          });
        },
      );

      test("show the proxy no client certificate", async () => {
        expect(await ask(name, `{ key: read("key.pem"), cert: read("cert.pem"), rejectUnauthorized: false }`)).toEqual({
          lines: ["origin origin"],
          seen: ["CONNECT"],
        });
      });
    });
  });

  test.skipIf(isWindows)("the socketPath of an EnvHttpProxyAgent takes the place of its proxy", async () => {
    const script = `
      const { EnvHttpProxyAgent } = require("undici");
      const connect = { socketPath: "origin.sock" };
      const dispatcher = new EnvHttpProxyAgent({ httpProxy: "http://a:b@127.0.0.1:1", noProxy: "", connect });
      const server = require("http").createServer((req, res) => res.end(req.url + " " + req.headers["proxy-authorization"]));
      server.listen(connect.socketPath, async () => {
        console.log(await (await fetch("http://example.test/path", { dispatcher })).text());
        server.close();
      });
    `;
    expect(await node({ "main.js": script }, ["main.js"])).toEqual({
      stdout: "/path undefined\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("a ProxyAgent has no TLS options for an https: proxy", async () => {
    const script = `
      const { ProxyAgent } = require("undici");
      for (const uri of ["http://localhost", "https://localhost"]) {
        for (const name of ["proxyTls", "requestTls"]) {
          try {
            new ProxyAgent({ uri, [name]: {} });
            console.log("made");
          } catch (error) {
            console.log(error.code);
          }
        }
      }
    `;
    expect(await node({}, ["-e", script])).toEqual({
      stdout: "made\nmade\nUND_ERR_NOT_SUPPORTED\nUND_ERR_NOT_SUPPORTED\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("a ProxyAgent with TLS options reports a URI that does not parse without its credentials", async () => {
    const script = `
      try {
        new (require("undici").ProxyAgent)({ uri: "http://alice:hunter2@127.0.0.1:99999", requestTls: {} });
      } catch (error) {
        console.log(error.code, error.message, error.input);
      }
    `;
    expect(await node({}, ["-e", script])).toEqual({
      stdout: "ERR_INVALID_URL Invalid URL http://127.0.0.1:99999\n",
      stderr: "",
      exitCode: 0,
    });
  });

  describe("process.execPath", () => {
    const child = (args: string[]) =>
      `const { stdout, stderr } = require("child_process").spawnSync(process.execPath, ${JSON.stringify(args)}); process.stdout.write(stdout + stderr);`;

    test("is the link, also in children and workers", async () => {
      const files = {
        "a.js": `console.log(process.execPath, process.argv[0]);
          ${child(["-p", "process.execPath"])}
          new Worker(require.resolve("./worker.js"));`,
        "worker.js": "console.log(process.execPath)",
      };
      expect(await node(files, ["a.js"])).toEqual({
        stdout: "<node> <node>\n<node>\n<node>\n",
        stderr: "",
        exitCode: 0,
      });
    });

    test("is found through PATH", async () => {
      using dir = tempDir("as-node-path", {});
      const link = linkNode(String(dir));
      const { PATH, Path, ...env } = bunEnv;
      await using proc = Bun.spawn({ cmd: ["node", "-p", "process.execPath"], env: { ...env, PATH: String(dir) } });
      expect((await proc.stdout.text()).trim()).toBe(link);
    });

    test("is the executable if argv0 names something else", async () => {
      using dir = tempDir("as-node-other", { "node": "#!/bin/sh\n" });
      chmodSync(join(String(dir), "node"), 0o755);
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-p", "process.execPath"],
        argv0: "node",
        env: { ...bunEnv, PATH: String(dir) },
      });
      expect((await proc.stdout.text()).trim()).toBe(process.execPath);
    });

    test.skipIf(isWindows)("still takes Bun's commands", async () => {
      const files = {
        "package.json": JSON.stringify({ scripts: { hello: "echo hello" } }),
        "test/unrelated.txt": "",
        "b.test.js": "test('passes', () => {})",
        "b.ts": "console.log(process.execPath === process.env.REAL)",
        "a.js": [["run", "--silent", "hello"], ["--smol", "run", "b.ts"], ["exec", "echo exec"], ["test"]]
          .map(args => `{${child(args)}}`)
          .join("\n"),
      };
      const { stdout } = await node(files, ["a.js"], undefined, { REAL: process.execPath });
      expect(stdout).toStartWith(`hello\ntrue\nexec\nbun test v`);
      expect(stdout).toContain("1 pass");
    });

    test("answers --revision, unless it is an argument of the script", async () => {
      await using bun = Bun.spawn({ cmd: [bunExe(), "--revision"], env: bunEnv });
      const files = { "a.js": `console.log(process.argv[2]); ${child(["--revision"])}` };
      expect(await node(files, ["a.js", "--revision"])).toEqual({
        stdout: `--revision\n${await bun.stdout.text()}`,
        stderr: "",
        exitCode: 0,
      });
    });

    test.each([
      [["--user-agent", "--revision"], 3],
      [["--user-agent", "a", "--revision"], 0],
      [["--user-agent=a", "--revision"], 0],
    ])("tells --revision from the value of another flag in %j", async (args, exitCode) => {
      const stdout = exitCode ? "" : expect.stringContaining(Bun.revision.slice(0, 9));
      expect(await node({ "a.js": "process.exit(3)" }, [...args, "a.js"])).toEqual({ stdout, stderr: "", exitCode });
    });

    test.each([
      [["--version", "--revision"], process.version],
      [["--user-agent", "--env-file=a", "--title=b", "-p", "process.title"], "b"],
    ])("%j prints %s", async (args, line) => {
      expect(await node({}, args)).toEqual({ stdout: line + "\n", stderr: "", exitCode: 0 });
    });

    test.each(["install.js", "install/index.js", "install"])("prefers the file %s to a command", async name => {
      const files = { [name]: "console.log('file')", "a.js": child(["install"]) };
      expect(await node(files, ["a.js"])).toEqual({ stdout: "file\n", stderr: "", exitCode: 0 });
    });

    test("a word after -e is not a command", async () => {
      expect(await node({}, ["-p", "process.argv[1]", "install"])).toEqual({
        stdout: "install\n",
        stderr: "",
        exitCode: 0,
      });
    });

    test("the full path of the link, started by another program, takes no command", async () => {
      const { stdout, stderr, exitCode } = await node({}, ["exec", "echo exec"]);
      expect(stdout).toBe("");
      expect(stderr).toContain("Cannot find module");
      expect(exitCode).toBe(1);
    });

    test.skipIf(isWindows)("takes Bun's commands in a shell string under --bun", async () => {
      using dir = tempDir("as-node-shell", {
        "package.json": JSON.stringify({ scripts: { a: "node a.js" } }),
        "a.js": "process.stdout.write(require('child_process').execSync(`${process.execPath} exec 'echo exec'`))",
      });
      await using proc = Bun.spawn({ cmd: [bunExe(), "--bun", "--silent", "run", "a"], cwd: String(dir), env: bunEnv });
      expect(await proc.stdout.text()).toBe("exec\n");
      expect(await proc.exited).toBe(0);
    });

    test("a typed `node install` is not a command", async () => {
      using dir = tempDir("as-node-typed", {});
      await using proc = Bun.spawn({
        cmd: [bunExe(), "install"],
        argv0: "node",
        cwd: String(dir),
        env: bunEnv,
        stderr: "pipe",
      });
      expect(await proc.stderr.text()).toContain("Cannot find module");
      expect(await proc.exited).toBe(1);
    });

    test.skipIf(isWindows)("can be started after the link is gone", async () => {
      const files = {
        "a.js": `const link = require("path").join(__dirname, "bin", "node");
          require("assert").strictEqual(process.execPath, link);
          require("fs").unlinkSync(link);
          ${child(["-v"])}
          console.log(Bun.spawnSync([process.execPath, "-p", "process.execPath === process.env.REAL"]).stdout.toString().trim());
          require("child_process").fork("b.js");`,
        "b.js": "console.log('forked')",
      };
      expect(await node(files, ["a.js"], undefined, { REAL: process.execPath })).toEqual({
        stdout: `${process.version}\ntrue\nforked\n`,
        stderr: "",
        exitCode: 0,
      });
    });

    test.skipIf(isWindows)("is not what the shell and --compile use", async () => {
      const files = {
        "a.js": `(async () => {
          console.log((await Bun.$\`bun -p "process.execPath === process.env.REAL"\`.env({ ...process.env, PATH: "/nowhere" }).text()).trim());
          await Bun.build({ entrypoints: ["b.js"], compile: { outfile: "out/app" } });
          console.log(Bun.spawnSync(["out/app", "-v"]).stdout.toString().trim());
        })();`,
        "b.js": "console.log(process.execPath, process.argv[2])",
      };
      expect(await node(files, ["a.js"], undefined, { REAL: process.execPath })).toEqual({
        stdout: "true\n<dir>/out/app -v\n",
        stderr: "",
        exitCode: 0,
      });
    });
  });
});

test.concurrent.each([
  [
    `function spin() { console.log("ready"); for (;;); } spin();`,
    "Main thread was executing JavaScript:\n    at spin (",
  ],
  [
    // (import "m" "f" (func $f)) (func (export "spin") (call $f) (loop (br 0)))
    `const bytes = Buffer.from("0061736d01000000010401600000020701016d0166000003020100070801047370696e00010a0b010900100003400c000b0b", "hex");
     (function enter() { new WebAssembly.Instance(new WebAssembly.Module(bytes), { m: { f() { console.log("ready"); } } }).exports.spin(); enter; })();`,
    "Main thread was executing JavaScript:\n    at enter (",
  ],
  [`setInterval(() => {}, 1e6); setImmediate(console.log, "ready");`, "Main thread was not executing JavaScript.\n"],
  [
    `new (require("worker_threads").Worker)("for (;;);", { eval: true, name: "a" }).on("online", () => console.log("ready"));`,
    "Main thread was not executing JavaScript.\nResources keeping the event loop alive:\n    Worker (thread 1, name 'a')\n",
  ],
])("--process-timeout ends %s", async (source, state) => {
  // The deadline counts from the start of the process, so it can pass before the script runs.
  for (let timeout = 200; ; timeout *= 2) {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        `--process-timeout=${timeout}ms`,
        "-e",
        `process.on("exit", () => console.log("exit")); ${source}`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    if (stdout === "" && timeout < 3200) continue;
    expect(stderr.replaceAll("\r\n", "\n")).toStartWith(
      `(node:${proc.pid}) Process timed out after ${timeout}ms (--process-timeout). Exiting with code 124.\n${state}`,
    );
    expect(stdout).toBe("ready\n");
    expect(exitCode).toBe(124);
    return;
  }
});

test.concurrent.each([
  ["-e", `console.log(loaded)`, "vm path fs"],
  ["-e", `process.stdout, console.log, console.log(eval(LOADED))`, "util fs/promises"],
  ["-e", `new (require("worker_threads").Worker)("console.log(" + LOADED + ")", { eval: true })`, "fs"],
])("node %s loads no module that it can do without: %s", async (flag, source, names) => {
  const loaded = `${JSON.stringify(names)}.split(" ").filter(name => process.moduleLoadList.includes("NativeModule " + name)).join()`;
  await using proc = Bun.spawn({
    cmd: [bunExe(), flag, `const loaded = ${loaded}, LOADED = ${JSON.stringify(loaded)}; ${source}`],
    argv0: "node",
    env: bunEnv,
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe("\n");
  expect(exitCode).toBe(0);
});

test.concurrent("node -p prints with the global console", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-p", `console.group(), "a\\nb"`],
    argv0: "node",
    env: bunEnv,
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe("  a\n  b\n");
  expect(exitCode).toBe(0);
});

describe.concurrent("the console of node", () => {
  async function node(source: string) {
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", source], argv0: "node", env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  test.each(["", `require("util");`, "process.stdout, process.stderr;"])(
    "formats primitives after %p",
    async before => {
      expect(
        await node(`${before}
        console.log("\\ud800é", -0, 1.5, null, undefined, true, "%s");
        console.log();
        console.info("100%");
        console.debug("%s", "a");
        console.error(1, "b");`),
      ).toEqual({ stdout: "�é -0 1.5 null undefined true %s\n\n100%\na\n", stderr: "1 b\n", exitCode: 0 });
    },
  );

  // NodeCommandLine.cpp formats some of these by itself.
  test.each(["", "process.stdout;"])("prints what util.format() answers after %p", async before => {
    const { stdout, stderr, exitCode } = await node(`${before}
      const text = length => Buffer.alloc(length, "x").toString();
      const circular = { a: {} };
      circular.a.b = circular;
      const deep = n => (n ? [deep(n - 1)][0] : new Error("deep"));
      Error.stackTraceLimit = 20;
      const values = [
        {}, [], [[]], { a: -0, b: null, c: undefined, d: 1.5e300, e: true, f: "", g: "é" }, { "a-b": 1, $: 2, "": 3, "1a": 4 },
        ...Array.from({ length: 24 }, (_, i) => [{ a: text(60 + i) }, { a: [{ b: text(50 + i), c: 1 }] }, [text(30), text(25 + i)]]).flat(),
        { a: { b: { c: 1 } } }, { a: { b: { c: {} } } }, { a: { b: { c: { d: 1 } } } }, circular,
        [1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5, 6, 7], [, 1], Object.assign([1], { a: 1 }), { 0: 1, a: 2 },
        ["it's"], ["a\\nb"], ["\\\\"], ["\\x7f"], ["\\ud800"], [text(10001)], { ["__proto__"]: 1 }, { [Symbol("a")]: 1 },
        { get a() { return 1; } }, { a: 1n }, { a() {} }, { __proto__: null }, new (class A {})(), new Proxy({ a: 1 }, {}),
        { [Symbol.toStringTag]: "A" }, { [Symbol.for("nodejs.util.inspect.custom")]: () => "custom" },
        Object.defineProperty({}, "a", { value: 1 }),
        new Error("a"), new Error(), new TypeError("a", { cause: 1 }), new AggregateError([1], "a"), [new Error("a")],
        new (class A extends Error {})("a"), deep(0), deep(15),
        ...[{ code: "A", b: { c: [1] } }, { name: "A" }, { message: "b" }, { stack: "Error: b" }].map(it => Object.assign(new RangeError("a"), it)),
      ];
      const calls = [
        ...values.map(value => [value]),
        ["a", { b: 1 }, "c", 2], ["%s %d %s", "a", -0, null, [1]], ["%s %s", "a"], ["%%%s%", 1, 2], ["%x %", 1], ["%%", 1],
        ["%d", "1"], ["%s", { a: 1 }], ["%j %i %f %c%O", 1, 1.5, "1.5", "", {}],
      ];
      for (const call of calls) console.log(...call);
      console.error(calls.map(call => require("util").format(...call)).join("\\n"));`);
    expect(stdout).toBe(stderr);
    expect(stdout).toStartWith("{}\n[]\n[ [] ]\n");
    expect(exitCode).toBe(0);
  });

  test.each([
    `Error.prepareStackTrace = prepare, new Error("a")`,
    `delete Error.prepareStackTrace, Error.prepareStackTrace = prepare, new Error("a")`,
    `Object.setPrototypeOf(require("vm").runInNewContext("Error.prepareStackTrace = prepare, new Error('a')", { prepare }), Error.prototype)`,
  ])("prints the operands before an error as they were before Error.prepareStackTrace ran: %s", async error => {
    const { stdout } = await node(`const seen = { calls: 0 };
      const prepare = () => (seen.calls++, "Error: a\\n    at x");
      console.log(seen, (${error}), new Map());`);
    expect(stdout).toBe("{ calls: 0 } Error: a\n    at x Map(0) {}\n");
  });

  test.each([
    ["", "\nError: a\n    at x {\n  code: 'A',\n  list: [ 1, { b: 2 } ]\n}\n"],
    [`process.env = { get FORCE_COLOR() { throw 1; } };`, "\nError: a\n    at x\n"],
    [`process.env = { ...process.env, FORCE_COLOR: "1", NO_COLOR: undefined };`, "  code: \x1b[32m'A'\x1b[39m,\n"],
    [`require("util").inspect.defaultOptions.maxArrayLength = 1;`, "  list: [ 1, ... 1 more item ]\n"],
  ])("reports an uncaught plain error after %p", async (before, expected) => {
    // What the text of -e itself throws has the line above its stack, and is not plain.
    const { stderr, exitCode } = await node(`${before}
      const error = Object.assign(new Error("a"), { code: "A", list: [1, { b: 2 }] });
      error.stack = "Error: a\\n    at x";
      setImmediate(() => { throw error; });`);
    expect(stderr).toInclude(expected);
    expect(exitCode).toBe(1);
  });

  test("follows util.inspect.defaultOptions", async () => {
    const { stdout } = await node(`require("util").inspect.defaultOptions.numericSeparator = true; console.log(1e6)`);
    expect(stdout).toBe("1_000_000\n");
  });

  test.each(["numericSeparator", "circular", "FORCE_COLOR", "isTTY", "fs", "start", "loaded"])(
    "does not take %s from Object.prototype",
    async name => {
      const { stdout, stderr } = await node(`Object.prototype.${name} = 1;
        console.log("%d", 1e6, { a: 1 }); console.dir({ a: 1 }); throw new Error("b");`);
      expect(stdout).toBe("1000000 { a: 1 }\n{ a: 1 }\n");
      expect(stderr).toInclude("^\n\nError: b\n");
    },
  );

  test.each([
    `const { write } = process.stdout; process.stdout.write = text => write.call(process.stdout, "> " + text);`,
    `console._stdout = new (require("stream").Writable)({ write(text, _, done) { require("fs").writeSync(1, "> " + text); done(); } });`,
  ])("writes to what script has put in place: %s", async replace => {
    const { stdout } = await node(`console.log("a"); ${replace} console.log("b"); console.log({});`);
    expect(stdout).toBe("a\n> b\n> {}\n");
  });

  test.each([
    ["console.log(line)", "stdout"],
    ["process.stdout, console.log(line)", "stdout"],
    [`console.error("%s", line)`, "stderr"],
  ] as const)("all of %s is written before process.exit()", async (print, stream) => {
    const output = await node(`const line = Buffer.alloc(999, "a").toString();
      for (let i = 0; i < 2000; i++) ${print};
      process.exit(1);`);
    expect(output[stream].length).toBe(2_000_000);
  });

  test("all of an uncaught exception is written", async () => {
    const { stderr } = await node(`process.stderr; throw new Error(Buffer.alloc(2e6, "a").toString())`);
    expect(stderr).toInclude("Error: " + Buffer.alloc(2e6, "a").toString());
  });

  test.each(["boom", "", "failed\n    at 10.0.0.1:5432"])(
    "Bun.inspect() has the callers of an anonymous function once the stack was read: %j",
    async message => {
      const { stdout } = await node(`function caller(make) { return make(); }
        const error = caller(() => new Error(${JSON.stringify(message)}));
        error.stack;
        console.log(Bun.inspect(error));`);
      expect(stdout.match(/^ {6}at .*/gm)!.slice(0, 2)).toEqual([
        expect.stringMatching(/at \S+:2:36$/),
        expect.stringMatching(/at caller \(\S+:1:32\)$/),
      ]);
    },
  );

  test("keeps its place among the writes to process.stdout", async () => {
    const { stdout } = await node(`for (let i = 0; i < 2000; i++) {
      const line = String(i).padEnd(999);
      i % 2 ? console.log(line) : process.stdout.write(line + "\\n");
    }`);
    expect(stdout.split("\n", 2000).map(Number)).toEqual(Array.from({ length: 2000 }, (_, i) => i));
  });
});

describe.concurrent("a native call runs no tick in the middle of", () => {
  const body = `process.nextTick(() => console.log("tick")); require("fs").watch(".").close(); console.log("end");`;
  test.each([
    ["-e", body],
    ["an eval Worker", `new (require("worker_threads").Worker)(${JSON.stringify(body)}, { eval: true })`],
    [
      "an 'unhandledRejection' listener",
      `process.on("unhandledRejection", () => { ${body} }); setTimeout(() => void Promise.reject(1));`,
    ],
  ])("%s", async (_, source) => {
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", source], argv0: "node", env: bunEnv });
    expect(await Promise.all([proc.stdout.text(), proc.exited])).toEqual(["end\ntick\n", 0]);
  });
});

test.concurrent("an eval Worker runs its ticks ahead of the error of its script", async () => {
  const worker = `process.nextTick(() => require("worker_threads").parentPort.postMessage("tick")); throw "error";`;
  const source = `new (require("worker_threads").Worker)(${JSON.stringify(worker)}, { eval: true })
    .on("message", console.log).on("error", () => {})`;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", source], argv0: "node", env: bunEnv });
  expect(await Promise.all([proc.stdout.text(), proc.exited])).toEqual(["tick\n", 0]);
});

test.concurrent.each([
  ["terminate() ends it", "", `worker.terminate().then(() => console.log("done"))`],
  [
    "the process exits although the main thread compiled the loop",
    "new WebAssembly.Instance(wasm, { m: { f: () => 0 } }).exports.spin();",
    `(console.log("done"), process.exit())`,
  ],
])("a Worker in a loop of compiled WebAssembly: %s", async (_, before, whenInLoop) => {
  // (import "m" "f" (func $f (result i32))) (func (export "spin") (if (call $f) (then (loop (br 0)))))
  const hex =
    "0061736d010000000108026000017f600000020701016d0166000003020101070801047370696e00010a0e010c001000044003400c000b0b0b";
  const inWorker = `const { parentPort, workerData } = require("worker_threads");
    new WebAssembly.Instance(workerData, { m: { f: () => (parentPort.postMessage(0), 1) } }).exports.spin();`;
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const wasm = new WebAssembly.Module(Buffer.from("${hex}", "hex")); ${before}
       const worker = new (require("worker_threads").Worker)(${JSON.stringify(inWorker)}, { eval: true, workerData: wasm });
       worker.on("message", () => ${whenInLoop});`,
    ],
    argv0: "node",
    // Destroying the VM waits for every Worker.
    env: {
      ...bunEnv,
      BUN_JSC_useWasmIPInt: "0",
      BUN_DESTRUCT_VM_ON_EXIT: "0",
      ASAN_OPTIONS: `${bunEnv.ASAN_OPTIONS ?? ""}:detect_leaks=0`,
    },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
});

test("the origin of an eval follows Error.prepareStackTrace and the source map switch", () => {
  const map = { version: 3, sources: ["orig.ts"], names: [], mappings: "AAyBA;AACA;AACA" };
  using dir = tempDir("as-node-eval-origin", {
    "gen.cjs": `let n = 0;
function site() { return eval("new Error()" + " ".repeat(n++)); }
const file = () => console.log(site().stack.match(/eval at site \\(.*?(\\w+\\.\\w+):\\d+/)[1]);
file();
Error.prepareStackTrace = (error, sites) => sites[0].getEvalOrigin();
file();
Error.prepareStackTrace = undefined;
file();
process.setSourceMapsEnabled(false);
file();
require("module").setSourceMapsSupport(true);
file();
//# sourceMappingURL=data:application/json;base64,${btoa(JSON.stringify(map))}`,
  });
  const { stdout } = fakeNodeRun(String(dir), ["--enable-source-maps", "gen.cjs"]);
  expect(stdout.split(/\r?\n/)).toEqual(["orig.ts", "gen.cjs", "orig.ts", "gen.cjs", "orig.ts"]);
});

describe("URL specifiers", () => {
  test.each(["application/javascript-jsx", "application/typescript-jsx", "text/tsx"])("data:%s runs", mime => {
    using dir = tempDir("as-node-data", { "main.mjs": `import "data:${mime},console.log(1)";` });
    expect(fakeNodeRun(String(dir), "main.mjs").stdout).toBe("1");
  });

  test("a type attribute picks the loader of a data: URL", () => {
    using dir = tempDir("as-node-data", {
      "main.mjs": `console.log((await import("data:text/plain,a=1", { with: { type: "toml" } })).default.a);`,
    });
    expect(fakeNodeRun(String(dir), "main.mjs").stdout).toBe("1");
  });

  test("a decoded path follows a symlink, but guesses no file", () => {
    using dir = tempDir("as-node-decode", {
      "c.js": "",
      "c/index.js": "",
      "d.js": "",
      "main.mjs": `for (const url of ["./a%20b.js", "./c#/x.js", "./d#/x.js"])
        console.log(await import(url).then(() => "loaded", () => "refused"));`,
    });
    symlinkSync("c.js", join(String(dir), "a b.js"));
    expect(fakeNodeRun(String(dir), "main.mjs").stdout).toBe("loaded\nrefused\nrefused");
  });

  test("import.meta.resolve() returns a URL that has no host", () => {
    const urls = ["npm:foo", "mailto:x", "node:fs", "bun:sqlite"];
    using dir = tempDir("as-node-scheme", {
      "main.mjs": `for (const url of ${JSON.stringify(urls)}) console.log(import.meta.resolve(url));`,
    });
    expect(fakeNodeRun(String(dir), "main.mjs").stdout).toBe(urls.join("\n"));
  });

  test("import.meta.resolve() with a parent URL", () => {
    const cases = [
      ["foo", "http://a/b/c.js", "ERR_INVALID_URL"],
      ["foo", "HTTPS://a/b/c.js", "ERR_INVALID_URL"],
      ["foo", "custom://a/b", "ERR_INVALID_URL"],
      ["foo", "node:fs", "ERR_INVALID_URL"],
      ["@scope", "https://a/b/c.js", "ERR_INVALID_URL_SCHEME"],
      [".foo", "https://a/b/c.js", "ERR_INVALID_URL_SCHEME"],
      ["a%20b", "https://a/b/c.js", "ERR_INVALID_URL_SCHEME"],
      ["/x", "https://a/b/c.js", "https://a/x"],
      ["..", "https://a/b/c.js", "https://a/"],
      ["//", "https://a/b/c.js", "ERR_UNSUPPORTED_RESOLVE_REQUEST"],
      ["/x", "blob:abc", "ERR_UNSUPPORTED_RESOLVE_REQUEST"],
      ["/x", "data:text/javascript,", "ERR_UNSUPPORTED_RESOLVE_REQUEST"],
      [".", "file:///C:/a/b/c.js", "file:///C:/a/b/"],
      ["..", "file:///C:/a/b/c.js", "file:///C:/a/"],
      ["npm:foo", "file:///C:/a/b/c.js", "npm:foo"],
    ];
    const source = `console.log(JSON.stringify(JSON.parse(process.env.CASES).map(([specifier, parent]) => {
      try { return [specifier, parent, import.meta.resolve(specifier, parent)]; } catch (e) { return [specifier, parent, e.code]; }
    })))`;
    const args = ["--experimental-import-meta-resolve", "--input-type=module", "-e", source];
    expect(JSON.parse(fakeNodeRun(import.meta.dir, args, { CASES: JSON.stringify(cases) }).stdout)).toEqual(cases);
  });

  test("import.meta.resolve() takes a URL object as parent, and normalizes an https: URL", () => {
    using dir = tempDir("as-node-url-parent", {
      "node_modules/.keep": "",
      "sub/node_modules/p/index.js": "",
      "main.mjs": `const root = new URL(".", import.meta.url).href;
        console.log(import.meta.resolve("p", new URL("sub/a.js", root)).replace(root, ""));
        try { import.meta.resolve("p", new URL("https://a/b.js")); } catch (e) { console.log(e.code); }
        console.log(import.meta.resolve("https://A:443/b/../c d"));`,
    });
    expect(fakeNodeRun(String(dir), ["--experimental-import-meta-resolve", "main.mjs"]).stdout).toBe(
      "sub/node_modules/p/index.js\nERR_INVALID_URL\nhttps://a/c%20d",
    );
  });

  test("import.meta.resolve() prefers a tsconfig alias to a URL", () => {
    using dir = tempDir("as-node-alias", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "app:*": ["./src/*"] } } }),
      "src/worker.ts": "",
      "main.mjs": `console.log(import.meta.resolve("app:worker"));`,
    });
    expect(fakeNodeRun(String(dir), "main.mjs").stdout).toEndWith("/src/worker.ts");
  });

  test("import.meta.resolve() warns about a guessed entry point", () => {
    using dir = tempDir("as-node-dep0151", {
      "node_modules/p/package.json": `{ "type": "module" }`,
      "node_modules/p/index.js": "",
      "main.mjs": `process.on("warning", w => console.log(w.code)); import.meta.resolve("p");`,
    });
    expect(fakeNodeRun(String(dir), "main.mjs").stdout).toBe("DEP0151");
  });

  test("a double slash in an exports pattern warns, and gets no extension", () => {
    using dir = tempDir("as-node-dep0166", {
      "node_modules/p/package.json": `{ "exports": { "./*": "./lib/*" } }`,
      "node_modules/p/lib/a.js": "module.exports = 1;",
      "main.cjs": `process.on("warning", w => console.log(w.code, w.message.split(" module resolution")[0]));
        console.log(require("p/a"), require("p//a.js"));
        try { require("p//a"); } catch (e) { console.log(e.code); }`,
    });
    expect(fakeNodeRun(String(dir), "main.cjs").stdout.split("\n")).toEqual([
      "1 1",
      "MODULE_NOT_FOUND",
      ...["a.js", "a"].map(
        name =>
          `DEP0166 Use of deprecated double slash resolving "./lib//${name}" for module request ".//${name}" matched to "./*" in the "exports" field`,
      ),
    ]);
  });

  test("an escaped question mark in an exports target is part of the name", () => {
    using dir = tempDir("as-node-target-escape", {
      "node_modules/p/package.json": `{ "exports": "./a.mjs%3Fx" }`,
      "node_modules/p/a.mjs": "",
      "main.mjs": `console.log(await import("p").catch(e => e.code));`,
    });
    expect(fakeNodeRun(String(dir), "main.mjs").stdout).toBe("ERR_MODULE_NOT_FOUND");
  });

  test("a file of no type that redeclares a CommonJS variable is an ES module", () => {
    const files = {
      "const.js": "const require = 1;",
      "let.js": "let exports;",
      "class.js": "class module {}",
      "pattern.js": "const { __dirname } = {};",
      "var.js": "var __filename;",
      "function.js": "async function require() {}",
      "nested.js": "{ const module = 1; }",
      "typed.cjs": "const require = 1;",
    };
    using dir = tempDir("as-node-redeclared", {
      ...Object.fromEntries(Object.entries(files).map(([name, text]) => [name, `${text} console.log(typeof this);`])),
      "main.cjs": `for (const name of process.argv.slice(2)) try { require("./" + name); } catch (e) { console.log(e.name); }`,
    });
    expect(fakeNodeRun(String(dir), ["main.cjs", ...Object.keys(files)]).stdout.replaceAll("\n", " ")).toBe(
      "undefined undefined undefined undefined object object object SyntaxError",
    );
  });

  test("--no-experimental-detect-module keeps such a file CommonJS, whatever is cached", () => {
    using dir = tempDir("as-node-no-detect", {
      "const.js": `const require = 1; console.log(typeof this); // ${Buffer.alloc(60_000, "x")}`,
      "main.cjs": `try { require("./const.js"); } catch (e) { console.log(e.name); }`,
    });
    const env = {
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: join(String(dir), "cache"),
      BUN_DEBUG_ENABLE_RESTORE_FROM_TRANSPILER_CACHE: "1",
    };
    const run = (...flags: string[]) => fakeNodeRun(String(dir), [...flags, "main.cjs"], env).stdout;
    expect([run(), run("--no-experimental-detect-module"), run()]).toEqual(["undefined", "SyntaxError", "undefined"]);
  });
});

// /dev/pts has only character devices, and making one takes privileges.
test.skipIf(!isLinux)("cpSync() passes over nested devices", () => {
  using dir = tempDir("as-node-cp", {
    "main.cjs": `const fs = require("fs");
      fs.cpSync("/dev/pts", "out", { recursive: true });
      console.log(fs.existsSync("/dev/pts/ptmx"), fs.readdirSync("out").length);`,
  });
  expect(fakeNodeRun(String(dir), "main.cjs").stdout).toBe("true 0");
});

describe.concurrent("Web APIs", () => {
  async function evaluate(args: string[], expression: string, expected: string) {
    using temp = tempDir("fake-node-web", {
      "index.cjs": `(async () => ${expression})().catch(it => it.code ?? it.name).then(it => console.log(String(it)));`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...args, "index.cjs"],
      cwd: String(temp),
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: expected + "\n", stderr: "", exitCode: 0 });
  }
  const asNode = (expression: string, expected: string) => evaluate(["--bun", "node"], expression, expected);
  const asBun = (expression: string, expected: string) => evaluate([], expression, expected);
  const form = `new Response("\\uFEFFa=1", { headers: { "content-type": "application/x-www-form-urlencoded" } })`;
  const withEntry = (method: string, args: string) =>
    `((it, ...args) => (it.${method}("a", ...args), it))(new FormData(), ${args})`;

  test.each([
    [`${withEntry("append", "new Blob()")}.get("a").name`, "undefined", "blob"],
    [`/filename="(.*)"/.exec(await new Response(${withEntry("set", "new Blob()")}).text())[1]`, "", "blob"],
    [`${withEntry("append", `new File([], "")`)}.get("a").name`, "", ""],
    [`new Blob(["a", null, undefined, , "b"]).text()`, "ab", "anullundefinedundefinedb"],
    [`new File(new Set(["a", null]), "name").text()`, "a", "anull"],
    [`(await ${form}.formData()).has("a")`, "true", "false"],
    [`new TextEncoder().encodeInto("a", new Int8Array(1)).written`, "1", "ERR_INVALID_ARG_TYPE"],
    [`typeof (0, performance.now)()`, "number", "ERR_INVALID_THIS"],
    [`typeof performance.now.call({})`, "number", "ERR_INVALID_THIS"],
    [`typeof new Proxy(performance, {}).now()`, "number", "number"],
    [`typeof { ...performance, now: performance.now }.now()`, "number", "number"],
    [`typeof performance.now.call({ ...performance })`, "number", "number"],
    [`((globalThis.crypto = 1), typeof crypto)`, "number", "object"],
    [`(class { static { globalThis.crypto = 1 } }, typeof crypto)`, "number", "TypeError"],
    [`(Object.defineProperty(globalThis, "crypto", { value: 1 }), typeof crypto)`, "number", "number"],
    [`((crypto.subtle = 1), typeof crypto.subtle)`, "object", "object"],
    [`(class { static { crypto.subtle = 1 } }, typeof crypto.subtle)`, "object", "TypeError"],
  ])("%s is %j as bun, and %j as in Node", async (expression, inBun, inNode) => {
    await Promise.all([asBun(expression, inBun), asNode(expression, inNode)]);
  });

  test("the getter of crypto needs no receiver", () =>
    asNode(`(({ get }) => () => get() === crypto)(Object.getOwnPropertyDescriptor(globalThis, "crypto"))()`, "true"));

  test.each([
    [`[b, b.slice(1), new Blob([b])].map(it => typeof it.name)`, "undefined,undefined,undefined"],
    [`${withEntry("append", "b")}.get("a").name`, "blob"],
    [`${withEntry("append", "b.slice(1)")}.get("a").name`, "blob"],
    [`${withEntry("append", "b, b.name")}.get("a").name`, "blob"],
    [`${withEntry("append", `b, b.name ?? "upload.txt"`)}.get("a").name`, "upload.txt"],
  ])("a Blob has no name: %s", (expression, expected) =>
    asNode(`require("fs").openAsBlob("index.cjs").then(b => ${expression})`, expected),
  );

  test.each([
    [`${withEntry("append", `Bun.file("index.cjs")`)}.get("a").name`, "index.cjs"],
    [`new Blob(new Uint8Array([97])).text()`, "a"],
    [`require("vm").runInNewContext("typeof crypto", Object.create(globalThis))`, "object"],
  ])("unlike in Node, %s is %j under both names", async (expression, expected) => {
    await Promise.all([asBun(expression, expected), asNode(expression, expected)]);
  });
});

// macOS has the system's ICU.
test.concurrent.skipIf(isMacOS)("node replaces a language that is an alias", async () => {
  const canonical = {
    "cmn": "zh",
    "cmn-Hant-TW-u-nu-hanidec": "zh-Hant-TW-u-nu-hanidec",
    "ger-1996": "de-1996",
    "tl-PH-x-a": "fil-PH-x-a",
    "sh": "sr-Latn",
    "sh-Cyrl-BA": "sr-Cyrl-BA",
    "prs": "fa-AF",
    "tw-GH": "ak-GH",
    "twi": "ak",
    "bh-IN": "bho-IN",
    "bih": "bho",
    "tw": "tw",
    "bh": "bh",
    "pcm": "pcm",
    "und-Latn": "und-Latn",
  };
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-p",
      `JSON.stringify({
         canonical: Intl.getCanonicalLocales(${JSON.stringify(Object.keys(canonical))}),
         supported: Intl.DateTimeFormat.supportedLocalesOf(["tw", "bh", "tl"]),
       })`,
    ],
    argv0: "node",
    env: bunEnv,
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(JSON.parse(stdout)).toEqual({ canonical: Object.values(canonical), supported: ["fil"] });
  expect(exitCode).toBe(0);
});

describe.concurrent("loading and callbacks", () => {
  const cases: [name: string, argv0: string, files: Record<string, string>, stdout: string][] = [
    [
      "CommonJS files of a node:vfs file system run in import order",
      "bun",
      {
        "main.cjs": `const vfs = require("node:vfs").create();
          vfs.writeFileSync("/entry.mjs", 'import "./first.mjs"; import "./b.cjs";');
          vfs.writeFileSync("/first.mjs", 'import "./b.cjs"; import "./a.cjs";');
          for (const name of "ab") vfs.writeFileSync("/" + name + ".cjs", "module.exports = console.log('" + name + "');");
          vfs.mount();
          import(require("url").pathToFileURL(vfs.mountPoint + "/entry.mjs"));`,
      },
      "b\na\n",
    ],
    [
      "a file that was required for its path is imported like any other",
      "node",
      {
        "main.cjs": `require("./a.json", { type: "file" }); require("./b.cjs", { type: "file" }); import("./entry.mjs");`,
        "entry.mjs": `import "./first.cjs"; import "./b.cjs"; import a from "./a.json" with { type: "json" }; console.log(a.name);`,
        "first.cjs": `module.exports = console.log("first");`,
        "a.json": `{ "name": "a" }`,
        "b.cjs": `module.exports = console.log("b");`,
      },
      "first\nb\na\n",
    ],
    [
      "enterWith() in the script of an eval Worker does not reach an earlier observer",
      "node",
      {
        "main.cjs": `new (require("worker_threads").Worker)(require("fs").readFileSync("worker.txt", "utf8"), { eval: true });`,
        "worker.txt": `const storage = new (require("async_hooks").AsyncLocalStorage)();
          new PerformanceObserver(() => console.log(String(storage.getStore()))).observe({ type: "mark" });
          performance.mark("m");
          storage.enterWith("script");`,
      },
      "undefined\n",
    ],
    [
      "the call of an immediately called function has its line with a comment in the arguments",
      "node",
      {
        "main.cjs": `(function () {\n  console.log(new Error().stack.split("\\n")[2].split(":").at(-2));\n})(/* arg */ 1);`,
      },
      "3\n",
    ],
    [
      "a net.Socket over a handle of the program writes through _writeGeneric()",
      "node",
      {
        "main.cjs": `const socket = new (require("net").Socket)({ handle: { readStart: () => 0 }, readable: false });
          socket._writeGeneric = (writev, data) => console.log(writev + " " + data);
          socket.write("x");`,
      },
      "false x\n",
    ],
  ];
  test.each(cases)("%s", async (_name, argv0, files, expected) => {
    using dir = tempDir("as-node-loading", files);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--no-warnings", "--experimental-vfs", "main.cjs"],
      argv0,
      cwd: String(dir),
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: expected, stderr: "", exitCode: 0 });
  });
});

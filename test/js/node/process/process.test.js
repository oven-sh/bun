import { spawnSync, which } from "bun";
import { CString, dlopen, ptr } from "bun:ffi";
import { memoryUsage as jscMemoryUsage } from "bun:jsc";
import { describe, expect, it } from "bun:test";
import { familySync } from "detect-libc";
import {
  bunEnv,
  bunExe,
  isASAN,
  isDebug,
  isLinux,
  isMacOS,
  isRoot,
  isWindows,
  nodeExe,
  tempDir,
  tmpdirSync,
} from "harness";
import { constants as zlibConstants } from "node:zlib";
import { cpus, networkInterfaces } from "os";
import { basename, join, resolve } from "path";
import { getHeapStatistics } from "v8";

const process_sleep = resolve(import.meta.dir, "process-sleep.js");

/**
 * Helper function to run inline fixture code and return stdout and exit code
 */
async function runInlineFixture(script, expectedStdout = null, expectedCode = 0) {
  using dir = tempDir("process-test", {
    "index.js": script,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), join(String(dir), "index.js")],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);

  if (expectedStdout !== null) {
    expect(stdout).toBe(expectedStdout);
  }
  expect(exitCode).toBe(expectedCode);

  return { stdout, exitCode };
}

it("process", () => {
  // this property isn't implemented yet but it should at least return a string
  const isNode = !process.isBun;

  // process.title defaults to argv[0] as invoked, matching Node
  // (uv_get_process_title semantics), so it is the executable path here.
  if (!isNode && process.platform !== "win32" && typeof process.title !== "string")
    throw new Error("process.title is not a string");
  if (!isNode && process.platform !== "win32" && process.title.length === 0) throw new Error("process.title is empty");

  if (process.platform !== "win32" && typeof process.env.USER !== "string")
    throw new Error("process.env is not an object");

  if (process.platform !== "win32" && process.env.USER.length === 0)
    throw new Error("process.env is missing a USER property");

  if (process.platform !== "darwin" && process.platform !== "linux" && process.platform !== "win32")
    throw new Error("process.platform is invalid");

  if (isNode) throw new Error("process.isBun is invalid");

  // partially to test it doesn't crash due to various strange types
  process.env.BACON = "yummy";
  if (process.env.BACON !== "yummy") {
    throw new Error("process.env is not writable");
  }

  delete process.env.BACON;
  if (typeof process.env.BACON !== "undefined") {
    throw new Error("process.env is not deletable");
  }

  process.env.BACON = "yummy";
  if (process.env.BACON !== "yummy") {
    throw new Error("process.env is not re-writable");
  }
  if (!JSON.stringify(process.env)) {
    throw new Error("process.env is not serializable");
  }

  if (typeof JSON.parse(JSON.stringify(process.env)).toJSON !== "undefined") {
    throw new Error("process.env should call toJSON to hide its internal state");
  }

  // Make sure it doesn't crash
  expect(Bun.inspect(process).length > 0).toBe(true);

  let cwd = process.cwd();
  process.chdir("../");
  expect(process.cwd()).toEqual(resolve(cwd, "../"));
  process.chdir(cwd);
  expect(cwd).toEqual(process.cwd());
});

it("process.title with UTF-16 characters", () => {
  // Test with various UTF-16 characters
  process.title = "Hello, 世界! 🌍";
  expect(process.title).toBe("Hello, 世界! 🌍");

  // Test with emoji only
  process.title = "🌍🌎🌏";
  expect(process.title).toBe("🌍🌎🌏");

  // Test with mixed ASCII and UTF-16
  process.title = "Test 测试 тест";
  expect(process.title).toBe("Test 测试 тест");

  // Test with emoji and text
  process.title = "Bun 🐰";
  expect(process.title).toBe("Bun 🐰");

  process.title = "bun";
  expect(process.title).toBe("bun");
});

describe.skipIf(!isWindows)("process.title with a dedicated console", () => {
  async function run(code) {
    using dir = tempDir("process-title-console", {
      "index.js": `
        const { symbols } = require("bun:ffi").dlopen("kernel32.dll", {
          GetConsoleTitleW: { args: ["ptr", "u32"], returns: "u32" },
          SetConsoleTitleW: { args: ["ptr"], returns: "i32" },
        });
        const getConsoleTitle = () => {
          const buffer = Buffer.alloc(32768);
          return buffer.toString("utf16le", 0, 2 * symbols.GetConsoleTitleW(buffer, buffer.length / 2));
        };
        const setConsoleTitle = title => {
          if (!symbols.SetConsoleTitleW(Buffer.from(title + "\\0", "utf16le"))) throw new Error("SetConsoleTitleW failed");
        };
        require("node:fs").writeFileSync("result.json", JSON.stringify((() => { ${code} })()));
      `,
    });
    let output = "";
    await using terminal = new Bun.Terminal({ data: (_, chunk) => void (output += Buffer.from(chunk)) });
    await using proc = Bun.spawn({ cmd: [bunExe(), "index.js"], env: bunEnv, cwd: String(dir), terminal });
    expect(await proc.exited, output).toBe(0);
    return await Bun.file(join(String(dir), "result.json")).json();
  }
  const repeat = (text, count) => Buffer.alloc(count * Buffer.byteLength(text), text).toString();

  it.concurrent.each([
    ["caf\u00e9 \u4e16\u754c \u{1f30d}", 1, true],
    ["x", 1023, true],
    ["x", 1024, false],
    ["\u4e16", 341, true],
    ["\u4e16", 342, false],
    ["", 1, false],
  ])("is initialized once from the console title %j x %d (used: %p)", async (text, count, isUsed) => {
    const title = repeat(text, count);
    const result = await run(`
      setConsoleTitle(${JSON.stringify(title)});
      const initialTitle = process.title;
      setConsoleTitle("changed");
      return [initialTitle, process.title];
    `);
    expect(result).toEqual(isUsed ? [title, title] : ["bun", "bun"]);
  });

  it.concurrent("updates the console title on assignment", async () => {
    const result = await run(`
      return ["caf\\u00e9 \\u{1f30d}", "before\\0after", "", Buffer.alloc(100_000, "x").toString()].map(title => {
        process.title = title;
        return [process.title === title, getConsoleTitle()];
      });
    `);
    expect(result).toEqual([
      [true, "caf\u00e9 \u{1f30d}"],
      [true, "before"],
      [true, ""],
      [true, repeat("x", 8191)],
    ]);
  });
});

it("process.loadEnvFile can set accessor-backed keys and respects empty values", async () => {
  using dir = tempDir("load-env-accessors", {
    ".env": "HTTP_PROXY=http://from-dotenv:8080\nEMPTY_WINS=from-dotenv\nFRESH_KEY=fresh\n",
    "index.js": `
      process.loadEnvFile();
      // HTTP_PROXY always exists on process.env as a custom accessor even
      // when the variable is unset; loadEnvFile must still apply it.
      console.log(process.env.HTTP_PROXY);
      // An existing empty-string value takes precedence over the file.
      console.log(JSON.stringify(process.env.EMPTY_WINS));
      console.log(process.env.FRESH_KEY);
    `,
  });

  const env = { ...bunEnv, EMPTY_WINS: "" };
  delete env.HTTP_PROXY;
  delete env.http_proxy;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "index.js"],
    env,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, exitCode }).toEqual({ stdout: 'http://from-dotenv:8080\n""\nfresh\n', exitCode: 0 });
});

it("process.env defineProperty matches assignment semantics", () => {
  // Node's EnvDefiner delegates to the env setter after validating the
  // descriptor: symbol keys throw a TypeError...
  expect(() =>
    Object.defineProperty(process.env, Symbol("env"), {
      value: "x",
      configurable: true,
      writable: true,
      enumerable: true,
    }),
  ).toThrow(TypeError);

  // ...a data descriptor without a [[Value]] is rejected...
  expect(() =>
    Object.defineProperty(process.env, "NO_VALUE_DESCRIPTOR", {
      configurable: true,
      writable: true,
      enumerable: true,
    }),
  ).toThrow(
    expect.objectContaining({
      code: "ERR_INVALID_OBJECT_DEFINE_PROPERTY",
    }),
  );
  expect(process.env.NO_VALUE_DESCRIPTOR).toBeUndefined();

  // ...and empty variable names are silently ignored
  // (https://github.com/nodejs/node/issues/32920).
  Object.defineProperty(process.env, "", {
    value: "empty",
    configurable: true,
    writable: true,
    enumerable: true,
  });
  expect(process.env[""]).toBeUndefined();
});

it("a write to an object that inherits from process.env changes nothing about the process", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const offset = () => new Date("2024-07-15T12:00:00Z").getTimezoneOffset();
        const before = offset();
        const child = Object.create(process.env);
        child.TZ = "Asia/Kolkata";
        child.NODE_TLS_REJECT_UNAUTHORIZED = 0;
        child.SOME_NUMBER = 5;
        console.log(JSON.stringify({
          offsetUnchanged: offset() === before,
          parentTZ: process.env.TZ,
          parentReject: process.env.NODE_TLS_REJECT_UNAUTHORIZED ?? null,
          parentNumber: process.env.SOME_NUMBER ?? null,
          // The values land on the child as given, not coerced to strings.
          child: [Object.hasOwn(child, "TZ"), child.TZ, child.NODE_TLS_REJECT_UNAUTHORIZED, child.SOME_NUMBER],
          // Certificate verification is still on for the process.
          reject: require("node:tls").rootCertificates.length > 0 && process.env.NODE_TLS_REJECT_UNAUTHORIZED !== "0",
        }));
      `,
    ],
    env: { ...bunEnv, TZ: "UTC", NODE_TLS_REJECT_UNAUTHORIZED: undefined },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ out: JSON.parse(stdout.trim() || "null"), stderr: exitCode === 0 ? "" : stderr, exitCode }).toEqual({
    out: {
      offsetUnchanged: true,
      parentTZ: "UTC",
      parentReject: null,
      parentNumber: null,
      child: [true, "Asia/Kolkata", 0, 5],
      reject: true,
    },
    stderr: "",
    exitCode: 0,
  });
});

it("process.env.TZ writes inside a worker do not change the main thread's timezone", async () => {
  // Node does not intercept TZ in workers (only RealEnvStore::Set calls
  // DateTimeConfigurationChangeNotification, and every worker env is a
  // MapKVStore). WTF::setTimeZoneOverride is process-global, so without the
  // isMainThread gate a worker write would flip the main thread's zone.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        process.env.TZ = "America/New_York";
        const mainBefore = new Date("2024-07-15T12:00:00Z").getHours();
        const { Worker } = require("node:worker_threads");
        const results = [];
        function probe(env, label) {
          return new Promise((res, rej) => {
            const w = new Worker(
              \`process.env.TZ = "Asia/Tokyo";
                delete process.env.TZ;
                process.env.TZ = "Europe/London";
                require("node:worker_threads").parentPort.postMessage(0);\`,
              { eval: true, env },
            );
            w.once("message", () => {
              results.push([label, new Date("2024-07-15T12:00:00Z").getHours() === mainBefore]);
              w.terminate().then(res, rej);
            });
            w.once("error", rej);
          });
        }
        Promise.all([probe({ TZ: "UTC" }, "snapshot"), probe(undefined, "default")])
          .then(() => console.log(JSON.stringify({ mainBefore, results: results.sort() })))
          .catch(e => { console.error(e); process.exit(1); });
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ out: JSON.parse(stdout.trim() || "null"), stderr: exitCode === 0 ? "" : stderr, exitCode }).toEqual({
    out: {
      mainBefore: 8,
      results: [
        ["default", true],
        ["snapshot", true],
      ],
    },
    stderr: "",
    exitCode: 0,
  });
});

it("process.env keeps Node's EnvSetter semantics inside a snapshot-env worker", async () => {
  // new Worker(file, { env: {...} }) seeds process.env from a snapshot dict;
  // writes inside the worker must still coerce to string, reject symbol keys,
  // and reject accessor descriptors like Node's EnvSetter/EnvDefiner (Node
  // installs those interceptors on the env ObjectTemplate regardless of the
  // backing KVStore).
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const { Worker } = require("node:worker_threads");
        const w = new Worker(
          \`
          const out = {};
          process.env.X = 42;
          out.coerced = process.env.X;
          try { process.env[Symbol()] = "v"; out.symbol = "no-throw"; }
          catch (e) { out.symbol = e instanceof TypeError ? "TypeError" : String(e); }
          try { Object.defineProperty(process.env, "G", { get() {} }); out.accessor = "no-throw"; }
          catch (e) { out.accessor = e.code || String(e); }
          out.seeded = process.env.SEEDED;
          require("node:worker_threads").parentPort.postMessage(out);
          \`,
          { eval: true, env: { SEEDED: "yes" } },
        );
        w.once("message", m => console.log(JSON.stringify(m)));
        w.once("error", e => { console.error(e); process.exit(1); });
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ out: JSON.parse(stdout.trim() || "null"), stderr: exitCode === 0 ? "" : stderr, exitCode }).toEqual({
    out: { coerced: "42", symbol: "TypeError", accessor: "ERR_INVALID_OBJECT_DEFINE_PROPERTY", seeded: "yes" },
    stderr: "",
    exitCode: 0,
  });
});

it("process.env defineProperty routes through the env setter for accessor-backed keys", async () => {
  // Node's EnvDefiner delegates to EnvSetter, so defineProperty(env, "TZ", ...)
  // must both apply the time zone and leave the native TZ accessor intact for
  // later plain assignments (a data-descriptor define would destroy it).
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const d = new Date("2024-01-15T12:00:00Z");
       process.env.TZ = "UTC";
       const utc = d.getHours();
       Object.defineProperty(process.env, "TZ", {
         value: "America/New_York",
         writable: true,
         enumerable: true,
         configurable: true,
       });
       const ny = d.getHours();
       process.env.TZ = "UTC";
       console.log(JSON.stringify([utc, ny, d.getHours()]));`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const [utc, ny, utcAgain] = JSON.parse(stdout);
  // New York is UTC-5 in January.
  expect({ ny, utcAgain, exitCode }).toEqual({ ny: (utc + 24 - 5) % 24, utcAgain: utc, exitCode: 0 });
});

it.if(isWindows)("process.chdir() to the root of a share", () => {
  const cwd = process.cwd();
  const share = `\\\\LOCALHOST\\${import.meta.path[0]}$`;
  try {
    process.chdir(share);
    expect(process.cwd()).toBe(share);
  } finally {
    process.chdir(cwd);
  }
});

it("process.chdir() on root dir", () => {
  const cwd = process.cwd();
  try {
    let root = "/";
    if (process.platform === "win32") {
      const driveLetter = process.cwd().split(":\\")[0];
      root = `${driveLetter}:\\`;
    }
    process.chdir(root);
    expect(process.cwd()).toBe(root);
    process.chdir(cwd);
    expect(process.cwd()).toBe(cwd);
  } finally {
    process.chdir(cwd);
  }
});

it("process.hrtime()", async () => {
  const start = process.hrtime();
  const end = process.hrtime(start);
  expect(end[0]).toBe(0);

  await Bun.sleep(16);
  const end2 = process.hrtime();

  // A second may begin in between.
  expect(end2[0] * 1e9 + end2[1]).toBeGreaterThan(start[0] * 1e9 + start[1]);
});

it("process.hrtime.bigint()", () => {
  const start = process.hrtime.bigint();
  const end = process.hrtime.bigint();
  expect(end > start).toBe(true);
});

// Runs in a subprocess because passing a non-numeric element used to trip an
// assertion in the int64 conversion, which aborts assert-enabled builds.
it("process.hrtime() coerces tuple elements with ToNumber like node", async () => {
  const fixture = /* js */ `
    const classify = v => {
      if (typeof v !== "number") return typeof v;
      if (Number.isNaN(v)) return "NaN";
      if (!Number.isFinite(v)) return String(v);
      if (!Number.isInteger(v)) return "fraction:" + Math.abs(v % 1);
      return v < 0 ? "negative" : "integer";
    };
    const probe = time => {
      try {
        return process.hrtime(time).map(classify);
      } catch (e) {
        return e.name;
      }
    };
    console.log(
      JSON.stringify({
        strings: probe(["a", "b"]),
        objects: probe([{}, {}]),
        sparse: probe(new Array(2)),
        undefineds: probe([undefined, undefined]),
        nulls: probe([null, null]),
        numericStrings: probe(["0", "0"]),
        fractions: probe([-1, 0.5]),
        bigints: probe([1n, 2n]),
        symbols: probe([Symbol("x"), 0]),
      }),
    );
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect({ stdout: stdout.trim() || stderr, exitCode }).toEqual({
    stdout: JSON.stringify({
      strings: ["NaN", "NaN"],
      objects: ["NaN", "NaN"],
      sparse: ["NaN", "NaN"],
      undefineds: ["NaN", "NaN"],
      nulls: ["integer", "integer"],
      numericStrings: ["integer", "integer"],
      fractions: ["integer", "fraction:0.5"],
      bigints: "TypeError",
      symbols: "TypeError",
    }),
    exitCode: 0,
  });
});

it("process.release", () => {
  expect(process.release.name).toBe("node");
  const platform = process.platform == "win32" ? "windows" : process.platform;
  const arch = { arm64: "aarch64", x64: "x64" }[process.arch] || process.arch;
  const abi = familySync() === "musl" ? "-musl" : "";
  const nonbaseline = `https://github.com/oven-sh/bun/releases/download/bun-v${process.versions.bun}/bun-${platform}-${arch}${abi}.zip`;
  const baseline = `https://github.com/oven-sh/bun/releases/download/bun-v${process.versions.bun}/bun-${platform}-${arch}${abi}-baseline.zip`;

  expect(process.release.sourceUrl).toBeOneOf([nonbaseline, baseline]);
});

it("process.env", () => {
  process.env["LOL SMILE UTF16 😂"] = "😂";
  expect(process.env["LOL SMILE UTF16 😂"]).toBe("😂");
  delete process.env["LOL SMILE UTF16 😂"];
  expect(process.env["LOL SMILE UTF16 😂"]).toBe(undefined);

  process.env["LOL SMILE latin1 <abc>"] = "<abc>";
  expect(process.env["LOL SMILE latin1 <abc>"]).toBe("<abc>");
  delete process.env["LOL SMILE latin1 <abc>"];
  expect(process.env["LOL SMILE latin1 <abc>"]).toBe(undefined);
});

it("reading process.env adds no property to Bun", () => {
  const { stdout, exitCode } = spawnSync({
    cmd: [
      bunExe(),
      "-e",
      "const before = Object.keys(Bun).join(); globalThis.env = process.env; console.log(Object.keys({ ...Bun }).join() === before);",
    ],
    env: bunEnv,
    stderr: "inherit",
  });
  expect({ stdout: stdout.toString(), exitCode }).toEqual({ stdout: "true\n", exitCode: 0 });
});

it("process.env is spreadable and editable", () => {
  process.env["LOL SMILE UTF16 😂"] = "😂";
  const { "LOL SMILE UTF16 😂": lol, ...rest } = process.env;
  expect(lol).toBe("😂");
  delete process.env["LOL SMILE UTF16 😂"];
  expect(rest).toEqual(process.env);
  const orig = (getter => process.env[getter])("USER");
  expect(process.env).toEqual(process.env);
  eval(`globalThis.process.env.USER = 'bun';`);
  expect(eval(`globalThis.process.env.USER`)).toBe("bun");
  expect(eval(`globalThis.process.env.USER = "${orig}"`)).toBe(String(orig));
});

it("process.env coerces the value to a string every time the same assignment runs", () => {
  const computedKey = "BUN_TEST_ENV_REPEATED_BYVAL";
  process.env.BUN_TEST_ENV_REPEATED_EXISTING = "preset";
  try {
    const fresh = [];
    const existing = [];
    const byVal = [];
    const byIndex = [];
    for (let i = 0; i < 4; i++) {
      process.env.BUN_TEST_ENV_REPEATED_FRESH = i;
      fresh.push(process.env.BUN_TEST_ENV_REPEATED_FRESH);
      process.env.BUN_TEST_ENV_REPEATED_EXISTING = i;
      existing.push(process.env.BUN_TEST_ENV_REPEATED_EXISTING);
      process.env[computedKey] = i;
      byVal.push(process.env[computedKey]);
      process.env[700] = i;
      byIndex.push(process.env[700]);
    }
    // First store to an adjacent index.
    process.env[701] = 7;
    const expected = ["0", "1", "2", "3"];
    expect({ fresh, existing, byVal, byIndex, neighbor: process.env[701] }).toEqual({
      fresh: expected,
      existing: expected,
      byVal: expected,
      byIndex: expected,
      neighbor: "7",
    });
  } finally {
    delete process.env.BUN_TEST_ENV_REPEATED_FRESH;
    delete process.env.BUN_TEST_ENV_REPEATED_EXISTING;
    delete process.env[computedKey];
    delete process.env[700];
    delete process.env[701];
  }
});

it.concurrent("process.env coerces the value to a string in every JIT tier", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        function setPort(n) { process.env.PORT = n; return process.env.PORT; }
        let result = "all strings";
        for (let i = 0; i < 20000; i++) {
          const value = setPort(3000 + (i % 10));
          if (typeof value !== "string") {
            result = "call " + i + " read back a " + typeof value;
            break;
          }
        }
        console.log(result);
      `,
    ],
    // Compiling on the main thread makes every run reach the last tier at the same call.
    env: { ...bunEnv, BUN_JSC_useConcurrentJIT: "0" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr: exitCode === 0 ? "" : stderr, exitCode }).toEqual({
    stdout: "all strings\n",
    stderr: "",
    exitCode: 0,
  });
});

it.concurrent("process.env stores the value when its toString() modifies process.env", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        process.env.SAME = { toString() { process.env.SAME = "inner"; return "same" } };
        console.log("same", process.env.SAME);
        process.env.ADD = "0";
        process.env.ADD = { toString() { process.env.ADDED = "1"; return "add" } };
        console.log("add", process.env.ADD, process.env.ADDED);
        process.env.DEL = "0";
        process.env.DOOMED = "0";
        process.env.DEL = { toString() { delete process.env.DOOMED; return "del" } };
        console.log("del", process.env.DEL, String(process.env.DOOMED));
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr: exitCode === 0 ? "" : stderr, exitCode }).toEqual({
    stdout: "same same\nadd add 1\ndel del undefined\n",
    stderr: "",
    exitCode: 0,
  });
});

it("process.env reads are never stale after a write (JIT inline-cache soundness)", async () => {
  // process.env does not set ProhibitsPropertyCaching, so
  // reads hit the ordinary self-access IC. This test verifies that writes
  // through the overridden put() still invalidate that IC: same-key Replace,
  // delete-then-set, and a hot read loop that FTL constant-folds before a
  // single write. Spawned so the subprocess gets its own tier-up.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const env = process.env;
        const N = 100000;
        for (let i = 0; i < N; i++) {
          const expected = "v" + i;
          env.PROBE_KEY = expected;
          if (env.PROBE_KEY !== expected) throw new Error("same-key stale at " + i + ": " + env.PROBE_KEY);
        }
        env.PROBE_KEY = 42;
        if (env.PROBE_KEY !== "42") throw new Error("coerce: " + env.PROBE_KEY);
        env.HOT = "initial";
        let sink = "";
        for (let i = 0; i < 2 * N; i++) sink = env.HOT;
        if (sink !== "initial") throw new Error("hot warmup: " + sink);
        env.HOT = "changed";
        if (env.HOT !== "changed") throw new Error("hot post-write: " + env.HOT);
        const key = "PROBE_BYVAL";
        for (let i = 0; i < 2000; i++) {
          env[key] = "b" + i;
          if (env[key] !== "b" + i) throw new Error("by-val stale at " + i);
          delete env[key];
          if (env[key] !== undefined) throw new Error("by-val delete stale at " + i);
        }
        console.log("ok");
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr: exitCode === 0 ? "" : stderr, exitCode }).toEqual({
    stdout: "ok\n",
    stderr: "",
    exitCode: 0,
  });
});

const MIN_ICU_VERSIONS_BY_PLATFORM_ARCH = {
  "darwin-x64": "70.1",
  "darwin-arm64": "72.1",
  "linux-x64": "79.1",
  "linux-arm64": "79.1",
  "win32-x64": "79.1",
  "win32-arm64": "79.1",
};

it("ICU version does not regress", () => {
  const min = MIN_ICU_VERSIONS_BY_PLATFORM_ARCH[`${process.platform}-${process.arch}`];
  if (!min) {
    throw new Error(`Unknown platform/arch: ${process.platform}-${process.arch}`);
  }
  // As many parts as the floor has: macOS may report four, and Bun.semver.order reads a missing part as the highest.
  const version = process.versions.icu.split(".").slice(0, 2).join(".");
  expect(Bun.semver.order(version, min)).toBeGreaterThanOrEqual(0);
});

it("process.versions.icu and process.versions.unicode describe the ICU the process runs with", () => {
  // macOS links the system libicucore, so the ICU the build compiled against
  // can differ from the one the process runs with. String.prototype.toUpperCase
  // goes through ICU's case mapping, and U+10D70 GARAY SMALL LETTER A only has
  // an uppercase (U+10D50) from Unicode 16 (ICU 76) on.
  const hasUnicode16 = "\u{10D70}".toUpperCase() === "\u{10D50}";
  expect({
    unicode16: parseFloat(process.versions.unicode) >= 16,
    icu76: parseInt(process.versions.icu) >= 76,
  }).toEqual({ unicode16: hasUnicode16, icu76: hasUnicode16 });
  expect(process.versions.icu).toMatch(/^\d+\.\d+(\.\d+)*$/);
  expect(process.versions.unicode).toMatch(/^\d+\.\d+(\.\d+)*$/);
});

it.skipIf(!isMacOS)("process.versions.icu and process.versions.unicode match the system libicucore", () => {
  // dlopen returns the image bun itself links (-licucore), so these are the
  // versions of the ICU that does the work in this process.
  const { symbols } = dlopen("/usr/lib/libicucore.A.dylib", {
    u_getVersion: { args: ["ptr"], returns: "void" },
    u_getUnicodeVersion: { args: ["ptr"], returns: "void" },
    u_versionToString: { args: ["ptr", "ptr"], returns: "void" },
  });
  const version = new Uint8Array(4);
  const string = new Uint8Array(20);
  const read = getVersion => {
    getVersion(ptr(version));
    symbols.u_versionToString(ptr(version), ptr(string));
    return new CString(ptr(string)).toString();
  };
  expect({ icu: process.versions.icu, unicode: process.versions.unicode }).toEqual({
    icu: read(symbols.u_getVersion),
    unicode: read(symbols.u_getUnicodeVersion),
  });
});

it("process.env.TZ", () => {
  var origTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  // the default timezone is Etc/UTC
  if (!("TZ" in process.env)) {
    expect(origTimezone).toBe("Etc/UTC");
  }

  const realOrigTimezone = origTimezone;
  if (origTimezone === "America/Anchorage") {
    origTimezone = "America/New_York";
  }

  const target = "America/Anchorage";
  const tzKey = String("TZ" + " ").substring(0, 2);
  process.env[tzKey] = target;
  expect(process.env[tzKey]).toBe(target);
  expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(target);
  process.env[tzKey] = origTimezone;
  expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(realOrigTimezone);
});

it("process.version starts with v", () => {
  expect(process.version.startsWith("v")).toBeTruthy();
});

it("process.version is set", () => {
  // This implies you forgot -Dreported_nodejs_version in zig build configuration
  expect(process.version).not.toInclude("0.0.0");
  expect(process.version).not.toInclude("unset");
});

it("process.argv0", () => {
  expect(basename(process.argv0)).toBe(basename(process.argv[0]));
});

it("process.execPath", () => {
  expect(process.execPath).not.toBe(basename(process.argv0));
  expect(which(process.execPath)).not.toBeNull();
});

it("process.uptime()", () => {
  expect(process.uptime()).toBeGreaterThan(0);
  expect(Math.floor(process.uptime())).toBe(Math.floor(performance.now() / 1000));
});

it("process.umask()", () => {
  expect(() => process.umask(265n)).toThrow('The "mask" argument must be of type number. Received type bigint (265n)');
  expect(() => process.umask("string")).toThrow(`The argument 'mask' must be a 32-bit unsigned integer or an octal string. Received 'string'`); // prettier-ignore
  expect(() => process.umask(true)).toThrow('The "mask" argument must be of type number. Received type boolean (true)');
  expect(() => process.umask(false)).toThrow('The "mask" argument must be of type number. Received type boolean (false)'); // prettier-ignore
  expect(() => process.umask(null)).toThrow('The "mask" argument must be of type number. Received null');
  expect(() => process.umask({})).toThrow('The "mask" argument must be of type number. Received an instance of Object');
  expect(() => process.umask([])).toThrow('The "mask" argument must be of type number. Received an instance of Array');
  expect(() => process.umask(() => {})).toThrow('The "mask" argument must be of type number. Received function ');
  expect(() => process.umask(Symbol("symbol"))).toThrow('The "mask" argument must be of type number. Received type symbol (Symbol(symbol))'); // prettier-ignore
  expect(() => process.umask(BigInt(1))).toThrow('The "mask" argument must be of type number. Received type bigint (1n)'); // prettier-ignore

  let rangeErrors = [NaN, -1.4, Infinity, -Infinity, -1, 1.3, 4294967296];
  for (let rangeError of rangeErrors) {
    expect(() => {
      process.umask(rangeError);
    }).toThrow(RangeError);
  }

  const mask = process.platform == "win32" ? 0o600 : 0o777;
  const orig = process.umask(mask);
  if (process.platform == "win32") {
    expect(orig).toBe(0);
  } else {
    expect(orig).toBeGreaterThan(0);
  }
  expect(process.umask()).toBe(mask);
  expect(process.umask(undefined)).toBe(mask);
  expect(process.umask(Number(orig))).toBe(mask);
  expect(process.umask()).toBe(orig);
});

it("process.versions", async () => {
  // Verifies process.versions reports the same commits pinned in
  // scripts/build/deps/*.ts. Reading the source files at test time keeps a
  // single source of truth so dep bumps don't require touching this test.
  const depsDir = resolve(import.meta.dir, "../../../../scripts/build/deps");
  const deps = {
    boringssl: "boringssl",
    mimalloc: "mimalloc",
    tinycc: "tinycc",
    lolhtml: "lolhtml",
  };

  const expectedVersions = {};
  for (const [key, file] of Object.entries(deps)) {
    const src = await Bun.file(join(depsDir, `${file}.ts`)).text();
    // No $ anchor: a pin can carry a trailing comment
    const match = src.match(/^const [A-Z_]+_COMMIT = "([0-9a-f]{40})";/m);
    expect(match, `failed to extract commit from ${file}.ts`).not.toBeNull();
    expectedVersions[key] = match[1];
  }

  for (const [name, expectedHash] of Object.entries(expectedVersions)) {
    expect(process.versions).toHaveProperty(name);
    expect(process.versions[name]).toBe(expectedHash);
  }

  // One hexadecimal digit for each part of the version.
  const { ZLIB_VERNUM } = zlibConstants;
  expect(process.versions.zlib).toStartWith([...ZLIB_VERNUM.toString(16)].slice(0, 3).join("."));

  // Not linked. It is the version whose output src/zstd reproduces.
  expect(process.versions.zstd).toBe("1.5.7");

  // Not linked. It is the version that src/dns/client is modeled on.
  expect(process.versions.ares).toBe("1.34.9");

  expect(process.versions).toHaveProperty("usockets");
  expect(process.versions).toHaveProperty("uwebsockets");
  expect(process.versions.usockets).toBe(process.versions.uwebsockets);

  // Node.js exposes the bundled SQLite version here; Bun should too.
  expect(process.versions).toHaveProperty("sqlite");
  expect(process.versions.sqlite).toMatch(/^3\.\d+\.\d+$/);

  // The version of TypeScript that `bun check` behaves like.
  expect(process.versions.typescript).toMatch(/^\d+\.\d+\.\d+$/);

  expect(process.versions.uv).toBe(isWindows ? "1.51.0" : "1.52.1");
  expect(process.report.getReport().header.componentVersions.uv).toBe(process.versions.uv);
});

it("process.config", () => {
  expect(process.config.variables.clang).toBeNumber();
  expect(process.config.variables.host_arch).toBeDefined();
  expect(process.config.variables.target_arch).toBeDefined();
  expect(process.config.variables.node_without_node_options).toBe(false);
});

it("process.execArgv", () => {
  expect(process.execArgv instanceof Array).toBe(true);
});

it("process.binding", () => {
  expect(() => process.binding("async_wrap")).toThrow();
  expect(() => process.binding("buffer")).not.toThrow();
  expect(() => process.binding("cares_wrap")).toThrow();
  expect(() => process.binding("config")).not.toThrow();
  expect(() => process.binding("constants")).not.toThrow();
  expect(() => process.binding("contextify")).toThrow();
  expect(() => process.binding("crypto")).toThrow();
  expect(() => process.binding("crypto/x509")).not.toThrow();
  expect(() => process.binding("fs")).not.toThrow();
  expect(() => process.binding("fs_event_wrap")).toThrow();
  expect(() => process.binding("http_parser")).not.toThrow();
  expect(() => process.binding("icu")).toThrow();
  // Only isEnabled() is implemented; test-inspector-enabled.js covers what it
  // reports under --inspect and after process._debugEnd().
  expect(() => process.binding("inspector")).not.toThrow();
  expect(process.binding("inspector").isEnabled).toBeInstanceOf(Function);
  expect(() => process.binding("js_stream")).toThrow();
  expect(() => process.binding("natives")).not.toThrow();
  expect(() => process.binding("os")).toThrow();
  expect(() => process.binding("pipe_wrap")).toThrow();
  expect(() => process.binding("process_wrap")).toThrow();
  expect(() => process.binding("signal_wrap")).toThrow();
  expect(() => process.binding("spawn_sync")).not.toThrow();
  expect(() => process.binding("stream_wrap")).not.toThrow();
  expect(() => process.binding("tcp_wrap")).toThrow();
  expect(() => process.binding("tls_wrap")).toThrow();
  expect(() => process.binding("tty_wrap")).not.toThrow();
  expect(() => process.binding("udp_wrap")).toThrow();
  expect(() => process.binding("url")).toThrow();
  expect(() => process.binding("util")).not.toThrow();
  expect(() => process.binding("uv")).not.toThrow();
  expect(() => process.binding("v8")).toThrow();
  expect(() => process.binding("zlib")).toThrow();

  expect(() => process.binding()).toThrow();
  expect(() => process.binding(10)).toThrow();
  expect(() => process.binding(10n)).toThrow();
  expect(() => process.binding(null)).toThrow();
  expect(() => process.binding(true)).toThrow();
  expect(() => process.binding("")).toThrow();
  expect(() => process.binding(function () {})).toThrow();
  expect(() => process.binding(() => {})).toThrow();
  expect(() => process.binding(Symbol("ab"))).toThrow();
  expect(() => process.binding({})).toThrow();
  expect(() => process.binding(Object.freeze({ __proto__: null }))).toThrow();
});

it("spreading a process.binding() object passes exception check validation", async () => {
  // Release builds ignore BUN_JSC_validateExceptionChecks, so there this only checks that every key is copied.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const missing = [];
       for (const name of ["buffer", "config", "constants", "crypto/x509", "fs", "http_parser", "natives", "tty_wrap", "util", "uv"]) {
         const binding = process.binding(name);
         const spread = { ...binding };
         for (const key of Object.keys(binding)) {
           if (!(key in spread) || spread[key] !== binding[key]) missing.push(name + "." + key);
         }
       }
       const { methods, allMethods } = process.binding("http_parser");
       const { statValues, bigintStatValues } = process.binding("fs");
       console.log(JSON.stringify({ missing, methods: methods.length, allMethods: allMethods.length, statValues: statValues.length, bigintStatValues: bigintStatValues.length }));`,
    ],
    env: { ...bunEnv, BUN_JSC_validateExceptionChecks: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
    stdout: JSON.stringify({ missing: [], methods: 35, allMethods: 47, statValues: 36, bigintStatValues: 36 }),
    stderr: "",
    exitCode: 0,
  });
});

it("process.argv in testing", () => {
  expect(process.argv).toBeInstanceOf(Array);
  expect(process.argv[0]).toBe(process.execPath);

  // assert we aren't creating a new process.argv each call
  expect(process.argv).toBe(process.argv);
});

describe("process.exitCode", () => {
  it("validates int", () => {
    expect(() => (process.exitCode = "potato")).toThrow(
      `The "code" argument must be of type number. Received type string ('potato')`,
    );
    expect(() => (process.exitCode = 1.2)).toThrow(
      `The value of \"code\" is out of range. It must be an integer. Received 1.2`,
    );
    expect(() => (process.exitCode = NaN)).toThrow(
      `The value of \"code\" is out of range. It must be an integer. Received NaN`,
    );
    expect(() => (process.exitCode = Infinity)).toThrow(
      `The value of \"code\" is out of range. It must be an integer. Received Infinity`,
    );
    expect(() => (process.exitCode = -Infinity)).toThrow(
      `The value of \"code\" is out of range. It must be an integer. Received -Infinity`,
    );
  });

  it("works with implicit process.exit", () => {
    const { exitCode, stdout } = spawnSync({
      cmd: [bunExe(), join(import.meta.dir, "process-exitCode-with-exit.js"), "42"],
      env: bunEnv,
    });
    expect(exitCode).toBe(42);
    expect(stdout.toString().trim()).toBe("PASS");
  });

  it("works with explicit process.exit", () => {
    const { exitCode, stdout } = spawnSync({
      cmd: [bunExe(), join(import.meta.dir, "process-exitCode-fixture.js"), "42"],
      env: bunEnv,
    });
    expect(exitCode).toBe(42);
    expect(stdout.toString().trim()).toBe("PASS");
  });
});

it("process exitCode range (#6284)", () => {
  const { exitCode, stdout } = spawnSync({
    cmd: [bunExe(), join(import.meta.dir, "process-exitCode-fixture.js"), "255"],
    env: bunEnv,
  });
  expect(exitCode).toBe(255);
  expect(stdout.toString().trim()).toBe("PASS");
});

it("process.exit", () => {
  const { exitCode, stdout } = spawnSync({
    cmd: [bunExe(), join(import.meta.dir, "process-exit-fixture.js")],
    env: bunEnv,
  });
  expect(exitCode).toBe(0);
  expect(stdout.toString().trim()).toBe("PASS");
});

it("process.reallyExit does not emit 'exit'", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `process.on("exit", c => console.log("EXIT-LISTENER fired code=" + c)); process.reallyExit(11);`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "", stderr: "", exitCode: 11 });
});

describe.concurrent(() => {
  it.todoIf(isMacOS)("should be the node version on the host that we expect", async () => {
    const subprocess = Bun.spawn({
      cmd: ["node", "--version"],
      stdout: "pipe",
      stdin: "inherit",
      stderr: "pipe",
      env: bunEnv,
    });

    let [out, exited] = await Promise.all([new Response(subprocess.stdout).text(), subprocess.exited]);
    expect(out.trim()).toEqual("v26.12.1");
    expect(exited).toBe(0);
  });

  it("process.mainModule (CJS)", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(import.meta.dir, "process-mainModule-fixture.js")],
      env: bunEnv,
      stdout: "inherit",
      stderr: "inherit",
      stdin: "inherit",
    });

    expect(await proc.exited).toBe(0);
  });

  it("process.mainModule (ESM)", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(import.meta.dir, "process-mainModule-fixture.esm.mjs")],
      env: bunEnv,
      stdout: "inherit",
      stderr: "inherit",
      stdin: "inherit",
    });

    expect(await proc.exited).toBe(0);
  });

  describe("process.onBeforeExit", () => {
    it("emitted", async () => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), join(import.meta.dir, "process-onBeforeExit-fixture.js")],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(exitCode).toBe(0);
      expect(stdout.trim()).toBe("beforeExit\nexit");
    });

    it("works with explicit process.exit", async () => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), join(import.meta.dir, "process-onBeforeExit-keepAlive.js")],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(exitCode).toBe(0);
      expect(stdout.trim()).toBe("beforeExit: 0\nbeforeExit: 1\nexit: 2");
    });

    // The script never touches process.nextTick, so no tick queue exists when the event is emitted.
    it("runs the microtasks and the ticks that a listener queues, before 'exit'", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `process.on("beforeExit", async () => {
             await null;
             console.log("microtask");
             process.nextTick(() => console.log("tick"));
           });
           process.on("exit", () => console.log("exit"));`,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "microtask\ntick\nexit\n", stderr: "", exitCode: 0 });
    });

    it("throwing inside preserves exit code", async () => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", `process.on("beforeExit", () => {throw new Error("boom")});`],
        env: bunEnv,
        stdio: ["inherit", "pipe", "pipe"],
      });
      const [stderr, stdout, exitCode] = await Promise.all([proc.stderr.text(), proc.stdout.text(), proc.exited]);
      expect(exitCode).toBe(1);
      expect(stderr).toInclude("error: boom");
      expect(stdout).toBeEmpty();
    });

    it("throwing inside runs uncaughtExceptionMonitor and uncaughtException", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `process.on("uncaughtExceptionMonitor", (e, origin) => console.log("monitor", e.message, origin));
           process.on("uncaughtException", e => console.log("uncaughtException", e.message));
           let thrown = false;
           process.on("beforeExit", () => { if (!thrown) { thrown = true; throw new Error("boom"); } });`,
        ],
        env: bunEnv,
        stdio: ["inherit", "pipe", "pipe"],
      });
      const [stderr, stdout, exitCode] = await Promise.all([proc.stderr.text(), proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("monitor boom uncaughtException\nuncaughtException boom\n");
      expect(stderr).not.toInclude("error: boom");
      expect(exitCode).toBe(0);
    });

    it("throwing inside runs the uncaughtException capture callback", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `process.setUncaughtExceptionCaptureCallback(e => console.log("captured", e.message));
           let thrown = false;
           process.on("beforeExit", () => { if (!thrown) { thrown = true; throw new Error("boom"); } });`,
        ],
        env: bunEnv,
        stdio: ["inherit", "pipe", "pipe"],
      });
      const [stderr, stdout, exitCode] = await Promise.all([proc.stderr.text(), proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("captured boom\n");
      expect(stderr).not.toInclude("error: boom");
      expect(exitCode).toBe(0);
    });

    it.each([
      [`process.on("beforeExit", () => console.log("done"));`, 0],
      [`reportError(new Error("reported")); setImmediate(() => console.log("done"));`, 1],
    ])("comes after a top-level await of an unref'd timer: %s", async (rest, expected) => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", `process.title; await new Promise(resolve => setTimeout(resolve, 1).unref()); ${rest}`],
        env: bunEnv,
        stdio: ["inherit", "pipe", "ignore"],
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("done\n");
      expect(exitCode).toBe(expected);
    });

    it.skipIf(isWindows).each([
      [`process.on("beforeExit", () => console.log("done"));`, 0],
      [`reportError(new Error("reported")); setImmediate(() => console.log("done"));`, 1],
    ])("comes after a top-level await of a signal: %s", async (rest, expected) => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `process.once("beforeExit", () => process.kill(process.pid, "SIGUSR2"));
           await new Promise(resolve => process.once("SIGUSR2", resolve));
           ${rest}`,
        ],
        env: bunEnv,
        stdio: ["inherit", "pipe", "ignore"],
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("done\n");
      expect(exitCode).toBe(expected);
    });

    it("a throw from work scheduled inside beforeExit still reaches uncaughtException", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `process.on("uncaughtException", e => console.log("uncaughtException", e.message));
           let scheduled = false;
           process.on("beforeExit", () => {
             if (scheduled) return;
             scheduled = true;
             setImmediate(() => { throw new Error("late"); });
           });`,
        ],
        env: bunEnv,
        stdio: ["inherit", "pipe", "pipe"],
      });
      const [stderr, stdout, exitCode] = await Promise.all([proc.stderr.text(), proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("uncaughtException late\n");
      expect(stderr).not.toInclude("error: late");
      expect(exitCode).toBe(0);
    });

    it("throwing inside a worker runs that worker's uncaughtException handler", async () => {
      using dir = tempDir("process-beforeexit-worker", {
        "worker.js": `process.on("uncaughtException", e => console.log("worker uncaughtException", e.message));
                      let thrown = false;
                      process.on("beforeExit", () => { if (!thrown) { thrown = true; throw new Error("boom"); } });`,
        "index.js": `const { Worker } = require("node:worker_threads");
                     const worker = new Worker(require("path").join(__dirname, "worker.js"));
                     worker.on("exit", code => console.log("worker exit", code));`,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), join(String(dir), "index.js")],
        env: bunEnv,
        stdio: ["inherit", "pipe", "pipe"],
      });
      const [stderr, stdout, exitCode] = await Promise.all([proc.stderr.text(), proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("worker uncaughtException boom\nworker exit 0\n");
      expect(exitCode).toBe(0);
    });

    it("is skipped after a fatal uncaught exception", async () => {
      // Node's fatal-exception path is effectively process.exit(1); 'beforeExit'
      // is only emitted on a natural drain, never for conditions causing
      // explicit termination.
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `process.on("beforeExit", () => console.log("beforeExit"));
           process.on("exit", c => console.log("exit", c));
           setTimeout(() => { throw new Error("boom"); }, 1);`,
        ],
        env: bunEnv,
        stdio: ["inherit", "pipe", "pipe"],
      });
      const [stderr, stdout, exitCode] = await Promise.all([proc.stderr.text(), proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("exit 1\n");
      expect(stderr).toInclude("error: boom");
      expect(exitCode).toBe(1);
    });

    it("still fires when an uncaughtException listener handled the throw", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `process.on("uncaughtException", e => console.log("caught", e.message));
           process.on("beforeExit", c => console.log("beforeExit", c));
           process.on("exit", c => console.log("exit", c));
           setTimeout(() => { throw new Error("boom"); }, 1);`,
        ],
        env: bunEnv,
        stdio: ["inherit", "pipe", "pipe"],
      });
      const [stderr, stdout, exitCode] = await Promise.all([proc.stderr.text(), proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("caught boom\nbeforeExit 0\nexit 0\n");
      expect(stderr).not.toInclude("error: boom");
      expect(exitCode).toBe(0);
    });

    it("a throw from an exit listener after a fatal throw still stops subsequent exit listeners", async () => {
      // Skipping the beforeExit dispatch also skips the call that arms
      // exit_on_uncaught_exception; on_before_exit() arms it itself so a throw
      // from 'exit' still short-circuits the remaining listeners like Node.
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `process.on("exit", c => { console.log("first", c); throw new Error("b"); });
           process.on("exit", c => console.log("second", c));
           setTimeout(() => { throw new Error("boom"); }, 1);`,
        ],
        env: bunEnv,
        stdio: ["inherit", "pipe", "pipe"],
      });
      const [stderr, stdout, exitCode] = await Promise.all([proc.stderr.text(), proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("first 1\n");
      expect(stderr).toInclude("error: boom");
      expect(exitCode).toBe(1);
    });

    it("exits 1, not 7, when an exit listener also throws and nothing handles it", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `process.on("beforeExit", () => { throw new Error("a"); });
           process.on("exit", () => { throw new Error("b"); });`,
        ],
        env: bunEnv,
        stdio: ["inherit", "pipe", "pipe"],
      });
      const [stderr, stdout, exitCode] = await Promise.all([proc.stderr.text(), proc.stdout.text(), proc.exited]);
      expect(stderr).toInclude("error: a");
      expect(stdout).toBeEmpty();
      // 7 is node's "the uncaughtException handler itself threw"; there is no handler here.
      expect(exitCode).toBe(1);
    });
  });

  describe("process.onExit", () => {
    it("throwing inside preserves exit code", async () => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", `process.on("exit", () => {throw new Error("boom")});`],
        env: bunEnv,
        stdio: ["inherit", "pipe", "pipe"],
      });
      const [stderr, stdout, exitCode] = await Promise.all([proc.stderr.text(), proc.stdout.text(), proc.exited]);
      expect(exitCode).toBe(1);
      expect(stderr).toInclude("error: boom");
      expect(stdout).toBeEmpty();
    });

    it("throwing inside runs uncaughtExceptionMonitor and uncaughtException", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `process.on("uncaughtExceptionMonitor", (e, origin) => console.log("monitor", e.message, origin));
           process.on("uncaughtException", e => console.log("uncaughtException", e.message));
           process.on("exit", () => { throw new Error("boom"); });`,
        ],
        env: bunEnv,
        stdio: ["inherit", "pipe", "pipe"],
      });
      const [stderr, stdout, exitCode] = await Promise.all([proc.stderr.text(), proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("monitor boom uncaughtException\nuncaughtException boom\n");
      expect(stderr).not.toInclude("error: boom");
      expect(exitCode).toBe(0);
    });
  });

  it("process.memoryUsage", () => {
    expect(process.memoryUsage()).toEqual({
      rss: expect.any(Number),
      heapTotal: expect.any(Number),
      heapUsed: expect.any(Number),
      external: expect.any(Number),
      arrayBuffers: expect.any(Number),
    });
  });

  it("process.memoryUsage.rss", () => {
    expect(process.memoryUsage.rss()).toEqual(expect.any(Number));
  });

  // Other threads (GC, JIT) allocate and free memory while these tests run, so
  // they compare the closest of a few back-to-back reads.
  function closestDelta(read, reference) {
    let best = Infinity;
    for (let i = 0; i < 8; i++) {
      const value = read();
      best = Math.min(best, Math.abs(value - reference()));
    }
    return best;
  }

  // On macOS, rss is the task's phys_footprint ledger: the "Memory" column in
  // Activity Monitor, not resident_size. proc_pid_rusage() hands out the same
  // ledger and its lifetime peak, so it is the independent reference here.
  it.skipIf(!isMacOS)("process.memoryUsage().rss is the memory footprint on macOS", () => {
    const { symbols } = dlopen("libSystem.B.dylib", {
      proc_pid_rusage: { args: ["int", "int", "ptr"], returns: "int" },
    });
    const RUSAGE_INFO_V4 = 4;
    // struct rusage_info_v4 (<sys/resource.h>): uint8_t ri_uuid[16], then uint64_t fields.
    const info = new BigUint64Array(2 + 35);
    const ri_phys_footprint = 2 + 7;
    const ri_lifetime_max_phys_footprint = 2 + 28;
    const kernel = field => () => {
      expect(symbols.proc_pid_rusage(process.pid, RUSAGE_INFO_V4, ptr(info))).toBe(0);
      return Number(info[field]);
    };
    const footprint = kernel(ri_phys_footprint);
    const peakFootprint = kernel(ri_lifetime_max_phys_footprint);

    const MB = 1024 * 1024;
    expect(closestDelta(() => process.memoryUsage.rss(), footprint)).toBeLessThan(4 * MB);
    expect(closestDelta(() => process.memoryUsage().rss, footprint)).toBeLessThan(4 * MB);
    expect(closestDelta(() => jscMemoryUsage().current, footprint)).toBeLessThan(4 * MB);
    expect(closestDelta(() => Bun.unsafe.memoryFootprint(), footprint)).toBeLessThan(4 * MB);
    // maxRSS is kilobytes.
    expect(closestDelta(() => process.resourceUsage().maxRSS * 1024, peakFootprint)).toBeLessThan(4 * MB);
    expect(closestDelta(() => jscMemoryUsage().peak, peakFootprint)).toBeLessThan(4 * MB);
    expect(closestDelta(() => process.report.getReport().resourceUsage.maxRss, peakFootprint)).toBeLessThan(4 * MB);
    // node:v8 derives its physical size from the same peak.
    expect(closestDelta(() => getHeapStatistics().total_physical_size, peakFootprint)).toBeLessThan(4 * MB);
  });

  it("bun:jsc memoryUsage() and process.report agree with process.memoryUsage() and resourceUsage()", () => {
    // Everything is bytes except maxRSS (kilobytes). getReport() allocates
    // between the two reads, hence the slack. A unit or source mix-up is off
    // by far more: rss in kilobytes, or a peak where the current value belongs.
    const slack = 16 * 1024 * 1024;
    const rss = () => process.memoryUsage.rss();
    const maxRSS = () => process.resourceUsage().maxRSS * 1024;
    expect(closestDelta(() => jscMemoryUsage().current, rss)).toBeLessThan(slack);
    expect(closestDelta(() => process.report.getReport().resourceUsage.rss, rss)).toBeLessThan(slack);
    expect(closestDelta(() => jscMemoryUsage().peak, maxRSS)).toBeLessThan(slack);
    expect(closestDelta(() => process.report.getReport().resourceUsage.maxRss, maxRSS)).toBeLessThan(slack);
    expect(maxRSS() + slack).toBeGreaterThan(rss());
  });

  it.skipIf(!isWindows)("process.report cpus and networkInterfaces match node:os", () => {
    const { header } = process.report.getReport();
    const anyNumber = expect.any(Number);
    expect(header.cpus).toEqual(
      cpus().map(({ model, speed }) => ({
        model,
        speed,
        user: anyNumber,
        nice: 0,
        sys: anyNumber,
        idle: anyNumber,
        irq: anyNumber,
      })),
    );
    const interfacesByName = Object.groupBy(header.networkInterfaces, ({ name }) => name);
    expect({ ...interfacesByName }).toEqual(
      Object.fromEntries(
        Object.entries(networkInterfaces()).map(([name, entries]) => [
          name,
          entries.map(({ cidr, ...entry }) => ({ name, ...entry })),
        ]),
      ),
    );
  });

  it("process.report's JavaScript stack names frames as error.stack does", () => {
    // The report and the error are made at the same place, and nothing here is in tail position.
    const seen = {};
    const record = kind => {
      seen[kind] = {
        report: process.report.getReport().javascriptStack.stack,
        error: new Error().stack.split("\n").slice(1),
      };
    };
    class Widget {
      constructor() {
        record("constructor");
        this.done = true;
      }
    }
    function viaConstructor() {
      const widget = new Widget();
      expect(widget.done).toBe(true);
    }
    function viaEval() {
      const made = (0, eval)("(function (record) { record('eval'); return true; })")(record);
      expect(made).toBe(true);
    }
    function viaBuiltin() {
      const made = [0].map(() => {
        record("builtin");
        return true;
      });
      expect(made).toEqual([true]);
    }
    viaConstructor();
    viaEval();
    viaBuiltin();

    // "at new Widget (file:1:2)" -> "new Widget". The first frame is record().
    const names = lines => lines.slice(1, 3).map(line => /^\s*at (.*?) ?\(/.exec(line)?.[1]);
    const framesOf = kind => ({ report: names(seen[kind].report), error: names(seen[kind].error) });
    expect({ constructor: framesOf("constructor"), eval: framesOf("eval"), builtin: framesOf("builtin") }).toEqual({
      // `new Widget`, as in Node's report.
      constructor: { report: ["new Widget", "viaConstructor"], error: ["new Widget", "viaConstructor"] },
      eval: { report: ["<anonymous>", "viaEval"], error: ["<anonymous>", "viaEval"] },
      builtin: { report: ["<anonymous>", "map"], error: ["<anonymous>", "map"] },
    });
  });

  // JSC measures the live size of the heap at the end of each collection and
  // keeps one figure per kind of collection, eden or full. heapUsed used to
  // report the eden figure only, so it did not change when a full collection
  // freed memory. Each child disables Bun's GC timer so that the only
  // collections are the ones it requests. Bun.gc(true) and bun:jsc's edenGC()
  // return the figure measured by the collection they ran, which is what
  // heapUsed has to report afterwards.
  describe("process.memoryUsage().heapUsed reports the most recent collection", () => {
    async function reportedBy(script, env = {}) {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env: { ...bunEnv, BUN_GC_TIMER_DISABLE: "1", ...env },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(exitCode).toBe(0);
      return JSON.parse(stdout);
    }

    it("after a full collection that follows an eden collection", async () => {
      const { collections, heapUsed } = await reportedBy(`
        const { edenGC } = require("bun:jsc");
        const heapUsed = () => process.memoryUsage().heapUsed;

        // The objects hang off the global object so that the eden collection
        // counts them whatever the JIT keeps in registers. The array is built in
        // a function of its own so that no frame that is still on the stack
        // points at it when the last full collection runs.
        function fill() {
          const objects = [];
          for (let i = 0; i < 50_000; i++) objects.push({ i });
          globalThis.retained = objects;
        }

        const full = Bun.gc(true);
        const heapUsedAfterFull = heapUsed();

        fill();
        const eden = edenGC();
        const heapUsedAfterEden = heapUsed();

        globalThis.retained = null;
        const fullAfterEden = Bun.gc(true);
        const heapUsedAfterFullAfterEden = heapUsed();

        console.log(JSON.stringify({
          collections: [full, eden, fullAfterEden],
          heapUsed: [heapUsedAfterFull, heapUsedAfterEden, heapUsedAfterFullAfterEden],
        }));
      `);

      const [full, eden, fullAfterEden] = collections;
      // The eden collection counted the retained objects and the last full
      // collection freed them, so a stale figure differs from the current one.
      expect(full).toBeGreaterThan(0);
      expect(eden).toBeGreaterThan(full);
      expect(fullAfterEden).toBeLessThan(eden);
      expect(heapUsed).toEqual(collections);
    });

    // Without the JIT, JSC turns off generational collection and runs every
    // collection as a full one, so the eden figure stays 0 for the life of the
    // process.
    it("when every collection is a full collection", async () => {
      const { full, heapUsed } = await reportedBy(
        `
          const full = Bun.gc(true);
          console.log(JSON.stringify({ full, heapUsed: process.memoryUsage().heapUsed }));
        `,
        { BUN_JSC_useJIT: "false" },
      );

      expect(full).toBeGreaterThan(0);
      expect(heapUsed).toBe(full);
    });

    // Nothing requests a collection while Bun starts up, so there is no figure
    // yet. Nothing has been freed yet either, so the whole heap counts as used.
    it("counts the whole heap as used before the first collection", async () => {
      const { heapTotal, heapUsed } = await reportedBy(`console.log(JSON.stringify(process.memoryUsage()))`);

      expect(heapTotal).toBeGreaterThan(0);
      expect(heapUsed).toBe(heapTotal);
    });
  });

  describe("process.cpuUsage", () => {
    it("works", () => {
      expect(process.cpuUsage()).toEqual({
        user: expect.any(Number),
        system: expect.any(Number),
      });
    });

    it("throws for negative input", () => {
      expect(() =>
        process.cpuUsage({
          user: -1,
          system: 100,
        }),
      ).toThrow("The property 'prevValue.user' is invalid. Received -1");
      expect(() =>
        process.cpuUsage({
          user: 100,
          system: -1,
        }),
      ).toThrow("The property 'prevValue.system' is invalid. Received -1");
    });

    // Windows reports CPU time in 15.6 ms ticks.
    it.skipIf(process.platform === "win32")("works with diff", () => {
      const init = process.cpuUsage();
      init.system = 0;
      init.user = 0;
      const delta = process.cpuUsage(init);
      expect(delta.user).toBeGreaterThan(0);
      expect(delta.system).toBeGreaterThanOrEqual(0);
    });

    it.skipIf(process.platform === "win32")("works with diff of different structure", () => {
      const init = {
        system: 0,
        user: 0,
      };
      const delta = process.cpuUsage(init);
      expect(delta.user).toBeGreaterThan(0);
      expect(delta.system).toBeGreaterThanOrEqual(0);
    });

    it.skipIf(!isWindows).each([
      ["cpuUsage", "GetProcessTimes", -1n, () => process.cpuUsage()],
      ["threadCpuUsage", "GetThreadTimes", -2n, () => process.threadCpuUsage()],
      [
        "resourceUsage",
        "GetProcessTimes",
        -1n,
        () => {
          const { userCPUTime, systemCPUTime } = process.resourceUsage();
          return { user: userCPUTime, system: systemCPUTime };
        },
      ],
    ])("%s matches %s to the microsecond", (_, functionName, pseudoHandle, getUsage) => {
      const { symbols } = dlopen("kernel32.dll", {
        [functionName]: { args: ["i64", "ptr", "ptr", "ptr", "ptr"], returns: "i32" },
      });
      const [creation, exit, kernel, user] = Array.from({ length: 4 }, () => new BigUint64Array(1));
      const queryTimes = () => {
        expect(symbols[functionName](pseudoHandle, creation, exit, kernel, user)).not.toBe(0);
        return { user: Number(user[0] / 10n), system: Number(kernel[0] / 10n) };
      };
      // CPU times advance in 15.625 ms ticks; only every eighth tick lands on a whole millisecond.
      const distinctTotals = new Set();
      while (distinctTotals.size < 3) {
        const lower = queryTimes();
        const actual = getUsage();
        const upper = queryTimes();
        expect(actual.user).toBeWithin(lower.user, upper.user + 1);
        expect(actual.system).toBeWithin(lower.system, upper.system + 1);
        distinctTotals.add(actual.user + actual.system);
      }
    });

    it("throws on invalid property", () => {
      const fixtures = [
        {},
        { user: null },
        { user: {} },
        { user: "potato" },

        { user: 123 },
        { user: 123, system: null },
        { user: 123, system: "potato" },
      ];
      for (const fixture of fixtures) {
        expect(() => process.cpuUsage(fixture)).toThrow();
      }
    });

    // Skipped on Linux/Windows because it seems to not change as often as on macOS
    it.skipIf(process.platform !== "darwin")("increases monotonically", () => {
      const init = process.cpuUsage();
      let start = performance.now();
      while (performance.now() - start < 10) {}
      const another = process.cpuUsage();
      expect(another.user).toBeGreaterThan(init.user);
      expect(another.system).toBeGreaterThan(init.system);
    });
  });

  if (process.platform !== "win32") {
    it("process.getegid", () => {
      expect(typeof process.getegid()).toBe("number");
    });
    it("process.geteuid", () => {
      expect(typeof process.geteuid()).toBe("number");
    });
    it("process.getgid", () => {
      expect(typeof process.getgid()).toBe("number");
    });
    it("process.getgroups", () => {
      expect(process.getgroups()).toBeInstanceOf(Array);
      expect(process.getgroups()).toContain(process.getegid());
    });
    it("process.getuid", () => {
      expect(typeof process.getuid()).toBe("number");
    });

    // Regression: on Linux, glibc/musl implement the set*id() family by broadcasting a
    // realtime signal to every thread and blocking on a barrier. If JSC's GC (or the
    // bmalloc scavenger) had signal-suspended a thread, it could never ack the barrier
    // and the whole process wedged at 0% CPU. The race is probabilistic, so hammer
    // seteuid under GC pressure from many processes at once and require each to exit.
    it.skipIf(process.platform !== "linux" || !isRoot)(
      "seteuid under GC pressure does not deadlock",
      async () => {
        using dir = tempDir("seteuid-deadlock", {
          "hammer.js": `
            const dec = new TextDecoder();
            const buf = new Uint8Array(60000).fill(65);
            let n = 0;
            const t0 = Date.now();
            const runMs = Number(process.env.HAMMER_MS);
            function chunk() {
              for (let j = 0; j < 400; j++) {
                process.seteuid(65534);
                let s = "";
                for (let i = 0; i < 20; i++) s += dec.decode(buf).slice(0, 1000 + (n % 7));
                process.seteuid(0);
                if (s.length < 0) console.log(s.length);
                n++;
              }
              if (Date.now() - t0 < runMs) setImmediate(chunk);
              else process.exit(0);
            }
            chunk();
          `,
        });
        const hammerPath = join(String(dir), "hammer.js");
        const CONCURRENCY = 12;
        const ROUNDS = 3;
        const HAMMER_MS = 8_000;
        const DEADLINE_MS = 30_000;

        const runOne = async () => {
          const proc = Bun.spawn({
            cmd: [bunExe(), hammerPath],
            env: { ...bunEnv, HAMMER_MS: String(HAMMER_MS) },
            stdout: "ignore",
            stderr: "ignore",
          });
          const { promise, resolve } = Promise.withResolvers();
          const timer = setTimeout(() => resolve("deadlocked"), DEADLINE_MS);
          const outcome = await Promise.race([proc.exited.then(() => "exited"), promise]);
          clearTimeout(timer);
          // A wedged process sits at 0% CPU forever; a healthy one exits on its own.
          if (outcome === "deadlocked") {
            proc.kill("SIGKILL");
            return { deadlocked: true, exitCode: null };
          }
          return { deadlocked: false, exitCode: proc.exitCode };
        };

        const expected = Array.from({ length: CONCURRENCY }, () => ({ deadlocked: false, exitCode: 0 }));
        for (let round = 0; round < ROUNDS; round++) {
          const results = await Promise.all(Array.from({ length: CONCURRENCY }, runOne));
          expect(results).toEqual(expected);
        }
      },
      120_000,
    );
  } else {
    it("process.getegid, process.geteuid, process.getgid, process.getgroups, process.getuid, process.getuid are not implemented on Windows", () => {
      expect(process.getegid).toBeUndefined();
      expect(process.geteuid).toBeUndefined();
      expect(process.getgid).toBeUndefined();
      expect(process.getgroups).toBeUndefined();
      expect(process.getuid).toBeUndefined();
      expect(process.getuid).toBeUndefined();
    });
  }

  describe("signal", () => {
    const fixture = join(import.meta.dir, "./process-signal-handler.fixture.js");
    it.skipIf(isWindows)("simple case works", async () => {
      await using child = Bun.spawn({
        cmd: [bunExe(), fixture, "SIGUSR1"],
        env: bunEnv,
        stderr: "inherit",
      });

      expect(await child.exited).toBe(0);
      expect(await new Response(child.stdout).text()).toBe("PASS\n");
    });
    it.skipIf(isWindows)("process.emit will call signal events", async () => {
      await using child = Bun.spawn({
        cmd: [bunExe(), fixture, "SIGUSR2"],
        env: bunEnv,
      });

      expect(await child.exited).toBe(0);
      expect(await new Response(child.stdout).text()).toBe("PASS\n");
    });

    it.serial("process.kill(2) works", async () => {
      await using child = Bun.spawn({
        cmd: [bunExe(), process_sleep, "1000000"],
        stdout: "pipe",
        cwd: import.meta.dir,
        env: bunEnv,
        stderr: "inherit",
      });
      const prom = child.exited;
      const ret = process.kill(child.pid, "SIGTERM");
      expect(ret).toBe(true);
      await prom;
      if (process.platform === "win32") {
        expect(child.exitCode).toBe(1);
      } else {
        expect(child.signalCode).toBe("SIGTERM");
      }
    });

    it.serial("process._kill(2) works", async () => {
      await using child = Bun.spawn({
        cmd: [bunExe(), process_sleep, "1000000"],
        stdout: "pipe",
        env: bunEnv,
      });
      const prom = child.exited;
      // SIGKILL as a number
      const SIGKILL = 9;
      process._kill(child.pid, SIGKILL);
      await prom;

      if (process.platform === "win32") {
        expect(child.exitCode).toBe(1);
      } else {
        expect(child.signalCode).toBe("SIGKILL");
      }
    });

    it("process.kill(2) takes -0 for 0", () => {
      const { _kill } = process;
      let signal;
      process._kill = (_, it) => ((signal = it), 0);
      try {
        process.kill(process.pid, -0);
      } finally {
        process._kill = _kill;
      }
      expect(signal === 0).toBe(true);
    });

    it("process.kill(2) throws on invalid input", async () => {
      expect(() => process.kill(2147483640, "SIGPOOP")).toThrow();
      expect(() => process.kill(2147483640, 456)).toThrow();
    });
  });

  // _rawDebug is not listed: it is a real implementation now (it writes a
  // formatted line to fd 2); its coverage lives in the vendored
  // test-process-raw-debug.js.
  const undefinedStubs = [
    "_debugEnd",
    "_debugProcess",
    "_startProfilerIdleNotifier",
    "_stopProfilerIdleNotifier",
    "_tickCallback",
  ];

  it("process._linkedBinding", () => {
    expect(() => process._linkedBinding("x")).toThrow(
      expect.objectContaining({ code: "ERR_INVALID_MODULE", message: "No such binding was linked: x" }),
    );
  });

  it("process._fatalException", async () => {
    // Returns whether an uncaughtException handler claimed the error
    // (Node semantics), so it is a boolean rather than undefined. The second
    // argument (fromPromise) selects the origin passed to the handler.
    await runInlineFixture(
      `console.log(process._fatalException(new Error("nobody listening")));
       process.on("uncaughtException", (err, origin) => console.log(origin));
       console.log(process._fatalException(new Error("handled")));
       console.log(process._fatalException(new Error("from promise"), true));`,
      "false\nuncaughtException\ntrue\nunhandledRejection\ntrue\n",
      0,
    );
  });

  it("process._fatalException in a Worker logs a throwing capture callback instead of dropping it", async () => {
    using dir = tempDir("process-test", {
      "index.js": `
        const { Worker } = require("node:worker_threads");
        const w = new Worker(
          \`process.setUncaughtExceptionCaptureCallback(() => { throw new Error("from capture"); });
           console.log("handled:", process._fatalException(new Error("original")));
           process.setUncaughtExceptionCaptureCallback(null);\`,
          { eval: true },
        );
        w.on("exit", code => console.log("exit", code));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(String(dir), "index.js")],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toContain("handled: false");
    expect(stderr).toContain("from capture");
    expect(stdout).toContain("exit 0");
    expect(exitCode).toBe(0);
  });

  for (const stub of undefinedStubs) {
    it(`process.${stub}`, () => {
      expect(process[stub]()).toBeUndefined();
    });
  }

  const arrayStubs = ["getActiveResourcesInfo", "_getActiveRequests", "_getActiveHandles"];

  for (const stub of arrayStubs) {
    it(`process.${stub}`, () => {
      expect(process[stub]()).toBeInstanceOf(Array);
    });
  }

  it("process.moduleLoadList names the built-in modules that have loaded", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `require("os"); const list = process.moduleLoadList; const has = id => list.includes("NativeModule " + id);
         console.log(has("os"), has("zlib")); require("zlib"); console.log(has("zlib"));`,
      ],
      env: bunEnv,
    });
    expect(await proc.stdout.text()).toBe("true false\ntrue\n");
    expect(await proc.exited).toBe(0);
  });

  const emptyObjectStubs = [];
  const emptyArrayStubs = ["_preload_modules"];

  for (const stub of emptyObjectStubs) {
    it(`process.${stub}`, () => {
      expect(process[stub]).toEqual({});
    });
  }

  it("process.allowedNodeEnvironmentFlags", () => {
    // A real, frozen Set with Node's normalizing has() — no longer an empty
    // stub.
    const flags = process.allowedNodeEnvironmentFlags;
    expect(flags).toBeInstanceOf(Set);
    expect(flags.size).toBeGreaterThan(0);
    expect(flags.has("--require")).toBe(true);
    expect(flags.has("require")).toBe(true);
    expect(flags.has("--no_warnings")).toBe(true);
    expect(flags.has("--require=./foo.js")).toBe(true);
    expect(flags.has("--abort-on-uncaught-exception")).toBe(true);
    expect(flags.has("--abort_on_uncaught_exception")).toBe(true);
    expect(flags.has("--not-a-real-flag")).toBe(false);
    flags.add("--not-a-real-flag");
    expect(flags.has("--not-a-real-flag")).toBe(false);
    // Node freezes the prototype and constructor too; the vendored upstream
    // test only asserts on the instance.
    expect(Object.isFrozen(flags)).toBe(true);
    expect(Object.isFrozen(Object.getPrototypeOf(flags))).toBe(true);
    expect(Object.isFrozen(Object.getPrototypeOf(flags).constructor)).toBe(true);
  });

  for (const stub of emptyArrayStubs) {
    it(`process.${stub}`, () => {
      expect(process[stub]).toBeInstanceOf(Array);
      expect(process[stub]).toHaveLength(0);
    });
  }

  it("dlopen args parsing", () => {
    const notFound = join(tmpdirSync(), "not-found.so");
    expect(() => process.dlopen({ module: "42" }, notFound)).toThrow();
    expect(() => process.dlopen({ module: 42 }, notFound)).toThrow();
    expect(() => process.dlopen({ module: { exports: "42" } }, notFound)).toThrow();
    expect(() => process.dlopen({ module: { exports: 42 } }, notFound)).toThrow();
    expect(() => process.dlopen({ module: Symbol() }, notFound)).toThrow();
    expect(() => process.dlopen({ module: { exports: Symbol("123") } }, notFound)).toThrow();
    expect(() => process.dlopen({ module: { exports: Symbol("123") } }, Symbol("badddd"))).toThrow();
  });

  it.each([
    // On Windows the path is widened into a 32767-unit WPathBuffer; an
    // over-length path must come back as an error, not a Rust panic across
    // the extern "C" boundary.
    ["longer than the Windows path buffer", 40000],
    // glibc's dlopen() uses alloca() to copy a name without a "/" onto the stack.
    ["longer than the stack", 16 * 1024 * 1024],
  ])("dlopen rejects over-length paths with ERR_DLOPEN_FAILED (%s)", async (_, length) => {
    // Spawn so an unfixed build crashing doesn't take the whole suite down.
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `try {
          process.dlopen({ exports: {} }, Buffer.alloc(${length}, "x").toString());
          console.log("FAIL: did not throw");
        } catch (e) {
          console.log("CODE:" + e.code);
        }`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
      stdout: "CODE:ERR_DLOPEN_FAILED",
      stderr: "",
      exitCode: 0,
    });
  });

  it("dlopen accepts file: URLs", () => {
    const mod = { exports: {} };
    try {
      process.dlopen(mod, import.meta.url);
      throw "Expected error";
    } catch (e) {
      expect(e.message).not.toContain("file:");
    }

    expect(() => process.dlopen(mod, "file://asd[kasd[po@[p1o23]1po!-10923-095-@$@8123=-9123=-0==][pc;!")).toThrow(
      "invalid file: URL passed to dlopen",
    );
  });

  // Macros run inside the crash handler's parse action, and dlopen sets its own action on top of it.
  it("dlopen works in a macro", async () => {
    using dir = tempDir("dlopen-macro", {
      "macro.ts": `export function load() {
  try {
    process.dlopen({ exports: {} }, "not-found.node");
  } catch (e) {
    return e.code;
  }
  return "loaded";
}
`,
      "index.ts": `import { load } from "./macro.ts" with { type: "macro" };
console.log(load());
`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.ts"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    // Debug builds also log "[macro] call load" to stdout.
    expect(stdout).toContain("ERR_DLOPEN_FAILED\n");
    expect(exitCode).toBe(0);
  });

  it("process.constrainedMemory()", () => {
    expect(process.constrainedMemory() >= 0).toBe(true);
  });

  // In a mount namespace of its own, `sys` is /sys/fs/cgroup and `cgroup` is /proc/self/cgroup.
  const inMadeUpCgroup = `
    mount --bind "$1/sys" /sys/fs/cgroup &&
    mount --bind "$1/cgroup" /proc/$$/cgroup &&
    exec "$2" -e "console.log(navigator.hardwareConcurrency, process.constrainedMemory())"
  `;
  const unshare = ["unshare", "--user", "--map-root-user", "--mount", "--propagation", "private"];
  // Not in every container.
  const canMount = () => {
    if (!isLinux || !which("unshare")) return false;
    using dir = tempDir("process-cgroup", { "cgroup": "", "sys/a": "" });
    const script = inMadeUpCgroup.replace(/exec .*/, "true");
    return spawnSync({ cmd: [...unshare, "sh", "-c", script, "sh", String(dir)] }).exitCode === 0;
  };
  const GiB = 1024 ** 3;
  const v2 = group => ({
    [`sys/${group}cpu.max`]: "100000 100000\n",
    [`sys/${group}memory.max`]: `${GiB}\n`,
    [`sys/${group}memory.high`]: "max\n",
  });
  const v1 = {
    "sys/cpu/a/cpu.cfs_quota_us": "100000\n",
    "sys/cpu/a/cpu.cfs_period_us": "100000\n",
    "sys/memory/a/memory.limit_in_bytes": `${GiB}\n`,
    "sys/memory/a/memory.soft_limit_in_bytes": "9223372036854771712\n",
  };
  it.skipIf(!canMount()).each([
    ["cgroup v2", "0::/\n", v2("")],
    ["cgroup v2, in a group", "0::/a/b\n", { ...v2("a/"), "sys/a/b/cpu.max": "max 100000\n" }],
    ["cgroup v1", "5:cpu,cpuacct:/a\n4:memory:/a\n1:name=systemd:/a\n", v1],
    ["cgroup v1, and cgroup v2 without controllers", "5:cpu,cpuacct:/a\n4:memory:/a\n0::/a\n", v1],
    ["cgroup v1 with memory and cpu in one hierarchy, and cgroup v2", "3:cpu,cpuacct,memory:/a\n0::/a\n", v1],
    // The kernel lists cgroup v1 first.
    ["cgroup v2, and a cgroup v1 hierarchy without controllers", "1:name=systemd:/\n0::/a\n", v2("a/")],
  ])("the limits of %s are seen", async (_, cgroup, files) => {
    using dir = tempDir("process-cgroup", { cgroup, ...files });
    await using proc = Bun.spawn({
      cmd: [...unshare, "sh", "-c", inMadeUpCgroup, "sh", String(dir), bunExe()],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: `1 ${GiB}\n`, stderr: "", exitCode: 0 });
  });

  it("process.report", () => {
    // TODO: write better tests
    JSON.stringify(process.report.getReport(), null, 2);
  });

  // A pending worker.terminate() is delivered at the exception checks inside the
  // report builders, so a worker looping on getReport() is always interrupted in
  // the middle of one. The host must see every worker exit, with no crash.
  it("process.report.getReport() interrupted by worker.terminate()", async () => {
    const workers = 3;
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const { Worker } = require("worker_threads");
          const source = 'require("worker_threads").parentPort.postMessage("busy"); for (;;) process.report.getReport();';
          let exited = 0;
          for (let i = 0; i < ${workers}; i++) {
            const worker = new Worker(source, { eval: true });
            worker.on("message", () => worker.terminate());
            worker.on("exit", () => {
              if (++exited === ${workers}) console.log("exited", exited);
            });
          }
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
      stdout: `exited ${workers}`,
      stderr: "",
      exitCode: 0,
    });
  });

  it("process.exit with jsDoubleNumber that is an integer", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(import.meta.dir, "./process-exit-decimal-fixture.js")],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const exitCode = await proc.exited;
    expect(exitCode).toBe(0);
  });

  it("building process.env doesn't run Object.prototype setters for a variable named like an array index", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `let fired = 0;
         let caught = null;
         Object.defineProperty(Object.prototype, "0", {
           configurable: true,
           set() {
             fired++;
             throw new Error("boom");
           },
         });
         try {
           process.env;
         } catch (e) {
           caught = e.message;
         }
         delete Object.prototype[0];
         const env = process.env;
         console.log(JSON.stringify({ fired, caught, zero: env[0], named: env.BUN_TEST_LAZY_ENV, cached: Bun.env === env }));`,
      ],
      env: { ...bunEnv, "0": "zero", BUN_TEST_LAZY_ENV: "lazy-env-value" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode, result: stdout && JSON.parse(stdout) }).toEqual({
      stderr: "",
      exitCode: 0,
      result: { fired: 0, caught: null, zero: "zero", named: "lazy-env-value", cached: true },
    });
  });

  if (isWindows) {
    it("ownKeys trap windows process.env", () => {
      expect(() => Object.keys(process.env)).not.toThrow();
      expect(() => Object.getOwnPropertyDescriptors(process.env)).not.toThrow();
    });

    // The get trap used to uppercase every string key, so inherited
    // Object.prototype methods and own as-is props came back undefined —
    // node's process-env trace fixture crashed on
    // `process.env.hasOwnProperty('BAZ')`.
    it("windows process.env exposes prototype methods and own props alongside case-insensitive vars", () => {
      process.env.BUN_TEST_ENV_PROXY = "value";
      try {
        // Case-insensitive env-var access still wins.
        expect(process.env.bun_test_env_proxy).toBe("value");
        expect(process.env.Bun_Test_Env_Proxy).toBe("value");
        // Inherited Object.prototype methods are callable, like node.
        expect(typeof process.env.hasOwnProperty).toBe("function");
        expect(process.env.hasOwnProperty("BUN_TEST_ENV_PROXY")).toBe(true);
        expect(process.env.hasOwnProperty("BUN_TEST_ENV_PROXY_MISSING")).toBe(false);
        expect(typeof process.env.toString).toBe("function");
        expect("hasOwnProperty" in process.env).toBe(true);
        // Own as-is properties (toJSON powers JSON.stringify(process.env)).
        expect(typeof process.env.toJSON).toBe("function");
        expect(JSON.parse(JSON.stringify(process.env)).BUN_TEST_ENV_PROXY).toBe("value");
        // toJSON must keep the original-case key names, not the canonical
        // UPPERCASE storage keys (children echoing their env over IPC or
        // JSON.stringify must see the same casing the parent saw).
        process.env.Bun_Test_Env_Proxy_Mixed = "mixed";
        try {
          const json = JSON.parse(JSON.stringify(process.env));
          expect(json.Bun_Test_Env_Proxy_Mixed).toBe("mixed");
          expect(json.BUN_TEST_ENV_PROXY_MIXED).toBeUndefined();
        } finally {
          delete process.env.Bun_Test_Env_Proxy_Mixed;
        }
        // Enumeration still works and sees the var.
        expect(Object.keys(process.env)).toContain("BUN_TEST_ENV_PROXY");
      } finally {
        delete process.env.BUN_TEST_ENV_PROXY;
      }
    });

    // On Windows a JS builtin finishes building process.env, and it throws a RangeError near the stack limit.
    async function firstReadNearStackLimitBuildsRealEnv(entryPoint) {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const entryPoint = process.argv[1];
           let reached = false;
           const readers = {
             "process.env": () => { reached = true; return process.env; },
             "Bun.env": () => { reached = true; return Bun.env; },
             "import.meta.env": () => { reached = true; return import.meta.env; },
             "Bun.$": () => { reached = true; return Bun.$; },
             "Bun.sql": () => { reached = true; return Bun.sql; },
           };
           const read = readers[entryPoint];
           let value;
           let readThrew = 0;
           function recurse() {
             try {
               recurse();
             } catch {}
             if (value !== undefined) return;
             reached = false;
             try {
               value = read();
             } catch {
               // Ignore a stack overflow thrown by the call to read() itself.
               if (reached) readThrew++;
             }
           }
           recurse();
           const result = {
             retried: readThrew > 0,
             type: typeof value,
             envIntact: process.env.BUN_TEST_LAZY_ENV === "lazy-env-value",
             sameObject: Bun.env === process.env && import.meta.env === process.env,
           };
           if (entryPoint.endsWith("env")) result.isEnv = value === process.env;
           if (entryPoint === "Bun.$") result.echo = (await value({ raw: ["echo $BUN_TEST_LAZY_ENV"] }).text()).trim();
           console.log(JSON.stringify(result));`,
          entryPoint,
        ],
        env: { ...bunEnv, BUN_TEST_LAZY_ENV: "lazy-env-value" },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      const expected = { retried: true, envIntact: true, sameObject: true };
      if (entryPoint.endsWith("env")) Object.assign(expected, { type: "object", isEnv: true });
      else if (entryPoint === "Bun.$") Object.assign(expected, { type: "function", echo: "lazy-env-value" });
      else Object.assign(expected, { type: "function" });
      expect({ stderr, exitCode, result: stdout && JSON.parse(stdout) }).toEqual({
        stderr: "",
        exitCode: 0,
        result: expected,
      });
    }

    it.each(["process.env", "import.meta.env"])(
      "%s throws when first read near the stack limit, and the next read builds the real env",
      firstReadNearStackLimitBuildsRealEnv,
    );

    // The builtin assigns toJSON to an ordinary object, so this setter runs mid-build.
    it("reading process.env from user code while it's being built returns the same env object", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `let inner;
           Object.defineProperty(Object.prototype, "toJSON", {
             configurable: true,
             set(fn) {
               // Remove the setter first, because the inner build assigns toJSON too.
               delete Object.prototype.toJSON;
               inner = process.env;
               Object.defineProperty(this, "toJSON", { value: fn, writable: true, configurable: true, enumerable: true });
             },
           });
           const outer = Bun.env;
           console.log(JSON.stringify({
             reentered: inner !== undefined,
             oneObject: outer === inner && process.env === inner && import.meta.env === inner,
             envIntact: inner.BUN_TEST_LAZY_ENV,
             json: JSON.parse(JSON.stringify(process.env)).BUN_TEST_LAZY_ENV,
           }));`,
        ],
        env: { ...bunEnv, BUN_TEST_LAZY_ENV: "lazy-env-value" },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stderr, exitCode, result: stdout && JSON.parse(stdout) }).toEqual({
        stderr: "",
        exitCode: 0,
        result: { reentered: true, oneObject: true, envIntact: "lazy-env-value", json: "lazy-env-value" },
      });
    });
  }

  it("catches exceptions with process.setUncaughtExceptionCaptureCallback", async () => {
    const proc = Bun.spawn([bunExe(), join(import.meta.dir, "process-uncaughtExceptionCaptureCallback.js")]);
    expect(await proc.exited).toBe(42);
  });

  it("catches exceptions with process.on('uncaughtException', fn)", async () => {
    const proc = Bun.spawn([bunExe(), join(import.meta.dir, "process-onUncaughtException.js")]);
    expect(await proc.exited).toBe(42);
  });

  it("catches exceptions with process.on('uncaughtException', fn) from setTimeout", async () => {
    const proc = Bun.spawn([bunExe(), join(import.meta.dir, "process-onUncaughtExceptionSetTimeout.js")]);
    expect(await proc.exited).toBe(42);
  });

  it("catches exceptions with process.on('unhandledRejection', fn)", async () => {
    const proc = Bun.spawn([bunExe(), join(import.meta.dir, "process-onUnhandledRejection.js")]);
    expect(await proc.exited).toBe(42);
  });

  const spawnAbort = async (src, extraFlags = [], exe = bunExe()) => {
    const cmd = [exe, "--abort-on-uncaught-exception", ...extraFlags, "-e", src];
    const proc = Bun.spawn(isWindows ? cmd : ["sh", "-c", 'ulimit -c 0 && exec "$@"', "sh", ...cmd], {
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode, signalCode: proc.signalCode };
  };
  // The set of terminations node's own common.nodeProcessAborted accepts. Bun.spawn reports the low byte of 0x80000003.
  const aborted = r =>
    ["SIGABRT", "SIGILL", "SIGTRAP"].includes(r.signalCode) || r.exitCode === 134 || (isWindows && r.exitCode === 3);

  const rejectionAbortFixture = `process.on("uncaughtExceptionMonitor", () => console.log("mon")); process.on("uncaughtException", () => console.log("listener")); Promise.reject(new Error("x"));`;

  it("--abort-on-uncaught-exception aborts an unhandled rejection even with an uncaughtException listener", async () => {
    const r = await spawnAbort(rejectionAbortFixture, ["--unhandled-rejections=strict"]);
    expect(r.stdout).toBe("");
    expect(aborted(r)).toBe(true);
  });

  it.skipIf(!nodeExe())("--abort-on-uncaught-exception rejection ordering matches node (differential)", async () => {
    const r = await spawnAbort(rejectionAbortFixture, ["--unhandled-rejections=strict"], nodeExe());
    expect(r.stdout).toBe("");
    expect(aborted(r)).toBe(true);
  });

  it("--abort-on-uncaught-exception aborts an unhandled rejection with no listeners", async () => {
    const r = await spawnAbort(`Promise.reject(new Error("x"));`, ["--unhandled-rejections=strict"]);
    expect(r.stderr).toContain("x");
    expect(aborted(r)).toBe(true);
  });

  it("--abort-on-uncaught-exception aborts a synchronous throw with no listeners", async () => {
    const r = await spawnAbort(`throw new Error("x")`);
    expect(r.stderr).toContain("x");
    // A requested abort bypasses Bun's crash reporter, like process.abort().
    expect(r.stderr).not.toContain("bun.report");
    expect(r.stderr).not.toContain("Bun has crashed");
    expect(aborted(r)).toBe(true);
  });

  it("--abort-on-uncaught-exception aborts a synchronous throw even with an uncaughtException listener", async () => {
    const r = await spawnAbort(
      `process.on("uncaughtException", () => process.exit(0)); setTimeout(() => { throw new Error("x") }, 0)`,
    );
    expect(aborted(r)).toBe(true);
  });

  it("--abort-on-uncaught-exception does not fire uncaughtExceptionMonitor before aborting", async () => {
    const r = await spawnAbort(
      `process.on("uncaughtExceptionMonitor", () => console.log("monitor ran")); setTimeout(() => { throw new Error("x") }, 0)`,
    );
    expect(r.stdout).toBe("");
    expect(aborted(r)).toBe(true);
  });

  it("--abort-on-uncaught-exception aborts before monitor when node:domain is loaded but no domain would handle", async () => {
    const r = await spawnAbort(
      `require("domain"); process.on("uncaughtExceptionMonitor", () => console.log("monitor ran")); setTimeout(() => { throw new Error("x") }, 0)`,
    );
    expect(r.stdout).toBe("");
    expect(aborted(r)).toBe(true);
  });

  it("--abort-on-uncaught-exception aborts before monitor when d.run() has no error listener", async () => {
    const r = await spawnAbort(
      `const d = require("domain").create(); process.on("uncaughtExceptionMonitor", () => console.log("monitor ran")); d.run(() => setTimeout(() => { throw new Error("x") }, 0))`,
    );
    expect(r.stdout).toBe("");
    expect(aborted(r)).toBe(true);
  });

  it("--abort-on-uncaught-exception is suppressed by a capture callback (top-level throw)", async () => {
    const r = await spawnAbort(
      `process.setUncaughtExceptionCaptureCallback(e => console.log("capture", e.message)); throw new Error("foo")`,
    );
    expect(r.stdout.trim()).toBe("capture foo");
    expect(aborted(r)).toBe(false);
    expect(r.exitCode).toBe(0);
  });

  it("--abort-on-uncaught-exception is suppressed by a capture callback (setTimeout throw)", async () => {
    const r = await spawnAbort(
      `process.setUncaughtExceptionCaptureCallback(e => console.log("capture", e.message)); setTimeout(() => { throw new Error("foo") }, 0)`,
    );
    expect(r.stdout.trim()).toBe("capture foo");
    expect(aborted(r)).toBe(false);
    expect(r.exitCode).toBe(0);
  });

  it("--abort-on-uncaught-exception uses the throw-time capture snapshot even if the monitor clears it", async () => {
    const r = await spawnAbort(
      `process.setUncaughtExceptionCaptureCallback(() => {});
       process.on("uncaughtExceptionMonitor", () => process.setUncaughtExceptionCaptureCallback(null));
       process.on("uncaughtException", () => console.log("listener"));
       setTimeout(() => { throw new Error("x") }, 0)`,
    );
    expect(r.stdout.trim()).toBe("listener");
    expect(aborted(r)).toBe(false);
  });

  const setterCases = [
    [
      "async callback pairs with the setter's domain",
      `setTimeout(() => { throw new Error("x") }, 0)`,
      "handled x",
      false,
      0,
    ],
    [
      "nextTick queued after the setter pairs too",
      `process.nextTick(() => { throw new Error("x") })`,
      "handled x",
      false,
      0,
    ],
    ["a synchronous throw still aborts", `throw new Error("x")`, "", true, undefined],
  ];
  for (const [name, tail, stdout, willAbort, code] of setterCases) {
    const src = `const d = require("domain").create();
       d.on("error", e => console.log("handled", e.message));
       process.domain = d;
       ${tail}`;
    it(`--abort-on-uncaught-exception: process.domain setter — ${name}`, async () => {
      const r = await spawnAbort(src);
      expect(r.stdout.trim()).toBe(stdout);
      expect(aborted(r)).toBe(willAbort);
      if (code !== undefined) expect(r.exitCode).toBe(code);
    });

    it.skipIf(!nodeExe() || (isWindows && willAbort))(
      `--abort-on-uncaught-exception: process.domain setter — ${name} (node differential)`,
      async () => {
        const r = await spawnAbort(src, [], nodeExe());
        expect(r.stdout.trim()).toBe(stdout);
        expect(aborted(r)).toBe(willAbort);
        if (code !== undefined) expect(r.exitCode).toBe(code);
      },
    );
  }

  it("--abort-on-uncaught-exception: a non-Domain process.domain never suppresses the abort", async () => {
    const r = await spawnAbort(
      `require("domain"); process.domain = { listenerCount: () => 1 }; setTimeout(() => { throw new Error("x") }, 0)`,
    );
    expect(aborted(r)).toBe(true);
  });

  const monitorRemovesListenerFixture = `const d = require("domain").create();
       d.on("error", () => console.log("domain-error"));
       process.on("uncaughtExceptionMonitor", () => d.removeAllListeners("error"));
       d.run(() => setTimeout(() => { throw new Error("x") }, 0))`;

  it("--abort-on-uncaught-exception uses the throw-time domain snapshot even if the monitor removes the listener", async () => {
    const r = await spawnAbort(monitorRemovesListenerFixture);
    expect(aborted(r)).toBe(false);
    expect(r.exitCode).toBe(1);
  });

  it.skipIf(!nodeExe())(
    "--abort-on-uncaught-exception monitor-removes-domain-listener matches node (differential)",
    async () => {
      const r = await spawnAbort(monitorRemovesListenerFixture, [], nodeExe());
      expect(aborted(r)).toBe(false);
      expect(r.exitCode).toBe(1);
    },
  );

  it("dispatches to a capture callback installed inside uncaughtExceptionMonitor", async () => {
    const proc = Bun.spawn(
      [
        bunExe(),
        "-e",
        `
        process.on("uncaughtExceptionMonitor", () =>
          process.setUncaughtExceptionCaptureCallback(e => console.log("capture", e.message)),
        );
        process.on("uncaughtException", () => console.log("listener"));
        setTimeout(() => { throw new Error("x") }, 0);
      `,
      ],
      { env: bunEnv, stdout: "pipe", stderr: "pipe" },
    );
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), exitCode }).toEqual({ stdout: "capture x", exitCode: 0 });
  });

  it("uncaughtExceptionCaptureCallback survives domain enter/exit and hasUncaughtExceptionCaptureCallback reflects only the user slot", async () => {
    const proc = Bun.spawn(
      [
        bunExe(),
        "-e",
        `
        process.setUncaughtExceptionCaptureCallback(() => console.log("user cb ran"));
        const domain = require("domain");
        const d = domain.create();
        d.on("error", () => {});
        console.log("has-before-enter=" + process.hasUncaughtExceptionCaptureCallback());
        d.enter();
        console.log("has-inside=" + process.hasUncaughtExceptionCaptureCallback());
        d.exit();
        console.log("has-after-exit=" + process.hasUncaughtExceptionCaptureCallback());
        setTimeout(() => { throw new Error("x") }, 0);
      `,
      ],
      { env: bunEnv, stdout: "pipe", stderr: "pipe" },
    );
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.trim().split("\n")).toEqual([
      "has-before-enter=true",
      "has-inside=true",
      "has-after-exit=true",
      "user cb ran",
    ]);
    expect({ stderr, exitCode }).toEqual({ stderr, exitCode: 0 });
  });

  it("timers run while an unhandledRejection handler keeps rejecting", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `process.on("unhandledRejection", async reason => { await 1; throw reason; });
         Promise.reject(1);
         setTimeout(() => { console.log("timer"); process.exit(0); }, 1);`,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout).toBe("timer\n");
    expect(exitCode).toBe(0);
  });

  it.each([
    ["to the end", `if (++count < 200) Promise.reject(count);`, "200 0\n", 0],
    [
      "and goes away",
      `if (++count === 192) process.off("unhandledRejection", listener); Promise.reject(count);`,
      "192 1\n",
      1,
    ],
  ])("an unhandledRejection handler keeps rejecting %s", async (_, body, expected, expectedExitCode) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `let count = 0;
         process.on("unhandledRejection", function listener() { ${body} });
         process.on("exit", code => console.log(count, code));
         Promise.reject(0);`,
      ],
      env: bunEnv,
      stderr: "ignore",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout).toBe(expected);
    expect(exitCode).toBe(expectedExitCode);
  });

  it("delivers many unhandledRejections in order, including ones queued from the handler", async () => {
    // Pins the observable behaviour: order is preserved, late .catch()
    // suppresses delivery, and a rejection raised from inside the handler is
    // also delivered.
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const N = 1000;
          const seen = [];
          let nestedSeen = false;
          process.on("unhandledRejection", reason => {
            if (reason === "nested") { nestedSeen = true; return; }
            seen.push(reason);
            if (reason === 0) Promise.reject("nested");
          });
          for (let i = 0; i < N; i++) Promise.reject(i);
          // This one is handled before the checkpoint runs — must NOT be delivered.
          Promise.reject("handled").catch(() => {});
          await new Promise(r => setImmediate(r));
          await new Promise(r => setImmediate(r));
          if (seen.length !== N) throw new Error("count " + seen.length);
          for (let i = 0; i < N; i++) if (seen[i] !== i) throw new Error("order at " + i + " got " + seen[i]);
          if (seen.includes("handled")) throw new Error("handled promise was delivered");
          if (!nestedSeen) throw new Error("rejection from inside handler was dropped");

          // A handler that .catch()es a *later* still-pending rejection must
          // suppress both 'unhandledRejection' AND 'rejectionHandled' for it.
          let spuriousRejectionHandled = 0;
          let lateUnhandled = false;
          process.on("rejectionHandled", () => spuriousRejectionHandled++);
          let pLate;
          process.removeAllListeners("unhandledRejection");
          process.on("unhandledRejection", reason => {
            if (reason === "early") pLate.catch(() => {});
            if (reason === "late") lateUnhandled = true;
          });
          Promise.reject("early");
          pLate = Promise.reject("late");
          await new Promise(r => setImmediate(r));
          await new Promise(r => setImmediate(r));
          if (lateUnhandled) throw new Error("late promise got unhandledRejection");
          if (spuriousRejectionHandled !== 0)
            throw new Error("spurious rejectionHandled fired " + spuriousRejectionHandled + "x");
          console.log("ok");
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({ stdout: "ok", stderr: "", exitCode: 0 });
  });

  // Pins which events fire, and in what order, whatever order the rejections of a
  // turn are handled in, and that the queue keeps a promise alive exactly as long
  // as it can still be reported. The "handling N rejected promises is O(N)" tests
  // below cover the cost.
  it("reports exactly the rejections that stay unhandled, in order, whatever order the others are handled in", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          import { heapStats } from "bun:jsc";
          const noop = () => {};
          const drain = async () => { for (let i = 0; i < 3; i++) await new Promise(r => setImmediate(r)); };
          // Nothing else in this script makes a Date, so this counts the rejection reasons that are alive.
          const datesAlive = () => (Bun.gc(true), heapStats().objectTypeCounts.Date ?? 0);
          let seen = [];
          let rejectionHandled = 0;
          let onUnhandled = noop;
          process.on("unhandledRejection", reason => {
            seen.push(reason instanceof Date ? reason.getTime() : reason);
            onUnhandled(reason);
          });
          process.on("rejectionHandled", () => rejectionHandled++);
          const result = {};

          // Every 7th promise stays unhandled. Each of the others is handled one
          // step late, when it is no longer the newest rejection.
          let previous;
          for (let i = 0; i < 1000; i++) {
            const promise = Promise.reject(i % 7 === 0 ? new Date(i) : i);
            if (i % 7 === 0) continue;
            previous?.catch(noop);
            previous = promise;
          }
          previous.catch(noop);
          // The promises that stay unhandled, and their reasons, are reachable only through the queue now.
          const queuedAlive = datesAlive();
          await drain();
          result.oneStepLate = { seen, rejectionHandled, queuedAlive };

          // The same in a loop that awaits, so that each handled promise is garbage at once. The queue
          // must not keep them until the end of the turn: the number alive stays far below the 2,000 made.
          const before = datesAlive();
          let mostAlive = 0;
          previous = Promise.reject(new Date(0));
          for (let i = 1; i <= 2000; i++) {
            const promise = Promise.reject(new Date(i));
            try { await previous; } catch {}
            previous = promise;
            if (i % 500 === 0) mostAlive = Math.max(mostAlive, datesAlive() - before);
          }
          try { await previous; } catch {}
          result.handledAreReleased = mostAlive < 200 ? true : mostAlive;

          // Handled oldest first, as Promise.all does. Every 50th stays unhandled.
          seen = [];
          const oldestFirst = [];
          for (let i = 0; i < 200; i++) oldestFirst.push(Promise.reject("o" + i));
          for (let i = 0; i < 200; i++) if (i % 50 !== 49) oldestFirst[i].catch(noop);
          await drain();
          result.oldestFirst = { seen, rejectionHandled };

          // Handled newest first. The oldest and one in the middle stay unhandled.
          seen = [];
          const newestFirst = [];
          for (let i = 0; i < 100; i++) newestFirst.push(Promise.reject("n" + i));
          for (let i = 99; i > 0; i--) if (i !== 50) newestFirst[i].catch(noop);
          await drain();
          result.newestFirst = { seen, rejectionHandled };

          // A few rejections, handled in no particular order.
          seen = [];
          const few = [];
          for (let i = 0; i < 8; i++) few.push(Promise.reject("f" + i));
          for (const i of [3, 0, 7, 6, 4]) few[i].catch(noop);
          await drain();
          result.few = { seen, rejectionHandled };

          // A long queue loses an entry in the middle and its newest entry, then grows again.
          seen = [];
          const regrown = [];
          for (let i = 0; i < 300; i++) regrown.push(Promise.reject("r" + i));
          regrown[5].catch(noop);
          Bun.gc(true);
          regrown[299].catch(noop);
          const older = Promise.reject("older");
          const newer = Promise.reject("newer");
          older.catch(noop);
          newer.catch(noop);
          await drain();
          result.regrown = { seen, rejectionHandled };

          // The listener for the first rejection handles every odd one after it.
          // Their 'unhandledRejection' has not fired, so they get neither event.
          // b2 is handled after this batch reported it: one 'rejectionHandled'.
          seen = [];
          const batch = [];
          onUnhandled = reason => {
            if (reason === "b0") for (let i = 1; i < 600; i += 2) batch[i].catch(noop);
            if (reason === "b2") Bun.gc(true);
            if (reason === "b4") batch[2].catch(noop);
          };
          for (let i = 0; i < 600; i++) batch.push(Promise.reject("b" + i));
          await drain();
          result.handledByListener = { seen, rejectionHandled };

          // Handled after the report, while other rejections wait in the queue:
          // one 'rejectionHandled' each (b2 already had its own).
          seen = [];
          onUnhandled = noop;
          for (let i = 0; i < 300; i++) Promise.reject("q" + i);
          for (let i = 0; i < 600; i += 2) batch[i].catch(noop);
          await drain();
          result.handledAfterReport = { seen, rejectionHandled };

          console.log(JSON.stringify(result));
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      oneStepLate: {
        seen: Array.from({ length: Math.ceil(1000 / 7) }, (_, i) => i * 7),
        rejectionHandled: 0,
        queuedAlive: Math.ceil(1000 / 7),
      },
      handledAreReleased: true,
      oldestFirst: { seen: ["o49", "o99", "o149", "o199"], rejectionHandled: 0 },
      newestFirst: { seen: ["n0", "n50"], rejectionHandled: 0 },
      few: { seen: ["f1", "f2", "f5"], rejectionHandled: 0 },
      regrown: { seen: Array.from({ length: 299 }, (_, i) => "r" + i).filter(r => r !== "r5"), rejectionHandled: 0 },
      handledByListener: { seen: Array.from({ length: 300 }, (_, i) => "b" + i * 2), rejectionHandled: 1 },
      handledAfterReport: { seen: Array.from({ length: 300 }, (_, i) => "q" + i), rejectionHandled: 300 },
    });
    expect(exitCode).toBe(0);
  });

  it("aborts when the uncaughtException handler throws", async () => {
    const proc = Bun.spawn([bunExe(), join(import.meta.dir, "process-onUncaughtExceptionAbort.js")], {
      stderr: "pipe",
    });
    expect(await proc.exited).toBe(7);
    expect(await proc.stderr.text()).toContain("bar");
  });

  it("aborts when the uncaughtExceptionCaptureCallback throws", async () => {
    const proc = Bun.spawn([bunExe(), join(import.meta.dir, "process-uncaughtExceptionCaptureCallbackAbort.js")], {
      stderr: "pipe",
    });
    expect(await proc.exited).toBe(7);
    expect(await proc.stderr.text()).toContain("bar");
  });
});

it("process.hasUncaughtExceptionCaptureCallback", () => {
  process.setUncaughtExceptionCaptureCallback(null);
  expect(process.hasUncaughtExceptionCaptureCallback()).toBe(false);
  process.setUncaughtExceptionCaptureCallback(() => {});
  expect(process.hasUncaughtExceptionCaptureCallback()).toBe(true);
  process.setUncaughtExceptionCaptureCallback(null);
});

// Each script prints the same under node v26.13.0 with the same flags.
describe.concurrent("process.sourceMapsEnabled", () => {
  async function run(flags, script) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...flags, "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout: stdout.trim(), stderr, exitCode };
  }

  it.each([
    { flags: [], initial: false },
    { flags: ["--enable-source-maps"], initial: true },
  ])("starts as $initial with the flags $flags and follows setSourceMapsEnabled()", async ({ flags, initial }) => {
    const script = `
      const seen = [process.sourceMapsEnabled];
      for (const value of [true, false, true]) {
        seen.push(String(process.setSourceMapsEnabled(value)), process.sourceMapsEnabled);
      }
      console.log(JSON.stringify(seen));
    `;
    expect(await run(flags, script)).toEqual({
      stdout: JSON.stringify([initial, "undefined", true, "undefined", false, "undefined", true]),
      stderr: "",
      exitCode: 0,
    });
  });

  it("is an own getter without a setter", async () => {
    const script = `
      const { get, set, enumerable, configurable } = Object.getOwnPropertyDescriptor(process, "sourceMapsEnabled");
      const assigned = Reflect.set(process, "sourceMapsEnabled", true);
      console.log(
        JSON.stringify({ get: typeof get, set: typeof set, enumerable, configurable, assigned, value: process.sourceMapsEnabled }),
      );
    `;
    expect(await run([], script)).toEqual({
      stdout: JSON.stringify({
        get: "function",
        set: "undefined",
        enumerable: true,
        configurable: true,
        assigned: false,
        value: false,
      }),
      stderr: "",
      exitCode: 0,
    });
  });

  it("setSourceMapsEnabled() refuses what is not a boolean and leaves the switch as it was", async () => {
    const script = `
      const refused = [undefined, null, 1, "false", {}, []].map(value => {
        try {
          process.setSourceMapsEnabled(value);
          return "no error";
        } catch (error) {
          return [error.name, error.code, error.message];
        }
      });
      console.log(JSON.stringify({ refused, enabled: process.sourceMapsEnabled }));
    `;
    const received = [
      "undefined",
      "null",
      "type number (1)",
      "type string ('false')",
      "an instance of Object",
      "an instance of Array",
    ];
    expect(await run(["--enable-source-maps"], script)).toEqual({
      stdout: JSON.stringify({
        refused: received.map(value => [
          "TypeError",
          "ERR_INVALID_ARG_TYPE",
          `The "enabled" argument must be of type boolean. Received ${value}`,
        ]),
        enabled: true,
      }),
      stderr: "",
      exitCode: 0,
    });
  });
});

// Attaching a handler to a rejected promise used to search the rejections that
// were not reported yet one by one (and shift the ones behind the hit), so
// handling N of them cost O(N^2). Not concurrent: these measure time.
describe("handling N rejected promises is O(N)", () => {
  const N = 100_000;
  // Measured for N = 100,000 (oldest first / from the listener):
  //   before: release 23,900 / 4,600 ms, debug+ASAN ~55,000 / ~85,000 ms
  //   after:  release 7 / 6 ms, debug+ASAN 350 / 240 ms
  const limit = isDebug || isASAN ? 5_000 : 1_000;
  // A machine too slow for `limit` still passes if the calls stay within 20x of
  // `baseline`: the same calls again, on promises that are handled by then, so
  // none of them reaches the rejection tracker. Measured ms / baseline: 0.4 to
  // 1.2 after, 190 and up before.
  const expectLinear = ({ ms, baseline }) => expect(ms).toBeLessThan(Math.max(limit, 20 * baseline));
  // A debug build needs about 2 s to start and make the promises, too close to
  // the 5 s default. The spawn timeout turns a quadratic run into a failure.
  const timeout = 30_000;

  async function run(script) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: {
        ...bunEnv,
        // The ASAN lane sets these. They slow every promise call several times over.
        BUN_JSC_validateExceptionChecks: undefined,
        BUN_JSC_dumpSimulatedThrows: undefined,
      },
      stdout: "pipe",
      stderr: "pipe",
      timeout: 20_000,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode, signalCode: proc.signalCode }).toEqual({ stderr: "", exitCode: 0, signalCode: null });
    return JSON.parse(stdout);
  }

  it(
    "while they wait to be reported, oldest first (the order Promise.allSettled attaches handlers)",
    async () => {
      const { ms, baseline, ...events } = await run(`
      const noop = () => {};
      const events = { unhandledRejection: 0, rejectionHandled: 0 };
      process.on("unhandledRejection", () => events.unhandledRejection++);
      process.on("rejectionHandled", () => events.rejectionHandled++);
      const promises = [];
      for (let i = 0; i < ${N}; i++) promises.push(Promise.reject(i));
      let start = performance.now();
      for (const promise of promises) promise.catch(noop);
      const ms = performance.now() - start;
      start = performance.now();
      for (const promise of promises) promise.catch(noop);
      const baseline = performance.now() - start;
      for (let i = 0; i < 3; i++) await new Promise(r => setImmediate(r));
      console.log(JSON.stringify({ ms, baseline, ...events }));
    `);
      expect(events).toEqual({ unhandledRejection: 0, rejectionHandled: 0 });
      expectLinear({ ms, baseline });
    },
    timeout,
  );

  it(
    "while they wait to be reported, in no particular order",
    async () => {
      const { ms, baseline, ...events } = await run(`
      const noop = () => {};
      const events = { unhandledRejection: 0, rejectionHandled: 0 };
      process.on("unhandledRejection", () => events.unhandledRejection++);
      process.on("rejectionHandled", () => events.rejectionHandled++);
      const promises = [];
      for (let i = 0; i < ${N}; i++) promises.push(Promise.reject(i));
      // 7919 is coprime to N: every promise once, none next to the one before.
      let start = performance.now();
      for (let i = 0; i < ${N}; i++) promises[(i * 7919) % ${N}].catch(noop);
      const ms = performance.now() - start;
      start = performance.now();
      for (let i = 0; i < ${N}; i++) promises[(i * 7919) % ${N}].catch(noop);
      const baseline = performance.now() - start;
      for (let i = 0; i < 3; i++) await new Promise(r => setImmediate(r));
      console.log(JSON.stringify({ ms, baseline, ...events }));
    `);
      expect(events).toEqual({ unhandledRejection: 0, rejectionHandled: 0 });
      expectLinear({ ms, baseline });
    },
    timeout,
  );

  // Nanoseconds per promise must not depend on how many are rejected in one turn.
  // Measured, release: batches of 17 / 64 / 300 take 69 / 64 / 64 (before: 85 / 83 / 93).
  // The allSettled loop takes 297 / 292 at N = 100 / 1,000 (before: 310 / 2,017).
  const perPromise = `
    const noop = () => {};
    const total = ${isDebug || isASAN ? 6_000 : 240_000};
    async function bestOf3(round) {
      let best = Infinity;
      for (let i = 0; i < 3; i++) {
        const start = performance.now();
        await round();
        best = Math.min(best, performance.now() - start);
      }
      return (best * 1e6) / total;
    }
  `;

  it(
    "in batches of 17 to 300, oldest first",
    async () => {
      const ns = await run(`
      ${perPromise}
      const ns = {};
      for (const size of [17, 64, 300]) {
        ns[size] = await bestOf3(async () => {
          for (let done = 0; done < total; done += size) {
            const batch = [];
            for (let i = 0; i < size; i++) batch.push(Promise.reject(i));
            for (const promise of batch) promise.catch(noop);
            await 0;
          }
        });
      }
      console.log(JSON.stringify(ns));
    `);
      expect(ns[64] / ns[17]).toBeLessThan(3);
      expect(ns[300] / ns[17]).toBeLessThan(3);
    },
    timeout,
  );

  it(
    "in a loop of Promise.allSettled over 100 and over 1,000 calls that throw",
    async () => {
      const ns = await run(`
      ${perPromise}
      const error = new Error("x");
      async function fails() { throw error; }
      const ns = {};
      for (const size of [100, 1000]) {
        const calls = Array.from({ length: size });
        ns[size] = await bestOf3(async () => {
          for (let done = 0; done < total; done += size) await Promise.allSettled(calls.map(fails));
        });
      }
      console.log(JSON.stringify(ns));
    `);
      expect(ns[1000] / ns[100]).toBeLessThan(3);
    },
    timeout,
  );

  it(
    "while they are being reported, from the 'unhandledRejection' listener",
    async () => {
      const { ms, baseline, ...events } = await run(`
      const noop = () => {};
      const events = { unhandledRejection: 0, rejectionHandled: 0 };
      const promises = [];
      let ms, baseline;
      process.on("unhandledRejection", () => {
        if (++events.unhandledRejection > 1) return;
        // The first report. The other N - 1 promises are in the batch being
        // reported. Newest first was the longest walk of that batch.
        let start = performance.now();
        for (let i = ${N} - 1; i > 0; i--) promises[i].catch(noop);
        ms = performance.now() - start;
        start = performance.now();
        for (let i = ${N} - 1; i > 0; i--) promises[i].catch(noop);
        baseline = performance.now() - start;
      });
      process.on("rejectionHandled", () => events.rejectionHandled++);
      for (let i = 0; i < ${N}; i++) promises.push(Promise.reject(i));
      for (let i = 0; i < 3; i++) await new Promise(r => setImmediate(r));
      console.log(JSON.stringify({ ms, baseline, ...events }));
    `);
      expect(events).toEqual({ unhandledRejection: 1, rejectionHandled: 0 });
      expectLinear({ ms, baseline });
    },
    timeout,
  );
});

it("process.execArgv", async () => {
  const fixtures = [
    ["index.ts --bun -a -b -c", [], ["--bun", "-a", "-b", "-c"]],
    ["--bun index.ts index.ts", ["--bun"], ["index.ts"]],
    ["run -e bruh -b index.ts foo -a -b -c", ["-e", "bruh", "-b"], ["foo", "-a", "-b", "-c"]],
  ];

  for (const [cmd, execArgv, argv] of fixtures) {
    const replacedCmd = cmd.replace("index.ts", Bun.$.escape(join(__dirname, "print-process-execArgv.js")));
    const result = await Bun.$`${bunExe()} ${{ raw: replacedCmd }}`.json();
    expect(result, `bun ${cmd}`).toEqual({ execArgv, argv });
  }
});

describe("process.exitCode", () => {
  it("normal", async () => {
    await runInlineFixture(
      `
      process.on("exit", (code) => console.log("exit", code, process.exitCode));
      process.on("beforeExit", (code) => console.log("beforeExit", code, process.exitCode));
    `,
      "beforeExit 0 undefined\nexit 0 undefined\n",
      0,
    );
  });

  it("setter", async () => {
    await runInlineFixture(
      `
      process.on("exit", (code) => console.log("exit", code, process.exitCode));
      process.on("beforeExit", (code) => console.log("beforeExit", code, process.exitCode));

      process.exitCode = 0;
    `,
      "beforeExit 0 0\nexit 0 0\n",
      0,
    );
  });

  it("setter non-zero", async () => {
    await runInlineFixture(
      `
      process.on("exit", (code) => console.log("exit", code, process.exitCode));
      process.on("beforeExit", (code) => console.log("beforeExit", code, process.exitCode));

      process.exitCode = 3;
    `,
      "beforeExit 3 3\nexit 3 3\n",
      3,
    );
  });

  it("exit", async () => {
    await runInlineFixture(
      `
      process.on("exit", (code) => console.log("exit", code, process.exitCode));
      process.on("beforeExit", (code) => console.log("beforeExit", code, process.exitCode));

      process.exit(0);
    `,
      "exit 0 0\n",
      0,
    );
  });

  it("exit non-zero", async () => {
    await runInlineFixture(
      `
      process.on("exit", (code) => console.log("exit", code, process.exitCode));
      process.on("beforeExit", (code) => console.log("beforeExit", code, process.exitCode));

      process.exit(3);
    `,
      "exit 3 3\n",
      3,
    );
  });

  it("property access on undefined", async () => {
    await runInlineFixture(
      `
      process.on("exit", (code) => console.log("exit", code, process.exitCode));
      process.on("beforeExit", (code) => console.log("beforeExit", code, process.exitCode));

      const x = {};
      x.y.z();
    `,
      "exit 1 1\n",
      1,
    );
  });

  it("thrown Error", async () => {
    await runInlineFixture(
      `
      process.on("exit", (code) => console.log("exit", code, process.exitCode));
      process.on("beforeExit", (code) => console.log("beforeExit", code, process.exitCode));

      throw new Error("oops");
    `,
      "exit 1 1\n",
      1,
    );
  });

  it("unhandled rejected promise", async () => {
    await runInlineFixture(
      `
      process.on("exit", (code) => console.log("exit", code, process.exitCode));
      process.on("beforeExit", (code) => console.log("beforeExit", code, process.exitCode));

      await Promise.reject();
    `,
      "exit 1 1\n",
      1,
    );
  });

  it("exitsOnExitCodeSet", async () => {
    await runInlineFixture(
      `
      const assert = require('assert');
      process.exitCode = 42;
      process.on('exit', (code) => {
        assert.strictEqual(process.exitCode, 42);
        assert.strictEqual(code, 42);
      });
    `,
      "",
      42,
    );
  });

  it("changesCodeViaExit", async () => {
    await runInlineFixture(
      `
      const assert = require('assert');
      process.exitCode = 99;
      process.on('exit', (code) => {
        assert.strictEqual(process.exitCode, 42);
        assert.strictEqual(code, 42);
      });
      process.exit(42);
    `,
      "",
      42,
    );
  });

  it("changesCodeZeroExit", async () => {
    await runInlineFixture(
      `
      const assert = require('assert');
      process.exitCode = 99;
      process.on('exit', (code) => {
        assert.strictEqual(process.exitCode, 0);
        assert.strictEqual(code, 0);
      });
      process.exit(0);
    `,
      "",
      0,
    );
  });

  it("exitWithOneOnUncaught", async () => {
    await runInlineFixture(
      `
      process.exitCode = 99;
      process.on('exit', (code) => {
        // cannot use assert because it will be uncaughtException -> 1 exit code that will render this test useless
        if (code !== 1 || process.exitCode !== 1) {
          console.log('wrong code! expected 1 for uncaughtException');
          process.exit(99);
        }
      });
      throw new Error('ok');
    `,
      "",
      1,
    );
  });

  it("changeCodeInsideExit", async () => {
    await runInlineFixture(
      `
      const assert = require('assert');
      process.exitCode = 95;
      process.on('exit', (code) => {
        assert.strictEqual(process.exitCode, 95);
        assert.strictEqual(code, 95);
        process.exitCode = 99;
      });
    `,
      "",
      99,
    );
  });

  it("zeroExitWithUncaughtHandler", async () => {
    await runInlineFixture(
      `
      process.on('exit', (code) => {
        if (code !== 0) {
          console.log('wrong code! expected 0; got', code);
          process.exit(99);
        }
        if (process.exitCode !== undefined) {
          console.log('wrong exitCode! expected undefined; got', process.exitCode);
          process.exit(99);
        }
      });
      process.on('uncaughtException', () => { });
      throw new Error('ok');
    `,
      "",
      0,
    );
  });

  it("changeCodeInUncaughtHandler", async () => {
    await runInlineFixture(
      `
      process.on('exit', (code) => {
        if (code !== 97) {
          console.log('wrong code! expected 97; got', code);
          process.exit(99);
        }
        if (process.exitCode !== 97) {
          console.log('wrong exitCode! expected 97; got', process.exitCode);
          process.exit(99);
        }
      });
      process.on('uncaughtException', () => {
        process.exitCode = 97;
      });
      throw new Error('ok');
    `,
      "",
      97,
    );
  });

  it("changeCodeInExitWithUncaught", async () => {
    await runInlineFixture(
      `
      const assert = require('assert');
      process.on('exit', (code) => {
        assert.strictEqual(process.exitCode, 1);
        assert.strictEqual(code, 1);
        process.exitCode = 98;
      });
      throw new Error('ok');
    `,
      "",
      98,
    );
  });

  it("exitWithZeroInExitWithUncaught", async () => {
    await runInlineFixture(
      `
      const assert = require('assert');
      process.on('exit', (code) => {
        assert.strictEqual(process.exitCode, 1);
        assert.strictEqual(code, 1);
        process.exitCode = 0;
      });
      throw new Error('ok');
    `,
      "",
      0,
    );
  });

  it("exitWithThrowInUncaughtHandler", async () => {
    await runInlineFixture(
      `
      process.on('uncaughtException', () => {
        throw new Error('ok')
      });
      throw new Error('bad');
    `,
      "",
      7,
    );
  });

  it("exitWithUndefinedFatalException", async () => {
    await runInlineFixture(
      `
      process._fatalException = undefined;
      throw new Error('ok');
    `,
      "",
      6,
    );
  });

  it("exitWithDeletedFatalException", async () => {
    await runInlineFixture(
      `
      delete process._fatalException;
      throw new Error('ok');
    `,
      "",
      6,
    );
  });
});

it("process._exiting", () => {
  expect(process._exiting).toBe(false);
});

// node's process.exit() (lib/internal/process/per_thread.js): _exiting is set before
// 'exit' is emitted whether or not anyone listens, and reallyExit — looked up after
// the dispatch — receives process.exitCode as the listeners left it. Overriding
// reallyExit observes both without adding an 'exit' listener of its own.
describe.concurrent("process.exit()", () => {
  const probe = `const { writeSync } = require("node:fs");
    const reallyExit = process.reallyExit;
    process.reallyExit = function (code) {
      writeSync(1, "_exiting=" + process._exiting + " code=" + code + "\\n");
      return reallyExit.call(process, code);
    };`;

  it("sets _exiting with no 'exit' listeners (main thread)", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", probe + "process.exit(0);"],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "_exiting=true code=0\n", stderr: "", exitCode: 0 });
  });

  it("sets _exiting with no user 'exit' listeners (worker thread)", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const { Worker } = require("node:worker_threads");
         new Worker(${JSON.stringify(probe + "process.exit(0);")}, { eval: true }).on("exit", c => console.log("exit " + c));`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "_exiting=true code=0\nexit 0\n", stderr: "", exitCode: 0 });
  });

  it("exits with the exitCode an 'exit' listener assigns", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        probe +
          `process.on("exit", code => { writeSync(1, "listener code=" + code + "\\n"); process.exitCode = 42; });
           process.exit(7);`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "listener code=7\n_exiting=true code=42\n",
      stderr: "",
      exitCode: 42,
    });
  });

  it("throws a TypeError with a message when process.reallyExit is not callable", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const results = [];
         for (const value of ["str", undefined, {}]) {
           process.reallyExit = value;
           try {
             process.exit(0);
             results.push("did not throw");
           } catch (e) {
             results.push({ isTypeError: e instanceof TypeError, message: e.message });
           }
         }
         console.log(JSON.stringify(results));`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const expected = { isTypeError: true, message: "process.reallyExit is not a function" };
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: JSON.stringify([expected, expected, expected]) + "\n",
      stderr: "",
      exitCode: 0,
    });
  });

  it("calls process.reallyExit as a method of process", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const reallyExit = process.reallyExit;
         process.reallyExit = function (code) {
           require("node:fs").writeSync(1, "this is process: " + (this === process) + "\\n");
           return reallyExit.call(process, code);
         };
         process.exit(3);`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "this is process: true\n", stderr: "", exitCode: 3 });
  });
});

it("process.memoryUsage.arrayBuffers", () => {
  const initial = process.memoryUsage().arrayBuffers;
  const array = new ArrayBuffer(1024 * 1024 * 16);
  array.buffer;
  expect(process.memoryUsage().arrayBuffers).toBeGreaterThanOrEqual(initial + 16 * 1024 * 1024);
});

it("should handle user assigned `default` properties", async () => {
  process.default = 1;
  process.hello = 2;
  const { promise, resolve } = Promise.withResolvers();
  import("node:process").then(processModule => {
    expect(processModule.default).toBe(process);
    expect(processModule.default.default).toBe(1);
    expect(processModule.hello).toBe(2);
    expect(processModule.default.hello).toBe(2);
    resolve();
  });

  await promise;
});

it.each(["stdin", "stdout", "stderr"])("%s stream accessor should handle exceptions without crashing", async stream => {
  await runInlineFixture(
    /* js */ `
      const old = process;
      process = null;
      try {
        old.${stream};
      } catch {}
      if (typeof old.${stream} !== "undefined") {
        console.log("wrong");
      }
    `,
    "",
    1,
  );
});

it("process.versions", () => {
  expect(process.versions.node).toEqual("26.12.1");
  expect(process.versions.v8).toEqual("14.6.202.34-node.40");
  expect(process.versions.napi).toEqual("10");
  expect(process.versions.modules).toEqual("147");
});

// On Windows, env var names are case-insensitive. The proxy-related vars
// (HTTP_PROXY/HTTPS_PROXY/NO_PROXY) get a CustomAccessor at their canonical
// uppercase name; that accessor must stay enumerable when the OS env block
// carries a non-canonical casing (e.g. `Http_Proxy`), or the var is silently
// dropped from {...process.env}. The spread preserves the *original* key case
// from the OS env block (JS objects are case-sensitive), so consumers must
// scan case-insensitively — but the var must at least survive enumeration.
it.skipIf(!isWindows)("proxy env vars survive process.env enumeration regardless of OS env-block casing", () => {
  const variants = ["Http_Proxy", "HTTP_proxy", "http_Proxy", "HTTPS_Proxy", "No_Proxy"];
  for (const variant of variants) {
    const canonical = variant.toUpperCase();
    // Drop pre-existing forms of this proxy var from bunEnv so the test
    // exercises only the explicitly-set non-canonical casing.
    const env = { ...bunEnv, [variant]: "http://proxy.example" };
    for (const k of Object.keys(env)) {
      if (k !== variant && k.toUpperCase() === canonical) delete env[k];
    }
    const child = spawnSync({
      cmd: [
        bunExe(),
        "-e",
        `const o = {...process.env};
         const found = Object.keys(o).find(k => k.toUpperCase() === ${JSON.stringify(canonical)});
         console.log(JSON.stringify({direct: process.env.${canonical}, enumerated: found ? o[found] : undefined}));`,
      ],
      env,
    });
    const { direct, enumerated } = JSON.parse(child.stdout.toString().trim());
    expect(direct).toBe("http://proxy.example");
    expect(enumerated).toBe("http://proxy.example");
  }
});

// `process.env.HTTP_PROXY = "..."` (a runtime assignment of a proxy var that
// was NOT in the OS env at startup) must make the var enumerable so it
// survives `{...process.env}` / `Bun.spawn({env: process.env})`. The proxy
// vars are lazily added as `DontEnum` CustomAccessors when not in the OS env
// block; the setter must clear `DontEnum` on first assignment, like the
// regular env-var setter does.
it("proxy env vars assigned at runtime propagate to spawned children via {...process.env}", () => {
  const cmd = [
    bunExe(),
    "-e",
    `process.env.HTTP_PROXY = "http://x:8080";
     process.env.HTTPS_PROXY = "http://y:8080";
     process.env.NO_PROXY = "z";
     const p = Bun.spawnSync({
       cmd: [process.execPath, "-e", "console.log(JSON.stringify({HTTP_PROXY: process.env.HTTP_PROXY, HTTPS_PROXY: process.env.HTTPS_PROXY, NO_PROXY: process.env.NO_PROXY}))"],
       env: { ...process.env },
     });
     process.stdout.write(p.stdout.toString());`,
  ];
  // Ensure none of the proxy vars are pre-set in the parent's env so the
  // test exercises the not-in-OS-env-at-startup → assigned-at-runtime path.
  const env = { ...bunEnv };
  for (const k of Object.keys(env)) {
    if (/^(https?|no)_proxy$/i.test(k)) delete env[k];
  }
  const child = spawnSync({ cmd, env });
  const got = JSON.parse(child.stdout.toString().trim());
  expect(got).toEqual({ HTTP_PROXY: "http://x:8080", HTTPS_PROXY: "http://y:8080", NO_PROXY: "z" });
});

// DEP0111/DEP0119 latch once per thread, like node's per-Environment
// deprecate() closures: a worker warns again even after the main thread did.
it("process.binding deprecation warnings latch per thread, not per process", () => {
  using dir = tempDir("binding-deprecation-latch", {
    "main.js": `const { Worker } = require("worker_threads");
let count = 0;
process.on("warning", w => { if (w.code === "DEP0119") count++; });
process.binding("uv").errname(-2);
process.binding("uv").errname(-2); // second call must not warn again
const w = new Worker(require("path").join(__dirname, "worker.js"));
w.on("message", m => console.log(m));
w.on("exit", () => console.log("main-warned:" + count));`,
    "worker.js": `const { parentPort } = require("worker_threads");
let warned = 0;
process.on("warning", x => { if (x.code === "DEP0119") warned++; });
process.binding("uv").errname(-2);
process.binding("uv").errname(-2); // the worker-local latch must hold too
setImmediate(() => parentPort.postMessage("worker-warned:" + warned));`,
  });
  const child = spawnSync({
    cmd: [bunExe(), "--pending-deprecation", "main.js"],
    env: bunEnv,
    cwd: String(dir),
  });
  const out = child.stdout.toString();
  expect(out).toContain("worker-warned:1");
  expect(out).toContain("main-warned:1");
  expect(child.exitCode).toBe(0);
});

it("delete process.env.TZ invalidates existing Date instances", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const d = new Date("2024-01-15T12:00:00Z");
       process.env.TZ = "America/New_York";
       const ny = d.getHours();
       delete process.env.TZ;
       const afterDelete = d.getHours();
       const has = "TZ" in process.env;
       // set-after-delete must still fire the timezone side effect: Node's
       // RealEnvStore::Set name-matches TZ on every write, not via a
       // once-installed accessor.
       process.env.TZ = "America/New_York";
       const afterReSet = d.getHours();
       console.log(JSON.stringify({ ny, afterDelete, has, afterReSet }));`,
    ],
    env: { ...bunEnv, TZ: "UTC" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // NY is UTC-5 in January; after delete the override is cleared so getHours
  // reverts to the UTC start value (12) and the property is gone.
  expect({ ...JSON.parse(stdout), exitCode }).toEqual({
    ny: 7,
    afterDelete: 12,
    has: false,
    afterReSet: 7,
    exitCode: 0,
  });
});

it("process.traceDeprecation set at runtime prints a stack", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `process.traceDeprecation = true;
       process.emitWarning("hi", "DeprecationWarning");`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toMatch(/DeprecationWarning: hi\n\s+at /);
  expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 0 });
});

it("--trace-deprecation seeds process.traceDeprecation", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--trace-deprecation", "-e", `console.log(process.traceDeprecation === true)`],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.trim()).toBe("true");
  expect(exitCode).toBe(0);
});

// Node seeds these via addReadOnlyProcessAlias (writable:false, configurable
// and enumerable:true), so a later assignment is silently ignored in sloppy
// mode. Verified against node v26.3.0.
it.each([
  ["--no-deprecation", "noDeprecation"],
  ["--throw-deprecation", "throwDeprecation"],
  ["--trace-deprecation", "traceDeprecation"],
  ["--trace-warnings", "traceProcessWarnings"],
  ["--pending-deprecation", "pendingDeprecation"],
  ["--no-warnings", "noProcessWarnings"],
])("%s seeds process.%s as a read-only alias", async (flag, prop) => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      flag,
      "-e",
      // -e is ESM, so the rejected write throws TypeError rather than no-opping
      // as it would in sloppy CJS; either way the seeded value must survive.
      `const k = ${JSON.stringify(prop)};
       const d = Object.getOwnPropertyDescriptor(process, k);
       let threw = false;
       try { process[k] = false; } catch { threw = true; }
       console.log(JSON.stringify({ d, afterWrite: process[k], threw }));`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(JSON.parse(stdout.trim())).toEqual({
    d: { value: true, writable: false, enumerable: true, configurable: true },
    afterWrite: true,
    threw: true,
  });
  expect(exitCode).toBe(0);
});

it("removeAllListeners('warning') silences the default print", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `process.emitWarning("first");
       process.nextTick(() => {
         process.removeAllListeners("warning");
         process.emitWarning("second");
       });`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toMatch(/Warning: first/);
  expect(stderr).not.toMatch(/Warning: second/);
  expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 0 });
});

// Node registers onWarning at bootstrap (pre_execution.js setupWarningHandler),
// so it is already in the listener list before user code runs. Verified against
// node v24.18.0: every script below prints the same thing there.
describe("default 'warning' listener is registered at startup", () => {
  const env = { ...bunEnv, NODE_NO_WARNINGS: undefined };

  async function run(cmd, extraEnv) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...cmd],
      env: extraEnv ? { ...env, ...extraEnv } : env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  it.concurrent("removeAllListeners('warning') before the first warning silences the print", async () => {
    expect(await run(["-e", `process.removeAllListeners("warning"); process.emitWarning("hidden");`])).toEqual({
      stdout: "",
      stderr: "",
      exitCode: 0,
    });
  });

  it.concurrent("the name, the code and the detail of a warning are enumerable", async () => {
    expect(
      await run([
        "--no-warnings",
        "-e",
        `process.on("warning", warning => console.log(JSON.stringify(warning)));
         process.emitWarning("message", { type: "A", code: "B", detail: "c" });`,
      ]),
    ).toEqual({ stdout: `{"name":"A","code":"B","detail":"c"}\n`, stderr: "", exitCode: 0 });
  });

  it.concurrent("a user listener installed after removeAllListeners is the only consumer", async () => {
    expect(
      await run([
        "-e",
        `process.removeAllListeners("warning");
         process.on("warning", w => console.log("user:" + w.name + ":" + w.message));
         process.emitWarning("hidden");`,
      ]),
    ).toEqual({ stdout: "user:Warning:hidden\n", stderr: "", exitCode: 0 });
  });

  it.concurrent("is observable via listenerCount/listeners and removable by reference", async () => {
    expect(
      await run([
        "-e",
        `const [onWarning, ...rest] = process.listeners("warning");
         console.log(JSON.stringify({ count: process.listenerCount("warning"), name: onWarning.name, rest: rest.length }));
         process.removeListener("warning", onWarning);
         console.log(process.listenerCount("warning"));
         process.emitWarning("hidden");`,
      ]),
    ).toEqual({ stdout: `{"count":1,"name":"onWarning","rest":0}\n0\n`, stderr: "", exitCode: 0 });
  });

  it.concurrent("prints before a user listener added later runs", async () => {
    const { stdout, stderr, exitCode } = await run([
      "-e",
      `process.on("warning", () => process.stderr.write("user-listener\\n"));
       process.emitWarning("shown");`,
    ]);
    expect(stderr).toMatch(
      /^\(node:\d+\) Warning: shown\n\(Use `.*--trace-warnings \.\.\.` to show where the warning was created\)\nuser-listener\n$/,
    );
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 0 });
  });

  it.concurrent("the first warning names the program without .exe", async () => {
    const { stderr, exitCode } = await run(["-e", `process.argv0 = "/a/tool.exe"; process.emitWarning("made up");`]);
    expect(stderr).toContain("(Use `tool --trace-warnings");
    expect(exitCode).toBe(0);
  });

  it.concurrent("the first warning does not call a replaced path.basename", async () => {
    const { stdout, exitCode } = await run([
      "-e",
      `const path = require("node:path");
       const original = path.basename;
       let calls = 0;
       path.basename = function (...args) {
         calls++;
         return original.apply(this, args);
       };
       process.emitWarning("made up");
       setImmediate(() => console.log(calls));`,
    ]);
    expect({ stdout, exitCode }).toEqual({ stdout: "0\n", exitCode: 0 });
  });

  it.concurrent("the first warning passes an argv0 that is not a string to path.basename", async () => {
    const { stderr, exitCode } = await run([
      "-e",
      `const path = require("node:path");
       path.basename = function (name) {
         return this === path && name === 5 ? "REPLACED" : "WRONG";
       };
       process.argv0 = 5;
       process.emitWarning("made up");`,
    ]);
    expect(stderr).toMatch(/^\(node:\d+\) Warning: made up\n\(Use `REPLACED --trace-warnings/);
    expect(exitCode).toBe(0);
  });

  it.concurrent.each(["5", 'new String("/a/b")'])("the first warning is printed if argv0 is %s", async argv0 => {
    const { stderr, exitCode } = await run(["-e", `process.argv0 = ${argv0}; process.emitWarning("made up");`]);
    expect(stderr).toMatch(/^\(node:\d+\) Warning: made up\n\(Use `node --trace-warnings/);
    expect(exitCode).toBe(0);
  });

  it.concurrent("a bare process.emit('warning') with no prior emitWarning() still prints", async () => {
    const { stdout, stderr, exitCode } = await run(["-e", `process.emit("warning", new Error("bare"));`]);
    expect(stderr).toMatch(/^\(node:\d+\) Error: bare\n\(Use `.*--trace-warnings/);
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 0 });
  });

  it.concurrent.each([
    ["--no-warnings", ["--no-warnings"], undefined],
    ["NODE_NO_WARNINGS=1", [], { NODE_NO_WARNINGS: "1" }],
  ])("%s registers no default listener but user listeners still fire", async (_, flags, extraEnv) => {
    expect(
      await run(
        [
          ...flags,
          "-e",
          `console.log(process.listenerCount("warning"));
           process.on("warning", w => console.log("user:" + w.message));
           process.emitWarning("quiet");`,
        ],
        extraEnv,
      ),
    ).toEqual({ stdout: "0\nuser:quiet\n", stderr: "", exitCode: 0 });
  });

  it.concurrent("each worker_threads Worker gets its own default listener", async () => {
    const worker = `const { parentPort } = require("node:worker_threads");
       const before = process.listenerCount("warning");
       process.removeAllListeners("warning");
       process.emitWarning("hidden-in-worker");
       setImmediate(() => parentPort.postMessage(before + ":" + process.listenerCount("warning")));`;
    expect(
      await run([
        "-e",
        `const { Worker } = require("node:worker_threads");
         new Worker(${JSON.stringify(worker)}, { eval: true }).on("message", m => console.log(m));`,
      ]),
    ).toEqual({ stdout: "1:0\n", stderr: "", exitCode: 0 });
  });
});

it("--disable-warning suppresses print but not user 'warning' listeners", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "--disable-warning=TESTCODE",
      "-e",
      `process.on("warning", w => console.log("listener:" + w.code));
       process.emitWarning("hi", { code: "TESTCODE" });`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.trim()).toBe("listener:TESTCODE");
  expect(stderr).not.toMatch(/TESTCODE/);
  expect(exitCode).toBe(0);
});

// Bun analog of the upstream test-process-warnings.mjs NODE_OPTIONS case, which
// is skipped via process.config.variables.node_without_node_options because Bun
// reads BUN_OPTIONS instead of NODE_OPTIONS.
it.each(["main thread", "worker"])("--disable-warning is honored via BUN_OPTIONS (%s)", async where => {
  const body = `process.emitWarning("one", { type: "DeprecationWarning", code: "DEP1" });
     process.emitWarning("two", { type: "DeprecationWarning", code: "DEP2" });`;
  const src =
    where === "worker" ? `new (require("node:worker_threads").Worker)(${JSON.stringify(body)}, { eval: true });` : body;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", src],
    env: { ...bunEnv, BUN_OPTIONS: "--disable-warning=DEP2" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toMatch(/\[DEP1\] DeprecationWarning: one/);
  expect(stderr).not.toMatch(/DEP2/);
  expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 0 });
});

it("_rawDebug never throws when fd 2 is closed", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `require("node:fs").closeSync(2);
       process._rawDebug("x");
       console.log("ok");`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.trim()).toBe("ok");
  expect(exitCode).toBe(0);
});

it.skipIf(isWindows || isRoot)("process.initgroups passes an unknown string user straight to initgroups(3)", () => {
  // Node hands string users to initgroups(3) as-is (no getpwnam pre-resolve),
  // so as non-root we see the syscall's EPERM, not ERR_UNKNOWN_CREDENTIAL.
  let err;
  try {
    process.initgroups("zz_no_user_zz", 0);
  } catch (e) {
    err = e;
  }
  expect(err?.code).toBe("EPERM");
  expect(err?.syscall).toBe("initgroups");
});

it.skipIf(isWindows)("process.initgroups pre-resolves a numeric uid through passwd", () => {
  // Numeric users go through getpwuid_r first, so an unknown uid surfaces
  // ERR_UNKNOWN_CREDENTIAL before the privileged initgroups(3) call — runs
  // fine as non-root.
  let err;
  try {
    process.initgroups(0x7ffffffe, 0);
  } catch (e) {
    err = e;
  }
  expect(err?.code).toBe("ERR_UNKNOWN_CREDENTIAL");
  expect(err?.message).toContain("User identifier does not exist: 2147483646");
});

it("process.finalization.register does not validate that fn is a function", async () => {
  // Node only validates the ref (obj); a non-callable fn is stored and only
  // fails at exit time. Run in a subprocess so registration doesn't leak into
  // this process's exit path.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const obj = {};
       let threw = false;
       try { process.finalization.register(obj, 123); } catch { threw = true; }
       console.log(JSON.stringify({ threw }));
       process.finalization.unregister(obj);`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ out: stdout.trim(), exitCode }).toEqual({ out: '{"threw":false}', exitCode: 0 });
});

it("process.finalization exit listener is appended, not prepended", async () => {
  // Node's install() uses process.on: a user exit listener added before the
  // first register() fires before the finalization callback.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      // register() holds the target only weakly, so anchor it on globalThis:
      // an unreferenced literal can be collected before `exit` fires, which
      // drops the finalization callback and fakes an ordering regression.
      `const order = [];
       globalThis.__target = {};
       process.on("exit", () => order.push("user"));
       process.finalization.register(globalThis.__target, () => order.push("finalization"));
       process.on("exit", () => console.log(JSON.stringify(order)));`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
    stdout: '["user","finalization"]',
    stderr: "",
    exitCode: 0,
  });
});

it.each([false, true])("emitWarning does not read .stack unless tracing (--trace-warnings=%p)", async trace => {
  // Reading .stack materializes the lazy trace and can run user
  // Error.prepareStackTrace; Node's onWarning short-circuits
  // `if (trace && warning.stack)`.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      ...(trace ? ["--trace-warnings"] : []),
      "-e",
      `let hits = 0;
       const err = new Error("hello");
       err.name = "Warning";
       Object.defineProperty(err, "stack", { get() { hits++; return "Warning: hello\\n    at fake"; } });
       process.on("warning", () => process.nextTick(() => console.log("hits:" + hits)));
       process.emitWarning(err);`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.trim()).toBe(trace ? "hits:2" : "hits:0");
  if (trace) expect(stderr).toContain("at fake");
  expect(exitCode).toBe(0);
});

it("process.throwDeprecation is per-Worker, not process-global", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const { Worker } = require("node:worker_threads");
       const w = new Worker(
         'process.throwDeprecation = true; require("node:worker_threads").parentPort.postMessage("set");',
         { eval: true },
       );
       await new Promise((res, rej) => { w.on("message", res); w.on("error", rej); });
       await w.terminate();
       // Main-thread emit should still print, not throw.
       let uncaught = false;
       process.on("uncaughtException", () => { uncaught = true; });
       process.emitWarning("hi", "DeprecationWarning");
       await new Promise(r => setImmediate(() => setImmediate(r)));
       console.log(JSON.stringify({ uncaught, throwDep: process.throwDeprecation }));`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.trim()).toBe('{"uncaught":false}');
  expect(stderr).toContain("DeprecationWarning: hi");
  expect(exitCode).toBe(0);
});

describe("NODE_NO_WARNINGS", () => {
  // Node suppresses only on the exact string "1" (test-env-var-no-warnings.js).
  // Bun's generic boolean env parse used to accept "true", "01", etc.
  async function warn(value) {
    const env = { ...bunEnv };
    delete env.NODE_NO_WARNINGS;
    if (value !== undefined) env.NODE_NO_WARNINGS = value;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", 'process.emitWarning("foo")'],
      env,
      stderr: "pipe",
      stdout: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    void stdout;
    expect(exitCode).toBe(0);
    return stderr;
  }

  it.concurrent.each(["true", "0", "01", "2", "foo", undefined])(
    'does not suppress warnings for NODE_NO_WARNINGS="%s"',
    async value => {
      expect(await warn(value)).toMatch(/Warning: foo/);
    },
  );

  it.concurrent('suppresses warnings for NODE_NO_WARNINGS="1"', async () => {
    expect(await warn("1")).not.toMatch(/Warning: foo/);
  });
});

it("a fatal uncaught exception exits before already-queued work runs", async () => {
  using dir = tempDir("fatal-uncaught-order", {
    "fatal.js": `
      const fs = require("fs");
      fs.stat(".", () => console.log("IO-CALLBACK-RAN"));
      process.on("exit", (code) => console.log("EXIT-HANDLER code=" + code));
      process.on("beforeExit", () => console.log("BEFORE-EXIT-RAN"));
      setImmediate(() => console.log("IMMEDIATE-RAN"));
      setTimeout(() => console.log("TIMER-RAN"), 0);
      process.nextTick(() => { throw new Error("fatal"); });
      process.nextTick(() => console.log("LATER-TICK-RAN"));
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "fatal.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.trim()).toBe("EXIT-HANDLER code=1");
  expect(stderr).toContain("fatal");
  expect(exitCode).toBe(1);
});

it("a handled uncaughtException keeps the event loop running", async () => {
  using dir = tempDir("handled-uncaught-order", {
    "handled.js": `
      const fs = require("fs");
      process.on("uncaughtException", (e) => console.log("HANDLED:" + e.message));
      fs.stat(".", () => console.log("IO-CALLBACK-RAN"));
      setTimeout(() => console.log("TIMER-RAN"), 0);
      process.nextTick(() => { throw new Error("caught-me"); });
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "handled.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const lines = stdout.trim().split(/\r?\n/).sort();
  expect(lines).toEqual(["HANDLED:caught-me", "IO-CALLBACK-RAN", "TIMER-RAN"]);
  expect(exitCode).toBe(0);
});

// node ends the process at the report of an uncaught error that nothing takes:
// only 'exit' listeners run after it, and the status is 1. boom() queues work
// and then throws. The queued timer ends the process with status 3, so a build
// that goes on after the report fails here and does not wait for the interval
// or the pending top-level await.
describe("a native callback that throws with no 'uncaughtException' listener ends the process at the throw", () => {
  const prelude = file => `
    ${file.endsWith(".mjs") ? `import crypto from "node:crypto";` : `const crypto = require("node:crypto");`}
    process.on("exit", code => console.log("exit", code, process.exitCode));
    function boom(label) {
      process.nextTick(() => console.log("TICK"));
      setImmediate(() => console.log("IMMEDIATE"));
      setTimeout(() => {
        console.log("TIMER");
        process.exit(3);
      }, 0);
      throw new Error(label);
    }
    setInterval(() => {}, 1e9);
  `;
  it.concurrent.each([
    {
      name: "under a pending top-level await",
      file: "index.mjs",
      body: `
        crypto.randomBytes(8, () => boom("boom-pending-await"));
        await new Promise(() => {});
      `,
      stdout: "exit 1 1\n",
      stderr: "boom-pending-await",
    },
    {
      name: "after the listener that took an earlier error removed itself",
      file: "index.cjs",
      body: `
        process.on("uncaughtException", function listener(error) {
          console.log("listener", error.message);
          process.off("uncaughtException", listener);
          crypto.randomBytes(8, () => boom("boom-second"));
        });
        crypto.randomBytes(8, () => {
          throw new Error("first");
        });
      `,
      stdout: "listener first\nexit 1 1\n",
      stderr: "boom-second",
    },
    {
      name: "with status 1 when process.exitCode was set before",
      file: "index.cjs",
      body: `
        process.exitCode = 42;
        crypto.randomBytes(8, () => boom("boom-exit-code"));
      `,
      stdout: "exit 1 1\n",
      stderr: "boom-exit-code",
    },
  ])("$name", async ({ file, body, stdout: expected, stderr: message }) => {
    using dir = tempDir("uncaught-ends-at-the-throw", { [file]: prelude(file) + body });
    await using proc = Bun.spawn({
      cmd: [bunExe(), file],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: expected,
      stderr: expect.stringContaining(message),
      exitCode: 1,
    });
  });
});

// The handlers of Bun.serve websockets and of Bun.listen print an uncaught
// error and go on. The run did not end on that error: when the loop is empty
// later, 'beforeExit' fires as on any other run. The status stays 1.
describe("'beforeExit' fires after an uncaught error that the run went on after", () => {
  it.concurrent.each([
    {
      name: "a Bun.serve websocket message handler",
      message: "ws-boom",
      source: `
        const server = Bun.serve({
          port: 0,
          fetch(req, server) {
            if (server.upgrade(req)) return;
            return new Response("not a websocket");
          },
          websocket: {
            message(ws, message) {
              if (message === "boom") throw new Error("ws-boom");
              ws.send("echo:" + message);
            },
          },
        });
        const url = "ws://127.0.0.1:" + server.port;
        const first = new WebSocket(url);
        first.onopen = () => {
          first.send("boom");
          first.send("first");
        };
        first.onmessage = () => {
          const second = new WebSocket(url);
          second.onopen = () => second.send("second");
          second.onmessage = event => {
            console.log("served", event.data);
            first.close();
            second.close();
            server.stop(true);
          };
        };
      `,
      stdout: "served echo:second\nbeforeExit 1\nexit 1\n",
    },
    {
      name: "a Bun.listen data handler",
      message: "listen-boom",
      source: `
        let served = 0;
        const server = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: {
            data(socket, chunk) {
              socket.end("echo:" + chunk);
              if (++served === 2) server.stop(true);
              throw new Error("listen-boom");
            },
          },
        });
        function client(message, then) {
          Bun.connect({
            hostname: "127.0.0.1",
            port: server.port,
            socket: {
              open(socket) {
                socket.write(message);
              },
              data(socket, chunk) {
                console.log("served", String(chunk));
              },
              close() {
                then?.();
              },
            },
          });
        }
        client("first", () => client("second"));
      `,
      stdout: "served echo:first\nserved echo:second\nbeforeExit 1\nexit 1\n",
    },
  ])("$name", async ({ source, message, stdout: expected }) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `process.on("beforeExit", code => console.log("beforeExit", code));
         process.on("exit", code => console.log("exit", code));
         ${source}`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: expected,
      stderr: expect.stringContaining(message),
      exitCode: 1,
    });
  });
});

it("a throwing Bun.listen data handler with no error: handler keeps the server alive", async () => {
  using dir = tempDir("bun-listen-handler-throw", {
    "server.js": `
      let hits = 0;
      const server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: {
          open() {},
          data(socket) {
            socket.end();
            console.log("DATA-HANDLER-RAN:" + ++hits);
            if (hits === 2) server.stop(true);
            throw new Error("handler-boom");
          },
        },
      });
      for (let i = 0; i < 2; i++) {
        Bun.connect({
          hostname: "127.0.0.1",
          port: server.port,
          socket: { open(s) { s.write("x"); }, data() {}, close() {} },
        });
      }
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "server.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.trim().split(/\r?\n/)).toEqual(["DATA-HANDLER-RAN:1", "DATA-HANDLER-RAN:2"]);
  expect(stderr).toContain("handler-boom");
  expect(exitCode).toBe(1);
});

it("a Bun.listen error: handler that itself throws keeps the server alive", async () => {
  using dir = tempDir("bun-listen-error-handler-throw", {
    "server.js": `
      let hits = 0;
      const server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: {
          open() {},
          data(socket) {
            socket.end();
            console.log("DATA-HANDLER-RAN:" + ++hits);
            if (hits === 2) server.stop(true);
            throw new Error("from-data");
          },
          error() { throw new Error("from-error-handler"); },
        },
      });
      for (let i = 0; i < 2; i++) {
        Bun.connect({
          hostname: "127.0.0.1",
          port: server.port,
          socket: { open(s) { s.write("x"); }, data() {}, close() {} },
        });
      }
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "server.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.trim().split(/\r?\n/)).toEqual(["DATA-HANDLER-RAN:1", "DATA-HANDLER-RAN:2"]);
  expect(stderr).toContain("from-error-handler");
  expect(exitCode).toBe(1);
});

it("a throwing EventTarget listener lets dispatch complete, then fatal-exits next tick", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `setInterval(() => console.log("TICK"), 5000);
       const ac = new AbortController();
       ac.signal.addEventListener("abort", () => { throw new Error("from-first"); });
       ac.signal.addEventListener("abort", () => console.log("SECOND-LISTENER"));
       ac.abort();
       console.log("AFTER-ABORT");`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.trim().split(/\r?\n/)).toEqual(["SECOND-LISTENER", "AFTER-ABORT"]);
  expect(stdout).not.toContain("TICK");
  expect(stderr).toContain("from-first");
  expect(exitCode).toBe(1);
});

it("a rejecting async EventTarget listener fatal-exits next tick", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `setInterval(() => console.log("TICK"), 5000);
       const t = new EventTarget();
       t.addEventListener("x", async () => { throw new Error("from-async"); });
       t.dispatchEvent(new Event("x"));
       console.log("AFTER-DISPATCH");`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.trim()).toBe("AFTER-DISPATCH");
  expect(stdout).not.toContain("TICK");
  expect(stderr).toContain("from-async");
  expect(exitCode).toBe(1);
});

it.each([undefined, "throw", "strict"])(
  "an unhandled rejection fatal-exits with pending work (--unhandled-rejections=%s)",
  async mode => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        ...(mode ? [`--unhandled-rejections=${mode}`] : []),
        "-e",
        `setInterval(() => console.log("TICK"), 5000); Promise.reject(new Error("rejected"))`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).not.toContain("TICK");
    expect(stderr).toContain("rejected");
    expect(exitCode).toBe(1);
  },
);

// With nothing to take it, the default mode prints an unhandled rejection and
// ends the process. Only 'exit' listeners run after the report. The queued immediate ends the process with status 3,
// so a build that goes on after the report fails here and does not wait for
// the top-level await.
it.each([
  {
    name: "when nothing listens",
    setup: "",
    reason: `new Error("oops")`,
    stderr: expect.stringContaining("error: oops"),
  },
  {
    name: "and prints a reason that is not an error as it is",
    setup: "",
    reason: `{ plain: "object" }`,
    stderr: expect.stringMatching(/^error\n\{\n  plain: "object",\n\}\n\nBun v/),
  },
  {
    name: "under a pending top-level await",
    setup: "",
    reason: `new Error("oops")`,
    tail: `await new Promise(() => {});`,
    stderr: expect.stringContaining("error: oops"),
  },
])("a default-mode unhandled rejection ends the process $name", async ({ setup, reason, tail, stderr: errors }) => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `${setup}
       process.on("exit", code => console.log("exit", code, process.exitCode));
       setImmediate(() => {
         console.log("immediate");
         process.exit(3);
       });
       Promise.reject(${reason});
       ${tail ?? ""}`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "exit 1 1\n", stderr: errors, exitCode: 1 });
});

// expect() from bun:test also works in a script. toThrow() reads the rejection
// of an async function itself, so that rejection is not an uncaught error.
it("expect(fn).toThrow() in a script reads the rejection of an async function", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `import { expect } from "bun:test";
       expect(async () => { throw new Error("captured"); }).toThrow("captured");
       console.log("after");`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "after\n", stderr: "", exitCode: 0 });
});

it("a throwing Bun.spawn ipc handler keeps the parent alive", async () => {
  using dir = tempDir("spawn-ipc-throw", {
    "parent.js": `
      const child = Bun.spawn({
        cmd: [process.execPath, "child.js"],
        ipc(message) {
          if (message === "boom") throw new Error("ipc-boom");
          console.log("got:" + message);
          child.send("ack");
        },
      });
      await child.exited;
    `,
    "child.js": `
      process.send("boom");
      process.send("second");
      process.on("message", () => process.exit(0));
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "parent.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toContain("got:second");
  expect(stderr).toContain("ipc-boom");
  expect(exitCode).toBe(1);
});

it("a throwing Bun.serve websocket message handler keeps the server serving", async () => {
  using dir = tempDir("ws-throw-alive", {
    "server.js": `
      const server = Bun.serve({
        port: 0,
        fetch(req, server) {
          if (server.upgrade(req)) return;
          return new Response("http-ok");
        },
        websocket: {
          message(ws, msg) {
            if (msg === "boom") throw new Error("ws-boom");
            ws.send("echo:" + msg);
          },
        },
      });
      console.log(server.port);
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "server.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const reader = proc.stdout.getReader();
  const { value } = await reader.read();
  reader.releaseLock();
  const port = parseInt(new TextDecoder().decode(value).trim());

  const first = new WebSocket("ws://127.0.0.1:" + port);
  await new Promise((resolve, reject) => {
    first.onopen = resolve;
    first.onerror = () => reject(new Error("first connection failed to open"));
  });
  first.send("boom");

  let stderrText = "";
  const errReader = proc.stderr.getReader();
  const errDecoder = new TextDecoder();
  while (!stderrText.includes("ws-boom")) {
    const { value, done } = await errReader.read();
    if (done) throw new Error("stderr ended before the throw was reported: " + stderrText);
    stderrText += errDecoder.decode(value);
  }

  const echoed = await new Promise((resolve, reject) => {
    const ws = new WebSocket("ws://127.0.0.1:" + port);
    ws.onopen = () => ws.send("after");
    ws.onmessage = e => resolve(e.data);
    ws.onclose = e => reject(new Error("second connection closed: " + e.code));
    ws.onerror = () => reject(new Error("second connection errored"));
  });
  expect(echoed).toBe("echo:after");
  first.close();

  proc.kill();
  while (true) {
    const { done } = await errReader.read();
    if (done) break;
  }
  await proc.exited;
});

it("process.exit() does not run microtasks or nextTicks that were queued before it", async () => {
  // Node runs 'exit' handlers and nothing queued before them; the exit-time
  // teardown must discard, not drain, the pre-exit microtask/nextTick queues.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `process.nextTick(() => console.log("TICK_FIRED"));
       queueMicrotask(() => console.log("MICROTASK_FIRED"));
       Promise.resolve().then(() => console.log("THEN_FIRED"));
       process.on("exit", () => console.log("exit handler"));
       process.exit(0);`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe("exit handler\n");
  expect(exitCode).toBe(0);
});

// Node runs its environment cleanup with JS execution disallowed: closing the
// process's sockets/servers at exit dispatches no 'close'/'error' handlers, so
// nothing of the user's runs after the 'exit' event.
it("no socket close handler runs after the 'exit' event", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {}, close() { console.log("server socket closed after exit"); } } });
       Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: {
         data() {},
         close() { console.log("client socket closed after exit"); },
         open() { process.on("exit", () => console.log("exit")); process.exit(0); },
       } });`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe("exit\n");
  expect(exitCode).toBe(0);
});

it("native functions that define a property on `this` throw a TypeError when the receiver rejects it", async () => {
  const src = `
    // (module (type $s (struct (field (mut i32))))
    //   (func (export "mk") (result (ref null $s)) struct.new_default $s))
    const bytes = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
      0x01, 0x0a, 0x02, 0x5f, 0x01, 0x7f, 0x01, 0x60, 0x00, 0x01, 0x63, 0x00,
      0x03, 0x02, 0x01, 0x01,
      0x07, 0x06, 0x01, 0x02, 0x6d, 0x6b, 0x00, 0x00,
      0x0a, 0x07, 0x01, 0x05, 0x00, 0xfb, 0x01, 0x00, 0x0b,
    ]);
    const wasmGCReference = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports.mk();
    const requirePrototype = Object.getPrototypeOf(require);
    const natives = {
      ppid: o => Object.getOwnPropertyDescriptor(process, "ppid").set.call(o, 7),
      cache: o => Object.getOwnPropertyDescriptor(requirePrototype, "cache").set.call(o, 7),
      extensions: o => Object.getOwnPropertyDescriptor(requirePrototype, "extensions").set.call(o, 7),
      StringDecoder: o => require("node:string_decoder").StringDecoder.call(o, "utf8"),
      on: o => process.on.call(o, "x", () => {}),
    };
    for (const [name, native] of Object.entries(natives)) {
      for (const receiver of [wasmGCReference, Object.freeze({})]) {
        try {
          native(receiver);
          console.log(name, "no error");
        } catch (e) {
          console.log(name, e.constructor.name);
        }
      }
    }
    process.ppid = "assigned";
    require.cache = "assigned";
    console.log(process.ppid, require.cache);
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", src],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.split("\n"), stderr, exitCode }).toEqual({
    stdout: [
      ...["ppid", "cache", "extensions", "StringDecoder", "on"].flatMap(name => Array(2).fill(name + " TypeError")),
      "assigned assigned",
      "",
    ],
    stderr: "",
    exitCode: 0,
  });
});

it("the EventEmitter methods that node:process exports act on process", async () => {
  const ns = await import("node:process");
  const { emit, listenerCount } = ns;
  const received = [];
  const listener = value => received.push(value);
  expect(ns.on("namespace-event", listener)).toBe(process);
  expect(process.listeners("namespace-event")).toEqual([listener]);
  expect(listenerCount("namespace-event")).toBe(1);
  expect(emit("namespace-event", "hello")).toBe(true);
  expect(received).toEqual(["hello"]);
  expect(ns.off("namespace-event", listener)).toBe(process);
  expect(process.listenerCount("namespace-event")).toBe(0);
});

it.each(["undefined", "null"])("process.exitCode = %s takes the code back", async value => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", `process.exitCode = 42; process.exitCode = ${value}; console.log(process.exitCode)`],
    env: bunEnv,
    stdout: "pipe",
  });
  expect(await Promise.all([proc.stdout.text(), proc.exited])).toEqual(["undefined\n", 0]);
});

it("process.addUncaughtExceptionCaptureCallback() callbacks run from the last to the first until one returns true", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `process.on("uncaughtException", e => console.log("listener", e.message));
       process.addUncaughtExceptionCaptureCallback(e => e.message === "taken");
       process.addUncaughtExceptionCaptureCallback(e => console.log("first", e.message));
       setImmediate(() => { throw new Error("taken") });
       setImmediate(() => { throw new Error("left") });`,
    ],
    env: bunEnv,
    stdout: "pipe",
  });
  expect(await Promise.all([proc.stdout.text(), proc.exited])).toEqual(["first taken\nfirst left\nlistener left\n", 0]);
});

describe.concurrent("active resources", () => {
  async function run(script) {
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stderr: "inherit" });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    return { lines: stdout.trim().split("\n"), exitCode };
  }

  it("lists handles until they are closed or unref'd", async () => {
    const script = `
      const list = () => console.log(process.getActiveResourcesInfo().join() || "none");
      const udp = require("dgram").createSocket("udp4");
      const server = require("http").createServer().listen(0);
      const child = require("child_process").spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
      const watcher = require("fs").watch(".");
      const statWatcher = require("fs").watchFile(".", () => {});
      list();
      const handles = [udp, server, child, watcher, statWatcher];
      console.log(process._getActiveHandles().every((handle, i) => handle === handles[i]));
      for (const handle of handles) handle.unref();
      list();
      for (const handle of handles) handle.ref();
      udp.close(); server.close(); watcher.close(); require("fs").unwatchFile(".");
      list();
      child.on("exit", list);`;
    expect(await run(script)).toEqual({
      lines: ["UDPWrap,TCPServerWrap,ProcessWrap,FSEventWrap,StatWatcher", "true", "none", "ProcessWrap", "none"],
      exitCode: 0,
    });
  });

  it("does not list a watcher that its signal closed", async () => {
    const script = `
      const controller = new AbortController();
      const watcher = require("fs").watch(".", { signal: controller.signal });
      watcher.on("close", () => console.log(process._getActiveHandles().includes(watcher)));
      controller.abort();`;
    expect(await run(script)).toEqual({ lines: ["false"], exitCode: 0 });
  });

  it("tells the requests of fs.promises from those with a callback", async () => {
    const script = `
      require("fs").promises.stat(".");
      require("fs").stat(".", () => {});
      console.log(process.getActiveResourcesInfo().sort().join());
      process.on("exit", () => console.log(process._getActiveRequests().length));`;
    expect(await run(script)).toEqual({ lines: ["FSReqCallback,FSReqPromise", "0"], exitCode: 0 });
  });
});

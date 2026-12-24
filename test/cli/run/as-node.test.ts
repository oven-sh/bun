import { describe, expect, test } from "bun:test";
import { join } from "path";
import { bunEnv, bunExe, fakeNodeRun, isMacOS, isWindows, tempDir } from "../../harness";

describe("fake node cli", () => {
  test("the node cli actually works", () => {
    using temp = tempDir("fake-node", {
      "index.ts": "console.log(Bun.version)",
    });
    expect(fakeNodeRun(temp, join(temp, "index.ts")).stdout).toBe(Bun.version);
  });
  test
    .skipIf(!isWindows && !isMacOS)
    .each([
      [["--bun", "node", "tool/main.js"]],
      [["--bun", "node", "tool/esm.mjs"]],
      [["run", "tool/main"]],
      [["run", "tool/esm"]],
    ])("bun %j runs the main module of a folder that is spelled in another case", args => {
    using temp = tempDir("fake-node", {
      "Tool/main.js": "console.log(require.main === module)",
      "Tool/esm.mjs": "console.log(import.meta.main)",
    });
    const { stdout } = Bun.spawnSync({ cmd: [bunExe(), ...args], cwd: String(temp), env: bunEnv });
    expect(stdout.toString()).toBe("true\n");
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
  test.each([[["--conditions=custom"]], [["--conditions", "other", "--conditions", "custom"]]])(
    "resolves with %j",
    flags => {
      using temp = tempDir("fake-node", {
        "index.js": "console.log(require('dep'))",
        "node_modules/dep/package.json": '{"exports":{"custom":"./custom.js","default":"./default.js"}}',
        "node_modules/dep/custom.js": "module.exports = 'custom'",
        "node_modules/dep/default.js": "module.exports = 'default'",
      });
      expect(fakeNodeRun(temp, [...flags, "index.js"]).stdout).toBe("custom");
    },
  );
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
    const long = Array(21).fill(Buffer.alloc(200, "a").toString()).join("/") + ".js";
    using temp = tempDir("fake-node-long", {});
    const { exitCode, stdout, stderr } = Bun.spawnSync({
      cmd: [bunExe(), "--bun", "node", long],
      cwd: String(temp),
      env: { ...bunEnv, NODE_ENV: undefined },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(stdout.toString()).toBe("");
    const path = join(String(temp), long);
    // On macOS the lookup fails in a syscall, so the error is ENAMETOOLONG.
    const expected = isMacOS
      ? `error: ENAMETOOLONG while resolving '${path}' from 'bun:main'`
      : `error: Module not found '${path}'`;
    expect(stderr.toString().split("\n")[0]).toBe(expected);
    expect(exitCode).toBe(1);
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

  test.each([".", "index", "tool", "tool/main", "esm"])("node %s runs the main module", script => {
    const cjs = "console.log(require.main === module, process.argv[1])";
    using temp = tempDir("fake-node", {
      "index.js": cjs,
      "tool/package.json": JSON.stringify({ main: "main.js" }),
      "tool/main.js": cjs,
      "esm.mjs": "console.log(import.meta.main, process.argv[1])",
    });
    expect(fakeNodeRun(temp, script).stdout).toBe("true " + join(temp, script));
  });

  test("a preload can write the main module", () => {
    using temp = tempDir("fake-node", {
      "build.js": `Bun.main; require("fs").writeFileSync("dist/index.js", "console.log(require.main === module)");`,
      "dist/other.txt": "",
    });
    expect(fakeNodeRun(temp, ["-r", "./build.js", "dist"]).stdout).toBe("true");
  });

  test("process args work", () => {
    using temp = tempDir("fake-node", {
      "index.js": "console.log(JSON.stringify(process.argv.slice(1)))",
    });
    expect(fakeNodeRun(temp, ["index", "a", "b", "c"]).stdout).toBe(
      // note: no extension here is INTENTIONAL
      JSON.stringify([join(temp, "index"), "a", "b", "c"]),
    );
  });

  test.each([[[]], [["--input-type=module"]]])("node %j runs the program on a piped stdin", args => {
    using temp = tempDir("fake-node", {});
    const result = Bun.spawnSync([bunExe(), "--bun", "node", ...args], {
      cwd: temp,
      env: bunEnv,
      stdin: Buffer.from("console.log(process.argv.length)"),
    });
    expect(result.stdout.toString()).toBe("1\n");
    expect(result.exitCode).toBe(0);
  });

  test("node --test does not read stdin", () => {
    using temp = tempDir("fake-node", {});
    const result = Bun.spawnSync([bunExe(), "--bun", "node", "--test"], {
      cwd: temp,
      env: bunEnv,
      stdin: Buffer.from("console.log(1)"),
    });
    expect(result.stdout.toString()).toBe("");
    expect(result.exitCode).toBe(1);
  });

  // A TTY stdin enters the REPL, an empty
  // non-TTY stdin (pipe) prints "Missing script". fakeNodeRun's default
  // stdin is platform-dependent (Windows may inherit a console), so pin
  // a piped stdin here.
  test("no args with piped stdin errors with 'Missing script'", () => {
    using temp = tempDir("fake-node", {});
    const result = Bun.spawnSync([bunExe(), "--bun", "node"], {
      cwd: temp,
      env: { ...bunEnv, NODE_ENV: undefined },
      stdin: Buffer.alloc(0),
    });
    expect(result.stderr.toString()).toContain("Missing script");
    expect(result.success).toBe(false);
  });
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

test.concurrent.each([
  [["--env-file-if-exists", "a.env"], "a"],
  [["--env-file-if-exists=a.env"], "a"],
  [["--env-file-if-exists", "missing.env"], null],
  [["--env-file", "a.env", "--env-file-if-exists", "b.env"], "b"],
  [["--env-file-if-exists", "b.env", "--env-file", "a.env"], "a"],
])("%j loads the files that exist", async (flags, from) => {
  using dir = tempDir("node-env-file-if-exists", {
    "a.env": "FROM=a",
    "b.env": "FROM=b",
    "app.mjs": `console.log(JSON.stringify({ from: process.env.FROM ?? null, execArgv: process.execArgv }));`,
  });
  for (const launcher of [[], ["run"], ["--bun", "node"]]) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...launcher, ...flags, "app.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
      stdout: JSON.stringify({ from, execArgv: flags }),
      stderr: "",
      exitCode: 0,
    });
  }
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

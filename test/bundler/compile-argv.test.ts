import { describe, expect } from "bun:test";
import { itBundled } from "./expectBundled";

// `BUN_JSC_dumpOptions=2` prints every JSC option as `   name=value` on stderr
// once JSCInitialize has applied Bun's overrides.
function jscOption(stderr: string, name: string): string | undefined {
  return stderr.match(new RegExp(`^\\s*${name}=(\\S+)`, "m"))?.[1];
}

describe("bundler", () => {
  // --disallow-code-generation-from-strings=strict baked into the executable: it is on with no
  // arguments, a Worker has it and reports it, BUN_OPTIONS cannot lower it, its own command line is
  // not read as flags, and BUN_JSC_useDollarVM does not bring back $vm (which evaluates strings).
  for (const [name, embedded, env, execArgv] of [
    ["", "--disallow-code-generation-from-strings=strict", {}, ["--disallow-code-generation-from-strings=strict"]],
    [
      "BunOptionsCannotLower",
      "--disallow-code-generation-from-strings=strict",
      { BUN_OPTIONS: "--disallow-code-generation-from-strings" },
      ["--disallow-code-generation-from-strings", "--disallow-code-generation-from-strings=strict"],
    ],
    // The embedded flags are unquoted before they are parsed, and the floor is what was parsed.
    [
      "QuotedBunOptionsCannotLower",
      '"--disallow-code-generation-from-strings=strict"',
      { BUN_OPTIONS: "--disallow-code-generation-from-strings" },
      ["--disallow-code-generation-from-strings", '"--disallow-code-generation-from-strings=strict"'],
    ],
  ] as const) {
    const refused = "EvalError: Code generation from strings disallowed for this context";
    const seen = {
      execArgv,
      eval: refused,
      Function: refused,
      vm: refused,
      importData: refused,
      importFile: 2,
      dollarVM: "undefined",
    };
    itBundled("compile/CompileExecArgvDisallowCodeGenerationFromStrings" + name, {
      compile: {
        execArgv: [embedded],
      },
      backend: "cli",
      files: {
        "/entry.ts": /* js */ `
          import { Worker } from "node:worker_threads";
          import { see } from "./see.ts";
          const main = await see();
          const worker = await new Promise((resolve, reject) => {
            const worker = new Worker("./worker.ts");
            worker.on("message", resolve);
            worker.on("error", reject);
          });
          const workerEmptyExecArgv = await new Promise((resolve, reject) => {
            const worker = new Worker("./worker.ts", { execArgv: [] });
            worker.on("message", resolve);
            worker.on("error", reject);
          });
          console.log(JSON.stringify({ main, worker, workerEmptyExecArgv }));
          process.exit(0);
        `,
        "/worker.ts": /* js */ `
          import { parentPort } from "node:worker_threads";
          import { see } from "./see.ts";
          parentPort.postMessage(await see());
        `,
        "/see.ts": /* js */ `
          import vm from "node:vm";
          const attempt = async fn => { try { return await fn(); } catch (e) { return e.constructor.name + ": " + e.message; } };
          // Computed, so that it is a string at run time: the bundler makes a literal "data:" specifier
          // part of the program when it builds.
          const data = ["data:text/javascript", "export default 1 + 1"].join(",");
          export const see = async () => ({
            execArgv: process.execArgv,
            eval: await attempt(() => eval("1 + 1")),
            Function: await attempt(() => new Function("return 1 + 1")()),
            vm: await attempt(() => vm.runInThisContext("1 + 1")),
            importData: await attempt(async () => (await import(data)).default),
            importFile: await attempt(async () => (await import("./imported.ts")).default),
            dollarVM: typeof $vm,
          });
        `,
        "/imported.ts": /* js */ `export default 2;`,
      },
      entryPointsRaw: ["./entry.ts", "./worker.ts"],
      outfile: "dist/out",
      run: {
        file: "dist/out",
        setCwd: true,
        env: { ...env, BUN_JSC_useDollarVM: "1" },
        args: ["--disallow-code-generation-from-strings"],
        stdout: JSON.stringify({
          main: seen,
          worker: seen,
          workerEmptyExecArgv: { ...seen, execArgv: ["--disallow-code-generation-from-strings=strict"] },
        }),
      },
    });
  }

  // Test that the --compile-exec-argv flag works for both runtime processing and execArgv
  itBundled("compile/CompileExecArgvDualBehavior", {
    compile: {
      execArgv: ["--title=CompileExecArgvDualBehavior", "--smol"],
    },
    backend: "cli",
    files: {
      "/entry.ts": /* js */ `
        // Test that --compile-exec-argv both processes flags AND populates execArgv
        console.log("execArgv:", JSON.stringify(process.execArgv));
        console.log("argv:", JSON.stringify(process.argv));

        if (process.argv.findIndex(arg => arg === "runtime") === -1) {
          console.error("FAIL: runtime not found in argv");
          process.exit(1);
        }

        if (process.argv.findIndex(arg => arg === "test") === -1) {
          console.error("FAIL: test not found in argv");
          process.exit(1);
        }
        
        if (process.execArgv.findIndex(arg => arg === "--title=CompileExecArgvDualBehavior") === -1) {
          console.error("FAIL: --title=CompileExecArgvDualBehavior not found in execArgv");
          process.exit(1);
        }

        if (process.execArgv.findIndex(arg => arg === "--smol") === -1) {
          console.error("FAIL: --smol not found in execArgv");
          process.exit(1);
        }

        if (process.title !== "CompileExecArgvDualBehavior") {
          console.error("FAIL: process.title mismatch. Expected: CompileExecArgvDualBehavior, Got:", process.title);
          process.exit(1);
        }

        console.log("SUCCESS: process.title and process.execArgv are both set correctly");
      `,
    },
    run: {
      args: ["runtime", "test"],
      stdout: /SUCCESS: process.title and process.execArgv are both set correctly/,
    },
  });

  // Test that exec argv options don't leak into process.argv when no user arguments are provided
  itBundled("compile/CompileExecArgvNoLeak", {
    compile: {
      execArgv: ["--user-agent=test-agent", "--smol"],
    },
    backend: "cli",
    files: {
      "/entry.ts": /* js */ `
        // Test that compile-exec-argv options don't appear in process.argv
        console.log("execArgv:", JSON.stringify(process.execArgv));
        console.log("argv:", JSON.stringify(process.argv));

        // Check that execArgv contains the expected options
        if (process.execArgv.length !== 2) {
          console.error("FAIL: Expected exactly 2 items in execArgv, got", process.execArgv.length);
          process.exit(1);
        }

        if (process.execArgv[0] !== "--user-agent=test-agent") {
          console.error("FAIL: Expected --user-agent=test-agent in execArgv[0], got", process.execArgv[0]);
          process.exit(1);
        }

        if (process.execArgv[1] !== "--smol") {
          console.error("FAIL: Expected --smol in execArgv[1], got", process.execArgv[1]);
          process.exit(1);
        }

        // Check that argv only contains the executable and script name, NOT the exec argv options
        if (process.argv.length !== 2) {
          console.error("FAIL: Expected exactly 2 items in argv (executable and script), got", process.argv.length, "items:", process.argv);
          process.exit(1);
        }

        // argv[0] should be "bun" for standalone executables
        if (process.argv[0] !== "bun") {
          console.error("FAIL: Expected argv[0] to be 'bun', got", process.argv[0]);
          process.exit(1);
        }

        // argv[1] should be the script path (contains the bundle path)
        // Windows uses "B:/~BUN/root/", Unix uses "/$bunfs/root/"
        if (!process.argv[1].includes("/$bunfs/") && !process.argv[1].includes("/~BUN/")) {
          console.error("FAIL: Expected argv[1] to contain standalone bundle root, got", process.argv[1]);
          process.exit(1);
        }

        // Make sure exec argv options are NOT in process.argv
        for (const arg of process.argv) {
          if (arg.includes("--user-agent") || arg === "--smol") {
            console.error("FAIL: exec argv option leaked into process.argv:", arg);
            process.exit(1);
          }
        }

        console.log("SUCCESS: exec argv options are properly separated from process.argv");
      `,
    },
    run: {
      // No user arguments provided - this is the key test case
      args: [],
      stdout: /SUCCESS: exec argv options are properly separated from process.argv/,
    },
  });

  // Test that user arguments are properly passed through when exec argv is present
  itBundled("compile/CompileExecArgvWithUserArgs", {
    compile: {
      execArgv: ["--user-agent=test-agent", "--smol"],
    },
    backend: "cli",
    files: {
      "/entry.ts": /* js */ `
        // Test that user arguments are properly included when exec argv is present
        console.log("execArgv:", JSON.stringify(process.execArgv));
        console.log("argv:", JSON.stringify(process.argv));

        // Check execArgv
        if (process.execArgv.length !== 2) {
          console.error("FAIL: Expected exactly 2 items in execArgv, got", process.execArgv.length);
          process.exit(1);
        }

        if (process.execArgv[0] !== "--user-agent=test-agent" || process.execArgv[1] !== "--smol") {
          console.error("FAIL: Unexpected execArgv:", process.execArgv);
          process.exit(1);
        }

        // Check argv contains executable, script, and user arguments
        if (process.argv.length !== 4) {
          console.error("FAIL: Expected exactly 4 items in argv, got", process.argv.length, "items:", process.argv);
          process.exit(1);
        }

        if (process.argv[0] !== "bun") {
          console.error("FAIL: Expected argv[0] to be 'bun', got", process.argv[0]);
          process.exit(1);
        }

        // Windows uses "B:/~BUN/root/", Unix uses "/$bunfs/root/"
        if (!process.argv[1].includes("/$bunfs/") && !process.argv[1].includes("/~BUN/")) {
          console.error("FAIL: Expected argv[1] to contain standalone bundle root, got", process.argv[1]);
          process.exit(1);
        }

        if (process.argv[2] !== "user-arg1") {
          console.error("FAIL: Expected argv[2] to be 'user-arg1', got", process.argv[2]);
          process.exit(1);
        }

        if (process.argv[3] !== "user-arg2") {
          console.error("FAIL: Expected argv[3] to be 'user-arg2', got", process.argv[3]);
          process.exit(1);
        }

        // Make sure exec argv options are NOT mixed with user arguments
        if (process.argv.includes("--user-agent=test-agent") || process.argv.includes("--smol")) {
          console.error("FAIL: exec argv options leaked into process.argv");
          process.exit(1);
        }

        console.log("SUCCESS: user arguments properly passed with exec argv present");
      `,
    },
    run: {
      args: ["user-arg1", "user-arg2"],
      stdout: /SUCCESS: user arguments properly passed with exec argv present/,
    },
  });

  // Test that --version and --help flags are passed through to user code (issue #26082)
  // When compile-exec-argv is used, user flags like --version should NOT be intercepted by Bun
  itBundled("compile/CompileExecArgvVersionHelpPassthrough", {
    compile: {
      execArgv: ["--smol"],
    },
    backend: "cli",
    files: {
      "/entry.ts": /* js */ `
        // Test that --version and --help are passed through to user code, not intercepted by Bun
        const args = process.argv.slice(2);
        console.log("User args:", JSON.stringify(args));

        if (args.includes("--version")) {
          console.log("APP_VERSION:1.0.0");
        } else if (args.includes("-v")) {
          console.log("APP_VERSION:1.0.0");
        } else if (args.includes("--help")) {
          console.log("APP_HELP:This is my app help");
        } else if (args.includes("-h")) {
          console.log("APP_HELP:This is my app help");
        } else {
          console.log("NO_FLAG_MATCHED");
        }
      `,
    },
    run: {
      args: ["--version"],
      stdout: /APP_VERSION:1\.0\.0/,
    },
  });

  // Test with -v short flag
  itBundled("compile/CompileExecArgvShortVersionPassthrough", {
    compile: {
      execArgv: ["--smol"],
    },
    backend: "cli",
    files: {
      "/entry.ts": /* js */ `
        const args = process.argv.slice(2);
        if (args.includes("-v")) {
          console.log("APP_VERSION:1.0.0");
        } else {
          console.log("FAIL: -v not found in args:", args);
          process.exit(1);
        }
      `,
    },
    run: {
      args: ["-v"],
      stdout: /APP_VERSION:1\.0\.0/,
    },
  });

  // Test with --help flag
  itBundled("compile/CompileExecArgvHelpPassthrough", {
    compile: {
      execArgv: ["--smol"],
    },
    backend: "cli",
    files: {
      "/entry.ts": /* js */ `
        const args = process.argv.slice(2);
        if (args.includes("--help")) {
          console.log("APP_HELP:my custom help");
        } else {
          console.log("FAIL: --help not found in args:", args);
          process.exit(1);
        }
      `,
    },
    run: {
      args: ["--help"],
      stdout: /APP_HELP:my custom help/,
    },
  });

  // Test with -h short flag
  itBundled("compile/CompileExecArgvShortHelpPassthrough", {
    compile: {
      execArgv: ["--smol"],
    },
    backend: "cli",
    files: {
      "/entry.ts": /* js */ `
        const args = process.argv.slice(2);
        if (args.includes("-h")) {
          console.log("APP_HELP:my custom help");
        } else {
          console.log("FAIL: -h not found in args:", args);
          process.exit(1);
        }
      `,
    },
    run: {
      args: ["-h"],
      stdout: /APP_HELP:my custom help/,
    },
  });

  // Test that BUN_OPTIONS env var is applied to standalone executables
  itBundled("compile/BunOptionsEnvApplied", {
    compile: true,
    backend: "cli",
    files: {
      "/entry.ts": /* js */ `
        console.log("execArgv:", JSON.stringify(process.execArgv));
        console.log("argv:", JSON.stringify(process.argv));

        if (process.execArgv.findIndex(arg => arg === "--smol") === -1) {
          console.error("FAIL: --smol not found in execArgv:", process.execArgv);
          process.exit(1);
        }

        // BUN_OPTIONS args should NOT appear in process.argv
        for (const arg of process.argv) {
          if (arg === "--smol") {
            console.error("FAIL: --smol leaked into process.argv:", process.argv);
            process.exit(1);
          }
        }

        console.log("SUCCESS: BUN_OPTIONS applied to standalone executable");
      `,
    },
    run: {
      env: { BUN_OPTIONS: "--smol" },
      stdout: /SUCCESS: BUN_OPTIONS applied to standalone executable/,
    },
  });

  // Test BUN_OPTIONS combined with compile-exec-argv
  itBundled("compile/BunOptionsEnvWithCompileExecArgv", {
    compile: {
      execArgv: ["--conditions=production"],
    },
    backend: "cli",
    files: {
      "/entry.ts": /* js */ `
        console.log("execArgv:", JSON.stringify(process.execArgv));
        console.log("argv:", JSON.stringify(process.argv));

        if (process.execArgv.findIndex(arg => arg === "--conditions=production") === -1) {
          console.error("FAIL: --conditions=production not found in execArgv:", process.execArgv);
          process.exit(1);
        }

        if (process.execArgv.findIndex(arg => arg === "--smol") === -1) {
          console.error("FAIL: --smol not found in execArgv:", process.execArgv);
          process.exit(1);
        }

        // Neither BUN_OPTIONS nor compile-exec-argv args should be in process.argv
        for (const arg of process.argv) {
          if (arg === "--smol" || arg === "--conditions=production") {
            console.error("FAIL: exec option leaked into process.argv:", arg);
            process.exit(1);
          }
        }

        console.log("SUCCESS: BUN_OPTIONS and compile-exec-argv both applied");
      `,
    },
    run: {
      env: { BUN_OPTIONS: "--smol" },
      stdout: /SUCCESS: BUN_OPTIONS and compile-exec-argv both applied/,
    },
  });

  itBundled("compile/EnvironmentDoesNotWidenPermission", {
    compile: {
      execArgv: ["--permission"],
    },
    backend: "cli",
    files: {
      "/entry.ts": /* js */ `
        let code;
        try {
          require("fs").readdirSync(".");
        } catch (error) {
          code = error.code;
        }
        console.log(code, process.permission.has("child"), process.execArgv.join(), process.argv.slice(2).join());
      `,
    },
    run: ["BUN_OPTIONS", "NODE_OPTIONS"].flatMap(name =>
      ["--allow-fs-read=* --allow-child-process", "--permission-audit", "--preload ./missing.js"].map(value => ({
        env: { [name]: value },
        args: ["--allow-fs-read=*", "a"],
        stdout: "ERR_ACCESS_DENIED false --permission --allow-fs-read=*,a",
      })),
    ),
  });

  for (const [name, ...execArgv] of [
    ["Plain", "--permission"],
    ["Quoted", "--smol", "'--permission'"],
    ["BeforeQuoted", "--permission", "'--allow-fs-read=/a b'"],
  ]) {
    const result = { stdout: "program false" };
    itBundled(`compile/PermissionRefusesBunBeBun${name}`, {
      compile: { execArgv },
      backend: "cli",
      files: {
        "/entry.ts": /* js */ `console.log("program", process.permission.has("child"));`,
      },
      run: [
        {
          env: { BUN_BE_BUN: "1" },
          args: ["-p", "1 + 1"],
          stdout: "",
          stderr: "error: BUN_BE_BUN is set, but this executable was compiled with --permission. Run bun instead.",
          exitCode: 1,
        },
        { env: { BUN_BE_BUN: "0" }, args: ["-p", "1 + 1"], ...result },
        { env: { BUN_OPTIONS: "--allow-child-process" }, ...result },
      ],
    });
  }

  // Test BUN_OPTIONS with user passthrough args
  itBundled("compile/BunOptionsEnvWithPassthroughArgs", {
    compile: true,
    backend: "cli",
    files: {
      "/entry.ts": /* js */ `
        console.log("execArgv:", JSON.stringify(process.execArgv));
        console.log("argv:", JSON.stringify(process.argv));

        if (process.execArgv.findIndex(arg => arg === "--smol") === -1) {
          console.error("FAIL: --smol not found in execArgv:", process.execArgv);
          process.exit(1);
        }

        if (process.argv.findIndex(arg => arg === "user-arg1") === -1) {
          console.error("FAIL: user-arg1 not found in argv:", process.argv);
          process.exit(1);
        }

        if (process.argv.findIndex(arg => arg === "user-arg2") === -1) {
          console.error("FAIL: user-arg2 not found in argv:", process.argv);
          process.exit(1);
        }

        // BUN_OPTIONS args should NOT be in process.argv
        for (const arg of process.argv) {
          if (arg === "--smol") {
            console.error("FAIL: --smol leaked into process.argv:", process.argv);
            process.exit(1);
          }
        }

        console.log("SUCCESS: BUN_OPTIONS separated from passthrough args");
      `,
    },
    run: {
      env: { BUN_OPTIONS: "--smol" },
      args: ["user-arg1", "user-arg2"],
      stdout: /SUCCESS: BUN_OPTIONS separated from passthrough args/,
    },
  });

  // `bun -e` / `bun -p` start JSC in one-shot mode (no concurrent JIT, one GC
  // marker). That is decided by scanning argv, and a compiled executable's argv
  // belongs to the program, so `./app -p 8080` must keep the full configuration.
  const expectFullJSCConfiguration = ({ stderr }: { stderr: string }) => {
    expect(jscOption(stderr, "useConcurrentJIT")).toBe("true");
  };
  itBundled("compile/EvalFlagsInUserArgsDoNotMeanOneShotStartup", {
    compile: true,
    backend: "cli",
    files: {
      "/entry.ts": /* js */ `console.log(JSON.stringify(process.argv.slice(2)));`,
    },
    run: [
      {
        args: ["-e"],
        env: { BUN_JSC_dumpOptions: "2" },
        stdout: '["-e"]',
        validate: expectFullJSCConfiguration,
      },
      {
        args: ["-p", "8080"],
        env: { BUN_JSC_dumpOptions: "2" },
        stdout: '["-p","8080"]',
        validate: expectFullJSCConfiguration,
      },
      {
        args: ["--verbose", "--eval=x"],
        env: { BUN_JSC_dumpOptions: "2" },
        stdout: '["--verbose","--eval=x"]',
        validate: expectFullJSCConfiguration,
      },
      {
        args: ["--print=x"],
        env: { BUN_JSC_dumpOptions: "2" },
        stdout: '["--print=x"]',
        validate: expectFullJSCConfiguration,
      },
    ],
  });

  // Same thing when compile-exec-argv is present: that path rebuilds argv as
  // `[exe, ...execArgv, ...userArgs]` before JSC starts.
  itBundled("compile/EvalFlagsInUserArgsDoNotMeanOneShotStartupWithExecArgv", {
    compile: {
      execArgv: ["--smol"],
    },
    backend: "cli",
    files: {
      "/entry.ts": /* js */ `console.log(JSON.stringify([process.execArgv, process.argv.slice(2)]));`,
    },
    run: {
      args: ["--print"],
      env: { BUN_JSC_dumpOptions: "2" },
      stdout: '[["--smol"],["--print"]]',
      validate: expectFullJSCConfiguration,
    },
  });

  for (const [name, compile] of [
    ["", true],
    ["WithExecArgv", { execArgv: ["--smol"] }],
  ] as const) {
    itBundled("compile/ArgumentsOfACompiledProgramAreItsOwn" + name, {
      compile,
      backend: "cli",
      files: {
        "/entry.ts": /* js */ `
          const source = 'console.log([require("tls").DEFAULT_MIN_VERSION, Object.isFrozen(Array.prototype), typeof preloaded].join())';
          new Function("require", source)(require);
          for (const options of [{}, { env: {} }]) new (require("worker_threads").Worker)(source, { eval: true, ...options });`,
      },
      runtimeFiles: { "/preload.js": `globalThis.preloaded = 1;` },
      run: {
        args: ["--tls-min-v1.3", "--frozen-intrinsics", "--require", "./preload.js"],
        setCwd: true,
        stdout: "TLSv1.2,false,undefined\nTLSv1.2,false,undefined\nTLSv1.2,false,undefined",
      },
    });
  }

  itBundled("compile/PermissionCannotRestrictAForkedModule", {
    compile: true,
    backend: "cli",
    files: {
      "/entry.ts": /* js */ `
        import { fork } from "node:child_process";
        if (process.send) console.log("child");
        else {
          try {
            fork(process.argv[1], [], { execArgv: ["--permission"] });
          } catch (error) {
            console.log((error as { code: string }).code);
          }
          fork(process.argv[1], [], { execArgv: [] });
        }
      `,
    },
    run: { stdout: "ERR_INVALID_ARG_VALUE\nchild" },
  });

  itBundled("compile/PermissionCannotRestrictAForkOfFilename", {
    compile: true,
    backend: "cli",
    files: {
      "/entry.cjs": /* js */ `
        const { fork } = require("node:child_process");
        if (process.send) console.log("child");
        else {
          try {
            fork(__filename, [], { execArgv: ["--permission"] });
          } catch (error) {
            console.log(error.code);
          }
          fork(__filename, [], { execArgv: [] });
        }
      `,
    },
    run: { stdout: "ERR_INVALID_ARG_VALUE\nchild" },
  });

  const refused = "ERR_INVALID_ARG_VALUE";
  const grants = ["--permission", "--allow-net", "--allow-child-process"];
  for (const [name, execArgv, env, forks] of [
    [
      "WithGrants",
      ["--smol", ...grants],
      {},
      [
        [`{}`, "net, fs refused"],
        [`{ execArgv: ["--no-warnings", ...own] }`, "net, fs refused"],
        [`{ execArgv: own.slice(1).reverse() }`, "net, fs refused"],
        [`{ execArgv: ["--permission"] }`, refused],
        [`{ execArgv: [...own, "--no-allow-net"] }`, refused],
      ],
    ],
    [
      "InAuditMode",
      ["--permission-audit"],
      {},
      [
        [`{ execArgv: [...own, "--permission-audit"] }`, "no net, fs read"],
        [`{ execArgv: ["--permission"] }`, refused],
        [`{ execArgv: [...own, "--permission"] }`, refused],
      ],
    ],
    [
      "WithGrantsOfTheEnvironment",
      [],
      { BUN_OPTIONS: grants.join(" ") },
      [
        [`{}`, "net, fs refused"],
        [`{ env: { ...process.env, BUN_OPTIONS: "" } }`, refused],
        [`{ execArgv: [], env: { ...process.env, BUN_OPTIONS: "" } }`, refused],
        [`{ env: { ...process.env, BUN_OPTIONS: process.env.BUN_OPTIONS + " --smol" } }`, "net, fs refused"],
      ],
    ],
    [
      "InAuditModeOfTheEnvironment",
      [],
      { BUN_OPTIONS: "--permission-audit" },
      [[`{ env: { ...process.env, BUN_OPTIONS: "" } }`, "no net, fs read"]],
    ],
    [
      "WithInheritedNodeOptions",
      grants,
      { NODE_OPTIONS: grants.join(" ") },
      [[`{ env: { ...process.env, NODE_OPTIONS: process.env.NODE_OPTIONS + " --no-warnings" } }`, "net, fs refused"]],
    ],
    [
      "InOtherWays",
      [],
      {},
      [
        [`{ env: { ...process.env, NODE_OPTIONS: "--permission" } }`, refused],
        [`{ execArgv: ["--permission"], env: { ...process.env, BUN_BE_BUN: "0" } }`, refused],
        [`(process.execArgv.push("--permission"), {})`, refused],
      ],
    ],
  ] as [string, string[], Record<string, string>, [string, string][]][]) {
    itBundled("compile/PermissionCannotRestrictAForkedModule" + name, {
      compile: execArgv.length ? { execArgv } : true,
      backend: "cli",
      files: {
        "/entry.ts": /* js */ `
          import { fork } from "node:child_process";
          import { once } from "node:events";
          import { readdirSync } from "node:fs";
          if (process.send) {
            let fs = "read";
            try {
              readdirSync(".");
            } catch {
              fs = "refused";
            }
            console.log((process.permission?.has("net") ? "net" : "no net") + ", fs " + fs);
          } else {
            const own = process.execArgv;
            for (const options of [${forks.map(([options]) => `() => (${options})`).join(", ")}]) {
              try {
                await once(fork(process.argv[1], [], options()), "exit");
              } catch (error) {
                console.log((error as { code: string }).code);
              }
            }
          }
        `,
      },
      run: { env, stdout: forks.map(([, printed]) => printed).join("\n") },
    });
  }
});

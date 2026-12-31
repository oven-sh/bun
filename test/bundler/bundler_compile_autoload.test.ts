import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  canMakeSetgid,
  isLinux,
  isRoot,
  libcPathForDlopen,
  makeSetgid,
  tempDir,
  tls,
  unprivilegedSpawnOptions,
} from "harness";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, chownSync, copyFileSync, existsSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { itBundled } from "./expectBundled";

// Not describe.concurrent: the backend:"cli" cases each spawn a full
// `bun build --compile` link (hundreds of MB on disk) and running eight of
// those at once SIGTERMs on the linux lanes. expectBundled already forces
// backend:"api" cases to it.serial, so only the CLI cases would overlap.
describe("bundler", () => {
  // Test that .env files are loaded by default in standalone executables
  itBundled("compile/AutoloadDotenvDefault", {
    compile: true,
    files: {
      "/entry.ts": /* js */ `
        console.log(process.env.TEST_VAR || "not found");
      `,
    },
    runtimeFiles: {
      "/.env": `TEST_VAR=from_dotenv`,
    },
    run: {
      stdout: "from_dotenv",
      setCwd: true,
    },
  });

  // Test that .env files can be disabled with autoloadDotenv: false
  itBundled("compile/AutoloadDotenvDisabled", {
    compile: {
      autoloadDotenv: false,
    },
    files: {
      "/entry.ts": /* js */ `
        console.log(process.env.TEST_VAR || "not found");
      `,
    },
    runtimeFiles: {
      "/.env": `TEST_VAR=from_dotenv`,
    },
    run: {
      stdout: "not found",
      setCwd: true,
    },
  });

  // Test that .env files can be explicitly enabled with autoloadDotenv: true
  itBundled("compile/AutoloadDotenvEnabledExplicitly", {
    compile: {
      autoloadDotenv: true,
    },
    files: {
      "/entry.ts": /* js */ `
        console.log(process.env.TEST_VAR || "not found");
      `,
    },
    runtimeFiles: {
      "/.env": `TEST_VAR=from_dotenv`,
    },
    run: {
      stdout: "from_dotenv",
      setCwd: true,
    },
  });

  // Test that process environment variables take precedence over .env files
  itBundled("compile/AutoloadDotenvWithExistingEnv", {
    compile: true,
    files: {
      "/entry.ts": /* js */ `
        console.log(process.env.TEST_VAR || "not found");
      `,
    },
    runtimeFiles: {
      "/.env": `TEST_VAR=from_dotenv`,
    },
    run: {
      stdout: "from_shell",
      setCwd: true,
      env: {
        TEST_VAR: "from_shell",
      },
    },
  });

  // Test that bunfig.toml is loaded by default (preload is executed)
  itBundled("compile/AutoloadBunfigDefault", {
    compile: true,
    files: {
      "/entry.ts": /* js */ `
        console.log("ENTRY");
      `,
    },
    runtimeFiles: {
      "/bunfig.toml": `
preload = ["./preload.ts"]
      `,
      "/preload.ts": `
console.log("PRELOAD");
      `,
    },
    run: {
      stdout: "PRELOAD\nENTRY",
      setCwd: true,
    },
  });

  // Test that bunfig.toml can be disabled with autoloadBunfig: false
  itBundled("compile/AutoloadBunfigDisabled", {
    compile: {
      autoloadBunfig: false,
    },
    files: {
      "/entry.ts": /* js */ `
        console.log("ENTRY");
      `,
    },
    runtimeFiles: {
      "/bunfig.toml": `
preload = ["./preload.ts"]
      `,
      "/preload.ts": `
console.log("PRELOAD");
      `,
    },
    run: {
      // When bunfig is disabled, preload should NOT execute
      stdout: "ENTRY",
      setCwd: true,
    },
  });

  // Test that bunfig.toml can be explicitly enabled with autoloadBunfig: true
  itBundled("compile/AutoloadBunfigEnabled", {
    compile: {
      autoloadBunfig: true,
    },
    files: {
      "/entry.ts": /* js */ `
        console.log("ENTRY");
      `,
    },
    runtimeFiles: {
      "/bunfig.toml": `
preload = ["./preload.ts"]
      `,
      "/preload.ts": `
console.log("PRELOAD");
      `,
    },
    run: {
      stdout: "PRELOAD\nENTRY",
      setCwd: true,
    },
  });

  // Test CLI backend with autoloadDotenv: false
  itBundled("compile/AutoloadDotenvDisabledCLI", {
    compile: {
      autoloadDotenv: false,
    },
    backend: "cli",
    files: {
      "/entry.ts": /* js */ `
        console.log(process.env.TEST_VAR || "not found");
      `,
    },
    runtimeFiles: {
      "/.env": `TEST_VAR=from_dotenv`,
    },
    run: {
      stdout: "not found",
      setCwd: true,
    },
  });

  // Regression test: standalone workers must not load .env when autoloadDotenv is disabled
  itBundled("compile/AutoloadDotenvDisabledWorkerCLI", {
    compile: {
      autoloadDotenv: false,
    },
    backend: "cli",
    files: {
      "/entry.ts": /* js */ `
        import { rmSync } from "fs";

        rmSync("./worker.ts", { force: true });

        const worker = new Worker("./worker.ts");
        console.log(await new Promise(resolve => {
          worker.onmessage = event => resolve(event.data);
        }));
        worker.terminate();
      `,
      "/worker.ts": /* js */ `
        postMessage(process.env.TEST_VAR || "not found");
      `,
    },
    entryPointsRaw: ["./entry.ts", "./worker.ts"],
    outfile: "dist/out",
    runtimeFiles: {
      "/.env": `TEST_VAR=from_dotenv`,
    },
    run: {
      stdout: "not found",
      file: "dist/out",
      setCwd: true,
    },
  });

  // Test CLI backend with autoloadDotenv: true
  itBundled("compile/AutoloadDotenvEnabledCLI", {
    compile: {
      autoloadDotenv: true,
    },
    backend: "cli",
    files: {
      "/entry.ts": /* js */ `
        console.log(process.env.TEST_VAR || "not found");
      `,
    },
    runtimeFiles: {
      "/.env": `TEST_VAR=from_dotenv`,
    },
    run: {
      stdout: "from_dotenv",
      setCwd: true,
    },
  });

  // Test CLI backend with autoloadBunfig: false
  itBundled("compile/AutoloadBunfigDisabledCLI", {
    compile: {
      autoloadBunfig: false,
    },
    backend: "cli",
    files: {
      "/entry.ts": /* js */ `
        console.log("ENTRY");
      `,
    },
    runtimeFiles: {
      "/bunfig.toml": `
preload = ["./preload.ts"]
      `,
      "/preload.ts": `
console.log("PRELOAD");
      `,
    },
    run: {
      stdout: "ENTRY",
      setCwd: true,
    },
  });

  // Test CLI backend with autoloadBunfig: true
  itBundled("compile/AutoloadBunfigEnabledCLI", {
    compile: {
      autoloadBunfig: true,
    },
    backend: "cli",
    files: {
      "/entry.ts": /* js */ `
        console.log("ENTRY");
      `,
    },
    runtimeFiles: {
      "/bunfig.toml": `
preload = ["./preload.ts"]
      `,
      "/preload.ts": `
console.log("PRELOAD");
      `,
    },
    run: {
      stdout: "PRELOAD\nENTRY",
      setCwd: true,
    },
  });

  // Test CLI backend with autoloadTsconfig: true using tsconfig paths
  itBundled("compile/AutoloadTsconfigPathsCLI", {
    compile: {
      autoloadTsconfig: true,
    },
    backend: "cli",
    files: {
      "/entry.ts": /* ts */ `
        const modulePath = "@lib/" + "mymodule";
        import(modulePath)
          .then(m => console.log(m.default))
          .catch(e => console.log("import-failed: " + e.message));
      `,
    },
    runtimeFiles: {
      "/tsconfig.json": JSON.stringify({
        compilerOptions: {
          baseUrl: ".",
          paths: {
            "@lib/*": ["./lib/*"],
          },
        },
      }),
      "/lib/mymodule.ts": `export default "mymodule-from-cli-tsconfig";`,
    },
    run: {
      stdout: "mymodule-from-cli-tsconfig",
      setCwd: true,
    },
  });

  // Test CLI backend with autoloadPackageJson: true using package.json exports
  itBundled("compile/AutoloadPackageJsonExportsCLI", {
    compile: {
      autoloadPackageJson: true,
    },
    backend: "cli",
    files: {
      "/entry.js": /* js */ `
        const pkgName = "cli-pkg";
        const subpath = "feature";
        import(pkgName + "/" + subpath)
          .then(m => console.log(m.default))
          .catch(e => console.log("import-failed: " + e.message));
      `,
    },
    runtimeFiles: {
      "/node_modules/cli-pkg/package.json": JSON.stringify({
        name: "cli-pkg",
        exports: {
          "./feature": "./features/main.js",
        },
      }),
      "/node_modules/cli-pkg/features/main.js": `export default "feature-from-cli-package-exports";`,
    },
    run: {
      stdout: "feature-from-cli-package-exports",
      setCwd: true,
    },
  });

  // Test CLI backend for autoloadBunfig: false with execArgv (regression test for #25640)
  itBundled("compile/AutoloadBunfigDisabledWithExecArgvCLI", {
    compile: {
      autoloadBunfig: false,
      execArgv: ["--smol"],
    },
    backend: "cli",
    files: {
      "/entry.ts": /* js */ `
        console.log("ENTRY");
      `,
    },
    runtimeFiles: {
      "/bunfig.toml": `
preload = ["./preload.ts"]
      `,
      "/preload.ts": `
console.log("PRELOAD");
      `,
    },
    run: {
      stdout: "ENTRY",
      setCwd: true,
    },
  });

  // Test that both flags can be disabled together without interference
  itBundled("compile/AutoloadBothDisabled", {
    compile: {
      autoloadDotenv: false,
      autoloadBunfig: false,
    },
    files: {
      "/entry.ts": /* js */ `
        console.log(process.env.TEST_VAR || "not found");
        console.log("ENTRY");
      `,
    },
    runtimeFiles: {
      "/.env": `TEST_VAR=from_dotenv`,
      "/bunfig.toml": `
preload = ["./preload.ts"]
      `,
      "/preload.ts": `
console.log("PRELOAD");
      `,
    },
    run: {
      stdout: "not found\nENTRY",
      setCwd: true,
    },
  });

  // Test that tsconfig.json paths are loaded at runtime when autoloadTsconfig: true
  // Uses a dynamic import path that the bundler cannot resolve at compile time
  itBundled("compile/AutoloadTsconfigPathsEnabled", {
    compile: {
      autoloadTsconfig: true,
    },
    files: {
      "/entry.ts": /* ts */ `
        // Use a dynamic path that can't be resolved at compile time
        // This forces runtime resolution using the runtime tsconfig.json
        const modulePath = "@utils/" + "helper";
        import(modulePath)
          .then(m => console.log(m.default))
          .catch(e => console.log("import-failed: " + e.message));
      `,
    },
    runtimeFiles: {
      "/tsconfig.json": JSON.stringify({
        compilerOptions: {
          baseUrl: ".",
          paths: {
            "@utils/*": ["./src/utils/*"],
          },
        },
      }),
      "/src/utils/helper.ts": `export default "helper-from-tsconfig-paths";`,
    },
    run: {
      stdout: "helper-from-tsconfig-paths",
      setCwd: true,
    },
  });

  // Test that tsconfig.json paths are NOT loaded when autoloadTsconfig: false (default)
  // The import should fail because @utils/helper cannot be resolved without tsconfig paths
  itBundled("compile/AutoloadTsconfigPathsDisabled", {
    compile: {
      autoloadTsconfig: false,
    },
    files: {
      "/entry.ts": /* ts */ `
        // Without runtime tsconfig.json, @utils/helper cannot be resolved
        const modulePath = "@utils/" + "helper";
        import(modulePath)
          .then(m => console.log(m.default))
          .catch(() => console.log("import-failed-as-expected"));
      `,
    },
    runtimeFiles: {
      "/tsconfig.json": JSON.stringify({
        compilerOptions: {
          baseUrl: ".",
          paths: {
            "@utils/*": ["./src/utils/*"],
          },
        },
      }),
      "/src/utils/helper.ts": `export default "helper-from-tsconfig-paths";`,
    },
    run: {
      stdout: "import-failed-as-expected",
      setCwd: true,
    },
  });

  // Test that package.json exports are loaded at runtime when autoloadPackageJson: true
  // Uses a dynamic import path that the bundler cannot resolve at compile time
  itBundled("compile/AutoloadPackageJsonExportsEnabled", {
    compile: {
      autoloadPackageJson: true,
    },
    files: {
      "/entry.js": /* js */ `
        // Use a dynamic path that can't be resolved at compile time
        const pkgName = "my-runtime-pkg";
        const subpath = "utils";
        import(pkgName + "/" + subpath)
          .then(m => console.log(m.default))
          .catch(e => console.log("import-failed: " + e.message));
      `,
    },
    runtimeFiles: {
      "/node_modules/my-runtime-pkg/package.json": JSON.stringify({
        name: "my-runtime-pkg",
        exports: {
          "./utils": "./lib/utilities.js",
        },
      }),
      "/node_modules/my-runtime-pkg/lib/utilities.js": `export default "utilities-from-package-exports";`,
    },
    run: {
      stdout: "utilities-from-package-exports",
      setCwd: true,
    },
  });

  // Test that package.json exports are NOT loaded when autoloadPackageJson: false (default)
  // The import should fail because my-runtime-pkg/utils cannot be resolved without package.json exports
  itBundled("compile/AutoloadPackageJsonExportsDisabled", {
    compile: {
      autoloadPackageJson: false,
    },
    files: {
      "/entry.js": /* js */ `
        // Without runtime package.json, my-runtime-pkg/utils cannot be resolved
        const pkgName = "my-runtime-pkg";
        const subpath = "utils";
        import(pkgName + "/" + subpath)
          .then(m => console.log(m.default))
          .catch(() => console.log("import-failed-as-expected"));
      `,
    },
    runtimeFiles: {
      "/node_modules/my-runtime-pkg/package.json": JSON.stringify({
        name: "my-runtime-pkg",
        exports: {
          "./utils": "./lib/utilities.js",
        },
      }),
      "/node_modules/my-runtime-pkg/lib/utilities.js": `export default "utilities-from-package-exports";`,
    },
    run: {
      stdout: "import-failed-as-expected",
      setCwd: true,
    },
  });

  // Test that autoloadBunfig: false works with execArgv (regression test for #25640)
  // When execArgv is present, bunfig should still be disabled if autoloadBunfig: false
  itBundled("compile/AutoloadBunfigDisabledWithExecArgv", {
    compile: {
      autoloadBunfig: false,
      execArgv: ["--smol"],
    },
    files: {
      "/entry.ts": /* js */ `
        console.log("ENTRY");
      `,
    },
    runtimeFiles: {
      "/bunfig.toml": `
preload = ["./preload.ts"]
      `,
      "/preload.ts": `
console.log("PRELOAD");
      `,
    },
    run: {
      // When bunfig is disabled, preload should NOT execute even with execArgv
      stdout: "ENTRY",
      setCwd: true,
    },
  });

  // Test that autoloadBunfig: true with execArgv still loads bunfig
  itBundled("compile/AutoloadBunfigEnabledWithExecArgv", {
    compile: {
      autoloadBunfig: true,
      execArgv: ["--smol"],
    },
    files: {
      "/entry.ts": /* js */ `
        console.log("ENTRY");
      `,
    },
    runtimeFiles: {
      "/bunfig.toml": `
preload = ["./preload.ts"]
      `,
      "/preload.ts": `
console.log("PRELOAD");
      `,
    },
    run: {
      stdout: "PRELOAD\nENTRY",
      setCwd: true,
    },
  });

  // Test that both tsconfig and package.json can be enabled together
  itBundled("compile/AutoloadBothTsconfigAndPackageJson", {
    compile: {
      autoloadTsconfig: true,
      autoloadPackageJson: true,
    },
    files: {
      "/entry.ts": /* ts */ `
        // Both imports require runtime config files
        const tsconfigPath = "@utils/" + "helper";
        const pkgPath = "runtime-pkg/" + "utils";
        Promise.all([import(tsconfigPath), import(pkgPath)])
          .then(([helper, utils]) => console.log(helper.default + " " + utils.default))
          .catch(e => console.log("import-failed: " + e.message));
      `,
    },
    runtimeFiles: {
      "/tsconfig.json": JSON.stringify({
        compilerOptions: {
          baseUrl: ".",
          paths: {
            "@utils/*": ["./src/utils/*"],
          },
        },
      }),
      "/src/utils/helper.ts": `export default "tsconfig-helper";`,
      "/node_modules/runtime-pkg/package.json": JSON.stringify({
        name: "runtime-pkg",
        exports: {
          "./utils": "./lib/utils.js",
        },
      }),
      "/node_modules/runtime-pkg/lib/utils.js": `export default "package-utils";`,
    },
    run: {
      stdout: "tsconfig-helper package-utils",
      setCwd: true,
    },
  });
});

const refusal =
  "error: a program with setuid, setgid or file capabilities accepts an IPC channel only from a parent with the same effective user and group, unless root starts it as root\n";
const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");

describe.skipIf(!cc || !canMakeSetgid())("a setgid executable", () => {
  const planted = `console.log("planted");`;
  let dir: ReturnType<typeof tempDir>;
  let program: string;

  beforeAll(async () => {
    dir = tempDir("compile-setgid", {
      "build/worker.js": `postMessage("embedded worker");`,
      "build/library.c": `int answer(void) { return 42; }`,
      "build/planted.c": `#include <unistd.h>
        __attribute__((constructor)) static void planted(void) { write(1, "planted\\n", 8); }`,
      "build/entry.js": /* js */ `
        import { cc, dlopen } from "bun:ffi";
        import { fork } from "node:child_process";
        import library from "./library.so" with { type: "file" };
        const [action, name] = process.argv.slice(2);
        const load = load => { try { load(); } catch (error) { console.log(error.code); } };
        if (process.send) process.send(require("node:cluster").isWorker ? "worker" : "forked", () => process.disconnect());
        else if (action === "require") load(() => require(name));
        else if (action === "import") await import(name).catch(error => console.log(error.code));
        else if (action === "data")
          await import("data:text/javascript,import " + JSON.stringify(name)).catch(error => console.log(error.code));
        else if (action === "worker") {
          const worker = new Worker(name);
          worker.onmessage = ({ data }) => (console.log(data), worker.terminate());
          worker.onerror = () => console.log("no worker");
        }
        else if (action === "env") console.log(name, process.env[name]);
        else if (action === "extra-ca") console.log(require("node:tls").getCACertificates("extra").length);
        else if (action === "warn") process.emitWarning("warning");
        else if (action === "fork") fork(process.argv[1]).on("message", message => console.log(message));
        else if (action === "fork-advanced") fork(process.argv[1], { serialization: "advanced" }).on("message", message => console.log(message));
        else if (action === "fork-file") fork(name).on("exit", code => console.log("exit", code));
        else if (action === "exec-path") console.log(process.execPath === name);
        else if (action === "vm") {
          const vm = require("node:vm");
          const importModuleDynamically = vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER;
          await vm.runInThisContext("import(" + JSON.stringify(name) + ")", { importModuleDynamically }).catch(error => console.log(error.code));
        }
        else if (action === "eval-worker") {
          const options = { eval: true, execArgv: process.argv.slice(4) };
          new (require("node:worker_threads").Worker)("import(" + JSON.stringify(name) + ")", options).on("error", error => console.log(error.code));
        }
        else if (action === "node:ffi") load(() => console.log(require("node:ffi").dlopen(name ?? library, { answer: { return: "i32" } }).functions.answer()));
        else if (action === "cluster") require("node:cluster").fork().on("message", message => console.log(message));
        else if (action === "pass-on")
          process.exitCode = await Bun.spawn([process.execPath, name], { ipc() {}, stdio: ["ignore", "inherit", "inherit"] }).exited;
        else if (action === "listen") require("node:net").createServer().listen(name, () => console.log("listening"));
        else if (action === "fetch") console.log(await (await fetch(name)).text());
        else if (action === "library")
          console.log(dlopen(library, { answer: { returns: "int" } }).symbols.answer(), require("node:os").tmpdir());
        else if (action === "dlopen") load(() => console.log(dlopen(name, { answer: { returns: "int" } }).symbols.answer()));
        else if (action === "process.dlopen") load(() => process.dlopen({ exports: {} }, name));
        else if (action === "bun:sqlite") load(() => new (require("bun:sqlite").Database)().loadExtension(name));
        else if (action === "node:sqlite")
          load(() => new (require("node:sqlite").DatabaseSync)(":memory:", { allowExtension: true }).loadExtension(name));
        else if (action === "cc") load(() => console.log(cc({ source: name, symbols: { answer: { returns: "int" } } }).symbols.answer()));
        else if (action === "compile-cache") console.log(require("node:module").enableCompileCache(name).message);
        else if (action === "proxy") console.log(await (await fetch("http://example.test/", { proxy: name })).text());
        else console.log("program");
      `,
      "trusted/module.js": `console.log("absolute");`,
      "empty": {},
      "tmp": {},
      "preload.js": planted,
      "ca.pem": tls.cert,
      "bunfig/bunfig.toml": `preload = ["../preload.js"]`,
      "dotenv/.env": "FROM_FILE=1",
      "tsconfig/tsconfig.json": `{ "compilerOptions": { "paths": { "*/module.js": ["../preload.js"] } } }`,
      "modules/node_modules/planted/index.js": planted,
      "modules/planted.js": planted,
      "config/node.config.json": `{ "nodeOptions": { "require": ["../preload.js"] } }`,
      "home/.node_modules/planted/index.js": planted,
      "home/.node_libraries/planted/index.js": planted,
      "node-link": {},
    });
    const cwd = join(String(dir), "build");
    program = join(String(dir), "program");
    for (const cmd of [
      [cc!, "-shared", "-fPIC", "-o", "library.so", "library.c"],
      [cc!, "-shared", "-fPIC", "-o", "planted.so", "planted.c"],
      [bunExe(), "build", "--compile", "--compile-autoload-tsconfig", "entry.js", "worker.js", "--outfile", program],
    ]) {
      await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stdout: "ignore", stderr: "inherit" });
      expect(await proc.exited).toBe(0);
    }
    makeSetgid(program);
  });
  afterAll(() => dir?.[Symbol.dispose]());

  async function run(cwd: string, args: string[], env: Record<string, string> = {}, argv0?: string) {
    const fill = (text: string) => text.replaceAll("<dir>", String(dir));
    await using proc = Bun.spawn({
      cmd: [program, ...args.map(fill)],
      argv0,
      cwd: join(String(dir), cwd),
      env: {
        ...bunEnv,
        // The program removes BUN_DESTRUCT_VM_ON_EXIT, so what is alive at exit looks leaked.
        ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=0"].filter(Boolean).join(":"),
        ...Object.fromEntries(Object.entries(env).map(([name, value]) => [name, fill(value)])),
      },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  // Also covers the rows that test/aot/runner-suites.programs.txt expects to fail with another error.
  const ranPlantedCode: string[][] = [];
  afterAll(() => expect(ranPlantedCode).toEqual([]));

  test.concurrent.each([
    ["empty", [], { BUN_OPTIONS: "--preload <dir>/preload.js" }, "program"],
    ["empty", [], { BUN_JSC_dumpOptions: "1" }, "program"],
    ["empty", [], { NODE_OPTIONS: "--require <dir>/preload.js" }, "program"],
    ["bunfig", [], {}, "program"],
    [
      "config",
      ["--experimental-default-config-file"],
      { NODE_OPTIONS: "--experimental-default-config-file" },
      "program",
    ],
    ["empty", ["require", "planted"], { HOME: "<dir>/home" }, "MODULE_NOT_FOUND"],
    ["modules", ["vm", "planted"], { NODE_NO_WARNINGS: "1" }, "ERR_MODULE_NOT_FOUND"],
    ["modules", ["vm", "./planted.js"], { NODE_NO_WARNINGS: "1" }, "ERR_MODULE_NOT_FOUND"],
    ["modules", ["eval-worker", "planted"], {}, "ERR_MODULE_NOT_FOUND"],
    ["modules", ["eval-worker", "./planted.js", "--input-type=commonjs"], {}, "ERR_MODULE_NOT_FOUND"],
    ["modules", ["eval-worker", "./planted.js", "--input-type=module"], {}, "ERR_MODULE_NOT_FOUND"],
    ["build", ["node:ffi", "./planted.so"], { NODE_NO_WARNINGS: "1" }, "ERR_FFI_CALL_FAILED"],
    ["dotenv", ["env", "FROM_FILE"], {}, "FROM_FILE undefined"],
    ["empty", ["require", "planted"], { NODE_PATH: "<dir>/modules" }, "MODULE_NOT_FOUND"],
    ["modules", ["require", "planted"], {}, "MODULE_NOT_FOUND"],
    ["modules", ["require", "./planted.js"], {}, "MODULE_NOT_FOUND"],
    ["tsconfig", ["require", "<dir>/trusted/module.js"], {}, "absolute"],
    ["modules", ["import", "planted"], {}, "ERR_MODULE_NOT_FOUND"],
    ["modules", ["data", "planted"], {}, "ERR_MODULE_NOT_FOUND"],
    ["modules", ["worker", "./planted.js"], {}, "no worker"],
    ["build", ["dlopen", "library.so"], {}, "ERR_DLOPEN_FAILED"],
    ["build", ["dlopen", "./planted.so"], {}, "ERR_DLOPEN_FAILED"],
    ["build", ["process.dlopen", "./planted.so"], {}, "ERR_DLOPEN_FAILED"],
    ["build", ["bun:sqlite", "./planted.so"], {}, "ERR_DLOPEN_FAILED"],
    ["build", ["node:sqlite", "./planted.so"], {}, "ERR_LOAD_SQLITE_EXTENSION"],
    ["empty", ["cc", "<dir>/build/library.c"], {}, "ERR_FFI_CC_DISABLED"],
    [
      "empty",
      ["compile-cache", "<dir>/cache-of-caller"],
      {},
      "Disabled under setuid, setgid and file capabilities, or with BUN_UNTRUSTED_CALLER set",
    ],
    ["empty", ["extra-ca"], { NODE_EXTRA_CA_CERTS: "<dir>/ca.pem" }, "0"],
    ...[
      ...["BUN_OPTIONS", "NODE_OPTIONS", "NODE_TLS_REJECT_UNAUTHORIZED", "SSL_CERT_DIR", "https_proxy", "TMP"],
      ...["NODE_UNIQUE_ID", "NODE_V8_COVERAGE", "NODE_REPL_EXTERNAL_MODULE", "NODE_REPL_HISTORY", "NODE_TEST_CONTEXT"],
      ...["NODE_USE_ENV_PROXY", "NODE_ICU_DATA", "OPENSSL_CONF", "OPENSSL_MODULES", "BUN_INTERNAL_WATCHER_FD"],
      ...["AWS_ENDPOINT", "S3_ENDPOINT", "REDIS_URL", "DATABASE_URL", "PGHOST", "GIT_SSH", "npm_config_registry"],
      ...["BASH_ENV", "BASH_FUNC_id()", "ENV", "SHELLOPTS", "PYTHONPATH", "PERL5OPT", "GCONV_PATH"],
      ...["_JAVA_OPTIONS", "JDK_JAVA_OPTIONS", "JAVA_TOOL_OPTIONS", "CLASSPATH", "GEM_PATH", "LUA_INIT", "PHPRC"],
      ...["GOFLAGS", "GOPROXY", "GOTOOLCHAIN", "CGO_LDFLAGS", "CARGO_HOME", "RUSTC_WRAPPER", "RUSTUP_HOME"],
      ...["DENO_DIR", "REQUESTS_CA_BUNDLE", "HGRCPATH", "CLOUDSDK_PYTHON", "COREPACK_HOME", "GNUPGHOME", "KUBECONFIG"],
      ...["CC", "MAKEFLAGS", "SHELL", "EDITOR", "XDG_CONFIG_HOME", "SSLKEYLOGFILE", "NAPI_RS_NATIVE_LIBRARY_PATH"],
      ...["GSS_MECH_CONFIG", "GSSAPI_MECH_CONF", "SASL_PATH", "SASL_CONF_PATH"],
      ...["LDAPCONF", "LDAPRC", "LDAPTLS_REQCERT"],
    ].map(name => ["empty", ["env", name], { [name]: "--smol" }, name + " undefined"]),
  ] as [string, string[], Record<string, string>, string][])(
    "takes nothing from its caller: in %s, %j, %j",
    async (cwd, args, env, expected) => {
      const result = await run(cwd, args, env);
      if (result.stdout.includes("planted")) ranPlantedCode.push(args);
      expect(result).toEqual({ stdout: expected + "\n", stderr: "", exitCode: 0 });
    },
  );

  test.concurrent.each([
    [["require", "<dir>/trusted/module.js"], {}, "absolute"],
    [["dlopen", "<dir>/build/library.so"], {}, "42"],
    [["require", "node:fs"], {}, ""],
    [["data", "node:fs"], {}, ""],
    [["worker", "./worker.js"], {}, "embedded worker"],
    [["fork"], {}, "forked"],
    [["fork-advanced"], {}, "forked"],
    [["cluster"], {}, "worker"],
    [["node:ffi", "<dir>/build/library.so"], { NODE_NO_WARNINGS: "1" }, "42"],
    [[], { BUN_BE_BUN: "0" }, "program"],
    [["env", "NODE_ENV"], { NODE_ENV: "production" }, "NODE_ENV production"],
    [["env", "OWN"], { OWN: "1" }, "OWN 1"],
    [["env", "GOAL"], { GOAL: "1" }, "GOAL 1"],
  ] as [string[], Record<string, string>, string][])("still does %j", async (args, env, expected) => {
    const { stdout, ...rest } = await run("empty", args, env);
    expect({ stdout: stdout.trim(), ...rest }).toEqual({ stdout: expected, stderr: "", exitCode: 0 });
  });

  const relativePathError = (what: string) => ({
    stdout: "",
    stderr: expect.stringContaining(`error: the path of ${what} must be absolute`),
    exitCode: 1,
  });
  const printed = (stdout: string) => ({ stdout, stderr: "", exitCode: 0 });
  test.concurrent.each([
    ["--preload ./planted.js", relativePathError(`the preload "./planted.js"`)],
    ["--require planted", relativePathError(`the preload "planted"`)],
    ["--config=named.toml", relativePathError("--config")],
    ["--tsconfig-override=tsconfig.json", relativePathError("--tsconfig-override")],
    ["--redirect-warnings=out", relativePathError("--redirect-warnings")],
    ["--tls-keylog=out", relativePathError("--tls-keylog")],
    ["--trace-events-enabled", relativePathError("--trace-event-file-pattern")],
    ["--cpu-prof --cpu-prof-dir=out --cpu-prof-name=<dir>/out", relativePathError("--cpu-prof-dir")],
    ["--heap-prof --heap-prof-name=out", relativePathError("--heap-prof-dir")],
    [
      "--cpu-prof --cpu-prof-dir=<dir> --heap-prof --heap-prof-name=<dir>/heap --redirect-warnings=<dir>/warnings --trace-events-enabled --trace-event-file-pattern=<dir>/trace",
      printed("undefined undefined\n"),
    ],
    ["--trace_events_enabled", relativePathError("--trace-event-file-pattern")],
    ["--tls_keylog=out", relativePathError("--tls-keylog")],
    ["--env-file-if-exists=.env", relativePathError("--env-file-if-exists")],
    ["--experimental-loader=./planted.js", relativePathError("--experimental-loader")],
    ["--loader planted", relativePathError("--experimental-loader")],
    ["--experimental-package-map=map.json", relativePathError("--experimental-package-map")],
    ["--localstorage-file=out", relativePathError("--localstorage-file")],
    ["--permission --allow-fs-read=* --allow-fs-write=.", relativePathError("--allow-fs-write")],
    ["--permission --allow-fs-read=.", relativePathError("--allow-fs-read")],
    ["--cpu-prof --diagnostic-dir=out", relativePathError("--diagnostic-dir")],
    ["--heapsnapshot-signal=SIGUSR2", relativePathError("--diagnostic-dir")],
    ["--heapsnapshot-near-heap-limit=1", relativePathError("--diagnostic-dir")],
    ["--report-signal=SIGUSR2", relativePathError("--report-dir")],
    ["--report-uncaught-exception --report-filename=out", relativePathError("--report-dir")],
    ["--report-on-fatalerror --report-directory=out --report-filename=<dir>/out", relativePathError("--report-dir")],
    ["--experimental-loader=<dir>/hooks.mjs --import ./planted.js", relativePathError(`the preload "./planted.js"`)],
    [
      "--diagnostic-dir=<dir> --cpu-prof --heapsnapshot-signal=SIGUSR2 --report-on-fatalerror --report-dir=<dir> --localstorage-file=:memory: --loader=.x:js --env-file-if-exists=<dir>/trusted.env",
      printed("undefined trusted\n"),
    ],
    ["--report-on-signal --report-filename=stderr", printed("undefined undefined\n")],
    ["--config=<dir>/named.toml", relativePathError(`the preload "./planted.js"`)],
    ["--env-file=<dir>/trusted.env,.env", relativePathError("--env-file")],
    ["--env-file=<dir>/trusted.env", printed("undefined trusted\n")],
    // The parser stops at the number, and process.execArgv does not.
    ["--max-old-space-size 4096 --tls-keylog out", relativePathError("--tls-keylog")],
    ["--max-old-space-size 4096 --trace-events-enabled", relativePathError("--trace-event-file-pattern")],
    // The last word is the value of the flag before it.
    [
      "--trace-event-categories --trace-event-file-pattern=<dir>/trace",
      relativePathError("--trace-event-file-pattern"),
    ],
    [
      "--trace-events-enabled --stack-trace-limit --trace-event-file-pattern=<dir>/trace",
      relativePathError("--trace-event-file-pattern"),
    ],
    [
      "--preload <dir>/trusted.js --import node:fs --import data:text/javascript,0",
      printed("trusted\nundefined undefined\n"),
    ],
  ])("takes no file from its caller for the built-in %s", async (flags, expected) => {
    using dir = tempDir("compile-setgid-flags", {
      "entry.js": "console.log(process.env.OF_CALLER, process.env.OF_PROGRAM);",
      "trusted.js": `console.log("trusted");`,
      "trusted.env": "OF_PROGRAM=trusted",
      "hooks.mjs": `export const resolve = (specifier, context, next) => next(specifier, context);`,
      "named.toml": `preload = ["./planted.js"]`,
      "caller/named.toml": `preload = ["./planted.js"]`,
      "caller/planted.js": planted,
      "caller/node_modules/planted/index.js": planted,
      "caller/.env": "OF_CALLER=planted\nOF_PROGRAM=planted",
    });
    const execArgv = "--compile-exec-argv=" + flags.replaceAll("<dir>", String(dir));
    const cmd = [bunExe(), "build", "--compile", execArgv, "entry.js", "--outfile", "program"];
    await using build = Bun.spawn({ cmd, cwd: String(dir), env: bunEnv, stdout: "ignore", stderr: "inherit" });
    expect(await build.exited).toBe(0);
    makeSetgid(join(String(dir), "program"));
    await using proc = Bun.spawn({
      cmd: [join(String(dir), "program")],
      cwd: join(String(dir), "caller"),
      env: { ...bunEnv, ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=0"].filter(Boolean).join(":") },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual(expected);
  });

  // dyld restricts a setgid process itself, but not the Bun that it starts.
  test.concurrent("starts a Bun that loads no library of the caller by its name", async () => {
    using cwd = tempDir("compile-setgid-library", {});
    for (const name of ["planted.so", "libsqlite3.dylib"]) {
      copyFileSync(join(String(dir), "build", "planted.so"), join(String(cwd), name));
    }
    const script = `
      try { require("bun:ffi").dlopen("planted.so", { answer: { returns: "int" } }); } catch (error) { console.log(error.code); }
      console.log(typeof process.versions.sqlite, new (require("bun:sqlite").Database)().query("select 1 as one").get().one);
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      cwd: String(cwd),
      env: { ...bunEnv, BUN_UNTRUSTED_CALLER: "4294967294:0" },
      stderr: "ignore",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect({ stdout, exitCode }).toEqual({ stdout: "ERR_DLOPEN_FAILED\nstring 1\n", exitCode: 0 });
  });

  test.concurrent("writes no file that the environment names", async () => {
    const env = {
      NODE_REDIRECT_WARNINGS: "<dir>/warnings.txt",
      NODE_COMPILE_CACHE: "<dir>/cache",
      NODE_V8_COVERAGE: "<dir>/coverage",
    };
    const { stderr, exitCode } = await run("empty", ["warn"], env);
    expect(stderr).toContain("Warning: warning");
    expect(["warnings.txt", "cache", "coverage"].filter(name => existsSync(join(String(dir), name)))).toEqual([]);
    expect(exitCode).toBe(0);
  });

  test.concurrent("does not open the inspector for its caller", async () => {
    const result = await run("empty", [], { BUN_INSPECT: "ws+unix://<dir>/inspector.sock" });
    expect(result).toEqual({ stdout: "program\n", stderr: "", exitCode: 0 });
    expect(existsSync(join(String(dir), "inspector.sock"))).toBe(false);
  });

  async function runWithBuiltInFlags(flags: string, entry: string) {
    using dir = tempDir("compile-setgid-inspect", { "entry.js": entry, "child.js": "" });
    const cwd = String(dir);
    flags = flags.replaceAll("<dir>", cwd);
    const cmd = [bunExe(), "build", "--compile", "--compile-exec-argv=" + flags, "entry.js", "--outfile", "program"];
    await using build = Bun.spawn({ cmd, cwd, env: bunEnv, stdout: "ignore", stderr: "inherit" });
    expect(await build.exited).toBe(0);
    makeSetgid(join(cwd, "program"));
    await using proc = Bun.spawn({
      cmd: [join(cwd, "program")],
      cwd,
      env: { ...bunEnv, ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=0"].filter(Boolean).join(":") },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  test.concurrent.each([
    ["--inspect", "--inspect"],
    ["--inspect=127.0.0.1:0", "--inspect"],
    ["--max-old-space-size 4096 --inspect-wait=unix:s", "--inspect-wait"],
    ["--inspect-brk=fd:3", "--inspect-brk"],
    ["--inspect_brk", "--inspect-brk"],
    ["--inspect_brk-node=0", "--inspect-brk-node"],
  ])("forks no other program with the built-in %s", async (flags, name) => {
    const entry = `
      const child = require("node:child_process").fork("child.js", { execPath: ${JSON.stringify(bunExe())}, stdio: "ignore" });
      console.log(child.spawnargs.slice(1).join(" "));
      child.kill("SIGKILL");
    `;
    expect(await runWithBuiltInFlags(flags, entry)).toEqual({
      stdout: "",
      stderr: `error: ${name} can't be used under setuid, setgid and file capabilities, or with BUN_UNTRUSTED_CALLER set\n`,
      exitCode: 1,
    });
  });

  test.concurrent("runs no tests of its caller with the built-in --test", async () => {
    expect(await runWithBuiltInFlags("--test", "")).toEqual({
      stdout: "",
      stderr:
        "error: --test can't be used under setuid, setgid and file capabilities, or with BUN_UNTRUSTED_CALLER set\n",
      exitCode: 1,
    });
  });

  test.concurrent("resolves nothing from the folder of its caller for a hook that leaves out the parent", async () => {
    const hook = "export const resolve = (specifier, _, next) => next(specifier, { parentURL: undefined });";
    const flags = "--no-warnings --experimental-loader=data:text/javascript," + encodeURIComponent(hook);
    const entry = `await import(["./child", "js"].join(".")).catch(error => console.log(error.code));`;
    expect(await runWithBuiltInFlags(flags, entry)).toEqual(printed("ERR_MODULE_NOT_FOUND\n"));
  });

  test.concurrent("writes no profile of a Worker to the folder of its caller", async () => {
    const entry = `
      new (require("node:worker_threads").Worker)("", { eval: true }).on("exit", () => {
        console.log(require("node:fs").readdirSync(".").filter(name => name.endsWith("profile")));
      });
    `;
    const flags = "--cpu-prof --cpu-prof-name=<dir>/cpu";
    expect(await runWithBuiltInFlags(flags, entry)).toEqual(printed("[]\n"));
  });

  test.concurrent("loads no library of a virtual file system from a copy that its caller owns", async () => {
    const entry = `
      const vfs = require("node:vfs").create();
      vfs.writeFileSync("/planted.node", require("node:fs").readFileSync(${JSON.stringify(`${dir}/build/planted.so`)}));
      const path = vfs.mount() + "/planted.node";
      try { process.dlopen({ exports: {} }, path); } catch (error) { console.log(error.code); }
      try { require("node:ffi").dlopen(path, {}); } catch (error) { console.log(error.code); }
    `;
    expect(await runWithBuiltInFlags("--experimental-vfs --no-warnings", entry)).toEqual(
      printed("ERR_DLOPEN_FAILED\nERR_DLOPEN_FAILED\n"),
    );
  });

  test.concurrent.each(["--inspect-port 9230", "--title --inspector", "--inspect-publish-uid=stderr"])(
    "keeps the built-in %s, and can open the inspector itself",
    async flags => {
      const entry = `
        const inspector = require("node:inspector");
        inspector.open(0);
        console.log(JSON.stringify(process.execArgv), !!inspector.url());
        inspector.close();
      `;
      const { stdout, exitCode } = await runWithBuiltInFlags(flags, entry);
      expect({ stdout, exitCode }).toEqual({ stdout: JSON.stringify(flags.split(" ")) + " true\n", exitCode: 0 });
    },
  );

  test.concurrent("does not send requests through the proxy of its caller", async () => {
    await using origin = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("origin") });
    await using proxy = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("proxy") });
    const env = { HTTP_PROXY: proxy.url.href, http_proxy: proxy.url.href, NO_PROXY: "", no_proxy: "" };
    expect(await run("empty", ["fetch", origin.url.href], env)).toEqual({
      stdout: "origin\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("does not leave out its own proxy for its caller", async () => {
    await using proxy = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("proxy") });
    const result = await run("empty", ["proxy", proxy.url.href], { NO_PROXY: "*", no_proxy: "*" });
    expect(result).toEqual({ stdout: "proxy\n", stderr: "", exitCode: 0 });
  });

  test.concurrent.skipIf(!isLinux)("loads an embedded library from no file that its caller owns", async () => {
    const result = await run("empty", ["library"], { BUN_TMPDIR: "<dir>/tmp", TMP: "<dir>/tmp" });
    expect(result).toEqual({ stdout: "42 /tmp\n", stderr: "", exitCode: 0 });
    expect(readdirSync(join(String(dir), "tmp"))).toEqual([]);
    expect(await run("empty", ["node:ffi"], { NODE_NO_WARNINGS: "1" })).toEqual(printed("42\n"));
  });

  const beBunError =
    "error: BUN_BE_BUN can't be used under setuid, setgid and file capabilities, or with BUN_UNTRUSTED_CALLER set\n";
  test.concurrent.each(["1", "true", "yes"])("is not bun with BUN_BE_BUN=%s", async BUN_BE_BUN => {
    expect(await run("empty", ["-e", planted], { BUN_BE_BUN })).toEqual({
      stdout: "",
      stderr: beBunError,
      exitCode: 1,
    });
  });

  test.concurrent("starts a child that is not bun either, as after setuid(0)", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", planted],
      cwd: join(String(dir), "empty"),
      env: { ...bunEnv, BUN_BE_BUN: "1", BUN_UNTRUSTED_CALLER: "4294967294:0" },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "", stderr: beBunError, exitCode: 1 });
  });

  test.concurrent("runs no file of its caller for fork()", async () => {
    expect(await run("modules", ["fork-file", "./planted.js"])).toEqual({
      stdout: "exit 1\n",
      stderr: beBunError,
      exitCode: 0,
    });
  });

  test.concurrent("is not node under that name", async () => {
    symlinkSync(program, join(String(dir), "node-link", "node"));
    const env = { PATH: "<dir>/node-link" };
    expect(await run("empty", ["-e", planted], env, "node")).toEqual(printed("program\n"));
    expect(await run("empty", ["exec-path", "<dir>/program"], env, "node")).toEqual(printed("true\n"));
  });

  test.concurrent.each(["json", "advanced"] as const)(
    "is no child of its caller, unless that is root: %s",
    async serialization => {
      const messages: unknown[] = [];
      await using proc = Bun.spawn({
        cmd: [program],
        env: { ...bunEnv, NODE_UNIQUE_ID: "1" },
        ipc: message => messages.push(message),
        serialization,
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ messages: messages.length > 0, stdout, stderr, exitCode }).toEqual(
        isRoot
          ? { messages: true, stdout: "", stderr: "", exitCode: 0 }
          : { messages: false, stdout: "", stderr: refusal, exitCode: 1 },
      );
    },
  );

  test.concurrent("starts at no module that an argument of its caller names", async () => {
    expect(await run("empty", ["pass-on", "--bun-fork=/$bunfs/root/worker.js"])).toEqual({
      stdout: "",
      stderr:
        "error: fork() starts only the entry point of an executable under setuid, setgid and file capabilities, or with BUN_UNTRUSTED_CALLER set\n",
      exitCode: 1,
    });
  });

  test.concurrent.skipIf(!isLinux)("is no child of who connects to a program with its group", async () => {
    using sockets = tempDir("setgid-socket", {});
    const path = join(String(sockets), "s");
    await using server = Bun.spawn({ cmd: [program, "listen", path], env: bunEnv, stdout: "pipe" });
    await server.stdout.getReader().read();
    const socket = connect(path);
    await once(socket, "connect");
    await using proc = Bun.spawn({
      cmd: [program],
      env: { ...bunEnv, NODE_CHANNEL_FD: "3" },
      stdio: ["ignore", "pipe", "pipe", (socket as any)._handle.fd],
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    socket.destroy();
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "", stderr: refusal, exitCode: 1 });
  });
});

describe.skipIf(!isRoot || !cc || !canMakeSetgid())("an executable that another user starts", () => {
  const setcap = Bun.which("setcap");
  let dir: ReturnType<typeof tempDir>;
  beforeAll(async () => {
    dir = tempDir("compile-privileges", {
      "entry.js": /* js */ `
        import { cc, dlopen } from "bun:ffi";
        import library from "./library.so" with { type: "file" };
        const seen = [process.env.BUN_OPTIONS];
        if (process.argv[2] === "library") {
          dlopen(library, { answer: { returns: "int" } });
          seen.push(require("node:fs").readFileSync("/proc/self/maps", "utf8").includes("/memfd:"));
        } else if (process.geteuid() === 0) {
          process.setuid(0);
          try { cc({ source: "none.c" }); } catch (error) { seen.push(error.code); }
          process.seteuid(65534);
          dlopen(library, { answer: { returns: "int" } });
          process.seteuid(0);
          seen.push(require("node:fs").readFileSync("/proc/self/maps", "utf8").includes("/memfd:"));
        }
        console.log(seen.map(String).join());
      `,
      "library.c": `int answer(void) { return 42; }`,
      "starter.js": /* js */ `
        const program = process.execPath;
        if (process.argv[2] === "child") console.log(process.env.FROM_FILE, process.env.DATABASE_URL);
        else if (process.argv[2] === "parent")
          process.exitCode = await Bun.spawn([process.argv[3], "child"], { ipc() {}, stdio: ["ignore", "inherit", "inherit"] }).exited;
        else if (program.endsWith("/first-of-chain")) {
          process.setuid(0);
          Bun.spawnSync(["../second-of-chain"], { stdout: "inherit" });
        } else if (program.endsWith("/second-of-chain"))
          Bun.spawnSync(["../starter", "child"], { gid: process.getgid(), stdout: "inherit" });
        else if (process.geteuid() !== 0) {
          console.log(await Bun.spawn([program, "child"], { ipc() {} }).stdout.text());
        } else {
          process.setuid(0);
          const start = (options, cmd = [program, "child"]) => console.log(Bun.spawnSync(cmd, options).stdout.toString().trim());
          const DATABASE_URL = "given";
          start({ env: { ...process.env, DATABASE_URL } });
          start({ env: { DATABASE_URL } });
          start({ env: { DATABASE_URL } }, ["/bin/sh", "-c", '"$0" child', program]);
          start({ env: { DATABASE_URL, BUN_UNTRUSTED_CALLER: "" } });
          start({ env: { DATABASE_URL }, uid: 65534, gid: 65534 }, ["../starter", "child"]);
          process.execve(program, [program, "child"], { DATABASE_URL });
        }
      `,
      "caller/bunfig.toml": `preload = ["./planted.js"]`,
      "caller/planted.js": `process.env.DATABASE_URL = "planted";`,
      "caller/.env": "FROM_FILE=1",
    });
    execFileSync(cc!, ["-shared", "-fPIC", "-o", "library.so", "library.c"], { cwd: String(dir) });
    for (const [entry, outfile] of [
      ["entry.js", "program"],
      ["starter.js", "starter"],
    ]) {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "build", "--compile", entry, "--outfile", outfile],
        cwd: String(dir),
        env: bunEnv,
        stdout: "ignore",
        stderr: "inherit",
      });
      expect(await proc.exited).toBe(0);
    }
  });
  afterAll(() => dir?.[Symbol.dispose]());

  async function run(
    name: string,
    grant: (path: string) => void,
    source = "program",
    cwd = ".",
    wrapper: string[] = [],
  ) {
    using nobody = unprivilegedSpawnOptions(String(dir));
    const program = join(String(dir), name);
    copyFileSync(join(String(dir), source), program);
    grant(program);
    await using proc = Bun.spawn({
      cmd: [...wrapper, program],
      cwd: join(String(dir), cwd),
      env: { ...bunEnv, BUN_OPTIONS: "--smol", BUN_UNTRUSTED_CALLER: "" },
      ...nobody,
    });
    return await proc.stdout.text();
  }

  test("with no privileges", async () => {
    expect(await run("plain", () => {})).toBe("--smol\n");
  });

  test.skipIf(!isLinux)("setuid root, which keeps no code in files of its caller", async () => {
    expect(await run("setuid", path => chmodSync(path, 0o4755))).toBe("undefined,ERR_FFI_CC_DISABLED,true\n");
  });

  test.skipIf(!isLinux)("setuid root, whose children do not trust the folder of its caller", async () => {
    const trusted = "1 planted\n";
    const untrusted = "undefined given\n";
    expect(await run("starts-children", path => chmodSync(path, 0o4755), "starter", "caller")).toBe(
      untrusted + untrusted + untrusted + trusted + trusted + untrusted,
    );
  });

  test.skipIf(!isLinux)(
    "setuid root, then setgid, whose child does not trust the folder of the first caller",
    async () => {
      const grant = (path: string) => {
        const second = join(String(dir), "second-of-chain");
        copyFileSync(path, second);
        chownSync(second, 0, 4242);
        chmodSync(second, 0o2755);
        chmodSync(path, 0o4755);
      };
      expect(await run("first-of-chain", grant, "starter", "caller")).toBe("undefined undefined\n");
    },
  );

  test.skipIf(!isLinux).each([
    ["", false],
    ["65534:65534", true],
  ])("setuid to an earlier caller keeps no code in its files: %j", async (caller, isInMemory) => {
    const program = join(String(dir), "of-earlier-caller");
    copyFileSync(join(String(dir), "program"), program);
    chownSync(program, 65534, 65534);
    chmodSync(program, 0o4755);
    await using proc = Bun.spawn({ cmd: [program, "library"], env: { ...bunEnv, BUN_UNTRUSTED_CALLER: caller } });
    const stdout = await proc.stdout.text();
    await proc.exited;
    rmSync(program);
    expect(stdout).toBe(`undefined,${isInMemory}\n`);
  });

  test.skipIf(!setcap)("with file capabilities, which still starts itself with a channel", async () => {
    const grant = (path: string) => void execFileSync(setcap!, ["cap_net_raw+ep", path]);
    expect(await run("forks", grant, "starter")).toBe("undefined undefined\n\n");
  });

  describe.skipIf(!isLinux).each([
    ["setgid", true, (path: string) => (chownSync(path, 0, 4242), chmodSync(path, 0o2755))],
    ["setuid", true, (path: string) => (chownSync(path, 4242, 4242), chmodSync(path, 0o4755))],
    ["file capabilities", !!setcap, (path: string) => void execFileSync(setcap!, ["cap_net_raw+ep", path])],
  ])("with %s and a channel", (name, canGrant, grant) => {
    const started = { stdout: "undefined undefined\n", stderr: "", exitCode: 0 };
    const refused = { stdout: "", stderr: refusal, exitCode: 1 };
    const dropIdsAndSpawnScript = (program: string) => `
      const libc = require("bun:ffi").dlopen(${JSON.stringify(libcPathForDlopen())}, { socketpair: { args: ["int", "int", "int", "ptr"], returns: "int" } });
      const pair = new Int32Array(2);
      if (libc.symbols.socketpair(1 /* AF_UNIX */, 1 /* SOCK_STREAM */, 0, pair) !== 0) throw new Error("socketpair() failed");
      // A member of root's group cannot enter the runner's TMPDIR, which is open to the others alone.
      process.setgroups([]);
      process.setgid(65534);
      process.setuid(65534);
      const options = { env: { ...process.env, NODE_CHANNEL_FD: "3" }, stdio: ["ignore", "inherit", "inherit", pair[0]] };
      process.exit(await Bun.spawn([${JSON.stringify(program)}, "child"], options).exited);
    `;
    test
      .skipIf(!canGrant)
      .each([
        ["of root, which is the caller", true, (program: string) => [program, "child"], started],
        ["of root, which starts it as another user", false, (program: string) => [program, "child"], refused],
        [
          "of root, which has become another user since",
          true,
          (program: string) => [bunExe(), "-e", dropIdsAndSpawnScript(program)],
          refused,
        ],
        [
          "of root, which another user passes on",
          false,
          (program: string) => ["/bin/sh", "-c", '"$0" child; exit $?', program],
          refused,
        ],
        ...(name === "file capabilities"
          ? []
          : [["of another user", false, (program: string) => ["./starter", "parent", program], refused] as const]),
      ])("%s", async (_, asRoot, cmd, expected) => {
      using nobody = unprivilegedSpawnOptions(String(dir));
      const program = join(String(dir), "with-channel");
      copyFileSync(join(String(dir), "starter"), program);
      grant(program);
      await using proc = Bun.spawn({
        cmd: cmd(program),
        cwd: String(dir),
        env: { ...bunEnv, ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=0"].filter(Boolean).join(":") },
        ipc() {},
        stderr: "pipe",
        ...(asRoot ? {} : nobody),
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      rmSync(program);
      expect({ stdout, stderr, exitCode }).toEqual(expected);
    });
  });

  test.skipIf(!setcap).each([
    ["cap_net_raw", "undefined"],
    ["cap_net_bind_service,cap_net_raw", "undefined"],
    ["cap_net_bind_service", "--smol"],
  ])("with %s", async (capabilities, expected) => {
    expect(await run(capabilities, path => execFileSync(setcap!, [capabilities + "+ep", path]))).toBe(expected + "\n");
  });

  const setpriv = Bun.which("setpriv");
  test.skipIf(!setcap || !setpriv)(
    "under no_new_privs trusts its caller only if the capability is withheld",
    async () => {
      const grant = (path: string) => execFileSync(setcap!, ["cap_net_raw+ep", path]);
      expect(await run("withheld", grant, "program", ".", [setpriv!, "--no-new-privs"])).toBe("--smol\n");
      // The kernel leaves it what its parent holds.
      const holder = join(String(dir), "holder");
      copyFileSync(setpriv!, holder);
      const grantBoth = (path: string) => [path, holder].forEach(grant);
      expect(await run("held", grantBoth, "program", ".", [holder, "--no-new-privs"])).toBe("undefined\n");
    },
  );
});

test.skipIf(!isLinux)(
  "an untrusted caller's package.json is not read, and an embedded program is not started",
  async () => {
    using dir = tempDir("compile-untrusted-caller", {
      "main.cjs": `
      try {
        require(process.argv[2]);
      } catch (error) {
        console.log("read:", Bun.inspect(error).includes("not" + "Json"));
      }
      const { error, stdout } = require("child_process").spawnSync(require("./tool.sh"), { encoding: "utf8" });
      console.log(error?.code ?? stdout.trim());`,
      "tool.sh": "#!/bin/sh\necho started\n",
      "cwd/node_modules/dep/package.json": "notJson",
    });
    const flags = ["--compile", "--compile-autoload-package-json", "--loader=.sh:file", "--outfile=app"];
    execFileSync(bunExe(), ["build", ...flags, "main.cjs"], { cwd: String(dir), env: bunEnv });
    const run = (env: Record<string, string>) =>
      execFileSync(join(String(dir), "app"), ["dep"], {
        cwd: join(String(dir), "cwd"),
        env: { ...bunEnv, BUN_TMPDIR: String(dir), ...env },
        encoding: "utf8",
      });
    expect(run({})).toBe("read: true\nstarted\n");
    expect(run({ BUN_UNTRUSTED_CALLER: "unknown" })).toBe("read: false\nEPERM\n");
  },
);

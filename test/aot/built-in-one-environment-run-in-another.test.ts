// Nothing that depends on the machine, the environment or the moment of the run may be computed when a program is built: time zone, locale, environment
// variables, working directory, arguments, colors, file mode mask, clock. The cases of the fixture are built in one environment: those that set the time zone
// in one program, those that only read in another. The executable and plain Bun then run it in another environment and must agree.
// `process.env.NODE_ENV` written out is not among the cases: the bundler replaces it at every build, with --aot and without. The last suite says by what.
import { describe, expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { basename, join } from "path";
import { built, slot, spawned, told, unsupported } from "./harness/commands";
import { test } from "./harness/default-timeout";

const lines = readFileSync(join(import.meta.dir, "built-in-one-environment-run-in-another.fixture.mjs"), "utf8").split(
  "\n",
);
const nameOfCase = (line: string) => /^await t\("([^"]+)"/.exec(line)?.[1];

const settings = (value: string) => ({
  MY_SETTING: value,
  BUN_PUBLIC_SETTING: value,
  PUBLIC_SETTING: value,
  VITE_SETTING: value,
  NEXT_PUBLIC_SETTING: value,
});
const atTheBuild = {
  ...bunEnv,
  ...settings("build"),
  TZ: "UTC",
  LANG: "C",
  LC_ALL: "C",
  NODE_ENV: "production",
  ONLY_AT_BUILD: "1",
  HOME: "/build-home",
  FORCE_COLOR: "1",
  NO_COLOR: undefined,
};
const atTheRun = {
  ...bunEnv,
  ...settings("run"),
  TZ: "Asia/Tokyo",
  LANG: "de_DE.UTF-8",
  LC_ALL: "de_DE.UTF-8",
  NODE_ENV: "development",
  ONLY_AT_RUN: "1",
  HOME: "/run-home",
  FORCE_COLOR: undefined,
  NO_COLOR: "1",
};

describe.concurrent("compile/aot/built in one environment, run in another", () => {
  if (unsupported) return void test.skip(unsupported, () => {});
  if (isWindows) return void test.skip("the runs set the file mode mask with a POSIX shell", () => {});
  test.each([
    ["what a program reads", false],
    ["a time zone that the program sets", true],
  ])(
    "%s",
    async (_, takesWhatSetsTheTimeZone) => {
      using dir = tempDir("aot-other-environment", {
        "build/main.mjs": lines
          .filter(line => [undefined, takesWhatSetsTheTimeZone].includes(nameOfCase(line)?.startsWith("time zone ")))
          .join("\n"),
        "build/only-in-the-build-directory.txt": "build",
        "plain/run/only-in-the-run-directory.txt": "run",
        "compiled/run/only-in-the-run-directory.txt": "run",
      });
      const root = String(dir);
      const executable = join(root, "program");
      built(
        await spawned(
          [bunExe(), "build", "--compile", "--aot", "main.mjs", "--outfile", executable],
          join(root, "build"),
          atTheBuild,
        ),
      );
      const run = (cmd: string[], folder: string, program: string) =>
        spawned(
          ["/bin/sh", "-c", `ulimit -c 0 && umask 077 && exec "$@"`, "--", ...cmd, "one", "two", "--flag"],
          join(root, folder, "run"),
          {
            ...atTheRun,
            STARTED_AFTER: String(Date.now() - 1),
            PID_OF_THE_BUILD: "1",
            NAME_OF_THE_PROGRAM: basename(program),
          },
        );
      const plain = await run([bunExe(), "run", join(root, "build", "main.mjs")], "plain", bunExe());
      const compiled = await run([executable], "compiled", executable);
      expect(compiled.signal).toBeNull();
      expect(plain.stdout.split("\n").length).toBeGreaterThan(3);
      expect(told(compiled)).toEqual(told(plain));
    },
    600_000,
  );
});

describe.concurrent("compile/aot/what an executable is where nobody says", () => {
  if (unsupported) return void test.skip(unsupported, () => {});
  const files = {
    "build/main.jsx": `function named() {}
console.log(process.env.NODE_ENV, <a />, named.name, process.env.PUBLIC_MODE, Bun.env.FROM_FILE ?? "no .env");
console.log({ a: { b: { c: 1 } } });
`,
    "build/tsconfig.json": `{ "compilerOptions": { "jsx": "preserve", "jsxImportSource": "tiny" } }`,
    "build/node_modules/tiny/package.json": `{ "name": "tiny", "type": "module", "exports": { "./*": "./*.js" } }`,
    "build/node_modules/tiny/jsx-runtime.js": `export const jsx = () => "jsx";`,
    "build/node_modules/tiny/jsx-dev-runtime.js": `export const jsxDEV = () => "jsxDEV";`,
    "build/.env": "NODE_ENV=development\nBUN_ENV=development\n",
    "build/.env.development": "PUBLIC_MODE=development\n",
    "build/.env.production": "PUBLIC_MODE=production\n",
    "build/.env.test": "PUBLIC_MODE=test\n",
    "build/names-it.env": "NODE_ENV=staging\n",
    "build/api.ts": `process.chdir("node_modules");
await Bun.build({ entrypoints: ["../main.jsx"], ...JSON.parse(process.argv[2]) });`,
    "build/in-a-worker.ts": `if (Bun.isMainThread) {
  process.chdir("node_modules");
  new Worker(import.meta.url, { argv: process.argv.slice(2) });
} else await Bun.build({ entrypoints: ["../main.jsx"], ...JSON.parse(process.argv[2]) });`,
    "build/from-a-folder-that-moved.ts": `process.chdir("..");
require("node:fs").renameSync("build", "moved");
await Bun.build({ entrypoints: ["moved/main.jsx"], ...JSON.parse(process.argv[2]) });`,
    "run/.env": "FROM_FILE=.env\n",
    "run/named.env": "FROM_FILE=named.env\n",
    "run/bunfig.toml": "[console]\ndepth = 1\n",
  };
  const withBunfig = "{\n  a: {\n    b: [Object ...],\n  },\n}\n";
  const withoutBunfig = "{\n  a: {\n    b: {\n      c: 1,\n    },\n  },\n}\n";
  const shipped = "production jsx named undefined no .env\n" + withoutBunfig;
  const development = "development jsxDEV named undefined no .env\n" + withoutBunfig;
  const developmentReadsBoth = "development jsxDEV named undefined .env\n" + withBunfig;
  const readsBoth = "production jsx named undefined .env\n" + withBunfig;
  const inlines = shipped.replace("undefined", "production");

  async function printed(env: Record<string, string>, command: (executable: string) => string[]) {
    using dir = tempDir("aot-defaults", files);
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    built(await spawned([bunExe(), ...command(executable)], join(String(dir), "build"), { ...bunEnv, ...env }));
    const { stdout, exitCode } = await spawned([executable], join(String(dir), "run"), { ...bunEnv, NO_COLOR: "1" });
    return { stdout: stdout.replaceAll("\r\n", "\n"), exitCode };
  }

  test.each([
    [{}, [], shipped],
    [{ NODE_ENV: "development" }, [], shipped],
    [{ BUN_ENV: "development" }, [], shipped],
    [{ NODE_ENV: "test" }, ["--env=inline"], inlines],
    [{}, ["--env-file=names-it.env"], shipped],
    [{}, ["--env=PUBLIC_*"], inlines],
    [{}, ["--development"], development],
    [{ NODE_ENV: "production" }, ["--development", "--env=PUBLIC_*"], development.replace("undefined", "development")],
    [{}, ['--define=process.env.NODE_ENV="development"'], development],
    [{}, ["--env=inline", '--define=process.env.NODE_ENV="staging"'], inlines.replace("production", "staging")],
    [{}, ["--env=PUBLIC_*", '--define=process.env.NODE_ENV="test"'], shipped.replace(/production|undefined/g, "test")],
    [{}, ['--define=import.meta.env.NODE_ENV="development"'], shipped],
    [{}, ["--compile-exec-argv=--env-file=named.env"], shipped.replace("no .env", "named.env")],
    [{}, ["--compile-autoload-dotenv"], shipped.replace("no .env", ".env")],
    [{}, ["--compile-autoload-dotenv", "--compile-autoload-bunfig"], readsBoth],
    [{}, ["--compile-in-place"], readsBoth],
    [{}, ["--no-aot"], readsBoth],
    [{}, ["--no-aot", "--development"], developmentReadsBoth],
  ])("%j bun compile %j", (env, flags, stdout) =>
    slot(async () => {
      const command = (executable: string) => ["compile", ...flags, "main.jsx", "--outfile", executable];
      expect(await printed(env, command)).toEqual({ stdout, exitCode: 0 });
    }),
  );

  test.each([
    [{}, { compile: { aot: true } }, shipped],
    [{}, { compile: { aot: true }, env: "PUBLIC_*" }, inlines],
    [{ NODE_ENV: "development" }, { compile: { aot: true } }, shipped],
    [{ NODE_ENV: "production" }, { compile: { aot: true }, development: true }, development],
    [{}, { compile: { aot: true, autoloadDotenv: true, autoloadBunfig: true } }, readsBoth],
    [{}, { compile: {} }, readsBoth],
    [{}, { compile: {}, development: true }, developmentReadsBoth],
  ])("%j Bun.build(%j)", (env, { compile, ...others }, stdout) =>
    slot(async () => {
      const command = (outfile: string) => ["api.ts", JSON.stringify({ ...others, compile: { ...compile, outfile } })];
      expect(await printed(env, command)).toEqual({ stdout, exitCode: 0 });
    }),
  );

  test.each([
    ["in-a-worker.ts", inlines],
    ["from-a-folder-that-moved.ts", shipped],
  ])("Bun.build in %s has no value of .env.development", (script, stdout) =>
    slot(async () => {
      const command = (outfile: string) => [
        script,
        JSON.stringify({ env: "PUBLIC_*", compile: { aot: true, outfile } }),
      ];
      expect(await printed({}, command)).toEqual({ stdout, exitCode: 0 });
    }),
  );

  test.each([
    [[], "default"],
    [["--development"], "development"],
    [['--define=process.env.NODE_ENV="development"'], "development"],
  ])("bun compile %j takes the %j export of a package", (flags, expected) =>
    slot(async () => {
      using dir = tempDir("aot-defaults-condition", {
        "main.js": `import condition from "conditional";\nconsole.log(condition);\n`,
        "node_modules/conditional/package.json": `{ "type": "module", "exports": { "development": "./development.js", "default": "./default.js" } }`,
        "node_modules/conditional/development.js": `export default "development";`,
        "node_modules/conditional/default.js": `export default "default";`,
      });
      const executable = join(String(dir), isWindows ? "program.exe" : "program");
      built(await spawned([bunExe(), "compile", ...flags, "main.js", "--outfile", executable], String(dir), bunEnv));
      expect((await spawned([executable], String(dir), bunEnv)).stdout.trim()).toBe(expected);
    }),
  );

  test("code that is loaded from disk reads NODE_ENV when it runs", () =>
    slot(async () => {
      using dir = tempDir("aot-defaults-from-disk", {
        "main.js": `Bun.env.NODE_ENV = "set by the program";\nawait import(process.argv[2]);\n`,
        "from-disk.js": `console.log(process.env.NODE_ENV);\n`,
      });
      const executable = join(String(dir), isWindows ? "program.exe" : "program");
      const command = [bunExe(), "compile", "--aot-allow-code-from-disk", "main.js", "--outfile", executable];
      built(await spawned(command, String(dir), bunEnv));
      const { stdout } = await spawned([executable, join(String(dir), "from-disk.js")], String(dir), bunEnv);
      expect(stdout.trim()).toBe("set by the program");
    }));

  test.each([
    [[], "production"],
    [["--no-aot"], "production"],
    [["--development"], "development"],
    [['--define=process.env.NODE_ENV="test"'], "development", "test"],
    [["--no-aot", '--define=process.env.NODE_ENV="test"'], "development", "test"],
  ])("bun compile %j: the .env file is that of NODE_ENV at the run, or else .env.%s", (flags, mode, inlined = mode) =>
    slot(async () => {
      using dir = tempDir("aot-defaults-dotenv", {
        "build/main.js": `import "./worker.js";\nnew Worker(new URL("./worker.js", import.meta.url));\n`,
        "build/worker.js": `console.log(process.env.NODE_ENV, Bun.env.FROM_FILE, Bun.env.ONLY_FOR_DEVELOPMENT);\n`,
        "run/.env": "NODE_ENV=development\n",
        "run/.env.development": "FROM_FILE=.env.development\nONLY_FOR_DEVELOPMENT=set\n",
        "run/.env.production": "FROM_FILE=.env.production\n",
      });
      const executable = join(String(dir), isWindows ? "program.exe" : "program");
      const command = [bunExe(), "compile", ...flags, "--compile-autoload-dotenv", "main.js", "worker.js"];
      built(await spawned([...command, "--outfile", executable], join(String(dir), "build"), bunEnv));
      const under = async (NODE_ENV?: string, BUN_ENV?: string) =>
        (await spawned([executable], join(String(dir), "run"), { ...bunEnv, NODE_ENV, BUN_ENV })).stdout
          .trim()
          .split(/\r?\n/);
      const onBothThreads = (file: string) =>
        Array(2).fill(`${inlined} .env.${file} ${file === "development" ? "set" : undefined}`);
      expect({
        unset: await under(),
        empty: await under("", ""),
        development: await under("development"),
        production: await under("production"),
      }).toEqual({
        unset: onBothThreads(mode),
        empty: onBothThreads(mode),
        development: onBothThreads("development"),
        production: onBothThreads("production"),
      });
    }),
  );

  test.each([
    [{ development: false }, "production"],
    [{ development: false, define: { "process.env.NODE_ENV": '"test"' } }, "development"],
  ])("Bun.build(%j) makes an executable that reads .env.%s", (options, mode) =>
    slot(async () => {
      using dir = tempDir("aot-defaults-dotenv-api", {
        "build.ts": `await Bun.build({ entrypoints: ["main.js"], ...JSON.parse(process.argv[2]) });`,
        "main.js": `console.log(Bun.env.FROM_FILE);\n`,
        "run/.env.development": "FROM_FILE=development\n",
        "run/.env.production": "FROM_FILE=production\n",
      });
      const outfile = join(String(dir), isWindows ? "program.exe" : "program");
      const command = [bunExe(), "build.ts", JSON.stringify({ ...options, compile: { outfile } })];
      built(await spawned(command, String(dir), bunEnv));
      const { stdout, exitCode } = await spawned([outfile], join(String(dir), "run"), {
        ...bunEnv,
        BUN_ENV: undefined,
      });
      expect({ stdout: stdout.trim(), exitCode }).toEqual({ stdout: mode, exitCode: 0 });
    }),
  );

  test("a server whose handler throws sends nothing of the error", () =>
    slot(async () => {
      using dir = tempDir("aot-defaults-server", {
        "main.js": `using server = Bun.serve({ port: 0, fetch() { throw new Error("private"); } });
console.log(await (await fetch(server.url)).text());
`,
      });
      const executable = join(String(dir), isWindows ? "program.exe" : "program");
      built(await spawned([bunExe(), "compile", "main.js", "--outfile", executable], String(dir), bunEnv));
      expect((await spawned([executable], String(dir), bunEnv)).stdout.trim()).toBe("Something went wrong!");
    }));
});

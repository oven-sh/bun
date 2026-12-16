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
console.log(process.env.NODE_ENV, process.env.BUN_ENV);
console.log(<a />, named.name, process.env.PUBLIC_MODE, Bun.env.FROM_FILE ?? "no .env");
console.log({ a: { b: { c: 1 } } });
`,
    "build/tsconfig.json": `{ "compilerOptions": { "jsx": "react-jsxdev", "jsxImportSource": "tiny" } }`,
    "build/node_modules/tiny/package.json": `{ "name": "tiny", "type": "module", "exports": { "./*": "./*.js" } }`,
    "build/node_modules/tiny/jsx-runtime.js": `export const jsx = () => "jsx";`,
    "build/node_modules/tiny/jsx-dev-runtime.js": `export const jsxDEV = () => "jsxDEV";`,
    "build/.env": "NODE_ENV=development\nBUN_ENV=development\n",
    "build/.env.development": "PUBLIC_MODE=.env.development\n",
    "build/.env.production": "PUBLIC_MODE=.env.$BUN_ENV\n",
    "build/development.toml": `[define]\n"process.env.NODE_ENV" = "'development'"\n`,
    "build/api.ts": `await Bun.build({ entrypoints: ["main.jsx"], ...JSON.parse(process.argv[2]) });`,
    "run/.env": "FROM_FILE=.env\n",
    "run/named.env": "FROM_FILE=named.env\n",
    "run/bunfig.toml": "[console]\ndepth = 1\n",
  };
  const withBunfig = "{\n  a: {\n    b: [Object ...],\n  },\n}\n";
  const withoutBunfig = "{\n  a: {\n    b: {\n      c: 1,\n    },\n  },\n}\n";
  const shipped = "production production\njsx named undefined no .env\n" + withoutBunfig;
  const development = "development development\njsxDEV named undefined no .env\n" + withoutBunfig;
  const definedOverProduction = development.replace(" development", " production");
  const readsBoth = "production production\njsx named undefined .env\n" + withBunfig;
  const inlining = (stdout: string, file: string) => stdout.replace("undefined", file);
  const define = (value: string) => `--define=process.env.NODE_ENV="${value}"`;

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
    [{ BUN_ENV: "development" }, ["--env=PUBLIC_*"], inlining(shipped, ".env.production")],
    [{ NODE_ENV: "test" }, ["--env=inline"], inlining(shipped, ".env.production")],
    [{}, ["--development"], development],
    [{ NODE_ENV: "production" }, ["--development", "--env=inline"], inlining(development, ".env.development")],
    [{ NODE_ENV: "production" }, ["--env=inline", define("development")], inlining(development, ".env.development")],
    [{ NODE_ENV: "production" }, ["--config=development.toml"], development],
    [{}, [define("development"), define("production")], shipped],
    [{}, ["--development", define("production")], shipped.replace(" production", " development")],
    [
      {},
      ["--production", "--keep-names", "--env=inline", define("development")],
      inlining(definedOverProduction, ".env.production"),
    ],
    [{}, ['--define=process.env.APP.NODE_ENV="development"'], shipped],
    [{}, ["--compile-exec-argv=--env-file=named.env"], shipped.replace("no .env", "named.env")],
    [{}, ["--compile-autoload-dotenv", "--compile-autoload-bunfig"], readsBoth],
    [{}, ["--compile-in-place"], readsBoth],
    [{}, ["--no-aot"], readsBoth],
  ])("%j bun compile %j", (env, flags, stdout) =>
    slot(async () => {
      const command = (executable: string) => ["compile", ...flags, "main.jsx", "--outfile", executable];
      expect(await printed(env, command)).toEqual({ stdout, exitCode: 0 });
    }),
  );

  const defined = { "process.env.NODE_ENV": '"development"' };
  // `env` inlines what the script has, as it does without `aot`.
  test.each([
    [{}, { compile: { aot: true }, env: "inline" }, inlining(shipped, ".env.development")],
    [{ NODE_ENV: "production" }, { compile: { aot: true }, development: true }, development],
    [{ NODE_ENV: "production" }, { compile: { aot: true }, define: defined }, development],
    [{}, { compile: { aot: true }, define: defined, development: false }, definedOverProduction],
    [{}, { compile: { aot: true, autoloadDotenv: true, autoloadBunfig: true } }, readsBoth],
    [{}, { compile: {}, development: false }, readsBoth],
    [{}, { compile: {} }, readsBoth],
  ])("%j Bun.build(%j)", (env, { compile, ...others }, stdout) =>
    slot(async () => {
      const command = (outfile: string) => ["api.ts", JSON.stringify({ ...others, compile: { ...compile, outfile } })];
      expect(await printed(env, command)).toEqual({ stdout, exitCode: 0 });
    }),
  );

  test.each([
    [["compile", "--compile-autoload-dotenv", "main.js", "--outfile=program"], "production"],
    [["compile", "--compile-autoload-dotenv", "--development", "main.js", "--outfile=program"], "development"],
    [["build", "--compile", "main.js", "--outfile=program"], "production"],
    [["build", "--compile", "--development", "main.js", "--outfile=program"], "development"],
    [["api.js", "{}"], "production"],
    [["api.js", `{ "development": true }`], "development"],
  ])("what bun %j builds reads .env.%s unless NODE_ENV names another file", (args, mode) =>
    slot(async () => {
      const named = ["development", "production", "test"];
      using dir = tempDir("aot-env-file-of-the-mode", {
        "main.js": `console.log(Bun.env.FROM_FILE);`,
        "api.js": `await Bun.build({ entrypoints: ["main.js"], compile: { outfile: "program" }, ...JSON.parse(process.argv[2]) });`,
        ...Object.fromEntries(named.map(name => [`.env.${name}`, `FROM_FILE=${name}`])),
      });
      built(await spawned([bunExe(), ...args], String(dir), bunEnv));
      const executable = join(String(dir), "program");
      const read = async (NODE_ENV?: string, BUN_ENV?: string) =>
        (await spawned([executable], String(dir), { ...bunEnv, NODE_ENV, BUN_ENV })).stdout.trim();
      const read_ = (BUN_ENV: string) => read(undefined, BUN_ENV);
      expect(await Promise.all([undefined, "staging", ...named].map(name => read(name)))).toEqual([
        mode,
        mode,
        ...named,
      ]);
      expect(await Promise.all(named.map(read_))).toEqual(named);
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
});

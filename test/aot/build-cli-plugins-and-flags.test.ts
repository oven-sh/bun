// `bun build --compile` on the command line, without `--aot` and with it: the plugins that a bunfig.toml or `--plugin` names, preloads
// that call Bun.plugin. Both builds succeed, the plugins are told the same, and both
// executables print the same. A plugin tells by appending a line to the file that TOLD names.
import { expect } from "bun:test";
import { existsSync, readFileSync, rmSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join, resolve } from "path";
import { slot, spawned } from "./harness/commands";
import { describe, test } from "./supported";

type Case = {
  files: Record<string, string>;
  flags?: string[];
  prints?: string;
  // A part of each line that the plugins are told, in the order of the sorted lines.
  told?: string[];
  // A C file, built to shout.node in the folder before the builds.
  addon?: string;
  interprets?: true;
  env?: Record<string, string>;
  // For the executables alone.
  runEnv?: Record<string, string>;
  // The executable built with --aot runs only code that was compiled into it: it exits with code 1, and its message holds this text.
  refusedAtStart?: string;
};

const tsconfig = JSON.stringify({
  compilerOptions: {
    strict: true,
    module: "preserve",
    moduleResolution: "bundler",
    resolveJsonModule: true,
    allowJs: true,
    types: [],
  },
  exclude: ["plugin.ts", "register.ts"],
});

const tell = `import { appendFileSync } from "fs";
function tell(hook: string, args: Record<string, unknown>) {
  const shown = Object.entries(args).map(([name, value]) => name + "=" + (typeof value === "function" ? "function" : JSON.stringify(value)));
  appendFileSync(process.env.TOLD!, (hook + " " + shown.join(" ")).replaceAll(import.meta.dir, "<folder>") + "\\n");
}
`;

const page = {
  "main.ts": `import page from "./page.html";
const server = Bun.serve({ port: 0, routes: { "/": page } });
const html: string = await (await fetch(server.url)).text();
const script = await (await fetch(new URL(/<script[^>]* src="([^"]+)"/.exec(html)![1], server.url))).text();
console.log(script.includes("client from the plugin"), script.includes("client on the disk"));
server.stop(true);`,
  "types.d.ts": `declare module "*.html" { const page: any; export default page; } declare const Bun: any;`,
  "page.html": `<!doctype html><html><head><script type="module" src="./client.ts"></script></head><body></body></html>`,
  "client.ts": `console.log("client on the disk");`,
};

const cases: Record<string, Case> = {
  "[serve.static] plugins of bunfig.toml are for a server that bundles when it runs: a build does not ask them": {
    files: {
      ...page,
      "bunfig.toml": `[serve.static]\nplugins = ["./plugin.ts"]\n`,
      "plugin.ts": `${tell}export default { name: "static", setup(build: any) {
  build.onLoad({ filter: /client\\.ts$/ }, (args: any) => { tell("onLoad", args); return { contents: 'console.log("client from the plugin");', loader: "ts" }; });
} };`,
    },
    prints: "false true\n",
  },
  "[serve.static] plugins of bunfig.toml and the files of the server": {
    files: {
      ...page,
      "main.ts": `import { word } from "./word";\nconsole.log(word);\n` + page["main.ts"],
      "word.ts": `export const word: string = "word on the disk";`,
      "bunfig.toml": `[serve.static]\nplugins = ["./plugin.ts"]\n`,
      "plugin.ts": `${tell}export default { name: "static", setup(build: any) {
  build.onLoad({ filter: /\\.ts$/ }, (args: any) => void tell("onLoad", args));
  build.onLoad({ filter: /word\\.ts$/ }, () => ({ contents: 'export const word: string = "word from the plugin";', loader: "ts" }));
} };`,
    },
  },
  "--plugin names a plugin, and both builds ask it for the files of a page": {
    files: {
      ...page,
      "plugin.ts": `${tell}export default { name: "named", setup(build: any) {
  build.onLoad({ filter: /client\\.ts$/ }, (args: any) => { tell("onLoad", args); return { contents: 'console.log("client from the plugin");', loader: "ts" }; });
} };`,
    },
    flags: ["--plugin", "./plugin.ts"],
    prints: "true false\n",
    told: ["client.ts"],
  },
  "an asynchronous setup and onStart are awaited before the first file": {
    files: {
      "main.ts": `import { word } from "./word"; console.log(word);`,
      "word.ts": `export const word: string = "word on the disk";`,
      "plugin.ts": `${tell}const turn = () => new Promise(resolve => setImmediate(resolve));
let step = 0;
export default { name: "around", async setup(build: any) {
  await turn();
  tell(++step + " setup", {});
  build.onStart(async () => { await turn(); tell(++step + " onStart", {}); });
  build.onLoad({ filter: /word\\.ts$/ }, () => void tell(++step + " onLoad", {}));
} };`,
    },
    flags: ["--plugin", "./plugin.ts"],
    prints: "word on the disk\n",
    told: ["1 setup", "2 onStart", "3 onLoad"],
  },
  // Neither build reads it. The executable without --aot runs it when it starts, where its plugin is too late for what is compiled.
  // The one with --aot ignores it.
  "a preload of bunfig.toml that calls Bun.plugin": {
    files: {
      "main.ts": `import { word } from "./word"; console.log(word);`,
      "word.ts": `export const word: string = "word on the disk";`,
      "bunfig.toml": `preload = ["./register.ts"]\n`,
      "register.ts": `${tell}Bun.plugin({ name: "registered", setup(build) {
  build.onLoad({ filter: /word\\.ts$/ }, args => { tell("onLoad", args as any); return { contents: 'export const word: string = "word from the plugin";', loader: "ts" }; });
} });`,
    },
    prints: "word on the disk\n",
  },
  "a plugin that an executable registers when it starts": {
    files: {
      "main.ts": `const late = await import((globalThis as any).process.cwd() + "/late.words"); console.log(late.default);`,
      "late.words": "on the disk",
      "register.ts": `Bun.plugin({ name: "registered", setup(build) {
  build.onLoad({ filter: /\\.words$/ }, () => ({ exports: { default: "from the plugin" }, loader: "object" }));
} });`,
    },
    runEnv: { BUN_OPTIONS: "--preload ./register.ts" },
    interprets: true,
    prints: "from the plugin\n",
    refusedAtStart: "can't be used with this executable because it only runs code that was compiled into it",
  },
};

// ./build-plugins-native/shout.c, built as build-plugins-native.test.ts builds it.
const systemCC = isWindows ? null : process.env.CC || Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");
if (systemCC)
  cases["a native plugin of --plugin: onBeforeParse changes the text of the files that match"] = {
    files: {
      "main.ts": `import { a } from "./a"; console.log("quiet main", a);`,
      "a.ts": `export const a: string = "quiet a";`,
      "plugin.ts": `declare const require: any;
const napiModule = require(import.meta.dir + "/shout.node");
export default { name: "shout", setup(build: any) { build.onBeforeParse({ filter: /a\\.ts$/ }, { napiModule, symbol: "shout" }); } };`,
    },
    addon: join(import.meta.dir, "build-plugins-native", "shout.c"),
    flags: ["--plugin", "./plugin.ts"],
    prints: "quiet main LOUD! a\n",
  };

describe.concurrent("compile/aot/plugins and flags of bun build on the command line", () => {
  for (const [name, it] of Object.entries(cases)) {
    test(
      name,
      () =>
        slot(async () => {
          using dir = tempDir("aot-build-cli", { "tsconfig.json": tsconfig, ...it.files });
          const folder = String(dir);
          if (it.addon) {
            const undefinedSymbols = process.platform === "darwin" ? ["-undefined", "dynamic_lookup"] : [];
            const headers = ["../../src/runtime/napi", "../../packages/bun-native-bundler-plugin-api"];
            const includes = headers.map(header => "-I" + resolve(import.meta.dir, header));
            const command = [
              systemCC!,
              "-shared",
              "-fPIC",
              ...undefinedSymbols,
              ...includes,
              it.addon,
              "-o",
              "shout.node",
            ];
            const compiled = await spawned(command, folder, bunEnv);
            expect({ stderr: compiled.stderr, exitCode: compiled.exitCode }).toEqual({
              stderr: expect.not.stringContaining("error"),
              exitCode: 0,
            });
          }
          const results = [];
          for (const how of ["plain", "aot"]) {
            const told = join(folder, "told.txt");
            rmSync(told, { force: true });
            const env = { ...bunEnv, ...it.env, TOLD: told };
            const executable = join(folder, how + (isWindows ? ".exe" : ""));
            const command = [
              bunExe(),
              "build",
              "--compile",
              ...(how === "aot" ? ["--aot"] : []),
              ...(it.flags ?? []),
              "./main.ts",
              "--outfile",
              executable,
            ];
            const build = await spawned(command, folder, env);
            expect({ how, stderr: build.stderr, exitCode: build.exitCode }).toEqual({
              how,
              stderr: expect.not.stringMatching(/^error\b/m),
              exitCode: 0,
            });
            const lines = existsSync(told) ? readFileSync(told, "utf8").split("\n").filter(Boolean).sort() : [];
            const ran = await spawned([executable], folder, {
              ...env,
              ...it.runEnv,
              ...(how === "aot" && !it.interprets ? { BUN_JSC_crashIfInterpreterIsUsed: "1" } : {}),
            });
            results.push({
              told: lines,
              stdout: ran.stdout,
              stderr: ran.exitCode === 0 ? "" : ran.stderr,
              exitCode: ran.exitCode,
              signal: ran.signal,
            });
          }
          const [plain, aot] = results;
          expect(plain).toMatchObject({
            exitCode: 0,
            signal: null,
            ...(it.prints === undefined ? {} : { stdout: it.prints }),
            ...(it.told === undefined ? {} : { told: it.told.map(part => expect.stringContaining(part)) }),
          });
          if (it.refusedAtStart === undefined) expect(aot).toEqual(plain);
          else
            expect(aot).toEqual({
              told: plain.told,
              stdout: "",
              stderr: expect.stringContaining(it.refusedAtStart),
              exitCode: 1,
              signal: null,
            });
        }),
      600_000,
    );
  }
});

// Each of these compiles the program as a build with --aot does. None writes an executable, and none reads the list.
test(
  "bun check --aot, bun run --aot and bun test --aot load no plugin of bunfig.toml, and a build of a page loads it",
  () =>
    slot(async () => {
      using dir = tempDir("aot-build-cli-loads", {
        "tsconfig.json": tsconfig,
        "main.ts": `console.log("ran");`,
        "main.test.ts": `import { test } from "bun:test";\ntest("passes", () => {});`,
        "index.html": `<!doctype html><html><head></head><body></body></html>`,
        "bunfig.toml": `[serve.static]\nplugins = ["./plugin.ts"]\n`,
        "plugin.ts": `${tell}tell("loaded", {});\nexport default { name: "loaded", setup() {} };`,
      });
      const folder = String(dir);
      const told = join(folder, "told.txt");
      const loads = async (...command: string[]) => {
        rmSync(told, { force: true });
        const ran = await spawned([bunExe(), ...command], folder, { ...bunEnv, TOLD: told });
        return {
          command,
          loaded: existsSync(told),
          stderr: ran.exitCode === 0 ? "" : ran.stderr,
          exitCode: ran.exitCode,
        };
      };
      for (const [isLoaded, ...command] of [
        [true, "build", "./index.html", "--outdir", "out"],
        [false, "build", "./main.ts", "--outdir", "out"],
        [false, "check", "--aot", "./main.ts"],
        [false, "run", "--aot", "./main.ts"],
        [false, "test", "--aot", "./main.test.ts"],
      ] as const)
        expect(await loads(...command)).toEqual({ command, loaded: isLoaded, stderr: "", exitCode: 0 });
    }),
  600_000,
);

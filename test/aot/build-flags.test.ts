// The flags of `bun build` that change what the program does. Each program is built with `--compile` and with `--compile --aot` under the same
// flags, and both executables print what is written here. A flag that --aot does not support stops the build with an error.
import { describe, expect } from "bun:test";
import { symlinkSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { slot, spawned, unsupported } from "./harness/commands";
import { test } from "./harness/default-timeout";

const packages = {
  "node_modules/cond/package.json": `{ "name": "cond", "version": "1.0.0", "exports": { "custom": "./custom.js", "default": "./default.js" } }`,
  "node_modules/cond/custom.js": `export default "custom";`,
  "node_modules/cond/default.js": `export default "default";`,
  "node_modules/mine/package.json": `{ "name": "mine", "version": "1.0.0", "exports": { "./jsx-runtime": "./r.js", "./jsx-dev-runtime": "./r.js" } }`,
  "node_modules/mine/r.js": `export const jsx = (t, p) => "mine:" + t + JSON.stringify(p); export const jsxs = jsx; export const jsxDEV = (t, p) => "mine dev:" + t + JSON.stringify(p); export const Fragment = "f";`,
};

const pathsThatEndInBrackets = {
  flags: [
    '--define=config.flat="built"',
    '--define=config.level.deep="built"',
    "--define=config.list=[1]",
    "--define=config.renamed=config.other",
    '--define=process.env.OWN="built"',
    '--define=import.meta.env.OWN="built"',
    "--drop=tools.trace",
  ],
  files: {
    "main.ts": `declare const config: { flat: string; level: { deep: string }; other: string; list?: number[]; renamed?: string };
declare const tools: { trace: { (text: string): void; deep(text: string): void } };
const called: string[] = [];
const call = (text: string) => void called.push(text);
(globalThis as any).config = { flat: "run", level: { deep: "run" }, other: "other" };
(globalThis as any).tools = { trace: Object.assign(call, { deep: call }) };
console.log(config.flat, config["flat"], config[\`flat\`], (config)[("flat")]);
console.log(config.level.deep, config["level"].deep, config.level["deep"], config["level"]["deep"]);
console.log(process.env.OWN, process["env"].OWN, process.env["OWN"], import.meta.env.OWN, import.meta.env["OWN"]);
console.log(config.list, config["list"], config.renamed, config["renamed"]);
tools.trace("a");
tools["trace"]("b");
tools.trace.deep("c");
tools["trace"].deep("d");
tools.trace["deep"]("e");
console.log("called:", called.join());`,
  },
};

const namesOfExpressions = `const list = [function f() {}, class C {}, function g() { return g; }, class D { static own = D; }, function* h() {}, async function i() {}];
const key = { k: function l() {}, m: class N {} };
const held = function o() {};
const nameOf = (x: any) => x.name;
console.log(JSON.stringify(list.map(nameOf)), key.k.name, key.m.name, held.name, JSON.stringify(nameOf(function p() {})));`;

const honored: Record<string, { flags: string[]; files: Record<string, string>; prints: string }> = {
  "--define": {
    flags: [
      "--define=LEVEL=41",
      '--define=NAME="named"',
      '--define=FLAGS={"a":true}',
      '--define=process.env.NODE_ENV="staging"',
    ],
    files: {
      "main.ts": `declare const LEVEL: number; declare const NAME: string; declare const FLAGS: { a: boolean }; console.log(LEVEL + 1, NAME, FLAGS.a, typeof LEVEL, process.env.NODE_ENV);`,
    },
    prints: "42 named true number staging\n",
  },
  "--define of a name in place of a name": {
    flags: ["--define=MODE=mode", "--define=CALC=Math", "--define=load=require"],
    files: {
      "main.js": `globalThis.mode = "global";
const mode = "module";
function pick(mode) { return MODE; }
function later(mode) { return () => MODE; }
function store(mode) { MODE = "stored"; return mode; }
function own() { const MODE = "own"; return MODE; }
function local(Math) { return CALC.max(1, 2); }
console.log(MODE, pick("parameter"), later("captured")(), store("parameter"), globalThis.mode, own(), typeof MODE);
let said; try { said = typeof load("node:os").platform; } catch (e) { said = e.message; }
console.log(local({ max: () => "local" }), CALC.max(1, 2), said);`,
    },
    prints: "module parameter captured stored global own string\nlocal 2 require is not defined\n",
  },
  "--define of a name in place of a path, and of a path in place of a name": {
    flags: [
      "--define=config.mode=mode",
      "--define=import.meta.env.MODE=mode",
      "--define=DEPTH=settings.depth",
      "--define=LOADER_AT_HAND=require",
    ],
    files: {
      "main.mjs": `globalThis.mode = "global";
globalThis.settings = { depth: "global" };
const mode = "module";
const settings = { depth: "module" };
function pick(mode) { return config.mode; }
function later(mode) { return () => import.meta.env.MODE; }
function own(config) { return config.mode; }
function depth(settings) { return DEPTH; }
function loader(require) { return LOADER_AT_HAND; }
function put() { const settings = { depth: "local" }; DEPTH = "stored"; return settings.depth; }
console.log(config.mode, import.meta.env.MODE, pick("parameter"), later("captured")(), own({ mode: "own" }), typeof config.mode);
console.log(DEPTH, depth({ depth: "parameter" }), loader("parameter"), put());`,
    },
    prints: "module module parameter captured own string\nglobal parameter parameter stored\n",
  },
  "--define of a name in place of a path, under typeof": {
    flags: ["--define=config.flag=absent", "--define=FLAG=absent", "--define=config.there=present"],
    files: {
      "main.ts": `declare const config: { flag: unknown; there: unknown }; declare const FLAG: unknown;
(globalThis as any).present = 1;
const kind = (read: () => string) => { try { return read(); } catch (e) { return (e as Error).name; } };
console.log(kind(() => typeof config.flag), kind(() => typeof (config.flag)), kind(() => typeof FLAG), kind(() => typeof config.there));`,
    },
    prints: "ReferenceError ReferenceError undefined number\n",
  },
  "--define and --drop of a path that the program ends in brackets": {
    ...pathsThatEndInBrackets,
    prints:
      "built built built built\nbuilt built built built\nbuilt built built built built\n[ 1 ] [ 1 ] other other\ncalled: \n",
  },
  "--define and --drop of a path that the program ends in brackets, with --minify-syntax": {
    ...pathsThatEndInBrackets,
    flags: [...pathsThatEndInBrackets.flags, "--minify-syntax"],
    prints:
      "built built built built\nbuilt built built built\nbuilt built built built built\n[ 1 ] [ 1 ] other other\ncalled: \n",
  },
  "--feature": {
    flags: ["--feature=ON"],
    files: {
      "main.ts": `import { feature } from "bun:bundle"; console.log(feature("ON") ? "on" : "off", feature("OFF") ? "on" : "off");`,
    },
    prints: "on off\n",
  },
  "--format=cjs": {
    flags: ["--format=cjs"],
    files: {
      "main.ts": `import { a } from "./a"; const b = require("./b.cjs"); console.log(a, b.b, import.meta.main);`,
      "a.ts": `export const a = "a";`,
      "b.cjs": `exports.b = "b";`,
    },
    prints: "a b true\n",
  },
  "--format=iife": {
    flags: ["--format=iife"],
    files: { "main.ts": `import { a } from "./a"; console.log(a);`, "a.ts": `export const a = "a";` },
    prints: "a\n",
  },
  "--env": {
    flags: ["--env=PUBLIC_*"],
    files: { "main.ts": `console.log(process.env.PUBLIC_ONE);`, ".env": "PUBLIC_ONE=from-dotenv\n" },
    prints: "from-dotenv\n",
  },
  "--conditions": {
    flags: ["--conditions=custom"],
    files: { ...packages, "main.mjs": `import which from "cond"; console.log(which);` },
    prints: "custom\n",
  },
  "--loader": {
    flags: ["--loader=.weird:text"],
    files: {
      "a.weird": "hello from a .weird file\n",
      "main.ts": `// @ts-ignore\nimport text from "./a.weird"; console.log(text.trim());`,
    },
    prints: "hello from a .weird file\n",
  },
  "--tsconfig-override": {
    flags: ["--tsconfig-override=other.json"],
    files: {
      "tsconfig.json": `{ "compilerOptions": { "paths": { "@lib": ["./one.ts"] } } }`,
      "other.json": `{ "compilerOptions": { "paths": { "@lib": ["./two.ts"] } } }`,
      "one.ts": `export default "one";`,
      "two.ts": `export default "two";`,
      "main.ts": `import which from "@lib"; console.log(which);`,
    },
    prints: "two\n",
  },
  "--jsx-runtime=classic, --jsx-factory, --jsx-fragment": {
    flags: ["--jsx-runtime=classic", "--jsx-factory=h", "--jsx-fragment=Frag"],
    files: {
      "main.jsx": `const h = (tag, props, ...kids) => tag + JSON.stringify(props) + kids.join(); const Frag = "frag"; console.log(<a b="c">d</a>, <>e</>);`,
    },
    prints: 'a{"b":"c"}d fragnulle\n',
  },
  "--jsx-runtime=classic, --jsx-factory, --jsx-fragment of a TypeScript file": {
    flags: ["--jsx-runtime=classic", "--jsx-factory=h", "--jsx-fragment=Frag"],
    files: {
      "main.tsx": `declare global { namespace JSX { interface IntrinsicElements { [tag: string]: object } } }
const h = (tag: string, props: object | null, ...kids: unknown[]) => tag + JSON.stringify(props) + kids.join();
const Frag = "frag";
console.log(<a title="c">d</a>, <>e</>);`,
    },
    prints: 'a{"title":"c"}d fragnulle\n',
  },
  "--jsx-runtime=automatic, --jsx-import-source of a TypeScript file": {
    flags: ["--jsx-runtime=automatic", "--jsx-import-source=mine"],
    files: {
      ...packages,
      "node_modules/mine/r.d.ts": `export namespace JSX { interface IntrinsicElements { [tag: string]: object } }
export declare const jsx: (tag: string, props: object) => string; export declare const jsxs: typeof jsx; export declare const jsxDEV: typeof jsx; export declare const Fragment: string;`,
      "main.tsx": `console.log(<a title="c">d</a>);`,
    },
    prints: 'mine dev:a{"title":"c","children":"d"}\n',
  },
  // Built in one program with --define=process.env.NODE_ENV="staging" above: only "production" makes JSX call `jsx`.
  "--jsx-import-source": {
    flags: ["--jsx-import-source=mine"],
    files: { ...packages, "main.jsx": `console.log(<a b="c">d</a>);` },
    prints: 'mine dev:a{"b":"c","children":"d"}\n',
  },
  '--jsx-import-source beside "jsx": "react-jsx" in tsconfig.json': {
    flags: ["--jsx-import-source=mine"],
    files: {
      ...packages,
      "tsconfig.json": `{ "compilerOptions": { "jsx": "react-jsx" } }`,
      "main.jsx": `console.log(<a b="c">d</a>);`,
    },
    prints: 'mine:a{"b":"c","children":"d"}\n',
  },
  "--compile-exec-argv": {
    flags: ["--compile-exec-argv=--smol"],
    files: { "main.ts": `console.log(JSON.stringify(process.execArgv));` },
    prints: '["--smol"]\n',
  },
  "--minify-syntax, --minify-whitespace": {
    flags: ["--minify-syntax", "--minify-whitespace"],
    files: {
      "main.ts": `const a = 1 + 2; function f(x: number) { if (x) { return true; } else { return false; } } console.log(a, f(1), f(0), void 0 === undefined);`,
    },
    prints: "3 true false true\n",
  },
  "--minify-syntax, names of expressions that nothing reads": {
    flags: ["--minify-syntax"],
    files: { "main.ts": namesOfExpressions },
    prints: '["","","g","D","",""] k m held ""\n',
  },
  "--minify-syntax, names of expressions that are exported as default": {
    flags: ["--minify-syntax"],
    files: {
      "main.ts": `import * as one from "./one"; import * as two from "./two"; import * as three from "./three";
const nameOf = (x: any) => x.default.name;
console.log(nameOf(one), nameOf(two), nameOf(three));`,
      "one.ts": `export default (function f() {});`,
      "two.ts": `export default (class C {});`,
      "three.ts": `export default (async function g() {} as any);`,
    },
    prints: "f C g\n",
  },
  "--minify-syntax, --keep-names": {
    flags: ["--minify-syntax", "--keep-names"],
    files: { "main.ts": namesOfExpressions },
    prints: '["f","C","g","D","h","i"] l N o "p"\n',
  },
  "--minify-syntax, names of expressions beside a direct eval()": {
    flags: ["--minify-syntax"],
    files: {
      "main.ts": `const inner = [function r() { eval("1"); }, function t() {}];
const w = () => [function v() { return () => [function x() {}]; }];
console.log(inner[0].name, inner[1].name, JSON.stringify(w()[0].name), JSON.stringify(w()[0]()()[0].name));`,
    },
    prints: 'r t "" ""\n',
  },
  "--ignore-dce-annotations": {
    flags: ["--ignore-dce-annotations"],
    files: {
      "main.ts": `const effect = (n: string) => { ((globalThis as any).calls ??= []).push(n); return n; }; const unused = /* @__PURE__ */ effect("pure unused"); console.log((globalThis as any).calls.join());`,
    },
    prints: "pure unused\n",
  },
  "--production": {
    flags: ["--production"],
    files: { "main.ts": `console.log(process.env.NODE_ENV);` },
    prints: "production\n",
  },
  "--drop=console": {
    flags: ["--drop=console"],
    files: {
      "main.ts": `let evaluated = 0;
const held = console;
const say = (text: unknown) => void held.log(String(text));
console.log("dropped", evaluated++);
console.error.call(console, evaluated++);
console?.warn(evaluated++);
(console as any).info(evaluated++);
say(console.log("its value", evaluated++));
say(evaluated);
function shadows(console: { log(text: string): string }) { return console.log("a parameter by the name is called"); }
say(shadows({ log: text => text }));
{ const console = { log: (text: string) => "so is a constant: " + text }; say(console.log("called")); }
say(typeof console.log);
held.table = () => say("through another name it is called");
held.table();
say((console as any).log("as a test") ? "never" : "the arm for undefined");
import("./other").then(other => other.run());`,
      "other.ts": `export function run() { console.log("dropped in every file"); const held = console; held.log("other ran"); }`,
    },
    prints:
      "undefined\n0\na parameter by the name is called\nso is a constant: called\nfunction\nthrough another name it is called\nthe arm for undefined\nother ran\n",
  },
  "--drop of a global function, and of a path": {
    flags: ["--drop=assert", "--drop=tools.trace"],
    files: {
      "main.ts": `declare function assert(ok: boolean): void;
declare namespace assert { function equal(a: unknown, b: unknown): void; }
declare const tools: { trace: { (text: string): void; deep(text: string): void }; keep(text: string): string };
(globalThis as any).tools = { trace: () => { throw new Error("tools.trace was called"); }, keep: (text: string) => text };
let evaluated = 0;
assert(evaluated++ > 5);
assert.equal(evaluated++, 7);
tools.trace("dropped");
tools.trace.deep("dropped");
console.log(evaluated, tools.keep("kept"));`,
    },
    prints: "0 kept\n",
  },
  "--drop=debugger": {
    flags: ["--drop=debugger"],
    files: { "main.ts": `debugger; console.log("ran");` },
    prints: "ran\n",
  },
  "--banner and --footer that are comments": {
    flags: ["--banner=// a banner", "--footer=/* a footer */"],
    files: { "main.ts": `console.log("ran");` },
    prints: "ran\n",
  },
};

// These change every file of the build, or what another of them asks. The others are given to one build of one program.
const alone = /brackets|tsconfig\.json|^--(format|jsx-runtime|minify|production|drop=console)/;
const together = Object.entries(honored).filter(([name]) => !alone.test(name));
for (const [name] of together) delete honored[name];
const mains = together.map(([, { files }], index) =>
  Object.keys(files)
    .find(file => file.startsWith("main."))!
    .replace(".", index + "."),
);
honored[together.map(([name]) => name).join(", ")] = {
  flags: together.flatMap(([, { flags }]) => flags),
  files: {
    ...Object.assign(
      {},
      ...together.map(([, { files }], index) =>
        Object.fromEntries(
          Object.entries(files).map(([file, text]) => [file.startsWith("main.") ? mains[index] : file, text]),
        ),
      ),
    ),
    "main.ts": mains.map(main => `import "./${main}";\n`).join(""),
  },
  prints: together.map(([, { prints }]) => prints).join(""),
};

const rejected: Record<string, string[]> = {
  "--banner with code": ["--banner=globalThis.fromBanner = 1;"],
  "--footer with code": ["--footer=globalThis.fromFooter = 1;"],
};

describe.concurrent("compile/aot/flags of bun build", () => {
  if (unsupported) return void test.skip(unsupported, () => {});
  for (const [name, { flags, files, prints }] of Object.entries(honored)) {
    test(
      name,
      () =>
        slot(async () => {
          using dir = tempDir("aot-build-flags", files);
          const folder = String(dir);
          const main = "main.ts" in files ? "main.ts" : Object.keys(files).find(file => file.startsWith("main."))!;
          for (const how of [[], ["--aot"]]) {
            const executable = join(folder, "program" + how.length + (isWindows ? ".exe" : ""));
            const built = await spawned(
              [bunExe(), "build", "--compile", ...how, ...flags, main, "--outfile", executable],
              folder,
              bunEnv,
            );
            expect({ how, stderr: built.stderr, exitCode: built.exitCode }).toEqual({
              how,
              stderr: expect.any(String),
              exitCode: 0,
            });
            const ran = await spawned(
              [executable],
              folder,
              how.length ? { ...bunEnv, BUN_JSC_crashIfInterpreterIsUsed: "1" } : bunEnv,
            );
            expect({ how, stdout: ran.stdout, exitCode: ran.exitCode, signal: ran.signal }).toEqual({
              how,
              // --aot builds for production.
              stdout: how.length ? prints.replaceAll("mine dev:", "mine:") : prints,
              exitCode: 0,
              signal: null,
            });
          }
        }),
      600_000,
    );
  }
  for (const [args, prints] of [
    ["compile", "beside the target\n"],
    ["build --compile --aot", "beside the target\n"],
    ["build --compile --aot --preserve-symlinks", "beside the link\n"],
  ]) {
    test(
      `bun ${args}, with --preserve-symlinks in BUN_OPTIONS`,
      () =>
        slot(async () => {
          using dir = tempDir("aot-build-flags-symlinks", {
            "app/main.js": `import "foo";`,
            "app/node_modules/bar/index.js": `console.log("beside the link");`,
            "store/node_modules/foo/index.js": `import "bar";`,
            "store/node_modules/bar/index.js": `console.log("beside the target");`,
          });
          const app = join(String(dir), "app");
          symlinkSync(join(String(dir), "store/node_modules/foo"), join(app, "node_modules/foo"), "junction");
          const executable = join(app, isWindows ? "program.exe" : "program");
          const env = { ...bunEnv, BUN_OPTIONS: "--preserve-symlinks" };
          const built = await spawned([bunExe(), ...args.split(" "), "main.js", "--outfile", executable], app, env);
          expect(built).toMatchObject({ exitCode: 0 });
          expect(await spawned([executable], app, bunEnv)).toMatchObject({ stdout: prints, exitCode: 0 });
        }),
      600_000,
    );
  }
  for (const [what, flags] of Object.entries(rejected)) {
    test(
      "stops the build with an error: " + what,
      async () => {
        using dir = tempDir("aot-build-flags-rejected", { "main.ts": `console.log("ran");` });
        const built = await spawned(
          [bunExe(), "build", "--compile", "--aot", ...flags, "main.ts", "--outfile", join(String(dir), "program")],
          String(dir),
          bunEnv,
        );
        expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({
          stderr: expect.stringContaining(`--aot does not support ${what}`),
          exitCode: 1,
        });
      },
      60_000,
    );
  }
});

import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDirWithBunTypes as tempDir } from "harness";
import { closeSync, existsSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { basename, join } from "node:path";
import { built, slot, spawned } from "../harness/commands";
import { bytesAndStoredStrings } from "../harness/executable-bytes";
import { buildFlags } from "../harness/flags";
import { describe, test } from "../supported";

interface SourceMap {
  version: number;
  file: string;
  sources: string[];
  names: string[];
  mappings: string;
}

interface Frame {
  name: string;
  file: string;
  line: number;
  column: number;
}

const env = { ...bunEnv, NO_COLOR: "1" };
const buildLimit = 300_000;
const executableName = (name: string) => (isWindows ? name + ".exe" : name);

const program = {
  "app.ts": `import { measure } from "./concealed-module";
function outermostCaller(depth: number): number {
  return measure(depth) + 1;
}
try {
  console.log(outermostCaller(process.argv.length));
} catch (error) {
  console.log((error as Error).stack);
}
`,
  "concealed-module.ts": `function innermostThrower(depth: number): number {
  if (depth > 0) throw new Error("too deep");
  return depth;
}
export function measure(depth: number): number {
  return innermostThrower(depth) * 2;
}
`,
};
const functionNames = ["innermostThrower", "measure", "outermostCaller"];

async function compile(folder: string, name: string, ...flags: string[]) {
  built(await spawned([bunExe(), "compile", "app.ts", "--outfile", name, ...flags], folder, env));
  return join(folder, executableName(name));
}

const readMap = (executable: string): SourceMap => JSON.parse(readFileSync(executable + ".map", "utf8"));

function framesOf(stack: string): Frame[] {
  return stack.split("\n").flatMap(line => {
    const found = /^ +at (?:(.+) \()?(.+?)(?::(\d+))?(?::(\d+))?\)?$/.exec(line);
    return found
      ? [
          {
            name: found[1] ?? "",
            file: basename(found[2]!),
            line: Number(found[3] ?? 1),
            column: Number(found[4] ?? 1),
          },
        ]
      : [];
  });
}

function decodeSegment(segment: string) {
  const digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const fields: number[] = [];
  let value = 0;
  let shift = 0;
  for (const character of segment) {
    const digit = digits.indexOf(character);
    value |= (digit & 31) << shift;
    shift += 5;
    if (digit & 32) continue;
    fields.push(value & 1 ? -(value >> 1) : value >> 1);
    value = shift = 0;
  }
  return fields;
}

function decodeMappings({ sources, names, mappings }: SourceMap) {
  const frames = new Map<string, Frame>();
  let [source, line, column, name] = [0, 0, 0, 0];
  mappings.split(";").forEach((segments, generatedLine) => {
    let generatedColumn = 0;
    for (const segment of segments.split(",").filter(segment => segment !== "")) {
      const fields = decodeSegment(segment);
      generatedColumn += fields[0]!;
      if (fields.length < 4) continue;
      source += fields[1]!;
      line += fields[2]!;
      column += fields[3]!;
      name += fields[4] ?? 0;
      frames.set(`${generatedLine + 1}:${generatedColumn + 1}`, {
        name: fields.length > 4 ? names[name]! : "",
        file: basename(sources[source]!),
        line: line + 1,
        column: column + 1,
      });
    }
  });
  return frames;
}

const refusals: [compile: object, message: string][] = [
  [{ obfuscate: true }, "compile.obfuscate requires compile.aot: true"],
  [
    { trim: { locales: [""] } },
    'Invalid value for compile.trim.locales: "". Must be a list of locale tags, like en,de-AT',
  ],
  [{ trim: { locales: [1] } }, "compile.trim must be true, false or an object: { allow, remove, locales, log }"],
];

async function refusalOf(folder: string, compile: object) {
  try {
    await Bun.build({
      entrypoints: [join(folder, "app.ts")],
      compile: { outfile: join(folder, "refused"), ...compile },
    });
    return "built";
  } catch (error) {
    return (error as Error).message;
  }
}

describe.concurrent("--obfuscate", () => {
  test(
    "the map leads from the numbers in a stack to the names and positions that a build without the flag prints",
    () =>
      slot(async () => {
        using dir = tempDir("aot-obfuscate-stack", program);
        const folder = String(dir);
        const plain = await spawned([await compile(folder, "plain")], folder, env);
        const expected = framesOf(plain.stdout).slice(0, functionNames.length);
        expect(expected.map(frame => frame.name)).toEqual(functionNames);
        expect(expected.map(frame => frame.file)).toEqual(["concealed-module.ts", "concealed-module.ts", "app.ts"]);

        const executable = await compile(folder, "obfuscated", buildFlags.obfuscate);
        const obfuscated = await spawned([executable], folder, env);
        expect({ stderr: obfuscated.stderr, exitCode: obfuscated.exitCode }).toEqual({
          stderr: plain.stderr,
          exitCode: plain.exitCode,
        });
        expect(obfuscated.stdout).toStartWith("Error: too deep\n");
        expect(obfuscated.stdout).not.toMatch(/innermostThrower|measure|outermostCaller|concealed-module|app\.ts/);

        const map = readMap(executable);
        expect({ version: map.version, file: map.file }).toEqual({ version: 3, file: executableName("obfuscated") });
        const frames = decodeMappings(map);
        expect(
          framesOf(obfuscated.stdout)
            .slice(0, functionNames.length)
            .map(frame => frames.get(`${frame.line}:${frame.column}`)),
        ).toEqual(expected);
      }),
    buildLimit,
  );

  test(
    "the map of a relative --outfile in a directory is written beside the executable",
    () =>
      slot(async () => {
        using dir = tempDir("aot-obfuscate-outfile", program);
        const folder = String(dir);
        await compile(folder, "dist/app", buildFlags.obfuscate);
        expect(readdirSync(join(folder, "dist")).sort()).toEqual([
          executableName("app"),
          executableName("app") + ".map",
          executableName("app") + ".map.js",
        ]);
        expect(existsSync(join(folder, executableName("app") + ".map"))).toBe(false);
      }),
    buildLimit,
  );

  test(
    "--obfuscate --sourcemap=external builds what --obfuscate builds",
    () =>
      slot(async () => {
        using dir = tempDir("aot-obfuscate-sourcemap-external", program);
        const folder = String(dir);
        const obfuscated = await compile(folder, "first/app", buildFlags.obfuscate);
        const withMap = await compile(folder, "second/app", buildFlags.obfuscate, "--sourcemap=external");
        expect(readFileSync(withMap + ".map", "utf8")).toBe(readFileSync(obfuscated + ".map", "utf8"));
        expect(readFileSync(withMap).equals(readFileSync(obfuscated))).toBe(true);
      }),
    buildLimit,
  );

  test(
    "the executable holds the path of a module only where the program can read it",
    () =>
      slot(async () => {
        using dir = tempDir("aot-obfuscate-paths", {
          "app.ts": `import { plain } from "./unreadFolder/unreadPlain";
import { again } from "./unreadFolder/unreadHandsOn";
import * as whole from "./unreadFolder/unreadWhole";
import { own } from "./readFolder/readsItsOwnPath";
import { other } from "./readFolder/resolvesAnother";
import { required } from "./readFolder/requiresAnother";
import { load } from "./unreadFolder/unreadHoldsImport";
const { lazy } = await load();
const { waited } = await import("./unreadFolder/unreadAwaits");
console.log(plain(1), again(2), Object.keys(whole).join(), whole.first(3), lazy(4), waited);
console.log(own, other, required);
// Most programs hold a package that evaluates a text somewhere.
console.log(new Function("a", "b", "return a " + (process.argv.length > 90 ? "-" : "+") + " b")(1, 2));
`,
          "unreadFolder/unreadPlain.ts": `export function plain(n: number) { return n + 1; }`,
          "unreadFolder/unreadHandsOn.ts": `export { plain as again } from "./unreadPlain";`,
          "unreadFolder/unreadWhole.ts": `export const first = (n: number) => n * 2;\nexport const second = 2;`,
          "unreadFolder/unreadLazy.ts": `export function lazy(n: number) { return n * 3; }`,
          "unreadFolder/unreadHoldsImport.ts": `export const load = () => import("./unreadLazy");`,
          "unreadFolder/unreadAwaits.ts": `export const waited = await Promise.resolve("waited");`,
          "readFolder/readsItsOwnPath.ts": `export const own = [import.meta.path, import.meta.dir, import.meta.file, import.meta.url].join();`,
          "readFolder/resolvesAnother.ts": `export const other = require.resolve("./isResolved");`,
          "readFolder/isResolved.ts": `export const unused = 1;`,
          "readFolder/requiresAnother.ts": `export const required = require("./requiredByName").value;`,
          "readFolder/requiredByName.ts": `export const value = "required";`,
        });
        const folder = String(dir);
        const plain = await spawned([await compile(folder, "plain")], folder, env);
        expect(plain.stdout).toStartWith("2 3 first,second 6 12 waited\n");
        expect(plain.stdout).toContain("readsItsOwnPath.ts");
        expect(plain.stdout).toContain("isResolved.ts");

        const executable = await compile(folder, "obfuscated", buildFlags.obfuscate);
        const obfuscated = await spawned([executable], folder, env);
        // What require.resolve() gives is a path in the executable too, not one of the machine that built it.
        const paths = plain.stdout.split("\n")[1];
        const resolved = paths.slice(0, paths.indexOf(",")).replace("readsItsOwnPath", "isResolved");
        const stdout = plain.stdout.replace(/(?<=\/readsItsOwnPath\.ts ).*(?= required$)/m, () => resolved);
        expect({ ...obfuscated }).toMatchObject({ stdout, stderr: plain.stderr, exitCode: 0 });

        const bytes = bytesAndStoredStrings(executable);
        const held = (name: string) => bytes.includes(name);
        // A require() keeps the name that it spells: "./requiredByName".
        const unread = [
          "unreadFolder",
          "unreadPlain",
          "unreadHandsOn",
          "unreadWhole",
          "unreadLazy",
          "unreadAwaits",
          "unreadHoldsImport",
        ];
        expect(unread.filter(held)).toEqual([]);
        expect(["readFolder", "readsItsOwnPath", "isResolved"].filter(held)).toHaveLength(3);
        // The map is where the names are.
        expect(readMap(executable).sources.map(source => basename(source))).toEqual(
          expect.arrayContaining(["unreadWhole.ts", "unreadLazy.ts"]),
        );
        expect(
          unread.filter(name => bytesAndStoredStrings(join(folder, executableName("plain"))).includes(name)),
        ).toEqual(unread);
      }),
    buildLimit,
  );

  test(
    "a call through a namespace keeps the other exports only where the function can see the namespace",
    () =>
      slot(async () => {
        const unused = (name: string) => `
export function ${name}Function() { return "${name}Text"; }
export const ${name}Object = { ${name}Key: "${name}Value" };
`;
        using dir = tempDir("aot-obfuscate-namespace-calls", {
          "app.ts": `import * as passes from "./passes";
import * as another from "./another";
import * as chosen from "./chosen";
import * as memoized from "./memoized";
import * as reads from "./reads";
import * as replaced from "./replaced";
const later = await import("./later");
console.log(passes.call(1), another.call(2), chosen.call(3), memoized.call(4), memoized.call(4), later.call(5));
console.log(reads.call(), reads.handsOn(), replaced.call());
`,
          "passes.ts": `const wrap = (f: any) => function (...given: any[]) { return f(...given); };
export const call = wrap((n: number) => "passes " + n);
${unused("secretOfPasses")}`,
          "another.ts": `function first(n: number) { return "another " + n; }
export const call = first;
${unused("secretOfAnother")}`,
          "chosen.ts": `const pick = <T>(value: T) => value;
export const call = process.argv.length > 90 ? (n: number) => n : pick((n: number) => "chosen " + n);
${unused("secretOfChosen")}`,
          "memoized.ts": `import memoize from "./memoize";
let runs = 0;
export const call = memoize((n: number) => "memoized " + n + " in run " + ++runs);
${unused("secretOfMemoized")}`,
          "memoize.ts": `export default function memoize(compute: any, resolve?: any): any {
  const memoized: any = function (this: any, ...given: any[]) {
    const key = resolve ? resolve.apply(this, given) : given[0];
    if (memoized.cache.has(key)) return memoized.cache.get(key);
    const result = compute.apply(this, given);
    memoized.cache.set(key, result);
    return result;
  };
  memoized.cache = new Map();
  return memoized;
}`,
          "later.ts": `const wrap = (f: any) => (n: number) => f(n);
export const call = wrap((n: number) => "later " + n);
${unused("secretOfLater")}`,
          "reads.ts": `const wrap = (f: any) => function (this: any) { return f.call(this); };
export const call = wrap(function (this: any) { return Object.keys(this).join(); });
export function handsOn(this: any) { return [this].map(it => it.shownByName).join(); }
export const shownByName = "shown";
`,
          "replaced.ts": `const wrap = (f: any) => function (this: any) { return f.call(this); };
const hidden: any = () => "not called";
for (const key of ["call"]) hidden[key] = (self: any) => Object.keys(self).join();
export const call = wrap(hidden);
export const alsoShown = "shown";
`,
        });
        const folder = String(dir);
        const stdout =
          "passes 1 another 2 chosen 3 memoized 4 in run 1 memoized 4 in run 1 later 5\n" +
          "call,handsOn,shownByName shown alsoShown,call\n";
        const executable = await compile(folder, "obfuscated", buildFlags.obfuscate);
        expect({ ...(await spawned([executable], folder, env)) }).toMatchObject({ stdout, stderr: "", exitCode: 0 });

        const bytes = bytesAndStoredStrings(executable);
        const names = ["Passes", "Another", "Chosen", "Memoized", "Later"].flatMap(module =>
          ["Function", "Text", "Object", "Key", "Value"].map(kind => `secretOf${module}${kind}`),
        );
        expect(names.filter(name => bytes.includes(name))).toEqual([]);
      }),
    buildLimit,
  );

  test(
    "a module that a load may find by its name is kept whole only where a text of the program is its path",
    () =>
      slot(async () => {
        const reactStandIn = join(import.meta.dir, "..", "react-compiler", "react-stand-in");
        const module = (name: string) => `
export function used(text: string) { return text + " ${name}"; }
export function ${name}Unused() { return "${name}Text"; }
`;
        using dir = tempDir("aot-obfuscate-loads-by-name", {
          "app.tsx": `import { load } from "./loads";
import { Component } from "./Component";
import { chosen } from "./chosen";
import { used as handled } from "./handled";
import { added, appended, joined } from "./folder/texts";
import "./folder/appended";
import "./folder/joined";
import "./folder/added";
console.log(String(Component({ text: "compiled" })), handled("also"));
console.log(await chosen(process.argv.length > 90));
console.log((await load(appended)).used("found"), (await load(joined)).used("found"), (await load(added)).used("found"));
`,
          "loads.ts": `export const load = (path: string): Promise<{ used(text: string): string }> => import(path);`,
          "Component.tsx": `export function Component({ text }: { text: string }) {
  function onKey() {
    import("./handled").then(({ used }) => used(text));
  }
  return <b onKeyDown={onKey}>{(require("./fromComponent") as typeof import("./fromComponent")).used(text)}</b>;
}
`,
          "chosen.ts": `export const chosen = (isLarge: boolean) =>
  import(isLarge ? "./large" : "./small").then(({ used }) => used("chosen"));
`,
          "large.ts": module("large"),
          "small.ts": module("small"),
          "fromComponent.ts": module("fromComponent"),
          "handled.ts": module("handled"),
          "folder/texts.ts": `import { join } from "node:path";
const name = "/appended";
export const appended = import.meta.dir + name;
export const joined = join(import.meta.dir, "/joined");
export let added = import.meta.dir;
added += "/added";
`,
          "folder/appended.ts": module("appended"),
          "folder/joined.ts": module("joined"),
          "folder/added.ts": module("added"),
          "tsconfig.json": JSON.stringify({ compilerOptions: { jsx: "react-jsx", strict: true } }),
          "node_modules/react/package.json": JSON.stringify({
            name: "react",
            type: "module",
            exports: { "./*": "./*.js" },
          }),
          ...Object.fromEntries(
            ["compiler-runtime.js", "jsx-runtime.js", "jsx-runtime.d.ts"].map(name => [
              `node_modules/react/${name}`,
              readFileSync(join(reactStandIn, name), "utf8"),
            ]),
          ),
        });
        const folder = String(dir);
        const flags = ["--production", "--react-compiler", buildFlags.obfuscate];
        built(await spawned([bunExe(), "compile", "app.tsx", "--outfile", "obfuscated", ...flags], folder, env));
        const executable = join(folder, executableName("obfuscated"));
        const { stdout, exitCode } = await spawned([executable], folder, env);
        expect({ stdout, exitCode }).toEqual({
          stdout: "<b>compiled fromComponent</b> also handled\nchosen small\nfound appended found joined found added\n",
          exitCode: 0,
        });
        const bytes = bytesAndStoredStrings(executable);
        const unspelled = ["fromComponent", "handled", "large", "small"];
        const names = [...unspelled, "appended", "joined", "added"];
        expect(names.filter(name => bytes.includes(name + "Unused"))).toEqual(["appended", "joined", "added"]);
        expect(names.filter(name => bytes.includes(name + "Text"))).toEqual(["appended", "joined", "added"]);
      }),
    buildLimit,
  );

  test(
    "a name that only a type spells is not in the executable",
    () =>
      slot(async () => {
        using dir = tempDir("aot-obfuscate-names-of-types", {
          "app.ts": `type Point = { x: number; y: number; unwrittenField?: number };
type Key = "x" | "y" | "unwrittenText";
const points: Point[] = [];
for (let i = 0; i < 50; i++) points.push({ x: i, y: 2 * i });
function sum(of: Point, key: keyof Point) {
  let all = 0;
  for (let i = 0; i < 50; i++) all += of[key] ?? 0;
  return all;
}
const switches: { x?: number; y?: number; unwrittenText?: number }[] = [{ x: 1 }, { x: 3, y: 2 }];
function count(key: Key) {
  let found = 0;
  for (const each of switches) if (each[key]) found++;
  return found;
}
const given = process.argv[2] ?? "y";
let all = 0;
for (const point of points) all += sum(point, given as keyof Point) + count(given as Key);
console.log(all);
`,
        });
        const folder = String(dir);
        const executable = await compile(folder, "obfuscated", buildFlags.obfuscate);
        const run = await spawned([executable], folder, env);
        expect({ ...run }).toMatchObject({ stdout: "122550\n", stderr: "", exitCode: 0 });
        const bytes = bytesAndStoredStrings(executable);
        expect(["unwrittenField", "unwrittenText"].filter(name => bytes.includes(name))).toEqual([]);
      }),
    buildLimit,
  );

  test(
    "an error that names a module names it by its path",
    () =>
      slot(async () => {
        using dir = tempDir("aot-obfuscate-errors", {
          "app.ts": `const said = (error: unknown) => (error as Error).name + ": " + (error as Error).message;
try {
  require("./namedFolder/awaits.mjs");
} catch (error) {
  console.log(said(error));
}
const loads = [
  () => import("./namedFolder/wantsAbsent.mjs"),
  () => import("./namedFolder/wantsOneOfTwo.mjs"),
  () => import("./namedFolder/wantsPackage.mjs"),
];
for (const load of loads) await load().catch(error => console.log(said(error)));
`,
          "namedFolder/awaits.mjs": `export const waited = await new Promise(resolve => setTimeout(resolve, 20, 1));`,
          "namedFolder/wantsAbsent.mjs": `import { absent } from "./hasTwoStars.mjs";\nconsole.log(absent);`,
          "namedFolder/wantsOneOfTwo.mjs": `import { twice } from "./hasTwoStars.mjs";\nconsole.log(twice);`,
          "namedFolder/wantsPackage.mjs": `import missing from "a-package-that-is-not-installed";\nconsole.log(missing);`,
          // Only the run knows the names of a CommonJS file, so these two are looked for when the modules are linked.
          "namedFolder/hasTwoStars.mjs": `export * from "./firstStar.cjs";\nexport * from "./secondStar.cjs";`,
          "namedFolder/firstStar.cjs": `exports.twice = 1;`,
          "namedFolder/secondStar.cjs": `exports.twice = 2;`,
        });
        const folder = String(dir);
        const plain = await spawned([await compile(folder, "plain")], folder, env);
        const namedIn = (line: string) => /(\w+)\.mjs/.exec(line)?.[1];
        expect(plain.stdout.trimEnd().split("\n").map(namedIn)).toEqual([
          "awaits",
          "hasTwoStars",
          "hasTwoStars",
          "wantsPackage",
        ]);
        const obfuscated = await spawned([await compile(folder, "obfuscated", buildFlags.obfuscate)], folder, env);
        // The error of a require() that would have to wait names the module by its number.
        const withoutPath = (text: string) => text.replace(/async module "[^"]*"/, "async module");
        expect(obfuscated.stdout).toMatch(/async module "#\d+"/);
        expect({ ...obfuscated, stdout: withoutPath(obfuscated.stdout) }).toMatchObject({
          stdout: withoutPath(plain.stdout),
          stderr: plain.stderr,
          exitCode: 0,
        });
      }),
    buildLimit,
  );

  test(
    "with --minify the map has the names as they are written",
    () =>
      slot(async () => {
        using dir = tempDir("aot-obfuscate-minify", program);
        const executable = await compile(String(dir), "app", "--minify", "--sourcemap=external");
        expect(readMap(executable).names).toEqual(expect.arrayContaining(functionNames));
      }),
    buildLimit,
  );

  test(
    "an uncaught error and console.trace print frames that the map resolves",
    () =>
      slot(async () => {
        using dir = tempDir("aot-obfuscate-uncaught", {
          "app.ts": `function outermostCaller(depth: number): number {
  console.trace("traced");
  if (depth > 0) throw new Error("too deep");
  return depth;
}
outermostCaller(process.argv.length);
`,
        });
        const folder = String(dir);
        const executable = await compile(folder, "app", buildFlags.obfuscate);
        const { stdout, stderr, exitCode } = await spawned([executable], folder, env);
        expect(exitCode).toBe(1);
        expect(stdout + stderr).not.toMatch(/outermostCaller|app\.ts/);
        const frames = decodeMappings(readMap(executable));
        expect(framesOf(stdout + stderr).map(frame => frames.get(`${frame.line}:${frame.column}`))).toEqual([
          { name: "outermostCaller", file: "app.ts", line: 2, column: 11 },
          { name: "", file: "app.ts", line: 6, column: 1 },
          { name: "outermostCaller", file: "app.ts", line: 3, column: 28 },
          { name: "", file: "app.ts", line: 6, column: 1 },
        ]);
      }),
    buildLimit,
  );

  test.skipIf(isWindows)(
    "a file edited while the build runs ends the build: the map would show code that the executable does not run",
    () =>
      slot(async () => {
        const whatAPipeHolds = 65_536;
        using dir = tempDir("aot-obfuscate-edited", {
          ...program,
          "app.ts": `import "./ballast";\n${program["app.ts"]}`,
          "ballast.ts": `console.log(${JSON.stringify(Buffer.alloc(4 * whatAPipeHolds, "ballast ").toString())}.length);\n`,
        });
        const folder = String(dir);
        const pipe = join(folder, "pipe");
        expect(Bun.spawnSync(["mkfifo", pipe]).exitCode).toBe(0);
        // The front end is through with the files when it writes the program. That is more than a pipe holds, so it waits there until somebody reads.
        const opened = open(pipe, "r");
        const build = spawned(
          [bunExe(), "compile", "app.ts", "--outfile", "app", buildFlags.obfuscate, "--aot-out=pipe"],
          folder,
          env,
        );
        const waitsAtThePipe = await Promise.race([opened.then(() => true), build.then(() => false)]);
        if (!waitsAtThePipe) closeSync(openSync(pipe, "r+"));
        const written = await opened;
        try {
          expect(waitsAtThePipe).toBe(true);
          const edited = program["concealed-module.ts"].replace("too deep", "too high");
          expect(edited.length).toBe(program["concealed-module.ts"].length);
          writeFileSync(join(folder, "concealed-module.ts"), edited);
          expect((await written.readFile()).length).toBeGreaterThan(whatAPipeHolds);
        } finally {
          await written.close();
        }
        const { stderr, exitCode } = await build;
        expect({ stderr, exitCode }).toEqual({
          stderr:
            "error: concealed-module.ts changed while the build was running, so a source map would show code that the executable doesn't run\nnote: run the build again\n",
          exitCode: 1,
        });
        expect(existsSync(join(folder, "app.map"))).toBe(false);
      }),
    buildLimit,
  );

  test("--obfuscate requires --aot", async () => {
    using dir = tempDir("aot-obfuscate-without-aot", program);
    const { stdout, stderr, exitCode } = await spawned(
      [bunExe(), "build", "--compile", buildFlags.obfuscate, "app.ts", "--outfile", "app"],
      String(dir),
      env,
    );
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "",
      stderr: "error: --obfuscate requires --aot\n",
      exitCode: 1,
    });
  });

  test.each(["--obfuscate", "--sourcemap=external"])("%s rejects --aot-symbols", async flag => {
    using dir = tempDir("aot-obfuscate-with-symbols", program);
    const { stdout, stderr, exitCode } = await spawned(
      [bunExe(), "build", "--compile", "--aot", flag, "--aot-symbols", "app.ts", "--outfile", "app"],
      String(dir),
      env,
    );
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "",
      stderr:
        "error: --aot-symbols: cannot be used with --obfuscate or --sourcemap=external, which keep the names of stack frames out of the executable\n",
      exitCode: 1,
    });
  });

  test(
    "Bun.build writes the map for compile.obfuscate",
    () =>
      slot(async () => {
        using dir = tempDir("aot-obfuscate-api", program);
        const outfile = join(String(dir), "api", "app");
        await Bun.build({
          entrypoints: [join(String(dir), "app.ts")],
          compile: { outfile, aot: true, obfuscate: true },
        });
        const map = readMap(executableName(outfile));
        expect({ version: map.version, file: map.file }).toEqual({ version: 3, file: executableName("app") });
        expect(map.sources.map(source => basename(source)).sort()).toEqual(
          expect.arrayContaining(["app.ts", "concealed-module.ts"]),
        );
        expect(map.names).toEqual(expect.arrayContaining(functionNames));
      }),
    buildLimit,
  );

  test(
    'Bun.build writes the map for sourcemap: "external"',
    () =>
      slot(async () => {
        using dir = tempDir("aot-obfuscate-api-sourcemap", program);
        const outfile = join(String(dir), "api", "app");
        await Bun.build({
          entrypoints: [join(String(dir), "app.ts")],
          sourcemap: "external",
          compile: { outfile, aot: true },
        });
        expect(readMap(executableName(outfile)).names).toEqual(expect.arrayContaining(functionNames));
      }),
    buildLimit,
  );

  test.each(refusals)("Bun.build rejects compile: %j", async (compile, message) => {
    using dir = tempDir("aot-obfuscate-refused", program);
    expect(await refusalOf(String(dir), compile)).toBe(message);
    expect(readdirSync(String(dir)).filter(name => name.startsWith("refused"))).toEqual([]);
  });
});

// `bun check` gets the global `Bun` from the installed types and the global `JSON` from TypeScript's library. A project without
// a tsconfig.json that has not installed the types is checked with the copy that the executable holds, as if it were installed.
import { describe, expect, test } from "bun:test";
import { bunExe, tempDir } from "harness";
import { cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../aot/harness/run";

const options = (more: object) =>
  JSON.stringify({
    compilerOptions: {
      strict: true,
      noEmit: true,
      target: "esnext",
      module: "esnext",
      moduleResolution: "bundler",
      lib: ["esnext"],
      ...more,
    },
  });

const smallTypes = {
  "types/bun/package.json": JSON.stringify({ name: "@types/bun", version: "1.0.0", types: "index.d.ts" }),
  "types/bun/index.d.ts": `/// <reference path="./bun.ns.d.ts" />\ndeclare module "bun" { function inspect(value: unknown): string; }\n`,
  "types/bun/bun.ns.d.ts": `import * as BunModule from "bun";\ndeclare global { export import Bun = BunModule; }\n`,
};
const worlds: Record<string, Record<string, string>> = {
  "no types of Bun": { "tsconfig.json": options({ typeRoots: ["./no-types-here"] }) },
  "a small @types/bun": {
    "tsconfig.json": options({ typeRoots: ["./types"], types: ["bun"], skipLibCheck: false }),
    ...smallTypes,
  },
  "the types of Bun of this repository": {
    "tsconfig.json": options({
      typeRoots: [join(import.meta.dir, "..", "..", "..", "packages")],
      types: ["bun-types"],
      skipLibCheck: true,
    }),
  },
};

const usesGlobalBun = `export const shown = Bun.inspect(1);\n`;

const passesTypeArguments = `export const text = JSON.stringify<{ a: number }>({ a: 1 });
export const throughGlobalThis = globalThis.JSON.parse<{ a: number }>("{}");
const own = { parse: (text: string) => text };
export const ofItsOwn = own.parse<string>("{}");
export const two = JSON.parse<{ a: number }, string>("{}");
export const isWhatIsWritten: string = JSON.parse<{ a: number }>("{}");
`;

const cannotFindBun =
  "error TS2868: Cannot find name 'Bun'. Do you need to install type definitions for Bun? Try `bun add -d @types/bun` and then add 'bun' to the types field in your tsconfig.";

async function check(files: Record<string, string>, ...args: string[]) {
  using dir = tempDir("check-installed-bun-types", files);
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", ...args], String(dir));
  return { stdout: stdout.trim().split("\n"), stderr, exitCode };
}

for (const [world, files] of Object.entries(worlds)) {
  test.concurrent(`with ${world}: the global Bun is declared only by installed types`, async () => {
    const expected =
      world === "no types of Bun"
        ? { stdout: ["a.ts(1,22): " + cannotFindBun], exitCode: 1 }
        : { stdout: [""], exitCode: 0 };
    expect(await check({ ...files, "a.ts": usesGlobalBun })).toMatchObject(expected);
  });

  test.concurrent(`with ${world}: JSON.parse and JSON.stringify take no type arguments`, async () => {
    expect(await check({ ...files, "a.ts": passesTypeArguments })).toMatchObject({
      stdout: [
        "a.ts(1,36): error TS2558: Expected 0 type arguments, but got 1.",
        "a.ts(2,56): error TS2558: Expected 0 type arguments, but got 1.",
        "a.ts(4,35): error TS2558: Expected 0 type arguments, but got 1.",
        "a.ts(5,31): error TS2558: Expected 0 type arguments, but got 2.",
        "a.ts(6,51): error TS2558: Expected 0 type arguments, but got 1.",
      ],
      exitCode: 1,
    });
  });
}

test("without the types of Bun, the global Bun is not found, and the note says how to get them", async () => {
  const { stdout, stderr, exitCode } = await check({
    ...worlds["no types of Bun"],
    "a.ts": `export const server = Bun.serve({});\n`,
  });
  expect({ stdout, exitCode }).toEqual({ stdout: ["a.ts(1,23): " + cannotFindBun], exitCode: 1 });
  expect(stderr).toContain(
    "note: Bun's type definitions (console, fetch, Bun, bun:test) are not installed. Run: bun add -d @types/bun",
  );
});

test("types of Bun that tsconfig.json leaves out stay out", async () => {
  const tsconfig = JSON.stringify({ ...JSON.parse(options({ typeRoots: ["./types"], types: [] })), files: ["a.ts"] });
  const files = { "tsconfig.json": tsconfig, ...smallTypes, "a.ts": usesGlobalBun };
  const { stdout, stderr, exitCode } = await check(files);
  expect({ stdout, exitCode }).toEqual({ stdout: ["a.ts(1,22): " + cannotFindBun], exitCode: 1 });
  expect(stderr).toContain(
    "note: Bun's type definitions (console, fetch, Bun, bun:test) are installed, but tsconfig.json does not include them.",
  );
});

test("a global Bun that the project declares is the project's", async () => {
  for (const declaration of [
    `declare var Bun: { answer: 42 };\n`,
    `export {};\ndeclare global {\n  var Bun: { answer: 42 };\n}\n`,
  ]) {
    const files = {
      ...worlds["no types of Bun"],
      "bun.d.ts": declaration,
      "a.ts": `export const answer: 42 = Bun.answer;\n`,
    };
    expect(await check(files)).toMatchObject({ stdout: [""], exitCode: 0 });
  }
});

describe("without a tsconfig.json and without @types/bun", () => {
  const builtIn =
    "Without a tsconfig.json, Bun checks with its built-in type definitions (console, fetch, Bun, bun:test).";
  const withoutThem = " To check without them, add a tsconfig.json.";
  const forTheEditor = " For your editor to have them, run: bun add -d @types/bun";
  const usesBuiltIn = "note: " + builtIn;
  // An error can be one that the file does not have without the types, so the note beside one says how to go back.
  const noteOf = (exitCode: number) => `note: ${builtIn}${exitCode ? withoutThem : ""}${forTheEditor}\n`;
  const notInstalled =
    "note: Bun's type definitions (console, fetch, Bun, bun:test) are not installed. Run: bun add -d @types/bun";
  const cannotFindConsole =
    "a.ts(1,1): error TS2584: Cannot find name 'console'. Do you need to change your target library? Try changing the 'lib' compiler option to include 'dom'.";
  const packageJson = (name: string) => JSON.stringify({ name, version: "1.0.0", types: "index.d.ts" });
  const listedIn = (stdout: string[], directory: string) => stdout.filter(line => line.includes(directory));

  const programs: Record<string, { text: string; stdout: string[] }> = {
    "console": { text: `console.log(1);\n`, stdout: [""] },
    "bun:test and the global Bun": {
      text: `import { expect, test } from "bun:test";\ntest("x", () => {\n  expect(Bun.version).toBeString();\n});\n`,
      stdout: [""],
    },
    "bun:sqlite": {
      text: `import { Database } from "bun:sqlite";\nexport const rows: unknown[] = new Database(":memory:").query("select 1").all();\n`,
      stdout: [""],
    },
    "node:fs": {
      text: `import { readFileSync } from "node:fs";\nexport const text: string = readFileSync("a.ts", "utf8");\n`,
      stdout: [""],
    },
    "the module bun": {
      text: `import { $, type BunFile } from "bun";\nexport const file: BunFile = Bun.file("a.ts");\nexport const shell: typeof $ = Bun.$;\n`,
      stdout: [""],
    },
    "a value that does not fit Bun's types": {
      text: `export const port: string = Bun.serve({ fetch: () => new Response("") }).port;\n`,
      stdout: [
        "a.ts(1,14): error TS2322: Type 'number | undefined' is not assignable to type 'string'.",
        "  Type 'undefined' is not assignable to type 'string'.",
      ],
    },
    "a matcher that bun:test does not have": {
      text: `import { expect } from "bun:test";\nexpect(1).toBeOdder();\n`,
      stdout: [
        "a.ts(2,11): error TS2551: Property 'toBeOdder' does not exist on type 'Matchers<number>'. Did you mean 'toBeOdd'?",
      ],
    },
    // `bun check --aot` excuses this where the types are not installed. Here they count as installed.
    "a parameter of a function that is given to a value of type any": {
      text: `declare const untyped: any;\nuntyped(function (request) {\n  return request;\n});\nconsole.log(Bun.version);\n`,
      stdout: ["a.ts(2,19): error TS7006: Parameter 'request' implicitly has an 'any' type."],
    },
  };

  for (const [what, { text, stdout }] of Object.entries(programs)) {
    test.concurrent(`${what} is checked with the types that Bun holds`, async () => {
      const checked = await check({ "a.ts": text }, "a.ts");
      expect({ stdout: checked.stdout, exitCode: checked.exitCode }).toEqual({ stdout, exitCode: stdout[0] ? 1 : 0 });
      expect(checked.stderr).toStartWith(noteOf(checked.exitCode));
      expect(checked.stderr).not.toContain(notInstalled);
    });
  }

  test.concurrent("the whole directory is checked with them too", async () => {
    const checked = await check({ "a.ts": programs["console"].text, "b.test.ts": programs["bun:sqlite"].text });
    expect(checked).toMatchObject({ stdout: [""], exitCode: 0 });
    expect(checked.stderr).toContain(usesBuiltIn);
  });

  test.concurrent("an installed @types/bun is read in their place", async () => {
    const installed = Object.fromEntries(
      Object.entries(smallTypes).map(([path, text]) => [path.replace("types/", "node_modules/@types/"), text]),
    );
    const files = {
      ...installed,
      "a.ts": `export const shown: string = Bun.inspect(1);\nexport const version = Bun.version;\n`,
    };
    const [checked, listed] = await Promise.all([check(files, "a.ts"), check(files, "a.ts", "--listFiles")]);
    expect({ stdout: checked.stdout, exitCode: checked.exitCode }).toEqual({
      stdout: ["a.ts(2,28): error TS2339: Property 'version' does not exist on type 'typeof import(\"bun\")'."],
      exitCode: 1,
    });
    expect(checked.stderr).not.toContain(usesBuiltIn);
    expect(listedIn(listed.stdout, "/$bun/")).toEqual([]);
  });

  // `bun install` decides what the types of such a project are, so nothing changes for it.
  const asksForTypesItself: Record<string, { files: Record<string, string>; note: string }> = {
    "has installed bun-types without @types/bun": {
      files: {
        "node_modules/bun-types/package.json": packageJson("bun-types"),
        "node_modules/bun-types/index.d.ts": `declare var Bun: { version: string };\n`,
      },
      note: notInstalled,
    },
    "has an @types/bun without a package.json": {
      files: { "node_modules/@types/bun/index.d.ts": `declare var Bun: { version: string };\n` },
      note: notInstalled,
    },
    "names @types/bun in package.json and has not run bun install": {
      files: { "packages/app/package.json": JSON.stringify({ devDependencies: { "@types/bun": "1.2.0" } }) },
      note: "note: 1 dependency in package.json is not installed. Run: bun install",
    },
    "names @types/bun in a package.json with a comment and a trailing comma": {
      files: { "packages/app/package.json": `{\n  // types\n  "devDependencies": { "@types/bun": "1.2.0", },\n}\n` },
      note: notInstalled,
    },
    "names bun-types in the package.json of its workspace": {
      files: { "package.json": JSON.stringify({ workspaces: ["packages/*"], dependencies: { "bun-types": "*" } }) },
      note: notInstalled,
    },
  };

  for (const [what, { files, note }] of Object.entries(asksForTypesItself)) {
    test.concurrent(`a project that ${what} is checked with what it has installed`, async () => {
      using dir = tempDir("check-installed-bun-types", {
        "packages/app/package.json": JSON.stringify({ name: "app" }),
        "packages/app/a.ts": programs["console"].text,
        ...files,
      });
      const cwd = join(String(dir), "packages", "app");
      const [checked, listed] = await Promise.all([
        run([bunExe(), "check", "a.ts"], cwd),
        run([bunExe(), "check", "a.ts", "--listFiles"], cwd),
      ]);
      expect({ stdout: checked.stdout.trim().split("\n"), exitCode: checked.exitCode }).toEqual({
        stdout: [cannotFindConsole],
        exitCode: 1,
      });
      expect(checked.stderr).toContain(note);
      expect(checked.stderr).not.toContain(usesBuiltIn);
      expect(listedIn(listed.stdout.split("\n"), "/$bun/")).toEqual([]);
    });
  }

  // What `bun install` put above a file counts for the file, whatever directory the check starts in.
  const smallTypesIn = (directory: string) =>
    Object.fromEntries(
      Object.entries(smallTypes).map(([path, text]) => [
        `${directory}/${path.replace("types/", "node_modules/@types/")}`,
        text,
      ]),
    );

  test.concurrent(
    "a file of a project that has installed the types is checked with those, from any directory",
    async () => {
      using dir = tempDir("check-installed-bun-types", {
        ...smallTypesIn("project"),
        "project/a.ts": `export const shown: string = Bun.inspect(1);\nexport const version = Bun.version;\n`,
        "elsewhere/empty.ts": "",
      });
      for (const [cwd, file] of [
        [String(dir), join("project", "a.ts")],
        [join(String(dir), "elsewhere"), join(String(dir), "project", "a.ts")],
      ]) {
        const [checked, listed] = await Promise.all([
          run([bunExe(), "check", file], cwd),
          run([bunExe(), "check", file, "--listFiles"], cwd),
        ]);
        expect(checked.stdout).toEndWith(
          `a.ts(2,28): error TS2339: Property 'version' does not exist on type 'typeof import("bun")'.\n`,
        );
        expect(checked.stderr).not.toContain(usesBuiltIn);
        expect(checked.stderr).not.toContain(notInstalled);
        expect(listedIn(listed.stdout.split("\n"), "/$bun/")).toEqual([]);
      }
    },
  );

  test.concurrent("a file is checked with the @types/node of its project, from a directory above", async () => {
    using dir = tempDir("check-installed-bun-types", {
      "app/node_modules/@types/node/package.json": packageJson("@types/node"),
      "app/node_modules/@types/node/index.d.ts": `declare var process: { own: true };\n`,
      "app/a.ts": `/// <reference types="node" />\nexport const own: true = process.own;\nexport const version: string = Bun.version;\n`,
    });
    const file = join("app", "a.ts");
    const { stdout, stderr, exitCode } = await run([bunExe(), "check", file, "--listFiles"], String(dir));
    const nodeTypes = listedIn(stdout.split("\n"), "@types/node/index.d.ts");
    expect(nodeTypes.map(line => line.startsWith("/$bun/"))).toEqual([false]);
    expect(stderr).toContain(usesBuiltIn);
    expect(exitCode).toBe(0);
  });

  // The type roots above one checked file are not the type roots of a reference in another.
  test.concurrent("a reference to types finds the package above its own file, in a check of two packages", async () => {
    const maps = (directory: string, version: string) => ({
      [`${directory}/node_modules/@types/maps/package.json`]: JSON.stringify({
        name: "@types/maps",
        version,
        types: "index.d.ts",
      }),
      [`${directory}/node_modules/@types/maps/index.d.ts`]: `declare const maps_${directory}: "${directory}";\n`,
      [`${directory}/index.ts`]: `/// <reference types="maps" />\nexport const own: "${directory}" = maps_${directory};\nexport const version: string = Bun.version;\n`,
    });
    using dir = tempDir("check-installed-bun-types", { ...maps("a", "1.0.0"), ...maps("b", "2.0.0") });
    for (const files of [
      [join("a", "index.ts"), join("b", "index.ts")],
      [join("b", "index.ts"), join("a", "index.ts")],
    ]) {
      const { stdout, stderr, exitCode } = await run([bunExe(), "check", ...files], String(dir));
      expect(stdout).toBe("");
      expect(stderr).toStartWith(noteOf(0));
      expect(exitCode).toBe(0);
    }
  });

  // Bun's types refer to the types of Node.js, so the program has those once, for every file: the first that the
  // checked files have above them.
  test.concurrent("a check of two packages with their own @types/node has one of the two", async () => {
    const node = (directory: string, version: string) => ({
      [`${directory}/node_modules/@types/node/package.json`]: JSON.stringify({
        name: "@types/node",
        version,
        types: "index.d.ts",
      }),
      [`${directory}/node_modules/@types/node/index.d.ts`]: `declare var process: { of_${directory}: true };\n`,
    });
    using dir = tempDir("check-installed-bun-types", {
      ...node("a", "18.0.0"),
      ...node("b", "20.0.0"),
      "a/index.ts": `export const version: string = Bun.version;\n`,
      "b/index.ts": `/// <reference types="node" />\nexport const keys = Object.keys(process);\n`,
    });
    for (const [first, second] of [
      ["a", "b"],
      ["b", "a"],
    ]) {
      const files = [join(first, "index.ts"), join(second, "index.ts"), "--listFiles"];
      const { stdout, exitCode } = await run([bunExe(), "check", ...files], String(dir));
      const nodeTypes = listedIn(stdout.replaceAll("\\", "/").split("\n"), "@types/node/index.d.ts");
      expect(nodeTypes.map(line => line.slice(line.indexOf(`/${first}/node_modules/`)))).toEqual([
        `/${first}/node_modules/@types/node/index.d.ts`,
      ]);
      expect(exitCode).toBe(0);
    }
  });

  // The project itself has no types of Bun, so the program has the ones that Bun holds, and no second copy beside them.
  test.concurrent(
    "a file that the program imports from a package with its own @types/bun finds the same types",
    async () => {
      using dir = tempDir("check-installed-bun-types", {
        ...smallTypesIn("packages/app"),
        "packages/app/src/util.ts": `import { file } from "bun";\nexport const text: Promise<string> = file("a.ts").text();\n`,
        "scripts/build.ts": `import { text } from "../packages/app/src/util.ts";\nconsole.log(Bun.version, await text);\n`,
      });
      const file = join("scripts", "build.ts");
      const [checked, listed] = await Promise.all([
        run([bunExe(), "check", file], String(dir)),
        run([bunExe(), "check", file, "--listFiles"], String(dir)),
      ]);
      expect(checked.stdout).toBe("");
      expect(checked.stderr).toContain(usesBuiltIn);
      expect(checked.exitCode).toBe(0);
      const files = listed.stdout.split("\n");
      expect(listedIn(files, "packages/app/node_modules")).toEqual([]);
      expect(listedIn(files, "/$bun/packages/node_modules/@types/bun/index.d.ts")).toHaveLength(1);
    },
  );

  test.concurrent("a tsconfig.json has the project checked as tsc checks it", async () => {
    const checked = await check({ "tsconfig.json": options({}), "a.ts": usesGlobalBun });
    expect({ stdout: checked.stdout, exitCode: checked.exitCode }).toEqual({
      stdout: ["a.ts(1,22): " + cannotFindBun],
      exitCode: 1,
    });
    expect(checked.stderr).toContain(notInstalled);
    expect(checked.stderr).not.toContain(usesBuiltIn);
  });

  test.concurrent("a tsconfig.json cannot name the directory of the types that Bun holds", async () => {
    const tsconfig = options({ typeRoots: ["/$bun/packages/node_modules/@types"], types: ["bun"] });
    const files = {
      "configured/tsconfig.json": tsconfig,
      "configured/a.ts": usesGlobalBun,
      "bare/b.ts": `export const version: number = Bun.version;\n`,
    };
    const cannotFindTypes = "error TS2688: Cannot find type definition file for 'bun'.";
    const alone = await check(files, "configured/a.ts");
    expect(alone.stdout).toContain(cannotFindTypes);
    expect(alone.stderr).not.toContain(usesBuiltIn);
    expect(alone.exitCode).toBe(1);
    // Nor in a request with a program that is checked with them.
    const together = await check(files, "configured/a.ts", "bare/b.ts");
    expect(together.stdout).toContain(cannotFindTypes);
    expect(together.stdout).toContain(
      "bare/b.ts(1,14): error TS2322: Type 'string' is not assignable to type 'number'.",
    );
    // One note about Bun's types: the one that says what to do about an error.
    expect(together.stderr).toContain(notInstalled);
    expect(together.stderr).not.toContain(usesBuiltIn);
    expect(together.exitCode).toBe(1);
  });

  test.concurrent("--types and --typeRoots have it checked with what is installed", async () => {
    const files = { "a.ts": programs["console"].text };
    const [typeRoots, types, emptyTypes] = await Promise.all([
      check(files, "--typeRoots", "types", "a.ts"),
      check(files, "--types", "node", "a.ts"),
      check(files, "--types", "", "a.ts"),
    ]);
    expect({ stdout: typeRoots.stdout, exitCode: typeRoots.exitCode }).toEqual({
      stdout: [cannotFindConsole],
      exitCode: 1,
    });
    expect(typeRoots.stderr).toContain(notInstalled);
    expect(types).toMatchObject({
      stdout: expect.arrayContaining(["error TS2688: Cannot find type definition file for 'node'."]),
      exitCode: 1,
    });
    expect({ stdout: emptyTypes.stdout, exitCode: emptyTypes.exitCode }).toEqual({
      stdout: [cannotFindConsole],
      exitCode: 1,
    });
    for (const checked of [typeRoots, types, emptyTypes]) expect(checked.stderr).not.toContain(usesBuiltIn);
  });

  // Two copies of `@types/node` declare each global twice, which is an error in the file of the project that names one.
  test.concurrent("the project's own @types/node is the only one, where the project's files find it", async () => {
    const ownNode = (directory: string) => ({
      [`${directory}/package.json`]: packageJson("@types/node"),
      [`${directory}/index.d.ts`]: `declare var process: { own: true };\n`,
    });
    const usesBoth = `export const own: true = process.own;\nexport const version: string = Bun.version;\n`;
    const hoisted = { ...ownNode("node_modules/@types/node"), "a.ts": usesBoth };
    const nested = {
      ...ownNode("node_modules/dependency/node_modules/@types/node"),
      "node_modules/dependency/package.json": packageJson("dependency"),
      "node_modules/dependency/index.d.ts": `/// <reference types="node" />\nexport declare const pid: typeof process.pid;\n`,
      "a.ts": `import { pid } from "dependency";\nexport const id: number = pid;\nexport const version: string = Bun.version;\n`,
    };
    const [inHoisted, inNested] = await Promise.all([
      check(hoisted, "a.ts", "--listFiles"),
      check(nested, "a.ts", "--listFiles"),
    ]);
    const nodeTypes = (stdout: string[]) =>
      listedIn(stdout, "@types/node/index.d.ts").map(line => line.startsWith("/$bun/"));
    expect({ exitCode: inHoisted.exitCode, heldByBun: nodeTypes(inHoisted.stdout) }).toEqual({
      exitCode: 0,
      heldByBun: [false],
    });
    expect({ exitCode: inNested.exitCode, heldByBun: nodeTypes(inNested.stdout) }).toEqual({
      exitCode: 0,
      heldByBun: [true],
    });
  });

  // A build reports through its log, which has no word about the editor.
  const entryPoints: Record<string, { cmd: (file: string) => string[]; ran?: string; note: string }> = {
    "bun --check": { cmd: file => ["--check", file], ran: "true\n", note: noteOf(1) },
    "bun run --check": { cmd: file => ["run", "--check", file], ran: "true\n", note: noteOf(1) },
    "bun test --check": { cmd: file => ["test", "--check", file], note: noteOf(1) },
    "bun build --check": {
      cmd: file => ["build", "--target", "bun", "--check", file, "--outdir", "out-" + file],
      note: `note: ${builtIn}${withoutThem}\n`,
    },
  };

  for (const [what, { cmd, ran, note }] of Object.entries(entryPoints)) {
    test.concurrent(`${what} checks with them, and says so only beside an error`, async () => {
      using dir = tempDir("check-installed-bun-types", {
        "right.test.ts": `import { expect, test } from "bun:test";\nif (Bun.main !== import.meta.path) test("x", () => expect(Bun.version).toBeString());\nelse console.log(Bun.version.length > 0);\n`,
        "wrong.test.ts": `import { expect, test } from "bun:test";\ntest("x", () => expect(Bun.version.nothing).toBe(1));\n`,
      });
      const [right, wrong] = await Promise.all([
        run([bunExe(), ...cmd("right.test.ts")], String(dir)),
        run([bunExe(), ...cmd("wrong.test.ts")], String(dir)),
      ]);
      if (ran !== undefined) expect(right.stdout).toBe(ran);
      expect(right.stdout + right.stderr).not.toContain("error");
      expect(right.stderr).not.toContain(usesBuiltIn);
      expect(right.exitCode).toBe(0);
      expect(wrong.stdout + wrong.stderr).toContain("TS2339: Property 'nothing' does not exist on type 'string'.");
      expect(wrong.stdout + wrong.stderr).not.toContain("Cannot find");
      expect(wrong.stderr).toContain(note);
      expect(wrong.exitCode).toBe(1);
    });
  }

  // A declaration file that is published may only name types that its project has installed.
  test.concurrent("bun build --dts reads only installed types", async () => {
    using dir = tempDir("check-installed-bun-types", { "a.ts": `export const version = Bun.version;\n` });
    const cmd = [bunExe(), "build", "--target", "bun", "--dts", "a.ts", "--outdir", "out"];
    const { stdout, stderr, exitCode } = await run(cmd, String(dir));
    expect(stdout + stderr).toContain("TS2868: Cannot find name 'Bun'.");
    expect(exitCode).toBe(1);
  });

  test.concurrent("Bun.build({ check: true }) checks with them, more than once in a process", async () => {
    using dir = tempDir("check-installed-bun-types", {
      "a.ts": `export const version: string = Bun.version;\n`,
      "wrong.ts": `export const version: number = Bun.version;\nexport const length: string = Bun.version.length;\n`,
      "build.ts": `const shown = log => log.level + ": " + log.message + log.notes.map(note => " (" + note.message + ")").join("");
for (const entry of ["a.ts", "wrong.ts", "a.ts"]) {
  const built = await Bun.build({ entrypoints: [entry], target: "bun", check: true, throw: false });
  console.log(entry, built.success, built.logs.map(shown).join("; "));
}
// Each entry of what a failed build throws is an error of the program.
const thrown = await Bun.build({ entrypoints: ["wrong.ts"], target: "bun", check: true }).catch(error => error);
console.log(thrown.errors.map(error => error.level + " at line " + error.position.line).join("; "));
`,
    });
    const { stdout, exitCode } = await run([bunExe(), "build.ts"], String(dir));
    expect(stdout.split("\n")).toEqual([
      "a.ts true ",
      `wrong.ts false error: TS2322: Type 'string' is not assignable to type 'number'. (${builtIn}${withoutThem}); error: TS2322: Type 'number' is not assignable to type 'string'.`,
      "a.ts true ",
      "error at line 1; error at line 2",
      "",
    ]);
    expect(exitCode).toBe(0);
  });

  test.concurrent("an error in a declaration file that Bun holds is where the file of the package has it", async () => {
    const declared = readFileSync(
      join(import.meta.dir, "..", "..", "..", "packages", "bun-types", "globals.d.ts"),
      "utf8",
    );
    const lines = declared.replaceAll("\r\n", "\n").split("\n");
    const line = lines.findIndex(text => /^\s*readonly dir: string;/.test(text));
    const column = lines[line].indexOf("dir");
    const text = `import "bun";\ndeclare global {\n  interface ImportMeta {\n    dir: number;\n  }\n}\n`;
    const { stdout } = await check({ "a.ts": text }, "a.ts", "--skipLibCheck", "false");
    expect(listedIn(stdout, "bun-types/globals.d.ts")).toEqual([
      `/$bun/packages/node_modules/bun-types/globals.d.ts(${line + 1},${column + 1}): error TS2687: All declarations of 'dir' must have identical modifiers.`,
    ]);
  });

  // The executable holds the packages of this repository as an install lays them out, so one is made of the same files.
  const packages = join(import.meta.dir, "..", "..", "..", "packages", "bun-types");
  const dependencies = { "@types/node": join("@types", "node"), "undici-types": "undici-types" };
  const hasDependencies = Object.values(dependencies).every(it =>
    existsSync(join(packages, "node_modules", it, "package.json")),
  );

  function install(dir: string) {
    const modules = join(dir, "node_modules");
    mkdirSync(join(modules, "@types", "bun"), { recursive: true });
    writeFileSync(join(modules, "@types", "bun", "package.json"), `{"name":"@types/bun","types":"./index.d.ts"}\n`);
    writeFileSync(join(modules, "@types", "bun", "index.d.ts"), `/// <reference types="bun-types" />\n`);
    cpSync(packages, join(modules, "bun-types"), {
      recursive: true,
      filter: path =>
        !path.includes("node_modules") &&
        (statSync(path).isDirectory() || path.endsWith(".d.ts") || path === join(packages, "package.json")),
    });
    for (const [name, directory] of Object.entries(dependencies)) {
      cpSync(join(packages, "node_modules", directory), join(modules, name), { recursive: true, dereference: true });
    }
  }

  // What the project has installed besides, in both.
  const chai = {
    "node_modules/chai/package.json": packageJson("chai"),
    "node_modules/chai/index.d.ts": `export declare const assert: { own: true };\nexport declare const should: unknown;\n`,
  };
  const olderNode = {
    "node_modules/@types/node/package.json": packageJson("@types/node"),
    "node_modules/@types/node/index.d.ts": `import "undici-types";\ndeclare global {\n  var process: { own: true };\n}\n`,
    "node_modules/undici-types/package.json": packageJson("undici-types"),
    "node_modules/undici-types/index.d.ts": `export interface Headers {\n  own: true;\n}\nexport type RequestCredentials = "own";\n`,
  };

  const againstAnInstall: Record<string, { text: string; args: string[]; own?: Record<string, string> }> = {
    "errors in the program": { text: programs["a value that does not fit Bun's types"].text, args: [] },
    "the files of a program that imports the module bun": {
      text: programs["the module bun"].text,
      args: ["--listFiles"],
    },
    "why each file is in the program": { text: programs["bun:sqlite"].text, args: ["--explainFiles"] },
    "errors in the declarations that the program's own declarations cause": {
      text: `import "bun";\ndeclare global {\n  interface Response {\n    ok: 1;\n  }\n  interface ImportMeta {\n    dir: number;\n  }\n}\n`,
      args: ["--skipLibCheck", "false"],
    },
    "a type of a package of theirs that a declaration of the program names": {
      text: `export const type = new Response("").type;\nexport const file = Bun.file("a.ts");\n`,
      args: ["--declaration"],
    },
    "a package of the project that their declarations import": {
      text: `/// <reference types="bun-types/vitest" />\nimport { assert } from "vitest";\nexport const own: true = assert.own;\nexport const nothing = assert.nothing;\n`,
      args: [],
      own: chai,
    },
    "the files of a project with its own @types/node and what that one imports": {
      text: `export const own: true = process.own;\nexport const version: string = Bun.version;\n`,
      args: ["--listFiles"],
      own: olderNode,
    },
  };

  for (const [what, { text, args, own = {} }] of Object.entries(againstAnInstall)) {
    test.skipIf(!hasDependencies).concurrent(`${what}: what an install of the same types reports`, async () => {
      using dir = tempDir("check-installed-bun-types", { "installed/project/a.ts": text, "bare/project/a.ts": text });
      install(join(String(dir), "installed"));
      for (const world of ["installed", "bare"]) {
        for (const [path, text] of Object.entries(own)) {
          mkdirSync(join(String(dir), world, path, ".."), { recursive: true });
          writeFileSync(join(String(dir), world, path), text);
        }
      }
      const checkIn = async (world: string) => {
        const cwd = join(String(dir), world, "project");
        const { stdout, stderr, exitCode } = await run([bunExe(), "check", "a.ts", ...args], cwd);
        // An error in a file that Bun holds stands before the project's, by its path.
        const lines = stdout.replaceAll("\r\n", "\n").split("\n").sort();
        return { lines, exitCode, usesBuiltIn: stderr.includes(usesBuiltIn) };
      };
      const [bare, installed] = await Promise.all([checkIn("bare"), checkIn("installed")]);
      // The packages of Bun's types are in the executable. What else the project has installed is where it is.
      const ownPackages = Object.keys(own).map(path => /^node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(path)![1]);
      const root = String(dir).replaceAll("\\", "/");
      const asHeldByBun = (line: string) =>
        line
          .replaceAll(`${root}/installed/`, `${root}/bare/`)
          .replace(/(?:\S*\/bare|\.\.)\/node_modules\/((?:@[^/]+\/)?[^/]+)/g, (path, name) =>
            ownPackages.includes(name) ? path : "/$bun/packages/node_modules/" + name,
          );
      const expected = installed.lines.map(asHeldByBun);
      expect(installed.usesBuiltIn).toBe(false);
      expect(bare).toEqual({ lines: expected.sort(), exitCode: installed.exitCode, usesBuiltIn: true });
    });
  }
});

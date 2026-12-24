import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir, tempDirWithFiles } from "harness";

const ext = isWindows ? ".exe" : "";

async function run(cmd: string[], cwd: string) {
  await using proc = Bun.spawn({
    cmd,
    env: bunEnv,
    cwd,
    stdio: ["inherit", "pipe", "pipe"],
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

// Cap in-flight `--compile` builds: each one reads + rewrites a full standalone
// executable, and running all of them at once exhausts CI memory/IO
// (see the note at the top of test/bundler/bundler_compile.test.ts).
const maxConcurrentCompiles = 4;
let activeCompiles = 0;
const compileWaiters: (() => void)[] = [];
async function withCompileSlot<T>(fn: () => Promise<T>): Promise<T> {
  while (activeCompiles >= maxConcurrentCompiles) {
    const { promise, resolve } = Promise.withResolvers<void>();
    compileWaiters.push(resolve);
    await promise;
  }
  activeCompiles++;
  try {
    return await fn();
  } finally {
    activeCompiles--;
    compileWaiters.shift()?.();
  }
}

async function compileAndRun(dir: string, entrypoint: string) {
  return await withCompileSlot(async () => {
    await using out = tempDir("type-export-compiled", {});
    const outfile = out + `/compiled${ext}`;
    const buildResult = await run(
      [bunExe(), "build", "--compile", "--bytecode", "--format=esm", entrypoint, "--outfile", outfile],
      dir,
    );
    expect(buildResult.stderr).toBe("");
    expect(buildResult.exitCode).toBe(0);

    return await run([outfile], dir);
  });
}

const a_file = `
  export type my_string = "1";

  export type my_value = "2";
  export const my_value = "2";

  export const my_only = "3";
`;

const a_no_value = `
  export type my_string = "1";
  export type my_value = "2";
  export const my_only = "3";
`;

const a_with_value = `
  export type my_string = "1";
  export const my_value = "2";
`;

const b_files = [
  {
    name: "export from",
    value: `export { my_string, my_value, my_only } from "./a.ts";`,
  },
  {
    name: "import then export",
    value: `
      import { my_string, my_value, my_only } from "./a.ts";
      export { my_string, my_value, my_only };
    `,
  },
  {
    name: "export star",
    value: `export * from "./a.ts";`,
  },
  {
    name: "export merge",
    value: `export * from "./a_no_value.ts"; export * from "./a_with_value.ts"`,
  },
];

const c_files = [
  { name: "require", value: `console.log(JSON.stringify(require("./b")));` },
  { name: "import star", value: `import * as b from "./b"; console.log(JSON.stringify(b));` },
  { name: "await import", value: `console.log(JSON.stringify(await import("./b")));` },
  {
    name: "import individual",
    value: `
      import { my_string, my_value, my_only } from "./b";
      console.log(JSON.stringify({ my_only, my_value }));
    `,
  },
];

for (const b_file of b_files) {
  describe(`re-export with ${b_file.name}`, () => {
    for (const c_file of c_files) {
      describe(`import with ${c_file.name}`, () => {
        const dir = tempDirWithFiles("type-export", {
          "a.ts": a_file,
          "b.ts": b_file.value,
          "c.ts": c_file.value,
          "a_no_value.ts": a_no_value,
          "a_with_value.ts": a_with_value,
        });

        describe.each(["run", "compile", "build"])("%s", mode => {
          // TODO: "run" is skipped until ESM module_info is enabled in the runtime transpiler.
          // Currently module_info is only generated for standalone ESM bytecode (--compile).
          // Once enabled, flip this to include "run".
          const testFn = mode === "run" ? test.skip : test.concurrent;
          testFn("works", async () => {
            let result: { stdout: string; stderr: string; exitCode: number };
            if (mode === "compile") {
              result = await compileAndRun(dir, dir + "/c.ts");
            } else if (mode === "build") {
              const build_result = await Bun.build({
                entrypoints: [dir + "/c.ts"],
                outdir: dir + "/dist",
              });
              expect(build_result.success).toBe(true);
              result = await run([bunExe(), "run", dir + "/dist/c.js"], dir);
            } else {
              result = await run([bunExe(), "run", "c.ts"], dir);
            }

            const parsedOutput = JSON.parse(result.stdout.trim());
            expect(parsedOutput).toEqual({ my_value: "2", my_only: "3" });
            expect(result.exitCode).toBe(0);
          });
        });
      });
    }
  });
}

describe("import not found", () => {
  for (const [ccase, target_value, name] of [
    [``, /SyntaxError: Export named 'not_found' not found in module '[^']+?'\./, "none"],
    [
      `export default function not_found() {};`,
      /SyntaxError: Export named 'not_found' not found in module '[^']+?'\. Did you mean to import default\?/,
      "default with same name",
    ],
    [
      `export type not_found = "not_found";`,
      /SyntaxError: Export named 'not_found' not found in module '[^']+?'\./,
      "type",
    ],
  ] as const)
    test.concurrent(`${name}`, async () => {
      await using dir = tempDir("type-export", {
        "a.ts": ccase,
        "b.ts": /*js*/ `
          import { not_found } from "./a";
          console.log(not_found);
        `,
        "nf.ts": "",
      });

      const result = await run([bunExe(), "run", "b.ts"], dir);

      expect(result.stderr.trim()).toMatch(target_value);
      expect({
        exitCode: result.exitCode,
        stdout: result.stdout.trim(),
      }).toEqual({
        exitCode: 1,
        stdout: "",
      });
    });
});

test.concurrent("js file type export", async () => {
  await using dir = tempDir("type-export", {
    "a.js": "export {not_found};",
  });

  const result = await run([bunExe(), "a.js"], dir);

  expect(result.stderr.trim()).toInclude('error: "not_found" is not declared in this file');
  expect(result.exitCode).toBe(1);
});

test.concurrent("js file type import", async () => {
  await using dir = tempDir("type-import", {
    "b.js": "import {type_only} from './ts.ts';",
    "ts.ts": "export type type_only = 'type_only';",
  });

  const result = await run([bunExe(), "b.js"], dir);

  expect(result.stderr.trim()).toInclude("Export named 'type_only' not found in module '");
  expect(result.stderr.trim()).not.toInclude("Did you mean to import default?");
  expect(result.exitCode).toBe(1);
});

test.concurrent("js file type import with default export", async () => {
  await using dir = tempDir("type-import", {
    "b.js": "import {type_only} from './ts.ts';",
    "ts.ts": "export type type_only = 'type_only'; export default function type_only() {};",
  });

  const result = await run([bunExe(), "b.js"], dir);

  expect(result.stderr.trim()).toInclude("Export named 'type_only' not found in module '");
  expect(result.stderr.trim()).toInclude("Did you mean to import default?");
  expect(result.exitCode).toBe(1);
});

test.concurrent("js file with through export", async () => {
  await using dir = tempDir("type-import", {
    "b.js": "export {type_only} from './ts.ts';",
    "ts.ts": "export type type_only = 'type_only'; export default function type_only() {};",
  });

  const result = await run([bunExe(), "b.js"], dir);

  expect(result.stderr.trim()).toInclude("SyntaxError: export 'type_only' not found in './ts.ts'");
  expect(result.exitCode).toBe(1);
});

test.concurrent("js file with through export 2", async () => {
  await using dir = tempDir("type-import", {
    "b.js": "import {type_only} from './ts.ts'; export {type_only};",
    "ts.ts": "export type type_only = 'type_only'; export default function type_only() {};",
  });

  const result = await run([bunExe(), "b.js"], dir);

  expect(result.stderr.trim()).toInclude("SyntaxError: export 'type_only' not found in './ts.ts'");
  expect(result.exitCode).toBe(1);
});

describe("through export merge", () => {
  // this isn't allowed, even in typescript (tsc emits "Duplicate identifier 'value'.")
  for (const fmt of ["js", "ts"]) {
    describe(fmt, () => {
      for (const [name, mode] of [
        ["through", "export {value} from './b'; export {value} from './c';"],
        ["direct", "export {value} from './b'; export const value = 'abc';"],
        ["direct2", "export const value = 'abc'; export {value};"],
        ["ns", "export * as value from './c'; export * as value from './c';"],
      ]) {
        describe(name, () => {
          const dir = tempDirWithFiles("type-import", {
            ["main." + fmt]: "import {value} from './a'; console.log(value);",
            ["a." + fmt]: mode,
            ["b." + fmt]: fmt === "ts" ? "export type value = 'b';" : "",
            ["c." + fmt]: "export const value = 'c';",
          });

          // Both the entry point and a file it imports report the parser's
          // error. The import path used to hand the file to JSC, which
          // reported "Cannot export a duplicate name 'value'." instead.
          for (const file of ["main." + fmt, "a." + fmt]) {
            test.concurrent(file, async () => {
              const result = await run([bunExe(), file], dir);

              expect(result.stderr.trim()).toInclude('error: Multiple exports with the same name "value"\n');

              expect(result.exitCode).toBe(1);
            });
          }
        });
      }
    });
  }
});

describe("check ownkeys from a star import", () => {
  const dir = tempDirWithFiles("ownkeys-star-import", {
    ["main.ts"]: `
      import * as ns from './a';
      console.log(JSON.stringify({
        keys: Object.keys(ns).sort(),
        ns,
        has_sometype: Object.hasOwn(ns, 'sometype'),
      }));
    `,
    ["a.ts"]: "export * from './b'; export {sometype} from './b';",
    ["b.ts"]: "export const value = 'b'; export const anotherValue = 'another'; export type sometype = 'sometype';",
  });

  const expected = {
    keys: ["anotherValue", "value"],
    ns: {
      anotherValue: "another",
      value: "b",
    },
    has_sometype: false,
  };

  describe.each(["run", "compile"] as const)("%s", mode => {
    const testFn = mode === "run" ? test.skip : test.concurrent;

    testFn("works", async () => {
      const result =
        mode === "compile" ? await compileAndRun(dir, dir + "/main.ts") : await run([bunExe(), "main.ts"], dir);

      expect(result.stderr.trim()).toBe("");
      expect(JSON.parse(result.stdout.trim())).toEqual(expected);
      expect(result.exitCode).toBe(0);
    });
  });
});

test.concurrent("check commonjs", async () => {
  await using dir = tempDir("commonjs", {
    ["main.ts"]: "const {my_value, my_type} = require('./a'); console.log(my_value, my_type);",
    ["a.ts"]: "module.exports = require('./b');",
    ["b.ts"]: "export const my_value = 'my_value'; export type my_type = 'my_type';",
  });
  const result = await run([bunExe(), "main.ts"], dir);
  expect(result.stderr.trim()).toBe("");
  expect(result.stdout.trim()).toBe("my_value undefined");
  expect(result.exitCode).toBe(0);
});

test.concurrent("check merge", async () => {
  await using dir = tempDir("merge", {
    ["main.ts"]: "import {value} from './a'; console.log(value);",
    ["a.ts"]: "export * from './b'; export * from './c';",
    ["b.ts"]: "export const value = 'b';",
    ["c.ts"]: "export const value = 'c';",
  });
  const result = await run([bunExe(), "main.ts"], dir);
  expect(result.stderr.trim()).toInclude(
    "SyntaxError: Export named 'value' cannot be resolved due to ambiguous multiple bindings in module",
  );
  expect(result.exitCode).toBe(1);
});

describe("export * from './module'", () => {
  for (const fmt of ["js", "ts"]) {
    describe(fmt, () => {
      const dir = tempDirWithFiles("export-star", {
        ["main." + fmt]: "import {value} from './a'; console.log(value);",
        ["a." + fmt]: "export * from './b';",
        ["b." + fmt]: "export const value = 'b';",
      });
      for (const file of ["main." + fmt, "a." + fmt]) {
        test.concurrent(file, async () => {
          const result = await run([bunExe(), file], dir);
          expect(result.stderr.trim()).toBe("");
          expect(result.exitCode).toBe(0);
        });
      }
    });
  }
});

describe("export * as ns from './module'", () => {
  for (const fmt of ["js", "ts"]) {
    describe(fmt, () => {
      const dir = tempDirWithFiles("export-star-as", {
        ["main." + fmt]: "import {ns} from './a'; console.log(ns.value);",
        ["a." + fmt]: "export * as ns from './b';",
        ["b." + fmt]: "export const value = 'b';",
      });
      for (const file of ["main." + fmt, "a." + fmt]) {
        test.concurrent(file, async () => {
          const result = await run([bunExe(), file], dir);
          expect(result.stderr.trim()).toBe("");
          expect(result.exitCode).toBe(0);
        });
      }
    });
  }
});

describe("export type {Type} from './module'", () => {
  for (const fmt of ["ts"]) {
    describe(fmt, () => {
      const dir = tempDirWithFiles("export-type", {
        ["main." + fmt]: "import {Type} from './a'; const x: Type = 'test'; console.log(x);",
        ["a." + fmt]: "export type {Type} from './b';",
        ["b." + fmt]: "export type Type = string;",
      });
      for (const file of ["main." + fmt, "a." + fmt]) {
        test.concurrent(file, async () => {
          const result = await run([bunExe(), file], dir);
          expect(result.stderr.trim()).toBe("");
          expect(result.exitCode).toBe(0);
        });
      }
    });
  }
});

describe("an import that only decorator metadata reads", () => {
  const files = {
    "tsconfig.json": JSON.stringify({ compilerOptions: { experimentalDecorators: true, emitDecoratorMetadata: true } }),
    "log.js": `
      Reflect.metadata = (key, types) => () => {
        if (key === "design:paramtypes") console.log(types.map(type => type.id ?? type.name).join());
      };
      export const dec = () => {};
    `,
    "types.ts": `
      export default interface Default {}
      export interface Type {}
      export interface Item {}
      export namespace Types { export type Inner = {} }
      export class Class { static id = "class" }
      export const value = String("value");
    `,
    "other/types.ts": `export const Values = { Inner: { id: "inner" } };`,
    "node_modules/pkg/index.js": `module.exports = { Router: { id: "router" }, version: 1 };`,
    "index.ts": `
      import { dec } from "./log.js";
      import Default, { Type, Item, Types, Class, value } from "./types.ts";
      import { Values } from "./other/types.ts";
      import pkg, { Request, Router, version } from "pkg";
      import { promises } from "node:fs";
      import { PathLike, statSync } from "fs";
      class Foo {
        @dec types(a: Default, b: Type, c: Item[], d: Types.Inner, e: Request, f: promises.FileHandle, g: PathLike) {}
        @dec values(a: Class, b: Values.Inner, c: Router) {}
      }
      console.log(value, version, pkg.version);
      globalThis.keep = statSync;
    `,
  };

  async function buildAndRun(dir: string, flags?: string[]) {
    if (!flags) return run([bunExe(), "index.ts"], dir);
    const build = await run([bunExe(), "build", "index.ts", "--outfile=out.js", ...flags], dir);
    return build.stderr ? build : run([bunExe(), "out.js"], dir);
  }

  test.concurrent.each([
    ["bundled", ["--target=bun"]],
    ["browser", ["--minify"]],
    ["external", ["--target=bun", "--packages=external", "--minify"]],
    ["CommonJS", ["--target=bun", "--packages=external", "--format=cjs"]],
  ])("may be a type: %s", async (_, flags) => {
    using dir = tempDir("metadata-import", files);
    expect(await buildAndRun(String(dir), flags)).toEqual({
      stdout: "Object,Object,Array,Object,Object,Object,Object\nclass,inner,router\nvalue 1 1\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("may be a type that a bundled file re-exports", async () => {
    using dir = tempDir("metadata-import", {
      ...files,
      "barrel.ts": `export { Type, Class } from "./types.ts";`,
      "index.ts": `
        import { dec } from "./log.js";
        import { Type, Class } from "./barrel.ts";
        class Foo { @dec method(a: Type, b: Class) {} }
      `,
    });
    expect(await buildAndRun(String(dir), [])).toEqual({ stdout: "Object,class\n", stderr: "", exitCode: 0 });
  });

  test.concurrent("must exist once other code reads it too", async () => {
    using dir = tempDir("metadata-import", { ...files, "index.ts": files["index.ts"] + "console.log(Type);" });
    const { stderr, exitCode } = await buildAndRun(String(dir), []);
    expect(stderr).toContain('No matching export in "types.ts" for import "Type"');
    expect(exitCode).toBe(1);
  });

  test("is imported by name outside a bundle", () => {
    const transpiler = new Bun.Transpiler({ loader: "ts", trimUnusedImports: true, tsconfig: files["tsconfig.json"] });
    const code = transpiler.transformSync(`import { A } from "barrel"; class B { @dec a: A }`);
    expect(code).toContain(`import { A } from "barrel";`);
  });

  test.concurrent.each([
    ["run", undefined],
    ["not bundled", ["--no-bundle"]],
    ["bundled", ["--target=bun"]],
    ["minified", ["--minify"]],
  ])("is not imported by name if no metadata names it: %s", async (_, flags) => {
    using dir = tempDir("metadata-import", {
      ...files,
      "unused.ts": `console.log("evaluated"); export class Unused {}`,
      "index.ts": `
        import { dec } from "./log.js";
        import Default, { Type, Item, Types, Class } from "./types.ts";
        import * as All from "./unused.ts";
        import { Unused } from "./unused.ts";
        @dec class Foo {
          @dec field: Item[];
          @dec declare declared: Item;
          constructor(a: Type);
          constructor(a: Type | string, b?: Class | Class) {}
          @dec types(a: Default[], b: Type & Item, c: Type["a"], d: Types.Inner[], e: (Type | Item)[]): Item[] {}
          @dec conditional(a: Type extends Item ? string : "a", b: Type extends Item ? Class : Class) {}
          @dec values(a: Unused[], b: All.Unused[], c: Class | null) {}
        }
      `,
    });
    expect(await buildAndRun(String(dir), flags)).toEqual({
      stdout: "Array,Object,Object,Array,Array\nString,class\nArray,Array,class\nObject,class\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent.each([
    ["run", undefined],
    ["not bundled", ["--no-bundle"]],
    ["bundled", ["--target=bun"]],
  ])("needs no module if no metadata names it: %s", async (_, flags) => {
    using dir = tempDir("metadata-import", {
      ...files,
      "item.d.ts": `export interface Item {}`,
      "node_modules/only-types/package.json": `{ "name": "only-types", "types": "index.d.ts" }`,
      "node_modules/only-types/index.d.ts": `export default interface Default {} export interface Item {}`,
      "index.ts": `
        import { dec } from "./log.js";
        import { Item } from "./item";
        import Default, * as All from "only-types";
        class Foo { @dec method(a: Item[], b: Default[], c: All.Item[]) {} }
      `,
    });
    expect(await buildAndRun(String(dir), flags)).toEqual({ stdout: "Array,Array,Array\n", stderr: "", exitCode: 0 });
  });

  test.concurrent.each([
    ["run", undefined],
    ["bundled", ["--target=bun"]],
  ])("runs its module under an inherited verbatimModuleSyntax: %s", async (_, flags) => {
    using dir = tempDir("metadata-import", {
      ...files,
      "base.json": `{ "compilerOptions": { "verbatimModuleSyntax": true } }`,
      "tsconfig.json": `{ "extends": "./base.json", "compilerOptions": { "emitDecoratorMetadata": true } }`,
      "unused.ts": `console.log("evaluated"); export class Unused {}`,
      "index.ts": `
        import { dec } from "./log.js";
        import { Unused } from "./unused.ts";
        class Foo { @dec method(a: Unused[]) {} }
      `,
    });
    expect(await buildAndRun(String(dir), flags)).toEqual({ stdout: "evaluated\nArray\n", stderr: "", exitCode: 0 });
  });

  const byName = `import { A } from "m";`;
  const bare = `import"m";`;
  const array = `${byName} class B { @dec a: A[] }`;
  test.each([
    [array, {}, undefined],
    [`${byName} class B { @dec a: A | string }`, {}, undefined],
    [`${byName} class B { @dec a: A["a"] }`, {}, undefined],
    [`${byName} class B<T> { @dec a: T extends A ? 1 : 2 }`, {}, undefined],
    [`${byName} class B { @dec declare a: A }`, {}, undefined],
    [`${byName} declare class B { @dec a: A }`, {}, undefined],
    [`${byName} @dec class B { constructor(a: A); constructor(a: any) {} }`, {}, undefined],
    [`${array} class C { @dec a: A }`, {}, byName],
    [`${array} new A()`, {}, byName],
    [`${array} if (false) new A()`, {}, bare],
    [`if (false) { class C { @dec a: A } } ${array}`, {}, bare],
    [array, { verbatimModuleSyntax: true }, bare],
    [array, { verbatimModuleSyntax: false }, undefined],
    [array, { importsNotUsedAsValues: "preserve" }, bare],
    [array, { importsNotUsedAsValues: "error" }, bare],
    [array, { importsNotUsedAsValues: "remove" }, undefined],
  ])("%s with %j leaves %s", (code, options, expected) => {
    const tsconfig = JSON.stringify({ compilerOptions: { emitDecoratorMetadata: true, ...options } });
    const importWith = (trimUnusedImports: boolean) =>
      new Bun.Transpiler({ loader: "ts", trimUnusedImports, tsconfig }).transformSync(code).match(/import.*"m";/)?.[0];
    expect([importWith(true), importWith(false)]).toEqual([expected, byName]);
  });

  test.concurrent.each([
    ["an import", "Class", `import { Class } from "./types.ts";`, undefined],
    ["a namespace import", "All.Class", `import * as All from "./types.ts";`, undefined],
    ["an alias", "Alias", `import Alias = Above.Class;`, undefined],
    ["an alias in a bundle", "Alias", `import Alias = Above.Class;`, ["--target=bun"]],
    ["require() in a bundle", "All.Class", `const All = require("./types.ts");`, ["--target=bun"]],
    ["import() in a bundle", "Class", `const { Class } = await import("./types.ts");`, ["--target=bun"]],
  ])("stays if metadata above it names it: %s", async (_, type, declaration, flags) => {
    using dir = tempDir("metadata-import", {
      ...files,
      "index.ts": `
        import { dec } from "./log.js";
        namespace Above { export class Class { static id = "class" } }
        function above() { class Foo { @dec method(a: ${type}) {} } }
        ${declaration}
        class Bar { @dec method(a: ${type}[]) {} }
        above();
      `,
    });
    expect(await buildAndRun(String(dir), flags)).toEqual({ stdout: "Array\nclass\n", stderr: "", exitCode: 0 });
  });

  test.concurrent.each([
    ["an alias", "Alias", `import Alias = Above.Class;`, undefined],
    ["require() in a bundle", "All.Class", `const All = require("./types.ts");`, ["--target=bun"]],
  ])("stays if it shadows what metadata above it names: %s", async (_, type, declaration, flags) => {
    using dir = tempDir("metadata-import", {
      ...files,
      "index.ts": `
        import { dec } from "./log.js";
        namespace Above { export class Class { static id = "class" } }
        class Alias {}
        class All {}
        namespace Inner {
          function above() { class Foo { @dec method(a: ${type}) {} } }
          ${declaration}
          class Bar { @dec method(a: ${type}[]) {} }
          above();
        }
      `,
    });
    expect(await buildAndRun(String(dir), flags)).toEqual({ stdout: "Array\nclass\n", stderr: "", exitCode: 0 });
  });

  test.concurrent.each([
    ["run", undefined],
    ["bundled", ["--target=bun"]],
  ])("goes if only metadata above it and code that is dropped name it: %s", async (_, flags) => {
    using dir = tempDir("metadata-import", {
      ...files,
      "index.ts": `
        import { dec } from "./log.js";
        import Unused = Types.Inner;
        if (false) console.log(Alias);
        class Foo { @dec method(a: Types.Inner, b: Alias) {} }
        import { Types } from "./types.ts";
        namespace Below { export class Class {} }
        import Alias = Below.Class;
      `,
    });
    expect(await buildAndRun(String(dir), flags)).toEqual({ stdout: "Object,Object\n", stderr: "", exitCode: 0 });
  });

  const fromBun = `import Bun, { Server } from "bun"; class A { @dec m(a: Bun.Glob, b: Server) {} }`;
  test.concurrent.each([
    ['from "bun"', fromBun, undefined, "Glob,Object"],
    ['from "bun" in a bundle', fromBun, ["--target=bun"], "Glob,Object"],
    [
      "a namespace of types of a builtin in a bundle",
      `import { Profiler } from "node:inspector"; class A { @dec m(a: Profiler.Profile) {} }`,
      ["--target=bun"],
      "Object",
    ],
    [
      "written below a class",
      `class A { @dec m(a: Class) {} } import { Class } from "./types.ts"; class B { @dec m(a: Class) {} }`,
      undefined,
      "class\nclass",
    ],
    [
      "shadowed below a class",
      `import { Class } from "./types.ts"; { const f = () => { class A { @dec m(a: Class) {} } }; class Class {} f() }`,
      undefined,
      "Class",
    ],
  ])("can be %s", async (_, code, flags, types) => {
    using dir = tempDir("metadata-import", { ...files, "index.ts": `import { dec } from "./log.js"; ${code}` });
    expect(await buildAndRun(String(dir), flags)).toEqual({ stdout: types + "\n", stderr: "", exitCode: 0 });
  });
});

describe("import only used in decorator (#8439)", () => {
  const dir = tempDirWithFiles("import-only-used-in-decorator", {
    ["index.ts"]: /*js*/ `
      import { TestInterface } from "./interface.ts";

      function Decorator(): PropertyDecorator {
        return () => {};
      }

      class TestClass {
        @Decorator()
        test?: TestInterface;
      }
      class OtherClass {
        other?: TestInterface;
      }

      export {TestInterface};
    `,
    ["interface.ts"]: "export interface TestInterface {};",
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
      },
    }),
  });

  describe.each(["run", "compile"] as const)("%s", mode => {
    const testFn = mode === "run" ? test.skip : test.concurrent;

    testFn("works", async () => {
      const result =
        mode === "compile" ? await compileAndRun(dir, dir + "/index.ts") : await run([bunExe(), "index.ts"], dir);

      expect(result.stderr.trim()).toBe("");
      expect(result.exitCode).toBe(0);
    });
  });
});

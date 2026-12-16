import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { symlinkSync } from "node:fs";
import { join } from "node:path";

type Files = Record<string, string>;

async function run(files: Files, entry: string) {
  using dir = tempDir("tsconfig-extends", files);
  await using proc = Bun.spawn({
    cmd: [bunExe(), entry],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

const package_ = (name: string): Files => ({
  [`node_modules/${name}/package.json`]: JSON.stringify({ name }),
  [`node_modules/${name}/index.js`]: `exports.createElement = type => "${name} createElement " + type;`,
  [`node_modules/${name}/jsx-runtime.js`]: `exports.jsx = exports.jsxs = type => "${name} jsx " + type;`,
  [`node_modules/${name}/jsx-dev-runtime.js`]: `exports.jsxDEV = type => "${name} jsxDEV " + type;`,
});

// A program for each option, with two values of the option and what the program prints with each.
const options: Record<string, { files: Files; values: [value: unknown, printed: string][]; beside?: object }> = {
  experimentalDecorators: {
    files: {
      "index.ts": `const decorate = (...args: any[]) => console.log(args.length, typeof args[1]); class A { @decorate name = 1; }`,
    },
    values: [
      [true, "3 string"],
      [false, "2 object"],
    ],
  },
  emitDecoratorMetadata: {
    files: {
      "index.ts": `(Reflect as any).metadata = (key: any) => () => console.log(key); const decorate = (...args: any[]) => {}; class A { @decorate name: string = ""; }`,
    },
    values: [
      [true, "design:type"],
      [false, ""],
    ],
  },
  useDefineForClassFields: {
    files: {
      "index.ts": `class A { set x(value: any) { console.log("set"); } } class B extends A { x = 1; } new B();`,
    },
    values: [
      [true, ""],
      [false, "set"],
    ],
  },
  jsx: {
    files: { ...package_("react"), "index.tsx": `import * as React from "react"; console.log(<div />);` },
    values: [
      ["react", "react createElement div"],
      ["react-jsx", "react jsx div"],
      ["react-jsxdev", "react jsxDEV div"],
    ],
  },
  jsxImportSource: {
    files: {
      ...package_("preact"),
      ...package_("react"),
      "index.tsx": `const props = {}; console.log(<div />, <div {...props} key="a" />);`,
    },
    values: [
      ["preact", "preact jsxDEV div preact createElement div"],
      ["react", "react jsxDEV div react createElement div"],
    ],
  },
  jsxFactory: {
    files: {
      "index.tsx": `const h = (type: any) => "h " + type, g = (type: any) => "g " + type; console.log(<div />);`,
    },
    values: [
      ["h", "h div"],
      ["g", "g div"],
    ],
    beside: { jsx: "react" },
  },
  jsxFragmentFactory: {
    files: { "index.tsx": `const h = (type: any) => "h " + type, one = 1, two = 2; console.log(<></>);` },
    values: [
      ["one", "h 1"],
      ["two", "h 2"],
    ],
    beside: { jsx: "react", jsxFactory: "h" },
  },
  paths: {
    files: {
      "index.ts": `import { value } from "@/value"; console.log(value);`,
      "one/value.ts": `export const value = 1;`,
      "two/value.ts": `export const value = 2;`,
    },
    values: [
      [{ "@/*": ["./one/*"] }, "1"],
      [{ "@/*": ["./two/*"] }, "2"],
    ],
  },
  baseUrl: {
    files: {
      "index.ts": `import { value } from "value"; console.log(value);`,
      "one/value.ts": `export const value = 1;`,
      "two/value.ts": `export const value = 2;`,
    },
    values: [
      ["./one", "1"],
      ["./two", "2"],
    ],
  },
};

const rows = Object.entries(options).flatMap(([option, { files, values, beside }]) =>
  values.map(([value, printed], index) => {
    const entry = Object.keys(files).find(file => file.startsWith("index."))!;
    const other = values[(index + 1) % values.length][0];
    return { option, value, other, printed, files, entry, beside };
  }),
);

const config = (compilerOptions: object | undefined, extended?: string | string[]) =>
  JSON.stringify({ extends: extended, compilerOptions });

describe.concurrent.each(rows)("$option: $value", ({ option, value, other, printed, files, entry, beside }) => {
  const expected = { stdout: printed, stderr: "", exitCode: 0 };
  const own = { [option]: value };

  test("of the file that it extends", async () => {
    const configs = { "base.json": config({ ...beside, ...own }), "tsconfig.json": config(undefined, "./base.json") };
    expect(await run({ ...files, ...configs }, entry)).toEqual(expected);
  });

  test("of its own, where that has none", async () => {
    const configs = { "base.json": config(beside ?? {}), "tsconfig.json": config(own, "./base.json") };
    expect(await run({ ...files, ...configs }, entry)).toEqual(expected);
  });

  test("of its own, over another", async () => {
    const configs = {
      "base.json": config({ ...beside, [option]: other }),
      "tsconfig.json": config(own, "./base.json"),
    };
    expect(await run({ ...files, ...configs }, entry)).toEqual(expected);
  });

  test("of a file between", async () => {
    const configs = {
      "base.json": config({ ...beside, [option]: other }),
      "between.json": config(own, "./base.json"),
      "tsconfig.json": config(undefined, "./between.json"),
    };
    expect(await run({ ...files, ...configs }, entry)).toEqual(expected);
  });
});

describe.concurrent("extends", () => {
  const { files } = options.experimentalDecorators;
  const legacy = { experimentalDecorators: true };
  const expectLegacy = async (configs: Files) =>
    expect(await run({ ...files, ...configs }, "index.ts")).toEqual({ stdout: "3 string", stderr: "", exitCode: 0 });

  test("an array, where a later file comes before an earlier one", async () => {
    await expectLegacy({
      "one.json": config({ experimentalDecorators: false }),
      "two.json": config(legacy),
      "tsconfig.json": config(undefined, ["./one.json", "./two.json"]),
    });
  });

  test("an array, where one file has the option", async () => {
    await expectLegacy({
      "one.json": config(legacy),
      "two.json": config({ target: "ES2022" }),
      "three.json": config(undefined, "./two.json"),
      "tsconfig.json": config(undefined, ["./one.json", "./three.json"]),
    });
  });

  test("an array of one's own options and others", async () => {
    await expectLegacy({
      "one.json": config({ experimentalDecorators: false }),
      "tsconfig.json": config(legacy, ["./one.json"]),
    });
  });

  test("a path without .json", async () => {
    await expectLegacy({ "base.json": config(legacy), "tsconfig.json": config(undefined, "./base") });
  });

  test("a folder", async () => {
    await expectLegacy({ "base/tsconfig.json": config(legacy), "tsconfig.json": config(undefined, "./base") });
  });

  test.each([
    ["@scope/config", "@scope/config/tsconfig.json"],
    ["@scope/config/tsconfig.json", "@scope/config/tsconfig.json"],
    ["config", "config/tsconfig.json"],
    ["config/base", "config/base.json"],
    ["config/base.json", "config/base.json"],
  ])("a package: %s", async (specifier, file) => {
    await expectLegacy({
      [`node_modules/${file}`]: config(legacy),
      "tsconfig.json": config(undefined, specifier),
    });
  });

  test.each([
    ["config", { ".": "./options.json" }],
    ["config/base", { "./base": "./options.json" }],
    ["config/base.json", { "./*.json": "./options.json" }],
    ["@scope/config/base", { "./base": { types: "./missing.json", default: "./options.json" } }],
    ["config/base", { "./base": { types: "./options.json", default: "./missing.json" } }],
  ])("the exports of a package: %s", async (specifier, exports) => {
    const name = specifier.replace("/base", "").replace(".json", "");
    await expectLegacy({
      [`node_modules/${name}/package.json`]: JSON.stringify({ name, exports }),
      [`node_modules/${name}/options.json`]: config(legacy),
      "tsconfig.json": config(undefined, specifier),
    });
  });

  test.each(["./options.json", ".\\options.json", "options.json"])("the tsconfig of a package: %s", async tsconfig => {
    await expectLegacy({
      "node_modules/config/package.json": JSON.stringify({ name: "config", tsconfig }),
      "node_modules/config/options.json": config(legacy),
      "node_modules/config/tsconfig.json": config({ experimentalDecorators: false }),
      "tsconfig.json": config(undefined, "config"),
    });
  });

  test("a package that a folder above has, which extends another", async () => {
    using dir = tempDir("tsconfig-extends", {
      "node_modules/config/base.json": config(legacy, "shared/options"),
      "node_modules/shared/options.json": config({ experimentalDecorators: false, emitDecoratorMetadata: false }),
      "packages/app/tsconfig.json": config(undefined, "config/base.json"),
      "packages/app/index.ts": files["index.ts"],
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.ts"],
      env: bunEnv,
      cwd: join(String(dir), "packages", "app"),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "3 string\n", stderr: "", exitCode: 0 });
  });

  test("a package by a link, which extends a file beside itself", async () => {
    using dir = tempDir("tsconfig-extends", {
      ...files,
      "packages/config/base.json": config(undefined, "../options.json"),
      "packages/options.json": config(legacy),
      "node_modules/options.json": config({ experimentalDecorators: false }),
      "tsconfig.json": config(undefined, "config/base.json"),
    });
    symlinkSync(join(String(dir), "packages", "config"), join(String(dir), "node_modules", "config"), "junction");
    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.ts"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "3 string\n", stderr: "", exitCode: 0 });
  });

  test("a package that doesn't exist, in the file that Bun.build() is given by a relative path", async () => {
    const { stdout, stderr, exitCode } = await run(
      {
        "build.js": `const { success, logs } = await Bun.build({ entrypoints: ["./index.ts"], tsconfig: "./own.json" }); console.log(success, ...new Set(logs.map(log => log.message.match(/^Cannot find ".*?"/)?.[0])));`,
        "index.ts": files["index.ts"],
        "own.json": config(undefined, "missing"),
      },
      "build.js",
    );
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: 'true Cannot find "missing"', stderr: "", exitCode: 0 });
  });

  test("files that extend the same ones again and again, where one of them doesn't exist", async () => {
    const levels = 24;
    const configs: Files = { "tsconfig.json": config(undefined, ["./a0.json", "./b0.json"]) };
    for (let i = 0; i < levels; i++)
      for (const side of ["a", "b"]) configs[`${side}${i}.json`] = config(undefined, [`./a${i + 1}.json`, `./b${i + 1}.json`]);
    configs[`a${levels}.json`] = config(undefined, "./missing.json");
    configs[`b${levels}.json`] = config(legacy);
    const { stdout, stderr, exitCode } = await run({ ...files, ...configs }, "index.ts");
    expect({ stdout, exitCode }).toEqual({ stdout: "3 string", exitCode: 0 });
    expect(stderr.split("\n").filter(line => line.startsWith("warn: "))).toHaveLength(1);
  });

  // Past 64 files, the first one is ignored.
  test.each([
    [64, "3 string"],
    [65, "2 object"],
    [5000, "2 object"],
  ])("%d files, one by another", async (count, printed) => {
    const configs: Files = { [`tsconfig${count - 1}.json`]: config(legacy) };
    for (let i = 0; i < count - 1; i++)
      configs[i === 0 ? "tsconfig.json" : `tsconfig${i}.json`] = config(undefined, `./tsconfig${i + 1}.json`);
    const { stdout, exitCode } = await run({ ...files, ...configs }, "index.ts");
    expect({ stdout, exitCode }).toEqual({ stdout: printed, exitCode: 0 });
  });

  test("the paths of a package are relative to it", async () => {
    const { stdout, stderr, exitCode } = await run(
      {
        "index.ts": `import { value } from "@/value"; console.log(value);`,
        "node_modules/config/tsconfig.json": config({ paths: { "@/*": ["./src/*"] } }),
        "node_modules/config/src/value.ts": `export const value = "in the package";`,
        "tsconfig.json": config(undefined, "config"),
      },
      "index.ts",
    );
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "in the package", stderr: "", exitCode: 0 });
  });

  test("a file that extends the first one again", async () => {
    await expectLegacy({
      "base.json": config(legacy, ["./tsconfig.json", "./other.json"]),
      "other.json": config({ experimentalDecorators: false }, "./base.json"),
      "tsconfig.json": config(undefined, "./base.json"),
    });
  });

  test("the other files of an array, where one doesn't exist", async () => {
    const { stdout, stderr, exitCode } = await run(
      {
        ...files,
        "base.json": config(legacy),
        "node_modules/tsconfig.json": config({ experimentalDecorators: false }),
        "tsconfig.json": config(undefined, ["./missing.json", "./base.json", "missing", ""]),
      },
      "index.ts",
    );
    expect({ stdout, exitCode }).toEqual({ stdout: "3 string", exitCode: 0 });
    const warnings = stderr.split("\n").filter(line => line.startsWith("warn: "));
    expect(warnings.map(line => line.match(/"(.*?)"/)![1])).toEqual(["./missing.json", "missing", ""]);
  });
});

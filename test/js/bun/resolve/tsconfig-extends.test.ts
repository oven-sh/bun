import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

type Files = Record<string, string>;

async function run(files: Files, ...args: string[]) {
  using dir = tempDir("tsconfig-extends", files);
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...args],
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

describe.concurrent("a cycle, or too long a chain", () => {
  const above: Files = {
    "tsconfig.json": config({ paths: { "@/*": ["./above/*"] } }),
    "above/value.ts": `export const value = "from above";`,
    "sub/own/value.ts": `export const value = "its own";`,
    "sub/index.ts": `import { value } from "@/value"; console.log(value);`,
    "index.js": `require("./sub");`,
  };
  const own = { paths: { "@/*": ["./own/*"] } };
  const itself = config(own, "./tsconfig.json");

  test.each([
    [64, "its own"],
    [65, "from above"],
  ])("the first require() of a folder with a chain of %d", async (length, stdout) => {
    const files: Files = { ...above, "sub/tsconfig.json": config(own, "./2.json"), [`sub/${length}.json`]: "{}" };
    for (let i = 2; i < length; i++) files[`sub/${i}.json`] = config(undefined, `./${i + 1}.json`);
    expect(await run(files, "index.js")).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  test.each([
    ["run", "index.js"],
    ["build", "index.js"],
    ["run", "sub/index.ts"],
    ["build", "sub/index.ts"],
  ])("bun %s %s has the paths of the folder above, for ./ in place of ../", async (...args) => {
    const expected = { stdout: expect.stringContaining("from above"), stderr: "", exitCode: 0 };
    expect(await run({ ...above, "sub/tsconfig.json": itself }, ...args)).toEqual(expected);
  });

  test("bun run <script>", async () => {
    const files = { "package.json": JSON.stringify({ scripts: { start: "echo 1" } }), "tsconfig.json": itself };
    expect(await run(files, "run", "--silent", "start")).toEqual({ stdout: "1", stderr: "", exitCode: 0 });
  });

  test.each([
    ["tsconfig", ["tsconfig"]],
    ["tsconfig", ["tsconfig", "a"]],
    ["a", ["tsconfig", "a", "b"]],
  ])("back to %s.json through %j reads each file once", async (back, names) => {
    const files: Files = { "index.js": "" };
    names.forEach((name, i) => {
      files[`${name}.json`] = config({ importsNotUsedAsValues: name }, `./${names[i + 1] ?? back}.json`);
    });
    const { stderr, exitCode } = await run(files, "index.js");
    expect(stderr.match(/Invalid value "\w+"/g)).toEqual(names.map(name => `Invalid value "${name}"`));
    expect(exitCode).toBe(0);
  });
});

import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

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

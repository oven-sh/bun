// An import that the checker resolves and that adds no file to the program. tsc gives a file a task, and the program a
// reason for the file, only for an import that adds it (`shouldAddFile`). The reasons decide where TS6059, TS6307 and
// TS1149 are reported, and `--explainFiles` lists them.
//
// The expected text is what `tsc --singleThreaded` 7.1.2 prints. With more threads tsc starts the tasks in another
// order, and what the last two tests expect depends on the order.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../aot/harness/run";

const options = `"types": [], "lib": ["esnext"], "module": "esnext", "moduleResolution": "bundler"`;
// No AI agent and no CI, whatever runs the tests: both change what is printed.
const env = {
  ...bunEnv,
  AGENT: "0",
  CLAUDECODE: undefined,
  REPL_ID: undefined,
  GITHUB_ACTIONS: undefined,
  NO_COLOR: "1",
};

async function check(files: Record<string, string>, ...args: string[]) {
  using dir = tempDir("check-imports-that-add-no-file", files);
  const cwd = String(dir).replaceAll("\\", "/");
  const { stdout, exitCode } = await run([bunExe(), "check", "--no-pretty", ...args], cwd, env);
  return { stdout: stdout.replaceAll("\\", "/").replaceAll(cwd, "<dir>").trim(), exitCode };
}

// What `--explainFiles` prints after the libraries: each file, then the reasons for it.
const explained = (stdout: string) =>
  stdout
    .split("\n")
    .filter(line => !line.startsWith("bundled:///libs/lib.") && !line.startsWith("   Library "))
    .join("\n");

const inFolder = (folder: string, files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).map(([name, text]) => [`${folder}/${name}`, text]));

// Without `jsx`, the import of "./b" adds no file.
const tsx = {
  "a.tsx": `import { B } from "./b";
import { c } from "./c";
export const x = [B, c];
`,
  "b.tsx": `export const B = 1;
`,
  "c.ts": `export const c = 2;
`,
};
const composite = `{ "compilerOptions": { "composite": true, "outDir": "dist", ${options} }, "files": ["a.tsx", "b.tsx"] }
`;

test.concurrent("TS6307 is reported at the import after it", async () => {
  const { stdout, exitCode } = await check({ "tsconfig.json": composite, ...tsx });
  expect(stdout).toMatchInlineSnapshot(`
    "a.tsx(1,19): error TS6142: Module './b' was resolved to '<dir>/b.tsx', but '--jsx' is not set.
    a.tsx(2,19): error TS6307: File '<dir>/c.ts' is not listed within the file list of project '<dir>/tsconfig.json'. Projects must list all files or use an 'include' pattern."
  `);
  expect(exitCode).toBe(1);
});

test.concurrent("TS6307 is reported when `// @ts-ignore` hides the error of the import before it", async () => {
  const { stdout, exitCode } = await check({
    "tsconfig.json": composite,
    ...tsx,
    "a.tsx": `// @ts-ignore
${tsx["a.tsx"]}`,
  });
  expect(stdout).toMatchInlineSnapshot(
    `"a.tsx(3,19): error TS6307: File '<dir>/c.ts' is not listed within the file list of project '<dir>/tsconfig.json'. Projects must list all files or use an 'include' pattern."`,
  );
  expect(exitCode).toBe(1);
});

test.concurrent("TS6059 is reported at the import after it", async () => {
  const { stdout, exitCode } = await check({
    "tsconfig.json": `{ "compilerOptions": { "rootDir": "src", "outDir": "dist", ${options} }, "include": ["src"] }
`,
    "src/a.tsx": tsx["a.tsx"].replace("./c", "../site/c"),
    "src/b.tsx": tsx["b.tsx"],
    "site/c.ts": tsx["c.ts"],
  });
  expect(stdout).toMatchInlineSnapshot(`
    "src/a.tsx(1,19): error TS6142: Module './b' was resolved to '<dir>/src/b.tsx', but '--jsx' is not set.
    src/a.tsx(2,19): error TS6059: File '<dir>/site/c.ts' is not under 'rootDir' '<dir>/src'. 'rootDir' is expected to contain all source files."
  `);
  expect(exitCode).toBe(1);
});

test.concurrent("TS6059 without a position isn't reported for a root file that the import after it adds", async () => {
  const { stdout, exitCode } = await check({
    "tsconfig.json": `{ "compilerOptions": { "rootDir": "src", "outDir": "dist", ${options} }, "include": ["src", "site"] }
`,
    "src/keep.ts": `export const keep = 1;
`,
    ...inFolder("site", tsx),
  });
  // The error for "site/c.ts" is at the import. Like tsc, `bun check` prints the errors without a position alone.
  expect(stdout).toMatchInlineSnapshot(`
    "error TS6059: File '<dir>/site/a.tsx' is not under 'rootDir' '<dir>/src'. 'rootDir' is expected to contain all source files.
      The file is in the program because:
        Matched by include pattern 'site' in '<dir>/tsconfig.json'
    error TS6059: File '<dir>/site/b.tsx' is not under 'rootDir' '<dir>/src'. 'rootDir' is expected to contain all source files.
      The file is in the program because:
        Matched by include pattern 'site' in '<dir>/tsconfig.json'"
  `);
  expect(exitCode).toBe(1);
});

// True if "c.ts" and "C.ts" are one file.
const isCaseInsensitive = (() => {
  using dir = tempDir("check-imports-that-add-no-file", { "probe": "" });
  return existsSync(join(String(dir), "PROBE"));
})();
// What "./c" and "./C" find: two files, or one file under two names. Either is TS1149 at the second import.
const twoCasings: Record<string, string> = isCaseInsensitive
  ? { "c.ts": `${tsx["c.ts"]}export type C = number;\n` }
  : { "c.ts": tsx["c.ts"], "C.ts": `export type C = number;\n` };

test.concurrent("TS1149 is reported at the import after it", async () => {
  const { stdout, exitCode } = await check({
    "tsconfig.json": `{ "compilerOptions": { "noEmit": true, ${options} }, "files": ["a.ts", "b.tsx"] }
`,
    "a.ts": `import { B } from "./b";
import { c } from "./c";
import type { C } from "./C";
export const x: C = c + B;
`,
    "b.tsx": tsx["b.tsx"],
    ...twoCasings,
  });
  expect(stdout).toMatchInlineSnapshot(`
    "a.ts(1,19): error TS6142: Module './b' was resolved to '<dir>/b.tsx', but '--jsx' is not set.
    a.ts(3,24): error TS1149: File name '<dir>/C.ts' differs from already included file name '<dir>/c.ts' only in casing.
      The file is in the program because:
        Imported via "./c" from file '<dir>/a.ts'
        Imported via "./C" from file '<dir>/a.ts'"
  `);
  expect(exitCode).toBe(1);
});

// tsc has no such import: a build takes the type of a file that a loader reads as text from the code.
test.concurrent("TS1149 is reported at the import after one that `--aot` answers", async () => {
  const files = {
    "tsconfig.json": `{ "compilerOptions": { "noEmit": true, "strict": true, ${options} }, "files": ["a.ts"] }
`,
    "a.ts": `import text from "./z.ts" with { type: "text" };
import { c } from "./c";
import type { C } from "./C";
import { w } from "./w";
export const x: C = c;
export const all = [text, w];
`,
    "w.ts": `import { z } from "./z";
export const w = z;
`,
    "z.ts": `export const z = 1;
`,
    ...twoCasings,
  };
  const { stdout, exitCode } = await check(files, "--aot", "a.ts");
  expect(stdout).toMatchInlineSnapshot(`
    "a.ts(3,24): error TS1149: File name '<dir>/C.ts' differs from already included file name '<dir>/c.ts' only in casing.
      The file is in the program because:
        Imported via "./c" from file '<dir>/a.ts'
        Imported via "./C" from file '<dir>/a.ts'
      a.ts(2,19): TS1399: File is included via import here."
  `);
  expect(exitCode).toBe(1);
});

test.concurrent("`--explainFiles` doesn't list it beside a `/// <reference>` to the same file", async () => {
  const files = {
    "tsconfig.json": `{ "compilerOptions": { "noEmit": true, ${options} }, "files": ["a.tsx"] }
`,
    ...tsx,
    "a.tsx": `/// <reference path="./b.tsx" />
${tsx["a.tsx"]}`,
  };
  const { stdout, exitCode } = await check(files, "--explainFiles");
  expect(explained(stdout)).toMatchInlineSnapshot(`
    "a.tsx(2,19): error TS6142: Module './b' was resolved to '<dir>/b.tsx', but '--jsx' is not set.
    b.tsx
       Referenced via './b.tsx' from file 'a.tsx'
    c.ts
       Imported via "./c" from file 'a.tsx'
    a.tsx
       Part of 'files' list in tsconfig.json"
  `);
  expect(exitCode).toBe(1);
});

// The JSX runtime import adds the file. The name of the module augmentation is the same specifier and adds nothing.
test.concurrent("`--explainFiles` lists the JSX runtime import of a module that the file augments", async () => {
  const files = {
    "tsconfig.json": `{ "compilerOptions": { "noEmit": true, "jsx": "react-jsx", "jsxImportSource": "own", "paths": { "own/jsx-runtime": ["./runtime.ts"] }, ${options} }, "files": ["a.tsx"] }
`,
    "a.tsx": `declare module "own/jsx-runtime" {
  namespace JSX {
    interface IntrinsicElements {
      more: {};
    }
  }
}
export const x = <more />;
`,
    "runtime.ts": `export namespace JSX {
  export interface IntrinsicElements {
    div: {};
  }
  export interface Element {}
}
export declare function jsx(type: unknown, props: unknown): JSX.Element;
`,
  };
  const { stdout, exitCode } = await check(files, "--explainFiles");
  expect(explained(stdout)).toMatchInlineSnapshot(`
    "runtime.ts
       Imported via "own/jsx-runtime" from file 'a.tsx' to import 'jsx' and 'jsxs' factory functions
    a.tsx
       Part of 'files' list in tsconfig.json"
  `);
  expect(exitCode).toBe(0);
});

// With `noResolve` no import adds a file. The `/// <reference lib>` adds the file that replaces the library.
test.concurrent(
  "`--explainFiles` doesn't list an import under `noResolve` beside a `/// <reference lib>`",
  async () => {
    const files = {
      "tsconfig.json": `{ "compilerOptions": { "noEmit": true, "noResolve": true, "libReplacement": true, "types": [], "lib": [], "module": "esnext", "moduleResolution": "bundler" }, "files": ["globals.d.ts", "a.ts", "b.ts"] }
`,
      "globals.d.ts": `interface Array<T> {}
interface Boolean {}
interface CallableFunction {}
interface Function {}
interface IArguments {}
interface NewableFunction {}
interface Number {}
interface Object {}
interface RegExp {}
interface String {}
`,
      "a.ts": `/// <reference lib="es2015.promise" />
import "@typescript/lib-es2015/promise";
import "./b";
export const a = 1;
`,
      "b.ts": `export const b = 1;
`,
      "node_modules/@typescript/lib-es2015/promise.d.ts": `interface Promise<T> {}
export {};
`,
    };
    const { stdout, exitCode } = await check(files, "--explainFiles");
    expect(stdout).toMatchInlineSnapshot(`
      "node_modules/@typescript/lib-es2015/promise.d.ts
         Library referenced via 'es2015.promise' from file 'a.ts'
      globals.d.ts
         Part of 'files' list in tsconfig.json
      a.ts
         Part of 'files' list in tsconfig.json
      b.ts
         Part of 'files' list in tsconfig.json"
    `);
    expect(exitCode).toBe(0);
  },
);

// tsc resolves the imports of a referenced project's file, and decides which of them add a file, with the options of
// that project. The checker resolves them with the options of the program.
const lib = {
  "a.ts": `import { B } from "./b";
import { c } from "./c";
export const x: [typeof B, typeof c] = [B, c];
`,
  "c.ts": tsx["c.ts"],
};
const references = `"references": [{ "path": "./lib" }]`;
const withJsx = `"compilerOptions": { "noEmit": true, "jsx": "react-jsx", ${options} }`;
const withoutJsx = {
  "lib/tsconfig.json": `{ "compilerOptions": { "composite": true, ${options} }, "files": ["a.ts", "b.tsx", "c.ts"] }
`,
  ...inFolder("lib", { ...lib, "b.tsx": tsx["b.tsx"] }),
};

test.concurrent("`--explainFiles` lists the import after it in a referenced project without `jsx`", async () => {
  const files = {
    "tsconfig.json": `{ ${withJsx}, "files": ["main.ts"], ${references} }
`,
    "main.ts": `import { x } from "./lib/a";
import { B } from "./lib/b";
export const y = [x, B];
`,
    ...withoutJsx,
  };
  const { stdout, exitCode } = await check(files, "--explainFiles");
  expect(explained(stdout)).toMatchInlineSnapshot(`
    "lib/c.d.ts
       Imported via "./c" from file 'lib/a.d.ts'
       File is output of project reference source 'lib/c.ts'
    lib/a.d.ts
       Imported via "./lib/a" from file 'main.ts'
       File is output of project reference source 'lib/a.ts'
    lib/b.d.ts
       Imported via "./lib/b" from file 'main.ts'
       File is output of project reference source 'lib/b.tsx'
    main.ts
       Part of 'files' list in tsconfig.json"
  `);
  expect(exitCode).toBe(0);
});

test.concurrent("`--explainFiles` names no source for a declaration file that is a root file", async () => {
  const files = {
    "tsconfig.json": `{ ${withJsx}, "files": ["main.ts", "lib/b.d.ts"], ${references} }
`,
    "main.ts": `import { x } from "./lib/a";
export const y = x;
`,
    ...withoutJsx,
  };
  const { stdout, exitCode } = await check(files, "--explainFiles");
  expect(explained(stdout)).toMatchInlineSnapshot(`
    "lib/c.d.ts
       Imported via "./c" from file 'lib/a.d.ts'
       File is output of project reference source 'lib/c.ts'
    lib/a.d.ts
       Imported via "./lib/a" from file 'main.ts'
       File is output of project reference source 'lib/a.ts'
    main.ts
       Part of 'files' list in tsconfig.json
    lib/b.d.ts
       Part of 'files' list in tsconfig.json"
  `);
  expect(exitCode).toBe(0);
});

test.concurrent("`--explainFiles` names no source for a declaration file that the file augments", async () => {
  const files = {
    "tsconfig.json": `{ "compilerOptions": { "noEmit": true, ${options} }, "files": ["main.ts"], ${references} }
`,
    "main.ts": `/// <reference path="./lib/b.d.ts" />
export {};
declare module "./lib/b" {
  export const extra: number;
}
`,
    "lib/tsconfig.json": `{ "compilerOptions": { "composite": true, ${options} }, "files": ["b.ts"] }
`,
    "lib/b.ts": tsx["b.tsx"],
  };
  const { stdout, exitCode } = await check(files, "--explainFiles");
  expect(explained(stdout)).toMatchInlineSnapshot(`
    "lib/b.d.ts
       Referenced via './lib/b.d.ts' from file 'main.ts'
    main.ts
       Part of 'files' list in tsconfig.json"
  `);
  expect(exitCode).toBe(0);
});

// The opposite: the import adds the file, and the checker doesn't resolve it.
const withAllowJs = {
  "lib/tsconfig.json": `{ "compilerOptions": { "composite": true, "allowJs": true, "outDir": "out", "strict": true, ${options} }, "files": ["a.ts", "b.js", "c.ts"] }
`,
  ...inFolder("lib", { ...lib, "b.js": tsx["b.tsx"] }),
};
const strict = `"compilerOptions": { "noEmit": true, "strict": true, ${options} }`;

test.concurrent("`--explainFiles` lists an import of JavaScript in a referenced project with `allowJs`", async () => {
  const files = {
    "tsconfig.json": `{ ${strict}, "files": ["main.ts"], ${references} }
`,
    "main.ts": `import { x } from "./lib/a";
export const y = x;
`,
    ...withAllowJs,
  };
  const { stdout, exitCode } = await check(files, "--explainFiles");
  expect(explained(stdout)).toMatchInlineSnapshot(`
    "lib/out/a.d.ts(1,19): error TS7016: Could not find a declaration file for module './b'. '<dir>/lib/b.js' implicitly has an 'any' type.
    lib/out/b.d.ts
       Imported via "./b" from file 'lib/out/a.d.ts'
       File is output of project reference source 'lib/b.js'
    lib/out/c.d.ts
       Imported via "./c" from file 'lib/out/a.d.ts'
       File is output of project reference source 'lib/c.ts'
    lib/out/a.d.ts
       Imported via "./lib/a" from file 'main.ts'
       File is output of project reference source 'lib/a.ts'
    main.ts
       Part of 'files' list in tsconfig.json"
  `);
  expect(exitCode).toBe(1);
});

// The program has one of the two copies of "x", so its files get other numbers after the load.
test.concurrent("`--explainFiles` lists that import when the program drops a copy of a package", async () => {
  const x = {
    "package.json": `{ "name": "x", "version": "1.0.0", "types": "index.d.ts" }
`,
    "index.d.ts": `export declare const x: number;
`,
  };
  const files = {
    "tsconfig.json": `{ ${strict}, "files": ["main.ts"], ${references} }
`,
    "main.ts": `import { s } from "./second";
import { x as x2 } from "y";
export const y = [s, x2];
`,
    "second.ts": `import { x as x1 } from "x";
import { x } from "./lib/a";
export const s = [x, x1];
`,
    ...withAllowJs,
    ...inFolder("node_modules/x", x),
    ...inFolder("node_modules/y/node_modules/x", x),
    "node_modules/y/package.json": `{ "name": "y", "version": "1.0.0", "types": "index.d.ts" }
`,
    "node_modules/y/index.d.ts": `export { x } from "x";
`,
  };
  const { stdout, exitCode } = await check(files, "--explainFiles");
  expect(explained(stdout)).toMatchInlineSnapshot(`
    "lib/out/a.d.ts(1,19): error TS7016: Could not find a declaration file for module './b'. '<dir>/lib/b.js' implicitly has an 'any' type.
    node_modules/x/index.d.ts
       Imported via "x" from file 'second.ts' with packageId 'x/index.d.ts@1.0.0'
    lib/out/b.d.ts
       Imported via "./b" from file 'lib/out/a.d.ts'
       File is output of project reference source 'lib/b.js'
    lib/out/c.d.ts
       Imported via "./c" from file 'lib/out/a.d.ts'
       File is output of project reference source 'lib/c.ts'
    lib/out/a.d.ts
       Imported via "./lib/a" from file 'second.ts'
       File is output of project reference source 'lib/a.ts'
    second.ts
       Imported via "./second" from file 'main.ts'
    node_modules/y/node_modules/x/index.d.ts
       Imported via "x" from file 'node_modules/y/index.d.ts' with packageId 'x/index.d.ts@1.0.0'
       File redirects to file 'node_modules/x/index.d.ts'
    node_modules/y/index.d.ts
       Imported via "y" from file 'main.ts' with packageId 'y/index.d.ts@1.0.0'
    main.ts
       Part of 'files' list in tsconfig.json"
  `);
  expect(exitCode).toBe(1);
});

// "ref/out/x.d.ts" imports the JavaScript source "ref/util.js", with the options of "ref". tsc then names that source,
// and not "ref/out/util.d.ts", where the declaration file of "mid/a.ts" refers to the type of `x`.
const chain = (top: string, source: string) => ({
  "tsconfig.json": `{ "files": [], "references": [{ "path": "./top" }] }
`,
  "ref/tsconfig.json": `{ "compilerOptions": { "composite": true, "allowJs": true, "outDir": "out", "strict": true, ${options} }, "files": ["util.js", "x.ts"] }
`,
  "ref/util.js": `export class Bar {
  v = 1;
}
export function makeBar() {
  return new Bar();
}
`,
  "ref/x.ts": `import { makeBar } from "./util";
export const made = makeBar();
`,
  "mid/tsconfig.json": `{ "compilerOptions": { "composite": true, "outDir": "out", "strict": true, "skipLibCheck": true, ${options} }, "files": ["a.ts", "helper.ts"], "references": [{ "path": "../ref" }] }
`,
  "mid/a.ts": `import { made } from "../ref/x";
import { makeBar } from "./helper";
export const x = makeBar();
export const q = made;
`,
  "mid/helper.ts": `export { makeBar } from "../ref/out/util";
`,
  "top/tsconfig.json": `{ "compilerOptions": { "noEmit": true, "strict": true, ${top}${options} }, "files": ["t.ts"], "references": [{ "path": "../mid" }] }
`,
  "top/t.ts": source,
});

test.concurrent("a declaration file names the JavaScript source that a file of its project imports", async () => {
  const source = `import { x } from "../mid/a";
export const n = x;
`;
  const { stdout, exitCode } = await check(chain("", source), "-b");
  expect(stdout).toMatchInlineSnapshot(
    `"mid/out/a.d.ts(1,32): error TS7016: Could not find a declaration file for module '../ref/util'. '<dir>/ref/util.js' implicitly has an 'any' type."`,
  );
  expect(exitCode).toBe(1);
});

test.concurrent("a type that such a declaration file names is `any` under `skipLibCheck`", async () => {
  const source = `import { x } from "../mid/a";
export const n: string = x.v;
`;
  const { stdout, exitCode } = await check(chain(`"skipLibCheck": true, `, source), "-b");
  expect(stdout).toBe("");
  expect(exitCode).toBe(0);
});

// tsc reads "pkg/index.js" for the `/// <reference>` in "other" and, because the import of "pkg" came first, follows
// none of its references and imports.
const packages = (index: string) => ({
  "node_modules/pkg/package.json": `{ "name": "pkg", "version": "1.0.0", "main": "index.js" }
`,
  "node_modules/pkg/index.js": index,
  "node_modules/other/package.json": `{ "name": "other", "version": "1.0.0", "types": "index.d.ts" }
`,
  "node_modules/other/index.d.ts": `/// <reference path="../pkg/index.js" />
export declare const o: number;
`,
});

test.concurrent("`--explainFiles` names no source for a `/// <reference>` that tsc doesn't follow", async () => {
  const files = {
    "tsconfig.json": `{ "compilerOptions": { "noEmit": true, "allowJs": true, ${options} }, "files": ["a.ts", "ref/src.d.ts"], "references": [{ "path": "./ref" }] }
`,
    "a.ts": `import { o } from "other";
import { p } from "pkg";
export const c = [o, p];
`,
    "ref/tsconfig.json": `{ "compilerOptions": { "composite": true, ${options} }, "files": ["src.ts"] }
`,
    "ref/src.ts": `export const s = 1;
`,
    ...packages(`/// <reference path="../../ref/src.ts" />
exports.p = 1;
`),
  };
  const { stdout, exitCode } = await check(files, "--explainFiles");
  expect(explained(stdout)).toMatchInlineSnapshot(`
    "node_modules/pkg/index.js
       Referenced via '../pkg/index.js' from file 'node_modules/other/index.d.ts'
       Imported via "pkg" from file 'a.ts' with packageId 'pkg/index.js@1.0.0'
    node_modules/other/index.d.ts
       Imported via "other" from file 'a.ts' with packageId 'other/index.d.ts@1.0.0'
    a.ts
       Part of 'files' list in tsconfig.json
    ref/src.d.ts
       Part of 'files' list in tsconfig.json"
  `);
  expect(exitCode).toBe(0);
});

test.concurrent("a declaration file names no source for an import that tsc doesn't follow", async () => {
  const composite = `"composite": true, "allowJs": true, "outDir": "out", "strict": true, ${options}`;
  const files = {
    "tsconfig.json": `{ "files": [], "references": [{ "path": "./top" }] }
`,
    "ref/tsconfig.json": `{ "compilerOptions": { ${composite} }, "files": ["util.js"] }
`,
    "ref/util.js": `export class Bar {
  v = 1;
}
export function makeBar() {
  return new Bar();
}
`,
    "mid/tsconfig.json": `{ "compilerOptions": { ${composite} }, "files": ["a.ts", "helper.ts"], "references": [{ "path": "../ref" }] }
`,
    "mid/a.ts": `import { o } from "other";
import { p } from "pkg";
import { makeBar } from "./helper";
export const x = makeBar();
export const q = [o, p];
`,
    "mid/helper.ts": `export { makeBar } from "../ref/out/util";
`,
    ...inFolder(
      "mid",
      packages(`import { makeBar } from "../../../ref/util";
export const p = 1;
`),
    ),
    "top/tsconfig.json": `{ "compilerOptions": { "noEmit": true, "strict": true, ${options} }, "files": ["t.ts"], "references": [{ "path": "../mid" }] }
`,
    "top/t.ts": `import { x } from "../mid/a";
export const n: string = x.v;
`,
  };
  // The reasons in "mid" are those of no order of tsc's tasks unless the import in "pkg/index.js" is left alone.
  const mid = await check(files, "-p", "mid", "--explainFiles");
  expect(explained(mid.stdout)).toMatchInlineSnapshot(`
    "mid/node_modules/pkg/index.js
       Referenced via '../pkg/index.js' from file 'mid/node_modules/other/index.d.ts'
       Imported via "pkg" from file 'mid/a.ts' with packageId 'pkg/index.js@1.0.0'
    mid/node_modules/other/index.d.ts
       Imported via "other" from file 'mid/a.ts' with packageId 'other/index.d.ts@1.0.0'
    ref/out/util.d.ts
       Imported via "../ref/out/util" from file 'mid/helper.ts'
    mid/helper.ts
       Imported via "./helper" from file 'mid/a.ts'
       Part of 'files' list in tsconfig.json
    mid/a.ts
       Part of 'files' list in tsconfig.json"
  `);
  const { stdout, exitCode } = await check(files, "-b");
  expect(stdout).toMatchInlineSnapshot(
    `"top/t.ts(2,14): error TS2322: Type 'number' is not assignable to type 'string'."`,
  );
  expect(exitCode).toBe(1);
});

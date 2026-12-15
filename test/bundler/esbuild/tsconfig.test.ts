import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { itBundled } from "../expectBundled";

// Tests ported from:
// https://github.com/evanw/esbuild/blob/main/internal/bundler_tests/bundler_tsconfig_test.go

// For debug, all files are written to $TEMP/bun-bundle-tests/tsconfig

/** An object is written as JSON. The first file is the entry point. */
type Files = Record<string, string | { linkTo: string } | object>;

const options = (compilerOptions: object) => ({ compilerOptions });
const nonRelativePath = (path: string) =>
  `Non-relative path "${path}" is not allowed when "baseUrl" is not set (did you forget a leading "./"?)`;

function createProject(files: Files) {
  const dir = tempDir("tsconfig", {});
  const links: [target: string, path: string][] = [];
  for (const [name, file] of Object.entries(files)) {
    const path = join(String(dir), name);
    mkdirSync(dirname(path), { recursive: true });
    if (typeof file === "string") writeFileSync(path, file);
    else if ("linkTo" in file) links.push([join(dirname(path), file.linkTo), path]);
    else writeFileSync(path, JSON.stringify(file).replaceAll("{{root}}", String(dir).replaceAll("\\", "/")));
  }
  for (const [target, path] of links) symlinkSync(target, path, "junction");
  return dir;
}

async function bun(cwd: string, ...args: string[]) {
  await using proc = Bun.spawn({ cmd: [bunExe(), ...args], cwd: String(cwd), env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

/** Both the program and its bundle print `lines`. Returns the warnings of the build. */
async function expectOutput(files: Files, lines: string[], flags: string[] = []) {
  using dir = createProject(files);
  const entry = "./" + Object.keys(files)[0];
  const expected = { stdout: lines.join("\n") + "\n", stderr: "", exitCode: 0 };
  expect(await bun(dir, "--no-install", ...flags, entry)).toEqual(expected);
  const build = await bun(dir, "build", ...flags, entry, "--outfile=out.mjs");
  expect(build).toMatchObject({ stderr: expect.not.stringContaining("error:"), exitCode: 0 });
  expect(await bun(dir, "--no-install", "./out.mjs")).toEqual(expected);
  return [...build.stderr.matchAll(/^warn: (.*)/gm)].map(match => match[1]).sort();
}

/** Prints the kind of decorators, of class fields and of JSX that it was compiled with. */
const printsSettings = /* tsx */ `
  let decorators, hasMetadata = false;
  Reflect.metadata = () => () => void (hasMetadata = true);
  const decorator = (_, key) => void (decorators = typeof key === "string" ? "experimental" : "standard");
  class Decorated { @decorator method() {} }
  class Fields { field; }
  const base = tag => "base(" + tag + ")", baseFragment = "baseFragment", derivedFragment = "derivedFragment";
  console.log(hasMetadata ? "metadata" : decorators, "field" in new Fields() ? "define" : "assign", <></>);
`;
const jsxPackages = Object.fromEntries(
  ["react", "preact"].flatMap(name =>
    ["index", "jsx-runtime", "jsx-dev-runtime"].map(file => [
      `node_modules/${name}/${file}.js`,
      `export const Fragment = 0, jsx = () => "${name}", jsxDEV = jsx, createElement = jsx;`,
    ]),
  ),
);

describe("bundler", () => {
  itBundled("tsconfig/Paths", {
    files: {
      "/entry.ts": /* ts */ `
        import baseurl_dot from './baseurl_dot'
        import baseurl_nested from './baseurl_nested'
        console.log(JSON.stringify({baseurl_dot, baseurl_nested}))
      `,
      "/baseurl_dot/index.ts": /* ts */ `
        import test0 from 'test0'
        import test1 from 'test1/foo'
        import test2 from 'test2/foo'
        import test3 from 'test3/foo'
        import test4 from 'test4/foo'
        import test5 from 'test5/foo'
        import absoluteIn from './absolute-in'
        import absoluteInStar from './absolute-in-star'
        import absoluteOut from './absolute-out'
        import absoluteOutStar from './absolute-out-star'
        export default {
          test0,
          test1,
          test2,
          test3,
          test4,
          test5,
          absoluteIn,
          absoluteInStar,
          absoluteOut,
          absoluteOutStar,
        }
      `,
      "/baseurl_dot/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "baseUrl": ".",
            "paths": {
              "test0": ["./test0-success.ts"],
              "test1/*": ["./test1-success.ts"],
              "test2/*": ["./test2-success/*"],
              "t*t3/foo": ["./test3-succ*s.ts"],
              "test4/*": ["./test4-first/*", "./test4-second/*"],
              "test5/*": ["./test5-first/*", "./test5-second/*"],
              "/virtual-in/test": ["./actual/test"],
              "/virtual-in-star/*": ["./actual/*"],
              "/virtual-out/test": ["{{root}}/baseurl_dot/actual/test"],
              "/virtual-out-star/*": ["{{root}}/baseurl_dot/actual/*"],
            }
          }
        }
      `,
      "/baseurl_dot/test0-success.ts": `export default 'test0-success'`,
      "/baseurl_dot/test1-success.ts": `export default 'test1-success'`,
      "/baseurl_dot/test2-success/foo.ts": `export default 'test2-success'`,
      "/baseurl_dot/test3-success.ts": `export default 'test3-success'`,
      "/baseurl_dot/test4-first/foo.ts": `export default 'test4-success'`,
      "/baseurl_dot/test5-second/foo.ts": `export default 'test5-success'`,
      "/baseurl_dot/absolute-in.ts": `export {default} from '/virtual-in/test'`,
      "/baseurl_dot/absolute-in-star.ts": `export {default} from '/virtual-in-star/test'`,
      "/baseurl_dot/absolute-out.ts": `export {default} from '/virtual-out/test'`,
      "/baseurl_dot/absolute-out-star.ts": `export {default} from '/virtual-out-star/test'`,
      "/baseurl_dot/actual/test.ts": `export default 'absolute-success'`,
      "/baseurl_nested/index.ts": /* ts */ `
        import test0 from 'test0'
        import test1 from 'test1/foo'
        import test2 from 'test2/foo'
        import test3 from 'test3/foo'
        import test4 from 'test4/foo'
        import test5 from 'test5/foo'
        import absoluteIn from './absolute-in'
        import absoluteInStar from './absolute-in-star'
        import absoluteOut from './absolute-out'
        import absoluteOutStar from './absolute-out-star'
        export default {
          test0,
          test1,
          test2,
          test3,
          test4,
          test5,
          absoluteIn,
          absoluteInStar,
          absoluteOut,
          absoluteOutStar,
        }
      `,
      "/baseurl_nested/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "baseUrl": "nested",
            "paths": {
              "test0": ["./test0-success.ts"],
              "test1/*": ["./test1-success.ts"],
              "test2/*": ["./test2-success/*"],
              "t*t3/foo": ["./test3-succ*s.ts"],
              "test4/*": ["./test4-first/*", "./test4-second/*"],
              "test5/*": ["./test5-first/*", "./test5-second/*"],
              "/virtual-in/test": ["./actual/test"],
              "/virtual-in-star/*": ["./actual/*"],
              "/virtual-out/test": ["{{root}}/baseurl_nested/nested/actual/test"],
              "/virtual-out-star/*": ["{{root}}/baseurl_nested/nested/actual/*"],
            }
          }
        }
      `,
      "/baseurl_nested/nested/test0-success.ts": `export default 'test0-success'`,
      "/baseurl_nested/nested/test1-success.ts": `export default 'test1-success'`,
      "/baseurl_nested/nested/test2-success/foo.ts": `export default 'test2-success'`,
      "/baseurl_nested/nested/test3-success.ts": `export default 'test3-success'`,
      "/baseurl_nested/nested/test4-first/foo.ts": `export default 'test4-success'`,
      "/baseurl_nested/nested/test5-second/foo.ts": `export default 'test5-success'`,
      "/baseurl_nested/absolute-in.ts": `export {default} from '/virtual-in/test'`,
      "/baseurl_nested/absolute-in-star.ts": `export {default} from '/virtual-in/test'`,
      "/baseurl_nested/absolute-out.ts": `export {default} from '/virtual-out/test'`,
      "/baseurl_nested/absolute-out-star.ts": `export {default} from '/virtual-out-star/test'`,
      "/baseurl_nested/nested/actual/test.ts": `export default 'absolute-success'`,
    },
    run: {
      stdout:
        '{"baseurl_dot":{"test0":"test0-success","test1":"test1-success","test2":"test2-success","test3":"test3-success","test4":"test4-success","test5":"test5-success","absoluteIn":"absolute-success","absoluteInStar":"absolute-success","absoluteOut":"absolute-success","absoluteOutStar":"absolute-success"},"baseurl_nested":{"test0":"test0-success","test1":"test1-success","test2":"test2-success","test3":"test3-success","test4":"test4-success","test5":"test5-success","absoluteIn":"absolute-success","absoluteInStar":"absolute-success","absoluteOut":"absolute-success","absoluteOutStar":"absolute-success"}}',
    },
  });
  itBundled("tsconfig/PathsNoBaseURL", {
    files: {
      "/entry.ts": /* ts */ `
        import simple from './simple'
        import extended from './extended'
        console.log(JSON.stringify({simple, extended}))
      `,
      "/simple/index.ts": /* ts */ `
        import test0 from 'test0'
        import test1 from 'test1/foo'
        import test2 from 'test2/foo'
        import test3 from 'test3/foo'
        import test4 from 'test4/foo'
        import test5 from 'test5/foo'
        import absolute from './absolute'
        export default {
          test0,
          test1,
          test2,
          test3,
          test4,
          test5,
          absolute,
        }
      `,
      "/simple/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "paths": {
              "test0": ["./test0-success.ts"],
              "test1/*": ["./test1-success.ts"],
              "test2/*": ["./test2-success/*"],
              "t*t3/foo": ["./test3-succ*s.ts"],
              "test4/*": ["./test4-first/*", "./test4-second/*"],
              "test5/*": ["./test5-first/*", "./test5-second/*"],
              "/virtual/*": ["./actual/*"],
            }
          }
        }
      `,
      "/simple/test0-success.ts": `export default 'test0-success'`,
      "/simple/test1-success.ts": `export default 'test1-success'`,
      "/simple/test2-success/foo.ts": `export default 'test2-success'`,
      "/simple/test3-success.ts": `export default 'test3-success'`,
      "/simple/test4-first/foo.ts": `export default 'test4-success'`,
      "/simple/test5-second/foo.ts": `export default 'test5-success'`,
      "/simple/absolute.ts": `export {default} from '/virtual/test'`,
      "/simple/actual/test.ts": `export default 'absolute-success'`,
      "/extended/index.ts": /* ts */ `
        import test0 from 'test0'
        import test1 from 'test1/foo'
        import test2 from 'test2/foo'
        import test3 from 'test3/foo'
        import test4 from 'test4/foo'
        import test5 from 'test5/foo'
        import absolute from './absolute'
        export default {
          test0,
          test1,
          test2,
          test3,
          test4,
          test5,
          absolute,
        }
      `,
      "/extended/tsconfig.json": /* json */ `
        {
          "extends": "./nested/tsconfig.json"
        }
      `,
      "/extended/nested/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "paths": {
              "test0": ["./test0-success.ts"],
              "test1/*": ["./test1-success.ts"],
              "test2/*": ["./test2-success/*"],
              "t*t3/foo": ["./test3-succ*s.ts"],
              "test4/*": ["./test4-first/*", "./test4-second/*"],
              "test5/*": ["./test5-first/*", "./test5-second/*"],
              "/virtual/*": ["./actual/*"],
            }
          }
        }
      `,
      "/extended/nested/test0-success.ts": `export default 'test0-success'`,
      "/extended/nested/test1-success.ts": `export default 'test1-success'`,
      "/extended/nested/test2-success/foo.ts": `export default 'test2-success'`,
      "/extended/nested/test3-success.ts": `export default 'test3-success'`,
      "/extended/nested/test4-first/foo.ts": `export default 'test4-success'`,
      "/extended/nested/test5-second/foo.ts": `export default 'test5-success'`,
      "/extended/absolute.ts": `export {default} from '/virtual/test'`,
      "/extended/nested/actual/test.ts": `export default 'absolute-success'`,
    },
    run: {
      stdout:
        '{"simple":{"test0":"test0-success","test1":"test1-success","test2":"test2-success","test3":"test3-success","test4":"test4-success","test5":"test5-success","absolute":"absolute-success"},"extended":{"test0":"test0-success","test1":"test1-success","test2":"test2-success","test3":"test3-success","test4":"test4-success","test5":"test5-success","absolute":"absolute-success"}}',
    },
  });
  itBundled("tsconfig/BadPathsNoBaseURL", {
    files: {
      "/Users/user/project/entry.ts": `try { require("should-not-be-imported") } catch { console.log("not found") }`,
      "/Users/user/project/should-not-be-imported.ts": ``,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "paths": {
              "test": [
                ".",
                "..",
                "./good",
                ".\\\\good",
                "../good",
                "..\\\\good",
                "/good",
                "\\\\good",
                "c:/good",
                "c:\\\\good",
                "C:/good",
                "C:\\\\good",
  
                "bad",
                "@bad/core",
                ".*/bad",
                "..*/bad",
                "c*:\\\\bad",
                "c:*\\\\bad",
                "http://bad"
              ]
            }
          }
        }
      `,
    },
    bundleWarnings: {
      "/Users/user/project/tsconfig.json": [
        "bad",
        "@bad/core",
        ".*/bad",
        "..*/bad",
        "c*:\\bad",
        "c:*\\bad",
        "http://bad",
      ].map(nonRelativePath),
    },
    run: { stdout: "not found" },
  });
  itBundled("tsconfig/PathsOverriddenBaseURL", {
    // GENERATED
    files: {
      "/Users/user/project/src/entry.ts": /* ts */ `
        import test from '#/test'
        console.log(test)
      `,
      "/Users/user/project/src/test.ts": `export default 123`,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
          "extends": "./tsconfig.paths.json",
          "compilerOptions": {
            "baseUrl": "./src"
          }
        }
      `,
      "/Users/user/project/tsconfig.paths.json": /* json */ `
        {
          "compilerOptions": {
            "paths": {
              "#/*": ["./*"]
            }
          }
        }
      `,
    },
    run: {
      stdout: "123",
    },
  });
  itBundled("tsconfig/ExtendsWrittenWithBackslashes", {
    files: {
      "/Users/user/project/src/entry.ts": /* ts */ `
        import test from '#/test'
        console.log(test)
      `,
      "/Users/user/project/src/test.ts": `export default 123`,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
          "extends": ".\\\\config\\\\tsconfig.paths.json"
        }
      `,
      "/Users/user/project/config/tsconfig.paths.json": /* json */ `
        {
          "compilerOptions": {
            "paths": {
              "#/*": ["../src/*"]
            }
          }
        }
      `,
    },
    run: {
      stdout: "123",
    },
  });
  itBundled("tsconfig/PathsOverriddenBaseURLDifferentDir", {
    files: {
      "/Users/user/project/src/entry.ts": /* ts */ `
        import test from '#/test'
        console.log(test)
      `,
      "/Users/user/project/src/test.ts": `export default 123`,
      "/Users/user/project/src/tsconfig.json": /* json */ `
        {
          "extends": "../tsconfig.paths.json",
          "compilerOptions": {
            "baseUrl": "./"
          }
        }
      `,
      "/Users/user/project/tsconfig.paths.json": /* json */ `
        {
          "compilerOptions": {
            "paths": {
              "#/*": ["./*"]
            }
          }
        }
      `,
    },
    run: {
      stdout: "123",
    },
  });
  itBundled("tsconfig/PathsMissingBaseURL", {
    files: {
      "/Users/user/project/src/entry.ts": /* ts */ `
        import test from '#/test'
        console.log(test)
      `,
      "/Users/user/project/src/test.ts": `export default 123`,
      "/Users/user/project/src/tsconfig.json": /* json */ `
        {
          "extends": "../tsconfig.paths.json",
          "compilerOptions": {
          }
        }
      `,
      "/Users/user/project/tsconfig.paths.json": /* json */ `
        {
          "compilerOptions": {
            "paths": {
              "#/*": ["./*"]
            }
          }
        }
      `,
    },
    bundleErrors: {
      "/Users/user/project/src/entry.ts": [`Could not resolve: "#/test". Maybe you need to "bun install"?`],
    },
  });
  itBundled("tsconfig/PathsInChildNoBaseURL", {
    // Child defines paths without baseUrl, extends parent with no paths/baseUrl.
    // Paths should resolve relative to the child tsconfig's directory.
    files: {
      "/Users/user/project/src/entry.ts": /* ts */ `
        import test from '#/lib/test'
        console.log(test)
      `,
      "/Users/user/project/src/lib/test.ts": `export default 123`,
      "/Users/user/project/src/tsconfig.json": /* json */ `
        {
          "extends": "../tsconfig.base.json",
          "compilerOptions": {
            "paths": {
              "#/*": ["./*"]
            }
          }
        }
      `,
      "/Users/user/project/tsconfig.base.json": /* json */ `
        {
          "compilerOptions": {
            "strict": true
          }
        }
      `,
    },
    run: {
      stdout: "123",
    },
  });
  itBundled("tsconfig/PathsInGrandchildNoBaseURL", {
    // 3-level extends chain: root -> child -> grandchild, both child and
    // grandchild define paths without baseUrl. TypeScript replaces paths across
    // extends, so only grandchild's paths survive and base_url_for_paths
    // resolves relative to grandchild's directory.
    files: {
      "/Users/user/project/app/src/entry.ts": /* ts */ `
        import test from '#/lib/test'
        console.log(test)
      `,
      "/Users/user/project/app/src/lib/test.ts": `export default 456`,
      "/Users/user/project/app/src/tsconfig.json": /* json */ `
        {
          "extends": "../tsconfig.json",
          "compilerOptions": {
            "paths": {
              "#/*": ["./*"]
            }
          }
        }
      `,
      "/Users/user/project/app/tsconfig.json": /* json */ `
        {
          "extends": "../tsconfig.base.json",
          "compilerOptions": {
            "paths": {
              "util/*": ["./utils/*"]
            }
          }
        }
      `,
      "/Users/user/project/tsconfig.base.json": /* json */ `
        {
          "compilerOptions": {
            "strict": true
          }
        }
      `,
    },
    run: {
      stdout: "456",
    },
  });
  itBundled("tsconfig/PathsReplacedAcrossExtends", {
    // TypeScript replaces paths across extends: when grandchild defines paths,
    // child's paths are gone entirely (verified via `tsc --showConfig`). This
    // test places the target file where the OLD merge behavior would find it
    // (grandchild's dir), so it discriminates: merge would succeed, replace fails.
    files: {
      "/Users/user/project/app/src/entry.ts": /* ts */ `
        import test from 'util/helper'
        console.log(test)
      `,
      "/Users/user/project/app/src/utils/helper.ts": `export default 789`,
      "/Users/user/project/app/src/tsconfig.json": /* json */ `
        {
          "extends": "../tsconfig.json",
          "compilerOptions": {
            "paths": {
              "#/*": ["./*"]
            }
          }
        }
      `,
      "/Users/user/project/app/tsconfig.json": /* json */ `
        {
          "extends": "../tsconfig.base.json",
          "compilerOptions": {
            "paths": {
              "util/*": ["./utils/*"]
            }
          }
        }
      `,
      "/Users/user/project/tsconfig.base.json": /* json */ `
        {
          "compilerOptions": {
            "strict": true
          }
        }
      `,
    },
    bundleErrors: {
      "/Users/user/project/app/src/entry.ts": [`Could not resolve: "util/helper". Maybe you need to "bun install"?`],
    },
  });
  itBundled("tsconfig/EmptyPathsClearsParent", {
    // An explicit `paths: {}` in the child should CLEAR inherited paths, not
    // inherit them. TypeScript treats empty paths as a complete override.
    files: {
      "/Users/user/project/src/entry.ts": /* ts */ `
        import test from '@helpers/x'
        console.log(test)
      `,
      "/Users/user/project/src/helpers/x.ts": `export default 123`,
      "/Users/user/project/src/tsconfig.json": /* json */ `
        {
          "extends": "../tsconfig.base.json",
          "compilerOptions": {
            "paths": {}
          }
        }
      `,
      "/Users/user/project/tsconfig.base.json": /* json */ `
        {
          "compilerOptions": {
            "paths": {
              "@helpers/*": ["./src/helpers/*"]
            }
          }
        }
      `,
    },
    bundleErrors: {
      "/Users/user/project/src/entry.ts": [`Could not resolve: "@helpers/x". Maybe you need to "bun install"?`],
    },
  });
  itBundled("tsconfig/JSX", {
    files: {
      "/Users/user/project/entry.tsx": `console.log(<><div/><div/></>)`,
      "/Users/user/project/node_modules/react/jsx-dev-runtime.ts": `
        export const Fragment = (props: { key?: string; children?: Child[] }): JSXNode => {
          return new JSXFragmentNode('', {}, props.children || [])
        }
        export const jsx = (tag: string | JSXComponent, props: { key?: string; children?: Child[] }, ...children: Child[]): JSXNode => {
          return new JSXNode(tag, props, children)
        }
      `,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "jsx": "react",
            "jsxFactory": "R.c",
            "jsxFragmentFactory": "R.F"
          }
        }
      `,
    },
    outfile: "/Users/user/project/out.js",
    external: ["react"],
    onAfterBundle(api) {
      api
        .expectFile("/Users/user/project/out.js")
        .toContain(
          `console.log(/* @__PURE__ */ R.c(R.F, null, /* @__PURE__ */ R.c(\"div\", null), /* @__PURE__ */ R.c(\"div\", null)));\n`,
        );
    },
  });
  itBundled("tsconfig/ReactJSXNotReact", {
    files: {
      "/Users/user/project/entry.tsx": `console.log(<><div/><div/></>)`,
      "/Users/user/project/node_modules/notreact/jsx-runtime.ts": `
        export const Fragment = (props: { key?: string; children?: Child[] }): JSXNode => {
          return new JSXFragmentNode('', {}, props.children || [])
        }
        export const jsx = (tag: string | JSXComponent, props: { key?: string; children?: Child[] }, ...children: Child[]): JSXNode => {
          return new JSXNode(tag, props, children)
        }
      `,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "jsxImportSource": "notreact"
          }
        }
      `,
    },
    outfile: "/Users/user/project/out.js",
    env: {
      NODE_ENV: "production",
    },
    external: ["notreact"],
    onAfterBundle(api) {
      api.expectFile("/Users/user/project/out.js").toContain(`from "notreact/jsx-runtime`);
    },
  });
  itBundled("tsconfig/ReactJSXNotReactScoped", {
    files: {
      "/Users/user/project/entry.tsx": `console.log(<><div/><div/></>)`,
      "/Users/user/project/node_modules/@notreact/jsx/jsx-runtime.ts": `
        export const Fragment = (props: { key?: string; children?: Child[] }): JSXNode => {
          return new JSXFragmentNode('', {}, props.children || [])
        }
        export const jsx = (tag: string | JSXComponent, props: { key?: string; children?: Child[] }, ...children: Child[]): JSXNode => {
          return new JSXNode(tag, props, children)
        }
      `,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "jsxImportSource": "@notreact/jsx"
          }
        }
      `,
    },
    outfile: "/Users/user/project/out.js",
    external: ["@notreact/jsx"],
    env: {
      NODE_ENV: "production",
    },
    onAfterBundle(api) {
      api.expectFile("/Users/user/project/out.js").toContain(`from "@notreact/jsx/jsx-runtime`);
    },
  });
  itBundled("tsconfig/ReactJSXDevNotReact", {
    files: {
      "/Users/user/project/entry.tsx": `console.log(<><div/><div/></>)`,
      "/Users/user/project/node_modules/notreact/jsx-dev-runtime.ts": `
        export const Fragment = (props: { key?: string; children?: Child[] }): JSXNode => {
          return new JSXFragmentNode('', {}, props.children || [])
        }
        export const jsx = (tag: string | JSXComponent, props: { key?: string; children?: Child[] }, ...children: Child[]): JSXNode => {
          return new JSXNode(tag, props, children)
        }
      `,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "jsx": "react-jsxdev",
            "jsxImportSource": "notreact"
          }
        }
      `,
    },
    outfile: "/Users/user/project/out.js",
    external: ["notreact"],
    onAfterBundle(api) {
      api.expectFile("/Users/user/project/out.js").toContain(`from "notreact/jsx-dev-runtime`);
    },
  });
  itBundled("tsconfig/ReactJSXDev", {
    files: {
      "/Users/user/project/entry.tsx": `console.log(<><div/><div/></>)`,
      "/Users/user/project/node_modules/react/jsx-dev-runtime.ts": `
        export const Fragment = (props: { key?: string; children?: Child[] }): JSXNode => {
          return new JSXFragmentNode('', {}, props.children || [])
        }
        export const jsx = (tag: string | JSXComponent, props: { key?: string; children?: Child[] }, ...children: Child[]): JSXNode => {
          return new JSXNode(tag, props, children)
        }
      `,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "jsx": "react-jsxdev"
          }
        }
      `,
    },
    external: ["react"],
    outfile: "/Users/user/project/out.js",
    onAfterBundle(api) {
      api.expectFile("/Users/user/project/out.js").toContain(`from "react/jsx-dev-runtime`);
    },
  });
  itBundled("tsconfig/ReactJSXDevTSConfigProduction", {
    files: {
      "/Users/user/project/entry.tsx": `console.log(<><div/><div/></>)`,
      "/Users/user/project/node_modules/react/jsx-dev-runtime.ts": `
        export const Fragment = (props: { key?: string; children?: Child[] }): JSXNode => {
          return new JSXFragmentNode('', {}, props.children || [])
        }
        export const jsx = (tag: string | JSXComponent, props: { key?: string; children?: Child[] }, ...children: Child[]): JSXNode => {
          return new JSXNode(tag, props, children)
        }
      `,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "jsx": "react-jsx"
          }
        }
      `,
    },
    external: ["react"],
    env: {
      NODE_ENV: "development",
    },
    outfile: "/Users/user/project/out.js",
    onAfterBundle(api) {
      api.expectFile("/Users/user/project/out.js").toContain(`from "react/jsx-dev-runtime`);
    },
  });
  itBundled("tsconfig/ReactJSX", {
    files: {
      "/Users/user/project/entry.tsx": `console.log(<><div/><div/></>)`,
      "/Users/user/project/node_modules/react/jsx-runtime.ts": `
        export const Fragment = (props: { key?: string; children?: Child[] }): JSXNode => {
          return new JSXFragmentNode('', {}, props.children || [])
        }
        export const jsx = (tag: string | JSXComponent, props: { key?: string; children?: Child[] }, ...children: Child[]): JSXNode => {
          return new JSXNode(tag, props, children)
        }
      `,
    },
    external: ["react"],
    env: {
      NODE_ENV: "production",
    },
    outfile: "/Users/user/project/out.js",
    onAfterBundle(api) {
      api.expectFile("/Users/user/project/out.js").toContain(`from "react/jsx-runtime`);
    },
  });

  itBundled("tsconfig/ReactJSXClassic", {
    files: {
      "/Users/user/project/entry.tsx": `console.log(<><div/><div/></>)`,
      "/Users/user/project/node_modules/react/jsx-dev-runtime.ts": `
        export const Fragment = (props: { key?: string; children?: Child[] }): JSXNode => {
          return new JSXFragmentNode('', {}, props.children || [])
        }
        export const jsx = (tag: string | JSXComponent, props: { key?: string; children?: Child[] }, ...children: Child[]): JSXNode => {
          return new JSXNode(tag, props, children)
        }
      `,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "jsx": "react"
          }
        }
      `,
    },
    external: ["react"],
    outfile: "/Users/user/project/out.js",
    onAfterBundle(api) {
      api.expectFile("/Users/user/project/out.js").toContain(`React.Fragment`);
      api.expectFile("/Users/user/project/out.js").toContain(`React.createElement`);
    },
  });
  itBundled("tsconfig/ReactJSXClassicWithNODE_ENV=Production", {
    files: {
      "/Users/user/project/entry.tsx": `console.log(<><div/><div/></>)`,
      "/Users/user/project/node_modules/react/jsx-dev-runtime.ts": `
        export const Fragment = (props: { key?: string; children?: Child[] }): JSXNode => {
          return new JSXFragmentNode('', {}, props.children || [])
        }
        export const jsx = (tag: string | JSXComponent, props: { key?: string; children?: Child[] }, ...children: Child[]): JSXNode => {
          return new JSXNode(tag, props, children)
        }
      `,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "jsx": "react"
          }
        }
      `,
    },
    external: ["react"],
    outfile: "/Users/user/project/out.js",
    env: {
      NODE_ENV: "production",
    },
    onAfterBundle(api) {
      api.expectFile("/Users/user/project/out.js").toContain(`React.Fragment`);
      api.expectFile("/Users/user/project/out.js").toContain(`React.createElement`);
    },
  });

  itBundled("tsconfig/ReactJSXClassicWithNODE_ENV=Development", {
    files: {
      "/Users/user/project/entry.tsx": `console.log(<><div/><div/></>)`,
      "/Users/user/project/node_modules/react/jsx-dev-runtime.ts": `
        export const Fragment = (props: { key?: string; children?: Child[] }): JSXNode => {
          return new JSXFragmentNode('', {}, props.children || [])
        }
        export const jsx = (tag: string | JSXComponent, props: { key?: string; children?: Child[] }, ...children: Child[]): JSXNode => {
          return new JSXNode(tag, props, children)
        }
      `,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "jsx": "react"
          }
        }
      `,
    },
    external: ["react"],
    outfile: "/Users/user/project/out.js",
    env: {
      NODE_ENV: "development",
    },
    onAfterBundle(api) {
      api.expectFile("/Users/user/project/out.js").toContain(`React.Fragment`);
      api.expectFile("/Users/user/project/out.js").toContain(`React.createElement`);
    },
  });
  itBundled("tsconfig/PathsTypeOnly", {
    files: {
      "/Users/user/project/entry.ts": /* ts */ `
        import { fib } from "fib";

        console.log(fib(10));
      `,
      "/Users/user/project/node_modules/fib/index.js": /* js */ `
        export function fib(input) {
          if (input < 2) {
            return input;
          }
          return fib(input - 1) + fib(input - 2);
        }
      `,
      "/Users/user/project/fib-local.d.ts": `export function fib(input: number): number;`,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "baseUrl": ".",
            "paths": {
              "fib": ["fib-local.d.ts"]
            }
          }
        }
      `,
    },
    run: {
      stdout: "55",
    },
  });
  // A `paths` substitution that names a declaration file (`.d.ts`, `.d.mts`,
  // `.d.cts`, any case) is skipped, for an exact key and after `*`
  // substitution. The import falls through to the next substitution or to
  // node_modules, like esbuild's `matchTSConfigPaths` does for `.d.ts`.
  itBundled("tsconfig/PathsSkipDeclarationFiles", {
    files: {
      "/Users/user/project/entry.ts": /* ts */ `
        import { x } from "foo";
        import { y } from "bar/lib";
        import { u } from "upper";
        import { v } from "upper-star/up";
        import { f } from "fallback";
        import { m } from "esm-types";
        import { c } from "cjs-types/lib";
        console.log(x, y, u, v, f, m, c);
      `,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "baseUrl": ".",
            "paths": {
              "foo": ["./types/foo.d.ts"],
              "bar/*": ["./types/*.d.ts"],
              "upper": ["./types/upper.D.TS"],
              "upper-star/*": ["./types/*.D.TS"],
              "fallback": ["./types/fallback.d.ts", "./src/fallback.ts"],
              "esm-types": ["./types/esm-types.d.mts"],
              "cjs-types/*": ["./types/*.d.cts"]
            }
          }
        }
      `,
      "/Users/user/project/types/foo.d.ts": `export declare const x: number;`,
      "/Users/user/project/types/lib.d.ts": `export declare const y: number;`,
      "/Users/user/project/types/upper.D.TS": `export declare const u: number;`,
      "/Users/user/project/types/up.D.TS": `export declare const v: number;`,
      "/Users/user/project/types/fallback.d.ts": `export declare const f: string;`,
      "/Users/user/project/types/esm-types.d.mts": `export declare const m: number;`,
      "/Users/user/project/types/lib.d.cts": `export declare const c: number;`,
      "/Users/user/project/src/fallback.ts": `export const f = "fallback.ts";`,
      "/Users/user/project/node_modules/foo/package.json": `{ "name": "foo", "type": "module", "main": "index.js" }`,
      "/Users/user/project/node_modules/foo/index.js": `export const x = 123;`,
      "/Users/user/project/node_modules/bar/package.json": `{ "name": "bar", "type": "module" }`,
      "/Users/user/project/node_modules/bar/lib.js": `export const y = 456;`,
      "/Users/user/project/node_modules/upper/package.json": `{ "name": "upper", "type": "module", "main": "index.js" }`,
      "/Users/user/project/node_modules/upper/index.js": `export const u = 7;`,
      "/Users/user/project/node_modules/upper-star/package.json": `{ "name": "upper-star", "type": "module" }`,
      "/Users/user/project/node_modules/upper-star/up.js": `export const v = 8;`,
      "/Users/user/project/node_modules/esm-types/package.json": `{ "name": "esm-types", "main": "index.mjs" }`,
      "/Users/user/project/node_modules/esm-types/index.mjs": `export const m = 9;`,
      "/Users/user/project/node_modules/cjs-types/package.json": `{ "name": "cjs-types" }`,
      "/Users/user/project/node_modules/cjs-types/lib.js": `module.exports.c = 10;`,
    },
    run: {
      stdout: "123 456 7 8 fallback.ts 9 10",
    },
  });
  itBundled("tsconfig/PathsSkipDeclarationFilesNoFallback", {
    files: {
      "/Users/user/project/entry.ts": /* ts */ `
        import { z } from "types-only";
        console.log(z);
      `,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "baseUrl": ".",
            "paths": {
              "types-only": ["./types/types-only.d.ts"]
            }
          }
        }
      `,
      "/Users/user/project/types/types-only.d.ts": `export declare const z: number;`,
    },
    bundleErrors: {
      "/Users/user/project/entry.ts": [`Could not resolve: "types-only". Maybe you need to "bun install"?`],
    },
  });
  // Only the tsconfig text counts. A catch-all alias still resolves a specifier
  // that names a declaration file itself.
  itBundled("tsconfig/PathsCatchAllResolvesDeclarationSpecifier", {
    files: {
      "/Users/user/project/entry.ts": /* ts */ `
        import "@/env.d.ts";
        console.log("ok");
      `,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "baseUrl": ".",
            "paths": {
              "@/*": ["./src/*"]
            }
          }
        }
      `,
      "/Users/user/project/src/env.d.ts": /* ts */ `
        declare global { interface Env { FOO: string } }
        export {};
      `,
    },
    run: {
      stdout: "ok",
    },
  });
  itBundled("tsconfig/NestedJSX", {
    files: {
      "/Users/user/project/entry.ts": /* ts */ `
        import factory from './factory'
        import fragment from './fragment'
        import both from './both'
        console.log(factory, fragment, both)
      `,
      "/Users/user/project/factory/index.tsx": `export default <><div/><div/></>`,
      "/Users/user/project/factory/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "jsx": "react",
            "jsxFactory": "h"
          }
        }
      `,
      "/Users/user/project/fragment/index.tsx": `export default <><div/><div/></>`,
      "/Users/user/project/fragment/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "jsx": "react",
            "jsxFragmentFactory": "a.b"
          }
        }
      `,
      "/Users/user/project/both/index.tsx": `export default <><div/><div/></>`,
      "/Users/user/project/both/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "jsx": "react",
            "jsxFactory": "R.c",
            "jsxFragmentFactory": "R.F"
          }
        }
      `,
    },
    onAfterBundle(api) {
      for (const call of ["h(React.Fragment,", "React.createElement(a.b,", "R.c(R.F,"])
        api.expectFile("/out.js").toContain(call);
    },
  });
  itBundled("tsconfig/ReactJSXWithDevInMainConfig", {
    files: {
      "/Users/user/project/entry.tsx": `console.log(<><div/><div/></>)`,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "jsx": "react-jsx"
          }
        }
      `,
    },
    outfile: "/Users/user/project/out.js",
    jsx: {
      development: true,
    },
    external: ["react"],
    onAfterBundle(api) {
      api.expectFile("/Users/user/project/out.js").toContain(`from "react/jsx-dev-runtime"`);
    },
  });
  itBundled("tsconfig/JsonBaseUrl", {
    files: {
      "/Users/user/project/src/app/entry.js": /* js */ `
        import fn from 'lib/util'
        console.log(fn())
      `,
      "/Users/user/project/src/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "baseUrl": "."
          }
        }
      `,
      "/Users/user/project/src/lib/util.js": /* js */ `
        module.exports = function() {
          return 123
        }
      `,
    },
    run: { stdout: "123" },
  });
  itBundled("tsconfig/JsconfigJsonBaseUrl", {
    files: {
      "/Users/user/project/src/app/entry.js": /* js */ `
        import fn from 'lib/util'
        console.log(fn())
      `,
      "/Users/user/project/src/jsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "baseUrl": "."
          }
        }
      `,
      "/Users/user/project/src/lib/util.js": /* js */ `
        module.exports = function() {
          return 123
        }
      `,
    },
    run: { stdout: "123" },
  });
  itBundled("tsconfig/JsonAbsoluteBaseUrl", {
    files: {
      "/Users/user/project/src/app/entry.js": /* js */ `
        import fn from 'lib/util'
        console.log(fn())
      `,
      "/Users/user/project/src/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "baseUrl": "{{root}}/Users/user/project/src"
          }
        }
      `,
      "/Users/user/project/src/lib/util.js": /* js */ `
        module.exports = function() {
          return 123
        }
      `,
    },
    run: { stdout: "123" },
  });
  itBundled("tsconfig/JsonCommentAllowed", {
    files: {
      "/Users/user/project/src/app/entry.js": /* js */ `
        import fn from 'lib/util'
        console.log(fn())
      `,
      "/Users/user/project/src/tsconfig.json": /* json */ `
        {
          // Single-line comment
          "compilerOptions": {
            "baseUrl": "."
          }
        }
      `,
      "/Users/user/project/src/lib/util.js": /* js */ `
        module.exports = function() {
          return 123
        }
      `,
    },
    run: { stdout: "123" },
  });
  itBundled("tsconfig/JsonTrailingCommaAllowed", {
    files: {
      "/Users/user/project/src/app/entry.js": /* js */ `
        import fn from 'lib/util'
        console.log(fn())
      `,
      "/Users/user/project/src/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "baseUrl": ".",
          },
        }
      `,
      "/Users/user/project/src/lib/util.js": /* js */ `
        module.exports = function() {
          return 123
        }
      `,
    },
    run: { stdout: "123" },
  });

  describe.concurrent("tsconfig/Extends", () => {
    // Each case is a directory whose index.js prints what "which" is there.
    async function expectWhich(cases: Record<string, [expected: string, files: Files]>) {
      const files: Files = {
        "entry.ts": Object.keys(cases)
          .map(name => `require("./${name}/app/index.js");`)
          .join("\n"),
        "good.js": `module.exports = "good";`,
        "bad.js": `module.exports = "bad";`,
      };
      for (const [name, [, own]] of Object.entries(cases)) {
        files[`${name}/app/index.js`] =
          `let which = "none"; try { which = require("which") } catch {} console.log("${name}", which);`;
        for (const [path, contents] of Object.entries(own)) files[`${name}/${path}`] = contents;
      }
      return await expectOutput(
        files,
        Object.entries(cases).map(([name, [expected]]) => `${name} ${expected}`),
      );
    }
    const good = options({ paths: { which: ["{{root}}/good.js"] } });
    const bad = options({ paths: { which: ["{{root}}/bad.js"] } });
    const app = (base: unknown, compilerOptions?: object) => ({
      "app/tsconfig.json": { extends: base, compilerOptions },
    });

    test("a path", async () => {
      // prettier-ignore
      const warnings = await expectWhich({
        ImplicitJson: ["good", { ...app("./base"), "app/base.json": good }],
        ImplicitJsonAfterDot: ["good", { ...app("./tsconfig.base"), "app/tsconfig.base.json": good }],
        ImplicitJsonBesideDirectory: ["good", { ...app("./base"), "app/base.json": good, "app/base/tsconfig.json": bad }],
        NoExtension: ["good", { ...app("./base"), "app/base": good, "app/base.json": bad }],
        NoDoubleJson: ["none", { ...app("./base.json"), "app/base.json.json": bad }],
        NoLeadingDot: ["good", { ...app("config/base.json"), "app/config/base.json": good }],
        Absolute: ["good", { ...app("{{root}}/Absolute/base"), "base.json": good }],
        ThreeLevels: ["good", { ...app("./a/base"), "app/a/base.json": { extends: "../b/base2" }, "app/b/base2.json": good }],
        DotWithoutSlash: ["good", { ...app("./a/b.json"), "app/a/b.json": { extends: "." }, "app/a/tsconfig.json": good }],
        DotWithSlash: ["none", { ...app("./a/b.json"), "app/a/b.json": { extends: "./" }, "app/a/tsconfig.json": bad }],
        DotDotWithoutSlash: ["good", { ...app(".."), "tsconfig.json": good }],
        DotDotWithSlash: ["none", { ...app("../"), "tsconfig.json": bad }],
        Loop: ["good", { ...app("./base.json"), "app/base.json": { extends: "./tsconfig", ...good } }],
        Array: ["good", { ...app(["./a", "./missing", 1, "./b", "./c"]), "app/a.json": bad, "app/b.json": good, "app/c.json": {} }],
        ArraySameBaseTwice: ["good", {
          ...app(["./a", "./b"]),
          "app/a.json": { extends: "./base", ...bad },
          "app/b.json": { extends: ["./base"] },
          "app/base.json": good,
        }],
        TopLevelMistake: ["none", { "app/tsconfig.json": bad.compilerOptions }],
      });
      expect(warnings).toEqual([]);
    });

    test("a package", async () => {
      const foo = (manifest: object, files: Files) => ({
        "node_modules/foo/package.json": manifest,
        "node_modules/foo/tsconfig.json": bad,
        ...Object.fromEntries(Object.entries(files).map(([path, file]) => [`node_modules/foo/${path}`, file])),
      });
      // prettier-ignore
      const warnings = await expectWhich({
        Scoped: ["good", { ...app("@a/b/tsconfig.json"), "node_modules/@a/b/tsconfig.json": good }],
        ImplicitFile: ["good", { ...app("foo"), ...foo({ main: "a.json" }, { "a.json": bad, "tsconfig.json": good }) }],
        ImplicitJson: ["good", { ...app("foo/a"), ...foo({}, { "a.json": good, "a/tsconfig.json": bad }) }],
        Directory: ["good", { ...app("foo/a"), ...foo({}, { "a/tsconfig.json": good }) }],
        Nearest: ["good", { ...app("foo"), ...foo({}, {}), "app/node_modules/foo/tsconfig.json": good }],
        Backslash: ["good", { ...app("foo\\a.json"), ...foo({}, { "a.json": good }) }],
        TsconfigPathExact: ["good", { ...app("foo"), ...foo({ tsconfig: "a/b.json" }, { "a/b.json": good }) }],
        TsconfigPathImplicitJson: ["good", { ...app("foo"), ...foo({ tsconfig: "a/b" }, { "a/b.json": good }) }],
        TsconfigPathDirectory: ["good", { ...app("foo"), ...foo({ tsconfig: "a" }, { "a/tsconfig.json": good }) }],
        TsconfigPathAndSubpath: ["good", { ...app("foo/b"), ...foo({ tsconfig: "a.json" }, { "a.json": bad, "b.json": good }) }],
        Exports: ["good", { ...app("foo/a"), ...foo({ exports: { "./a": "./b.json" } }, { "a.json": bad, "b.json": good }) }],
        ExportsStar: ["good", { ...app("foo/a"), ...foo({ exports: { "./*": "./b.*.json" } }, { "b.a.json": good }) }],
        ExportsStarTrailing: ["good", { ...app("foo/a.json"), ...foo({ exports: { "./*": "./b/*" } }, { "b/a.json": good }) }],
        ExportsRequire: ["good", {
          ...app("foo"),
          ...foo({ exports: { bun: "./a.json", import: "./a.json", require: "./b.json" } }, { "a.json": bad, "b.json": good }),
        }],
        ExportsCode: ["none", { ...app("foo"), ...foo({ exports: "./a.js" }, { "a.js": "not JSON" }) }],
        Imports: ["good", { ...app("#a"), "package.json": { imports: { "#a": "./a.json" } }, "a.json": good }],
        ImportsPackage: ["good", { ...app("#a"), "package.json": { imports: { "#a": "foo/a" } }, ...foo({}, { "a.json": good }) }],
        OwnName: ["good", { ...app("me/a"), "package.json": { name: "me", exports: { "./a": "./a.json" } }, "a.json": good }],
        ExtendsAnother: ["good", {
          ...app("foo/a"),
          ...foo({}, { "a.json": { extends: ["missing", "\0", "./b", "./tsconfig.json\0"] }, "b.json": { extends: "bar", ...options({ jsxFactory: "!" }) } }),
          "node_modules/bar/tsconfig.json": good,
        }],
      });
      expect(warnings).toEqual([]);
    });

    test("paths and baseUrl", async () => {
      const found = `module.exports = "good";`;
      const paths = { "*": ["lib/*"] };
      // prettier-ignore
      const warnings = await expectWhich({
        NoBaseURLExtendsPaths: ["none", { ...app("../base"), "base.json": options({ paths }), "lib/which.js": found }],
        BaseURLExtendsPaths: ["good", { ...app("../base", { baseUrl: "." }), "base.json": options({ paths }), "app/lib/which.js": found }],
        PathsExtendsBaseURL: ["good", { ...app("../base", { paths }), "base.json": options({ baseUrl: "a" }), "a/lib/which.js": found }],
        PathsBesideSharedBaseURL: ["good", { ...app("../base", { paths: { "*": ["./lib/*"] } }), "base.json": options({ baseUrl: "." }), "app/lib/which.js": found }],
        BadPathsReplaced: ["good", { ...app("../base", good.compilerOptions), "base.json": options({ paths }) }],
        EmptyBaseURL: ["good", { ...app(undefined, { baseUrl: "" }), "app/which.js": found }],
        NullPaths: ["none", { ...app("../base.json", { paths: null }), "base.json": bad }],
        NullBaseURL: ["none", { ...app("../base.json", { baseUrl: null }), "base.json": options({ baseUrl: "." }), "which.js": found }],
        ConfigDirBaseURL: ["good", { ...app("../base.json"), "base.json": options({ baseUrl: "${configDir}../a" }), "a/which.js": found }],
        ConfigDirPaths: ["good", { ...app("../base.json"), "base.json": options({ paths: { "*": ["${configDir}/a/*"] } }), "app/a/which.js": found }],
        ConfigDirExactPaths: ["good", { ...app("../base.json"), "base.json": options({ paths: { which: ["${configDir}/../a"] } }), "a.js": found }],
        ConfigDirBaseURLInheritedPaths: ["good", { ...app("../base.json"), "base.json": options({ baseUrl: "${configDir}", paths }), "app/lib/which.js": found }],
        // Like tsc, and unlike esbuild, only the name of a package leads to a real path.
        SymlinkedPackage: ["good", {
          ...app("foo"),
          "node_modules/foo": { linkTo: "../tools/foo" },
          "tools/foo/tsconfig.json": options({ baseUrl: "../lib" }),
          "tools/lib/which.js": found,
        }],
        SymlinkedPath: ["good", {
          ...app("./foo/tsconfig.json"),
          "app/foo": { linkTo: "../tools/foo" },
          "tools/foo/tsconfig.json": options({ baseUrl: "../lib" }),
          "app/lib/which.js": found,
        }],
      });
      expect(warnings).toEqual([]);
    });

    test.each(["bundle", "external"])("a package's baseUrl and --packages=%s", async packages => {
      const names = ["vue", "eslint", "local", "source"];
      const importer = `console.log(${names.map(name => `require("${name}")`)});`;
      using dir = createProject({
        "entry.js": `${importer} require("./own"); require("./named"); require("pkg");`,
        "tsconfig.json": { extends: "shared/vue.json" },
        "own/index.js": `console.log(require("vue"));`,
        "own/vue.json": `"own"`,
        "own/tsconfig.json": { extends: "..", ...options({ baseUrl: "." }) },
        "named/index.js": `console.log(require("vue"), require("eslint"));`,
        "named/tsconfig.json": { extends: "..", ...options({ paths: { vue: ["local"] } }) },
        "node_modules/pkg/index.js": importer,
        "node_modules/shared/base.json": options({ baseUrl: "." }),
        "node_modules/shared/vue.json": { extends: "./base.json" },
        "node_modules/shared/eslint.js": `module.exports = "mapped";`,
        "node_modules/shared/local.js": `module.exports = "local";`,
        "node_modules/shared/source.ts": `export = "mapped";`,
        "node_modules/vue/index.js": `module.exports = "vue";`,
        "node_modules/eslint/index.js": `module.exports = "eslint";`,
        "node_modules/source/index.js": `module.exports = "source";`,
      });
      const stdout = "vue eslint local mapped\nown\nlocal eslint\nvue eslint local mapped\n";
      const build = await bun(dir, "build", "./entry.js", "--target=bun", `--packages=${packages}`, "--outfile=out.js");
      expect(build).toMatchObject({ stderr: "", exitCode: 0 });
      expect(await bun(dir, "./entry.js")).toEqual({ stdout, stderr: "", exitCode: 0 });
      // With external packages, no baseUrl takes the name of an installed package.
      const bundled = packages === "external" ? stdout.replace("own", "vue") : stdout;
      expect(await bun(dir, "./out.js")).toEqual({ stdout: bundled, stderr: "", exitCode: 0 });
    });

    test.each([
      [["./base.json"], { baseUrl: "." }],
      ["./base", { baseUrl: "." }],
      ["./base", { paths: { "*": ["./*"] } }],
      ["shared", { paths: { "*": ["../*", "${configDir}/*"] } }],
    ])("the catch-all of %j with %j goes after an installed package", async (name, base) => {
      const files = {
        "entry.ts": `import pkg from "pkg"; import local from "local"; console.log(pkg, local);`,
        "tsconfig.json": { extends: name },
        "base.json": options(base),
        "node_modules/shared/tsconfig.json": options(base),
        "local.js": `export default "local";`,
        "pkg.json": `"settings"`,
        "node_modules/pkg/package.json": { exports: "./exported.js" },
        "node_modules/pkg/exported.js": `export default "exported";`,
        "node_modules/pkg/index.js": `export default "hidden";`,
      };
      await expectOutput(files, ["exported local"]);
      using dir = createProject(files);
      expect((await bun(dir, "build", "./entry.ts", "--packages=external")).stdout).toContain(`from "pkg"`);
    });

    test.each([
      "// empty",
      `{ "a": 1 "b": 2 }`,
      `{ "compilerOptions": { "strict": true, "strict": true } }`,
      `{ "compilerOptions": { "moduleSuffixes": [".ios", ""], "paths": { "a": ["lib/a"] } } }`,
    ])("a shared base that is %p does not fail the build or warn", async base => {
      const files = {
        "entry.ts": `console.log("ran");`,
        "tsconfig.json": { extends: ["./missing", "installed", "linked", "./base.json"] },
        "node_modules/installed/tsconfig.json": base,
        "node_modules/linked": { linkTo: "../packages/linked" },
        "packages/linked/tsconfig.json": base,
        "base.json": base,
      };
      expect(await expectOutput(files, ["ran"])).toEqual([]);
    });

    test("neither does a syntax error in a file that a package's base extends", async () => {
      const files = {
        "entry.ts": `class A { field }; console.log("field" in new A());`,
        "tsconfig.json": { extends: ["installed", "linked"] },
        "node_modules/installed/tsconfig.json": { extends: "./a.json", ...options({ useDefineForClassFields: false }) },
        "node_modules/installed/a.json": `{ "a": 1 "b": 2 }`,
        "node_modules/linked": { linkTo: "../packages/linked" },
        "packages/linked/tsconfig.json": { extends: "./b.json" },
        "packages/linked/b.json": `{ "a": 1 "b": 2 }`,
      };
      expect(await expectOutput(files, ["false"])).toEqual([]);
    });

    test("arrays that double at every level", async () => {
      const files: Files = app("./0", good.compilerOptions);
      for (let i = 0; i < 40; i++) files[`app/${i}.json`] = { extends: [`./${i + 1}`, `./${i + 1}`] };
      const warnings = await expectWhich({ Doubling: ["good", { ...files, "app/40.json": bad }] });
      expect(warnings).toEqual([]);
    });

    const classic = { jsx: "react", jsxFactory: "base", jsxFragmentFactory: "baseFragment" };
    const metadata = { experimentalDecorators: true, emitDecoratorMetadata: true };
    // prettier-ignore
    test.each([
      [{}, { experimentalDecorators: true }, "experimental define react"],
      [{ experimentalDecorators: true }, { experimentalDecorators: false }, "standard define react"],
      [metadata, { emitDecoratorMetadata: false }, "experimental define react"],
      [{ ...metadata, useDefineForClassFields: false }, {}, "metadata assign react"],
      [{ useDefineForClassFields: false, jsxImportSource: "preact" }, { useDefineForClassFields: null }, "standard define preact"],
      [classic, { jsxFragmentFactory: "derivedFragment" }, "standard define base(derivedFragment)"],
      [classic, { jsx: "preserve" }, "standard define base(baseFragment)"],
    ])("%j then %j", async (base, derived, expected) => {
      const configs = { "base.json": options(base), "tsconfig.json": { extends: "./base.json", ...options(derived) } };
      await expectOutput({ "entry.tsx": printsSettings, ...jsxPackages, ...configs }, [expected]);
    });

    test.each([
      ["preserve", "/** @jsx h */", {}],
      ["react-native", "", { jsxFactory: "h" }],
    ])("%p leaves the classic runtime of a base alone", async (jsx, pragma, derived) => {
      const files = {
        "entry.tsx": `${pragma}\nconst h = tag => "h " + tag; console.log(<a />);`,
        "base.json": options({ jsx: "react" }),
        "middle.json": { extends: "./base.json", ...options({ jsx }) },
        "tsconfig.json": { extends: "./middle.json", ...options(derived) },
      };
      await expectOutput({ ...files, ...jsxPackages }, ["h a"]);
    });

    test.each([
      [{ extends: "shared/base.json", ...options({ jsx: "preserve" }) }],
      [{ extends: "shared/library.json", ...options({ jsx: "preserve" }) }],
      [{ extends: "./middle.json", ...options({ jsx: "preserve" }) }],
      [{ extends: "shared/app.json" }],
      [{ extends: ["shared/base.json", "./preserve.json"] }],
      [{ extends: "./packages/shared/base", ...options({ jsx: "preserve" }) }],
      [{ extends: "./packages/shared/library", ...options({ jsx: "preserve" }) }],
      [{ extends: ["./packages/shared/base.json"], ...options({ jsx: "preserve" }) }],
      [{ extends: "./node_modules/shared/library.json", ...options({ jsx: "preserve" }) }],
    ])(`"preserve" drops the classic runtime of %j`, async config => {
      const files = {
        "entry.tsx": `console.log(<a />);`,
        "tsconfig.json": config,
        "middle.json": { extends: "shared/base.json" },
        "preserve.json": options({ jsx: "preserve" }),
        "node_modules/shared": { linkTo: "../packages/shared" },
        "packages/shared/base.json": options({ jsx: "react", jsxFactory: "h" }),
        "packages/shared/library.json": { extends: "./base.json" },
        "packages/shared/app.json": { extends: "./base.json", ...options({ jsx: "preserve" }) },
      };
      await expectOutput({ ...files, ...jsxPackages }, ["react"]);
    });

    test.each([
      ["shared", {}, "standard"],
      ["./base", {}, "standard"],
      [["./decorators.json", "./metadata.json"], {}, "standard"],
      [["./metadata.json", "./decorators.json"], {}, "standard"],
      [["./decorators.json"], {}, "experimental"],
      [["shared", "./no-metadata.json"], {}, "experimental"],
      ["shared", { emitDecoratorMetadata: false }, "experimental"],
      ["./metadata", { experimentalDecorators: true }, "experimental"],
      ["./middle.json", { experimentalDecorators: true }, "standard"],
      ["./middle.json", metadata, "metadata"],
      ["shared", { experimentalDecorators: false }, "standard"],
      ["shared", { emitDecoratorMetadata: true }, "metadata"],
    ])("emitDecoratorMetadata in the shared base %j, then %j", async (name, derived, expected) => {
      const files = {
        "entry.tsx": printsSettings,
        "tsconfig.json": { extends: name, ...options(derived) },
        "base.json": options(metadata),
        "decorators.json": options({ experimentalDecorators: true }),
        "metadata.json": options({ emitDecoratorMetadata: true }),
        "no-metadata.json": options({ emitDecoratorMetadata: false }),
        "middle.json": { extends: "shared" },
        "node_modules/shared/tsconfig.json": options(metadata),
      };
      await expectOutput({ ...files, ...jsxPackages }, [`${expected} define react`]);
    });

    // prettier-ignore
    test.each([
      ["a class that imports it back", "./other", { "other.ts": `import { User } from "./user"; export class Type { @(() => {}) user: User }` }],
      ["a type beside its subclass", "./other", { "other.ts": `import { User } from "./user"; export interface Type {} new (class extends User {})();` }],
      ["a type from a barrel", "./barrel", { "barrel.ts": `export { Type } from "./other";`, "other.ts": `export interface Type {}` }],
      ["a type from a declaration file", "./other", { "other.d.ts": `export interface Type {}` }],
      ["a type from @types", "lambda", { "node_modules/@types/lambda/index.d.ts": `export interface Type {}` }],
    ])("under a shared base with emitDecoratorMetadata, a class can name %s", async (_, path, others) => {
      const files = {
        "entry.ts": `import { User } from "./user"; console.log(typeof User);`,
        "user.ts": `import { Type } from "${path}"; export class User { @(() => {}) field: Type }`,
        "tsconfig.json": { extends: "shared", ...options({ experimentalDecorators: true }) },
        "node_modules/shared/tsconfig.json": options(metadata),
      };
      expect(await expectOutput({ ...files, ...others }, ["function"])).toEqual([]);
    });

    const withSharedJSX = (base: object, derived = {}, pragma = "") => ({
      "entry.tsx": `${pragma}\nconst h = () => "h", base = () => "base"; console.log(<a />);`,
      "tsconfig.json": { extends: "shared", ...options(derived) },
      "node_modules/shared/tsconfig.json": options(base),
      ...jsxPackages,
    });

    test.each([
      [{ jsx: "react" }, {}, "", "react"],
      [{ jsx: "react", jsxFactory: "React.createElement" }, {}, "", "react"],
      [{ jsx: "react" }, { jsxFactory: "h" }, "", "h"],
      [classic, {}, "", "base"],
      [classic, { jsxImportSource: "preact" }, "", "preact"],
      [classic, {}, "/** @jsxImportSource preact */", "preact"],
    ])("the classic runtime of the shared base %j, then %j %s", async (base, derived, pragma, expected) => {
      await expectOutput({ ...withSharedJSX(base, derived, pragma), "bunfig.toml": "" }, [expected]);
    });

    // prettier-ignore
    describe.each([
      [{ jsxImportSource: "preact" }, { importSource: "react" }, ["--jsx-import-source=react"], `jsxImportSource = "react"`, "react"],
      [classic, { importSource: "preact" }, ["--jsx-import-source=preact"], `jsxImportSource = "preact"`, "preact"],
      [classic, { runtime: "automatic" }, ["--jsx-runtime=automatic"], `jsx = "react-jsx"`, "react"],
      [{ jsx: "react-jsx" }, { runtime: "classic", factory: "h" }, ["--jsx-runtime=classic", "--jsx-factory=h"], `jsx = "react"\njsxFactory = "h"`, "h"],
    ] as const)("the shared base %j loses to %j", (base, jsx, flags, bunfig, expected) => {
      test("as flags", () => expectOutput(withSharedJSX(base), [expected], [...flags]));
      test("in bunfig.toml", () => expectOutput({ ...withSharedJSX(base), "bunfig.toml": bunfig }, [expected]));
      test("in Bun.build", async () => {
        using dir = createProject(withSharedJSX(base));
        await Bun.build({ entrypoints: [`${dir}/entry.tsx`], outdir: `${dir}/out`, jsx });
        expect(await bun(dir, "./out/entry.js")).toEqual({ stdout: expected + "\n", stderr: "", exitCode: 0 });
      });
    });
  });

  describe.concurrent("tsconfig/Override", () => {
    test("is read in place of the nearest one, and goes before node_modules", async () => {
      const files = {
        "src/app/entry.ts": `import "foo";`,
        "src/node_modules/foo/index.js": `console.log("default");`,
        "src/foo-bad.ts": `console.log("bad");`,
        "src/tsconfig.json": options({ paths: { foo: ["./foo-bad.ts"] } }),
        "other/foo-good.ts": `console.log("good");`,
        "other/tsconfig.json": options({ paths: { foo: ["./foo-good.ts"] } }),
        "other/config-for-ts.json": { extends: [".", "./missing"] },
      };
      expect(await expectOutput(files, ["good"], ["--tsconfig-override=other/config-for-ts.json"])).toEqual([]);
    });

    const override = options({
      experimentalDecorators: true,
      useDefineForClassFields: false,
      jsx: "react",
      jsxFactory: "base",
      jsxFragmentFactory: "baseFragment",
    });
    const overridden = "experimental assign base(baseFragment)\n";

    test("applies to modules from plugins and from memory", async () => {
      using dir = createProject({ "override.json": override });
      await Bun.build({
        entrypoints: ["/entry.tsx"],
        files: {
          "/entry.tsx": `import "./imported.tsx"; import "virtual"; ${printsSettings}`,
          "/imported.tsx": printsSettings,
        },
        plugins: [
          {
            name: "virtual",
            setup(build) {
              build.onResolve({ filter: /^virtual$/ }, () => ({ path: "a", namespace: "virtual" }));
              build.onLoad({ filter: /a/, namespace: "virtual" }, () => ({ contents: printsSettings, loader: "tsx" }));
            },
          },
        ],
        tsconfig: join(String(dir), "override.json"),
        outdir: String(dir),
        naming: "out.mjs",
      });
      expect(await bun(dir, "./out.mjs")).toEqual({ stdout: overridden.repeat(3), stderr: "", exitCode: 0 });
    });

    const raw = JSON.stringify({ extends: "./override", ...options({ paths: { a: ["./src/a.tsx"] } }) });
    const buildWith = (value: string) =>
      `await Bun.build({ entrypoints: ["./src/entry.ts"], outdir: "out", tsconfigRaw: ${value} })`;
    test.each([
      ["--tsconfig-raw", ["build", "./src/entry.ts", "--outdir=out", `--tsconfig-raw=${raw}`]],
      ["tsconfigRaw as an object", ["-e", buildWith(raw)]],
      ["tsconfigRaw as a string", ["-e", buildWith(JSON.stringify("// comment\n" + raw))]],
    ])("%s", async (_, args) => {
      using dir = createProject({
        "src/entry.ts": `import "a";`,
        "src/a.tsx": printsSettings,
        "src/tsconfig.json": "not read",
        "override.json": override,
      });
      expect(await bun(dir, ...args)).toMatchObject({ stderr: "", exitCode: 0 });
      expect(await bun(dir, "./out/entry.js")).toEqual({ stdout: overridden, stderr: "", exitCode: 0 });
    });

    test.each([
      [
        "Cannot use both --tsconfig-raw and --tsconfig-override",
        ["build", "./src/entry.ts", "--tsconfig-raw={}", "--tsconfig-override=."],
      ],
      ["Cannot use both tsconfigRaw and tsconfig", ["-e", buildWith(`{}, tsconfig: "."`)]],
      ["tsconfigRaw must be a string or an object", ["-e", buildWith("[]")]],
      ["<tsconfig.json>:1:2", ["build", "./src/entry.ts", "--tsconfig-raw={!}"]],
      ["<tsconfig.json>:1:3", ["-e", buildWith(`"{ !}"`)]],
    ])("fails with %s", async (message, args) => {
      using dir = createProject({ "src/entry.ts": "" });
      expect(await bun(dir, ...args)).toMatchObject({ stderr: expect.stringContaining(message), exitCode: 1 });
    });

    test("is an error if it is missing", async () => {
      using dir = createProject({ "entry.ts": "" });
      const { stderr, exitCode } = await bun(dir, "build", "entry.ts", "--tsconfig-override=missing.json");
      expect(stderr).toMatch(/^error: Cannot find tsconfig file ".*missing\.json"/);
      expect(exitCode).toBe(1);
    });
  });

  describe.concurrent("tsconfig/InsideNodeModules", () => {
    const importer = `console.log(require("dep"), require("local"));`;
    const installed = {
      "node_modules/dep/package.json": { exports: "./exported.js" },
      "node_modules/dep/exported.js": `module.exports = "installed";`,
      "node_modules/dep/index.js": `module.exports = "index";`,
    };

    test.each([
      [{ baseUrl: "src" }, "mapped", "installed"],
      [{ paths: { "*": ["./src/*"] } }, "mapped", "installed"],
      [{ baseUrl: "src", paths: { dep: ["dep"] } }, "mapped", "mapped"],
      [{ baseUrl: "src", paths: { "d*": ["d*"] } }, "mapped", "mapped"],
      [{ paths: { "*": ["./node_modules/*", "./src/*"] } }, "index", "index"],
    ])("the program's %j", async (compilerOptions, inProgram, inPackage) => {
      const files = {
        "entry.js": `${importer} require("pkg");`,
        "tsconfig.json": { compilerOptions },
        "src/dep.js": `module.exports = "mapped";`,
        "src/local.js": `module.exports = "local";`,
        "node_modules/pkg/index.js": importer,
        ...installed,
      };
      await expectOutput(files, [`${inProgram} local`, `${inPackage} local`]);
    });

    test.each([{ baseUrl: "src" }, { paths: { dep: ["./src/dep"], local: ["./src/local"] } }])(
      "a package's %j",
      async compilerOptions => {
        const files = {
          "entry.js": `require("pkg/dist"); require("pkg/src");`,
          "node_modules/pkg/tsconfig.json": { compilerOptions },
          "node_modules/pkg/dist/index.js": importer,
          "node_modules/pkg/dist/index.d.ts": "",
          "node_modules/pkg/src/index.ts": importer,
          "node_modules/pkg/src/dep.ts": `export = "mapped";`,
          "node_modules/pkg/src/local.ts": `export = "local";`,
          ...installed,
        };
        await expectOutput(files, ["installed local", "mapped local"]);
      },
    );

    test.each([
      ["tsconfig.json", "index.jsx"],
      ["jsconfig.json", "index.js"],
    ])("a package's %s is for its %s", async (config, source) => {
      const files = {
        "entry.js": `require("pkg/src/${source}");`,
        [`node_modules/pkg/${config}`]: options({ baseUrl: "src" }),
        [`node_modules/pkg/src/${source}`]: importer,
        "node_modules/pkg/src/dep.js": `module.exports = "mapped";`,
        "node_modules/pkg/src/local.js": `module.exports = "local";`,
        ...installed,
      };
      await expectOutput(files, ["mapped local"]);
    });

    test("an override is the program's, wherever it is", async () => {
      const files = {
        "entry.js": `require("pkg");`,
        "mapped.js": `module.exports = "mapped";`,
        "node_modules/.cache/tsconfig.json": options({ paths: { dep: ["../../mapped.js"] } }),
        "node_modules/pkg/index.js": `console.log(require("dep"));`,
        ...installed,
      };
      await expectOutput(files, ["mapped"], ["--tsconfig-override=node_modules/.cache/tsconfig.json"]);
    });

    test("what is wrong with a package's tsconfig.json is not reported", async () => {
      const files = {
        "entry.ts": `import "./foo"; import "bar"; import "baz";`,
        "foo/tsconfig.json": { extends: "extends for foo" },
        "foo/index.js": `console.log("foo");`,
        "node_modules/bar/tsconfig.json": { extends: "extends for bar", ...options({ paths: { a: ["lib/a"] } }) },
        "node_modules/bar/index.js": `console.log("bar");`,
        "node_modules/baz/tsconfig.json": `{ <%= template %> }`,
        "node_modules/baz/index.js": `console.log("baz");`,
      };
      expect(await expectOutput(files, ["foo", "bar", "baz"])).toEqual([]);
    });
  });

  const unusedImports = /* ts */ `
    import {b1} from "b"
    import {c1, type c2} from "c"
    import {type e1, type e2} from "e"
    import f1, {} from "f"
    import g1, {g2} from "g"
    import h1, {type h2} from "h"
    import * as i1 from "i"
    import "j"
    import type {k1} from "k"
    export {type l1} from "l"
    export type {m1} from "m"
    declare module "n" { import {type o1} from "o" }
  `;
  const bare = (paths: string) => [...paths].map(path => `import"${path}";`).join("");
  const valuesBefore = `import{b1}from"b";import{c1}from"c";`;
  const valuesAfter = `import f1 from"f";import g1,{g2}from"g";import h1 from"h";import*as i1 from"i";import"j";`;
  // prettier-ignore
  for (const [name, compilerOptions, expected, minifyIdentifiers] of [
    ["RemoveUnusedImports", { importsNotUsedAsValues: "remove" }, bare("j")],
    ["ImportsNotUsedAsValuesPreserve", { importsNotUsedAsValues: "preserve" }, `${bare("bcefghij")}export{}from"l";`],
    ["ImportsNotUsedAsValuesError", { importsNotUsedAsValues: "error" }, `${bare("bcefghij")}export{}from"l";`],
    ["PreserveValueImports", { preserveValueImports: true }, valuesBefore + valuesAfter],
    ["PreserveValueImportsMinified", { preserveValueImports: true }, bare("bcfghij"), true],
    [
      "PreserveValueImportsAndImportsNotUsedAsValuesPreserve",
      { preserveValueImports: true, importsNotUsedAsValues: "preserve" },
      `${valuesBefore}import"e";${valuesAfter}export{}from"l";`,
    ],
  ] as const) {
    itBundled(`tsconfig/${name}`, {
      files: { "/entry.ts": unusedImports, "/tsconfig.json": JSON.stringify({ compilerOptions }) },
      bundling: false,
      minifyWhitespace: true,
      minifyIdentifiers,
      onAfterBundle: api => expect(api.readFile("/out.js").trim()).toBe(expected),
    });
  }
  for (const target of ["browser", "bun", "node"] as const) {
    test.each([{ preserveValueImports: true }, { importsNotUsedAsValues: "preserve" }])(
      `Bun.Transpiler for ${target} trims unused imports with %j`,
      async compilerOptions => {
        const tsconfig = JSON.stringify({ compilerOptions });
        const transpiler = new Bun.Transpiler({ loader: "ts", target, trimUnusedImports: true, tsconfig });
        const code = `import { A } from "a"; import { type B } from "b"; export { type C } from "c"; f();`;
        expect({
          sync: transpiler.transformSync(code),
          async: await transpiler.transform(code),
          imports: transpiler.scan(code).imports,
        }).toEqual({ sync: "f();\n", async: "f();\n", imports: [] });
        const untrimmed = new Bun.Transpiler({ loader: "ts", target, tsconfig });
        expect(untrimmed.transformSync(code)).toBe(`import { A } from "a";\nf();\n`);
      },
    );
  }
  itBundled("tsconfig/PreserveUnusedImports", {
    todo: true, // A bundle never keeps an unused import.
    files: {
      "/entry.ts": `import {x, y} from "./foo"; console.log(1 as x)`,
      "/foo.ts": `console.log("foo")`,
      "/tsconfig.json": JSON.stringify(options({ importsNotUsedAsValues: "preserve" })),
    },
    run: { stdout: "foo\n1" },
  });

  itBundled("tsconfig/IgnoredTargetSilent", {
    files: {
      "/entry.ts": `console.log(await 123n)`,
      "/tsconfig.json": JSON.stringify(options({ target: "ES5" })),
    },
    bundleWarnings: {},
    run: { stdout: "123n" },
  });
  for (const [target, usesDefine] of [
    ["ES2020", false],
    ["ESNext", true],
  ] as const) {
    itBundled(`tsconfig/UseDefineForClassFields${target}`, {
      todo: !usesDefine, // "target" is not read.
      files: {
        "/entry.ts": `console.log("field" in new (class { field })())`,
        "/tsconfig.json": JSON.stringify(options({ target })),
      },
      run: { stdout: String(usesDefine) },
    });
  }

  for (const [name, compilerOptions, isStrict] of [
    ["AlwaysStrictFalse", { alwaysStrict: false }, false],
    ["AlwaysStrictTrue", { alwaysStrict: true }, true],
    ["StrictFalse", { strict: false }, false],
    ["StrictTrue", { strict: true }, true],
    ["StrictFalseAlwaysStrictTrue", { strict: false, alwaysStrict: true }, true],
    ["StrictTrueAlwaysStrictFalse", { strict: true, alwaysStrict: false }, false],
  ] as const) {
    const tsconfig = { "/tsconfig.json": JSON.stringify({ compilerOptions }) };
    const todo = isStrict; // "strict" and "alwaysStrict" are not read.
    itBundled(`tsconfig/WithStatement${name}`, {
      todo,
      files: { "/entry.ts": `with (x) y`, ...tsconfig },
      format: "cjs",
      bundleErrors: isStrict ? { "/entry.ts": ["With statements cannot be used in strict mode"] } : undefined,
    });
    itBundled(`tsconfig/EmitDirective${name}`, {
      todo,
      files: { "/entry.cts": `console.log(function () { return !this }())`, ...tsconfig },
      format: "cjs",
      outfile: "/out.cjs",
      run: [{ stdout: String(isStrict) }, { file: "/entry.cts", setCwd: true, stdout: String(isStrict) }],
    });
  }
});

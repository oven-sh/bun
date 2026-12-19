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
    // GENERATED
    todo: true,
    files: {
      "/Users/user/project/entry.ts": `import "should-not-be-imported"`,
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
    /* TODO FIX expectedScanLog: `Users/user/project/entry.ts: ERROR: Could not resolve "should-not-be-imported"
  NOTE: Use the relative path "./should-not-be-imported" to reference the file "Users/user/project/should-not-be-imported.ts". Without the leading "./", the path "should-not-be-imported" is being interpreted as a package path instead.
  Users/user/project/tsconfig.json: WARNING: Non-relative path "bad" is not allowed when "baseUrl" is not set (did you forget a leading "./"?)
  Users/user/project/tsconfig.json: WARNING: Non-relative path "@bad/core" is not allowed when "baseUrl" is not set (did you forget a leading "./"?)
  Users/user/project/tsconfig.json: WARNING: Non-relative path ".* /bad" is not allowed when "baseUrl" is not set (did you forget a leading "./"?)
  Users/user/project/tsconfig.json: WARNING: Non-relative path "..* /bad" is not allowed when "baseUrl" is not set (did you forget a leading "./"?)
  Users/user/project/tsconfig.json: WARNING: Non-relative path "c*:\\bad" is not allowed when "baseUrl" is not set (did you forget a leading "./"?)
  Users/user/project/tsconfig.json: WARNING: Non-relative path "c:*\\bad" is not allowed when "baseUrl" is not set (did you forget a leading "./"?)
  Users/user/project/tsconfig.json: WARNING: Non-relative path "http://bad" is not allowed when "baseUrl" is not set (did you forget a leading "./"?)
  `, */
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
    development: true,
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
    development: true,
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
    development: true,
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
    development: true,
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
    development: true,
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

  describe.concurrent("tsconfig/NonRelativePaths", () => {
    const paths = { "@/*": ["lib/*", "./fallback/*"], "~/*": ["*"] };
    const chain = (base: object, middle: object, derived: object) => ({
      "tsconfig.json": { extends: "./config/middle.json", ...options(derived) },
      "config/middle.json": { extends: "./base.json", ...options(middle) },
      "config/base.json": options(base),
    });

    test.each([
      ["a base", { baseUrl: "../src" }, {}, { paths }],
      ["a file that extends them", { paths }, {}, { baseUrl: "src" }],
      ["the nearest of two bases", { baseUrl: "." }, { baseUrl: "../src" }, { paths }],
    ])("start at the baseUrl of %s", async (_, base, middle, derived) => {
      const files = {
        "entry.ts": `import "@/a"; import "~/b";`,
        "src/lib/a.ts": `console.log("a");`,
        "src/b.ts": `console.log("b");`,
        ...chain(base, middle, derived),
      };
      expect(await expectOutput(files, ["a", "b"])).toEqual([]);
    });

    test("are skipped if no file has a baseUrl", async () => {
      const files = {
        "entry.ts": `import "@/a";`,
        "config/lib/a.ts": `console.log("lib");`,
        "config/fallback/a.ts": `console.log("fallback");`,
        ...chain({}, { paths }, {}),
      };
      using dir = createProject(files);
      expect(await bun(dir, "build", "./entry.ts", "--minify")).toEqual({
        stdout: `console.log("fallback");\n`,
        stderr: expect.stringMatching(/warn: Non-relative path "lib\/\*" is not allowed.*\s+at .*middle\.json:1:/),
        exitCode: 0,
      });
    });
  });

  describe.concurrent("tsconfig/Extends", () => {
    const shared = options({
      experimentalDecorators: true,
      useDefineForClassFields: false,
      jsxImportSource: "preact",
      paths: { "@/*": ["${configDir}/src/*"] },
    });
    const other = options({ experimentalDecorators: false, jsxImportSource: "react", paths: {} });
    // prettier-ignore
    test.each([
      ["a path without .json", "./base", { "base.json": shared, "base/tsconfig.json": other }],
      ["a path without ./", "config/base.json", { "config/base.json": shared }],
      ["an array, where the last wins", ["./other.json", "./missing", 1, "./base.json"], { "base.json": shared, "other.json": other }],
      ["an array with a common base", ["./a", "./b"], { "a.json": { extends: "./base", ...other }, "b.json": { extends: "./base" }, "base.json": shared }],
      ["the same base many times", Array(100).fill("./base"), { "base.json": shared }],
      ["a cycle", "./base", { "base.json": { extends: [".", "./base"], ...shared } }],
      ["a package", "pkg", { "node_modules/pkg/tsconfig.json": shared }],
      ["a file of a package", "@repo/pkg/base.json", { "node_modules/@repo/pkg/base.json": shared }],
      ["a file of a package that extends another", "pkg/app", { "node_modules/pkg/app.json": { extends: "./base" }, "node_modules/pkg/base.json": shared }],
      [`the "tsconfig" of a package`, "pkg", { "node_modules/pkg/package.json": { tsconfig: "base.json" }, "node_modules/pkg/base.json": shared, "node_modules/pkg/tsconfig.json": other }],
      [`the "exports" of a package`, "pkg/base", { "node_modules/pkg/package.json": { exports: { "./*": { import: "./*.json", require: "./src/*.json" } } }, "node_modules/pkg/src/base.json": shared, "node_modules/pkg/base.json": other }],
      [`its own "exports"`, "self/base", { "package.json": { name: "self", exports: { "./base": "./base.json" } }, "base.json": shared }],
      [`its own "imports"`, "#base", { "package.json": { imports: { "#base": "./base.json" } }, "base.json": shared }],
      ["a dependency of a linked package", "pkg", { "node_modules/pkg": { linkTo: "../store/node_modules/pkg" }, "store/node_modules/pkg/tsconfig.json": { extends: "dep" }, "store/node_modules/dep/tsconfig.json": shared }],
    ])("follows %s", async (_, name, others) => {
      const files = { "entry.ts": `import "@/a";`, "src/a.tsx": printsSettings, "tsconfig.json": { extends: name } };
      expect(await expectOutput({ ...files, ...others, ...jsxPackages }, ["experimental assign preact"])).toEqual([]);
    });

    test.each([
      [{ paths: { "@/*": ["./lib/*"] } }, {}, "src/lib"],
      [{}, { paths: { "@/*": ["lib/*"] } }, "src/lib"],
      [{}, { paths: { "@/*": ["./lib/*"] } }, "lib"],
      [{ paths: { "@/*": ["lib/*"] } }, { baseUrl: "." }, "lib"],
    ])("a shared base with a baseUrl and %j, then %j", async (base, derived, expected) => {
      const files = {
        "entry.ts": `import "@/a";`,
        "tsconfig.json": { extends: "./base", ...options(derived) },
        "base.json": options({ baseUrl: "src", ...base }),
        "src/lib/a.ts": `console.log("src/lib");`,
        "lib/a.ts": `console.log("lib");`,
      };
      expect(await expectOutput(files, [expected])).toEqual([]);
    });

    test("an option that is null is not inherited", async () => {
      const files = {
        "entry.tsx": printsSettings,
        "tsconfig.json": { extends: "./base", ...options({ experimentalDecorators: null, jsxImportSource: null }) },
        "base.json": shared,
      };
      await expectOutput({ ...files, ...jsxPackages }, ["standard assign react"]);
    });

    test("a shared base loses to Bun.build in a module from memory", async () => {
      using dir = createProject({ "override.json": { extends: "./base" }, "base.json": shared });
      const build = await Bun.build({
        entrypoints: ["/entry.tsx"],
        files: { "/entry.tsx": `console.log(<a />);` },
        tsconfig: join(String(dir), "override.json"),
        jsx: { importSource: "mine" },
        packages: "external",
      });
      expect(await build.outputs[0].text()).toContain(`from "mine/jsx-`);
    });

    test.each([
      [["./base.json"], { baseUrl: "." }],
      ["./base", { baseUrl: "." }],
      ["./base", { paths: { "*": ["./*"] } }],
      ["shared", { paths: { "*": ["../*", "${configDir}/*"] } }],
    ])("the catch-all of %j with %j does not hide an installed package", async (name, base) => {
      const files = {
        "entry.ts": `import pkg from "pkg"; console.log(pkg);`,
        "tsconfig.json": { extends: name },
        "base.json": options(base),
        "node_modules/shared/tsconfig.json": options(base),
        "pkg.json": `"settings"`,
        "node_modules/pkg/package.json": { exports: "./exported.js" },
        "node_modules/pkg/exported.js": `export default "exported";`,
        "node_modules/pkg/index.js": `export default "hidden";`,
      };
      await expectOutput(files, ["exported"]);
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

    // prettier-ignore
    test.each([
      ["its own catch-all", { baseUrl: "." }, { paths: { "*": ["./*"] } }, "next", { "node_modules/next/index.js": `export default "good";`, "node_modules/shared/next.json": `"bad"` }],
      ["its own baseUrl", { paths: { "*": ["../*"] } }, { baseUrl: "src" }, "name", { "src/name.js": `export default "good";`, "name.js": `export default "bad";` }],
      ["its own paths", { baseUrl: "." }, { paths: { "@/*": ["./*"] } }, "@/data.json", { "data.json": `"good"`, "node_modules/shared/data.json": `"bad"` }],
      ["the JSX of a dependency", { jsx: "react", jsxFactory: "h" }, {}, "dep", { "node_modules/dep/index.jsx": `export default <a /> === "react" && "good";` }],
    ])("a project with a shared base keeps %s", async (_, base, derived, path, others) => {
      const files = {
        "entry.ts": `import value from "${path}"; console.log(value);`,
        "tsconfig.json": { extends: "shared", ...options(derived) },
        "node_modules/shared/tsconfig.json": options(base),
      };
      await expectOutput({ ...files, ...others, ...jsxPackages }, ["good"]);
    });

    const classic = { jsx: "react", jsxFactory: "base", jsxFragmentFactory: "baseFragment" };
    const metadata = { experimentalDecorators: true, emitDecoratorMetadata: true };
    // prettier-ignore
    test.each([
      [{}, { experimentalDecorators: true }, "experimental define react"],
      [{ experimentalDecorators: true }, { experimentalDecorators: false }, "standard define react"],
      [{ ...metadata, useDefineForClassFields: false }, {}, "metadata assign react"],
      [{ useDefineForClassFields: false, jsxImportSource: "preact" }, { useDefineForClassFields: true }, "standard define preact"],
      [classic, { jsxFragmentFactory: "derivedFragment" }, "standard define base(derivedFragment)"],
      [classic, { jsx: "preserve" }, "standard define base(baseFragment)"],
    ])("%j then %j", async (base, derived, expected) => {
      const configs = { "base.json": options(base), "tsconfig.json": { extends: "./base.json", ...options(derived) } };
      await expectOutput({ "entry.tsx": printsSettings, ...jsxPackages, ...configs }, [expected]);
    });

    test("a bundled linked package has the settings of the project that links to it, not of a root that inherits", async () => {
      const files = {
        "app/entry.ts": `import "linked";`,
        "app/tsconfig.json": options({ experimentalDecorators: true }),
        "app/node_modules/linked": { linkTo: "../../packages/linked" },
        "packages/linked/index.tsx": printsSettings,
        "tsconfig.json": { extends: "./base.json" },
        "base.json": options({ strict: true }),
      };
      using dir = createProject({ ...files, ...jsxPackages });
      const build = await bun(dir, "build", "./app/entry.ts", "--outfile=out.mjs");
      expect(build).toMatchObject({ stderr: "", exitCode: 0 });
      expect(await bun(dir, "./out.mjs")).toEqual({ stdout: "experimental define react\n", stderr: "", exitCode: 0 });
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
      ["shared", {}, "metadata"],
      ["./base", {}, "metadata"],
      [["./decorators.json", "./metadata.json"], {}, "metadata"],
      [["./metadata.json", "./decorators.json"], {}, "metadata"],
      ["./metadata", { experimentalDecorators: true }, "experimental"],
      ["./middle.json", { experimentalDecorators: true }, "experimental"],
      ["./array.json", { experimentalDecorators: true }, "experimental"],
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
        "middle.json": { extends: "shared" },
        "array.json": { extends: ["./base.json"] },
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
        "other/config-for-ts.json": { extends: "./tsconfig.json" },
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

    const raw = JSON.stringify({ extends: "./override.json", ...options({ paths: { a: ["./src/a.tsx"] } }) });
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

  itBundled("tsconfig/PathsWithExternalPackagesSameInteropAsRelative", {
    files: {
      "/entry.ts": `import "@/a"; import "./src/b"`,
      "/src/a.ts": `import cjs from "cjs"; console.log(typeof cjs)`,
      "/src/b.ts": `import cjs from "cjs"; console.log(typeof cjs)`,
      "/package.json": `{ "type": "module" }`,
      "/tsconfig.json": `{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }`,
      "/node_modules/cjs/package.json": `{ "main": "./index.cjs" }`,
      "/node_modules/cjs/index.cjs": `exports.__esModule = true; exports.default = () => {}`,
    },
    packages: "external",
    target: "node",
    format: "cjs",
    outfile: "/out.cjs",
    run: { stdout: "object\nobject" },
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

    test.each([
      [{ baseUrl: "src" }, "installed"],
      [{ paths: { "*": ["./src/*"] } }, "installed"],
      [{ paths: { dep: ["./src/dep"], local: ["./src/local"] } }, "mapped"],
    ])("a package's %j", async (compilerOptions, inJavaScript) => {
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
      await expectOutput(files, [`${inJavaScript} local`, "mapped local"]);
    });

    test.each([
      [{ "#*": "./dist/*.js" }, "dist"],
      [{ "#util": { import: "./src/util.ts", require: "./dist/util.js" } }, "dist"],
      [{ "#other": "./dist/util.js" }, "mapped"],
      [{ "#*": "./missing/*.js" }, "mapped"],
      [undefined, "mapped"],
    ])("a package's paths and its imports %j", async (imports, inJavaScript) => {
      const files = {
        "entry.js": `require("pkg/dist"); require("pkg/src");`,
        "node_modules/pkg/package.json": { name: "pkg", imports },
        "node_modules/pkg/tsconfig.json": { compilerOptions: { paths: { "#*": ["./src/*"] } } },
        "node_modules/pkg/dist/index.js": `console.log(require("#util"));`,
        "node_modules/pkg/dist/util.js": `module.exports = "dist";`,
        "node_modules/pkg/src/index.ts": `console.log(require("#util"));`,
        "node_modules/pkg/src/util.ts": `export = "mapped";`,
      };
      await expectOutput(files, [inJavaScript, "mapped"]);
    });

    test("a package's imports follow the condition of an import statement", async () => {
      const files = {
        "entry.js": `import "pkg/dist/index.js";`,
        "node_modules/pkg/package.json": {
          name: "pkg",
          type: "module",
          imports: { "#util": { import: "./dist/util.js", require: "./src/util.ts" } },
        },
        "node_modules/pkg/tsconfig.json": { compilerOptions: { paths: { "#*": ["./src/*"] } } },
        "node_modules/pkg/dist/index.js": `import util from "#util"; console.log(util);`,
        "node_modules/pkg/dist/util.js": `export default "dist";`,
        "node_modules/pkg/src/util.ts": `export default "mapped";`,
      };
      await expectOutput(files, ["dist"]);
    });

    test.each([
      ["tsconfig.json", "./src/*"],
      ["src/tsconfig.json", "./*"],
    ])("JavaScript among a package's sources shares their copy with %s", async (config, path) => {
      const files = {
        "entry.js": `require("pkg/src/ts"); require("pkg/src/js/deep");`,
        "node_modules/pkg/package.json": { name: "pkg", imports: { "#*": "./dist/*.js" } },
        [`node_modules/pkg/${config}`]: { compilerOptions: { paths: { "#*": [path] } } },
        "node_modules/pkg/dist/lib/util.js": `module.exports = "dist";`,
        "node_modules/pkg/src/ts/index.ts": `console.log(require("#lib/util"));`,
        "node_modules/pkg/src/js/deep/index.js": `console.log(require("#lib/util"));`,
        "node_modules/pkg/src/lib/util.ts": `export = "mapped";`,
      };
      await expectOutput(files, ["mapped", "mapped"]);
    });

    test("a package's paths for itself and for a sibling", async () => {
      const files = {
        "entry.js": `require("pkg/dist/sub");`,
        "node_modules/pkg/package.json": { name: "pkg", main: "dist/index.js" },
        "node_modules/pkg/tsconfig.json": { compilerOptions: { paths: { pkg: ["./src"], dep: ["../dep/src"] } } },
        "node_modules/pkg/dist/sub.js": `console.log(require("pkg"), require("dep"));`,
        "node_modules/pkg/dist/index.js": `module.exports = "dist";`,
        "node_modules/pkg/src/index.ts": `export = "mapped";`,
        "node_modules/dep/src/index.ts": `export = "mapped";`,
        ...installed,
      };
      await expectOutput(files, ["dist installed"]);
    });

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
  for (const [name, compilerOptions] of [
    ["RemoveUnusedImports", { importsNotUsedAsValues: "remove" }],
    ["ImportsNotUsedAsValuesIsIgnored", { importsNotUsedAsValues: "preserve" }],
    ["PreserveValueImportsIsIgnored", { preserveValueImports: true }],
  ] as const) {
    itBundled(`tsconfig/${name}`, {
      files: { "/entry.ts": unusedImports, "/tsconfig.json": JSON.stringify({ compilerOptions }) },
      bundling: false,
      minifyWhitespace: true,
      onAfterBundle: api => expect(api.readFile("/out.js").trim()).toBe(`import"j";`),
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
  describe.concurrent("tsconfig/Target", () => {
    const printsFields = `class A { field?: number }; console.log("field" in new A() ? "define" : "assign");`;
    async function runBundle(files: Files, ...flags: string[]) {
      using dir = createProject({ "entry.ts": printsFields, ...files });
      expect(await bun(dir, "build", "./entry.ts", "--outdir=out", ...flags)).toMatchObject({
        stderr: "",
        exitCode: 0,
      });
      return (await bun(dir, "./out/entry.js")).stdout;
    }

    test.each([
      [{}, { target: "ES2021" }, [], "assign"],
      [{}, { target: "ES2021" }, ["--no-bundle"], "assign"],
      [{ target: "es5" }, {}, [], "assign"],
      [{ target: "es2020" }, { target: "es2022" }, [], "define"],
      [{ target: "esnext" }, { target: "es6" }, [], "assign"],
      [{ useDefineForClassFields: true }, { target: "es2020" }, [], "define"],
      [{ useDefineForClassFields: false }, { target: "esnext" }, [], "assign"],
    ])("%j then %j %j", async (base, derived, flags, expected) => {
      const files = { "base.json": options(base), "tsconfig.json": { extends: "./base", ...options(derived) } };
      expect(await runBundle(files, ...flags)).toBe(expected + "\n");
    });

    test("does not apply to an installed package or to another project", async () => {
      const files = {
        "entry.ts": `import "pkg"; import "./other"; ${printsFields}`,
        "tsconfig.json": options({ target: "es2020" }),
        "node_modules/pkg/index.ts": printsFields,
        "other/index.ts": printsFields,
        "other/tsconfig.json": {},
      };
      expect(await runBundle(files)).toBe("define\ndefine\nassign\n");
    });

    test("does not cost a library its typed files", async () => {
      const files = {
        "entry.ts": `export class Counter { count = 0 }; ${printsFields}`,
        "package.json": { name: "library" },
        "tsconfig.json": options({ target: "es2020", strict: true, skipLibCheck: true }),
      };
      expect(await runBundle(files, "--dts")).toBe("define\n");

      using dir = createProject(files);
      expect(await bun(dir, "build", "./entry.ts", "--outdir=out", "--dts", "--no-bundle")).toMatchObject({
        exitCode: 0,
      });
      expect((await bun(dir, "./out/entry.js")).stdout).toBe("define\n");
    });
  });
  for (const [target, usesDefine] of [
    ["ES2020", false],
    ["ESNext", true],
  ] as const) {
    itBundled(`tsconfig/UseDefineForClassFields${target}`, {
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

  return;
  itBundled("tsconfig/JsonExtends", {
    // GENERATED
    files: {
      "/entry.jsx": `console.log(<div/>, <></>)`,
      "/tsconfig.json": /* json */ `
        {
          "extends": "./base",
          "compilerOptions": {
            "jsxFragmentFactory": "derivedFragment"
          }
        }
      `,
      "/base.json": /* json */ `
        {
          "compilerOptions": {
            "jsxFactory": "baseFactory",
            "jsxFragmentFactory": "baseFragment"
          }
        }
      `,
    },
  });
  test.skip("tsconfig/JsonExtendsAbsolute", () => {
    // @ts-expect-error not imported
    expectBundled("tsconfig/JsonExtendsAbsoluteUnix", {
      // GENERATED
      host: "unix",
      files: {
        "/Users/user/project/entry.jsx": `console.log(<div/>, <></>)`,
        "/Users/user/project/tsconfig.json": /* json */ `
          {
            "extends": "/Users/user/project/base.json",
            "compilerOptions": {
              "jsxFragmentFactory": "derivedFragment"
            }
          }
        `,
        "/Users/user/project/base.json": /* json */ `
          {
            "compilerOptions": {
              "jsxFactory": "baseFactory",
              "jsxFragmentFactory": "baseFragment"
            }
          }
        `,
      },
    });
    // @ts-expect-error not imported
    expectBundled("tsconfig/JsonExtendsAbsoluteWindows", {
      // GENERATED
      host: "windows",
      files: {
        "/Users/user/project/entry.jsx": `console.log(<div/>, <></>)`,
        "/Users/user/project/tsconfig.json": /* json */ `
          {
            "extends": "C:\\Users\\user\\project\\base.json",
            "compilerOptions": {
              "jsxFragmentFactory": "derivedFragment"
            }
          }
        `,
        "/Users/user/project/base.json": /* json */ `
          {
            "compilerOptions": {
              "jsxFactory": "baseFactory",
              "jsxFragmentFactory": "baseFragment"
            }
          }
        `,
      },
    });
  });
  itBundled("tsconfig/JsonExtendsThreeLevels", {
    // GENERATED
    files: {
      "/Users/user/project/src/entry.jsx": /* jsx */ `
        import "test/import.js"
        console.log(<div/>, <></>)
      `,
      "/Users/user/project/src/tsconfig.json": /* json */ `
        {
          "extends": "./path1/base",
          "compilerOptions": {
            "jsxFragmentFactory": "derivedFragment"
          }
        }
      `,
      "/Users/user/project/src/path1/base.json": /* json */ `
        {
          "extends": "../path2/base2"
        }
      `,
      "/Users/user/project/src/path2/base2.json": /* json */ `
        {
          "compilerOptions": {
            "baseUrl": ".",
            "paths": {
              "test/*": ["./works/*"]
            },
            "jsxFactory": "baseFactory",
            "jsxFragmentFactory": "baseFragment"
          }
        }
      `,
      "/Users/user/project/src/path2/works/import.js": `console.log('works')`,
    },
  });
  itBundled("tsconfig/JsonExtendsLoop", {
    // GENERATED
    files: {
      "/entry.js": `console.log(123)`,
      "/tsconfig.json": /* json */ `
        {
          "extends": "./base.json"
        }
      `,
      "/base.json": /* json */ `
        {
          "extends": "./tsconfig"
        }
      `,
    },
    /* TODO FIX expectedScanLog: `base.json: WARNING: Base config file "./tsconfig" forms cycle
  `, */
  });
  itBundled("tsconfig/JsonExtendsPackage", {
    // GENERATED
    files: {
      "/Users/user/project/src/app/entry.jsx": `console.log(<div/>)`,
      "/Users/user/project/src/tsconfig.json": /* json */ `
        {
          "extends": "@package/foo/tsconfig.json"
        }
      `,
      "/Users/user/project/node_modules/@package/foo/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "jsxFactory": "worked"
          }
        }
      `,
    },
  });
  itBundled("tsconfig/JsonNodeModulesImplicitFile", {
    // GENERATED
    files: {
      "/Users/user/project/src/app/entry.tsx": `console.log(<div/>)`,
      "/Users/user/project/src/tsconfig.json": /* json */ `
        {
          "extends": "foo"
        }
      `,
      "/Users/user/project/src/node_modules/foo/tsconfig.json": /* json */ `
        {
          "compilerOptions": {
            "jsx": "react",
            "jsxFactory": "worked"
          }
        }
      `,
    },
  });
  itBundled("tsconfig/NoBaseURLExtendsPaths", {
    // GENERATED
    files: {
      "/Users/user/project/src/entry.ts": /* ts */ `
        import { foo } from "foo"
        console.log(foo)
      `,
      "/Users/user/project/lib/foo.ts": `export let foo = 123`,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
        "extends": "./base/defaults"
      }
      `,
      "/Users/user/project/base/defaults.json": /* json */ `
        {
        "compilerOptions": {
          "paths": {
            "*": ["lib/*"]
          }
        }
      }
      `,
    },
    /* TODO FIX expectedScanLog: `Users/user/project/base/defaults.json: WARNING: Non-relative path "lib/*" is not allowed when "baseUrl" is not set (did you forget a leading "./"?)
  Users/user/project/src/entry.ts: ERROR: Could not resolve "foo"
  NOTE: You can mark the path "foo" as external to exclude it from the bundle, which will remove this error.
  `, */
  });
  itBundled("tsconfig/BaseURLExtendsPaths", {
    // GENERATED
    files: {
      "/Users/user/project/src/entry.ts": /* ts */ `
        import { foo } from "foo"
        console.log(foo)
      `,
      "/Users/user/project/lib/foo.ts": `export let foo = 123`,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
        "extends": "./base/defaults",
        "compilerOptions": {
          "baseUrl": "."
        }
      }
      `,
      "/Users/user/project/base/defaults.json": /* json */ `
        {
        "compilerOptions": {
          "paths": {
            "*": ["lib/*"]
          }
        }
      }
      `,
    },
  });
  itBundled("tsconfig/PathsExtendsBaseURL", {
    // GENERATED
    files: {
      "/Users/user/project/src/entry.ts": /* ts */ `
        import { foo } from "foo"
        console.log(foo)
      `,
      "/Users/user/project/base/test/lib/foo.ts": `export let foo = 123`,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
        "extends": "./base/defaults",
        "compilerOptions": {
          "paths": {
            "*": ["lib/*"]
          }
        }
      }
      `,
      "/Users/user/project/base/defaults.json": /* json */ `
        {
        "compilerOptions": {
          "baseUrl": "test"
        }
      }
      `,
    },
  });
  itBundled("tsconfig/ExtendsDotWithoutSlash", {
    // GENERATED
    files: {
      "/Users/user/project/src/main.ts": `console.log(123n)`,
      "/Users/user/project/src/foo.json": /* json */ `
        {
        "extends": "."
      }
      `,
      "/Users/user/project/src/tsconfig.json": /* json */ `
        {
        "compilerOptions": {
          "target": "ES6"
        }
      }
      `,
    },
    outdir: "/Users/user/project/out",
    format: "esm",
    /* TODO FIX expectedScanLog: `Users/user/project/src/main.ts: ERROR: Big integer literals are not available in the configured target environment ("ES6")
  Users/user/project/src/tsconfig.json: NOTE: The target environment was set to "ES6" here:
  `, */
  });
  itBundled("tsconfig/ExtendsDotDotWithoutSlash", {
    // GENERATED
    files: {
      "/Users/user/project/src/main.ts": `console.log(123n)`,
      "/Users/user/project/src/tsconfig.json": /* json */ `
        {
        "extends": ".."
      }
      `,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
        "compilerOptions": {
          "target": "ES6"
        }
      }
      `,
    },
    outdir: "/Users/user/project/out",
    /* TODO FIX expectedScanLog: `Users/user/project/src/main.ts: ERROR: Big integer literals are not available in the configured target environment ("ES6")
  Users/user/project/tsconfig.json: NOTE: The target environment was set to "ES6" here:
  `, */
  });
  itBundled("tsconfig/ExtendsDotWithSlash", {
    // GENERATED
    files: {
      "/Users/user/project/src/main.ts": `console.log(123n)`,
      "/Users/user/project/src/foo.json": /* json */ `
        {
        "extends": "./"
      }
      `,
      "/Users/user/project/src/tsconfig.json": /* json */ `
        {
        "compilerOptions": {
          "target": "ES6"
        }
      }
      `,
    },
    outdir: "/Users/user/project/out",
    format: "esm",
    /* TODO FIX expectedScanLog: `Users/user/project/src/foo.json: WARNING: Cannot find base config file "./"
  `, */
  });
  itBundled("tsconfig/ExtendsDotDotWithSlash", {
    // GENERATED
    files: {
      "/Users/user/project/src/main.ts": `console.log(123n)`,
      "/Users/user/project/src/tsconfig.json": /* json */ `
        {
        "extends": "../"
      }
      `,
      "/Users/user/project/tsconfig.json": /* json */ `
        {
        "compilerOptions": {
          "target": "ES6"
        }
      }
      `,
    },
    outdir: "/Users/user/project/out",
    /* TODO FIX expectedScanLog: `Users/user/project/src/tsconfig.json: WARNING: Cannot find base config file "../"
  `, */
  });
  itBundled("tsconfig/ImportsNotUsedAsValuesPreserve", {
    // GENERATED
    files: {
      "/Users/user/project/src/entry.ts": /* ts */ `
        import {x, y} from "./foo"
        import z from "./foo"
        import * as ns from "./foo"
        console.log(1 as x, 2 as z, 3 as ns.y)
      `,
      "/Users/user/project/src/tsconfig.json": /* json */ `
        {
        "compilerOptions": {
          "importsNotUsedAsValues": "preserve"
        }
      }
      `,
    },
    format: "esm",
    outfile: "/Users/user/project/out.js",
    mode: "convertformat",
  });
  itBundled("tsconfig/PreserveValueImports", {
    // GENERATED
    files: {
      "/Users/user/project/src/entry.ts": /* ts */ `
        import {} from "a"
        import {b1} from "b"
        import {c1, type c2} from "c"
        import {d1, d2, type d3} from "d"
        import {type e1, type e2} from "e"
        import f1, {} from "f"
        import g1, {g2} from "g"
        import h1, {type h2} from "h"
        import * as i1 from "i"
        import "j"
      `,
      "/Users/user/project/src/tsconfig.json": /* json */ `
        {
        "compilerOptions": {
          "preserveValueImports": true
        }
      }
      `,
    },
    format: "esm",
    outfile: "/Users/user/project/out.js",
    mode: "convertformat",
  });
  itBundled("tsconfig/PreserveValueImportsAndImportsNotUsedAsValuesPreserve", {
    // GENERATED
    files: {
      "/Users/user/project/src/entry.ts": /* ts */ `
        import {} from "a"
        import {b1} from "b"
        import {c1, type c2} from "c"
        import {d1, d2, type d3} from "d"
        import {type e1, type e2} from "e"
        import f1, {} from "f"
        import g1, {g2} from "g"
        import h1, {type h2} from "h"
        import * as i1 from "i"
        import "j"
      `,
      "/Users/user/project/src/tsconfig.json": /* json */ `
        {
        "compilerOptions": {
          "importsNotUsedAsValues": "preserve",
          "preserveValueImports": true
        }
      }
      `,
    },
    format: "esm",
    outfile: "/Users/user/project/out.js",
    mode: "convertformat",
  });
});

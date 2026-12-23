import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, normalizeBunSnapshot, tempDir } from "harness";
import { BundlerTestInput, itBundled } from "./expectBundled";

const helpers = {
  "/node_modules/bun-test-helpers/index.js": /* js */ `
    export function print(arg) {
      const replacer = (_, val) => {
        if(typeof val === "function") {
          if(val.name) return 'Function:' + val.name;
          return val.toString();
        }
        if(typeof val === "symbol") return val.toString();
        if(val === undefined) return "undefined";
        if(val === null) return "null";
        return val;
      }
      const stringified = JSON.stringify(arg, replacer);
      if(!process.env.IS_TEST_RUNNER) {
        console.log(arg);
      }
      console.log(stringified);
    }
  `,
  "/node_modules/react/jsx-dev-runtime.js": /* js */ `
    const $$typeof = Symbol.for("jsxdev");
    export function jsxDEV(type, props, key, source, self) {
      return {
        $$typeof, type, props, key, source, self
      } 
    }
    export const Fragment = Symbol.for("jsxdev.fragment");
  `,
  "/node_modules/react/jsx-runtime.js": /* js */ `
    const $$typeof = Symbol.for("jsx");
    export function jsx(type, props, key) {
      return {
        $$typeof, type, props, key
      } 
    }
    export const Fragment = Symbol.for("jsx.fragment");
  `,
  "/node_modules/custom-jsx-dev/index.js": /* js */ `
    export function jsxDEV(type, props, key, source, self) {
      return ['custom-jsx-dev', type, props, key, source, self]
    }
    export const Fragment = "CustomFragment"
  `,
  "/node_modules/custom-jsx/index.js": /* js */ `
    export function jsx(a, b, c) {
      return ['custom-jsx', a, b, c]
    }
    export const Fragment = "CustomFragment"
  `,
  "/node_modules/custom-classic/index.js": /* js */ `
    export function createElement(type, props, ...children) {
      return ['custom-classic', type, props, children]
    }
    export const Fragment = "CustomFragment"
    export const something = "something"
  `,
  "/node_modules/custom-automatic/jsx-runtime.js": /* js */ `
    const $$typeof = Symbol.for("custom_jsx");
    export function jsx(type, props, key) {
      return {
        $$typeof, type, props, key
      } 
    }
    export const Fragment = Symbol.for("custom.fragment");
  `,
  "/node_modules/custom-automatic/jsx-dev-runtime.js": /* js */ `
    const $$typeof = Symbol.for("custom_jsxdev");
    export function jsxDEV(type, props, key, source, self) {
      return {
        $$typeof, type, props, key, source, self
      } 
    }
    export const Fragment = Symbol.for("custom_dev.fragment");
  `,
  "/node_modules/custom-automatic/index.js": /* js */ `
    export const Fragment = "FAILED"
  `,
  "/node_modules/react/index.js": /* js */ `
    export function createElement(type, props, ...children) {
      return ['react', type, props, children]
    }
    export const Fragment = Symbol.for("react.fragment")

    export const fn = () => {
      throw new Error('test failed')
    }
    export const something = 'test failed';
  `,
  "/node_modules/custom-renamed/index.js": /* js */ `
    export function fn(type, props, ...children) {
      return ['custom-renamed', type, props, children]
    }
    export const Fragment = "CustomFragment"
    export const something = "something"
  `,
  "/node_modules/preact/index.js": /* js */ `
    export function h(type, props, ...children) {
      return ['preact', type, props, children]
    }
    export const Fragment = "PreactFragment"
  `,
};

function itBundledDevAndProd(
  id: string,
  opts: BundlerTestInput & {
    devStdout?: string;
    prodStdout?: string;
    devTodo?: boolean;
    prodTodo?: boolean;
  },
) {
  const { devStdout, prodStdout, devTodo, prodTodo, ...rest } = opts;
  itBundled(id + "Dev", {
    ...rest,
    todo: rest.todo || devTodo,
    development: true,
    env: {
      NODE_ENV: "development",
    },
    run: devStdout
      ? {
          ...(rest.run === true ? {} : rest.run),
          stdout: devStdout,
        }
      : rest.run,
  });
  itBundled(id + "Prod", {
    ...rest,
    todo: rest.todo || prodTodo,
    env: {
      NODE_ENV: "production",
    },
    run: prodStdout
      ? {
          ...(rest.run === true ? {} : rest.run),
          stdout: prodStdout,
        }
      : rest.run,
  });
}

describe("bundler", () => {
  itBundledDevAndProd("jsx/Automatic", {
    files: {
      "index.jsx": /* js*/ `
        import { print } from 'bun-test-helpers'
        const Component = 'hello'
        print(<div>Hello World</div>)
        print(<div className="container"><Component prop={2}><h1 onClick={() => 1}>hello</h1></Component></div>)
      `,
      ...helpers,
    },
    target: "bun",
    devStdout: `
      {"$$typeof":"Symbol(jsxdev)","type":"div","props":{"children":"Hello World"},"key":"undefined","source":false,"self":"undefined"}
      {"$$typeof":"Symbol(jsxdev)","type":"div","props":{"className":"container","children":{"$$typeof":"Symbol(jsxdev)","type":"hello","props":{"prop":2,"children":{"$$typeof":"Symbol(jsxdev)","type":"h1","props":{"onClick":"Function:onClick","children":"hello"},"key":"undefined","source":false,"self":"undefined"}},"key":"undefined","source":false,"self":"undefined"}},"key":"undefined","source":false,"self":"undefined"}
    `,
    prodStdout: `
      {"$$typeof":"Symbol(jsx)","type":"div","props":{"children":"Hello World"},"key":"undefined"}
      {"$$typeof":"Symbol(jsx)","type":"div","props":{"className":"container","children":{"$$typeof":"Symbol(jsx)","type":"hello","props":{"prop":2,"children":{"$$typeof":"Symbol(jsx)","type":"h1","props":{"onClick":"Function:onClick","children":"hello"},"key":"undefined"}},"key":"undefined"}},"key":"undefined"}
    `,
  });
  // bun does not do the production transform for fragments as good as it could be right now.
  itBundledDevAndProd("jsx/AutomaticFragment", {
    todo: true,
    files: {
      "index.jsx": /* js*/ `
        import { print } from 'bun-test-helpers'
        const Component = 'hello'
        print(<div>Hello World</div>)
        print(<div className="container"><Component prop={2}><h1 onClick={() => 1}>hello</h1></Component></div>)
        print(<>Fragment</>)
      `,
      ...helpers,
    },
    target: "bun",
    devStdout: `
      {"$$typeof":"Symbol(jsxdev)","type":"Symbol(jsxdev.fragment)","props":{"children":"Fragment"},"key":"undefined","source":false,"self":"undefined"}
    `,
    prodStdout: `
      {"$$typeof":"Symbol(jsx)","type":"Symbol("jsx.fragment")","key":"null","ref":"null","props":{"children":"Fragment"},"_owner":"null"}
    `,
  });
  // A used `Fragment` import must not be reported as a duplicate of the
  // auto-imported JSX `Fragment` helper that shares its name at module scope.
  itBundledDevAndProd("jsx/AutomaticFragmentNamedImport", {
    files: {
      "/index.tsx": /* tsx */ `
        import { print } from 'bun-test-helpers'
        import { Fragment } from 'react'
        const F = Fragment
        const el = <>hi</>
        print([typeof F, typeof el])
      `,
      ...helpers,
    },
    target: "bun",
    devStdout: `["symbol","object"]`,
    prodStdout: `["symbol","object"]`,
  });
  // A user's local `jsx` / `jsxDEV` / `Fragment` binding in the scope
  // containing the first JSX element must not capture the automatic JSX
  // runtime import.
  itBundledDevAndProd("jsx/AutomaticLocalShadow", {
    files: {
      "/index.tsx": /* tsx */ `
        import { print } from 'bun-test-helpers'
        function f() {
          let jsx: any
          let jsxDEV: any
          let Fragment: any
          const el = <><div /></>
          return [el, jsx, jsxDEV, Fragment]
        }
        const [el, a, b, c] = f()
        print([el, a, b, c])
      `,
      ...helpers,
    },
    target: "bun",
    devStdout: `
      [{"$$typeof":"Symbol(jsxdev)","type":"Symbol(jsxdev.fragment)","props":{"children":{"$$typeof":"Symbol(jsxdev)","type":"div","props":{},"key":"undefined","source":false,"self":"undefined"}},"key":"undefined","source":false,"self":"undefined"},"undefined","undefined","undefined"]
    `,
    prodStdout: `
      [{"$$typeof":"Symbol(jsx)","type":"Symbol(jsx.fragment)","props":{"children":{"$$typeof":"Symbol(jsx)","type":"div","props":{},"key":"undefined"}},"key":"undefined"},"undefined","undefined","undefined"]
    `,
  });
  // Same as above but with `--minify-identifiers`. Covers jsx / jsxs /
  // Fragment / createElement (prod) and jsxDEV / Fragment (dev).
  // The property under test is that the minified names assigned to the
  // auto-imported runtime helpers and the user's local `let` bindings are
  // pairwise distinct; literal minified slot names are not pinned.
  function expectMinifiedRuntimeImportsNotShadowed(out: string, runtimeKinds: string[]) {
    const importClauses = [...out.matchAll(/^import \{([^}]+)\} from /gm)].map(m => m[1]).join(",");
    const importAliases: Record<string, string> = {};
    for (const [, orig, alias] of importClauses.matchAll(/\b(\w+) as (\w+)\b/g)) {
      importAliases[orig] = alias;
    }
    const locals = [...out.matchAll(/\blet (\w+);/g)].map(m => m[1]);
    expect(Object.keys(importAliases).sort()).toEqual([...runtimeKinds].sort());
    expect(locals).toHaveLength(runtimeKinds.length);
    for (const kind of runtimeKinds) {
      expect({ kind, alias: importAliases[kind], locals }).toEqual({
        kind,
        alias: expect.not.stringMatching(new RegExp(`^(${locals.join("|")})$`)),
        locals,
      });
    }
  }
  itBundled("jsx/AutomaticLocalShadowMinifyIdentifiersProd", {
    files: {
      "/index.tsx": /* tsx */ `
        export function f() {
          let jsx: any
          let jsxs: any
          let Fragment: any
          let createElement: any
          const props = {}
          const els = [<div />, <div><a/><b/></div>, <><div /></>, <div {...props} key="k" />]
          return [els, jsx, jsxs, Fragment, createElement]
        }
      `,
    },
    external: ["react", "react/*"],
    minifyIdentifiers: true,
    env: {
      NODE_ENV: "production",
    },
    bundleWarnings: {
      "/index.tsx": ['"key" prop after a {...spread} is deprecated in JSX. Falling back to classic runtime.'],
    },
    onAfterBundle(api) {
      expectMinifiedRuntimeImportsNotShadowed(api.readFile("out.js"), ["jsx", "jsxs", "Fragment", "createElement"]);
    },
  });
  itBundled("jsx/AutomaticLocalShadowMinifyIdentifiersDev", {
    files: {
      "/index.tsx": /* tsx */ `
        export function f() {
          let jsxDEV: any
          let Fragment: any
          const els = [<div />, <><div /></>]
          return [els, jsxDEV, Fragment]
        }
      `,
    },
    external: ["react", "react/*"],
    minifyIdentifiers: true,
    development: true,
    env: {
      NODE_ENV: "development",
    },
    onAfterBundle(api) {
      expectMinifiedRuntimeImportsNotShadowed(api.readFile("out.js"), ["jsxDEV", "Fragment"]);
    },
  });
  itBundledDevAndProd("jsx/LastKeyWins", {
    files: {
      "/index.jsx": /* js */ `
        const { key, props } = <a key="first" b key="last" />;
        console.log(key, JSON.stringify(props));
      `,
      ...helpers,
    },
    bundleWarnings: { "/index.jsx": [`Duplicate "key" attribute in JSX element`] },
    run: { stdout: `last {"b":true}` },
  });
  itBundled("jsx/WarnsAboutTyposOutsideNodeModules", {
    backend: "cli",
    files: {
      "/index.tsx": `import "pkg"; console.log(<a>></a>, <a>{1}}</a>, <a b=">" b="}">&gt;{">"}</a>);`,
      "/node_modules/pkg/index.jsx": `console.log(<a c c>></a>);`,
    },
    external: ["react"],
    bundleWarnings: {
      "/index.tsx": [
        `The character ">" is not valid inside a JSX element. Did you mean to escape it as "{'>'}"?`,
        `The character "}" is not valid inside a JSX element. Did you mean to escape it as "{'}'}"?`,
        `Duplicate "b" attribute in JSX element`,
      ],
    },
  });
  test.concurrent.each([
    ["attributes", `<a ${Buffer.alloc(1000, "b ")}/>`],
    ["elements", `<a>${Buffer.alloc(4000, "<b c c/>")}</a>`],
    ["texts", `<a>${Buffer.alloc(2500, "<b/>>")}</a>`],
  ])("a file warns about typos in at most 100 %s", async (_, code) => {
    using dir = tempDir("jsx-many-warnings", { "index.jsx": code });
    const { logs } = await Bun.build({ entrypoints: [`${dir}/index.jsx`], external: ["react"] });
    expect(logs.length).toBe(100);
  });
  itBundled("jsx/DevSelfBeforeSuper", {
    development: true,
    files: {
      "/index.jsx": /* js */ `
        class Base {
          constructor(...args) { console.log(...args, <base />) }
        }
        class Derived extends Base {
          field = <field />;
          constructor(parameter = <parameter />) {
            super(parameter, <argument />, (() => <arrow />)(), function () { return <fn /> }.call([]));
          }
          method() { console.log(this.field, <method />) }
        }
        new Derived().method();
      `,
      "/node_modules/react/jsx-dev-runtime.js": /* js */ `
        export const jsxDEV = (tag, props, key, isStatic, source, self) => tag + ":" + self?.constructor.name;
      `,
    },
    run: {
      stdout: `
        parameter:undefined argument:undefined arrow:undefined fn:Array base:Derived
        field:Derived method:Derived
      `,
    },
  });
  test.concurrent("bun run: the automatic runtime in a CommonJS module", async () => {
    using dir = tempDir("jsx-commonjs", {
      "index.js": `console.log(...require("./element.jsx"));`,
      "element.jsx": `
        "use strict";
        module.exports = [<a />, <></>, <b {...{}} key="k" />, (function () { return this })()];
      `,
      "node_modules/react/index.js": `exports.createElement = tag => "createElement:" + tag;`,
      "node_modules/react/jsx-dev-runtime.js": `export const Fragment = "F", jsxDEV = tag => "jsxDEV:" + tag;`,
    });
    await using proc = Bun.spawn({ cmd: [bunExe(), "index.js"], env: bunEnv, cwd: String(dir) });
    expect(await proc.stdout.text()).toBe("jsxDEV:a jsxDEV:F createElement:b undefined\n");
    expect(await proc.exited).toBe(0);
  });
  itBundledDevAndProd("jsx/ImportSource", {
    prodTodo: true,
    files: {
      "/index.jsx": /* js*/ `
        import { print } from 'bun-test-helpers'
        print([<div props={123}>Hello World</div>, <>Fragment</>])
      `,
      ...helpers,
    },
    target: "bun",
    jsx: {
      importSource: "custom-automatic",
    },
    devStdout: `
      [{"$$typeof":"Symbol(custom_jsxdev)","type":"div","props":{"props":123,"children":"Hello World"},"key":"undefined","source":false,"self":"undefined"},{"$$typeof":"Symbol(custom_jsxdev)","type":"Symbol(custom_dev.fragment)","props":{"children":"Fragment"},"key":"undefined","source":false,"self":"undefined"}]
    `,
    prodStdout: `
      [{"$$typeof":"Symbol(custom_jsx)","type":"div","props":{"props":123,"children":"Hello World"},"key":"undefined"},{"$$typeof":"Symbol(custom_jsx)","type":"Symbol(custom_dev.fragment)","props":{"children":"Fragment"},"key":"undefined"}]
    `,
  });
  itBundledDevAndProd("jsx/Classic", {
    files: {
      "/index.jsx": /* js*/ `
        import { print } from 'bun-test-helpers'
        // not react to catch if bun auto imports or uses the global
        import * as React from 'custom-classic'
        print([<div props={123}>Hello World</div>, <>Fragment</>])
      `,
      ...helpers,
    },
    target: "bun",
    jsx: {
      runtime: "classic",
      importSource: "ignore-me",
    },
    run: {
      stdout: `
        [["custom-classic","div",{"props":123},["Hello World"]],["custom-classic","CustomFragment","null",["Fragment"]]]
      `,
    },
  });
  itBundledDevAndProd("jsx/ClassicPragma", {
    files: {
      "/index.jsx": /* js*/ `
        // @jsx fn
        // @jsxFrag something
        import { print } from 'bun-test-helpers'
        import { fn, something } from 'custom-renamed'
        print([<div props={123}>Hello World</div>, <>Fragment</>])
      `,
      ...helpers,
    },
    target: "bun",
    jsx: {
      runtime: "classic",
      importSource: "ignore-me",
    },
    run: {
      stdout: `
        [["custom-renamed","div",{"props":123},["Hello World"]],["custom-renamed","something","null",["Fragment"]]]
      `,
    },
  });
  itBundled("jsx/PragmaAtEndOfLineInBlockComment", {
    development: true,
    files: {
      "/index.js": `import "./classic.jsx"; import "./automatic.jsx";`,
      "/classic.jsx": /* js */ `
        /**
         * @jsxRuntime classic
         * @jsx h
         * @jsxFrag F
         */
        import { fn as h, Fragment as F } from "custom-renamed";
        console.log(JSON.stringify(<></>));
      `,
      "/automatic.jsx": "/**\r\n * @jsxImportSource custom-automatic\r\n */ console.log((<a />).$$typeof);",
      ...helpers,
    },
    run: { stdout: `["custom-renamed","CustomFragment",null,[]]\nSymbol(custom_jsxdev)` },
  });
  itBundledDevAndProd("jsx/PragmaMultiple", {
    todo: true,
    files: {
      "/index.jsx": /* js*/ `
        import './classic.jsx'
        import './classic-renamed.jsx'
        import './automatic.jsx'
        import './automatic-source2.jsx'
      `,
      "/classic.jsx": /* js*/ `
        /* @jsxRuntime classic */
        import { print } from 'bun-test-helpers'
        // not react to catch if bun auto imports or uses the global
        import * as React from 'custom-classic'
        print(['classic.jsx',<div props={123}>Hello World</div>, <>Fragment</>])
      `,
      "/classic-renamed.jsx": /* js*/ `
        /* @jsxRuntime classic */
        // @jsx fn
        // @jsxFrag something
        import { print } from 'bun-test-helpers'
        import { fn, something } from 'custom-renamed'
        print(['classic-renamed.jsx',<div props={123}>Hello World</div>, <>Fragment</>])
      `,
      "/automatic.jsx": /* js*/ `
        import { print } from 'bun-test-helpers'
        print(['automatic.jsx',<div props={123}>Hello World</div>, process.env.NODE_ENV === 'production' ? '' : <>Fragment</>])
      `,
      "/automatic-source2.jsx": /* js*/ `
        // @jsxImportSource custom-automatic
        import { print } from 'bun-test-helpers'
        print(['automatic-source2.jsx',<div props={123}>Hello World</div>, <>Fragment</>])
      `,
      ...helpers,
    },
    target: "bun",
    devStdout: `
      ["classic.jsx",["custom-classic","div",{"props":123},["Hello World"]],["custom-classic","CustomFragment","null",["Fragment"]]]
      ["classic-renamed.jsx",["custom-renamed","div",{"props":123},["Hello World"]],["custom-renamed","something","null",["Fragment"]]]
      ["automatic.jsx",{"$$typeof":"Symbol(jsxdev)","type":"div","props":{"props":123,"children":"Hello World"},"key":"undefined","source":false,"self":"undefined"},{"$$typeof":"Symbol(jsxdev)","type":"Symbol(jsxdev.fragment)","props":{"children":"Fragment"},"key":"undefined","source":false,"self":"undefined"}]
      ["automatic-source2.jsx",{"$$typeof":"Symbol(custom_jsxdev)","type":"div","props":{"props":123,"children":"Hello World"},"key":"undefined","source":false,"self":"undefined"},{"$$typeof":"Symbol(custom_jsxdev)","type":"Symbol(custom_dev.fragment)","props":{"children":"Fragment"},"key":"undefined","source":false,"self":"undefined"}]
    `,
    prodStdout: `
      ["classic.jsx",["custom-classic","div",{"props":123},["Hello World"]],["custom-classic","CustomFragment","null",["Fragment"]]]
      ["classic-renamed.jsx",["custom-renamed","div",{"props":123},["Hello World"]],["custom-renamed","something","null",["Fragment"]]]
      ["automatic.jsx",{"$$typeof":"Symbol(react.element)","type":"div","key":"null","ref":"null","props":{"props":123,"children":"Hello World"},"_owner":"null"},""]
      ["automatic-source2.jsx",{"$$typeof":"Symbol(custom_jsx)","type":"div","props":{"props":123,"children":"Hello World"},"key":"undefined"},{"$$typeof":"Symbol(custom_jsx)","type":"Symbol(custom.fragment)","props":{"children":"Fragment"},"key":"undefined"}]
    `,
  });
  itBundledDevAndProd("jsx/Factory", {
    files: {
      "/index.jsx": /* js*/ `
        const h = () => 'hello'
        const Fragment = 123;

        import * as React from "react";
        import { print } from 'bun-test-helpers'
        print([<div props={123}>Hello World</div>, <>Fragment</>])
      `,
      ...helpers,
    },
    target: "bun",
    jsx: {
      runtime: "classic",
      factory: "h",
    },
    run: {
      stdout: `
        [\"hello\",\"hello\"]
      `,
    },
  });
  itBundledDevAndProd("jsx/FactoryImport", {
    files: {
      "/index.jsx": /* js*/ `
      import { h, fragment } from './jsx.ts';
      const Fragment = 123;
      
      import { print } from 'bun-test-helpers'
      print([<div props={123}>Hello World</div>, <>Fragment</>])
      `,
      "/jsx.ts": /* ts */ `
        export const h = () => 'hello factory';
        export const fragment = () => 'hello fragment';
      `,
      ...helpers,
    },
    target: "bun",
    jsx: {
      runtime: "classic",
      factory: "h",
      fragment: "fragment",
    },
    run: {
      stdout: `
        [\"hello factory\",\"hello factory\"]
      `,
    },
    onAfterBundle(api) {
      expect(api.readFile("out.js")).toContain("h(fragment");
    },
  });
  itBundledDevAndProd("jsx/FactoryImportExplicitReactDefault", {
    files: {
      "/index.jsx": /* js*/ `
      import { print } from 'bun-test-helpers'
      import * as React from 'react';
      print([<div props={123}>Hello World</div>, <>Fragment</>])
      `,
      ...helpers,
    },
    target: "bun",
    jsx: {
      runtime: "classic",
      factory: "React.createElement",
      fragment: "React.Fragment",
    },
    onAfterBundle(api) {
      expect(api.readFile("out.js")).toContain(" createElement");
      expect(api.readFile("out.js")).toContain("(Fragment");
    },
  });
  itBundledDevAndProd("jsx/FactoryImportExplicitReactDefaultExternal", {
    files: {
      "/index.jsx": /* js*/ `
      import { print } from 'bun-test-helpers'
      import * as React from 'react';
      print([<div props={123}>Hello World</div>, <>Fragment</>])
      `,
      ...helpers,
    },
    target: "bun",
    jsx: {
      runtime: "classic",
      factory: "React.createElement",
      fragment: "React.Fragment",
    },
    external: ["react"],
    onAfterBundle(api) {
      const file = api.readFile("out.js");
      expect(file).toContain("React.createElement");
      expect(file).toContain("React.Fragment");
      expect(file).toContain('import * as React from "react"');
    },
  });
  itBundled("jsx/ReactCompilerAfterDefineInOptionalChain", {
    files: { "/index.jsx": `export const C = p => <a b={process.env?.B.trim()[0].length} c={p.c} />;` },
    define: { "process.env.B": '"b"' },
    external: ["react"],
    reactCompiler: true,
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("react/compiler-runtime");
      api.expectFile("/out.js").toContain('"b".trim()');
    },
  });

  describe("preserve", () => {
    const written = [
      `<a b c={true} d="&quot;\\" e='🙂\n f' g-h:i={(j, k)} key {...l} />`,
      `<A.b.c>  &amp;é {x}\n  {}{...y}<></>\n</A.b.c>`,
      `<Π\n  a="b"\n  {...c}\n>d</Π>`,
      `(<a />).props`,
    ]
      .map(code => `use(${code});\n`)
      .join("");
    itBundled("jsx/PreservePrintsWhatIsWritten", {
      files: {
        "/index.tsx": Buffer.from(`import React from "react"; import T from "t"; let x: T;\n${written}`),
        "/tsconfig.json": `{ "compilerOptions": { "jsx": "react-jsx" } }`,
      },
      bundling: false,
      jsx: { runtime: "preserve" },
      onAfterBundle(api) {
        api.expectFile("/out.js").toBe(`import React from "react";\nlet x;\n${written}`);
      },
    });

    for (const [backend, minify, splitting] of [
      ["api", false, false],
      ["api", false, true],
      ["cli", true, false],
      ["cli", true, true],
    ] as const) {
      itBundled(`jsx/PreserveTagsKeepTheirMeaning-${backend}${splitting ? "-splitting" : ""}`, {
        backend,
        files: {
          "/index.tsx": /* tsx */ `
            import { lower as Upper, Kind, Short } from "./esm";
            import * as ns from "./esm";
            import { fromCommonJS as Required } from "./cjs.cjs";
            enum Local { A = "Local" }
            function inlined(props) {
              const Inlined = "Inlined";
              return <Inlined {props["a b"]} c-={1 < <d />} e />;
            }
            function hoisted() {
              { var Hoisted = String("Hoisted"); return <Hoisted /> }
            }
            console.log(<Upper />, <ns.other />, <Kind.A />, <Short />, <Required />, <Local.A />, <Defined />);
            console.log(hoisted(), inlined({ "a b": 1 }));
          `,
          "/other.ts": `export * from "./esm";`,
          "/esm.ts": /* ts */ `
            export const Short = "Sh";
            export const lower = String("Lower"), other = String("Other");
            export enum Kind { A = "Kind" }
            globalThis.defined = "Defined";
          `,
          "/cjs.cjs": `module.exports = { fromCommonJS: "Required" };`,
          "/node_modules/react/jsx-dev-runtime.js": `exports.jsxDEV = (tag, props) => [tag, ...Object.keys(props)].join();`,
        },
        entryPoints: ["/index.tsx", "/other.ts"],
        outdir: "/out",
        target: "bun",
        define: { Defined: "defined" },
        development: true,
        jsx: { runtime: "preserve" },
        splitting,
        minifySyntax: minify,
        minifyWhitespace: minify,
        minifyIdentifiers: minify,
        onAfterBundle(api) {
          api.expectFile("/out/index.js").not.toContain("jsxDEV");
        },
        run: { file: "/out/index.js", stdout: "Lower Other Kind Sh Required Local Defined\nHoisted Inlined,a b,c-,e" },
      });
    }

    // A tag with a lowercase name is an HTML element
    itBundled("jsx/PreserveTagOfComponentInCase", {
      files: {
        "/index.jsx": /* jsx */ `
          export function parameter(Card, kind) {
            switch (kind) { default: function Card() {} return <Card />; }
          }
          export function local(kind) {
            let Card = kind;
            switch (kind) { default: function Card() {} return <Card />; }
          }
        `,
      },
      jsx: { runtime: "preserve" },
      minifyIdentifiers: true,
      onAfterBundle(api) {
        expect(api.readFile("/out.js").match(/<\w/g)).toEqual([
          expect.stringMatching(/[A-Z]/),
          expect.stringMatching(/[A-Z]/),
        ]);
      },
    });

    itBundled("jsx/PreserveInTsconfigStillCompiles", {
      files: { "/index.jsx": `use(<a />);`, "/tsconfig.json": `{ "compilerOptions": { "jsx": "preserve" } }` },
      external: ["react"],
      onAfterBundle(api) {
        api.expectFile("/out.js").toContain(`jsx("a"`);
      },
    });

    test.concurrent.each([
      ["compile", "--compile"],
      ["bytecode", "--bytecode"],
      ["reactCompiler", "--react-compiler"],
    ])("cannot be used with %s", async (option, flag) => {
      expect(() => Bun.build({ entrypoints: ["a.jsx"], jsx: { runtime: "preserve" }, [option]: true })).toThrow(
        `jsx.runtime: 'preserve' cannot be used with ${option}`,
      );
      await using proc = Bun.spawn({
        cmd: [bunExe(), "build", "a.jsx", "--jsx-runtime=preserve", flag],
        env: bunEnv,
        stderr: "pipe",
      });
      expect(await proc.stderr.text()).toBe(`error: --jsx-runtime=preserve cannot be used with ${flag}\n`);
      expect(await proc.exited).toBe(1);
    });
  });

  itBundled("jsx/jsxImportSource pragma works", {
    development: true,
    files: {
      "/index.jsx": /* jsx */ `
      // @jsxImportSource hello
      console.log(<div>Hello World</div>);
      `,
      "/node_modules/hello/jsx-dev-runtime.js": /* js */ `
        export function jsxDEV(type, props, key) {
          return {
            $$typeof: Symbol("hello_jsxDEV"), type, props, key
          }
        }
      `,
    },
    outdir: "/out",
    target: "browser",
    run: {
      stdout: `{\n  $$typeof: Symbol(hello_jsxDEV),\n  type: \"div\",\n  props: {\n    children: \"Hello World\",\n  },\n  key: undefined,\n}`,
    },
  });

  // The automatic runtime passes a lone spread object directly as props.
  {
    const config = { a: 1, nested: { list: [2, "three", { four: null }] } };
    const withChild = { ...config, children: "kid" };
    itBundled("jsx/SpreadOfObjectDefineKeepsOtherUses", {
      files: {
        "/index.jsx": /* jsx */ `
          import { inOtherFile } from "./other.jsx";
          const before = CONFIG;
          const spread = <div {...CONFIG} />;
          const child = <div {...CONFIG}>kid</div>;
          console.log(JSON.stringify([before, spread.props, child.props, CONFIG, inOtherFile]));
        `,
        "/other.jsx": /* jsx */ `
          const child = <a {...CONFIG}>kid</a>;
          export const inOtherFile = [child.props, CONFIG];
        `,
        ...helpers,
      },
      target: "bun",
      define: { CONFIG: JSON.stringify(config) },
      run: { stdout: JSON.stringify([config, config, withChild, config, [withChild, config]]) },
    });
  }

  // The classic transform reads the first member of the factory and fragment
  // member lists. A factory or fragment option whose text has no identifier
  // in it ("." or "..") must keep the list that was configured before it,
  // instead of reaching the parser as an empty list (which crashed it with
  // "index out of bounds: the len is 0 but the index is 0").
  describe("factoryMemberList", () => {
    // Defines the default factory and fragment (React.createElement and
    // React.Fragment), so the output shows which factory the transform used.
    const defaultFactoryPrelude = /* js */ `
      const React = {
        createElement: (tag, props) => ["default factory", tag, props],
        Fragment: "default fragment",
      };
    `;
    const defaultFactoryStdout = `[["default factory","a",null],["default factory","default fragment",null]]`;

    itBundled("jsx/TsconfigFactoryWithoutIdentifierKeepsDefault", {
      files: {
        "/index.tsx": /* tsx */ `
          ${defaultFactoryPrelude}
          console.log(JSON.stringify([<a></a>, <></>]));
        `,
        "/tsconfig.json": /* json */ `{
          "compilerOptions": {
            "jsx": "react",
            "jsxFactory": ".",
            "jsxFragmentFactory": ".."
          }
        }`,
      },
      target: "bun",
      bundleWarnings: {
        "/tsconfig.json": ['Invalid JSX member expression: "."', 'Invalid JSX member expression: ".."'],
      },
      run: { stdout: defaultFactoryStdout },
    });

    itBundled("jsx/TsconfigFactoryNotAnIdentifierKeepsDefault", {
      files: {
        "/index.tsx": /* tsx */ `
          ${defaultFactoryPrelude}
          console.log(JSON.stringify([<a></a>, <></>]));
        `,
        "/tsconfig.json": /* json */ `{
          "compilerOptions": {
            "jsx": "react",
            "jsxFactory": "foo-bar",
            "jsxFragmentFactory": ""
          }
        }`,
      },
      target: "bun",
      // An empty string is treated as unset and does not warn.
      bundleWarnings: {
        "/tsconfig.json": ['Invalid JSX member expression: "foo-bar"'],
      },
      run: { stdout: defaultFactoryStdout },
    });

    test("bun run keeps the default factory when tsconfig jsxFactory has no identifier", async () => {
      using dir = tempDir("jsx-factory-without-identifier", {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { jsx: "react", jsxFactory: ".", jsxFragmentFactory: "." },
        }),
        "index.tsx": `
          ${defaultFactoryPrelude}
          console.log(JSON.stringify([<a></a>, <></>]));
        `,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "index.tsx"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stdout).toBe(defaultFactoryStdout + "\n");
      expect(stderr).toContain('Invalid JSX member expression: "."');
      expect(exitCode).toBe(0);
    });

    test("Bun.Transpiler keeps the default factory when tsconfig jsxFactory is empty", async () => {
      const tsconfig = JSON.stringify({
        compilerOptions: { jsx: "react", jsxFactory: "", jsxFragmentFactory: "" },
      });
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const transpiler = new Bun.Transpiler({ loader: "jsx", tsconfig: ${JSON.stringify(tsconfig)} });
           console.log(transpiler.transformSync("export default [<a></a>, <></>];"));`,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stdout).toBe(
        'export default [React.createElement("a", null), React.createElement(React.Fragment, null)];\n\n',
      );
      expect(stderr).toBe("");
      expect(exitCode).toBe(0);
    });

    itBundled("jsx/PragmaFactoryWithoutIdentifierKeepsDefault", {
      files: {
        "/index.jsx": /* jsx */ `
          // @jsx .
          // @jsxFrag ..
          ${defaultFactoryPrelude}
          console.log(JSON.stringify([<a></a>, <></>]));
        `,
      },
      target: "bun",
      jsx: { runtime: "classic" },
      bundleWarnings: {
        "/index.jsx": ['Invalid JSX factory: "."', 'Invalid JSX fragment: ".."'],
      },
      run: { stdout: defaultFactoryStdout },
    });

    // "React" is a prefix of the default "React.createElement" / "React.Fragment".
    // It used to compare equal to the default, which left the default in place.
    const prefixPrelude = /* js */ `
      function React(tag, props) {
        return [tag === React ? "fragment" : tag, props];
      }
    `;
    const prefixStdout = `[["a",null],["fragment",null]]`;

    // "cli" passes the option as --jsx-factory, "api" as Bun.build({ jsx: { factory } }).
    for (const backend of ["cli", "api"] as const) {
      itBundled(`jsx/FactoryPrefixOfDefault-${backend}`, {
        files: {
          "/index.jsx": /* jsx */ `
            ${prefixPrelude}
            console.log(JSON.stringify([<a></a>, <></>]));
          `,
        },
        backend,
        target: "bun",
        jsx: { runtime: "classic", factory: "React", fragment: "React" },
        run: { stdout: prefixStdout },
        onAfterBundle(api) {
          expect(api.readFile("out.js")).toContain("React(React, null)");
        },
      });
    }

    itBundled("jsx/PragmaFactoryPrefixOfDefault", {
      files: {
        "/index.jsx": /* jsx */ `
          // @jsx React
          // @jsxFrag React
          ${prefixPrelude}
          console.log(JSON.stringify([<a></a>, <></>]));
        `,
      },
      target: "bun",
      jsx: { runtime: "classic" },
      run: { stdout: prefixStdout },
      onAfterBundle(api) {
        expect(api.readFile("out.js")).toContain("React(React, null)");
      },
    });
  });

  // Test for jsxSideEffects option - equivalent to esbuild's TestJSXSideEffects
  describe("jsxSideEffects", () => {
    itBundled("jsx/sideEffectsIsTheOnlyFlag", {
      backend: "cli",
      files: {
        "/index.jsx": `<unused />;`,
        "/node_modules/react/jsx-runtime.js": `export const jsx = tag => console.log(tag);`,
      },
      jsx: { sideEffects: true },
      run: { stdout: "unused" },
    });

    itBundled("jsx/sideEffectsKeepsTheRuntimeOfTsconfig", {
      backend: "cli",
      env: { NODE_ENV: undefined },
      files: {
        "/index.jsx": `<unused />;`,
        "/tsconfig.json": `{ "compilerOptions": { "jsx": "react-jsx", "jsxImportSource": "tiny" } }`,
        "/node_modules/tiny/jsx-runtime.js": `export const jsx = tag => console.log(tag);`,
      },
      jsx: { sideEffects: true },
      run: { stdout: "unused" },
    });

    itBundled("jsx/sideEffectsDefault", {
      files: {
        "/index.jsx": /* jsx */ `console.log(<a></a>); console.log(<></>);`,
        ...helpers,
      },
      target: "bun",
      jsx: {
        runtime: "classic",
        factory: "React.createElement",
        fragment: "React.Fragment",
      },
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        // Default behavior: should include /* @__PURE__ */ comments
        expect(file).toContain("/* @__PURE__ */");
        expect(normalizeBunSnapshot(file)).toMatchInlineSnapshot(`
          "// @bun
          // index.jsx
          console.log(/* @__PURE__ */ React.createElement("a", null));
          console.log(/* @__PURE__ */ React.createElement(React.Fragment, null));"
        `);
      },
    });

    itBundled("jsx/sideEffectsTrue", {
      files: {
        "/index.jsx": /* jsx */ `console.log(<a></a>); console.log(<></>);`,
        ...helpers,
      },
      target: "bun",
      jsx: {
        runtime: "classic",
        factory: "React.createElement",
        fragment: "React.Fragment",
        sideEffects: true,
      },
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        // When sideEffects is true: should NOT include /* @__PURE__ */ comments
        expect(file).not.toContain("/* @__PURE__ */");
        expect(file).toContain("React.createElement");
        expect(normalizeBunSnapshot(file)).toMatchInlineSnapshot(`
          "// @bun
          // index.jsx
          console.log(React.createElement("a", null));
          console.log(React.createElement(React.Fragment, null));"
        `);
      },
    });

    // Test automatic JSX runtime with side effects
    itBundled("jsx/sideEffectsDefaultAutomatic", {
      development: true,
      files: {
        "/index.jsx": /* jsx */ `console.log(<a></a>); console.log(<></>);`,
        ...helpers,
      },
      target: "bun",
      jsx: {
        runtime: "automatic",
      },
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        // Default behavior: should include /* @__PURE__ */ comments
        expect(file).toContain("/* @__PURE__ */");
        expect(normalizeBunSnapshot(file)).toMatchInlineSnapshot(`
          "// @bun
          // node_modules/react/jsx-dev-runtime.js
          var $$typeof = Symbol.for("jsxdev");
          function jsxDEV(type, props, key, source, self) {
            return {
              $$typeof,
              type,
              props,
              key,
              source,
              self
            };
          }
          var Fragment = Symbol.for("jsxdev.fragment");

          // index.jsx
          console.log(/* @__PURE__ */ jsxDEV("a", {}, undefined, false, undefined, this));
          console.log(/* @__PURE__ */ jsxDEV(Fragment, {}, undefined, false, undefined, this));"
        `);
      },
    });

    itBundled("jsx/sideEffectsTrueAutomatic", {
      development: true,
      files: {
        "/index.jsx": /* jsx */ `console.log(<a></a>); console.log(<></>);`,
        ...helpers,
      },
      target: "bun",
      jsx: {
        runtime: "automatic",
        sideEffects: true,
      },
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        // When sideEffects is true: should NOT include /* @__PURE__ */ comments
        expect(file).not.toContain("/* @__PURE__ */");
        expect(normalizeBunSnapshot(file)).toMatchInlineSnapshot(`
          "// @bun
          // node_modules/react/jsx-dev-runtime.js
          var $$typeof = Symbol.for("jsxdev");
          function jsxDEV(type, props, key, source, self) {
            return {
              $$typeof,
              type,
              props,
              key,
              source,
              self
            };
          }
          var Fragment = Symbol.for("jsxdev.fragment");

          // index.jsx
          console.log(jsxDEV("a", {}, undefined, false, undefined, this));
          console.log(jsxDEV(Fragment, {}, undefined, false, undefined, this));"
        `);
      },
    });

    // Test JSX production mode (non-development) with side effects
    itBundled("jsx/sideEffectsDefaultProductionClassic", {
      files: {
        "/index.jsx": /* jsx */ `console.log(<a></a>); console.log(<></>);`,
        ...helpers,
      },
      target: "bun",
      jsx: {
        runtime: "classic",
        factory: "React.createElement",
        fragment: "React.Fragment",
      },
      env: {
        NODE_ENV: "production",
      },
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        // Default behavior in production: should include /* @__PURE__ */ comments
        expect(file).toContain("/* @__PURE__ */");
        expect(normalizeBunSnapshot(file)).toMatchInlineSnapshot(`
          "// @bun
          // index.jsx
          console.log(/* @__PURE__ */ React.createElement("a", null));
          console.log(/* @__PURE__ */ React.createElement(React.Fragment, null));"
        `);
      },
    });

    itBundled("jsx/sideEffectsTrueProductionClassic", {
      files: {
        "/index.jsx": /* jsx */ `console.log(<a></a>); console.log(<></>);`,
        ...helpers,
      },
      target: "bun",
      backend: "api",
      jsx: {
        runtime: "classic",
        factory: "React.createElement",
        fragment: "React.Fragment",
        sideEffects: true,
      },
      env: {
        NODE_ENV: "production",
      },
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        // When sideEffects is true in production: should NOT include /* @__PURE__ */ comments
        expect(file).not.toContain("/* @__PURE__ */");
        expect(file).toContain("React.createElement");
        expect(normalizeBunSnapshot(file)).toMatchInlineSnapshot(`
          "// @bun
          // index.jsx
          console.log(React.createElement("a", null));
          console.log(React.createElement(React.Fragment, null));"
        `);
      },
    });

    itBundled("jsx/sideEffectsDefaultProductionAutomatic", {
      files: {
        "/index.jsx": /* jsx */ `console.log(<a></a>); console.log(<></>);`,
        ...helpers,
      },
      target: "bun",
      jsx: {
        runtime: "automatic",
      },
      env: {
        NODE_ENV: "production",
      },
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        // Default behavior in production: should include /* @__PURE__ */ comments
        expect(file).toContain("/* @__PURE__ */");
        expect(normalizeBunSnapshot(file)).toMatchInlineSnapshot(`
          "// @bun
          // node_modules/react/jsx-runtime.js
          var $$typeof = Symbol.for("jsx");
          function jsx(type, props, key) {
            return {
              $$typeof,
              type,
              props,
              key
            };
          }
          var Fragment = Symbol.for("jsx.fragment");

          // index.jsx
          console.log(/* @__PURE__ */ jsx("a", {}));
          console.log(/* @__PURE__ */ jsx(Fragment, {}));"
        `);
      },
    });

    itBundled("jsx/sideEffectsTrueProductionAutomatic", {
      files: {
        "/index.jsx": /* jsx */ `console.log(<a></a>); console.log(<></>);`,
        ...helpers,
      },
      target: "bun",
      backend: "api",
      jsx: {
        runtime: "automatic",
        sideEffects: true,
        development: false,
      },
      env: {
        NODE_ENV: "production",
      },
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        // When sideEffects is true in production: should NOT include /* @__PURE__ */ comments
        expect(file).not.toContain("/* @__PURE__ */");
        expect(normalizeBunSnapshot(file)).toMatchInlineSnapshot(`
          "// @bun
          // node_modules/react/jsx-runtime.js
          var $$typeof = Symbol.for("jsx");
          function jsx(type, props, key) {
            return {
              $$typeof,
              type,
              props,
              key
            };
          }
          var Fragment = Symbol.for("jsx.fragment");

          // index.jsx
          console.log(jsx("a", {}));
          console.log(jsx(Fragment, {}));"
        `);
      },
    });

    // Test tsconfig.json parsing for jsxSideEffects option
    itBundled("jsx/sideEffectsDefaultTsconfig", {
      development: true,
      files: {
        "/index.jsx": /* jsx */ `console.log(<a></a>); console.log(<></>);`,
        "/tsconfig.json": /* json */ `{"compilerOptions": {}}`,
        ...helpers,
      },
      target: "bun",
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        // Default behavior via tsconfig: should include /* @__PURE__ */ comments
        expect(file).toContain("/* @__PURE__ */");
        expect(normalizeBunSnapshot(file)).toMatchInlineSnapshot(`
          "// @bun
          // node_modules/react/jsx-dev-runtime.js
          var $$typeof = Symbol.for("jsxdev");
          function jsxDEV(type, props, key, source, self) {
            return {
              $$typeof,
              type,
              props,
              key,
              source,
              self
            };
          }
          var Fragment = Symbol.for("jsxdev.fragment");

          // index.jsx
          console.log(/* @__PURE__ */ jsxDEV("a", {}, undefined, false, undefined, this));
          console.log(/* @__PURE__ */ jsxDEV(Fragment, {}, undefined, false, undefined, this));"
        `);
      },
    });

    itBundled("jsx/sideEffectsTrueTsconfig", {
      development: true,
      files: {
        "/index.jsx": /* jsx */ `console.log(<a></a>); console.log(<></>);`,
        "/tsconfig.json": /* json */ `{"compilerOptions": {}}`,
        ...helpers,
      },
      jsx: {
        sideEffects: true,
      },
      target: "bun",
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        // When sideEffects is true via tsconfig: should NOT include /* @__PURE__ */ comments
        expect(file).not.toContain("/* @__PURE__ */");
        expect(normalizeBunSnapshot(file)).toMatchInlineSnapshot(`
          "// @bun
          // node_modules/react/jsx-dev-runtime.js
          var $$typeof = Symbol.for("jsxdev");
          function jsxDEV(type, props, key, source, self) {
            return {
              $$typeof,
              type,
              props,
              key,
              source,
              self
            };
          }
          var Fragment = Symbol.for("jsxdev.fragment");

          // index.jsx
          console.log(jsxDEV("a", {}, undefined, false, undefined, this));
          console.log(jsxDEV(Fragment, {}, undefined, false, undefined, this));"
        `);
      },
    });

    itBundled("jsx/sideEffectsTrueTsconfigClassic", {
      files: {
        "/index.jsx": /* jsx */ `console.log(<a></a>); console.log(<></>);`,
        "/tsconfig.json": /* json */ `{"compilerOptions": {"jsx": "react"}}`,
        ...helpers,
      },
      jsx: {
        runtime: "classic",
        factory: "React.createElement",
        fragment: "React.Fragment",
        sideEffects: true,
      },
      target: "bun",
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        // When sideEffects is true via tsconfig with classic jsx: should NOT include /* @__PURE__ */ comments
        expect(file).not.toContain("/* @__PURE__ */");
        expect(file).toContain("React.createElement");
        expect(normalizeBunSnapshot(file)).toMatchInlineSnapshot(`
          "// @bun
          // index.jsx
          console.log(React.createElement("a", null));
          console.log(React.createElement(React.Fragment, null));"
        `);
      },
    });

    itBundled("jsx/sideEffectsTrueTsconfigAutomatic", {
      development: true,
      files: {
        "/index.jsx": /* jsx */ `console.log(<a></a>); console.log(<></>);`,
        "/tsconfig.json": /* json */ `{"compilerOptions": {"jsx": "react-jsx"}}`,
        ...helpers,
      },
      jsx: {
        runtime: "automatic",
        sideEffects: true,
      },
      target: "bun",
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        // When sideEffects is true via tsconfig with automatic jsx: should NOT include /* @__PURE__ */ comments
        expect(file).not.toContain("/* @__PURE__ */");
        expect(normalizeBunSnapshot(file)).toMatchInlineSnapshot(`
          "// @bun
          // node_modules/react/jsx-dev-runtime.js
          var $$typeof = Symbol.for("jsxdev");
          function jsxDEV(type, props, key, source, self) {
            return {
              $$typeof,
              type,
              props,
              key,
              source,
              self
            };
          }
          var Fragment = Symbol.for("jsxdev.fragment");

          // index.jsx
          console.log(jsxDEV("a", {}, undefined, false, undefined, this));
          console.log(jsxDEV(Fragment, {}, undefined, false, undefined, this));"
        `);
      },
    });
  });

  // https://github.com/oven-sh/bun/issues/6858
  // The automatic JSX runtime import is synthesized by the bundler. When every
  // JSX expression in a file is tree-shaken, nothing references the generated
  // `jsx`/`jsxDEV`/`Fragment` bindings and the import itself should disappear
  // instead of being kept "for side effects" and dragging React into the bundle.
  describe("autoImportTreeShaking", () => {
    itBundledDevAndProd("jsx/AutoImportDroppedWhenJsxUnusedExternal", {
      files: {
        "/index.tsx": /* tsx */ `
          const unused = <div>dead</div>;
          export default 'hi';
        `,
      },
      external: ["react", "react/*"],
      jsx: { runtime: "automatic" },
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        expect(file).not.toContain("react/jsx-runtime");
        expect(file).not.toContain("react/jsx-dev-runtime");
        expect(file).not.toContain("jsxDEV");
        expect(file).not.toContain("jsx(");
        expect(file).not.toContain("unused");
      },
    });

    // With jsx.sideEffects: true the lowered calls carry no pure annotation,
    // so even otherwise-unused JSX keeps the call and therefore the import.
    itBundledDevAndProd("jsx/AutoImportKeptWhenJsxSideEffectsTrue", {
      files: {
        "/index.tsx": /* tsx */ `
          const unused = <div>dead</div>;
          export default 'hi';
        `,
      },
      external: ["react", "react/*"],
      jsx: { runtime: "automatic", sideEffects: true },
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        expect(file).toMatch(/from\s*"react\/jsx-(dev-)?runtime"/);
        expect(file).toMatch(/jsx(DEV)?\(/);
      },
    });

    itBundledDevAndProd("jsx/AutoImportKeptWhenJsxUsedExternal", {
      files: {
        "/index.tsx": /* tsx */ `
          const unused = <div>dead</div>;
          export const live = <span>live</span>;
        `,
      },
      external: ["react", "react/*"],
      jsx: { runtime: "automatic" },
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        expect(file).toMatch(/from\s*"react\/jsx-(dev-)?runtime"/);
        expect(file).toContain("live");
        expect(file).not.toContain("unused");
      },
    });

    itBundledDevAndProd("jsx/AutoImportDroppedFragUnusedExternal", {
      files: {
        "/index.tsx": /* tsx */ `
          const unused = <><a/><b/></>;
          export default 1;
        `,
      },
      external: ["react", "react/*"],
      jsx: { runtime: "automatic" },
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        expect(file).not.toContain("react");
        expect(file).not.toContain("Fragment");
        expect(file).not.toContain("unused");
      },
    });

    // CommonJS JSX source with no "sideEffects" field: previously the
    // auto-import forced the whole module into the bundle even though the JSX
    // was dead code.
    itBundled("jsx/AutoImportDroppedWhenJsxUnusedBundledCjs", {
      files: {
        "/index.tsx": /* tsx */ `
          const unused = <div>dead</div>;
          console.log('only-this');
        `,
        "/node_modules/react/package.json": JSON.stringify({
          name: "react",
          exports: {
            "./jsx-runtime": "./jsx-runtime.js",
            "./jsx-dev-runtime": "./jsx-dev-runtime.js",
          },
        }),
        "/node_modules/react/jsx-runtime.js": /* js */ `
          console.log('JSX_RUNTIME_SIDE_EFFECT');
          exports.jsx = function (type, props) { return { type, props }; };
          exports.jsxs = exports.jsx;
          exports.Fragment = 'F';
        `,
        "/node_modules/react/jsx-dev-runtime.js": /* js */ `
          console.log('JSX_RUNTIME_SIDE_EFFECT');
          exports.jsxDEV = function (type, props) { return { type, props }; };
          exports.Fragment = 'F';
        `,
      },
      target: "bun",
      jsx: { runtime: "automatic" },
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        expect(file).not.toContain("JSX_RUNTIME_SIDE_EFFECT");
        expect(file).not.toContain("jsx-runtime");
        expect(file).not.toContain("unused");
      },
      run: { stdout: "only-this" },
    });

    // Same CJS source, but the JSX is actually used: the JSX source must still
    // be bundled and its top-level code must still run.
    itBundled("jsx/AutoImportKeptWhenJsxUsedBundledCjs", {
      files: {
        "/index.tsx": /* tsx */ `
          const el = <div>live</div>;
          console.log(JSON.stringify(el));
        `,
        "/node_modules/react/package.json": JSON.stringify({
          name: "react",
          exports: {
            "./jsx-runtime": "./jsx-runtime.js",
            "./jsx-dev-runtime": "./jsx-dev-runtime.js",
          },
        }),
        "/node_modules/react/jsx-runtime.js": /* js */ `
          console.log('JSX_RUNTIME_SIDE_EFFECT');
          exports.jsx = function (type, props) { return { type: type, props: props }; };
          exports.jsxs = exports.jsx;
          exports.Fragment = 'F';
        `,
        "/node_modules/react/jsx-dev-runtime.js": /* js */ `
          console.log('JSX_RUNTIME_SIDE_EFFECT');
          exports.jsxDEV = function (type, props) { return { type: type, props: props }; };
          exports.Fragment = 'F';
        `,
      },
      target: "bun",
      jsx: { runtime: "automatic" },
      run: {
        stdout: `JSX_RUNTIME_SIDE_EFFECT\n{"type":"div","props":{"children":"live"}}`,
      },
    });

    test.each([`<li {...props} {key} />`, `<li {...props} key={key} />`])("Bun.Transpiler accepts %s", code => {
      const transpiler = new Bun.Transpiler({ loader: "jsx", tsconfig: { compilerOptions: { jsx: "react" } } });
      expect(transpiler.transformSync(`/** @jsxRuntime automatic */ export default ${code}`)).toMatch(
        /\("li", \{\s+\.\.\.props,\s+key\s+\}/,
      );
    });

    // key-after-spread falls back to `createElement` from the bare JSX package,
    // which is a second synthesized JsxImport part. When the only reference is
    // inside a dead function, that import must go too.
    itBundled("jsx/AutoImportDroppedCreateElementDeadFunction", {
      files: {
        "/index.tsx": /* tsx */ `
          function dead() {
            const p = {};
            return <div {...p} key="k" />;
          }
          export default 'hi';
        `,
      },
      external: ["react", "react/*"],
      jsx: { runtime: "automatic" },
      bundleWarnings: {
        "/index.tsx": ['"key" prop after a {...spread} is deprecated in JSX. Falling back to classic runtime.'],
      },
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        expect(file).not.toContain("createElement");
        expect(file).not.toContain('"react"');
        expect(file).not.toContain("react/jsx");
        expect(file).not.toContain("dead");
      },
    });

    // JSX that only appears under a compile-time-false branch is dropped by
    // define-DCE before tree-shaking runs. The synthesized import must follow.
    itBundled("jsx/AutoImportDroppedDefineDeadBranch", {
      development: true,
      files: {
        "/index.tsx": /* tsx */ `
          if (process.env.DEBUG) {
            console.log(<div/>);
          }
          console.log('only-this');
        `,
      },
      external: ["react", "react/*"],
      jsx: { runtime: "automatic" },
      define: { "process.env.DEBUG": "false" },
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        expect(file).not.toContain("react");
        expect(file).not.toContain("jsxDEV");
      },
    });

    // React Compiler can hoist a callback that contains the file's only JSX
    // into a separate top-level function. The original component's part still
    // carries the jsx symbol use that was recorded while visiting the
    // unhoisted body, so the JSX import must remain live.
    itBundled("jsx/AutoImportKeptReactCompilerOutlined", {
      files: {
        "/index.tsx": /* tsx */ `
          import { useMemo } from "react";
          export function Live({items}) {
            const mapped = useMemo(() => items.map(x => <li key={x}>{x}</li>), [items]);
            return mapped;
          }
        `,
      },
      external: ["react", "react/*"],
      jsx: { runtime: "automatic" },
      reactCompiler: true,
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        expect(file).toMatch(/from\s*"react\/jsx-(dev-)?runtime"/);
        expect(file).toMatch(/jsx(DEV)?\(/);
      },
    });

    // Transpile-only output (--no-bundle, same single-file path as the
    // runtime transpiler) never tree-shakes parts, so the synthesized runtime
    // import must survive even when every JSX expression is dead.
    itBundled("jsx/AutoImportKeptWhenNotBundling", {
      files: {
        "/index.tsx": /* tsx */ `
          const unused = <div>dead</div>;
          console.log('only-this');
        `,
      },
      bundling: false,
      jsx: { runtime: "automatic" },
      onAfterBundle(api) {
        const file = api.readFile("out.js");
        expect(file).toMatch(/from\s*"react\/jsx-(dev-)?runtime"/);
        // Transpile-only keeps the hashed import alias, e.g. `jsx_w77yafs4(`.
        expect(file).toMatch(/jsx(DEV)?(_\w+)?\(/);
      },
    });

    // Two entry modules: one where JSX survives, one where it is all dead.
    // The JSX source must be bundled (for the live entry) without leaking an
    // extra import into the dead entry's chunk.
    itBundled("jsx/AutoImportMixedEntries", {
      files: {
        "/live.tsx": /* tsx */ `
          export const el = <div>live</div>;
        `,
        "/dead.tsx": /* tsx */ `
          const unused = <div>dead</div>;
          export default 'dead-entry';
        `,
      },
      entryPoints: ["/live.tsx", "/dead.tsx"],
      external: ["react", "react/*"],
      jsx: { runtime: "automatic" },
      onAfterBundle(api) {
        const live = api.readFile("out/live.js");
        const dead = api.readFile("out/dead.js");
        expect(live).toMatch(/from\s*"react\/jsx-(dev-)?runtime"/);
        expect(dead).not.toContain("react");
        expect(dead).not.toContain("unused");
      },
    });
  });

  describe.concurrent("a hook call in a method, with React Fast Refresh", () => {
    const prelude = /* js */ `
      globalThis.$RefreshSig$ = () => fn => fn;
      globalThis.$RefreshReg$ = () => {};
      function useThing() { return 1; }
    `;
    const signatures = (file: string) =>
      file.match(/(\$RefreshSig\$|createSignatureFunctionForTransform)\(\)/g)?.length ?? 0;

    for (const ext of ["tsx", "jsx"]) {
      itBundled(`jsx/FastRefreshClassStatementMethods.${ext}`, {
        files: {
          [`/index.${ext}`]: /* js */ `
            ${prelude}
            class C {
              constructor() { this.c = useThing(); }
              m() { return useThing(); }
              get g() { return useThing(); }
              set s(v) { this.v = v + useThing(); }
              static t() { return useThing(); }
              #p() { return useThing(); }
              p() { return this.#p(); }
            }
            const c = new C();
            c.s = 1;
            console.log(c.c, c.m(), c.g, c.v, C.t(), c.p());
          `,
        },
        backend: "cli",
        reactFastRefresh: true,
        onAfterBundle(api) {
          expect(signatures(api.readFile("out.js"))).toBe(0);
        },
        run: { stdout: "1 1 1 2 1 1" },
      });

      itBundled(`jsx/FastRefreshClassExpressionMethod.${ext}`, {
        files: {
          [`/index.${ext}`]: /* js */ `
            ${prelude}
            const C = class { m() { return useThing(); } };
            console.log(new C().m());
          `,
        },
        backend: "cli",
        reactFastRefresh: true,
        onAfterBundle(api) {
          expect(signatures(api.readFile("out.js"))).toBe(0);
        },
        run: { stdout: "1" },
      });

      itBundled(`jsx/FastRefreshObjectMethodKeepsSuper.${ext}`, {
        files: {
          [`/index.${ext}`]: /* js */ `
            ${prelude}
            const o = { __proto__: { m() { return 1; } }, m() { return super.m() + useThing(); } };
            console.log(o.m());
          `,
        },
        backend: "cli",
        reactFastRefresh: true,
        onAfterBundle(api) {
          expect(signatures(api.readFile("out.js"))).toBe(0);
        },
        run: { stdout: "2" },
      });
    }

    // Like react-refresh's Babel plugin, so that a component keeps its state when its module runs again.
    itBundled("jsx/FastRefreshRegistersWrappedComponents", {
      files: {
        "/index.tsx": /* js */ `
          import { Other, other } from "./other";
          const memo = (f?: any) => ({ memo: f }), forwardRef = memo, createContext = (_: string) => ({});
          const React = { memo };
          const globals: any = globalThis;
          globals.$RefreshSig$ = () => (t: unknown) => t;
          globals.$RefreshReg$ = () => {};
          function useThing() { return 1; }
          const Memo = memo(function Memo() { return useThing(); });
          const Fwd = forwardRef((props: unknown, ref: unknown) => null);
          const Both = memo(forwardRef((props: unknown, ref: unknown) => null));
          const Dotted = React.memo(() => null);
          const Plain = () => null;
          const Wrapped = memo(Plain);
          const Imported = memo(Other);
          const NotImported = memo(other);
          const Theme = createContext("none");
          const Total = Math.max(1, 2);
          const Nothing = memo();
          const lower = memo(() => null);
          console.log([Memo, Fwd, Both, Dotted, Plain, Wrapped, Imported, NotImported, Theme, Total, Nothing, lower].length);
        `,
        "/other.ts": `export const Other = 1; export const other = 2;`,
      },
      backend: "cli",
      reactFastRefresh: true,
      onAfterBundle(api) {
        const registered = [...api.readFile("out.js").matchAll(/:(\w+)"\);/g)].map(m => m[1]);
        expect(registered).toEqual(["Memo", "Fwd", "Both", "Dotted", "Plain", "Wrapped", "Imported"]);
      },
      run: { stdout: "12" },
    });

    itBundled("jsx/FastRefreshRegistersFoldedConditions", {
      files: {
        "/index.tsx": /* js */ `
          const globals: any = globalThis;
          globals.$RefreshSig$ = () => (t: unknown) => t;
          globals.$RefreshReg$ = () => {};
          function useThing() { return 1; }
          export const Conditional = process.env.NODE_ENV !== "production" ? () => null : () => 1;
          export const Function = true ? function () { return null; } : null;
          export const And = true && (() => null);
          export const Or = false || (() => null);
          export const Nullish = null ?? (() => null);
          export const Hook = true ? () => useThing() : null;
          export const lower = true ? () => null : null;
          export const Value = true ? 1 : null;
          console.log("ok");
        `,
      },
      backend: "cli",
      reactFastRefresh: true,
      onAfterBundle(api) {
        const registered = [...api.readFile("out.js").matchAll(/:(\w+)"\);/g)].map(m => m[1]);
        expect(registered).toEqual(["Conditional", "Function", "And", "Or", "Nullish", "Hook"]);
      },
      run: { stdout: "ok" },
    });

    for (const [value, registers] of [
      ["true ? () => null : Plain", true],
      ["true ? 1 : Plain", false],
      ["memo(() => null)", true],
      ["React.memo(Plain)", true],
      ["memo(forwardRef(() => null))", true],
      ["memo(Other)", true],
      ["createContext('none')", false],
      ["Plain", false],
    ] as const) {
      itBundled(`jsx/FastRefreshDefaultExportOf ${value}`, {
        files: {
          "/index.tsx": /* js */ `
            import { Other } from "./other";
            const memo = (f?: any) => ({ memo: f }), forwardRef = memo, createContext = (_: string) => ({});
            const React = { memo };
            const Plain = () => null;
            console.log([Other, memo, forwardRef, createContext, React, Plain].length);
            export default ${value};
          `,
          "/other.ts": `export const Other = 1;`,
        },
        backend: "cli",
        reactFastRefresh: true,
        onAfterBundle(api) {
          expect(api.readFile("out.js").includes(`:default");`)).toBe(registers);
        },
      });
    }

    // Each component gets its own signature binding, in the scope its `var` is
    // declared in. Two siblings used to share one name under minification.
    itBundled("jsx/FastRefreshSiblingSignaturesAreDistinct", {
      files: {
        "/index.tsx": /* js */ `
          const calls = [];
          let next = 0;
          globalThis.$RefreshSig$ = () => {
            const id = next++;
            return t => (t ? t : calls.push(id));
          };
          globalThis.$RefreshReg$ = () => {};
          function useThing() { return 1; }
          function A() { return useThing(); }
          function B() { return useThing(); }
          function make() {
            function C() { return useThing(); }
            function D() { return useThing(); }
            if (useThing()) { function E() { return useThing(); } return [C, D, E]; }
          }
          const [C, D, E] = make();
          A(); B(); C(); D(); E();
          console.log(JSON.stringify(calls));
        `,
      },
      backend: "cli",
      reactFastRefresh: true,
      minifyIdentifiers: true,
      onAfterBundle(api) {
        expect(signatures(api.readFile("out.js"))).toBe(6);
      },
      run: { stdout: "[2,0,1,3,4,5]" },
    });

    // Like react-refresh's Babel plugin: a function that a declarator names is signed by a statement after
    // the declaration. As the argument of the signature call it would get no name.
    const declarators = [
      ...["Arrow", "Fn", "Let", "Var", "Local", "useCustom", "First", "Second", "Cast", "Async", "WithInner"],
      ...["InBlock", "InIf", "Nested", "NestedVar"],
    ];
    for (const minifySyntax of [false, true]) {
      itBundled(`jsx/FastRefreshDeclaratorKeepsItsName${minifySyntax ? "MinifySyntax" : ""}`, {
        files: {
          "/index.tsx": /* js */ `
            const signed: string[] = [];
            const signatures = new Map<unknown, string>();
            (globalThis as any).$RefreshSig$ = () => (fn?: Function, key?: string, force?: boolean, hooks?: () => unknown[]) => {
              if (key) {
                signed.push(fn!.name);
                // Like the runtime, which keeps the first signature of a function.
                if (!signatures.has(fn)) signatures.set(fn, JSON.stringify([key, force, hooks?.()?.length]));
              }
              return fn;
            };
            (globalThis as any).$RefreshReg$ = () => {};
            function useThing() { return 1; }
            function useOther() { return 2; }
            function useState<T>(initial: T) { return [initial]; }
            const memo = <T,>(f: T) => f;

            export const Arrow = () => useThing();
            export const Fn = function () { return useThing(); };
            export let Let = () => useThing();
            export var Var = () => useThing();
            const Local = () => useThing();
            export const useCustom = () => useThing();
            export const First = () => useThing(), Second = () => useThing(), called = First();
            export const Cast = (() => useThing()) as () => number;
            export const Async = async () => useThing();
            export const WithInner = () => {
              const onClick = () => {};
              useThing();
              return onClick;
            };
            function nested(block: boolean) {
              const Nested = () => useThing();
              if (block) {
                var NestedVar = () => useThing();
              }
              return [Nested, NestedVar!];
            }
            // The bundler turns these into assignments, with the "var" at the top of the module.
            if (signed) {
              var InBlock = () => useThing();
            }
            if (signed) var InIf = () => useThing();
            const declarators = [
              Arrow, Fn, Let, Var, Local, useCustom, First, Second, Cast, Async, WithInner, InBlock!, InIf!,
              ...nested(true),
            ].map(f => f.name);
            const named = signed.splice(0).filter(Boolean);

            // These are not declarations, so the function is the argument of the signature call.
            export const Memo = memo(() => useThing());
            export namespace Namespace {
              export const Member = () => useThing();
            }
            let inForHead = "";
            for (const Loop = () => useThing(); !inForHead; ) inForHead = typeof Loop;
            const wrapped = [typeof Memo, typeof Namespace.Member, inForHead, called, signed.splice(0).join()];

            // A signature is the same in both forms.
            const same = (a: unknown, b: unknown) => signatures.has(a) && signatures.get(a) === signatures.get(b);
            const differ = (a: unknown, b: unknown) => signatures.has(a) && signatures.has(b) && !same(a, b);
            const State = () => useState(0)[0];
            const MemoState = memo(() => useState(0)[0]);
            const MemoOther = memo(() => useOther());
            const sameSignature = [
              same(Arrow, Memo),
              same(State, MemoState),
              differ(Arrow, MemoOther),
              differ(Arrow, State),
            ];

            // The declarator signs its own function, and no function inside of that one.
            const DefaultArg = (cb = () => useOther()) => useThing() + cb();
            const DefaultOnly = (cb = () => useOther()) => cb();
            const Returns = () => () => useOther();
            const inner = [DefaultArg(), DefaultOnly(), Returns()()];
            const ownFunction = [
              same(DefaultArg, Arrow),
              signatures.has(DefaultOnly),
              signatures.has(Returns),
              same(Returns(), MemoOther),
            ];

            // Each function of a "var" that one statement binds twice keeps its own signature.
            function twice() {
              var Twice = () => useThing(), first = Twice, Twice = () => useOther();
              return [first, Twice];
            }
            if (signed) {
              var Again = () => useThing(), againFirst = Again, [Again] = [() => useOther()];
            }
            const [first, last] = twice();
            const boundTwice = [
              same(first, Arrow),
              same(last, MemoOther),
              last.name,
              same(againFirst!, Arrow),
              same(Again!, MemoOther),
            ];

            console.log(JSON.stringify({ declarators, named, wrapped, sameSignature, inner, ownFunction, boundTwice }));
          `,
        },
        backend: "cli",
        reactFastRefresh: true,
        minifySyntax,
        run: {
          stdout: JSON.stringify({
            declarators,
            named: declarators,
            // Each is signed once, without a name.
            wrapped: ["function", "function", "function", 1, ",,"],
            sameSignature: [true, true, true, true],
            inner: [3, 2, 2],
            ownFunction: [true, false, false, true],
            boundTwice: [true, true, "Twice", true, true],
          }),
        },
      });
    }

    // A function has the name with the transform that it has without it. The positions in `unnamed` are the known
    // exceptions: like react-refresh's Babel plugin, the transform signs those in place, as the argument of a call.
    test.concurrent("jsx/FastRefreshKeepsWhatAFunctionIs", async () => {
      const positions: Record<string, string> = {
        constArrow: `const X = () => useThing();`,
        constFunction: `const X = function () { return useThing(); };`,
        namedFunction: `const X = function Named() { return useThing(); };`,
        letArrow: `let X = () => useThing();`,
        varArrow: `var X = () => useThing();`,
        asyncArrow: `const X = async () => useThing();`,
        parameters: `const X = (a: number, b: number) => useThing() + a + b;`,
        declaration: `function X() { return useThing(); }`,
        assignment: `let X; X = () => useThing();`,
        logicalAssignment: `let X: any; X ??= () => useThing();`,
        objectDefault: `const { X = () => useThing() } = {} as any;`,
        arrayDefault: `const [X = () => useThing()] = [] as any[];`,
        property: `const X = { X: () => useThing() }.X;`,
        staticField: `class C_X { static X = () => useThing(); } const X = C_X.X;`,
        forHead: `let X: any; for (const Named = () => useThing(); !X; ) X = Named;`,
      };
      const unnamed = [
        ...["assignment", "logicalAssignment", "objectDefault", "arrayDefault", "property", "staticField", "forHead"],
      ];
      const names = Object.keys(positions);
      using dir = tempDir("jsx-fast-refresh-keeps-names", {
        "index.tsx": `
          (globalThis as any).$RefreshSig$ = () => (fn: unknown) => fn;
          (globalThis as any).$RefreshReg$ = () => {};
          function useThing() { return 1; }
          ${names.map(name => positions[name].replaceAll("X", "X_" + name)).join("\n")}
          console.log(JSON.stringify([${names.map(name => "X_" + name)}].map(f => [typeof f, f.name, f.length])));
        `,
      });
      const run = async (reactFastRefresh: boolean) => {
        const built = await Bun.build({
          entrypoints: [String(dir) + "/index.tsx"],
          outdir: String(dir) + (reactFastRefresh ? "/on" : "/off"),
          target: "bun",
          development: true,
          reactFastRefresh,
        });
        await using proc = Bun.spawn({ cmd: [bunExe(), built.outputs[0].path], env: bunEnv, stderr: "pipe" });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
        const functions: [string, string, number][] = JSON.parse(stdout);
        return Object.fromEntries(names.map((name, i) => [name, functions[i]]));
      };
      const [off, on] = await Promise.all([run(false), run(true)]);
      for (const name of unnamed) {
        expect(off[name][1]).not.toBe("");
        off[name][1] = "";
      }
      expect(on).toEqual(off);
    });

    // The React Compiler and the transform give a function that a declarator names to each other.
    test.concurrent("jsx/FastRefreshSignsWhatTheReactCompilerCompiles", async () => {
      using dir = tempDir("jsx-fast-refresh-react-compiler", {
        "index.tsx": `
          import { useState, memo } from "react";
          export const Arrow = (props: { a: number }) => {
            const [count] = useState(0);
            return <b title={String(props.a)}>{count}</b>;
          };
          export const Fn = function (props: { a: number }) {
            const [count] = useState(1);
            return <i>{[props.a, count]}</i>;
          };
          export const Memo = memo((props: { a: number }) => {
            const [count] = useState(2);
            return <u>{[props.a, count]}</u>;
          });
          export function outer() {
            const Nested = (props: { a: number }) => {
              const [count] = useState(3);
              return <s>{[props.a, count]}</s>;
            };
            return Nested;
          }
        `,
      });
      const build = async (reactCompiler: boolean) => {
        const built = await Bun.build({
          entrypoints: [String(dir) + "/index.tsx"],
          external: ["react", "react/*"],
          development: true,
          reactFastRefresh: true,
          reactCompiler,
        });
        const text = await built.outputs[0].text();
        return {
          compiled: text.split("= _c(").length - 1,
          // `_s(Name, "<hash>")` after the statement, and `_s(function, "<hash>")` around a function.
          after: [...text.matchAll(/^\s*_s\d*\((\w+), "([^"]+)"/gm)].map(match => match.slice(1)),
          around: [...text.matchAll(/^\s*\}, "([^"]+)"/gm)].map(match => match[1]),
        };
      };
      const [plain, compiled] = await Promise.all([build(false), build(true)]);
      expect(plain.after.map(([name]) => name)).toEqual(["Arrow", "Fn", "Nested"]);
      expect(plain.around).toHaveLength(1);
      expect(compiled).toEqual({ ...plain, compiled: 4 });
    });

    // The call in the method counts for neither function. The one in the function inside it does.
    itBundled("jsx/FastRefreshFunctionsAroundAndInsideAMethod", {
      files: {
        "/index.tsx": /* js */ `
          ${prelude}
          function Around() {
            return { m() { useThing(); return function Inside() { return useThing(); }; } };
          }
          console.log(Around().m()());
        `,
        "/node_modules/react-refresh/runtime.js": /* js */ `
          export const createSignatureFunctionForTransform = () => fn => fn;
          export const register = () => {};
        `,
      },
      backend: "api",
      reactFastRefresh: true,
      onAfterBundle(api) {
        expect(signatures(api.readFile("out.js"))).toBe(1);
      },
      run: { stdout: "1" },
    });
  });
});

import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, forEachLine, tempDir } from "harness";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { itBundled, type BundlerTestInput } from "./expectBundled";

/** Registers the case once for `Bun.build` and once for `bun build`. */
function itAliased(id: string, opts: BundlerTestInput) {
  for (const backend of ["api", "cli"] as const) {
    itBundled(`alias/${id}/${backend}`, { ...opts, backend });
  }
}

function sqliteDatabase() {
  using db = new Database(":memory:");
  db.run("create table answers (value)");
  db.run("insert into answers values (42)");
  return Buffer.from(db.serialize());
}

describe.concurrent("bundler", () => {
  itAliased("ExactAndPrefix", {
    files: {
      "/entry.js": /* js */ `
        import whole from "pkg";
        import sub from "pkg/sub/file";
        import other from "pkg2";
        import dashed from "pkg-dashed";
        console.log(whole, sub, other, dashed);
      `,
      "/src/lib/index.js": `export default "lib";`,
      "/src/lib/sub/file.js": `export default "lib/sub/file";`,
      "/node_modules/pkg2/index.js": `export default "pkg2";`,
      "/node_modules/pkg-dashed/index.js": `export default "pkg-dashed";`,
      "/node_modules/pkg/index.js": `export default "FAIL: the package";`,
    },
    alias: { pkg: "./src/lib" },
    run: { stdout: "lib lib/sub/file pkg2 pkg-dashed" },
  });

  itAliased("LongestKeyWins", {
    files: {
      "/entry.js": /* js */ `
        import a from "pkg";
        import b from "pkg/foo";
        import c from "pkg/foo/bar";
        import d from "pkg/foo/bar/baz";
        import e from "pkg/foobar";
        console.log(a, b, c, d, e);
      `,
      "/a/index.js": `export default "a";`,
      "/a/foobar.js": `export default "a/foobar";`,
      "/a/foo.js": `export default "FAIL: a/foo";`,
      "/b/index.js": `export default "b";`,
      "/b/bar.js": `export default "FAIL: b/bar";`,
      "/c/index.js": `export default "c";`,
      "/c/baz.js": `export default "c/baz";`,
    },
    alias: { pkg: "./a", "pkg/foo/bar": "./c", "pkg/foo": "./b" },
    run: { stdout: "a b c c/baz a/foobar" },
  });

  // The importer is two directories below the working directory, and a decoy sits beside it.
  itAliased("RelativeValueResolvesFromWorkingDirectory", {
    files: {
      "/src/deep/entry.js": /* js */ `
        import x from "@lib/x";
        console.log(x);
      `,
      "/src/deep/lib/x.js": `export default "FAIL: beside the importer";`,
      "/lib/x.js": `export default "from the working directory";`,
    },
    entryPoints: ["/src/deep/entry.js"],
    alias: { "@lib": "./lib" },
    run: { stdout: "from the working directory" },
  });

  itAliased("AbsoluteValue", {
    files: {
      "/src/entry.js": /* js */ `
        import x from "@abs/x";
        console.log(x);
      `,
      "/lib/x.js": `export default "absolute";`,
    },
    entryPoints: ["/src/entry.js"],
    alias: { "@abs": "{{root}}/lib" },
    run: { stdout: "absolute" },
  });

  // A value without "./" is a package: it is looked up from the working directory, not from the importer's package.
  itAliased("PackageValueResolvesFromWorkingDirectory", {
    files: {
      "/entry.js": /* js */ `
        import "./nested";
      `,
      "/nested/index.js": /* js */ `
        import x from "heavy";
        console.log(x);
      `,
      "/nested/node_modules/light/index.js": `export default "FAIL: the importer's node_modules";`,
      "/node_modules/light/index.js": `export default "light";`,
    },
    alias: { heavy: "light" },
    run: { stdout: "light" },
  });

  // The usual reason for an alias: what a dependency imports is replaced too.
  itAliased("ImporterInNodeModules", {
    files: {
      "/entry.js": /* js */ `
        import esm from "esm-lib";
        import cjs from "cjs-lib";
        import { fromBarrel } from "barrel-lib";
        console.log(esm, cjs, fromBarrel);
      `,
      "/node_modules/esm-lib/index.js": `import react from "react"; export default "esm:" + react;`,
      "/node_modules/esm-lib/node_modules/react/index.js": `export default "FAIL: nested react";`,
      "/node_modules/cjs-lib/index.js": `module.exports = "cjs:" + require("react").default;`,
      "/node_modules/barrel-lib/package.json": JSON.stringify({ name: "barrel-lib", sideEffects: false }),
      "/node_modules/barrel-lib/index.js": `export { default as fromBarrel } from "react"; export { unused } from "./unused.js";`,
      "/node_modules/barrel-lib/unused.js": `export const unused = 1;`,
      "/node_modules/react/index.js": `export default "FAIL: react";`,
      "/node_modules/preact/compat.js": `export default "preact";`,
    },
    alias: { react: "preact/compat" },
    run: { stdout: "esm:preact cjs:preact preact" },
  });

  itAliased("AppliesBeforeBrowserMapOfImporter", {
    files: {
      "/entry.js": /* js */ `
        import dep from "dep";
        console.log(dep);
      `,
      "/node_modules/dep/package.json": JSON.stringify({
        name: "dep",
        browser: { react: "./local-react.js", fs: false },
      }),
      "/node_modules/dep/index.js": `module.exports = require("react").name + " " + require("fs").name;`,
      "/node_modules/dep/local-react.js": `exports.name = "FAIL: the browser map";`,
      "/node_modules/preact/compat.js": `exports.name = "preact";`,
      "/fs-shim.js": `exports.name = "fs shim";`,
    },
    alias: { react: "preact/compat", fs: "./fs-shim.js" },
    target: "browser",
    run: { stdout: "preact fs shim" },
  });

  for (const target of ["browser", "bun", "node"] as const) {
    itAliased(`PackageValueUsesConditionsOfTarget/${target}`, {
      files: {
        "/entry.js": /* js */ `
          import x from "heavy";
          console.log(x);
        `,
        "/node_modules/shim/package.json": JSON.stringify({
          name: "shim",
          exports: {
            ".": { browser: "./browser.js", bun: "./bun.js", node: "./node.js", default: "./default.js" },
          },
        }),
        "/node_modules/shim/browser.js": `export default "browser";`,
        "/node_modules/shim/bun.js": `export default "bun";`,
        "/node_modules/shim/node.js": `export default "node";`,
        "/node_modules/shim/default.js": `export default "default";`,
      },
      alias: { heavy: "shim" },
      target,
      run: { stdout: target },
    });
  }

  itAliased("TrailingSlashIsDropped", {
    files: {
      "/entry.js": /* js */ `
        import x from "util/";
        console.log(x);
      `,
      "/shim.js": `export default "shim";`,
    },
    alias: { util: "./shim.js" },
    run: { stdout: "shim" },
  });

  itAliased("AppliesBeforeExternal", {
    files: {
      "/entry.js": /* js */ `
        import a from "lodash";
        const b = require("lodash/fp");
        const c = import("lodash/debounce");
        console.log(a, b, c);
      `,
    },
    alias: { lodash: "lodash-es" },
    external: ["lodash-es"],
    target: "bun",
    onAfterBundle(api) {
      const out = api.readFile("/out.js");
      expect(out).toContain(`from "lodash-es"`);
      expect(out).toContain(`require("lodash-es/fp")`);
      expect(out).toContain(`import("lodash-es/debounce")`);
      expect(out).not.toContain(`"lodash"`);
      expect(out).not.toContain(`"lodash/`);
    },
  });

  // An import that becomes a `require()` names the path like one written with the substitution.
  itAliased("ExternalAsRequire", {
    files: {
      "/entry.js": /* js */ `
        import a from "lodash";
        import b from "al/sub\\\\path.js";
        console.log(a, b);
      `,
    },
    alias: { lodash: "lodash-es", al: "pkg" },
    external: ["lodash-es", "pkg"],
    format: "cjs",
    onAfterBundle(api) {
      const out = api.readFile("/out.js");
      expect(out).toContain(`require("lodash-es")`);
      expect(out).toContain(`require("pkg/sub/path.js")`);
    },
  });

  // An import that stays an `import` keeps its "\\", like one written with the substitution.
  itAliased("ExternalAsImport", {
    files: {
      "/entry.js": /* js */ `
        import written from "pkg/sub\\\\path.js";
        import aliased from "al/other\\\\path.js";
        console.log(written, aliased);
      `,
    },
    alias: { al: "pkg" },
    external: ["pkg"],
    format: "esm",
    onAfterBundle(api) {
      const out = api.readFile("/out.js");
      expect(out).toContain(String.raw`from "pkg/sub\\path.js"`);
      expect(out).toContain(String.raw`from "pkg/other\\path.js"`);
    },
  });

  // A failed import that the code handles stays as written: nothing is at the substitution.
  itAliased("HandledFailureKeepsPathAsWritten", {
    files: {
      "/entry.js": /* js */ `
        let found = [];
        try { require("optional-native"); found.push("require"); } catch {}
        try { require.resolve("optional-native"); found.push("resolve"); } catch {}
        await import("optional-native").then(() => found.push("import"), () => {});
        console.log(found.length);
      `,
    },
    alias: { "optional-native": "./not-here.js" },
    target: "bun",
    onAfterBundle(api) {
      const out = api.readFile("/out.js");
      expect(out).toContain(`"optional-native"`);
      expect(out).not.toContain("not-here");
    },
    run: { stdout: "0" },
  });

  itAliased("ExternalDoesNotMatchTheKey", {
    files: {
      "/entry.js": /* js */ `
        import x from "a";
        console.log(x);
      `,
      "/real.js": `export default "bundled";`,
    },
    alias: { a: "./real.js" },
    external: ["a"],
    run: { stdout: "bundled" },
  });

  itAliased("PackagesExternal", {
    files: {
      "/entry.js": /* js */ `
        import local from "a";
        import pkg from "b";
        console.log(local, pkg);
      `,
      "/local.js": `export default "LOCAL IS BUNDLED";`,
    },
    alias: { a: "./local.js", b: "pkg-b/sub" },
    packages: "external",
    onAfterBundle(api) {
      const out = api.readFile("/out.js");
      expect(out).toContain("LOCAL IS BUNDLED");
      expect(out).toContain(`from "pkg-b/sub"`);
    },
  });

  itAliased("AppliesBeforeTsconfigPaths", {
    files: {
      "/entry.ts": /* ts */ `
        import x from "@x/file";
        import y from "@y/file";
        console.log(x, y);
      `,
      "/tsconfig.json": JSON.stringify({
        compilerOptions: { paths: { "@x/*": ["./from-paths/*"], "@y/*": ["./from-paths/*"] } },
      }),
      "/from-paths/file.ts": `export default "paths";`,
      "/from-alias/file.ts": `export default "alias";`,
    },
    alias: { "@x": "./from-alias" },
    run: { stdout: "alias paths" },
  });

  for (const target of ["browser", "bun", "node"] as const) {
    itAliased(`ReplacesBuiltin/${target}`, {
      files: {
        "/entry.js": /* js */ `
          import { existsSync } from "fs";
          import { join } from "path/posix";
          console.log(existsSync("x"), join("a", "b"));
        `,
        "/shims/fs.js": `export const existsSync = () => "fs shim";`,
        "/shims/path/posix.js": `export const join = () => "path shim";`,
      },
      alias: { fs: "./shims/fs.js", path: "./shims/path" },
      target,
      run: { stdout: "fs shim path shim" },
    });
  }

  // "node:fs" is another specifier than "fs".
  itAliased("BuiltinWithPrefixIsAnotherName", {
    files: {
      "/entry.js": /* js */ `
        import { existsSync } from "node:fs";
        console.log(typeof existsSync("/"));
      `,
      "/shim.js": `export const existsSync = () => "FAIL: the shim";`,
    },
    alias: { fs: "./shim.js" },
    target: "bun",
    run: { stdout: "boolean" },
  });

  for (const target of ["bun", "node"] as const) {
    itAliased(`ValueCanBeBuiltin/${target}`, {
      files: {
        "/entry.js": /* js */ `
          import { basename } from "my-path";
          import { sep } from "my-prefixed-path";
          console.log(basename("/a/b.txt"), typeof sep);
        `,
      },
      alias: { "my-path": "path", "my-prefixed-path": "node:path" },
      target,
      run: { stdout: "b.txt string" },
    });
  }

  // The file of the sibling package keeps the JSX settings of its own tsconfig.json.
  itAliased("TargetKeepsItsOwnTsconfig", {
    files: {
      "/apps/web/index.tsx": /* tsx */ `
        import { Core } from "@core/widget";
        console.log(<div />, Core());
      `,
      "/apps/web/tsconfig.json": JSON.stringify({ compilerOptions: { jsx: "react-jsx" } }),
      "/packages/core/tsconfig.json": JSON.stringify({
        compilerOptions: { jsx: "react-jsx", jsxImportSource: "preact" },
      }),
      "/packages/core/src/widget.tsx": /* tsx */ `
        export const Core = () => <span />;
      `,
    },
    entryPoints: ["/apps/web/index.tsx"],
    alias: { "@core": "./packages/core/src" },
    external: ["react", "preact"],
    onAfterBundle(api) {
      const out = api.readFile("/out.js");
      expect(out).toMatch(/from "preact\/jsx-(dev-)?runtime"/);
      expect(out).toMatch(/from "react\/jsx-(dev-)?runtime"/);
    },
  });

  // The classic use: the JSX runtime that the transpiler imports is an import like any other.
  itAliased("AppliesToJsxRuntimeImport", {
    files: {
      "/entry.jsx": /* jsx */ `
        console.log(<div />);
      `,
      "/node_modules/preact/compat/jsx-dev-runtime.js": `export const jsxDEV = () => "preact dev";`,
      "/node_modules/preact/compat/jsx-runtime.js": `export const jsx = () => "preact", jsxs = jsx;`,
      "/node_modules/react/jsx-dev-runtime.js": `export const jsxDEV = () => "FAIL: react";`,
      "/node_modules/react/jsx-runtime.js": `export const jsx = () => "FAIL: react", jsxs = jsx;`,
    },
    alias: { react: "preact/compat" },
    run: { stdout: /^preact( dev)?$/ },
  });

  itAliased("IsNotAppliedAgain", {
    files: {
      "/entry.js": /* js */ `
        import "a";
      `,
      "/real.js": `console.log("FAIL: b was aliased too");`,
    },
    alias: { a: "b", b: "./real.js" },
    bundleErrors: {
      "/entry.js": [`Could not resolve: "b" (originally "a"). Maybe you need to "bun install"?`],
    },
  });

  itAliased("MissingTargetNamesBothPaths", {
    files: {
      "/src/entry.js": /* js */ `
        import "@lib/missing";
      `,
      "/src/lib/missing.js": `console.log("FAIL: beside the importer");`,
    },
    entryPoints: ["/src/entry.js"],
    alias: { "@lib": "./lib" },
    bundleErrors: {
      "/src/entry.js": [`Could not resolve: "./lib/missing" (originally "@lib/missing")`],
    },
  });

  itAliased("MissingTargetKeepsHintOfTarget", {
    files: {
      "/entry.js": /* js */ `
        import "pkg";
      `,
    },
    alias: { pkg: "worker_threads" },
    target: "browser",
    bundleErrors: {
      "/entry.js": [
        `Browser build cannot import Node.js builtin: "worker_threads" (originally "pkg"). To use Node.js builtins, set target to 'node' or 'bun'`,
      ],
    },
  });

  itAliased("CssImportAndUrl", {
    files: {
      "/src/entry.css": /* css */ `
        @import "theme/base.css";
        body { background: url(theme/bg.png); }
      `,
      "/src/theme/base.css": `.fail-beside-importer { color: red; }`,
      "/themes/dark/base.css": `.from-alias { color: black; }`,
      "/themes/dark/bg.png": "png",
    },
    entryPoints: ["/src/entry.css"],
    outdir: "/out",
    alias: { theme: "./themes/dark" },
    onAfterBundle(api) {
      const css = api.readFile("/out/entry.css");
      expect(css).toContain(".from-alias");
      expect(css).not.toContain(".fail-beside-importer");
      // A file this small is inlined. Nothing is at "src/theme/bg.png".
      expect(css).toContain(`url("data:image/png;base64,${btoa("png")}")`);
    },
  });

  itAliased("EntryPoint", {
    files: {
      "/target.js": `console.log("aliased entry point");`,
    },
    entryPoints: [],
    entryPointsRaw: ["my-entry"],
    alias: { "my-entry": "./target.js" },
    outfile: "/out.js",
    run: { file: "/out.js", stdout: "aliased entry point" },
  });

  // The default root is the directory of the substitution, as for an entry point written as "./shims/main".
  itAliased("EntryPointWithSubpath", {
    files: {
      "/shims/main.js": `console.log("aliased subpath");`,
    },
    entryPoints: [],
    entryPointsRaw: ["@app/main"],
    alias: { "@app": "./shims" },
    outdir: "/out",
    run: { file: "/out/main.js", stdout: "aliased subpath" },
  });

  itAliased("EntryPointWithSubpathAmongOthers", {
    files: {
      "/shims/main.js": `console.log("aliased subpath");`,
      "/src/other.js": `console.log("other");`,
    },
    entryPoints: ["/src/other.js"],
    entryPointsRaw: ["@app/main"],
    alias: { "@app": "./shims" },
    outdir: "/out",
    outputPaths: ["/out/shims/main.js", "/out/src/other.js"],
    run: [
      { file: "/out/shims/main.js", stdout: "aliased subpath" },
      { file: "/out/src/other.js", stdout: "other" },
    ],
  });

  // A package has no directory in the project: the root is the working directory, as for the entry point "pkg".
  for (const [name, substitution, output] of [
    ["Scoped", "@scope/pkg", "/out/node_modules/@scope/pkg/index.js"],
    ["Subpath", "pkg/lib/sub", "/out/node_modules/pkg/lib/sub.js"],
  ] as const) {
    itAliased(`EntryPointThatIsPackage/${name}`, {
      files: {
        "/node_modules/@scope/pkg/package.json": JSON.stringify({ name: "@scope/pkg", main: "index.js" }),
        "/node_modules/@scope/pkg/index.js": `console.log("the package");`,
        "/node_modules/pkg/lib/sub.js": `console.log("the package");`,
      },
      entryPoints: [],
      entryPointsRaw: ["app"],
      alias: { app: substitution },
      outdir: "/out",
      run: { file: output, stdout: "the package" },
    });
  }

  // esbuild's rule: an entry point that names a file is that file.
  itAliased("EntryPointThatIsFile", {
    files: {
      "/entry.js": `console.log("the file");`,
      "/other.js": `console.log("FAIL: the alias");`,
    },
    entryPoints: [],
    entryPointsRaw: ["entry.js"],
    alias: { "entry.js": "./other.js" },
    outfile: "/out.js",
    run: { file: "/out.js", stdout: "the file" },
  });

  itAliased("EmptyMapIsNoAlias", {
    files: {
      "/entry.js": /* js */ `
        import x from "pkg";
        console.log(x);
      `,
      "/node_modules/pkg/index.js": `export default "pkg";`,
    },
    alias: {},
    run: { stdout: "pkg" },
  });

  // A macro runs when the file is parsed, and the runtime resolves its import.
  itBundled("alias/MacroImportIsNotAliased", {
    files: {
      "/entry.ts": /* ts */ `
        import { which } from "mac" with { type: "macro" };
        console.log(which());
      `,
      "/node_modules/mac/index.ts": `export function which() { return "the package"; }`,
      "/other.ts": `export function which() { return "FAIL: the alias"; }`,
    },
    alias: { mac: "./other.ts" },
    backend: "cli",
    bundleWarnings: {
      "/entry.ts": [`"mac" matches an alias, but the import of a macro is not aliased`],
    },
    run: { stdout: "the package" },
  });

  // The alias names the database from the working directory, and the output file is two directories below it.
  itAliased("SqliteImport", {
    files: {
      "/src/entry.js": /* js */ `
        import db from "mydb" with { type: "sqlite" };
        console.log(db.query("select value from answers").get().value);
      `,
      "/data/app.sqlite": sqliteDatabase(),
    },
    entryPoints: ["/src/entry.js"],
    outdir: "/dist/deep",
    alias: { mydb: "./data/app.sqlite" },
    target: "bun",
    run: { file: "/dist/deep/entry.js", stdout: "42" },
  });

  itAliased("SqliteImportOfMissingDatabase", {
    files: {
      "/entry.js": /* js */ `
        import db from "mydb" with { type: "sqlite" };
        console.log(db);
      `,
    },
    alias: { mydb: "./missing.sqlite" },
    target: "bun",
    bundleErrors: {
      "/entry.js": [`Could not resolve: "./missing.sqlite" (originally "mydb")`],
    },
  });

  // Like "paths" of tsconfig.json, an alias applies to a name in an HTML file that is no file beside it.
  itAliased("HtmlReference", {
    files: {
      "/web/index.html": `<link rel="stylesheet" href="mytheme" /><script type="module" src="app"></script>`,
      "/alt/app.js": `console.log("ALIASED APP");`,
      "/alt/theme.css": `.aliased-theme { color: blue; }`,
      "/node_modules/app/index.js": `console.log("FAIL: the package");`,
      "/node_modules/mytheme/index.css": `.fail-the-package { color: red; }`,
    },
    entryPoints: ["/web/index.html"],
    outdir: "/out",
    alias: { app: "./alt/app.js", mytheme: "./alt/theme.css" },
    onAfterBundle(api) {
      const html = api.readFile("/out/index.html");
      const script = html.match(/src="\.\/(index-[a-z0-9]+\.js)"/)![1];
      const style = html.match(/href="\.\/(index-[a-z0-9]+\.css)"/)![1];
      expect(api.readFile("/out/" + script)).toContain("ALIASED APP");
      expect(api.readFile("/out/" + style)).toContain(".aliased-theme");
    },
  });

  // In an HTML file a name is a relative URL first.
  itAliased("HtmlReferenceToFileBesideIt", {
    files: {
      "/web/index.html": `<img src="assets/here.webp?v=2" /><img src="assets/there.webp" />`,
      "/web/assets/here.webp": Buffer.alloc(200_000, "beside the page"),
      "/shared/here.webp": Buffer.alloc(200_000, "FAIL: the alias"),
      "/shared/there.webp": Buffer.alloc(200_000, "from the alias"),
    },
    entryPoints: ["/web/index.html"],
    outdir: "/out",
    alias: { assets: "./shared" },
    onAfterBundle(api) {
      const html = api.readFile("/out/index.html");
      const [here, there] = [...html.matchAll(/src="\.\/([a-z]+-[a-z0-9]+\.webp)/g)].map(match => match[1]);
      expect(api.readFile("/out/" + here).slice(0, 15)).toBe("beside the page");
      expect(api.readFile("/out/" + there).slice(0, 14)).toBe("from the alias");
    },
  });

  itBundled("alias/MetafileKeepsOriginal", {
    files: {
      "/entry.js": /* js */ `
        import x from "pkg/file";
        console.log(x);
      `,
      "/lib/file.js": `export default 1;`,
    },
    alias: { pkg: "./lib" },
    metafile: true,
    onAfterBundle(api) {
      const metafile = JSON.parse(api.readFile("/metafile.json"));
      expect(metafile.inputs["entry.js"].imports).toEqual([
        { path: "lib/file.js", kind: "import-statement", original: "pkg/file" },
      ]);
    },
  });

  // An executable that is not compiled ahead of time holds a bundle: the worker is built with the alias too.
  itBundled("alias/CompiledExecutable", {
    backend: "cli",
    compile: true,
    files: {
      "/entry.ts": /* ts */ `
        import main from "main-pkg";
        const worker = new Worker("./worker.ts");
        worker.onmessage = event => {
          console.log(main, event.data);
          worker.terminate();
        };
      `,
      "/worker.ts": `import shim from "worker-pkg"; postMessage(shim);`,
      "/shims/main.ts": `export default "MAIN SHIM";`,
      "/shims/worker.ts": `export default "WORKER SHIM";`,
    },
    entryPoints: [],
    entryPointsRaw: ["./entry.ts", "./worker.ts"],
    outfile: "dist/out",
    alias: { "main-pkg": "./shims/main.ts", "worker-pkg": "./shims/worker.ts" },
    run: { stdout: "MAIN SHIM WORKER SHIM", file: "dist/out", setCwd: true },
  });

  // The script of a page is in the browser graph of a server build. It is built with the alias too.
  itAliased("ScriptOfImportedPage", {
    files: {
      "/entry.ts": /* ts */ `
        import page from "./web/index.html";
        console.log(page.files.length > 0);
      `,
      "/web/index.html": `<script type="module" src="./app.ts"></script>`,
      "/web/app.ts": `import shim from "client-pkg"; console.log(shim);`,
      "/shims/client.ts": `export default "CLIENT SHIM";`,
    },
    entryPoints: ["/entry.ts"],
    outdir: "/out",
    target: "bun",
    alias: { "client-pkg": "./shims/client.ts" },
    onAfterBundle(api) {
      const chunks = readdirSync(api.outdir).filter(name => name.endsWith(".js"));
      expect(chunks.map(name => api.readFile("/out/" + name)).join("\n")).toContain("CLIENT SHIM");
    },
  });

  itBundled("alias/CompiledExecutableFromApi", {
    backend: "api",
    compile: true,
    files: {
      "/entry.ts": /* ts */ `
        import main from "main-pkg";
        console.log(main);
      `,
      "/shims/main.ts": `export default "MAIN SHIM";`,
    },
    alias: { "main-pkg": "./shims/main.ts" },
    run: { stdout: "MAIN SHIM" },
  });

  describe.concurrent("plugins", () => {
    itBundled("alias/PluginSeesOriginalPath", {
      files: {
        "/entry.js": /* js */ `
          import a from "pkg/a";
          import b from "other";
          console.log(a, b);
        `,
        "/lib/a.js": `export default "a";`,
        "/other.js": `export default "other";`,
      },
      alias: { pkg: "./lib", other: "./other.js" },
      plugins(build) {
        const seen: string[] = [];
        build.onResolve({ filter: /.*/ }, args => {
          seen.push(args.path);
          // Declines: the alias still applies, and the new path does not come back here.
          return undefined;
        });
        build.onEnd(() => {
          expect(seen.filter(path => !path.endsWith("entry.js")).sort()).toEqual(["other", "pkg/a"]);
        });
      },
      run: { stdout: "a other" },
    });

    itBundled("alias/PluginAnswerIsNotAliased", {
      files: {
        "/entry.js": /* js */ `
          import x from "pkg";
          console.log(x);
        `,
        "/from-plugin.js": `export default "plugin";`,
        "/from-alias.js": `export default "FAIL: alias";`,
      },
      alias: { pkg: "./from-alias.js" },
      plugins(build) {
        build.onResolve({ filter: /^pkg$/ }, () => ({ path: join(process.cwd(), "from-plugin.js") }));
      },
      run: { stdout: "plugin" },
    });

    // With an alias for it, the name of a builtin of Bun goes to the plugins like any other name.
    itBundled("alias/PluginAnswerForAliasedBuiltin", {
      files: {
        "/entry.js": /* js */ `
          import { existsSync } from "fs";
          console.log(existsSync("x"));
        `,
        "/polyfill.js": `export const existsSync = () => "plugin";`,
        "/shim.js": `export const existsSync = () => "FAIL: alias";`,
      },
      alias: { fs: "./shim.js" },
      target: "bun",
      plugins(build) {
        build.onResolve({ filter: /^fs$/ }, () => ({ path: join(process.cwd(), "polyfill.js") }));
      },
      run: { stdout: "plugin" },
    });

    itBundled("alias/PluginSetupCanSetAlias", {
      files: {
        "/entry.js": /* js */ `
          import x from "pkg";
          console.log(x);
        `,
        "/from-setup.js": `export default "setup";`,
      },
      plugins(build) {
        build.config.alias = { pkg: "./from-setup.js" };
      },
      run: { stdout: "setup" },
    });
  });
});

describe("Bun.build alias", () => {
  // Keys of `files` are absolute here: a relative key would match the specifier before any directory is joined.
  async function buildInMemory(config: (dir: string) => Partial<Bun.BuildConfig>) {
    using dir = tempDir("alias-files", {
      "src/deep/entry.js": `import x from "heavy"; import y from "@virtual/y.js"; console.log(x, y);`,
    });
    const root = String(dir);
    const cwd = process.cwd();
    process.chdir(root);
    try {
      const build = await Bun.build({ entrypoints: ["./src/deep/entry.js"], throw: false, ...config(root) });
      return {
        messages: build.logs.map(log => log.message),
        text: build.success ? await build.outputs[0].text() : "",
      };
    } finally {
      process.chdir(cwd);
    }
  }

  test("resolves into `files`, from the working directory", async () => {
    const { text, messages } = await buildInMemory(root => ({
      files: {
        [join(root, "shim.js")]: `export default "in-memory shim";`,
        [join(root, "virtual/y.js")]: `export default "in-memory y";`,
        [join(root, "src/deep/shim.js")]: `export default "FAIL: beside the importer";`,
        [join(root, "src/deep/virtual/y.js")]: `export default "FAIL: beside the importer";`,
      },
      alias: { heavy: "./shim.js", "@virtual": "./virtual" },
    }));
    expect(messages).toEqual([]);
    expect(text).toContain("in-memory shim");
    expect(text).toContain("in-memory y");
    expect(text).not.toContain("FAIL");
  });

  test("does not resolve into `files` from the directory of the importer", async () => {
    const { messages } = await buildInMemory(root => ({
      files: {
        [join(root, "src/deep/shim.js")]: `export default "FAIL: beside the importer";`,
        [join(root, "src/deep/virtual/y.js")]: `export default "FAIL: beside the importer";`,
      },
      alias: { heavy: "./shim.js", "@virtual": "./virtual" },
    }));
    expect(messages).toEqual([
      `Could not resolve: "./shim.js" (originally "heavy")`,
      `Could not resolve: "./virtual/y.js" (originally "@virtual/y.js")`,
    ]);
  });

  test("an entry point resolves into `files`", async () => {
    const { text, messages } = await buildInMemory(root => ({
      entrypoints: ["my-entry", "in-files.js"],
      files: {
        [join(root, "target.js")]: `console.log("in-memory target");`,
        // A key of `files` is a file: the alias of the same name does not apply.
        "in-files.js": `console.log("in-memory entry");`,
      },
      alias: { "my-entry": "./target.js", "in-files.js": "./target.js" },
      outdir: join(root, "out"),
    }));
    expect(messages).toEqual([]);
    expect(text).toContain("in-memory target");
  });

  // The directory of the key is not on disk. The root is the working directory, as for an entry point that is a key.
  test.each([
    ["an absolute key", () => "/virtual-of-alias-test/app.ts", "/virtual-of-alias-test/app.ts"],
    ["a key below the working directory", (root: string) => join(root, "memory/app.ts"), "./memory/app.ts"],
  ])("an entry point resolves into `files`: %s", async (_, key, substitution) => {
    const { text, messages } = await buildInMemory(root => ({
      entrypoints: ["app"],
      files: { [key(root)]: `console.log("in-memory app");` },
      alias: { app: substitution },
    }));
    expect(messages).toEqual([]);
    expect(text).toContain("in-memory app");
  });

  test("a failed import has the path as written in `specifier`", async () => {
    const { messages } = await buildInMemory(() => ({ alias: { heavy: "not-installed", "@virtual": "./virtual" } }));
    expect(messages).toEqual([
      `Could not resolve: "not-installed" (originally "heavy"). Maybe you need to "bun install"?`,
      `Could not resolve: "./virtual/y.js" (originally "@virtual/y.js")`,
    ]);
  });

  test.each([
    ["a string", "pkg=./x", "alias must be a plain object with a string for each name"],
    ["an array", ["pkg", "./x"], "alias must be a plain object with a string for each name"],
    ["null", null, "alias must be a plain object with a string for each name"],
    // A `Map` has no property for a name: it would be a build with no alias, and no message.
    ["a Map", new Map([["pkg", "./x"]]), "alias must be a plain object with a string for each name"],
    ["a Set", new Set(["pkg"]), "alias must be a plain object with a string for each name"],
    ["a value that is not a string", { pkg: 1 }, `alias "pkg" must be a string`],
    ["an array value", { pkg: ["./x"] }, `alias "pkg" must be a string`],
    ["an empty value", { pkg: "" }, `Invalid alias substitution for "pkg": ""`],
    ["an empty key", { "": "./x" }, `Invalid alias name: ""`],
    ["a relative key", { "./pkg": "./x" }, `Invalid alias name: "./pkg"`],
    ["a parent-relative key", { "../pkg": "./x" }, `Invalid alias name: "../pkg"`],
    ["an absolute key", { "/pkg": "./x" }, `Invalid alias name: "/pkg"`],
    ["a key that starts with a dot", { ".pkg": "./x" }, `Invalid alias name: ".pkg"`],
    ["a key that ends with a slash", { "pkg/": "./x" }, `Invalid alias name: "pkg/"`],
    ["a key with an empty part", { "pkg//sub": "./x" }, `Invalid alias name: "pkg//sub"`],
    ["a key with a `..` part", { "pkg/../sub": "./x" }, `Invalid alias name: "pkg/../sub"`],
    ["a key with a backslash", { "pkg\\sub": "./x" }, `Invalid alias name: "pkg\\sub"`],
    ["a key with a drive", { "C:\\pkg": "./x" }, `Invalid alias name: "C:\\pkg"`],
  ] as const)("rejects %s", (_, alias, message) => {
    expect(() => Bun.build({ entrypoints: ["./entry.js"], alias: alias as any })).toThrow(message);
  });

  test.each(["check", "dts"] as const)("rejects alias with %s", option => {
    expect(() =>
      Bun.build({ entrypoints: ["./entry.ts"], outdir: "./out", alias: { pkg: "./x" }, [option]: true }),
    ).toThrow(`alias cannot be used with ${option}`);
  });

  test("rejects alias with compile.aot", async () => {
    using dir = tempDir("alias-aot", {
      "entry.ts": `import x from "pkg"; console.log(x);`,
      "x.ts": `export default 1;`,
    });
    const build = await Bun.build({
      entrypoints: [join(String(dir), "entry.ts")],
      alias: { pkg: "./x.ts" },
      compile: { aot: true, outfile: join(String(dir), "out") },
      throw: false,
    });
    expect(build.logs.map(log => log.message).join("\n")).toContain("--alias");
    expect(build.success).toBe(false);
  });
});

describe("bun build --alias", () => {
  async function run(cmd: string[], files: Record<string, string> = {}) {
    using dir = tempDir("alias-cli", { "entry.js": `import x from "pkg"; console.log(x);`, ...files });
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...cmd],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  const build = (args: string[], files?: Record<string, string>) => run(["build", ...args], files);

  test.concurrent.each([
    ["--alias key=value", ["--alias", "pkg=./lib.js"]],
    ["--alias=key=value", ["--alias=pkg=./lib.js"]],
  ])("%s", async (_, flags) => {
    const { stdout, stderr, exitCode } = await build(["./entry.js", ...flags], {
      "lib.js": `export default "ALIASED LIB";`,
    });
    expect(stderr).toBe("");
    expect(stdout).toContain("ALIASED LIB");
    expect(exitCode).toBe(0);
  });

  test.concurrent("a value keeps what is after its first `=`", async () => {
    const { stdout, stderr, exitCode } = await build(["./entry.js", "--alias", "pkg=./a=b.js"], {
      "a=b.js": `export default "NAME WITH EQUALS";`,
    });
    expect(stderr).toBe("");
    expect(stdout).toContain("NAME WITH EQUALS");
    expect(exitCode).toBe(0);
  });

  test.concurrent("is in --help", async () => {
    const { stdout, exitCode } = await build(["--help"]);
    expect(stdout).toContain("--alias");
    expect(exitCode).toBe(0);
  });

  test.concurrent("a failed import names both paths and the directory", async () => {
    const { stderr, exitCode } = await build(["./entry.js", "--alias", "pkg=./missing.js"]);
    expect(stderr).toContain(`error: Could not resolve: "./missing.js" (originally "pkg")`);
    expect(stderr).toContain(
      `note: "alias" replaced "pkg" with "./missing.js". An alias resolves from the current working directory`,
    );
    expect(exitCode).toBe(1);
  });

  // With `--watch`, a lookup that fails reads the directory again. The macro creates the file after the resolver has
  // listed the working directory, and a rebuild does not show this: it is a new process, with an empty cache.
  test.concurrent("--watch finds the file of an alias that is created during the build", async () => {
    using dir = tempDir("alias-watch", {
      "src/entry.js": `
        import { createShim } from "./create-shim.js" with { type: "macro" };
        import shim from "heavy";
        console.log(createShim(), shim);
      `,
      "src/create-shim.js": `
        import { existsSync, writeFileSync } from "node:fs";
        export function createShim() {
          if (!existsSync("shim.js")) writeFileSync("shim.js", 'export default "CREATED DURING THE BUILD";');
          return "macro ran";
        }
      `,
    });
    const cwd = String(dir);
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "build",
        "--watch",
        "--no-clear-screen",
        "./src/entry.js",
        "--alias=heavy=./shim.js",
        "--outdir=dist",
      ],
      env: bunEnv,
      cwd,
      stdout: "pipe",
      stderr: "pipe",
    });
    const streams = [forEachLine(proc.stdout), forEachLine(proc.stderr)];
    const reads = streams.map(stream => stream.next());
    let result: string | undefined;
    while (result === undefined) {
      const { index, line } = await Promise.race(reads.map(async (read, index) => ({ index, line: await read })));
      if (line.done) throw new Error("the build ended");
      reads[index] = streams[index].next();
      if (/Could not resolve|Bundled/.test(line.value)) result = line.value;
    }

    expect(result).toContain("Bundled");
    expect(await Bun.file(join(cwd, "dist/entry.js")).text()).toContain("CREATED DURING THE BUILD");
  });

  test.concurrent("a failed entry point names both paths and the directory", async () => {
    const { stderr, exitCode } = await build(["my-entry", "--alias", "my-entry=./missing.js"]);
    expect(stderr).toContain(`error: ModuleNotFound resolving "./missing.js" (entry point)`);
    expect(stderr).toContain(
      `note: "alias" replaced "my-entry" with "./missing.js". An alias resolves from the current working directory`,
    );
    expect(exitCode).toBe(1);
  });

  test.concurrent.each([
    ["no `=`", ["build", "--alias", "pkg"], `--alias expects name=substitution, received "pkg"`],
    ["an empty value", ["build", "--alias", "pkg="], `Invalid alias substitution for "pkg": ""`],
    ["an empty key", ["build", "--alias", "=./x.js"], `Invalid alias name: ""`],
    ["a relative key", ["build", "--alias", "./pkg=./x.js"], `Invalid alias name: "./pkg"`],
    ["a key that ends with a slash", ["build", "--alias", "pkg/=./x.js"], `Invalid alias name: "pkg/"`],
    // esbuild's spelling. Bun skips a flag that it does not know, and the build would go on with no alias.
    [
      "--alias:key=value",
      ["build", "--alias:pkg=./x.js"],
      "unknown flag --alias:pkg. Write it as --alias name=substitution",
    ],
    ["--no-bundle", ["build", "--alias", "pkg=./x.js", "--no-bundle"], "--alias cannot be used with --no-bundle"],
    ["--check", ["build", "--alias", "pkg=./x.js", "--check"], "--alias cannot be used with --check"],
    ["--dts", ["build", "--alias", "pkg=./x.js", "--dts", "--outdir=out"], "--alias cannot be used with --dts"],
    ["--app", ["build", "--alias", "pkg=./x.js", "--app"], "--alias cannot be used with --app"],
    [
      "--compile --aot",
      ["build", "--alias", "pkg=./x.js", "--compile", "--aot", "--outfile=out"],
      "--aot does not support --alias",
    ],
    ["bun compile", ["compile", "--alias", "pkg=./x.js", "--outfile=out"], "--aot does not support --alias"],
    [
      "bun compile --library",
      ["compile", "--library", "--alias", "pkg=./x.js"],
      "--alias cannot be used with --library",
    ],
  ])("rejects %s", async (_, [command, ...flags], message) => {
    const { stderr, exitCode } = await run([command, "./entry.js", ...flags], { "x.js": `export default 1;` });
    expect(stderr).toContain(message);
    expect(exitCode).not.toBe(0);
  });

  // `bun compile` compiles ahead of time by default. With `--no-aot` the executable holds a bundle, like `bun build --compile`.
  test("bun compile --no-aot", async () => {
    const { stderr, exitCode } = await run(
      ["compile", "--no-aot", "./entry.js", "--alias", "pkg=./lib.js", "--outfile", "out-exe"],
      { "lib.js": `export default "ALIASED LIB";` },
    );
    expect(stderr).not.toContain("error");
    expect(exitCode).toBe(0);
  });
});

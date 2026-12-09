import { Database } from "bun:sqlite";
import { describe, expect } from "bun:test";
import { isWindows } from "harness";
import { itBundled } from "./expectBundled";

const nestedFunctions = /* js */ `
  export function outer() {
    function middle() {
      function inner() {
        return "world";
      }
      return inner();
    }
    return middle();
  }
  console.log(outer());
`;

describe("bundler", () => {
  for (const backend of ["cli", "api"] as const) {
    itBundled(`bun/bytecode-depth-${backend}`, {
      backend,
      target: "bun",
      format: "cjs",
      bytecode: true,
      bytecodeDepth: 0,
      outdir: "/out",
      files: { "/entry.ts": nestedFunctions },
      run: { stdout: "world\n" },
      async onAfterBundle(api) {
        const shallow = Bun.file(api.join("out/entry.js.jsc")).size;
        const full = await Bun.build({
          entrypoints: [api.join("entry.ts")],
          outdir: api.join("full"),
          target: "bun",
          format: "cjs",
          bytecode: true,
        });
        expect(full.outputs[1].kind).toBe("bytecode");
        expect(shallow).toBeGreaterThan(0);
        expect(shallow).toBeLessThan(full.outputs[1].size);
      },
    });
  }

  // https://github.com/oven-sh/bun/issues/18899
  itBundled("bun/import-bun-format-cjs", {
    target: "bun",
    format: "cjs",
    bytecode: true,
    outdir: "/out",
    files: {
      "/entry.ts": /* js */ `
        import {RedisClient} from 'bun';
        import * as BunStar from 'bun';
        const bunRequire = require("bun");
        if (RedisClient.name !== "RedisClient") {
          throw new Error("RedisClient.name is not RedisClient");
        }
        if (BunStar.RedisClient.name !== "RedisClient") {
          throw new Error("BunStar.RedisClient.name is not RedisClient");
        }
        if (bunRequire.RedisClient.name !== "RedisClient") {
          throw new Error("bunRequire.RedisClient.name is not RedisClient");
        }

        console.log(RedisClient.name);
        console.log(BunStar.RedisClient.name);
        console.log(bunRequire.RedisClient.name);

        export class RedisCache {
          constructor(config: any) {
            this.connectServer(config);
          }
          
        }
      `,
    },
    run: { stdout: "RedisClient\nRedisClient\nRedisClient\n" },
  });
  itBundled("bun/embedded-sqlite-file", {
    target: "bun",
    outfile: "",
    outdir: "/out",
    files: {
      "/entry.ts": /* js */ `
        import db from './db.sqlite' with {type: "sqlite", embed: "true"};
        console.log(db.query("select message from messages LIMIT 1").get().message);
      `,
      "/db.sqlite": (() => {
        const db = new Database(":memory:");
        db.exec("create table messages (message text)");
        db.exec("insert into messages values ('Hello, world!')");
        return db.serialize();
      })(),
    },
    run: { stdout: "Hello, world!" },
  });
  itBundled("bun/sqlite-file", {
    target: "bun",
    files: {
      "/entry.ts": /* js */ `
        import db from './db.sqlite' with {type: "sqlite"};
        console.log(db.query("select message from messages LIMIT 1").get().message);
      `,
    },
    runtimeFiles: {
      "/db.sqlite": (() => {
        const db = new Database(":memory:");
        db.exec("create table messages (message text)");
        db.exec("insert into messages values ('Hello, world!')");
        return db.serialize();
      })(),
    },
    run: { stdout: "Hello, world!", setCwd: true },
  });
  itBundled("bun/TargetBunNoSourcemapMessage", {
    target: "bun",
    files: {
      "/entry.ts": /* js */ `
        // this file has comments and weird whitespace, intentionally
        // to make it obvious if sourcemaps were generated and mapped properly
        if           (true) code();
        function code() {
          // hello world
                  throw new
            Error("Hello World");
        }
      `,
    },
    run: {
      exitCode: 1,
      validate({ stderr }) {
        expect(stderr).toInclude("\nnote: missing sourcemaps for ");
        expect(stderr).toInclude("\nnote: consider bundling with '--sourcemap' to get unminified traces\n");
      },
    },
  });
  itBundled("bun/TargetBunSourcemapInline", {
    target: "bun",
    files: {
      "/entry.ts": /* js */ `
        // this file has comments and weird whitespace, intentionally
        // to make it obvious if sourcemaps were generated and mapped properly
        if           (true) code();
        function code() {
          // hello world
                  throw   new
            Error("Hello World");
        }
      `,
    },
    sourceMap: "inline",
    run: {
      exitCode: 1,
      validate({ stderr }) {
        expect(stderr).toStartWith(
          `1 | // this file has comments and weird whitespace, intentionally
2 | // to make it obvious if sourcemaps were generated and mapped properly
3 | if           (true) code();
4 | function code() {
5 |   // hello world
6 |           throw   new
                      ^
error: Hello World`,
        );
        expect(stderr).toInclude("entry.ts:6:19");
      },
    },
  });
  itBundled("bun/unicode comment", {
    target: "bun",
    files: {
      "/a.ts": /* js */ `
        /* æ */
      `,
    },
    run: { stdout: "" },
  });

  const unknownBunSpecifiers = [
    "bun:not-a-builtin",
    "bun:not-a-builtin/star",
    "bun:not-a-builtin/export-star",
    "bun:not-a-builtin/export-named",
    "bun:not-a-builtin/require",
    "bun:not-a-builtin/require-resolve",
    "bun:not-a-builtin/dynamic",
    "bun:./not-a-builtin.js",
    // The part after "bun:" is a builtin, but not a bare Node.js name.
    "bun:node:fs",
    "bun:bun:test",
    "bun:ws",
    // A Node.js builtin only with --experimental-stream-iter.
    "bun:stream/iter",
  ];
  for (const backend of ["cli", "api"] as const) {
    for (const format of ["esm", "cjs"] as const) {
      itBundled(`bun/UnknownBunSpecifierIsPrintedAsWritten-${backend}-${format}`, {
        backend,
        format,
        target: "bun",
        metafile: true,
        files: {
          "/entry.js": /* js */ `
            import real from "bun:not-a-builtin";
            import * as star from "bun:not-a-builtin/star";
            export * from "bun:not-a-builtin/export-star";
            export { named } from "bun:not-a-builtin/export-named";
            const required = require("bun:not-a-builtin/require");
            const resolved = require.resolve("bun:not-a-builtin/require-resolve");
            const dynamic = import("bun:not-a-builtin/dynamic");
            const relative = import("bun:./not-a-builtin.js");
            const builtins = [import("bun:node:fs"), import("bun:bun:test"), import("bun:ws")];
            const flagged = import("bun:stream/iter");
            console.log(real, star, required, resolved, dynamic, relative, builtins, flagged);
          `,
        },
        onAfterBundle(api) {
          const out = api.readFile("/out.js");
          for (const specifier of unknownBunSpecifiers) {
            expect(out).toContain(JSON.stringify(specifier));
            // The specifier without "bun:" names a different module.
            expect(out).not.toContain(JSON.stringify(specifier.slice("bun:".length)));
          }

          const [input] = Object.values<any>(JSON.parse(api.readFile("/metafile.json")).inputs);
          const external = input.imports.filter((record: any) => record.external);
          expect(external.map((record: any) => record.path)).toEqual(unknownBunSpecifiers);
        },
      });
    }
  }
  for (const format of ["esm", "cjs"] as const) {
    itBundled(`bun/UnknownBunSpecifierDoesNotLoadThePackageNamedLikeItsSuffix-${format}`, {
      target: "bun",
      format,
      files: {
        "/entry.js": /* js */ `
          import real from "bun:not-a-builtin";
          console.log(real);
        `,
        "/node_modules/not-a-builtin/package.json": JSON.stringify({ name: "not-a-builtin", main: "index.js" }),
        "/node_modules/not-a-builtin/index.js": `module.exports = "the package named like the suffix";`,
      },
      run: {
        exitCode: 1,
        validate({ stdout, stderr }) {
          expect(stdout).toBe("");
          expect(stderr).toContain("'bun:not-a-builtin'");
        },
      },
    });
    // "bun:fs" is not a module, but it has always loaded "fs", and programs import it.
    itBundled(`bun/BunPrefixedBuiltinLoadsTheBuiltin-${format}`, {
      target: "bun",
      format,
      files: {
        "/entry.js": /* js */ `
          import fs from "bun:fs";
          const path = require("bun:path");
          import("bun:fs/promises").then(promises => console.log(typeof fs.readFileSync, typeof path.join, typeof promises.readFile));
        `,
      },
      onAfterBundle(api) {
        expect(api.readFile("/out.js").match(/"(bun:)?(fs|path|fs\/promises)"/g)).toEqual([
          `"fs"`,
          `"path"`,
          `"fs/promises"`,
        ]);
      },
      run: { stdout: "function function function" },
    });
  }
  for (const format of ["esm", "cjs", "iife"] as const) {
    for (const [name, base] of Object.entries({ Relative: ".", Absolute: "{{root}}" })) {
      (isWindows ? itBundled.skip : itBundled)(`bun/External${name}PathWithBackslash-${format}`, {
        files: {
          "/entry.js": String.raw`
            import a from "./lib\\x.js";
            import b from "./lib/x.js";
            console.log(a, b, require("./lib\\x.js"), require("./lib/x.js"), require("./lib\\y.js"));
          `,
          "/lib/x.js": `module.exports = "bundled";`,
          "/lib\\x.js": `module.exports = "bundled";`,
          "/lib\\y.js": `module.exports = "bundled";`,
        },
        runtimeFiles: {
          "/lib/x.js": `module.exports = "nested";`,
          "/lib\\x.js": `module.exports = "literal";`,
          "/lib\\y.js": `module.exports = "external";`,
        },
        external: [base + "/lib\\x.js"],
        target: "bun",
        format,
        run: { stdout: "nested nested literal nested bundled" },
      });
    }
    itBundled(`bun/ExternalImportWithBackslash-${format}`, {
      files: {
        "/entry.js": String.raw`
          import path from "pkg/sub\\path.js";
          import data from "data:text/javascript,export default 'a\\tb'";
          export * from "pkg/sub\\path.js";
          console.log(JSON.stringify([path, data]));
        `,
      },
      runtimeFiles: { "/node_modules/pkg/sub/path.js": `module.exports = "nested";` },
      external: ["pkg", "data:*"],
      target: "bun",
      format,
      run: { stdout: JSON.stringify(["nested", "a\tb"]) },
    });
  }
  itBundled("bun/ExternalImportWithBackslashOutsideOfPath", {
    files: {
      "/entry.js": String.raw`
        import "pkg/sub\\a.js?x=\\d";
        import "@scope\\pkg";
        import "c#/a\\b.js";
        import "#key/a\\b";
        import "virtual:a/b\\c";
        import "/absolute/a\\b.js";
        import "C:\\absolute\\a.js";
        import "\\\\server\\share\\a.js";
        import "plugin";
      `,
    },
    plugins(builder) {
      builder.onResolve({ filter: /^plugin$/ }, () => ({ path: "./real/a\\b.js", external: true }));
    },
    external: ["*"],
    target: "bun",
    format: "cjs",
    onAfterBundle(api) {
      expect([...api.readFile("/out.js").matchAll(/require\((".*")\)/g)].map(match => JSON.parse(match[1]))).toEqual([
        "pkg/sub/a.js?x=\\d",
        "@scope\\pkg",
        "c#/a/b.js",
        "#key/a\\b",
        "virtual:a/b\\c",
        "/absolute/a\\b.js",
        "C:\\absolute\\a.js",
        "\\\\server\\share\\a.js",
        "./real/a\\b.js",
      ]);
    },
  });
  itBundled("bun/UnknownBunSpecifierInShebangEntry", {
    // No `target`: the "#!/usr/bin/env bun" line makes the entry point a file for bun.
    files: {
      "/entry.js": `#!/usr/bin/env bun\nimport fromImport from "bun:not-a-builtin";\nconsole.log(fromImport);`,
    },
    onAfterBundle(api) {
      expect(api.readFile("/out.js")).toContain(`import fromImport from "bun:not-a-builtin";`);
    },
  });
  itBundled("bun/UnknownBunSpecifierInExecutable", {
    backend: "cli",
    compile: true,
    bytecode: true,
    format: "cjs",
    files: {
      "/entry.js": /* js */ `
        const fromRequire = require("bun:not-a-builtin");
        console.log(fromRequire);
      `,
      // What the name without its prefix finds in the directory the executable runs in.
      "/node_modules/not-a-builtin/index.js": `console.log("LOADED node_modules/not-a-builtin");`,
    },
    run: {
      setCwd: true,
      exitCode: 1,
      validate({ stdout, stderr }) {
        expect(stdout).toBe("");
        expect(stderr).toMatch(/^error: Cannot find package 'bun:not-a-builtin' from '.*'\r?$/m);
      },
    },
  });
  // https://github.com/oven-sh/bun/issues/50327
  // The bundle runs from /out, where no path that the source names exists.
  const importMetaRequireFiles = {
    "/src/sub/entry.ts": /* ts */ `
      const values = [
        import.meta.require("../data.json").version,
        import.meta["require"]("../data.json").version,
        (import.meta as any).require("../data.json").version,
        import.meta.require(\`../data.json\`).version,
        import.meta.require("../da" + "ta.json").version,
        import.meta.require("../common.cjs").name,
        import.meta.require("../module.mjs").name,
        import.meta.require("pkg").name,
      ];
      console.log(values.join(" "));
    `,
    "/src/data.json": `{ "version": "9.9.9" }`,
    "/src/common.cjs": `module.exports = { name: "common" };`,
    "/src/module.mjs": `export const name = "module";`,
    "/src/node_modules/pkg/index.js": `exports.name = "pkg";`,
  };
  for (const [name, options] of [
    ["Esm", { format: "esm" }],
    ["Cjs", { format: "cjs" }],
    ["MinifySyntax", { format: "esm", minifySyntax: true }],
  ] as const) {
    itBundled(`bun/ImportMetaRequireOfConstantIsBundled${name}`, {
      target: "bun",
      ...options,
      outdir: "/out",
      files: importMetaRequireFiles,
      onAfterBundle(api) {
        api.expectFile("/out/entry.js").not.toContain("import.meta.require");
      },
      run: { file: "/out/entry.js", stdout: "9.9.9 9.9.9 9.9.9 9.9.9 9.9.9 common module pkg" },
    });
  }

  // Each of these calls finds its file only beside the output, so a build that reads one of them as an import fails.
  // With minifySyntax, the visit inlines `constant` and `local` into the calls that name them. The parser does not
  // join two strings when one of them is not ASCII.
  for (const minifySyntax of [false, true]) {
    itBundled(`bun/ImportMetaRequireOtherCallsStayAtRunTime${minifySyntax ? "MinifySyntax" : ""}`, {
      target: "bun",
      outdir: "/out",
      minifySyntax,
      files: {
        "/src/entry.ts": /* ts */ `
          import { sep } from "node:path";
          const constant = "./runtime.cjs";
          const load = (name: string) => import.meta.require(name);
          const bare = import.meta.require;
          function neverCalled() {
            return import.meta.require();
          }
          function ofLocal() {
            let local = "./runtime.cjs";
            return !import.meta.require(local);
          }
          console.log(
            [
              load("./runtime.cjs").name,
              bare("./runtime.cjs").name,
              import.meta.require(constant).name,
              import.meta.require(constant + "").name,
              import.meta.require("./rüntime" + ".cjs").name,
              import.meta.require(process.argv.length > 99 ? "./missing-a.cjs" : "./runtime.cjs").name,
              import.meta.require("./runtime.cjs", undefined).name,
              import.meta?.require("./runtime.cjs").name,
              import.meta.require?.("./runtime.cjs").name,
              import.meta.require(import.meta.require("./name.cjs")).name,
              import.meta.require.resolve("./runtime.cjs") === import.meta.dir + sep + "runtime.cjs",
              typeof import.meta.require.cache,
              typeof neverCalled,
              ofLocal(),
            ].join(" "),
          );
        `,
        "/src/name.cjs": `module.exports = "./runtime.cjs";`,
      },
      runtimeFiles: {
        "/out/runtime.cjs": `module.exports = { name: "runtime" };`,
        "/out/rüntime.cjs": `module.exports = { name: "runtime" };`,
      },
      onAfterBundle(api) {
        if (minifySyntax) return;
        const js = api.readFile("/out/entry.js");
        for (const written of [
          `import.meta.require(name)`,
          `bare = import.meta.require;`,
          `import.meta.require()`,
          `import.meta.require(constant)`,
          `import.meta.require(constant + "")`,
          `import.meta.require(process.argv.length > 99 ? "./missing-a.cjs" : "./runtime.cjs")`,
          `import.meta.require("./runtime.cjs", undefined)`,
          `import.meta?.require("./runtime.cjs")`,
          `import.meta.require?.("./runtime.cjs")`,
          `import.meta.require(require_name())`,
          `import.meta.require.resolve("./runtime.cjs")`,
          `import.meta.require.cache`,
          `import.meta.require(local)`,
        ]) {
          expect(js).toContain(written);
        }
      },
      run: {
        file: "/out/entry.js",
        stdout:
          "runtime runtime runtime runtime runtime runtime runtime runtime runtime runtime true object function false",
      },
    });
  }

  for (const [name, assigned] of [
    ["", "import.meta.require ="],
    ["ByIndex", 'import.meta["require"] ='],
    ["ByTemplateIndex", "import.meta[`require`] ="],
  ] as const) {
    itBundled(`bun/ImportMetaRequireAssignedInTheFile${name}StaysAtRunTime`, {
      target: "bun",
      outdir: "/out",
      files: {
        "/src/entry.ts": /* ts */ `
          const load = () => import.meta.require("./data.json") + import.meta["require"]("./data.json");
          ${assigned} (name: string) => " wrapped:" + name;
          console.log(load());
        `,
        "/src/data.json": `{ "version": "9.9.9" }`,
      },
      run: { file: "/out/entry.js", stdout: "wrapped:./data.json wrapped:./data.json" },
    });
  }

  // An import statement for a package that the parser unwraps would load it, or fail to find it, before the file runs.
  for (const external of [false, true]) {
    itBundled(`bun/ImportMetaRequireOf${external ? "External" : ""}UnwrappedPackageLoadsWhenTheCallRuns`, {
      target: "bun",
      outdir: "/out",
      external: external ? ["react"] : [],
      files: {
        "/src/entry.ts": /* ts */ `
          export function version() {
            return import.meta.require("react").version;
          }
          console.log("started");
          if (process.argv.length > 2) console.log(version());
        `,
        "/src/node_modules/react/package.json": `{ "name": "react", "main": "index.js" }`,
        "/src/node_modules/react/index.js": `console.log("react runs"); exports.version = "18";`,
      },
      onAfterBundle(api) {
        if (external) api.expectFile("/out/entry.js").toContain(`import.meta.require("react")`);
      },
      run: [
        { file: "/out/entry.js", stdout: "started" },
        ...(external ? [] : [{ file: "/out/entry.js", args: ["call"], stdout: "started\nreact runs\n18" }]),
      ],
    });
  }

  itBundled("bun/ImportMetaRequireDefineReplacesTheCallee", {
    target: "bun",
    outdir: "/out",
    define: { "import.meta.require": "myRequire" },
    files: {
      "/src/entry.ts": /* ts */ `
        globalThis.myRequire = (name: string) => "defined:" + name;
        console.log(import.meta.require("./data.json"));
      `,
      "/src/data.json": `{ "version": "9.9.9" }`,
    },
    run: { file: "/out/entry.js", stdout: "defined:./data.json" },
  });

  itBundled("bun/ImportMetaRequireDropRemovesTheCall", {
    target: "bun",
    outdir: "/out",
    drop: ["import.meta.require"],
    files: {
      "/src/entry.ts": /* ts */ `
        const name = process.argv[1];
        console.log(import.meta.require("./data.json"), import.meta.require(name));
      `,
      "/src/data.json": `{ "version": "9.9.9" }`,
    },
    onAfterBundle(api) {
      api.expectFile("/out/entry.js").not.toContain("9.9.9");
    },
    run: { file: "/out/entry.js", stdout: "undefined undefined" },
  });

  itBundled("bun/ImportMetaRequireOfMissingConstantIsBuildError", {
    target: "bun",
    outdir: "/out",
    files: {
      "/src/entry.ts": `console.log(import.meta.require("./missing.json"));`,
    },
    bundleErrors: {
      "/src/entry.ts": [`Could not resolve: "./missing.json"`],
    },
  });

  // The bundle does not hold these modules. The output keeps each call as written, but CommonJS has `require()`.
  for (const format of ["esm", "iife", "cjs"] as const) {
    itBundled(`bun/ImportMetaRequireOfModuleOutsideTheBundle${format[0].toUpperCase()}${format.slice(1)}`, {
      target: "bun",
      format,
      outdir: "/out",
      external: ["external-pkg"],
      files: {
        "/src/entry.ts": /* ts */ `
          function present() {
            try {
              return import.meta.require("./optional-present.cjs").name;
            } catch (error) {
              return error.code;
            }
          }
          function absent() {
            try {
              return import.meta.require("./optional-absent.cjs").name;
            } catch (error) {
              return error.code;
            }
          }
          if (false) {
            if (import.meta.require("./never.cjs")) var hoisted;
          }
          console.log(
            [
              import.meta.require("external-pkg").name,
              typeof import.meta.require("node:path").sep,
              present(),
              absent(),
              typeof hoisted,
            ].join(" "),
          );
        `,
      },
      runtimeFiles: {
        "/out/node_modules/external-pkg/index.js": `exports.name = "external";`,
        "/out/optional-present.cjs": `exports.name = "present";`,
      },
      onAfterBundle(api) {
        if (format === "cjs") return;
        const js = api.readFile("/out/entry.js");
        for (const written of [
          `import.meta.require("external-pkg")`,
          // The resolver writes the name of a built-in module without the prefix.
          `import.meta.require("path")`,
          `import.meta.require("./optional-present.cjs")`,
          `import.meta.require("./optional-absent.cjs")`,
        ]) {
          expect(js).toContain(written);
        }
        expect(js).not.toContain("__require");
      },
      run: {
        file: "/out/entry.js",
        // In CommonJS, a guarded call of a missing path is what a guarded require() of it is.
        ...(format === "cjs"
          ? { partialStdout: "external string " }
          : { stdout: "external string present MODULE_NOT_FOUND undefined" }),
      },
    });
  }

  // `__require()` of the chunk that holds the runtime finds a path from the directory of that chunk.
  itBundled("bun/ImportMetaRequireOfExternalPathInSplitEntryPoints", {
    target: "bun",
    splitting: true,
    outdir: "/out",
    external: ["*.ext.cjs"],
    entryPoints: ["/src/a/entry.ts", "/src/b/entry.ts"],
    outputPaths: ["/out/a/entry.js", "/out/b/entry.js"],
    files: {
      "/src/a/entry.ts": /* ts */ `
        console.log(import.meta.require("./conf.ext.cjs").name, require("node:path").sep.length);
      `,
      "/src/b/entry.ts": /* ts */ `
        console.log(import.meta.require("./conf.ext.cjs").name, require("node:path").sep.length);
      `,
    },
    runtimeFiles: {
      "/out/a/conf.ext.cjs": `exports.name = "a";`,
      "/out/b/conf.ext.cjs": `exports.name = "b";`,
    },
    onAfterBundle(api) {
      api.expectFile("/out/a/entry.js").toContain(`import.meta.require("./conf.ext.cjs")`);
    },
    run: [
      { file: "/out/a/entry.js", stdout: "a 1" },
      { file: "/out/b/entry.js", stdout: "b 1" },
    ],
  });

  for (const [name, options] of [
    ["Node", { target: "node" }],
    ["Browser", { target: "browser" }],
    // The hashbang makes the entry point a file for bun. The resolver still works for the target of the build.
    ["BrowserWithBunHashbang", { target: "browser", hashbang: true }],
  ] as const) {
    itBundled(`bun/ImportMetaRequireIsNotBundledForTarget${name}`, {
      target: options.target,
      outdir: "/out",
      files: {
        "/src/entry.ts":
          (options.hashbang ? "#!/usr/bin/env bun\n" : "") +
          `console.log(import.meta.require("./data.json"), import.meta.require("fs"));`,
        "/src/data.json": `{ "version": "9.9.9" }`,
      },
      onAfterBundle(api) {
        const js = api.readFile("/out/entry.js");
        expect(js).toContain(`import.meta.require("./data.json")`);
        expect(js).toContain(`import.meta.require("fs")`);
      },
    });
  }

  // A bundle with --splitting loads the chunk of a require() with import.meta.require("./chunk-<hash>.js").
  itBundled("bun/ImportMetaRequireOfChunkIsBundledAgain", {
    target: "bun",
    splitting: true,
    outdir: "/out",
    files: {
      "/entry.ts": /* ts */ `
        import { getTool } from "./registry.ts";
        console.log(getTool().name);
      `,
      "/registry.ts": /* ts */ `
        export function getTool() {
          return require("./tool.ts").Tool;
        }
      `,
      "/tool.ts": `export const Tool = { name: "tool" };`,
    },
    async onAfterBundle(api) {
      api.expectFile("/out/entry.js").toMatch(/import\.meta\.require\("\.\/[^"]+\.js"\)/);
      const again = await Bun.build({
        entrypoints: [api.join("out/entry.js")],
        outdir: api.join("again"),
        target: "bun",
      });
      expect(again.logs).toEqual([]);
      expect(again.outputs.map(output => output.kind)).toEqual(["entry-point"]);
      expect(await again.outputs[0].text()).not.toContain("import.meta.require");
    },
    run: { file: "/again/entry.js", stdout: "tool" },
  });

  if (Bun.version.startsWith("1.4") || Bun.version.startsWith("1.3") || Bun.version.startsWith("1.2")) {
    for (const backend of ["api", "cli"] as const) {
      itBundled("bun/ExportsConditionsDevelopment" + backend.toUpperCase(), {
        files: {
          "src/entry.js": `import 'pkg1'`,
          "node_modules/pkg1/package.json": /* json */ `
        {
          "exports": {
            "development": "./custom1.js",
            "default": "./default.js"
          }
        }
      `,
          "node_modules/pkg1/custom1.js": `console.log('SUCCESS')`,
          "node_modules/pkg1/default.js": `console.log('FAIL')`,
        },
        backend,
        outfile: "out.js",
        define: { "process.env.NODE_ENV": '"development"' },
        run: {
          stdout: "SUCCESS",
        },
      });
      itBundled("bun/ExportsConditionsDevelopmentInProduction" + backend.toUpperCase(), {
        files: {
          "src/entry.js": `import 'pkg1'`,
          "node_modules/pkg1/package.json": /* json */ `
        {
          "exports": {
            "development": "./custom1.js",
            "default": "./default.js"
          }
        }
      `,
          "node_modules/pkg1/custom1.js": `console.log('FAIL')`,
          "node_modules/pkg1/default.js": `console.log('SUCCESS')`,
        },
        backend,
        outfile: "/Users/user/project/out.js",
        define: { "process.env.NODE_ENV": '"production"' },
        run: {
          stdout: "SUCCESS",
        },
      });
    }
  }
});

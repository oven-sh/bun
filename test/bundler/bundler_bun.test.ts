import { Database } from "bun:sqlite";
import { describe, expect } from "bun:test";
import { isWindows } from "harness";
import { type BundlerTestInput, itBundled } from "./expectBundled";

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
  for (const [name, options] of [
    ["cjs", { format: "cjs" }],
    ["iife", { format: "iife" }],
    ["bytecode", { format: "cjs", bytecode: true, outdir: "/out" }],
    ["minified", { format: "cjs", minifyIdentifiers: true, minifySyntax: true, minifyWhitespace: true }],
  ] as const) {
    itBundled(`bun/default-import-of-bun-${name}`, {
      ...options,
      target: "bun",
      files: {
        "/entry.ts": /* js */ `
          import plain, { Glob } from "bun";
          import { default as aliased } from "bun";
          import * as star from "bun";
          import both, * as starOfBoth from "bun";
          import reexported from "./reexport.mjs";
          console.log(plain === Bun, Glob === Bun.Glob, aliased === Bun, star === Bun, reexported === Bun);
          console.log(both === Bun, starOfBoth === Bun);
        `,
        "/reexport.mjs": `export { default } from "bun";`,
      },
      run: { stdout: "true true true true true\ntrue true" },
    });
  }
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
    for (const target of ["bun", "node"] as const) {
      itBundled(`bun/BareImportOfUnknownBuiltinIsKept-${target}-${format}`, {
        target,
        format,
        files: {
          "/entry.js": /* js */ `
            import "node:typo";
            import "node:fs/typo";
            import "bun:typo";

            import "node:fs";
            import "node:test";
            import "bun:fs";
            import "bun:sqlite";
            import "node:sea";
            import "node:test/reporters";
            import { a } from "node:unused";
            import { b } from "bun:unused";
          `,
        },
        onAfterBundle(api) {
          expect(api.readFile("/out.js").match(/".*?"/g)).toEqual([`"node:typo"`, `"node:fs/typo"`, `"bun:typo"`]);
        },
      });
      itBundled(`bun/UnknownBuiltinFromBuildResolveIsKept-${target}-${format}`, {
        target,
        format,
        files: {
          "/entry.js": /* js */ `
            import "node:typo";
            import "bun:typo";

            import "node:fs";
            import "node:pure";
            import { isSea } from "node:sea";
          `,
        },
        plugins(build) {
          build.onResolve({ filter: /pure/ }, ({ path }) => ({ path, external: true, sideEffects: false }));
          build.onResolve({ filter: /^(node|bun):/ }, ({ path, kind, resolveDir, pluginData }) =>
            pluginData ? undefined : build.resolve(path, { kind, resolveDir, pluginData: true }),
          );
        },
        onAfterBundle(api) {
          expect(api.readFile("/out.js").match(/".*?"/g)).toEqual([`"node:typo"`, `"bun:typo"`]);
        },
      });
    }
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
    for (const [name, options, stdout] of [
      ["ByDefault", {}, "production"],
      ["WithAnotherNodeEnv", { define: { "process.env.NODE_ENV": '"staging"' } }, "production"],
      ["WithNodeEnvReadAtRunTime", { define: { "process.env.NODE_ENV": "globalThis.mode" } }, "default"],
      ["InDevelopment", { development: true }, "development"],
      ["WithDevelopmentCondition", { conditions: ["development"] }, "development"],
      // Only the CLI leaves process.env.NODE_ENV in the bundle.
      ["WithEnvDisabled", { dotenv: "disable" }, backend === "cli" ? "default" : "production"],
      // Bun 1.4 matched neither condition for these.
      ["WithProductionDefine", { define: { "process.env.NODE_ENV": '"production"' } }, "default"],
      ...(backend === "cli"
        ? ([
            ["WithProductionNodeEnv", { env: { NODE_ENV: "production" } }, "default"],
            ["WithProductionFlag", { production: true }, "default"],
          ] as const)
        : []),
    ] satisfies (readonly [string, Partial<BundlerTestInput>, string])[]) {
      itBundled("bun/ExportsConditionsProduction" + name + backend.toUpperCase(), {
        files: {
          "src/entry.js": `import 'pkg1'; require('pkg1')`,
          "node_modules/pkg1/package.json": JSON.stringify({
            exports: { production: "./production.js", development: "./development.js", default: "./default.js" },
          }),
          "node_modules/pkg1/production.js": `console.log('production')`,
          "node_modules/pkg1/development.js": `console.log('development')`,
          "node_modules/pkg1/default.js": `console.log('default')`,
        },
        backend,
        ...options,
        run: { stdout },
      });
    }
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
});

import { Database } from "bun:sqlite";
import { describe, expect } from "bun:test";
import { isWindows } from "harness";
import { readdirSync } from "node:fs";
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

  // cjs output for bun (which --bytecode implies) gets the output file's import.meta
  // as the sixth argument of the @bun-cjs wrapper, like esm output gets it natively.
  // It used to inline the source file's paths from the build machine instead.
  const importMetaFiles = {
    "/entry.ts": /* js */ `
      import { basename, dirname } from "node:path";
      import { pathOfDep } from "./lib/dep.cjs";
      var $Bun_import_meta = "user variable";
      function shadowed() {
        let $Bun_import_meta = "shadowed";
        return import.meta.file;
      }
      const { url } = import.meta;
      console.log(
        import.meta.path === Bun.main,
        import.meta.dir === dirname(Bun.main),
        import.meta.file === basename(Bun.main),
        import.meta.url === Bun.pathToFileURL(Bun.main).href,
        import.meta["url"] === url,
        import.meta.filename === Bun.main,
        import.meta.dirname === dirname(Bun.main),
        import.meta.main,
        typeof import.meta,
        import.meta.env.IMPORT_META_PROBE,
        typeof import.meta.resolve,
        import.meta.require("node:path").basename === basename,
        shadowed() === basename(Bun.main),
        $Bun_import_meta,
        pathOfDep() === Bun.main,
        arguments.length,
      );
    `,
    "/lib/dep.cjs": /* js */ `
      exports.pathOfDep = () => import.meta.path;
    `,
  };
  const importMetaStdout =
    "true true true true true true true true object from-env function true true user variable true 6";
  const importMetaEnv = { IMPORT_META_PROBE: "from-env" };
  const expectBytecodeCacheHit = {
    env: { ...importMetaEnv, BUN_JSC_verboseDiskCache: "1" },
    validate({ stderr }: { stderr: string }) {
      expect(stderr).toContain("[Disk Cache] Cache hit for sourceCode");
    },
  };
  const bunCjsWrapper = (pragma: string, arg: string) =>
    `// @bun ${pragma}@bun-cjs\n(function(exports, require, module, __filename, __dirname${arg}) {`;
  for (const variant of ["", "+minify", "+bytecode"] as const) {
    const bytecode = variant === "+bytecode";
    const minify = variant === "+minify";
    itBundled(`bun/ImportMetaFormatCjs${variant}`, {
      target: "bun",
      format: "cjs",
      minifySyntax: minify,
      minifyWhitespace: minify,
      minifyIdentifiers: minify,
      bytecode,
      // --bytecode writes a second file, which the CLI only allows with --outdir.
      ...(bytecode ? { outdir: "/out" } : {}),
      files: importMetaFiles,
      onAfterBundle(api) {
        const out = api.readFile(bytecode ? "/out/entry.js" : "/out.js");
        expect(out).toStartWith(bunCjsWrapper(bytecode ? "@bytecode " : "", ", $Bun_import_meta"));
        expect(out).not.toContain("import.meta");
        // The build directory must not end up in the output.
        expect(out).not.toContain(api.root);
      },
      run: { stdout: importMetaStdout, env: importMetaEnv, ...(bytecode ? expectBytecodeCacheHit : {}) },
    });
  }
  itBundled("bun/ImportMetaFormatCjsUnused", {
    target: "bun",
    format: "cjs",
    files: {
      "/entry.ts": /* js */ `
        import { value } from "./dep.cjs";
        console.log(value, arguments.length);
      `,
      "/dep.cjs": /* js */ `
        exports.value = "no import.meta here";
      `,
    },
    onAfterBundle(api) {
      // The runtime helpers linked into this chunk use import.meta in their
      // source, but cjs output never keeps that part, so the wrapper does not
      // take the argument.
      expect(api.readFile("/out.js")).toStartWith(bunCjsWrapper("", ""));
    },
    run: { stdout: "no import.meta here 5" },
  });
  // The sqlite loader builds its module out of `import.meta.require(...)` itself.
  itBundled("bun/ImportMetaFormatCjsEmbeddedSqlite", {
    target: "bun",
    format: "cjs",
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
        db.exec("insert into messages values ('Hello from cjs!')");
        return db.serialize();
      })(),
    },
    run: { stdout: "Hello from cjs!" },
  });
  // The browser chunk of an HTML import is a module script in any server
  // build, so it keeps `import.meta`. Only bun's server chunk is wrapped.
  for (const target of ["bun", "node"] as const) {
    itBundled(`bun/ImportMetaFormatCjsHtmlImport${target === "bun" ? "" : "+node"}`, {
      target,
      format: "cjs",
      outdir: "/out",
      entryPoints: ["/server.ts"],
      files: {
        "/server.ts": /* js */ `
          import html from "./index.html";
          console.log(typeof html, import.meta.path === Bun.main);
        `,
        "/index.html": `<!DOCTYPE html><html><head><script type="module" src="./client.ts"></script></head><body></body></html>`,
        "/client.ts": /* js */ `
          console.log(typeof import.meta.env, import.meta.url, import.meta);
        `,
      },
      onAfterBundle(api) {
        const server = api.readFile("/out/server.js");
        if (target === "bun") expect(server).toStartWith(bunCjsWrapper("", ", $Bun_import_meta"));
        else expect(server).not.toContain("import.meta");
        const browserChunk = readdirSync(api.outdir).find(name => name !== "server.js" && name.endsWith(".js"))!;
        const browser = api.readFile("/out/" + browserChunk);
        expect(browser).toContain("typeof import.meta.env, import.meta.url, import.meta");
        expect(browser).not.toContain("$Bun_import_meta");
        expect(browser).not.toContain(api.root);
      },
      ...(target === "bun" ? { run: { stdout: "object true" } } : {}),
    });
  }
  // An entry with a bun hashbang is wrapped even in a node build, and it can
  // also be bundled into another entry's chunk, which is not.
  itBundled("bun/ImportMetaFormatCjsHashbangEntryInNodeBuild", {
    target: "node",
    format: "cjs",
    outdir: "/out",
    entryPoints: ["/a.ts", "/b.ts"],
    files: {
      "/a.ts": `#!/usr/bin/env bun\nexport const dir = import.meta.dir;\nconsole.log("a", typeof dir);\n`,
      "/b.ts": `import { dir } from "./a.ts";\nconsole.log("b", typeof dir);\n`,
    },
    onAfterBundle(api) {
      for (const file of ["/out/a.js", "/out/b.js"]) {
        const out = api.readFile(file);
        expect(out).not.toContain("import.meta");
        expect(out).not.toContain("$Bun_import_meta");
      }
    },
    run: [
      { file: "/out/a.js", stdout: "a string" },
      { file: "/out/b.js", stdout: "a string\nb string" },
    ],
  });
  // cjs output for node has no wrapper and no import.meta, so every path property is the source file's path.
  itBundled("bun/ImportMetaFormatCjsForNodeInlinesSourcePaths", {
    target: "node",
    format: "cjs",
    files: {
      "/entry.ts": /* js */ `
        console.log(
          import.meta.filename === import.meta.path,
          import.meta.dirname === import.meta.dir,
          import.meta.url.endsWith("/" + import.meta.file),
          import.meta.file,
        );
      `,
    },
    onAfterBundle(api) {
      expect(api.readFile("/out.js")).not.toContain("import.meta");
    },
    run: { stdout: "true true true entry.ts" },
  });
  // `bun build --compile --bytecode` is the documented production command.
  // `--compile --format=cjs` embeds the same chunk as source.
  for (const bytecode of [true, false]) {
    itBundled(`bun/ImportMetaCompile${bytecode ? "Bytecode" : "FormatCjs"}`, {
      compile: true,
      ...(bytecode ? { bytecode } : { format: "cjs" as const }),
      files: {
        "/entry.ts": /* js */ `
          import { basename, dirname } from "node:path";
          const slashes = (s) => s.replaceAll("\\\\", "/");
          console.log(
            slashes(import.meta.path) === slashes(Bun.main),
            slashes(import.meta.dir) === slashes(dirname(Bun.main)),
            import.meta.file === basename(Bun.main),
            import.meta.url === Bun.pathToFileURL(Bun.main).href,
            import.meta.env.IMPORT_META_PROBE,
            slashes(import.meta.dir),
          );
        `,
      },
      run: {
        stdout: /^true true true true from-env (\/\$bunfs|[A-Z]:\/~BUN)\/root$/,
        ...(bytecode ? expectBytecodeCacheHit : { env: importMetaEnv }),
      },
    });
    // https://github.com/oven-sh/bun/issues/50218
    // The executable must start the worker that was compiled in. With the source
    // path in import.meta.url it ran whatever was at that path when it started.
    itBundled(`bun/ImportMetaCompile${bytecode ? "Bytecode" : "FormatCjs"}WorkerFromOwnUrl`, {
      compile: true,
      ...(bytecode ? { bytecode } : { format: "cjs" as const }),
      files: {
        "/entry.ts": /* js */ `
          import { Worker, isMainThread } from "node:worker_threads";
          console.log(isMainThread ? "main" : "worker", "compiled in");
          if (isMainThread) {
            const worker = new Worker(new URL(import.meta.url));
            worker.on("error", e => console.log("worker error:", e?.message ?? e));
            worker.on("exit", code => console.log("worker exit", code));
          }
        `,
      },
      onAfterBundle(api) {
        api.writeFile("/entry.ts", `console.log("read from disk after the build");`);
      },
      run: { stdout: "main compiled in\nworker compiled in\nworker exit 0" },
    });
  }
  itBundled("bun/ImportMetaCompileBytecodeWorker", {
    backend: "cli",
    compile: true,
    bytecode: true,
    files: {
      "/entry.ts": /* js */ `
        const worker = new Worker(new URL("./worker.ts", import.meta.url));
        worker.onmessage = e => {
          console.log(e.data);
          worker.terminate();
        };
        worker.onerror = e => console.log("error: " + e.message);
      `,
      "/worker.ts": /* js */ `postMessage("compiled in");`,
    },
    entryPointsRaw: ["./entry.ts", "./worker.ts"],
    outfile: "dist/out",
    onAfterBundle(api) {
      api.writeFile("/worker.ts", `postMessage("read from disk after the build");`);
    },
    run: { stdout: "compiled in", file: "dist/out", setCwd: true },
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

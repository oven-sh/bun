import type { BuildConfig, BunPlugin, OnResolveCallback } from "bun";
import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, bunRun, isASAN, isWindows, tempDir } from "harness";
import { AsyncLocalStorage, AsyncResource } from "node:async_hooks";
import { writeFileSync } from "node:fs";
import path, { dirname, join, resolve } from "node:path";
import { unsupported } from "../aot/harness/compiler";
import { itBundled } from "./expectBundled";

describe("bundler", () => {
  const loadFixture = {
    "index.ts": /* ts */ `
      import { foo } from "./foo.magic";
      console.log(foo);
    `,
    "foo.magic": `
      hello world
    `,
    "another_file.ts": `
      export const foo = "foo";
    `,
  };
  const resolveFixture = {
    "index.ts": /* ts */ `
      import { foo } from "./foo.magic";
      console.log(foo);
    `,
    "foo.ts": /* ts */ `
      export const foo = "foo";
    `,
  };

  itBundled("plugin/Resolve", {
    files: resolveFixture,
    // The bundler testing api has a shorthand where the plugins array can be
    // the `setup` function of one plugin.
    plugins(builder) {
      builder.onResolve({ filter: /\.magic$/ }, args => {
        return {
          path: resolve(dirname(args.importer), args.path.replace(/\.magic$/, ".ts")),
        };
      });
    },
    run: {
      stdout: "foo",
    },
  });
  itBundled("plugin/Load", {
    files: loadFixture,
    plugins(builder) {
      builder.onLoad({ filter: /\.magic$/ }, async args => {
        const text = await Bun.file(args.path).text();
        return {
          contents: `export const foo = ${JSON.stringify(text.toUpperCase())};`,
          loader: "ts",
        };
      });
    },
    run: {
      stdout: "HELLO WORLD",
    },
  });
  itBundled("plugin/LoadImplicitLoader", {
    files: loadFixture,
    plugins(builder) {
      builder.onLoad({ filter: /\.magic$/ }, async args => {
        const text = await Bun.file(args.path).text();
        return {
          contents: `export const foo = ${JSON.stringify(text.toUpperCase())};`,
        };
      });
    },
    run: {
      stdout: "HELLO WORLD",
    },
  });

  itBundled("plugin/LoadXmlLoader", {
    files: {
      "/index.ts": /* ts */ `
        import doc from "./data.magic";
        import feed from "./feed.xml";
        console.log(JSON.stringify([doc, feed]));
      `,
      "/data.magic": `<config env="test"><name>app</name></config>`,
      "/feed.xml": `<feed><entry>1</entry><entry>2</entry></feed>`,
    },
    plugins(builder) {
      builder.onLoad({ filter: /\.magic$/ }, async args => ({
        contents: await Bun.file(args.path).text(),
        loader: "xml",
      }));
      // .xml files report their default loader and can rely on it implicitly.
      builder.onLoad({ filter: /\.xml$/ }, async args => {
        if (args.loader !== "xml") throw new Error("expected args.loader to be xml, got " + args.loader);
        return { contents: await Bun.file(args.path).text() };
      });
    },
    run: {
      stdout: '[{"config":{"@env":"test","name":"app"}},{"feed":{"entry":["1","2"]}}]',
    },
  });

  // Load Plugin Errors
  for (const loader of ["constructor", "__proto__"]) {
    itBundled(`plugin/LoadUnknownLoader_${loader}`, {
      files: loadFixture,
      plugins(builder) {
        builder.onLoad({ filter: /\.magic$/ }, () => ({ contents: "", loader: loader as any }));
      },
      bundleErrors: {
        "/foo.magic": [`onLoad() returned the loader "${loader}", which is not supported`],
      },
    });
  }
  itBundled("plugin/LoadThrow", {
    files: loadFixture,
    plugins(builder) {
      builder.onLoad({ filter: /\.magic$/ }, args => {
        throw new Error("error here");
      });
    },
    bundleErrors: {
      "/foo.magic": [`error here`],
    },
  });
  itBundled("plugin/LoadThrowPrimative", {
    files: loadFixture,
    plugins(builder) {
      builder.onLoad({ filter: /\.magic$/ }, args => {
        throw "123";
      });
    },
    bundleErrors: {
      "/foo.magic": [`123`],
    },
  });
  itBundled("plugin/LoadThrowAsync", {
    files: loadFixture,
    plugins(builder) {
      builder.onLoad({ filter: /\.magic$/ }, async args => {
        throw new Error("error here");
      });
    },
    bundleErrors: {
      "/foo.magic": [`error here`],
    },
  });
  itBundled("plugin/LoadThrowPrimativeAsync", {
    files: loadFixture,
    plugins(builder) {
      builder.onLoad({ filter: /\.magic$/ }, async args => {
        throw 123;
      });
    },
    bundleErrors: {
      "/foo.magic": [`123`],
    },
  });
  // A max-length 16-bit rope throws "Out of memory" the first time it's flattened.
  // `external: true` skips the JS-side path checks, which would flatten it first.
  test.concurrent("plugin/fails the build when a returned string can't be flattened", async () => {
    using dir = tempDir("plugin-string-answer-cannot-flatten", {
      "entry.ts": `import { foo } from "./foo.magic"; console.log(foo);`,
      "foo.magic": `hello world`,
      "build.mjs": `
        let huge = "\\u0100";
        for (let i = 0; i < 30; i++) huge = huge + huge + "\\u0100";
        console.log("length=" + (huge.length === 2 ** 31 - 1));

        async function run(name, answer) {
          const { success, logs } = await Bun.build({
            entrypoints: ["./entry.ts"],
            throw: false,
            plugins: [{
              name,
              setup(build) {
                build.onResolve({ filter: /foo\\.magic$/ }, args => {
                  console.log(name + ": resolve returned");
                  return answer.resolve ? answer.resolve(args.path) : undefined;
                });
                build.onLoad({ filter: /\\.magic$/ }, () => {
                  console.log(name + ": load returned");
                  return answer.load ? answer.load() : undefined;
                });
              },
            }],
          });
          const errors = logs.map(l => l.level + " " + JSON.stringify(l.message) + " " + l.position?.file.split(/[\\\\/]/).pop());
          console.log(name + ": success=" + success + " " + errors.join(", "));
        }

        await run("contents", { load: () => ({ contents: huge, loader: "js" }) });
        await run("path", { resolve: () => ({ path: huge, external: true }) });
        await run("namespace", { resolve: path => ({ path, namespace: huge, external: true }) });
        await run("ok", { load: () => ({ contents: "export const foo = 1;", loader: "js" }) });
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect({ stdout, stderr }).toEqual({
      stdout: [
        "length=true",
        "contents: resolve returned",
        "contents: load returned",
        'contents: success=false error "Out of memory" foo.magic',
        "path: resolve returned",
        'path: success=false error "Out of memory" entry.ts',
        "namespace: resolve returned",
        'namespace: success=false error "Out of memory" entry.ts',
        "ok: resolve returned",
        "ok: load returned",
        "ok: success=true ",
        "",
      ].join("\n"),
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });
  itBundled("plugin/ResolveAndLoadDefaultExport", {
    files: {
      "index.ts": /* ts */ `
      import foo from "./foo.magic";
      console.log(foo);
    `,
      "foo.magic": `
      hello world
    `,
    },
    plugins(builder) {
      builder.onResolve({ filter: /\.magic$/ }, async args => {
        return {
          path: path.resolve(args.importer, args.path),
        };
      });
      builder.onLoad({ filter: /\.magic$/ }, async args => {
        return {
          contents: `export default "foo";`,
          loader: "js",
        };
      });
    },
    run: {
      stdout: "foo",
    },
  });

  for (const value of [null, undefined, true, 1, "string", {} as never]) {
    const str = JSON.stringify(value) ?? "undefined";
    itBundled(`plugin/ResolveEntryPointReturns${str.charAt(0).toUpperCase() + str.slice(1)}`, {
      files: {
        "index.ts": /* ts */ `
          console.log("hello world");
        `,
      },
      plugins(builder) {
        builder.onResolve({ filter: /.*/ }, () => {
          return value as never;
        });
      },
      run: {
        stdout: "hello world",
      },
    });
  }

  // The loader that onLoad returns replaces the loader from the file extension.
  itBundled("plugin/ResolveReturnsUndefinedOnLoadToJsKeepsSideEffects", {
    files: {
      "/entry.js": /* js */ `
        import "./setup.txt";
        console.log("entry");
      `,
      "/setup.txt": `console.log("setup.txt ran");`,
    },
    plugins(builder) {
      builder.onResolve({ filter: /.*/ }, () => undefined);
      builder.onLoad({ filter: /\.txt$/ }, async args => ({
        contents: await Bun.file(args.path).text(),
        loader: "js",
      }));
    },
    run: {
      stdout: "setup.txt ran\nentry",
    },
  });

  // Load Plugin Errors
  itBundled("plugin/ResolveThrow", {
    files: resolveFixture,
    plugins(builder) {
      builder.onResolve({ filter: /\.magic$/ }, args => {
        throw new Error("error here");
      });
    },
    bundleErrors: {
      "/index.ts": [`error here`],
    },
  });
  itBundled("plugin/ResolveThrowPrimative", {
    files: resolveFixture,
    plugins(builder) {
      builder.onResolve({ filter: /\.magic$/ }, args => {
        throw "123";
      });
    },
    bundleErrors: {
      "/index.ts": [`123`],
    },
  });
  itBundled("plugin/ResolveThrowAsync", {
    files: resolveFixture,
    plugins(builder) {
      builder.onResolve({ filter: /\.magic$/ }, async args => {
        throw new Error("error here");
      });
    },
    bundleErrors: {
      "/index.ts": [`error here`],
    },
  });
  itBundled("plugin/ResolveThrowPrimativeAsync", {
    files: resolveFixture,
    plugins(builder) {
      builder.onResolve({ filter: /\.magic$/ }, async args => {
        throw 123;
      });
    },
    bundleErrors: {
      "/index.ts": [`123`],
    },
  });

  //
  itBundled("plugin/ResolvePrefix", ({ root }) => {
    let onResolveCount = 0;

    return {
      files: {
        "index.ts": /* ts */ `
        import * as foo from "magic:some_string";
        import * as bar from "./other_file.ts";
        console.log(foo.foo, bar.bar);
      `,
        "foo.ts": /* ts */ `
        export const foo = "foo";
      `,
        "other_file.ts": /* ts */ `
        export const bar = "bar";
      `,
      },
      plugins(builder) {
        builder.onResolve({ filter: /.*/, namespace: "magic" }, args => {
          throw new Error("should not be called. magic: does not make this a namespace");
        });
        builder.onResolve({ filter: /^magic:.*/ }, args => {
          expect(args.path).toBe("magic:some_string");
          expect(args.importer).toBe(path.join(root, "index.ts"));
          expect(args.namespace).toBe("file");
          expect(args.kind).toBe("import-statement");
          onResolveCount++;

          return {
            path: path.resolve(path.dirname(args.importer), "foo.ts"),
          };
        });
      },
      run: {
        stdout: "foo bar",
      },
      onAfterBundle(api) {
        expect(onResolveCount).toBe(1);
      },
    };
  });
  itBundled("plugin/ResolveNamespaceFilterIgnored", ({ root }) => {
    let onResolveCountBad = 0;

    return {
      files: {
        "index.ts": /* ts */ `
          import * as foo from "magic:some_string";
          import * as bar from "./other_file.ts";
          console.log(foo.foo, bar.bar);
        `,
        "foo.ts": /* ts */ `
          export const foo = "foo";
        `,
        "other_file.ts": /* ts */ `
          export const bar = "bar";
        `,
      },
      plugins(builder) {
        // this was being called when it shouldnt
        builder.onResolve({ filter: /.*/, namespace: "magic" }, () => {
          onResolveCountBad++;
          return null as never;
        });
        builder.onResolve({ filter: /magic:some_string/, namespace: "magic" }, () => {
          onResolveCountBad++;
          return null as never;
        });
        builder.onResolve({ filter: /magic:some_string/ }, args => {
          return {
            path: path.resolve(path.dirname(args.importer), "foo.ts"),
          };
        });
      },
      run: {
        stdout: "foo bar",
      },
      onAfterBundle(api) {
        try {
          expect(onResolveCountBad).toBe(0);
        } catch (error) {
          console.error(
            "resolve plugins with namespace constraint should not be called when the namespace is not matched, even if prefix like `magic:`",
          );
          throw error;
        }
      },
    };
  });
  itBundled("plugin/ResolveAndLoadNamespace", ({ root }) => {
    return {
      files: {
        "index.ts": /* ts */ `
          import * as foo from "magic:some_string";
          console.log(foo.foo);
        `,
      },
      plugins(builder) {
        builder.onResolve({ filter: /magic:some_string/ }, args => {
          return {
            path: "namespace_path",
            namespace: "my_namespace",
          };
        });
        // the path given is already resolved, so it should not re-resolve
        builder.onResolve({ filter: /namespace_path/, namespace: "my_namespace" }, args => {
          throw new Error("SHOULD NOT BE CALLED");
        });
        builder.onResolve({ filter: /namespace_path/ }, args => {
          throw new Error("SHOULD NOT BE CALLED");
        });
        builder.onLoad({ filter: /namespace_path/, namespace: "my_namespace" }, args => {
          expect(args.path).toBe("namespace_path");
          expect(args.namespace).toBe("my_namespace");

          return {
            contents: "export const foo = 'foo';",
            loader: "js",
          };
        });
        builder.onLoad({ filter: /.*/, namespace: "my_namespace" }, args => {
          throw new Error("SHOULD NOT BE CALLED");
        });
      },
      run: {
        stdout: "foo",
      },
    };
  });
  // Two plugin namespaces that resolve to the same `path` must stay distinct
  // modules (esbuild's contract: module identity is (namespace, path)).
  itBundled("plugin/NamespaceSamePathDistinctModules", () => {
    const loads: string[] = [];
    return {
      files: {
        "index.ts": /* ts */ `
          import a from "nsa:m";
          import b from "nsb:m";
          console.log(JSON.stringify({ a, b }));
        `,
      },
      plugins(builder) {
        builder.onResolve({ filter: /^nsa:/ }, () => ({ path: "SAMEPATH", namespace: "nsa" }));
        builder.onResolve({ filter: /^nsb:/ }, () => ({ path: "SAMEPATH", namespace: "nsb" }));
        builder.onLoad({ filter: /.*/, namespace: "nsa" }, () => {
          loads.push("nsa");
          return { contents: `export default "FROM_NSA";`, loader: "js" };
        });
        builder.onLoad({ filter: /.*/, namespace: "nsb" }, () => {
          loads.push("nsb");
          return { contents: `export default "FROM_NSB";`, loader: "js" };
        });
      },
      run: {
        stdout: `{"a":"FROM_NSA","b":"FROM_NSB"}`,
      },
      onAfterBundle() {
        expect(loads.sort()).toEqual(["nsa", "nsb"]);
      },
    };
  });
  // A plugin onResolve that returns a `path` equal to a real file on disk but
  // with a custom namespace must go through the namespaced onLoad, not read
  // the disk file.
  itBundled("plugin/NamespaceShadowsDiskFile", ({ root }) => {
    let loaded = false;
    return {
      files: {
        "index.ts": /* ts */ `
          import disk from "./real.ts";
          import virt from "virt:real";
          console.log(JSON.stringify({ disk, virt }));
        `,
        "real.ts": `export default "FROM_DISK";`,
      },
      plugins(builder) {
        builder.onResolve({ filter: /^virt:real$/ }, () => ({
          path: resolve(root, "real.ts"),
          namespace: "virt",
        }));
        builder.onLoad({ filter: /.*/, namespace: "virt" }, () => {
          loaded = true;
          return { contents: `export default "FROM_VIRT";`, loader: "js" };
        });
      },
      run: {
        stdout: `{"disk":"FROM_DISK","virt":"FROM_VIRT"}`,
      },
      onAfterBundle() {
        expect(loaded).toBe(true);
      },
    };
  });
  // Control for NamespaceSamePathDistinctModules: two specifiers that resolve
  // to the SAME (namespace, path) pair are still one module (onLoad fires once,
  // a single evaluation).
  itBundled("plugin/NamespaceSamePathSameNamespaceDedup", () => {
    let loadCount = 0;
    return {
      files: {
        "index.ts": /* ts */ `
          import a from "ns:one";
          import b from "ns:two";
          console.log(a === b, a.tag);
        `,
      },
      plugins(builder) {
        builder.onResolve({ filter: /^ns:/ }, () => ({ path: "SAMEPATH", namespace: "ns" }));
        builder.onLoad({ filter: /.*/, namespace: "ns" }, () => {
          loadCount++;
          return { contents: `export default { tag: "shared" };`, loader: "js" };
        });
      },
      run: {
        stdout: "true shared",
      },
      onAfterBundle() {
        expect(loadCount).toBe(1);
      },
    };
  });
  itBundled("plugin/ResolveAndLoadNamespaceNested", ({ root }) => {
    let counter1 = 0;
    let counter2 = 0;
    return {
      files: {
        "index.ts": /* ts */ `
          import * as foo from "magic:some_string";
          console.log(foo.foo);
        `,
        "foo.ts": /* ts */ `
          export const foo = "foo";
        `,
      },
      plugins(builder) {
        builder.onResolve({ filter: /.*/ }, args => {
          counter1++;
        });
        builder.onResolve({ filter: /magic:some_string/ }, args => {
          return {
            path: "namespace_path",
            namespace: "my_namespace",
          };
        });
        // the path given is already resolved, so it should not re-resolve
        builder.onResolve({ filter: /namespace_path/, namespace: "my_namespace" }, args => {
          throw new Error("SHOULD NOT BE CALLED 1, " + JSON.stringify(args));
        });
        builder.onResolve({ filter: /namespace_path/ }, args => {
          throw new Error("SHOULD NOT BE CALLED 2, " + JSON.stringify(args));
        });
        // load
        builder.onLoad({ filter: /.*/, namespace: "my_namespace" }, args => {
          expect(args.path).toBe("namespace_path");
          expect(args.namespace).toBe("my_namespace");

          return {
            contents: "import 'nested_import';export const foo = 'foo';",
            loader: "js",
          };
        });
        // nested_import should not be resolved as a file namespace
        builder.onResolve({ filter: /nested_import/, namespace: "file" }, args => {
          throw new Error("SHOULD NOT BE CALLED 3, " + JSON.stringify(args));
        });
        builder.onResolve({ filter: /nested_import/, namespace: "my_namespace" }, args => {
          expect(args.path).toBe("nested_import");
          expect(args.namespace).toBe("my_namespace");
          // gonna let this passthrough
          counter2 += 1;
        });
        // but it can be resolved with no namespace filter
        builder.onResolve({ filter: /nested_import/ }, args => {
          expect(args.path).toBe("nested_import");
          expect(args.namespace).toBe("my_namespace");
          return {
            path: root + "/foo.ts",
            namespace: "file",
          };
        });
        builder.onResolve({ filter: /.*/ }, args => {
          // entrypoint should hit this but this is a catch all
          if (args.kind === "import-statement") {
            throw new Error("SHOULD NOT BE CALLED 4, " + JSON.stringify(args));
          }
        });
      },
      run: {
        stdout: "foo",
      },
      onAfterBundle(api) {
        expect(counter1).toBe(3);
        expect(counter2).toBe(1);
      },
    };
  });
  // https://github.com/oven-sh/bun/issues/8994
  itBundled("plugin/LoadResolveDirOfVirtualModule", ({ root }) => {
    const told: unknown[] = [];
    return {
      files: {
        "index.ts": /* ts */ `
          import { text } from "virtual:entry";
          console.log(text);
        `,
        "lib/sub/a.ts": /* ts */ `
          import { b } from "./b";
          export const a = "a " + b;
        `,
        "lib/sub/b.ts": `export const b = "b";`,
        "lib/node_modules/dep/index.js": `export const dep = "dep";`,
      },
      plugins(builder) {
        builder.onResolve({ filter: /^virtual:/ }, () => ({ path: "dir/entry", namespace: "virtual" }));
        builder.onLoad({ filter: /.*/, namespace: "virtual" }, () => ({
          contents: `
            import { a } from "./sub/a";
            import { dep } from "dep";
            export const text = a + " " + dep;
          `,
          loader: "ts",
          resolveDir: join(root, "lib"),
        }));
        builder.onResolve({ filter: /^(\.\/sub\/a|\.\/b|dep)$/ }, ({ path, importer, resolveDir }) => {
          told.push({ path, importer, resolveDir });
        });
      },
      run: {
        stdout: "a b dep",
      },
      onAfterBundle() {
        expect(told.sort((a: any, b: any) => a.path.localeCompare(b.path))).toEqual([
          { path: "./b", importer: join(root, "lib/sub/a.ts"), resolveDir: join(root, "lib/sub") },
          { path: "./sub/a", importer: "dir/entry", resolveDir: join(root, "lib") },
          { path: "dep", importer: "dir/entry", resolveDir: join(root, "lib") },
        ]);
      },
    };
  });
  itBundled("plugin/LoadResolveDirOfFile", ({ root }) => ({
    files: {
      "index.ts": /* ts */ `
        import { where } from "./page.ts";
        import { where as withoutOne } from "./other.ts";
        console.log(where, withoutOne);
      `,
      "page.ts": "this text is not read",
      "other.ts": "this text is not read",
      "where.ts": `export const where = "next to the file";`,
      "elsewhere/where.ts": `export const where = "in resolveDir";`,
    },
    plugins(builder) {
      builder.onLoad({ filter: /page\.ts$/ }, () => ({
        contents: `export { where } from "./where";`,
        loader: "ts",
        resolveDir: join(root, "elsewhere"),
      }));
      builder.onLoad({ filter: /other\.ts$/ }, () => ({
        contents: `export { where } from "./where";`,
        loader: "ts",
        resolveDir: "",
      }));
    },
    run: {
      stdout: "in resolveDir next to the file",
    },
  }));
  test("a relative resolveDir from onLoad is relative to the working directory", async () => {
    using dir = tempDir("plugin-load-resolve-dir", {
      "lib/a.ts": `console.log("from a");`,
      "build.ts": `
        const { outputs } = await Bun.build({
          entrypoints: ["virtual:entry"],
          plugins: [{
            name: "virtual",
            setup(build) {
              build.onResolve({ filter: /^virtual:/ }, () => ({ path: "entry", namespace: "virtual" }));
              build.onLoad({ filter: /.*/, namespace: "virtual" }, () => ({ contents: 'import "./a";', loader: "ts", resolveDir: "lib" }));
            },
          }],
        });
        eval(await outputs[0].text());
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build.ts"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "from a\n", stderr: "", exitCode: 0 });
  });
  test.concurrent.each([
    ["out", { outdir: "out" }],
    ...(unsupported ? [] : [["aot", { compile: { outfile: "./app", aot: true } }] as const]),
  ])("a resolveDir from onLoad is where its imports find in-memory files (%s)", async (kind, options) => {
    using dir = tempDir("plugin-load-resolve-dir-files", {
      "src/a.ts": "this text is not read",
      "build.js": `
        const { join } = require("path");
        const at = path => join(import.meta.dir, path);
        await Bun.build({
          entrypoints: ["./src/a.ts"],
          target: "bun",
          files: {
            [at("lib/b.ts")]: 'export const b = "in resolveDir";',
            [at("src/b.ts")]: 'export const b = "next to the file";',
            [at("lib/only.ts")]: 'export const only = "only there";',
          },
          plugins: [{
            name: "resolveDir",
            setup(build) {
              build.onLoad({ filter: /a\\.ts$/ }, () => ({
                contents: 'import { b } from "./b.ts"; import { only } from "./only.ts"; console.log(b, only);',
                loader: "ts",
                resolveDir: at("lib"),
              }));
            },
          }],
          ...${JSON.stringify(options)},
        });
      `,
    });
    expect(await bunRun(join(String(dir), "build.js"))).toSpawn("");
    const cmd = kind === "aot" ? [join(String(dir), isWindows ? "app.exe" : "app")] : [bunExe(), "out/a.js"];
    await using proc = Bun.spawn({ cmd, env: bunEnv, cwd: String(dir), stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "in resolveDir only there\n", stderr: "", exitCode: 0 });
  });
  test.each([
    ["is not a string", 1, 'onLoad plugins must return an object with "resolveDir" as a string'],
    ["has a null byte", "lib\0other", 'onLoad plugins must return a "resolveDir" without null bytes'],
  ])("a resolveDir from onLoad that %s fails the build", async (_, resolveDir, message) => {
    const { success, logs } = await Bun.build({
      entrypoints: ["virtual:entry"],
      throw: false,
      plugins: [
        {
          name: "virtual",
          setup(build) {
            build.onResolve({ filter: /^virtual:/ }, () => ({ path: "entry", namespace: "virtual" }));
            build.onLoad({ filter: /.*/, namespace: "virtual" }, () => ({
              contents: "",
              loader: "ts",
              resolveDir: resolveDir as any,
            }));
          },
        },
      ],
    });
    expect(logs.map(log => log.message)).toEqual([message]);
    expect(success).toBe(false);
  });
  // https://github.com/oven-sh/bun/issues/50146
  itBundled("plugin/ResolveNamespaceFilterIsForTheImporter", () => {
    const calls: unknown[] = [];
    return {
      files: {
        "index.ts": /* ts */ `
          import { dep } from "virtual:entry";
          console.log(dep);
        `,
      },
      plugins(builder) {
        builder.onResolve({ filter: /^virtual:entry$/ }, () => ({ path: "entry", namespace: "virtual" }));
        builder.onLoad({ filter: /.*/, namespace: "virtual" }, args => ({
          contents: args.path === "entry" ? `export { dep } from "virtual:dep";` : `export const dep = "dep";`,
          loader: "js",
        }));
        builder.onResolve({ filter: /^virtual:dep$/, namespace: "file" }, () => {
          calls.push("file");
        });
        builder.onResolve({ filter: /^virtual:dep$/, namespace: "other" }, () => {
          calls.push("other");
        });
        builder.onResolve({ filter: /^virtual:dep$/, namespace: "virtual" }, ({ path, importer, namespace, kind }) => {
          calls.push({ path, importer, namespace, kind });
          return { path: "dep", namespace: "virtual" };
        });
        builder.onResolve({ filter: /^virtual:dep$/ }, () => {
          calls.push("after the answer");
        });
      },
      run: {
        stdout: "dep",
      },
      onAfterBundle() {
        expect(calls).toEqual([
          { path: "virtual:dep", importer: "entry", namespace: "virtual", kind: "import-statement" },
        ]);
      },
    };
  });
  itBundled("plugin/ResolveCallbacksRunInRegistrationOrderAcrossNamespaces", ({ root }) => {
    const calls: string[] = [];
    return {
      files: {
        "index.ts": /* ts */ `
          import { a } from "ns:module";
          console.log(a);
        `,
        "dep.ts": /* ts */ `
          export const a = "a";
        `,
      },
      plugins: [
        {
          name: "first",
          setup(builder) {
            builder.onResolve({ filter: /^ns:module$/ }, () => ({ path: "module", namespace: "ns" }));
            builder.onLoad({ filter: /.*/, namespace: "ns" }, () => ({
              contents: `export { a } from "dep";`,
              loader: "js",
            }));
            builder.onResolve({ filter: /^dep$/ }, args => {
              calls.push(`1: no namespace, told ${args.namespace}`);
            });
            builder.onResolve({ filter: /^dep$/, namespace: "ns" }, args => {
              calls.push(`2: ns, told ${args.namespace}`);
            });
          },
        },
        {
          name: "second",
          setup(builder) {
            builder.onResolve({ filter: /^dep$/, namespace: "file" }, args => {
              calls.push(`file, told ${args.namespace}`);
            });
            // No namespace in the answer: the module is a file.
            builder.onResolve({ filter: /^dep$/ }, args => {
              calls.push(`3: no namespace, told ${args.namespace}`);
              return { path: path.join(root, "dep.ts") };
            });
            builder.onResolve({ filter: /^dep$/, namespace: "ns" }, args => {
              calls.push(`4: ns, told ${args.namespace}`);
            });
          },
        },
      ],
      run: {
        stdout: "a",
      },
      onAfterBundle() {
        expect(calls).toEqual(["1: no namespace, told ns", "2: ns, told ns", "3: no namespace, told ns"]);
      },
    };
  });
  itBundled("plugin/ResolveNamespaceFollowsEachImporterOfAChain", ({ root }) => {
    const calls: string[] = [];
    return {
      files: {
        "index.ts": /* ts */ `
          import { word } from "first";
          console.log(word);
        `,
        "on-disk.ts": /* ts */ `
          export { word } from "fourth";
        `,
        "word.ts": /* ts */ `
          export const word = "word";
        `,
      },
      plugins(builder) {
        // index.ts -> a:first -> b:second -> on-disk.ts -> word.ts
        const answers: Record<string, { path: string; namespace?: string }> = {
          first: { path: "first", namespace: "a" },
          second: { path: "second", namespace: "b" },
          third: { path: path.join(root, "on-disk.ts") },
          fourth: { path: path.join(root, "word.ts") },
        };
        builder.onLoad({ filter: /.*/, namespace: "a" }, () => ({
          contents: `export { word } from "second";`,
          loader: "js",
        }));
        builder.onLoad({ filter: /.*/, namespace: "b" }, () => ({
          contents: `export { word } from "third";`,
          loader: "js",
        }));
        for (const namespace of ["file", "a", "b"]) {
          builder.onResolve({ filter: /^(first|second|third|fourth)$/, namespace }, args => {
            calls.push(`${args.path} from ${args.importer}: ${namespace} callback, told ${args.namespace}`);
            return answers[args.path];
          });
        }
      },
      run: {
        stdout: "word",
      },
      onAfterBundle() {
        expect(calls).toEqual([
          `first from ${path.join(root, "index.ts")}: file callback, told file`,
          "second from first: a callback, told a",
          "third from second: b callback, told b",
          `fourth from ${path.join(root, "on-disk.ts")}: file callback, told file`,
        ]);
      },
    };
  });
  itBundled("plugin/ResolveFromNamespaceThatPluginsLeaveGoesToTheResolver", ({ root }) => {
    let declined = 0;
    return {
      files: {
        "index.ts": /* ts */ `
          import { a, b } from "ns:module";
          console.log(a, b);
        `,
        "a.ts": /* ts */ `
          export const a = "a";
        `,
        "b.ts": /* ts */ `
          export const b = "b";
        `,
      },
      plugins(builder) {
        builder.onResolve({ filter: /^ns:module$/ }, () => ({ path: "module", namespace: "ns" }));
        builder.onLoad({ filter: /.*/, namespace: "ns" }, () => ({
          contents: `
            export { a } from ${JSON.stringify(path.join(root, "a.ts"))};
            export { b } from ${JSON.stringify(path.join(root, "b.ts"))};
          `,
          loader: "js",
        }));
        // The callback declines a.ts. No filter matches b.ts.
        builder.onResolve({ filter: /a\.ts$/, namespace: "ns" }, () => {
          declined++;
        });
      },
      run: {
        stdout: "a b",
      },
      onAfterBundle() {
        expect(declined).toBe(1);
      },
    };
  });
  // An importer is told with its namespace when an onLoad gave its contents. Every other importer is told as a file.
  itBundled("plugin/ResolveFromModuleThatBunMadeIsToldFileNamespace", ({ root }) => {
    const told: Record<string, string[]> = { events: [], "from-data-url": [] };
    return {
      target: "browser",
      files: {
        "index.ts": /* ts */ `
          import { Readable } from "stream";
          import word from "data:text/javascript,export { default } from 'from-data-url';";
          console.log(typeof Readable, word);
        `,
        "word.ts": /* ts */ `
          export default "word";
        `,
      },
      plugins(builder) {
        // The fallback for "stream" is a module that bun has in it. It requires "events".
        builder.onResolve({ filter: /^(events|from-data-url)$/, namespace: "file" }, args => {
          expect(args.importer.startsWith(root)).toBe(false);
          told[args.path].push(args.namespace);
          if (args.path === "from-data-url") return { path: path.join(root, "word.ts") };
        });
        for (const namespace of ["node", "dataurl"]) {
          builder.onResolve({ filter: /^(events|from-data-url)$/, namespace }, args => {
            throw new Error(`the ${namespace} callback ran for ${args.path}`);
          });
        }
      },
      run: {
        stdout: "function word",
      },
      onAfterBundle() {
        expect({ events: [...new Set(told.events)], "from-data-url": told["from-data-url"] }).toEqual({
          events: ["file"],
          "from-data-url": ["file"],
        });
      },
    };
  });
  // The fallback for "stream" is in the namespace "node" too, but no plugin loads it.
  itBundled("plugin/ResolveFromPluginNamespaceWithTheNameOfOneThatBunUses", () => {
    const calls = new Set<string>();
    return {
      target: "browser",
      files: {
        "index.ts": /* ts */ `
          import { Readable } from "stream";
          import { word } from "own:entry";
          console.log(typeof Readable, word);
        `,
      },
      plugins(builder) {
        builder.onResolve({ filter: /^own:entry$/ }, () => ({ path: "own-entry", namespace: "node" }));
        builder.onLoad({ filter: /^own-/, namespace: "node" }, args => ({
          contents: args.path === "own-entry" ? `export { word } from "own-dep";` : `export const word = "word";`,
          loader: "js",
        }));
        builder.onResolve({ filter: /^(own-dep|events)$/, namespace: "file" }, args => {
          calls.add(`file callback: ${args.path}, told ${args.namespace}`);
        });
        builder.onResolve({ filter: /^(own-dep|events)$/, namespace: "node" }, args => {
          calls.add(`node callback: ${args.path}, told ${args.namespace}`);
          if (args.path === "own-dep") return { path: "own-dep", namespace: "node" };
        });
      },
      run: {
        stdout: "function word",
      },
      onAfterBundle() {
        expect([...calls].sort()).toEqual(["file callback: events, told file", "node callback: own-dep, told node"]);
      },
    };
  });
  // Like esbuild, an external import is printed with the path that onResolve returned.
  itBundled("plugin/ResolveExternalRewritesPath", {
    files: {
      "index.ts": /* ts */ `
        import React from "react";
        import { createRoot } from "react-dom/client";
        export { h } from "preact";
        export * from "mobx";
        console.log(React, createRoot, await import("lodash"));
      `,
    },
    plugins(builder) {
      builder.onResolve({ filter: /^(react|react-dom\/client|preact|mobx|lodash)$/ }, args => {
        return { path: "https://esm.sh/" + args.path, external: true };
      });
    },
    onAfterBundle(api) {
      const contents = api.readFile("/out.js");
      expect(contents).toContain(`from "https://esm.sh/react"`);
      expect(contents).toContain(`from "https://esm.sh/react-dom/client"`);
      expect(contents).toContain(`from "https://esm.sh/preact"`);
      expect(contents).toContain(`from "https://esm.sh/mobx"`);
      expect(contents).toContain(`import("https://esm.sh/lodash")`);
      for (const original of ["react", "react-dom/client", "preact", "mobx", "lodash"]) {
        expect(contents).not.toContain(`"${original}"`);
      }
    },
  });
  itBundled("plugin/ResolveExternalRewritesPathRequire", {
    files: {
      "index.ts": /* ts */ `
        const React = require("react");
        console.log(React);
      `,
    },
    format: "cjs",
    plugins(builder) {
      builder.onResolve({ filter: /^react$/ }, () => {
        return { path: "./vendor/react.cjs", external: true };
      });
    },
    onAfterBundle(api) {
      const contents = api.readFile("/out.js");
      expect(contents).toContain(`require("./vendor/react.cjs")`);
      expect(contents).not.toContain(`require("react")`);
    },
  });
  for (const format of ["esm", "cjs"] as const) {
    itBundled(`plugin/ResolveExternalRewritesRelativeImport_${format}`, {
      files: {
        "/a.js": /* js */ `
          import { v } from "./b.js";
          console.log(v);
        `,
        "/b.js": `export const v = "bundled";`,
      },
      target: "bun",
      format,
      plugins(builder) {
        builder.onResolve({ filter: /b\.js$/ }, () => {
          return { path: "/somewhere/else/b.js", external: true };
        });
      },
      onAfterBundle(api) {
        const contents = api.readFile("/out.js");
        expect(contents).toContain(
          format === "esm" ? `import { v } from "/somewhere/else/b.js";` : `require("/somewhere/else/b.js")`,
        );
        expect(contents).not.toContain(`"./b.js"`);
        expect(contents).not.toContain(`"bundled"`);
      },
    });
  }
  // rewriteExternalWithNamespace and rewriteExternalWithoutNamespace in
  // https://github.com/evanw/esbuild/blob/f6058f8364fe7ab91ca57a83e02577ed74c9cae4/scripts/plugin-tests.js#L680-L728
  for (const namespace of ["for-testing", undefined]) {
    itBundled(`plugin/RewriteExternal${namespace ? "WithNamespace" : "WithoutNamespace"}`, {
      files: {
        "/in.js": /* js */ `
          import { exists } from "extern";
          export default exists;
        `,
        "/check.js": /* js */ `
          const fs = require("fs");
          console.log(require("./out.js").default === fs.exists);
        `,
      },
      format: "cjs",
      plugins(builder) {
        builder.onResolve({ filter: /^extern$/ }, () => {
          return { path: "fs", external: true, namespace };
        });
      },
      run: {
        file: "/check.js",
        stdout: "true",
      },
    });
  }
  itBundled("plugin/ResolveOverrideFile", ({ root }) => {
    return {
      files: {
        "index.ts": /* ts */ `
          import * as foo from "./foo.ts";
          console.log(foo.foo);
        `,
        "foo.ts": /* ts */ `
          export const foo = "FAILED";
        `,
        "bar.ts": /* ts */ `
          export const foo = "foo";
        `,
      },
      plugins(builder) {
        builder.onResolve({ filter: /foo.ts$/ }, args => {
          return {
            path: root + "/bar.ts",
          };
        });
      },
      run: {
        stdout: "foo",
      },
    };
  });
  itBundled("plugin/ResolveOnceWhenSameFile", ({ root }) => {
    let onResolveCount = 0;
    return {
      todo: true,
      files: {
        "index.ts": /* ts */ `
          import * as foo from "./foo.ts";
          import * as foo2 from "./foo.ts";
          console.log(foo.foo, foo2.foo);
        `,
        "foo.ts": /* ts */ `
          export const foo = "FAILED";
        `,
        "bar.ts": /* ts */ `
          export const foo = "this string should exist once";
        `,
      },
      plugins(builder) {
        builder.onResolve({ filter: /foo.ts$/ }, args => {
          onResolveCount++;
          return {
            path: root + "/bar.ts",
          };
        });
      },
      run: {
        stdout: "this string should exist once this string should exist once",
      },
      onAfterBundle(api) {
        expect(onResolveCount).toBe(1);
        const contents = api.readFile("/out.js");
        expect([...contents.matchAll(/this string should exist once/g)].length).toBe(1);
      },
    };
  });
  itBundled("plugin/ResolveTwoImportsSeparateFiles", ({ root }) => {
    let onResolveCount = 0;
    let importers: string[] = [];
    return {
      files: {
        "index.ts": /* ts */ `
          import * as foo from "./one.ts";
          import * as bar from "./two.ts";
          console.log(foo.foo, bar.bar);
        `,
        "one.ts": /* ts */ `
          import * as imported from "./foo.ts";
          export const foo = imported.foo;
        `,
        "two.ts": /* ts */ `
          import * as imported from "./foo.ts";
          export const bar = imported.foo;
        `,
        "bar.ts": /* ts */ `
          export const foo = "this string should exist once";
        `,
      },
      plugins(builder) {
        builder.onResolve({ filter: /foo.ts$/ }, args => {
          importers.push(args.importer);
          onResolveCount++;
          return {
            path: root + "/bar.ts",
          };
        });
      },
      run: {
        stdout: "this string should exist once this string should exist once",
      },
      onAfterBundle(api) {
        expect(importers.sort()).toEqual([path.join(root, "one.ts"), path.join(root, "two.ts")].sort());
        expect(onResolveCount).toBe(2);
        const contents = api.readFile("/out.js");
        expect([...contents.matchAll(/this string should exist once/g)].length).toBe(1);
      },
    };
  });
  itBundled("plugin/ManyFiles", ({ root }) => {
    const FILES = process.platform === "win32" ? 50 : 200; // windows is slower at this
    const create = (fn: (i: number) => string) => new Array(FILES).fill(0).map((_, i) => fn(i));

    let onResolveCount = 0;
    let importers: string[] = [];
    return {
      files: {
        "index.ts": /* ts */ `
          ${create(i => `import * as foo${i} from "./${i}.magic";`).join("\n")}
          ${create(i => `console.log(foo${i}.foo);`).join("\n")}
        `,
      },
      plugins(builder) {
        builder.onResolve({ filter: /\.magic$/ }, async args => {
          importers.push(args.importer);
          onResolveCount++;
          return {
            path: args.path,
            namespace: "magic",
          };
        });
        builder.onLoad({ filter: /\.magic$/, namespace: "magic" }, async args => {
          return {
            contents: `export const foo = "${args.path}";`,
            loader: "js",
          };
        });
      },
      run: {
        stdout: create(i => `./${i}.magic`).join("\n"),
      },
      onAfterBundle(api) {},
    };
  });
  itBundled("plugin/TwoPluginBug", ({ root }) => {
    return {
      files: {
        "index.ts": /* ts */ `
          import { foo } from "plugin1";
          console.log(foo);
        `,
      },
      plugins: [
        {
          name: "1",
          setup(builder) {
            builder.onResolve({ filter: /plugin1/ }, args => {
              return {
                path: "plugin1",
                namespace: "plugin1",
              };
            });
            builder.onLoad({ filter: /plugin1/, namespace: "plugin1" }, args => {
              return {
                contents: "export * from 'plugin2';",
                loader: "js",
              };
            });
          },
        },
        {
          name: "2",
          setup(builder) {
            builder.onResolve({ filter: /plugin2/ }, args => {
              return {
                path: "plugin2",
                namespace: "plugin2",
              };
            });
            builder.onLoad({ filter: /plugin2/, namespace: "plugin2" }, args => {
              return {
                contents: "export const foo = 'foo';",
                loader: "js",
              };
            });
          },
        },
      ],
      run: {
        stdout: "foo",
      },
    };
  });
  itBundled("plugin/LoadCalledOnce", ({ root }) => {
    let resolveCount = 0;
    let loadCount = 0;
    return {
      files: {
        "index.ts": /* ts */ `
          import { foo } from "plugin:first";
          import { foo as foo2 } from "plugin:second";
          import { foo as foo3 } from "plugin:third";
          console.log(foo === foo2, foo === foo3);
        `,
      },
      plugins: [
        {
          name: "1",
          setup(builder) {
            builder.onResolve({ filter: /^plugin:/ }, args => {
              resolveCount++;
              return {
                path: "plugin",
                namespace: "plugin",
              };
            });
            builder.onLoad({ filter: /^plugin$/, namespace: "plugin" }, args => {
              loadCount++;
              return {
                contents: "export const foo = { };",
                loader: "js",
              };
            });
          },
        },
      ],
      run: {
        stdout: "true true",
      },
      onAfterBundle(api) {
        expect(resolveCount).toBe(3);
        expect(loadCount).toBe(1);
      },
    };
  });
  itBundled("plugin/ResolveManySegfault", ({ root }) => {
    let resolveCount = 0;
    let loadCount = 0;
    return {
      files: {
        "index.ts": /* ts */ `
          import { foo as foo1 } from "plugin:100";
          console.log(foo1);
        `,
      },
      plugins: [
        {
          name: "1",
          setup(builder) {
            builder.onResolve({ filter: /^plugin:/ }, args => {
              resolveCount++;
              return {
                path: args.path,
                namespace: "plugin",
              };
            });
            builder.onLoad({ filter: /^plugin:/, namespace: "plugin" }, args => {
              loadCount++;
              const number = parseInt(args.path.replace("plugin:", ""));
              if (number > 1) {
                const numberOfImports = number > 100 ? 100 : number;
                const imports = Array.from({ length: numberOfImports })
                  .map((_, i) => `import { foo as foo${i} } from "plugin:${number - i - 1}";`)
                  .join("\n");
                const exports = `export const foo = ${Array.from({ length: numberOfImports })
                  .map((_, i) => `foo${i}`)
                  .join(" + ")};`;
                return {
                  contents: `${imports}\n${exports}`,
                  loader: "js",
                };
              } else {
                return {
                  contents: `export const foo = 1;`,
                  loader: "js",
                };
              }
            });
          },
        },
      ],
      run: true,
      onAfterBundle(api) {
        expect(resolveCount).toBe(5050);
        expect(loadCount).toBe(101);
      },
      timeoutScale: 3,
    };
  });
  // itBundled("plugin/ManyPlugins", ({ root }) => {
  //   const pluginCount = 4000;
  //   let resolveCount = 0;
  //   let loadCount = 0;
  //   return {
  //     files: {
  //       "index.ts": /* ts */ `
  //         import { foo as foo1 } from "plugin1:file";
  //         import { foo as foo2 } from "plugin4000:file";
  //         console.log(foo1, foo2);
  //       `,
  //     },
  //     plugins: Array.from({ length: pluginCount }).map((_, i) => ({
  //       name: `${i}`,
  //       setup(builder) {
  //         builder.onResolve({ filter: new RegExp(`^plugin${i}:file$`) }, args => {
  //           resolveCount++;
  //           return {
  //             path: `plugin${i}:file`,
  //             namespace: `plugin${i}`,
  //           };
  //         });
  //         builder.onLoad({ filter: new RegExp(`^plugin${i}:file$`), namespace: `plugin${i}` }, args => {
  //           loadCount++;
  //           return {
  //             contents: `export const foo = ${i};`,
  //             loader: "js",
  //           };
  //         });
  //       },
  //     })),
  //     run: {
  //       stdout: `${pluginCount - 1} ${pluginCount - 1}`,
  //     },
  //     onAfterBundle(api) {
  //       expect(resolveCount).toBe(pluginCount * 2);
  //       expect(loadCount).toBe(pluginCount);
  //     },
  //   };
  // });
  itBundled("plugin/NamespaceOnLoadBug", () => {
    return {
      files: {
        "index.ts": /* ts */ `
          import { foo } from "plugin:file";
          console.log(foo);
        `,
      },
      plugins(build) {
        build.onResolve({ filter: /^plugin:/ }, args => {
          return {
            path: args.path,
            namespace: "this",
          };
        });
        build.onLoad({ filter: /.*/, namespace: "that" }, args => {
          return {
            contents: "export const foo = 'FAILED';",
            loader: "js",
          };
        });
        build.onLoad({ filter: /.*/, namespace: "this" }, args => {
          return {
            contents: `export const foo = '${args.namespace}';`,
            loader: "js",
          };
        });
      },
      run: { stdout: "this" },
    };
  });
  itBundled("plugin/EntrypointResolve", ({ root }) => {
    return {
      todo: true,
      files: {},
      entryPointsRaw: ["plugin"],
      plugins(build) {
        build.onResolve({ filter: /^plugin$/ }, args => {
          expect(args.path).toBe("plugin");
          expect(args.importer).toBe("");
          expect(args.kind).toBe("entry-point-build");
          expect(args.namespace).toBe("");
          // expect(args.pluginData).toEqual(undefined);
          // expect(args.resolveDir).toEqual(root);
          return {
            path: args.path,
            namespace: "plugin",
          };
        });
        build.onLoad({ filter: /.*/, namespace: "plugin" }, args => {
          console.log(args);
          return {
            contents: `console.log("it works")`,
          };
        });
      },
      run: {
        file: "./out/plugin.js",
        stdout: "it works",
      },
    };
  });
  itBundled("plugin/Options", ({ getConfigRef }) => {
    return {
      files: {
        "index.ts": /* ts */ `
          console.log("it works");
        `,
      },
      entryPoints: ["./index.ts"],
      plugins(build) {
        expect(build.config).toBe(getConfigRef() as typeof build.config);
      },
    };
  });
  itBundled("plugin/ESBuildInitialOptions", ({ root }) => {
    return {
      files: {
        "index.ts": /* ts */ `
          console.log("it works");
        `,
      },
      external: ["esbuild"],
      entryPoints: ["./index.ts"],
      backend: "api",
      plugins(build) {
        const opts = (build as any).initialOptions;
        expect(opts.bundle).toEqual(true);
        expect(opts.entryPoints).toEqual([join(root, "index.ts")]);
        expect(opts.external).toEqual(["esbuild"]);
        expect(opts.format).toEqual("esm");
        expect(opts.minify).toEqual(false);
        expect(opts.minifyIdentifiers).toEqual(undefined);
        expect(opts.minifySyntax).toEqual(undefined);
        expect(opts.minifyWhitespace).toEqual(undefined);
        expect(opts.outdir).toEqual(root);
        expect(opts.platform).toEqual("browser");
        expect(opts.sourcemap).toEqual(undefined);
      },
    };
  });

  itBundled("plugin/FileLoaderWithCustomContents", {
    files: {
      "index.html": /* html */ `
        <!DOCTYPE html>
        <html>
          <head>
            <title>Test</title>
          </head>
          <body>
            <img src="./image.jpeg" />
            <script src="./script.js"></script>
          </body>
        </html>
      `,
      "script.js": /* js */ `
        console.log("Script loaded");
      `,
      "image.jpeg": "actual image data would be here",
    },
    entryPoints: ["./index.html"],
    outdir: "/out",
    plugins(build) {
      // This plugin intercepts .jpeg files and returns them with custom contents
      // This previously caused a crash because additional_files wasn't populated
      build.onLoad({ filter: /\.jpe?g$/ }, async args => {
        return {
          loader: "file",
          contents: "custom image contents",
        };
      });
    },
    onAfterBundle(api) {
      const [, src] = api.readFile("out/index.html").match(/<img src="(.*?)"/)!;
      expect(src).toMatch(/^\.\/image-\w+\.jpeg$/);
      api.expectFile(join("out", src)).toBe("custom image contents");
    },
  });

  itBundled("plugin/FileLoaderMultipleAssets", {
    files: {
      "index.js": /* js */ `
        import imgUrl from "./image.png";
        import wasmUrl from "./module.wasm";
        console.log(imgUrl, wasmUrl);
      `,
      "image.png": "png data",
      "module.wasm": "wasm data",
    },
    entryPoints: ["./index.js"],
    outdir: "/out",
    plugins(build) {
      // Test multiple file types with custom contents
      build.onLoad({ filter: /\.(png|wasm)$/ }, async args => {
        const ext = args.path.split(".").pop();
        return {
          loader: "file",
          contents: `custom ${ext} contents`,
        };
      });
    },
    run: {
      stdout: /^\.\/image-\w+\.png \.\/module-\w+\.wasm$/,
    },
    onAfterBundle(api) {
      const assets = api.readFile("out/index.js").match(/\.\/[\w-]+\.(png|wasm)/g)!;
      expect(assets.map(asset => api.readFile(join("out", asset)))).toEqual([
        "custom png contents",
        "custom wasm contents",
      ]);
    },
  });

  test.concurrent("plugin/onLoad that returns nothing for an asset leaves it to the file loader", async () => {
    using dir = tempDir("plugin-onload-declines-asset", {
      "index.ts": `
        import logo from "./logo.png";
        console.log(logo);
      `,
      "logo.png": "png bytes",
      "build.mjs": `
        import { basename } from "node:path";
        const result = await Bun.build({
          entrypoints: ["./index.ts"],
          outdir: "./out",
          naming: { asset: "[name].[ext]" },
          plugins: [
            {
              name: "yaml-only",
              setup(build) {
                build.onLoad({ filter: /.*/ }, args =>
                  args.path.endsWith(".yaml") ? { contents: "export default 1", loader: "js" } : undefined,
                );
              },
            },
          ],
        });
        console.log(result.outputs.map(output => output.kind + " " + basename(output.path)).sort().join("\\n"));
        console.log(await Bun.file("./out/logo.png").text());
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout).toBe("asset logo.png\nentry-point index.js\npng bytes\n");
    expect(exitCode).toBe(0);
  });

  describe("esbuild's plugin API", () => {
    async function build(
      files: Record<string, string>,
      setup: (build: Bun.PluginBuilder, root: string) => unknown,
      config: Partial<Bun.BuildConfig> = {},
    ) {
      using dir = tempDir("plugin-api", files);
      const root = String(dir);
      const result = await Bun.build({
        entrypoints: [join(root, Object.keys(files)[0])],
        plugins: [{ name: "plugin", setup: build => void setup(build, root) }],
        minify: { whitespace: true },
        throw: false,
        ...config,
      });
      return {
        success: result.success,
        logs: result.logs.map(({ level, message, position }) =>
          [position && `${path.basename(position.file)}:${position.line}:${position.column}`, level, message]
            .filter(Boolean)
            .join(" ")
            .replaceAll(path.basename(root), "root"),
        ),
        code: (await result.outputs[0]?.text())?.trim().replaceAll(path.basename(root), "root"),
      };
    }

    describe.each([
      ["onStart", [], ""],
      ["onResolve", [{ filter: /dep/ }], "entry.js:1:8 "],
      ["onLoad", [{ filter: /dep\.js$/ }], "dep.js:0:0 "],
      ["onEnd", [], ""],
    ] as const)("messages from %s", (hook, options, at) => {
      const files = { "entry.js": `import "./dep.js"`, "dep.js": `dep()` };
      const returning = (callback: () => unknown) => (build: any) => build[hook](...options, callback);

      test.each([
        ["returned", (result: object) => result],
        ["fulfilled", async (result: object) => result],
        ["pending", (result: object) => new Promise(resolve => setImmediate(resolve, result))],
      ])("%s", async (_, wrap) => {
        const warnings = [{ text: "a" }, "é"];
        const logs = [`${at}warn a`, `${at}warn é`];
        expect(
          await build(
            files,
            returning(() => wrap({ errors: [], warnings })),
          ),
        ).toEqual({ success: true, logs, code: "dep();" });

        const errors = [new Error("c"), { text: "d", location: { file: "x.vue", line: 2, column: 3 } }];
        expect(
          await build(
            files,
            returning(() => wrap({ errors, warnings })),
          ),
        ).toEqual({
          success: false,
          logs: [...logs, `${at}error c`, "x.vue:2:4 error d"],
          code: hook === "onEnd" ? "dep();" : undefined,
        });
      });

      test("an error rejects", async () => {
        const location = { file: "x", line: -Infinity, column: 1e300, length: NaN, lineText: "line" };
        const errors = [{ text: "a", location, notes: [{ text: "b" }] }];
        const error = await build(
          files,
          returning(() => ({ errors })),
          { throw: true },
        ).catch(error => error);
        expect(error).toBeInstanceOf(AggregateError);
        expect(error.errors.map((error: any) => [error.message, error.notes[0].message])).toEqual([["a", "b"]]);
        expect(Bun.inspect(error.errors[0])).toContain("line");
      });

      test("a warning of another shape does not fail the build", async () => {
        const warnings = [{ message: "a", location: "x:1:2", notes: "x" }, { text: "b", notes: ["x", null] }, null, []];
        expect(
          await build(
            files,
            returning(() => ({ warnings })),
          ),
        ).toEqual({ success: true, logs: [`${at}warn a`, `${at}warn b`, `${at}warn`, `${at}warn`], code: "dep();" });
      });

      test("what is not an array is ignored", async () => {
        const result = { errors: 1, warnings() {}, contents: "dep()" };
        expect(
          await build(
            files,
            returning(() => result),
          ),
        ).toEqual({ success: true, logs: [], code: "dep();" });
      });
    });

    test.each(["valid()", "invalid("])("onDispose runs after onEnd: %s", async code => {
      const events: string[] = [];
      const { promise, resolve } = Promise.withResolvers<void>();
      await build({ "entry.js": code }, build => {
        build.onDispose(() => void events.push("dispose")).onDispose(resolve);
        build.onEnd(async () => {
          await Bun.sleep(1);
          events.push("end");
        });
      });
      await promise;
      expect(events).toEqual(["end", "dispose"]);
    });

    describe.each([false, true])("onDispose runs if the build cannot start (async setup: %p)", isAsync => {
      const fail = () => {
        throw new Error("failed");
      };
      test.each<[string, any, string]>([
        ["setup throws", fail, "failed"],
        ["setup rejects", async () => fail(), "failed"],
        ["onStart throws", build => build.onStart(fail), "failed"],
        ["onStart rejects", build => build.onStart(async () => fail()), "failed"],
        ["a plugin is invalid", undefined, "Expected plugin to have a setup() function"],
        ["an option is invalid", build => (build.config.format = "other"), "format must be one of"],
      ])("%s", async (_, setup, message) => {
        const events: string[] = [];
        const { promise, resolve } = Promise.withResolvers<void>();
        const first = (build: Bun.PluginBuilder) => {
          build.onStart(() => Bun.sleep(5).then(() => void events.push("started")));
          build.onDispose(() => void events.push("dispose")).onDispose(resolve);
          if (isAsync) return new Promise<void>(setImmediate);
        };
        const plugins = [first, setup].map(setup => ({ name: "plugin", setup }));
        await expect(Promise.try(() => Bun.build({ entrypoints: [import.meta.path], plugins }))).rejects.toThrow(
          message,
        );
        await promise;
        expect(events).toEqual(["started", "dispose"]);
      });
    });

    test("sideEffects: false", async () => {
      const entry = `import a from "pure"; import "impure"; import b from "pure-external"; import "impure-external"; import c from "pure-used"; c()`;
      const result = await build({ "entry.js": entry }, build => {
        build.onResolve({ filter: /^(im)?pure/ }, ({ path }) => ({
          path,
          namespace: "ns",
          external: path.endsWith("external"),
          sideEffects: path.startsWith("impure"),
        }));
        build.onLoad({ filter: /./, namespace: "ns" }, ({ path }) => ({
          contents: `ran("${path}"); export default 1`,
        }));
      });
      expect(result.code!.match(/".*?"/g)).toEqual([`"impure"`, `"impure-external"`, `"pure-used"`]);
    });

    test("suffix", async () => {
      const files = {
        "entry.js": `import "to?a"; import "to#b"; import "./dep.js?c"; import "./dep.js?a"; import "./dep.js"`,
        "dep.js": ``,
      };
      const setup = (build: Bun.PluginBuilder, root: string) => {
        build.onResolve({ filter: /^to/ }, args => ({ path: join(root, "dep.js"), suffix: args.path.slice(2) }));
        build.onLoad({ filter: /dep\.js$/ }, args => ({ contents: `dep("${args.suffix}")` }));
      };
      expect((await build(files, setup)).code).toBe(`dep("?a");dep("#b");dep("?c");dep("");`);
      expect((await build({ "entry.js": `import "to%"` }, setup)).logs).toEqual([
        `entry.js:0:0 error onResolve plugin "suffix" must be a string that starts with "?" or "#"`,
      ]);
    });

    test("a backslash in a suffix is not a separator", async () => {
      const suffix = "?from=a\\b";
      const { code } = await build({ "entry.js": `import "to"`, "dep.js": `` }, (build, root) => {
        build.onResolve({ filter: /^to$/ }, () => ({ path: join(root, "dep.js"), suffix, pluginData: 1 }));
        build.onLoad({ filter: /dep\.js$/ }, args => ({
          contents: `dep(${JSON.stringify(args.suffix)},${args.pluginData})`,
        }));
      });
      expect(code).toBe(`dep(${JSON.stringify(suffix)},1);`);
    });

    test("a suffix does not pick a loader", async () => {
      const setup = (build: Bun.PluginBuilder, root: string) => {
        build.onResolve({ filter: /^to$/ }, () => ({ path: join(root, "dep.js"), suffix: "?raw" }));
        build.onLoad({ filter: /\.lang$/ }, () => ({ contents: `compiled()`, loader: "js" }));
      };
      expect((await build({ "entry.js": `import "to"`, "dep.js": `dep()` }, setup)).code).toBe(`dep();`);
      expect((await build({ "entry.js": `import "./a.lang?raw"`, "a.lang": `` }, setup)).logs).toEqual([
        `entry.js:1:8 error Could not resolve: "./a.lang?raw"`,
      ]);
    });

    test.each([
      ["a.module.css", "?x", ["name"]],
      ["a.css", "?x.module.css", []],
    ])("the suffix of %s%s does not decide whether it is a CSS module", async (file, suffix, names) => {
      const { code } = await build(
        { "entry.js": `import styles from "to"; done(Object.keys(styles))`, [file]: `.name { top: 0 }` },
        (build, root) => build.onResolve({ filter: /^to$/ }, () => ({ path: join(root, file), suffix })),
      );
      expect(await new Promise(done => new Function("done", code!)(done))).toEqual(names);
    });

    test.each([
      ["copy", "?#iefix", "./font.eot?#iefix"],
      ["dataurl", "#x", "data:application/vnd.ms-fontobject,font#x"],
    ] as const)("suffix in url() with the %s loader", async (loader, suffix, url) => {
      const { code } = await build(
        { "entry.css": `a { background: url(to-a) } b { cursor: url(to-b), auto }`, "font.eot": `font` },
        (build, root) => build.onResolve({ filter: /^to/ }, () => ({ path: join(root, "font.eot"), suffix })),
        { loader: { ".eot": loader }, naming: { asset: "[name].[ext]" } },
      );
      expect([...code!.matchAll(/url\("?(.*?)"?\)/g)].map(match => match[1])).toEqual([url, url]);
    });

    test("onResolve without a path", async () => {
      const result = await build(
        { "entry.js": `import "./a.js"; import "./b.js"`, "a.js": `a()`, "b.js": `b()` },
        build => {
          build.onResolve({ filter: /^\.\/a/ }, () => ({ external: true }));
          build.onResolve({ filter: /^\.\/b/ }, () => ({ namespace: "ns" }));
        },
      );
      expect(result).toEqual({
        success: true,
        logs: [`entry.js:1:25 warn Returning "namespace" doesn't do anything when "path" is empty`],
        code: `import"./a.js";b();`,
      });
    });

    test("external with an undefined path leaves the import to the bundler", async () => {
      const urls: Record<string, string> = { pkg: "https://example.com/pkg.js" };
      const result = await build({ "entry.js": `import "pkg"; import "./a.js"`, "a.js": `a()` }, build => {
        build.onResolve({ filter: /./ }, ({ path }) => ({ path: urls[path], external: true }));
      });
      expect(result).toEqual({ success: true, logs: [], code: `import"https://example.com/pkg.js";a();` });
    });

    test("external without a path does not apply to an entry point", async () => {
      const result = await build({ "entry.js": `import "pkg"` }, build => {
        build.onResolve({ filter: /^[^.]/ }, () => ({ external: true }));
      });
      expect(result).toEqual({ success: true, logs: [], code: `import"pkg";` });
    });

    test.each([
      ["./a.json", "./b.json", `import"./b.json"with{type:"json"};`],
      ["./a.json", "./a.json?v=1.2", `import"./a.json?v=1.2";`],
      ["./a.json", "./a.json?module", `import"./a.json?module";`],
      ["./a.json", "./a.json#b", `import"./a.json#b"with{type:"json"};`],
      ["pkg/a", "./a.json", `import"./a.json"with{type:"json"};`],
      ["pkg/a", "pkg/a", `import"pkg/a"with{type:"json"};`],
      ["./a.json", "./b.js", `import"./b.js";`],
      ["./a.json", "./b.js?from=a.json", `import"./b.js?from=a.json";`],
    ])("the attributes of the external %s once it is %s", async (specifier, path, code) => {
      const result = await build({ "entry.js": `import "${specifier}" with { type: "json" }` }, build => {
        build.onResolve({ filter: /\/a(\.json)?$/ }, () => ({ path, external: true }));
      });
      expect(result).toEqual({ success: true, logs: [], code });
    });

    test("args.kind in CSS", async () => {
      const kinds: Record<string, string> = {};
      const css = `@import "a"; @import "b" supports(display: grid); .x { composes: y from "c"; background: url(d) }`;
      await build({ "entry.module.css": css }, build => {
        build.onResolve({ filter: /^[a-d]$/ }, ({ path, kind }) => ((kinds[path] = kind), { path, external: true }));
      });
      expect(kinds).toEqual({ a: "import-rule", b: "import-rule", c: "composes-from", d: "url-token" });
    });

    test("args.with", async () => {
      const entry = `
        import "a" with { type: "cheese", "é-": "🧀", __proto__: "own" };
        export * from "b" assert { type: "json" };
        import("c", { with: { pizza: "true" } });
        import "d";`;
      const seen: Record<string, string[]> = { a: [], b: [], c: [], d: [] };
      await build({ "entry.js": entry }, build => {
        build.onResolve(
          { filter: /^[a-d]$/ },
          args => (seen[args.path].push(JSON.stringify(args.with)), { path: args.path, namespace: "ns" }),
        );
        build.onLoad(
          { filter: /./, namespace: "ns" },
          args => (seen[args.path].push(JSON.stringify(args.with)), { contents: "" }),
        );
      });
      const twice = (json: string) => [json, json];
      expect(seen).toEqual({
        a: twice(`{"type":"cheese","é-":"🧀","__proto__":"own"}`),
        b: twice(`{"type":"json"}`),
        c: twice(`{"pizza":"true"}`),
        d: twice(`{}`),
      });
    });

    test.each([undefined, { contents: `export default {}` }])(
      "an unknown attribute makes no second module when onLoad returns %j",
      async loaded => {
        const entry = `
          import a from "./dep.js";
          import b from "./dep.js" with { x: "1" };
          import c from "./dep.js" with { type: "cheese" };
          done(new Set([a, b, c]).size)`;
        let loads = 0;
        const { code } = await build({ "entry.js": entry, "dep.js": `export default {}` }, build =>
          build.onLoad({ filter: /dep\.js$/ }, args => (loads++, JSON.stringify({ ...args }), loaded)),
        );
        expect([await new Promise(done => new Function("done", code!)(done)), loads]).toEqual([1, 1]);
      },
    );

    test.each([
      [`{}`, `{ x: "1" }`, undefined, false],
      [`{ x: "1" }`, `{}`, "", false],
      [`{ x: "1" }`, `{ x: "2" }`, "", false],
      [`{ x: "1" }`, `{}`, `module.exports = require("./other.js")`, false],
      [`{ x: "1", y: "2" }`, `{ y: "2", type: "js", x: "1" }`, "", true],
    ])("onLoad reads the attributes %s and %s, and returns %j", async (first, second, contents, agree) => {
      const entry = `import "./dep.js" with ${first}; import "./late.js"`;
      const files = { "entry.js": entry, "late.js": `import "./dep.js" with ${second}`, "dep.js": "", "other.js": "" };
      const { success, logs } = await build(files, build => {
        build.onLoad({ filter: /late\.js$/ }, async ({ defer }) => void (await defer()));
        build.onLoad({ filter: /dep\.js$/ }, args => (args.with && contents !== undefined ? { contents } : undefined));
      });
      const error =
        /^late.js:1:8 error An onLoad plugin reads the import attributes of ".*dep.js", but they differ between its imports/;
      expect({ success, logs }).toEqual({ success: agree, logs: agree ? [] : [expect.stringMatching(error)] });
    });

    test("onLoad gets a file once for each loader and suffix", async () => {
      const entry = `
        import a from "./dep.js";
        import b from "./dep.js" with { type: "js" };
        import c from "./dep.js" with { x: "1" };
        import d from "./dep.css" with { type: "css" };
        import e from "./dep.css" with { type: "text" };
        done([a, a === b, c, d, e])`;
      const { code } = await build({ "entry.js": entry, "dep.js": "", "dep.css": "" }, (build, root) => {
        build.onResolve({ filter: /dep\.js$/ }, args =>
          args.with!.x ? { path: join(root, "dep.js"), suffix: "?x" } : undefined,
        );
        build.onLoad({ filter: /dep\.\w+$/ }, args => ({ contents: JSON.stringify(args.with), loader: "json" }));
      });
      expect(await new Promise(done => new Function("done", code!)(done))).toEqual([
        {},
        true,
        { x: "1" },
        {},
        { type: "text" },
      ]);
    });

    test.each([
      ["a.toml", "toml", `a = 1`],
      ["a.txt", "text", `a`],
      ["a.png", "file", `a`],
      ["a.css", "css", `.a { top: 0 }`],
      ["a.module.css", "css", `.a { top: 0 }`],
    ])("%s is one module with and without the type %s", async (file, type, contents) => {
      const entry = `import a from "./${file}"; import b from "./${file}" with { type: "${type}" }; done(a === b)`;
      let loads = 0;
      const { code } = await build({ "entry.js": entry, [file]: contents }, build =>
        build.onLoad({ filter: /./ }, args => void (args.path.endsWith(file) && loads++)),
      );
      expect([await new Promise(done => new Function("done", code!)(done)), loads]).toEqual([true, 1]);
    });

    test.each([
      ["a.css", "css"],
      ["a.svg", "file"],
      ["a.ts", "js"],
      ["a.jsonc", "json"],
    ])("onLoad of %s does not get the type %s, whichever import is first", async (file, type) => {
      const imports = [`import "./${file}" with { type: "${type}" };`, `import "./${file}";`];
      for (const entry of [imports, imports.toReversed(), imports.slice(0, 1)]) {
        const seen: unknown[] = [];
        await build({ "entry.js": entry.join(""), [file]: "" }, (build, root) => {
          build.onResolve({ filter: /^\.\/a\./ }, () => ({ path: join(root, file), pluginData: "data" }));
          build.onLoad({ filter: /a\.\w+$/ }, args => void seen.push(args.with, args.pluginData));
        });
        expect(seen).toEqual([{}, "data"]);
      }
    });

    test.each(["onStart", "onEnd"] as const)("%s waits for a promise whose then() returns nothing", async hook => {
      class Lazy extends Promise<any> {
        then(resolve: any): any {
          setImmediate(() => resolve({ errors: [{ text: "late" }] }));
        }
      }
      const result = await build({ "entry.js": "" }, build => build[hook](() => new Lazy(() => {})));
      expect(result).toMatchObject({ success: false, logs: ["error late"] });
    });

    test("pluginData goes from onResolve to onLoad to onResolve", async () => {
      const result = await build({ "entry.js": `import "a"; import "b"` }, build => {
        build.onResolve({ filter: /^[ab]$/ }, args => ({
          path: "same",
          namespace: args.path,
          pluginData: [args.path],
        }));
        for (const namespace of ["a", "b"]) {
          build.onLoad({ filter: /./, namespace }, args => ({
            contents: `import "c"`,
            pluginData: [...args.pluginData, "loaded"],
          }));
        }
        build.onResolve({ filter: /^c$/ }, args => ({ path: args.pluginData.join("-"), external: true }));
      });
      expect(result.code).toBe(`import"a-loaded";import"b-loaded";`);
    });

    test.each(["onStart", "onEnd"] as const)("%s calls the own then() of a promise", async hook => {
      const { promise, resolve } = Promise.withResolvers<void>();
      promise.then = (...args) => (resolve(), Promise.prototype.then.apply(promise, args) as Promise<never>);
      expect(await build({ "entry.js": `` }, build => build[hook](() => promise))).toMatchObject({ success: true });
    });

    test("callbacks run when the global Object is wrapped", async () => {
      using dir = tempDir("plugin-wrapped-object", {
        "entry.js": ``,
        "build.js": `
          globalThis.Object = new Proxy(Object, {});
          const setup = build => void build.onLoad({ filter: /entry/ }, () => console.log("loaded"));
          await Bun.build({ entrypoints: ["./entry.js"], plugins: [{ name: "a", setup }] });
        `,
      });
      expect(await bunRun(join(String(dir), "build.js"))).toSpawn("loaded");
    });

    test("an imported and required file without an extension is one module", async () => {
      let loads = 0;
      const files = { "entry.js": `import "alias"; require("alias")`, "node_modules/pkg/cli": `module.exports = {}` };
      await build(files, (build, root) => {
        build.onResolve({ filter: /^alias$/ }, () => ({ path: join(root, "node_modules/pkg/cli") }));
        build.onLoad({ filter: /cli$/ }, () => (loads++, { contents: `module.exports = {}`, loader: "js" }));
      });
      expect(loads).toBe(1);
    });

    test("a file that is also imported by its path gets the pluginData of its alias", async () => {
      const files = { "entry.js": `import "alias"; import "./config.js"`, "config.js": `` };
      const { code } = await build(files, (build, root) => {
        build.onResolve({ filter: /^alias$/ }, () => ({ path: join(root, "config.js"), pluginData: "data" }));
        build.onLoad({ filter: /config\.js$/ }, args => ({ contents: `f("${args.pluginData}")` }));
      });
      expect(code).toBe(`f("data");`);
    });

    test.skipIf(!!unsupported)("a page gets its pluginData (aot)", async () => {
      using dir = tempDir("plugin-data-page", {
        "entry.js": `import page from "alias"; console.log(page.index);`,
        "home.html": `<h1>home</h1>`,
        "build.js": `
          const seen = new Set();
          function setup(build) {
            build.onResolve({ filter: /^alias$/ }, () => ({ path: require("path").resolve("home.html"), pluginData: "data" }));
            build.onLoad({ filter: /home\\.html$/ }, args => void seen.add(args.pluginData));
          }
          await Bun.build({ entrypoints: ["./entry.js"], compile: { outfile: "./app", aot: true }, plugins: [{ name: "a", setup }] });
          console.log(...seen);
        `,
      });
      expect(await bunRun(join(String(dir), "build.js"))).toSpawn("data");
    });

    test("the pluginData of an import is not kept when its module exists", async () => {
      const count = 50;
      const returned: WeakRef<object>[] = [];
      const loaded: unknown[] = [];
      let kept = NaN;
      await build({ "entry.js": `import "step:0"` }, build => {
        build.onResolve({ filter: /^shared$/ }, ({ path }) => {
          const pluginData = {};
          returned.push(new WeakRef(pluginData));
          return { path, namespace: "shared", pluginData };
        });
        build.onLoad({ filter: /./, namespace: "shared" }, () => ({ contents: "" }));
        build.onResolve({ filter: /^step:/ }, ({ path }) => ({ path, namespace: "v", pluginData: +path.slice(5) }));
        build.onLoad({ filter: /./, namespace: "v" }, async ({ pluginData }) => {
          if (loaded.push(pluginData) < count) return { contents: `import "shared"; import "step:${loaded.length}"` };
          await new Promise(setImmediate);
          Bun.gc(true);
          kept = returned.filter(it => it.deref()).length;
          return { contents: "" };
        });
      });
      expect(loaded).toEqual(Array.from({ length: count }, (_, i) => i));
      expect(kept).toBeLessThan(count / 2);
    });

    test("a page that is first imported with a suffix gets the pluginData of its plain import", async () => {
      const seen: unknown[] = [];
      await build({ "entry.js": `import "page?raw"; import "page"`, "a.html": `` }, (build, root) => {
        build.onResolve({ filter: /^page/ }, ({ path }) => ({
          path: join(root, "a.html"),
          suffix: path.slice(4),
          pluginData: path,
        }));
        build.onLoad({ filter: /\.html$/ }, args => (seen.push(args.pluginData), { contents: "", loader: "js" }));
      });
      expect(seen).toEqual(["page"]);
    });

    test.each([
      [`import "page"; import text from "page?raw" with { type: "text" }`, ["html page", "text undefined"]],
      [`import text from "page" with { type: "text" }; import "page?raw"`, ["html undefined", "text page"]],
    ])("a page and its text do not share pluginData: %s", async (imports, expected) => {
      const seen: string[] = [];
      await build({ "entry.js": `${imports}; f(text)`, "a.html": `` }, (build, root) => {
        build.onResolve({ filter: /^page/ }, ({ path }) => ({
          path: join(root, "a.html"),
          suffix: path.slice(4),
          pluginData: path,
        }));
        build.onLoad({ filter: /\.html$/ }, args => {
          seen.push(`${args.with?.type ?? "html"} ${args.pluginData}`);
          return { contents: "export default 1", loader: "js" };
        });
      });
      expect(seen.sort()).toEqual(expected);
    });

    test("the server and the browser each get their own pluginData for one file", async () => {
      const files = {
        "entry.js": `import page from "./index.html"; import "./shared.js"; console.log(page)`,
        "index.html": `<script src="./client.js"></script>`,
        "client.js": `import "./shared.js"`,
        "shared.js": ``,
      };
      const seen: string[] = [];
      const meet =
        (both = Promise.withResolvers<void>(), count = 0) =>
        () => (++count === 2 && both.resolve(), both.promise);
      const [bothResolve, bothLoad] = [meet(), meet()];
      const setup = (build: Bun.PluginBuilder, root: string) => {
        build.onResolve({ filter: /shared/ }, async args => {
          await bothResolve();
          return { path: join(root, "shared.js"), pluginData: path.basename(args.importer) };
        });
        build.onLoad({ filter: /shared\.js$/ }, async args => {
          await bothLoad();
          return { contents: `import "side:${(args as any).side}"`, pluginData: args.pluginData };
        });
        build.onResolve(
          { filter: /^side:/ },
          args => (seen.push(`${args.path} ${args.pluginData}`), { external: true }),
        );
      };
      await build(files, setup, { target: "bun" });
      expect(seen.sort()).toEqual(["side:client client.js", "side:server entry.js"]);
    });

    test("pluginData outlasts a second load of the file", async () => {
      const files = { "entry.js": `import "./dep.js"; import "./dep.js" with { type: "text" }`, "dep.js": `` };
      const { code } = await build(files, build => {
        build.onLoad({ filter: /dep\.js$/ }, args =>
          args.with!.type ? { contents: "" } : { contents: `import "x"`, pluginData: "data" },
        );
        build.onResolve({ filter: /^x$/ }, args => ({ path: args.pluginData, external: true }));
      });
      expect(code).toBe(`import"data";`);
    });

    describe("resolve()", () => {
      const kind = "import-statement";
      const files = {
        "entry.js": `import a from "pkg"; import "pure"; import "ext"; import b from "./[...b]"; import { format } from "node:util";
          import c from "data:text/javascript,export default 3"; console.log(format("%s", a), b, c, require("pkg"));
          import d from "./[...b].ts?query"; console.log(d)`,
        "[...b].ts": `export default 2 as number`,
        "node_modules/pkg/package.json": JSON.stringify({
          exports: { custom: "./custom.js", require: "./require.js", browser: "./browser.js", default: "./other.js" },
          browser: { "./server.js": false },
        }),
        "node_modules/pkg/browser.js": `import "./server.js"; export default "browser"`,
        "node_modules/pkg/server.js": `throw 1`,
        "node_modules/pkg/other.js": `export default "other"`,
        "node_modules/pkg/custom.js": ``,
        "node_modules/pkg/require.js": `module.exports = "require"`,
        "node_modules/pure/package.json": `{ "sideEffects": false }`,
        "node_modules/pure/index.js": `throw 2`,
      };
      const resolveEverything = (build: Bun.PluginBuilder) =>
        build.onResolve({ filter: /./ }, async ({ path, ...options }) => {
          if (options.pluginData) return;
          await new Promise(setImmediate);
          return build.resolve(path, { ...options, pluginData: true });
        });

      test.each(["browser", "node", "bun"] as const)("gives what the build resolves: %s", async target => {
        const config = { target, external: ["ext"] };
        const expected = await build(files, () => {}, config);
        expect(expected.success).toBe(true);
        expect(await build(files, resolveEverything, config)).toEqual(expected);
      });

      test("a disabled file has no exports, whichever name is imported", async () => {
        const files = {
          "entry.js": `import { a } from "./off.js"; import { b } from "ws"; f(a, b, require("ws").c)`,
          "package.json": `{ "browser": { "./off.js": false, "ws": false } }`,
          "off.js": `throw 1`,
        };
        const run = async (setup: (build: Bun.PluginBuilder) => void) => {
          const { success, logs, code } = await build(files, setup);
          let values: unknown;
          new Function("f", code ?? "")((...args: unknown[]) => (values = args));
          return { success, logs, values };
        };
        const expected = await run(() => {});
        expect(expected).toMatchObject({ success: true, values: [undefined, undefined, undefined] });
        expect(await run(resolveEverything)).toEqual(expected);
        const returnsOnlyPath = (build: Bun.PluginBuilder) =>
          build.onResolve({ filter: /./, namespace: "file" }, async ({ path, kind, resolveDir }) => ({
            path: (await build.resolve(path, { kind, resolveDir })).path,
          }));
        expect(await run(returnsOnlyPath)).toEqual(expected);
        const builtin = { "entry.js": `import { readFileSync } from "fs"; f(readFileSync)` };
        expect(await build(builtin, resolveEverything)).toMatchObject({ success: true, logs: [] });
      });

      test.each(["data:text/javascript,", "./barrel.js"])("a plain empty data URL is not disabled: %s", async from => {
        const files = {
          "entry.js": `import { typo } from "${from}"; f(typo)`,
          "barrel.js": `export * from "data:text/javascript,"`,
        };
        expect(await build(files, resolveEverything)).toMatchObject({
          success: false,
          logs: [expect.stringContaining("No matching export")],
        });
      });

      test("the path of a disabled file can be imported", async () => {
        const files = {
          "entry.js": ``,
          "node_modules/lib/package.json": `{ "browser": { "db": false } }`,
          "node_modules/db/index.js": `serverOnly()`,
        };
        const result = await build(files, (build, root) =>
          build.onLoad({ filter: /entry\.js$/ }, async () => {
            const { path } = await build.resolve("db", { kind, resolveDir: join(root, "node_modules/lib") });
            return { contents: `export * from ${JSON.stringify(path)}` };
          }),
        );
        expect(result).toMatchObject({ success: true, code: expect.not.stringContaining("serverOnly") });
      });

      test("uses the target of the importer outside of a callback", async () => {
        const resolved: Record<string, string> = {};
        const server = `import page from "./index.html"; import "pkg"; console.log(page)`;
        await build(
          {
            ...files,
            "entry.js": server,
            "index.html": `<script src="./client.js"></script>`,
            "client.js": `import "pkg"`,
          },
          build => {
            const both = Promise.withResolvers<void>();
            const requests: Bun.OnResolveArgs[] = [];
            const done = both.promise.then(async () => {
              for (const { importer, resolveDir } of requests) {
                const result = await build.resolve("pkg", { importer, resolveDir, kind });
                resolved[path.basename(importer)] = path.basename(result.path);
              }
            });
            build.onResolve({ filter: /^pkg$/, namespace: "file" }, async args => {
              if (requests.push(args) === 2) both.resolve();
              await done;
            });
          },
          { target: "bun" },
        );
        expect(resolved).toEqual({ "entry.js": "other.js", "client.js": "browser.js" });
      });

      test("does not guess between the server and the browser", async () => {
        const files = {
          "entry.js": `import page from "./index.html"; import "./shared.js"; console.log(page)`,
          "index.html": `<script src="./shared.js"></script>`,
          "shared.js": ``,
          "node_modules/db/package.json": `{ "exports": { "browser": "./browser.js", "default": "./server.js" } }`,
          "node_modules/db/browser.js": ``,
          "node_modules/db/server.js": ``,
        };
        const jobs: (() => Promise<unknown>)[] = [];
        const queued = Promise.withResolvers<void>();
        const done = queued.promise.then(() => Promise.all(jobs.map(job => job())));
        const seen: Record<string, string[]> = {};
        const setup = (build: Bun.PluginBuilder, resolveDir: string) =>
          build.onLoad({ filter: /shared\.js$/ }, async args => {
            const find = async (name: string, importer?: string) => {
              const result = await build.resolve(name, { kind, importer, resolveDir });
              return result.errors[0]?.text ?? path.basename(result.path);
            };
            const bound = AsyncResource.bind(find);
            const job = async () => {
              const all = [find("db"), find("db", args.path), find("./shared"), bound("db")];
              seen[(args as any).side] = await Promise.all(all);
            };
            if (jobs.push(job) === 2) queued.resolve();
            await done;
          });
        await build(files, setup, { target: "bun" });
        const error = expect.stringContaining("AsyncResource.bind()");
        expect(seen).toEqual({
          server: [error, error, "shared.js", "server.js"],
          client: [error, error, "shared.js", "browser.js"],
        });
      });

      test("a callback that starts after a queued call is not its caller", async () => {
        const [routesStarted, queued, called, clientStarted] = [0, 1, 2, 3].map(() => Promise.withResolvers<void>());
        let answer: Promise<string>;
        const setup = (build: Bun.PluginBuilder, resolveDir: string) => {
          answer = queued.promise.then(async () =>
            path.basename((await build.resolve("pkg", { kind, resolveDir })).path),
          );
          build.onLoad({ filter: /api\.js$/ }, () => routesStarted.promise);
          build.onResolve({ filter: /^alias$/ }, async () => (queued.resolve(), await answer, { external: true }));
          build.onResolve({ filter: /^pkg$/ }, () => (called.resolve(), clientStarted.promise));
          build.onLoad({ filter: /routes\.js$/ }, () => (routesStarted.resolve(), called.promise));
          build.onLoad({ filter: /client\.js$/ }, async () => void (clientStarted.resolve(), await answer));
        };
        const app = {
          "entry.js": `import "./api.js"; import "./routes.js"`,
          "api.js": `import "alias"`,
          "routes.js": `import page from "./index.html"; console.log(page)`,
          "index.html": `<script src="./client.js"></script>`,
          "client.js": ``,
        };
        await build({ ...files, ...app }, setup, { target: "bun" });
        expect(await answer!).toBe("other.js");
      });

      test("runs the callbacks of a namespace in the order they were added", async () => {
        const order: number[] = [];
        await build({ "entry.js": "" }, build => {
          for (const [i, namespace] of [undefined, "ns", "file", undefined, "ns"].entries()) {
            build.onResolve({ filter: /^name$/, namespace }, () => void order.push(i));
          }
          build.onLoad({ filter: /./ }, async () => void (await build.resolve("name", { kind, namespace: "ns" })));
        });
        expect(order).toEqual([0, 1, 3, 4]);
      });

      test("a result without a namespace is a file", async () => {
        using dir = tempDir("plugin-resolve-namespace", { "entry.js": "" });
        const entry = join(String(dir), "entry.js");
        let result: unknown;
        const setup = (build: Bun.PluginBuilder) => {
          build.onResolve({ filter: /./, namespace: "ns" }, () => ({ path: entry }));
          build.onLoad({ filter: /./ }, async () => {
            result = await build.resolve("name", { kind, namespace: "ns" });
          });
        };
        await Bun.build({ entrypoints: [entry], plugins: [{ name: "ns", setup }] });
        expect(result).toMatchObject({ path: entry, namespace: "file", errors: [] });
      });

      test.each(["onResolve", "onLoad"] as const)("uses the target of the %s callback", async hook => {
        using dir = tempDir("plugin-resolve-target", {
          ...files,
          "entry.js": `import page from "./index.html"; import "./shared.js"; console.log(page)`,
          "index.html": `<script src="./shared.js"></script>`,
          "shared.js": `import side from "pkg"; sideIs(side)`,
        });
        const options = { kind, resolveDir: String(dir), importer: join(String(dir), "shared.js") } as const;
        const both = Promise.withResolvers<void>();
        let count = 0;
        const setup = (build: Bun.PluginBuilder) =>
          void build[hook]({ filter: hook === "onLoad" ? /shared\.js$/ : /^pkg$/, namespace: "file" }, async () => {
            if (++count === 2) both.resolve();
            await both.promise;
            const { path } = await build.resolve("pkg", options);
            return { path, contents: `import side from ${JSON.stringify(path)}; sideIs(side)` };
          });
        const { outputs } = await Bun.build({
          entrypoints: [join(String(dir), "entry.js")],
          target: "bun",
          plugins: [{ name: "plugin", setup }],
        });
        const scripts = await Promise.all(outputs.filter(it => it.path.endsWith(".js")).map(it => it.text()));
        expect(scripts.map(code => code.match(/= "(other|browser)"/)?.[1])).toEqual(["other", "browser"]);
      });

      test("a path that only starts like that of a polyfill is an error", async () => {
        const { logs } = await build({ "entry.js": `import "a"` }, build =>
          build.onResolve({ filter: /^a$/ }, () => ({ path: "/bun-vfs$$/a", namespace: "node" })),
        );
        expect(logs).toEqual([expect.stringContaining("no onLoad() callback handles that namespace")]);
      });

      test("in a virtual module whose name has a NUL", async () => {
        const { code } = await build({ "entry.js": `import "virtual"`, "dep.js": `dep()` }, (build, root) => {
          build.onResolve({ filter: /^virtual$/ }, () => ({ path: "\0virtual/a.js", namespace: "ns" }));
          build.onLoad({ filter: /./, namespace: "ns" }, () => ({ contents: `import "alias"` }));
          build.onResolve({ filter: /^alias$/ }, async args => {
            expect((await build.resolve("./missing", args)).path).toBe("");
            return build.resolve(join(root, "dep"), args);
          });
        });
        expect(code).toBe("dep();");
      });

      test("results", async () => {
        let results: unknown, expected: unknown;
        const thrown = new Error("thrown");
        await build(
          files,
          (build, resolveDir) => {
            build.onResolve({ filter: /^echo$/, namespace: "ns" }, args => ({
              path: "x",
              namespace: "y",
              pluginData: args,
              warnings: [{ text: "w" }],
            }));
            build.onResolve({ filter: /^throws$/ }, () => {
              throw thrown;
            });
            build.onLoad({ filter: /entry\.js$/ }, async () => {
              const options = {
                kind,
                resolveDir,
                importer: "i",
                namespace: "ns",
                pluginData: 1,
                with: { a: "b" },
              } as const;
              results = await Promise.all(
                ["pkg", "pure", "ext", "/memory.js", "./missing", "echo", "throws"].map(path =>
                  build.resolve(path, options),
                ),
              );
              expected = [
                {
                  errors: [],
                  path: join(resolveDir, "node_modules/pkg/custom.js"),
                  namespace: "file",
                  external: false,
                  sideEffects: true,
                },
                { path: join(resolveDir, "node_modules/pure/index.js"), sideEffects: false },
                { path: "ext", namespace: "", external: true },
                { path: "/memory.js", namespace: "file" },
                { path: "", errors: [{ text: `Could not resolve: "./missing"`, location: null }] },
                { path: "x", namespace: "y", pluginData: { path: "echo", ...options }, warnings: [{ text: "w" }] },
                { path: "", errors: [{ text: "thrown", detail: thrown }] },
              ];
              return { contents: "" };
            });
          },
          { conditions: ["custom"], external: ["ext"], files: { "/memory.js": "" } },
        );
        expect(results).toMatchObject(expected as object);
      });

      test("returning a failure fails the import", async () => {
        expect((await build({ "entry.js": `import "./missing"` }, resolveEverything)).logs).toEqual([
          `entry.js:1:8 error Could not resolve: "./missing"`,
        ]);
      });

      test("misuse", async () => {
        const calls: Promise<unknown>[] = [];
        let call!: (...args: unknown[]) => void;
        await build({ "entry.js": `` }, (build: any) => {
          call = (...args) => void calls.push(build.resolve(...args).catch((error: any) => error.code));
          call("early", { kind });
          build.onLoad({ filter: /./ }, () => {
            call("x");
            call("x", { kind: "what" });
            call(1, { kind });
          });
        });
        call("late", { kind });
        expect(await Promise.all(calls)).toEqual([
          "ERR_INVALID_STATE",
          "ERR_INVALID_ARG_VALUE",
          "ERR_INVALID_ARG_VALUE",
          "ERR_INVALID_ARG_TYPE",
          "ERR_INVALID_STATE",
        ]);
      });

      test("in a Worker that is terminated", async () => {
        using dir = tempDir("plugin-resolve-worker", {
          ...files,
          "main.js": `
            await Promise.all([1, 5, 20].map(async count => {
              const worker = new Worker(import.meta.resolve("./worker.js"));
              worker.onerror = event => console.log(event.message);
              worker.onmessage = () => --count || worker.terminate();
              await new Promise(resolve => worker.addEventListener("close", resolve));
            }));
            console.log((await Bun.build({ entrypoints: ["./[...b].ts"] })).success);`,
          "worker.js": `
            await Bun.build({ entrypoints: ["./entry.js"], plugins: [{ name: "plugin", setup(build) {
              build.onStart(() => ({ warnings: ["start"] })).onDispose(() => console.log("disposed"));
              build.onLoad({ filter: /./ }, () => ({ warnings: ["load"] }));
              build.onResolve({ filter: /^p/, namespace: "file" }, async ({ path, kind, resolveDir }) => {
                for (;;) {
                  postMessage((await build.resolve(path, { kind, resolveDir })).path);
                  Bun.gc();
                  await new Promise(setImmediate);
                }
              });
            } }] });`,
        });
        await using proc = Bun.spawn({
          cmd: [bunExe(), "main.js"],
          env: { ...bunEnv, BUN_JSC_validateExceptionChecks: "1" },
          cwd: String(dir),
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ stdout, stderr, exitCode }).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
      });
    });
  });

  itBundled("plugin/OnEndBasic", ({ root }) => {
    let onEndCalled = false;

    return {
      files: {
        "index.ts": `
          console.log("Hello from main");
        `,
      },
      outdir: "/out",
      plugins(builder) {
        builder.onEnd(() => {
          onEndCalled = true;
        });
      },
      onAfterBundle(api) {
        expect(onEndCalled).toBe(true);
        expect(api.readFile("out/index.js")).toContain("Hello from main");
      },
    };
  });

  itBundled("plugin/OnEndMultipleCallbacks", ({ root }) => {
    const callOrder: string[] = [];

    return {
      files: {
        "index.ts": /* ts */ `
          export const value = 42;
        `,
      },
      outdir: "/out",
      plugins(builder) {
        builder.onEnd(() => {
          callOrder.push("first");
        });

        builder.onEnd(() => {
          callOrder.push("second");
        });

        builder.onEnd(() => {
          callOrder.push("third");
        });
      },
      onAfterBundle(api) {
        expect(callOrder).toEqual(["first", "second", "third"]);
        expect(api.readFile("out/index.js")).toContain("42");
      },
    };
  });

  itBundled("plugin/OnEndWithAsyncCallback", ({ root }) => {
    let asyncCompleted = false;

    return {
      files: {
        "index.ts": /* ts */ `
          export default "async test";
        `,
      },
      outdir: "/out",
      plugins(builder) {
        builder.onEnd(async () => {
          await new Promise(resolve => setTimeout(resolve, 10));
          asyncCompleted = true;
        });
      },
      onAfterBundle(api) {
        expect(asyncCompleted).toBe(true);
        expect(api.readFile("out/index.js")).toContain("async test");
      },
    };
  });

  itBundled("plugin/OnEndWithMultiplePlugins", ({ root }) => {
    const events: string[] = [];

    return {
      files: {
        "index.ts": /* ts */ `
          import "./module.js";
          console.log("main");
        `,
        "module.js": /* js */ `
          console.log("module");
        `,
      },
      outdir: "/out",
      plugins: [
        {
          name: "plugin1",
          setup(builder) {
            builder.onEnd(() => {
              events.push("plugin1-end");
            });
          },
        },
        {
          name: "plugin2",
          setup(builder) {
            builder.onEnd(() => {
              events.push("plugin2-end");
            });
          },
        },
      ],
      onAfterBundle(api) {
        expect(events).toContain("plugin1-end");
        expect(events).toContain("plugin2-end");
        expect(api.readFile("out/index.js")).toContain("main");
        expect(api.readFile("out/index.js")).toContain("module");
      },
    };
  });

  itBundled("plugin/OnEndWithBuildResult", () => {
    let buildResult: Bun.BuildOutput | null = null;
    let callbackExecuted = false;

    return {
      files: {
        "index.ts": /* ts */ `
          export const result = "success";
        `,
      },
      outdir: "/out",
      plugins(builder) {
        builder.onEnd(result => {
          callbackExecuted = true;
          buildResult = result;
        });
      },
      onAfterBundle(api) {
        expect(callbackExecuted).toBe(true);
        expect(buildResult).toBeDefined();
        expect(buildResult!.outputs).toBeDefined();
        expect(Array.isArray(buildResult!.outputs)).toBe(true);
        expect(api.readFile("out/index.js")).toContain("success");
      },
    };
  });

  itBundled("plugin/OnEndWithFileWrite", ({ root }) => {
    let fileWritten = false;

    return {
      files: {
        "index.ts": /* ts */ `
          export const data = { version: "1.0.0" };
        `,
      },
      outdir: "/out",
      plugins(builder) {
        builder.onEnd(async () => {
          const metadata = {
            buildTime: new Date().toISOString(),
            files: ["index.js"],
          };
          await Bun.write(join(root, "out", "build-metadata.json"), JSON.stringify(metadata, null, 2));
          fileWritten = true;
        });
      },
      onAfterBundle(api) {
        expect(fileWritten).toBe(true);
        expect(api.readFile("out/index.js")).toContain("1.0.0");
        // Check if metadata file was created
        api.assertFileExists("out/build-metadata.json");
        const metadata = JSON.parse(api.readFile("out/build-metadata.json"));
        expect(metadata.files).toEqual(["index.js"]);
        expect(metadata.buildTime).toBeDefined();
      },
    };
  });

  itBundled("plugin/OnEndWithThrowOnErrorTrue", ({ root }) => {
    let onEndCalled = false;

    return {
      files: {
        "index.ts": `
          // This will cause a build error
          import { nonExistent } from "./does-not-exist";
          console.log(nonExistent);
        `,
      },
      outdir: "/out",
      throw: true,
      bundleErrors: {
        "/index.ts": [`Could not resolve: "./does-not-exist"`],
      },
      plugins(builder) {
        builder.onEnd(result => {
          onEndCalled = true;
          expect(result.success).toBe(false);
          expect(result.logs).toBeDefined();
          expect(result.logs.length).toBeGreaterThan(0);
        });
      },
      onAfterApiBundle() {
        expect(onEndCalled).toBe(true);
      },
    };
  });

  itBundled("plugin/OnEndWithThrowOnErrorFalse", ({ root }) => {
    let onEndCalled = false;
    let onEndCalledBeforePromiseResolved = false;
    let promiseResolved = false;

    return {
      files: {
        "index.ts": `
          // This will cause a build error
          import { nonExistent } from "./does-not-exist";
          console.log(nonExistent);
        `,
      },
      outdir: "/out",
      throw: false,
      bundleErrors: {
        "/index.ts": [`Could not resolve: "./does-not-exist"`],
      },
      plugins(builder) {
        builder.onEnd(result => {
          onEndCalled = true;
          // Check that promise hasn't resolved yet
          onEndCalledBeforePromiseResolved = !promiseResolved;
          // Result should contain errors
          expect(result.success).toBe(false);
          expect(result.logs).toBeDefined();
          expect(result.logs.length).toBeGreaterThan(0);
        });
      },
      onAfterApiBundle() {
        promiseResolved = true;
        // Verify onEnd was called before the promise resolved
        expect(onEndCalled).toBe(true);
        expect(onEndCalledBeforePromiseResolved).toBe(true);
      },
    };
  });

  itBundled("plugin/OnEndAlwaysFiresOnSuccess", ({ root }) => {
    let onEndCalled = false;
    let onEndCalledBeforePromiseResolved = false;
    let promiseResolved = false;

    return {
      files: {
        "index.ts": `
          export const success = true;
          console.log("Build successful");
        `,
      },
      outdir: "/out",
      throw: true, // Doesn't matter since build will succeed
      plugins(builder) {
        builder.onEnd(result => {
          onEndCalled = true;
          // Check that promise hasn't resolved yet
          onEndCalledBeforePromiseResolved = !promiseResolved;
          // Result should indicate success
          expect(result.success).toBe(true);
          expect(result.outputs).toBeDefined();
          expect(result.outputs.length).toBeGreaterThan(0);
        });
      },
      onAfterBundle(api) {
        promiseResolved = true;
        // Verify onEnd was called before the promise resolved
        expect(onEndCalled).toBe(true);
        expect(onEndCalledBeforePromiseResolved).toBe(true);
        expect(api.readFile("out/index.js")).toContain("Build successful");
      },
    };
  });

  itBundled("plugin/OnEndMultipleCallbacksWithError", ({ root }) => {
    const callOrder: string[] = [];
    let promiseResolved = false;

    return {
      files: {
        "index.ts": `
          // This will cause a build error
          import { missing } from "./missing-module";
          console.log(missing);
        `,
      },
      outdir: "/out",
      throw: false, // Let the build continue so we can check callbacks
      bundleErrors: {
        "/index.ts": [`Could not resolve: "./missing-module"`],
      },
      plugins(builder) {
        builder.onEnd(() => {
          callOrder.push("first");
          expect(promiseResolved).toBe(false);
        });
        builder.onEnd(() => {
          callOrder.push("second");
          expect(promiseResolved).toBe(false);
        });
        builder.onEnd(() => {
          callOrder.push("third");
          expect(promiseResolved).toBe(false);
        });
      },
      onAfterApiBundle() {
        promiseResolved = true;
        expect(callOrder).toEqual(["first", "second", "third"]);
      },
    };
  });

  itBundled("plugin/OnEndBuildFailsThrowsSync", () => {
    let onEndCalled = false;
    let onEndError: Error | null = null;

    return {
      files: {
        "index.ts": `
          import { missing } from "./does-not-exist.ts";
          console.log(missing);
        `,
      },
      outdir: "/out",
      plugins(builder) {
        builder.onEnd(() => {
          onEndCalled = true;
          onEndError = new Error("onEnd was called after build failure");
        });
      },
      bundleErrors: {
        "/index.ts": [`Could not resolve: "./does-not-exist.ts"`],
      },
      onAfterApiBundle() {
        expect(onEndCalled).toBe(true);
        expect(onEndError).toBeTruthy();
      },
    };
  });

  itBundled("plugin/OnEndBuildFailsThrowsAsyncMicrotask", () => {
    let onEndCalled = false;
    let asyncCompleted = false;

    return {
      files: {
        "index.ts": `
          import { missing } from "./does-not-exist.ts";
          console.log(missing);
        `,
      },
      outdir: "/out",
      plugins(builder) {
        builder.onEnd(async () => {
          onEndCalled = true;
          await Promise.resolve();
          asyncCompleted = true;
        });
      },
      bundleErrors: {
        "/index.ts": [`Could not resolve: "./does-not-exist.ts"`],
      },
      onAfterApiBundle() {
        expect(onEndCalled).toBe(true);
        expect(asyncCompleted).toBe(true);
      },
    };
  });

  itBundled("plugin/OnEndBuildFailsThrowsAsyncActual", () => {
    let onEndCalled = false;
    let asyncCompleted = false;

    return {
      files: {
        "index.ts": `
          import { missing } from "./does-not-exist.ts";
          console.log(missing);
        `,
      },
      outdir: "/out",
      plugins(builder) {
        builder.onEnd(async () => {
          onEndCalled = true;
          await Bun.sleep(0); // Actual async
          asyncCompleted = true;
        });
      },
      bundleErrors: {
        "/index.ts": [`Could not resolve: "./does-not-exist.ts"`],
      },
      onAfterApiBundle() {
        expect(onEndCalled).toBe(true);
        expect(asyncCompleted).toBe(true);
      },
    };
  });

  itBundled("plugin/OnEndBuildSucceedsThrowsAsyncMicrotask", () => {
    let onEndCalled = false;
    let asyncCompleted = false;

    return {
      files: {
        "index.ts": `
          console.log("Build succeeds");
        `,
      },
      outdir: "/out",
      plugins(builder) {
        builder.onEnd(async () => {
          onEndCalled = true;
          await Promise.resolve(); // Microtask
          // Test async microtask completion
          asyncCompleted = true;
        });
      },
      onAfterBundle(api) {
        expect(onEndCalled).toBe(true);
        expect(asyncCompleted).toBe(true);
        expect(api.readFile("out/index.js")).toContain("Build succeeds");
      },
    };
  });

  itBundled("plugin/OnEndBuildSucceedsThrowsAsyncActual", () => {
    let onEndCalled = false;
    let asyncCompleted = false;

    return {
      files: {
        "index.ts": `
          console.log("Build succeeds");
        `,
      },
      outdir: "/out",
      plugins(builder) {
        builder.onEnd(async () => {
          onEndCalled = true;
          await Bun.sleep(0); // Actual async
          // Test actual async completion
          asyncCompleted = true;
        });
      },
      onAfterBundle(api) {
        expect(onEndCalled).toBe(true);
        expect(asyncCompleted).toBe(true);
        expect(api.readFile("out/index.js")).toContain("Build succeeds");
      },
    };
  });

  itBundled("plugin/OnEndWithGCBeforeAwait", () => {
    let onEndCalled = false;

    return {
      files: {
        "index.ts": `
          console.log("Build succeeds");
        `,
      },
      outdir: "/out",
      plugins(builder) {
        builder.onEnd(async () => {
          onEndCalled = true;
          Bun.gc(true); // Force GC before await
          await Bun.sleep(0);
          Bun.gc(true); // Force GC after await
        });
      },
      onAfterBundle(api) {
        expect(onEndCalled).toBe(true);
        expect(api.readFile("out/index.js")).toContain("Build succeeds");
      },
    };
  });

  itBundled("plugin/OnEndMultipleMixedErrors", () => {
    const events: string[] = [];
    let errorCount = 0;

    return {
      files: {
        "index.ts": `
          console.log("Build succeeds");
        `,
      },
      outdir: "/out",
      throw: false,
      plugins(builder) {
        builder.onEnd(() => {
          events.push("first-success");
        });

        builder.onEnd(() => {
          events.push("second-throw");
          errorCount++;
          throw new Error("second callback error");
        });

        builder.onEnd(async () => {
          events.push("third-throw");
          await Promise.resolve();
          events.push("third-throw-after-await");
          errorCount++;
          throw new Error("third callback error");
        });

        builder.onEnd(() => {
          events.push("fourth-success");
        });

        builder.onEnd(async () => {
          events.push("fifth-throw");
          await Bun.sleep(0);
          // Shouldn't reach here, promise should have already rejected elsewhere
          events.push("fifth-throw-after-await");
          errorCount++;
          throw new Error("fifth callback error");
        });
      },
      bundleErrors: {
        "<bun>": ["second callback error"],
      },
      onAfterApiBundle(build) {
        expect(build.success).toBe(false);
        expect(events).toMatchInlineSnapshot(`
          [
            "first-success",
            "second-throw",
            "third-throw",
            "fourth-success",
            "fifth-throw",
            "third-throw-after-await",
          ]
        `);
        expect(errorCount).toBe(2);
      },
    };
  });

  itBundled("plugin/OnEndFirstThrowsRestRun", () => {
    const events: string[] = [];

    return {
      files: {
        "index.ts": `
          export const test = "multiple callbacks";
        `,
      },
      outdir: "/out",
      throw: false,
      plugins(builder) {
        builder.onEnd(() => {
          events.push("first");
          throw new Error("first callback error");
        });

        builder.onEnd(() => {
          events.push("second");
        });

        builder.onEnd(async () => {
          events.push("third");
          await Promise.resolve();
        });

        builder.onEnd(() => {
          events.push("fourth");
        });
      },
      bundleErrors: {
        "<bun>": ["first callback error"],
      },
      onAfterApiBundle(build) {
        expect(build.success).toBe(false);
        expect(events).toEqual(["first", "second", "third", "fourth"]);
      },
    };
  });

  itBundled("plugin/OnEndMultipleAsyncWithGC", () => {
    const events: string[] = [];

    return {
      files: {
        "index.ts": `
          export default "gc test";
        `,
      },
      outdir: "/out",
      plugins(builder) {
        builder.onEnd(async () => {
          events.push("first-start");
          Bun.gc(true);
          await Bun.sleep(0);
          events.push("first-end");
        });

        builder.onEnd(async () => {
          events.push("second-start");
          await Promise.resolve();
          Bun.gc(true);
          events.push("second-end");
        });

        builder.onEnd(async () => {
          events.push("third-start");
          Bun.gc(true);
          await Bun.sleep(0);
          Bun.gc(true);
          events.push("third-end");
        });
      },
      onAfterBundle(api) {
        expect(events).toEqual(["first-start", "second-start", "third-start", "second-end", "first-end", "third-end"]);
        expect(api.readFile("out/index.js")).toContain("gc test");
      },
    };
  });

  itBundled("plugin/OnEndMultipleCallbacksSomeThrow", () => {
    const events: string[] = [];

    return {
      files: {
        "index.ts": `
          // Build will succeed but some onEnd callbacks throw
          export const test = "multiple callbacks with errors";
        `,
      },
      outdir: "/out",
      throw: false,
      plugins(builder) {
        builder.onEnd(() => {
          events.push("first");
        });

        builder.onEnd(() => {
          events.push("second-throw");
          throw new Error("second throws");
        });

        builder.onEnd(async () => {
          events.push("third-async");
          await Bun.sleep(0);
          throw new Error("third throws async");
        });

        builder.onEnd(() => {
          events.push("fourth");
        });
      },
      bundleErrors: {
        "<bun>": ["second throws"],
      },
      onAfterApiBundle(build) {
        expect(build.success).toBe(false);
        expect(events).toEqual(["first", "second-throw", "third-async", "fourth"]);
      },
    };
  });

  itBundled("plugin/OnEndAsyncErrorsAreAwaited", () => {
    let asyncStarted = false;
    let asyncCompleted = false;

    return {
      files: {
        "index.ts": `
          export const test = "async error test";
        `,
      },
      outdir: "/out",
      plugins(builder) {
        builder.onEnd(async () => {
          asyncStarted = true;
          await Bun.sleep(5);
          asyncCompleted = true;
          throw new Error("async error after delay");
        });
      },
      bundleErrors: {
        "<bun>": ["async error after delay"],
      },
      onAfterApiBundle(build) {
        expect(build.success).toBe(false);
        expect(asyncStarted).toBe(true);
        expect(asyncCompleted).toBe(true);
      },
    };
  });

  for (const [name, call, tuple] of [
    ["addFilter", 1, `[123, () => {}]`],
    ["onBeforeParse", 2, `[123, {}, "symbol", undefined]`],
  ] as const) {
    test.concurrent(`plugin/${name} throws a TypeError when the filter is not a RegExp`, async () => {
      using dir = tempDir("plugin-filter-not-regexp", {
        "index.ts": `console.log("hi");`,
        "build.mjs": `
          const originalEntries = Map.prototype.entries;
          let calls = 0;
          try {
            await Bun.build({
              entrypoints: ["./index.ts"],
              plugins: [
                {
                  name: "entries",
                  setup(build) {
                    Map.prototype.entries = function () {
                      if (++calls !== ${call}) return originalEntries.call(this);
                      Map.prototype.entries = originalEntries;
                      return [["file", [${tuple}]]][Symbol.iterator]();
                    };
                  },
                },
              ],
            });
            console.log("resolved");
          } catch (e) {
            console.log([e.name, e.code, e.message].join("|"));
          } finally {
            Map.prototype.entries = originalEntries;
          }
          console.log("calls=" + calls);
        `,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "build.mjs"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect({ stdout, stderr }).toEqual({
        stdout: `TypeError|ERR_INVALID_ARG_TYPE|Expected filter (1st argument) to be a RegExp\ncalls=${call}\n`,
        stderr: "",
      });
      expect(exitCode).toBe(0);
    });
  }

  // An entry point that onResolve leaves without a module used to be dropped
  // without a log entry: the linker aborted on an empty chunk list when it was
  // the only entry point, and the build silently emitted only the other entry
  // points otherwise. A declined entry point that the package.json "browser"
  // field disables gets the same error as without plugins.
  test.concurrent("plugin/entry point left without a module by onResolve fails the build", async () => {
    using dir = tempDir("plugin-entry-point-without-module", {
      "package.json": JSON.stringify({ name: "app", browser: { "./disabled.js": false } }),
      "entry.js": `console.log("entry");`,
      "live.js": `console.log("live");`,
      "disabled.js": `console.log("disabled");`,
      "build.mjs": `
        const declined = [];
        const plugins = [
          {
            name: "externalize-entry",
            setup(build) {
              build.onResolve({ filter: /entry\\.js$/ }, args => ({ path: args.path, external: true }));
            },
          },
          {
            name: "decline-disabled",
            setup(build) {
              build.onResolve({ filter: /disabled\\.js$/ }, args => {
                declined.push(args.path);
              });
            },
          },
        ];
        const results = {};
        for (const [name, entrypoints] of Object.entries({
          external: ["./entry.js"],
          externalNextToLiveEntryPoint: ["./entry.js", "./live.js"],
          declinedThenDisabledByBrowserField: ["./disabled.js"],
        })) {
          const result = await Bun.build({ entrypoints, target: "browser", plugins, throw: false });
          results[name] = {
            success: result.success,
            logs: result.logs.map(log => log.message),
            outputs: result.outputs.map(output => output.path),
          };
        }
        results.declined = declined;
        console.log(JSON.stringify(results));
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      external: {
        success: false,
        logs: ['The entry point "./entry.js" cannot be marked as external'],
        outputs: [],
      },
      externalNextToLiveEntryPoint: {
        success: false,
        logs: ['The entry point "./entry.js" cannot be marked as external'],
        outputs: [],
      },
      declinedThenDisabledByBrowserField: {
        success: false,
        logs: ['Cannot use "./disabled.js" as an entry point: the "browser" field in package.json disables it'],
        outputs: [],
      },
      declined: ["./disabled.js"],
    });
    expect(exitCode).toBe(0);
  });

  // Two entry point names that onResolve maps to one file make one output file.
  for (const splitting of [false, true]) {
    test.concurrent(`plugin/two entry points that resolve to one file (splitting: ${splitting})`, async () => {
      using dir = tempDir("plugin-two-entry-points-one-file", {
        "entry.ts": `console.log("entry");`,
      });
      const result = await Bun.build({
        entrypoints: ["first-name", "second-name"],
        outdir: join(String(dir), "out"),
        splitting,
        throw: false,
        plugins: [
          {
            name: "alias",
            setup(build) {
              build.onResolve({ filter: /-name$/ }, () => ({ path: join(String(dir), "entry.ts") }));
            },
          },
        ],
      });
      expect({
        success: result.success,
        logs: result.logs.map(log => log.message),
        outputs: result.outputs.map(output => path.basename(output.path)),
      }).toEqual({ success: true, logs: [], outputs: ["second-name.js"] });
    });
  }

  test.concurrent("plugin/internal plugin object checks its receiver and rejects new filters after setup", async () => {
    using dir = tempDir("plugin-private-object", {
      "entry.js": `export default 1;`,
      "fixture.mjs": /* js */ `
        import { getProtectedObjects } from "bun:jsc";
        const hasOwn = Object.prototype.hasOwnProperty;
        // The plugin object is a protected cell. Some other protected cells throw on property lookup.
        function findPlugin() {
          for (const object of getProtectedObjects()) {
            try {
              if (object && typeof object === "object" && hasOwn.call(object, "addFilter")) return object;
            } catch {}
          }
        }
        const attempt = call => {
          try {
            call();
            return "accepted";
          } catch (e) {
            return e.code ?? e.name;
          }
        };

        const leaked = [];
        for (const name of ["promises", "onEndCallbacks"]) {
          Object.defineProperty(Object.prototype, name, {
            configurable: true,
            get() {
              if (hasOwn.call(this, "addFilter")) leaked.push(name);
            },
            set(value) {
              Object.defineProperty(this, name, { value, writable: true, enumerable: true, configurable: true });
            },
          });
        }

        let plugin;
        const outcomes = {};
        const result = await Bun.build({
          entrypoints: ["./entry.js"],
          throw: false,
          plugins: [
            {
              name: "probe",
              // A callable Proxy isn't a JSFunction.
              setup: new Proxy(build => {
                plugin = findPlugin();
                outcomes.duringSetup = attempt(() => plugin.addFilter(/never/, "probe", 1));
                build.onEnd(() => {});
                build.onLoad({ filter: /entry/ }, () => {
                  outcomes.duringBuild = attempt(() => plugin.addFilter(/never/, "probe", 1));
                });
              }, {}),
            },
          ],
        });
        const calls = {
          addFilter: [/x/, "a", 1],
          addError: [0, new Error("x")],
          onLoadAsync: [0, null, null],
          onResolveAsync: [0, null, null, null],
          onBeforeParse: [/x/, "a", {}, "symbol"],
          generateDeferPromise: [0],
        };
        const receivers = Object.entries(calls).map(([name, args]) => attempt(() => plugin[name].apply(undefined, args)));
        console.log(JSON.stringify({ success: result.success, leaked, outcomes, receivers }));
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(JSON.parse(stdout || "null")).toEqual({
      success: true,
      leaked: [],
      outcomes: { duringSetup: "accepted", duringBuild: "ERR_INVALID_STATE" },
      receivers: Array(6).fill("ERR_INVALID_THIS"),
    });
    expect(exitCode).toBe(0);
  });

  const bytes = (seed: number) => Buffer.from(Array.from({ length: 300 }, (_, i) => (i * 7 + seed) & 0xff));

  type Project = Omit<BuildConfig, "entrypoints" | "files" | "plugins"> & {
    // The files on disk, and the files of the `files` option. Both are relative to the project.
    files: Record<string, string | Buffer>;
    memory?: Record<string, string>;
    entrypoints: string[];
  };

  async function buildProject(root: string, project: Project, plugins: BunPlugin[] = []) {
    const { files: _, memory, entrypoints, ...options } = project;
    const result = await Bun.build({
      ...options,
      entrypoints: entrypoints.map(entrypoint => join(root, entrypoint)),
      ...(memory && {
        files: Object.fromEntries(Object.entries(memory).map(([name, contents]) => [join(root, name), contents])),
      }),
      throw: false,
      plugins,
    });
    const outputs = await Promise.all(
      result.outputs.map(async output => ({
        path: output.path,
        kind: output.kind,
        contents: output.kind === "asset" ? `hash ${Bun.hash(await output.arrayBuffer())}` : await output.text(),
      })),
    );
    return {
      success: result.success,
      logs: result.logs.map(log => `${log.level}: ${log.message}`).sort(),
      outputs: outputs.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
    };
  }

  // A plugin whose onResolve callbacks all return nothing leaves every import and every entry
  // point to the bundler. The build must then be the build that runs without the plugin: the
  // same outputs under the same names, and the same errors.
  describe("plugin/onResolve that declines changes nothing", () => {
    const projects: Record<string, Project> = {
      "jsx settings of the tsconfig.json of an imported file": {
        files: {
          "tsconfig.json": JSON.stringify({
            compilerOptions: { jsx: "react", jsxFactory: "h", jsxFragmentFactory: "F" },
          }),
          "entry.js": `import { view } from "./view.jsx"; console.log(JSON.stringify(view()));`,
          "view.jsx": `import { h, F } from "./h.js"; export const view = () => <div><>{"x"}</></div>;`,
          "h.js": `export const h = (tag, props, ...children) => ({ tag, children }); export const F = "fragment";`,
        },
        entrypoints: ["entry.js"],
      },
      "legacy decorators of the tsconfig.json of an imported file": {
        files: {
          "tsconfig.json": JSON.stringify({
            compilerOptions: { experimentalDecorators: true, useDefineForClassFields: false },
          }),
          "entry.ts": `import { Model } from "./model"; console.log(new Model().x);`,
          "model.ts": `function d(target: any, key: string) {} class Base { set x(v: number) {} } export class Model extends Base { @d x = 1; }`,
        },
        entrypoints: ["entry.ts"],
      },
      'unused import from a package with "sideEffects": false': {
        files: {
          "entry.js": `import { used } from "pkg/used.js"; import { unused } from "pkg/unused.js"; console.log(used);`,
          "node_modules/pkg/package.json": JSON.stringify({ name: "pkg", sideEffects: false }),
          "node_modules/pkg/used.js": `export const used = "used";`,
          "node_modules/pkg/unused.js": `console.log("unused ran"); export const unused = 1;`,
        },
        entrypoints: ["entry.js"],
      },
      'barrel of a package with a "sideEffects" list': {
        files: {
          "entry.js": `import "pkg/register.js"; import { used } from "pkg"; console.log(used);`,
          "node_modules/pkg/package.json": JSON.stringify({ name: "pkg", sideEffects: ["./register.js"] }),
          "node_modules/pkg/index.js": `export { used } from "./used.js"; export { unused } from "./unused.js";`,
          "node_modules/pkg/register.js": `console.log("register ran");`,
          "node_modules/pkg/used.js": `export const used = "used";`,
          "node_modules/pkg/unused.js": `console.log("unused ran"); export const unused = 1;`,
        },
        entrypoints: ["entry.js"],
      },
      "unused import of a Node.js builtin": {
        files: { "entry.js": `import fs from "node:fs"; console.log("entry");` },
        entrypoints: ["entry.js"],
        target: "node",
      },
      'package.json "imports" entry that names a Node.js builtin': {
        files: {
          "package.json": JSON.stringify({ name: "app", imports: { "#fs": "node:fs" } }),
          "entry.js": `import { existsSync } from "#fs"; console.log(typeof existsSync);`,
        },
        entrypoints: ["entry.js"],
        target: "bun",
      },
      "external package": {
        files: {
          "entry.js": `import x from "left-pad"; import "./local.js"; console.log(x);`,
          "local.js": `console.log("local");`,
        },
        entrypoints: ["entry.js"],
        external: ["left-pad"],
      },
      "import of an HTML file in a build for a server": {
        files: {
          "entry.js": `import page from "./page.html"; console.log(Object.keys(page).sort().join());`,
          "page.html": `<!doctype html><html><body><script type="module" src="./client.js"></script></body></html>`,
          "client.js": `console.log("client");`,
        },
        entrypoints: ["entry.js"],
        target: "bun",
      },
      "manifest.json that an HTML entry point links": {
        files: {
          "index.html": `<!doctype html><html><head><link rel="manifest" href="./manifest.json"></head><body><script type="module" src="./client.js"></script></body></html>`,
          "manifest.json": `{"name":"app"}`,
          "client.js": `console.log("client");`,
        },
        entrypoints: ["index.html"],
      },
      "stylesheet and icon of an HTML entry point": {
        files: {
          "index.html": `<!doctype html><html><head><link rel="stylesheet" href="./style.css"><link rel="icon" href="./icon.png"></head><body><script type="module" src="./client.js"></script></body></html>`,
          "style.css": `body { color: red; background: url("./bg.png"); }`,
          "icon.png": bytes(1),
          "bg.png": bytes(2),
          "client.js": `import "./more.css"; console.log("client");`,
          "more.css": `p { color: blue; }`,
        },
        entrypoints: ["index.html"],
      },
      "HTML entry point of a build for a server": {
        files: {
          "index.html": `<!doctype html><html><body><script type="module" src="./client.js"></script></body></html>`,
          "client.js": `console.log(typeof document);`,
        },
        entrypoints: ["index.html"],
        target: "bun",
      },
      "asset import, with the hash of the importer in its name": {
        files: { "entry.js": `import logo from "./logo.png"; console.log(logo);`, "logo.png": bytes(3) },
        entrypoints: ["entry.js"],
        naming: { entry: "[name]-[hash].[ext]" },
      },
      "import attributes": {
        files: {
          "entry.js": `import text from "./data.json" with { type: "text" }; import json from "./note.txt" with { type: "json" }; import file from "./code.js" with { type: "file" }; console.log(text, json.a, file);`,
          "data.json": `{"a":1}`,
          "note.txt": `{"a":2}`,
          "code.js": `console.log("not bundled");`,
        },
        entrypoints: ["entry.js"],
      },
      "import() and require()": {
        files: {
          "entry.js": `const cjs = require("./cjs.cjs"); import("./lazy.js").then(m => console.log(cjs.a, m.b));`,
          "cjs.cjs": `exports.a = 1;`,
          "lazy.js": `export const b = 2;`,
        },
        entrypoints: ["entry.js"],
      },
      "two entry points that share a chunk": {
        files: {
          "a.js": `import { shared } from "./shared.js"; import("./lazy.js"); console.log("a", shared);`,
          "b.js": `import { shared } from "./shared.js"; console.log("b", shared);`,
          "shared.js": `export const shared = "shared";`,
          "lazy.js": `console.log("lazy");`,
        },
        entrypoints: ["a.js", "b.js"],
        splitting: true,
      },
      "stylesheet with @import, url() and a CSS module": {
        files: {
          "entry.js": `import "./a.css"; import styles from "./b.module.css"; console.log(styles.title);`,
          "a.css": `@import "./c.css"; body { background: url("./bg.png"); }`,
          "c.css": `p { margin: 0; }`,
          "b.module.css": `.title { color: red; composes: base from "./d.module.css"; }`,
          "d.module.css": `.base { font-weight: bold; }`,
          "bg.png": bytes(4),
        },
        entrypoints: ["entry.js"],
      },
      'package.json "exports", "browser" and tsconfig.json "paths"': {
        files: {
          "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@lib/*": ["src/lib/*"] } } }),
          "entry.ts": `import { x } from "@lib/x"; import y from "cond-pkg"; import z from "browser-pkg"; console.log(x, y, z);`,
          "src/lib/x.ts": `export const x: string = "x";`,
          "node_modules/cond-pkg/package.json": JSON.stringify({
            name: "cond-pkg",
            exports: { ".": { import: "./esm.js", require: "./cjs.js" } },
          }),
          "node_modules/cond-pkg/esm.js": `export default "esm";`,
          "node_modules/cond-pkg/cjs.js": `module.exports = "cjs";`,
          "node_modules/browser-pkg/package.json": JSON.stringify({
            name: "browser-pkg",
            main: "./node.js",
            browser: "./browser.js",
          }),
          "node_modules/browser-pkg/node.js": `module.exports = "node";`,
          "node_modules/browser-pkg/browser.js": `module.exports = "browser";`,
        },
        entrypoints: ["entry.ts"],
        target: "browser",
      },
      "barrel of a package without side effects": {
        files: {
          "entry.js": `import { a } from "barrel"; console.log(a);`,
          "node_modules/barrel/package.json": JSON.stringify({
            name: "barrel",
            main: "./index.js",
            sideEffects: false,
          }),
          "node_modules/barrel/index.js": `export { a } from "./a.js"; export { b } from "./b.js"; export * from "./c.js";`,
          "node_modules/barrel/a.js": `export const a = "a";`,
          "node_modules/barrel/b.js": `export const b = "b";`,
          "node_modules/barrel/c.js": `export const c = "c";`,
        },
        entrypoints: ["entry.js"],
      },
      "require.resolve() of a bundled file": {
        files: {
          "entry.js": `console.log(require.resolve("./dep.js"));`,
          "dep.js": `module.exports = 1;`,
        },
        entrypoints: ["entry.js"],
        target: "node",
      },
      "module.exports = require()": {
        files: {
          "entry.js": `import a from "./redirect.cjs"; import b from "./other.js"; console.log(a, b);`,
          "redirect.cjs": `module.exports = require("./target.cjs");`,
          "target.cjs": `module.exports = "target";`,
          "other.js": `export { default } from "./redirect.cjs";`,
        },
        entrypoints: ["entry.js"],
      },
      "imports that do not resolve": {
        files: { "entry.js": `import "./missing.js"; import "missing-pkg";` },
        entrypoints: ["entry.js"],
      },
      "require() that does not resolve, in a try block": {
        files: { "entry.js": `try { require("./missing.js"); } catch { console.log("caught"); }` },
        entrypoints: ["entry.js"],
      },
      "import of the bun builtin in a build for the browser": {
        files: { "entry.js": `import "bun";` },
        entrypoints: ["entry.js"],
        target: "browser",
      },
      "import of a file of the files option": {
        files: {
          "entry.js": `import { a } from "./virtual.js"; import logo from "./logo.png"; console.log(a, logo);`,
        },
        memory: { "virtual.js": `export const a = "in memory";`, "logo.png": "not really a png" },
        entrypoints: ["entry.js"],
        naming: { entry: "[name]-[hash].[ext]" },
      },
      "entry point of the files option": {
        files: { "dep.js": `export const dep = "on disk";` },
        memory: { "entry.js": `import { dep } from "./dep.js"; console.log(dep);` },
        entrypoints: ["entry.js"],
      },
      "HTML entry point of the files option": {
        files: {},
        memory: {
          "index.html": `<!doctype html><html><body><script type="module" src="./app.js"></script></body></html>`,
          "app.js": `console.log("app");`,
        },
        entrypoints: ["index.html"],
      },
    };

    const declines: Record<string, OnResolveCallback> = {
      "undefined": () => undefined,
      "null": () => null,
      "a promise of undefined": async () => undefined,
    };

    for (const [name, project] of Object.entries(projects)) {
      test.concurrent(name, async () => {
        using dir = tempDir("plugin-declines", project.files);
        const root = String(dir);
        const withoutPlugin = await buildProject(root, project);

        for (const [returns, decline] of Object.entries(declines)) {
          let asked = 0;
          const declined = await buildProject(root, project, [
            {
              name: "declines",
              setup(build) {
                build.onResolve({ filter: /.*/ }, args => {
                  asked++;
                  return decline(args);
                });
              },
            },
          ]);
          expect({ returns, asked: asked > 0, ...declined }).toEqual({ returns, asked: true, ...withoutPlugin });
        }
      });
    }
  });

  // A build for a server imports an HTML file as the manifest of its page. An onLoad plugin can
  // make the file something else. An import that went to the onResolve plugins is a manifest
  // only when the file is still HTML after onLoad.
  describe("plugin/import of an HTML file in a build for a server", () => {
    const onLoads = {
      "no onLoad": undefined,
      "onLoad returns nothing": () => undefined,
      "onLoad returns HTML": () => ({
        contents: `<!doctype html><html><body><h1>page of the plugin</h1><script type="module" src="./client.js"></script></body></html>`,
        loader: "html" as const,
      }),
      "onLoad returns JavaScript": () => ({
        contents: `export default "template of the plugin";`,
        loader: "js" as const,
      }),
    };
    for (const onResolve of ["no onResolve", "onResolve declines", "onResolve names the page"] as const) {
      for (const [onLoadName, onLoad] of Object.entries(onLoads)) {
        // An import that no onResolve plugin saw does not wait for onLoad.
        if (onResolve === "no onResolve" && onLoadName === "onLoad returns JavaScript") continue;

        test.concurrent(`${onResolve}, ${onLoadName}`, async () => {
          const specifier = onResolve === "onResolve names the page" ? "the:page" : "./page.html";
          using dir = tempDir("plugin-html-import", {
            "entry.js": `import page from "${specifier}"; console.log(typeof page === "string" ? page : "manifest of " + page.index.split("/").pop());`,
            "page.html": `<!doctype html><html><body><h1>page on disk</h1><script type="module" src="./client.js"></script></body></html>`,
            "client.js": `console.log("client");`,
          });
          const root = String(dir);
          const result = await Bun.build({
            entrypoints: [join(root, "entry.js")],
            outdir: join(root, "out"),
            target: "bun",
            throw: false,
            plugins: [
              {
                name: "html",
                setup(build) {
                  if (onResolve === "onResolve declines") {
                    build.onResolve({ filter: /page\.html$/ }, () => undefined);
                  }
                  if (onResolve === "onResolve names the page") {
                    build.onResolve({ filter: /^the:page$/ }, () => ({ path: join(root, "page.html") }));
                  }
                  if (onLoad) build.onLoad({ filter: /page\.html$/ }, onLoad);
                },
              },
            ],
          });
          expect(result.logs.map(String)).toEqual([]);
          const pages = await Promise.all(
            result.outputs.filter(output => output.path.endsWith(".html")).map(output => output.text()),
          );

          await using proc = Bun.spawn({
            cmd: [bunExe(), join(root, "out", "entry.js")],
            env: bunEnv,
            stdout: "pipe",
            stderr: "pipe",
          });
          const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
          const titles = pages.map(page => page.match(/<h1>(.*?)<\/h1>/)?.[1]);
          // stderr is in the object only when the process failed, so that the failure shows it.
          expect({ stdout, pages: titles, exitCode, stderr: exitCode === 0 ? "" : stderr }).toEqual({
            ...(onLoadName === "onLoad returns JavaScript"
              ? { stdout: "template of the plugin\n", pages: [] }
              : {
                  stdout: "manifest of page.html\n",
                  pages: [onLoadName === "onLoad returns HTML" ? "page of the plugin" : "page on disk"],
                }),
            exitCode: 0,
            stderr: "",
          });
        });
      }
    }
  });

  // The import names its loader. The path that onResolve returns does not change that.
  itBundled("plugin/ImportAttributeOfFileThatResolveNames", ({ root }) => ({
    files: {
      "/entry.js": `import text from "the:data" with { type: "text" }; console.log(typeof text, text);`,
      "/data.json": `{"a":1}`,
    },
    plugins(builder) {
      builder.onResolve({ filter: /^the:data$/ }, () => ({ path: join(root, "data.json") }));
    },
    run: {
      stdout: `string {"a":1}`,
    },
  }));

  // The name of the importer has the hash of its contents, and those contain the name of the asset.
  test.concurrent("plugin/hash of the importer covers an asset that onResolve names", async () => {
    using dir = tempDir("plugin-named-asset-hash", {
      "entry.js": `import logo from "the:logo"; console.log(logo);`,
      "logo.png": bytes(5),
    });
    const root = String(dir);
    async function build() {
      const result = await Bun.build({
        entrypoints: [join(root, "entry.js")],
        naming: { entry: "[name]-[hash].[ext]" },
        throw: false,
        plugins: [
          {
            name: "logo",
            setup(build) {
              build.onResolve({ filter: /^the:logo$/ }, () => ({ path: join(root, "logo.png") }));
            },
          },
        ],
      });
      expect(result.logs.map(String)).toEqual([]);
      return Object.fromEntries(result.outputs.map(output => [output.kind, path.basename(output.path)]));
    }

    const first = await build();
    writeFileSync(join(root, "logo.png"), bytes(6));
    const second = await build();
    expect({ asset: first.asset === second.asset, entry: first["entry-point"] === second["entry-point"] }).toEqual({
      asset: false,
      entry: false,
    });
  });

  // Like esbuild: the resolver is not asked about a file that onResolve names. The file gets
  // the options of the build, and not the settings of the tsconfig.json next to it.
  test.concurrent("plugin/file that onResolve names is compiled with the options of the build", async () => {
    using dir = tempDir("plugin-named-build-options", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { jsx: "react", jsxFactory: "h" } }),
      "entry.js": `import { view } from "the:view"; console.log(view());`,
      "view.jsx": `export const view = () => <div />;`,
    });
    const root = String(dir);
    const result = await Bun.build({
      entrypoints: [join(root, "entry.js")],
      external: ["react/jsx-dev-runtime", "react/jsx-runtime"],
      throw: false,
      plugins: [
        {
          name: "view",
          setup(build) {
            build.onResolve({ filter: /^the:view$/ }, () => ({ path: join(root, "view.jsx") }));
          },
        },
      ],
    });
    expect(result.logs.map(String)).toEqual([]);
    const text = await result.outputs[0].text();
    expect({ automaticRuntime: /react\/jsx(-dev)?-runtime/.test(text), factoryOfTsconfig: /\bh\(/.test(text) }).toEqual(
      {
        automaticRuntime: true,
        factoryOfTsconfig: false,
      },
    );
  });

  // An import by absolute path names a module of the build as it is written. The answer of
  // onResolve still decides what the import is.
  for (const answer of ["a new module", "a module that the build has already", "an external module"] as const) {
    test.concurrent(
      `plugin/onResolve answer wins over a module that the specifier names as written (${answer})`,
      async () => {
        using dir = tempDir("plugin-answer-wins", {
          "a.js": `export default "real";`,
          "mock.js": `export default "mock";`,
        });
        const root = String(dir);
        const direct = answer === "a module that the build has already";
        writeFileSync(
          join(root, "entry.js"),
          `import real from "./a.js";
           ${direct ? `import direct from "./mock.js";` : ""}
           import mock from ${JSON.stringify(join(root, "a.js"))};
           console.log(real, ${direct ? "direct, " : ""}mock);`,
        );
        const result = await Bun.build({
          entrypoints: [join(root, "entry.js")],
          outdir: join(root, "out"),
          throw: false,
          plugins: [
            {
              name: "mock",
              setup(build) {
                // Only the absolute specifier matches. "./a.js" goes to the resolver.
                build.onResolve({ filter: /^(\/|[A-Za-z]:).*a\.js$/ }, () => ({
                  path: join(root, "mock.js"),
                  external: answer === "an external module",
                }));
              },
            },
          ],
        });
        expect(result.logs.map(String)).toEqual([]);
        // mock.js is in the bundle once, also when entry.js imports it itself. An external answer leaves it out.
        const copies = [...(await result.outputs[0].text()).matchAll(/"mock"/g)].length;

        await using proc = Bun.spawn({
          cmd: [bunExe(), join(root, "out", "entry.js")],
          env: bunEnv,
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ stdout, copies, exitCode, stderr: exitCode === 0 ? "" : stderr }).toEqual({
          stdout: direct ? "real mock mock\n" : "real mock\n",
          copies: answer === "an external module" ? 0 : 1,
          exitCode: 0,
          stderr: "",
        });
      },
    );
  }

  // A file that is only `module.exports = require(x)` is a redirect: an import of it goes to the
  // module of x. The specifier of that require() names a.js as written, and it is at the plugins
  // when redirect.cjs is done. A file that imports redirect.cjs after that gets the answer too.
  for (const answer of ["a module that the build has already", "an external module"] as const) {
    test.concurrent(`plugin/onResolve answer for the require() of a redirect file (${answer})`, async () => {
      using dir = tempDir("plugin-answer-redirect", {
        "a.js": `export default "real";`,
        "mock.js": `export default "mock";`,
        "late.js": `import value from "./redirect.cjs"; export default value;`,
      });
      const root = String(dir);
      writeFileSync(join(root, "redirect.cjs"), `module.exports = require(${JSON.stringify(join(root, "a.js"))});`);
      writeFileSync(
        join(root, "entry.js"),
        `import real from "./a.js";
         import direct from "./mock.js";
         import early from "./redirect.cjs";
         import late from "./late.js";
         console.log(real, direct, early, late);`,
      );
      const { promise: asked, resolve: markAsked } = Promise.withResolvers<void>();
      const result = await Bun.build({
        entrypoints: [join(root, "entry.js")],
        outdir: join(root, "out"),
        throw: false,
        plugins: [
          {
            name: "mock",
            setup(build) {
              build.onResolve({ filter: /^(\/|[A-Za-z]:).*a\.js$/ }, () => {
                markAsked();
                return { path: join(root, "mock.js"), external: answer === "an external module" };
              });
              // late.js goes on when the plugins have the require() of redirect.cjs.
              build.onResolve({ filter: /late\.js$/ }, async () => {
                await asked;
                return undefined;
              });
            },
          },
        ],
      });
      expect(result.logs.map(String)).toEqual([]);

      await using proc = Bun.spawn({
        cmd: [bunExe(), join(root, "out", "entry.js")],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, exitCode, stderr: exitCode === 0 ? "" : stderr }).toEqual({
        stdout: "real mock mock mock\n",
        exitCode: 0,
        stderr: "",
      });
    });
  }

  // The resolver lists a directory once. It does not look at the directory of a file that
  // onResolve names, so a plugin can write more files there later, and a relative import
  // finds them.
  test.concurrent("plugin/onResolve can write a file after it named another file of the directory", async () => {
    using dir = tempDir("plugin-named-then-writes", {
      "entry.js": `import a from "gen:a"; console.log(a);`,
      "gen/a.js": `import b from "gen:b"; export default "a " + b;`,
    });
    const root = String(dir);
    const result = await Bun.build({
      entrypoints: [join(root, "entry.js")],
      throw: false,
      plugins: [
        {
          name: "generate",
          setup(build) {
            build.onResolve({ filter: /^gen:a$/ }, () => ({ path: join(root, "gen", "a.js") }));
            // The bundler offers this import only after it parsed gen/a.js.
            build.onResolve({ filter: /^gen:b$/ }, () => {
              writeFileSync(join(root, "gen", "b.js"), `import c from "./c.js"; export default "b " + c;`);
              writeFileSync(join(root, "gen", "c.js"), `export default "c ran";`);
              return { path: join(root, "gen", "b.js") };
            });
          },
        },
      ],
    });
    expect({ success: result.success, logs: result.logs.map(log => log.message) }).toEqual({
      success: true,
      logs: [],
    });
    expect(await result.outputs[0].text()).toContain("c ran");
  });

  test.concurrent("plugin/onLoad can write a file that the module it loads imports", async () => {
    using dir = tempDir("plugin-onload-writes", {
      "entry.js": `import "alias/generated";`,
      "generated/module.js": `console.log("replaced by onLoad");`,
    });
    const root = String(dir);
    const result = await Bun.build({
      entrypoints: [join(root, "entry.js")],
      throw: false,
      plugins: [
        {
          name: "generate",
          setup(build) {
            build.onResolve({ filter: /^alias\/generated$/ }, () => ({ path: join(root, "generated", "module.js") }));
            build.onLoad({ filter: /generated[\\/]module\.js$/ }, async () => {
              await Bun.write(join(root, "generated", "sibling.js"), `console.log("sibling ran");`);
              return { contents: `import "./sibling.js"; console.log("module ran");`, loader: "js" };
            });
          },
        },
      ],
    });
    expect({ success: result.success, logs: result.logs.map(log => log.message) }).toEqual({
      success: true,
      logs: [],
    });
    const text = await result.outputs[0].text();
    expect({ sibling: text.includes("sibling ran"), module: text.includes("module ran") }).toEqual({
      sibling: true,
      module: true,
    });
  });

  // A module that only a plugin can name is a module with side effects: the "sideEffects" of
  // the package.json above it does not remove it.
  test.concurrent("plugin/file that onResolve names keeps its side effects", async () => {
    using dir = tempDir("plugin-named-side-effects", {
      "package.json": JSON.stringify({ name: "app", sideEffects: false }),
      "entry.js": `
        import "alias/not-on-disk";
        import "alias/on-disk";
        console.log("entry");
      `,
      "src/on-disk.js": `console.log("file on disk: ran");`,
    });
    const root = String(dir);
    const targets = {
      "not-on-disk": join(root, "src", "not-on-disk.js"),
      "on-disk": join(root, "src", "on-disk.js"),
    };
    const result = await Bun.build({
      entrypoints: [join(root, "entry.js")],
      throw: false,
      plugins: [
        {
          name: "alias",
          setup(build) {
            build.onResolve({ filter: /^alias\// }, args => ({
              path: targets[args.path.slice("alias/".length) as keyof typeof targets],
            }));
            build.onLoad({ filter: /not-on-disk\.js$/ }, () => ({
              contents: `console.log("path with no file: ran");`,
              loader: "js",
            }));
          },
        },
      ],
    });
    expect({ success: result.success, logs: result.logs.map(log => log.message) }).toEqual({
      success: true,
      logs: [],
    });
    const text = await result.outputs[0].text();
    expect({
      notOnDisk: text.includes("path with no file: ran"),
      onDisk: text.includes("file on disk: ran"),
    }).toEqual({
      notOnDisk: true,
      onDisk: true,
    });
  });

  // An onResolve callback and an import that Bun resolves can name one file, and they can disagree about
  // its side effects. The output does not depend on which of the two imports the bundler handles first.
  describe("plugin/side effects of a file that onResolve and another import both name", () => {
    const makers = ["via-plugin.js", "via-other.js"] as const;
    type Maker = (typeof makers)[number];

    type Options = {
      files: Record<string, string>;
      alias?: Partial<Bun.OnResolveResult>;
      other?: Partial<Bun.OnResolveResult>;
      entrypoints?: string[];
      splitting?: boolean;
      /** The module exists when this file loads. Without it, when a file in lib/ loads. */
      exists?: string;
    };

    /**
     * Builds the files in `root`. "alias/x" is lib/x through `alias`, and "other/x" is lib/x through `other`.
     * The module exists before the importer that is not `maker` loads, and before the plugin answers for
     * an entry point when `maker` is not "via-plugin.js".
     */
    async function bundle(root: string, maker: Maker, options: Options) {
      const { entrypoints = ["entry.js"], exists = "lib/" } = options;
      const moduleExists = Promise.withResolvers<void>();
      const loaded: string[] = [];
      const result = await Bun.build({
        entrypoints: entrypoints.map(entry => (entry.startsWith("alias/") ? entry : join(root, entry))),
        splitting: options.splitting,
        throw: false,
        plugins: [
          {
            name: "names a file in lib",
            setup(build) {
              build.onResolve({ filter: /^(alias|other)\// }, async args => {
                const [prefix, file] = args.path.split("/");
                if (args.kind === "entry-point-build" && maker !== "via-plugin.js") await moduleExists.promise;
                return { path: join(root, "lib", file), ...options[prefix as "alias" | "other"] };
              });
              build.onLoad({ filter: /\.js$/ }, async args => {
                const file = path.relative(root, args.path).replaceAll("\\", "/");
                if (makers.includes(file as Maker) && file !== maker) await moduleExists.promise;
                if (file.startsWith("lib/")) loaded.push(file);
                if (file.startsWith(exists)) moduleExists.resolve();
                return undefined;
              });
            },
          },
        ],
      });
      expect({
        success: result.success,
        errors: result.logs.filter(log => log.level === "error").map(String),
      }).toEqual({ success: true, errors: [] });
      const outputs: Record<string, string> = {};
      for (const output of result.outputs) outputs[path.basename(output.path)] = await output.text();
      return { outputs, loaded: loaded.sort() };
    }

    /** The result of `bundle` with each of the two importers as the one that makes the module. */
    async function bundleInBothOrders(options: Options) {
      using dir = tempDir("plugin-and-import", options.files);
      return await Promise.all(makers.map(maker => bundle(String(dir), maker, options)));
    }

    const effect = {
      "entry.js": `import "./via-plugin.js"; import "./via-other.js";`,
      "via-plugin.js": `import "alias/effect.js";`,
      "lib/effect.js": `console.log("effect ran");`,
    };
    const sideEffectsFalse = JSON.stringify({ name: "lib", sideEffects: false });
    const ran = (outputs: Record<string, string>, entry = "entry.js") => outputs[entry].includes("effect ran");

    test.concurrent('the plugin says nothing, and package.json says "sideEffects": false', async () => {
      const [pluginFirst, importFirst] = await bundleInBothOrders({
        files: { ...effect, "via-other.js": `import "./lib/effect.js";`, "lib/package.json": sideEffectsFalse },
      });
      expect({ pluginFirst: ran(pluginFirst.outputs), importFirst: ran(importFirst.outputs) }).toEqual({
        pluginFirst: true,
        importFirst: true,
      });
      expect(importFirst.outputs).toEqual(pluginFirst.outputs);
    });

    // https://github.com/oven-sh/bun/issues/51660
    test.concurrent("a page that imports another export of the barrel around the file", async () => {
      const [pluginFirst, importFirst] = await bundleInBothOrders({
        files: {
          "lib/package.json": sideEffectsFalse,
          "lib/index.js": `export { theme } from "./theme.js"; export { button } from "./button.js";`,
          "lib/theme.js": `globalThis.THEME = 1; export const theme = () => THEME;`,
          "lib/button.js": `export const button = () => "button";`,
          "via-plugin.js": `import { theme } from "alias/theme.js"; console.log(theme());`,
          "via-other.js": `import { theme } from "./lib/index.js"; console.log(theme());`,
          "entry.js": `import "./via-plugin.js"; import "./via-other.js";`,
          "page.js": `import { button } from "./lib/index.js"; console.log(button());`,
        },
        entrypoints: ["entry.js", "page.js"],
        splitting: true,
        exists: "lib/theme.js",
      });
      const importsChunk = (outputs: Record<string, string>) => /^import\s*"\.\/chunk-/.test(outputs["page.js"]);
      expect({
        pluginFirst: importsChunk(pluginFirst.outputs),
        importFirst: importsChunk(importFirst.outputs),
      }).toEqual({ pluginFirst: true, importFirst: true });
      expect(importFirst.outputs).toEqual(pluginFirst.outputs);
    });

    test.concurrent("the plugin returns sideEffects: false, and no package.json agrees", async () => {
      const [pluginFirst, importFirst] = await bundleInBothOrders({
        files: { ...effect, "via-other.js": `import "./lib/effect.js";` },
        alias: { sideEffects: false },
      });
      expect({ pluginFirst: ran(pluginFirst.outputs), importFirst: ran(importFirst.outputs) }).toEqual({
        pluginFirst: true,
        importFirst: true,
      });
      expect(importFirst.outputs).toEqual(pluginFirst.outputs);
    });

    test.concurrent("one of two plugins returns sideEffects: false", async () => {
      const [silentFirst, pureFirst] = await bundleInBothOrders({
        files: { ...effect, "via-other.js": `import "other/effect.js";` },
        other: { sideEffects: false },
      });
      expect({ silentFirst: ran(silentFirst.outputs), pureFirst: ran(pureFirst.outputs) }).toEqual({
        silentFirst: true,
        pureFirst: true,
      });
      expect(pureFirst.outputs).toEqual(silentFirst.outputs);
    });

    test.concurrent("the plugin names the file as an entry point", async () => {
      const [pluginFirst, importFirst] = await bundleInBothOrders({
        files: {
          "via-other.js": `import "./lib/effect.js";`,
          "lib/effect.js": `console.log("effect ran");`,
          "lib/package.json": sideEffectsFalse,
        },
        entrypoints: ["via-other.js", "alias/effect.js"],
      });
      expect({
        pluginFirst: ran(pluginFirst.outputs, "via-other.js"),
        importFirst: ran(importFirst.outputs, "via-other.js"),
      }).toEqual({ pluginFirst: true, importFirst: true });
      expect(importFirst.outputs).toEqual(pluginFirst.outputs);
    });

    // A file with side effects is no barrel whose unused re-exports can stay unloaded.
    test.concurrent("the file is a barrel", async () => {
      const [pluginFirst, importFirst] = await bundleInBothOrders({
        files: {
          "entry.js": `import "./via-plugin.js"; import "./via-other.js";`,
          "via-plugin.js": `import { used } from "alias/index.js"; console.log(used);`,
          "via-other.js": `import { used } from "./lib/index.js"; console.log(used);`,
          "lib/package.json": sideEffectsFalse,
          "lib/index.js": `export { used } from "./used.js"; export { unused } from "./unused.js";`,
          "lib/used.js": `export const used = "used";`,
          "lib/unused.js": `export const unused = "unused";`,
        },
      });
      expect({ pluginFirst: pluginFirst.loaded, importFirst: importFirst.loaded }).toEqual({
        pluginFirst: ["lib/index.js", "lib/unused.js", "lib/used.js"],
        importFirst: ["lib/index.js", "lib/unused.js", "lib/used.js"],
      });
      expect(importFirst.outputs).toEqual(pluginFirst.outputs);
    });
  });

  // The outputs of the entry points come in the order of the request, also when an onResolve
  // plugin holds one of them back.
  for (const answer of ["declines", "names the file"] as const) {
    test.concurrent(`plugin/entry point that onResolve ${answer} keeps its place in the outputs`, async () => {
      using dir = tempDir("plugin-entry-order", {
        "a.js": `console.log("a");`,
        "b.js": `console.log("b");`,
        "c.js": `console.log("c");`,
      });
      const root = String(dir);
      const result = await Bun.build({
        entrypoints: ["a.js", "b.js", "c.js"].map(entry => join(root, entry)),
        throw: false,
        plugins: [
          {
            name: "holds b",
            setup(build) {
              build.onResolve({ filter: /b\.js$/ }, args => (answer === "declines" ? undefined : { path: args.path }));
            },
          },
        ],
      });
      expect(result.logs.map(String)).toEqual([]);
      expect(result.outputs.map(output => path.basename(output.path))).toEqual(["a.js", "b.js", "c.js"]);
    });
  }

  // An import of another entry point can make the module before the plugins answer for the
  // entry point. The file is still an entry point, with the output that it has without the plugin.
  // Such a module has no path.
  test.concurrent("plugin/require.resolve of a module in a plugin namespace keeps the specifier", async () => {
    using dir = tempDir("plugin-require-resolve-namespace", {
      "entry.cts": `
        let resolved;
        try {
          resolved = require.resolve("shim:path");
        } catch {
          resolved = "not found";
        }
        console.log(resolved, require("shim:path").shim);
      `,
    });
    const result = await Bun.build({
      entrypoints: [join(String(dir), "entry.cts")],
      outdir: join(String(dir), "out"),
      target: "bun",
      plugins: [
        {
          name: "shim",
          setup(build) {
            build.onResolve({ filter: /^shim:/ }, args => ({ path: args.path.slice(5), namespace: "shim" }));
            build.onLoad({ filter: /.*/, namespace: "shim" }, () => ({
              contents: "exports.shim = true",
              loader: "js",
            }));
          },
        },
      ],
    });
    await using proc = Bun.spawn({ cmd: [bunExe(), result.outputs[0].path], env: bunEnv, stderr: "pipe" });
    const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toBe("not found true\n");
    expect(exitCode).toBe(0);
  });

  // The import asks for one of the two re-exports, and the other one is left out until the entry point is known.
  for (const answer of ["declines", "answers"]) {
    test.concurrent(
      `plugin/barrel entry point that onResolve ${answer} after an import parsed it has every export`,
      async () => {
        using dir = tempDir("plugin-late-barrel-entry", {
          "package.json": JSON.stringify({ name: "x", sideEffects: false }),
          "cli.ts": `import { a } from "./index"; console.log(a);`,
          "index.ts": `export { a } from "./a"; export { b } from "./inner"; export * from "./star";`,
          "inner.ts": `export { b } from "./b"; export { unused } from "./a";`,
          "a.ts": `export const a = "A"; export const unused = 1;`,
          "b.ts": `export const b = "B";`,
          "star.ts": `export { c } from "./c";`,
          "c.ts": `export const c = "C";`,
        });
        const isParsed = Promise.withResolvers<void>();
        const result = await Bun.build({
          entrypoints: [join(String(dir), "cli.ts"), join(String(dir), "index.ts")],
          outdir: join(String(dir), "out"),
          plugins: [
            {
              name: "late",
              setup(build) {
                build.onResolve({ filter: /index\.ts$/ }, async args => {
                  await isParsed.promise;
                  return answer === "answers" ? { path: args.path } : undefined;
                });
                // A module that the barrel imports is asked for after the barrel is parsed.
                build.onLoad({ filter: /[\\/]a\.ts$/ }, () => {
                  isParsed.resolve();
                  return undefined;
                });
              },
            },
          ],
        });
        expect(result.success).toBe(true);
        expect({ ...(await import(join(String(dir), "out", "index.js"))) }).toEqual({ a: "A", b: "B", c: "C" });
      },
    );
  }

  test.concurrent("plugin/entry point that onResolve declines after an import made its module", async () => {
    using dir = tempDir("plugin-entry-after-import", {
      "a.js": `import "./b.js"; console.log("a");`,
      "b.js": `console.log("b");`,
    });
    const root = String(dir);
    const entrypoints = [join(root, "a.js"), join(root, "b.js")];
    const outputsOf = async (result: Awaited<ReturnType<typeof Bun.build>>) =>
      Promise.all(result.outputs.map(async output => [path.basename(output.path), await output.text()]));

    const moduleExists = Promise.withResolvers<void>();
    const withPlugin = await Bun.build({
      entrypoints,
      throw: false,
      plugins: [
        {
          name: "declines late",
          setup(build) {
            // Only the entry point is an absolute path. The import in a.js is "./b.js".
            build.onResolve({ filter: /^(\/|[A-Za-z]:).*b\.js$/ }, async () => {
              await moduleExists.promise;
              return undefined;
            });
            build.onLoad({ filter: /b\.js$/ }, () => {
              moduleExists.resolve();
              return undefined;
            });
          },
        },
      ],
    });
    const withoutPlugin = await Bun.build({ entrypoints, throw: false });

    expect(withPlugin.logs.map(String)).toEqual([]);
    expect(await outputsOf(withPlugin)).toEqual(await outputsOf(withoutPlugin));
    expect(withPlugin.outputs.map(output => path.basename(output.path))).toEqual(["a.js", "b.js"]);
  });

  // An HTML entry point of a build for a server is a page for the browser, also when an
  // onResolve callback named the file.
  test.concurrent("plugin/HTML entry point that onResolve names is a page for the browser", async () => {
    using dir = tempDir("plugin-named-html-entry", {
      "index.html": `<!doctype html><html><body><script type="module" src="./client.js"></script></body></html>`,
      "client.js": `console.log(typeof document);`,
    });
    const root = String(dir);
    const result = await Bun.build({
      entrypoints: ["the-page"],
      target: "bun",
      throw: false,
      plugins: [
        {
          name: "page",
          setup(build) {
            build.onResolve({ filter: /^the-page$/ }, () => ({ path: join(root, "index.html") }));
          },
        },
      ],
    });
    expect(result.logs.map(String)).toEqual([]);
    const scripts = await Promise.all(
      result.outputs.filter(output => output.path.endsWith(".js")).map(output => output.text()),
    );
    expect({
      pages: result.outputs.filter(output => output.path.endsWith(".html")).length,
      scripts: scripts.length,
      scriptsForBun: scripts.filter(script => script.startsWith("// @bun")).length,
    }).toEqual({ pages: 1, scripts: 1, scriptsForBun: 0 });
  });

  // An HTML entry point that onLoad turns into a script is no page: it is built for the server.
  test.concurrent.each(["the path", "a namespace", "nothing"])(
    "plugin/HTML entry point that onLoad turns into a script, where onResolve returns %s",
    async answer => {
      using dir = tempDir("plugin-html-entry-to-script", { "app.html": `<p>x</p>` });
      const app = join(String(dir), "app.html");
      const namespace = answer === "a namespace" ? "virtual" : "file";
      const result = await Bun.build({
        entrypoints: [app],
        target: "bun",
        throw: false,
        plugins: [
          {
            name: "script",
            setup(build) {
              build.onResolve({ filter: /app\.html$/ }, () =>
                answer === "nothing" ? undefined : { path: app, namespace },
              );
              build.onLoad({ filter: /app\.html$/, namespace }, () => ({
                contents: `import { readFileSync } from "fs"; console.log(typeof readFileSync);`,
                loader: "ts",
              }));
            },
          },
        ],
      });
      expect(result.logs.map(String)).toEqual([]);
      expect(result.outputs).toHaveLength(1);
      expect(await result.outputs[0].text()).toStartWith("// @bun");
    },
  );

  test.concurrent(
    "plugin/HTML entry point that onLoad turns into a script and a server file imports does not crash",
    async () => {
      using dir = tempDir("plugin-html-entry-imported", {
        "server.js": `import page from "./app.html"; console.log(typeof page);`,
        "app.html": `<!doctype html><p>x</p>`,
      });
      const serverIsParsed = Promise.withResolvers<void>();
      const result = await Bun.build({
        entrypoints: [join(String(dir), "server.js"), join(String(dir), "app.html")],
        target: "bun",
        throw: false,
        plugins: [
          {
            name: "script",
            setup(build) {
              build.onLoad({ filter: /app\.html$/ }, async () => {
                await serverIsParsed.promise;
                return { contents: `console.log("script")`, loader: "ts" };
              });
              build.onLoad({ filter: /server\.js$/ }, () => {
                setImmediate(() => setImmediate(serverIsParsed.resolve));
                return undefined;
              });
            },
          },
        ],
      });
      // The import is of the page or of the script, whichever the build met first. The script has no default export.
      const logs = result.logs.map(log => String(log).replace(/ in ".*/, ""));
      expect([[], ["BuildMessage: No matching export"]]).toContainEqual(logs);
      expect(result.success).toBe(logs.length === 0);
    },
  );

  // A module of the bundle can have the path that an external import is written with.
  test.concurrent(
    "plugin/external import that onResolve declines stays external beside a module of that path",
    async () => {
      using dir = tempDir("plugin-declined-external", {
        "entry.js": `import x from "shim"; import r from "/assets/x.js"; console.log(x, r);`,
      });
      const result = await Bun.build({
        entrypoints: [join(String(dir), "entry.js")],
        external: ["/assets/*"],
        throw: false,
        plugins: [
          {
            name: "shim",
            setup(build) {
              build.onResolve({ filter: /.*/ }, args => (args.path === "shim" ? { path: "/assets/x.js" } : undefined));
              build.onLoad({ filter: /assets/ }, () => ({ contents: "export default 'SHIM'", loader: "js" }));
            },
          },
        ],
      });
      expect(result.logs.map(String)).toEqual([]);
      const text = await result.outputs[0].text();
      expect(text).toContain("SHIM");
      expect(text).toMatch(/from ?"\/assets\/x\.js"/);
    },
  );

  test.skipIf(!isASAN || isWindows).concurrent.each([
    ["whose onLoad throws", `import "./thrown.tsx";`, "thrown"],
    [
      "beside an import that does not resolve",
      `import "./fine.tsx"; import "./missing";`,
      `Could not resolve: "./missing"`,
    ],
  ])("plugin/frees the JSX options of a file %s", async (_, entry, message) => {
    using dir = tempDir("plugin-frees-jsx-options", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { jsx: "react", jsxFactory: "Some.factory" } }),
      "entry.tsx": entry,
      "fine.tsx": "",
      "thrown.tsx": "",
      "build.mjs": /* js */ `
        const setup = build => build.onLoad({ filter: /thrown/ }, () => { throw new Error("thrown"); });
        const result = await Bun.build({ entrypoints: ["./entry.tsx"], throw: false, plugins: [{ name: "p", setup }] });
        console.log(result.logs.map(log => log.message).join());
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build.mjs"],
      env: {
        ...bunEnv,
        ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=1"].filter(Boolean).join(":"),
        LSAN_OPTIONS: `print_suppressions=0:suppressions=${join(import.meta.dirname, "../leaksan.supp")}`,
        BUN_DESTRUCT_VM_ON_EXIT: "1",
      },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: message + "\n", stderr: "", exitCode: 0 });
  });

  describe.concurrent("plugin/setup() or onStart() promise that is still pending", () => {
    const entry = `export const hello = "world";\n`;
    const nextTurn = () => new Promise<void>(resolve => setImmediate(resolve));

    // A test that times out leaves its fixture running, so the fixtures that are left are killed at the end.
    const fixtures = new Set<Bun.Subprocess>();
    afterAll(() => {
      for (const fixture of fixtures) fixture.kill("SIGKILL");
    });
    async function runFixture(dir: string, ...args: string[]) {
      await using proc = Bun.spawn({
        cmd: [bunExe(), ...args],
        env: bunEnv,
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
        timeout: 20_000,
        killSignal: "SIGKILL",
      });
      fixtures.add(proc);
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      fixtures.delete(proc);
      return exitCode === 0 ? JSON.parse(stdout) : { exitCode, signalCode: proc.signalCode, stdout, stderr };
    }

    test.each(["setup", "onStart"])("Bun.build() returns a promise when %s() never settles", async hook => {
      using dir = tempDir("bun-build-setup-never-settles", {
        "entry.js": entry,
        "never-settles-fixture.ts": /* ts */ `
          const never = new Promise(() => {});
          const built = Bun.build({
            entrypoints: ["./entry.js"],
            plugins: [
              {
                name: "never-settles",
                setup(build) {
                  if (process.argv[2] === "setup") return never;
                  build.onStart(() => never);
                },
              },
            ],
          });
          const winner = await Promise.race([
            built.then(() => "build"),
            new Promise(resolve => setImmediate(() => resolve("timeout"))),
          ]);
          console.log(JSON.stringify({ returnedPromise: built instanceof Promise, winner }));
          process.exit(0);
        `,
      });
      expect(await runFixture(String(dir), "never-settles-fixture.ts", hook)).toEqual({
        returnedPromise: true,
        winner: "timeout",
      });
    });

    test("Bun.build() returns before setup() settles, then continues from where setup() resumes", async () => {
      using dir = tempDir("bun-build-setup-gated", {
        "entry.js": entry,
        "gated-setup-fixture.ts": /* ts */ `
          const { promise: gate, resolve: release } = Promise.withResolvers<void>();
          const order: string[] = [];
          const built = Bun.build({
            entrypoints: ["./entry.js"],
            plugins: [
              {
                name: "gated",
                async setup(build) {
                  order.push("setup:start");
                  await gate;
                  order.push("setup:resume");
                  build.onLoad({ filter: /entry\\.js$/ }, () => ({
                    contents: "export const hello = 'patched';",
                    loader: "js",
                  }));
                },
              },
            ],
          });
          // Only this line can settle the promise that setup() waits for.
          order.push("returned");
          release();
          const result = await built;
          order.push("built");
          console.log(JSON.stringify({ order, patched: (await result.outputs[0].text()).includes("patched") }));
        `,
      });
      expect(await runFixture(String(dir), "gated-setup-fixture.ts")).toEqual({
        order: ["setup:start", "returned", "setup:resume", "built"],
        patched: true,
      });
    });

    test("each setup() runs after the one before it settles, and onStart() settles before the first onLoad()", async () => {
      using dir = tempDir("bun-build-setup-chain", { "entry.js": entry });
      const order: string[] = [];
      const result = await Bun.build({
        entrypoints: [`${dir}/entry.js`],
        plugins: [
          {
            name: "first",
            async setup(build) {
              order.push("first:start");
              await nextTurn();
              build.onStart(async () => {
                await nextTurn();
                order.push("first:onStart");
              });
              order.push("first:done");
            },
          },
          {
            name: "second",
            setup(build) {
              order.push("second");
              build.onLoad({ filter: /entry\.js$/ }, () => {
                order.push("onLoad");
                return { contents: entry, loader: "js" };
              });
            },
          },
          {
            name: "third",
            async setup(build) {
              await nextTurn();
              build.onStart(async () => {
                await nextTurn();
                order.push("third:onStart");
              });
              order.push("third");
            },
          },
        ],
      });
      expect(result.success).toBe(true);
      // An onStart() callback runs next to the later setup() calls, so only its place before onLoad() is fixed.
      expect({
        setups: order.filter(step => !step.endsWith(":onStart")),
        onStarts: order.filter(step => step.endsWith(":onStart")).sort(),
        last: order.at(-1),
      }).toEqual({
        setups: ["first:start", "first:done", "second", "third", "onLoad"],
        onStarts: ["first:onStart", "third:onStart"],
        last: "onLoad",
      });
    });

    test("a config change that setup() makes after an await is used", async () => {
      using dir = tempDir("bun-build-setup-mutates-config", {
        "entry.js": `export const flag = BUILD_FLAG;\n`,
      });
      const result = await Bun.build({
        entrypoints: [`${dir}/entry.js`],
        plugins: [
          {
            name: "definer",
            async setup(build) {
              await nextTurn();
              build.config.define = { BUILD_FLAG: JSON.stringify("after-await") };
            },
          },
        ],
      });
      expect(result.success).toBe(true);
      expect(await result.outputs[0].text()).toContain("after-await");
    });

    test("an error in or after a setup() that returns a promise rejects the promise that Bun.build() returned", async () => {
      using dir = tempDir("bun-build-setup-rejects", { "entry.js": entry });
      const slow = { name: "slow", setup: () => nextTurn() };
      const build = (config: object) => Bun.build({ entrypoints: [`${dir}/entry.js`], ...config });

      const rejectingSetup = build({
        plugins: [
          {
            name: "rejects",
            async setup() {
              await nextTurn();
              throw new Error("setup rejected");
            },
          },
        ],
      });
      const rejectingOnStart = build({
        plugins: [
          {
            name: "rejects",
            setup(build: Bun.PluginBuilder) {
              build.onStart(async () => {
                await nextTurn();
                throw new Error("onStart rejected");
              });
            },
          },
        ],
      });
      const throwingSetup = build({
        plugins: [
          slow,
          {
            name: "throws",
            setup() {
              throw new Error("second setup threw");
            },
          },
        ],
      });
      const invalidPlugin = build({ plugins: [slow, { setup() {} }] });
      const invalidConfig = build({ plugins: [slow], format: "not-a-format" });
      // A promise that is already rejected when setup() returns rejects too: it is never thrown by the call.
      const alreadyRejected = build({
        plugins: [{ name: "rejected", setup: () => Promise.reject(new Error("already rejected")) }],
      });
      const asyncThrow = build({
        plugins: [
          {
            name: "throws",
            async setup() {
              throw new Error("async setup threw");
            },
          },
        ],
      });

      expect(
        (
          await Promise.allSettled([
            rejectingSetup,
            rejectingOnStart,
            throwingSetup,
            invalidPlugin,
            invalidConfig,
            alreadyRejected,
            asyncThrow,
          ])
        ).map(result => (result.status === "rejected" ? result.reason.message : result)),
      ).toEqual([
        "setup rejected",
        "onStart rejected",
        "second setup threw",
        "Expected plugin to have a name",
        expect.stringContaining("format"),
        "already rejected",
        "async setup threw",
      ]);
    });

    test("an invalid option found after a pending setup() has the stack of the function that awaits the build", async () => {
      async function awaitsTheBuild() {
        const plugins = [{ name: "pending", setup: () => Promise.resolve().then() }];
        await Bun.build({ entrypoints: ["./entry.js"], format: "invalid" as any, plugins });
      }
      expect((await awaitsTheBuild().catch(error => error)).stack).toContain("at async awaitsTheBuild");
    });

    test("an error before any setup() returns a promise is still thrown by the Bun.build() call", () => {
      const throws = {
        name: "throws",
        setup() {
          throw new Error("setup threw");
        },
      };
      expect(() => Bun.build({ entrypoints: ["./entry.js"], plugins: [throws] })).toThrow("setup threw");
      expect(() => Bun.build({ entrypoints: ["./entry.js"], plugins: [{ setup() {} } as any] })).toThrow(
        "Expected plugin to have a name",
      );
    });

    test("a setup() that follows a pending one runs in the async context of the call", async () => {
      using dir = tempDir("bun-build-setup-als", { "entry.js": entry });
      const storage = new AsyncLocalStorage<string>();
      const { promise: gate, resolve: release } = Promise.withResolvers<void>();
      let store: string | undefined;
      const built = storage.run("caller", () =>
        Bun.build({
          entrypoints: [`${dir}/entry.js`],
          plugins: [
            { name: "gated", setup: () => gate },
            { name: "next", setup: () => void (store = storage.getStore()) },
          ],
        }),
      );
      storage.run("releaser", release);
      expect({ success: (await built).success, store }).toEqual({ success: true, store: "caller" });
    });

    test("target, plugins and the number of plugins are read once, before the first setup()", async () => {
      using dir = tempDir("bun-build-setup-read-once", { "entry.js": entry });
      const order: string[] = [];
      const named = (name: string) => ({ name, setup: () => void order.push(name) });
      const plugins: Bun.BunPlugin[] = [
        {
          name: "first",
          async setup(build) {
            await nextTurn();
            plugins[1] = named("replacement");
            plugins.push(named("appended"));
            build.config.plugins = [named("another array")];
            build.config.target = "browser";
          },
        },
        named("replaced"),
      ];
      const result = await Bun.build({ entrypoints: [`${dir}/entry.js`], target: "bun", plugins });
      expect({ order, pragma: (await result.outputs[0].text()).split("\n")[0] }).toEqual({
        order: ["replacement"],
        pragma: "// @bun",
      });
    });

    test.each([
      [
        "a Worker is terminated",
        /* ts */ `
          const worker = new Worker("./waits.js");
          const seen = [];
          await new Promise(resolve => (worker.onmessage = ({ data }) => seen.push(data) === 2 && resolve()));
          await worker.terminate();
          console.log(JSON.stringify(seen));
        `,
      ],
      [
        "a Bun.ModuleGraph is disposed",
        /* ts */ `
          const seen = [];
          const { promise: gate, resolve: release } = Promise.withResolvers();
          const graph = new Bun.ModuleGraph({ globals: { gate, postMessage: step => seen.push(step) } });
          const { built } = await graph.import(import.meta.dir + "/waits.js");
          built.finally(() => seen.push("settled"));
          graph.dispose();
          release();
          // Ends after the first one would have.
          await Bun.build({ entrypoints: ["./entry.js"], plugins: [{ name: "gated", setup: () => gate.then() }] });
          console.log(JSON.stringify(seen));
        `,
      ],
    ])("the build goes no further once %s", async (_, fixture) => {
      using dir = tempDir("bun-build-setup-stopped", {
        "entry.js": entry,
        "stopped-fixture.ts": fixture,
        "waits.js": /* js */ `
          if (!Bun.isMainThread) onmessage = () => {};
          export const built = Bun.build({
            entrypoints: ["./entry.js"],
            plugins: [
              { name: "gated", setup: () => (postMessage("setup"), typeof gate === "object" ? gate : new Promise(() => {})) },
              { name: "next", setup: () => postMessage("next") },
            ],
          });
          postMessage("returned");
        `,
      });
      expect(await runFixture(String(dir), "stopped-fixture.ts")).toEqual(["setup", "returned"]);
    });

    test("a GC while the plugins are validated and the options are parsed does not collect what the build needs", async () => {
      using dir = tempDir("bun-build-setup-gc", {
        "entry.js": entry,
        "gc-in-getters-fixture.ts": /* ts */ `
          const gc = () => {
            for (let i = 0; i < 500; i++) ({ i, list: [i, i, i], text: "x" + i });
            Bun.gc(true);
          };
          const results = [];
          for (const asyncSetup of [false, true]) {
            const result = await Bun.build({
              entrypoints: ["./entry.js"],
              // Read after the last setup().
              get minify() {
                gc();
                return false;
              },
              plugins: [
                {
                  // Read before the first setup().
                  get name() {
                    gc();
                    return "first";
                  },
                  setup(build) {
                    build.onLoad({ filter: /entry\\.js$/ }, () => ({
                      contents: "export const hello = 'patched';",
                      loader: "js",
                    }));
                  },
                },
                {
                  get name() {
                    gc();
                    return "second";
                  },
                  setup: asyncSetup
                    ? async () => {
                        await new Promise(resolve => setImmediate(resolve));
                        gc();
                      }
                    : () => gc(),
                },
              ],
            });
            results.push({ asyncSetup, patched: (await result.outputs[0].text()).includes("patched") });
          }
          console.log(JSON.stringify(results));
        `,
      });
      expect(await runFixture(String(dir), "gc-in-getters-fixture.ts")).toEqual([
        { asyncSetup: false, patched: true },
        { asyncSetup: true, patched: true },
      ]);
    });

    test.each([
      ["the second setup()", `{ name: "b", setup: () => (asked(), gate) }`],
      ["onEnd()", `{ name: "b", setup: b => void b.onEnd(() => (asked(), gate)) }`],
    ])("a Bun.ModuleGraph gets the rejection of its build that nothing handles, from %s", async (_, plugin) => {
      using dir = tempDir("bun-build-setup-unhandled", {
        "entry.js": entry,
        "waits.js": /* js */ `
          const plugins = [{ name: "a", setup: async () => void (await null) }, ${plugin}, { name: "c", setup() {} }];
          Bun.build({ entrypoints: ["./entry.js"], plugins });
        `,
        "unhandled-fixture.ts": /* ts */ `
          const gate = Promise.withResolvers(), asked = Promise.withResolvers(), reported = Promise.withResolvers();
          process.on("unhandledRejection", error => reported.resolve("host: " + error.message));
          const graph = new Bun.ModuleGraph({
            globals: { gate: gate.promise, asked: asked.resolve },
            onError: error => reported.resolve("graph: " + error.message),
          });
          await graph.import(import.meta.dir + "/waits.js");
          await asked.promise;
          await new Promise(setImmediate);
          gate.reject(new Error("failed"));
          console.log(JSON.stringify(await reported.promise));
        `,
      });
      expect(await runFixture(String(dir), "unhandled-fixture.ts")).toBe("graph: failed");
    });
  });
});

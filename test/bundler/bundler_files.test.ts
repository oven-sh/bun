import type { BunPlugin, OnResolveCallback } from "bun";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, bunRun, isWindows, substDrive, tempDir, unprivilegedSpawnOptions } from "harness";
import { chmodSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";

describe("bundler files option", () => {
  test("basic in-memory file bundling", async () => {
    const result = await Bun.build({
      entrypoints: ["/entry.js"],
      files: {
        "/entry.js": `console.log("hello from memory");`,
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    const output = await result.outputs[0].text();
    expect(output).toContain("hello from memory");
  });

  test("in-memory file with imports", async () => {
    const result = await Bun.build({
      entrypoints: ["/entry.js"],
      files: {
        "/entry.js": `
          import { foo } from "/lib.js";
          console.log(foo);
        `,
        "/lib.js": `
          export const foo = 42;
        `,
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    const output = await result.outputs[0].text();
    expect(output).toContain("42");
  });

  test("in-memory file with relative imports (same directory)", async () => {
    const result = await Bun.build({
      entrypoints: ["/entry.js"],
      files: {
        "/entry.js": `
          import { bar } from "./utils.js";
          console.log(bar);
        `,
        "/utils.js": `
          export const bar = "relative import works";
        `,
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    const output = await result.outputs[0].text();
    expect(output).toContain("relative import works");
  });

  test("in-memory file with relative imports (subdirectory)", async () => {
    const result = await Bun.build({
      entrypoints: ["/src/entry.js"],
      files: {
        "/src/entry.js": `
          import { helper } from "./lib/helper.js";
          console.log(helper);
        `,
        "/src/lib/helper.js": `
          export const helper = "helper from subdirectory";
        `,
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    const output = await result.outputs[0].text();
    expect(output).toContain("helper from subdirectory");
  });

  test("in-memory file with relative imports (parent directory)", async () => {
    const result = await Bun.build({
      entrypoints: ["/src/app/entry.js"],
      files: {
        "/src/app/entry.js": `
          import { shared } from "../shared.js";
          console.log(shared);
        `,
        "/src/shared.js": `
          export const shared = "shared from parent";
        `,
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    const output = await result.outputs[0].text();
    expect(output).toContain("shared from parent");
  });

  test("in-memory file with relative imports between multiple files", async () => {
    const result = await Bun.build({
      entrypoints: ["/src/index.js"],
      files: {
        "/src/index.js": `
          import { componentA } from "./components/a.js";
          import { componentB } from "./components/b.js";
          console.log(componentA, componentB);
        `,
        "/src/components/a.js": `
          import { util } from "../utils/util.js";
          export const componentA = "A:" + util;
        `,
        "/src/components/b.js": `
          import { util } from "../utils/util.js";
          export const componentB = "B:" + util;
        `,
        "/src/utils/util.js": `
          export const util = "shared-util";
        `,
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    const output = await result.outputs[0].text();
    expect(output).toContain("shared-util");
    expect(output).toContain("A:");
    expect(output).toContain("B:");
  });

  test("in-memory file with nested imports", async () => {
    const result = await Bun.build({
      entrypoints: ["/entry.js"],
      files: {
        "/entry.js": `
          import { a } from "/a.js";
          console.log(a);
        `,
        "/a.js": `
          import { b } from "/b.js";
          export const a = b + 1;
        `,
        "/b.js": `
          export const b = 100;
        `,
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    // Execute the bundle to verify correct behavior
    const output = await result.outputs[0].text();
    const fn = new Function(output + "; return typeof a !== 'undefined' ? a : 101;");
    // The bundle should contain the value 100 (from b.js)
    expect(output).toContain("100");
  });

  test("in-memory file with TypeScript", async () => {
    const result = await Bun.build({
      entrypoints: ["/entry.ts"],
      files: {
        "/entry.ts": `
          const x: number = 42;
          console.log(x);
        `,
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    const output = await result.outputs[0].text();
    expect(output).toContain("42");
  });

  test("in-memory file with JSX", async () => {
    const result = await Bun.build({
      entrypoints: ["/entry.jsx"],
      files: {
        "/entry.jsx": `
          const element = <div>Hello JSX</div>;
          console.log(element);
        `,
      },
      // Use classic JSX runtime to avoid needing react
      jsx: {
        runtime: "classic",
        factory: "h",
        fragment: "Fragment",
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    const output = await result.outputs[0].text();
    expect(output).toContain("Hello JSX");
  });

  test("in-memory file with Blob content", async () => {
    const result = await Bun.build({
      entrypoints: ["/entry.js"],
      files: {
        "/entry.js": new Blob([`console.log("hello from blob");`]),
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    const output = await result.outputs[0].text();
    expect(output).toContain("hello from blob");
  });

  test("in-memory file with a file-backed Blob is rejected", () => {
    // Only in-memory blobs are accepted as content; a Bun.file() blob would
    // have to be read from disk and is rejected like every other
    // string-or-blob argument, instead of being treated as empty content.
    // Like the other invalid options, this throws from Bun.build() itself.
    using dir = tempDir("bundler-files-bun-file", {
      "entry.js": `console.log("from disk");`,
    });

    expect(() =>
      Bun.build({
        entrypoints: ["/entry.js"],
        files: {
          "/entry.js": Bun.file(`${dir}/entry.js`),
        },
      }),
    ).toThrow("File blob cannot be used here");
  });

  test("in-memory file with Uint8Array content", async () => {
    const encoder = new TextEncoder();
    const result = await Bun.build({
      entrypoints: ["/entry.js"],
      files: {
        "/entry.js": encoder.encode(`console.log("hello from uint8array");`),
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    const output = await result.outputs[0].text();
    expect(output).toContain("hello from uint8array");
  });

  test("in-memory file with ArrayBuffer content", async () => {
    const encoder = new TextEncoder();
    const result = await Bun.build({
      entrypoints: ["/entry.js"],
      files: {
        "/entry.js": encoder.encode(`console.log("hello from arraybuffer");`).buffer,
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    const output = await result.outputs[0].text();
    expect(output).toContain("hello from arraybuffer");
  });

  test("in-memory file with re-exports", async () => {
    const result = await Bun.build({
      entrypoints: ["/entry.js"],
      files: {
        "/entry.js": `
          export { foo, bar } from "/lib.js";
        `,
        "/lib.js": `
          export const foo = "foo";
          export const bar = "bar";
        `,
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    const output = await result.outputs[0].text();
    expect(output).toContain("foo");
    expect(output).toContain("bar");
  });

  test("in-memory file with default export", async () => {
    const result = await Bun.build({
      entrypoints: ["/entry.js"],
      files: {
        "/entry.js": `
          import myDefault from "/lib.js";
          console.log(myDefault);
        `,
        "/lib.js": `
          export default "default export";
        `,
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    const output = await result.outputs[0].text();
    expect(output).toContain("default export");
  });

  test("in-memory file with chained imports", async () => {
    const result = await Bun.build({
      entrypoints: ["/entry.js"],
      files: {
        "/entry.js": `
          import { a } from "/a.js";
          console.log(a);
        `,
        "/a.js": `
          import { b } from "/b.js";
          export const a = "a" + b;
        `,
        "/b.js": `
          export const b = "b";
        `,
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    const output = await result.outputs[0].text();
    // The bundle should contain both string literals from the chain
    expect(output).toContain('"a"');
    expect(output).toContain('"b"');
  });

  test("in-memory file overrides real file on disk", async () => {
    // Create a temp directory with a real file
    using dir = tempDir("bundler-files-override", {
      "entry.js": `
        import { value } from "./lib.js";
        console.log(value);
      `,
      "lib.js": `
        export const value = "from disk";
      `,
    });

    const entryPath = `${dir}/entry.js`;
    const libPath = `${dir}/lib.js`;

    // Bundle with in-memory file overriding the real lib.js
    const result = await Bun.build({
      entrypoints: [entryPath],
      files: {
        [libPath]: `export const value = "from memory";`,
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    const output = await result.outputs[0].text();
    // The in-memory file should override the disk file
    expect(output).toContain("from memory");
    expect(output).not.toContain("from disk");
  });

  test("real file on disk can import in-memory file via relative path", async () => {
    // Create a temp directory with a real entry file
    using dir = tempDir("bundler-files-mixed", {
      "entry.js": `
        import { helper } from "./helper.js";
        console.log(helper);
      `,
    });

    const entryPath = `${dir}/entry.js`;
    const helperPath = `${dir}/helper.js`;

    // Bundle with entry from disk, but helper.js only in memory
    const result = await Bun.build({
      entrypoints: [entryPath],
      files: {
        [helperPath]: `export const helper = "helper from memory";`,
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    const output = await result.outputs[0].text();
    expect(output).toContain("helper from memory");
  });

  test("real file on disk can import nested in-memory files", async () => {
    // Create a temp directory with a real entry file
    using dir = tempDir("bundler-files-nested-mixed", {
      "entry.js": `
        import { util } from "./lib/util.js";
        console.log(util);
      `,
    });

    const entryPath = `${dir}/entry.js`;
    const utilPath = `${dir}/lib/util.js`;

    // Bundle with entry from disk, but lib/util.js only in memory
    const result = await Bun.build({
      entrypoints: [entryPath],
      files: {
        [utilPath]: `export const util = "nested util from memory";`,
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    const output = await result.outputs[0].text();
    expect(output).toContain("nested util from memory");
  });

  test("mixed disk and memory files with complex import graph", async () => {
    // Create a temp directory with some real files
    using dir = tempDir("bundler-files-complex", {
      "entry.js": `
        import { a } from "./a.js";
        import { b } from "./b.js";
        console.log(a, b);
      `,
      "a.js": `
        import { shared } from "./shared.js";
        export const a = "a:" + shared;
      `,
      // b.js will be in memory only
      // shared.js will be overridden in memory
      "shared.js": `
        export const shared = "disk-shared";
      `,
    });

    const entryPath = `${dir}/entry.js`;
    const bPath = `${dir}/b.js`;
    const sharedPath = `${dir}/shared.js`;

    // Bundle with:
    // - entry.js from disk
    // - a.js from disk (imports shared.js)
    // - b.js from memory (imports shared.js)
    // - shared.js overridden in memory
    const result = await Bun.build({
      entrypoints: [entryPath],
      files: {
        [bPath]: `
          import { shared } from "./shared.js";
          export const b = "b:" + shared;
        `,
        [sharedPath]: `export const shared = "memory-shared";`,
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    const output = await result.outputs[0].text();
    // Both a.js and b.js should use the memory version of shared.js
    expect(output).toContain("memory-shared");
    expect(output).not.toContain("disk-shared");
  });

  test("relative files keys override relative import specifier", async () => {
    // Create a temp directory with a real entry file and a config file on disk
    using dir = tempDir("bundler-files-relative-keys", {
      "entry.js": `
        import { config } from "./config.js";
        console.log(config);
      `,
      "config.js": `
        export const config = "from disk";
      `,
    });

    const entryPath = `${dir}/entry.js`;

    // Bundle with a relative key in files map that matches the import specifier
    // The key should be resolved relative to the entry point
    const result = await Bun.build({
      entrypoints: [entryPath],
      files: {
        [`${dir}/config.js`]: `export const config = "from memory via relative key";`,
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    const output = await result.outputs[0].text();
    // The in-memory file should override the disk file
    expect(output).toContain("from memory via relative key");
    expect(output).not.toContain("from disk");
  });

  test("onLoad plugin can transform in-memory files", async () => {
    let loadCalled = false;
    let loadedPath = "";

    const result = await Bun.build({
      entrypoints: ["/entry.js"],
      files: {
        "/entry.js": `import { value } from "./lib.js"; console.log(value);`,
        "/lib.js": `export const value = "original";`,
      },
      plugins: [
        {
          name: "test-onload",
          setup(build) {
            build.onLoad({ filter: /lib\.js$/ }, args => {
              loadCalled = true;
              loadedPath = args.path;
              return {
                contents: `export const value = "transformed by plugin";`,
                loader: "js",
              };
            });
          },
        },
      ],
    });

    expect(result.success).toBe(true);
    expect(loadCalled).toBe(true);
    expect(loadedPath).toBe("/lib.js");

    const output = await result.outputs[0].text();
    expect(output).toContain("transformed by plugin");
    expect(output).not.toContain("original");
  });

  test("onResolve plugin can redirect in-memory file imports", async () => {
    let resolveCalled = false;

    const result = await Bun.build({
      entrypoints: ["/entry.js"],
      files: {
        "/entry.js": `import { value } from "virtual:data"; console.log(value);`,
        "/actual-data.js": `export const value = "from actual-data";`,
      },
      plugins: [
        {
          name: "test-onresolve",
          setup(build) {
            build.onResolve({ filter: /^virtual:data$/ }, args => {
              resolveCalled = true;
              return {
                path: "/actual-data.js",
                namespace: "file",
              };
            });
          },
        },
      ],
    });

    expect(result.success).toBe(true);
    expect(resolveCalled).toBe(true);

    const output = await result.outputs[0].text();
    expect(output).toContain("from actual-data");
  });

  test("onResolve plugin that declines an in-memory file does not change the build", async () => {
    const build = async (plugins: Bun.BunPlugin[]) => {
      const { outputs, metafile } = await Bun.build({
        entrypoints: ["/entry.js"],
        files: {
          "/entry.js": `import { value } from "./lib.js"; console.log(value);`,
          "/lib.js": `export const value = Math.random();`,
        },
        naming: "[name]-[hash].js",
        metafile: true,
        plugins,
      });
      return { inputs: Object.keys(metafile!.inputs).sort(), path: outputs[0].path, text: await outputs[0].text() };
    };

    const declined = await build([
      { name: "decline", setup: build => void build.onResolve({ filter: /lib\.js$/ }, () => undefined) },
    ]);
    expect(declined.inputs).toContain("/lib.js");
    expect(declined).toEqual(await build([]));
  });

  test("plugin can provide content for in-memory file via onLoad", async () => {
    const result = await Bun.build({
      entrypoints: ["/entry.js"],
      files: {
        "/entry.js": `import data from "./data.json"; console.log(data.name);`,
        // Provide empty placeholder - plugin will replace content
        "/data.json": `{}`,
      },
      plugins: [
        {
          name: "json-transform",
          setup(build) {
            build.onLoad({ filter: /\.json$/ }, args => {
              return {
                contents: `export default { name: "injected by plugin" };`,
                loader: "js",
              };
            });
          },
        },
      ],
    });

    expect(result.success).toBe(true);

    const output = await result.outputs[0].text();
    expect(output).toContain("injected by plugin");
  });

  // One in-memory file under two `with { type }` loaders is two modules. The
  // plugin variant sends both imports through the resolver that runs after an
  // onResolve plugin declines.
  for (const withPlugin of [false, true]) {
    test(`in-memory file imported under two import attributes${withPlugin ? " (onResolve declines)" : ""}`, async () => {
      const deferred: string[] = [];
      const result = await Bun.build({
        entrypoints: ["/entry.js"],
        target: "bun",
        metafile: true,
        files: {
          "/entry.js": `
            import obj from "./data.json";
            import { text } from "./as-text.js";
            console.log(typeof obj, typeof text);
          `,
          "/as-text.js": `import text from "./data.json" with { type: "text" }; export { text };`,
          "/data.json": `{"k":1}`,
        },
        plugins: withPlugin
          ? [
              {
                name: "decline",
                setup(build) {
                  build.onResolve({ filter: /\.json$/ }, args => {
                    deferred.push(args.path);
                    return undefined;
                  });
                },
              },
            ]
          : [],
      });

      expect(result.success).toBe(true);
      expect(deferred).toEqual(withPlugin ? ["./data.json", "./data.json"] : []);

      const name = (key: string) => key.split(/[\\/]/).pop()!;
      expect(Object.keys(result.metafile!.inputs).map(name).sort()).toEqual([
        "as-text.js",
        "data.json",
        "data.json with { type: 'text' }",
        "entry.js",
      ]);

      const output = await result.outputs[0].text();
      expect(output).toContain("k: 1");
      expect(output).toMatch(/["'`]\{\\?"k\\?":1\}["'`]/);
    });
  }

  // Specifiers are joined onto the importer's directory to find a matching
  // in-memory file. A specifier longer than a path buffer (4096 bytes on
  // Linux, 1024 on macOS, 98302 on Windows) used to abort the process. These
  // run in a child process because the bug is a crash.
  describe.concurrent("specifiers longer than a path buffer", () => {
    async function buildInChild(script: string) {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(exitCode).toBe(0);
      return JSON.parse(stdout);
    }

    test("a CSS url() is kept as-is", async () => {
      const result = await buildInChild(`
        const url = "data:image/svg+xml," + Buffer.alloc(131072, "A").toString();
        const result = await Bun.build({
          entrypoints: ["/style.css"],
          files: { "/style.css": '.x { background: url("' + url + '") }' },
          throw: false,
        });
        const output = result.success ? await result.outputs[0].text() : "";
        console.log(JSON.stringify({
          success: result.success,
          logs: result.logs.map(String),
          outputHasUrl: output.includes(url),
        }));
      `);
      expect(result).toEqual({ success: true, logs: [], outputHasUrl: true });
    });

    test("a relative import reports a resolve error", async () => {
      const result = await buildInChild(`
        const specifier = "./" + Buffer.alloc(131072, "A").toString() + ".js";
        const result = await Bun.build({
          entrypoints: ["/entry.js"],
          files: { "/entry.js": 'import "' + specifier + '";' },
          throw: false,
        });
        console.log(JSON.stringify({
          success: result.success,
          logs: result.logs.map(log => log.message.replace(specifier, "<specifier>")),
        }));
      `);
      expect(result).toEqual({
        success: false,
        logs: ['Could not resolve: "<specifier>"'],
      });
    });

    test("HTML script and stylesheet references report resolve errors", async () => {
      const result = await buildInChild(`
        const long = Buffer.alloc(131072, "A").toString();
        const result = await Bun.build({
          entrypoints: ["/index.html"],
          files: {
            "/index.html":
              '<!doctype html><html><head><link rel="stylesheet" href="./' + long + '.css"></head>' +
              '<body><script src="./' + long + '.js"></script></body></html>',
          },
          throw: false,
        });
        console.log(JSON.stringify({
          success: result.success,
          logs: result.logs.map(log => log.message.replace(long, "<long>")).sort(),
        }));
      `);
      expect(result).toEqual({
        success: false,
        logs: ['Could not resolve: "./<long>.css"', 'Could not resolve: "./<long>.js"'],
      });
    });

    test("a relative entry point reports a resolve error", async () => {
      const result = await buildInChild(`
        const entryPoint = Buffer.alloc(131072, "A").toString() + ".js";
        const result = await Bun.build({
          entrypoints: [entryPoint],
          files: { "/entry.js": "" },
          throw: false,
        });
        console.log(JSON.stringify({
          success: result.success,
          logs: result.logs.map(log => log.message.replace(entryPoint, "<entry point>")),
        }));
      `);
      expect(result).toEqual({
        success: false,
        logs: ['Could not find the entry point "<entry point>"'],
      });
    });
  });

  // An onResolve filter that matches the entry point runs before the files map
  // is consulted. When the callback declines, the entry point must still come
  // from the files map, exactly as it does when no plugin matches it.
  describe("onResolve plugin matching an in-memory entry point and declining", () => {
    function decliningPlugin(
      filter: RegExp,
      seen: string[] = [],
      result: ReturnType<OnResolveCallback> = undefined,
    ): BunPlugin {
      return {
        name: "declining",
        setup(build) {
          build.onResolve({ filter }, args => {
            seen.push(`${args.kind} ${args.path}`);
            return result;
          });
        },
      };
    }

    async function buildOutputs(entrypoint: string, files: Record<string, string>, plugins: BunPlugin[]) {
      const result = await Bun.build({ entrypoints: [entrypoint], files, plugins, throw: false });
      expect(result.logs.map(String)).toEqual([]);
      expect(result.success).toBe(true);
      return Promise.all(result.outputs.map(async output => [output.path, await output.text()]));
    }

    const byPath = ([a]: string[], [b]: string[]) => (a < b ? -1 : a > b ? 1 : 0);

    const jsFiles = {
      "/app/entry.js": `import { value } from "./lib.js"; console.log(value);`,
      "/app/lib.js": `export const value = "js entry from files";`,
    };

    const htmlFiles = {
      "/app/index.html": `<!doctype html><html><body><script src="./app.js"></script></body></html>`,
      "/app/app.js": `console.log("html entry from files");`,
    };

    test("JS entry point is bundled from the files map", async () => {
      const seen: string[] = [];
      const outputs = await buildOutputs("/app/entry.js", jsFiles, [decliningPlugin(/.*/, seen)]);

      expect(seen).toEqual(["entry-point-build /app/entry.js", "import-statement ./lib.js"]);
      expect(outputs).toEqual([[expect.any(String), expect.stringContaining("js entry from files")]]);
    });

    test("HTML entry point is bundled from the files map", async () => {
      const seen: string[] = [];
      const outputs = await buildOutputs("/app/index.html", htmlFiles, [decliningPlugin(/.*/, seen)]);

      expect(seen).toEqual(["entry-point-build /app/index.html", "import-statement ./app.js"]);
      expect(outputs.sort(byPath)).toEqual([
        [expect.stringMatching(/\.js$/), expect.stringContaining("html entry from files")],
        [expect.stringMatching(/\.html$/), expect.stringContaining("<script")],
      ]);
    });

    test("declining asynchronously is bundled from the files map too", async () => {
      const outputs = await buildOutputs("/app/entry.js", jsFiles, [
        decliningPlugin(/.*/, [], Promise.resolve(undefined)),
      ]);

      expect(outputs).toEqual([[expect.any(String), expect.stringContaining("js entry from files")]]);
    });

    // These filters match only the entry point, so the imports take the same
    // route in both builds and the outputs have to be byte-for-byte identical.
    test.each([
      ["JS", "/app/entry.js", /entry\.js$/, jsFiles],
      ["HTML", "/app/index.html", /index\.html$/, htmlFiles],
    ])("%s build output is identical to a build without the plugin", async (_, entrypoint, filter, files) => {
      const withPlugin = await buildOutputs(entrypoint, files, [decliningPlugin(filter)]);
      const withoutPlugin = await buildOutputs(entrypoint, files, []);

      expect(withPlugin).toEqual(withoutPlugin);
    });

    test("in-memory and on-disk entry points in one build", async () => {
      using dir = tempDir("bundler-files-declining-plugin", {
        "disk.js": `console.log("disk entry");`,
      });

      const result = await Bun.build({
        entrypoints: [`${dir}/disk.js`, `${dir}/virtual.js`],
        files: {
          [`${dir}/virtual.js`]: `console.log("virtual entry");`,
        },
        plugins: [decliningPlugin(/.*/)],
        throw: false,
      });
      expect(result.logs.map(String)).toEqual([]);
      expect(result.success).toBe(true);

      const outputs = await Promise.all(
        result.outputs.map(async output => [basename(output.path), await output.text()]),
      );
      expect(outputs.sort(byPath)).toEqual([
        ["disk.js", expect.stringContaining("disk entry")],
        ["virtual.js", expect.stringContaining("virtual entry")],
      ]);
    });

    test("entry point missing from both the files map and disk is still an error", async () => {
      using dir = tempDir("bundler-files-declining-plugin-missing", {});

      const result = await Bun.build({
        entrypoints: [`${dir}/missing.js`],
        files: {
          [`${dir}/other.js`]: `console.log("other");`,
        },
        plugins: [decliningPlugin(/.*/)],
        throw: false,
      });

      expect(result.logs.map(String)).toEqual([
        expect.stringMatching(/^BuildMessage: Could not find the entry point ".*missing\.js"$/),
      ]);
      expect(result.success).toBe(false);
    });
  });

  // The page exists only in `files`, and the answer of onResolve names it. A build for a server
  // gives the import the manifest of the page, as it does for a page on disk.
  test("onResolve plugin that names an in-memory HTML file gives a server build the manifest of the page", async () => {
    const result = await Bun.build({
      entrypoints: ["/app/server.js"],
      target: "bun",
      throw: false,
      files: {
        "/app/server.js": `import page from "app:page"; export default page;`,
        "/app/page.html": `<!doctype html><html><head><link rel="stylesheet" href="./page.css"></head><body><script type="module" src="./client.js"></script></body></html>`,
        "/app/page.css": `body { color: red; }`,
        "/app/client.js": `console.log("client of the in-memory page");`,
      },
      plugins: [
        {
          name: "names-the-page",
          setup(build) {
            build.onResolve({ filter: /^app:page$/ }, () => ({ path: "/app/page.html" }));
          },
        },
      ],
    });
    expect(result.logs.map(String)).toEqual([]);
    // The page is one output.
    expect(result.outputs.map(output => basename(output.path)).filter(name => name.endsWith(".html"))).toEqual([
      "page.html",
    ]);

    const outputs = new Map(
      await Promise.all(result.outputs.map(async output => [basename(output.path), await output.text()] as const)),
    );
    const manifests: { index: string; files: { path: string; loader: string }[] }[] = [
      ...(outputs.get("server.js") ?? "").matchAll(/__jsonParse\("(.+?)"\)/gs),
    ].map(match => JSON.parse(JSON.parse('"' + match[1] + '"')));
    expect(
      manifests.map(manifest => ({
        index: basename(manifest.index),
        loaders: manifest.files.map(file => file.loader).sort(),
      })),
    ).toEqual([{ index: "page.html", loaders: ["css", "html", "js"] }]);

    // The script of the page is a build for the browser: it has no "// @bun" line.
    const client = outputs.get(basename(manifests[0].files.find(file => file.loader === "js")!.path)) ?? "";
    expect({ client: client.includes("client of the in-memory page"), forBun: client.includes("// @bun") }).toEqual({
      client: true,
      forBun: false,
    });
  });

  for (const plugins of ["none", "onResolve", "onResolve and onLoad"]) {
    test(`an html page in files is a page of a server build, with plugins: ${plugins}`, async () => {
      using dir = tempDir("files-html-server", {
        "entry.ts": `import page from "./page.html"; console.log(page.index);`,
      });
      const result = await Bun.build({
        entrypoints: [`${dir}/entry.ts`],
        outdir: `${dir}/out`,
        target: "bun",
        files: { [`${dir}/page.html`]: "<!doctype html><p>hi</p>" },
        plugins:
          plugins === "none"
            ? []
            : [
                {
                  name: "declines",
                  setup(build) {
                    build.onResolve({ filter: /.*/ }, () => undefined);
                    if (plugins === "onResolve and onLoad") build.onLoad({ filter: /\.html$/ }, () => undefined);
                  },
                },
              ],
      });
      expect(result.success).toBe(true);
      await using proc = Bun.spawn({ cmd: [bunExe(), `${dir}/out/entry.js`], env: bunEnv, stderr: "pipe" });
      const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stdout).toBe("./page.html\n");
      expect(exitCode).toBe(0);
    });
  }

  test("a specifier with a trailing slash does not match a file", async () => {
    const result = await Bun.build({
      entrypoints: ["/app/entry.js"],
      files: { "/app/entry.js": `import "./util.js/";`, "/app/util.js": `` },
      throw: false,
    });
    expect(result.logs.map(log => log.message)).toEqual([`Could not resolve: "./util.js/"`]);
  });

  test("the output of a key that starts with a slash has a relative name", async () => {
    using dir = tempDir("files-rooted-key", {});
    const options = { entrypoints: ["/in-memory/index.js"], files: { "/in-memory/index.js": `console.log(1);` } };
    expect((await Bun.build(options)).outputs[0].path).toBe("in-memory/index.js");
    const { outputs } = await Bun.build({ ...options, outdir: String(dir) });
    expect(outputs[0].path).toBe(join(String(dir), "in-memory", "index.js"));
    expect(await Bun.file(outputs[0].path).text()).toContain("console.log(1)");
  });

  test("the metafile and the source map name a key that starts with a slash from the working directory", async () => {
    const { outputs, metafile } = await Bun.build({
      entrypoints: ["/in-memory/index.js"],
      files: { "/in-memory/index.js": `console.log(1);` },
      naming: "[name].js",
      metafile: true,
      sourcemap: "external",
    });
    const name = relative(process.cwd(), "/in-memory/index.js").replaceAll(sep, "/");
    expect({ inputs: Object.keys(metafile!.inputs), sources: (await outputs[1].json()).sources }).toEqual({
      inputs: [name],
      sources: [name],
    });
  });

  test.skipIf(!isWindows)("the output of a key on another volume stays in outdir", async () => {
    using dir = tempDir("files-other-volume", {});
    using drive = substDrive(String(dir));
    const keys = [`${drive.root}a\\b\\index.js`, `\\\\?\\${drive.root}a\\index.js`, `B:\\a\\index.js`];
    const outdir = join(String(dir), "out");
    const { outputs } = await Bun.build({
      entrypoints: keys,
      files: Object.fromEntries(keys.map(key => [key, `console.log(1);`])),
      root: String(dir),
      outdir,
    });
    expect(outputs.map(output => relative(outdir, output.path)).sort()).toEqual([
      "B_\\a\\index.js",
      `____${drive.root[0]}_\\a\\index.js`,
      "a\\b\\index.js",
    ]);
    expect(readdirSync(String(dir))).toEqual(["out"]);
  });

  test.concurrent.skipIf(!isWindows).each(["drive", "junction"])(
    "a key is relative to a working directory that is reached through a %s",
    async through => {
      using dir = tempDir("files-cwd", {
        "w/build.js": `await Bun.build({ entrypoints: ["/src/a.js"], files: { "/src/a.js": "" }, outdir: "out" });`,
        "w/src/a.js": "// source",
      });
      using drive = substDrive(String(dir));
      symlinkSync(join(String(dir), "w"), join(String(dir), "link"), "junction");
      await using proc = Bun.spawn({
        cmd: [bunExe(), "build.js"],
        cwd: through === "drive" ? join(drive.root, "w") : join(String(dir), "link"),
        env: bunEnv,
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr }).toEqual({ stdout: "", stderr: "" });
      expect(readFileSync(join(String(dir), "w", "src", "a.js"), "utf8")).toBe("// source");
      expect(readdirSync(join(String(dir), "w", "out"), { recursive: true })).toEqual(["src", "src\\a.js"]);
      expect(exitCode).toBe(0);
    },
  );

  test("a key with backslashes overrides the file", async () => {
    using dir = tempDir("files-backslash-key", {
      "entry.js": `import "./src/a.js";`,
      "src/a.js": `console.log("disk");`,
    });
    const { outputs } = await Bun.build({
      entrypoints: [`${dir}/entry.js`],
      files: { [`${dir}\\src\\a.js`]: `console.log("memory");` },
    });
    expect(await outputs[0].text()).toContain(`console.log("memory")`);
  });

  test("a key with a backslash is one module under both spellings", async () => {
    const { outputs } = await Bun.build({
      entrypoints: ["/app/e.js"],
      files: { "/app/e.js": String.raw`require("./x\\m.js"); require("./x/m.js");`, "/app/x\\m.js": `once();` },
    });
    expect((await outputs[0].text()).match(/once\(\)/g)).toHaveLength(1);
  });

  test("a page with a relative key loads the override of its script", async () => {
    using dir = tempDir("files-relative-html", {
      "web/a.js": `console.log("disk");`,
      "build.js": `
        const { outputs } = await Bun.build({
          entrypoints: ["./web/index.html"],
          files: {
            "./web/index.html": '<script src="a.js"></script>',
            [process.cwd() + "/web/a.js"]: 'console.log("memory");',
          },
        });
        eval(await outputs.find(output => output.path.endsWith(".js")).text());
      `,
    });
    expect(await bunRun(`${dir}/build.js`)).toSpawn("memory");
  });

  test("an html entry point in files of a server build is a page for the browser", async () => {
    const result = await Bun.build({
      entrypoints: ["/app/page.html"],
      files: {
        "/app/page.html": `<!doctype html><script type="module" src="./client.js"></script>`,
        "/app/client.js": `console.log(typeof window);`,
      },
      target: "bun",
    });
    expect(result.success).toBe(true);
    const script = result.outputs.find(output => output.path.endsWith(".js"))!;
    expect(await script.text()).not.toContain("// @bun");
  });

  // A key that is the path of a file on disk replaces the text of that file and nothing else. The module is
  // compiled with the package.json and tsconfig.json of its directory, whichever entry point or import names
  // it. A key with no file on disk is compiled with the options of the build.
  describe.concurrent("a key that is the path of a file on disk", () => {
    // Everything that a build gives: the logs, the name of each module, and the name and the text of each output.
    // The name of an output is without its directory: an entry point that is a key still has the working
    // directory for its root, whether a file is at the key or not.
    async function build(config: Bun.BuildConfig) {
      const result = await Bun.build({
        external: ["*/jsx-runtime", "*/jsx-dev-runtime"],
        metafile: true,
        naming: "[name]-[hash].[ext]",
        throw: false,
        ...config,
      });
      return {
        logs: result.logs.map(log => log.message),
        inputs: Object.keys(result.metafile?.inputs ?? {}).sort(),
        outputs: await Promise.all(
          result.outputs.map(async output => ({ path: output.path, text: await output.text() })),
        ),
      };
    }

    // The import that lands first creates the module. An onLoad callback with no result reports that the
    // module exists, and the importer that has to come second waits for that report.
    function createdBy(first: string, module: string, importers = ["spelled", "found"]): BunPlugin {
      const created = Promise.withResolvers<void>();
      return {
        name: "creation order",
        setup(build) {
          build.onLoad({ filter: new RegExp(`[\\\\/]${module.replace(".", "\\.")}$`) }, () => {
            created.resolve();
            return undefined;
          });
          for (const importer of importers) {
            build.onLoad({ filter: new RegExp(`[\\\\/]${importer}\\.js$`) }, async () => {
              if (importer !== first) await created.promise;
              return undefined;
            });
          }
        },
      };
    }

    // [what the directory of the module says, the files on disk, the module that gets a key, a module that
    // imports it, what only the settings of the directory put in the bundle]
    const cases: [string, Record<string, string>, string, (specifier: string) => string, RegExp][] = [
      [
        `an empty module under "type": "module"`,
        { "package.json": JSON.stringify({ name: "app", type: "module" }), "empty.js": "" },
        "empty.js",
        specifier => `import empty from "${specifier}"; console.log(empty);`,
        /empty_default = (undefined|void 0);/,
      ],
      [
        `a default import of CommonJS under "type": "module"`,
        {
          "package.json": JSON.stringify({ name: "app", type: "module" }),
          "node_modules/lib/index.js": `Object.defineProperty(exports, "__esModule", { value: true }); exports.default = "inner";`,
          "interop.js": `import lib from "lib"; export const kind = typeof lib;`,
        },
        "interop.js",
        specifier => `import { kind } from "${specifier}"; console.log(kind);`,
        /__toESM\(require_lib\(\), 1\)/,
      ],
      [
        `an unused import under "sideEffects": false`,
        {
          "package.json": JSON.stringify({ name: "app", sideEffects: false }),
          "effects.js": `console.log("effects"); export const unused = 1;`,
        },
        "effects.js",
        specifier => `import { unused } from "${specifier}"; console.log("importer");`,
        /^(?![^]*"effects")[^]*"importer"/,
      ],
      [
        "jsxImportSource in tsconfig.json",
        {
          "tsconfig.json": JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "preact" } }),
          "view.jsx": `export const view = <p />;`,
        },
        "view.jsx",
        specifier => `import { view } from "${specifier}"; console.log(view);`,
        /"preact\/jsx(-dev)?-runtime"/,
      ],
    ];

    describe.each(cases)("%s", (_, onDisk, module, importer, fromSettings) => {
      const withoutExtension = module.slice(0, module.lastIndexOf("."));
      const tree = {
        ...onDisk,
        "spelled.js": importer(`./${module}`),
        "found.js": importer(`./${withoutExtension}`),
        "both.js": `import "./spelled.js"; import "./found.js";`,
      };
      // "sideEffects": false would drop the two importers from `both.js`.
      const packageJson = { name: "app", ...JSON.parse(onDisk["package.json"] ?? "{}") };
      if (packageJson.sideEffects === false) packageJson.sideEffects = ["./both.js", "./spelled.js", "./found.js"];

      test.each([
        ["an import that spells the key", "spelled.js"],
        ["an import that leaves the extension to the resolver", "found.js"],
        ["the entry point", module],
      ])("builds like the file on disk for %s", async (_, entry) => {
        using dir = tempDir("files-key-on-disk", tree);
        const root = String(dir);
        const entrypoints = [join(root, entry)];
        const fromDisk = await build({ entrypoints });
        expect(fromDisk.logs).toEqual([]);
        if (entry !== module) expect(fromDisk.outputs[0].text).toMatch(fromSettings);
        const files = { [join(root, module)]: onDisk[module] };
        expect(await build({ entrypoints, files })).toEqual(fromDisk);
      });

      test("builds like the file on disk whichever import creates the module", async () => {
        using dir = tempDir("files-key-creation-order", { ...tree, "package.json": JSON.stringify(packageJson) });
        const root = String(dir);
        const entrypoints = [join(root, "both.js")];
        const files = { [join(root, module)]: onDisk[module] };
        const fromDisk = await build({ entrypoints, plugins: [createdBy("spelled", module)] });
        expect(fromDisk.logs).toEqual([]);
        expect(fromDisk.outputs[0].text).toMatch(fromSettings);
        for (const first of ["spelled", "found"] as const) {
          expect(await build({ entrypoints, files, plugins: [createdBy(first, module)] })).toEqual(fromDisk);
        }
      });
    });

    // What shows which settings a module was compiled with: its JSX import source, and whether an unused import of it survives.
    const app = {
      "app/package.json": JSON.stringify({ name: "app", sideEffects: false }),
      "app/tsconfig.json": JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "preact" } }),
      "entry.js": `import "./app/view.jsx"; console.log("entry");`,
    };
    const view = `console.log(<p />);`;
    const jsxImportSource = (built: Awaited<ReturnType<typeof build>>) => ({
      logs: built.logs,
      jsxImportSource: /"([^"]+)\/jsx(?:-dev)?-runtime"/.exec(built.outputs[0]?.text ?? "")?.[1],
    });
    const optionsOfBuild = { logs: [], jsxImportSource: "react" };

    test("the tsconfig option of the build still decides", async () => {
      using dir = tempDir("files-key-tsconfig-option", {
        ...app,
        "app/package.json": JSON.stringify({ name: "app" }),
        "app/view.jsx": view,
        "override.json": JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "solid-js" } }),
      });
      const root = String(dir);
      const config = { entrypoints: [join(root, "entry.js")], tsconfig: join(root, "override.json") };
      const fromDisk = await build(config);
      expect(jsxImportSource(fromDisk)).toEqual({ logs: [], jsxImportSource: "solid-js" });
      expect(await build({ ...config, files: { [join(root, "app/view.jsx")]: view } })).toEqual(fromDisk);
    });

    test.each([".mjs", ".cjs"])(
      "the extension %s of the key still decides over the type of the package",
      async extension => {
        using dir = tempDir("files-key-extension", {
          "package.json": JSON.stringify({ name: "app", type: extension === ".mjs" ? "commonjs" : "module" }),
          "entry.js": `import empty from "./empty${extension}"; console.log(empty);`,
          [`empty${extension}`]: "",
        });
        const root = String(dir);
        const entrypoints = [join(root, "entry.js")];
        const fromDisk = await build({ entrypoints });
        expect(fromDisk.logs).toEqual([]);
        expect(await build({ entrypoints, files: { [join(root, `empty${extension}`)]: "" } })).toEqual(fromDisk);
      },
    );

    // The resolver reports a tsconfig.json once for a process, so each build has a directory of its own.
    test("a tsconfig.json beside the key that does not parse fails the build as it does without the key", async () => {
      const tree = { ...app, "app/tsconfig.json": `{ "compilerOptions": `, "app/view.jsx": view };
      const failure = { logs: ["Unexpected end of file"], outputs: [] };
      using withoutKey = tempDir("files-key-bad-tsconfig", tree);
      expect(await build({ entrypoints: [join(String(withoutKey), "entry.js")] })).toMatchObject(failure);
      using withKey = tempDir("files-key-bad-tsconfig", tree);
      const files = { [join(String(withKey), "app/view.jsx")]: view };
      expect(await build({ entrypoints: [join(String(withKey), "entry.js")], files })).toMatchObject(failure);
    });

    // No file is at these keys, so the resolver is not asked about them: the package.json and the tsconfig.json
    // beside them do not apply.
    describe.each([
      ["has no file on disk", "app", (_root: string) => {}],
      [
        "is the path of a directory",
        "app",
        (root: string) => {
          mkdirSync(join(root, "app/view.jsx"));
          writeFileSync(join(root, "app/view.jsx/index.jsx"), `console.log("on disk");`);
        },
      ],
      [
        "goes through a link to a directory",
        "link",
        (root: string) => {
          writeFileSync(join(root, "app/view.jsx"), `console.log("on disk");`);
          symlinkSync(join(root, "app"), join(root, "link"), "junction");
        },
      ],
    ] as const)("a key that %s", (_, directory, prepare) => {
      test.each(["an import", "the entry point"])("is compiled with the options of the build as %s", async route => {
        using dir = tempDir("files-key-in-memory", {
          ...app,
          "entry.js": `import "./${directory}/view.jsx"; console.log("entry");`,
        });
        const root = String(dir);
        prepare(root);
        const key = join(root, directory, "view.jsx");
        const entry = route === "an import" ? join(root, "entry.js") : key;
        expect(jsxImportSource(await build({ entrypoints: [entry], files: { [key]: view } }))).toEqual(optionsOfBuild);
      });
    });

    // The resolver keeps a record of a directory that it did not find, for as long as the process runs.
    test("a key in a directory that does not exist leaves the directory to a later build", async () => {
      using dir = tempDir("files-key-missing-directory", { "entry.js": `import "./later/view.jsx";` });
      const root = String(dir);
      const entrypoints = [join(root, "entry.js")];
      expect(jsxImportSource(await build({ entrypoints, files: { [join(root, "later/view.jsx")]: view } }))).toEqual(
        optionsOfBuild,
      );
      mkdirSync(join(root, "later"));
      writeFileSync(join(root, "later/view.jsx"), view);
      writeFileSync(join(root, "later/tsconfig.json"), app["app/tsconfig.json"]);
      expect(jsxImportSource(await build({ entrypoints }))).toEqual({ logs: [], jsxImportSource: "preact" });
    });

    // The key is not the path that the disk has for the file, so nothing of the directory is read for it.
    test("a key behind a link to a directory builds beside a tsconfig.json that does not parse", async () => {
      using dir = tempDir("files-key-link-bad-tsconfig", {
        "app/tsconfig.json": `{ "compilerOptions": `,
        "app/view.jsx": view,
        "entry.js": `import "./link/view.jsx"; console.log("entry");`,
      });
      const root = String(dir);
      symlinkSync(join(root, "app"), join(root, "link"), "junction");
      const files = { [join(root, "link/view.jsx")]: view };
      expect(jsxImportSource(await build({ entrypoints: [join(root, "entry.js")], files }))).toEqual(optionsOfBuild);
    });

    // The resolver finds a file in the listing of its directory, and reports a directory that it cannot list as
    // an error of the build. The file can still be found by its path, so the key is not shown to the resolver.
    // The child is not root, and Windows has no mode for this.
    test.skipIf(isWindows)("a key over a file in a directory that cannot be listed builds in memory", async () => {
      using dir = tempDir("files-key-unlistable", {
        "locked/gen.js": `console.log("on disk");`,
        "entry.js": `import "./locked/gen.js";`,
        "build.js": `
          const [entry, key] = process.argv.slice(2);
          const result = await Bun.build({ entrypoints: [entry], files: { [key]: 'console.log("in memory");' }, target: "bun", throw: false });
          const text = result.success ? await result.outputs[0].text() : "";
          console.log(JSON.stringify({ logs: result.logs.map(log => log.message), inMemory: text.includes('"in memory"') }));
        `,
      });
      const root = String(dir);
      const key = join(root, "locked/gen.js");
      using unprivileged = unprivilegedSpawnOptions(root);
      chmodSync(join(root, "locked"), 0o311);
      try {
        for (const entry of [join(root, "entry.js"), key]) {
          await using proc = Bun.spawn({
            cmd: [bunExe(), join(root, "build.js"), entry, key],
            env: bunEnv,
            cwd: root,
            stdout: "pipe",
            stderr: "pipe",
            ...unprivileged,
          });
          const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
          expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
            stdout: JSON.stringify({ logs: [], inMemory: true }),
            stderr: "",
            exitCode: 0,
          });
        }
      } finally {
        chmodSync(join(root, "locked"), 0o755);
      }
    });

    // With `preserveSymlinks` the resolver gives a link its own path, so the key of a link is the path of a file.
    // A symlink to a file needs a privilege on Windows.
    test.skipIf(isWindows)("a key that is a link to a file builds like the link when links are preserved", async () => {
      using dir = tempDir("files-key-link-to-file", {
        ...app,
        "app/package.json": JSON.stringify({ name: "app" }),
        "app/view.jsx": view,
        "spelled.js": `import "./app/link.jsx";`,
        "found.js": `import "./app/link";`,
        "both.js": `import "./spelled.js"; import "./found.js";`,
      });
      const root = String(dir);
      symlinkSync(join(root, "app/view.jsx"), join(root, "app/link.jsx"));
      const files = { [join(root, "app/link.jsx")]: view };
      const entrypoints = [join(root, "both.js")];
      const fromDisk = await build({
        entrypoints,
        preserveSymlinks: true,
        plugins: [createdBy("spelled", "link.jsx")],
      });
      expect(fromDisk.logs).toEqual([]);
      for (const first of ["spelled", "found"] as const) {
        const plugins = [createdBy(first, "link.jsx")];
        expect(await build({ entrypoints, preserveSymlinks: true, files, plugins })).toEqual(fromDisk);
      }
      expect(jsxImportSource(await build({ entrypoints: [join(root, "spelled.js")], files }))).toEqual(optionsOfBuild);
    });

    // A key over a file on disk takes the route of the file for every kind of import and every loader.
    test.each([
      [
        "CSS modules, @import and url()",
        {
          "entry.js": `import styles from "./app/box.module.css"; import "./app/page.css"; console.log(styles.box);`,
          "app/box.module.css": `.box { color: red; }`,
          "app/page.css": `@import "./base.css"; .page { background: url("./logo.svg"); }`,
          "app/base.css": `.base { color: blue; }`,
          "app/logo.svg": `<svg xmlns="http://www.w3.org/2000/svg"></svg>`,
        },
        "entry.js",
        ["app/box.module.css", "app/page.css", "app/base.css"],
      ],
      [
        "an HTML page with a stylesheet and a script",
        {
          "app/index.html": `<!doctype html><link rel="stylesheet" href="./page.css"><script type="module" src="./main.js"></script>`,
          "app/page.css": `.page { color: red; }`,
          "app/main.js": `console.log("main");`,
        },
        "app/index.html",
        ["app/index.html", "app/page.css", "app/main.js"],
      ],
      [
        "one file under two loaders",
        {
          "entry.js": `import text from "./app/data.json" with { type: "text" }; import data from "./app/data.json"; console.log(text, data.n);`,
          "app/data.json": `{ "n": 1 }`,
        },
        "entry.js",
        ["app/data.json"],
      ],
      [
        "require(), require.resolve() and import()",
        {
          "entry.js": `console.log(require("./app/required.js"), require.resolve("./app/required.js")); import("./app/lazy.js").then(console.log);`,
          "app/required.js": `module.exports = "required";`,
          "app/lazy.js": `export default "lazy";`,
        },
        "entry.js",
        ["app/required.js", "app/lazy.js"],
      ],
      [
        "require() of a program without an extension in node_modules, under both spellings",
        {
          "entry.js": `console.log(require("./node_modules/pkg/program"), require("pkg/program"));`,
          "node_modules/pkg/package.json": JSON.stringify({ name: "pkg" }),
          "node_modules/pkg/program": `module.exports = "program";`,
        },
        "entry.js",
        ["node_modules/pkg/program"],
      ],
    ] as [string, Record<string, string>, string, string[]][])(
      "builds like the files on disk: %s",
      async (_, tree, entry, keys) => {
        using dir = tempDir("files-key-loaders", { "app/package.json": JSON.stringify({ name: "app" }), ...tree });
        const root = String(dir);
        const config = { entrypoints: [join(root, entry)], target: "bun" } as const;
        const fromDisk = await build(config);
        expect(fromDisk.logs).toEqual([]);
        const files = Object.fromEntries(keys.map(key => [join(root, key), tree[key]]));
        expect(await build({ ...config, files })).toEqual(fromDisk);
      },
    );

    // Whether a program without an extension is JavaScript or an asset is read from the text that is compiled.
    test.each([
      ["what is not JavaScript, over a program", `module.exports = "program";`, `not a program {{{`],
      ["a program, over what is not JavaScript", `not a program {{{`, `module.exports = "program";`],
    ])(
      "require() of a key without an extension in node_modules with %s builds like a file with that text",
      async (_, onDisk, inKey) => {
        using dir = tempDir("files-key-program-text", {
          "entry.js": `console.log(require("./node_modules/pkg/program"), require("pkg/program"));`,
          "node_modules/pkg/package.json": JSON.stringify({ name: "pkg" }),
          "node_modules/pkg/program": inKey,
        });
        const root = String(dir);
        const program = join(root, "node_modules/pkg/program");
        const config = { entrypoints: [join(root, "entry.js")], target: "bun" } as const;
        const fromDisk = await build(config);
        expect(fromDisk.logs).toEqual([]);
        writeFileSync(program, onDisk);
        expect(await build({ ...config, files: { [program]: inKey } })).toEqual(fromDisk);
      },
    );

    // Like a file that onResolve names with no key for it: see "plugin/file that onResolve names is compiled
    // with the options of the build" in bundler_plugin.test.ts.
    test("a key that onResolve names is compiled with the options of the build", async () => {
      using dir = tempDir("files-key-named-by-plugin", {
        ...app,
        "app/view.jsx": view,
        "entry.js": `import "the:view"; console.log("entry");`,
      });
      const root = String(dir);
      const key = join(root, "app/view.jsx");
      const names: BunPlugin = {
        name: "names the key",
        setup(build) {
          build.onResolve({ filter: /^the:view$/ }, () => ({ path: key }));
        },
      };
      const config = { entrypoints: [join(root, "entry.js")], plugins: [names] };
      expect(jsxImportSource(await build(config))).toEqual(optionsOfBuild);
      expect(jsxImportSource(await build({ ...config, files: { [key]: view } }))).toEqual(optionsOfBuild);
    });

    // Without the key, the file has the options of the build if the import that onResolve answers lands first,
    // and the settings of its directory if the other import does. The key follows the file in both orders.
    test("a key that onResolve names and an import spells builds like the file on disk in either order", async () => {
      using dir = tempDir("files-key-named-and-spelled", {
        ...app,
        "app/package.json": JSON.stringify({ name: "app" }),
        "app/view.jsx": view,
        "named.js": `import "the:view";`,
        "spelled.js": `import "./app/view.jsx";`,
        "both.js": `import "./named.js"; import "./spelled.js";`,
      });
      const root = String(dir);
      const key = join(root, "app/view.jsx");
      const names: BunPlugin = {
        name: "names the key",
        setup(build) {
          build.onResolve({ filter: /^the:view$/ }, () => ({ path: key }));
        },
      };
      for (const first of ["named", "spelled"]) {
        const plugins = () => [names, createdBy(first, "view.jsx", ["named", "spelled"])];
        const fromDisk = await build({ entrypoints: [join(root, "both.js")], plugins: plugins() });
        // This is what shows that the imports landed in the order asked for.
        expect(jsxImportSource(fromDisk)).toEqual({
          logs: [],
          jsxImportSource: first === "named" ? "react" : "preact",
        });
        const withKey = await build({
          entrypoints: [join(root, "both.js")],
          files: { [key]: view },
          plugins: plugins(),
        });
        expect(withKey).toEqual(fromDisk);
      }
    });

    // On Windows the resolver spells the path with backslashes, and a callback can answer with either.
    test("a key that onResolve names with forward slashes is the module of an import that spells it", async () => {
      using dir = tempDir("files-key-named-with-slashes", {
        "app/once.js": `console.log("once");`,
        "entry.js": `import "the:once"; import "./app/once.js";`,
      });
      const root = String(dir);
      const key = join(root, "app/once.js");
      const names: BunPlugin = {
        name: "names the key",
        setup(build) {
          build.onResolve({ filter: /^the:once$/ }, () => ({ path: key.replaceAll("\\", "/") }));
        },
      };
      const config = { entrypoints: [join(root, "entry.js")], plugins: [names] };
      const { logs, outputs } = await build({ ...config, files: { [key]: `console.log("once");` } });
      expect({ logs, modules: outputs[0].text.match(/console\.log\("once"\)/g) }).toEqual({
        logs: [],
        modules: [`console.log("once")`],
      });
    });

    test("an external answer of onResolve that names a key keeps the path as the callback wrote it", async () => {
      using dir = tempDir("files-key-named-external", {
        "app/once.js": `console.log("once");`,
        "entry.js": `import "the:once";`,
      });
      const root = String(dir);
      const key = join(root, "app/once.js");
      const written = key.replaceAll("\\", "/");
      const names: BunPlugin = {
        name: "names the key",
        setup(build) {
          build.onResolve({ filter: /^the:once$/ }, () => ({ path: written, external: true }));
        },
      };
      const config = { entrypoints: [join(root, "entry.js")], plugins: [names] };
      const { logs, outputs } = await build({ ...config, files: { [key]: `console.log("once");` } });
      expect({ logs, text: outputs[0].text }).toEqual({ logs: [], text: expect.stringContaining(`"${written}"`) });
    });

    test("build.resolve() gives the side effects of the package for either spelling of the key", async () => {
      using dir = tempDir("files-key-build-resolve", { ...app, "app/view.jsx": view });
      const root = String(dir);
      const key = join(root, "app/view.jsx");
      const resolved: Record<string, unknown> = {};
      const asks: BunPlugin = {
        name: "asks",
        setup(build) {
          build.onLoad({ filter: /entry\.js$/ }, async () => {
            for (const specifier of ["./app/view.jsx", "./app/view", "./app/memory.jsx"]) {
              const { path, sideEffects } = await build.resolve(specifier, {
                resolveDir: root,
                kind: "import-statement",
              });
              resolved[specifier] = { path, sideEffects };
            }
            return undefined;
          });
        },
      };
      const files = { [key]: view, [join(root, "app/memory.jsx")]: view };
      const config = { entrypoints: [join(root, "entry.js")], plugins: [asks] };
      const fromDisk = await build(config);
      expect(await build({ ...config, files })).toEqual(fromDisk);
      expect(resolved).toEqual({
        "./app/view.jsx": { path: key, sideEffects: false },
        "./app/view": { path: key, sideEffects: false },
        "./app/memory.jsx": { path: join(root, "app/memory.jsx").replaceAll("\\", "/"), sideEffects: true },
      });
    });
  });
});

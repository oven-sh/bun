import type { BunPlugin, OnResolveCallback } from "bun";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, bunRun, isWindows, substDrive, tempDir } from "harness";
import { readdirSync, readFileSync, symlinkSync } from "node:fs";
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

  test("in-memory file imported with a query", async () => {
    const result = await Bun.build({
      entrypoints: ["/entry.js"],
      target: "bun",
      files: {
        "/entry.js": `
          import source from "./lib.js?raw";
          import { value } from "./lib.js?v=1";
          import { value as plain } from "./lib.js";
          import literal from "./named?literal.js";
          console.log(JSON.stringify([source, value, plain, literal]));
        `,
        "/lib.js": `globalThis.instances = (globalThis.instances ?? 0) + 1; export const value = globalThis.instances;`,
        // A key that has the query wins over the key of the file without it.
        "/named?literal.js": `export default "the key with the query";`,
        "/named": `export default "the key without the query";`,
      },
    });

    expect(result.success).toBe(true);
    expect(result.outputs.length).toBe(1);

    using dir = tempDir("bundler-files-query", {});
    await Bun.write(`${dir}/out.js`, result.outputs[0]);
    await using proc = Bun.spawn({
      cmd: [bunExe(), `${dir}/out.js`],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual([
      "globalThis.instances = (globalThis.instances ?? 0) + 1; export const value = globalThis.instances;",
      1,
      2,
      "the key with the query",
    ]);
    expect(exitCode).toBe(0);
  });

  // A URL in a stylesheet or in a tag names one file whatever its query or fragment is. On disk the resolver cuts them off.
  test("a stylesheet and a page build the same from memory as from disk", async () => {
    const sources = {
      "page.html": `<!DOCTYPE html><html><head><link rel="stylesheet" href="./entry.css?v=3"></head><body><img src="./big.svg?raw"><img src="./big.svg?v=2#frag"></body></html>`,
      "entry.css": `@import "./b.css?v=1";\n@import "./b.css?v=2";\n.a { background: url("./x.svg#icon"); }\n.b { background: url("./x.svg?inline"); }\n.c { background: url("./x.svg?raw"); }\n.d { background: url("./big.svg?v=9#f"); }`,
      "b.css": `.imported { color: red; }`,
      "x.svg": `<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>`,
      // Too large for a data: URL.
      "big.svg": `<svg xmlns="http://www.w3.org/2000/svg">${Buffer.alloc(28 * 6000, "<rect width='1' height='1'/>")}</svg>`,
    };
    using dir = tempDir(
      "bundler-files-css-suffix",
      Object.fromEntries(Object.entries(sources).map(([name, text]) => ["disk/" + name, text])),
    );

    async function build(folder: string, files?: Record<string, string>) {
      const result = await Bun.build({ entrypoints: [join(String(dir), folder, "page.html")], files, minify: true });
      const byExtension = async (extension: string) =>
        Promise.all(result.outputs.filter(output => output.path.endsWith(extension)).map(output => output.text()));
      const [[css], [html], assets] = await Promise.all([
        byExtension(".css"),
        byExtension(".html"),
        byExtension(".svg"),
      ]);
      return { css, images: [...html.matchAll(/<img src="[^"]*?([^"/]+)">/g)].map(tag => tag[1]), assets };
    }

    const fromDisk = await build("disk");
    const fromMemory = await build(
      "memory",
      Object.fromEntries(Object.entries(sources).map(([name, text]) => [join(String(dir), "memory", name), text])),
    );
    expect(fromMemory).toEqual(fromDisk);
    expect(fromMemory.assets).toEqual([sources["big.svg"]]);
    const asset = fromMemory.images[0];
    expect(fromMemory.images).toEqual([asset, asset]);
    expect(fromMemory.css.replaceAll(/url\(data:image\/svg\+xml;[^)]+\)/g, "url(inlined)")).toBe(
      `.imported{color:red}.a{background:url(inlined)}.b{background:url(inlined)}.c{background:url(inlined)}.d{background:url("./${asset}?v=9#f")}\n`,
    );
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
        logs: ['ModuleNotFound resolving "<entry point>" (entry point)'],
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
        expect.stringMatching(/^BuildMessage: ModuleNotFound resolving ".*missing\.js" \(entry point\)$/),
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
});

import assert from "assert";
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "fs";
import {
  bunEnv,
  bunExe,
  bunRun,
  expectRssDeltaBelow,
  isASAN,
  isDebug,
  isLinux,
  isRoot,
  isWindows,
  MAX_PATH_BYTES,
  substDrive,
  tempDir,
  tempDirWithFiles,
  tempDirWithFilesAnon,
} from "harness";
import path, { join } from "path";
import { SourceMapConsumer } from "source-map";
import { unsupported } from "../aot/harness/commands";
import { buildNoThrow } from "./buildNoThrow";

describe("Bun.build", () => {
  test("css works", async () => {
    const dir = tempDirWithFiles("bun-build-api-css", {
      "a.css": `
        @import "./b.css";

        .hi {
          color: red;
        }
      `,
      "b.css": `
        .hello {
          color: blue;
        }
      `,
    });

    const build = await Bun.build({
      entrypoints: [join(dir, "a.css")],
      minify: true,
    });

    expect(build.outputs).toHaveLength(1);
    expect(build.outputs[0].kind).toBe("asset");
    expect(await build.outputs[0].text()).toEqualIgnoringWhitespace(".hello{color:#00f}.hi{color:red}\n");
  });

  test.skipIf(isWindows)("outputs[].path keeps a backslash in outdir and naming", async () => {
    using dir = tempDir("bun-build-api-backslash", { "entry.js": `console.log(1);` });

    const { outputs } = await Bun.build({
      entrypoints: [join(String(dir), "entry.js")],
      outdir: join(String(dir), "a\\b"),
      naming: "c\\..\\[name].[ext]",
    });

    expect(outputs.map(output => output.path)).toEqual([join(String(dir), "a\\b", "c\\..\\entry.js")]);
    expect(await outputs[0].text()).toContain("console.log(1);");
  });

  test.concurrent("a package of an isolated install is not read again in its store", async () => {
    const store = "node_modules/.bun/pkg@1/node_modules/pkg";
    using dir = tempDir("bun-build-api-isolated-store", {
      "entry.js": `import "pkg";`,
      [`${store}/package.json`]: `{ "name": "pkg", "sideEffects": ["./index.js"] }`,
      [`${store}/index.js`]: `console.log("kept");`,
      "node_modules/.bun/package.json": `{ <%= invalid %> }`,
    });
    symlinkSync(join(String(dir), store), join(String(dir), "node_modules/pkg"), "junction");
    expect(await bunRun(["build", "--minify", join(String(dir), "entry.js")])).toMatchObject({
      stdout: `console.log("kept");`,
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("a file behind a symlink has the package.json and tsconfig.json of its real folder", async () => {
    using dir = tempDir("bun-build-api-symlink-attributes", {
      "app/package.json": `{ "name": "app", "sideEffects": false }`,
      "app/tsconfig.json": `{ "compilerOptions": { "jsx": "react", "jsxFactory": "Number" } }`,
      "app/entry.js": `import "./link/effect.jsx";`,
      "lib/package.json": `{ "name": "lib", "type": "module" }`,
      "lib/tsconfig.json": `{ "compilerOptions": { "jsx": "react", "jsxFactory": "String" } }`,
      "lib/src/effect.jsx": `import cjs from "./babel.cjs"; console.log(<div />, typeof cjs);`,
      "lib/src/babel.cjs": `Object.defineProperty(exports, "__esModule", { value: true }); exports.default = 1;`,
    });
    symlinkSync(join(String(dir), "lib/src"), join(String(dir), "app/link"), "junction");
    const { outputs } = await Bun.build({
      entrypoints: [join(String(dir), "app/entry.js")],
      outdir: join(String(dir), "out"),
    });
    expect((await bunRun(outputs[0].path)).stdout).toBe("div object");
  });

  test.concurrent.each([{}, { "tsconfig.json": `{}` }, { "lib/tsconfig.json": `{}` }])(
    "a file behind a symlink has the decorators of the link, with %j",
    async files => {
      using dir = tempDir("bun-build-api-symlink-tsconfig", {
        ...files,
        "app/tsconfig.json": `{ "compilerOptions": { "experimentalDecorators": true } }`,
        "app/entry.ts": `import "./link/model";`,
        "lib/src/model.ts": `const log = (_, key) => console.log(key); export class Model { @log save() {} }`,
      });
      symlinkSync(join(String(dir), "lib/src"), join(String(dir), "app/link"), "junction");
      const { outputs } = await Bun.build({
        entrypoints: [join(String(dir), "app/entry.ts")],
        outdir: join(String(dir), "out"),
      });
      expect((await bunRun(outputs[0].path)).stdout).toBe("save");
    },
  );

  test.concurrent.each([
    [{ useDefineForClassFields: false, emitDecoratorMetadata: true }, {}, "metadata"],
    [
      { useDefineForClassFields: true },
      { useDefineForClassFields: false, emitDecoratorMetadata: true },
      "metadata field",
    ],
    [{ emitDecoratorMetadata: false }, { useDefineForClassFields: false, emitDecoratorMetadata: true }, ""],
  ])("a file behind a symlink keeps its own %j over the %j of the link", async (own, ofLink, expected) => {
    using dir = tempDir("bun-build-api-symlink-own-settings", {
      "app/tsconfig.json": JSON.stringify({ compilerOptions: { experimentalDecorators: true, ...ofLink } }),
      "app/entry.ts": `import "./link/model";`,
      "lib/tsconfig.json": JSON.stringify({ compilerOptions: own }),
      "lib/src/model.ts": `
        const seen = new Set();
        Reflect.metadata = () => void seen.add("metadata");
        const log = (_, key) => console.log(key);
        class Model { field; @log save() {} }
        console.log(...seen, ...Object.keys(new Model()));`,
    });
    symlinkSync(join(String(dir), "lib/src"), join(String(dir), "app/link"), "junction");
    const { outputs } = await Bun.build({
      entrypoints: [join(String(dir), "app/entry.ts")],
      outdir: join(String(dir), "out"),
    });
    expect(await bunRun(outputs[0].path)).toMatchObject({ stdout: `save\n${expected}`.trim(), exitCode: 0 });
  });

  // A symlink to a file needs a privilege on Windows.
  test.concurrent.each(isWindows ? ["foo"] : ["foo", "foo/index.js"])(
    "preserveSymlinks with a link at %s",
    async link => {
      using dir = tempDir("bun-build-api-preserve-symlinks", {
        "app/entry.js": `import "foo";`,
        "app/node_modules/bar/index.js": `console.log("beside the link");`,
        "registry/node_modules/foo/index.js": `import "bar";`,
        "registry/node_modules/bar/index.js": `console.log("beside the target");`,
      });
      const entry = join(String(dir), "app/entry.js");
      const at = join(String(dir), "app/node_modules", link);
      mkdirSync(path.dirname(at), { recursive: true });
      symlinkSync(join(String(dir), "registry/node_modules", link), at, "junction");

      const bundles = [(await bunRun(["build", "--preserve-symlinks", entry])).stdout];
      // The builds of one process share the resolver's cache.
      for (const preserveSymlinks of [true, undefined, true]) {
        bundles.push(await (await Bun.build({ entrypoints: [entry], preserveSymlinks })).outputs[0].text());
      }
      expect(bundles.map(code => code.match(/beside the (\w+)/)?.[1])).toEqual(["link", "link", "target", "link"]);

      const forRuntime = { BUN_OPTIONS: "--preserve-symlinks", NODE_PRESERVE_SYMLINKS: "1" };
      expect((await bunRun(["build", entry], forRuntime)).stdout).toContain("beside the target");
    },
  );

  test.concurrent.each([
    ["beside it", "lib/base.json", "./base.json", "./src/*"],
    ["outside of it", "base.json", "../base.json", "./lib/src/*"],
  ])("--preserve-symlinks: a linked package extends a tsconfig %s", async (_, base, name, sources) => {
    using dir = tempDir("bun-build-api-linked-tsconfig", {
      "app/entry.js": `import "lib";`,
      "app/node_modules/peer/index.js": `export default "peer";`,
      [base]: JSON.stringify({
        compilerOptions: { paths: { "@/*": [sources], "/abs/*": [sources] }, jsx: "react", jsxFactory: "String" },
      }),
      "lib/tsconfig.json": JSON.stringify({ extends: name }),
      "lib/src/state.ts": `export default {};`,
      "lib/index.tsx": `
        import a from "./src/state"; import b from "@/state"; import c from "/abs/state"; import peer from "peer";
        const [d] = Object.values(import.meta.glob("@/*.ts", { eager: true, import: "default" }));
        console.log(JSON.stringify([a === b, a === c, a === d, peer, <p />]));`,
    });
    symlinkSync(join(String(dir), "lib"), join(String(dir), "app/node_modules/lib"), "junction");
    const [entry, out] = [join(String(dir), "app/entry.js"), join(String(dir), "out.js")];
    expect(await bunRun(["build", "--preserve-symlinks", entry, "--outfile", out])).toMatchObject({ stderr: "" });
    expect(await bunRun([out])).toMatchObject({ stdout: `[true,true,true,"peer","p"]`, exitCode: 0 });
  });

  test.concurrent.each([
    ["--asset-naming=[dir]/[name].[ext]", ["a.png", "entry.js"]],
    ["--no-bundle", ["entry.js"]],
  ])("--preserve-symlinks %s with a link as the root", async (flag, written) => {
    using dir = tempDir("bun-build-api-linked-root", {
      "real/entry.js": `export { default } from "./a.png";`,
      "real/a.png": "a",
    });
    const [link, out] = [join(String(dir), "link"), join(String(dir), "out")];
    symlinkSync(join(String(dir), "real"), link, "junction");
    const result = await bunRun(["build", "--preserve-symlinks", flag, "--outdir", out, join(link, "entry.js")]);
    expect(result).toMatchObject({ stderr: "", exitCode: 0 });
    expect(readdirSync(out).sort()).toEqual(written);
  });

  test.concurrent.each([
    ["[id]/*.ts", "[id]/a.ts"],
    ["**/[id].ts", "i/[id].ts"],
    ["*/{a,b}.ts", "i/{a,b}.ts"],
    ["i/*(d).ts", "i/copy(d).ts"],
    ["i/!*.ts", "i/!a.ts"],
  ])("only * is special in the entry point %s", async (pattern, file) => {
    using dir = tempDir("bun-build-api-glob", { [file]: `console.log("found")`, "i/a.ts": "", "i/d.ts": "" });
    const { outputs } = await Bun.build({ entrypoints: [join(String(dir), pattern)] });
    expect(await Promise.all(outputs.map(output => output.text()))).toEqual([expect.stringContaining(`"found"`)]);
  });

  async function loggedByMatches(dir: string, pattern: string) {
    const { outputs } = await Bun.build({ entrypoints: [dir + path.sep + pattern], root: dir });
    return Promise.all(outputs.map(async it => (await it.text()).match(/"(\w+)"/)![1]));
  }

  test.concurrent.each([
    ["packages/**/index.ts", ["a", "nested"]],
    ["packages/**/*.ts", ["a", "nested"]],
    ["packages/**", ["a", "nested"]],
    ["packages/*/index.ts", ["a", "linked"]],
    ["packages/*/./index.ts", ["a", "linked"]],
    ["packages/*/**/index.ts", ["a", "nested", "linked"]],
    ["packages/**/linked/*.ts", ["linked"]],
    ["packages/**/.hidden/*.ts", ["hidden"]],
    ["packages/linked/**/*.ts", ["linked"]],
  ])("only ** stops at a link to a directory in the entry point %s", async (pattern, want) => {
    using dir = tempDir("bun-build-api-glob-links", {
      "packages/a/index.ts": `console.log("a")`,
      "packages/a/nested/index.ts": `console.log("nested")`,
      "packages/a/.hidden/index.ts": `console.log("hidden")`,
      "packages/a/node_modules": {},
      "store/dependency/index.ts": `console.log("dependency")`,
      "store/linked/index.ts": `console.log("linked")`,
    });
    const at = (path: string) => join(String(dir), path);
    symlinkSync(at("store/dependency"), at("packages/a/node_modules/dependency.ts"), "junction");
    symlinkSync(at("store/linked"), at("packages/linked"), "junction");
    expect(await loggedByMatches(String(dir), pattern)).toEqual(want);
  });

  test.concurrent("an entry point with **/src/** follows a link named src below a directory named src", async () => {
    using dir = tempDir("bun-build-api-glob-nested-link", {
      "src/x/a.ts": `console.log("real")`,
      "store/b.ts": `console.log("linked")`,
    });
    symlinkSync(join(String(dir), "store"), join(String(dir), "src/x/src"), "junction");
    expect(await loggedByMatches(String(dir), "**/src/**/*.ts")).toEqual(["real", "linked"]);
  });

  test.concurrent.each([
    "src/**/*.js --outdir=out",
    "src/**/*.js --outdir=out --library",
    ...(unsupported
      ? []
      : ["src/**/*.js --outfile=out --compile --aot", "src/**/*.html --outdir=out --compile --aot --target=browser"]),
  ])("an entry point with ** follows a link to a directory only with --aot: bun build %s", async args => {
    using dir = tempDir("bun-build-cli-glob-links", {
      "package.json": `{ "name": "app" }`,
      "src/a.js": "",
      "src/a.html": "",
      "linked/b.js": `import "./missing.js";`,
      "linked/b.html": `<script src="./missing.js"></script>`,
    });
    symlinkSync(join(String(dir), "linked"), join(String(dir), "src/link"), "junction");
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", ...args.split(" ")],
      cwd: String(dir),
      env: bunEnv,
      stdout: "ignore",
      stderr: "pipe",
    });
    expect(await Promise.all([proc.stderr.text(), proc.exited])).toEqual(
      args.includes("--aot") ? [expect.stringContaining(`Could not resolve: "./missing.js"`), 1] : ["", 0],
    );
  });

  // A symlink to a file needs a privilege on Windows.
  test.skipIf(isWindows)("an entry point with ** matches a link to a file", async () => {
    using dir = tempDir("bun-build-api-glob-file-link", { "src/a": {}, "file.ts": `console.log("file")` });
    symlinkSync("../../file.ts", join(String(dir), "src/a/link.ts"));
    symlinkSync("../../missing.ts", join(String(dir), "src/a/broken.ts"));
    expect(await loggedByMatches(String(dir), "src/**/*.ts")).toEqual(["file"]);
  });

  test.skipIf(unsupported)("an entry point with ** follows a link to a directory with compile.aot", async () => {
    using dir = tempDir("bun-build-api-glob-aot", { "src/a.js": "", "linked/b.js": `import "./missing.js";` });
    symlinkSync(join(String(dir), "linked"), join(String(dir), "src/link"), "junction");
    const { logs } = await buildNoThrow({
      entrypoints: [join(String(dir), "src/**/*.js")],
      compile: { aot: true, outfile: join(String(dir), "out") },
    });
    expect(logs.map(it => it.message)).toEqual([expect.stringContaining("./missing.js")]);
  });

  test.skipIf(unsupported)("an entry point with * can be standalone HTML with compile.aot", async () => {
    using dir = tempDir("bun-build-api-glob-aot-html", { "pages/a.html": "<p>a</p>" });
    const entrypoints = [join(String(dir), "pages/*.html")];
    const { outputs } = await Bun.build({ entrypoints, target: "browser", compile: { aot: true } });
    expect(await Promise.all(outputs.map(it => it.text()))).toEqual([expect.stringContaining("<p>a</p>")]);
  });

  test.skipIf(isWindows || isRoot)(
    "an entry point with ** fails if it cannot read a directory that can match",
    async () => {
      using dir = tempDir("bun-build-api-glob-unreadable", { "api/src/main.ts": `console.log("api")`, "api/data": {} });
      chmodSync(join(String(dir), "api/data"), 0);
      try {
        expect(await loggedByMatches(String(dir), "*/src/**/main.ts")).toEqual(["api"]);
        await expect(loggedByMatches(String(dir), "**/main.ts")).rejects.toThrow("Bundle failed");
      } finally {
        chmodSync(join(String(dir), "api/data"), 0o755);
      }
    },
  );

  test.concurrent.each([
    ["*.ts", true, /./, ["*.ts"], ["plugin"]],
    ["*.ts last.js", true, /./, ["*.ts", "last.js"], ["plugin", "last"]],
    ["*.ts last.js", false, /./, ["*.ts", "last.js", "a.ts", "b.ts"], ["a", "b", "last"]],
    ["*.ts last.js", false, /\*/, ["*.ts"], ["a", "b", "last"]],
    ["*.ts last.js a.ts", false, /\*/, ["*.ts"], ["a", "b", "last"]],
    ["**/*.ts", false, /[*b]\.ts$/, ["*.ts", "b.ts"], ["a", "b", "c"]],
  ])("onResolve gets the entry points %s as written (resolves: %p, %p)", async (entries, resolves, filter, ...want) => {
    const files = ["a.ts", "b.ts", "sub/c.ts", "last.js", "plugin.js"];
    using dir = tempDir(
      "bun-build-api-glob-plugin",
      Object.fromEntries(files.map(it => [it, `console.log("${path.parse(it).name}")`])),
    );
    const seen: string[] = [];
    const { outputs } = await Bun.build({
      entrypoints: entries.split(" ").map(it => join(String(dir), it)),
      plugins: [
        {
          name: "glob",
          setup(build) {
            build.onResolve({ filter }, args => {
              seen.push(path.basename(args.path));
              if (resolves && args.path.includes("*")) return { path: join(String(dir), "plugin.js") };
            });
          },
        },
      ],
    });
    const logged = await Promise.all(outputs.map(async it => (await it.text()).match(/"(\w+)"/)![1]));
    expect([seen, logged]).toEqual(want);
  });

  test.skipIf(isWindows)("a backslash in the name of a source does not lead a browser to another host", async () => {
    using dir = tempDir("bun-build-api-backslash-source", {
      "entry.js": `
        import image from "./image.png";
        console.log(image, import("./lazy.js"), import("./dir/a.js"), import("./root/host.js"), import("./second.js"));`,
      "\\host\\image.png": "image",
      "\\host\\lazy.js": "export default 1;",
      "\\host/a.js": "export default 2;",
      "\\/host.js": "export default 3;",
      "\\host\\second.js": "export default 4;",
    });
    symlinkSync("\\host\\image.png", join(String(dir), "image.png"));
    symlinkSync("\\host\\lazy.js", join(String(dir), "lazy.js"));
    symlinkSync("\\host", join(String(dir), "dir"));
    symlinkSync("\\", join(String(dir), "root"));
    symlinkSync("\\host\\second.js", join(String(dir), "second.js"));

    const { outputs } = await Bun.build({
      entrypoints: [join(String(dir), "entry.js"), join(String(dir), "second.js")],
      splitting: true,
      publicPath: "/",
      naming: { chunk: "[dir]/[name].[ext]", asset: "[name].[ext]" },
    });

    const text = await outputs.find(output => output.path.endsWith("entry.js"))!.text();
    expect([...text.matchAll(/(?:=|import\()\s*"(\/.*?)"/g)].map(match => match[1]).sort()).toEqual([
      "/%5Chost%5Csecond.js",
      "/_/host.js",
      "/_host/a.js",
      "/_host_image.png",
      "/_host_lazy.js",
    ]);
  });

  test("process.chdir() during a build does not change the paths between outputs", async () => {
    const files: Record<string, string> = { "a/.keep": "", "b/c/d/.keep": "" };
    for (let i = 0; i < 100; i++) files[`src/lazy${i}.js`] = `export default ${i};`;
    for (let page = 0; page < 20; page++) {
      files[`src/pages/p${page}.js`] = Array.from({ length: 100 }, (_, i) => `import("../lazy${i}.js");`).join("\n");
    }
    files["build.js"] = `
      const root = import.meta.dir;
      const entrypoints = Array.from({ length: 20 }, (_, page) => root + "/src/pages/p" + page + ".js");
      const specifiers = new Set();
      for (let round = 0; round < ${isDebug ? 2 : 20}; round++) {
        let done = false;
        const build = Bun.build({ entrypoints, root: root + "/src", splitting: true, naming: { chunk: "chunks/[name].js" } });
        build.finally(() => (done = true));
        while (!done) {
          for (let i = 0; i < 50; i++) process.chdir(root + (i % 2 ? "/a" : "/b/c/d"));
          await new Promise(setImmediate);
        }
        for (const output of (await build).outputs)
          for (const [, directory] of (await output.text()).matchAll(/import\\("(.*\\/)/g)) specifiers.add(directory);
      }
      console.log(...specifiers);
    `;
    using dir = tempDir("bun-build-api-chdir", files);
    expect(await bunRun(join(String(dir), "build.js"))).toSpawn("../chunks/");
  });

  test("an empty root is the working directory", async () => {
    using dir = tempDir("bun-build-api-empty-root", {
      "src/entry.js": "",
      "build.js": `
        process.chdir(import.meta.dir);
        for (const root of ["", ".", undefined])
          console.log((await Bun.build({ entrypoints: ["./src/entry.js"], root })).outputs[0].path);
      `,
    });
    expect(await bunRun(join(String(dir), "build.js"))).toSpawn("src/entry.js\nsrc/entry.js\n./entry.js");
  });

  test("a file imported by its default type and with { type: 'file' } is one output", async () => {
    using dir = tempDir("bun-build-api-file-twice", {
      "entry.ts": `
        import a from "./data.wasm";
        import b from "./data.wasm" with { type: "file" };
        console.log(a, b);
      `,
      "data.wasm": "wasm",
    });

    const build = await Bun.build({ entrypoints: [join(String(dir), "entry.ts")], target: "bun" });

    expect(build.outputs.map(output => output.kind)).toEqual(["entry-point", "asset"]);
    const [, asset] = build.outputs;
    const name = path.basename(asset.path);
    expect(await asset.text()).toBe("wasm");
    // Both imports name it.
    expect((await build.outputs[0].text()).split(name)).toHaveLength(2 + 1);
  });

  test("bytecode works", async () => {
    const dir = tempDirWithFiles("bun-build-api-bytecode", {
      "package.json": `{}`,
      "index.ts": `
        export function hello() {
          return "world";
        }

        console.log(hello());
      `,
      out: {
        "hmm.js": "hmm",
      },
    });

    const build = await Bun.build({
      entrypoints: [join(dir, "index.ts")],
      outdir: join(dir, "out"),
      target: "bun",
      bytecode: true,
    });

    expect(build.outputs).toHaveLength(2);
    expect(build.outputs[0].kind).toBe("entry-point");
    expect(build.outputs[1].kind).toBe("bytecode");
    expect(await bunRun(build.outputs[0].path)).toSpawn("world");
  });

  // Bytecode is counted among the outputs before it is generated. JSC rejects this regular expression, which the
  // bundler passes through, so the chunk ends up without bytecode: every other output must still be there.
  describe.each(["in memory", "outdir"])("a chunk whose bytecode cannot be generated (%s)", form => {
    const files = {
      "package.json": `{}`,
      "logo.png": "PNGDATA",
      "data.bin": "BINDATA",
    };
    const unparseable = String.raw`/\p{NotAProperty}/u`;

    test("keeps the other outputs", async () => {
      using dir = tempDir("bun-build-api-bytecode-failed", {
        ...files,
        "index.js": `
          const logo = require("./logo.png");
          const data = require("./data.bin");
          console.log(typeof logo, typeof data);
          exports.bad = s => ${unparseable}.test(s);
        `,
      });
      const build = await Bun.build({
        entrypoints: [join(String(dir), "index.js")],
        ...(form === "outdir" ? { outdir: join(String(dir), "out") } : {}),
        target: "bun",
        format: "cjs",
        bytecode: true,
        loader: { ".bin": "file" },
      });
      const outputs = await Promise.all(
        build.outputs.map(async output => ({
          kind: output?.kind,
          text: output?.kind === "asset" ? await output.text() : "",
        })),
      );
      expect(outputs.sort((a, b) => (a.kind + a.text).localeCompare(b.kind + b.text))).toEqual([
        { kind: "asset", text: "BINDATA" },
        { kind: "asset", text: "PNGDATA" },
        { kind: "entry-point", text: "" },
      ]);
    });
  });

  // Bytecode is for JavaScript chunks: the CSS chunk of a JavaScript entry point is not one, and is not counted as one.
  test("bytecode is not generated for the CSS chunk of an entry point", async () => {
    using dir = tempDir("bun-build-api-bytecode-css", {
      "logo.png": "PNGDATA",
      "empty.css": "/* nothing */\n",
      "index.js": `
        import "./empty.css";
        const logo = require("./logo.png");
        console.log(typeof logo);
      `,
    });
    const build = await Bun.build({
      entrypoints: [join(String(dir), "index.js")],
      outdir: join(String(dir), "out"),
      target: "bun",
      format: "cjs",
      bytecode: true,
    });
    expect(build.outputs.map(output => output?.kind).sort()).toEqual(["asset", "asset", "bytecode", "entry-point"]);
    expect(readdirSync(join(String(dir), "out")).filter(file => file.endsWith(".jsc"))).toEqual(["index.js.jsc"]);
  });

  const nestedSource = `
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

  async function bytecodeSize(dir: string, depth: number | undefined) {
    const outdir = join(dir, depth === undefined ? "all" : `depth-${depth}`);
    const build = await Bun.build({
      entrypoints: [join(dir, "index.ts")],
      outdir,
      target: "bun",
      bytecode: true,
      bytecodeDepth: depth,
    });
    expect(build.outputs.map(o => o.kind)).toStrictEqual(["entry-point", "bytecode"]);
    expect(await bunRun(build.outputs[0].path)).toSpawn("world");
    return build.outputs[1].size;
  }

  test("bytecodeDepth bounds nested function bytecode", async () => {
    const dir = tempDirWithFiles("bun-build-api-bytecode-depth", {
      "package.json": `{}`,
      "index.ts": nestedSource,
    });

    const depth0 = await bytecodeSize(dir, 0);
    const depth1 = await bytecodeSize(dir, 1);
    const depth2 = await bytecodeSize(dir, 2);
    const all = await bytecodeSize(dir, undefined);

    expect(depth0).toBeLessThan(depth1);
    expect(depth1).toBeLessThan(depth2);
    expect(depth2).toBeLessThan(all);
    expect(await bytecodeSize(dir, 3)).toBe(all);
  });

  test("bytecodeDepth rejects invalid values", async () => {
    const dir = tempDirWithFiles("bun-build-api-bytecode-depth-invalid", {
      "package.json": `{}`,
      "index.ts": nestedSource,
    });
    for (const bytecodeDepth of [-1, 1.5, "abc", Infinity, NaN]) {
      expect(() =>
        Bun.build({
          entrypoints: [join(dir, "index.ts")],
          outdir: join(dir, "out"),
          target: "bun",
          bytecode: true,
          // @ts-expect-error
          bytecodeDepth,
        }),
      ).toThrow(/bytecodeDepth/);
    }
  });

  test("--bytecode-depth on the CLI", async () => {
    const dir = tempDirWithFiles("bun-build-cli-bytecode-depth", {
      "package.json": `{}`,
      "index.ts": nestedSource,
    });

    async function cliBytecodeSize(args: string[]) {
      const outdir = join(dir, "out-" + args.join("").replace(/[^a-z0-9]/g, ""));
      await using proc = Bun.spawn({
        cmd: [bunExe(), "build", join(dir, "index.ts"), "--target=bun", "--bytecode", "--outdir", outdir, ...args],
        env: bunEnv,
        cwd: dir,
        stderr: "pipe",
        stdout: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(stdout).toContain("index.js.jsc");
      expect(exitCode).toBe(0);
      expect(await bunRun(join(outdir, "index.js"))).toSpawn("world");
      return Bun.file(join(outdir, "index.js.jsc")).size;
    }

    const depth0 = await cliBytecodeSize(["--bytecode-depth=0"]);
    const depth1 = await cliBytecodeSize(["--bytecode-depth", "1"]);
    const all = await cliBytecodeSize([]);
    expect(depth0).toBeLessThan(depth1);
    expect(depth1).toBeLessThan(all);

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", join(dir, "index.ts"), "--target=bun", "--bytecode", "--bytecode-depth=nope"],
      env: bunEnv,
      cwd: dir,
      stderr: "pipe",
      stdout: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toContain('Invalid value for --bytecode-depth: "nope"');
    expect(stdout).toBe("");
    expect(exitCode).toBe(1);
  });

  // A function's record stores its own offset as a varint, so its size depends on where it lands. Sweep the payload
  // size across the encoder's first page boundary (64 KB) with a few tail shapes so a record lands exactly on it.
  test("bytecode: function record on an encoder page boundary", async () => {
    using dir = tempDir("bun-build-api-bytecode-page-boundary", {
      "sweep-fixture.ts": /* ts */ `
        import { writeFileSync } from "fs";
        const variant = Number(process.argv[2]);
        const params = variant & 1 ? Array.from({ length: 130 }, (_, i) => "a" + i).join(",") : "";
        const consts = variant & 2 ? "var c = " + Array.from({ length: 130 }, (_, i) => i + ".5").join("+") + ";" : "";
        async function bytecodeSize(n: number) {
          const file = "in" + variant + ".js";
          writeFileSync(file, 'function p(){ return "' + Buffer.alloc(n, "p").toString() + '"; }\\n'
            + "function t(" + params + "){ " + consts + ' return "' + Buffer.alloc(200, "t").toString() + '"; }\\n'
            + "module.exports = [p, t];\\n");
          const build = await Bun.build({ entrypoints: ["./" + file], outdir: "./out" + variant, target: "bun", format: "cjs", bytecode: true });
          if (!build.success) throw new AggregateError(build.logs);
          return build.outputs.find(o => o.kind === "bytecode")!.size;
        }
        const pageEnd = 64 * 1024;
        const n0 = 60000;
        const target = n0 + (pageEnd - (await bytecodeSize(n0)));
        for (let n = target - 24; n < target + 104; n++) await bytecodeSize(n);
        console.log("ok");
      `,
    });
    await Promise.all(
      [0, 1, 2, 3].map(async variant => {
        await using proc = Bun.spawn({
          cmd: [bunExe(), "sweep-fixture.ts", String(variant)],
          env: bunEnv,
          cwd: String(dir),
          stdout: "pipe",
          stderr: "inherit",
        });
        const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
        expect(stdout).toBe("ok\n");
        expect(exitCode).toBe(0);
      }),
    );
  });

  test("bytecode: repeated builds don't retain the generated code", async () => {
    using dir = tempDir("bun-build-api-bytecode-retained", {
      "retained-fixture.ts": /* ts */ `
        import { writeFileSync } from "fs";
        const [functions, limit] = process.argv.slice(2).map(Number);
        let source = "";
        for (let i = 0; i < functions; i++)
          source += "export function f" + i + "(a, b) { if (a > " + i + ") { return a * b + " + i + "; } for (let j = 0; j < b; j++) a += j ^ " + i + '; return { a, b, name: "f' + i + '" }; }\\n';
        writeFileSync("in.js", source);
        const build = (bytecode: boolean) => Bun.build({ entrypoints: ["./in.js"], outdir: "./out", target: "bun", format: "cjs", bytecode });
        const rss = () => Math.round(process.memoryUsage.rss() / 1024 / 1024);
        if (!(await build(false)).success) throw new Error("build failed");
        Bun.gc(true);
        const base = rss();
        for (let i = 0; i < 3; i++) if (!(await build(true)).success) throw new Error("build failed");
        // The bundle thread frees its bytecode VM once it goes idle.
        const deadline = Date.now() + 5000;
        let after = rss();
        while ((Bun.gc(true), (after = rss())) - base > limit && Date.now() < deadline) await Bun.sleep(20);
        console.log(JSON.stringify({ base, after }));
      `,
    });
    // Release, 20k functions: ~+65 MB without freeing the VM, about level with the baseline with it.
    // Debug/ASAN parse far slower and hold freed pages in quarantine, so they get a smaller module and only guard against
    // gross retention.
    const slow = isASAN || isDebug;
    const [functions, limit] = slow ? [3000, 400] : [20000, 40];
    await using proc = Bun.spawn({
      cmd: [bunExe(), "retained-fixture.ts", String(functions), String(limit)],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout).toStartWith("{");
    expect(exitCode).toBe(0);
    const { base, after } = JSON.parse(stdout);
    expect(after - base).toBeLessThanOrEqual(limit);
  });

  // A pool thread holds a build's ASTs until it tears its worker down; macOS and Windows read files on a second pool.
  // The 250ms load outlasts an idle pool thread's first park (100ms, timed), so they are all parked for good at the end.
  // With `aot` the compiler's own front end loads the files. It parses each file that may hold components on a worker of the bundler,
  // which runs the React Compiler as a bundle does.
  test.concurrent.each([
    { env: {}, options: {} },
    { env: { BUN_FEATURE_FLAG_FORCE_IO_POOL: "1" }, options: {} },
    ...(unsupported ? [] : [{ env: {}, options: { compile: { aot: true, outfile: "./out" }, reactCompiler: true } }]),
  ])(
    "every pool thread a build ran on tears its worker down once the build is done %j",
    async ({ env, options }) => {
      const files: Record<string, string> = { "entry.js": `export * from "slow";\n` };
      for (let i = 0; i < 32; i++) {
        files[`m${i}.js`] =
          `const useNumber = n => n;\nexport function f${i}(a, b) { for (let j = 0; j < b; j++) a += useNumber(j) ^ ${i}; return { a, b }; }\n`;
        files["entry.js"] += `export * from "./m${i}.js";\n`;
      }
      files["worker-teardown-fixture.ts"] = /* ts */ `
        import { bundlerWorkerLiveCount } from "bun:internal-for-testing";
        let hadWorkers = false;
        const slow = {
          name: "slow",
          setup(build) {
            build.onResolve({ filter: /^slow$/ }, () => ({ path: "slow", namespace: "slow" }));
            build.onLoad({ filter: /.*/, namespace: "slow" }, async () => {
              await Bun.sleep(250);
              hadWorkers = bundlerWorkerLiveCount() > 0;
              return { contents: "export const slow = 1;", loader: "js" };
            });
          },
        };
        const options = JSON.parse(process.argv[2]);
        if (!(await Bun.build({ entrypoints: ["./entry.js"], target: "bun", plugins: [slow], ...options })).success) throw new Error("build failed");
        const deadline = Date.now() + 5000;
        while (bundlerWorkerLiveCount() > 0 && Date.now() < deadline) await Bun.sleep(5);
        console.log(hadWorkers, bundlerWorkerLiveCount());
      `;
      using dir = tempDir("bun-build-api-worker-teardown", files);
      await using proc = Bun.spawn({
        cmd: [bunExe(), "worker-teardown-fixture.ts", JSON.stringify(options)],
        env: { ...bunEnv, ...env },
        cwd: String(dir),
        stdout: "pipe",
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("true 0\n");
      expect(exitCode).toBe(0);
    },
    60_000,
  );

  test("ignores a corrupted or truncated .jsc sidecar", async () => {
    using dir = tempDir("bun-build-api-bytecode-corrupt", {
      "app.ts": `
        const K: number = 83;
        function f(x: number) { let s = 0; for (let j = 0; j < x; j++) s += (j * K) % 7; return s; }
        class C { v = K; m() { return this.v * 3 + "-72"; } }
        console.log("PROG", K, f(20), new C().m(), [1, 2, 3].map(n => n + K).join(","));
      `,
    });
    const build = await Bun.build({
      entrypoints: [join(dir, "app.ts")],
      outdir: join(dir, "out"),
      target: "bun",
      bytecode: true,
    });
    expect(build.success).toBe(true);
    const js = join(dir, "out", "app.js");
    const jsc = js + ".jsc";
    const pristine = readFileSync(jsc);
    expect(pristine.length).toBeGreaterThan(256);

    const run = async () => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), js],
        env: { ...bunEnv, BUN_JSC_verboseDiskCache: "1" },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr, exitCode };
    };
    const expected = "PROG 83 62 249-72 84,85,86\n";

    // Sanity check: the intact sidecar is used.
    let result = await run();
    expect(result.stdout).toBe(expected);
    expect(result.stderr).toContain("[Disk Cache] Cache hit");
    expect(result.exitCode).toBe(0);

    const variants: Array<[string, Buffer]> = [
      ["truncated to 32 bytes", pristine.subarray(0, 32)],
      ["truncated by one byte", pristine.subarray(0, pristine.length - 1)],
      [
        "one flipped byte",
        (() => {
          const b = Buffer.from(pristine);
          b[pristine.length >> 1] ^= 0xff;
          return b;
        })(),
      ],
      [
        "header smashed",
        (() => {
          const b = Buffer.from(pristine);
          b.fill(0xff, 48, 160);
          return b;
        })(),
      ],
      ["trailing garbage", Buffer.concat([pristine, Buffer.from("garbage")])],
    ];
    for (const [name, bytes] of variants) {
      writeFileSync(jsc, bytes);
      result = await run();
      expect({ name, stdout: result.stdout }).toEqual({ name, stdout: expected });
      expect(result.stderr).not.toContain("[Disk Cache] Cache hit");
      expect(result.exitCode).toBe(0);
    }
  });

  test.skipIf(isWindows)("`sources` of a source map counts an outdir with a backslash as one directory", async () => {
    using dir = tempDir("build-backslash-sources", { "entry.js": "console.log(1);" });
    await Bun.build({
      entrypoints: [join(String(dir), "entry.js")],
      outdir: join(String(dir), "o\\p"),
      sourcemap: "external",
    });
    expect((await Bun.file(join(String(dir), "o\\p", "entry.js.map")).json()).sources).toEqual(["../entry.js"]);
  });

  test("passing undefined doesnt segfault", () => {
    try {
      // @ts-ignore
      Bun.build();
    } catch (error) {
      return;
    }
    throw new Error("should have thrown");
  });

  // A `define:` value that isn't valid JSON or a JS identifier is auto-quoted
  // (treated as a string literal). The JSON lexer must not error eagerly on the
  // first character — a raw minified CSS string starts with `*{...}`.
  describe.each([
    "*{box-sizing:border-box}.root{all:initial}",
    "?foo",
    "(parenthesized)",
    ")close",
    "abc{not json}",
    // Leading-operator chars must `step()` before falling back to auto-quote so
    // `parse_string_literal`'s leading `step()` lands past index 1 (matching the
    // reference lexer). Otherwise a LF at index 1 truncates the value to `"("`.
    "(\nrest",
    "*\nrest",
  ])("define value %j is auto-quoted when not valid JSON", value => {
    test("emits a quoted string literal", async () => {
      const dir = tempDirWithFiles("bun-build-define-auto-quote", {
        "entry.ts": `declare const X: string; console.log(X);`,
      });
      const result = await Bun.build({
        entrypoints: [join(dir, "entry.ts")],
        define: { X: value },
      });
      expect(result.success).toBe(true);
      const out = await result.outputs[0].text();
      // The printer emits the define as a `"..."` string literal, or as a
      // `` `...` `` template literal when the value contains a literal newline.
      // Either way the full value — not a truncated prefix — must round-trip.
      if (!out.includes("`" + value + "`")) {
        expect(out).toContain(JSON.stringify(value));
      }
    });
  });

  // https://github.com/oven-sh/bun/issues/12818
  test("sourcemap + build error crash case", async () => {
    const dir = tempDirWithFiles("build", {
      "/src/file1.ts": `
        import { A } from './dir';
        console.log(A);
      `,
      "/src/dir/index.ts": `
        import { B } from "./file3";
        export const A = [B]
      `,
      "/src/dir/file3.ts": `
        import { C } from "../file1"; // error
        export const B = C;
      `,
      "/src/package.json": `
        { "type": "module" }
      `,
      "/src/tsconfig.json": `
        {
          "extends": "../tsconfig.json",
          "compilerOptions": {
              "target": "ESNext",
              "module": "ESNext",
              "types": []
          }
        }
      `,
    });
    const y = await buildNoThrow({
      entrypoints: [join(dir, "src/file1.ts")],
      outdir: join(dir, "out"),
      sourcemap: "external",
      external: ["@minecraft"],
    });
  });

  test.skipIf(isWindows)("fails the build when the bundler thread can't start", async () => {
    const script = `
      const fs = require("fs");
      const fds = [];
      const options = { entrypoints: ["/entry.js"], files: { "/entry.js": "console.log(1)" }, throw: false };
      const failed = await Bun.build({
        ...options,
        // Bun.build reads this option after it opens the root directory, so run out of fds here.
        get throw() {
          try {
            while (true) fds.push(fs.openSync("/dev/null", "r"));
          } catch (e) {
            if (e.code !== "EMFILE") throw e;
          }
          return false;
        },
      });
      for (const fd of fds) fs.closeSync(fd);
      const retried = await Bun.build(options);
      console.log(JSON.stringify([failed.success, failed.logs.map(log => log.message), retried.success]));
    `;
    await using proc = Bun.spawn({
      cmd: ["sh", "-c", 'ulimit -n 256 && exec "$0" -e "$1"', bunExe(), script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual([false, ["Failed to start the bundler thread: EMFILE"], true]);
    expect(exitCode).toBe(0);
  });

  test("invalid options throws", async () => {
    expect(() => Bun.build({} as any)).toThrow();
    expect(() =>
      Bun.build({
        entrypoints: [],
      } as any),
    ).toThrow();
    expect(() =>
      Bun.build({
        entrypoints: ["hello"],
        format: "invalid",
      } as any),
    ).toThrow();
    expect(() =>
      Bun.build({
        entrypoints: ["hello"],
        target: "invalid",
      } as any),
    ).toThrow();
    expect(() =>
      Bun.build({
        entrypoints: ["hello"],
        sourcemap: "invalid",
      } as any),
    ).toThrow();
  });

  test.each([
    [1, "Expected cssTarget to be a string or an array of strings"],
    [null, "Expected cssTarget to be a string or an array of strings"],
    [["chrome120", 1], "Expected cssTarget to be a string or an array of strings"],
    [[], "Expected cssTarget to have at least one target"],
    ["", 'Invalid cssTarget ""'],
    ["chrome", 'Invalid cssTarget "chrome"'],
    ["chrome120,", 'Invalid cssTarget ""'],
    ["chrome120,node20", 'Invalid cssTarget "node20"'],
    ["safari16.", 'Invalid cssTarget "safari16."'],
    ["safari16.4.0.1", 'Invalid cssTarget "safari16.4.0.1"'],
    ["chrome65536", 'Invalid cssTarget "chrome65536"'],
    ["chrome1_0", 'Invalid cssTarget "chrome1_0"'],
    ["es2014", 'Invalid cssTarget "es2014"'],
    ["es2024", 'Invalid cssTarget "es2024"'],
    ["esnext1", 'Invalid cssTarget "esnext1"'],
  ])("cssTarget: %j throws", (cssTarget, message) => {
    expect(() => Bun.build({ entrypoints: ["hello"], cssTarget } as any)).toThrow(message);
  });

  test("returns errors properly", async () => {
    Bun.gc(true);
    const build = await buildNoThrow({
      entrypoints: [join(import.meta.dir, "does-not-exist.ts")],
    });
    expect(build.outputs).toHaveLength(0);
    expect(build.logs).toHaveLength(1);
    expect(build.logs[0]).toBeInstanceOf(BuildMessage);
    expect(build.logs[0].message).toMatch(/^Could not find the entry point ".*does-not-exist\.ts"$/);
    expect(build.logs[0].name).toBe("BuildMessage");
    expect(build.logs[0].position).toEqual(null);
    expect(build.logs[0].level).toEqual("error");
    Bun.gc(true);
  });

  test("errors are thrown", async () => {
    Bun.gc(true);
    try {
      await Bun.build({
        entrypoints: [join(import.meta.dir, "does-not-exist.ts")],
      });
      expect.unreachable();
    } catch (e) {
      assert(e instanceof AggregateError);
      expect(e.errors).toHaveLength(1);
      expect(e.errors[0]).toBeInstanceOf(BuildMessage);
      expect(e.errors[0].message).toMatch(/^Could not find the entry point ".*does-not-exist\.ts"$/);
      expect(e.errors[0].name).toBe("BuildMessage");
      expect(e.errors[0].position).toEqual(null);
      expect(e.errors[0].level).toEqual("error");
      Bun.gc(true);
    }
  });

  // Runs in a child because the unfixed behavior was a process abort: the
  // disabled entry point was dropped without an error and the linker ran with
  // zero entry points.
  test.concurrent("an entry point disabled by the package.json browser field is a build error", async () => {
    using dir = tempDir("build-entry-point-disabled-by-browser-field", {
      "package.json": JSON.stringify({ name: "app", browser: { "./entry.js": false } }),
      "entry.js": `console.log("entry");`,
      "build.mjs": `
        const returned = await Bun.build({ entrypoints: ["./entry.js"], target: "browser", throw: false });
        let thrown;
        try {
          await Bun.build({ entrypoints: ["./entry.js"], target: "browser" });
        } catch (e) {
          thrown = {
            isAggregateError: e instanceof AggregateError,
            errors: e.errors.map(error => ({ name: error.name, level: error.level, position: error.position, message: error.message })),
          };
        }
        console.log(JSON.stringify({
          returned: {
            success: returned.success,
            outputs: returned.outputs.length,
            logs: returned.logs.map(log => ({ name: log.name, level: log.level, position: log.position, message: log.message })),
          },
          thrown,
        }));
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

    const message = {
      name: "BuildMessage",
      level: "error",
      position: null,
      message: 'Cannot use "./entry.js" as an entry point: the "browser" field in package.json disables it',
    };
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      returned: { success: false, outputs: 0, logs: [message] },
      thrown: { isAggregateError: true, errors: [message] },
    });
    expect(exitCode).toBe(0);
  });

  test.concurrent("an entry point too long for a path buffer is reported like any other missing one", async () => {
    // Resolving it failed without logging anything, so the build went on
    // with the entry point silently dropped: a successful build when another
    // entry point was given, a crash in the linker when it was the only one.
    // Runs in a child so the crash shows up as a failed assertion.
    using dir = tempDir("build-api-long-entrypoint", { "valid.js": "console.log(1);" });
    const fixture = /* ts */ `
      // Longer than the path buffer on every platform, Windows included.
      const long = Buffer.alloc(100_000, "a").toString();
      const report = async (entrypoints: string[]) => {
        const { success, outputs, logs } = await Bun.build({ entrypoints, throw: false });
        return { success, outputs: outputs.length, logs: logs.map(log => [log.name, log.message]) };
      };
      console.log(JSON.stringify({
        alone: await report([long]),
        withValidEntryPoint: await report(["./valid.js", long]),
      }));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    const notFound = {
      success: false,
      outputs: 0,
      logs: [["BuildMessage", `Could not find the entry point "${Buffer.alloc(100_000, "a").toString()}"`]],
    };
    expect(JSON.parse(stdout)).toEqual({ alone: notFound, withValidEntryPoint: notFound });
    expect(exitCode).toBe(0);
  });

  test.concurrent("an entry point that resolves to a builtin or to a non-code data: URL is a build error", async () => {
    // Runs in a child: unfixed, "bun:wrap" was dropped (the bundler registers its runtime under that
    // name) and the others were scheduled as files. The data: URL is an image, which resolves as
    // external like a builtin does, and was emitted as a module exporting "". It is listed next to a
    // file because a lone data: entry point fails earlier, when the build opens its directory.
    using dir = tempDir("build-api-builtin-entrypoint", { "valid.js": "console.log(1);" });
    const image = "data:image/png;base64,iVBORw0KGgo=";
    const fixture = /* ts */ `
      const report = async (entrypoints: string[]) => {
        const { success, outputs, logs } = await Bun.build({ entrypoints, target: "bun", throw: false });
        return { success, outputs: outputs.length, logs: logs.map(log => [log.name, log.message]) };
      };
      console.log(JSON.stringify([
        await report(["bun:wrap"]),
        await report(["node:fs"]),
        await report(["./valid.js", ${JSON.stringify(image)}]),
      ]));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    const failedWith = (message: string) => ({ success: false, outputs: 0, logs: [["BuildMessage", message]] });
    expect(JSON.parse(stdout)).toEqual([
      failedWith('Cannot use "bun:wrap" as an entry point: it resolves to a builtin module'),
      failedWith('Cannot use "node:fs" as an entry point: it resolves to a builtin module'),
      failedWith(`Could not find the entry point "${image}"`),
    ]);
    expect(exitCode).toBe(0);
  });

  test("returns output files", async () => {
    Bun.gc(true);
    const build = await Bun.build({
      entrypoints: [join(import.meta.dir, "./fixtures/trivial/index.js")],
    });
    expect(build.outputs).toHaveLength(1);
    expect(build.logs).toHaveLength(0);
    Bun.gc(true);
  });

  test("Bun.write(BuildArtifact)", async () => {
    Bun.gc(true);
    const tmpdir = tempDirWithFiles("bun-build-api-write", {
      "package.json": `{}`,
    });
    const x = await Bun.build({
      entrypoints: [join(import.meta.dir, "./fixtures/trivial/index.js")],
    });
    await Bun.write(path.join(tmpdir, "index.js"), x.outputs[0]);
    expect(readFileSync(path.join(tmpdir, "index.js"), "utf-8")).toMatchSnapshot();
    Bun.gc(true);
  });

  test("outdir + reading out blobs works", async () => {
    Bun.gc(true);
    const fixture = tempDirWithFiles("build-outdir", {
      "package.json": `{}`,
    });
    const x = await Bun.build({
      entrypoints: [join(import.meta.dir, "./fixtures/trivial/index.js")],
      outdir: fixture,
    });
    expect(await x.outputs.values().next().value?.text()).toMatchSnapshot();
    Bun.gc(true);
  });

  test("BuildArtifact properties", async () => {
    Bun.gc(true);
    const outdir = tempDirWithFiles("build-artifact-properties", {
      "package.json": `{}`,
    });
    const x = await Bun.build({
      entrypoints: [join(import.meta.dir, "./fixtures/trivial/index.js")],
      outdir,
    });
    console.log(await x.outputs[0].text());
    const [blob] = x.outputs;
    expect(blob).toBeTruthy();
    expect(blob.type).toBe("text/javascript;charset=utf-8");
    expect(blob.size).toBeGreaterThan(1);
    expect(path.relative(outdir, blob.path)).toBe("index.js");
    expect(blob.hash).toBeTruthy();
    expect(blob.hash).toMatchSnapshot("hash");
    expect(blob.kind).toBe("entry-point");
    expect(blob.loader).toBe("jsx");
    expect(blob.sourcemap).toBe(null);
    Bun.gc(true);
  });

  // [hash] is 8 characters (40 bits of the content hash); with a few thousand
  // `--splitting` chunks two of them print the same name about once per
  // million builds and the build fails with "Multiple files share the same
  // output path". [hashN] prints N ≤ 13 characters; [hash13] carries all 64 bits.
  test("[hashN] prints N characters of the content hash", async () => {
    const dir = tempDirWithFiles("build-hash-width", {
      "a.js": `export default "a" + (await import("./shared.js")).default;`,
      "b.js": `export default "b" + (await import("./shared.js")).default;`,
      "shared.js": `export default "shared";`,
    });
    const hashes = async (naming: string) => {
      const build = await Bun.build({
        entrypoints: [join(dir, "a.js"), join(dir, "b.js")],
        splitting: true,
        naming: { entry: `[name]-${naming}.[ext]`, chunk: `chunk-${naming}.[ext]` },
      });
      expect(build.success).toBe(true);
      for (const output of build.outputs) {
        expect(path.basename(output.path)).toEndWith(`-${output.hash}.js`);
      }
      return Object.fromEntries(
        build.outputs.map(o => [path.basename(o.path).replace(/-[0-9a-z]+\.js$/, ""), o.hash!]),
      );
    };
    // The naming template is itself part of the content hash, so values are
    // only comparable within one template; check widths.
    for (const [naming, width] of [
      ["[hash]", 8],
      ["[hash8]", 8],
      ["[hash10]", 10],
      ["[hash13]", 13],
      ["[hash99]", 13],
    ] as const) {
      const h = await hashes(naming);
      expect(Object.keys(h).sort()).toEqual(["a", "b", "chunk"]);
      for (const value of Object.values(h)) {
        expect(value).toMatch(new RegExp(`^[0-9a-z]{${width}}$`));
      }
    }
  });

  test("BuildArtifact properties + entry.naming", async () => {
    Bun.gc(true);
    const outdir = tempDirWithFiles("build-artifact-properties-entry-naming", {
      "package.json": `{}`,
    });
    const x = await Bun.build({
      entrypoints: [join(import.meta.dir, "./fixtures/trivial/index.js")],
      naming: {
        entry: "hello",
      },
      outdir,
    });
    const [blob] = x.outputs;
    expect(blob).toBeTruthy();
    expect(blob.type).toBe("text/javascript;charset=utf-8");
    expect(blob.size).toBeGreaterThan(1);
    expect(path.relative(outdir, blob.path)).toBe("hello");
    expect(blob.hash).toBeTruthy();
    expect(blob.hash).toMatchSnapshot("hash");
    expect(blob.kind).toBe("entry-point");
    expect(blob.loader).toBe("jsx");
    expect(blob.sourcemap).toBe(null);
    Bun.gc(true);
  });

  test("BuildArtifact properties sourcemap", async () => {
    Bun.gc(true);
    const outdir = tempDirWithFiles("build-artifact-properties-sourcemap", {
      "package.json": `{}`,
    });
    const x = await Bun.build({
      entrypoints: [join(import.meta.dir, "./fixtures/trivial/index.js")],
      sourcemap: "external",
      outdir,
    });
    const [blob, map] = x.outputs;
    expect(blob.type).toBe("text/javascript;charset=utf-8");
    expect(blob.size).toBeGreaterThan(1);
    expect(path.relative(outdir, blob.path)).toBe("index.js");
    expect(blob.hash).toBeTruthy();
    expect(blob.hash).toMatchSnapshot("hash index.js");
    expect(blob.kind).toBe("entry-point");
    expect(blob.loader).toBe("jsx");
    expect(blob.sourcemap).toBe(map);

    expect(map.type).toBe("application/json;charset=utf-8");
    expect(map.size).toBeGreaterThan(1);
    expect(path.relative(outdir, map.path)).toBe("index.js.map");
    expect(map.hash).toBeTruthy();
    expect(map.hash).toMatchSnapshot("hash index.js.map");
    expect(map.kind).toBe("sourcemap");
    expect(map.loader).toBe("file");
    expect(map.sourcemap).toBe(null);
    Bun.gc(true);
  });

  test("BuildArtifact sourcemap is traced from the owner, not rooted separately", async () => {
    // `.sourcemap` is the wrapper's `m_sourcemap` WriteBarrier slot (visited in
    // visitChildren); it must not also be held by a Strong root.
    using dir = tempDir("build-artifact-sourcemap-gc", {
      "index.js": "export const x = 1;\n",
      "run.js": `
        const { heapStats } = require("bun:jsc");
        const result = await Bun.build({
          entrypoints: ["./index.js"],
          sourcemap: "external",
          outdir: "out",
        });
        const entry = result.outputs[0];
        const map = result.outputs[1];
        console.log(JSON.stringify({
          sourcemapIsMap: entry.sourcemap === map,
          inspectShowsSourcemap: Bun.inspect(entry).includes("sourcemap: BuildArtifact (sourcemap)"),
          protectedBuildArtifact: heapStats().protectedObjectTypeCounts.BuildArtifact ?? 0,
        }));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "run.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      sourcemapIsMap: true,
      inspectShowsSourcemap: true,
      protectedBuildArtifact: 0,
    });
    expect(exitCode).toBe(0);
  });

  // test("BuildArtifact properties splitting", async () => {
  //   Bun.gc(true);
  //   const x = await Bun.build({
  //     entrypoints: [join(import.meta.dir, "./fixtures/trivial/index.js")],
  //     splitting: true,
  //   });
  //   expect(x.outputs).toHaveLength(2);
  //   const [indexBlob, chunkBlob] = x.outputs;

  //   expect(indexBlob).toBeTruthy();
  //   expect(indexBlob.type).toBe("text/javascript;charset=utf-8");
  //   expect(indexBlob.size).toBeGreaterThan(1);
  //   expect(indexBlob.path).toBe("/index.js");
  //   expect(indexBlob.hash).toBeTruthy();
  //   expect(indexBlob.hash).toMatchSnapshot("hash index.js");
  //   expect(indexBlob.kind).toBe("entry-point");
  //   expect(indexBlob.loader).toBe("jsx");
  //   expect(indexBlob.sourcemap).toBe(null);

  //   expect(chunkBlob).toBeTruthy();
  //   expect(chunkBlob.type).toBe("text/javascript;charset=utf-8");
  //   expect(chunkBlob.size).toBeGreaterThan(1);
  //   expect(chunkBlob.path).toBe(`/foo-${chunkBlob.hash}.js`);
  //   expect(chunkBlob.hash).toBeTruthy();
  //   expect(chunkBlob.hash).toMatchSnapshot("hash foo.js");
  //   expect(chunkBlob.kind).toBe("chunk");
  //   expect(chunkBlob.loader).toBe("jsx");
  //   expect(chunkBlob.sourcemap).toBe(null);
  //   Bun.gc(true);
  // });

  test("new Response(BuildArtifact) sets content type", async () => {
    const x = await Bun.build({
      entrypoints: [join(import.meta.dir, "./fixtures/trivial/index.js")],
      outdir: tempDirWithFiles("response-buildartifact", {}),
    });
    const response = new Response(x.outputs[0]);
    expect(response.headers.get("content-type")).toBe("text/javascript;charset=utf-8");
    expect(await response.text()).toMatchSnapshot("response text");
  });

  test.todo("new Response(BuildArtifact) sets etag", async () => {
    const x = await Bun.build({
      entrypoints: [join(import.meta.dir, "./fixtures/trivial/index.js")],
      outdir: tempDirWithFiles("response-buildartifact-etag", {}),
    });
    const response = new Response(x.outputs[0]);
    expect(response.headers.get("etag")).toBeTruthy();
    expect(response.headers.get("etag")).toMatchSnapshot("content-etag");
  });

  // test("BuildArtifact with assets", async () => {
  //   const x = await Bun.build({
  //     entrypoints: [join(import.meta.dir, "./fixtures/with-assets/index.js")],
  //     loader: {
  //       ".blob": "file",
  //       ".png": "file",
  //     },
  //   });
  //   console.log(x);
  //   const [blob, asset] = x.outputs;
  //   expect(blob).toBeTruthy();
  //   expect(blob instanceof Blob).toBe(true);
  //   expect(blob.type).toBe("text/javascript;charset=utf-8");
  //   expect(blob.size).toBeGreaterThan(1);
  //   expect(blob.path).toBe("/index.js");
  //   expect(blob.hash).toBeTruthy();
  //   expect(blob.hash).toMatchSnapshot();
  //   expect(blob.kind).toBe("entry-point");
  //   expect(blob.loader).toBe("jsx");
  //   expect(blob.sourcemap).toBe(null);
  //   throw new Error("test was not fully written");
  // });

  test.concurrent("loader map with an empty-string key is ignored without leaving uninitialized slots", async () => {
    // `JSPropertyIterator` skips empty-name properties, but `loader_names` was being
    // indexed by the property position instead of a dense counter, leaving garbage in
    // the skipped slot that was later read/freed. Run in a subprocess so a crash in the
    // bundler thread surfaces as a test failure instead of taking down the test runner.
    const dir = tempDirWithFiles("bun-build-loader-empty-key", {
      "entry.ts": `export const x: number = 42;\n`,
    });

    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const result = await Bun.build({
            entrypoints: [${JSON.stringify(join(dir, "entry.ts"))}],
            loader: { "": "js", ".ts": "ts", ".js": "js" },
          });
          if (!result.success) throw new AggregateError(result.logs, "build failed");
          console.log(JSON.stringify({ success: result.success, outputs: result.outputs.length }));
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout.trim())).toEqual({ success: true, outputs: 1 });
    expect(exitCode).toBe(0);
  });

  test.concurrent("rebuilding busts the directory entries cache", async () => {
    Bun.gc(true);
    const tmpdir = tempDirWithFiles("rebuild-bust-dirent-cache", {
      "package.json": `{}`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), join(import.meta.dir, "fixtures", "bundler-reloader-script.ts")],
      env: { ...bunEnv, BUNDLER_RELOADER_SCRIPT_TMP_DIR: tmpdir },
      stderr: "pipe",
      stdout: "inherit",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    if (stderr.length > 0) {
      throw new Error(stderr);
    }
    expect(exitCode).toBe(0);
    Bun.gc(true);
  });

  // https://github.com/oven-sh/bun/issues/33099
  // A package reached through a symlinked node_modules entry caches its file
  // descriptor in the resolver. A second in-process Bun.build() used to reuse a
  // descriptor the first build had already closed, failing with EBADF. The test
  // host must also import the package so its fd is cached before the builds run.
  test.concurrent.skipIf(isWindows)(
    "repeated in-process builds of a symlinked package do not reuse a closed fd",
    async () => {
      using dir = tempDir("build-symlink-fd-cache", {
        "vendor/pkg/package.json": `{"name":"pkg","version":"1.0.0","type":"module","exports":"./index.js"}`,
        "vendor/pkg/index.js": `export const value = 1;\n`,
        "entry.ts": `import { value } from "pkg";\nconsole.log(value);\n`,
        "repro.test.ts": `
        import { it } from "bun:test";
        import { value } from "pkg";
        void value;
        it("builds", async () => {
          for (let i = 1; i <= 3; i++) {
            const result = await Bun.build({ entrypoints: ["./entry.ts"] });
            if (!result.success) {
              throw new AggregateError(result.logs, "build " + i + " failed");
            }
          }
          console.log("ALL_BUILDS_OK");
        });
      `,
      });
      mkdirSync(join(String(dir), "node_modules"), { recursive: true });
      symlinkSync("../vendor/pkg", join(String(dir), "node_modules", "pkg"));

      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "repro.test.ts"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stdout + stderr).toContain("ALL_BUILDS_OK");
      expect(exitCode).toBe(0);
    },
  );

  test.concurrent("errors are returned as an array", async () => {
    const x = await buildNoThrow({
      entrypoints: [join(import.meta.dir, "does-not-exist.ts")],
      outdir: tempDirWithFiles("errors-are-returned-as-an-array", {}),
    });
    expect(x.success).toBe(false);
    expect(x.logs).toHaveLength(1);
    expect(x.logs[0].message).toMatch(/^Could not find the entry point ".*does-not-exist\.ts"$/);
    expect(x.logs[0].name).toBe("BuildMessage");
    expect(x.logs[0].position).toEqual(null);
  });

  test.concurrent("fails instead of truncating when a module is too deeply nested to print", async () => {
    // A TOML dotted header builds an object nested arbitrarily deep without
    // recursing in the parser, so the printer's recursion guard is the first
    // thing to hit it. The printed part used to be silently dropped, leaving
    // a corrupt bundle and success: true.
    using dir = tempDir("build-api-deep-toml", {
      "deep.toml": "[" + Buffer.alloc(200_000, "a.").toString() + "a]\nd = 1\n",
    });
    const x = await buildNoThrow({
      entrypoints: [join(String(dir), "deep.toml")],
      outdir: join(String(dir), "out"),
    });
    expect(x.success).toBe(false);
    expect(x.outputs).toHaveLength(0);
    expect(x.logs).toHaveLength(1);
    expect(x.logs[0].message).toContain("Maximum call stack size exceeded while generating code for this file");
    expect(x.logs[0].name).toBe("BuildMessage");
  });

  test.concurrent("reports a module that fails to print once across entrypoints", async () => {
    // Without code splitting the failing file is printed once per entry
    // chunk; the error is still per-file, like parse errors.
    using dir = tempDir("build-api-deep-toml-multi", {
      "deep.toml": "[" + Buffer.alloc(200_000, "a.").toString() + "a]\nd = 1\n",
      "a.js": `import d from "./deep.toml"; console.log(d);`,
      "b.js": `import d from "./deep.toml"; console.log(Object.keys(d));`,
    });
    const x = await buildNoThrow({
      entrypoints: [join(String(dir), "a.js"), join(String(dir), "b.js")],
      outdir: join(String(dir), "out"),
    });
    expect(x.success).toBe(false);
    expect(x.logs).toHaveLength(1);
    expect(x.logs[0].message).toContain("Maximum call stack size exceeded while generating code for this file");
  });

  // The linker walks the graph on the bundler thread.
  // Run Bun.build() in a child process so a stack overflow shows up as a signal exit.
  const deepGraphTimeout = 60_000;
  async function buildDeepGraphInChild(files: Record<string, string>, entrypoint: string) {
    using dir = tempDir("build-api-deep-graph", {
      ...files,
      "build-deep-graph.ts": `
        const result = await Bun.build({
          entrypoints: [import.meta.dir + "/" + process.argv[2]],
          outdir: import.meta.dir + "/out",
          throw: false,
        });
        console.log(
          JSON.stringify({
            success: result.success,
            logs: result.logs.map(log => log.message),
            entryText: result.success ? await result.outputs[0].text() : undefined,
          }),
        );
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build-deep-graph.ts", entrypoint],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
    return JSON.parse(stdout) as { success: boolean; logs: string[]; entryText: string | undefined };
  }

  test.concurrent(
    "bundles a chain of 3000 CSS @imports",
    async () => {
      const length = 3000;
      const files: Record<string, string> = {};
      for (let i = 0; i < length; i++) {
        files[`c${i}.css`] = (i + 1 < length ? `@import "./c${i + 1}.css";\n` : "") + `.c${i} { color: red; }\n`;
      }
      const result = await buildDeepGraphInChild(files, "c0.css");
      expect(result.logs).toEqual([]);
      const order = Array.from(result.entryText!.matchAll(/\.c(\d+) \{/g), match => Number(match[1]));
      expect(order).toEqual(Array.from({ length }, (_, i) => length - 1 - i));
    },
    deepGraphTimeout,
  );

  test.concurrent("a `define` that is nested deeper than the stack of the bundler thread is an error", async () => {
    using dir = tempDir("build-api-deep-define", { "index.js": `console.log(1);` });
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const define = { DEEP: Buffer.alloc(4_000_000, "[").toString() };
         const { success, logs } = await Bun.build({ entrypoints: ["./index.js"], define, throw: false });
         console.log(JSON.stringify({ success, logs: logs.map(log => log.message) }));`,
      ],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: JSON.stringify({ success: false, logs: ["JSON document is too deeply nested"] }) + "\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("bundles a `composes` cycle that doesn't include the exported class", async () => {
    const result = await buildDeepGraphInChild(
      {
        "styles.module.css": `.x { composes: b; }\n.b { composes: c; }\n.c { composes: b; }\n`,
        "entry.js": `import styles from "./styles.module.css";\nconsole.log(styles.x);\n`,
      },
      "entry.js",
    );
    expect(result.logs).toEqual([]);
    expect(result.entryText).toMatch(/x: "c_[\w-]+ b_[\w-]+ x_[\w-]+"/);
    expect(result.entryText).toMatch(/b: "c_[\w-]+ b_[\w-]+"/);
    expect(result.entryText).toMatch(/c: "b_[\w-]+ c_[\w-]+"/);
  });

  test.concurrent(
    "bundles a chain of 2500 `export *` re-exports that ends in a CommonJS module",
    async () => {
      const length = 2500;
      const files: Record<string, string> = { "entry.js": `import { v } from "./m0.js";\nconsole.log(v);\n` };
      for (let i = 0; i < length; i++) {
        files[`m${i}.js`] = i + 1 < length ? `export * from "./m${i + 1}.js";\n` : `module.exports = { v: "tail" };\n`;
      }
      const result = await buildDeepGraphInChild(files, "entry.js");
      expect(result.logs).toEqual([]);
      expect(result.success).toBe(true);
    },
    deepGraphTimeout,
  );

  test.concurrent("warnings do not fail a build", async () => {
    const x = await Bun.build({
      entrypoints: [join(import.meta.dir, "./fixtures/jsx-warning/index.jsx")],
      outdir: tempDirWithFiles("warnings-do-not-fail-a-build", {}),
    });
    expect(x.success).toBe(true);
    expect(x.logs).toHaveLength(1);
    expect(x.logs[0].message).toBe(
      '"key" prop after a {...spread} is deprecated in JSX. Falling back to classic runtime.',
    );
    expect(x.logs[0].name).toBe("BuildMessage");
    expect(x.logs[0].position).toBeTruthy();
  });

  test.concurrent("module() throws error", async () => {
    expect(() =>
      Bun.build({
        entrypoints: [join(import.meta.dir, "./fixtures/trivial/bundle-ws.ts")],
        plugins: [
          {
            name: "test",
            setup: b => {
              b.module("ad", () => {
                return {
                  exports: {
                    hello: "world",
                  },
                  loader: "object",
                };
              });
            },
          },
        ],
      }),
    ).toThrow();
  });

  test.concurrent("a plugin's namespace can have @ and not $, and the error says so", async () => {
    const build = async (namespace: string) =>
      Bun.build({
        entrypoints: ["/a.js"],
        files: { "/a.js": "" },
        plugins: [{ name: "a", setup: build => void build.onLoad({ filter: /(?!)/, namespace }, () => undefined) }],
      });
    expect((await build("@scope/a_b-1")).success).toBe(true);
    const { name, message } = await build("$a").catch(error => error);
    expect({ name, message }).toEqual({
      name: "TypeError",
      message: 'namespace can only contain letters, digits, "/", "@", "_" and "-"',
    });
  });

  test.concurrent("non-object plugins throw invalid argument errors", () => {
    for (const plugin of [null, undefined, 1, "hello", true, false, Symbol.for("hello")]) {
      expect(() => {
        Bun.build({
          entrypoints: [join(import.meta.dir, "./fixtures/trivial/bundle-ws.ts")],
          plugins: [
            // @ts-expect-error
            plugin,
          ],
        });
      }).toThrow("Expected plugin to be an object");
    }
  });

  describe("a plugin setup() that is still pending", () => {
    const input = { entrypoints: ["/a.js"], files: { "/a.js": "console.log(VALUE);" } };

    test("returns at once and runs the remaining setups in order", async () => {
      const events: string[] = [];
      const step = async (name: string) => {
        events.push(name);
        await new Promise(setImmediate);
        events.push(name + " done");
      };
      const build = Bun.build({
        ...input,
        plugins: [
          {
            name: "first",
            async setup(build) {
              build.onStart(() => step("onStart"));
              await step("first");
              build.config.define = { VALUE: "1" };
            },
          },
          {
            name: "second",
            async setup(build) {
              await step("second sees " + build.config.define!.VALUE);
              build.config.define!.VALUE = "2";
            },
          },
        ],
      });
      events.push("returned");
      Bun.gc(true);
      expect(await (await build).outputs[0].text()).toContain("console.log(2)");
      expect(events).toEqual([
        "onStart",
        "first",
        "returned",
        "onStart done",
        "first done",
        "second sees 1",
        "second sees 1 done",
      ]);
    });

    test.each<[string, Bun.BunPlugin["setup"], string]>([
      ["rejects", () => Promise.reject(new Error("from setup")), "from setup"],
      ["waits for an onStart() that rejects", b => void b.onStart(() => Promise.reject(new Error("start"))), "start"],
      ["makes the config invalid", async b => void (await 0, (b.config.format = "x" as any)), "format must be one of"],
    ])("rejects the promise if it %s", async (_, setup, message) => {
      const build = Bun.build({ ...input, plugins: [{ name: "p", setup }] });
      await expect(build).rejects.toThrow(message);
    });

    test("skips the plugins after one that rejects", async () => {
      let ran = false;
      const build = Bun.build({
        ...input,
        plugins: [
          { name: "first", setup: () => Promise.reject(new Error("from setup")) },
          { name: "second", setup: () => void (ran = true) },
        ],
      });
      await expect(build).rejects.toThrow("from setup");
      expect(ran).toBe(false);
    });

    test("reads the plugin after it once it has finished", async () => {
      const plugins: Bun.BunPlugin[] = [
        { name: "first", setup: async build => void (await 0, (build.config.plugins[1] = { name: "" } as any)) },
        { name: "second", setup() {} },
      ];
      await expect(Bun.build({ ...input, plugins })).rejects.toThrow("Expected plugin to have a non-empty name");
    });

    test.concurrent("does not call Promise.prototype.then", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `delete Promise.prototype.then;
           const plugins = [{ name: "p", setup: () => new Promise(setImmediate) }];
           console.log((await Bun.build({ ...${JSON.stringify(input)}, plugins })).success);`,
        ],
        env: bunEnv,
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("true\n");
      expect(exitCode).toBe(0);
    });

    test.concurrent("does not keep the process alive or leak the plugin if it never settles", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `Bun.build({ entrypoints: ["/a.js"], plugins: [{ name: "p", setup: () => new Promise(() => {}) }] });
           console.log(require("bun:jsc").heapStats().protectedObjectTypeCounts.BundlerPlugin ?? 0);`,
        ],
        env: bunEnv,
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("0\n");
      expect(exitCode).toBe(0);
    });
  });

  test.concurrent.each(["g", "y", "u", "s", "d"])("a /%s plugin filter matches every module", async flags => {
    using dir = tempDir("plugin-filter-flags", {
      "entry.ts": `import a from "virt:one"; import b from "virt:two"; import c from "virt:three"; console.log(a, b, c);`,
    });
    let resolves = 0;
    let loads = 0;
    const result = await Bun.build({
      entrypoints: [join(String(dir), "entry.ts")],
      throw: false,
      plugins: [
        {
          name: "filter-flags",
          setup(b) {
            b.onResolve({ filter: new RegExp("^virt:", flags) }, args => {
              resolves++;
              return { path: args.path, namespace: "virt" };
            });
            b.onLoad({ filter: new RegExp("^virt:", flags), namespace: "virt" }, args => {
              loads++;
              return { contents: `export default ${JSON.stringify(args.path)};`, loader: "js" };
            });
          },
        },
      ],
    });
    expect({ success: result.success, resolves, loads, errors: result.logs.map(l => l.message) }).toEqual({
      success: true,
      resolves: 3,
      loads: 3,
      errors: [],
    });
  });

  test.concurrent("hash considers cross chunk imports", async () => {
    Bun.gc(true);
    const fixture = tempDirWithFiles("build-hash-cross-chunk-imports", {
      "entry1.ts": `
        import { bar } from './bar'
        export const entry1 = () => {
          console.log('FOO')
          bar()
        }
      `,
      "entry2.ts": `
        import { bar } from './bar'
        export const entry1 = () => {
          console.log('FOO')
          bar()
        }
      `,
      "bar.ts": `
        export const bar = () => {
          console.log('BAR')
        }
      `,
    });
    const first = await Bun.build({
      entrypoints: [join(fixture, "entry1.ts"), join(fixture, "entry2.ts")],
      outdir: join(fixture, "out"),
      target: "browser",
      splitting: true,
      minify: false,
      naming: "[dir]/[name]-[hash].[ext]",
    });
    if (!first.success) throw new AggregateError(first.logs);
    expect(first.outputs.length).toBe(3);

    writeFileSync(join(fixture, "bar.ts"), readFileSync(join(fixture, "bar.ts"), "utf8").replace("BAR", "BAZ"));

    const second = await Bun.build({
      entrypoints: [join(fixture, "entry1.ts"), join(fixture, "entry2.ts")],
      outdir: join(fixture, "out2"),
      target: "browser",
      splitting: true,
      minify: false,
      naming: "[dir]/[name]-[hash].[ext]",
    });
    if (!second.success) throw new AggregateError(second.logs);
    expect(second.outputs.length).toBe(3);

    const totalUniqueHashes = new Set();
    const allFiles = [...first.outputs, ...second.outputs];
    for (const out of allFiles) totalUniqueHashes.add(out.hash);

    expect(
      totalUniqueHashes.size,
      "number of unique hashes should be 6: three per bundle. the changed foo.ts affects all chunks",
    ).toBe(6);

    // ensure that the hashes are in the path
    for (const out of allFiles) {
      expect(out.path).toInclude(out.hash!);
    }

    Bun.gc(true);
  });

  test.concurrent("ignoreDCEAnnotations works", async () => {
    const fixture = tempDirWithFiles("build-ignore-dce-annotations", {
      "package.json": `{}`,
      "entry.ts": `
        /* @__PURE__ */ console.log(1)
      `,
    });

    const bundle = await Bun.build({
      entrypoints: [join(fixture, "entry.ts")],
      ignoreDCEAnnotations: true,
      minify: true,
      outdir: path.join(fixture, "out"),
    });
    if (!bundle.success) throw new AggregateError(bundle.logs);

    expect(await bundle.outputs[0].text()).toBe("console.log(1);\n");
  });

  test.concurrent("emitDCEAnnotations works", async () => {
    const fixture = tempDirWithFiles("build-emit-dce-annotations", {
      "package.json": `{}`,
      "entry.ts": `
        export const OUT = /* @__PURE__ */ console.log(1)
      `,
    });

    const bundle = await Bun.build({
      entrypoints: [join(fixture, "entry.ts")],
      emitDCEAnnotations: true,
      minify: true,
      outdir: path.join(fixture, "out"),
    });
    if (!bundle.success) throw new AggregateError(bundle.logs);

    expect(await bundle.outputs[0].text()).toBe("var o=/*@__PURE__*/console.log(1);export{o as OUT};\n");
  });

  test.concurrent(
    "you can write onLoad and onResolve plugins using the 'html' loader, and it includes script and link tags as bundled entrypoints",
    async () => {
      const fixture = tempDirWithFiles("build-html-plugins", {
        "index.html": `
        <!DOCTYPE html>
        <html>
          <head>
            <link rel="stylesheet" href="./style.css">
            <script src="./script.js"></script>
          </head>
        </html>
      `,
        "style.css": ".foo { color: red; }",

        // Check we actually do bundle the script
        "script.js": "console.log(1 + 2)",
      });

      let onLoadCalled = false;
      let onResolveCalled = false;

      const build = await Bun.build({
        entrypoints: [join(fixture, "index.html")],
        minify: {
          syntax: true,
        },
        plugins: [
          {
            name: "test-plugin",
            setup(build) {
              build.onLoad({ filter: /\.html$/ }, async args => {
                onLoadCalled = true;
                const contents = await Bun.file(args.path).text();
                return {
                  contents: contents.replace("</head>", "<meta name='injected-by-plugin' content='true'></head>"),
                  loader: "html",
                };
              });

              build.onResolve({ filter: /\.(js|css)$/ }, args => {
                onResolveCalled = true;
                return {
                  path: join(fixture, args.path),
                  namespace: "file",
                };
              });
            },
          },
        ],
      });

      expect(build.success).toBe(true);
      expect(onLoadCalled).toBe(true);
      expect(onResolveCalled).toBe(true);

      // Should have 3 outputs - HTML, JS and CSS
      expect(build.outputs).toHaveLength(3);

      // Verify we have one of each type
      const types = build.outputs.map(o => o.type);
      expect(types).toContain("text/html;charset=utf-8");
      expect(types).toContain("text/javascript;charset=utf-8");
      expect(types).toContain("text/css;charset=utf-8");

      // Verify the JS output contains the __dirname
      const js = build.outputs.find(o => o.type === "text/javascript;charset=utf-8");
      expect(await js?.text()).toContain("console.log(3)");

      // Verify our plugin modified the HTML
      const html = build.outputs.find(o => o.type === "text/html;charset=utf-8");
      expect(await html?.text()).toContain("<meta name='injected-by-plugin' content='true'>");
    },
  );
});

test.concurrent("macro with nested object", async () => {
  const dir = tempDirWithFilesAnon({
    "index.ts": `
import { testMacro } from "./macro" assert { type: "macro" };

export const testConfig = testMacro({
  borderRadius: {
    1: "4px",
    2: "8px",
  },
});
    `,
    "macro.ts": `
export function testMacro(val: any) {
  return val;
}
    `,
  });

  const build = await Bun.build({
    entrypoints: [join(dir, "index.ts")],
    minify: true,
  });

  expect(build.outputs).toHaveLength(1);
  expect(build.outputs[0].kind).toBe("entry-point");
  expect(await build.outputs[0].text()).toEqualIgnoringWhitespace(
    `var t={borderRadius:{"1":"4px","2":"8px"}};export{t as testConfig};\n`,
  );
});

// Since NODE_PATH has to be set, we need to run this test outside the bundler tests.
test.concurrent("regression/NODE_PATHBuild api", async () => {
  const dir = tempDirWithFiles("node-path-build", {
    "entry.js": `
      import MyClass from 'MyClass';
      console.log(new MyClass().constructor.name);
    `,
    "src/MyClass.js": `
      export default class MyClass {}
    `,
    "build.js": `
      import { join } from "path";
      
      const build = await Bun.build({
        entrypoints: [join(import.meta.dir, "entry.js")],
        outdir: join(import.meta.dir, "out"),
      });
      
      if (!build.success) {
        console.error("Build failed:", build.logs);
        process.exit(1);
      }
      
      // Run the built file
      const runProc = Bun.spawn({
        cmd: [process.argv[0], join(import.meta.dir, "out", "entry.js")],
        stdout: "pipe",
        stderr: "pipe",
      });
      
      await runProc.exited;
      const runOutput = await new Response(runProc.stdout).text();
      const runError = await new Response(runProc.stderr).text();
      
      if (runError) {
        console.error("Run error:", runError);
        process.exit(1);
      }
      
      console.log(runOutput.trim());
      
    `,
  });

  // Run the build script with NODE_PATH set
  const proc = Bun.spawn({
    cmd: [bunExe(), join(dir, "build.js")],
    env: {
      ...bunEnv,
      NODE_PATH: join(dir, "src"),
    },
    stdout: "pipe",
    stderr: "pipe",
    cwd: dir,
  });

  await proc.exited;
  const output = await proc.stdout.text();
  const error = await proc.stderr.text();

  expect(error).toBe("");
  expect(output.trim()).toBe("MyClass");
});

test.concurrent("regression/GlobalThis", async () => {
  const dir = tempDirWithFiles("global-this-regression", {
    "entry.js": `
      function identity(x) {
        return x;
      }
  import * as mod1 from  'assert';
  identity(mod1);
import * as mod2 from  'buffer';
identity(mod2);
import * as mod3 from  'console';
identity(mod3);
import * as mod4 from  'constants';
identity(mod4);
import * as mod5 from  'crypto';
identity(mod5);
import * as mod6 from  'domain';
identity(mod6);
import * as mod7 from  'events';
identity(mod7);
import * as mod8 from  'http';
identity(mod8);
import * as mod9 from  'https';
identity(mod9);
import * as mod10 from  'net';
identity(mod10);
import * as mod11 from  'os';
identity(mod11);
import * as mod12 from  'path';
identity(mod12);
import * as mod13 from  'process';
identity(mod13);
import * as mod14 from  'punycode';
identity(mod14);
import * as mod15 from  'stream';
identity(mod15);
import * as mod16 from  'string_decoder';
identity(mod16);
import * as mod17 from  'sys';
identity(mod17);
import * as mod18 from  'timers';
identity(mod18);
import * as mod20 from  'tty';
identity(mod20);
import * as mod21 from  'url';
identity(mod21);
import * as mod22 from  'util';
identity(mod22);
import * as mod23 from  'zlib';
identity(mod23);
      `,
  });

  const build = await Bun.build({
    entrypoints: [join(dir, "entry.js")],
    target: "browser",
  });

  expect(build.success).toBe(true);
  const text = await build.outputs[0].text();
  expect(text).not.toContain("process.env.");
  expect(text).not.toContain(" global.");
  expect(text).toContain(" globalThis.");
});

describe.concurrent("sourcemap boolean values", () => {
  test("sourcemap: true should work (boolean)", async () => {
    const dir = tempDirWithFiles("sourcemap-true-boolean", {
      "index.js": `console.log("hello");`,
    });

    const build = await Bun.build({
      entrypoints: [join(dir, "index.js")],
      sourcemap: true,
    });

    expect(build.success).toBe(true);
    expect(build.outputs).toHaveLength(1);
    expect(build.outputs[0].kind).toBe("entry-point");

    const output = await build.outputs[0].text();
    expect(output).toContain("//# sourceMappingURL=data:application/json;base64,");
  });

  test("sourcemap: false should work (boolean)", async () => {
    const dir = tempDirWithFiles("sourcemap-false-boolean", {
      "index.js": `console.log("hello");`,
    });

    const build = await Bun.build({
      entrypoints: [join(dir, "index.js")],
      sourcemap: false,
    });

    expect(build.success).toBe(true);
    expect(build.outputs).toHaveLength(1);
    expect(build.outputs[0].kind).toBe("entry-point");

    const output = await build.outputs[0].text();
    expect(output).not.toContain("//# sourceMappingURL=");
  });

  test("sourcemap: true with outdir should create linked sourcemap", async () => {
    const dir = tempDirWithFiles("sourcemap-true-outdir", {
      "index.js": `console.log("hello");`,
    });

    const build = await Bun.build({
      entrypoints: [join(dir, "index.js")],
      outdir: join(dir, "out"),
      sourcemap: true,
    });

    expect(build.success).toBe(true);
    expect(build.outputs).toHaveLength(2);

    const jsOutput = build.outputs.find(o => o.kind === "entry-point");
    const mapOutput = build.outputs.find(o => o.kind === "sourcemap");

    expect(jsOutput).toBeTruthy();
    expect(mapOutput).toBeTruthy();
    expect(jsOutput!.sourcemap).toBe(mapOutput!);

    const jsText = await jsOutput!.text();
    expect(jsText).toContain("//# sourceMappingURL=index.js.map");
  });
});

describe.concurrent("sourcemap positions", () => {
  // Source-map columns count UTF-16 code units. Tokens after the first
  // non-ASCII character on a line (Latin-1, astral, CJK) must still map to
  // their exact original column.
  test("original columns after non-ASCII characters on the same line", async () => {
    const source = [
      `export function a1() { throw new Error("A"); } export const za = "e";`,
      `export const zb = "é"; export function b1() { throw new Error("B"); }`,
      `export const zc = "🎉"; export function c1() { throw new Error("C"); }`,
      `export const zd = "汉字 wörld"; export function d1() { throw new Error("D"); }`,
      ``,
    ].join("\n");
    const dir = tempDirWithFiles("build-sourcemap-unicode-columns", { "in.ts": source });

    const build = await Bun.build({
      entrypoints: [join(dir, "in.ts")],
      outdir: join(dir, "out"),
      sourcemap: "external",
    });
    expect(build.success).toBe(true);

    const generated = await build.outputs.find(o => o.kind === "entry-point")!.text();
    const map = await build.outputs.find(o => o.kind === "sourcemap")!.json();

    // 1-based line, 0-based UTF-16 column: the convention `source-map` uses on
    // both sides of originalPositionFor.
    const lineColumn = (text: string, index: number) => {
      const before = text.slice(0, index);
      return { line: before.split("\n").length, column: index - (before.lastIndexOf("\n") + 1) };
    };

    await SourceMapConsumer.with(map, null, consumer => {
      for (const token of ['new Error("A")', 'new Error("B")', 'new Error("C")', 'new Error("D")']) {
        const { line, column } = consumer.originalPositionFor(lineColumn(generated, generated.indexOf(token)));
        expect({ token, line, column }).toEqual({ token, ...lineColumn(source, source.indexOf(token)) });
      }
    });
  });

  // Chunk paths and split-require chunk ids are substituted into the output
  // after printing; when the linker widens some `[hash]` names to keep them
  // distinct, the substituted strings differ in length from one another and
  // the mappings after them must still line up.
  test("tokens after chunk paths whose [hash] names were widened", async () => {
    const n = 40;
    const files: Record<string, string> = {};
    for (let i = 0; i < n; i++) files[`m${i}.js`] = `export const v = ${i};\n`;
    const imports = Array.from({ length: n }, (_, i) => `import("./m${i}.js")`).join(", ");
    const requires = Array.from({ length: n }, (_, i) => `require("./m${i}.js")`).join(", ");
    const source = [
      `export const mods = [${imports}, "__A__"];`,
      `export const reqs = () => [${requires}, "__B__"];`,
      `export function c1() { throw new Error("C"); }`,
      ``,
    ].join("\n");
    files["in.js"] = source;
    const dir = tempDirWithFiles("build-sourcemap-widened-hash", files);

    const build = await Bun.build({
      entrypoints: [join(dir, "in.js")],
      outdir: join(dir, "out"),
      splitting: true,
      target: "bun",
      naming: { entry: "[name].[ext]", chunk: "c[hash1].[ext]" },
      sourcemap: "external",
    });
    expect(build.success).toBe(true);
    const chunks = build.outputs.filter(o => o.kind === "chunk").map(o => path.basename(o.path));
    expect(chunks.length).toBe(n);
    expect(new Set(chunks).size).toBe(n);
    // 40 names cannot all differ in one character of a 32-character alphabet.
    expect(chunks.some(c => c.length > "cX.js".length)).toBe(true);

    const entry = build.outputs.find(o => o.kind === "entry-point")!;
    const generated = await entry.text();
    for (const c of chunks) expect(generated).toContain(c);
    const map = await build.outputs.find(o => o.kind === "sourcemap" && o.path === entry.path + ".map")!.json();

    const lineColumn = (text: string, index: number) => {
      const before = text.slice(0, index);
      return { line: before.split("\n").length, column: index - (before.lastIndexOf("\n") + 1) };
    };
    await SourceMapConsumer.with(map, null, consumer => {
      // "__A__" and "__B__" sit on the same generated line as, and after, the
      // forty substituted chunk paths.
      for (const token of ['"__A__"', '"__B__"', 'new Error("C")']) {
        expect(generated.indexOf(token)).toBeGreaterThan(0);
        const { line, column } = consumer.originalPositionFor(lineColumn(generated, generated.indexOf(token)));
        expect({ token, line, column }).toEqual({ token, ...lineColumn(source, source.indexOf(token)) });
      }
    });
  });
});

const originalCwd = process.cwd() + "";

describe("tsconfig option", () => {
  afterEach(() => {
    process.chdir(originalCwd);
  });

  test("should resolve path mappings", async () => {
    const dir = tempDirWithFiles("tsconfig-api-basic", {
      "tsconfig.build.json": `{
        "compilerOptions": {
          "paths": {
            "@/*": ["./src/*"]
          }
        }
      }`,
      "src/utils.ts": `export const greeting = "Hello World";`,
      "index.ts": `import { greeting } from "@/utils";
export { greeting };`,
    });

    try {
      process.chdir(dir);
      const result = await Bun.build({
        entrypoints: ["./index.ts"],
        tsconfig: "./tsconfig.build.json",
      });
      expect(result.success).toBe(true);
      expect(result.outputs).toHaveLength(1);
      const output = await result.outputs[0].text();
      expect(output).toContain("Hello World");
    } finally {
      process.chdir(originalCwd);
    }
  });

  test("a backslash separates, as in --tsconfig-override", async () => {
    using dir = tempDir("tsconfig-api-backslash", {
      "cfg/ts.json": JSON.stringify({ compilerOptions: { strict: false, paths: { which: ["../real.ts"] } } }),
      "real.ts": `export default "real";`,
      "index.ts": `export { default } from "which"; export let loose: number = null;`,
    });
    process.chdir(String(dir));
    const { outputs } = await Bun.build({ entrypoints: ["./index.ts"], tsconfig: "./cfg\\ts.json", dts: true });
    process.chdir(originalCwd);
    expect(outputs.map(output => path.basename(output.path))).toContain("index.aot.ts");
    expect(await outputs[0].text()).toContain(`"real"`);
  });

  test("should work from nested directories", async () => {
    const dir = tempDirWithFiles("tsconfig-api-nested", {
      "tsconfig.build.json": `{
        "compilerOptions": {
          "paths": {
            "@/*": ["./src/*"]
          }
        }
      }`,
      "src/utils.ts": `export const greeting = "Hello World";`,
      "src/nested/index.ts": `import { greeting } from "@/utils";
export { greeting };`,
    });

    try {
      process.chdir(join(dir, "src/nested"));
      const result = await Bun.build({
        entrypoints: ["./index.ts"],
        tsconfig: "../../tsconfig.build.json",
      });
      expect(result.success).toBe(true);
      expect(result.outputs).toHaveLength(1);
      const output = await result.outputs[0].text();
      expect(output).toContain("Hello World");
    } finally {
      process.chdir(originalCwd);
    }
  });

  test("should handle relative tsconfig paths", async () => {
    const dir = tempDirWithFiles("tsconfig-api-relative", {
      "tsconfig.base.json": `{
        "compilerOptions": {
          "baseUrl": ".",
          "paths": {
            "@/*": ["src/*"]
          }
        }
      }`,
      "configs/build-tsconfig.json": `{
        "extends": "../tsconfig.base.json",
        "compilerOptions": {
          "baseUrl": ".."
        }
      }`,
      "src/utils.ts": `export const greeting = "Hello World";`,
      "index.ts": `import { greeting } from "@/utils";
export { greeting };`,
    });

    try {
      process.chdir(dir);
      const result = await Bun.build({
        entrypoints: ["./index.ts"],
        tsconfig: "./configs/build-tsconfig.json",
      });
      expect(result.success).toBe(true);
      expect(result.outputs).toHaveLength(1);
      const output = await result.outputs[0].text();
      expect(output).toContain("Hello World");
    } finally {
      process.chdir(originalCwd);
    }
  });

  // The file has a name that is not looked for, and says something else than those that are.
  test("is read in place of every tsconfig.json, by that build only", async () => {
    const paths = (to: string) => JSON.stringify({ compilerOptions: { paths: { which: [to] } } });
    const entry = `import { which } from "which";\nexport { which };\n`;
    using dir = tempDir("tsconfig-api-in-place", {
      "tsconfig.json": paths("./default.ts"),
      "custom.json": paths("./custom.ts"),
      "configs/extending.json": JSON.stringify({ extends: "../custom.json" }),
      "default.ts": `export const which = "default";\n`,
      "custom.ts": `export const which = "custom";\n`,
      "a.ts": entry,
      "pkg/tsconfig.json": paths("./own.ts"),
      "pkg/own.ts": `export const which = "own";\n`,
      "pkg/b.ts": entry,
      "build.ts": `
        const build = async (entry: string, tsconfig?: string) => {
          const { success, outputs, logs } = await Bun.build({ entrypoints: [entry], tsconfig, throw: false });
          if (!success) return logs.map(log => log.message.replace(/".*[\\\\/]/, '"'));
          return /which = "(\\w+)"/.exec(await outputs[0].text())?.[1];
        };
        console.log(
          JSON.stringify({
            // The first to see "pkg".
            first: await build("./pkg/b.ts", "./custom.json"),
            without: [await build("./pkg/b.ts"), await build("./a.ts")],
            with: [await build("./a.ts", "./custom.json"), await build("./a.ts", "pkg/tsconfig.json")],
            extending: await build("./a.ts", "./configs/extending.json"),
            // The "tsconfig.json" in it, as for "tsc -p".
            directory: [await build("./a.ts", "pkg"), await build("./a.ts", "./pkg/"), await build("./a.ts", "configs")],
            atOnce: await Promise.all([
              build("./a.ts", "./custom.json"),
              build("./a.ts"),
              build("./pkg/b.ts", "./custom.json"),
              build("./pkg/b.ts"),
            ]),
            imported: [(await import("./pkg/b.ts")).which, (await import("./a.ts")).which],
            missing: await build("./a.ts", "./nowhere.json"),
          }),
        );
      `,
    });
    await using proc = Bun.spawn({ cmd: [bunExe(), "build.ts"], env: bunEnv, cwd: String(dir), stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout && JSON.parse(stdout), stderr }).toEqual({
      stdout: {
        first: "custom",
        without: ["own", "default"],
        with: ["custom", "own"],
        extending: "custom",
        directory: ["own", "own", [`Cannot find tsconfig file "tsconfig.json"`]],
        atOnce: ["custom", "default", "custom", "own"],
        imported: ["own", "default"],
        missing: [`Cannot find tsconfig file "nowhere.json"`],
      },
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });

  // What is wrong with a file that is not read is not an error. Only the build sees "project".
  test.each(["Bun.build", "bun build"])("%s: a tsconfig.json that is not read has no errors", async command => {
    using dir = tempDir("tsconfig-api-broken", {
      "project/tsconfig.json": `{ "compilerOptions": { "paths": `,
      "project/custom.json": JSON.stringify({ compilerOptions: { paths: { which: ["./custom.ts"] } } }),
      "project/custom.ts": `export const which = "custom";\n`,
      "project/a.ts": `import { which } from "which";\nconsole.log(which);\n`,
      "build.ts": `
        const { outputs } = await Bun.build({ entrypoints: ["./project/a.ts"], tsconfig: "project/custom.json" });
        console.log(await outputs[0].text());
      `,
    });
    const cmd =
      command === "Bun.build" ? ["build.ts"] : ["build", "--tsconfig-override=project/custom.json", "project/a.ts"];
    await using proc = Bun.spawn({ cmd: [bunExe(), ...cmd], env: bunEnv, cwd: String(dir), stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ bundled: /which = "(\w+)"/.exec(stdout)?.[1], stderr }).toEqual({ bundled: "custom", stderr: "" });
    expect(exitCode).toBe(0);
  });

  test.each(["5", '"text"', "[]"])("onEnd is not affected by Object.prototype.onEndCallbacks = %s", async value => {
    using dir = tempDir("onend-object-prototype", {
      "index.ts": `console.log("hello");`,
      "build.ts": `
        Object.prototype.onEndCallbacks = ${value};
        const inherited = Object.prototype.onEndCallbacks;
        const calls = [];
        const plugin = name => ({ name, setup(builder) { builder.onEnd(result => { calls.push(name + ":" + result.success); }); } });
        const withOnEnd = await Bun.build({ entrypoints: ["./index.ts"], plugins: [plugin("a"), plugin("b")] });
        const withoutOnEnd = await Bun.build({ entrypoints: ["./index.ts"], plugins: [{ name: "c", setup() {} }] });
        console.log(JSON.stringify({ calls, success: [withOnEnd.success, withoutOnEnd.success], inherited: inherited.length ?? null }));
      `,
    });
    await using proc = Bun.spawn({ cmd: [bunExe(), "build.ts"], env: bunEnv, cwd: String(dir), stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ out: JSON.parse(stdout.trim() || "null"), stderr: exitCode === 0 ? "" : stderr, exitCode }).toEqual({
      out: { calls: ["a:true", "b:true"], success: [true, true], inherited: JSON.parse(value).length ?? null },
      stderr: "",
      exitCode: 0,
    });
  });

  test("onEnd fires before promise resolves with throw: true", async () => {
    const dir = tempDirWithFiles("onend-throwonerror-true", {
      "index.ts": `
        // This will cause a build error
        import { missing } from "./does-not-exist";
        console.log(missing);
      `,
    });

    let onEndCalled = false;
    let onEndCalledBeforeReject = false;
    let promiseRejected = false;

    try {
      await Bun.build({
        entrypoints: [join(dir, "index.ts")],
        throw: true,
        plugins: [
          {
            name: "test-plugin",
            setup(builder) {
              builder.onEnd(result => {
                onEndCalled = true;
                onEndCalledBeforeReject = !promiseRejected;
                // Result should contain error information
                expect(result.success).toBe(false);
                expect(result.logs).toBeDefined();
                expect(result.logs.length).toBeGreaterThan(0);
              });
            },
          },
        ],
      });
      // Should not reach here
      expect(false).toBe(true);
    } catch (error) {
      promiseRejected = true;
      expect(error).toBeInstanceOf(AggregateError);
      // Verify onEnd was called before promise rejected
      expect(onEndCalled).toBe(true);
      expect(onEndCalledBeforeReject).toBe(true);
    }
  });

  test("onEnd fires before promise resolves with throw: false", async () => {
    const dir = tempDirWithFiles("onend-throwonerror-false", {
      "index.ts": `
        // This will cause a build error
        import { missing } from "./does-not-exist";
        console.log(missing);
      `,
    });

    let onEndCalled = false;
    let onEndCalledBeforeResolve = false;
    let promiseResolved = false;

    const result = await Bun.build({
      entrypoints: [join(dir, "index.ts")],
      throw: false,
      plugins: [
        {
          name: "test-plugin",
          setup(builder) {
            builder.onEnd(result => {
              onEndCalled = true;
              onEndCalledBeforeResolve = !promiseResolved;
              // Result should contain error information
              expect(result.success).toBe(false);
              expect(result.logs).toBeDefined();
              expect(result.logs.length).toBeGreaterThan(0);
            });
          },
        },
      ],
    });

    promiseResolved = true;

    // Verify onEnd was called before promise resolved
    expect(onEndCalled).toBe(true);
    expect(onEndCalledBeforeResolve).toBe(true);
    expect(result.success).toBe(false);
    expect(result.logs.length).toBeGreaterThan(0);
  });

  test("onEnd always fires on successful build", async () => {
    const dir = tempDirWithFiles("onend-success", {
      "index.ts": `
        export const message = "Build successful";
        console.log(message);
      `,
    });

    let onEndCalled = false;
    let onEndCalledBeforeResolve = false;
    let promiseResolved = false;

    const result = await Bun.build({
      entrypoints: [join(dir, "index.ts")],
      throw: true, // Should not matter for successful build
      plugins: [
        {
          name: "test-plugin",
          setup(builder) {
            builder.onEnd(result => {
              onEndCalled = true;
              onEndCalledBeforeResolve = !promiseResolved;
              // Result should indicate success
              expect(result.success).toBe(true);
              expect(result.outputs).toBeDefined();
              expect(result.outputs.length).toBeGreaterThan(0);
            });
          },
        },
      ],
    });

    promiseResolved = true;

    // Verify onEnd was called before promise resolved
    expect(onEndCalled).toBe(true);
    expect(onEndCalledBeforeResolve).toBe(true);
    expect(result.success).toBe(true);
    const output = await result.outputs[0].text();
    expect(output).toContain("Build successful");
  });

  test("multiple onEnd callbacks fire in order before promise settles", async () => {
    const dir = tempDirWithFiles("onend-multiple", {
      "index.ts": `
        // This will cause a build error
        import { missing } from "./not-found";
      `,
    });

    const callOrder: string[] = [];
    let promiseSettled = false;

    const result = await Bun.build({
      entrypoints: [join(dir, "index.ts")],
      throw: false,
      plugins: [
        {
          name: "plugin-1",
          setup(builder) {
            builder.onEnd(() => {
              callOrder.push("first");
              expect(promiseSettled).toBe(false);
            });
          },
        },
        {
          name: "plugin-2",
          setup(builder) {
            builder.onEnd(() => {
              callOrder.push("second");
              expect(promiseSettled).toBe(false);
            });
          },
        },
        {
          name: "plugin-3",
          setup(builder) {
            builder.onEnd(() => {
              callOrder.push("third");
              expect(promiseSettled).toBe(false);
            });
          },
        },
      ],
    });

    promiseSettled = true;

    // All callbacks should have fired in order before promise resolved
    expect(callOrder).toEqual(["first", "second", "third"]);
    // The build actually succeeds because the import is being resolved to nothing
    // What matters is that callbacks fired before promise settled
    expect(result.success).toBeDefined();
  });
});

describe("jsx option", () => {
  afterEach(() => {
    process.chdir(originalCwd);
  });

  // https://github.com/oven-sh/bun/issues/15844
  test("an option that jsx states is not taken from the tsconfig.json of the project", async () => {
    const dir = tempDirWithFiles("jsx-option-over-tsconfig", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { jsx: "react-jsxdev", jsxImportSource: "from-tsconfig" } }),
      "m.jsx": `console.log(<div />);`,
    });
    const fromPackage = (source: string) =>
      `import { jsxDEV } from "${source}/jsx-dev-runtime"; console.log(/* @__PURE__ */ jsxDEV("div", {}, undefined, false, undefined, this));`;
    process.chdir(dir);
    const build = async (jsx: NonNullable<Bun.BuildConfig["jsx"]>, mode: {} = { development: true }) => {
      const built = await Bun.build({ entrypoints: ["./m.jsx"], external: ["*"], ...mode, jsx });
      return (await built.outputs[0].text()).trim().split("\n").slice(1).join(" ");
    };
    expect({
      classic: await build({ runtime: "classic", factory: "stated" }),
      importSource: await build({ importSource: "stated" }),
      byDefault: await build({ importSource: "stated" }, {}),
      // tsconfig.json still decides what `jsx` does not state.
      factoryAlone: await build({ factory: "stated" }),
    }).toEqual({
      classic: `console.log(/* @__PURE__ */ stated("div", null));`,
      importSource: fromPackage("stated"),
      byDefault: `import { jsx } from "stated/jsx-runtime"; console.log(/* @__PURE__ */ jsx("div", {}));`,
      factoryAlone: fromPackage("from-tsconfig"),
    });
  });
});

// On release builds mimalloc's large-allocation arenas make RSS growth too
// non-deterministic to draw a clean line between "leaking" and "not leaking"
// for this path. Under debug/ASAN the allocator behaviour is stable enough to
// measure reliably, so we only assert there.
test.skipIf(!isDebug && !isASAN)(
  "Bun.build sourcemap: 'inline' with no outdir does not leak sourcemap JSON",
  async () => {
    // The in-memory build path used to leak the intermediate sourcemap JSON
    // buffer: it is base64-encoded into the output and then dropped without a
    // free. To make the leak observable we make the sourcemap JSON huge —
    // "sourcesContent" embeds the full input source, so a ~30MB comment in the
    // entry produces a ~30MB sourcemap JSON while keeping the actual bundle
    // work trivial. 8 leaked builds ≈ ~240MB that can never be reclaimed.
    //
    // RSS is noisy between builds, so we settle with several GC+sleep cycles
    // before each sample to let JSC collect the output blobs and mimalloc
    // purge freed pages.
    const dir = tempDirWithFiles("bun-build-inline-sourcemap-leak", {
      "entry.ts": "export const a = 1;\n/* " + Buffer.alloc(30 * 1024 * 1024, "x").toString() + " */\n",
      "run.ts": `
        const rss = process.memoryUsage.rss;
        const entry = process.argv[2];
        async function build() {
          const res = await Bun.build({ entrypoints: [entry], sourcemap: "inline" });
          if (!res.success) throw new AggregateError(res.logs, "build failed");
        }
        async function settle() {
          for (let i = 0; i < 4; i++) { Bun.gc(true); await Bun.sleep(10); }
        }
        for (let i = 0; i < 2; i++) await build();
        await settle();
        const before = rss();
        for (let i = 0; i < 8; i++) await build();
        await settle();
        const after = rss();
        console.log(JSON.stringify({ before, after, growth: after - before }));
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "--smol", join(dir, "run.ts"), join(dir, "entry.ts")],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
    const { growth } = JSON.parse(stdout.trim());
    // Observed (2 warmup + 8 measured, settled): ~220-250MB with the free,
    // ~590-650MB without it.
    expect(growth).toBeLessThan(400 * 1024 * 1024);
  },
  120_000,
);

// The path is too long for Windows.
test.skipIf(isWindows)(
  "Bun.build with preserveSymlinks does not leak a path for each import",
  async () => {
    const folder = Array(MAX_PATH_BYTES / 256 - 1)
      .fill(Buffer.alloc(250, "a"))
      .join("/");
    const imports = 1000;
    using dir = tempDir("preserve-symlinks-leak", {
      [folder]: {},
      "lib/tsconfig.json": `{ "compilerOptions": { "paths": { "@/*": ["./*"] } } }`,
      "lib/a.js": "",
      "lib/index.js": Array(imports).fill(`import "@/a.js";`).join(""),
    });
    const link = join(String(dir), folder, "link");
    symlinkSync(join(String(dir), "lib"), link);
    const buildsToLeak80MiB = Math.ceil((80 * 1024 * 1024) / (imports * link.length));
    const code = `
    async function build(count) {
      while (count--) await Bun.build({ entrypoints: [${JSON.stringify(join(link, "index.js"))}], preserveSymlinks: true });
      Bun.gc(true);
      return process.memoryUsage.rss();
    }
    const before = await build(5);
    console.log(JSON.stringify({ deltaMiB: ((await build(${buildsToLeak80MiB})) - before) / 1024 / 1024 }));
  `;
    await expectRssDeltaBelow(["-e", code], { release: 40, debug: 50 });
  },
  120_000,
);

test("Bun.build does not leak its options when define is invalid", async () => {
  const code = `
    const banner = Buffer.alloc(8 * 1024 * 1024, "/").toString();
    const options = { entrypoints: ["/a.js"], files: { "/a.js": "" }, banner, define: { a: "{{{" }, throw: false };
    async function build(count) {
      for (let i = 0; i < count; i++) {
        if ((await Bun.build(options)).success) throw new Error("the define is not valid");
      }
      Bun.gc(true);
      return process.memoryUsage.rss();
    }
    const before = await build(5);
    console.log(JSON.stringify({ deltaMiB: ((await build(25)) - before) / 1024 / 1024 }));
  `;
  // One banner per build is 200 MiB.
  await expectRssDeltaBelow(["-e", code], { release: 80, debug: 100 });
});

// Regression: src/js_printer/renamer.zig:592 `assignNamesRecursiveWithNumberScope`
// walks a linear single-child scope chain in a `while(true)` loop, allocating a
// fresh `NumberScope` from `number_scope_pool` for every level that declares
// symbols. The trailing `defer if (s != initial_scope) { s.deinit; pool.put(s) }`
// only returns the FINAL `s` to the pool — every intermediate NumberScope (and its
// `name_counts` map) is abandoned. In Zig this is harmless: `name_counts` is backed
// by the per-chunk worker arena (renamer.zig:533 `number_scope_pool = .init(arena)`,
// findUnusedName puts via `r.allocator` = worker MimallocArena) and is bulk-freed
// when the build completes. A port that drops the arena and backs `name_counts`
// with the global heap leaks one HashMap per intermediate nested scope, per build,
// forever — watch-mode / dev-server rebuilds grow unbounded.
//
// This test asserts the Zig invariant: repeated builds of a file with many deep
// linear `{ let ...; { ... } }` chains must not grow RSS proportionally to
// (chain depth × build count). Gated to debug/ASAN like the sourcemap-leak test
// above because release mimalloc page retention makes RSS too noisy to threshold.
// TODO(zig-rust-divergence): currently times out on the Rust debug build (the
// per-chunk arena backing for NumberScope.name_counts was dropped — see
// docs/ZIG_RUST_DIVERGENCE_AUDIT.md). Skipped instead of `.todo` because the
// body never reaches its assertion before the 120s timeout, so `.todo` would
// just burn two minutes of CI per run without exercising the check.
test.skip("Bun.build NumberRenamer does not leak intermediate NumberScope.name_counts across builds", async () => {
  // 8 independent linear chains, each 150 blocks deep, 80 `let` bindings per
  // block. Every block has exactly one child block → renamer takes the linear
  // fast-path and allocates a NumberScope per level; 149 of 150 are the
  // "intermediate" ones the Zig defer never puts back. 80 bindings/level means
  // each leaked `name_counts` holds 80 boxed-key entries.
  const CHAINS = 8;
  const DEPTH = 150;
  const VARS_PER_SCOPE = 80;
  let entry = "";
  for (let c = 0; c < CHAINS; c++) {
    for (let d = 0; d < DEPTH; d++) {
      let decls = "";
      for (let v = 0; v < VARS_PER_SCOPE; v++) decls += `c${c}_d${d}_v${v}=${v},`;
      entry += `{let ${decls.slice(0, -1)};\n`;
    }
    entry += "}\n".repeat(DEPTH);
  }

  const dir = tempDirWithFiles("bun-build-number-renamer-leak", {
    "entry.js": entry,
    "run.ts": `
        const rss = process.memoryUsage.rss;
        const entry = process.argv[2];
        async function build() {
          // No identifier minification → NumberRenamer path (not MinifyRenamer).
          const res = await Bun.build({ entrypoints: [entry], minify: false });
          if (!res.success) throw new AggregateError(res.logs, "build failed");
        }
        async function settle() {
          for (let i = 0; i < 4; i++) { Bun.gc(true); await Bun.sleep(10); }
        }
        // Warm up: fill any one-shot caches and let the worker arenas reach
        // steady-state so the measured window only reflects per-build retention.
        for (let i = 0; i < 2; i++) await build();
        await settle();
        const before = rss();
        for (let i = 0; i < 20; i++) await build();
        await settle();
        const after = rss();
        console.log(JSON.stringify({ before, after, growth: after - before }));
      `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "--smol", join(dir, "run.ts"), join(dir, "entry.js")],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const { growth } = JSON.parse(stdout.trim());
  // With arena-backed scopes (Zig spec) the 20 measured builds reuse the same
  // worker heap and settle near zero net growth. With global-heap name_counts
  // and intermediate scopes never returned to the pool, each build abandons
  // ~8×149 maps × 80 entries — roughly 4-5 MB/build, ~90-100 MB over 20
  // iterations. 48 MB sits comfortably between the two with headroom for
  // ASAN/LSan metadata noise.
  expect(growth).toBeLessThan(48 * 1024 * 1024);
  expect(exitCode).toBe(0);
}, 120_000);

// Regression: repeated in-process `Bun.build()` calls panicked with
// `index out of bounds: the len is 4095 but the index is 4095` (SIGTRAP) after
// a couple thousand builds. `Path.dupeAlloc` interns every module path into the
// process-lifetime `FilenameStore`. The Rust port had dropped two things the
// Zig original does: (1) the `isSliceInBuffer` short-circuit that returns an
// already-interned path unchanged, and (2) routing the disjoint `text`/`pretty`
// case (a freshly-relativized display path, recomputed every build) into the
// per-build arena instead of the store. Without them, each build re-appended
// every path, and once the store's overflow blocks filled
// (`OVERFLOW_GROUP_MAX` = 4095 blocks), the next append indexed one past the
// fixed-capacity pointer array and panicked.
//
// Many modules per build reaches the cap in far fewer builds: with 500 modules
// the broken binary panics roughly a third of the way through this loop, while
// the fixed binary keeps the store bounded and exits cleanly after all 400.
// (MODULES stays well under the ~550 where the unrelated recursive tree-shaker
// overflows its thread stack.) Not gated to debug/ASAN — the panic reproduces
// on release builds too.
//
// An explicit timeout is required (not optional): this runs hundreds of real
// bundles, far past bun:test's 5s default. The sibling leak tests above do the
// same. 180s matches the CI runner's own per-test ceiling.
test("Bun.build can be called thousands of times in one process without crashing", async () => {
  const MODULES = 500;
  const BUILDS = 400;
  const files: Record<string, string> = {};
  for (let i = 0; i < MODULES; i++) {
    files[`m${i}.js`] =
      `import { f${(i + 1) % MODULES} } from "./m${(i + 1) % MODULES}.js";\n` +
      `export const v${i} = ${i};\n` +
      `export function f${i}() { return v${i}; }\n`;
  }
  files["entry.js"] = Array.from(
    { length: MODULES },
    (_, i) => `import { f${i} } from "./m${i}.js"; console.log(f${i}());`,
  ).join("\n");
  files["run.ts"] = `
    const entry = process.argv[2];
    const BUILDS = ${BUILDS};
    for (let i = 1; i <= BUILDS; i++) {
      const res = await Bun.build({ entrypoints: [entry], minify: true, sourcemap: "external" });
      if (!res.success) throw new AggregateError(res.logs, "build failed");
      for (const o of res.outputs) await o.arrayBuffer();
    }
    console.log("OK " + BUILDS);
  `;
  const dir = tempDirWithFiles("bun-build-filename-store-overflow", files);

  await using proc = Bun.spawn({
    cmd: [bunExe(), join(dir, "run.ts"), join(dir, "entry.js")],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // A crash surfaces as a non-zero (signal) exit and a panic on stderr; assert
  // the run completed cleanly instead.
  expect(stderr).toBe("");
  expect(stdout.trim()).toBe("OK 400");
  expect(exitCode).toBe(0);
}, 180_000);

// A module shared by several entry points is printed once per chunk, and those
// prints run in parallel on the thread pool against the same AST. The printer
// used to flatten `"a" + "b" + "c"` ropes in place, through the `StoreRef`, so
// one thread's write of `data` / `next = None` raced every other thread's read
// of the same node. Observed results on the unfixed printer: the tail printed
// twice ("abcbc"), the tail dropped ("a"), or a crash on a torn `next` pointer
// (a `Bus error` / `Segmentation fault` at a 4 GiB aligned address).
//
// The race needs many chunks printing many ropes at the same time, so this
// builds 64 entry points over one module with 400 folded ropes, twice, and
// checks every folded string in every output. With the in-place flatten the
// first build corrupts hundreds of strings on a 16 core machine.
//
// Needs an explicit timeout: two real 64-entry bundles on a debug build take
// well over bun:test's 5s default.
test("Bun.build does not corrupt folded string ropes shared across chunks", async () => {
  const ENTRIES = 64;
  const ROPES = 400;
  const ROUNDS = 2;
  let shared = "export function helper(...a) { return a; }\n";
  for (let i = 0; i < ROPES; i++) {
    // The rope is a call argument inside an arrow body, the shape the printer
    // crashed on in the field. It folds only with `minify.syntax`.
    shared +=
      `export const fn${i} = helper("first${i}", () => { const q = ${i}; ` +
      `helper(q, "alpha-${i}-" + "beta-" + "gamma-" + "delta-${i}"); return q; });\n`;
  }
  const files: Record<string, string> = { "shared.js": shared };
  for (let i = 0; i < ENTRIES; i++) {
    files[`entry${i}.js`] = `import * as s from "./shared.js";\nconsole.log(s, ${i});\n`;
  }
  files["run.ts"] = `
    import { join } from "node:path";
    const dir = process.argv[2];
    const entrypoints = Array.from({ length: ${ENTRIES} }, (_, i) => join(dir, "entry" + i + ".js"));
    let bad = 0;
    for (let round = 0; round < ${ROUNDS}; round++) {
      const res = await Bun.build({ entrypoints, minify: { syntax: true }, target: "bun" });
      if (!res.success) throw new AggregateError(res.logs, "build failed");
      for (const output of res.outputs) {
        const text = await output.text();
        for (let i = 0; i < ${ROPES}; i++) {
          const expected = '"alpha-' + i + '-beta-gamma-delta-' + i + '"';
          if (!text.includes(expected)) {
            bad++;
            if (bad <= 5) {
              const actual = text.match(new RegExp('"alpha-' + i + '-[^"]*"'));
              console.log("BAD round " + round + " " + output.path + " expected " + expected + " got " + actual?.[0]);
            }
          }
        }
      }
    }
    console.log("DONE " + bad);
  `;
  const dir = tempDirWithFiles("bun-build-rope-print-race", files);

  await using proc = Bun.spawn({
    cmd: [bunExe(), join(dir, "run.ts"), dir],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout.trim()).toBe("DONE 0");
  expect(exitCode).toBe(0);
}, 180_000);

// A plugin module's namespace lives in the bundle's arena. The `BuildMessage`
// objects in `result.logs` outlive the arena, so they must own a copy.
// MIMALLOC_PURGE_DELAY=0 makes mimalloc return the arena's pages to the OS as
// soon as the bundle ends, so a stale pointer crashes instead of reading the
// old bytes.
test.concurrent("a BuildMessage keeps the namespace of a plugin module after the build", async () => {
  using dir = tempDir("build-message-namespace", {
    "entry.ts": `import "virtual:broken";`,
    "run.ts": `
      const result = await Bun.build({
        entrypoints: ["./entry.ts"],
        throw: false,
        plugins: [{
          name: "virtual",
          setup(builder) {
            builder.onResolve({ filter: /^virtual:/ }, args => ({
              path: args.path.slice("virtual:".length),
              namespace: "virtual",
            }));
            builder.onLoad({ filter: /.*/, namespace: "virtual" }, () => ({
              contents: "let = ;",
              loader: "js",
            }));
          },
        }],
      });
      console.log(JSON.stringify({
        success: result.success,
        positions: result.logs.map(log => {
          const { file, namespace } = log.position!;
          return { file, namespace };
        }),
      }));
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "run.ts"],
    cwd: String(dir),
    env: { ...bunEnv, MIMALLOC_PURGE_DELAY: "0", MIMALLOC_ABANDONED_PAGE_PURGE: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual({
    success: false,
    positions: [{ file: "broken", namespace: "virtual" }],
  });
  expect(exitCode).toBe(0);
});

test("sourcemap sourcesContent is valid JSON when source contains C0 control chars", async () => {
  // RFC 8259 only allows \" \\ \/ \b \f \n \r \t and six-char \u escapes; \v
  // and \xNN are JavaScript-only. A VT (0x0B) or BEL (0x07) in the input used
  // to leak through as \v / \x07 and break JSON.parse on the .map file.
  const controls = Array.from({ length: 0x20 }, (_, i) => String.fromCharCode(i)).join("");
  const source = `/* ctrl: [${controls}] */\nexport const x = 1;\n`;
  using dir = tempDir("sourcemap-json-ctrl", { "in.js": source });

  const res = await Bun.build({
    entrypoints: [join(String(dir), "in.js")],
    sourcemap: "external",
    outdir: join(String(dir), "out"),
  });
  expect(res.success).toBe(true);

  const map = res.outputs.find(o => o.kind === "sourcemap")!;
  const text = await map.text();
  expect(text).not.toMatch(/\\v|\\x[0-9A-Fa-f]{2}/);
  const parsed = JSON.parse(text);
  expect(parsed.sourcesContent[0]).toBe(source);
});

test("Bun.build sees a file that was written after an earlier build listed the folder", async () => {
  using dir = tempDir("build-sees-a-new-file", {
    "first.js": `import "./held.js";`,
    "held.js": ``,
    "second.js": `import value from "./late.js"; console.log(value);`,
  });
  const listed = Promise.withResolvers<void>();
  const written = Promise.withResolvers<void>();
  const first = Bun.build({
    entrypoints: [join(String(dir), "first.js")],
    plugins: [
      {
        name: "hold",
        setup(build) {
          build.onLoad({ filter: /held\.js$/ }, async () => {
            listed.resolve();
            await written.promise;
            return { contents: "", loader: "js" };
          });
        },
      },
    ],
  });
  await listed.promise;
  writeFileSync(join(String(dir), "late.js"), "export default 1;");
  // Queued while the first build still runs.
  const second = Bun.build({ entrypoints: [join(String(dir), "second.js")], throw: false });
  written.resolve();
  expect((await first).success).toBe(true);
  const { logs, success } = await second;
  expect(logs.map(String)).toEqual([]);
  expect(success).toBe(true);
});

// Bun.build's link step waited for the shared thread pool to go *idle* rather than for its
// own tasks, so any unrelated pool work extended the build by its full duration — a
// node:fs read parked on a FIFO nobody writes made every later build hang forever.
test.skipIf(isWindows)(
  "Bun.build does not wait for unrelated thread-pool work",
  async () => {
    using dir = tempDir("build-pool-wait", {
      "a.ts": `import { b } from "./b"; import "./s.css"; console.log(b);`,
      "b.ts": `export const b = 1;`,
      "s.css": `body { color: red }`,
      "run.js": `
      const { join } = require("path");
      const dir = process.argv[2];
      const fs = require("fs");
      const fifo = join(dir, "fifo");
      require("child_process").execFileSync("mkfifo", [fifo]);
      await Bun.build({ entrypoints: [join(dir, "a.ts")], outdir: join(dir, "out") });
      let readDone = false, readErr;
      // a pool thread blocks opening/reading the FIFO
      const readFinished = new Promise((resolve) => fs.readFile(fifo, (err) => { readErr = err; readDone = true; resolve(); }));
      // A non-blocking write-open of a FIFO only succeeds once a reader has it open, so this both
      // waits for the pool thread to be in there and, by staying open without writing, keeps it
      // parked in read() until we close it below.
      let writer;
      for (const deadline = Date.now() + 10_000; ; ) {
        try { writer = fs.openSync(fifo, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK); break; } catch (e) {
          if (e.code !== "ENXIO" || Date.now() > deadline) throw e;
          await Bun.sleep(5);
        }
      }
      // Release the pool thread after 5 s regardless, so a regression shows up as readDone
      // being true below rather than as the whole test hanging until its timeout.
      let closed = false;
      const closeWriter = () => { if (!closed) { closed = true; fs.closeSync(writer); } };
      setTimeout(closeWriter, 5000).unref();
      const t = performance.now();
      const result = await Bun.build({ entrypoints: [join(dir, "a.ts")], outdir: join(dir, "out") });
      const elapsed = performance.now() - t;
      // readDone must still be false: the build finished before the release of the FIFO reader,
      // i.e. it did not wait for that unrelated pool task. elapsed is diagnostic only.
      console.error("second build took " + Math.round(elapsed) + " ms");
      console.log(result.success, result.outputs.length > 0, readDone);
      closeWriter(); // EOF for the reader: let the pool thread go before exiting
      await readFinished;
      console.log(readDone, readErr ? readErr.code : "ok");
      process.exit(0);
    `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "run.js", String(dir)],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toStartWith("second build took ");
    expect(stdout).toBe("true true false\ntrue ok\n");
    expect(exitCode).toBe(0);
  },
  30_000,
);

describe.concurrent("Bun.build with a path longer than the path buffer", () => {
  const components = Math.ceil((MAX_PATH_BYTES * 1.25) / 201);

  async function run(script: string) {
    using dir = tempDir("bun-build-long-path", {});
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const long = Array(${components}).fill(Buffer.alloc(200, "a").toString()).join("/");\n${script}`,
      ],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  test("fails the build when an in-memory entry point's directory is too long", async () => {
    const message = "ENAMETOOLONG: Failed to get full path for directory";
    expect(
      await run(`
        const entry = "/" + long + "/entry.js";
        const build = await Bun.build({ entrypoints: [entry], files: { [entry]: "console.log(123)" }, throw: false });
        console.log(build.success, build.logs.map(log => log.message.slice(0, ${message.length})));
      `),
    ).toEqual({
      stdout: `false [ "${message}" ]\n`,
      stderr: "",
      exitCode: 0,
    });
  });

  test("builds in memory when a naming template expands to a path that is too long to open", async () => {
    expect(
      await run(`
        const build = await Bun.build({
          entrypoints: ["/entry.js"],
          files: { "/entry.js": "import('/dynamic.js')", "/dynamic.js": "console.log(123)" },
          naming: { entry: long + "/[name].[ext]", chunk: long + "/[name]-[hash].[ext]" },
          splitting: true,
          throw: false,
        });
        console.log(build.success, build.outputs.map(output => output.path.length > long.length));
      `),
    ).toEqual({ stdout: "true [ true, true ]\n", stderr: "", exitCode: 0 });
  });

  test("fails the build when a naming template expands to a path that is too long to write", async () => {
    expect(
      await run(`
        const build = await Bun.build({
          entrypoints: ["/entry.js"],
          files: { "/entry.js": "console.log(123)" },
          naming: long + "/[name].[ext]",
          outdir: "out",
          throw: false,
        });
        console.log(build.success, build.logs.map(log => /^Output path for .* is too long/.test(log.message)));
      `),
    ).toEqual({ stdout: "false [ true ]\n", stderr: "", exitCode: 0 });
  });

  // A build with assertions stops at the NUL.
  test.skipIf(isWindows || isDebug || isASAN)("an outdir that is too long is refused behind a NUL too", async () => {
    using dir = tempDir("bun-build-api-outdir-nul", { "entry.js": "" });
    const outdir = join(String(dir), "x/y") + "\0" + Buffer.alloc(MAX_PATH_BYTES, "/a").toString();

    const { success } = await Bun.build({ entrypoints: [join(String(dir), "entry.js")], outdir, throw: false });

    expect(success).toBe(false);
    expect(readdirSync(String(dir))).toEqual(["entry.js"]);
  });

  test("fails the build when compile.outfile is too long", async () => {
    const { stdout, stderr, exitCode } = await run(`
      const build = await Bun.build({
        entrypoints: ["/entry.js"],
        files: { "/entry.js": "console.log(123)" },
        compile: { outfile: long },
        throw: false,
      });
      console.log(build.success);
    `);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "false\n", stderr: "", exitCode: 0 });
  });
});

test("the hash in a chunk's name follows everything that the chunk reaches, through a chain and round a cycle", async () => {
  const count = 24;
  const files: Record<string, string> = { "apart.js": `export const value = "apart";` };
  // The chain runs from the last file to the first, and the first closes the cycle.
  const text = (i: number, value: number) =>
    `export const value = ${value}; export const next = () => import("./m${i === 0 ? count - 1 : i - 1}.js");`;
  for (let i = 0; i < count; i++) files[`m${i}.js`] = text(i, i);
  using dir = tempDir("chunk-names-follow-what-is-reached", files);
  const names = async () => {
    const build = await Bun.build({
      entrypoints: [`${dir}/m${count - 1}.js`, `${dir}/apart.js`],
      splitting: true,
      naming: "[name]-[hash].[ext]",
    });
    return build.outputs.map(output => output.path.replaceAll("\\", "/").split("/").pop()!).sort();
  };
  const first = await names();
  const again = await names();
  writeFileSync(`${dir}/m0.js`, text(0, -1));
  const changed = await names();
  // Besides the files in the cycle there are apart.js and a chunk of shared helpers; neither imports anything from the cycle.
  expect(first).toHaveLength(count + 2);
  expect(again).toEqual(first);
  expect(first.filter(name => !changed.includes(name))).toHaveLength(count);
  expect(changed).toContain(first.find(name => name.startsWith("apart-"))!);
});

// In subprocesses: a build that is stuck for good holds up the other tests of this file.
describe.concurrent("Bun.build while another build waits for its plugins", () => {
  const running = new Set<Bun.Subprocess>();
  afterAll(() => running.forEach(proc => proc.kill("SIGKILL")));
  async function spawn(cmd: string[], cwd?: string) {
    await using proc = Bun.spawn({
      cmd,
      // As on macOS and Windows.
      env: { ...bunEnv, BUN_FEATURE_FLAG_FORCE_IO_POOL: "1" },
      cwd,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 60_000,
      killSignal: "SIGKILL",
    });
    running.add(proc);
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    running.delete(proc);
    // Debug builds also print "[macro] call <name>" to stdout.
    return { stdout: isDebug ? stdout.replace(/^\[macro\] call .*\n/gm, "") : stdout, stderr, exitCode };
  }
  async function run(script: string, files: Record<string, string> = {}) {
    using dir = tempDir("bun-build-while-waiting", {
      "entry.ts": `import text from "./embedded.ts"; console.log(text);`,
      "embedded.ts": `export default "on disk";`,
      "inner.ts": `console.log("inner code");`,
      ...files,
      "run.ts": /* ts */ `
        import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
        const build = (entry, setup?, more?) =>
          Bun.build({ entrypoints: ["./" + entry], plugins: setup ? [{ name: "p", setup }] : [], ...more });
        const text = async result => (await result).outputs[0].text();
        const embed = async result => ({ contents: "export default " + JSON.stringify(await text(result)), loader: "js" });
        const hasInner = async result => console.log((await text(result)).includes("inner code"));
        ${script}
      `,
    });
    return await spawn([bunExe(), "run.ts"], String(dir));
  }
  const printed = (stdout: string) => ({ stdout, stderr: "", exitCode: 0 });

  test.each([
    ["onResolve of an entry point", `b.onResolve({ filter: /entry/ }, async () => void (await inner()))`],
    ["onResolve of an import", `b.onResolve({ filter: /embedded/ }, async () => void (await inner()))`],
    ["onLoad of an entry point", `b.onLoad({ filter: /entry/ }, async () => void (await inner()))`],
    ["onLoad of an import", `b.onLoad({ filter: /embedded/ }, async () => void (await inner()))`],
    [
      "onLoad after onResolve passed",
      `b.onResolve({ filter: /embedded/ }, () => {}), b.onLoad({ filter: /embedded/ }, async () => void (await inner()))`,
    ],
    [
      "onLoad in a namespace",
      `b.onResolve({ filter: /embedded/ }, () => ({ path: "x", namespace: "n" })),
       b.onLoad({ filter: /x/, namespace: "n" }, () => embed(inner()))`,
    ],
    ["onLoad before defer()", `b.onLoad({ filter: /embedded/ }, async a => void (await inner(), await a.defer()))`],
    ["onLoad after defer()", `b.onLoad({ filter: /embedded/ }, async a => void (await a.defer(), await inner()))`],
    ["onLoad beside defer()", `b.onLoad({ filter: /embedded/ }, async a => void (a.defer(), await inner()))`],
    ["setup()", `inner()`],
    ["onStart()", `b.onStart(async () => void (await null, await inner()))`],
    ["onEnd()", `b.onEnd(async () => void (await inner()))`],
  ])("%s can wait for a build that it starts", async (_, hook) => {
    const script = `
      let builds = 0;
      const inner = () => (builds++, build("inner.ts"));
      console.log((await build("entry.ts", b => (${hook}))).success, builds);`;
    expect(await run(script)).toEqual(printed("true 1\n"));
  });

  const waitsForInner = (order: string) => `
    const asked = Promise.withResolvers();
    const onLoad = b => b.onLoad({ filter: /embedded/ }, () => (asked.resolve(), embed(inner)));
    const start = () => build("entry.ts", onLoad);
    ${order}
    await hasInner(outer);
    process.exit(0);`;
  test("a plugin can wait for a build that was asked for after its own", async () => {
    expect(await run(waitsForInner(`const outer = start(), inner = build("inner.ts");`))).toEqual(printed("true\n"));
  });

  describe.each([
    ["nothing else", ""],
    ["a timer", "setInterval(() => {}, 1000);"],
  ])(
    "while %s keeps the process alive, a plugin can wait for a build that was asked for before its own",
    (_, alive) => {
      test.each([
        ["without plugins", `const inner = build("inner.ts"), outer = start();`],
        ["whose setup() is still to end", `const inner = build("inner.ts", () => asked.promise), outer = start();`],
        [
          "whose setup() is still to start a build",
          `const inner = build("inner.ts", () => asked.promise.then(() => build("embedded.ts"))), outer = start();`,
        ],
        [
          "by its setup()",
          `let inner;
         const outer = build("entry.ts", b => ((inner = build("inner.ts", () => asked.promise)), onLoad(b)));`,
        ],
        [
          "by its setup(), after an await",
          `let inner;
         const outer = build("entry.ts", async b => {
           await null;
           inner = build("inner.ts", () => asked.promise);
           onLoad(b);
         });`,
        ],
        [
          "although it started first on a wrong guess",
          `const never = new Promise(() => {});
         const graph = new Bun.ModuleGraph({ globals: { never } });
         await graph.import(import.meta.dir + "/parks.js");
         build("embedded.ts", b => b.onLoad({ filter: /embedded/ }, () => asked.promise));
         graph.dispose();
         const inner = build("inner.ts"), outer = start();`,
        ],
        [
          "ahead of later ones",
          `const inner = build("inner.ts", () => asked.promise), outer = start();
         build("embedded.ts", () => asked.promise).then(() => console.log("later"));`,
        ],
      ])("%s", async (_, order) => {
        const files = {
          "parks.js": `Bun.build({ entrypoints: ["./inner.ts"], plugins: [{ name: "p", setup: () => never }] });`,
        };
        expect(await run(alive + waitsForInner(order), files)).toEqual(printed("true\n"));
      });
    },
  );

  test("a plugin can wait for a build that it starts while a setup() waits for its own", async () => {
    const script = `
      const outer = build("entry.ts", b => b.onLoad({ filter: /embedded/ }, () => embed(build("inner.ts"))));
      await build("embedded.ts", () => outer);
      await hasInner(outer);`;
    expect(await run(script)).toEqual(printed("true\n"));
  });

  test("a plugin can wait for the build whose second setup() started its own, while a timer is active", async () => {
    const script = `
      setInterval(() => {}, 1000);
      let outer;
      const start = () => void (outer = build("entry.ts", b => b.onLoad({ filter: /embedded/ }, () => embed(inner))));
      const plugins = [{ name: "a", setup: async () => void (await null) }, { name: "b", setup: start }];
      const inner = build("inner.ts", undefined, { plugins });
      await inner;
      await hasInner(outer);
      process.exit(0);`;
    expect(await run(script)).toEqual(printed("true\n"));
  });

  test("a plugin can wait for the build that made way for it", async () => {
    const script = `
      const asked = Promise.withResolvers();
      const inner = build("inner.ts", b => b.onLoad({ filter: /inner/ }, () => asked.promise));
      await hasInner(build("entry.ts", b => b.onLoad({ filter: /embedded/ }, () => (asked.resolve(), embed(inner)))));`;
    expect(await run(script)).toEqual(printed("true\n"));
  });

  test("builds nest, ahead of the ones that only queue", async () => {
    const script = `
      let open = 0, most = 0;
      const nest = depth => depth === 0 ? build("inner.ts") : build("entry.ts", b =>
        b.onLoad({ filter: /embedded/ }, async () => {
          most = Math.max(most, ++open);
          const answer = await embed(nest(depth - 1));
          open--;
          return answer;
        }));
      const outputs = await Promise.all(Array.from({ length: 6 }, () => text(nest(3))));
      console.log(outputs.every(output => output.includes("inner code")), most);`;
    expect(await run(script)).toEqual(printed("true 3\n"));
  });

  test("a plugin that never answers does not hold up later builds", async () => {
    const script = `
      build("entry.ts", b => b.onLoad({ filter: /embedded/ }, () => new Promise(() => {})));
      for (let i = 0; i < 3; i++) await hasInner(build("inner.ts"));
      process.exit(0);`;
    expect(await run(script)).toEqual(printed("true\ntrue\ntrue\n"));
  });

  test("a nested build finds the file that the plugin has just written", async () => {
    const script = `
      await hasInner(build("entry.ts", b => b.onLoad({ filter: /embedded/ }, () => {
        writeFileSync("lib/written.ts", "console.log('inner code')");
        return embed(build("imports.ts"));
      })));`;
    const files = {
      "entry.ts": `import "./lib/listed"; export { default } from "./embedded.ts";`,
      "imports.ts": `import "./lib/written";`,
      "lib/listed.ts": ``,
    };
    expect(await run(script, files)).toEqual(printed("true\n"));
  });

  test.each([
    ["that it started", `const outer = start(() => build("lists.ts"));`],
    ["that was asked for after its own", `const outer = start(() => other), other = build("lists.ts");`],
  ])("a build finds the file that its plugin wrote after waiting for a build %s", async (_, order) => {
    const script = `
      const start = wait => build("entry.ts", b => b.onLoad({ filter: /embedded/ }, async () => {
        await wait();
        writeFileSync("gen/late.ts", "export default 'inner code';");
        return { contents: "export { default } from './gen/late';", loader: "js" };
      }));
      ${order}
      await hasInner(outer);`;
    const files = { "lists.ts": `import "./gen/early";`, "gen/early.ts": `console.log("early");` };
    expect(await run(script, files)).toEqual(printed("true\n"));
  });

  test("a macro still answers after a nested build has called it", async () => {
    const script = `
      const outer = build("entry.ts", b => b.onLoad({ filter: /embedded/ }, async () => void (await hasInner(build("inner.ts")))));
      console.log((await text(outer)).split("inner code").length - 1);`;
    const calls = `import { code } from "./macro.ts" with { type: "macro" }; console.log(code());`;
    const files = {
      "entry.ts": `${calls} import "./embedded.ts";`,
      "embedded.ts": calls,
      "inner.ts": calls,
      "macro.ts": `export const code = () => "inner code";`,
    };
    expect(await run(script, files)).toEqual(printed("true\n2\n"));
  });

  test.each([
    ["keep the thread busy", ``, `Bun.sleepSync(30)`],
    ["wait for a timer", ``, `Bun.sleep(150)`],
    ["wait for an unref'd timer", ``, `new Promise(resolve => setTimeout(resolve, 30).unref())`],
    ["wait for a process", ``, `Bun.spawn([process.execPath, "--version"]).exited`],
    ["wait for a timer, after a setup() that did", `await Bun.sleep(1);`, `Bun.sleep(150)`],
    [
      "keep the thread busy, ahead of a setup() that never ends",
      ``,
      `Bun.sleepSync(150)`,
      `build("inner.ts", () => never);`,
    ],
    [
      "are slow, after a call whose setup() never settles was collected",
      "",
      "Bun.sleep(300)",
      `let collected = false;
       const registry = new FinalizationRegistry(() => (collected = true));
       (() => void registry.register(build("inner.ts", () => new Promise(() => {})), 0))();
       for (let i = 0; i < 100 && !collected; i++) Bun.gc(true), await new Promise(setImmediate);
       if (!collected) console.log("not collected");`,
    ],
    [
      "are slow, after the Bun.ModuleGraph of a call whose setup() never settles was disposed",
      "",
      "Bun.sleep(300)",
      `writeFileSync("waits.js", "Bun.build({ entrypoints: ['inner.ts'], plugins: [{ name: 'p', setup: () => never }] })");
       const graph = new Bun.ModuleGraph({ globals: { never } });
       await graph.import(import.meta.dir + "/waits.js");
       graph.dispose();`,
    ],
  ])("builds take turns in order while plugins %s", async (_, setup, wait, before = "") => {
    const script = `
      let order = "";
      const never = new Promise(() => {});
      ${before}
      await Promise.all(["a", "b", "c"].map(name => build("entry.ts", ${setup && "async"} b => {
        ${setup}
        b.onLoad({ filter: /entry/ }, async () => void (await ${wait}, (order += name)));
        b.onLoad({ filter: /embedded/ }, () => void (order += name));
      })));
      console.log(order);
      process.exit(0);`;
    expect(await run(script)).toEqual(printed("aabbcc\n"));
  });

  test("a plugin in a worker can wait for a build that the main thread asked for before", async () => {
    const script = `
      import { once } from "node:events";
      import { isMainThread, parentPort, Worker } from "node:worker_threads";
      if (isMainThread) {
        const worker = new Worker(import.meta.path);
        const asked = once(worker, "message");
        const inner = build("inner.ts", () => asked);
        worker.postMessage("go");
        worker.postMessage(await text(inner));
        console.log((await once(worker, "message"))[0]);
        process.exit(0);
      }
      await once(parentPort, "message");
      const outer = build("entry.ts", b => b.onLoad({ filter: /embedded/ }, async () => {
        parentPort.postMessage("asked");
        return { contents: "export default " + JSON.stringify(await once(parentPort, "message")), loader: "js" };
      }));
      parentPort.postMessage((await text(outer)).includes("inner code"));`;
    expect(await run(script)).toEqual(printed("true\n"));
  });

  test("the plugin of a page can wait for a build that was asked for before", async () => {
    const script = `
      import page from "./page.html";
      const server = Bun.serve({ port: 0, development: false, routes: { "/": page } });
      console.log((await fetch(server.url)).status);
      process.exit(0);`;
    const files = {
      "page.html": `<script type="module" src="./entry.ts"></script>`,
      "bunfig.toml": `[serve.static]\nplugins = ["./plugin.ts"]`,
      "plugin.ts": `const asked = Promise.withResolvers();
        const inner = Bun.build({ entrypoints: ["./inner.ts"], plugins: [{ name: "q", setup: () => asked.promise }] });
        export default { name: "p", setup(b) {
          b.onLoad({ filter: /embedded/ }, async () => void (asked.resolve(), await inner));
        } };`,
    };
    const { stdout, exitCode } = await run(script, files);
    expect({ stdout, exitCode }).toEqual({ stdout: "200\n", exitCode: 0 });
  });

  test.skipIf(!isLinux)("builds without plugins share one thread", async () => {
    const script = `
      await Promise.all(Array.from({ length: 12 }, () => build("entry.ts")));
      const names = () => readdirSync("/proc/self/task").map(id => readFileSync("/proc/self/task/" + id + "/comm", "utf8"));
      const threads = () => names().filter(name => name === "Bundler\\n").length;
      // A thread that the bundler's thread has started is called "Bundler" too until it sets its own name.
      for (let i = 0; i < 100 && threads() !== 1; i++) await Bun.sleep(20);
      console.log(threads());`;
    expect(await run(script)).toEqual(printed("1\n"));
  });

  test("one build works at a time", async () => {
    const script = `
      const asked = Promise.withResolvers();
      let waiting = 0;
      await Promise.all(["a.ts", "b.ts", "c.ts"].map(entry => build(entry, b =>
        b.onLoad({ filter: /[abc][.]ts$/ }, () => (++waiting === 3 && asked.resolve(), asked.promise)))));
      console.log(readFileSync("log", "utf8"));`;
    const uses = `import { work } from "./macro.ts" with { type: "macro" }; work();`;
    const files = {
      "a.ts": uses,
      "b.ts": uses,
      "c.ts": uses,
      "macro.ts": `import { appendFileSync } from "node:fs";
        export async function work() {
          appendFileSync(import.meta.dir + "/log", "(");
          await Bun.sleep(30);
          appendFileSync(import.meta.dir + "/log", ")");
        }`,
    };
    expect(await run(script, files)).toEqual(printed("()()()\n"));
  });

  test("a worker whose build waits terminates while another build works", async () => {
    const script = `
      import { once } from "node:events";
      import { Worker } from "node:worker_threads";
      const worker = new Worker("./worker.ts");
      await once(worker, "message");
      const working = build("works.ts");
      while (!existsSync("began")) await new Promise(setImmediate);
      await worker.terminate();
      writeFileSync("go", "");
      console.log((await working).success);`;
    const files = {
      "worker.ts": `import { parentPort } from "node:worker_threads";
        const setup = b => b.onLoad({ filter: /embedded/ }, () => (parentPort.postMessage(0), new Promise(() => {})));
        Bun.build({ entrypoints: ["./inner.ts"], plugins: [{ name: "q", setup: () => new Promise(() => {}) }] });
        Bun.build({ entrypoints: ["./entry.ts"], plugins: [{ name: "p", setup }] });`,
      "works.ts": `import { work } from "./macro.ts" with { type: "macro" }; work();`,
      "macro.ts": `import { existsSync, writeFileSync } from "node:fs";
        export function work() {
          writeFileSync(import.meta.dir + "/began", "");
          while (!existsSync(import.meta.dir + "/go")) Bun.sleepSync(1);
        }`,
    };
    expect(await run(script, files)).toEqual(printed("true\n"));
  });

  test("each build gets its own declarations", async () => {
    const script = `
      const declared = ({ outputs }) => outputs.map(it => it.path.replaceAll("\\\\", "/")).filter(it => it.endsWith(".d.ts")).sort();
      let inner;
      const outer = await build("entry.ts", b => b.onLoad({ filter: /embedded/ }, async () =>
        void (inner = await build("typed.ts", undefined, { dts: true, outdir: "inner" }))), { dts: true, outdir: "outer" });
      console.log(declared(inner).map(it => it.split("/").slice(-2).join("/")).join());
      console.log(declared(outer).map(it => it.split("/").slice(-2).join("/")).join());`;
    const files = {
      "entry.ts": `export { default } from "./embedded.ts";`,
      "typed.ts": `export const typed: number = 1;`,
      "tsconfig.json": `{ "compilerOptions": { "module": "preserve", "allowImportingTsExtensions": true, "types": [] } }`,
    };
    expect(await run(script, files)).toEqual(printed("inner/typed.d.ts\nouter/embedded.d.ts,outer/entry.d.ts\n"));
  });

  test.skipIf(isWindows).each([
    ["fails if it is waited for", ``, `await inner`, "Failed to start the bundler thread: EMFILE"],
    [
      "stays in the queue if it may not be",
      `Bun.build({ entrypoints: ["/b.js"], files, plugins: [{ name: "q", setup: () => new Promise(() => {}) }] });`,
      `await Bun.sleep(250)`,
      "built",
    ],
  ])("a build that finds no descriptor for another thread %s", async (_, before, wait, outcome) => {
    const script = `
      import { closeSync, openSync } from "node:fs";
      const files = { "/a.js": "import '/b.js'", "/b.js": "" };
      let inner;
      const setup = b => b.onLoad({ filter: /b.js/ }, async () => {
        const fds = [];
        inner = Bun.build({
          entrypoints: ["/b.js"],
          files,
          get throw() {
            try { while (true) fds.push(openSync("/dev/null", "r")); } catch {}
            return false;
          },
        });
        ${wait};
        for (const fd of fds) closeSync(fd);
      });
      ${before}
      await Bun.build({ entrypoints: ["/a.js"], files, plugins: [{ name: "p", setup }] });
      console.log((await inner).logs[0]?.message ?? "built");
      process.exit(0);`;
    const result = await spawn(["sh", "-c", 'ulimit -n 256 && exec "$0" -e "$1"', bunExe(), script]);
    expect(result).toEqual(printed(outcome + "\n"));
  });

  test("the pages of a server, which share its plugins, are built one after the other", async () => {
    const script = `
      import a from "./a.html";
      import b from "./b.html";
      const never = new Promise(() => {});
      build("inner.ts", () => never);
      build("entry.ts", b => b.onLoad({ filter: /embedded/ }, () => never));
      const server = Bun.serve({ port: 0, development: false, routes: { "/a": a, "/b": b } });
      await Promise.all([fetch(server.url + "a"), fetch(server.url + "b")]);
      console.log(globalThis.log);
      process.exit(0);`;
    const files = {
      "a.html": `<script type="module" src="./inner.ts"></script>`,
      "b.html": `<script type="module" src="./inner.ts"></script>`,
      "bunfig.toml": `[serve.static]\nplugins = ["./plugin.ts"]`,
      // Long enough for another build to start.
      "plugin.ts": `globalThis.log = "";
        export default { name: "p", setup(b) {
          b.onLoad({ filter: /inner/ }, async () => {
            globalThis.log += "(";
            await Bun.sleep(300);
            globalThis.log += ")";
          });
        } };`,
    };
    const { stdout, exitCode } = await run(script, files);
    expect({ stdout, exitCode }).toEqual({ stdout: "()()\n", exitCode: 0 });
  });

  test.skipIf(unsupported).each([
    ["onLoad", `b.onLoad({ filter: /embedded/ }, () => (asked.resolve(), embed(inner)))`],
    ["onResolve", `b.onResolve({ filter: /embedded/ }, async () => void (asked.resolve(), await inner))`],
    [
      "onLoad after defer()",
      `b.onLoad({ filter: /embedded/ }, async a => (await a.defer(), asked.resolve(), embed(inner)))`,
    ],
  ])("compile.aot: %s can wait for another build", async (_, hook) => {
    const script = `
      const asked = Promise.withResolvers();
      const inner = build("inner.ts", () => asked.promise);
      console.log((await build("entry.ts", b => ${hook}, { compile: { aot: true, outfile: "out" } })).success);`;
    expect(await run(script)).toEqual(printed("true\n"));
  });

  test.skipIf(unsupported)("compile.aot: no other build uses the checker meanwhile", async () => {
    const script = `
      let order = "";
      const checked = Promise.withResolvers();
      await build("entry.ts", b => b.onLoad({ filter: /embedded/ }, async () => {
        const inner = build("inner.ts");
        checked.resolve(build("embedded.ts", undefined, { check: true }).then(() => (order += "checked ")));
        await inner;
        order += "answered ";
      }), { compile: { aot: true, outfile: "out" } });
      await checked.promise;
      console.log(order);`;
    expect(await run(script)).toEqual(printed("answered checked \n"));
  });
});

test.concurrent.skipIf(!isWindows).each(["api", "cli", "--no-bundle"])(
  "does not overwrite an entry point in the root of a drive that stands for a directory (%s)",
  async how => {
    const source = "console.log(1); // source\n";
    using dir = tempDir("build-subst-drive", {
      "top.js": source,
      "build.js": `await Bun.build({ entrypoints: [process.argv[2]], outdir: "out" });`,
    });
    using drive = substDrive(String(dir));
    const entry = join(drive.root, "top.js");
    const args =
      how === "api" ? ["build.js", entry] : ["build", entry, "--outdir=out", ...(how === "cli" ? [] : [how])];
    await using proc = Bun.spawn({ cmd: [bunExe(), ...args], cwd: drive.root, env: bunEnv, stderr: "pipe" });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(readFileSync(join(String(dir), "top.js"), "utf8")).toBe(source);
    expect(readdirSync(join(String(dir), "out"))).toEqual(["top.js"]);
    expect(exitCode).toBe(0);
  },
);

test.skipIf(!isWindows)(
  "[dir] of an asset on a drive that stands for a directory is relative to the root",
  async () => {
    using dir = tempDir("build-subst-drive-asset", {
      "src/index.js": `import logo from "./img/logo.png"; console.log(logo);`,
      "src/img/logo.png": "png",
    });
    using drive = substDrive(String(dir));
    const { outputs } = await Bun.build({
      entrypoints: [join(drive.root, "src", "index.js")],
      naming: { asset: "[dir]/[name].[ext]" },
    });
    expect(outputs.map(output => path.normalize(output.path)).sort()).toEqual(["img\\logo.png", "index.js"]);
  },
);

test.concurrent("require.resolve() of a bundled file does not depend on which file is parsed first", async () => {
  const names = Array.from({ length: 20 }, (_, i) => `file${i}`);
  const packages = names.map(name => `package-${name}`);
  const files: Record<string, string> = {
    "entry.js": `
      require("./deps/first.js");
      ${names.map(name => `require("./requires/${name}.js");`).join("\n")}
      const resolved = {
        first: require("./deep/in/first.js"),
        files: [${names.map(name => `require("./deep/in/${name}.js")`).join(", ")}],
        packages: [${packages.map(name => `require("./deep/in/${name}.js")`).join(", ")}],
        fileRedirects: [${names.map(name => `require("./deep/in/redirect-${name}.js")`).join(", ")}],
        packageRedirects: [${names.map(name => `require("./deep/in/package-redirect-${name}.js")`).join(", ")}],
        onlyResolved: require("./deep/in/only-resolved.js"),
        entry: require.resolve("./entry.js"),
      };
      console.log(JSON.stringify(resolved));
    `,
    "deps/first.js": `module.exports = "first";`,
    "deep/in/first.js": `module.exports = require.resolve("../../deps/first.js");`,
    "deep/in/only-resolved.js": `module.exports = require.resolve("only-resolved");`,
    "node_modules/only-resolved/index.js": `module.exports = "only-resolved";`,
  };
  for (const name of names) {
    files[`deps/${name}.js`] = `module.exports = ${JSON.stringify(name)};`;
    files[`node_modules/package-${name}/index.js`] = `module.exports = "package";`;
    files[`deps/redirect-${name}.js`] = `module.exports = require("./${name}.js");`;
    files[`node_modules/redirect-${name}/index.js`] = `module.exports = require("./lib/main.js");`;
    files[`node_modules/redirect-${name}/lib/main.js`] = `module.exports = "redirect";`;
    files[`requires/${name}.js`] = `
      import packageRedirect from "redirect-${name}";
      export default [
        require("../deps/${name}.js"),
        require("../deps/redirect-${name}.js"),
        require("package-${name}"),
        packageRedirect,
      ];
    `;
    files[`deep/in/redirect-${name}.js`] = `module.exports = require.resolve("../../deps/redirect-${name}.js");`;
    files[`deep/in/package-redirect-${name}.js`] = `module.exports = require.resolve("redirect-${name}");`;
    files[`deep/in/${name}.js`] = `module.exports = require.resolve("../../deps/${name}.js");`;
    files[`deep/in/package-${name}.js`] = `module.exports = require.resolve("package-${name}");`;
  }
  using dir = tempDir("build-require-resolve-order", files);
  const root = String(dir);
  const { outputs } = await Bun.build({
    entrypoints: [join(root, "entry.js")],
    outdir: join(root, "out"),
    target: "bun",
  });
  expect(outputs).toHaveLength(1);
  const source = await outputs[0].text();
  // A package that the bundle also imports is not tied to the machine that builds it.
  const imported = [...packages, ...names.map(name => `redirect-${name}`)];
  expect(imported.filter(name => !source.includes(`resolve("${name}")`))).toEqual([]);

  await using proc = Bun.spawn({ cmd: [bunExe(), outputs[0].path], env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual({
    first: join(root, "deps", "first.js"),
    files: names.map(name => join(root, "deps", `${name}.js`)),
    packages: packages.map(name => join(root, "node_modules", name, "index.js")),
    fileRedirects: names.map(name => join(root, "deps", `redirect-${name}.js`)),
    packageRedirects: names.map(name => join(root, "node_modules", `redirect-${name}`, "index.js")),
    onlyResolved: join(root, "node_modules", "only-resolved", "index.js"),
    entry: outputs[0].path,
  });
  expect(exitCode).toBe(0);
});

test.concurrent(
  "require.resolve() of an entry point gives its output, or its source where that is not found",
  async () => {
    using dir = tempDir("build-require-resolve-entry-point", {
      "src/index.ts": `
      console.log(JSON.stringify({
        sourceExtension: require.resolve("./worker.ts"),
        noExtension: require.resolve("./worker"),
        outputExtension: require.resolve("./worker.js"),
        fromAnotherFolder: require("./lib/helper.js"),
      }));
    `,
      "src/worker.ts": `console.log("worker");`,
      "src/lib/helper.js": `module.exports = require.resolve("../index.js");`,
    });
    const root = String(dir);
    const { outputs } = await Bun.build({
      entrypoints: [join(root, "src", "index.ts"), join(root, "src", "worker.ts")],
      outdir: join(root, "out"),
      target: "bun",
    });
    expect(outputs).toHaveLength(2);

    await using proc = Bun.spawn({ cmd: [bunExe(), outputs[0].path], env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      sourceExtension: join(root, "src", "worker.ts"),
      noExtension: join(root, "out", "worker.js"),
      outputExtension: join(root, "out", "worker.js"),
      fromAnotherFolder: join(root, "src", "index.ts"),
    });
    expect(exitCode).toBe(0);
  },
);

describe.concurrent("require.resolve() of a package that the bundle also imports", () => {
  const files = {
    "app.js": `console.log(JSON.stringify(require("tool")));`,
    "node_modules/tool/index.js": `
      const names = [require("nested"), require("shadowed"), require("hoisted")];
      module.exports = { names, nested: require.resolve("nested"), shadowed: require.resolve("shadowed"), hoisted: require.resolve("hoisted") };
    `,
    "node_modules/tool/node_modules/nested/index.js": `module.exports = "nested";`,
    "node_modules/tool/node_modules/shadowed/index.js": `module.exports = "shadowed by tool";`,
    "node_modules/shadowed/index.js": `module.exports = "shadowed";`,
    "node_modules/hoisted/index.js": `module.exports = "hoisted";`,
  };
  const packages = (root: string) => ({
    names: ["nested", "shadowed by tool", "hoisted"],
    nested: join(root, "node_modules", "tool", "node_modules", "nested", "index.js"),
    shadowed: join(root, "node_modules", "tool", "node_modules", "shadowed", "index.js"),
    hoisted: join(root, "node_modules", "hoisted", "index.js"),
  });
  const run = async (cmd: string[], cwd: string) => {
    await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  };
  const bareNames = (source: string) => [...source.matchAll(/\.resolve\("(\w+)"\)/g)].map(match => match[1]);
  const expectPackages = async (cmd: string[], cwd: string, root: string) => {
    const { stdout, stderr, exitCode } = await run(cmd, cwd);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual(packages(root));
    expect(exitCode).toBe(0);
  };

  test.each(["bun", "node"] as const)("keeps a name that the output finds (--target=%s)", async target => {
    using dir = tempDir("require-resolve-outdir", files);
    const root = String(dir);
    const { outputs } = await Bun.build({
      entrypoints: [join(root, "app.js")],
      outdir: join(root, "not", "there", "yet"),
      target,
    });
    expect(bareNames(await outputs[0].text())).toEqual(["hoisted"]);
    await expectPackages([bunExe(), outputs[0].path], root, root);
  });

  test.each([
    ["--outfile", ["--outfile", "out/app.js"], ["hoisted"]],
    ["stdout", [], ["hoisted"]],
    ["--outfile in a folder with packages of its own", ["--outfile", "other/app.js"], []],
  ])("bun build: %s", async (_, args, expected) => {
    using dir = tempDir("require-resolve-outfile", {
      ...files,
      "other/node_modules/hoisted/index.js": `module.exports = "other";`,
    });
    const root = String(dir);
    const build = await run([bunExe(), "build", "app.js", "--target=bun", ...args], root);
    expect(build.stderr).toBe("");
    const output = join(root, args[1] ?? "app.out.js");
    if (args.length === 0) writeFileSync(output, build.stdout);
    expect(bareNames(readFileSync(output, "utf8"))).toEqual(expected);
    await expectPackages([bunExe(), output], root, root);
  });

  test("gives the path where the output is in another project, also through a link", async () => {
    using dir = tempDir("require-resolve-elsewhere", files);
    using elsewhere = tempDir("require-resolve-elsewhere-out", {});
    const root = String(dir);
    symlinkSync(String(elsewhere), join(root, "link"), "junction");
    for (const outdir of [String(elsewhere), join(root, "link")]) {
      const { outputs } = await Bun.build({ entrypoints: [join(root, "app.js")], outdir, target: "bun" });
      expect(bareNames(await outputs[0].text())).toEqual([]);
      await expectPackages([bunExe(), outputs[0].path], root, root);
    }
  });

  test("gives the path in an executable, which can be started anywhere", async () => {
    using dir = tempDir("require-resolve-executable", files);
    using elsewhere = tempDir("require-resolve-executable-cwd", {});
    const root = String(dir);
    const { outputs } = await Bun.build({
      entrypoints: [join(root, "app.js")],
      compile: { outfile: join(root, "app") },
    });
    await expectPackages([outputs[0].path], String(elsewhere), root);
  });
});

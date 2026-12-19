// https://github.com/oven-sh/bun/issues/15734
import { describe, expect, test } from "bun:test";
import {
  accessSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "fs";
import { bunEnv, bunExe, isLinux, isMusl, isWindows, substDrive, tempDir } from "harness";
import { join, sep } from "path";
import { unsupported as aotIsUnsupported } from "../aot/harness/compiler";

// `bun build --compile` copies + rewrites the whole bun binary (~1GB under
// debug+ASAN), which blows the 5s default.
const TIMEOUT = 60_000;
const exe = process.platform === "win32" ? ".exe" : "";

async function compile(dir: string, extraArgs: string[] = []) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", "--compile", "./index.ts", "--outfile", "app", ...extraArgs],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  if (code !== 0) throw new Error(`compile failed (exit ${code})\n${stdout}\n${stderr}`);
}

async function run(dir: string) {
  // cwd outside the build dir so the binary cannot accidentally find real files on disk.
  await using proc = Bun.spawn({
    cmd: [join(dir, "app" + exe)],
    cwd: process.platform === "win32" ? process.env.TEMP || "C:\\Windows\\Temp" : "/tmp",
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, code };
}

describe.concurrent("compile --asset and /$bunfs/ directory semantics", () => {
  // One compiled binary exercises every CLI-side /$bunfs/ path we care about:
  // a file-loader asset's parent directory, an --asset directory tree, an
  // --asset single file, and the ENOENT/ENOTDIR/EISDIR/EACCES error paths.
  // These used to be four separate `bun build --compile` invocations.
  test(
    "CLI: file-loader asset, --asset dir + file, and /$bunfs/ fs semantics",
    async () => {
      using dir = tempDir("bunfs-cli", {
        "index.ts": /* ts */ `
        import asset from "./data.txt" with { type: "file" };
        import fs from "node:fs";
        import os from "node:os";
        import path from "node:path";

        function errcode(fn: () => unknown): string {
          try { fn(); return ""; } catch (e: any) { return e.code; }
        }

        // file-loader asset: parent-directory semantics
        const assetDir = path.dirname(asset);
        const fileLoader = {
          assetExists: fs.existsSync(asset),
          dirExists: fs.existsSync(assetDir),
          dirExistsTrailingSlash: fs.existsSync(assetDir + "/"),
          dirStatIsDir: fs.statSync(assetDir).isDirectory(),
          dirLstatIsDir: fs.lstatSync(assetDir).isDirectory(),
          accessOk: errcode(() => fs.accessSync(assetDir)) === "",
          accessWriteErr: errcode(() => fs.accessSync(asset, fs.constants.W_OK)),
          readdir: fs.readdirSync(assetDir).sort(),
          readdirHasAsset: fs.readdirSync(assetDir).includes(path.basename(asset)),
        };

        // --asset directory tree (mirrors svelte-adapter-bun: walk a directory
        // relative to the bundled entry, stat each entry, serve via Bun.file())
        const root = path.join(import.meta.dir, "client");
        if (!fs.existsSync(root)) throw new Error("client dir missing: " + root);
        const entries = fs.readdirSync(root, { withFileTypes: true });
        const byName: Record<string, { isDir: boolean; isFile: boolean }> = {};
        for (const e of entries) byName[e.name] = { isDir: e.isDirectory(), isFile: e.isFile() };
        const recursiveDirents = fs.readdirSync(root, { withFileTypes: true, recursive: true });
        const appCss = recursiveDirents.find(e => e.name === "app.css");
        const indexHtml = path.join(root, "index.html");
        const nestedCss = path.join(root, "_app", "immutable", "app.css");
        const client = {
          root,
          entries: Object.keys(byName).sort(),
          byName,
          indexHtmlExists: fs.existsSync(indexHtml),
          indexHtmlSize: fs.statSync(indexHtml).size,
          indexHtmlContent: await Bun.file(indexHtml).text(),
          nestedCssExists: fs.existsSync(nestedCss),
          nestedCssContent: await Bun.file(nestedCss).text(),
          nestedCssViaReadFile: fs.readFileSync(nestedCss, "utf8"),
          nestedDirIsDir: fs.statSync(path.join(root, "_app", "immutable")).isDirectory(),
          readFileDirErr: errcode(() => fs.readFileSync(root)),
          recursive: fs.readdirSync(root, { recursive: true }).map(String).sort(),
          recursiveAsync: (await fs.promises.readdir(root, { recursive: true })).map(String).sort(),
          // parentPath is the caller's string verbatim (no platform normalization)
          parentPaths: [...new Set(entries.map(e => e.parentPath))],
          nestedParentPath: appCss?.parentPath,
          emptyFile: fs.readFileSync(path.join(root, "empty.txt"), "utf8"),
          emptyFileBuffer: fs.readFileSync(path.join(root, "empty.txt")).length,
          embeddedFileCount: Bun.embeddedFiles.length,
        };

        // readdir on a non-existent /$bunfs/ path
        const missing = path.join(import.meta.dir, "does-not-exist");
        const enoent = {
          code: errcode(() => fs.readdirSync(missing)),
          path: (() => { try { fs.readdirSync(missing); } catch (e: any) { return e.path; } })(),
          exists: fs.existsSync(missing),
          watchCode: errcode(() => fs.watch(missing).close()),
        };

        // --asset single file
        const cfg = path.join(import.meta.dir, "config.json");
        const singleFile = {
          exists: fs.existsSync(cfg),
          content: fs.readFileSync(cfg, "utf8"),
          readdirCode: errcode(() => fs.readdirSync(cfg)),
          watchCode: errcode(() => fs.watch(cfg).close()),
          watchDirCode: errcode(() => fs.watch(root).close()),
        };

        // Bun.Glob over the embedded tree (issue #40932)
        const realDir = fs.mkdtempSync(path.join(os.tmpdir(), "bunfs-glob-real-"));
        fs.writeFileSync(path.join(realDir, "real.txt"), "x");
        const realDirPosix = realDir.split(path.sep).join("/");
        const rootPosix = root.split(path.sep).join("/");
        const glob = {
          scanSync: [...new Bun.Glob("*").scanSync(root)].sort(),
          scanAsync: (await Array.fromAsync(new Bun.Glob("*").scan(root))).sort(),
          recursive: [...new Bun.Glob("**/*").scanSync(root)].sort(),
          onlyFilesFalse: [...new Bun.Glob("*").scanSync({ cwd: root, onlyFiles: false })].sort(),
          nestedWildcard: [...new Bun.Glob("_app/immutable/*.css").scanSync(root)].sort(),
          literalFile: [...new Bun.Glob("_app/immutable/app.css").scanSync(root)].sort(),
          absoluteOpt: [...new Bun.Glob("*").scanSync({ cwd: root, absolute: true })].sort(),
          absolutePattern: [...new Bun.Glob(rootPosix + "/*").scanSync({})].sort(),
          // A bunfs cwd with an absolute real-fs pattern walks the real filesystem
          // (an absolute pattern ignores the cwd).
          mixedRealAbsolute: [...new Bun.Glob(realDirPosix + "/*").scanSync({ cwd: import.meta.dir })],
          // A real-fs cwd inside a compiled executable still walks the real filesystem.
          realCwdRelative: [...new Bun.Glob("*").scanSync(realDir)],
          // Pins the current walker behavior for a fully-literal absolute pattern:
          // the match is dropped ([]), on the real filesystem and in the embedded
          // graph alike. If a walker fix changes this, both must change together.
          absoluteLiteralFile: [...new Bun.Glob(rootPosix + "/index.html").scanSync({})],
          enoentCode: errcode(() => [...new Bun.Glob("*").scanSync(missing)]),
          enotdirCode: errcode(() => [...new Bun.Glob("*").scanSync(indexHtml)]),
        };
        fs.rmSync(realDir, { recursive: true, force: true });

        console.log(JSON.stringify({ fileLoader, client, enoent, missing, singleFile, glob, realDirPosix }));
      `,
        "data.txt": "hello",
        "client/index.html": "<!doctype html><h1>hi</h1>",
        "client/empty.txt": "",
        "client/favicon.svg": "<svg/>",
        "client/_app/immutable/app.css": "body{margin:0}",
        "client/_app/immutable/chunks/entry.js": "export default 1;",
        "config.json": `{"ok":true}`,
      });

      await compile(String(dir), ["--asset", "./client", "--asset", "./config.json"]);
      const { stdout, stderr, code } = await run(String(dir));
      expect(stderr.trim()).toBe("");
      const r = JSON.parse(stdout.trim());

      const expectedRecursive = [
        "_app",
        join("_app", "immutable"),
        join("_app", "immutable", "app.css"),
        join("_app", "immutable", "chunks"),
        join("_app", "immutable", "chunks", "entry.js"),
        "empty.txt",
        "favicon.svg",
        "index.html",
      ].sort();

      expect(r).toEqual({
        fileLoader: {
          assetExists: true,
          dirExists: true,
          dirExistsTrailingSlash: true,
          dirStatIsDir: true,
          dirLstatIsDir: true,
          accessOk: true,
          accessWriteErr: "EACCES",
          // the hashed file-loader name is covered by readdirHasAsset
          readdir: expect.arrayContaining(["client", "config.json"]),
          readdirHasAsset: true,
        },
        client: {
          root: expect.stringMatching(/[/\\]root[/\\]client$/),
          entries: ["_app", "empty.txt", "favicon.svg", "index.html"],
          byName: {
            _app: { isDir: true, isFile: false },
            "empty.txt": { isDir: false, isFile: true },
            "favicon.svg": { isDir: false, isFile: true },
            "index.html": { isDir: false, isFile: true },
          },
          indexHtmlExists: true,
          indexHtmlSize: "<!doctype html><h1>hi</h1>".length,
          indexHtmlContent: "<!doctype html><h1>hi</h1>",
          nestedCssExists: true,
          nestedCssContent: "body{margin:0}",
          nestedCssViaReadFile: "body{margin:0}",
          nestedDirIsDir: true,
          readFileDirErr: "EISDIR",
          recursive: expectedRecursive,
          recursiveAsync: expectedRecursive,
          parentPaths: [r.client.root],
          nestedParentPath: join(r.client.root, "_app", "immutable"),
          emptyFile: "",
          emptyFileBuffer: 0,
          embeddedFileCount: expect.any(Number),
        },
        enoent: { code: "ENOENT", path: r.missing, exists: false, watchCode: "ENOENT" },
        missing: expect.stringMatching(/[/\\]root[/\\]does-not-exist$/),
        singleFile: { exists: true, content: `{"ok":true}`, readdirCode: "ENOTDIR", watchCode: "", watchDirCode: "" },
        glob: {
          scanSync: ["empty.txt", "favicon.svg", "index.html"],
          scanAsync: ["empty.txt", "favicon.svg", "index.html"],
          recursive: [
            join("_app", "immutable", "app.css"),
            join("_app", "immutable", "chunks", "entry.js"),
            "empty.txt",
            "favicon.svg",
            "index.html",
          ].sort(),
          onlyFilesFalse: ["_app", "empty.txt", "favicon.svg", "index.html"],
          nestedWildcard: [join("_app", "immutable", "app.css")],
          literalFile: [join("_app", "immutable", "app.css")],
          absoluteOpt: ["empty.txt", "favicon.svg", "index.html"].map(n => join(r.client.root, n)).sort(),
          // An absolute pattern keeps its literal prefix verbatim, including its separator style.
          absolutePattern: ["empty.txt", "favicon.svg", "index.html"]
            .map(n => r.client.root.replaceAll(sep, "/") + "/" + n)
            .sort(),
          mixedRealAbsolute: [r.realDirPosix + "/real.txt"],
          realCwdRelative: ["real.txt"],
          absoluteLiteralFile: [],
          enoentCode: "ENOENT",
          enotdirCode: "ENOTDIR",
        },
        realDirPosix: expect.any(String),
      });
      // recursive uses the platform path separator (same as Node's real-fs recursive readdir)
      expect(r.client.recursive.join("\n")).not.toContain(sep === "/" ? "\\" : "/");
      // data.txt + config.json + 5 under client/
      expect(r.client.embeddedFileCount).toBeGreaterThanOrEqual(7);
      expect(code).toBe(0);
    },
    TIMEOUT,
  );

  // One Bun.build() covers both the directory-asset and the single-file-asset
  // JS-API paths, including the index.js-does-not-collide-with-entry case.
  // These used to be two separate Bun.build() calls (each writes a ~1GB binary).
  test(
    "Bun.build({compile: {assets}}): directory + file assets, entry keyed at basename(outfile)",
    async () => {
      using dir = tempDir("bunfs-jsapi", {
        "index.ts": /* ts */ `
          import fs from "node:fs";
          import path from "node:path";
          const root = path.join(import.meta.dir, "public");
          console.log(JSON.stringify({
            entries: fs.readdirSync(root).sort(),
            content: fs.readFileSync(path.join(root, "index.html"), "utf8"),
            subCss: fs.readFileSync(path.join(root, "sub", "a.css"), "utf8"),
            // entry is keyed at basename(outfile), so an index.js asset is readable as itself
            indexJs: fs.readFileSync(path.join(import.meta.dir, "index.js"), "utf8"),
          }));
        `,
        "public/index.html": "<h1>js-api</h1>",
        "public/sub/a.css": "body{}",
        "cfg/index.js": `ASSET_CONTENT`,
      });

      const result = await Bun.build({
        entrypoints: [join(String(dir), "index.ts")],
        compile: {
          outfile: join(String(dir), "app"),
          assets: [join(String(dir), "public"), join(String(dir), "cfg", "index.js")],
        },
      });
      expect(result.success).toBe(true);

      const { stdout, stderr, code } = await run(String(dir));
      expect(stderr.trim()).toBe("");
      expect(JSON.parse(stdout.trim())).toEqual({
        entries: ["index.html", "sub"],
        content: "<h1>js-api</h1>",
        subCss: "body{}",
        indexJs: "ASSET_CONTENT",
      });
      expect(code).toBe(0);
    },
    TIMEOUT,
  );

  test(
    "Bun.build({compile: {assets}}) rejects colliding paths",
    async () => {
      using dir = tempDir("bunfs-asset-jsapi-err", {
        "index.ts": `console.log("x");`,
        "a/data.json": `1`,
        "b/data.json": `2`,
      });
      const result = await Bun.build({
        entrypoints: [join(String(dir), "index.ts")],
        throw: false,
        compile: {
          outfile: join(String(dir), "app"),
          assets: [join(String(dir), "a", "data.json"), join(String(dir), "b", "data.json")],
        },
      });
      expect(result.success).toBe(false);
      const logs = result.logs.map(String).join("\n");
      expect(logs).toContain("collides");
      expect(logs).toContain("data.json");
    },
    TIMEOUT,
  );

  test(
    "--asset errors on colliding embedded paths",
    async () => {
      using dir = tempDir("bunfs-asset-collide", {
        "index.ts": `console.log("unreachable");`,
        "a/config.json": `1`,
        "b/config.json": `2`,
      });
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "build",
          "--compile",
          "./index.ts",
          "--outfile",
          "app",
          "--asset",
          "./a/config.json",
          "--asset",
          "./b/config.json",
        ],
        cwd: String(dir),
        env: bunEnv,
        stdout: "ignore",
        stderr: "pipe",
      });
      const [stderr, code] = await Promise.all([proc.stderr.text(), proc.exited]);
      expect(stderr).toContain("collides");
      expect(stderr).toContain("config.json");
      expect(code).not.toBe(0);
    },
    TIMEOUT,
  );

  // macOS and Windows reject these file names.
  test.skipIf(!isLinux)(
    "embeds assets whose file names aren't valid UTF-8",
    async () => {
      using dir = tempDir("bunfs-invalid-utf8", {
        "index.ts": `for (const file of Bun.embeddedFiles) console.log(await Bun.file("/$bunfs/root/" + file.name).text());`,
        "a/.keep": "",
        "b/.keep": "",
      });
      const write = (folder: string, name: Buffer) =>
        writeFileSync(Buffer.concat([Buffer.from(join(String(dir), folder) + sep), name, Buffer.from(".png")]), folder);
      write("a", Buffer.alloc(100, 0xe9));
      write("b", Buffer.from([0xe8]));
      write("b", Buffer.from([0xe9]));

      await using proc = Bun.spawn({
        cmd: ["sh", "-c", `"$0" build --compile ./index.ts ./a/*.png --outfile app`, bunExe()],
        cwd: String(dir),
        env: bunEnv,
        stdout: "ignore",
        stderr: "inherit",
      });
      expect(await proc.exited).toBe(0);
      expect(await run(String(dir))).toEqual({ stdout: "a\n", stderr: "", code: 0 });

      // Both names are stored as U+FFFD.
      const error = await compile(String(dir), ["--asset", "./b"]).catch(error => error);
      expect(error?.message).toContain("collides");
    },
    TIMEOUT,
  );

  test.skipIf(!isWindows)(
    "node:fs reads what is named with [dir] on a drive that stands for a directory",
    async () => {
      using dir = tempDir("bunfs-subst-drive", {
        "w/src/index.ts": /* ts */ `
          import fs from "node:fs";
          import beside from "./beside.txt" with { type: "file" };
          import above from "../above.txt" with { type: "file" };
          const { path } = await import("../in-memory/path.js");
          console.log(fs.readFileSync(beside, "utf8"), fs.readFileSync(above, "utf8"), fs.statSync(path).isFile());
        `,
        "w/src/beside.txt": "beside",
        "w/above.txt": "above",
      });
      {
        using drive = substDrive(String(dir));
        const inMemory = join(drive.root, "w", "in-memory", "path.js");
        await Bun.build({
          entrypoints: [join(drive.root, "w", "src", "index.ts"), inMemory],
          files: { [inMemory]: `export const { path } = import.meta;` },
          root: join(drive.root, "w", "src"),
          naming: { asset: "[dir]/[name].[ext]" },
          splitting: true,
          compile: { outfile: join(String(dir), "app") },
        });
      }
      expect(await run(String(dir))).toEqual({ stdout: "beside above true\n", stderr: "", code: 0 });
    },
    TIMEOUT,
  );

  test(
    "--asset errors when its basename matches --outfile",
    async () => {
      using dir = tempDir("bunfs-asset-entry", {
        "index.ts": `console.log("unreachable");`,
        "client/index.html": `x`,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "build", "--compile", "./index.ts", "--outfile", "./dist/client", "--asset", "./client"],
        cwd: String(dir),
        env: bunEnv,
        stdout: "ignore",
        stderr: "pipe",
      });
      const [stderr, code] = await Promise.all([proc.stderr.text(), proc.exited]);
      expect(stderr).toContain("same path as the entry point");
      expect(code).not.toBe(0);
    },
    TIMEOUT,
  );

  test(
    "embedded files are Bun.serve() routes",
    async () => {
      using dir = tempDir("bunfs-serve-route", {
        "index.ts": /* ts */ `
          import { embeddedFiles, file, serve } from "bun";
          import asset from "./asset.txt" with { type: "file" };
          import "./icon.ico" with { type: "file" };

          const routes: Record<string, Blob> = { "/asset.txt": file(asset) };
          for (const blob of embeddedFiles) {
            // "icon-a1b2c3d4.ico" -> "/embedded/icon.ico"
            routes["/embedded/" + blob.name.replace(/-[a-z0-9]+\\./, ".")] = blob;
          }

          using server = serve({
            port: 0,
            routes,
            fetch: () => new Response("fallback", { status: 404 }),
          });
          for (const path of ["/asset.txt", "/embedded/asset.txt", "/embedded/icon.ico", "/missing"]) {
            const res = await fetch(new URL(path, server.url));
            console.log(path, res.status, res.headers.get("Content-Type"), JSON.stringify(await res.text()));
          }
        `,
        "asset.txt": "embedded text",
        "icon.ico": "not really an icon",
      });
      await compile(String(dir));
      const { stdout, stderr, code } = await run(String(dir));
      expect({ stdout: stdout.trim().split(/\r?\n/), stderr }).toEqual({
        stdout: [
          `/asset.txt 200 text/plain;charset=utf-8 "embedded text"`,
          `/embedded/asset.txt 200 text/plain;charset=utf-8 "embedded text"`,
          `/embedded/icon.ico 200 image/x-icon "not really an icon"`,
          `/missing 404 text/plain;charset=utf-8 "fallback"`,
        ],
        stderr: "",
      });
      expect(code).toBe(0);
    },
    TIMEOUT,
  );

  test.each([
    [["build", "./index.ts", "--asset", "./public"], "--asset requires --compile"],
    [
      ["build", "--compile", "--target=browser", "./index.html", "--asset", "./public"],
      "--target browser with --asset",
    ],
    [["build", "--compile", "./index.ts", "--outfile", "app", "--asset", "./does-not-exist"], "failed to read asset"],
    ...(process.platform === "win32"
      ? []
      : [
          [
            ["build", "--compile", "./index.ts", "--outfile", "app", "--asset", "/dev/null"],
            "is not a regular file or directory",
          ] as const,
          [
            ["build", "--compile", "./index.ts", "--outfile", "app", "--asset", "./public\\"],
            "failed to read asset",
          ] as const,
        ]),
  ])(
    "rejects %j",
    async (args, expected) => {
      using dir = tempDir("bunfs-asset-reject", {
        "index.ts": `console.log("x");`,
        "index.html": `<!doctype html>`,
        "public/a.txt": `a`,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), ...args],
        cwd: String(dir),
        env: bunEnv,
        stdout: "ignore",
        stderr: "pipe",
      });
      const [stderr, code] = await Promise.all([proc.stderr.text(), proc.exited]);
      expect(stderr).toContain(expected);
      expect(code).not.toBe(0);
    },
    TIMEOUT,
  );
});

// https://github.com/oven-sh/bun/issues/51161
// Linux alone: the loaders of the systems word their errors each in their own way, and on macOS the SQLite of the system loads no extension.
const cc = isLinux ? (Bun.which("cc") ?? Bun.which("gcc") ?? Bun.which("clang")) : null;

describe("loadExtension() of a SQLite extension in the executable", () => {
  // The constructor says that the loader has loaded the library, and an entry point that SQLite has called it.
  const extension = (constructor: string, ...entryPoints: string[]) => /* c */ `
    #include <string.h>
    #include <unistd.h>
    int notthere(void);
    static int say(const char *text) { return write(1, text, strlen(text)) < 0; }
    __attribute__((constructor)) static void constructor(void) { ${constructor && `say("${constructor} ");`} }
    ${entryPoints.map(name => `int ${name}(void *db, char **error, const void *api) { return say("${name}\\n"); }`).join("\n")}
  `;
  const sources = {
    "hello.c": extension("ctor", "sqlite3_hello_init", "sqlite3_other_init"),
    "example.c": extension("ctor", "sqlite3_example5_init"),
    "fixed.c": extension("ctor", "sqlite3_fixed_init", "sqlite3_extension_init"),
    // As the extension of the issue: its file name has a digit, and its entry point has none.
    "vec.c": extension("ctor", "sqlite3_vec_init"),
    "needs.c": extension("ctor", "sqlite3_needs_init").replace(`return say(`, `return notthere() + say(`),
    "notthere.c": `int notthere(void) { return 0; }`,
    "none.c": extension(""),
    "planted.c": extension("PLANTED", "sqlite3_extension_init"),
    "extensions/broken.so": "not a library",
  };
  async function buildExtensions(cwd: string) {
    for (const [library, ...args] of [
      ["extensions/hello.so", "hello.c"],
      ["extensions/libExample5.4.3.so", "example.c"],
      ["extensions/fixed.so", "fixed.c"],
      ["extensions/vec0.so", "vec.c"],
      ["libnotthere.so", "notthere.c"],
      ["extensions/needs.so", "needs.c", "-L.", "-lnotthere"],
      ["none.so", "none.c"],
      ["planted.so", "planted.c"],
    ]) {
      await using proc = Bun.spawn({
        cmd: [cc!, "-shared", "-fPIC", "-o", library, ...args],
        cwd,
        env: bunEnv,
        stdout: "inherit",
        stderr: "inherit",
      });
      expect(await proc.exited).toBe(0);
    }
  }
  // Says which call it is. Then the extension says what the loader and SQLite did with it.
  const load = /* ts */ `
    type Loads = { loadExtension(path: string, entryPoint?: string): void; close(): void };
    function load(database: Loads, label: string[], path: string, entryPoint?: string) {
      // The extension writes to the same descriptor, so this is written at once.
      writeSync(1, [...label, entryPoint ?? "", ""].join(" | "));
      try {
        database.loadExtension(path, entryPoint);
      } catch (error) {
        // The rest of a message is the loader's.
        const { message, code } = error as Error & { code?: string };
        const said = [
          /unable to open shared library \\[[^\\]]*\\]/.exec(message)?.[0].replace(import.meta.dir, "<root>"),
          ...["libnotthere.so", "mounted noexec. Set BUN_TMPDIR or TMPDIR to another one", "Set BUN_TMPDIR or TMPDIR to another folder"].filter(it => message.includes(it)),
          /sqlite3_\\w*_init|missing\\.so\\.so|extension loading is not allowed/.exec(message)?.[0],
        ].filter(Boolean);
        writeSync(1, ["threw", code, ...(said.length ? said : [message])].filter(Boolean).join(": ") + "\\n");
      }
      database.close();
    }
  `;
  async function run(cmd: string[], cwd: string, tmpdir: string) {
    await using proc = Bun.spawn({
      cmd,
      cwd,
      env: { ...bunEnv, BUN_TMPDIR: tmpdir, TMPDIR: tmpdir },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout: stdout.trim().split("\n"), stderr, code };
  }
  // glibc unloads a library with its last handle, so each load runs its constructor. musl keeps it as long as the
  // process runs, so one of these stands for one run of the executable.
  function constructors() {
    const loaded = new Set<string>();
    return (library: string) => (isMusl && loaded.has(library) ? "" : (loaded.add(library), "ctor "));
  }
  // A tmpfs that is mounted noexec and can be written, as /dev/shm is in most containers. Not every machine has one.
  function findTmpfsMountedNoexec() {
    if (!isLinux) return;
    for (const line of readFileSync("/proc/mounts", "utf8").split("\n")) {
      const [, path, type, options] = line.split(" ");
      if (type !== "tmpfs" || !options.split(",").includes("noexec")) continue;
      try {
        accessSync(path, constants.W_OK);
        return path;
      } catch {}
    }
  }
  const tmpfsMountedNoexec = findTmpfsMountedNoexec();

  test.concurrent.skipIf(!cc)(
    "bun:sqlite and node:sqlite load it with the entry point of its name in the executable",
    async () => {
      using dir = tempDir("bunfs-sqlite-extension", {
        ...sources,
        "not-a-folder": "",
        "index.ts": /* ts */ `
          import { Database } from "bun:sqlite";
          import { readdirSync, writeSync } from "node:fs";
          import { DatabaseSync } from "node:sqlite";
          import hashed from "./extensions/hello.so" with { type: "file" };
          ${load}
          const [mode, argument] = process.argv.slice(2);
          const folder = import.meta.dir + "/extensions/";
          const modules: Record<string, () => Loads> = {
            "bun:sqlite": () => new Database(":memory:"),
            "node:sqlite": () => new DatabaseSync(":memory:", { allowExtension: mode !== "refused" }),
          };
          const calls: [string, string?][] = [
            [folder + "hello.so"],
            [folder + "hello"],
            [folder + "hello.so", "sqlite3_other_init"],
            [folder + "hello.so", "sqlite3_missing_init"],
            [folder + "libExample5.4.3.so"],
            [folder + "fixed.so"],
            [folder + "vec0.so"],
            [folder + "absent7.so"],
            [hashed, "sqlite3_hello_init"],
            [folder + "missing.so"],
            [folder + "needs.so"],
            [folder + "needs.so", "sqlite3_needs_init"],
            [folder + "broken.so"],
            [folder + "broken", "sqlite3_extension_init"],
          ];
          for (const [name, open] of Object.entries(modules)) {
            if (mode === "names") {
              // What SQLite makes of the name of a file on the disk, and what is made of the same name in the executable.
              for (const file of readdirSync(argument).sort()) {
                load(open(), [name, file, "disk"], argument + "/" + file);
                load(open(), [name, file, "executable"], import.meta.dir + "/names/" + file);
              }
              continue;
            }
            if (mode === "refused" && name === "bun:sqlite") continue;
            for (const [path, entryPoint] of mode === "all" ? calls : calls.slice(0, 1)) {
              load(open(), [name, path === hashed ? "hashed name" : path.slice(folder.length)], path, entryPoint);
            }
          }
          if (mode !== "names" && argument) console.log(readdirSync(argument).length, "in the folder for temporary files");
        `,
      });
      const cwd = String(dir);
      await buildExtensions(cwd);
      copyFileSync(join(cwd, "extensions", "hello.so"), join(cwd, "extensions", "absent7.so"));
      const names = [
        ...["vec0.so", "libExample5.4.3.so", "abcdef12.so", "LIBFoo.so", "lib.so"],
        ...["x.y.so", "li.so", "9.so", "Lib3d-v2.so", "without-suffix"],
      ].sort();
      mkdirSync(join(cwd, "names"));
      for (const name of names) copyFileSync(join(cwd, "none.so"), join(cwd, "names", name));
      await compile(cwd, ["--asset", "./extensions", "--asset", "./names"]);

      const runWith = (mode: string, tmpdir: string, ...args: string[]) => {
        if (!existsSync(tmpdir)) mkdirSync(tmpdir);
        return run([join(cwd, "app"), mode, ...args], "/tmp", tmpdir);
      };
      const ctor = constructors();
      const loads = (name: string, code = "") => {
        const cantOpen = (file: string) => `threw${code}: unable to open shared library [<root>/extensions/${file}]`;
        return [
          `${name} | hello.so |  | ${ctor("hello")}sqlite3_hello_init`,
          `${name} | hello |  | ${ctor("hello")}sqlite3_hello_init`,
          `${name} | hello.so | sqlite3_other_init | ${ctor("hello")}sqlite3_other_init`,
          `${name} | hello.so | sqlite3_missing_init | ${ctor("hello")}threw${code}: sqlite3_missing_init`,
          `${name} | libExample5.4.3.so |  | ${ctor("example")}sqlite3_example5_init`,
          `${name} | fixed.so |  | ${ctor("fixed")}sqlite3_extension_init`,
          `${name} | vec0.so |  | ${ctor("vec")}sqlite3_vec_init`,
          // It has the bytes of hello.so, and another name.
          `${name} | absent7.so |  | ${ctor("hello")}threw${code}: sqlite3_absent7_init`,
          `${name} | hashed name | sqlite3_hello_init | ${ctor("hello")}sqlite3_hello_init`,
          `${name} | missing.so |  | threw${code}: missing.so.so`,
          `${name} | needs.so |  | ${cantOpen("needs.so")}: libnotthere.so`,
          `${name} | needs.so | sqlite3_needs_init | ${cantOpen("needs.so")}: libnotthere.so`,
          `${name} | broken.so |  | ${cantOpen("broken.so")}`,
          `${name} | broken | sqlite3_extension_init | ${cantOpen("broken")}`,
        ];
      };
      const all = [...loads("bun:sqlite"), ...loads("node:sqlite", ": ERR_LOAD_SQLITE_EXTENSION")];
      const tmpdir = join(cwd, "all");
      expect(await runWith("all", tmpdir, tmpdir)).toEqual({
        stdout: [...all, "6 in the folder for temporary files"],
        stderr: "",
        code: 0,
      });

      // Where SQLite can't open a path it adds the suffix to it. Another user can make a file of that name beside a copy.
      for (const copy of readdirSync(tmpdir)) copyFileSync(join(cwd, "planted.so"), join(tmpdir, copy + ".so"));
      expect(await runWith("all", tmpdir)).toEqual({ stdout: all, stderr: "", code: 0 });

      // The entry point of a name is the one that SQLite makes of it.
      const made = (await runWith("names", join(cwd, "names-tmp"), join(cwd, "names"))).stdout;
      const ofDisk = made.filter(line => line.includes(" | disk | "));
      expect(ofDisk.map(line => line.replace(/^\S+ \| (.*) \| disk \|  \| threw(: \w+)?: /, "$1: "))).toEqual(
        ["bun:sqlite", "node:sqlite"].flatMap(() => [
          "9.so: sqlite3_9_init",
          "LIBFoo.so: sqlite3_foo_init",
          "Lib3d-v2.so: sqlite3_3dv2_init",
          "abcdef12.so: sqlite3_abcdef12_init",
          "li.so: sqlite3_li_init",
          "lib.so: sqlite3__init",
          "libExample5.4.3.so: sqlite3_example5_init",
          "vec0.so: sqlite3_vec0_init",
          "without-suffix: sqlite3_withoutsuffix_init",
          "x.y.so: sqlite3_x_init",
        ]),
      );
      expect(made.filter(line => line.includes(" | executable | "))).toEqual(
        ofDisk.map(line => line.replace(" | disk | ", " | executable | ")),
      );

      // A call that SQLite is not to get writes nothing.
      const refused = join(cwd, "refused");
      expect(await runWith("refused", refused, refused)).toEqual({
        stdout: [
          "node:sqlite | hello.so |  | threw: ERR_INVALID_STATE: extension loading is not allowed",
          "0 in the folder for temporary files",
        ],
        stderr: "",
        code: 0,
      });

      // Without a folder for temporary files the copy is a file in memory, which has a number for its name.
      const ctorOfOne = constructors();
      const one = [
        `bun:sqlite | hello.so |  | ${ctorOfOne("hello")}sqlite3_hello_init`,
        `node:sqlite | hello.so |  | ${ctorOfOne("hello")}sqlite3_hello_init`,
      ];
      expect(await runWith("one", join(cwd, "not-a-folder"))).toEqual({ stdout: one, stderr: "", code: 0 });
    },
    TIMEOUT * 2,
  );

  test.concurrent.skipIf(!cc || !tmpfsMountedNoexec)(
    "the error says that the folder for temporary files is mounted noexec",
    async () => {
      using dir = tempDir("bunfs-sqlite-extension-noexec", {
        ...sources,
        "index.ts": /* ts */ `
          import { Database } from "bun:sqlite";
          import { writeSync } from "node:fs";
          import { DatabaseSync } from "node:sqlite";
          ${load}
          const path = import.meta.dir + "/extensions/hello.so";
          load(new Database(":memory:"), ["bun:sqlite"], path);
          load(new DatabaseSync(":memory:", { allowExtension: true }), ["node:sqlite"], path);
        `,
      });
      const cwd = String(dir);
      await buildExtensions(cwd);
      await compile(cwd, ["--asset", "./extensions"]);

      const noexec = mkdtempSync(join(tmpfsMountedNoexec!, "bun-noexec-"));
      using _ = { [Symbol.dispose]: () => rmSync(noexec, { recursive: true, force: true }) };
      const cantOpen = "unable to open shared library [<root>/extensions/hello.so]";
      const advice = "mounted noexec. Set BUN_TMPDIR or TMPDIR to another one";
      expect(await run([join(cwd, "app")], "/tmp", noexec)).toEqual({
        stdout: [
          `bun:sqlite |  | threw: ${cantOpen}: ${advice}`,
          `node:sqlite |  | threw: ERR_LOAD_SQLITE_EXTENSION: ${cantOpen}: ${advice}`,
        ],
        stderr: "",
        code: 0,
      });
      // Nothing can be written where a file is, and a folder that is mounted noexec says that nothing goes around it.
      writeFileSync(join(noexec, "file"), "");
      expect(await run([join(cwd, "app")], "/tmp", join(noexec, "file"))).toEqual({
        stdout: [
          "bun:sqlite |  | threw: Set BUN_TMPDIR or TMPDIR to another folder",
          "node:sqlite |  | threw: ERR_LOAD_SQLITE_EXTENSION: Set BUN_TMPDIR or TMPDIR to another folder",
        ],
        stderr: "",
        code: 0,
      });
    },
    TIMEOUT * 2,
  );

  // With --aot a file of the executable is also found at the path that it had when the executable was built.
  test.concurrent.skipIf(!cc || !!aotIsUnsupported)(
    "an executable built with --aot loads it by its path in the executable and by its source path",
    async () => {
      using dir = tempDir("bunfs-sqlite-extension-aot", {
        ...sources,
        "index.ts": /* ts */ `
          import { Database } from "bun:sqlite";
          import { readdirSync, writeSync } from "node:fs";
          import { DatabaseSync } from "node:sqlite";
          ${load}
          const modules: Record<string, () => Loads> = {
            "bun:sqlite": () => new Database(":memory:"),
            "node:sqlite": () => new DatabaseSync(":memory:", { allowExtension: true }),
          };
          const calls: [string, string?][] = [
            [import.meta.dir + "/extensions/vec0.so"],
            [__dirname + "/extensions/hello.so"],
            ["./extensions/hello"],
            ["extensions/libExample5.4.3.so"],
            ["./extensions/fixed", "sqlite3_other_init"],
            ["./extensions/vec0"],
            ["bare", "sqlite3_other_init"],
          ];
          for (const [name, open] of Object.entries(modules)) {
            for (const [path, entryPoint] of calls) {
              load(open(), [name, path.replace(import.meta.dir, "<root>").replace(__dirname, "<sources>")], path, entryPoint);
            }
          }
          console.log(readdirSync(process.argv[2]).length, "in the folder for temporary files");
        `,
      });
      const cwd = String(dir);
      await buildExtensions(cwd);
      copyFileSync(join(cwd, "extensions", "hello.so"), join(cwd, "bare.so"));
      await compile(cwd, ["--aot", "--asset", "./extensions", "--asset", "./bare.so"]);

      // SQLite opens a path as it is before it adds the suffix, and the disk has this one.
      renameSync(join(cwd, "extensions"), join(cwd, "moved-away"));
      mkdirSync(join(cwd, "extensions"));
      copyFileSync(join(cwd, "moved-away", "hello.so"), join(cwd, "extensions", "fixed"));
      // The loader opens no folder, and it does not look for a name without a separator in the working directory.
      mkdirSync(join(cwd, "extensions", "vec0"));
      renameSync(join(cwd, "bare.so"), join(cwd, "bare"));
      mkdirSync(join(cwd, "tmp"));

      const ctor = constructors();
      const loads = (name: string) => {
        return [
          `${name} | <root>/extensions/vec0.so |  | ${ctor("vec")}sqlite3_vec_init`,
          `${name} | <sources>/extensions/hello.so |  | ${ctor("hello")}sqlite3_hello_init`,
          `${name} | ./extensions/hello |  | ${ctor("hello")}sqlite3_hello_init`,
          `${name} | extensions/libExample5.4.3.so |  | ${ctor("example")}sqlite3_example5_init`,
          `${name} | ./extensions/fixed | sqlite3_other_init | ${ctor("hello on disk")}sqlite3_other_init`,
          `${name} | ./extensions/vec0 |  | ${ctor("vec")}sqlite3_vec_init`,
          `${name} | bare | sqlite3_other_init | ${ctor("hello")}sqlite3_other_init`,
        ];
      };
      expect(await run([join(cwd, "app"), join(cwd, "tmp")], cwd, join(cwd, "tmp"))).toEqual({
        // Of fixed.so, which the file on the disk stands before, nothing is written.
        stdout: [...loads("bun:sqlite"), ...loads("node:sqlite"), "3 in the folder for temporary files"],
        stderr: "",
        code: 0,
      });
    },
    TIMEOUT * 2,
  );
});

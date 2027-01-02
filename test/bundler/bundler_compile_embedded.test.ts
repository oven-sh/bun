import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows } from "harness";
import { BundlerTestInput, itBundled as itBundledBase } from "./expectBundled";

// Default to the CLI backend. We intentionally use plain `describe` here
// (not `describe.concurrent`): since the ELF-section inject path was added,
// each `bun build --compile` on Linux reads + rewrites the full executable
// (~500MB for profile builds). Running 20 of these concurrently exhausts CI
// memory/IO and causes subprocess timeouts — see build #40193 failures.
const itBundled = (id: string, opts: BundlerTestInput) => itBundledBase(id, { backend: "cli", ...opts });

describe("bundler", () => {
  // Two entry points that import() each other: the executable runs the first one.
  itBundled("compile/EntryPointsImportEachOther", {
    compile: true,
    files: {
      "/main.ts": /* js */ `
        import("./plugin.ts").then(plugin => console.log("main loaded", plugin.name));
      `,
      "/plugin.ts": /* js */ `
        export const name = "plugin";
        export const loadMain = () => import("./main.ts");
      `,
    },
    entryPointsRaw: ["./main.ts", "./plugin.ts"],
    outfile: "dist/out",
    run: {
      stdout: "main loaded plugin",
      file: "dist/out",
      setCwd: true,
    },
  });
  // https://github.com/oven-sh/bun/issues/8697
  itBundled("compile/EmbeddedFileOutfile", {
    compile: true,
    files: {
      "/entry.ts": /* js */ `
        import bar from './foo.file' with {type: "file"};
        if ((await Bun.file(bar).text()).trim() !== "abcd") throw "fail";
        // The embedded file isn't on disk, and fetch() rejects a file: URL whose path doesn't exist.
        if ((await (await fetch(Bun.pathToFileURL(bar))).text()).trim() !== "abcd") throw "fetch fail";
        console.log("Hello, world!");
      `,
      "/foo.file": /* js */ `
      abcd
    `.trim(),
    },
    outfile: "dist/out",
    run: { stdout: "Hello, world!" },
  });
  // Two modules with the same bytes. The executable reads each by its own type.
  for (const order of ["file-first", "text-first"]) {
    const imports = [`import path from "./t.txt" with { type: "file" };`, `import text from "./t.txt";`];
    itBundled(`compile/FileAndTextOfOneFile/${order}`, {
      compile: true,
      files: {
        "/entry.ts": /* js */ `
          ${(order === "file-first" ? imports : imports.reverse()).join("\n")}
          console.log(path.endsWith(".txt"), text, await Bun.file(path).text());
        `,
        "/t.txt": "hello world",
      },
      run: { stdout: "true hello world hello world" },
    });
  }
  // A file imported with { type: "file" } is embedded byte for byte, whatever it begins with and whatever its extension.
  itBundled("compile/EmbeddedFileKeepsItsBytes", {
    compile: true,
    files: {
      "/entry.ts": /* js */ `
        import { readFileSync } from "fs";
        import utf8Bin from "./utf8.bin" with { type: "file" };
        import utf8Txt from "./utf8.txt" with { type: "file" };
        import utf8Js from "./utf8.js" with { type: "file" };
        import utf16Bin from "./utf16.bin" with { type: "file" };
        import utf16Json from "./utf16.json" with { type: "file" };
        import bytesBin from "./bytes.bin" with { type: "file" };
        import bytesTs from "./bytes.ts" with { type: "file" };
        for (const path of [utf8Bin, utf8Txt, utf8Js, utf16Bin, utf16Json, bytesBin, bytesTs]) {
          console.log(readFileSync(path).toString("hex"));
        }
      `,
      "/utf8.bin": Buffer.from("efbbbf61620a", "hex"),
      "/utf8.txt": Buffer.from("efbbbf61620a", "hex"),
      "/utf8.js": Buffer.from("efbbbf61620a", "hex"),
      "/utf16.bin": Buffer.from("fffe61006200", "hex"),
      "/utf16.json": Buffer.from("fffe61006200", "hex"),
      "/bytes.bin": Buffer.from("fffe000180810a", "hex"),
      "/bytes.ts": Buffer.from("fffe000180810a", "hex"),
    },
    outfile: "dist/out",
    run: {
      stdout: "efbbbf61620a\nefbbbf61620a\nefbbbf61620a\nfffe61006200\nfffe61006200\nfffe000180810a\nfffe000180810a",
    },
  });
  // https://github.com/oven-sh/bun/issues/44095
  // A run-time require() or import() of an embedded asset goes through the
  // loader its extension gets on disk, not the JS parser.
  itBundled("compile/EmbeddedAssetRequireUsesLoader", {
    compile: true,
    assetNaming: "[name].[ext]",
    files: {
      "/entry.ts": /* js */ `
        import json from "./data.json" with { type: "file" };
        import toml from "./config.toml" with { type: "file" };
        import txt from "./note.txt" with { type: "file" };
        import js from "./mod.js" with { type: "file" };
        import ts from "./typed.ts" with { type: "file" };
        import pkg from "./package.json" with { type: "file" };
        import first from "./first.json" with { type: "file" };
        import { readFileSync } from "node:fs";
        if (readFileSync(json, "utf8") !== '{"a":1,"b":[2,3]}') throw new Error("readFileSync: " + readFileSync(json, "utf8"));
        // import() reaches this path before any require() of it, so the loader dispatch is not borrowed from require state.
        const importFirst = (await import(first)).default;
        const out = {
          importFirst,
          require: require(json),
          import: (await import(json)).default,
          toml: require(toml),
          txt: require(txt),
          js: require(js).value,
          ts: (await import(ts)).default,
          pkg: require(pkg),
        };
        console.log(JSON.stringify(out));
      `,
      "/data.json": '{"a":1,"b":[2,3]}',
      "/first.json": '{"c":3}',
      "/config.toml": "name = 'bun'\n[nested]\nx = 1\n",
      "/note.txt": "plain text",
      "/mod.js": "module.exports = { value: 1 + 1 };",
      "/typed.ts": "const n: number = 3; export default n;",
      "/package.json": '{ /* a comment */ "name": "pkg", }',
    },
    run: {
      stdout: JSON.stringify({
        importFirst: { c: 3 },
        require: { a: 1, b: [2, 3] },
        import: { a: 1, b: [2, 3] },
        toml: { name: "bun", nested: { x: 1 } },
        txt: { default: "plain text" },
        js: 2,
        ts: 3,
        pkg: { name: "pkg" },
      }),
    },
  });
  // A preload runs before the entry point, when the concurrent transpiler is
  // allowed. An embedded JS asset still transpiles from the graph bytes there.
  itBundled("compile/EmbeddedAssetImportFromPreload", {
    compile: true,
    assetNaming: "[name].[ext]",
    files: {
      "/entry.ts": /* js */ `
        import js from "./mod.js" with { type: "file" };
        console.log("ENTRY", require(js).value);
      `,
      "/mod.js": "module.exports = { value: 1 + 1 };",
    },
    runtimeFiles: {
      "/bunfig.toml": `preload = ["./preload.ts"]`,
      "/preload.ts": /* js */ `
        import { dirname, join } from "node:path";
        const mod = await import(join(dirname(Bun.main), "mod.js"));
        console.log("PRELOAD", mod.default.value);
      `,
    },
    run: { stdout: "PRELOAD 2\nENTRY 2", setCwd: true },
  });
  itBundled("compile/WorkerRelativePathNoExtension", {
    backend: "cli",
    compile: true,
    files: {
      "/entry.ts": /* js */ `
        import {rmSync} from 'fs';
        // Verify we're not just importing from the filesystem
        rmSync("./worker.ts", {force: true});

        console.log("Hello, world!");
        new Worker("./worker");
      `,
      "/worker.ts": /* js */ `
        console.log("Worker loaded!");
    `.trim(),
    },
    entryPointsRaw: ["./entry.ts", "./worker.ts"],
    outfile: "dist/out",
    run: { stdout: "Hello, world!\nWorker loaded!\n", file: "dist/out", setCwd: true },
  });
  // Every way of naming an embedded worker entry point resolves against the executable, not the cwd: a relative
  // specifier with the source extension, with the embedded `.js` extension, or with none, a `file:` URL made from
  // import.meta.url with either extension, and an absolute path in the platform's own syntax.
  itBundled("compile/WorkerSpecifierForms", {
    backend: "cli",
    compile: true,
    files: {
      "/entry.ts": /* js */ `
        import { rmSync } from "fs";
        import { tmpdir } from "os";
        import { join } from "path";
        rmSync("./wjs.js", { force: true });
        rmSync("./wts.ts", { force: true });
        rmSync("./wmjs.mjs", { force: true });
        process.chdir(tmpdir());
        const specs = [
          "./wjs.js", "./wjs", "./wts.ts", "./wts", "./wmjs.mjs",
          new URL("./wjs.js", import.meta.url), new URL("./wts.ts", import.meta.url), new URL("./wmjs.mjs", import.meta.url),
          new URL("./wts.ts", import.meta.url).href,
          join(import.meta.dir, "wmjs.mjs"),
        ];
        for (const spec of specs) {
          const w = new Worker(spec);
          const msg = await new Promise(resolve => {
            w.onmessage = e => resolve(e.data);
            w.onerror = e => resolve("error: " + e.message);
          });
          w.terminate();
          console.log(msg);
        }
      `,
      "/wjs.js": `postMessage("wjs");`,
      "/wts.ts": `postMessage("wts" as string);`,
      "/wmjs.mjs": `postMessage("wmjs");`,
    },
    entryPointsRaw: ["./entry.ts", "./wjs.js", "./wts.ts", "./wmjs.mjs"],
    outfile: "dist/out",
    run: { stdout: "wjs\nwjs\nwts\nwts\nwmjs\nwjs\nwts\nwmjs\nwts\nwmjs\n", file: "dist/out", setCwd: true },
  });
  // The same resolution for import()/require() at run time (specifiers the bundler could not see), relative to the
  // embedded importer: by source extension, by embedded name, without extension, and by file: URL.
  itBundled("compile/DynamicImportEmbeddedEntryPoint", {
    backend: "cli",
    compile: true,
    files: {
      "/entry.ts": /* js */ `
        import { rmSync } from "fs";
        import { tmpdir } from "os";
        rmSync("./mod.ts", { force: true });
        process.chdir(tmpdir());
        const specs = ["./mod.ts", "./mod.js", "./mod", new URL("./mod.ts", import.meta.url).href];
        for (const spec of specs) console.log((await import(spec)).default, require(spec).default);
        await import("./nope.ts").catch(e => console.log(e.constructor.name));
      `,
      "/mod.ts": `export default "mod" as string;`,
    },
    entryPointsRaw: ["./entry.ts", "./mod.ts"],
    outfile: "dist/out",
    run: { stdout: "mod mod\nmod mod\nmod mod\nmod mod\nResolveMessage\n", file: "dist/out", setCwd: true },
  });
  // Nested embedded entry points, from the entry and from inside the subdirectory (`../`), by every spelling.
  itBundled("compile/EmbeddedResolveNested", {
    backend: "cli",
    compile: true,
    files: {
      "/entry.ts": /* js */ `
        import { rmSync } from "fs";
        import { tmpdir } from "os";
        rmSync("./sub", { recursive: true, force: true });
        rmSync("./top.ts", { force: true });
        process.chdir(tmpdir());
        const s = (x: string) => x; // keeps the bundler from resolving the specifier at build time
        for (const spec of ["./sub/inner.ts", "./sub/inner", "./sub/inner.js"]) console.log((await import(s(spec))).default);
        const w = new Worker("./sub/worker.ts");
        console.log(await new Promise(r => { w.onmessage = e => r(e.data); w.onerror = e => r("error: " + e.message); }));
        w.terminate();
        // sub/inner.js (the embedded module, not a copy bundled into this one) resolves its sibling and its parent
        console.log((await import(s("./sub/inner.ts"))).fromInside());
      `,
      "/top.ts": `export default "top" as string;`,
      "/sub/inner.ts": /* js */ `
        export default "inner" as string;
        export function fromInside() {
          const s = (x: string) => x;
          return [require(s("../top.ts")).default, require(s("../top")).default, require(s("./sibling.ts")).default].join(",");
        }
      `,
      "/sub/sibling.ts": `export default "sibling" as string;`,
      "/sub/worker.ts": /* js */ `
        const s = (x: string) => x;
        postMessage([(await import(s("./sibling.ts"))).default, (await import(s("../top"))).default].join(","));
      `,
    },
    entryPointsRaw: ["./entry.ts", "./top.ts", "./sub/inner.ts", "./sub/sibling.ts", "./sub/worker.ts"],
    outfile: "dist/out",
    run: { stdout: "inner\ninner\ninner\nsibling,top\ntop,top,sibling\n", file: "dist/out", setCwd: true },
  });
  // What resolves where: an embedded module wins over a file of the same name in the cwd; a relative specifier that
  // is not embedded still resolves against the cwd; the resolved name of an embedded module is the graph's own.
  itBundled("compile/EmbeddedResolvePrecedence", {
    backend: "cli",
    compile: true,
    files: {
      "/entry.ts": /* js */ `
        const s = (x: string) => x;
        console.log(require(s("./both.js")).default);
        console.log(require(s("./disk-only.js")).default);
        const w1 = new Worker("./both.js");
        console.log(await new Promise(r => { w1.onmessage = e => r(e.data); w1.onerror = e => r("error: " + e.message); }));
        w1.terminate();
        const w2 = new Worker("./disk-only-worker.js");
        console.log(await new Promise(r => { w2.onmessage = e => r(e.data); w2.onerror = e => r("error: " + e.message); }));
        w2.terminate();
        const root = process.platform === "win32" ? "B:/~BUN/root/" : "/$bunfs/root/";
        console.log(require.resolve(s("./both.ts")) === root + "both.js", Bun.resolveSync("./both", import.meta.dir) === root + "both.js");
        console.log(import.meta.path.replaceAll("\\\\", "/") === root + "out");
      `,
      "/both.js": `export default "both:embedded"; if (!Bun.isMainThread) postMessage("both:embedded worker");`,
    },
    runtimeFiles: {
      "/both.js": `export default "both:disk"; if (!Bun.isMainThread) postMessage("both:disk worker");`,
      "/disk-only.js": `export default "disk-only";`,
      "/disk-only-worker.js": `postMessage("disk-only worker");`,
    },
    entryPointsRaw: ["./entry.ts", "./both.js"],
    outfile: "dist/out",
    run: {
      stdout: "both:embedded\ndisk-only\nboth:embedded worker\ndisk-only worker\ntrue true\ntrue\n",
      file: "dist/out",
      setCwd: true,
    },
  });
  // Spellings that must not map to an embedded module, and inputs that must fail cleanly rather than crash.
  itBundled("compile/EmbeddedResolveMisses", {
    backend: "cli",
    compile: true,
    files: {
      "/entry.ts": /* js */ `
        import { rmSync } from "fs";
        import { tmpdir } from "os";
        rmSync("./mod.ts", { force: true });
        rmSync("./UP.TS", { force: true });
        process.chdir(tmpdir());
        const s = (x: string) => x;
        const outcome = async (spec: string) => {
          try {
            return (await import(spec)).default;
          } catch (e: any) {
            return e?.constructor?.name ?? String(e);
          }
        };
        console.log(await outcome(s("./mod.ts")));          // maps to mod.js
        console.log(await outcome(s("./UP.ts")), await outcome(s("./up.TS"))); // the extension is case-insensitive, the name is not
        console.log(await outcome(s("./mod.css")));         // not a source extension: no mapping
        console.log(await outcome(s("./mod.js/")));         // trailing slash
        console.log(await outcome(s("../mod.ts")));         // escapes the embedded root
        console.log(await outcome(s("./" + Buffer.alloc(70000, "a").toString() + ".ts"))); // longer than any path buffer
        console.log(await outcome(s(".\\\\mod.ts")));      // a relative specifier on Windows only
      `,
      "/mod.ts": `export default "mod" as string;`,
      "/UP.TS": `export default "UP" as string;`,
    },
    entryPointsRaw: ["./entry.ts", "./mod.ts", "./UP.TS"],
    outfile: "dist/out",
    run: {
      stdout: [
        "mod",
        "UP ResolveMessage",
        "ResolveMessage",
        "ResolveMessage",
        "ResolveMessage",
        "ResolveMessage",
        isWindows ? "mod" : "ResolveMessage",
        "",
      ].join("\n"),
      file: "dist/out",
      setCwd: true,
    },
  });
  itBundled("compile/WorkerRelativePathTSExtension", {
    backend: "cli",
    compile: true,
    files: {
      "/entry.ts": /* js */ `
        import {rmSync} from 'fs';
        // Verify we're not just importing from the filesystem
        rmSync("./worker.ts", {force: true});
        console.log("Hello, world!");
        new Worker("./worker.ts");
      `,
      "/worker.ts": /* js */ `
        console.log("Worker loaded!");
    `.trim(),
    },
    entryPointsRaw: ["./entry.ts", "./worker.ts"],
    outfile: "dist/out",
    run: { stdout: "Hello, world!\nWorker loaded!\n", file: "dist/out", setCwd: true },
  });
  itBundled("compile/WorkerRelativePathTSExtensionBytecode", {
    backend: "cli",
    compile: true,
    bytecode: true,
    files: {
      "/entry.ts": /* js */ `
        import {rmSync} from 'fs';
        // Verify we're not just importing from the filesystem
        rmSync("./worker.ts", {force: true});
        console.log("Hello, world!");
        new Worker("./worker.ts");
      `,
      "/worker.ts": /* js */ `
        console.log("Worker loaded!");
    `.trim(),
    },
    entryPointsRaw: ["./entry.ts", "./worker.ts"],
    outfile: "dist/out",
    run: {
      stdout: "Hello, world!\nWorker loaded!\n",
      file: "dist/out",
      setCwd: true,
      env: {
        BUN_JSC_verboseDiskCache: "1",
      },
      // The main thread and the worker each report one hit and one miss (the
      // miss is bun:main). The two threads interleave, so only the multiset of
      // lines is stable, not their order.
      validate({ stderr }) {
        const lines = stderr
          .split("\n")
          .map(line => line.trim())
          .filter(line => line.startsWith("[Disk Cache]"))
          .sort();
        expect(lines).toEqual([
          "[Disk Cache] Cache hit for sourceCode",
          "[Disk Cache] Cache hit for sourceCode",
          // TODO: remove these two lines once bun:main is removed.
          "[Disk Cache] Cache miss for sourceCode",
          "[Disk Cache] Cache miss for sourceCode",
        ]);
      },
    },
  });
  itBundled("compile/Bun.embeddedFiles", {
    compile: true,
    // TODO: this shouldn't be necessary, or we should add a map aliasing files.
    assetNaming: "[name].[ext]",

    files: {
      "/entry.ts": /* js */ `
      import {rmSync} from 'fs';
      import {createRequire} from 'module';
        import './foo.file';
        import './1.embed';
        import './2.embed';
        rmSync('./foo.file', {force: true});
        rmSync('./1.embed', {force: true});
        rmSync('./2.embed', {force: true});
        const names = {
          "1.embed": "1.embed",
          "2.embed": "2.embed",
          "foo.file": "foo.file",
        }
        // We want to verify it omits source code.
        for (let f of Bun.embeddedFiles) {
          const name = f.name;
          if (!names[name]) {
            throw new Error("Unexpected embedded file: " + name);
          }
        }

        if (Bun.embeddedFiles.length !== 3) throw "fail";
        if ((await Bun.file(createRequire(import.meta.url).resolve('./1.embed')).text()).trim() !== "abcd") throw "fail";
        if ((await Bun.file(createRequire(import.meta.url).resolve('./2.embed')).text()).trim() !== "abcd") throw "fail";
        if ((await Bun.file(createRequire(import.meta.url).resolve('./foo.file')).text()).trim() !== "abcd") throw "fail";
        if ((await Bun.file(import.meta.require.resolve('./1.embed')).text()).trim() !== "abcd") throw "fail";
        if ((await Bun.file(import.meta.require.resolve('./2.embed')).text()).trim() !== "abcd") throw "fail";
        if ((await Bun.file(import.meta.require.resolve('./foo.file')).text()).trim() !== "abcd") throw "fail";
        console.log("Hello, world!");
      `,
      "/1.embed": /* js */ `
      abcd
    `.trim(),
      "/2.embed": /* js */ `
      abcd
    `.trim(),
      "/foo.file": /* js */ `
      abcd
    `.trim(),
    },
    outfile: "dist/out",
    run: { stdout: "Hello, world!", setCwd: true },
  });
  itBundled("compile/EmbeddedFileNamesPerThread", {
    compile: true,
    assetNaming: "[name].[ext]",
    files: {
      "/entry.ts": /* js */ `
        import { isMainThread, Worker } from "node:worker_threads";
        import "./asset.file";
        import txt from "./t.txt" with { type: "text" };
        function probe() {
          const f = [...Bun.embeddedFiles][0];
          const p = {};
          p[f.name] = 1;
          const o = {};
          o[txt] = 1;
          return p[f.name.split("").join("")] + " " + o[["embedded", "text", "module"].join("-")];
        }
        console.log(probe());
        if (isMainThread) {
          const w = new Worker(new URL(import.meta.url));
          await new Promise(resolve => w.on("exit", resolve));
          Bun.gc(true);
          console.log(probe());
        }
      `,
      "/asset.file": "abcd",
      "/t.txt": "embedded-text-module",
    },
    outfile: "dist/out",
    run: { stdout: "1 1\n1 1\n1 1", setCwd: true },
  });
  // The name of an embedded file and the text of an embedded module are one string for every thread of the process.
  // The first thread that names a property with one makes it the atom of the process, in place, at any moment of
  // what another thread does with it. Here the other thread makes object URLs for the file, which shares its name.
  const embeddedAssets = Array.from({ length: 256 }, (_, i) => `asset-${i}.file`);
  itBundled("compile/EmbeddedNamesAreKeysInTwoThreadsAtOnce", {
    compile: true,
    assetNaming: "[name].[ext]",
    files: {
      "/entry.ts": /* js */ `
        import { jscDescribe } from "bun:jsc";
        import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
        import text from "./t.txt" with { type: "text" };
        ${embeddedAssets.map(asset => `import "./${asset}";`).join("\n")}

        // The same order in both threads.
        const files = [...Bun.embeddedFiles].sort((a, b) => (a.name < b.name ? -1 : 1));
        // turn[0]: the files up to this one are being registered. turn[1]: the names up to this one are property keys.
        const REGISTERING = 0, NAMED = 1;
        if (isMainThread) {
          const turn = new Int32Array(new SharedArrayBuffer(8));
          const worker = new Worker(new URL(import.meta.url), { workerData: turn });
          const ready = Promise.withResolvers(), result = Promise.withResolvers();
          worker.on("error", error => {
            ready.reject(error);
            result.reject(error);
          });
          worker.on("message", data => (data === "ready" ? ready : result).resolve(data));
          await ready.promise;
          const isAtom = string => jscDescribe(string).startsWith("String (atomic)");
          let atomsBefore = 0, atomsAfter = 0, wrong = 0;
          const own = {};
          for (let i = 0; i < files.length; i++) {
            if (isAtom(files[i].name)) atomsBefore++;
            // The Worker names a property with the name of the file while this thread makes object URLs for the file.
            Atomics.store(turn, REGISTERING, i + 1);
            Atomics.notify(turn, REGISTERING);
            let url = URL.createObjectURL(files[i]);
            for (let calls = 1; Atomics.load(turn, NAMED) <= i; calls++) {
              URL.revokeObjectURL(url);
              url = URL.createObjectURL(files[i]);
              // The events of the Worker run now and then, so that an error of it ends this loop.
              if (calls % 4096 === 0) await Promise.race([result.promise, new Promise(resolve => setImmediate(resolve))]);
            }
            URL.revokeObjectURL(url);
            // Only the Worker has named a property with it, and it is the atom in this thread too.
            if (isAtom(files[i].name)) atomsAfter++;
            own[files[i].name] = i;
            if (own[files[i].name.split("").join("")] !== i) wrong++;
          }
          // The Worker waits at the text of the module. Both threads name a property with it at the same moment.
          while (Atomics.load(turn, NAMED) <= files.length);
          Atomics.store(turn, REGISTERING, files.length + 1);
          own[text] = "text";
          if (own[["embedded", "text", "module"].join("-")] !== "text") wrong++;
          const { named, wrong: wrongInWorker } = await result.promise;
          const keys = Object.keys(own).length;
          console.log(JSON.stringify({ files: files.length, atomsBefore, atomsAfter, keys, named, wrong: wrong + wrongInWorker }));
        } else {
          const turn = workerData;
          const table = {};
          let wrong = 0;
          parentPort.postMessage("ready");
          for (let i = 0; i < files.length; i++) {
            Atomics.wait(turn, REGISTERING, i);
            // Another moment of the other thread's call each time.
            for (let wait = (i % 16) << (i >> 4) % 6; wait > 0; wait--) Atomics.load(turn, REGISTERING);
            const name = files[i].name;
            table[name] = i;
            if (table[name.split("").join("")] !== i) wrong++;
            Atomics.store(turn, NAMED, i + 1);
          }
          Atomics.store(turn, NAMED, files.length + 1);
          while (Atomics.load(turn, REGISTERING) <= files.length);
          table[text] = "text";
          if (table[["embedded", "text", "module"].join("-")] !== "text") wrong++;
          parentPort.postMessage({ named: Object.keys(table).length, wrong });
        }
      `,
      "/t.txt": "embedded-text-module",
      ...Object.fromEntries(embeddedAssets.map(asset => ["/" + asset, asset + " is embedded"])),
    },
    outfile: "dist/out",
    run: { stdout: '{"files":256,"atomsBefore":0,"atomsAfter":256,"keys":257,"named":257,"wrong":0}', setCwd: true },
  });
  itBundled("compile/Bun.isStandaloneExecutable", {
    compile: true,
    assetNaming: "[name].[ext]",
    files: {
      "/entry.ts": /* js */ `
        import { heapStats } from "bun:jsc";
        import "./asset.file";

        const blobCount = () => heapStats().objectTypeCounts.Blob ?? 0;

        // Reading isStandaloneExecutable must not materialize embedded files as Blobs.
        Bun.gc(true);
        const baseline = blobCount();
        if (Bun.isStandaloneExecutable !== true) {
          throw new Error("expected Bun.isStandaloneExecutable === true, got " + Bun.isStandaloneExecutable);
        }
        const afterRead = blobCount();
        if (afterRead !== baseline) {
          throw new Error("reading Bun.isStandaloneExecutable changed Blob count (" + baseline + " -> " + afterRead + ")");
        }

        // Accessing embeddedFiles allocates a Blob per embedded asset; if it did not,
        // the afterRead === baseline check above would be vacuous.
        const files = Bun.embeddedFiles;
        if (files.length !== 1) throw new Error("expected 1 embedded file, got " + files.length);
        const afterEmbedded = blobCount();
        if (afterEmbedded <= baseline) {
          throw new Error("expected Blob count to increase after reading Bun.embeddedFiles (" + baseline + " -> " + afterEmbedded + ")");
        }
        console.log("ok", JSON.stringify({ baseline, afterRead, afterEmbedded }));
      `,
      "/asset.file": "abcd",
    },
    outfile: "dist/out",
    run: { stdout: /^ok \{"baseline":\d+,"afterRead":\d+,"afterEmbedded":\d+\}$/ },
  });
  test("Bun.isStandaloneExecutable is false when not compiled", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `console.log(JSON.stringify({ value: Bun.isStandaloneExecutable, type: typeof Bun.isStandaloneExecutable }))`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
      stdout: `{"value":false,"type":"boolean"}`,
      stderr: expect.not.stringContaining("error"),
      exitCode: 0,
    });
  });
  itBundled("compile/ResolveEmbeddedFileOutfile", {
    compile: true,
    // TODO: this shouldn't be necessary, or we should add a map aliasing files.
    assetNaming: "[name].[ext]",

    files: {
      "/entry.ts": /* js */ `
      import {rmSync} from 'fs';
        import './foo.file';
        rmSync('./foo.file', {force: true});
        if ((await Bun.file(import.meta.require.resolve('./foo.file')).text()).trim() !== "abcd") throw "fail";
        console.log("Hello, world!");
      `,
      "/foo.file": /* js */ `
      abcd
    `.trim(),
    },
    outfile: "dist/out",
    run: { stdout: "Hello, world!" },
  });
  itBundled("compile/pathToFileURLWorks", {
    compile: true,
    files: {
      "/entry.ts": /* js */ `
        import {pathToFileURL, fileURLToPath} from 'bun';
        console.log(pathToFileURL(import.meta.path).href + " " + fileURLToPath(import.meta.url));
        if (fileURLToPath(import.meta.url) !== import.meta.path) throw "fail";
        if (pathToFileURL(import.meta.path).href !== import.meta.url) throw "fail";
      `,
    },
    run: {
      stdout:
        process.platform !== "win32"
          ? `file:///$bunfs/root/out /$bunfs/root/out`
          : // pathToFileURL percent-encodes '~' (matches Node.js)
            `file:///B:/%7EBUN/root/out B:\\~BUN\\root\\out`,
      setCwd: true,
    },
  });
  itBundled("compile/VariousBunAPIs", {
    compile: true,
    files: {
      "/entry.ts": `
        // testing random features of bun
        import 'node:process';
        import 'process';
        import 'fs';

        import { Database } from "bun:sqlite";
        import { serve } from 'bun';
        import { getRandomSeed } from 'bun:jsc';
        const db = new Database("test.db");
        const query = db.query(\`select "Hello world" as message\`);
        if (query.get().message !== "Hello world") throw "fail from sqlite";
        const icon = new Uint8Array(256);
        for (let i = 0; i < 256; i++) icon[i] = i;
        if(icon.byteLength < 100) throw "fail from icon";
        if (typeof getRandomSeed() !== 'number') throw "fail from bun:jsc";
        const server = serve({
          fetch() {
            return new Response("Hello world");
          },
          port: 0,
        });
        const res = await fetch(\`http://\${server.hostname}:\${server.port}\`);
        if (res.status !== 200) throw "fail from server";
        if (await res.text() !== "Hello world") throw "fail from server";
        server.stop();
        console.log("ok");
      `,
    },
    run: { stdout: "ok" },
  });

  const additionalOptionsIters: Array<{
    bytecode?: boolean;
    minify?: boolean;
    format: "cjs" | "esm";
  }> = [
    { bytecode: true, minify: true, format: "cjs" },
    { bytecode: true, format: "esm" },
    { bytecode: true, minify: true, format: "esm" },
    { format: "cjs" },
    { format: "cjs", minify: true },
    { format: "esm" },
    { format: "esm", minify: true },
  ];

  for (const additionalOptions of additionalOptionsIters) {
    const { bytecode = false, format, minify = false } = additionalOptions;
    const NODE_ENV = minify ? "'production'" : bytecode ? "'development'" : undefined;
    itBundled("compile/ReactSSR" + (bytecode ? "+bytecode" : "") + "+" + format + (minify ? "+minify" : ""), {
      install: ["react@19.2.0-canary-b94603b9-20250513", "react-dom@19.2.0-canary-b94603b9-20250513"],
      format,
      minifySyntax: minify,
      minifyIdentifiers: minify,
      minifyWhitespace: minify,
      define: NODE_ENV ? { "process.env.NODE_ENV": NODE_ENV } : undefined,
      files: {
        "/entry.tsx": /* tsx */ `
        import React from "react";
        import { renderToReadableStream } from "react-dom/server";

        const headers = {
          headers: {
            "Content-Type": "text/html",
          },
        };

        const App = () => (
          <html>
            <body>
              <h1>Hello World</h1>
              <p>This is an example.</p>
            </body>
          </html>
        );

        async function main() {
          const port = 0;
          using server = Bun.serve({
            port,
            async fetch(req) {
              return new Response(await renderToReadableStream(<App />), headers);
            },
          });
          const res = await fetch(server.url);
          if (res.status !== 200) throw "status error";
          console.log(await res.text());
        }

        main();
      `,
      },
      run: {
        stdout: "<!DOCTYPE html><html><head></head><body><h1>Hello World</h1><p>This is an example.</p></body></html>",
        stderr: bytecode
          ? "[Disk Cache] Cache hit for sourceCode\n[Disk Cache] Cache miss for sourceCode\n"
          : undefined,
        env: bytecode
          ? {
              BUN_JSC_verboseDiskCache: "1",
            }
          : undefined,
      },
      compile: true,
      bytecode,
    });
  }
});

import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SourceMapConsumer, type RawSourceMap } from "source-map";
import { itBundled, type BundlerTestBundleAPI, type BundlerTestInput } from "./expectBundled";
import { checkGraph, run } from "./splitting-fuzz";

const env = {
  ...bunEnv,
  // Deflake these tests that check import evaluation order is consistent.
  BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER: "1",
};

describe("bundler", () => {
  itBundled("splitting/DynamicImportCSSFile", {
    files: {
      "/client.tsx": `import('./test')`,
      "/test.ts": `
        import './test.css'
        console.log('test.ts loaded')
      `,
      "/test.css": `.aaa { color: red; }`,
    },
    entryPoints: ["/client.tsx"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    dotenv: "inline",
    format: "esm",
    run: {
      file: "/out/client.js",
      env,
      stdout: "test.ts loaded",
    },
  });

  itBundled("splitting/DynamicImportMultipleCSSImports", {
    files: {
      "/entry.js": `
        import('./module1').then(() => console.log('module1 loaded'));
        import('./module2').then(() => console.log('module2 loaded'));
      `,
      "/module1.js": `
        import './styles1.css'
        console.log('module1.js executed')
      `,
      "/module2.js": `
        import './styles2.css'
        console.log('module2.js executed')
      `,
      "/styles1.css": `.class1 { color: red; }`,
      "/styles2.css": `.class2 { color: blue; }`,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    dotenv: "inline",
    format: "esm",
    run: {
      file: "/out/entry.js",
      env,
      stdout: "module1.js executed\nmodule2.js executed\nmodule1 loaded\nmodule2 loaded",
    },
  });

  itBundled("splitting/StaticAndDynamicCSSImports", {
    files: {
      "/entry.js": `
        import './static.css';
        import('./dynamic').then(() => console.log('dynamic module loaded'));
      `,
      "/dynamic.js": `
        import './dynamic.css'
        console.log('dynamic.js executed')
      `,
      "/static.css": `.static { color: green; }`,
      "/dynamic.css": `.dynamic { color: purple; }`,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    dotenv: "inline",
    format: "esm",
    run: {
      file: "/out/entry.js",
      env,
      stdout: "dynamic.js executed\ndynamic module loaded",
    },
  });

  itBundled("splitting/NestedDynamicImportWithCSS", {
    files: {
      "/entry.js": `
        import('./level1').then(() => console.log('level1 loaded'));
      `,
      "/level1.js": `
        import './level1.css'
        console.log('level1.js executed')
        import('./level2').then(() => console.log('level2 loaded from level1'));
      `,
      "/level2.js": `
        import './level2.css'
        console.log('level2.js executed')
      `,
      "/level1.css": `.level1 { color: red; }`,
      "/level2.css": `.level2 { color: blue; }`,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    dotenv: "inline",
    format: "esm",
    run: {
      file: "/out/entry.js",
      env,
      // The spec-compliant module loader resolves the inner dynamic import's
      // load before the outer .then callback runs (matches Node).
      stdout: "level1.js executed\nlevel2.js executed\nlevel1 loaded\nlevel2 loaded from level1",
    },
  });

  itBundled("splitting/SharedCSSBetweenChunks", {
    files: {
      "/entry.js": `
        import('./moduleA').then(() => console.log('moduleA loaded'));
        import('./moduleB').then(() => console.log('moduleB loaded'));
      `,
      "/moduleA.js": `
        import './shared.css'
        import './moduleA.css'
        console.log('moduleA.js executed')
      `,
      "/moduleB.js": `
        import './shared.css'
        import './moduleB.css'
        console.log('moduleB.js executed')
      `,
      "/shared.css": `.shared { color: green; }`,
      "/moduleA.css": `.moduleA { color: red; }`,
      "/moduleB.css": `.moduleB { color: blue; }`,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    dotenv: "inline",
    format: "esm",
    run: {
      file: "/out/entry.js",
      env,
      stdout: "moduleA.js executed\nmoduleB.js executed\nmoduleA loaded\nmoduleB loaded",
    },
  });

  itBundled("splitting/DynamicImportChainWithCSS", {
    files: {
      "/entry.js": `
        const chain = () => import('./chain1')
          .then(() => {
            console.log('chain1 loaded');
            return import('./chain2');
          })
          .then(() => {
            console.log('chain2 loaded');
            return import('./chain3');
          })
          .then(() => {
            console.log('chain3 loaded');
          });
        chain();
      `,
      "/chain1.js": `
        import './chain1.css'
        console.log('chain1.js executed')
      `,
      "/chain2.js": `
        import './chain2.css'
        console.log('chain2.js executed')
      `,
      "/chain3.js": `
        import './chain3.css'
        console.log('chain3.js executed')
      `,
      "/chain1.css": `.chain1 { color: red; }`,
      "/chain2.css": `.chain2 { color: green; }`,
      "/chain3.css": `.chain3 { color: blue; }`,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    dotenv: "inline",
    format: "esm",
    run: {
      file: "/out/entry.js",
      env,
      stdout: "chain1.js executed\nchain1 loaded\nchain2.js executed\nchain2 loaded\nchain3.js executed\nchain3 loaded",
    },
  });

  itBundled("splitting/ConditionalDynamicImportWithCSS", {
    files: {
      "/entry.js": `
        const condition = true;
        if (condition) {
          import('./moduleTrue').then(() => console.log('true branch loaded'));
        } else {
          import('./moduleFalse').then(() => console.log('false branch loaded'));
        }
      `,
      "/moduleTrue.js": `
        import './true.css'
        console.log('moduleTrue.js executed')
      `,
      "/moduleFalse.js": `
        import './false.css'
        console.log('moduleFalse.js executed')
      `,
      "/true.css": `.true { color: green; }`,
      "/false.css": `.false { color: red; }`,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    dotenv: "inline",
    format: "esm",
    run: {
      file: "/out/entry.js",
      env,
      stdout: "moduleTrue.js executed\ntrue branch loaded",
    },
  });

  itBundled("splitting/MultipleEntryPointsWithSharedCSS", {
    files: {
      "/entry1.js": `
        import './shared.css'
        import './entry1.css'
        console.log('entry1.js executed')
      `,
      "/entry2.js": `
        import './shared.css'
        import './entry2.css'
        console.log('entry2.js executed')
      `,
      "/shared.css": `.shared { font-size: 16px; }`,
      "/entry1.css": `.entry1 { color: red; }`,
      "/entry2.css": `.entry2 { color: blue; }`,
    },
    entryPoints: ["/entry1.js", "/entry2.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    dotenv: "inline",
    format: "esm",
    run: [
      {
        file: "/out/entry1.js",
        env,
        stdout: "entry1.js executed",
      },
      {
        file: "/out/entry2.js",
        env,
        stdout: "entry2.js executed",
      },
    ],
  });

  itBundled("splitting/DynamicImportWithOnlyCSSNoJS", {
    files: {
      "/entry.js": `
        import('./styles.css').then(() => console.log('CSS import succeeded')).catch(err => console.log('CSS import failed:', err.message));
      `,
      "/styles.css": `.styles { color: blue; }`,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    dotenv: "inline",
    format: "esm",
    run: {
      file: "/out/entry.js",
      env,
      stdout: "CSS import succeeded",
    },
  });

  itBundled("splitting/CircularDynamicImportsWithCSS", {
    files: {
      "/entry.js": `
        import('./a').then(module => {
          console.log('a loaded from entry');
          return import('./b');
        }).then(module => {
          console.log('b loaded from entry, value:', module.bValue);
        });
      `,
      "/a.js": `
        import './a.css'
        console.log('a.js executed')
      `,
      "/b.js": `
        import './b.css'
        console.log('b.js executed')
        export const bValue = 'B';
        // Import a to create circular dependency
        import * as A from './a';
        console.log('b.js imports a', A);
      `,
      "/a.css": `.a { color: red; }`,
      "/b.css": `.b { color: blue; }`,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    dotenv: "inline",
    format: "esm",
    run: {
      file: "/out/entry.js",
      env,
      stdout: "a.js executed\na loaded from entry\nb.js executed\nb.js imports a {}\nb loaded from entry, value: B",
    },
  });

  // An `import()` target only referenced from a part that tree shaking removes
  // must not get a chunk. `define` turns the gate into a compile-time `false`.
  const deadDynamicImportFiles = {
    "/main.ts": /* ts */ `
      import { openSecretDialog } from './launchers.ts'
      if (FEATURE_SECRET) {
        openSecretDialog().then(x => console.log(x))
      }
      console.log("main")
    `,
    "/launchers.ts": /* ts */ `
      export async function openSecretDialog() {
        const { SecretDialog } = await import('./secret.ts')
        return SecretDialog()
      }
    `,
    "/secret.ts": /* ts */ `
      export function SecretDialog() { return 'internal only' }
    `,
  };

  const jsFilesIn = (api: BundlerTestBundleAPI) =>
    readdirSync(api.outdir)
      .filter(f => f.endsWith(".js"))
      .sort();

  // The non-entry chunk whose code contains `marker`.
  const chunkContaining = (api: BundlerTestBundleAPI, marker: string) => {
    const chunk = jsFilesIn(api).find(f => api.readFile("/out/" + f).includes(marker));
    expect(chunk).toBeDefined();
    expect(chunk).not.toBe("main.js");
    return chunk!;
  };
  // The chunk holding secret.ts, which must be separate from the entry point.
  const secretChunk = (api: BundlerTestBundleAPI) => chunkContaining(api, "internal only");

  for (const backend of ["cli", "api"] as const) {
    itBundled(`splitting/DeadDynamicImportTargetGetsNoChunk-${backend}`, {
      files: deadDynamicImportFiles,
      entryPoints: ["/main.ts"],
      splitting: true,
      outdir: "/out",
      format: "esm",
      metafile: true,
      backend,
      define: { FEATURE_SECRET: "false" },
      assertNotPresent: { "/out/main.js": "internal only" },
      onAfterBundle(api) {
        expect(jsFilesIn(api)).toEqual(["main.js"]);
        const metafile = JSON.parse(api.readFile("/metafile.json"));
        expect(Object.keys(metafile.inputs).some(k => k.endsWith("secret.ts"))).toBe(false);
        expect(Object.keys(metafile.outputs)).toHaveLength(1);
      },
      run: { file: "/out/main.js", stdout: "main" },
    });
  }

  itBundled("splitting/DeadDynamicImportTargetNoSplittingReference", {
    files: deadDynamicImportFiles,
    entryPoints: ["/main.ts"],
    outdir: "/out",
    format: "esm",
    define: { FEATURE_SECRET: "false" },
    assertNotPresent: { "/out/main.js": "internal only" },
    onAfterBundle(api) {
      expect(jsFilesIn(api)).toEqual(["main.js"]);
    },
    run: { file: "/out/main.js", stdout: "main" },
  });

  // With tree shaking off every `import()` target keeps its chunk, as before.
  itBundled("splitting/DeadDynamicImportTargetKeptWithoutTreeShaking", {
    files: deadDynamicImportFiles,
    entryPoints: ["/main.ts"],
    splitting: true,
    treeShaking: false,
    // The CLI has no flag to disable tree shaking.
    backend: "api",
    outdir: "/out",
    format: "esm",
    define: { FEATURE_SECRET: "false" },
    onAfterBundle(api) {
      secretChunk(api);
    },
    run: { file: "/out/main.js", stdout: "main" },
  });

  itBundled("splitting/LiveDynamicImportTargetStillGetsChunk", {
    files: deadDynamicImportFiles,
    entryPoints: ["/main.ts"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    define: { FEATURE_SECRET: "true" },
    onAfterBundle(api) {
      api.expectFile("/out/main.js").toContain(`import("./${secretChunk(api)}")`);
    },
    run: { file: "/out/main.js", stdout: "main\ninternal only" },
  });

  // live → import() → a → import() → b: liveness has to propagate through the
  // dynamically imported chunk, not just from the user entry point.
  itBundled("splitting/DynamicImportChainLiveness", {
    files: {
      "/main.ts": /* ts */ `
        import { loadA, loadDeadA } from './launchers.ts'
        if (FEATURE) loadDeadA()
        loadA().then(x => console.log(x))
        console.log("main")
      `,
      "/launchers.ts": /* ts */ `
        export async function loadA() { return (await import('./a.ts')).a() }
        export async function loadDeadA() { return (await import('./dead-a.ts')).a() }
      `,
      "/a.ts": /* ts */ `
        export async function a() { return "a:" + (await import('./b.ts')).b() }
      `,
      "/b.ts": /* ts */ `
        export function b() { return "b" }
      `,
      "/dead-a.ts": /* ts */ `
        export async function a() { return "DEAD_A:" + (await import('./dead-b.ts')).b() }
      `,
      "/dead-b.ts": /* ts */ `
        export function b() { return "DEAD_B" }
      `,
    },
    entryPoints: ["/main.ts"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    define: { FEATURE: "false" },
    onAfterBundle(api) {
      const contents = jsFilesIn(api).map(f => api.readFile("/out/" + f));
      expect(contents.filter(c => c.includes('"a:"'))).toHaveLength(1);
      expect(contents.filter(c => c.includes('return "b"'))).toHaveLength(1);
      const all = contents.join("\n");
      expect(all).not.toContain("DEAD_A");
      expect(all).not.toContain("DEAD_B");
    },
    run: { file: "/out/main.js", stdout: "main\na:b" },
  });

  // A dead `import()` target that live code also imports statically stays in
  // the output (it is live), and keeps its own chunk because it is an entry point.
  itBundled("splitting/DeadDynamicImportTargetAlsoStaticallyImported", {
    files: {
      ...deadDynamicImportFiles,
      "/main.ts": /* ts */ `
        import { openSecretDialog } from './launchers.ts'
        import { SecretDialog } from './secret.ts'
        if (FEATURE_SECRET) {
          openSecretDialog().then(x => console.log(x))
        }
        console.log("main", SecretDialog())
      `,
    },
    entryPoints: ["/main.ts"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    define: { FEATURE_SECRET: "false" },
    onAfterBundle(api) {
      api.expectFile("/out/main.js").toContain(`from "./${secretChunk(api)}"`);
    },
    run: { file: "/out/main.js", stdout: "main internal only" },
  });

  // Chunks fold into a chunk that is loaded under the same conditions, so no
  // entry point loads more or less code than before; --min-chunk-size also
  // folds side-effect-free chunks below that size into a chunk more entries
  // load. `bun build` names chunks `[name]-[hash].js`; strip the hash so
  // expectations can name outputs.
  const jsOutputs = (api: BundlerTestBundleAPI) => jsFilesIn(api).map(f => f.replace(/-[a-z0-9]{8}\.js$/, ".js"));
  const jsOutput = (api: BundlerTestBundleAPI, name: string) =>
    api.readFile("/out/" + jsFilesIn(api).find(f => f === `${name}.js` || f.startsWith(`${name}-`))!);

  // Lets `run` name /out/main.js when the entry point is /out/main.entry-[hash].js.
  const launchHashedEntry = (api: BundlerTestBundleAPI, entry: string) => {
    const hashed = jsFilesIn(api).find(f => f.startsWith(entry + ".entry-"));
    if (hashed) api.writeFile(`/out/${entry}.js`, `import "./${hashed}";`);
  };

  const outputsWith = (api: BundlerTestBundleAPI, marker: string) =>
    [...new Bun.Glob("**/*").scanSync(api.outdir)]
      .map(file => file.replaceAll("\\", "/"))
      .filter(file => api.readFile("/out/" + file).includes(marker));
  const noChunkImports = (api: BundlerTestBundleAPI, entry: string) => {
    const importsEntry = new RegExp(`(from|import)\\s*\\(?"\\./${entry}\\.js"`);
    for (const file of jsFilesIn(api)) api.expectFile("/out/" + file).not.toMatch(importsEntry);
  };
  const noChunkImportsIndex = (api: BundlerTestBundleAPI) => noChunkImports(api, "index");

  // An entry point takes a fold only with [hash] in its name, so a fold test runs with both kinds of name.
  function itFolds(
    id: string,
    {
      pinned,
      folded,
      ...options
    }: Omit<BundlerTestInput, "onAfterBundle"> & Record<"pinned" | "folded", (api: BundlerTestBundleAPI) => void>,
  ) {
    const entry = options.entryPoints![0].replace(/^\/|\.[jt]s$/g, "");
    itBundled(id, {
      ...options,
      onAfterBundle(api) {
        pinned(api);
        noChunkImports(api, entry);
      },
    });
    itBundled(id + "HashedEntry", {
      ...options,
      entryNaming: "[name].entry-[hash].[ext]",
      onAfterBundle(api) {
        folded(api);
        launchHashedEntry(api, entry);
      },
    });
  }

  // https://github.com/oven-sh/bun/issues/42290
  const versionedEntry = {
    "/index.js": /* js */ `
      import { state } from "./shared.js";
      console.log("index", ++state.n);
      import("./route.js");
    `,
    "/route.js": `import { state } from "./shared.js"; console.log("route", state.n);`,
    "/shared.js": `export const state = { n: 0 }; console.log("shared");`,
    "/page.js": `await import("./out/index.js?v=1");`,
  };
  for (const target of ["browser", "bun", "node"] as const) {
    itBundled("splitting/NoChunkImportsEntryWithoutHash/" + target, {
      files: versionedEntry,
      entryPoints: ["/index.js"],
      splitting: true,
      target,
      outdir: "/out",
      format: "esm",
      onAfterBundle(api) {
        expect(jsOutputs(api)).toEqual(["index.js", "index.js", "route.js"]);
        api.expectFile("/out/index.js").not.toMatch(/^\s*export\b/m);
        expect(jsOutput(api, "route")).not.toContain(`"./index.js"`);
      },
      run: { file: "/page.js", stdout: "shared\nindex 1\nroute 1" },
    });
  }
  itBundled("splitting/FoldsSharedIntoEntryWithHash", {
    files: versionedEntry,
    entryPoints: ["/index.js"],
    entryNaming: "[name]-[hash].[ext]",
    splitting: true,
    target: "browser",
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      expect(jsOutputs(api)).toEqual(["index.js", "route.js"]);
    },
  });

  // No chunk may import index.js, so the code that its `import()` targets share is in a hashed chunk, which index.js imports.
  // That chunk runs ahead of the code in index.js, so it also holds the files of index.js that run ahead of the shared code.
  const setupBeforeShared = {
    "/index.js": /* js */ `
      import "./setup.js";
      import { Store } from "./store.js";
      console.log("index", new Store().name);
      import("./settings.js");
    `,
    "/setup.js": `globalThis.APP = { name: "app" };`,
    "/store.js": /* js */ `
      const NAME = globalThis.APP.name;
      export class Store { name = NAME; }
    `,
    "/settings.js": /* js */ `
      import { Store } from "./store.js";
      console.log("settings", new Store().name);
    `,
  };
  itFolds("splitting/EntrySetupImportRunsBeforeSharedCode", {
    files: setupBeforeShared,
    entryPoints: ["/index.js"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    pinned(api) {
      expect(jsOutputs(api)).toEqual(["index.js", "index.js", "settings.js"]);
      expect(outputsWith(api, `"index"`)).toEqual(["index.js"]);
      expect(outputsWith(api, "globalThis.APP = ")).toEqual([chunkContaining(api, "class Store")]);
    },
    folded(api) {
      expect(jsOutputs(api)).toEqual(["index.entry.js", "settings.js"]);
    },
    run: { file: "/out/index.js", stdout: "index app\nsettings app" },
  });
  const sharedPackage = {
    "/settings.js": `import "shared";\n` + setupBeforeShared["/settings.js"],
    "/node_modules/shared/index.js": `console.log("shared"); module.exports = { config: {} };`,
  };
  // `stdout`: what the unbundled program prints, unless a comment says what stays behind.
  // `entryFile`: the first code that is left in index.js, if any.
  for (const [name, files, stdout, entryFile, options] of [
    // Tree shaking may drop shared.js when it is unused. It still reads what setup.js wrote.
    [
      "SharedCodeThatCanBeDropped",
      {
        "/index.js": /* js */ `
          import "./setup.js";
          import { value } from "./shared.js";
          console.log("index", value);
          import("./settings.js");
        `,
        "/shared.js": `export const value = typeof APP !== "undefined";`,
        "/settings.js": `import { value } from "./shared.js"; console.log("settings", value);`,
      },
      "index true\nsettings true",
      `"index"`,
      {},
    ],
    [
      "SetsUpSharedModule",
      {
        "/setup.js": `import { config } from "./config.js"; config.name = "app";`,
        "/config.js": `export const config = {};`,
        "/store.js": `import { config } from "./config.js"; const NAME = config.name; export class Store { name = NAME; }`,
      },
      "index app\nsettings app",
      `"index"`,
      {},
    ],
    [
      "SetsUpSharedCommonJSPackage",
      {
        ...sharedPackage,
        "/setup.js": `import shared from "shared"; shared.config.name = "app";`,
        "/store.js": `import shared from "shared"; const NAME = shared.config.name; export class Store { name = NAME; }`,
      },
      "shared\nindex app\nsettings app",
      `"index"`,
      {},
    ],
    [
      "BetweenSharedFiles",
      {
        "/index.js": setupBeforeShared["/index.js"] + `import "./between.js"; import "./late.js"; import "./last.js";`,
        "/between.js": `console.log("between"); globalThis.BETWEEN = 1;`,
        "/late.js": `console.log("late", globalThis.BETWEEN);`,
        "/last.js": `console.log("last");`,
        "/settings.js": `import "./late.js";\n` + setupBeforeShared["/settings.js"],
      },
      "between\nlate 1\nlast\nindex app\nsettings app",
      `"last"`,
      {},
    ],
    [
      "InImportCycle",
      {
        "/setup.js": `import { log } from "./logger.js"; globalThis.APP = { name: "app" }; log("setup");`,
        "/logger.js": `import "./setup.js"; console.log("logger"); export const log = m => console.log(m);`,
      },
      "logger\nsetup\nindex app\nsettings app",
      `"index"`,
      {},
    ],
    // `handlers` names `format`, which names `Store`, so the order of settings.js (store.js, then format.js) looks safer.
    [
      "PrecedesSharedFilesInImportCycle",
      {
        "/store.js": /* js */ `
          import { format } from "./format.js";
          const NAME = globalThis.APP.name;
          console.log("store");
          export class Store { name = NAME; toString() { return format(this); } }
        `,
        "/format.js": /* js */ `
          import { Store } from "./store.js";
          export function format(value) { return value instanceof Store ? value.name : String(value); }
          globalThis.handlers = { format };
          console.log("format");
        `,
        "/settings.js": `import "./format.js";\n` + setupBeforeShared["/settings.js"],
      },
      "format\nstore\nindex app\nsettings app",
      `"index"`,
      {},
    ],
    [
      "ImportedByOtherFile",
      {
        "/index.js": `import "./main.js"; console.log("index");`,
        "/main.js": setupBeforeShared["/index.js"].replace(`"index"`, `"main"`),
      },
      "main app\nindex\nsettings app",
      `"main"`,
      {},
    ],
    // The import of a type prints nothing.
    [
      "HasTypeImport",
      {
        "/index.ts": setupBeforeShared["/index.js"].replace("./setup.js", "./setup.ts"),
        "/setup.ts": `import { Config } from "./types";\nglobalThis.APP = { name: "app" } as Config;`,
        "/types.ts": `export interface Config { name: string }`,
      },
      "index app\nsettings app",
      `"index"`,
      { entryPoints: ["/index.ts"] },
    ],
    [
      "HasImportCallOfExternalModule",
      { "/setup.js": `globalThis.APP = { name: "app" }; globalThis.ext = () => import("ext");` },
      "index app\nsettings app",
      `"index"`,
      { external: ["ext"], target: "browser" },
    ],
    [
      "RequiresSplitModule",
      {
        "/setup.js": `export {}; globalThis.APP = { name: "app" }; require("./required.js");`,
        "/required.js": `console.log("required"); export const r = 1;`,
      },
      "required\nindex app\nsettings app",
      `"index"`,
      {},
    ],
    // font.woff2 is a file of index.js that stays there. It runs nothing, and setup.js does not import it.
    [
      "FollowsStylesheetWithAsset",
      {
        "/index.js": `import "./globals.css";\n` + setupBeforeShared["/index.js"],
        "/globals.css": `@font-face { font-family: "f"; src: url("./font.woff2"); }`,
        "/font.woff2": "a font",
      },
      "index app\nsettings app",
      `"index"`,
      { target: "browser", loader: { ".woff2": "file" } },
    ],
    // A builtin module has no side effects, so it has no place in the order.
    ...(["bun", "node"] as const).map(
      target =>
        [
          "FollowsBuiltinModule/" + target,
          { "/index.js": `import fs from "node:fs";\n` + setupBeforeShared["/index.js"] + `console.log(typeof fs);` },
          "index app\nobject\nsettings app",
          `"index"`,
          { target },
        ] as const,
    ),
    // meta.js stays in index.js, behind store.js. setup.js ran ahead of it, and still does.
    [
      "PrecedesFileThatStays",
      {
        "/index.js": setupBeforeShared["/index.js"].replace(
          `import "./setup.js";`,
          `import "./setup.js"; import "./meta.js";`,
        ),
        "/meta.js": `console.log("meta", typeof import.meta.url);`,
      },
      "meta string\nindex app\nsettings app",
      `"meta"`,
      {},
    ],
    // ext loads ahead of all of index.js, where late.js stays, behind shared-late.js.
    [
      "PrecedesExternalImportBehindSharedCode",
      {
        "/index.js": setupBeforeShared["/index.js"] + `import "ext"; import "./late.js"; import "./shared-late.js";`,
        "/late.js": `console.log("late", globalThis.EXT);`,
        "/shared-late.js": `console.log("shared-late");`,
        "/settings.js": `import "./shared-late.js";\n` + setupBeforeShared["/settings.js"],
      },
      "shared-late\next\nlate 1\nindex app\nsettings app",
      `"late"`,
      { external: ["ext"] },
    ],
    // Neither loads a file, so setup.js cannot tell where it is, and nothing runs ahead of it.
    [
      "HasRequireOfMissingFile",
      {
        "/setup.js": `export {}; try { require("./missing.js"); } catch { console.log("missing"); } globalThis.APP = { name: "app" };`,
      },
      "missing\nindex app\nsettings app",
      `"index"`,
      { target: "browser" },
    ],
    [
      "FollowsDisabledImport",
      {
        "/index.js": `import "fs";\n` + setupBeforeShared["/index.js"] + `console.log(typeof import.meta.url);`,
        "/package.json": `{ "browser": { "fs": false } }`,
      },
      "index app\nstring\nsettings app",
      `"index"`,
      { target: "browser" },
    ],
    // The walk of index.js goes through the package to b.js, which only admin.js loads.
    [
      "OtherEntryLoadsOtherFileOfPackage",
      {
        "/index.js": `import { a } from "pure"; console.log(a);\n` + setupBeforeShared["/index.js"],
        "/admin.js": `import { b } from "pure"; console.log(b);`,
        "/node_modules/pure/package.json": `{ "name": "pure", "sideEffects": false }`,
        "/node_modules/pure/index.js": `export * from "./a.js"; export * from "./b.js";`,
        "/node_modules/pure/a.js": `export const a = "a";`,
        "/node_modules/pure/b.js": `export const b = "b";`,
      },
      "a\nindex app\nsettings app",
      `"index"`,
      { entryPoints: ["/index.js", "/admin.js"] },
    ],
    ["WithMinChunkSize", {}, "index app\nsettings app", `"index"`, { minChunkSize: 1024 * 1024 }],
    // The package drops its import of b.js, which nothing uses. No module loads there.
    [
      "ImportsFromBarrelBehindSharedCode",
      {
        "/index.js": `import "./early.js";\n` + setupBeforeShared["/index.js"],
        "/early.js": `console.log("early");`,
        "/setup.js": `import { a } from "barrel"; globalThis.APP = { name: a };`,
        "/settings.js": `import "./early.js";\n` + setupBeforeShared["/settings.js"],
        "/node_modules/barrel/package.json": `{ "name": "barrel", "sideEffects": false }`,
        "/node_modules/barrel/index.js": `export { a } from "./a.js"; export { b } from "./b.js";`,
        "/node_modules/barrel/a.js": `export const a = "app";`,
        "/node_modules/barrel/b.js": `export const b = "b";`,
      },
      "early\nindex app\nsettings app",
      `"index"`,
      {},
    ],
    // The only import of setup.js ahead of store.js is in a file that tree shaking drops.
    [
      "ImportedAheadOfSharedCodeByDroppedFile",
      {
        "/index.js": /* js */ `
          import "pure/x.js";
          import { Store } from "./store.js";
          import "./setup.js";
          console.log("index", new Store().name);
          import("./settings.js");
        `,
        "/node_modules/pure/package.json": `{ "name": "pure", "sideEffects": false }`,
        "/node_modules/pure/x.js": `import "../../setup.js"; export const unused = 1;`,
      },
      "index app\nsettings app",
      `"index"`,
      {},
    ],
    // index.js runs what it imports itself. Its file goes along when one of these must run ahead of the shared code.
    [
      "FollowsCommonJSPackage",
      { ...sharedPackage, "/index.js": `import "shared";\n` + setupBeforeShared["/index.js"] },
      "shared\nindex app\nsettings app",
      undefined,
      {},
    ],
    [
      "IsCommonJS",
      {
        "/index.js": setupBeforeShared["/index.js"].replace("./setup.js", "./setup.cjs"),
        "/setup.cjs": `globalThis.APP = { name: "app" };`,
      },
      "index app\nsettings app",
      undefined,
      {},
    ],
    [
      "FollowsExternalPackage",
      {
        "/index.js": `import "ext";\n` + setupBeforeShared["/index.js"],
        "/setup.js": `globalThis.APP = { name: "app" + globalThis.EXT };`,
      },
      "ext\nindex app1\nsettings app1",
      undefined,
      { external: ["ext"] },
    ],
    [
      "IsExternalPackage",
      {
        "/index.js": setupBeforeShared["/index.js"].replace("./setup.js", "ext"),
        "/store.js": `const NAME = "app" + globalThis.EXT; export class Store { name = NAME; }`,
      },
      "ext\nindex app1\nsettings app1",
      undefined,
      { external: ["ext"] },
    ],
    [
      "ImportsEntryFile",
      { "/setup.js": `import "./index.js"; globalThis.APP = { name: "app" };` },
      "index app\nsettings app",
      undefined,
      {},
    ],
  ] as const) {
    itBundled("splitting/EntryFileRunsBeforeSharedCode/" + name, {
      files: { ...setupBeforeShared, ...files },
      runtimeFiles: { "/out/node_modules/ext/index.js": `console.log("ext"); globalThis.EXT = 1;` },
      entryPoints: ["/index.js"],
      splitting: true,
      target: "bun",
      outdir: "/out",
      format: "esm",
      ...options,
      onAfterBundle(api) {
        noChunkImportsIndex(api);
        expect(outputsWith(api, entryFile ?? `"index"`)).toEqual([
          entryFile ? "index.js" : chunkContaining(api, "class Store"),
        ]);
      },
      run: { file: "/out/index.js", stdout },
    });
  }
  itBundled("splitting/EntrySetupImportsRunInOrderBeforeSharedCode", {
    files: {
      ...setupBeforeShared,
      "/index.js": /* js */ `
        import { name } from "./setup.js";
        import { Store } from "./store.js";
        import "ext";
        import "shared";
        import "./after.js";
        console.log("index", new Store().name, name, import.meta.main);
        import("./settings.js");
      `,
      "/setup.js": /* js */ `
        import { prefix } from "./util.js";
        import "./setup.css";
        export const name = prefix + "app";
        globalThis.APP = { name };
        console.log("setup");
      `,
      "/setup.css": `.setup { color: red }`,
      "/util.js": `console.log("util"); export const prefix = "the ";`,
      "/after.js": `console.log("after", globalThis.EXT);`,
      ...sharedPackage,
    },
    runtimeFiles: { "/out/node_modules/ext/index.js": `console.log("ext"); globalThis.EXT = 1;` },
    external: ["ext"],
    entryPoints: ["/index.js"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    onAfterBundle: noChunkImportsIndex,
    run: {
      file: "/out/index.js",
      stdout: "util\nsetup\next\nshared\nafter 1\nindex the app the app true\nsettings the app",
    },
  });
  // The `import` of such a package counts where it is, not where its binding is used.
  itBundled("splitting/PackageWithoutSideEffectsRunsBeforeEntrySetupImport", {
    files: {
      ...setupBeforeShared,
      "/index.js": /* js */ `
        import { registry } from "pure";
        import "./setup.js";
        import { Store } from "./store.js";
        console.log("index", new Store().name, registry.size);
        import("./settings.js");
      `,
      "/setup.js": `globalThis.REGISTRY.set("a", 1); globalThis.APP = { name: "app" };`,
      "/node_modules/pure/package.json": `{ "name": "pure", "sideEffects": false }`,
      "/node_modules/pure/index.js": `export * from "./registry.js";`,
      "/node_modules/pure/registry.js": `export const registry = (globalThis.REGISTRY ??= new Map());`,
    },
    entryPoints: ["/index.js"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    run: { file: "/out/index.js", stdout: "index app 1\nsettings app" },
  });
  // The namespace of a.js names x.js, which a.js imports behind store.js.
  itBundled("splitting/FileThatEntryReexportsBehindSharedCodeStaysBehindIt", {
    files: {
      "/index.js": /* js */ `
        import "./setup.js";
        import * as a from "./a.js";
        console.log("index", Object.keys(a).join());
        import("./settings.js");
      `,
      "/setup.js": `console.log("setup");`,
      "/a.js": `import "./store.js"; export { x } from "./x.js";`,
      "/x.js": `console.log("x", globalThis.APP); export const x = 1;`,
      "/store.js": `globalThis.APP = 1; console.log("store");`,
      "/settings.js": `import "./store.js"; console.log("settings");`,
    },
    entryPoints: ["/index.js"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    run: { file: "/out/index.js", stdout: "setup\nstore\nx 1\nindex x\nsettings" },
  });
  // shared.js has no side effects, so --min-chunk-size could fold its chunk into the chunk of the package, which admin.js loads too.
  itBundled("splitting/MinChunkSizeKeepsEntryFilesFromOtherEntry", {
    files: {
      "/index.js": /* js */ `
        import "./setup.js";
        import { value } from "./shared.js";
        import pkg from "pkg";
        console.log("index", value, pkg);
        import("./settings.js");
      `,
      "/setup.js": `console.log("setup"); globalThis.APP = 1;`,
      "/shared.js": `export const value = typeof APP;`,
      "/settings.js": `import { value } from "./shared.js"; import pkg from "pkg"; console.log("settings", value, pkg);`,
      "/admin.js": `import pkg from "pkg"; console.log("admin", pkg);`,
      // Padded, so that admin.js could afford the fold.
      "/node_modules/pkg/index.js": `module.exports = "pkg"; // ${Buffer.alloc(8 * 1024, "padding ").toString()}`,
    },
    entryPoints: ["/index.js", "/admin.js"],
    splitting: true,
    minChunkSize: 1024 * 1024,
    target: "bun",
    outdir: "/out",
    format: "esm",
    run: [
      { file: "/out/index.js", stdout: "setup\nindex number pkg\nsettings number pkg" },
      { file: "/out/admin.js", stdout: "admin pkg" },
    ],
  });
  // `require()` resolves from the chunk of the runtime, which stays in index.js while index.js uses it.
  for (const target of ["bun", "node"] as const) {
    itBundled("splitting/EntryFileRequiresFromItsDirectory/" + target, {
      files: {
        ...setupBeforeShared,
        "/index.js":
          setupBeforeShared["/index.js"] + `console.log(require("./plugins/" + globalThis.APP.name + ".cjs"));`,
      },
      runtimeFiles: { "/out/plugins/app.cjs": `module.exports = "plugin";` },
      entryPoints: ["/index.js"],
      chunkNaming: "chunks/[name]-[hash].[ext]",
      splitting: true,
      target,
      outdir: "/out",
      format: "esm",
      run: { file: "/out/index.js", stdout: "index app\nplugin\nsettings app" },
    });
  }
  // Node takes a .js file without `import` or `export` for CommonJS, which is not strict.
  itBundled("splitting/ChunkWithoutExportsIsAnESModule", {
    files: {
      "/index.js": `import "./setup.js"; import "./shared.js"; import("./lazy.js");`,
      "/setup.js": `console.log("setup", (function () { return this; })());`,
      "/shared.js": `console.log("shared");`,
      "/lazy.js": `import "./shared.js"; console.log("lazy");`,
    },
    entryPoints: ["/index.js"],
    splitting: true,
    target: "node",
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      api.expectFile("/out/" + chunkContaining(api, `"shared"`)).toMatch(/export\s*\{\s*\}/);
    },
    run: { file: "/out/index.js", stdout: "setup undefined\nshared\nlazy" },
  });
  // setup.js stays in index.js, and util.js runs nothing, so it has no reason to move.
  itBundled("splitting/EntryFileThatOnlyDeclaresStaysWithFileThatStays", {
    files: {
      ...setupBeforeShared,
      "/index.js": `import { helper } from "./util.js"; helper();\n` + setupBeforeShared["/index.js"],
      "/util.js": `export function helper() {}`,
      "/setup.js": `globalThis.APP = { name: import.meta.file };`,
    },
    entryPoints: ["/index.js"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      expect(outputsWith(api, "function helper")).toEqual(["index.js"]);
    },
  });
  // In the chunk of store.js, setup.js would change more than its order with store.js. So it stays in index.js.
  for (const [name, files, options] of [
    ["ReadsImportMeta", { "/setup.js": `globalThis.APP = { name: import.meta.file };` }, {}],
    // logo.png is a file of index.js, with the path of the asset in it.
    [
      "ImportsAsset",
      {
        "/setup.js": `import logo from "./logo.png"; globalThis.APP = { name: logo };`,
        "/logo.png": "an image",
      },
      { loader: { ".png": "file" } },
    ],
    // Each resolves at runtime, from the file that holds it.
    [
      "HasImportCallWithComputedSpecifier",
      {
        "/setup.js": `globalThis.APP = { name: "app" }; globalThis.load = lang => import("./locales/" + lang + ".js");`,
      },
      {},
    ],
    [
      "HasImportCallWithOptionsThatRunCode",
      {
        "/setup.js": `globalThis.APP = { name: "app" }; globalThis.load = () => import("./settings.js", globalThis.opts);`,
      },
      {},
    ],
    [
      "HasImportCallWithComputedSpecifierAndOptionsThatRunCode",
      {
        "/setup.js": `globalThis.APP = { name: "app" }; globalThis.load = lang => import("./locales/" + lang + ".js", globalThis.opts);`,
      },
      {},
    ],
    [
      "HasRequireWithComputedSpecifier",
      { "/setup.js": `export {}; globalThis.APP = { name: "app" }; globalThis.load = lang => require("./" + lang);` },
      {},
    ],
    [
      "HasRequireResolveWithComputedSpecifier",
      {
        "/setup.js": `export {}; globalThis.APP = { name: "app" }; globalThis.at = lang => require.resolve("./" + lang);`,
      },
      {},
    ],
    [
      "ImportsRelativeExternalFile",
      { "/setup.js": `import "./local.js"; globalThis.APP = { name: "app" };` },
      { external: ["*local.js"] },
    ],
    // plugin.js can be there at runtime.
    [
      "HasImportCallOfMissingFile",
      {
        "/setup.js": `globalThis.APP = { name: "app" }; globalThis.load = () => import("./plugin.js").catch(() => null);`,
      },
      {},
    ],
    [
      "ImportsExternalDirectory",
      { "/setup.js": `import ".."; globalThis.APP = { name: "app" };` },
      { external: [".."] },
    ],
    [
      "HasImportCallOfRelativeExternalFile",
      { "/setup.js": `globalThis.APP = { name: "app" }; globalThis.load = () => import("../local.js");` },
      { external: ["*local.js"] },
    ],
    // The code that it evaluates can hold an `import()`.
    ["HasDirectEval", { "/setup.js": `export const name = eval("'app'"); globalThis.APP = { name };` }, {}],
    // setup.js needs the runtime, which stays in index.js: its `__require` resolves from there.
    [
      "UsesRuntimeThatHoldsRequire",
      {
        "/index.js": setupBeforeShared["/index.js"] + `globalThis.load = name => require("./plugins/" + name);`,
        "/setup.js": `import app from "./app.cjs"; globalThis.APP = app;`,
        "/app.cjs": `module.exports = { name: "app" };`,
      },
      {},
    ],
    // index.js and lazy.js share the runtime alone.
    [
      "NoSharedCodeRuns",
      {
        "/index.js": `import "./setup.js"; { using x = { [Symbol.dispose]() {} }; } import("./lazy.js");`,
        "/lazy.js": `{ using x = { [Symbol.dispose]() {} }; } console.log("lazy");`,
      },
      { target: "node" },
    ],
    [
      "FollowsFileThatStays",
      {
        "/index.js": `import "./meta.js";\n` + setupBeforeShared["/index.js"],
        "/meta.js": `console.log(import.meta.url);`,
      },
      {},
    ],
    // index.js reads import.meta, so it stays, with what it runs ahead of setup.js.
    [
      "FollowsCommonJSFileOfFileThatStays",
      {
        "/index.js": `import "./first.cjs";\n` + setupBeforeShared["/index.js"] + `console.log(import.meta.main);`,
        "/first.cjs": `console.log("first");`,
      },
      {},
    ],
    [
      "FollowsExternalImportOfFileThatStays",
      { "/index.js": `import "ext";\n` + setupBeforeShared["/index.js"] + `console.log(import.meta.main);` },
      { external: ["ext"] },
    ],
    // store.js starts the package too. In its chunk, ext would load ahead of the package.
    [
      "FollowsExternalImportBehindCommonJSPackage",
      {
        ...sharedPackage,
        "/index.js": `import "shared"; import "ext";\n` + setupBeforeShared["/index.js"],
        "/store.js": `import "shared";\n` + setupBeforeShared["/store.js"],
      },
      { external: ["ext"] },
    ],
    // In the chunk of store.js and late.js, ext would load ahead of store.js.
    [
      "FollowsExternalImportBehindSharedCode",
      {
        "/index.js": /* js */ `
          import { Store } from "./store.js";
          import "ext";
          import "./setup.js";
          import "./late.js";
          console.log("index", new Store().name);
          import("./settings.js");
        `,
        "/store.js": `console.log("store"); export class Store { name = "s"; }`,
        "/late.js": `console.log("late");`,
        "/settings.js": `import "./late.js";\n` + setupBeforeShared["/settings.js"],
      },
      { external: ["ext"] },
    ],
    [
      "FollowsSharedCode",
      {
        "/index.js": /* js */ `
          import { Store } from "./store.js";
          import "./setup.js";
          console.log("index", new Store().name);
          import("./settings.js");
        `,
        "/store.js": `console.log("store"); export class Store { name = "s"; }`,
      },
      {},
    ],
    // The chunk that admin.js shares has one place among the imports of index.js.
    [
      "FileSharedWithOtherEntry",
      {
        "/index.js": `import { has } from "./has.js"; console.log(has);\n` + setupBeforeShared["/index.js"],
        "/admin.js": `import { has } from "./has.js"; console.log(has);`,
        "/has.js": `export const has = typeof APP !== "undefined";`,
      },
      { entryPoints: ["/index.js", "/admin.js"] },
    ],
    [
      "FileOfOtherEntry",
      { "/index.js": setupBeforeShared["/index.js"] + `import "./other.js";`, "/other.js": `console.log("other");` },
      { entryPoints: ["/index.js", "/other.js"] },
    ],
    [
      "RequireOfSplitModule",
      {
        "/index.js": setupBeforeShared["/index.js"] + `import "./required.js";`,
        "/store.js": setupBeforeShared["/store.js"] + `require("./required.js");`,
        "/required.js": `console.log("required"); export const r = 1;`,
      },
      {},
    ],
    ["EntryHasExports", { "/index.js": setupBeforeShared["/index.js"] + `export const x = 1;` }, {}],
    // index.js would go along with setup.js, which has to follow the package. In the other chunk it is not the main module.
    [
      "EntryAsksIfItIsMain",
      {
        ...sharedPackage,
        "/index.js":
          `import "shared";\n` + setupBeforeShared["/index.js"] + `if (require.main === module) console.log("main");`,
      },
      {},
    ],
    [
      "EntryAsksIfItIsNotMain",
      {
        ...sharedPackage,
        "/index.js":
          `import "shared";\n` +
          setupBeforeShared["/index.js"] +
          `if (require.main !== module) console.log("not main");`,
      },
      {},
    ],
    // The chunk of an `import()` target imports the shared chunk. While a file there awaits that target, neither finishes.
    ["HasTopLevelAwait", { "/setup.js": `globalThis.APP = { name: "app" }; await 0;` }, {}],
    [
      "ImportsFileWithTopLevelAwait",
      { "/setup.js": `import "./wait.js"; globalThis.APP = { name: "app" };`, "/wait.js": `await 0;` },
      {},
    ],
    // `__chunks()` is in index.js. An `import()` that runs ahead of it gets no `modulepreload` links.
    [
      "HasImportCallInBrowserBuild",
      {
        "/setup.js": `globalThis.APP = { name: "app" }; const load = () => import("./tools.js"); globalThis.tools = load();`,
        "/tools.js": `console.log("tools");`,
      },
      { target: "browser" },
    ],
    // index.js has an `import()` too, so it cannot go along with setup.js, which has to follow the package.
    [
      "FollowsCommonJSPackageInBrowserBuild",
      { ...sharedPackage, "/index.js": `import "shared";\n` + setupBeforeShared["/index.js"] },
      { target: "browser" },
    ],
  ] as const) {
    itBundled("splitting/EntrySetupImportStaysInEntryFile/" + name, {
      files: { ...setupBeforeShared, ...files },
      entryPoints: ["/index.js"],
      splitting: true,
      target: "bun",
      outdir: "/out",
      format: "esm",
      ...options,
      onAfterBundle(api) {
        expect(outputsWith(api, "globalThis.APP = ")).toEqual(["index.js"]);
      },
    });
  }

  // https://github.com/oven-sh/bun/issues/50184
  // entry.ts is still evaluating when the `import()` that it awaits links, so no chunk imports its chunk, whatever its
  // name is. What it shares with lazy.ts is in a hashed chunk, and setup.ts goes there too, ahead of shared.ts.
  const awaitingEntry = {
    "/entry.ts": /* ts */ `
      import "./setup.ts";
      import { value } from "./shared.ts";
      if (process.argv[2] === "plain") console.log(value);
      else console.log((await import("./lazy.ts")).value);
    `,
    "/setup.ts": `(globalThis as any).config = { message: "ready" };`,
    "/shared.ts": `export const value: string = (globalThis as any).config.message;`,
    "/lazy.ts": `export { value } from "./shared.ts";`,
  };
  for (const [name, runtime, options] of [
    ["bun", "bun", { target: "bun" }],
    ["node", "node", { target: "node" }],
    ["browser", "bun", { target: "browser" }],
    ["HashedEntry", "bun", { target: "bun", entryNaming: "[name].entry-[hash].[ext]" }],
  ] as const) {
    itBundled("splitting/AwaitingEntrySetupImportRunsBeforeSharedCode/" + name, {
      files: awaitingEntry,
      entryPoints: ["/entry.ts"],
      splitting: true,
      outdir: "/out",
      format: "esm",
      ...options,
      onAfterBundle(api) {
        const entry = jsFilesIn(api).find(f => f === "entry.js" || f.startsWith("entry.entry-"))!;
        const shared = chunkContaining(api, ".config.message");
        expect(jsFilesIn(api)).toHaveLength(3);
        expect(shared).not.toBe(entry);
        expect(outputsWith(api, "globalThis.config = ")).toEqual([shared]);
        noChunkImports(api, entry.replace(/\.js$/, ""));
        launchHashedEntry(api, "entry");
      },
      // What the unbundled program prints.
      run: [
        { file: "/out/entry.js", args: ["plain"], stdout: "ready", runtime },
        { file: "/out/entry.js", stdout: "ready", runtime },
      ],
    });
  }
  // The code that each `import()` target shares with entry.js is in one chunk, in the order of entry.js.
  itBundled("splitting/AwaitingEntrySetupImportRunsBetweenSharedFiles", {
    files: {
      "/entry.js": /* js */ `
        import "./a1.js";
        import "./b.js";
        import "./setup.js";
        import "./a2.js";
        await import("./lazy-a.js");
        await import("./lazy-b.js");
        console.log(globalThis.log.join());
      `,
      "/setup.js": `globalThis.log.push("setup");`,
      "/a1.js": `(globalThis.log ||= []).push("a1"); export const a1 = 1;`,
      "/a2.js": `globalThis.log.push("a2"); export const a2 = 1;`,
      "/b.js": `globalThis.log.push("b"); export const b = 1;`,
      "/lazy-a.js": `import { a1 } from "./a1.js"; import { a2 } from "./a2.js"; export const a = a1 + a2;`,
      "/lazy-b.js": `import { b } from "./b.js"; export const lazyB = b;`,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      expect(jsOutputs(api)).toEqual(["entry.js", "entry.js", "lazy-a.js", "lazy-b.js"]);
      noChunkImports(api, "entry");
    },
    run: { file: "/out/entry.js", stdout: "a1,b,setup,a2" },
  });
  // Without a file to move, the chunks of an entry point with a top-level await stay as they are.
  itBundled("splitting/AwaitingEntryKeepsSharedChunksApartWhenNoFileMoves", {
    files: {
      "/entry.js": /* js */ `
        import { a } from "./a.js";
        import { b } from "./b.js";
        await import("./lazy-a.js");
        await import("./lazy-b.js");
        console.log("entry", a, b);
      `,
      "/a.js": `console.log("a"); export const a = "a";`,
      "/b.js": `console.log("b"); export const b = "b";`,
      "/lazy-a.js": `import { a } from "./a.js"; console.log(a + "!");`,
      "/lazy-b.js": `import { b } from "./b.js"; console.log(b + "!");`,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      expect(jsOutputs(api)).toEqual(["entry.js", "entry.js", "entry.js", "lazy-a.js", "lazy-b.js"]);
    },
    run: { file: "/out/entry.js", stdout: "a\nb\na!\nb!\nentry a b" },
  });
  // A page loads app.ts, which has the top-level await. setup.ts moves out of the chunk of the page.
  itBundled("splitting/AwaitingScriptOfPageSetupImportRunsBeforeSharedCode", {
    files: {
      ...awaitingEntry,
      "/index.html": `<!DOCTYPE html><html><head><script type="module" src="./entry.ts"></script></head><body></body></html>`,
    },
    entryPoints: ["/index.html"],
    splitting: true,
    outdir: "/out",
    onAfterBundle(api) {
      const html = api.readFile("/out/index.html");
      const script = html.match(/<script type="module" crossorigin src="\.\/([^"]+)">/)![1];
      const preloaded = [...html.matchAll(/<link rel="modulepreload" crossorigin href="\.\/([^"]+)">/g)].map(m => m[1]);
      const shared = chunkContaining(api, ".config.message");
      expect(jsFilesIn(api)).toHaveLength(3);
      expect(shared).not.toBe(script);
      expect(preloaded).toEqual([shared]);
      expect(outputsWith(api, "globalThis.config = ")).toEqual([shared]);
      api.writeFile("/out/run.js", `await import("./${script}");`);
    },
    run: [
      { file: "/out/run.js", args: ["plain"], stdout: "ready" },
      { file: "/out/run.js", stdout: "ready" },
    ],
  });
  // entry.ts itself starts the CommonJS package, where it imports it, and entry.ts cannot leave its chunk.
  itBundled("splitting/AwaitingEntrySetupPackageRunsBeforeSharedCode", {
    todo: true,
    files: {
      ...awaitingEntry,
      "/entry.ts": awaitingEntry["/entry.ts"].replace("./setup.ts", "setup"),
      "/node_modules/setup/index.js": `globalThis.config = { message: "ready" }; module.exports = {};`,
    },
    entryPoints: ["/entry.ts"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    run: { file: "/out/entry.js", args: ["plain"], stdout: "ready" },
  });
  // Node loads the imports of a chunk before the chunks that it imports run, and Bun loads an import where it is.
  itBundled("splitting/AwaitingEntryExternalSetupPackageRunsBeforeSharedCode", {
    todo: true,
    files: { ...awaitingEntry, "/entry.ts": awaitingEntry["/entry.ts"].replace("./setup.ts", "setup") },
    runtimeFiles: { "/out/node_modules/setup/index.js": `globalThis.config = { message: "ready" };` },
    entryPoints: ["/entry.ts"],
    external: ["setup"],
    splitting: true,
    target: "node",
    outdir: "/out",
    format: "esm",
    run: { file: "/out/entry.js", args: ["plain"], stdout: "ready", runtime: "node" },
  });
  // The package loads a builtin module with `require()`, so the runtime stays in index.js, and so does the file that starts the package.
  itBundled("splitting/EntrySetupPackageThatRequiresBuiltinRunsBeforeSharedCode", {
    todo: true,
    files: {
      ...setupBeforeShared,
      "/index.js": setupBeforeShared["/index.js"].replace("./setup.js", "setup"),
      "/node_modules/setup/index.js": `const { sep } = require("node:path"); globalThis.APP = { name: "app" + sep.length };`,
    },
    entryPoints: ["/index.js"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    run: { file: "/out/index.js", stdout: "index app1\nsettings app1" },
  });
  // Past 127 chunks, the sets that this pass keeps per chunk are on the heap.
  // The `import()` calls load in no fixed order, so entry.js prints once all of them have.
  itBundled("splitting/ManyImportCallTargets", {
    files: {
      "/entry.js": /* js */ `
        const loaded = Promise.all([${Array.from({ length: 130 }, (_, i) => `import("./p${i}.js")`).join(", ")}]);
        loaded.then(() => console.log("entry", globalThis.count, globalThis.shared.sort().join()));
      `,
      ...Object.fromEntries(
        Array.from({ length: 130 }, (_, i) => [
          `/p${i}.js`,
          i < 128
            ? `globalThis.count = (globalThis.count ?? 0) + 1;`
            : `import { s } from "./s.js"; (globalThis.shared ??= []).push(s + ${i});`,
        ]),
      ),
      "/s.js": `export const s = "shared";`,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      expect(jsFilesIn(api)).toHaveLength(132);
    },
    run: { file: "/out/entry.js", stdout: "entry 128 shared128,shared129" },
  });
  // index.js has a top-level await, so settings.js does not count as a loader of the chunk of index.js. It loads the
  // chunk of store.js, which holds setup.js now. Next to that, it can afford helper.js too.
  itBundled("splitting/MinChunkSizeCountsEntrySetupImportInChunkThatHoldsIt", {
    files: {
      ...setupBeforeShared,
      "/index.js": /* js */ `
        import "./setup.js";
        import { Store } from "./store.js";
        console.log("index", new Store().name);
        await import("./settings.js");
        await import("./a.js");
        await import("./b.js");
      `,
      "/setup.js": setupBeforeShared["/setup.js"] + `// ${Buffer.alloc(64 * 1024, "padding ").toString()}`,
      "/a.js": `import { Store } from "./store.js"; import { helper } from "./helper.js"; console.log("a", new Store().name, helper());`,
      "/b.js": `import { Store } from "./store.js"; import { helper } from "./helper.js"; console.log("b", new Store().name, helper());`,
      "/helper.js": `export function helper() { return "helper ${Buffer.alloc(256, "x").toString()}".length; }`,
    },
    entryPoints: ["/index.js"],
    splitting: true,
    minChunkSize: 1024 * 1024,
    target: "bun",
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      const shared = chunkContaining(api, "class Store");
      expect(outputsWith(api, "globalThis.APP = ")).toEqual([shared]);
      expect(outputsWith(api, "function helper")).toEqual([shared]);
    },
    run: { file: "/out/index.js", stdout: "index app\nsettings app\na app 263\nb app 263" },
  });
  // setup.js moves into the chunk of store.js, which the walk of index.js lays out. That walk does not reach a.js and
  // b.js, which import each other, so --min-chunk-size leaves them in a chunk that the walk of settings.js lays out.
  itBundled("splitting/MinChunkSizeKeepsImportCycleOutOfChunkWithEntrySetupImport", {
    files: {
      ...setupBeforeShared,
      "/index.js": /* js */ `
        import "./setup.js";
        import { Store } from "./store.js";
        console.log("index", new Store().name);
        import("./settings.js").then(() => import("./other.js"));
      `,
      // Padded, so that index.js can afford the fold.
      "/store.js": setupBeforeShared["/store.js"] + `// ${Buffer.alloc(32 * 1024, "padding ").toString()}`,
      "/settings.js": /* js */ `
        import { Store } from "./store.js";
        import { a } from "./a.js";
        console.log("settings", new Store().name, JSON.stringify(a));
      `,
      "/other.js": `import { a } from "./a.js"; console.log("other", JSON.stringify(a));`,
      "/a.js": `import { b } from "./b.js"; export const a = [b];`,
      "/b.js": `import { a } from "./a.js"; export const b = 1; export const getA = () => a;`,
    },
    entryPoints: ["/index.js"],
    splitting: true,
    minChunkSize: 1024 * 1024,
    target: "bun",
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      expect(outputsWith(api, "globalThis.APP = ")).toEqual([chunkContaining(api, "class Store")]);
    },
    run: { file: "/out/index.js", stdout: "index app\nsettings app [1]\nother [1]" },
  });
  // boot.js awaits cfg.js, whose chunk imports the chunk of shared.js. In that chunk, boot.js would wait on itself.
  itBundled("splitting/EntrySetupImportThatAwaitsImportCallStaysInEntryFile", {
    files: {
      "/entry.js": /* js */ `
        import "./boot.js";
        import { base } from "./shared.js";
        console.log("entry", base, globalThis.config.message);
      `,
      "/boot.js": `globalThis.config = (await import("./cfg.js")).cfg;`,
      "/cfg.js": `import { base } from "./shared.js"; export const cfg = { message: base + "ready" };`,
      "/shared.js": `console.log("shared"); export const base = "b:";`,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      expect(outputsWith(api, "globalThis.config = ")).toEqual(["entry.js"]);
      noChunkImports(api, "entry");
    },
    run: { file: "/out/entry.js", stdout: "shared\nentry b: b:ready" },
  });
  // shared.js is in the chunk that entry.js and both targets import. It awaits lazy2.js, whose chunk imports that chunk
  // back, so nothing else joins it: lazy2.js would wait on a chunk that waits on lazy2.js.
  itBundled("splitting/TopLevelAwaitInSharedFileKeepsChunksApart", {
    files: {
      "/entry.js": /* js */ `
        import { s } from "./shared.js";
        console.log("entry", s);
        console.log("lazy", (await import("./lazy.js")).s);
      `,
      "/lazy.js": `export { s } from "./shared.js";`,
      "/lazy2.js": `import { x } from "./x.js"; export const v = "v:" + x;`,
      "/shared.js": /* js */ `
        import { x } from "./x.js";
        const m = await import("./lazy2.js");
        export const s = x + "|" + m.v;
      `,
      "/x.js": `console.log("x"); export const x = "x";`,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      expect(jsOutputs(api)).toEqual(["entry.js", "entry.js", "entry.js", "lazy.js", "lazy2.js"]);
      expect(chunkContaining(api, `"x"`)).not.toBe(chunkContaining(api, "await import("));
    },
    run: { file: "/out/entry.js", stdout: "x\nentry x|v:x\nlazy x|v:x" },
  });
  // No chunk loads under the same conditions as shared.ts, so setup.ts has no chunk to move to.
  itBundled("splitting/EntrySetupImportRunsBeforeCodeSharedWithOtherEntry", {
    todo: true,
    files: {
      ...awaitingEntry,
      "/entry.ts": `import "./setup.ts"; import { value } from "./shared.ts"; console.log(value);`,
      "/other.ts": `import { value } from "./shared.ts"; console.log("other", value);`,
    },
    entryPoints: ["/entry.ts", "/other.ts"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    run: { file: "/out/entry.js", stdout: "ready" },
  });
  itBundled("splitting/ImportCallTargetSetupImportRunsBeforeCodeSharedWithOtherTarget", {
    todo: true,
    files: {
      ...awaitingEntry,
      "/entry.ts": `const a = await import("./a.ts"); const b = await import("./b.ts"); console.log(a.value, b.value);`,
      "/a.ts": `import "./setup.ts"; export { value } from "./shared.ts";`,
      "/b.ts": `export { value } from "./shared.ts";`,
    },
    entryPoints: ["/entry.ts"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    run: { file: "/out/entry.js", stdout: "ready ready" },
  });

  itFolds("splitting/FoldsSharedIntoEntry", {
    files: {
      "/entry.js": /* js */ `
        import { shared } from './shared.js'
        import { helper } from './helper.js'
        console.log('entry', shared(), helper())
        import('./lazy.js').then(m => console.log('lazy', m.lazy()))
      `,
      "/lazy.js": /* js */ `
        import { shared } from './shared.js'
        import { helper } from './helper.js'
        export function lazy() { return shared() + helper() }
      `,
      "/shared.js": /* js */ `
        console.log('shared')
        export function shared() { return 41 }
      `,
      "/helper.js": /* js */ `
        export function helper() { return 1 }
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    pinned(api) {
      expect(jsOutputs(api)).toEqual(["entry.js", "entry.js", "lazy.js"]);
    },
    folded(api) {
      // Keyed by importers alone this is entry.js importing everything from
      // an {entry, lazy} chunk with all of the code, and lazy.js.
      expect(jsOutputs(api)).toEqual(["entry.entry.js", "lazy.js"]);
      expect(jsOutput(api, "entry.entry")).toContain("41");
      expect(jsOutput(api, "entry.entry")).not.toMatch(/^\s*import\s*[{"]/m);
      expect(jsOutput(api, "entry.entry").match(/^\s*export\b/gm)).toHaveLength(1);
      expect(jsOutput(api, "lazy")).toMatch(
        /import\s*\{\s*shared,\s*helper\s*\}\s*from "\.\/entry\.entry-[a-z0-9]{8}\.js"/,
      );
    },
    run: { file: "/out/entry.js", stdout: "shared\nentry 41 1\nlazy 42" },
  });

  // A CommonJS module shared with an import() target folds into the entry
  // like anything else: the entry chunk exports its `require_x` wrapper and
  // the lazy chunk calls it, so the body still runs once, on first use.
  itFolds("splitting/FoldsSharedCommonJSIntoEntry", {
    files: {
      "/entry.js": /* js */ `
        import './start.js'
        import { counter } from './shared.cjs'
        console.log('entry', counter())
        import('./lazy.js').then(m => console.log('lazy', m.lazy()))
      `,
      "/start.js": /* js */ `
        console.log('entry start')
      `,
      "/lazy.js": /* js */ `
        import { counter } from './shared.cjs'
        export function lazy() { return counter() }
      `,
      "/shared.cjs": /* js */ `
        console.log('shared evaluated')
        let n = 0
        module.exports = Object.assign(function () {}, { counter: () => ++n })
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    pinned(api) {
      expect(jsOutputs(api)).toEqual(["entry.js", "entry.js", "lazy.js"]);
    },
    folded(api) {
      expect(jsOutputs(api)).toEqual(["entry.entry.js", "lazy.js"]);
      expect(jsOutput(api, "lazy")).toMatch(/require_shared\s*\}\s*from "\.\/entry\.entry-[a-z0-9]{8}\.js"/);
      expect(jsOutput(api, "entry.entry")).toContain("shared evaluated");
    },
    run: { file: "/out/entry.js", stdout: "entry start\nshared evaluated\nentry 1\nlazy 2" },
  });

  // import() of a CommonJS module that the entry also requires: the module
  // lives in entry.js and the import() target chunk is
  // `export default require_x()` over the entry's wrapper.
  itFolds("splitting/FoldsDynamicallyImportedCommonJSIntoEntry", {
    files: {
      "/entry.js": /* js */ `
        import { counter } from './shared.cjs'
        console.log('entry', counter())
        import('./shared.cjs').then(m => console.log('lazy', m.default.counter()))
      `,
      "/shared.cjs": /* js */ `
        console.log('shared evaluated')
        let n = 0
        exports.counter = () => ++n
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    pinned(api) {
      expect(jsOutputs(api)).toEqual(["entry.js", "entry.js", "shared.js"]);
    },
    folded(api) {
      expect(jsOutputs(api)).toEqual(["entry.entry.js", "shared.js"]);
      expect(jsOutput(api, "shared")).toMatch(/from "\.\/entry\.entry-[a-z0-9]{8}\.js"/);
      expect(jsOutput(api, "entry.entry")).toContain("shared evaluated");
    },
    run: { file: "/out/entry.js", stdout: "shared evaluated\nentry 1\nlazy 2" },
  });

  // A binding shared across chunks carries one bundle-wide name that every
  // chunk's renamer pins; locals that already have that name (top level or
  // nested) are renamed around it and the import stays bare.
  itBundled("splitting/CrossChunkNameCollidesWithLocal", {
    files: {
      "/a.js": /* js */ `
        import { foo } from './shared.js'
        function foo2() { return 'a-foo2' }
        var local = (function () { var foo = 'nested'; return foo })()
        console.log(foo(), foo2(), local)
      `,
      "/b.js": /* js */ `
        import { foo as sharedFoo } from './shared.js'
        function foo() { return 'b-local-foo' }
        console.log(sharedFoo(), foo())
      `,
      "/shared.js": /* js */ `
        export function foo() { return 'shared' }
      `,
    },
    entryPoints: ["/a.js", "/b.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      api.expectFile("/out/a.js").toMatch(/import\s*\{\s*foo\s*\}\s*from/);
      api.expectFile("/out/b.js").toMatch(/import\s*\{\s*foo\s*\}\s*from/);
    },
    run: [
      { file: "/out/a.js", stdout: "shared a-foo2 nested" },
      { file: "/out/b.js", stdout: "shared b-local-foo" },
    ],
  });

  // Same under --minify-identifiers: the shared bindings take the shortest
  // names bundle-wide; a chunk with many hot locals of its own must not hand
  // one of those names out again, and both clauses stay free of `as`.
  itBundled("splitting/CrossChunkNameCollidesWithLocalMinified", {
    files: {
      "/a.js": /* js */ `
        import { s0, s1, s2 } from './shared.js'
        ${Array.from({ length: 80 }, (_, i) => `var l${i} = ${i}; l${i}++; l${i}++; l${i}++; l${i}++;`).join("\n")}
        console.log(s0() + s1() + s2(), ${Array.from({ length: 80 }, (_, i) => `l${i}`).join("+")})
      `,
      "/b.js": /* js */ `
        import { s0, s1, s2 } from './shared.js'
        console.log(s0() + s1() + s2())
      `,
      "/shared.js": /* js */ `
        export function s0() { return 1 }
        export function s1() { return 20 }
        export function s2() { return 300 }
      `,
    },
    entryPoints: ["/a.js", "/b.js"],
    splitting: true,
    minifyIdentifiers: true,
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      for (const f of jsFilesIn(api)) {
        const out = api.readFile("/out/" + f);
        for (const clause of out.match(/(?:import|export)\s*\{[^}]*\}/g) ?? []) expect(clause).not.toContain(" as ");
      }
    },
    run: [
      { file: "/out/a.js", stdout: `321 ${80 * 4 + (79 * 80) / 2}` },
      { file: "/out/b.js", stdout: "321" },
    ],
  });

  // Direct eval keeps every name in its scope chain as written — including a
  // CommonJS-wrapped file's top level — so the bundle-wide namer must route
  // around those names, and the shared bindings such a file declares fall
  // back to `export { name as alias }`.
  itBundled("splitting/CrossChunkNamesWithDirectEvalMinified", {
    files: {
      "/a.js": /* js */ `
        import { a, b } from './shared.js'
        var x = 'ax'
        function a2() { return 'local-a2' }
        console.log(a(), b, eval('x'), eval('a2()'))
      `,
      "/b.js": /* js */ `
        import { a, b } from './shared.js'
        console.log(a(), b)
      `,
      "/shared.js": /* js */ `
        export function a() { return 'A' }
        export var b = eval('"B"')
      `,
    },
    entryPoints: ["/a.js", "/b.js"],
    splitting: true,
    minifyIdentifiers: true,
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      api.expectFile("/out/a.js").toContain('var x = "ax"');
    },
    run: [
      { file: "/out/a.js", stdout: "A B ax local-a2" },
      { file: "/out/b.js", stdout: "A B" },
    ],
  });
  // The eval file's *import* bindings must not be pinned: the linker merges
  // them into the exporter's symbol, and a third chunk importing that symbol
  // would then print it under its source name without having reserved it.
  itBundled("splitting/DirectEvalDoesNotPinSharedExport", {
    files: {
      "/e.js": /* js */ `
        import { a } from './shared.js'
        var x = 'ex'
        console.log(a(), eval('x'))
      `,
      "/p.js": /* js */ `
        import { a, b } from './shared.js'
        ${Array.from({ length: 120 }, (_, i) => `var l${i} = ${i}; l${i}++; l${i}++; l${i}++;`).join("\n")}
        console.log(a(), b(), ${Array.from({ length: 120 }, (_, i) => `l${i}`).join("+")})
      `,
      "/q.js": /* js */ `
        import { a, b } from './shared.js'
        console.log(a(), b())
      `,
      "/shared.js": /* js */ `
        export function a() { return 'A' }
        export function b() { return 'B' }
      `,
    },
    entryPoints: ["/e.js", "/p.js", "/q.js"],
    splitting: true,
    minifyIdentifiers: true,
    outdir: "/out",
    format: "esm",
    run: [
      { file: "/out/e.js", stdout: "A ex" },
      { file: "/out/p.js", stdout: `A B ${120 * 3 + (119 * 120) / 2}` },
      { file: "/out/q.js", stdout: "A B" },
    ],
  });
  itBundled("splitting/CrossChunkNamesWithDirectEval", {
    files: {
      "/a.js": /* js */ `
        import { a, b } from './shared.js'
        var x = 'ax'
        function a2() { return 'local-a2' }
        console.log(a(), b, eval('x'), eval('a2()'))
      `,
      "/b.js": /* js */ `
        import { a, b } from './shared.js'
        console.log(a(), b)
      `,
      "/shared.js": /* js */ `
        export function a() { return 'A' }
        export var b = eval('"B"')
      `,
    },
    entryPoints: ["/a.js", "/b.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: [
      { file: "/out/a.js", stdout: "A B ax local-a2" },
      { file: "/out/b.js", stdout: "A B" },
    ],
  });

  // Two chunks that import() each other reach the same set of chunks; their
  // content hashes must still differ, or hash-only naming collides.
  itBundled("splitting/ChunkImportCycleDistinctHashes", {
    files: {
      "/a.js": /* js */ `
        export function a() { return 'a' }
        import('./b.js').then(m => console.log(a(), m.b()))
      `,
      "/b.js": /* js */ `
        export function b() { return 'b' }
        export const again = () => import('./a.js')
      `,
    },
    entryPoints: ["/a.js", "/b.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    entryNaming: "[hash].[ext]",
    onAfterBundle(api) {
      // a, b, and the modulepreload runtime both entries share.
      expect(readdirSync(api.outdir).filter(f => f.endsWith(".js"))).toHaveLength(3);
    },
  });
  // A file whose every part was tree-shaken gets no chunk: two such files
  // reached by different sets of entries used to become two empty chunks
  // with the same content hash ("Multiple files share the same output path").
  itBundled("splitting/NoChunkForFilesWithNoLiveParts", {
    files: {
      "/entry.js": `await import('./a.js'); await import('./b.js'); await import('./e.js')`,
      "/a.js": `import './c.js'; import './d.js'; console.log('a')`,
      "/b.js": `import './c.js'; import './shared.js'; console.log('b')`,
      "/e.js": `import './d.js'; console.log('e')`,
      "/c.js": `export function dead() {}`,
      // only live part is a bare import of an unwrapped file: prints nothing either
      "/d.js": `import './shared.js'; export function dead() {}`,
      "/shared.js": `console.log('shared')`,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    minifySyntax: true,
    outdir: "/out",
    chunkNaming: "chunk-[hash].[ext]",
    onAfterBundle(api) {
      // entry + the three import() targets + shared.js's chunk; nothing for c.js / d.js
      expect(readdirSync(api.outdir).filter(f => f.endsWith(".js"))).toHaveLength(5);
    },
    run: { file: "/out/entry.js", stdout: "shared\na\nb\ne" },
  });
  // An entry point with exports of its own keeps its module namespace as
  // written: shared code is not folded into it (which would add exports),
  // but the chunks that are always loaded with it still fold into one.
  itBundled("splitting/EntryWithExportsKeepsSignature", {
    files: {
      "/entry.js": /* js */ `
        import { a } from './a.js'
        import { b } from './b.js'
        export const version = a() + b()
        export const loadA = () => import('./lazy-a.js')
        export const loadB = () => import('./lazy-b.js')
      `,
      "/lazy-a.js": /* js */ `
        import { a } from './a.js'
        export const run = () => a()
      `,
      "/lazy-b.js": /* js */ `
        import { b } from './b.js'
        export const run = () => b()
      `,
      "/a.js": /* js */ `
        console.log('a')
        export const a = () => 1
      `,
      "/b.js": /* js */ `
        console.log('b')
        export const b = () => 2
      `,
      "/run.js": /* js */ `
        const m = await import('./out/entry.js')
        console.log(Object.keys(m).sort().join(','), m.version, (await m.loadA()).run(), (await m.loadB()).run())
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      // Keyed by importers alone: entry, lazy-a, lazy-b, {entry,lazy-a}, {entry,lazy-b}.
      // Both shared chunks are loaded exactly when entry is, so they become one.
      expect(jsFilesIn(api)).toHaveLength(4);
    },
    run: { file: "/run.js", stdout: "a\nb\nloadA,loadB,version 3 1 2" },
  });

  itBundled("splitting/MinChunkSizeRequiresSplittingAPI", {
    files: { "/entry.js": `console.log(1)` },
    entryPoints: ["/entry.js"],
    minChunkSize: 1024,
    outdir: "/out",
    backend: "api",
    bundleErrors: { "<bun>": ["minChunkSize requires splitting to be true."] },
  });

  // With top-level await the entry can still be mid-evaluation when the
  // import() it awaits links, so a chunk importing back from entry.js would
  // wait on it forever; the shared chunk stays.
  itBundled("splitting/TopLevelAwaitKeepsSharedChunk", {
    files: {
      "/entry.js": /* js */ `
        import { shared } from './shared.js'
        const m = await import('./lazy.js')
        console.log('entry', shared(), m.lazy())
      `,
      "/lazy.js": /* js */ `
        import { shared } from './shared.js'
        export function lazy() { return shared() + 1 }
      `,
      "/shared.js": /* js */ `
        export function shared() { return 41 }
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      expect(jsFilesIn(api)).toHaveLength(3);
      expect(jsOutput(api, "lazy")).not.toContain('from "./entry.js"');
    },
    run: { file: "/out/entry.js", stdout: "entry 41 42" },
  });

  // An entry point imports every chunk its code reaches, for their side
  // effects, even when it uses nothing from one — unless loading that chunk
  // runs nothing.
  itBundled("splitting/NoBareImportOfSideEffectFreeChunk", {
    files: {
      "/a.js": /* js */ `
        import { x } from './lib.js'
        import { z } from './pure.js'
        console.log('a', x)
      `,
      "/b.js": /* js */ `
        import { x } from './lib.js'
        import { z } from './pure.js'
        console.log('b', x)
      `,
      "/c.js": /* js */ `
        import { z } from './pure.js'
        console.log('c', z())
      `,
      "/lib.js": /* js */ `
        export const x = 1
        console.log('lib')
      `,
      "/pure.js": /* js */ `
        import { d } from './pure-dep.js'
        export const z = () => d
      `,
      "/pure-dep.js": /* js */ `
        export const d = 2
      `,
    },
    entryPoints: ["/a.js", "/b.js", "/c.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      // a.js and b.js reach the {a, b, c} chunk (pure.js + pure-dep.js) but
      // use nothing from it and loading it runs nothing: only the lib.js
      // chunk is imported. c.js uses \`z\`.
      const importsIn = (name: string) =>
        [...api.readFile("/out/" + name).matchAll(/^\s*import\s*(\{[^}]*\})?\s*(?:from\s*)?"/gm)].map(
          m => m[1] ?? "bare",
        );
      expect(importsIn("a.js")).toEqual([expect.stringContaining("x")]);
      expect(importsIn("b.js")).toEqual([expect.stringContaining("x")]);
      expect(importsIn("c.js")).toEqual([expect.stringContaining("z")]);
    },
    run: [
      { file: "/out/a.js", stdout: "lib\na 1" },
      { file: "/out/c.js", stdout: "c 2" },
    ],
  });

  // A re-export from a `"sideEffects": false` barrel prints nothing: the
  // importer binds straight to the module that declares the name. So an entry
  // point reaches, through the barrel, only the modules it uses, and a module
  // only an import() uses lives in that import()'s chunk.
  const sideEffectFreeBarrel = {
    "/node_modules/pkg/package.json": JSON.stringify({ name: "pkg", main: "index.js", sideEffects: false }),
    "/node_modules/pkg/index.js": /* js */ `
      export { A } from './a.js'
      export { B } from './b.js'
    `,
    "/node_modules/pkg/a.js": /* js */ `
      export const A = 'AAAA'
    `,
    "/node_modules/pkg/b.js": /* js */ `
      export const B = 'BBBB_MARK'
    `,
  };

  itFolds("splitting/SideEffectFreeBarrelLeavesLazyModulesToTheirChunk", {
    files: {
      ...sideEffectFreeBarrel,
      "/entry.js": /* js */ `
        import { A } from 'pkg'
        console.log(A)
        import('./lazy.js').then(m => m.run())
      `,
      "/lazy.js": /* js */ `
        import { B } from 'pkg'
        export function run() { console.log(B) }
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    pinned(api) {
      expect(jsOutputs(api)).toEqual(["entry.js", "entry.js", "lazy.js"]);
    },
    folded(api) {
      expect(jsOutputs(api)).toEqual(["entry.entry.js", "lazy.js"]);
      expect(jsOutput(api, "entry.entry")).toContain("AAAA");
      expect(jsOutput(api, "entry.entry")).not.toContain("BBBB_MARK");
      expect(jsOutput(api, "lazy")).toContain("BBBB_MARK");
      expect(jsOutput(api, "lazy")).not.toContain("import ");
    },
    run: { file: "/out/entry.js", stdout: "AAAA\nBBBB_MARK" },
  });

  // The same through a namespace whose properties bind directly.
  itFolds("splitting/SideEffectFreeBarrelNamespacePropertyAccess", {
    files: {
      ...sideEffectFreeBarrel,
      "/entry.js": /* js */ `
        import * as pkg from 'pkg'
        console.log(pkg.A)
        import('./lazy.js').then(m => m.run())
      `,
      "/lazy.js": /* js */ `
        import * as pkg from 'pkg'
        export function run() { console.log(pkg.B) }
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    pinned(api) {
      expect(jsOutputs(api)).toEqual(["entry.js", "entry.js", "lazy.js"]);
    },
    folded(api) {
      expect(jsOutputs(api)).toEqual(["entry.entry.js", "lazy.js"]);
      expect(jsOutput(api, "entry.entry")).not.toContain("BBBB_MARK");
      expect(jsOutput(api, "lazy")).toContain("BBBB_MARK");
    },
    run: { file: "/out/entry.js", stdout: "AAAA\nBBBB_MARK" },
  });

  // Without splitting, each entry point's bundle holds only what that entry
  // uses from the barrel.
  itBundled("splitting/SideEffectFreeBarrelPerEntryWithoutSplitting", {
    files: {
      ...sideEffectFreeBarrel,
      "/e1.js": /* js */ `
        import { A } from 'pkg'
        console.log(A)
      `,
      "/e2.js": /* js */ `
        import { B } from 'pkg'
        console.log(B)
      `,
    },
    entryPoints: ["/e1.js", "/e2.js"],
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      api.expectFile("/out/e1.js").toContain("AAAA");
      api.expectFile("/out/e1.js").not.toContain("BBBB_MARK");
      api.expectFile("/out/e2.js").toContain("BBBB_MARK");
      api.expectFile("/out/e2.js").not.toContain("AAAA");
    },
    run: [
      { file: "/out/e1.js", stdout: "AAAA" },
      { file: "/out/e2.js", stdout: "BBBB_MARK" },
    ],
  });

  // A barrel that does not declare itself side-effect free still loads every
  // module it re-exports wherever it is imported: b.js may have side effects,
  // and they run before the entry's own code.
  itFolds("splitting/BarrelWithSideEffectsLoadsEveryReExport", {
    files: {
      "/entry.js": /* js */ `
        import { A } from './lib/index.js'
        console.log(A)
        import('./lazy.js').then(m => m.run())
      `,
      "/lazy.js": /* js */ `
        import { B } from './lib/index.js'
        export function run() { console.log(B) }
      `,
      "/lib/index.js": /* js */ `
        export { A } from './a.js'
        export { B } from './b.js'
      `,
      "/lib/a.js": /* js */ `
        export const A = 'AAAA'
      `,
      "/lib/b.js": /* js */ `
        console.log('b runs')
        export const B = 'BBBB_MARK'
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    pinned(api) {
      expect(jsOutputs(api)).toEqual(["entry.js", "entry.js", "lazy.js"]);
    },
    folded(api) {
      expect(jsOutputs(api)).toEqual(["entry.entry.js", "lazy.js"]);
      expect(jsOutput(api, "entry.entry")).toContain("BBBB_MARK");
    },
    run: { file: "/out/entry.js", stdout: "b runs\nAAAA\nBBBB_MARK" },
  });

  // Ported from Rollup's chunking-form/samples/chunk-assigment-in-dynamic.
  itBundled("splitting/SideEffectFreeCommonJSSharedByTwoLazyChunks", {
    files: {
      "/node_modules/icons/package.json": JSON.stringify({ name: "icons", main: "c.js", sideEffects: false }),
      "/node_modules/icons/c.js": /* js */ `
        exports.preFaPrint = { foo: 1 };
        exports.faPrint = exports.preFaPrint;
      `,
      "/entry.js": /* js */ `
        const a = await import('./a.js')
        const b = await import('./b.js')
        console.log(a.A().icon.foo, b.B().icon.foo)
      `,
      "/a.js": /* js */ `
        import { faPrint } from 'icons'
        export function A() { return { icon: faPrint } }
      `,
      "/b.js": /* js */ `
        import { faPrint } from 'icons'
        export function B() { return { icon: faPrint } }
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: { file: "/out/entry.js", stdout: "1 1" },
  });

  // Ported from Rollup's chunking-form/samples/deoptimized-module-with-dynamic-import.
  itBundled("splitting/SideEffectFreeModuleWithTopLevelDynamicImport", {
    files: {
      "/node_modules/loader/package.json": JSON.stringify({ name: "loader", main: "index.js", sideEffects: false }),
      "/node_modules/loader/index.js": /* js */ `
        export function fn() { return 'fn' }
        import('./cjs.js')
      `,
      "/node_modules/loader/cjs.js": /* js */ `
        export const cjs = 'cjs-value'
      `,
      "/entry.js": /* js */ `
        import { value, loadCjs } from './a.js'
        console.log(value)
        loadCjs().then(m => console.log(m.cjs))
      `,
      "/a.js": /* js */ `
        import { fn } from 'loader'
        export const value = fn()
        export function loadCjs() { return import('loader/cjs.js') }
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: { file: "/out/entry.js", stdout: "fn\ncjs-value" },
  });

  // Ported from Rollup's chunking-form/samples/namespace-reexport-side-effect-cache.
  itBundled("splitting/SideEffectFreeStarBarrelKeepsEffectForEveryEntry", {
    files: {
      "/node_modules/lib/package.json": JSON.stringify({
        name: "lib",
        main: "index.js",
        sideEffects: ["./foo.js", "./effect.js"],
      }),
      "/node_modules/lib/index.js": `export * from './foo.js'`,
      "/node_modules/lib/foo.js": /* js */ `
        export { foo } from './fooImpl.js'
        import './effect.js'
      `,
      "/node_modules/lib/effect.js": `console.log('side effect')`,
      "/node_modules/lib/fooImpl.js": `export const foo = 'foo'`,
      "/entry1.js": /* js */ `
        import { foo } from 'lib'
        console.log('entry1', foo)
      `,
      "/entry2.js": /* js */ `
        import { foo } from 'lib'
        console.log('entry2', foo)
      `,
    },
    entryPoints: ["/entry1.js", "/entry2.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: [
      { file: "/out/entry1.js", stdout: "side effect\nentry1 foo" },
      { file: "/out/entry2.js", stdout: "side effect\nentry2 foo" },
    ],
  });

  // Ported from Rollup's chunking-form/samples/side-effect-free-dependencies/module-side-effects-reexports-{1,2,3}.
  for (const [name, main] of [
    ["ExportFrom", `export { value } from 'dep1'`],
    ["ImportThenExport", `import { value } from 'dep1'\nexport { value }`],
    ["ExportStar", `export * from 'dep1'`],
  ]) {
    itBundled(`splitting/EntryReExportsThroughSideEffectFreeStarChain${name}`, {
      files: {
        "/node_modules/dep1/package.json": JSON.stringify({ name: "dep1", main: "index.js", sideEffects: false }),
        "/node_modules/dep1/index.js": `export * from './dep2.js'`,
        "/node_modules/dep1/dep2.js": `export const value = 42`,
        "/main.js": main,
        "/use.js": /* js */ `
          import { value } from './main.js'
          console.log(value)
        `,
      },
      entryPoints: ["/main.js", "/use.js"],
      splitting: true,
      outdir: "/out",
      format: "esm",
      run: { file: "/out/use.js", stdout: "42" },
    });
  }

  // Ported from Rollup's chunking-form/samples/side-effect-free-dependencies/module-side-effects-empty-imports.
  itBundled("splitting/SideEffectFreeImportUnusedByOneEntry", {
    files: {
      "/node_modules/dep/package.json": JSON.stringify({ name: "dep", main: "index.js", sideEffects: false }),
      "/node_modules/dep/index.js": /* js */ `
        export default 'DEP_VALUE'
        console.log('dep body')
      `,
      "/main1.js": /* js */ `
        import value from 'dep'
        console.log('main1', value)
      `,
      "/main2.js": /* js */ `
        import value from 'dep'
        console.log('main2')
      `,
    },
    entryPoints: ["/main1.js", "/main2.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      expect(jsOutputs(api)).toEqual(["main1.js", "main2.js"]);
      api.expectFile("/out/main1.js").toContain("DEP_VALUE");
      api.expectFile("/out/main2.js").not.toContain("DEP_VALUE");
      api.expectFile("/out/main2.js").not.toContain("import ");
    },
    run: [
      { file: "/out/main1.js", stdout: "dep body\nmain1 DEP_VALUE" },
      { file: "/out/main2.js", stdout: "main2" },
    ],
  });

  // Ported from Rollup's function/samples/module-side-effects/reexports; lib.js still runs, as in esbuild.
  for (const splitting of [false, true]) {
    itBundled(`splitting/SideEffectFreeReExportRunsOnlyUsedModule${splitting ? "" : "NoSplitting"}`, {
      files: {
        "/node_modules/lib/package.json": JSON.stringify({ name: "lib", main: "lib.js", sideEffects: false }),
        "/node_modules/lib/lib.js": /* js */ `
          globalThis.effects.push('lib')
          export { value as value1 } from './dep1.js'
          export { value as value2 } from './dep2.js'
        `,
        "/node_modules/lib/dep1.js": /* js */ `
          globalThis.effects.push('dep1')
          export const value = 'dep1'
        `,
        "/node_modules/lib/dep2.js": /* js */ `
          globalThis.effects.push('dep2')
          export const value = 'dep2'
        `,
        "/setup.js": `globalThis.effects = []`,
        "/entry.js": /* js */ `
          import './setup.js'
          import { value1 } from 'lib'
          console.log(value1, JSON.stringify(globalThis.effects))
        `,
      },
      entryPoints: ["/entry.js"],
      splitting,
      outdir: "/out",
      format: "esm",
      run: { file: "/out/entry.js", stdout: `dep1 ["dep1","lib"]` },
    });
  }

  // Ported from Rollup's function/samples/tree-shake-module-side-effects-dependencies.
  itBundled("splitting/SideEffectFreeModuleKeepsImpureDependencyInLazyChunk", {
    files: {
      "/node_modules/lib/package.json": JSON.stringify({ name: "lib", main: "dep.js", sideEffects: ["./effect.js"] }),
      "/node_modules/lib/dep.js": /* js */ `
        import './effect.js'
        export const value = true
      `,
      "/node_modules/lib/effect.js": /* js */ `
        import { updateSharedValue } from './shared.js'
        updateSharedValue()
      `,
      "/node_modules/lib/shared.js": /* js */ `
        export let sharedValue = 'original'
        export function updateSharedValue() { sharedValue = 'updated' }
      `,
      "/entry.js": /* js */ `
        import('./lazy.js').then(m => m.run())
      `,
      "/lazy.js": /* js */ `
        import { value } from 'lib'
        import { sharedValue } from 'lib/shared.js'
        export function run() { console.log(value, sharedValue) }
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: { file: "/out/entry.js", stdout: "true updated" },
  });

  // Ported from Rolldown's tree_shaking/advanced_barrel_exports_bailout_dynamic_key.
  itBundled("splitting/SideEffectFreeBarrelNamespaceComputedKey", {
    files: {
      ...sideEffectFreeBarrel,
      "/entry.js": /* js */ `
        import * as pkg from 'pkg'
        console.log(pkg.A)
        import('./lazy.js').then(m => m.run('B'))
      `,
      "/lazy.js": /* js */ `
        import * as pkg from 'pkg'
        export function run(key) { console.log(pkg[key]) }
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: { file: "/out/entry.js", stdout: "AAAA\nBBBB_MARK" },
  });

  // Ported from Rolldown's tree_shaking/advanced_barrel_exports2.
  itBundled("splitting/SideEffectFreeRenamedNamespaceReExport", {
    files: {
      "/node_modules/pkg/package.json": JSON.stringify({ name: "pkg", main: "shared.js", sideEffects: false }),
      "/node_modules/pkg/a.js": /* js */ `
        export const c = 1000
        export const b = 500
        export const a = 100
      `,
      "/node_modules/pkg/c.js": `export * as c from './a.js'`,
      "/node_modules/pkg/shared.js": /* js */ `
        import { c } from './c.js'
        export { c as a }
      `,
      "/entry.js": /* js */ `
        import * as ns from 'pkg'
        console.log(ns.a.b)
        import('./lazy.js').then(m => m.run())
      `,
      "/lazy.js": /* js */ `
        import * as ns from 'pkg'
        export function run() { console.log(ns.a['a'], Object.keys(ns.a).sort().join()) }
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: { file: "/out/entry.js", stdout: "500\n100 a,b,c" },
  });

  // Ported from Rolldown's code_splitting/issue_8184.
  itBundled("splitting/StaticAndDynamicCycleAcrossTwoEntries", {
    files: {
      "/dbp-1.js": `import './a.js'`,
      "/dbp-activity-showcase.js": `import('./dbp-2.js').then(() => console.log('done'))`,
      "/dbp-2.js": `import './b.js'`,
      "/a.js": /* js */ `
        import './c.js'
        console.log('a')
      `,
      "/b.js": /* js */ `
        import './a.js'
        import './x.js'
        console.log('b')
      `,
      "/c.js": /* js */ `
        import('./a.js')
        console.log('c')
      `,
      "/x.js": /* js */ `
        console.log('x')
        module.exports = 42
      `,
    },
    entryPoints: ["/dbp-1.js", "/dbp-activity-showcase.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: [
      { file: "/out/dbp-1.js", stdout: "c\na" },
      { file: "/out/dbp-activity-showcase.js", stdout: "c\na\nx\nb\ndone" },
    ],
  });

  // m2.js, m5.js and m6.js import each other, in a chunk that worker.js and the import() in index.js share. m5.js reads
  // v6 at load. worker.js enters the cycle at m6.js, so m5.js comes first in its order. The import() enters it at m5.js,
  // so m6.js comes first in its order, and the chunk follows that one.
  const cycleWithLoadTimeRead = {
    "/index.js": `import("./m5.js").then(m => console.log("ok", m.w5));`,
    "/worker.js": `import "./flag.js"; import "./m6.js"; console.log("worker");`,
    "/flag.js": `globalThis.IS_WORKER = true;`,
    "/m2.js": `export { v5 as x } from "./m5.js"; export function v2() { return 2 }`,
    "/m5.js": /* js */ `
      import { v2 } from "./m2.js"; import { v6 } from "./m6.js";
      export function v5() { return v2 }
      export const w5 = globalThis.IS_WORKER ? null : v6.toUpperCase();
    `,
    "/m6.js": `import { v2 } from "./m2.js"; export const w6 = typeof v2; export let v6 = "six";`,
  };
  for (const [name, options] of Object.entries<Partial<Parameters<typeof itBundled>[1]>>({
    "": {},
    "EntriesSwapped": { entryPoints: ["/worker.js", "/index.js"] },
    "Browser": { target: "browser" },
    "Minified": { minifyIdentifiers: true, minifySyntax: true, minifyWhitespace: true },
    "HashedEntry": {
      entryNaming: "[name].entry-[hash].[ext]",
      onAfterBundle(api) {
        launchHashedEntry(api, "index");
        launchHashedEntry(api, "worker");
      },
    },
  })) {
    itBundled("splitting/SharedChunkOwnerLoadTimeRead" + name, {
      files: cycleWithLoadTimeRead,
      entryPoints: ["/index.js", "/worker.js"],
      splitting: true,
      target: "bun",
      outdir: "/out",
      format: "esm",
      ...options,
      run: [
        { file: "/out/index.js", stdout: "ok SIX" },
        { file: "/out/worker.js", stdout: "worker" },
      ],
    });
  }

  // Without flag.js, worker.js throws unbundled too. index.js still loads.
  itBundled("splitting/SharedChunkOwnerLoadTimeReadThrowingEntry", {
    files: {
      ...cycleWithLoadTimeRead,
      "/worker.js": `import "./m6.js"; console.log("worker");`,
    },
    entryPoints: ["/index.js", "/worker.js"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    run: { file: "/out/index.js", stdout: "ok SIX" },
  });

  // store.js reads api.js only through a function that it calls at load.
  itBundled("splitting/SharedChunkOwnerLoadTimeReadThroughFunction", {
    files: {
      "/main.js": `import { store } from "./store.js"; console.log("main", store);`,
      "/worker.js": `import "./flag.js"; import { api } from "./api.js"; console.log("worker", api.name);`,
      "/flag.js": `globalThis.IS_WORKER = true;`,
      "/store.js": /* js */ `
        import { describe } from "./describe.js";
        export const store = globalThis.IS_WORKER ? "no store" : "store of " + describe();
      `,
      "/describe.js": `import { api } from "./api.js"; export function describe() { return api.name; }`,
      "/api.js": `import "./store.js"; export const api = { name: "api" };`,
    },
    entryPoints: ["/worker.js", "/main.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: [
      { file: "/out/main.js", stdout: "main store of api" },
      { file: "/out/worker.js", stdout: "worker api" },
    ],
  });

  // api.js names store only in a function that it stores, so it can come ahead of store.js.
  itBundled("splitting/SharedChunkOwnerLoadTimeReadStoredFunction", {
    files: {
      "/main.js": `import { store } from "./store.js"; console.log("main", store);`,
      "/worker.js": /* js */ `
        import "./flag.js"; import { api, getStore } from "./api.js";
        console.log("worker", api.name, typeof getStore);
      `,
      "/flag.js": `globalThis.IS_WORKER = true;`,
      "/store.js": /* js */ `
        import { api } from "./api.js";
        export const store = globalThis.IS_WORKER ? "no store" : "store of " + api.name;
      `,
      "/api.js": /* js */ `
        import { store } from "./store.js";
        export const api = { name: "api" };
        export const getStore = () => store;
      `,
    },
    entryPoints: ["/worker.js", "/main.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: [
      { file: "/out/main.js", stdout: "main store of api" },
      { file: "/out/worker.js", stdout: "worker api function" },
    ],
  });

  // m6.js names v5 only in a function that it stores, so the order of a.js breaks no read and the chunk stays with it.
  // m5.js needs what m6.js sets on cfg.
  itBundled("splitting/SharedChunkOwnerKeepsChunkWithStoredFunction", {
    files: {
      "/a.js": `import { label } from "./m5.js"; console.log("a", label);`,
      "/b.js": `import { getV5 } from "./m6.js"; console.log("b", typeof getV5);`,
      "/m5.js": /* js */ `
        import "./m6.js"; import { cfg } from "./cfg.js";
        export let v5 = 1;
        export const label = cfg.name.toUpperCase();
      `,
      "/m6.js": /* js */ `
        import { v5 } from "./m5.js"; import { cfg } from "./cfg.js";
        cfg.name = "app";
        export const getV5 = () => v5;
      `,
      "/cfg.js": `export const cfg = {};`,
    },
    entryPoints: ["/a.js", "/b.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: { file: "/out/a.js", stdout: "a APP" },
  });

  // x.js and y.js read each other at load, so no order serves both and the chunk stays with a.js.
  itBundled("splitting/SharedChunkOwnerKeepsChunkWhenFilesReadEachOther", {
    files: {
      "/a.js": `import "./x.js"; console.log("a");`,
      "/b.js": `import "./y.js"; console.log("b");`,
      "/x.js": `import { y } from "./y.js"; export var x = String("x"); console.log("x reads", y);`,
      "/y.js": `import { x } from "./x.js"; export var y = String("y"); console.log("y reads", x);`,
    },
    entryPoints: ["/a.js", "/b.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: [
      { file: "/out/a.js", stdout: "y reads undefined\nx reads y\na" },
      { file: "/out/b.js", stdout: "y reads undefined\nx reads y\nb" },
    ],
  });

  // x.js reads y.js through functions that call each other, and y.js reads z.js.
  // Only c.js and d.js enter the cycle at x.js, and c.js is first.
  itBundled("splitting/SharedChunkOwnerIsFirstEntryPointWithSafeOrder", {
    files: {
      "/a.js": `import "./z.js"; console.log("a");`,
      "/b.js": `import "./y.js"; console.log("b");`,
      "/c.js": `import "./p.js"; import "./q.js"; import "./x.js"; console.log("c");`,
      "/d.js": `import "./q.js"; import "./p.js"; import "./x.js"; console.log("d");`,
      "/x.js": /* js */ `
        import { getY } from "./y.js";
        console.log("x reads", getY());
        export const later = () => import("./later.js");
      `,
      "/y.js": /* js */ `
        import { z } from "./z.js";
        export var y = String("y");
        export function getY(n) { return n ? again(n - 1) : y }
        function again(n) { return getY(n) }
        console.log("y reads", z);
      `,
      "/z.js": `import "./x.js"; import "./q.js"; import "./p.js"; export var z = String("z"); console.log("z");`,
      "/p.js": `console.log("p");`,
      "/q.js": `console.log("q");`,
      "/later.js": `console.log("later");`,
    },
    entryPoints: ["/a.js", "/b.js", "/c.js", "/d.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: [
      { file: "/out/a.js", stdout: "p\nq\nz\ny reads z\nx reads y\na" },
      { file: "/out/d.js", stdout: "p\nq\nz\ny reads z\nx reads y\nd" },
    ],
  });

  // In the order of b.js, the require() in x.js puts y.js between two statements of x.js, and e.js can read w.
  // f names both w and w2, so that the check of this order comes to f from x.js first.
  itBundled("splitting/SharedChunkOwnerWithRequireInsideReadingFile", {
    files: {
      "/a.js": `import "./y.js"; console.log("a");`,
      "/b.js": `import "./g.js"; console.log("b");`,
      "/e.js": `import { w } from "./y.js"; console.log("e", typeof w); export const e = 1;`,
      "/y.js": `import "./x.js"; export let w = String("w"); console.log("y");`,
      "/g.js": /* js */ `
        import { w2 } from "./x.js"; import { w } from "./y.js";
        export function f(k) { return k ? w + w2 : 0 }
        console.log("g");
      `,
      "/x.js": /* js */ `
        import { f } from "./g.js";
        console.log("x reads", f(globalThis.k));
        console.log(require("./e.js").e);
        export let w2 = String("w2");
        console.log("x");
      `,
    },
    entryPoints: ["/a.js", "/b.js"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    run: { file: "/out/b.js", stdout: "x reads 0\ny\ne string\n1\nx\ng\nb" },
  });

  // import("bun:wrap") makes the runtime an entry point. x.js and y.js fold into the chunk of the runtime.
  itBundled("splitting/SharedChunkOwnerWithRuntimeAsEntryPoint", {
    files: {
      "/a.js": /* js */ `
        import { vx } from "./x.js"; import c from "./c.cjs";
        globalThis.z = () => import("bun:wrap");
        globalThis.d = () => import("./d.js");
        console.log("a", JSON.stringify(c), vx);
      `,
      "/b.js":
        `import c from "./c2.cjs"; console.log("b", JSON.stringify(c));` +
        Array.from({ length: 2000 }, (_, i) => `globalThis.q${i} = ${i};`).join("\n"),
      "/d.js": `import { vx } from "./x.js"; console.log("d", vx);`,
      "/x.js": `import { vy } from "./y.js"; export var vx = /* @__PURE__ */ String(vy);`,
      "/y.js": `import { vx } from "./x.js"; export var vy = /* @__PURE__ */ String(vx);`,
      "/c.cjs": `exports.x = 1;`,
      "/c2.cjs": `exports.x = 2;`,
    },
    entryPoints: ["/a.js", "/b.js"],
    splitting: true,
    minChunkSize: 1000,
    target: "bun",
    outdir: "/out",
    format: "esm",
    run: [
      { file: "/out/a.js", stdout: 'a {"x":1} undefined' },
      { file: "/out/b.js", stdout: 'b {"x":2}' },
    ],
  });

  // Ported from Rolldown's code_splitting/issue_5276_2.
  itBundled("splitting/NamespaceImportAndDynamicImportOfSameModule", {
    files: {
      "/entry.js": /* js */ `
        import * as ns from './imp.js'
        console.log(ns.imp2, ns.imp22)
        import('./imp.js').then(m => console.log(m.imp22))
      `,
      "/imp.js": /* js */ `
        export const imp2 = 2
        export const imp22 = 22
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: { file: "/out/entry.js", stdout: "2 22\n22" },
  });

  // Ported from Rolldown's tree_shaking/unused_dynamic_imported_chunk.
  itBundled("splitting/SideEffectFreeModuleDynamicImportInLiveFunction", {
    files: {
      "/node_modules/dep/package.json": JSON.stringify({ name: "dep", main: "index.js", sideEffects: false }),
      "/node_modules/dep/index.js": /* js */ `
        export async function loadTS() { return import('./dynamic.js') }
      `,
      "/node_modules/dep/dynamic.js": /* js */ `
        console.log('dynamic')
        export const ok = 'OK'
      `,
      "/entry.js": /* js */ `
        import { loadTS } from 'dep'
        console.log('entry')
        loadTS().then(m => console.log(m.ok))
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      expect(jsOutputs(api)).toEqual(["dynamic.js", "entry.js"]);
      api.expectFile("/out/entry.js").not.toContain('"OK"');
      expect(jsOutput(api, "dynamic")).toContain('"OK"');
    },
    run: { file: "/out/entry.js", stdout: "entry\ndynamic\nOK" },
  });

  // The chunks an output file imports, in statement order.
  const chunkImportsIn = (api: BundlerTestBundleAPI, name: string) =>
    [...api.readFile("/out/" + name).matchAll(/^import\b[^;]*?"\.\/([^"]+)";$/gms)].map(m => m[1]);

  // Two shared chunks are imported in the order the entry first reaches
  // them, not in chunk index order.
  itBundled("splitting/EvaluationOrderOfSharedChunkImports", {
    files: {
      "/e1.js": /* js */ `
        import { b } from './b.js'
        import { a } from './a.js'
        console.log('e1', a + b, JSON.stringify(globalThis.log))
      `,
      "/e2.js": /* js */ `
        import { a } from './a.js'
        console.log('e2', a)
      `,
      "/e3.js": /* js */ `
        import { b } from './b.js'
        console.log('e3', b)
      `,
      "/a.js": /* js */ `
        (globalThis.log ||= []).push('a')
        export const a = 'a'
      `,
      "/b.js": /* js */ `
        (globalThis.log ||= []).push('b')
        export const b = 'b'
      `,
    },
    entryPoints: ["/e1.js", "/e2.js", "/e3.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      // Three entries and a chunk each for a.js and b.js; nothing had to be cut.
      expect(jsFilesIn(api)).toHaveLength(5);
      const imports = chunkImportsIn(api, "e1.js");
      expect(imports).toHaveLength(2);
      expect(api.readFile("/out/" + imports[0])).toContain('push("b")');
      expect(api.readFile("/out/" + imports[1])).toContain('push("a")');
    },
    run: { file: "/out/e1.js", stdout: 'e1 ab ["b","a"]' },
  });

  // The order is the importing chunk's own. e2.js and e3.js come first and load
  // a.js and then b.js between them, and e1.js still runs b.js before a.js.
  itBundled("splitting/EvaluationOrderOfSharedChunkImportsIsPerImporter", {
    files: {
      "/e1.js": /* js */ `
        import { b } from './b.js'
        import { a } from './a.js'
        console.log('e1', a + b, JSON.stringify(globalThis.log))
      `,
      "/e2.js": /* js */ `
        import { a } from './a.js'
        console.log('e2', a)
      `,
      "/e3.js": /* js */ `
        import { b } from './b.js'
        console.log('e3', b)
      `,
      "/a.js": /* js */ `
        (globalThis.log ||= []).push('a')
        export const a = 'a'
      `,
      "/b.js": /* js */ `
        (globalThis.log ||= []).push('b')
        export const b = 'b'
      `,
    },
    entryPoints: ["/e2.js", "/e3.js", "/e1.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: { file: "/out/e1.js", stdout: 'e1 ab ["b","a"]' },
  });

  // Removing a tree-shaken importer from a shared chunk must not discard its
  // import order when selecting the root of the A/B cycle. Otherwise A runs
  // first and permanently captures B's uninitialized namespace property.
  itBundled("splitting/TreeShakenImporterPreservesCyclicChunkOrder", {
    files: {
      "/a.ts": /* js */ `
        export * as A from "./a";
        import { B } from "./b";
        export const node = { name: "a", deps: [B.node] };
      `,
      "/b.ts": /* js */ `
        export * as B from "./b";
        import { A } from "./a";
        export const readA = () => A.node.name;
        export const node = { name: "b", deps: [] };
      `,
      "/p.ts": /* js */ `
        export * as P from "./p";
        import { A } from "./a";
        export const node = { name: "p", deps: [A.node] };
      `,
      "/group.ts": /* js */ `
        import { A } from "./a";
        import { B } from "./b";
        import { P } from "./p";
        export const nodes = [P.node, B.node, A.node];
      `,
      "/hub1.ts": /* js */ `
        import { A } from "./a";
        import { B } from "./b";
        import { P } from "./p";
        export const orderAnchor = "HUB1_ORDER_ANCHOR";
        export const a = A.node;
        export const b = B.node;
        export const p = P.node;
      `,
      "/hub3.ts": /* js */ `
        import { A } from "./a";
        import { B } from "./b";
        import { P } from "./p";
        export const a = A.node;
        export const b = B.node;
        export const p = P.node;
      `,
      "/hub4.ts": /* js */ `
        import { A } from "./a";
        import { B } from "./b";
        import { P } from "./p";
        export const a = A.node;
        export const b = B.node;
        export const p = P.node;
      `,
      "/lazy.ts": /* js */ `
        import { p as lazyP } from "./hub4";
        import { p as deadP } from "./hub1";
        console.log("lazy", lazyP.name);
      `,
      "/entry.ts": /* js */ `
        import { nodes } from "./group";
        import { p as entryP } from "./hub3";
        import { b as entryB, orderAnchor } from "./hub1";
        await import("./lazy");
        if (orderAnchor !== "HUB1_ORDER_ANCHOR") throw new Error("bad anchor");
        console.log("entry", entryB.name, entryP.name);
        console.log("dependency", nodes[2].deps[0]?.name ?? "undefined");
      `,
    },
    entryPoints: ["/entry.ts"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      const outputs = jsFilesIn(api);
      expect(outputs).toHaveLength(3);
      expect(api.readFile("/out/entry.js")).toContain("HUB1_ORDER_ANCHOR");
      for (const output of outputs) {
        if (output !== "entry.js") expect(api.readFile("/out/" + output)).not.toContain("HUB1_ORDER_ANCHOR");
      }
    },
    run: {
      file: "/out/entry.js",
      stdout: "lazy p\nentry b p\ndependency b",
    },
  });

  // Do not topologically sort the initializer parts. Here the live importer
  // intentionally reaches B before A, so A must observe B before B initializes.
  itBundled("splitting/CyclicChunkPreservesLiveImporterOrder", {
    files: {
      "/a.ts": /* js */ `
        export * as A from "./a";
        import { B } from "./b";
        export var node = { name: "a", dependency: B.node?.name ?? "undefined" };
      `,
      "/b.ts": /* js */ `
        export * as B from "./b";
        import { A } from "./a";
        export var node = { name: "b" };
        export const readA = () => A.node.name;
      `,
      "/hub.ts": /* js */ `
        import { B } from "./b";
        import { A } from "./a";
        export const nodes = [B.node, A.node];
        export const readA = () => B.readA();
      `,
      "/lazy.ts": /* js */ `
        import { nodes } from "./hub";
        console.log("lazy", nodes[1].dependency);
      `,
      "/entry.ts": /* js */ `
        import { nodes, readA } from "./hub";
        await import("./lazy");
        console.log("entry", nodes[0].name, readA());
      `,
    },
    entryPoints: ["/entry.ts"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: {
      file: "/out/entry.js",
      stdout: "lazy undefined\nentry b a",
    },
  });

  // The first DFS path reaches A through X, but BFS reaches B through M first.
  // Both the static entry and the lazy entry require B to initialize before A.
  describe.each([false, true])("cyclic chunk deep importer order", splitting => {
    itBundled(`splitting/CyclicChunkPreservesDeepImporterOrder${splitting ? "Split" : "Unsplit"}`, {
      files: {
        "/a.js": `
          import { B } from "./b.js";
          export * as A from "./a.js";
          export var node = { name: "a", dependency: B.node?.name ?? "undefined" };
        `,
        "/b.js": `
          import { A } from "./a.js";
          export * as B from "./b.js";
          export var node = { name: "b" };
          export const readA = () => A.node.name;
        `,
        "/x.js": `import { A } from "./a.js"; export const a = A.node;`,
        "/m.js": `
          import { a } from "./x.js";
          import { B } from "./b.js";
          export const nodes = [a, B.node];
          export const readA = B.readA;
        `,
        "/n.js": `import { A } from "./a.js"; export const a = A.node;`,
        "/w.js": `import { A } from "./a.js"; export const a = A.node;`,
        "/lazy.js": `
          import { a } from "./w.js";
          console.log("lazy", a.dependency);
        `,
        "/entry.js": `
          import { nodes, readA } from "./m.js";
          import { a } from "./n.js";
          await import("./lazy.js");
          console.log("entry", nodes[0].dependency, nodes[1].name, readA(), a.dependency);
        `,
      },
      entryPoints: ["/entry.js", "/lazy.js"],
      splitting,
      outdir: "/out",
      format: "esm",
      run: [
        { file: "/out/entry.js", stdout: "lazy b\nentry b b a b" },
        { file: "/out/lazy.js", stdout: "lazy b" },
      ],
    });
  });

  // https://github.com/oven-sh/bun/issues/42632
  // The shared chunk holds both files of the fs/search cycle and neither entry
  // point. Both entry points enter the cycle at fs.ts, so search.ts runs first.
  itBundled("splitting/SharedChunkKeepsImportCycleOrder", {
    files: {
      "/fs.ts": /* js */ `
        export * as FileSystem from "./fs";
        import { FileSystemSearch } from "./fs/search";
        export const Entry = { make: (x: number) => ({ x }) };
        export const node = { name: "fs", deps: [FileSystemSearch.node] };
      `,
      "/fs/search.ts": /* js */ `
        export * as FileSystemSearch from "./search";
        import { FileSystem } from "../fs";
        export const node = { name: "search" };
        export function find(x: number) { return FileSystem.Entry.make(x); }
      `,
      "/a.ts": /* js */ `
        import { FileSystem } from "./fs";
        console.log("a", FileSystem.node.deps[0]?.name ?? "undefined");
      `,
      "/b.ts": /* js */ `
        import { FileSystem } from "./fs";
        import { FileSystemSearch } from "./fs/search";
        console.log("b", FileSystemSearch.find(1).x, FileSystemSearch.node.name, FileSystem.node.name);
      `,
    },
    entryPoints: ["/a.ts", "/b.ts"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: [
      { file: "/out/a.js", stdout: "a search" },
      { file: "/out/b.js", stdout: "b 1 search fs" },
    ],
  });

  // Both entry points enter the A/B cycle at A, so B must initialize first. B is
  // one import away from an entry point and A is two. The file closer to an
  // entry point must not start the shared chunk.
  itBundled("splitting/SharedChunkCycleOrderIgnoresImportDepth", {
    files: {
      "/a.ts": /* js */ `
        export * as A from "./a";
        import { B } from "./b";
        export const make = (x: number) => ({ x });
        export const node = { name: "a", deps: [B.node] };
      `,
      "/b.ts": /* js */ `
        export * as B from "./b";
        import { A } from "./a";
        export const node = { name: "b" };
        export const find = (x: number) => A.make(x);
      `,
      "/mid1.ts": `import { A } from "./a"; export const a = A.node;`,
      "/mid2.ts": `import { A } from "./a"; export const a = A.node;`,
      "/entry1.ts": /* js */ `
        import { a } from "./mid1";
        import { B } from "./b";
        console.log("entry1", a.deps[0]?.name ?? "undefined", B.find(1).x);
      `,
      "/entry2.ts": /* js */ `
        import { a } from "./mid2";
        import { B } from "./b";
        console.log("entry2", a.deps[0]?.name ?? "undefined", B.find(2).x);
      `,
    },
    entryPoints: ["/entry1.ts", "/entry2.ts"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: [
      { file: "/out/entry1.js", stdout: "entry1 b 1" },
      { file: "/out/entry2.js", stdout: "entry2 b 2" },
    ],
  });

  // No cycle: both entry points run p before q. q is one import away from
  // entry.js and p is two.
  itBundled("splitting/SharedChunkKeepsSideEffectOrder", {
    files: {
      "/p.js": `console.log("p");`,
      "/q.js": `console.log("q");`,
      "/m.js": `import "./p.js";`,
      "/w.js": `import "./p.js";`,
      "/v.js": `import "./q.js";`,
      "/lazy.js": /* js */ `
        import "./w.js";
        import "./v.js";
        console.log("lazy");
      `,
      "/entry.js": /* js */ `
        import "./m.js";
        import "./q.js";
        await import("./lazy.js");
        console.log("entry");
      `,
    },
    entryPoints: ["/entry.js", "/lazy.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: [
      { file: "/out/entry.js", stdout: "p\nq\nlazy\nentry" },
      { file: "/out/lazy.js", stdout: "p\nq\nlazy" },
    ],
  });

  // shared.js imports a wrapped file, then a file that prints in line. The call that
  // runs the wrapped file stays ahead of the code of the second file.
  itBundled("splitting/SharedChunkKeepsWrappedImportOrder", {
    files: {
      "/a.js": `import "./shared.js"; console.log("a");`,
      "/b.js": `import "./shared.js"; console.log("b");`,
      "/shared.js": `import "./w.cjs"; import "./x.js"; console.log("shared");`,
      "/w.cjs": `console.log("w");`,
      "/x.js": `console.log("x");`,
    },
    entryPoints: ["/a.js", "/b.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: [
      { file: "/out/a.js", stdout: "w\nx\nshared\na" },
      { file: "/out/b.js", stdout: "w\nx\nshared\nb" },
    ],
  });

  describe.each([true, false])("import order in one file, splitting: %p", splitting => {
    // An import of a wrapped file prints as a call in the importer. The call keeps its
    // place among the files that the other imports of the importer print.
    itBundled("splitting/WrappedImportKeepsImportOrder" + (splitting ? "" : "WithoutSplitting"), {
      files: {
        "/entry.js": `import "./a.cjs"; import "./b.js"; import "./c.cjs"; import "./d.js"; console.log("entry");`,
        "/a.cjs": `console.log("a");`,
        "/b.js": `console.log("b");`,
        "/c.cjs": `console.log("c");`,
        "/d.js": `console.log("d");`,
      },
      splitting,
      outdir: "/out",
      format: "esm",
      run: { file: "/out/entry.js", stdout: "a\nb\nc\nd\nentry" },
    });

    // A file of a "sideEffects": false package that the bundle keeps runs where its
    // import statement is, also behind a barrel, not where its first use is.
    itBundled("splitting/SideEffectsFalseFileKeepsImportOrder" + (splitting ? "" : "WithoutSplitting"), {
      files: {
        "/entry.js": /* js */ `
          import { x } from "pure";
          import "./side.js";
          import { y } from "barrel";
          import "./last.js";
          console.log("entry", x, y);
        `,
        "/side.js": `console.log("side");`,
        "/last.js": `console.log("last");`,
        "/node_modules/pure/package.json": JSON.stringify({ name: "pure", main: "index.js", sideEffects: false }),
        "/node_modules/pure/index.js": `console.log("pure"); export const x = 1;`,
        "/node_modules/barrel/package.json": JSON.stringify({ name: "barrel", main: "index.js", sideEffects: false }),
        "/node_modules/barrel/index.js": `export { y } from "./y.js"; export { z } from "./z.js";`,
        "/node_modules/barrel/y.js": `console.log("y"); export const y = 2;`,
        "/node_modules/barrel/z.js": `console.log("z"); export const z = 3;`,
      },
      splitting,
      outdir: "/out",
      format: "esm",
      run: { file: "/out/entry.js", stdout: "pure\nside\ny\nlast\nentry 1 2" },
    });

    // entry.js imports button.js ahead of the CSS module, and button.js reads the same
    // CSS module at its top level. The class-name object prints ahead of button.js.
    itBundled("splitting/CssModuleObjectPrintsBeforeItsFirstImporter" + (splitting ? "" : "WithoutSplitting"), {
      files: {
        "/entry.js": /* js */ `
          import { cls } from "./button.js";
          import styles from "./shared.module.css";
          console.log("entry", cls === styles.button);
        `,
        "/button.js": /* js */ `
          import styles from "./shared.module.css";
          export const cls = styles.button;
          console.log("button", typeof cls);
        `,
        "/shared.module.css": `.button { color: red; }`,
      },
      splitting,
      outdir: "/out",
      format: "esm",
      run: { file: "/out/entry.js", stdout: "button string\nentry true" },
    });

    // The namespace object of lib.js names a (from second.js) ahead of z (from first.js).
    // The two files still run in the order of the import statements of lib.js.
    itBundled("splitting/NamespaceExportKeepsImportOrder" + (splitting ? "" : "WithoutSplitting"), {
      files: {
        "/entry.js": `import * as lib from "./lib.js"; console.log(Object.keys(lib).join());`,
        "/lib.js": `import { z } from "./first.js"; import { a } from "./second.js"; export { a, z };`,
        "/first.js": `console.log("first"); export const z = 1;`,
        "/second.js": `console.log("second"); export const a = 2;`,
      },
      splitting,
      outdir: "/out",
      format: "esm",
      run: { file: "/out/entry.js", stdout: "first\nsecond\na,z" },
    });

    // The namespace object of lib.js names data.json. The file still goes where its import statement is, after side.js.
    itBundled("splitting/NamespaceExportKeepsImportOrderOfJSON" + (splitting ? "" : "WithoutSplitting"), {
      files: {
        "/entry.js": `import * as lib from "./lib.js"; console.log(Object.keys(lib).join(), lib[["data"][0]].a);`,
        "/lib.js": `import "./side.js"; export { default as data } from "./data.json";`,
        "/side.js": `console.log("side");`,
        "/data.json": `{ "a": "from json" }`,
      },
      splitting,
      outdir: "/out",
      format: "esm",
      onAfterBundle(api) {
        const code = api.readFile("/out/entry.js");
        expect(code.indexOf(`"side"`)).toBeLessThan(code.indexOf(`"from json"`));
      },
      run: { file: "/out/entry.js", stdout: "side\ndata from json" },
    });

    // A function of first.js names data.json, which the barrel imports later. The file does not go inside first.js.
    itBundled("splitting/BarrelCycleKeepsImportOrderOfJSON" + (splitting ? "" : "WithoutSplitting"), {
      files: {
        "/entry.js": `import { read } from "./index.js"; console.log(read());`,
        "/index.js": `export * from "./first.js"; export { default as data } from "./data.json";`,
        "/first.js": /* js */ `
          import { data } from "./index.js";
          export function read() { return data.a; }
          console.log("first");
        `,
        "/data.json": `{ "a": "from json" }`,
      },
      splitting,
      outdir: "/out",
      format: "esm",
      onAfterBundle(api) {
        const code = api.readFile("/out/entry.js");
        expect(code.indexOf(`"first"`)).toBeLessThan(code.indexOf(`"from json"`));
      },
      run: { file: "/out/entry.js", stdout: "first\nfrom json" },
    });

    // first.js runs ahead of second.js and holds the namespace object of second.js, which exists before any file runs.
    itBundled("splitting/NamespaceObjectExistsBeforeItsFileRuns" + (splitting ? "" : "WithoutSplitting"), {
      files: {
        "/entry.js": /* js */ `
          import { held } from "./index.js";
          console.log(typeof held.second, Object.keys(held.second).join(), held.second.two());
        `,
        "/entry2.js": `import { held } from "./index.js"; console.log(typeof held.second);`,
        "/index.js": `export * from "./first.js"; export * as second from "./second.js";`,
        "/first.js": `import { second } from "./index.js"; console.log("first", typeof second); export const held = { second };`,
        "/second.js": `console.log("second"); export function two() { return 2; }`,
      },
      entryPoints: ["/entry.js", "/entry2.js"],
      splitting,
      outdir: "/out",
      format: "esm",
      run: [
        { file: "/out/entry.js", stdout: "first object\nsecond\nobject two 2" },
        { file: "/out/entry2.js", stdout: "first object\nsecond\nobject" },
      ],
    });
  });

  // theme.js is in the chunk that the entry points share. Each chunk that names the class-name object has its own copy.
  for (const [name, [entry, stdout]] of Object.entries({
    Import: [`import { styles } from "./theme.js"; console.log(typeof styles.button);`, "string"],
    EntryExport: [`export { styles } from "./theme.js"; console.log("loaded");`, "loaded"],
    NamespaceObject: [`import * as all from "./again.js"; console.log(typeof all[["styles"][0]].button);`, "string"],
    ImportCall: [
      `import { styles } from "./theme.js"; console.log((await import("./page.js")).page === styles.button);`,
      "true",
    ],
  })) {
    itBundled("splitting/CssModuleObjectNamedThroughReExport" + name, {
      files: {
        "/entry.js": entry,
        "/entry2.js": `import { styles } from "./theme.js"; console.log("entry2", typeof styles.button);`,
        "/theme.js": `export { default as styles } from "./theme.module.css";`,
        "/again.js": `export { styles } from "./theme.js";`,
        "/page.js": `import { styles } from "./theme.js"; export const page = styles.button;`,
        "/theme.module.css": `.button { color: red; }`,
      },
      entryPoints: ["/entry.js", "/entry2.js"],
      splitting: true,
      outdir: "/out",
      format: "esm",
      run: [
        { file: "/out/entry.js", stdout },
        { file: "/out/entry2.js", stdout: "entry2 string" },
      ],
    });
  }

  // first.ts imports from the barrel that is importing it. It runs ahead of the files that the barrel imports later,
  // whatever it names from them. Each graph runs unbundled and bundled; the output must match.
  const barrel = `export * from "./first.ts"; export * from "./second.ts";`;
  const barrelCycleGraphs: Record<string, Record<string, string>> = {
    "a function names a later file": {
      "main.ts": `import { atLoad, viaSecond } from "./index.ts"; console.log(atLoad, viaSecond());`,
      "index.ts": barrel,
      "first.ts": `
        import { two } from "./index.ts";
        export function viaSecond() { return two(); }
        const table = { a: 1 };
        export function lookup(key: "a") { return table[key]; }
      `,
      "second.ts": `
        import { lookup } from "./index.ts";
        export function two() { return 2; }
        export const atLoad = lookup("a");
      `,
    },
    "a default export names a later file": {
      "main.ts": `import { atLoad } from "./index.ts"; import viaSecond from "./first.ts"; console.log(atLoad, viaSecond());`,
      "index.ts": barrel,
      "first.ts": `
        import { two } from "./index.ts";
        export default function () { return two(); }
        export const table = { a: 1 };
      `,
      "second.ts": `
        import { table } from "./index.ts";
        export function two() { return 2; }
        export const atLoad = table.a;
      `,
    },
    "a method names a later file": {
      "main.ts": `import { made } from "./index.ts"; console.log(made.viaSecond());`,
      "index.ts": barrel,
      "first.ts": `
        import { two } from "./index.ts";
        export class First { viaSecond() { return two(); } }
      `,
      "second.ts": `
        import { First } from "./index.ts";
        export function two() { return 2; }
        export const made = new First();
      `,
    },
    "a function of a later file runs at load": {
      "main.ts": `import { early, late } from "./index.ts"; console.log(early, late());`,
      "index.ts": barrel,
      "first.ts": `
        import { late } from "./index.ts";
        export const early = String(late());
      `,
      "second.ts": `
        export var state = ["set"].join();
        export function late() { return state; }
      `,
    },
    "a var of a later file is read at load": {
      "main.ts": `import { early, state } from "./index.ts"; console.log(early, state);`,
      "index.ts": barrel,
      "first.ts": `
        import { state } from "./index.ts";
        export const early = typeof state;
      `,
      "second.ts": `export var state = ["set"].join();`,
    },
    "a static initializer reads a later file": {
      "main.ts": `import { First, state } from "./index.ts"; console.log(First.early, state);`,
      "index.ts": barrel,
      "first.ts": `
        import { state } from "./index.ts";
        export class First { static early = typeof state; }
      `,
      "second.ts": `export var state = ["set"].join();`,
    },
    "the file between the two keeps its place": {
      "main.ts": `import { viaThird } from "./index.ts"; console.log("main", viaThird());`,
      "index.ts": `export * from "./first.ts"; import "./second.ts"; export * from "./third.ts";`,
      "first.ts": `
        import { three } from "./index.ts";
        export function viaThird() { return three(); }
        console.log("first");
      `,
      "second.ts": `console.log("second");`,
      "third.ts": `console.log("third"); export function three() { return 3; }`,
    },
    "a namespace object names a later file": {
      "main.ts": `import "./index.ts"; import * as first from "./first.ts"; console.log(Object.keys(first).join());`,
      "index.ts": `import "./first.ts"; import "./second.ts"; export * from "./third.ts";`,
      "first.ts": `export { three } from "./index.ts"; console.log("first");`,
      "second.ts": `console.log("second");`,
      "third.ts": `console.log("third"); export const three = 3;`,
    },
    "a function of a later file reads a namespace object": {
      "main.ts": `import { early } from "./index.ts"; console.log(early);`,
      "index.ts": barrel,
      "first.ts": `
        import { pick } from "./index.ts";
        console.log("first");
        export const early = pick("three");
      `,
      "second.ts": `
        import * as third from "./third.ts";
        console.log("second");
        export function pick(key: "three") { return third[key](); }
      `,
      "third.ts": `console.log("third"); export function three() { return 3; }`,
    },
  };
  for (const [name, files] of Object.entries(barrelCycleGraphs)) {
    // With two entry points, the cycle is in the chunk that they share.
    for (const splitting of [true, false]) {
      test.concurrent(
        `splitting/BarrelCycleKeepsImportOrder${splitting ? "" : "WithoutSplitting"}: ${name}`,
        async () => {
          const entries = splitting ? ["main", "main2"] : ["main"];
          using dir = tempDir("splitting-barrel-cycle", splitting ? { ...files, "main2.ts": files["main.ts"] } : files);
          const cwd = String(dir);
          const [unbundled, build] = await Promise.all([
            run([bunExe(), "main.ts"], cwd, env),
            Bun.build({
              entrypoints: entries.map(entry => join(cwd, entry + ".ts")),
              outdir: join(cwd, "out"),
              splitting,
              target: "bun",
              format: "esm",
            }),
          ]);
          expect(unbundled.stdout).not.toBe("");
          expect(unbundled.exitCode).toBe(0);
          expect(build.logs).toEqual([]);
          expect(build.outputs.map(output => output.kind).sort()).toEqual(
            splitting ? ["chunk", "entry-point", "entry-point"] : ["entry-point"],
          );
          for (const entry of entries) {
            expect(await run([bunExe(), join("out", entry + ".js")], cwd, env)).toEqual(unbundled);
          }
        },
      );
    }
  }

  // entry.ts loads the shared chunk and enters the A/B cycle at A, so B must
  // initialize first. page.ts enters the cycle at B, and its import() comes
  // before entry.ts's import of a.ts. An import() runs after the entry point's
  // own imports, so it must not decide where the shared chunk starts.
  itBundled("splitting/SharedChunkFollowsStaticImportsBeforeDynamic", {
    files: {
      "/a.ts": /* js */ `
        export * as A from "./a";
        import { B } from "./b";
        export const make = (x: number) => ({ x });
        export const node = { name: "a", deps: [B.node] };
      `,
      "/b.ts": /* js */ `
        export * as B from "./b";
        import { A } from "./a";
        export const node = { name: "b" };
        export const find = (x: number) => A.make(x);
      `,
      "/router.ts": `export const load = () => import("./page");`,
      "/page.ts": /* js */ `
        import { B } from "./b";
        export const page = () => console.log("page", B.node.name, B.find(3).x);
      `,
      "/entry.ts": /* js */ `
        import { load } from "./router";
        import { A } from "./a";
        console.log("entry", A.node.deps[0]?.name ?? "undefined");
        (await load()).page();
      `,
    },
    entryPoints: ["/entry.ts"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: { file: "/out/entry.js", stdout: "entry b\npage b 3" },
  });

  // The same graph with no top-level await: the files that entry.ts and page.ts
  // share fold into the chunk of entry.ts, and their entry bits change with that.
  itFolds("splitting/FoldedSharedFilesFollowStaticImportsBeforeDynamic", {
    files: {
      "/a.ts": /* js */ `
        export * as A from "./a";
        import { B } from "./b";
        export const make = (x: number) => ({ x });
        export const node = { name: "a", deps: [B.node] };
      `,
      "/b.ts": /* js */ `
        export * as B from "./b";
        import { A } from "./a";
        export const node = { name: "b" };
        export const find = (x: number) => A.make(x);
      `,
      "/router.ts": `export const load = () => import("./page");`,
      "/page.ts": /* js */ `
        import { B } from "./b";
        export const page = () => console.log("page", B.node.name, B.find(3).x);
      `,
      "/entry.ts": /* js */ `
        import { load } from "./router";
        import { A } from "./a";
        console.log("entry", A.node.deps[0]?.name ?? "undefined");
        load().then(m => m.page());
      `,
    },
    entryPoints: ["/entry.ts"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    pinned(api) {
      expect(jsOutputs(api)).toEqual(["entry.js", "entry.js", "page.js"]);
    },
    folded(api) {
      expect(jsFilesIn(api)).toHaveLength(2);
    },
    run: { file: "/out/entry.js", stdout: "entry b\npage b 3" },
  });

  // first.js runs ahead of the body of entry.js, so its import() is the first one.
  // late2.js enters the A/B cycle at A, late1.js at B. The chunk that they share
  // follows late2.js.
  itBundled("splitting/SharedChunkFollowsTheImportCallThatRunsFirst", {
    files: {
      "/a.js": /* js */ `
        export * as A from "./a.js";
        import { B } from "./b.js";
        export var node = { name: "a", dep: B.node?.name ?? "undefined" };
      `,
      "/b.js": /* js */ `
        export * as B from "./b.js";
        import { A } from "./a.js";
        export var node = { name: "b" };
        export const readA = () => A.node.dep;
      `,
      "/late1.js": `import { B } from "./b.js"; export const go = () => B.readA();`,
      "/late2.js": `import { A } from "./a.js"; export const go = () => A.node.dep;`,
      "/first.js": `globalThis.late2 = import("./late2.js");`,
      "/entry.js": /* js */ `
        import "./first.js";
        const late1 = import("./late1.js");
        const [m2, m1] = await Promise.all([globalThis.late2, late1]);
        console.log("late2", m2.go(), "late1", m1.go());
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: { file: "/out/entry.js", stdout: "late2 b late1 b" },
  });

  // The namespace object of barrel.js names a before b, but b.js runs first: the shared chunk follows late_b.js.
  itBundled("splitting/SharedChunkOwnerIgnoresNamespaceExportOrder", {
    files: {
      "/x.js": `import { y } from "./y.js"; export const x = "x"; export const readY = () => y;`,
      "/y.js": `import { x } from "./x.js"; export const y = "y" + x;`,
      "/late_a.js": `import { x, readY } from "./x.js"; console.log("late_a", x, readY());`,
      "/late_b.js": `import { y } from "./y.js"; console.log("late_b", y);`,
      "/a.js": `export const a = "a"; (globalThis.loads ??= []).push(() => import("./late_a.js"));`,
      "/b.js": `export const b = "b"; (globalThis.loads ??= []).push(() => import("./late_b.js"));`,
      "/barrel.js": `export { b } from "./b.js"; export { a } from "./a.js";`,
      "/entry.js": /* js */ `
        import * as ns from "./barrel.js";
        console.log(Object.keys(ns).join());
        for (const load of globalThis.loads) await load();
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: { file: "/out/entry.js", stdout: "a,b\nlate_b yx\nlate_a x yx" },
  });

  // entry.js uses only x from pkg, so it does not load loader.js. The import() in
  // loader.js is not one that entry.js comes to: late2.js loads first, enters the
  // A/B cycle at A, and the chunk that late1.js and late2.js share follows it.
  itBundled("splitting/SharedChunkIgnoresImportCallInFileThatEntryDoesNotLoad", {
    files: {
      "/node_modules/pkg/package.json": JSON.stringify({ name: "pkg", main: "index.js", sideEffects: false }),
      "/node_modules/pkg/index.js": `export * from "./x.js"; export * from "./loader.js";`,
      "/node_modules/pkg/x.js": `export const x = 1;`,
      "/node_modules/pkg/loader.js": `export const loadLate1 = () => import("../../late1.js");`,
      "/node_modules/pkg/a.js": /* js */ `
        export * as A from "./a.js";
        import { B } from "./b.js";
        export var node = { name: "a", dep: B.node?.name ?? "undefined" };
      `,
      "/node_modules/pkg/b.js": /* js */ `
        export * as B from "./b.js";
        import { A } from "./a.js";
        export var node = { name: "b" };
        export const readA = () => A.node.dep;
      `,
      "/late1.js": `import { B } from "pkg/b.js"; export const go = () => B.readA();`,
      "/late2.js": /* js */ `
        import { A } from "pkg/a.js";
        import { loadLate1 } from "pkg/loader.js";
        export const go = () => (loadLate1(), A.node.dep);
      `,
      "/entry.js": /* js */ `
        import { x } from "pkg";
        console.log(x);
        const m2 = await import("./late2.js");
        const m1 = await import("./late1.js");
        console.log(m2.go(), m1.go());
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: { file: "/out/entry.js", stdout: "1\nb b" },
  });

  // card.js is in the chunk of w.js alone. The walk first comes to it under r.js, through
  // an import that r.js does not use. Its class-name object still prints with it.
  itBundled("splitting/CssModuleObjectOfFileReachedThroughSplitRequire", {
    files: {
      "/node_modules/ui/package.json": JSON.stringify({ name: "ui", main: "index.js", sideEffects: false }),
      "/node_modules/ui/index.js": `export { Button } from "./button.js"; export { Card } from "./card.js";`,
      "/node_modules/ui/button.js": `export const Button = () => "button";`,
      "/node_modules/ui/card.js": `import styles from "./card.module.css"; export const Card = () => styles.card;`,
      "/node_modules/ui/card.module.css": `.card { color: red; }`,
      "/r.js": `import { Button } from "ui/button.js"; import { Card as Unused } from "ui"; export const x = Button();`,
      "/m.js": `const r = require("./r.js"); console.log(r.x);`,
      "/w.js": `import "./m.js"; import { Card } from "ui/card.js"; console.log(typeof Card());`,
    },
    entryPoints: ["/w.js"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    run: { file: "/out/w.js", stdout: "button\nstring" },
  });

  // e1.js comes first and its import goes through a barrel that re-exports
  // b.js before a.js, but it uses nothing from them, so it does not load the
  // chunk that e2.js and e3.js share. Both of those enter the A/B cycle at A.
  // An entry point that does not load a chunk must not decide where it starts.
  itBundled("splitting/SharedChunkIgnoresEntryPointThatDoesNotLoadIt", {
    files: {
      "/node_modules/lib/package.json": JSON.stringify({ name: "lib", main: "index.js", sideEffects: false }),
      "/node_modules/lib/index.js": /* js */ `
        export * from "./b.js";
        export * from "./a.js";
        export * from "./x.js";
      `,
      "/node_modules/lib/x.js": `export const x = "x";`,
      "/node_modules/lib/a.js": /* js */ `
        export * as A from "./a.js";
        import { B } from "./b.js";
        export var nodeA = { name: "a", dep: B.nodeB?.name ?? "undefined" };
      `,
      "/node_modules/lib/b.js": /* js */ `
        export * as B from "./b.js";
        import { A } from "./a.js";
        export var nodeB = { name: "b" };
        export const readA = () => A.nodeA.name;
      `,
      "/e1.js": `import { x } from "lib"; console.log("e1", x);`,
      "/e2.js": `import { A } from "lib/a.js"; console.log("e2", A.nodeA.dep);`,
      "/e3.js": `import { A } from "lib/a.js"; console.log("e3", A.nodeA.dep);`,
    },
    entryPoints: ["/e1.js", "/e2.js", "/e3.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: [
      { file: "/out/e1.js", stdout: "e1 x" },
      { file: "/out/e2.js", stdout: "e2 b" },
      { file: "/out/e3.js", stdout: "e3 b" },
    ],
  });

  // The same with an import that e1.js does not use: tree shaking drops it, and
  // the import record stays.
  itBundled("splitting/SharedChunkIgnoresUnusedImportOfEarlierEntryPoint", {
    files: {
      "/node_modules/pkg/package.json": JSON.stringify({ name: "pkg", sideEffects: false }),
      "/node_modules/pkg/a.js": /* js */ `
        export * as A from "./a.js";
        import { B } from "./b.js";
        export var node = { name: "a", dep: B.node?.name ?? "undefined" };
      `,
      "/node_modules/pkg/b.js": /* js */ `
        export * as B from "./b.js";
        import { A } from "./a.js";
        export var node = { name: "b" };
        export const readA = () => A.node.name;
      `,
      "/e1.js": `import { B } from "pkg/b.js"; console.log("e1");`,
      "/e2.js": `import { A } from "pkg/a.js"; console.log("e2", A.node.dep);`,
      "/e3.js": `import { A } from "pkg/a.js"; console.log("e3", A.node.dep);`,
    },
    entryPoints: ["/e1.js", "/e2.js", "/e3.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    run: [
      { file: "/out/e1.js", stdout: "e1" },
      { file: "/out/e2.js", stdout: "e2 b" },
      { file: "/out/e3.js", stdout: "e3 b" },
    ],
  });

  // With --target=bun a require() of an ES module is a chunk of its own. At the
  // top level of m1.ts it runs while m1.ts evaluates, and m1.ts comes before
  // mid.ts. So entry.ts enters the A/B cycle at A, through lazy.ts, and B
  // initializes first.
  itBundled("splitting/SharedChunkFollowsTopLevelSplitRequire", {
    files: {
      "/a.ts": /* js */ `
        export * as A from "./a";
        import { B } from "./b";
        export const make = (x: number) => ({ x });
        export const node = { name: "a", deps: [B.node] };
      `,
      "/b.ts": /* js */ `
        export * as B from "./b";
        import { A } from "./a";
        export const node = { name: "b" };
        export const find = (x: number) => A.make(x);
      `,
      "/lazy.ts": /* js */ `
        import { A } from "./a";
        export const lazy = () => A.node.deps[0]?.name ?? "undefined";
      `,
      "/m1.ts": `const { lazy } = require("./lazy"); export const viaLazy = lazy();`,
      "/mid.ts": `import { B } from "./b"; export const b = B;`,
      "/entry.ts": /* js */ `
        import { viaLazy } from "./m1";
        import { b } from "./mid";
        console.log("entry", viaLazy, b.find(1).x);
      `,
    },
    entryPoints: ["/entry.ts"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      expect(jsFilesIn(api).length).toBeGreaterThan(2);
    },
    run: { file: "/out/entry.js", stdout: "entry b 1" },
  });

  // Two files require r.ts at their top level. g.ts runs first: entry.ts imports it
  // ahead of h.ts and ahead of its own require(). So the A/B cycle is entered at A,
  // through r.ts, and B initializes first.
  itBundled("splitting/SharedChunkFollowsTheSplitRequireThatRunsFirst", {
    files: {
      "/a.ts": /* js */ `
        export * as A from "./a";
        import { B } from "./b";
        export const node = { name: "a", deps: [B.node] };
      `,
      "/b.ts": /* js */ `
        export * as B from "./b";
        import { A } from "./a";
        export const node = { name: "b" };
        export const find = () => A.node.name;
      `,
      "/r.ts": `import { A } from "./a"; export const r = A.node.deps[0]?.name ?? "undefined";`,
      "/g.ts": `const { r } = require("./r"); export const g = r;`,
      "/h.ts": `import { B } from "./b"; export const h = B.node.name;`,
      "/entry.ts": /* js */ `
        import { g } from "./g";
        import { h } from "./h";
        const { r } = require("./r");
        console.log("entry", g, h, r);
      `,
    },
    entryPoints: ["/entry.ts"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    run: { file: "/out/entry.js", stdout: "entry b b b" },
  });

  // import() of another chunk is printed as import(); it does not pull the
  // runtime's __require into the bundle.
  itBundled("splitting/DynamicImportDoesNotNeedRequireShim", {
    files: {
      "/entry.js": /* js */ `
        import('./lazy.js').then(m => console.log(m.default))
      `,
      "/lazy.js": /* js */ `
        export default 'lazy'
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    target: "browser",
    onAfterBundle(api) {
      expect(jsFilesIn(api)).toHaveLength(2);
      for (const f of jsFilesIn(api)) api.expectFile("/out/" + f).not.toContain("require");
    },
    run: { file: "/out/entry.js", stdout: "lazy" },
  });

  // A chunk shared only by lazy modules must stay lazy: folding it anywhere
  // would make the entry (or one of the lazy modules) load it early.
  itBundled("splitting/MinChunkSizeKeepsLazyOnlySharedChunk", {
    files: {
      "/entry.js": /* js */ `
        console.log('entry')
        import('./a.js').then(m => m.a()).then(() => import('./b.js')).then(m => m.b())
      `,
      "/a.js": /* js */ `
        import { common } from './common.js'
        export function a() { console.log('a', common) }
      `,
      "/b.js": /* js */ `
        import { common } from './common.js'
        export function b() { console.log('b', common) }
      `,
      "/common.js": /* js */ `
        console.log('common evaluated')
        export const common = 'c'
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    minChunkSize: 1024 * 1024,
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      expect(jsFilesIn(api)).toHaveLength(4);
      api.expectFile("/out/entry.js").not.toContain("common evaluated");
    },
    run: { file: "/out/entry.js", stdout: "entry\ncommon evaluated\na c\nb c" },
  });

  // `b` is only ever loaded through `a`, so code shared by exactly {a, b} is
  // always loaded together with `a`'s own chunk — but `a` has exports, and
  // folding into it would add `helper` to what `import('./a.js')` resolves
  // to, so the shared chunk stays.
  itFolds("splitting/MinChunkSizeFoldsNestedLazyShared", {
    files: {
      "/entry.js": /* js */ `
        console.log('entry')
        import('./a.js').then(m => m.a())
      `,
      "/a.js": /* js */ `
        import { helper } from './helper.js'
        export function a() {
          console.log('a', helper())
          return import('./b.js').then(m => m.b())
        }
      `,
      "/b.js": /* js */ `
        import { helper } from './helper.js'
        export function b() { console.log('b', helper()) }
      `,
      "/helper.js": /* js */ `
        export function helper() { return 'h' }
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    minChunkSize: 1024 * 1024,
    outdir: "/out",
    format: "esm",
    pinned(api) {
      expect(jsOutputs(api)).toEqual(["a.js", "b.js", "entry.js", "entry.js", "entry.js"]);
    },
    folded(api) {
      expect(jsFilesIn(api)).toHaveLength(4);
      expect(jsOutput(api, "entry.entry")).not.toContain("helper");
      expect(jsOutput(api, "b")).not.toMatch(/from "\.\/a-[a-z0-9]{8}\.js"/);
    },
    run: { file: "/out/entry.js", stdout: "entry\na h\nb h" },
  });

  // With two user entries that both `import()` the same module, code shared
  // by {entry1, lazy} must not fold into entry1: entry2 can load `lazy`
  // without ever running entry1. Its top-level side effect also keeps it out
  // of the chunk all three entries load.
  itBundled("splitting/MinChunkSizeKeepsSharedWithSeparateEntry", {
    files: {
      "/entry1.js": /* js */ `
        import { shared } from './shared.js'
        console.log('entry1', shared())
        import('./lazy.js').then(m => console.log('lazy', m.lazy()))
      `,
      "/entry2.js": /* js */ `
        console.log('entry2')
        import('./lazy.js').then(m => console.log('lazy', m.lazy()))
      `,
      "/lazy.js": /* js */ `
        import { shared } from './shared.js'
        export function lazy() { return shared() + 1 }
      `,
      "/shared.js": /* js */ `
        console.log('shared evaluated')
        export function shared() { return 41 }
      `,
    },
    entryPoints: ["/entry1.js", "/entry2.js"],
    splitting: true,
    minChunkSize: 1024 * 1024,
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      // entry1, entry2, lazy, the {entry1, lazy} chunk, and the {entry1, entry2} modulepreload runtime.
      expect(jsFilesIn(api)).toHaveLength(5);
      expect(jsOutput(api, "lazy")).not.toContain('from "./entry1.js"');
    },
    run: [
      { file: "/out/entry1.js", stdout: "shared evaluated\nentry1 41\nlazy 42" },
      { file: "/out/entry2.js", stdout: "entry2\nshared evaluated\nlazy 42" },
    ],
  });

  // A chunk with no top-level side effects may fold into a chunk loaded by a
  // superset of its entries (here: the common.js chunk every entry loads, so
  // entry1 carries an unused function); one with side effects may not.
  itBundled("splitting/MinChunkSizeFoldsPureChunkIntoSuperset", {
    files: {
      "/entry1.js": /* js */ `
        import './common.js'
        import { impure } from './impure.js'
        console.log('entry1', impure())
        import('./lazy.js').then(m => console.log('lazy', m.lazy()))
      `,
      "/entry2.js": /* js */ `
        import './common.js'
        import { pure } from './pure.js'
        console.log('entry2', pure())
        import('./lazy.js').then(m => console.log('lazy', m.lazy()))
      `,
      "/lazy.js": /* js */ `
        import './common.js'
        import { pure } from './pure.js'
        import { impure } from './impure.js'
        export function lazy() { return pure() + impure() }
      `,
      "/common.js": /* js */ `
        console.log('common evaluated')
      `,
      "/pure.js": /* js */ `
        export function pure() { return 40 }
      `,
      // Padded: what an entry may gain from such folds is a small fraction of
      // the source it already loads, and entry1 must afford pure.js.
      "/impure.js": /* js */ `
        console.log('impure evaluated')
        export function impure() { return 2 }
        // ${Buffer.alloc(8 * 1024, "padding ").toString()}
      `,
    },
    entryPoints: ["/entry1.js", "/entry2.js"],
    splitting: true,
    minChunkSize: 1024 * 1024,
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      // entry1, entry2, lazy, the {entry1, lazy} chunk holding impure.js, and
      // the common.js chunk every entry loads, now also holding pure.js
      // (formerly its own {entry2, lazy} chunk).
      expect(jsFilesIn(api)).toHaveLength(5);
      const pureChunk = jsFilesIn(api).find(f => api.readFile("/out/" + f).includes("return 40"))!;
      api.expectFile("/out/" + pureChunk).toContain("common evaluated");
      api.expectFile("/out/" + pureChunk).not.toContain("impure evaluated");
      api.expectFile("/out/entry1.js").toContain(`"./${pureChunk}"`);
    },
    run: [
      { file: "/out/entry1.js", stdout: "common evaluated\nimpure evaluated\nentry1 2\nlazy 42" },
      { file: "/out/entry2.js", stdout: "common evaluated\nentry2 40\nimpure evaluated\nlazy 42" },
    ],
  });

  // The folded code is exported from the entry chunk for the lazy chunk to
  // import; those aliases must not collide with the entry's own exports.
  itBundled("splitting/MinChunkSizeEntryExportAliasCollision", {
    files: {
      "/entry.js": /* js */ `
        import { shared } from './shared.js'
        export { shared }
        export const lazy = import('./lazy.js').then(m => m.lazy())
      `,
      "/lazy.js": /* js */ `
        import { shared } from './shared.js'
        export function lazy() { return shared() + 1 }
      `,
      "/shared.js": /* js */ `
        export function shared() { return 41 }
      `,
      "/run.js": /* js */ `
        import { shared, lazy } from './out/entry.js'
        console.log(shared(), await lazy)
      `,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    minChunkSize: 1024,
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      // entry.js exports `shared` itself, so nothing folds into it.
      expect(jsFilesIn(api)).toHaveLength(3);
    },
    run: { file: "/run.js", stdout: "41 42" },
  });

  // A user entry point that is also import()ed is still a process root:
  // nothing is guaranteed to be loaded before it, so the {main, d} chunk is
  // not "always loaded with main" and must not fold into main.js.
  itBundled("splitting/MinChunkSizeKeepsImportedUserEntryAsRoot", {
    files: {
      "/main.js": /* js */ `
        import { shared } from './shared.js'
        console.log('main', shared())
        import('./b.js')
      `,
      "/b.js": /* js */ `
        console.log('b')
        import('./d.js').then(m => console.log('d', m.d()))
      `,
      "/d.js": /* js */ `
        import { shared } from './shared.js'
        export function d() { return shared() + 1 }
      `,
      "/shared.js": /* js */ `
        export function shared() { return 41 }
      `,
    },
    entryPoints: ["/main.js", "/b.js"],
    splitting: true,
    minChunkSize: 1024,
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      // main, b, d, the {main, d} chunk holding shared.js, and the {main, b} modulepreload runtime.
      expect(jsFilesIn(api)).toHaveLength(5);
      api.expectFile("/out/main.js").not.toContain("41");
      expect(jsOutput(api, "d")).not.toContain('from "./main.js"');
    },
    run: { file: "/out/b.js", stdout: "b\nd 42" },
  });

  // `cmd` is import()ed from main and from `sub`, which only repl loads, so
  // whichever way it loads, main or repl came first: the {main, repl, cmd}
  // chunk is loaded exactly when the {main, repl} chunk is and folds into it,
  // even though no single entry precedes `cmd` on every path.
  itBundled("splitting/FoldsChunkWhoseImportersTheKeyCovers", {
    files: {
      "/main.js": /* js */ `
        import { shared } from './shared.js'
        import { common } from './common.js'
        console.log('main', shared(), common())
        import('./cmd.js').then(m => console.log('cmd', m.cmd()))
      `,
      "/repl.js": /* js */ `
        import { shared } from './shared.js'
        import { common } from './common.js'
        console.log('repl', shared(), common())
        import('./sub.js')
      `,
      "/sub.js": /* js */ `
        console.log('sub')
        import('./cmd.js').then(m => console.log('cmd', m.cmd()))
      `,
      "/cmd.js": /* js */ `
        import { shared } from './shared.js'
        export function cmd() { return shared() + 1 }
      `,
      "/shared.js": /* js */ `
        console.log('shared evaluated')
        export function shared() { return 41 }
      `,
      "/common.js": /* js */ `
        export function common() { return 'common' }
      `,
    },
    entryPoints: ["/main.js", "/repl.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      // main, repl, sub, cmd, and one {main, repl} chunk holding common.js
      // and shared.js.
      expect(jsFilesIn(api)).toHaveLength(5);
      const sharedChunk = chunkContaining(api, "shared evaluated");
      api.expectFile("/out/" + sharedChunk).toContain("common");
      expect(jsOutput(api, "cmd")).toContain(`from "./${sharedChunk}"`);
    },
    run: [
      { file: "/out/main.js", stdout: "shared evaluated\nmain 41 common\ncmd 42" },
      { file: "/out/repl.js", stdout: "shared evaluated\nrepl 41 common\nsub\ncmd 42" },
    ],
  });

  // Lazy modules that import() each other: `d` is only reached through `x`,
  // which `main` or `y` loads, and `y` only through `x`, so `main` always
  // comes first and the {main, d} chunk folds into main.js.
  itFolds("splitting/FoldsChunkBehindDynamicImportCycle", {
    files: {
      "/main.js": /* js */ `
        import { shared } from './shared.js'
        console.log('main', shared())
        import('./x.js')
      `,
      "/x.js": /* js */ `
        console.log('x')
        export const y = () => import('./y.js')
        import('./d.js').then(m => console.log('d', m.d()))
      `,
      "/y.js": /* js */ `
        export const x = () => import('./x.js')
      `,
      "/d.js": /* js */ `
        import { shared } from './shared.js'
        export function d() { return shared() + 1 }
      `,
      "/shared.js": /* js */ `
        export function shared() { return 41 }
      `,
    },
    entryPoints: ["/main.js"],
    splitting: true,
    outdir: "/out",
    format: "esm",
    pinned(api) {
      expect(jsOutputs(api)).toEqual(["d.js", "main.js", "main.js", "x.js", "y.js"]);
    },
    folded(api) {
      expect(jsOutputs(api)).toEqual(["d.js", "main.entry.js", "x.js", "y.js"]);
      expect(jsOutput(api, "main.entry")).toContain("41");
      expect(jsOutput(api, "d")).toMatch(/from "\.\/main\.entry-[a-z0-9]{8}\.js"/);
    },
    run: { file: "/out/main.js", stdout: "main 41\nx\nd 42" },
  });

  // Folding a chunk with side effects into a pure one (rule 1) makes the
  // result impure, so it may not then move into a superset chunk (rule 2).
  itBundled("splitting/MinChunkSizeFoldedImpurityBlocksSupersetFold", {
    files: {
      "/a.js": /* js */ `
        import { kx } from './px.js'
        import { my } from './my.js'
        import { big } from './big.js'
        console.log('a', kx + my + big.length)
        import('./x.js')
        import('./y.js')
      `,
      "/b.js": /* js */ `
        import { kx } from './px.js'
        import { my } from './my.js'
        import { big } from './big.js'
        console.log('b', kx + my + big.length)
      `,
      "/c.js": /* js */ `
        import { big } from './big.js'
        console.log('c', big.length)
      `,
      "/x.js": /* js */ `
        import { kx } from './px.js'
        import { big } from './big.js'
        console.log('x', kx + big.length)
      `,
      "/y.js": /* js */ `
        import { my } from './my.js'
        console.log('y', my)
      `,
      // Larger than my.js so it is the class parent the side effect folds into.
      "/px.js": /* js */ `
        export const kx = 1 // ${Buffer.alloc(100, "p").toString()}
      `,
      "/my.js": /* js */ `
        console.log('my.js side effect')
        export const my = 2
      `,
      "/big.js": /* js */ `
        export const big = "${Buffer.alloc(20000, "x").toString()}"
      `,
    },
    entryPoints: ["/a.js", "/b.js", "/c.js"],
    splitting: true,
    minChunkSize: 1024,
    outdir: "/out",
    format: "esm",
    run: { file: "/out/c.js", stdout: "c 20000" },
  });

  // A static import of a CommonJS module is a top-level require_lib() call
  // in the importer. f.js may still move into g.js's chunk: that chunk
  // imports main.js, which has already made the call by then, so repeating it
  // does nothing.
  itFolds("splitting/MinChunkSizeFoldsImporterOfInitializedWrappedModule", {
    files: {
      "/main.js": /* js */ `
        import lib from './lib.cjs'
        import { shared } from './shared.js'
        console.log('main', shared.length + lib.v)
        const routes = { a: () => import('./a.js'), b: () => import('./b.js'), c: () => import('./c.js') }
        if (process.argv[2]) routes[process.argv[2]]().then(m => console.log(m.default()))
      `,
      "/a.js": /* js */ `
        import { f } from './f.js'
        import { g } from './g.js'
        export default () => 'a ' + (f() + g())
      `,
      "/b.js": /* js */ `
        import { f } from './f.js'
        import { g } from './g.js'
        export default () => 'b ' + (f() + g())
      `,
      "/c.js": /* js */ `
        import { g } from './g.js'
        export default () => 'c ' + g()
      `,
      "/f.js": /* js */ `
        import lib from './lib.cjs'
        export const f = () => lib.v
      `,
      "/g.js": /* js */ `
        import { shared } from './shared.js'
        console.log('g evaluated')
        export const g = () => shared.length
      `,
      "/lib.cjs": /* js */ `
        console.log('lib evaluated')
        module.exports = { v: 1 }
      `,
      "/shared.js": /* js */ `
        export const shared = "${Buffer.alloc(20000, "x").toString()}"
      `,
    },
    entryPoints: ["/main.js"],
    splitting: true,
    minChunkSize: 1024,
    outdir: "/out",
    format: "esm",
    pinned(api) {
      expect(jsOutputs(api)).toEqual(["a.js", "b.js", "c.js", "main.js", "main.js", "main.js", "main.js"]);
    },
    folded(api) {
      // main, a, b, c and g.js's chunk, now holding f.js.
      expect(jsFilesIn(api)).toHaveLength(5);
      api.expectFile("/out/" + chunkContaining(api, "g evaluated")).toContain("var f = ");
    },
    run: [
      { file: "/out/main.js", stdout: "lib evaluated\nmain 20001" },
      { file: "/out/main.js", args: ["a"], stdout: "lib evaluated\nmain 20001\ng evaluated\na 20001" },
    ],
  });

  // c.js moves into t.js's chunk as above. r1 imports c.js, then x.js, then
  // t.js: c.js's require_lib() call (a no-op there) must not pull the whole
  // t.js chunk, and its side effect, ahead of x.js's chunk.
  itFolds("splitting/MinChunkSizeHoistedRequireKeepsChunkOrder", {
    files: {
      "/main.js": /* js */ `
        import lib from './lib.cjs'
        import { shared } from './shared.js'
        console.log('main', shared.length + lib.v)
        const routes = { r1: () => import('./r1.js'), r2: () => import('./r2.js'), r3: () => import('./r3.js') }
        if (process.argv[2]) routes[process.argv[2]]()
      `,
      "/r1.js": /* js */ `
        import { c } from './c.js'
        import './x.js'
        import { t } from './t.js'
        console.log('r1', c() + t)
      `,
      "/r2.js": /* js */ `
        import { c } from './c.js'
        import { t } from './t.js'
        console.log('r2', c() + t)
      `,
      "/r3.js": /* js */ `
        import './x.js'
        import { t } from './t.js'
        console.log('r3', t)
      `,
      "/c.js": /* js */ `
        import lib from './lib.cjs'
        export const c = () => lib.v
      `,
      "/x.js": `console.log('x')`,
      "/t.js": /* js */ `
        import { shared } from './shared.js'
        console.log('t evaluated')
        export const t = shared.length
      `,
      "/lib.cjs": /* js */ `
        console.log('lib evaluated')
        module.exports = { v: 1 }
      `,
      "/shared.js": /* js */ `
        export const shared = "${Buffer.alloc(20000, "x").toString()}"
      `,
    },
    entryPoints: ["/main.js"],
    splitting: true,
    minChunkSize: 1024,
    outdir: "/out",
    format: "esm",
    pinned(api) {
      expect(jsOutputs(api)).toEqual([
        "main.js",
        "main.js",
        "main.js",
        "main.js",
        "main.js",
        "r1.js",
        "r2.js",
        "r3.js",
      ]);
    },
    folded(api) {
      // main, r1, r2, r3, x.js's chunk and t.js's chunk, now holding c.js.
      expect(jsFilesIn(api)).toHaveLength(6);
      api.expectFile("/out/" + chunkContaining(api, "t evaluated")).toContain("var c = ");
    },
    run: { file: "/out/main.js", args: ["r1"], stdout: "lib evaluated\nmain 20001\nx\nt evaluated\nr1 20001" },
  });

  // Here nothing main.js loads initializes lib.cjs, so moving f.js (and its
  // require_lib() call) into main.js would run lib.cjs at startup.
  itFolds("splitting/MinChunkSizeKeepsFirstInitializerOfWrappedModule", {
    files: {
      "/main.js": /* js */ `
        import { shared } from './shared.js'
        console.log('main', shared.length)
        const routes = { a: () => import('./a.js'), b: () => import('./b.js') }
        if (process.argv[2]) routes[process.argv[2]]().then(m => console.log(m.default()))
      `,
      "/a.js": /* js */ `
        import { f } from './f.js'
        export default () => 'a ' + f()
      `,
      "/b.js": /* js */ `
        import { f } from './f.js'
        export default () => 'b ' + f()
      `,
      "/f.js": /* js */ `
        import lib from './lib.cjs'
        export const f = () => lib.v
      `,
      "/lib.cjs": /* js */ `
        console.log('lib evaluated')
        module.exports = { v: 1 }
      `,
      "/shared.js": /* js */ `
        export const shared = "${Buffer.alloc(20000, "x").toString()}"
      `,
    },
    entryPoints: ["/main.js"],
    splitting: true,
    minChunkSize: 1024 * 1024,
    outdir: "/out",
    format: "esm",
    pinned(api) {
      expect(jsOutputs(api)).toEqual(["a.js", "b.js", "main.js", "main.js", "main.js"]);
    },
    folded(api) {
      expect(jsFilesIn(api)).toHaveLength(4);
      expect(jsOutput(api, "main.entry")).not.toContain("lib evaluated");
    },
    run: [
      { file: "/out/main.js", stdout: "main 20000" },
      { file: "/out/main.js", args: ["b"], stdout: "main 20000\nlib evaluated\nb 1" },
    ],
  });

  // Off unless asked for, on every target; `minChunkSize: 0` is the same as
  // leaving it out.
  for (const [name, options, outputs] of [
    ["Browser", {}, 4],
    ["BrowserZero", { minChunkSize: 0 }, 4],
    // Only main.js could take f.js, and nothing folds into an entry point without [hash] in its name.
    ["BrowserOn", { minChunkSize: 16 * 1024 }, 4],
    ["BrowserOnHashedEntry", { minChunkSize: 16 * 1024, entryNaming: "[name].entry-[hash].[ext]" }, 3],
    ["Bun", { target: "bun" }, 4],
    ["BunOn", { target: "bun", minChunkSize: 16 * 1024 }, 4],
    ["BunOnHashedEntry", { target: "bun", minChunkSize: 16 * 1024, entryNaming: "[name].entry-[hash].[ext]" }, 3],
    ["Node", { target: "node" }, 4],
  ] as const) {
    itBundled("splitting/MinChunkSizeDefault" + name, {
      files: {
        "/main.js": /* js */ `
          import { shared } from './shared.js'
          console.log('main', shared.length)
          const routes = { a: () => import('./a.js'), b: () => import('./b.js') }
          if (process.argv[2]) routes[process.argv[2]]().then(m => console.log(m.default()))
        `,
        "/a.js": /* js */ `
          import { f } from './f.js'
          export default () => 'a ' + f()
        `,
        "/b.js": /* js */ `
          import { f } from './f.js'
          export default () => 'b ' + f()
        `,
        "/f.js": /* js */ `
          export const f = () => 1
        `,
        "/shared.js": /* js */ `
          export const shared = "${Buffer.alloc(20000, "x").toString()}"
        `,
      },
      entryPoints: ["/main.js"],
      splitting: true,
      outdir: "/out",
      format: "esm",
      ...options,
      onAfterBundle(api) {
        expect(jsFilesIn(api)).toHaveLength(outputs);
        launchHashedEntry(api, "main");
      },
      run: { file: "/out/main.js", args: ["a"], stdout: "main 20000\na 1" },
    });
  }

  // pkg's barrel stays live (`export *`) inside entry.js and has import
  // records for b.js and b2.js, which only lazy routes use. Those records print
  // nothing and must not count as entry.js importing the b.js chunks: if they
  // did, c.js (which does import them) could move into entry.js, entry.js
  // would import the b.js chunk, and that chunk imports require_lib from
  // entry.js — a static cycle that reads require_lib before it is assigned.
  itFolds("splitting/MinChunkSizeBarrelRecordIsNotAnImport", {
    files: {
      "/entry.js": /* js */ `
        import lib from "lib"
        import { A } from "pkg"
        import { big } from "./big.js"
        console.log("entry", A, lib.v, big.length)
        if (process.argv[2] === "r1") import("./r1.js")
        if (process.argv[2] === "all") [import("./r2.js"), import("./r3.js"), import("./r4.js")]
      `,
      "/big.js": `export const big = "${Buffer.alloc(40000, "x").toString()}"`,
      "/c.js": /* js */ `
        import { B, B2 } from "pkg"
        export const c = () => B + B2
      `,
      "/r1.js": `import { c } from "./c.js"; console.log("r1", c())`,
      "/r2.js": `import { c } from "./c.js"; console.log("r2", c())`,
      "/r3.js": `import { B } from "pkg"; console.log("r3", B)`,
      "/r4.js": `import { B2 } from "pkg"; console.log("r4", B2)`,
      "/node_modules/pkg/package.json": JSON.stringify({ name: "pkg", main: "index.js", sideEffects: false }),
      "/node_modules/pkg/index.js": /* js */ `
        export * from "./star.js"
        export { A } from "./a.js"
        export { B } from "./b.js"
        export { B2 } from "./b2.js"
      `,
      "/node_modules/pkg/star.js": `export const S = 1`,
      "/node_modules/pkg/a.js": `export const A = "A"`,
      // A top-level require() runs lib, so these chunks have a side effect and
      // may only be imported where they already were.
      "/node_modules/pkg/b.js": `const lib = require("lib"); export const B = lib.v`,
      "/node_modules/pkg/b2.js": `const lib = require("lib"); export const B2 = lib.w`,
      "/node_modules/lib/package.json": JSON.stringify({ name: "lib", main: "index.js" }),
      "/node_modules/lib/index.js": `module.exports = { v: 1, w: 2 }`,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    minChunkSize: 1024,
    outdir: "/out",
    format: "esm",
    pinned(api) {
      expect(jsOutputs(api)).toEqual([
        "entry.js",
        "entry.js",
        "entry.js",
        "entry.js",
        "entry.js",
        "r1.js",
        "r2.js",
        "r3.js",
        "r4.js",
      ]);
    },
    folded(api) {
      // entry, r1..r4, and the c.js, b.js and b2.js chunks.
      expect(jsFilesIn(api)).toHaveLength(8);
      expect(jsOutput(api, "entry.entry")).not.toMatch(/^import /m);
    },
    run: { file: "/out/entry.js", args: ["r1"], stdout: "entry A 1 40000\nr1 3" },
  });

  // An entry point runs its own code when loaded, so its chunk never moves,
  // whatever it imports.
  itBundled("splitting/MinChunkSizeKeepsImporterOfWrappedModule", {
    files: {
      "/main.js": /* js */ `
        import { shared } from './shared.js'
        console.log('main', shared.length)
        import('./lazy.js').then(m => console.log('lazy', m.f()))
      `,
      "/lazy.js": /* js */ `
        import lib from './lib.cjs'
        import { shared } from './shared.js'
        export const f = () => shared.length + lib.v
      `,
      "/lib.cjs": /* js */ `
        console.log('lib evaluated')
        module.exports = { v: 1 }
      `,
      "/shared.js": /* js */ `
        export const shared = "${Buffer.alloc(20000, "x").toString()}"
      `,
    },
    entryPoints: ["/main.js"],
    splitting: true,
    minChunkSize: 1024,
    outdir: "/out",
    format: "esm",
    run: { file: "/out/main.js", stdout: "main 20000\nlib evaluated\nlazy 20001" },
  });

  // The {x, y} chunk (c0.js, c.js) folds into q.js's {x, y, z, w} chunk and
  // takes d.js's {x, y, z} chunk along as a new import of it, so d.js is then
  // loaded wherever q.js is and folds there too; nothing may land in main.js,
  // which must not run q.js's side effect at startup.
  itFolds("splitting/MinChunkSizeTracksLoadConditionsAcrossFolds", {
    files: {
      "/main.js": /* js */ `
        import { mxy } from './mxy.js'
        console.log('main', mxy.length)
        if (process.argv[2]) {
          import('./x.js'); import('./y.js'); import('./z.js'); import('./w.js')
        }
      `,
      // c0.js is visited before c.js, so the {x, y} chunk is a candidate
      // before d.js's {x, y, z} chunk is.
      "/x.js": /* js */ `
        import { c0 } from './c0.js'
        import { mxy } from './mxy.js'
        import { c } from './c.js'
        import { q } from './q.js'
        console.log('x', mxy.length, c() + c0(), q)
      `,
      "/y.js": /* js */ `
        import { c0 } from './c0.js'
        import { mxy } from './mxy.js'
        import { c } from './c.js'
        import { q } from './q.js'
        console.log('y', mxy.length, c() + c0(), q)
      `,
      "/z.js": /* js */ `
        import { zd } from './zd.js'
        import { q } from './q.js'
        console.log('z', zd(), q)
      `,
      "/w.js": /* js */ `
        import { q } from './q.js'
        console.log('w', q)
      `,
      "/c0.js": /* js */ `
        export function c0() { return 0 }
      `,
      "/c.js": /* js */ `
        import { d } from './d.js'
        export function c() { return d() + 1 }
      `,
      "/zd.js": /* js */ `
        import { d } from './d.js'
        export function zd() { return d() + 2 }
      `,
      "/d.js": /* js */ `
        export function d() { return 1 }
      `,
      "/mxy.js": /* js */ `
        export const mxy = "${Buffer.alloc(12000, "x").toString()}"
      `,
      "/q.js": /* js */ `
        console.log('q evaluated')
        export const q = "${Buffer.alloc(8000, "q").toString()}".length
      `,
    },
    entryPoints: ["/main.js"],
    splitting: true,
    minChunkSize: 1024,
    outdir: "/out",
    format: "esm",
    pinned(api) {
      expect(jsOutputs(api)).toEqual(["main.js", "main.js", "main.js", "w.js", "x.js", "y.js", "z.js"]);
    },
    folded(api) {
      // main (with mxy.js), x, y, z, w and the q.js chunk holding c0, c and d.
      expect(jsFilesIn(api)).toHaveLength(6);
      const q = chunkContaining(api, "q evaluated");
      for (const f of ["c0", "c", "d"]) api.expectFile("/out/" + q).toContain(`function ${f}()`);
      expect(jsOutput(api, "main.entry")).not.toContain("q evaluated");
    },
    run: { file: "/out/main.js", stdout: "main 12000" },
  });

  // Import attributes describe the source file; once the target is a chunk
  // they are dropped (an external target keeps them).
  itBundled("splitting/DynamicImportAttributesDroppedForChunk", {
    files: {
      "/entry.js": /* js */ `
        const { default: d } = await import("./d.json", { with: { type: "json" } });
        const ext = import("./ext.json", { with: { type: "json" } }).catch(() => {});
        console.log(d.k);
      `,
      "/d.json": `{ "k": "v" }`,
    },
    external: ["./ext.json"],
    splitting: true,
    format: "esm",
    outdir: "/out",
    run: { file: "/out/entry.js", stdout: "v" },
    onAfterBundle(api) {
      const entry = api.readFile("/out/entry.js");
      expect(entry).toMatch(/import\("\.\/d-[a-z0-9]+\.js"\)/);
      expect(entry).toMatch(/import\("\.\/ext\.json", \{\s*with: \{\s*type: "json"/);
    },
  });

  // With target bun, a require() of a bundled ES module becomes a chunk of its
  // own, loaded synchronously with import.meta.require() when the call runs.
  const splitRequireFiles = {
    "/main.ts": /* ts */ `
      import { getTool } from './registry.ts'
      console.log("main")
      console.log(getTool().name)
    `,
    "/registry.ts": /* ts */ `
      export function getTool() {
        return require('./tool.ts').Tool
      }
    `,
    "/tool.ts": /* ts */ `
      import { helper } from './helper.ts'
      console.log("tool evaluated")
      export const Tool = { name: "tool:" + helper() }
    `,
    "/helper.ts": /* ts */ `
      export function helper() { return "helped" }
    `,
  };

  const toolChunk = (api: BundlerTestBundleAPI) => chunkContaining(api, "tool evaluated");

  for (const backend of ["cli", "api"] as const) {
    itBundled(`splitting/SplitRequireEmitsChunk-${backend}`, {
      files: splitRequireFiles,
      entryPoints: ["/main.ts"],
      splitting: true,
      target: "bun",
      outdir: "/out",
      format: "esm",
      metafile: true,
      backend,
      assertNotPresent: { "/out/main.js": "tool evaluated" },
      onAfterBundle(api) {
        const chunk = toolChunk(api);
        api.expectFile("/out/main.js").toContain(`import.meta.require("./${chunk}")`);
        const metafile = JSON.parse(api.readFile("/metafile.json"));
        const output = (name: string) =>
          Object.entries<any>(metafile.outputs).find(([k]) => k.endsWith("/" + name))![1];
        expect(output("main.js").imports.map((i: any) => i.kind)).toEqual(["require-call"]);
        expect(output("main.js").imports[0].path.endsWith("/" + chunk)).toBe(true);
        expect(Object.keys(output(chunk).inputs).some(k => k.endsWith("tool.ts"))).toBe(true);
      },
      run: { file: "/out/main.js", stdout: "main\ntool evaluated\ntool:helped" },
    });
  }

  itBundled("splitting/SplitRequireOffKeepsWrapper", {
    files: splitRequireFiles,
    entryPoints: ["/main.ts"],
    splitting: true,
    splitRequire: false,
    target: "bun",
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      expect(jsFilesIn(api)).toEqual(["main.js"]);
      api.expectFile("/out/main.js").not.toContain("import.meta.require");
    },
    run: { file: "/out/main.js", stdout: "main\ntool evaluated\ntool:helped" },
  });

  // The require() is inside a function that tree shaking removes: no chunk,
  // the same as a dead import().
  itBundled("splitting/SplitRequireDeadTargetGetsNoChunk", {
    files: {
      ...splitRequireFiles,
      "/main.ts": /* ts */ `
        import { getTool } from './registry.ts'
        if (FEATURE_TOOL) console.log(getTool().name)
        console.log("main")
      `,
    },
    entryPoints: ["/main.ts"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    define: { FEATURE_TOOL: "false" },
    onAfterBundle(api) {
      expect(jsFilesIn(api)).toEqual(["main.js"]);
      api.expectFile("/out/main.js").not.toContain("tool evaluated");
    },
    run: { file: "/out/main.js", stdout: "main" },
  });

  // A CommonJS target keeps the in-chunk wrapper: require() must keep
  // returning module.exports, not a namespace.
  itBundled("splitting/SplitRequireLeavesCommonJSTargetInline", {
    files: {
      "/main.ts": /* ts */ `
        console.log(require('./cjs.js').value, require('./cjs.js')())
      `,
      "/cjs.js": /* js */ `
        module.exports = function () { return "called" }
        module.exports.value = "cjs value"
      `,
    },
    entryPoints: ["/main.ts"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      expect(jsFilesIn(api)).toEqual(["main.js"]);
    },
    run: { file: "/out/main.js", stdout: "cjs value called" },
  });

  // A split require() of a lifted `module.exports = require()` file that the
  // linker wraps again because its target is CommonJS: the chunk's only
  // export is `default: module.exports`, so the call reads `.default` and
  // returns `module.exports`, not the chunk namespace.
  // https://github.com/oven-sh/bun/issues/41236
  itBundled("splitting/SplitRequireOfRewrappedLiftedCommonJS#41236", {
    files: {
      "/main.ts": /* ts */ `
        let m;
        try {
          m = require("react-dom");
        } catch {}
        console.log(typeof m, m.version, m.default());
      `,
      "/node_modules/react-dom/index.js": /* js */ `
        console.log('side effect');
        module.exports = require('./impl');
      `,
      "/node_modules/react-dom/impl.js": /* js */ `
        module.exports = function render() { return "rendered"; };
        module.exports.version = "19.0.0";
      `,
    },
    entryPoints: ["/main.ts"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      const chunk = chunkContaining(api, "side effect");
      api.expectFile("/out/main.js").toContain(`import.meta.require("./${chunk}").default`);
    },
    run: { file: "/out/main.js", stdout: "side effect\nobject 19.0.0 rendered" },
  });

  // When the lift target is itself lifted, the chunk stays an ES module and
  // the split require() returns its namespace with no `.default` read.
  itBundled("splitting/SplitRequireOfLiftedCommonJSStaysEsm", {
    files: {
      "/main.ts": /* ts */ `
        let m;
        try {
          m = require("react-dom");
        } catch {}
        console.log(m.version, m.render());
      `,
      "/node_modules/react-dom/index.js": /* js */ `
        console.log('side effect');
        module.exports = require('./impl');
      `,
      "/node_modules/react-dom/impl.js": /* js */ `
        exports.render = function render() { return "rendered"; };
        exports.version = "19.0.0";
      `,
    },
    entryPoints: ["/main.ts"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      const chunk = chunkContaining(api, "side effect");
      api.expectFile("/out/main.js").toContain(`import.meta.require("./${chunk}")`);
      api.expectFile("/out/main.js").not.toContain(".default");
    },
    run: { file: "/out/main.js", stdout: "side effect\n19.0.0 rendered" },
  });

  // A top-level require() in a module that the required chunk imports back
  // (the registry ↔ tool shape): the chunk is evaluated while the entry is
  // still evaluating and sees the entry's hoisted functions through live
  // bindings, the same as the in-chunk wrapper did.
  itBundled("splitting/SplitRequireCycleDuringEvaluation", {
    files: {
      "/main.ts": /* ts */ `
        import { tools } from './registry.ts'
        console.log(tools.map(t => t.name).join(","))
      `,
      "/registry.ts": /* ts */ `
        export function buildTool(name: string) { return { name } }
        export const tools = [require('./tool.ts').Tool, require('./tool2.ts').Tool]
      `,
      "/tool.ts": /* ts */ `
        import { buildTool } from './registry.ts'
        export const Tool = buildTool("tool")
      `,
      "/tool2.ts": /* ts */ `
        import { buildTool } from './registry.ts'
        import { Tool as Other } from './tool.ts'
        export const Tool = buildTool("tool2-sees-" + Other.name)
      `,
    },
    entryPoints: ["/main.ts"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      expect(jsFilesIn(api).length).toBeGreaterThan(1);
    },
    run: { file: "/out/main.js", stdout: "tool,tool2-sees-tool" },
  });

  // A file shared by the entry and a require()d chunk must not fold into the
  // entry chunk: the require() runs while the entry is still evaluating, so
  // code placed after the call site would be uninitialized when the chunk
  // reads it. An import() target, by contrast, only runs after the entry.
  itBundled("splitting/SplitRequireKeepsSharedCodeOutOfRequirer", {
    files: {
      "/main.ts": /* ts */ `
        import { tools } from './registry.ts'
        import { shared } from './shared.ts'
        console.log(tools[0].name, shared.name)
      `,
      "/registry.ts": /* ts */ `
        export const tools = [require('./tool.ts').Tool]
      `,
      "/tool.ts": /* ts */ `
        import { shared } from './shared.ts'
        export const Tool = { name: "tool:" + shared.name }
      `,
      "/shared.ts": /* ts */ `
        export const shared = { name: "shared" }
      `,
    },
    entryPoints: ["/main.ts"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      api.expectFile("/out/main.js").not.toContain('name: "shared"');
      api.expectFile("/out/" + chunkContaining(api, "tool:")).not.toContain('from "./main.js"');
    },
    run: { file: "/out/main.js", stdout: "tool:shared shared" },
  });

  // A split require() evaluates its target in the middle of the file making the call. Where the target imports its
  // way back to that file, whatever else it needs must be a chunk that can be evaluated on demand at that moment,
  // not code sitting further down the caller's own chunk. Each graph runs unbundled and bundled; the output must match.
  const requireCycleGraphs: Record<string, { files: Record<string, string>; todo?: string; folding?: true }> = {
    "the caller imports itself": {
      files: {
        "main.ts": `
          import { tools } from './registry.ts'
          console.log(tools.map(t => t.name).join(","))
          export const later = () => import('./other.ts')
        `,
        "registry.ts": `
          import * as self from './registry.ts'
          export function buildTool(name: string) { return { name } }
          export const tools = [require('./tool.ts').Tool, { name: typeof self.buildTool }]
        `,
        "tool.ts": `
          import { buildTool } from './registry.ts'
          export const Tool = buildTool("tool")
        `,
        "other.ts": `
          import { buildTool } from './registry.ts'
          export const other = buildTool("other")
        `,
      },
    },
    // base.ts is needed by tool.ts and imports registry.ts, which require()s tool.ts. `other` (loaded after main) is
    // redundant in registry.ts's key, and dropping it must not fold base.ts into registry.ts's chunk.
    "a file the target needs imports the caller": {
      folding: true,
      files: {
        "main.ts": `
          import { tools } from './registry.ts'
          import { base } from './base.ts'
          export const later = () => import('./other.ts')
          console.log(tools[0].name, base.kind)
        `,
        "registry.ts": `
          export function buildTool(name: string) { return { name } }
          export const tools = [require('./tool.ts').Tool]
        `,
        "tool.ts": `
          import { base } from './base.ts'
          import { buildTool } from './registry.ts'
          export const Tool = buildTool("tool:" + base.kind)
        `,
        "base.ts": `
          import { buildTool } from './registry.ts'
          export const base = { kind: "base", make: () => buildTool("x") }
        `,
        "other.ts": `
          import { buildTool } from './registry.ts'
          export const other = buildTool("other")
        `,
      },
    },
    // The same with a leaf that shares the caller's key and is imported ahead of the call: it is the caller's group
    // that has to stay out, not whichever group comes second.
    "the caller shares its chunk with a leaf": {
      folding: true,
      files: {
        "main.ts": `
          import { tools } from './registry.ts'
          import { base } from './base.ts'
          export const a = () => import('./other.ts')
          export const b = () => import('./foo.ts')
          console.log(tools[0].name, base.kind)
        `,
        "registry.ts": `
          import { leaf } from './leaf.ts'
          import { x } from './x.ts'
          export function buildTool(name: string) { return { name: name + leaf + x } }
          export const tools = [require('./tool.ts').Tool]
        `,
        "leaf.ts": `export const leaf = "+leaf"`,
        "x.ts": `export const x = "+x"`,
        "tool.ts": `
          import { base } from './base.ts'
          import { buildTool } from './registry.ts'
          export const Tool = buildTool("tool:" + base.kind)
        `,
        "base.ts": `
          import { buildTool } from './registry.ts'
          export const base = { kind: "base", make: () => buildTool("x") }
        `,
        "other.ts": `
          import { buildTool } from './registry.ts'
          export const other = buildTool("other")
        `,
        "foo.ts": `
          import { x } from './x.ts'
          export const foo = x
        `,
      },
    },
    // The call is in base.ts, one require() further along than the one that starts the chain.
    "a chain of two calls": {
      files: {
        "main.ts": `
          import { tools } from './registry.ts'
          import { base } from './base.ts'
          import { shared2 } from './shared2.ts'
          const later = () => import('./other.ts')
          console.log(tools[0].name, base.kind, base.extra, shared2.name, typeof later)
        `,
        "registry.ts": `
          export function buildTool(name: string) { return { name } }
          export const tools = [require('./tool.ts').Tool]
        `,
        "tool.ts": `
          import { base } from './base.ts'
          import { buildTool } from './registry.ts'
          export const Tool = { get name() { return buildTool("tool:" + base.kind).name } }
        `,
        "base.ts": `
          import { buildTool } from './registry.ts'
          export const base = { kind: "base", make: () => buildTool("x"), extra: require('./tool2.ts').T2 }
        `,
        "tool2.ts": `
          import { shared2 } from './shared2.ts'
          export const T2 = "t2:" + shared2.name
        `,
        "shared2.ts": `export const shared2 = { name: "s2" }`,
        "other.ts": `
          import { buildTool } from './registry.ts'
          export const other = buildTool("other")
        `,
      },
    },
    // One call inside a function nobody calls while loading, one at the top level of another file.
    "a call in a function and a call at the top level": {
      files: {
        "main.ts": `
          import "./a.ts"
          import "./b.ts"
          import "./g.ts"
        `,
        "a.ts": `
          export const a = 1
          export function later() { return require("./x.ts") }
          console.log("a")
        `,
        "b.ts": `
          export function bfn() { return 2 }
          const x = require("./x.ts")
          console.log("b got", x.v)
        `,
        "f.ts": `
          import { a } from "./a.ts"
          export const fval = a + 10
          console.log("f")
        `,
        "g.ts": `
          import { fval } from "./f.ts"
          import { later } from "./a.ts"
          globalThis.later = later
          console.log("g", fval)
        `,
        "x.ts": `
          import { fval } from "./f.ts"
          import { bfn } from "./b.ts"
          export const v = fval + 1
          export const w = () => bfn()
          console.log("x")
        `,
      },
    },
    "a class extends one from a file with a call in a function": {
      files: {
        "main.ts": `
          import "./a.ts"
          import { Z } from "./z.ts"
          import "./f.ts"
          console.log(new Z().tag())
        `,
        "a.ts": `
          export class Base { tag() { return "base" } }
          export const lazy = () => require("./x.ts")
        `,
        "x.ts": `
          import { l2 } from "./f.ts"
          export const x = typeof l2
        `,
        "f.ts": `export const l2 = () => require("./x2.ts")`,
        "x2.ts": `
          import { Z } from "./z.ts"
          export const x2 = Z.name
        `,
        "z.ts": `
          import { Base } from "./a.ts"
          export class Z extends Base { tag() { return "z<" + super.tag() } }
        `,
      },
    },
    "the target requires a CommonJS file the entry point imports too": {
      files: {
        "main.ts": `
          import { tools } from './registry.ts'
          import cjs from './cjs.cjs'
          console.log(tools[0].n, cjs.x)
        `,
        "registry.ts": `export const tools = [require('./tool.ts').Tool]`,
        "tool.ts": `
          const c = require('./cjs.cjs')
          export const Tool = { n: c.x }
        `,
        "cjs.cjs": `exports.x = "cjs"`,
      },
    },
    "the caller's own imports run before the target": {
      todo: "the code registry.ts shares with tool.ts is hoisted ahead of registry.ts's import of setup.ts",
      files: {
        "main.ts": `
          import { tools } from './registry.ts'
          import { shared } from './shared.ts'
          console.log(tools[0].name, shared.name)
        `,
        "registry.ts": `
          import './setup.ts'
          export const tools = [require('./tool.ts').Tool]
        `,
        "setup.ts": `globalThis.X = "set"`,
        "shared.ts": `export const shared = { name: "shared:" + globalThis.X }`,
        "tool.ts": `
          import { shared } from './shared.ts'
          export const Tool = { name: "tool:" + shared.name }
        `,
      },
    },
    "a file the target needs shares the caller's chunk and comes after it": {
      todo: "files reached by the same entry points share a chunk, and nothing orders helper.ts ahead of registry.ts",
      files: {
        "main.ts": `
          import { tools } from './registry.ts'
          import { viaMain } from './via-main.ts'
          console.log(tools.map(t => t.name).join(","), viaMain())
        `,
        "registry.ts": `
          export function buildTool(name: string) { return { name } }
          export const tools = [require('./tool.ts').Tool]
        `,
        "tool.ts": `
          import { buildTool } from './registry.ts'
          import { viaTool } from './via-tool.ts'
          export const Tool = buildTool("tool+" + viaTool())
        `,
        "via-main.ts": `
          import { helperName } from './mid.ts'
          export function viaMain() { return helperName() }
        `,
        "via-tool.ts": `
          import { helperName } from './mid.ts'
          export function viaTool() { return helperName() }
        `,
        "mid.ts": `
          import { helper } from './helper.ts'
          export function helperName() { return helper.name }
        `,
        "helper.ts": `export const helper = { name: "helper" }`,
      },
    },
  };
  for (const [name, { files, todo, folding }] of Object.entries(requireCycleGraphs)) {
    // `folding`: the graph goes wrong because of a fold, so the build without folding has to get it right.
    for (const fold of folding ? [true, false] : [true]) {
      test
        .todoIf(!!todo && fold)
        .concurrent(`splitting/SplitRequireCycle: ${name}${fold ? "" : " (without folding)"}`, async () => {
          using dir = tempDir("splitting-require-cycle", files);
          const cwd = String(dir);
          const [unbundled, build] = await Promise.all([
            run([bunExe(), "main.ts"], cwd, env),
            Bun.build({
              entrypoints: [join(String(dir), "main.ts")],
              outdir: join(String(dir), "out"),
              splitting: true,
              target: "bun",
              format: "esm",
              // @ts-expect-error internal to Bun's tests
              foldChunksForTesting: fold,
            }),
          ]);
          expect(unbundled.stdout).not.toBe("");
          expect(unbundled.exitCode).toBe(0);
          expect(build.logs).toEqual([]);
          expect(await run([bunExe(), join("out", "main.js")], cwd, env)).toEqual(unbundled);
        });
    }
  }

  // Without folding, the chunk that a fold would have removed is kept; the program prints the same.
  for (const foldChunks of [undefined, false]) {
    itBundled(`splitting/FoldChunksForTesting/${foldChunks === false ? "off" : "on"}`, {
      backend: "api",
      files: {
        "/main.js": `import { shared } from "./shared.js"; console.log("main", shared); import("./lazy.js");`,
        "/lazy.js": `import { shared } from "./shared.js"; console.log("lazy", shared);`,
        "/shared.js": `export const shared = "shared";`,
      },
      entryPoints: ["/main.js"],
      entryNaming: "[name].entry-[hash].[ext]",
      splitting: true,
      foldChunks,
      outdir: "/out",
      run: { file: "/out/main.js", stdout: "main shared\nlazy shared" },
      onAfterBundle(api) {
        const chunks = readdirSync(api.outdir).filter(name => name.endsWith(".js"));
        expect(chunks.length).toBe(foldChunks === false ? 3 : 2);
        launchHashedEntry(api, "main");
      },
    });
  }

  // `foldChunksForTesting` is read only where `bun:internal-for-testing` resolves (always, in a debug build).
  test.skipIf(isDebug).concurrent("splitting/FoldChunksForTesting is ignored without --expose-internals", async () => {
    using dir = tempDir("splitting-fold-chunks-gate", {
      "main.js": `import { shared } from "./shared.js"; console.log("main", shared); import("./lazy.js");`,
      "lazy.js": `import { shared } from "./shared.js"; console.log("lazy", shared);`,
      "shared.js": `export const shared = "shared";`,
      "build.js": `
        const result = await Bun.build({
          entrypoints: [import.meta.dir + "/main.js"],
          naming: { entry: "[name]-[hash].[ext]" },
          splitting: true,
          foldChunksForTesting: false,
        });
        console.log(result.outputs.length);
      `,
    });
    const { BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: _, ...withoutInternals } = env as NodeJS.Dict<string>;
    const chunks = async (...flags: string[]) => {
      const { stdout, ...rest } = await run([bunExe(), ...flags, "build.js"], String(dir), withoutInternals);
      return { stdout: stdout.trim(), ...rest };
    };
    expect(await Promise.all([chunks(), chunks("--expose-internals")])).toEqual([
      { stdout: "2", stderr: "", exitCode: 0 },
      { stdout: "3", stderr: "", exitCode: 0 },
    ]);
  });

  // Random graphs, each run unbundled, bundled without folding and bundled with it (splitting-fuzz.ts). Folding may
  // not lose a value or an order of top-level effects that the unfolded bundle and the source agree on. Folding
  // changes the bundle of about one graph in sixteen; these are from those.
  for (const [seed, folded, todo] of [
    [47, true, ""],
    [59, true, ""],
    // A chunk that can be evaluating while an entry of its class loads stays out of the fold: 762 and 993 lost an
    // order and a read to it, and 3 was folded without harm.
    [3, false, ""],
    [762, false, ""],
    [993, false, ""],
    [496, true, "f5 runs after f1 once folded"],
    // entry.ts imports files of its own ahead of what it shares with f0.ts. Folding moves them into the shared chunk.
    [534, true, ""],
    [2012, true, ""],
    // entry.ts has a top-level await. With its `import()` targets counted as loaded after it for every chunk, and not
    // only for the chunks that load with entry.ts alone, folding makes these worse.
    [18, false, ""],
    [2139, false, ""],
    [2699, false, ""],
  ] as const) {
    test.todoIf(!!todo).concurrent(`splitting/FoldingNeverMakesABundleWorse: graph ${seed}`, async () => {
      expect(await checkGraph(bunExe(), seed)).toEqual({ seed, status: "ok", folded, problems: [] });
    });
  }

  // Browser-side files of a server build (an imported HTML page's scripts)
  // cannot call import.meta.require; their require() keeps the wrapper.
  itBundled("splitting/SplitRequireLeavesBrowserFilesOfServerBuildAlone", {
    files: {
      "/main.ts": /* ts */ `
        import page from './index.html'
        console.log(typeof page, require('./server-helper.ts').value)
      `,
      "/server-helper.ts": /* ts */ `export const value = "server"`,
      "/index.html": /* html */ `<script src="./client.ts"></script>`,
      "/client.ts": /* ts */ `console.log(require('./client-helper.ts').value)`,
      "/client-helper.ts": /* ts */ `export const value = "client"`,
    },
    entryPoints: ["/main.ts"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      api.expectFile("/out/main.js").toContain("import.meta.require(");
      const client = jsFilesIn(api).find(f => api.readFile("/out/" + f).includes('"client"'));
      expect(client).toBeDefined();
      api.expectFile("/out/" + client!).not.toContain("import.meta.require");
    },
  });

  // require() and import() of the same file share one chunk and one namespace.
  itBundled("splitting/SplitRequireSharesChunkWithDynamicImport", {
    files: {
      "/main.ts": /* ts */ `
        const sync = require('./tool.ts')
        import('./tool.ts').then(ns => console.log(ns === sync, ns.Tool === sync.Tool))
      `,
      "/tool.ts": /* ts */ `
        console.log("tool evaluated")
        export const Tool = { name: "tool" }
      `,
    },
    entryPoints: ["/main.ts"],
    splitting: true,
    target: "bun",
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      const chunk = toolChunk(api);
      api.expectFile("/out/main.js").toContain(`import.meta.require("./${chunk}")`);
      api.expectFile("/out/main.js").toContain(`import("./${chunk}")`);
    },
    run: { file: "/out/main.js", stdout: "tool evaluated\ntrue true" },
  });

  // Other targets cannot call import.meta.require: require() keeps the wrapper.
  itBundled("splitting/SplitRequireIsBunTargetOnly", {
    files: splitRequireFiles,
    entryPoints: ["/main.ts"],
    splitting: true,
    target: "node",
    outdir: "/out",
    format: "esm",
    onAfterBundle(api) {
      expect(jsFilesIn(api)).toEqual(["main.js"]);
      api.expectFile("/out/main.js").not.toContain("import.meta.require");
    },
    run: { file: "/out/main.js", stdout: "main\ntool evaluated\ntool:helped" },
  });

  // Browser ESM: every split `import()` first inserts <link rel=modulepreload>
  // for the chunks its target statically imports (transitively), so a deep
  // chunk chain downloads in parallel instead of one round trip per level.
  // `document` is shimmed; each appended link prints its file name.
  const preloadShim = /* js */ `
    globalThis.links = [];
    globalThis.document = {
      createElement: tag => ({ tag }),
      querySelector: () => null,
      head: {
        appendChild: link => {
          if (link.crossOrigin !== "") throw new Error("crossOrigin " + link.crossOrigin);
          if (link.nonce !== undefined) throw new Error("nonce " + link.nonce);
          links.push(link.rel + " " + String(link.href).split("/").pop());
        },
      },
    };
  `;
  // r0 -> a1 -> a2 -> ... -> aN; each aK also reached by route rK, so every aK is its own chunk.
  const preloadChainFiles = (n: number) => {
    const files: Record<string, string> = {
      "/r0.js": `import { a1 } from "./a1.js"; export default () => "r0:" + a1();`,
    };
    for (let i = 1; i <= n; i++) {
      files[`/r${i}.js`] = `import { a${i} } from "./a${i}.js"; export default () => "r${i}:" + a${i}();`;
      files[`/a${i}.js`] =
        (i < n ? `import { a${i + 1} } from "./a${i + 1}.js";\n` : "") +
        `export const a${i} = () => "a${i}" + ${i < n ? `a${i + 1}()` : `""`};`;
    }
    return files;
  };
  itBundled("splitting/ModulePreloadDynamicImportClosure", {
    files: {
      "/entry.js": /* js */ `
        const routes = [
          () => import("./r0.js"), () => import("./r1.js"), () => import("./r2.js"), () => import("./r3.js"),
          () => import("./r4.js"), () => import("./r5.js"), () => import("./r6.js"), () => import("./leaf.js"),
        ];
        export const nav = i => routes[i]();
      `,
      "/leaf.js": `export default () => "leaf"`,
      ...preloadChainFiles(6),
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    runtimeFiles: {
      "/test.js": /* js */ `
        ${preloadShim}
        const { nav } = await import("./out/entry.js");
        console.log("load", JSON.stringify(links));
        const pending = nav(0);
        // every chunk r0 reaches, before r0 itself has even been fetched
        console.log("nav", links.length, new Set(links).size);
        console.log((await pending).default());
        links.length = 0;
        await nav(3); // a3..a6 already preloaded
        await nav(7); // no static imports: nothing to do
        await nav(0);
        console.log("again", JSON.stringify(links));
      `,
      "/no-document.js": /* js */ `
        const { nav } = await import("./out/entry.js");
        console.log((await nav(0)).default(), (await nav(7)).default());
      `,
    },
    onAfterBundle(api) {
      const entry = api.readFile("/out/entry.js");
      expect(entry).toMatch(/^__chunks\(import\.meta\.url,\s*\[/m);
      expect(entry.match(/__preload\("(\w+)"\), import\("\.\/[^"]+-\1\.js"\)/g)).toHaveLength(8);
      // one chunk per aK: the chain really is 6 deep
      for (let i = 1; i < 6; i++) {
        expect(api.readFile("/out/" + chunkContaining(api, `"a${i}"`))).not.toContain(`"a${i + 1}"`);
      }
    },
    run: [
      { file: "/test.js", stdout: "load []\nnav 6 6\nr0:a1a2a3a4a5a6\nagain []" },
      { file: "/no-document.js", stdout: "r0:a1a2a3a4a5a6 leaf" },
    ],
  });
  // The chunk of util.js runs ahead of the `__chunks()` call in index.js, so boot.js stays in index.js.
  itBundled("splitting/ModulePreloadFromEntryFileThatRunsBeforeSharedCode", {
    files: {
      "/index.js": /* js */ `
        import "./boot.js";
        import { util } from "./util.js";
        console.log("index", util);
        globalThis.later = [() => import("./route.js"), () => import("./other.js")];
      `,
      "/boot.js": `globalThis.devtools = import("./devtools.js");`,
      "/util.js": `console.log("util"); export const util = "util";`,
      "/route.js": `import { util } from "./util.js"; console.log("route", util);`,
      "/devtools.js": `import { dep } from "./dep.js"; console.log("devtools", dep);`,
      "/other.js": `import { dep } from "./dep.js"; console.log("other", dep);`,
      "/dep.js": `export const dep = "dep";`,
    },
    entryPoints: ["/index.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    runtimeFiles: {
      "/test.js": /* js */ `
        ${preloadShim}
        await import("./out/index.js");
        console.log(JSON.stringify(links.map(link => link.replace(/-\\w{8}\\.js$/, ".js"))));
        await devtools;
      `,
    },
    onAfterBundle(api) {
      api.expectFile("/out/index.js").toContain("globalThis.devtools");
    },
    run: { file: "/test.js", stdout: 'util\nindex util\n["modulepreload index.js"]\ndevtools dep' },
  });
  itBundled("splitting/ModulePreloadSyntaxShapes", {
    files: {
      "/entry.js": /* js */ `
        const a = await import("./a.js");
        const { b } = await import("./b.js");
        const c = await import("./c.js").then(m => m.c);
        const d = () => import("./d.js");
        function e() { return import("./e.js") }
        const all = [import("./f.js"), \`\${import("./g.js")}\`];
        import("./h.js");
        console.log(a.a, b, c, (await d()).d, (await e()).e, (await all[0]).f, all[1]);
      `,
      ...Object.fromEntries("abcdefgh".split("").map(l => [`/${l}.js`, `export const ${l} = "${l}"`])),
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    minifySyntax: true,
    onAfterBundle(api) {
      expect(api.readFile("/out/entry.js").match(/__preload\("\w+"\), ?import\(/g)).toHaveLength(8);
    },
    run: { file: "/out/entry.js", stdout: "a b c d e f [object Promise]" },
  });
  itBundled("splitting/ModulePreloadMinifiedTwoEntriesOnePage", {
    files: {
      "/one.js": `globalThis.one = () => import("./r0.js")`,
      "/two.js": `globalThis.two = () => import("./r2.js")`,
      ...preloadChainFiles(3),
    },
    entryPoints: ["/one.js", "/two.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    minifyIdentifiers: true,
    minifyWhitespace: true,
    runtimeFiles: {
      "/test.js": /* js */ `
        ${preloadShim}
        await import("./out/one.js");
        await import("./out/two.js");
        const r2 = await two();
        console.log(links.length, r2.default());
        const r0 = await one();
        console.log(links.length, r0.default());
      `,
    },
    onAfterBundle(api) {
      for (const entry of ["one", "two"]) {
        expect(api.readFile(`/out/${entry}.js`)).not.toContain("__chunks");
        expect(api.readFile(`/out/${entry}.js`)).toMatch(/[$\w]+\(import\.meta\.url,\[/);
      }
    },
    // the {a2, a3} chunk is linked once, through two(); one() finds it already seen
    run: { file: "/test.js", stdout: "1 r2:a2a3\n1 r0:a1a2a3" },
  });
  itBundled("splitting/ModulePreloadPublicPathAndNestedEntry", {
    files: {
      "/pages/deep/entry.js": `export const nav = () => import("../../r0.js")`,
      "/other.js": `export const nav = () => import("./r2.js")`,
      ...preloadChainFiles(2),
    },
    entryPoints: ["/pages/deep/entry.js", "/other.js"],
    outputPaths: ["/out/pages/deep/entry.js", "/out/other.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    runtimeFiles: {
      "/test.js": /* js */ `
        ${preloadShim}
        document.head.appendChild = link => links.push(new URL(link.href).pathname);
        const { nav } = await import("./out/pages/deep/entry.js");
        await nav();
        // a2's chunk (shared with r2) sits at the outdir root, two levels up from the entry
        console.log(JSON.stringify(links.map(l => l.slice(l.lastIndexOf("/out/")).replace(/[^/]+$/, "X.js"))));
      `,
    },
    onAfterBundle(api) {
      // graph paths are relative to the registering chunk, like its imports
      expect(api.readFile("/out/pages/deep/entry.js")).toMatch(
        /__chunks\(import\.meta\.url,\[.*"\.\.\/\.\.\/r0-\w+\.js"/,
      );
    },
    run: { file: "/test.js", stdout: `["/out/X.js"]` },
  });
  itBundled("splitting/ModulePreloadAbsolutePublicPath", {
    files: {
      "/entry.js": `export const nav = () => import("./r0.js")`,
      "/other.js": `export const nav = () => import("./r2.js")`,
      ...preloadChainFiles(2),
    },
    entryPoints: ["/entry.js", "/other.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    publicPath: "https://cdn.example.com/v1/",
    onAfterBundle(api) {
      const entry = api.readFile("/out/entry.js");
      expect(entry).toMatch(/__preload\("(\w+)"\), import\("https:\/\/cdn\.example\.com\/v1\/r0-\1\.js"\)/);
      const [ids, nodes] = JSON.parse("[" + entry.match(/__chunks\(import\.meta\.url,(\[.*\]),0\);/)![1] + "]") as [
        string[],
        [string, ...number[]][],
      ];
      expect(ids.length).toBeGreaterThan(3);
      expect(nodes).toHaveLength(ids.length);
      const paths = nodes.map(node => node[0]);
      for (const path of paths) expect(path).toStartWith("https://cdn.example.com/v1/");
    },
  });
  // rolldown build-import-analysis/then-with-nested-import: each import() in a
  // .then() chain preloads its own target's imports, when it runs.
  itBundled("splitting/ModulePreloadNestedThen", {
    files: {
      "/entry.js": /* js */ `
        export const run = () =>
          import("./lib1.js")
            .then(m => (console.log(links.length, m.v1()), import("./lib2.js")))
            .then(m => console.log(links.length, m.v2()));
        export const others = () => [import("./o1.js"), import("./o2.js")];
      `,
      "/lib1.js": `import { s1 } from "./s1.js"; export const v1 = () => s1;`,
      "/lib2.js": `import { s2 } from "./s2.js"; export const v2 = () => s2;`,
      "/o1.js": `export { s1 } from "./s1.js";`,
      "/o2.js": `export { s2 } from "./s2.js";`,
      "/s1.js": `export const s1 = 100;`,
      "/s2.js": `export const s2 = 200;`,
    },
    entryPoints: ["/entry.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    runtimeFiles: {
      "/test.js": /* js */ `
        ${preloadShim}
        const { run } = await import("./out/entry.js");
        await run();
      `,
    },
    onAfterBundle(api) {
      const indices = [...api.readFile("/out/entry.js").matchAll(/__preload\("(\w+)"\), import\(/g)].map(m => m[1]);
      expect(indices).toHaveLength(4);
      expect(new Set(indices).size).toBe(4);
    },
    run: { file: "/test.js", stdout: "1 100\n2 200" },
  });
  // vite html.ts getImportedChunks `seen`: a chunk reached along two import
  // paths is linked once.
  itBundled("splitting/ModulePreloadHTMLDiamond", {
    files: {
      "/a.html": `<!DOCTYPE html><html><head><script type="module" src="./a.js"></script></head><body></body></html>`,
      "/b.html": `<!DOCTYPE html><html><head><script type="module" src="./b.js"></script></head><body></body></html>`,
      "/c.html": `<!DOCTYPE html><html><head><script type="module" src="./c.js"></script></head><body></body></html>`,
      "/a.js": `import { x } from "./x.js"; import { y } from "./y.js"; console.log(x(), y());`,
      "/b.js": `import { x } from "./x.js"; console.log(x());`,
      "/c.js": `import { y } from "./y.js"; console.log(y());`,
      "/x.js": `import { shared } from "./shared.js"; export const x = () => "x" + shared();`,
      "/y.js": `import { shared } from "./shared.js"; export const y = () => "y" + shared();`,
      "/shared.js": `export const shared = () => "shared";`,
    },
    entryPoints: ["/a.html", "/b.html", "/c.html"],
    splitting: true,
    outdir: "/out",
    onAfterBundle(api) {
      const hrefs = [
        ...api.readFile("/out/a.html").matchAll(/<link rel="modulepreload" crossorigin href="([^"]+)">/g),
      ].map(m => m[1]);
      // x's chunk, y's chunk, shared's chunk
      expect(hrefs).toHaveLength(3);
      expect(new Set(hrefs).size).toBe(3);
      const script = api.readFile("/out/a.html").match(/<script type="module" crossorigin src="([^"]+)">/)![1];
      expect(hrefs).not.toContain(script);
    },
  });
  // Chunks that import() each other: the registered graph and the preload walk
  // both terminate, and each side links the static imports of the other once.
  itBundled("splitting/ModulePreloadImportCycle", {
    files: {
      "/a.js": /* js */ `
        import { sa } from "./sa.js";
        export const a = () => "a" + sa;
        export const toB = () => import("./b.js");
      `,
      "/b.js": /* js */ `
        import { sb } from "./sb.js";
        export const b = () => "b" + sb;
        export const toA = () => import("./a.js");
      `,
      "/other.js": `export const both = () => [import("./sa.js"), import("./sb.js")];`,
      "/sa.js": `export const sa = 1;`,
      "/sb.js": `export const sb = 2;`,
    },
    entryPoints: ["/a.js", "/b.js", "/other.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    runtimeFiles: {
      "/test.js": /* js */ `
        ${preloadShim}
        const { toB } = await import("./out/a.js");
        const { b, toA } = await toB();
        console.log(links.length, b());
        const { a } = await toA();
        console.log(links.length, a());
        await toB();
        console.log(links.length);
      `,
    },
    onAfterBundle(api) {
      for (const entry of ["a", "b"]) {
        expect(api.readFile(`/out/${entry}.js`)).toMatch(/__chunks\(import\.meta\.url,\[/);
        expect(api.readFile(`/out/${entry}.js`)).toMatch(/__preload\("\w+"\), import\(/);
      }
    },
    // Going to b links sb's chunk; sa's chunk loaded with a, so coming back links nothing.
    run: { file: "/test.js", stdout: "1 b2\n1 a1\n1" },
  });
  // vite dynamic-import playground "should not preload for non-analyzable urls"
  itBundled("splitting/ModulePreloadSkipsNonAnalyzableImport", {
    files: {
      "/entry.js": /* js */ `
        export const known = () => import("./page.js");
        export const unknown = name => [import(globalThis.somewhere), import("./pages/" + name + ".js")];
      `,
      "/page.js": `export { shared } from "./shared.js";`,
      "/other.js": `export { shared } from "./shared.js";`,
      "/shared.js": `export const shared = 1;`,
      "/pages/p.js": `export default "p";`,
    },
    entryPoints: ["/entry.js", "/other.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    onAfterBundle(api) {
      const entry = api.readFile("/out/entry.js");
      expect(entry.match(/__preload\("\w+"\), import\(/g)).toHaveLength(1);
      expect(entry).toMatch(/__preload\("(\w+)"\), import\("\.\/page-\1\.js"\)/);
      expect(entry).toContain("import(globalThis.somewhere)");
    },
  });
  itBundled("splitting/ModulePreloadDisabled", {
    files: {
      "/index.html": `<!DOCTYPE html><html><head><script type="module" src="./entry.js"></script></head><body></body></html>`,
      "/entry.js": `import { nav } from "./other.js"; globalThis.go = () => [nav(), import("./r0.js")];`,
      "/other.js": `export const nav = () => import("./r2.js")`,
      ...preloadChainFiles(2),
    },
    entryPoints: ["/index.html", "/other.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    modulePreload: false,
    onAfterBundle(api) {
      for (const file of readdirSync(api.outdir)) {
        expect(api.readFile("/out/" + file)).not.toMatch(/__preload|__chunks|modulepreload/);
      }
    },
  });
  // An entry another entry imports keeps its code in a shared chunk; its own
  // (re-exporting) entry chunk still registers the graph.
  itBundled("splitting/ModulePreloadEntryImportedByEntry", {
    files: {
      "/index.js": `import { go } from "./lib.js"; export const run = go;`,
      "/lib.js": `export const go = () => import("./r0.js");`,
      "/other.js": `export const nav = () => import("./r2.js")`,
      ...preloadChainFiles(2),
    },
    entryPoints: ["/index.js", "/lib.js", "/other.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    runtimeFiles: {
      "/test.js": /* js */ `
        ${preloadShim}
        const { go } = await import("./out/lib.js");
        console.log((await go()).default(), links.length);
      `,
    },
    onAfterBundle(api) {
      for (const entry of ["index", "lib"]) {
        expect(api.readFile(`/out/${entry}.js`)).toMatch(/__chunks\(import\.meta\.url,\[/);
      }
      for (const file of jsFilesIn(api)) {
        if (!["index.js", "lib.js", "other.js"].includes(file))
          expect(api.readFile("/out/" + file)).not.toContain("(import.meta.url,");
      }
    },
    run: { file: "/test.js", stdout: "r0:a1a2 1" },
  });
  // import() of another user-specified entry point is a split import() too.
  itBundled("splitting/ModulePreloadImportOfUserEntry", {
    files: {
      "/a.js": `export const go = () => import("./b.js");`,
      "/b.js": `import { s } from "./s.js"; export const b = () => "b" + s;`,
      "/c.js": `export { s } from "./s.js";`,
      "/s.js": `export const s = 1;`,
    },
    entryPoints: ["/a.js", "/b.js", "/c.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    runtimeFiles: {
      "/test.js": /* js */ `
        ${preloadShim}
        const { go } = await import("./out/a.js");
        const m = await go();
        console.log(m.b(), links.length);
      `,
    },
    onAfterBundle(api) {
      expect(api.readFile("/out/a.js")).toMatch(/__chunks\(import\.meta\.url,\[/);
      expect(api.readFile("/out/a.js")).toMatch(/__preload\("\w+"\), import\("\.\/b\.js"\)/);
    },
    run: { file: "/test.js", stdout: "b1 1" },
  });
  // An entry that reaches no split import() (after tree shaking) is left exactly as it was.
  itBundled("splitting/ModulePreloadLeavesStaticEntryAlone", {
    files: {
      "/lazy-page.js": `export const nav = () => import("./r0.js");`,
      "/static-page.js": `import { a2 } from "./a2.js"; console.log(a2()); function dead() { return import("./r0.js") }`,
      ...preloadChainFiles(2),
    },
    entryPoints: ["/lazy-page.js", "/static-page.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    onAfterBundle(api) {
      expect(api.readFile("/out/lazy-page.js")).toMatch(/__chunks\(import\.meta\.url,\[/);
      expect(api.readFile("/out/static-page.js")).not.toMatch(/__chunks|__preload/);
      // lazy-page, static-page, r0, and the a2 chunk both pages share: no separate runtime chunk
      expect(jsFilesIn(api)).toHaveLength(4);
    },
    run: { file: "/out/static-page.js", stdout: "a2" },
  });
  // vite importAnalysisBuild: links carry the page's <meta property="csp-nonce"> nonce.
  itBundled("splitting/ModulePreloadCspNonce", {
    files: {
      "/entry.js": `export const nav = () => import("./r0.js")`,
      "/other.js": `export const nav = () => import("./r2.js")`,
      ...preloadChainFiles(2),
    },
    entryPoints: ["/entry.js", "/other.js"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    runtimeFiles: {
      "/test.js": /* js */ `
        const links = [];
        globalThis.document = {
          createElement: tag => ({ tag }),
          querySelector: sel => (sel === "meta[property=csp-nonce]" ? { nonce: "abc123" } : null),
          head: { appendChild: link => links.push(link.nonce) },
        };
        const { nav } = await import("./out/entry.js");
        await nav();
        console.log(JSON.stringify(links));
      `,
    },
    run: { file: "/test.js", stdout: `["abc123"]` },
  });
  for (const target of ["bun", "node"] as const) {
    itBundled(`splitting/ModulePreloadIsBrowserOnly_${target}`, {
      files: {
        "/entry.js": `export const nav = () => import("./r0.js")`,
        "/other.js": `export const nav = () => import("./r2.js")`,
        ...preloadChainFiles(2),
      },
      entryPoints: ["/entry.js", "/other.js"],
      splitting: true,
      outdir: "/out",
      target,
      onAfterBundle(api) {
        for (const file of jsFilesIn(api)) {
          expect(api.readFile("/out/" + file)).not.toMatch(/__preload|__chunks|modulepreload/);
        }
      },
    });
  }

  // N same-named cross-chunk exports must get unique aliases in O(N) total
  // (ExportRenamer::next_renamed_name). Debug/ASAN builds blow past the 15s
  // cap with far fewer files than release, hence the scaled N.
  test("splitting/ManyCrossChunkExportAliasCollisions", async () => {
    const N = isDebug || isASAN ? 2500 : 20000;
    const THRESHOLD_MS = 15000;

    const files: Record<string, string> = {};
    let imports = "";
    let uses = "";
    for (let i = 0; i < N; i++) {
      files[`s${i}.js`] = `export const shared = ${i};\n`;
      imports += `import { shared as s${i} } from "./s${i}.js";\n`;
      uses += `t += s${i};\n`;
    }
    // Flat statement list keeps every import live without building a deep AST.
    const entryBody = imports + "let t = 0;\n" + uses + `console.log(t, s0, s${N - 1});\n`;
    files["e1.js"] = entryBody;
    files["e2.js"] = entryBody;

    using dir = tempDir("splitting-export-alias-collisions", files);
    const root = String(dir);

    await using build = Bun.spawn({
      cmd: [bunExe(), "build", "--splitting", "--format=esm", "--outdir", "out", "./e1.js", "./e2.js"],
      env: bunEnv,
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
      timeout: THRESHOLD_MS,
      killSignal: "SIGKILL",
    });
    const [buildOut, buildErr, buildExit] = await Promise.all([build.stdout.text(), build.stderr.text(), build.exited]);
    if (build.signalCode !== null) {
      throw new Error(
        `bun build did not finish within ${THRESHOLD_MS}ms for ${N} colliding cross-chunk export names ` +
          `(signal ${build.signalCode})\nstdout:\n${buildOut}\nstderr:\n${buildErr}`,
      );
    }
    if (buildExit !== 0) {
      throw new Error(`bun build exited ${buildExit}\nstdout:\n${buildOut}\nstderr:\n${buildErr}`);
    }

    // The shared chunk's export clause must hand out a unique alias for every
    // `shared` symbol; verify by inspecting the generated chunk and by running
    // the output.
    const outDir = join(root, "out");
    const chunkName = readdirSync(outDir).find(f => f !== "e1.js" && f !== "e2.js" && f.endsWith(".js"));
    expect(chunkName).toBeDefined();
    const chunk = readFileSync(join(outDir, chunkName!), "utf8");
    const clause = chunk.match(/export\s*\{([^}]*)\}/)?.[1] ?? "";
    const aliases = clause
      .split(",")
      .map(part => {
        const bits = part.trim().split(/\s+as\s+/);
        return bits[bits.length - 1];
      })
      .filter(Boolean);
    expect(aliases.length).toBe(N);
    expect(new Set(aliases).size).toBe(N);
    for (const a of aliases) expect(a).toMatch(/^shared\d*$/);

    await using run = Bun.spawn({
      cmd: [bunExe(), join(outDir, "e1.js")],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [runOut, runErr, runExit] = await Promise.all([run.stdout.text(), run.stderr.text(), run.exited]);
    if (runExit !== 0) {
      throw new Error(`running e1.js exited ${runExit}\nstdout:\n${runOut}\nstderr:\n${runErr}`);
    }
    expect(runOut.trim()).toBe(`${(N * (N - 1)) / 2} 0 ${N - 1}`);
  }, 60_000);

  // Every chunk's renamer stays alive until its chunk is printed, so its name
  // tables must be sized by the chunk's own files. A binding imported from
  // another chunk costs a reserved name, not a row that reaches its index in
  // the symbol table of the file that declares it. The tables are reported
  // by a debug log, which release builds do not have.
  test.skipIf(!isDebug)("splitting/ChunkRenamerTablesHoldOnlyTheChunksOwnFiles", async () => {
    const locals = Array.from({ length: 1000 }, (_, i) => "v" + i);
    using dir = tempDir("splitting-renamer-tables", {
      "a.js": `import { pick } from "./big.js";\nimport { last } from "./big.cjs";\nconsole.log("a", pick(), last());\n`,
      "b.js": `import { pick } from "./big.js";\nimport { last } from "./big.cjs";\nconsole.log("b", pick(), last());\n`,
      // `pick` comes after 1000 other symbols.
      "big.js": `export function filler() { var ${locals}; }\nexport function pick() { return 1; }\n`,
      // The `require_big` wrapper that a.js and b.js call is the last symbol of a CommonJS file.
      "big.cjs": `module.exports = { last: () => 2, filler() { var ${locals}; } };\n`,
    });

    await using build = Bun.spawn({
      cmd: [bunExe(), "build", "--splitting", "--outdir", "out", "./a.js", "./b.js"],
      env: { ...bunEnv, BUN_DEBUG_ChunkRenamer: "1" },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [buildOut, buildErr, buildExit] = await Promise.all([build.stdout.text(), build.stderr.text(), build.exited]);
    const tables = [...(buildOut + buildErr).matchAll(/(\d+) files, (\d+) rows, (\d+) name slots/g)].map(m => ({
      files: Number(m[1]),
      rows: Number(m[2]),
      nameSlots: Number(m[3]),
    }));
    // a.js and b.js are alone in their chunks. big.js, big.cjs and the runtime share the third.
    const entryChunks = tables.filter(t => t.files === 1);
    expect({ chunks: tables.length, entryChunks: entryChunks.length }).toEqual({ chunks: 3, entryChunks: 2 });
    for (const { rows, nameSlots } of entryChunks) {
      expect(rows).toBe(1);
      expect(nameSlots).toBeLessThan(50);
    }
    expect(buildExit).toBe(0);

    await using run = Bun.spawn({
      cmd: [bunExe(), join(String(dir), "out", "a.js")],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [runOut, runErr, runExit] = await Promise.all([run.stdout.text(), run.stderr.text(), run.exited]);
    expect({ stdout: runOut, stderr: runErr, exitCode: runExit }).toEqual({
      stdout: "a 1 2\n",
      stderr: "",
      exitCode: 0,
    });
  });

  // shared.js exports the first `x`, which the parser links to the second. A chunk
  // that imports it finds the bundle-wide name (`x2` here) through that link.
  itBundled("splitting/CrossChunkNameOfRedeclaredExport", {
    files: {
      "/a.js": `import { x as other } from "./shared2.js";\nimport { x } from "./shared.js";\nconsole.log("a", x, other);`,
      "/b.js": `import { x as other } from "./shared2.js";\nimport { x } from "./shared.js";\nconsole.log("b", x, other);`,
      "/shared.js": `export var x = (console.log("first"), 1);\nvar x = (console.log("second"), 2);`,
      "/shared2.js": `export var x = "other";`,
    },
    entryPoints: ["/a.js", "/b.js"],
    splitting: true,
    outdir: "/out",
    run: { file: "/out/a.js", stdout: "first\nsecond\na 2 other" },
  });

  // Chunks are printed with placeholders where they refer to other chunks and
  // assets; the placeholders are replaced once every output path is known.
  // These pin the two per-chunk decisions of that step: what the written paths
  // are relative to, and whether the chunk's source map is corrected for the
  // replacements (which is also what adds the `//# debugId` comment).
  describe.concurrent("splitting/ChunkReferencePaths", () => {
    const adminSource = `import { util } from "../../shared/util.js";\nexport const page = [import("../site/index.js"), util("admin")];\n`;
    const files = {
      "pages/admin/index.js": adminSource,
      "pages/site/index.js": `import { util } from "../../shared/util.js";\nexport const page = util("site");\n`,
      "shared/util.js": `export function util(x) {\n  return "util:" + x;\n}\n`,
    };

    async function buildAdminEntry(
      root: string,
      options: { sourcemap: "none" | "linked"; publicPath?: string; outdir?: string },
    ) {
      const result = await Bun.build({
        entrypoints: [join(root, "pages/admin/index.js"), join(root, "pages/site/index.js")],
        root,
        splitting: true,
        ...options,
      });
      expect(result.logs).toBeEmpty();
      const admin = result.outputs.find(o => o.path.replaceAll("\\", "/").endsWith("pages/admin/index.js"))!;
      const map = result.outputs.find(o => o.path === admin.path + ".map");
      return { code: await admin.text(), map: map && JSON.parse(await map.text()) };
    }

    // `util("admin")` follows the dynamic import on the same line, so the map
    // only points at it if the mappings were shifted by the difference between
    // the placeholder and the path written over it.
    async function expectUtilCallToBeMapped(code: string, map: RawSourceMap) {
      const generatedLines = code.split("\n");
      const line = generatedLines.findIndex(l => l.includes('util("admin")')) + 1;
      expect(line).toBeGreaterThan(0);
      const column = generatedLines[line - 1].indexOf('util("admin")');
      const original = await SourceMapConsumer.with(map, null, consumer =>
        consumer.originalPositionFor({ line, column }),
      );
      expect({
        source: original.source?.replaceAll("\\", "/").split("/").slice(-3).join("/"),
        line: original.line,
        column: original.column,
      }).toEqual({
        source: "pages/admin/index.js",
        line: 2,
        column: adminSource.split("\n")[1].indexOf('util("admin")'),
      });
    }

    test("references are relative to the directory of the importing chunk", async () => {
      using dir = tempDir("splitting-reference-paths", files);
      const { code, map } = await buildAdminEntry(String(dir), { sourcemap: "none" });
      expect(code).toMatch(/from "\.\.\/\.\.\/chunk-[a-z0-9]+\.js"/);
      expect(code).toContain('import("../site/index.js")');
      expect(code).not.toContain("//# debugId=");
      expect(map).toBeUndefined();
    });

    test("a public path makes references outdir-relative regardless of the importing chunk's directory", async () => {
      using dir = tempDir("splitting-reference-paths-public", files);
      const { code, map } = await buildAdminEntry(String(dir), {
        sourcemap: "linked",
        publicPath: "https://cdn.example/app/",
      });
      expect(code).toMatch(/from "https:\/\/cdn\.example\/app\/chunk-[a-z0-9]+\.js"/);
      expect(code).toContain('import("https://cdn.example/app/pages/site/index.js")');
      expect(code).toContain("//# debugId=");
      await expectUtilCallToBeMapped(code, map);
    });

    test("the source map accounts for the paths written over the placeholders", async () => {
      using dir = tempDir("splitting-reference-paths-sourcemap", files);
      const { code, map } = await buildAdminEntry(String(dir), { sourcemap: "linked" });
      expect(code).toContain('import("../site/index.js")');
      expect(code).toContain("//# debugId=");
      await expectUtilCallToBeMapped(code, map);
    });

    test("writing to an outdir resolves references the same way as an in-memory build", async () => {
      using dir = tempDir("splitting-reference-paths-outdir", files);
      const inMemory = await buildAdminEntry(String(dir), { sourcemap: "linked" });
      const onDisk = await buildAdminEntry(String(dir), { sourcemap: "linked", outdir: join(String(dir), "out") });
      expect(onDisk.code).toBe(inMemory.code);
      expect(onDisk.map.mappings).toBe(inMemory.map.mappings);
      expect(readFileSync(join(String(dir), "out", "pages", "admin", "index.js"), "utf8")).toBe(inMemory.code);
      await expectUtilCallToBeMapped(onDisk.code, onDisk.map);
    });
  });
});

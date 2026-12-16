import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { readdirSync } from "node:fs";
import { posix, sep } from "node:path";
import { ESBUILD, itBundled } from "./expectBundled";

/** The `.js` files under `outdir`: sorted paths relative to it, with `/`. */
function outputFiles(outdir: string): string[] {
  return (readdirSync(outdir, { recursive: true }) as string[])
    .filter(file => file.endsWith(".js"))
    .map(file => file.replaceAll("\\", "/"))
    .sort();
}

describe("bundler", () => {
  itBundled("naming/EntryNamingCollission", {
    files: {
      "/a/entry.js": /* js */ `
        console.log(1);
      `,
      "/b/entry.js": /* js */ `
        console.log(2);
      `,
    },
    entryNaming: "[name].[ext]",
    entryPointsRaw: ["./a/entry.js", "./b/entry.js"],
    bundleErrors: {
      // expectBundled does not support newlines.
      "<bun>": [`Multiple files share the same output path`],
    },
  });
  itBundled("naming/ImplicitOutbase1", {
    files: {
      "/a/entry.js": /* js */ `
        console.log(1);
      `,
      "/b/entry.js": /* js */ `
        console.log(2);
      `,
    },
    entryPointsRaw: ["./a/entry.js", "./b/entry.js"],
    run: [
      {
        file: "/out/a/entry.js",
        stdout: "1",
      },
      {
        file: "/out/b/entry.js",
        stdout: "2",
      },
    ],
  });
  itBundled("naming/ImplicitOutbase2", {
    files: {
      "/a/hello/entry.js": /* js */ `
        import data from '../dependency'
        console.log(data);
      `,
      "/a/dependency.js": /* js */ `
        export default 1;
      `,
      "/a/hello/world/entry.js": /* js */ `
        console.log(2);
      `,
      "/a/hello/world/a/a/a/a/a/a/a/entry.js": /* js */ `
        console.log(3);
      `,
    },
    entryPointsRaw: ["./a/hello/entry.js", "./a/hello/world/entry.js", "./a/hello/world/a/a/a/a/a/a/a/entry.js"],
    run: [
      {
        file: "/out/entry.js",
        stdout: "1",
      },
      {
        file: "/out/world/entry.js",
        stdout: "2",
      },
      {
        file: "/out/world/a/a/a/a/a/a/a/entry.js",
        stdout: "3",
      },
    ],
  });
  // Not always the common ancestor. Builds depend on these names, so they only change on purpose.
  const numbered = (count: number, name: (i: number) => string) => Array.from({ length: count }, (_, i) => name(i));
  for (const [name, { entryPoints, files, outputs }] of Object.entries({
    Eight: {
      entryPoints: numbered(8, i => `./pages/p${i}.js`),
      outputs: numbered(8, i => `p${i}.js`),
    },
    Nine: {
      entryPoints: numbered(9, i => `./pages/p${i}.js`),
      outputs: numbered(9, i => `p${i}.js`),
    },
    NineInPackage: {
      entryPoints: numbered(9, i => `pkg/p${i}.js`),
      files: numbered(9, i => `node_modules/pkg/p${i}.js`),
      outputs: numbered(9, i => `node_modules/pkg/p${i}.js`),
    },
    Directory: {
      entryPoints: ["./pub", "./pub/a.js"],
      files: ["pub/index.js", "pub/a.js"],
      outputs: ["a.js", "index.js"],
    },
    NameStartsWithTheOther: {
      entryPoints: ["./ab/x.js", "./abc/y.js"],
      outputs: ["_.._/abc/y.js", "x.js"],
    },
    ...(isWindows && {
      CaseDiffers: {
        entryPoints: ["./Src/a.js", "./src/b.js"],
        files: ["src/a.js", "src/b.js"],
        outputs: ["src/a.js", "src/b.js"],
      },
    }),
  } as Record<string, { entryPoints: string[]; files?: string[]; outputs: string[] }>)) {
    for (const backend of ["cli", "api"] as const) {
      itBundled(`naming/ImplicitOutbase${name}-${backend}`, {
        skipOnEsbuild: true,
        backend,
        files: Object.fromEntries((files ?? entryPoints).map(file => [posix.join("/", file), `console.log(1);`])),
        entryPointsRaw: entryPoints,
        onAfterBundle(api) {
          const written = new Bun.Glob("**/*.js").scanSync({ cwd: api.outdir });
          expect(Array.from(written, file => file.replaceAll(sep, "/").toLowerCase()).sort()).toEqual(outputs);
        },
      });
    }
  }
  itBundled("naming/ImplicitOutbaseTrailingSlash", {
    skipOnEsbuild: true,
    backend: "api",
    files: { "/src/index.js": `console.log(1);` },
    entryPointsRaw: ["./src/"],
    onAfterBundle(api) {
      api.assertFileExists(isWindows ? "out/index.js" : "out/src/index.js");
    },
  });
  // The default root is the directory that the entry points share, for any number of them.
  for (const backend of ["api", "cli"] as const) {
    for (const count of [8, 9]) {
      const names = Array.from({ length: count }, (_, i) => `page${i}.js`);
      itBundled(`naming/ImplicitOutbaseManyEntryPoints/${backend}/${count}`, {
        backend,
        files: Object.fromEntries(names.map((name, i) => [`/pages/${name}`, `console.log(${i});`])),
        entryPoints: names.map(name => `/pages/${name}`),
        onAfterBundle(api) {
          expect(outputFiles(api.outdir)).toEqual(names);
        },
      });
    }
  }
  // The default root comes from the entry points as they are typed. An entry point typed as
  // `./pub` reads as the directory `pub/`, also when it is the file `pub.js`. An entry point
  // beside `pub/` (in `pubx/`, or the file `pub.js`) keeps more than 8 entry points at the
  // working directory. Up to 8 still take `pub/` as the root, as in every release.
  const fromPub = (names: string[]) => names.map(name => name.slice("pub/".length));
  const rootShapes: { id: string; file: string; typed: string; written: (inPub: string[]) => string[] }[] = [
    {
      id: "SiblingDirectory",
      file: "pubx/b.js",
      typed: "./pubx/b.js",
      written: inPub => (inPub.length < 8 ? [...fromPub(inPub), "_.._/pubx/b.js"] : [...inPub, "pubx/b.js"]),
    },
    {
      id: "SiblingFile",
      file: "pub.js",
      typed: "./pub.js",
      written: inPub => (inPub.length < 8 ? [...fromPub(inPub), "_.._/pub.js"] : [...inPub, "pub.js"]),
    },
    {
      id: "DirectoryEntryPoint",
      file: "pub/index.js",
      typed: "./pub",
      written: inPub => fromPub([...inPub, "pub/index.js"]),
    },
    {
      id: "FileEntryPointWithoutExtension",
      file: "pub.js",
      typed: "./pub",
      written: inPub => [...fromPub(inPub), "_.._/pub.js"],
    },
  ];
  for (const { id, file, typed, written } of rootShapes) {
    for (const backend of ["api", "cli"] as const) {
      for (const count of [1, 8]) {
        const inPub = Array.from({ length: count }, (_, i) => `pub/a${i}.js`);
        itBundled(`naming/ImplicitOutbaseOfTypedEntryPoints/${id}/${backend}/${count + 1}`, {
          backend,
          files: Object.fromEntries([...inPub, file].map((name, i) => [`/${name}`, `console.log(${i});`])),
          entryPointsRaw: [...inPub.map(name => `./${name}`), typed],
          onAfterBundle(api) {
            expect(outputFiles(api.outdir)).toEqual(written(inPub).sort());
          },
        });
      }
    }
  }
  // `[dir]` of an asset is its directory from the default root, for any number of entry points.
  for (const count of [8, 9]) {
    const pages = Array.from({ length: count }, (_, i) => `src/pages/page${i}.js`);
    itBundled(`naming/ImplicitOutbaseAssetDir/${count}`, {
      backend: "api",
      files: {
        ...Object.fromEntries(
          pages.map(name => [`/${name}`, `import logo from "../assets/logo.png";\nconsole.log(logo);`]),
        ),
        "/src/assets/logo.png": "logo",
      },
      entryPointsRaw: pages.map(name => `./${name}`),
      assetNaming: "[dir]/[name].[ext]",
      loader: { ".png": "file" },
      onAfterBundle(api) {
        const assets = (readdirSync(api.outdir, { recursive: true }) as string[]).filter(file => file.endsWith(".png"));
        expect(assets.map(file => file.replaceAll("\\", "/"))).toEqual(["_.._/assets/logo.png"]);
      },
    });
  }
  itBundled("naming/EntryNamingTemplate1", {
    files: {
      "/a/hello/entry.js": /* js */ `
        import data from '../dependency'
        console.log(data);
      `,
      "/a/dependency.js": /* js */ `
        export default 1;
      `,
      "/a/hello/world/entry.js": /* js */ `
        console.log(2);
      `,
      "/a/hello/world/a/a/a/a/a/a/a/entry.js": /* js */ `
        console.log(3);
      `,
    },
    entryNaming: "files/[dir]/file.[ext]",
    entryPointsRaw: ["./a/hello/entry.js", "./a/hello/world/entry.js", "./a/hello/world/a/a/a/a/a/a/a/entry.js"],
    run: [
      {
        file: "/out/files/file.js",
        stdout: "1",
      },
      {
        file: "/out/files/world/file.js",
        stdout: "2",
      },
      {
        file: "/out/files/world/a/a/a/a/a/a/a/file.js",
        stdout: "3",
      },
    ],
  });
  itBundled("naming/EntryNamingTemplate2", {
    todo: true,
    files: {
      "/src/first.js": /* js */ `
        console.log(1);
      `,
      "/src/second/third.js": /* js */ `
        console.log(2);
      `,
    },
    entryNaming: "[ext]/prefix[dir]suffix/file.[ext]",
    entryPointsRaw: ["./src/first.js", "./src/second/third.js"],
    run: [
      {
        file: "/out/js/prefix/secondsuffix/file.js",
        stdout: "2",
      },
      {
        file: "/out/js/prefix/suffix/file.js",
        stdout: "1",
      },
    ],
  });
  itBundled("naming/AssetNaming", {
    files: {
      "/src/lib/first/file.js": /* js */ `
        import file from "../second/data.file";
        console.log(file);
      `,
      "/src/lib/second/data.file": `
        this is a file
      `,
    },
    root: "/src",
    entryNaming: "hello.[ext]",
    assetNaming: "test.[ext]",
    entryPointsRaw: ["./src/lib/first/file.js"],
    run: {
      file: "/out/hello.js",
      stdout: "./test.file",
    },
  });
  itBundled("naming/AssetNamingMkdir", {
    files: {
      "/src/lib/first/file.js": /* js */ `
        import file from "../second/data.file";
        console.log(file);
      `,
      "/src/lib/second/data.file": `
        this is a file
      `,
    },
    root: "/src",
    entryNaming: "hello.[ext]",
    assetNaming: "subdir/test.[ext]",
    entryPointsRaw: ["./src/lib/first/file.js"],
    run: {
      file: "/out/hello.js",
      stdout: "./subdir/test.file",
    },
  });
  itBundled("naming/AssetNamingDir", {
    files: {
      "/src/lib/first/file.js": /* js */ `
        import file from "../second/data.file";
        console.log(file);
      `,
      "/src/lib/second/data.file": `
        this is a file
      `,
    },
    root: "/src",
    entryNaming: "hello.[ext]",
    assetNaming: "[dir]/test.[ext]",
    entryPointsRaw: ["./src/lib/first/file.js"],
    loader: ESBUILD
      ? {
          ".file": "file",
        }
      : undefined,
    run: [
      {
        file: "/out/hello.js",
        stdout: "./lib/second/test.file",
      },
    ],
  });
  itBundled("naming/EntryNamingTarget", {
    files: {
      "/src/entry.js": /* js */ `
        console.log(1);
      `,
    },
    root: "/src",
    target: "bun",
    entryNaming: "[target]/[name].[ext]",
    entryPointsRaw: ["./src/entry.js"],
    onAfterBundle(api) {
      expect(readdirSync(api.outdir)).toEqual(["bun"]);
    },
    run: {
      file: "/out/bun/entry.js",
      stdout: "1",
    },
  });
  itBundled("naming/AssetNamingTarget", {
    files: {
      "/src/entry.js": /* js */ `
        import file from "./data.file";
        console.log(file);
      `,
      "/src/data.file": `
        this is a file
      `,
    },
    root: "/src",
    target: "bun",
    assetNaming: "[target]/[name].[ext]",
    entryPointsRaw: ["./src/entry.js"],
    loader: {
      ".file": "file",
    },
    onAfterBundle(api) {
      expect(readdirSync(api.outdir).sort()).toEqual(["bun", "entry.js"]);
    },
    run: {
      file: "/out/entry.js",
      stdout: "./bun/data.file",
    },
  });
  itBundled("naming/AssetNoOverwrite", {
    todo: true,
    files: {
      "/src/entry.js": /* js */ `
        import asset1 from "./asset1.file";
        import asset2 from "./asset2.file";
        console.log(asset1, asset2);
      `,
      "/src/asset1.file": `
        file 1
      `,
      "/src/asset2.file": `
        file 2
      `,
    },
    root: "/src",
    assetNaming: "same-filename.txt",
    entryPointsRaw: ["./src/entry.js"],
    loader: {
      ".file": "file",
    },
    bundleErrors: {
      "<bun>": ['Multiple files share the same output path: "same-filename.txt"'],
    },
  });
  itBundled("naming/AssetFileLoaderPath1", {
    files: {
      "/src/entry.js": /* js */ `
        import asset1 from "./asset1.file";
        console.log(asset1);
      `,
      "/src/asset1.file": `
        file 1
      `,
      //
      "/out/hello/_": "",
    },
    root: "/src",
    entryNaming: "lib/entry.js",
    assetNaming: "hello/same-filename.txt",
    entryPointsRaw: ["./src/entry.js"],
    loader: {
      ".file": "file",
    },
  });
  itBundled("naming/NonexistantRoot", ({ root }) => ({
    backend: "cli",
    files: {
      "/src/entry.js": /* js */ `
        import asset1 from "./asset1.file";
        console.log(asset1);
      `,
      "/src/asset1.file": `
        file 1
      `,
    },
    root: "/lib",
    entryPointsRaw: ["./src/entry.js"],
    bundleErrors: {
      "<bun>": [`could not open the root directory "${root}${sep}lib": ENOENT`],
    },
  }));
  itBundled("naming/EntrypointOutsideOfRoot", {
    todo: true,
    files: {
      "/src/hello/entry.js": /* js */ `
        console.log(1);
      `,
      "/src/root/file.js": /* js */ `
        console.log(2);
      `,
    },
    root: "/src/root",
    entryPointsRaw: ["./src/hello/entry.js"],
    run: {
      file: "/out/_.._/hello/file.js",
    },
  });
  itBundled("naming/WithPathTraversal", {
    files: {
      "/a/hello/entry.js": /* js */ `
        import data from '../dependency'
        console.log(data);
      `,
      "/a/dependency.js": /* js */ `
        export default 1;
      `,
      "/a/hello/world/entry.js": /* js */ `
        console.log(2);
      `,
      "/a/hello/world/a/a/a/a/a/a/a/entry.js": /* js */ `
        console.log(3);
      `,
    },
    entryNaming: "foo/../bar/[dir]/file.[ext]",
    entryPointsRaw: ["./a/hello/entry.js", "./a/hello/world/entry.js", "./a/hello/world/a/a/a/a/a/a/a/entry.js"],
    run: [
      {
        file: "/out/bar/file.js",
        stdout: "1",
      },
      {
        file: "/out/bar/world/file.js",
        stdout: "2",
      },
      {
        file: "/out/bar/world/a/a/a/a/a/a/a/file.js",
        stdout: "3",
      },
    ],
  });
  // A non-ASCII ID_Continue basename char is preserved in the generated
  // CommonJS wrapper symbol, not replaced per-code-point (nor per-UTF-8-byte,
  // which once regressed to `require_caf__utils`).
  itBundled("naming/NonAsciiSourceFilenameSymbol", {
    files: {
      "/entry.js": /* js */ `
        const u = require("./café-utils.js");
        console.log(u.hi);
      `,
      "/café-utils.js": /* js */ `
        module.exports = { hi: 1 };
      `,
    },
    target: "bun",
    onAfterBundle(api) {
      // target: "bun" prints identifiers ASCII-only, so "é" is escaped.
      api.expectFile("/out.js").toContain("require_caf\\u{e9}_utils");
      api.expectFile("/out.js").not.toContain("require_caf__utils");
      api.expectFile("/out.js").not.toContain("require_caf_utils");
    },
    run: { stdout: "1" },
  });
  // Unterminated `[` used to panic path_template_print; CLI backend isolates the crash.
  for (const unterminated of ["[name", "[dir", "[ext", "[hash", "[target", "a[b.js", "[name]-[hash.js"]) {
    itBundled(`naming/UnterminatedPlaceholder/${unterminated}`, {
      backend: "cli",
      files: {
        "/src/entry.js": `console.log(1);`,
      },
      root: "/src",
      entryNaming: unterminated,
      entryPointsRaw: ["./src/entry.js"],
      bundleErrors: {
        "<bun>": [`--entry-naming: unterminated "[`],
      },
    });
  }
  for (const [opt, flag] of [
    ["chunkNaming", "--chunk-naming"],
    ["assetNaming", "--asset-naming"],
  ] as const) {
    itBundled(`naming/UnterminatedPlaceholder/${flag}`, {
      backend: "cli",
      files: {
        "/src/entry.js": `console.log(1);`,
      },
      root: "/src",
      [opt]: "[name]-[hash",
      entryPointsRaw: ["./src/entry.js"],
      bundleErrors: {
        "<bun>": [`${flag}: unterminated "[hash"`],
      },
    });
  }
  // An unknown `[placeholder]` is kept verbatim in the output path.
  itBundled("naming/UnknownPlaceholderIsLiteral", {
    backend: "cli",
    files: {
      "/src/entry.js": `console.log(1);`,
    },
    root: "/src",
    entryNaming: "[nonexistent]-[name].[ext]",
    entryPointsRaw: ["./src/entry.js"],
    onAfterBundle(api) {
      api.assertFileExists("/out/[nonexistent]-entry.js");
    },
    run: { file: "/out/[nonexistent]-entry.js", stdout: "1" },
  });
});

// Bun.build({ naming: "[name" }) used to SIGABRT; validation now rejects it.
describe("bundler", () => {
  for (const [naming, option] of [
    [`"[name"`, "naming"],
    [`{ entry: "[dir]/[name" }`, "naming.entry"],
    [`{ chunk: "[name]-[hash" }`, "naming.chunk"],
    [`{ asset: "pre[post" }`, "naming.asset"],
  ] as const) {
    test(`naming/UnterminatedPlaceholderAPI ${naming}`, async () => {
      using dir = tempDir("naming-unterminated", {
        "e.ts": `console.log("hi");`,
        "build.ts": `
          try {
            await Bun.build({ entrypoints: ["./e.ts"], outdir: "./out", throw: false, naming: ${naming} });
            console.log("SURVIVED no-error");
          } catch (e) {
            console.log("SURVIVED", String(e));
          }
        `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "build.ts"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(stdout).toContain(`${option}: unterminated "[`);
      expect(stdout).toContain(`(missing "]")`);
      expect(exitCode).toBe(0);
    });
  }

  test.each([
    ["browser", `import asset from "./a.wasm"`],
    ["browser", `import source asset from "./a.wasm"`],
    ["bun", `import source asset from "./a.wasm"`],
  ] as const)("naming/HashCoversAssetOfPlugin %s %s", async (target, statement) => {
    using dir = tempDir("naming-plugin-asset", { "entry.js": `${statement}; console.log(asset);`, "a.wasm": "" });
    async function nameOfEntry(contents: string) {
      const { outputs } = await Bun.build({
        entrypoints: [`${dir}/entry.js`],
        target,
        naming: { entry: "[name]-[hash].[ext]" },
        plugins: [
          {
            name: "wasm",
            setup: build => void build.onLoad({ filter: /\.wasm$/ }, () => ({ contents, loader: "wasm" })),
          },
        ],
      });
      return outputs.find(output => output.kind === "entry-point")!.path;
    }
    const first = await nameOfEntry("one");
    expect(await nameOfEntry("one")).toBe(first);
    expect(await nameOfEntry("two")).not.toBe(first);
  });
});

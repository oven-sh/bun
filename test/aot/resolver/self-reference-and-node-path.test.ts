import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir, type DirectoryTree } from "harness";
import { delimiter, join } from "node:path";
import { describe, test } from "../with-compiler";
import { packageFiles, testResolution, type Pin, type ResolutionCase } from "./resolution-cases";

type Answer = string | null | [onImport: string | null, onRequire: string | null];

function emptyFiles(paths: string[]): DirectoryTree {
  return Object.fromEntries(paths.map(path => [path, ""]));
}

function pinsFrom(from: string, answers: Record<string, Answer>): Pin[] {
  return Object.entries(answers).map(([specifier, answer]): Pin => {
    const [onImport, onRequire] = Array.isArray(answer) ? answer : [answer, answer];
    return [from, specifier, onImport, onRequire];
  });
}

function plainPackageFiles(): DirectoryTree {
  return { "package.json": JSON.stringify({ name: "plain", main: "./main.js" }), "main.js": "" };
}

function exportingPackageFiles(name: string): DirectoryTree {
  return {
    "package.json": JSON.stringify({ name, exports: { ".": "./main.js", "./sub": "./sub.js" } }),
    ...emptyFiles(["main.js", "sub.js"]),
  };
}

function globalDirectoryFiles(): DirectoryTree {
  return {
    "global-a/with-exports/package.json": JSON.stringify({
      exports: { ".": "./exported.js", "./named": "./lib/named.js" },
      main: "./main.js",
    }),
    "global-a/only-exports/package.json": JSON.stringify({
      exports: { ".": "./entry.js", "./by-kind": { import: "./esm.mjs", require: "./cjs.cjs" } },
    }),
    ...emptyFiles([
      "global-a/only-a/index.js",
      "global-a/both/index.js",
      "global-b/both/index.js",
      "global-b/only-b.js",
      "global-a/installed/index.js",
      "node_modules/installed/index.js",
      "global-a/@scope/pkg/index.js",
      "global-a/pair.ts",
      "global-a/pair.js",
      "global-c/only-c/index.js",
      "global-a/with-exports/exported.js",
      "global-a/with-exports/main.js",
      "global-a/with-exports/hidden.js",
      "global-a/with-exports/lib/named.js",
      "global-b/with-exports/hidden.js",
      "global-a/only-exports/entry.js",
      "global-a/only-exports/esm.mjs",
      "global-a/only-exports/cjs.cjs",
    ]),
  };
}

const cases: ResolutionCase[] = [
  {
    name: "a package imports itself",
    files: {
      "package.json": JSON.stringify({
        name: "self",
        exports: {
          ".": "./main.js",
          "./feature": "./lib/feature.js",
          "./by-kind": { import: "./esm.mjs", require: "./cjs.cjs" },
        },
      }),
      ...emptyFiles(["main.js", "lib/feature.js", "esm.mjs", "cjs.cjs", "hidden.js"]),
      ...packageFiles("self", {}, ["index.js", "hidden.js"]),
    },
    pins: pinsFrom("src/deep/importer.js", {
      "self": "main.js",
      "self/feature": "lib/feature.js",
      "self/by-kind": ["esm.mjs", "cjs.cjs"],
      "self/package.json": "package.json",
      // A subpath that "exports" does not list is not searched for in node_modules/self.
      "self/hidden": null,
      "self/hidden.js": null,
      "self-other": null,
      "selfish/feature": null,
    }),
  },
  {
    name: "no exports, no self reference",
    files: plainPackageFiles(),
    pins: [["src/importer.js", "plain", null]],
  },
  {
    name: "no exports, the installed package",
    files: { ...plainPackageFiles(), "node_modules/plain/index.js": "" },
    pins: [["src/importer.js", "plain", "node_modules/plain/index.js"]],
  },
  {
    name: "a scoped name",
    files: exportingPackageFiles("@scope/self"),
    pins: pinsFrom("src/importer.js", {
      "@scope/self": "main.js",
      "@scope/self/sub": "sub.js",
      "@scope/other": null,
      "@scope": null,
    }),
  },
  {
    name: "the nearest package.json decides",
    files: { ...exportingPackageFiles("self"), "src/package.json": JSON.stringify({ type: "module" }) },
    pins: [
      ["src/importer.js", "self", null],
      ["lib/importer.js", "self", "main.js"],
    ],
  },
  {
    name: "inside node_modules",
    files: packageFiles("pkg", { exports: { ".": "./index.js", "./feature": "./feature.js" } }, [
      "index.js",
      "feature.js",
      "node_modules/pkg/index.js",
    ]),
    pins: pinsFrom("node_modules/pkg/lib/importer.js", {
      "pkg": "node_modules/pkg/index.js",
      "pkg/feature": "node_modules/pkg/feature.js",
    }),
  },
  {
    name: "NODE_PATH",
    files: globalDirectoryFiles(),
    child: root => ({
      env: {
        NODE_PATH: [
          join(root, "no-such-directory"),
          join(root, "global-a"),
          "",
          join(root, "global-b"),
          "global-c",
        ].join(delimiter),
      },
    }),
    pins: pinsFrom("app/importer.js", {
      "only-a": "global-a/only-a/index.js",
      "both": "global-a/both/index.js",
      "only-b": "global-b/only-b.js",
      "installed": "node_modules/installed/index.js",
      "@scope/pkg": "global-a/@scope/pkg/index.js",
      // The extension order outside node_modules.
      "pair": "global-a/pair.ts",
      // "exports" is read in a NODE_PATH directory, as it is below node_modules.
      "with-exports": "global-a/with-exports/exported.js",
      "with-exports/named": "global-a/with-exports/lib/named.js",
      "with-exports/package.json": "global-a/with-exports/package.json",
      "only-exports": "global-a/only-exports/entry.js",
      "only-exports/by-kind": ["global-a/only-exports/esm.mjs", "global-a/only-exports/cjs.cjs"],
      // "exports" in global-a does not have it. That ends the search before global-b.
      "with-exports/hidden": null,
      // A relative entry starts at the working directory, which is the root.
      "only-c": "global-c/only-c/index.js",
      "nowhere": null,
      "./only-a": null,
    }),
  },
  {
    name: "no NODE_PATH",
    files: globalDirectoryFiles(),
    // The test runner may have a NODE_PATH of its own, so this case runs in a child as well.
    child: () => ({ env: { NODE_PATH: "" } }),
    pins: pinsFrom("app/importer.js", {
      "only-a": null,
      "only-b": null,
      "pair": null,
      "only-c": null,
      "installed": "node_modules/installed/index.js",
    }),
  },
];

describe("code resolution", () => testResolution(cases));

// The compiler lists the files that a computed specifier can name. Bun resolves each spelling. Both read the folders on disk.
test('a computed specifier names what "exports" of a package in NODE_PATH has', async () => {
  using tree = tempDir("aot-resolver-node-path-computed", {
    "first/pkg/package.json": JSON.stringify({
      exports: { "./named": "./lib/named.js", "./icons/*": "./dist/icons/*" },
    }),
    ...emptyFiles([
      "app/importer.js",
      "first/pkg/lib/named.js",
      "first/pkg/lib/hidden.js",
      "first/pkg/dist/icons/x.js",
      "first/pkg/dist/icons/y.js",
      "first/pkg@1.0.0/plain.js",
      "second/pkg/lib/hidden.js",
      "second/pkg/lib/second-only.js",
    ]),
  });
  const root = String(tree);
  const spellings = [
    "pkg/named",
    "pkg/icons/x.js",
    "pkg/icons/y.js",
    "pkg/package.json",
    "pkg/lib/named.js",
    "pkg/lib/hidden.js",
    "pkg/lib/second-only.js",
    "pkg/dist/icons/x.js",
    "pkg@1.0.0/plain.js",
  ];
  const script = `
    import { resolveComputedSpecifier } from "bun:internal-for-testing";
    import { createRequire } from "node:module";
    import { join, relative, sep } from "node:path";
    const root = ${JSON.stringify(root)};
    const importer = join(root, "app", "importer.js");
    const answer = path => relative(root, path).split(sep).join("/");
    const find = resolve => specifier => {
      try {
        return [answer(resolve(specifier))];
      } catch {
        return [];
      }
    };
    const resolvers = {
      import: find(specifier => Bun.resolveSync(specifier, join(root, "app"))),
      require: find(createRequire(importer).resolve),
    };
    const listed = {};
    for (const kind of ["import", "require"]) {
      for (const prefix of ["pkg/", "pkg@1.0.0/"]) {
        const spellings = ${JSON.stringify(spellings)}.filter(it => it.startsWith(prefix));
        listed[kind + " " + prefix] = {
          compiled: resolveComputedSpecifier(importer, prefix, "", kind).candidates?.map(answer).sort(),
          atRunTime: [...new Set(spellings.flatMap(resolvers[kind]))].sort(),
        };
      }
    }
    console.log(JSON.stringify(listed));
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--no-install", "-e", script],
    cwd: root,
    env: { ...bunEnv, NODE_PATH: [join(root, "first"), join(root, "second")].join(delimiter) },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ exitCode, stderr: exitCode === 0 ? "" : stderr }).toEqual({ exitCode: 0, stderr: "" });
  const inPackage = [
    "first/pkg/dist/icons/x.js",
    "first/pkg/dist/icons/y.js",
    "first/pkg/lib/named.js",
    "first/pkg/package.json",
  ];
  const inFolderWithVersion = ["first/pkg@1.0.0/plain.js"];
  expect(JSON.parse(stdout)).toEqual({
    "import pkg/": { compiled: inPackage, atRunTime: inPackage },
    "import pkg@1.0.0/": { compiled: inFolderWithVersion, atRunTime: inFolderWithVersion },
    "require pkg/": { compiled: inPackage, atRunTime: inPackage },
    "require pkg@1.0.0/": { compiled: inFolderWithVersion, atRunTime: inFolderWithVersion },
  });
});

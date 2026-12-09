// What a git dependency brings along, and what of it an install keeps: the `file:` folders that its package.json names,
// the node_modules, links and submodules that its repository commits, and its scripts. The `file:` folders of a tarball
// package are here too.
// See bun-install-git-deps.test.ts for the other files.
import { expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "fs";
import { lstat, readdir, readlink } from "fs/promises";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { dirname, join, resolve } from "path";
import { pathToFileURL } from "url";
import {
  branchCommits,
  type BranchPackage,
  commitTo,
  diagnostics,
  fastImportData,
  git,
  gitEnv,
  gitOutput,
  indexJs,
  installedVersionOf,
  installedVersions,
  lockedPackages,
  makeSharedRepo,
  markerIn,
  run,
  runBun,
  runInstall,
  serveStatic,
  tarballOf,
  timeout,
  writeProject,
} from "./bun-install-git-deps-harness";

test.concurrent(
  "a failed prepare script of a git dependency explains that its devDependencies aren't installed",
  async () => {
    using dir = tempDir("git-dep-prepare", {});
    const root = String(dir);
    const manifest = {
      name: "lib",
      version: "1.0.0",
      scripts: { prepare: "exit 3" },
      devDependencies: { tool: "1.0.0" },
    };
    const bare = await makeSharedRepo(root, [{ branch: "lib", files: { "package.json": JSON.stringify(manifest) } }]);
    const project = writeProject(root, { lib: `git+${pathToFileURL(bare)}#lib` });
    const packageJson = JSON.parse(readFileSync(join(project, "package.json"), "utf8"));
    writeFileSync(join(project, "package.json"), JSON.stringify({ ...packageJson, trustedDependencies: ["lib"] }));

    const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {});
    expect(stderr.split(/\r?\n/).filter(line => /^(error|note):/.test(line))).toEqual([
      'error: prepare script from "lib" exited with 3',
      "note: devDependencies of a git dependency are not installed before its prepare scripts",
    ]);
    expect(exitCode).toBe(3);
  },
);

// `lib` on the branch of that name, with the given dependencies and files next to its package.json.
function libWithFolders(dependencies: Record<string, string>, more: Partial<BranchPackage> = {}): BranchPackage {
  const manifest = JSON.stringify({ name: "lib", version: "1.0.0", dependencies });
  return { branch: "lib", ...more, files: { "package.json": manifest, ...more.files } };
}

for (const linker of ["hoisted", "isolated"]) {
  test.concurrent(`the dependencies of a file: folder inside a git dependency are installed (${linker})`, async () => {
    using dir = tempDir("git-dep-contained-folder", {});
    const root = String(dir);
    const repoUrl = `git+${pathToFileURL(join(root, "shared-repo.git"))}`;
    await makeSharedRepo(root, [
      { name: "leaf", branch: "leaf" },
      libWithFolders(
        { sub: "file:./packages/sub" },
        {
          files: {
            "index.js": "module.exports = require('sub');",
            "packages/sub/package.json": JSON.stringify({
              name: "sub",
              version: "1.0.0",
              dependencies: { leaf: `${repoUrl}#leaf`, next: "file:../next" },
            }),
            "packages/sub/index.js": "module.exports = ['sub', require('leaf'), require('next')].join('+');",
            "packages/next/package.json": JSON.stringify({ name: "next", version: "1.0.0" }),
            "packages/next/index.js": "module.exports = 'next';",
          },
        },
      ),
    ]);
    const project = writeProject(root, { lib: `${repoUrl}#lib` });
    const lockfile = () => readFileSync(join(project, "bun.lock"), "utf8");
    const load = (cache: string) => runBun(project, cache, {}, "-e", "console.log(require('lib'))");

    const first = await runInstall(project, join(root, "cache"), {}, `--linker=${linker}`);
    expect(first.stderr).not.toContain("error:");
    expect((await load(join(root, "cache"))).stdout).toBe("sub+leaf+next\n");
    const locked = await lockedPackages(project);
    expect(Object.keys(locked).sort()).toEqual(["leaf", "lib", "lib/next", "lib/sub"]);
    expect(locked.lib[1]).toEqual({
      dependencies: { leaf: `${repoUrl}#leaf`, next: "file:packages/next", sub: "file:./packages/sub" },
    });
    expect(first.exitCode).toBe(0);

    // bun.lock alone produces the same tree on a machine with an empty cache.
    const saved = lockfile();
    rmSync(join(project, "node_modules"), { recursive: true, force: true });
    const frozen = await runInstall(project, join(root, "cache-2"), {}, `--linker=${linker}`, "--frozen-lockfile");
    expect(frozen.stderr).not.toContain("error:");
    expect((await load(join(root, "cache-2"))).stdout).toBe("sub+leaf+next\n");
    expect(frozen.exitCode).toBe(0);

    rmSync(join(project, "bun.lock"));
    const again = await runInstall(project, join(root, "cache-3"), {}, `--linker=${linker}`, "--lockfile-only");
    expect(lockfile()).toBe(saved);
    expect(again.exitCode).toBe(0);
  });
}

// The author of `lib` wrote these for their own monorepo. In the user's project `mine` is another package.
test.concurrent("a file: folder inside a git dependency can't reach into the project that installs it", async () => {
  using dir = tempDir("git-dep-contained-folder-project", {});
  const root = String(dir);
  const repoUrl = `git+${pathToFileURL(join(root, "shared-repo.git"))}`;
  await makeSharedRepo(root, [
    libWithFolders(
      { sub: "file:./packages/sub" },
      {
        files: {
          "packages/sub/package.json": JSON.stringify({
            name: "sub",
            version: "1.0.0",
            dependencies: { mine: "workspace:*", theirs: "workspace:*", linked: "link:linked", listed: "catalog:" },
          }),
        },
      },
    ),
  ]);
  const project = writeProject(root, { lib: `${repoUrl}#lib` });
  writeFileSync(
    join(project, "package.json"),
    JSON.stringify({ name: "project", workspaces: ["packages/*"], dependencies: { lib: `${repoUrl}#lib` } }),
  );
  mkdirSync(join(project, "packages", "mine"), { recursive: true });
  writeFileSync(join(project, "packages", "mine", "package.json"), JSON.stringify({ name: "mine", version: "1.0.0" }));

  const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {});
  expect(stderr).not.toContain("error:");
  expect((await lockedPackages(project)).lib[1]).toEqual({ dependencies: { sub: "file:./packages/sub" } });
  expect(exitCode).toBe(0);
});

test.concurrent("a file: folder that's missing from a git dependency is an error", async () => {
  using dir = tempDir("git-dep-missing-folder", {});
  const root = String(dir);
  const bare = await makeSharedRepo(root, [libWithFolders({ sub: "file:./packages/typo" })]);
  const repoUrl = `git+${pathToFileURL(bare)}`;
  const project = writeProject(root, { lib: `${repoUrl}#lib` });

  const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {});
  expect(stderr).toContain(
    `error: failed to read package.json of "sub@file:./packages/typo" declared by lib@${repoUrl}#${branchCommits(bare).lib}: ENOENT`,
  );
  expect(existsSync(join(project, "bun.lock"))).toBe(false);
  expect(exitCode).toBe(1);
});

test.concurrent(
  "a file: folder of a git dependency isn't read through a symlink that leaves the checkout",
  async () => {
    using dir = tempDir("git-dep-linked-folder", {
      "outside/package.json": JSON.stringify({ name: "sub", version: "1.0.0" }),
    });
    const root = String(dir);
    const bare = await makeSharedRepo(root, [
      libWithFolders({ sub: "file:./packages/sub" }, { links: { "packages/sub": join(root, "outside") } }),
    ]);
    const project = writeProject(root, { lib: `git+${pathToFileURL(bare)}#lib` });

    const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {});
    expect(stderr).toMatch(/error: failed to read package\.json of "sub@file:\.\/packages\/sub" declared by lib@.*: E/);
    expect(exitCode).toBe(1);
  },
);

// A registry with `y@1.0.0` and `y@2.0.0`. Each version exports `y@<version>`.
async function serveY() {
  const versions = ["1.0.0", "2.0.0"];
  const tarballs = new Map<string, Uint8Array>();
  for (const version of versions) {
    const files = { "package.json": JSON.stringify({ name: "y", version }), "index.js": indexJs(`y@${version}`) };
    tarballs.set(`/y/-/y-${version}.tgz`, await tarballOf("package", files));
  }
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      const { pathname } = new URL(req.url);
      if (pathname === "/y") {
        return Response.json({
          name: "y",
          "dist-tags": { latest: "2.0.0" },
          versions: Object.fromEntries(
            versions.map(version => [
              version,
              { name: "y", version, dist: { tarball: `${server.url}y/-/y-${version}.tgz` } },
            ]),
          ),
        });
      }
      const tarball = tarballs.get(pathname);
      return tarball ? new Response(tarball) : new Response("not found", { status: 404 });
    },
  });
  return server;
}

type Linker = "hoisted" | "isolated";

// Writes a project that has its own docs/ folder. The hoisted linker puts a package's own dependencies in
// node_modules/<package>/node_modules, and the isolated linker puts them next to the package.
function writeProjectWithDocs(
  root: string,
  dependencies: Record<string, string>,
  registry: { url: URL },
  linker: Linker = "hoisted",
) {
  const project = writeProject(root, dependencies);
  writeFileSync(join(project, "bunfig.toml"), `[install]\nlinker = "${linker}"\nregistry = "${registry.url}"\n`);
  mkdirSync(join(project, "docs"));
  writeFileSync(join(project, "docs", "guide.md"), "# guide\n");
  return project;
}

// Returns the folder of the `name` that the installed package `dependent` loads: its own copy if it has one, or else
// the one in the node_modules folder that `dependent` is in.
function dependencyOf(project: string, dependent: string, name: string) {
  const linked = join(project, "node_modules", dependent);
  const installed = existsSync(linked) ? realpathSync(linked) : linked;
  const own = join(installed, "node_modules", name);
  return existsSync(own) ? own : join(dirname(installed), name);
}

// The repository `a` needs its own copy of @x/docs, because the project has another version. `commit` is what the
// repository itself commits in node_modules.
async function makeRepoWithNestedDependency(root: string, commit: Pick<BranchPackage, "files" | "links">) {
  const bare = await makeSharedRepo(
    root,
    [{ name: "a", branch: "main", dependencies: { "@x/docs": "npm:y@2.0.0" }, ...commit }],
    "a.git",
  );
  // `git init --bare` leaves HEAD at the default branch name, which may not be `main`.
  await git(bare, "symbolic-ref", "HEAD", "refs/heads/main");
  return {
    bare,
    dependencies: { a: `git+${pathToFileURL(bare)}#main`, "@x/docs": "npm:y@1.0.0" },
    sha: branchCommits(bare).main,
  };
}

// Returns what the project looks like when `a` and both copies of @x/docs are installed and nothing else has changed.
async function nestedDependencyState(project: string) {
  const nested = dependencyOf(project, "a", "@x/docs");
  const committedScope = join(project, "node_modules", "a", "node_modules", "@x");
  return {
    "docs/": existsSync(join(project, "docs")) ? readdirSync(join(project, "docs")).sort() : null,
    "@x/docs": await installedVersionOf(project, "@x/docs"),
    "a's @x/docs": await markerIn(nested),
    "files of a's @x/docs": existsSync(nested) ? readdirSync(nested).sort() : null,
    "a/node_modules/@x is a link": lstatSync(committedScope, { throwIfNoEntry: false })?.isSymbolicLink() ?? false,
  };
}
const nestedDependencyInstalled = {
  "docs/": ["guide.md"],
  "@x/docs": "y@1.0.0",
  "a's @x/docs": "y@2.0.0",
  "files of a's @x/docs": ["index.js", "package.json"],
  "a/node_modules/@x is a link": false,
};
const cleanCheckout = [".bun-tag", "index.js", "package.json"];

const committedPackage = {
  files: {
    "node_modules/@x/docs/package.json": JSON.stringify({ name: "y", version: "2.0.0" }),
    "node_modules/@x/docs/index.js": indexJs("committed"),
    "node_modules/@x/docs/extra.js": indexJs("committed"),
  },
};

// Bun installs the packages that a dependency needs, so whatever a repository commits in its node_modules isn't
// installed. Each repository here commits something at node_modules/@x, which is where the hoisted linker puts its copy
// of @x/docs.
const committedNodeModules: { name: string; commit: Pick<BranchPackage, "files" | "links">; linker: Linker }[] = [
  {
    // three directories up from node_modules/a/node_modules is the project
    name: "a link committed in a git dependency's node_modules does not move its nested packages into the project",
    commit: { links: { "node_modules/@x": "../../.." } },
    linker: "hoisted",
  },
  {
    name: "a file committed in a git dependency's node_modules does not block its nested packages",
    commit: { files: { "node_modules/@x": "not a directory\n" } },
    linker: "hoisted",
  },
  {
    name: "a package committed in a git dependency's node_modules is not merged into the one bun installs",
    commit: committedPackage,
    linker: "hoisted",
  },
  {
    // The isolated linker puts @x/docs next to `a`, but `a` would load its own copy first.
    name: "a package committed in a git dependency's node_modules is not loaded in place of the one bun installs",
    commit: committedPackage,
    linker: "isolated",
  },
];
for (const { name, commit, linker } of committedNodeModules) {
  test.concurrent(
    name,
    async () => {
      using dir = tempDir("git-dep-committed-node-modules", {});
      const root = String(dir);
      await using registry = await serveY();
      const { dependencies, sha } = await makeRepoWithNestedDependency(root, commit);
      const project = writeProjectWithDocs(root, dependencies, registry, linker);

      const cache = join(root, "cache");
      const install = await runInstall(project, cache, {});
      expect(install.stderr).toContain("Saved lockfile");
      const afterInstall = await nestedDependencyState(project);
      const cached = readdirSync(join(cache, `@G@${sha}`)).sort();

      // A reinstall removes whatever is at the package's path before it writes there.
      const reinstall = await runInstall(project, cache, {}, "--force");
      const afterReinstall = await nestedDependencyState(project);

      expect({ afterInstall, cached, afterReinstall }).toEqual({
        afterInstall: nestedDependencyInstalled,
        cached: cleanCheckout,
        afterReinstall: nestedDependencyInstalled,
      });
      expect({ install: install.exitCode, reinstall: reinstall.exitCode }).toEqual({ install: 0, reinstall: 0 });
    },
    timeout,
  );
}

// Every path below `dir`. A link is listed with its target and is not followed.
function treeOf(dir: string, prefix = ""): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap(entry => {
      const path = prefix + entry.name;
      if (entry.isSymbolicLink()) return [`${path} -> ${readlinkSync(join(dir, entry.name))}`];
      return entry.isDirectory() ? [path, ...treeOf(join(dir, entry.name), `${path}/`)] : [path];
    })
    .sort();
}

// A bundled dependency ships inside its dependent, so Bun doesn't install it. The repository `b` bundles `y`.
// `committed` is what it commits in node_modules.
async function makeRepoWithBundledDependency(root: string, committed: Pick<BranchPackage, "files" | "links">) {
  const bare = await makeSharedRepo(
    root,
    [
      {
        branch: "main",
        links: committed.links,
        files: {
          "package.json": JSON.stringify({
            name: "b",
            version: "1.0.0",
            dependencies: { y: "2.0.0" },
            bundleDependencies: ["y"],
          }),
          ...committed.files,
        },
      },
    ],
    "b.git",
  );
  return { url: `git+${pathToFileURL(bare)}`, sha: branchCommits(bare).main };
}

// The committed copy of `y` needs `@s/w`, which is committed next to it. A package that bundles dependencies keeps the
// node_modules that it commits, except for symlinks. There are two here, and they point out of the package.
for (const linker of ["hoisted", "isolated"] as const) {
  test.concurrent(
    `a git dependency that bundles dependencies keeps its node_modules without the links in it (${linker} linker)`,
    async () => {
      using dir = tempDir("git-dep-bundled", {});
      const root = String(dir);
      await using registry = await serveY();
      const { url, sha } = await makeRepoWithBundledDependency(root, {
        files: {
          "node_modules/y/package.json": JSON.stringify({
            name: "y",
            version: "2.0.0",
            dependencies: { "@s/w": "1.0.0" },
          }),
          "node_modules/y/index.js": indexJs("committed"),
          "node_modules/@s/w/package.json": JSON.stringify({ name: "@s/w", version: "1.0.0" }),
          "node_modules/@s/other/package.json": JSON.stringify({ name: "@s/other", version: "1.0.0" }),
          "node_modules/unlisted/package.json": JSON.stringify({ name: "unlisted", version: "1.0.0" }),
          "node_modules/.bin/tool": "#!/bin/sh\n",
        },
        links: { "node_modules/y/up": "../../..", "node_modules/@x": "../../.." },
      });
      const project = writeProjectWithDocs(root, { b: `${url}#main` }, registry, linker);

      const cache = join(root, "cache");
      const checkout = join(cache, `@G@${sha}`);
      const kept = [
        ".bin",
        ".bin/tool",
        "@s",
        "@s/other",
        "@s/other/package.json",
        "@s/w",
        "@s/w/package.json",
        "unlisted",
        "unlisted/package.json",
        "y",
        "y/index.js",
        "y/package.json",
      ];
      const state = async () => ({
        cached: treeOf(join(checkout, "node_modules")),
        "b's y": await markerIn(dependencyOf(project, "b", "y")),
        y: await installedVersionOf(project, "y"),
      });
      const bundled = { cached: kept.sort(), "b's y": "committed", y: null };

      const install = await runInstall(project, cache, {});
      expect(install.stderr).toContain("Saved lockfile");
      expect({ ...(await state()), locked: await lockedPackages(project) }).toEqual({
        ...bundled,
        locked: {
          b: [`b@${url}#${sha}`, { dependencies: { y: "2.0.0" } }, sha],
          "b/y": ["y@2.0.0", `${registry.url}y/-/y-2.0.0.tgz`, { bundled: true }, ""],
        },
      });

      // The checkout is cleaned when it is fetched. A cache hit writes nothing to it.
      mkdirSync(join(checkout, "node_modules", "added-later"));
      rmSync(join(project, "node_modules"), { recursive: true });
      const reinstall = await runInstall(project, cache, {});
      expect(await state()).toEqual({ ...bundled, cached: [...kept, "added-later"].sort() });
      expect({ install: install.exitCode, reinstall: reinstall.exitCode }).toEqual({ install: 0, reinstall: 0 });
    },
    timeout,
  );
}

test.concurrent("a bundled dependency that a git dependency does not commit is not installed", async () => {
  using dir = tempDir("git-dep-bundled-missing", {});
  const root = String(dir);
  await using registry = await serveY();
  const { url } = await makeRepoWithBundledDependency(root, {});
  const project = writeProjectWithDocs(root, { b: `${url}#main` }, registry);

  const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {});
  expect(stderr).toContain("Saved lockfile");
  expect(await markerIn(dependencyOf(project, "b", "y"))).toBeNull();
  expect(exitCode).toBe(0);
});

// `file:` folder dependencies declared by a git or tarball package are relative
// to that package, like a registry package's (registry/packages/file-dep). They
// used to be resolved against the project dir, which pointed them into the cache
// and failed the install with `sub@file:./sub failed to resolve`.
const FILE_DEPS_NAME = "has-file-deps";

// `file:` folder dependencies on a subfolder and on the package itself.
const fileDepsManifest = {
  name: FILE_DEPS_NAME,
  version: "1.0.0",
  dependencies: {
    "sub": "file:./sub",
    [`${FILE_DEPS_NAME}-self`]: "file:.",
  },
};

const fileDepsFiles = {
  "index.js": `module.exports = require("sub");\n`,
  "sub/package.json": JSON.stringify({ name: "sub", version: "1.0.0" }),
  "sub/index.js": `module.exports = "sub-ok";\n`,
};

// Packs `manifest` and `files` into `tarball`, a `.tgz` path.
async function packTarball(tarball: string, manifest: object, files: Record<string, string>) {
  mkdirSync(dirname(tarball), { recursive: true });
  writeFileSync(tarball, await tarballOf("package", { "package.json": JSON.stringify(manifest), ...files }));
}

async function linkedJson(link: string) {
  expect((await lstat(link)).isSymbolicLink()).toBe(true);
  return Bun.file(resolve(dirname(link), await readlink(link))).json();
}

async function expectFileDepsInstalled(project: string) {
  const name = FILE_DEPS_NAME;
  const nested = join(project, "node_modules", name, "node_modules");
  const lockfile = await Bun.file(join(project, "bun.lock")).text();
  expect(lockfile).toContain(`"${name}/sub": ["sub@file:./sub", {}]`);
  expect(lockfile).toContain(`"${name}/${name}-self": ["${name}-self@file:.", {}]`);

  // Transitive folder dependencies are not hoisted: each one is linked into
  // the declaring package's own node_modules, relative to that package, as one
  // link to the folder (`file:.` as one symlink per file).
  expect((await readdir(nested)).sort()).toEqual([`${name}-self`, "sub"]);
  expect((await lstat(join(nested, "sub"))).isSymbolicLink()).toBe(true);
  expect((await lstat(join(nested, "sub", "package.json"))).isFile()).toBe(true);
  expect(await Bun.file(join(nested, "sub", "package.json")).json()).toEqual({ name: "sub", version: "1.0.0" });
  expect(await linkedJson(join(nested, `${name}-self`, "package.json"))).toEqual(fileDepsManifest);

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", `console.log(require(${JSON.stringify(name)}))`],
    cwd: project,
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "sub-ok\n", stderr: "", exitCode: 0 });
}

for (const spec of ["file: path", "http url"] as const) {
  test.concurrent(`installs the file: folder dependencies declared by a tarball package (${spec})`, async () => {
    using dir = tempDir("tarball-file-deps", {});
    const root = String(dir);
    const tarballs = join(root, "tarballs");
    await packTarball(join(tarballs, `${FILE_DEPS_NAME}.tgz`), fileDepsManifest, fileDepsFiles);
    await using server = serveStatic(tarballs);
    const project = writeProject(root, {
      [FILE_DEPS_NAME]:
        spec === "file: path"
          ? `file:../tarballs/${FILE_DEPS_NAME}.tgz`
          : `http://localhost:${server.port}/${FILE_DEPS_NAME}.tgz`,
    });

    const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {});
    expect(stderr).not.toContain("error:");
    expect(exitCode).toBe(0);
    await expectFileDepsInstalled(project);

    // The stub rows written to bun.lock install again without re-resolving.
    rmSync(join(project, "node_modules"), { recursive: true });
    const frozen = await runInstall(project, join(root, "cache"), {}, "--frozen-lockfile");
    expect(frozen.stderr).not.toContain("error:");
    expect(frozen.exitCode).toBe(0);
    await expectFileDepsInstalled(project);
  });
}

test.concurrent(
  "installs the file: folder dependencies declared by a git dependency",
  async () => {
    using dir = tempDir("git-dep-file-deps", {});
    const root = String(dir);
    const bare = await makeSharedRepo(root, [
      { name: FILE_DEPS_NAME, branch: "main", dependencies: fileDepsManifest.dependencies, files: fileDepsFiles },
    ]);
    const project = writeProject(root, { [FILE_DEPS_NAME]: `git+${pathToFileURL(bare)}#main` });

    const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {});
    expect(stderr).not.toContain("error:");
    expect(exitCode).toBe(0);
    await expectFileDepsInstalled(project);
  },
  timeout,
);

test.concurrent("a file: folder that's missing from a tarball package is an error", async () => {
  using dir = tempDir("tarball-missing-folder", {});
  const root = String(dir);
  const manifest = { name: "lib", version: "1.0.0", dependencies: { sub: "file:./packages/typo" } };
  await packTarball(join(root, "tarballs", "lib.tgz"), manifest, {});
  const project = writeProject(root, { lib: "file:../tarballs/lib.tgz" });

  const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {});
  expect(stderr).toMatch(
    /error: failed to read package\.json of "sub@file:\.\/packages\/typo" declared by lib@.*lib\.tgz: ENOENT/,
  );
  expect(existsSync(join(project, "bun.lock"))).toBe(false);
  expect(exitCode).toBe(1);
});

test.concurrent("rejects a file: folder dependency of a tarball package that points outside of it", async () => {
  using dir = tempDir("tarball-escaping-file-dep", {
    "outside/package.json": JSON.stringify({ name: "outside", version: "1.0.0" }),
  });
  const root = String(dir);
  const tarball = join(root, "tarballs", "escaping.tgz");
  await packTarball(tarball, { name: "escaping", version: "1.0.0", dependencies: { outside: "file:../outside" } }, {});
  const project = writeProject(root, { escaping: `file:../tarballs/escaping.tgz` });

  const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {});
  expect(stderr).toContain('error: package.json not found for "file:../outside" dependency "outside"');
  expect(stderr).toContain("error: outside@file:../outside failed to resolve");
  expect(await Bun.file(join(project, "node_modules", "outside", "package.json")).exists()).toBe(false);
  expect(
    await Bun.file(join(project, "node_modules", "escaping", "node_modules", "outside", "package.json")).exists(),
  ).toBe(false);
  expect(exitCode).toBe(1);
});

for (const linker of ["hoisted", "isolated"]) {
  test.concurrent.skipIf(isWindows)(
    `a file: folder dependency of a tarball package that starts with \\ stays in the package (${linker})`,
    async () => {
      using dir = tempDir("tarball-backslash-file-dep", {
        "outside/package.json": JSON.stringify({ name: "outside", version: "1.0.0" }),
      });
      const root = String(dir);
      const written = join(root, "outside").replaceAll("/", "\\");
      await packTarball(
        join(root, "tarballs", "escaping.tgz"),
        { name: "escaping", version: "1.0.0", dependencies: { outside: `file:${written}` } },
        {},
      );
      const project = writeProject(root, { escaping: `file:../tarballs/escaping.tgz` });

      const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {}, `--linker=${linker}`);
      expect(stderr).toContain(`error: failed to read package.json of "outside@file:${written}"`);
      const installed = new Bun.Glob("**/outside/package.json").scan({ cwd: project, dot: true, followSymlinks: true });
      expect(await Array.fromAsync(installed)).toEqual([]);
      expect(exitCode).toBe(1);
    },
  );
}

test.concurrent("a git dependency with a submodule, under the user's own settings for submodules", async () => {
  using dir = tempDir("git-dep-submodule-settings", { gitconfig: "[submodule]\n\trecurse = true\n\tactive = .\n" });
  const root = String(dir);
  const bare = await makeSharedRepo(root, [{ name: "dep", branch: "main" }]);
  const commit = branchCommits(bare).main;
  await run(
    bare,
    ["git", "fast-import", "--quiet"],
    "git fast-import",
    `commit refs/heads/main\ncommitter Test <test@example.com> 0 +0000\n${fastImportData("submodule")}from ${commit}\n` +
      `M 100644 inline .gitmodules\n${fastImportData('[submodule "vendored"]\n\tpath = vendored\n\turl = ./vendored.git\n')}` +
      `M 160000 ${commit} vendored\n\n`,
  );
  await git(bare, "update-server-info");
  const project = writeProject(root, { dep: `git+${pathToFileURL(bare)}#main` });

  const env = { GIT_CONFIG_GLOBAL: join(root, "gitconfig") };
  const { stderr, exitCode } = await runInstall(project, join(root, "cache"), env);
  expect(diagnostics(stderr)).toEqual([]);
  // Checked in the cache, because not every install backend creates empty folders.
  expect(treeOf(join(root, "cache", `@G@${branchCommits(bare).main}`))).toEqual(
    [".bun-tag", ".gitmodules", "index.js", "package.json", "vendored"].sort(),
  );
  expect(await installedVersionOf(project, "dep")).toBe("main");
  expect(exitCode).toBe(0);
});

// Only a file of the repository itself is read as its package.json.
test.concurrent.each([
  { what: "a text file", target: "notes.txt" },
  { what: "another package.json", target: "other/package.json" },
])("a git dependency whose package.json is a link to $what has no package.json", async ({ target }) => {
  using dir = tempDir("git-dep-package-json-kind", {
    "notes.txt": "the first line of the notes\n",
    "other/package.json": JSON.stringify({
      name: "other",
      version: "1.0.0",
      dependencies: { "only-for-other": "1.0.0" },
    }),
  });
  const root = String(dir);
  const requests: string[] = [];
  await using registry = Bun.serve({
    port: 0,
    fetch(req) {
      requests.push(new URL(req.url).pathname);
      return new Response("not found", { status: 404 });
    },
  });
  const bare = join(root, "repo.git");
  await git(root, "init", "-q", "--bare", "repo.git");
  await commitTo(bare, [
    {
      ref: "refs/heads/main",
      message: "main",
      files: { "index.js": indexJs("main") },
      links: { "package.json": join(root, target) },
    },
  ]);
  const project = writeProject(root, { dep: `git+${pathToFileURL(bare)}#main` });
  const cache = join(root, "cache");
  const install = async () => {
    const { stdout, stderr, exitCode } = await runInstall(project, cache, { BUN_CONFIG_REGISTRY: registry.url.href });
    expect(diagnostics(stderr)).toEqual([]);
    expect(stdout + stderr).not.toContain("the first line of the notes");
    expect(stdout + stderr).not.toContain(join(root, target));
    expect(requests).toEqual([]);
    expect(treeOf(realpathSync(join(project, "node_modules", "dep")))).toEqual([".bun-tag", "index.js"]);
    expect(exitCode).toBe(0);
  };
  await install();

  // A checkout that an older version left in the cache is created again.
  if (isWindows) return;
  const checkout = join(cache, `@G@${branchCommits(bare).main}`);
  symlinkSync(join(root, target), join(checkout, "package.json"));
  rmSync(join(project, "node_modules"), { recursive: true });
  rmSync(join(project, "bun.lock"));
  await install();
  expect(treeOf(checkout)).toEqual([".bun-tag", "index.js"]);
});

test.concurrent("a package.json that is a link to a file of the repository is a copy of that file", async () => {
  using dir = tempDir("git-dep-package-json-inside", {});
  const root = String(dir);
  const bare = await makeSharedRepo(root, [{ name: "leaf", branch: "leaf" }]);
  const url = `git+${pathToFileURL(bare)}`;
  const manifest = JSON.stringify({ name: "dep", version: "1.2.3", dependencies: { leaf: `${url}#leaf` } });
  await commitTo(bare, [
    {
      ref: "refs/heads/main",
      message: "main",
      files: { "index.js": indexJs("main"), "real/manifest.json": manifest },
      links: { "package.json": "real/manifest.json" },
    },
  ]);
  const project = writeProject(root, { dep: `${url}#main` });
  const cached = join(root, "cache", `@G@${branchCommits(bare).main}`, "package.json");
  const install = async () => {
    const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {});
    expect(diagnostics(stderr)).toEqual([]);
    expect(lstatSync(cached).isFile()).toBe(true);
    expect(readFileSync(join(project, "node_modules", "dep", "package.json"), "utf8")).toBe(manifest);
    expect(await installedVersions(project, ["dep", "leaf"])).toEqual({ dep: "main", leaf: "leaf" });
    expect((await lockedPackages(project)).dep[1]).toEqual({ dependencies: { leaf: `${url}#leaf` } });
    expect(exitCode).toBe(0);
  };
  await install();

  // A checkout that an older version left in the cache is created again.
  if (isWindows) return;
  rmSync(cached);
  symlinkSync("real/manifest.json", cached);
  rmSync(join(project, "node_modules"), { recursive: true });
  rmSync(join(project, "bun.lock"));
  await install();
});

// A link to a file of the repository is installed as a copy of that file. No other link is installed.
for (const linker of ["hoisted", "isolated"] as const) {
  test.concurrent(`a git dependency is installed without the links of its repository (${linker} linker)`, async () => {
    using dir = tempDir("git-dep-links", { "outside.txt": "outside\n" });
    const root = String(dir);
    const copies = {
      "to-a-file.js": "index.js",
      "to-a-link.js": "to-a-file.js",
      "lib/from-a-folder.js": "../index.js",
      "through-a-link.js": "to-a-folder/../index.js",
      "lib/through-two-links.js": "to-the-parent/to-a-folder/to-the-parent/index.js",
      // plain characters of a name, where the file system takes them
      ...(isWindows ? {} : { "\\a": "index.js", "C:\\b": "index.js", "c\\..\\d": "index.js", "e:/f": "../index.js" }),
    };
    const bare = await makeSharedRepo(root, [
      {
        name: "dep",
        branch: "main",
        files: { "lib/real.js": indexJs("real"), ".bun-tag": "committed" },
        links: {
          ...copies,
          "to-a-folder": "lib",
          "lib/to-the-parent": "..",
          "to-the-outside.txt": join(root, "outside.txt"),
          "above.txt": "../outside.txt",
          "above-through-a-link.txt": "lib/to-the-parent/../outside.txt",
          "to-nothing": "nowhere",
          "to-the-tag": ".bun-tag",
          "round-a": "round-b",
          "round-b": "round-a",
          "round-c": "round-c/index.js",
        },
      },
    ]);
    const project = writeProject(root, { dep: `git+${pathToFileURL(bare)}#main` });
    const cache = join(root, "cache");

    const { stderr, exitCode } = await runInstall(project, cache, {}, `--linker=${linker}`);
    expect(diagnostics(stderr)).toEqual([]);
    const folders = isWindows ? ["lib"] : ["lib", "e:"];
    const files = [".bun-tag", "index.js", "lib/real.js", "package.json", ...folders, ...Object.keys(copies)].sort();
    const checkout = join(cache, `@G@${branchCommits(bare).main}`);
    for (const folder of [checkout, realpathSync(join(project, "node_modules", "dep"))]) {
      expect(treeOf(folder)).toEqual(files);
      expect(Object.keys(copies).map(copy => readFileSync(join(folder, copy), "utf8"))).toEqual(
        Object.keys(copies).map(() => indexJs("main")),
      );
    }
    // It's a separate file, so editing one doesn't edit the other.
    expect(lstatSync(join(checkout, "to-a-file.js")).ino).not.toBe(lstatSync(join(checkout, "index.js")).ino);
    // nothing that git or the install needed on the way is left beside the bare clone and the checkout
    expect(readdirSync(cache).filter(entry => !entry.endsWith(".git") && !entry.startsWith("@G@"))).toEqual([]);
    expect(exitCode).toBe(0);
  });
}

test.concurrent("a path that git doesn't write is skipped", async () => {
  using dir = tempDir("git-dep-unwritable-path", { "cache/beside": "kept\n" });
  const root = String(dir);
  const bare = await makeSharedRepo(root, [{ name: "dep", branch: "main" }]);
  const blob = await gitOutput(bare, ["hash-object", "-w", "--stdin"], "index.js");
  const folder = await gitOutput(bare, ["mktree"], `120000 blob ${blob}\tbeside\n`);
  const entries = await gitOutput(bare, ["ls-tree", "main"]);
  const tree = await gitOutput(bare, ["mktree"], `${entries}\n040000 tree ${folder}\t..\n`);
  await git(bare, "update-ref", "refs/heads/main", await gitOutput(bare, ["commit-tree", tree, "-m", "main"]));
  const project = writeProject(root, { dep: `git+${pathToFileURL(bare)}#main` });

  const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {});
  expect(readFileSync(join(root, "cache", "beside"), "utf8")).toBe("kept\n");
  expect(diagnostics(stderr)).toEqual([]);
  expect(treeOf(join(project, "node_modules", "dep"))).toEqual([".bun-tag", "index.js", "package.json"]);
  expect(exitCode).toBe(0);
});

// Every link is followed once, however many lead to it.
test.concurrent(
  "a long chain of links costs no more than as many links to one file",
  async () => {
    using dir = tempDir("git-dep-link-chain", {});
    const root = String(dir);
    const count = 1000;
    // Parts that lead nowhere make a link dear to follow, so following one again shows in the CPU time.
    const detour = Buffer.alloc(100, "./").toString();
    const linksTo = (target: (link: number) => string) =>
      Object.fromEntries(Array.from({ length: count }, (_, link) => [`link-${link + 1}`, detour + target(link)]));
    const bare = await makeSharedRepo(root, [
      { name: "dep", branch: "star", files: { "link-0": "end" }, links: linksTo(() => "link-0") },
      { name: "dep", branch: "chain", files: { "link-0": "end" }, links: linksTo(link => `link-${link}`) },
    ]);
    const cpuTime: Record<string, number> = {};
    for (const branch of ["star", "chain"]) {
      const project = writeProject(join(root, branch), { dep: `git+${pathToFileURL(bare)}#${branch}` });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "install"],
        cwd: project,
        env: { ...gitEnv, BUN_INSTALL_CACHE_DIR: join(root, branch, "cache"), BUN_FEATURE_FLAG_NO_ORPHANS: undefined },
        stdout: "ignore",
        stderr: "pipe",
      });
      const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
      expect(diagnostics(stderr)).toEqual([]);
      expect(readFileSync(join(project, "node_modules", "dep", `link-${count}`), "utf8")).toBe("end");
      expect(exitCode).toBe(0);
      cpuTime[branch] = Number(proc.resourceUsage()!.cpuTime.total);
    }
    expect(cpuTime.chain).toBeLessThan(3 * cpuTime.star);
  },
  timeout,
);

// For the other kinds of entry, Bun installs whatever git itself writes.
test.concurrent("a git dependency keeps its executable files and the folder of a submodule", async () => {
  using dir = tempDir("git-dep-entry-kinds", {});
  const root = String(dir);
  const bare = await makeSharedRepo(root, [{ name: "dep", branch: "main" }]);
  const commit = branchCommits(bare).main;
  await run(
    bare,
    ["git", "fast-import", "--quiet"],
    "git fast-import",
    `commit refs/heads/main\ncommitter Test <test@example.com> 0 +0000\n${fastImportData("kinds")}from ${commit}\n` +
      `M 100755 inline run.sh\n${fastImportData("#!/bin/sh\n")}M 160000 ${commit} vendored\n` +
      `M 120000 inline run-too.sh\n${fastImportData("run.sh")}M 120000 inline to-vendored\n${fastImportData("vendored")}\n`,
  );
  await git(bare, "update-server-info");
  const project = writeProject(root, { dep: `git+${pathToFileURL(bare)}#main` });

  const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {});
  expect(diagnostics(stderr)).toEqual([]);
  const checkout = join(root, "cache", `@G@${branchCommits(bare).main}`);
  expect(treeOf(checkout)).toEqual([".bun-tag", "index.js", "package.json", "run-too.sh", "run.sh", "vendored"]);
  expect(lstatSync(join(checkout, "vendored")).isDirectory()).toBe(true);
  // The copy that replaces a symlink to it is executable too.
  for (const file of isWindows ? [] : ["run.sh", "run-too.sh"]) {
    expect(lstatSync(join(checkout, file)).mode).toBe(lstatSync(join(checkout, "run.sh")).mode | 0o111);
  }
  expect(exitCode).toBe(0);
});

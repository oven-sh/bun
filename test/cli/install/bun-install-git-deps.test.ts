// Tests for installing git dependencies that live in ONE repository as
// multiple branches (issue #35420), `git+file://` dependencies, and
// tarball-URL / `github:` dependencies that appear both directly and
// transitively (issues #10915, #8501, #11348, #28284).
// Everything is local: a bare repo on disk (served over git's dumb HTTP
// protocol by Bun.serve when an http URL is needed) or tarballs built in memory.
//
// The tests of git dependencies are in six files, so that each has room under the time limit of a file when a machine
// starts processes slowly. A test goes where its subject is:
//   bun-install-git-deps.test.ts           which package and which commit a dependency resolves to (this file)
//   bun-install-git-deps-contents.test.ts  what a package brings along: `file:` folders, node_modules, links, submodules
//   bun-install-git-deps-optional.test.ts  optional dependencies, and clones and checkouts that fail
//   bun-install-git-deps-cache.test.ts     the bare clones and the checkouts in the cache
//   bun-install-git-deps-upstream.test.ts  a cached repository whose upstream moves
//   bun-install-git-deps-commands.test.ts  how git is started: environment, URLs, arguments, the user's settings
// bun-install-git-deps-harness.ts has what they share.
import { expect, test } from "bun:test";
import { mkdirSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, writeFileSync } from "fs";
import { isWindows, normalizeBunSnapshot, tempDir } from "harness";
import { dirname, join } from "path";
import { pathToFileURL } from "url";
import {
  branchCommits,
  diagnostics,
  expectedGitPackages,
  expectInstalled,
  git,
  indexJs,
  installedVersionOf,
  installedVersions,
  installOutput,
  integrityOf,
  letters,
  lockedPackages,
  makeSharedRepo,
  markers,
  moveBranch,
  nameOf,
  packageFiles,
  packageTarballs,
  runBun,
  runInstall,
  serveSharedRepo,
  serveStatic,
  sharedBare,
  sharedCommits,
  sharedRepoUrl,
  sharedTransitive,
  tarballOf,
  timeout,
  writeProject,
} from "./bun-install-git-deps-harness";

serveSharedRepo();

// issue #35420 bug 1: with no lockfile and a cold cache, dependencies that
// appear both directly and transitively (same repo URL + committish) raced
// against the shared clone/checkout tasks and failed with "failed to resolve".
test.concurrent(
  "installs every git dependency when many branches of one repo appear directly and transitively",
  async () => {
    using dir = tempDir("git-dep-dup", {});
    const root = String(dir);
    const dependencies = Object.fromEntries(letters.map(l => [nameOf(l), `${sharedRepoUrl}#pkg-${l}`]));
    const { resolutions, locked } = expectedGitPackages(sharedRepoUrl, sharedCommits, letters, {
      [nameOf("a")]: sharedTransitive,
    });

    // The race depends on thread pool scheduling, so two attempts with a fresh cache make the failure reliable without
    // the fix. Each attempt has its own project and cache so that both can run at once. A cold install of 16 git
    // packages spawns about 60 git processes, which is slow on Windows.
    const attempts = await Promise.all(
      [0, 1].map(async attempt => {
        const attemptRoot = join(root, `attempt-${attempt}`);
        const project = writeProject(attemptRoot, dependencies);
        return { project, ...(await runInstall(project, join(attemptRoot, "cache"), {})) };
      }),
    );
    for (const { project, stdout, stderr, exitCode } of attempts) {
      expect(normalizeBunSnapshot(stderr)).toMatchInlineSnapshot(`
        "Resolving dependencies
        Resolved, downloaded and extracted [17]
        Saved lockfile"
      `);
      expectInstalled(stdout, resolutions);
      expect(await installedVersions(project, letters.map(nameOf))).toEqual(markers(letters));
      expect(await lockedPackages(project)).toEqual(locked);
      expect(exitCode).toBe(0);
    }
  },
  timeout,
);

// same mechanism as above but for tarball-URL dependencies (issues #10915,
// #8501): a dependency enqueued after its tarball's extract task already
// completed and drained its callback queue was parked forever and failed
// with "failed to resolve".
test.concurrent(
  "installs every tarball-URL dependency that appears directly and transitively",
  async () => {
    using dir = tempDir("tarball-dep-dup", {});
    const root = String(dir);

    // the tarballs embed the server's URL, so they are built once it listens
    let tarballs: Map<string, Uint8Array>;
    const downloads: string[] = [];
    await using server = Bun.serve({
      port: 0,
      fetch(req) {
        const match = /^\/pkg-([a-z])\.tgz$/.exec(new URL(req.url).pathname);
        const tarball = match && tarballs.get(match[1]);
        if (!tarball) return new Response("not found", { status: 404 });
        downloads.push(match[1]);
        return new Response(tarball);
      },
    });
    const urlOf = (l: string) => `http://localhost:${server.port}/pkg-${l}.tgz`;

    // pkg-a re-declares 11 of its siblings as its own dependencies, so those
    // tarball specs appear both directly (from the project) and transitively.
    const transitive = Object.fromEntries(letters.slice(1, 12).map(l => [nameOf(l), urlOf(l)]));
    tarballs = await packageTarballs(letters, transitive, () => "package");

    const project = writeProject(root, Object.fromEntries(letters.map(l => [nameOf(l), urlOf(l)])));
    const resolutions = Object.fromEntries(letters.map(l => [nameOf(l), urlOf(l)]));
    const locked = Object.fromEntries(
      letters.map(l => [
        nameOf(l),
        [`${nameOf(l)}@${urlOf(l)}`, l === "a" ? { dependencies: transitive } : {}, integrityOf(tarballs.get(l)!)],
      ]),
    );

    // the race depends on threadpool scheduling; two fresh-cache attempts to
    // make the failure reliable on the unfixed code
    for (let attempt = 0; attempt < 2; attempt++) {
      rmSync(join(project, "node_modules"), { recursive: true, force: true });
      rmSync(join(project, "bun.lock"), { force: true });
      downloads.length = 0;
      const { stdout, stderr, exitCode } = await runInstall(project, join(root, `cache-${attempt}`), {});
      expect(normalizeBunSnapshot(stderr)).toMatchInlineSnapshot(`
        "Resolving dependencies
        Resolved, downloaded and extracted [32]
        Saved lockfile"
      `);
      expectInstalled(stdout, resolutions);
      // the second occurrence of a spec joins the first one's download
      expect(downloads.sort()).toEqual(letters);
      expect(await installedVersions(project, letters.map(nameOf))).toEqual(markers(letters));
      expect(await lockedPackages(project)).toEqual(locked);
      expect(exitCode).toBe(0);
    }
  },
  timeout,
);

// issue #11348: same mechanism for `github:` dependencies. The root and a
// transitive `github:` dependency both request the same `github:owner/repo`
// spec; the late enqueue lands after the shared extract task already drained
// its callback queue and was parked forever with "failed to resolve".
test.concurrent(
  "installs every github: dependency that appears directly and transitively",
  async () => {
    const letters = "abcdefgh".split("");
    using dir = tempDir("github-dep-dup", {});
    const root = String(dir);

    // pkg-a re-declares its siblings as its own dependencies, so those
    // `github:` specs appear both directly (from the project) and transitively.
    const transitive = Object.fromEntries(letters.slice(1).map(l => [nameOf(l), `github:scope/pkg-${l}`]));
    // GitHub tarballs have a top-level `<owner>-<repo>-<sha>` directory; the
    // extractor reads it as the resolved tag and it becomes the cache key.
    const tarballs = await packageTarballs(letters, transitive, l => `scope-pkg-${l}-0000000`);

    const downloads: string[] = [];
    await using server = Bun.serve({
      port: 0,
      fetch(req) {
        const match = /^\/repos\/scope\/pkg-([a-z])\/tarball\/?$/.exec(new URL(req.url).pathname);
        const tarball = match && tarballs.get(match[1]);
        if (!tarball) return new Response("not found", { status: 404 });
        downloads.push(match[1]);
        return new Response(tarball);
      },
    });

    const project = writeProject(root, Object.fromEntries(letters.map(l => [nameOf(l), `github:scope/pkg-${l}`])));
    const resolutions = Object.fromEntries(letters.map(l => [nameOf(l), `github:scope/pkg-${l}#0000000`]));
    const locked = Object.fromEntries(
      letters.map(l => [
        nameOf(l),
        [
          `${nameOf(l)}@github:scope/pkg-${l}#0000000`,
          l === "a" ? { dependencies: transitive } : {},
          `scope-pkg-${l}-0000000`,
          integrityOf(tarballs.get(l)!),
        ],
      ]),
    );

    // the race depends on threadpool scheduling; two fresh-cache attempts to
    // make the failure reliable on the unfixed code
    for (let attempt = 0; attempt < 2; attempt++) {
      rmSync(join(project, "node_modules"), { recursive: true, force: true });
      rmSync(join(project, "bun.lock"), { force: true });
      downloads.length = 0;
      const { stdout, stderr, exitCode } = await runInstall(project, join(root, `cache-${attempt}`), {
        GITHUB_API_URL: `http://localhost:${server.port}`,
      });
      expect(normalizeBunSnapshot(stderr)).toMatchInlineSnapshot(`
        "Resolving dependencies
        Resolved, downloaded and extracted [16]
        Saved lockfile"
      `);
      expectInstalled(stdout, resolutions);
      // the second occurrence of a spec joins the first one's download
      expect(downloads.sort()).toEqual(letters);
      expect(await installedVersions(project, letters.map(nameOf))).toEqual(markers(letters));
      expect(await lockedPackages(project)).toEqual(locked);
      expect(exitCode).toBe(0);
    }
  },
  timeout,
);

// The URL parser returns the committish of a GitHub dependency percent-decoded. A committish that was written with an
// escape was then dropped from the request: `#feat%2Fx` requested `/tarball/` (the default branch). Now it's sent as
// written, and GitHub decodes it.
test.concurrent("requests a github: dependency as written when its committish has a percent-escape", async () => {
  using dir = tempDir("github-dep-escapes", {});
  const root = String(dir);

  // letter -> [what package.json has for `@scope/pkg-<letter>`, the path bun must request]
  const cases: Record<string, [spec: string, path: string]> = {
    a: ["github:scope/pkg-a#feat%2Fx", "/repos/scope/pkg-a/tarball/feat%2Fx"],
    b: ["scope/pkg-b#feat%2Fx", "/repos/scope/pkg-b/tarball/feat%2Fx"],
    c: ["https://github.com/scope/pkg-c#feat%2Fx", "/repos/scope/pkg-c/tarball/feat%2Fx"],
    d: ["git+https://github.com/scope/pkg-d.git#feat%2Fx", "/repos/scope/pkg-d/tarball/feat%2Fx"],
    // the decoded `100%` is also a prefix of `100%25`, and `/tarball/100%` is not a valid path
    e: ["github:scope/pkg-e#100%25", "/repos/scope/pkg-e/tarball/100%25"],
    // the decoded committish is also the text in front of the `#`, written with no escape
    f: ["github:scope/pkg-f#scope%2Fpkg-f", "/repos/scope/pkg-f/tarball/scope%2Fpkg-f"],
  };
  const letters = Object.keys(cases);
  const tarballs = await packageTarballs(letters, {}, l => `scope-pkg-${l}-0000000`);

  const requests: string[] = [];
  await using server = Bun.serve({
    port: 0,
    fetch(req) {
      const { pathname } = new URL(req.url);
      requests.push(pathname);
      const match = /^\/repos\/scope\/pkg-([a-z])\/tarball\//.exec(pathname);
      const tarball = match && tarballs.get(match[1]);
      return tarball ? new Response(tarball) : new Response("not found", { status: 404 });
    },
  });

  const project = writeProject(root, Object.fromEntries(letters.map(l => [nameOf(l), cases[l][0]])));
  const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {
    GITHUB_API_URL: `http://localhost:${server.port}`,
  });
  expect(requests.sort()).toEqual(letters.map(l => cases[l][1]).sort());
  expect(normalizeBunSnapshot(stderr)).toMatchInlineSnapshot(`
    "Resolving dependencies
    Resolved, downloaded and extracted [12]
    Saved lockfile"
  `);
  expect(await installedVersions(project, letters.map(nameOf))).toEqual(markers(letters));
  expect(exitCode).toBe(0);
});

// If a part of a GitHub dependency couldn't be found in the form that the URL parser returns, it was left empty. An
// empty committish installed the default branch, and an empty owner requested `/repos//<repo>/`. Now such a dependency
// fails to resolve.
test.concurrent("does not request a github: dependency if a part of it can't be found", async () => {
  using dir = tempDir("github-dep-not-found", {});
  const root = String(dir);
  const tarball = await tarballOf("scope-pkg-a-0000000", packageFiles(nameOf("a"), "default-branch"));

  const requests: string[] = [];
  await using server = Bun.serve({
    port: 0,
    fetch(req) {
      requests.push(new URL(req.url).pathname);
      return new Response(tarball);
    },
  });

  const specs = {
    // the URL parser removes a tab and a line break
    a: "github:scope/pkg-a#fe\tat",
    // `feat` in front of the `#` is not the committish
    b: "github:scope/feat-b#fe\tat",
    c: "github:scope/pkg-c#main HTTP/1.1\r\nx: y",
    // no owner or repository on GitHub needs an escape
    d: "github:sc%6Fpe/pkg-d#main",
    e: "github:scope/pkg%2De#main",
  };
  const names = Object.keys(specs).map(nameOf);
  const project = writeProject(root, Object.fromEntries(Object.entries(specs).map(([l, spec]) => [nameOf(l), spec])));
  const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {
    GITHUB_API_URL: `http://localhost:${server.port}`,
  });
  expect({ requests, installed: await installedVersions(project, names) }).toEqual({
    requests: [],
    installed: Object.fromEntries(names.map(name => [name, null])),
  });
  expect(diagnostics(stderr)).toEqual(names.map(name => `error: ${name}@ failed to resolve`));
  expect(exitCode).toBe(1);
});

// Each ref of a GitHub repository is a separate tarball download, and each extracted tarball became a new package. Refs
// that point to the same commit produced packages with the same name and resolution, which bun.lock stores as one
// package. The isolated linker linked all of them into the same store directory at once and failed at random with
// `EEXIST: File exists: failed to link package`.
//
// The fixture serves `testowner/testrepo` (gh-dep) and `testowner/leaf` (gh-leaf, a dependency of gh-dep). Every branch
// and tag of a repository returns the tarball of the commit in `heads`, so they all resolve to that commit. Bun reads
// the commit from the name of the tarball's root directory.
async function serveGithub() {
  const tarballs = {
    testrepo: {
      aaaaaaa: await tarballOf("testowner-testrepo-aaaaaaa", {
        ...packageFiles("gh-dep", "gh-dep", { "gh-leaf": "github:testowner/leaf#main" }),
        // more files to link widen the window in which the store entries collide
        ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`file-${i}.js`, indexJs(`file-${i}`)])),
      }),
    },
    leaf: {
      bbbbbbb: await tarballOf("testowner-leaf-bbbbbbb", packageFiles("gh-leaf", "gh-leaf")),
      ccccccc: await tarballOf("testowner-leaf-ccccccc", packageFiles("gh-leaf", "gh-leaf-moved")),
    },
  } as Record<string, Record<string, Uint8Array>>;
  const heads: Record<string, string> = { testrepo: "aaaaaaa", leaf: "bbbbbbb" };
  // `<repo>#<ref>` of every tarball request
  const downloads: string[] = [];
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      const match = /^\/repos\/testowner\/(testrepo|leaf)\/tarball\/(\w+)$/.exec(new URL(req.url).pathname);
      if (!match) return new Response("not found", { status: 404 });
      const [, repo, ref] = match;
      downloads.push(`${repo}#${ref}`);
      return new Response(tarballs[repo][ref] ?? tarballs[repo][heads[repo]]);
    },
  });
  const leafRow = (commit: string) => [
    `gh-leaf@github:testowner/leaf#${commit}`,
    {},
    `testowner-leaf-${commit}`,
    integrityOf(tarballs.leaf[commit]),
  ];
  return {
    heads,
    downloads,
    env: { GITHUB_API_URL: `http://localhost:${server.port}` },
    // the bun.lock rows of the packages
    ghDep: [
      "gh-dep@github:testowner/testrepo#aaaaaaa",
      { dependencies: { "gh-leaf": "github:testowner/leaf#main" } },
      "testowner-testrepo-aaaaaaa",
      integrityOf(tarballs.testrepo.aaaaaaa),
    ],
    ghLeaf: leafRow("bbbbbbb"),
    ghLeafMoved: leafRow("ccccccc"),
    [Symbol.asyncDispose]: () => server.stop(true),
  };
}

const ghDepStoreEntry = "gh-dep@github+testowner+testrepo+aaaaaaa";
const ghLeafStoreEntry = "gh-leaf@github+testowner+leaf+bbbbbbb";
// where the isolated linker puts gh-leaf for gh-dep, relative to node_modules
const ghLeafOfGhDep = join(".bun", ghDepStoreEntry, "node_modules", "gh-leaf");

// Checks what the isolated linker should leave in node_modules: one store entry for gh-dep, with gh-leaf linked next to
// it, and every alias linked to that entry.
function expectOneStoreEntry(project: string, aliases: string[]) {
  const modules = join(project, "node_modules");
  expect({
    store: readdirSync(join(modules, ".bun")).sort(),
    links: Object.fromEntries([...aliases, ghLeafOfGhDep].map(link => [link, readlinkSync(join(modules, link))])),
  }).toEqual({
    store: [ghDepStoreEntry, ghLeafStoreEntry, "node_modules"],
    links: {
      ...Object.fromEntries(aliases.map(alias => [alias, join(".bun", ghDepStoreEntry, "node_modules", "gh-dep")])),
      [ghLeafOfGhDep]: join("..", "..", ghLeafStoreEntry, "node_modules", "gh-leaf"),
    },
  });
}

// Skipped on Windows. The three extractions all end up in one cache folder, and on Windows an extraction that finds the
// folder taken moves it away (`move_to_cache_directory` in extract_tarball.rs) while another one is still reading its
// package.json. Occasionally that one creates a package with no name and no dependencies.
for (const linker of ["isolated", "hoisted"] as const) {
  test.concurrent.skipIf(isWindows)(
    `${linker} linker installs github: refs that point to one commit as one package`,
    async () => {
      using dir = tempDir(`github-one-commit-${linker}`, {});
      const root = String(dir);
      await using github = await serveGithub();
      const project = writeProject(root, {
        a: "github:testowner/testrepo#main",
        b: "github:testowner/testrepo#v1",
        c: "github:testowner/testrepo#other",
      });
      // the hoisted linker puts gh-leaf in the root node_modules
      const leaf = linker === "isolated" ? ghLeafOfGhDep : "gh-leaf";

      // The collision depends on thread pool scheduling, so two attempts with a fresh cache make the failure reliable
      // without the fix.
      for (let attempt = 0; attempt < 2; attempt++) {
        rmSync(join(project, "node_modules"), { recursive: true, force: true });
        rmSync(join(project, "bun.lock"), { force: true });
        github.downloads.length = 0;
        const { stdout, stderr, exitCode } = await runInstall(
          project,
          join(root, `cache-${attempt}`),
          github.env,
          `--linker=${linker}`,
        );
        expect(normalizeBunSnapshot(stderr)).toMatchInlineSnapshot(`
          "Resolving dependencies
          Resolved, downloaded and extracted [8]
          Saved lockfile"
        `);
        // the two packages are gh-dep and gh-leaf
        expect(installOutput(stdout)).toEqual([
          expect.stringContaining("bun install v"),
          "",
          "+ a@github:testowner/testrepo#aaaaaaa",
          "+ b@github:testowner/testrepo#aaaaaaa",
          "+ c@github:testowner/testrepo#aaaaaaa",
          "",
          "2 packages installed",
        ]);
        expect(github.downloads.sort()).toEqual(["leaf#main", "testrepo#main", "testrepo#other", "testrepo#v1"]);
        if (linker === "isolated") expectOneStoreEntry(project, ["a", "b", "c"]);
        expect(await installedVersions(project, ["a", "b", "c", leaf])).toEqual({
          a: "gh-dep",
          b: "gh-dep",
          c: "gh-dep",
          [leaf]: "gh-leaf",
        });
        expect(await lockedPackages(project)).toEqual({
          a: github.ghDep,
          b: github.ghDep,
          c: github.ghDep,
          "gh-leaf": github.ghLeaf,
        });
        expect(exitCode).toBe(0);
      }
    },
    timeout,
  );
}

// The same for a repository whose package.json has no name, or that has no package.json. The package is named after the
// repository, for every ref.
test.concurrent.skipIf(isWindows).each([
  ["a package.json without a name", { "package.json": JSON.stringify({ version: "1.0.0" }) }],
  ["no package.json", {}],
])(
  "isolated linker installs github: refs that point to one commit of a repository with %s as one package",
  async (_, manifest) => {
    using dir = tempDir("github-one-commit-nameless", {});
    const root = String(dir);
    const tarball = await tarballOf("testowner-nameless-ddddddd", { ...manifest, "index.js": indexJs("nameless") });
    await using server = Bun.serve({ port: 0, fetch: () => new Response(tarball) });
    const project = writeProject(root, { a: "github:testowner/nameless#main", b: "github:testowner/nameless#v1" });
    const row = ["nameless@github:testowner/nameless#ddddddd", {}, "testowner-nameless-ddddddd", integrityOf(tarball)];

    const { stdout, stderr, exitCode } = await runInstall(
      project,
      join(root, "cache"),
      { GITHUB_API_URL: `http://localhost:${server.port}` },
      "--linker=isolated",
    );
    expect(diagnostics(stderr)).toEqual([]);
    expect(installOutput(stdout)).toEqual([
      expect.stringContaining("bun install v"),
      "",
      "+ a@github:testowner/nameless#ddddddd",
      "+ b@github:testowner/nameless#ddddddd",
      "",
      "1 package installed",
    ]);
    expect(await installedVersions(project, ["a", "b"])).toEqual({ a: "nameless", b: "nameless" });
    expect(await lockedPackages(project)).toEqual({ a: row, b: row });
    expect(exitCode).toBe(0);
  },
);

// The same collision with a lockfile: the locked package and the package for a new ref to the same commit were two
// packages.
test.concurrent(
  "isolated linker reuses a locked github: package for a new ref to the same commit",
  async () => {
    using dir = tempDir("github-one-commit-locked", {});
    const root = String(dir);
    await using github = await serveGithub();

    const project = writeProject(root, { a: "github:testowner/testrepo#main" });
    {
      const { stderr, exitCode } = await runInstall(project, join(root, "cache-warm"), github.env, "--linker=isolated");
      expect(stderr).toContain("Saved lockfile");
      expect(await lockedPackages(project)).toEqual({ a: github.ghDep, "gh-leaf": github.ghLeaf });
      expect(exitCode).toBe(0);
    }

    // Simulate a fresh machine that adds a second ref: keep bun.lock, delete node_modules and the cache. gh-leaf's
    // branch has moved in the meantime, and bun.lock pins its old commit.
    writeProject(root, { a: "github:testowner/testrepo#main", b: "github:testowner/testrepo#v1" });
    rmSync(join(project, "node_modules"), { recursive: true });
    github.heads.leaf = "ccccccc";
    github.downloads.length = 0;
    const { stdout, stderr, exitCode } = await runInstall(
      project,
      join(root, "cache-cold"),
      github.env,
      "--linker=isolated",
    );
    expect(normalizeBunSnapshot(stderr)).toMatchInlineSnapshot(`
      "Resolving dependencies
      Resolved, downloaded and extracted [2]
      Saved lockfile"
    `);
    expect(installOutput(stdout)).toEqual([
      expect.stringContaining("bun install v"),
      "",
      "+ a@github:testowner/testrepo#aaaaaaa",
      "+ b@github:testowner/testrepo#aaaaaaa",
      "",
      "2 packages installed",
    ]);
    // the tarball of the new ref fills the cache entry of the locked commit,
    // and gh-leaf installs from the commit that bun.lock pins
    expect(github.downloads.sort()).toEqual(["leaf#bbbbbbb", "testrepo#v1"]);
    expectOneStoreEntry(project, ["a", "b"]);
    expect(await installedVersions(project, [ghLeafOfGhDep])).toEqual({ [ghLeafOfGhDep]: "gh-leaf" });
    expect(await lockedPackages(project)).toEqual({ a: github.ghDep, b: github.ghDep, "gh-leaf": github.ghLeaf });
    expect(exitCode).toBe(0);
  },
  timeout,
);

// `bun update` fetches the git and `github:` dependencies of the project again.
// The dependencies of such a package resolve again too, also when its own
// commit did not move, so a nested branch ref follows its branch.
for (const parent of ["github:", "git+"] as const) {
  test.concurrent(
    `bun update moves a nested github: ref when the commit of its ${parent} parent hasn't moved`,
    async () => {
      using dir = tempDir("git-update-nested", {});
      const root = String(dir);
      await using github = await serveGithub();
      let spec = "github:testowner/testrepo#main";
      let parentRow = github.ghDep;
      if (parent === "git+") {
        const dependencies = { "gh-leaf": "github:testowner/leaf#main" };
        const bare = await makeSharedRepo(root, [{ name: "git-dep", branch: "main", dependencies }], "parent.git");
        // `bun update` fetches HEAD into the cached clone
        await git(bare, "symbolic-ref", "HEAD", "refs/heads/main");
        const repoUrl = `git+${pathToFileURL(bare)}`;
        const sha = branchCommits(bare).main;
        spec = `${repoUrl}#main`;
        parentRow = [`git-dep@${repoUrl}#${sha}`, { dependencies }, sha];
      }
      const project = writeProject(root, { a: spec });
      {
        const { stderr, exitCode } = await runInstall(project, join(root, "cache"), github.env);
        expect(stderr).toContain("Saved lockfile");
        expect(await lockedPackages(project)).toEqual({ a: parentRow, "gh-leaf": github.ghLeaf });
        expect(exitCode).toBe(0);
      }

      github.heads.leaf = "ccccccc";
      const { stderr, exitCode } = await runBun(project, join(root, "cache"), github.env, "update");
      expect(stderr).toContain("Saved lockfile");
      expect(await installedVersionOf(project, "gh-leaf")).toBe("gh-leaf-moved");
      expect(await lockedPackages(project)).toEqual({ a: parentRow, "gh-leaf": github.ghLeafMoved });
      expect(exitCode).toBe(0);
    },
    timeout,
  );
}

// The same with `git+`. The checkout task is keyed by the resolved commit, so two refs to one commit share one task and
// one package.
test.concurrent(
  "isolated linker reuses a locked git package for a new ref on its commit",
  async () => {
    using dir = tempDir("git-one-commit-locked", {});
    const root = String(dir);
    const bare = await makeSharedRepo(root, [{ name: "git-dep", branch: "main" }], "one-commit.git");
    await git(bare, "branch", "v1", "main");
    const repoUrl = `git+${pathToFileURL(bare)}`;
    const sha = branchCommits(bare).main;
    const gitDep = [`git-dep@${repoUrl}#${sha}`, {}, sha];

    const project = writeProject(root, { a: `${repoUrl}#main` });
    {
      const { stderr, exitCode } = await runInstall(project, join(root, "cache-warm"), {}, "--linker=isolated");
      expect(stderr).toContain("Saved lockfile");
      expect(await lockedPackages(project)).toEqual({ a: gitDep });
      expect(exitCode).toBe(0);
    }

    writeProject(root, { a: `${repoUrl}#main`, b: `${repoUrl}#v1` });
    rmSync(join(project, "node_modules"), { recursive: true });
    const { stdout, stderr, exitCode } = await runInstall(project, join(root, "cache-cold"), {}, "--linker=isolated");
    expect(normalizeBunSnapshot(stderr)).toMatchInlineSnapshot(`
      "Resolving dependencies
      Resolved, downloaded and extracted [2]
      Saved lockfile"
    `);
    expect(installOutput(stdout)).toEqual([
      expect.stringContaining("bun install v"),
      "",
      `+ a@${repoUrl}#${sha}`,
      `+ b@${repoUrl}#${sha}`,
      "",
      "1 package installed",
    ]);
    expect(await installedVersions(project, ["a", "b"])).toEqual({ a: "main", b: "main" });
    expect(await lockedPackages(project)).toEqual({ a: gitDep, b: gitDep });
    expect(exitCode).toBe(0);
  },
  timeout,
);

// The tarball-URL twin. A dependency has no package name before its first
// extract, so the lookup before the download misses the package that bun.lock
// holds for the URL, and the extract made a second one. A dependency on the URL
// that was enqueued after that download had finished bound to the second one.
test.concurrent(
  "isolated linker reuses a locked tarball-URL package for a dependency that is enqueued after its download",
  async () => {
    using dir = tempDir("tarball-one-url-locked", {});
    const root = String(dir);

    // the tarballs embed the server's URL, so they are built once it listens
    let tarballs: Record<string, Uint8Array>;
    await using server = Bun.serve({
      port: 0,
      fetch(req) {
        const tarball = tarballs[new URL(req.url).pathname];
        return tarball ? new Response(tarball) : new Response("not found", { status: 404 });
      },
    });
    const urlOf = (name: string) => `http://localhost:${server.port}/${name}.tgz`;
    tarballs = {
      "/tb-dep.tgz": await tarballOf("package", packageFiles("tb-dep", "tb-dep")),
      // q-dep -> r-dep -> tb-dep. Bun reads r-dep's package.json two downloads after it started downloading tb-dep for
      // `b`.
      "/q-dep.tgz": await tarballOf("package", packageFiles("q-dep", "q-dep", { "r-dep": urlOf("r-dep") })),
      "/r-dep.tgz": await tarballOf("package", packageFiles("r-dep", "r-dep", { c: urlOf("tb-dep") })),
    };
    const row = (name: string, dependencies?: Record<string, string>) => [
      `${name}@${urlOf(name)}`,
      dependencies ? { dependencies } : {},
      integrityOf(tarballs[`/${name}.tgz`]),
    ];

    const project = writeProject(root, { a: urlOf("tb-dep") });
    {
      const { stderr, exitCode } = await runInstall(project, join(root, "cache-warm"), {}, "--linker=isolated");
      expect(stderr).toContain("Saved lockfile");
      expect(await lockedPackages(project)).toEqual({ a: row("tb-dep") });
      expect(exitCode).toBe(0);
    }

    writeProject(root, { a: urlOf("tb-dep"), b: urlOf("tb-dep"), q: urlOf("q-dep") });
    rmSync(join(project, "node_modules"), { recursive: true });
    const { stdout, stderr, exitCode } = await runInstall(project, join(root, "cache-cold"), {}, "--linker=isolated");
    // Only q-dep and r-dep. `b` and `c` find the locked tb-dep by its URL, and the linker downloads it.
    expect(normalizeBunSnapshot(stderr)).toMatchInlineSnapshot(`
      "Resolving dependencies
      Resolved, downloaded and extracted [4]
      Saved lockfile"
    `);
    // tb-dep, q-dep and r-dep
    expect(installOutput(stdout)).toEqual([
      expect.stringContaining("bun install v"),
      "",
      `+ a@${urlOf("tb-dep")}`,
      `+ b@${urlOf("tb-dep")}`,
      `+ q@${urlOf("q-dep")}`,
      "",
      "3 packages installed",
    ]);
    expect(await installedVersions(project, ["a", "b", "q"])).toEqual({ a: "tb-dep", b: "tb-dep", q: "q-dep" });
    expect(await lockedPackages(project)).toEqual({
      a: row("tb-dep"),
      b: row("tb-dep"),
      c: row("tb-dep"),
      q: row("q-dep", { "r-dep": urlOf("r-dep") }),
      "r-dep": row("r-dep", { c: urlOf("tb-dep") }),
    });
    expect(exitCode).toBe(0);
  },
  timeout,
);

// issue #35420 bug 2: installing from a complete lockfile with a cold cache
// only checked out the single dependency stored on the shared clone task; the
// other branches of the same repo were silently skipped with exit code 0.
test.concurrent(
  "installs every git dependency from a lockfile on a cold cache when deps share one repo",
  async () => {
    using dir = tempDir("git-dep-lockfile", {});
    const root = String(dir);
    const project = writeProject(root, {
      [nameOf("m")]: `${sharedRepoUrl}#pkg-m`,
      [nameOf("n")]: `${sharedRepoUrl}#pkg-n`,
    });
    const { resolutions, locked } = expectedGitPackages(sharedRepoUrl, sharedCommits, ["m", "n"]);

    // fresh install to produce a complete lockfile
    {
      const { stdout, stderr, exitCode } = await runInstall(project, join(root, "cache-warm"), {});
      expect(normalizeBunSnapshot(stderr)).toMatchInlineSnapshot(`
        "Resolving dependencies
        Resolved, downloaded and extracted [3]
        Saved lockfile"
      `);
      expectInstalled(stdout, resolutions);
      expect(await installedVersions(project, [nameOf("m"), nameOf("n")])).toEqual(markers(["m", "n"]));
      expect(await lockedPackages(project)).toEqual(locked);
      expect(exitCode).toBe(0);
    }

    // simulate a fresh machine: keep bun.lock, drop node_modules + cache
    rmSync(join(project, "node_modules"), { recursive: true });
    const { stdout, stderr, exitCode } = await runInstall(project, join(root, "cache-cold"), {}, "--frozen-lockfile");
    expect(stderr).toBe("");
    expectInstalled(stdout, resolutions);
    expect(await installedVersions(project, [nameOf("m"), nameOf("n")])).toEqual(markers(["m", "n"]));
    expect(await lockedPackages(project)).toEqual(locked);
    expect(exitCode).toBe(0);
  },
  timeout,
);

// With the isolated linker, a cold-cache frozen install re-enqueued each
// dependency after the shared clone completed; the checkout id was derived
// from the branch committish's current tip instead of the lockfile's pinned
// SHA, so a branch that moved after the lockfile was written installed the
// wrong commit and stranded the install context. The hoisted linker had the
// same mismatch in its clone-completion waiter loop.
for (const linker of ["hoisted", "isolated"] as const) {
  test.concurrent(
    `${linker} linker installs the locked commit from a cold cache after the branch moves`,
    async () => {
      using dir = tempDir(`git-dep-${linker}-moved`, {});
      const root = String(dir);

      // this test moves a branch, so it gets a repo of its own
      await using server = serveStatic(root);
      const repoUrl = `git+http://localhost:${server.port}/shared-repo.git`;
      const bare = await makeSharedRepo(root, [
        { name: nameOf("m"), branch: "pkg-m" },
        { name: nameOf("n"), branch: "pkg-n" },
      ]);
      const lockedCommits = branchCommits(bare);
      const { resolutions, locked } = expectedGitPackages(repoUrl, lockedCommits, ["m", "n"]);

      const project = writeProject(root, {
        [nameOf("m")]: `${repoUrl}#pkg-m`,
        [nameOf("n")]: `${repoUrl}#pkg-n`,
      });

      // fresh install to produce a complete lockfile
      {
        const { stdout, stderr, exitCode } = await runInstall(
          project,
          join(root, "cache-warm"),
          {},
          `--linker=${linker}`,
        );
        expect(normalizeBunSnapshot(stderr)).toMatchInlineSnapshot(`
          "Resolving dependencies
          Resolved, downloaded and extracted [3]
          Saved lockfile"
        `);
        expectInstalled(stdout, resolutions);
        expect(await installedVersions(project, [nameOf("m"), nameOf("n")])).toEqual(markers(["m", "n"]));
        expect(await lockedPackages(project)).toEqual(locked);
        expect(exitCode).toBe(0);
      }

      // move pkg-m past the locked commit
      await moveBranch(bare, "pkg-m", "pkg-m-v2");
      const movedCommits = branchCommits(bare);
      expect(movedCommits["pkg-m"]).not.toBe(lockedCommits["pkg-m"]);
      expect(movedCommits["pkg-n"]).toBe(lockedCommits["pkg-n"]);

      // cold cache from the lockfile: must install the locked commit, not the tip
      rmSync(join(project, "node_modules"), { recursive: true });
      const { stdout, stderr, exitCode } = await runInstall(
        project,
        join(root, "cache-cold"),
        {},
        "--frozen-lockfile",
        `--linker=${linker}`,
      );
      expect(stderr).toBe("");
      expectInstalled(stdout, resolutions);
      expect(await installedVersions(project, [nameOf("m"), nameOf("n")])).toEqual(markers(["m", "n"]));
      expect(await lockedPackages(project)).toEqual(locked);
      expect(exitCode).toBe(0);
    },
    timeout,
  );
}

// Serves a registry that has version 1.0.0 of each package. `packages` maps a name to the rest of its package.json. The
// marker that its index.js exports is `<name>-from-registry`.
async function serveRegistry(packages: Record<string, object>) {
  const tarballs = new Map<string, Uint8Array>();
  for (const [name, fields] of Object.entries(packages)) {
    const files = {
      "package.json": JSON.stringify({ name, version: "1.0.0", ...fields }),
      "index.js": indexJs(`${name}-from-registry`),
    };
    tarballs.set(name, await tarballOf("package", files));
  }
  return Bun.serve({
    port: 0,
    fetch(req) {
      const { origin, pathname } = new URL(req.url);
      const name = pathname.slice(1).replace(/\.tgz$/, "");
      const tarball = tarballs.get(name);
      if (!tarball) return new Response("not found", { status: 404 });
      if (pathname.endsWith(".tgz")) return new Response(tarball);
      const dist = { tarball: `${origin}/${name}.tgz`, integrity: integrityOf(tarball) };
      return Response.json({
        name,
        "dist-tags": { latest: "1.0.0" },
        versions: { "1.0.0": { name, version: "1.0.0", ...packages[name], dist } },
      });
    },
  });
}

// bun.lock's `packages` section as key -> `<name>@<resolution>`.
async function lockedResolutions(project: string): Promise<Record<string, unknown>> {
  return Object.fromEntries(
    Object.entries(await lockedPackages(project)).map(([key, [resolution]]) => [key, resolution]),
  );
}

// Returns where the isolated linker installed the `name` that `dir` resolves. That's the store entry, whose
// node_modules has the package and its dependencies.
function storeEntryOf(dir: string, name: string) {
  return dirname(dirname(realpathSync(join(dir, "node_modules", name))));
}

// Writes `<root>/project`, a workspace root with no dependencies of its own, and its only workspace, `packages/m`. A
// new project with workspaces gets the isolated linker.
function writeWorkspace(root: string, dependencies: Record<string, string>) {
  const project = join(root, "project");
  const member = join(project, "packages", "m");
  mkdirSync(member, { recursive: true });
  writeFileSync(join(project, "package.json"), JSON.stringify({ name: "project", workspaces: ["packages/*"] }));
  writeFileSync(join(member, "package.json"), JSON.stringify({ name: "m", version: "1.0.0", dependencies }));
  return { project, member };
}

// The isolated linker installs a package once for all the dependencies on it
// and keeps one of them with it: the first that its depth-first, name-ordered
// walk reaches. In the tests below that is, for the git package `b` of the
// workspace member `m`, the peer dependency `b: "*"` of `a`, which is walked
// first. It is not a git dependency. Once the repository was cloned, the install took
// the checkout to start from that dependency: it started none and never exited.
for (const peer of ["required", "optional"] as const) {
  test.concurrent(
    `installs a workspace's git dependency that is the ${peer} peer of an earlier package from a cold cache`,
    async () => {
      using dir = tempDir(`git-dep-${peer}-peer`, {});
      const root = String(dir);
      const bare = await makeSharedRepo(root, [{ name: "b", branch: "main" }], "b.git");
      const repoUrl = `git+${pathToFileURL(bare)}`;
      await using registry = await serveRegistry(
        peer === "required"
          ? { a: { peerDependencies: { b: "*" } }, b: {} }
          : { a: { peerDependencies: { b: "*" }, peerDependenciesMeta: { b: { optional: true } } } },
      );
      const env = { BUN_CONFIG_REGISTRY: registry.url.href };
      const { project, member } = writeWorkspace(root, { a: "1.0.0", b: `${repoUrl}#main` });
      const locked = {
        a: "a@1.0.0",
        b: `b@${repoUrl}#${branchCommits(bare).main}`,
        m: "m@workspace:packages/m",
      };
      // What `m` resolves, and the `b` that `a` resolves, which should be the git one.
      const installed = async () => ({
        ...(await installedVersions(member, ["a", "b"])),
        "a > b": await installedVersionOf(storeEntryOf(member, "a"), "b"),
      });
      const expected = { a: "a-from-registry", b: "main", "a > b": "main" };
      const output = [expect.stringContaining("bun install v"), "", "2 packages installed"];

      // fresh install to produce a complete lockfile
      {
        const { stdout, stderr, exitCode } = await runInstall(project, join(root, "cache-warm"), env);
        expect(stderr).toContain("Saved lockfile");
        expect(installOutput(stdout)).toEqual(output);
        expect(await installed()).toEqual(expected);
        expect(await lockedResolutions(project)).toEqual(locked);
        expect(exitCode).toBe(0);
      }

      // Simulate a fresh machine: keep bun.lock, delete node_modules and the cache.
      rmSync(join(project, "node_modules"), { recursive: true });
      rmSync(join(member, "node_modules"), { recursive: true });
      const { stdout, stderr, exitCode } = await runInstall(
        project,
        join(root, "cache-cold"),
        env,
        "--frozen-lockfile",
      );
      expect(stderr).toBe("");
      expect(installOutput(stdout)).toEqual(output);
      expect(await installed()).toEqual(expected);
      expect(exitCode).toBe(0);
    },
  );
}

// One clone serves every package of a repository. Three packages wait for it here, and the one that's installed through
// a's peer dependency is neither the first nor the last.
test.concurrent(
  "checks out every package of a repository when one of them is installed through a peer dependency",
  async () => {
    using dir = tempDir("git-dep-peer-shared-repo", {});
    const root = String(dir);
    const names = ["aa", "b", "c"];
    const bare = await makeSharedRepo(
      root,
      names.map(name => ({ name, branch: name })),
    );
    const repoUrl = `git+${pathToFileURL(bare)}`;
    const commits = branchCommits(bare);
    await using registry = await serveRegistry({ a: { peerDependencies: { b: "*" } }, b: {} });
    const env = { BUN_CONFIG_REGISTRY: registry.url.href };
    const { project, member } = writeWorkspace(root, {
      a: "1.0.0",
      ...Object.fromEntries(names.map(name => [name, `${repoUrl}#${name}`])),
    });
    const locked = {
      a: "a@1.0.0",
      ...Object.fromEntries(names.map(name => [name, `${name}@${repoUrl}#${commits[name]}`])),
      m: "m@workspace:packages/m",
    };
    const installed = async () => ({
      ...(await installedVersions(member, ["a", ...names])),
      "a > b": await installedVersionOf(storeEntryOf(member, "a"), "b"),
    });
    const expected = { a: "a-from-registry", aa: "aa", b: "b", c: "c", "a > b": "b" };
    const output = [expect.stringContaining("bun install v"), "", "4 packages installed"];

    // fresh install to produce a complete lockfile
    {
      const { stdout, stderr, exitCode } = await runInstall(project, join(root, "cache-warm"), env);
      expect(stderr).toContain("Saved lockfile");
      expect(installOutput(stdout)).toEqual(output);
      expect(await installed()).toEqual(expected);
      expect(await lockedResolutions(project)).toEqual(locked);
      expect(exitCode).toBe(0);
    }

    // Simulate a fresh machine: keep bun.lock, delete node_modules and the cache.
    rmSync(join(project, "node_modules"), { recursive: true });
    rmSync(join(member, "node_modules"), { recursive: true });
    const { stdout, stderr, exitCode } = await runInstall(project, join(root, "cache-cold"), env, "--frozen-lockfile");
    expect(stderr).toBe("");
    expect(installOutput(stdout)).toEqual(output);
    expect(await installed()).toEqual(expected);
    expect(exitCode).toBe(0);
  },
);

// The repository is gone by the time the cold install clones it. The failed clone fails every package that's waiting
// for it. The one that's installed through a's peer dependency used to be left waiting, and the install never exited.
test.concurrent(
  "fails every package of a repository that can't be cloned when one of them is installed through a peer dependency",
  async () => {
    using dir = tempDir("git-dep-peer-clone-fails", {});
    const root = String(dir);
    const names = ["b", "c"];
    const bare = await makeSharedRepo(
      root,
      names.map(name => ({ name, branch: name })),
    );
    const repoUrl = `git+${pathToFileURL(bare)}`;
    await using registry = await serveRegistry({ a: { peerDependencies: { b: "*" } }, b: {} });
    const env = { BUN_CONFIG_REGISTRY: registry.url.href };
    const { project, member } = writeWorkspace(root, {
      a: "1.0.0",
      ...Object.fromEntries(names.map(name => [name, `${repoUrl}#${name}`])),
    });

    // fresh install to produce a complete lockfile
    {
      const { stderr, exitCode } = await runInstall(project, join(root, "cache-warm"), env);
      expect(stderr).toContain("Saved lockfile");
      expect(await installedVersions(member, ["a", ...names])).toEqual({ a: "a-from-registry", b: "b", c: "c" });
      expect(exitCode).toBe(0);
    }

    // a fresh machine that cannot reach the repository
    rmSync(join(project, "node_modules"), { recursive: true });
    rmSync(join(member, "node_modules"), { recursive: true });
    renameSync(bare, `${bare}.gone`);
    const { stdout, stderr, exitCode } = await runInstall(project, join(root, "cache-cold"), env, "--frozen-lockfile");
    const failed = "error: failed to download ";
    expect(
      stderr
        .split(/\r?\n/)
        .filter(line => line.startsWith(failed))
        .map(line => line.slice(failed.length, line.indexOf("@"))),
    ).toEqual(names);
    expect(stdout).toContain("Failed to install 2 packages");
    expect(exitCode).toBe(1);
  },
);

// `overrides` puts a git commit in place of a's registry dependency `b`. When
// the clone ended, the install sent that dependency through the resolver, which
// found the package of the pinned commit already loaded and started no checkout.
test.concurrent(
  "isolated linker installs a git package that an override puts in place of a registry dependency, from a cold cache",
  async () => {
    using dir = tempDir("git-dep-override", {});
    const root = String(dir);
    const bare = await makeSharedRepo(root, [{ name: "b", branch: "main" }], "b.git");
    const repoUrl = `git+${pathToFileURL(bare)}`;
    const sha = branchCommits(bare).main;
    await using registry = await serveRegistry({ a: { dependencies: { b: "^1.0.0" } } });
    const env = { BUN_CONFIG_REGISTRY: registry.url.href };
    const project = join(root, "project");
    mkdirSync(project);
    writeFileSync(
      join(project, "package.json"),
      JSON.stringify({
        name: "project",
        version: "1.0.0",
        dependencies: { a: "1.0.0" },
        overrides: { b: `${repoUrl}#${sha}` },
      }),
    );
    const installed = async () => ({
      a: await installedVersionOf(project, "a"),
      "a > b": await installedVersionOf(storeEntryOf(project, "a"), "b"),
    });
    const expected = { a: "a-from-registry", "a > b": "main" };
    const output = [expect.stringContaining("bun install v"), "", "+ a@1.0.0", "", "2 packages installed"];

    // fresh install to produce a complete lockfile
    {
      const { stdout, stderr, exitCode } = await runInstall(
        project,
        join(root, "cache-warm"),
        env,
        "--linker=isolated",
      );
      expect(stderr).toContain("Saved lockfile");
      expect(installOutput(stdout)).toEqual(output);
      expect(await installed()).toEqual(expected);
      expect(await lockedResolutions(project)).toEqual({ a: "a@1.0.0", b: `b@${repoUrl}#${sha}` });
      expect(exitCode).toBe(0);
    }

    // Simulate a fresh machine: keep bun.lock, delete node_modules and the cache.
    rmSync(join(project, "node_modules"), { recursive: true });
    const { stdout, stderr, exitCode } = await runInstall(
      project,
      join(root, "cache-cold"),
      env,
      "--frozen-lockfile",
      "--linker=isolated",
    );
    expect(stderr).toBe("");
    expect(installOutput(stdout)).toEqual(output);
    expect(await installed()).toEqual(expected);
    expect(exitCode).toBe(0);
  },
);

// bun.lock can spell a repository's URL differently than the dependency does. For example, an scp-style URL is read
// back from it with `ssh://` in front. Here the locked URL has a `.` segment. The install clones and checks out what's
// in bun.lock. It used to switch to the dependency's URL once the clone finished, so it cloned a second time and left
// the package waiting.
test.concurrent(
  "isolated linker checks out a git package whose URL bun.lock spells differently from the dependency",
  async () => {
    using dir = tempDir("git-dep-url-spelling", {});
    const root = String(dir);
    const name = nameOf("b");
    const repoUrl = `git+${pathToFileURL(sharedBare)}`;
    const lockedUrl = repoUrl.replace(/\/shared-repo\.git$/, "/./shared-repo.git");
    expect(lockedUrl).not.toBe(repoUrl);
    const sha = sharedCommits["pkg-b"];
    const project = writeProject(root, { [name]: `${repoUrl}#pkg-b` });
    writeFileSync(
      join(project, "bun.lock"),
      JSON.stringify({
        lockfileVersion: 1,
        configVersion: 1,
        workspaces: { "": { name: "project", dependencies: { [name]: `${repoUrl}#pkg-b` } } },
        packages: { [name]: [`${name}@${lockedUrl}#${sha}`, {}, sha] },
      }),
    );

    const cache = join(root, "cache");
    const { stdout, stderr, exitCode } = await runInstall(project, cache, {}, "--frozen-lockfile", "--linker=isolated");
    expect(stderr).toBe("");
    expectInstalled(stdout, { [name]: `${lockedUrl}#${sha}` });
    expect(await installedVersions(project, [name])).toEqual(markers(["b"]));
    // one bare clone of the repository
    expect(readdirSync(cache).filter(entry => entry.endsWith(".git"))).toHaveLength(1);
    expect(exitCode).toBe(0);
  },
);

// A patch is applied to a git package right after its checkout if the repository was cloned earlier in the same
// process, which happens here to resolve the new dependency `c`. The package to patch was looked up by the dependency's
// name, which is different for an alias: `panic: Package not found`.
for (const [added, editsPackageJson] of [
  ["`bun install <url>`", false],
  ["an edit of package.json", true],
] as const) {
  test.concurrent(
    `patches a git package under an alias when ${added} adds another package of its repository`,
    async () => {
      using dir = tempDir("git-dep-alias-patch", {
        "project/patches/b.patch": `diff --git a/index.js b/index.js
index 0000000000000000000000000000000000000000..1111111111111111111111111111111111111111 100644
--- a/index.js
+++ b/index.js
@@ -1 +1 @@
-module.exports = "b";
+module.exports = "b-patched";
`,
      });
      const root = String(dir);
      const project = join(root, "project");
      const bare = await makeSharedRepo(
        root,
        ["b", "c"].map(name => ({ name, branch: name })),
      );
      const repoUrl = `git+${pathToFileURL(bare)}`;
      const writePackageJson = (dependencies: Record<string, string>) =>
        writeFileSync(
          join(project, "package.json"),
          JSON.stringify({
            name: "project",
            version: "1.0.0",
            dependencies,
            patchedDependencies: { [`b@${repoUrl}#${branchCommits(bare).b}`]: "patches/b.patch" },
          }),
        );
      writePackageJson({ "b-alias": `${repoUrl}#b` });

      // fresh install to produce a complete lockfile
      {
        const { stderr, exitCode } = await runInstall(project, join(root, "cache-warm"), {});
        expect(stderr).toContain("Saved lockfile");
        expect(await installedVersions(project, ["b-alias"])).toEqual({ "b-alias": "b-patched" });
        expect(exitCode).toBe(0);
      }

      // Simulate a fresh machine: keep bun.lock, delete node_modules and the cache, and add `c`.
      rmSync(join(project, "node_modules"), { recursive: true });
      const args: string[] = [];
      if (editsPackageJson) writePackageJson({ "b-alias": `${repoUrl}#b`, c: `${repoUrl}#c` });
      else args.push(`${repoUrl}#c`);
      const { stderr, exitCode } = await runInstall(project, join(root, "cache-cold"), {}, ...args);
      expect(stderr).toContain("Saved lockfile");
      expect(await installedVersions(project, ["b-alias", "c"])).toEqual({ "b-alias": "b-patched", c: "c" });
      expect(exitCode).toBe(0);
    },
  );
}

// issue #35420 bug 3: `git+file://` dependencies never cloned at all — the
// clone task recognized neither an https nor an ssh URL and finished without
// running git, leaving a poisoned repo handle behind.
test.concurrent("installs a git+file:// dependency", async () => {
  using dir = tempDir("git-dep-file", {});
  const root = String(dir);
  const repoUrl = `git+${pathToFileURL(sharedBare)}`;
  const project = writeProject(root, { [nameOf("b")]: `${repoUrl}#pkg-b` });
  const { resolutions, locked } = expectedGitPackages(repoUrl, sharedCommits, ["b"]);

  const { stdout, stderr, exitCode } = await runInstall(project, join(root, "cache"), {});
  expect(normalizeBunSnapshot(stderr)).toMatchInlineSnapshot(`
    "Resolving dependencies
    Resolved, downloaded and extracted [2]
    Saved lockfile"
  `);
  expectInstalled(stdout, resolutions);
  expect(await installedVersions(project, [nameOf("b")])).toEqual(markers(["b"]));
  expect(await lockedPackages(project)).toEqual(locked);
  expect(exitCode).toBe(0);
});

// issue #40803: `bun install <git url>` (no alias) sorted the workspace dep
// under its version literal. The real name is only known once the repo is
// fetched; it is rewritten in place after resolution, so the written key
// landed at the literal's position ("git..." here, between nothing and
// "hhh-first") instead of its own.
test.concurrent("bun install <git url> sorts the workspace dependency by its resolved name", async () => {
  using dir = tempDir("git-dep-sort", {
    "project/package.json": JSON.stringify({
      name: "project",
      version: "1.0.0",
      dependencies: { "hhh-first": "file:./hhh-first", "jjj-last": "file:./jjj-last" },
    }),
    "project/hhh-first/package.json": JSON.stringify({ name: "hhh-first", version: "1.0.0" }),
    "project/jjj-last/package.json": JSON.stringify({ name: "jjj-last", version: "1.0.0" }),
  });
  const root = String(dir);
  const project = join(root, "project");
  const bare = await makeSharedRepo(root, [{ name: "iii-middle", branch: "main" }], "sort-repo.git");

  const first = await runInstall(project, join(root, "cache"), {});
  expect(first.stderr).toContain("Saved lockfile");
  expect(first.exitCode).toBe(0);

  const second = await runInstall(project, join(root, "cache"), {}, `git+${pathToFileURL(bare)}#main`);
  expect(second.stderr).toContain("Saved lockfile");
  expect(second.exitCode).toBe(0);

  const lockfile = Bun.JSONC.parse(await Bun.file(join(project, "bun.lock")).text()) as {
    workspaces: Record<string, { dependencies: Record<string, string> }>;
  };
  expect(Object.keys(lockfile.workspaces[""].dependencies)).toEqual(["hhh-first", "iii-middle", "jjj-last"]);
});

// A git package whose package.json has no name is named after its repository. bun.lock stores a
// package as "<name>@<resolution>", so when that repository name itself contains an "@" (or is
// otherwise unusable as a package name) the generic name is used instead; the repository name
// used to be taken as-is, producing an entry the next install could not parse ("Ignoring
// lockfile"). Folders and tarballs without a name are covered in bun-lock.test.ts.
test.concurrent("names a git dependency without a package.json name after its repository", async () => {
  using dir = tempDir("git-dep-no-name", {});
  using oddDir = tempDir("git-dep-no-name-odd-repo", {});
  const root = String(dir);
  const repo = `git+${pathToFileURL(await makeSharedRepo(root, [{ branch: "no-name" }]))}`;
  const oddRepo = `git+${pathToFileURL(await makeSharedRepo(String(oddDir), [{ branch: "odd-repo" }], "odd@repo.git"))}`;

  const project = join(root, "project");
  mkdirSync(project);
  writeFileSync(
    join(project, "package.json"),
    JSON.stringify({
      name: "project",
      version: "1.0.0",
      dependencies: {
        "no-name-dep": `${repo}#no-name`,
        "odd-repo-dep": `${oddRepo}#odd-repo`,
      },
    }),
  );

  let { stderr, exitCode } = await runInstall(project, join(root, "cache"), {});
  expect(stderr).not.toContain("error:");
  expect(await installedVersionOf(project, "no-name-dep")).toBe("no-name");
  expect(await installedVersionOf(project, "odd-repo-dep")).toBe("odd-repo");
  expect(exitCode).toBe(0);

  const lockfile = await Bun.file(join(project, "bun.lock")).text();
  expect(lockfile).toContain(`"no-name-dep": ["shared-repo.git@${repo}#`);
  expect(lockfile).toContain(`"odd-repo-dep": ["unnamed-package@${oddRepo}#`);

  ({ stderr, exitCode } = await runInstall(project, join(root, "cache"), {}, "--frozen-lockfile"));
  expect(stderr).not.toContain("Ignoring lockfile");
  expect(stderr).not.toContain("error:");
  expect(await Bun.file(join(project, "bun.lock")).text()).toBe(lockfile);
  expect(exitCode).toBe(0);
});

test.concurrent("two commits of one repository in one install", async () => {
  using dir = tempDir("git-dep-two-commits", {});
  const root = String(dir);
  const bare = await makeSharedRepo(root, [{ name: "dep", branch: "main" }]);
  const first = branchCommits(bare).main;
  await moveBranch(bare, "main", "main-v2");
  const url = `git+${pathToFileURL(bare)}`;
  const project = writeProject(root, { first: `${url}#${first}`, second: `${url}#${branchCommits(bare).main}` });

  const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {});
  expect(diagnostics(stderr)).toEqual([]);
  expect(await installedVersions(project, ["first", "second"])).toEqual({ first: "main", second: "main-v2" });
  expect(exitCode).toBe(0);
});

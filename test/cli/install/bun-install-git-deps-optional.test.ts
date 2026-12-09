// Optional git dependencies, and clones, checkouts and commit lookups that fail.
// See bun-install-git-deps.test.ts for the other files.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { isWindows, tempDir } from "harness";
import { join } from "path";
import { pathToFileURL } from "url";
import {
  branchCommits,
  diagnostics,
  expectedGitPackages,
  expectInstalled,
  gitEnv,
  gitFailed,
  installedVersions,
  lockedPackages,
  makeSharedRepo,
  markers,
  nameOf,
  runBun,
  runInstall,
  serveSharedRepo,
  sharedBare,
  sharedCommits,
  sharedRepoUrl,
  sharedServer,
  timeout,
  writeProject,
} from "./bun-install-git-deps-harness";

serveSharedRepo();

// An optional git dependency that could not be resolved failed the whole
// install (exit code 1, no lockfile), while an optional registry or tarball
// dependency that cannot be fetched is skipped with a warning.
test.concurrent.each([
  {
    // the static server answers 404 "not found", which git reports as a missing repository
    what: "an http repository that does not exist",
    spec: () => `git+http://localhost:${sharedServer.port}/no-such-repo.git`,
    warnings: [
      gitFailed("warn"),
      'warn: "git clone" for "nope" failed',
      "warn: RepositoryNotFound cloning repository for nope",
    ],
  },
  {
    what: "a file repository that does not exist",
    spec: (root: string) => `git+${pathToFileURL(join(root, "no-such-repo.git"))}`,
    warnings: [
      gitFailed("warn"),
      'warn: "git clone" for "nope" failed',
      "warn: InstallFailed cloning repository for nope",
    ],
  },
  {
    what: "a committish that does not exist",
    spec: () => `${sharedRepoUrl}#no-such-branch`,
    warnings: [gitFailed("warn"), 'warn: no commit matching "no-such-branch" found for "nope" (but repository exists)'],
  },
])("skips an optional git dependency on $what", async ({ spec, warnings }) => {
  using dir = tempDir("git-dep-optional", {});
  const root = String(dir);
  const project = writeProject(
    root,
    { [nameOf("b")]: `${sharedRepoUrl}#pkg-b` },
    { optionalDependencies: { nope: spec(root) } },
  );
  const { resolutions, locked } = expectedGitPackages(sharedRepoUrl, sharedCommits, ["b"]);

  const { stdout, stderr, exitCode } = await runInstall(project, join(root, "cache"), {});
  expect(diagnostics(stderr)).toEqual(warnings);
  expectInstalled(stdout, resolutions);
  expect(await installedVersions(project, [nameOf("b"), "nope"])).toEqual({ ...markers(["b"]), nope: null });
  expect(await lockedPackages(project)).toEqual(locked);
  expect(exitCode).toBe(0);
});

test.concurrent("skips an optional git dependency when git is not installed", async () => {
  using dir = tempDir("git-dep-optional-no-git", {});
  const root = String(dir);
  const project = writeProject(root, {}, { optionalDependencies: { nope: `${sharedRepoUrl}#pkg-b` } });
  const emptyPath = join(root, "empty-path");
  mkdirSync(emptyPath);

  const { stderr, exitCode } = await runInstall(project, join(root, "cache"), { PATH: emptyPath });
  expect(diagnostics(stderr)).toEqual([
    'warn: "git" is not installed (needed for "nope")',
    "warn: ENOENT cloning repository for nope",
  ]);
  expect(await lockedPackages(project)).toEqual({});
  expect(exitCode).toBe(0);
});

test.concurrent("--silent prints nothing about optional git dependencies that cannot be resolved", async () => {
  using dir = tempDir("git-dep-optional-silent", {});
  const root = String(dir);
  const project = writeProject(
    root,
    {},
    {
      optionalDependencies: {
        "no-such-repo": `git+${pathToFileURL(join(root, "no-such-repo.git"))}`,
        "no-such-branch": `${sharedRepoUrl}#no-such-branch`,
      },
    },
  );

  const { stdout, stderr, exitCode } = await runInstall(project, join(root, "cache"), {}, "--silent");
  expect({ stdout, stderr }).toEqual({ stdout: "", stderr: "" });
  expect(await lockedPackages(project)).toEqual({});
  expect(exitCode).toBe(0);
});

// One clone serves every dependency on a repository. A failure is still an error if any of them isn't optional, even if
// an optional one started the clone. Optional dependencies are enqueued first, so the clone is named after `nope`.
test.concurrent("fails when a required dependency shares the repository an optional one cannot clone", async () => {
  using dir = tempDir("git-dep-optional-shared", {});
  const root = String(dir);
  const repoUrl = `git+${pathToFileURL(join(root, "no-such-repo.git"))}`;
  const project = writeProject(
    root,
    { needed: `${repoUrl}#needed` },
    { optionalDependencies: { nope: `${repoUrl}#nope` } },
  );

  const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {});
  expect(diagnostics(stderr)).toEqual([
    gitFailed("error"),
    'error: "git clone" for "nope" failed',
    "error: InstallFailed cloning repository for nope",
    `error: needed@${repoUrl}#needed failed to resolve`,
  ]);
  expect(existsSync(join(project, "bun.lock"))).toBe(false);
  expect(exitCode).toBe(1);
});

// `bun update <name>` and `bun add` name a package. When it cannot be fetched
// they exit 1 and save nothing, as they do for a registry package, also when
// the dependency is optional.
test.concurrent.each([
  { what: "the clone is named after", otherNewDependency: false },
  // `@scope/pkg-m` is new and sorts first, so the clone is named after it and `@scope/pkg-n` only waits for it
  { what: "only waits for the clone of another dependency", otherNewDependency: true },
])(
  "bun update <name> fails and saves nothing when the optional git dependency that $what cannot be cloned",
  async ({ otherNewDependency }) => {
    using dir = tempDir("git-dep-optional-update", {});
    const root = String(dir);
    const bare = await makeSharedRepo(root, [
      { name: nameOf("m"), branch: "pkg-m" },
      { name: nameOf("n"), branch: "pkg-n" },
    ]);
    const repoUrl = `git+${pathToFileURL(bare)}`;
    const optionalDependencies = { [nameOf("n")]: `${repoUrl}#pkg-n` };
    const project = writeProject(root, {}, { optionalDependencies });

    const warm = await runInstall(project, join(root, "cache-warm"), {});
    expect(diagnostics(warm.stderr)).toEqual([]);
    expect(warm.exitCode).toBe(0);

    rmSync(bare, { recursive: true });
    if (otherNewDependency) {
      writeProject(root, {}, { optionalDependencies: { [nameOf("m")]: `${repoUrl}#pkg-m`, ...optionalDependencies } });
    }
    const saved = () => ({
      packageJson: readFileSync(join(project, "package.json"), "utf8"),
      lockfile: readFileSync(join(project, "bun.lock"), "utf8"),
    });
    const before = saved();
    const cloneName = nameOf(otherNewDependency ? "m" : "n");

    const { stderr, exitCode } = await runBun(project, join(root, "cache-cold"), {}, "update", nameOf("n"));
    expect(diagnostics(stderr)).toEqual([
      gitFailed("warn"),
      `warn: "git clone" for "${cloneName}" failed`,
      `warn: InstallFailed cloning repository for ${cloneName}`,
    ]);
    expect(saved()).toEqual(before);
    expect(exitCode).toBe(1);
  },
  timeout,
);

test.concurrent(
  "bun add --optional <git url> fails and saves nothing when the repository cannot be cloned",
  async () => {
    using dir = tempDir("git-dep-optional-add", {});
    const root = String(dir);
    const repoUrl = `git+${pathToFileURL(join(root, "no-such-repo.git"))}`;
    const project = writeProject(root, {});
    const packageJson = readFileSync(join(project, "package.json"), "utf8");

    const { stderr, exitCode } = await runBun(project, join(root, "cache"), {}, "add", "--optional", repoUrl);
    expect(diagnostics(stderr)).toEqual([
      gitFailed("warn"),
      `warn: "git clone" for "${repoUrl}" failed`,
      `warn: InstallFailed cloning repository for ${repoUrl}`,
    ]);
    expect(readFileSync(join(project, "package.json"), "utf8")).toBe(packageJson);
    expect(existsSync(join(project, "bun.lock"))).toBe(false);
    expect(exitCode).toBe(1);
  },
);

// A clone or checkout that failed during resolution stayed registered, and a locked dependency that needed the same one
// joined it at install time. The isolated linker then waited forever, and the hoisted linker skipped the package. The
// new dependency is optional or a peer, so its missing resolution doesn't end the install earlier.
for (const linker of ["hoisted", "isolated"] as const) {
  const failedToInstall = (name: string, resolution: string, hoistedError: string) =>
    linker === "hoisted" ? hoistedError : expect.stringContaining(`error: failed to download ${name}@${resolution}`);

  for (const group of ["optionalDependencies", "peerDependencies"] as const) {
    test.concurrent(
      `${linker} linker clones again for a locked dependency after the clone failed for one of the ${group}`,
      async () => {
        using dir = tempDir(`git-dep-${linker}-failed-clone`, {});
        const root = String(dir);
        const bare = await makeSharedRepo(root, [
          { name: nameOf("m"), branch: "pkg-m" },
          { name: nameOf("n"), branch: "pkg-n" },
        ]);
        const repoUrl = `git+${pathToFileURL(bare)}`;
        const project = writeProject(root, { [nameOf("m")]: `${repoUrl}#pkg-m` });

        const warm = await runInstall(project, join(root, "cache-warm"), {}, `--linker=${linker}`);
        expect(diagnostics(warm.stderr)).toEqual([]);
        expect(warm.exitCode).toBe(0);

        // a fresh machine that cannot reach the repository, and a new dependency on it
        rmSync(bare, { recursive: true });
        rmSync(join(project, "node_modules"), { recursive: true });
        writeProject(root, { [nameOf("m")]: `${repoUrl}#pkg-m` }, { [group]: { [nameOf("n")]: `${repoUrl}#pkg-n` } });
        const { stderr, exitCode } = await runInstall(project, join(root, "cache-cold"), {}, `--linker=${linker}`);
        // only optional dependencies waited for the first clone
        const kind = group === "optionalDependencies" ? "warn" : "error";
        expect(diagnostics(stderr)).toEqual([
          gitFailed(kind),
          `${kind}: "git clone" for "${nameOf("n")}" failed`,
          `${kind}: InstallFailed cloning repository for ${nameOf("n")}`,
          gitFailed("error"),
          `error: "git clone" for "${nameOf("m")}" failed`,
          failedToInstall(nameOf("m"), `${repoUrl}#`, `error: InstallFailed cloning repository for ${nameOf("m")}`),
        ]);
        expect(exitCode).toBe(1);
      },
      timeout,
    );
  }

  // `git checkout` fails for a repository that holds a path the platform
  // cannot create. Here a wrapper around git fails it once `fail-checkout` exists.
  test.concurrent.skipIf(isWindows)(
    `${linker} linker checks out again for a locked dependency after the checkout failed for another one`,
    async () => {
      using dir = tempDir(`git-dep-${linker}-failed-checkout`, {});
      const root = String(dir);
      const failCheckout = join(root, "fail-checkout");
      const bin = join(root, "bin");
      mkdirSync(bin);
      writeFileSync(
        join(bin, "git"),
        `#!/bin/sh
for arg in "$@"; do
  if [ "$arg" = restore ] && [ -e '${failCheckout}' ]; then echo 'fatal: cannot check out' >&2; exit 128; fi
done
exec '${Bun.which("git")}' "$@"
`,
        { mode: 0o755 },
      );
      const env = { PATH: `${bin}:${gitEnv.PATH}` };
      const repoUrl = `git+${pathToFileURL(sharedBare)}`;
      const project = writeProject(root, { [nameOf("b")]: `${repoUrl}#pkg-b` });

      const warm = await runInstall(project, join(root, "cache-warm"), env, `--linker=${linker}`);
      expect(diagnostics(warm.stderr)).toEqual([]);
      expect(warm.exitCode).toBe(0);

      // a fresh machine, and the same commit once more under another name
      rmSync(join(project, "node_modules"), { recursive: true });
      writeFileSync(failCheckout, "");
      writeProject(
        root,
        { [nameOf("b")]: `${repoUrl}#pkg-b` },
        { optionalDependencies: { alias: `${repoUrl}#pkg-b` } },
      );
      const { stderr, exitCode } = await runInstall(project, join(root, "cache-cold"), env, `--linker=${linker}`);
      expect(diagnostics(stderr)).toEqual([
        gitFailed("error"),
        'error: "git restore" for "alias" failed',
        "error: InstallFailed checking out repository for alias",
        gitFailed("error"),
        `error: "git restore" for "${nameOf("b")}" failed`,
        failedToInstall(
          nameOf("b"),
          `${repoUrl}#${sharedCommits["pkg-b"]}`,
          `error: InstallFailed checking out repository for ${nameOf("b")}`,
        ),
      ]);
      expect(exitCode).toBe(1);
    },
    timeout,
  );
}

// A failed commit lookup stayed registered too. A peer dependency is resolved in a later pass, so it joined the
// finished lookup and ran no `git log`, and the install ended with an error about the first package only.
test.concurrent("looks the commit up again for a peer dependency after the lookup failed for another one", async () => {
  using dir = tempDir("git-dep-failed-commit", {});
  const root = String(dir);
  const spec = `${sharedRepoUrl}#no-such-branch`;
  const project = writeProject(root, {}, { optionalDependencies: { first: spec }, peerDependencies: { second: spec } });

  const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {});
  // git's own errors are printed immediately, and the lines about the packages come after the resolve phase.
  expect(diagnostics(stderr)).toEqual([
    gitFailed("warn"),
    gitFailed("error"),
    'warn: no commit matching "no-such-branch" found for "first" (but repository exists)',
    'error: no commit matching "no-such-branch" found for "second" (but repository exists)',
  ]);
  expect(exitCode).toBe(1);
});

// bun.lock resolves an optional git dependency, the cache is cold, and the
// repository is gone. The install phase failed for it with either linker. An
// optional registry package that cannot be downloaded is left out with a warning.
for (const linker of ["hoisted", "isolated"] as const) {
  // how each linker reports a package that fails the install
  const failed = (step: string, name: string, resolution: string) =>
    linker === "hoisted"
      ? `error: InstallFailed ${step} repository for ${name}`
      : `error: failed to download ${name}@${resolution}: InstallFailed`;

  test.concurrent(
    `${linker} linker skips a locked optional git dependency that cannot be cloned`,
    async () => {
      using dir = tempDir(`git-dep-${linker}-optional-clone`, {});
      const root = String(dir);
      const bare = await makeSharedRepo(root, [{ name: nameOf("o"), branch: "pkg-o" }]);
      const optionalUrl = `git+${pathToFileURL(bare)}`;
      const project = writeProject(
        root,
        { [nameOf("b")]: `git+${pathToFileURL(sharedBare)}#pkg-b` },
        { optionalDependencies: { [nameOf("o")]: `${optionalUrl}#pkg-o` } },
      );

      const warm = await runInstall(project, join(root, "cache-warm"), {}, `--linker=${linker}`);
      expect(diagnostics(warm.stderr)).toEqual([]);
      expect(warm.exitCode).toBe(0);

      // a fresh machine that cannot reach the repository of the optional package
      rmSync(bare, { recursive: true });
      rmSync(join(project, "node_modules"), { recursive: true });
      const { stderr, exitCode } = await runInstall(project, join(root, "cache-cold"), {}, `--linker=${linker}`);
      expect(diagnostics(stderr)).toEqual([
        expect.stringMatching(/^warn: git failed with exit code \d+$/),
        `warn: "git clone" for "${nameOf("o")}" failed`,
        `warn: InstallFailed cloning repository for ${nameOf("o")}`,
      ]);
      expect(await installedVersions(project, [nameOf("b"), nameOf("o")])).toEqual({
        [nameOf("b")]: "pkg-b",
        [nameOf("o")]: null,
      });
      expect(exitCode).toBe(0);

      // `--silent` drops the warnings, and what git printed
      rmSync(join(project, "node_modules"), { recursive: true });
      const silent = await runInstall(project, join(root, "cache-silent"), {}, `--linker=${linker}`, "--silent");
      expect(silent).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    },
    timeout,
  );

  // The commit in bun.lock is gone from the repository, so the clone works and `git checkout` fails. That's still an
  // error for every package, like a tarball that can't be extracted.
  test.concurrent(
    `${linker} linker fails for a locked optional git dependency that cannot be checked out`,
    async () => {
      using dir = tempDir(`git-dep-${linker}-optional-checkout`, {});
      const root = String(dir);
      const bare = await makeSharedRepo(root, [{ name: nameOf("o"), branch: "pkg-o" }]);
      const optionalUrl = `git+${pathToFileURL(bare)}`;
      const lockedCommit = branchCommits(bare)["pkg-o"];
      const project = writeProject(root, {}, { optionalDependencies: { [nameOf("o")]: `${optionalUrl}#pkg-o` } });

      const warm = await runInstall(project, join(root, "cache-warm"), {}, `--linker=${linker}`);
      expect(diagnostics(warm.stderr)).toEqual([]);
      expect(warm.exitCode).toBe(0);

      // the repository starts over with another history
      rmSync(bare, { recursive: true });
      await makeSharedRepo(root, [{ name: nameOf("o"), branch: "pkg-o", files: { "README.md": "rewritten" } }]);
      expect(branchCommits(bare)["pkg-o"]).not.toBe(lockedCommit);
      rmSync(join(project, "node_modules"), { recursive: true });
      const { stderr, exitCode } = await runInstall(project, join(root, "cache-cold"), {}, `--linker=${linker}`);
      expect(diagnostics(stderr)).toEqual([
        expect.stringMatching(/^error: git failed with exit code \d+$/),
        `error: "git ls-tree" for "${nameOf("o")}" failed`,
        failed("checking out", nameOf("o"), `${optionalUrl}#${lockedCommit}`),
      ]);
      expect(exitCode).toBe(1);
    },
    timeout,
  );

  // The package that depends on it is optional, the dependency itself is not.
  // That fails the install, as it does for a registry package.
  test.concurrent(
    `${linker} linker fails for a git dependency of an optional package that cannot be cloned`,
    async () => {
      using dir = tempDir(`git-dep-${linker}-optional-parent`, {});
      const root = String(dir);
      const childBare = await makeSharedRepo(root, [{ name: nameOf("q"), branch: "pkg-q" }], "child-repo.git");
      const childUrl = `git+${pathToFileURL(childBare)}`;
      const childCommit = branchCommits(childBare)["pkg-q"];
      const parentBare = await makeSharedRepo(
        root,
        [{ name: nameOf("p"), branch: "pkg-p", dependencies: { [nameOf("q")]: `${childUrl}#pkg-q` } }],
        "parent-repo.git",
      );
      const project = writeProject(
        root,
        {},
        { optionalDependencies: { [nameOf("p")]: `git+${pathToFileURL(parentBare)}#pkg-p` } },
      );

      const warm = await runInstall(project, join(root, "cache-warm"), {}, `--linker=${linker}`);
      expect(diagnostics(warm.stderr)).toEqual([]);
      expect(warm.exitCode).toBe(0);

      rmSync(childBare, { recursive: true });
      rmSync(join(project, "node_modules"), { recursive: true });
      const { stderr, exitCode } = await runInstall(project, join(root, "cache-cold"), {}, `--linker=${linker}`);
      expect(diagnostics(stderr)).toEqual([
        expect.stringMatching(/^error: git failed with exit code \d+$/),
        `error: "git clone" for "${nameOf("q")}" failed`,
        failed("cloning", nameOf("q"), `${childUrl}#${childCommit}`),
      ]);
      expect(exitCode).toBe(1);
    },
    timeout,
  );

  // The root's optional dependency comes first and requests the package. `req` also depends on the package, which still
  // makes it required.
  test.concurrent(
    `${linker} linker fails for an optional git dependency that a required package depends on too`,
    async () => {
      using dir = tempDir(`git-dep-${linker}-optional-and-required`, {});
      const root = String(dir);
      const bare = await makeSharedRepo(root, [{ name: nameOf("o"), branch: "pkg-o" }]);
      const repoUrl = `git+${pathToFileURL(bare)}`;
      const commit = branchCommits(bare)["pkg-o"];
      const project = writeProject(
        root,
        { req: "file:./req" },
        { optionalDependencies: { [nameOf("o")]: `${repoUrl}#pkg-o` } },
      );
      mkdirSync(join(project, "req"));
      writeFileSync(
        join(project, "req", "package.json"),
        JSON.stringify({ name: "req", version: "1.0.0", dependencies: { [nameOf("o")]: `${repoUrl}#pkg-o` } }),
      );

      const warm = await runInstall(project, join(root, "cache-warm"), {}, `--linker=${linker}`);
      expect(diagnostics(warm.stderr)).toEqual([]);
      expect(warm.exitCode).toBe(0);

      rmSync(bare, { recursive: true });
      rmSync(join(project, "node_modules"), { recursive: true });
      const { stderr, exitCode } = await runInstall(project, join(root, "cache-cold"), {}, `--linker=${linker}`);
      expect(diagnostics(stderr)).toEqual([
        expect.stringMatching(/^error: git failed with exit code \d+$/),
        `error: "git clone" for "${nameOf("o")}" failed`,
        failed("cloning", nameOf("o"), `${repoUrl}#${commit}`),
      ]);
      expect(exitCode).toBe(1);
    },
    timeout,
  );

  // One clone serves both packages. The optional one does not make its failure a warning.
  test.concurrent(
    `${linker} linker fails when a required git dependency shares the repository of an optional one`,
    async () => {
      using dir = tempDir(`git-dep-${linker}-optional-shared`, {});
      const root = String(dir);
      const bare = await makeSharedRepo(root, [
        { name: nameOf("m"), branch: "pkg-m" },
        { name: nameOf("n"), branch: "pkg-n" },
      ]);
      const repoUrl = `git+${pathToFileURL(bare)}`;
      const commits = branchCommits(bare);
      const project = writeProject(
        root,
        { [nameOf("m")]: `${repoUrl}#pkg-m` },
        { optionalDependencies: { [nameOf("n")]: `${repoUrl}#pkg-n` } },
      );

      const warm = await runInstall(project, join(root, "cache-warm"), {}, `--linker=${linker}`);
      expect(diagnostics(warm.stderr)).toEqual([]);
      expect(warm.exitCode).toBe(0);

      rmSync(bare, { recursive: true });
      rmSync(join(project, "node_modules"), { recursive: true });
      const { stderr, exitCode } = await runInstall(project, join(root, "cache-cold"), {}, `--linker=${linker}`);
      // The optional package comes first and starts the clone.
      expect(diagnostics(stderr)).toEqual([
        expect.stringMatching(/^error: git failed with exit code \d+$/),
        `error: "git clone" for "${nameOf("n")}" failed`,
        ...(linker === "hoisted"
          ? [failed("cloning", nameOf("n"), "")]
          : [
              failed("cloning", nameOf("n"), `${repoUrl}#${commits["pkg-n"]}`),
              failed("cloning", nameOf("m"), `${repoUrl}#${commits["pkg-m"]}`),
            ]),
      ]);
      expect(exitCode).toBe(1);
    },
    timeout,
  );
}

// The hoisted linker handles finished tasks after every 16 dependencies. The optional package comes first, and without
// git its clone fails immediately. The required package, 40 dependencies later, must not join that finished clone,
// because nothing would report that it's missing.
test.concurrent(
  "hoisted linker fails for a required git dependency after an optional one failed to clone the same repository",
  async () => {
    using dir = tempDir("git-dep-hoisted-optional-first", {});
    const root = String(dir);
    const bare = await makeSharedRepo(root, [
      { name: "aa-optional", branch: "optional" },
      { name: "zz-required", branch: "required" },
    ]);
    const repoUrl = `git+${pathToFileURL(bare)}`;
    const fillers = Array.from({ length: 40 }, (_, i) => `filler-${String(i).padStart(2, "0")}`);
    const project = writeProject(
      root,
      { ...Object.fromEntries(fillers.map(name => [name, `file:./${name}`])), "zz-required": `${repoUrl}#required` },
      { optionalDependencies: { "aa-optional": `${repoUrl}#optional` } },
    );
    for (const name of fillers) {
      mkdirSync(join(project, name));
      writeFileSync(join(project, name, "package.json"), JSON.stringify({ name, version: "1.0.0" }));
    }

    const warm = await runInstall(project, join(root, "cache-warm"), {}, "--linker=hoisted");
    expect(diagnostics(warm.stderr)).toEqual([]);
    expect(warm.exitCode).toBe(0);

    // a fresh machine without git
    rmSync(join(project, "node_modules"), { recursive: true });
    const emptyPath = join(root, "empty-path");
    mkdirSync(emptyPath);
    const { stderr, exitCode } = await runInstall(
      project,
      join(root, "cache-cold"),
      { PATH: emptyPath },
      "--linker=hoisted",
    );
    // The error mentions the optional package if the required one was reached before the failed clone was handled,
    // because then both were waiting for that clone.
    expect(diagnostics(stderr)).toContainEqual(
      expect.stringMatching(/^error: ENOENT cloning repository for (aa-optional|zz-required)$/),
    );
    expect(exitCode).toBe(1);
  },
  timeout,
);

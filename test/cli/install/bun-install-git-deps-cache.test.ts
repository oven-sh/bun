// The bare clones and the checkouts that the cache holds: installs that share them, and ones that are broken, that git
// cannot use, or that an older version left.
// See bun-install-git-deps.test.ts for the other files.
import { expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "fs";
import { isLinux, isWindows, normalizeBunSnapshot, tempDir } from "harness";
import { join } from "path";
import { pathToFileURL } from "url";
import {
  branchCommits,
  diagnostics,
  dropCheckouts,
  expectedGitPackages,
  expectInstalled,
  git,
  gitEnv,
  gitOutput,
  indexJs,
  installedVersionOf,
  installedVersions,
  lockedPackages,
  makeSharedRepo,
  markers,
  moveBranch,
  nameOf,
  quote,
  runBun,
  runInstall,
  serveSharedRepo,
  sharedBare,
  sharedCommits,
  timeout,
  writeProject,
} from "./bun-install-git-deps-harness";

serveSharedRepo();

// Two installs of different projects that share a cold cache both clone the repository of a git dependency. The one
// that finishes second finds the other's clone already in the cache. It used to swap in its own clone and delete the
// other one, which the first install still had open. The first install's checkout then failed with "fatal: repository
// '<cache>/.<id>.tmp (deleted)' does not exist". The same applies to the checkout folder.
test.concurrent.skipIf(isWindows)(
  "an install keeps the git cache folders that another install published first",
  async () => {
    using dir = tempDir("git-dep-publish-race", {});
    const root = String(dir);
    const bin = join(root, "bin");
    const steps = join(root, "steps");
    mkdirSync(bin);
    mkdirSync(steps);
    // A git that puts the two installs in the order of the race. A folder is
    // published when the git command that fills it has exited, and the next
    // git command of that install starts after that.
    writeFileSync(
      join(bin, "git"),
      `#!/bin/sh
steps=${quote(steps)}
reach() { : > "$steps/$1"; }
wait_for() { i=0; while [ ! -e "$steps/$1" ] && [ $i -lt 200 ]; do sleep 0.05; i=$((i+1)); done; }
case "$INSTALL $*" in
  # Both look for the bare clone in the cache before "first" publishes its own.
  "first "*" clone "*" --bare "*) wait_for second-clones-bare ;;
  # "second" publishes its bare clone after "first" did, and before "first" uses its own.
  "second "*" clone "*" --bare "*) reach second-clones-bare; wait_for first-runs-log ;;
  "first "*" --git-dir="*" log "*) reach first-runs-log; wait_for second-runs-log ;;
  "second "*" --git-dir="*" log "*) reach second-runs-log ;;
  # Both look for the checkout in the cache before either publishes its own.
  "first "*" --git-dir="*" ls-tree "*) reach first-clones-checkout; wait_for second-clones-checkout ;;
  "second "*" --git-dir="*" ls-tree "*) reach second-clones-checkout; wait_for first-clones-checkout ;;
esac
exec ${quote(Bun.which("git", { PATH: gitEnv.PATH })!)} "$@"
`,
      { mode: 0o755 },
    );

    const repoUrl = `git+${pathToFileURL(sharedBare)}`;
    const { resolutions, locked } = expectedGitPackages(repoUrl, sharedCommits, ["c"]);
    const cache = join(root, "cache");
    const installs = ["first", "second"].map(async which => {
      const project = writeProject(join(root, which), { [nameOf("c")]: `${repoUrl}#pkg-c` });
      const result = await runInstall(project, cache, { INSTALL: which, PATH: `${bin}:${gitEnv.PATH}` });
      return { project, ...result };
    });

    for (const { project, stdout, stderr, exitCode } of await Promise.all(installs)) {
      expect(normalizeBunSnapshot(stderr)).toMatchInlineSnapshot(`
        "Resolving dependencies
        Resolved, downloaded and extracted [2]
        Saved lockfile"
      `);
      expectInstalled(stdout, resolutions);
      expect(await installedVersions(project, [nameOf("c")])).toEqual(markers(["c"]));
      expect(await lockedPackages(project)).toEqual(locked);
      expect(exitCode).toBe(0);
    }
    // The installs met at every step, and the cache has one bare clone and one checkout, because the install that lost
    // the race removed the folder that it had built.
    expect(readdirSync(steps).sort()).toEqual([
      "first-clones-checkout",
      "first-runs-log",
      "second-clones-bare",
      "second-clones-checkout",
      "second-runs-log",
    ]);
    expect(
      readdirSync(cache)
        .map(name => name.replace(/^[0-9a-f]{16}(?=\.git$)/, "<clone id>"))
        .sort(),
    ).toEqual(["<clone id>.git", `@G@${sharedCommits["pkg-c"]}`]);
  },
  timeout,
);

// The same race on Windows, where a script can't replace git, so nothing orders the installs. There, the install that
// lost the race deleted the published folder by name, and three of four installs failed with "fatal:
// 'C:\$Extend\$Deleted\<id>' does not appear to be a git repository" or "moving <name> to cache dir failed: ENOTEMPTY".
test.concurrent.skipIf(!isWindows)(
  "installs that share a cold cache and a git dependency all succeed",
  async () => {
    using dir = tempDir("git-dep-shared-cache", {});
    const root = String(dir);
    // An install that starts late finds the bare clone and runs `git fetch`
    // in it, which needs a HEAD that names a branch.
    const bare = await makeSharedRepo(root, [{ name: nameOf("e"), branch: "pkg-e" }], "race-repo.git");
    await git(bare, "symbolic-ref", "HEAD", "refs/heads/pkg-e");
    const repoUrl = `git+${pathToFileURL(bare)}`;
    const { resolutions } = expectedGitPackages(repoUrl, branchCommits(bare), ["e"]);

    for (let round = 0; round < 2; round++) {
      const cache = join(root, `cache-${round}`);
      // Nothing can be renamed into a folder while another process creates it.
      mkdirSync(cache);
      const installs = [0, 1, 2, 3].map(async i => {
        const project = writeProject(join(root, `round-${round}`, `${i}`), { [nameOf("e")]: `${repoUrl}#pkg-e` });
        return { project, ...(await runInstall(project, cache, {})) };
      });
      for (let { project, stdout, stderr, exitCode } of await Promise.all(installs)) {
        // The `config` of the clone can't be replaced while the git of another install reads it.
        if (stderr.includes(`writing "config" for "${nameOf("e")}" failed: EBUSY`))
          ({ stdout, stderr, exitCode } = await runInstall(project, cache, {}));
        expect(stderr.split(/\r?\n/).filter(line => /error|fatal/.test(line))).toEqual([]);
        expectInstalled(stdout, resolutions);
        expect(await installedVersions(project, [nameOf("e")])).toEqual(markers(["e"]));
        expect(exitCode).toBe(0);
      }
      expect(readdirSync(cache).filter(name => name.endsWith(".tmp"))).toEqual([]);
    }
  },
  timeout,
);

// Only a folder with `.bun-tag` is a complete checkout. A folder without it (left by a killed install of an older
// version) is replaced, and so is a symlink to one. The symlink's target is left alone.
test.concurrent.each(["folder", "link"] as const)(
  "replaces a %s that has the cache name of a git checkout and no .bun-tag",
  async kind => {
    using dir = tempDir(`git-dep-untagged-${kind}`, {});
    const root = String(dir);
    const repoUrl = `git+${pathToFileURL(sharedBare)}`;
    const project = writeProject(root, { [nameOf("d")]: `${repoUrl}#pkg-d` });
    const { resolutions, locked } = expectedGitPackages(repoUrl, sharedCommits, ["d"]);
    const cache = join(root, "cache");
    const checkout = join(cache, `@G@${sharedCommits["pkg-d"]}`);
    const untagged = kind === "link" ? join(root, "elsewhere") : checkout;
    mkdirSync(join(untagged, "lib"), { recursive: true });
    writeFileSync(join(untagged, "package.json"), JSON.stringify({ name: nameOf("d"), version: "0.0.0-untagged" }));
    writeFileSync(join(untagged, "lib", "untagged.js"), "");
    if (kind === "link") {
      mkdirSync(cache);
      symlinkSync(untagged, checkout, "junction");
    }

    const { stdout, stderr, exitCode } = await runInstall(project, cache, {});
    expect(normalizeBunSnapshot(stderr)).toMatchInlineSnapshot(`
      "Resolving dependencies
      Resolved, downloaded and extracted [2]
      Saved lockfile"
    `);
    expectInstalled(stdout, resolutions);
    expect(await installedVersions(project, [nameOf("d")])).toEqual(markers(["d"]));
    expect(await lockedPackages(project)).toEqual(locked);
    expect(lstatSync(checkout).isDirectory()).toBe(true);
    expect(readdirSync(checkout).sort()).toEqual([".bun-tag", "index.js", "package.json"]);
    if (kind === "link")
      expect(readdirSync(untagged, { recursive: true }).sort()).toEqual([
        "lib",
        join("lib", "untagged.js"),
        "package.json",
      ]);
    expect(readdirSync(cache).filter(name => name.endsWith(".tmp"))).toEqual([]);
    expect(exitCode).toBe(0);
  },
);

// Every branch and tag of `repo`, with its commit.
async function refsOf(repo: string) {
  await using proc = Bun.spawn({ cmd: ["git", "for-each-ref"], cwd: repo, env: gitEnv, stdout: "pipe" });
  return (await proc.stdout.text()).split("\n").filter(Boolean);
}

// The one bare clone that `cache` holds.
function bareCloneIn(cache: string) {
  const [clone] = readdirSync(cache).filter(entry => entry.endsWith(".git"));
  return join(cache, clone);
}

// Leaves `folder` the way a tool that doesn't copy empty folders would: aws s3 sync, rclone, zip -D, many CI cache
// plugins.
function dropEmptyFolders(folder: string) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const path = join(folder, entry.name);
    dropEmptyFolders(path);
    if (readdirSync(path).length === 0) rmSync(path, { recursive: true });
  }
}

// A fresh bare clone has its refs in `packed-refs`, so `refs` holds only empty folders,
// and without `refs` git does not take the folder for a repository. Started in it with
// `-C`, git went on to look above it. With the cache inside the project's work tree (a CI
// cache folder, `node_modules/.bun-cache`, a $HOME under git) it found the project's own
// repository, where the forced, pruning fetch deleted every branch and tag that was not
// pushed and reset the others.
test.concurrent.each([
  { command: "update", hook: false, broken: true },
  { command: "install --frozen-lockfile", hook: false, broken: true },
  { command: "install --frozen-lockfile", hook: true, broken: true },
  { command: "update", hook: true, broken: false },
])(
  "bun $command leaves the project's own repository alone (in a git hook: $hook, cached repository without refs: $broken)",
  async ({ command, hook, broken }) => {
    using dir = tempDir("git-dep-cache-in-work-tree", {});
    const root = String(dir);
    const bare = await makeSharedRepo(root, [{ name: "dep", branch: "main" }]);
    await git(bare, "symbolic-ref", "HEAD", "refs/heads/main");
    const project = writeProject(root, { dep: `git+${pathToFileURL(bare)}` });
    const cache = join(project, ".bun-cache");

    // A clone of origin.git. `feature`, which is checked out, and the tag were never
    // pushed, and `main` is ahead of origin's.
    await git(project, "init", "-q", "-b", "main");
    await git(project, "commit", "-q", "--allow-empty", "-m", "pushed");
    await git(root, "clone", "-q", "--bare", project, "origin.git");
    await git(project, "remote", "add", "origin", join(root, "origin.git"));
    await git(project, "checkout", "-q", "-b", "feature");
    await git(project, "commit", "-q", "--allow-empty", "-m", "not pushed");
    await git(project, "tag", "local-tag");
    await git(project, "branch", "-f", "main", "feature");
    const refs = await refsOf(project);
    expect(refs.map(ref => ref.split("\t")[1])).toEqual([
      "refs/heads/feature",
      "refs/heads/main",
      "refs/tags/local-tag",
    ]);

    expect((await runInstall(project, cache, {})).exitCode).toBe(0);
    dropCheckouts(project, cache);
    const clone = bareCloneIn(cache);
    if (broken) dropEmptyFolders(clone);
    expect(existsSync(join(clone, "refs"))).toBe(!broken);

    // git exports these to the hooks it runs
    const env = hook ? { GIT_DIR: join(project, ".git"), GIT_INDEX_FILE: join(project, ".git", "index") } : {};
    const { stderr, exitCode } = await runBun(project, cache, env, ...command.split(" "));
    expect(await refsOf(project)).toEqual(refs);
    expect(diagnostics(stderr)).toEqual([]);
    expect(await installedVersionOf(project, "dep")).toBe("main");
    // A broken one was cloned again.
    expect(await refsOf(clone)).toContain(`${branchCommits(bare).main} commit\trefs/heads/main`);
    expect(exitCode).toBe(0);
  },
);

// The refresh writes the refs of a repository that every install on the machine shares. If two run at once, the second
// one to write a ref finds that it has moved, and its `git fetch` exits with 1, even though everything it needed is
// there by then.
test.concurrent("installs that refresh one cached repository at the same time all succeed", async () => {
  using dir = tempDir("git-dep-refresh-race", {});
  const root = String(dir);
  const bare = await makeSharedRepo(root, [{ name: "dep", branch: "main" }]);
  await git(bare, "symbolic-ref", "HEAD", "refs/heads/main");
  const dependencies = { dep: `git+${pathToFileURL(bare)}` };
  const cache = join(root, "cache");
  expect((await runInstall(writeProject(join(root, "first"), dependencies), cache, {})).exitCode).toBe(0);

  await moveBranch(bare, "main", "main-v2");

  const installs = [0, 1, 2, 3].map(async i => {
    const project = writeProject(join(root, `${i}`), dependencies);
    return { project, ...(await runInstall(project, cache, {})) };
  });
  for (const { project, stderr, exitCode } of await Promise.all(installs)) {
    expect(diagnostics(stderr)).toEqual([]);
    expect(await installedVersionOf(project, "dep")).toBe("main-v2");
    expect(exitCode).toBe(0);
  }
});

// The same without relying on timing: while the first `git fetch` runs, another git holds the lock on the branch.
test.concurrent.skipIf(isWindows)("runs git fetch once more when it could not write a ref", async () => {
  using dir = tempDir("git-dep-refresh-locked", {});
  const root = String(dir);
  const bare = await makeSharedRepo(root, [{ name: "dep", branch: "main" }]);
  await git(bare, "symbolic-ref", "HEAD", "refs/heads/main");
  const project = writeProject(root, { dep: `git+${pathToFileURL(bare)}` });
  const cache = join(root, "cache");
  expect((await runInstall(project, cache, {})).exitCode).toBe(0);

  await moveBranch(bare, "main", "main-v2");

  const lock = join(bareCloneIn(cache), "refs", "heads", "main.lock");
  const fetches = join(root, "fetches");
  const realGit = quote(Bun.which("git", { PATH: gitEnv.PATH })!);
  mkdirSync(join(root, "bin"));
  writeFileSync(
    join(root, "bin", "git"),
    `#!/bin/sh
case " $* " in
  *" fetch "*)
    if [ ! -e ${quote(fetches)} ]; then
      : > ${quote(lock)}
      ${realGit} "$@"
      code=$?
      rm ${quote(lock)}
      echo $code >> ${quote(fetches)}
      exit $code
    fi
    echo again >> ${quote(fetches)} ;;
esac
exec ${realGit} "$@"
`,
    { mode: 0o755 },
  );

  const { stderr, exitCode } = await runBun(project, cache, { PATH: `${join(root, "bin")}:${gitEnv.PATH}` }, "update");
  expect(stderr).not.toContain("main.lock");
  expect(diagnostics(stderr)).toEqual([]);
  expect(readFileSync(fetches, "utf8")).toBe("1\nagain\n");
  expect(await installedVersionOf(project, "dep")).toBe("main-v2");
  expect(exitCode).toBe(0);
});

// A git that does not know the format yet ignores the setting.
test.concurrent.each([
  { where: "a variable", env: { GIT_DEFAULT_REF_FORMAT: "reftable" } },
  {
    where: "a setting",
    env: { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "init.defaultRefFormat", GIT_CONFIG_VALUE_0: "reftable" },
  },
])("the user's own format for refs, from $where", async ({ env }) => {
  using dir = tempDir("git-dep-ref-format", {});
  const root = String(dir);
  const bare = await makeSharedRepo(root, [{ name: "dep", branch: "main" }]);
  await git(bare, "symbolic-ref", "HEAD", "refs/heads/main");
  const project = writeProject(root, { dep: `git+${pathToFileURL(bare)}` });

  for (const [command, version] of [
    ["install", "main"],
    ["update", "main-v2"],
  ]) {
    const { stderr, exitCode } = await runBun(project, join(root, "cache"), env, command);
    expect(diagnostics(stderr)).toEqual([]);
    expect(await installedVersionOf(project, "dep")).toBe(version);
    expect(exitCode).toBe(0);
    await moveBranch(bare, "main", "main-v2");
  }
});

test.concurrent.each(["files", "reftable"])(
  "a clone that an older version left in the cache is not cloned again (%s)",
  async format => {
    using dir = tempDir("git-dep-older-clone", {});
    const root = String(dir);
    const bare = await makeSharedRepo(root, [{ name: "dep", branch: "main" }]);
    await git(bare, "symbolic-ref", "HEAD", "refs/heads/main");
    const project = writeProject(root, { dep: `git+${pathToFileURL(bare)}` });
    const cache = join(root, "cache");
    expect((await runInstall(project, cache, {})).exitCode).toBe(0);

    const clone = bareCloneIn(cache);
    rmSync(clone, { recursive: true });
    const options = ["-q", "--bare", "-c", "core.longpaths=true"];
    await git(cache, "-c", `init.defaultRefFormat=${format}`, "clone", ...options, pathToFileURL(bare).href, clone);
    writeFileSync(join(clone, "still-the-same-folder"), "");

    for (const [command, version] of [
      ["install --offline", "main"],
      ["update", "main-v2"],
    ]) {
      dropCheckouts(project, cache);
      rmSync(join(project, "bun.lock"));
      const { stderr, exitCode } = await runBun(project, cache, {}, ...command.split(" "));
      expect(diagnostics(stderr)).toEqual([]);
      expect(await installedVersionOf(project, "dep")).toBe(version);
      expect(existsSync(join(clone, "still-the-same-folder"))).toBe(true);
      expect(exitCode).toBe(0);
      await moveBranch(bare, "main", "main-v2");
    }
  },
);

test.concurrent("a commit is installed under the hash that identifies it", async () => {
  using dir = tempDir("git-dep-named-by-hash", {});
  const root = String(dir);
  const bare = await makeSharedRepo(root, [{ name: "dep", branch: "main" }]);
  const project = writeProject(root, { dep: `git+${pathToFileURL(bare)}#main` });
  const cache = join(root, "cache");
  expect((await runInstall(project, cache, {})).exitCode).toBe(0);

  const clone = bareCloneIn(cache);
  const other = await gitOutput(clone, ["hash-object", "-w", "--stdin"], indexJs("other"));
  await git(clone, "update-ref", `refs/replace/${await gitOutput(clone, ["rev-parse", "main:index.js"])}`, other);
  dropCheckouts(project, cache);

  const { stderr, exitCode } = await runInstall(project, cache, {});
  expect(diagnostics(stderr)).toEqual([]);
  expect(await installedVersionOf(project, "dep")).toBe("main");
  expect(exitCode).toBe(0);
});

// How git fails when it can't use the clone depends on its version.
test.concurrent.skipIf(isWindows)("clones again after a git fetch that did not fail at the remote", async () => {
  using dir = tempDir("git-dep-fetch-exit-code", {});
  const root = String(dir);
  const bare = await makeSharedRepo(root, [{ name: "dep", branch: "main" }]);
  await git(bare, "symbolic-ref", "HEAD", "refs/heads/main");
  const project = writeProject(root, { dep: `git+${pathToFileURL(bare)}` });
  const cache = join(root, "cache");
  expect((await runInstall(project, cache, {})).exitCode).toBe(0);
  await moveBranch(bare, "main", "main-v2");

  mkdirSync(join(root, "bin"));
  writeFileSync(
    join(root, "bin", "git"),
    `#!/bin/sh
case " $* " in *" fetch "*) echo 'error: the refs cannot be written' >&2; exit 254 ;; esac
exec ${quote(Bun.which("git", { PATH: gitEnv.PATH })!)} "$@"
`,
    { mode: 0o755 },
  );
  const { stderr, exitCode } = await runBun(project, cache, { PATH: `${join(root, "bin")}:${gitEnv.PATH}` }, "update");
  expect(diagnostics(stderr)).toEqual([]);
  expect(await installedVersionOf(project, "dep")).toBe("main-v2");
  expect(exitCode).toBe(0);
});

// Creates `levels` nested folders below `folder`. It works in parts, and each part moves what exists so far into
// itself, so that no call needs a long path.
function nestFolders(folder: string, levels: number) {
  const part = new Array(299).fill("d");
  for (let made = 0; made < levels; made += part.length + 1) {
    mkdirSync(join(folder, "next", ...part), { recursive: true });
    if (made > 0) renameSync(join(folder, "d"), join(folder, "next", ...part, "d"));
    renameSync(join(folder, "next"), join(folder, "d"));
  }
}

// git only reads the refs and objects of a cached clone from its folder. A folder that git can't use, or that points
// somewhere else, is replaced by a new clone.
type Places = { clone: string; other: string; kept: string; command: string };
// since git 2.45
const usageOfInit = Bun.spawnSync({ cmd: ["git", "init", "-h"], env: gitEnv });
const gitKnowsReftable = `${usageOfInit.stdout}${usageOfInit.stderr}`.includes("--ref-format");
test.concurrent.skipIf(isWindows).each<{ what: string; change(at: Places): void }>([
  {
    what: "is a link",
    change({ clone, other }) {
      rmSync(clone, { recursive: true });
      symlinkSync(join(other, ".git"), clone);
    },
  },
  {
    what: "has more settings",
    change: ({ clone, command }) =>
      writeFileSync(join(clone, "config"), `[remote "origin"]\n\tuploadpack = "${command}; git-upload-pack"\n`, {
        flag: "a",
      }),
  },
  {
    what: "has a hook",
    change({ clone, command }) {
      mkdirSync(join(clone, "hooks"), { recursive: true });
      writeFileSync(join(clone, "hooks", "reference-transaction"), `#!/bin/sh\n${command}\n`, { mode: 0o755 });
    },
  },
  {
    what: "names another folder",
    change: ({ clone, other }) => writeFileSync(join(clone, "commondir"), join(other, ".git")),
  },
  {
    what: "holds a link to a folder",
    change({ clone, other }) {
      rmSync(join(clone, "refs", "heads"), { recursive: true });
      symlinkSync(join(other, ".git", "refs", "heads"), join(clone, "refs", "heads"));
    },
  },
  {
    what: "holds a link to a file",
    change({ clone, kept }) {
      rmSync(join(clone, "FETCH_HEAD"), { force: true });
      symlinkSync(kept, join(clone, "FETCH_HEAD"));
    },
  },
  {
    what: "has another hook",
    change({ clone, command }) {
      mkdirSync(join(clone, "hooks"), { recursive: true });
      writeFileSync(join(clone, "hooks", "post-checkout"), `#!/bin/sh\n${command}\n`, { mode: 0o755 });
    },
  },
  {
    what: "has settings for the files",
    change({ clone, command }) {
      writeFileSync(join(clone, "config"), `[filter "all"]\n\tsmudge = "${command}; cat"\n`, { flag: "a" });
      mkdirSync(join(clone, "info"), { recursive: true });
      writeFileSync(join(clone, "info", "attributes"), "* filter=all\n");
    },
  },
  // This is what a full disk, a power cut or a killed git can leave behind.
  { what: "has an empty HEAD", change: ({ clone }) => writeFileSync(join(clone, "HEAD"), "") },
  { what: "has refs that git cannot read", change: ({ clone }) => writeFileSync(join(clone, "packed-refs"), "?\n") },
  {
    what: "has a lock that nobody holds",
    change: ({ clone }) => writeFileSync(join(clone, "refs", "heads", "main.lock"), ""),
  },
  // An older git doesn't get as far as the refs, because it doesn't know the setting.
  ...(gitKnowsReftable
    ? [
        {
          what: "says that its refs are stored in another way",
          change: ({ clone }: Places) =>
            writeFileSync(
              join(clone, "config"),
              "[core]\n\trepositoryformatversion = 1\n\tbare = true\n[extensions]\n\trefstorage = reftable\n",
            ),
        },
      ]
    : []),
  // A path has room for about 500 levels on macOS, and 2,000 on Linux.
  { what: "holds folders nested deep", change: ({ clone }) => nestFolders(clone, 1500) },
  // On macOS the row above is already this case.
  ...(isLinux
    ? [
        {
          what: "holds folders nested deeper than a path can name",
          change: ({ clone }: Places) => nestFolders(clone, 3000),
        },
      ]
    : []),
])(
  "a cached clone that $what",
  async ({ change }) => {
    using dir = tempDir("git-dep-clone-as-left", { kept: "kept\n", other: {} });
    const root = String(dir);
    const bare = await makeSharedRepo(root, [{ name: "dep", branch: "main" }]);
    await git(bare, "symbolic-ref", "HEAD", "refs/heads/main");
    const project = writeProject(root, { dep: `git+${pathToFileURL(bare)}` });
    const cache = join(root, "cache");
    expect((await runInstall(project, cache, {})).exitCode).toBe(0);

    // another checkout, with work that was never pushed
    const other = join(root, "other");
    await git(other, "init", "-q", "-b", "main");
    await git(other, "commit", "-q", "--allow-empty", "-m", "pushed");
    await git(root, "clone", "-q", "--bare", other, "other-origin.git");
    await git(other, "remote", "add", "origin", join(root, "other-origin.git"));
    await git(other, "checkout", "-q", "-b", "feature");
    await git(other, "commit", "-q", "--allow-empty", "-m", "not pushed");
    await git(other, "tag", "local-tag");
    const refs = await refsOf(other);

    const [clone, ran, kept] = [bareCloneIn(cache), join(root, "ran"), join(root, "kept")];
    change({ clone, other, kept, command: `: > ${quote(ran)}` });
    await moveBranch(bare, "main", "main-v2");

    const { stderr, exitCode } = await runBun(project, cache, {}, "update", "--ignore-scripts");
    expect({ ran: existsSync(ran), refs: await refsOf(other), kept: readFileSync(kept, "utf8") }).toEqual({
      ran: false,
      refs,
      kept: "kept\n",
    });
    expect(diagnostics(stderr)).toEqual([]);
    expect(lstatSync(clone).isDirectory()).toBe(true);
    expect(await installedVersionOf(project, "dep")).toBe("main-v2");
    expect(exitCode).toBe(0);
  },
  timeout,
);

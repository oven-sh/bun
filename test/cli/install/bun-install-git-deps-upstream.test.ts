// A repository that moves upstream after it was cached: `bun update`, and branches and tags pushed later.
// See bun-install-git-deps.test.ts for the other files.
import { expect, test } from "bun:test";
import { chmodSync, existsSync } from "fs";
import { isWindows, tempDir } from "harness";
import { join } from "path";
import { pathToFileURL } from "url";
import {
  branchCommits,
  commitTo,
  dropCheckouts,
  git,
  indexJs,
  installedVersionOf,
  makeSharedRepo,
  moveBranch,
  packageFiles,
  runBun,
  runInstall,
  serveSharedRepo,
  serveStatic,
  sharedBare,
  writeProject,
} from "./bun-install-git-deps-harness";

serveSharedRepo();

// The tests below refresh a bare clone that the cache already has. `git clone --bare`
// configures no fetch refspec, so the refresh, a plain `git fetch`, only wrote
// FETCH_HEAD: every later lookup of a branch, a tag or HEAD read the refs as they were
// when the repository was first cached, until `bun pm cache rm`.

// Creates `shared-repo.git` under `root` (served on `port`) with the one branch
// `branch`, which HEAD names, and installs a project that depends on it as `dep`.
// `tag` is created on the branch's commit. `committish` "" depends on the remote HEAD.
async function installedFromBranch(
  root: string,
  port: number,
  branch: string,
  { tag = "", committish = tag || branch, env = {} as NodeJS.Dict<string> } = {},
) {
  const bare = await makeSharedRepo(root, [{ name: "dep", branch }]);
  await git(bare, "symbolic-ref", "HEAD", `refs/heads/${branch}`);
  if (tag) await git(bare, "tag", tag, branch);
  await git(bare, "update-server-info");

  const repoUrl = `git+http://localhost:${port}/shared-repo.git`;
  const project = writeProject(root, { dep: committish === "" ? repoUrl : `${repoUrl}#${committish}` });
  const cache = join(root, "cache");
  const { stderr, exitCode } = await runInstall(project, cache, env);
  expect(stderr).not.toContain("error:");
  expect(await installedVersionOf(project, "dep")).toBe(branch);
  expect(exitCode).toBe(0);
  return { bare, project, cache, repoUrl };
}

// issue #13769. The refresh fetches `origin` by name, which must not depend on the
// user's `clone.defaultRemoteName`.
test.concurrent("bun update moves a git dependency without a committish to the new upstream HEAD", async () => {
  using dir = tempDir("git-dep-update-head", { gitconfig: "[clone]\n\tdefaultRemoteName = upstream\n" });
  const root = String(dir);
  await using server = serveStatic(root);
  const env = { GIT_CONFIG_GLOBAL: join(root, "gitconfig") };
  const { bare, project, cache } = await installedFromBranch(root, server.port!, "main", { committish: "", env });

  await moveBranch(bare, "main", "main-v2");

  const { stderr, exitCode } = await runBun(project, cache, env, "update");
  expect(stderr).not.toContain("error:");
  expect(await installedVersionOf(project, "dep")).toBe("main-v2");
  expect(await Bun.file(join(project, "bun.lock")).text()).toContain(branchCommits(bare).main);
  expect(exitCode).toBe(0);
});

// Ubuntu 22.04 has git 2.34, Debian 11 has 2.30.
test.concurrent.skipIf(isWindows)("clones with a git older than 2.39, which refuses --bare with --origin", async () => {
  using dir = tempDir("git-dep-old-git", {
    "bin/git": `#!/bin/sh
for arg in "$@"; do
  case "$arg" in
    --bare) bare=1 ;;
    -o | --origin | --origin=*) origin=1 ;;
  esac
done
if [ -n "$bare" ] && [ -n "$origin" ]; then
  echo "fatal: --bare and --origin origin options are incompatible." >&2
  exit 128
fi
exec "${Bun.which("git")}" "$@"
`,
  });
  const root = String(dir);
  chmodSync(join(root, "bin", "git"), 0o755);
  const project = writeProject(root, { pkg: `git+${pathToFileURL(sharedBare)}#pkg-b` });

  const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {
    PATH: `${join(root, "bin")}:${process.env.PATH}`,
  });
  expect(stderr).not.toContain("error:");
  expect(existsSync(join(project, "node_modules", "pkg", "package.json"))).toBe(true);
  expect(exitCode).toBe(0);
});

// issue #13769
test.concurrent("bun update <name> moves a git dependency on a branch to the new tip", async () => {
  using dir = tempDir("git-dep-update-branch", {});
  const root = String(dir);
  await using server = serveStatic(root);
  const { bare, project, cache } = await installedFromBranch(root, server.port!, "release");

  await moveBranch(bare, "release", "release-v2");

  const { stderr, exitCode } = await runBun(project, cache, {}, "update", "dep");
  expect(stderr).not.toContain("error:");
  expect(await installedVersionOf(project, "dep")).toBe("release-v2");
  expect(exitCode).toBe(0);
});

test.concurrent("bun update leaves the lockfile alone when the upstream repository has not moved", async () => {
  using dir = tempDir("git-dep-update-noop", {});
  const root = String(dir);
  await using server = serveStatic(root);
  const { project, cache } = await installedFromBranch(root, server.port!, "main");

  const lockfile = await Bun.file(join(project, "bun.lock")).text();
  const { stderr, exitCode } = await runBun(project, cache, {}, "update");
  expect(stderr).not.toContain("error:");
  expect(await installedVersionOf(project, "dep")).toBe("main");
  expect(await Bun.file(join(project, "bun.lock")).text()).toBe(lockfile);
  expect(exitCode).toBe(0);
});

// A plain `bun install` also refreshes the clone if the cache doesn't have a checkout of the locked commit. That moves
// refs in the clone, but never what bun.lock pins.
for (const linker of ["hoisted", "isolated"] as const) {
  test.concurrent(`bun install keeps the locked commit after the upstream branch moves (${linker})`, async () => {
    using dir = tempDir(`git-dep-install-pinned-${linker}`, {});
    const root = String(dir);
    await using server = serveStatic(root);
    const { bare, project, cache } = await installedFromBranch(root, server.port!, "main");

    await moveBranch(bare, "main", "main-v2");
    dropCheckouts(project, cache);

    const lockfile = await Bun.file(join(project, "bun.lock")).text();
    const { stderr, exitCode } = await runInstall(project, cache, {}, `--linker=${linker}`);
    expect(stderr).not.toContain("error:");
    expect(await installedVersionOf(project, "dep")).toBe("main");
    expect(await Bun.file(join(project, "bun.lock")).text()).toBe(lockfile);
    expect(exitCode).toBe(0);
  });
}

// `refs/heads/release/1.0` cannot exist beside the clone's stale `refs/heads/release`:
// without `--prune` every later fetch of the repository fails.
test.concurrent("bun install survives an upstream branch renamed into a nested name", async () => {
  using dir = tempDir("git-dep-renamed-branch", {});
  const root = String(dir);
  await using server = serveStatic(root);
  const { bare, project, cache } = await installedFromBranch(root, server.port!, "release");

  await git(bare, "branch", "-m", "release", "release/1.0");
  await git(bare, "update-server-info");
  dropCheckouts(project, cache);

  const { stderr, exitCode } = await runInstall(project, cache, {});
  expect(stderr).not.toContain("error:");
  expect(await installedVersionOf(project, "dep")).toBe("release");
  expect(exitCode).toBe(0);
});

// issues #11548, #18947. The tagged commit is on no branch, so following the tags
// of fetched branches cannot be what makes it visible.
test.concurrent("bun install resolves a tag pushed after the repository was cached", async () => {
  using dir = tempDir("git-dep-new-tag", {});
  const root = String(dir);
  await using server = serveStatic(root);
  const { bare, project, cache, repoUrl } = await installedFromBranch(root, server.port!, "main");

  await commitTo(bare, [
    { ref: "refs/tags/v2", from: "refs/heads/main", message: "v2", files: { "index.js": indexJs("main-v2") } },
  ]);
  writeProject(root, { dep: `${repoUrl}#v2` });

  const { stderr, exitCode } = await runInstall(project, cache, {});
  expect(stderr).not.toContain("error:");
  expect(await installedVersionOf(project, "dep")).toBe("main-v2");
  expect(exitCode).toBe(0);
});

// issue #15336
test.concurrent("bun install resolves a branch created after the repository was cached", async () => {
  using dir = tempDir("git-dep-new-branch", {});
  const root = String(dir);
  await using server = serveStatic(root);
  const { bare, project, cache, repoUrl } = await installedFromBranch(root, server.port!, "main");

  await commitTo(bare, [
    {
      ref: "refs/heads/release/2.0",
      from: "refs/heads/main",
      message: "release-2.0",
      files: { "index.js": indexJs("release-2.0") },
    },
  ]);
  writeProject(root, { dep: `${repoUrl}#release/2.0` });

  const { stderr, exitCode } = await runInstall(project, cache, {});
  expect(stderr).not.toContain("error:");
  expect(await installedVersionOf(project, "dep")).toBe("release-2.0");
  expect(exitCode).toBe(0);
});

// Only a forcing refspec lets a tag that was moved upstream land in the clone.
test.concurrent("bun update follows a tag that was moved upstream", async () => {
  using dir = tempDir("git-dep-moved-tag", {});
  const root = String(dir);
  await using server = serveStatic(root);
  const { bare, project, cache } = await installedFromBranch(root, server.port!, "main", { tag: "v1" });

  // It has no parent, so it isn't a fast-forward of the old tag.
  await commitTo(bare, [{ ref: "refs/tags/v1-moved", message: "v1", files: packageFiles("dep", "main-v2") }]);
  await git(bare, "tag", "-f", "v1", "v1-moved");
  await git(bare, "update-server-info");

  const { stderr, exitCode } = await runBun(project, cache, {}, "update");
  expect(stderr).not.toContain("error:");
  expect(await installedVersionOf(project, "dep")).toBe("main-v2");
  expect(exitCode).toBe(0);
});

// HEAD of the clone names the branch that was the default when it was made, and no
// fetch moves it. A dependency without a committish, or with `#HEAD`, means the remote's
// HEAD of today.
test.concurrent.each([
  { what: "renames its default branch", branch: ["-m", "master", "main"], ref: "" },
  { what: "renames its default branch", branch: ["-m", "master", "main"], ref: "#HEAD" },
  { what: "makes a new branch the default and keeps the old one", branch: ["main", "master"], ref: "" },
  { what: "makes a new branch the default and keeps the old one", branch: ["main", "master"], ref: "#HEAD" },
])("a cached repository follows an upstream that $what (ref: '$ref')", async ({ branch, ref }) => {
  using dir = tempDir("git-dep-default-branch", {});
  const root = String(dir);
  await using server = serveStatic(root);
  const { bare, cache, repoUrl } = await installedFromBranch(root, server.port!, "master", {
    committish: ref.slice(1),
  });

  await git(bare, "branch", ...branch);
  await git(bare, "symbolic-ref", "HEAD", "refs/heads/main");
  await moveBranch(bare, "main", "main-v2");

  const project = writeProject(join(root, "second"), { dep: repoUrl + ref });
  const { stderr, exitCode } = await runInstall(project, cache, {});
  expect(stderr).not.toContain("error:");
  expect(await installedVersionOf(project, "dep")).toBe("main-v2");
  expect(exitCode).toBe(0);
});

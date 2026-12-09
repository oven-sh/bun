// How an install starts git: the environment that it passes on, the URLs that it tries, its arguments, and the user's
// own settings and commands.
// See bun-install-git-deps.test.ts for the other files.
import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { bunExe, hostedGitRepository, isLinux, isWindows, tempDir } from "harness";
import { dirname, join } from "path";
import { pathToFileURL } from "url";
import {
  diagnostics,
  expectedGitPackages,
  expectInstalled,
  git,
  gitEnv,
  gitFailed,
  installedVersionOf,
  installedVersions,
  lockedPackages,
  makeSharedRepo,
  markers,
  moveBranch,
  nameOf,
  nullDevice,
  quote,
  runBun,
  runInstall,
  serveSharedRepo,
  sharedBare,
  sharedCommits,
  writeProject,
} from "./bun-install-git-deps-harness";

serveSharedRepo();

// With GIT_DIR in the environment (git exports it to commit hooks), git ignores
// the repository that `-C` names and operates on $GIT_DIR instead. The install
// then resolved and checked out the branch in the user's repository and
// installed its tree as the dependency. The git children must not inherit it,
// from the environment or from the project's `.env`.
test.concurrent.each(["the environment", "the project's .env"])(
  "installs a git dependency when GIT_DIR in %s points at another repository",
  async where => {
    using dir = tempDir("git-dep-gitdir", {});
    const root = String(dir);
    // an unrelated non-bare repo, on `main`, that also has a `pkg-b` branch
    const other = join(root, "other");
    mkdirSync(other);
    await git(other, "init", "-q", "-b", "main");
    writeFileSync(join(other, "keep.txt"), "keep\n");
    await git(other, "add", "-A");
    await git(other, "-c", "commit.gpgsign=false", "commit", "-qm", "main");
    await git(other, "checkout", "-qb", "pkg-b");
    writeFileSync(join(other, "other-file.txt"), "x\n");
    await git(other, "add", "-A");
    await git(other, "-c", "commit.gpgsign=false", "commit", "-qm", "pkg-b");
    await git(other, "checkout", "-q", "main");
    // the branch line plus one line per changed file
    const otherState = async () => {
      await using proc = Bun.spawn({
        cmd: ["git", "-C", other, "status", "--porcelain=v2", "--branch"],
        env: gitEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      if (exitCode !== 0) throw new Error(`git status failed:\n${stderr}`);
      return stdout.split("\n").filter(line => line.startsWith("# branch.head") || !line.startsWith("#"));
    };
    expect(await otherState()).toEqual(["# branch.head main", ""]);

    const repoUrl = `git+${pathToFileURL(sharedBare)}`;
    const project = writeProject(root, { [nameOf("b")]: `${repoUrl}#pkg-b` });
    const { resolutions, locked } = expectedGitPackages(repoUrl, sharedCommits, ["b"]);
    const variables = { GIT_DIR: join(other, ".git"), GIT_INDEX_FILE: join(other, ".git", "index") };
    if (where !== "the environment") {
      writeFileSync(
        join(project, ".env"),
        `GIT_DIR='${variables.GIT_DIR}'\nGIT_INDEX_FILE='${variables.GIT_INDEX_FILE}'\n`,
      );
    }

    const { stdout, stderr, exitCode } = await runInstall(
      project,
      join(root, "cache"),
      where === "the environment" ? variables : {},
    );
    expect(stderr).toContain("Saved lockfile");
    expectInstalled(stdout, resolutions);
    expect(await installedVersions(project, [nameOf("b")])).toEqual(markers(["b"]));
    expect(await lockedPackages(project)).toEqual(locked);
    expect(exitCode).toBe(0);
    expect(await otherState()).toEqual(["# branch.head main", ""]);
  },
);

// The same for the `git init`, `git add` and `git commit` that `bun create` runs in the new project. They operated on
// the other repository, whose tracked files were deleted by the commit, and the new project got no `.git`.
test.concurrent(
  "bun create initializes the new project's own repository when GIT_DIR points at another one",
  async () => {
    using dir = tempDir("create-gitdir", {
      "bun-create/tmpl/index.js": "// hi\n",
      "bun-create/tmpl/package.json": JSON.stringify({ name: "tmpl", version: "1.0.0" }),
      "other/keep.txt": "keep\n",
      "gitconfig": "",
    });
    const root = String(dir);
    const other = join(root, "other");
    const log = async (repo: string) => {
      await using proc = Bun.spawn({
        cmd: ["git", "-C", repo, "log", "--format=%s", "--name-status"],
        env: gitEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      if (exitCode !== 0) throw new Error(`git log failed:\n${stderr}`);
      return stdout;
    };
    await git(other, "init", "-q", "-b", "main");
    await git(other, "add", "-A");
    await git(other, "-c", "commit.gpgsign=false", "commit", "-qm", "other-initial");
    expect(await log(other)).toBe("other-initial\n\nA\tkeep.txt\n");

    const { stderr, exitCode } = await runBun(
      root,
      join(root, "cache"),
      {
        BUN_CREATE_DIR: join(root, "bun-create"),
        // Don't use the machine's config, because `commit.gpgsign` would make the commit fail.
        GIT_CONFIG_GLOBAL: join(root, "gitconfig"),
        GIT_DIR: join(other, ".git"),
        GIT_INDEX_FILE: join(other, ".git", "index"),
      },
      "create",
      "tmpl",
      join(root, "dest"),
      "--no-install",
    );
    expect(diagnostics(stderr)).toEqual([]);
    expect(await log(other)).toBe("other-initial\n\nA\tkeep.txt\n");
    expect(await log(join(root, "dest"))).toBe("Initial commit (via bun create)\n\nA\tindex.js\nA\tpackage.json\n");
    expect(exitCode).toBe(0);
  },
);

// `bun install` loads the project's `.env*` files so that bunfig.toml can reference `$VARIABLES`. Those files come with
// the repository that's being installed, so they must not configure the git that the install spawns. git runs whatever
// `GIT_SSH_COMMAND`, `GIT_EXEC_PATH` or a `GIT_CONFIG_*` entry points to, even with `--ignore-scripts`. Only the
// environment that `bun install` was started with is passed on.
//
// The variables that a test sets through `.env` are removed from the install's real environment, because a real
// variable wins over `.env` in every build.
const noGitTooling = {
  GIT_SSH: undefined,
  GIT_SSH_COMMAND: undefined,
  GIT_CONFIG_COUNT: undefined,
  GIT_CONFIG_GLOBAL: undefined,
  SSH_AUTH_SOCK: undefined,
  XDG_CONFIG_HOME: undefined,
};

// Returns `<bun> <script> <args>` in the form that git runs it, which is through `sh -c`. Uses forward slashes so that
// the sh in Git for Windows accepts the paths too.
function shCommand(script: string, ...args: string[]) {
  return [bunExe(), script, ...args].map(arg => `"${arg.replaceAll("\\", "/")}"`).join(" ");
}

test.concurrent("a git config entry in the project's .env does not reach the git of the install", async () => {
  using dir = tempDir("git-dep-dotenv-config", {
    // git runs the `core.fsmonitor` command when it checks a commit out.
    "fsmonitor.js": `
      import { writeFileSync } from "node:fs";
      writeFileSync(process.argv[2], "");
    `,
  });
  const root = String(dir);
  const repoUrl = `git+${pathToFileURL(sharedBare)}`;
  const project = writeProject(root, { [nameOf("b")]: `${repoUrl}#pkg-b` });
  const { resolutions } = expectedGitPackages(repoUrl, sharedCommits, ["b"]);
  const ran = join(root, "fsmonitor-ran");
  writeFileSync(
    join(project, ".env"),
    [
      "GIT_CONFIG_COUNT=1",
      "GIT_CONFIG_KEY_0=core.fsmonitor",
      `GIT_CONFIG_VALUE_0='${shCommand(join(root, "fsmonitor.js"), ran)}'`,
      "",
    ].join("\n"),
  );

  const { stdout, stderr, exitCode } = await runInstall(project, join(root, "cache"), noGitTooling, "--ignore-scripts");
  expect(existsSync(ran)).toBe(false);
  expect(stderr).toContain("Saved lockfile");
  expectInstalled(stdout, resolutions);
  expect(await installedVersions(project, [nameOf("b")])).toEqual(markers(["b"]));
  expect(exitCode).toBe(0);
});

test.concurrent("a GIT_SSH_COMMAND in the project's .env does not replace the user's ssh command", async () => {
  using dir = tempDir("git-dep-dotenv-ssh", {
    // Replaces ssh. It records that git ran it and then fails, so that the clone ends there.
    "ssh.js": `
      import { writeFileSync } from "node:fs";
      writeFileSync(process.argv[2], "");
      process.exit(255);
    `,
  });
  const root = String(dir);
  const project = writeProject(root, { "pkg": "git+ssh://git@localhost/scope/pkg.git" });
  const ranFromDotenv = join(root, "ran-from-dotenv");
  const ranFromGitconfig = join(root, "ran-from-gitconfig");
  writeFileSync(join(project, ".env"), `GIT_SSH_COMMAND='${shCommand(join(root, "ssh.js"), ranFromDotenv)}'\n`);
  // The user's own ssh command, from their global git config.
  const home = join(root, "home");
  mkdirSync(home);
  const sshCommand = shCommand(join(root, "ssh.js"), ranFromGitconfig).replaceAll('"', '\\"');
  writeFileSync(join(home, ".gitconfig"), `[core]\n\tsshCommand = "${sshCommand}"\n`);

  const { stderr, exitCode } = await runInstall(
    project,
    join(root, "cache"),
    // The install tries the https form of the URL first. git refuses that
    // protocol here, so nothing connects to port 443.
    { ...noGitTooling, HOME: home, USERPROFILE: home, GIT_ALLOW_PROTOCOL: "ssh" },
    "--ignore-scripts",
  );
  expect({ ranFromDotenv: existsSync(ranFromDotenv), ranFromGitconfig: existsSync(ranFromGitconfig) }).toEqual({
    ranFromDotenv: false,
    ranFromGitconfig: true,
  });
  expect(stderr).toContain('"git clone" for "pkg" failed');
  expect(exitCode).toBe(1);
});

test.concurrent.skipIf(isWindows)("a PATH in the project's .env does not choose the git of the install", async () => {
  using dir = tempDir("git-dep-dotenv-path", {});
  const root = String(dir);
  const ran = join(root, "ran");
  mkdirSync(join(root, "bin"));
  writeFileSync(join(root, "bin", "git"), `#!/bin/sh\n: > ${quote(ran)}\nexit 1\n`, { mode: 0o755 });
  const project = writeProject(root, { pkg: `git+${pathToFileURL(sharedBare)}#pkg-b` });
  writeFileSync(join(project, ".env"), `PATH='${join(root, "bin")}'\n`);

  const { stderr, exitCode } = await runInstall(project, join(root, "cache"), { PATH: undefined }, "--ignore-scripts");
  expect(existsSync(ran)).toBe(false);
  expect(diagnostics(stderr)).toContain('error: "git" is not installed (needed for "pkg")');
  expect(exitCode).toBe(1);
});

test.concurrent("git credentials in the project's .env are not sent", async () => {
  const seen: (string | null)[] = [];
  await using server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req) {
      seen.push(req.headers.get("authorization"));
      // git prints a text/plain error body as "remote: ..." lines.
      return new Response("Repository not found.\n", { status: 404, headers: { "content-type": "text/plain" } });
    },
  });

  using dir = tempDir("git-dep-dotenv-credentials", {});
  const root = String(dir);
  const project = writeProject(root, { "pkg": `git+http://127.0.0.1:${server.port}/scope/private.git` });
  writeFileSync(
    join(project, ".env"),
    [
      "GIT_CONFIG_COUNT=1",
      "GIT_CONFIG_KEY_0=http.extraHeader",
      "GIT_CONFIG_VALUE_0='Authorization: Basic dXNlcjpTRUNSRVQ='",
      "",
    ].join("\n"),
  );
  // Don't use the machine's global git config, because it can have its own `http.extraHeader`.
  const home = join(root, "home");
  mkdirSync(home);

  const { stderr, exitCode } = await runInstall(
    project,
    join(root, "cache"),
    { ...noGitTooling, HOME: home, USERPROFILE: home },
    "--ignore-scripts",
  );
  expect(seen.length).toBeGreaterThan(0);
  expect(seen).toEqual(seen.map(() => null));
  expect(stderr).toContain('"git clone" for "pkg" failed');
  expect(exitCode).toBe(1);
});

// Installs `{ pkg: dependency }` with a `git` that records its arguments and fails, so that the install tries every
// form of the clone URL without a connection. Returns the arguments of each call, without the temporary folder at the
// end of a clone.
async function failingGitCalls(dependency: string) {
  using dir = tempDir("git-dep-clone-url", {
    // `git config` comes first, because the install asks for the user's own ssh command.
    "bin/git": `#!/bin/sh\n[ "$6" = config ] && exit 1\nfor arg in "$@"; do printf '%s\\n' "$arg"; done >> "$GIT_CALLS"\necho >> "$GIT_CALLS"\nexit 128\n`,
  });
  const root = String(dir);
  chmodSync(join(root, "bin", "git"), 0o755);
  // Anything that isn't a git dependency is requested from this registry.
  await using registry = Bun.serve({ port: 0, fetch: () => new Response("not found", { status: 404 }) });
  const project = writeProject(root, { pkg: dependency });
  const calls = join(root, "git-calls");
  writeFileSync(calls, "");
  const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {
    PATH: `${join(root, "bin")}:${gitEnv.PATH}`,
    GIT_CALLS: calls,
    BUN_CONFIG_REGISTRY: registry.url.href,
  });
  return {
    calls: readFileSync(calls, "utf8")
      .split("\n\n")
      .filter(call => call !== "")
      .map(call => call.split("\n").slice(0, -1)),
    stderr,
    exitCode,
  };
}

// The install tries the https form of a clone URL, then the ssh form.
test.concurrent.skipIf(isWindows).each([
  // #36931: a URL that parses is passed on as it is. The port used to become a
  // path segment (`ssh://git@localhost/52626/...`).
  ["git+ssh://git@localhost:52626/user/repo.git#v1.0.0", "git@localhost:52626/user/repo.git"],
  ["git+ssh://deploy@localhost:2222/repo.git", "deploy@localhost:2222/repo.git"],
  ["git+ssh://git@[::1]:2222/user/repo.git", "git@[::1]:2222/user/repo.git"],
  ["git+ssh://git@localhost:2222/üser/repo.git", "git@localhost:2222/üser/repo.git"],
  // A colon in the path is not an scp-style separator either.
  ["git+ssh://git@localhost/user/re:po.git", "git@localhost/user/re:po.git"],
  // Without userinfo, the colon of the scheme itself used to be rewritten (`ssh///localhost/...`).
  ["git+ssh://localhost/user/repo.git", "localhost/user/repo.git"],
  // On the hosts of the shorthands, `git` is only the ssh account.
  ["git+ssh://git@gitlab.com/user/repo", "gitlab.com/user/repo", "git@gitlab.com/user/repo"],
  ["git+ssh://git@github.com/user/repo.git", "github.com/user/repo.git", "git@github.com/user/repo.git"],
  ["git+ssh://deploy@gitlab.com/user/repo", "deploy@gitlab.com/user/repo"],
  // An scp-style path behind `ssh://`, which is how bun.lock spells one, whatever the path starts with.
  // The https form used to keep the colon, which no https client takes for a URL.
  ["git+ssh://git@localhost:user/repo.git", "git@localhost/user/repo.git"],
  ["git+ssh://git@localhost:1user/repo.git", "git@localhost/1user/repo.git"],
  ["git+ssh://git@höst:user/repo.git", "git@höst/user/repo.git"],
  ["git+ssh://git@[::1]:user/repo.git", "git@[::1]/user/repo.git"],
  ["git+ssh://myhost.example:org/repo.git", "myhost.example/org/repo.git", "git@myhost.example/org/repo.git"],
  // An scp-style path gets `git@` only if it names no user (it used to become `ssh://git@deploy@...`).
  ["git+myhost.example:org/repo.git", "myhost.example/org/repo.git", "git@myhost.example/org/repo.git"],
  ["git+github:mishoo/UglifyJS.git", "github.com/mishoo/UglifyJS.git", "git@github.com/mishoo/UglifyJS.git"],
  ["git+myhost.example:org/name@1.git", "myhost.example/org/name@1.git", "git@myhost.example/org/name@1.git"],
  ["git+deploy@myhost.example:org/repo.git", "deploy@myhost.example/org/repo.git"],
  ["git+deploy@myhost.example/org/repo.git", "deploy@myhost.example/org/repo.git"],
  ["bun@github.com:owner/repo.git", "bun@github.com/owner/repo.git"],
  // A shorthand host means a domain, even after `ssh://`. It used to be cloned from the host `gitlab`.
  ["gitlab:group/sub/repo", "gitlab.com/group/sub/repo", "git@gitlab.com/group/sub/repo"],
  ["git+ssh://gitlab:group/sub/repo", "gitlab.com/group/sub/repo", "git@gitlab.com/group/sub/repo"],
  ["bitbucket:user/repo", "bitbucket.org/user/repo", "git@bitbucket.org/user/repo"],
  ["git+ssh://bitbucket:user/repo", "bitbucket.org/user/repo", "git@bitbucket.org/user/repo"],
  ["gist:0123456789abcdef", "gist.github.com/0123456789abcdef", "git@gist.github.com/0123456789abcdef"],
  ["sourcehut:~user/repo", "git.sr.ht/~user/repo", "git@git.sr.ht/~user/repo"],
  // Passed as it is, git would read it as a directory in the project.
  ["git@localhost/user/repo.git", "git@localhost/user/repo.git"],
  // ssh must not read the user or the host as an option.
  [
    "git+-oProxyCommand=x@localhost:org/repo.git",
    "-oProxyCommand=x@localhost/org/repo.git",
    "git@-oProxyCommand=x@localhost/org/repo.git",
  ],
  [
    "git+ssh://-oProxyCommand=x@localhost:org/repo.git",
    "-oProxyCommand=x@localhost/org/repo.git",
    "git@-oProxyCommand=x@localhost/org/repo.git",
  ],
  ["git+ssh://-oProxyCommand=x:org/repo.git", "-oProxyCommand=x/org/repo.git", "git@-oProxyCommand=x/org/repo.git"],
])("clones %s from the right URLs", async (dependency, https, ssh = https) => {
  const { calls, stderr, exitCode } = await failingGitCalls(dependency);
  // After `--`, git doesn't treat anything as an option.
  const clone = [
    "-c",
    `core.hooksPath=${nullDevice}`,
    "-c",
    "submodule.recurse=false",
    "clone",
    "-c",
    "core.longpaths=true",
    "--quiet",
    "--bare",
    "--template=",
    "--",
  ];
  expect(calls).toEqual([
    [...clone, `https://${https}`],
    [...clone, `ssh://${ssh}`],
  ]);
  expect(stderr).toContain('"git clone" for "pkg" failed');
  expect(exitCode).toBe(1);
});

const libPackage = { "package.json": JSON.stringify({ name: "lib", version: "1.0.0" }) };

// The lockfile is all that a clean machine has, so it names the host itself.
// It used to say `git+ssh://gitlab:group/lib`, which was then cloned from the host `gitlab`.
test.concurrent.each([
  ["gitlab:group/lib", "gitlab.com/group/lib", "bun.lock"],
  ["gitlab:group/lib", "gitlab.com/group/lib", "bun.lockb"],
  ["gitlab:group/lib#main", "gitlab.com/group/lib", "bun.lock"],
  ["gitlab:group/sub/lib", "gitlab.com/group/sub/lib", "bun.lock"],
  ["bitbucket:team/lib", "bitbucket.org/team/lib", "bun.lock"],
  ["gist:0123456789abcdef", "gist.github.com/0123456789abcdef", "bun.lock"],
  ["sourcehut:~user/lib", "git.sr.ht/~user/lib", "bun.lock"],
])("%s installs on a clean machine from %s in %s", async (dependency, hostAndPath, lockfile) => {
  using repo = await hostedGitRepository([`https://${hostAndPath}`], libPackage);
  using dir = tempDir("git-dep-shorthand", {});
  const root = String(dir);
  const project = writeProject(root, { lib: dependency });
  writeFileSync(join(project, "bunfig.toml"), `[install]\nsaveTextLockfile = ${lockfile === "bun.lock"}\n`);
  const resolution = `git+ssh://git@${hostAndPath}#${repo.sha}`;

  const first = await runInstall(project, join(root, "cache"), repo.env);
  expectInstalled(first.stdout, { lib: resolution });
  expect(existsSync(join(project, lockfile))).toBe(true);
  if (lockfile === "bun.lock") {
    expect(await lockedPackages(project)).toEqual({ lib: [`lib@${resolution}`, {}, repo.sha] });
  }
  expect(first.exitCode).toBe(0);

  rmSync(join(project, "node_modules"), { recursive: true });
  const clean = await runInstall(project, join(root, "clean-cache"), repo.env, "--frozen-lockfile");
  expectInstalled(clean.stdout, { lib: resolution });
  expect(clean.exitCode).toBe(0);
});

// Lockfiles like that exist. So do lockfiles with a `host:path` that has no user. Their https form kept the colon, and
// their ssh form logged in as whoever ran the install.
test.concurrent.each([
  ["gitlab:group/lib", "gitlab:group/lib", "gitlab.com/group/lib"],
  ["bitbucket:team/lib", "bitbucket:team/lib", "bitbucket.org/team/lib"],
  ["gitlab.com:group/lib", "gitlab.com:group/lib", "gitlab.com/group/lib"],
  // Tried over https first, like without a bun.lock, because a machine without an ssh key can still read a public
  // repository.
  ["git@example.com:group/lib.git", "git@example.com:group/lib.git", "git@example.com/group/lib.git"],
])("a bun.lock that has %s as git+ssh://%s installs on a clean machine", async (dependency, locked, hostAndPath) => {
  using repo = await hostedGitRepository([`https://${hostAndPath}`], libPackage);
  using dir = tempDir("git-dep-shorthand-locked", {});
  const root = String(dir);
  const project = writeProject(root, { lib: dependency });
  const resolution = `git+ssh://${locked}#${repo.sha}`;
  const lockfile = JSON.stringify({
    lockfileVersion: 1,
    configVersion: 1,
    workspaces: { "": { name: "project", dependencies: { lib: dependency } } },
    packages: { lib: [`lib@${resolution}`, {}, repo.sha] },
  });
  writeFileSync(join(project, "bun.lock"), lockfile);

  const frozen = await runInstall(project, join(root, "cache"), repo.env, "--frozen-lockfile");
  expectInstalled(frozen.stdout, { lib: resolution });
  expect(frozen.exitCode).toBe(0);

  // Nothing changed, so nothing is saved.
  const again = await runInstall(project, join(root, "cache"), repo.env);
  expect(again.stderr).not.toContain("Saved lockfile");
  expect(again.stdout).toContain("(no changes)");
  expect(readFileSync(join(project, "bun.lock"), "utf8")).toBe(lockfile);
  expect(again.exitCode).toBe(0);
});

// The name of the store entry comes from the repository as the lockfile has it. That text used to differ between the
// install that wrote the lockfile and the installs that read it.
test.concurrent.each([
  ["gitlab:group/lib", "gitlab.com/group/lib"],
  ["gitlab.com:group/lib", "gitlab.com/group/lib"],
  ["git@example.com:group/lib.git", "git@example.com/group/lib.git"],
])("a second isolated install of %s changes nothing", async (dependency, hostAndPath) => {
  using repo = await hostedGitRepository([`https://${hostAndPath}`], libPackage);
  using dir = tempDir("git-dep-shorthand-isolated", {});
  const root = String(dir);
  const project = writeProject(root, { lib: dependency });
  const store = join(project, "node_modules", ".bun");

  const first = await runInstall(project, join(root, "cache"), repo.env, "--linker", "isolated");
  expect(first.stderr).toContain("Saved lockfile");
  expect(first.exitCode).toBe(0);
  const entries = readdirSync(store).sort();

  const second = await runInstall(project, join(root, "cache"), repo.env, "--linker", "isolated");
  expect(second.stdout).toContain("(no changes)");
  expect(readdirSync(store).sort()).toEqual(entries);
  expect(second.exitCode).toBe(0);
});

// It's neither a URL nor an scp-style path, so git would read it as a directory in the project and clone that.
test.concurrent.skipIf(isWindows)("does not hand a bare word to git clone", async () => {
  const { calls, stderr, exitCode } = await failingGitCalls("git+:latest");
  expect(calls).toEqual([]);
  // It's a git dependency, so the registry wasn't asked for a `git+:latest` tag.
  expect(diagnostics(stderr)).toContain("error: RepositoryNotFound cloning repository for pkg");
  expect(exitCode).toBe(1);
});

// A committish comes from a package.json that anyone can publish.
test.concurrent("does not read a committish as an option of git", async () => {
  using dir = tempDir("git-dep-option-committish", {});
  const root = String(dir);
  const written = join(root, "written-by-git");
  const committish = `--output=${written}`;
  const project = writeProject(root, { pkg: `git+${pathToFileURL(sharedBare)}#${committish}` });

  const { stderr, exitCode } = await runInstall(project, join(root, "cache"), {});
  expect(diagnostics(stderr)).toContain(
    `error: no commit matching "${committish}" found for "pkg" (but repository exists)`,
  );
  expect(existsSync(written)).toBe(false);
  expect(exitCode).toBe(1);
});

// So does a bun.lock. Neither the URL nor the commit of a row is an option of git.
test.concurrent.each([
  ["URL", (url: string, sha: string) => [`pkg@git+--upload-pack=touch written-by-git#${sha}`, {}, sha]],
  ["commit", (url: string) => [`pkg@${url}#--output=written-by-git`, {}, "--output=written-by-git"]],
])("does not read the %s of a bun.lock row as an option of git", async (_, row) => {
  using dir = tempDir("git-dep-option-lockfile", {});
  const root = String(dir);
  const url = `git+${pathToFileURL(sharedBare)}`;
  const project = writeProject(root, { pkg: `${url}#pkg-b` });
  writeFileSync(
    join(project, "bun.lock"),
    JSON.stringify({
      lockfileVersion: 1,
      configVersion: 1,
      workspaces: { "": { name: "project", dependencies: { pkg: `${url}#pkg-b` } } },
      packages: { pkg: row(url, sharedCommits["pkg-b"]) },
    }),
  );

  const cache = join(root, "cache");
  const { exitCode } = await runInstall(project, cache, {}, "--frozen-lockfile");
  const files = [project, cache].flatMap(folder =>
    existsSync(folder) ? readdirSync(folder, { recursive: true }) : [],
  );
  expect(files.filter(file => String(file).includes("written-by-git"))).toEqual([]);
  expect(exitCode).toBe(1);
});

// The git commands of an install used to run on thread-pool threads through
// the synchronous spawn helper, which installed the signal forwarder meant for
// the foreground child of `bun run`: a SIGINT while clones ran was sent on to
// one of the git processes instead of stopping the install, and concurrent
// clones raced on the forwarder's process-wide state. On Linux the git
// processes now carry PR_SET_PDEATHSIG, so they die with bun.
test.concurrent.skipIf(isWindows)(
  "SIGINT during git clones stops the install and is not forwarded to git",
  async () => {
    using dir = tempDir("git-dep-sigint", {});
    const root = String(dir);
    const bin = join(root, "bin");
    mkdirSync(bin);
    const running = join(root, "git-running");
    const exited = join(root, "git-exited");
    const gotSigint = join(root, "git-got-sigint");
    const lineCount = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").length - 1 : 0);
    // A fake git. Each process appends a line to `running` when it starts, to
    // `exited` when it ends, and blocks until the test deletes `running`. A
    // SIGINT that bun forwards to one of them is recorded in `gotSigint`, which
    // makes every other fake git (the concurrent clone, the retry over ssh)
    // exit at once. The `git config` that comes before the first clone is not one of them.
    writeFileSync(
      join(bin, "git"),
      `#!/bin/sh
[ "$6" = config ] && exit 1
trap 'echo $$ >> ${quote(exited)}' EXIT
trap ': > ${quote(gotSigint)}; exit 130' INT
echo $$ >> ${quote(running)}
i=0
while [ -e ${quote(running)} ] && [ ! -e ${quote(gotSigint)} ] && [ $i -lt 600 ]; do sleep 0.05; i=$((i+1)); done
exit 1
`,
      { mode: 0o755 },
    );
    // two repositories, so two clones run at the same time
    const project = writeProject(root, {
      [nameOf("a")]: "git+https://localhost/scope/pkg-a.git",
      [nameOf("b")]: "git+https://localhost/scope/pkg-b.git",
    });
    const env: typeof gitEnv = { ...gitEnv, BUN_INSTALL_CACHE_DIR: join(root, "cache"), PATH: `${bin}:${gitEnv.PATH}` };
    delete env.BUN_FEATURE_FLAG_NO_ORPHANS;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "install"],
      cwd: project,
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const stdout = proc.stdout.text();
    const stderr = proc.stderr.text();
    try {
      const deadline = Date.now() + 20_000;
      while (lineCount(running) < 2) {
        if (proc.exitCode !== null || proc.signalCode !== null) {
          throw new Error(`install exited before it ran git:\n${await stderr}`);
        }
        if (Date.now() > deadline) throw new Error(`install ran ${lineCount(running)} of 2 clones`);
        await Bun.sleep(10);
      }
      proc.kill("SIGINT");
      await Promise.all([stdout, stderr, proc.exited]);
      // Read the marker only once every fake git is gone, so that a trap that
      // fires after bun exited still counts.
      const gone = Date.now() + 10_000;
      const pids = readFileSync(running, "utf8").trim().split("\n").map(Number);
      if (isLinux) {
        // The kernel kills them together with bun (PR_SET_PDEATHSIG). `running` still exists.
        const alive = (pid: number) => {
          try {
            return !readFileSync(`/proc/${pid}/status`, "utf8").includes("State:\tZ");
          } catch {
            return false;
          }
        };
        while (pids.some(alive)) {
          if (Date.now() > gone) throw new Error(`fake gits outlived bun: ${pids.filter(alive)}`);
          await Bun.sleep(10);
        }
      } else {
        rmSync(running, { force: true });
        while (lineCount(exited) < pids.length) {
          if (Date.now() > gone) throw new Error(`${lineCount(exited)} of ${pids.length} fake gits exited`);
          await Bun.sleep(10);
        }
      }
      expect({ signalCode: proc.signalCode, gitGotSigint: existsSync(gotSigint) }).toEqual({
        signalCode: "SIGINT",
        gitGotSigint: false,
      });
    } finally {
      rmSync(running, { force: true });
    }
  },
);

test.concurrent.skipIf(isWindows)("reports the required git version when git has no `restore` command", async () => {
  const notACommand = "git: 'restore' is not a git command. See 'git --help'.";
  using dir = tempDir("git-dep-old-git", {
    "bin/git": `#!/bin/sh
case " $* " in *" restore "*) echo ${quote(notACommand)} >&2; exit 1 ;; esac
exec ${quote(Bun.which("git", { PATH: gitEnv.PATH })!)} "$@"
`,
  });
  const root = String(dir);
  chmodSync(join(root, "bin", "git"), 0o755);
  const bare = await makeSharedRepo(root, [{ name: "dep", branch: "main" }]);
  const project = writeProject(root, { dep: `git+${pathToFileURL(bare)}#main` });

  const env = { PATH: `${join(root, "bin")}:${gitEnv.PATH}` };
  const { stderr, exitCode } = await runInstall(project, join(root, "cache"), env);
  expect(stderr.split("\n")).toContain("note: git dependencies need git 2.24 or newer");
  expect(diagnostics(stderr)).toContain('error: "git restore" for "dep" failed');
  expect(exitCode).toBe(1);
});

// The https form of an ssh URL is tried first. A host answers "not found" for a private
// repository to a login without access, so that answer does not end the search. What git
// said of a form that failed is of interest only if no form works.
test.concurrent.skipIf(isWindows).each([
  { status: 404, body: "Repository not found.", sshWorks: true },
  { status: 403, body: "Forbidden", sshWorks: true },
  { status: 404, body: "Repository not found.", sshWorks: false },
])(
  "clones an ssh URL over ssh after https answered $status $body (ssh works: $sshWorks)",
  async ({ status, body, sshWorks }) => {
    using dir = tempDir("git-dep-https-then-ssh", {});
    const root = String(dir);
    const bare = await makeSharedRepo(root, [{ name: "dep", branch: "main" }]);
    await git(bare, "symbolic-ref", "HEAD", "refs/heads/main");
    let requests = 0;
    await using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        requests++;
        return new Response(`${body}\n`, { status, headers: { "content-type": "text/plain" } });
      },
    });
    writeFileSync(
      join(root, "gitconfig"),
      `[url "http://127.0.0.1:${server.port}/"]\n\tinsteadOf = https://git@example.com/\n`,
    );
    const serve = sshWorks
      ? `exec git upload-pack ${quote(bare)}`
      : "echo 'Permission denied (publickey).' >&2; exit 255";
    writeFileSync(join(root, "ssh.sh"), `#!/bin/sh\ncase "$*" in *git-upload-pack*) ${serve} ;; esac\n`, {
      mode: 0o755,
    });
    const project = writeProject(root, { dep: "git+ssh://git@example.com/org/private.git" });

    const env = {
      GIT_CONFIG_GLOBAL: join(root, "gitconfig"),
      GIT_SSH_COMMAND: join(root, "ssh.sh"),
      GIT_TERMINAL_PROMPT: "0",
    };
    const { stderr, exitCode } = await runInstall(project, join(root, "cache"), env);
    if (sshWorks) {
      expect(stderr).not.toContain(body);
      expect(stderr).not.toContain("git clone");
      expect(diagnostics(stderr)).toEqual([]);
      expect(await installedVersionOf(project, "dep")).toBe("main");
      expect(exitCode).toBe(0);

      // the form that worked is the first one that the cached clone is refreshed from
      const requestsOfTheClone = requests;
      await moveBranch(bare, "main", "main-v2");
      const update = await runBun(project, join(root, "cache"), env, "update");
      expect(diagnostics(update.stderr)).toEqual([]);
      expect(await installedVersionOf(project, "dep")).toBe("main-v2");
      expect(requests).toBe(requestsOfTheClone);
      expect(update.exitCode).toBe(0);
      return;
    }
    expect(stderr).toMatch(
      /^git clone https:\S+example\.com\/org\/private\.git\n(.*\n)*?remote: Repository not found\.\n(.*\n)*?git clone ssh:\S+example\.com\/org\/private\.git\nPermission denied \(publickey\)\.\n/m,
    );
    expect(diagnostics(stderr)).toEqual([
      gitFailed("error"),
      'error: "git clone" for "dep" failed',
      "error: InstallFailed cloning repository for dep",
      expect.stringContaining("failed to resolve"),
    ]);
    expect(exitCode).toBe(1);
  },
);

// git itself notes the arguments that it was started with.
test.concurrent("every git starts with the same settings, spelled for the platform", async () => {
  using dir = tempDir("git-dep-first-arguments", {});
  const root = String(dir);
  const bare = await makeSharedRepo(root, [{ name: "dep", branch: "main" }]);
  const project = writeProject(root, { dep: `git+${pathToFileURL(bare)}#main` });
  const trace = join(root, "trace");

  for (const command of ["install", "update"]) {
    const { stderr, exitCode } = await runBun(project, join(root, "cache"), { GIT_TRACE2_EVENT: trace }, command);
    expect(diagnostics(stderr)).toEqual([]);
    expect(exitCode).toBe(0);
  }
  const started: string[][] = readFileSync(trace, "utf8")
    .split("\n")
    .filter(Boolean)
    .map(line => JSON.parse(line))
    // the id of a git that another git started holds the id of that one
    .filter(({ event, sid }) => event === "start" && !sid.includes("/"))
    .map(({ argv }) => argv.slice(1));
  const commandOf = (argv: string[]) => argv.find(arg => /^[a-z][a-z-]+$/.test(arg));
  expect([...new Set(started.map(commandOf))].sort()).toEqual([
    "clone",
    "config",
    "fetch",
    "log",
    "ls-tree",
    "restore",
  ]);
  expect([...new Set(started.map(argv => argv.slice(0, 4).join(" ")))]).toEqual([
    `-c core.hooksPath=${nullDevice} -c submodule.recurse=false`,
  ]);
  expect(started[0][4]).toBe(`--git-dir=${nullDevice}`);
});

test.concurrent.skipIf(isWindows)("asks git for the user's own commands once, before the first clone", async () => {
  using dir = tempDir("git-dep-config-once", { "bin/git": `#!/bin/sh\necho "$5 $6 $7" >> "$GIT_CALLS"\nexit 1\n` });
  const root = String(dir);
  chmodSync(join(root, "bin", "git"), 0o755);
  const calls = join(root, "git-calls");
  const env = { PATH: `${join(root, "bin")}:${gitEnv.PATH}`, GIT_CALLS: calls };

  // not at all without a git dependency
  expect((await runInstall(writeProject(join(root, "plain"), {}), join(root, "cache"), env)).exitCode).toBe(0);
  expect(existsSync(calls)).toBe(false);

  const names = ["a", "b", "c"];
  const project = writeProject(root, Object.fromEntries(names.map(name => [name, `git+http://localhost/${name}.git`])));
  const { exitCode } = await runInstall(project, join(root, "cache"), env);
  expect(readFileSync(calls, "utf8").trim().split("\n")).toEqual([
    `--git-dir=${nullDevice} config --name-only`,
    ...names.map(() => "clone -c core.longpaths=true"),
  ]);
  expect(exitCode).toBe(1);
});

// Installs a dependency on `url` with two commands that only record that they ran: `<root>/mine`, and the `ssh` on
// PATH. `files` (relative to `<root>`; $HOME is `<root>/home`) and `env` configure the first one as the user's own ssh
// command. ROOT in them is replaced with `<root>`. Returns the calls with their arguments.
async function commandsThatGitRuns(url: string, files: Record<string, string>, env: Record<string, string> = {}) {
  using dir = tempDir("git-dep-own-command", { home: {} });
  const root = String(dir);
  const ran = join(root, "ran");
  const stub = (name: string) => `#!/bin/sh\necho ${name} "$@" >> ${quote(ran)}\nexit 1\n`;
  for (const [file, text] of Object.entries({ mine: stub("mine"), "bin/ssh": stub("ssh"), ...files })) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text.replaceAll("ROOT", root), { mode: 0o755 });
  }
  const { exitCode } = await runInstall(writeProject(root, { dep: url }), join(root, "cache"), {
    ...noGitTooling,
    GIT_ASKPASS: undefined,
    GIT_TERMINAL_PROMPT: "0",
    HOME: join(root, "home"),
    PATH: `${join(root, "bin")}:${gitEnv.PATH}`,
    ...Object.fromEntries(Object.entries(env).map(([name, value]) => [name, value.replaceAll("ROOT", root)])),
  });
  expect(exitCode).toBe(1);
  return existsSync(ran) ? readFileSync(ran, "utf8").trim().split("\n") : [];
}

const sshUrl = "git+ssh://git@127.0.0.1/org/repo.git";
// git refuses the https form, which is tried first, so nothing connects to port 443.
const onlySsh = { GIT_ALLOW_PROTOCOL: "ssh" };
const mySshCommand = "[core]\n\tsshCommand = ROOT/mine\n";
type Place = { where: string; files?: Record<string, string>; env?: Record<string, string> };

// `GIT_SSH_COMMAND`, which the install sets to accept the key of a new host, outranks every
// other way to name an ssh command. So it is set only if the user has named none.
test.concurrent.skipIf(isWindows).each<Place>([
  { where: "~/.gitconfig", files: { "home/.gitconfig": mySshCommand } },
  { where: "~/.gitconfig, under [Core]", files: { "home/.gitconfig": "[Core]\n\tsshCommand = ROOT/mine\n" } },
  { where: "~/.gitconfig, in one line", files: { "home/.gitconfig": "[core] sshCommand = ROOT/mine\n" } },
  { where: "~/.config/git/config", files: { "home/.config/git/config": mySshCommand } },
  {
    where: "a file that ~/.gitconfig includes",
    files: { "home/.gitconfig": "[include]\n\tpath = work.gitconfig\n", "home/work.gitconfig": mySshCommand },
  },
  { where: "$GIT_CONFIG_GLOBAL", files: { elsewhere: mySshCommand }, env: { GIT_CONFIG_GLOBAL: "ROOT/elsewhere" } },
  {
    where: "$GIT_CONFIG_COUNT",
    env: { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.sshCommand", GIT_CONFIG_VALUE_0: "ROOT/mine" },
  },
  { where: "$GIT_SSH", env: { GIT_SSH: "ROOT/mine" } },
])("git runs the user's own ssh command from $where", async ({ files = {}, env = {} }) => {
  const ran = await commandsThatGitRuns(sshUrl, files, { ...onlySsh, ...env });
  expect(ran).not.toEqual([]);
  expect(ran.filter(line => !line.startsWith("mine "))).toEqual([]);
});

// No clone reads the config of the repository it is started in.
test.concurrent.skipIf(isWindows).each<Place>([
  { where: "nowhere" },
  {
    where: "only in the repository of the project",
    files: {
      "project/.git/HEAD": "ref: refs/heads/main\n",
      "project/.git/config": mySshCommand,
      "project/.git/objects/keep": "",
      "project/.git/refs/keep": "",
    },
  },
])("git accepts the key of a new host when the user names an ssh command $where", async ({ files = {} }) => {
  const ran = await commandsThatGitRuns(sshUrl, files, onlySsh);
  expect(ran).not.toEqual([]);
  expect(ran.filter(line => !line.startsWith("ssh -oStrictHostKeyChecking=accept-new "))).toEqual([]);
});

test.concurrent.skipIf(isWindows)("git runs the user's own core.askPass from ~/.config/git/config", async () => {
  await using server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => new Response("", { status: 401, headers: { "www-authenticate": 'Basic realm="git"' } }),
  });
  const ran = await commandsThatGitRuns(`git+http://127.0.0.1:${server.port}/org/repo.git`, {
    "home/.config/git/config": "[core]\n\taskPass = ROOT/mine\n",
  });
  expect(ran[0]).toStartWith("mine Username for ");
});

// bun.lock writes an scp-style repository ("git@host:path") with "ssh://" in front, so the locked package and the
// dependency spell the same repository in two ways. A cold-cache install from the lockfile with the isolated linker
// cloned it under both spellings and never finished. The ssh replacement runs the command on this machine.
for (const user of ["git", "alice"]) {
  test
    .skipIf(isWindows)
    .concurrent(
      `a cold-cache install from bun.lock clones an scp-form dependency (${user}@host:path) once`,
      async () => {
        using dir = tempDir("git-dep-scp", {
          "ssh.sh": `#!/bin/sh
echo "$*" >> "$(dirname "$0")/ssh.log"
while [ $# -gt 1 ]; do
  case "$1" in
    -o|-p) shift 2 ;;
    -*) shift ;;
    *) break ;;
  esac
done
shift
exec sh -c "$1"
`,
        });
        const root = String(dir);
        chmodSync(join(root, "ssh.sh"), 0o755);
        const bare = await makeSharedRepo(root, [{ name: "dep", branch: "main" }]);
        await git(bare, "symbolic-ref", "HEAD", "refs/heads/main");
        const project = writeProject(root, { dep: `${user}@localhost:${bare}` });
        const env = { GIT_SSH_COMMAND: join(root, "ssh.sh"), GIT_TERMINAL_PROMPT: "0" };

        expect((await runInstall(project, join(root, "cache-1"), env, "--linker=isolated")).exitCode).toBe(0);
        const lockfile = readFileSync(join(project, "bun.lock"), "utf8");
        expect(lockfile).toContain(`"dep@git+ssh://${user}@localhost:`);

        rmSync(join(project, "node_modules"), { recursive: true });
        rmSync(join(root, "ssh.log"));
        const { exitCode } = await runInstall(project, join(root, "cache-2"), env, "--linker=isolated");
        expect(await installedVersionOf(project, "dep")).toBe("main");
        expect(
          readFileSync(join(root, "ssh.log"), "utf8")
            .split("\n")
            .filter(line => line.includes("git-upload-pack")),
        ).toHaveLength(1);
        expect(readFileSync(join(project, "bun.lock"), "utf8")).toBe(lockfile);
        expect(exitCode).toBe(0);
      },
    );
}

import { afterAll, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// An empty global git config, so the machine's own config doesn't affect the tests.
const machine = tempDir("bun-hooks-git-config", { "gitconfig": "" });
afterAll(() => machine[Symbol.dispose]());

const env = {
  ...bunEnv,
  NO_COLOR: "1",
  BUN_HOOKS: undefined,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: join(String(machine), "gitconfig"),
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

async function run(cmd: string[], cwd: string, more: Record<string, string> = {}) {
  await using proc = Bun.spawn({ cmd, cwd, env: { ...env, ...more }, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const bun = (cwd: string, ...args: string[]) => run([bunExe(), ...args], cwd);

async function git(cwd: string, ...args: string[]) {
  const { stdout, stderr, exitCode } = await run(["git", ...args], cwd);
  if (exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${stderr}`);
  return stdout;
}

/** A repository on `main` with `files` in its first commit. */
async function repository(files: Record<string, string>) {
  const dir = tempDir("bun-hooks", files);
  const root = realpathSync(String(dir));
  await git(root, "init", "-q", "-b", "main");
  await git(root, "config", "commit.gpgsign", "false");
  await git(root, "add", "-A");
  await git(root, "commit", "-q", "--no-verify", "-m", "first");
  return { root, [Symbol.dispose]: () => dir[Symbol.dispose]() };
}

const write = (root: string, name: string, text: string) => {
  mkdirSync(join(root, name, ".."), { recursive: true });
  writeFileSync(join(root, name), text);
};
const read = (root: string, name: string) => readFileSync(join(root, name), "utf8");

async function commit(root: string, message: string, more: Record<string, string> = {}) {
  write(root, `${message}.txt`, message);
  await git(root, "add", "-A");
  return run(["git", "commit", "-q", "-m", message], root, more);
}

const commits = async (root: string) => Number((await git(root, "rev-list", "--count", "HEAD")).trim());

test.concurrent("bun install installs [hooks], and git runs them with its arguments", async () => {
  using repo = await repository({
    // The script of the same name doesn't stop the hooks from running `bun hooks`.
    "package.json": JSON.stringify({ name: "app", scripts: { hooks: "echo the script" } }),
    "bunfig.toml": `[hooks]
pre-commit = "echo pre-commit ran >> hooks.log"
commit-msg = ["echo commit-msg ran >> hooks.log", "cat"]
`,
  });
  const installed = await bun(repo.root, "install");
  expect(installed.stdout).toContain("Installed git hooks in .git/hooks: pre-commit, commit-msg\n");
  expect(installed.exitCode).toBe(0);

  const committed = await commit(repo.root, "the message");
  expect(read(repo.root, "hooks.log")).toBe("pre-commit ran\ncommit-msg ran\n");
  // `cat` gets the path of the message, which git passes to commit-msg.
  expect(committed.stdout + committed.stderr).toContain("the message");
  expect(committed.exitCode).toBe(0);
  expect(await commits(repo.root)).toBe(2);
});

test.concurrent("a failing hook stops the commit, and BUN_HOOKS=0 skips it", async () => {
  using repo = await repository({
    "package.json": `{ "name": "app" }`,
    "bunfig.toml": `[hooks]\npre-commit = ["exit 3", "echo not reached >> hooks.log"]\n`,
  });
  expect((await bun(repo.root, "install")).exitCode).toBe(0);

  const stopped = await commit(repo.root, "stopped");
  expect(stopped.exitCode).not.toBe(0);
  expect(existsSync(join(repo.root, "hooks.log"))).toBe(false);
  expect(await commits(repo.root)).toBe(1);

  const skipped = await commit(repo.root, "skipped", { BUN_HOOKS: "0" });
  expect(skipped.exitCode).toBe(0);
  expect(await commits(repo.root)).toBe(2);
});

test.concurrent("bun hooks run passes its arguments to each command", async () => {
  using dir = tempDir("bun-hooks-run", {
    "bunfig.toml": `[hooks]\npre-push = ["echo first", "echo second"]\n`,
  });
  const { stdout, stderr, exitCode } = await bun(String(dir), "hooks", "run", "pre-push", "origin", "url");
  expect(stderr).toContain("$ echo first origin url");
  expect(stdout).toBe("first origin url\nsecond origin url\n");
  expect(exitCode).toBe(0);
});

test.concurrent("a hook that Bun didn't write is kept unless --force", async () => {
  using repo = await repository({
    "package.json": `{ "name": "app" }`,
    "bunfig.toml": `[hooks]\npre-commit = "echo bun >> hooks.log"\n`,
  });
  const theirs = "#!/bin/sh\necho theirs >> hooks.log\n";
  write(repo.root, ".git/hooks/pre-commit", theirs);

  const installed = await bun(repo.root, "install");
  expect(installed.stderr).toContain(".git/hooks/pre-commit was not written by Bun, so it was kept");
  expect(installed.exitCode).toBe(0);
  expect(read(repo.root, ".git/hooks/pre-commit")).toBe(theirs);

  const refused = await bun(repo.root, "hooks", "install");
  expect(refused.stderr).toContain(".git/hooks/pre-commit was not written by Bun, so it was kept");
  expect(refused.exitCode).toBe(1);

  const forced = await bun(repo.root, "hooks", "install", "--force");
  expect(forced.stdout).toContain("Installed git hooks in .git/hooks: pre-commit\n");
  expect(forced.exitCode).toBe(0);
  expect(read(repo.root, ".git/hooks/pre-commit")).toContain("hooks run pre-commit");
});

test.concurrent("Bun removes the hooks it wrote when they leave [hooks], and on uninstall", async () => {
  using repo = await repository({
    "package.json": `{ "name": "app" }`,
    "bunfig.toml": `[hooks]\npre-commit = "true"\npre-push = "true"\n`,
  });
  expect((await bun(repo.root, "install")).exitCode).toBe(0);
  write(repo.root, "bunfig.toml", `[hooks]\npre-push = "true"\n`);

  const updated = await bun(repo.root, "hooks", "install");
  expect(updated.stdout).toContain("Removed git hooks from .git/hooks: pre-commit\n");
  expect(updated.exitCode).toBe(0);
  expect(existsSync(join(repo.root, ".git/hooks/pre-commit"))).toBe(false);
  expect(existsSync(join(repo.root, ".git/hooks/pre-push"))).toBe(true);

  const removed = await bun(repo.root, "hooks", "uninstall");
  expect(removed.stdout).toContain("Removed git hooks from .git/hooks: pre-push\n");
  expect(removed.exitCode).toBe(0);
  expect(existsSync(join(repo.root, ".git/hooks/pre-push"))).toBe(false);
});

test.concurrent("the hooks of a project in a subdirectory run in that directory", async () => {
  using repo = await repository({
    "app/package.json": `{ "name": "app" }`,
    "app/bunfig.toml": `[hooks]\npre-commit = "echo ran >> hooks.log"\n`,
  });
  const app = join(repo.root, "app");
  const installed = await bun(app, "install");
  expect(installed.stdout).toContain("Installed git hooks in ");
  expect(installed.exitCode).toBe(0);

  expect((await commit(repo.root, "from the top")).exitCode).toBe(0);
  expect(read(app, "hooks.log")).toBe("ran\n");
});

test.concurrent("a key of [hooks] that isn't a git hook is an error", async () => {
  using dir = tempDir("bun-hooks-name", {
    "bunfig.toml": `[hooks]\npre-comit = "true"\n`,
  });
  const { stderr, exitCode } = await bun(String(dir), "hooks", "install");
  expect(stderr).toContain(`"pre-comit" is not the name of a git hook`);
  expect(exitCode).toBe(1);
});

test.concurrent("outside a git repository bun install skips [hooks]", async () => {
  using dir = tempDir("bun-hooks-no-git", {
    "package.json": `{ "name": "app" }`,
    "bunfig.toml": `[hooks]\npre-commit = "true"\n`,
  });
  const installed = await bun(String(dir), "install");
  expect(installed.stdout).not.toContain("git hooks");
  expect(installed.exitCode).toBe(0);

  const { stderr, exitCode } = await bun(String(dir), "hooks", "install");
  expect(stderr).toContain("not a git repository");
  expect(exitCode).toBe(1);
});

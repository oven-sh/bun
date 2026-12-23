// Tests for `--staged` and `--changed` in `bun lint` and `bun fmt`.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isRoot, isWindows, pathWithGit, tempDir, testsAtOnce } from "harness";
import {
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import { endChildren, spawn } from "../children";

afterAll(endChildren);

// On Windows the time goes into starting processes, so more tests at once end no sooner, and each takes longer.
if (isWindows) testsAtOnce(2 * availableParallelism());

// An empty global git config, so the machine's own config doesn't affect the tests.
const machine = tempDir("bun-lint-git-config", { "gitconfig": "" });
afterAll(() => machine[Symbol.dispose]());

const env = {
  ...bunEnv,
  PATH: pathWithGit(),
  AGENT: "0",
  CLAUDECODE: undefined,
  REPL_ID: undefined,
  GITHUB_ACTIONS: undefined,
  NO_COLOR: "1",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: join(String(machine), "gitconfig"),
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

type Env = Record<string, string | undefined>;

async function run(cmd: string[], cwd: string, more: Env = {}) {
  await using proc = spawn({ cmd, cwd, env: { ...env, ...more }, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const bun = (cwd: string, args: string[], more?: Env) => run([bunExe(), ...args], cwd, more);

async function git(cwd: string, ...args: string[]) {
  const { stdout, stderr, exitCode } = await run(["git", ...args], cwd);
  if (exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${stderr}`);
  return stdout;
}

// Every repository starts as a copy of this one: it is the git processes that take the time on Windows.
const empty = join(String(machine), "empty");
beforeAll(async () => {
  await git(String(machine), "init", "-q", "-b", "main", "--template=", empty);
  await git(empty, "config", "commit.gpgsign", "false");
  await git(empty, "config", "core.autocrlf", "false");
  await git(empty, "config", "maintenance.auto", "false");
});

/** Creates a repository on `main`. If there are any `files`, they go into a first commit. */
async function repository(files: Record<string, string>) {
  const dir = tempDir("bun-lint-git", files);
  const root = realpathSync(String(dir));
  cpSync(empty, root, { recursive: true });
  if (Object.keys(files).length > 0) await commit(root);
  return { root, [Symbol.dispose]: () => dir[Symbol.dispose]() };
}

async function commit(root: string) {
  await git(root, "add", "-A");
  await git(root, "commit", "-q", "-m", "a commit");
}

const write = (root: string, name: string, text: string) => {
  mkdirSync(join(root, name, ".."), { recursive: true });
  writeFileSync(join(root, name), text);
};
const read = (root: string, name: string) => readFileSync(join(root, name), "utf8");

/** Returns the files a run would process, as paths relative to `root`. */
async function selected(root: string, cwd: string, args: string[], more?: Env) {
  const { stdout, stderr, exitCode } = await bun(cwd, [...args, "--list-files"], more);
  expect({ exitCode, stderr: exitCode === 0 ? "" : stderr }).toEqual({ exitCode: 0, stderr: "" });
  const names = stdout.split("\n").filter(it => it !== "");
  return names.map(it => relative(root, resolve(cwd, it)).replaceAll("\\", "/")).sort();
}

const commands = ["lint", "fmt"] as const;
// Code that both `--fix` and `bun fmt` change, and what each turns it into.
const before = "let a   = 1;\nexport { a };\n";
const after = { lint: "const a   = 1;\nexport { a };\n", fmt: "let a = 1;\nexport { a };\n" };
const done = { lint: "fixed", fmt: "formatted" };
const verb = { lint: "lint", fmt: "format" };
const writing = { lint: ["lint", "--fix", "--rule", "prefer-const: error"], fmt: ["fmt"] };
const tidy = "export const a = 1;\n";

describe.concurrent.each(commands)("bun %s", command => {
  test("--staged selects the files whose staged version differs from HEAD", async () => {
    using repo = await repository({
      "modified.js": tidy,
      "unstaged.js": tidy,
      "same.js": tidy,
      "deleted.js": tidy,
      "old-name.js": "export const renamed = 1;\n",
      "sub/modified.js": tidy,
    });
    const { root } = repo;
    const odd = isWindows ? "ünï côde.js" : 'ünï "cô\tde".js';
    for (const name of ["modified.js", "sub/modified.js", "added.js", odd]) write(root, name, before);
    rmSync(join(root, "deleted.js"));
    renameSync(join(root, "old-name.js"), join(root, "new-name.js"));
    await git(root, "add", "-A");
    write(root, "unstaged.js", before);
    write(root, "untracked.js", before);

    const all = ["added.js", "modified.js", "new-name.js", "sub/modified.js", odd].sort();
    expect(await selected(root, root, [command, "--staged"])).toEqual(all);
    // In a subdirectory, arguments are relative to it, but git's paths are relative to the repository root.
    expect(await selected(root, join(root, "sub"), [command, "--staged"])).toEqual(["sub/modified.js"]);
    expect(await selected(root, join(root, "sub"), [command, "--staged", ".."])).toEqual(all);
    // Config that changes how git prints paths makes no difference.
    await git(root, "config", "diff.relative", "true");
    await git(root, "config", "diff.renames", "copies");
    expect(await selected(root, join(root, "sub"), [command, "--staged", ".."])).toEqual(all);
  });

  test("--changed selects files that differ from the merge base with the default branch, and untracked files", async () => {
    using repo = await repository({
      "a.js": tidy,
      "b.js": tidy,
      "c.js": tidy,
      "d.js": tidy,
      ".gitignore": "ignored.js\n",
    });
    const { root } = repo;
    await git(root, "checkout", "-q", "-b", "feature");
    write(root, "a.js", before);
    await commit(root);
    // The default branch moves on.
    await git(root, "checkout", "-q", "main");
    write(root, "d.js", before);
    await commit(root);
    await git(root, "checkout", "-q", "feature");
    write(root, "b.js", before);
    await git(root, "add", "b.js");
    write(root, "c.js", before);
    write(root, "sub/untracked.js", before);
    write(root, "ignored.js", before);

    const all = ["a.js", "b.js", "c.js", "sub/untracked.js"];
    expect(await selected(root, root, [command, "--changed"])).toEqual(all);
    expect(await selected(root, join(root, "sub"), [command, "--changed", ".."])).toEqual(all);
    expect(await selected(root, root, [command, "--changed=HEAD"])).toEqual(["b.js", "c.js", "sub/untracked.js"]);
    expect(await selected(root, root, [command, "--changed=main"])).toEqual([...all, "d.js"].sort());
    await git(root, "tag", "-a", "-m", "a tag", "v1", "main~1");
    expect(await selected(root, root, [command, "--changed=v1"])).toEqual(all);
    // Without `=`, the next argument is a file, not a ref.
    expect(await selected(root, root, [command, "--changed", "a.js", "d.js"])).toEqual(["a.js"]);
  });

  test("--changed tries origin/HEAD, then main, then master, and lists them if none exists", async () => {
    using repo = await repository({ "a.js": tidy, "b.js": tidy, "c.js": tidy });
    const { root } = repo;
    const first = (await git(root, "rev-parse", "HEAD")).trim();
    write(root, "a.js", before);
    await commit(root);
    await git(root, "branch", "master");
    write(root, "b.js", before);
    await commit(root);
    await git(root, "checkout", "-q", "-b", "feature");
    write(root, "c.js", before);
    await commit(root);

    expect(await selected(root, root, [command, "--changed"])).toEqual(["c.js"]);
    await git(root, "branch", "-q", "-D", "main");
    expect(await selected(root, root, [command, "--changed"])).toEqual(["b.js", "c.js"]);
    await git(root, "update-ref", "refs/remotes/origin/trunk", first);
    await git(root, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
    expect(await selected(root, root, [command, "--changed"])).toEqual(["a.js", "b.js", "c.js"]);

    await git(root, "symbolic-ref", "-d", "refs/remotes/origin/HEAD");
    await git(root, "branch", "-q", "-D", "master");
    const { stdout, stderr, exitCode } = await bun(root, [command, "--changed"]);
    expect(stderr).toContain("--changed cannot find the default branch");
    expect(stderr).toContain("It tried origin/HEAD, main and master. Name a branch or a commit with --changed=<ref>");
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 2 });
  });

  test("--changed=<ref> only accepts a single commit, not flags, ranges or paths", async () => {
    using repo = await repository({ "a.js": tidy });
    const { root } = repo;
    write(root, "a.js", before);
    for (const ref of ["nothing", "--output=written.txt", "-O", "HEAD..HEAD", "HEAD HEAD", "HEAD:a.js"]) {
      const { stdout, stderr, exitCode } = await bun(root, [command, `--changed=${ref}`]);
      expect(stderr).toContain(`"${ref}" is not a branch, tag or commit in this repository`);
      expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 2 });
    }
    expect(existsSync(join(root, "written.txt"))).toBe(false);
    expect(read(root, "a.js")).toBe(before);
  });

  test("--staged and --changed only narrow down what the arguments and ignore files select", async () => {
    using repo = await repository({
      "src/a.js": tidy,
      "lib/a.js": tidy,
      "lib/tracked-and-ignored.js": tidy,
      "a.txt": "a\n",
    });
    const { root } = repo;
    for (const name of ["src/a.js", "lib/a.js", "lib/tracked-and-ignored.js", "a.txt", "node_modules/a/a.js"]) {
      write(root, name, before);
    }
    write(root, ".gitignore", "tracked-and-ignored.js\n");
    await git(root, "add", "-A", "-f");

    const without = await selected(root, root, [command]);
    for (const flag of ["--staged", "--changed"]) {
      expect(await selected(root, root, [command, flag])).toEqual(without);
      expect(await selected(root, root, [command, flag, "src"])).toEqual(["src/a.js"]);
      expect(await selected(root, root, [command, flag, "lib/*.js"])).toEqual(["lib/a.js"]);
      expect(await selected(root, root, [command, flag, "--ignore-pattern", "lib"])).toEqual(["src/a.js"]);
      // A mistyped path is still an error.
      const { exitCode } = await bun(root, [command, flag, "scr"]);
      expect(exitCode).toBe(2);
    }
    expect(without).toEqual(["lib/a.js", "src/a.js"]);
  });

  test("a run with no files left says so and exits with 0", async () => {
    using repo = await repository({ "a.js": before, "b.js": tidy });
    const { root } = repo;
    expect(await bun(root, [command, "--staged"])).toEqual({
      stdout: "",
      stderr: `No staged files to ${verb[command]}\n`,
      exitCode: 0,
    });
    expect(await bun(root, [command, "--changed"])).toEqual({
      stdout: "",
      stderr: `No changed files to ${verb[command]}\n`,
      exitCode: 0,
    });
    // A file is staged, but the argument is a different file.
    write(root, "b.js", before);
    await git(root, "add", "b.js");
    const { stderr, exitCode } = await bun(root, [command, "--staged", "a.js"]);
    expect({ stderr, exitCode }).toEqual({ stderr: `No staged files to ${verb[command]}\n`, exitCode: 0 });
    expect(read(root, "a.js")).toBe(before);
  });

  test("in a repository without commits, --staged works and --changed is an error", async () => {
    using repo = await repository({});
    const { root } = repo;
    write(root, "staged.js", before);
    await git(root, "add", "-A");
    write(root, "untracked.js", before);
    expect(await selected(root, root, [command, "--staged"])).toEqual(["staged.js"]);
    const { stdout, stderr, exitCode } = await bun(root, [command, "--changed"]);
    expect(stderr).toContain("--changed has nothing to compare with, because this repository has no commits");
    expect(stderr).toContain("Use --staged for the files that you have added");
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 2 });
  });

  test.each(["--staged", "--changed"])("%s is an error outside a repository or without git", async flag => {
    using dir = tempDir("bun-lint-git", { "a.js": before, "empty/.keep": "" });
    const root = realpathSync(String(dir));
    const outside = await bun(root, [command, flag], { GIT_CEILING_DIRECTORIES: join(root, "..") });
    expect(outside.stderr).toContain(`${flag} needs a git repository`);
    expect(outside.stderr).toMatch(/\n.*  fatal: not a git repository/);
    expect({ stdout: outside.stdout, exitCode: outside.exitCode }).toEqual({ stdout: "", exitCode: 2 });

    const without = await bun(root, [command, flag], { PATH: join(root, "empty") });
    expect(without.stderr).toContain("Cannot find git in PATH");
    expect({ stdout: without.stdout, exitCode: without.exitCode }).toEqual({ stdout: "", exitCode: 2 });
    expect(read(root, "a.js")).toBe(before);
  });

  test("--staged can't be combined with --changed or stdin", async () => {
    using repo = await repository({ "a.js": tidy });
    const together = await bun(repo.root, [command, "--staged", "--changed"]);
    expect(together.stderr).toContain("--staged and --changed cannot be used together");
    expect(together.exitCode).toBe(2);
    const stdin = command === "lint" ? ["--stdin"] : ["--stdin-filepath", "a.js"];
    const piped = await bun(repo.root, [command, "--staged", ...stdin]);
    expect(piped.stderr).toContain(`--staged and ${stdin[0]} cannot be used together`);
    expect(piped.exitCode).toBe(2);
  });

  test("symlinks are skipped, and a nested repository is a separate repository", async () => {
    using repo = await repository({ "a.js": tidy });
    const { root } = repo;
    write(root, "inner/a.js", tidy);
    await git(join(root, "inner"), "init", "-q", "-b", "main");
    await commit(join(root, "inner"));
    write(root, "inner/a.js", before);
    await git(join(root, "inner"), "add", "-A");
    if (!isWindows) symlinkSync("a.js", join(root, "link.js"));
    write(root, "b.js", before);
    await git(root, "add", "-A");

    for (const flag of ["--staged", "--changed"]) {
      expect(await selected(root, root, [command, flag])).toEqual(["b.js"]);
      expect(await selected(root, join(root, "inner"), [command, flag])).toEqual(["inner/a.js"]);
    }
  });

  // On macOS /tmp is such a link, and so is $PWD in a shell that got to the repository through one.
  test.skipIf(isWindows)(
    "files that are named through a link to the repository are selected, written and staged",
    async () => {
      using repo = await repository({ "src/a.js": tidy, "src/partly.js": tidy, "b.js": tidy });
      const { root } = repo;
      using outside = tempDir("bun-lint-git-link", {});
      // The link is above the repository. `bun fmt` doesn't take an argument that is itself a link, like Prettier.
      symlinkSync(join(root, ".."), join(String(outside), "link"));
      const link = join(realpathSync(String(outside)), "link", basename(root));
      for (const name of ["src/a.js", "src/partly.js"]) write(root, name, before);
      await git(root, "add", "-A");
      const unstaged = "export const unstaged = 1;\n";
      write(root, "src/partly.js", before + unstaged);
      write(root, "b.js", before);

      // The names are printed relative to the real working directory, and go through the link.
      const found = async (cwd: string, args: string[]) => {
        const { stdout, stderr, exitCode } = await bun(cwd, [command, ...args, "--list-files"]);
        expect({ exitCode, stderr: exitCode === 0 ? "" : stderr }).toEqual({ exitCode: 0, stderr: "" });
        const names = stdout.split("\n").filter(it => it !== "");
        return names.map(it => relative(root, realpathSync(resolve(root, it)))).sort();
      };
      for (const cwd of [root, link]) {
        for (const flag of ["--staged", "--changed"]) {
          const also = flag === "--changed" ? ["b.js"] : [];
          expect(await found(cwd, [flag, link])).toEqual([...also, "src/a.js", "src/partly.js"]);
          expect(await found(cwd, [flag, join(link, "src")])).toEqual(["src/a.js", "src/partly.js"]);
          expect(await found(cwd, [flag, join(link, "src/a.js")])).toEqual(["src/a.js"]);
        }
      }

      const { stderr, exitCode } = await bun(root, [...writing[command], "--staged", join(link, "src")]);
      expect({ exitCode, stderr: exitCode === 0 ? "" : stderr }).toEqual({ exitCode: 0, stderr: "" });
      expect(read(root, "src/a.js")).toBe(after[command]);
      // a.js was staged again. Of partly.js, the staged version was written to the index and the file on disk
      // keeps its unstaged line.
      for (const name of ["src/a.js", "src/partly.js"])
        expect(await git(root, "show", `:${name}`)).toBe(after[command]);
      expect(read(root, "src/partly.js")).toBe(after[command] + unstaged);
      expect(await git(root, "diff", "--name-only")).toBe("b.js\nsrc/partly.js\n");
      expect(await git(root, "diff", "--numstat", "--", "src")).toBe("1\t0\tsrc/partly.js\n");
    },
  );

  test("a fully staged file is staged again after it's rewritten", async () => {
    using repo = await repository({ "a.js": tidy, "sub/b.js": tidy, "c.js": tidy });
    const { root } = repo;
    // File names aren't passed to git as patterns. As a pattern, `*.js` would stage c.js too.
    const names = [...(isWindows ? [] : ["*.js"]), "a.js", "new.js", "sub/b.js"];
    for (const name of names) write(root, name, before);
    await git(root, "add", "-A");
    write(root, "c.js", before);

    const { stderr, exitCode } = await bun(join(root, "sub"), [...writing[command], "--staged", ".."]);
    expect({ exitCode, stderr: exitCode === 0 ? "" : stderr }).toEqual({ exitCode: 0, stderr: "" });
    expect(await git(root, "diff", "--name-only")).toBe("c.js\n");
    expect((await git(root, "diff", "--name-only", "--cached")).split("\n").filter(Boolean)).toEqual(names);
    for (const name of names) expect(await git(root, "show", `:${name}`)).toBe(after[command]);
    expect(read(root, "c.js")).toBe(before);
  });

  test("--changed stages nothing", async () => {
    using repo = await repository({ "a.js": tidy });
    const { root } = repo;
    write(root, "a.js", before);
    await git(root, "add", "-A");
    const { exitCode } = await bun(root, [...writing[command], "--changed"]);
    expect(read(root, "a.js")).toBe(after[command]);
    expect(await git(root, "status", "--porcelain")).toBe("MM a.js\n");
    expect(exitCode).toBe(0);
  });

  test("a file with both staged and unstaged changes is written in the index, and its unstaged changes stay unstaged", async () => {
    using repo = await repository({ "partly.js": tidy, "sub/partly.js": tidy, "whole.js": tidy, "tidy.js": tidy });
    const { root } = repo;
    for (const name of ["partly.js", "sub/partly.js", "whole.js"]) write(root, name, before);
    write(root, "tidy.js", tidy + tidy.replace("a", "b"));
    await git(root, "add", "-A");
    const unstaged = "export const unstaged = 1;\n";
    for (const name of ["partly.js", "sub/partly.js"]) write(root, name, before + unstaged);
    // tidy.js is partly staged too, but its staged version needs no rewrite, so nothing of it is written.
    write(root, "tidy.js", before);
    const status = "MM partly.js\nMM sub/partly.js\nMM tidy.js\nM  whole.js\n";

    // A run that doesn't write files changes neither.
    const looking = command === "lint" ? ["lint", "--rule", "prefer-const: error"] : ["fmt", "--check"];
    const one = await bun(root, [...looking, "--staged"]);
    expect(one.stderr).not.toContain("unstaged");
    expect(one.exitCode).toBe(1);
    expect(read(root, "partly.js")).toBe(before + unstaged);
    expect(await git(root, "show", ":partly.js")).toBe(before);

    // The paths that git gets are relative to the root of the repository, not to the working directory.
    const two = await bun(join(root, "sub"), [...writing[command], "--staged", ".."]);
    expect(two.stderr).not.toContain("unstaged");
    expect(two.stderr).not.toContain("warn");
    expect(two.exitCode).toBe(0);
    for (const name of ["partly.js", "sub/partly.js"]) {
      expect(await git(root, "show", `:${name}`)).toBe(after[command]);
      expect(read(root, name)).toBe(after[command] + unstaged);
      // What wasn't staged still isn't, and nothing else differs.
      expect((await git(root, "diff", "--", name)).split("\n").filter(it => /^[+-][^+-]/.test(it))).toEqual([
        "+" + unstaged.trimEnd(),
      ]);
    }
    expect(await git(root, "show", ":whole.js")).toBe(after[command]);
    expect(await git(root, "show", ":tidy.js")).toBe(tidy + tidy.replace("a", "b"));
    expect(read(root, "tidy.js")).toBe(before);
    expect(await git(root, "status", "--porcelain")).toBe(status);
    expect(await git(root, "ls-files", "--stage", "--", "sub")).toMatch(/^100644 [0-9a-f]+ 0\tsub\/partly\.js\n$/);

    // Nothing is left to write, so git is asked to write nothing.
    using trace = tempDir("bun-lint-git-trace", {});
    const three = await bun(root, [...writing[command], "--staged"], { GIT_TRACE: join(String(trace), "trace") });
    expect(three.exitCode).toBe(0);
    expect(read(String(trace), "trace")).not.toMatch(/check-attr|fast-import|update-index/);
    expect(await git(root, "status", "--porcelain")).toBe(status);
  });

  test("reads the staged version of a file with both staged and unstaged changes", async () => {
    const odd = isWindows ? "ünï côde.js" : 'ünï "cô\n\tde".js';
    using repo = await repository({ "good.js": tidy, "sub/bad.js": tidy, [odd]: tidy });
    const { root } = repo;
    // For these two, `before` is staged and the copies on disk are clean.
    for (const name of ["sub/bad.js", odd]) write(root, name, "\n" + before);
    write(root, "good.js", tidy + tidy.replace("a", "b"));
    await git(root, "add", "-A");
    for (const name of ["sub/bad.js", odd]) write(root, name, tidy);
    // good.js is the opposite: clean in the index, `before` on disk.
    write(root, "good.js", before);

    const looking = command === "lint" ? ["lint", "--rule", "prefer-const: error", "-f", "unix"] : ["fmt", "--check"];
    for (const cwd of [root, join(root, "sub")]) {
      const { stdout, stderr, exitCode } = await bun(cwd, [...looking, "--staged", root]);
      const printed = stdout + stderr;
      expect(printed).toContain("bad.js");
      expect(printed).toMatch(command === "lint" ? /^2 problems$/m : /\b2 files\b/);
      expect(printed).not.toContain("good.js");
      // The position is in the staged text.
      if (command === "lint") expect(stdout).toContain("bad.js:2:5: ");
      expect(exitCode).toBe(1);
    }

    const writeResult = await bun(root, [...writing[command], "--staged"]);
    expect(writeResult.stderr).not.toContain("good.js");
    expect(writeResult.stderr).not.toContain("warn");
    expect(writeResult.exitCode).toBe(0);
    // Only the index had something to rewrite. `bun fmt` removes the empty first line.
    const written = command === "fmt" ? after.fmt : "\n" + after.lint;
    for (const name of ["sub/bad.js", odd]) {
      expect(await git(root, "show", `:${name}`)).toBe(written);
      expect(read(root, name)).toBe(tidy);
    }
    expect(read(root, "good.js")).toBe(before);
    expect(await git(root, "show", ":good.js")).toBe(tidy + tidy.replace("a", "b"));
  });

  test.skipIf(isWindows)("the staged version of a partly staged file keeps the mode it has in the index", async () => {
    using repo = await repository({ "tool.js": tidy, "plain.js": tidy });
    const { root } = repo;
    for (const name of ["tool.js", "plain.js"]) write(root, name, before);
    chmodSync(join(root, "tool.js"), 0o755);
    await git(root, "add", "-A");
    write(root, "tool.js", before + tidy.replace("a", "b"));
    // Only the mode of this one differs, and that isn't staged.
    chmodSync(join(root, "plain.js"), 0o755);

    const { stderr, exitCode } = await bun(root, [...writing[command], "--staged"]);
    expect({ exitCode, stderr: exitCode === 0 ? "" : stderr }).toEqual({ exitCode: 0, stderr: "" });
    const staged = (await git(root, "ls-files", "--stage")).split("\n").map(it => it.replace(/ [0-9a-f]+ 0\t/, " "));
    expect(staged).toEqual(["100644 plain.js", "100755 tool.js", ""]);
    for (const name of ["tool.js", "plain.js"]) expect(await git(root, "show", `:${name}`)).toBe(after[command]);
    expect(read(root, "plain.js")).toBe(after[command]);
    expect(await git(root, "status", "--porcelain")).toBe("MM plain.js\nMM tool.js\n");
  });

  test("the staged version of a partly staged file is written even if the file on disk has a syntax error", async () => {
    using repo = await repository({ "partly.js": tidy, "broken.js": tidy });
    const { root } = repo;
    write(root, "partly.js", before);
    write(root, "broken.js", "let a   = ;\n");
    await git(root, "add", "-A");
    const halfTyped = before + "export const = ;\n";
    write(root, "partly.js", halfTyped);
    write(root, "broken.js", before);

    const { stderr, exitCode } = await bun(root, [...writing[command], "--staged", "partly.js"]);
    expect(stderr).toContain(
      `warn: partly.js: only the staged version was ${done[command]}. The file on disk has unstaged changes and was left as it is, because it has a syntax error at 3:`,
    );
    expect(exitCode).toBe(0);
    expect(await git(root, "show", ":partly.js")).toBe(after[command]);
    expect(read(root, "partly.js")).toBe(halfTyped);

    // A staged version that can't be parsed is an error, whatever is on disk, and nothing of the file is written.
    const broken = await bun(root, [...writing[command], "--staged", "broken.js"]);
    expect(broken.exitCode).toBe(command === "fmt" ? 2 : 1);
    expect(await git(root, "show", ":broken.js")).toBe("let a   = ;\n");
    expect(read(root, "broken.js")).toBe(before);
  });

  test("an index that can't be written is an error", async () => {
    using repo = await repository({ "partly.js": tidy });
    const { root } = repo;
    write(root, "partly.js", before);
    await git(root, "add", "-A");
    write(root, "partly.js", before + tidy.replace("a", "b"));
    // Another git process that is writing the index has this file.
    write(root, ".git/index.lock", "");
    const { stderr, exitCode } = await bun(root, [...writing[command], "--staged"]);
    expect(stderr).toContain(
      "error: Cannot write the changed staged files to the index\n  The index is unchanged. Run this again\n",
    );
    expect(stderr).toContain("index.lock");
    expect(exitCode).toBe(2);
    rmSync(join(root, ".git/index.lock"));
    expect(await git(root, "show", ":partly.js")).toBe(before);
  });

  // Alpine Linux has `git fast-import` in a package of its own.
  test.skipIf(isWindows)(
    "works with a git that has no fast-import, and stages the other files if git fails",
    async () => {
      const names = ["one.js", "two.js", "whole.js"];
      using repo = await repository(Object.fromEntries(names.map(name => [name, tidy])));
      const { root } = repo;
      using shim = tempDir("bun-lint-git-shim", {});
      const realGit = Bun.which("git", { PATH: env.PATH });
      const script = `#!/bin/sh
if [ "$1" = fast-import ]; then echo "git: 'fast-import' is not a git command. See 'git --help'." >&2; exit 1; fi
if [ "$1" = hash-object ] && [ -n "$FAILS_TO_STORE" ]; then echo "fatal: unable to write" >&2; exit 128; fi
exec '${realGit}' "$@"
`;
      write(String(shim), "git", script);
      chmodSync(join(String(shim), "git"), 0o755);
      const PATH = `${String(shim)}:${env.PATH}`;
      const text = (name: string, from: string) => from.replaceAll("a", name.replace(/\W/g, "_"));
      const stage = async () => {
        for (const name of names) write(root, name, text(name, before));
        await git(root, "add", "-A");
        for (const name of names.slice(0, 2)) write(root, name, text(name, before) + tidy.replace("a", "unstaged"));
      };

      await stage();
      const failed = await bun(root, [...writing[command], "--staged"], { PATH, FAILS_TO_STORE: "1" });
      expect(failed.stderr).toContain(
        "error: Cannot write the changed staged files to the index\n  The index is unchanged. Run this again\n  fatal: unable to write\n",
      );
      expect(failed.exitCode).toBe(2);
      expect(await git(root, "show", ":one.js")).toBe(text("one.js", before));
      expect(await git(root, "show", ":whole.js")).toBe(text("whole.js", after[command]));

      await stage();
      const { stderr, exitCode } = await bun(root, [...writing[command], "--staged"], { PATH });
      expect({ exitCode, stderr: exitCode === 0 ? "" : stderr }).toEqual({ exitCode: 0, stderr: "" });
      for (const name of names) expect(await git(root, "show", `:${name}`)).toBe(text(name, after[command]));
      expect(await git(root, "status", "--porcelain")).toBe("MM one.js\nMM two.js\nM  whole.js\n");
    },
  );

  test("each partly staged file gets its own staged version, also from a pack", async () => {
    const names = ["one.js", "sub/two.js", "three.js", "sub/deep/four.js"];
    using repo = await repository(Object.fromEntries(names.map(name => [name, tidy])));
    const { root } = repo;
    // With this, git keeps what it's sent as a pack.
    await git(root, "config", "fastimport.unpackLimit", "1");
    const text = (name: string, from: string) => from.replaceAll("a", name.replace(/\W/g, "_"));
    for (const name of names) write(root, name, text(name, before));
    await git(root, "add", "-A");
    const unstaged = "export const unstaged = 1;\n";
    for (const name of names) write(root, name, text(name, before) + unstaged);

    const { stderr, exitCode } = await bun(join(root, "sub"), [...writing[command], "--staged", ".."]);
    expect({ exitCode, stderr: exitCode === 0 ? "" : stderr }).toEqual({ exitCode: 0, stderr: "" });
    for (const name of names) {
      expect(await git(root, "show", `:${name}`)).toBe(text(name, after[command]));
      expect(read(root, name)).toBe(text(name, after[command]) + unstaged);
    }
    expect(await git(root, "diff", "--shortstat")).toBe(" 4 files changed, 4 insertions(+)\n");
    expect(await git(root, "fsck", "--no-dangling")).toBe("");
  });

  test("a partly staged file with a filter in .gitattributes isn't written", async () => {
    // Git stores what the filter makes of the file, so the blob isn't the text to put back.
    using repo = await repository({
      ".gitattributes": "partly.js filter=crypt\n",
      "partly.js": tidy,
      "whole.js": tidy,
    });
    const { root } = repo;
    for (const name of ["partly.js", "whole.js"]) write(root, name, before);
    await git(root, "add", "-A");
    const more = before + "export const unstaged = 1;\n";
    write(root, "partly.js", more);

    const refused = async () => {
      const { stderr, exitCode } = await bun(root, [...writing[command], "--staged"]);
      expect(stderr).toContain(
        "its staged version cannot be written, because .gitattributes sets a filter for it\n  Stage the rest of the file with git add. Then run this again.\n",
      );
      expect(stderr).toContain("partly.js");
      expect(exitCode).toBe(2);
      expect(await git(root, "show", ":partly.js")).toBe(before);
      expect(read(root, "partly.js")).toBe(more);
    };
    await refused();
    // The same with a configuration of oxlint, whose other errors have exit code 1.
    write(root, ".oxlintrc.json", "{}");
    await refused();
  });

  test.skipIf(isWindows || isRoot)("a file on disk that can't be written is an error", async () => {
    using repo = await repository({ "partly.js": tidy });
    const { root } = repo;
    write(root, "partly.js", before);
    await git(root, "add", "-A");
    const more = before + "export const unstaged = 1;\n";
    write(root, "partly.js", more);
    chmodSync(join(root, "partly.js"), 0o444);

    const { stderr, exitCode } = await bun(root, [...writing[command], "--staged"]);
    expect(stderr).toContain(
      `error: partly.js: only the staged version was ${done[command]}. The file on disk has unstaged changes and was left as it is, because it could not be written: `,
    );
    expect(exitCode).toBe(2);
    expect(await git(root, "show", ":partly.js")).toBe(after[command]);
    expect(read(root, "partly.js")).toBe(more);
  });

  test.skipIf(isWindows)("works in a pre-commit hook, on the index of that commit", async () => {
    using repo = await repository({ "a.js": tidy, "b.js": tidy });
    const { root } = repo;
    const hook = ".git/hooks/pre-commit";
    const words = [bunExe(), ...writing[command], "--staged"].map(it => `'${it}'`).join(" ");
    write(root, hook, `#!/bin/sh\nexec ${words}\n`);
    chmodSync(join(root, hook), 0o755);

    write(root, "a.js", before);
    await git(root, "add", "a.js");
    await git(root, "commit", "-q", "-m", "what is staged");
    expect(await git(root, "show", "HEAD:a.js")).toBe(after[command]);
    // `git commit -a` gives the hook a separate index file.
    write(root, "b.js", before);
    await git(root, "commit", "-q", "-a", "-m", "all");
    expect(await git(root, "show", "HEAD:b.js")).toBe(after[command]);
    expect(await git(root, "status", "--porcelain")).toBe("");
    // The commit gets the staged version of a partly staged file, and the rest stays unstaged.
    write(root, "a.js", before);
    await git(root, "add", "a.js");
    const unstaged = "export const unstaged = 1;\n";
    write(root, "a.js", before + unstaged);
    await git(root, "commit", "-q", "-m", "a part of a file");
    expect(await git(root, "show", "HEAD:a.js")).toBe(after[command]);
    expect(read(root, "a.js")).toBe(after[command] + unstaged);
    expect(await git(root, "status", "--porcelain")).toBe(" M a.js\n");
  });

  test.skipIf(isWindows)("git never runs programs named in the repository's config", async () => {
    using repo = await repository({ "a.js": tidy, "b.js": tidy, ".gitattributes": "*.js diff=mine\n" });
    const { root } = repo;
    const program = join(root, "program.sh");
    writeFileSync(program, `#!/bin/sh\necho ran >> '${join(root, "ran.txt")}'\n`);
    chmodSync(program, 0o755);
    for (const key of ["diff.external", "diff.mine.textconv", "diff.mine.command", "core.pager", "pager.diff"]) {
      await git(root, "config", key, program);
    }
    write(root, "a.js", before);
    await git(root, "add", "a.js");
    write(root, "b.js", before);
    const more = { GIT_EXTERNAL_DIFF: program, GIT_PAGER: program, PAGER: program };
    expect(await selected(root, root, [command, "--staged"], more)).toEqual(["a.js"]);
    expect(await selected(root, root, [command, "--changed"], more)).toEqual(["a.js", "b.js"]);
    const { exitCode } = await bun(root, [...writing[command], "--staged"], more);
    expect(existsSync(join(root, "ran.txt"))).toBe(false);
    expect(exitCode).toBe(0);
  });
});

test.concurrent("bun lint --staged -f json prints an empty result if nothing is staged", async () => {
  using repo = await repository({ "a.js": before });
  const { stdout, stderr, exitCode } = await bun(repo.root, ["lint", "--staged", "-f", "json"]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "[]\n", stderr: "No staged files to lint\n", exitCode: 0 });
});

test.concurrent(
  "with an oxlint config, bun lint --staged and --changed print the same messages, also on stderr",
  async () => {
    using repo = await repository({ ".oxlintrc.json": "{}", "a.js": before });
    expect(await bun(repo.root, ["lint", "--staged"])).toEqual({
      stdout: "",
      stderr: "No staged files to lint\n",
      exitCode: 0,
    });
    expect(await bun(repo.root, ["lint", "--changed=nothing"])).toEqual({
      stdout: "",
      stderr: 'error: "nothing" is not a branch, tag or commit in this repository\n',
      exitCode: 2,
    });
  },
);

describe.concurrent("bun lint --staged --fix fixes both versions of a partly staged file", () => {
  // One problem that can be fixed, and one that cannot.
  const staged = "let a = 1;\nexport { a };\nif (a) {\n}\n";
  const fixed = staged.replace("let", "const");
  const unstaged = "export const unstaged = 1;\n";
  const rules = ["--rule", "prefer-const: error", "--rule", "no-empty: error"];

  async function partlyStaged(ext: string, more: Record<string, string> = {}) {
    const repo = await repository({ [`partly.${ext}`]: tidy, [`whole.${ext}`]: tidy, ...more });
    write(repo.root, `partly.${ext}`, staged);
    write(repo.root, `whole.${ext}`, before);
    await git(repo.root, "add", "-A");
    write(repo.root, `partly.${ext}`, staged + unstaged);
    return repo;
  }

  async function isFixed(root: string, ext: string) {
    expect(read(root, `partly.${ext}`)).toBe(fixed + unstaged);
    expect(await git(root, "show", `:partly.${ext}`)).toBe(fixed);
    expect(await git(root, "show", `:whole.${ext}`)).toBe(after.lint);
    expect(await git(root, "status", "--porcelain")).toBe(`MM partly.${ext}\nM  whole.${ext}\n`);
  }

  test("in the default format", async () => {
    using repo = await partlyStaged("js");
    const { stdout, stderr, exitCode } = await bun(repo.root, ["lint", "--staged", "--fix", ...rules]);
    expect(stdout.match(/\b(prefer-const|no-empty)$|partly\.js:\d+:\d+$/gm)).toEqual(["no-empty", "partly.js:3:8"]);
    expect(stdout).toEndWith("\n\n1 problem (1 error, 0 warnings)\n");
    expect(stderr).toContain("Fixed 2 problems in 2 files\n");
    expect(stderr).toContain("Linted 2 files ");
    expect(stderr).not.toContain("unstaged");
    expect(exitCode).toBe(1);
    await isFixed(repo.root, "js");
  });

  const typed = ["--type-aware", "--rule", "@typescript-eslint/await-thenable: error"];
  const oxlintrc = JSON.stringify({ rules: { "prefer-const": "error", "no-empty": "error" } });
  test.each([
    ["without a configuration file", "js", {}, rules],
    ["with a rule that needs types", "ts", { "tsconfig.json": "{}" }, [...rules, ...typed]],
    ["with a configuration of oxlint", "js", { ".oxlintrc.json": oxlintrc }, []],
  ] as const)("as JSON, %s", async (_, ext, more, flags) => {
    using repo = await partlyStaged(ext, more);
    const { stdout, stderr, exitCode } = await bun(repo.root, ["lint", "--staged", "--fix", "-f", "json", ...flags]);
    const printed = JSON.parse(stdout);
    if (Array.isArray(printed)) {
      const of = (name: string) => printed.find(it => it.filePath.endsWith(name));
      // The output is the staged version, which is what was linted.
      expect(of(`partly.${ext}`)).toMatchObject({
        messages: [{ ruleId: "no-empty" }],
        errorCount: 1,
        fixableErrorCount: 0,
        output: fixed,
      });
      expect(of(`whole.${ext}`)).toMatchObject({ messages: [], output: after.lint });
    } else {
      expect(printed.diagnostics.map(it => `${it.filename}: ${it.code}`)).toEqual(["partly.js: eslint(no-empty)"]);
    }
    expect(stderr).not.toContain("unstaged");
    expect(exitCode).toBe(1);
    await isFixed(repo.root, ext);
  });

  test("with a rule of a JavaScript plugin", async () => {
    const rule = `{
  meta: { fixable: "code" },
  create: context => ({
    Literal(node) {
      if (node.value === 1) context.report({ node, message: "No 1", fix: fixer => fixer.replaceText(node, "2") });
    },
  }),
}`;
    const config = `export default [{ plugins: { local: { rules: { "no-one": ${rule} } } }, rules: { "local/no-one": "error" } }];\n`;
    using repo = await partlyStaged("js", { "eslint.config.js": config });
    const { stderr, exitCode } = await bun(repo.root, ["lint", "--staged", "--fix"]);
    expect(stderr).not.toContain("warn");
    expect(exitCode).toBe(0);
    expect(await git(repo.root, "show", ":partly.js")).toBe(staged.replace("1", "2"));
    expect(read(repo.root, "partly.js")).toBe((staged + unstaged).replaceAll("1", "2"));
  });

  const withoutTypes =
    "warn: partly.ts: the file on disk has unstaged changes and was fixed without types. A fix that needs types is only in the staged version\n";

  test.each([
    ["without a configuration file", {}, ["--rule", "@typescript-eslint/no-unnecessary-type-assertion: error"]],
    [
      "with a configuration of oxlint",
      { ".oxlintrc.json": '{ "rules": { "typescript/no-unnecessary-type-assertion": "error" } }' },
      [],
    ],
  ] as const)("a fix that needs types is only in the staged version, with a warning, %s", async (_, more, flags) => {
    const needless = "declare const kit: { title: string };\nexport const title = () => kit.title as string;\n";
    using repo = await repository({
      "tsconfig.json": '{ "compilerOptions": { "lib": ["es2022"], "types": [] } }',
      ...more,
    });
    const { root } = repo;
    write(root, "partly.ts", needless);
    await git(root, "add", "-A");
    write(root, "partly.ts", needless + unstaged);
    const { stderr, exitCode } = await bun(root, ["lint", "--fix", "--staged", "--type-aware", ...flags]);
    expect(stderr).toContain(withoutTypes);
    expect(exitCode).toBe(0);
    expect(await git(root, "show", ":partly.ts")).toBe(needless.replace(" as string", ""));
    expect(read(root, "partly.ts")).toBe(needless + unstaged);
  });

  // This is what `getParserServices` in @typescript-eslint/utils does. `reads` is what the rule does with the types.
  const typedRule = (reads: string) => `{
  meta: { fixable: "code" },
  create(context) {
    const services = context.sourceCode.parserServices;
    if (services.program == null) {
      throw new Error("You have used a rule which requires type information, but don't have parserOptions set to generate type information for this file. See https://tseslint.com/typed-linting for enabling linting with type information.\\nParser: (unknown)");
    }
    return {
      Literal(node) {
        if (node.value !== 1) return;
        ${reads}
        context.report({ node, message: "No 1", fix: fixer => fixer.replaceText(node, "2") });
      },
    };
  },
}`;
  test.each([
    ["reads types", 'if (typeof services.getTypeAtLocation(node).flags !== "number") return;', true],
    ["asks for types and reads none", "", false],
  ])("a rule of a JavaScript plugin that %s", async (_, reads, needsTypes) => {
    using repo = await repository({
      ".gitignore": "node_modules\n",
      "tsconfig.json": '{ "compilerOptions": { "lib": ["es2022"], "types": [] } }',
      "node_modules/typescript/package.json": '{ "name": "typescript", "version": "6.0.3" }',
      "eslint.config.mjs": `export default [{
  files: ["**/*.ts"],
  languageOptions: { parser: { meta: { name: "typescript-eslint/parser" } }, parserOptions: { projectService: true } },
  plugins: { local: { rules: { typed: ${typedRule(reads)} } } },
  rules: { "local/typed": "error" },
}];\n`,
    });
    const { root } = repo;
    write(root, "partly.ts", tidy);
    await git(root, "add", "-A");
    write(root, "partly.ts", tidy + unstaged);
    const { stderr, exitCode } = await bun(root, ["lint", "--fix", "--staged"]);
    expect(stderr.split("\n").filter(it => it.startsWith("warn: "))).toEqual(
      needsTypes ? [withoutTypes.trimEnd()] : [],
    );
    expect(exitCode).toBe(0);
    expect(await git(root, "show", ":partly.ts")).toBe(tidy.replace("1", "2"));
    expect(read(root, "partly.ts")).toBe(needsTypes ? tidy + unstaged : (tidy + unstaged).replaceAll("1", "2"));
  });

  test("a file on disk that only the parser of the config can read keeps its text, with a warning", async () => {
    // `import.source(..)` is a syntax error for Bun's parser, but Babel may accept it.
    using repo = await repository({
      "eslint.config.mjs": `export default [{
  languageOptions: { parser: { meta: { name: "@babel/eslint-parser" }, parseForESLint() { throw new Error("called"); } } },
  rules: { "prefer-const": "error" },
}];\n`,
      "partly.mjs": tidy,
    });
    const { root } = repo;
    write(root, "partly.mjs", before);
    await git(root, "add", "-A");
    const more = before + "export const b = await import.source('./b.wasm');\n";
    write(root, "partly.mjs", more);
    const { stderr, exitCode } = await bun(root, ["lint", "--fix", "--staged"]);
    expect(stderr).toContain(
      "warn: partly.mjs: only the staged version was fixed. The file on disk has unstaged changes and was left as it is, because it can only be read by the parser in your config or by eslint\n",
    );
    expect(exitCode).toBe(0);
    expect(await git(root, "show", ":partly.mjs")).toBe(after.lint);
    expect(read(root, "partly.mjs")).toBe(more);
  });

  test("a file on disk that already has the fixes isn't linted again", async () => {
    using repo = await repository({ "partly.js": tidy });
    write(repo.root, "partly.js", before);
    await git(repo.root, "add", "-A");
    write(repo.root, "partly.js", after.lint);
    const { stderr, exitCode } = await bun(repo.root, [...writing.lint, "--staged"]);
    expect(stderr).not.toContain("warn");
    expect(exitCode).toBe(0);
    expect(await git(repo.root, "status", "--porcelain")).toBe("M  partly.js\n");
  });

  test("a file on disk that can't be linted keeps its text, with the reason", async () => {
    const plugin = `{
  rules: {
    "no-boom": { create: () => ({ Identifier(node) { if (node.name === "boom") throw new Error("It went boom"); } }) },
  },
  processors: { whole: { preprocess: text => [text], postprocess: messages => messages.flat(), supportsAutofix: true } },
}`;
    const config = `export default [
  { plugins: { local: ${plugin} }, rules: { "local/no-boom": "error", "prefer-const": "error" } },
  { files: ["processed.js"], processor: "local/whole" },
];\n`;
    const unstagedLines = {
      "throws.js": "export const boom = 1;\n",
      "comment.js": "/* eslint no-var: [ */\n",
      "processed.js": unstaged,
    };
    const names = Object.keys(unstagedLines) as (keyof typeof unstagedLines)[];
    using repo = await repository({ "eslint.config.js": config, ...Object.fromEntries(names.map(it => [it, tidy])) });
    const { root } = repo;
    for (const name of names) write(root, name, before);
    await git(root, "add", "-A");
    for (const name of names) write(root, name, before + unstagedLines[name]);

    const { stderr, exitCode } = await bun(root, ["lint", "--fix", "--staged"]);
    const warnings = stderr.split("\n").filter(it => it.startsWith("warn: "));
    const start = (name: string) =>
      `warn: ${name}: only the staged version was fixed. The file on disk has unstaged changes and was left as it is, because it `;
    expect(warnings).toEqual([
      expect.stringContaining(start("comment.js") + "could not be linted: "),
      start("processed.js") + "is linted by a processor or by eslint",
      start("throws.js") + "made a rule fail: It went boom",
    ]);
    expect(exitCode).toBe(0);
    for (const name of names) {
      expect(await git(root, "show", `:${name}`)).toBe(after.lint);
      expect(read(root, name)).toBe(before + unstagedLines[name]);
    }
  });

  test.skipIf(isWindows)(
    "a file below a directory that was replaced by a symlink isn't looked for on disk",
    async () => {
      using repo = await repository({ "one/f.js": tidy, "two/f.js": before });
      const { root } = repo;
      write(root, "one/f.js", before);
      await git(root, "add", "-A");
      rmSync(join(root, "one"), { recursive: true });
      symlinkSync("two", join(root, "one"));
      const { exitCode } = await bun(root, [...writing.lint, "--staged"]);
      expect(exitCode).toBe(0);
      expect(await git(root, "show", ":one/f.js")).toBe(after.lint);
      // Through the link, one/f.js is this file, which isn't staged.
      expect(read(root, "two/f.js")).toBe(before);
      expect(await git(root, "status", "--porcelain", "--", "two")).toBe("");
    },
  );

  test("a partly staged file with nothing to fix isn't written", async () => {
    using repo = await partlyStaged("js");
    const { stderr, exitCode } = await bun(repo.root, ["lint", "--staged", "--fix", "--rule", "no-empty: error"]);
    expect(stderr).not.toContain("unstaged");
    expect(exitCode).toBe(1);
    expect(read(repo.root, "partly.js")).toBe(staged + unstaged);
    expect(await git(repo.root, "show", ":partly.js")).toBe(staged);
  });
});

describe.concurrent("bun lint --staged reads the staged version of a partly staged file", () => {
  const unix = ["-f", "unix"];

  describe("with type information", () => {
    const flags = ["--type-aware", "--type-check", "--rule", "@typescript-eslint/await-thenable: error", ...unix];
    // Fewer declarations to load.
    const tsconfig = JSON.stringify({ compilerOptions: { lib: ["es2015"], types: [] } });
    const takesNumber = "export async function f(a: number) {\n  await a;\n}\n";
    const takesString = "export async function f(a: string) {\n  return a;\n}\n";
    const calls = 'import { f } from "../lib/f";\nlet x = "";\nexport const g = () => {\n  f(x);\n};\n';

    test("for the file itself and for a file that imports it, in every --fix pass", async () => {
      using repo = await repository({ "tsconfig.json": tsconfig, "lib/f.ts": tidy, "src/whole.ts": tidy });
      write(repo.root, "lib/f.ts", takesNumber);
      write(repo.root, "src/whole.ts", calls);
      await git(repo.root, "add", "-A");
      write(repo.root, "lib/f.ts", takesString);
      // whole.ts is rechecked after `let` is fixed.
      const fix = ["--fix", "--rule", "prefer-const: error"];
      const { stdout, exitCode } = await bun(repo.root, ["lint", "--staged", ...flags, ...fix]);
      expect(stdout).toContain("f.ts:2:3: ");
      expect(stdout).toContain("await-thenable");
      expect(stdout).toMatch(/whole\.ts:4:5: .*TS2345/);
      expect(exitCode).toBe(1);
      expect(read(repo.root, "src/whole.ts")).toBe(calls.replace("let", "const"));
    });

    test.each([
      ["is staged too, but isn't linted", true],
      ["only has unstaged changes", false],
    ])("for an imported file that %s", async (_, isStaged) => {
      using repo = await repository({ "tsconfig.json": tsconfig, "lib/f.ts": takesNumber, "src/whole.ts": tidy });
      if (isStaged) write(repo.root, "lib/f.ts", takesNumber + "\n");
      write(repo.root, "src/whole.ts", calls);
      await git(repo.root, "add", "-A");
      write(repo.root, "lib/f.ts", takesString);
      const { stdout, exitCode } = await bun(repo.root, ["lint", "--staged", ...flags, "src"]);
      expect(stdout).not.toContain("f.ts");
      expect(stdout).toMatch(/whole\.ts:4:5: .*TS2345/);
      expect(exitCode).toBe(1);
    });

    test("for a new file that was deleted after it was staged", async () => {
      using repo = await repository({ "tsconfig.json": tsconfig, "src/whole.ts": tidy });
      write(repo.root, "lib/f.ts", takesNumber);
      write(repo.root, "src/whole.ts", calls);
      await git(repo.root, "add", "-A");
      rmSync(join(repo.root, "lib"), { recursive: true });
      const { stdout, exitCode } = await bun(repo.root, ["lint", "--staged", ...flags]);
      expect(stdout).toContain("f.ts:2:3: ");
      expect(stdout).toContain("await-thenable");
      expect(stdout).toMatch(/whole\.ts:4:5: .*TS2345/);
      expect(exitCode).toBe(1);
    });

    test.skipIf(isWindows)(
      "for a file passed through a symlinked path, and a package.json with a byte order mark",
      async () => {
        const module = {
          "package.json": '\uFEFF{ "type": "module" }',
          "tsconfig.json": '{ "compilerOptions": { "module": "nodenext", "lib": ["es2015"], "types": [] } }',
        };
        using repo = await repository({ ...module, "a.ts": tidy });
        const { root } = repo;
        write(root, "a.ts", "export async function f(a: number) {\n  await a;\n  return import.meta;\n}\n");
        write(root, "package.json", module["package.json"] + "\n");
        await git(root, "add", "-A");
        write(root, "a.ts", tidy);
        write(root, "package.json", module["package.json"]);
        using links = tempDir("bun-lint-git-link", {});
        symlinkSync(root, join(String(links), "link"));
        const { stdout, exitCode } = await bun(root, [
          "lint",
          "--staged",
          ...flags,
          join(String(links), "link", "a.ts"),
        ]);
        expect(stdout).toContain("a.ts:2:3: ");
        expect(stdout).toMatch(/^1 problem$/m);
        expect(exitCode).toBe(1);
      },
    );
  });

  test("for a file that no tsconfig.json includes", async () => {
    const code = "export function f() {\n  let a = 1;\n  a = 2;\n  return a;\n}\n";
    using repo = await repository({ "tsconfig.json": "{}", "partly.js": tidy, "whole.js": tidy });
    for (const name of ["partly.js", "whole.js"]) write(repo.root, name, code);
    await git(repo.root, "add", "-A");
    write(repo.root, "partly.js", tidy);
    const rules = ["--rule", "@typescript-eslint/await-thenable: error", "--rule", "no-useless-assignment: error"];
    const { stdout, exitCode } = await bun(repo.root, ["lint", "--staged", "--type-aware", ...rules]);
    expect(stdout.match(/Reassigned on line 3 before it's read\./g)).toHaveLength(2);
    expect(exitCode).toBe(1);
  });

  test("for a rule that follows imports", async () => {
    using repo = await repository({ "partly.js": tidy, "whole.js": tidy });
    write(repo.root, "partly.js", tidy + "\n");
    write(repo.root, "whole.js", 'import { b } from "./partly.js";\nexport { b };\n');
    await git(repo.root, "add", "-A");
    write(repo.root, "partly.js", tidy + tidy.replace("a", "b"));
    const { stdout, exitCode } = await bun(repo.root, ["lint", "--staged", "--rule", "import/named: error", ...unix]);
    expect(stdout).toContain("whole.js:1:10: b not found in './partly.js'");
    expect(exitCode).toBe(1);
  });

  test("--fix-dry-run fixes it because it doesn't write files", async () => {
    using repo = await repository({ "partly.js": tidy, "whole.js": tidy });
    for (const name of ["partly.js", "whole.js"]) write(repo.root, name, before);
    await git(repo.root, "add", "-A");
    write(repo.root, "partly.js", tidy);
    const flags = ["--fix-dry-run", "--rule", "prefer-const: error", "-f", "json"];
    const { stdout, exitCode } = await bun(repo.root, ["lint", "--staged", ...flags]);
    const outputs = JSON.parse(stdout).map(it => [basename(it.filePath), it.output]);
    expect(outputs.sort()).toEqual([
      ["partly.js", after.lint],
      ["whole.js", after.lint],
    ]);
    expect(exitCode).toBe(0);
    expect(read(repo.root, "partly.js")).toBe(tidy);
  });
});

describe.concurrent("bun lint --staged lints what will be committed", () => {
  const clean = "console.log(1);\n";
  const broken = "debugger;\n" + clean;
  const lint = (root: string, ...more: string[]) => bun(root, ["lint", "--staged", "-f", "unix", ...more]);

  test("a staged `debugger` is reported after it's removed on disk", async () => {
    using repo = await repository({ "f.js": clean });
    write(repo.root, "f.js", broken);
    await git(repo.root, "add", "f.js");
    write(repo.root, "f.js", clean);
    const { stdout, exitCode } = await lint(repo.root);
    expect(stdout).toContain("f.js:1:1: Unexpected 'debugger' statement.");
    expect(exitCode).toBe(1);
    expect(read(repo.root, "f.js")).toBe(clean);
  });

  test("a `debugger` that's only on disk isn't reported", async () => {
    using repo = await repository({ "f.js": clean });
    write(repo.root, "f.js", clean + clean);
    await git(repo.root, "add", "f.js");
    write(repo.root, "f.js", broken);
    const { stdout, exitCode } = await lint(repo.root);
    expect(stdout).toBe("");
    expect(exitCode).toBe(0);
  });

  test("a file that's the same on disk and in the index is linted as usual", async () => {
    using repo = await repository({ "f.js": clean });
    write(repo.root, "f.js", broken);
    await git(repo.root, "add", "f.js");
    const { stdout, exitCode } = await lint(repo.root);
    expect(stdout).toContain("f.js:1:1: Unexpected 'debugger' statement.");
    expect(exitCode).toBe(1);
  });

  test("a staged deletion isn't linted, even if the file is still on disk", async () => {
    using repo = await repository({ "deleted.js": broken, "untracked.js": broken, "kept.js": clean });
    await git(repo.root, "rm", "-q", "deleted.js");
    await git(repo.root, "rm", "-q", "--cached", "untracked.js");
    write(repo.root, "kept.js", clean + clean);
    await git(repo.root, "add", "kept.js");
    expect(await selected(repo.root, repo.root, ["lint", "--staged"])).toEqual(["kept.js"]);
    const { stdout, exitCode } = await lint(repo.root);
    expect(stdout).toBe("");
    expect(exitCode).toBe(0);
  });

  test("a new file that was deleted after it was staged is linted", async () => {
    using repo = await repository({ "kept/a.js": clean });
    const { root } = repo;
    write(root, "sub/gone.js", broken);
    await git(root, "add", "-A");
    rmSync(join(root, "sub"), { recursive: true });
    const { stdout, exitCode } = await lint(root);
    expect(stdout).toContain("gone.js:1:1: Unexpected 'debugger' statement.");
    expect(exitCode).toBe(1);
    expect(existsSync(join(root, "sub"))).toBe(false);

    // Arguments and ignore patterns still apply.
    expect(await selected(root, root, ["lint", "--staged"])).toEqual(["sub/gone.js"]);
    expect(await selected(root, root, ["lint", "--staged", "**/*.js"])).toEqual(["sub/gone.js"]);
    expect(await selected(root, root, ["lint", "--staged", "kept"])).toEqual([]);
    expect(await selected(root, root, ["lint", "--staged", "--ignore-pattern", "sub/**"])).toEqual([]);
    expect(await selected(root, root, ["lint", "--staged", ".", "!kept/other.js"])).toEqual(["sub/gone.js"]);
    expect(await selected(root, root, ["lint", "--staged", ".", "!sub/gone.js"])).toEqual([]);
    expect(await selected(root, root, ["lint", "--staged", "**/*.js", "!sub"])).toEqual([]);
    // Without this flag, an argument that doesn't match anything on disk is an error.
    const tolerant = ["lint", "--staged", "--no-error-on-unmatched-pattern"];
    expect(await selected(root, root, [...tolerant, "sub/gone.js"])).toEqual(["sub/gone.js"]);
    expect(await selected(root, root, [...tolerant, "sub"])).toEqual(["sub/gone.js"]);
    expect(await selected(root, root, [...tolerant, "sub/gone.jsx"])).toEqual([]);
  });

  test("--fix doesn't recreate a file that was deleted after it was staged", async () => {
    using repo = await repository({ "kept.js": clean });
    write(repo.root, "gone.js", before);
    await git(repo.root, "add", "-A");
    rmSync(join(repo.root, "gone.js"));
    const { stderr, exitCode } = await bun(repo.root, [...writing.lint, "--staged"]);
    expect(stderr).toContain("Fixed 1 problem in 1 file\n");
    expect(stderr).not.toContain("warn");
    expect(exitCode).toBe(0);
    expect(existsSync(join(repo.root, "gone.js"))).toBe(false);
    expect(await git(repo.root, "show", ":gone.js")).toBe(after.lint);
    expect(await git(repo.root, "status", "--porcelain")).toBe("AD gone.js\n");
  });

  test.skipIf(isWindows)("a staged file that was replaced by a symlink on disk is linted", async () => {
    using repo = await repository({ "target.js": clean });
    write(repo.root, "f.js", broken);
    await git(repo.root, "add", "-A");
    rmSync(join(repo.root, "f.js"));
    symlinkSync("target.js", join(repo.root, "f.js"));
    const { stdout, exitCode } = await lint(repo.root);
    expect(stdout).toContain("f.js:1:1: Unexpected 'debugger' statement.");
    expect(exitCode).toBe(1);
  });
});

describe.concurrent("bun fmt --staged reads a partly staged file with the checkout's line endings", () => {
  const crlf = (text: string) => text.replaceAll("\n", "\r\n");
  const two = tidy + tidy.replace("a", "b");

  test("when git stores LF and checks out CRLF", async () => {
    using repo = await repository({ ".gitattributes": "*.js text eol=crlf\n", "partly.js": tidy, "whole.js": tidy });
    const { root } = repo;
    for (const name of ["partly.js", "whole.js"]) write(root, name, crlf(two));
    await git(root, "add", "-A");
    write(root, "partly.js", crlf(tidy));
    expect(await git(root, "show", ":partly.js")).toBe(two);
    for (const flags of [["--check"], []]) {
      const { stderr, exitCode } = await bun(root, ["fmt", "--staged", "--end-of-line", "crlf", ...flags]);
      expect(stderr).not.toContain("partly.js");
      expect(exitCode).toBe(0);
    }
    // Same result as whole.js, which is read from disk.
    const { stdout, stderr, exitCode } = await bun(root, ["fmt", "--staged", "--check", "--end-of-line", "lf"]);
    expect(stdout + stderr).toMatch(/\b2 files\b/);
    expect(exitCode).toBe(1);
  });

  test("in a language that only a Prettier plugin supports", async () => {
    // Stubs. This Prettier collapses repeated spaces and uses the configured line ending.
    using repo = await repository({
      ".gitattributes": "*.astro text eol=crlf\n",
      ".gitignore": "node_modules\n",
      ".prettierrc": '{ "plugins": ["prettier-plugin-astro"], "endOfLine": "crlf" }\n',
      "node_modules/prettier/package.json": '{ "name": "prettier", "version": "3.0.0", "main": "index.cjs" }',
      "node_modules/prettier/index.cjs": `const fs = require("node:fs");
exports.resolveConfig = async (file, { config }) => JSON.parse(fs.readFileSync(config, "utf8"));
exports.format = async (text, { endOfLine }) =>
  text.replace(/ +/g, " ").replace(/\\r?\\n/g, endOfLine === "crlf" ? "\\r\\n" : "\\n");
`,
      "node_modules/prettier-plugin-astro/package.json": '{ "name": "prettier-plugin-astro", "version": "4.0.0" }',
      "tidy.astro": "<p>a</p>\r\n",
      "messy.astro": "<p>a</p>\r\n",
    });
    const { root } = repo;
    write(root, "tidy.astro", "<p >b</p>\r\n");
    write(root, "messy.astro", "<p   >b</p>\r\n");
    await git(root, "add", "-A");
    // On disk it's the other way around.
    write(root, "tidy.astro", "<p   >c</p>\r\n");
    write(root, "messy.astro", "<p >c</p>\r\n");
    expect(await git(root, "show", ":tidy.astro")).toBe("<p >b</p>\n");
    const { stdout, stderr, exitCode } = await bun(root, ["fmt", "--staged", "--check"]);
    expect(stdout + stderr).toContain("messy.astro");
    expect(stdout + stderr).not.toContain("tidy.astro");
    expect(exitCode).toBe(1);
  });

  test("when git doesn't convert line endings", async () => {
    using repo = await repository({ "partly.js": tidy });
    const { root } = repo;
    write(root, "partly.js", crlf(two));
    await git(root, "add", "-A");
    write(root, "partly.js", crlf(tidy));
    expect(await git(root, "show", ":partly.js")).toBe(crlf(two));
    const { stdout, stderr, exitCode } = await bun(root, ["fmt", "--staged", "--check", "--end-of-line", "lf"]);
    expect(stdout + stderr).toContain("partly.js");
    expect(exitCode).toBe(1);
  });

  test("when git doesn't convert line endings and one line on disk ends in CRLF", async () => {
    using repo = await repository({ "partly.js": tidy });
    const { root } = repo;
    write(root, "partly.js", two);
    await git(root, "add", "-A");
    write(root, "partly.js", two + crlf(tidy.replace("a", "c")));
    const { stdout, stderr, exitCode } = await bun(root, ["fmt", "--staged", "--check", "--end-of-line", "lf"]);
    expect(stdout + stderr).not.toContain("partly.js");
    expect(exitCode).toBe(0);
  });
});

describe.concurrent.each(commands)(
  "bun %s --staged writes a partly staged file with the line endings of its blob",
  command => {
    const crlf = (text: string) => text.replaceAll("\n", "\r\n");
    const unstaged = tidy.replace("a", "b");
    // `bun lint --fix` keeps the line endings of what it reads, which has CRLF in each of these.
    const flags = command === "fmt" ? ["--end-of-line", "crlf"] : [];

    test.each([
      ["stores LF and checks out CRLF", { ".gitattributes": "*.js text eol=crlf\n" }, (text: string) => text],
      ["doesn't convert line endings and the blob has CRLF", {}, crlf],
    ])("when git %s", async (_, more, stored) => {
      using repo = await repository({ ...more, "partly.js": tidy });
      const { root } = repo;
      write(root, "partly.js", crlf(before));
      await git(root, "add", "-A");
      write(root, "partly.js", crlf(before + unstaged));
      expect(await git(root, "show", ":partly.js")).toBe(stored(before));

      const { stderr, exitCode } = await bun(root, [...writing[command], "--staged", ...flags]);
      expect({ exitCode, stderr: exitCode === 0 ? "" : stderr }).toEqual({ exitCode: 0, stderr: "" });
      expect(await git(root, "show", ":partly.js")).toBe(stored(after[command]));
      expect(read(root, "partly.js")).toBe(crlf(after[command] + unstaged));
      // What git would check out is what is on disk, without the unstaged line.
      expect(await git(root, "diff", "--numstat")).toBe("1\t0\tpartly.js\n");
    });
  },
);

test.concurrent.each(commands)(
  "bun %s --staged stores LF for a partly staged file with the text attribute, whatever its blob has",
  async command => {
    const crlf = (text: string) => text.replaceAll("\n", "\r\n");
    using repo = await repository({ "partly.js": tidy, "whole.js": tidy });
    const { root } = repo;
    for (const name of ["partly.js", "whole.js"]) write(root, name, crlf(before));
    await git(root, "add", "-A");
    expect(await git(root, "show", ":partly.js")).toBe(crlf(before));
    // From here on, `git add` stores LF for these files.
    write(root, ".gitattributes", "*.js text\n");
    write(root, "partly.js", crlf(before + tidy.replace("a", "b")));

    const flags = command === "fmt" ? ["--end-of-line", "crlf"] : [];
    const { exitCode } = await bun(root, [...writing[command], "--staged", ...flags]);
    expect(exitCode).toBe(0);
    for (const name of ["partly.js", "whole.js"]) expect(await git(root, "show", `:${name}`)).toBe(after[command]);
  },
);

describe.concurrent("bun fmt --staged", () => {
  test("asks git to write nothing if only the line endings of the checkout differ", async () => {
    using repo = await repository({ ".gitattributes": "*.js text eol=crlf\n", "partly.js": "\n" });
    const { root } = repo;
    write(root, "partly.js", tidy.replaceAll("\n", "\r\n"));
    await git(root, "add", "-A");
    write(root, "partly.js", (tidy + tidy.replace("a", "b")).replaceAll("\n", "\r\n"));
    using trace = tempDir("bun-lint-git-trace", {});
    const { exitCode } = await bun(root, ["fmt", "--staged"], { GIT_TRACE: join(String(trace), "trace") });
    expect(exitCode).toBe(0);
    expect(read(String(trace), "trace")).not.toMatch(/check-attr|fast-import|update-index/);
    expect(await git(root, "show", ":partly.js")).toBe(tidy);
    expect(read(root, "partly.js")).toBe(tidy + tidy.replace("a", "b"));
  });

  test.each([
    ["nothing is configured", "", "false", true],
    ["core.autocrlf is true", "", "true", false],
    ["core.autocrlf is input", "", "input", false],
    ["the file has text=auto", "* text=auto\n", "false", false],
    ["the file has eol=lf", "*.js eol=lf\n", "false", false],
    ["the file has -text", "*.js -text\n", "true", true],
  ] as const)(
    "stores the CRLF that it writes as git add does, when %s",
    async (_, attributes, autocrlf, storesCrlf) => {
      using repo = await repository({ ".gitattributes": attributes, "partly.js": tidy, "whole.js": tidy });
      const { root } = repo;
      await git(root, "config", "core.autocrlf", autocrlf);
      for (const name of ["partly.js", "whole.js"]) write(root, name, before);
      await git(root, "add", "-A");
      write(root, "partly.js", before + tidy.replace("a", "b"));

      const { exitCode } = await bun(root, ["fmt", "--staged", "--end-of-line", "crlf"]);
      expect(exitCode).toBe(0);
      const stored = storesCrlf ? after.fmt.replaceAll("\n", "\r\n") : after.fmt;
      expect(await git(root, "show", ":whole.js")).toBe(stored);
      expect(await git(root, "show", ":partly.js")).toBe(stored);
      expect(await git(root, "diff", "--numstat")).toBe("1\t0\tpartly.js\n");
    },
  );

  test("sorts the Tailwind CSS classes of both versions of a partly staged file", async () => {
    // A stand-in for Tailwind CSS 4.
    using repo = await repository({
      ".gitignore": "node_modules\n",
      "bunfig.toml": "[fmt]\nsortTailwindcss = true\n",
      "node_modules/tailwindcss/package.json": '{ "name": "tailwindcss", "version": "4.0.0", "main": "index.js" }',
      "node_modules/tailwindcss/theme.css": "",
      "node_modules/tailwindcss/index.js": `const order = ["m-2", "flex", "p-4", "block"];
exports.__unstable__loadDesignSystem = async () => ({
  getClassOrder: classes => classes.map(name => [name, order.includes(name) ? BigInt(order.indexOf(name)) : null]),
});
`,
      "partly.jsx": "<a />;\n",
    });
    const { root } = repo;
    write(root, "partly.jsx", '<a className="p-4 flex m-2" />;\n');
    await git(root, "add", "-A");
    // Only the file on disk has `block`.
    write(root, "partly.jsx", '<a className="p-4 block flex m-2" />;\n');
    const { stderr, exitCode } = await bun(root, ["fmt", "--staged"]);
    expect(stderr).not.toContain("error");
    expect(exitCode).toBe(0);
    expect(await git(root, "show", ":partly.jsx")).toBe('<a className="m-2 flex p-4" />;\n');
    expect(read(root, "partly.jsx")).toBe('<a className="m-2 flex p-4 block" />;\n');
  });

  test("doesn't format a staged file that was deleted on disk", async () => {
    using repo = await repository({ "kept.js": tidy });
    const { root } = repo;
    for (const name of ["gone.js", "kept.js"]) write(root, name, before);
    await git(root, "add", "-A");
    rmSync(join(root, "gone.js"));
    const { stdout, exitCode } = await bun(root, ["fmt", "--staged"]);
    expect(stdout).toBe("kept.js\n");
    expect(exitCode).toBe(0);
    expect(await git(root, "show", ":gone.js")).toBe(before);
    expect(await git(root, "show", ":kept.js")).toBe(after.fmt);
    expect(existsSync(join(root, "gone.js"))).toBe(false);
  });

  test("stages what it wrote if an invalid option of another file's config ends the run", async () => {
    using repo = await repository({
      ".prettierrc": "{}\n",
      "bad/.prettierrc": '{ "printWidth": 1.5 }\n',
      "bad/a.js": tidy,
      "partly.js": tidy,
      "whole.js": tidy,
    });
    const { root } = repo;
    for (const name of ["bad/a.js", "partly.js", "whole.js"]) write(root, name, before);
    await git(root, "add", "-A");
    const unstaged = tidy.replace("a", "b");
    write(root, "partly.js", before + unstaged);

    const { stderr, exitCode } = await bun(root, ["fmt", "--staged"]);
    expect(stderr).toContain("error: Invalid printWidth value. Expected an integer, but received 1.5.\n");
    expect(exitCode).toBe(1);
    // Both were written on disk before the error was printed, so the index has them too.
    for (const name of ["partly.js", "whole.js"]) expect(await git(root, "show", `:${name}`)).toBe(after.fmt);
    expect(read(root, "partly.js")).toBe(after.fmt + unstaged);
    expect(await git(root, "status", "--porcelain")).toBe("M  bad/a.js\nMM partly.js\nM  whole.js\n");
  });

  test("writes both versions of a partly staged file that Prettier formats", async () => {
    // Stubs. This Prettier collapses repeated spaces, and fails on one word.
    using repo = await repository({
      ".gitignore": "node_modules\n",
      ".prettierrc": '{ "plugins": ["prettier-plugin-astro"] }\n',
      "node_modules/prettier/package.json": '{ "name": "prettier", "version": "3.0.0", "main": "index.cjs" }',
      "node_modules/prettier/index.cjs": `const fs = require("node:fs");
exports.resolveConfig = async (file, { config }) => JSON.parse(fs.readFileSync(config, "utf8"));
exports.format = async text => {
  if (text.includes("unfinished")) throw new SyntaxError("Unexpected token");
  return text.replace(/ +/g, " ");
};
`,
      "node_modules/prettier-plugin-astro/package.json": '{ "name": "prettier-plugin-astro", "version": "4.0.0" }',
      "partly.astro": "<p>a</p>\n",
      "typing.astro": "<p>a</p>\n",
    });
    const { root } = repo;
    for (const name of ["partly.astro", "typing.astro"]) write(root, name, "<p   >b</p>\n");
    await git(root, "add", "-A");
    write(root, "partly.astro", "<p   >b</p>\n<p   >c</p>\n");
    write(root, "typing.astro", "<p   >b</p>\n<p   unfinished\n");

    const { stderr, exitCode } = await bun(root, ["fmt", "--staged"]);
    expect(stderr).toContain(
      "warn: typing.astro: only the staged version was formatted. The file on disk has unstaged changes and was left as it is, because it could not be formatted: ",
    );
    expect(stderr).not.toContain("partly.astro");
    expect(exitCode).toBe(0);
    for (const name of ["partly.astro", "typing.astro"])
      expect(await git(root, "show", `:${name}`)).toBe("<p >b</p>\n");
    expect(read(root, "partly.astro")).toBe("<p >b</p>\n<p >c</p>\n");
    expect(read(root, "typing.astro")).toBe("<p   >b</p>\n<p   unfinished\n");
  });
});

test.concurrent.each(commands)("bun %s --staged only reads the files it needs from the index", async command => {
  using repo = await repository({ "asset.bin": "1", "other.js": tidy, "whole.js": tidy });
  const { root } = repo;
  write(root, "whole.js", tidy + tidy.replace("a", "b"));
  await git(root, "add", "-A");
  const looking = command === "lint" ? ["lint"] : ["fmt", "--check"];
  async function reads() {
    using trace = tempDir("bun-lint-git-trace", {});
    const { exitCode } = await bun(root, [...looking, "--staged"], { GIT_TRACE: join(String(trace), "trace") });
    expect(exitCode).toBe(0);
    return read(String(trace), "trace").includes("cat-file");
  }
  expect(await reads()).toBe(false);
  // Not staged, and nothing can import it.
  write(root, "asset.bin", "2");
  expect(await reads()).toBe(false);
  // Not staged either. A staged file can import it, which only matters to `bun lint`.
  write(root, "other.js", tidy + "\n");
  expect(await reads()).toBe(command === "lint");
  write(root, "whole.js", tidy);
  expect(await reads()).toBe(true);
});

test.concurrent.each(commands)(
  "bun %s --staged reports a file whose staged blob is missing from the clone",
  async command => {
    using repo = await repository({ "sub/partly.js": tidy });
    const { root } = repo;
    write(root, "sub/partly.js", before);
    await git(root, "add", "-A");
    write(root, "sub/partly.js", tidy);
    // Otherwise `git diff` looks for the blob too, and fails first.
    await git(root, "config", "diff.autoRefreshIndex", "false");
    const id = (await git(root, "rev-parse", ":sub/partly.js")).trim();
    rmSync(join(root, ".git/objects", id.slice(0, 2), id.slice(2)), { force: true });
    const { stderr, exitCode } = await bun(join(root, "sub"), [command, "--staged"]);
    expect(stderr).toContain(`--staged cannot read what is staged of partly.js (blob ${id})\n`);
    expect(exitCode).toBe(2);
  },
);

test.concurrent("bun lint --staged reads a conflicted file from disk", async () => {
  using repo = await repository({ "conflict.js": tidy, "whole.js": tidy });
  const { root } = repo;
  await git(root, "checkout", "-q", "-b", "other");
  write(root, "conflict.js", "export const theirs = 1;\n");
  write(root, "whole.js", 'import { both } from "./conflict.js";\nexport { both };\n');
  await commit(root);
  await git(root, "checkout", "-q", "main");
  write(root, "conflict.js", "export const ours = 1;\n");
  await commit(root);
  await run(["git", "merge", "other"], root);
  expect(await git(root, "status", "--porcelain")).toBe("UU conflict.js\nM  whole.js\n");
  // Resolved, but not staged yet.
  write(root, "conflict.js", "export const both = 1;\n");
  expect(await selected(root, root, ["lint", "--staged"])).toEqual(["whole.js"]);
  const { stdout, exitCode } = await bun(root, ["lint", "--staged", "--rule", "import/named: error", "-f", "unix"]);
  expect(stdout).toBe("");
  expect(exitCode).toBe(0);
});

test.skipIf(isWindows).concurrent.each(commands)(
  "bun %s --staged skips a file that is staged as a symlink",
  async command => {
    using repo = await repository({ "target.js": tidy, "a.js": tidy, "b.js": tidy });
    const { root } = repo;
    rmSync(join(root, "a.js"));
    symlinkSync("target.js", join(root, "a.js"));
    write(root, "b.js", before);
    await git(root, "add", "-A");
    rmSync(join(root, "a.js"));
    write(root, "a.js", tidy);
    expect(await selected(root, root, [command, "--staged"])).toEqual(["b.js"]);
  },
);

test.concurrent("bun fmt --staged counts a partly staged file once, and asks git once for all of them", async () => {
  using repo = await repository({ "partly.js": tidy, "sub/partly.js": tidy, "whole.js": tidy, "tidy.js": tidy });
  const { root } = repo;
  for (const name of ["partly.js", "sub/partly.js", "whole.js"]) write(root, name, before);
  write(root, "tidy.js", tidy + "\n" + tidy.replace("a", "b"));
  await git(root, "add", "-A");
  for (const name of ["partly.js", "sub/partly.js"]) write(root, name, before + tidy.replace("a", "b"));
  using trace = tempDir("bun-lint-git-trace", {});
  const { stdout, stderr, exitCode } = await bun(root, ["fmt", "--staged"], {
    GIT_TRACE: join(String(trace), "trace"),
  });
  expect(stdout).toBe("partly.js\nsub/partly.js\nwhole.js\n");
  expect(stderr).toContain("Formatted 3 files, 1 unchanged ");
  expect(exitCode).toBe(0);
  const asked = read(String(trace), "trace").match(
    /built-in: git (check-attr|config|fast-import|update-index) [^\r\n]*/g,
  );
  expect(asked).toEqual([
    "built-in: git check-attr -z --stdin text crlf eol filter",
    "built-in: git fast-import --quiet",
    "built-in: git update-index -z --index-info",
    "built-in: git update-index -z --stdin",
  ]);
  for (const name of ["partly.js", "sub/partly.js", "whole.js"])
    expect(await git(root, "show", `:${name}`)).toBe(after.fmt);
  expect(await git(root, "status", "--porcelain")).toBe("MM partly.js\nMM sub/partly.js\nM  tidy.js\nM  whole.js\n");
});

test
  .skipIf(isWindows)
  .concurrent(
    "bun fmt --staged doesn't stage a partly staged file that is a hard link to a file it rewrote",
    async () => {
      using repo = await repository({ "a.js": tidy, "b.js": tidy });
      const { root } = repo;
      write(root, "a.js", before);
      write(root, "b.js", tidy + tidy.replace("a", "b"));
      await git(root, "add", "-A");
      rmSync(join(root, "b.js"));
      linkSync(join(root, "a.js"), join(root, "b.js"));
      const { exitCode } = await bun(root, ["fmt", "--staged"]);
      expect(exitCode).toBe(0);
      expect(await git(root, "show", ":a.js")).toBe(after.fmt);
      expect(await git(root, "show", ":b.js")).toBe(tidy + tidy.replace("a", "b"));
      expect(await git(root, "status", "--porcelain")).toBe("M  a.js\nMM b.js\n");
    },
  );

test.concurrent("bun fmt --staged formats the example of a file with a line added after git add", async () => {
  using repo = await repository({});
  const { root } = repo;
  write(root, "a.ts", "export const n=1\n");
  await git(root, "add", "a.ts");
  write(root, "a.ts", "export const n=1\nconsole.log(n);\n");
  const { stdout, exitCode } = await bun(root, ["fmt", "--staged"]);
  expect(stdout).toBe("a.ts\n");
  expect(exitCode).toBe(0);
  expect(await git(root, "show", ":a.ts")).toBe("export const n = 1;\n");
  expect(read(root, "a.ts")).toBe("export const n = 1;\nconsole.log(n);\n");
  expect((await git(root, "diff")).split("\n").filter(it => /^[+-][^+-]/.test(it))).toEqual(["+console.log(n);"]);
});

test.concurrent("bun lint --staged and --changed don't warn that many files were loaded for a few", async () => {
  using repo = await repository({
    // Without `include` it includes everything.
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, lib: ["es2022"], types: [] } }),
    ...Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`other/${i}.ts`, "export {};\n"])),
    "sub/a.ts": "export {};\n",
  });
  const { root } = repo;
  write(root, "sub/a.ts", "async function f() {}\nf();\nexport {};\n");
  await git(root, "add", "-A");
  const warnings = async (...args: string[]) => {
    const { stderr, exitCode } = await bun(root, ["lint", "--type-aware", ...args]);
    expect(exitCode).toBe(1);
    return stderr.split("\n").filter(it => it.startsWith("warn: "));
  };
  // The same file, found in a directory.
  expect(await warnings("sub")).toEqual([
    expect.stringMatching(/^warn: Loaded 1,001 files in \S+ to lint sub\/a\.ts$/),
  ]);
  expect(await warnings("--staged")).toEqual([]);
  expect(await warnings("--changed")).toEqual([]);
  expect(await warnings("--staged", "sub")).toEqual([]);
});

describe.concurrent("a fix that needs types counts what the other files of the project declare", () => {
  const rules = ["no-unnecessary-type-assertion", "prefer-includes", "return-await"].flatMap(it => [
    "--rule",
    `@typescript-eslint/${it}: error`,
  ]);

  // The package that `jsx` imports adds overloads to `Kit`, and no file names it.
  const runtime = `import "./";
export namespace JSX { interface IntrinsicElements { p: {} } interface Element {} }
export declare const jsx: any, jsxs: any, Fragment: any;
`;
  const project = {
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        target: "esnext",
        module: "esnext",
        moduleResolution: "bundler",
        jsx: "react-jsx",
        lib: ["esnext"],
        types: [],
      },
      include: ["src"],
    }),
    "node_modules/react/package.json": JSON.stringify({ name: "react", version: "1.0.0", types: "./index.d.ts" }),
    "node_modules/react/index.d.ts": `export {};
declare global {
  interface Kit {
    run(name: "slow"): Promise<string>;
    find(name: "slow"): string | { indexOf(text: string): number };
    text(name: "slow"): string | number;
  }
}
`,
    "node_modules/react/jsx-runtime.d.ts": runtime,
    "src/kit.d.ts": `interface Kit {
  title: string;
  run(name: string): string;
  find(name: string): string;
  text(name: string): string;
}
declare const kit: Kit;
`,
    "src/view.tsx": "export const view = <p />;\n",
  };
  const main = `export async function run() {
  try {
    return await kit.run("slow");
  } catch {
    return "caught";
  }
}
export const found = () => kit.find("slow").indexOf("x") !== -1;
export const size = () => (kit.text("slow") as string).length;
`;
  const needless = "export const title = () => kit.title as string;\n";
  const fixed = "export const title = () => kit.title;\n";
  const program = `globalThis.kit = {
  title: "kit",
  run: async () => { throw new Error("slow"); },
  find: () => ({ indexOf: () => 1 }),
  text: () => "text",
};
const { run, found, size } = await import("./src/main.ts");
console.log(JSON.stringify([await run(), found(), size()]));
`;

  test.each([
    ["a file", ["src/main.ts"], main + needless, main + fixed],
    ["--staged", ["--staged"], main + needless, main + fixed],
    ["a directory", ["src"], main + needless, main + fixed],
    ["the whole project", [], main + needless, main + fixed],
    ["the whole project, with nothing to fix", [], main, main],
  ])("%s", async (_, args, text, expected) => {
    using repo = await repository(project);
    write(repo.root, "src/main.ts", text);
    await git(repo.root, "add", "src/main.ts");
    const fix = await bun(repo.root, ["lint", "--fix", ...rules, ...args]);
    expect({ ...fix, text: read(repo.root, "src/main.ts") }).toEqual({
      stdout: "",
      stderr: expect.stringContaining("No problems in"),
      exitCode: 0,
      text: expected,
    });

    using other = tempDir("bun-lint-fixed", { "program.js": program, "src/main.ts": read(repo.root, "src/main.ts") });
    expect(await bun(String(other), ["program.js"])).toEqual({
      stdout: `["caught",true,4]\n`,
      stderr: "",
      exitCode: 0,
    });
  });
});

// Tests for `--staged` and `--changed` in `bun lint` and `bun fmt`, and for Git's global excludes file.
import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { endChildren, spawn } from "../children";

afterAll(endChildren);

// An empty global git config, so the machine's own config doesn't affect the tests.
const machine = tempDir("bun-lint-git-config", { "gitconfig": "" });
afterAll(() => machine[Symbol.dispose]());

const env = {
  ...bunEnv,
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

/** Creates a repository on `main`. If there are any `files`, they go into a first commit. */
async function repository(files: Record<string, string>) {
  const dir = tempDir("bun-lint-git", files);
  const root = realpathSync(String(dir));
  await git(root, "init", "-q", "-b", "main");
  await git(root, "config", "commit.gpgsign", "false");
  await git(root, "config", "core.autocrlf", "false");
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
      write(root, "src/partly.js", before + "\n");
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
      expect(stderr).toContain("src/partly.js has both staged and unstaged changes");
      expect(exitCode).toBe(2);
      expect(read(root, "src/a.js")).toBe(after[command]);
      expect(read(root, "src/partly.js")).toBe(before + "\n");
      // a.js was staged again, so only what was unstaged before still is.
      expect(await git(root, "diff", "--name-only")).toBe("b.js\nsrc/partly.js\n");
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

  test("a file with both staged and unstaged changes isn't written", async () => {
    using repo = await repository({ "partly.js": tidy, "sub/partly.js": tidy, "whole.js": tidy, "tidy.js": tidy });
    const { root } = repo;
    for (const name of ["partly.js", "whole.js"]) write(root, name, before);
    write(root, "tidy.js", tidy + tidy.replace("a", "b"));
    await git(root, "add", "-A");
    const more = before + "export const unstaged = 1;\n";
    write(root, "partly.js", more);
    // tidy.js is partly staged too, but needs no rewrite, so it isn't an error.
    write(root, "tidy.js", tidy);

    const one = await bun(root, [...writing[command], "--staged"]);
    expect(one.stderr).toContain(`partly.js has both staged and unstaged changes, so it was not ${done[command]}`);
    expect(one.stderr).not.toContain("No problems");
    expect(one.stderr).toContain(
      "Stage the rest with git add, or put it away with git stash --keep-index. Then run this again.",
    );
    expect(one.stderr).not.toContain("tidy.js");
    expect(one.exitCode).toBe(2);
    expect(read(root, "partly.js")).toBe(more);
    expect(await git(root, "status", "--porcelain")).toBe("MM partly.js\nMM tidy.js\nM  whole.js\n");
    expect(await git(root, "show", ":whole.js")).toBe(after[command]);

    write(root, "sub/partly.js", before);
    await git(root, "add", "sub");
    write(root, "sub/partly.js", more);
    const two = await bun(join(root, "sub"), [...writing[command], "--staged", ".."]);
    expect(two.stderr).toMatch(
      /2 files have both staged and unstaged changes, so they were not \w+\n.*  \.\.\/partly\.js\n.*  partly\.js\n/,
    );
    expect(two.exitCode).toBe(2);
    expect(read(root, "sub/partly.js")).toBe(more);

    // A run that doesn't write files has nothing to reject.
    const looking = command === "lint" ? ["lint", "--rule", "prefer-const: error"] : ["fmt", "--check"];
    const three = await bun(root, [...looking, "--staged"]);
    expect(three.stderr).not.toContain("unstaged");
    expect(three.exitCode).toBe(1);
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
    expect(writeResult.stderr).toContain(
      `2 files have both staged and unstaged changes, so they were not ${done[command]}`,
    );
    expect(writeResult.stderr).not.toContain("good.js");
    expect(writeResult.exitCode).toBe(2);
    expect(read(root, "sub/bad.js")).toBe(tidy);
    expect(read(root, "good.js")).toBe(before);
    expect(await git(root, "show", ":sub/bad.js")).toBe("\n" + before);
  });

  test.skipIf(isWindows)("works in a pre-commit hook, on the index of that commit", async () => {
    using repo = await repository({ "a.js": tidy, "b.js": tidy });
    const { root } = repo;
    const hook = join(root, ".git/hooks/pre-commit");
    const words = [bunExe(), ...writing[command], "--staged"].map(it => `'${it}'`).join(" ");
    writeFileSync(hook, `#!/bin/sh\nexec ${words}\n`);
    chmodSync(hook, 0o755);

    write(root, "a.js", before);
    await git(root, "add", "a.js");
    await git(root, "commit", "-q", "-m", "what is staged");
    expect(await git(root, "show", "HEAD:a.js")).toBe(after[command]);
    // `git commit -a` gives the hook a separate index file.
    write(root, "b.js", before);
    await git(root, "commit", "-q", "-a", "-m", "all");
    expect(await git(root, "show", "HEAD:b.js")).toBe(after[command]);
    expect(await git(root, "status", "--porcelain")).toBe("");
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

describe.concurrent("bun lint --staged --fix still reports the problems in a partly staged file", () => {
  // One problem that can be fixed, and one that cannot.
  const staged = "let a = 1;\nexport { a };\nif (a) {\n}\n";
  const workingTreeText = staged + "export const unstaged = 1;\n";
  const rules = ["--rule", "prefer-const: error", "--rule", "no-empty: error"];
  const notFixedError = (ext: string) =>
    `error: partly.${ext} has both staged and unstaged changes, so it was not fixed\n`;

  async function partlyStaged(ext: string, more: Record<string, string> = {}) {
    const repo = await repository({ [`partly.${ext}`]: tidy, [`whole.${ext}`]: tidy, ...more });
    write(repo.root, `partly.${ext}`, staged);
    write(repo.root, `whole.${ext}`, before);
    await git(repo.root, "add", "-A");
    write(repo.root, `partly.${ext}`, workingTreeText);
    return repo;
  }

  async function isUntouched(root: string, ext: string) {
    expect(read(root, `partly.${ext}`)).toBe(workingTreeText);
    expect(await git(root, "show", `:partly.${ext}`)).toBe(staged);
    expect(await git(root, "show", `:whole.${ext}`)).toBe(after.lint);
    expect(await git(root, "status", "--porcelain")).toBe(`MM partly.${ext}\nM  whole.${ext}\n`);
  }

  test("in the default format", async () => {
    using repo = await partlyStaged("js");
    const { stdout, stderr, exitCode } = await bun(repo.root, ["lint", "--staged", "--fix", ...rules]);
    expect(stdout.match(/\b(prefer-const|no-empty)$|partly\.js:\d+:\d+$/gm)).toEqual([
      "prefer-const",
      "partly.js:1:5",
      "no-empty",
      "partly.js:3:8",
    ]);
    expect(stdout).toEndWith("\n\n2 problems (2 errors, 0 warnings)\n1 can be fixed with --fix\n");
    // That's the problem in whole.js.
    expect(stderr).toContain("Fixed 1 problem in 1 file\n");
    expect(stderr).toContain("Linted 2 files ");
    expect(stderr).toContain(notFixedError("js"));
    expect(exitCode).toBe(2);
    await isUntouched(repo.root, "js");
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
      expect(of(`partly.${ext}`)).toMatchObject({
        messages: [{ ruleId: "prefer-const" }, { ruleId: "no-empty" }],
        errorCount: 2,
        fixableErrorCount: 1,
      });
      expect(of(`partly.${ext}`)).not.toHaveProperty("output");
      expect(of(`whole.${ext}`)).toMatchObject({ messages: [], output: after.lint });
    } else {
      expect(printed.diagnostics.map(it => `${it.filename}: ${it.code}`).sort()).toEqual([
        "partly.js: eslint(no-empty)",
        "partly.js: eslint(prefer-const)",
      ]);
    }
    expect(stderr).toContain(notFixedError(ext));
    expect(exitCode).toBe(2);
    await isUntouched(repo.root, ext);
  });

  test("a partly staged file with nothing to fix isn't rejected", async () => {
    using repo = await partlyStaged("js");
    const { stderr, exitCode } = await bun(repo.root, ["lint", "--staged", "--fix", "--rule", "no-empty: error"]);
    expect(stderr).not.toContain("unstaged");
    expect(exitCode).toBe(1);
    expect(read(repo.root, "partly.js")).toBe(workingTreeText);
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
    expect(stderr).toContain("gone.js has both staged and unstaged changes, so it was not fixed\n");
    expect(exitCode).toBe(2);
    expect(existsSync(join(repo.root, "gone.js"))).toBe(false);
    expect(await git(repo.root, "show", ":gone.js")).toBe(before);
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

test.concurrent("bun fmt --staged doesn't count a file it skips", async () => {
  using repo = await repository({ "partly.js": tidy, "whole.js": tidy, "tidy.js": tidy });
  const { root } = repo;
  for (const name of ["partly.js", "whole.js"]) write(root, name, before);
  write(root, "tidy.js", tidy + "\n" + tidy.replace("a", "b"));
  await git(root, "add", "-A");
  write(root, "partly.js", before + tidy.replace("a", "b"));
  const { stdout, stderr, exitCode } = await bun(root, ["fmt", "--staged"]);
  expect(stdout).toBe("whole.js\n");
  expect(stderr).toContain("Formatted 1 file, 1 unchanged ");
  expect(stderr).toContain("partly.js has both staged and unstaged changes, so it was not formatted\n");
  expect(exitCode).toBe(2);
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

// `core.excludesFile`, or `$XDG_CONFIG_HOME/git/ignore` if no config file sets that. oxlint, oxfmt and Prettier don't read
// it, so it only applies without one of their configs. What Git itself ignores is what's expected.
describe("Git's global excludes file", () => {
  /** A home directory with `files`, and the variables that lead Git and Bun to it. */
  function home(files: Record<string, string>) {
    const dir = tempDir("bun-lint-git-home", files);
    const at = realpathSync(String(dir));
    const env: Env = { HOME: at, USERPROFILE: at, XDG_CONFIG_HOME: undefined, GIT_CONFIG_GLOBAL: undefined };
    return { at, env, [Symbol.dispose]: () => dir[Symbol.dispose]() };
  }

  /** Creates a repository without commits that has a file for each of `names`. */
  async function untracked(names: string[]) {
    const repo = await repository({});
    for (const name of names) write(repo.root, name, before);
    return repo;
  }

  /** Returns the untracked files that Git ignores in the repository at `root`. */
  async function ignoredByGit(root: string, more: Env) {
    const { stdout, stderr } = await run(
      ["git", "ls-files", "--others", "--ignored", "--exclude-standard"],
      root,
      more,
    );
    expect(stderr).toBe("");
    return stdout.split("\n").filter(it => it !== "");
  }

  /** Returns `variables` with a `PATH` that has only `directory` in it, where no `git` is. */
  function withoutGit(variables: Env, directory: string): Env {
    const paths = Object.keys(env).filter(name => name.toUpperCase() === "PATH");
    return { ...variables, ...Object.fromEntries(paths.map(name => [name, undefined])), PATH: directory };
  }

  const names = ["a.js", "gen/b.js", "kept.js", "sub/a.js", "sub/anchored.js", "sub/named.js"];
  const excludes = "# a comment\n/a.js\nnamed.js\ngen/\n/sub/anchored.js\n";
  const ignored = ["a.js", "gen/b.js", "sub/anchored.js", "sub/named.js"];
  const left = ["kept.js", "sub/a.js"];

  describe.concurrent.each(commands)("bun %s", command => {
    test("skips what the file in its default place ignores", async () => {
      using user = home({ ".config/git/ignore": excludes, "xdg/git/ignore": "kept.js\n" });
      using repo = await untracked(names);
      const { root } = repo;
      expect(await ignoredByGit(root, user.env)).toEqual(ignored);
      expect(await selected(root, root, [command], user.env)).toEqual(left);
      expect(await selected(root, join(root, "sub"), [command], user.env)).toEqual(["sub/a.js"]);
      expect(await selected(root, root, [command, "**/*.js"], user.env)).toEqual(left);
      // `bun lint` doesn't check a file or a directory that it's given against Git's ignore files.
      const given = { fmt: ["sub/a.js"], lint: ["a.js", "gen/b.js", "sub/a.js", "sub/named.js"] };
      expect(await selected(root, root, [command, "a.js", "sub/named.js", "gen", "sub/a.js"], user.env)).toEqual(
        given[command],
      );

      const xdg = { ...user.env, XDG_CONFIG_HOME: join(user.at, "xdg") };
      expect(await ignoredByGit(root, xdg)).toEqual(["kept.js"]);
      expect(await selected(root, root, [command], xdg)).toEqual(names.filter(it => it !== "kept.js"));
    });

    test("selects the same untracked files with and without --changed", async () => {
      using user = home({ ".config/git/ignore": ".playwright-mcp/\n" });
      using repo = await repository({ "tracked.js": tidy });
      const { root } = repo;
      write(root, "new.js", before);
      write(root, ".playwright-mcp/page.js", before);
      expect(await selected(root, root, [command, "--changed"], user.env)).toEqual(["new.js"]);
      expect(await selected(root, root, [command], user.env)).toEqual(["new.js", "tracked.js"]);
    });

    // Each candidate ignores the file with its name.
    const candidates = {
      ".config/git/ignore": "/default.js\n",
      "by-home": "/home.js\n",
      "by-xdg": "/xdg.js\n",
      "by-own": "/own.js\n",
      "by-env": "/env.js\n",
      "by #hash; and two  words": "/odd.js\n",
    };
    const all = ["default.js", "env.js", "home.js", "odd.js", "own.js", "relative.js", "sub/default.js", "xdg.js"];
    const sets = (value: string) => `[core]\n\texcludesFile = ${value}\n`;
    const both = { ".gitconfig": sets("~/by-home"), ".config/git/config": sets("~/by-xdg") };
    type Row = {
      /** Files in the home directory. */
      user: Record<string, string>;
      /** The file in the home directory that the repository's config names. */
      own?: string;
      /** The file in the home directory that `GIT_CONFIG_GLOBAL` names. */
      global?: string;
      /** The file in the home directory that the config of the working tree alone names. */
      worktree?: string;
      /** More variables, given the home directory. */
      env?: (home: string) => Env;
      /** True if the config files alone don't tell. Every other row gives the same result without Git. */
      asksGit?: boolean;
      ignored: string[];
    };
    const systemWide = (home: string) => ({ GIT_CONFIG_NOSYSTEM: undefined, GIT_CONFIG_SYSTEM: join(home, "system") });
    const inEnvironment = (home: string) => ({
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "core.excludesFile",
      GIT_CONFIG_VALUE_0: join(home, "by-env"),
    });
    test.each<[string, Row]>([
      [
        "~/.gitconfig names, and not the default one",
        { user: { ".gitconfig": sets("~/by-home") }, ignored: ["home.js"] },
      ],
      ["$XDG_CONFIG_HOME/git/config names", { user: { ".config/git/config": sets("~/by-xdg") }, ignored: ["xdg.js"] }],
      ["~/.gitconfig names, if both do", { user: both, ignored: ["home.js"] }],
      ["the repository's config names, if all three do", { user: both, own: "by-own", ignored: ["own.js"] }],
      [
        "the GIT_CONFIG_GLOBAL file names, and not the other two",
        { user: { ...both, "elsewhere": sets("~/by-env") }, global: "elsewhere", ignored: ["env.js"] },
      ],
      [
        "is in its default place, if the GIT_CONFIG_GLOBAL file doesn't name one",
        { user: { ...both, "elsewhere": "[user]\n\tname = A\n" }, global: "elsewhere", ignored: ["default.js"] },
      ],
      // Windows has no variable without a value.
      ...(isWindows
        ? []
        : ([
            [
              "is in its default place, if GIT_CONFIG_GLOBAL is empty",
              { user: both, env: () => ({ GIT_CONFIG_GLOBAL: "" }), ignored: ["default.js"] },
            ],
          ] satisfies [string, Row][])),
      ["isn't read at all, if the name is empty", { user: { ".gitconfig": sets("") }, ignored: [] }],
      ["isn't there, and not the default one", { user: { ".gitconfig": sets("~/missing") }, ignored: [] }],
      [
        "a relative path names, from the repository's root",
        { user: { ".gitconfig": sets("by-relative") }, ignored: ["relative.js"] },
      ],
      [
        "the last line for the key in a [core] section names",
        {
          user: {
            ".gitconfig":
              `# excludesFile = ~/by-env\n[core]\n\texcludesFile = ~/by-xdg\n[core "other"]\n\texcludesFile = ~/by-env\n` +
              `[CORE] ExcludesFile = "~/by-"home ; excludesFile = ~/by-env\n[other]\n\texcludesFile = ~/by-env\n`,
          },
          ignored: ["home.js"],
        },
      ],
      // Git's parser, one rule per row.
      [
        "a value on two lines names",
        { user: { ".gitconfig": "[core]\n\texcludesFile = ~/by-\\\nhome\n" }, ignored: ["home.js"] },
      ],
      [
        "a value on two lines names, in a file with CRLF and a byte order mark",
        { user: { ".gitconfig": "\uFEFF[core]\r\n\texcludesFile = ~/by-\\\r\nhome\r\n" }, ignored: ["home.js"] },
      ],
      [
        "a value in quotes names, with what would start a comment",
        {
          user: { ".gitconfig": `[core]\n\texcludesFile = "~/by #hash; and two  words"  # not part of it\n` },
          ignored: ["odd.js"],
        },
      ],
      [
        "a value with blanks names, less the ones around it",
        {
          user: { ".gitconfig": `[core]\n\texcludesFile = \t ~/by "#hash;" and two  words \t \n` },
          ignored: ["odd.js"],
        },
      ],
      [
        "a [core] section names, among keys without a value and sections with a longer name",
        {
          user: {
            ".gitconfig":
              `[user]\n\tuseConfigOnly\n[core.other]\n\texcludesFile = ~/by-env\n; [include]\n` +
              `[core]\n\tbare\n\texcludesFile = ~/by-home\n[corefile]\n\texcludesFile = ~/by-env\n`,
          },
          ignored: ["home.js"],
        },
      ],
      // What takes more than the three config files: Bun asks Git.
      [
        "a config file that ~/.gitconfig includes names",
        {
          user: { ".gitconfig": "[include]\n\tpath = more\n", "more": sets("~/by-home") },
          asksGit: true,
          ignored: ["home.js"],
        },
      ],
      [
        "the working tree's own config names, and not the repository's",
        { user: both, own: "by-own", worktree: "by-env", asksGit: true, ignored: ["env.js"] },
      ],
      [
        "a variable in the environment names, and not the repository's config",
        { user: both, own: "by-own", env: inEnvironment, asksGit: true, ignored: ["env.js"] },
      ],
      [
        "the system-wide config names",
        { user: { "system": sets("~/by-env") }, env: systemWide, asksGit: true, ignored: ["env.js"] },
      ],
      [
        "~/.gitconfig names, and not the system-wide config",
        {
          user: { ".gitconfig": sets("~/by-home"), "system": sets("~/by-env") },
          env: systemWide,
          ignored: ["home.js"],
        },
      ],
      [
        "is in its default place, if GIT_CONFIG_NOSYSTEM turns the system-wide config off",
        {
          user: { "system": sets("~/by-env") },
          env: home => ({ ...systemWide(home), GIT_CONFIG_NOSYSTEM: "1" }),
          ignored: ["default.js"],
        },
      ],
    ])("skips what the file ignores that %s", async (_, row) => {
      using user = home({ ...candidates, ...row.user });
      using repo = await untracked(all);
      const { root } = repo;
      write(root, "by-relative", "/relative.js\n");
      if (row.own) await git(root, "config", "core.excludesFile", join(user.at, row.own));
      if (row.worktree) {
        await git(root, "config", "extensions.worktreeConfig", "true");
        await git(root, "config", "--worktree", "core.excludesFile", join(user.at, row.worktree));
      }
      const env = {
        ...user.env,
        ...(row.global && { GIT_CONFIG_GLOBAL: join(user.at, row.global) }),
        ...row.env?.(user.at),
      };
      expect(await ignoredByGit(root, env)).toEqual(row.ignored);
      const left = all.filter(it => !row.ignored.includes(it));
      expect(await selected(root, join(root, "sub"), [command, ".."], env)).toEqual(left);
      // Without Git, nothing tells which file it is. To skip what another file ignores would be worse than to skip nothing.
      using nothing = tempDir("bun-lint-git-path", {});
      expect(await selected(root, root, [command], withoutGit(env, String(nothing)))).toEqual(row.asksGit ? all : left);
    });

    // Git ends with an error then. The file in its default place doesn't apply either.
    test.each([
      ["a section name that doesn't end", "[core\n\texcludesFile = ~/by-home\n"],
      ["a value in quotes that doesn't end", `[core]\n\texcludesFile = "~/by-home\n`],
      ["an escape sequence that Git doesn't have", "[core]\n\texcludesFile = ~/by-\\home\\q\n"],
      ["no value for the key", "[core]\n\texcludesFile\n"],
      ["text after a key that isn't a value", "[user]\n\tname A\n"],
      ["a mistake in another section", `[alias]\n\tlist = "ls-files\n[core]\n\texcludesFile = ~/by-home\n`],
    ])("skips nothing if Git rejects the config: %s", async (_, config) => {
      using user = home({ ...candidates, ".gitconfig": config });
      using repo = await untracked(all);
      const { root } = repo;
      const byGit = await run(["git", "ls-files", "--others", "--ignored", "--exclude-standard"], root, user.env);
      expect({ stdout: byGit.stdout, exitCode: byGit.exitCode }).toEqual({ stdout: "", exitCode: 128 });
      expect(await selected(root, root, [command], user.env)).toEqual(all);
    });

    // `git config --type` is from Git 2.18.
    test.skipIf(isWindows)("asks a Git that is older than the --type option", async () => {
      using user = home({ ...candidates, ".gitconfig": "[include]\n\tpath = more\n", "more": sets("~/by-home") });
      using repo = await untracked(all);
      const { root } = repo;
      const refuses = `for arg; do case "$arg" in --type*) echo "error: unknown option" >&2; exit 129 ;; esac; done`;
      using old = tempDir("bun-lint-git-old", { "git": `#!/bin/sh\n${refuses}\nexec "${Bun.which("git")}" "$@"\n` });
      chmodSync(join(String(old), "git"), 0o755);
      const withOldGit = { ...user.env, PATH: `${String(old)}:${process.env.PATH}` };
      expect(await selected(root, root, [command], withOldGit)).toEqual(all.filter(it => it !== "home.js"));
    });

    test("lets .gitignore and info/exclude include what the file ignores", async () => {
      using user = home({ ".config/git/ignore": "*.js\n" });
      using repo = await untracked(["a.js", "b.js", "c.js", "sub/a.js"]);
      const { root } = repo;
      write(root, ".gitignore", "!a.js\n");
      write(root, ".git/info/exclude", "!b.js\n");
      expect(await ignoredByGit(root, user.env)).toEqual(["c.js"]);
      expect(await selected(root, root, [command], user.env)).toEqual(["a.js", "b.js", "sub/a.js"]);
    });

    test("applies the file that each repository's config names, from that repository's root", async () => {
      using user = home({ ".config/git/ignore": "/a.js\n", "other": "/b.js\n" });
      using repo = await repository({ "tracked.js": tidy });
      const { root } = repo;
      const [inner, linked] = [join(root, "inner"), join(root, "linked")];
      for (const directory of ["", "inner/", "plain/"]) {
        for (const name of ["a.js", "b.js"]) write(root, directory + name, before);
      }
      await git(inner, "init", "-q", "-b", "main");
      await git(inner, "config", "core.excludesFile", join(user.at, "other"));
      // A linked working tree has the config of the repository that it was added to.
      await git(inner, "commit", "-q", "--allow-empty", "-m", "a commit");
      await git(inner, "worktree", "add", "-q", linked);
      for (const name of ["a.js", "b.js"]) write(linked, name, before);

      expect(await ignoredByGit(root, user.env)).toEqual(["a.js"]);
      expect(await ignoredByGit(inner, user.env)).toEqual(["b.js"]);
      expect(await ignoredByGit(linked, user.env)).toEqual(["b.js"]);
      const inOuter = ["b.js", "plain/a.js", "plain/b.js", "tracked.js"];
      expect(await selected(root, root, [command], user.env)).toEqual(["inner/a.js", "linked/a.js", ...inOuter].sort());
      expect(await selected(root, inner, [command], user.env)).toEqual(["inner/a.js"]);
      expect(await selected(root, linked, [command], user.env)).toEqual(["linked/a.js"]);
    });

    test("doesn't apply the file of the repository around a repository", async () => {
      using user = home({ ".config/git/ignore": "y.js\n", "other": "z.js\n" });
      using repo = await untracked(["y.js", "z.js", "plain/y.js"]);
      const { root } = repo;
      // In the first, no file applies. The second names one that doesn't exist.
      const inner = {
        "inner-none": "",
        "inner-missing": join(user.at, "missing"),
        "inner-other": join(user.at, "other"),
      };
      for (const [directory, file] of Object.entries(inner)) {
        for (const name of ["y.js", "z.js"]) write(root, `${directory}/${name}`, before);
        await git(join(root, directory), "init", "-q", "-b", "main");
        await git(join(root, directory), "config", "core.excludesFile", file);
      }
      expect(await ignoredByGit(root, user.env)).toEqual(["plain/y.js", "y.js"]);
      expect(await ignoredByGit(join(root, "inner-none"), user.env)).toEqual([]);
      expect(await ignoredByGit(join(root, "inner-missing"), user.env)).toEqual([]);
      expect(await ignoredByGit(join(root, "inner-other"), user.env)).toEqual(["z.js"]);
      const left = [
        "inner-missing/y.js",
        "inner-missing/z.js",
        "inner-none/y.js",
        "inner-none/z.js",
        "inner-other/y.js",
      ];
      expect(await selected(root, root, [command], user.env)).toEqual([...left, "z.js"]);
      expect(await selected(root, join(root, "plain"), [command, ".."], user.env)).toEqual([...left, "z.js"]);
    });

    test("applies it in each repository below a working directory that isn't in one", async () => {
      using user = home({ "one": "/a.js\n", "two": "/b.js\n" });
      using dir = tempDir("bun-lint-git-outside", {});
      const top = realpathSync(String(dir));
      for (const directory of ["one/", "one/inner/", "two/"]) {
        for (const name of ["a.js", "b.js"]) write(top, directory + name, before);
      }
      for (const [directory, file] of [
        ["one", "one"],
        ["one/inner", "two"],
        ["two", "two"],
      ]) {
        await git(join(top, directory), "init", "-q", "-b", "main");
        await git(join(top, directory), "config", "core.excludesFile", join(user.at, file));
      }
      expect(await selected(top, top, [command], user.env)).toEqual(["one/b.js", "one/inner/a.js", "two/a.js"]);
    });

    test("skips a tracked file that the file matches, like one that .gitignore matches", async () => {
      using user = home({ ".config/git/ignore": "/generated.js\n" });
      using repo = await repository({ "generated.js": tidy, "a.js": tidy });
      const { root } = repo;
      expect(await selected(root, root, [command], user.env)).toEqual(["a.js"]);
    });

    test("reads it only where the other tools read none: not with their config", async () => {
      using user = home({ ".config/git/ignore": "/a.js\n" });
      using repo = await untracked(["a.js", "b.js"]);
      const { root } = repo;
      expect(await selected(root, root, [command], user.env)).toEqual(["b.js"]);
      const configs = {
        fmt: { ".prettierrc": "{}\n", ".oxfmtrc.json": "{}\n" },
        lint: { ".oxlintrc.json": "{}\n", ".eslintrc.json": "{}\n", "eslint.config.mjs": "export default [{}];\n" },
      };
      for (const [config, text] of Object.entries(configs[command])) {
        write(root, config, text);
        // The config file is formatted too.
        const scripts = (await selected(root, root, [command], user.env)).filter(it => it.endsWith(".js"));
        expect(scripts).toEqual(["a.js", "b.js"]);
        rmSync(join(root, config));
      }
    });

    test("--doctor names the file, if it applies", async () => {
      using user = home({ ".config/git/ignore": "/a.js\n", "nothing": "# no patterns\n" });
      using repo = await untracked(["a.js", "b.js"]);
      const { root } = repo;
      const note = `Files that ${join(user.at, ".config/git/ignore")} ignores are skipped (Git's global excludes file)`;
      const notes = async (more: Env = {}) => {
        const results = await Promise.all([
          bun(root, [command, "--doctor"], { ...user.env, ...more }),
          bun(root, [command, "--doctor", "--format=json"], { ...user.env, ...more }),
        ]);
        expect(results.map(it => it.exitCode)).toEqual([0, 0]);
        return [
          results[0].stdout.split("\n").filter(it => it.startsWith("note: ")),
          JSON.parse(results[1].stdout).notes,
        ];
      };
      expect(await notes()).toEqual([[`note: ${note}`], [note]]);
      await git(root, "config", "core.excludesFile", join(user.at, "nothing"));
      expect(await notes()).toEqual([[], []]);
    });
  });

  test.concurrent("bun fmt --ignore-path turns it off, like Git's other ignore files", async () => {
    using user = home({ ".config/git/ignore": "/a.js\n" });
    using repo = await untracked(["a.js", "b.js", "c.js"]);
    const { root } = repo;
    write(root, ".gitignore", "/b.js\n");
    write(root, "mine", "/c.js\n");
    expect(await selected(root, root, ["fmt"], user.env)).toEqual(["c.js"]);
    expect(await selected(root, root, ["fmt", "--ignore-path", "mine"], user.env)).toEqual(["a.js", "b.js"]);
  });

  test.concurrent(
    "bun lint --no-ignore turns it off, like Git's other ignore files, and --ignore-path doesn't",
    async () => {
      using user = home({ ".config/git/ignore": "/a.js\n" });
      using repo = await untracked(["a.js", "b.js", "c.js", "d.js"]);
      const { root } = repo;
      write(root, ".gitignore", "/b.js\n");
      write(root, "mine", "/c.js\n");
      expect(await selected(root, root, ["lint"], user.env)).toEqual(["c.js", "d.js"]);
      expect(await selected(root, root, ["lint", "--no-ignore"], user.env)).toEqual(["a.js", "b.js", "c.js", "d.js"]);
      expect(await selected(root, root, ["lint", "--ignore-path", "mine"], user.env)).toEqual(["d.js"]);
    },
  );

  test.concurrent.each([
    ["an oxlint", ".oxlintrc.json", "{}\n"],
    ["a legacy ESLint", ".eslintrc.json", '{ "root": true }\n'],
    ["an ESLint", "eslint.config.mjs", "export default [{}];\n"],
  ])("bun lint doesn't apply it below a directory with %s config", async (_, config, text) => {
    using user = home({ ".config/git/ignore": "gen.js\n" });
    using repo = await untracked(["gen.js", "a.js", "other/gen.js", "other/a.js", "other/sub/gen.js", "plain/gen.js"]);
    const { root } = repo;
    write(root, `other/${config}`, text);
    const scripts = (await selected(root, root, ["lint"], user.env)).filter(it => it.endsWith(".js"));
    expect(scripts).toEqual(["a.js", "other/a.js", "other/gen.js", "other/sub/gen.js"]);
  });
});

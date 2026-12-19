/**
 * The `cargo test` step of the `lolhtml` job in .github/workflows/rust-lints.yml is a bash script. Plain `cargo test`
 * passes there without one integration test of lol-html: they are compiled out without a cargo feature, and most of
 * their inputs are a git submodule that the fetched archive has as an empty folder. The step has to read both from the
 * pinned commit, and to fail where it cannot. Here it runs as it is written: the fork and the submodule are local
 * repositories, and cargo is a shell script that prints what `cargo test` prints.
 */
import { expect, test } from "bun:test";
import { isWindows, tempDir } from "harness";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const workflow = Bun.YAML.parse(
  readFileSync(join(import.meta.dir, "../../../.github/workflows/rust-lints.yml"), "utf8"),
) as { jobs: { lolhtml: { steps: { name?: string; run?: string }[] } } };
const step = workflow.jobs.lolhtml.steps.find(step => step.name === "cargo test")!;

const submodule = "tests/data/html5lib-tests";
const files = {
  "html5lib-tests/tokenizer/a.test": "{}",
  "fork/tests/integration_tests.rs": '#![cfg(feature = "_integration_test")]\n\nmod harness;\n',
  "fork/tests/no_feature.rs": "#[test]\nfn runs_without_one() {}\n",
  "bun/scripts/build/deps/lolhtml.ts": "",
  "bin/cargo": [
    "#!/bin/sh",
    'printf "%s\\n" "$*" > "$FAKE_CARGO_ARGS"',
    'echo "     Running tests/integration_tests.rs (target/debug/deps/integration_tests-1)" >&2',
    'echo "running ${FAKE_INTEGRATION_TESTS-3} tests"',
    'exit "${FAKE_CARGO_STATUS-0}"',
    "",
  ].join("\n"),
};

/**
 * Makes `dir` what the job has before the step: in bun/, the pin in scripts/build/deps/lolhtml.ts and, in vendor/lolhtml,
 * the files of the pinned commit with an empty folder for its submodule. The pin is the commit of a local fork.
 */
function checkout(dir: string) {
  const [fork, html5lib, crate] = [join(dir, "fork"), join(dir, "html5lib-tests"), join(dir, "bun/vendor/lolhtml")];
  const pinFile = join(dir, "bun/scripts/build/deps/lolhtml.ts");
  const env = {
    PATH: `${join(dir, "bin")}:${process.env.PATH}`,
    GIT_CONFIG_GLOBAL: join(dir, "gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1",
    RUNNER_TEMP: dir,
    FAKE_CARGO_ARGS: join(dir, "cargo-args"),
  };
  // The step fetches the fork from GitHub. A submodule at a local path is not cloned unless git is told that it may.
  const config = `[url "${fork}"]\n\tinsteadOf = https://github.com/oven-sh/lol-html\n[protocol "file"]\n\tallow = always\n`;
  writeFileSync(env.GIT_CONFIG_GLOBAL, config);
  chmodSync(join(dir, "bin/cargo"), 0o755);
  const git = (cwd: string, ...args: string[]) => {
    const result = Bun.spawnSync(["git", "-c", "user.name=a", "-c", "user.email=a@a", ...args], { cwd, env });
    if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
    return result.stdout.toString().trim();
  };
  const commit = (repository: string) => {
    git(repository, "commit", "--quiet", "--message", "one");
    return git(repository, "rev-parse", "HEAD");
  };

  git(html5lib, "init", "--quiet");
  git(html5lib, "add", "--all");
  const gitlink = commit(html5lib);
  writeFileSync(join(fork, ".gitmodules"), `[submodule "${submodule}"]\n\tpath = ${submodule}\n\turl = ${html5lib}\n`);
  git(fork, "init", "--quiet");
  git(fork, "add", "--all");
  git(fork, "update-index", "--add", "--cacheinfo", `160000,${gitlink},${submodule}`);
  writeFileSync(pinFile, `const LOLHTML_COMMIT = "${commit(fork)}";\n`);
  cpSync(fork, crate, { recursive: true, filter: source => basename(source) !== ".git" });
  mkdirSync(join(crate, submodule), { recursive: true });

  return {
    crate,
    pinFile,
    gitlink,
    git,
    cargoArgs: () => (existsSync(env.FAKE_CARGO_ARGS) ? readFileSync(env.FAKE_CARGO_ARGS, "utf8").trim() : undefined),
    /** As GitHub runs a step: `bash -e` over its text. */
    runStep(more: Record<string, string> = {}) {
      rmSync(env.FAKE_CARGO_ARGS, { force: true });
      const options = { cwd: join(dir, "bun"), env: { ...env, ...more } };
      const { exitCode, stdout, stderr } = Bun.spawnSync(["bash", "-e", "-c", step.run!], options);
      return { exitCode, output: `${stdout}${stderr}` };
    },
  };
}

// The step is a bash script.
test.skipIf(isWindows)("the lolhtml job gives cargo the feature of the pin and checks its submodule out", () => {
  using dir = tempDir("rust-lints-lolhtml", files);
  const { crate, gitlink, git, cargoArgs, runStep } = checkout(String(dir));

  expect(runStep()).toEqual({ exitCode: 0, output: expect.stringContaining("running 3 tests") });
  expect(cargoArgs()).toBe("test --features=_integration_test");
  expect(git(join(crate, submodule), "rev-parse", "HEAD")).toBe(gitlink);
  expect(readFileSync(join(crate, submodule, "tokenizer/a.test"), "utf8")).toBe("{}");
});

test.skipIf(isWindows)("the lolhtml job fails when cargo does, and when a test program ran no test", () => {
  using dir = tempDir("rust-lints-lolhtml", files);
  const { runStep } = checkout(String(dir));

  expect(runStep({ FAKE_CARGO_STATUS: "101" }).exitCode).toBe(101);
  expect(runStep({ FAKE_INTEGRATION_TESTS: "0" })).toEqual({
    exitCode: 1,
    output: expect.stringContaining("::error::a test program of lol-html ran no test"),
  });
});

test.skipIf(isWindows)("the lolhtml job does not run cargo without the pin, its commit, or the feature", () => {
  using dir = tempDir("rust-lints-lolhtml", files);
  const { crate, pinFile, cargoArgs, runStep } = checkout(String(dir));
  const pinned = readFileSync(pinFile, "utf8");

  // A commit that the fork does not have.
  writeFileSync(pinFile, `const LOLHTML_COMMIT = "${Buffer.alloc(40, "0")}";\n`);
  expect(runStep().exitCode).not.toBe(0);
  expect(cargoArgs()).toBeUndefined();

  writeFileSync(pinFile, pinned.replace("LOLHTML_COMMIT", "LOLHTML_PIN"));
  expect(runStep()).toEqual({ exitCode: 1, output: expect.stringContaining("pin: parameter null or not set") });
  expect(cargoArgs()).toBeUndefined();

  writeFileSync(pinFile, pinned);
  writeFileSync(join(crate, "tests/integration_tests.rs"), "mod harness;\n");
  expect(runStep()).toEqual({ exitCode: 1, output: expect.stringContaining("feature: parameter null or not set") });
  expect(cargoArgs()).toBeUndefined();
});

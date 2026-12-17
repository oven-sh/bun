// scripts/runner.node.ts splits the tests of the ahead-of-time compiler across the lanes of CI: no lane runs them all. Every
// other test runs on every lane, but for Ubuntu's on a pull request: there Debian, with the same Bun and the same glibc, runs
// them for both. The merge queue, main and release branches run them on every lane.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const tests = join(import.meta.dir, "..");
const repository = join(tests, "..");
const flag = "only-tests-split-across-lanes";
type Lane = { distro: "debian" | "ubuntu" | "alpine"; sanitizer?: boolean; onlySplitTests?: boolean };

/** runsOnThisLane() of the runner, which starts to run tests as soon as it is imported, for each of `lanes`. */
async function rulesOf(lanes: Lane[]): Promise<((path: string) => boolean)[]> {
  const runner = readFileSync(join(repository, "scripts", "runner.node.ts"), "utf8");
  const declarationOf = (name: string) => {
    const found = new RegExp(`^(?:const ${name} =[^]*?;|function ${name}\\([^]*?^\\})$`, "m").exec(runner);
    if (!found) throw new Error(`scripts/runner.node.ts declares no ${name}`);
    return found[0];
  };
  const names = [...runner.matchAll(/^const (aotTestsThat\w+) = \[/gm)].map(([, name]) => name!);
  const declarations = [...names, "distroOfAotTest", "isSplitAcrossLanes", "runsOnThisLane"].map(declarationOf);
  using folder = tempDir("rules-of-lanes", {
    "rules.ts": `export default (linuxDistro, sharesAotTests, isMusl, isWindows, hasSanitizer, options) => {
      ${declarations.join("\n")}
      return path => runsOnThisLane(path, "");
    };`,
  });
  const { default: rule } = await import(join(String(folder), "rules.ts"));
  return lanes.map(({ distro, sanitizer = false, onlySplitTests = false }) =>
    rule(distro, distro !== "alpine", distro === "alpine", false, () => sanitizer, { [flag]: onlySplitTests }),
  );
}

const files = readdirSync(tests, { recursive: true, encoding: "utf8" })
  .map(path => path.replaceAll("\\", "/"))
  .filter(path => /\.test\.[cm]?[jt]sx?$/.test(path) && !path.includes("node_modules/"));
const isOfCompiler = (path: string) => /^(?:aot|bundler\/trim-by-use)\//.test(path);

test("only what lies under test/aot and test/bundler/trim-by-use is split across the lanes", async () => {
  const rules = await rulesOf([
    { distro: "debian" },
    { distro: "ubuntu" },
    { distro: "alpine" },
    { distro: "debian", sanitizer: true },
  ]);
  const others = files.filter(path => !isOfCompiler(path));
  expect(others.length).toBeGreaterThan(1000);
  for (const runs of rules) expect(others.filter(path => !runs(path))).toEqual([]);
});

test("Debian and Ubuntu together run every test, also where Ubuntu leaves out those of every lane", async () => {
  const [debian, ubuntu, ubuntuOnPullRequest] = await rulesOf([
    { distro: "debian" },
    { distro: "ubuntu" },
    { distro: "ubuntu", onlySplitTests: true },
  ]);
  const ofCompiler = files.filter(isOfCompiler);
  expect(ofCompiler.length).toBeGreaterThan(1000);
  expect(files.filter(path => !debian!(path) && !ubuntuOnPullRequest!(path))).toEqual([]);
  expect(files.filter(path => ubuntuOnPullRequest!(path) && !isOfCompiler(path))).toEqual([]);
  expect(ofCompiler.filter(ubuntuOnPullRequest!)).toEqual(ofCompiler.filter(ubuntu!));
});

test.concurrent.each([
  ["a pull request", "some/change", ["linux-aarch64-ubuntu-2504-test-bun", "linux-x64-ubuntu-2504-test-bun"]],
  ["the merge queue", "gh-readonly-queue/main/pr-1-0123456", []],
  ["main", "main", []],
])("the test steps of %s that leave out the tests of every lane", async (_, branch, expected) => {
  using folder = tempDir("pipeline", { ".buildkite/.keep": "", "a.txt": "", "git.config": "" });
  // Outside Buildkite .buildkite/ci.ts writes the pipeline below the working directory and uploads nothing. It asks git for the branch.
  const env = {
    ...Object.fromEntries(Object.entries(bunEnv).filter(([name]) => !/^(?:BUILDKITE|GITHUB|GIT|CI$)/.test(name))),
    // The machine's own git configuration may sign commits or run hooks.
    GIT_CONFIG_GLOBAL: join(String(folder), "git.config"),
    GIT_CONFIG_SYSTEM: join(String(folder), "git.config"),
  };
  const run = async (...cmd: string[]) => {
    await using child = Bun.spawn({ cmd, cwd: String(folder), env, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
    if (exitCode !== 0) throw new Error(`${cmd.join(" ")} ended with ${exitCode}:\n${stdout}${stderr}`);
  };
  await run("git", "init", "--quiet", `--initial-branch=${branch}`);
  await run("git", "add", "a.txt");
  await run(
    "git",
    "-c",
    "user.name=a",
    "-c",
    "user.email=a@example.com",
    "commit",
    "--quiet",
    "--message=Change something",
  );
  await run("git", "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  await run(bunExe(), join(repository, ".buildkite", "ci.ts"));

  type Step = { key: string; command?: string; steps?: Step[] };
  const { steps }: { steps: Step[] } = await Bun.file(join(String(folder), ".buildkite", "ci.json")).json();
  const testSteps = steps.flatMap(step => step.steps ?? [step]).filter(({ key }) => key.endsWith("-test-bun"));
  expect(testSteps.map(({ key }) => key)).toContain("linux-x64-ubuntu-2504-test-bun");
  const leavingOut = testSteps.filter(({ command }) => command?.includes(`--${flag}`)).map(({ key }) => key);
  expect(leavingOut.sort()).toEqual(expected);
});

/**
 * The agent of a POSIX machine runs the command of a step on a pseudo-terminal that nobody types on. withoutStdin()
 * of scripts/buildkite.ts gives every step that .buildkite/ci.ts generates a command whose processes do not read it.
 *
 * What a command does there depends on the `sh` and the `unzip` of the machine, so this file runs on every lane and
 * is not one of test/internal/source-lints.
 */
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { withoutStdin } from "../../scripts/buildkite.ts";

type Command = string | string[];

const root = join(import.meta.dir, "..", "..");

/** What an agent starts a command with: start() of scripts/agent.ts, and the agent's own default (a hosted queue, a Tart host). */
const shells = ["sh -elc", "bash -e -c"].filter(shell => Bun.which(shell.split(" ")[0]!));

/** Starts a command as an agent does. Its stdin holds an answer for whatever asks there. */
function start(shell: string, command: Command, cwd: string) {
  return Bun.spawn({
    cmd: [...shell.split(" "), [command].flat().join("\n")],
    cwd,
    // A login shell reads the profile of the account. Nothing of it is under test.
    env: { ...bunEnv, HOME: cwd },
    stdin: new Blob(["y\n"]),
    stdout: "pipe",
    stderr: "pipe",
  });
}

test("every step of a pipeline gets the line, except on a Windows agent", () => {
  const block = { key: "options", block: "Options" };
  const onWindows = { key: "on-windows", command: ["a", "b"], agents: { os: "windows" } };
  expect(
    [
      block,
      { key: "one-command", command: "a" },
      {
        key: "a-group",
        group: "A",
        steps: [{ key: "in-a-group", command: ["a", "b"], agents: { os: "linux" } }, onWindows],
      },
    ].map(step => withoutStdin(step)),
  ).toStrictEqual([
    block,
    { key: "one-command", command: ["exec </dev/null", "a"] },
    {
      key: "a-group",
      group: "A",
      steps: [{ key: "in-a-group", command: ["exec </dev/null", "a", "b"], agents: { os: "linux" } }, onWindows],
    },
  ]);
});

describe.skipIf(isWindows)("on a POSIX machine", () => {
  describe.each(shells)("%s", shell => {
    test.concurrent.each<[string, Command]>([
      ["of one command", "head -n 1"],
      ["of several commands", ["true", "head -n 1"]],
    ])("a step %s reads the end of its input, not what the agent's stdin holds", async (_, command) => {
      using dir = tempDir("ci-step-stdin", {});
      await using proc = start(shell, withoutStdin({ command }).command, String(dir));
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect({ stdout, exitCode, signalCode: proc.signalCode }).toEqual({ stdout: "", exitCode: 0, signalCode: null });
    });

    // The agent waits for the same process with and without the line: a shell that stays, or the last command in its place.
    test.concurrent.each([
      ["ends with a status of its own", "sh -c 'exit 3'"],
      ["is killed", "sh -c 'kill -KILL $$'"],
    ])("a step whose command %s ends as it does without the line", async (_, command) => {
      using dir = tempDir("ci-step-stdin", {});
      const end = async (command: Command) => {
        await using proc = start(shell, command, String(dir));
        await proc.exited;
        return { exitCode: proc.exitCode, signalCode: proc.signalCode };
      };
      expect(await end(withoutStdin({ command }).command)).toEqual(await end(command));
    });
  });

  // Info-ZIP asks "write error (disk full?).  Continue? (y/n/^C)" on stdin. With "y" it goes on to the next file.
  // Through sh, a machine without unzip is an answer and not an error.
  const isInfoZip = !isWindows && Bun.spawnSync(["sh", "-c", "unzip -v"]).stdout.toString().includes("Info-ZIP");
  // A write past the limit of a file's size fails like a write to a full disk.
  const fullDisk = "trap '' XFSZ; ulimit -f 8";
  const unpack = "unzip -o -q a.zip -d out";

  test.skipIf(!isInfoZip).concurrent.each<[string, Command, number, string]>([
    // .buildkite/ci.ts: the steps that unpack a build themselves.
    ["is a line of the step", [fullDisk, unpack], 50, "write error (disk full?)"],
    // scripts/runner.node.ts: unzip() starts it on the stdin of the runner.
    ["comes from run() of scripts/agent.ts", `${Bun.$.escape(bunExe())} unpack.mjs`, 1, "Command exited with code 50"],
  ])("unzip that %s ends the step when a write fails", async (_, command, status, message) => {
    using dir = tempDir("ci-step-stdin", {
      "unpack.mjs": `
        import { run } from ${JSON.stringify(join(root, "scripts", "agent.ts"))};
        await run(["sh", "-c", ${JSON.stringify(`${fullDisk}; exec ${unpack}`)}]);
      `,
    });
    await Bun.Archive.write(join(String(dir), "a.zip"), { "a/big": Buffer.alloc(64 * 1024, "x"), "a/after": "after" });

    await using proc = start("sh -elc", withoutStdin({ command }).command, String(dir));
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toContain(message);
    expect(existsSync(join(String(dir), "out", "a", "after"))).toBe(false);
    expect({ exitCode, signalCode: proc.signalCode }).toEqual({ exitCode: status, signalCode: null });
  });

  // Main also has the steps that order the symbols, and the step that releases. The generator itself runs on a Linux agent.
  test.concurrent.each([
    ["a pull request", false],
    ["main", true],
  ])("every step of a build of %s has the line, except on a Windows agent", async (_, isMain) => {
    using dir = tempDir("ci-step-stdin", { ".buildkite": {} });
    // Nothing of the job that runs this test: with BUILDKITE set, the generator uploads what it generates.
    const env = {
      ...Object.fromEntries(Object.entries(bunEnv).filter(([name]) => !name.startsWith("BUILDKITE"))),
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    };
    const run = async (...cmd: string[]) => {
      await using proc = Bun.spawn({ cmd, cwd: String(dir), env, stdout: "pipe", stderr: "pipe" });
      const [stderr, , exitCode] = await Promise.all([proc.stderr.text(), proc.stdout.text(), proc.exited]);
      if (exitCode !== 0) throw new Error(`${cmd.join(" ")}: ${stderr}`);
    };
    // The generator takes the branch and the subject of the commit from the repository it runs in.
    await run("git", "init", "--quiet", "--initial-branch=a-branch");
    await run("git", "-c", "user.name=a", "-c", "user.email=a@a", "commit", "--quiet", "--allow-empty", "-m", "a");
    if (isMain) await run("git", "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/a-branch");
    await run(bunExe(), join(root, ".buildkite", "ci.ts"));

    type Step = { key: string; command?: Command; agents?: { os?: string }; steps?: Step[] };
    const pipeline = JSON.parse(readFileSync(join(String(dir), ".buildkite", "ci.json"), "utf8")) as { steps: Step[] };
    const steps = pipeline.steps.flatMap(step => step.steps ?? [step]).filter(step => step.command !== undefined);
    const lines = (step: Step) => [step.command!].flat();
    const keys = (steps: Step[]) => steps.map(step => step.key);
    const onWindows = steps.filter(step => step.agents?.os === "windows");
    const onPosix = steps.filter(step => step.agents?.os !== "windows");

    expect(keys(steps).includes("release")).toBe(isMain);
    expect(onWindows).not.toBeEmpty();
    expect(onPosix).not.toBeEmpty();
    expect(keys(onPosix.filter(step => lines(step)[0] !== "exec </dev/null"))).toEqual([]);
    expect(keys(onWindows.filter(step => lines(step).join("\n").includes("/dev/null")))).toEqual([]);
    // What cmd.exe runs is the step of a Windows agent.
    expect(keys(onPosix.filter(step => lines(step).some(line => /exit \/b|^pwsh /.test(line))))).toEqual([]);
  });
});

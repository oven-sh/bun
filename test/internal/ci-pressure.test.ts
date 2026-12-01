/**
 * scripts/ci-pressure.ts samples what the kernel says about a Linux CI machine during a test job, and
 * scripts/runner.node.ts prints its report under `Disk and memory pressure` when the job ends: where the tests are
 * through, and also where a signal, --bail or an error that nothing caught ends the runner before that.
 */
import { describe, expect, test } from "bun:test";
import { bunEnv, isLinux, nodeExeAtLeast } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describeCpuTimes } from "../../scripts/ci-pressure.ts";

describe("describeCpuTimes", () => {
  // user nice system idle iowait irq softirq steal guest guest_nice, in hundredths of a second
  const stat = (total: string) =>
    `cpu  ${total}\ncpu0 0 0 0 0 0 0 0 0 0 0\ncpu1 0 0 0 0 0 0 0 0 0 0\nintr 7 1 2\nctxt 9\n`;
  const pressure = (microseconds: number) =>
    `some avg10=1.50 avg60=0.75 avg300=0.10 total=${microseconds}\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n`;
  const before = { stat: stat("1000 0 500 20000 100 10 20 0 0 0"), pressure: pressure(5_000_000) };
  const after = { stat: stat("7000 1000 2000 28000 600 210 320 2500 3000 500"), pressure: pressure(30_000_000) };

  test("counts every kind of CPU time once, and steal among them", () => {
    // nice goes with user, irq and softirq with system. guest (3000) and guest_nice (500) are in user and nice already:
    // counted again they would make 235 s of CPU in the 100 s that two CPUs have 200 of.
    expect(describeCpuTimes(before, after)).toEqual([
      "CPU time over 100 s on 2 CPUs: user 70 s (35.0%), system 20 s (10.0%), iowait 5 s (2.5%), steal 25 s (12.5%), idle 80 s (40.0%)",
      "Some task waited for a CPU: 25 s (25.0% of that time)",
    ]);
  });

  test("a kernel without /proc/pressure still gets its CPU time", () => {
    expect(describeCpuTimes({ ...before, pressure: undefined }, { ...after, pressure: undefined })).toEqual([
      "CPU time over 100 s on 2 CPUs: user 70 s (35.0%), system 20 s (10.0%), iowait 5 s (2.5%), steal 25 s (12.5%), idle 80 s (40.0%)",
      "Some task waited for a CPU: not available",
    ]);
  });

  test("without /proc/stat the wait has no share", () => {
    expect(describeCpuTimes({ ...before, stat: undefined }, { ...after, stat: undefined })).toEqual([
      "CPU time: not available",
      "Some task waited for a CPU: 25 s",
    ]);
  });

  test("says so where a reading is missing or no time has passed, and never prints NaN", () => {
    const nothing = { stat: undefined, pressure: undefined };
    expect(describeCpuTimes(nothing, after)).toEqual([
      "CPU time: not available",
      "Some task waited for a CPU: not available",
    ]);
    expect(describeCpuTimes(before, nothing)).toEqual([
      "CPU time: not available",
      "Some task waited for a CPU: not available",
    ]);
    expect(describeCpuTimes(before, before)).toEqual(["CPU time: not available", "Some task waited for a CPU: 0 s"]);
    expect(describeCpuTimes({ ...before, stat: "cpu  1 2 3\n" }, after)[0]).toBe("CPU time: not available");
  });

  test("iowait that counted down is no time, not negative time", () => {
    const later = { ...after, stat: stat("7000 1000 2000 28500 40 210 320 2500 0 0") };
    expect(describeCpuTimes(before, later)[0]).toBe(
      "CPU time over 100 s on 2 CPUs: user 70 s (35.0%), system 20 s (10.0%), iowait 0 s (0.0%), steal 25 s (12.5%), idle 85 s (42.5%)",
    );
  });
});

// The runner runs on Node.js. scripts/agent.ts, which the sampler imports, asks for 24.2.
const node = nodeExeAtLeast("24.2.0");

describe.skipIf(!isLinux || !node)("the report of the pressure sampler", () => {
  const header = "--- Disk and memory pressure";
  // Alpine's kernel has none.
  const hasPressure = (() => {
    try {
      return readFileSync("/proc/pressure/io", "utf8").startsWith("some ");
    } catch {
      return false;
    }
  })();

  /** Runs the fixture to the end named `how`, sends `signal` once it is ready for one, and returns what it did. */
  async function end(how: string, signal?: NodeJS.Signals) {
    await using proc = Bun.spawn({
      cmd: [node!, join(import.meta.dir, "ci-pressure-fixture.mts"), how],
      // As in a Buildkite job: a group of the log begins with `--- `.
      env: { ...bunEnv, CI: "true", BUILDKITE: "true", NODE_NO_WARNINGS: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const stderr = proc.stderr.text();
    const decoder = new TextDecoder();
    let stdout = "";
    let sent = false;
    for await (const chunk of proc.stdout) {
      stdout += decoder.decode(chunk, { stream: true });
      if (signal && !sent && stdout.includes("ready\n")) {
        sent = true;
        proc.kill(signal);
      }
    }
    const lines = stdout.split("\n");
    const at = lines.indexOf(header);
    return {
      // The lines that say where the process was, in the order they came.
      steps: lines.filter(
        line => line === header || ["End", "ready", "marked the step"].includes(line) || line.startsWith("received "),
      ),
      report: at === -1 ? [] : lines.slice(at + 1, lines.indexOf("", at)),
      stderr: await stderr,
      exitCode: await proc.exited,
    };
  }

  // What stands under the header: the stalls, or that there were none, or that this kernel does not say. Then the CPUs.
  const stalls = hasPressure
    ? /^(?:none|\d+ s: disk [\d.]+ \| [\d.]+% at \d+ MB\/s read, \d+ written, memory [\d.]+ \| [\d.]+%; MB dirty \d+.*)$/
    : /^not available$/;
  const cpuTime =
    /^CPU time(?:: not available| over \d+ s on \d+ CPUs?: user \d+ s \(\d+\.\d%\), system \d+ s \(\d+\.\d%\), iowait \d+ s \(\d+\.\d%\), steal \d+ s \(\d+\.\d%\), idle \d+ s \(\d+\.\d%\))$/;
  const waited = hasPressure
    ? /^Some task waited for a CPU: \d+ s(?: \(\d+\.\d% of that time\))?$/
    : /^Some task waited for a CPU: not available$/;
  function expectReport(report: string[]) {
    expect(report.length).toBeGreaterThanOrEqual(3);
    expect(report).toEqual([
      ...report.slice(0, -2).map(() => expect.stringMatching(stalls)),
      expect.stringMatching(cpuTime),
      expect.stringMatching(waited),
    ]);
  }

  test.concurrent("prints where the tests are through, and not again when the process exits", async () => {
    const { steps, report, stderr, exitCode } = await end("tests-through");
    expect({ steps, stderr, exitCode }).toEqual({ steps: [header, "End"], stderr: "", exitCode: 0 });
    expectReport(report);
  });

  test.concurrent.each([
    ["--bail", "bail", [header], 2],
    ["an error out of main()", "error-out-of-main", [header], 1],
    ["an error in a timer", "error-in-a-timer", ["ready", header], 1],
  ])("prints when %s ends the process", async (_, how, expected, status) => {
    const { steps, report, stderr, exitCode } = await end(how);
    expect({ steps, exitCode }).toEqual({ steps: expected, exitCode: status });
    if (status === 1) expect(stderr).toContain("Error: nothing catches this");
    expectReport(report);
  });

  test.concurrent.each(["SIGTERM", "SIGINT", "SIGHUP"] as const)(
    "prints when %s ends the process, before the step is marked",
    async signal => {
      const { steps, report, stderr, exitCode } = await end("signal", signal);
      expect({ steps, stderr, exitCode }).toEqual({
        steps: ["ready", `received ${signal}`, header, "marked the step"],
        stderr: "",
        exitCode: 3,
      });
      expectReport(report);
    },
  );

  test.concurrent("a signal behind the report does not print it again", async () => {
    const { steps, stderr, exitCode } = await end("signal-after-the-report", "SIGTERM");
    expect({ steps, stderr, exitCode }).toEqual({
      steps: [header, "ready", "received SIGTERM", "marked the step"],
      stderr: "",
      exitCode: 3,
    });
  });

  test.concurrent("a report that cannot be written does not change how the process ends", async () => {
    const { steps, stderr, exitCode } = await end("report-throws");
    expect({ steps, stderr, exitCode }).toEqual({ steps: ["End"], stderr: "", exitCode: 0 });
  });
});

// The runner runs its tests when it is imported, so its signal handler is read here and not run. The agent kills the
// runner 10 seconds after SIGTERM, and the command that marks the step may take 30.
test("the signal handler of the test runner prints the report before it marks the step", () => {
  const runner = readFileSync(join(import.meta.dir, "..", "..", "scripts", "runner.node.ts"), "utf8");
  const onExit = runner.slice(runner.indexOf("\nfunction onExit("));
  expect(onExit.slice(0, onExit.indexOf("\n}\n"))).toMatch(
    /\n +reportPressure\(\);\n +markBuildkiteStepReported\(\);\n +process\.exit\(/,
  );
});

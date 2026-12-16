// Runs alone: macOS checks new executables one at a time, and the `bk` of this file would wait behind those of other files.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { chmodSync, readFileSync } from "node:fs";
import { join } from "node:path";

// `bun run ci:errors` (scripts/find-build.ts --errors) asks `bk` for the annotations of a build and for its jobs, and
// `gh` for the branches of merged pull requests. Here both are shell scripts on PATH that answer from files and write
// down what they were asked. A file that is not there is a request that fails, and so is a request for the jobs that
// begins before the one for the annotations has ended. A shell script is no executable on Windows, hence the skip.
describe.skipIf(isWindows)("bun run ci:errors with a canned `bk`", () => {
  const script = join(import.meta.dir, "..", "..", "scripts", "find-build.ts");
  const fakeBk = [
    "#!/bin/sh",
    'echo "bk $*" >> "$FAKE/calls"',
    'case "$1 $2" in',
    '  "api /pipelines/bun/builds/"*"/annotations?per_page=100&page="*)',
    '    build="${2#/pipelines/bun/builds/}"',
    '    cat "$FAKE/annotations-of-${build%%/*}-page-${2##*=}.json" && touch "$FAKE/annotations-read"',
    "    ;;",
    '  "api /pipelines/bun/builds/"*"?include_retried_jobs=true")',
    '    [ -e "$FAKE/annotations-read" ] || exit 1',
    '    if [ -e "$FAKE/jobs-fail-once" ]; then rm "$FAKE/jobs-fail-once"; exit 1; fi',
    '    cat "$FAKE/every-attempt.json"',
    "    ;;",
    '  "build list") cat "$FAKE/builds-of-$4.json" ;;',
    "  *)",
    '    echo "no canned answer for: bk $*" >&2',
    "    exit 1",
    "    ;;",
    "esac",
    "",
  ].join("\n");
  const fakeGh = ["#!/bin/sh", 'echo "gh $*" >> "$FAKE/calls"', 'cat "$FAKE/merged.json"', ""].join("\n");
  // One executable of each for every test: macOS checks each new one before it runs.
  let bin: ReturnType<typeof tempDir>;
  beforeAll(() => {
    bin = tempDir("find-build-bin", { bk: fakeBk, gh: fakeGh });
    for (const name of ["bk", "gh"]) chmodSync(join(String(bin), name), 0o755);
  });
  afterAll(() => bin[Symbol.dispose]());

  type Job = {
    id: string;
    type?: string;
    name?: string;
    state: string;
    exit_status: number | null;
    signal_reason?: string | null;
    soft_failed?: boolean;
    retried_in_job_id?: string | null;
    started_at?: string | null;
    parallel_group_index?: number | null;
    parallel_group_total?: number | null;
  };
  const build = 148828;
  const url = (id: string) => `https://buildkite.com/bun/bun/builds/${build}#${id}`;
  const debian = ":debian: 13 x64 - test-bun";
  const mac = ":darwin: any x64 - test-bun";
  const shard = `${debian} (--shard=1 --max-shards=14)`;
  const job = (job: Job) => ({
    type: "script",
    name: debian,
    signal_reason: null,
    soft_failed: false,
    retried_in_job_id: null,
    started_at: "2026-12-15T16:28:25.890Z",
    parallel_group_index: 1,
    parallel_group_total: 14,
    web_url: url(job.id),
    ...job,
  });
  type More = Partial<Job>;
  /** As Buildkite ends a job whose agent stopped answering. */
  const lost = (id: string, more: More = {}) => job({ id, state: "failed", exit_status: -1, ...more });
  /** As Buildkite ends a job whose agent was told to stop. */
  const stopped = (id: string, more: More = {}) =>
    job({ id, state: "failed", exit_status: -1, signal_reason: "agent_stop", ...more });
  /** As Buildkite ends a job at its time limit. */
  const timedOut = (id: string, more: More = {}) =>
    job({ id, state: "timed_out", exit_status: -1, signal_reason: "cancel", ...more });
  const passed = (id: string) => job({ id, state: "passed", exit_status: 0 });
  const failed = (id: string, exit = 1, more: More = {}) => job({ id, state: "failed", exit_status: exit, ...more });
  /** A job that no agent took. */
  const expired = (id: string, more: More = {}) =>
    job({ id, name: mac, state: "expired", exit_status: null, started_at: null, ...more });
  const then = (id: string): More => ({ retried_in_job_id: id });
  /** A job that no agent took in any of its tries. The last try has the id. */
  const expiredIn = (tries: number, id: string, more: More = {}) =>
    Array.from({ length: tries }, (_, index) => {
      const next = index + 2 === tries ? id : `${id}-try-${index + 2}`;
      return expired(index + 1 === tries ? id : `${id}-try-${index + 1}`, {
        ...more,
        ...(index + 1 < tries && then(next)),
      });
    });

  const heading = (how: string, name = shard) => `== ${how}: ${name} ==`;
  const logs = `(bun run ci:logs ${build} saves the log of each failed job that ran)`;
  const annotation = (context: string, style: string, html: string) => ({
    id: context,
    context,
    style,
    body_html: html,
  });
  /** As the test runner writes a section for a file that failed, with the link of its job. */
  const failing = (path: string, job = "reported") =>
    annotation(
      path,
      "error",
      `<details><summary><a href="https://github.com/oven-sh/bun/blob/main/${path}"><code>${path}</code></a> - code 1 on <a href="${url(job)}">13 x64 - test-bun</a></summary>\n` +
        '<pre class="term"><code>1 fail</code></pre>\n</details>\n',
    );
  const failingLines = (path: string) => [`== ${path} ==`, `-- ${path} - code 1 on 13 x64 - test-bun`, "1 fail"];
  const sizes = annotation("binary-size", "info", "all within 0.50 MB");
  const flaky = annotation(
    "flaky",
    "warning",
    "<details><summary><code>test/js/flaky.test.ts</code> - 1 failing on 13 x64</summary><pre>retried</pre></details>",
  );
  const flakyLines = [
    "== test/js/flaky.test.ts == [flaky]",
    "-- test/js/flaky.test.ts - 1 failing on 13 x64",
    "retried",
  ];
  /** As .buildkite/hooks/pre-exit writes a section for a job that failed and reported nothing. */
  const sectionOfHook = (id: string, said = "see the job log for output") =>
    `<details><summary><a><code>step failed outside runner</code></a> - exit 1 on <a href="${url(id)}">13 x64 - test-bun</a></summary>\n` +
    `<pre class="term"><code>${said}</code></pre>\n</details>\n\n`;
  const hook = (...sections: string[]) => annotation("step-failed-outside-runner", "error", sections.join(""));
  // An annotation links its job by the id that Buildkite gave it.
  const id = (last: number) => `01a27382-3b54-4d4e-a467-e39d75ef250${last}`;

  type Answers = {
    /** Every attempt of the build, or null where `bk` cannot read them. */
    jobs: object[] | null;
    /** The ids of the jobs that have left `reported-<job id>` in the meta-data of the build. */
    reported?: string[];
    annotations?: object[];
    all?: boolean;
    /** Without --no-compare: the branches that `gh` names, each with the error annotations of its last build. */
    merged?: Record<string, object[]> | "gh fails";
    /** The first request for the jobs fails. */
    jobsFailOnce?: boolean;
  };
  async function errorsOf({ jobs, reported = [], annotations = [], all = false, merged, jobsFailOnce }: Answers) {
    const meta_data = Object.fromEntries([["pr-all-files", "[]"], ...reported.map(id => [`reported-${id}`, "1"])]);
    const branches = Object.entries(typeof merged === "object" ? merged : {});
    using dir = tempDir("find-build", {
      calls: "",
      ...(jobsFailOnce && { "jobs-fail-once": "" }),
      // 100 to a page, and a page that is full has one behind it.
      ...Object.fromEntries(
        Array.from({ length: Math.floor(annotations.length / 100) + 1 }, (_, page) => [
          `annotations-of-${build}-page-${page + 1}.json`,
          JSON.stringify(annotations.slice(page * 100, page * 100 + 100)),
        ]),
      ),
      ...(jobs && { "every-attempt.json": JSON.stringify({ number: build, state: "failed", meta_data, jobs }) }),
      ...(typeof merged === "object" && {
        "merged.json": JSON.stringify(branches.map(([headRefName]) => ({ headRefName }))),
      }),
      ...Object.fromEntries(
        branches.flatMap(([branch, errors], index) => [
          [`builds-of-${branch}.json`, JSON.stringify([{ number: index + 1, state: "failed", web_url: "" }])],
          [`annotations-of-${index + 1}-page-1.json`, JSON.stringify(errors)],
        ]),
      ),
    });
    const fake = String(dir);
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        script,
        String(build),
        "--errors",
        ...(merged ? [] : ["--no-compare"]),
        ...(all ? ["--all"] : []),
      ],
      env: { ...bunEnv, PATH: `${bin}:${process.env.PATH}`, FAKE: fake },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const calls = readFileSync(join(fake, "calls"), "utf8").split("\n").filter(Boolean);
    const lines = stdout.split("\n").filter(Boolean);
    expect(lines[0]).toBe(`build #${build}  https://buildkite.com/bun/bun/builds/${build}`);
    return { lines: lines.slice(1), stderr, exitCode, calls };
  }
  /** The requests of a run that compares with nothing, in their order. */
  const twoRequests = [
    `bk api /pipelines/bun/builds/${build}/annotations?per_page=100&page=1`,
    `bk api /pipelines/bun/builds/${build}?include_retried_jobs=true`,
  ];

  test.concurrent("a build that is red for a lost agent alone names the job and its earlier attempts", async () => {
    // The job was tried three times, and its agent was lost each time.
    const jobs = [passed("passed"), lost("first", then("second")), lost("second", then("third")), lost("third")];
    const lines = [
      "no error annotations, and 1 failed job that reported nothing:",
      heading("agent lost"),
      `-- ${url("third")}`,
      `earlier attempt, agent lost: ${url("first")}`,
      `earlier attempt, agent lost: ${url("second")}`,
      logs,
    ];
    expect(await errorsOf({ jobs, reported: ["passed"] })).toEqual({
      lines,
      stderr: "",
      exitCode: 0,
      calls: twoRequests,
    });
    // An attempt that stands under its job is no entry of --all.
    expect((await errorsOf({ jobs, reported: ["passed"], all: true })).lines).toEqual(lines);
  });

  test.concurrent(
    "a job that stopped before its report ended says how many annotations above are its own",
    async () => {
      const cargo = ":debian: 13 x64 - cargo-test";
      const jobs = [failed(id(1)), failed(id(2), 2), failed("cargo-test", 101, { name: cargo })];
      const annotations = [sizes, failing("test/js/a.test.ts", id(1)), failing("test/js/b.test.ts", id(2))];
      expect((await errorsOf({ jobs, reported: [id(2)], annotations })).lines).toEqual([
        ...failingLines("test/js/a.test.ts"),
        ...failingLines("test/js/b.test.ts"),
        heading("exit 1 before its report ended"),
        `-- ${url(id(1))}`,
        "this job wrote 1 of the 2 error annotations above",
        heading("exit 101 before its report ended", `${cargo} (--shard=1 --max-shards=14)`),
        `-- ${url("cargo-test")}`,
        logs,
      ]);
      // An annotation that is no error is not counted, where --all shows it.
      const withAll = await errorsOf({ jobs, reported: [id(2)], annotations, all: true });
      expect(withAll.lines.filter(line => line.startsWith("this job wrote"))).toEqual([
        "this job wrote 1 of the 2 error annotations above",
      ]);
    },
  );

  test.concurrent("a job that the pre-exit hook annotated has one entry, and no section of the hook", async () => {
    // The hook wrote of three jobs. The third may fail, so it is no entry and its section stays.
    const jobs = [failed(id(1)), failed(id(2)), failed(id(3), 1, { soft_failed: true }), timedOut(id(4))];
    const sections = [
      sectionOfHook(id(1)),
      sectionOfHook(id(2), "bk-tart.log: the guest did not boot"),
      sectionOfHook(id(3)),
    ];
    const entries = [
      heading("exit 1 before its report ended"),
      `-- ${url(id(1))}`,
      heading("exit 1 before its report ended"),
      `-- ${url(id(2))}`,
      "bk-tart.log: the guest did not boot",
      heading("timed out"),
      `-- ${url(id(4))}`,
      logs,
    ];
    expect((await errorsOf({ jobs, annotations: [hook(...sections), failing("test/js/a.test.ts")] })).lines).toEqual([
      "== step-failed-outside-runner ==",
      "-- step failed outside runner - exit 1 on 13 x64 - test-bun",
      "see the job log for output",
      ...failingLines("test/js/a.test.ts"),
      ...entries,
    ]);
    // Where each job of the hook has an entry, nothing of the hook is left to print.
    expect((await errorsOf({ jobs, annotations: [hook(...sections.slice(0, 2))] })).lines).toEqual([
      "no error annotations, and 3 failed jobs that reported nothing:",
      ...entries,
    ]);
  });

  test.concurrent("attempts that their agent ended and that ran again are counted, and listed with --all", async () => {
    const jobs = [
      lost("lost", then("lost-again")),
      lost("lost-again", then("healed")),
      passed("healed"),
      stopped("stopped", then("failed-later")),
      failed("failed-later", 2),
    ];
    const answers = { jobs, reported: ["healed", "failed-later"], annotations: [sizes] };
    expect(await errorsOf(answers)).toEqual({
      lines: [
        "no error annotations (1 warning/info; pass --all to show)",
        "(3 job attempts ended by the agent ran again: 2 agent lost, 1 agent stopped; pass --all to list)",
      ],
      stderr: "",
      exitCode: 0,
      calls: twoRequests,
    });
    expect((await errorsOf({ ...answers, all: true })).lines).toEqual([
      "== binary-size ==",
      "all within 0.50 MB",
      "(3 job attempts ended by the agent ran again: 2 agent lost, 1 agent stopped)",
      `  agent lost: ${shard} [retry: agent lost] ${url("lost")}`,
      `  agent lost: ${shard} [retry: passed] ${url("lost-again")}`,
      `  agent stopped: ${shard} [retry: failed] ${url("stopped")}`,
    ]);
  });

  test.concurrent("jobs that no agent took are one entry for each step, with the tries of each", async () => {
    const other = ":darwin: 14 x64 - test-bun";
    const jobs = [
      ...expiredIn(2, "one"),
      ...expiredIn(4, "two"),
      expired("other", { name: other }),
      ...expiredIn(4, "fourth-try", { name: ":darwin: any aarch64 - test-bun" }),
    ];
    expect(await errorsOf({ jobs, annotations: [failing("test/js/a.test.ts")] })).toEqual({
      lines: [
        ...failingLines("test/js/a.test.ts"),
        `== expired: ${mac} ==`,
        `-- ${url("one")}`,
        "no agent took these 2 jobs before the time in the queue ran out, in 2 to 4 tries each",
        `== expired: ${other} ==`,
        `-- ${url("other")}`,
        "no agent took this job before the time in the queue ran out",
        "== expired: :darwin: any aarch64 - test-bun ==",
        `-- ${url("fourth-try")}`,
        "no agent took this job before the time in the queue ran out, in 4 tries",
      ],
      stderr: "",
      exitCode: 0,
      calls: twoRequests,
    });
    // Each of them is a failed job of the build, and none of them has a log.
    expect((await errorsOf({ jobs })).lines[0]).toBe("no error annotations, and 4 failed jobs that reported nothing:");
  });

  test.concurrent("a job that the agent ended at its time limit is listed whether it has reported or not", async () => {
    const jobs = [
      timedOut("reported"),
      timedOut("silent", { exit_status: 3221225786 }),
      // Its time ran out after its agent was lost: no signal ended it.
      timedOut("lost", { signal_reason: null }),
      // These ended by themselves. Buildkite counted the time of the first two against them, and the third passed.
      timedOut("ended", { signal_reason: null, exit_status: 2 }),
      timedOut("ended-silent", { signal_reason: null, exit_status: 2 }),
      timedOut("ok", { exit_status: 0 }),
    ];
    expect((await errorsOf({ jobs, reported: ["reported", "ended", "ok"] })).lines).toEqual([
      "no error annotations, and 4 failed jobs that reported nothing:",
      heading("timed out"),
      `-- ${url("reported")}`,
      heading("timed out"),
      `-- ${url("silent")}`,
      heading("agent lost"),
      `-- ${url("lost")}`,
      heading("exit 2 before its report ended"),
      `-- ${url("ended-silent")}`,
      logs,
    ]);
  });

  test.concurrent("a job that has reported, that may fail or that did not fail is not listed", async () => {
    const jobs = [
      passed("passed"),
      failed("reported", 2),
      failed("may-fail", 1, { soft_failed: true }),
      lost("may-lose-its-agent", { soft_failed: true }),
      // Canceled by a person or by a newer push: with its agent there, around the loss of its agent, and before it ran.
      job({ id: "canceled", state: "canceled", exit_status: -1, signal_reason: "cancel" }),
      job({ id: "canceled-and-lost", state: "canceled", exit_status: -1 }),
      job({ id: "never-ran", state: "canceled", exit_status: null, started_at: null }),
      // A job that waits for one that failed, and one that still runs.
      job({ id: "broken", state: "broken", exit_status: null, started_at: null }),
      job({ id: "running", state: "running", exit_status: null }),
      job({ id: "wait", type: "waiter", state: "failed", exit_status: -1 }),
      // An attempt that failed, reported nothing and was run again by hand. And one that was canceled and run again:
      // the agent ended it, and was told to.
      failed("run-again", 1, then("passed")),
      job({
        id: "canceled-and-run-again",
        state: "canceled",
        exit_status: -1,
        signal_reason: "cancel",
        ...then("passed"),
      }),
    ];
    expect(await errorsOf({ jobs, reported: ["passed", "reported"] })).toEqual({
      lines: ["no error annotations"],
      stderr: "",
      exitCode: 0,
      calls: twoRequests,
    });
  });

  test.concurrent("the jobs are asked for twice before a line says that they cannot be read", async () => {
    const missing = "(could not read the jobs of the build: a job that reported nothing is not listed)";
    expect(await errorsOf({ jobs: null })).toEqual({
      lines: ["no error annotations", missing],
      stderr: "",
      exitCode: 0,
      calls: [...twoRequests, twoRequests[1]],
    });
    expect((await errorsOf({ jobs: null, annotations: [failing("test/js/a.test.ts")] })).lines).toEqual([
      ...failingLines("test/js/a.test.ts"),
      missing,
    ]);
    // A request that is lost once, as beside the requests of the comparison, costs nothing but the second one.
    expect(await errorsOf({ jobs: [lost("lost")], jobsFailOnce: true })).toEqual({
      lines: [
        "no error annotations, and 1 failed job that reported nothing:",
        heading("agent lost"),
        `-- ${url("lost")}`,
        logs,
      ],
      stderr: "",
      exitCode: 0,
      calls: [...twoRequests, twoRequests[1]],
    });
  });

  test.concurrent("the entries stand between the failing files and the flaky ones", async () => {
    const jobs = [lost("lost"), expired("expired")];
    const between = [
      heading("agent lost"),
      `-- ${url("lost")}`,
      `== expired: ${mac} ==`,
      `-- ${url("expired")}`,
      "no agent took this job before the time in the queue ran out",
      logs,
    ];
    expect((await errorsOf({ jobs, annotations: [flaky, sizes, failing("test/js/a.test.ts")] })).lines).toEqual([
      ...failingLines("test/js/a.test.ts"),
      ...between,
      ...flakyLines,
    ]);
    // Without a failing file the flaky ones are still printed, behind the entries.
    expect((await errorsOf({ jobs, annotations: [flaky, sizes] })).lines).toEqual([...between, ...flakyLines]);
    expect((await errorsOf({ jobs, annotations: [flaky, sizes], all: true })).lines).toEqual([
      "== binary-size ==",
      "all within 0.50 MB",
      ...between,
      ...flakyLines,
    ]);
    expect((await errorsOf({ jobs, annotations: [sizes] })).lines).toEqual([
      "no error annotations (1 warning/info; pass --all to show), and 2 failed jobs that reported nothing:",
      ...between,
    ]);
  });

  test.concurrent("each reason that Buildkite gives for an agent that ended a job is named in its words", async () => {
    const jobs = [
      // The agent could not start the command. Buildkite runs such a job again once.
      failed("did-not-start", -1, { signal_reason: "process_run_error", ...then("did-not-start-again") }),
      failed("did-not-start-again", -1, { signal_reason: "process_run_error" }),
      // The agent refused the job, and the next attempt passed.
      failed("refused", -1, { signal_reason: "agent_refused", ...then("passed") }),
      passed("passed"),
      // Its agent was lost, and no agent took the next attempt.
      lost("ran", then("expired")),
      expired("expired"),
    ];
    expect((await errorsOf({ jobs, reported: ["passed"] })).lines).toEqual([
      "no error annotations, and 2 failed jobs that reported nothing:",
      heading("process run error"),
      `-- ${url("did-not-start-again")}`,
      `earlier attempt, process run error: ${url("did-not-start")}`,
      `== expired: ${mac} ==`,
      `-- ${url("expired")}`,
      "no agent took this job before the time in the queue ran out",
      `earlier attempt, agent lost: ${url("ran")}`,
      logs,
      "(1 job attempt ended by the agent ran again: 1 agent refused; pass --all to list)",
    ]);
  });

  test.concurrent("chains of attempts with several ends are told by their last attempt", async () => {
    // As the macOS jobs of a night: each expired first, and was then tried again by hand.
    const jobs = [
      // Expired twice, then its agent was stopped, then it ran out of time.
      expired("a1", then("a2")),
      expired("a2", then("a3")),
      stopped("a3", { ...then("a4"), name: mac }),
      timedOut("a4", { name: mac }),
      // Its agent was stopped, and the next attempt passed.
      expired("b1", then("b2")),
      stopped("b2", { ...then("b3"), name: mac }),
      passed("b3"),
      // Its agent was stopped, and the next attempt ended with exit status 128 and no report.
      expired("c1", then("c2")),
      stopped("c2", { ...then("c3"), name: mac }),
      failed("c3", 128, { name: mac }),
      // Expired, then passed. Expired, then failed with a report.
      expired("d1", then("d2")),
      passed("d2"),
      expired("e1", then("e2")),
      failed("e2", 2, { name: mac }),
      // Ended three times with exit status 128 and no report.
      failed("f1", 128, { ...then("f2"), name: mac }),
      failed("f2", 128, { ...then("f3"), name: mac }),
      failed("f3", 128, { name: mac }),
    ];
    const onMac = `${mac} (--shard=1 --max-shards=14)`;
    const entries = [
      "no error annotations, and 3 failed jobs that reported nothing:",
      heading("timed out", onMac),
      `-- ${url("a4")}`,
      `earlier attempt, agent stopped: ${url("a3")}`,
      heading("exit 128 before its report ended", onMac),
      `-- ${url("c3")}`,
      `earlier attempt, agent stopped: ${url("c2")}`,
      heading("exit 128 before its report ended", onMac),
      `-- ${url("f3")}`,
      logs,
    ];
    const answers = { jobs, reported: ["b3", "d2", "e2"] };
    expect((await errorsOf(answers)).lines).toEqual([
      ...entries,
      "(1 job attempt ended by the agent ran again: 1 agent stopped; pass --all to list)",
    ]);
    expect((await errorsOf({ ...answers, all: true })).lines).toEqual([
      ...entries,
      "(1 job attempt ended by the agent ran again: 1 agent stopped)",
      `  agent stopped: ${onMac} [retry: passed] ${url("b2")}`,
    ]);
  });

  test.concurrent("a build where the hook wrote of one job and the runner of another", async () => {
    const jobs = [
      failed(id(1)),
      failed(id(2)),
      timedOut(id(3)),
      expired(id(4)),
      lost(id(5), then(id(6))),
      passed(id(6)),
      failed(id(7), 2),
    ];
    const annotations = [
      hook(sectionOfHook(id(1))),
      failing("test/js/a.test.ts", id(2)),
      failing("test/js/b.test.ts", id(3)),
      failing("test/js/c.test.ts", id(7)),
      flaky,
    ];
    expect((await errorsOf({ jobs, reported: [id(3), id(6), id(7)], annotations })).lines).toEqual([
      ...failingLines("test/js/a.test.ts"),
      ...failingLines("test/js/b.test.ts"),
      ...failingLines("test/js/c.test.ts"),
      heading("exit 1 before its report ended"),
      `-- ${url(id(1))}`,
      heading("exit 1 before its report ended"),
      `-- ${url(id(2))}`,
      "this job wrote 1 of the 3 error annotations above",
      heading("timed out"),
      `-- ${url(id(3))}`,
      "this job wrote 1 of the 3 error annotations above",
      `== expired: ${mac} ==`,
      `-- ${url(id(4))}`,
      "no agent took this job before the time in the queue ran out",
      logs,
      "(1 job attempt ended by the agent ran again: 1 agent lost; pass --all to list)",
      ...flakyLines,
    ]);
  });

  test.concurrent("every page of annotations is read", async () => {
    const hundred = Array.from({ length: 100 }, (_, index) => annotation(`info-${index}`, "info", "text"));
    const page = (number: number) => `bk api /pipelines/bun/builds/${build}/annotations?per_page=100&page=${number}`;
    // The file that failed is the 101st annotation of the build.
    expect(await errorsOf({ jobs: [], annotations: [...hundred, failing("test/js/a.test.ts")] })).toEqual({
      lines: failingLines("test/js/a.test.ts"),
      stderr: "",
      exitCode: 0,
      calls: [page(1), page(2), twoRequests[1]],
    });
    // A page that is full has one behind it, which can be empty.
    expect(await errorsOf({ jobs: [], annotations: hundred })).toEqual({
      lines: ["no error annotations (100 warning/info; pass --all to show)"],
      stderr: "",
      exitCode: 0,
      calls: [page(1), page(2), twoRequests[1]],
    });
  });

  test.concurrent("with the comparison, a failing file has its tag and an entry has none", async () => {
    const jobs = [lost("lost")];
    const annotations = [failing("test/js/old.test.ts"), failing("test/js/new.test.ts")];
    const merged = { "one-branch": [failing("test/js/old.test.ts")], "other-branch": [] };
    const { lines, calls } = await errorsOf({ jobs, annotations, merged });
    expect(lines).toEqual([
      "== test/js/new.test.ts == [new]",
      ...failingLines("test/js/new.test.ts").slice(1),
      "== test/js/old.test.ts == [pre-existing]",
      ...failingLines("test/js/old.test.ts").slice(1),
      heading("agent lost"),
      `-- ${url("lost")}`,
      logs,
    ]);
    // The jobs are asked for once, of this build alone.
    expect(calls.filter(call => call.includes("include_retried_jobs"))).toEqual([twoRequests[1]]);
    // Where `gh` fails, the line about it stands at the end as before, and not where there is nothing to compare.
    expect((await errorsOf({ jobs, annotations, merged: "gh fails" })).lines).toEqual([
      ...failingLines("test/js/old.test.ts"),
      ...failingLines("test/js/new.test.ts"),
      heading("agent lost"),
      `-- ${url("lost")}`,
      logs,
      "(could not fetch recently merged PRs for comparison)",
    ]);
    expect((await errorsOf({ jobs, merged: "gh fails" })).lines).toEqual([
      "no error annotations, and 1 failed job that reported nothing:",
      heading("agent lost"),
      `-- ${url("lost")}`,
      logs,
    ]);
  });
});

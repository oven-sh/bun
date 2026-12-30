#!/usr/bin/env bun
// Resolve a branch / PR / URL to BuildKite build number(s) for the `bun` pipeline.
//
// Prints build number(s) to stdout (one per line) so it composes with `bk`:
//   bk build view $(bun run ci:find)
//   bk job log <uuid> -b $(bun run ci:find)
//
// With --status / --watch / --errors / --logs, acts on the resolved build directly.
//
// Requires: `bk` (BuildKite CLI) and, for PR-number targets, `gh`.

import { $ } from "bun";
import { parseArgs } from "node:util";

const tty = Bun.enableANSIColors;
const c = {
  reset: tty ? "\x1b[0m" : "",
  bold: tty ? "\x1b[1m" : "",
  dim: tty ? "\x1b[2m" : "",
  red: tty ? "\x1b[31m" : "",
  yellow: tty ? "\x1b[33m" : "",
};

const args = process.argv.slice(2);

if (args.includes("--help") || args.includes("-h")) {
  console.log(`Usage: bun scripts/find-build.ts [target] [options]

Resolve a BuildKite build number for the bun pipeline.

Target (optional, defaults to current git branch):
  #12345                       GitHub PR number
  https://github.com/.../pull/12345
  https://buildkite.com/bun/bun/builds/43756
  43756                        Build number (passthrough)
  my-branch-name               Branch name

Options:
  -n, --limit <N>      Print the last N builds instead of just the latest
  --branch <name>      Use this branch (same as positional)
  --status             Print a one-screen progress summary for the build
  --watch              Poll and redraw --status every 10s until the build finishes
  --errors             Print rendered test-failure annotations for the build, and the failed jobs that reported nothing
  --logs               Save full logs for each failed job to ./tmp/ci-<build>/
  --all                With --errors, include warning/info annotations and retried job attempts too (flaky is always shown)
  --no-compare         With --errors, skip the "[pre-existing]" check against recently merged PRs
  --no-dedup           With --errors, print every platform's output in full
  -h, --help           Show this help

For anything else, compose with \`bk\` directly (.bk.yaml sets the pipeline):
  bk build view $(bun run ci:find)
  bk job log <uuid> -b $(bun run ci:find)
  bk api /pipelines/bun/builds/$(bun run ci:find)/annotations
`);
  process.exit(0);
}

const { values: opts, positionals } = parseArgs({
  args,
  allowPositionals: true,
  options: {
    limit: { type: "string", short: "n", default: "1" },
    branch: { type: "string" },
    status: { type: "boolean" },
    watch: { type: "boolean" },
    errors: { type: "boolean" },
    logs: { type: "boolean" },
    all: { type: "boolean" },
    "no-compare": { type: "boolean" },
    "no-dedup": { type: "boolean" },
  },
});

const target = positionals[0] ?? opts.branch;

function die(msg: string): never {
  console.error(msg);
  process.exit(1);
}

if (!Bun.which("bk")) {
  die(
    "`bk` (BuildKite CLI) not found.\n" +
      "  Install: brew install buildkite/buildkite/bk\n" +
      "  Auth:    export BUILDKITE_API_TOKEN=<token>  (https://buildkite.com/user/api-access-tokens)",
  );
}

async function bk<T = any>(...argv: string[]): Promise<T> {
  const { exitCode, stdout, stderr } = await $`bk ${argv}`.quiet().nothrow();
  if (exitCode !== 0) throw new Error(`bk ${argv.join(" ")}: ${stderr.toString().trim()}`);
  return JSON.parse(stdout.toString());
}

let buildNumber: number | undefined;
let branch: string | undefined;

if (target == null) {
  branch = (await $`git rev-parse --abbrev-ref HEAD`.text()).trim();
} else if (/buildkite\.com\/.+\/builds\/(\d+)/.test(target)) {
  buildNumber = Number(target.match(/builds\/(\d+)/)![1]);
} else if (/github\.com\/.+\/pull\/(\d+)/.test(target) || /^#\d+$/.test(target)) {
  const pr = target.match(/(\d+)/)![1];
  branch = (await $`gh pr view ${pr} --repo oven-sh/bun --json headRefName -q .headRefName`.text()).trim();
  if (!branch) die(`could not resolve PR #${pr} to a branch`);
} else if (/^\d+$/.test(target)) {
  buildNumber = Number(target);
} else {
  branch = target;
}

type Build = { number: number; state: string; web_url: string; commit?: string };
let builds: Build[];

try {
  if (buildNumber != null) {
    builds = [{ number: buildNumber, state: "", web_url: `https://buildkite.com/bun/bun/builds/${buildNumber}` }];
  } else {
    // `bk build view -b <branch>` silently filters by creator; use `list` instead.
    builds = await bk("build", "list", "--branch", branch!, "--limit", opts.limit!, "--json");
    if (builds.length === 0) die(`no builds found for branch '${branch}'`);
  }

  if (opts.status) await printStatus(builds[0].number);
  else if (opts.watch) await watchStatus(builds[0].number);
  else if (opts.logs) await saveLogs(builds[0].number);
  else if (opts.errors)
    await printErrors(builds[0].number, { all: !!opts.all, compare: !opts["no-compare"], excludeBranch: branch });
  else
    for (const b of builds) {
      process.stdout.write(b.number + "\n");
      if (process.stderr.isTTY) {
        console.error(`  ${b.state.padEnd(9)} ${b.commit?.slice(0, 10) ?? ""}  ${b.web_url}`);
      }
    }
} catch (e) {
  die((e as Error).message);
}

// --- annotation rendering --------------------------------------------------

type Annotation = { style: string; context: string; body_html: string };
type Job = {
  id: string;
  type: string;
  name: string;
  state: string;
  soft_failed?: boolean;
  web_url: string;
  exit_status?: number | null;
  signal_reason?: string | null;
  retried_in_job_id?: string | null;
  started_at?: string | null;
  parallel_group_index?: number | null;
  parallel_group_total?: number | null;
};

function isFailedJob(j: Job) {
  return j.type === "script" && ["failed", "broken", "timed_out"].includes(j.state) && !j.soft_failed;
}

// --- failed jobs that reported nothing -------------------------------------

// A job that reports its own failure leaves `reported-<job id>` in the meta-data of the build
// (markBuildkiteStepReported() in scripts/buildkite.ts), and .buildkite/hooks/pre-exit annotates a job that
// failed without it. The hook cannot run for a job whose agent went away or that no agent took. It runs for a
// job that ran out of time and leaves it alone, as it leaves a canceled job alone. Such a build is red and no
// annotation says why. This is the hook's rule from outside the job, for those jobs too.
type EveryAttempt = { jobs: Job[]; meta_data?: Record<string, string> | null };
/** A failed job that reported nothing, the attempts before it that their agent ended, and how many expired. */
type Unreported = { job: Job; how: string; earlier: Job[]; expiredBefore: number };

// Buildkite lists an attempt that it replaced only when it is asked for them.
function everyAttempt(build: number): Promise<EveryAttempt> {
  return bk("api", `/pipelines/bun/builds/${build}?include_retried_jobs=true`);
}

// How a job ended where its agent ended it and no command of the job did, in Buildkite's words. A job whose agent
// stopped answering has exit status -1 and no signal reason. Each other reason but `cancel` names what the agent
// did: `agent_stop` where it was told to stop, `process_run_error` where it could not start the command.
function endedByItsAgent(j: Job): string | undefined {
  const reason = j.signal_reason ?? "none";
  if (reason === "none") return j.exit_status === -1 ? "agent lost" : undefined;
  if (reason === "cancel") return undefined;
  return reason === "agent_stop" ? "agent stopped" : reason.replaceAll("_", " ");
}

/** How the latest attempt of a job ended, where the job is red and reported nothing. */
function endedUnreported(j: Job, reported: Set<string>): string | undefined {
  if (j.type !== "script" || j.retried_in_job_id || j.soft_failed) return undefined;
  if (j.state === "expired") return "expired";
  if (j.state === "timed_out") {
    if (j.exit_status === 0) return undefined;
    // The agent ended the command at the time limit. The runner sets the key where it is told to exit, and
    // annotates nothing there. A job in this state with another reason ended by itself.
    if (j.signal_reason === "cancel") return "timed out";
  } else if (j.state !== "failed") return undefined;
  // The key is set where a job ends in order. A job without it can have annotated failures before it stopped.
  return endedByItsAgent(j) ?? (reported.has(j.id) ? undefined : `exit ${j.exit_status} before its report ended`);
}

function jobsThatReportedNothing({ jobs, meta_data }: EveryAttempt) {
  const marker = "reported-";
  const reported = new Set(
    Object.keys(meta_data ?? {}).flatMap(key => (key.startsWith(marker) ? [key.slice(marker.length)] : [])),
  );
  const byId = new Map(jobs.map(j => [j.id, j]));
  const latest = (j: Job) => {
    // Buildkite makes no chain of attempts that comes back to one of them. A walk along one that did would not end.
    const seen = new Set<Job>();
    while (j.retried_in_job_id && !seen.has(j)) {
      seen.add(j);
      j = byId.get(j.retried_in_job_id) ?? j;
    }
    return j;
  };
  const unreported = jobs.flatMap((job): Unreported[] => {
    const how = endedUnreported(job, reported);
    return how ? [{ job, how, earlier: [], expiredBefore: 0 }] : [];
  });
  // An attempt that its agent ended and that was tried again. It belongs to the job above when that job is
  // listed. Else a retry has healed it, or the job failed later in a way that is reported.
  const retried: Job[] = [];
  for (const j of jobs) {
    if (j.type !== "script" || !j.retried_in_job_id) continue;
    const of = unreported.find(({ job }) => job === latest(j));
    if (of && j.state === "expired") of.expiredBefore++;
    if (!endedByItsAgent(j)) continue;
    if (of) of.earlier.push(j);
    else retried.push(j);
  }
  return { unreported, retried };
}

function nameOfJob(j: Job) {
  // As the test runner takes them: Buildkite counts the jobs of a step from 0.
  return j.parallel_group_total
    ? `${j.name} (--shard=${j.parallel_group_index} --max-shards=${j.parallel_group_total})`
    : j.name;
}

// A section of an annotation links the job that wrote it, as `builds/<n>#<job id>`.
function jobsLinkedIn(html: string) {
  return Array.from(html.matchAll(/#([0-9a-f]{8}-[0-9a-f-]{27})"/g), ([, id]) => id!);
}

/**
 * The annotation of .buildkite/hooks/pre-exit without the sections of `jobs`: each of them has an entry of its
 * own, which says more. What the hook said of a job beyond that it failed goes to `said`.
 */
function withoutSectionsOf(hook: Annotation, jobs: Set<string>, said: Map<string, string>): Annotation[] {
  const kept = hook.body_html.replace(
    /<details><summary>(.*?)<\/summary>(.*?)<\/details>\s*/gs,
    (section, summary, body) => {
      const job = jobsLinkedIn(summary)[0];
      if (!job || !jobs.has(job)) return section;
      const text = renderTermHTML(body).trim();
      if (text !== "see the job log for output") said.set(job, text);
      return "";
    },
  );
  return kept.trim() ? [{ ...hook, body_html: kept }] : [];
}

// Buildkite hands out 30 annotations unless it is asked for more, and 100 at the most. A job that stops in the
// middle can leave more than that behind it.
async function annotations(build: number): Promise<Annotation[]> {
  const all: Annotation[] = [];
  for (let page = 1; ; page++) {
    const some = await bk<Annotation[]>("api", `/pipelines/bun/builds/${build}/annotations?per_page=100&page=${page}`);
    all.push(...some);
    if (some.length < 100) return all;
  }
}

function renderTermHTML(html: string): string {
  const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " };
  return (
    html
      // <span class="term-fg31 term-fg1">..</span>  ->  \x1b[31;1m..\x1b[0m
      .replace(/<span class="([^"]+)">/g, (_, cls: string) => {
        if (!tty) return "";
        const codes = [...cls.matchAll(/term-fg(\d+)/g)].map(m => m[1]);
        return codes.length ? `\x1b[${codes.join(";")}m` : "";
      })
      .replace(/<\/span>/g, tty ? "\x1b[0m" : "")
      .replace(/<img class="emoji"[^>]*alt="([^"]+)"[^>]*>/g, "$1")
      .replace(/<\/?(?:a|code|pre|details|summary|p|br|strong|em|b|i)\b[^>]*>/g, "")
      .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e) => entities[e])
      .replace(/\r/g, "")
      .replace(/^[^\S\n]+$/gm, "")
      .replace(/\n{3,}/g, "\n\n")
  );
}

function renderAnnotation(a: Annotation, tag: string) {
  const color = a.style === "error" ? c.red : c.yellow;
  console.log(`\n${color}${c.bold}== ${a.context} ==${c.reset}${tag}`);
  // body_html is a sequence of <details><summary>…</summary><pre>…</pre></details>, one per platform.
  const sections = [...a.body_html.matchAll(/<details><summary>(.*?)<\/summary>(.*?)<\/details>/gs)];
  if (sections.length === 0) {
    console.log(renderTermHTML(a.body_html));
    return;
  }
  const seen = new Set<string>();
  for (const [, summary, body] of sections) {
    const header = renderTermHTML(summary).trim();
    const text = renderTermHTML(body).replace(/^\s*\n+|\n\s*$/g, "");
    const key = normalizeForDedup(text);
    if (!opts["no-dedup"] && seen.has(key)) {
      console.log(`${c.dim}   ${header}  (same as above)${c.reset}`);
    } else {
      seen.add(key);
      console.log(`${c.dim}-- ${header}${c.reset}`);
      console.log(text);
    }
  }
}

// The `context=flaky style=warning` annotation bundles every retried test into one block,
// unlike error annotations which are one-per-test. Split it back out so each flaky test
// renders the same way an error does (own `== path ==` heading, per-platform dedup).
function splitFlaky(a: Annotation): Annotation[] {
  const byTest = new Map<string, string>();
  for (const [block, summary] of a.body_html.matchAll(/<details><summary>(.*?)<\/summary>.*?<\/details>/gs)) {
    const test = summary.match(/<code>(.*?)<\/code>/)?.[1] ?? renderTermHTML(summary).split(" - ")[0].trim();
    byTest.set(test, (byTest.get(test) ?? "") + block);
  }
  return [...byTest].map(([context, body_html]) => ({ context, style: "flaky", body_html }));
}

function normalizeForDedup(s: string): string {
  return Bun.stripANSI(s)
    .replace(/[\d.]+m?s\b/g, "<t>")
    .replace(/([A-Z]:)?[\\/][\w\\/.:+-]*?[\\/](test[\\/])/g, "$2")
    .replace(/\\/g, "/")
    .replace(/\s+/g, " ");
}

async function printErrors(
  build: number,
  { all, compare, excludeBranch }: { all: boolean; compare: boolean; excludeBranch: string | null | undefined },
) {
  console.log(`${c.bold}build #${build}${c.reset}  https://buildkite.com/bun/bun/builds/${build}\n`);

  const [[anns, attempts], baseline] = await Promise.all([
    // The request for the jobs begins when the annotations are read. Two `bk` that start at the same moment lost
    // one of them in 3 of 5 trials where a name is looked up slowly, and the annotations must not be the one. The
    // requests of the comparison can start beside it all the same, so it has a second try.
    annotations(build).then(async anns => {
      const attempts = await everyAttempt(build)
        .catch(() => everyAttempt(build))
        .catch(() => null);
      return [anns, attempts] as const;
    }),
    compare ? mergedPRFailingContexts(excludeBranch) : Promise.resolve(null),
  ]);

  const { unreported, retried } = attempts ? jobsThatReportedNothing(attempts) : { unreported: [], retried: [] };
  // A job that no agent took never ran, and every such job of a step says the same.
  const expired = Map.groupBy(
    unreported.filter(({ how }) => how === "expired"),
    ({ job }) => job.name,
  );
  const ended = unreported.filter(({ how }) => how !== "expired");

  // "flaky-new": the same, of a file that test/flaky-tests.txt does not list.
  const isFlaky = (a: Annotation) => a.context === "flaky" || a.context === "flaky-new";
  const flaky = anns.filter(isFlaky).flatMap(splitFlaky);
  const saidByHook = new Map<string, string>();
  const listed = new Set(ended.map(({ job }) => job.id));
  const rest = anns
    .filter(a => !isFlaky(a))
    .flatMap(a => (a.context === "step-failed-outside-runner" ? withoutSectionsOf(a, listed, saidByHook) : [a]));
  const shown = rest.filter(a => all || a.style === "error");
  const errors = shown.filter(a => a.style === "error");

  const renderUnreported = () => {
    for (const { job, how, earlier } of ended) {
      console.log(`\n${c.red}${c.bold}== ${how}: ${nameOfJob(job)} ==${c.reset}`);
      console.log(`${c.dim}-- ${job.web_url}${c.reset}`);
      for (const attempt of earlier) console.log(`earlier attempt, ${endedByItsAgent(attempt)}: ${attempt.web_url}`);
      if (saidByHook.has(job.id)) console.log(saidByHook.get(job.id));
      // A runner that stops in the middle has annotated the files that failed before.
      const wrote = errors.filter(a => jobsLinkedIn(a.body_html).includes(job.id)).length;
      if (wrote) console.log(`this job wrote ${wrote} of the ${errors.length} error annotations above`);
    }
    for (const [name, jobs] of expired) {
      console.log(`\n${c.red}${c.bold}== expired: ${name} ==${c.reset}`);
      console.log(`${c.dim}-- ${jobs[0]!.job.web_url}${c.reset}`);
      const these = jobs.length === 1 ? "this job" : `these ${jobs.length} jobs`;
      // The tries that no agent took. An attempt between them that an agent took and ended stands below.
      const tries = jobs.map(({ expiredBefore }) => expiredBefore + 1).sort((a, b) => a - b);
      const [fewest, most] = [tries[0]!, tries.at(-1)!];
      const inTries = most === 1 ? "" : `, in ${fewest === most ? `${most} tries` : `${fewest} to ${most} tries each`}`;
      console.log(`no agent took ${these} before the time in the queue ran out${inTries}`);
      for (const attempt of jobs.flatMap(({ earlier }) => earlier))
        console.log(`earlier attempt, ${endedByItsAgent(attempt)}: ${attempt.web_url}`);
    }
    if (ended.some(({ job }) => job.started_at))
      console.log(`\n${c.dim}(bun run ci:logs ${build} saves the log of each failed job that ran)${c.reset}`);
    // An attempt that is named under its job above is not counted again.
    if (retried.length) {
      const ways = [...Map.groupBy(retried, endedByItsAgent)].map(([way, jobs]) => `${jobs.length} ${way}`);
      const count = `${retried.length} job attempt${retried.length === 1 ? "" : "s"}`;
      const toList = all ? "" : "; pass --all to list";
      console.log(`\n${c.dim}(${count} ended by the agent ran again: ${ways.join(", ")}${toList})${c.reset}`);
      if (!all) return;
      for (const attempt of retried) {
        const retry = attempts!.jobs.find(other => other.id === attempt.retried_in_job_id);
        const then = `[retry: ${retry ? (endedByItsAgent(retry) ?? retry.state) : "none"}]`;
        console.log(
          `${c.dim}  ${endedByItsAgent(attempt)}: ${nameOfJob(attempt)} ${then} ${attempt.web_url}${c.reset}`,
        );
      }
    }
  };
  const notes = () => {
    if (!attempts)
      console.log(
        `\n${c.dim}(could not read the jobs of the build: a job that reported nothing is not listed)${c.reset}`,
      );
  };

  if (shown.length === 0 && flaky.length === 0) {
    const other = rest.length;
    const none = `no error annotations${other ? ` (${other} warning/info; pass --all to show)` : ""}`;
    const silent = unreported.length;
    console.log(silent ? `${none}, and ${silent} failed job${silent === 1 ? "" : "s"} that reported nothing:` : none);
    renderUnreported();
    return notes();
  }

  const tag = (a: Annotation) =>
    a.style !== "error"
      ? ""
      : baseline == null
        ? ""
        : baseline.has(a.context)
          ? ` ${c.dim}[pre-existing]${c.reset}`
          : ` ${c.yellow}[new]${c.reset}`;

  // New-on-this-branch first.
  shown.sort((a, b) => Number(baseline?.has(a.context) ?? 0) - Number(baseline?.has(b.context) ?? 0));
  for (const a of shown) renderAnnotation(a, tag(a));
  renderUnreported();
  for (const a of flaky) renderAnnotation(a, ` ${c.yellow}[flaky]${c.reset}`);
  notes();

  if (baseline == null && compare) {
    console.log(`\n${c.dim}(could not fetch recently merged PRs for comparison)${c.reset}`);
  }
}

function ago(iso: string | null | undefined): string {
  if (!iso) return "-";
  const s = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}h${m}m` : m ? `${m}m` : `${s}s`;
}

async function fetchStatus(build: number) {
  type Full = { state: string; started_at: string | null; finished_at: string | null; web_url: string; jobs: Job[] };
  const [b, anns] = await Promise.all([
    bk<Full>("build", "view", String(build), "--json"),
    annotations(build).catch(() => [] as Annotation[]),
  ]);

  const out: string[] = [];
  const jobs = b.jobs.filter(j => j.type === "script");
  const counts: Record<string, number> = {};
  for (const j of jobs) counts[j.state] = (counts[j.state] ?? 0) + 1;
  const failed = jobs.filter(isFailedJob);

  const stateColor = b.state === "passed" ? "\x1b[32m" : b.state === "failed" ? c.red : c.yellow;
  out.push(`${c.bold}#${build}${c.reset} ${tty ? stateColor : ""}${b.state}${c.reset}  ${b.web_url}`);
  out.push(
    `${c.dim}started ${ago(b.started_at)} ago` +
      (b.finished_at ? `, finished ${ago(b.finished_at)} ago` : "") +
      c.reset,
  );

  const order = ["passed", "failed", "broken", "timed_out", "running", "scheduled", "waiting"];
  const parts = [...new Set([...order, ...Object.keys(counts)])].filter(s => counts[s]).map(s => `${counts[s]} ${s}`);
  out.push("", `${c.bold}jobs:${c.reset} ${parts.join(", ")}  ${c.dim}(${jobs.length} total)${c.reset}`);

  if (failed.length) {
    out.push("", `${c.red}${c.bold}failed jobs:${c.reset}`);
    for (const j of failed) out.push(`  ${j.name.padEnd(48)} ${c.dim}${j.web_url}${c.reset}`);
  }

  const err = anns.filter(a => a.style === "error");
  const other = anns.length - err.length;
  if (err.length) {
    out.push("", `${c.red}${c.bold}failing tests so far:${c.reset}`);
    for (const a of err) out.push(`  ${a.context}`);
  }
  if (other) out.push(`${c.dim}  (+${other} warning/flaky)${c.reset}`);

  if (!failed.length && !err.length && b.finished_at) {
    out.push("", `${c.dim}no failures${c.reset}`);
  }
  return { state: b.state, lines: out };
}

async function printStatus(build: number) {
  const { lines } = await fetchStatus(build);
  console.log(lines.join("\n"));
}

async function watchStatus(build: number) {
  const terminal = new Set(["passed", "failed", "canceled", "blocked", "skipped", "not_run"]);
  const isTTY = process.stdout.isTTY;
  const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  let prevLines = 0;
  for (;;) {
    const { state, lines } = await fetchStatus(build);
    if (isTTY && prevLines > 0) process.stdout.write(`\r\x1b[${prevLines}A\x1b[J`);
    process.stdout.write(lines.join("\n") + "\n");
    if (terminal.has(state)) process.exit(state === "passed" ? 0 : 1);
    if (!isTTY) {
      console.log();
      await Bun.sleep(10_000);
      continue;
    }
    prevLines = lines.length + 1;
    for (let i = 0; i < 100; i++) {
      const left = 10 - Math.floor(i / 10);
      process.stdout.write(
        `\r${c.dim}${frames[i % frames.length]} watching — next refresh in ${left}s (^C to stop)${c.reset}  `,
      );
      await Bun.sleep(100);
    }
    process.stdout.write(`\r${c.dim}${frames[0]} fetching…${c.reset}\x1b[K`);
  }
}

async function saveLogs(build: number) {
  const b = await bk<{ jobs: Job[] }>("build", "view", String(build), "--json");
  const failed = b.jobs.filter(isFailedJob);
  if (failed.length === 0) return console.log(`no failed jobs in build #${build}`);

  const dir = `tmp/ci-${build}`;
  await $`mkdir -p ${dir}`.quiet();
  console.log(`saving ${failed.length} log(s) to ${dir}/`);

  // Multiple failed jobs can share a display name (sharded test-bun lanes);
  // suffix duplicates with the job-id tail so later shards don't overwrite
  // earlier ones.
  const seen = new Map<string, number>();
  await Promise.all(
    failed.map(async j => {
      let name = j.name.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "");
      const n = (seen.get(name) ?? 0) + 1;
      seen.set(name, n);
      if (n > 1) name += `-${j.id.slice(-8)}`;
      const path = `${dir}/${name}.log`;
      const { exitCode, stdout, stderr } = await $`bk job log ${j.id} -b ${String(build)}`.quiet().nothrow();
      if (exitCode !== 0) return console.error(`  ${j.name}: ${stderr.toString().trim()}`);
      // Strip BuildKite APC timestamp markers first; an unterminated \x1b_ makes Bun.stripANSI eat to EOF.
      const text = stdout
        .toString()
        // oxlint-disable-next-line no-control-regex -- BuildKite APC timestamp marker is ESC_…BEL
        .replace(/\u001b_(?:bk;t=\d+\u0007)?/g, "")
        .replace(/\r/g, "");
      await Bun.write(path, Bun.stripANSI(text));
      console.log(`  ${path}`);
    }),
  );
}

async function mergedPRFailingContexts(excludeBranch: string | null | undefined): Promise<Set<string> | null> {
  // main builds don't run tests (build-only), so compare against the last few
  // merged PRs' final builds — anything still failing there is pre-existing.
  let merged: Array<{ headRefName: string }>;
  try {
    merged = await $`gh pr list --repo oven-sh/bun --state merged --limit 5 --json headRefName`.json();
  } catch {
    return null;
  }
  const branches = merged.map(p => p.headRefName).filter(b => b && b !== excludeBranch);
  if (branches.length === 0) return null;
  const builds = await Promise.all(
    branches.map(b =>
      bk("build", "list", "--branch", b, "--state", "finished", "--limit", "1", "--json").then(
        (r: Build[]) => r[0]?.number,
        () => undefined,
      ),
    ),
  );
  const results = await Promise.all(
    builds.filter((n): n is number => n != null).map(n => annotations(n).catch(() => [] as Annotation[])),
  );
  return new Set(
    results
      .flat()
      .filter(a => a.style === "error")
      .map(a => a.context),
  );
}

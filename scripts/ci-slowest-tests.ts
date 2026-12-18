#!/usr/bin/env bun
// Find the slowest test files in a CI build.
//
// Downloads every test-bun job log from a BuildKite build, parses per-file
// wall-clock from the `_bk;t=<ms>` timestamps that prefix each
// `[N/TOTAL] <file>` header, aggregates as MAX across all platforms, and
// prints the top N.
//
// If a log is still missing after the retries, the script prints no table and
// exits 1. Run the command of its `note:` line: it has the build number, so it
// downloads only the logs that are missing.
//
// Usage:
//   bun scripts/ci-slowest-tests.ts                 # auto-pick a recent merged-PR build, top 500
//   bun scripts/ci-slowest-tests.ts 47324           # specific build
//   bun scripts/ci-slowest-tests.ts 47324 100       # top 100
//   bun scripts/ci-slowest-tests.ts --json          # JSON output
//
// Requires BUILDKITE_TOKEN (or BUILDKITE_API_TOKEN) and `bk` + `gh` CLIs.

import { $, spawn } from "bun";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { isPhaseGroupHeader } from "./ci-log-phase.mjs";

// Per-file cost is the gap between the APC timestamps Buildkite injects into
// consecutive `[N/M] <path>` headers (ESC `_bk;t=<ms>` BEL). See
// scripts/ci-log-phase.mjs for the header shapes runner.node.ts emits and why
// each one has to close the open span.
export function parseLog(text: string): Map<string, number> {
  const out = new Map<string, number>();
  let curName: string | null = null;
  let curStart = 0;
  let concurrent = false;
  let lastTs = 0;
  const close = (ts: number) => {
    if (!curName) return;
    const span = ts - curStart;
    // Concurrent-phase gaps are inter-dispatch deltas, not per-file wall
    // clock; clamp so the last-dispatched file on a shard does not absorb the
    // N-wide tail drain or a sibling's 5-15 s retry backoff.
    out.set(curName, (out.get(curName) ?? 0) + (concurrent ? Math.min(span, 500) : span));
    curName = null;
  };
  for (const line of text.split("\n")) {
    const apc = /_bk;t=(\d+)\x07(.*)/.exec(line);
    if (!apc) continue;
    const ts = (lastTs = parseInt(apc[1], 10));
    const body = apc[2].replace(/\x1b\[[0-9;]*m/g, "").replace(/\r+$/, "");
    const hdr = /^(--- )?\[\d+\/\d+\] (.+)$/.exec(body);
    if (hdr) {
      close(ts);
      const title = hdr[2]
        .replace(/ \[attempt #\d+\]$/, "")
        .replace(/\\/g, "/")
        .trim();
      // Parallel-bucket summaries carry the authoritative wall clock inline.
      const timed = !hdr[1] && /^(.+\.(?:[cm]?[jt]sx?|json)) \((\d+(?:\.\d+)?)s\)$/.exec(title);
      if (timed) {
        out.set(timed[1], (out.get(timed[1]) ?? 0) + Math.round(parseFloat(timed[2]) * 1000));
        concurrent = false;
        continue;
      }
      // Retry/error labels (`<path> - code 1`) are not file paths; treat them
      // as a delimiter so the preceding span closes without the retry backoff
      // landing on either attempt.
      const isPath = /\.(?:[cm]?[jt]sx?|json)$/.test(title);
      curName = isPath ? title : null;
      curStart = ts;
      concurrent = !hdr[1];
      continue;
    }
    if (isPhaseGroupHeader(body)) {
      close(ts);
      concurrent = false;
    }
  }
  // A truncated log (job killed / timed out mid-run) has no `--- End`; charge
  // the open span to the last timestamp seen so the culprit is not dropped.
  close(lastTs);
  return out;
}

// Buildkite's 429 has no Retry-After. Its body has `reset`: the seconds until
// the limit that was exceeded resets (https://buildkite.com/docs/apis/rest-api/rate-limits).
function secondsUntilReset(body: string): number | undefined {
  try {
    const { reset } = JSON.parse(body);
    if (typeof reset === "number" && reset >= 0) return reset;
  } catch {
    // Not Buildkite's JSON: the caller backs off.
  }
}

// The log of `job`: from `cacheDir`, or from Buildkite and then into `cacheDir`.
//
// Do NOT use `bk job log`: it hangs indefinitely on some Windows/alpine jobs.
// Fetching raw_log_url directly with the token works for all of them.
//
// A build has up to 190 logs and Buildkite allows 200 requests per minute, so
// a 429 is routine. A 429, a 5xx and a dropped connection get the same request
// again: 4 requests at most, and no wait that ends after `deadline` (ms since
// the epoch).
export async function fetchLog(
  job: { id: string; raw_log_url: string },
  cacheDir: string,
  token: string,
  deadline: number,
): Promise<string> {
  const path = join(cacheDir, `${job.id}.log`);
  if (existsSync(path)) return readFileSync(path, "utf8");
  let log: string;
  for (let attempt = 1; ; attempt++) {
    let failure: unknown;
    let reset: number | undefined;
    try {
      const res = await fetch(job.raw_log_url, { headers: { Authorization: `Bearer ${token}` } });
      const body = await res.text();
      if (res.ok) {
        log = body;
        break;
      }
      failure = new Error(`${res.status} ${job.raw_log_url}`);
      if (res.status === 429) reset = secondsUntilReset(body);
      else if (res.status < 500) throw failure;
    } catch (error) {
      // A connection that drops rejects fetch() or, inside the body, text().
      // Every other error is final, the status above included.
      if ((error as { code?: unknown }).code !== "ECONNRESET") throw error;
      failure = error;
    }
    // `reset` counts whole seconds, so one more. Without it: 1 s, 2 s, 4 s.
    const waitSeconds = reset === undefined ? 2 ** (attempt - 1) : reset + 1;
    if (attempt === 4) throw failure;
    if (Date.now() + waitSeconds * 1000 > deadline) {
      console.error(`  no time left to wait ${waitSeconds}s for ${job.id}`);
      throw failure;
    }
    console.error(`  waiting ${waitSeconds}s to ask again for ${job.id}: ${(failure as Error).message}`);
    await Bun.sleep(waitSeconds * 1000);
  }
  // The cache only saves a later run the download, so a failed write is not a failed log. A later
  // run takes a file with this name for the whole log, so the file gets the name last.
  const partial = `${path}.${process.pid}.partial`;
  try {
    writeFileSync(partial, log);
    renameSync(partial, path);
  } catch (error) {
    console.error(`  failed to cache ${path}: ${(error as Error).message}`);
    try {
      rmSync(partial, { force: true });
    } catch {
      // No run reads a partial file, so one that stays does no harm.
    }
  }
  return log;
}

if (import.meta.main) {
  // No wait for Buildkite ends later than this, so a run under a rate limit
  // ends inside the 3 minutes that SKILL.md tells a caller to allow. A request
  // has no time limit of its own.
  const deadline = Date.now() + 150_000;
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const positional = args.filter(a => !a.startsWith("-"));
  let BUILD = positional[0];
  const TOP_N = parseInt(positional[1] || "500", 10);

  const TOKEN = process.env.BUILDKITE_TOKEN || process.env.BUILDKITE_API_TOKEN;
  if (!TOKEN) {
    console.error("error: BUILDKITE_TOKEN not set");
    process.exit(1);
  }

  // Auto-pick a build: most-recent merged PR whose branch has a finished build.
  // Merged-PR builds usually report state=failed (flaky tests) — that's fine,
  // we only need the timing data.
  if (!BUILD) {
    console.error("no build given, finding a recent merged-PR build...");
    const prs = await $`gh pr list --state merged --limit 10 --json number,headRefName`.json();
    for (const pr of prs) {
      const builds = await $`bk build list --branch ${pr.headRefName}`
        .quiet()
        .json()
        .catch(() => []);
      const done = builds.find((b: any) => b.finished_at && b.state !== "canceled" && b.state !== "running");
      if (done) {
        BUILD = String(done.number);
        console.error(`  using build #${BUILD} (PR #${pr.number}, ${pr.headRefName}, state=${done.state})`);
        break;
      }
    }
    if (!BUILD) {
      console.error("error: no finished build found among the last 10 merged PRs");
      process.exit(1);
    }
  }

  const CACHE = join(tmpdir(), `bun-ci-logs-${BUILD}`);
  mkdirSync(CACHE, { recursive: true });

  type Job = { id: string; name: string; raw_log_url: string; retried?: boolean };

  const buildJson = JSON.parse(
    await new Response(spawn({ cmd: ["bk", "build", "view", BUILD], stdout: "pipe" }).stdout).text(),
  );
  const jobs: Job[] = buildJson.jobs.filter(
    (j: any) => j.name && j.raw_log_url && j.name.includes("test-bun") && !j.retried,
  );
  console.error(
    `build #${BUILD}: ${jobs.length} test-bun jobs across ${new Set(jobs.map(j => j.name)).size} platforms`,
  );

  const platOf = (name: string) =>
    name
      .replace(/ - test-bun$/, "")
      .replace(/^:([a-z]+):/, "$1")
      .trim();

  type Agg = { maxMs: number; maxPlat: string; perPlat: Map<string, number> };
  const agg = new Map<string, Agg>();

  let done = 0;
  const missing: typeof jobs = [];
  const queue = [...jobs];
  async function worker() {
    for (;;) {
      const job = queue.shift();
      if (!job) return;
      try {
        const log = await fetchLog(job, CACHE, TOKEN!, deadline);
        const plat = platOf(job.name);
        for (const [file, ms] of parseLog(log)) {
          let a = agg.get(file);
          if (!a) agg.set(file, (a = { maxMs: 0, maxPlat: "", perPlat: new Map() }));
          const total = (a.perPlat.get(plat) ?? 0) + ms;
          a.perPlat.set(plat, total);
          if (total > a.maxMs) {
            a.maxMs = total;
            a.maxPlat = plat;
          }
        }
      } catch (e) {
        console.error(`  failed ${job.id}: ${(e as Error).message}`);
        missing.push(job);
        continue;
      }
      done++;
      if (done % 20 === 0 || done === jobs.length) console.error(`  ${done}/${jobs.length} logs`);
    }
  }
  await Promise.all(Array.from({ length: 16 }, worker));

  // The table is a MAX across platforms. Without the log of a job it is wrong, and nothing in it says so.
  if (missing.length) {
    const platforms = [...new Set(missing.map(job => platOf(job.name)))].sort().join(", ");
    const rerun = ["bun run ci:slowest", BUILD, ...positional.slice(1), ...(json ? ["--json"] : [])].join(" ");
    console.error(
      `error: no table for build #${BUILD}: ${missing.length} of ${jobs.length} job logs missing (${platforms})\n` +
        `note: the \`failed\` lines above say why. To download only the missing logs, run \`${rerun}\` again`,
    );
    process.exit(1);
  }

  // `package.json` / `test/package.json` are setup steps, not tests.
  const isTest = (f: string) => /\.(m|c)?(j|t)sx?$/.test(f);

  const sorted = [...agg.entries()]
    .filter(([file]) => isTest(file))
    .map(([file, a]) => ({ file, maxMs: a.maxMs, maxPlat: a.maxPlat }))
    .sort((a, b) => b.maxMs - a.maxMs)
    .slice(0, TOP_N);

  console.error(`${agg.size} unique entries, ${sorted.length} test files after filtering`);
  console.error(`logs cached at ${CACHE}`);

  if (json) {
    console.log(JSON.stringify({ build: BUILD, count: agg.size, top: sorted }, null, 2));
  } else {
    console.log(`rank\tseconds\tfile\tslowest_platform`);
    sorted.forEach((t, i) => console.log(`${i + 1}\t${(t.maxMs / 1000).toFixed(2)}\t${t.file}\t${t.maxPlat}`));
  }
  process.exit(0);
}

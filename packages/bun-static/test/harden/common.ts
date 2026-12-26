// What the entry points in this directory share. Each is run as "bun test/harden/<name>.ts <seed> <seconds>", and exits with
// 0 if it has found nothing, 1 for a finding, and 2 if it could not check. JOBS limits the processes, and FIRST=1 ends it at the first finding.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { basename, join } from "node:path";

export const seed = Number(process.argv[2] ?? 1);
export const seconds = Number(process.argv[3] ?? 180);
export const jobs = Number(process.env.JOBS ?? availableParallelism());
export const cli = join(import.meta.dir, "../../cli.ts");
/** In seconds. */
export const left = () => seconds - performance.now() / 1000;

const name = basename(Bun.main, ".ts");
const root = mkdtempSync(join(tmpdir(), `harden-${name}-${seed}-`));
const running = new Set<Bun.Subprocess>();
const counts = new Map<string, number>();
const findings = new Set<string>();
const obstacles = new Set<string>();

/** A new directory, which is removed at the end unless KEEP=1. */
export function directory(prefix = "case") {
  mkdirSync(join(root, "work"), { recursive: true });
  return mkdtempSync(join(root, "work", prefix + "-"));
}

/** Integers below a limit. */
export function randomFor(seed: number) {
  let state = Math.imul(seed + 1, 0x9e3779b1);
  return (limit: number) => {
    let x = (state = (state + 0x6d2b79f5) | 0);
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) % limit;
  };
}

export interface Options {
  cwd: string;
  env?: Record<string, string | undefined>;
  /** In seconds. */
  timeout?: number;
}
export interface Outcome {
  /** The exit code or the signal. "timeout" is a hang, while "cut" only says that the time of the whole run is up. */
  status: number | NodeJS.Signals | "timeout" | "cut";
  stdout: string;
  stderr: string;
}

function kill(child: Bun.Subprocess) {
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {}
}

export async function run(cmd: string[], { cwd, env, timeout = Infinity }: Options): Promise<Outcome> {
  if (left() <= 0) return { status: "cut", stdout: "", stderr: "" };
  env = { ...process.env, BUN_ENABLE_CRASH_REPORTING: "0", NO_COLOR: "1", ...env };
  const child = Bun.spawn({ cmd, cwd, env, stdin: "ignore", stderr: "pipe", detached: true });
  const reason = timeout < left() ? "timeout" : "cut";
  let isLate = false;
  const timer = setTimeout(() => ((isLate = true), kill(child)), Math.max(1000 * Math.min(timeout, left()), 1));
  running.add(child);
  const [stdout, stderr] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
  clearTimeout(timer);
  running.delete(child);
  return { status: isLate ? reason : (child.signalCode ?? child.exitCode!), stdout, stderr };
}

/** Takes the arguments of cli.ts. */
export const build = (args: string[], options: Options) => run([process.execPath, cli, ...args], options);

/** Calls it with 0, 1 and so on, on all processors, until no more than so many seconds are left. */
export async function inParallel(work: (n: number) => Promise<unknown>, reserve = 0, width = jobs) {
  let next = 0;
  const worker = async () => {
    while (left() > reserve) await work(next++);
  };
  await Promise.all(Array.from({ length: width }, worker));
}

/** For the last line. "cases" is what has run, and "reached" what has also got to the feature under test. */
export const count = (what: string, n = 1) => void counts.set(what, (counts.get(what) ?? 0) + n);

/** Only the first with each cause is kept. The files reproduce it. */
export function finding(cause: string, details = "", files: Record<string, string> = {}) {
  count("failures");
  if (findings.has(cause)) return;
  const folder = join(root, "finding-" + findings.add(cause).size);
  mkdirSync(folder);
  for (const [file, text] of Object.entries({ ...files, "details.txt": cause + "\n" + details }))
    writeFileSync(join(folder, file), text);
  console.log(`FINDING after ${Math.round(seconds - left())} s: ${cause}\n  in ${folder}`);
  if (details) console.log(details.slice(0, 1500).trimEnd().replace(/^/gm, "  "));
  if (process.env.FIRST) finish();
}

/** Something has kept a part of the checks from running. The others go on. */
export function cannotCheck(why: string) {
  if (!obstacles.has(why)) console.log("CANNOT CHECK: " + why);
  obstacles.add(why);
}

/** Each of these counts has to be above 0, as "cases" and "reached" have. */
export function finish(...required: string[]): never {
  running.forEach(kill);
  for (const what of findings.size ? [] : ["cases", "reached", ...required])
    if (!counts.get(what)) cannotCheck(`nothing was counted as "${what}"`);
  const totals = Array.from(counts, ([what, n]) => `${n} ${what}`);
  console.log(`${name} ${seed}: ${[`${findings.size} findings`, ...totals].join(", ")}`);
  try {
    if (!process.env.KEEP) rmSync(findings.size ? join(root, "work") : root, { recursive: true, force: true });
  } catch {
    // What has just been killed may still have written there.
  }
  process.exit(findings.size ? 1 : obstacles.size ? 2 : 0);
}

// A fault of the fuzzer is no finding.
for (const event of ["uncaughtException", "unhandledRejection", "SIGINT", "SIGTERM"])
  process.on(event, error => (cannotCheck(error?.stack ?? String(error)), finish()));

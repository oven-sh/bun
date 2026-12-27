// Building a program in each mode, running it, and naming what went wrong.

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join } from "node:path";

const PARTS = ["--without", "inference"];
export const MODES: Record<string, string[]> = {
  default: [],
  inferred: ["--without", "parts"],
  open: ["--without", "closed"],
  dynamic: ["--without", "closed,layouts"],
  parts: PARTS,
  profiled: PARTS,
  sealed: [...PARTS, "--sealed"],
  records: [...PARTS, "--sealed", "--with", "records"],
  tours: [...PARTS, "--with", "tours"],
};
export const modes = process.env.MODES?.split(",") ?? Object.keys(MODES);
export const canStress = !!process.env.BUN_STATIC_TARGET;
export const directory = mkdtempSync(join(tmpdir(), "bun-static-memory-"));

export function randomOf(seed: number) {
  let state = Bun.hash.xxHash32(`${seed}`);
  return (n: number) => ((state = (Math.imul(state, 1664525) + 1013904223) | 0) >>> 10) % n;
}
export const linesOf = (name: string) => readFileSync(join(import.meta.dir, name), "utf8").split("\n");
/** Without the lines whose first character is not allowed. */
export function sectionsOf(name: string, allowed: Record<string, boolean>) {
  const sections: Record<string, string[]> = {};
  let section: string[] = [];
  for (const line of linesOf(name))
    if (/^\[\w+\]$/.test(line)) sections[line.slice(1, -1)] = section = [];
    else if (line && line[0] !== "#" && (allowed[line[0]] ?? true)) section.push(line.replace(/^[!~%] /, ""));
  return sections;
}

export async function run(cmd: string[], cwd: string, env = {}, timeout = 60e3) {
  const proc = Bun.spawn({
    cmd,
    cwd,
    env: { ...process.env, BUN_ENABLE_CRASH_REPORTING: "0", BUN_STATIC_STRESS: "", ...env },
    stdout: Bun.file(join(cwd, "stdout")),
    stderr: Bun.file(join(cwd, "stderr")),
    timeout,
    killSignal: "SIGKILL",
  });
  const code = await proc.exited;
  const take = (file: Bun.BunFile) =>
    file
      .slice(0, 1 << 24)
      .text()
      .finally(() => file.delete())
      .catch(() => "");
  const [stdout, stderr] = await Promise.all(["stdout", "stderr"].map(name => take(Bun.file(join(cwd, name)))));
  const { cpuTime, maxRSS } = proc.resourceUsage()!;
  return {
    stdout,
    stderr,
    code,
    timedOut: proc.signalCode === "SIGKILL",
    seconds: Number(cpuTime.total) / 1e6,
    maxRSS,
  };
}
export type Result = Awaited<ReturnType<typeof run>>;

/** "training" are the arguments of the run that a profile is from. */
export async function build(
  file: string,
  exe: string,
  mode: string,
  checks: boolean,
  training: string[] = [],
  env = {},
) {
  const cli = [process.execPath, join(import.meta.dir, "../../../cli.ts"), file, "-o", exe, ...MODES[mode]];
  const compile = (...flags: string[]) =>
    run([...cli, ...flags, ...(checks ? ["--check"] : [])], dirname(exe), { BUN_STATIC_VERIFY: "1", ...env }, 400e3);
  if (mode !== "profiled" && !MODES[mode].includes("--sealed")) return compile();
  const profile = exe + ".profile";
  for (const stale of [profile, profile + ".patterns"]) rmSync(stale, { force: true });
  const recording = await compile("--record", profile);
  if (recording.code) return recording;
  await run([exe, ...training], dirname(exe), {}, 30e3);
  return compile(...(existsSync(profile) ? ["--profile", profile] : []));
}
export const kindOf = ({ stdout }: Result) =>
  stdout.includes("compiled in parts") ? "parts" : /^some objects are dynamic/m.test(stdout) ? "open" : "closed";

/** The same for the same cause, or undefined if the run has not crashed. */
export function crashOf({ stderr, code, timedOut }: Result) {
  const what = /^fatal: .*|AddressSanitizer: [\w-]+|runtime error: .*|ASSERTION FAILED.*|^panic.*/m.exec(stderr)?.[0];
  if (!what && (code <= 128 || timedOut)) return;
  const frames = [...stderr.matchAll(/^ +#\d+ \w+ in .*?(\w+)[(<]/gm)]
    .map(match => match[1])
    .filter(name => !/^(die|report_misuse|check_alive|operator)$/.test(name));
  return [what?.replace(/0x\w+/g, "") ?? "signal " + (code - 128), ...frames.slice(0, 3)].join(" < ");
}

export function inParallel<T>(items: Iterable<T>, action: (item: T, cwd: string) => Promise<unknown>) {
  const pending = Iterator.from(items);
  const end = Date.now() + 60e3 * Number(process.env.MINUTES ?? Infinity);
  return Promise.all(
    Array.from({ length: Number(process.env.JOBS ?? availableParallelism()) }, async () => {
      for (let step; Date.now() < end && !(step = pending.next()).done;) {
        const cwd = mkdtempSync(join(directory, "job-"));
        await action(step.value, cwd);
        rmSync(cwd, { recursive: true, force: true });
      }
    }),
  );
}

const totals: Record<string, number> = {};
export const count = (what: string, by = 1) => void (totals[what] = (totals[what] ?? 0) + by);
export function finish() {
  console.log(JSON.stringify(totals));
  if (totals.findings) process.exit(1);
  rmSync(directory, { recursive: true });
}

// TEMPORARY. It measures what a macOS agent does with an executable that it has not started before, and it is removed
// before this branch merges. It runs under Node.js, as scripts/runner.node.ts does, and imports nothing but Node.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, copyFileSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

interface Ran {
  /** Until the call that starts the process returned. */
  spawnMs: number;
  /** Until the process was gone and its output read. */
  ms: number;
  code: number | null;
  signal: string | null;
  out: string;
}

type CpuTimes = Map<string, { seconds: number; name: string }>;

const now = () => performance.now();
const round = (ms: number) => `${Math.round(ms)} ms`;
const megabytes = (path: string) => `${(statSync(path).size / 2 ** 20).toFixed(1)} MiB`;

function start(command: string, args: string[], options: { cwd?: string; timeout?: number } = {}): Promise<Ran> {
  const began = now();
  return new Promise(resolve => {
    let out = "";
    let spawnMs = 0;
    const done = (code: number | null, signal: string | null, more = "") =>
      resolve({ spawnMs, ms: now() - began, code, signal, out: (out + more).trim() });
    try {
      const child = spawn(command, args, {
        cwd: options.cwd,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          TMPDIR: process.env.TMPDIR,
          BUN_DEBUG_QUIET_LOGS: "1",
          NO_COLOR: "1",
        },
      });
      spawnMs = now() - began;
      const timer = setTimeout(() => child.kill("SIGKILL"), options.timeout ?? 30_000);
      child.stdout.on("data", chunk => (out += chunk));
      child.stderr.on("data", chunk => (out += chunk));
      child.on("error", error => {
        clearTimeout(timer);
        done(null, null, String(error));
      });
      child.on("close", (code, signal) => {
        clearTimeout(timer);
        done(code, signal);
      });
    } catch (error) {
      spawnMs = now() - began;
      done(null, null, String(error));
    }
  });
}

const ended = ({ code, signal }: Ran) => (code === 0 ? "" : ` [exit ${code ?? signal}]`);
const firstLine = (text: string) => (text.split("\n")[0] ?? "").slice(0, 200);
const oneLine = (text: string) => text.replace(/\s*\n\s*/g, " | ");

/** The CPU time of every process, by pid. */
async function cpuTimes(): Promise<CpuTimes> {
  const { out } = await start("/bin/ps", ["-Ao", "pid=,time=,comm="], { timeout: 10_000 });
  const times: CpuTimes = new Map();
  for (const line of out.split("\n")) {
    const [, pid, time, name] = /^\s*(\d+)\s+([\d:.]+)\s+(.*)$/.exec(line) ?? [];
    if (pid === undefined || time === undefined || name === undefined) continue;
    const seconds = time.split(":").reduce((total, part) => total * 60 + Number(part), 0);
    times.set(pid, { seconds, name });
  }
  return times;
}

function cpuSpent(before: CpuTimes, after: CpuTimes): string {
  const spent: [number, string][] = [];
  for (const [pid, { seconds, name }] of after) {
    const delta = seconds - (before.get(pid)?.seconds ?? 0);
    if (delta >= 0.02) spent.push([delta, name.split("/").at(-1) ?? name]);
  }
  spent.sort(([one], [other]) => other - one);
  const most = spent.slice(0, 8).map(([delta, name]) => `${name} ${delta.toFixed(2)} s`);
  return most.join(", ") || "no process used 0.02 s";
}

const logPredicate = [
  ...["syspolicyd", "XprotectService", "amfid", "trustd", "taskgated", "taskgated-helper"].map(
    service => `process == "${service}"`,
  ),
  `sender == "AppleSystemPolicy"`,
  `sender == "AppleMobileFileIntegrity"`,
].join(" OR ");

async function systemLog(seconds: number, most: number): Promise<string[]> {
  const { out, ms } = await start(
    "/usr/bin/log",
    ["show", "--last", `${Math.ceil(seconds) + 2}s`, "--style", "compact", "--info", "--predicate", logPredicate],
    { timeout: 120_000 },
  );
  const all = out.split("\n").filter(line => line.trim() && !/^Timestamp\s+Ty/.test(line));
  // The lines of the assessment itself, without those of its connections.
  const lines = all.filter(
    line =>
      /syspolicy|xprotect|AppleSystemPolicy|AppleMobileFileIntegrity|amfid/i.test(line) &&
      !/CFNetwork|cfnetwork|com\.apple\.network|com\.apple\.xpc|CoreAnalytics|SecKeyVerifySignature/.test(line),
  );
  const kept = lines.length > most ? [...lines.slice(0, most - 15), "...", ...lines.slice(-15)] : lines;
  return [
    `log show took ${round(ms)} and printed ${all.length} lines, ${lines.length} of the assessment`,
    ...kept.map(line => line.slice(0, 260)),
  ];
}

/**
 * `bun` is the Bun that builds the executables. `other` is a second Bun of the same revision and another size, if the
 * step has one.
 */
export async function probeFirstStart(bun: string, other?: string): Promise<string> {
  const said: string[] = [];
  const say = (line: string) => void said.push(line);
  const folder = mkdtempSync(join(tmpdir(), "first-start-"));
  try {
    const ask = async (command: string, args: string[]) => firstLine((await start(command, args)).out);
    say(
      `macOS ${await ask("/usr/bin/sw_vers", ["-productVersion"])}, ${await ask("/usr/sbin/sysctl", ["-n", "hw.model"])}, ` +
        `${(Number(await ask("/usr/sbin/sysctl", ["-n", "hw.memsize"])) / 2 ** 30).toFixed(0)} GB, ` +
        `${await ask("/usr/sbin/sysctl", ["-n", "hw.ncpu"])} processors, up ${await ask("/usr/bin/uptime", [])}`,
    );
    say(`csrutil status: ${oneLine((await start("/usr/bin/csrutil", ["status"])).out)}`);
    say(`spctl --status: ${await ask("/usr/sbin/spctl", ["--status"])}`);
    say(`DevToolsSecurity -status: ${await ask("/usr/sbin/DevToolsSecurity", ["-status"])}`);
    say(`folder: ${folder}`);
    {
      const idle = await cpuTimes();
      await new Promise(resolve => setTimeout(resolve, 3000));
      say(`CPU time in 3.0 s in which the probe starts nothing: ${cpuSpent(idle, await cpuTimes())}`);
    }

    const twice = async (what: string, file: string, args: string[] = []) => {
      const first = await start(file, args, { cwd: folder });
      const second = await start(file, args, { cwd: folder });
      say(
        `${what}: first start ${round(first.ms)} (the call that starts it returned after ${round(first.spawnMs)})` +
          `${ended(first)}, second start ${round(second.ms)}${ended(second)}`,
      );
      return first;
    };

    // A script.
    const script = join(folder, "script.sh");
    writeFileSync(script, "#!/bin/sh\nexit 0\n");
    chmodSync(script, 0o755);
    await twice("a new shell script", script);

    // A small executable, where a compiler is installed.
    writeFileSync(join(folder, "small.c"), "int main(void) { return 0; }\n");
    for (const compiler of ["clang-23", "cc"]) {
      const built = await start(compiler, ["-o", "small", "small.c"], { cwd: folder, timeout: 60_000 });
      if (built.code !== 0) {
        say(`${compiler}: ${firstLine(built.out) || `exit ${built.code ?? built.signal}`}`);
        continue;
      }
      const small = join(folder, "small");
      await twice(`a new executable of ${statSync(small).size} bytes (${compiler})`, small);
      break;
    }

    // The Bun of this step, as it was unpacked, then the same bytes in a new file.
    await twice(`${bun} (${megabytes(bun)})`, bun, ["--revision"]);
    const copy = join(folder, "copy-of-bun");
    copyFileSync(bun, copy);
    await twice(`a copy of it`, copy, ["--revision"]);

    const build = async (by: string, name: string, source: string) => {
      writeFileSync(join(folder, `${name}.ts`), source);
      const built = await start(by, ["build", "--compile", `./${name}.ts`, "--outfile", name], {
        cwd: folder,
        timeout: 120_000,
      });
      if (built.code !== 0) say(`the build of ${name} failed: ${built.out.slice(0, 400)}`);
      return { path: join(folder, name), ms: built.ms };
    };

    // What `bun build --compile` writes.
    const one = await build(bun, "one", `console.log("one");\n`);
    const before = await cpuTimes();
    const began = now();
    const first = await twice(`bun build --compile (${megabytes(one.path)}, built in ${round(one.ms)})`, one.path);
    const seconds = (now() - began) / 1000;
    say(`  CPU time in those ${seconds.toFixed(1)} s: ${cpuSpent(before, await cpuTimes())}`);
    for (const line of await systemLog(seconds, first.ms > 500 ? 90 : 25)) say(`  | ${line}`);

    // The same from the other Bun of this step, which has another size.
    if (other && other !== bun) {
      const two = await build(other, "two", `console.log("two");\n`);
      await twice(`bun build --compile by ${other} (${megabytes(two.path)}, built in ${round(two.ms)})`, two.path);
    }

    // Twice the size.
    writeFileSync(join(folder, "big.bin"), randomBytes(128 * 2 ** 20));
    const big = await build(
      bun,
      "big",
      `import big from "./big.bin" with { type: "file" };\nconsole.log(typeof big);\n`,
    );
    await twice(`with 128 MiB embedded (${megabytes(big.path)}, built in ${round(big.ms)})`, big.path);

    // Three at once: started directly, then each by a shell, so that the call that starts the shell does not wait for
    // the executable.
    const ways: [string, (path: string) => [string, string[]]][] = [
      ["directly", path => [path, []]],
      ["each by /bin/sh", path => ["/bin/sh", ["-c", 'exec "$@"', "--", path]]],
    ];
    for (const [how, wrap] of ways) {
      const paths: string[] = [];
      for (const name of ["a", "b", "c"]) {
        paths.push((await build(bun, `${how[0]}${name}`, `console.log(${JSON.stringify(how + name)});\n`)).path);
      }
      const cpuBefore = await cpuTimes();
      const at = now();
      const runs = await Promise.all(
        paths.map(async path => {
          const ran = await start(...wrap(path), { cwd: folder });
          return { ran, endedAt: now() - at };
        }),
      );
      const total = now() - at;
      say(
        `3 new executables at once, ${how}: all gone after ${round(total)}; ` +
          runs
            .map(({ ran, endedAt }) => `gone at ${round(endedAt)} (started in ${round(ran.spawnMs)})${ended(ran)}`)
            .join(", "),
      );
      say(`  CPU time in those ${(total / 1000).toFixed(1)} s: ${cpuSpent(cpuBefore, await cpuTimes())}`);
    }

    const listed = await start("/bin/ls", ["-l", "/var/db/SystemPolicyConfiguration"], { timeout: 10_000 });
    say(`/var/db/SystemPolicyConfiguration: ${oneLine(listed.out).slice(0, 900)}`);
  } catch (error) {
    say(`the probe failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  return said.join("\n");
}

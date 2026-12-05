// What the kernel of a Linux CI machine says about a test job: when the job stalled on the disk or on memory, and what the
// CPUs spent their time on. scripts/runner.node.ts starts the sampler and prints its report when the job ends.

import { readFileSync } from "node:fs";
import { isLinux } from "./agent.ts";
import { isCI, startGroup } from "./buildkite.ts";

/** The text of /proc/stat and of /proc/pressure/cpu at one moment, each undefined where the read failed. */
export interface CpuCounters {
  stat: string | undefined;
  pressure: string | undefined;
}

/**
 * What the CPUs of a Linux machine did between two readings, as lines for the log: the CPU time by kind, and the time in which
 * some task waited for a CPU. `steal` is time the hypervisor gave to another machine.
 */
export function describeCpuTimes(before: CpuCounters, after: CpuCounters): string[] {
  // The first line of /proc/stat, in hundredths of a second over all CPUs. Its two last fields (guest, guest_nice) are
  // left out: user and nice already count them.
  const ticksOf = (stat: string | undefined) => {
    const fields =
      /^cpu +(?<user>\d+) +(?<nice>\d+) +(?<system>\d+) +(?<idle>\d+) +(?<iowait>\d+) +(?<irq>\d+) +(?<softirq>\d+) +(?<steal>\d+)/m.exec(
        stat ?? "",
      )?.groups;
    return (
      fields && {
        user: Number(fields.user) + Number(fields.nice),
        system: Number(fields.system) + Number(fields.irq) + Number(fields.softirq),
        iowait: Number(fields.iowait),
        steal: Number(fields.steal),
        idle: Number(fields.idle),
      }
    );
  };
  const [from, to] = [ticksOf(before.stat), ticksOf(after.stat)];
  const cpuCount = after.stat?.match(/^cpu\d+ /gm)?.length ?? 0;
  let cpuTime = "CPU time: not available";
  let elapsed: number | undefined;
  if (from && to && cpuCount > 0) {
    const kinds = ["user", "system", "iowait", "steal", "idle"] as const;
    // iowait can count down.
    const spent = kinds.map(kind => Math.max(0, to[kind] - from[kind]));
    const total = spent.reduce((sum, ticks) => sum + ticks, 0);
    if (total > 0) {
      elapsed = total / 100 / cpuCount;
      const shares = spent.map(
        (ticks, kind) => `${kinds[kind]} ${Math.round(ticks / 100)} s (${((100 * ticks) / total).toFixed(1)}%)`,
      );
      cpuTime = `CPU time over ${Math.round(elapsed)} s on ${cpuCount} CPU${cpuCount === 1 ? "" : "s"}: ${shares.join(", ")}`;
    }
  }

  // Microseconds in which at least one task that could run had no CPU to run on.
  const stalledOf = (pressure: string | undefined) => /^some .*\btotal=(\d+)/m.exec(pressure ?? "")?.[1];
  const [stalledFrom, stalledTo] = [stalledOf(before.pressure), stalledOf(after.pressure)];
  let waited = "not available";
  if (stalledFrom !== undefined && stalledTo !== undefined) {
    const seconds = Math.max(0, Number(stalledTo) - Number(stalledFrom)) / 1e6;
    waited = `${Math.round(seconds)} s`;
    if (elapsed !== undefined) waited += ` (${((100 * seconds) / elapsed).toFixed(1)}% of that time)`;
  }
  return [cpuTime, `Some task waited for a CPU: ${waited}`];
}

let report = () => {};

/**
 * Prints what watchPressure() found, the first time it is called. The test runner calls it where its tests are through and
 * where a signal ends it. Every other end of the process prints it too: watchPressure() listens for "exit".
 */
export function reportPressure(): void {
  report();
}

/**
 * Samples /proc/pressure from now on, for reportPressure() to print when the shard stalled on the disk or on memory and what
 * its CPUs did meanwhile. Each pair of a stall line is the share of the last ten seconds in which some task stalled, and in
 * which all runnable tasks did.
 * @param startedAt `Date.now()` when the job began: a stall line says how many seconds after it the stall was
 */
export function watchPressure(startedAt: number): void {
  if (!isCI || !isLinux) return;
  const stalls: string[] = [];
  const textOf = (path: string) => {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return undefined;
    }
  };
  const cpuCounters = (): CpuCounters => ({ stat: textOf("/proc/stat"), pressure: textOf("/proc/pressure/cpu") });
  const cpuCountersAtStart = cpuCounters();
  const sharesOf = (resource: string) =>
    Array.from(readFileSync(`/proc/pressure/${resource}`, "utf8").matchAll(/ avg10=([\d.]+)/g), ([, share]) =>
      Number(share),
    );
  // Sectors of 512 bytes that whole disks have read and written since the machine started.
  const sectors = () => {
    const counts = { read: 0, written: 0 };
    const disks = / (?:nvme\d+n\d+|(?:s|v|xv)d[a-z]+) \d+ \d+ (\d+) \d+ \d+ \d+ (\d+) /g;
    for (const [, read, written] of readFileSync("/proc/diskstats", "utf8").matchAll(disks)) {
      counts.read += Number(read);
      counts.written += Number(written);
    }
    return counts;
  };
  let before: ReturnType<typeof sectors> | undefined;
  // Stays false on a kernel without /proc/pressure. The report then says that, and not that nothing stalled.
  let sampled = false;
  const sample = () => {
    try {
      const now = sectors();
      before ??= now;
      // Per second, over the two seconds since the last look.
      const [read, written] = [now.read - before.read, now.written - before.written].map(n => Math.round(n / 4096));
      before = now;
      const [disk, memory] = [sharesOf("io"), sharesOf("memory")];
      sampled = true;
      if (!(disk[0]! >= 40 || memory[0]! >= 10)) return;
      const meminfo = readFileSync("/proc/meminfo", "utf8");
      const megabytes = (name: string) =>
        Math.round(Number(new RegExp(`^${name}: +(\\d+)`, "m").exec(meminfo)?.[1]) / 1024);
      stalls.push(
        `${Math.round((Date.now() - startedAt) / 1000)} s: disk ${disk.join(" | ")}% at ${read} MB/s read, ${written} written, memory ${memory.join(" | ")}%; MB dirty ${megabytes("Dirty")}, writeback ${megabytes("Writeback")}, cached ${megabytes("Cached")}, available ${megabytes("MemAvailable")}`,
      );
    } catch {
      clearInterval(timer);
    }
  };
  const timer = setInterval(sample, 2000);
  timer.unref();
  // The first look is now, so that a job of any length knows whether this kernel has /proc/pressure.
  sample();
  let reported = false;
  report = () => {
    if (reported) return;
    reported = true;
    // It runs in the handlers of signals and of "exit", where an error would change how this process ends.
    try {
      clearInterval(timer);
      const lines = [
        stalls.join("\n") || (sampled ? "none" : "not available"),
        ...describeCpuTimes(cpuCountersAtStart, cpuCounters()),
      ];
      startGroup("Disk and memory pressure", () => console.log(lines.join("\n")));
    } catch {}
  };
  // Every end that runs JavaScript and does not call reportPressure(): process.exit() anywhere, an error that nothing caught.
  process.once("exit", report);
}

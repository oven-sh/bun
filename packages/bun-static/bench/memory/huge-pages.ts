// Watches any running program until it exits: bun bench/memory/huge-pages.ts <pid> [--json]
//
// If a part of a huge page is given back, the kernel only unmaps it, and frees it once it runs short of memory or is asked to split the page.
// Until then that part is "held": it counts for the cgroup and the machine, but not for RssAnon or Pss.
//
// With the right to see physical addresses, as root has outside of a container, this finds those of the process itself. It needs pages of 4 KB.
// Either way it also reads the counters of the cgroup, or else of the machine. Those include other processes, so nothing else should come or go there.

import { existsSync, openSync, readFileSync, readSync } from "node:fs";

const pid = process.argv[2];
if (!(+pid > 0)) throw new Error("the first argument is a pid");
const [PAGE, PER_HUGE_PAGE, MIB, PERIOD] = [4096, 512, 2 ** 20, 100];
const text = (path: string) => readFileSync(path, "latin1");
const field = (text: string, name: string) => +(text.match(new RegExp(`^${name}:?\\s+(\\d+)`, "m"))?.[1] ?? NaN);
/** Each entry takes two words. */
function entries(file: number, first: number, count: number) {
  const words = new Uint32Array(2 * count);
  return (readSync(file, words, 0, words.byteLength, 8 * first), words);
}

/** The bytes that are on the kernel's lists of anonymous pages, but neither mapped nor in a file. */
function openCounters(): [string, () => number] {
  const groups = text(`/proc/${pid}/cgroup`);
  const [first, second] = [/^\d+:memory:(.*)/m, /^0::(.*)/m].map(pattern => groups.match(pattern)?.[1]);
  const root = first ? "/sys/fs/cgroup/memory" : "/sys/fs/cgroup";
  const path = [root + (first ?? second), root].map(folder => folder + "/memory.stat").find(existsSync);
  const names = !path
    ? ["Active.anon.", "Inactive.anon.", "AnonPages", "Shmem"]
    : first
      ? ["total_active_anon", "total_inactive_anon", "total_rss", "total_shmem"]
      : ["active_anon", "inactive_anon", "anon", "shmem"];
  function read() {
    // That of a container ends with its program.
    if (path && !existsSync(path)) return 0;
    const counters = text(path ?? "/proc/meminfo");
    const [active, inactive, mapped, inFiles] = names.map(name => field(counters, name));
    return (active + inactive - mapped - inFiles) * (path ? 1 : 1024);
  }
  return [path ? "cgroup" : "machine", read];
}
function openFrames() {
  try {
    const [pagemap, flags] = [`/proc/${pid}/pagemap`, "/proc/kpageflags"].map(path => openSync(path, "r"));
    const CAP_SYS_ADMIN = 21n;
    const rights = BigInt("0x" + text("/proc/self/status").match(/CapEff:\s*(\w+)/)![1]);
    if ((rights >> CAP_SYS_ADMIN) & 1n) return { pagemap, flags };
  } catch {}
}
const [scope, readCounters] = openCounters();
const frames = openFrames();

function anonymousFrames(pagemap: number) {
  const [IS_PRESENT, IS_OF_FILE, IS_EXCLUSIVE] = [1 << 31, 1 << 29, 1 << 24];
  const found = new Set<number>();
  for (const [, from, to, size] of text(`/proc/${pid}/smaps`).matchAll(/^(\w+)-(\w+) [^]*?^Anonymous: +(\d+)/gm)) {
    const [end, wanted] = [parseInt(to, 16) / PAGE, found.size + (+size * 1024) / PAGE];
    for (let at = parseInt(from, 16) / PAGE; at < end && found.size < wanted; at += 8192) {
      const words = entries(pagemap, at, Math.min(end - at, 8192));
      for (let n = 0; n < words.length; n += 2)
        if ((words[n + 1] & (IS_PRESENT | IS_OF_FILE | IS_EXCLUSIVE)) === (IS_PRESENT | IS_EXCLUSIVE))
          found.add(words[n] + (words[n + 1] & 0x7fffff) * 2 ** 32);
    }
  }
  return found;
}
/** A huge page may also be of any smaller size. */
function heldBytes({ pagemap, flags }: NonNullable<typeof frames>) {
  const [IS_ANONYMOUS, IS_TAIL, IS_HUGE] = [1 << 12, 1 << 16, 1 << 22];
  const left = anonymousFrames(pagemap);
  let held = 0;
  for (const frame of left) {
    if (~entries(flags, frame, 1)[0] & (IS_ANONYMOUS | IS_HUGE)) continue;
    let n = frame % PER_HUGE_PAGE;
    const [base, words] = [frame - n, entries(flags, frame - n, PER_HUGE_PAGE)];
    while (words[2 * n] & IS_TAIL) n--;
    do held += +!left.delete(base + n++);
    while (words[2 * n] & IS_TAIL);
  }
  return held * PAGE;
}

function sample() {
  const mapped = () => field(text(`/proc/${pid}/status`), "RssAnon") * 1024;
  const [user, system] = text(`/proc/${pid}/stat`).split(") ").pop()!.split(" ").slice(11).map(Number);
  const [before, counted, held] = [mapped(), readCounters(), frames ? heldBytes(frames) : NaN];
  // What is given back meanwhile must not count twice.
  return { time: performance.now(), work: 10 * (user + system), mapped: Math.min(before, mapped()), counted, held };
}
type Sample = ReturnType<typeof sample>;
const samples: Sample[] = [];
try {
  for (let latest; (latest = sample()).mapped; Bun.sleepSync(Math.max(latest.time + PERIOD - performance.now(), 0)))
    samples.push(latest);
} catch (error) {
  // Otherwise the program has exited.
  if (!samples.length) throw error;
}
// The counters are up to two seconds late. What is left then is not the program's.
Bun.sleepSync(2500);
const others = readCounters();

/** Just before the end of the longest stretch with under 50 ms of work in each second. A single burst, as for a rest, does not end it. */
function idleSample() {
  const SECOND = 1000 / PERIOD;
  let [end, most] = [0, 3 * SECOND];
  for (let n = SECOND, length = 0, last = 0; n < samples.length; n++) {
    if (samples[n].work - samples[n - SECOND].work > 50) continue;
    [length, last] = [n - last > 2 * SECOND ? 1 : length + 1, n];
    if (length > most) [end, most] = [n, length];
  }
  return samples[end - SECOND] as Sample | undefined;
}
const idle = idleSample();
const rows = Object.entries<(sample: Sample) => number>({
  "RssAnon": ({ mapped }) => mapped,
  ...(frames && { "held": ({ held }: Sample) => held }),
  ["held, by the " + scope]: ({ counted }) => counted - others,
  "RssAnon and held": ({ mapped, held, counted }) => mapped + (frames ? held : counted - others),
}).map(([name, bytesOf]) => {
  const all = samples.map(bytesOf);
  const row = [
    idle ? bytesOf(idle) : NaN,
    all.reduce((a, b) => a + b) / all.length,
    all.reduce((a, b) => Math.max(a, b)),
  ];
  return [name, row.map(bytes => bytes / MIB)] as const;
});
if (process.argv.includes("--json")) console.log(JSON.stringify(Object.fromEntries(rows)));
else {
  const setting = "/sys/kernel/mm/transparent_hugepage/enabled";
  const version = text("/proc/sys/kernel/osrelease").trim();
  console.log(`Linux ${version}, huge pages: ${existsSync(setting) ? text(setting).trim() : "none"}`);
  console.log("MiB".padEnd(24) + ["idle", "mean", "most"].map(name => name.padStart(8)).join(""));
  for (const [name, row] of rows) console.log(name.padEnd(24) + row.map(n => n.toFixed(1).padStart(8)).join(""));
}

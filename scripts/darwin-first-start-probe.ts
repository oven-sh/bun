// TEMPORARY, not for merge. It measures what a macOS agent does with an executable that it has not started before:
// which property of the file that `bun build --compile` writes makes its first start slower than that of a copy.
// It runs under Node.js, as scripts/runner.node.ts does, and imports nothing but Node.

import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

interface Ran {
  ms: number;
  code: number | null;
  signal: string | null;
  out: string;
  /** Date.now() around the process. */
  from: number;
  to: number;
}

type CpuTimes = Map<string, { seconds: number; name: string }>;

const now = () => performance.now();
const round = (ms: number) => `${Math.round(ms)} ms`;
const megabytes = (path: string) => `${(statSync(path).size / 2 ** 20).toFixed(1)} MiB`;
const say = (line: string) => console.log(line);

function start(
  command: string,
  args: string[],
  options: { cwd?: string; timeout?: number; env?: Record<string, string | undefined> } = {},
): Promise<Ran> {
  const began = now();
  const from = Date.now();
  return new Promise(resolve => {
    let out = "";
    const done = (code: number | null, signal: string | null, more = "") =>
      resolve({ ms: now() - began, code, signal, out: (out + more).trim(), from, to: Date.now() });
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
          ...options.env,
        },
      });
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
      done(null, null, String(error));
    }
  });
}

const ended = ({ code, signal }: Ran) => (code === 0 ? "" : ` [exit ${code ?? signal}]`);
const oneLine = (text: string) => text.replace(/\s*\n\s*/g, " | ");

/** The CPU time of every process, by pid. */
async function cpuTimes(): Promise<CpuTimes> {
  const { out } = await start("/bin/ps", ["-Ao", "pid=,time=,comm="], { timeout: 10_000 });
  const times: CpuTimes = new Map();
  for (const line of out.split("\n")) {
    const [, pid, time, name] = /^\s*(\d+)\s+([\d:.]+)\s+(.*)$/.exec(line) ?? [];
    if (pid === undefined || time === undefined || name === undefined) continue;
    const seconds = time.split(":").reduce((total, part) => total * 60 + Number(part), 0);
    times.set(pid, { seconds, name: name.split("/").at(-1) ?? name });
  }
  return times;
}

function cpuSpent(before: CpuTimes, after: CpuTimes): string {
  const spent: string[] = [];
  for (const [pid, { seconds, name }] of after) {
    if (!/^(XprotectService|syspolicyd|kernel_task|amfid|trustd)$/.test(name)) continue;
    const delta = seconds - (before.get(pid)?.seconds ?? 0);
    if (delta >= 0.01) spent.push(`${name} ${delta.toFixed(2)} s`);
  }
  return spent.join(", ") || "none";
}

/** What the first disk has moved since boot, in MB. */
async function diskMegabytes(): Promise<number> {
  const { out } = await start("/usr/sbin/iostat", ["-Id"], { timeout: 10_000 });
  const numbers = (out.split("\n")[2] ?? "").trim().split(/\s+/).map(Number);
  return numbers[2] ?? NaN;
}

const helperSource = String.raw`
#include <CommonCrypto/CommonDigest.h>
#include <errno.h>
#include <fcntl.h>
#include <mach/mach_time.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/clonefile.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

static double now_ms(void) {
  static mach_timebase_info_data_t tb;
  if (!tb.denom) mach_timebase_info(&tb);
  return (double)mach_absolute_time() * tb.numer / tb.denom / 1e6;
}

static int fail(const char *what) {
  fprintf(stderr, "%s: %s\n", what, strerror(errno));
  return 1;
}

static char *slurp(const char *path, size_t *size) {
  int fd = open(path, O_RDONLY);
  struct stat st;
  if (fd < 0 || fstat(fd, &st)) return NULL;
  size_t rounded = ((size_t)st.st_size + 16383) & ~(size_t)16383;
  char *bytes = valloc(rounded);
  if (!bytes) return NULL;
  memset(bytes + st.st_size, 0, rounded - (size_t)st.st_size);
  size_t got = 0;
  while (got < (size_t)st.st_size) {
    ssize_t n = read(fd, bytes + got, (size_t)st.st_size - got);
    if (n <= 0) return NULL;
    got += (size_t)n;
  }
  close(fd);
  *size = (size_t)st.st_size;
  return bytes;
}

struct run {
  int fd;
  const unsigned char *mapped;
  off_t from, to;
  int how;
};

/* One run of the file, 1 MiB at a time, as a thread of bun's signer takes it. */
static void *take_run(void *arg) {
  struct run *run = arg;
  const size_t block = 1 << 20;
  unsigned char *buffer = run->how == 1 ? NULL : valloc(block);
  unsigned char digest[CC_SHA256_DIGEST_LENGTH];
  for (off_t offset = run->from; offset < run->to; offset += block) {
    size_t n = (size_t)(run->to - offset) < block ? (size_t)(run->to - offset) : block;
    const unsigned char *bytes = buffer;
    if (run->how == 1) {
      bytes = run->mapped + offset;
    } else if (pread(run->fd, buffer, n, offset) != (ssize_t)n) {
      abort();
    }
    if (run->how == 2) continue;
    for (size_t page = 0; page < n; page += 4096) {
      CC_SHA256(bytes + page, (CC_LONG)(n - page < 4096 ? n - page : 4096), digest);
    }
  }
  return NULL;
}

int main(int argc, char **argv) {
  const char *cmd = argc > 1 ? argv[1] : "";
  if (!strcmp(cmd, "noop")) return 0;

  /* runs <file> <threads> <0: pread and hash | 1: hash a private mapping | 2: pread only> */
  if (!strcmp(cmd, "runs") && argc == 5) {
    int threads = atoi(argv[3]);
    int how = atoi(argv[4]);
    int fd = open(argv[2], O_RDONLY);
    struct stat st;
    if (fd < 0 || fstat(fd, &st)) return fail("open");
    const unsigned char *mapped = NULL;
    double began = now_ms();
    if (how == 1) {
      mapped = mmap(NULL, (size_t)st.st_size, PROT_READ | PROT_WRITE, MAP_PRIVATE, fd, 0);
      if (mapped == MAP_FAILED) return fail("mmap");
    }
    off_t pages = (st.st_size + 4095) / 4096;
    off_t pages_per_run = (pages + threads - 1) / threads;
    if (pages_per_run < 1024) pages_per_run = 1024;
    off_t run_size = pages_per_run * 4096;
    pthread_t ids[64];
    struct run runs[64];
    int count = 0;
    for (off_t from = 0; from < st.st_size && count < 64; from += run_size, count++) {
      off_t to = from + run_size < st.st_size ? from + run_size : st.st_size;
      runs[count] = (struct run){fd, mapped, from, to, how};
      if (pthread_create(&ids[count], NULL, take_run, &runs[count])) return fail("pthread_create");
    }
    for (int i = 0; i < count; i++) pthread_join(ids[i], NULL);
    printf("%.0f ms", now_ms() - began);
    return 0;
  }

  if (!strcmp(cmd, "clone") && argc == 4) {
    if (clonefile(argv[2], argv[3], 0)) return fail("clonefile");
    return 0;
  }

  /* read <file> <bytes per read> <0 | 1: F_NOCACHE> */
  if (!strcmp(cmd, "read") && argc == 5) {
    size_t chunk = strtoul(argv[3], NULL, 10);
    int fd = open(argv[2], O_RDONLY);
    if (fd < 0) return fail("open");
    if (atoi(argv[4]) && fcntl(fd, F_NOCACHE, 1)) return fail("F_NOCACHE");
    char *buffer = valloc(chunk);
    double began = now_ms();
    long long total = 0, reads = 0;
    for (;;) {
      ssize_t n = read(fd, buffer, chunk);
      if (n < 0) return fail("read");
      if (n == 0) break;
      total += n;
      reads++;
    }
    printf("%.0f ms for %lld reads, %.1f MiB\n", now_ms() - began, reads, total / 1048576.0);
    return 0;
  }

  /* rdadvise <file> */
  if (!strcmp(cmd, "rdadvise") && argc == 3) {
    int fd = open(argv[2], O_RDONLY);
    struct stat st;
    if (fd < 0 || fstat(fd, &st)) return fail("open");
    double began = now_ms();
    for (off_t offset = 0; offset < st.st_size;) {
      off_t left = st.st_size - offset;
      struct radvisory advice = {.ra_offset = offset, .ra_count = (int)(left > (1 << 30) ? (1 << 30) : left)};
      if (fcntl(fd, F_RDADVISE, &advice)) return fail("F_RDADVISE");
      offset += advice.ra_count;
    }
    printf("%.1f ms\n", now_ms() - began);
    return 0;
  }

  /* resident <file>: how much of it is in memory */
  if (!strcmp(cmd, "resident") && argc == 3) {
    int fd = open(argv[2], O_RDONLY);
    struct stat st;
    if (fd < 0 || fstat(fd, &st)) return fail("open");
    size_t page = (size_t)getpagesize();
    size_t pages = ((size_t)st.st_size + page - 1) / page;
    void *mapped = mmap(NULL, (size_t)st.st_size, PROT_READ, MAP_SHARED, fd, 0);
    if (mapped == MAP_FAILED) return fail("mmap");
    char *states = malloc(pages);
    if (mincore(mapped, (size_t)st.st_size, states)) return fail("mincore");
    size_t in = 0;
    for (size_t i = 0; i < pages; i++) in += (states[i] & MINCORE_INCORE) != 0;
    printf("%.1f of %.1f MiB\n", in * page / 1048576.0, st.st_size / 1048576.0);
    return 0;
  }

  /* write <source> <target> <0 | 1: F_NOCACHE> <0 | 1: the target starts as a clone of the source> */
  if (!strcmp(cmd, "write") && argc == 6) {
    size_t size = 0;
    char *bytes = slurp(argv[2], &size);
    if (!bytes) return fail("read");
    double began = now_ms();
    int fd;
    if (atoi(argv[5])) {
      if (clonefile(argv[2], argv[3], 0)) return fail("clonefile");
      fd = open(argv[3], O_RDWR);
    } else {
      fd = open(argv[3], O_RDWR | O_CREAT | O_EXCL, 0755);
    }
    if (fd < 0) return fail("open");
    if (atoi(argv[4]) && fcntl(fd, F_NOCACHE, 1)) return fail("F_NOCACHE");
    const size_t block = 1 << 20;
    for (size_t offset = 0; offset < size; offset += block) {
      size_t n = size - offset < block ? size - offset : block;
      if (pwrite(fd, bytes + offset, n, (off_t)offset) != (ssize_t)n) return fail("pwrite");
    }
    double written = now_ms();
    fchmod(fd, 0755);
    close(fd);
    printf("%.0f ms\n", written - began);
    return 0;
  }

  fprintf(stderr, "usage\n");
  return 2;
}
`;

const logPredicate = [
  ...["syspolicyd", "XprotectService", "amfid"].map(service => `process == "${service}"`),
  `sender == "AppleSystemPolicy"`,
  `sender == "AppleMobileFileIntegrity"`,
].join(" OR ");

interface LogLine {
  at: number;
  text: string;
}

export function parseLog(out: string): LogLine[] {
  const lines: LogLine[] = [];
  for (const line of out.split("\n")) {
    const [, y, mo, d, h, mi, s, milli, text] =
      /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)\.(\d{3})\s+(.*)$/.exec(line.trimEnd()) ?? [];
    if (text === undefined) continue;
    if (/CFNetwork|cfnetwork|com\.apple\.network|com\.apple\.xpc|CoreAnalytics|SecKeyVerifySignature/.test(text))
      continue;
    // `log` prints local time, and so does this constructor.
    lines.push({ at: new Date(+y!, +mo! - 1, +d!, +h!, +mi!, +s!, +milli!).getTime(), text });
  }
  return lines;
}

/** The lines of the assessments since `since` (Date.now()). */
async function systemLog(since: number): Promise<LogLine[]> {
  const seconds = Math.ceil((Date.now() - since) / 1000) + 3;
  const { out, ms } = await start(
    "/usr/bin/log",
    ["show", "--last", `${seconds}s`, "--style", "compact", "--info", "--predicate", logPredicate],
    { timeout: 400_000 },
  );
  const asked = Date.now();
  const lines = parseLog(out);
  // `log` and this process can differ in their time zone. The last line is at most minutes old.
  const last = lines.at(-1);
  const shift = last ? Math.round((asked - ms - last.at) / 900_000) * 900_000 : 0;
  for (const line of lines) line.at += shift;
  say(
    `log show --last ${seconds}s took ${round(ms)} and printed ${lines.length} lines of the assessments` +
      (shift ? ` (times moved by ${shift / 60_000} minutes)` : ""),
  );
  return lines;
}

interface Measured {
  what: string;
  from: number;
  to: number;
  ms: number;
}

export function phases(lines: LogLine[], { from, to }: Pick<Measured, "from" | "to">): string {
  const mine = lines.filter(line => line.at >= from - 20 && line.at <= to + 20);
  const first = (pattern: RegExp, after = 0) => mine.find(line => line.at >= after && pattern.test(line.text))?.at;
  const span = (start: number | undefined, end: number | undefined) =>
    start === undefined || end === undefined ? "?" : `${end - start} ms`;
  const assessed = first(/GK process assessment/);
  const lookup = first(/looking up ticket: .*, 2, 1/);
  const lookedUp = first(/completing lookup/, lookup);
  const scan = first(/Doing an XProtect scan/);
  const scanning = first(/Xprotect is performing a direct malware and dylib scan/);
  const scanned = first(/XPAssessment handleExecutableAssessment replyDictionary/, scanning);
  const verdict = first(/evaluation result: /, scanned);
  return (
    `assessment ${span(assessed, verdict)}: ticket lookup ${span(lookup, lookedUp)}, ` +
    `from the lookup to the XProtect scan ${span(lookedUp, scan)}, XProtect scan ${span(scanning, scanned)}`
  );
}

function printLines(lines: LogLine[], { what, from, to }: Measured) {
  say(`  log of the first start of ${what}:`);
  for (const line of lines) {
    if (line.at < from - 20 || line.at > to + 20) continue;
    say(`  | +${String(line.at - from).padStart(4)} ms ${line.text.slice(0, 230)}`);
  }
}

/** `bun` is the Bun that builds the executables. */
export async function probeFirstStart(bun: string): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), "first-start-"));
  const began = Date.now();
  const measured: Measured[] = [];
  try {
    const ask = async (command: string, args: string[], timeout = 30_000) =>
      oneLine((await start(command, args, { cwd: folder, timeout })).out);
    say(
      `macOS ${await ask("/usr/bin/sw_vers", ["-productVersion"])}, ${await ask("/usr/sbin/sysctl", ["-n", "hw.model"])}, ` +
        `${(Number(await ask("/usr/sbin/sysctl", ["-n", "hw.memsize"])) / 2 ** 30).toFixed(0)} GB, ` +
        `${await ask("/usr/sbin/sysctl", ["-n", "hw.ncpu"])} processors, host ${await ask("/bin/hostname", ["-s"])}`,
    );
    say(`csrutil status: ${await ask("/usr/bin/csrutil", ["status"])}`);
    say(`spctl --status: ${await ask("/usr/sbin/spctl", ["--status"])}`);
    say(`folder: ${folder}`);
    say(`df of bun and of the folder: ${await ask("/bin/df", [bun, folder])}`);

    writeFileSync(join(folder, "tool.c"), helperSource);
    const compiled = await start("cc", ["-O2", "-o", "tool", "tool.c"], { cwd: folder, timeout: 120_000 });
    if (compiled.code !== 0) say(`cc failed: ${compiled.out.slice(0, 2000)}`);
    const toolPath = join(folder, "tool");
    const tool = (...args: string[]) => ask(toolPath, args, 120_000);
    say(`first start of the helper: ${round((await start(toolPath, ["noop"])).ms)}`);

    const path = (name: string) => join(folder, name);
    const copy = (from: string, name: string) => (copyFileSync(from, path(name)), path(name));
    const clone = async (from: string, name: string) => {
      const failed = await tool("clone", from, path(name));
      if (failed) say(`clonefile of ${from} failed: ${failed}`);
      return path(name);
    };
    const remove = (...files: string[]) => files.forEach(file => rmSync(file, { force: true }));
    /** One part that fails does not end the probe. */
    const part = async (title: string, body: () => Promise<void>) => {
      say(`--- ${title}`);
      try {
        await body();
      } catch (error) {
        say(`this part failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
      }
    };

    /** Starts `file` for the first time, then once more. */
    const first = async (what: string, file: string, args: string[] = []) => {
      const inMemory = await tool("resident", file);
      const cpu = await cpuTimes();
      const disk = await diskMegabytes();
      const ran = await start(file, args, { cwd: folder });
      const moved = (await diskMegabytes()) - disk;
      const spent = cpuSpent(cpu, await cpuTimes());
      const again = await start(file, args, { cwd: folder });
      measured.push({ what, from: ran.from, to: ran.to, ms: ran.ms });
      say(
        `${what}: first start ${round(ran.ms)}${ended(ran)}, second ${round(again.ms)}${ended(again)}. ` +
          `In memory before: ${inMemory}, after: ${await tool("resident", file)}. ` +
          `CPU time: ${spent}. The disk moved ${moved.toFixed(0)} MB.`,
      );
    };

    interface Variant {
      name: string;
      bun: string;
      held?: string;
    }
    let outputs = 0;
    const build = async ({ bun, held }: Variant, more: string[] = [], name = `out${++outputs}`) => {
      writeFileSync(path(`${name.replaceAll("/", "-")}.ts`), `console.log(${JSON.stringify(name)});\n`);
      const args = ["build", "--compile", `./${name.replaceAll("/", "-")}.ts`, "--outfile", name, ...more];
      const built = await start(bun, args, { cwd: folder, timeout: 120_000, env: { BUN_PROBE_HELD: held } });
      if (built.code !== 0) say(`the build of ${name} failed: ${built.out.slice(0, 400)}`);
      return { file: path(name), ms: built.ms };
    };
    const median = (numbers: number[]) => [...numbers].sort((a, b) => a - b)[Math.floor(numbers.length / 2)]!;

    // The bun of main, build 144864 (eb0ed8adb7b), which this branch starts from.
    const mainFolder = path("main");
    mkdirSync(mainFolder);
    const downloaded = await start(
      "buildkite-agent",
      ["artifact", "download", "bun-darwin-aarch64.zip", `${mainFolder}/`, "--step", "darwin-aarch64-build-bun"].concat(
        ["--build", "01a230d5-0767-436e-b296-96aa6f4bd94e"],
      ),
      { cwd: folder, timeout: 180_000, env: process.env },
    );
    const unzipped = await start(
      "/usr/bin/unzip",
      ["-q", join(mainFolder, "bun-darwin-aarch64.zip"), "-d", mainFolder],
      {
        timeout: 60_000,
      },
    );
    if (downloaded.code !== 0 || unzipped.code !== 0) {
      say(`no bun of main: ${downloaded.out.slice(-600)} ${unzipped.out.slice(-300)}`);
    }
    const mainBun = join(mainFolder, "bun-darwin-aarch64", "bun");

    await first(`the bun of this branch as it was unpacked, ${bun} (${megabytes(bun)})`, bun, ["--revision"]);
    await first(`the bun of main as it was unpacked (${megabytes(mainBun)})`, mainBun, ["--revision"]);
    say(`bun --revision: this branch ${await ask(bun, ["--revision"])}, main ${await ask(mainBun, ["--revision"])}`);

    const ofMain: Variant = { name: "main", bun: mainBun };
    const reads: Variant = { name: "this branch (the signer reads what the clone holds)", bun };
    const skips: Variant = { name: "this branch with no read", bun, held: "skip" };
    const advises: Variant = {
      name: "this branch with one F_RDADVISE behind the writes and no read",
      bun,
      held: "advise",
    };
    const both: Variant = { name: "this branch with one F_RDADVISE, then the read", bun, held: "advise+pread" };
    const variants = [ofMain, reads, skips, advises, both];

    await part("bun build --compile, 12 rounds, one build of each kind in every round", async () => {
      const times = new Map<Variant, number[]>(variants.map(variant => [variant, []]));
      const moved = new Map<Variant, number[]>(variants.map(variant => [variant, []]));
      const inMemory = new Map<Variant, string>();
      for (let round_ = 0; round_ < 12; round_++) {
        for (const variant of variants) {
          const disk = await diskMegabytes();
          const { file, ms } = await build(variant);
          moved.get(variant)!.push((await diskMegabytes()) - disk);
          times.get(variant)!.push(ms);
          if (round_ === 0) inMemory.set(variant, await tool("resident", file));
          remove(file);
        }
      }
      for (const variant of variants) {
        const all = times.get(variant)!;
        say(
          `${variant.name}: median ${round(median(all))}, least ${round(Math.min(...all))}, most ${round(Math.max(...all))} ` +
            `(${all.map(ms => Math.round(ms)).join(" ")}). In memory when the build ends: ${inMemory.get(variant)}. ` +
            `The disk moved ${median(moved.get(variant)!).toFixed(0)} MB in a build (median).`,
        );
      }
    });

    await part("First start of what each kind builds", async () => {
      for (let pass = 0; pass < 2; pass++) {
        for (const variant of variants) {
          const { file, ms } = await build(variant);
          await first(`an output of ${variant.name} (${megabytes(file)}, built in ${round(ms)})`, file);
          remove(file);
        }
        const { file } = await build(reads);
        const copied = copy(file, `${outputs}-copy`);
        await first("a copy of an output of this branch", copied);
        remove(file, copied);
      }
    });

    await part("The same program, built with the read and without it", async () => {
      for (const folder_ of ["with-read", "without-read"]) {
        await start("/bin/mkdir", ["-p", path(folder_)]);
      }
      const withRead = await build(reads, [], "with-read/same");
      const withoutRead = await build(skips, [], "without-read/same");
      const compared = await start("/usr/bin/cmp", [withRead.file, withoutRead.file]);
      say(
        `cmp of the two: ${compared.code === 0 ? "no byte differs" : `exit ${compared.code} ${oneLine(compared.out)}`}`,
      );
      for (const { file } of [withRead, withoutRead]) {
        const verified = await start("/usr/bin/codesign", ["--verify", "--strict", "--verbose=2", file], {
          timeout: 60_000,
        });
        say(`codesign --verify --strict: ${round(verified.ms)}${ended(verified)} ${oneLine(verified.out)}`);
      }
      say(`codesign -dvvv of the one with the read: ${await ask("/usr/bin/codesign", ["-dvvv", withRead.file])}`);
      remove(withRead.file, withoutRead.file);
    });

    await part("Memory of a build (/usr/bin/time -l), 3 builds of each kind", async () => {
      for (const variant of [ofMain, reads, skips]) {
        const seen: string[] = [];
        for (let run_ = 0; run_ < 3; run_++) {
          const name = `out${++outputs}`;
          writeFileSync(path(`${name}.ts`), `console.log(${JSON.stringify(name)});\n`);
          const timed = await start(
            "/usr/bin/time",
            ["-l", variant.bun, "build", "--compile", `./${name}.ts`, "--outfile", name],
            { cwd: folder, timeout: 120_000, env: { BUN_PROBE_HELD: variant.held } },
          );
          const number = (pattern: RegExp) => Number(pattern.exec(timed.out)?.[1] ?? NaN);
          seen.push(
            `${(number(/(\d+)\s+maximum resident set size/) / 2 ** 20).toFixed(1)} MiB at most, ` +
              `${number(/(\d+)\s+page reclaims/)} page reclaims, ${number(/(\d+)\s+page faults/)} page faults`,
          );
          remove(path(name));
        }
        say(`${variant.name}: ${seen.join("; ")}`);
      }
    });

    await part("A build from a template that is not in memory (a clone of this branch's bun)", async () => {
      for (let pass = 0; pass < 2; pass++) {
        for (const variant of [skips, reads, advises]) {
          const template = await clone(bun, "cold-template");
          const disk = await diskMegabytes();
          const { file, ms } = await build(variant, ["--compile-executable-path", template]);
          const moved = (await diskMegabytes()) - disk;
          say(
            `${variant.name}: built in ${round(ms)}, the disk moved ${moved.toFixed(0)} MB. In memory afterwards: ` +
              `the template ${await tool("resident", template)}, the output ${await tool("resident", file)}`,
          );
          remove(file, template);
        }
      }
    });

    say(`--- The system log of each first start`);
    const lines = await systemLog(began);
    for (const one of measured) say(`${one.what}: first start ${round(one.ms)}, ${phases(lines, one)}`);
    for (const one of measured.slice(0, 4)) printLines(lines, one);
  } catch (error) {
    say(`the probe failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

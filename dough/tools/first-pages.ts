// usage: first-pages.ts host variables [runs...]     for image.ts: runs the host, which makes an image of itself, and tells it which pages of its heap some usual runs touch
// With runs, the host carries a program. The first makes the image. The others confine themselves, and are ended when they have touched nothing new for a while.
// What lies there is moved together, so that it takes few pages. A wrong answer does no harm.
// DOUGH_TOUCHED names a file for the pages with constants of the host itself: see first-calls.ts. REPOSITORY names Bun's, for the longer runs.
import { dlopen, ptr } from "bun:ffi";
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, readSync, realpathSync, rmSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";

type Run = { words: string[]; group: number; env: Record<string, string>; input?: string };
/** Without variables, there is one run, and the pages are printed as they are touched. */
const [path, variables, ...runs] = process.argv.slice(2), isAlone = variables === "{}", [making, ...own]: Run[] = runs.map(it => JSON.parse(it)), host = realpathSync(path), { DOUGH_LOAD: addition, ...rest } = JSON.parse(variables);
const work = isAlone ? "." : mkdtempSync(tmpdir() + "/first-"), trial = work + "/trial", signal = work + "/signal", answer = work + "/answer";
const libc = () => dlopen("libc.so.6", { ptrace: { args: ["i64", "i64", "u64", "u64"], returns: "u64" }, waitpid: { args: ["i32", "ptr", "i32"], returns: "i32" } }).symbols;
const { ptrace, waitpid } = own.length === 0 ? libc() : ({} as ReturnType<typeof libc>);
const [STEP, GET, SET, TO_CALL, SEIZE, GET_SIGNAL, SIGTRAP, SIGSEGV, ALL] = [9, 12, 13, 24, 0x4206, 0x4202, 5, 11, 0x40000000];
const [R10, R9, R8, RAX, RDX, RSI, RDI, CALL, RIP] = [7, 8, 9, 10, 12, 13, 14, 15, 16];
/** Threads and children too. They end with this process. */
const OPTIONS = 1 | 2 | 4 | 8 | 16 | (1 << 20);
const HEAP = 1n << 46n, ENTERS = BigInt.asUintN(64, -38n), EFAULT = BigInt.asUintN(64, -14n);
const registers = new BigUint64Array(27), status = new Int32Array(1), about = new BigUint64Array(16);

const file = openSync(host, "r"), bytes = Buffer.alloc(4096), small = (at: number): number => Number(bytes.readBigUInt64LE(at));
readSync(file, bytes, 0, bytes.length, 0);
const parts = Array.from({ length: bytes.readUInt16LE(56) }, (_, i) => small(32) + 56 * i).filter(p => bytes.readUInt32LE(p) === 1), code = parts.find(p => (bytes[p + 4] & 1) !== 0)!;
const constants = BigInt(small(parts[0] + 16)), touched = new Set<bigint>(), begun = new Set<number>();
const syscall = findSyscall();

function findSyscall(): bigint {
  const piece = Buffer.alloc(2 ** 20);
  for (let from = 0; readSync(file, piece, 0, piece.length, small(code + 8) + from) > 0; from += piece.length) {
    const at = piece.indexOf("0f05", 0, "hex");
    if (at >= 0) return BigInt(small(code + 16) + from + at);
  }
  throw new Error("The host makes no system calls");
}

const shut = new Map<bigint, bigint>(), first = new Map<number, number>(), refused = new Map<number, number>();
/** What few of them use comes later. */
const PACKAGES = 6, FEW = 8, LATER = 14, users = new Map<number, number>();
/** In ms */
const QUIET = 40, LONGEST = 1000, BEGINS = ";";
const isShut = (at: bigint): boolean => [...shut].some(([from, size]) => at >= from && at < from + size);

function open(who: number, from: bigint, size: bigint, how = 3n): void {
  const call = registers.slice();
  [call[RIP], call[RAX], call[CALL], call[RDI], call[RSI], call[RDX]] = [syscall, 10n, 2n ** 64n - 1n, from, size, how];
  ptrace(SET, who, 0, ptr(call));
  do ptrace(STEP, who, 0, 0);
  while (waitpid(who, ptr(status), ALL) > 0 && (status[0] & 0xff) === 0x7f && status[0] >> 8 !== SIGTRAP);
}

function touch(who: number, at: bigint, run: number): void {
  const page = Number((at - HEAP) >> 12n);
  if (at >= constants) touched.add(at >> 12n);
  else if (run === PACKAGES) users.set(page, (users.get(page) ?? 0) + 1);
  else if (isAlone) writeSync(1, page + ",");
  else if (!first.has(page)) first.set(page, run);
  open(who, at & ~4095n, 4096n);
}

/** The signal that it gets */
function lookAt(who: number, signal: number, run: number): number {
  if (signal !== SIGSEGV && signal !== (SIGTRAP | 0x80)) return signal;
  ptrace(GET, who, 0, ptr(registers));
  if (signal === SIGSEGV) {
    ptrace(GET_SIGNAL, who, 0, ptr(about));
    if (!isShut(about[2])) return signal;
    touch(who, about[2], run);
  } else if (registers[RAX] === ENTERS) {
    if (registers[CALL] !== 9n || registers[RDI] >> 40n !== HEAP >> 40n || registers[RDX] !== 3n || registers[R8] >> 31n !== 0n) return 0;
    shut.set(registers[RDI], registers[RSI]);
    registers[RDX] = 0n;
  } else {
    const times = registers[RAX] === EFAULT ? (refused.get(who) ?? 0) + 1 : 0;
    refused.set(who, times);
    if (registers[RIP] >> 36n === constants >> 36n && begun.delete(who)) {
      shut.set(constants, BigInt(small(parts[0] + 40)));
      open(who, constants, shut.get(constants)!, 0n);
      ptrace(SET, who, 0, ptr(registers));
    }
    if (times === 0 || times > 2) return 0;
    if (times === 1) for (const at of [RDI, RSI, RDX, R10, R8, R9].map(r => registers[r]).filter(isShut)) touch(who, at, run);
    else for (const [from, size] of shut) open(who, from, size);
    registers[RAX] = registers[CALL];
    registers[RIP] -= 2n;
  }
  ptrace(SET, who, 0, ptr(registers));
  return 0;
}

const tiers = existsSync(host + ".ahead") || bytes.readUInt32LE(12) !== 0 ? work + "/tiers" : "";

function tryOut({ words, group: run, env: more, input }: Run): void {
  const env = isAlone ? more : { PATH: "/usr/bin:/bin", HOME: work, DOUGH_TIER: tiers, ...more, [addition ? "DOUGH_LOAD" : "DOUGH_IMAGE"]: trial };
  const { pid } = Bun.spawn(["/bin/sh", "-c", 'kill -STOP $$; exec "$@"', "sh", host, ...words], { cwd: work, env, stdio: [input === undefined ? "ignore" : Bun.file(input), "ignore", "ignore"] });
  while (!/\) [TtZ] /.test(readFileSync(`/proc/${pid}/stat`, "latin1"))) Bun.sleepSync(1);
  process.kill(pid, ptrace(SEIZE, pid, 0, OPTIONS) === 0n ? "SIGCONT" : "SIGKILL");
  // The kernel reports the youngest first. If those wait for the oldest by yielding, it would never get its turn.
  const held: [number, number][] = [], goOn = (): void => held.splice(0).forEach(([who, signal]) => ptrace(TO_CALL, who, 0, signal));
  for (let who; (who = waitpid(-1, ptr(status), ALL | (held.length > 0 ? 1 : 0))) >= 0 && (who !== pid || (status[0] & 0xff) === 0x7f); ) {
    if (who === 0) {
      goOn();
      continue;
    }
    if (status[0] >> 16 === 4 && isAlone) writeSync(1, BEGINS);
    if (status[0] >> 16 === 4 && process.env.DOUGH_TOUCHED) begun.add(who);
    if ((status[0] & 0xff) === 0x7f) held.push([who, status[0] >> 16 === 0 ? lookAt(who, (status[0] >> 8) & 0xff, run) : 0]);
  }
  goOn();
}

async function usualRuns(): Promise<Run[]> {
  const { programs, RUNS, writeFiles } = await import("./usual-runs.ts");
  await writeFiles(work);
  return [...RUNS, ...(process.env.REPOSITORY ? programs(process.env.REPOSITORY) : [])].sort((a, b) => a.group - b.group);
}

/** What is traced ends with who traces it. */
async function pagesOf(run: Run): Promise<number[]> {
  const told = JSON.stringify({ ...run, env: { ...run.env, DOUGH_LOAD: trial } });
  const tracer = Bun.spawn([process.execPath, import.meta.path, host, "{}", told], { stdio: ["ignore", "pipe", "ignore"], timeout: 10 * LONGEST, killSignal: "SIGKILL" });
  let all = "", end: Timer | undefined, latest = 0;
  for await (const more of tracer.stdout) {
    clearTimeout(end);
    all += Buffer.from(more).toString();
    latest ||= performance.now() + LONGEST;
    end = setTimeout(() => tracer.kill("SIGKILL"), Math.min(all.endsWith(BEGINS) ? LONGEST : QUIET, latest - performance.now()));
  }
  clearTimeout(end);
  return (all.match(/\d+(?=,)/g) ?? []).map(Number);
}

/** See `takeWhatWasAdded` and `rewrite` in image.ts. */
async function tryOutOwn(before: Buffer): Promise<void> {
  const all = readFileSync(trial), time = Number(all.readBigUInt64LE(all.length - 16));
  if (Number(all.readBigUInt64LE(all.length - 64)) !== before.length || !all.subarray(0, before.length).equals(before)) return;
  utimesSync(trial, time, time);
  (await Promise.all(own.map(pagesOf))).forEach((pages, i) => pages.forEach(page => first.has(page) || first.set(page, own[i].group)));
}

if (isAlone) {
  tryOut(making);
  process.exit(0);
}
const usual = making === undefined ? await usualRuns() : [], beginning = addition ? readFileSync(addition) : Buffer.alloc(0);
writeFileSync(trial, beginning);
Bun.spawnSync(["mkfifo", signal, answer]);
const ends = [trial, signal, answer].map(path => openSync(path, "r+"));
const maker = Bun.spawn([host, ...(making?.words ?? [])], { env: { ...rest, ...(addition ? { DOUGH_LOAD: addition } : {}), DOUGH_GC_TRIAL: "1" }, stdio: ["ignore", "ignore", "inherit", 3, ...ends] });
const heard = openSync(signal, "r");
closeSync(ends[1]);
if (readSync(heard, new Uint8Array(4)) > 0) {
  usual.forEach(tryOut);
  if (own.length > 0) await tryOutOwn(beginning);
  console.error("pages in use: " + first.size);
  for (const [page, count] of users) first.set(page, Math.min(first.get(page) ?? 15, count > FEW ? PACKAGES : LATER));
  if (process.env.DOUGH_TOUCHED) writeFileSync(process.env.DOUGH_TOUCHED, [...touched].join("\n"));
  const all = new Uint8Array(Uint32Array.from([...first, [0, 0]], ([page, run]) => page * 16 + run).buffer);
  for (let at = 0; at < all.length; ) at += writeSync(ends[2], all, at);
}
const result = await maker.exited;
rmSync(work, { recursive: true });
process.exit(result);

// usage: first-calls.ts host out [host.kinds [Bun's repository]]     the functions that some usual runs call, together if the same runs call them: for -Wl,--symbol-ordering-file
// The host has been to fix-address.ts and image.ts. What is needed to start then lies together, and takes few pages. The parts .cold and .aside count for themselves.
// With out.all, the names of all, it is for DOUGH_FIRST: see compiler/first.ts. So are out.kinds, and out.texts if first-pages.ts has left out.pages.
import { dlopen, ptr } from "bun:ffi";
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, realpathSync, rmSync } from "node:fs";
import { statSync, symlinkSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname } from "node:path";
import { longerRuns, RUNS, writeFiles } from "./usual-runs.ts";

const [path, out, namesOfKinds, repository] = process.argv.slice(2);
const bytes = readFileSync(path), work = mkdtempSync(tmpdir() + "/first-"), copy = work + "/host";
await writeFiles(work);
const small = (at: number): number => Number(bytes.readBigUInt64LE(at));
const sections = Array.from({ length: bytes.readUInt16LE(60) }, (_, i) => small(40) + 64 * i);
const table = sections.find(s => bytes.readUInt32LE(s + 4) === 2)!, code = sections.find(s => (bytes[s + 8] & 4) !== 0)!;
const names = small(sections[bytes.readUInt32LE(table + 40)] + 24), from = small(code + 16), to = from + small(code + 32);
const entries = new Map<number, [name: string, first: number]>(), patterns: string[] = [], starts: [address: number, name: string][] = [];
const texts = new Map<number, number[]>(), base = small(small(32) + 16) - small(small(32) + 8);
for (let at = small(table + 24), end = at + small(table + 32); at < end; at += 24) {
  const address = small(at + 8), start = names + bytes.readUInt32LE(at), name = bytes.latin1Slice(start, bytes.indexOf(0, start)), inFile = address - from + small(code + 24);
  if (address < from && /^str\d/.test(name)) for (const page of new Set([address >> 12, (address + 40) >> 12].map(low => low & 0xfffff))) (texts.get(page) ?? texts.set(page, []).get(page)!).push(bytes.readUInt32LE(address - base + 4));
  if (address >= from && address < to) starts.push([address, name]);
  if (address < from || address >= to || name.endsWith(".cold") || entries.has(address)) continue;
  if (name.startsWith("__stencil")) patterns.push(name);
  else entries.set(address, [name, bytes[inFile]]), (bytes[inFile] = 0xcc);
}
/** Tables that have no name lie before these. */
const ends = new Set(starts.filter(([, name]) => name.startsWith("__end_")).map(([address]) => address));
/** These are entered anywhere. */
const colds = starts.sort((a, b) => a[0] - b[0]).flatMap(([address, name], i): [address: number, name: string, was: Buffer][] => {
  if (!name.endsWith(".cold") || name.startsWith("__stencil") || i + 1 === starts.length || ends.has(starts[i + 1][0])) return [];
  const part = bytes.subarray(address - from + small(code + 24), starts[i + 1][0] - from + small(code + 24)), was = Buffer.from(part);
  part.fill(0xcc);
  return [[address, name, was]];
});
writeFileSync(copy, bytes, { mode: 0o755 });
/** Meanwhile the host as it is compiles some programs, for the runs that find that. */
const later = work + "/later", longer = repository ? longerRuns(repository, work) : [], { mtime } = statSync(path);
mkdirSync(later);
const tiered = longer.filter(run => "DOUGH_PUSHY" in run.env).map(run => {
  const [program, name] = run.words, own = `${later}/${name}.js`;
  copyFileSync(program, own);
  return { ...run, words: [own, name] };
});
for (const host of [copy, later + "/host"]) for (const end of [".ahead", ".abi"]) if (existsSync(path + end)) symlinkSync(realpathSync(path + end), host + end);
function putThere(from: string): void {
  rmSync(later + "/host", { force: true });
  copyFileSync(from, later + "/host");
  utimesSync(later + "/host", mtime, mtime);
}
function isAtWork(pid: string): boolean {
  try {
    return readlinkSync(`/proc/${pid}/exe`).startsWith(later);
  } catch {
    return false;
  }
}
if (tiered.length > 0) putThere(path);
for (const { words, env } of tiered) Bun.spawnSync([later + "/host", ...words], { cwd: work, env: { HOME: later, ...env } });

const { ptrace, waitpid } = dlopen("libc.so.6", { ptrace: { args: ["i64", "i64", "u64", "u64"], returns: "u64" }, waitpid: { args: ["i32", "ptr", "i32"], returns: "i32" } }).symbols;
const [PEEK, PEEK_USER, POKE, POKE_USER, CONTINUE, SEIZE, RIP, SIGTRAP, ALL] = [1, 3, 4, 6, 7, 0x4206, 128, 5, 0x40000000];
/** Threads and children too. They end with this process. */
const OPTIONS = 2 | 4 | 8 | 16 | 64 | (1 << 20);
/** A bit for each entry in the list of runs, the highest for the first */
const called = new Map<string, bigint>(), allocated = new Map<number, bigint>(), status = new Int32Array(1);
const places = [...new Set([...RUNS, ...longer].map(run => run.nth))].sort((a, b) => b - a);
const WITH_THREADS = 4n << BigInt(places.length);
/** How many of the programs call it, and how many of the later runs */
const users = [new Map<string, number>(), new Map<string, number>()], PROGRAMS = 6.5;
let inThisRun = new Set<string>();
const inGroups = <T>(all: Map<T, bigint>): T[] => [...all].sort((a, b) => Number(b[1] - a[1])).map(([it]) => it);
const note = <T>(all: Map<T, bigint>, it: T, bit: bigint): void => void all.set(it, (all.get(it) ?? 0n) | bit);

function noteCall(name: string, bit: bigint): void {
  note(called, name, bit);
  if (bit > 1n) inThisRun.add(name);
}

/** By `struct Meta`, of the blocks that the image has not brought */
function noteKinds(who: number, bit: bigint): void {
  const memory = openSync(`/proc/${who}/mem`, "r"), blocks = new Uint32Array(4 << 18);
  try {
    [0, 2 ** 18, 3 * (2 ** 18 + 2 ** 13), 3 * 2 ** 18 + 2 ** 19].forEach((first, region) => readSync(memory, blocks, region << 20, 1 << 20, 3 * 2 ** 37 + 916 * 2 ** 20 + first * 16));
  } catch {}
  closeSync(memory);
  for (let at = 0; at < blocks.length; at += 4) if (blocks[at + 2] !== 0 && (blocks[at + 3] & (1 << 30)) === 0) note(allocated, (blocks[at + 3] & 0x7fffff) >> 7, bit);
}

function putBackCold(who: number, at: number, bit: bigint): boolean {
  let i = 0;
  for (let step = 1 << 20; step > 0; step >>= 1) if (i + step < colds.length && colds[i + step][0] <= at) i += step;
  const [address, name, was] = colds[i];
  if (at < address || at >= address + was.length) return false;
  noteCall(name, bit);
  const memory = openSync(`/proc/${who}/mem`, "r+");
  writeSync(memory, was, 0, was.length, address);
  closeSync(memory);
  return true;
}

// An image returns to these.
for (const [name] of entries.values()) if (/^(f\d+_)?(module_main_ts|stopBeforeProgram|stop|preserve)$/.test(name)) note(called, name, (2n << BigInt(places.length)) - 1n);

const ended = new Set<number>();
const processOf = (who: number): number => Number(/Tgid:\s*(\d+)/.exec(readFileSync(`/proc/${who}/status`, "latin1"))![1]);

function watch(host: string, { words, nth, env, where }: (typeof longer)[0]): void {
  /** What works for the next run comes last, and is ended with this one. */
  const own = 2n << BigInt(places.indexOf(nth)), hasHelpers = "DOUGH_PUSHY" in env, helpers = new Set<number>();
  inThisRun = new Set<string>();
  const { pid } = Bun.spawn(["/bin/sh", "-c", 'ulimit -t 30; kill -STOP $$; exec "$@"', "sh", host, ...words], { cwd: where ?? work, env: { PATH: "/usr/bin:/bin", HOME: dirname(host), TMPDIR: work, ...env }, stdio: ["ignore", "ignore", "ignore"] });
  while (!readFileSync(`/proc/${pid}/stat`, "latin1").includes(") T ")) Bun.sleepSync(1);
  ptrace(SEIZE, pid, 0, OPTIONS);
  process.kill(pid, "SIGCONT");
  for (let who; (who = waitpid(-1, ptr(status), ALL)) > 0 && (who !== pid || (status[0] & 0xff) === 0x7f); ) {
    if ((status[0] & 0xff) !== 0x7f) helpers.delete(who);
    if ((status[0] & 0xff) !== 0x7f) continue;
    const bit = ended.has(who) || (hasHelpers && processOf(who) !== pid && helpers.add(who)) ? 1n : own;
    if (status[0] >> 16 === 6 && namesOfKinds && !ended.has(who)) noteKinds(who, /^(build|check|fmt|install|lint)$/.test(words[0]) ? bit | WITH_THREADS : bit);
    const signal = status[0] >> 16 === 0 ? (status[0] >> 8) & 0xff : 0, at = signal === SIGTRAP ? Number(ptrace(PEEK_USER, who, RIP, 0)) - 1 : 0, entry = entries.get(at);
    if (entry !== undefined) {
      noteCall(entry[0], bit);
      ptrace(POKE, who, at, (ptrace(PEEK, who, at, 0) & ~0xffn) | BigInt(entry[1]));
    }
    const isOurs = entry !== undefined || (at !== 0 && putBackCold(who, at, bit));
    if (isOurs) ptrace(POKE_USER, who, RIP, at);
    ptrace(CONTINUE, who, 0, isOurs ? 0 : signal);
  }
  for (const who of helpers) ended.add(who), process.kill(who, "SIGKILL");
  const votes = users[+hasHelpers];
  if (nth === PROGRAMS && hasHelpers !== (host === copy)) for (const name of inThisRun) votes.set(name, (votes.get(name) ?? 0) + 1);
  console.log(called.size, allocated.size, ...words);
}

for (const run of [...RUNS, ...longer]) watch(copy, run);
for (let i = 0; i < 90 && readdirSync("/proc").some(isAtWork); i++) Bun.sleepSync(1000);
Bun.spawnSync(["kill", "-9", ...readdirSync("/proc").filter(isAtWork)], { stderr: "ignore" });
if (tiered.length > 0) putThere(copy);
for (const run of [...tiered, ...tiered]) watch(later + "/host", run);
rmSync(work, { recursive: true });
/** What nearly all need comes behind what every start needs. See `spare_pages`. */
const USUAL = 1n << BigInt(places.length - 1), most = users.map(all => [...all.values()].reduce((a, b) => Math.max(a, b), 1));
for (const [name, bits] of called) called.set(name, (bits / USUAL) * 2n * USUAL + (users.some((all, i) => (all.get(name) ?? 0) * 6 >= most[i] * 5) ? USUAL : 0n) + (bits % USUAL));
const ordered = inGroups(called), usual = ordered.filter(name => called.get(name)! >= USUAL).length;
writeFileSync(out, [...ordered.slice(0, usual), "usual_ends", ...ordered.slice(usual), ...patterns].join("\n"));
writeFileSync(out + ".all", [...entries.values()].map(([name]) => name).filter(name => !name.includes(".")).join("\n"));
const lines = (file: string): string[] => readFileSync(file, "utf8").split("\n");
if (namesOfKinds) {
  const all = lines(namesOfKinds), alike = Map.groupBy(all, line => line.split("\t")[0]), named = (kind: number): string => (name => (alike.get(name)!.length > 1 ? all[kind] : name))((all[kind] ?? "").split("\t")[0]);
  const [first, rest] = [true, false].map(is => inGroups(allocated).filter(kind => allocated.get(kind)! >= WITH_THREADS === is && all[kind]).map(named));
  writeFileSync(out + ".kinds", [...first, "-", ...rest].join("\n"));
}
if (existsSync(out + ".pages")) writeFileSync(out + ".texts", [...new Set(lines(out + ".pages").flatMap(page => texts.get(Number(BigInt(page) & 0xfffffn)) ?? []))].filter(Boolean).join("\n"));
process.exit(0);

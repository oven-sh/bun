// usage: written-pages.ts host     for image.ts: the pages that usual runs write, for lib/written.ts. The host has an image of itself. A wrong answer does no harm.
import { dlopen, ptr } from "bun:ffi";
import { closeSync, mkdtempSync, openSync, readFileSync, readSync, realpathSync, rmSync, statSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { RUNS, writeFiles } from "./usual-runs.ts";

const host = realpathSync(process.argv[2]), work = mkdtempSync(tmpdir() + "/written-");
const { ptrace, waitpid, ioctl } = dlopen("libc.so.6", {
  ptrace: { args: ["i64", "i64", "u64", "u64"], returns: "u64" },
  waitpid: { args: ["i32", "ptr", "i32"], returns: "i32" },
  ioctl: { args: ["i32", "u64", "ptr"], returns: "i32" },
}).symbols;
const [PEEK_USER, CONTINUE, TO_CALL, SEIZE, EXECS, ENDS, CALL, SIGALTSTACK, AT_CALL, PAGEMAP_SCAN, ROOM] = [3, 7, 24, 0x4206, 4, 6, 120, 131n, 0x85, 0xc0606610, 8191];
const [IS_FILE, IS_THERE, IS_ZERO] = [4n, 8n, 32n];
const status = new Int32Array(1), found = new BigUint64Array(3 << 14);

function wordsAt(at: number, count: number): number[] {
  const file = openSync(host, "r"), words = new BigUint64Array(count);
  readSync(file, words, 0, count * 8, at);
  closeSync(file);
  return Array.from(words, Number);
}

/** By `struct Seal` and `struct Image`. Further on, other threads see to it. */
const [end, size] = wordsAt(statSync(host).size - 80, 2), HEAP = 2 ** 34, LIMITS = [3 * 2 ** 16, 2 ** 22, 2 ** 28];
const used = wordsAt(end - size, 3).map(bytes => Math.ceil(bytes / 4096)), large = Math.ceil((used[0] + 16) / 512) * 512, ends = [large + 512, used[1] + 256, used[2]];
const isNear = (page: number): boolean => page < HEAP || page >= HEAP + LIMITS[2] || page - HEAP < ends[LIMITS.findIndex(limit => page - HEAP < limit)];

const parts = wordsAt(end - 32 * wordsAt(end - size + 261 * 8, 1)[0], 32768), late = parts.find((_, i) => i % 4 === 0 && (parts[i + 3] & 64) !== 0)! / 4096;

function pagesOf(pid: number, from = 0x10000n, to = 0x430000000000n): number[] {
  const map = openSync(`/proc/${pid}/pagemap`, "r");
  const question = BigUint64Array.of(96n, 0n, from, to, 0n, BigInt(ptr(found)), 1n << 14n, 0n, IS_FILE | IS_ZERO, IS_FILE | IS_ZERO | IS_THERE, 0n, IS_THERE);
  const count = ioctl(map, PAGEMAP_SCAN, ptr(question)), pages: number[] = [];
  closeSync(map);
  for (let i = 0; i < count; i++) for (let page = Number(found[3 * i] >> 12n); page < Number(found[3 * i + 1] >> 12n); page++) if (isNear(page)) pages.push(page);
  return pages;
}

/** Counted from the beginning of the context of a thread that waits */
let ofCopy: number[] | undefined;
const waits = (words: string[]): boolean => words[0].endsWith("waits.js");

function noteCopy(pid: number): void {
  const parts = [...readFileSync(`/proc/${pid}/maps`, "latin1").matchAll(/^(\w+)-(\w+) rw/gm)].map(m => [BigInt("0x" + m[1]), BigInt("0x" + m[2])]);
  const all = parts.filter(([from, to]) => to - from === 48n << 30n).map(([from, to]) => pagesOf(pid, from, to).map(page => page - Number(from >> 12n)));
  ofCopy = all.sort((one, other) => other.length - one.length)[0]?.filter(page => ofCopy?.includes(page) ?? true);
}

/** What has been written when `resume` is done */
let early: Set<number> | undefined;

/** Nothing if it has started again. */
function tryOut({ words, env }: (typeof RUNS)[0]): number[] {
  const { pid } = Bun.spawn(["/bin/sh", "-c", 'kill -STOP $$; exec "$@"', "sh", host, ...words], { cwd: work, env: { PATH: "/usr/bin:/bin", HOME: work, ...env }, stdio: ["ignore", "ignore", "ignore"] });
  while (!readFileSync(`/proc/${pid}/stat`, "latin1").includes(") T ")) Bun.sleepSync(1);
  ptrace(SEIZE, pid, 0, 1 | (1 << EXECS) | (1 << ENDS) | (1 << 20));
  process.kill(pid, "SIGCONT");
  let pages: number[] = [];
  for (let starts = 0; waitpid(pid, ptr(status), 0) > 0 && (status[0] & 0xff) === 0x7f; ) {
    if (status[0] >> 16 === EXECS) starts++;
    if (status[0] >> 16 === ENDS && starts === 1) pages = pagesOf(pid);
    if (status[0] >> 16 === ENDS && waits(words)) noteCopy(pid);
    if (status[0] >> 8 === AT_CALL && starts === 1 && ptrace(PEEK_USER, pid, CALL, 0) === SIGALTSTACK) early ??= new Set(pagesOf(pid));
    ptrace(early ? CONTINUE : TO_CALL, pid, 0, status[0] >> 16 === 0 && status[0] >> 8 !== AT_CALL ? status[0] >> 8 : 0);
  }
  return pages;
}

const lists = new Map<string, Set<number>>();
await writeFiles(work);
for (const run of [...RUNS, ...RUNS].filter(run => run.words[0] !== "registry.js")) {
  const pages = new Set(tryOut(run)).difference(early ?? new Set());
  for (const name of pages.size > 0 && !waits(run.words) ? ["*", run.words[0] === "c.js" ? ".c" : /\.m?js$/.test(run.words[0]) ? "" : run.words[0]] : []) lists.set(name, lists.get(name)?.intersection(pages) ?? pages);
}
rmSync(work, { recursive: true });

/** The list without a name is for all that run JavaScript. */
const [ofAll, ofPrograms] = ["*", ""].map(name => lists.get(name) ?? new Set<number>());
const heads: bigint[] = [], stretches: bigint[] = [], forCopies: bigint[] = [];
const add = (to: bigint[], pages: number[]): void => pages.forEach((page, i) => void (page === pages[i - 1] + 1 ? to[to.length - 1]++ : to.push((BigInt(page) << 12n) | 1n)));
add(forCopies, ofCopy ?? []);
for (const [name, all] of lists) {
  const runsProgram = name !== "" && ofPrograms.difference(all).size < ofPrograms.size / 10, first = 64 + stretches.length;
  const pages = [...(name === "*" ? all : all.difference(runsProgram ? ofPrograms : ofAll))].sort((a, b) => a - b);
  add(stretches, pages);
  const fillsMuch = [...all].filter(page => page - HEAP >= large && page - HEAP < ends[0]).length >= 100;
  const hash = [...name].reduce((sum, c) => (Math.imul(sum, 31) + c.charCodeAt(0)) >>> 0, 1);
  if (heads.length === 61 || 64 + stretches.length > ROOM) stretches.length = first - 64;
  else heads.push((BigInt(hash) << 32n) | (BigInt(first) << 16n) | (fillsMuch ? 1n << 15n : 0n) | (runsProgram ? 1n << 14n : 0n) | (pages.at(-1)! >= late ? 1n << 13n : 0n) | BigInt(64 + stretches.length));
  console.error(name, pages.length);
}
writeSync(1, BigUint64Array.from([...Array.from({ length: 61 }, (_, i) => forCopies[i] ?? 0n), ...heads, ...Array<bigint>(62 - heads.length).fill(0n), ...stretches]));
process.exit(0);

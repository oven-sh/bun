import * as C from "./calls.ts";
import * as P from "./primitives.ts";

// See nucleus/README.md, "Confinement". What holds for one thread only is passed on to all by starting the program again.

const AGAIN = "DOUGH_CONFINED";
const enum May {
  Write = 2,
  Read = 4,
  List = 8,
  MakeFiles = 256,
  /** All but to execute, which is for the filter. */
  All = 0x1ffe,
}
const enum Limit {
  Time = 0,
  FileSize = 1,
  Core = 4,
  Threads = 6,
  Descriptors = 7,
  Locked = 8,
  Addresses = 9,
  Signals = 11,
}
/** What a thread reserves. */
const CONTEXT = 49 * 2 ** 30;

function open(path: string, flags: u32): i32 {
  const name = Path.of(path);
  return name === null ? -22 : C.$open(-100, name, flags, 0o666);
}

function textOf(path: string, most: int = 1 << 20): string {
  const fd = open(path, 0), bytes = new Uint8Array(most);
  let size = 0;
  for (let more = C.$read(fd, bytes); more > 0; more = C.$read(fd, bytes.subarray(size))) size += more;
  C.$close(fd);
  return $decodeUtf8(bytes.subarray(0, size));
}

/** What is not there is no matter. */
function allow(rules: i32, path: string, isTree: boolean, more: u32 = 0): void {
  const fd = open(path, 0o10000000), status = new BigInt64Array(18);
  if (fd < 0) return;
  C.$describe(fd, Path.of("")!, status, 0x1000);
  const kind = status[3] & 0o170000n, isHarmless = kind === 0o100000n || ["/dev/null", "/dev/zero", "/dev/urandom"].includes(path);
  if (kind === 0o40000n && isTree) C.$addRule(rules, 1, new Uint32Array([path.endsWith("/") ? May.List : May.List | May.Read | more, 0, fd]), 0);
  else if (isHarmless) C.$addRule(rules, 1, new Uint32Array([May.Read, 0, fd]), 0);
  C.$close(fd);
}

function limit(what: Limit, most: number): boolean {
  const now = new BigUint64Array(2);
  if (C.$getLimit(0, what, 0, now) < 0) return false;
  now[0] = now[1] = now[1] < u64(most) ? now[1] : u64(most);
  return C.$setLimit(0, what, now, 0) === 0;
}

function keepOnly(all: i32[], nothing: i32): boolean {
  for (let fd: i32 = 0; fd < 3; fd++) if ($sizeOfTerminal(fd) >= 0 && C.$duplicateTo(nothing, fd) < 0) return false;
  return C.$closeOnExecute(3, 4294967295, 4) === 0 && all.every((fd, i) => C.$duplicateTo(fd, (3 + i) | 0) >= 0);
}

/** If there is not enough for all, the system ends this process first, and those that it starts. */
export function yieldMemory(): boolean {
  const score = open("/proc/self/oom_score_adj", 1), written = C.$write(score, new Uint8Array([49, 48, 48, 48]));
  C.$close(score);
  return written > 0;
}

function stepBack(seconds: u32, then: () => void): void {
  const addresses = parseInt(textOf("/proc/self/statm", 256)) * P.$bytesInPage(), threads = parseInt(textOf("/proc/loadavg", 256).split("/").at(1) ?? "");
  const signals = parseInt(textOf("/proc/self/status", 8192).split("SigQ:").at(1) ?? "");
  if (!(addresses > 0 && threads > 0 && signals >= 0 && seconds > 0) || !yieldMemory()) return;
  const isLimited =
    limit(Limit.Time, seconds) && limit(Limit.FileSize, 2 ** 30) && limit(Limit.Core, 0) && limit(Limit.Threads, threads * 2 + 1024) &&
    limit(Limit.Descriptors, 4096) && limit(Limit.Locked, 0) && limit(Limit.Addresses, addresses + 64 * CONTEXT) && limit(Limit.Signals, signals * 2 + 1024);
  if (isLimited && C.$setCapabilities(new Uint32Array([0x20080522, 0]), new Uint32Array(6)) === 0 && C.$gainNothing(38, 1) === 0) then();
}

/** A file of `/proc` that nobody has open may be another one the next time. */
function hold(path: string): i32 {
  const first = open(path, 0o12000000), held = C.$control(first, 0, 96);
  C.$close(first);
  return held;
}

function startAgain(files: string[], trees: string[], reports: string[], seconds: u32, kept: i32[]): void {
  const loaded = textOf("/proc/self/maps").split("\n").filter(line => line.includes(" /")).map(line => line.slice(line.indexOf(" /") + 1));
  const rules = C.$newRules(new BigUint64Array([u64(May.All)]), 8, 0);
  if (rules < 0) return;
  const held = files.filter(path => path.startsWith("/proc/")).map<i32>(path => hold(path));
  for (const path of [...loaded, "/etc/ld.so.cache", ...files]) allow(rules, path, false);
  for (const path of trees) allow(rules, path, true);
  const args = new Strings(process.argv.slice(1)), variables = new Strings([...environment(), AGAIN + "=1", "DOUGH_THREADS=8"]);
  const opened = reports.map<i32>(path => C.$control(open(path, 0o1101), 0, 64)), nothing = open("/dev/null", 2);
  for (const fd of kept) opened.push(C.$control(fd, 0, 64));
  stepBack(seconds, () => void (C.$obey(rules, 0) === 0 && keepOnly(opened, nothing) && held.every(fd => fd < 0 || C.$control(fd, 0, 96) >= 0) && C.$execute(Path.of("/proc/self/exe")!, args, variables)));
}

/** The program starts again and gets here once more. `reports[i]` is then open for writing as descriptor `3 + i`, and `kept` are the next. In a tree with `/` at the end directories can be listed, and no more. */
export function confine(files: string[], trees: string[], reports: string[], seconds: u32, bytes: int, kept: i32[] = []): boolean {
  if (getenv(AGAIN) !== undefined) return open("/", 0o200000) === -13 && P.$confine(seconds, u64(bytes), -1);
  startAgain(files, trees, reports, seconds, kept);
  return false;
}

// ── shadows ──

/** Those that have not been reaped, so that their numbers are nobody else's */
const shadows: i32[] = [];

function namesIn(directory: string): string[] {
  const fd = open(directory, 0o200000), bytes = new Uint8Array(32768), names: string[] = [];
  for (let n = C.$entries(fd, bytes); n > 0; n = C.$entries(fd, bytes)) {
    for (let at = 0; at < n; at += load16(bytes, at + 16)) names.push($decodeUtf8(bytes.subarray(at + 19, bytes.indexOf(0, at + 19))));
  }
  C.$close(fd);
  return names.filter(name => name !== "." && name !== "..");
}

function moveTo(number: i32, made: Own<Descriptor | Errno>): boolean {
  if (typeof made === "number") return false;
  using it = made;
  return C.$duplicateTo(it.number, number) >= 0;
}

function after(word: string, text: string): string {
  return text.slice(text.indexOf(word) + word.length).trimStart();
}

/** A file that is being read is opened again. What an NFS client has open it does not remove. */
function reopen(fd: i32, flags: int): boolean {
  const system = new BigInt64Array(15);
  const again = (flags & 3) === 1 || C.$describeSystem(fd, system) < 0 || system[0] === 0x6969n ? -1 : open("/proc/self/fd/" + fd, (flags & 0o10000000) >>> 0);
  if (again < 0) return false;
  C.seek(again, Math.max(int(C.seek(fd, 0, 1)), 0), 0);
  const isDone = C.$duplicateTo(again, fd) >= 0;
  C.$close(again);
  return isDone;
}

/** Afterwards the numbers stand for something similar that no other process has. */
function replaceDescriptors(kept: i32[], nothing: i32): boolean {
  const all = namesIn("/proc/self/fd").map<i32>(name => Number(name) | 0), status = new BigInt64Array(18), target = new Uint8Array(32);
  const bells = new Map<string, i32>(), polls = new Map<i32, string>(), silent = new Set<i32>();
  for (const fd of all) {
    if (kept.includes(fd) || C.$describe(fd, Path.of("")!, status, 0x1000) < 0) continue;
    const kind = status[3] & 0o170000n, flags = C.$flagsOf(fd, 3), waits = (flags & 0o4000) >>> 0;
    // The files by which the kernel tells something have no size, and some are used up by reading.
    if ((kind === 0o100000n ? status[6] > 0n : kind === 0o40000n) && reopen(fd, flags)) continue;
    const what = kind !== 0n ? "" : $decodeUtf8(target.subarray(0, Math.max(C.$readLink(-100, Path.of("/proc/self/fd/" + fd)!, target), 0)));
    const about = what === "" ? "" : textOf("/proc/self/fdinfo/" + fd, 65536), same = bells.get(after("eventfd-id:", about));
    let isReplaced = false;
    if (what.endsWith("[eventpoll]")) isReplaced = moveTo(fd, C.newPoll(0o2000000));
    if (what.endsWith("[eventpoll]")) polls.set(fd, about);
    if (what.endsWith("[timerfd]")) isReplaced = moveTo(fd, C.newTimer(1, waits));
    if (what.endsWith("[signalfd]")) isReplaced = moveTo(fd, C.newSignals(-1, new BigUint64Array(1), 8, waits));
    if (what.endsWith("[eventfd]")) isReplaced = same !== undefined ? C.$duplicateTo(same, fd) >= 0 : moveTo(fd, C.newEvent(1, waits));
    if (what.endsWith("[eventfd]")) bells.set(after("eventfd-id:", about), fd);
    if (isReplaced) silent.add(fd);
    else if (C.$duplicateTo(nothing, fd) < 0) return false;
  }
  for (const [poll, about] of polls) {
    for (const line of about.split("tfd:").slice(1)) {
      const data = after("data:", line).split(" ")[0].padStart(16, "0"), words = [after("events:", line), data.slice(8), data.slice(0, 8)];
      if (silent.has(parseInt(line) | 0)) C.$changePoll(poll, 1, parseInt(line) | 0, new Uint32Array(words.map<u32>(word => parseInt(word, 16) >>> 0)));
    }
  }
  return all.length > 0;
}

/** Which copy this is, from 1 on. The process itself gets 0, when they hold nothing but what they are to keep. */
function makeCopy(kept: i32[], hasTime: boolean, nothing: i32): i32 {
  const ends = new Int32Array(2), word = new Uint8Array(1);
  if (C.$pipe(ends, 0o2000000) < 0) return -1;
  const pid = $fork(true);
  if (pid === 0) {
    const isApart = hasTime ? C.$newSession() > 0 : C.$newGroupOfProcesses() === 0;
    if (!isApart || !replaceDescriptors([...kept, ends[1], nothing], nothing)) C.$exit(0);
  }
  C.$close(ends[1]);
  while (pid > 0 && C.$read(ends[0], word) === -4);
  C.$close(ends[0]);
  return pid;
}

const ABOUT_THE_MACHINE = "dev/null dev/zero dev/urandom proc/cpuinfo proc/meminfo proc/stat proc/loadavg proc/uptime proc/self/stat proc/self/statm proc/self/status";
const LONGEST_MAP = 1 << 20;

function sharesMemory(): boolean {
  const map = textOf("/proc/self/maps", LONGEST_MAP);
  return map.length === 0 || map.length === LONGEST_MAP || map.split("\n").some(line => line.charAt(line.indexOf(" ") + 4) === "s");
}

const GROUPS = "/sys/fs/cgroup";

function controlGroup(): string {
  return GROUPS + after("0::", textOf("/proc/self/cgroup", 4096)).split("\n")[0];
}

function processorsAllowed(): int {
  const digits = [...after("Cpus_allowed:", textOf("/proc/self/status", 8192)).split("\n")[0]].map(c => parseInt(c, 16) | 0);
  return digits.reduce<int>((n, d) => n + (d & 1) + ((d >> 1) & 1) + ((d >> 2) & 1) + ((d >> 3) & 1), 0);
}

/** The time of how many processors the group may take, if that is less than there is. Then it is of no use to come last. */
export function ration(): number {
  const quota = textOf(controlGroup() + "/cpu.max", 64), old = GROUPS + "/cpu/cpu.cfs_";
  const share = quota !== "" ? parseInt(quota) / parseInt(after(" ", quota)) : parseInt(textOf(old + "quota_us", 64)) / parseInt(textOf(old + "period_us", 64));
  return share > 0 && share < processorsAllowed() ? share : Infinity;
}

export function processorsAtHand(): int {
  const share = ration();
  return share < Infinity ? Math.max(share | 0, 1) : processorsAllowed();
}

/** By the limits of that group and of those above it */
function roomIn(group: string, top: string, most: string, used: string, all: string): number {
  let least = Infinity;
  for (; group.length >= top.length; group = group.slice(0, group.lastIndexOf("/"))) {
    const room = parseInt(textOf(group + most, 64)) - parseInt(textOf(group + used, 64));
    if (room !== room) continue;
    const told = textOf(group + "/memory.stat", 8192), files = (kind: string): number => parseInt(told.split("\n" + all + kind + "_file ").at(1) ?? "") || 0;
    least = Math.min(least, room + files("inactive") + files("active") / 2);
  }
  return least;
}

/** In bytes: what can be had without taking it from anybody */
export function memoryAtHand(): number {
  const old = GROUPS + "/memory", inOld = textOf("/proc/self/cgroup", 4096).split(":memory:").at(1)?.split("\n")[0];
  const room = inOld === undefined
    ? roomIn(controlGroup(), GROUPS, "/memory.max", "/memory.current", "")
    : roomIn(old + inOld, old, "/memory.limit_in_bytes", "/memory.usage_in_bytes", "total_");
  return Math.min(parseInt(after("MemAvailable:", textOf("/proc/meminfo", 4096))) * 1024, room);
}

/** The system may share the processors out by session. It takes such a wish once in a tenth of a second. */
function yieldToOthers(): void {
  const fd = open("/proc/self/autogroup", 1);
  for (let left = 16; fd >= 0 && C.$write(fd, new Uint8Array([49, 57])) === -11 && --left > 0; ) sleep(130);
  C.$close(fd);
}

function obey(own: string): boolean {
  const rules = C.$newRules(new BigUint64Array([u64(May.All)]), 8, 0);
  if (rules < 0) return false;
  for (const name of namesIn("/")) if (!["dev", "proc", "sys"].includes(name)) allow(rules, "/" + name, true);
  for (const name of ABOUT_THE_MACHINE.split(" ")) {
    hold("/" + name);
    allow(rules, "/" + name, false);
  }
  allow(rules, "/", true);
  allow(rules, own, true, May.Write | May.MakeFiles);
  const isDone = C.$obey(rules, 0) === 0;
  C.$close(rules);
  return isDone;
}

/**
 * A copy of the process that goes on from here, and of which nothing is noticed outside. It gets 1, has the descriptors `kept`, and can make files in `own`.
 * The process itself gets 0, or -1 if there is none. `isIdle`: it only runs when nothing else does. `hasTime`: it also lets other programs go first.
 */
export function castShadow(kept: i32[], own: string, seconds: u32, isIdle: boolean, hasTime: boolean): int {
  const first = open("/dev/null", 2), nothing = C.$control(first, 0, 48);
  C.$close(first);
  if (nothing < 0) return -1;
  tentatively(() => true);
  const pid = makeCopy(kept, hasTime, nothing);
  if (pid !== 0) {
    C.$close(nothing);
    if (pid > 0) shadows.push(pid);
    $setLent(shadows.length > 0);
    return pid > 0 ? 0 : -1;
  }
  $leaveOpen(Descriptor.$own(nothing));
  const room = memoryAtHand() / 4;
  const used = parseInt(after(" ", textOf("/proc/self/statm", 256))) * P.$bytesInPage();
  let hasSteppedBack = false;
  if (C.setPriority(0, 0, Math.max(25 - C.getPriority(0, 0), 5) | 0) === 0 && room > used && !sharesMemory()) stepBack(seconds, () => void (hasSteppedBack = true));
  if (!hasSteppedBack) C.$exit(0);
  if (hasTime) yieldToOthers();
  if (isIdle && C.schedule(0, 5, new Int32Array(1)) < 0) C.$exit(0);
  if (!obey(own) || !P.$confine(seconds, u64(Math.trunc(used + room)), nothing)) C.$exit(0);
  return 1;
}

let helper: i32 = 0;

/** Like `afterwards`, for a program that goes on, and that is not to hear of it. One at a time. */
export function meanwhile(seconds: u8, body: () => void): void {
  const pid = helper > 0 ? helper : $fork(true);
  helper = pid;
  if (pid !== 0) return;
  C.$closeRange(0, 2147483646, 0);
  for (let i = 0; i < 3; i++) open("/dev/null", 2);
  $coverOwned(2);
  C.$newSession();
  C.$alarm(seconds);
  body();
  C.$exit(0);
}

/** Those that have ended */
export function reapShadows(): void {
  for (let pid = C.$waitForSilent(-1, 0, 1); pid > 0; pid = C.$waitForSilent(-1, 0, 1)) {
    if (pid === helper) helper = 0;
    if (shadows.includes(pid)) shadows.splice(shadows.indexOf(pid), 1);
  }
  if (shadows.length === 0) $setLent(false);
}

/** Another program would hear of them. */
export function $endShadows(): void {
  for (const pid of shadows.splice(0)) C.kill(pid, 9);
  if (helper > 0) C.kill(helper, 9);
  helper = 0;
  awaitShadows();
}

export function awaitShadows(): void {
  for (let result = 1; result > 0 || result === -4; ) result = C.$waitForSilent(-1, 0, 0);
}

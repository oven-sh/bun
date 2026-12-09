// More system calls, on numbers of descriptors. They give -errno. For what tools/from-rust/exact makes.
import { declassify, Descriptor, dieOf, getenv, hasRoomFor, heapInUse, int, latin1, Launch, Path, pathOfProgram } from "dough";
import { allowManyDescriptors, isWithThreads, pipe, replaceProcess, sleep, socketPair, sys } from "dough";
import type { Errno } from "dough";
import { processorsAtHand } from "dough";
import { Digest, Hash, Hmac, pbkdf2 } from "../crypto/hash.ts";
import { fillBySystem } from "../sys/entropy.ts";
import { exactVariables } from "../sys/exact.ts";
import { endsWithText, kept } from "./bytes.ts";
import type { Bytes } from "./bytes.ts";
import { changing, forgetWhatWasSeen } from "./foreseen.ts";
import { isHere, lend, numbered, pathOf, systemReadLink } from "./system.ts";
import { textOfUtf8 } from "./texts.ts";
import { vecOf } from "./vec.ts";
import type { Vec } from "./vec.ts";
import { aloneIfPossible, isOfPool } from "./threads.ts";

const HERE = -100;
const EINTR = 4;
const EINVAL = 22;
const O_PATH = 0o10000000;
const AT_EMPTY_PATH = 0x1000;
const DOT = Path.of(".")!;
const NOTHING = Path.of("")!;

function on(number: i32, use: (fd: Descriptor) => int): int {
  if (number !== HERE) return lend(number, use);
  const made = sys.open(HERE, DOT, O_PATH, 0);
  if (typeof made === "number") return made;
  using lent = made;
  return use(lent);
}

function below(dir: i32, name: Bytes, use: (at: Descriptor, path: Path) => int): int {
  const path = pathOf(name);
  return path === null ? -EINVAL : on(isHere(dir, name) ? HERE : dir, at => use(at, path));
}

function named(name: Bytes, use: (path: Path) => int): int {
  const path = pathOf(name);
  return path === null ? -EINVAL : use(path);
}

/** What takes the place of another file is written out at once, and tools/finish.ts is about to leave out half of an executable. */
export function systemRename(dir: i32, name: Bytes, toDir: i32, to: Bytes, flags: u32): int {
  if (endsWithText(name, ".bun-build")) systemUnlink(toDir, to, 0);
  return changing(named(name, a => named(to, b => (flags === 0 ? sys.renameFrom(dir, a, toDir, b) : sys.renameHow(dir, a, toDir, b, flags)))));
}
export const systemReadLinkAt = (dir: i32, name: Bytes, into: Bytes): int =>
  dir === HERE ? systemReadLink(name, into) : below(dir, name, (at, path) => sys.readLinkAt(at, path, into));

export function systemLink(dir: i32, name: Bytes, toDir: i32, to: Bytes, flags: i32): int {
  forgetWhatWasSeen();
  if ((flags & AT_EMPTY_PATH) === 0) return named(name, a => named(to, b => sys.linkFrom(dir, a, toDir, b, flags >>> 0)));
  return below(dir, name, (a, from) => below(toDir, to, (b, path) => sys.linkAt(a, from, b, path, flags >>> 0)));
}

export function systemUnlink(dir: i32, name: Bytes, flags: i32): int {
  if (dir !== HERE) return changing(below(dir, name, (at, path) => sys.unlinkAt(at, path, flags >>> 0)));
  return changing(named(name, path => (flags === 0 ? sys.unlink(HERE, path, 0) : sys.removeDirectory(HERE, path, 0x200))));
}

export function systemChangeMode(dir: i32, name: Bytes, mode: u32, isOfLink: boolean): int {
  if (isOfLink) return named(name, path => sys.changeModeOfLink(dir, path, mode, 0x100));
  return dir === HERE ? named(name, path => sys.changeModeOfPath(HERE, path, mode)) : below(dir, name, (at, path) => sys.changeModeAt(at, path, mode));
}

export function systemSymlink(target: Bytes, dir: i32, name: Bytes): int {
  if (dir === HERE) return changing(named(target, to => named(name, path => sys.symlink(to, HERE, path))));
  return changing(named(target, to => below(dir, name, (at, path) => sys.symlinkAt(to, at, path))));
}

export function systemChangeTimes(dir: i32, name: Bytes | null, times: Lasting<i64[]>, flags: i32): int {
  const all = new BigInt64Array(times);
  if (name === null) return on(dir, fd => sys.changeTimesOfLink(fd, NOTHING, all, 0x1000));
  return below(dir, name, (at, path) => sys.changeTimesOfLink(at, path, all, flags >>> 0));
}

export function systemOpenHow(dir: i32, name: Bytes, flags: u64, mode: u64, resolve: u64): int {
  const how = new BigUint64Array([flags | 0o2000000n, mode, resolve]);
  if ((flags & 64n) !== 0n) forgetWhatWasSeen();
  if (dir === HERE) return named(name, path => numbered(sys.openHow(HERE, path, how, 24)));
  return below(dir, name, (at, path) => numbered(sys.openBelow(at, path, how, 24)));
}

export const systemChangeModeOf = (number: i32, mode: u32): int => on(number, fd => sys.changeMode(fd, mode));
export const systemChangeOwnerOf = (number: i32, user: u32, group: u32): int =>
  on(number, fd => sys.changeOwnerOf(fd.number, user | 0, group | 0));
export const systemResize = (number: i32, length: i64): int => on(number, fd => sys.resize(fd, int(length)));
export const systemReserve = (number: i32, at: i64, length: i64): int => on(number, fd => sys.reserve(fd, 0, int(at), int(length)));
export const systemAttributes = (number: i32, into: Bytes): int => on(number, fd => sys.namesOfAttributes(fd, into));
export const systemAttribute = (number: i32, name: Bytes, into: Bytes): int => below(number, name, (fd, path) => sys.attribute(fd, path, into));
export const systemDirectoryInto = (into: Bytes): int => sys.workingDirectory(into);
export const systemFlush = (number: i32): int => on(number, fd => sys.flush(fd));
export const systemLock = (number: i32, how: i32): int => on(number, fd => sys.lockWhole(fd, how >>> 0));
export const systemFlags = (number: i32): int => on(number, fd => sys.getFlags(fd, 3));
export const systemSetFlags = (number: i32, flags: int): int => on(number, fd => sys.setFlags(fd, 4, flags >>> 0));
export const systemDuplicate = (number: i32, least: i32): int => on(number, fd => numbered(sys.duplicate(fd.number, 1030, least)));
export const systemClone = (to: i32, from: i32): int => on(to, a => on(from, b => sys.cloneFile(a, 0x40049409, b)));
export const systemCopyRest = (from: i32, to: i32, count: usize): int => on(from, a => on(to, b => sys.copyRest(a, 0, b, 0, count, 0)));
export const systemSendRest = (to: i32, from: i32, count: usize): int => on(to, a => on(from, b => sys.sendRest(a, b, 0, count)));
export const systemReceive = (number: i32, into: Bytes, flags: i32): int => on(number, fd => sys.receive(fd, into, flags >>> 0));
export const systemSend = (number: i32, bytes: Bytes, flags: i32): int => on(number, fd => sys.send(fd, bytes, flags >>> 0));
export const systemReadNow = (number: i32, into: Bytes): int => on(number, fd => sys.readAndSkip(fd, into, -1, 0, 8));
export const systemWriteNow = (number: i32, bytes: Bytes): int => on(number, fd => sys.writeWithoutWaiting(fd, bytes, -1, 0, 8));
export const systemSetOption = (number: i32, level: i32, name: i32, value: i32): int =>
  on(number, fd => sys.setOption(fd, level & 255, name & 255, value));
export const systemSetMask = (mask: u32): u32 => Math.max(sys.setMask(mask), 0);
export const systemKill = (pid: i32, signal: i32): int => sys.kill(pid, signal & 255);
export const systemDieOf = (signal: i32): never => dieOf(signal >= 1 && signal <= 64 ? signal : 6, sys.processNumber());
export const systemHasRoom = (bytes: usize): boolean => hasRoomFor(bytes);

/** NOSYS, NOTSUP, PERM, ACCES and INVAL: the kernel is old, or a filter is in the way. */
const isRefusal = (result: int): boolean => result === -38 || result === -95 || result === -1 || result === -13 || result === -22;
const HERALDS = 256;
/** Children, and then the timers that can be read now and then in place of descriptors that can be when they have ended */
const heralds: PerThread<Inline<Int32Array, 512>> = new Int32Array(512);
let hasHeralds: PerThread<boolean> = false;

const windUp = (timer: i32): int => lend(timer, fd => sys.setTimer(fd, 0, new BigInt64Array([0n, 0n, 0n, 2000000n])));

export function systemOpenProcess(pid: i32): int {
  const handle = numbered(sys.openProcess(pid));
  if (!isRefusal(handle) || pid === sys.parentNumber()) return handle;
  const timer = numbered(sys.newTimer(1, 0o4000));
  if (timer < 0) return handle;
  const reused = heralds.indexOf(timer, HERALDS) - HERALDS, at = reused >= 0 ? reused : heralds.subarray(0, HERALDS).indexOf(0);
  if (at < 0) return Descriptor.close(timer), handle;
  hasHeralds = true;
  heralds[at] = pid;
  heralds[HERALDS + at] = timer;
  windUp(timer);
  return timer;
}

export const systemProcessors = (): i32 => processorsAtHand() | 0;
export function systemMemory(): usize {
  const all = new BigInt64Array(14);
  sys.describeMachine(all);
  return int(((all[4] * (all[13] & 0xffffffffn)) & 0x7fffffffffffn));
}
export const systemProcessNumber = (): i32 => sys.processNumber();
export const systemParentNumber = (): i32 => sys.parentNumber();
export const systemGroupNumber = (): i32 => sys.groupNumber();
export const systemAdoptOrphans = (yes: boolean): int => sys.adoptOrphans(36, yes ? 1 : 0);
/** SIGIO ends the process when the other end is closed. 0 if it is already. */
export function systemEndWithPeer(number: i32): int {
  return lend(number, fd => sys.announceTo(fd, 8, Math.max(sys.processNumber(), 1)) || sys.announceChanges(fd, 4, 0o24000) || sys.read(fd, new Uint8Array(1)));
}
export const systemEndWithParent = (yes: boolean): int => sys.endWithParent(1, yes ? 9 : 0);

export function systemGroupOfTerminal(): i32 {
  const group = new Int32Array(1);
  return sys.groupOfTerminal(0, 0x540f, group) < 0 ? -1 : group[0];
}

/** Who is in the background would be stopped. */
export function systemGiveTerminal(group: i32): void {
  const output = new BigUint64Array([1n << 21n]);
  sys.maskSignals(0, output, 0, 8);
  sys.giveTerminal(0, 0x5410, new Int32Array([group]));
  sys.maskSignals(1, output, 0, 8);
}

export const systemUser = (): u32 => int(sys.user() & 0xffffffffn);
export const systemGroup = (): u32 => int(sys.group() & 0xffffffffn);
export const systemRandom = (into: Bytes): void => void fillBySystem(into);

export const allowManyFiles = (): void => allowManyDescriptors();

export function systemLimit(of: u8, isHard: boolean): u64 {
  const both = new BigUint64Array(2);
  return of <= 11 && sys.getLimit(0, of, 0, both) === 0 ? both[isHard ? 1 : 0] : 0n;
}

export function systemMemoryFile(name: Bytes, flags: u32): int {
  const path = pathOf(name);
  return path === null ? -EINVAL : numbered(sys.newMemoryFile(path, flags));
}

function bothNumbered(made: Own<[Descriptor, Descriptor] | Errno>): [i32, i32] {
  if (typeof made === "number") return [made, made];
  const [a, b] = made;
  return [numbered(a), numbered(b)];
}

export const systemPipe = (): [i32, i32] => bothNumbered(pipe(0));
export const systemSocketPair = (type: i32): [i32, i32] => bothNumbered(socketPair(type >>> 0));

/** `struct utsname` */
export function systemKernel(): Bytes {
  const all = new Uint8Array(390);
  sys.describeKernel(all);
  return kept(all);
}

export const systemNewWatcher = (): int => numbered(sys.newWatcher(0));
export const systemNewEvent = (count: u32): int => numbered(sys.newEvent(count, 0));

export function systemWatch(watcher: i32, name: Bytes, events: u32): int {
  const path = pathOf(name);
  return path === null ? -EINVAL : Descriptor.lend(watcher, fd => sys.watch(fd, path, events));
}

export function systemStartAgain(words: Lasting<Bytes[]>, more: Lasting<Bytes[]>, kept: i32): int {
  const channel = Math.max(Number(getenv("NODE_CHANNEL_FD")) | 0, 0);
  const variables = exactVariables().concat(more.map(it => latin1(it)));
  const texts = words.map(textOfUtf8), handsOver = texts.some(word => word.startsWith("--aot-graph-fd=") || word.startsWith("--aot-checked="));
  return signals.restartBy(() => replaceProcess(pathOfProgram(), texts, variables, [channel, Math.max(kept, 0)], true, !handsOver));
}

export const signals = {
  number: (): i32 => -1,
  look: (): void => {},
  /** A script is being interrupted. */
  wait: false,
  restartBy: (run: () => int): int => run(),
  handle: (signal: i32, handler: Own<(signal: u8) => void> | null): void => {},
};
export function handleSignal(signal: i32, handler: Own<(signal: u8) => void> | null): void {
  if (!isOfPool()) aloneIfPossible(() => signals.handle(signal, handler));
}
export const forgetSignal = (signal: i32): void => handleSignal(signal, null);

function numberOfSignals(): i32 {
  if (isWithThreads()) return -1;
  return signals.wait ? -1 : signals.number();
}
function lookForSignals(): void {
  if (!isWithThreads()) signals.look();
}

export const nap = (nanoseconds: int): void => sleep(nanoseconds / 1e6);

/** What has happened to a descriptor, or -errno. `found` gets it for each. */
export function systemPoll(numbers: Lasting<i32[]>, wanted: Lasting<i16[]>, found: Lasting<i16[]>, ms: i32): int {
  "use alone";
  "use among threads";
  const rows = new Int32Array(numbers.length * 2 + 2);
  for (let i = 0; i < numbers.length; i++) ((rows[i * 2] = numbers[i]), (rows[i * 2 + 1] = wanted[i] & 0xffff));
  rows.set([numberOfSignals(), 1], numbers.length * 2);
  const count = sys.pollNumbers(rows, ms);
  for (let i = 0; i < numbers.length; i++) found[i] = rows[i * 2 + 1] >> 16;
  if (rows[rows.length - 1] >> 16 === 0) return count;
  lookForSignals();
  return -EINTR;
}

/** `sources` has what the new process gets for each of its numbers. */
export function systemStart(
  path: Bytes,
  words: Lasting<Bytes[]>,
  variables: Lasting<Bytes[]>,
  dir: Bytes,
  sources: Lasting<i32[]>,
  how: [boolean, i32, i32, boolean, u8],
): int {
  forgetWhatWasSeen();
  using plan = new Launch();
  for (const number of sources) plan.share(number);
  const [isDetached, user, group, leadsGroup, lastSignal] = how;
  plan.leadsGroup = leadsGroup;
  if (lastSignal > 0) plan.lastSignal = lastSignal;
  return plan.start(latin1(path), words.map(latin1), variables.map(latin1), latin1(dir), { isDetached, user, group }, true);
}

let ending: PerThread<i32> = 0;
export function systemWait(pid: i32, options: u32): int {
  const told = new Int32Array(1), usage = new BigInt64Array(18);
  let result = sys.waitForNumber(pid, told, hasHeralds ? options | 1 : options, usage);
  for (; result === 0 && (options & 1) === 0; result = sys.waitForNumber(pid, told, options | 1, usage)) systemPoll([], [], [], 2);
  ending = told[0];
  for (let i = 0; hasHeralds && i < HERALDS; i++) {
    if (result === 0 && heralds[i] === pid) windUp(heralds[HERALDS + i]);
    else if (result > 0 && heralds[i] === result && (told[0] & 255) !== 127) heralds[i] = heralds[HERALDS + i] = 0;
  }
  return result;
}
export const systemEnding = (): i32 => ending;

export function systemFigures(): Pinned<Vec<usize>> {
  const usage = new BigInt64Array(18);
  sys.usage(0, usage);
  const time = (at: int): usize => int(usage[at] * 1000n + usage[at + 1] / 1000n);
  const [peak, heap] = [int(usage[4] * 1024n), heapInUse()];
  return vecOf<usize>([performance.now() >>> 0, time(0), time(2), peak, peak, heap, heap, int(usage[9])]);
}

export class Hashing {
  readonly state: Hash;

  constructor(how: Digest) {
    this.state = new Hash(how);
  }

  clone(): Hashing {
    const it = new Hashing(this.state.how);
    it.state.assign(this.state);
    return it;
  }
}

const DIGESTS = new Map<string, Digest>([
  ["MD5", Digest.Md5],
  ["SHA1", Digest.Sha1],
  ["SHA256", Digest.Sha256],
  ["SHA384", Digest.Sha384],
  ["SHA512", Digest.Sha512],
  ["SHA512_256", Digest.Sha512_256],
]);
export const newHashing = (how: string): Hashing => new Hashing(DIGESTS.get(how)!);

export function authenticate(how: string, key: Bytes, data: Bytes, into: Bytes): usize {
  const mac = new Hmac(DIGESTS.get(how)!, key);
  mac.update(data);
  const all = declassify(mac.finish());
  into.set(all);
  return all.length;
}

export function stretch(how: string, password: Bytes, salt: Bytes, count: u32, into: Bytes): void {
  const all: Secret<Uint8Array> = new Uint8Array(into.length);
  pbkdf2(DIGESTS.get(how)!, password, salt, count, all);
  into.set(declassify(all));
}

export const feed = (to: Hashing, bytes: Bytes): void => to.state.update(bytes);
export const finishHashing = (it: Hashing, into: Bytes): void => into.set(declassify(it.state.finish()));

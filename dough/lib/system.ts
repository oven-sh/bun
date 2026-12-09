import * as C from "./calls.ts";
import { me } from "./common.ts";
import * as P from "./primitives.ts";
import { texts3 } from "./sum.ts";

export class SystemError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly errno: int,
    readonly syscall: string,
    readonly path: string | undefined,
    readonly dest: string | undefined,
  ) {
    super(message);
  }
}

const ERRORS =
  "|EPERM: operation not permitted|ENOENT: no such file or directory|ESRCH: no such process|EINTR: interrupted system call" +
  "|EIO: i/o error|ENXIO: no such device or address|E2BIG: argument list too long|ENOEXEC|EBADF: bad file descriptor|ECHILD" +
  "|EAGAIN: resource temporarily unavailable|ENOMEM: not enough memory|EACCES: permission denied" +
  "|EFAULT: bad address in system call argument|ENOTBLK|EBUSY: resource busy or locked|EEXIST: file already exists" +
  "|EXDEV: cross-device link not permitted|ENODEV: no such device|ENOTDIR: not a directory|EISDIR: illegal operation on a directory" +
  "|EINVAL: invalid argument|ENFILE: file table overflow|EMFILE: too many open files|ENOTTY: inappropriate ioctl for device" +
  "|ETXTBSY: text file is busy|EFBIG: file too large|ENOSPC: no space left on device|ESPIPE: invalid seek|EROFS: read-only file system" +
  "|EMLINK: too many links|EPIPE: broken pipe|EDOM|ERANGE: result too large|EDEADLK|ENAMETOOLONG: name too long|ENOLCK" +
  "|ENOSYS: function not implemented|ENOTEMPTY: directory not empty|ELOOP: too many symbolic links encountered|EWOULDBLOCK|ENOMSG|EIDRM" +
  "|ECHRNG|EL2NSYNC|EL3HLT|EL3RST|ELNRNG|EUNATCH: protocol driver not attached|ENOCSI|EL2HLT|EBADE|EBADR|EXFULL|ENOANO|EBADRQC|EBADSLT" +
  "|EDEADLOCK|EBFONT|ENOSTR|ENODATA: no data available|ETIME|ENOSR|ENONET: machine is not on the network|ENOPKG|EREMOTE|ENOLINK|EADV" +
  "|ESRMNT|ECOMM|EPROTO: protocol error|EMULTIHOP|EDOTDOT|EBADMSG|EOVERFLOW: value too large for defined data type|ENOTUNIQ|EBADFD" +
  "|EREMCHG|ELIBACC|ELIBBAD|ELIBSCN|ELIBMAX|ELIBEXEC|EILSEQ: illegal byte sequence|ERESTART|ESTRPIPE|EUSERS" +
  "|ENOTSOCK: socket operation on non-socket|EDESTADDRREQ: destination address required|EMSGSIZE: message too long" +
  "|EPROTOTYPE: protocol wrong type for socket|ENOPROTOOPT: protocol not available|EPROTONOSUPPORT: protocol not supported" +
  "|ESOCKTNOSUPPORT: socket type not supported|ENOTSUP: operation not supported on socket|EPFNOSUPPORT" +
  "|EAFNOSUPPORT: address family not supported|EADDRINUSE: address already in use|EADDRNOTAVAIL: address not available" +
  "|ENETDOWN: network is down|ENETUNREACH: network is unreachable|ENETRESET|ECONNABORTED: software caused connection abort" +
  "|ECONNRESET: connection reset by peer|ENOBUFS: no buffer space available|EISCONN: socket is already connected" +
  "|ENOTCONN: socket is not connected|ESHUTDOWN: cannot send after transport endpoint shutdown|ETOOMANYREFS" +
  "|ETIMEDOUT: connection timed out|ECONNREFUSED: connection refused|EHOSTDOWN: host is down|EHOSTUNREACH: host is unreachable" +
  "|EALREADY: connection already in progress|EINPROGRESS|ESTALE|EUCLEAN|ENOTNAM|ENAVAIL|EISNAM|EREMOTEIO: remote I/O error|EDQUOT" +
  "|ENOMEDIUM|EMEDIUMTYPE|ECANCELED: operation canceled|ENOKEY|EKEYEXPIRED|EKEYREVOKED|EKEYREJECTED|EOWNERDEAD|ENOTRECOVERABLE|ERFKILL" +
  "|EHWPOISON";

function textFor(number: int): string {
  let at: int = number > 0 ? 0 : -1;
  while (--number > 0 && at >= 0) at = ERRORS.indexOf("|", at + 1);
  const end = ERRORS.indexOf("|", at + 1);
  return at < 0 ? "" : ERRORS.slice(at + 1, end < 0 ? ERRORS.length : end);
}

export function $failure(errno: int, call: string, path: string, dest?: string): SystemError {
  const found = textFor(-errno) || "EUNKNOWN", text = found.includes(":") ? found : found + ": unknown error";
  const message = text + ", " + call + (path === "" ? "" : " '" + path + "'") + (dest === undefined ? "" : " -> '" + dest + "'");
  return new SystemError(message, text.slice(0, text.indexOf(":")), errno, call, path === "" ? undefined : path, dest);
}

export function $succeeded(result: int, call: string, path: string): int {
  if (result < 0) throw $failure(result, call, path);
  return result;
}

export function errorOf(errno: int, call: string, path: string, dest?: string): SystemError {
  return $failure(errno, call, path, dest);
}

declare function $isUsual(): boolean;

export function $withPath(path: string, use: (path: Path) => int): int {
  const made = Path.of(path);
  if ($isUsual()) check(made !== null && path.length < 4096);
  return made === null ? -22 : use(made);
}

export function $atPath(call: string, path: string, use: (path: Path) => int): int {
  return $succeeded($withPath(path, use), call, path);
}

export function $writeAll(fd: i32, bytes: Uint8Array): int {
  let rest = bytes;
  while (rest.length > 0) {
    const n = C.$write(fd, rest);
    if (n === -11) sleep(1);
    else if (n < 0) return n;
    else rest = rest.subarray(n);
  }
  return 0;
}

export function $writeToFile(fd: i32, bytes: Uint8Array): int {
  return $writeAll(fd, bytes);
}

export function $print(fd: i32, s: string): void {
  $withUtf8(s, bytes => $writeAll(fd, bytes));
}

function line<A>(args: A): string {
  let s = "";
  let first = true;
  for (const a of args) {
    check(!first || args.length < 2 || typeof a !== "string" || !a.includes("%"));
    s += (first ? "" : " ") + (typeof a === "string" ? a : $inspect(a, s.length));
    first = false;
  }
  return s + "\n";
}

export abstract class console {
  static log<A>(...args: A): void {
    $print(1, line(args));
  }

  static error<A>(...args: A): void {
    $print(2, line(args));
  }
}

export function $uncaught(e: unknown): void {
  $failWith(e);
}

export function $tellOf(e: unknown): void {
  const what = (e instanceof Error ? e.message : typeof e === "object" ? "an object" : $str(e)).slice(0, 1 << 20);
  const head = $isUsual() && e instanceof Error && e.name !== "Error" ? e.name + ": " : "error: ";
  $withUtf8(texts3(head, what, "\n"), bytes => (P.$goOver(bytes, 1), $writeAll(2, bytes)));
}

export function $failWith(e: unknown): void {
  $tellOf(e);
  try {
    $runLastJobs();
  } catch (next) {
    $failWith(next);
  }
  process.exit(1);
}

function ask(fill: (out: Uint8Array) => int): string | undefined {
  let out = new Uint8Array(256);
  const n = fill(out);
  if (n > out.length) {
    out = new Uint8Array(n);
    fill(out);
  }
  return n < 0 ? undefined : $decodeUtf8(out.subarray(0, n));
}

function allArguments(): string[] {
  const all = ["dough"];
  for (let i = 0; ; i++) {
    const a = ask(out => P.$argument(i, out));
    if (a === undefined) return all;
    all.push(a);
  }
}

/** Of what has been added to this executable. It tells how much there is after `from`, or -1 if the file has been cut off. */
export function readCarried(from: usize, out: Writes<Uint8Array>): int {
  return P.$carried(from, out);
}

/** The rows in the upper half. */
export function $sizeOfTerminal(fd: i32): int {
  const size = new Uint16Array(4);
  const result = C.$terminalSize(fd, 0x5413, size);
  return result < 0 ? result : size[0] * 65536 + size[1];
}

export class $Output {
  constructor(readonly fd: i32) {}

  write(s: string): boolean {
    $print(this.fd, s);
    return true;
  }

  get columns(): int | undefined {
    const size = $sizeOfTerminal(this.fd);
    return size < 0 ? undefined : size & 0xffff;
  }

  get rows(): int | undefined {
    const size = $sizeOfTerminal(this.fd);
    return size < 0 ? undefined : size >>> 16;
  }
}

export function $exitAtOnce(code: int): never {
  if (me() !== 1) P.$leave();
  C.$exit(code);
}

export function $exitWith(code: int): never {
  $exitAtOnce(code);
}

export abstract class process {
  static argv: string[] = excused(allArguments);
  static stdout = new $Output(1);
  static stderr = new $Output(2);

  static exit(code: int = 0): never {
    $exitWith(code);
  }

  static cwd(): string {
    const out = new Uint8Array(4096);
    const size = C.$directory(out);
    return size < 1 ? "/" : $decodeUtf8(out.subarray(0, size - 1));
  }

  static chdir(path: string): void {
    $atPath("chdir", path, p => C.$changeDirectory(p));
  }
}

/** So it is set if INT or TERM ends the process. */
export function leaveTerminal(fd: Int<0, 2>, settings: Uint8Array): void {
  "use alone";
  P.$leaveTerminal(fd, settings);
}

/** As many as the process may ask for, up to 2^20 */
export function allowManyDescriptors(): void {
  const limit = new BigUint64Array(2);
  if (C.$getLimit(0, 7, 0, limit) < 0) return;
  const most = limit[1] < 1048576n ? limit[1] : 1048576n;
  if (limit[0] >= most) return;
  limit[0] = most;
  C.$setLimit(0, 7, limit, 0);
}

export function environment(): string[] {
  const all: string[] = [];
  for (let e = ask(out => P.$environment(0, out)); e !== undefined; e = ask(out => P.$environment(all.length, out))) all.push(e);
  return all;
}

function hashOfName(bytes: Uint8Array, length: int): u32 {
  let hash = 0;
  for (let i = 0; i < Math.min(length, bytes.length, 64) && bytes[i] !== 61; i++) hash = (Math.imul(hash, 31) + bytes[i]) | 0;
  return hash >>> 0;
}

function hashNames(): u32[] {
  const all: u32[] = [], start = new Uint8Array(64);
  for (let n = P.$environment(0, start); n >= 0; n = P.$environment(all.length, start)) all.push(hashOfName(start, n));
  return all;
}

let hashes: ForAll<Gc<u32[]> | null> = null;

export function variablesLike(name: string): string[] {
  const all = (hashes ??= excused<Gc<u32[]>>(hashNames));
  const hash = hashOfName($terminated(name + "="), 64), found: string[] = [];
  for (let i = all.indexOf(hash); i >= 0; i = all.indexOf(hash, i + 1)) found.push(excused<string>(() => ask(out => P.$environment(i, out)) ?? ""));
  return found;
}

function lookUp(name: string): string | undefined {
  return variablesLike(name).find(entry => entry.startsWith(name + "="))?.slice(name.length + 1);
}

/** While an image is being made. */
const asked = new Map<string, string | undefined>();
const absent = new Set<u32>();

const replaced = new Map<string, string | undefined>();

export function getenv(name: string): string | undefined {
  if (P.$isTogether()) return lookUp(name);
  if (replaced.has(name)) return replaced.get(name);
  const value = lookUp(name);
  if (P.$isPreserved()) asked.set(name, value);
  return value;
}

/** For `getenv` only */
export function setenv(name: string, value: string | undefined): void {
  replaced.set(name, value);
}

function fork(): i32 {
  return $fork(false);
}

export function $fork(isSilent: boolean, code: i32 = -1): i32 {
  const stacks: u32[] = [];
  $look();
  for (let head = $spanOfStacks(0); head >= 0; head = $spanOfStacks(stacks.length)) stacks.push(head);
  const seed = $beforeFork();
  const pid = P.$fork(isSilent, code);
  $forked(pid === 0, seed);
  if (pid === 0) for (const head of stacks) $inheritStacks(head);
  if (pid === 0) done.length = 0;
  return pid;
}

export function isPreserved(): boolean {
  return P.$isPreserved();
}

export function forbidContact(step: u32): void {
  P.$forbid(u64(step));
}

export function contact(): void {
  P.$ticks(false);
}

export function excused<T>(ask: () => T): T {
  const step = P.$forbid(1n << 63n);
  try {
    return ask();
  } finally {
    P.$forbid(step);
  }
}

export function $pathOfHost(): string | undefined {
  return ask(out => P.$madeBy(out));
}

export function watchCalls(isOn: boolean): boolean {
  return P.$mindCalls(isOn);
}

export function beginAgain(lastWords: string, code: u8): void {
  if (!P.$mayGoOver() || P.$mindCalls(true)) return;
  excused($endShadows);
  $withUtf8(lastWords, bytes => P.$goOver(bytes, code));
}

class Renewal {
  constructor(readonly run: () => void) {}
}
const renewals: Renewal[] = [];

export function whenResumed(todo: Own<() => void>): void {
  if (P.$isPreserved()) renewals.push(new Renewal(todo));
}

export function startAfresh(): never {
  P.$startAfresh($sown());
}

export function hasSameVariables(): boolean {
  const all: Gc<u32[]> = hashNames();
  hashes = all;
  for (const [name, value] of asked) if (value !== undefined && lookUp(name) !== value) return false;
  if (!all.some(hash => absent.has(hash))) return true;
  for (const [name, value] of asked) if (lookUp(name) !== value) return false;
  return true;
}

/** Such pages come back as the file has them. */
export function $mayBeOfImage(bytes: Uint8Array): boolean {
  return P.$hasImage() && bytes.length < 2 ** 24;
}

/** tools/first-pages.ts says which pages have been touched, and ends with 0. */
function learnFromTrials(word: u32): void {
  const said = new Uint8Array(4);
  C.$write(5, said);
  while (C.$read(6, said) === 4 && (said[0] & 15) !== 0) $wasUsed((said[0] >> 4) | (said[1] << 4) | (said[2] << 12) | (said[3] << 20), said[0] & 15);
  prepareHeap(word, true);
}

function forgetProcess(): void {
  "use noinline";
  hashes = null;
  process.argv = [];
  for (const name of ["LOAD", "STOP", "WITHOUT", "READS", "CONFINED", "PLAN", "LATE", "TERMINALS", "PROGRAM", "GOOD", "TIER", "GC_TRIAL", "FAR_ENOUGH"]) asked.delete("DOUGH_" + name);
  for (const [name, value] of asked) if (value === undefined) absent.add(hashOfName($terminated(name + "="), 64));
  bury();
}

function prepareHeap(word: u32, isLast: boolean): void {
  P.$clearStack();
  $collectForImage((word & 0xffff) !== 0);
  P.$clearStack();
  $beforeImage(isLast);
}

export function preserve(word: u32): Int<-1, 2> {
  if (!P.$isPreserved()) return -1;
  P.$forbid(0n);
  forgetProcess();
  $atomsBeforeImage();
  $makeRoomForPages(word === 0);
  prepareHeap(word, !$hasTrial());
  let result = $hasTrial() ? P.$preserve(word, true) : -1;
  if (result < 0 && $hasTrial()) learnFromTrials(word);
  if (result < 0) result = P.$preserve(word, false);
  if (result < 0) return result;
  if (word !== 0) P.$beginLarge(false);
  bringInPages("*");
  $restored();
  renew();
  return result;
}

function renew(): void {
  $lookAtProcessor();
  process.argv = allArguments();
  for (const renewal of renewals.slice()) renewal.run();
}

/** For the image that is being made. From then on, such isolates begin with a copy of what their modules make, and run what has been given to `whenResumed`. */
export declare function makePattern(entry: (parent: never) => void): boolean;

export function $makePattern(entry: u32): boolean {
  $collectForImage(false);
  const was = P.$forbid(1n);
  if (was > 1n) P.$forbid(was & 0x7fffffffffffffffn || 1n);
  const isMade = P.$makePattern(entry);
  P.$forbid(was);
  return isMade;
}

export function $asModel(): void {
  forgetProcess();
  $atomsBeforePattern();
  $makeRoomInPattern();
  P.$clearStack();
  $collectForImage(false);
  P.$clearStack();
  $beforePattern();
}

export function $asCopy(): boolean {
  $bringInAsCopy();
  if (!hasSameVariables()) return false;
  P.$letBe();
  $afterCopy();
  renew();
  return true;
}

export function isolated(seconds: u8, body: () => void): i32 {
  const pid = fork();
  if (pid !== 0) {
    const status = new Int32Array(1);
    return C.$wait(pid, status) < 0 ? -1 : (status[0] & 127) === 0 ? (status[0] >> 8) & 255 : 256 + (status[0] & 127);
  }
  C.$alarm(seconds);
  body();
  C.$exit(0);
}

export function apart(seconds: u8, body: () => void): i32 {
  const pid = fork();
  if (pid !== 0) return pid;
  C.$alarm(seconds);
  body();
  C.$exit(0);
}

/** The process is ended when it has had a processor for so long. */
export function endAfterWork(seconds: u8): void {
  const limit = new BigUint64Array(2);
  limit[0] = limit[1] = u64(seconds);
  C.$setLimit(0, 0, limit, 0);
}

/** Copies that have done their work. The system takes a while to take them apart. */
const done: i32[] = [];

function bury(): void {
  for (const pid of done.splice(0)) C.$wait(pid, new Int32Array(1));
}

export function together(count: int, body: (i: int) => void): boolean {
  const children: i32[] = [], status = new Int32Array(1), ends = new Int32Array(2), word = new Uint8Array(1);
  if (C.$pipe(ends, 0o2000000) < 0) return false;
  for (let i = 0; i < count; i++) {
    const work = (): void => {
      body(i);
      C.$write(ends[1], word);
    };
    children.push(apart(0, work));
  }
  C.$close(ends[1]);
  bury();
  let missing = count, isWell = true;
  while (missing > 0 && C.$read(ends[0], word) === 1) missing--;
  C.$close(ends[0]);
  if (missing === 0) done.push(...children);
  else for (const pid of children) if (pid < 0 || C.$wait(pid, status) < 0 || status[0] !== 0) isWell = false;
  return isWell;
}

/** The same, with so many at a time. It takes the ends of other children too. */
export function inTurns(count: int, atATime: () => int, body: (i: int) => void): boolean {
  const status = new Int32Array(1), running = new Set<int>();
  let isWell = true;
  bury();
  for (let begun = 0; running.size > 0 || (isWell && begun < count); ) {
    for (const most = Math.max(atATime(), 1); isWell && begun < count && running.size < most; begun++) {
      const i = begun, child = apart(0, () => body(i));
      if (child < 0) return false;
      running.add(child);
    }
    const pid = C.$wait(-1, status);
    if (pid < 0) return false;
    if (running.delete(pid)) isWell &&= status[0] === 0;
  }
  return isWell;
}

/** The system may share the processors out by session. */
export function beginSession(): void {
  C.$newSession();
}

export function detached(seconds: u16, body: () => void): void {
  isolated(1, () => {
    const pid = fork();
    if (pid !== 0) return;
    C.$newSession();
    C.$alarm(seconds);
    body();
  });
}

let began = excused(() => P.$clock(false));
whenResumed(() => void (began = P.$clock(false)));

export abstract class performance {
  static now(): number {
    return P.$floatOf(P.$again(1n, P.$bitsOf(P.$clock(false) - began)));
  }
}

export abstract class Date {
  static now(): int {
    return int(P.$again(2n, P.$ticks(true)) / 1000000n);
  }
}

export function cycles(): number {
  return Number(P.$cycles());
}

export function nanoseconds(): u64 {
  return P.$again(3n, P.$ticks(false));
}

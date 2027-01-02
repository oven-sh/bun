// Bun.spawn and Bun.spawnSync, which node:child_process is built on. Channels, new terminals, and files and streams as input are the engine's.

const { Watch, READABLE } = require("./loop");
const { SOCKET, Source, bytesOf, guardOf, unguard } = require("./pipes");
const { abandon, sinkToChild } = require("./sinks");

const SIGNALS = Object.setPrototypeOf($data.signalNumbers, null);
const systemError = (...args) => require("./errors").systemError(...args);
/** As in static_tier_spawn.rs. */
const [IGNORE, INHERIT, PIPE] = [-1, -2, -3];
const [ESRCH, EAGAIN] = [3, -11];

// Options. Each of these is undefined for what the engine has to do or to refuse.

function numberOf(signal) {
  if (signal == null || signal === "" || signal !== signal) return SIGNALS.SIGTERM;
  return typeof signal === "string"
    ? SIGNALS[signal]
    : Number.isInteger(signal) && signal >= 0 && signal < 32
      ? signal
      : undefined;
}
function slotOf(given, n, isSync) {
  if (given === undefined) return n === 1 ? PIPE : n === 2 ? (isSync ? PIPE : INHERIT) : IGNORE;
  if (given === null || given === "ignore") return IGNORE;
  if (given === "inherit" || (given === n && n < 3)) return INHERIT;
  if (given === "pipe" || given === "overlapped") return isSync && !n ? IGNORE : PIPE;
  if (given === "socket-fd" && n > 2 && !isSync) return PIPE;
  if (Number.isInteger(given) && given > (n ? 0 : 2) && given < 2 ** 30) return given;
}
const idOf = id => (id == null ? -1 : typeof id === "number" && id === (id | 0) ? id >>> 0 : undefined);
/** This process would wait for ever for a child that starts there. */
const mayBeFrozen = cgroup =>
  /frozen 1/.test($sys.kernelText(`${cgroup}/cgroup.events`)) ||
  /^1/.test($sys.kernelText(`${cgroup}/cgroup.freeze`)) ||
  /^FR/.test($sys.kernelText(`${cgroup}/freezer.state`));
const optionsOf = (first, second) => $optionsIn((Array.isArray(first) ? second : first) ?? {});
function planOf(first, second, isSync) {
  const options = optionsOf(first, second);
  const command = Array.isArray(first) ? first : options.cmd;
  if (!Array.isArray(command) || !command.length || command.length > 1e6) return;
  const { argv0, cwd, env, signal, onExit, cgroup, stdio = [options.stdin, options.stdout, options.stderr] } = options;
  if (options.ipc || options.terminal || options.onDisconnect || (!isSync && $isInModuleGraph())) return;
  const [uid, gid, killSignal] = [idOf(options.uid), idOf(options.gid), numberOf(options.killSignal)];
  const timeout = options.timeout === Infinity ? 0 : (options.timeout ?? 0);
  if (uid === undefined || gid === undefined || !killSignal || !Number.isSafeInteger(timeout) || timeout < 0) return;
  // The engine would not know when that signal is due.
  if (signal && isSync && !$prelude.timeLeftOf(signal)) return;
  if (signal && (!(signal instanceof AbortSignal) || signal.aborted)) return;
  if ((onExit && (isSync || typeof onExit !== "function")) || (env && !$isObject(env)) || !Array.isArray(stdio)) return;
  if (cgroup != null && (!$isCString(cgroup) || cgroup[0] !== "/" || mayBeFrozen(cgroup))) return;
  // Bun passes on the variables of its start, but these as they are now.
  const proxies = "http_proxy HTTP_PROXY https_proxy HTTPS_PROXY all_proxy ALL_PROXY no_proxy NO_PROXY";
  if (!env && proxies.split(" ").some(name => $firstEnv[name] !== $sys.startupVariable(name))) return;

  const input = $isObject(stdio[0]) && bytesOf(stdio[0]);
  // Only the engine has room for it.
  if ($prelude.isHost(input)) return;
  const slots = Array.from({ length: Math.max(stdio.length, 3) }, (_, n) =>
    input && !n ? IGNORE : slotOf(stdio[n], n, isSync),
  );
  const words = Array.from(command, word => `${word}`);
  const [file, directory] = [words[0], `${cwd ?? ""}`];
  words[0] = `${argv0 ?? ""}` || file;
  if (slots.includes(undefined) || !file || ![file, directory, ...words].every($isCString)) return;
  if (file.startsWith("/$" + "bunfs")) return;

  let [variables, path] = ["", env ? "" : $sys.startupVariable("PATH")];
  for (const name of env ? Object.keys(env) : []) {
    const value = env[name];
    if (value === undefined) continue;
    const line = `${name}=${value}`;
    if (line.includes("\0")) return;
    if (line.startsWith("PATH=")) path = line.slice(5);
    variables += `${line}\0`;
  }
  const limit =
    Number.isFinite(options.maxBuffer) && options.maxBuffer >= 1 && slots.slice(0, 3).includes(PIPE)
      ? options.maxBuffer
      : Infinity;
  // prettier-ignore
  return { file, words, directory, inherits: !env, variables, path, stdio, slots, input, uid, gid, cgroup, signal, onExit, killSignal, limit,
    timeout: Math.min(timeout, 2 ** 31 - 1), detached: options.detached === true, lazy: options.lazy === true };
}

/** Returns its pid, and this end of each pipe. */
function start(plan) {
  const { file, words, directory, input } = plan;
  const path = file.includes("/")
    ? file
    : require("./facts").findProgram(plan.path || "/usr/bin:/bin", directory || undefined, file);
  if (!path)
    throw Object.assign(new Error(`Executable not found in $PATH: "${file}"`), {
      code: "ENOENT",
      path: file,
      errno: -2,
    });
  const ends = Int32Array.from(plan.slots);
  const inputFile = input?.length ? (ends[0] = $sys.inputFileOf(input)) : 0;
  if ($prelude.mayOpenAgain(inputFile)) return start(plan);
  if (inputFile < 0) throw systemError(inputFile, "memfd_create");
  const { inherits, variables, detached, uid, gid, cgroup } = plan;
  const result = $sys.startChild(
    path,
    directory,
    `${words.join("\0")}\0`,
    inherits,
    variables,
    ends,
    detached,
    uid,
    gid,
    cgroup,
  );
  if (input?.length) $sys.closeDescriptor(inputFile);
  if (typeof result === "number") return [result, ends];
  const [errno, call] = result;
  if ($prelude.mayOpenAgain(errno)) return start(plan);
  throw call ? systemError(errno, call, cgroup) : systemError(errno, "posix_spawn", words[0]);
}
const MAX_OUTPUT = 2 ** 32 - 2 ** 17;
const exitCodeOf = status => (status >= 0 && !(status & 127) ? status >> 8 : null);
const signalCodeOf = status =>
  status >= 0 && status & 127
    ? (Object.keys(SIGNALS).find(name => SIGNALS[name] === (status & 127)) ?? status & 127)
    : null;

// prettier-ignore
class ResourceUsage {
  #f;
  constructor(fields) { this.#f = fields; }
  get contextSwitches() { return { __proto__: null, voluntary: this.#f[14], involuntary: this.#f[15] }; }
  get cpuTime() { return { __proto__: null, user: BigInt(this.#f[0]), system: BigInt(this.#f[1]), total: BigInt(this.#f[0] + this.#f[1]) }; }
  get maxRSS() { return this.#f[2] * 1024; }
  get messages() { return { __proto__: null, sent: this.#f[11], received: this.#f[12] }; }
  get ops() { return { __proto__: null, in: this.#f[9], out: this.#f[10] }; }
  get shmSize() { return this.#f[3]; }
  get signalCount() { return this.#f[13]; }
  get swapCount() { return this.#f[8]; }
}

const BLOCK = 2 ** 20;
/** What has been read for a stream, and is not in its queue yet. */
class Backlog {
  size = 0;
  /** Only large pieces have pages to give back while they are joined. */
  #blocks = [];
  #rest = [];
  #sizeOfRest = 0;
  /** The bytes are used up. */
  add(bytes) {
    this.size += bytes.length;
    this.#rest.push(bytes);
    (this.#sizeOfRest += bytes.length) < BLOCK ? require("./interfaces").joinShort(this.#rest) : this.#endBlock();
  }
  #endBlock() {
    if (this.#sizeOfRest) this.#blocks.push(require("./interfaces").joinOwned(this.#rest.splice(0)));
    this.#sizeOfRest = 0;
  }
  /** Returns chunks: a single one, if that is asked for and there is room for it. */
  take(asOne) {
    this.#endBlock();
    const [blocks, size] = [this.#blocks.splice(0), this.size];
    this.size = 0;
    const joins = asOne && blocks.length > 1 && size < 2 ** 30 && $prelude.canGrowTo(size);
    return joins ? [require("./interfaces").joinOwned(blocks)] : blocks;
  }
}

/** In chunks. Bun's queue has one, which may be larger than ours. */
const QUEUE_LIMIT = 16;
/** In bytes, behind the queue. */
const HIGH_WATER_MARK = 16384;
/**
 * As FileReader.rs, and the feed of the stream. Unless it is lazy, it takes whatever the child writes until the stream is started,
 * which its first reader does. From then on, it stops at the high-water mark. What it has gathered is one chunk.
 */
class Output {
  ownsChunks = true;
  childHasExited = false;
  #backlog = new Backlog();
  #waitsForRead = false;
  #isStarted = false;
  #hasEnded = false;
  #error;
  /** Not if it has ended before the stream was asked for. Bun then has the stream of a Blob, with several chunks. */
  #joins = false;
  /** Of the stream, while that is open. */
  #state;
  #stream;
  constructor(fd, { lazy, limit }, overflow) {
    [this.source, this.room, this.overflow] = [new Source(fd), limit, overflow];
    if (!lazy) this.collect();
  }
  collect() {
    if (!this.isTaken && this.source.fd >= 0) this.source.pull(this.#take);
  }
  #take = (bytes, error) => {
    if (bytes && (this.room -= bytes.length) < 0) (this.overflow(), this.source.close());
    if (this.#hasEnded) return;
    if (bytes) this.#backlog.add(bytes);
    else [this.#hasEnded, this.#error] = [true, error];
    if (bytes && this.#backlog.size > BLOCK / 2 && !this.#isStarted && $prelude.isHeapNearlyFull())
      (this.cancel(), (this.#error = new RangeError("Out of memory")));
    // A reader in the engine would only open it with its first read.
    if (this.#state?.feed && this.#state.hasMoved) require("./readable").openFeed(this.#state);
    this.#advance();
  };
  #advance() {
    const isDue = this.#isStarted ? this.#hasEnded || this.#state?.wantsMore() : this.#hasEnded && !this.#backlog.size;
    if (isDue) this.#give();
    if (!this.#hasEnded && (!this.#isStarted || this.#backlog.size < HIGH_WATER_MARK)) this.source.pull(this.#take);
  }
  #give() {
    const [state, isLast] = [this.#state, this.#hasEnded];
    if (!state) return;
    if (isLast) this.#state = state.onRelease = undefined;
    if (this.#backlog.size) for (const chunk of this.#backlog.take(this.#joins)) state.enqueue(chunk);
    if (isLast) this.#error ? state.fail(this.#error) : (state.close(), state.onComplete?.());
  }
  #start(state) {
    [this.#isStarted, state.limit] = [true, QUEUE_LIMIT];
    this.#give();
  }
  open(state) {
    if (!this.#waitsForRead) this.#start(state);
    state.start();
  }
  /** Bun moves the pipe to another stream, where this one gets a reader. Only a read starts it then. */
  noteTransfer() {
    this.#waitsForRead = true;
  }
  /** It would copy a large chunk whole. */
  noteSink() {
    this.#joins = false;
  }
  cancel() {
    [this.#hasEnded, this.#backlog] = [true, new Backlog()];
    this.source.close();
  }
  /** From then on, "unref" of the child leaves it alone. */
  claim() {
    return ((this.isTaken = true), this.source);
  }
  get stream() {
    this.claim();
    if (this.#stream) return this.#stream;
    const readable = require("./readable");
    const pull = () => (this.#isStarted || this.#start(state), this.#advance(), readable.DONE);
    const state = (this.#state = new readable.Source(pull, () => this.cancel(), 0));
    [state.feed, state.isOfChild, this.#joins] = [this, true, this.source.fd >= 0];
    // Once a reader has left, reading ahead does not keep the process alive.
    state.onRelease = () => (this.source.hold(false), (state.onLock = () => this.source.hold(true)));
    // Once Bun has all of it, it is the stream of a Blob, whose clones do not wait for each other to be cancelled.
    // Bun also reads a lazy pipe at the exit.
    if (this.#hasEnded ? this.#backlog.size && !this.#error : this.childHasExited)
      state.facts = require("./contents").NATIVE_STREAM;
    if (this.#hasEnded) this.#advance();
    return (this.#stream = readable.streamOf(state));
  }
}

/** For node:child_process. */
let outputOf;
class Subprocess {
  #pid;
  #slots;
  /** A FileSink, two of Output, then descriptors. */
  #ends;
  #guards;
  #killSignal;
  #status;
  #usage;
  #exited;
  #waiter;
  constructor(plan) {
    const [pid, ends] = start(plan);
    const { signal, onExit, killSignal, timeout } = plan;
    let isStopped = false;
    const stop = () => void (this.killed || ((isStopped = true), $sys.sendSignal(pid, killSignal)));
    // The program can dispatch that event too.
    // If the move of the signal was cut, the engine may call this twice.
    let isAborted = false;
    const abort = () => void (!isAborted && (isAborted = signal.aborted) && stop());
    [this.#pid, this.#slots, this.#killSignal] = [pid, plan.slots, killSignal];
    this.#ends = Array.from(ends, (fd, n) =>
      fd < 0 ? undefined : n > 2 ? fd : n ? new Output(fd, plan, stop) : sinkToChild(fd, SOCKET),
    );
    // Whoever reads "stdio" has to close those.
    this.#guards = this.#ends.filter((fd, n) => n > 2 && fd && plan.stdio[n] !== "socket-fd").map(guardOf);
    const timer = timeout ? setTimeout(stop, timeout) : undefined;
    if (signal) signal.addEventListener("abort", abort, { $kFollows: "natively" });

    const fd = $sys.childDescriptor(pid);
    const check = () => {
      const result = $sys.reapChild(pid, false);
      if (!result) return;
      [this.#status, this.#usage] = result;
      this.#waiter instanceof Watch ? this.#waiter.want(0) : clearInterval(this.#waiter);
      if (fd >= 0) $sys.closeDescriptor(fd);
      if (signal) signal.removeEventListener("abort", abort);
      (clearTimeout(timer), (this.#waiter = undefined));
      if (isStopped) for (const n of [1, 2]) this.#ends[n]?.collect();
      // The exit destroys the stream that has to report a failed write.
      this.#ends[0] && abandon(this.#ends[0]) && !this.#exited ? $prelude.soon(finish, 16) : finish(16);
    };
    // What the child wrote comes before its exit.
    const finish = turns => {
      const outputs = this.#ends.slice(1, 3).filter(Boolean);
      let goesOn = true;
      try {
        goesOn = turns > 0 && outputs.filter(it => it.source.readNow()).length > 0;
      } finally {
        if (goesOn) $prelude.soon(finish, turns - 1);
      }
      if (goesOn) return;
      if (isStopped) for (const it of outputs) if (!it.isTaken) it.source.close();
      for (const it of outputs) it.childHasExited = true;
      if (this.#exited) this.#settle();
      const report = () => onExit.call(this, this, this.exitCode, this.signalCode, this.#error);
      if (onExit) this.#exited ? $prelude.soon(report) : report();
    };
    // Some sandboxes have no descriptors for processes.
    if (fd < 0 || (this.#waiter = new Watch(fd, check).noteNew()).want(READABLE)) this.#waiter = setInterval(check, 10);
  }
  static {
    outputOf = (child, n) => ($prelude.isHost(child) ? child[n === 1 ? "stdout" : "stderr"] : child.#ends[n]?.claim());
  }
  get #error() {
    return this.#status < 0 ? systemError(this.#status, "waitpid") : undefined;
  }
  #settle() {
    this.#status < 0
      ? this.#exited.reject(this.#error)
      : this.#exited.resolve(this.exitCode ?? 128 + (this.#status & 127));
  }
  #standard(n) {
    return this.#slots[n] >= 0 ? this.#slots[n] : n ? this.#ends[n]?.stream : this.#ends[n];
  }
  #hold(isHeld) {
    const method = isHeld ? "ref" : "unref";
    this.#waiter instanceof Watch ? this.#waiter.hold(isHeld) : this.#waiter?.[method]();
    for (const n of [1, 2]) if (!this.#ends[n]?.isTaken) this.#ends[n]?.source.hold(isHeld);
  }
  // In the order in which Bun prints them.
  get connected() {
    return false;
  }
  disconnect() {}
  get exitCode() {
    return exitCodeOf(this.#status);
  }
  get exited() {
    if (!this.#exited && (this.#exited = Promise.withResolvers()) && this.killed) this.#settle();
    return this.#exited.promise;
  }
  kill(signal) {
    const number = numberOf(signal);
    // This throws.
    if (number === undefined) $leaveToEngine("Bun.spawnSync", ["/"], { killSignal: signal });
    const errno = !this.killed && $sys.sendSignal(this.#pid, number);
    if (errno && errno !== ESRCH) throw systemError(-errno, "kill");
  }
  get killed() {
    return this.#status !== undefined;
  }
  get pid() {
    return this.#pid;
  }
  get readable() {
    return this.#standard(1);
  }
  ref() {
    this.#hold(true);
  }
  resourceUsage() {
    return this.#usage && new ResourceUsage(this.#usage);
  }
  send(...args) {
    const reason = this.killed
      ? "cannot be used after the process has exited"
      : "can only be used if an IPC channel is open";
    const error = Object.assign(new Error(`Subprocess.send() ${reason}.`), { code: "ERR_IPC_CHANNEL_CLOSED" });
    const callback = args.slice(1, 4).find($isCallable);
    if (!callback) throw error;
    return (process.nextTick(callback, error), false);
  }
  get signalCode() {
    return signalCodeOf(this.#status);
  }
  get stderr() {
    return this.#standard(2);
  }
  get stdin() {
    return this.#standard(0);
  }
  get stdio() {
    for (const guard of this.#guards) unguard(guard);
    return this.#slots.map((slot, n) => (n < 3 ? null : slot >= 0 ? slot : (this.#ends[n] ?? null)));
  }
  get stdout() {
    return this.#standard(1);
  }
  get terminal() {}
  unref() {
    this.#hold(false);
  }
  get writable() {
    return this.#standard(0);
  }
  [Symbol.asyncDispose]() {
    if (!this.killed) return (this.kill(this.#killSignal), this.exited);
  }
  get [Symbol.toStringTag]() {
    return "Subprocess";
  }
}
// A method with a computed key is printed without its name.
Object.defineProperty(Subprocess.prototype[Symbol.asyncDispose], "displayName", { value: "[Symbol.asyncDispose]" });
$prelude.addUnexported("Subprocess", Subprocess.prototype);

/** Gives the child descriptors in place of what the program has named. The result reads as it does with those. */
function spawnWith(first, options, stdio, members) {
  const changed = { ...options, terminal: undefined, stdio };
  const child = Array.isArray(first) ? spawn(first, changed) : spawn(changed);
  for (const key of Object.keys(members))
    Object.defineProperty(child, key, { __proto__: null, value: members[key], configurable: true });
  return child;
}
function spawnOnTerminal(first, options) {
  const { terminal, stdio } = options;
  const fd = terminal ? require("./terminal").slaveOf(terminal) : undefined;
  if (fd < 0) throw require("./interfaces").codedTypeError("ERR_INVALID_ARG_TYPE", "terminal is closed");
  if (fd === undefined) return;
  const all = {};
  for (const key in options) all[key] = options[key];
  return spawnWith(first, all, [fd, fd, fd, ...(stdio ?? []).slice(3)], {
    terminal,
    stdin: null,
    stdout: null,
    stderr: null,
  });
}
function spawnToFile(first, options) {
  const { uid, gid, terminal, stdio = [options.stdin, options.stdout, options.stderr] } = options;
  const n = Array.isArray(stdio) && [1, 2].find(n => $isObject(stdio[n]));
  const path = n && (uid ?? gid ?? terminal) === undefined && require("./bunfile").pathOfWhole(stdio[n]);
  if (path?.[0] !== "/" || Object.getPrototypeOf(options) !== Object.prototype) return;
  const { openSync, closeSync, statSync, constants } = require("node:fs");
  let fd;
  try {
    // These name another file in the child.
    if (/^\/+(dev|proc)\//.test(path) || statSync(path, { throwIfNoEntry: false })?.isFile() === false) return;
    fd = openSync(path, constants.O_WRONLY | constants.O_CREAT, 0o664);
  } catch {
    return;
  }
  try {
    return spawnWith(first, options, stdio.with(n, fd), { [n === 1 ? "stdout" : "stderr"]: undefined });
  } finally {
    closeSync(fd);
  }
}
const ACCESSOR = 8;
const hasWaiterThread = $sys.startupVariable("BUN_FEATURE_FLAG_FORCE_WAITER_THREAD") !== undefined;
/** Only the engine calls each getter once, and in Bun's order. */
function isForEngine(first, second) {
  const options = Array.isArray(first) ? second : first;
  if (hasWaiterThread || !$isObject(options) || $prelude.isHost(options)) return hasWaiterThread;
  return (
    !!$prelude.partsOfProxy(options) || Object.keys(options).some(key => $prelude.flagsOf(options, key) & ACCESSOR)
  );
}
function spawn(first, second) {
  const plan = !isForEngine(first, second) && planOf(first, second, false);
  if (plan) return new Subprocess(plan);
  const options = optionsOf(first, second);
  if (plan === undefined && options.ipc) $prelude.expectHandles();
  return spawnOnTerminal(first, options) ?? spawnToFile(first, options) ?? $leaveToEngine("Bun.spawn", first, second);
}
function spawnSync(first, second) {
  const plan = !isForEngine(first, second) && planOf(first, second, true);
  if (!plan) return $leaveToEngine("Bun.spawnSync", first, second);
  const [pid, ends] = start(plan);
  const close = n => ends[n] >= 0 && ($sys.closeDescriptor(ends[n]), (ends[n] = -1));
  const timeout = plan.signal ? Math.min($prelude.timeLeftOf(plan.signal), plan.timeout || Infinity) : plan.timeout;
  const deadline = timeout ? process.uptime() * 1e3 + timeout : Infinity;
  const [chunks, sizes] = [
    [[], [], []],
    [0, 0, 0],
  ];
  let [isLate, isFull, lacksRoom] = [false, false, false];
  let result;
  const { requests } = $prelude.hooks;
  let pause = requests?.advance() ?? Infinity;
  const watchesEnd = timeout || pause < Infinity;
  if (watchesEnd) ends[0] = $sys.childDescriptor(pid);
  while (!isLate && !isFull && (ends[1] >= 0 || ends[2] >= 0 || (watchesEnd && !result))) {
    const left = Math.max(Math.ceil(deadline - process.uptime() * 1e3), 0);
    const time = Math.min(left, pause, watchesEnd && !result && ends[0] < 0 ? 10 : Infinity);
    const ready = $sys.awaitChild(time < Infinity ? time : -1, ends[0], ends[1], ends[2]);
    if (pause < Infinity) pause = requests.advance();
    for (const n of [1, 2]) {
      const bytes = ready & (1 << n) ? $sys.readSome(ends[n]) : EAGAIN;
      if (bytes.length)
        (chunks[n].push(bytes), (isFull ||= (sizes[n] += bytes.length) > plan.limit || sizes[n] > MAX_OUTPUT));
      else if (bytes !== EAGAIN) close(n);
      if (sizes[n] > 2 ** 20 && !isFull) isFull = lacksRoom = $prelude.isHeapNearlyFull();
    }
    if (watchesEnd && (result ??= $sys.reapChild(pid, false))) close(0);
    isLate = !left;
  }
  if (!result && (isLate || isFull)) $sys.sendSignal(pid, plan.killSignal);
  [0, 1, 2].forEach(close);
  const [status, usage] = result ?? $sys.reapChild(pid, true);
  ends.forEach((_, n) => close(n));
  if (lacksRoom) throw new RangeError("Out of memory");
  if (sizes.some(size => size > MAX_OUTPUT)) throw systemError(-12, "read");
  const [stdout, stderr] = [1, 2].map(n =>
    plan.slots[n] === PIPE ? Buffer.concat(chunks[n]) : plan.slots[n] >= 0 ? plan.slots[n] : undefined,
  );
  const signalCode = signalCodeOf(status);
  return {
    exitCode: exitCodeOf(status),
    ...(signalCode && { signalCode }),
    stdout,
    stderr,
    success: status === 0,
    resourceUsage: new ResourceUsage(usage),
    ...(plan.timeout && { exitedDueToTimeout: isLate }),
    ...(plan.limit < Infinity && { exitedDueToMaxBuffer: isFull }),
    pid,
  };
}
$provide("Bun.spawn", spawn);
$provide("Bun.spawnSync", spawnSync);

const overflowError = name =>
  require("./errors").codedError(RangeError, "ERR_CHILD_PROCESS_STDIO_MAXBUFFER", name + " maxBuffer length exceeded");

module.exports = { spawn, spawnSync, outputOf, overflowError };

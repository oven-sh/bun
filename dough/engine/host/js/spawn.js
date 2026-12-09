"use strict";
// `Bun.spawn` and `Bun.spawnSync`
const { guardMembers, withLengths } = require("internal/declared");
const errors = require("internal/errors");
const { bytesOf } = require("internal/sink");
const { signals } = require("constants")[binding.privateName("groups")];
const { launch, openHandle: open, socketPair } = binding;
const close = handle => handle?.close();
/** Since the test that is running began. */
const started = new Set();
const counters = { spawnSync_blocking: 0, spawn_memfd: 0 };

const invalid = message => binding.coded(new TypeError(message), "ERR_INVALID_ARG_TYPE");
const isObject = v => (typeof v === "object" && v !== null) || typeof v === "function";
const nameOfSignal = n => Object.keys(signals).find(name => signals[name] === n) ?? n;

function refuseNull(what, s, shown = `"${s}"`) {
  throw binding.coded(new TypeError(`The ${what} must be a string without null bytes. Received ${shown}`), "ERR_INVALID_ARG_VALUE");
}

const withoutNull = (what, s) => (s.includes("\0") ? refuseNull(what, s, JSON.stringify(s)) : s);
const unlessEmpty = v => (v === null || v === "" ? undefined : v);
const refuseVariable = (name, value) => refuseNull(`property 'options.env['${name}']'`, name.includes("\0") ? name : value);

function signalOf(v) {
  if (v == null || v === "" || v !== v) return 15;
  if (typeof v === "number") {
    if (!Number.isInteger(v)) throw invalid("Unknown signal");
    if (v < 0 || v > 31) throw invalid(`Invalid signal: must be ${v < 0 ? ">= 0" : "< 32"}`);
    return v;
  }
  if (typeof v !== "string") throw invalid("Invalid signal: must be a string or an integer");
  const names = Array.from({ length: 31 }, (_, i) => nameOfSignal(i + 1));
  if (names.includes(v)) return signals[v];
  throw invalid(`signal must be one of '${names.slice(0, -1).join("', '")}' or '${names.at(-1)}'`);
}

function fromBlob(blob, i) {
  const place = binding.net().placeOf(blob);
  if (typeof place === "string") return { __proto__: null, path: place };
  if (place === i && i < 3) return "inherit";
  if (place !== undefined) return { __proto__: null, fd: place };
  if (i === 1 || i === 2) throw invalid("Blobs are immutable, and cannot be used for stdout/stderr");
  if (blob.size === 0) return "ignore";
  if (i !== 0) throw invalid(`Blob cannot be used for stdio[${i}] yet`);
  return { __proto__: null, bytes: binding.net().contents(blob) };
}

function fromDescriptor(fd, i) {
  if (fd < 0) throw invalid("file descriptor must be a positive integer");
  if (fd >= 2147483647) throw invalid(`file descriptor must be a valid integer, received: ${fd}`);
  if (fd === 0 && (i === 1 || i === 2)) throw invalid("stdin cannot be used for stdout or stderr");
  if ((fd === 1 || fd === 2) && i === 0) throw invalid("stdout and stderr cannot be used for stdin");
  return fd === 0 || (fd === i && i < 3) ? "inherit" : { __proto__: null, fd };
}

const STANDARD = ["stdin", "stdout", "stderr"];
const coded = (code, message, type) => binding.coded(new type(message), code);

function fromMessage(message, i, isSync) {
  const input = binding.net().inputFrom(message, i === 0 && !isSync);
  if (binding.net().isBlob(input)) return input.size === 0 && binding.net().placeOf(input) === undefined ? "ignore" : fromBlob(input, i);
  if (isSync) throw invalid("ReadableStream cannot be used in sync mode");
  if (i > 2) throw invalid(`ReadableStream cannot be used for stdio[${i}] yet`);
  if (i > 0) throw invalid(`ReadableStream cannot be used for ${STANDARD[i]} yet. Use "pipe" and read subprocess.${STANDARD[i]} instead`);
  if (binding.net().isUnusable(input)) throw coded("ERR_BODY_ALREADY_USED", "ReadableStream has already been used", TypeError);
  return { __proto__: null, stream: input };
}

function fromStream(stream, i, isSync) {
  const blob = binding.net().inputFrom(stream);
  if (blob !== undefined) return fromBlob(blob, i);
  if (i > 2) throw invalid(`ReadableStream cannot be used for stdio[${i}] yet`);
  if (isSync) throw invalid(`'${STANDARD[i]}' ReadableStream cannot be used in sync mode`);
  if (binding.net().isUnusable(stream)) throw coded("ERR_INVALID_STATE", `'${STANDARD[i]}' ReadableStream has already been used`, Error);
  return { __proto__: null, stream };
}

function stdioOf(v, i, otherwise, isSync) {
  if (v === undefined) return otherwise;
  if (v === null) return "ignore";
  if (v instanceof String) v = `${v}`;
  if (typeof v === "string") {
    if (v === "socket-fd" && i < 3) throw invalid("stdio: 'socket-fd' is only supported at indices >= 3");
    if (v === "socket-fd" && isSync) throw invalid("stdio: 'socket-fd' cannot be used with spawnSync");
    if (v === "ipc") return i < 3 ? "ignore" : v;
    if (v === "inherit" || v === "ignore" || v === "pipe" || v === "socket-fd") return v;
    if (v === "overlapped") return "pipe";
    throw invalid("stdio must be an array of 'inherit', 'pipe', 'ignore', Bun.file(pathOrFd), number, or null");
  }
  if (typeof v === "number") return fromDescriptor(Math.trunc(v || 0), i);
  if (binding.net().isBlob(v)) return fromBlob(v, i);
  if (v instanceof Request || v instanceof Response) return fromMessage(v, i, isSync);
  const isBinary = ArrayBuffer.isView(v) || require("internal/types").isAnyArrayBuffer(v);
  const stream = isBinary || !isObject(v) ? undefined : v instanceof ReadableStream ? v : binding.net().asStream(v);
  if (stream !== undefined) return fromStream(stream, i, isSync);
  if (!isBinary) throw invalid("stdio must be an array of 'inherit', 'ignore', or null");
  if (v.byteLength === 0) return "ignore";
  if (i === 1 || i === 2) throw invalid("ArrayBufferView cannot be used for stdout/stderr yet");
  const file = i === 0 && binding.fileInMemory(bytesOf(v));
  return file ? { __proto__: null, file } : { __proto__: null, bytes: new Uint8Array(bytesOf(v)) };
}

const NO_DETAILS = { __proto__: null };
const detailsOf = how => (typeof how === "string" ? NO_DETAILS : how);
const isPiped = how => how === "pipe" || (detailsOf(how).bytes ?? detailsOf(how).file ?? detailsOf(how).stream) !== undefined;

function integerOf(v, name, least, most) {
  if (typeof v !== "number") throw invalid(`The "${name}" property must be of type number. Received ${typeof v}`);
  if (v !== v) return 0;
  if (v !== Math.floor(v)) throw invalid(`The "${name}" property must be of type integer. Received number`);
  if (v >= least && v <= most) return v;
  throw coded("ERR_OUT_OF_RANGE", `The value of "${name}" is out of range. It must be >= ${least} and <= ${most}. Received ${v}`, RangeError);
}

function cgroupOf(v) {
  if (v instanceof String) v = `${v}`;
  if (typeof v === "string") return withoutNull("property 'options.cgroup'", v);
  if (typeof v !== "number") throw errors.ERR_INVALID_ARG_TYPE("cgroup", "of type string or number", v);
  if (v !== v) throw errors.ERR_OUT_OF_RANGE("cgroup", "an integer", v);
  return integerOf(v, "cgroup", 0, 2147483647);
}

/** Where the child enters itself */
function openMembers(cgroup) {
  const fs = binding.fs();
  const dir = typeof cgroup === "string" ? cgroup : `/proc/self/fd/${cgroup}`;
  const read = name => (fs.existsSync(`${dir}/${name}`) ? fs.readFileSync(`${dir}/${name}`, "latin1") : undefined);
  close(typeof cgroup === "string" ? open(cgroup, 0o200000, 0) : binding.duplicate(cgroup));
  const freeze = read("cgroup.freeze");
  const isFrozen =
    freeze === undefined
      ? read("freezer.state")?.startsWith("THAWED") === false
      : freeze.startsWith("1") || read("cgroup.events")?.includes("frozen 1");
  if (isFrozen) throw blame(cgroup, -16);
  try {
    const members = open(`${dir}/cgroup.procs`, 1, 0);
    return fs.existsSync(`${dir}/tasks`) ? (close(members), open(`${dir}/tasks`, 1, 0)) : members;
  } catch (e) {
    throw blame(cgroup, e.errno);
  }
}

function blame(cgroup, errno) {
  return typeof cgroup === "string" ? binding.net().systemError(errno, "clone3", cgroup) : Object.assign(binding.net().systemError(errno, "clone3", ""), { fd: cgroup });
}

function callbackOf(options, name) {
  const f = unlessEmpty(options[name]);
  if (f !== undefined && typeof f !== "function") throw invalid(`${name} must be a function or undefined`);
  if (!f) return undefined;
  const context = binding.asyncContext();
  return function () {
    const before = binding.asyncContext();
    binding.setAsyncContext(context);
    try {
      return Reflect.apply(f, this, arguments);
    } finally {
      binding.setAsyncContext(before);
    }
  };
}

const pathIn = o => (o.inherits ? binding.variableAtFirst("PATH") : o.env.findLast(e => e.startsWith("PATH="))?.slice(5));

function locate(name, PATH, cwd) {
  const found = Buffer.byteLength(name) < 4096 ? binding.which(name, { PATH: PATH || "/usr/bin:/bin", cwd }) : null;
  if (found !== null) return found;
  throw Object.assign(new Error(`Executable not found in $PATH: "${name}"`), { code: "ENOENT", path: name, errno: -2 });
}

function optionsOf(first, second, isSync) {
  const given = binding.unpolluted(Array.isArray(first) ? (isObject(second) ? second : {}) : isObject(first) ? first : {});
  const cmd = Array.isArray(first) ? first : unlessEmpty(given.cmd);
  if (cmd === undefined) throw invalid("cmd must be an array");
  const o = { __proto__: null, stdio: ["ignore", "pipe", isSync ? "pipe" : "inherit"] };
  const argv0 = withoutNull("property 'options.argv0'", `${given.argv0 ?? ""}`);
  o.cwd = withoutNull("property 'options.cwd'", `${given.cwd ?? ""}`);
  if (isSync && unlessEmpty(given.terminal) !== undefined) throw invalid("terminal option is only supported for Bun.spawn, not Bun.spawnSync");
  if (!isSync && typeof given.ipc === "function") {
    o.serialization = unlessEmpty(given.serialization) ?? "advanced";
    if (typeof o.serialization !== "string") throw invalid("Expected serialization to be a string for 'spawn'.");
    if (o.serialization !== "json" && o.serialization !== "advanced") throw invalid('serialization must be "json" or "advanced"');
    o.ipc = callbackOf(given, "ipc");
  }
  o.signal = unlessEmpty(given.signal);
  if (o.signal !== undefined && !(o.signal instanceof AbortSignal)) throw errors.ERR_INVALID_ARG_TYPE("signal", "of type AbortSignal", o.signal);
  if (o.signal?.aborted) throw errors.abortError(undefined, { cause: o.signal.reason });
  o.onDisconnect = callbackOf(given, "onDisconnect");
  o.onExit = callbackOf(given, "onExit");
  const env = unlessEmpty(given.env);
  o.inherits = env === undefined;
  if (!o.inherits && !isObject(env)) throw invalid("env must be an object");
  o.env = o.inherits ? binding.inheritedLines() : binding.variablesIn(env, refuseVariable);
  const length = typeof cmd === "number" || typeof cmd === "boolean" ? 0 : cmd.length;
  if (length === 0) throw invalid("cmd must not be empty");
  if (!(length <= 4294967293)) throw invalid("cmd array is too large");
  o.args = Array.from({ length }, (arg, i) => ((arg = `${cmd[i]}`).includes("\0") ? refuseNull(`argument 'args[${i}]'`, arg, i === 0 ? JSON.stringify(arg) : undefined) : arg));
  o.file = o.args[0].includes("/") ? o.args[0] : locate(o.args[0], pathIn(o), o.cwd || binding.cwd());
  if (argv0) o.args[0] = argv0;
  try {
    return withTheRest(o, given, isSync);
  } catch (e) {
    detailsOf(o.stdio[0]).file?.close();
    throw e;
  }
}

function withTheRest(o, given, isSync) {
  const { stdio } = given;
  if (stdio != null && !Array.isArray(stdio)) throw invalid("stdio must be an array");
  for (let i = 0; i < stdio?.length; i++) o.stdio[i] = stdioOf(stdio[i], i, i < 3 ? o.stdio[i] : "ignore", isSync);
  for (const i of stdio === undefined ? [0, 2, 1] : []) o.stdio[i] = stdioOf(given[STANDARD[i]], i, o.stdio[i], isSync);
  o.lazy = given.lazy === true;
  o.detached = given.detached === true;
  for (const name of ["uid", "gid"]) if (given[name] != null) o[name] = integerOf(given[name], name, -2147483648, 2147483647);
  if (given.cgroup != null) o.cgroup = cgroupOf(given.cgroup);
  if (given.timeout !== given.timeout) throw errors.ERR_OUT_OF_RANGE("timeout", "a non-negative integer", NaN);
  if (given.timeout != null && given.timeout !== Infinity) o.timeout = Math.min(integerOf(given.timeout, "timeout", 0, Number.MAX_SAFE_INTEGER), 2147483647) || undefined;
  o.killSignal = signalOf(given.killSignal);
  if (o.killSignal === 0) throw errors.ERR_UNKNOWN_SIGNAL(0);
  if (Number.isFinite(given.maxBuffer) && given.maxBuffer >= 1 && o.stdio.slice(0, 3).some(isPiped)) o.maxBuffer = Math.trunc(given.maxBuffer);
  const terminal = isSync ? undefined : unlessEmpty(given.terminal);
  if (terminal !== undefined) attach(o, terminal);
  return o;
}

function attach(o, terminal) {
  o.ownsTerminal = binding.peerOfTerminal(terminal) === undefined;
  if (o.ownsTerminal && !isObject(terminal)) throw invalid("terminal must be a Terminal object or options object");
  if (!o.ownsTerminal && terminal.closed) throw invalid("terminal is closed");
  if (binding.isForOneChild(terminal)) throw invalid("terminal was created inline by a previous spawn and cannot be reused");
  o.terminal = o.ownsTerminal ? new (binding.terminalClass())(terminal) : terminal;
  detailsOf(o.stdio[0]).file?.close();
  o.stdio.fill({ __proto__: null, fd: binding.peerOfTerminal(o.terminal) }, 0, 3);
}

const unwatched = errno => binding.net().systemError(errno, "epoll_ctl", "");

/** As if the child did it, in its directory */
function openForChild(o, path, flags) {
  try {
    return open(o.cwd && path && path[0] !== "/" ? `${o.cwd}/${path}` : path, flags, 0o664);
  } catch (e) {
    throw binding.net().systemError(e.errno, "posix_spawn", o.args[0]);
  }
}

/** The number of the process, and our end of each pipe. */
function start(o, keepsInput) {
  if (o.ipc) {
    const fd = o.stdio.includes("ipc") ? o.stdio.lastIndexOf("ipc") : o.stdio.push("ipc") - 1;
    o.env.push(`NODE_CHANNEL_FD=${fd}`, `NODE_CHANNEL_SERIALIZATION_MODE=${o.serialization}`);
  }
  const file = detailsOf(o.stdio[0]).file ?? (detailsOf(o.stdio[0]).bytes && binding.fileInMemory(detailsOf(o.stdio[0]).bytes));
  if (file) (o.stdio[0] = { __proto__: null, file }), counters.spawn_memfd++;
  const ours = o.stdio.map(() => undefined);
  const opened = file ? [file] : [];
  const keep = fd => (opened.push(fd), fd);
  const isClosed = o.stdio.map((how, i) => (how === "inherit" || (i < 3 && detailsOf(how).fd !== undefined)) && !binding.makeBlocking(detailsOf(how).fd ?? i, i < 3));
  try {
    const members = o.cgroup === undefined ? undefined : keep(openMembers(o.cgroup));
    const theirs = o.stdio.map((how, i) => {
      if (how === "inherit" && (i > 2 || !isClosed[i])) return isClosed[i] ? 2 ** 30 : i;
      if (how === "ignore" || how === "inherit") return i < 3 ? keep(open("/dev/null", 2, 0)) : -1;
      if (detailsOf(how).fd !== undefined || detailsOf(how).file !== undefined) return detailsOf(how).fd ?? detailsOf(how).file;
      if (detailsOf(how).path !== undefined) return keep(openForChild(o, detailsOf(how).path, [0o100, 0o101, 0o101][i] ?? 0o102));
      const [a, b] = socketPair();
      ours[i] = a;
      return keep(b);
    });
    const [pid, process] = launch(o.file, o.args, o.env, o.cwd, theirs, o.detached, o.uid, o.gid, o.ownsTerminal, members, o.inherits);
    if (o.ownsTerminal) binding.keepForOneChild(o.terminal);
    if (file && keepsInput) opened.shift();
    return [pid, ours, process];
  } catch (e) {
    ours.forEach(fd => close(fd));
    if (o.ownsTerminal) binding.abandonTerminal(o.terminal);
    if (e.syscall === "clone3" && e.path === undefined) throw blame(o.cgroup, e.errno);
    if (e.syscall === "posix_spawn") throw binding.net().systemError(e.errno, e.syscall, o.args[0]);
    if (e.code === "ENOENT" && o.cwd && !binding.exists(o.cwd)) Object.assign(e, { message: e.message.replace(o.file, o.cwd), path: o.cwd });
    throw e;
  } finally {
    opened.forEach(fd => close(fd));
  }
}

class ResourceUsage {
  #all;

  constructor(ending) {
    this.#all = ending;
  }

  get contextSwitches() {
    return { __proto__: null, voluntary: this.#all[17], involuntary: this.#all[18] };
  }

  get cpuTime() {
    const [user, system] = [1, 3].map(i => BigInt(this.#all[i] * 1e6 + this.#all[i + 1]));
    return { __proto__: null, user, system, total: user + system };
  }

  get maxRSS() {
    return this.#all[5] * 1024;
  }

  get messages() {
    return { __proto__: null, sent: this.#all[14], received: this.#all[15] };
  }

  get ops() {
    return { __proto__: null, in: this.#all[12], out: this.#all[13] };
  }

  get shmSize() {
    return this.#all[6];
  }

  get signalCount() {
    return this.#all[16];
  }

  get swapCount() {
    return this.#all[11];
  }
}

const codeIn = status => ((status & 127) === 0 ? (status >> 8) & 255 : null);
const signalIn = status => ((status & 127) === 0 || status < 0 ? null : nameOfSignal(status & 127));

function tryToKill(process, signal) {
  try {
    process.signal(signal);
  } catch {}
}

const UNKNOWN = Array(19).fill(0).with(0, -1);
let partsOf, isSubprocess;

class Subprocess {
  #pid;
  #options;
  #fds;
  #streams = [undefined, undefined, undefined];
  #outputs = [undefined, undefined, undefined];
  #sink;
  #ending;
  /** Why it is not known how it has ended */
  #trouble;
  #exited;
  #isCutShort = false;
  #isInputTaken = false;
  #process;
  #numbers;
  #channel;

  static {
    partsOf = child => ({ sink: child.#isInputTaken ? undefined : child.#sink, stdout: child.#outputs[1], stderr: child.#outputs[2] });
    isSubprocess = v => Object(v) === v && #pid in v;
  }

  constructor(o) {
    [this.#pid, this.#fds, this.#process] = start(o, true);
    this.#options = o;
    this.#numbers = o.stdio.map(() => undefined);
    started.add(this);
    const deaf = this.#fds[0]?.expect(true) ?? 0;
    if (deaf < 0 && !detailsOf(o.stdio[0]).bytes) throw (this.#undo(), detailsOf(o.stdio[0]).stream?.cancel().catch(() => {}), unwatched(deaf));
    if (this.#fds[0] !== undefined && deaf === 0) this.#sink = binding.net().newFileSink(this.#fds[0], true);
    if (detailsOf(o.stdio[0]).stream) this.#feed(detailsOf(o.stdio[0]).stream);
    const stop = () => {
      this.#isCutShort = true;
      tryToKill(this.#process, o.killSignal);
    };
    const timer = o.timeout && setTimeout(stop, o.timeout);
    o.signal?.addEventListener("abort", stop);
    if (o.signal?.aborted) stop();
    for (const i of [1, 2]) if (o.stdio[i] === "pipe") this.#outputs[i] = binding.net().newChildOutput(this.#fds[i], o.maxBuffer, stop);
    if (detailsOf(o.stdio[0]).bytes && deaf === 0) Promise.all([this.#sink.write(detailsOf(o.stdio[0]).bytes), this.#sink.end()]).catch(() => {});
    if (o.ipc) this.#channel = require("internal/ipc").toChild(this, this.#fds[o.stdio.lastIndexOf("ipc")], o.serialization, o.ipc, o.onDisconnect);
    o.stdio.forEach((how, i) => how === "socket-fd" && deaf === 0 && (this.#numbers[i] = this.#fds[i].release()));
    if (!o.lazy) this.#outputs.forEach(out => out?.resume());
    const blind = this.#process.expect(false);
    const ended = () => {
      const ending = this.#process.reap();
      close(this.#process);
      detailsOf(o.stdio[0]).file?.close();
      clearTimeout(timer);
      o.signal?.removeEventListener("abort", stop);
      if (typeof ending === "number") this.#trouble = blind < 0 ? unwatched(ending) : binding.net().systemError(ending, "waitpid", "");
      this.#end(this.#trouble ? UNKNOWN : ending);
    };
    if (deaf < 0) close(this.#fds[0]), tryToKill(this.#process, 9);
    if (blind === 0) this.#process.once(false, ended);
    else {
      this.#process.putDown(blind);
      try {
        ended();
      } catch (e) {
        reportError(e);
      }
    }
    if (deaf < 0) throw unwatched(deaf);
  }

  #undo() {
    started.delete(this);
    this.#fds.forEach(close);
    detailsOf(this.#options.stdio[0]).file?.close();
    this.#process.putDown(0);
    close(this.#process);
  }

  #feed(stream) {
    const { onLeave } = binding;
    if (onLeave) binding.onLeave = code => (this.#undo(), onLeave(code));
    try {
      binding.net().pipeToSink(stream, this.#sink).catch(() => {});
    } catch (e) {
      this.#undo();
      throw e;
    } finally {
      if (onLeave) binding.onLeave = onLeave;
    }
  }

  #end(ending) {
    this.#ending = ending;
    started.delete(this);
    if (binding.isLeftOver()) return;
    if (this.#options.ownsTerminal) binding.childOfTerminalEnded(this.#options.terminal);
    this.#outputs.forEach(out => out?.resume());
    if (this.#isCutShort) this.#outputs.forEach(out => out?.close());
    // Who has inherited the channel may end with the input.
    if (this.#channel) this.#channel.channel.beforeExit(), binding.drainTicksAndJobs();
    this.#settleInput();
    if (this.#sink) binding.net().abandonSink(this.#sink, ending[0] === 0);
    for (const out of this.#outputs) if (out?.readBeforeExit()) binding.drainTicksAndJobs();
    const exited = this.#exited;
    this.#exited = undefined;
    if (exited) this.#trouble ? exited.reject(this.#trouble) : exited.resolve(this.exitCode ?? 128 + (ending[0] & 127)), binding.drainTicksAndJobs();
    try {
      this.#options.onExit?.call(this, this, this.exitCode, this.signalCode, this.#trouble);
    } finally {
      this.#channel?.channel.closeAfterExit();
    }
  }

  #output(i) {
    if (this.#options.terminal) return null;
    return (this.#streams[i] ??= this.#outputs[i]?.toStream() ?? detailsOf(this.#options.stdio[i]).fd);
  }

  get connected() {
    return this.#channel?.isConnected ?? false;
  }

  disconnect() {
    this.#channel?.disconnect();
  }

  get exitCode() {
    return this.#ending ? codeIn(this.#ending[0]) : null;
  }

  get exited() {
    if (this.#trouble) return Promise.reject(this.#trouble);
    if (this.#ending) return Promise.resolve(this.exitCode ?? 128 + (this.#ending[0] & 127));
    return (this.#exited ??= Promise.withResolvers()).promise;
  }

  kill(signal) {
    this.#process.signal(signalOf(signal));
  }

  get killed() {
    return this.#ending !== undefined && this.#ending !== UNKNOWN;
  }

  get pid() {
    return this.#pid;
  }

  get readable() {
    return this.#output(1);
  }

  ref() {
    this.#reference(true);
  }

  #reference(yes) {
    this.#process.reference(yes);
    if (!this.#isInputTaken) this.#sink?.[yes ? "ref" : "unref"]();
    this.#outputs.forEach(out => out?.reference(yes));
  }

  resourceUsage() {
    return this.#ending && new ResourceUsage(this.#ending);
  }

  send(message, handle, options, callback) {
    const why = this.#ending ? "cannot be used after the process has exited." : "can only be used if an IPC channel is open.";
    return require("internal/ipc").send(this.#channel, "Subprocess.send() " + why, message, handle, options, callback);
  }

  get signalCode() {
    return this.#ending ? signalIn(this.#ending[0]) : null;
  }

  get stderr() {
    return this.#output(2);
  }

  get stdin() {
    const how = this.#options.stdio[0];
    if (this.#options.terminal) return null;
    if (how !== "pipe") return detailsOf(how).stream ?? detailsOf(how).fd;
    this.#settleInput();
    return this.#sink;
  }

  #settleInput() {
    if (!this.#isInputTaken && this.#sink && binding.net().hasSinkClosed(this.#sink)) this.#sink = undefined;
    this.#isInputTaken = true;
  }

  get stdio() {
    return this.#options.stdio.map((how, i) => (i < 3 ? null : how === "pipe" ? (this.#numbers[i] ??= this.#fds[i].release()) : (this.#numbers[i] ?? detailsOf(how).fd ?? null)));
  }

  get stdout() {
    return this.#output(1);
  }

  get terminal() {
    return this.#options.terminal;
  }

  unref() {
    this.#reference(false);
  }

  get writable() {
    return this.stdin;
  }

  [Symbol.asyncDispose]() {
    if (this.#ending) return undefined;
    this.unref();
    this.#process.reference(true);
    this.#process.signal(this.#options.killSignal);
    return this.exited;
  }
}
withLengths(Subprocess.prototype, { send: 1 });
guardMembers(Subprocess, isSubprocess, { enumerable: true, configurable: false });
for (const key of Object.getOwnPropertyNames(ResourceUsage.prototype).slice(1))
  Object.defineProperty(ResourceUsage.prototype, key, { __proto__: null, enumerable: true, configurable: false });
for (const { name, prototype } of [Subprocess, ResourceUsage]) {
  Object.defineProperty(prototype, Symbol.toStringTag, { __proto__: null, value: name, configurable: true });
  delete prototype.constructor;
}

function spawnSync(first, second) {
  const o = optionsOf(first, second, true);
  if (o.stdio[0] === "pipe") o.stdio[0] = "ignore";
  const [pid, fds, process] = start(o);
  if (fds.every(fd => fd === undefined) && !o.signal && !o.timeout) counters.spawnSync_blocking++;
  const waiting = new Set();
  const chunks = [[], [], []];
  const totals = [0, 0, 0];
  const done = fd => waiting.delete(fd) && close(fd);
  const endOfTest = binding.now() + (binding.isInTests ? binding.mocking().timeLeftInTest() : Infinity);
  const deadline = Math.min(binding.now() + Math.min(o.timeout ?? Infinity, binding.timeLeftOf(o.signal)), endOfTest);
  let input = detailsOf(o.stdio[0]).bytes;
  let isLate = false;
  let isFull = false;
  let lost;
  fds.forEach((fd, i) => (fd !== undefined && (i === 1 || i === 2 || (i === 0 && input)) ? waiting.add(fd) : close(fd)));
  const stop = () => (tryToKill(process, o.killSignal), fds.forEach(done));
  const giveUp = e => (process.putDown(0), fds.forEach(done), close(process), poll?.close(), e);
  const read = i => {
    for (let count = true; count && waiting.has(fds[i]); ) {
      count = fds[i].gather(o.maxBuffer && Math.max(o.maxBuffer - totals[i], 0) + 65536);
      if (count === null) done(fds[i]);
      if (count && totals[i] >>> 22 !== (totals[i] + count) >>> 22) chunks[i].push(fds[i].take());
      if (count && (totals[i] += count) > o.maxBuffer) (isFull = true), stop();
      if (deadline !== Infinity) break;
    }
  };
  let poll;
  if (waiting.size > 0 || deadline !== Infinity) {
    try {
      poll = binding.newPoll();
    } catch (e) {
      throw giveUp(Object.assign(e, { message: "spawnSync failed to initialize its event loop (system resource exhaustion)" }));
    }
    for (const i of [1, 2]) {
      const result = waiting.has(fds[i]) ? poll.add(fds[i], 1, 1 << i) : 0;
      if (result < 0) (lost ??= unwatched(result)), done(fds[i]);
    }
    const deaf = input ? poll.add(fds[0], 4, 1) : 0;
    if (deaf < 0) throw giveUp(unwatched(deaf));
    const blind = poll.add(process, 1, 8);
    if (blind === 0) waiting.add(process);
    else if ((process.putDown(blind), typeof process.reap() === "number")) throw giveUp(unwatched(blind));
    else done(fds[0]);
  }
  const child = { kill: () => process.signal(15) };
  started.add(child);
  if (o.signal?.aborted) stop();
  while (waiting.size > 0) {
    const left = isLate ? Infinity : Math.max(Math.ceil(deadline - binding.now()), 0);
    if (left === 0) (isLate = true), deadline === endOfTest && binding.mocking().endTestInTime(true), stop();
    const heard = poll.heard(left === Infinity ? -1 : left);
    if (heard & 8 && process.hasEnded()) waiting.delete(process), done(fds[0]), waiting.size > 0 && poll.add(process, 0, 0);
    for (let i = 0; i < 3; i++) {
      if ((heard & (1 << i)) === 0 || !waiting.has(fds[i])) continue;
      try {
        if (i > 0) read(i);
        else if ((input = input.subarray(fds[0].write(input))).length === 0) done(fds[0]);
      } catch (e) {
        if (i > 0) lost ??= e;
        done(fds[i]);
      }
    }
  }
  started.delete(child);
  poll?.close();
  const reaped = process.reap(), ending = typeof reaped === "number" ? UNKNOWN : reaped;
  close(process);
  if (totals.some(total => total > 2 ** 32)) throw new RangeError("Out of memory");
  if (lost) throw Object.assign(lost, { pid, exitCode: codeIn(ending[0]) }, signalIn(ending[0]) === null ? {} : { signalCode: signalIn(ending[0]) });
  const whole = (before, last) => (before.length === 0 ? Buffer.from(last.buffer) : Buffer.concat([...before, last]));
  const output = i => (o.stdio[i] === "pipe" ? whole(chunks[i], fds[i].take()) : detailsOf(o.stdio[i]).fd);
  const result = { exitCode: codeIn(ending[0]) };
  if (signalIn(ending[0]) !== null) result.signalCode = signalIn(ending[0]);
  Object.assign(result, { stdout: output(1), stderr: output(2), success: result.exitCode === 0, resourceUsage: new ResourceUsage(ending) });
  if (o.timeout) result.exitedDueToTimeout = isLate;
  if (o.maxBuffer) result.exitedDueToMaxBuffer = isFull;
  result.pid = pid;
  if (isLate && deadline === endOfTest) binding.mocking().endTestInTime(false);
  return result;
}

module.exports = {
  spawn: function spawn(cmdOrOptions, options) {
    return new Subprocess(optionsOf(cmdOrOptions, options, false));
  },
  spawnSync,
  signalOf,
  counters,
  partsOf: child => partsOf(child),
  forgetDangling: () => started.clear(),
  killDangling() {
    const count = started.size;
    started.forEach(child => child.kill());
    started.clear();
    return count;
  },
};

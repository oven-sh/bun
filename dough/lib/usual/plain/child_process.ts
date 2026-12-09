"use dough";
import { EventEmitter } from "node:events";
import * as raw from "node:io/raw";
import { fileURLToPath } from "node:url";
import { numberOf, outcomeOf, run, start } from "./child-start.ts";
import { adopted } from "./net-sockets.ts";

const errors = require("internal/errors"), MOST = 1024 * 1024, custom = Symbol.for("nodejs.util.promisify.custom");

function mustLackZeros(text, name) {
  if (typeof text === "string" && text.includes("\0")) throw errors.ERR_INVALID_ARG_VALUE(name, text, "must be a string without null bytes");
}

function stdioFrom(given = "pipe") {
  const isWrong = it => $$coded("TypeError", "ERR_INVALID_OPT_VALUE", `The value "${it}" is invalid for option "stdio"`);
  if (typeof given === "string" ? !["pipe", "ignore", "inherit", "overlapped"].includes(given) : !Array.isArray(given)) throw isWrong(given);
  const all = typeof given === "string" ? [given, given, given] : Array.from({ length: Math.max(given.length, 3) }, (_, i) => given[i] ?? (i < 3 ? "pipe" : "ignore"));
  return all.map((it, i) => {
    $$check(it !== "ipc" && (typeof it !== "object" || typeof it.fd === "number"));
    if (typeof it === "string" && !["pipe", "ignore", "inherit", "overlapped"].includes(it)) throw isWrong(it);
    return it === "inherit" ? i : it === "ignore" ? undefined : it === "overlapped" ? "pipe" : (it.fd ?? it);
  });
}

function prepared(file, args, options) {
  errors.expectString(file, "file");
  mustLackZeros(file, "file");
  if (file === "") throw errors.ERR_INVALID_ARG_VALUE("file", file, "cannot be empty");
  if (args != null && typeof args !== "object") throw errors.ERR_INVALID_ARG_TYPE("args", "of type object", args);
  if (args != null && !Array.isArray(args)) [args, options] = [[], args];
  args?.forEach((it, i) => mustLackZeros(it, `args[${i}]`));
  if (options !== undefined) errors.expectObject(options, "options");
  $$unheeded(options, "cgroup serialization");
  const { cwd, shell, argv0, timeout, maxBuffer, killSignal } = options ?? {}, texts = (args ?? []).map(it => `${it}`);
  if (cwd != null && typeof cwd !== "string" && !(cwd instanceof URL) && !Buffer.isBuffer(cwd)) throw errors.ERR_INVALID_ARG_TYPE("options.cwd", "of type string or an instance of Buffer or URL", cwd);
  if (shell != null && typeof shell !== "boolean" && typeof shell !== "string") throw errors.ERR_INVALID_ARG_TYPE("options.shell", "one of type boolean or string", shell);
  if (timeout != null && !(Number.isInteger(timeout) && timeout >= 0)) throw errors.ERR_OUT_OF_RANGE("timeout", "an unsigned integer", timeout);
  if (maxBuffer != null && !(maxBuffer >= 0)) throw errors.ERR_OUT_OF_RANGE("options.maxBuffer", "a positive number", maxBuffer);
  const runs = !shell ? file : typeof shell === "string" ? shell : "/bin/sh", all = [argv0 ?? runs, ...(shell ? ["-c", [file, ...texts].join(" ")] : texts)];
  return { ...options, file: runs, args: all, cwd: cwd instanceof URL ? fileURLToPath(cwd) : cwd == null ? undefined : `${cwd}`, stdio: stdioFrom(options?.stdio), killSignal: numberOf(killSignal ?? 15) };
}

export class ChildProcess extends EventEmitter {
  #over;
  #left = 1;
  connected = false;
  signalCode = null;
  exitCode = null;
  killed = false;
  channel = undefined;

  #closed() {
    if (--this.#left === 0) this.emit("close", this.exitCode, this.signalCode);
  }

  #ended(code, signal) {
    [this.exitCode, this.signalCode, this.#over] = [code, signal, undefined];
    this.stdin?.destroy();
    this.emit("exit", code, signal);
    process.nextTick(() => {
      for (const it of this.stdio.slice(1)) if (it?.readable) it.resume();
      this.#closed();
    });
  }

  spawn(options) {
    let made;
    [this.spawnfile, this.spawnargs] = [options.file, options.args];
    try {
      made = start(options.file, options.args, options);
    } catch (e) {
      if (!["EACCES", "EAGAIN", "EMFILE", "ENFILE", "ENOENT"].includes(e.code)) throw e;
      made = { ends: options.stdio.map(it => (it === "pipe" ? -1 : undefined)) };
      process.nextTick(() => {
        this.emit("error", Object.assign(e, { syscall: "spawn " + options.file, spawnargs: options.args.slice(1) }));
        this.emit("close", e.errno);
      });
    }
    this.pid = made.pid;
    this.stdio = made.ends.map((fd, i) => (fd === undefined ? null : adopted(fd, { readable: i > 0, writable: i === 0 || i > 2 })));
    [this.stdin, this.stdout, this.stderr] = this.stdio;
    if (this.stdin) $$lacks(this.stdin, "fd path flags mode flush start pos open close autoClose constructor");
    for (const it of [this.stdout, this.stderr]) if (it) $$lacks(it, "constructor");
    if (made.pid === undefined) return this.stdio.forEach(it => it?.destroy());
    for (const it of this.stdio.slice(1)) if (it !== null) this.#left++, it.once("close", () => this.#closed()), it.read(0);
    const over = raw.follow(made.pid);
    this.#over = raw.watch(over, false, () => (raw.close(over), this.#ended(...outcomeOf(made.pid))));
    this.#over.isLate = true;
    process.nextTick(() => this.emit("spawn"));
  }

  kill(signal = 15) {
    const number = numberOf(signal);
    return this.#over !== undefined && raw.kill(this.pid, number) === 0 && (this.killed = true);
  }

  ref() {
    if (this.#over !== undefined) this.#over.isWaitedFor = true;
  }

  unref() {
    if (this.#over !== undefined) this.#over.isWaitedFor = false;
  }

  [Symbol.dispose]() {
    if (!this.killed) this.kill();
  }
}

$$unlisted(ChildProcess.prototype);

export function spawn(file, args, options) {
  const all = prepared(file, args, options), child = new ChildProcess(), { signal, timeout, killSignal } = all;
  child.spawn(all);
  if (timeout > 0) {
    const timer = setTimeout(() => child.kill(killSignal), timeout);
    child.once("exit", () => clearTimeout(timer));
  }
  if (signal) {
    const abort = () => child.kill(killSignal) && child.emit("error", $$abortError(signal.reason));
    if (signal.aborted) process.nextTick(abort);
    else signal.addEventListener("abort", abort, { once: true }), child.once("exit", () => signal.removeEventListener("abort", abort));
  }
  return child;
}

export function execFile(file, args, options, done) {
  if (typeof args === "function") [args, options, done] = [[], undefined, args];
  else if (args != null && typeof args === "object" && !Array.isArray(args)) [args, options, done] = [[], args, options];
  if (typeof options === "function") [options, done] = [undefined, options];
  if (done != null) errors.expectFunction(done, "callback");
  const { encoding = "utf8", timeout = 0, maxBuffer = MOST, killSignal = "SIGTERM", ...rest } = options ?? {}, isText = encoding !== "buffer" && Buffer.isEncoding(encoding);
  const child = spawn(file, args ?? [], { ...rest, stdio: undefined }), cmd = [file, ...(args ?? [])].join(" "), chunks = { stdout: [], stderr: [] };
  let failure = null, isKilled = false, isOver = false;
  const stop = () => {
    child.stdout.destroy();
    child.stderr.destroy();
    isKilled = true;
    child.kill(killSignal);
  };
  const timer = timeout > 0 ? setTimeout(stop, timeout) : undefined, all = name => (isText ? chunks[name].join("") : Buffer.concat(chunks[name]));
  const end = (code, signal) => {
    if (isOver) return;
    isOver = true;
    clearTimeout(timer);
    if (failure === null && code === 0 && signal === null) return done?.(null, all("stdout"), all("stderr"));
    failure ??= Object.assign(new Error(`Command failed: ${cmd}${all("stderr").length > 0 ? "\n" + all("stderr") : ""}`), { code, killed: child.killed || isKilled, signal });
    done?.(Object.assign(failure, { cmd }), all("stdout"), all("stderr"));
  };
  for (const name of ["stdout", "stderr"]) {
    let size = 0;
    if (isText) child[name].setEncoding(encoding);
    child[name].on("data", chunk => {
      const length = Buffer.byteLength(chunk, encoding), room = maxBuffer - size;
      chunks[name].push(length > room ? chunk.slice(0, room) : chunk);
      if ((size += length) <= maxBuffer) return;
      failure = $$coded("RangeError", "ERR_CHILD_PROCESS_STDIO_MAXBUFFER", name + " maxBuffer length exceeded");
      stop();
    });
  }
  child.on("close", end);
  child.on("error", e => ((failure = e), child.stdout.destroy(), child.stderr.destroy(), end()));
  return child;
}

export function exec(command, options, done) {
  errors.expectString(command, "command");
  mustLackZeros(command, "command");
  if (typeof options === "function") [options, done] = [undefined, options];
  return execFile(command, { ...options, shell: typeof options?.shell === "string" ? options.shell : true }, done);
}

for (const f of [exec, execFile]) {
  const value = (...args) => {
    const { promise, resolve, reject } = Promise.withResolvers();
    return Object.assign(promise, { child: f(...args, (e, stdout, stderr) => (e === null ? resolve({ stdout, stderr }) : reject(Object.assign(e, { stdout, stderr })))) });
  };
  Object.defineProperty(f, custom, { value });
}

export function spawnSync(file, args, options) {
  const all = { maxBuffer: MOST, ...prepared(file, args, options) }, { input, encoding } = all, about = { syscall: "spawnSync " + all.file, spawnargs: all.args.slice(1) };
  if (input != null && typeof input !== "string" && !ArrayBuffer.isView(input)) throw errors.ERR_INVALID_ARG_TYPE("options.stdio[0]", "of type string or an instance of Buffer, TypedArray, or DataView", input);
  if (input) all.stdio[0] = "pipe";
  let made;
  try {
    made = start(all.file, all.args, all);
  } catch (e) {
    return { signal: null, status: null, output: null, pid: 0, error: Object.assign(e, about), stdout: undefined, stderr: undefined };
  }
  const { outcome: [status, signal], why, output } = run(made, { ...all, input: !input ? undefined : typeof input === "string" ? Buffer.from(input, encoding === "buffer" ? undefined : encoding) : Buffer.from(input.buffer, input.byteOffset, input.byteLength) });
  const seen = output.map(it => (it !== null && encoding && encoding !== "buffer" ? it.toString(encoding) : it));
  const error = why && Object.assign(new Error(`${about.syscall} ${why}` + (why === "ENOBUFS" ? " (stdout or stderr buffer reached maxBuffer size limit)" : "")), { path: all.file, syscall: about.syscall, errno: why === "ENOBUFS" ? -105 : -110, code: why, ...about });
  if (error) Object.defineProperty(error, "name", { value: "SystemError", writable: true, configurable: true });
  return { signal, status, output: seen, pid: made.pid, ...(error && { error }), stdout: seen[1], stderr: seen[2] };
}

function checked(result, options, cmd) {
  if (!options?.stdio && result.stderr) process.stderr.write(result.stderr);
  const { error, ...rest } = result;
  if (error) throw Object.assign(error, rest);
  if (result.status !== 0) throw Object.assign(new Error(`Command failed: ${cmd}${result.stderr?.length > 0 ? "\n" + result.stderr : ""}`), rest);
  return result.stdout;
}

export function execFileSync(file, args, options) {
  if (args != null && typeof args === "object" && !Array.isArray(args)) [args, options] = [[], args];
  return checked(spawnSync(file, args, options ?? undefined), options, [options?.argv0 ?? file, ...(args ?? [])].join(" "));
}

export function execSync(command, options) {
  errors.expectString(command, "command");
  mustLackZeros(command, "command");
  return checked(spawnSync(command, { ...options, shell: typeof options?.shell === "string" ? options.shell : true }), options, command);
}

import { AbortSignal } from "./abort.ts";
import { $textIn, Buffer } from "./bytes.ts";
import { $AbortError, $CodedRangeError, $CodedTypeError, $isOutOfRange } from "./coded.ts";
import { $inspected } from "./inspecting.ts";
import EventEmitter from "./node-events.ts";
import { $pathFrom } from "./node-fs.ts";
import { NOTHING, NotStarted, numberOf, Outcome, PIPE, Plan } from "./node-io-child.ts";
import { close, follow, kill, receive, send } from "./node-io-raw.ts";
import { $Done, $listener, $setting, Readable, Writable } from "./streams.ts";
import { clearTimeout, setTimeout } from "./timers.ts";
import { $watchFor, Watch } from "./watching.ts";

declare function $isWrittenOver(name): boolean;

const MOST = 1024 * 1024;

function mustLackZeros(text: string, name: string): string {
  if (text.includes("\0")) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The argument '" + name + "' must be a string without null bytes. Received " + $inspected(text));
  return text;
}

function descriptorFor<T>(given: T, i: int): i32 {
  return $asMade(given, (it): i32 => {
    if (it == null) return i < 3 ? PIPE : NOTHING;
    if (typeof it === "number") return it | 0;
    if (typeof it !== "string") return "fd" in it ? it.fd! | 0 : ($leaveClosed("This is there for programs without types"), NOTHING);
    check(it !== "ipc");
    if (!["pipe", "ignore", "inherit", "overlapped"].includes(it)) throw new $CodedTypeError("ERR_INVALID_OPT_VALUE", 'The value "' + it + '" is invalid for option "stdio"');
    return it === "inherit" ? i | 0 : it === "ignore" ? NOTHING : PIPE;
  });
}

function planFor(file: string, args, options, stdio, needsShell: boolean): Plan {
  if ($isDynamic(options) || $isDynamic(args) || (options != null && ("cgroup" in options || "serialization" in options))) $leaveClosed("What is asked of this process is not known");
  if (mustLackZeros(file, needsShell ? "command" : "file") === "") throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The argument 'file' cannot be empty. Received ''");
  const shell = $setting(options, "shell") || needsShell, cwd = $setting(options, "cwd"), timeout: number = $setting(options, "timeout") ?? 0, most: number = $setting(options, "maxBuffer") ?? 0, words: string[] = [];
  if (args != null) for (const it of args) words.push(mustLackZeros($textOf(it), "args[" + words.length + "]"));
  if (!(Number.isInteger(timeout) && timeout >= 0)) $isOutOfRange("timeout", "an unsigned integer", timeout);
  if (!(most >= 0)) $isOutOfRange("options.maxBuffer", "a positive number", most);
  const plan = new Plan(!shell ? file : typeof shell === "string" ? shell : "/bin/sh");
  plan.args.push($setting(options, "argv0") ?? plan.file, ...(shell ? ["-c", [file, ...words].join(" ")] : words));
  if (cwd != null) plan.cwd = $pathFrom(cwd);
  if (stdio != null && typeof stdio !== "string") for (const it of stdio) plan.give(descriptorFor(it, plan.stdio.length));
  while (plan.stdio.length < 3) plan.give(descriptorFor(typeof stdio === "string" ? stdio : undefined, plan.stdio.length));
  plan.setEnv($setting(options, "env") ?? process.env);
  plan.isDetached = !!$setting(options, "detached");
  plan.user = $setting(options, "uid") ?? -1;
  plan.group = $setting(options, "gid") ?? -1;
  return plan;
}

/** What the process writes */
class Tap extends Readable {
  private waiting: Watch | null = null;
  private isHeld = true;

  constructor(private readonly $fd: i32) {
    super({});
  }

  _read(size: number): void {
    this.waiting = $watchFor(this.$fd, false, () => this.take(size));
    this.waiting.isWaitedFor = this.isHeld;
  }

  private take(size: number): void {
    const got = receive(this.$fd);
    if (typeof got !== "number") this.push(got.length === 0 ? null : got);
    else if (got === -11) this._read(size);
    else if (got === -104) this.push(null);
    else this.destroy($failure(got | 0, "read", "", undefined));
  }

  _destroy(e: unknown, done: $Done): void {
    this.waiting?.stop();
    close(this.$fd);
    done(e);
  }

  private hold(yes: boolean): this {
    this.isHeld = yes;
    if (this.waiting !== null) this.waiting.isWaitedFor = yes;
    return this;
  }

  ref(): this {
    return this.hold(true);
  }

  unref(): this {
    return this.hold(false);
  }

  $calledAs(): string {
    return "Readable";
  }
}

/** What the process reads */
class Feed extends Writable {
  private waiting: Watch | null = null;

  constructor(private readonly $fd: i32) {
    super({});
  }

  _write(chunk: unknown, encoding: string, done: $Done): void {
    const bytes = chunk as Buffer, count = send(this.$fd, bytes);
    if (count < 0) done($failure(count | 0, "write", "", undefined));
    else if (count === bytes.length) done(undefined);
    else this.waiting = $watchFor(this.$fd, true, () => this._write(bytes.subarray(count | 0), encoding, done));
  }

  _destroy(e: unknown, done: $Done): void {
    this.waiting?.stop();
    close(this.$fd);
    done(e);
  }

  $calledAs(): string {
    return "WriteStream";
  }
}

export class ChildProcess extends EventEmitter {
  #over: Watch | null = null;
  #left = 1;
  readonly connected = false;
  signalCode: string | null = null;
  exitCode: number | null = null;
  killed = false;
  spawnfile = "";
  spawnargs: $Shared<string[]> = [];
  pid: number | undefined = undefined;
  stdin: Feed | null = null;
  stdout: Tap | null = null;
  stderr: Tap | null = null;
  stdio: $Shared<(Feed | Tap | null)[]> = [];

  private $isNeverShown(): void {}

  #closed(): void {
    if (--this.#left === 0) this.emit("close", this.exitCode, this.signalCode);
  }

  #ended({ code, signal }: Outcome): void {
    this.exitCode = code;
    this.signalCode = signal;
    this.#over = null;
    this.stdin?.destroy();
    this.emit("exit", code, signal);
    process.nextTick(() => {
      for (const it of [this.stdout, this.stderr]) if (it?.readable === true) it!.resume();
      this.#closed();
    });
  }

  #open(ends: i32[], plan: Plan): void {
    check(plan.stdio.slice(3).every(it => it !== PIPE));
    if (plan.stdio[0] === PIPE) this.stdin = new Feed(ends[0]);
    if (plan.stdio[1] === PIPE) this.stdout = new Tap(ends[1]);
    if (plan.stdio[2] === PIPE) this.stderr = new Tap(ends[2]);
    this.stdio.push(this.stdin, this.stdout, this.stderr, ...plan.stdio.slice(3).map(() => null));
  }

  #fail(e: unknown, plan: Plan): void {
    if (!(e instanceof NotStarted) || !["EACCES", "EAGAIN", "EMFILE", "ENFILE", "ENOENT"].includes(e.code)) throw e;
    e.syscall = "spawn " + plan.file;
    e.spawnargs = plan.args.slice(1);
    process.nextTick(() => {
      this.emit("error", e);
      this.emit("close", e.errno);
    });
    this.#open([NOTHING, NOTHING, NOTHING], plan);
    for (const it of this.stdio) it?.destroy();
  }

  $start(plan: Plan): void {
    this.spawnfile = plan.file;
    this.spawnargs = plan.args.slice();
    try {
      const { pid, ends } = plan.start(), over = follow(pid) | 0, closed = $listener(() => this.#closed());
      this.pid = pid;
      this.#open(ends, plan);
      for (const it of [this.stdout, this.stderr]) if (it !== null) this.#left++, it.once("close", closed), it.read(0);
      this.#over = $watchFor(over, false, () => (close(over), this.#ended(new Outcome(pid))));
      this.#over.isLate = true;
      process.nextTick(() => void this.emit("spawn"));
    } catch (e) {
      this.#fail(e, plan);
    }
  }

  kill(signal?): boolean {
    const number = numberOf(signal ?? 15);
    return this.#over !== null && kill(this.pid! | 0, number) === 0 && (this.killed = true);
  }

  ref(): void {
    if (this.#over !== null) this.#over.isWaitedFor = true;
  }

  unref(): void {
    if (this.#over !== null) this.#over.isWaitedFor = false;
  }

  [Symbol.dispose](): void {
    if (!this.killed) this.kill();
  }
}

export { ChildProcess as ChildProcessByStdio, ChildProcess as ChildProcessWithoutNullStreams };

function signalIn(options) {
  return $isDynamic(options) ? (options?.signal as AbortSignal | undefined) : $setting(options, "signal");
}

function started(file: string, args, options, stdio, timeout: number, needsShell: boolean): ChildProcess {
  const plan = planFor(file, args, options, stdio, needsShell), child = new ChildProcess(), signal = signalIn(options), killSignal = numberOf($setting(options, "killSignal") ?? 15);
  child.$start(plan);
  if (timeout > 0) {
    const timer = setTimeout(() => void child.kill(killSignal), timeout);
    child.once("exit", $listener(() => clearTimeout(timer)));
  }
  if (signal != null) {
    const abort = $listener(() => void (child.kill(killSignal) && child.emit("error", new $AbortError(signal.reason))));
    if (signal.aborted) process.nextTick(abort);
    else signal.addEventListener("abort", abort, { once: true }), child.once("exit", $listener(() => signal.removeEventListener("abort", abort)));
  }
  return child;
}

export function spawn(file: string, args?, options?): ChildProcess {
  return args == null || Array.isArray(args) ? started(file, args, options, $setting(options, "stdio"), $setting(options, "timeout") ?? 0, false) : started(file, undefined, args, $setting(args, "stdio"), $setting(args, "timeout") ?? 0, false);
}

class Failed extends Error {
  constructor(
    message: string,
    public code: number | null,
    public killed: boolean,
    public signal: string | null,
  ) {
    super(message);
  }

  $isNameless(): void {}
}

function textOr(bytes: Buffer, encoding) {
  return encoding == null || ($isWrittenOver("buffer") && encoding === "buffer") ? bytes : $textIn(bytes.$items, encoding);
}

function gathered(file: string, args, options, command: string, done, needsShell: boolean = false): ChildProcess {
  const encoding = $setting(options, "encoding") === undefined ? "utf8" : options.encoding, timeout: number = $setting(options, "timeout") ?? 0, most: number = $setting(options, "maxBuffer") ?? MOST;
  const child = started(file, args, options, undefined, 0, needsShell), killSignal = numberOf($setting(options, "killSignal") ?? 15), chunks: Buffer[][] = [[], []];
  let failure: Error | null = null, isKilled = false, isOver = false;
  const shut = (): void => void (child.stdout!.destroy(), child.stderr!.destroy()), stop = (): void => void (shut(), (isKilled = true), child.kill(killSignal));
  const timer = timeout > 0 ? setTimeout(stop, timeout) : undefined;
  const end = (): void => {
    if (isOver) return;
    isOver = true;
    clearTimeout(timer);
    const stdout = Buffer.concat(chunks[0]), stderr = Buffer.concat(chunks[1]), isFine = failure === null && child.exitCode === 0 && child.signalCode === null;
    if (!isFine) failure ??= new Failed("Command failed: " + command + (stderr.length > 0 ? "\n" + stderr.toString() : ""), child.exitCode, child.killed || isKilled, child.signalCode);
    failure?.$add("cmd", command);
    if (done != null) $calledLoosely(done, [failure, textOr(stdout, encoding), textOr(stderr, encoding)], undefined);
  };
  [child.stdout!, child.stderr!].forEach((from, i) => {
    let size = 0;
    if (typeof encoding === "string" && encoding !== "buffer") from.setEncoding(encoding);
    const take = (chunk?: unknown): void => {
      const bytes = typeof chunk === "string" ? Buffer.from(chunk, encoding) : (chunk as Buffer);
      chunks[i].push(bytes.subarray(0, Math.max(Math.min(bytes.length, most - size), 0) | 0));
      if ((size += bytes.length) <= most) return;
      failure = new $CodedRangeError("ERR_CHILD_PROCESS_STDIO_MAXBUFFER", (i === 0 ? "stdout" : "stderr") + " maxBuffer length exceeded");
      stop();
    };
    from.on("data", $listener(take));
  });
  child.on("close", $listener(end));
  child.on("error", $listener((e?: unknown) => ((failure = e as Error), shut(), end())));
  return child;
}

function commandOf(file: string, args): string {
  let all = file;
  if (args != null) for (const it of args) all += " " + $textOf(it);
  return all;
}

export function execFile(file: string, args?, options?, done?): ChildProcess {
  if (typeof args === "function") return gathered(file, undefined, undefined, file, args);
  if (args != null && !Array.isArray(args)) return gathered(file, undefined, args, file, options);
  return typeof options === "function" ? gathered(file, args, undefined, commandOf(file, args), options) : gathered(file, args, options, commandOf(file, args), done);
}

export function exec(command: string, options?, done?): ChildProcess {
  return typeof options === "function" ? gathered(command, undefined, undefined, command, options, true) : gathered(command, undefined, options, command, done, true);
}

class Promised extends Promise<unknown> {
  child: unknown = undefined;
}

function outputs(stdout: unknown, stderr: unknown): $Shared<{ stdout: unknown; stderr: unknown }> {
  return { stdout, stderr };
}

/** What `promisify(exec)` and `promisify(execFile)` stand for */
export function $$promisedOutput(start: (done: (failure: unknown, stdout: unknown, stderr: unknown) => void) => unknown): Promised {
  const made = new Promised();
  made.child = start((failure: unknown, stdout: unknown, stderr: unknown) => {
    if (!(failure instanceof Error)) return made.$accept(outputs(stdout, stderr));
    failure.$add("stdout", stdout);
    failure.$add("stderr", stderr);
    made.$fail(failure);
  });
  return made;
}

type Result<T> = $Shared<{ signal: string | null; status: number | null; output: $Shared<(T | null)[]> | null; pid: number; error?: Error; stdout: T | null | undefined; stderr: T | null | undefined }>;

function ended<T extends Copy>(plan: Plan, input: Buffer | undefined, timeout: number, most: number, killSignal: i32, seen: (bytes: Buffer) => T): Result<T> {
  const call = "spawnSync " + plan.file;
  try {
    const made = plan.start(), { code, signal, why, output } = made.run(input, timeout, most, killSignal), all: $Shared<(T | null)[]> = output.map(it => (it === null ? null : seen(it)));
    if (why === undefined) return { signal, status: code, output: all, pid: made.pid, stdout: all[1], stderr: all[2] };
    const error = new NotStarted(call + " " + why + (why === "ENOBUFS" ? " (stdout or stderr buffer reached maxBuffer size limit)" : ""), why, plan.file, call, why === "ENOBUFS" ? -105 : -110);
    error.spawnargs = plan.args.slice(1);
    return { signal, status: code, output: all, pid: made.pid, error, stdout: all[1], stderr: all[2] };
  } catch (error) {
    if (!(error instanceof NotStarted)) throw error;
    error.syscall = call;
    error.spawnargs = plan.args.slice(1);
    return { signal: null, status: null, output: null, pid: 0, error, stdout: undefined, stderr: undefined };
  }
}

function ranToEnd(file: string, args, options, needsShell: boolean = false) {
  const plan = planFor(file, args, options, $setting(options, "stdio"), needsShell), input = $setting(options, "input"), encoding = $setting(options, "encoding");
  const bytes = !input ? undefined : typeof input === "string" ? Buffer.from(input, encoding == null || encoding === "buffer" ? "utf8" : encoding) : Buffer.from(input);
  if (input) plan.stdio[0] = PIPE;
  return ended(plan, bytes, $setting(options, "timeout") ?? 0, $setting(options, "maxBuffer") ?? MOST, numberOf($setting(options, "killSignal") ?? 15), (all: Buffer) => textOr(all, encoding));
}

export function spawnSync(file: string, args?, options?) {
  return args == null || Array.isArray(args) ? ranToEnd(file, args, options) : ranToEnd(file, undefined, args);
}

function checked(result, passesOn: boolean, command: string) {
  const { signal, status, output, pid, error, stdout, stderr } = result;
  if (passesOn && stderr != null) $writeAll(2, Buffer.from(stderr).$items);
  if (status === 0 && error === undefined) return stdout!;
  const e = error ?? new Error("Command failed: " + command + (stderr != null && stderr.length > 0 ? "\n" + stderr.toString() : ""));
  e.$add("signal", signal);
  e.$add("status", status);
  e.$add("output", output);
  e.$add("pid", pid);
  e.$add("stdout", stdout);
  e.$add("stderr", stderr);
  throw e;
}

export function execFileSync(file: string, args?, options?) {
  if (args != null && !Array.isArray(args)) return checked(ranToEnd(file, undefined, args), !$setting(args, "stdio"), $setting(args, "argv0") ?? file);
  return checked(ranToEnd(file, args, options), !$setting(options, "stdio"), commandOf($setting(options, "argv0") ?? file, args));
}

export function execSync(command: string, options?) {
  return checked(ranToEnd(command, undefined, options, true), !$setting(options, "stdio"), command);
}

import { Response } from "./bodies.ts";
import { Buffer } from "./bytes.ts";
import { $CodedTypeError } from "./coded.ts";
import { NOTHING, numberOf, Outcome, PIPE, Plan } from "./node-io-child.ts";
import { close, follow, kill, receive, send, shut } from "./node-io-raw.ts";
import { $asTask, clearTimeout, setTimeout } from "./timers.ts";
import { $Uint8Array } from "./typed.ts";
import { $watchFor, Watch } from "./watching.ts";
import { bytesIn, fine, one, ReadableStream, Reading } from "./web-reading.ts";

function option(options, name) {
  return options != null && name in options ? options[name] : undefined;
}

function descriptorFor(given, name, i: i32, usual: i32): i32 {
  if (given == null) return usual;
  if (typeof given === "number") return given | 0;
  if (typeof given === "string") return given === "inherit" ? i : given === "ignore" ? NOTHING : PIPE;
  if (name !== "stdin") $leaveClosed("This is there for programs without types");
  return PIPE;
}

/** It takes what the process writes, whether that is asked for or not. */
class Tap {
  private readonly s = new Reading(1, one);
  private waiting: Watch | null = null;
  readonly stream = new ReadableStream(this.s, undefined);

  constructor(private readonly fd: i32) {
    this.s.drop = reason => (this.stop(), fine());
    this.s.begin(fine());
    this.wait();
  }

  private wait(): void {
    this.waiting = $watchFor(this.fd, false, () => this.take());
  }

  private stop(): void {
    this.waiting!.stop();
    close(this.fd);
  }

  private take(): void {
    const got = receive(this.fd);
    if (typeof got === "number" ? got !== -11 : got.length === 0) return this.stop(), this.s.close();
    this.wait();
    if (typeof got !== "number") this.s.give($Uint8Array.$of(got.$items));
  }
}

class Feed {
  private left: Buffer = Buffer.alloc(0);
  private waiting: Watch | null = null;
  private drained: Promise<number> | null = null;
  private isEnding = false;

  constructor(private fd: i32) {}

  private $hasMore(): void {}

  private push(): void {
    const count = this.fd < 0 ? -1 : send(this.fd, this.left);
    this.left = this.left.subarray(count < 0 ? this.left.length : count | 0);
    this.waiting = this.left.length > 0 ? $watchFor(this.fd, true, () => this.push()) : null;
    if (this.waiting !== null) return;
    if (this.isEnding && this.fd >= 0) shut(this.fd);
    this.drained?.$accept(0);
    this.drained = null;
  }

  $close(): void {
    this.waiting?.stop();
    close(this.fd);
    this.fd = -1;
    this.push();
  }

  write(chunk: unknown): number {
    const bytes = bytesIn(chunk);
    this.left = Buffer.concat([this.left, bytes]);
    if (this.waiting === null) this.push();
    return bytes.length;
  }

  flush(): number | Promise<number> {
    return this.waiting === null ? 0 : (this.drained ??= new Promise<number>());
  }

  end(): number | Promise<number> {
    this.isEnding = true;
    if (this.waiting === null) this.push();
    return this.flush();
  }

  ref(): void {}

  unref(): void {}

  $calledAs(): string {
    return "FileSink";
  }
}

export class Subprocess {
  #over: Watch | null;
  #code: number | null = null;
  #signal: string | null = null;
  readonly #pid: i32;
  readonly #exited = new Promise<number>();
  readonly #feed: Feed | undefined;
  readonly #isFed: boolean;
  readonly #stdout: ReadableStream | undefined;
  readonly #stderr: ReadableStream | undefined;
  $then: (() => void) | null = null;

  constructor(plan: Plan, isFed: boolean) {
    const { pid, ends } = plan.start(), over = follow(pid) | 0;
    this.#pid = pid;
    this.#isFed = isFed;
    this.#feed = ends[0] < 0 ? undefined : new Feed(ends[0]);
    this.#stdout = ends[1] < 0 ? undefined : new Tap(ends[1]).stream;
    this.#stderr = ends[2] < 0 ? undefined : new Tap(ends[2]).stream;
    this.#over = $watchFor(over, false, () => (close(over), this.#end(new Outcome(pid))));
  }

  private $hasMore(): void {}

  private $isNeverShown(): void {}

  #end({ code, signal }: Outcome): void {
    this.#code = code;
    this.#signal = signal;
    this.#over = null;
    this.#feed?.$close();
    this.#exited.$accept(code ?? 128 + numberOf(signal));
    this.$then?.();
  }

  $feed(bytes: $Uint8Array): void {
    this.#feed!.write(bytes);
    this.#feed!.end();
  }

  kill(signal?): void {
    const number = numberOf(signal ?? 15);
    if (this.#over !== null) kill(this.#pid, number);
  }

  ref(): void {
    if (this.#over !== null) this.#over.isWaitedFor = true;
  }

  unref(): void {
    if (this.#over !== null) this.#over.isWaitedFor = false;
  }

  get pid(): number {
    return this.#pid;
  }

  get exited(): Promise<number> {
    return this.#exited;
  }

  get stdin(): Feed | undefined {
    return this.#isFed ? undefined : this.#feed;
  }

  get stdout(): ReadableStream | undefined {
    return this.#stdout;
  }

  get stderr(): ReadableStream | undefined {
    return this.#stderr;
  }

  get exitCode(): number | null {
    return this.#code;
  }

  get signalCode(): string | null {
    return this.#signal;
  }

  get killed(): boolean {
    return this.#over === null;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    this.kill();
    await this.#exited;
  }

  $calledAs(): string {
    return "Object";
  }
}

function called<A>(f, ...args: A): void {
  $calledLoosely(f, args);
}

function started(cmd, options): Subprocess {
  if ($isDynamic(options) || (options != null && ("stdio" in options || "ipc" in options || "terminal" in options || "onDisconnect" in options || "serialization" in options || "lazy" in options || "cgroup" in options))) $leaveClosed("What is asked of this process is not known");
  const words: string[] = [], stdin = option(options, "stdin"), timeout: number = option(options, "timeout") ?? 0, signal = option(options, "signal"), onExit = option(options, "onExit");
  for (const it of cmd) words.push($textOf(it));
  if (words.length === 0) throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", "cmd must not be empty");
  const plan = new Plan(words[0]), killSignal = numberOf(option(options, "killSignal") ?? 15), isFed = typeof stdin === "object" && stdin !== null;
  plan.args.push(option(options, "argv0") ?? words[0], ...words.slice(1));
  plan.stdio.push(descriptorFor(stdin, "stdin", 0, NOTHING), descriptorFor(option(options, "stdout"), "stdout", 1, PIPE), descriptorFor(option(options, "stderr"), "stderr", 2, 2));
  check(plan.stdio.every((it, i) => it < 0 || it === i));
  plan.setEnv(option(options, "env") ?? process.env);
  plan.cwd = option(options, "cwd");
  plan.isDetached = !!option(options, "detached");
  const made = new Subprocess(plan, isFed), stop = (): void => made.kill(killSignal), timer = timeout > 0 ? setTimeout(stop, timeout).unref() : undefined;
  if (typeof stdin === "object" && stdin !== null) ($hasMember(stdin, "bodyUsed") ? stdin : new Response(stdin)).bytes().then((bytes: $Uint8Array) => made.$feed(bytes));
  if (signal != null) signal.addEventListener("abort", stop);
  made.$then = () => {
    clearTimeout(timer);
    if (signal != null) signal.removeEventListener("abort", stop);
    if (onExit != null) $asTask(() => called(onExit, made, made.exitCode, made.signalCode, undefined));
  };
  return made;
}

export function spawn(cmd, options?): Subprocess {
  return Array.isArray(cmd) ? started(cmd, options) : started(cmd.cmd, cmd);
}

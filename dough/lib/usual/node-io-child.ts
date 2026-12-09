// What all ways to start a process share
import { Launch, Path, socketPair, sys } from "dough";
import { Buffer } from "./bytes.ts";
import { $CodedTypeError } from "./coded.ts";
import { accessSync, statSync } from "./node-fs.ts";
import { close, follow, kill, receive, send, statusOf } from "./node-io-raw.ts";
import { constants } from "./node-os-constants.ts";
import { resolve } from "./node-path.ts";
import { getSystemErrorMessage, getSystemErrorName } from "./node-util-errors.ts";

export const NOTHING = -1, PIPE = -2;

function runs(file: string): boolean {
  try {
    return accessSync(file, 1), statSync(file).isFile();
  } catch {
    return false;
  }
}

export function which(name: string, paths: string = process.env.PATH ?? "", cwd: string = process.cwd()): string | null {
  return (name.includes("/") ? [resolve(cwd, name)] : paths.split(":").map(it => resolve(cwd, it, name))).find(runs) ?? null;
}

export function numberOf<T>(signal: T): i32 {
  const number = typeof signal === "number" ? signal : constants.signals.$own(asciiUpper($textOf(signal)) ?? "");
  if (number === undefined) throw new $CodedTypeError("ERR_UNKNOWN_SIGNAL", "Unknown signal: " + $textOf(signal));
  return number | 0;
}

export class Outcome {
  readonly code: number | null;
  readonly signal: string | null;
  /** Why it has been stopped, if it has */
  why: string | undefined = undefined;
  readonly output: $Shared<(Buffer | null)[]> = [];

  constructor(pid: i32) {
    const status = statusOf(pid), signal = status & 127;
    this.code = signal === 0 ? (status >> 8) & 255 : null;
    this.signal = signal === 0 ? null : (Object.keys(constants.signals).find(it => constants.signals.$own(it) === signal) ?? null);
  }
}

export class NotStarted extends Error {
  syscall: string | undefined;
  spawnargs: $Shared<string[]> | undefined = undefined;

  constructor(
    message: string,
    public code: string,
    public path: string,
    syscall: string | undefined,
    public errno: number,
  ) {
    super(message);
    this.syscall = syscall;
  }

  $isNameless(): void {}

  $eachOwn(visit): void {
    const isLate = this.message.startsWith("Executable not found"), hasRun = this.message.startsWith("spawnSync");
    if (!hasRun) visit("code", this.code);
    visit("path", this.path);
    if (!isLate) visit("syscall", this.syscall);
    visit("errno", this.errno);
    if (hasRun) visit("code", this.code);
    if (isLate && this.syscall !== undefined) visit("syscall", this.syscall);
    if (this.spawnargs !== undefined) visit("spawnargs", this.spawnargs);
  }
}

export class Started {
  constructor(
    readonly pid: i32,
    /** The near ends of the pipes */
    readonly ends: $Shared<i32[]>,
  ) {}

  /** To its end */
  run(input: Buffer | undefined, timeout: number, most: number, killSignal: i32): Outcome {
    const { pid, ends } = this, chunks = ends.map((): Buffer[] => []), sizes = ends.map(() => 0), open = ends.slice(), over = follow(pid) | 0, until = timeout > 0 ? performance.now() + timeout : Infinity;
    let left = input, why: string | undefined = undefined, isOver = false;
    const shut = (i: int): void => void (close(open[i]), (open[i] = NOTHING)), stop = (reason: string): void => void (why ??= (kill(pid, killSignal), reason));
    while (!isOver || (why === undefined && open.some((it, i) => i > 0 && it >= 0))) {
      if (open[0] >= 0 && !left?.length) shut(0);
      const rows = new Int32Array([...open.flatMap((it, i) => [it, i === 0 ? 4 : 1]), isOver ? NOTHING : over, 1]);
      sys.pollNumbers(rows, why !== undefined || until === Infinity ? -1 : Math.min(Math.max(Math.ceil(until - performance.now()), 0), 2147483647) | 0);
      if (performance.now() >= until) stop("ETIMEDOUT");
      isOver ||= rows.at(-1)! >>> 16 !== 0;
      for (let i = 0; i < open.length; i++) {
        if (open[i] < 0 || rows[i * 2 + 1] >>> 16 === 0) continue;
        const done = i === 0 ? send(open[i], left!) : receive(open[i]);
        if (i === 0) left = (done as number) < 0 ? undefined : left!.subarray(done as int);
        else if (typeof done === "number" ? done !== -11 : done.length === 0) shut(i);
        else if (typeof done !== "number" && chunks[i].push(done) > 0 && (sizes[i] += done.length) > most) stop("ENOBUFS");
      }
    }
    for (let i = 0; i < open.length; i++) if (open[i] >= 0) shut(i);
    close(over);
    const outcome = new Outcome(pid);
    outcome.why = why;
    outcome.output.push(...ends.map((it, i) => (i === 0 || it < 0 ? null : Buffer.concat(chunks[i]))));
    return outcome;
  }
}

export class Plan {
  readonly args: string[] = [];
  /** Descriptors, `NOTHING` or `PIPE` */
  readonly stdio: i32[] = [];
  private readonly environment: string[] = [];
  private paths: string | undefined = undefined;
  cwd: string | undefined = undefined;
  isDetached = false;
  user: i32 = -1;
  group: i32 = -1;

  constructor(readonly file: string) {}

  add(word: string): void {
    this.args.push(word);
  }

  give(fd: i32): void {
    this.stdio.push(fd);
  }

  setEnv<T>(given: T): void {
    for (const [name, value] of Object.entries(given)) {
      if (value === undefined) continue;
      this.environment.push(name + "=" + $textOf(value));
      if (name === "PATH") this.paths = $textOf(value);
    }
  }

  private launch(path: string, args: string[], near: i32[]): int {
    using launch = new Launch();
    for (const fd of this.stdio) {
      const result = fd === NOTHING ? giveNothing(launch) : fd === PIPE ? givePipe(launch) : (launch.share(fd), 0);
      if (result < 0) return result;
      near.push(fd === PIPE ? result | 0 : NOTHING);
    }
    return launch.start(path, args, this.environment, this.cwd ?? "", { isDetached: this.isDetached, user: this.user, group: this.group });
  }

  start(): Started {
    const { file } = this, path = file.includes("/") ? file : which(file, this.paths, this.cwd), near: i32[] = [];
    if (path === null) throw new NotStarted('Executable not found in $PATH: "' + file + '"', "ENOENT", file, undefined, -2);
    if (path === process.execPath) check(this.args.at(1) === path);
    const pid = this.launch(path, path === process.execPath ? this.args.toSpliced(1, 1) : this.args.slice(), near);
    if (pid >= 0) return new Started(pid | 0, near.slice());
    for (const fd of near) if (fd >= 0) close(fd);
    throw new NotStarted(getSystemErrorName(pid) + ": " + getSystemErrorMessage(pid) + ", posix_spawn '" + file + "'", getSystemErrorName(pid), file, "posix_spawn", pid);
  }
}

function giveNothing(launch: Launch): int {
  const nothing = sys.open(-100, Path.of("/dev/null")!, 0o2000002, 0);
  return typeof nothing === "number" ? nothing : (launch.give(nothing), 0);
}

/** The number of the end that stays */
function givePipe(launch: Launch): int {
  const pair = socketPair(0o2000001);
  if (typeof pair === "number") return pair;
  const [near, far] = pair;
  launch.give(far);
  return near.toNumber();
}

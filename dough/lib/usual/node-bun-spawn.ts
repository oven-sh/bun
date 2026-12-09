import { Response } from "./bodies.ts";
import { Buffer } from "./bytes.ts";
import { $CodedTypeError } from "./coded.ts";
import { NOTHING, numberOf, PIPE, Plan, which as find } from "./node-io-child.ts";

function option(options, name) {
  return options != null && name in options ? options[name] : undefined;
}

function descriptorFor(given, i: i32, usual: i32): i32 {
  if (given == null) return usual;
  if (typeof given === "number") return given | 0;
  if (typeof given === "string") return given === "inherit" ? i : given === "ignore" ? NOTHING : PIPE;
  return check(i === 0), PIPE;
}

function ranToEnd(cmd, options) {
  if ($isDynamic(options) || option(options, "stdio") !== undefined || $mentions("resourceUsage")) $leaveClosed("What is asked of this process is not known");
  const words: string[] = [], stdin = option(options, "stdin"), timeout: number = option(options, "timeout") ?? 0, most: number | undefined = option(options, "maxBuffer");
  for (const it of cmd) words.push($textOf(it));
  if (words.length === 0) throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", "cmd must not be empty");
  const plan = new Plan(words[0]);
  plan.args.push(option(options, "argv0") ?? words[0], ...words.slice(1));
  plan.stdio.push(descriptorFor(stdin, 0, NOTHING), descriptorFor(option(options, "stdout"), 1, PIPE), descriptorFor(option(options, "stderr"), 2, PIPE));
  plan.setEnv(option(options, "env") ?? process.env);
  plan.cwd = option(options, "cwd");
  plan.isDetached = !!option(options, "detached");
  const made = plan.start(), input = typeof stdin === "object" && stdin !== null ? Buffer.$of(new Response(stdin).$taken()) : undefined;
  const { code, signal, why, output } = made.run(input, timeout, most ?? Infinity, numberOf(option(options, "killSignal") ?? 15));
  return new Ended(code, signal ?? undefined, output[1] ?? undefined, output[2] ?? undefined, timeout > 0 ? why === "ETIMEDOUT" : undefined, most === undefined ? undefined : why === "ENOBUFS", made.pid);
}

/** To show it would take what it has used up. */
class Ended {
  readonly success: boolean;

  constructor(
    readonly exitCode: number | null,
    readonly signalCode: string | undefined,
    readonly stdout: Buffer | undefined,
    readonly stderr: Buffer | undefined,
    readonly exitedDueToTimeout: boolean | undefined,
    readonly exitedDueToMaxBuffer: boolean | undefined,
    readonly pid: number,
  ) {
    this.success = exitCode === 0;
  }

  private $hasMore(): void {}

  $calledAs(): string {
    return "Object";
  }
}

export function spawnSync(cmd, options?) {
  return Array.isArray(cmd) ? ranToEnd(cmd, options) : ranToEnd(cmd.cmd, cmd);
}

export function which(name: string, options?): string | null {
  return find(name, option(options, "PATH"), option(options, "cwd"));
}

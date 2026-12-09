// For what has no terminal. plain/readline.ts has the rest.
import { AbortSignal } from "./abort.ts";
import { Buffer } from "./bytes.ts";
import { $AbortError, $CodedError } from "./coded.ts";
import EventEmitter from "./node-events.ts";
import { StringDecoder } from "./node-string_decoder.ts";
import { $listener, $Listener, $setting, $Sleeper, $streamIn, $tick, Readable, Stream } from "./streams.ts";

export abstract class $Lines extends EventEmitter {
  readonly terminal = false;
  closed: boolean | undefined = undefined;
  private isPaused = false;
  private rest = "";
  private before = "";
  private answer: ((line: string) => void) | null = null;
  private returnAt: number = 0;
  private lines: AsyncGenerator<string> | null = null;

  constructor(
    readonly input: Readable,
    private readonly to: Stream | null,
    private asks: string,
    private readonly crlfDelay: number,
  ) {
    super();
    const decoder = new StringDecoder("utf8"), onerror = $listener((e?: unknown) => void this.emit("error", e));
    const ondata = $listener((chunk?: unknown) => this.take(typeof chunk === "string" ? chunk : decoder.write(chunk as Buffer)));
    const onend = $listener(() => void (this.rest !== "" && this.emit("line", this.rest), this.close()));
    input.on("error", onerror).on("data", ondata).on("end", onend);
    this.once("close", $listener(() => void input.removeListener("data", ondata).removeListener("error", onerror).removeListener("end", onend)));
    input.resume();
  }

  private take(text: string): void {
    const isSecondHalf = this.returnAt !== 0 && Date.now() - this.returnAt <= this.crlfDelay && text.startsWith("\n"), before = this.rest, all: string[] = [];
    let from = isSecondHalf ? 1 : 0;
    for (let i = from; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c !== 10 && c !== 13 && (c | 1) !== 0x2029) continue;
      all.push(all.length === 0 ? before + text.slice(from, i) : text.slice(from, i));
      if (c === 13 && text.startsWith("\n", i + 1)) i++;
      from = i + 1;
    }
    this.returnAt = text.endsWith("\r") ? Date.now() : 0;
    this.rest = all.length === 0 ? before + text.slice(from) : text.slice(from);
    for (const line of all) this.tell(line);
  }

  private tell(line: string): void {
    const { answer } = this;
    if (answer === null) return void this.emit("line", line);
    this.answer = null;
    this.asks = this.before;
    answer(line);
  }

  private mustBeOpen(): void {
    if (this.closed) throw new $CodedError("ERR_USE_AFTER_CLOSE", "readline was closed");
  }

  $ask(query: string, answer: Own<(line: string) => void>): void {
    this.mustBeOpen();
    if (this.answer === null) (this.before = this.asks), (this.asks = query), (this.answer = answer);
    this.prompt();
  }

  $askUntil(signal: AbortSignal, query: string, answer: Own<(line: string) => void>, giveUp: Own<(e: Error) => void>): void {
    this.mustBeOpen();
    if (this.answer !== null) return this.prompt();
    const abort = (): void => {
      if (this.answer !== null) (this.answer = null), (this.asks = this.before), this.to?.$put("\r\n");
      giveUp(new $AbortError(signal.reason));
    };
    signal.addEventListener("abort", abort, { once: true });
    this.$ask(query, line => (signal.removeEventListener("abort", abort), answer(line)));
  }

  setPrompt(prompt: string): void {
    this.asks = prompt;
  }

  getPrompt(): string {
    return this.asks;
  }

  prompt(keepsCursor?: boolean): void {
    if (this.isPaused) this.resume();
    this.to?.$put(this.asks);
  }

  write(data: string): void {
    this.resume();
    this.take(data);
  }

  private turn(isPaused: boolean): this {
    this.mustBeOpen();
    if (this.isPaused === isPaused) return this;
    if (isPaused) this.input.pause();
    else this.input.resume();
    this.isPaused = isPaused;
    this.emit(isPaused ? "pause" : "resume");
    return this;
  }

  pause(): this {
    return this.turn(true);
  }

  resume(): this {
    return this.turn(false);
  }

  close(): void {
    if (this.closed) return;
    this.pause();
    this.closed = true;
    this.emit("close");
  }

  [Symbol.dispose](): void {
    this.close();
  }

  [Symbol.asyncIterator](): AsyncGenerator<string> {
    return (this.lines ??= linesOf(new Untaken(this)));
  }
}

class Untaken extends $Sleeper {
  private readonly all: string[] = [];
  private first = 0;
  failure: unknown = undefined;
  isOver = false;
  private readonly online: $Listener;
  private readonly leave: $Listener;

  constructor(readonly of: $Lines) {
    super();
    this.online = line => this.add(line as string);
    this.leave = e => this.end(e);
    of.on("line", this.online).on("error", this.leave).on("close", this.leave);
  }

  private add(line: string): void {
    this.all.push(line);
    this.wake();
    if (this.all.length - this.first > 1024) this.of.pause();
  }

  end(failure: unknown): void {
    this.of.removeListener("line", this.online).removeListener("error", this.leave).removeListener("close", this.leave);
    this.failure ??= failure;
    this.isOver = true;
    this.wake();
  }

  take(): string | null {
    if (this.first === this.all.length) return null;
    const line = this.all[this.first++];
    if (this.first === this.all.length) (this.all.length = 0), (this.first = 0);
    return line;
  }
}

async function* linesOf(all: Untaken): AsyncGenerator<string> {
  try {
    for (;;) {
      const line = all.take();
      if (line !== null) yield line;
      else if (all.failure !== undefined) throw all.failure;
      else if (all.isOver) return;
      else all.of.closed || all.of.resume(), await all.sleep();
    }
  } finally {
    all.end(undefined);
  }
}

export class Interface extends $Lines {
  question(query: string, answer, more?): void {
    if (more === undefined) return this.$ask(query, line => void $calledWith(answer, line, (i: int) => undefined, 1));
    if ($isDynamic(answer)) $leaveClosed("What is asked of this question is not known");
    const signal = $setting(answer, "signal");
    if (signal === undefined) this.question(query, more);
    else if (!signal.aborted) this.$askUntil(signal, query, line => void $calledWith(more, line, (i: int) => undefined, 1), e => {});
  }
}

export function $made(options, make) {
  if ($isDynamic(options) || !("input" in options)) $leaveClosed("More is asked of these lines");
  const output = $setting(options, "output"), signal = $setting(options, "signal");
  const made = make($streamIn(options.input) as Readable, output === undefined ? null : $streamIn(output), $setting(options, "prompt") ?? "> ", Math.max(100, $setting(options, "crlfDelay") ?? 100));
  if (signal?.aborted === true) $tick(() => made.close());
  else signal?.addEventListener("abort", () => made.close(), { once: true });
  return made;
}

export function createInterface(options): Interface {
  return $made(options, (input, output, prompt, delay) => new Interface(input, output, prompt, delay));
}

export { clearLine, clearScreenDown, cursorTo, moveCursor } from "./terminal.ts";
export * as promises from "./node-readline-promises.ts";

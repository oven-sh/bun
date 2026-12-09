import { Buffer, TextDecoder } from "./bytes.ts";
import { $Uint8Array } from "./typed.ts";
import { adopted, after, called, fine, isInvalid, madeReadable, markOf, methodIn, option, promised, Queued, ReadableStream, Reading, sizeOf, State } from "./web-reading.ts";
import type { Later, Size } from "./web-reading.ts";
import { madeWritable, WritableStream, Writing } from "./web-writing.ts";

class Both {
  readonly started = new Promise<unknown>();
  readonly writable: WritableStream;
  readonly readable: ReadableStream;
  transform: ((chunk: unknown) => Later) | null = null;
  flush: (() => Later) | null = null;
  cancel: ((reason: unknown) => Later) | null = null;
  private isHeld = true;
  private change = new Promise<unknown>();
  private finish: Later | null = null;

  constructor(markIn: number, sizeIn: Size, markOut: number, sizeOut: Size) {
    this.writable = madeWritable(adopted(this.started), chunk => this.write(chunk), () => this.close(), reason => this.abort(reason), markIn, sizeIn);
    this.readable = madeReadable(adopted(this.started), () => this.hold(false), reason => this.drop(reason), markOut, sizeOut);
  }

  get input(): Writing {
    return this.writable.$s;
  }

  get output(): Reading {
    return this.readable.$s;
  }

  private hold(isHeld: boolean): Later {
    this.change.$accept(undefined);
    this.isHeld = isHeld;
    return (this.change = new Promise<unknown>());
  }

  private letGo(e: unknown): void {
    this.input.fail(e);
    if (this.isHeld) this.hold(false);
  }

  failInput(e: unknown): void {
    this.transform = this.flush = this.cancel = null;
    this.letGo(e);
  }

  failBoth(e: unknown): void {
    this.output.fail(e);
    this.failInput(e);
  }

  pass(chunk: unknown): void {
    if (!this.output.takes()) throw isInvalid("Unable to enqueue");
    try {
      this.output.give(chunk);
    } catch (e) {
      this.failInput(e);
      throw this.output.error;
    }
    if (!this.output.wantsMore() && !this.isHeld) this.hold(true);
  }

  private run(chunk: unknown): Later {
    return (this.transform?.(chunk) ?? fine()).catch((e: unknown) => (this.failBoth(e), Promise.reject<unknown>(e)));
  }

  private write(chunk: unknown): Later {
    return !this.isHeld ? this.run(chunk) : this.change.then(() => (this.input.state === State.Failing ? Promise.reject<unknown>(this.input.error) : this.run(chunk)));
  }

  private end(run: () => Later | undefined, other: Queued, then: Own<() => void>, fail: Own<(e: unknown) => void>): Later {
    const before = this.finish;
    if (before !== null) return before;
    const finish = new Promise<unknown>();
    this.finish = finish;
    const result = run() ?? fine();
    this.transform = this.flush = this.cancel = null;
    after(result, () => (other.state === State.Failed ? finish.$fail(other.error) : (then(), finish.$accept(undefined))), e => (fail(e), finish.$fail(e)));
    return finish;
  }

  private close(): Later {
    return this.end(() => this.flush?.(), this.output, () => this.output.close(), e => this.output.fail(e));
  }

  private abort(reason: unknown): Later {
    return this.end(() => this.cancel?.(reason), this.output, () => this.output.fail(reason), e => this.output.fail(e));
  }

  private drop(reason: unknown): Later {
    return this.end(() => this.cancel?.(reason), this.input, () => this.letGo(reason), e => this.letGo(e));
  }
}

export class TransformStreamDefaultController {
  constructor(private readonly $t: Both) {}

  private $hasMore(): void {}

  get desiredSize(): number | null {
    return this.$t.output.room();
  }

  enqueue(chunk?: Own<unknown>): void {
    this.$t.pass(chunk);
  }

  error(e?: unknown): void {
    this.$t.failBoth(e);
  }

  terminate(): void {
    this.$t.output.close();
    this.$t.failInput(new TypeError("The TransformStream has been terminated"));
  }

  get [Symbol.toStringTag](): string {
    return "TransformStreamDefaultController";
  }
}

export abstract class Pair {
  private readonly $t: Both;

  constructor(transformer?, forInput?, forOutput?) {
    if ($isDynamic(transformer)) $leaveClosed("This is there for programs without types");
    const flush = methodIn(transformer, "flush", "transformer"), cancel = methodIn(transformer, "cancel", "transformer"), transform = methodIn(transformer, "transform", "transformer"), start = option(transformer, "start");
    const t = new Both(markOf(forInput, 1), sizeOf(forInput), markOf(forOutput, 0), sizeOf(forOutput)), controller = new TransformStreamDefaultController(t);
    const self = $isTold(start) || $isTold(transform) || $isTold(flush) || $isTold(cancel) ? transformer : undefined;
    this.$t = t;
    if (flush !== undefined) t.flush = () => promised(true, flush, self, controller);
    if (cancel !== undefined) t.cancel = reason => promised(true, cancel, self, reason);
    if (transform !== undefined) t.transform = chunk => promised(true, transform, self, chunk, controller);
    else t.transform = chunk => promised(true, (it: unknown) => t.pass(it), undefined, chunk);
    if (start == null) t.started.$accept(undefined);
    else $settle(t.started, called(start, self, controller));
  }

  private $hasMore(): void {}

  private $isNeverShown(): void {}

  get readable(): ReadableStream {
    return this.$t.readable;
  }

  get writable(): WritableStream {
    return this.$t.writable;
  }
}

export class TransformStream extends Pair {
  get [Symbol.toStringTag](): string {
    return "TransformStream";
  }
}

export class TextEncoderStream extends Pair {
  constructor() {
    let lead = "";
    super({
      transform(chunk: unknown, controller: TransformStreamDefaultController) {
        const text = lead + $textOf(chunk), last = text.at(-1) ?? "", isCut = last >= "\ud800" && last < "\udc00";
        lead = isCut ? last : "";
        if (text.length > lead.length) controller.enqueue($Uint8Array.$of(new TextEncoder().encode(isCut ? text.slice(0, -1) : text)));
      },
      flush: (controller: TransformStreamDefaultController) => void (lead !== "" && controller.enqueue($Uint8Array.$of(new TextEncoder().encode(lead)))),
    });
  }

  get encoding(): string {
    return "utf-8";
  }

  get [Symbol.toStringTag](): string {
    return "TextEncoderStream";
  }
}

export class TextDecoderStream extends Pair {
  readonly #decoder: TextDecoder;

  constructor(label?: string, options?) {
    const decoder = new TextDecoder(label, options), hand = (text: string, controller: TransformStreamDefaultController): void => void (text !== "" && controller.enqueue(text));
    super({
      transform: (chunk: unknown, controller: TransformStreamDefaultController) => hand(decoder.decode(chunk, { stream: true }), controller),
      flush: (controller: TransformStreamDefaultController) => hand(decoder.decode(), controller),
    });
    this.#decoder = decoder;
  }

  get encoding(): string {
    return this.#decoder.encoding;
  }

  get fatal(): boolean {
    return this.#decoder.fatal;
  }

  get ignoreBOM(): boolean {
    return this.#decoder.ignoreBOM;
  }

  get [Symbol.toStringTag](): string {
    return "TextDecoderStream";
  }
}

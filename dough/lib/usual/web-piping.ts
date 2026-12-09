import { AbortSignal } from "./abort.ts";
import { after, Asked, fine, option, Reader, Reading, State } from "./web-reading.ts";
import type { Later } from "./web-reading.ts";
import { Writer, Writing, Written } from "./web-writing.ts";

class Failure {
  constructor(readonly reason: unknown) {}
}

class Pipe {
  readonly done = new Promise<unknown>();
  private readonly actions: (() => Later)[] = [];
  private readonly heard: () => void = () => this.abort();
  private readonly asked = new Written(() => this.written(), e => this.written());
  private readonly request = new Asked(value => void (this.isOver || (this.unwritten++, queueMicrotask(() => this.put(value)))), () => this.ended(), e => this.ended());
  private failure: Failure | null = null;
  private isReading = false;
  private isEnding = false;
  private hasActed = false;
  private isOver = false;
  private wasPutOff = false;
  private unwritten = 0;

  constructor(
    private readonly from: Reading,
    private readonly to: Writing,
    private readonly r: Reader,
    private readonly w: Writer,
    private readonly closes: boolean,
    private readonly aborts: boolean,
    private readonly cancels: boolean,
    private readonly signal: AbortSignal | undefined,
  ) {}

  private finish(why: Failure | null): void {
    if (this.isOver) return;
    this.isOver = true;
    this.signal?.removeEventListener("abort", this.heard);
    this.w.release();
    this.r.release();
    if (why !== null) this.done.$fail(why.reason);
    else this.done.$accept(undefined);
  }

  private act(): void {
    if (this.hasActed) return;
    this.hasActed = true;
    const all = this.actions.map(it => it());
    let left = all.length;
    if (left === 0) this.finish(this.failure);
    for (const each of all) after(each, () => void (--left === 0 && this.finish(this.failure)), reason => this.finish(new Failure(reason)));
  }

  private actIfWritten(): void {
    queueMicrotask(() => void (this.unwritten === 0 && this.act()));
  }

  private end(actions: (() => Later)[], why: Failure | null): void {
    if (this.isEnding) return;
    this.isEnding = true;
    this.actions.push(...actions);
    this.failure = why;
    if (this.to.state !== State.Open || this.to.isClosingSoon()) this.act();
    else if (this.unwritten === 0) this.actIfWritten();
  }

  private abort(): void {
    const { from, to } = this, { reason } = this.signal!, all: (() => Later)[] = [];
    if (this.aborts) all.push(() => (to.state === State.Open ? to.abort(reason) : fine()));
    if (this.cancels) all.push(() => (from.state === State.Open ? from.cancel(reason) : fine()));
    this.end(all, new Failure(reason));
  }

  private close(): Later {
    const { to } = this;
    return to.isClosingSoon() || to.state === State.Closed ? fine() : to.state === State.Failed ? Promise.reject<unknown>(to.error) : to.close();
  }

  private checkSource(): void {
    const { from, to } = this;
    if (from.state === State.Failed) this.end(this.aborts ? [() => to.abort(from.error)] : [], new Failure(from.error));
    else if (from.state === State.Closed) this.end(this.closes ? [() => this.close()] : [], null);
  }

  private checkDestination(): void {
    const { from, to } = this;
    if (this.isEnding || (to.state !== State.Failed && to.state !== State.Closed && !to.isClosingSoon())) return;
    const reason: unknown = to.state === State.Failed ? to.error : new TypeError("The destination WritableStream closed before all of the data could be piped to it");
    this.end(this.cancels ? [() => from.cancel(reason)] : [], new Failure(reason));
  }

  private written(): void {
    if (--this.unwritten !== 0 || !this.isEnding) return;
    if (this.wasPutOff) queueMicrotask(() => this.actIfWritten());
    else this.actIfWritten();
  }

  private put(first: unknown): void {
    if (this.isOver) return;
    const { from, to } = this;
    this.wasPutOff = true;
    this.w.write(first, this.asked);
    while (!this.isEnding && to.state === State.Open && !to.isFull && from.queue.length > 0 && from.state === State.Open) {
      const chunk = from.take();
      if (this.isOver) break;
      this.unwritten++;
      this.wasPutOff = false;
      this.w.write(chunk, this.asked);
    }
    this.isReading = false;
    this.next();
  }

  private ended(): void {
    this.isReading = false;
    this.checkSource();
  }

  private next(): void {
    if (this.isEnding || this.isReading || this.to.state !== State.Open) return;
    if (this.to.isFull) return void (this.w.whenRoom = () => this.next());
    this.isReading = true;
    this.from.ask(this.request);
  }

  start(): void {
    this.from.isDisturbed = true;
    if (this.signal?.aborted === true) return this.abort();
    this.signal?.addEventListener("abort", this.heard);
    this.r.closed.promise.$wake(() => this.checkSource());
    this.w.closed.promise.$wake(() => this.checkDestination());
    if (this.from.state === State.Failed) this.checkSource();
    if (this.to.state === State.Failed) this.checkDestination();
    this.checkSource();
    this.checkDestination();
    this.next();
  }
}

export function pipe(from: Reading, to: Writing, options): Later {
  const made = new Pipe(from, to, from.acquire(), to.acquire(), !option(options, "preventClose"), !option(options, "preventAbort"), !option(options, "preventCancel"), option(options, "signal"));
  made.start();
  return made.done;
}

import { AbortController, AbortSignal } from "./abort.ts";
import { $AbortError, $CodedError, $CodedTypeError } from "./coded.ts";
import { $Done, $isDestroyedFor, $isEarly, $listener, $Listener, $setting, $pipeInto, $Sleeper, $streamIn, $tick, $watchEnd, PassThrough, Readable, Stream } from "./streams.ts";

function isEarly(e: unknown): boolean {
  return e instanceof $CodedError && e.code === "ERR_STREAM_PREMATURE_CLOSE";
}

function isMild(e: unknown): boolean {
  return isEarly(e) || (e instanceof Error && e.name === "AbortError");
}

export class $Line {
  readonly controller = new AbortController();
  private readonly destroyers: $Done[] = [];
  private readonly cleanups: (() => void)[] = [];
  private readonly abort: () => void;
  private error: unknown = undefined;
  private value: unknown = undefined;
  private pending = 0;

  constructor(
    private readonly done: (e: unknown, value: unknown) => void,
    private readonly outer: AbortSignal | undefined,
    readonly endsLast: boolean,
  ) {
    this.abort = () => this.settle(new $AbortError(outer!.reason), false);
    if (outer?.aborted === true) Promise.resolve().then(this.abort);
    else outer?.addEventListener("abort", this.abort, { once: true });
  }

  private settle(e: unknown, isFinal: boolean): void {
    if (e && (!this.error || isMild(this.error))) this.error = e;
    if (!this.error && !isFinal) return;
    for (let next = this.destroyers.shift(); next !== undefined; next = this.destroyers.shift()) next(this.error);
    this.outer?.removeEventListener("abort", this.abort);
    if ($mentions("signal")) this.controller.abort();
    if (!isFinal) return;
    const { error, value } = this;
    if (!error) for (const each of this.cleanups) each();
    $tick(() => this.done(error, value));
  }

  expect(): void {
    this.pending++;
  }

  finish(e: unknown): void {
    this.settle(e, --this.pending === 0);
  }

  private watch(stream: Stream, reads: boolean, writes: boolean): () => void {
    let isOver = false;
    const onclose = $listener(() => void (isOver = true));
    stream.on("close", onclose);
    const cleanup = $watchEnd(stream, reads, writes, e => void (isOver = !e));
    this.destroyers.push(e => void (isOver || ((isOver = true), stream.$abandon(e || $isDestroyedFor("pipe")))));
    return cleanup;
  }

  take(stage: Stream, isFirst: boolean, reads: boolean): void {
    const cleanup = reads || this.endsLast ? this.watch(stage, reads, !isFirst) : null, onerror = $listener((e?: unknown) => void (e && !isMild(e) && this.settle(e, false)));
    stage.on("error", onerror);
    if (!reads && stage.$isReadable() === true) this.cleanups.push(() => void (cleanup?.(), stage.removeListener("error", onerror)));
  }

  pipe(from: Readable, to: Stream, reads: boolean): void {
    let hasEnded = false;
    const onclose = $listener(() => void (hasEnded || this.settle($isEarly(), false))), end = $listener(() => ((hasEnded = true), to.$end())), finish = $listener((e?: unknown) => this.finish(e));
    this.pending += 2;
    to.on("close", onclose);
    $pipeInto(from, to, false);
    if (!(reads || this.endsLast) || to.$lasts()) this.finish(undefined);
    else if (from.$hasGivenAll(true)) $tick(() => end());
    else from.once("end", end);
    $watchEnd(from, true, false, e => {
      if (isEarly(e) && from.$r!.isEnded && !from.$error && !from.$hasToldOfError) from.once("end", finish).once("error", finish);
      else this.finish(e);
    });
    const cleanup = $watchEnd(to, false, true, e => this.finish(e));
    if (!reads && to.$isReadable() === true) this.cleanups.push(cleanup);
  }

  accept(out: PassThrough, value: unknown): void {
    this.value = value;
    if (value != null) out.write(value);
    if (this.endsLast) out.end();
    $tick(() => this.finish(undefined));
  }

  reject(out: PassThrough, e: unknown): void {
    out.destroy(e);
    $tick(() => this.finish(e));
  }

  close(out: PassThrough): void {
    this.cleanups.push(this.watch(out, false, true));
  }

  begin(): void {
    if (this.outer?.aborted === true) $tick(this.abort);
  }
}

class Outlet {
  private readonly sleeper = new $Sleeper();
  private readonly resume: $Listener;
  private cleanup: (() => void) | null = null;
  private error: unknown = undefined;

  constructor(readonly to: Stream) {
    this.resume = (e?: unknown) => {
      if (e) this.error = e;
      if (this.error) this.sleeper.fail(this.error);
      else this.sleeper.wake();
    };
    to.on("drain", this.resume);
    this.cleanup = $watchEnd(to, false, undefined, e => this.resume(e));
  }

  wait(): Promise<void> {
    const promise = this.sleeper.sleep();
    if (this.error) this.sleeper.fail(this.error);
    return promise;
  }

  leave(): void {
    this.cleanup?.();
    this.to.off("drain", this.resume);
  }
}

async function pump<S>(line: $Line, source: Own<S>, to: Stream, ends: boolean): Promise<void> {
  const outlet = new Outlet(to);
  try {
    if (to.$isFull()) await outlet.wait();
    const it = $$asyncIterator(source);
    for (let step = await it.next(); !step.done; step = await it.next()) {
      try {
        if (!to.$put(step.value)) await outlet.wait();
      } catch (e) {
        try {
          await $$closed(it);
        } catch {}
        throw e;
      }
    }
    if (ends) to.$end(), await outlet.wait();
    line.finish(undefined);
  } catch (e) {
    line.finish(e);
  } finally {
    outlet.leave();
  }
}

export function $lastOf(first, ...rest) {
  return rest.length === 0 ? first : $lastOf(...rest);
}

function mayBeMissing(stage) {
  return !$fits<Stream>(stage) && $fits<Stream | null | undefined>(stage);
}

function begun(line: $Line, stage) {
  if (mayBeMissing(stage)) return begun(line, stage!);
  if ($kindOf(stage) === $Kind.Function) return $calledWith(stage, { signal: line.controller.signal }, (i: int) => undefined, 1);
  if ($fits<Stream>(stage)) line.take(stage, true, true);
  return stage;
}

function mustReach(stage, next): void {
  if (mayBeMissing(stage)) return mustReach(stage!, next);
  if (mayBeMissing(next)) return mustReach(stage, next!);
  if ($fits<Stream>(stage) && $fits<Stream>(next) && next.$isDestroyed) throw new $CodedError("ERR_STREAM_UNABLE_TO_PIPE", "Cannot pipe to a closed or destroyed stream");
}

function joined(line: $Line, last, stage, reads: boolean) {
  if (mayBeMissing(stage)) return joined(line, last, stage!, reads);
  if ($fits<Stream>(stage)) {
    line.take(stage, false, reads);
    if ($fits<Readable>(last)) line.pipe(last, stage, reads);
    else line.expect(), pump(line, last, stage, reads || line.endsLast);
    return stage;
  }
  if ($kindOf(stage) !== $Kind.Function) $leaveClosed("This is no stream of the library");
  return $calledWith(stage, last, (i: int): $Shared<{ signal: AbortSignal }> => ({ signal: line.controller.signal }), 2);
}

function closed(line: $Line, made) {
  if ($fits<Stream>(made)) return made;
  const out = new PassThrough({ objectMode: true });
  line.expect();
  if ($isPromise(made)) made.then(value => line.accept(out, value), e => line.reject(out, e));
  else pump(line, made, out, line.endsLast);
  line.close(out);
  return out;
}

/** The last is no stage. */
function link(line: $Line, last, stage, ...rest) {
  if (rest.length > 1) return mustReach(stage, rest[0]), link(line, joined(line, last, stage, true), ...rest);
  const made = closed(line, joined(line, last, stage, false));
  line.begin();
  return made;
}

export function $linked(line: $Line, first, ...rest) {
  if (rest.length < 2) $leaveClosed("These stages are not known");
  mustReach(first, rest[0]);
  return link(line, begun(line, first), ...rest);
}

function linkTo(line: $Line, last, end, stage, ...rest): void {
  if (rest.length > 0) return linkTo(line, joined(line, last, stage, true), end, ...rest);
  joined(line, last, end, false);
  line.begin();
}

/** `end` stands for the last stage. */
export function $linkedTo(line: $Line, first, end, ...rest): void {
  linkTo(line, begun(line, first), end, ...rest);
}

/** A list of streams */
export function $linkedAll(line: $Line, stages): Stream {
  const all: Stream[] = [];
  for (const it of stages) all.push($streamIn(it));
  if (all.length < 2) throw new $CodedTypeError("ERR_MISSING_ARGS", 'The "streams" argument must be specified');
  for (let i = 0; i < all.length; i++) {
    const reads = i + 1 < all.length;
    if (reads) mustReach(all[i], all[i + 1]);
    line.take(all[i], i === 0, reads);
    if (i > 0) line.pipe(all[i - 1] as Readable, all[i], reads);
  }
  line.begin();
  return all[all.length - 1];
}

export function pipeline<A>(...stages: A) {
  if (!$isTuple(stages)) $leaveClosed("These stages are not known");
  const done = $lastOf(...stages), line = new $Line((e, value) => void $calledWith(done, e, (i: int) => value, 2), undefined, true);
  return stages.length === 2 && $kindOf(stages[0]) === $Kind.List ? $linkedAll(line, stages[0]) : $linked(line, ...stages);
}

export function $watched(stream, options, done: Own<$Done>): () => void {
  if ($isDynamic(options)) $leaveClosed("What is asked about this stream is not known");
  return $watchEnd($streamIn(stream), $setting(options, "readable"), $setting(options, "writable"), done, $setting(options, "error") !== false, $setting(options, "signal"));
}

export function finished(stream, options, done?): () => void {
  if (done === undefined) return $watched(stream, undefined, e => void $calledWith(options, e, (i: int) => undefined, e === undefined ? 0 : 1, stream));
  return $watched(stream, options, e => void $calledWith(done, e, (i: int) => undefined, e === undefined ? 0 : 1, stream));
}

export function isDestroyed(stream): boolean {
  return $streamIn(stream).destroyed;
}

export function isReadable(stream): boolean | null {
  const it = $streamIn(stream);
  return it instanceof Readable ? !it.destroyed && it.readable : null;
}

export function isWritable(stream): boolean | null {
  const it = $streamIn(stream);
  return it.$w === null ? null : !it.destroyed && it.$w!.canBeWritten();
}

export function isErrored(stream): boolean {
  return $streamIn(stream).$hasToldOfError;
}

export function isDisturbed(stream): boolean {
  const it = $streamIn(stream);
  return it instanceof Readable && (it.readableDidRead || it.readableAborted);
}

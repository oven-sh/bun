import { AbortController, AbortSignal } from "./abort.ts";
import { $AbortError } from "./coded.ts";
import { $lastOf, $Line, $linkedTo } from "./pipelines.ts";
import { $Done, $listener, $setting, $tick, $watchEnd, addAbortSignal, Duplex, PassThrough, Readable, Stream } from "./streams.ts";

class Around extends Duplex {
  private $drained: $Done | null = null;
  private $finished: $Done | null = null;
  private $closed: $Done | null = null;
  private $isOver = false;
  private $waits = false;

  constructor(
    private readonly $input: Stream | null,
    private readonly $output: Readable | null,
    private readonly $isLine: boolean,
  ) {
    super({ writableObjectMode: $input?.$w!.takesObjects === true, readableObjectMode: $output?.$r!.takesObjects === true, writable: $input !== null, readable: $output !== null });
  }

  $calledAs(): string {
    return this.$isLine ? "Duplex" : "Duplexify";
  }

  $begin(): this {
    const input = this.$input, output = this.$output;
    if (input !== null) {
      input.on("drain", $listener(() => this.$tellDrained()));
      $watchEnd(this.$isLine ? (output ?? input) : input, this.$isLine ? undefined : false, undefined, () => this.$tellFinished());
    }
    output?.on("readable", $listener(() => void (this.$waits && this._read(0)))).on("end", $listener(() => void this.push(null)));
    if (this.$isLine) return this;
    if (input !== null) $watchEnd(input, undefined, undefined, e => void ((e || output === null) && this.$conclude(e)));
    if (output !== null) $watchEnd(output, undefined, undefined, e => this.$conclude(e));
    return this;
  }

  private $tellDrained(): void {
    const done = this.$drained;
    this.$drained = null;
    done?.(undefined);
  }

  private $tellFinished(): void {
    const done = this.$finished;
    this.$finished = null;
    done?.(undefined);
  }

  $conclude(e: unknown): void {
    const done = this.$closed;
    this.$closed = null;
    this.$isOver = true;
    if (done !== null) done(e);
    else if (e) this.destroy(e);
  }

  _write(chunk: unknown, encoding: string, done: $Done): void {
    if (this.$input!.$put(chunk)) done(undefined);
    else this.$drained = done;
  }

  _final(done: $Done): void {
    this.$input!.$end();
    this.$finished = done;
  }

  _read(size: number): void {
    this.$waits = false;
    for (;;) {
      const chunk = this.$output!.read();
      if (chunk === null) return void (this.$waits = true);
      if (!this.push(chunk)) return;
    }
  }

  _destroy(given: unknown, done: $Done): void {
    const e = given || (this.$isOver ? given : new $AbortError(undefined));
    this.$waits = false;
    this.$drained = this.$finished = null;
    if (this.$isOver) return done(e);
    this.$closed = done;
    (this.$output ?? this.$input!).$abandon(e);
    if (this.$output !== null && !this.$isLine) this.$input?.$abandon(e);
  }
}

class Sink extends Duplex {
  constructor(
    private readonly $input: PassThrough,
    private readonly $result: Promise<void>,
  ) {
    super({ objectMode: true, readable: false });
  }

  $calledAs(): string {
    return "Duplexify";
  }

  _write(chunk: unknown, encoding: string, done: $Done): void {
    this.$input.write(chunk, done);
  }

  _final(done: $Done): void {
    this.$input.end();
    this.$result.then(() => done(undefined), e => done(e));
  }
}

async function outcomeOf<T>(work: Own<T>): Promise<void> {
  await work;
}

function aroundFunction(f): Duplex {
  const input = new PassThrough({ objectMode: true }), signal = new AbortController().signal, made = $calledWith(f, input, (i: int): $Shared<{ signal: AbortSignal }> => ({ signal }), 2);
  if (!$isPromise(made)) return new Around(input, Readable.from(made), false).$begin();
  const result = outcomeOf(made), sink = new Sink(input, result);
  result.catch((e: unknown) => void sink.destroy(e));
  return sink;
}

function aroundStream(it: Stream): Duplex {
  return it instanceof Duplex ? it : it instanceof Readable ? new Around(null, it, false).$begin() : new Around(it, null, false).$begin();
}

export function $duplexFrom<S>(source: Own<S>): Duplex {
  if ($fits<Stream>(source)) return aroundStream(source);
  if ($kindOf(source) === $Kind.Function) return aroundFunction(source);
  if ($kindOf(source) === $Kind.Object) return new Around($setting(source, "writable") ?? null, $setting(source, "readable") ?? null, false).$begin();
  return new Around(null, Readable.from(source), false).$begin();
}

function asStream(stage) {
  if ($kindOf(stage) !== $Kind.Function && !$fits<Stream>(stage)) $leaveClosed("This is no stream of the library");
  return $fits<Stream>(stage) ? stage : aroundFunction(stage);
}

function composed(head, ...rest): Duplex {
  if (rest.length === 0) return $duplexFrom(head);
  const first = asStream(head), last = asStream($lastOf(...rest)), end: Stream = last;
  const made = new Around(first.$isWritable() === true ? first : null, end instanceof Readable && end.$isReadable() === true ? end : null, true).$begin();
  $linkedTo(new $Line(e => made.$conclude(e), undefined, true), first, last, ...rest);
  return made;
}

export function compose<A>(...stages: A): Duplex {
  if (!$isTuple(stages) || stages.length === 0) $leaveClosed("These stages are not known");
  return composed(...stages);
}

export abstract class Readable$composing {
  compose(stage, options?): Duplex {
    const made = composed(this, stage), signal = $setting(options, "signal");
    if (signal !== undefined) addAbortSignal(signal, made);
    return made;
  }
}

class DuplexSide extends Duplex {
  $other: DuplexSide | null = null;
  private $done: $Done | null = null;

  _read(size: number): void {
    const done = this.$done;
    this.$done = null;
    done?.(undefined);
  }

  _write(chunk: unknown, encoding: string, done: $Done): void {
    const other = this.$other!;
    if (chunk.length === 0) return $tick(() => done(undefined));
    other.push(chunk);
    other.$done = done;
  }

  _final(done: $Done): void {
    this.$other!.on("end", $listener(() => done(undefined))).push(null);
  }
}

export function duplexPair(options?): [Duplex, Duplex] {
  const a = new DuplexSide(options), b = new DuplexSide(options);
  a.$other = b;
  b.$other = a;
  return [a, b];
}

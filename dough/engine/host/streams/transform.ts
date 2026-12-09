"use dough";
"use on demand";
import { EMPTY } from "dough";
import * as E from "../../index.ts";
import { JSObject, Loose, JSPromise } from "../../index.ts";
import type { JS } from "../../index.ts";
import { controllerFor, DefaultController, Queued, Source, State as Reading } from "./readable.ts";
import { follow, fulfilled, outcomeOf, promiseFrom, resolved, typeError } from "./shared.ts";
import type { Outcome } from "./shared.ts";
import { Destination, shapes as writableShapes, State as Writing, WritableObject } from "./writable.ts";
import { eachGlobal, former } from "../renewal.ts";

export const shapes = { controller: E.NO_SHAPE };
eachGlobal<E.Shape>(it => former(shapes.controller, (shapes.controller = it)), () => E.NO_SHAPE);

export abstract class Transformer {
  /** None of them throws. */
  abstract transform(chunk: JS, stream: TransformObject): JSPromise | null;
  abstract flush(stream: TransformObject): JSPromise | null;

  cancel(reason: JS): JSPromise | null {
    return null;
  }

  /** There is room again for what `transform` or `flush` have held back. */
  resume(stream: TransformObject): void {}
  /** Whether there has been anything */
  abandon(): boolean {
    return false;
  }
}

class Identity extends Transformer {
  transform(chunk: JS, stream: TransformObject): JSPromise | null {
    return outcomeOf(() => void stream.enqueue(chunk));
  }

  flush(stream: TransformObject): JSPromise | null {
    return null;
  }
}
const IDENTITY = new Identity();

export class ScriptTransformer extends Identity {
  constructor(
    private readonly underlying: JS,
    private readonly transforms: JS,
    private readonly flushes: JS,
    private readonly cancels: JS,
  ) {
    super();
  }

  transform(chunk: JS, stream: TransformObject): JSPromise | null {
    if (this.transforms === undefined) return super.transform(chunk, stream);
    return outcomeOf(() => E.call2(this.transforms, this.underlying, chunk, stream.controller));
  }

  flush(stream: TransformObject): JSPromise | null {
    return this.flushes === undefined ? null : promiseFrom(() => resolved(E.call1(this.flushes, this.underlying, stream.controller)));
  }

  cancel(reason: JS): JSPromise | null {
    return this.cancels === undefined ? null : promiseFrom(() => resolved(E.call1(this.cancels, this.underlying, reason)));
  }
}

export class TransformController extends Loose {
  constructor(readonly stream: TransformObject) {
    super(shapes.controller);
  }
}

class Output extends Source {
  constructor(private readonly of: TransformObject) {
    super();
  }

  pull(controller: Queued): Outcome {
    return this.of.pulled();
  }

  cancel(controller: Queued, reason: JS): JSPromise {
    return this.of.cancelled(reason);
  }

  severed(): void {
    this.of.severed();
  }
}

class Input extends Destination {
  constructor(private readonly of: TransformObject) {
    super();
  }

  write(chunk: JS, controller: JSObject): Outcome {
    return this.of.written(chunk);
  }

  close(): Outcome {
    return this.of.closed();
  }

  abort(reason: JS): JSPromise {
    return this.of.aborted(reason);
  }

  abandon(): void {
    this.of.abandon();
  }
}

class Released extends E.Reaction {
  constructor(private readonly of: TransformObject) {
    super();
  }

  settled(chunk: JS, isRejected: boolean): void {
    const writable = this.of.writable;
    if (writable.state === Writing.Erroring) writable.proceed(writable.error, true);
    else follow(this.of.transform(chunk), writable.progress);
  }
}

class Transformed extends E.Reaction {
  constructor(private readonly of: TransformObject) {
    super();
  }

  settled(value: JS, isRejected: boolean): void {
    if (isRejected) this.of.fail(value);
    E.enqueue(E.inThisContext(this.of.writable.progress), value, isRejected);
  }
}

export class TransformObject extends Loose {
  readonly writable: WritableObject;
  readonly output: DefaultController;
  readonly controller: TransformController = new TransformController(this);
  isHeld = true;
  private heldChunk: JS | Empty = EMPTY;
  private heldIn: E.Reaction | null = null;
  private isPulled = false;
  private finishing: JSPromise | null = null;
  private readonly released: E.Reaction = new Released(this);
  private readonly transformed: E.Reaction = new Transformed(this);
  /** It may have more to give when it has been let go. */
  private readonly first: Transformer;

  constructor(
    shape: E.Shape,
    private transformer: Transformer,
    writableMark: number = 1,
    writableSize: JS = undefined,
    readableMark: number = 1,
    readableSize: JS = undefined,
  ) {
    super(shape);
    this.first = transformer instanceof Identity ? IDENTITY : transformer;
    this.writable = new WritableObject(writableShapes.stream, new Input(this), writableMark, writableSize);
    this.output = controllerFor(new Output(this), readableMark, readableSize);
  }

  started(result: JS): void {
    const start = resolved(result);
    this.writable.started(start);
    this.output.started(start);
  }

  private hold(isHeld: boolean): void {
    const chunk = this.heldChunk;
    if (chunk !== EMPTY) E.enqueue(this.heldIn ?? this.released, chunk, false);
    if (this.isPulled) E.enqueue(this.output.progress, undefined, false);
    this.heldChunk = EMPTY;
    this.isPulled = false;
    this.isHeld = isHeld;
  }

  private failInput(reason: JS): void {
    this.transformer = IDENTITY;
    this.writable.fail(reason);
    if (this.isHeld) this.hold(false);
  }

  fail(reason: JS): void {
    this.output.error(reason);
    this.failInput(reason);
  }

  terminate(): void {
    this.output.close();
    this.failInput(typeError("The TransformStream has been terminated"));
  }

  enqueue(chunk: JS): void {
    const output = this.output;
    if (!output.isOpen)
      E.throwType("Cannot enqueue a chunk into a TransformStream whose readable side is closed or has already requested close");
    E.attempt(
      () => output.enqueue(chunk),
      thrown => {
        this.failInput(thrown);
        throw output.stream.error;
      },
    );
    if (!this.isHeld && !output.wantsMore()) this.hold(true);
  }

  transform(chunk: JS): Outcome {
    const outcome = this.transformer.transform(chunk, this);
    if (outcome === null) return null;
    outcome.react(this.transformed);
    return EMPTY;
  }

  written(chunk: JS): Outcome {
    if (!this.isHeld) return this.transform(chunk);
    this.heldChunk = chunk;
    this.heldIn = E.inThisContext(this.released);
    return EMPTY;
  }

  pulled(): Outcome {
    this.hold(false);
    this.first.resume(this);
    this.isPulled = !this.isHeld;
    return this.isHeld ? null : EMPTY;
  }

  abandon(): void {
    this.first.abandon();
  }

  severed(): void {
    if (this.first.abandon() && this.isHeld) this.hold(false);
  }

  /** `after` says whether it has failed, which is then with what `failure` gives. */
  private finish(
    how: (transformer: Transformer) => JSPromise | null,
    after: Own<(done: JSPromise, e: JS, hasFailed: boolean) => void>,
  ): JSPromise {
    if (this.finishing !== null) return this.finishing;
    const done = E.newPromise();
    this.finishing = done;
    const outcome = how(this.transformer) ?? fulfilled();
    this.transformer = IDENTITY;
    const settle = (value: JS, hasFailed: boolean): void => {
      after(done, value, hasFailed);
      if (done.state !== E.State.Pending) return;
      if (hasFailed) done.reject(value);
      else done.fulfill(undefined);
    };
    outcome.react(new Settle(settle));
    return done;
  }

  closed(): JSPromise {
    return this.finish(
      transformer => transformer.flush(this),
      (done, e, hasFailed) => {
        if (hasFailed) this.output.error(e);
        else if (this.output.stream.state === Reading.Errored) done.reject(this.output.stream.error);
        else this.output.close();
      },
    );
  }

  aborted(reason: JS): JSPromise {
    return this.finish(
      transformer => transformer.cancel(reason),
      (done, e, hasFailed) => {
        if (!hasFailed && this.output.stream.state === Reading.Errored) done.reject(this.output.stream.error);
        else this.output.error(hasFailed ? e : reason);
      },
    );
  }

  cancelled(reason: JS): JSPromise {
    this.abandon();
    return this.finish(
      transformer => transformer.cancel(reason),
      (done, e, hasFailed) => {
        if (!hasFailed && this.writable.state === Writing.Errored) done.reject(this.writable.error);
        else this.failInput(hasFailed ? e : reason);
      },
    );
  }
}

class Settle extends E.Reaction {
  constructor(private readonly how: (value: JS, isRejected: boolean) => void) {
    super();
  }

  settled(value: JS, isRejected: boolean): void {
    this.how(value, isRejected);
  }
}

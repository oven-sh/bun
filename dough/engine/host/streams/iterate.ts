"use dough";
import { EMPTY } from "dough";
import * as E from "../../index.ts";
import { JSObject, Loose, JSPromise } from "../../index.ts";
import { Named } from "../printable.ts";
import type { JS } from "../../index.ts";
import { throwCoded } from "../../web/dom-exception.ts";
import { inspectedForMessage } from "../validators.ts";
import { DefaultController, Queued, ReadableObject, Reader, Request, shapes, Source, startedWith } from "./readable.ts";
import { afterwards, fulfilled, invalidState, promiseFrom, resolved, then } from "./shared.ts";
import type { Outcome } from "./shared.ts";

class Settle extends E.Reaction {
  readonly promise: JSPromise = E.newPromise();

  settled(value: JS, isRejected: boolean): void {
    if (isRejected) this.promise.reject(value);
    else this.promise.resolve(value);
  }
}

class Next extends Request {
  constructor(
    private readonly of: StreamIterator,
    private readonly settle: Settle,
  ) {
    super();
  }

  chunk(value: JS): void {
    E.enqueue(this.settle, E.resultObject(value, false), false);
  }

  close(value: JS): void {
    this.of.finish();
    E.enqueue(this.settle, E.resultObject(undefined, true), false);
  }

  error(reason: JS): void {
    this.of.finish();
    E.enqueue(this.settle, reason, true);
  }
}

export class StreamIterator extends Named {
  private readonly reader: Reader;
  private ongoing: JSPromise | null = null;

  constructor(
    stream: ReadableObject,
    private readonly preventsCancel: boolean,
  ) {
    super(shapes.iterator);
    this.reader = stream.lock();
  }

  finish(): void {
    this.reader.release();
  }

  private step(): JSPromise {
    const stream = this.reader.stream;
    if (stream === null) return resolved(E.resultObject(undefined, true));
    const settle = new Settle();
    if (this.ongoing?.state !== E.State.Pending) this.ongoing = settle.promise;
    const chunk = stream.readQueued();
    if (chunk === EMPTY) stream.read(new Next(this, settle));
    else E.enqueue(settle, E.resultObject(chunk, false), false);
    return settle.promise;
  }

  private leave(value: JS): JSPromise {
    const stream = this.reader.stream;
    if (stream === null) return resolved(E.resultObject(value, true));
    const cancelled = this.preventsCancel ? fulfilled() : stream.cancel(value);
    this.finish();
    return then(cancelled, () => E.resultObject(value, true));
  }

  nativeName(): string {
    return "ReadableStreamAsyncIterator";
  }

  next(): JSPromise {
    const ongoing = this.ongoing;
    return ongoing?.state === E.State.Pending ? (this.ongoing = afterwards(ongoing, () => this.step())) : this.step();
  }

  return(value: JS): JSPromise {
    const ongoing = this.ongoing;
    return (this.ongoing = ongoing?.state === E.State.Pending ? afterwards(ongoing, () => this.leave(value)) : this.leave(value));
  }
}

function expectResult(v: JS, method: string): JSObject {
  if (v instanceof JSObject) return v;
  E.throwType("The promise returned by the async iterator's " + method + "() method must fulfill with an object");
}

class Pulled extends E.Reaction {
  constructor(private readonly controller: DefaultController) {
    super();
  }

  private pass(v: JS): void {
    const result = expectResult(v, "next");
    if (E.toBoolean(result.getProp("done"))) this.controller.close();
    else this.controller.enqueue(result.getProp("value"));
    E.enqueue(this.controller.progress, undefined, false);
  }

  settled(value: JS, isRejected: boolean): void {
    if (isRejected) return E.enqueue(this.controller.progress, value, true);
    E.attempt(
      () => this.pass(value),
      thrown => E.enqueue(this.controller.progress, thrown, true),
    );
  }
}

class FromIterable extends Source {
  pulled: Pulled | null = null;

  constructor(private readonly it: E.Iter) {
    super();
  }

  pull(controller: Queued): Outcome {
    const next = promiseFrom(() => E.toPromise(E.expectResult(E.call0(this.it.next, this.it.iterator))));
    if (this.pulled !== null) next.react(this.pulled);
    return EMPTY;
  }

  cancel(controller: Queued, reason: JS): JSPromise {
    return promiseFrom(() => {
      const method = this.it.iterator.getProp("return");
      if (method == null) return fulfilled();
      if (!E.isCallable(method)) E.throwType("The async iterator's return property must be callable");
      return then(resolved(E.call1(method, this.it.iterator, reason)), v => void expectResult(v, "return"));
    });
  }
}

function methodOf(v: JS, key: E.Key): JS {
  const method = E.getV(v, key);
  return method == null ? undefined : E.isCallable(method) ? method : notIterable(v);
}

function notIterable(v: JS): never {
  throwCoded("ERR_ARG_NOT_ITERABLE", inspectedForMessage(v) + " must be iterable");
}

function iteratorOf(v: JS, method: JS): E.Iter {
  const iterator = E.call0(method, v);
  if (!(iterator instanceof JSObject)) throw invalidState("The iterator method must return an object");
  return new E.Iter(iterator, iterator.getProp("next"));
}

export function fromIterable(v: JS): ReadableObject {
  const method = methodOf(v, E.symAsyncIterator);
  const it = method !== undefined ? iteratorOf(v, method) : E.asyncFromSync(iteratorOf(v, methodOf(v, E.symIterator) ?? notIterable(v)));
  const source = new FromIterable(it);
  const controller = startedWith(source, 0);
  source.pulled = new Pulled(controller);
  return controller.stream;
}

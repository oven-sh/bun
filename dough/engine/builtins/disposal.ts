"use dough";
import { EMPTY } from "dough";
import * as E from "../index.ts";
import { attempt, Disposable, Disposer, JSObject, Loose, JSPromise, method, P, Reaction, realm, Shape } from "../index.ts";
import type { JS } from "../index.ts";
import { shapeOfNew } from "./collections.ts";

export class Stack extends Loose {
  constructor(
    shape: Shape,
    readonly isAsync: boolean,
    /** Null once it is disposed of. */
    public resources: Disposer | null,
  ) {
    super(shape);
  }

  take(): Disposer | null {
    const resources = this.resources;
    this.resources = null;
    return resources;
  }
}

function withEarlier(thrown: JS, earlier: JS | Empty): JS {
  return earlier === EMPTY ? thrown : E.suppressed(thrown, earlier);
}

function disposeOf(resources: Disposer): void {
  let failure: JS | Empty = EMPTY;
  for (let next = resources.take(); next !== undefined; next = resources.take()) {
    const resource: Disposable = next;
    attempt(
      () => void E.call0(resource.method, resource.value),
      thrown => {
        failure = withEarlier(thrown, failure);
      },
    );
  }
  if (failure !== EMPTY) throw failure;
}

class Disposing extends Reaction {
  private failure: JS | Empty = EMPTY;
  constructor(
    private readonly resources: Disposer,
    private readonly promise: JSPromise,
  ) {
    super();
  }

  /** What has to be waited for. Empty if it failed. */
  private start(next: Disposable): JS | Empty {
    return attempt<JS | Empty>(
      () => E.toPromise(next.method === undefined ? undefined : E.call0(next.method, next.value)),
      thrown => {
        this.failure = withEarlier(thrown, this.failure);
        return EMPTY;
      },
    );
  }

  advance(): void {
    for (let next = this.resources.take(); next !== undefined; next = this.resources.take()) {
      const started = this.start(next);
      if (started instanceof JSPromise) return started.react(this);
    }
    const failure = this.failure;
    if (failure === EMPTY) this.promise.resolve(undefined);
    else this.promise.reject(failure);
  }

  settled(value: JS, rejected: boolean): void {
    if (rejected) this.failure = withEarlier(value, this.failure);
    this.advance();
  }
}

function disposeAsync(self: JS): JS {
  const promise = E.newPromise();
  if (!(self instanceof Stack) || !self.isAsync) {
    promise.reject(realm.newError(realm.typeErrorProto, "AsyncDisposableStack.prototype.disposeAsync requires that |this| be a AsyncDisposableStack object"));
    return promise;
  }
  new Disposing(self.take() ?? new Disposer(), promise).advance();
  return promise;
}

function installStack(name: Atom, isAsync: boolean): void {
  const proto = E.newProto(realm.objectProto);
  const shape = E.rootShape(proto);
  const requires = (what: string, it: string): string => name + ".prototype." + what + " requires that " + it;
  const stack = (self: JS, what: string, kind: string = name): Stack => {
    if (!(self instanceof Stack) || self.isAsync !== isAsync) E.throwType(requires(what, "|this| be a " + kind + " object"));
    return self;
  };
  const pending = (self: JS, what: string): Disposer => stack(self, what).resources ?? E.throwReference(requires(what, "|this| be a pending " + name + " object"));
  const callable = (f: JS, what: string): JSObject =>
    E.isCallable(f) ? f : E.throwType(requires(what, (isAsync ? "onAsyncDispose" : "onDispose") + " argument be a callable"));
  E.global(
    name,
    E.constructor(name, 0, proto, (self, args, newTarget) => new Stack(shapeOfNew(newTarget, name), isAsync, new Disposer())),
  );
  method(proto, "adopt", 2, (self, args) => {
    const resources = pending(self, "adopt");
    const value = args.at(0);
    const callback = callable(args.at(1), "adopt");
    const dispose = E.newNative("", 0, () => E.call1(callback, undefined, value));
    resources.items.push(new Disposable(undefined, dispose, isAsync));
    return value;
  });
  method(proto, "defer", 1, (self, args) => {
    pending(self, "defer").items.push(new Disposable(undefined, callable(args.at(0), "defer"), isAsync));
    return undefined;
  });
  const dispose = isAsync
    ? method(proto, "disposeAsync", 0, disposeAsync)
    : method(proto, "dispose", 0, self => void disposeOf(stack(self, "dispose").take() ?? new Disposer()));
  E.accessor(proto, "disposed", self => stack(self, "disposed getter", "DisposableStack").resources === null, null);
  method(proto, "move", 0, self => {
    const moved = new Stack(shape, isAsync, pending(self, "move"));
    stack(self, "move").resources = null;
    return moved;
  });
  method(proto, "use", 1, (self, args) => {
    const resources = pending(self, "use"), value = args.at(0);
    resources.add(value == null ? value : E.objectOr("Disposable value must be an object", value), isAsync);
    return value;
  });
  proto.append(isAsync ? E.symAsyncDispose : E.symDispose, dispose, P.Hidden);
  E.tag(proto, name);
}

export function installDisposal(): void {
  installStack("DisposableStack", false);
  installStack("AsyncDisposableStack", true);
}

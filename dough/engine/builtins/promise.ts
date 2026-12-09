"use dough";
import { guessCode } from "dough";
import * as E from "../index.ts";
import { Args, attempt, JSObject, JSPromise, method, newNative, P, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { installCombinators } from "./promise-all.ts";

export function invokeThen(promise: JS, fulfilled: JS, rejected: JS, complaint = "|this|.then is not a function"): JS {
  if (promise instanceof JSPromise && promise.isPristine()) return E.then(promise, fulfilled, rejected);
  return E.call2(E.callableOr(complaint, E.getV(promise, "then")), promise, fulfilled, rejected);
}

function rejectedBy(c: JS, reason: JS): JSObject {
  const capability = E.newCapability(c);
  E.call1(capability.reject, undefined, reason);
  return capability.promise;
}

function passingOn(value: JS, throws: boolean): JSObject {
  return newNative("", 0, () => {
    if (throws) throw value;
    return value;
  });
}

function finallyHandler(c: JSObject, callback: JSObject, throws: boolean): JSObject {
  return newNative("", 1, (self, args) => {
    const promise = E.promiseResolve(c, E.call0(callback, undefined));
    const handler = passingOn(args.at(0), throws);
    if (promise instanceof JSPromise && promise.isPristine()) return E.then(promise, handler, undefined);
    const then = promise.getProp("then");
    return E.conventions.goesByBun ? E.call2(then, promise, handler, undefined) : E.call1(then, promise, handler);
  });
}

function goesOnAsUsual(v: JS): v is JSPromise {
  if (!(v instanceof JSPromise)) return false;
  return v.isPristine() || (v.shape.proto === realm.promiseProto && v.shape.find("then") < 0 && realm.promiseMethods.areIntact());
}

class Afterwards extends E.Reaction {
  constructor(
    private readonly next: JSPromise,
    private readonly value: JS,
    private readonly throws: boolean,
  ) {
    super();
  }

  settled(value: JS, rejected: boolean): void {
    if (rejected || this.throws) this.next.rejectAsTold(rejected ? value : this.value);
    else this.next.resolve(this.value);
  }
}

/** It takes fewer turns than the standard says. */
class AtLast extends E.Reaction {
  constructor(
    private readonly callback: JSObject,
    private readonly next: JSPromise,
  ) {
    super();
  }

  holdsUp(): JS {
    return this.next;
  }

  private waitFor(result: JSObject, rest: Afterwards): void {
    if (goesOnAsUsual(result)) return result.react(rest);
    const then = result.getProp("then");
    if (!E.isCallable(then)) return rest.settled(undefined, false);
    const relay = E.newPromise();
    relay.isRelay = true;
    relay.react(rest);
    const c = E.resolvingFunctions(relay);
    attempt(
      () => E.call2(then, result, c.resolve, c.reject),
      thrown => E.call1(c.reject, undefined, thrown),
    );
  }

  settled(value: JS, rejected: boolean): void {
    attempt(
      () => {
        const result = E.call0(this.callback, undefined);
        if (result instanceof JSObject) this.waitFor(result, new Afterwards(this.next, value, rejected));
        else if (rejected) this.next.rejectAsTold(value);
        else this.next.resolve(value);
      },
      thrown => this.next.rejectAsTold(thrown),
    );
  }
}

function atLast(self: JS, args: Args): JS {
  const promise = E.objectOr("|this| is not an object", self), todo = args.at(0);
  if (E.conventions.goesByBun && E.isCallable(todo) && goesOnAsUsual(promise) && promise.shape.find("constructor") < 0) {
    const next = E.newPromise();
    promise.react(new AtLast(todo, next));
    return next;
  }
  const isPlain = promise instanceof JSPromise && promise.isPristine();
  const c = isPlain ? realm.promiseConstructor : E.speciesConstructor(promise, realm.promiseConstructor);
  const callback = args.at(0);
  if (!E.isCallable(callback)) return invokeThen(promise, callback, callback);
  return invokeThen(promise, finallyHandler(c, callback, false), finallyHandler(c, callback, true));
}

function attemptCall(self: JS, args: Args): JS {
  const c = E.objectOr("|this| is not an object", self);
  let threw = false;
  const result = attempt(
    () => E.expectCallable(args.at(0)).call(undefined, args.from(1)),
    thrown => {
      threw = true;
      return thrown;
    },
  );
  return threw ? rejectedBy(c, result) : E.promiseResolve(c, result);
}

export function installPromise(): void {
  const proto = realm.promiseProto;
  const c = E.constructor("Promise", 1, proto, (self, args, newTarget) => {
    if (newTarget === undefined) E.throwType("Cannot call a constructor Promise without |new|");
    const executor = E.callableOr("Promise constructor takes a function argument", args.at(0));
    const promise = new JSPromise(newTarget === realm.promiseConstructor ? realm.promiseShape : E.shapeFor(newTarget, r => r.promiseShape));
    const resolve = new E.Resolve(promise), reject = new E.Reject(resolve);
    if (executor instanceof E.Closure) guessCode(executor, executor.code);
    attempt(
      () => E.call2(executor, undefined, resolve, reject),
      thrown => E.rejectForThrow(reject, thrown),
    );
    return promise;
  });
  E.global("Promise", c);
  realm.promiseConstructor = c;
  const resolve = method(c, "resolve", 1, (self, args) => E.promiseResolve(E.objectOr("|this| is not an object", self), args.at(0)));
  method(c, "reject", 1, (self, args) => rejectedBy(E.objectOr("|this| is not an object", self), args.at(0)));
  installCombinators(c, resolve);
  method(c, "try", 1, attemptCall);
  method(c, "withResolvers", 0, self => {
    const capability = E.newCapability(self);
    const result = E.objectWith("resolve", capability.resolve);
    result.append("reject", capability.reject, P.All);
    result.append("promise", capability.promise, P.All);
    return result;
  });
  E.species(c);
  method(proto, "catch", 1, (self, args) => invokeThen(self, undefined, args.at(0)));
  method(proto, "finally", 1, atLast);
  realm.promiseThen = method(proto, "then", 2, (self, args) => {
    if (!(self instanceof JSPromise)) E.throwType("|this| is not a Promise");
    return E.then(self, args.at(0), args.at(1));
  });
  E.tag(proto, "Promise");
  realm.promiseMethods.add(proto, "constructor");
  realm.promiseMethods.add(proto, "then");
  realm.promiseMethods.add(c, E.symSpecies);
  realm.lackOfThen.addLack(realm.arrayProto, "then");
}

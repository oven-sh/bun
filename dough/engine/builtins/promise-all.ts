"use dough";
import { EMPTY } from "dough";
import * as E from "../index.ts";
import { attempt, call1, Capability, JSArray, JSObject, JSPromise, method, P, Reaction, realm } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { invokeThen } from "./promise.ts";

/** The outcomes that are collected. Any other decides at once. */
const enum Keeps {
  Nothing = 0,
  Values = 1,
  Reasons = 2,
  Both = 3,
}

function outcome(value: JS, rejected: boolean): JSObject {
  const o = new E.PlainObject(rejected ? realm.rejectedShape : realm.fulfilledShape, 2);
  o.slots[0] = rejected ? "rejected" : "fulfilled";
  o.slots[1] = value;
  return o;
}

export function allRejected(reasons: JS): JSObject {
  const error = new E.ErrorObject(E.rootShape(realm.aggregateErrorProto));
  error.begin("cause", undefined, "errors", reasons, P.Hidden);
  error.trace = E.captureTrace(undefined);
  return error;
}

class Gathering {
  private readonly kept: JSArray = E.newArray([]);
  private remaining = 1;
  readonly keys: Key[] = [];

  constructor(
    private readonly keeps: Keeps,
    private readonly isKeyed: boolean,
    private readonly c: JS,
    readonly capability: Capability,
    private readonly resolve: JSObject,
    /** Neither `resolve` nor the capability runs code of a script. */
    private readonly isPlain: boolean,
  ) {}

  private result(): JSObject {
    if (this.keeps === Keeps.Reasons) return allRejected(this.kept);
    if (!this.isKeyed) return this.kept;
    const o = new E.PlainObject(E.rootShape(null), Math.min(this.keys.length, 64));
    for (let i = 0; i < this.keys.length; i++) o.append(this.keys[i], this.kept.elems[i] as JS, P.All);
    return o;
  }

  collects(rejected: boolean): boolean {
    return (this.keeps & (rejected ? Keeps.Reasons : Keeps.Values)) !== 0;
  }

  private decide(value: JS, rejected: boolean): JS {
    return call1(rejected ? this.capability.reject : this.capability.resolve, undefined, value);
  }

  settled(index: int, value: JS, rejected: boolean): JS {
    if (!this.collects(rejected)) return this.decide(value, rejected);
    this.kept.elems[index] = this.keeps === Keeps.Both ? outcome(value, rejected) : value;
    return --this.remaining > 0 ? undefined : this.decide(this.result(), this.keeps === Keeps.Reasons);
  }

  private handler(element: Element, rejected: boolean): JS {
    if (!this.collects(rejected)) return rejected ? this.capability.reject : this.capability.resolve;
    return E.newNative("", 1, (self, args) => element.once(args.at(0), rejected));
  }

  add(value: JS): void {
    const element = new Element(this, this.kept.length);
    this.kept.push(undefined);
    const promise = this.isPlain ? E.toPromise(value) : call1(this.resolve, this.c, value);
    this.remaining++;
    if (this.isPlain && promise instanceof JSPromise && promise.isPristine()) promise.react(element);
    else invokeThen(promise, this.handler(element, false), this.handler(element, true), "then is not a function");
  }

  /** All have been added. */
  close(): void {
    if (--this.remaining > 0 || this.keeps === Keeps.Nothing) return;
    if (this.keeps === Keeps.Reasons) throw this.result();
    this.decide(this.result(), false);
  }
}

class Element extends Reaction {
  private called = false;
  constructor(
    private readonly of: Gathering,
    private readonly index: int,
  ) {
    super();
  }

  leadsTo(): JS {
    return this.of.capability.promise;
  }

  holdsUp(): JS {
    return this.of.collects(false) ? this.leadsTo() : undefined;
  }

  once(value: JS, rejected: boolean): JS {
    if (this.called) return undefined;
    this.called = true;
    return this.of.settled(this.index, value, rejected);
  }

  settled(value: JS, rejected: boolean): void {
    this.of.settled(this.index, value, rejected);
  }
}

function addProperties(to: Gathering, from: JSObject): void {
  for (const key of from.ownKeys()) {
    const p = from.getOwn(key);
    if (p.value === EMPTY || (p.flags & P.Enumerable) === 0) continue;
    const value = from.getProp(key);
    to.keys.push(key);
    to.add(value);
  }
}

export function installCombinators(on: JSObject, ordinaryResolve: JSObject): void {
  const combinator = (name: Atom, keeps: Keeps, isKeyed: boolean): void => {
    method(on, name, 1, (c, args) => {
      const capability = E.newCapability(E.objectOr("|this| is not an object", c));
      attempt(
        () => {
          const resolve = E.callableOr("Promise resolve is not a function", E.getV(c, "resolve"));
          const gathering = new Gathering(keeps, isKeyed, c, capability, resolve, c === on && resolve === ordinaryResolve);
          if (isKeyed) addProperties(gathering, E.expectObject(args.at(0), "The argument"));
          else E.forEachOf(E.iterateQuietly(args.at(0)), value => gathering.add(value));
          gathering.close();
        },
        thrown => {
          if (thrown instanceof E.ErrorObject && thrown.about === E.About.Missing) E.referToInnermost(thrown);
          call1(capability.reject, undefined, thrown);
        },
      );
      return capability.promise;
    });
  };
  combinator("all", Keeps.Values, false);
  combinator("allKeyed", Keeps.Values, true);
  combinator("allSettled", Keeps.Both, false);
  combinator("allSettledKeyed", Keeps.Both, true);
  combinator("any", Keeps.Reasons, false);
  combinator("race", Keeps.Nothing, false);
}

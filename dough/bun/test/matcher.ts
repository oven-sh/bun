"use dough";
// What all matchers have in common.
import * as E from "../../engine/index.ts";
import { Args, JSObject, Loose, JSPromise, P, realm, State } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { builtin } from "../../engine/host/builtins.ts";
import { errorWithCode, specificType } from "../../engine/host/system.ts";
import { Flag, promiseToAwait, shapeOfClass } from "./asymmetric.ts";
import { Asked, continueTrace, firstSite, holderFor, inPass, isRunning, once, Postponed, waitFor } from "./deferred.ts";
import { diffOfTexts } from "./diff.ts";
import { current, newError, NOWHERE, Place } from "./file.ts";
import { forDiff, show } from "./format.ts";
import { dim, green, RED, red, RESET } from "./output.ts";
import { summary } from "./reporter.ts";

export class Expect extends Loose {
  how: u8 = 0;
  hasRun = false;
  /** What `resolves` or `rejects` waits for, once it is known. Null if there is nothing. */
  awaited: JS = undefined;
  interval: JS = 50;
  timeout: JS = 1000;

  constructor(
    public value: JS,
    readonly label: string,
    readonly place: Place,
  ) {
    super(shapeOfClass("Expect"));
  }

  count(more: int): void {
    const s = this.place.sequence;
    if (this.place.file !== current.file || this.place.file === null) return;
    if (s !== null) s.assertions += more;
    else summary.assertions += more;
  }
}

export const EXPECTED = green("expected");

export function diffOf(expected: JS, received: JS, isNot: boolean): string {
  return isNot ? "Expected: not " + RED + forDiff(expected) + RESET : diffOfTexts(forDiff(received), forDiff(expected));
}

/** A call of a matcher. */
export class Call {
  /** Whether the message has `not` in it. */
  showsNot: boolean;

  constructor(
    readonly expect: Expect,
    readonly how: u8,
    readonly name: string,
    public parameters: string,
    private readonly settled: JSPromise | null,
  ) {
    this.showsNot = (how & Flag.Not) !== 0;
  }

  get isNot(): boolean {
    return (this.how & Flag.Not) !== 0;
  }

  get not(): string {
    return this.isNot ? "not " : "";
  }

  get awaits(): boolean {
    return (this.how & Flag.Polls) !== 0;
  }

  private heading(chain: string): string {
    if (this.expect.label !== "") return this.expect.label;
    const not = this.showsNot ? "not" + dim(".") : "";
    return dim("expect(") + red("received") + dim(").") + chain + not + this.name + dim("(") + this.parameters + dim(")");
  }

  received(): JS {
    if (!this.awaits) return this.expect.value;
    const promise = this.settled;
    const resolves = (this.how & Flag.Resolves) !== 0;
    if (promise !== null && (promise.state === State.Fulfilled) === resolves) return promise.value;
    const wanted = promise === null ? "" : resolves ? " that resolves" : " that rejects";
    const got = promise === null ? "" : resolves ? " promise that rejected" : " promise that resolved";
    const body = "Expected promise" + wanted + RESET + "\nReceived" + got + ": " + red(show(this.expect.value)) + "\n";
    throw newError(this.heading((resolves ? "resolves" : "rejects") + dim(".")) + "\n\n" + body);
  }

  count(): void {
    this.expect.count(1);
  }

  /** What has been received. It counts as an assertion from now on. */
  start(): JS {
    const received = this.received();
    this.count();
    return received;
  }

  countThenStart(): JS {
    this.count();
    return this.received();
  }

  passes(isMatch: boolean): boolean {
    return isMatch !== this.isNot;
  }

  fail(body: string): never {
    throw newError(this.heading("") + "\n\n" + body);
  }

  failWith(parameters: string, body: string): never {
    this.parameters = parameters;
    this.fail(body);
  }

  failUnsigned(complaint: string): never {
    throw newError(this.expect.label + "\n\nMatcher error: " + complaint + "\n");
  }

  failReceived(received: JS): never {
    this.fail("Received: " + red(show(received)) + "\n");
  }

  failExpected(expected: JS, received: JS): never {
    this.fail("Expected: " + this.not + green(show(expected)) + "\nReceived: " + red(show(received)) + "\n");
  }

  failExpectedTo(verb: string, expected: JS, received: JS): never {
    this.fail("Expected to " + this.not + verb + ": " + green(show(expected)) + "\nReceived: " + red(show(received)) + "\n");
  }

  failDiff(expected: JS, received: JS): never {
    this.fail(diffOf(expected, received, this.isNot) + "\n");
  }
}

export type Body = (m: Call, args: Args) => JS;

function resolved(): JS {
  return E.toPromise(undefined);
}

const NOT_POLLED = " toThrow toThrowError toMatchSnapshot toMatchInlineSnapshot toThrowErrorMatchingSnapshot toThrowErrorMatchingInlineSnapshot ";

export class Matcher {
  /** `name` is what messages call it. */
  constructor(
    private readonly name: string,
    private readonly parameters: string,
    private readonly body: Body,
  ) {}

  private later(e: Expect, how: u8, args: Args): () => JS {
    const copy = new Expect(e.value, e.label, e.place);
    const values: Gc<JS[]> = args.toArray();
    const f = E.newNative(this.name, 0, (self, given) => this.run(copy, given));
    copy.how = how;
    copy.awaited = e.awaited;
    return () => E.callWith(f, copy, values);
  }

  private attempt(e: Expect, how: u8, args: Args, body: () => JS): JS {
    return E.attempt(body, thrown => {
      if (!(thrown instanceof Postponed)) throw thrown;
      e.count(-1);
      return thrown.defer(this.name, e.place, this.later(e, how, args));
    });
  }

  private onPromise(e: Expect, how: u8, args: Args): JS {
    const isFirst = e.awaited === undefined;
    if (isFirst) e.awaited = promiseToAwait(e.value) ?? (E.isCallable(e.value) ? promiseToAwait(E.call0(e.value, undefined)) : null);
    const promise = e.awaited as JSPromise | null;
    try {
      if (promise === null || promise.state !== State.Pending) {
        return this.attempt(e, how, args, () => (this.body(new Call(e, how, this.name, this.parameters, promise), args), resolved()));
      }
      const postponed = new Postponed();
      postponed.awaited = promise;
      return postponed.defer(this.name, e.place, this.later(e, how, args));
    } finally {
      if (isFirst) e.awaited = undefined;
    }
  }

  private startPolling(e: Expect, how: u8, args: Args): JS {
    if (NOT_POLLED.includes(" " + this.name + " ")) throw newError("expect.poll() does not support ." + this.name + "(). Use vi.waitFor() instead");
    const values: Gc<JS[]> = args.toArray();
    const holder = holderFor(e.place);
    const f = E.newNative(this.name, 0, (self, given) => this.run(self as Expect, given));
    const check = E.newNative("", 1, (self, given) => {
      const once = new Expect(given.at(0), e.label, NOWHERE);
      once.how = how & Flag.Not;
      return E.callWith(f, once, values);
    });
    const isWanted = E.newNative("", 0, () => holder === null || isRunning(holder));
    return E.callWith(E.getV(builtin("internal/test"), "poll"), undefined, [e.value, check, e.interval, e.timeout, isWanted]);
  }

  private poll(e: Expect, how: u8, args: Args): JS {
    e.count(1);
    const polling = once(Asked.Poll, undefined, undefined, () => this.startPolling(e, how, args)) as JSPromise;
    polling.handled = true;
    if (polling.state === State.Pending) waitFor(polling);
    if (polling.state === State.Rejected) throw polling.value;
    return resolved();
  }

  private modified(e: Expect, how: u8, args: Args): JS {
    const kind = how & Flag.Polls;
    if (kind === Flag.Polls) return this.attempt(e, how, args, () => this.poll(e, how, args));
    if (kind !== 0) return this.onPromise(e, how, args);
    return this.attempt(e, how, args, () => this.body(new Call(e, how, this.name, this.parameters, null), args));
  }

  private softly(e: Expect, how: u8, args: Args): JS {
    return E.attempt(
      () => this.modified(e, how, args),
      thrown => {
        const holder = holderFor(e.place);
        const s = holder?.running() ?? null;
        if (s === null) throw thrown;
        const skips = s.skips;
        continueTrace(thrown, firstSite());
        holder!.file!.report(thrown, holder!);
        s.skips = skips;
        return (how & Flag.Polls) === 0 ? undefined : resolved();
      },
    );
  }

  run(e: Expect, args: Args): JS {
    const how = e.how;
    e.hasRun = true;
    return inPass(false, () => ((how & Flag.Soft) !== 0 ? this.softly(e, how, args) : this.modified(e, how, args)));
  }
}

export function wrongThis(name: string, self: JS): never {
  const received = self === undefined ? "" : ", but received " + specificType(self);
  throw errorWithCode(realm.typeErrorProto, "ERR_INVALID_THIS", "Expected this to be instanceof " + name + received);
}

export function addMethod(on: JSObject, name: string, arity: u8, body: Own<E.Native>): void {
  on.append(E.keyOfString(name), E.newNative(name, arity, body), P.Writable | P.Enumerable);
}

export function addGetter(on: JSObject, name: string, body: Own<E.Native>): void {
  on.append(E.keyOfString(name), new E.Accessor(E.newNative(name, 0, body), undefined), P.Accessor | P.Enumerable);
}

/** `names` has the aliases too. */
export function define(names: string, arity: u8, parameters: string, body: Own<Body>): void {
  const all = names.split(" ");
  const matcher = new Matcher(all[0], parameters, body);
  for (const name of all) {
    addMethod(shapeOfClass("Expect").proto!, name, arity, (self, args) => (self instanceof Expect ? matcher.run(self, args) : wrongThis("Expect", self)));
  }
}

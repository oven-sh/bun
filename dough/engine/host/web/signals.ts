"use dough";
import { EMPTY, weak } from "dough";
import { loop } from "../../../bun/net/poller.ts";
import * as E from "../../index.ts";
import { JSObject, Loose } from "../../index.ts";
import type { JS } from "../../index.ts";
import { symCloneAs } from "../../web/clone.ts";
import { newDOMException, throwCoded } from "../../web/dom-exception.ts";
import { binding } from "../builtins.ts";
import { Alarm } from "../loop.ts";
import { expose, invalidArgument, whenCollected } from "../system.ts";
import { Abortable, defineHandler, eventTarget, Follower, newEvent } from "./events.ts";
import { Interface, misused, need, wrongThis } from "./interface.ts";
import { eachGlobal, former } from "../renewal.ts";

export class OnAbort extends Follower {
  constructor(private readonly todo: (reason: JS) => void) {
    super();
  }

  aborted(reason: JS): void {
    this.todo(reason);
  }
}

let signalShape = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(signalShape, (signalShape = it)), () => E.NO_SHAPE);

/** A signal is kept alive by those that it follows, or by its timer, only if somebody listens. */
class Link {
  readonly weakly: Weak<SignalObject> = weak<SignalObject>(1);
  strongly: SignalObject | null = null;
}

const usualReason = (): JS => newDOMException("AbortError", "The operation was aborted.");

export class SignalObject extends Abortable {
  /** Empty if nobody has asked yet for the usual one */
  private given: JS | Empty = undefined;
  private followers: Follower[] = [];
  private dependents: Link[] = [];
  private sweepsAt = 16;
  private sources: SignalObject[] = [];
  private link: Link | null = null;
  private isDependent = false;
  private heardDependents = 0;
  /** When its time is up, by `performance.now()` */
  due: number = Infinity;

  atHand(what: E.Peek): JS | Empty {
    return what === E.Peek.Aborted ? this.isAborted : EMPTY;
  }

  get reason(): JS {
    const given = this.given;
    return given !== EMPTY ? given : (this.given = usualReason());
  }

  protected noted(): void {
    this.hold(!this.isAborted && (this.followers.length > 0 || this.heardDependents > 0 || this.count("abort") > 0));
  }

  private hold(yes: boolean): void {
    const link = this.link;
    if (link === null || yes === (link.strongly !== null)) return;
    link.strongly = yes ? this : null;
    for (const source of this.sources) {
      source.heardDependents += yes ? 1 : -1;
      source.noted();
    }
  }

  newLink(): Link {
    const link = new Link();
    link.weakly[0] = this;
    return (this.link = link);
  }

  follow(follower: Follower): void {
    this.followers.push(follower);
    this.noted();
  }

  unfollow(follower: Follower): void {
    const at = this.followers.lastIndexOf(follower);
    if (at >= 0) this.followers.splice(at, 1);
    this.noted();
  }

  private addDependent(link: Link): void {
    if (this.dependents.length >= this.sweepsAt) {
      this.dependents = this.dependents.filter(d => d.weakly[0]?.isAborted === false);
      this.sweepsAt = this.dependents.length * 2 + 16;
    }
    this.dependents.push(link);
  }

  dependOn(signals: SignalObject[]): void {
    const link = this.newLink();
    this.isDependent = true;
    for (const signal of signals) {
      for (const source of signal.isDependent ? signal.sources.slice() : [signal]) {
        if (source.dependents.at(-1) === link) continue;
        this.sources.push(source);
        source.addDependent(link);
      }
    }
  }

  private tellAll(): void {
    this.hold(false);
    this.sources = [];
    for (const follower of this.followers.splice(0)) {
      E.attempt(
        () => follower.aborted(this.reason),
        thrown => E.host.report(thrown),
      );
    }
    if (this.count("abort") > 0) this.dispatch(newEvent("abort"));
  }

  abort(reason: JS): void {
    if (this.isAborted) return;
    this.isAborted = true;
    this.given = reason === undefined ? EMPTY : reason;
    const others: SignalObject[] = [];
    for (const link of this.dependents.splice(0)) {
      const other = link.weakly[0];
      if (other == null || other.isAborted) continue;
      other.isAborted = true;
      other.given = this.reason;
      others.push(other);
    }
    this.tellAll();
    for (const other of others) other.tellAll();
  }
}

export function newSignal(): SignalObject {
  signals();
  return new SignalObject(signalShape);
}

class ControllerObject extends Loose {
  readonly signal: SignalObject = new SignalObject(signalShape);
}

class Timeout extends Alarm {
  constructor(private readonly link: Link) {
    super();
  }

  ring(): void {
    if (loop.owners === null) E.asyncContext.current = undefined;
    this.link.weakly[0]?.abort(newDOMException("TimeoutError", "The operation timed out."));
  }
}

class Pending {
  readonly weakly: Weak<Timeout> = weak<Timeout>(1);
}

function silenceWith(signal: SignalObject, alarm: Timeout): void {
  const pending = new Pending();
  pending.weakly[0] = alarm;
  whenCollected(signal, () => pending.weakly[0]?.silence());
}

function timeout(given: JS): JS {
  const n = E.toNumber(given);
  const delay = Math.trunc(n);
  if (!(delay >= 0 && delay <= 9007199254740991)) E.throwType("Value " + E.toStr(n) + " is outside the range [0, 9007199254740991]");
  const signal = new SignalObject(signalShape);
  const alarm = new Timeout(signal.newLink());
  silenceWith(signal, alarm);
  signal.due = performance.now() + delay;
  const faked = binding().getProp("faked");
  const start = faked instanceof JSObject ? faked.getProp("abortTimeout") : undefined;
  if (start === undefined) alarm.set(delay);
  else E.invoke0(E.call2(start, undefined, E.newNative("", 0, () => void alarm.ring()), delay), "unref");
  return signal;
}

function any(given: JS): JS {
  if (given == null) throwCoded("ERR_INVALID_ARG_TYPE", "signals can not be converted to sequence");
  if (!E.isCallable(E.getV(given, E.symIterator))) E.throwType("Type error");
  const all: SignalObject[] = [];
  E.forEachOf(E.iterate(given), s => {
    E.checkRoom(all.push(s instanceof SignalObject ? s : invalidArgument("signals[" + all.length + "]", "an instance of AbortSignal", s)));
  });
  const signal = new SignalObject(signalShape);
  const first = all.find(s => s.isAborted);
  if (first === undefined) signal.dependOn(all);
  else signal.abort(first.reason);
  return signal;
}

function signalIn(self: JS, name: string): SignalObject {
  "use inline";
  return self instanceof SignalObject ? self : misused("AbortSignal", name);
}

let made: JSObject | null = null;
eachGlobal<JSObject | null>(it => former(made, (made = it)), () => null);

export function signals(): JSObject {
  if (made !== null) return made;
  const all = new Loose(E.rootShape(null));
  made = all;
  const signal = new Interface("AbortSignal", 0, eventTarget(), null);
  signalShape = signal.shape;
  expose(signal.c, "abort", 0, (self, args) => {
    const aborted = new SignalObject(signalShape);
    aborted.abort(args.at(0));
    return aborted;
  });
  expose(signal.c, "timeout", 1, (self, args) => (need(1, args), timeout(args.at(0))));
  expose(signal.c, "any", 1, (self, args) => any(args.at(0)));
  signal.attribute("aborted", self => signalIn(self, "aborted").isAborted, null, E.Peek.Aborted);
  signal.attribute("reason", self => signalIn(self, "reason").reason);
  defineHandler(signal.proto, "abort", "AbortSignal");
  signal.method("throwIfAborted", 0, self => {
    if (!(self instanceof SignalObject)) wrongThis("AbortSignal", "throwIfAborted");
    if (self.isAborted) throw self.reason;
    return undefined;
  });
  const controller = new Interface("AbortController", 0, null, (args, shape) => new ControllerObject(shape));
  controller.attribute("signal", self => (self instanceof ControllerObject ? self.signal : misused("AbortController", "signal")));
  controller.method("abort", 0, (self, args) =>
    !(self instanceof ControllerObject)
      ? wrongThis("AbortController", "abort")
      : void self.signal.abort(args.at(0) === undefined && !self.signal.isAborted ? usualReason() : args.at(0)),
  );
  signal.putOn(all);
  controller.putOn(all);
  E.method(controller.proto, symCloneAs, 0, () => undefined);
  return all;
}

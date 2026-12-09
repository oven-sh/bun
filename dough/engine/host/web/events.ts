"use dough";
import { fixed } from "dough";
import { currentOwner, KeepAlive, loop, Task } from "../../../bun/net/poller.ts";
import type { Owner } from "../../../bun/net/poller.ts";
import * as E from "../../index.ts";
import { Opaque } from "../../wasm/gc.ts";
import { Args, JSObject, Loose, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { symCloneAs } from "../../web/clone.ts";
import { Attribute, throwCoded } from "../../web/dom-exception.ts";
import { builtin, emitWarning } from "../builtins.ts";
import { privateName } from "../diagnostics.ts";
import { inGraph, onBehalfOf } from "../graphs.ts";
import { onNextTick } from "../loop.ts";
import { errorWithCode, expose, invalidArgument, newError } from "../system.ts";
import { Interface, misused, need, usv, wrongThis } from "./interface.ts";
import { eachGlobal, former } from "../renewal.ts";

const enum Is {
  Bubbling = 1,
  Cancelable = 2,
  Composed = 4,
  Trusted = 8,
  Stopped = 16,
  StoppedAtOnce = 32,
  Prevented = 64,
  Passive = 128,
}

let isTrusted: JS = undefined;
let kinds: Gc<Interface[]> = [];

export const enum Kind {
  Plain,
  Custom,
  Error,
  Close,
  Message,
}

export class EventObject extends Loose {
  is: u8 = 0;
  target: JS = null;
  currentTarget: JS = null;

  constructor(
    shape: E.Shape,
    public type: string,
    readonly kind: Kind,
    /** What the kind has on top */
    readonly more: Fixed<JS>,
  ) {
    super(shape.with("isTrusted", P.Enumerable | P.Accessor));
    this.slots = fixed<JS>(1, isTrusted);
  }

  isAny(what: Is): boolean {
    return (this.is & what) !== 0;
  }

  prevent(): void {
    if ((this.is & (Is.Cancelable | Is.Passive)) === Is.Cancelable) this.is |= Is.Prevented;
  }
}

const NOTHING = fixed<JS>(0, undefined);

/** As it comes from the platform */
export function newEvent(type: string, kind: Kind = Kind.Plain, more: Fixed<JS> = NOTHING): EventObject {
  events();
  const event = new EventObject(kinds[kind].shape, type, kind, more);
  event.is = Is.Trusted;
  return event;
}

/** What is done before the listeners of a signal are told */
export abstract class Follower {
  abstract aborted(reason: JS): void;
}

class Listener extends Follower {
  isRemoved = false;
  isOnce = false;
  isPassive = false;
  resists = false;
  signal: Abortable | null = null;

  constructor(
    readonly among: TargetObject,
    readonly type: string,
    public callback: JSObject,
    readonly captures: boolean,
    /** It has been set as `onabort` or the like. */
    readonly isHandler: boolean,
  ) {
    super();
  }

  aborted(reason: JS): void {
    this.among.removeListener(this);
  }

  hear(target: JS, event: EventObject): void {
    const callback = this.callback;
    if ((callback.flags & E.O.Callable) !== 0) {
      const result = E.call1(callback, target, event);
      if (result === false && this.isHandler) event.prevent();
      return watchFor(result);
    }
    if (this.isHandler || callback instanceof Opaque) return;
    const handle = callback.getProp("handleEvent");
    if (!E.isCallable(handle)) E.throwType("'handleEvent' property of event listener should be callable");
    watchFor(E.call1(handle, callback, event));
  }
}

class Failure extends Task {
  constructor(private readonly thrown: JS) {
    super();
  }

  run(): void {
    E.launch(this.thrown);
    E.host.report(this.thrown);
  }
}

/** A rejection counts as thrown. */
function watchFor(result: JS): void {
  const then = result instanceof JSObject ? result.getProp("then") : undefined;
  if (E.isCallable(then)) E.call2(then, result, undefined, E.newNative("", 1, (self, args) => void onNextTick(new Failure(args.at(0)))));
}

export class TargetObject extends Loose {
  private listeners: Listener[] = [];
  private firing = 0;
  private captures = false;
  private readonly owner: Owner | null = currentOwner();
  /** Is told the type, how many there are now, and whether that is more than before. */
  watcher: JS = undefined;
  /** What a script gets in the place of a dispatch, if it is over with this one */
  shutWith: boolean | null = null;

  count(type: string): int {
    let n = 0;
    for (const l of this.listeners) if (!l.isRemoved && l.type === type) n++;
    return n;
  }

  callbacks(type: string): JS[] {
    return this.listeners.filter(l => !l.isRemoved && l.type === type).map<JS>(l => l.callback);
  }

  /** The number of listeners has changed. */
  protected noted(): void {}

  private tell(type: string, isAdded: boolean): void {
    this.noted();
    if (this.watcher !== undefined) E.call3(this.watcher, undefined, type, this.count(type), isAdded);
  }

  find(type: string, callback: JS, captures: boolean): Listener | null {
    for (const l of this.listeners) {
      if (l.callback === callback && l.captures === captures && !l.isRemoved && !l.isHandler && l.type === type) return l;
    }
    return null;
  }

  handler(type: string): Listener | null {
    for (const l of this.listeners) if (l.isHandler && !l.isRemoved && l.type === type) return l;
    return null;
  }

  addListener(l: Listener): void {
    this.listeners.push(l);
    this.captures ||= l.captures;
    this.tell(l.type, true);
  }

  removeListener(l: Listener): void {
    if (l.isRemoved) return;
    l.isRemoved = true;
    l.signal?.unfollow(l);
    if (this.firing === 0) this.sweep();
    this.tell(l.type, false);
  }

  private sweep(): void {
    let kept = 0;
    for (let i = 0; i < this.listeners.length; i++) {
      const l = this.listeners[i];
      if (!l.isRemoved) this.listeners[kept++] = l;
    }
    this.listeners.length = Math.min(kept, this.listeners.length);
  }

  private fire(event: EventObject, target: JS, count: int, captures: boolean): void {
    for (let i = 0; i < count && i < this.listeners.length; i++) {
      const l = this.listeners[i];
      if (l.isRemoved || l.captures !== captures || l.type !== event.type || (event.isAny(Is.StoppedAtOnce) && !l.resists)) continue;
      if (l.isOnce) this.removeListener(l);
      event.is = (event.is & ~Is.Passive) | (l.isPassive ? Is.Passive : 0);
      E.attempt(
        () => (loop.owners === null ? l.hear(target, event) : onBehalfOf(this.owner, () => l.hear(target, event))),
        thrown => (E.launch(thrown), E.host.report(thrown)),
      );
    }
  }

  /** `target` is this, but for the global object. */
  dispatch(event: EventObject, target: JS = this): boolean {
    event.target = event.currentTarget = target;
    this.firing++;
    try {
      if (this.captures) this.fire(event, target, this.listeners.length, true);
      this.fire(event, target, this.listeners.length, false);
    } finally {
      if (--this.firing === 0) this.sweep();
      event.currentTarget = null;
      event.is &= ~(Is.Passive | Is.Stopped | Is.StoppedAtOnce);
    }
    return !event.isAny(Is.Prevented);
  }
}

export abstract class Abortable extends TargetObject {
  isAborted = false;
  abstract follow(follower: Follower): void;
  abstract unfollow(follower: Follower): void;
}

let ofGlobal: TargetObject | null = null;

/** The process waits for messages. A worker has a watcher that sees to that. */
class GlobalTarget extends TargetObject {
  private readonly keep = new KeepAlive();

  protected noted(): void {
    this.keep.set(this.watcher === undefined && this.count("message") > 0);
  }
}

function targetOf(v: JS): TargetObject | null {
  if (v instanceof TargetObject) return v;
  return v == null || v === realm.global ? (ofGlobal ??= inGraph(null, () => new GlobalTarget(E.rootShape(null)))) : null;
}

function callbackIn(args: Args, method: string): JSObject | null {
  const v = args.at(1);
  if (v instanceof JSObject) return v;
  return v == null ? null : throwCoded("ERR_INVALID_ARG_TYPE", "Argument 2 ('listener') to EventTarget." + method + " must be an object");
}

function captures(options: JS): boolean {
  return E.toBoolean(options instanceof JSObject ? options.getProp("capture") : options);
}

function warnOfNothing(given: JS, target: JSObject, type: string): void {
  const warning = newError("addEventListener called with " + E.toStr(given) + " listener, which has no effect.");
  warning.append("name", "AddEventListenerArgumentTypeWarning", P.All);
  warning.append("target", target, P.All);
  warning.append("type", type, P.All);
  emitWarning(warning, undefined);
}

const symResists = privateName("kResistStopPropagation");

function addEventListener(self: JS, args: Args, warns: boolean): JS {
  const target = targetOf(self) ?? wrongThis("EventTarget", "addEventListener");
  need(2, args);
  const type = E.toStr(args.at(0));
  const callback = callbackIn(args, "addEventListener");
  const options = args.at(2);
  const l = new Listener(target, type, callback ?? target, captures(options), false);
  if (options instanceof JSObject) {
    l.isOnce = E.toBoolean(options.getProp("once"));
    l.isPassive = E.toBoolean(options.getProp("passive"));
    const signal = options.getProp("signal");
    if (signal !== undefined) l.signal = signal instanceof Abortable ? signal : E.throwType("Type error");
    l.resists = E.toBoolean(options.getProp(symResists));
  }
  if (callback === null) return warns ? void warnOfNothing(args.at(1), target, type) : undefined;
  if (l.signal?.isAborted === true || target.find(type, callback, l.captures) !== null) return undefined;
  l.signal?.follow(l);
  return void target.addListener(l);
}

function removeEventListener(self: JS, args: Args): JS {
  const target = targetOf(self) ?? wrongThis("EventTarget", "removeEventListener");
  need(2, args);
  const type = E.toStr(args.at(0));
  const l = target.find(type, callbackIn(args, "removeEventListener"), captures(args.at(2)));
  return l === null ? undefined : void target.removeListener(l);
}

function dispatchEvent(self: JS, args: Args, isByHost = false): JS {
  const target = targetOf(self) ?? wrongThis("EventTarget", "dispatchEvent");
  need(1, args);
  const event = args.at(0);
  if (!(event instanceof EventObject)) {
    throwCoded("ERR_INVALID_ARG_TYPE", "Argument 1 ('event') to EventTarget.dispatchEvent must be an instance of Event");
  }
  if (event.currentTarget !== null) {
    throw errorWithCode(realm.errorProto, "ERR_EVENT_RECURSION", 'The event "' + event.type + '" is already being dispatched');
  }
  return target.shutWith !== null && !isByHost ? target.shutWith : target.dispatch(event, self ?? realm.global);
}

/** `onabort` and the like */
export function defineHandler(on: JSObject, type: string, owner: string): void {
  const name = "on" + type;
  const isGlobal = on === realm.global;
  const own = (self: JS, kind: string): TargetObject => (isGlobal ? targetOf(null)! : self instanceof TargetObject ? self : misused(owner, name, kind));
  const get = E.newNative("get " + name, 0, self => own(self, "getter").handler(type)?.callback ?? null);
  const key = E.keyOfString(name);
  const set = E.newNative("set " + name, 1, (self, args) => {
    if (isGlobal && self !== on && self != null) return void E.setOnReceiver(key, args.at(0), self);
    const target = own(self, "setter");
    const callback = args.at(0);
    const known = target.handler(type);
    if (!(callback instanceof JSObject)) return known === null ? undefined : void target.removeListener(known);
    if (known === null) target.addListener(new Listener(target, type, callback, false, true));
    else known.callback = callback;
    return undefined;
  });
  on.delete(key);
  on.append(key, isGlobal ? new E.Answered(get, set) : new Attribute(get, set), P.Enumerable | P.Configurable | P.Accessor);
}

function eventIn(self: JS, name: string, kind: string = "getter"): EventObject {
  "use inline";
  return self instanceof EventObject ? self : misused("Event", name, kind);
}

function thisEvent(self: JS, name: string): EventObject {
  "use inline";
  return self instanceof EventObject ? self : wrongThis("Event", name);
}

function initIn(args: Args, kind: Kind): JSObject | null {
  need(1, args);
  const init = args.at(1);
  if (init instanceof JSObject) return init;
  if (init == null) return null;
  if (kind === Kind.Plain) invalidArgument("options", "of type object", init);
  if (kind === Kind.Custom) throwCoded("ERR_INVALID_ARG_TYPE", 'The "options" argument must be of type object.');
  E.throwType("Type error");
}

function make(args: Args, shape: E.Shape, kind: Kind, more: Fixed<JS>, read: (init: JSObject) => void): EventObject {
  const init = initIn(args, kind);
  const event = new EventObject(shape, E.toStr(args.at(0)), kind, more);
  if (init === null) return event;
  if (E.toBoolean(init.getProp("bubbles"))) event.is |= Is.Bubbling;
  if (E.toBoolean(init.getProp("cancelable"))) event.is |= Is.Cancelable;
  if (E.toBoolean(init.getProp("composed"))) event.is |= Is.Composed;
  read(init);
  return event;
}

function init(event: EventObject, args: Args): boolean {
  need(1, args);
  const type = E.toStr(args.at(0));
  if (event.currentTarget !== null) return false;
  event.type = type;
  event.target = null;
  event.is = (event.is & Is.Composed) | (E.toBoolean(args.at(1)) ? Is.Bubbling : 0) | (E.toBoolean(args.at(2)) ? Is.Cancelable : 0);
  return true;
}

function defineEvent(): Interface {
  const c = new Interface("Event", 1, null, (args, shape) => make(args, shape, Kind.Plain, NOTHING, () => {}));
  isTrusted = new Attribute(E.newNative("get isTrusted", 0, self => eventIn(self, "isTrusted").isAny(Is.Trusted)), undefined);
  c.attribute("type", self => eventIn(self, "type").type);
  c.attribute("target", self => eventIn(self, "target").target);
  c.attribute("currentTarget", self => eventIn(self, "currentTarget").currentTarget);
  c.attribute("eventPhase", self => (eventIn(self, "eventPhase").currentTarget === null ? 0 : 2));
  c.attribute("cancelBubble", self => eventIn(self, "cancelBubble").isAny(Is.Stopped), (self, args) => {
    eventIn(self, "cancelBubble", "setter").is |= E.toBoolean(args.at(0)) ? Is.Stopped : 0;
    return undefined;
  });
  c.attribute("bubbles", self => eventIn(self, "bubbles").isAny(Is.Bubbling));
  c.attribute("cancelable", self => eventIn(self, "cancelable").isAny(Is.Cancelable));
  c.attribute("defaultPrevented", self => eventIn(self, "defaultPrevented").isAny(Is.Prevented));
  c.attribute("composed", self => eventIn(self, "composed").isAny(Is.Composed));
  c.attribute("timeStamp", self => (eventIn(self, "timeStamp"), 0));
  c.attribute("srcElement", self => eventIn(self, "srcElement").target);
  c.attribute("returnValue", self => !eventIn(self, "returnValue").isAny(Is.Prevented), (self, args) => {
    const event = eventIn(self, "returnValue", "setter");
    return E.toBoolean(args.at(0)) ? undefined : void event.prevent();
  });
  c.method("composedPath", 0, self => {
    const at = thisEvent(self, "composedPath").currentTarget;
    return E.arrayOf(at === null ? [] : [at]);
  });
  c.method("stopPropagation", 0, self => void (thisEvent(self, "stopPropagation").is |= Is.Stopped));
  c.method("stopImmediatePropagation", 0, self => void (thisEvent(self, "stopImmediatePropagation").is |= Is.Stopped | Is.StoppedAtOnce));
  c.method("preventDefault", 0, self => void thisEvent(self, "preventDefault").prevent());
  c.method("initEvent", 1, (self, args) => void init(thisEvent(self, "initEvent"), args));
  ["NONE", "CAPTURING_PHASE", "AT_TARGET", "BUBBLING_PHASE"].forEach((name, i) => {
    for (const on of [c.c, c.proto]) on.append(E.keyOfString(name), i, P.Enumerable);
  });
  return c;
}

export function listOf(...values: JS[]): Fixed<JS> {
  const all = fixed<JS>(values.length, undefined);
  values.forEach((v, i) => void (all[i] = v));
  return all;
}

function given(init: JSObject, name: Atom, into: Fixed<JS>, at: u32, convert: (v: JS) => JS): void {
  const v = init.getProp(name);
  if (v !== undefined) into[at] = convert(v);
}

function same(v: JS): JS {
  return v;
}

function text(v: JS): JS {
  return E.toStr(v);
}

function frozen(values: Own<JS[]>): JSObject {
  const all = E.arrayOf(values);
  E.freeze(all, true);
  return all;
}

function port(v: JS, name: string): JS {
  if (v instanceof JSObject && E.call1(E.getV(builtin("internal/messages"), "isPort"), undefined, v) === true) return v;
  E.throwType("MessageEvent constructor: Expected eventInitDict." + name + ' ("' + shown(v) + '") to be an instance of MessagePort.');
}

function shown(v: JS): string {
  return E.host.onOneLine(v);
}

function ports(v: JS): JS {
  const method = v instanceof JSObject ? v.getProp(E.symIterator) : undefined;
  if (!E.isCallable(method)) E.throwType("MessageEvent constructor: eventInitDict.ports (" + shown(v) + ") is not iterable.");
  const all: JS[] = [];
  E.forEachOf(E.iterFrom(v, method), each => E.checkRoom(all.push(port(each, "ports[" + all.length + "]"))));
  return frozen(all);
}

function defineKind(name: Atom, kind: Kind, fields: string, fill: Own<(args: Args, shape: E.Shape) => JSObject>): Interface {
  const c = new Interface(name, 1, kinds[Kind.Plain], fill);
  fields.split(" ").forEach((field, i) =>
    c.attribute(E.keyOfString(field) as Atom, self => {
      if (!(self instanceof EventObject) || self.kind !== kind) misused(name, field);
      return field === "ports" ? (self.more[i] ??= frozen([])) : self.more[i];
    }),
  );
  return c;
}

function ofKind(self: JS, kind: Kind, what: string, name: string): EventObject {
  return self instanceof EventObject && self.kind === kind ? self : wrongThis(what, name);
}

function defineKinds(): void {
  const custom = defineKind("CustomEvent", Kind.Custom, "detail", (args, shape) => {
    const more = listOf(null);
    return make(args, shape, Kind.Custom, more, from => given(from, "detail", more, 0, same));
  });
  custom.method("initCustomEvent", 1, (self, args) => {
    const event = ofKind(self, Kind.Custom, "CustomEvent", "initCustomEvent");
    return init(event, args) ? void (event.more[0] = args.at(3) ?? null) : undefined;
  });
  const error = defineKind("ErrorEvent", Kind.Error, "message filename lineno colno error", (args, shape) => {
    const more = listOf("", "", 0, 0, null);
    return make(args, shape, Kind.Error, more, from => {
      given(from, "colno", more, 3, v => E.toInt32(v) >>> 0);
      given(from, "error", more, 4, same);
      given(from, "filename", more, 1, usv);
      given(from, "lineno", more, 2, v => E.toInt32(v) >>> 0);
      given(from, "message", more, 0, text);
    });
  });
  const close = defineKind("CloseEvent", Kind.Close, "wasClean code reason", (args, shape) => {
    const more = listOf(false, 0, "");
    return make(args, shape, Kind.Close, more, from => {
      given(from, "code", more, 1, v => E.toInt32(v) & 65535);
      given(from, "reason", more, 2, usv);
      given(from, "wasClean", more, 0, v => E.toBoolean(v));
    });
  });
  const message = defineKind("MessageEvent", Kind.Message, "origin lastEventId source data ports", (args, shape) => {
    const more = listOf("", "", null, null, undefined);
    return make(args, shape, Kind.Message, more, from => {
      given(from, "data", more, 3, same);
      given(from, "lastEventId", more, 1, text);
      given(from, "origin", more, 0, usv);
      given(from, "ports", more, 4, ports);
      given(from, "source", more, 2, v => (v === null ? v : port(v, "source")));
    });
  });
  message.method("initMessageEvent", 1, (self, args) => {
    const event = ofKind(self, Kind.Message, "MessageEvent", "initMessageEvent");
    const all = listOf(E.toStr(args.at(4) ?? ""), E.toStr(args.at(5) ?? ""), args.at(6) ?? null, args.at(3) ?? null, undefined);
    if (args.at(7) !== undefined) all[4] = ports(args.at(7));
    if (init(event, args)) for (let i = 0; i < 5; i++) event.more[i] = all[i];
    return undefined;
  });
  kinds.push(custom, error, close, message);
}

export function newMessageEvent(type: string, data: JS, origin: string): EventObject {
  return newEvent(type, Kind.Message, listOf(origin, "", null, data, undefined));
}

let made: JSObject | null = null;
let targets: Interface | null = null;
eachGlobal<JSObject | null>(it => former(made, (made = it)), () => null);
eachGlobal<Interface | null>(it => former(targets, (targets = it)), () => null);
eachGlobal<TargetObject | null>(it => former(ofGlobal, (ofGlobal = it)), () => null);
eachGlobal<JS>(it => former(isTrusted, (isTrusted = it)), () => undefined);
eachGlobal<Gc<Interface[]>>(it => former(kinds, (kinds = it)), () => []);

export function eventTarget(): Interface {
  events();
  return targets!;
}

export function events(): JSObject {
  if (made !== null) return made;
  const all = new Loose(E.rootShape(null));
  made = all;
  kinds.push(defineEvent());
  defineKinds();
  const target = new Interface("EventTarget", 0, null, (args, shape) => new TargetObject(shape));
  target.method("addEventListener", 2, (self, args) => addEventListener(self, args, true));
  target.method("removeEventListener", 2, removeEventListener);
  target.method("dispatchEvent", 1, (self, args) => dispatchEvent(self, args));
  targets = target;
  for (const c of [...kinds, target]) c.putOn(all);
  for (const c of [kinds[Kind.Plain], target]) E.method(c.proto, symCloneAs, 0, () => undefined);
  expose(all, "addEventListener", 2, (self, args) => addEventListener(undefined, args, false));
  expose(all, "removeEventListener", 2, (self, args) => removeEventListener(undefined, args));
  expose(all, "dispatchEvent", 1, (self, args) => dispatchEvent(undefined, args));
  expose(all, "dispatchAt", 2, (self, args) => dispatchEvent(args.at(0), args.from(1), true));
  expose(all, "shut", 2, (self, args) => void ((targetOf(args.at(0)) ?? wrongThis("EventTarget", "")).shutWith = args.at(1) === true));
  expose(all, "trusted", 1, (self, args) => {
    thisEvent(args.at(0), "trusted").is |= Is.Trusted;
    return args.at(0);
  });
  expose(all, "newMessage", 3, (self, args) => newEvent(E.toStr(args.at(0)), Kind.Message, listOf("", "", null, args.at(1), args.at(2))));
  expose(all, "handlerProperty", 2, (self, args) => void defineHandler(E.toObject(args.at(0)), E.toStr(args.at(1)), E.classNameOf(E.toObject(args.at(0)))));
  expose(all, "watchListeners", 2, (self, args) => void ((targetOf(args.at(0)) ?? wrongThis("EventTarget", "")).watcher = args.at(1)));
  expose(all, "listenersOf", 2, (self, args) => {
    const of = args.at(0) == null ? null : targetOf(args.at(0));
    return of === null ? undefined : E.arrayOf(of.callbacks(E.toStr(args.at(1))));
  });
  return all;
}

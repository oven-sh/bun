import { weak } from "../memory.ts";
import { $CodedError, $CodedTypeError, $mustBe } from "./coded.ts";

const NAMES =
  " IndexSize DOMStringSize HierarchyRequest WrongDocument InvalidCharacter NoDataAllowed NoModificationAllowed NotFound NotSupported InUseAttribute InvalidState Syntax" +
  " InvalidModification Namespace InvalidAccess Validation TypeMismatch Security Network Abort URLMismatch QuotaExceeded Timeout InvalidNodeType DataClone ";
const CONSTANTS =
  "INDEX_SIZE DOMSTRING_SIZE HIERARCHY_REQUEST WRONG_DOCUMENT INVALID_CHARACTER NO_DATA_ALLOWED NO_MODIFICATION_ALLOWED NOT_FOUND NOT_SUPPORTED INUSE_ATTRIBUTE INVALID_STATE SYNTAX" +
  " INVALID_MODIFICATION NAMESPACE INVALID_ACCESS VALIDATION TYPE_MISMATCH SECURITY NETWORK ABORT URL_MISMATCH QUOTA_EXCEEDED TIMEOUT INVALID_NODE_TYPE DATA_CLONE";

export class DOMException extends Error {
  /** Those that a program makes have no stack. */
  $head(): string {
    check(!$mentions("DOMException"));
    return super.$head();
  }

  $cloned(): DOMException {
    return new DOMException(this.message, this.name);
  }

  static readonly INDEX_SIZE_ERR = 1;
  static readonly DOMSTRING_SIZE_ERR = 2;
  static readonly HIERARCHY_REQUEST_ERR = 3;
  static readonly WRONG_DOCUMENT_ERR = 4;
  static readonly INVALID_CHARACTER_ERR = 5;
  static readonly NO_DATA_ALLOWED_ERR = 6;
  static readonly NO_MODIFICATION_ALLOWED_ERR = 7;
  static readonly NOT_FOUND_ERR = 8;
  static readonly NOT_SUPPORTED_ERR = 9;
  static readonly INUSE_ATTRIBUTE_ERR = 10;
  static readonly INVALID_STATE_ERR = 11;
  static readonly SYNTAX_ERR = 12;
  static readonly INVALID_MODIFICATION_ERR = 13;
  static readonly NAMESPACE_ERR = 14;
  static readonly INVALID_ACCESS_ERR = 15;
  static readonly VALIDATION_ERR = 16;
  static readonly TYPE_MISMATCH_ERR = 17;
  static readonly SECURITY_ERR = 18;
  static readonly NETWORK_ERR = 19;
  static readonly ABORT_ERR = 20;
  static readonly URL_MISMATCH_ERR = 21;
  static readonly QUOTA_EXCEEDED_ERR = 22;
  static readonly TIMEOUT_ERR = 23;
  static readonly INVALID_NODE_TYPE_ERR = 24;
  static readonly DATA_CLONE_ERR = 25;
  readonly code: int;

  constructor(message: string = "", options?) {
    super(message, typeof options === "string" ? undefined : options);
    if ($mentions("%_ERR")) $refuse("It may be asked for the constants of its class");
    const name: string = typeof options === "string" ? options : options != null && "name" in options ? (options.name ?? "Error") : "Error";
    const at = name.endsWith("Error") ? NAMES.indexOf(" " + name.slice(0, -5) + " ") : -1, code = at < 0 ? 0 : NAMES.slice(0, at).split(" ").length;
    this.code = code === 2 || code === 6 || code === 16 ? 0 : code;
    this.$nameIt(name);
  }

  $home(): string {
    return "DOMException";
  }

  $inheritsName(): void {}

  $show(p): void {
    const all = new $Record<unknown>();
    all.$set("code", this.code);
    all.$set("name", this.name);
    all.$set("message", this.message);
    for (const [i, name] of CONSTANTS.split(" ").entries()) all.$set(name + "_ERR", i + 1);
    all.$set("toString", $verbatim("[Function: toString]"));
    p.shownAs(all, "DOMException");
  }

  get [Symbol.toStringTag](): string {
    return "DOMException";
  }
}

function flag(options, name): boolean {
  return options != null && typeof options !== "boolean" && name in options && (options[name] ? true : false);
}

export class Event {
  static readonly NONE = 0;
  static readonly CAPTURING_PHASE = 1;
  static readonly AT_TARGET = 2;
  static readonly BUBBLING_PHASE = 3;
  readonly NONE = 0;
  readonly CAPTURING_PHASE = 1;
  readonly AT_TARGET = 2;
  readonly BUBBLING_PHASE = 3;
  readonly bubbles: boolean;
  readonly cancelable: boolean;
  readonly composed: boolean;
  readonly timeStamp: number = 0;
  $target: EventTarget | null = null;
  $isUnderway = false;
  $isTrusted = false;
  $isPassive = false;
  $isStopped = false;
  cancelBubble = false;
  #isPrevented = false;

  constructor(
    readonly type: string,
    options?,
  ) {
    this.bubbles = flag(options, "bubbles");
    this.cancelable = flag(options, "cancelable");
    this.composed = flag(options, "composed");
  }

  private $hasMore(): void {}

  get [Symbol.toStringTag](): string {
    return "Event";
  }

  get target(): EventTarget | null {
    return this.$target;
  }

  get srcElement(): EventTarget | null {
    return this.$target;
  }

  get returnValue(): boolean {
    return !this.#isPrevented;
  }

  composedPath(): EventTarget[] {
    return this.$isUnderway ? [this.$target!] : [];
  }

  get currentTarget(): EventTarget | null {
    return this.$isUnderway ? this.$target : null;
  }

  get eventPhase(): int {
    return this.$isUnderway ? 2 : 0;
  }

  $stated(): unknown[] {
    const { type, target, currentTarget, eventPhase, cancelBubble, bubbles, cancelable, defaultPrevented, composed, timeStamp, returnValue } = this;
    return [this.isTrusted, ...(this instanceof CustomEvent ? [this.detail] : []), type, target, currentTarget, eventPhase, cancelBubble, bubbles, cancelable, defaultPrevented, composed, timeStamp, target, returnValue, 0, 1, 2, 3];
  }

  get isTrusted(): boolean {
    return this.$isTrusted;
  }

  get defaultPrevented(): boolean {
    return this.#isPrevented;
  }

  preventDefault(): void {
    this.#isPrevented ||= this.cancelable && !this.$isPassive;
  }

  stopPropagation(): void {
    this.cancelBubble = true;
  }

  stopImmediatePropagation(): void {
    this.$isStopped = true;
  }
}

export class CustomEvent extends Event {
  readonly detail: unknown;

  constructor(type: string, options?) {
    super(type, options);
    this.detail = (options !== undefined && "detail" in options ? options.detail : undefined) ?? null;
  }

  get [Symbol.toStringTag](): string {
    return "CustomEvent";
  }
}

function given(options, name, otherwise) {
  return (options != null && name in options ? options[name] : undefined) ?? otherwise;
}

export class MessageEvent extends Event {
  readonly data: unknown;
  readonly origin: string;
  readonly lastEventId: string;
  readonly source: unknown;
  readonly ports: Gc<unknown[]> = [];

  constructor(type: string, options?) {
    super(type, options);
    this.data = given(options, "data", null);
    this.origin = given(options, "origin", "");
    this.lastEventId = given(options, "lastEventId", "");
    this.source = given(options, "source", null);
    if (options != null && "ports" in options && options.ports != null) this.ports.push(...options.ports);
  }

  get [Symbol.toStringTag](): string {
    return "MessageEvent";
  }
}

export class ErrorEvent extends Event {
  readonly message: string;
  readonly filename: string;
  readonly lineno: number;
  readonly colno: number;
  readonly error: unknown;

  constructor(type: string, options?) {
    super(type, options);
    this.message = given(options, "message", "");
    this.filename = given(options, "filename", "");
    this.lineno = given(options, "lineno", 0);
    this.colno = given(options, "colno", 0);
    this.error = given(options, "error", null);
  }

  get [Symbol.toStringTag](): string {
    return "ErrorEvent";
  }
}

export class CloseEvent extends Event {
  readonly wasClean: boolean;
  readonly code: number;
  readonly reason: string;

  constructor(type: string, options?) {
    super(type, options);
    this.wasClean = flag(options, "wasClean");
    this.code = given(options, "code", 0);
    this.reason = given(options, "reason", "");
  }

  get [Symbol.toStringTag](): string {
    return "CloseEvent";
  }
}

export type EventInit = $Placed<{ bubbles?: boolean; cancelable?: boolean; composed?: boolean }>;
export type AddEventListenerOptions = $Placed<{ capture?: boolean; once?: boolean; passive?: boolean; signal?: AbortSignal }>;
export type EventListener = (event: Event) => void;
export type EventListenerOrEventListenerObject = unknown;

type Run = (self: EventTarget, event: Event) => void;

class Listener {
  isRemoved = false;
  constructor(
    readonly type: string,
    readonly given: unknown,
    readonly captures: boolean,
    readonly isOnce: boolean,
    readonly isPassive: boolean,
    readonly run: Run,
  ) {}
}

function runnerOf<F>(given: F): Run {
  return $asMade(given, (it): Run => {
    if ($isUntyped() && $kindOf(it) === $Kind.Record) return (self, event) => void (check(typeof it.handleEvent === "function"), $call1(it.handleEvent, it, event));
    if ($kindOf(it) !== $Kind.Function && !$hasMember(it, "handleEvent")) return check(false), () => {};
    if ($kindOf(it) !== $Kind.Function) return (self, event) => void it.handleEvent(event);
    return $asMade(it, (held): Run => {
      const f = typeof held === "function" ? held : held.f;
      return (self, event) => void $calledWith(f, event, (i: int): unknown => (i === 0 ? event : undefined), 1, self);
    });
  });
}

/** What is behind `onabort` and the like */
export class $Handler {
  given: unknown = null;
  private place: Listener | undefined = undefined;

  constructor(private readonly type: string) {}

  set(target: EventTarget, f: Own<unknown>): void {
    const isOn = $typeof(f) === "function";
    check(isOn || f == null);
    this.given = isOn ? f : null;
    if (!isOn) target.$drop(this.place), (this.place = undefined);
    else if (this.place === undefined) target.$add((this.place = new Listener(this.type, undefined, false, false, false, (self, event) => this.call(self, event))), undefined);
  }

  private call<A>(self: EventTarget, ...args: A): void {
    $calledLoosely(this.given, args, self);
  }
}

export class EventTarget {
  #listeners: Listener[] = [];
  $mostListeners: number | undefined = undefined;

  private $hasMore(): void {}

  get [Symbol.toStringTag](): string {
    return "EventTarget";
  }

  #find(type: string, given: unknown, captures: boolean): Listener | undefined {
    return this.#listeners.find(it => it.type === type && it.captures === captures && $sameOfAny(it.given, given));
  }

  $heardBy(type: string): unknown[] {
    return this.#listeners.filter(it => it.type === type).map((it): unknown => it.given);
  }

  $drop(it: Listener | undefined): void {
    if (it === undefined) return;
    it.isRemoved = true;
    this.#listeners.splice(this.#listeners.indexOf(it), 1);
  }

  $add(it: Listener, signal: AbortSignal | undefined): void {
    if (signal?.aborted === true || this.#find(it.type, it.given, it.captures) !== undefined) return;
    this.#listeners.push(it);
    signal?.$first.push(() => this.$drop(it.isRemoved ? undefined : it));
  }

  addEventListener<F>(type: string, f: Own<F>, options?): void {
    const signal = options != null && typeof options !== "boolean" && "signal" in options ? options.signal : undefined;
    this.$add(new Listener(type, f, options === true || flag(options, "capture"), flag(options, "once"), flag(options, "passive"), runnerOf(f)), signal);
  }

  removeEventListener(type: string, f: Own<unknown>, options?): void {
    this.$drop(this.#find(type, f, options === true || flag(options, "capture")));
  }

  /** It traps if a listener throws, which JavaScript reports and survives for a while. */
  #tell(event: Event, captures: boolean): void {
    for (const it of this.#listeners.filter(each => each.type === event.type && each.captures === captures)) {
      if (event.$isStopped) return;
      if (it.isRemoved) continue;
      if (it.isOnce) this.$drop(it);
      event.$isPassive = it.isPassive;
      try {
        it.run(this, event);
      } catch (e) {
        if ($mentions("process.on")) reportError(e);
        else check(false);
      }
      event.$isPassive = false;
    }
  }

  $stated(): unknown[] {
    return [];
  }

  $dispatch(event: Event, isTrusted: boolean): boolean {
    if (event.$isUnderway) throw new $CodedError("ERR_EVENT_RECURSION", 'The event "' + event.type + '" is already being dispatched');
    event.$target = this;
    event.$isTrusted = isTrusted;
    event.$isUnderway = true;
    this.#tell(event, true);
    this.#tell(event, false);
    event.$isUnderway = event.$isStopped = event.cancelBubble = false;
    return !event.defaultPrevented;
  }

  dispatchEvent(event: Event): boolean {
    return this.$dispatch(event, false);
  }
}

class Made {}

/** What `any` has made stays for as long as somebody listens to it. */
class Follower {
  private readonly cell: Weak<AbortSignal> = weak<AbortSignal>(1);

  constructor(public held: AbortSignal | null) {
    this.cell[0] = held;
  }

  get signal(): AbortSignal | null {
    return this.cell[0];
  }

  /** Whether it can still be of use */
  review(): boolean {
    const { signal } = this;
    if (signal === null || signal.aborted) return false;
    if (!signal.$isHeeded) this.held = null;
    return true;
  }
}

export class AbortSignal extends EventTarget {
  #isAborted = false;
  #reason: unknown = undefined;
  readonly #handler = new $Handler("abort");
  /** Of what `any` has made */
  #sources: AbortSignal[] | null = null;
  readonly #followers: Follower[] = [];
  #tooMany = 32;
  readonly #first: (() => void)[] = [];
  #tie: Follower | null = null;

  constructor(proof: Made) {
    super();
  }

  static abort(reason?: unknown): AbortSignal {
    const signal = new AbortSignal(new Made());
    signal.$abort(reason);
    return signal;
  }

  static timeout(ms: number): AbortSignal {
    const signal = new AbortSignal(new Made());
    if (!(ms > -1 && ms < 2 ** 53)) throw new TypeError("Value " + ms + " is outside the range [0, 9007199254740991]");
    if (ms > 2147483647) return signal;
    $unheldFor(Math.trunc(ms), () => signal.$abort(new DOMException("The operation timed out.", "TimeoutError")));
    return signal;
  }

  static any(signals): AbortSignal {
    const all: AbortSignal[] = [];
    if (signals == null) throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", "signals can not be converted to sequence");
    for (const it of signals) {
      if (it instanceof AbortSignal) all.push(it);
      else $mustBe("signals[" + all.length + "]", "an instance of AbortSignal", it);
    }
    const over = all.find(it => it.aborted);
    if (over !== undefined) return AbortSignal.abort(over.reason);
    const signal = new AbortSignal(new Made()), sources = [...new Set(all.flatMap(it => it.#sources?.slice() ?? [it]))];
    const tie = (signal.#tie = new Follower(signal));
    for (const source of sources) source.#lead(tie);
    signal.#sources = sources;
    return signal;
  }

  #lead(follower: Follower): void {
    if (this.#followers.push(follower) < this.#tooMany) return;
    for (const it of this.#followers.splice(0)) if (it.review()) this.#followers.push(it);
    this.#tooMany = this.#followers.length * 2 + 32;
  }

  get $isHeeded(): boolean {
    return this.#first.length > 0 || this.$heardBy("abort").length > 0;
  }

  get $first(): View<(() => void)[]> {
    if (this.#tie !== null) this.#tie.held = this;
    return this.#first;
  }

  $add(it: Listener, signal: AbortSignal | undefined): void {
    if (this.#tie !== null) this.#tie.held = this;
    super.$add(it, signal);
  }

  get [Symbol.toStringTag](): string {
    return "AbortSignal";
  }

  $stated(): unknown[] {
    return [this.aborted, this.reason, this.onabort];
  }

  get aborted(): boolean {
    return this.#isAborted;
  }

  get reason(): unknown {
    return this.#reason;
  }

  get onabort(): unknown {
    return this.#handler.given;
  }

  set onabort(f: Own<unknown>) {
    this.#handler.set(this, f);
  }

  throwIfAborted(): void {
    if (this.#isAborted) throw this.#reason;
  }

  #announce(): void {
    for (const step of this.#first.splice(0)) step();
    this.$dispatch(new Event("abort"), true);
  }

  $abort(given: unknown): void {
    if (this.#isAborted) return;
    const reason = given === undefined ? new DOMException("The operation was aborted.", "AbortError") : given, all = [this, ...this.#followers.splice(0).map(it => it.signal).filter(it => it !== null && !it.#isAborted).map(it => it!)];
    for (const it of all) (it.#isAborted = true), (it.#reason = reason);
    for (const it of all) it.#announce();
  }
}

export class AbortController {
  readonly signal = new AbortSignal(new Made());

  $stated(): unknown[] {
    return [this.signal];
  }

  abort(reason?: unknown): void {
    this.signal.$abort(reason);
  }
}

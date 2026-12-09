// Both ends are in this thread. plain/messages.ts is for programs without types, and for those that have workers.
import { $Handler, CustomEvent, DOMException, Event, EventTarget, MessageEvent } from "./abort.ts";
import { $asTask } from "./timers.ts";

class Message {
  constructor(readonly data: unknown) {}
}

class Heard {
  constructor(
    readonly type: string,
    readonly raw: unknown,
    readonly run: (event: Event) => void,
  ) {}
}

function called<A>(f, self, ...args: A): void {
  $calledLoosely(f, args, self);
}

function detailOf(event: Event): unknown {
  return event instanceof MessageEvent ? event.data : event instanceof CustomEvent ? event.detail : event;
}

export class MessagePort extends EventTarget {
  #isStarted = false;
  #isDue = false;
  #isOpen = true;
  #isHeld = false;
  /** Null stands for the end. */
  readonly #queue: (Message | null)[] = [];
  readonly #onmessage = new $Handler("message");
  readonly #onmessageerror = new $Handler("messageerror");
  #heard: $Shared<Heard[]> = [];
  #most: number = 10;
  $other: MessagePort | null = null;

  #deliver(): void {
    if (this.#isDue || this.#queue.length === 0 || (!this.#isStarted && this.#queue.at(-1) !== null)) return;
    this.#isDue = true;
    $asTask(() => {
      this.#isDue = false;
      const message = this.#isStarted ? this.#queue.shift() : this.#queue.splice(0).pop();
      if (message === null) this.#end();
      else if (message !== undefined) this.dispatchEvent(new MessageEvent("message", { data: message.data }));
      this.#deliver();
    });
  }

  #end(): void {
    this.#isOpen = this.#isHeld = false;
    this.dispatchEvent(new Event("close"));
  }

  $receive(message: Message | null): void {
    this.#queue.push(message);
    this.#deliver();
  }

  $take(): Message | undefined {
    return this.#queue.at(0) == null ? undefined : this.#queue.shift()!;
  }

  postMessage<T>(data: T, transfer?): void {
    if (transfer !== undefined) $leaveClosed("This is there for programs without types");
    const copy = new Message(structuredClone(data));
    this.$other?.$receive(copy);
  }

  start(): void {
    this.#isStarted = true;
    this.ref();
    this.#deliver();
  }

  close(done?): void {
    if (typeof done === "function") this.addEventListener("close", done, { once: true });
    if (!this.#isOpen) return;
    const other = this.$other;
    this.unref();
    this.#isOpen = false;
    this.$other = null;
    this.#queue.length = 0;
    queueMicrotask(() => this.#end());
    if (other !== null) (other.$other = null), other.$receive(null);
  }

  ref(): void {
    this.#isHeld = this.#isOpen;
  }

  unref(): void {
    this.#isHeld = false;
  }

  hasRef(): boolean {
    return this.#isHeld;
  }

  get onmessage(): unknown {
    return this.#onmessage.given;
  }

  set onmessage(f: Own<unknown>) {
    this.#onmessage.set(this, f);
    this.start();
  }

  get onmessageerror(): unknown {
    return this.#onmessageerror.given;
  }

  set onmessageerror(f: Own<unknown>) {
    this.#onmessageerror.set(this, f);
  }

  #add<F extends Copy>(type: string, f: F, isOnce: boolean): this {
    check($mentions("node:worker_threads"));
    if (this.#heard.some(it => it.type === type && $sameOfAny(it.raw, f))) return this;
    const made = new Heard(type, f, event => void (isOnce && this.off(type, f), called(f, this, detailOf(event))));
    this.#heard.push(made);
    this.addEventListener(type, made.run);
    if (type === "message") this.start();
    return this;
  }

  #drop(isMeant: (it: Heard) => boolean): this {
    const hadSome = this.listenerCount("message") > 0;
    for (const it of this.#heard.filter(isMeant)) this.removeEventListener(it.type, it.run);
    this.#heard = this.#heard.filter(it => !isMeant(it));
    if (hadSome && this.listenerCount("message") === 0) this.unref();
    return this;
  }

  on<F extends Copy>(type: string, f: F): this {
    return this.#add(type, f, false);
  }

  addListener<F extends Copy>(type: string, f: F): this {
    return this.#add(type, f, false);
  }

  once<F extends Copy>(type: string, f: F): this {
    return this.#add(type, f, true);
  }

  off(type: string, f: Own<unknown>): this {
    return this.#drop(it => it.type === type && $sameOfAny(it.raw, f));
  }

  removeListener(type: string, f: Own<unknown>): this {
    return this.off(type, f);
  }

  removeAllListeners(type?: string): this {
    return this.#drop(it => type === undefined || it.type === type);
  }

  emit(type: string, value?: Own<unknown>): this {
    this.dispatchEvent(type === "message" || type === "messageerror" ? new MessageEvent(type, { data: value }) : new CustomEvent(type, { detail: value }));
    return this;
  }

  listenerCount(type: string): number {
    return this.#heard.filter(it => it.type === type).length;
  }

  eventNames(): $Shared<string[]> {
    return [...new Set<string>(this.#heard.map(it => it.type))];
  }

  getMaxListeners(): number {
    return this.#most;
  }

  setMaxListeners(count: number): this {
    this.#most = count;
    return this;
  }

  get [Symbol.toStringTag](): string {
    return "MessagePort";
  }
}

export class MessageChannel {
  readonly #a = new MessagePort();
  readonly #b = new MessagePort();

  constructor() {
    this.#a.$other = this.#b;
    this.#b.$other = this.#a;
  }

  private $hasMore(): void {}

  get port1(): MessagePort {
    return this.#a;
  }

  get port2(): MessagePort {
    return this.#b;
  }

  get [Symbol.toStringTag](): string {
    return "MessageChannel";
  }
}

export function receiveMessageOnPort(port: MessagePort): $Shared<{ message: unknown }> | undefined {
  const found = port.$take();
  return found === undefined ? undefined : { message: found.data };
}

const open = new Set<BroadcastChannel>();

export class BroadcastChannel extends EventTarget {
  readonly #name: string;
  readonly #onmessage = new $Handler("message");
  readonly #onmessageerror = new $Handler("messageerror");

  constructor(name: string) {
    super();
    this.#name = name;
    open.add(this);
  }

  get name(): string {
    return this.#name;
  }

  postMessage<T>(data: T): void {
    if (!open.has(this)) throw new DOMException("This BroadcastChannel is closed", "InvalidStateError");
    structuredClone(data);
    for (const it of open) if (it !== this && it.#name === this.#name) it.#receive(new Message(structuredClone(data)));
  }

  #receive({ data }: Message): void {
    $asTask(() => void (open.has(this) && this.dispatchEvent(new MessageEvent("message", { data }))));
  }

  close(): void {
    open.delete(this);
  }

  ref(): this {
    return this;
  }

  unref(): this {
    return this;
  }

  get onmessage(): unknown {
    return this.#onmessage.given;
  }

  set onmessage(f: Own<unknown>) {
    this.#onmessage.set(this, f);
  }

  get onmessageerror(): unknown {
    return this.#onmessageerror.given;
  }

  set onmessageerror(f: Own<unknown>) {
    this.#onmessageerror.set(this, f);
  }

  get [Symbol.toStringTag](): string {
    return "BroadcastChannel";
  }
}

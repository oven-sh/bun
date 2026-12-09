"use dough";
import { EMPTY } from "dough";
import { Interest, Rewriter } from "../../../bun/html/rewriter.ts";
import { Selector } from "../../../bun/html/selectors.ts";
import { Handler, Unit, Verdict } from "../../../bun/html/units.ts";
import { isLeftOver, soon, Task } from "../../../bun/net/poller.ts";
import { Queue } from "../../../bun/net/queue.ts";
import * as E from "../../index.ts";
import { Args, JSObject, JSPromise, Loose, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { enter, leave, settle } from "../loop.ts";
import { endLocked, lockNatively } from "../streams/bodies.ts";
import { pump } from "../streams/pump.ts";
import { Fact, ReadableObject, State, Supply } from "../streams/readable.ts";
import { errorWithCode, whenCollected } from "../system.ts";
import { As, BlobObject } from "./blob.ts";
import { bodyFrom, Failed, Streamed, USED } from "./body.ts";
import { Lent, rewriterError } from "./html-units.ts";
import { Consumer, Feed, Incoming, Producer } from "./incoming.ts";
import { ResponseObject } from "./response.ts";
import { abortError, Native, newError, option, quietly, refuse, resolved, withBytes } from "./shared.ts";
import { Sink } from "./sink.ts";

const HIGH_WATER = 16384;
const DEEPEST = 32;

class Callback extends Handler {
  constructor(
    private readonly pipe: Pipe,
    private readonly f: JS,
    private readonly self: JS,
  ) {
    super();
  }

  run(unit: Unit): Verdict {
    return this.pipe.run(this.f, this.self, unit);
  }
}

const enum Demand {
  More,
  /** There is enough, but nobody to wait for. */
  Unobserved,
  None,
}

const enum Then {
  GoOn,
  Finish,
  Stop,
}

class Outlet extends Producer {
  private reader: E.JSWeakRef | null = null;

  constructor(private readonly pipe: Pipe) {
    super();
  }

  pauseBody(): void {}

  resumeBody(): void {
    this.pipe.resume();
  }

  drained(): void {
    this.pipe.resume();
  }

  needsNoMore(): boolean {
    return this.pipe.hasAll;
  }

  cancelBody(): void {
    this.pipe.cancel();
  }

  wantedBody(reader: JSObject | null): void {
    if (reader !== null) this.reader = new E.JSWeakRef(E.NO_SHAPE, reader);
  }

  get hasReader(): boolean {
    const feed = this.reader?.deref();
    return feed instanceof Feed && feed.stream?.isLocked === true;
  }
}

class Relay extends Consumer {
  constructor(private readonly pipe: Pipe) {
    super();
  }

  take(bytes: Uint8Array): boolean {
    return this.pipe.write(bytes);
  }

  gotAll(): void {
    this.pipe.inputEnded(false, undefined);
  }

  gotError(reason: JS): void {
    this.pipe.inputEnded(true, reason);
  }
}

class Turn extends Task {
  constructor(private readonly pipe: Pipe) {
    super();
  }

  run(): void {
    this.pipe.tookTurn();
  }
}

/** One transformation */
class Pipe extends Sink {
  private readonly outlet: Outlet = new Outlet(this);
  readonly output: Incoming = new Incoming(this.outlet, 0);
  rewriter: Rewriter | null = null;
  private readonly held = new Queue();
  private relayed: Incoming | null = null;
  private then: Then = Then.GoOn;
  private isBusy = false;
  private isTurnDue = false;
  /** Until that turn */
  private isPutOff = false;
  /** The stream of a file, which is read without it */
  private file: ReadableObject | null = null;
  private isReading = false;
  hasAll = false;
  private isPumped = false;
  private suspended: Lent | null = null;
  private awaited: JSPromise | null = null;
  private flushed: JSPromise | null = null;
  failure: JS = undefined;

  /** `wanted`: what has to be returned at once, or empty */
  constructor(private readonly wanted: string) {
    super("HTMLRewriterSink", 8);
    this.output.mark = HIGH_WATER + 1;
    this.output.mayFailAtOnce = true;
  }

  // ── handlers ──

  private stopWith(failure: JS): Verdict {
    this.failure = failure;
    return Verdict.Stop;
  }

  private judge(result: JS): Verdict {
    if (result instanceof E.ErrorObject) return this.stopWith(result);
    if (!(result instanceof JSPromise)) return Verdict.GoOn;
    if (result.state === E.State.Pending) settle(false);
    if (result.state === E.State.Fulfilled) return Verdict.GoOn;
    if (result.state === E.State.Rejected) return (result.handled = true), this.stopWith(result.value);
    if (this.wanted === "") return (this.awaited = result), Verdict.Wait;
    const why = "a content handler returned a Promise that did not resolve within a microtask. Pass a Response instead and await its body";
    return this.stopWith(realm.newError(realm.typeErrorProto, "HTMLRewriter.transform() cannot synchronously return " + this.wanted + " because " + why));
  }

  run(f: JS, self: JS, unit: Unit): Verdict {
    if (this.wanted === "" && isLeftOver()) return Verdict.Stop;
    const lent = new Lent(unit, given => new Callback(this, given, undefined));
    enter();
    const verdict = E.attempt<Verdict>(
      () => this.judge(E.call1(f, self, lent)),
      thrown => this.stopWith(thrown),
    );
    leave();
    if (verdict === Verdict.Wait) this.suspended = lent;
    else lent.unit = null;
    return verdict;
  }

  private takeBack(): void {
    const lent = this.suspended;
    if (lent !== null) lent.unit = null;
    this.suspended = null;
  }

  private suspend(promise: JSPromise): void {
    const lent = this.suspended;
    this.awaited = null;
    promise.whenSettled(
      () => E.asReaction(() => this.goOn()),
      reason => this.endWait(reason),
    );
    whenCollected(promise, () => {
      if (this.suspended === lent) this.endWait(newError("HTMLRewriter content handler returned a Promise that will never settle"));
    });
  }

  private endWait(reason: JS): void {
    this.takeBack();
    this.rewriter = null;
    this.breakDown(reason);
  }

  private goOn(): void {
    this.takeBack();
    if (this.then === Then.Stop) this.rewriter = null;
    if (this.then === Then.Stop || !this.drive(this.then, rewriter => rewriter.proceed())) return;
    if (this.then === Then.Finish) this.finish();
    else this.advance(false);
  }

  // ── the rewriter ──

  private get isOver(): boolean {
    return this.rewriter === null || this.then === Then.Stop;
  }

  /** Whether it has come to the end of what it has been given */
  private drive(then: Then, act: (rewriter: Rewriter) => Verdict): boolean {
    const rewriter = this.rewriter;
    if (rewriter === null) return false;
    this.isBusy = true;
    this.then = then;
    const verdict = E.attempt<Verdict>(() => act(rewriter), thrown => this.stopWith(thrown)), awaited = this.awaited;
    if (!rewriter.hasGap) this.output.add(rewriter.out.waiting());
    rewriter.out.clear();
    this.isBusy = verdict === Verdict.Wait;
    if (rewriter.hasGap) this.breakDown(newError("The memory limit has been exceeded."));
    else if (awaited !== null) E.attempt<void>(() => this.suspend(awaited), thrown => this.endWait(thrown));
    else if (verdict === Verdict.Stop) this.giveUp();
    if (this.then === Then.Stop && !this.isBusy) this.rewriter = null;
    return verdict === Verdict.GoOn && this.rewriter !== null;
  }

  private giveUp(): void {
    if (this.wanted !== "") return void (this.then = Then.Stop);
    const failure = this.failure;
    this.failure = undefined;
    this.breakDown(failure ?? newError("The rewriter has been stopped."));
  }

  private feed(bytes: Uint8Array): boolean {
    return !this.isBusy && this.drive(Then.GoOn, rewriter => rewriter.write(bytes));
  }

  private feedHeld(): boolean {
    return this.held.length === 0 || (!this.isBusy && this.feed(this.held.take()));
  }

  private endRewriting(): void {
    if (!this.isBusy && this.drive(Then.Finish, rewriter => rewriter.end())) this.finish();
  }

  private finish(): void {
    this.rewriter = null;
    this.releaseFlush(0);
    this.output.end();
  }

  private releaseFlush(value: JS): void {
    this.flushed?.fulfill(value);
    this.flushed = null;
  }

  private stop(reason: JS): void {
    const { relayed, source } = this;
    this.then = Then.Stop;
    if (!this.isBusy) this.rewriter = null;
    this.held.clear();
    this.relayed = null;
    relayed?.cancel();
    this.file?.supply?.cancel();
    this.letGoOfFile(EMPTY);
    if (source !== null) this.tellClosed(reason), this.detach();
    this.release(false);
    this.releaseFlush(false);
  }

  private breakDown(reason: JS): void {
    this.stop(reason);
    this.output.fail(reason);
  }

  cancel(): void {
    this.stop(abortError());
  }

  // ── the pace ──

  private get demand(): Demand {
    const { output } = this;
    return output.hasRoom ? Demand.More : output.isTaken || this.outlet.hasReader ? Demand.None : Demand.Unobserved;
  }

  private get isBlocked(): boolean {
    return this.isBusy || this.isPutOff || this.demand === Demand.None;
  }

  private mayGoOn(hasYielded: boolean): boolean {
    const { demand } = this;
    if (demand !== Demand.Unobserved || hasYielded) return demand !== Demand.None;
    this.isPutOff = true;
    this.askForTurn();
    return false;
  }

  private askForTurn(): void {
    if (!this.isTurnDue) soon(new Turn(this));
    this.isTurnDue = true;
  }

  /** There is something to do, and who reads has no reason to ask for more. */
  private get isStalled(): boolean {
    const { output } = this;
    if (this.held.length === 0 && !this.hasAll && this.flushed === null) return false;
    return output.isCollected || (output.buffered === 0 && (output.isTaken || this.outlet.hasReader));
  }

  tookTurn(): void {
    const { isPutOff } = this;
    this.isTurnDue = this.isPutOff = false;
    if (!this.isOver && !this.isBlocked && (isPutOff || this.isStalled)) this.advance(true);
  }

  resume(): void {
    if (!this.isOver && !this.isBusy && this.demand !== Demand.None) this.advance(false);
  }

  private advance(hasYielded: boolean): void {
    if (!this.feedHeld()) return;
    if (this.hasAll) return this.feedHeld() ? this.endRewriting() : undefined;
    if (!this.mayGoOn(hasYielded)) return;
    this.isPutOff = false;
    if (this.held.length > 0 && this.isStalled) this.askForTurn();
    this.relayed?.proceed();
    this.readFile();
    this.tellReady();
    this.releaseFlush(0);
  }

  // ── input ──

  start(mark: int): void {}

  write(bytes: Uint8Array): boolean {
    if (this.isOver) return true;
    const isBlocked = this.isBlocked;
    if (!isBlocked && this.held.length === 0) return this.hasRoomAfter(this.feed(bytes.slice()));
    this.held.add(bytes);
    if (this.held.hasGap) this.breakDown(newError("The memory limit has been exceeded."));
    return isBlocked ? this.isOver : this.hasRoomAfter(this.feedHeld());
  }

  private hasRoomAfter(isDone: boolean): boolean {
    if (this.isOver || !isDone || !this.mayGoOn(false)) return this.isOver;
    if (this.isStalled) this.askForTurn();
    return true;
  }

  flush(waits: boolean): JS {
    return this.flushed ?? (waits && !this.isOver && this.isBlocked ? (this.flushed = E.newPromise()) : resolved(0));
  }

  end(): JS {
    if (!this.isPumped) this.inputEnded(false, undefined);
    return 0;
  }

  fail(reason: JS): void {
    if (!this.isPumped) this.inputEnded(true, reason);
  }

  inputEnded(hasFailed: boolean, reason: JS): void {
    this.relayed = null;
    this.isPumped = false;
    this.detach();
    if (this.isOver) return;
    if (hasFailed) return this.breakDown(reason);
    this.hasAll = true;
    if (!this.isBusy && this.held.length === 0) this.endRewriting();
  }

  takeAll(bytes: Uint8Array): void {
    this.hasAll = true;
    if (this.feed(bytes)) this.endRewriting();
  }

  takeFrom(stream: ReadableObject): void {
    const { origin } = stream;
    if (origin instanceof Feed) return lockNatively(stream), this.relay(origin.incoming, stream);
    if (origin instanceof BlobObject && origin.file !== null) return lockNatively((this.file = stream)), this.readFile();
    const pumping = E.attempt<JS>(
      () => pump(stream, this),
      thrown => void this.inputEnded(true, thrown),
    );
    if (!(pumping instanceof JSPromise) || pumping.state === E.State.Fulfilled) return this.inputEnded(false, undefined);
    pumping.handled = true;
    if (pumping.state === E.State.Rejected) return this.inputEnded(true, pumping.value);
    this.isPumped = true;
    pumping.whenSettled(
      () => this.inputEnded(false, undefined),
      reason => this.inputEnded(true, reason),
    );
  }

  private letGoOfFile(failure: JS | Empty): void {
    const { file } = this;
    this.file = null;
    if (file !== null) quietly(() => endLocked(file, failure));
  }

  private fileFailed(reason: JS): void {
    this.letGoOfFile(reason);
    this.inputEnded(true, reason);
  }

  /** Whether to go on reading */
  private gotFromFile(chunk: JS, supply: Supply): boolean {
    const isLast = chunk === null || supply.isOver(), hasRoom = chunk == null ? true : withBytes<boolean>(chunk, bytes => this.write(bytes));
    if (!isLast || this.file === null) return hasRoom;
    this.letGoOfFile(EMPTY);
    this.inputEnded(false, undefined);
    return false;
  }

  private readOn(supply: Supply): void {
    for (let goesOn: boolean = true; goesOn && this.file !== null; ) {
      const chunk = supply.next();
      if (chunk instanceof JSPromise) {
        return chunk.whenSettled(
          value => ((this.isReading = false), this.gotFromFile(value, supply) ? this.readFile() : undefined),
          reason => this.fileFailed(reason),
        );
      }
      goesOn = this.gotFromFile(chunk, supply);
    }
    this.isReading = false;
  }

  private readFile(): void {
    const supply = this.file?.supply ?? null;
    if (supply === null || this.isReading) return;
    this.isReading = true;
    E.attempt<void>(
      () => this.readOn(supply),
      thrown => this.fileFailed(thrown),
    );
  }

  private relay(from: Incoming, stream: ReadableObject): void {
    this.relayed = from;
    from.pipe(new Relay(this), stream);
  }
}

/** What has been asked for with `on` or `onDocument` */
class Wish {
  private readonly callbacks = new Map<string, JS>();

  constructor(
    readonly selector: Selector | null,
    private readonly self: JSObject,
    names: Atom[],
  ) {
    for (const name of names) {
      const f = option(self, name);
      if (f !== undefined) this.callbacks.set(name, E.isCallable(f) ? f : refuse(name + " must be a function"));
    }
  }

  for(pipe: Pipe): Interest {
    const interest = new Interest(this.selector);
    const handler = (name: string): Handler | null => (this.callbacks.has(name) ? new Callback(pipe, this.callbacks.get(name), this.self) : null);
    [interest.element, interest.comments, interest.text] = [handler("element"), handler("comments"), handler("text")];
    [interest.doctype, interest.end] = [handler("doctype"), handler("end")];
    return interest;
  }
}

function nesting(selector: string): int {
  let depth = 0, deepest = 0, quote = "";
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i];
    if (c === "\\" && quote !== "*/") i++;
    else if (quote !== "") quote = selector.startsWith(quote, i) ? "" : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (selector.startsWith("/*", i)) (quote = "*/"), i++;
    else if (c === "(") deepest = Math.max(deepest, ++depth);
    else if (c === ")") depth = Math.max(depth - 1, 0);
  }
  return deepest;
}

class RewriterObject extends Loose {
  private readonly wishes: Wish[] = [];

  on(args: Args): JS {
    const text = E.toStr(args.at(0) ?? refuse("Expected string")), handlers = args.at(1);
    const selector = nesting(text) > DEEPEST ? "Selector is nested too deeply." : Selector.parse(text);
    if (typeof selector === "string") throw rewriterError(selector);
    if (!(handlers instanceof JSObject)) refuse("HTMLRewriter.on() expects an object of handlers as its second argument");
    this.wishes.push(new Wish(selector, handlers, ["element", "comments", "text"]));
    return this;
  }

  onDocument(handlers: JS): JS {
    if (!(handlers instanceof JSObject)) refuse("HTMLRewriter.onDocument() expects an object of handlers");
    this.wishes.push(new Wish(null, handlers, ["doctype", "comments", "text", "end"]));
    return this;
  }

  private pipeFrom(input: ResponseObject, wanted: string): ResponseObject {
    const pipe = new Pipe(wanted), result = new ResponseObject(), { output } = pipe, { wishes } = this;
    pipe.rewriter = new Rewriter([...wishes.filter(w => w.selector !== null), ...wishes.filter(w => w.selector === null)].map(w => w.for(pipe)));
    result.copyInit(input);
    result.url = input.url;
    result.isRedirected = input.isRedirected;
    output.facts = input.factsOfBody & Fact.Unpacked;
    if (input.fields === null) output.type = input.impliedType;
    if (input.fields === null && input.body instanceof BlobObject && !input.hasShownStream) output.givenType = input.body.type;
    result.body = output;
    if (input.isUnusable) throw errorWithCode(realm.errorProto, "ERR_STREAM_ALREADY_FINISHED", "Stream already used, please create a new one");
    const { body } = input, isThere = !(body instanceof Streamed || body instanceof Incoming || (body instanceof BlobObject && !body.isInMemory));
    const stream = isThere ? null : input.toStream(), all = isThere ? input.asBlob() : null;
    input.giveAway();
    if (stream !== null) pipe.takeFrom(stream);
    else if (all !== null) pipe.takeAll(all.view());
    if (pipe.failure !== undefined) throw pipe.failure;
    return result;
  }

  transform(input: JS): JS {
    if (input instanceof ResponseObject) {
      const body = input.simplify();
      if (body instanceof Failed) throw body.reason;
      const stream = body instanceof Streamed && body.isReceived ? body.stream : null;
      if (stream?.state === State.Errored && !stream.isDisturbed) throw stream.error;
      return body === USED ? refuse("Response body already used") : this.pipeFrom(input, "");
    }
    const isText = typeof input === "string" || input instanceof E.StringObject;
    if (!isText && !(input instanceof E.BufferObject || input instanceof E.BufferView)) refuse("Expected Response or Body");
    const given = new ResponseObject();
    given.body = bodyFrom(input);
    const result = this.pipeFrom(given, isText ? "a string" : "an ArrayBuffer");
    result.simplify();
    return result.asBlob().to(isText ? As.Text : As.ArrayBuffer);
  }
}

export function defineRewriter(): JSObject {
  const c = new Native<RewriterObject>("HTMLRewriter", v => (v instanceof RewriterObject ? v : null));
  c.method("on", 2, (self, args) => self.on(args));
  c.method("onDocument", 1, (self, args) => self.onDocument(args.at(0)));
  c.method("transform", 1, (self, args) => self.transform(args.at(0)));
  return c.finish(0, (args, shape) => new RewriterObject(shape));
}

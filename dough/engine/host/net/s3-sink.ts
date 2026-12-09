"use dough";
// What is written to it is stored in S3
import { ETAG } from "../../../bun/http/fields.ts";
import { claim, KeepAlive, openFor, soon, Task } from "../../../bun/net/poller.ts";
import type { Possession } from "../../../bun/net/poller.ts";
import { Credentials, Errand } from "../../../bun/s3/signing.ts";
import { Kind, Manner, Request, Upload } from "../../../bun/s3/upload.ts";
import * as E from "../../index.ts";
import { Args, JSObject, JSPromise, Loose, P } from "../../index.ts";
import type { JS } from "../../index.ts";
import { throwCoded } from "../../web/dom-exception.ts";
import { eachGlobal, former } from "../renewal.ts";
import { lockNatively } from "../streams/bodies.ts";
import { pump } from "../streams/pump.ts";
import { ReadableObject } from "../streams/readable.ts";
import { whenCollected } from "../system.ts";
import { Route } from "./fetch-options.ts";
import { Consumer, Feed, Incoming } from "./incoming.ts";
import { Answer, ask, Extras, Failure } from "./s3-request.ts";
import { Native, newError, quietly, rejected, resolved, typeErrorWith, withBytes } from "./shared.ts";
import { Sink } from "./sink.ts";

class Later extends Task {
  constructor(private readonly act: () => void) {
    super();
  }

  run(): void {
    quietly(this.act);
  }
}

class Transfer extends Upload {
  isForsaken = false;

  constructor(
    private readonly sink: NetworkSink,
    private readonly credentials: Credentials,
    private readonly target: Errand,
    private readonly route: Route,
    manner: Manner,
  ) {
    super(manner);
  }

  protected send(request: Request): void {
    const { target } = this, extras = new Extras(), errand = new Errand(request.method, target.path);
    errand.query = request.query;
    errand.requesterPays = target.requesterPays;
    if (request.kind <= Kind.Create) {
      [errand.type, errand.disposition, errand.encoding] = [target.type, target.disposition, target.encoding];
      [errand.acl, errand.storageClass] = [target.acl, target.storageClass];
    }
    extras.body = request.body;
    extras.route = this.route;
    let isUnderWay = false;
    const start = (): void =>
      ask(this.credentials, errand, extras, answer => (isUnderWay ? this.hear(request, answer) : soon(new Later(() => this.hear(request, answer)), null)));
    if (request.kind === Kind.Abort) openFor(null, start);
    else start();
    isUnderWay = true;
  }

  /** Null if it has failed */
  private outcome(kind: Kind, answer: Answer): string | null {
    const { status } = answer;
    if (answer.failure !== null) return null;
    if (kind === Kind.Put) return status === 200 ? "" : null;
    if (kind === Kind.Abort) return status === 200 || status === 204 || status === 404 ? "" : null;
    if (kind === Kind.Create) {
      if (status === 404) return answer.namesError ? null : "";
      return [200, 204, 206].includes(status) ? (answer.rootNamed("InitiateMultipartUploadResult")?.textOf("UploadId") ?? "") : null;
    }
    if (status !== 206 && (status !== 200 || answer.tellsOfError)) return null;
    return kind === Kind.Part ? answer.fields.get(ETAG) : "";
  }

  private hear(request: Request, answer: Answer): void {
    const text = this.outcome(request.kind, answer);
    if (text !== null) return this.succeeded(request, text);
    const { code, message } = answer.complaint(false);
    this.failed(request, code, message, !this.isForsaken);
  }

  protected drained(count: int): void {
    this.sink.drained(count);
  }

  protected concluded(code: string, message: string): void {
    this.sink.concluded(code === "" ? null : new Failure(code, message));
  }
}

class Relay extends Consumer {
  constructor(private readonly sink: NetworkSink) {
    super();
  }

  take(bytes: Uint8Array): boolean {
    return this.sink.write(bytes);
  }

  gotAll(): void {
    this.sink.finishInput();
  }

  gotError(reason: JS): void {
    this.sink.fail(reason);
  }
}

export class NetworkSink extends Sink {
  private readonly transfer: Transfer;
  private readonly keep = new KeepAlive();
  private readonly claim: Possession | null;
  private flushed: JSPromise | null = null;
  private ended: JSPromise | null = null;
  /** For whoever has handed over a stream */
  private result: JSPromise | null = null;
  private isOfStream = false;
  private reason: JS = undefined;
  private relayed: Incoming | null = null;
  private isUnreported = false;
  ifOver: ((failure: Failure | null) => void) | null = null;

  constructor(
    credentials: Credentials,
    private readonly target: Errand,
    manner: Manner,
    route: Route = new Route(),
  ) {
    super("NetworkSink", 6);
    this.transfer = new Transfer(this, credentials, target, route, manner);
    this.keep.set(true);
    this.claim = claim(() => this.forsake());
  }

  private forsake(): void {
    this.transfer.isForsaken = true;
    this.transfer.fail("AbortError", "The operation was aborted");
  }

  start(mark: int): void {}

  write(bytes: Uint8Array): boolean {
    const { transfer } = this;
    if (this.claim?.isForsaken === true) return false;
    if (transfer.isEnded) return true;
    transfer.write(bytes);
    if (transfer.hasGap) transfer.fail("OutOfMemory", "Out of memory");
    transfer.sendWhatIsReady();
    return !transfer.isBackedUp;
  }

  writeChunk(chunk: JS): JS {
    let count = 0;
    const isTaken = !this.transfer.isEnded || this.isUnreported;
    const hasRoom = withBytes(chunk, bytes => ((count = bytes.length), this.write(bytes)));
    return !isTaken ? 0 : hasRoom || this.source === null ? count : this.wait(count);
  }

  flush(waits: boolean): JS {
    return this.flushed ?? (this.transfer.isIdle ? resolved(0) : (this.flushed = E.newPromise()));
  }

  finishInput(): void {
    if (this.transfer.isEnded) return;
    this.transfer.end();
    this.release(false);
    this.transfer.sendWhatIsReady();
  }

  end(): JS {
    this.finishInput();
    if (!this.transfer.isFinished) return (this.ended ??= E.newPromise());
    this.isUnreported = false;
    return 0;
  }

  fail(reason: JS): void {
    if (this.isOfStream && reason != null) this.reason = reason;
    this.transfer.fail("UnknownError", "ReadableStream ended with an error");
  }

  wasCollected(): void {
    if (!this.transfer.isEnded) this.transfer.fail("UnknownError", "S3 writer was garbage collected before end() was called");
  }

  reference(yes: boolean): undefined {
    this.keep.set(yes && !this.transfer.isFinished);
  }

  drained(count: int): void {
    if (this.transfer.isEnded && this.isOfStream) return;
    this.flushed?.fulfill(count);
    this.flushed = null;
    this.relayed?.proceed();
    this.tellReady();
  }

  concluded(failure: Failure | null): void {
    const { flushed, ended, result, relayed } = this;
    this.flushed = this.ended = this.result = this.relayed = null;
    this.keep.set(false);
    this.claim?.delist();
    if (!this.isOfStream && flushed === null && ended === null) return void (this.isUnreported = failure !== null);
    const error = failure === null ? undefined : (this.reason ?? failure.toError(this.target.path));
    const settle = (promise: JSPromise | null, count: int): void => (failure === null ? promise?.fulfill(count) : promise?.reject(error));
    this.release(false);
    settle(flushed, 0);
    settle(ended, this.transfer.accepted);
    relayed?.cancel();
    this.tellClosed(undefined);
    this.detach();
    settle(result, this.transfer.accepted);
    this.ifOver?.(failure);
  }

  private pumpIsDone(): void {
    this.flushed = this.ended = null;
    this.detach();
  }

  private pumpHasFailed(reason: JS): void {
    this.pumpIsDone();
    if (reason != null) this.result?.reject(reason), (this.result = null);
    this.fail(undefined);
  }

  pipe(stream: ReadableObject): JSPromise {
    if (stream.isDisturbed) return this.reference(false), rejected(newError("ReadableStream is already disturbed"));
    if (stream.isLocked) return this.reference(false), rejected(typeErrorWith("ERR_INVALID_STATE", "Invalid state: ReadableStream is locked"));
    const result = (this.result = E.newPromise()), { origin } = stream;
    this.isOfStream = true;
    if (origin instanceof Feed) {
      this.relayed = origin.incoming;
      lockNatively(stream);
      origin.incoming.pipe(new Relay(this), stream);
      return result;
    }
    const pumping = E.attempt<JS>(
      () => pump(stream, this),
      thrown => void this.pumpHasFailed(thrown),
    );
    if (E.ending.isOn) throw null;
    const done = (): void => (this.pumpIsDone(), this.finishInput());
    if (pumping instanceof JSPromise) pumping.whenSettled(() => done(), reason => this.pumpHasFailed(reason));
    else done();
    return result;
  }
}

class Writer extends Loose {
  constructor(public sink: NetworkSink | null) {
    super(writerShape ?? makeShape());
  }

  open(): NetworkSink {
    if (this.sink !== null) return this.sink;
    throw newError('This NetworkSink has already been closed. A "direct" ReadableStream terminates its underlying socket once `async pull()` returns.');
  }
}

let writerShape: E.Shape | null = null;
eachGlobal<E.Shape | null>(it => former(writerShape, (writerShape = it)), () => null);

function makeShape(): E.Shape {
  const c = new Native<Writer>("NetworkSink", v => (v instanceof Writer ? v : null));
  c.finish(0, () => throwCoded("ERR_ILLEGAL_CONSTRUCTOR", "Illegal constructor"));
  const method = (name: Atom, arity: u8, body: Own<(w: Writer, args: Args) => JS>): void => c.method(name, arity, body, P.Enumerable);
  method("close", 0, w => {
    w.sink?.finishInput();
    return void (w.sink = null);
  });
  method("flush", 1, w => w.open().flush(false));
  method("end", 0, w => w.open().end());
  method("start", 1, w => void w.open());
  method("write", 1, (w, args) => {
    if (args.length === 0) throwCoded("ERR_MISSING_ARGS", 'The "chunk" argument must be specified');
    const given = args.at(0);
    return w.open().writeChunk(given instanceof E.StringObject ? E.toStr(given) : given);
  });
  method("ref", 0, w => w.sink?.reference(true));
  method("unref", 0, w => w.sink?.reference(false));
  method("_getFd", 0, () => null);
  c.proto.append("sinkId", 6, P.Configurable);
  return (writerShape = E.rootShape(c.proto));
}

export function writerFor(sink: NetworkSink): JSObject {
  const writer = new Writer(sink);
  whenCollected(writer, () => sink.wasCollected());
  return writer;
}

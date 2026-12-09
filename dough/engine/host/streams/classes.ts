"use dough";
import { EMPTY } from "dough";
import { registeredSymbol } from "../../builtins/symbol.ts";
import * as E from "../../index.ts";
import { Args, JSObject, Loose, JSPromise, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { errorWithCode, expose, invalidArgument } from "../system.ts";
import { Interface, misused } from "../web/interface.ts";
import { SignalObject } from "../web/signals.ts";
import { ByobRequest, ByteController, lengthOf } from "./bytes.ts";
import { consume, Into } from "./consume.ts";
import { ScriptDirectSource } from "./direct.ts";
import { exposeInternals } from "./internals.ts";
import { fromIterable, StreamIterator } from "./iterate.ts";
import { pipe, PipeOptions } from "./pipe.ts";
import { DefaultController, Promised, ReadableObject, Reader, readMany, ScriptSource, shapes, State } from "./readable.ts";
import { callbackOf, dictionary, handled, invalidState, invalidThis, promiseFrom, rejected, resolved, Strategy } from "./shared.ts";
import { typeError, wholeNumber } from "./shared.ts";
import { tee } from "./tee.ts";
import { WritableObject } from "./writable.ts";
import { defineWriting, inspectAs } from "./writing-classes.ts";
import { eachGlobal, former } from "../renewal.ts";
import { inspectedForMessage, refuseValue } from "../validators.ts";

function construct(args: Args, shape: E.Shape): JSObject {
  const given = args.at(0);
  if (given !== undefined && !(given instanceof JSObject)) E.throwType("ReadableStream constructor takes an object as first argument");
  const underlying = given ?? null;
  const strategy = Strategy.of(args.at(1), "ReadableStream constructor takes an object as second argument, if any");
  const stream = new ReadableObject(shape);
  const allocates = underlying?.getProp("autoAllocateChunkSize");
  const chunkSize = allocates === undefined ? -1 : wholeNumber(allocates);
  const cancel = callbackOf(underlying, "cancel", "underlying source");
  const pull = callbackOf(underlying, "pull", "underlying source");
  const start = callbackOf(underlying, "start", "underlying source");
  const named = underlying?.getProp("type");
  const type = named === undefined ? "" : E.toStr(named);
  if (named !== undefined && type !== "bytes" && type !== "direct") {
    E.throwType(E.concat("'", type) + '\' is not a valid underlying source \'type\'; expected "bytes", "direct", or undefined');
  }
  if (strategy.mark !== null) stream.givenMark = strategy.mark;
  if (type === "direct") {
    stream.dormant = new ScriptDirectSource(given, pull, cancel, callbackOf(underlying, "close", "underlying source"));
    return stream;
  }
  if (type !== "" && strategy.size !== undefined)
    E.throwRange("The queuing strategy of a readable byte stream cannot have a size function");
  const mark = strategy.markOr(type === "" ? 1 : 0);
  if (type !== "" && chunkSize === 0) E.throwType("autoAllocateChunkSize must be greater than 0");
  const source = pull === undefined && cancel === undefined ? null : new ScriptSource(given, pull, cancel);
  const controller =
    type === ""
      ? new DefaultController(stream, source, mark, strategy.size)
      : new ByteController(stream, source, mark, Math.max(chunkSize, 0));
  controller.started(start === undefined ? undefined : E.call1(start, given, controller));
  return stream;
}

function pipeOptions(v: JS): PipeOptions {
  const from = dictionary(v, "The pipe options must be an object");
  const options = new PipeOptions();
  if (from === null) return options;
  options.preventsAbort = E.toBoolean(from.getProp("preventAbort"));
  options.preventsCancel = E.toBoolean(from.getProp("preventCancel"));
  options.preventsClose = E.toBoolean(from.getProp("preventClose"));
  const signal = from.getProp("signal");
  if (signal === undefined) return options;
  options.signal = signal instanceof SignalObject ? signal : E.throwType("The pipe options' 'signal' property must be an AbortSignal");
  return options;
}

function pipeIfFree(from: ReadableObject, to: WritableObject, given: JS): JSPromise {
  const options = pipeOptions(given);
  if (from.isLocked) throw invalidState("The ReadableStream is locked");
  if (to.writer !== null) throw invalidState("The WritableStream is locked");
  return pipe(from, to, options);
}

function byobReader(shape: E.Shape, stream: ReadableObject): Reader {
  if (!stream.isLocked && !(stream.controller instanceof ByteController)) {
    E.throwType("A BYOB reader requires a ReadableStream with an underlying byte source");
  }
  return new Reader(shape, stream, true);
}

function streamIn(self: JS): ReadableObject {
  "use inline";
  return self instanceof ReadableObject ? self : invalidThis("ReadableStream");
}

function notOn(name: string, method: string): JSPromise {
  return rejected(typeError(name + ".prototype." + method + " can only be called on a " + name));
}

function getReader(self: JS, options: JS): JS {
  const stream = streamIn(self);
  if (options != null && !(options instanceof JSObject)) invalidArgument("options", "of type object", options);
  const mode = options?.getProp("mode");
  if (mode === undefined) return stream.lock();
  if (E.toStr(mode) === "byob") return byobReader(shapes.byobReader, stream);
  refuseValue("The property 'options.mode' is invalid. Received " + inspectedForMessage(mode));
}

function pipeThrough(self: JS, args: Args): JS {
  const stream = streamIn(self);
  const pair = args.at(0);
  if (!(pair instanceof JSObject)) E.throwType("pipeThrough() expects an object with 'readable' and 'writable' properties");
  const readable = pair.getProp("readable");
  if (!(readable instanceof ReadableObject)) E.throwType("The transform's 'readable' property must be a ReadableStream");
  const writable = pair.getProp("writable");
  if (!(writable instanceof WritableObject)) E.throwType("The transform's 'writable' property must be a WritableStream");
  handled(pipeIfFree(stream, writable, args.at(1)));
  return readable;
}

function defineStream(): Interface {
  const c = new Interface("ReadableStream", 0, null, construct);
  expose(c.c, "from", 1, (self, args) => fromIterable(args.at(0)));
  c.attribute("locked", self => streamIn(self).isLocked);
  c.method("cancel", 0, (self, args) => {
    if (!(self instanceof ReadableObject)) return notOn("ReadableStream", "cancel");
    return self.isLocked ? rejected(invalidState("ReadableStream is locked")) : self.cancel(args.at(0));
  });
  c.method("getReader", 0, (self, args) => getReader(self, args.at(0)));
  c.method("pipeThrough", 1, pipeThrough);
  c.method("pipeTo", 1, (self, args) => {
    const to = args.at(0);
    if (!(self instanceof ReadableObject)) return notOn("ReadableStream", "pipeTo");
    if (!(to instanceof WritableObject))
      return rejected(typeError("ReadableStream.prototype.pipeTo requires a WritableStream destination"));
    return promiseFrom(() => pipeIfFree(self, to, args.at(1)));
  });
  c.method("tee", 0, self => E.arrayOf(tee(streamIn(self)).map<JS>(s => s)));
  c.method("values", 0, (self, args) => {
    const stream = streamIn(self);
    return new StreamIterator(stream, E.toBoolean(dictionary(args.at(0), "values() options must be an object")?.getProp("preventCancel")));
  });
  c.method("blob", 0, self => consume(streamIn(self), Into.Blob));
  c.method("bytes", 0, self => consume(streamIn(self), Into.Bytes));
  c.method("json", 0, self => consume(streamIn(self), Into.JSON));
  c.method("text", 0, self => consume(streamIn(self), Into.Text));
  c.proto.append(E.symAsyncIterator, c.proto.getProp("values"), P.Hidden);
  const forNode = (name: string, get: Own<(stream: ReadableObject) => boolean>): void => {
    const f = E.newNative("get ", 0, self => (self instanceof ReadableObject ? get(self) : misused("ReadableStream", name)));
    c.proto.append(registeredSymbol(name), new E.Accessor(f, undefined), P.Configurable | P.Accessor);
  };
  forNode("nodejs.stream.readable", stream => stream.state === State.Readable);
  forNode("nodejs.stream.errored", stream => stream.state === State.Errored);
  forNode("nodejs.stream.disturbed", stream => stream.isDisturbed);
  inspectAs(c, "ReadableStream", (self, data) => {
    if (!(self instanceof ReadableObject)) return false;
    data.create("locked", self.isLocked);
    data.create("state", ["readable", "closed", "errored"][self.state]);
    return data.create("supportsBYOB", self.controller instanceof ByteController);
  });
  return c;
}

function detached(): JSObject {
  return invalidState("The reader is not attached to a stream");
}

function read(self: JS): JS {
  if (!(self instanceof Reader) || self.isByob) return notOn("ReadableStreamDefaultReader", "read");
  const stream = self.stream;
  if (stream === null) return rejected(detached());
  const chunk = stream.readQueued();
  if (chunk !== EMPTY) return resolved(E.resultObject(chunk, false));
  const request = new Promised();
  return promiseFrom(() => (stream.read(request), request.promise));
}

function readInto(reader: Reader, args: Args): JSPromise {
  const view = args.at(0);
  if (!(view instanceof E.BufferView) || view.block.isShared)
    E.throwType("ReadableStreamBYOBReader.prototype.read requires an ArrayBufferView");
  const min = dictionary(args.at(1), "ReadableStreamBYOBReader.prototype.read options must be an object")?.getProp("min");
  const least = min === undefined ? 1 : wholeNumber(min);
  if (lengthOf(view) === 0) throw invalidState("The view passed to read() must have a non-zero byteLength");
  if (least === 0) E.throwType("The 'min' option must be greater than 0");
  const most = view instanceof E.TypedArray ? view.length : lengthOf(view);
  if (least > most) E.throwRange("The 'min' option cannot be larger than the view passed to read()");
  const stream = reader.stream;
  const controller = stream?.controller;
  if (stream === null || !(controller instanceof ByteController)) throw detached();
  const request = new Promised();
  stream.isDisturbed = true;
  if (stream.state === State.Errored) request.error(stream.error);
  else controller.pullInto(view, E.byteCount(least), request);
  return request.promise;
}

function defineReader(name: Atom, isByob: boolean): Interface {
  const c = new Interface(name, 1, null, (args, shape) => {
    const stream = args.at(0);
    if (!(stream instanceof ReadableObject)) E.throwType(name + " constructor requires a ReadableStream as its first argument");
    if (isByob) return byobReader(shape, stream);
    stream.wake();
    return new Reader(shape, stream, false);
  });
  const own = (self: JS): Reader | null => (self instanceof Reader && self.isByob === isByob ? self : null);
  c.attribute("closed", self => own(self)?.whenClosed() ?? rejected(typeError("The 'closed' getter can only be used on a " + name)));
  c.method("cancel", 0, (self, args) => {
    const reader = own(self);
    return reader === null ? notOn(name, "cancel") : (reader.stream?.cancel(args.at(0)) ?? rejected(detached()));
  });
  if (isByob) {
    c.method("read", 1, (self, args) => {
      const reader = own(self);
      return reader === null ? notOn(name, "read") : promiseFrom(() => readInto(reader, args));
    });
  } else {
    c.method("read", 0, read);
    c.method("readMany", 0, self =>
      readMany(own(self) ?? E.throwType("ReadableStreamDefaultReader.readMany() should not be called directly")),
    );
  }
  c.method("releaseLock", 0, self => void (own(self) ?? invalidThis(name)).release());
  inspectAs(c, name, (self, data) => {
    const reader = own(self);
    if (reader === null) return false;
    data.create("stream", reader.stream ?? undefined);
    data.create(isByob ? "readIntoRequests" : "readRequests", reader.requests.length);
    return data.create("close", reader.whenClosed());
  });
  return c;
}

function defaultIn(self: JS): DefaultController {
  "use inline";
  return self instanceof DefaultController ? self : invalidThis("ReadableStreamDefaultController");
}

function openIn(self: JS): DefaultController {
  "use inline";
  const controller = defaultIn(self);
  if (!controller.isOpen) throw invalidState("Controller is already closed");
  return controller;
}

function defineController(): Interface {
  const c = new Interface("ReadableStreamDefaultController", 0, null, null);
  c.attribute("desiredSize", self => defaultIn(self).desiredSize());
  c.method("close", 0, self => void openIn(self).close());
  c.method("enqueue", 0, (self, args) => void openIn(self).enqueue(args.at(0)));
  c.method("error", 0, (self, args) => void defaultIn(self).error(args.at(0)));
  inspectAs(c, "ReadableStreamDefaultController", self => self instanceof DefaultController);
  return c;
}

function bytesIn(self: JS): ByteController {
  return self instanceof ByteController ? self : invalidThis("ReadableByteStreamController");
}

function viewIn(v: JS, name: string): E.BufferView {
  return v instanceof E.BufferView ? v : invalidArgument(name, "an instance of Buffer, TypedArray, or DataView", v);
}

function defineByteController(): Interface {
  const c = new Interface("ReadableByteStreamController", 0, null, null);
  c.attribute("byobRequest", self => bytesIn(self).byobRequest());
  c.attribute("desiredSize", self => bytesIn(self).desiredSize());
  c.method("close", 0, self => {
    if (!bytesIn(self).isOpen) throw invalidState("ReadableStream is already closed");
    return void bytesIn(self).close();
  });
  c.method("enqueue", 1, (self, args) => {
    const controller = bytesIn(self);
    if (args.length === 0) E.throwType("Not enough arguments");
    const chunk = viewIn(args.at(0), "buffer");
    if (chunk.block.isShared) E.throwType("ReadableByteStreamController.enqueue does not accept a view over a SharedArrayBuffer");
    if (lengthOf(chunk) === 0) throw invalidState("chunk ArrayBuffer is zero-length or detached");
    if (!controller.isOpen) throw invalidState("ReadableStream is already closed");
    return void controller.enqueue(chunk);
  });
  c.method("error", 0, (self, args) => void bytesIn(self).error(args.at(0)));
  inspectAs(c, "ReadableByteStreamController", self => self instanceof ByteController);
  return c;
}

function requestIn(self: JS): ByobRequest {
  return self instanceof ByobRequest ? self : invalidThis("ReadableStreamBYOBRequest");
}

function controllerOf(request: ByobRequest): ByteController {
  if (request.controller === null) throw invalidState("This BYOB request has been invalidated");
  return request.controller;
}

function defineByobRequest(): Interface {
  const c = new Interface("ReadableStreamBYOBRequest", 0, null, null);
  c.attribute("view", self => requestIn(self).view);
  c.method("respond", 1, (self, args) => {
    const request = requestIn(self);
    const count = wholeNumber(args.at(0));
    const controller = controllerOf(request);
    if (request.view?.block.isDetached === true) {
      throw invalidState("Cannot respond to a ReadableStreamBYOBRequest whose view has a detached ArrayBuffer");
    }
    return void controller.respond(count);
  });
  c.method("respondWithNewView", 1, (self, args) => {
    const request = requestIn(self);
    const view = viewIn(args.at(0), "view");
    const controller = controllerOf(request);
    if (view.block.isDetached) throw invalidState("Cannot respond with a view whose ArrayBuffer is detached");
    return void controller.respondWith(view);
  });
  inspectAs(c, "ReadableStreamBYOBRequest", (self, data) => {
    if (!(self instanceof ByobRequest)) return false;
    data.create("view", self.view);
    return data.create("controller", self.controller ?? undefined);
  });
  return c;
}

function iteratorShape(): E.Shape {
  const proto = E.newProto(realm.asyncIteratorProto);
  const misplaced = (name: string): JS => {
    const message = "Can only call ReadableStreamAsyncIterator." + name + " on instances of ReadableStreamAsyncIterator";
    return rejected(errorWithCode(realm.typeErrorProto, "ERR_INVALID_THIS", message));
  };
  expose(proto, "next", 0, self => (self instanceof StreamIterator ? promiseFrom(() => self.next()) : misplaced("next")));
  expose(proto, "return", 1, (self, args) => (self instanceof StreamIterator ? self.return(args.at(0)) : misplaced("return")));
  return E.rootShape(proto);
}

let made: JSObject | null = null;
eachGlobal<JSObject | null>(it => former(made, (made = it)), () => null);

export function streams(): JSObject {
  if (made !== null) return made;
  const all = new Loose(E.rootShape(null));
  made = all;
  const shapeOf = (c: Interface): E.Shape => (c.putOn(all), c.shape);
  shapes.stream = shapeOf(defineStream());
  shapes.reader = shapeOf(defineReader("ReadableStreamDefaultReader", false));
  shapes.byobReader = shapeOf(defineReader("ReadableStreamBYOBReader", true));
  shapes.byobRequest = shapeOf(defineByobRequest());
  shapes.byteController = shapeOf(defineByteController());
  shapes.controller = shapeOf(defineController());
  shapes.iterator = iteratorShape();
  shapes.many = realm.objectShape.with("value", P.All).with("size", P.All).with("done", P.All);
  shapes.bare = realm.objectShape;
  defineWriting(all);
  all.append("internals", exposeInternals(), P.Hidden);
  return all;
}

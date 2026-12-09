"use dough";
import { registeredSymbol } from "../../builtins/symbol.ts";
import * as E from "../../index.ts";
import { Args, JSObject, Loose, JSPromise, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { DecoderObject, newDecoder } from "../../web/encoding.ts";
import { builtin } from "../builtins.ts";
import { Interface, wrongThis } from "../web/interface.ts";
import { TextDecoding, TextEncoding } from "./codecs.ts";
import { newCompression } from "./compression.ts";
import { shapes as pumpShapes, SinkController } from "./pump.ts";
import { refuseThis } from "../net/shared.ts";
import { callbackOf, invalidState, invalidThis, rejected, Strategy, typeError } from "./shared.ts";
import { ScriptTransformer, shapes as transformShapes, TransformController, Transformer, TransformObject } from "./transform.ts";
import { ScriptDestination, shapes, WritableController, WritableObject, Writer } from "./writable.ts";

/** `fill` says whether it is an instance. */
export function inspectAs(c: Interface, name: string, fill: Own<(self: JS, data: JSObject) => boolean>): void {
  const inspect = E.newNative("anonymous", 2, (self, args) => {
    const data = E.newObject();
    return fill(self, data) ? E.callWith(E.getV(builtin("internal/pages"), "inspect"), self, [name, data, args.at(0), args.at(1)]) : self;
  });
  c.proto.append(registeredSymbol("nodejs.util.inspect.custom"), inspect, E.P.Hidden);
}

function underlyingIn(given: JS, name: string): JSObject | null {
  return given instanceof JSObject
    ? given
    : given === undefined
      ? null
      : E.throwType(name + " constructor takes an object as first argument");
}

function expectNone(has: boolean, what: string): void {
  if (has) E.throwRange("The " + what + " property is reserved and must not be present");
}

function newWritable(args: Args, shape: E.Shape): JSObject {
  const given = args.at(0);
  const sink = underlyingIn(given, "WritableStream");
  const strategy = Strategy.of(args.at(1));
  const abort = callbackOf(sink, "abort", "underlying sink");
  const close = callbackOf(sink, "close", "underlying sink");
  const start = callbackOf(sink, "start", "underlying sink");
  const hasType = sink?.getProp("type") !== undefined;
  const write = callbackOf(sink, "write", "underlying sink");
  expectNone(hasType, "underlying sink's 'type'");
  const stream = new WritableObject(shape, new ScriptDestination(given, write, close, abort), strategy.markOr(1), strategy.size);
  stream.started(start === undefined ? undefined : E.call1(start, given, stream.controller));
  return stream;
}

function notOn(name: string, method: string): JSPromise {
  return rejected(typeError(name + ".prototype." + method + " can only be called on a " + name));
}

function closeOnce(stream: WritableObject): JSPromise {
  return stream.isClosing ? rejected(invalidState("Cannot close a WritableStream that is already closing")) : stream.close();
}

function writableIn(self: JS): WritableObject {
  return self instanceof WritableObject ? self : invalidThis("WritableStream");
}

function defineWritable(): Interface {
  const c = new Interface("WritableStream", 0, null, newWritable);
  c.attribute("locked", self => writableIn(self).writer !== null);
  c.method("abort", 0, (self, args) => {
    if (!(self instanceof WritableObject)) return notOn("WritableStream", "abort");
    return self.writer !== null ? rejected(invalidState("Cannot abort a locked WritableStream")) : self.abort(args.at(0));
  });
  c.method("close", 0, self => {
    if (!(self instanceof WritableObject)) return notOn("WritableStream", "close");
    return self.writer !== null ? rejected(invalidState("Cannot close a locked WritableStream")) : closeOnce(self);
  });
  c.method("getWriter", 0, self => new Writer(shapes.writer, writableIn(self)));
  inspectAs(c, "WritableStream", (self, data) => {
    if (!(self instanceof WritableObject)) return false;
    data.create("locked", self.writer !== null);
    return data.create("state", ["writable", "erroring", "errored", "closed"][self.state]);
  });
  return c;
}

const WRITER = "WritableStreamDefaultWriter";

function unbound(): JSObject {
  return invalidState("Writer is not bound to a WritableStream");
}

function ask(self: JS, method: string, how: (stream: WritableObject, writer: Writer) => JSPromise): JSPromise {
  "use inline";
  if (!(self instanceof Writer)) return notOn(WRITER, method);
  const stream = self.stream;
  return stream === null ? rejected(unbound()) : how(stream, self);
}

function defineWriter(): Interface {
  const c = new Interface(WRITER, 1, null, (args, shape) => {
    const stream = args.at(0);
    if (!(stream instanceof WritableObject)) E.throwType(WRITER + " constructor requires a WritableStream as its first argument");
    return new Writer(shape, stream);
  });
  const misplaced = (name: string): JS => rejected(typeError("The '" + name + "' getter can only be used on a " + WRITER));
  c.attribute("closed", self => (self instanceof Writer ? self.whenClosed() : misplaced("closed")));
  c.attribute("desiredSize", self => {
    const stream = self instanceof Writer ? self.stream : invalidThis(WRITER);
    if (stream === null) throw unbound();
    return stream.desiredSize();
  });
  c.attribute("ready", self => (self instanceof Writer ? self.whenReady() : misplaced("ready")));
  c.method("abort", 0, (self, args) => ask(self, "abort", stream => stream.abort(args.at(0))));
  c.method("close", 0, self => ask(self, "close", closeOnce));
  c.method("releaseLock", 0, self => (self instanceof Writer ? void self.release() : invalidThis(WRITER)));
  c.method("write", 0, (self, args) => ask(self, "write", (stream, writer) => writer.write(stream, args.at(0))));
  inspectAs(c, WRITER, (self, data) => {
    if (!(self instanceof Writer)) return false;
    data.create("stream", self.stream ?? undefined);
    data.create("close", self.whenClosed());
    data.create("ready", self.whenReady());
    return data.create("desiredSize", self.stream?.desiredSize() ?? null);
  });
  return c;
}

function defineWritableController(): Interface {
  const name = "WritableStreamDefaultController";
  const c = new Interface(name, 0, null, null);
  const streamOf = (self: JS): WritableObject => (self instanceof WritableController ? self.stream : invalidThis(name));
  c.attribute("signal", self => streamOf(self).signal);
  c.method("error", 0, (self, args) => void streamOf(self).fail(args.at(0)));
  inspectAs(c, name, (self, data) => self instanceof WritableController && data.create("stream", self.stream));
  return c;
}

class PlainTransform extends TransformObject {}

function newTransform(args: Args, shape: E.Shape): JSObject {
  const given = args.at(0);
  const from = underlyingIn(given, "TransformStream");
  const writing = Strategy.of(args.at(1));
  const reading = Strategy.of(args.at(2));
  const cancel = callbackOf(from, "cancel", "transformer");
  const flush = callbackOf(from, "flush", "transformer");
  const hasReadableType = from?.getProp("readableType") !== undefined;
  const start = callbackOf(from, "start", "transformer");
  const transform = callbackOf(from, "transform", "transformer");
  const hasWritableType = from?.getProp("writableType") !== undefined;
  expectNone(hasReadableType, "transformer's 'readableType'");
  expectNone(hasWritableType, "transformer's 'writableType'");
  const readingMark = reading.markOr(0);
  const transformer = new ScriptTransformer(given, transform, flush, cancel);
  const stream = new PlainTransform(shape, transformer, writing.markOr(1), writing.size, readingMark, reading.size);
  stream.started(start === undefined ? undefined : E.call1(start, given, stream.controller));
  return stream;
}

function transformIn(self: JS): TransformObject {
  "use inline";
  return self instanceof TransformController ? self.stream : invalidThis("TransformStreamDefaultController");
}

function defineTransformController(): Interface {
  const c = new Interface("TransformStreamDefaultController", 0, null, null);
  c.attribute("desiredSize", self => (out => (out.stream.isSpent ? null : out.desiredSize()))(transformIn(self).output));
  c.method("enqueue", 0, (self, args) => void transformIn(self).enqueue(args.at(0)));
  c.method("error", 0, (self, args) => void transformIn(self).fail(args.at(0)));
  c.method("terminate", 0, self => void transformIn(self).terminate());
  inspectAs(
    c,
    "TransformStreamDefaultController",
    (self, data) => self instanceof TransformController && data.create("stream", self.stream),
  );
  return c;
}

function addSides(c: Interface, name: string, own: Own<(self: JS) => TransformObject | null>, more: string): void {
  c.attribute("readable", self => (own(self) ?? invalidThis(name)).output.stream);
  c.attribute("writable", self => (own(self) ?? invalidThis(name)).writable);
  inspectAs(c, name, (self, data) => {
    const stream = own(self);
    if (stream === null) return name !== "TransformStream" && invalidThis(name);
    for (const key of more.split(" ").map(s => E.keyOfString(s)))
      data.create(key, key === "backpressure" ? stream.isHeld : stream.getProp(key));
    return true;
  });
}

class Codec extends TransformObject {
  constructor(
    shape: E.Shape,
    readonly name: string,
    transformer: Own<Transformer>,
    readonly decoder: DecoderObject | null = null,
  ) {
    super(shape, transformer);
    this.started(undefined);
  }
}

function codec(name: string): (self: JS) => TransformObject | null {
  return self => (self instanceof Codec && self.name === name ? self : null);
}

function defineTextStreams(all: JSObject): void {
  const encoder = new Interface("TextEncoderStream", 0, null, (args, shape) => new Codec(shape, "TextEncoderStream", new TextEncoding()));
  encoder.attribute("encoding", self => (codec("TextEncoderStream")(self) === null ? invalidThis("TextEncoderStream") : "utf-8"));
  addSides(encoder, "TextEncoderStream", codec("TextEncoderStream"), "encoding readable writable");
  encoder.putOn(all);
  const decoder = new Interface("TextDecoderStream", 0, null, (args, shape) => {
    const inner = newDecoder(realm.objectShape, args.at(0), args.at(1));
    return new Codec(shape, "TextDecoderStream", new TextDecoding(inner), inner);
  });
  const innerOf = (self: JS, name: string): DecoderObject =>
    (self instanceof Codec ? self.decoder : null) ?? wrongThis("TextDecoderStream", name);
  decoder.attribute("encoding", self => innerOf(self, "encoding").name);
  decoder.attribute("fatal", self => innerOf(self, "fatal").isFatal);
  decoder.attribute("ignoreBOM", self => innerOf(self, "ignoreBOM").keepsMark);
  addSides(decoder, "TextDecoderStream", codec("TextDecoderStream"), "encoding fatal ignoreBOM readable writable");
  decoder.putOn(all);
}

function defineCompression(name: Atom): Interface {
  const c = new Interface(name, 1, null, (args, shape) => new Codec(shape, name, newCompression(name === "CompressionStream", args.at(0), args.at(1))));
  addSides(c, name, codec(name), "readable writable");
  return c;
}

class StrategyObject extends Loose {
  constructor(
    shape: E.Shape,
    readonly name: string,
    readonly mark: number,
  ) {
    super(shape);
  }
}

function defineStrategy(name: Atom, size: JSObject): Interface {
  const c = new Interface(name, 1, null, (args, shape) => {
    if (args.length === 0) E.throwType("Not enough arguments");
    const init = args.at(0);
    if (init != null && !(init instanceof JSObject)) E.throwType("The QueuingStrategyInit argument must be an object");
    const mark = init?.getProp("highWaterMark");
    if (mark === undefined) E.throwType("QueuingStrategyInit requires a 'highWaterMark' member");
    return new StrategyObject(shape, name, E.toNumber(mark));
  });
  const own = (self: JS): StrategyObject => (self instanceof StrategyObject && self.name === name ? self : invalidThis(name));
  c.attribute("highWaterMark", self => own(self).mark);
  c.attribute("size", self => (own(self), size));
  inspectAs(c, name, (self, data) => self instanceof StrategyObject && data.create("highWaterMark", self.mark));
  return c;
}

function sinkControllerShape(): E.Shape {
  const proto = E.newProto(realm.objectProto);
  const own = (self: JS): SinkController => (self instanceof SinkController ? self : refuseThis("ReadableSinkController", self));
  const add = (name: Atom, arity: u8, body: Own<E.Native>): void => proto.append(name, E.newNative(name, arity, body), P.All);
  add("close", 0, (self, args) => void own(self).close(args.at(0)));
  add("flush", 1, (self, args) => own(self).flush(args.at(0) === true));
  add("end", 0, self => own(self).end());
  add("start", 1, (self, args) => {
    const options = args.at(0);
    return void own(self).start(options instanceof JSObject ? options.getProp("highWaterMark") : undefined);
  });
  add("write", 1, (self, args) => own(self).write(args.at(0)));
  proto.append(
    "sinkId",
    new E.Accessor(
      E.newNative("get sinkId", 0, self => own(self).sink.id),
      undefined,
    ),
    P.Enumerable | P.Accessor,
  );
  E.tag(proto, "ReadableSinkController");
  return E.rootShape(proto);
}

export function defineWriting(all: JSObject): void {
  const shapeOf = (c: Interface): E.Shape => (c.putOn(all), c.shape);
  const transform = new Interface("TransformStream", 0, null, newTransform);
  addSides(transform, "TransformStream", self => (self instanceof PlainTransform ? self : null), "readable writable backpressure");
  transform.putOn(all);
  transformShapes.controller = shapeOf(defineTransformController());
  shapes.stream = shapeOf(defineWritable());
  shapes.writer = shapeOf(defineWriter());
  shapes.controller = shapeOf(defineWritableController());
  defineStrategy(
    "ByteLengthQueuingStrategy",
    E.newNative("size", 1, (self, args) => E.getV(args.at(0), "byteLength")),
  ).putOn(all);
  defineStrategy(
    "CountQueuingStrategy",
    E.newNative("size", 0, () => 1),
  ).putOn(all);
  defineTextStreams(all);
  defineCompression("CompressionStream").putOn(all);
  defineCompression("DecompressionStream").putOn(all);
  pumpShapes.controller = sinkControllerShape();
}

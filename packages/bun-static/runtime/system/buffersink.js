// Bun.ArrayBufferSink, as src/runtime/webcore/ArrayBufferSink.rs.
// Spelled: \bArrayBufferSink\b

const { IN_ENGINE, asInterface, constructInEngine, hide, ByteBuffer } = require("./interfaces");
const { validChunk } = require("./direct");
const { closedSinkError } = require("./drain");

class State {
  buffer = new ByteBuffer();
  asBytes = false;
  isStream = false;
  isDone = false;
  isClosed = false;
  open() {
    if (this.isClosed) throw closedSinkError("ArrayBufferSink");
    return this;
  }
  take() {
    return this.asBytes ? this.buffer.take() : this.buffer.take().buffer;
  }
}
const states = new WeakMap();
function makeRealSink() {
  const { buffer, asBytes, isStream, isDone, isClosed } = states.get(this);
  const real = constructInEngine(ArrayBufferSink, ArrayBufferSink, [], "Bun.ArrayBufferSink");
  real.start({ asUint8Array: asBytes, stream: isStream });
  if (isDone) real.end();
  real.write(buffer.take());
  if (isClosed) real.close();
  return (states.delete(this), real);
}
// It can be called without "new".
function ArrayBufferSink() {
  const sink = new.target ? this : Object.create(ArrayBufferSink.prototype);
  return (states.set(sink, new State()), $prelude.crossesAs(sink, makeRealSink));
}
ArrayBufferSink.prototype = {
  close() {
    states.get(this).isClosed = true;
  },
  flush() {
    const state = states.get(this).open();
    return state.isStream ? state.take() : 0;
  },
  end() {
    const state = states.get(this).open();
    return state.isDone ? new ArrayBuffer(0) : ((state.isDone = true), state.take());
  },
  start(options = undefined) {
    const { asUint8Array, stream, highWaterMark } = $isObject(options) ? $optionsIn(options) : { __proto__: null };
    // So much may not be there to reserve.
    if (typeof highWaterMark === "number" && highWaterMark > 2 ** 31) return IN_ENGINE;
    if (!states.has(this)) return IN_ENGINE;
    states.get(this).open();
    states.set(this, Object.assign(new State(), { asBytes: asUint8Array === true, isStream: stream === true }));
  },
  write(chunk) {
    const state = states.get(this).open();
    // Converting it may close the sink.
    const valid = validChunk(chunk);
    return state.open().buffer.add(valid);
  },
  ref() {},
  unref() {},
};
asInterface(ArrayBufferSink, o => states.has(o), "_getFd");
const { prototype } = ArrayBufferSink;
for (const key of ["flush", "start"]) Object.defineProperty(prototype[key], "length", { value: 1 });
Object.defineProperty(hide(prototype, "constructor", ArrayBufferSink), "sinkId", { value: 0, configurable: true });

$provide("Bun.ArrayBufferSink", ArrayBufferSink);

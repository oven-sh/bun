// Bun.ArrayBufferSink, as src/runtime/webcore/ArrayBufferSink.rs.
// Spelled: \bArrayBufferSink\b

const { IN_ENGINE, asInterface, callInEngine, constructInEngine, hide, ByteBuffer } = require("./interfaces");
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
/** Lets an object of any class have private members. */
function Given(o) {
  return o;
}
let stateOf, setState;
class Slots extends Given {
  /** Undefined once the engine has it. */
  #state = new State();
  static {
    stateOf = o => ($isObject(o) && #state in o ? o.#state : undefined);
    setState = (o, state) => (o.#state = state);
  }
}
function makeRealSink() {
  const { buffer, asBytes, isStream, isDone, isClosed } = stateOf(this);
  const real = constructInEngine(ArrayBufferSink, ArrayBufferSink, [], "Bun.ArrayBufferSink");
  const call = (key, ...args) => callInEngine("Bun.ArrayBufferSink", key, real, args);
  call("start", { asUint8Array: asBytes, stream: isStream });
  if (isDone) call("end");
  call("write", buffer.take());
  if (isClosed) call("close");
  return (setState(this, undefined), real);
}
// It can be called without "new".
function ArrayBufferSink() {
  const sink = new.target ? this : Object.create(ArrayBufferSink.prototype);
  return $prelude.crossesAs(new Slots(sink), makeRealSink);
}
ArrayBufferSink.prototype = {
  close() {
    stateOf(this).isClosed = true;
  },
  flush() {
    const state = stateOf(this).open();
    return state.isStream ? state.take() : 0;
  },
  end() {
    const state = stateOf(this).open();
    return state.isDone ? new ArrayBuffer(0) : ((state.isDone = true), state.take());
  },
  start(options = undefined) {
    const { asUint8Array, stream, highWaterMark } = $isObject(options) ? $optionsIn(options) : { __proto__: null };
    // So much may not be there to reserve.
    if (typeof highWaterMark === "number" && highWaterMark > 2 ** 31) return IN_ENGINE;
    if (!stateOf(this)) return IN_ENGINE;
    stateOf(this).open();
    setState(this, Object.assign(new State(), { asBytes: asUint8Array === true, isStream: stream === true }));
  },
  write() {},
  ref() {},
  unref() {},
};
asInterface(ArrayBufferSink, stateOf, "_getFd");
const { prototype } = ArrayBufferSink;
// Without the usual wrapper, which would take most of the time.
prototype.write = {
  write(chunk) {
    const state = arguments.length && stateOf(this)?.open();
    if (!state) return callInEngine("Bun.ArrayBufferSink", "write", this, arguments.length ? [chunk] : []);
    // Converting it may close the sink.
    const valid = validChunk(chunk);
    return state.open().buffer.add(valid);
  },
}.write;
for (const key of ["flush", "start"]) Object.defineProperty(prototype[key], "length", { value: 1 });
Object.defineProperty(hide(prototype, "constructor", ArrayBufferSink), "sinkId", { value: 0, configurable: true });

$provide("Bun.ArrayBufferSink", ArrayBufferSink);

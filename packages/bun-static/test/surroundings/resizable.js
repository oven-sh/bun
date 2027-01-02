// Each of these sees that the buffer of src/open/probes.ts is resizable, and is the first thing to start the engine.
function plain() {
  try {
    var buffer = new ArrayBuffer(16, { maxByteLength: 1024 });
    return new Uint8Array(buffer).setFromHex("cafed00d");
  } catch (error) {
    return error.name;
  }
}
function read() {
  try {
    var buffer = new ArrayBuffer(16, { maxByteLength: 1024 });
    new Uint8Array(buffer).setFromHex("0");
  } catch (error) {
    return buffer.resizable;
  }
}
function captured() {
  try {
    var buffer = new ArrayBuffer(16, { maxByteLength: 1024 });
    new Uint8Array(buffer).setFromHex("0");
  } catch (error) {
    return [0].map(() => buffer.resizable)[0];
  }
}
function viewed() {
  try {
    var buffer = new ArrayBuffer(16, { maxByteLength: 1024 });
    return new Uint8Array(buffer).subarray().buffer.resizable;
  } catch (error) {
    return error.name;
  }
}
function tooLong() {
  try {
    var buffer = new ArrayBuffer(16, { maxByteLength: 8 });
    new Uint8Array(buffer).setFromHex("00");
  } catch (error) {
    return error instanceof RangeError;
  }
}
function replacedBetween() {
  try {
    var buffer = new ArrayBuffer(16, { maxByteLength: 1024 });
    replaceViews();
    return new Uint8Array(buffer).setFromHex("00");
  } catch (error) {
    return error.name;
  }
}
function replacedBeside() {
  try {
    var buffer = new ArrayBuffer(16, { maxByteLength: 1024 }),
      _ = replaceViews();
    return new Uint8Array(buffer).setFromHex("00");
  } catch (error) {
    return error.name;
  }
}
function usedLater() {
  try {
    var buffer = new ArrayBuffer(16, { maxByteLength: 1024 });
    return () => new Uint8Array(buffer).setFromHex("00");
  } catch (error) {
    return error.name;
  }
}
function withOffset() {
  try {
    var buffer = new ArrayBuffer(16, { maxByteLength: 1024 });
    new Uint8Array(buffer, 17).setFromHex("00");
  } catch (error) {
    return error.message.includes("byteOffset");
  }
}
function replaceViews() {
  const construct = (_, [buffer]) => ({ buffer, setFromHex: isResizable });
  globalThis.Uint8Array = new Proxy(Uint8Array, { construct });
}
function isResizable() {
  return this.buffer.resizable;
}
const CASES = [
  read,
  captured,
  viewed,
  tooLong,
  // An array of the engine's does not inherit a replaced method, so these only show that it gets no other buffer.
  () => ((Uint8Array.prototype.setFromHex = isResizable), plain() !== false),
  () => (Object.defineProperty(Uint8Array.prototype, "setFromHex", { get: () => isResizable }), plain() !== false),
  () => (replaceViews(), plain()),
  replacedBetween,
  replacedBeside,
  () => [usedLater(), replaceViews()][0](),
  withOffset,
  () => {
    const construct = (C, [, options]) => new C(options.maxByteLength / 1024);
    return ((globalThis.ArrayBuffer = new Proxy(ArrayBuffer, { construct })), plain().written === 1);
  },
  async () => (await Promise.allKeyed({ a: Promise.resolve(true) })).a,
  async () => (await Promise.allSettledKeyed({ a: Promise.reject(true) })).a.reason,
];
console.log(process.argv[2] ? await CASES[process.argv[2]]() : CASES.length);

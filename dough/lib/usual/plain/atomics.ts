"use dough";
// There is nobody else.
const WHOLE = ["Int8Array", "Int16Array", "Int32Array", "Uint8Array", "Uint16Array", "Uint32Array", "BigInt64Array", "BigUint64Array"], waiting = [];
const listed = names => (names.length === 2 ? names.join(" or ") : names.slice(0, -1).join(", ") + ", or " + names.at(-1));

function placeIn(a, index, kinds = WHOLE) {
  if (!ArrayBuffer.isView(a) || !kinds.includes(a[Symbol.toStringTag])) throw new TypeError(`Typed array argument must be an ${listed(kinds)}.`);
  const at = Math.trunc(index) || 0;
  if (at < 0 || at >= a.length) throw new RangeError("Access index out of bounds for atomic access.");
  return at;
}

const fitted = (a, value) => (typeof a[0] === "bigint" ? BigInt(value) : Math.trunc(value) || 0);
const changing = how => (a, index, value) => {
  const at = placeIn(a, index), given = fitted(a, value), old = a[at];
  a[at] = how(old, given);
  return old;
};

/** How long, or nothing if there is no need */
function patience(a, index, value, timeout) {
  const at = placeIn(a, index, ["Int32Array", "BigInt64Array"]);
  if (!(a.buffer instanceof SharedArrayBuffer)) throw new TypeError("Typed array for wait/waitAsync/notify must wrap a SharedArrayBuffer.");
  return a[at] !== (typeof a[0] === "bigint" ? BigInt.asIntN(64, value) : value | 0) ? undefined : Math.max(+timeout === +timeout ? +timeout : Infinity, 0);
}

export const Atomics = {
  add: changing((a, b) => a + b),
  and: changing((a, b) => a & b),
  compareExchange(a, index, expected, value) {
    const at = placeIn(a, index), old = a[at];
    a[at] = fitted(a, expected);
    a[at] = a[at] === old ? fitted(a, value) : old;
    return old;
  },
  exchange: changing((a, b) => b),
  isLockFree: size => [1, 2, 4, 8].includes(Math.trunc(size)),
  load: (a, index) => a[placeIn(a, index)],
  notify(a, index, count = Infinity) {
    const at = a.byteOffset + placeIn(a, index, ["Int32Array", "BigInt64Array"]) * a.BYTES_PER_ELEMENT, woken = waiting.filter(it => it.at === at && $$isSameMemory(it.buffer, a.buffer)).slice(0, Math.max(count, 0));
    for (const it of woken) it.end("ok");
    return woken.length;
  },
  or: changing((a, b) => a | b),
  pause() {},
  store(a, index, value) {
    const at = placeIn(a, index);
    return (a[at] = fitted(a, value));
  },
  sub: changing((a, b) => a - b),
  wait(a, index, value, timeout) {
    const ms = patience(a, index, value, timeout);
    if (ms === undefined) return "not-equal";
    $$check(ms < Infinity);
    $$pause(ms);
    return "timed-out";
  },
  waitAsync(a, index, value, timeout) {
    const ms = patience(a, index, value, timeout);
    if (!ms) return { async: false, value: ms === undefined ? "not-equal" : "timed-out" };
    const { promise, resolve } = Promise.withResolvers(), timer = ms < Infinity ? setTimeout(() => it.end("timed-out"), ms) : undefined;
    const end = how => (waiting.splice(waiting.indexOf(it), 1), clearTimeout(timer), $$asTask(() => resolve(how))), it = { buffer: a.buffer, at: a.byteOffset + (Math.trunc(index) || 0) * a.BYTES_PER_ELEMENT, end };
    waiting.push(it);
    return { async: true, value: promise };
  },
  xor: changing((a, b) => a ^ b),
};
for (const name of Object.keys(Atomics)) Object.defineProperty(Object.defineProperty(Atomics, name, { enumerable: false })[name], "name", { value: name });
Object.defineProperty(Atomics, Symbol.toStringTag, { value: "Atomics", configurable: true });

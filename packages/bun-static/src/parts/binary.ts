// The methods of DataView and Buffer that read or write one number, in line. numbers.h of the runtime has what these give up.

import { TAG } from "../open/image";
import { RUNTIME, SHORTCUTS } from "../runtime";
import type { Line, Need, Value, Writer } from "./emit";
import { ANY, INT, INTEGER, NUMBER } from "./flow";
import { PLACE } from "./places";

const ACCESS = /^(get|set|read|write)_(big_)?([iuf])(\d+)$/;
const [BYTES, BUFFER] = [TAG.array + 3, TAG.bytes - 1];
/** By the name of the method, its shortcut. */
export const ACCESSORS = new Map(
  SHORTCUTS.entries().flatMap(([code, shortcut]) => {
    const name = code.split(".").at(-1)!;
    return ACCESS.test(shortcut) ? [name, name.replace("UInt", "Uint")].map(name => [name, shortcut] as const) : [];
  }),
);
/** Whether only typed arrays and Buffers are likely to have that. */
export const isMethodOfViews = (key: string) => key === "subarray" || /^(read|write)/.test(ACCESSORS.get(key) ?? "");

/** With the lowest two or four bytes of the word in reverse. */
function swapped(w: Writer, word: Line, size: number) {
  const swap = (x: Line, bits: number, mask: number) => {
    const [high, low] = [w.op("ZShr", x, w.word(bits)), x].map(half => w.op("BitAnd", half, w.word(mask)));
    return w.op("BitOr", high, w.op("Shl", low, w.word(bits)));
  };
  if (size === 2) return swap(word, 8, 0xff);
  const pairs = swap(word, 8, 0xff00ff);
  return w.op("BitOr", w.op("Shl", pairs, w.word(16)), w.op("ZShr", pairs, w.word(16)));
}
function bytesOfDataView(w: Writer, self: Value, need: Need) {
  const o = w.as(self, "V");
  const word = (base: Line, offset: number) => w.load("Load w", base, offset, PLACE.fixed);
  w.needTag(self, TAG.object, need);
  need(w.op("Equal", word(o, 4), word(w.int(RUNTIME["&state.data_view_shape"]), 0)));
  const line = w.load("Load i", w.op("ZExt32", word(o, 12)), 0, PLACE.fixed);
  return (w.needTag({ type: ANY, rep: "V", line }, BYTES, need), line);
}

/** The fast path of a call of that shortcut, if it is one of these. */
export function accessOf(w: Writer, shortcut: string, self: Value, args: Value[]): ((need: Need) => Line) | undefined {
  const [, verb, big, kind, bits] = ACCESS.exec(shortcut) ?? [];
  const [ofBuffer, writes, size] = [verb === "read" || verb === "write", verb === "set" || verb === "write", +bits / 8];
  const [position, value] = verb === "write" ? [args[1], args[0]] : args;
  if (!verb || (size === 8 && kind !== "f") || !(position?.type & NUMBER) || (writes && !(value?.type & NUMBER)))
    return;
  const order = args[writes ? 2 : 1];
  const isLittle: unknown = ofBuffer || size === 1 ? !big : order ? order.constant : false;
  if (kind === "f" && isLittle === false) return;

  function read(at: Line, isLittle: boolean, need: Need): Value {
    if (kind === "f") {
      const raw = w.load(size === 4 ? "Load f" : "Load d", at, 0, PLACE.bytes);
      const line = size === 4 ? w.op("FloatToDouble", raw) : raw;
      // The box of some NaNs would be a reference.
      return (need(w.op("Equal", line, line)), { type: NUMBER, rep: "D", line });
    }
    const [isSigned, spare] = [kind === "i", w.word(32 - +bits)];
    let word = w.load(size === 4 ? "Load w" : `Load${bits}${isSigned && isLittle ? "S" : "Z"}`, at, 0, PLACE.bytes);
    if (!isLittle) word = swapped(w, word, size);
    if (!isLittle && isSigned && size < 4) word = w.op("SShr", w.op("Shl", word, spare), spare);
    return { type: INT, rep: "I", line: w.op(isSigned ? "SExt32" : "ZExt32", word) };
  }
  function write(at: Line, isLittle: boolean, need: Need) {
    need(w.isNumber(value));
    const x = w.as(value, "D");
    if (kind === "f") return w.store("Store", size === 4 ? w.op("DoubleToFloat", x) : x, at, PLACE.bytes);
    if (ofBuffer) {
      const least = kind === "i" ? -(2 ** (+bits - 1)) : 0;
      need(w.op("GreaterEqual", x, w.double(least)));
      need(w.op("LessEqual", x, w.double(least + 2 ** +bits - 1)));
    }
    const word = w.bitsOf(value, need);
    w.store(size === 4 ? "Store" : `Store${bits}`, isLittle ? word : swapped(w, word, size), at, PLACE.bytes);
  }
  return need => {
    const bytes = ofBuffer ? (w.needTag(self, BUFFER, need), w.as(self, "V")) : bytesOfDataView(w, self, need);
    const n = w.index(bytes, position, need);
    if (size > 1) w.index(bytes, { type: INT, rep: "I", line: w.op("Add", n, w.int(size - 1)) }, need);
    const at = w.op("Add", w.op("ZExt32", w.load("Load w", bytes, 8, PLACE.fixed)), n);
    const access = (isLittle: boolean) => () => {
      if (!writes) return w.as(read(at, isLittle, need), "V");
      write(at, isLittle, need);
      return ofBuffer ? w.as({ type: INTEGER, rep: "I", line: w.op("Add", n, w.int(size)) }, "V") : w.int(0);
    };
    if (typeof isLittle === "boolean") return access(isLittle)();
    const flag = w.as(order, "V");
    const isTrue = w.op("Equal", flag, w.int(3));
    if (kind === "f") return (need(isTrue), access(true)());
    // Below true are undefined, null and false.
    return (need(w.op("Below", flag, w.int(4))), w.choose(isTrue, access(true), access(false)));
  };
}

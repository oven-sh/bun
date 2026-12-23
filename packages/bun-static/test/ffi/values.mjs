import { CString, FFIType, dlopen, ptr, read } from "bun:ffi";
import { LIBC, TYPES, VALUES, outcome, through } from "./common.mjs";

for (const type of TYPES) {
  let seen;
  const bits = /^f\d/.test(type) ? type : "u64";
  const pass = through(x => (seen = x), { args: [type] }, { args: [bits] });
  const receive = through(x => (seen = x), { args: [bits] }, { args: [FFIType[type]] });
  const give = through(() => seen, { returns: type });
  for (const f of [x => (pass(x), seen), x => (receive(x), seen), x => ((seen = x), give())])
    console.log(type, VALUES.map(x => outcome(() => f(x))).join("\n  "));
  console.log(
    outcome(pass),
    outcome(() => (pass(1, 2, 3, 4, 5, 6), seen)),
  );
}

const whole = new ArrayBuffer(64);
const detached = new Uint8Array(8);
detached.buffer.transfer();
// prettier-ignore
const views = [
  whole, new Uint8Array(whole, 3), new Int16Array(whole, 2, 5), new Float64Array(whole, 8), Buffer.from(whole, 5, 9), new DataView(whole, 7, 2),
  new Uint8Array(whole, 9, 0), new DataView(whole, 64), new (class extends Uint32Array {})(whole, 4), Object.assign(new DataView(whole, 1), { ptr: 1 }),
  new BigInt64Array(whole, 16), new BigUint64Array(whole, 24, 1),
];
for (const type of ["ptr", "cstring", "function", "buffer", "buffer_length"]) {
  const pass = through(x => x, { args: [type], returns: "ptr" }, { args: ["ptr"], returns: "ptr" });
  const start = type === "buffer_length" ? 0 : ptr(whole);
  console.log(type, views.map(view => outcome(() => pass(view) - start)).join());
  const empty = [new Uint8Array(0), new Float32Array(0), detached, detached.buffer, new ArrayBuffer(0)];
  empty.push(
    new Uint8Array(new ArrayBuffer(0)),
    new DataView(new ArrayBuffer(0)),
    Buffer.alloc(0),
    Buffer.from(""),
    new TextEncoder().encode(""),
  );
  console.log(
    [...empty, Object.assign(new ArrayBuffer(2), { x: 1 }), 1, null, "", {}].map(x => outcome(() => !!pass(x))).join(),
  );
}
console.log(
  views
    .map(
      view => view.byteLength && [ptr(view), ptr(view, 1), ptr(view, 1.9), ptr(view, null)].map(at => at - ptr(whole)),
    )
    .join(" "),
);

const bytes = new Uint8Array(whole).map((_, n) => n * 37 + 200);
for (const name in read)
  for (const at of [ptr(bytes, 8), BigInt(ptr(bytes, 9)), ptr(bytes, 8) + 0.5])
    console.log(
      name,
      outcome(() => [undefined, null, 0, 1, -3, 2.7].map(offset => read[name](at, offset))),
    );

const same = through(x => x, { args: ["cstring"], returns: "cstring" });
const texts = [
  "",
  "a",
  "é",
  "日本語",
  "a\0b",
  "😀",
  "\ud800",
  "x\udc00y",
  "x".repeat(255),
  "y".repeat(256),
  "é".repeat(300) + "z",
];
for (const text of texts) console.log(outcome(() => same(text)));
const joined = through((...all) => all.join(), { args: Array(4).fill("cstring"), returns: "cstring" });
for (let n = 60; n < 130; n += 4) console.log(joined("a".repeat(n - 1), null, "b".repeat(n), "c".repeat(n)));

let seed = 1;
const PIECES = [0x41, 0x80, 0xbf, 0xc2, 0xe0, 0xed, 0xa0, 0xef, 0xbb, 0xf0, 0x90, 0xf4, 0xff];
for (let n = 0; n < 300; n++) {
  const text = new Uint8Array((n % 40) + 2).map(() => PIECES[(seed = (seed * 48271) % 2147483647) % PIECES.length]);
  text[text.length - 1] = 0;
  console.log(
    outcome(() => [same(text), CString(ptr(text)), new CString(ptr(text), 1), new CString(ptr(text), 0, text.length)]),
  );
}
const hello = Buffer.from("\ufeffhello\0");
for (const offset of [undefined, "", NaN, false, 3, 4.5])
  console.log(
    outcome(() => [undefined, null, "2", 2, 2.5, 2n, 2 ** 53].map(length => new CString(ptr(hello), offset, length))),
  );
console.log(
  outcome(() => [
    CString(),
    new CString(0),
    new CString(null),
    new CString(BigInt(ptr(hello))),
    typeof new CString(ptr(hello)),
    new CString(ptr(hello)).length,
  ]),
);

const { snprintf } = dlopen(LIBC, {
  snprintf: {
    args: ["buffer", "buffer_length", "cstring", ...Array(10).fill(["i32", "cstring"]).flat()],
    returns: "i32",
  },
}).symbols;
const out = Buffer.alloc(200);
const count = snprintf(out, out, "%d%s ".repeat(10), ...Array.from("abcdefghij", (c, n) => [-n, c]).flat());
console.log(out.toString("latin1", 0, count));

// The properties of a view do not tell where its bytes are.
{
  const [address, size] = ["ptr", "buffer_length"].map(type =>
    through(x => x, { args: [type], returns: "ptr" }, { args: ["ptr"], returns: "ptr" }),
  );
  const buffer = new (class extends ArrayBuffer {
    detached = true;
    byteLength = 0;
  })(64);
  for (const View of [DataView, Int16Array]) {
    const view = new (class extends View {
      buffer = "own";
      byteOffset = 1;
      byteLength = 2;
      length = 0;
    })(buffer, 16, 4);
    for (const prototype of [View.prototype, null]) {
      Object.setPrototypeOf(view, prototype);
      console.log(address(view) - address(buffer), ptr(view) - ptr(buffer), size(view));
    }
  }
}

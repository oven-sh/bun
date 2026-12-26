import { opaque, see } from "./common.js";

for (const text of [
  "0o7753726505016663551",
  "0x20000000000001000000001",
  "0x" + "0".repeat(300) + "1",
  "0b12",
  "+1e+2",
  " 1e-2-3",
  "+-1",
])
  see(() => [Number(opaque(text)), parseFloat(opaque(text))]);
see(() => {
  let sum = 0;
  for (let rest = opaque("+1").repeat(4e5); rest; rest = rest.slice(2)) sum += parseFloat(rest);
  return sum;
});
see(() => "".repeat(opaque("Infinity")));
// A long part of a wide string stays in UTF-16.
see(() => Date.parse(opaque("\u3042February 29, 1940 01:31:54.550").slice(1)));
see(() => [String.raw({ raw: new Set(["a"]) }), String.raw({ raw: opaque("abc") }, 1)]);
for (const result of [7, undefined])
  see(() =>
    JSON.parse(opaque('{"a":0,"b":1}'), function (key, value) {
      return key ? (Object.freeze(this), result) : value;
    }),
  );

for (const [offset, length] of [
  [5, 0],
  [-1, 0],
  [4.5, 0],
  [1, 4],
  [1.5, 2],
  [NaN, -1],
])
  see(() => Buffer.from(new ArrayBuffer(4), offset, length).length);
see(() => Buffer.from({ valueOf: () => opaque("ff") }, "hex").join());
see(() => Buffer.from({ [Symbol.toPrimitive]: hint => hint }).join());
see(() => Buffer.from({ length: "2" }).length + Buffer.from(new DataView(new ArrayBuffer(2))).length);
see(() => Buffer.from({ type: "Buffer", data: opaque("12") }).join());
see(() => Buffer.from({ type: "Buffer", data: [1, 2] }).join());
see(() => Buffer.from(x => x).join());
see(() => Buffer.from("a").indexOf(opaque("a"), 0, "nope"));
see(() => Buffer.from("a").includes(null));
see(() => Buffer.byteLength(opaque("ab"), ["hex"]) + Buffer.alloc(2, opaque("ab"), ["hex"]).join());

const decoder = new TextDecoder("utf-8", { fatal: true });
for (const bytes of [[255], [0xef, 0xbb, 0xbf, 97]])
  see(() => decoder.decode(new Uint8Array(bytes), { stream: true }).length);
see(() => "" + new URLSearchParams([opaque("ab")]));
see(() => "" + new URLSearchParams([{ length: 2 }]));
see(() => Buffer.from({ type: "Buffer", data: Intl.supportedValuesOf(opaque("calendar")) }).length);
see(() => Buffer.alloc(4, opaque("a"), {}));

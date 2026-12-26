import { deserialize, serialize } from "bun:jsc";
import { parse } from "node:url";
import { opaque, see } from "./common.js";

for (const list of [
  new Proxy([opaque("a")], {}),
  deserialize(serialize([1])),
  Object.defineProperty([1, 2], 1, { get: () => 3 }),
]) {
  see(() =>
    JSON.stringify(list, function (key, value) {
      return key ? this === list : value;
    }),
  );
  list[0] = list;
  see(() => JSON.stringify(list, null, 1));
  see(() => list.toLocaleString());
}
see(() =>
  JSON.stringify(
    { k1: 1, k63: 2, k64: 3, k99999: 4 },
    Array.from({ length: 4e5 }, (_, n) => "k" + (n % 2e5)),
  ),
);
see(() => "a".search(Object.defineProperty(/a/, "lastIndex", { value: 1, writable: false })));

see(() => [delete {}.lastIndex, delete [].lastIndex]);
see(() => delete /a/.lastIndex);
see(() => ["a+\xe9.example", "*.\xe9.example"].map(host => parse(opaque("http://") + host).host));
see(() =>
  new Intl.DateTimeFormat("en", { timeZone: "UTC" }).format(Object.assign(new Date(1e12), { valueOf: () => 1e9 })),
);
see(() => [new Intl.Locale("iw").language, (12345).toLocaleString("en-US-posix")]);

see(() => JSON.stringify(Object.assign([opaque("a")], { 140000: 5 })).length);

see(() => Object.assign(new Date(1e12), { getTime: () => 5 }).toLocaleDateString("en-GB", { timeZone: "UTC" }));

see(() =>
  Object.entries(
    new URLSearchParams(opaque("a=1&a=2&a=3&") + Array.from({ length: 2e5 }, (_, n) => "k" + n).join("&")).toJSON(),
  ).slice(0, 2),
);

see(() => JSON.stringify([1], null, deserialize(serialize(Object(2)))));

const emptied = new Uint8Array(2);
emptied.buffer.transfer();
see(() => Buffer.from(emptied));
see(() => Buffer.concat([emptied]));
see(() => Buffer.alloc(8).readIntLE(0, Object.create(null)));
see(() => new TextDecoder().decode(deserialize(serialize({}))));
see(() => [...new Intl.Segmenter("en", opaque("word")).segment("a b")].length);
for (const columns of [1e100, Infinity]) see(() => Bun.wrapAnsi(" a ", columns));
const scattered = Object.assign([opaque("a").length], { a: 1, 140000: 7 });
see(() => Buffer.from(scattered).lastIndexOf(7));
see(() => Buffer.from({ type: "Buffer", data: scattered }).lastIndexOf(7));

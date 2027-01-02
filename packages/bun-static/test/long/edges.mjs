// What has a limit of its own below that of strings and views. The length is above 2^30.

import { createCipheriv } from "node:crypto";
import { gzipSync } from "node:zlib";
import { check, made, n, show } from "./subject.mjs";

const counted = length => {
  const bytes = new Uint8Array(length).fill(7);
  return ((bytes[1] = 9), (bytes[length - 2] = 3), bytes);
};
const ends = view => view.length + ":" + view.subarray(0, 3).join() + ":" + view.subarray(-3).join();

check("descriptor", () => JSON.stringify(Object.getOwnPropertyDescriptor(counted(n), n - 2)));
check("filter", () => ends(counted(2 ** 29 + 9).filter(x => x !== 9)));
check("sort", () => ends(counted(2 ** 28 + 9).sort((a, b) => a - b)));
check("widen", () => ends(new Uint16Array(counted(n))));
check("apply", () => String.fromCharCode.apply(null, counted(n)));
check("blob", () => new Blob(Array(4).fill(counted(n))).size);
check("encode", () => ends(new TextEncoder().encode("\xe9".repeat(n))));
check("encodeInto", () => JSON.stringify(new TextEncoder().encodeInto("\xe9".repeat(n), new Uint8Array(n))));
check("gzip", () => gzipSync("\xe9".repeat(n), { level: 1 }).subarray(-8).join());
check("cipher", () =>
  show(createCipheriv("aes-128-ctr", Buffer.alloc(16), Buffer.alloc(16)).update(made(6e8), "latin1", "latin1")),
);
check("wrapper", () => {
  const [o, few] = [Object(made(n)), Object(made(2 ** 20 + 9))];
  const last = x => JSON.stringify(Object.getOwnPropertyDescriptor(x, x.length - 2));
  return [
    o[0],
    o[n - 2],
    o[n],
    o["01"],
    n - 1 in o,
    n in o,
    last(o),
    Reflect.set(o, 3, "a"),
    last(few),
    Object.keys(few).slice(-3),
    last(few),
  ].join();
});
check("case", () => show(made(n).toLocaleUpperCase("tr")));
check("case-longer", () => show("\xdf".repeat(n / 2).toLocaleUpperCase("tr")));
check("compare", () => (made(6e8) + "\u3042").localeCompare("b") + " " + "\u3042".localeCompare(made(6e8)));
check("words", () => [...new Intl.Segmenter("en", { granularity: "word" }).segment(made(n))].length);
check("list", () => show(new Intl.ListFormat("en").format([made(n), "a"])));
check("query", () => new URLSearchParams("x".repeat(2 ** 31 - 1)).size);

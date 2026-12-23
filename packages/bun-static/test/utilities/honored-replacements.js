// Bun calls these, since the program has passed the object in or since the module is written in JavaScript.
import { AsyncLocalStorage } from "node:async_hooks";
import { addAbortListener, once } from "node:events";
import fs from "node:fs";
import { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { urlToHttpOptions } from "node:url";
import { callbackify } from "node:util";
import { checkpoint, log } from "../system/common.js";

async function replacing(o, key, wrap, use) {
  const original = Object.getOwnPropertyDescriptor(o, key);
  const field = original.get ? "get" : "value";
  Object.defineProperty(o, key, { ...original, [field]: wrap(original[field]) });
  const result = await use();
  Object.defineProperty(o, key, original);
  return result;
}
const iterating = (C, item, use) => replacing(C.prototype, Symbol.iterator, () => () => [item].values(), use);
async function calls(o, key, use) {
  let isCalled = false;
  const wrap = original =>
    function (...args) {
      return ((isCalled = true), original.apply(this, args));
    };
  await replacing(o, key, wrap, () => void use());
  return isCalled;
}

const [map, set] = [new Map([["a", "b"]]), new Set(["a"])];
log(await iterating(Map, ["x", "y"], () => new Headers(map)));
log(await iterating(Map, ["x", "y"], () => new Request("http://a/", { headers: map }).headers));
log(await iterating(URLSearchParams, ["x", "y"], () => new Headers(new URLSearchParams("a=b"))));
log(await iterating(Set, "x", () => ReadableStream.from(set).getReader().read()));
log(await iterating(Set, "x", () => new Intl.ListFormat("en").format(set)));
log(await iterating(Set, "x", () => Readable.from(set).toArray()));
log(await iterating(Set, "x", () => fs.promises.writeFile("file", set)), fs.readFileSync("file", "utf8"));
log(await iterating(Set, "x", () => new AsyncLocalStorage().run(1, Array.from.bind(Array, set))));

const { signal } = new AbortController();
log(await calls(EventTarget.prototype, "addEventListener", () => once(new EventTarget(), "event")));
log(await calls(EventTarget.prototype, "addEventListener", () => addAbortListener(signal, () => {})));
log(await calls(EventTarget.prototype, "addEventListener", () => sleep(1, 0, { signal })));
log(await calls(Promise.prototype, "then", () => callbackify(async () => {})(() => {})));
log(
  await calls(Set.prototype, Symbol.iterator, () => new Headers(map).forEach(Array.from.bind(Array, set, undefined))),
);
const hostnameOf = () => urlToHttpOptions(new URL("http://a/")).hostname;
log(await replacing(URL.prototype, "hostname", () => () => "replaced", hostnameOf));
checkpoint();

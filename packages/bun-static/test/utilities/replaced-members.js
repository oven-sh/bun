// Bun's native code does not call what the program stores in a built-in.
// It needs no engine.
import { createHash } from "node:crypto";
import fs from "node:fs";
import { checkpoint, log } from "../system/common.js";

async function useHost() {
  const headers = new Headers({ a: " b " });
  headers.append("a", "c");
  fs.writeFileSync("file", "text");
  const form = new FormData();
  form.append("a", "b");
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal]);
  signal.addEventListener("abort", () => {}, { once: true });
  controller.abort();
  return [
    signal.aborted,
    headers.get("A"),
    await new Response(new Blob(["a", "b"])).text(),
    (await new Response(form).formData()).get("a"),
    new Request("http://a/b/../c").url,
    fs.readFileSync("file", "utf8"),
    await Bun.file("file").text(),
    createHash("MD5").update("a").digest("hex"),
    `${Bun.spawnSync(["echo", "a"]).stdout}`,
    new Bun.Glob("*.js").match("a.js"),
  ];
}
log(await useHost());
const members = [
  [Array.prototype, "at push pop map filter includes join slice splice some every find indexOf"],
  [String.prototype, "slice split includes toLowerCase startsWith replace trim"],
  [RegExp.prototype, "exec test"],
  [Map.prototype, "get set has delete"],
  [Set.prototype, "add has delete"],
  [Object, "keys assign hasOwn defineProperty getPrototypeOf entries create"],
  [Array, "isArray from"],
  [Number, "isInteger isSafeInteger isFinite"],
  [Buffer, "from concat allocUnsafe byteLength"],
  [URL, "parse"],
  [globalThis, "Map Uint8Array Int32Array Object Array"],
];
for (const [holder, keys] of members) {
  if (holder === Object) checkpoint();
  for (const key of keys.split(" ")) {
    const original = holder[key];
    let calls = 0;
    const replacement = (holder[key] = () => void calls++);
    const results = await useHost();
    const isSeen = holder[key] === replacement;
    holder[key] = original;
    log(key, calls, isSeen, results);
  }
}

// Finds own properties that a built-in has only in a static program: bun test/surface.ts [flags of cli.ts]
//
// A host cuts off the prototype of a value before it gives that to a context of node:vm. If Bun's value holds no other object,
// that is enough, so a static one that does leads the context to the main realm. This compares all that the roots lead to.

import { writeFileSync } from "node:fs";
import { build, run, scratch } from "./fuzzers/parts/batch";

const MODULES = [
  ..."vm fs util path url querystring events crypto zlib stream string_decoder async_hooks assert v8 os".split(" "),
  ..."buffer child_process dns http https net perf_hooks readline timers tls tty".split(" "),
];
const INSTANCES =
  `[1, "a", 2]; "abab"; (1.5); new Map([["a", 1]]); new Set(["a"]); new WeakMap(); new WeakSet(); new Date(0); /a|b/g; Promise.resolve(1); ["a", 1].values();
  new Uint8Array(8); new ArrayBuffer(8); new DataView(new ArrayBuffer(16)); Buffer.from("abcdefgh"); new URLSearchParams("a=1"); new Headers({ a: "1" }); new TextEncoder();
  new TextDecoder(); new EventTarget(); new AbortController(); new Blob(["ab"]); new events(); new string_decoder.StringDecoder(); crypto.createHash("sha1");
  crypto.createHmac("sha256", "a"); new async_hooks.AsyncLocalStorage(); new async_hooks.AsyncResource("a"); new Intl.ListFormat("en"); new Intl.NumberFormat("en");
  new Intl.Collator("en"); new Intl.Segmenter("en"); new DisposableStack(); new AsyncDisposableStack(); new Bun.CryptoHasher("md5")`.split(
    /;\s+/,
  );
const MADE =
  `util.promisify(() => {}); util.callbackify(async () => {}); util.deprecate(() => {}, ""); util.debuglog("a"); (() => {}).bind();
  async_hooks.AsyncResource.bind(() => {}); async_hooks.AsyncLocalStorage.snapshot(); async_hooks.AsyncLocalStorage.bind(() => {});
  Promise.withResolvers(); Proxy.revocable({}, {}); new Intl.Segmenter().segment("a"); new Intl.Segmenter().segment("a")[Symbol.iterator]();
  new Intl.Collator().compare; new Intl.NumberFormat().format; new Intl.DateTimeFormat().format; "a".matchAll(/a/g); [1].values().map(x => x);
  new Map().keys(); new Headers().keys(); new URLSearchParams().keys(); (function* () {})(); (async function* () {})(); new Error(); new DOMException();
  new URL("a:b"); new Response("a"); new Request("http://a"); new Event("a"); AbortSignal.abort(); new ReadableStream(); new ReadableStream().getReader();
  new WritableStream(); new TransformStream(); new WeakRef({}); setTimeout(() => {}); setImmediate(() => {}); fs.statSync("/")`.split(
    /;\s+/,
  );

declare const vm: typeof import("node:vm");
function crawl(roots: [string, () => any][]) {
  const leaks = vm.runInNewContext("f => !!Reflect.getPrototypeOf(f) || !!f.prototype || !!f.constructor");
  const work = roots.map(([name, make]) => [name, make(), 0] as const);
  for (const [path, o, depth] of work) {
    if (Object(o) !== o || (depth && o === globalThis)) continue;
    const keys = Reflect.ownKeys(o).filter(key => {
      const { value, get, set } = Reflect.getOwnPropertyDescriptor(o, key) ?? {};
      const held = value ?? get ?? set;
      if (depth < 3 && key !== "constructor")
        work.push([`${path}.${String(key)}${get ? "!" : ""}`, held, depth + 1] as any);
      return Object(held) === held;
    });
    // What a context sees of a function need not be what the program does.
    const prototype = Reflect.getPrototypeOf(o);
    if (!keys.length && typeof o === "function" && o !== Function.prototype && Reflect.setPrototypeOf(o, null)) {
      const isOpen = leaks(o);
      Reflect.setPrototypeOf(o, prototype);
      if (isOpen) keys.push("more for a context");
    }
    console.log(`${path}\t${keys.map(String)}`);
  }
}
const globals = Object.getOwnPropertyNames(globalThis).filter(
  name => /^\w+$/.test(name) && !/^(global|globalThis|self|eval|ShadowRealm)$/.test(name),
);
const roots = [...new Set([...MODULES, ...globals, ...INSTANCES, ...MADE])];
using directory = scratch();
const [source, exe] = ["main.mjs", "exe"].map(directory.file);
writeFileSync(
  source,
  MODULES.map(name => `import ${name} from "node:${name}";\n`).join("") +
    `(${crawl})([${roots.map(code => `[${JSON.stringify(code)}, () => { try { return ${code}; } catch {} }]`)}]);`,
);
const error = await build(source, exe, process.argv.slice(2));
if (error) throw new Error(error);
async function surfaceOf(...cmd: string[]) {
  const { out, errors, code } = await run(cmd);
  if (code) throw new Error(errors);
  return new Map(out.split("\n").map(line => line.split("\t") as [string, string]));
}
const [expected, actual] = [await surfaceOf(process.execPath, source), await surfaceOf(exe)];
// That is "assert" itself here, and crosses as the engine's own.
actual.delete("assert.ok");
const bare = [...actual].filter(([path]) => expected.get(path) === "");
for (const [path, keys] of bare) if (keys) (console.log(`${path} holds ${keys}`), (process.exitCode = 1));
console.log(`${bare.length} values hold no object in Bun`);

// Finds the ways in which a built-in makes one object reachable by two expressions, and checks that the sharing analysis knows each.
//
//   <bun> test/aot/check-aliases-of-built-ins.ts --table <aot_builtin_table.json> --out <folder> [--only <regex of paths>]
//     [--seed 1] [--tries 600] [--most 48] [--jobs 4] [--on-thread] [--switch <of --aot-testing>]
//
// Each built-in is first called from source, with random operands. Each alias that shows up becomes a compiled program of its own,
// which stores a Map through one expression and has a thread write to it through the other. It counts as known only if that write
// arrives, and the Map is not shared in the same program without it.
// With --switch ReportNoAccessAsShared every program that counts has to fail. Run it where stray files and sockets do no harm.
// It exits with 1 if a program failed, and with 2 if nothing counted, a search crashed or an alias shows only from source.
// The other counts say what was not checked, and log.txt names each.
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs, types } from "node:util";

const { values: options } = parseArgs({
  options: {
    table: { type: "string" },
    out: { type: "string" },
    only: { type: "string", default: "" },
    seed: { type: "string", default: "1" },
    tries: { type: "string", default: "600" },
    most: { type: "string", default: "48" },
    jobs: { type: "string", default: "4" },
    "on-thread": { type: "boolean" },
    switch: { type: "string", multiple: true, default: [] },
    explore: { type: "string" },
  },
});

const anyOf = (words: string) => new RegExp(`^(${words.trim().replace(/\s+/g, "|")})(?![\\w/])`);
const harmful = anyOf(String.raw`
  alert confirm prompt eval Worker WebSocket Atomics.wait bun:(ffi|jsc|test\S*) node:(child_process|cluster|dns\S*|fs\S*|inspector\S*|os.setPriority)
  Bun.(\$|FFI|RedisClient|S3Client|SQL|Terminal|WebView|build|connect|cron|dns|generateHeapSnapshot|listen|mmap|openInEditor|redis|s3|secrets)
  Bun.(serve|spawn\w*|sql|udpSocket|unsafe) process.(_\w+|abort|chdir|dlopen|execve|exit|initgroups|kill|reallyExit|report|set\w+|umask)`);
const classesOfEngine = anyOf(String.raw`
  Object Arguments \w*(Array|Buffer|Function|Generator|Stack) (Weak)?(Map|Set|Ref) DataView Date Error Promise RegExp String Iterator
  Intl Temporal WebAssembly`);
// Most of their functions have no rows.
const libraryModules = anyOf(
  `node:(assert|async_hooks|buffer|events|path|querystring|stream|timers|timers/promises|url|util)`,
);

// In an operand, each @ is a new object with a name. `seen` has what its code was last called with.
const note = "seen.self = this; seen.a = a; seen.b = b; seen.c = c; seen.d = d; seen.e = e;";
const spy = (result: string) => `function (a, b, c, d, e) { ${note} return ${result}; }`;
const stream = "new ReadableStream({ start(c) { c.enqueue(@); c.close(); } })";
const wasm = "new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 5, 3, 1, 0, 1, 7, 5, 1, 1, 97, 2, 0])";
const primitives = [
  ...`undefined null true 0 0 1 1 2 -1 1n`.split(" "),
  ...`a a a aa 0 en gzip sha1 SHA-256 raw PT1H UTC day 1.0.0 number externref 2020-01-01 2020-01-01T00:00Z[UTC] 10:00 a=1 data:,[[]] file:///a <a/>`
    .split(" ")
    .concat(`{"a":[{}]}`, "{a: &x [1], b: *x}")
    .map(text => JSON.stringify(text)),
];
const functions = [
  ...["@", "@", "a", "true", "false", "[@]", `"a"`, "Promise.resolve(@)"].map(spy),
  `function () { throw @; }`,
];
const objects = [
  ...String.raw`{ a: @ }
    { a: @, b: { a: @ }, 0: @ }
    [@, @]
    [@, @]
    [[@], [[@]]]
    [["a", @]]
    [[@, @]]
    ["a"]
    { length: 2, 0: @, 1: @ }
    { length: 1, 0: @, [Symbol.isConcatSpreadable]: true }
    Object.setPrototypeOf([, @], [@])
    Object.assign([@], { constructor: { [Symbol.species]: ${spy("@")} } })
    (x => ({ a: x, b: x }))(@)
    { __proto__: { a: @ } }
    { __proto__: @ }
    new (class { a() {} })()
    class { constructor(a, b, c, d, e) { ${note} } static a = @; }
    { get a() { seen.self = this; return @; }, set a(a) { seen.self = this; seen.a = a; } }
    { get a() { throw @; }, toString() { throw @; } }
    { a: { value: @, enumerable: true } }
    { toString: ${spy(`"a"`)}, valueOf: ${spy("1")}, toLocaleString: ${spy("@")}, toJSON: ${spy("@")} }
    { [Symbol.for("nodejs.util.inspect.custom")]: ${spy("@")} }
    { then(a) { seen.self = this; a(@); } }
    { [Symbol.dispose]: ${spy("@")} }
    { size: 1, has: ${spy("true")}, keys: () => [@].values() }
    new Proxy({ a: @ }, {})
    new Map([[@, @]])
    new Set([@])
    [@].values()
    (function* () { yield @; })()
    (async function* () { yield @; })()
    (function () { return arguments; })(@)
    Promise.resolve(@)
    Promise.reject(@)
    [Promise.resolve(@), Promise.reject(@)]
    [Promise.reject(@)]
    new Error("a", { cause: @ })
    /(?<a>a)/d
    /(?<a>a)/dg
    Object.assign(/a/, { exec: () => ({ 0: "a", 1: @, length: 2, index: 0, groups: @ }) })
    new Date(0)
    new String("a")
    new ArrayBuffer(16)
    new SharedArrayBuffer(16)
    new Uint8Array(16)
    new Int32Array(4)
    Buffer.alloc(16)
    new DataView(new ArrayBuffer(16))
    [new Uint8Array(16)]
    [Buffer.alloc(16)]
    [new ArrayBuffer(16)]
    ${wasm}
    new WebAssembly.Module(${wasm})
    Bun.gzipSync("a")
    new Blob(["[[]]"])
    new File(["a"], "a")
    new Blob(["[[]]"]).stream()
    ${stream}
    new WritableStream({ write: ${spy("0")} })
    new TransformStream()
    new Headers({ a: "b" })
    new Request("data:,a")
    new Response("[[]]")
    new URL("file:///a")
    new Bun.Cookie("a", "b")
    new AbortController().signal
    AbortSignal.abort(@)
    [AbortSignal.abort(@)]
    new Event("a")
    new Intl.Locale("en")
    Temporal.Duration.from("PT1H")
    Temporal.Now.zonedDateTimeISO()`.split(/\n\s*/),
  ...["Uint8Array", "ArrayBuffer"].map(
    name => `new ReadableStream({ start(c) { c.enqueue(seen.chunk = new ${name}(8)); c.close(); } })`,
  ),
];

// Any other class is constructed with operands that are found to work.
const receivers: Record<string, string[]> = {
  "%ArrayIterator%": ["[@].values()", "[@].entries()"],
  "%AsyncGenerator%": ["(async function* () { try { seen.a = yield @; } catch (b) { seen.b = b; } return @; })()"],
  "%AsyncIterator%": [...functions, "async () => { throw @; }", `() => ({ then(a, b) { b(@); } })`].map(
    method => `{ __proto__: Object.getPrototypeOf(async function* () {}).prototype, return: ${method} }`,
  ),
  "%Dirent%": [`process.getBuiltinModule("fs").readdirSync(".", { withFileTypes: true })[0]`],
  "%FormDataIterator%": [`(it => (it.set("a", new Blob([])), it.entries()))(new FormData())`],
  "%HTTPServer%": [`Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: ${spy(`new Response("a")`)} })`],
  "%ReadableStreamAsyncIterator%": [`${stream}.values()`],
  "%WrapForValidIterator%": [`Iterator.from({ next: ${spy("@")}, return: ${spy("@")} })`],
  "%FileSink%": [`Bun.file("b").writer()`],
  "%Generator%": ["(function* () { try { seen.a = yield @; } catch (b) { seen.b = b; } return @; })()"],
  "%HeadersIterator%": [`new Headers({ a: "b" }).entries()`],
  "%Immediate%": [`setImmediate(${spy("0")}, @)`],
  "%IntlSegmentIterator%": [`new Intl.Segmenter().segment("a")[Symbol.iterator]()`],
  "%IntlSegments%": [`new Intl.Segmenter().segment("a")`],
  "%IteratorHelper%": ["[@].values().take(1)"],
  "%MapIterator%": ["new Map([[@, @]]).entries()"],
  "%RegExpStringIterator%": [`"aa".matchAll(/(?<a>a)/dg)`],
  "%SetIterator%": ["new Set([@]).entries()"],
  "%Stats%": [`await Bun.file("a").stat()`],
  "%StringIterator%": [`"a"[Symbol.iterator]()`],
  "%Timeout%": [`setTimeout(${spy("0")}, 0, @)`],
  "%TypedArray%": ["new Uint8Array(4)", "Buffer.alloc(4)", "new (class extends Uint8Array {})(4)"],
  "%URLSearchParamsIterator%": [`new URLSearchParams("a=b").entries()`],
  AbortSignal: ["AbortSignal.abort(@)", "AbortSignal.abort()", "new AbortController().signal"],
  Array: ["[@, @]", "[[@], @]", "(class extends Array {}).of(@, @)"],
  BigInt: ["1n"],
  Buffer: ["Buffer.alloc(16)"],
  Crypto: ["crypto"],
  Function: functions,
  Iterator: ["[@, @].values()", "(function* () { yield @; })()"],
  Map: [`new Map([["a", @], [@, @]])`],
  MessagePort: ["new MessageChannel().port1"],
  Object: objects,
  Performance: ["performance"],
  PerformanceEntry: [`performance.mark("a", { detail: @ })`],
  Promise: ["Promise.resolve(@)", "Promise.reject(@)"],
  ReadableStream: [stream, ...objects.slice(-2)],
  ReadableStreamDefaultReader: [`${stream}.getReader()`],
  RegExp: objects.filter(text => /\/\(\?<|exec:/.test(text)),
  Set: ["new Set([@, @])"],
  String: [`"aa"`],
  SubtleCrypto: ["crypto.subtle"],
  Symbol: ["Symbol()"],
  ...Object.fromEntries(
    ["Date", "DateTime", "MonthDay", "YearMonth"].map(name => [
      `Temporal.Plain${name}`,
      [`Temporal.Plain${name}.from("2020-01-01")`],
    ]),
  ),
  "Intl.DisplayNames": [`new Intl.DisplayNames("en", { type: "language" })`],
  PerformanceMeasure: [`performance.measure("a", { start: 0, detail: @ })`],
  PerformanceTiming: ["performance.timing"],
  ReadableStreamBYOBReader: [
    `new ReadableStream({ type: "bytes", start: c => c.enqueue(new Uint8Array(8)) }).getReader({ mode: "byob" })`,
  ],
  ReadableStreamDefaultController: ["(seen.stream = new ReadableStream({ start: c => void (seen.c = c) }), seen.c)"],
  ResolveMessage: [`await Bun.resolve("./none", "/").catch(error => error)`],
  "Temporal.ZonedDateTime": ["Temporal.Now.zonedDateTimeISO()"],
  "WebAssembly.Global": [`new WebAssembly.Global({ value: "externref", mutable: true }, @)`],
  "WebAssembly.Memory": ["new WebAssembly.Memory({ initial: 1, maximum: 4 })"],
  "WebAssembly.Table": [`new WebAssembly.Table({ element: "externref", initial: 1 }, @)`],
};

// For what has no row in that file, needs fitting operands or two steps, or is harmful with others. Each # is a random operand.
// None awaits its result, or a reason could pass for what the call throws.
const served = `Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json([[]]) }).url.href`;
const recipes = `
  new Thread(#0, #1).join()
  new Thread(#0, #1).asyncJoin()
  new Lock().hold(#0)
  new Lock().asyncHold(#0)
  (it => (it.value = #0, it.value))(new ThreadLocal())
  [Atomics.exchange(#0, "a", #1), Atomics.load(#0, "a")]
  Atomics.compareExchange(#0, "a", #0.a, #1)
  fetch("data:,[[]]", #0)
  (await fetch("data:,[[]]", #0)).json()
  fetch(${served}, #0)
  new Response(#0, #1).bytes()
  new Response(#0).arrayBuffer()
  new Response(#0).blob()
  new Blob(#0).bytes()
  Bun.dns.lookup("127.0.0.1", #0)
  WebAssembly.compile(${wasm}, #0)
  Bun.spawn(["true"], #0)
  Bun.spawnSync(["true"], #0)
  Object.assign(setTimeout(#0, 0, #1), { _onTimeout: #2 })
  (it => (it._onTimeout = #0, it))(setTimeout(() => {}, 0, #1))
  (it => (it._repeat = it._idleTimeout = #1, it.refresh()))(setTimeout(#0, 0))
  new WeakMap([[#0, #1]]).get(#0)
  (it => (it.use(#0), it.adopt(#1, #2), it.move().dispose()))(new DisposableStack())
  (it => (it.abort(#0), it.signal))(new AbortController())
  (it => (it.addEventListener("a", #0), it.dispatchEvent(new CustomEvent("a", #1))))(new EventTarget())
  (performance.mark("a", #0), performance.getEntries().at(-1))
  (it => (it.next(), it.next(#1), it.return(#1)))((function* () { seen.b = yield* #0; })())
  (tag => new WebAssembly.Exception(tag, [#0]).getArg(tag, 0))(new WebAssembly.Tag({ parameters: ["externref"] }))
  #0.bind(#1, #2)(#1)
  new (#0.bind(#1, #2))()
  ({ ...#0 })
  [...#0]
  (({ b, ...rest }) => rest)(#0)
  #0 instanceof #1
  new (class extends #0 {})(#1)
  (() => { using a = #0, b = { [Symbol.dispose]() { throw #1; } }; throw #2; })()
  (async () => { for await (const a of #0) return a; })()
  (async () => await #0)()`
  .trim()
  .split(/\n\s*/);

type Target = {
  path: string;
  mode: "Call" | "Construct" | "Get" | "Set" | "Recipe";
  arity: number;
  isOfEngine: boolean;
};
type Call = { receiver?: string; borrows?: boolean; operands: string[] };
type Alias = Record<"head" | "call" | "first" | "second" | "kind", string> & {
  firstIsEarlier: boolean;
  isOfHost: boolean;
};

const modulePath = /^(node|bun):[\w/]+/;
const spell = (path: string) => path.replace(modulePath, "library").replace("%TypedArray%", "Uint8Array");
const partsOf = (path: string) => /^(.*)\.prototype([.[].*)$/.exec(path)?.slice(1) ?? [];
const attempt = (call: string, n: string) =>
  `let result${n}, thrown${n}; try { result${n} = ${call}; } catch (error) { thrown${n} = error; }`;

function write({ path, mode }: Target, { receiver, borrows, operands }: Call) {
  const origins = new Map([["seen", "seen"]]);
  let head = "const seen = {};";
  function declare(name: string, text: string) {
    let marks = 0;
    const filled = text.replace(/@/g, () => {
      const mark = `${name}_${marks++}`;
      head += ` const ${mark} = { n: ${marks} };`;
      origins.set(mark, text);
      return mark;
    });
    head += ` const ${name} = ${filled};\n`;
    origins.set(name, text);
    return name;
  }
  if (receiver) declare("that", receiver);
  const list = operands.map((text, i) => (primitives.includes(text) ? text : declare("$" + i, text)));
  const callee = receiver && !borrows ? "that" + partsOf(path)[1] : spell(path);
  const call = borrows
    ? `${callee}.call(${["that", ...list]})`
    : {
        Call: `${callee}(${list})`,
        Construct: `new ${callee}(${list})`,
        Recipe: path.replace(/#(\d)/g, (_, i) => `(${list[i]})`),
        Get: callee,
        Set: `void (${callee} = ${list[0]})`,
      }[mode];
  return { head, call, origins };
}

async function explore(target: Target) {
  process.on("uncaughtException", () => {}).on("unhandledRejection", () => {});
  const library = modulePath.test(target.path) && require(modulePath.exec(target.path)![0]);
  let state = Bun.hash.crc32(options.seed + target.path);
  const below = (limit: number) => ((state = (Math.imul(state, 1103515245) + 12345) >>> 0) >>> 8) % limit;
  const pick = <T>(list: T[]) => list[below(list.length)];
  const record = (line: object) => appendFileSync("found.jsonl", JSON.stringify(line) + "\n");
  const AsyncFunction = (async () => {}).constructor;
  const isNative = (value: any) =>
    typeof value === "function" && Function.prototype.toString.call(value).includes("[native code]");
  const isPrototype = (value: any) => isNative(Object.getOwnPropertyDescriptor(value, "constructor")?.value);
  const isOrdinary = (value: any) =>
    Object(value) === value &&
    value !== globalThis &&
    !isNative(value) &&
    (types.isProxy(value) || !isPrototype(value));
  const isRejected = (value: any) => types.isPromise(value) && Bun.peek.status(value) === "rejected";
  const isOfHost = (value: any) =>
    !types.isProxy(value) && !classesOfEngine.test(Object.prototype.toString.call(value).slice(8));
  const member = (key: string) =>
    /^[a-z_]\w*$/i.test(key) ? "." + key : `[${/^\d+$/.test(key) ? key : JSON.stringify(key)}]`;

  // Each way is an expression with # for the object.
  function waysFrom(object: any, consumes: boolean) {
    const ways: [string, () => unknown][] = [];
    if (types.isProxy(object)) return [["#.a", () => object.a]] as typeof ways;
    for (
      let holder = object;
      holder && holder !== Object.prototype && holder !== Function.prototype;
      holder = Object.getPrototypeOf(holder)
    ) {
      if (ArrayBuffer.isView(holder) && holder.byteLength > 64) continue;
      for (const [key, { value, get }] of Object.entries(Object.getOwnPropertyDescriptors(holder)).slice(0, 80)) {
        if (get ? isNative(get) && (consumes || key !== "body") : holder === object && isOrdinary(value))
          ways.push(["#" + member(key), () => object[key]]);
      }
    }
    const above = Object.getPrototypeOf(object);
    if (above && (Object.hasOwn(above, "a") || Object.hasOwn(above, "n") || Object.hasOwn(above, "constructor")))
      ways.push(["Object.getPrototypeOf(#)", () => above]);
    if (types.isMap(object) || types.isSet(object)) {
      for (const part of ["keys", "values"])
        for (const at of [0, -1].slice(0, object.size))
          ways.push([`[...#.${part}()].at(${at})`, () => [...object[part]()].at(at)]);
    } else if (types.isPromise(object)) {
      const status = Bun.peek.status(object);
      if (status !== "pending")
        ways.push([status === "fulfilled" ? "(await #)" : "(await #.catch(error => error))", () => Bun.peek(object)]);
    } else if (object instanceof WeakRef) ways.push(["#.deref()", () => object.deref()]);
    else if (object instanceof WebAssembly.Table) ways.push(["#.get(0)", () => object.get(0)]);
    else if (isNative(object.get)) ways.push([`#.get("a")`, () => object.get("a")]);
    else if (consumes && isNative(object.next)) ways.push(["#.next()", () => object.next()]);
    else if (consumes && object instanceof ReadableStream)
      ways.push(["#.getReader().read()", () => object.getReader().read()]);
    return ways;
  }

  // Breadth first. An object is listed for each way into it, and left only once.
  async function walk(roots: Record<string, unknown>, consumes: boolean) {
    const found = Object.entries(roots)
      .map(([path, value]) => ({ path, value: value as any, depth: 0 }))
      .filter(({ value }) => isOrdinary(value));
    const left = new Set();
    for (const { path, value, depth } of found) {
      if (depth > 4 || found.length > 200 || left.has(value)) continue;
      left.add(value);
      for (
        let turns = 0;
        consumes && turns < 2 && types.isPromise(value) && Bun.peek.status(value) === "pending";
        turns++
      )
        await Bun.sleep(turns);
      try {
        for (const [way, take] of waysFrom(value, consumes)) {
          try {
            const next = take();
            if (isOrdinary(next)) found.push({ path: way.replace("#", () => path), value: next, depth: depth + 1 });
          } catch {}
        }
      } catch {}
    }
    return found;
  }

  const kinds = new Set<string>();
  const bags: string[] = [];
  const asked = new Set<string>();
  // It learns the names of options and hooks.
  const learner = "new Proxy({}, { get: ask, has: ask })";
  function ask(_: object, key: string | symbol) {
    const name =
      typeof key === "string" ? JSON.stringify(key) : /^Symbol\.\w+$/.test(key.description!) && `[${key.description}]`;
    if (name) asked.add(name);
  }
  function operand(): string {
    const which = below(10);
    if (which < 2 && asked.size)
      return `{ ${pick([...asked])}: ${pick([["@"], functions, objects, primitives].map(pick))}${below(3) ? "" : `, ...${pick(bags) ?? "{}"}`} }`;
    return which < 5 ? pick(primitives) : which < 6 ? pick(functions) : below(8) ? pick(objects) : learner;
  }

  async function run(of: Target, given: Call, looks: boolean) {
    const { head, call, origins } = write(of, given);
    const twice = !below(3);
    const text = `${head} await before({ ${[...origins.keys()]} }); ${attempt(call, "")} ${attempt(twice ? call : "0", "2")}
      return { ${[...origins.keys()]}, result, thrown, result2, thrown2 };`;
    let earlier: Awaited<ReturnType<typeof walk>> = [];
    const roots = await AsyncFunction(
      "library",
      "ask",
      "before",
      text,
    )(library, ask, async (roots: any) => void (earlier = looks ? await walk(roots, false) : []));
    if (/Timeout|Immediate|Interval|Tick|Microtask/.test(of.path)) await Bun.sleep(2);
    else await new Promise(setImmediate);
    if (head.includes(learner)) return false;
    const later = looks ? await walk(roots, true) : [];
    for (const { path: second, value } of later) {
      if (
        earlier.some(old => old.path === second && old.value === value) ||
        /(that|\$\d).*\.(next|getReader)\(/.test(second)
      )
        continue;
      const old = earlier.find(each => each.value === value);
      const first = (old ?? later.find(each => each.value === value))!.path;
      if ((!old && first === second) || (!types.isProxy(value) && !Object.isExtensible(value))) continue;
      if ([first, second].every(path => /(result|thrown)2/.test(path))) continue;
      const needsTwo = /(result|thrown)2/.test(first + second);
      if (
        needsTwo &&
        old &&
        later.some(each => each.value === value && each.path === second.replace(/(result|thrown)2/, "$1"))
      )
        continue;
      const kind = `${first} ${second}\n${origins.get(/that|\$\d/.exec(first)?.[0]!)}`;
      if (kinds.has(kind)) continue;
      kinds.add(kind);
      const made = (n: string) =>
        attempt(call, n) + (isRejected(roots["result" + n]) ? ` result${n}.catch(() => {});` : "");
      record({
        head,
        call: made("") + (twice ? "\n" + made("2") : ""),
        isOfHost: isOfHost(value),
        first,
        firstIsEarlier: !!old,
        second,
        kind,
      });
    }
    return !roots.thrown && !isRejected(roots.result);
  }

  // Most calls are one that has worked with one operand changed.
  async function search(of: Target, holders: string[], tries: number, looks: boolean) {
    const good: Call[] = [];
    for (const end = Date.now() + 10_000; tries-- > 0 && Date.now() < end;) {
      const call: Call =
        good.length && below(4)
          ? structuredClone(pick(good))
          : { receiver: pick(holders), operands: Array.from({ length: below(of.arity + 1) }, operand) };
      if (of.arity) call.operands[below(Math.min(of.arity, call.operands.length + 1))] = operand();
      if (!below(8)) call.operands.pop();
      if (!below(6)) {
        call.borrows = of.isOfEngine && of.mode === "Call" && !of.path.startsWith("%") && !below(2);
        call.receiver = pick(call.borrows ? (below(4) ? objects : functions) : holders);
      }
      if (!(await Promise.race([run(of, call, looks).catch(() => false), Bun.sleep(200)]))) continue;
      if (good.push(call) === 1 && looks) record({ ran: true });
      bags.push(...call.operands.filter(text => text.startsWith(`{ "`) && text.length < 200));
    }
    return good;
  }

  const [holder] = partsOf(target.path);
  let holders = Object.hasOwn(receivers, holder) ? receivers[holder] : [];
  if (holder && !holders.length) {
    const made = await search({ path: holder, mode: "Construct", arity: 3, isOfEngine: false }, [], 400, false);
    holders = made.map(({ operands }) => `new ${spell(holder)}(${operands})`);
    asked.clear();
  }
  if (!holder || holders.length)
    await search(target, holders, holder || target.arity ? Number(options.tries) : 12, true);
  process.exit(0);
}

function programOf({ path }: Target, { head, call, first, firstIsEarlier, second }: Alias, handed: string) {
  // A listener for rejections would let every reason escape.
  const handled = (text: string) => text.replaceAll("Promise.reject(", "rejected(");
  const waits =
    `${first} ${second}`.includes("seen.") &&
    /Timeout|Immediate|Interval|Tick|Microtask|Promise|Async|Stream|node:/i.test(path + head);
  const body = `${head.includes("Promise.reject(") ? "const rejected = reason => { const promise = Promise.reject(reason); promise.catch(() => {}); return promise; };" : ""}
${handled(head)}${firstIsEarlier ? `const first = ${first};\n${call}` : call}
${waits ? "await Bun.sleep(5);" : ""}${firstIsEarlier ? "" : `const first = ${first};`}
const second = ${second};
(function (first, second) {
  const map = new Map(), other = new Map();
  first.held = map;
  second.back = other;
  new Thread((a, b) => void (a?.set(1, 1), b?.set(1, 1)), ${handed}).join();
  map.set(0, 0);
  other.set(0, 0);
  console.log(map.size + other.size === 4 ? "\\nalias arrived" : "\\nalias missing");
})(first, second);`;
  const library = modulePath.test(path) ? `import library from "${modulePath.exec(path)![0]}";\n` : "";
  return (
    library +
    (options["on-thread"] ? `await new Thread(async () => {${body}\n}).asyncJoin();` : body) +
    "\nprocess.exit(0);\n"
  );
}

async function main() {
  const out = resolve(options.out!);
  mkdirSync(out, { recursive: true });
  const targets: Target[] = [];
  const counts: Record<string, number> = {};
  function count(what: string, detail: string) {
    counts[what] = (counts[what] ?? 0) + 1;
    appendFileSync(join(out, "log.txt"), `${what}\t${detail}\n`);
  }
  for (const { path, kind, origin, overloads } of (await Bun.file(options.table!).json()).entries) {
    if (!path.match(options.only)) continue;
    const declared = overloads.filter((overload: any) => !overload.isUndeclared);
    const modes = new Set<Target["mode"]>(declared.map((overload: any) => overload.mode));
    if (kind !== "Accessor") modes.delete("Get");
    if (libraryModules.test(path) && /^node:[\w/]+\.\w+$/.test(path))
      modes.add(/\.[A-Z]/.test(path) ? "Construct" : "Call");
    const [holder] = partsOf(path);
    for (const mode of modes) {
      const parameters = declared
        .filter((overload: any) => overload.mode === mode)
        .map((overload: any) => overload.parameters);
      const most = parameters.length
        ? Math.max(...parameters.map((list: any[]) => list.length + Number(list.at(-1)?.mode === "Rest")))
        : 3;
      if (harmful.test(path) || (mode === "Set" && !holder)) count("left out", `${mode} ${path}`);
      else if (/^(%|native:)/.test(spell(path)) && !receivers[holder]) count("no way to it", `${mode} ${path}`);
      else targets.push({ path, mode, arity: Math.min(4, most), isOfEngine: origin === "Engine" });
    }
  }

  for (const path of recipes.filter(path => path.match(options.only)))
    targets.push({ path, mode: "Recipe", arity: new Set(path.match(/#\d/g)).size, isOfEngine: false });

  const env = { ...process.env, BUN_ENABLE_CRASH_REPORTING: "0", BUN_DEBUG_QUIET_LOGS: "1" };
  async function spawn(cwd: string, timeout: number, ...cmd: string[]) {
    await using child = Bun.spawn({ cmd, cwd, env, timeout, killSignal: "SIGKILL", stdin: "ignore", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
    return { stdout, stderr, exitCode, signal: child.signalCode };
  }

  async function compile(cwd: string, program: string) {
    writeFileSync(join(cwd, "main.mjs"), program);
    const flags = [`--aot-testing=${["CheckSharingAtRunTime", ...options.switch]}`, "--explain=sharing"];
    const build = await spawn(cwd, 600_000, process.execPath, "compile", "main.mjs", ...flags, "--outfile=main.exe");
    return { ...build, report: build.stdout + build.stderr };
  }

  async function isSharedAnyway(cwd: string, target: Target, alias: Alias, report: string) {
    // The store of the Map makes such an object escape.
    if (alias.isOfHost && report.includes("untracked code")) return true;
    const program = programOf(target, alias, "new Map(), new Map()");
    const line = program.split("\n").indexOf("  map.set(0, 0);") + 1;
    const control = await compile(cwd, program);
    if (control.exitCode !== 0) throw new Error(`Not built:\n${program}\n${control.stderr}`);
    return new RegExp(`^aot: sharing: [^,\\n]* at main.mjs:${line}:`, "m").test(control.report);
  }

  async function check(target: Target, cwd: string) {
    const name = `${target.mode} ${target.path}`;
    writeFileSync(join(cwd, "a"), "[[]]");
    writeFileSync(join(cwd, "found.jsonl"), "");
    const flags = [`--explore=${JSON.stringify(target)}`, `--seed=${options.seed}`, `--tries=${options.tries}`];
    const explored = await spawn(cwd, 30_000, process.execPath, "--useJSThreads", import.meta.path, ...flags);
    if (explored.exitCode) count("search ended early", `${name}\t${explored.signal ?? explored.exitCode}`);
    const lines = Bun.JSONL.parse(readFileSync(join(cwd, "found.jsonl"), "utf8")) as any[];
    count(lines.some(line => line.ran) ? "returned" : "never returned", name);
    // One of each pair of expressions comes before a second of any, and what an operand merely throws comes last.
    const groups = Map.groupBy(lines.filter(line => line.kind) as Alias[], ({ kind }) => kind.split("\n")[0]);
    const ranked = [...groups.values()].flatMap(group =>
      group.map((alias, rank) => ({ alias, rank: alias.second === "thrown" ? rank + 0.5 : rank })),
    );
    ranked.sort((a, b) => a.rank - b.rank);
    for (const [index, { alias }] of ranked.entries()) {
      const what = `${name}\t${alias.first} is ${alias.second}`;
      if (index >= Number(options.most)) {
        count("aliases over --most", what);
        continue;
      }
      const program = programOf(target, alias, "second.held, first.back");
      const build = await compile(cwd, program);
      const run = build.exitCode === 0 ? await spawn(cwd, 10_000, join(cwd, "main.exe")) : build;
      const failure =
        /(sharing check failed|internal AOT error).*/.exec(run.stderr)?.[0] ??
        (run === build
          ? `not built: ${JSON.stringify(build.stderr.slice(-300))}`
          : run.signal !== "SIGKILL" && run.signal);
      let outcome = "aliases known";
      if (failure) outcome = "FAILED";
      else if (!run.stdout.includes("alias arrived")) {
        // That is a late callback, a store that executables refuse, or wrong code.
        const fromSource = await spawn(cwd, 10_000, process.execPath, "--useJSThreads", "main.mjs");
        outcome = fromSource.stdout.includes("alias arrived") ? "aliases only from source" : "aliases not reproduced";
      } else if (/sharing: .*not analyzed/.test(build.report)) outcome = "aliases not analyzed";
      else if (await isSharedAnyway(cwd, target, alias, build.report)) outcome = "aliases shared anyway";
      const file = /known|anyway/.test(outcome) ? "" : `${Bun.hash(program).toString(36)}.mjs`;
      if (file) writeFileSync(join(out, file), program);
      count(outcome, `${what}\t${file}\t${failure || ""}`);
      if (failure) console.log(`${what}\t${file}\t${failure}`);
    }
  }

  const queue = targets.values();
  async function work() {
    for (const target of queue) {
      const cwd = mkdtempSync(join(out, "work-"));
      await check(target, cwd).finally(() => rmSync(cwd, { recursive: true, force: true }));
    }
  }
  await Promise.all(Array.from({ length: Number(options.jobs) }, work));
  console.log(counts);
  const needsALook = !counts["aliases known"] || counts["search ended early"] || counts["aliases only from source"];
  process.exitCode = counts.FAILED ? 1 : needsALook ? 2 : 0;
}

await (options.explore ? explore(JSON.parse(options.explore)) : main());

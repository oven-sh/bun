// The engine's program is nearly the same for all programs, and compiling it takes longer than AOT does for most of those.
// So build.ts compiles a few that read the differences from a string, and a build only copies one and fills that in.

import { closeSync, copyFileSync, mkdtempSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { product } from "./dist";
import { ownFile, TARGET } from "./home";
import { restore, store } from "./stored";
import { runBun } from "./tools";

/** What the engine's half of the bridge has to know of a program. */
export interface Bridge {
  /** The globals and the modules where the paths of built-ins begin. */
  roots: string[];
  /** AOT only keeps the modules that it sees by name. */
  required: string[];
  hasPlugins: boolean;
  /** AOT only keeps the type checker and the compilers if it sees `Bun.build` by name. They take over 60 MB. */
  needsCompilers: boolean;
  /** Those of streams, such as `toArray`. It is 2 if the pipes of a child may need them too. */
  usesOperators: 0 | 1 | 2;
  /** The text of the functions that could not be static. */
  units: string[];
  /** The members of Bun that do, if the program takes gifts at all. FormData stands for the steps of its iterators. */
  givers?: string[];
  /** The members of Bun that only read plain data. */
  readers: string[];
  open?: {
    loadsCode: boolean;
    postsMessages: boolean;
    /** Marks, each with the JSON of its built-ins. */
    named: [string | null, string][];
    keys: string[];
    movers: (keyof typeof MOVERS)[];
    operations: (keyof typeof OPERATIONS)[];
    imported: string[];
  };
}

const MOVERS = { worker: "Worker.prototype.postMessage", reader: "ReadableStreamBYOBReader.prototype.read" };
const OPERATIONS = {
  meta: "() => import.meta",
  offerPlugins: 'value => Object.defineProperty(import.meta, "__askPlugins", { value })',
  import: "(name, options) => import(name, options)",
  require: "() => import.meta.require",
};
/** Bun also has two modules that take no prefix. */
const spelled = (name: string) => name.replace(/^node:(?=(ws|undici)$)/, "");
const rootAt = (name: string) => (name.includes(":") ? `require(${JSON.stringify(spelled(name))})` : name);

function callOfBridge(
  givers: string,
  readers: string,
  usesOperators: string,
  roots: string,
  units: string[],
  open: string,
) {
  const runtime = ["protocol.js", "engine.js"].map(f => readFileSync(ownFile("../runtime", f), "utf8"));
  return `const __givers = ${givers}, __readers = ${readers}, __usesOperators = ${usesOperators};
const __later = f => f();
const __module = name => process.getBuiltinModule(name);
const __start = () => (() => {
${runtime.join("\n")}
return bridge;
})()(${roots}, [${units.join(",\n")}], ${open});
const __running = __start();
if (__running) await __running;
export {};
`;
}

/** The program for AOT that is only good for this one. */
export function sourceOfBridge(bridge: Bridge) {
  const { roots, required, hasPlugins, needsCompilers, usesOperators, units, givers, readers, open } = bridge;
  const entries = [
    ...roots.map(name => `[${JSON.stringify(name)}, () => ${rootAt(name)}]`),
    ...(hasPlugins ? [`["", () => Bun.plugin]`] : []),
    ...(needsCompilers ? [`["", () => Bun.build]`] : []),
    ...required.map(name => `["", () => require("${name}")]`),
  ];
  const operations = open && [
    ...open.operations.map(name => `${name}: ${OPERATIONS[name]}`),
    `imports: () => [${open.imported.map(name => `import("${name}")`)}]`,
  ];
  return callOfBridge(
    givers ? `[${givers}]` : "false",
    `[${readers}]`,
    `${usesOperators}`,
    `new Map([${entries}])`,
    units,
    open
      ? `{ loadsCode: ${open.loadsCode}, postsMessages: ${open.postsMessages}, marks: ${JSON.stringify(open.named.map(([mark]) => mark))}, named: (all => n => all[n])(${JSON.stringify(open.named.map(([, listed]) => listed))}), keys: ${JSON.stringify(open.keys)}, postMessage: [${open.movers.map(name => MOVERS[name])}], operations: { ${operations} } }`
      : "undefined",
  );
}

/** The modules that each adds to those of the one before it. A build takes the first that will do. */
const MODULES = [
  // The bridge and the globals lead to nearly all of these anyway.
  `assert assert/strict async_hooks buffer console constants crypto diagnostics_channel events fs fs/promises module os
  path path/posix path/win32 perf_hooks process querystring readline readline/promises stream stream/consumers
  stream/promises stream/web string_decoder timers timers/promises tty url util util/types`,
  // The system library names most of these in any program, and a stock the last ones.
  `bun bun:jsc bun:sqlite child_process cluster dgram dns dns/promises net sqlite v8 vm worker_threads zlib
  _stream_duplex _stream_passthrough _stream_readable _stream_transform _stream_writable`,
  `http https inspector tls`,
  // And these in one that computes the name of a module or runs code from a string.
  `_http_agent _http_client _http_incoming _http_outgoing _http_server domain http2 inspector/promises punycode sys
  undici ws`,
].map(names => names.split(/\s+/));
const withPrefix = (name: string) => (name !== "bun" && !name.includes(":") ? `node:${name}` : name);
const CONSTRUCTORS = ["async () =>", "function* ()", "async function* ()"].map(head => `(${head} {}).constructor`);

/**
 * These make room for what a build fills in. The two names differ in length.
 * AOT stores a string inside another that ends with it, or that contains it if it has four bytes.
 * So what gets overwritten must look like no other text, and must not be the end.
 */
const STEM = "q7_".repeat(30);
const [SCRIPT, EXECUTABLE] = [STEM + ".js", "executable".padEnd(100, "_")];
/** The settings are in many strings, since the engine brings all of a string into memory to read any of it. */
const PAGE = 2048;
const PAGES = Array.from(
  { length: 48 },
  (_, n) => "".padEnd(PAGE, String.fromCharCode(0x1d, 48 + n, 0x1e, 0x1c)) + ".",
);

/**
 * It begins with lists of words, each behind its size, since JSON would make the engine start slower.
 * Where the built-ins of each mark begin comes next, and then those. Both stay in the file until they are needed.
 */
function settingsOf({ roots, givers, readers, usesOperators, open }: Bridge) {
  const { named = [], keys = [], movers = [], operations = [] } = open ?? {};
  const flags = [givers, usesOperators, open, open?.loadsCode, open?.postsMessages].map(flag =>
    flag === 2 ? "2" : flag ? "1" : "0",
  );
  const marks = named.map(([mark]) => mark);
  const lists = [flags, roots, givers ?? [], readers, marks, keys, movers, operations];
  if (!lists.flat().every(word => /^[ -~]{1,126}$/.test(`${word}`))) return;
  const escape = (c: string) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0");
  let rest = "";
  const ends = named.map(([, listed]) => (rest += listed.replace(/[^\0-~]/g, escape)).length);
  const starts = [0, ...ends].map(at => `${at}`.padStart(DIGITS));
  const sized = (word: string | null) => String.fromCharCode(1 + (word ??= "").length) + word;
  return [...lists.map(list => list.map(sized).join("") + "\0"), ...starts, rest].join("");
}
const DIGITS = 6;

function generalSource(roots: string[], modules: string[], operations: object) {
  // Closures, computed keys and strings that grow in a loop would each bring more of Bun's code into memory.
  const members = Object.entries(operations).map(
    ([name, code]) => `${name}: __operations.includes("${name}") ? ${code} : undefined`,
  );
  const movers = Object.entries(MOVERS).map(
    ([name, code]) => `if (__movers.includes("${name}")) postMessage.push(${code});`,
  );
  const bridge = callOfBridge(
    '__hasGivers === "1" && __giverPaths.map(__atPath)',
    "__readerPaths.map(__atPath)",
    '__hasOperators === "2" ? 2 : __hasOperators === "1"',
    "{ has: name => __roots.includes(name), get: name => (__rootName = name, __root) }",
    [],
    '__isOpen === "1" ? __open() : undefined',
  );
  return `const __readsDisk = false, __addons = new Map(), __workers = new Map(), __forks = new Map(), __processes = 0;
// AOT must not compute anything from the strings that it sees.
const __zero = +(Date.now() < 0);
function __page(n) {
  switch (n + __zero) {
${PAGES.map((text, n) => `case ${n}: return ${JSON.stringify(text)};`).join("\n")}
  }
}
const __codeAt = at => __page((at / ${PAGE}) | 0).charCodeAt(at % ${PAGE});
function __text(from, to) {
  const page = __page((from / ${PAGE}) | 0), start = from % ${PAGE}, end = start + to - from;
  return end <= ${PAGE} ? page.substring(start, end) : page.substring(start, ${PAGE}) + __text(from - start + ${PAGE}, to);
}
let __lists = 0;
// Each method of a string would bring more of Bun's code into memory.
function __list() {
  const words = [];
  for (let size; (size = __codeAt(__lists)); __lists += size) words.push(__text(__lists + 1, __lists + size));
  __lists++;
  return words;
}
const [__flags, __roots, __giverPaths, __readerPaths, __marks, __keys, __movers, __operations] = [${"__list(),".repeat(8)}];
const __atPath = path => path === "FormData" ? FormData : path.split(".").reduce((o, key) => o[key], { Bun });
const [__hasGivers, __hasOperators, __isOpen, __loadsCode, __postsMessages] = __flags;
function __numberAt(at) {
  let number = 0;
  for (let n = 0; n < ${DIGITS}; n++) number = 10 * number + (__codeAt(at + n) & 15);
  return number;
}
function __named(n) {
  const at = n => __lists + ${DIGITS} * n, start = n => at(__marks.length + 1) + __numberAt(at(n));
  return __text(start(n), start(n + 1));
}
let __rootName;
function __root() {
  switch (__rootName) {
${roots.map(name => `case ${JSON.stringify(name)}: return ${rootAt(name)};`).join("\n")}
  }
}
function __open() {
  const operations = { ${members}, imports: () => [${modules.map(name => `import("${name}"), require("${name}")`)}] };
  const postMessage = [];
  ${movers.join("\n")}
  for (let n = 0; n < __marks.length; n++) __marks[n] ||= null;
  return { loadsCode: __loadsCode === "1", postsMessages: __postsMessages === "1", marks: __marks, named: __named, keys: __keys, postMessage, operations };
}
${bridge}`;
}

/** An executable, and where things are in it. */
interface Engine {
  file: string;
  /** Its roots and its modules. */
  names: string[];
  operations: string[];
  /** AOT's. */
  image: number;
  settings: number[];
  /** In the list of embedded files, which is behind the image: the names, and the lengths of their paths. */
  script: { names: number[]; lengths: number[] };
  executable: Engine["script"];
}

const ROOT = "/$bunfs/root/";
function placesIn(bytes: Buffer) {
  function find(what: string | Buffer, count: number, from: number, to?: number) {
    const found = [];
    for (let at = from; (at = bytes.subarray(0, to).indexOf(what, at)) >= 0; at++) found.push(at);
    if (found.length !== count) throw new Error("the executables of AOT have another format now");
    return found;
  }
  // See ImageHeader in AOTImageFormat.h, and StandaloneModuleGraph.rs.
  const [image, trailer] = [bytes.lastIndexOf("BUNAOT01"), bytes.lastIndexOf("\n---- Bun! ----\n")];
  const end = image + bytes.readUInt32LE(image + 32);
  // The Offsets in front of the trailer begin with the size of all that they follow.
  const start = trailer - 32 - bytes.readUInt32LE(trailer - 32);
  function placesOf(name: string, count: number) {
    const paths = find(ROOT + name, count, end, trailer);
    // With its offset, since the bytes of a length alone may also be part of another number.
    const pointerTo = (at: number) => Buffer.from(Uint32Array.of(at - start, ROOT.length + name.length).buffer);
    return {
      names: paths.map(at => at + ROOT.length),
      lengths: paths.map(at => find(pointerTo(at), 1, end, trailer)[0] + 4),
    };
  }
  const settings = PAGES.flatMap(text => find(text, 1, image, end));
  return { image, settings, script: placesOf(SCRIPT, 2), executable: placesOf(EXECUTABLE, 1) };
}

/** What most programs run. Otherwise that would be spread among the modules that they do not use. See train-engines.ts. */
export const ORDER = ownFile("../runtime/engines.order");

/** For build.ts. "compile" takes the arguments of AOT and its directory. */
export async function buildEngines(directory: string, compile: (args: string[], cwd: string) => Promise<unknown>) {
  // Not in the directory, which may be inside node_modules: AOT would take the entry for part of a package.
  const cwd = mkdtempSync(join(tmpdir(), "bun-static-"));
  using _ = { [Symbol.dispose]: () => rmSync(cwd, { recursive: true }) };
  // frames.h knows the frames of the bridge by this name.
  const entry = `bun-static-engine/${SCRIPT}`;
  // No configuration that is above this is meant for it, and no global of the compiler.
  await Bun.write(join(cwd, "tsconfig.json"), "{}");
  await Bun.write(join(cwd, "globals.js"), "console.log(Object.getOwnPropertyNames(globalThis).join())");
  const globals = `${await runBun(["globals.js"], undefined, cwd, TARGET)}`.trim().split(",");
  const engines: Engine[] = [];
  // With these two, AOT makes import.meta whenever the engine starts.
  const { meta, offerPlugins, ...withoutMeta } = OPERATIONS;
  const kinds = MODULES.flatMap((_, n) => [withoutMeta, OPERATIONS].map(operations => ({ count: n + 1, operations })));
  for (const [n, { count, operations }] of kinds.entries()) {
    const modules = MODULES.slice(0, count).flat().map(withPrefix);
    const roots = [...globals, ...CONSTRUCTORS, ...modules.filter(name => name.includes(":"))];
    await Bun.write(join(cwd, entry), `// @ts-nocheck\n${generalSource(roots, modules.map(spelled), operations)}`);
    await compile([`--aot-order=${ORDER}`, entry, "--outfile", EXECUTABLE], cwd);
    const file = `engine-${n}`;
    copyFileSync(join(cwd, EXECUTABLE), join(directory, file));
    engines.push({
      file,
      names: [...roots, ...modules],
      operations: Object.keys(operations),
      ...placesIn(readFileSync(join(directory, file))),
    });
    store(join(directory, file));
  }
  await Bun.write(join(directory, "engines.json"), JSON.stringify(engines));
}

/** Makes "file" the executable for a bridge with no other files and no options of AOT. Returns a promise if there is one for it. */
export function copyEngine(file: string, script: string, bridge: Bridge) {
  const [list, settings] = [product("engines.json"), settingsOf(bridge)];
  const fits = (name: string, room: string) => /^\w[\w.-]*$/.test(name) && name.length <= room.length;
  if (bridge.units.length || bridge.hasPlugins || bridge.needsCompilers) return;
  if (!list || !settings || settings.length > PAGE * PAGES.length) return;
  if (!fits(script, STEM) || !fits(basename(file), EXECUTABLE)) return;
  const modules = [...bridge.required, ...(bridge.open?.imported ?? [])];
  const needed = new Set([...bridge.roots, ...modules.map(name => (isBuiltin(name) ? withPrefix(name) : ""))]);
  const engines: Engine[] = JSON.parse(readFileSync(list, "utf8"));
  const engine = engines.find(
    ({ names, operations }) =>
      needed.isSubsetOf(new Set(names)) && new Set(bridge.open?.operations).isSubsetOf(new Set(operations)),
  );
  if (!engine) return;

  restore(product(engine.file)!, file);
  const fd = openSync(file, "r+");
  engine.settings.forEach((at, n) => writeSync(fd, settings.slice(n * PAGE, (n + 1) * PAGE), at));
  function rename({ names, lengths }: Engine["script"], name: string) {
    for (const at of names) writeSync(fd, `${name}\0`, at);
    for (const at of lengths) writeSync(fd, Buffer.of(ROOT.length + name.length), 0, 1, at);
  }
  rename(engine.script, script);
  rename(engine.executable, basename(file));
  closeSync(fd);
  // AOT only lets a program assign to Bun.main if it loses sight of Bun.
  const main = needed.has("Bun") || needed.has("bun") ? "variable" : "constant";
  return runBun(
    ["--static-tier", "--rename", file, `${engine.image}`, SCRIPT, script, main],
    undefined,
    undefined,
    TARGET,
  );
}

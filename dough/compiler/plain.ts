"use dough";
// The modules in lib/usual/plain are ordinary programs without types. What they export can be extended and changed like all else.
import { existsSync, readFileSync } from "node:fs";
import { F, K, Node, T } from "./ast.ts";
import { Globals } from "./globals.ts";
import { declaredNames } from "./names.ts";
import { namesakes } from "./namesakes.ts";
import { parseModule } from "./parser.ts";
import { isScript } from "./files.ts";
import { each } from "./plainer.ts";
import { allDeclared, importOf, named, namesIn, partsOf, pathOf, statement } from "./sugar.ts";

/** For a file: the name needs no import. */
const GLOBAL = "=/";
/** What they export by default is more than a table of their exports. */
const CALLED = " events stream assert assert/strict cluster domain node-fetch isomorphic-fetch abort-controller utf-8-validate ";
/** It begins the name of a file that stands for a script in engine/host/js. What a function of it requires is there if something else has brought it in. */
const SCRIPT = "@";
const MODULE = "const module = { get exports() { return exports; }, set exports(all) { Object.assign(exports, all); } }; ";
/** The library has no more than `digest` of it. */
const SUBTLE = " importKey generateKey sign verify encrypt decrypt deriveKey deriveBits exportKey wrapKey unwrapKey CryptoKey SubtleCrypto ";
const RARE_SUBTLE = " wrapKey unwrapKey getPublicKey supports CryptoKey SubtleCrypto KeyObject ", RARE_KINDS = ["AES-CTR", "AES-KW", "AES-CFB", "ChaCha20", "ML-", "SHA3-", "SHA-224", "raw-"];
const RARE_KEYS = " passphrase cipher convertKey setPublicKey ", RARE_PAIRS = " dsa dh rsa-pss secp256k1 hybrid ";
const MADE_OF_HOOKS = " Readable Writable Duplex Transform ReadableStream WritableStream TransformStream ", KEEPING = " on once addListener prependListener prependOnceListener pipeline finished write ";
const OF_STREAMS = " pipe pipeline compose end setEncoding ";
/** What has types, and is taken for a value all the same */
const STREAMING = " crypto/flowing stream stream/promises stream/consumers fs/streams fs/handle/streams zlib/streams zlib/brotli/streams zlib/zstd/streams process/input process/output readline readline/promises child_process http net/sockets console/class ", HOOKS = " _read _write _writev _transform _flush _final _destroy ";
const AS_VALUES = " util util/types url querystring buffer timers timers/promises net async_hooks perf_hooks string_decoder tty module ";
/** The library has them as classes that are no values. */
const HOLDERS = " hash semver peek TOML YAML JSON5 JSONC Glob ArrayBufferSink CryptoHasher MD4 MD5 SHA1 SHA224 SHA256 SHA384 SHA512 SHA512_256 ", NONE: string[] = [];
const OF_PAIRS = " generateKeyPair generateKeyPairSync createPublicKey createPrivateKey createSign createVerify createECDH ECDH privateDecrypt privateEncrypt ";
const OF_SECRETS = " createSecretKey generateKey generateKeySync KeyObject ";
/** What the library has of `process.stdout` */
const OF_OUTPUT = " write isTTY columns rows fd writable clearLine clearScreenDown cursorTo moveCursor getWindowSize getColorDepth hasColors ";
const MAKE_DIGESTS = " createHash createHmac createCipheriv createDecipheriv createSign createVerify ";
const OF_DIGESTS = " update digest final copy sign verify setAAD setAuthTag getAuthTag setAutoPadding ";
const POURING = " pipe pipeline end write setEncoding ";
const OF_EMITTERS = " on once addListener emit end cork pipe ";
const OF_LINES = " input output terminal crlfDelay prompt signal ";
const HERE = ["", "localhost", "127.0.0.1", "[::1]", "0.0.0.0"];
const DIALERS = ["net-sockets", "node-fetch", "isomorphic-fetch", "http-client", "http-agent", "https", "tls", "dgram", "dns", "dns-promises"];
const STARTERS = ["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync"];
const OF_SERVERS = " port hostname fetch error routes development idleTimeout maxRequestBodySize reusePort id unix tls host static websocket ipv6Only http1 http2 ", NOT_OF_TLS = ["checkServerIdentity", "passphrase", "secureOptions", "ALPNProtocols", "secureContext", "dhParamsFile"];
const OF_BODIES = " Blob File Request Response fetch ";
const OF_HANDLES = ["createReadStream", "createWriteStream", "readLines", "readableWebStream"];

function enters(n: Node): boolean {
  return n.kind < K.TypeAlias || n.kind === K.Namespace || n.kind === K.ExportDecl || n.kind === K.ExportDefault;
}

function bare(n: Node): Node {
  return n.kind === K.As || n.kind === K.NonNull ? bare(n.a!) : n;
}

/** A hash or a cipher goes where a stream may be wanted. */
function digestsFlow(program: Node): boolean {
  const names = new Set<string>(), isIn = (all: string, n: Node): boolean => all.includes(" " + n.str + " ");
  const isMade = (n: Node | null): boolean => n?.kind === K.Call && isIn(MAKE_DIGESTS, n!.a!), isKept = (n: Node): boolean => (n.kind === K.Decl || n.kind === K.Assign || n.kind === K.Member) && isMade(n.b);
  let loose = 0, isPoured = false;
  const note = (n: Node): Node => (isKept(n) && names.add(n.a!.str), enters(n) && each(n, note), n);
  const count = (n: Node): Node => {
    const isName = (it: Node): boolean => (it.kind === K.Ident || it.kind === K.Dot) && names.has(it.str);
    if (isMade(n) || isName(n)) loose++;
    if (n.kind === K.Dot && isIn(OF_DIGESTS, n) && (isMade(n.a) || isName(n.a!))) loose--;
    if (isKept(n)) loose -= isName(n.a!) ? 2 : 1;
    isPoured ||= (n.kind === K.Dot || n.kind === K.Ident) && isIn(POURING, n);
    if (enters(n)) each(n, count);
    return n;
  };
  count(note(program));
  return loose > 0 && isPoured;
}

/** The parameters without types of functions that streams and emitters keep */
export function eachKeptParameter(n: Node, visit: (parameter: Node) => void): void {
  const isCall = n.kind === K.Call || n.kind === K.New, name = isCall ? " " + n.a!.str + " " : "", first = isCall ? n.list.at(0) : undefined;
  const isMade = first?.kind === K.Object && (n.kind === K.New ? MADE_OF_HOOKS.includes(name) : n.a!.kind === K.Super);
  const kept: Node[] = isMade ? first!.list.map(p => p.b ?? p) : n.kind === K.Call && KEEPING.includes(name) ? n.list.slice(1) : [];
  for (const f of kept) if (f.kind === K.Func) for (const p of f.list) if (p.c === null && p.b === null) visit(p);
  if (enters(n)) for (const part of partsOf(n)) eachKeptParameter(part, visit);
}

/** It has no terminal to look after. */
function onlyReadsLines(call: Node): boolean {
  const given = call.list.length === 1 ? bare(call.list[0]) : call, told = given.list.find(p => p.a?.str === "terminal");
  if (given.kind !== K.Object || !given.list.every(p => p.kind === K.Prop && !p.has(F.Computed) && OF_LINES.includes(" " + p.a!.str + " "))) return false;
  return told === undefined ? !given.list.some(p => p.a!.str === "output") : told.b!.kind === K.False;
}

/** What has a server is taken to talk to it, unless it names other places. */
class Places {
  private hasServer = false;
  private namesOthers = false;
  namesTls = false;

  constructor(program: Node) {
    const look = (n: Node): Node => {
      const text = n.kind === K.Str || n.kind === K.Quasi ? n.str : "", at = text.indexOf("://"), rest = text.slice(at + 3);
      this.hasServer ||= n.kind === K.Call && ["listen", "serve", "moved_Bun_serve", "bind"].includes(n.a!.str);
      this.namesOthers ||= at >= 0 && !HERE.some(it => rest === it || rest.startsWith(it + ":") || rest.startsWith(it + "/"));
      this.namesTls ||= text.startsWith("https") || text.startsWith("wss") || (n.kind === K.Prop && (n.a?.str === "tls" || n.a?.str === "cert"));
      if (enters(n)) each(n, part => (n.kind === K.New && n.a!.str === "URL" && part === n.list.at(1) && !part.str.startsWith("https") ? part : look(part)));
      return n;
    };
    look(program);
  }

  get needNames(): boolean {
    return !this.hasServer || this.namesOthers;
  }
}

/** What takes an engine, or more than the library has. An executable can start itself again. */
function beyondExecutables(program: Node, isMain: boolean): Node | null {
  const constants = new Map<string, Node>(), starts = program.list.some(s => s.kind === K.Import && s.str.includes("child_process"));
  let found: Node | null = null;
  const isItself = (given: Node | undefined): boolean => {
    const n = given === undefined ? program : bare(given), isWrapped = (n.kind === K.New && n.a!.str === "URL") || (n.kind === K.Call && n.a!.str === "fileURLToPath");
    if (n.kind === K.Index) return pathOf(n.a) === "process.argv" && n.b!.kind === K.Num && n.b!.num === 1;
    if (isWrapped) return n.list.length === 1 && isItself(n.list[0]);
    if (n.kind === K.Call) return ["%$$pathOf", "%$$urlOf"].includes(n.a!.str) && n.list[0].str === "";
    if (n.kind === K.Ident && constants.has(n.str)) return constants.get(n.str)!.kind !== K.Ident && isItself(constants.get(n.str));
    return pathOf(n) === "Bun.main" || (isMain && (pathOf(n) === "__filename" || (n.kind === K.Dot && n.a!.kind === K.ImportMeta && ["url", "path", "filename"].includes(n.str))));
  };
  const isRunner = (n: Node): boolean => ["process.execPath", "process.argv0"].includes(pathOf(n)) || (n.kind === K.Index && pathOf(n.a) === "process.argv" && n.b!.kind === K.Num && n.b!.num === 0);
  const isNoPath = (n: Node): boolean => n.kind === K.Num || (n.kind === K.Str && !["/", "./", "../", "file:", "data:"].some(it => n.str.startsWith(it)));
  const keysIn = (n: Node | undefined): string[] => (n?.kind === K.Object ? n!.list.map(p => p.a?.str ?? "") : []);
  const holdsRunner = (n: Node): boolean => isRunner(n) || (n.kind === K.Ident && constants.has(n.str) && isRunner(constants.get(n.str)!)) || (n.kind !== K.Func && partsOf(n).some(holdsRunner));
  const look = (n: Node): Node => {
    if (n.kind === K.Decl && n.a!.kind === K.Ident && n.b !== null) constants.set(n.a!.str, bare(n.b));
    const isOfBun = pathOf(n.a).startsWith("Bun.spawn"), words = isOfBun ? (n.list.at(0)?.list ?? n.list) : [...n.list.slice(0, 1), ...(n.list.at(1)?.list ?? [])];
    const startsEngine = n.kind === K.Call && (starts || isOfBun) && STARTERS.includes(n.a!.str) && n.list.slice(0, 1).some(holdsRunner) && !(isRunner(bare(words[0])) && isItself(words.at(1)));
    const isOtherWorker = n.kind === K.New && n.a!.str === "Worker" && (!(isItself(n.list.at(0)) || isNoPath(bare(n.list.at(0) ?? n))) || keysIn(n.list.at(1)).some(key => ["eval", "stdin", "stdout", "stderr", "transferList"].includes(key)));
    const servesMore = n.kind === K.Call && pathOf(n.a) === "Bun.serve" && keysIn(n.list.at(0)).some(key => key !== "" && !OF_SERVERS.includes(" " + key + " "));
    const allKeys = (of: Node): string[] => [...keysIn(of), ...(of.kind === K.Func ? [] : partsOf(of).flatMap(allKeys))];
    const securesMore = (n.kind === K.Call || n.kind === K.New) && ["fetch", "Bun.fetch", "Bun.serve", "WebSocket"].includes(pathOf(n.a)) && n.list.flatMap(allKeys).some(key => NOT_OF_TLS.includes(key));
    const talks = (starts && n.kind === K.Str && n.str === "ipc") || (n.kind === K.Call && isOfBun && n.list.flatMap(keysIn).some(key => key === "ipc" || key === "terminal"));
    if (startsEngine || isOtherWorker || servesMore || securesMore || talks) found ??= n;
    if (enters(n)) each(n, look);
    return n;
  };
  look(program);
  return found;
}

/** What `Globals` calls the table of a module */
export function ownerOf(module: string): string {
  const name = module.replace("node:", "");
  return "node:" + (name === "path" ? "path/posix" : name);
}

/** The global objects whose members may be asked for by a name that is not written behind them. With a dot: a class in there is wanted as a value. `spelled` gets the names that there are. */
function takenWhole(program: Node, spelled: Set<string>): string[] {
  const all = new Set<string>(), declared = new Set<string>(), isRoot = (n: Node | null): boolean => ["globalThis", "global", "self"].includes(pathOf(n));
  const holders = program.list.flatMap(s => (s.kind === K.Import && s.str === "bun" ? s.list.filter(it => HOLDERS.includes(" " + it.str + " ")).map(it => it.raw) : NONE.slice())), called = new Set<Node>();
  let takesRoot = false;
  const look = (n: Node, above: Node): void => {
    if (n.kind === K.Call || n.kind === K.New) called.add(n.a!);
    if (n.kind === K.Binary && n.op === T.Instanceof) called.add(n.b!);
    if (n.kind === K.Call && n.a!.kind === K.Dot && !["stringify", "call", "apply", "bind"].includes(n.a!.str)) called.add(n.a!.a!);
    if (!called.has(n) && (n.kind === K.Dot ? pathOf(n.a).endsWith("Bun") && HOLDERS.includes(" " + n.str + " ") : n.kind === K.Ident && holders.includes(n.str))) all.add("Bun.");
    const isFirst = above.a === n, isAsked = isFirst && (above.kind === K.Dot || (above.kind === K.Unary && above.op === T.Typeof)), isKey = isFirst && (above.kind === K.Prop || above.kind === K.Member) && !above.has(F.Computed);
    if (n.kind === K.Dot || n.kind === K.Str || isKey) spelled.add(n.str);
    for (const word of namesIn(n)) spelled.add(word);
    if (n.kind === K.Ident ? !isAsked && !isKey : n.kind === K.Dot && isRoot(n.a) && (above.kind === K.Dot || !isAsked)) all.add(n.str);
    if (n.kind === K.Dot && pathOf(n.a) === "Intl" && n.str < "a" && !(isFirst && (above.kind === K.New || above.kind === K.Call || above.str === "supportedLocalesOf"))) all.add("Intl.");
    takesRoot ||= isRoot(n) && !isAsked && !isKey;
    if (enters(n)) for (const part of partsOf(n)) look(part, n === bare(n) ? n : above.a === n && above.kind === K.Dot ? wrapped(above, part) : n);
  };
  allDeclared(program, declared);
  look(program, program);
  return ["Bun", "Bun.", "Intl", "Intl.", "console", "performance", "process"].filter(name => !declared.has(name.replace(".", "")) && (all.has(name) || (takesRoot && spelled.has(name))));
}

/** As if there were no `as` or `!` in between */
function wrapped(above: Node, part: Node): Node {
  const made = new Node(above.kind, above.pos);
  made.str = above.str;
  made.a = part;
  return made;
}

/** What `require` is called for */
function required(n: Node | null): string {
  return n?.kind === K.Call && pathOf(n!.a) === "require" ? n!.list[0].str : "";
}

/**
 * `modules.txt` begins with the modules that are there. The other lines have a module, a file, and the names that are in that file; with a slash, it is a module of the library that few need.
 * After a question mark comes what holds for programs with types. What has an exclamation mark holds when the program wants more than the library has of the module, or with a dash of the globals.
 */
export class Plain {
  private readonly wholes: string;
  private readonly parts = new Map<string, string>();

  private main = "";

  beyond(program: Node, path: string): Node | null {
    const isMain = (this.main ||= path) === path, declared = new Set<string>();
    allDeclared(program, declared);
    return path.startsWith(this.dir) || (declared.has("Worker") && !program.list.some(s => s.kind === K.Import && s.str.includes("worker"))) ? null : beyondExecutables(program, isMain);
  }

  constructor(readonly dir: string) {
    const lines = readFileSync(this.dir + "modules.txt", "utf8").trim().split("\n");
    this.wholes = " " + lines[0] + " ";
    for (const line of lines.slice(1)) {
      const words = line.split(" ");
      for (const name of words.slice(2)) this.parts.set(words[0] + " " + name, words[1]);
    }
  }

  scriptAt(path: string): string | null {
    if (!path.startsWith(this.dir + SCRIPT)) return null;
    const text = readFileSync(this.dir + "../../../engine/host/js/" + path.slice(this.dir.length + 1, -3) + ".js", "utf8");
    return '"use dough"; export const exports = $$noteScript("' + path.slice(this.dir.length + 1, -3) + '", {}); ' + (text.includes("module.exports") ? MODULE : "") + text;
  }

  private noteOutgrown(program: Node, isUntyped: boolean, isOpened: boolean, outgrown: Set<string>): void {
    let takesOutput = false, editors = 0, shells = 0;
    const isOutput = (n: Node | null): boolean => pathOf(n) === "process.stdout" || pathOf(n) === "process.stderr";
    const wholes = new Set<string>(), words = new Set<string>(), readers = new Set<string>(["createInterface"]);
    const imports = program.list.filter(s => s.kind === K.Import && !s.has(F.TypeOnly) && s.str.replace("node:", "") === "crypto");
    const look = (n: Node): Node => {
      if (n.kind === K.Dot || n.kind === K.Ident) words.add(n.str);
      if (n.kind === K.Str && RARE_KINDS.some(it => n.str.startsWith(it))) words.add("rare kind");
      if (n.kind === K.Str ? RARE_PAIRS.includes(" " + n.str + " ") || n.str.startsWith("ml-") || n.str.startsWith("raw-p") : n.kind === K.Prop && RARE_KEYS.includes(" " + (n.a?.str ?? "") + " ")) words.add("rare key");
      if (n.kind === K.Ident ? readers.has(n.str) : n.kind === K.Dot && n.str === "createInterface") editors++;
      if ((n.kind === K.Dot && readers.has(pathOf(n.a)) && n.str !== "promises") || (n.kind === K.Call && n.a!.str === "createInterface" && onlyReadsLines(n))) editors--;
      if ((n.kind === K.Dot && isOutput(n.a) && !OF_OUTPUT.includes(" " + n.str + " ")) || (n.kind === K.Assign && n.a!.kind === K.Dot && isOutput(n.a!.a))) outgrown.add("process");
      if (n.kind === K.Dot && n.str === "colors" && pathOf(n.a).endsWith("inspect")) outgrown.add("util");
      if ((n.kind === K.Assign && n.a!.kind === K.Dot && HOOKS.includes(" " + n.a!.str + " ")) || (n.kind === K.Binary && n.op === T.Instanceof && ["Writable", "Server"].some(it => pathOf(n.b).endsWith(it)))) outgrown.add("stream");
      if (n.kind === K.Dot && isOutput(n.a)) return n;
      const shell = n.kind === K.Tagged || (n.kind === K.Dot && ["escape", "braces", "ShellError"].includes(n.str)) ? n.a : n.kind === K.Expr && n.a!.kind === K.Call && n.a!.a!.str !== "Shell" ? n.a!.a!.a : null;
      if (pathOf(shell) === "Bun.$") shells--;
      if (pathOf(n) === "Bun.$") shells++;
      takesOutput ||= n.kind === K.Dot && isOutput(n);
      if (n.kind === K.Ident && wholes.has(n.str) && isUntyped) outgrown.add("crypto").add("-").add("crypto*");
      if (enters(n) && !(n.kind === K.Dot && wholes.has(pathOf(n.a)))) each(n, look);
      return n;
    };
    for (const spec of imports.flatMap(s => s.list.filter(it => !it.has(F.TypeOnly)))) if (spec.str === "*" || spec.str === "default") wholes.add(spec.raw);
    for (const s of program.list) if (s.kind === K.Import && s.str.replace("node:", "").startsWith("readline")) for (const spec of s.list) if (spec.str !== spec.raw || spec.str === "promises") readers.add(spec.raw);
    look(program);
    for (const spec of imports.flatMap(s => s.list.slice())) if (words.has(spec.raw)) words.add(spec.str);
    const hasAny = (of: string): boolean => [...words].some(word => of.includes(" " + word + " "));
    if (editors > 0 || hasAny(" Interface Readline getCursorPos ")) outgrown.add("readline").add("readline/promises");
    if (shells > 0) outgrown.add("Bun");
    if (words.has("inspect") && hasAny(" defaultOptions styles ")) outgrown.add("util");
    if (hasAny(" wrap _readableState _writableState readableBuffer writableBuffer _undestroy ")) outgrown.add("stream");
    if (words.has("Worker") || program.list.some(s => s.kind === K.Import && s.list.some(spec => spec.str === "Worker"))) outgrown.add("worker_threads");
    if (words.has("promises") && [...words].some(it => it.startsWith("resolve") && it !== "resolve")) outgrown.add("dns*");
    if (takesOutput && (isOpened || hasAny(" pipe pipeline Writable finished createInterface Console ") || (isUntyped && hasAny(OF_EMITTERS)))) outgrown.add("process");
    if (imports.length > 0 && isOpened && (hasAny(OF_STREAMS) || hasAny(OF_SECRETS))) outgrown.add("crypto");
    if (hasAny(OF_PAIRS) && (words.has("rare key") || words.has("convertKey") || words.has("setPublicKey"))) outgrown.add("crypto*");
    if ((words.has("subtle") && hasAny(SUBTLE) && (isOpened || words.has("rare kind") || hasAny(RARE_SUBTLE))) || words.has("toCryptoKey")) outgrown.add("-");
  }

  private inBun: Map<string, Gc<string[]>> | null = null;

  /** All that Bun's module has. What is no function has `=` and its value behind, or else `=` in front. Of a global, with a dot, the functions. */
  takesOver(name: string): boolean {
    return this.parts.get("- " + name)?.split("?")[0].includes("/") === false;
  }

  namesOf(module: string): string[] {
    this.inBun ??= new Map<string, Gc<string[]>>(readFileSync(this.dir + "names.txt", "utf8").trim().split("\n").map(line => [line.slice(0, line.indexOf(" ")), line.split(" ").slice(1)]));
    return this.inBun!.get(module)?.slice() ?? [];
  }

  private isMissing(module: string): boolean {
    const file = module.replaceAll("/", "-") + ".ts";
    return this.namesOf(module).length > 0 && !existsSync(this.dir + file) && !existsSync(this.dir + "../node-" + file);
  }

  /** In place of what the library does not have */
  private standIn(module: string, name: string): string {
    const all = this.namesOf(module), value = all.find(it => it.startsWith(name + "="))?.slice(name.length + 1);
    return all.includes(name) ? "$$lackedFunction(" + JSON.stringify(module + "." + name) + ")" : all.includes("=" + name) ? "$$lacked()" : value === undefined || value === "undefined" ? "void 0" : value;
  }

  private offers(module: string, name: string): boolean {
    const names = new Set<string>(), file = module.replaceAll("/", "-") + ".ts";
    for (const each of [file, "../node-" + file]) if (existsSync(this.dir + each)) this.exportsOf(each, names);
    return names.has(name) || [" ", "! ", "!- "].some(mark => this.parts.has(module + mark + name));
  }

  private exportsOf(file: string, names: Set<string>): void {
    for (const s of parseModule(readFileSync(this.dir + file, "utf8"), true).list) {
      if (s.kind === K.ExportDecl && s.a!.kind < K.TypeAlias) declaredNames(s.a!, names);
      if (s.kind === K.ExportNamed && !s.has(F.TypeOnly)) for (const spec of s.list) names.add(spec.raw);
    }
  }

  /** The imports are made to lead there. It tells whether there is no other way. */
  lead(program: Node, path: string, isUntyped: boolean, outgrown: Set<string>, globals: Globals | null): boolean {
    const isOpened = globals !== null, spaces = new Set<string>(), stars = new Set<string>(), noted = path.startsWith(this.dir) ? null : globals;
    const declared = new Set<string>(), wholes = new Map<string, string>(), tables = new Set<string>(), patched = new Set<string>(), wanted = new Map<string, string>(), others = new Map<string, string>();
    const to = "./" + "../".repeat(path.split("/").length) + this.dir.slice(1), fileOf = (module: string): string => module.replaceAll("/", "-") + ".ts";
    const isUnchecked = isOpened && isScript(path), added: Node[] = [], gone: Node[] = [];
    const ofStreams = new Map<string, string>(), servers = new Set<string>();
    const moved = (module: string, name: string): string => "moved_" + module.replaceAll("/", "_") + "_" + name;
    const spelled = new Set<string>(), taken = isOpened && !path.startsWith(this.dir) ? takenWhole(program, spelled) : [];
    for (const owner of ["Bun", "Intl"]) if (taken.includes(owner) || taken.includes(owner + ".")) outgrown.add(owner);
    let isNeeded = false, depth = 0;
    const moves = (module: string, name: string, as: string): boolean => {
      const ways = (this.parts.get(module + (outgrown.has(module) ? "! " : " ") + name) ?? this.parts.get(module + (outgrown.has("-") ? "!- " : " ") + name) ?? this.parts.get(module + " " + name) ?? "").split("?"), file = ways[isOpened ? 0 : ways.length - 1], isPlain = !file.includes("/");
      isNeeded ||= file !== "" && isPlain;
      if (file === "" || (isPlain && !isOpened)) return false;
      if (file !== GLOBAL) wanted.set("{" + name + " as " + as + "}", isPlain ? to + file + ".ts" : "node:" + file);
      else if (as !== name) others.set(as, name);
      return true;
    };
    allDeclared(program, declared);
    const hidden = new Set<Node>(path.startsWith(this.dir) ? [] : namesakes(program));
    for (const n of hidden) n.str = " " + n.str;
    const sources = new Map<string, string>(), moduleOf = (f: Node): string => (f.kind === K.Dot ? wholes.get(pathOf(f.a).replace(".promises", "")) : sources.get(f.str)) ?? "";
    for (const s of program.list) for (const spec of s.kind === K.Import ? s.list : []) if (spec.raw === spec.str) sources.set(spec.raw, s.str.replace("node:", ""));
    if (path.startsWith(this.dir)) wholes.set("binding", "binding");
    else this.noteOutgrown(program, isUntyped, isOpened, outgrown);
    for (const name of ["process", "console", "Intl", "Bun"]) if (!declared.has(name)) wholes.set(name, name);
    if (!declared.has("performance") || sources.get("performance") === "perf_hooks") wholes.set("performance", "performance");
    for (const root of isOpened ? ["globalThis", "global", "self"] : NONE.slice()) for (const name of declared.has(root) ? NONE.slice() : ["process", "console", "Intl", "Bun", "performance"]) wholes.set(root + "." + name, name);
    const bringsTypes = (s: Node): boolean => (s.kind === K.Import || s.kind === K.ExportNamed) && (s.has(F.TypeOnly) || (s.list.length > 0 && s.list.every(spec => spec.has(F.TypeOnly))));
    for (const s of program.list.filter(it => bringsTypes(it) && (it.str === "bun" || this.wholes.includes(" " + it.str.replace("node:", "") + " ")))) {
      const file = s.str === "bun" && s.kind === K.Import ? s.list.find(spec => spec.str === "BunFile") : undefined;
      if (file === undefined) program.list.splice(program.list.indexOf(s), 1);
      else (s.str = "node:bun/files"), s.list.splice(0, s.list.length, file);
    }
    for (const s of program.list) {
      if ((s.kind !== K.Import && s.kind !== K.ExportAll && !(s.kind === K.ExportNamed && s.has(F.From))) || s.has(F.TypeOnly)) continue;
      const module = s.str.replace("node:", ""), isOnlyPlain = this.wholes.includes(" " + module + " ") || outgrown.has(module + "*"), isPlain = isOpened && (isOnlyPlain || this.wholes.includes(" " + module + "? "));
      const mayLack = isUnchecked || (isOpened && (module === "worker_threads" || module === "constants")), isLacked = mayLack && s.kind === K.Import && this.isMissing(module);
      for (const spec of mayLack && s.kind === K.Import && this.namesOf(module).length > 0 ? s.list.filter(it => !it.has(F.TypeOnly)) : []) {
        const isWhole = spec.str === "*" || spec.str === "default";
        if (isWhole ? !isLacked : this.offers(module, spec.str) || ["promises", "types"].includes(spec.str)) continue;
        if (isWhole) tables.add(spec.raw), wholes.set(spec.raw, module);
        else added.push(statement("const _0: any = " + this.standIn(module, spec.str) + ";", [named(spec.raw, s)], s));
        s.list.splice(s.list.indexOf(spec), 1);
      }
      if (isLacked) gone.push(s);
      isNeeded ||= isOnlyPlain;
      if (isPlain) s.str = to + fileOf(module);
      if (module.startsWith("typed:")) s.str = module.replace("typed:", "node:");
      for (const spec of s.kind === K.Import ? s.list.filter(it => !it.has(F.TypeOnly)) : []) {
        const isTable = isPlain && (spec.str === "*" || (spec.str === "default" && !CALLED.includes(" " + module + " ")));
        if (spec.str === "*" || spec.str === "default") wholes.set(spec.raw, module);
        if (spec.str === "*" && !CALLED.includes(" " + module + " ")) stars.add(spec.raw);
        if (module === "http" && spec.str !== "request") servers.add(spec.str === "createServer" ? spec.raw : spec.raw + ".createServer");
        if (module === "stream" && (spec.str === "pipeline" || spec.str === "finished")) ofStreams.set(spec.raw, spec.str);
        if (isTable) tables.add(spec.raw), wanted.set("* as " + spec.raw, s.str);
        if (isPlain && !isTable && s.num === 1) noted?.use(ownerOf(module) + "." + spec.str);
        if (isOpened && module.startsWith("assert") && spec.str === "strict") wholes.set(spec.raw, "assert/strict");
        if (isOpened && (AS_VALUES.includes(" " + module + " ") || module.startsWith("assert")) && wholes.has(spec.raw)) tables.add(spec.raw);
        if (spec.str === "*" && noted !== null && tables.has(spec.raw)) spaces.add(spec.raw);
        if (isOpened && module === "util" && spec.str === "types") tables.add(spec.raw), wholes.set(spec.raw, "util/types");
        const isGlobal = module === "console" && wholes.has(spec.raw);
        if (isGlobal) others.set(spec.raw, module), wholes.set(module, module);
        if (isTable || isGlobal || moves(module, spec.str, spec.raw)) s.list.splice(s.list.indexOf(spec), 1);
        if (isPlain && spec.str === "promises" && module === "fs") wholes.set(spec.raw, "fs/promises"), tables.add(spec.raw);
      }
    }
    const hasHandles = program.list.some(s => s.kind === K.Import && (isOpened ? s.str === to + "fs.ts" || s.str === to + "fs-promises.ts" : s.str.endsWith("fs/promises") || s.list.some(spec => spec.str === "promises")));
    if (!isOpened && !path.startsWith(this.dir) && digestsFlow(program)) wanted.set("{         }", "node:crypto/flowing");
    let takesRoot = false, hasBodies = false, hasShared = false, hasStreams = false, matchesGlobs = false;
    const tableAt = (n: Node | null): string => {
      const at = pathOf(n), isLater = at.endsWith(".promises") && tables.has(at.slice(0, -9)) && wholes.get(at.slice(0, -9)) === "fs";
      return noted === null ? "" : isLater ? ownerOf("fs/promises") : tables.has(at) && !spaces.has(at) ? ownerOf(wholes.get(at)!) : "";
    };
    const look = (n: Node): Node => {
      hasShared ||= !path.startsWith(this.dir) && n.kind === K.Ident && n.str === "SharedArrayBuffer" && !declared.has("ArrayBuffer") && !declared.has(n.str);
      hasStreams ||= n.kind === K.Ident && n.str === "ReadableStream";
      takesRoot ||= noted !== null && n.kind !== K.Dot && !(n.kind === K.Unary && n.op === T.Typeof) && partsOf(n).some(part => part.kind === K.Ident && (part.str === "globalThis" || part.str === "global" || part.str === "self") && !declared.has(part.str));
      matchesGlobs ||= n.str === "matchesGlob";
      hasBodies ||= !path.startsWith(this.dir) && ((n.kind === K.Ident && OF_BODIES.includes(" " + n.str + " ") && !declared.has(n.str)) || ["Bun.file", "Bun.serve", "Bun.fetch"].includes(pathOf(n)));
      const target = n.kind === K.Assign || (n.kind === K.Unary && n.op === T.Delete) ? bare(n.a!) : null, owner = tableAt(target?.a ?? null);
      if (owner !== "" && target!.kind === K.Dot) noted!.change(owner, target!.str);
      else if (owner !== "" && target!.kind === K.Index) noted!.take(owner, true);
      else if (n.kind === K.Assign && n.a!.kind === K.Dot) {
        const alike = [wholes.get(pathOf(n.a!.a)), wholes.get(pathOf(n.a))];
        patched.add(pathOf(n.a!.a));
        for (const [other, of] of wholes) if (alike.includes(of)) patched.add(other);
      }
      if (enters(n)) each(n, look);
      return n;
    };
    const table = (n: Node, module: string, isSpace: boolean = false): Node => {
      const isCalled = CALLED.includes(" " + module + " "), isKnown = isSpace && this.namesOf(module).length > 0;
      if (module.startsWith("assert")) wanted.set("{" + (module === "assert" ? "loose" : "strict") + " as " + moved(module, "default") + "}", to + "assert-value.ts");
      else if (isKnown && isCalled) wanted.set("{default as " + moved(module, "default") + "}", to + fileOf(module));
      if (isKnown) return statement("$$spaceOfNode(" + JSON.stringify(module) + ", _0, $$atFirst);", [isCalled ? named(moved(module, "default"), n) : table(n, module)], n).a!;
      if (!isSpace) noted?.take(ownerOf(module), false);
      if (module === "path" && !isSpace && moves(module, "posix", "moved_posix")) return named("moved_posix", n);
      if (module.startsWith("assert")) return named(moved(module, "default"), n);
      const names = new Set<string>(), made = statement((isSpace ? "$$spaceOf(" : "$$tableOf(") + JSON.stringify(module) + ", () => ({}));", [], n).a!;
      const isTyped = AS_VALUES.includes(" " + module + " "), isThere = !this.isMissing(module);
      if (isThere) this.exportsOf((isTyped ? "../node-" : "") + fileOf(module), names);
      if (module === "util") names.add("types");
      for (const key of this.parts.keys()) if (key.startsWith(module + " ") || key.startsWith(module + "!")) names.add(key.slice(key.indexOf(" ") + 1));
      if (isThere) wanted.set("* as whole_" + fileOf(module).slice(0, -3).replaceAll("-", "_"), isTyped ? "node:" + module : to + fileOf(module));
      for (const name of names) {
        const isMoved = moves(module, name, moved(module, name)), isGlobal = isTyped && !isMoved && (name < "a" || name === "performance");
        if (!isMoved && !isThere) continue;
        const value = isGlobal && declared.has(name) ? statement("globalThis." + name + ";", [], n).a! : module + name === "fspromises" ? table(n, "fs/promises") : module + name === "utiltypes" ? table(n, "util/types") : named(isMoved ? moved(module, name) : isGlobal ? name : "", n);
        const all = named("whole_" + fileOf(module).slice(0, -3).replaceAll("-", "_"), n);
        made.list[1].a!.list.push(statement("({ " + name + ": " + (value.kind === K.Ident && value.str === "" ? "_1." + name : "_0") + " });", [value, all], n).a!.list[0]);
      }
      const inBun = this.namesOf(module).map(it => (it.indexOf("=") > 0 ? it.slice(0, it.indexOf("=")) : it)), order = inBun.map(it => it.replace("=", "")), all = made.list[1].a!;
      for (const name of inBun) {
        const lacked = module.startsWith("path/") ? name.slice(1) + ": void 0" : "get " + name.slice(1) + "() { return $$lacked(); }";
        if (!all.list.some(p => p.a!.str === name.replace("=", ""))) all.list.push(statement("({ " + (name.startsWith("=") ? lacked : name + ": " + this.standIn(module, name)) + " });", [], n).a!.list[0]);
      }
      if (order.length === 0 || isCalled || module === "module") return made;
      const sorted = all.list.filter(p => order.includes(p.a!.str)).sort((a, b) => order.indexOf(a.a!.str) - order.indexOf(b.a!.str));
      all.list.length = 0;
      all.list.push(...sorted);
      made.list.push(statement("true;", [], n).a!);
      return made;
    };
    const visit = (n: Node, isHead: boolean): Node => {
      if (!enters(n)) return n;
      const member = n.kind === K.Dot && tableAt(n.a) !== "" ? tableAt(n.a) + "." + n.str : "";
      const isStatic = n.kind === K.Dot && !patched.has(pathOf(n.a)) && noted?.isChanged(member) !== true, of = !isStatic ? undefined : n.a!.str === "performance" && wholes.get(pathOf(n.a!.a)) === "perf_hooks" ? "performance" : wholes.get(pathOf(n.a));
      if (member !== "" && n.str !== "posix" && n.str !== "win32") noted!.use(member);
      const key = (n.kind === K.Prop || n.kind === K.Member) && !n.has(F.Computed) ? n.a : null;
      if (n.kind === K.ForOf && n.has(F.Async) && pathOf(n.b) === "console" && wholes.has("console") && moves("console", "lines", "moved_lines")) n.b = statement("_0();", [named("moved_lines", n)], n).a!;
      if (path.startsWith(this.dir) && required(n).startsWith("internal/")) {
        const name = required(n).slice(9), as = "script_" + name.replaceAll("-", "_"), isOwn = existsSync(this.dir + "host-" + name + ".ts");
        if (name.includes("/") || (depth > 0 && !isOwn)) return statement("$$script(" + JSON.stringify(name) + ");", [], n).a!;
        wanted.set("{exports as " + as + "}", to + (isOwn ? "host-" : SCRIPT) + name + ".ts");
        return named(as, n);
      }
      if (path.startsWith(this.dir) && n.kind === K.Dot && required(n.a) !== "") {
        const module = required(n.a), as = moved(module, n.str);
        if (!module.startsWith("internal/")) return module !== "crypto" && moves(module, n.str, as) ? named(as, n) : statement("$$script(" + JSON.stringify(module) + ")." + n.str + ";", [], n).a!;
      }
      const answer = n.kind === K.Call && !isOpened && servers.has(pathOf(n.a)) && n.list.at(-1)?.kind === K.Func ? n.list.at(-1)!.list.at(1) : undefined;
      if (answer?.c === null && answer!.b === null) {
        wanted.set("{ServerResponse as moved_ServerResponse}", "node:http");
        answer!.c = statement("0 as moved_ServerResponse;", [], answer!).a!.b;
      }
      if (n.kind === K.Ident && tables.has(n.str) && !isHead) return table(n, wholes.get(n.str)!, spaces.has(n.str));
      if (n.kind === K.Dot && n.str === "default" && stars.has(pathOf(n.a)) && tables.has(pathOf(n.a))) return table(n, wholes.get(pathOf(n.a))!);
      if (of === "util" && n.str === "types" && isOpened && !isHead) return table(n, "util/types");
      if (of?.startsWith("assert") === true && n.str === "strict" && isOpened) return table(n, "assert/strict");
      if ((n.kind === K.Ident || (takesRoot && (n.kind === K.Str || n.kind === K.Dot))) && !declared.has(n.str)) moves("-", n.str, n.str);
      if (n.kind === K.Call && n.a!.str === "promisify" && moduleOf(n.a!) === "util" && ["setTimeout", "setImmediate"].includes(pathOf(n.list.at(0) ?? null)) && !declared.has(n.list[0].str)) {
        return statement(n.list[0].str === "setTimeout" ? "((delay, value) => $$after(delay, value));" : "(value => $$soon(value));", [], n).a!;
      }
      const promised = n.kind === K.Call && n.a!.str === "promisify" && !isOpened && moduleOf(n.a!) === "util" ? pathOf(n.list.at(0) ?? null) : "", cut = promised.lastIndexOf(".");
      if (cut < 0 ? ofStreams.has(promised) : wholes.get(promised.slice(0, cut)) === "stream" && ["pipeline", "finished"].includes(promised.slice(cut + 1))) {
        const name = ofStreams.get(promised) ?? promised.slice(cut + 1);
        wanted.set("{" + name + " as promised_" + name + "}", "node:stream/promises");
        return named("promised_" + name, n);
      }
      if (of === "fs" && n.str === "promises" && isOpened && !isHead) return table(n, "fs/promises");
      if (of !== undefined && moves(of, n.str, moved(of, n.str))) return named(moved(of, n.str), n);
      if (isUnchecked && of !== undefined && this.namesOf(of).length > 0 && !CALLED.includes(" " + of + " ") && !this.offers(of, n.str) && !["promises", "types", "default"].includes(n.str)) return statement("_0." + n.str + ";", [table(n.a!, of, spaces.has(pathOf(n.a)))], n).a!;
      if (of === "binding") return statement("$$lacking();", [], n).a!;
      if (n.kind === K.Dot && n.str === "supportedLocalesOf" && moves("Intl", n.str, "moved_" + n.str)) return named("moved_" + n.str, n);
      if (n.kind === K.Dot && (n.str === "fromWeb" || n.str === "toWeb") && !path.startsWith(this.dir)) wanted.set("{ }", isOpened ? to + "stream-bridges.ts" : "node:stream/web");
      if (n.kind === K.Str && isOpened && hasStreams && (n.str === "bytes" || n.str === "byob") && !path.startsWith(this.dir)) wanted.set("{    }", to + "stream-web-bytes.ts");
      if (n.kind === K.Dot && n.str.endsWith("ObjectURL") && pathOf(n.a) === "URL" && moves("URL", n.str, "moved_" + n.str)) return named("moved_" + n.str, n);
      const takesBody = n.kind === K.ObjectPat ? n.list.some(p => p.a?.str === "body") : n.kind === K.Dot ? n.str === "body" || n.str === "stream" : n.kind === K.Ident && n.str.endsWith("Stream");
      if (n.kind === K.Dot && !isOpened && (n.str === "importKey" || n.str === "generateKey") && pathOf(n.a).endsWith("subtle")) wanted.set("{       }", "node:crypto/subtle");
      if (hasBodies && takesBody) wanted.set("{  }", isOpened ? to + "body-streams.ts" : "node:stream/web");
      if (n.kind === K.Binary && n.op === T.Instanceof && pathOf(n.b) === "ArrayBuffer" && hasShared) return statement("$$isUnshared(_0);", [visit(n.a!, false)], n).a!;
      if (n.kind === K.Dot && isOpened && outgrown.has("-") && (n.str === "deriveBits" || n.str === "deriveKey") && !path.startsWith(this.dir)) wanted.set("{   }", to + "crypto-agreement.ts");
      for (const it of n.kind === K.Call && n.a!.str.startsWith("readdir") && moduleOf(n.a!).startsWith("fs") ? n.list.filter(arg => arg.kind === K.Object) : n.list.slice(0, 0)) {
        const at = it.list.findIndex(p => p.a?.str === "withFileTypes" && p.b?.kind === K.False);
        if (at >= 0) it.list.splice(at, 1);
      }
      if (n.kind === K.Dot && hasHandles && OF_HANDLES.includes(n.str) && (isOpened || !wholes.has(pathOf(n.a)))) wanted.set("{}", isOpened ? to + "fs-handle-streams.ts" : "node:fs/handle/streams");
      if (n.kind === K.Call && path.startsWith(this.dir + SCRIPT)) for (let i = 0; i < n.list.length; i++) if (pathOf(n.list[i]) === "arguments") n.list[i] = statement("[..._0];", [n.list[i]], n).a!;
      if (n.kind === K.Decl && path.startsWith(this.dir + SCRIPT) && pathOf(n.b) === "arguments") n.b = statement("[..._0];", [n.b!], n).a!;
      if (n.kind === K.Dot && path.startsWith(this.dir + SCRIPT) && pathOf(n) === "arguments.length") return statement("[..._0].length;", [n.a!], n).a!;
      if (n.kind === K.NewTarget && path.startsWith(this.dir + SCRIPT)) return statement("$$isMade(this);", [], n).a!;
      depth += n.kind === K.Func ? 1 : 0;
      const asserts = n.kind === K.Call && n.a!.kind === K.Ident && wholes.get(n.a!.str)?.startsWith("assert") === true && !spaces.has(n.a!.str);
      each(n, part => (part === key ? part : visit(part, (isStatic || asserts) && part === n.a)));
      depth -= n.kind === K.Func ? 1 : 0;
      if (n.kind === K.Prop && n.b?.kind === K.Call) n.flags &= ~F.Shorthand;
      return n;
    };
    look(program);
    for (const owner of noted === null ? [] : taken) {
      const names = [...new Set([...this.parts.keys()].filter(key => key.startsWith(owner + " ") || (key.startsWith(owner + "! ") && outgrown.has(owner))).map(key => key.slice(key.indexOf(" ") + 1)))].filter(name => spelled.has(name) && moves(owner, name, moved(owner, name)));
      const lacked = this.namesOf(owner + ".").filter(name => spelled.has(name) && !this.parts.has(owner + " " + name) && !this.parts.has(owner + "! " + name) && !noted!.knows(owner + "." + name)).map(name => JSON.stringify(name) + ": $$lackedFunction(" + JSON.stringify(owner + "." + name) + ")");
      if (names.length + lacked.length > 0) added.push(statement("$$filled($$globalObject(" + JSON.stringify(owner) + "), " + JSON.stringify(owner) + ", { " + [...names.map((name, i) => name + ": _" + i), ...lacked].join() + " });", names.map(name => named(moved(owner, name), program)), program));
    }
    visit(program, false);
    for (const s of gone) program.list.splice(program.list.indexOf(s), 1);
    for (const s of added) program.list.splice(program.list.findLastIndex(it => it.kind === K.Import || (it.kind === K.Expr && it.a!.kind === K.Str && it === program.list[0])) + 1, 0, s);
    const at = program.list.at(0)?.a?.kind === K.Str ? 1 : 0;
    const rename = (n: Node): Node => {
      if (n.kind === K.Ident) n.str = others.get(n.str) ?? n.str;
      each(n, rename);
      return n;
    };
    if (others.size > 0) rename(program);
    for (const n of hidden) n.str = n.str.slice(1);
    isNeeded ||= outgrown.has("stream") && [...wanted.values(), ...program.list.map(s => s.str)].some(from => STREAMING.includes(" " + from.replace("node:", "") + " "));
    const takes = (file: string): boolean => [...wanted.values(), ...program.list.map(s => s.str)].includes(to + file + ".ts");
    if (matchesGlobs && !path.startsWith(this.dir) && takes("path-flavours")) wanted.set("{        }", to + "path-flavours-glob.ts");
    const uses = (module: string): boolean => [...wanted.values()].includes("node:bun/" + module), asks = uses("fetch") || uses("websocket") || ["node-fetch", "isomorphic-fetch"].some(takes);
    const dials = !isOpened && [...wanted.values(), ...program.list.filter(s => !bringsTypes(s)).map(s => s.str)].some(from => ["http", "net/sockets", "dns", "dns/promises"].includes(from.replace("node:", "")));
    const places = !path.startsWith(this.dir) && (asks || dials || uses("serve") || DIALERS.some(takes)) ? new Places(program) : null;
    if (places?.needNames === true && DIALERS.some(takes)) wanted.set("{     }", to + "dns-servers.ts");
    if (places?.needNames === true && dials) wanted.set("{     }", "node:io/names");
    if (places !== null && ((asks && places.needNames) || ((asks || uses("serve")) && places.namesTls))) wanted.set("{      }", "node:bun/secure");
    for (const [names, from] of wanted) program.list.splice(at, 0, importOf(names, from));
    return isNeeded;
  }
}

/** Names with `$$` are the library's. */
export function admitToLibrary(n: Node): Node {
  if (n.kind === K.Ident && n.str.startsWith("$$")) n.str = "%" + n.str;
  each(n, admitToLibrary);
  return n;
}

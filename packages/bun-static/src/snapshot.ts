// Runs the top-level statements that come before the program's first contact with the outside world.
// What they leave behind is the constant heap that the rest is compiled against.

import { edenGC, fullGC } from "bun:jsc";
import { readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { types } from "node:util";
import vm from "node:vm";
import { findAddressings, isHeld, shareHeld, usesFFI } from "./addresses";
import { IMPORTS_STREAMS, LOADS_STREAMS } from "./bundle";
import type { Unit } from "./engine";
import { hasManyHoles, MOST_HOLES } from "./holes";
import { HOME, ownFile } from "./home";
import { idleParameter, stopAsyncFunctions, stopInsideOf, stopOf, textWithoutStops, WATCH_JOBS } from "./jobs";
import {
  casePairs,
  evaluates,
  evaluatorPrelude,
  homesOfOverrides,
  HOST_DATA,
  LIMITS_FROM_DISK,
  MAKES_WEAK_REFERENCES,
  mayEvaluate,
  MOSTLY_STATIC,
  NAMES_VM,
  OPEN_PRELUDE,
  postsMessages,
  PRELUDE,
  propertiesIn,
  spelledPrelude,
  takesGifts,
  TESTS_FOR_WORKER,
  TWINS,
  USES_HASHES,
} from "./library";
import { COMMON_JS_ENTRY, READS_DISK, runsScripts, TAKES_PRELOADS } from "./loader";
import { declarationsOf, makerOf, WATCH_FUNCTION } from "./made";
import { MARKS_NAMESPACES, WATCH_NAMESPACES, withMarksOfBuild } from "./namespaces";
import { mayName, renamedFor } from "./open/eval";
import { stackMender, UNWRITTEN, type Origins } from "./origins";
import { mentions, parse, statementsOf } from "./parse";
import { inputsOf, isModuleLevel, postpone, resultsOf } from "./postpone";
import { capturedLocals, leavesLittleMore, Queues } from "./queues";
import { RUNTIME } from "./runtime";
import {
  functions as allFunctions,
  awaits,
  boundNames,
  children,
  HIDDEN,
  isClass,
  isFunction,
  isHoistedClass,
  isReserved,
  keepFunctionsOf,
  originalNames,
  prefixOfName,
  PRIVATE,
  privateMembers,
  resolve,
  says,
  UNDECLARED,
  type Fn,
  type Node,
  type Var,
} from "./scope";
import { EARLY_CLOCK, namesForEngine, rulesOf, Signatures } from "./signatures";
import { hasComment } from "./skim";
import { ProgramText, statedModules } from "./text";
import { clock, ToolFailure } from "./tools";
import { forgetClasses, MAX_BYTES, MAX_LENGTH, MAX_TEXT } from "./types";
import { EmbeddedModules } from "./wasm";
import { runsWebAssembly } from "./webassembly/find";
import { conform, finerNodes, refusals } from "./wording";

const MAKES_BYTES = /\b(Buffer|DataView|(Int|Uint)(8|8Clamped|16)Array)\b/;
/** These take the bytes of any view. */
const passesBytes = (source: string) =>
  /(32|64)Array\b/.test(source) && /\b(crypto|zlib|fs|TextDecoder)\b/.test(source);
/** Also on the way to a text, or from one. */
const READS_BYTES =
  /\b((read|write|append)File|(read|write)Sync|createReadStream|TextEncoder|btoa|createH(ash|mac)|crypto|zlib|Bun\.write)|\.(bytes|arrayBuffer|text|json)\(\)|\bprocess\.stdin\b/;

/** A direct `eval` in the scope where a function was created. */
export type Env = (code: string, value?: unknown) => any;
export interface Closure {
  fn: Fn;
  env: Env;
  home?: object;
  /** Of a class: itself, and the computed keys of its fields by their position in the source. */
  value?: Function;
  fieldKeys?: Map<number, unknown>;
  /** For a method of a run-time class, the build-time closure that makes the class. */
  within?: Closure;
  receiver?: string | Function;
  /** The built-in that it replaces, and the arguments that make the engine run that instead if they are the engine's. */
  native?: unknown;
  inspects?: number[];
}
/** A class that the build has made. */
interface Evaluation {
  value: Function;
  /** What the keys of its private names end in. */
  suffix: string;
  /** Its private methods and accessors. */
  members: Map<string, PropertyDescriptor>;
}
export interface Global {
  id: number;
  v: Var;
  env: Env;
  value: unknown;
  initialized: boolean;
  constant: boolean;
}
export type Key = string | symbol;
/** Keys, by the path of a built-in. */
export type Changes = Map<string, Key[]>;
/** The build has made something that the image cannot hold. Made at run time, it would be fine. */
export class NeedsRunTime extends Error {
  constructor(
    what: string,
    public changed?: Changes,
  ) {
    super(`unsupported: ${what}`);
  }
}
export class TooSparse extends NeedsRunTime {}
export interface SnapshotOptions {
  origins?: Origins;
  assumeEnv?: boolean;
  signatures?: string;
  /** Whether there is an engine to fall back to. */
  mixed?: boolean;
  /** A static hash is no stream, so one that the engine may get has to be made there. */
  sharesHashes?: boolean;
  /** Whether the bytes of a very large file stay in the engine. */
  leavesBytes?: boolean;
  /** Whether the bodies of requests and responses are kept apart from the values of the engine. See bodies.ts. */
  typesBodies?: boolean;
  /** Whether preloads run ahead of what is left of the top level. */
  awaitsPreloads?: boolean;
  /** Whether the same statements have kept the time limit for an earlier plan, if only just. */
  wasInTime?: boolean;
  /** As in the options of the build. A program in parts has that in its header. */
  inlinesFiles?: boolean;
  /** Whether there are dynamic objects. */
  open?: boolean;
  /** Leave all of the initialization to run time. */
  runsNothing?: boolean;
  /** Stop before the statement that makes too many. See holes.ts. */
  avoidsHoles?: boolean;
  /** The texts of functions that are only made at run time. See `readers` in queues.ts. */
  lateFunctions?: Set<string>;
  /** Do not look for those. */
  makesReaders?: boolean;
  /** The path of the engine's program at run time. */
  script?: string;
  /** All that is known of a program that is compiled in parts. `source` is then empty, and the prelude has runtime/open/parts.js. */
  parts?: {
    words: Set<string>;
    text: ProgramText;
    hasSystem: boolean;
    isShort: boolean;
    /** These are for parts/stock. */
    mentions?: Record<string, boolean>;
    unspelled?: Unspelled[];
  };
}
/** What a member of a stand-in is instead, for a program that does not spell its key. */
export type Unspelled = [holder: object, key: string, PropertyDescriptor];
/** With the attributes that the engine's has. */
export function describeGlobal(name: string, found: PropertyDescriptor) {
  const {
    writable = true,
    enumerable = false,
    configurable = true,
  } = Object.getOwnPropertyDescriptor(globalThis, name) ?? {};
  return { ...found, ...("value" in found && { writable }), enumerable, configurable };
}
/** Runs no getter. */
export function functionName(f: unknown): string | undefined {
  const name = Object.getOwnPropertyDescriptor(Object(f), "name")?.value;
  return typeof name === "string" ? name : undefined;
}
/** What a program does not spell, it hardly uses, and inference need not allow for. */
/** Whether a member of a global is read or destructured, also by way of a variable that has been given that global. */
function readsMember(text: ProgramText, global: string, key: string) {
  const aliases = text.all(RegExp(String.raw`${global}[;,](?<=(?<![\w$])([\w$]+) = (?:\w+\.)?${global}.)`, "g"));
  return [global, ...aliases].some(alias => {
    const name = String.raw`${RegExp.escape(alias)}(?![\w$])(?<![\w$].{${alias.length}})`;
    // A short name stands for other things too, whose methods are called.
    const read = String.raw`(\??\.|(\?\.)?\[["\x60])(${key})(?![\w(])`;
    // A minifier gives it to other variables further on.
    const near = alias.length < 3 ? String.raw`= (\w+\.)?${global}[;,][^]{0,3000}?` : "";
    return text.has(
      RegExp(String.raw`${near}${name}(${read}|(?<=\s(${key})[\s:,][^{}]{0,200}\} = (\w+\.)?[\w$]+)[;,])`),
    );
  });
}
const readsSymbolOfPatterns = (text: ProgramText) =>
  text.has(/Symbol\.(match|replace|search|split)/) ||
  readsMember(text, "Symbol", "match|matchAll|replace|search|split");
/** Without the system library, that is the engine's, which detaches each chunk. */
const makesByteStream = (text: ProgramText) =>
  !text.hasSystem && text.has(/\btype(:| =) "bytes"/) && text.has(/\benqueue\b/);
const transfers = (text: ProgramText) =>
  text.has(/\btransfer|postMessage|"byob"/) ||
  (text.has(/\bWebAssembly\b/) && text.has(".grow(")) ||
  runsWebAssembly(text);
const runsOtherCode = (text: ProgramText) =>
  text.own.has(NAMES_VM) || text.has(LIMITS_FROM_DISK) || mayEvaluate(text.own);
/** Code from a string may use these as well, which runtime/evaluator/texts.js looks out for. */
const SPELLINGS = {
  spreadable: /isConcatSpreadable/,
  patternProtocol: readsSymbolOfPatterns,
  ownPatterns: (text: ProgramText) =>
    readsSymbolOfPatterns(text) ||
    text.has(
      /extends RegExp|RegExp(\.prototype(?!\.\w+[.;,)])|\[Symbol|, Symbol)|\.exec = |(?<![.\w])exec(: |\(.*\) \{)|"(exec|lastIndex|flags|global|unicode)", \{|PrototypeOf\(\//,
    ),
  iteratorPrototypes:
    /PrototypeOf\((.*(\.iterator\]|\.(values|keys|entries|matchAll))\(|\w*\b[iI]t(er\w*)?\d*\))|\(\)\.__proto__|\bIterator\.prototype(?!\.\w+[.;,)])|Object\.prototype(\.|, ")return/,
  testRunner: (text: ProgramText) => text.has(/\buseFakeTimers\b/) && text.has(/"bun:test"\)|\bBun\.jest\(/),
  tracedTimers: /\bnode\.async_hooks\b/,
  // Or the flag, since a match can be printed or copied whole.
  indices: /\bindices\b|\/[gimsuvy]*d[gimsuvy]*([,;)]|\.exec\(|$)|RegExp\(.{1,200}, "[gimsuvy]*d[gimsuvy]*"\)/m,
  rawJSON: /\brawJSON\b/,
  converters: (text: ProgramText) => !text.hasSystem && text.has(/\bnew (Response|Request|Blob|Headers)\b/),
  newResponse: /\bnew Response\b/,
  newRequest: /\bnew Request\b/,
  newBlob: /\bnew Blob\b/,
  newHeaders: /\bnew Headers\b/,
  lastMatch: (text: ProgramText) =>
    text.has(
      /RegExp(\.(\$|last|left|right|input)|\[)|\.\$[1-9]\b|"\$1"\]|\b(lastParen|(left|right)Context)\b|\} = RegExp\b/,
    ) || readsMember(text, "RegExp", /lastMatch|input|\$([1-9_&+\x60']|(?=" \+|\$\{))/.source),
  defining: /definePropert|__define[GS]etter__/,
  restoresPrototype: /(setPrototypeOf\w*\)?\([^,\n]+,|\.__proto__ =) [\w.$]*[pP]roto/,
  emitterOfProcess: /\bprocess\._(events|maxListeners)/,
  closing: /preventExtensions|\bseal\b(?! \w)/,
  uncaught: /uncaughtException/i,
  unhandled: /unhandledRejection|\bModuleGraph\b/,
  emitterOptions:
    /captureRejections|defaultMaxListeners|errorMonitor|prototype\.(setM|_m)axListeners|\bsetMaxListeners\([^,)]+\)(?<!\.setMaxListeners\([^,)]+\))|(events|Emitter)\d*\.setMaxListeners|"warning"/,
  weak: MAKES_WEAK_REFERENCES,
  matchesPrivately: (text: ProgramText) => text.has(/\bdeepMatch\b/) && text.has(/^\s*(static )?#[\w$]+( =|;)/m),
  timeZone: /\bTZ\b|setTimeZone/,
  groups: (text: ProgramText) =>
    text.own.has(
      /group((?<=\bconsole\.group)|End\(\)(?<=\.groupEnd..)|(?<=\bgroup)(End|Collapsed)?\b[^{}]{0,200}\} = console\b)/,
    ),
  byteStreams: makesByteStream,
  transfer: transfers,
  detaches: (text: ProgramText) => transfers(text) || makesByteStream(text) || runsOtherCode(text),
  wasm: runsWebAssembly,
  nativeCode: /"bun:ffi"|\bBun\.FFI\b|\bdlopen\b|(?<!(With\(|[=!]== )")\.node["`]/,
  moduleGraphs: (text: ProgramText) => text.has(/\bModuleGraph\b/) || text.has(READS_DISK),
  sendsJSON: (text: ProgramText) => text.has(/\bResponse\.json\b/) && !text.has("rawJSON"),
  // Parsers have one too. So a key in a pattern only counts if that seems to be about an error.
  stack: (text: ProgramText) =>
    text.has(/\.stack\b(?!\.(push|pop|length)\b|\[)|\bstack\d* \} = (new |e)/) ||
    text.has(
      /\bstack(?=([,:][^{}();]{0,100}|\s+)\}( = |\) (=>|\{)))((?<=(catch \(\{|\bmessage[,:])[^{}();]{0,100})|[^{}();]{0,100}(\bmessage\b|\} = err))/,
    ),
  stackKey: /"stack"/,
  frameNames:
    /\bstack\b.{0,9}\.(split|match|replace|includes)\(|\.(exec|test)\(.*\bstack\)|prepareStackTrace|getCallSites/i,
  // A mere key does not count beside errors that have no place, since those would seem to have one.
  errorPlace: (text: ProgramText) =>
    text.has(/\.(line|column|sourceURL)\b|\b(line|column|sourceURL)\b[^{}();]{0,200}\} = /) ||
    (text.has(
      /"(line|column|sourceURL)\b|\b(line|column|sourceURL)(?<=[{,]\s+\w+)([,:][^{}();]{0,200}| = [^{}();]{0,200}|\s+)\}/,
    ) &&
      !text.has(/Error\.(prototype[,;)]|stackTraceLimit)|, Error\)/)),
  hooksTraces: (text: ProgramText) => text.has(/prepare|StackTrace\b(?<!captureStackTrace)/) || text.has(READS_DISK),
  embedded: (text: ProgramText) =>
    text.has(/"(file:\/\/)?\/\$bunfs\/|\bargv(\[1\]|\.(at|slice)\(1\b)/) ||
    // Without looking ahead, this would take quadratic time on a long line of arrays.
    (text.has(".argv;") && text.has(/^(?=.*\.argv;).*\[\w*, \w+\b.*\] = \w+\.argv;/m)),
  gifts: takesGifts,
  makesStreams: /\bnew (Readable|Transform)Stream\(/,
  forms: (text: ProgramText) => takesGifts(text) && text.has(/\b[fF]ormData\b/),
  // Neither a call of that method nor prose.
  thenables: /(?<!\.)\bthen\b(?! \w)|\.then\s*[?|&]*=(?!=)/,
  stringLimit: /ERR_STRING_TOO_LONG|MAX_STRING_LENGTH|kStringMaxLength|Cannot create a string longer/,
  readers: /\.getReader\(/,
  writesInEngine: (text: ProgramText) => !text.hasSystem && text.has(/\b(YAML|TOML|JSON5)\d*\.stringify\b/),
  messages: postsMessages,
  preloads: (text: ProgramText) => !text.hasSystem && (text.has(READS_DISK) || text.has(TAKES_PRELOADS)),
  endsModules: /^__annotations\.endModules\(\);$/m,
  warning: /"warning"/,
  bigViews: /\bBig(I|Ui)nt64Array\(/,
  parsesArguments: /\bparseArgs\b/,
  changesOptions: /\bexecArgv( =|\.(push|unshift|splice)(\?\.)?\(|\[|")/,
  listsHidden: /getOwnProperty(Names|Descriptors)|ownKeys/,
  showsHidden: /showHidden\b(?!: (false|!1))|%o|inspect\d*\(.{1,200}?, (true|!0)[,)]/,
  returnThis: /"return this"/,
  context: /"(node:)?(async_hooks|domain)"|\bModuleGraph\b/,
  leads: /\b__later\.leadsOf\b/,
  tickHooks: (text: ProgramText) => text.own.has(/\bcreateHook\b/),
  importsStreams: (text: ProgramText) => text.has(IMPORTS_STREAMS) && hasComment(text.own.source, IMPORTS_STREAMS),
  loadsStreams: (text: ProgramText) => text.own.has(LOADS_STREAMS),
  commonJSEntry: (text: ProgramText) => text.has(COMMON_JS_ENTRY) && hasComment(text.own.source, COMMON_JS_ENTRY),
  reparentsGlobal: /setPrototypeOf\((global(This)?|self)\b|\b(global(This)?|self)\.__proto__ = /,
  sharesMeta: /\bimport\.meta\.(__askPlugins|\w+ (\?\?|\|\|)?= )/,
  namesCache: /(?<!this\.)\b_cache\b/,
  addsLoader: /\.extensions\[[^\]]+\] = /,
  abortController: /["'\x60]abort-controller["'\x60]/,
  vm: (text: ProgramText) => text.own.has(NAMES_VM),
  sharesHashes: (text: ProgramText) => text.own.has(SHARES_HASHES),
};
const makesHashes = (text: ProgramText) => text.has(/\bcreateH(ash|mac)\b/) && text.has("crypto");
export const SHARES_HASHES = /\bpipe(line)?\(|\.end\(|\.copy\(/;
const ASYNC_ITERATOR = Object.getPrototypeOf(Object.getPrototypeOf(async function* () {}).prototype);
const STACKS = [DisposableStack, AsyncDisposableStack];
/** Of any realm. */
function isStack(o: unknown, kind: (typeof STACKS)[number]) {
  try {
    return (Reflect.get(kind.prototype, "disposed", o), true);
  } catch {
    return false;
  }
}
/** In characters. */
export const SMALL_SOURCE = 1.5e6;
/** What the compiler writes into the source. These are constants, and evaluated text must not find them on the global object. */
export const LINKED_GLOBAL = /^__(module|later|annotations|evalIn|parts)$/;
/** Only a small program with dynamic objects and without the system library has these. A large one spells too much. */
export const SMALL_SPELLINGS = {
  timeLimits: new RegExp(`^(?=[^]*(${NAMES_VM.source}))[^]*\\b(timeout|breakOnSigint)\\b`),
  limitsFromDisk: new RegExp(RegExp.escape(LIMITS_FROM_DISK)),
  entersContext: /\.enterWith(\?\.)?\(/,
  fakeTime: /^(?=[^]*("bun:test"|\bBun\.jest\b))[^]*(useFakeTimers|setSystemTime)/,
};
/** The prelude has this as `__mentions`. "smallSource" is that of a program for which SMALL_SPELLINGS count. */
export const mentionsOf = (text: ProgramText, smallSource = ""): Record<string, boolean> =>
  Object.fromEntries([
    ...Object.entries(SPELLINGS).map(([what, test]) => [
      what,
      typeof test === "function" ? test(text) : text.has(test),
    ]),
    ...Object.entries(SMALL_SPELLINGS).map(([what, pattern]) => [what, pattern.test(smallSource)]),
  ]);
/** The closure that made an object. It is only stored if something asks for `.constructor`. */
export const MAKER = HIDDEN + "maker";
export const isHidden = (key: Key) => typeof key === "string" && key.startsWith(HIDDEN);
const SLOT_PREFIXES = new RegExp(`(?!${PRIVATE}\\d)${HIDDEN}`, "g");
/** During the build, internal slots are properties. These would list them. */
const WATCH_KEYS = `__build_hide => {
  "use strict";
  for (const [holder, name] of [[Reflect, "ownKeys"], [Object, "getOwnPropertyNames"], [Object, "getOwnPropertyDescriptors"]]) {
    const original = holder[name];
    holder[name] = { [name](o) {
      return typeof o === "function" || (o && typeof o === "object") ? __build_hide(original(o)) : original(o);
    } }[name];
  }
}`;
function withoutKeys(listed: any, prefix: string) {
  if (!Array.isArray(listed)) {
    for (const key of Object.keys(listed)) if (key.startsWith(prefix)) delete listed[key];
    return listed;
  }
  // The program may have replaced the methods of its arrays.
  let length = 0;
  for (let n = 0; n < listed.length; n++)
    if (typeof listed[n] !== "string" || !listed[n].startsWith(prefix)) listed[length++] = listed[n];
  listed.length = length;
  return listed;
}

/** Data of the host that is the same in every process. */
const CONSTANTS =
  /^node:(buffer\.(k\w+Length|constants)|http\.(METHODS|STATUS_CODES)|zlib\.Z_(?!MAX_CHUNK)\w+|(fs|fs\/promises|os|http2|zlib|crypto)\.constants|constants\.[A-Z]\w+)$|^(Bun\.(version|revision)|process\.release|navigator\.userAgent)$/;
/** Settings, which have their defaults in a program that does not spell them. Code that copies a whole module reads them. */
const DEFAULTS =
  /^(Buffer\.poolSize|node:buffer\.INSPECT_MAX_BYTES|node:events\.(captureRejections|defaultMaxListeners|usingDomains|captureRejectionSymbol|errorMonitor))$/;
/** What is behind the name of a built-in in a word, as in Node's primordials. */
const JOINED_NAME =
  /(?<=\b(?:[A-Z]\w+Prototype|Object|Reflect|Math|Number|String|Array|JSON|Symbol|Promise|Date))(?!Prototype)[A-Z]\w+/g;
/** See `mayAssemble`. */
export function assemblerOf(source: string) {
  const all = (pattern: RegExp) => [...new Set(source.match(pattern))];
  const starts = all(/(?<=")[a-zA-Z]\w+(?=" \+)|(?<=`)[a-zA-Z]\w+(?=\$\{)/g);
  const ends = all(/(?<=\+ ")\w{3,}(?=")|(?<=\})\w{3,}(?=`)/g);
  const joined = new Set(
    all(JOINED_NAME).flatMap(word => [word, word.replace(/^Get/, "")].map(part => part.toLowerCase())),
  );
  return (name: string) =>
    joined.has(name.toLowerCase()) ||
    starts.some(part => name.startsWith(part)) ||
    ends.some(part => name.endsWith(part));
}
/** More constants, which are copied only for a program that spells them. */
const SPELLED_CONSTANTS =
  /^node:(os\.devNull|module\.builtinModules|zlib\.codes)$|^(process\.(isBun|revision|features|config)|navigator\.platform)$/;
/** Members that the build must not read, since that opens a stream or makes a client. */
const STATEFUL =
  /^(Bun|process)\.(std(in|out|err)|sql|SQL|postgres|redis|s3|nextTick|send|disconnect|channel|constructor)$/;
/** Code in a string that changes a member of a module. Only the engine's version would know. */
const CHANGES_MODULE =
  /(?:getBuiltinModule|require)\((?:\\"|'|"(?<=['\x60].{0,200}))[\w:/]+\\?["']\)(?:\.(\w+) *=[^=]|, *\\?["'](\w+)\\?["'], *\{)/g;
const BUILD_SCRIPT = "build:program";
const ENV = "(__build_code,__build_value)=>eval(__build_code)";
/** In milliseconds. It includes the engine's compiling of the script. */
const timeLimit = (source: string) => 5000 + Math.floor(source.length / 200);
/** How many times as long a run may take on a busy machine. */
const MAX_SLOWDOWN = 8;
function timeOfThread() {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
}
/** A compiled compiler interprets the program. Once this many milliseconds are used up, it leaves the build to a JIT. */
let patience = 300;
/** In bytes of the engine's heap. More data takes minutes to compile, and is made about as fast as it is paged in. */
const heapLimit = (source: string) => 48e6 + 40 * source.length;
/**
 * The function says whether what is alive has grown by that much. Of many calls, only those behind a slow statement look.
 * The first `known` statements have been seen to fit in an earlier run.
 */
function watchHeap(growth: number, known: number) {
  const limit = fullGC() + growth;
  let last = Infinity;
  return (done: number) => {
    const looks = done > known && (done < 100 || performance.now() > last + 5);
    const hasGrown = looks && edenGC() > limit && fullGC() > limit;
    return ((last = performance.now()), hasGrown);
  };
}
const MAX_POSTPONED = 40;
const MAX_PROBED = 8;
/** Each attempt parses and runs the whole program again. */
const MAX_RELOADED = 2e7;

const registerAll = (declared: Node[]) =>
  declared.map(f => (f.id.v.value === f ? `__build_fn(${f.id.name},${f.fn.id},${ENV});` : "")).join("");

/** From the computed key of its property. */
const takesName = (f: Node) =>
  isFunction(f) && !f.id && f.parent.type === "Property" && f.parent.computed && f.parent.value === f;
function givesStack(n: Node) {
  const p = n.parent;
  if (p.init === n) return p.id?.properties?.some((q: Node) => q.key?.name === "stack");
  if (p.object !== n || p.property?.name !== "stack" || n.type === "Super") return false;
  // The call must neither end a chain nor be taken for what `new` constructs.
  let whole = p;
  while (whole.parent.object === whole || whole.parent.callee === whole) {
    if ((whole = whole.parent).type === "NewExpression") return false;
  }
  for (let link = n; link; link = link.object ?? link.callee) if (link.optional) return false;
  return true;
}
const namesEval = (n: Node): boolean =>
  n.type === "SequenceExpression"
    ? namesEval(n.expressions.at(-1))
    : n.object?.name === "globalThis"
      ? !n.object.v && n.property.name === "eval"
      : n.name === "eval" && !n.v;
/** The names that a direct `eval` may declare for code that outlives the build. */
function unboundAround(at: Node) {
  while (at.parent && !isFunction(at)) at = at.parent;
  const names = new Set<string>();
  const visit = (n: Node, lasts: boolean) => {
    if (lasts && n.isUse && (!n.v || n.v.isUndeclared) && !(n.name in globalThis)) names.add(n.name);
    for (const c of children(n)) visit(c, lasts || isFunction(c));
  };
  if (!at.parent || at.fn.isSloppy) visit(at, !at.parent);
  return [...names];
}
const templates: Node[] = [];
/** Lets go of what an earlier attempt has left, and returns whether there was one. */
export function forgetSnapshots() {
  const hasAny = allFunctions.some(Boolean);
  (keepFunctionsOf(), forgetClasses(), finerNodes.clear(), refusals.clear(), (templates.length = 0));
  return hasAny;
}
/** By this private name, code inside a class finds out which evaluation it belongs to. */
const markOf = (n: Node) => `#__build_${n.ctor.id}`;
/** These lead to the functions that `__build_class` has put aside. */
function privateAccessors(n: Node) {
  let text = "";
  for (const { kind, key, static: isStatic } of privateMembers(n).filter(m => m.kind)) {
    const found = `__build_private(${n.ctor.id},o=>${markOf(n)} in o,"${key.slot}")`;
    if (isStatic) text += "static ";
    if (kind === "set") text += `set #${key.name}(x){${found}.set.call(this,x)}`;
    else text += `get #${key.name}(){return ${found}.${kind === "get" ? "get.call(this)" : "value"}}`;
  }
  return text;
}

/** What is instrumented spells one of these, or has a variable that is postponed or undeclared. */
const INSTRUMENTED = /[{`#]|=>|import|eval|stack|\\u/;
/** Of the source that is being instrumented: whether a node spells any of that. Most do not. */
let mayBeInstrumented: (n: Node) => boolean;
function instrumentAll(program: Node, source: string, filter: typeof mayBeInstrumented): string[] {
  mayBeInstrumented = filter;
  return program.body.map((s: Node) => instrument(s, source));
}
/** The text of each statement. */
function instrumented(program: Node, source: string, watched: Set<string>) {
  const pattern = [INSTRUMENTED.source, ...watched.values().map(RegExp.escape)].join("|");
  const known = templates.length;
  const texts = instrumentAll(program, source, mentions(source, new RegExp(pattern, "g")));
  if (process.env.BUN_STATIC_VERIFY) {
    templates.length = known;
    if (instrumentAll(program, source, () => true).some((text, n) => text !== texts[n]))
      throw new TypeError("something is missing from INSTRUMENTED");
  }
  return texts;
}
function instrument(n: Node, source: string): string {
  const text = idleParameter(n, n.parent) ?? instrumentUses(n, source);
  return n.parent.savedKey && n.parent.key === n ? `__build_fieldKey(${n.parent.start},(${text}))` : text;
}
function instrumentUses(n: Node, source: string): string {
  let text = instrumentParts(n, source);
  if (n.parent.key === n && n.parent.type === "Property" && takesName(n.parent.value))
    return `__build_fieldKey(-1,(${text}))`;
  const { callee } = n.parent;
  if (callee?.name === "eval" && !callee.v && n.parent.arguments[0] === n && n.type !== "SpreadElement")
    text = `__build_text((${text}),${[unboundAround(n), renamedFor(n.parent)?.map(p => p.key.name) ?? []].map(names => JSON.stringify(names))})`;
  if (callee && namesEval(callee) && n.parent.arguments[0] === n && n.type !== "SpreadElement")
    if (n.type !== "Literal" || text.includes("async")) text = `__build_async((${text}))`;
  if (givesStack(n)) text = `__build_stack((${text}))`;
  if (n.parent.type === "CatchClause" && n.parent.body === n && n.parent.param?.name)
    return `{__build_caught(${n.parent.param.name});${text}}`;
  if (n.ordinal !== undefined && n.parent.block === n)
    return `{__build_enter(${n.ordinal});try${text}finally{__build_leave(${n.ordinal})}}`;
  if (n.ordinal !== undefined) return `__build_enter(${n.ordinal});${text}\n;__build_leave(${n.ordinal});`;
  const target =
    n.type === "AssignmentExpression"
      ? n.left
      : n.type === "UpdateExpression"
        ? n.argument
        : n.parent.right === n && /^For(In|Of)/.test(n.parent.type) && n.parent.left;
  for (const { v } of target ? boundNames(target) : []) {
    if (!v?.isUndeclared) continue;
    const isStore = target !== (n.left ?? n.argument) || n.operator === "=";
    text = isStore ? `__build_declare(${v.id},(${text}))` : `(__build_need(${v.id}),${text})`;
  }
  const isNeeded = n.v?.isUndeclared && n.isUse && !n.written && n.parent.operator !== "typeof";
  if (isNeeded) text = `${n.parent.shorthand && !n.v.postponed ? `${n.name}:` : ""}(__build_need(${n.v.id}),${text})`;
  const isRead = n.v?.postponed && !n.written && n.v.refs.some((r: Var["refs"][0]) => r.node === n);
  if (!target && !isRead) return text;
  const used = [...(target ? boundNames(target) : []), ...(isRead ? [n] : [])].filter(id => id.v?.postponed);
  return used.length
    ? `${n.parent.shorthand ? `${n.name}:` : ""}(${used.map(id => `__build_use(${id.v.id})`)},${text})`
    : text;
}
function instrumentParts(n: Node, source: string): string {
  if ((n.type === "Identifier" || n.type === "Literal") && n.parent.body !== n) return source.slice(n.start, n.end);
  if (!mayBeInstrumented(n) && n.parent.body !== n && !n.savedKey) return source.slice(n.start, n.end);
  // A private method cannot be reached without an instance, so it starts as a public one. See `privateAccessors`.
  if (n.private && !n.private.field && n.parent.key === n) return `[Symbol.for("${n.slot}")]`;
  if (n.type === "TaggedTemplateExpression") {
    const values = n.quasi.expressions.map((e: Node) => `(${instrument(e, source)})`);
    return `((${instrument(n.tag, source)})(__build_strings(${templates.push(n) - 1}),${values}))`;
  }
  if (n.object?.meta?.name === "import" && n.property.name === "require") return "__module";
  if (n.meta?.name === "import" || n.type === "ImportExpression") return "__outside()";
  let text = "";
  let at = n.start;
  for (const c of n.shorthand ? [n.value] : children(n).sort((a, b) => a.start - b.start)) {
    text += source.slice(at, c.start) + instrument(c, source);
    at = c.end;
  }
  text += source.slice(at, n.end);

  const isBody = isFunction(n.parent) && n.parent.body === n;
  const stop =
    isBody &&
    (n.parent.async
      ? stopOf(n.parent, p => instrumentUses(p, source))
      : (n.parent.generator || n.parent.isForEngine) && "__outside()");
  if (n.type === "BlockStatement") {
    const marker = isBody ? `/*@${n.parent.fn.id}*/` : "";
    const { fn, params } = n.parent;
    const strict =
      isBody && fn.parent.isSloppy && !fn.isSloppy && params.every((p: Node) => p.v) ? `"use strict";` : "";
    return `{${strict}${stop ? `return ${stop};` : ""}${registerAll(n.scope.functions)}${text.slice(1, -1)}${marker}}`;
  }
  if (n.type === "ClassBody") {
    const fields = privateMembers(n.parent).flatMap(({ key: { name, private: found } }) =>
      found.field || found.slot.includes(" ")
        ? `if(#${name} in o)out("${found.slot}",${found.field ? `o.#${name}` : true});`
        : [],
    );
    const reader = fields.length ? `(o,out)=>{${fields.join("")}}` : "";
    return `{static ${markOf(n.parent)};static{__build_class(this,${n.parent.ctor.id},${ENV},${reader})}${privateAccessors(n.parent)}${text.slice(1)}`;
  }
  const isMethod = (p: Node) => p.type === "MethodDefinition" || p.method || p.kind === "get" || p.kind === "set";
  // The functions of modules share a script with a sloppy entry, and these can have no directive.
  if (isFunction(n) && n.fn.parent.isSloppy && !n.fn.parent.parent && !n.fn.isSloppy && !isMethod(n.parent)) {
    const length = n.params.findIndex((p: Node) => /^(Assignment|Rest)/.test(p.type)) >>> 0;
    if (n.type !== "FunctionDeclaration") text = `(()=>{"use strict";return ${text}})()`;
    else if (!n.params.every((p: Node) => p.v) && !n.async && !n.generator) {
      const [params, body] = [n.params.map((p: Node) => instrument(p, source)), instrument(n.body, source)];
      const counted = params.slice(0, length).map((_: string, k: number) => `__build_${k}`);
      text = `function ${n.id.name}(${counted}){"use strict";return((${params})=>${body})(...arguments)/*@${n.fn.id}*/}`;
    }
  }
  if (n.type === "ObjectExpression" && n.properties.some(isMethod)) text = `__build_methods(${text},${ENV})`;
  else if (isFunction(n) && n.type !== "FunctionDeclaration" && !isMethod(n.parent))
    text = `(__build_fn(${text},${n.fn.id},${ENV}))`;
  if (n.fn?.isSloppy && !n.fn.prelude && !n.fn.parent.isSloppy) {
    // Nothing inside of the script can be sloppy.
    const outer = [...n.fn.free].map(
      ({ name }) => `get ${name}(){return ${name}},set ${name}(__build_value){${name}=__build_value}`,
    );
    text = `__build_script(${JSON.stringify(`__build_outer=>{with(__build_outer)return ${text}}`)})({__proto__:null,${outer}})`;
  }
  return stop || text;
}

/** Puts each top-level declaration of a layer in the place of the earlier one that has its name, and the rest at the end. */
function override(layers: string[]) {
  const statements = new Map<unknown, string>();
  for (const text of layers)
    for (const s of statementsOf(text))
      statements.set((s.id ?? s.declarations?.[0].id)?.name ?? s, text.slice(s.start, s.end));
  return [...statements.values()].join("\n");
}

function load(source: string, prelude: boolean, open: boolean, forEngine: string[] = []) {
  const program: Node = parse(source);
  const main = resolve(program, prelude, open);
  program.async = source.includes("await") && awaits(program);
  const tracked: Node[] = [];
  const moved: [string, Fn][] = [];
  const watched = new Set<string>();
  const mayBeTracked = mentions(prelude ? "" : source, /[{]|=>/g);
  const track = (n: Node) => {
    const name =
      isFunction(n) && (/^__(commonJS|esm)$/.test(n.parent.callee?.name) ? n.parent.parent.id?.name : n.fn.name);
    if (forEngine.includes(name)) n.isForEngine = moved.push([name, n.fn]);
    if ((isModuleLevel(n) && !n.directive) || n.parent?.block === n) n.ordinal = tracked.push(n) - 1;
    if (n.callee?.name === "__later" && !n.callee.v)
      for (const v of resultsOf(n.arguments[0])) ((v.postponed = true), watched.add(v.name));
    if (!mayBeTracked(n) && n !== program) return;
    // What these helpers catch is thrown again.
    if (!/^__(commonJS|make|evaluate)$/.test(n.id?.name)) children(n).forEach(track);
  };
  if (!prelude) track(program);
  const texts = new Map<Node, string>();
  if (source.includes(UNDECLARED))
    for (const fn of allFunctions.slice(main.id))
      for (const v of fn.scope.vars.values()) if (v.isUndeclared) watched.add(v.name);
  for (const [n, text] of instrumented(program, source, watched).entries()) {
    const s = program.body[n];
    texts.set(s, (program.async && awaits(s)) || s.kind === "using" ? `__outside();${text}` : text);
  }
  const script = (run: Node[]) => {
    const rest = [...new Set<Node>(program.body).difference(new Set(run))];
    const body = `__build_env(${ENV});${registerAll(main.scope.functions)}
      ${run.map((s, i) => `__build_at(${i});${texts.get(s)}`).join("\n;")}
      ;__build_at(${run.length});return;${rest.map((s: Node) => texts.get(s)).join("\n;")}\n`;
    const head = `function __build_main(){${main.isSloppy ? "" : `"use strict";`}`;
    // In a block, a function could not share its name with another declaration.
    return program.async
      ? `(async ${head}try{${body}}catch(e){__build_threw(e)}})()`
      : `try{(${head}${body}})()}catch(e){__build_threw(e)}`;
  };
  const hoisted: Node[] = program.body.filter((s: Node) => !prelude && isHoistedClass(s) && s.id.v.early);
  for (const s of hoisted) s.id.v.early = false;
  return { main, script, tracked, moved, statements: [...new Set<Node>([...hoisted, ...program.body])] };
}

/** Whether a statement that is left to run time may give the base of a class another prototype, or replace a global one. */
function mayChangeBase({ v, name }: Node, rest: Node[], source: string) {
  if (!v) {
    const store = `(?<![\\w$])${RegExp.escape(name)}("\\])? (\\|\\||\\?\\?)?= `;
    return new RegExp(`${store}|\\b(global(This)?|window)(, ("${RegExp.escape(name)}"|\\{)|\\[\\w+\\] = )`).test(
      source,
    );
  }
  if (isClass(v.initializer) || v.scope.node.body.some((s: Node) => isClass(s) && s.id.v === v)) return false;
  return v.refs.some(({ node, fn }: Var["refs"][0]) => {
    const p = node.parent;
    if (p.superClass === node || p.callee === node || p.type === "BinaryExpression") return false;
    if (p.object === node && (p.parent.left !== p || !(p.computed || p.property.name === "prototype"))) return false;
    return !!fn.parent || rest.some(s => s.start <= node.start && node.end <= s.end);
  });
}
/** Whether evaluating a declaration earlier than written can only remove a TDZ error. */
function isInert(s: Node, done: Node[], mayChange: (base: Node) => boolean): boolean {
  if (s.type === "FunctionDeclaration") return true;
  const inert = (n: Node): boolean => {
    if (isFunction(n) || (n.type === "Literal" && !n.regex)) return true;
    if (n.type === "MemberExpression")
      return n.object.name === "Symbol" && !n.object.v && !n.computed && n.property.name in Symbol;
    if (!isClass(n) || n.body.body.some((m: Node) => isReserved(m.key?.name ?? m.key?.value))) return false;
    const base = n.superClass;
    if (base && base.type !== "Identifier") return false;
    if (base?.v && (base.v.reassigned || !declaredIn(base.v, done))) return false;
    if (base && mayChange(base)) return false;
    return n.body.body.every(
      (m: Node) =>
        m.type !== "StaticBlock" && (!m.computed || inert(m.key)) && (!m.static || !m.value || inert(m.value)),
    );
  };
  if (s.type !== "VariableDeclaration") return isClass(s) && inert(s);
  return s.declarations.every(
    (d: Node) =>
      d.id.v && !d.id.v.reassigned && (isClass(d.init) ? inert(d.init) : s.kind !== "var" && isFunction(d.init)),
  );
}

/** The variables of declarations that were moved up, which a statement in front of them may get at through a chain of names. */
function readTooEarly(main: Fn, moved: Node[], rest: Node[]): Var[] {
  const variablesOf = (s: Node): Var[] =>
    (s.declarations ?? [s]).flatMap((d: Node) => boundNames(d.id).map(id => id.v));
  const declarations = new Map<Var, Node>(main.node.body.flatMap((s: Node) => variablesOf(s).map(v => [v, s])));
  const candidates = moved.filter(s => !isFunction(s) && s.kind !== "var").flatMap(variablesOf);
  const last = candidates.findLast(v => v.early && v.captured)?.ready ?? -1;
  const firstUses = new Map<Var, number>();
  for (const s of rest.filter(s => s.start < last))
    for (let n, pending = [s]; (n = pending.pop());) {
      for (const child of children(n)) pending.push(child);
      if (declarations.has(n.v) && !firstUses.has(n.v))
        (firstUses.set(n.v, s.start), pending.push(declarations.get(n.v)));
    }
  return candidates.filter(v => v.early && v.captured && firstUses.get(v)! < v.ready);
}

const declaredIn = (v: Var, statements: Node[]) =>
  v.kind === "function" || statements.some(s => s.start < v.ready && v.ready <= s.end);

export class Snapshot {
  /**
   * Whether the engine may detach a buffer. Unless the program spells a transfer, types do not allow for that, to keep its loops fast:
   * a read whose index was checked before then still gives a number. No store reaches the bytes, which stay allocated.
   */
  get detaches(): boolean {
    return this.realm.__mentions[this.open ? "detaches" : "byteStreams"];
  }
  main: Fn;
  signatures: Signatures;
  /** Top-level statements that ran during the build, and those that are left. */
  done: Node[];
  rest: Node[];
  env!: Env;
  prelude!: Env;
  realm: any;
  closures!: Map<unknown, Closure>;
  /** Built-in function to the prelude function that replaces it. */
  natives!: Map<unknown, unknown>;
  builtins!: Set<unknown>;
  /** Stand-ins such as `process.stdout`, where a missing member is unsupported rather than `undefined`. */
  hosts!: Set<unknown>;
  /** The members of built-in objects before the program ran. The prelude relies on them. */
  library!: Map<unknown, any>;
  missingGlobals!: Set<string>;
  /** How the engine finds its own version of a built-in: a global or a module, then steps. */
  paths!: Map<unknown, unknown[]>;
  /** Functions of stand-ins that only the engine can run. */
  stubs = new Set<unknown>();
  /** Of the namespaces that the loader has marked. */
  #exportRules = new WeakMap<object, string>();
  /** What inference has spent, over all of its runs. */
  work = 0;
  units = new Map<Node, Unit>();
  /** By position, the `await`s that a stack trace may show. */
  awaits = new Map<number, Fn>();
  standIns = new Set<unknown>();
  /** Those that the program has changed during the build, and how all were before. */
  changedHosts = new Set<unknown>();
  #pristine = new Map<object, { members: any; prototype: unknown }>();
  prototypes = new Set<unknown>();
  /** By environment, and the constant ones by value too. */
  #globals = new Map<Var, Map<unknown, Global>>();
  /** The functions that the program starts with, and what each could see when it was due. */
  postponed = new Map<unknown, unknown[] | undefined>();
  #pending = new Set<Var>();
  /** The undeclared variables that the build has assigned. */
  #declared = new Set<number>();
  readonly #loadedModules = new Set<string>();
  /** The module-level statements and `try` blocks that were running when the outside world was touched, from the outermost. */
  #running: number[] = [];
  #buildTime?: number;
  #nextGlobal = 0;
  #privateFields: Function[] = [];
  /** By constructor. */
  #evaluations = new Map<Fn, Evaluation[]>();
  #strings = new Map<Node, unknown>();
  /** For a variable that the build has initialized ahead of its statement: what that statement initializes instead. */
  deadZones = new Map<Var, Global>();
  #properties = new Map<unknown, Map<Key, PropertyDescriptor>>();

  /** Environment variables that the build took to be unset. The executable checks that they are. */
  unset!: Set<string>;
  #prototypeFor = new Map<Fn, object>();

  assumeEnv = false;
  mixed = false;
  sharesHashes = false;
  leavesBytes = false;
  awaitsPreloads = false;
  wasInTime = false;
  #hasTimedOut = false;
  typesBodies = false;
  /** Whether `typesBodies` makes a difference. */
  hasBodies = false;
  typesBody = () => ((this.hasBodies = true), this.typesBodies);
  avoidsHoles = false;
  inlinesFiles = false;
  #maxText?: number;
  /**
   * Every string is shorter. The engine has 2 ** 31, but where types are inferred, a little less keeps the neighbors of a
   * position in 32 bits and tells them from other integers. That will not do for a program that asks for the limit.
   */
  get maxText() {
    return (this.#maxText ??=
      this.parts || /MAX_STRING_LENGTH|kStringMaxLength/.test(this.source) ? 2 ** 31 : MAX_TEXT);
  }
  /** What throws. Short additions cannot, and may go on from here. Only with the sanitizer are the shapes lower than that. */
  get tooLong() {
    const most = Math.min(this.maxText, RUNTIME.SHAPES);
    return most < 2 ** 31 ? most - 2 ** 15 : most;
  }
  get maxPosition() {
    return Math.max(this.maxText, this.maxBytes);
  }
  #maxBytes?: number;
  get maxBytes() {
    return (this.#maxBytes ??= this.parts
      ? Math.min(MAX_TEXT, this.tooLong)
      : MAKES_BYTES.test(this.source) || passesBytes(this.source) || READS_BYTES.test(this.source)
        ? MAX_BYTES
        : MAX_LENGTH);
  }
  open = false;
  script = "";
  origins?: Origins;
  parts?: SnapshotOptions["parts"];
  /** The program may add to or change the global variables. */
  seesGlobalObject: boolean;
  runsScripts: boolean;
  /** Accessors for those that the system library has. */
  suppliedGlobals = new Map<string, PropertyDescriptor>();
  /** Functions that run the code of another, which tells them apart by its callee. */
  sharedCode = new Map<unknown, unknown>();
  #words?: Set<string>;
  hasEvaluator = false;
  #evaluates?: boolean;
  /** Of the functions that were made from strings and are not in the source. */
  #texts = new Set<string>();
  #unicodeProperties?: string[];
  #mentions?: Record<string, boolean>;
  isSigned: boolean;
  wasm: EmbeddedModules;
  /** The innermost statement that touched the outside world and could not be postponed. */
  stoppedAt = "";
  #frozenData = new Set<unknown>();
  /** Stand-ins for functions that have no `prototype`. */
  #methods = new WeakSet<object>();
  /** The functions that `aot` rules name. */
  forEngine: [string, Fn][];

  constructor(
    public source: string,
    { signatures = "", runsNothing, ...options }: SnapshotOptions,
  ) {
    const { open } = Object.assign(this, options);
    forgetSnapshots();
    this.isSigned = !!signatures;
    const read = (...files: string[]) => files.map(f => readFileSync(ownFile("../runtime", f), "utf8")).join("\n");
    const hasWebAssembly = runsWebAssembly(this.text);
    // With the system library, a program that may use a module has open/webassembly.js for that.
    this.wasm = new EmbeddedModules(this.text.hasSystem ? new ProgramText("") : this.text.own);
    const spelled =
      spelledPrelude(this.text, !!this.parts?.hasSystem) +
      (hasWebAssembly ? `{\n${read("open/webassembly.js")}}\n` : "") +
      (this.wasm.source && `{\n${read("wasm.js")}${this.wasm.source}}\n`);
    if (this.parts) source = "__parts();";
    const layers = this.parts
      ? [
          "open/parts.js",
          ...(this.parts.hasSystem
            ? [
                "open/system.js",
                "open/signals.js",
                "open/utilities.js",
                "open/printing.js",
                "open/requests.js",
                "open/replaced.js",
              ]
            : []),
          ...(postsMessages(this.text) ? ["open/messages.js"] : []),
          ...(this.parts.hasSystem && this.text.has(USES_HASHES) ? ["open/hashes.js"] : []),
        ]
      : this.text.has(MAKES_WEAK_REFERENCES)
        ? ["open/targets.js"]
        : [];
    if (open && !this.parts?.hasSystem && makesHashes(this.text) && !this.text.has(SHARES_HASHES))
      layers.push("open/streamed-hashes.js");
    this.hasEvaluator = open && (this.parts ? mayEvaluate : evaluates)(this.text.own);
    const top = read(...layers) + (this.hasEvaluator ? evaluatorPrelude(read) : "");
    const preludeSource = (
      open ? override([read(...PRELUDE, ...OPEN_PRELUDE), spelled, top]) : read(...PRELUDE) + spelled
    ).replace(/\$\$(?=[a-z])/g, HIDDEN);
    if (!this.parts) this.#prefix += Bun.SHA256.hash(source, "hex").slice(0, 24);
    const prelude = load(preludeSource, true, open);
    this.runsScripts = runsScripts(source);
    this.seesGlobalObject =
      source.includes(READS_DISK) ||
      /\b(globalThis|global|self|eval|Function\(|__evalIn|use sloppy|runInThisContext|useFakeTimers)|^\s*([A-Z]\w+|console|fetch|set[TI]\w+) = /m.test(
        source,
      );
    const intrinsics = new Set(preludeSource.match(/\$[a-z]\w+(?=\()/g));
    let program = load(source, false, open, namesForEngine(signatures));
    if (rulesOf(signatures).includes(EARLY_CLOCK)) this.#buildTime = Date.now();
    const preludeScript = new vm.Script(this.inRealm(prelude.script(prelude.statements)));
    const run = (statements: Node[], timeout?: number, known = 0) =>
      this.#run(intrinsics, preludeScript, program.script(statements), timeout, known);
    const runInTime = (fitting: number) => {
      const limit = timeLimit(source);
      for (let slowdown = this.wasInTime ? MAX_SLOWDOWN : 1; ; slowdown *= 2) {
        const before = timeOfThread();
        const count = run(program.statements, slowdown * limit, fitting);
        if (!this.#hasTimedOut) return count;
        // Otherwise it has mostly waited for a processor.
        clock.hasRunOut ||= slowdown === MAX_SLOWDOWN || timeOfThread() - before > limit / 2;
        if (clock.hasRunOut) return count;
      }
    };
    const runAll = (fitting = 0) => {
      let count = runInTime(fitting);
      if (!this.avoidsHoles || !hasManyHoles(this, program.main)) return count;
      while (fitting < count) {
        const tried = (fitting + count + 1) >> 1;
        run(program.statements.slice(0, tried));
        hasManyHoles(this, program.main) ? (count = tried - 1) : (fitting = tried);
      }
      return run(program.statements.slice(0, count));
    };

    // A statement that stops halfway has already changed the heap, so the prefix runs again in a new realm.
    let count = runsNothing ? 0 : runAll();
    const first = { source, program, count };
    const rejected = new Set<string>();
    for (
      let attempt = 0, running = this.#running;
      attempt < Math.min(MAX_POSTPONED, Math.floor(MAX_RELOADED / source.length));
      attempt++
    ) {
      const next = postpone(
        source,
        running.map(n => program.tracked[n]),
        rejected,
      );
      this.stoppedAt = running.length
        ? source.slice(program.tracked[running.at(-1)!].start, program.tracked[running.at(-1)!].end)
        : "";
      if (!next) break;
      const before = program;
      keepFunctionsOf(prelude.main, first.program.main, before.main);
      program = load(next.source, false, open, namesForEngine(signatures));
      this.source = next.source;
      const reached = runAll(count);
      if (this.#keepsOrder()) [source, count, running] = [next.source, reached, this.#running];
      else (rejected.add(next.statement), (program = before));
    }
    if (count === first.count) ({ source, program } = first);
    if (!this.parts) this.source = source;
    this.done = program.statements.slice(0, count);
    this.rest = [];
    // A closed program cannot make such a change.
    const mayChange = (base: Node) => !!open && mayChangeBase(base, this.rest, source);
    for (const s of program.statements.slice(count)) (isInert(s, this.done, mayChange) ? this.done : this.rest).push(s);
    if (run(this.done) !== this.done.length) {
      this.done = program.statements.slice(0, count);
      this.rest = program.statements.slice(count);
      if (run(this.done) !== count) this.refuse("module initialization that is not deterministic");
    }
    for (const [o, members] of this.library) {
      for (const key of Reflect.ownKeys(members)) {
        const now = Object.getOwnPropertyDescriptor(o, key);
        if (!now || !Object.is(now.value, members[key].value) || now.get !== members[key].get)
          this.refuse(`replacing the built-in ${String(key)}`);
      }
      const isLocked = !Object.isExtensible(o) && !this.#frozenData.has(o as object);
      if (open && (isLocked || Reflect.ownKeys(o as object).some(key => !Object.hasOwn(members, key))))
        this.refuse("changing a built-in");
      // The loops of a closed program do not look for it on a built-in iterator.
      if (Object.hasOwn(o as object, "return") && !Object.hasOwn(members, "return")) this.refuse("changing a built-in");
    }
    for (const [, name] of runsNothing ? [] : source.matchAll(/\b(?:globalThis|global|window)\.((?:\$|__)\w+)/g))
      if (Object.hasOwn(this.library.get(this.realm), name) && !this.hasGlobal(name) && !this.missingGlobals.has(name))
        this.refuse("a global whose name the build has a use for");
    for (const [o, { keys, isPassedOn }] of this.iteratorPrototypes)
      if (Reflect.ownKeys(o as object).length !== keys && (open || !isPassedOn)) this.refuse("changing a built-in");
    this.#findHostChanges();
    if (!open) this.#passOnToGenerators();
    for (const [f, { fn }] of open ? [] : (this.closures as Map<any, Closure>)) {
      const [own, usual] = fn.node.generator ? [Object(f.prototype), Object.getPrototypeOf(f)?.prototype] : [];
      if (own && (Reflect.ownKeys(own).length || Object.getPrototypeOf(own) !== usual))
        this.refuse("the prototype of a generator");
    }
    for (const v of readTooEarly(program.main, this.done.slice(count), this.rest))
      this.deadZones.set(v, {
        id: this.#nextGlobal++,
        v,
        env: this.env,
        value: undefined,
        initialized: false,
        constant: false,
      });
    this.main = program.main;
    keepFunctionsOf(prelude.main, program.main);
    // A variable may be all that keeps the target of a weak reference.
    if (open && this.#mentions!.weak) for (const v of this.main.scope.vars.values()) v.captured = true;
    // Likewise for bytes that native code uses.
    if (!this.parts && usesFFI(this.text)) {
      this.addressings = findAddressings(this.text);
      shareHeld(allFunctions, this.addressings);
      for (const v of this.main.scope.vars.values()) v.captured ||= isHeld(v, this.addressings);
    }
    this.forEngine = program.moved;
    this.signatures = new Signatures(open ? "" : signatures, this.main, source, this.realm);
    for (const f of this.closures.keys()) this.prototypes.add(Object.getOwnPropertyDescriptor(f, "prototype")?.value);
  }

  /** Those of the build's realm, with how many keys they had at first. The iterators of run time have the prelude's. */
  iteratorPrototypes = new Map<unknown, { keys: number; isPassedOn: boolean }>();
  /** The generators of a closed program are of the prelude's classes, which do not inherit what it has added for the engine's. */
  #passOnToGenerators() {
    const [, , { prototype: plain }, { prototype: async }] = this.prelude("FUNCTION_PROTOTYPES");
    for (const [from, name] of [
      [plain, "Generator"],
      [async, "AsyncGenerator"],
      [Object.getPrototypeOf(async), "AsyncGenerator"],
    ]) {
      const { prototype } = this.prelude(name);
      for (const key of Reflect.ownKeys(from ?? {}))
        if (!Object.hasOwn(this.library.get(from) ?? ASYNC_ITERATOR, key) && !Object.hasOwn(prototype, key))
          Object.defineProperty(prototype, key, Object.getOwnPropertyDescriptor(from, key)!);
    }
  }
  /** An open program repeats them in the engine, if that ever starts. */
  #findHostChanges() {
    const note = (o: unknown, kind: string, ...rest: unknown[]) => {
      this.changedHosts.add(o);
      if (this.open) this.prelude("changedEarly")(kind, o, ...rest);
    };
    for (const key of Reflect.ownKeys(this.realm))
      if (!(key in this.library.get(this.realm)) && Object.getOwnPropertyDescriptor(this.realm, key)!.get)
        this.refuse("a global accessor");
    // The engine goes on with the language's built-ins, but must not leave these to a script.
    for (const o of this.open ? this.prelude("FUNCTION_PROTOTYPES") : []) {
      const [old, now] = [
        this.library.get(o).constructor,
        this.realm.Object.getOwnPropertyDescriptor(o, "constructor"),
      ];
      if (now?.value !== old.value) this.prelude("changedEarly")("change", o, "constructor", now, old.value);
    }
    for (const [o, { members, prototype }] of this.#pristine) {
      if (Object.getPrototypeOf(o) !== prototype) note(o, "reparent", Object.getPrototypeOf(o));
      for (const key of new Set([...Reflect.ownKeys(members), ...Reflect.ownKeys(o)])) {
        const [old, now] = [
          Object.hasOwn(members, key) && members[key],
          this.realm.Object.getOwnPropertyDescriptor(o, key),
        ];
        if (old && now && Object.keys(old).every(part => Object.is(old[part], now[part]))) continue;
        if (o === this.realm.process && (old || typeof now.value === "function")) this.refuse("changing the process");
        note(o, "change", key, now, old.value);
      }
    }
  }
  isOfHost(o: unknown) {
    return this.#pristine.has(o as object);
  }
  static withMadeFunctions(source: string, options: SnapshotOptions) {
    const first = new Snapshot(source, options);
    const more = declarationsOf(first.#texts, first.main.scope);
    // A strict build has nothing to fall back to, if what follows them cannot run at run time.
    const readers = options.mixed && !options.makesReaders ? new Queues(first).readers() : [];
    if (readers.length)
      try {
        const lateFunctions = new Set(readers.map(fn => first.#textOf(fn)));
        const second = new Snapshot(source + more, { ...options, lateFunctions });
        if (leavesLittleMore(first, second)) return second;
      } catch (error) {
        if (!(error instanceof NeedsRunTime)) throw error;
      }
    return more || readers.length ? new Snapshot(source + more, options) : first;
  }
  lateFunctions?: Set<string>;
  #textOf({ node }: Fn) {
    return this.source.slice(node.start, node.end);
  }
  #isLate(fn: Fn) {
    return !fn.prelude && this.lateFunctions?.has(this.#textOf(fn)) && capturedLocals(fn).length > 0;
  }
  refuse(what: string): never {
    throw new NeedsRunTime(what, this.#changedBuiltins());
  }
  #changedBuiltins() {
    const changed: Changes = new Map();
    for (const [o, members] of this.open ? this.library : [])
      for (const key of new Set([...Reflect.ownKeys(members), ...Reflect.ownKeys(o as object)])) {
        const [old, now] = [Object.hasOwn(members, key) && members[key], Object.getOwnPropertyDescriptor(o, key)];
        if (!old || !now || !Object.is(now.value, old.value) || now.get !== old.get)
          changed.getOrInsert(`${this.paths.get(o)}`, []).push(key);
      }
    return changed;
  }
  /** See addresses.ts. */
  addressings: number[] = [];
  #text?: ProgramText;
  get text() {
    if (this.parts) return this.parts.text;
    return this.#text?.source === this.source ? this.#text : (this.#text = new ProgramText(this.source));
  }
  #definesApply?: boolean;
  get definesApply() {
    return (this.#definesApply ??= !this.parts && /(?<![\w$.])apply([(:,]| [=}]|$)|\.apply = /m.test(this.source));
  }
  /** A large program in parts spells too much for some guesses. */
  get isSmall() {
    return !this.parts || this.text.own.source.length <= SMALL_SOURCE;
  }
  /** What those guesses go by. It is without the system library. */
  get smallSource() {
    return this.isSmall ? this.text.own.source : "";
  }
  get words() {
    return (this.#words ??= (this.parts?.words ?? new Set(this.source.match(/[\w$]+/g))).add("__later"));
  }
  #assembles?: (name: string) => boolean;
  /** Whether the program may put this name together, or has it inside one such as `ArrayPrototypeMap`. */
  mayAssemble(name: string) {
    return (this.#assembles ??= assemblerOf(this.smallSource))(name);
  }
  #likely = new Map<unknown, string[]>();
  /** The members of a stand-in that the program has in a string, or may put together. */
  likelyMembers(o: unknown) {
    const isQuoted = (key: string) =>
      this.words.has(key) && this.text.has(new RegExp(`"(\\w+[ ,|])*${RegExp.escape(key)}([ ,|]\\w+)*"`));
    return this.#likely.getOrInsertComputed(o, () =>
      [...this.properties(o)].flatMap(([key, { value }]) => {
        if (typeof key !== "string" || isHidden(key) || !value || (o === this.realm && !this.hasGlobal(key))) return [];
        return (o === this.realm || !this.stubs.has(value)) && (isQuoted(key) || this.mayAssemble(key)) ? [key] : [];
      }),
    );
  }
  /** Those of the engine's version of a built-in, each behind a line break. Undefined if they may be others in the executable. */
  namesOfReal(o: unknown, inherits: boolean) {
    const [root, ...steps] = (this.paths.get(o) ?? []) as [string, ...[string, unknown][]];
    if (
      !root ||
      this.hosts.has(o) ||
      root === "process" ||
      steps.some(([how, key]) => how !== "prototype" && (how !== "value" || typeof key !== "string"))
    )
      return;
    if (!inherits && (this.standIns.has(o) || o === this.realm || !steps.length)) return;
    const step = (from: any, [how, key]: [string, any]) =>
      how === "value" ? from?.[key] : from && Object.getPrototypeOf(from);
    const names = root === "node:cluster" && !steps.length ? ["", "worker"] : [""];
    for (
      let real = steps.reduce(step, root.includes(":") ? require(root) : (globalThis as any)[root]);
      real;
      real = inherits && Object.getPrototypeOf(real)
    )
      names.push(...Object.getOwnPropertyNames(real));
    return names.length < 2 ? undefined : names.join("\n") + (inherits ? "\n" : "");
  }
  hasGlobal(name: string) {
    const isCompilers = /^(__|\$)/.test(name) && !LINKED_GLOBAL.test(name);
    return name in this.realm && !isCompilers && !this.missingGlobals.has(name);
  }
  /** As a dynamic object has it. What a few objects lack is asked of the engine. */
  prototypeOf(o: any) {
    if (o === this.realm || this.hosts.has(o)) return this.prelude("REMOTE");
    const proto = Object.getPrototypeOf(o);
    return proto === Function.prototype
      ? this.realm.Function.prototype
      : proto === Object.prototype
        ? this.realm.Object.prototype
        : proto;
  }
  findProperty(o: unknown, key: Key): PropertyDescriptor | undefined {
    return o ? (this.properties(o).get(key) ?? this.findProperty(this.prototypeOf(o), key)) : undefined;
  }
  /** Those that the source does not spell stay in the engine. */
  #globalProperties() {
    const names = Object.getOwnPropertyNames(this.realm).filter(
      name =>
        this.words.has(name) &&
        this.hasGlobal(name) &&
        (!LINKED_GLOBAL.test(name) || this.text.has("globalThis." + name)) &&
        !(this.#mentions!.fakeTime && /^(set|clear)[TI]/.test(name)),
    );
    return Object.create(
      null,
      Object.fromEntries(
        names.map(name => {
          const found = this.suppliedGlobals.get(name) ?? {
            value: name === "__annotations" ? this.prelude("PUBLIC_ANNOTATIONS") : this.realm[name],
          };
          return [name, describeGlobal(name, found)];
        }),
      ),
    );
  }

  #keepsOrder() {
    return this.postponed.entries().every(([f, before]) => {
      const now = inputsOf(this, f, this.#pending);
      return before && now?.length === before.length && now.every((x, n) => Object.is(x, before[n]));
    });
  }
  #namePrivateSymbol(symbol: symbol, path: string) {
    const isShared =
      symbol.description === "customPromisifyArgs" && (this.prelude("resultNames").symbol ??= symbol) === symbol;
    const key = isShared ? this.prelude("PROMISIFY_KEY") : `%${path} ${symbol.description}`;
    this.prelude("privateKeys").getOrInsert(symbol, key);
  }
  #run(
    intrinsics: Set<string>,
    prelude: vm.Script,
    program: string,
    timeout: number | undefined,
    fitting: number,
  ): number {
    // A promise job may still make closures in this realm when the attempt has been given up.
    const functions = allFunctions.slice();
    const context = vm.createContext(vm.constants.DONT_CONTEXTIFY);
    const realm = (this.realm = vm.runInContext("delete globalThis.ShadowRealm, globalThis", context));
    const closures = (this.closures = new Map());
    const isLate = (fn: Fn) => !!this.lateFunctions && this.#isLate(fn);
    const privateFields: Function[] = (this.#privateFields = []);
    const evaluations = (this.#evaluations = new Map<Fn, Evaluation[]>());
    this.#strings.clear();
    // These would keep each earlier realm alive, and its program.
    (this.stubs.clear(), this.standIns.clear(), this.#frozenData.clear());
    this.natives = new Map();
    this.hosts = new Set();
    const paths = (this.paths = new Map());
    const step = (how: string, key: Key) => [how, typeof key === "symbol" ? { symbol: key.description } : key];
    const inherits = (path: any[]) => path.some(step => step[0] === "prototype");
    let isMirroring = false;
    const watch = (o: object) =>
      void this.#pristine.set(o, { members: Object.getOwnPropertyDescriptors(o), prototype: Object.getPrototypeOf(o) });
    this.#pristine.clear();
    const locate = (...roots: [unknown, unknown[]][]) => {
      for (const [o, path] of roots) {
        // What a host object inherits from depends on the modules that are loaded.
        const isBetter = paths.has(o) && this.standIns.has(o as object) && inherits(paths.get(o)) && !inherits(path);
        if (Object(o) !== o || (paths.has(o) && !isBetter)) continue;
        if (!paths.has(o) && isMirroring) watch(o as object);
        paths.set(o, path);
        // A module's own symbol is another one in the engine, which finds it on the same object.
        for (const key of this.open && this.standIns.has(o) ? Object.getOwnPropertySymbols(o) : [])
          if (!Symbol.keyFor(key) && !key.description?.startsWith("Symbol.") && !JSON.stringify(path).includes(" "))
            this.#namePrivateSymbol(key, JSON.stringify(path));
        for (const key of o === realm ? [] : Reflect.ownKeys(o as object))
          for (const [how, member] of Object.entries(isHidden(key) ? {} : Object.getOwnPropertyDescriptor(o, key)!))
            if (Object(member) === member) roots.push([member, [...path, step(how, key)]]);
        roots.push([Object.getPrototypeOf(o), [...path, ["prototype"]]]);
      }
      return roots[0][0];
    };
    const never = (bindParameters?: () => void) => {
      try {
        bindParameters?.();
      } catch {}
      return ((stopped = true), new Promise(() => {}));
    };
    const originalEval = realm.eval;
    const remakeWithStops = (text: string) => {
      const stopping = stopInsideOf(text);
      return stopping && originalEval(stopping);
    };
    vm.runInContext(WATCH_JOBS, context)(never, remakeWithStops);
    let isInProgram = false;
    if (!this.parts)
      vm.runInContext(WATCH_KEYS, context)((all: object) => (isInProgram ? withoutKeys(all, this.#prefix) : all));
    if (!this.parts && MARKS_NAMESPACES.test(program)) {
      const refusal = (d: object, value: unknown) => this.prelude("refusedExport")(d, value);
      vm.runInContext(WATCH_NAMESPACES, context)(this.#exportRules, refusal);
      program = withMarksOfBuild(program);
    }
    const unnamedPrototypes = vm.runInContext(
      `[(async function* () {}).prototype.__proto__, [].keys().take(0), "".matchAll(/a/g)].map(o => o.__proto__)`,
      context,
    );
    this.#texts.clear();
    if ((this.#evaluates ??= !this.parts && evaluates(this.text)))
      vm.runInContext(
        WATCH_FUNCTION,
        context,
      )((text: string) => {
        if (/\bimport\(/.test(text)) return outside();
        if (this.source.includes(makerOf(text))) return this.env(makerOf(text))();
        this.#texts.add(text);
        return remakeWithStops(text);
      });
    this.builtins = new Set();
    const counterparts = new Map<object, object>();
    for (const name of Object.getOwnPropertyNames(realm)) {
      counterparts.set((globalThis as any)[name]?.prototype, realm[name]?.prototype);
      for (let o = realm[name]?.prototype; o; o = Object.getPrototypeOf(o)) this.builtins.add(o);
    }
    let reached = 0;
    let stopped = false;
    let holdsTooMuch: ((done: number) => boolean) | undefined;
    let thrown: unknown;
    const running: number[] = [];
    this.#running = [];
    this.postponed.clear();
    this.#pending.clear();
    this.#declared.clear();
    this.#loadedModules.clear();
    const outside = () => {
      if (!stopped) this.#running = [...running];
      stopped = true;
      throw new Error("unsupported: looking into a host API");
    };
    const adoptGenerator = (f: Function, { node, prelude }: Fn) => {
      if (this.open && node.generator && !prelude)
        Object.setPrototypeOf(f.prototype, Object.getPrototypeOf(f).prototype);
    };
    const methods = (home: object, env: Env) => {
      for (const key of Reflect.ownKeys(home)) {
        const { value, get, set } = Object.getOwnPropertyDescriptor(home, key)!;
        for (const f of [value, get, set]) {
          if (typeof f !== "function" || closures.has(f)) continue;
          const id = /\/\*@(\d+)\*\/\}$/.exec(Function.prototype.toString.call(f));
          if (!id) continue;
          const fn = functions[+id[1]];
          if (isLate(fn)) outside();
          closures.set(f, { fn, env, home });
          adoptGenerator(f, fn);
          if (fn.node.parent.key?.private) Object.defineProperty(f, "name", { value: `#${fn.name}` });
        }
      }
      return home;
    };
    this.unset = new Set();
    this.prelude = code => this.env(code);
    let overrides: Record<string, object> = {};
    let homes = new Map<unknown, string>();
    const standIns = new Map<unknown, object>();
    const changedByText = this.open && this.isSmall ? this.text.own.all(CHANGES_MODULE) : [];
    // With the system library, that supplies them when they are read.
    const copiesLazyMembers = !this.parts?.hasSystem;
    // Has the names of a host object's members, so that feature tests work, but none of its data.
    const mirror = (real: any, path: string, into?: object): object => {
      path = homes.get(real) ?? path;
      if (typeof overrides[path] === "function") into = overrides[path];
      const ours = Object.getOwnPropertyDescriptors((into !== overrides[path] && overrides[path]) || {});
      delete overrides[path];
      const lent = path.startsWith("node:") ? changedByText : [];
      for (const key of lent) delete ours[key];
      if (standIns.has(real)) {
        Object.assign(this.#pristine.get(standIns.get(real)!)?.members ?? {}, ours);
        return Object.defineProperties(standIns.get(real)!, ours);
      }
      const unsupported = (name: string) => {
        const stub = this.prelude("unsupportedFunction")(`the host API ${name}`);
        return (this.stubs.add(stub), stub);
      };
      const callable = typeof real === "function";
      const out = into ?? (callable ? unsupported(path) : new realm.Object());
      standIns.set(real, out);
      this.standIns.add(out);
      for (const name of this.open && !callable ? TWINS["node/stream"] : [])
        if (real === require("node:stream")[name]?.prototype) realm.__twinStandIns[`${name}.prototype`] = out;
      if (callable) Object.defineProperties(out, { name: { value: real.name }, length: { value: real.length } });
      if (callable && !Object.hasOwn(real, "prototype")) this.#methods.add(out);
      // A deprecated constructor shares the prototype of the real one.
      if (callable && real.prototype && real.prototype.constructor !== real) delete out.prototype?.constructor;
      if (callable && real.prototype)
        Reflect.set(out, "prototype", mirror(real.prototype, `${path}.prototype`, out.prototype));
      for (const [key, d] of real === Bun || real === process ? [] : Object.entries(ours)) {
        const { value, enumerable = d.enumerable, writable } = Object.getOwnPropertyDescriptor(real, key) ?? {};
        Object.assign(
          d,
          { enumerable },
          writable === false && "value" in d && typeof value !== "function" && { writable },
        );
        if (typeof value !== "function" || !closures.has(d.value) || paths.has(d.value)) continue;
        Object.defineProperties(d.value, { name: { value: value.name }, length: { value: value.length } });
        if (!Object.hasOwn(value, "prototype")) this.#methods.add(d.value);
      }
      Object.defineProperties(out, ours);
      const parent = !callable && Object.getPrototypeOf(real);
      if (parent)
        Object.setPrototypeOf(
          out,
          counterparts.get(parent) ?? (this.builtins.has(parent) ? parent : mirror(parent, `${path}.__proto__`)),
        );
      // Packages read it while they initialize.
      if (real === crypto && this.words.has("subtle") && copiesLazyMembers && !this.text.has("rypto.subtle = "))
        Object.defineProperty(out, "subtle", { value: mirror(crypto.subtle, "crypto.subtle"), configurable: true });
      const base = callable && Object.getPrototypeOf(real);
      const extendsHost = base?.prototype && !counterparts.has(base.prototype) && !this.builtins.has(base.prototype);
      if (extendsHost) Object.setPrototypeOf(out, mirror(base, `${path}.__proto__`));
      // Bun.$ does not inherit from Function.prototype.
      if (this.parts && path === "Bun.$") Object.setPrototypeOf(out, mirror(base, `${path}.__proto__`));
      const extendsBytes = real === Buffer && !!this.parts;
      if (extendsBytes) Object.setPrototypeOf(out, realm.Uint8Array);
      const variant =
        callable && this.open && !into ? +types.isAsyncFunction(real) + 2 * +types.isGeneratorFunction(real) : 0;
      if (variant) Object.setPrototypeOf(out, this.prelude("FUNCTION_PROTOTYPES")[variant]);
      for (
        let o = real;
        o &&
        !((variant || extendsBytes || (extendsHost && this.parts)) && o === base) &&
        (o === real || callable || !this.open) &&
        o !== Uint8Array.prototype &&
        o !== Object.prototype &&
        o !== realm.Object.prototype &&
        !(o === Error && Object.getPrototypeOf(out) === realm.Error) &&
        o !== Function.prototype;
        o = Object.getPrototypeOf(o)
      ) {
        for (const key of Reflect.ownKeys(o)) {
          if (Object.hasOwn(out, key) || (o !== real && path === "node:stream.prototype" && key in out)) continue;
          const above = o !== real && !callable && Object.getOwnPropertyDescriptor(standIns.get(o) ?? {}, key)?.value;
          if (typeof above === "function" && !this.stubs.has(above)) continue;
          const name = `${path}.${String(key)}`;
          // The members of these are expensive to create.
          let { value, enumerable } =
            real === Bun || real === process
              ? { value: undefined, enumerable: true }
              : Object.getOwnPropertyDescriptor(o, key)!;
          if (
            path === "node:util" ||
            typeof overrides[name] === "function" ||
            (real === process && /^(on|chdir|kill|reallyExit|umask|memoryUsage|cpuUsage)$/.test(String(key)))
          )
            value = real[key];
          const [own, isSpelled] = [
            /^node:([\w/]+|events\.prototype)$/.test(path) && o === real && Object.getOwnPropertyDescriptor(o, key),
            this.words.has(key as string),
          ];
          if (key === Symbol.toStringTag && typeof value === "string") {
            Object.defineProperty(out, key, { value, configurable: true });
            continue;
          }
          // In parts, only calling a member should start the engine, and not looking at it.
          const described =
            this.parts &&
            (real !== Bun || (isSpelled && !STATEFUL.test(name))) &&
            (real !== process || !STATEFUL.test(name))
              ? Object.getOwnPropertyDescriptor(o, key)
              : undefined;
          const isKnownBySpelling = real === Bun && !value && typeof described?.value === "function";
          if (isKnownBySpelling || DEFAULTS.test(name))
            this.parts?.unspelled?.push([
              out,
              key as string,
              isKnownBySpelling
                ? { get: unsupported(name), set: unsupported(name), enumerable, configurable: true }
                : { value: real[key], writable: true, enumerable: true, configurable: true },
            ]);
          if (typeof described?.value === "function") value = described.value;
          if (described?.writable === false && typeof value === "number") {
            Object.defineProperty(out, key, { ...described, enumerable: enumerable && o === real });
            continue;
          }
          // The prelude has a symbol of its own there.
          if (this.parts && name === "node:events.prototype.Symbol(kCapture)") continue;
          // Modules make some of their classes at the first use.
          if (
            own &&
            own.get &&
            (isSpelled || path === "node:assert") &&
            copiesLazyMembers &&
            /^[A-Z][a-z]|^TLS/.test(String(key)) &&
            !this.text.has(`, "${String(key)}")`)
          )
            value = real[key];
          if (
            own &&
            "value" in own &&
            (value === undefined ||
              (Object(value) !== value && /^[A-Z][A-Z\d_]+$/.test(String(key))) ||
              (value === false && typeof key === "symbol" && !this.#mentions!.emitterOptions))
          ) {
            Object.defineProperty(out, key, own);
            continue;
          }
          if (CONSTANTS.test(name) || (isSpelled && copiesLazyMembers && SPELLED_CONSTANTS.test(name))) {
            out[key] = realm.JSON.parse(
              JSON.stringify(real[key], (_, x) => (x === Infinity ? (JSON as any).rawJSON("1e999") : x)),
            );
            if (Object.isFrozen(real[key])) this.#frozenData.add(Object.freeze(out[key]));
            continue;
          }
          if (this.mixed && DEFAULTS.test(name) && !this.words.has(key as string)) {
            out[key] = real[key];
            continue;
          }
          // The system library may supply a member of it.
          const isLent = lent.includes(key as string) && !(this.parts?.hasSystem && this.text.has(`"${name}.`));
          const member =
            (typeof value === "function" && !isLent) || value === types || /^node:path\.(posix|win32)$/.test(name)
              ? { value: mirror(value, name), writable: true }
              : { get: unsupported(name), set: unsupported(name) };
          const isOfInterface = described?.get && o === real && path.endsWith(".prototype");
          if (isOfInterface && !described.set && member.set) member.set = undefined;
          if (isOfInterface && member.get) Object.defineProperty(member.get, "name", { value: described.get!.name });
          if ((isOfInterface || (own && own.get && own.configurable)) && member.get)
            Object.defineProperty(member.get, this.inRealm(HIDDEN + "isLazy"), { value: true });
          Object.defineProperty(out, key, { ...member, enumerable: enumerable && o === real, configurable: true });
        }
      }
      // The build is a primary, which lacks it.
      if (path === "node:cluster" && this.mixed && this.text.has(TESTS_FOR_WORKER))
        (delete out.worker, this.hosts.add(out));
      else if (path === "node:cluster" && this.mixed && !Object.hasOwn(out, "worker")) {
        const name = `${path}.worker`;
        Object.defineProperty(out, "worker", { get: unsupported(name), set: unsupported(name), configurable: true });
      }
      // Otherwise their order would depend on what the prelude implements, and on whether the class is mirrored first.
      for (const key of this.parts && (real === Bun || real === Crypto.prototype) ? Reflect.ownKeys(real) : []) {
        const member = Object.getOwnPropertyDescriptor(out, key)!;
        if (Reflect.deleteProperty(out, key)) Object.defineProperty(out, key, member);
      }
      return out;
    };
    const assume = (_: object, name: Key) => void (typeof name === "string" && this.unset.add(name));
    const environment = new Proxy(new realm.Object(), {
      get: (o, name) => (name in o ? o[name] : assume(o, name)),
      has: (o, name) => name in o || !!assume(o, name),
      getOwnPropertyDescriptor: assume,
      set: outside,
      ownKeys: outside,
      deleteProperty: outside,
      defineProperty: outside,
    });
    this.hosts.add(environment);
    if (this.open) paths.set(environment, ["process", step("value", "env")]);
    else this.#properties.set(environment, new Map());
    const fieldKeys = new Map<number, unknown>();
    for (const name of intrinsics) realm[name] = outside;
    Object.assign(realm, {
      __mixed: this.mixed,
      __script: this.script,
      __globalNames: Object.getOwnPropertyNames(globalThis).join(" "),
      __build_fieldKey: (position: number, key: any) => (
        fieldKeys.set(position, (key = Reflect.ownKeys({ [key]: 0 })[0])),
        key
      ),
      __build_markNamespace: (o: object, from: string | object) => {
        const rules = typeof from === "string" ? from : this.#exportRules.get(from);
        if (rules) this.#exportRules.set(o, rules);
      },
      __implementation: (native: unknown) => this.natives.get(native),
      __sharesHashes: this.sharesHashes,
      __leavesBytes: this.leavesBytes,
      __typesBodies: this.typesBodies,
      __inlinesFiles: this.inlinesFiles,
      __inParts: !!this.parts,
      __maxBytes: this.maxBytes,
      __maxPosition: this.maxPosition,
      __catches: !!this.parts || /\b(try|catch|then|async|Promise|uncaughtException|serve)\b/.test(this.source),
      __maxText: this.maxText,
      __tooLong: this.tooLong,
      __maxId: 2 ** +(process.env.BUN_STATIC_ID_BITS ?? 31) - 1,
      __readsBytes: !this.parts && READS_BYTES.test(this.source),
      __mentions: (this.#mentions ??=
        this.parts?.mentions ?? mentionsOf(this.text, this.open && !this.parts?.hasSystem ? this.smallSource : "")),
      __inspects: (native: unknown, ...positions: number[]) => (this.closure(native)!.inspects = positions),
      __alias: (o: unknown, original: unknown) => paths.set(o, paths.get(original)),
      __mirror: mirror,
      __twinStandIns: Object.create(null),
      __namedModules: () => this.text.all(new RegExp(`\\("(?<=\\w..)(${MOSTLY_STATIC})"\\)`, "g")),
      __statedModules: () => statedModules(this.text),
      __watch: watch,
      __spells: (pattern: RegExp) => this.text.has(pattern),
      __source: (f: unknown) =>
        f === realm.Function
          ? this.sourceOf(undefined, f)
          : // lodash tries out a Promise that it takes for native, which would end the snapshot.
            f === realm.Promise && !this.open
            ? "function Promise() {}"
            : closures.has(f)
              ? this.sourceOf(closures.get(f).fn, f)
              : typeof f === "function" && textWithoutStops(f),
      __isBuiltin: isBuiltin,
      __types: types,
      __casePairs: casePairs,
      __properties: () => (this.#unicodeProperties ??= propertiesIn(this.text)),
      __now: () => this.#buildTime ?? outside(),
      __open: this.open,
      __data: realm.JSON.parse(HOST_DATA),
      __isStandIn: (o: unknown) => paths.has(o),
      __arch: process.arch,
      __versions: process.versions,
      __environment: () => (this.assumeEnv ? environment : outside()),
      __hasLoaded: (name: string) => this.#loadedModules.has(name.replace("node:", "")),
      __module: (name: string) =>
        isBuiltin(name) && this.#loadedModules.add(name.replace("node:", ""))
          ? locate([
              mirror(require(name), name.replace(/^(node:)?/, "node:")),
              [name === "bun" ? "Bun" : name.includes(":") ? name : `node:${name}`],
            ])
          : outside(),
      __outside: outside,
      __build_enter: (n: number) => (stopped ? outside() : running.push(n)),
      __build_leave: (n: number) => (running.length = running.lastIndexOf(n)),
      __build_use: (id: number) => this.#pending.values().some(v => v.id === id) && outside(),
      __build_declare: (id: number, value: unknown) => (this.#declared.add(id), value),
      __build_text(text: unknown, names: string[], renamed: string[]) {
        if (typeof text === "string" && renamed.some(mayName(text))) return outside();
        const declares = typeof text === "string" && /\b(var|function)\b/.test(text);
        return declares && text.match(/[\w$]+/g)!.some(word => names.includes(word)) ? outside() : text;
      },
      __build_need: (id: number) => this.#declared.has(id) || outside(),
      __postpone: (f: unknown) => {
        for (const v of resultsOf(closures.get(f).fn.node)) this.#pending.add(v);
        this.postponed.set(f, inputsOf(this, f, this.#pending));
      },
      __build_never: never,
      __build_async: (text: unknown) => (realm.eval === originalEval ? stopAsyncFunctions(text) : text),
      // Its message may quote the instrumented text. And in a closed program, no bound function is a constructor.
      __build_caught: (e: unknown) => {
        const message = types.isNativeError(e) ? Object.getOwnPropertyDescriptor(e, "message")?.value : "";
        if (typeof message !== "string") return;
        // The stack has ended in a function of the compiler, such as this one, so the error is of another realm.
        if (message && Object.getPrototypeOf(e) === RangeError.prototype) outside();
        if (message.includes("__build_") || (!this.open && / a constructor/.test(message) && this.words.has("bind")))
          outside();
      },
      __build_methods: methods,
      __build_stack: (o: unknown) => {
        const stack = Object(o) === o && !types.isProxy(o) && Object.getOwnPropertyDescriptor(o, "stack");
        // Neither call sites nor a trace that is taken apart would be as they are at run time.
        if (stack && !stack.enumerable && this.#mentions!.frameNames) outside();
        return (this.#mendStack(o), o);
      },
      __build_env: (env: Env) => (this.env = env),
      __build_at: (index: number) => (stopped || holdsTooMuch?.(index) ? outside() : (reached = index)),
      __build_threw: (error: unknown) => (thrown = error),
      __build_fn(f: Function, id: number, env: Env) {
        if (isLate(functions[id])) outside();
        closures.set(f, { fn: functions[id], env });
        adoptGenerator(f, functions[id]);
        const key: any = fieldKeys.get(-1);
        const value = takesName(functions[id].node)
          ? { [key]() {} }[key].name
          : prefixOfName(functions[id].node) + functions[id].name;
        return Object.defineProperty(f, "name", { value });
      },
      __build_class(f: Function, id: number, env: Env, read?: Function) {
        closures.set(f, { fn: functions[id], env, home: f.prototype, value: f, fieldKeys: new Map(fieldKeys) });
        if (originalNames.has(Object.getOwnPropertyDescriptor(f, "name")?.value) && !functions[id].prelude)
          Object.defineProperty(f, "name", { value: functions[id].name });
        const known = evaluations.getOrInsert(functions[id], []);
        const [suffix, members] = [functions[id].classNode.isRepeated ? ` ${known.length}` : "", new Map()];
        known.push({ value: f, suffix, members });
        if (read)
          privateFields.push((o: object, out: any) => read(o, (key: string, x: unknown) => (out[key + suffix] = x)));
        const slots = new Set(privateMembers(functions[id].classNode).flatMap(m => (m.kind ? m.key.slot : [])));
        for (const home of [f, f.prototype])
          for (const key of Object.getOwnPropertySymbols(methods(home, env)))
            if (slots.has(Symbol.keyFor(key)))
              (members.set(key.description, Object.getOwnPropertyDescriptor(home, key)), delete home[key]);
      },
      __build_private: (id: number, isMarked: Function, slot: string) =>
        evaluations
          .get(functions[id])!
          .findLast(e => isMarked(e.value))!
          .members.get(slot),
      __build_script: (code: string) => vm.runInContext(code, context),
      __build_strings: (n: number) => this.stringsOf(templates[n]),
      __native: (native: unknown, replacement: unknown, receiver?: Closure["receiver"]) => {
        this.natives.set(native, replacement);
        Object.assign(closures.get(replacement), { native, receiver });
      },
      __host: (members: object) => {
        const get = (o: any, key: Key) => (Object.hasOwn(o, key) ? o[key] : outside());
        const host = new Proxy(members, { get, set: outside, has: outside });
        this.hosts.add(host);
        return host;
      },
    });
    prelude.runInContext(context);
    if (thrown) throw thrown;
    conform(realm, f => closures.has(f));
    const [evaluate, known] = [this.env, new Map<string, unknown>()];
    this.prelude = code => known.get(code) ?? known.set(code, evaluate(code)).get(code);

    overrides = this.prelude("HOST");
    homes = homesOfOverrides(Object.keys(overrides));
    this.builtins.add(this.prelude("ARGUMENTS")).add(this.prelude("Bytes").prototype);

    const absent = Object.getOwnPropertyNames(globalThis).filter(name => !(name in realm));
    const impure = [
      "console",
      "Intl",
      "Temporal",
      "WeakRef",
      "FinalizationRegistry",
      "WebAssembly",
      "Atomics",
      "Proxy",
    ].filter(name => !closures.has(realm[name]));
    const own = Object.getOwnPropertyNames(realm).filter(name => name in globalThis && !impure.includes(name));
    locate(...own.map((name): [unknown, string[]] => [realm[name], [name]]));
    for (const code of this.open
      ? ["(async () => {}).constructor", "(function* () {}).constructor", "(async function* () {}).constructor"]
      : [])
      locate([vm.runInContext(code, context), [code]]);
    for (const isAsync of this.open ? [false, true] : [])
      if (
        this.parts ||
        this.hasEvaluator ||
        functions.some(({ prelude, node }) => !prelude && node.generator && node.async === isAsync)
      )
        this.prelude("replaceGenerators")(isAsync);
    isMirroring = true;
    // Other modules lead to these, and would not find their overrides.
    if (this.text.has(/"(node:)?(events|stream)"/)) realm.__module("events");
    if (this.text.has(/"(node:)?assert["/]/)) realm.__module("assert");
    if (this.text.has(/"(node:)?util\/types"/)) realm.__module("util");
    if (this.text.has(/"(node:)?path\/(posix|win32)"/)) realm.__module("path");
    this.missingGlobals = new Set(["require", "module", "exports", "__dirname", "__filename"]);
    for (const name of [...absent, ...impure, ...this.missingGlobals]) {
      const get = (real = (globalThis as any)[name]) =>
        this.missingGlobals.has(name) ? outside() : real && locate([mirror(real, name), [name]]);
      Object.defineProperty(realm, name, { get, set: outside, configurable: true });
    }
    for (const name of ["process", "console", "Buffer"]) Object.defineProperty(realm, name, { value: realm[name] });
    // Inference may find these in TIMER_FUNCTIONS before any code has named them, and they need their paths by then.
    if (this.open && !this.parts?.hasSystem)
      for (const name of this.prelude("TIMER_NAMES").split(" ")) void realm[name];
    this.builtins.add(realm.Buffer.prototype);
    const iterators = vm.runInContext(
      `[[], "", new Map(), new Set()].map(o => o[Symbol.iterator]().__proto__)`,
      context,
    );
    const generator = vm.runInContext("(function* () {}).prototype.__proto__", context);
    const [ofAsync, ...others] = unnamedPrototypes;
    this.iteratorPrototypes = new Map(
      [ofAsync, ...others, ...iterators].map(o => [o, { keys: Reflect.ownKeys(o).length, isPassedOn: o === ofAsync }]),
    );
    const library = [
      realm,
      realm.Math,
      realm.Date,
      realm.Date.prototype,
      realm.Promise,
      realm.Promise.prototype,
      realm.Number,
      realm.Object,
      realm.String,
      generator,
      vm.runInContext("(async function* () {}).prototype.__proto__", context),
      ...iterators,
      ...this.builtins,
      ...(this.open ? paths.keys().filter(o => !this.hosts.has(o)) : []),
    ];
    this.library = new Map(library.map(o => [o, Object.getOwnPropertyDescriptors(o)]));
    if (!this.open) (delete this.library.get(realm.Math).random, delete this.library.get(realm.Date).now);
    reached = 0;
    if (timeout) holdsTooMuch = watchHeap(heapLimit(this.source), fitting);
    if (timeout && HOME.compiler) timeout = Math.ceil((patience += this.source.length / 2000));
    const started = performance.now();
    this.#hasTimedOut = false;
    try {
      vm.runInContext(`/^/.test("")`, context);
      [this.#script, this.#mender] = [program, undefined];
      // For the text of an `eval`, which is not instrumented.
      const importModuleDynamically = () => Promise.try(outside).catch(() => new Promise<never>(() => {}));
      isInProgram = true;
      vm.runInContext(program, context, { timeout, filename: BUILD_SCRIPT, importModuleDynamically });
      if (realm.__mentions.lastMatch) this.prelude("keepLastMatch")();
    } catch (error: any) {
      if (error.code !== "ERR_SCRIPT_EXECUTION_TIMEOUT") throw error;
      if (HOME.compiler) throw new ToolFailure("the program needs a JIT");
      this.#hasTimedOut = true;
    }
    isInProgram = false;
    if (timeout) patience = Math.max(1, patience - (performance.now() - started));
    return reached;
  }

  /** The evaluation of a class that a closure was made inside of. */
  evaluationOf(n: Node, closure: Closure & { evaluations?: Map<Node, Evaluation> }): Evaluation {
    return (closure.evaluations ??= new Map()).getOrInsertComputed(n, () => {
      const isMarked = n.isRepeated ? closure.env(`o=>${markOf(n)} in o`) : () => true;
      return this.#evaluations.get(n.ctor)?.find(e => isMarked(e.value)) ?? this.refuse("an unfinished class");
    });
  }
  /** What a tag gets each time. */
  stringsOf(n: Node) {
    const texts = (kind: string) => this.realm.Array.from(n.quasi.quasis, (q: Node) => q.value[kind] ?? undefined);
    return this.#strings.getOrInsertComputed(n, () =>
      Object.freeze(Object.defineProperty(texts("cooked"), "raw", { value: Object.freeze(texts("raw")) })),
    );
  }

  /** Of a function of the prelude. One that Bun's lacks would lead a context of node:vm to the main realm, so it takes a reason. */
  #needsPrototype(f: Function) {
    const { prototype } = f;
    if (!prototype || this.#methods.has(f)) return false;
    const { fn } = this.closures.get(f)!;
    const isClass = fn.classNode || /^[A-Z]/.test(f.name) || Reflect.ownKeys(prototype).length !== 1;
    return isClass || this.standIns.has(prototype) || says(fn.node, "use prototype");
  }
  /** For `new` on a closure, whose `.prototype` the program cannot get at. */
  prototypeFor(fn: Fn): object | undefined {
    if (fn.prelude || fn.node.async || fn.node.type === "ArrowFunctionExpression" || fn.node.parent.method) return;
    const get = this.prelude("slotGetter")(this.inRealm(MAKER));
    if (!this.#prototypeFor.has(fn))
      this.#prototypeFor.set(fn, Object.create(this.realm.Object.prototype, { constructor: { get } }));
    return this.#prototypeFor.get(fn);
  }

  isPrototypeForClosures(o: unknown) {
    return this.#prototypeFor.values().some(prototype => prototype === o);
  }
  sourceOf(fn: Fn | undefined, f: unknown) {
    const node = fn?.parent && !fn.prelude && (fn.classNode ?? fn.node);
    if (!node) return `function ${functionName(f) ?? ""}() { [native code] }`;
    const whole =
      node.parent.type === "MethodDefinition" || node.parent.method || /^[gs]et$/.test(node.parent.kind)
        ? node.parent
        : node;
    return this.shownSource
      .slice(whole.start, whole.end)
      .replace(/^static /, "")
      .replaceAll(UNWRITTEN, "");
  }
  #shown?: { source: string; text: string };
  get shownSource() {
    const { source, origins } = this;
    if (this.#shown?.source !== source) this.#shown = { source, text: origins?.asWritten(source) ?? source };
    return this.#shown.text;
  }

  closure(f: unknown): Closure | undefined {
    return this.closures.get(this.natives.get(f) ?? f);
  }

  #readers = new Map<Fn, (id: number) => unknown>();
  /** An `eval` takes time in proportion to its scope, so there is only one. */
  #readTopLevel(v: Var) {
    const code = () =>
      `__build_id=>{switch(__build_id){${[...v.scope.vars.values()].map(({ id, name }) => `case ${id}:return ${name};`).join("")}}}`;
    return this.#readers.getOrInsertComputed(v.fn, () => (v.fn.prelude ? this.prelude : this.env)(code()))(v.id);
  }
  /** The value of a variable, which does not become a global by that. */
  peek(v: Var, env?: Env) {
    try {
      return env ? env(this.#nameInRealm(v)) : this.#readTopLevel(v);
    } catch {}
  }
  global(v: Var, env: Env): Global {
    if (!this.#globals.has(v)) this.#globals.set(v, new Map());
    const known = this.#globals.get(v)!;
    const key = !v.fn.parent && v.scope === v.fn.scope ? v : env;
    if (known.has(key)) return known.get(key)!;
    let value: unknown;
    let initialized = !v.isUndeclared || this.#declared.has(v.id);
    try {
      value = key === v ? this.#readTopLevel(v) : env(this.#nameInRealm(v));
    } catch {
      initialized = false;
    }
    if (v.fn.prelude) value = this.#fromRealm(value);
    const isSet = v.scope !== this.main.scope || v.kind === "function" || !declaredIn(v, this.rest);
    const constant = initialized && !v.reassigned && isSet;
    const made = { id: this.#nextGlobal++, v, env, value, initialized, constant };
    let found: Global | undefined;
    if (constant && value !== 0) known.set(value, (found = known.get(value) ?? made));
    else if (key === env && v.reassigned && initialized && v.kind !== "const" && v.kind !== "self") {
      // Two closures share a variable if a write through one shows through the other.
      found = known.get(value);
      if (!found) env(`${v.name}=__build_value`, made);
      // None of the program runs any more, so where there are many the mark stays, to be found without a search.
      found ??= known
        .values()
        .take(MAX_PROBED)
        .find(g => g.initialized && g.env(v.name) === made);
      if (!found && known.size >= MAX_PROBED) known.set(made, made);
      else env(`${v.name}=__build_value`, value);
    }
    return known.set(key, found ?? made).get(key)!;
  }

  /** Own properties other than elements, with the internal slots of built-ins as the prelude lays them out. */
  #script = "";
  #mender?: (error: unknown) => void;
  #mendStack(o: any) {
    const stack = Object(o) === o && !types.isProxy(o) && Object.getOwnPropertyDescriptor(o, "stack")?.value;
    if (typeof stack === "string" && stack.includes(BUILD_SCRIPT))
      (this.#mender ??= stackMender(this.origins!, this.#script, BUILD_SCRIPT))(o);
  }
  /** Also of an object that the image could not have. */
  *entriesIn(o: any): Generator<[Key | undefined, any]> {
    if (types.isProxy(o) || ArrayBuffer.isView(o) || this.isOfHost(o)) return;
    const fields = {};
    for (const read of this.#privateFields) read(o, fields);
    for (const from of [o, fields])
      for (const key of Reflect.ownKeys(from)) yield [key, Object.getOwnPropertyDescriptor(from, key)!.value];
    if (types.isMap(o)) for (const entry of Map.prototype.entries.call(o)) for (const x of entry) yield [undefined, x];
    if (types.isSet(o)) for (const x of Set.prototype.values.call(o)) yield [undefined, x];
  }
  /** Whether it may hold any object without `entriesIn` showing that. */
  hidesValues(o: object) {
    const tag = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(o) ?? o, Symbol.toStringTag)?.value;
    return types.isGeneratorObject(o) || (typeof tag === "string" && /Iterator|DisposableStack/.test(tag));
  }
  #holes = 0;
  #sparse = new Set<unknown>();
  #noteSparse(list: unknown[], keys: Key[]) {
    if ((this.#holes += list.length - keys.length) > MOST_HOLES)
      throw new TooSparse("build-time arrays this sparse", this.#changedBuiltins());
    this.#sparse.add(list);
  }
  /** Those of its elements, if it is long and has mostly holes. */
  fewIndices(list: unknown[]) {
    if ((this.properties(list), !this.#sparse.has(list))) return;
    const keys = Reflect.ownKeys(list);
    return keys.slice(0, keys.indexOf("length")).map(Number);
  }
  /** If the program may run during the build, the names of internal slots have its hash there. */
  #prefix = HIDDEN;
  inRealm(text: string) {
    return this.#prefix === HIDDEN ? text : text.replace(SLOT_PREFIXES, this.#prefix);
  }
  /** For a key that a function of the prelude is going to capture. */
  keyInRealm<T>(key: T) {
    return typeof key === "string" && isHidden(key) ? this.#prefix + key.slice(HIDDEN.length) : key;
  }
  #withoutHash<T>(x: T) {
    return typeof x === "string" && x.startsWith(this.#prefix) ? HIDDEN + x.slice(this.#prefix.length) : x;
  }
  keysOf(model: object) {
    return Object.keys(model).map(key => this.#withoutHash(key));
  }
  #nameInRealm = (v: Var) => (v.fn.prelude ? this.inRealm(v.name) : v.name);
  /** For what becomes a key or a constant of the prelude. */
  #fromRealm<T>(x: T) {
    if (isReserved(x) && !(x as string).startsWith(this.#prefix))
      this.refuse("a key made during the build that is like those of the compiler");
    return this.#withoutHash(x);
  }
  /** The program may have replaced the global of that name. */
  #lacksPrototype(o: object, name: string) {
    while ((o = Object.getPrototypeOf(o))) if (`${this.paths.get(o)}` === `${name},value,prototype`) return false;
    return true;
  }
  properties(o: any): Map<Key, PropertyDescriptor> {
    let out = this.#properties.get(o);
    if (out) return out;
    this.#properties.set(o, (out = new Map()));
    this.#mendStack(o);
    const indexed = (Array.isArray(o) && (this.open || o !== this.realm.Array.prototype)) || ArrayBuffer.isView(o);
    // The image is made with these.
    for (
      let p = types.isTypedArray(o) && o;
      p !== false && p !== this.prelude("TypedArray").prototype;
      p = Object.getPrototypeOf(p)
    )
      if (
        !p ||
        ["length", "buffer", "byteOffset", Symbol.toStringTag].some(
          key => Object.hasOwn(p as object, key) && !this.paths.has(p),
        )
      )
        this.refuse("a typed array with a length of its own");
    if (indexed && (o as any).length > 2 ** 24) this.refuse("a build-time array this long");
    const isEnvironment = this.open && `${this.paths.get(o)}` === "process,value,env";
    // Listing the elements of the prelude's tables would take longer than inference.
    const isTable = !!this.parts && types.isTypedArray(o);
    const visible =
      isEnvironment || isTable ? {} : this.open && o === this.realm ? this.#globalProperties() : Object(o);
    if (this.open && !isTable && !this.paths.has(o) && Object(o) === o && this.prelude("isNativeIterator")(o))
      this.refuse("an iterator made during the build");
    const buffer = ArrayBuffer.isView(o) ? o.buffer : o;
    if (types.isArrayBuffer(buffer) && buffer.detached) this.refuse("a buffer that the build has detached");
    const kind = types.isMap(o) ? "Map" : types.isSet(o) ? "Set" : !this.open && types.isRegExp(o) && "RegExp";
    if (kind && this.#lacksPrototype(o, kind)) this.refuse(`a ${kind} that does not inherit from ${kind}.prototype`);
    const fields = {};
    for (const read of this.#privateFields) read(Object(o), fields);
    const hidden = [
      this.prelude("internalSlots")(o, types.isMap(o), types.isSet(o), types.isRegExp(o)),
      this.open && this.stubs.has(o) && { [HIDDEN + "isStub"]: true },
      this.#exportRules.has(o) && { [HIDDEN + "exportRules"]: this.#exportRules.get(o) },
      types.isNativeError(o) && { [HIDDEN + "error"]: true },
      types.isArgumentsObject(o) && { [HIDDEN + "arguments"]: true },
      this.paths.has(o) && { [HIDDEN + "path"]: JSON.stringify(this.paths.get(o)) },
      fields,
    ];
    if (types.isSharedArrayBuffer(o)) this.refuse("a shared buffer made during the build");
    if (types.isArrayBuffer(o) && o.resizable) this.refuse("resizable buffers");
    if (types.isGeneratorObject(o)) this.refuse("a generator object made during the build");
    if ((JSON as any).isRawJSON(o)) this.refuse("raw JSON made during the build");
    if (!this.parts && STACKS.some(kind => this.words.has(kind.name) && isStack(o, kind)))
      this.refuse("a disposable stack made during the build");
    for (const source of [...hidden.filter(Boolean), visible]) {
      // Its elements come first, and can have no attributes.
      const elements = source === o && types.isTypedArray(o) ? Reflect.get(Uint8Array.prototype, "length", o) : 0;
      const keys = Reflect.ownKeys(source).slice(elements);
      if (source === o && Array.isArray(o) && o.length > 2 * keys.length + 256) this.#noteSparse(o, keys);
      for (const key of keys) {
        if (
          indexed &&
          typeof key === "string" &&
          /^(\d+|length)$/.test(key) &&
          !(key !== "length" && (`${+key}` !== key || +key >= (o as unknown[]).length))
        ) {
          const d = Object.getOwnPropertyDescriptor(o, key)!;
          if (
            "value" in d &&
            (key === "length" || (d.enumerable && (d.configurable || Object.isSealed(o)))) &&
            (d.writable || Object.isFrozen(o))
          )
            continue;
          this.refuse("an array element with attributes");
        }
        if (key === "lastIndex" && types.isRegExp(o)) continue;
        // The build cannot delete it.
        if (key === "prototype" && this.closures.get(o)?.fn.prelude && !this.#needsPrototype(o)) continue;
        const name = source === visible ? this.#fromRealm(key) : this.#withoutHash(key);
        const d = Object.getOwnPropertyDescriptor(source, key)!;
        if (key === "name" && d.value) d.value = this.#withoutHash(d.value);
        // The stand-in for a global is made when it is first read.
        const isLazy =
          source === this.realm &&
          d.get &&
          this.words.has(key as string) &&
          this.hasGlobal(key as string) &&
          !this.closures.has(d.get);
        out.set(name, isLazy ? { value: source[key], writable: true, enumerable: false, configurable: true } : d);
      }
    }
    return out;
  }
}

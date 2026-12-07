// Translates between the V8 Chrome DevTools Protocol (CDP) spoken by clients
// of node:inspector (Chrome DevTools, vscode-js-debug, vitest --inspect, ...)
// and the JSC/WebKit inspector protocol spoken by Bun's inspector backend.
//
// One adapter instance serves one frontend connection. `handleClientMessage`
// receives raw CDP JSON from the client, `handleBackendMessage` receives raw
// JSC-protocol JSON from the backend connection. Command ids from the client
// are preserved by giving backend commands their own id space and correlating
// the responses.
const { pathToFileURL, fileURLToPath } = require("node:url");
const { SafeMap, SafeSet } = require("internal/primordials");
const { basename, isAbsolute } = require("node:path");

const { getOptionValue } = require("internal/options");

const threads = $cpp("BunDebugger.cpp", "Bun::createInspectorThreadsBinding");

const EXECUTION_CONTEXT_ID = 1;
// Of the ScriptExecutionContext. That of a worker is its threadId + 1.
const MAIN_THREAD = 1;
const USE_STRICT = /'use strict'|"use strict"/y;
const IMPORT_DECLARATION = /import\b(?!\s*[.(])/y;
const TYPESCRIPT_URL = /\.[cm]?tsx?$/;
const PSEUDO_SCRIPT_NAMES = new Set(["[eval]", "[stdin]"]);

type AnyObject = Record<string, any>;

function timeoutOf({ timeout }: AnyObject): number | undefined {
  return typeof timeout === "number" ? Math.min(Math.max(Math.ceil(timeout), 0), 0xffffffff) : undefined;
}

function toCdpUrl(url: string): string {
  // V8 reports filesystem-backed scripts with file:// URLs; JSC script URLs
  // are usually plain absolute paths.
  if (url && isAbsolute(url)) {
    const base = basename(url);
    if (PSEUDO_SCRIPT_NAMES.$has(base)) {
      return base;
    }
    try {
      return pathToFileURL(url).href;
    } catch {
      return url;
    }
  }
  return url.startsWith("internal:") ? `node:internal/${url.slice("internal:".length)}` : url;
}

// Written without a regex literal: the builtin-module bundler's scanner cannot
// parse a character class that escapes both `]` and `\`.
const REGEX_SPECIAL_CHARACTERS = "\\^$.*+?()[]{}|";
function escapeRegex(text: string): string {
  let escaped = "";
  for (const character of text) {
    escaped += REGEX_SPECIAL_CHARACTERS.includes(character) ? "\\" + character : character;
  }
  return escaped;
}

// CDP clients address scripts by file:// URL while JSC usually knows them by
// plain path, so match a breakpoint URL against every spelling.
function breakpointUrlRegex(url: string): string {
  if (PSEUDO_SCRIPT_NAMES.$has(url)) {
    return [`${escapeRegex("/" + url)}$`, `${escapeRegex("\\" + url)}$`, `^${escapeRegex(url)}$`].join("|");
  }
  const candidates = new Set([url]);
  if (url.startsWith("file://")) {
    try {
      candidates.$add(fileURLToPath(url));
    } catch {}
  } else if (isAbsolute(url)) {
    try {
      candidates.$add(pathToFileURL(url).href);
    } catch {}
  }
  return Array.from(candidates, candidate => `^${escapeRegex(candidate)}$`).join("|");
}

function regexMatches(pattern: string, text: string): boolean {
  try {
    return new RegExp(pattern).test(text);
  } catch {
    return false;
  }
}

// JSC identifies a by-URL breakpoint by its pattern text and position, so the
// sentinel's pattern must differ from any the client could set at line 0.
function sentinelUrlRegex(urlRegex: string): string {
  return `(?:${urlRegex})`;
}

// ── Source maps ────────────────────────────────────────────────────────────

interface OriginalPosition {
  lineNumber: number;
  columnNumber: number;
}

interface GeneratedLine {
  columns: number[];
  lineNumbers: number[];
  columnNumbers: number[];
}

interface ScriptSourceMap {
  byGeneratedLine: (GeneratedLine | undefined)[];
  originalOrder: { lineNumber: number; columnNumber: number; genLine: number; genColumn: number }[];
}

interface ScriptRecord {
  // The URL JSC knows the script by (usually a plain path); breakpoint regexes
  // sent to the backend are matched against this, not against cdpUrl.
  url: string;
  cdpUrl: string;
  endLine: number;
  endColumn: number;
  originalEnd: OriginalPosition;
  isModule: boolean;
  source: string | undefined;
  mappings: string | undefined;
  map: ScriptSourceMap | undefined;
}

interface PreParseBreakpoint {
  jscId: string;
  url: string | undefined;
  urlRegex: string | undefined;
  // The pattern the backend was given; also keys the sentinel covering it.
  regex: string;
  lineNumber: number;
  columnNumber: number | undefined;
  condition: string | undefined;
  resolved: boolean;
  // Backend coordinates the breakpoint is (being) bound at, once a script matched it.
  resolvedAt?: { scriptId: string; lineNumber: number; columnNumber: number | undefined };
  resetPending?: boolean;
  clientRemoved?: boolean;
}

// Backend-coordinate re-set of a PreParseBreakpoint against a parsed script.
interface PreParseTarget {
  lineNumber: number;
  columnNumber: number | undefined;
  urlRegex: string;
}

const VLQ_CHARACTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const VLQ_VALUES = new Map<string, number>();
for (let index = 0; index < VLQ_CHARACTERS.length; index++) {
  VLQ_VALUES.$set(VLQ_CHARACTERS[index], index);
}

function decodeSourceMapURL(sourceMapURL: string | undefined): AnyObject | undefined {
  if (!sourceMapURL || !sourceMapURL.startsWith("data:application/json")) return undefined;
  const comma = sourceMapURL.indexOf(",");
  if (comma < 0) return undefined;
  try {
    const payload = sourceMapURL.slice(comma + 1);
    const text = sourceMapURL.slice(0, comma).endsWith(";base64")
      ? Buffer.from(payload, "base64").toString("utf8")
      : decodeURIComponent(payload);
    const map = JSON.parse(text);
    if (!map || typeof map.mappings !== "string") return undefined;
    if (!$isJSArray(map.sources) || map.sources.length !== 1) return undefined;
    return map;
  } catch {
    return undefined;
  }
}

function decodeMappings(mappings: string): ScriptSourceMap {
  const byGeneratedLine: (GeneratedLine | undefined)[] = [];
  const originalOrder: ScriptSourceMap["originalOrder"] = [];
  let genLine = 0;
  let genColumn = 0;
  let originalLine = 0;
  let originalColumn = 0;
  let index = 0;
  const length = mappings.length;

  while (index < length) {
    const character = mappings[index];
    if (character === ";") {
      genLine++;
      genColumn = 0;
      index++;
      continue;
    }
    if (character === ",") {
      index++;
      continue;
    }
    const fields: number[] = [];
    while (index < length && mappings[index] !== "," && mappings[index] !== ";") {
      let shift = 0;
      let value = 0;
      let digit: number | undefined;
      do {
        digit = VLQ_VALUES.$get(mappings[index++]);
        if (digit === undefined) {
          originalOrder.sort(compareOriginalOrder);
          return { byGeneratedLine, originalOrder };
        }
        value += (digit & 31) << shift;
        shift += 5;
      } while (digit & 32 && index < length);
      fields.push(value & 1 ? -(value >> 1) : value >> 1);
    }
    if (fields.length === 0) continue;
    genColumn += fields[0];
    if (fields.length < 4) continue;
    originalLine += fields[2];
    originalColumn += fields[3];

    let line = byGeneratedLine[genLine];
    if (!line) {
      line = { columns: [], lineNumbers: [], columnNumbers: [] };
      byGeneratedLine[genLine] = line;
    }
    line.columns.push(genColumn);
    line.lineNumbers.push(originalLine);
    line.columnNumbers.push(originalColumn);
    originalOrder.push({
      lineNumber: originalLine,
      columnNumber: originalColumn,
      genLine,
      genColumn,
    });
  }

  // The line that closes the CommonJS wrapper only repeats the mapping before it: it stands for
  // the end of the source, where V8 pauses when a step leaves the module.
  const last = originalOrder.at(-1);
  const previous = originalOrder.at(-2);
  if (
    last &&
    previous &&
    last.genColumn === 0 &&
    last.lineNumber === previous.lineNumber &&
    last.columnNumber === previous.columnNumber
  ) {
    byGeneratedLine.length = last.genLine;
    originalOrder.pop();
  }

  originalOrder.sort(compareOriginalOrder);
  return { byGeneratedLine, originalOrder };
}

function compareOriginalOrder(a: AnyObject, b: AnyObject): number {
  return (
    a.lineNumber - b.lineNumber || a.columnNumber - b.columnNumber || a.genLine - b.genLine || a.genColumn - b.genColumn
  );
}

function generatedToOriginal(
  map: ScriptSourceMap,
  lineNumber: number,
  columnNumber: number,
): OriginalPosition | undefined {
  const { byGeneratedLine } = map;
  const line = byGeneratedLine[lineNumber];
  if (line) {
    const { columns } = line;
    let low = 0;
    let high = columns.length - 1;
    let found = -1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (columns[middle] <= columnNumber) {
        found = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    if (found < 0) found = 0;
    return { lineNumber: line.lineNumbers[found], columnNumber: line.columnNumbers[found] };
  }
  for (let next = lineNumber + 1; next < byGeneratedLine.length; next++) {
    const candidate = byGeneratedLine[next];
    if (candidate) return { lineNumber: candidate.lineNumbers[0], columnNumber: candidate.columnNumbers[0] };
  }
  return undefined;
}

function originalToGenerated(
  map: ScriptSourceMap,
  lineNumber: number,
  columnNumber: number,
  source?: string,
): OriginalPosition | undefined {
  const entries = map.originalOrder;
  let low = 0;
  let high = entries.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const entry = entries[middle];
    if (entry.lineNumber > lineNumber || (entry.lineNumber === lineNumber && entry.columnNumber >= columnNumber)) {
      found = middle;
      high = middle - 1;
    } else {
      low = middle + 1;
    }
  }
  let previous = (found < 0 ? entries.length : found) - 1;
  if (previous >= 0 && source !== undefined && isClosingBraceAt(source, { lineNumber, columnNumber })) {
    // It has no mapping, and what comes next may be in another function. After a `return` it is not reached.
    const last = entries[previous];
    while (previous > 0 && entries[previous - 1].lineNumber === last.lineNumber) previous--;
    const first = entries[previous];
    return source.startsWith("return", offsetOf(source, first))
      ? { lineNumber: first.genLine, columnNumber: first.genColumn }
      : { lineNumber: last.genLine + 1, columnNumber: 0 };
  }
  if (found < 0) return undefined;
  return { lineNumber: entries[found].genLine, columnNumber: entries[found].genColumn };
}

function offsetOf(source: string, position: AnyObject): number {
  let at = 0;
  for (let line = position.lineNumber; line > 0; line--) {
    at = source.indexOf("\n", at) + 1;
    if (at === 0) return -1;
  }
  return at + (position.columnNumber ?? 0);
}

function isClosingBraceAt(source: string, position: AnyObject): boolean {
  let at = offsetOf(source, position);
  while (source[at] === " " || source[at] === "\t") at++;
  return source[at] === "}";
}

function isDebuggerStatementAt(source: string, position: AnyObject): boolean {
  const at = offsetOf(source, position);
  return at >= 0 && source.startsWith("debugger", at);
}

const DECLARATION_UP_TO_INITIALIZER = /^(?:var|let|const)\s+[\w$]+\s*(?::.*)?=\s*$/s;

const SOURCE_MAPPING_URL_COMMENT = "//# sourceMappingURL=";

function ownSourceMappingURL(source: string): string {
  const at = source.lastIndexOf(SOURCE_MAPPING_URL_COMMENT);
  if (at < 0) return "";
  const lineStart = source.lastIndexOf("\n", at) + 1;
  if (source.slice(lineStart, at).trim() !== "") return "";
  const end = source.indexOf("\n", at);
  return source.slice(at + SOURCE_MAPPING_URL_COMMENT.length, end < 0 ? source.length : end).trim();
}

// ── RemoteObject / ObjectPreview ───────────────────────────────────────────
// V8 reports NaN/±Infinity/-0/bigint via `unserializableValue`; JSC sends
// `value: null` + `description`. https://chromedevtools.github.io/devtools-protocol/tot/Runtime/#type-UnserializableValue
const UNSERIALIZABLE_NUMBERS = new Set(["NaN", "Infinity", "-Infinity", "-0"]);

// Commands whose reply carries `wasThrown`; a thrown reply is enriched with
// the exception's stack before it is forwarded (see #replyEvaluateLike).
const EVALUATE_LIKE_METHODS = new Set(["Runtime.evaluate", "Runtime.callFunctionOn", "Debugger.evaluateOnCallFrame"]);

// V8 evaluates on a call frame in sloppy mode, where an assignment creates a global. JSC takes the
// mode of the frame, so a module's bindings are lent to sloppy code through a `with` object.
const ASSIGNS_TO_IDENTIFIER = /^(?!.*(?:#|\bsuper\b|\bnew\.target\b)).*?(?<![\w$.])[A-Za-z_$][\w$]*\s*=(?![=>])/s;
function toSloppyEvaluation(expression: string): string {
  return `(0, eval)("(function ($$scope, $$code) { with ($$scope) return eval($$code); })").call(this, new Proxy({}, {
    has: ($$target, $$name) => { try { return eval($$name) !== globalThis[$$name] || !($$name in globalThis); } catch { return false; } },
    get: ($$target, $$name) => (typeof $$name === "string" ? eval($$name) : undefined),
    set: ($$target, $$name, $$value) => (eval($$name + " = $$value"), true),
  }), ${JSON.stringify(expression)})`;
}

const READS_A_PATH = /^\s*(?!debugger\b)[A-Za-z_$][\w$]*(?:\??\.#?[A-Za-z_$][\w$]*|\[\d+\])*\s*$/;

// JSC names a collection by its class alone and puts the element count in a
// separate `size` field; V8 folds the count into the description and has no
// such field.
function collectionDescription(description: string | undefined, size: number | undefined): string | undefined {
  if (description === undefined || size === undefined) return description;
  return `${description}(${size})`;
}

// JSC gives every Error line/column/sourceURL own properties (plus the raw
// originalLine/originalColumn pair) that V8 errors do not have; previews must
// not show them. V8 lists stack before message.
const JSC_ERROR_LOCATION_PROPS = new Set(["line", "column", "sourceURL", "originalLine", "originalColumn"]);

function toV8ErrorPreviewProperties(properties: AnyObject[]): AnyObject[] {
  const filtered = properties.filter(property => !JSC_ERROR_LOCATION_PROPS.$has(property?.name));
  const stackAt = filtered.findIndex(property => property?.name === "stack");
  if (stackAt > 0) {
    const stack = filtered[stackAt];
    filtered.splice(stackAt, 1);
    filtered.unshift(stack);
  }
  return filtered;
}

function toCdpObjectPreview(preview: AnyObject | undefined, nested = false): AnyObject | undefined {
  if (!preview) return preview;
  const { lossless, size, properties, entries, valuePreview, description, ...rest } = preview;
  const out: AnyObject = rest;
  out.description = collectionDescription(description, size);
  // JSC's `lossless` is the negation of V8's `overflow`. JSC sends `overflow`
  // too, but only for some types, so derive it whenever `lossless` is present.
  if (lossless !== undefined) out.overflow = !lossless;
  if (properties) {
    out.properties =
      rest.subtype === "error"
        ? toV8ErrorPreviewProperties(properties).map(toCdpPropertyPreview)
        : properties.map(toCdpPropertyPreview);
    // The JSC-only properties were what made the preview lossy.
    if (rest.subtype === "error") out.overflow = false;
  }
  // V8 omits `entries` when empty (JSC sends []) and only on the top-level
  // preview (nested Map/Set is elided to overflow); Node's REPL branches on
  // the field's presence, so match V8.
  if (entries && entries.length > 0) {
    if (nested) {
      out.overflow = true;
    } else {
      out.entries = entries.map(toCdpEntryPreview);
    }
  }
  if (valuePreview) out.valuePreview = toCdpObjectPreview(valuePreview, nested);
  return out;
}

function toCdpPropertyPreview(property: AnyObject): AnyObject {
  const { valuePreview, ...rest } = property;
  if (!valuePreview) return property;
  // V8 describes a nested object instead of previewing it.
  rest.value ??= collectionDescription(valuePreview.description, valuePreview.size);
  return rest;
}

function toCdpEntryPreview(entry: AnyObject): AnyObject {
  const { key, value } = entry;
  const out: AnyObject = { ...entry };
  if (key) out.key = toCdpObjectPreview(key, true);
  if (value) out.value = toCdpObjectPreview(value, true);
  return out;
}

function toCdpRemoteObject(remote: AnyObject | undefined): AnyObject | undefined {
  if (!remote || typeof remote !== "object") return remote;
  const { size, preview, description, type, subtype, className, objectId, ...rest } = remote;
  // In the order V8 sends them, which programs that print a result show.
  const out: AnyObject = {};
  if (type !== undefined) out.type = type;
  if (subtype !== undefined) out.subtype = subtype;
  if (className !== undefined) out.className = className;
  Object.assign(out, rest);
  if (description !== undefined) out.description = description;
  if (objectId !== undefined) out.objectId = objectId;
  const unserializable =
    description !== undefined && (type === "bigint" || (type === "number" && UNSERIALIZABLE_NUMBERS.$has(description)));
  if (unserializable) {
    delete out.value;
    out.unserializableValue = description;
  } else if (size !== undefined) {
    out.description = collectionDescription(description, size);
  }
  if (preview) out.preview = toCdpObjectPreview(preview);
  return out;
}

function toCdpPropertyDescriptor(property: AnyObject): AnyObject {
  const { value, get, set, symbol } = property;
  const out: AnyObject = { configurable: false, enumerable: false, ...property };
  if (value) out.value = toCdpRemoteObject(value);
  if (get) out.get = toCdpRemoteObject(get);
  if (set) out.set = toCdpRemoteObject(set);
  if (symbol) out.symbol = toCdpRemoteObject(symbol);
  return out;
}

// JSC and V8 word the same protocol failures differently. CDP clients match on
// the message text, so translate the ones with a V8 counterpart.
// https://github.com/nodejs/node/blob/v26.3.0/test/parallel/test-debugger-breakpoint-exists.js
const BACKEND_ERROR_MESSAGES: Record<string, string> = {
  __proto__: null,
  "Breakpoint for given location already exists": "Breakpoint at specified location already exists.",
  "Must be paused": "Can only perform operation while paused.",
  "Must be paused or waiting to pause": "Can only perform operation while paused.",
} as any;

function toCdpErrorMessage(message: string | undefined): string {
  if (message === undefined) return "Unknown error";
  return BACKEND_ERROR_MESSAGES[message] ?? message;
}

const SCOPE_TYPE_MAP: Record<string, string> = {
  __proto__: null,
  global: "global",
  with: "with",
  closure: "closure",
  catch: "catch",
  functionName: "local",
  globalLexicalEnvironment: "script",
  nestedLexical: "block",
} as any;

const ASYNC_BOUNDARY_DESCRIPTIONS: Record<string, string> = {
  __proto__: null,
  setTimeout: "Timeout",
  setInterval: "Timeout",
  setImmediate: "Immediate",
  then: "Promise.then",
  catch: "Promise.catch",
  finally: "Promise.finally",
} as any;

// No "log" entry: JSC reports console.warn/error/info/debug as
// { type: "log", level: "warning"/"error"/... }, so a type-level match on "log"
// would mask the level. #translateConsoleMessage falls through to
// CONSOLE_LEVEL_MAP for those and for console.log itself.
const CONSOLE_TYPE_MAP: Record<string, string> = {
  __proto__: null,
  dir: "dir",
  dirxml: "dirxml",
  table: "table",
  trace: "trace",
  clear: "clear",
  startGroup: "startGroup",
  startGroupCollapsed: "startGroupCollapsed",
  endGroup: "endGroup",
  assert: "assert",
  timing: "timeEnd",
  profile: "profile",
  profileEnd: "profileEnd",
} as any;

const CONSOLE_LEVEL_MAP: Record<string, string> = {
  __proto__: null,
  log: "log",
  info: "info",
  warning: "warning",
  error: "error",
  debug: "debug",
} as any;

interface DisconnectNotifyState {
  handshakeStarted: boolean;
  retaining: number;
  adapters: Set<InspectorCDPAdapter> | undefined;
  injectedBreakPending?: boolean;
  // "Break on start" was in a dependency of the entry point, so the injected statement is still ahead.
  injectedBreakIsStale?: boolean;
  pausesAroundStart?: Map<number, PauseAroundStart>;
  lastPauseLeftUnseen?: number;
}

interface PauseAroundStart {
  verdict: { breakOnStart: boolean; unseen: boolean } | undefined;
  waiting: (() => void)[];
}

interface WorkerInfo {
  contextId: number;
  title: string;
  url: string;
  waiting: boolean;
}

interface ThreadSession {
  adapter: InspectorCDPAdapter;
  close(): void;
}

interface WorkerTarget {
  worker: WorkerInfo;
  targetInfo: AnyObject;
}

const disconnectNotifyOfThread: Map<number, DisconnectNotifyState> = new SafeMap();

/** A session with another thread of this process. Undefined if the thread has ended. */
function connectToThread(
  thread: number,
  writeToClient: (message: string) => void,
  onThreadEnded?: () => void,
): ThreadSession | undefined {
  const connection = threads.connectToThread(thread, (...messages: string[]) => {
    for (const message of messages) {
      if (message !== "Bun.threadEnded") {
        adapter.handleBackendMessage(message);
        continue;
      }
      disconnectNotifyOfThread.delete(thread);
      close();
      onThreadEnded?.();
    }
  });
  if (connection === undefined) return undefined;
  let disconnectNotify = disconnectNotifyOfThread.get(thread);
  if (disconnectNotify === undefined) {
    disconnectNotify = { handshakeStarted: false, retaining: 0, adapters: undefined };
    disconnectNotifyOfThread.set(thread, disconnectNotify);
  }
  const adapter = new InspectorCDPAdapter(
    message => threads.send.$call(connection, message),
    writeToClient,
    threads.allocateBackendId,
    () => threads.isWaitingForDebugger(thread),
    disconnectNotify,
    () => threads.willBreakOnStart(thread),
    thread,
    // The main thread does not wait for its workers.
    thread === MAIN_THREAD ? undefined : enabled => threads.setIsWaitedFor.$call(connection, enabled),
  );
  adapter.emulateThrowOnSideEffect();
  function close() {
    adapter.handleClientDisconnect();
    threads.disconnect.$call(connection);
  }
  return { adapter, close };
}

function nameOfThread(thread: number): string {
  return thread === MAIN_THREAD ? `${process.argv0}[${process.pid}]` : `Worker[${thread - 1}]`;
}

function hasModuleSyntax(source: string): boolean {
  try {
    const { imports, exports } = new Bun.Transpiler({ loader: "ts" }).scan(source);
    return exports.length > 0 || imports.some(({ kind }) => kind === "import-statement");
  } catch {
    return false;
  }
}

/** For prepareEvaluation() of BunDebugger.cpp. */
function evaluationIn(contextId: number | undefined) {
  if (contextId !== undefined && contextId !== EXECUTION_CONTEXT_ID) return { contextId };
}

// An id of JSC is JSON, and JSC passes over what it doesn't know in it.
function noteContextInObjectIds(result: unknown, contextId: number) {
  if (typeof result !== "object" || result === null) return;
  const object = result as AnyObject;
  const isRemoteObject = typeof object.type === "string";
  if (isRemoteObject && typeof object.objectId === "string") {
    object.objectId = `{"contextId":${contextId},${object.objectId.slice(1)}`;
  }
  for (const key in object) {
    if (!isRemoteObject || key !== "value") noteContextInObjectIds(object[key], contextId);
  }
}

function contextOfObject(objectId: unknown): number | undefined {
  const match = typeof objectId === "string" ? /^\{"contextId":(\d+),/.exec(objectId) : null;
  return match ? Number(match[1]) : undefined;
}

class InspectorCDPAdapter {
  #writeToBackend: (message: string) => void;
  #writeToClient: (message: string) => void;
  #nextExceptionId = 1;
  // V8 reports the pause that ends a step command with reason "step"; JSC does
  // not distinguish it from any other pause, so track the step here.
  #steppingToNextPause = false;
  // --inspect-brk is a `debugger;` injected ahead of the entry point's first statement. V8 pauses
  // on that first statement ("Break on start"), so the injected one is stepped over unseen.
  #breakOnStartPending = false;
  // A client Debugger.pause not yet answered by a pause. JSC consumes it at whatever pauses
  // next, so a sentinel (below) that fires there must be reported in its place, not resumed.
  #pauseRequested = false;
  #pending = new Map<
    number,
    {
      clientId: number | string | null;
      method: string;
      onResult?: (result: AnyObject, error?: AnyObject) => void;
      contextId?: number;
    }
  >();
  #scripts = new Map<string, ScriptRecord>();
  #moduleCallFrameIds = new Set<string>();
  #scriptIdsByUrl: Map<string, string> = new SafeMap();
  // By-URL breakpoints set before their script parsed, keyed by the id given to the client. Re-set
  // through the map at scriptParsed (as V8 does); events and removeBreakpoint map through jscId.
  // https://source.chromium.org/chromium/chromium/src/+/main:v8/src/inspector/v8-debugger-agent-impl.cc
  #preParseBreakpoints: Map<string, PreParseBreakpoint> = new SafeMap();
  // The re-set above is posted from this thread while the inspected thread may already be running
  // the freshly parsed script, so it would land too late for code that runs on load. Per pattern
  // with unresolved breakpoints, a hidden breakpoint on line 0 pauses each matching script at its
  // first statement; the pause loop drains the re-set, then the pause is resumed unseen.
  #sentinels: Map<string, { jscId: string | undefined; retired: boolean }> = new SafeMap();
  #sentinelIds = new Set<string>();
  #breakpointIdAliases = new Map<string, string>();
  // Set when the stale-breakpoint auto-resume below sends Debugger.resume: the
  // client never saw the pause, so it must not see the matching resumed either.
  // Backend events arrive FIFO, so the very next resumed is the one to drop.
  #suppressNextResumed = false;
  #profilerTracking = false;
  #profilerStartTime = 0;
  #profilerStopClientIds: (number | string)[] = [];
  // console.profile() starts JSC tracking with no client Profiler.start;
  // V8 announces those as consoleProfileStarted/Finished instead of a
  // Profiler.stop reply.
  #consoleProfileActive = false;
  #consoleProfileSeq = 0;
  #nodeRuntimeEnabled = false;
  // JSC has one agent set and broadcasts its events to every frontend, so per-session
  // domain enables live here: events are only surfaced to a client that enabled the domain,
  // as V8's per-session agents do. Script/breakpoint bookkeeping still runs regardless.
  #debuggerEnabled = false;
  #runtimeEnabled = false;
  #lastConsoleMessage: AnyObject | undefined;
  #notifyWhenWaitingForDisconnect = false;
  #retainingContext = false;
  #sentContextDestroyed = false;
  // Shared across this context's sessions. Node ORs the flag across channels: one opt-in defers
  // executionContextDestroyed for all. https://github.com/nodejs/node/blob/main/src/inspector_agent.cc
  #disconnectNotify: DisconnectNotifyState;
  #isWaitingForDebugger: () => boolean;
  #willBreakOnStart: () => boolean;
  #allocateBackendId: () => number;
  #thread: number;
  #setIsWaitedFor: ((enabled: boolean) => void) | undefined;
  #contextsEnabled = false;
  #vmContexts = new Set<number>();
  #reportedScriptIds = new Set<string>();
  #environmentIds = new Set<string>();
  #workerWatcher: unknown;
  #workerSessions: Map<string, ThreadSession> = new SafeMap();
  #lastWorkerSessionId = 0;
  #targetWatcher: unknown;
  #targets: WorkerTarget[] = [];
  #targetSessions: Map<string, ThreadSession> = new SafeMap();
  #lastTargetSessionId = 0;
  #autoAttach = false;
  #emulatesThrowOnSideEffect = false;
  #agentClient: number | undefined;
  #profilerEnabled = false;
  #streamOffsets: Map<string, number> = new SafeMap();

  constructor(
    writeToBackend: (message: string) => void,
    writeToClient: (message: string) => void,
    allocateBackendId: () => number,
    isWaitingForDebugger: () => boolean = () => false,
    disconnectNotify: DisconnectNotifyState = { handshakeStarted: false, retaining: 0, adapters: undefined },
    willBreakOnStart: () => boolean = () => false,
    thread: number = MAIN_THREAD,
    setIsWaitedFor?: (enabled: boolean) => void,
  ) {
    this.#thread = thread;
    this.#setIsWaitedFor = setIsWaitedFor;
    this.#writeToBackend = writeToBackend;
    this.#writeToClient = writeToClient;
    this.#isWaitingForDebugger = isWaitingForDebugger;
    this.#willBreakOnStart = willBreakOnStart;
    this.#disconnectNotify = disconnectNotify;
    (disconnectNotify.adapters ??= new SafeSet()).add(this);
    this.#allocateBackendId = allocateBackendId;
  }

  /** To internal/inspector/remote_agents.ts. An in-process Session answers these itself. */
  #sendToAgent(method: string, params: AnyObject | undefined, clientId: number | string | null): void {
    if (this.#agentClient === undefined) {
      this.#agentClient = this.#allocateBackendId();
      if (this.#profilerEnabled) this.#sendToAgent("Profiler.enable", undefined, null);
    }
    const id = this.#allocateBackendId();
    this.#pending.$set(id, { clientId, method, onResult: undefined });
    this.#writeToBackend(`Bun.agent:${JSON.stringify({ client: this.#agentClient, id, method, params })}`);
  }

  #watchWorkers(onWorker: (worker: WorkerInfo) => void) {
    const { 0: watcher, 1: running } = threads.watchWorkers((...workers: string[]) => {
      for (const worker of workers) onWorker(JSON.parse(worker));
    });
    for (const worker of JSON.parse(running)) onWorker(worker);
    return watcher;
  }

  #attachToWorker({ contextId, title, url, waiting }: WorkerInfo): void {
    const sessionId = String(++this.#lastWorkerSessionId);
    const session = connectToThread(
      contextId,
      message => this.#emitToClient("NodeWorker.receivedMessageFromWorker", { sessionId, message }),
      () => this.#detachFromWorker(sessionId),
    );
    if (session === undefined) return;
    this.#workerSessions.set(sessionId, session);
    this.#emitToClient("NodeWorker.attachedToWorker", {
      sessionId,
      workerInfo: { workerId: sessionId, type: "worker", title, url },
      waitingForDebugger: waiting,
    });
  }

  #detachFromWorker(sessionId: string): void {
    const session = this.#workerSessions.get(sessionId);
    if (session === undefined) return;
    this.#workerSessions.delete(sessionId);
    session.close();
    this.#emitToClient("NodeWorker.detachedFromWorker", { sessionId });
  }

  emulateThrowOnSideEffect(): void {
    this.#emulatesThrowOnSideEffect = true;
  }

  #expressionOf({ expression, throwOnSideEffect }: AnyObject) {
    return throwOnSideEffect === true && this.#emulatesThrowOnSideEffect && !READS_A_PATH.test(expression)
      ? 'throw new EvalError("Possible side-effect in debug-evaluate")'
      : expression;
  }

  /** Returns undefined if it has answered. */
  #contextIdOf(id: number | string, contextId: unknown, uniqueContextId: unknown): number | undefined {
    if (
      (contextId !== undefined && contextId !== ((contextId as number) | 0)) ||
      (uniqueContextId !== undefined && typeof uniqueContextId !== "string")
    ) {
      return void this.#replyErrorToClient(id, -32602, "Invalid parameters");
    }
    if (uniqueContextId === undefined) return (contextId as number | undefined) ?? EXECUTION_CONTEXT_ID;
    if (contextId !== undefined) {
      return void this.#replyErrorToClient(id, -32602, "contextId and uniqueContextId are mutually exclusive");
    }
    if (!/^\d+$/.test(uniqueContextId as string)) {
      return void this.#replyErrorToClient(id, -32602, "invalid uniqueContextId");
    }
    return Number(uniqueContextId);
  }

  /** --experimental-worker-inspection */
  reportWorkersAsTargets(): void {
    this.#targetWatcher = this.#watchWorkers(worker => {
      const targetInfo = {
        targetId: String(this.#targets.length + 1),
        type: "node_worker",
        title: worker.title,
        url: worker.url,
        attached: false,
        canAccessOpener: true,
      };
      const target = { worker, targetInfo };
      this.#targets.push(target);
      this.#emitToClient("Target.targetCreated", { targetInfo });
      if (this.#autoAttach) this.#attachToTarget(target);
    });
    const waits = getOptionValue("--inspect-brk") || getOptionValue("--inspect-wait");
    threads.setIsWaitedFor.$call(this.#targetWatcher, !!waits);
  }

  #attachToTarget({ worker, targetInfo }: WorkerTarget): void {
    const sessionId = String(++this.#lastTargetSessionId);
    const session = connectToThread(
      worker.contextId,
      message => this.#writeToClient(`${message.slice(0, -1)},"sessionId":"${sessionId}"}`),
      () => this.#targetSessions.delete(sessionId),
    );
    if (session !== undefined) this.#targetSessions.set(sessionId, session);
    this.#emitToClient("Target.attachedToTarget", { sessionId, targetInfo, waitingForDebugger: true });
    targetInfo.attached = true;
  }

  // An in-process Session hears of console calls from node:inspector, so this is all that its Runtime.enable does here.
  setContextsEnabled(enabled: boolean): void {
    if (this.#contextsEnabled === enabled) return;
    this.#contextsEnabled = enabled;
    this.#vmContexts.$clear();
    if (!enabled) return;
    this.#emitContextCreated(EXECUTION_CONTEXT_ID, nameOfThread(this.#thread), "");
    this.#writeToBackend("Bun.reportContexts");
  }

  #emitContextCreated(id: number, name: string, origin: string): void {
    this.#emitToClient("Runtime.executionContextCreated", {
      context: { id, origin, name, uniqueId: String(id), auxData: { isDefault: id === EXECUTION_CONTEXT_ID } },
    });
  }

  #startHandshakeOnce(): void {
    const state = this.#disconnectNotify;
    if (state.handshakeStarted) return;
    state.handshakeStarted = true;
    state.retaining = 0;
    const peers = state.adapters;
    if (!peers) return;
    for (const peer of peers) {
      if (!peer.#notifyWhenWaitingForDisconnect) continue;
      peer.#retainingContext = true;
      state.retaining++;
    }
  }

  // node:inspector forwards an in-process Session's Debugger.enable/disable to the
  // remote-controlled backend when a server is up; the events still arrive through this
  // adapter, so that path records the enable here instead of via #dispatchClientCommand.
  noteDebuggerEnabled(enabled: boolean): void {
    this.#debuggerEnabled = enabled;
  }

  handleClientDisconnect(): void {
    if (this.#agentClient !== undefined) this.#writeToBackend(`Bun.agent:{"client":${this.#agentClient}}`);
    this.#agentClient = undefined;
    this.#contextsEnabled = false;
    if (this.#workerWatcher !== undefined) threads.disconnect.$call(this.#workerWatcher);
    if (this.#targetWatcher !== undefined) threads.disconnect.$call(this.#targetWatcher);
    this.#workerWatcher = this.#targetWatcher = undefined;
    for (const session of this.#workerSessions.values()) session.close();
    for (const session of this.#targetSessions.values()) session.close();
    this.#workerSessions.clear();
    this.#targetSessions.clear();
    this.#debuggerEnabled = false;
    this.#runtimeEnabled = false;
    this.#scripts.$clear();
    this.#reportedScriptIds.$clear();
    this.#scriptIdsByUrl.clear();
    this.#preParseBreakpoints.clear();
    this.#sentinels.clear();
    this.#sentinelIds.$clear();
    this.#breakpointIdAliases.$clear();
    this.#pending.$clear();
    this.#profilerStopClientIds.length = 0;
    const state = this.#disconnectNotify;
    state.adapters?.delete(this);
    this.#notifyWhenWaitingForDisconnect = false;
    if (!this.#retainingContext) return;
    this.#retainingContext = false;
    state.retaining--;
    if (state.retaining > 0 || !state.handshakeStarted) return;
    const peers = state.adapters;
    if (!peers) return;
    for (const peer of peers) peer.#emitContextDestroyed();
  }

  #emitContextDestroyed(): void {
    if (this.#sentContextDestroyed) return;
    this.#sentContextDestroyed = true;
    this.#emitToClient("Runtime.executionContextDestroyed", {
      executionContextId: EXECUTION_CONTEXT_ID,
    });
  }

  #sourceMapFor(scriptId: string | undefined): ScriptSourceMap | undefined {
    if (!scriptId) return undefined;
    const script = this.#scripts.$get(scriptId);
    if (!script) return undefined;
    if (script.map === undefined && script.mappings !== undefined) {
      script.map = decodeMappings(script.mappings);
      script.mappings = undefined;
    }
    return script.map;
  }

  #onBreakpointReset(bp: PreParseBreakpoint, clientBreakpointId: string, result: AnyObject, error?: AnyObject) {
    bp.resetPending = false;
    if (error || typeof result.breakpointId !== "string") return;
    const { breakpointId } = result;
    if (bp.clientRemoved) {
      this.#sendToBackend("Debugger.removeBreakpoint", { breakpointId });
      return;
    }
    this.#breakpointIdAliases.$delete(bp.jscId);
    bp.jscId = breakpointId;
    if (breakpointId !== clientBreakpointId) this.#breakpointIdAliases.$set(breakpointId, clientBreakpointId);
    const location = result.locations?.[0];
    if (location) {
      this.#emitToClient("Debugger.breakpointResolved", {
        breakpointId: clientBreakpointId,
        location: this.#toOriginalPauseLocation(location),
      });
    }
  }

  #onProperties(id: number | string, objectId: string, result: AnyObject, error?: AnyObject) {
    if (error) {
      this.#replyErrorToClient(id, error.code ?? -32000, toCdpErrorMessage(error.message));
      return;
    }
    const out = this.#translateResult("Runtime.getProperties", result);
    this.#sendToBackend("Debugger.getFunctionDetails", { functionId: objectId }, null, undefined, ({ details }) => {
      if (details) {
        const value = this.#toOriginalLocation(details.location);
        out.internalProperties = [
          {
            name: "[[FunctionLocation]]",
            value: { type: "object", subtype: "internal#location", value, description: "Object" },
          },
          ...(out.internalProperties ?? []),
        ];
      }
      this.#replyToClient(id, out);
    });
  }

  #onEvaluateForAwaitPromise(
    id: number | string,
    method: string,
    params: AnyObject,
    result: AnyObject,
    error?: AnyObject,
  ) {
    if (error) {
      this.#replyErrorToClient(id, error.code ?? -32000, toCdpErrorMessage(error.message));
      return;
    }
    const remote = result.result;
    const objectId = remote?.objectId;
    if (!result.wasThrown && remote?.type === "object" && objectId) {
      // JSC's Runtime.awaitPromise resolves any thenable and returns
      // non-thenable objects as-is, so no subtype check is needed.
      this.#sendToBackend(
        "Runtime.awaitPromise",
        {
          promiseObjectId: objectId,
          returnByValue: params.returnByValue,
          generatePreview: params.generatePreview,
          saveResult: params.saveResult,
        },
        id,
        method,
      );
      return;
    }
    // Primitive / thrown: nothing to await. Primitives already carry value
    // regardless of returnByValue; a thrown non-primitive comes back as an
    // objectId (the first step forced returnByValue:false), which
    // DevTools/vscode-js-debug inspect via exceptionDetails, so we do not
    // re-serialize it to honour the client's returnByValue.
    this.#replyEvaluateLike(id, method, result);
  }

  // V8's exceptionDetails carry throw site + stackTrace + formatted stack;
  // JSC reports only the bare exception. Recover from the error's own
  // stack/line/column/sourceURL via one extra Runtime.getProperties roundtrip.
  #replyEvaluateLike(clientId: number | string, method: string, jscResult: AnyObject): void {
    const remote = jscResult.result;
    const objectId = jscResult.wasThrown ? remote?.objectId : undefined;
    if (objectId) {
      this.#sendToBackend("Runtime.getProperties", { objectId, ownProperties: true }, null, method, (props, error) => {
        const properties = error ? [] : (props.properties ?? []);
        this.#replyToClient(clientId, this.#translateThrownResult(method, jscResult, properties));
      });
      return;
    }
    if (process.platform === "win32" && remote?.subtype === "proxy") {
      this.#copyIfEnvironment(remote.objectId, !!remote.preview, copy => {
        const result = copy ? { ...copy, objectId: remote.objectId } : remote;
        if (copy) {
          this.#environmentIds.$add(remote.objectId);
          this.#sendToBackend("Runtime.releaseObject", { objectId: copy.objectId });
        }
        this.#replyToClient(clientId, this.#translateResult(method, { ...jscResult, result }));
      });
      return;
    }
    // An error VALUE with a preview: JSC caps preview properties at five, and
    // an error's five JSC location properties crowd `stack` out entirely, so
    // recover it from the object itself (V8 lists it first).
    const errorObjectId = remote?.subtype === "error" && remote.preview ? remote.objectId : undefined;
    if (errorObjectId) {
      this.#sendToBackend(
        "Runtime.getProperties",
        { objectId: errorObjectId, ownProperties: true },
        null,
        method,
        (props, error) => {
          const out = this.#translateResult(method, jscResult);
          const preview = out.result?.preview;
          if (!error && preview?.properties) {
            let stack: unknown;
            for (const property of props.properties ?? []) {
              if (property?.name === "stack") stack = property.value?.value;
            }
            const hasStack = preview.properties.some((property: AnyObject) => property?.name === "stack");
            if (typeof stack === "string" && !hasStack) {
              preview.properties.unshift({ name: "stack", type: "string", value: stack });
            }
          }
          this.#replyToClient(clientId, out);
        },
      );
      return;
    }
    this.#replyToClient(clientId, this.#translateResult(method, jscResult));
  }

  #getProperties(id: number | string, { objectId, ownProperties, generatePreview }: AnyObject): void {
    this.#sendToBackend(
      "Runtime.getProperties",
      { objectId, ownProperties, generatePreview },
      null,
      "Runtime.getProperties",
      (result, error) => this.#onProperties(id, objectId, result, error),
    );
  }

  #getPropertiesOnWindows(id: number | string, params: AnyObject): void {
    const { objectId } = params;
    if (!this.#environmentIds.$has(objectId)) return this.#getProperties(id, params);
    this.#copyIfEnvironment(objectId, false, copy => {
      if (!copy) return this.#getProperties(id, params);
      this.#getProperties(id, { ...params, objectId: copy.objectId });
      this.#sendToBackend("Runtime.releaseObject", { objectId: copy.objectId });
    });
  }

  // On Windows, process.env is a Proxy, for which BunInjectedScriptHost makes a copy.
  #copyIfEnvironment(objectId: string, generatePreview: boolean, callback: (copy?: AnyObject) => void): void {
    this.#sendToBackend(
      "Runtime.getProperties",
      { objectId, ownProperties: true, generatePreview },
      null,
      undefined,
      (reply, error) => {
        const properties: AnyObject[] = (!error && reply.internalProperties) || [];
        if (properties[0]?.name === "environment") return callback(properties[0].value);
        for (const { value } of properties) {
          const unused = value?.objectId;
          if (unused) this.#sendToBackend("Runtime.releaseObject", { objectId: unused });
        }
        callback();
      },
    );
  }

  #translateThrownResult(method: string, jscResult: AnyObject, properties: AnyObject[]): AnyObject {
    const out = this.#translateResult(method, jscResult);
    const details = out.exceptionDetails;
    if (!details) return out;
    let stack: string | undefined;
    let line: number | undefined;
    let column: number | undefined;
    let generatedLine: number | undefined;
    let generatedColumn: number | undefined;
    let sourceURL: string | undefined;
    for (const property of properties) {
      const value = property?.value?.value;
      switch (property?.name) {
        case "stack":
          if (typeof value === "string") stack = value;
          break;
        // Bun stores the raw JSC throw position in originalLine/originalColumn
        // and the source-mapped one in line/column (all 1-based).
        case "line":
          if (typeof value === "number") line = value;
          break;
        case "column":
          if (typeof value === "number") column = value;
          break;
        case "originalLine":
          if (typeof value === "number") generatedLine = value;
          break;
        case "originalColumn":
          if (typeof value === "number") generatedColumn = value;
          break;
        case "sourceURL":
          if (typeof value === "string") sourceURL = value;
          break;
      }
    }
    // details.exception and out.result are the same object; V8 formats both
    // with the message followed by the frames, which is exactly Bun's
    // Error#stack. A tampered stack that dropped the message keeps it.
    const remote = details.exception;
    if (stack !== undefined && stack !== "") {
      const description = typeof remote.description === "string" ? remote.description : "";
      remote.description = stack.startsWith(description) ? stack : `${description}\n${stack}`;
      if (method === "Debugger.evaluateOnCallFrame") {
        // To an expression that V8 evaluates on a call frame, an uninitialized binding does not exist.
        remote.description = remote.description.replace(
          /^(ReferenceError: )Cannot access '(.+)' before initialization\.(?=\n +at <anonymous>(?: \(unknown)?:)/,
          "$1$2 is not defined",
        );
      }

      const callFrames: AnyObject[] = [];
      for (const frameLine of stack.split("\n")) {
        const match = /^\s+at\s+(?:(.+?)\s+\()?(.+?):(\d+):(\d+)\)?$/.exec(frameLine);
        if (match === null) continue;
        const frameUrl = match[2];
        callFrames.push({
          functionName: match[1] ?? "",
          scriptId: this.#scriptIdsByUrl.get(frameUrl) ?? "",
          url: frameUrl,
          lineNumber: Number(match[3]) - 1,
          columnNumber: Number(match[4]) - 1,
        });
      }
      if (callFrames.length > 0) details.stackTrace = { callFrames };
    }
    // JSC is 1-based and records the callee position; V8/CDP is 0-based and
    // reports the throwing statement's start. Approximate the latter via the
    // source-map mapping at-or-before the generated position, walked to line start.
    const scriptId = sourceURL !== undefined ? this.#scriptIdsByUrl.get(sourceURL) : undefined;
    const statementStart =
      scriptId !== undefined && typeof generatedLine === "number" && generatedLine > 0
        ? this.#originalStatementStart(
            scriptId,
            generatedLine - 1,
            typeof generatedColumn === "number" && generatedColumn > 0 ? generatedColumn - 1 : 0,
          )
        : undefined;
    if (statementStart !== undefined) {
      details.lineNumber = statementStart.lineNumber;
      details.columnNumber = statementStart.columnNumber;
      details.scriptId = scriptId;
    } else if (typeof line === "number" && line > 0) {
      details.lineNumber = line - 1;
      details.columnNumber = typeof column === "number" && column > 0 ? column - 1 : 0;
      if (scriptId !== undefined) details.scriptId = scriptId;
    }
    return out;
  }

  #originalStatementStart(scriptId: string, genLine: number, genColumn: number): OriginalPosition | undefined {
    const map = this.#sourceMapFor(scriptId);
    const lineMappings = map?.byGeneratedLine?.[genLine];
    if (!lineMappings || lineMappings.columns.length === 0) return undefined;
    const { columns, lineNumbers, columnNumbers } = lineMappings;
    let at = 0;
    for (let i = 0; i < columns.length; i++) {
      if (columns[i] <= genColumn) at = i;
    }
    const lineNumber = lineNumbers[at];
    while (at > 0 && lineNumbers[at - 1] === lineNumber) at--;
    return { lineNumber, columnNumber: columnNumbers[at] };
  }

  #onProfilerStartReply(id: number | string, _result: AnyObject, error?: AnyObject) {
    if (error) {
      this.#profilerTracking = false;
      this.#replyErrorToClient(id, error.code ?? -32000, toCdpErrorMessage(error.message));
      return;
    }
    this.#replyToClient(id, {});
  }

  #onProfilerStopReply(id: number | string, _result: AnyObject, error?: AnyObject) {
    if (error) {
      const at = this.#profilerStopClientIds.indexOf(id);
      if (at >= 0) this.#profilerStopClientIds.splice(at, 1);
      this.#replyErrorToClient(id, error.code ?? -32000, toCdpErrorMessage(error.message));
    }
  }

  #forwardCallFunctionOn(id: number | string, method: string, params: AnyObject, targetObjectId: unknown) {
    this.#sendToBackend(
      "Runtime.callFunctionOn",
      {
        objectId: targetObjectId,
        functionDeclaration: params.functionDeclaration,
        bunEvaluation: evaluationIn(contextOfObject(targetObjectId)),
        arguments: params.arguments,
        doNotPauseOnExceptionsAndMuteConsole: params.silent,
        returnByValue: params.returnByValue,
        generatePreview: params.generatePreview,
        emulateUserGesture: params.userGesture,
        awaitPromise: params.awaitPromise,
      },
      id,
      method,
    );
  }

  #onGlobalObjectForCallFunctionOn(
    id: number | string,
    method: string,
    params: AnyObject,
    result: AnyObject,
    error?: AnyObject,
  ) {
    const globalObjectId = result.result?.objectId;
    if (error || !globalObjectId) {
      this.#replyErrorToClient(
        id,
        error?.code ?? -32000,
        error ? toCdpErrorMessage(error.message) : "Failed to resolve global object",
      );
      return;
    }
    this.#forwardCallFunctionOn(id, method, params, globalObjectId);
  }

  #onPreParseBreakpointSet(
    id: number | string,
    method: string,
    params: AnyObject,
    regex: string,
    condition: string | undefined,
    result: AnyObject,
    error?: AnyObject,
  ) {
    if (error) {
      this.#replyErrorToClient(id, error.code ?? -32000, toCdpErrorMessage(error.message));
      return;
    }
    const breakpointId = result.breakpointId;
    if (typeof breakpointId === "string") {
      const { url, urlRegex } = params;
      const bp: PreParseBreakpoint = {
        jscId: breakpointId,
        url: url || undefined,
        urlRegex: url ? undefined : urlRegex,
        regex,
        lineNumber: params.lineNumber ?? 0,
        columnNumber: params.columnNumber,
        condition,
        resolved: false,
      };
      this.#preParseBreakpoints.set(breakpointId, bp);
      // The script may have parsed while the request was in flight.
      const scriptId = url ? this.#scriptIdsByUrl.get(url) : this.#scriptIdMatching(urlRegex);
      if (scriptId !== undefined) {
        const script = this.#scripts.$get(scriptId);
        const target = script && this.#retirePreParseBinding(bp, scriptId, script);
        if (target) this.#reAddPreParseBreakpoint(breakpointId, bp, target);
      }
      // Queued ahead of the reply so the client cannot release a waiting
      // target before the sentinel is armed.
      this.#reconcileSentinels();
    }
    this.#replyToClient(id, this.#translateResult(method, result));
  }

  #reconcileSentinels(): void {
    const needed: Map<string, boolean> = new SafeMap();
    for (const bp of this.#preParseBreakpoints.values()) {
      if (bp.resolved) continue;
      // A client breakpoint on line 0 already pauses the script at its first
      // statement; a sentinel there would be reported instead of it.
      needed.set(bp.regex, bp.lineNumber !== 0 && needed.get(bp.regex) !== false);
    }
    for (const [regex, sentinel] of this.#sentinels) {
      if (needed.get(regex)) {
        sentinel.retired = false;
        continue;
      }
      if (sentinel.jscId === undefined) {
        sentinel.retired = true;
        continue;
      }
      this.#sentinels.delete(regex);
      this.#sendToBackend("Debugger.removeBreakpoint", { breakpointId: sentinel.jscId });
    }
    for (const [regex, isNeeded] of needed) {
      if (!isNeeded || this.#sentinels.has(regex)) continue;
      const sentinel = { jscId: undefined as string | undefined, retired: false };
      this.#sentinels.set(regex, sentinel);
      this.#sendToBackend(
        "Debugger.setBreakpointByUrl",
        { urlRegex: sentinelUrlRegex(regex), lineNumber: 0, columnNumber: 0 },
        null,
        "Debugger.setBreakpointByUrl",
        (result, error) => {
          const { breakpointId } = result;
          if (error || typeof breakpointId !== "string") {
            this.#sentinels.delete(regex);
            return;
          }
          this.#sentinelIds.$add(breakpointId);
          if (!sentinel.retired) {
            sentinel.jscId = breakpointId;
            return;
          }
          this.#sentinels.delete(regex);
          this.#sendToBackend("Debugger.removeBreakpoint", { breakpointId });
        },
      );
    }
  }

  #toOriginalLocation(location: AnyObject | undefined): AnyObject | undefined {
    if (!location) return location;
    const map = this.#sourceMapFor(location.scriptId);
    if (!map) return location;
    const position =
      generatedToOriginal(map, location.lineNumber ?? 0, location.columnNumber ?? 0) ??
      this.#scripts.$get(location.scriptId)!.originalEnd;
    return { scriptId: location.scriptId, ...position };
  }

  // JSC pauses on a variable declaration at its keyword, V8 at the initializer.
  #toOriginalPauseLocation(location: AnyObject | undefined): AnyObject | undefined {
    const original = this.#toOriginalLocation(location);
    const source = this.#scripts.$get(location?.scriptId)?.source;
    const line = this.#sourceMapFor(location?.scriptId)?.byGeneratedLine[location?.lineNumber];
    if (source === undefined || !line) return original;
    const keyword = line.columns.indexOf(location!.columnNumber);
    const initializer = keyword + 2;
    if (keyword < 0 || initializer >= line.columns.length) return original;
    const positionOf = (at: number) => ({ lineNumber: line.lineNumbers[at], columnNumber: line.columnNumbers[at] });
    const start = offsetOf(source, positionOf(keyword));
    const end = offsetOf(source, positionOf(initializer));
    if (start < 0 || !DECLARATION_UP_TO_INITIALIZER.test(source.slice(start, end))) return original;
    return { scriptId: location!.scriptId, ...positionOf(initializer) };
  }

  #toGeneratedLocation(location: AnyObject | undefined): AnyObject | undefined {
    if (!location) return location;
    const map = this.#sourceMapFor(location.scriptId);
    if (!map) return location;
    const source = this.#scripts.$get(location.scriptId)?.source;
    const position = originalToGenerated(map, location.lineNumber ?? 0, location.columnNumber ?? 0, source);
    if (!position) return location;
    return { scriptId: location.scriptId, ...position };
  }

  #isStaleResetBreakpoint(breakpointId: string): boolean {
    for (const bp of this.#preParseBreakpoints.values()) {
      if (bp.resetPending && bp.jscId === breakpointId) return true;
    }
    return false;
  }

  // Client ids of the pre-parse breakpoints bound (or being re-set) at a backend location.
  #preParseBreakpointsBoundAt(location: AnyObject | undefined): string[] {
    const ids: string[] = [];
    if (!location) return ids;
    for (const [clientBreakpointId, { resolvedAt }] of this.#preParseBreakpoints) {
      if (!resolvedAt) continue;
      if (resolvedAt.scriptId !== location.scriptId || resolvedAt.lineNumber !== location.lineNumber) continue;
      if (resolvedAt.columnNumber !== undefined && resolvedAt.columnNumber !== location.columnNumber) continue;
      ids.push(clientBreakpointId);
    }
    return ids;
  }

  #toClientBreakpointId(breakpointId: string): string {
    return this.#breakpointIdAliases.$get(breakpointId) ?? breakpointId;
  }

  #retranslatePreParseBreakpoints(url: string, cdpUrl: string, scriptId: string): void {
    if (this.#preParseBreakpoints.size === 0) return;
    const script = this.#scripts.$get(scriptId);
    if (!script) return;
    const resets: { clientBreakpointId: string; bp: PreParseBreakpoint; target: PreParseTarget }[] = [];
    for (const [clientBreakpointId, bp] of this.#preParseBreakpoints) {
      if (bp.resolved) continue;
      const { url: bpUrl, urlRegex: bpUrlRegex } = bp;
      const matches =
        bpUrl !== undefined
          ? bpUrl === url || bpUrl === cdpUrl
          : bpUrlRegex !== undefined && (regexMatches(bpUrlRegex, url) || regexMatches(bpUrlRegex, cdpUrl));
      if (!matches) continue;
      const target = this.#retirePreParseBinding(bp, scriptId, script);
      if (target) resets.push({ clientBreakpointId, bp, target });
    }
    // Remove all before re-adding any: JSC merges pre-parse requests on an
    // unmapped line to one pause location, so removing one after a re-add
    // resolved to the same spot cleared the re-added one too.
    for (const { clientBreakpointId, bp, target } of resets) {
      this.#reAddPreParseBreakpoint(clientBreakpointId, bp, target);
    }
    this.#reconcileSentinels();
  }

  // Marks the breakpoint resolved against this script. Returns where to re-set it when the
  // backend's binding is unusable (the removal is sent here): the pattern came from a client
  // that addresses scripts by file:// URL, which never matches the path JSC knows the script
  // by, or the map moves the position. Undefined when the existing binding is already right.
  #retirePreParseBinding(bp: PreParseBreakpoint, scriptId: string, script: ScriptRecord): PreParseTarget | undefined {
    bp.resolved = true;
    const bound = regexMatches(bp.regex, script.url);
    const columnNumber = bp.columnNumber ?? 0;
    const generated = this.#toGeneratedLocation({ scriptId, lineNumber: bp.lineNumber, columnNumber }) as AnyObject;
    const moved = generated.lineNumber !== bp.lineNumber || (generated.columnNumber ?? 0) !== columnNumber;
    // Column 0 binds like no column at all (JSC pauses anywhere on the line for it).
    bp.resolvedAt = {
      scriptId,
      lineNumber: generated.lineNumber,
      columnNumber: columnNumber === 0 ? undefined : (generated.columnNumber ?? columnNumber),
    };
    if (bound && !moved) return undefined;
    bp.resetPending = true;
    this.#sendToBackend("Debugger.removeBreakpoint", { breakpointId: bp.jscId });
    return {
      lineNumber: generated.lineNumber,
      columnNumber: generated.columnNumber,
      urlRegex: bound ? bp.regex : breakpointUrlRegex(script.url),
    };
  }

  #reAddPreParseBreakpoint(clientBreakpointId: string, bp: PreParseBreakpoint, target: PreParseTarget): void {
    const options: AnyObject = {};
    const { condition } = bp;
    if (condition) options.condition = condition;
    this.#sendToBackend(
      "Debugger.setBreakpointByUrl",
      { ...target, options },
      null,
      "Debugger.setBreakpointByUrl",
      this.#onBreakpointReset.bind(this, bp, clientBreakpointId),
    );
  }

  #scriptIdMatching(urlRegex: string): string | undefined {
    let pattern: RegExp;
    try {
      pattern = new RegExp(urlRegex);
    } catch {
      return undefined;
    }
    for (const [candidate, scriptId] of this.#scriptIdsByUrl) {
      if (pattern.test(candidate)) return scriptId;
    }
    return undefined;
  }

  #toOriginalLocations(locations: AnyObject[] | undefined): AnyObject[] {
    if (!locations) return [];
    return locations.map(location => this.#toOriginalPauseLocation(location)!);
  }

  handleClientMessage(message: string): void {
    let parsed: AnyObject;
    try {
      parsed = JSON.parse(message);
    } catch {
      // JSON-RPC -32700 Parse error: https://www.jsonrpc.org/specification#error_object
      this.#replyErrorToClient(0, -32700, "Parse error");
      return;
    }
    if (!parsed || typeof parsed !== "object" || typeof parsed.method !== "string") {
      // JSON-RPC -32600 Invalid Request: https://www.jsonrpc.org/specification#error_object
      this.#replyErrorToClient(parsed?.id ?? 0, -32600, "Invalid Request");
      return;
    }
    const { id, method, params, sessionId } = parsed;
    const targetSession = sessionId === undefined ? undefined : this.#targetSessions.get(sessionId);
    if (targetSession !== undefined) {
      targetSession.adapter.handleClientMessage(message);
      return;
    }
    try {
      this.#dispatchClientCommand(id, method, params || {});
    } catch (error) {
      this.#replyErrorToClient(id, -32000, `${error}`);
    }
  }

  handleBackendMessage(message: string): void {
    let parsed: AnyObject;
    try {
      parsed = JSON.parse(message);
    } catch {
      return;
    }
    const { id, error, method } = parsed;
    if (error?.message?.startsWith("Internal error: result ")) error.message = "Execution was terminated";
    if (id !== undefined) {
      const pending = this.#pending.$get(id);
      if (!pending) return;
      this.#pending.$delete(id);
      const { clientId, onResult, method: clientMethod, contextId } = pending;
      if (contextId !== undefined) noteContextInObjectIds(parsed.result, contextId);
      if (onResult) {
        onResult(parsed.result || {}, error);
        return;
      }
      if (clientId === null || clientId === undefined) return;
      if (error) {
        this.#replyErrorToClient(clientId, error.code ?? -32000, toCdpErrorMessage(error.message));
        return;
      }
      if (EVALUATE_LIKE_METHODS.$has(clientMethod)) {
        this.#replyEvaluateLike(clientId, clientMethod, parsed.result || {});
        return;
      }
      this.#replyToClient(clientId, this.#translateResult(clientMethod, parsed.result || {}));
      return;
    }
    if (typeof method === "string") {
      this.#translateBackendEvent(method, parsed.params || {});
    }
  }

  #replyToClient(id: number | string, result: AnyObject): void {
    this.#writeToClient(JSON.stringify({ id, result }));
  }

  #replyErrorToClient(id: number | string, code: number, message: string): void {
    this.#writeToClient(JSON.stringify({ id, error: { code, message } }));
  }

  #emitToClient(method: string, params: AnyObject): void {
    this.#writeToClient(JSON.stringify({ method, params }));
  }

  // `clientId` undefined/null marks an adapter-internal command whose response
  // is dropped instead of being forwarded to the client. `onResult` intercepts
  // the response for adapter-side chaining (e.g. Runtime.evaluate awaitPromise).
  #sendToBackend(
    method: string,
    params?: AnyObject,
    clientId: number | string | null = null,
    clientMethod = method,
    onResult?: (result: AnyObject, error?: AnyObject) => void,
    timeout?: number,
  ): void {
    // The first command sets up the context for the inspector, which is not to be cut short.
    if (timeout !== undefined) this.#sendToBackend("Runtime.evaluate", { expression: "" });
    const id = this.#allocateBackendId();
    const contextId = params?.bunEvaluation?.contextId ?? contextOfObject(params?.objectId ?? params?.promiseObjectId);
    this.#pending.$set(id, { clientId, method: clientMethod, onResult, contextId });
    // BunDebugger.cpp looks for `timeout` at the start of the message.
    this.#writeToBackend(JSON.stringify({ timeout, id, method, params }));
  }

  #dispatchClientCommand(id: number | string, method: string, params: AnyObject): void {
    switch (method) {
      // ── Runtime ──────────────────────────────────────────────────────────
      case "Runtime.enable":
        // Set before the sends: the in-process dispatch is synchronous, so the backend's
        // replay of buffered console messages arrives inside #sendToBackend.
        this.#runtimeEnabled = true;
        this.setContextsEnabled(true);
        this.#writeToBackend("Bun.reportConsoleCalls");
        this.#sendToBackend("Runtime.enable");
        // Console output arrives as Console.messageAdded and is re-emitted as
        // Runtime.consoleAPICalled. Answer the client from this one for the
        // same reason as Debugger.enable below: a client that runs code once
        // Runtime.enable resolves expects console events to be flowing.
        this.#sendToBackend("Console.enable", undefined, id, method);
        return;

      case "Runtime.disable":
        this.#runtimeEnabled = false;
        this.setContextsEnabled(false);
        this.#sendToBackend("Runtime.disable");
        // Runtime.enable also enabled the Console domain; mirror it here so a
        // client that disables Runtime stops receiving consoleAPICalled.
        this.#sendToBackend("Console.disable", undefined, id, method);
        return;

      case "Runtime.runIfWaitingForDebugger":
        // Only a target parked in wait-for-debugger state can produce the
        // "Break on start" pause; --inspect (no -brk/-wait) never waits.
        if (this.#isWaitingForDebugger()) this.#disconnectNotify.injectedBreakPending = this.#willBreakOnStart();
        // Inspector.initialized resolves Bun's wait-for-debugger state, which
        // unblocks inspector.open(port, host, true) on the inspected thread.
        this.#sendToBackend("Inspector.initialized");
        this.#replyToClient(id, {});
        return;

      case "Runtime.evaluate": {
        const contextId = this.#contextIdOf(id, params.contextId, params.uniqueContextId);
        if (contextId === undefined) return;
        const jscParams = {
          expression: this.#expressionOf(params),
          bunEvaluation: evaluationIn(contextId),
          objectGroup: params.objectGroup,
          includeCommandLineAPI: params.includeCommandLineAPI,
          doNotPauseOnExceptionsAndMuteConsole: params.silent,
          returnByValue: params.returnByValue,
          generatePreview: params.generatePreview,
          emulateUserGesture: params.userGesture,
        };
        // JSC has no `awaitPromise` on Runtime.evaluate; emulate it by
        // chaining Runtime.awaitPromise when the result is a promise. The
        // initial evaluate must not use returnByValue (it would serialize the
        // Promise itself instead of returning the objectId to await on).
        if (params.awaitPromise === true) {
          const firstStep = { ...jscParams, returnByValue: false };
          this.#sendToBackend(
            "Runtime.evaluate",
            firstStep,
            null,
            method,
            this.#onEvaluateForAwaitPromise.bind(this, id, method, params),
            timeoutOf(params),
          );
          return;
        }
        this.#sendToBackend("Runtime.evaluate", jscParams, id, method, undefined, timeoutOf(params));
        return;
      }

      case "Runtime.getProperties":
        if (params.accessorPropertiesOnly) {
          // JSC has no accessor-only query; DevTools issues this in addition to
          // the regular request, so an empty list keeps the merged view correct.
          this.#replyToClient(id, { result: [] });
          return;
        }
        if (process.platform === "win32") this.#getPropertiesOnWindows(id, params);
        else this.#getProperties(id, params);
        return;

      case "Runtime.callFunctionOn": {
        const { objectId, executionContextId, uniqueContextId } = params;
        if (objectId) {
          this.#forwardCallFunctionOn(id, method, params, objectId);
          return;
        }
        if (executionContextId === undefined && uniqueContextId === undefined) {
          this.#replyErrorToClient(id, -32602, "Either objectId or executionContextId must be specified");
          return;
        }
        if (executionContextId !== undefined && uniqueContextId !== undefined) {
          const message = "ObjectId, executionContextId and uniqueContextId must mutually exclude each other";
          this.#replyErrorToClient(id, -32602, message);
          return;
        }
        const contextId = this.#contextIdOf(id, executionContextId, uniqueContextId);
        if (contextId === undefined) return;
        // CDP allows executionContextId-only (this === globalThis); JSC requires an objectId, so
        // fetch the global's first. Pass objectGroup so releaseObjectGroup reclaims this handle.
        this.#sendToBackend(
          "Runtime.evaluate",
          {
            expression: "globalThis",
            bunEvaluation: evaluationIn(contextId),
            objectGroup: params.objectGroup,
          },
          null,
          method,
          this.#onGlobalObjectForCallFunctionOn.bind(this, id, method, params),
        );
        return;
      }

      case "Runtime.releaseObject":
      case "Runtime.releaseObjectGroup":
        this.#sendToBackend(method, params, id, method);
        return;

      case "Runtime.getIsolateId":
        this.#replyToClient(id, { id: "bun" });
        return;

      case "Runtime.getHeapUsage":
        this.#replyToClient(id, { usedSize: 0, totalSize: 0 });
        return;

      case "Runtime.compileScript":
        this.#replyToClient(id, {});
        return;

      case "Runtime.globalLexicalScopeNames":
        this.#replyToClient(id, { names: [] });
        return;

      // ── Debugger ─────────────────────────────────────────────────────────
      case "Debugger.enable":
        // Set before the send: the synchronous in-process dispatch delivers the
        // scriptParsed replay for already-parsed scripts inside #sendToBackend.
        this.#debuggerEnabled = true;
        this.#sendToBackend("Debugger.enable");
        // V8's Debugger.enable activates breakpoints and pauses on `debugger;`
        // by default; JSC requires explicit opt-in for both. A client may run
        // code as soon as it sees the Debugger.enable response and expects
        // pausing to already be armed, so answer it from the last of the three
        // commands instead of the first: the backend replies in order, so that
        // response is proof all three landed. #translateResult still builds
        // V8's { debuggerId } shape from the clientMethod passed here.
        this.#sendToBackend("Debugger.setBreakpointsActive", { active: true });
        this.#sendToBackend("Debugger.setPauseOnDebuggerStatements", { enabled: true }, id, method);
        return;

      case "Debugger.disable":
        this.#debuggerEnabled = false;
        this.#reportedScriptIds.$clear();
        this.#steppingToNextPause = false;
        this.#sendToBackend(method, params, id, method);
        return;

      case "Debugger.stepInto":
      case "Debugger.stepOut":
      case "Debugger.stepOver":
        this.#steppingToNextPause = true;
        this.#sendToBackend(method, params, id, method);
        return;

      case "Debugger.pause":
        this.#pauseRequested = true;
        this.#steppingToNextPause = false;
        this.#sendToBackend(method, params, id, method);
        return;

      case "Debugger.resume":
      case "Debugger.setBreakpointsActive":
        this.#steppingToNextPause = false;
        this.#sendToBackend(method, params, id, method);
        return;

      case "Debugger.removeBreakpoint": {
        const tracked = this.#preParseBreakpoints.get(params.breakpointId);
        if (tracked) {
          this.#preParseBreakpoints.delete(params.breakpointId);
          this.#breakpointIdAliases.$delete(tracked.jscId);
          this.#reconcileSentinels();
          if (tracked.resetPending) {
            tracked.clientRemoved = true;
            this.#replyToClient(id, {});
            return;
          }
          this.#sendToBackend(method, { breakpointId: tracked.jscId }, id, method);
          return;
        }
        this.#sendToBackend(method, params, id, method);
        return;
      }

      case "Debugger.continueToLocation":
        this.#sendToBackend(
          "Debugger.continueToLocation",
          { location: this.#toGeneratedLocation(params.location) },
          id,
          method,
        );
        return;

      case "Debugger.getScriptSource": {
        const script = this.#scripts.$get(params.scriptId);
        if (script?.source !== undefined) {
          this.#replyToClient(id, { scriptSource: script.source });
          return;
        }
        this.#sendToBackend(method, params, id, method);
        return;
      }

      case "Debugger.setPauseOnExceptions":
        this.#sendToBackend(
          "Debugger.setPauseOnExceptions",
          { state: params.state === "caught" ? "all" : params.state },
          id,
          method,
        );
        return;

      case "Debugger.setAsyncCallStackDepth":
        if (!Number.isInteger(params.maxDepth)) {
          this.#replyErrorToClient(id, -32602, "Invalid parameters");
          return;
        }
        this.#sendToBackend("Debugger.setAsyncStackTraceDepth", { depth: Math.max(params.maxDepth, 0) }, id, method);
        return;

      case "Debugger.setBreakpointByUrl": {
        const { condition, urlRegex, url } = params;
        const options: AnyObject = {};
        if (condition) options.condition = condition;
        const known = url ? this.#scriptIdsByUrl.get(url) : urlRegex ? this.#scriptIdMatching(urlRegex) : undefined;
        const generated = this.#toGeneratedLocation({
          scriptId: known,
          lineNumber: params.lineNumber ?? 0,
          columnNumber: params.columnNumber ?? 0,
        }) as AnyObject;
        let regex: string;
        if (url) {
          regex = breakpointUrlRegex(url);
        } else if (urlRegex) {
          // The client's pattern is written against the file:// URLs it was shown; JSC matches
          // it against the path it knows the script by, so a pattern that only matches the
          // former is re-anchored to the script it was found to mean.
          const knownUrl = known === undefined ? undefined : this.#scripts.$get(known)?.url;
          regex = knownUrl !== undefined && !regexMatches(urlRegex, knownUrl) ? breakpointUrlRegex(knownUrl) : urlRegex;
        } else if (params.scriptHash) {
          // CDP also accepts scriptHash; JSC has no content-hash addressing
          // (Debugger.scriptParsed carries no hash to match against).
          this.#replyErrorToClient(id, -32000, "scriptHash breakpoints are not supported");
          return;
        } else {
          this.#replyErrorToClient(id, -32602, "Either url or urlRegex must be specified.");
          return;
        }
        const jscParams: AnyObject = {
          lineNumber: generated.lineNumber,
          columnNumber: generated.columnNumber,
          options,
          urlRegex: regex,
        };
        if (known === undefined) {
          this.#sendToBackend(
            "Debugger.setBreakpointByUrl",
            jscParams,
            null,
            method,
            this.#onPreParseBreakpointSet.bind(this, id, method, params, regex, condition),
          );
          return;
        }
        this.#sendToBackend("Debugger.setBreakpointByUrl", jscParams, id, method);
        return;
      }

      case "Debugger.setBreakpoint": {
        const { condition } = params;
        this.#sendToBackend(
          "Debugger.setBreakpoint",
          {
            location: this.#toGeneratedLocation(params.location),
            options: condition ? { condition } : undefined,
          },
          id,
          method,
        );
        return;
      }

      case "Debugger.getPossibleBreakpoints": {
        const start = this.#toGeneratedLocation(params.start);
        let end = params.end ? this.#toGeneratedLocation(params.end) : undefined;
        if (!end) {
          const script = this.#scripts.$get(params.start?.scriptId);
          end = {
            scriptId: params.start?.scriptId,
            lineNumber: script ? script.endLine : (start?.lineNumber ?? 0) + 1,
            columnNumber: script ? script.endColumn : 0,
          };
        }
        this.#sendToBackend("Debugger.getBreakpointLocations", { start, end }, id, method);
        return;
      }

      case "Debugger.evaluateOnCallFrame": {
        const expression = this.#expressionOf(params);
        this.#sendToBackend(
          "Debugger.evaluateOnCallFrame",
          {
            callFrameId: params.callFrameId,
            expression:
              this.#moduleCallFrameIds.$has(params.callFrameId) && ASSIGNS_TO_IDENTIFIER.test(expression)
                ? toSloppyEvaluation(expression)
                : expression,
            objectGroup: params.objectGroup,
            includeCommandLineAPI: params.includeCommandLineAPI,
            doNotPauseOnExceptionsAndMuteConsole: params.silent,
            returnByValue: params.returnByValue,
            generatePreview: params.generatePreview,
          },
          id,
          method,
          undefined,
          timeoutOf(params),
        );
        return;
      }

      case "NodeWorker.enable":
        if (this.#thread !== MAIN_THREAD) break;
        this.#workerWatcher ??= this.#watchWorkers(worker => this.#attachToWorker(worker));
        threads.setIsWaitedFor.$call(this.#workerWatcher, !!params.waitForDebuggerOnStart);
        this.#replyToClient(id, {});
        return;

      case "NodeWorker.disable":
        if (this.#thread !== MAIN_THREAD) break;
        if (this.#workerWatcher !== undefined) threads.disconnect.$call(this.#workerWatcher);
        this.#workerWatcher = undefined;
        this.#replyToClient(id, {});
        return;

      case "NodeWorker.sendMessageToWorker":
        if (this.#thread !== MAIN_THREAD) break;
        this.#replyToClient(id, {});
        this.#workerSessions.get(params.sessionId)?.adapter.handleClientMessage(params.message);
        return;

      case "NodeWorker.detach":
        if (this.#thread !== MAIN_THREAD) break;
        this.#detachFromWorker(params.sessionId);
        this.#replyToClient(id, {});
        return;

      case "Target.getTargets":
        if (this.#targetWatcher === undefined) break;
        this.#replyToClient(id, { targetInfos: this.#targets.map(target => target.targetInfo) });
        return;

      case "Target.setAutoAttach":
        this.#autoAttach = !!params.autoAttach;
        for (const target of this.#targets) {
          if (this.#autoAttach && !target.targetInfo.attached) this.#attachToTarget(target);
        }
        this.#replyToClient(id, {});
        return;

      case "Network.enable":
      case "Network.disable":
        if (getOptionValue("--experimental-network-inspection")) this.#sendToAgent(method, params, id);
        else this.#replyToClient(id, {});
        return;

      case "DOMStorage.enable":
      case "DOMStorage.disable":
      case "DOMStorage.getDOMStorageItems":
      case "DOMStorage.setDOMStorageItem":
      case "DOMStorage.removeDOMStorageItem":
      case "DOMStorage.clear":
      case "Storage.getStorageKey":
        if (!getOptionValue("--experimental-storage-inspection")) break;
        this.#sendToAgent(method, params, id);
        return;

      case "Network.streamResourceContent":
      case "Network.getResponseBody":
      case "Network.getRequestPostData":
      case "NodeTracing.getCategories":
      case "NodeTracing.start":
      case "NodeTracing.stop":
      case "Profiler.startPreciseCoverage":
      case "Profiler.stopPreciseCoverage":
      case "Profiler.takePreciseCoverage":
      case "Profiler.getBestEffortCoverage":
        this.#sendToAgent(method, params, id);
        return;

      case "Profiler.enable":
      case "Profiler.disable":
        this.#profilerEnabled = method === "Profiler.enable";
        if (this.#agentClient !== undefined) this.#sendToAgent(method, params, null);
        this.#replyToClient(id, {});
        return;

      case "Network.loadNetworkResource": {
        if (!getOptionValue("--experimental-inspector-network-resource")) {
          this.#replyErrorToClient(
            id,
            -32000,
            "Network resource loading is not enabled. This feature is experimental and requires --experimental-inspector-network-resource flag to be set.",
          );
          return;
        }
        const { url } = params;
        const success = threads.networkResource(url) !== "";
        this.#replyToClient(id, { resource: success ? { success, stream: url } : { success } });
        return;
      }

      case "IO.read": {
        if (!getOptionValue("--experimental-inspector-network-resource")) break;
        const { handle, offset = this.#streamOffsets.get(handle) ?? 0, size = 1 << 20 } = params;
        const bytes = Buffer.from(threads.networkResource(handle));
        const eof = offset >= bytes.length;
        if (!eof && params.offset === undefined) this.#streamOffsets.set(handle, offset + size);
        this.#replyToClient(id, { data: bytes.toString("utf8", offset, offset + size), eof });
        return;
      }

      case "IO.close":
        if (!getOptionValue("--experimental-inspector-network-resource")) break;
        threads.networkResource(params.handle, null);
        this.#replyToClient(id, {});
        return;

      case "HeapProfiler.collectGarbage":
        this.#sendToBackend("Heap.gc", undefined, id, method);
        return;

      // V8 streams the snapshot as addHeapSnapshotChunk events, then answers
      // the command. JSC's Heap.snapshot uses its own format, so build the
      // V8-format snapshot on the inspected thread instead and chunk it here.
      case "HeapProfiler.takeHeapSnapshot": {
        const reportProgress = !!params.reportProgress;
        this.#sendToBackend(
          "Runtime.evaluate",
          {
            expression: 'Bun.generateHeapSnapshot("v8")',
            returnByValue: true,
            doNotPauseOnExceptionsAndMuteConsole: true,
          },
          null,
          method,
          (result, error) => {
            const snapshot = !error && !result.wasThrown ? result.result?.value : undefined;
            if (typeof snapshot !== "string") {
              this.#replyErrorToClient(id, -32000, "Failed to take heap snapshot");
              return;
            }
            if (reportProgress) {
              this.#emitToClient("HeapProfiler.reportHeapSnapshotProgress", {
                done: 1,
                total: 1,
                finished: true,
              });
            }
            const chunkSize = 100 * 1024;
            for (let offset = 0; offset < snapshot.length; offset += chunkSize) {
              this.#emitToClient("HeapProfiler.addHeapSnapshotChunk", {
                chunk: snapshot.slice(offset, offset + chunkSize),
              });
            }
            this.#replyToClient(id, {});
          },
        );
        return;
      }

      case "Profiler.start":
        this.#profilerTracking = true;
        this.#sendToBackend(
          "ScriptProfiler.startTracking",
          { includeSamples: true },
          null,
          method,
          this.#onProfilerStartReply.bind(this, id),
        );
        return;

      case "Profiler.stop":
        if (!this.#profilerTracking) {
          this.#replyErrorToClient(id, -32000, "No recording profiles found");
          return;
        }
        this.#profilerTracking = false;
        this.#profilerStopClientIds.push(id);
        this.#sendToBackend(
          "ScriptProfiler.stopTracking",
          undefined,
          null,
          method,
          this.#onProfilerStopReply.bind(this, id),
        );
        return;

      case "Console.enable":
      case "Console.disable":
      case "Console.clearMessages":
      case "Inspector.enable":
        this.#sendToBackend(method, undefined, id, method);
        return;

      // Accepted but inert: CDP features JSC's inspector does not implement and
      // that do not affect core debugging.
      case "Debugger.setSkipAllPauses":
      case "Debugger.setBlackboxPatterns":
      case "Debugger.setBlackboxExecutionContexts":
      case "Debugger.setInstrumentationBreakpoint":
      case "Debugger.removeInstrumentationBreakpoint":
      case "Runtime.addBinding":
      case "Runtime.removeBinding":
      case "Runtime.setMaxCallStackSizeToCapture":
      case "Runtime.discardConsoleEntries":
      case "Runtime.setCustomObjectFormatterEnabled":
      case "Runtime.setAsyncCallStackDepth":
      case "Profiler.setSamplingInterval":
      case "HeapProfiler.enable":
      case "HeapProfiler.disable":
      case "Log.enable":
      case "Log.disable":
      case "Log.clear":
      case "Page.enable":
      case "Target.setDiscoverTargets":
      case "Target.setRemoteLocations":
        this.#replyToClient(id, {});
        return;

      case "NodeRuntime.notifyWhenWaitingForDisconnect":
        this.#notifyWhenWaitingForDisconnect = !!params.enabled;
        this.#setIsWaitedFor?.(this.#notifyWhenWaitingForDisconnect);
        this.#replyToClient(id, {});
        return;

      case "NodeRuntime.enable":
        this.#nodeRuntimeEnabled = true;
        if (this.#isWaitingForDebugger()) {
          this.#emitToClient("NodeRuntime.waitingForDebugger", {});
        }
        this.#replyToClient(id, {});
        return;

      case "NodeRuntime.disable":
        this.#nodeRuntimeEnabled = false;
        this.#replyToClient(id, {});
        return;
    }
    this.#replyErrorToClient(id, -32601, `'${method}' wasn't found`);
  }

  #translateResult(method: string, result: AnyObject): AnyObject {
    switch (method) {
      case "Debugger.enable":
        return { debuggerId: "(bun)", ...result };

      case "Runtime.evaluate":
      case "Runtime.callFunctionOn":
      case "Debugger.evaluateOnCallFrame": {
        const remote = toCdpRemoteObject(result.result) ?? { type: "undefined" };
        const out: AnyObject = { result: remote };
        if (result.wasThrown) {
          out.exceptionDetails = {
            exceptionId: this.#nextExceptionId++,
            // V8's text for a thrown evaluation is the fixed string
            // "Uncaught"; the message lives in the exception's description.
            text: "Uncaught",
            lineNumber: 0,
            columnNumber: 0,
            exception: remote,
          };
        }
        return out;
      }

      case "Runtime.getProperties": {
        const out: AnyObject = { result: (result.properties ?? []).map(toCdpPropertyDescriptor) };
        const { internalProperties } = result;
        if (internalProperties) out.internalProperties = internalProperties.map(toCdpPropertyDescriptor);
        return out;
      }

      case "Debugger.setBreakpoint":
        return { ...result, actualLocation: this.#toOriginalPauseLocation(result.actualLocation) };

      case "Debugger.setBreakpointByUrl":
        return { ...result, locations: this.#toOriginalLocations(result.locations) };

      case "Debugger.getPossibleBreakpoints":
        return { locations: this.#toOriginalLocations(result.locations) };

      default:
        return result;
    }
  }

  #translateBackendEvent(method: string, params: AnyObject): void {
    switch (method) {
      case "Debugger.scriptParsed": {
        // All sessions hear of the scripts again when another one enables the debugger.
        if (this.#reportedScriptIds.$has(params.scriptId)) return;
        if (this.#debuggerEnabled) this.#reportedScriptIds.$add(params.scriptId);
        const url = params.sourceURL || params.url || "";
        const cdpUrl = toCdpUrl(url);
        const decoded = decodeSourceMapURL(params.sourceMapURL);
        const contents = decoded?.sourcesContent;
        const source: string | undefined = typeof contents?.[0] === "string" ? contents[0] : params.originalSource;
        let endLine = params.endLine ?? 0;
        let endColumn = params.endColumn ?? 0;
        let sourceMapURL = params.sourceMapURL;
        if (source !== undefined) {
          const lastNewline = source.lastIndexOf("\n");
          endLine = 0;
          for (let at = source.indexOf("\n"); at >= 0; at = source.indexOf("\n", at + 1)) endLine++;
          endColumn = source.length - lastNewline - 1;
          sourceMapURL = ownSourceMappingURL(source);
        }
        this.#scripts.$set(params.scriptId, {
          url,
          cdpUrl,
          endLine: params.endLine ?? 0,
          endColumn: params.endColumn ?? 0,
          originalEnd: { lineNumber: endLine, columnNumber: endColumn },
          isModule: params.scriptType === "module",
          source,
          mappings: source === undefined ? undefined : (params.mappings ?? decoded!.mappings),
          map: undefined,
        });
        if (url) this.#scriptIdsByUrl.set(url, params.scriptId);
        if (cdpUrl) this.#scriptIdsByUrl.set(cdpUrl, params.scriptId);
        if (this.#debuggerEnabled) {
          const { scriptType } = params;
          this.#emitToClient("Debugger.scriptParsed", {
            scriptId: params.scriptId,
            url: cdpUrl,
            startLine: params.startLine ?? 0,
            startColumn: params.startColumn ?? 0,
            endLine,
            endColumn,
            executionContextId: params.executionContextId ?? EXECUTION_CONTEXT_ID,
            hash: "",
            // Bun names what it transpiled. As in Node.js, that is said only of TypeScript.
            hasSourceURL: source === undefined ? !!params.sourceURL : TYPESCRIPT_URL.test(cdpUrl),
            isModule: scriptType === "module",
            sourceMapURL,
            embedderName: cdpUrl,
            scriptLanguage: scriptType === "webassembly" ? "WebAssembly" : "JavaScript",
          });
        }
        this.#retranslatePreParseBreakpoints(url, cdpUrl, params.scriptId);
        return;
      }

      case "Debugger.paused": {
        const location = params.callFrames?.[0]?.location;
        const target = this.#disconnectNotify;
        let pause = target.pausesAroundStart?.get(params.pauseNumber);
        if (
          !(pause || target.injectedBreakPending || target.injectedBreakIsStale) ||
          !this.#debuggerEnabled ||
          !location
        ) {
          this.#onPaused(params);
          return;
        }
        if (pause === undefined) {
          pause = { verdict: undefined, waiting: [] };
          (target.pausesAroundStart ??= new SafeMap())!.set(params.pauseNumber, pause);
        }
        const follow = () => {
          const { breakOnStart, unseen } = pause.verdict!;
          this.#breakOnStartPending ||= breakOnStart;
          if (unseen) this.#suppressNextResumed = true;
          else this.#onPaused(params);
        };
        if (pause.verdict !== undefined) {
          follow();
          return;
        }
        pause.waiting.push(follow);
        const method = "Debugger.getScriptSource";
        this.#sendToBackend(method, { scriptId: location.scriptId }, null, method, result => {
          // The session that is answered first decides for all.
          if (pause.verdict !== undefined) return;
          const { verdict, command } = this.#judgePauseAroundStart(params.reason, location, result.scriptSource ?? "");
          pause.verdict = verdict;
          for (const follow of pause.waiting) follow();
          pause.waiting.length = 0;
          if (command) this.#sendToBackend(command);
        });
        return;
      }

      case "Bun.agentEvent":
        if (params.client === this.#agentClient) this.#emitToClient(params.event.method, params.event.params);
        return;

      case "Bun.contextCreated":
        if (!this.#contextsEnabled || this.#vmContexts.$has(params.id)) return;
        this.#vmContexts.$add(params.id);
        this.#emitContextCreated(params.id, params.name, params.origin);
        return;

      case "Bun.contextDestroyed":
        if (!this.#vmContexts.$delete(params.id)) return;
        this.#emitToClient("Runtime.executionContextDestroyed", { executionContextId: params.id });
        return;

      case "Debugger.resumed":
        if (this.#suppressNextResumed) {
          this.#suppressNextResumed = false;
          return;
        }
        if (this.#debuggerEnabled) this.#emitToClient("Debugger.resumed", {});
        return;

      case "Debugger.breakpointResolved":
        if (
          !this.#debuggerEnabled ||
          this.#sentinelIds.$has(params.breakpointId) ||
          this.#isStaleResetBreakpoint(params.breakpointId)
        ) {
          return;
        }
        this.#emitToClient("Debugger.breakpointResolved", {
          breakpointId: this.#toClientBreakpointId(params.breakpointId),
          location: this.#toOriginalPauseLocation(params.location),
        });
        return;

      case "Debugger.globalObjectCleared":
        if (this.#runtimeEnabled) this.#emitToClient("Runtime.executionContextsCleared", {});
        return;

      case "Console.messageAdded":
        // In-process Sessions get consoleAPICalled from node:inspector's own console hook and
        // never enable Runtime through this adapter, so this also keeps a remote client's
        // Console.enable from duplicating their events.
        this.#lastConsoleMessage = params.message || {};
        for (let i = params.message?.repeatCount || 1; this.#runtimeEnabled && i > 0; i--) {
          this.#translateConsoleMessage(this.#lastConsoleMessage!);
        }
        return;

      // JSC counts a message that is the same as the one before. V8 sends it again.
      case "Console.messageRepeatCountUpdated":
        if (this.#runtimeEnabled && this.#lastConsoleMessage) {
          this.#translateConsoleMessage({ ...this.#lastConsoleMessage, timestamp: params.timestamp });
        }
        return;

      case "ScriptProfiler.trackingStart":
        this.#profilerStartTime = params.timestamp ?? 0;
        // Tracking that no client requested was started programmatically by
        // console.profile(); V8 announces it. JSC does not report the call
        // site, so the location is empty.
        if (!this.#profilerTracking) {
          this.#consoleProfileActive = true;
          this.#emitToClient("Profiler.consoleProfileStarted", {
            id: String(++this.#consoleProfileSeq),
            location: { scriptId: "0", lineNumber: 0, columnNumber: 0 },
          });
        }
        return;

      case "ScriptProfiler.trackingComplete": {
        const clientId = this.#profilerStopClientIds.shift();
        if (clientId === undefined) {
          this.#profilerTracking = false;
          if (this.#consoleProfileActive) {
            this.#consoleProfileActive = false;
            this.#emitToClient("Profiler.consoleProfileFinished", {
              id: String(this.#consoleProfileSeq),
              location: { scriptId: "0", lineNumber: 0, columnNumber: 0 },
              profile: this.#translateSamplingProfile(params),
            });
            this.#profilerStartTime = 0;
          }
          return;
        }
        this.#replyToClient(clientId, { profile: this.#translateSamplingProfile(params) });
        this.#profilerStartTime = 0;
        return;
      }

      case "Bun.waitingForDisconnect":
        // Inspected thread reached exit. Mirrors Node's notifyWaitingForDisconnect: opted-in sessions
        // get waitingForDisconnect; others see contextDestroyed only once the last retaining session
        // leaves. https://github.com/nodejs/node/blob/main/src/inspector_agent.cc
        this.#startHandshakeOnce();
        if (this.#retainingContext) {
          this.#emitToClient("NodeRuntime.waitingForDisconnect", {});
        } else if (this.#disconnectNotify.retaining === 0) {
          this.#emitContextDestroyed();
        }
        return;

      case "Bun.waitingForDebugger":
        if (this.#nodeRuntimeEnabled) {
          this.#emitToClient("NodeRuntime.waitingForDebugger", {});
        }
        return;

      default:
        // JSC- and Bun-specific events have no CDP equivalent.
        return;
    }
  }

  #judgePauseAroundStart(reason: string, location: AnyObject, generatedSource: string) {
    const target = this.#disconnectNotify;
    if (!this.#isInjectedBreak(location, generatedSource)) {
      const breakOnStart = !!target.injectedBreakPending && reason === "other";
      if (breakOnStart) {
        USE_STRICT.lastIndex = offsetOf(generatedSource, location);
        if (USE_STRICT.test(generatedSource)) {
          return { verdict: { breakOnStart: false, unseen: true }, command: "Debugger.stepOver" };
        }
        target.injectedBreakPending = false;
        target.injectedBreakIsStale = true;
      }
      return { verdict: { breakOnStart, unseen: false }, command: undefined };
    }
    // Node.js does not stop at the start of a module that was given on the command line.
    const script = this.#scripts.$get(location.scriptId);
    const breakOnStart =
      !!target.injectedBreakPending &&
      !(script && PSEUDO_SCRIPT_NAMES.$has(script.cdpUrl) && hasModuleSyntax(script.source ?? ""));
    target.injectedBreakPending = target.injectedBreakIsStale = false;
    let steps = breakOnStart;
    for (const adapter of target.adapters!) steps ||= adapter.#steppingToNextPause || adapter.#pauseRequested;
    return { verdict: { breakOnStart, unseen: true }, command: steps ? "Debugger.stepOver" : "Debugger.resume" };
  }

  #isInjectedBreak(location: AnyObject, generatedSource: string): boolean {
    if (!isDebuggerStatementAt(generatedSource, location)) return false;
    const source = this.#scripts.$get(location.scriptId)?.source;
    if (source === undefined) return false;
    const mapped = this.#sourceMapFor(location.scriptId)?.byGeneratedLine[location.lineNumber];
    return !mapped || !isDebuggerStatementAt(source, this.#toOriginalLocation(location)!);
  }

  #isImportDeclarationAt(location: AnyObject | undefined): boolean {
    const script = this.#scripts.$get(location?.scriptId);
    if (!script?.isModule || script.source === undefined) return false;
    IMPORT_DECLARATION.lastIndex = offsetOf(script.source, this.#toOriginalLocation(location)!);
    return IMPORT_DECLARATION.test(script.source);
  }

  #onPaused(params: AnyObject): void {
    const pauseRequested = this.#pauseRequested;
    this.#pauseRequested = false;
    const hitBreakpointId = params.reason === "Breakpoint" ? params.data?.breakpointId : undefined;
    const sentinelHit = typeof hitBreakpointId === "string" && this.#sentinelIds.$has(hitBreakpointId);
    let hitBreakpoints: string[] = [];
    if (typeof hitBreakpointId === "string") {
      let resumeUnseen: boolean;
      if (sentinelHit) {
        // JSC reports one breakpoint per pause, so whatever else was due at this statement
        // is hidden behind the sentinel: a client breakpoint bound here, a requested pause
        // or the end of a step. Report that instead of resuming through it.
        hitBreakpoints = this.#preParseBreakpointsBoundAt(params.callFrames?.[0]?.location);
        resumeUnseen =
          !this.#debuggerEnabled ||
          (hitBreakpoints.length === 0 && !this.#breakOnStartPending && !pauseRequested && !this.#steppingToNextPause);
      } else {
        hitBreakpoints = [this.#toClientBreakpointId(hitBreakpointId)];
        resumeUnseen = this.#isStaleResetBreakpoint(hitBreakpointId);
      }
      if (resumeUnseen) {
        this.#suppressNextResumed = true;
        this.#sendToBackend("Debugger.resume");
        return;
      }
    }
    if (!this.#debuggerEnabled) return;
    if (params.reason === "other" && this.#isImportDeclarationAt(params.callFrames?.[0]?.location)) {
      // V8 has no code for it to stop at.
      this.#pauseRequested = pauseRequested;
      this.#suppressNextResumed = true;
      if (this.#disconnectNotify.lastPauseLeftUnseen === params.pauseNumber) return;
      this.#disconnectNotify.lastPauseLeftUnseen = params.pauseNumber;
      this.#sendToBackend("Debugger.stepOver");
      return;
    }
    this.#moduleCallFrameIds.$clear();
    for (const frame of params.callFrames ?? []) {
      if (this.#scripts.$get(frame.location?.scriptId)?.isModule) this.#moduleCallFrameIds.$add(frame.callFrameId);
    }
    const callFrames = (params.callFrames ?? []).map((frame: AnyObject) => ({
      callFrameId: frame.callFrameId,
      functionName: frame.functionName ?? "",
      location: this.#toOriginalPauseLocation(frame.location),
      url: this.#scripts.$get(frame.location?.scriptId)?.cdpUrl ?? "",
      scopeChain: ((frame.scopeChain ?? []) as AnyObject[]).map((scope, index, chain) => ({
        type:
          this.#moduleCallFrameIds.$has(frame.callFrameId) && chain[index + 1]?.type === "globalLexicalEnvironment"
            ? "module"
            : (SCOPE_TYPE_MAP[scope.type] ?? "closure"),
        object: scope.object,
        name: scope.name,
      })),
      this: frame.this,
      canBeRestarted: false,
    }));
    const { data, asyncStackTrace } = params;
    const stepped = this.#steppingToNextPause;
    this.#steppingToNextPause = false;
    const cdpParams: AnyObject = {
      callFrames,
      reason: stepped ? "step" : "other",
      data: sentinelHit ? undefined : data,
    };
    switch (params.reason) {
      case "exception":
        cdpParams.reason = "exception";
        break;
      case "assert":
        cdpParams.reason = "assert";
        break;
      case "Breakpoint":
        // A breakpoint reached mid-step is a breakpoint hit to V8, not a
        // completed step. (A bare sentinel pause is the step's own end.)
        if (hitBreakpoints.length !== 0) {
          cdpParams.reason = "other";
          cdpParams.hitBreakpoints = hitBreakpoints;
        } else if (!sentinelHit) {
          cdpParams.reason = "other";
        }
        break;
    }
    // "Break on start" wins over a breakpoint at the same statement (as in V8) but not over
    // an exception, which means user code already ran.
    const breakOnStart = this.#breakOnStartPending;
    this.#breakOnStartPending = false;
    if (breakOnStart && cdpParams.reason !== "exception" && cdpParams.reason !== "assert") {
      cdpParams.reason = "Break on start";
    }
    if (asyncStackTrace) cdpParams.asyncStackTrace = this.#translateStackTrace(asyncStackTrace);
    this.#emitToClient("Debugger.paused", cdpParams);
  }

  #translateSamplingProfile(params: AnyObject): AnyObject {
    const stackTraces: AnyObject[] = params.samples?.stackTraces ?? [];
    const root: AnyObject = {
      id: 1,
      callFrame: { functionName: "(root)", scriptId: "0", url: "", lineNumber: -1, columnNumber: -1 },
      hitCount: 0,
      children: [],
    };
    const nodes: AnyObject[] = [root];
    const interned = new Map<string, AnyObject>();
    const samples: number[] = [];
    const timeDeltas: number[] = [];
    const startTime = this.#profilerStartTime || (stackTraces.length ? (stackTraces[0].timestamp ?? 0) : 0);
    let previous = startTime;
    for (const trace of stackTraces) {
      let parent = root;
      const frames: AnyObject[] = trace.stackFrames ?? [];
      for (let i = frames.length - 1; i >= 0; i--) {
        const frame = frames[i];
        const key = `${parent.id}\u0000${frame.sourceID}\u0000${frame.name}\u0000${frame.line}\u0000${frame.column}`;
        let node = interned.$get(key);
        if (!node) {
          const location = this.#toOriginalLocation({
            scriptId: frame.sourceID,
            lineNumber: Math.max((frame.line ?? 1) - 1, 0),
            columnNumber: Math.max((frame.column ?? 1) - 1, 0),
          }) as AnyObject;
          node = {
            id: nodes.length + 1,
            callFrame: {
              functionName: frame.name ?? "",
              scriptId: String(frame.sourceID ?? "0"),
              url: toCdpUrl(frame.url ?? ""),
              lineNumber: location.lineNumber,
              columnNumber: location.columnNumber,
            },
            hitCount: 0,
            children: [],
          };
          nodes.push(node);
          parent.children.push(node.id);
          interned.$set(key, node);
        }
        parent = node;
      }
      parent.hitCount++;
      samples.push(parent.id);
      const timestamp = Math.max(previous, typeof trace.timestamp === "number" ? trace.timestamp : previous);
      timeDeltas.push(Math.round((timestamp - previous) * 1e6));
      previous = timestamp;
    }
    const endTime = Math.max(params.timestamp ?? 0, previous);
    return {
      nodes,
      startTime: Math.round(startTime * 1e6),
      endTime: Math.round(endTime * 1e6),
      samples,
      timeDeltas,
    };
  }

  #translateStackTrace(stackTrace: AnyObject | undefined): AnyObject | undefined {
    if (!stackTrace) return undefined;
    const frames: AnyObject[] = stackTrace.callFrames ?? [];
    const boundary = stackTrace.topCallFrameIsBoundary && frames.length ? frames[0] : undefined;
    const description = boundary ? ASYNC_BOUNDARY_DESCRIPTIONS[boundary.functionName ?? ""] : undefined;
    const translated: AnyObject = {
      callFrames: (boundary ? frames.slice(1) : frames).map((frame: AnyObject) => {
        const scriptId = frame.scriptId ?? this.#scriptIdsByUrl.get(frame.url ?? "") ?? "";
        const location = this.#toOriginalLocation({
          scriptId,
          lineNumber: Math.max((frame.lineNumber ?? 1) - 1, 0),
          columnNumber: Math.max((frame.columnNumber ?? 1) - 1, 0),
        }) as AnyObject;
        return {
          functionName: frame.functionName ?? "",
          scriptId,
          url: toCdpUrl(frame.url ?? ""),
          lineNumber: location.lineNumber,
          columnNumber: location.columnNumber,
        };
      }),
    };
    // CDP's description names the scheduler; a boundary outside the pretty-name
    // table still had its identity in the dropped frame, so fall back to it.
    if (boundary) translated.description = description ?? boundary.functionName ?? "";
    const { parentStackTrace } = stackTrace;
    if (parentStackTrace) {
      translated.parent = this.#translateStackTrace(parentStackTrace);
    }
    return translated;
  }

  #translateConsoleMessage(message: AnyObject): void {
    const level = message.level ?? "log";
    const args = message.parameters?.length ? message.parameters : [{ type: "string", value: message.text ?? "" }];

    if (message.source !== "console-api" && level === "error") {
      const reported = this.#toOriginalLocation({
        scriptId: this.#scriptIdsByUrl.get(message.url ?? ""),
        lineNumber: Math.max((message.line ?? 1) - 1, 0),
        columnNumber: Math.max((message.column ?? 1) - 1, 0),
      }) as AnyObject;
      this.#emitToClient("Runtime.exceptionThrown", {
        timestamp: message.timestamp === undefined ? Date.now() : message.timestamp * 1000,
        exceptionDetails: {
          exceptionId: this.#nextExceptionId++,
          text: message.text ?? "Uncaught",
          lineNumber: reported.lineNumber,
          columnNumber: reported.columnNumber,
          url: toCdpUrl(message.url ?? ""),
          stackTrace: this.#translateStackTrace(message.stackTrace),
        },
      });
      return;
    }

    const type =
      message.type && CONSOLE_TYPE_MAP[message.type]
        ? CONSOLE_TYPE_MAP[message.type]
        : (CONSOLE_LEVEL_MAP[level] ?? "log");
    this.#emitToClient("Runtime.consoleAPICalled", {
      type,
      args,
      executionContextId: EXECUTION_CONTEXT_ID,
      timestamp: message.timestamp === undefined ? Date.now() : message.timestamp * 1000,
      stackTrace: this.#translateStackTrace(message.stackTrace),
    });
  }
}

export type { InspectorCDPAdapter };

export default {
  InspectorCDPAdapter,
  connectToThread,
  putNetworkResource: threads.networkResource,
};

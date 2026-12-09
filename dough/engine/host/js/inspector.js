"use strict";
// The side of the inspector that is in the thread of the program
const { send, take } = require("internal/messages");
const { KINDS } = require("internal/inspector/thread");
const objects = require("internal/inspector/objects");
const { Refusal, describe, evaluated, find, outcome, stringify } = objects;
const { parse } = JSON;
const { apply } = Reflect;
const then = Promise.prototype.then;
const TYPES = { __proto__: null, String: "string", Boolean: "boolean", Integer: "number", Object: "object" };
const MOST_KEPT = 100;

/** Whether each keeps the program alive */
const connections = new Map();
const enabled = new Set();
const backlog = [];
const server = { url: "", error: undefined, hasAnswered: false };
let line, debug, domains;
let isReady = false;
let isWaiting = false;
let forgotten = 0;

function emit(method, params = undefined) {
  const text = stringify({ method, params });
  for (const id of connections.keys()) send(line, KINDS.MESSAGES, [id, text]);
}

binding.isInspected = domain => connections.size > 0 && enabled.has(domain);
binding.tellInspector = emit;

// -- Console --

const LEVELS = { __proto__: null, error: "error", assert: "error", warn: "warning", info: "info", debug: "debug" };
const KINDS_OF_MESSAGE = { __proto__: null, group: "startGroup", groupCollapsed: "startGroupCollapsed", groupEnd: "endGroup" };
for (const name of "dir dirxml table trace clear assert".split(" ")) KINDS_OF_MESSAGE[name] = name;

function textOfFirst(values) {
  try {
    return values.length === 0 ? "" : String(values[0]);
  } catch {
    return "";
  }
}

function tell({ values, stackTrace, ...message }) {
  const parameters = values?.length ? values.map(v => describe(v, "console", { generatePreview: true })) : undefined;
  emit("Console.messageAdded", { message: { ...message, parameters, stackTrace } });
}

function note(name, values) {
  const callFrames = debug.natives.stack().map(([functionName, url, [id, lineNumber, columnNumber]]) => {
    return { functionName, url, scriptId: `${id}`, lineNumber: lineNumber + 1, columnNumber: columnNumber + 1 };
  });
  const top = values.length > 0 ? callFrames[0] : undefined;
  const message = {
    source: "console-api",
    level: LEVELS[name] ?? "log",
    text: textOfFirst(values),
    type: KINDS_OF_MESSAGE[name] ?? "log",
    line: top?.lineNumber ?? 0,
    column: top?.columnNumber ?? 0,
    url: top?.url ?? "",
    repeatCount: 1,
    timestamp: Date.now() / 1000,
    values,
    stackTrace: top && { callFrames },
  };
  if (backlog.push(message) > MOST_KEPT) forgotten += backlog.splice(0, 10).length;
  if (enabled.has("Console")) tell(message);
}

function overhear() {
  for (const name of new Set(["log", ...Object.keys(LEVELS), ...Object.keys(KINDS_OF_MESSAGE)])) {
    const original = console[name];
    console[name] = {
      [name](...values) {
        const isHeard = objects.muted === 0 && !(name === "assert" && values[0]);
        if (isHeard) note(name, name === "assert" ? values.slice(1) : values);
        return apply(original, this, values);
      },
    }[name];
  }
}

const ofConsole = {
  enable() {
    if (enabled.has("Console")) return;
    enabled.add("Console");
    const text = `${forgotten} console messages are not shown.`;
    if (forgotten > 0) tell({ source: "other", level: "warning", text, type: "log", line: 0, column: 0, url: "", repeatCount: 1, timestamp: Date.now() / 1000 });
    backlog.forEach(tell);
  },
  clearMessages() {
    backlog.length = forgotten = 0;
    objects.releaseGroup("console");
    emit("Console.messagesCleared", { reason: "frontend" });
  },
  getLoggingChannels: () => ({ channels: [] }),
};

// -- Runtime --

const argumentOf = given => ("objectId" in given ? find(given.objectId, "Could not find object with given id").value : given.value);

function awaited(promise, options) {
  return new Promise(resolve => apply(then, promise, [v => resolve(() => outcome(v, false, options)), e => resolve(() => outcome(e, true, options))]));
}

const ofRuntime = {
  __proto__: null,
  "evaluate expression:String"(options) {
    if (options.contextId) throw new Refusal("executionContextId is not supported for JSContexts as there is only one execution context");
    return evaluated(() => debug.natives.evaluate(options.expression), options);
  },
  "awaitPromise promiseObjectId:String"(options) {
    const { value, group } = find(options.promiseObjectId, "Could not find object with given id");
    if (binding.kindOf(value) !== "Promise") throw new Refusal("Object with given id is not a Promise");
    return awaited(value, { ...options, objectGroup: group });
  },
  "callFunctionOn objectId:String functionDeclaration:String"(given) {
    const { value, group } = find(given.objectId, "Could not find object with given id");
    const options = { ...given, objectGroup: group }, values = (given.arguments ?? []).map(argumentOf);
    const f = debug.natives.evaluate(`(${given.functionDeclaration})`);
    if (typeof f !== "function") throw new Refusal("Given expression does not evaluate to a function");
    let result;
    const made = evaluated(() => (result = apply(f, value, values)), options);
    return given.awaitPromise && binding.kindOf(result) === "Promise" ? awaited(result, options) : made;
  },
  "getPreview objectId:String": ({ objectId }) => ({ preview: objects.preview(find(objectId).value) }),
  "getProperties objectId:String": options => objects.propertiesOf(options.objectId, options.ownProperties ? 0 : 2, options),
  "getDisplayableProperties objectId:String": options => objects.propertiesOf(options.objectId, 1, options),
  "getCollectionEntries objectId:String": objects.collectionEntries,
  "saveResult value:Object": ({ value }) => ({ savedResultIndex: objects.save(argumentOf(value)) }),
  "releaseObject objectId:String": ({ objectId }) => objects.release(objectId),
  "releaseObjectGroup objectGroup:String": ({ objectGroup }) => objects.releaseGroup(objectGroup),
  "parse source:String"({ source }) {
    const tree = binding.parseTree(source);
    if (!Array.isArray(tree)) return { result: "none" };
    const [message, startOffset, isAtEnd] = tree, isOpen = /^Unterminated|^Multiline|EOF/.test(message);
    const endOffset = isOpen || isAtEnd ? source.length : startOffset + /^(\w+|.)?/su.exec(source.slice(startOffset))[0].length;
    return { result: isOpen ? "unterminated-literal" : isAtEnd ? "recoverable" : "irrecoverable", message, range: { startOffset, endOffset } };
  },
};
for (const name of "setSavedResultAlias enableTypeProfiler disableTypeProfiler enableControlFlowProfiler disableControlFlowProfiler".split(" ")) {
  ofRuntime[name] = () => {};
}

// -- what Bun has added --

const OUTCOMES = ["pass", "fail", "timeout", "skip", "todo", "skipped_because_label"];
const OF_TESTS = {
  __proto__: null,
  found(id, name, kind, parent, url, line) {
    if (url === undefined) [url, line] = debug.natives.placeOfCaller();
    return { id, url, line, name, type: kind === 0 ? "test" : "describe", parentId: parent > 0 ? parent : undefined };
  },
  start: id => ({ id }),
  end: (id, outcome, elapsed) => ({ id, status: OUTCOMES[outcome], elapsed }),
};

exports.tellOfTest = (name, values) => emit("TestReporter." + name, OF_TESTS[name](...values));

function reportError([name, message, frames, sourceLines]) {
  const [urls, lineColumns] = [frames.map(([url]) => url), frames.flatMap(([, line, column]) => [line, column])];
  if (enabled.has("LifecycleReporter")) emit("LifecycleReporter.error", { message, name, urls, lineColumns, sourceLines });
}

const METHODS = ["CONNECT", "DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT", "TRACE"];
/** By servers, or by what serves their pages: the number, and the routes */
const servers = new WeakMap();
let lastServer = 0;

function routesIn(given) {
  const [calls, fixed] = [[], []];
  function add(path, v) {
    if (typeof v === "function") calls.push({ routeId: calls.length, path, type: "api", scriptLine: -1 });
    else if (v instanceof Response) fixed.push({ path, type: "static", scriptLine: -1 });
    else if (typeof v?.index === "string") fixed.push({ path, type: "html", scriptLine: -1, filePath: v.index });
    else if (v) fixed.push({ path, type: "default", scriptLine: -1 });
  }
  for (const [path, v] of Object.entries(given)) {
    const methods = typeof v === "object" && v !== null ? METHODS.filter(name => Object.hasOwn(v, name)) : [];
    if (methods.length === 0) add(path, v);
    for (const name of methods) add(path, v[name]);
    if (methods.includes("GET") && !methods.includes("HEAD") && typeof v.GET === "function") add(path, v.GET);
  }
  return calls.concat(fixed.map((route, i) => ({ routeId: Math.max(calls.length, 1) + i, ...route })));
}

function numbered(holder) {
  if (enabled.has("HTTPServer")) servers.getOrInsertComputed(holder, () => ({ serverId: ++lastServer, routes: [] }));
  return servers.get(holder);
}
exports.numberOfPages = site => (site && numbered(site)?.serverId) ?? 0;

function oversee(what, http, options, pages) {
  if (what === "listen" && servers.has(pages)) servers.set(http, servers.get(pages));
  const known = what === "listen" ? numbered(http) : servers.get(http);
  if (what === "close") servers.delete(http);
  if (known === undefined || !enabled.has("HTTPServer")) return;
  const { serverId } = known;
  if (what === "close") return emit("HTTPServer.close", { serverId, timestamp: Date.now() });
  if (what === "listen") emit("HTTPServer.listen", { serverId, url: http.url.href, startTime: Date.now() });
  const given = options.routes ?? options.static;
  if (given) known.routes = routesIn(given);
  emit("HTTPServer.serverRoutesUpdated", { serverId, hotReloadId: binding.countOfHotRuns(), routes: known.routes });
}

// -- the others --

const seconds = () => performance.now() / 1000;
function snapshot() {
  binding.keptSnapshot = require("internal/snapshots").generateHeapSnapshot();
  return { timestamp: seconds(), snapshotData: stringify(binding.keptSnapshot) };
}
const others = {
  Inspector: { initialized: () => void (isWaiting = false) },
  Heap: {
    snapshot,
    startTracking: () => emit("Heap.trackingStart", snapshot()),
    stopTracking: () => emit("Heap.trackingComplete", snapshot()),
    disable() {
      enabled.delete("Heap");
      binding.keptSnapshot = undefined;
    },
    gc() {
      const startTime = seconds();
      binding.gc();
      if (enabled.has("Heap")) emit("Heap.garbageCollected", { collection: { type: "full", startTime, endTime: seconds() } });
    },
  },
  ScriptProfiler: {
    startTracking: () => emit("ScriptProfiler.trackingStart", { timestamp: seconds() }),
    stopTracking: () => emit("ScriptProfiler.trackingComplete", { timestamp: seconds() }),
  },
  LifecycleReporter: {
    preventExit() {},
    stopPreventingExit() {},
    getModuleGraph() {
      const [imported, cjs] = binding.namesOfModules();
      const argv = Array.isArray(process.argv) ? Array.from(process.argv, each => `${each}`) : [];
      const esm = [...new Set(imported).add("bun:main").add(Bun.main)].filter(name => name !== "bun");
      return { esm: esm.sort(), cjs, cwd: process.cwd(), main: Bun.main, argv };
    },
  },
  TestReporter: {
    enable() {
      if (!enabled.has("TestReporter")) enabled.add("TestReporter"), binding.translated()?.reportTestsFound();
    },
  },
  HTTPServer: {
    enable() {
      enabled.add("HTTPServer");
      binding.net().overseeServers(oversee);
    },
  },
  BunFrontendDevServer: {},
};

/** The name of a command is followed by the parameters that it needs. */
function domain(name, commands) {
  const all = new Map([
    ["enable", { run: () => void enabled.add(name), needs: [] }],
    ["disable", { run: () => void enabled.delete(name), needs: [] }],
  ]);
  if (name === "ScriptProfiler") all.clear();
  for (const [key, run] of Object.entries(commands)) all.set(key.split(" ")[0], { run, needs: key.split(" ").slice(1).map(each => each.split(":")) });
  return [name, all];
}

function carryOut({ method, params }) {
  if (typeof method !== "string") throw new Refusal("'method' property wasn't found", -32600);
  const [name, rest] = method.split(/\.(.*)/s);
  if (rest === undefined) throw new Refusal("The 'method' property was formatted incorrectly. It should be 'Domain.method'", -32600);
  if (!domains.has(name)) throw new Refusal(`'${name}' domain was not found`, -32601);
  const command = domains.get(name).get(rest);
  if (command === undefined) throw new Refusal(`'${method}' was not found`, -32601);
  const missing = command.needs.filter(([key, type]) => typeof params?.[key] !== TYPES[type] || params[key] === null);
  const complaints = missing.map(([key, type]) =>
    params?.[key] === undefined ? `Parameter '${key}' with type '${type}' was not found.` : `Parameter '${key}' has wrong type. It must be '${type}'.`,
  );
  if (missing.length > 0) throw new Refusal(`Some arguments of method '${method}' can't be processed`, -32602, complaints);
  return command.run({ __proto__: null, ...params });
}

function read(text) {
  let message;
  try {
    message = parse(text);
  } catch {
    throw new Refusal("Message must be in JSON format", -32700);
  }
  if (Object(message) !== message || Array.isArray(message)) throw new Refusal("Message must be a JSONified object", -32600);
  if (!("id" in message)) throw new Refusal("'id' property was not found", -32600);
  if (typeof message.id !== "number") throw new Refusal("The type of 'id' property must be integer", -32600);
  return message;
}

function obey(from, text) {
  let id = null;
  const answer = made => connections.has(from) && send(line, KINDS.MESSAGES, [from, stringify({ ...made, id })]);
  function attempt(todo) {
    try {
      const result = todo() ?? {};
      if (binding.kindOf(result) === "Promise") apply(then, result, [attempt]);
      else answer({ result });
    } catch (e) {
      const { code, message, more } = e instanceof Refusal ? e : new Refusal("Internal error");
      answer({ error: { code, message, data: [...more, message].map(each => ({ code, message: each })) } });
    }
  }
  attempt(() => {
    const message = read(text);
    id = message.id;
    return carryOut(message);
  });
  debug.afterAnswer();
}

function receive({ kind, data }) {
  if (kind === KINDS.MESSAGES) return data[1].forEach(text => obey(data[0], text));
  if (kind === KINDS.STARTED) return Object.assign(server, { url: data[0], error: data[1], hasAnswered: true });
  if (kind === KINDS.READY) return (isReady = true);
  if (kind === KINDS.CONNECT) connections.set(...data);
  else if (kind !== KINDS.DISCONNECT) return;
  else connections.delete(data[0]);
  binding.referenceLine(line, [...connections.values()].includes(true));
  if (connections.size > 0) return;
  enabled.clear();
  binding.keptSnapshot = undefined;
  debug.disable();
}

/** Nothing else happens meanwhile. */
function awaitOrders(isOver) {
  while (!isOver()) receive(take(line, true) ?? binding.exit(1));
}

function start(orders) {
  debug = require("internal/inspector/debugger")(emit, awaitOrders, text => note("log", [text]));
  objects.use(debug.natives);
  debug.natives.hearOfErrors(reportError);
  const all = { Console: ofConsole, Runtime: ofRuntime, Debugger: debug.commands, ...others };
  domains = new Map(Object.entries(all).map(([name, commands]) => domain(name, commands)));
  overhear();
  line = require("internal/workers").startForHost("internal/inspector/thread", orders);
  binding.referenceLine(line, false);
  binding.listen(line, () => {
    const message = take(line);
    return message !== undefined && void receive(message);
  });
}

function ask(order) {
  server.hasAnswered = false;
  send(line, KINDS.CONTROL, stringify(order));
  awaitOrders(() => server.hasAnswered);
}

/** The command line or the environment asks for it. */
exports.begin = function ({ urls, isServer, waits, stops }) {
  start({ urls, isServer, isNode: false });
  if (stops) debug.stopFirstIn(() => Bun.main);
  isWaiting = waits;
  awaitOrders(() => isReady);
  if (!binding.isWatching()) exports.awaitDebugger();
};

exports.awaitDebugger = function () {
  while (isWaiting) binding.turnFor(2);
};

exports.open = function (url) {
  if (binding.strictness() === 2) return new EvalError("Code generation from strings disallowed for this context");
  if (binding.parentLine !== undefined || server.url !== "" || (line !== undefined && !server.hasAnswered)) return null;
  if (line !== undefined) ask({ type: "open", url });
  else start({ urls: [[url, false]], isServer: false, isNode: true }), awaitOrders(() => server.hasAnswered);
  if (server.error) throw new Error("Failed to start inspector: " + server.error);
  try {
    binding.fs().writeSync(2, `Debugger listening on ${server.url}\n`);
  } catch {}
  return server.url;
};

exports.wait = function () {
  if (server.url === "" || isWaiting) return;
  isWaiting = true;
  awaitOrders(() => !isWaiting);
};

exports.control = function (message) {
  if (server.url !== "") send(line, KINDS.CONTROL, `${message}`);
  return server.url !== "";
};

exports.close = function () {
  isWaiting = false;
  if (server.url !== "") ask({ type: "close" });
};

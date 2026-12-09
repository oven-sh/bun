"use strict";
// The domain "Debugger" of the inspector
const objects = require("internal/inspector/objects");
const { Refusal, describe, evaluated } = objects;
const [NONE, INTO, OVER, OUT] = [0, 1, 2, 3];
const FAR = 2147483647;

module.exports = function (emit, awaitOrders, log) {
  const natives = binding.newDebugger(parsed, halted);
  /** By their ids */
  const breakpoints = new Map();
  let isEnabled = false;
  let isPaused = false;
  let isAsked = false;
  let owesResumed = false;
  let hasResumed = false;
  let stopsFirstIn;
  let target;

  const located = ([id, lineNumber, columnNumber]) => ({ scriptId: `${id}`, lineNumber, columnNumber });

  function directive(text, name) {
    const at = text.lastIndexOf(`//# ${name}=`);
    return at < 0 ? undefined : /^\S*/.exec(text.slice(at + name.length + 5))[0];
  }

  function announce([id, url, scriptType, [, startLine, startColumn], [, endLine, endColumn], text]) {
    const sourceURL = directive(text, "sourceURL") ?? (url.startsWith("/") ? url : undefined);
    const where = { startLine, startColumn, endLine, endColumn };
    const sourceMapURL = directive(text, "sourceMappingURL");
    emit("Debugger.scriptParsed", { scriptId: `${id}`, url, ...where, executionContextId: 1, scriptType, isContentScript: false, sourceURL, sourceMapURL });
  }

  function resolve(id, line, column = 0) {
    return natives.haltsIn(id, line, column, FAR, 0)?.[0];
  }

  function mark(id, position) {
    const isWanted = [...breakpoints.values(), target].some(b => b?.places.some(([script, at]) => script === id && at === position));
    natives.breakAt(id, position, isWanted);
  }

  function settle(b, id) {
    const found = resolve(id, b.line, b.column);
    if (found === undefined) return;
    b.places.push([id, found[0]]);
    mark(id, found[0]);
    return located(found[1]);
  }

  function lift(b) {
    for (const [id, position] of b?.places.splice(0) ?? []) mark(id, position);
  }

  function parsed(script) {
    if (script[1] === stopsFirstIn?.()) stopsFirstIn = void natives.set("atOnce", true);
    if (!isEnabled) return;
    announce(script);
    for (const [breakpointId, b] of breakpoints) {
      const location = b.matches?.(script) ? settle(b, script[0]) : undefined;
      if (location) emit("Debugger.breakpointResolved", { breakpointId, location });
    }
  }

  function act({ type, data }) {
    if (type === "log") return log(data);
    try {
      if (type === "evaluate") natives.evaluateIn(0, data);
    } catch {}
  }

  function stops(b) {
    const { condition, actions = [], autoContinue, ignoreCount = 0 } = b.options;
    try {
      if (condition && !natives.evaluateIn(0, condition)) return false;
    } catch {
      return false;
    }
    if (++b.hits <= ignoreCount) return false;
    actions.forEach(act);
    return !autoContinue;
  }

  function scope([type, object, name, place]) {
    const variables = natives.variablesOf(object) ?? (type === "globalLexicalEnvironment" ? Reflect.ownKeys(object) : undefined);
    const empty = variables?.length === 0 || undefined;
    return { object: describe(object, "backtrace"), type, name, location: place && located(place), empty };
  }

  function callFrame([functionName, place, chain, self], ordinal) {
    const callFrameId = `{"ordinal":${ordinal},"injectedScriptId":1}`;
    return { callFrameId, functionName, location: located(place), scopeChain: chain.map(scope), this: describe(self, "backtrace"), isTailDeleted: false };
  }

  function halted(reason, about, wouldStop) {
    let data;
    if (!isEnabled) return natives.set("atOnce", false);
    const frames = natives.frames();
    if (reason === "Breakpoint") {
      const isHere = b => b?.places.some(([id, at]) => id === frames[0][1][0] && at === about);
      const hit = [...breakpoints].filter(([, b]) => isHere(b) && stops(b))[0];
      if (hit === undefined && !wouldStop && !isHere(target)) return;
      if (hit === undefined) reason = isAsked ? "PauseOnNextStatement" : "other";
      else data = { breakpointId: hit[0] };
    } else if (reason === "exception") {
      data = describe(about, "backtrace");
    } else if (reason === "PauseOnNextStatement" && !isAsked) {
      reason = "DebuggerStatement";
    }
    calmDown();
    isPaused = true;
    emit("Debugger.paused", { callFrames: frames.map(callFrame), reason, data });
    awaitOrders(() => !isPaused);
    isPaused = false;
    objects.releaseGroup("backtrace");
  }

  function calmDown() {
    isAsked = owesResumed = false;
    natives.set("atOnce", false);
    natives.set("step", NONE);
    target = lift(target);
  }

  /** It has run to its end without getting there. */
  function becameIdle() {
    if (!owesResumed || isPaused) return;
    calmDown();
    emit("Debugger.resumed");
  }

  function goOn(step) {
    if (!isPaused) throw new Refusal("Must be paused");
    natives.set("step", step);
    isPaused = false;
    owesResumed = true;
    binding.nextTick(becameIdle);
  }

  function resume() {
    if (!isPaused && !isAsked) throw new Refusal("Must be paused or waiting to pause");
    calmDown();
    isPaused = false;
    hasResumed = true;
  }

  function afterAnswer() {
    if (hasResumed) emit("Debugger.resumed");
    hasResumed = false;
    if (natives.frames().length === 0) becameIdle();
  }

  function scriptIn({ scriptId }, where = "given location") {
    if (natives.textOf(+scriptId) === undefined) throw new Refusal("Missing script for scriptId in " + where);
    return +scriptId;
  }

  function disable() {
    for (const b of breakpoints.values()) lift(b);
    breakpoints.clear();
    calmDown();
    isEnabled = isPaused = false;
    for (const name of ["active", "statements"]) natives.set(name, false);
    natives.set("throws", 0);
  }

  const commands = {
    __proto__: null,
    enable() {
      if (isEnabled) throw new Refusal("Debugger domain already enabled");
      isEnabled = true;
      natives.scripts().forEach(announce);
    },
    disable,
    resume,
    "setBreakpointsActive active:Boolean": ({ active }) => natives.set("active", active),
    "setPauseOnDebuggerStatements enabled:Boolean": ({ enabled }) => natives.set("statements", enabled),
    "setPauseOnExceptions state:String"({ state }) {
      const how = ["none", "uncaught", "all"].indexOf(state);
      if (how < 0) throw new Refusal("Unknown state: " + state);
      natives.set("throws", how);
    },
    "setBreakpointByUrl lineNumber:Integer"({ lineNumber: line, columnNumber: column = 0, url, urlRegex, options = {} }) {
      if (!url === !urlRegex) throw new Refusal("Either url or urlRegex must be specified");
      const breakpointId = `${url ?? `/${urlRegex}/`}:${line}:${column}`;
      if (breakpoints.has(breakpointId)) throw new Refusal("Breakpoint for given location already exists.");
      const pattern = urlRegex && new RegExp(urlRegex);
      const b = { line, column, options, places: [], hits: 0, matches: ([, path]) => (pattern ? pattern.test(path) : path === url) };
      breakpoints.set(breakpointId, b);
      return { breakpointId, locations: natives.scripts().filter(b.matches).flatMap(([id]) => settle(b, id) ?? []) };
    },
    "setBreakpoint location:Object"({ location, options = {} }) {
      const id = scriptIn(location), { lineNumber: line, columnNumber: column = 0 } = location;
      const breakpointId = `${id}:${line}:${column}`;
      if (resolve(id, line, column) === undefined) throw new Refusal("Could not resolve breakpoint");
      if (breakpoints.has(breakpointId)) throw new Refusal("Breakpoint for given location already exists");
      const b = { line, column, options, places: [], hits: 0 };
      breakpoints.set(breakpointId, b);
      return { breakpointId, actualLocation: settle(b, id) };
    },
    "removeBreakpoint breakpointId:String"({ breakpointId }) {
      lift(breakpoints.get(breakpointId));
      breakpoints.delete(breakpointId);
    },
    "getBreakpointLocations start:Object end:Object"({ start, end }) {
      const id = scriptIn(start, "given start");
      if (scriptIn(end, "given end") !== id) throw new Refusal("Unexpected different scriptId in given start and end");
      const all = natives.haltsIn(id, start.lineNumber, start.columnNumber ?? 0, end.lineNumber, end.columnNumber ?? 0);
      return { locations: all.map(([, place]) => located(place)) };
    },
    "continueToLocation location:Object"({ location }) {
      const id = scriptIn(location);
      goOn(NONE);
      settle((target = { line: location.lineNumber, column: location.columnNumber, places: [] }), id);
    },
    continueUntilNextRunLoop: () => goOn(NONE),
    stepInto: () => goOn(INTO),
    stepNext: () => goOn(OVER),
    stepOver: () => goOn(OVER),
    stepOut: () => goOn(OUT),
    pause() {
      if (!isPaused) natives.set("atOnce", (isAsked = true));
    },
    "getScriptSource scriptId:String"({ scriptId }) {
      const scriptSource = natives.textOf(+scriptId);
      if (scriptSource === undefined) throw new Refusal("Missing script for given scriptId");
      return { scriptSource };
    },
    "searchInContent scriptId:String query:String"({ scriptId, query, caseSensitive, isRegex }) {
      const pattern = new RegExp(isRegex ? query : RegExp.escape(query), caseSensitive ? "" : "i");
      const lines = commands["getScriptSource scriptId:String"]({ scriptId }).scriptSource.split(/(?<=\n)/);
      return { result: lines.map((lineContent, lineNumber) => ({ lineNumber, lineContent })).filter(l => pattern.test(l.lineContent)) };
    },
    "getFunctionDetails functionId:String"({ functionId }) {
      const f = objects.find(functionId).value, place = natives.placeOf(f);
      if (place === undefined) throw new Refusal("Cannot resolve function details.");
      return { details: { location: located(place), name: f.name || undefined } };
    },
    "evaluateOnCallFrame callFrameId:String expression:String"(options) {
      if (!isPaused) throw new Refusal("Must be paused");
      const ordinal = /^\{"ordinal":(\d+),/.exec(options.callFrameId)?.[1];
      if (!(ordinal < natives.frames().length)) throw new Refusal("Could not find call frame with given id");
      return evaluated(() => natives.evaluateIn(+ordinal, options.expression), options);
    },
  };
  const IGNORED =
    "setAsyncStackTraceDepth setBlackboxBreakpointEvaluations setPauseForInternalScripts setPauseOnAssertions setPauseOnMicrotasks " +
    "setShouldBlackboxURL addSymbolicBreakpoint removeSymbolicBreakpoint";
  for (const name of IGNORED.split(" ")) commands[name] = () => {};

  return { natives, commands, disable, afterAnswer, stopFirstIn: path => (stopsFirstIn = path) };
};

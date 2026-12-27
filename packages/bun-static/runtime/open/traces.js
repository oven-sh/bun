// Stack traces. static_tier/frames.h has the frames.

const [OF_MODULE, OF_BUILTIN, IS_CONSTRUCTING, IS_AWAITING] = [1, 4, 1024, 2048];
const traceDetail = __mentions.frameNames ? 3 : __mentions.stack ? 2 : 1;
function traceLimit() {
  const limit = $c_dyn_own(Error, "stackTraceLimit");
  return typeof limit === "number" ? clamp(limit, 100000) : 0;
}
function noteFrames(o, limit, above) {
  "use shared";
  o.$$frames = limit ? $c_dyn_frames(limit, above, traceDetail, awaitingPositions(limit)) : null;
}
const textOfFrames = (frames, isReport) => (frames ? $c_dyn_frames_text(listOnly(frames), isReport) : "");
const framesOf = (o, isReport) => textOfFrames(o.$$frames, isReport) || textOfFrames(o.$$awaiters, isReport);

// Each call of an async function has a waiter: where it awaits, and who waits for it. That keeps no value of the program alive.

const [WAITER_POSITION, NEXT_WAITER] = [0, 1];
const positionOfWaiter = waiter => numberOnly($c_dyn_recorded(waiter, WAITER_POSITION));
const nextWaiter = waiter => $c_dyn_recorded(waiter, NEXT_WAITER);
let resumed;
/** Takes an async generator too. An "$$ownWaiter" is null where there is no room for it, and once the promise has settled. */
const knownWaiter = o => (o.$$ownWaiter === null ? o.$$waiter : o.$$ownWaiter);
function waiterOf(o) {
  const known = knownWaiter(o);
  if (known !== undefined) return known;
  const waiter = $c_dyn_record_of(0, undefined);
  return o.$$ownWaiter === null ? (o.$$waiter = waiter) : (o.$$ownWaiter = waiter);
}
function noteAwait(own, value, position) {
  const awaited = ownPromise(value);
  noteFollower(awaited, own);
  // Without one, nothing leads here.
  const waiter = knownWaiter(own);
  if (waiter !== undefined) $c_dyn_record(waiter, WAITER_POSITION, position);
  return awaited;
}
function noteFollower(awaited, follower) {
  "use shared";
  if (HAS_OWN_WAITERS && awaited?.$$ownWaiter === null) return;
  if (__mentions.stack && $is(awaited, "object") && awaited.$$handled === false && awaited.$$state === PENDING)
    $c_dyn_record(waiterOf(awaited), NEXT_WAITER, waiterOf(follower));
}
function noteResumed(own) {
  "use shared";
  $c_dyn_record((resumed = waiterOf(own)), WAITER_POSITION, 0);
}
function positionsBehind(first, limit) {
  if (first === undefined || nextWaiter(first) === undefined) return;
  const positions = [];
  // Promises can wait for each other. So the positions that have been passed are negative for the moment.
  const flip = waiter => $c_dyn_record(waiter, WAITER_POSITION, -1 - positionOfWaiter(waiter));
  flip(first);
  for (
    let at = nextWaiter(first), n = 4 * limit;
    at !== undefined && positionOfWaiter(at) >= 0 && n--;
    at = nextWaiter(at)
  ) {
    if (positionOfWaiter(at)) $push(positions, positionOfWaiter(at));
    flip(at);
  }
  for (let at = first; at !== undefined && positionOfWaiter(at) < 0; at = nextWaiter(at)) flip(at);
  return positions;
}
const awaitingPositions = limit => positionsBehind(resumed, limit);
const awaitersOf = (promise, limit) => positionsBehind(knownWaiter(promise), limit);
const framesAwaiting = promise => $c_dyn_frames(traceLimit(), undefined, 0, awaitersOf(promise, traceLimit()));
/** Native code gives the error that it rejects with the frames of those that await it. */
function noteNativeRejection(promise, reason) {
  if (__mentions.stack && $is(reason, "object") && reason.$$frames && awaitersOf(promise, 1)?.length)
    reason.$$frames = framesAwaiting(promise);
  const frames = __mentions.stack && $is(reason, "host") && textOfFrames(framesAwaiting(promise), 0);
  if (frames) engine("trace", reason, frames);
}

const factOf = (site, n) => (site?.$$facts ?? throwTypeError("CallSite operation called on non-CallSite object"))[n];
const siteIs = (site, flag) => (numberOnly(factOf(site, 4)) & flag) !== 0;
const isNativeSite = site => siteIs(site, OF_BUILTIN) && !factOf(site, 1);
function fileOfSite(site) {
  const file = textOnly(factOf(site, 1));
  if (!file) return factOf(site, 2) ? "[unknown]" : "[native code]";
  let at = 0;
  while (file.startsWith("../", at) || file.startsWith("./", at)) at = file.indexOf("/", at) + 1;
  return at ? `/$bunfs/root/${file.slice(at)}` : file;
}
const columnOfSite = site => (factOf(site, 2) ? factOf(site, 3) : 0);
function textOfSite(site) {
  const place = isNativeSite(site)
    ? "native"
    : `${textOnly(factOf(site, 1)) || "unknown"}:${numberOnly(factOf(site, 2))}:${numberOnly(factOf(site, 3))}`;
  if (siteIs(site, OF_MODULE)) return place;
  return `${siteIs(site, IS_CONSTRUCTING) ? "new " : ""}${textOnly(factOf(site, 0)) || "<anonymous>"} (${place})`;
}
// prettier-ignore
const CALL_SITE = {
  constructor: function CallSite() { throw new Error("Not supported"); },
  getThis() {},
  getTypeName: () => "undefined",
  getFunction() {},
  getFunctionName() { return factOf(this, 0); },
  getMethodName() { return factOf(this, 0); },
  getFileName() { return fileOfSite(this); },
  getLineNumber() { return factOf(this, 2) || 1; },
  getColumnNumber() { return columnOfSite(this); },
  getScriptId: () => 0,
  getEvalOrigin() {},
  getScriptNameOrSourceURL() { return fileOfSite(this); },
  isToplevel: () => true,
  isEval: () => false,
  isNative() { return isNativeSite(this); },
  isConstructor() { return siteIs(this, IS_CONSTRUCTING); },
  isAsync() { return siteIs(this, IS_AWAITING); },
  isPromiseAll: () => false,
  getPromiseIndex: () => null,
  toString() { return textOfSite(this); },
  toJSON() {
    return { sourceURL: fileOfSite(this), lineNumber: factOf(this, 2), columnNumber: columnOfSite(this), functionName: factOf(this, 0) };
  },
};
CALL_SITE.constructor.prototype = CALL_SITE;
for (const key in CALL_SITE) Object.defineProperty(CALL_SITE, key, { enumerable: false });
Object.defineProperty(CALL_SITE, Symbol.toStringTag, { value: "CallSite", configurable: true });
function callSitesOf(o) {
  const sites = o.$$frames ? $c_dyn_sites(listOnly(o.$$frames)) : [];
  for (let n = 0; n < sites.length; n++) {
    const site = $create(CALL_SITE);
    site.$$facts = sites[n];
    sites[n] = site;
  }
  return sites;
}

HOST["node:util.getCallSites"] = function getCallSites(count = 10, options) {
  $runtimeOnly();
  if (!$is(count, "object") && !(Number.isInteger(count) && count >= 1 && count <= 200))
    return forward(getCallSites, undefined, count, options);
  const o = $create(null);
  noteFrames(o, typeof count === "number" ? clamp(count, 200) : 10, getCallSites);
  return callSitesOf(o).map(site => ({
    functionName: factOf(site, 0),
    scriptId: "0",
    scriptName: fileOfSite(site),
    lineNumber: factOf(site, 2) || 1,
    columnNumber: columnOfSite(site),
    column: columnOfSite(site),
  }));
};

const headerOf = (name, message) => (name && message ? `${name}: ${message}` : name + message);
/** The engine runs no code for the first line, unless there is a hook. */
function plainMember(o, key, depth, fallback) {
  for (; o !== null && depth-- && !isExotic(o); o = $prototypeOf(o)) {
    if ($c_dyn_flags(o, key) < 0) continue;
    const value = $c_dyn_own(o, key);
    return $is(value, "object") || value === undefined ? fallback : `${value}`;
  }
  return fallback;
}
const nameForHeader = ({ name = "Error" }) => `${name}`;
const messageForHeader = ({ message = "" }) => `${message}`;
const wholeHeader = o => headerOf(nameForHeader(o), messageForHeader(o));
/** A hook is called even if the name throws. */
function headerForHook(o) {
  let name = "";
  try {
    name = nameForHeader(o);
  } catch (thrown) {
    try {
      if ($is(thrown, "object")) return `<error: ${wholeHeader(thrown)}>`;
    } catch {}
    return "<error>";
  }
  return headerOf(name, messageForHeader(o));
}
function withSites(text, sites) {
  for (let n = 0, { length } = sites; n < length; n++) text += `\n    at ${sites[n]}`;
  return text;
}
// The realm of the build lacks these two.
if (__inParts || __mentions.hooksTraces) {
  const { ErrorPrepareStackTrace, appendStackTrace } = {
    ErrorPrepareStackTrace(o, sites) {
      if (Object(o) !== o) throwTypeError("Error.prepareStackTrace requires the first argument be an object");
      return withSites(wholeHeader(o), Array.isArray(sites) ? sites : []);
    },
    appendStackTrace(source, destination) {
      $runtimeOnly();
      if (!isRealError(source) || !isRealError(destination))
        return void forward(appendStackTrace, undefined, source, destination);
      if (source === destination || !lacksStack(destination)) return;
      const stack = captureStack(destination);
      if (typeof stack === "string") $c_dyn_put(destination, "stack", stack + framesOf(source, 0), UNLISTED);
      source.$$frames = null;
    },
  };
  const define = (key, value) => Object.defineProperty(Error, key, { value, writable: true, configurable: true });
  define("appendStackTrace", appendStackTrace);
  // That realm takes it for a hook, and would run the getters of the program's errors. In parts, it has none of them.
  if (__inParts) define("prepareStackTrace", ErrorPrepareStackTrace);
}
function placeError(o) {
  "use shared";
  if (__inParts && o.$$hasNoPlace) return;
  const put = (key, value) => void ($c_dyn_flags(o, key) < 0 && $c_dyn_put(o, key, value, UNLISTED));
  for (const site of callSitesOf(o)) {
    if (!factOf(site, 2)) continue;
    if (factOf(site, 1)) (put("originalLine", factOf(site, 2)), put("originalColumn", factOf(site, 3)));
    (put("line", factOf(site, 2)), put("column", factOf(site, 3)));
    return void (factOf(site, 1) && put("sourceURL", factOf(site, 1)));
  }
}
let isPreparing = false;
function captureStack(o) {
  "use shared";
  try {
    return (putStack(o), $c_dyn_own(o, "stack"));
  } finally {
    o.$$hadStack = true;
  }
}
function putStack(o) {
  const prepare = __mentions.hooksTraces && !isPreparing && $c_dyn_own(Error, "prepareStackTrace");
  if (typeof prepare !== "function" || isBuiltin(prepare)) {
    const header = $hasOwn(o, "$$error")
      ? headerOf(plainMember(o, "name", o.$$errorCode ? 3 : 2, "Error"), plainMember(o, "message", 1, ""))
      : "Error";
    if ((__mentions.listsHidden || __mentions.showsHidden) && lacksStack(o)) placeError(o);
    $c_dyn_put(
      o,
      "stack",
      header + (o instanceof SyntaxError && o.$$error ? "\n    at <parse> (:0)" : "") + framesOf(o, 0),
      UNLISTED,
    );
  } else
    try {
      isPreparing = true;
      const sites = callSitesOf(o);
      $c_dyn_put(o, "stack", withSites(headerForHook(o), sites), UNLISTED);
      $c_dyn_put(o, "stack", $call(prepare, Error, o, sites) ?? undefined, UNLISTED);
    } finally {
      isPreparing = false;
    }
}
const lacksStack = o => $hasOwn(o, "$$error") && o.$$frames !== null && !o.$$hadStack && !$hasOwn(o, "stack");
/** An error gets its `stack` when that is first looked for. */
const ownStack = o => void ($is(o, "object") && lacksStack(o) && captureStack(o));
function holderOfStack(start) {
  let o = start;
  while ($is(o, "object") && o !== Error.prototype && !$is(o, "host") && !isExotic(o) && !$hasOwn(o, "stack"))
    o = $prototypeOf(o);
  return o;
}
/** For `in`, which has found one. In Bun, `Error.prototype` has none. */
function hasRealStack(start) {
  "use shared";
  if (holderOfStack(start) !== Error.prototype) return true;
  for (let o = start; $is(o, "object"); o = $prototypeOf(o)) if (lacksStack(o)) return true;
  return false;
}
const hasLazyStack = (o, key) => __mentions.stackKey && key === "stack" && $is(o, "object") && lacksStack(o);
implement(Error, {
  captureStackTrace(o, above) {
    if ($is(o, "host")) return void forward(Error.captureStackTrace, undefined, o);
    if (!$is(o, "object") || isExotic(o)) return throwTypeError("invalid_argument");
    if (isWatched(o)) refuseIfSealed(o, "stack", plainly(""));
    noteFrames(o, traceLimit() || 10, above);
    if (!lacksStack(o)) captureStack(o);
  },
});
implement(Error.prototype, {
  get stack() {
    for (let o = this; $is(o, "object") && !isExotic(o); o = $prototypeOf(o)) if (lacksStack(o)) return captureStack(o);
  },
});
for (const key of __mentions.errorPlace ? ["line", "column", "sourceURL"] : []) {
  const atBuild = {
    get() {},
    set(value) {
      Object.defineProperty(this, key, { value, writable: true, enumerable: true, configurable: true });
    },
  };
  Object.defineProperty(Error.prototype, key, atBuild);
  __native(atBuild.get, function () {
    if ($is(this, "object") && $hasOwn(this, "$$error")) return (placeError(this), $c_dyn_own(this, key));
  });
  __native(atBuild.set, function (value) {
    if (!__inParts && __mentions.showsHidden && lacksStack(objectOnly(this))) placeError(this);
    defineOwn(objectOnly(this), key, {
      value,
      writable: true,
      enumerable: !$hasOwn(this, "$$error") || (__inParts && !!this.$$hasNoPlace),
      configurable: true,
    });
  });
}
/** An error that is made for another constructor starts at the caller of that. */
function leaveOutFrames(error, target) {
  const all = error.$$frames;
  if (!all || target === CodedTypeError || target === CodedRangeError) return;
  const rest = $c_dyn_frames_above(listOnly(all), target);
  if (rest !== all) error.$$frames = rest;
}
__native(Object.getOwnPropertyDescriptor(Error.prototype, "stack").set, function (value) {
  if ((__mentions.listsHidden || __mentions.showsHidden) && lacksStack(objectOnly(this))) placeError(this);
  defineOwn(objectOnly(this), "stack", { value, writable: true, enumerable: !lacksStack(this), configurable: true });
});

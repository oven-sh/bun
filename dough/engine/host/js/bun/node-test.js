// From Bun's src/js/node/test by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $arrayPush, $isArray, $isCallable, $isPromise, $isRegExpObject, $natives, $thenOf } = require("internal/node-natives");
var { jest } = Bun, { kEmptyObject, throwNotImplemented, builtinChannel } = require("internal/bun/shared"), AsyncContextFrame = require("internal/bun/async_context_frame"), {
  validateBoolean,
  validateInteger,
  validateObject,
  validateNumber,
  validateFunction,
  validateString,
  validateArray,
  validateAbortSignal,
  validateUint32,
  validateOneOf
} = require("internal/bun/validators");
var kDefaultFunction = () => {}, realSetTimeout = setTimeout, realClearTimeout = clearTimeout, kDefaultOptions = kEmptyObject;
var TestsStreamClass;
function getTestsStreamClass() {
  let { Readable } = require("stream");
  return class TestsStream extends Readable {
    #buffer = [];
    #canPush = !0;
    constructor() {
      super({ __proto__: null, objectMode: !0, highWaterMark: Number.MAX_SAFE_INTEGER });
    }
    _read() {
      this.#canPush = !0;
      while (this.#buffer.length > 0) {
        let obj = this.#buffer.shift();
        if (!this.#tryPush(obj))
          return;
      }
    }
    #tryPush(message) {
      if (this.#canPush)
        this.#canPush = this.push(message);
      else
        $arrayPush(this.#buffer, message);
      return this.#canPush;
    }
    #emit(type, data) {
      this.emit(type, data), this.#tryPush({ __proto__: null, type, data });
    }
    enqueue(data) {
      this.#emit("test:enqueue", data);
    }
    dequeue(data) {
      this.#emit("test:dequeue", data);
    }
    complete(data) {
      this.#emit("test:complete", data);
    }
    pass(data) {
      this.#emit("test:pass", data);
    }
    fail(data) {
      this.#emit("test:fail", data);
    }
    plan(data) {
      this.#emit("test:plan", data);
    }
    diagnostic(data) {
      this.#emit("test:diagnostic", data);
    }
    stderr(data) {
      this.#emit("test:stderr", data);
    }
    stdout(data) {
      this.#emit("test:stdout", data);
    }
    summary(data) {
      this.#emit("test:summary", data);
    }
    republish(type, data) {
      this.#emit(type, data);
    }
    endStream() {
      this.#tryPush(null);
    }
  };
}
function createTestsStream() {
  return TestsStreamClass ??= getTestsStreamClass(), new TestsStreamClass;
}
function validateStringArray(value, name) {
  validateArray(value, name);
  for (let i = 0;i < value.length; i++)
    validateString(value[i], `${name}[${i}]`);
}
function validateAndCanonicalizeTagFilter(value, name) {
  if (validateString(value, name), value.length === 0)
    throw $ERR_INVALID_ARG_VALUE(name, value, "must not be empty");
  return value.toLowerCase();
}
function toRegExpPatterns(value, name) {
  return ($isArray(value) ? value : [value]).map((entry, i) => {
    if ($isRegExpObject(entry))
      return entry;
    if (typeof entry === "string")
      return convertStringToRegExp(entry, `${name}[${i}]`);
    throw $ERR_INVALID_ARG_TYPE(`${name}[${i}]`, ["string", "RegExp"], entry);
  });
}
function convertStringToRegExp(str, name) {
  let match = str.match(/^\/(.*)\/([a-z]*)$/), pattern = match?.[1] ?? str, flags = match?.[2] ?? "";
  try {
    return new RegExp(pattern, flags);
  } catch (err) {
    throw $ERR_INVALID_ARG_VALUE(name, str, `is an invalid regular expression: ${err.message}`);
  }
}
var tagsExperimentalWarningEmitted = !1;
function emitTagsExperimentalWarning() {
  if (tagsExperimentalWarningEmitted)
    return;
  tagsExperimentalWarningEmitted = !0, process.emitWarning("Test tags is an experimental feature and might change at any time", "ExperimentalWarning");
}
function validateRunOptions(options) {
  validateObject(options, "options");
  let { testNamePatterns, testSkipPatterns, testTagFilters, shard } = options, {
    files,
    forceExit,
    isolation = "process",
    watch,
    setup,
    globalSetupPath,
    only,
    globPatterns,
    coverage = !1,
    lineCoverage = 0,
    branchCoverage = 0,
    functionCoverage = 0,
    execArgv = [],
    argv = [],
    cwd = process.cwd(),
    env
  } = options;
  if (files != null)
    validateArray(files, "options.files");
  if (watch != null)
    validateBoolean(watch, "options.watch");
  if (forceExit != null) {
    if (validateBoolean(forceExit, "options.forceExit"), forceExit && watch)
      throw $ERR_INVALID_ARG_VALUE("options.forceExit", watch, "is not supported with watch mode");
  }
  if (only != null)
    validateBoolean(only, "options.only");
  if (globPatterns != null)
    validateArray(globPatterns, "options.globPatterns");
  if (validateString(cwd, "options.cwd"), globPatterns?.length > 0 && files?.length > 0)
    throw $ERR_INVALID_ARG_VALUE("options.globPatterns", globPatterns, "is not supported when specifying 'options.files'");
  if (shard != null) {
    if (validateObject(shard, "options.shard"), shard = { __proto__: null, index: shard.index, total: shard.total }, validateInteger(shard.total, "options.shard.total", 1), validateInteger(shard.index, "options.shard.index", 1, shard.total), watch)
      throw $ERR_INVALID_ARG_VALUE("options.shard", watch, "shards not supported with watch mode");
  }
  if (setup != null)
    validateFunction(setup, "options.setup");
  if (testNamePatterns != null)
    testNamePatterns = toRegExpPatterns(testNamePatterns, "options.testNamePatterns");
  if (testSkipPatterns != null)
    testSkipPatterns = toRegExpPatterns(testSkipPatterns, "options.testSkipPatterns");
  let testTagFilterExpressions = null;
  if (testTagFilters != null) {
    if (!$isArray(testTagFilters))
      testTagFilters = [testTagFilters];
    if (testTagFilters.length === 0)
      testTagFilters = null;
    else
      emitTagsExperimentalWarning(), testTagFilters = testTagFilters.map((value, i) => validateAndCanonicalizeTagFilter(value, `options.testTagFilters[${i}]`)), testTagFilterExpressions = testTagFilters;
  }
  if (validateOneOf(isolation, "options.isolation", ["process", "none"]), validateBoolean(coverage, "options.coverage"), validateInteger(lineCoverage, "options.lineCoverage", 0, 100), validateInteger(branchCoverage, "options.branchCoverage", 0, 100), validateInteger(functionCoverage, "options.functionCoverage", 0, 100), validateStringArray(argv, "options.argv"), validateStringArray(execArgv, "options.execArgv"), globalSetupPath != null)
    validateString(globalSetupPath, "options.globalSetupPath");
  if (env != null) {
    if (validateObject(env, "options.env"), isolation === "none")
      throw $ERR_INVALID_ARG_VALUE("options.env", env, "is not supported with isolation='none'");
  }
  let { concurrency, timeout, signal } = options;
  if (signal !== void 0)
    validateAbortSignal(signal, "options.signal");
  if (timeout != null && timeout !== 1 / 0)
    validateNumber(timeout, "options.timeout", 0, 2147483647);
  if (concurrency != null && typeof concurrency !== "boolean")
    if (typeof concurrency === "number")
      validateUint32(concurrency, "options.concurrency", !0);
    else
      throw $ERR_INVALID_ARG_TYPE("options.concurrency", ["boolean", "number"], concurrency);
  return {
    files,
    forceExit,
    setup,
    cwd,
    env,
    argv,
    execArgv,
    isolation,
    watch,
    coverage,
    shard,
    globPatterns,
    globalSetupPath,
    only,
    testNamePatterns,
    testSkipPatterns,
    testTagFilterExpressions,
    concurrency,
    timeout,
    signal
  };
}
function run(options = kEmptyObject) {
  let opts = validateRunOptions(options), reporter = createTestsStream();
  if (runChildReporterEnabled)
    return process.emitWarning("node:test run() is being called recursively within a test file. skipping running files."), reporter.endStream(), reporter;
  if (opts.watch)
    throwNotImplemented("run({ watch: true })", 5090, "Use `bun:test --watch` in the interim.");
  if (opts.coverage)
    throwNotImplemented("run({ coverage: true })", 5090, "Use `bun:test --coverage` in the interim.");
  if (opts.shard)
    throwNotImplemented("run({ shard })", 5090);
  if (opts.isolation === "none")
    throwNotImplemented("run({ isolation: 'none' })", 5090);
  if (opts.globPatterns?.length > 0)
    throwNotImplemented("run({ globPatterns })", 5090);
  if (opts.globalSetupPath != null)
    throwNotImplemented("run({ globalSetupPath })", 5090);
  if (opts.only)
    throwNotImplemented("run({ only: true })", 5090);
  if (opts.testNamePatterns != null)
    throwNotImplemented("run({ testNamePatterns })", 5090);
  if (opts.testSkipPatterns != null)
    throwNotImplemented("run({ testSkipPatterns })", 5090);
  if (opts.forceExit)
    throwNotImplemented("run({ forceExit: true })", 5090);
  if (opts.concurrency != null)
    throwNotImplemented("run({ concurrency })", 5090);
  if (opts.files == null)
    throwNotImplemented("run() default file discovery", 5090, "Pass { files: [...] } explicitly.");
  return runFiles(opts, reporter), reporter;
}
function makeRunCounts() {
  return {
    __proto__: null,
    tests: 0,
    failed: 0,
    passed: 0,
    cancelled: 0,
    skipped: 0,
    todo: 0,
    topLevel: 0,
    suites: 0
  };
}
function addRunCounts(into, from) {
  for (let key of Object.keys(from))
    into[key] += from[key];
}
function emitRunDiagnostics(reporter, counts, durationMs) {
  reporter.diagnostic({ __proto__: null, nesting: 0, message: `tests ${counts.tests}` }), reporter.diagnostic({ __proto__: null, nesting: 0, message: `suites ${counts.suites}` }), reporter.diagnostic({ __proto__: null, nesting: 0, message: `pass ${counts.passed}` }), reporter.diagnostic({ __proto__: null, nesting: 0, message: `fail ${counts.failed}` }), reporter.diagnostic({ __proto__: null, nesting: 0, message: `cancelled ${counts.cancelled}` }), reporter.diagnostic({ __proto__: null, nesting: 0, message: `skipped ${counts.skipped}` }), reporter.diagnostic({ __proto__: null, nesting: 0, message: `todo ${counts.todo}` }), reporter.diagnostic({ __proto__: null, nesting: 0, message: `duration_ms ${durationMs}` });
}
async function runFiles(opts, reporter) {
  let started = Date.now(), counts = makeRunCounts();
  await Promise.resolve();
  try {
    if (typeof opts.setup === "function")
      await opts.setup(reporter);
    let files = opts.files ?? [], i = 0;
    for (;i < files.length; i++) {
      if (opts.signal?.aborted)
        break;
      await runOneFile(files[i], opts, reporter, counts);
    }
    for (;i < files.length; i++)
      reportCancelledFile(files[i], opts, reporter, counts);
    reporter.plan({ __proto__: null, nesting: 0, count: counts.topLevel });
    let durationMs = Date.now() - started;
    emitRunDiagnostics(reporter, counts, durationMs), reporter.summary({
      __proto__: null,
      success: counts.failed === 0 && counts.cancelled === 0,
      counts,
      duration_ms: durationMs,
      file: void 0
    });
  } catch (err) {
    reporter.destroy(err);
    return;
  }
  reporter.endStream();
}
function reportCancelledFile(file, opts, reporter, counts) {
  let absolute = require("path").resolve(opts.cwd, file), fileNode = {
    nesting: 0,
    name: file,
    type: "test",
    testId: 1,
    parentId: 0,
    tags: [],
    line: 1,
    column: 1,
    file: absolute
  }, details = { __proto__: null, duration_ms: 0, type: "test", error: makeTestFailure("test did not finish before its parent and was cancelled", "cancelledByParent") };
  reporter.enqueue({ __proto__: null, ...fileNode }), reporter.dequeue({ __proto__: null, ...fileNode }), reporter.complete({
    __proto__: null,
    ...fileNode,
    type: void 0,
    testNumber: 1,
    details: { ...details, passed: !1 }
  }), reporter.fail({ __proto__: null, ...fileNode, type: void 0, testNumber: 1, details }), counts.tests++, counts.cancelled++, counts.topLevel++;
}
async function runOneFile(file, opts, reporter, counts) {
  let absolute = require("path").resolve(opts.cwd, file), args = [process.execPath, ...opts.execArgv, "test", absolute, ...opts.argv], fileStarted = Date.now(), fileCounts = makeRunCounts(), fileNode = {
    nesting: 0,
    name: file,
    type: "test",
    testId: 1,
    parentId: 0,
    tags: [],
    line: 1,
    column: 1,
    file: absolute
  };
  reporter.enqueue({ __proto__: null, ...fileNode }), reporter.dequeue({ __proto__: null, ...fileNode });
  let proc = Bun.spawn({
    cmd: args,
    cwd: opts.cwd,
    env: { ...opts.env ?? process.env, BUN_TEST_DRAIN_EVENT_LOOP: "1", ["NODE_TEST_CONTEXT"]: "child-v8" },
    stdout: "pipe",
    stderr: "pipe",
    signal: opts.signal
  }), drainStderr;
  try {
    let stderrText = "";
    drainStderr = (async () => {
      let decoder = /* @__PURE__ */ new TextDecoder, carry = "";
      for await (let chunk of proc.stderr) {
        let text = typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: !0 });
        stderrText += text, carry += text;
        let nl;
        while ((nl = carry.indexOf(`
`)) !== -1) {
          let line = carry.slice(0, nl);
          if (carry = carry.slice(nl + 1), line.length > 0)
            reporter.stderr({ __proto__: null, file: absolute, message: line + `
` });
        }
      }
      if (carry.length > 0)
        reporter.stderr({ __proto__: null, file: absolute, message: carry + `
` });
    })(), drainStderr.catch(() => {});
    let handleStdoutLine = (line) => {
      if (line.length === 0)
        return;
      let marker = line.indexOf("\x00bun:test:run\x00");
      if (marker === -1) {
        reporter.stdout({ __proto__: null, file: absolute, message: line + `
` });
        return;
      }
      if (marker > 0) {
        let before = line.slice(0, marker).trimEnd();
        if (before.length > 0)
          reporter.stdout({ __proto__: null, file: absolute, message: before + `
` });
      }
      let event;
      try {
        event = JSON.parse(line.slice(marker + 14));
      } catch {
        return;
      }
      if (event == null || typeof event.data !== "object" || event.data === null)
        return;
      republishChildEvent(event, absolute, reporter, fileCounts);
    }, decoder = /* @__PURE__ */ new TextDecoder, carry = "";
    for await (let chunk of proc.stdout) {
      carry += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: !0 });
      let nl;
      while ((nl = carry.indexOf(`
`)) !== -1) {
        let line = carry.slice(0, nl);
        carry = carry.slice(nl + 1), handleStdoutLine(line);
      }
    }
    if (carry.length > 0)
      handleStdoutLine(carry);
    await drainStderr;
    let exitCode = await proc.exited, fileFailed = exitCode !== 0 && fileCounts.failed === 0, fileDuration = Date.now() - fileStarted, reportedChildren = fileCounts.tests + fileCounts.suites, error;
    fileCounts.topLevel++;
    let reportFileNode = reportedChildren === 0 || fileFailed;
    if (reportFileNode)
      if (fileCounts.tests++, fileFailed)
        fileCounts.failed++;
      else
        fileCounts.passed++;
    if (fileFailed)
      error = makeTestFailure(stderrText.trim() || `Test file failed with exit code ${exitCode}`, "testCodeFailure");
    else
      reporter.summary({
        __proto__: null,
        success: fileCounts.failed === 0,
        counts: { __proto__: null, ...fileCounts },
        duration_ms: fileDuration,
        file: absolute
      });
    if (reportFileNode) {
      reporter.complete({
        __proto__: null,
        ...fileNode,
        type: void 0,
        testNumber: 1,
        details: {
          __proto__: null,
          duration_ms: fileDuration,
          type: "test",
          passed: !fileFailed,
          error
        }
      });
      let details = { __proto__: null, duration_ms: fileDuration, type: "test", error };
      if (fileFailed)
        reporter.fail({ __proto__: null, ...fileNode, type: void 0, testNumber: 1, details });
      else
        reporter.pass({ __proto__: null, ...fileNode, type: void 0, testNumber: 1, details });
    }
    addRunCounts(counts, fileCounts);
  } finally {
    if (proc.kill(), drainStderr !== void 0)
      await drainStderr.catch(() => {});
  }
}
function rebuildError(serialized, depth = 0) {
  let { message, stack, name, code, failureType, cause } = serialized, error = Error(message);
  if (error.stack = stack, name !== void 0 && name !== "Error")
    error.name = name;
  if (code !== void 0)
    error.code = code;
  if (failureType !== void 0)
    error.failureType = failureType;
  if (cause !== void 0 && depth < 8)
    error.cause = rebuildError(cause, depth + 1);
  return error;
}
function republishChildEvent(event, file, reporter, counts) {
  let { type, data } = event;
  if (Object.setPrototypeOf(data, null), data.file = file, data.nesting = (data.nesting ?? 0) + 1, type === "test:pass" || type === "test:fail") {
    let isSuite = data.type === "suite";
    if (isSuite)
      counts.suites++;
    else if (counts.tests++, data.skip)
      counts.skipped++;
    else if (data.todo)
      counts.todo++;
    else if (type === "test:pass")
      counts.passed++;
    else
      counts.failed++;
    let detailType = isSuite ? "suite" : "test", serialized = data.error;
    if (serialized !== void 0)
      data.details = {
        __proto__: null,
        duration_ms: data.duration_ms,
        type: detailType,
        error: rebuildError(serialized)
      };
    else
      data.details = { __proto__: null, duration_ms: data.duration_ms, type: detailType };
    if (delete data.error, delete data.duration_ms, delete data.type, type === "test:pass")
      reporter.pass(data);
    else
      reporter.fail(data);
    return;
  }
  reporter.republish(type, data);
}
var runChildReporterEnabled = process.env.NODE_TEST_CONTEXT !== void 0;
function emitRunChildEvent(type, data) {
  try {
    process.stdout.write("\x00bun:test:run\x00" + JSON.stringify({ type, data }) + `
`);
  } catch {}
}
function nestingOf(node) {
  let depth = 0;
  for (let cur = node.parent;cur !== void 0 && cur.parent !== void 0; cur = cur.parent)
    depth++;
  return depth;
}
function serializeRunError(error, depth = 0) {
  if (Error.isError(error)) {
    let cause = error.cause;
    return {
      __proto__: null,
      message: error.message,
      stack: error.stack,
      code: error.code,
      failureType: error.failureType,
      name: error.name,
      cause: cause !== void 0 && depth < 8 ? serializeRunError(cause, depth + 1) : void 0
    };
  }
  return { __proto__: null, message: String(error), stack: void 0, code: void 0, name: "Error" };
}
function reportDirectiveOnlyNode(node, mode) {
  if (!runChildReporterEnabled)
    return;
  let skipped = node.skipped || mode === "skip";
  emitRunChildEvent("test:pass", {
    __proto__: null,
    name: node.name,
    nesting: nestingOf(node),
    testNumber: 0,
    duration_ms: 0,
    skip: skipped ? node.message ?? !0 : void 0,
    todo: !skipped ? node.message ?? !0 : void 0,
    type: node.isSuite ? "suite" : "test",
    tags: node.tags,
    error: void 0
  });
}
function reportNodeToRunParent(node, startedAt) {
  if (!runChildReporterEnabled || node.isSuite)
    return;
  let { skipped, todoFlag, expectFailure } = node, xfail = !skipped && expectFailure ? expectFailure.label ?? !0 : void 0;
  emitRunChildEvent(node.passed ? "test:pass" : "test:fail", {
    __proto__: null,
    name: node.name,
    nesting: nestingOf(node),
    testNumber: 0,
    duration_ms: performance.now() - startedAt,
    skip: skipped ? node.message ?? !0 : void 0,
    todo: !skipped && todoFlag ? node.message ?? !0 : void 0,
    expectFailure: xfail,
    tags: node.tags,
    error: node.passed ? void 0 : serializeRunError(node.error)
  });
}
var trackMockCall;

class MockFunctionContext {
  #calls;
  #implementation;
  #original;
  #onceImplementations;
  #restore;
  #times;
  constructor(original, implementation, restore, times = 1 / 0) {
    this.#calls = [], this.#original = original, this.#implementation = implementation, this.#onceImplementations = /* @__PURE__ */ new Map, this.#restore = restore, this.#times = times;
  }
  get calls() {
    return Array.from(this.#calls);
  }
  callCount() {
    return this.#calls.length;
  }
  mockImplementation(implementation) {
    if (!$isCallable(implementation))
      throw $ERR_INVALID_ARG_TYPE("implementation", "function", implementation);
    this.#implementation = implementation;
  }
  mockImplementationOnce(implementation, onCall) {
    if (!$isCallable(implementation))
      throw $ERR_INVALID_ARG_TYPE("implementation", "function", implementation);
    let nextCall = this.#calls.length, call = onCall ?? nextCall;
    validateInteger(call, "onCall", nextCall), this.#onceImplementations.set(call, implementation);
  }
  resetCalls() {
    this.#calls = [];
  }
  restore() {
    if (this.#restore !== void 0)
      this.#restore();
    else
      this.#implementation = void 0;
  }
  static {
    trackMockCall = function trackMockCall(ctx, thisArg, args, target) {
      let callIndex = ctx.#calls.length, implementation = ctx.#onceImplementations.get(callIndex);
      if (implementation !== void 0)
        ctx.#onceImplementations.delete(callIndex);
      else
        implementation = ctx.#implementation ?? ctx.#original;
      if (callIndex + 1 === ctx.#times)
        ctx.restore();
      let result, error, isConstruct = target !== void 0;
      try {
        return result = !isConstruct ? implementation.apply(thisArg, args) : Reflect.construct(implementation, args, target), result;
      } catch (e) {
        throw error = e, e;
      } finally {
        ctx.#calls.push({
          arguments: args,
          error,
          result,
          stack: Error(),
          target: isConstruct ? ctx.#original : void 0,
          this: isConstruct ? result : thisArg
        });
      }
    };
  }
}

class MockPropertyContext {
  #object;
  #propertyName;
  #value;
  #originalValue;
  #descriptor;
  #accesses;
  #onceValues;
  constructor(object, propertyName, value) {
    this.#onceValues = /* @__PURE__ */ new Map, this.#accesses = [], this.#object = object, this.#propertyName = propertyName, this.#originalValue = object[propertyName], this.#value = arguments.length > 2 ? value : this.#originalValue;
    let descriptor = Object.getOwnPropertyDescriptor(object, propertyName);
    if (!descriptor)
      throw $ERR_INVALID_ARG_VALUE("propertyName", propertyName, "is not a property of the object");
    this.#descriptor = descriptor;
    let { configurable, enumerable } = descriptor;
    Object.defineProperty(object, propertyName, {
      __proto__: null,
      configurable,
      enumerable,
      get: () => {
        let nextValue = this.#getAccessValue(this.#value);
        return this.#accesses.push({
          type: "get",
          value: nextValue,
          stack: Error()
        }), nextValue;
      },
      set: this.mockImplementation.bind(this)
    });
  }
  get accesses() {
    return this.#accesses.slice(0);
  }
  accessCount() {
    return this.#accesses.length;
  }
  mockImplementation(value) {
    if (!this.#descriptor.writable)
      throw $ERR_INVALID_ARG_VALUE("propertyName", this.#propertyName, "cannot be set");
    let nextValue = this.#getAccessValue(value);
    this.#accesses.push({
      type: "set",
      value: nextValue,
      stack: Error()
    }), this.#value = nextValue;
  }
  #getAccessValue(value) {
    let accessIndex = this.#accesses.length;
    if (this.#onceValues.has(accessIndex)) {
      let accessValue = this.#onceValues.get(accessIndex);
      return this.#onceValues.delete(accessIndex), accessValue;
    }
    return value;
  }
  mockImplementationOnce(value, onAccess) {
    let nextAccess = this.#accesses.length, accessIndex = onAccess ?? nextAccess;
    validateInteger(accessIndex, "onAccess", nextAccess), this.#onceValues.set(accessIndex, value);
  }
  resetAccesses() {
    this.#accesses = [];
  }
  restore() {
    Object.defineProperty(this.#object, this.#propertyName, {
      __proto__: null,
      ...this.#descriptor,
      value: this.#originalValue
    });
  }
}
function validateTimes(value, name) {
  if (value === 1 / 0)
    return;
  validateInteger(value, name, 1);
}
function validateStringOrSymbol(value, name) {
  if (typeof value !== "string" && typeof value !== "symbol")
    throw $ERR_INVALID_ARG_TYPE(name, ["string", "symbol"], value);
}
function createDefaultOriginal() {
  let original = function() {};
  return Object.defineProperty(original, "prototype", {
    __proto__: null,
    value: {},
    writable: !0,
    enumerable: !1,
    configurable: !1
  }), original;
}

class MockTracker {
  #mocks = [];
  #timers;
  #isFileScoped = !1;
  static createFileScoped() {
    let tracker = new MockTracker;
    return tracker.#isFileScoped = !0, tracker;
  }
  #syncEntryFile() {
    if (this.#isFileScoped)
      getRootNode();
  }
  #createMockFunction(original, implementation, restore, times = 1 / 0) {
    let context = new MockFunctionContext(original, implementation, restore, times);
    this.#mocks.push({ ctx: context });
    function mockFunction(...args) {
      return trackMockCall(context, this, args, new.target);
    }
    Object.defineProperty(mockFunction, "mock", {
      __proto__: null,
      value: context,
      writable: !1,
      enumerable: !1
    }), Object.defineProperty(mockFunction, "length", {
      __proto__: null,
      value: original.length,
      configurable: !0
    }), Object.defineProperty(mockFunction, "name", {
      __proto__: null,
      value: original.name,
      configurable: !0
    });
    let prototypeDescriptor = Object.getOwnPropertyDescriptor(original, "prototype");
    return Object.defineProperty(mockFunction, "prototype", {
      __proto__: null,
      value: prototypeDescriptor?.value,
      writable: prototypeDescriptor?.writable ?? !0
    }), mockFunction;
  }
  fn(original, implementation, options) {
    if (this.#syncEntryFile(), original !== null && original !== void 0 && !$isCallable(original) && typeof original === "object")
      options = implementation, implementation = original, original = void 0;
    if (implementation !== null && implementation !== void 0 && !$isCallable(implementation) && typeof implementation === "object")
      options = implementation, implementation = void 0;
    if (original !== void 0 && !$isCallable(original))
      throw $ERR_INVALID_ARG_TYPE("original", "function", original);
    if (implementation !== void 0 && !$isCallable(implementation))
      throw $ERR_INVALID_ARG_TYPE("implementation", "function", implementation);
    if (options !== void 0)
      validateObject(options, "options");
    let { times = 1 / 0 } = options ?? kEmptyObject;
    return validateTimes(times, "options.times"), this.#createMockFunction(original ?? createDefaultOriginal(), implementation, void 0, times);
  }
  method(objectOrFunction, methodName, implementation, options) {
    if (this.#syncEntryFile(), implementation !== null && implementation !== void 0 && !$isCallable(implementation) && typeof implementation === "object")
      options = implementation, implementation = void 0;
    if (implementation !== void 0 && !$isCallable(implementation))
      throw $ERR_INVALID_ARG_TYPE("implementation", "function", implementation);
    if ((typeof objectOrFunction !== "object" || objectOrFunction === null) && !$isCallable(objectOrFunction))
      throw $ERR_INVALID_ARG_TYPE("object", "object", objectOrFunction);
    if (typeof methodName !== "string" && typeof methodName !== "symbol")
      throw $ERR_INVALID_ARG_TYPE("methodName", ["string", "symbol"], methodName);
    if (options !== void 0)
      validateObject(options, "options");
    let {
      getter = !1,
      setter = !1,
      times = 1 / 0
    } = options ?? kEmptyObject;
    if (validateBoolean(getter, "options.getter"), validateBoolean(setter, "options.setter"), validateTimes(times, "options.times"), setter && getter)
      throw $ERR_INVALID_ARG_VALUE("options.setter", setter, "cannot be used with 'options.getter'");
    let target = objectOrFunction, descriptor;
    while (target !== null) {
      if (descriptor = Object.getOwnPropertyDescriptor(target, methodName), descriptor !== void 0)
        break;
      target = Object.getPrototypeOf(target);
    }
    if (descriptor === void 0)
      throw $ERR_INVALID_ARG_VALUE("methodName", methodName, "must be a method");
    let original;
    if (getter) {
      if (!$isCallable(descriptor.get))
        throw $ERR_INVALID_ARG_VALUE("methodName", methodName, "must be a getter");
      original = descriptor.get;
    } else if (setter) {
      if (!$isCallable(descriptor.set))
        throw $ERR_INVALID_ARG_VALUE("methodName", methodName, "must be a setter");
      original = descriptor.set;
    } else {
      if (!$isCallable(descriptor.value))
        throw $ERR_INVALID_ARG_VALUE("methodName", methodName, "must be a method");
      original = descriptor.value;
    }
    let restore = function restore() {
      Object.defineProperty(objectOrFunction, methodName, { __proto__: null, ...descriptor });
    }, mocked = this.#createMockFunction(original, implementation, restore, times), mockDescriptor = {
      __proto__: null,
      configurable: descriptor.configurable,
      enumerable: descriptor.enumerable
    };
    if (getter || setter)
      if (getter)
        mockDescriptor.get = mocked, mockDescriptor.set = descriptor.set;
      else
        mockDescriptor.get = descriptor.get, mockDescriptor.set = mocked;
    else
      mockDescriptor.value = mocked, mockDescriptor.writable = descriptor.writable;
    return Object.defineProperty(objectOrFunction, methodName, mockDescriptor), mocked;
  }
  getter(objectOrFunction, methodName, implementation, options) {
    if (implementation !== null && implementation !== void 0 && !$isCallable(implementation) && typeof implementation === "object")
      options = implementation, implementation = void 0;
    let { getter = !0 } = options ?? kEmptyObject;
    if (getter === !1)
      throw $ERR_INVALID_ARG_VALUE("options.getter", getter, "cannot be false");
    return this.method(objectOrFunction, methodName, implementation, {
      ...options,
      getter
    });
  }
  setter(objectOrFunction, methodName, implementation, options) {
    if (implementation !== null && implementation !== void 0 && !$isCallable(implementation) && typeof implementation === "object")
      options = implementation, implementation = void 0;
    let { setter = !0 } = options ?? kEmptyObject;
    if (setter === !1)
      throw $ERR_INVALID_ARG_VALUE("options.setter", setter, "cannot be false");
    return this.method(objectOrFunction, methodName, implementation, {
      ...options,
      setter
    });
  }
  property(object, propertyName, value) {
    this.#syncEntryFile(), validateObject(object, "object"), validateStringOrSymbol(propertyName, "propertyName");
    let ctx = arguments.length > 2 ? new MockPropertyContext(object, propertyName, value) : new MockPropertyContext(object, propertyName);
    return this.#mocks.push({ ctx }), new Proxy(object, {
      get(target, property, receiver) {
        if (property === "mock")
          return ctx;
        return Reflect.get(target, property, receiver);
      }
    });
  }
  get timers() {
    if (this.#syncEntryFile(), this.#timers === void 0) {
      let { MockTimers } = require("internal/bun/test_runner/mock_timers");
      this.#timers = new MockTimers;
    }
    return this.#timers;
  }
  reset() {
    this.restoreAll(), this.#timers?.reset(), this.#mocks = [];
  }
  restoreAll() {
    for (let { ctx } of this.#mocks)
      ctx.restore();
  }
  module() {
    throwNotImplemented("mock.module()", 5090, "Use `bun:test` in the interim.");
  }
}
var mock = MockTracker.createFileScoped();
function fileSnapshot(_value, _path, _options = kEmptyObject) {
  throwNotImplemented("fileSnapshot()", 5090, "Use `bun:test` in the interim.");
}
function snapshot(_value, _options = kEmptyObject) {
  throwNotImplemented("snapshot()", 5090, "Use `bun:test` in the interim.");
}
var nodeAssert = require("assert"), { innerOk } = require("internal/bun/assert/utils"), customAssertions = { __proto__: null };
function registerCustomAssertion(name, fn) {
  validateString(name, "name"), validateFunction(fn, "fn"), getRootNode(), customAssertions[name] = fn;
}
var assert = {
  ...nodeAssert,
  fileSnapshot,
  snapshot,
  register: registerCustomAssertion
};
delete assert.AssertionError;
delete assert.CallTracker;
delete assert.strict;
function buildContextAssert(node, ctx) {
  let result = { __proto__: null }, { plan } = node, add = (name, method) => {
    let wrapper = function(...args) {
      return plan?.count(), method.apply(ctx, args);
    };
    Object.defineProperty(wrapper, "name", { __proto__: null, value: name, configurable: !0 }), result[name] = wrapper;
  };
  for (let key of Object.keys(nodeAssert)) {
    if (key === "AssertionError" || key === "strict" || key === "CallTracker" || key === "ok")
      continue;
    let value = nodeAssert[key];
    if (!$isCallable(value))
      continue;
    add(key, value);
  }
  add("snapshot", snapshot), add("fileSnapshot", fileSnapshot);
  for (let name of Object.keys(customAssertions))
    add(name, customAssertions[name]);
  if (customAssertions.ok === void 0)
    result.ok = function ok(...args) {
      plan?.count(), innerOk(ok, args.length, ...args);
    };
  return result;
}
function makeTestFailure(message, failureType) {
  let error = Error(message);
  if (error.code = "ERR_TEST_FAILURE", failureType !== void 0)
    error.failureType = failureType;
  return error;
}

class TestPlan {
  expected;
  actual = 0;
  wait;
  #pending;
  constructor(count, options = kEmptyObject) {
    validateUint32(count, "count"), validateObject(options, "options");
    let { wait = !1 } = options;
    if (typeof wait === "number")
      validateNumber(wait, "options.wait", 0, 2147483647);
    else if (typeof wait !== "boolean" && wait !== void 0)
      throw $ERR_INVALID_ARG_TYPE("options.wait", ["boolean", "number"], wait);
    this.expected = count, this.wait = wait ?? !1;
  }
  count() {
    if (this.actual++, this.#pending !== void 0 && this.actual >= this.expected) {
      let pending = this.#pending;
      this.#pending = void 0;
      let { timer } = pending;
      if (timer !== void 0)
        realClearTimeout(timer);
      pending.resolve();
    }
  }
  check() {
    let { actual, expected, wait } = this;
    if (actual === expected)
      return;
    if (wait === !1 || wait === void 0 || actual > expected)
      throw makeTestFailure(`plan expected ${expected} assertions but received ${actual}`);
    return new Promise((resolve, reject) => {
      let timer;
      if (typeof wait === "number")
        timer = realSetTimeout(() => {
          this.#pending = void 0, reject(makeTestFailure(`plan timed out after ${wait}ms with ${this.actual} assertions when expecting ${expected}`));
        }, wait);
      this.#pending = { resolve, reject, timer };
    });
  }
  cancel() {
    let pending = this.#pending;
    if (pending === void 0)
      return;
    this.#pending = void 0;
    let { timer } = pending;
    if (timer !== void 0)
      realClearTimeout(timer);
  }
}
function planCount(node) {
  node.plan?.count();
}
var kEmptyTags = Object.freeze([]);
function canonicalizeTags(tags, name) {
  validateArray(tags, name);
  let seen = /* @__PURE__ */ new Set;
  for (let i = 0;i < tags.length; i++) {
    let tag = tags[i];
    if (validateString(tag, `${name}[${i}]`), tag === "")
      throw $ERR_INVALID_ARG_VALUE(`${name}[${i}]`, tag, "must not be an empty string");
    seen.add(tag.toLowerCase());
  }
  if (seen.size > 0)
    emitTagsExperimentalWarning();
  return Array.from(seen);
}
var asyncLocalStorage;
function getAsyncLocalStorage() {
  if (asyncLocalStorage === void 0) {
    let { AsyncLocalStorage } = require("async_hooks");
    asyncLocalStorage = new AsyncLocalStorage;
  }
  return asyncLocalStorage;
}
function currentNode() {
  return asyncLocalStorage?.getStore();
}
function runWithNode(node, fn) {
  return getAsyncLocalStorage().run(node, fn);
}
function getTestContext() {
  let node = currentNode();
  if (node === void 0)
    return;
  return node.isSuite && node.parent !== void 0 ? node.getSuiteCtx() : node.getCtx();
}

class TestNode {
  name;
  parent;
  isSuite;
  isExecutionPhase;
  filePath;
  options;
  ownTags;
  hooks = { before: [], after: [], beforeEach: [], afterEach: [] };
  plan = null;
  mockTracker = null;
  skipped = !1;
  todoFlag = !1;
  message = void 0;
  expectFailure = !1;
  started = !1;
  finished = !1;
  passed = !1;
  error = null;
  subtestChain = Promise.resolve();
  failedSubtests = 0;
  firstSubtestError = void 0;
  hookFailure = void 0;
  trace = void 0;
  tracedSuites = void 0;
  pendingAfterAll = 0;
  #ctx;
  #suiteCtx;
  #tags;
  constructor(name, parent, options, isSuite, isExecutionPhase) {
    this.name = name, this.parent = parent, this.options = options, this.isSuite = isSuite, this.isExecutionPhase = isExecutionPhase, this.filePath = parent !== void 0 && parent.parent !== void 0 ? parent.filePath : Bun.main;
    let { skip, todo } = options;
    if (this.skipped = !!skip, this.todoFlag = !!todo || (parent?.todoFlag ?? !1), typeof skip === "string")
      this.message = skip;
    else if (typeof todo === "string")
      this.message = todo;
    this.expectFailure = parseExpectFailure(options.expectFailure) || parent?.expectFailure || !1;
  }
  get tags() {
    if (this.#tags === void 0) {
      let parentTags = this.parent?.tags ?? kEmptyTags, own = this.ownTags ?? kEmptyTags;
      if (parentTags.length === 0 && own.length === 0)
        this.#tags = kEmptyTags;
      else {
        let merged = new Set(parentTags);
        for (let tag of own)
          merged.add(tag);
        this.#tags = Object.freeze(Array.from(merged));
      }
    }
    return this.#tags;
  }
  get fullName() {
    let names = [], node = this;
    while (node !== void 0 && node.parent !== void 0)
      names.unshift(node.name), node = node.parent;
    if (names.length === 0)
      return this.name;
    return names.join(" > ");
  }
  getCtx() {
    return this.#ctx ??= new TestContext(this), this.#ctx;
  }
  getSuiteCtx() {
    return this.#suiteCtx ??= new SuiteContext(this), this.#suiteCtx;
  }
  isRunning() {
    return this.started && !this.finished || this.isExecutionPhase;
  }
}
var fileGeneration = $natives.fileGeneration, markCurrentResult = $natives.nodeTestMarkResult, rootNode, rootGeneration = -1;
function getRootNode() {
  let generation = fileGeneration();
  if (rootNode === void 0 || rootGeneration !== generation) {
    let oldRoot = rootNode;
    if (rootGeneration = generation, rootNode = new TestNode("<root>", void 0, kDefaultOptions, !0, !1), oldRoot !== void 0)
      oldRoot.mockTracker?.reset(), mock.reset(), customAssertions = { __proto__: null }, tagsExperimentalWarningEmitted = !1;
  }
  return rootNode;
}

class TestContext {
  #node;
  #abortController;
  #assert;
  constructor(node) {
    this.#node = node;
  }
  get signal() {
    if (this.#abortController === void 0)
      this.#abortController = new AbortController;
    return this.#abortController.signal;
  }
  get name() {
    return this.#node.name;
  }
  get fullName() {
    return this.#node.fullName;
  }
  get filePath() {
    return this.#node.filePath;
  }
  get error() {
    return this.#node.error;
  }
  get passed() {
    return this.#node.passed;
  }
  get attempt() {
    return 0;
  }
  get workerId() {
    return Number(process.env.NODE_TEST_WORKER_ID) || void 0;
  }
  get tags() {
    return this.#node.tags;
  }
  diagnostic(message) {
    console.log(message);
  }
  plan(count, options = kEmptyObject) {
    let node = this.#node;
    if (node.plan !== null)
      throw makeTestFailure("cannot set plan more than once");
    node.plan = new TestPlan(count, options);
  }
  get assert() {
    return this.#assert ??= buildContextAssert(this.#node, this), this.#assert;
  }
  get mock() {
    let node = this.#node;
    return node.mockTracker ??= new MockTracker, node.mockTracker;
  }
  runOnly(_value) {
    throwNotImplemented("runOnly()", 5090, "Use `bun:test` in the interim.");
  }
  skip(message) {
    if (this.#node.skipped = !0, typeof message === "string")
      this.#node.message = message;
  }
  todo(message) {
    if (this.#node.todoFlag = !0, typeof message === "string")
      this.#node.message = message;
  }
  before(arg0, arg1) {
    let hook = createHook(arg0, arg1), node = this.#node;
    if (node.hooks.before.push(hook), node.started && !node.finished)
      scheduleImmediateBeforeHook(node, hook, this);
  }
  after(arg0, arg1) {
    this.#node.hooks.after.push(createHook(arg0, arg1));
  }
  beforeEach(arg0, arg1) {
    this.#node.hooks.beforeEach.push(createHook(arg0, arg1));
  }
  afterEach(arg0, arg1) {
    this.#node.hooks.afterEach.push(createHook(arg0, arg1));
  }
  waitFor(condition, options = kEmptyObject) {
    validateFunction(condition, "condition"), validateObject(options, "options");
    let { interval = 50, timeout = 1000 } = options;
    return validateNumber(interval, "options.interval", 0, 2147483647), validateNumber(timeout, "options.timeout", 0, 2147483647), new Promise((resolve, reject) => {
      let cause, hasCause = !1, timedOut = !1, retry, timer = realSetTimeout(() => {
        if (timedOut = !0, retry !== void 0)
          realClearTimeout(retry);
        let error = Error("waitFor() timed out");
        if (hasCause)
          error.cause = cause;
        reject(error);
      }, timeout), poll = async () => {
        try {
          let result = await condition();
          if (timedOut)
            return;
          realClearTimeout(timer), resolve(result);
        } catch (err) {
          if (timedOut)
            return;
          cause = err, hasCause = !0, retry = realSetTimeout(poll, interval);
        }
      };
      poll();
    });
  }
  test(arg0, arg1, arg2) {
    let node = this.#node;
    return planCount(node), addTest(arg0, arg1, arg2, node);
  }
  describe(arg0, arg1, arg2) {
    return addSuite(arg0, arg1, arg2, this.#node);
  }
}

class SuiteContext {
  #node;
  #abortController;
  constructor(node) {
    this.#node = node;
  }
  get signal() {
    if (this.#abortController === void 0)
      this.#abortController = new AbortController;
    return this.#abortController.signal;
  }
  get name() {
    return this.#node.name;
  }
  get fullName() {
    return this.#node.fullName;
  }
  get filePath() {
    return this.#node.filePath;
  }
  get passed() {
    return this.#node.passed;
  }
  get attempt() {
    return 0;
  }
  diagnostic(message) {
    console.log(message);
  }
}
function parseTestArgs(arg0, arg1, arg2) {
  let name, options, fn;
  if (typeof arg0 === "function")
    if (name = arg0.name || "<anonymous>", fn = arg0, typeof arg1 === "object")
      options = arg1 ?? kDefaultOptions;
    else
      options = kDefaultOptions;
  else if (typeof arg0 === "string")
    if (name = arg0, typeof arg1 === "object")
      if (options = arg1 ?? kDefaultOptions, typeof arg2 === "function")
        fn = arg2;
      else
        fn = kDefaultFunction;
    else if (typeof arg1 === "function")
      fn = arg1, options = kDefaultOptions;
    else
      fn = kDefaultFunction, options = kDefaultOptions;
  else if (typeof arg0 === "object" && arg0 !== null)
    if (options = arg0, typeof arg1 === "function")
      fn = arg1, name = fn.name || "<anonymous>";
    else
      fn = kDefaultFunction, name = "<anonymous>";
  else
    name = "<anonymous>", fn = kDefaultFunction, options = kDefaultOptions;
  return { name, options, fn };
}
function validateTimeoutAndSignal(options) {
  let { timeout, signal } = options;
  if (signal !== void 0)
    validateAbortSignal(signal, "options.signal");
  if (timeout != null && timeout !== 1 / 0)
    validateNumber(timeout, "options.timeout", 0, 2147483647);
}
function parseExpectFailure(expectFailure) {
  if (expectFailure === void 0 || expectFailure === !1)
    return !1;
  if (typeof expectFailure === "string")
    return { __proto__: null, label: expectFailure, match: void 0 };
  if (typeof expectFailure === "function" || $isRegExpObject(expectFailure))
    return { __proto__: null, label: void 0, match: expectFailure };
  if (typeof expectFailure !== "object")
    return { __proto__: null, label: void 0, match: void 0 };
  let keys = Object.keys(expectFailure);
  if (keys.length === 0)
    throw $ERR_INVALID_ARG_VALUE("options.expectFailure", expectFailure, "must not be an empty object");
  if (keys.every((k) => k === "match" || k === "label"))
    return {
      __proto__: null,
      label: expectFailure.label,
      match: expectFailure.match
    };
  return { __proto__: null, label: void 0, match: expectFailure };
}
function applyExpectFailure(node, failure) {
  let expectation = node.expectFailure;
  if (!expectation)
    return failure;
  if (failure !== void 0) {
    let validation = expectation.match;
    if (validation !== void 0) {
      let wrapped = failure, errorToCheck = wrapped?.code === "ERR_TEST_FAILURE" && wrapped.failureType === "testCodeFailure" && wrapped.cause !== void 0 ? wrapped.cause : failure;
      try {
        nodeAssert.throws(() => {
          throw errorToCheck;
        }, validation);
      } catch (e) {
        let error = makeTestFailure("The test failed, but the error did not match the expected validation", "testCodeFailure");
        return error.cause = e, error;
      }
    }
    return;
  }
  if (node.skipped)
    return;
  return makeTestFailure("test was expected to fail but passed", "expectedFailure");
}
function validateTestOptions(options) {
  let { concurrency, tags, plan } = options;
  if (validateTimeoutAndSignal(options), concurrency != null && typeof concurrency !== "boolean")
    if (typeof concurrency === "number")
      validateUint32(concurrency, "options.concurrency", !0);
    else
      throw $ERR_INVALID_ARG_TYPE("options.concurrency", ["boolean", "number"], concurrency);
  if (plan !== void 0)
    validateUint32(plan, "options.plan");
  let ownTags;
  if (tags !== void 0)
    ownTags = canonicalizeTags(tags, "options.tags");
  return { ownTags };
}
function parseHookArgs(arg0, arg1) {
  let fn, options;
  if (typeof arg0 === "function")
    fn = arg0;
  else
    fn = kDefaultFunction;
  if (typeof arg1 === "object" && arg1 !== null)
    options = arg1;
  else
    options = kDefaultOptions;
  return { fn, options };
}
function createHook(arg0, arg1) {
  let { fn, options } = parseHookArgs(arg0, arg1);
  validateTimeoutAndSignal(options);
  let { signal, timeout } = options;
  return { fn, timeout, signal, frame: AsyncContextFrame.current(), result: void 0 };
}
var traceStartChannel = builtinChannel("tracing:node.test:start"), traceEndChannel = builtinChannel("tracing:node.test:end"), traceErrorChannel = builtinChannel("tracing:node.test:error");
function isTraced() {
  return traceStartChannel.hasSubscribers || traceEndChannel.hasSubscribers || traceErrorChannel.hasSubscribers;
}
function contextOf(node, trace) {
  return trace.context ??= {
    __proto__: null,
    name: node.name,
    nesting: nestingOf(node),
    file: node.filePath,
    type: node.isSuite && node.parent !== void 0 ? "suite" : "test"
  };
}
function startTrace(node) {
  let trace = node.trace = { context: void 0, frame: void 0, failed: !1 }, { channel } = traceStartChannel;
  if (channel !== void 0)
    publishTraceStart(channel, node, trace);
}
function publishTraceStart(channel, node, trace) {
  runWithNode(node, () => {
    let scope = channel.withStoreScope(contextOf(node, trace));
    trace.frame = AsyncContextFrame.current(), scope[Symbol.dispose]();
  });
}
function runInTrace(node, fn) {
  let frame = node.trace?.frame;
  return frame === void 0 ? runWithNode(node, fn) : AsyncContextFrame.run(frame, fn);
}
function traceError(node, error) {
  let { trace } = node;
  if (trace === void 0 || trace.failed)
    return;
  if (trace.failed = !0, !traceErrorChannel.hasSubscribers)
    return;
  runInTrace(node, () => traceErrorChannel.publish({ __proto__: null, ...contextOf(node, trace), error }));
}
function traceHookError(node, hook, cause) {
  let error = makeTestFailure(`failed running ${hook} hook`, "hookFailed");
  error.cause = cause, traceError(node, error);
}
function endTrace(node) {
  let { trace } = node;
  if (trace === void 0)
    return;
  if (endTracesOfSuites(node), traceEndChannel.hasSubscribers)
    publishTraceEnd(node, trace);
  node.trace = void 0;
}
function publishTraceEnd(node, trace) {
  runInTrace(node, () => traceEndChannel.publish(contextOf(node, trace)));
}
function endTracesOfSuites(parent) {
  let suites = parent.tracedSuites;
  parent.tracedSuites = void 0, suites?.forEach(endTrace);
}
function traceSkipped(node) {
  startTrace(node), endTrace(node);
}
function registerAfterAll(owner, hook) {
  bunTest().afterAll((done) => {
    let finish = (error) => {
      if (--owner.pendingAfterAll === 0)
        endTrace(owner);
      done(error);
    };
    if (endTracesOfSuites(owner), owner.parent === void 0 && owner.trace === void 0)
      startTrace(owner);
    if (hook === void 0)
      return finish();
    Promise.resolve(runHook(hook, owner, hookArgFor(owner))).then(() => finish(), (err) => {
      traceHookError(owner, "after", err), finish(err ?? Error("after hook failed"));
    });
  }), owner.pendingAfterAll++;
}
function traceRootOf(node) {
  let { parent } = node;
  if (parent.parent === void 0 && parent.pendingAfterAll === 0 && isTraced())
    registerAfterAll(parent);
}
function collectTracedSuite(suite, fn) {
  (suite.parent.tracedSuites ??= []).push(suite), registerAfterAll(suite);
  let fail = (error) => {
    traceError(suite, error), endTrace(suite);
  }, build;
  try {
    startTrace(suite), build = runInTrace(suite, () => fn(suite.getSuiteCtx()));
  } catch (error) {
    throw fail(error), error;
  }
  if ($isPromise(build))
    $thenOf(build, void 0, fail);
  return build;
}
function ancestorChain(node) {
  let chain = [], current = node.parent;
  while (current !== void 0)
    chain.unshift(current), current = current.parent;
  return chain;
}
function invokeWithDoneCallback(fn, arg) {
  return new Promise((resolve, reject) => {
    let returned = !1, returnedPromise = !1, doneCalled = !1, doneError, result = fn(arg, (err) => {
      if (doneCalled)
        throw makeTestFailure("callback invoked multiple times");
      if (doneCalled = !0, !returned) {
        doneError = err;
        return;
      }
      if (returnedPromise)
        return;
      if (err)
        reject(err);
      else
        resolve();
    });
    if (returned = !0, $isPromise(result)) {
      returnedPromise = !0;
      let fail = () => reject(makeTestFailure("passed a callback but also returned a Promise"));
      result.then(fail, fail);
      return;
    }
    if (doneCalled)
      if (doneError)
        reject(doneError);
      else
        resolve();
  });
}
function invokeTestFn(fn, arg) {
  if (fn.length === 2)
    return invokeWithDoneCallback(fn, arg);
  return fn(arg);
}
function createStopController(timeout) {
  if (typeof timeout !== "number" || !Number.isFinite(timeout))
    return;
  let timer, promise = new Promise((_, reject) => {
    timer = realSetTimeout(() => reject(makeTestFailure(`test timed out after ${timeout}ms`)), timeout);
  });
  return promise.catch(() => {}), { promise, dispose: () => realClearTimeout(timer) };
}
function awaitWithTimeout(run, timeout) {
  if (typeof timeout !== "number" || !Number.isFinite(timeout))
    return run();
  return raceWithTimeoutAndSignal(run, timeout, void 0);
}
var addAbortListener;
async function raceWithTimeoutAndSignal(run, timeout, signal) {
  let timer, abortListener;
  try {
    let racers = [];
    if (typeof timeout === "number" && Number.isFinite(timeout))
      racers.push(new Promise((_, reject) => {
        timer = realSetTimeout(() => reject(makeTestFailure(`test timed out after ${timeout}ms`)), timeout);
      }));
    if (signal !== void 0) {
      if (signal.aborted)
        throw signal.reason;
      addAbortListener ??= require("internal/bun/abort_listener").addAbortListener, racers.push(new Promise((_, reject) => {
        abortListener = addAbortListener(signal, () => reject(signal.reason));
      }));
    }
    racers.push(run()), await Promise.race(racers);
  } finally {
    if (timer !== void 0)
      realClearTimeout(timer);
    abortListener?.[Symbol.dispose]();
  }
}
async function runHook(hook, owner, arg) {
  let { timeout, signal } = hook, run = () => AsyncContextFrame.run(hook.frame, runWithNode, void 0, owner, () => invokeTestFn(hook.fn, arg));
  try {
    if (signal === void 0)
      await awaitWithTimeout(run, timeout);
    else
      await raceWithTimeoutAndSignal(run, timeout, signal);
  } catch (err) {
    throw err ?? makeTestFailure("hook failed");
  }
}
function runBeforeHookOnce(hook, owner, arg) {
  return hook.result ??= runHook(hook, owner, arg);
}
function scheduleImmediateBeforeHook(node, hook, arg) {
  node.subtestChain = node.subtestChain.then(async () => {
    try {
      await runBeforeHookOnce(hook, node, arg);
    } catch (err) {
      node.hookFailure ??= err;
    }
  });
}
async function runOwnBeforeHooks(node) {
  let owners = [];
  for (let owner = node;owner !== void 0; owner = owner.parent)
    if (owners.unshift(owner), !owner.isExecutionPhase)
      break;
  for (let owner of owners) {
    let { before } = owner.hooks;
    if (before.length === 0)
      continue;
    let arg = owner.isSuite ? owner.getSuiteCtx() : owner.getCtx();
    for (let hook of before)
      await runBeforeHookOnce(hook, owner, arg);
  }
}
async function executeTestNode(node, fn) {
  node.started = !0;
  let started = runChildReporterEnabled ? performance.now() : 0, ctx = node.getCtx(), ancestors = ancestorChain(node), failure, { plan: planOption } = node.options;
  if (planOption && node.plan === null)
    node.plan = new TestPlan(planOption);
  try {
    if (node.trace === void 0)
      startTrace(node);
    for (let ancestor of ancestors)
      for (let hook of ancestor.hooks.beforeEach)
        await runHook(hook, ancestor, ctx);
  } catch (err) {
    failure = err, traceHookError(node, "beforeEach", err);
  }
  if (failure === void 0) {
    let stop = createStopController(node.options.timeout);
    try {
      let runBody = async () => {
        await runInTrace(node, () => invokeTestFn(fn, ctx)), await drainSubtestChain(node);
      };
      try {
        await (stop === void 0 ? runBody() : Promise.race([stop.promise, runBody()]));
      } catch (err) {
        failure = err ?? makeTestFailure("test failed"), traceError(node, err);
      }
      let { hookFailure, plan } = node;
      if (failure ??= hookFailure, hookFailure !== void 0)
        traceHookError(node, "before", hookFailure);
      if (failure === void 0 && plan !== null)
        try {
          let pending = plan.check();
          if (pending !== void 0) {
            pending.catch(() => {}), await (stop === void 0 ? pending : Promise.race([stop.promise, pending]));
            let drain = drainSubtestChain(node);
            await (stop === void 0 ? drain : Promise.race([stop.promise, drain]));
          }
        } catch (err) {
          failure = err, traceError(node, err);
        }
    } finally {
      stop?.dispose(), node.plan?.cancel();
    }
    let { failedSubtests, firstSubtestError } = node;
    if (failure === void 0 && failedSubtests > 0) {
      let error = makeTestFailure(`${failedSubtests} subtest${failedSubtests > 1 ? "s" : ""} failed`, "subtestsFailed");
      if (firstSubtestError !== void 0)
        error.cause = firstSubtestError;
      failure = error;
    }
  }
  let bodyFailure = failure;
  failure = applyExpectFailure(node, failure);
  let acceptedXfail = bodyFailure !== void 0 && failure === void 0;
  node.passed = failure === void 0, node.error = failure ?? (acceptedXfail ? bodyFailure : null), node.finished = !0;
  for (let i = ancestors.length - 1;i >= 0; i--) {
    let ancestor = ancestors[i];
    for (let hook of ancestor.hooks.afterEach)
      try {
        await runHook(hook, ancestor, ctx);
      } catch (err) {
        if (!acceptedXfail)
          failure ??= err;
        traceHookError(node, "afterEach", err);
      }
  }
  for (let hook of node.hooks.after)
    try {
      await runHook(hook, node, ctx);
    } catch (err) {
      if (!acceptedXfail)
        failure ??= err;
      traceHookError(node, "after", err);
    }
  try {
    node.mockTracker?.reset();
  } catch (err) {
    if (!acceptedXfail)
      failure ??= err;
  }
  return node.passed = failure === void 0, node.error = failure ?? (acceptedXfail ? bodyFailure : null), endTrace(node), reportNodeToRunParent(node, started), failure;
}
function scheduleSubtest(parent, child, fn, ownTodo) {
  let run = async () => {
    if (child.options.skip) {
      child.finished = !0, child.passed = !0;
      return;
    }
    let failure;
    try {
      startTrace(child), await runOwnBeforeHooks(parent), failure = await executeTestNode(child, fn);
    } catch (err) {
      failure = err, traceHookError(child, "before", err), endTrace(child);
    }
    if (failure !== void 0 && !ownTodo && !child.skipped)
      parent.failedSubtests++, parent.firstSubtestError ??= failure;
  };
  return (parent.subtestChain = parent.subtestChain.then(run)).then(() => {
    return;
  });
}
function recordSuiteFailure(suite, err) {
  suite.failedSubtests++, suite.firstSubtestError ??= err ?? makeTestFailure("suite failed");
}
async function drainSubtestChain(node) {
  let chain;
  do {
    chain = node.subtestChain;
    try {
      await chain;
    } catch {}
  } while (chain !== node.subtestChain);
}
function scheduleSuiteSubtest(parent, suite, build, ownTodo) {
  let run = async () => {
    if (build !== void 0)
      try {
        await build;
      } catch (err) {
        recordSuiteFailure(suite, err), traceError(suite, err);
      }
    try {
      await runOwnBeforeHooks(suite);
    } catch (err) {
      recordSuiteFailure(suite, err), traceHookError(suite, "before", err);
    }
    await drainSubtestChain(suite);
    for (let hook of suite.hooks.after)
      try {
        await runHook(hook, suite, suite.getSuiteCtx());
      } catch (err) {
        recordSuiteFailure(suite, err), traceHookError(suite, "after", err);
      }
    if (endTrace(suite), suite.finished = !0, suite.passed = suite.failedSubtests === 0, runChildReporterEnabled)
      emitRunChildEvent(suite.passed ? "test:pass" : "test:fail", {
        __proto__: null,
        name: suite.name,
        nesting: nestingOf(suite),
        testNumber: 0,
        duration_ms: 0,
        type: "suite",
        tags: suite.tags,
        todo: suite.todoFlag ? suite.message ?? !0 : void 0,
        error: suite.passed ? void 0 : serializeRunError(makeTestFailure(`${suite.failedSubtests} subtest${suite.failedSubtests > 1 ? "s" : ""} failed`, "subtestsFailed"))
      });
    if (suite.failedSubtests > 0 && !ownTodo)
      parent.failedSubtests++, parent.firstSubtestError ??= suite.firstSubtestError;
  };
  return (parent.subtestChain = parent.subtestChain.then(run)).then(() => {
    return;
  });
}
function bunTest() {
  return jest(Bun.main);
}
function bunTestOptions(options) {
  let { timeout } = options;
  if (timeout === 1 / 0)
    return { timeout };
  if (typeof timeout === "number" && Number.isFinite(timeout))
    return { timeout: Math.max(timeout, 5000) };
  return;
}
function currentCollectionParent() {
  let node = currentNode();
  if (node !== void 0 && !node.isExecutionPhase && node.isSuite)
    return node;
  return getRootNode();
}
function createTopLevelTestRunner(node, fn, declaredTodo = !1) {
  return (done) => {
    let todoBefore = node.todoFlag;
    executeTestNode(node, fn).then((failure) => {
      if (node.skipped)
        markCurrentResult(!1, done);
      else if (node.todoFlag && !declaredTodo && (runChildReporterEnabled || !todoBefore))
        markCurrentResult(!0, done);
      else {
        done(failure);
        return;
      }
      done(void 0);
    }, (err) => done(err));
  };
}
function addTest(arg0, arg1, arg2, executionParent, mode) {
  let { name, options, fn } = parseTestArgs(arg0, arg1, arg2), { ownTags } = validateTestOptions(options), runningNode = executionParent ?? currentNode();
  if (runningNode !== void 0) {
    if (runningNode.finished)
      return Promise.resolve(void 0);
    if (runningNode.isRunning()) {
      let child = new TestNode(name, runningNode, options, !1, !0);
      if (child.ownTags = ownTags, mode === "skip" || options.skip)
        return (runningNode.subtestChain = runningNode.subtestChain.then(() => {
          traceSkipped(child), reportDirectiveOnlyNode(child, "skip");
        })).then(() => {
          return;
        });
      let ownTodo = mode === "todo" || !!options.todo;
      if (ownTodo)
        child.todoFlag = !0;
      return scheduleSubtest(runningNode, child, fn, ownTodo);
    }
  }
  let parent = currentCollectionParent(), node = new TestNode(name, parent, options, !1, !1);
  node.ownTags = ownTags, traceRootOf(node);
  let { test } = bunTest(), passOptions = bunTestOptions(options), effectiveMode = mode === "skip" || options.skip ? "skip" : mode === "todo" || options.todo ? "todo" : void 0;
  if (effectiveMode === "todo" || effectiveMode === "skip") {
    if (runChildReporterEnabled && effectiveMode === "skip") {
      let runner = function(done) {
        traceSkipped(node), reportDirectiveOnlyNode(node, "skip"), markCurrentResult(!1, done), done(void 0);
      };
      if (passOptions !== void 0)
        test(name, runner, passOptions);
      else
        test(name, runner);
      return Promise.resolve(void 0);
    }
    if (runChildReporterEnabled && effectiveMode === "todo") {
      node.todoFlag = !0;
      let runner = createTopLevelTestRunner(node, fn);
      if (passOptions !== void 0)
        test(name, runner, passOptions);
      else
        test(name, runner);
      return Promise.resolve(void 0);
    }
    let register = effectiveMode === "todo" ? test.todo : test.skip, body = effectiveMode === "todo" ? createTopLevelTestRunner(node, fn, !0) : kDefaultFunction;
    if (passOptions !== void 0)
      register(name, body, passOptions);
    else
      register(name, body);
    if (effectiveMode === "skip")
      traceSkipped(node);
    return Promise.resolve(void 0);
  }
  let runner = createTopLevelTestRunner(node, fn);
  if (passOptions !== void 0)
    test(name, runner, passOptions);
  else
    test(name, runner);
  return Promise.resolve(void 0);
}
function addSuite(arg0, arg1, arg2, executionParent, mode) {
  let { name, options, fn } = parseTestArgs(arg0, arg1, arg2), { ownTags } = validateTestOptions(options), runningNode = executionParent ?? currentNode();
  if (runningNode !== void 0 && runningNode.finished)
    return Promise.resolve(void 0);
  if (runningNode !== void 0 && runningNode.isRunning()) {
    let suite = new TestNode(name, runningNode, options, !0, !0);
    if (suite.ownTags = ownTags, mode === "skip" || options.skip)
      return (runningNode.subtestChain = runningNode.subtestChain.then(() => {
        traceSkipped(suite), reportDirectiveOnlyNode(suite, "skip");
      })).then(() => {
        return;
      });
    let ownTodo = mode === "todo" || !!options.todo;
    if (ownTodo)
      suite.todoFlag = !0;
    let gate = Promise.withResolvers();
    suite.subtestChain = runningNode.subtestChain.then(() => gate.promise);
    let build;
    try {
      startTrace(suite), build = runInTrace(suite, () => fn(suite.getSuiteCtx()));
    } catch (err) {
      recordSuiteFailure(suite, err), traceError(suite, err);
    }
    if (build != null && typeof build.then === "function")
      build.then(gate.resolve, gate.resolve);
    else
      gate.resolve(), build = void 0;
    return scheduleSuiteSubtest(runningNode, suite, build, ownTodo);
  }
  let parent = currentCollectionParent(), suiteNode = new TestNode(name, parent, options, !0, !1);
  suiteNode.ownTags = ownTags, traceRootOf(suiteNode);
  let { describe } = bunTest(), effectiveMode = mode === "skip" || options.skip ? "skip" : mode === "todo" || options.todo ? "todo" : void 0, body = effectiveMode === "skip" ? kDefaultFunction : fn, wrapped = () => isTraced() ? collectTracedSuite(suiteNode, body) : runWithNode(suiteNode, () => body(suiteNode.getSuiteCtx())), passOptions = bunTestOptions(options), register = describe;
  if (effectiveMode === "skip")
    register = describe.skip;
  else if (effectiveMode === "todo")
    suiteNode.todoFlag = !0, register = runChildReporterEnabled ? describe : describe.todo;
  if (effectiveMode !== void 0)
    reportDirectiveOnlyNode(suiteNode, effectiveMode);
  if (passOptions !== void 0)
    register(name, wrapped, passOptions);
  else
    register(name, wrapped);
  return Promise.resolve(void 0);
}
function test(arg0, arg1, arg2) {
  return addTest(arg0, arg1, arg2, void 0);
}
test.skip = function(arg0, arg1, arg2) {
  return addTest(arg0, arg1, arg2, void 0, "skip");
};
test.todo = function(arg0, arg1, arg2) {
  return addTest(arg0, arg1, arg2, void 0, "todo");
};
test.only = function(arg0, arg1, arg2) {
  return addTest(arg0, arg1, arg2, void 0);
};
function describe(arg0, arg1, arg2) {
  return addSuite(arg0, arg1, arg2, void 0);
}
describe.skip = function(arg0, arg1, arg2) {
  return addSuite(arg0, arg1, arg2, void 0, "skip");
};
describe.todo = function(arg0, arg1, arg2) {
  return addSuite(arg0, arg1, arg2, void 0, "todo");
};
describe.only = function(arg0, arg1, arg2) {
  return addSuite(arg0, arg1, arg2, void 0);
};
function hookOwner() {
  let node = currentNode();
  if (node !== void 0)
    return node;
  return getRootNode();
}
function hookArgFor(node) {
  return node.isSuite && node.parent !== void 0 ? node.getSuiteCtx() : node.getCtx();
}
function before(arg0, arg1) {
  let hook = createHook(arg0, arg1), owner = hookOwner();
  if (owner.isRunning()) {
    if (owner.hooks.before.push(hook), owner.started && !owner.finished)
      scheduleImmediateBeforeHook(owner, hook, hookArgFor(owner));
    return;
  }
  let { beforeAll } = bunTest();
  beforeAll((done) => {
    Promise.resolve(runHook(hook, owner, hookArgFor(owner))).then(() => done(), (err) => {
      traceHookError(owner, "before", err), done(err ?? Error("before hook failed"));
    });
  });
}
function after(arg0, arg1) {
  let hook = createHook(arg0, arg1), owner = hookOwner();
  if (owner.isRunning()) {
    owner.hooks.after.push(hook);
    return;
  }
  registerAfterAll(owner, hook);
}
function beforeEach(arg0, arg1) {
  hookOwner().hooks.beforeEach.push(createHook(arg0, arg1));
}
function afterEach(arg0, arg1) {
  hookOwner().hooks.afterEach.push(createHook(arg0, arg1));
}
function setDefaultSnapshotSerializer(_serializers) {
  throwNotImplemented("setDefaultSnapshotSerializer()", 5090, "Use `bun:test` in the interim.");
}
function setResolveSnapshotPath(_fn) {
  throwNotImplemented("setResolveSnapshotPath()", 5090, "Use `bun:test` in the interim.");
}
test.describe = describe;
test.suite = describe;
test.test = test;
test.it = test;
test.before = before;
test.after = after;
test.beforeEach = beforeEach;
test.afterEach = afterEach;
test.assert = assert;
test.snapshot = {
  setDefaultSnapshotSerializer,
  setResolveSnapshotPath
};
test.run = run;
test.mock = mock;
test.getTestContext = getTestContext;
var in_default = test;
module.exports = in_default;

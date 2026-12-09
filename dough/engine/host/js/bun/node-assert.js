// From Bun's src/js/node/assert by tools/port-node.ts
"use strict";
const { $ERR_AMBIGUOUS_ARGUMENT, $ERR_CONSTRUCT_CALL_REQUIRED, $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_INVALID_RETURN_VALUE, $ERR_MISSING_ARGS, $natives } = require("internal/node-natives");
var { isPromise, isRegExp } = require("util/types"), { innerOk } = require("internal/bun/assert/utils"), { validateFunction, validateOneOf } = require("internal/bun/validators"), ArrayPrototypeIndexOf = Array.prototype.indexOf, ArrayPrototypeJoin = Array.prototype.join, ArrayPrototypePush = Array.prototype.push, ArrayPrototypeSlice = Array.prototype.slice, nodePartialDeepStrictEqual = $natives.jsFunctionPartialDeepStrictEqual, NumberIsNaN = Number.isNaN, { assign: ObjectAssign, defineProperty: ObjectDefineProperty, getOwnPropertyDescriptor: ObjectGetOwnPropertyDescriptor, is: ObjectIs, keys: ObjectKeys } = Object, ObjectPrototypeIsPrototypeOf = Object.prototype.isPrototypeOf, RegExpPrototypeExec = RegExp.prototype.exec, StringPrototypeIndexOf = String.prototype.indexOf, StringPrototypeSlice = String.prototype.slice, StringPrototypeSplit = String.prototype.split, kOptions = Symbol("options"), { isDeepStrictEqual } = require("internal/bun/util/comparisons");
function isDeepEqual(a, b) {
  return Bun.deepEquals(a, b, !1);
}
var _inspect;
function lazyInspect() {
  if (_inspect === void 0)
    _inspect = require("internal/bun/util/inspect").inspect;
  return _inspect;
}
var AssertionError;
function loadAssertionError() {
  if (AssertionError === void 0)
    AssertionError = require("internal/bun/assert/assertion_error");
}
var warned = !1, assert = ok, in_default = assert, NO_EXCEPTION_SENTINEL = {};
function Assert(options) {
  if (!new.target)
    throw $ERR_CONSTRUCT_CALL_REQUIRED("Class constructor Assert cannot be invoked without `new`");
  options = ObjectAssign({ __proto__: null, strict: !0, skipPrototype: !1 }, options);
  let { diff } = options;
  if (diff !== void 0)
    validateOneOf(diff, "options.diff", ["simple", "full"]);
  if (loadAssertionError(), this.AssertionError = AssertionError, ObjectDefineProperty(this, kOptions, {
    __proto__: null,
    value: options,
    enumerable: !1,
    configurable: !1,
    writable: !1
  }), options.strict)
    this.equal = this.strictEqual, this.deepEqual = this.deepStrictEqual, this.notEqual = this.notStrictEqual, this.notDeepEqual = this.notDeepStrictEqual;
}
Assert.prototype = {};
ObjectDefineProperty(Assert.prototype, "constructor", {
  __proto__: null,
  value: Assert,
  writable: !0,
  enumerable: !1,
  configurable: !0
});
function innerFail(obj) {
  let objMessage = obj.message;
  if (objMessage instanceof Error)
    throw objMessage;
  if (AssertionError === void 0)
    loadAssertionError();
  throw new AssertionError(obj);
}
function fail(actual, expected, message, operator, stackStartFn) {
  let argsLen = arguments.length, internalMessage = !1;
  if (actual == null && argsLen <= 1)
    internalMessage = !0, message = "Failed";
  else if (argsLen === 1)
    message = actual, actual = void 0;
  else {
    if (warned === !1)
      warned = !0, process.emitWarning("assert.fail() with more than one argument is deprecated. Please use assert.strictEqual() instead or only pass a message.", "DeprecationWarning", "DEP0094");
    if (argsLen === 2)
      operator = "!=";
  }
  if (message instanceof Error)
    throw message;
  let errArgs = {
    actual,
    expected,
    operator: operator === void 0 ? "fail" : operator,
    stackStartFn: stackStartFn || fail,
    message,
    diff: this?.[kOptions]?.diff
  };
  if (AssertionError === void 0)
    loadAssertionError();
  let err = new AssertionError(errArgs);
  if (internalMessage)
    err.generatedMessage = !0;
  throw err;
}
Assert.prototype.fail = fail;
Object.defineProperty(assert, "AssertionError", {
  get() {
    return loadAssertionError(), AssertionError;
  },
  set(value) {
    Object.defineProperty(this, "AssertionError", { value, writable: !0, enumerable: !0, configurable: !0 });
  },
  configurable: !0,
  enumerable: !0
});
function ok(...args) {
  innerOk(ok, args.length, ...args);
}
Assert.prototype.ok = function ok(...args) {
  innerOk(ok, args.length, ...args);
};
Assert.prototype.equal = function equal(actual, expected, message) {
  if (arguments.length < 2)
    throw $ERR_MISSING_ARGS("actual", "expected");
  if (actual != expected && (!NumberIsNaN(actual) || !NumberIsNaN(expected)))
    innerFail({
      actual,
      expected,
      message,
      operator: "==",
      stackStartFn: equal,
      diff: this?.[kOptions]?.diff
    });
};
Assert.prototype.notEqual = function notEqual(actual, expected, message) {
  if (arguments.length < 2)
    throw $ERR_MISSING_ARGS("actual", "expected");
  if (actual == expected || NumberIsNaN(actual) && NumberIsNaN(expected))
    innerFail({
      actual,
      expected,
      message,
      operator: "!=",
      stackStartFn: notEqual,
      diff: this?.[kOptions]?.diff
    });
};
Assert.prototype.deepEqual = function deepEqual(actual, expected, message) {
  if (arguments.length < 2)
    throw $ERR_MISSING_ARGS("actual", "expected");
  if (!isDeepEqual(actual, expected))
    innerFail({
      actual,
      expected,
      message,
      operator: "deepEqual",
      stackStartFn: deepEqual,
      diff: this?.[kOptions]?.diff
    });
};
Assert.prototype.notDeepEqual = function notDeepEqual(actual, expected, message) {
  if (arguments.length < 2)
    throw $ERR_MISSING_ARGS("actual", "expected");
  if (isDeepEqual(actual, expected))
    innerFail({
      actual,
      expected,
      message,
      operator: "notDeepEqual",
      stackStartFn: notDeepEqual,
      diff: this?.[kOptions]?.diff
    });
};
Assert.prototype.deepStrictEqual = function deepStrictEqual(actual, expected, message) {
  if (arguments.length < 2)
    throw $ERR_MISSING_ARGS("actual", "expected");
  if (!isDeepStrictEqual(actual, expected, this?.[kOptions]?.skipPrototype))
    innerFail({
      actual,
      expected,
      message,
      operator: "deepStrictEqual",
      stackStartFn: deepStrictEqual,
      diff: this?.[kOptions]?.diff
    });
};
Assert.prototype.notDeepStrictEqual = notDeepStrictEqual;
function notDeepStrictEqual(actual, expected, message) {
  if (arguments.length < 2)
    throw $ERR_MISSING_ARGS("actual", "expected");
  if (isDeepStrictEqual(actual, expected, this?.[kOptions]?.skipPrototype))
    innerFail({
      actual,
      expected,
      message,
      operator: "notDeepStrictEqual",
      stackStartFn: notDeepStrictEqual,
      diff: this?.[kOptions]?.diff
    });
}
Assert.prototype.strictEqual = function strictEqual(actual, expected, message) {
  if (arguments.length < 2)
    throw $ERR_MISSING_ARGS("actual", "expected");
  if (!ObjectIs(actual, expected))
    innerFail({
      actual,
      expected,
      message,
      operator: "strictEqual",
      stackStartFn: strictEqual,
      diff: this?.[kOptions]?.diff
    });
};
Assert.prototype.notStrictEqual = function notStrictEqual(actual, expected, message) {
  if (arguments.length < 2)
    throw $ERR_MISSING_ARGS("actual", "expected");
  if (ObjectIs(actual, expected))
    innerFail({
      actual,
      expected,
      message,
      operator: "notStrictEqual",
      stackStartFn: notStrictEqual,
      diff: this?.[kOptions]?.diff
    });
};
Assert.prototype.partialDeepStrictEqual = function partialDeepStrictEqual(actual, expected, message) {
  if (arguments.length < 2)
    throw $ERR_MISSING_ARGS("actual", "expected");
  if (!nodePartialDeepStrictEqual(actual, expected))
    innerFail({
      actual,
      expected,
      message,
      operator: "partialDeepStrictEqual",
      stackStartFn: partialDeepStrictEqual,
      diff: this?.[kOptions]?.diff
    });
};

class Comparison {
  constructor(obj, keys, actual) {
    for (let key of keys)
      if (key in obj)
        if (actual !== void 0 && typeof actual[key] === "string" && isRegExp(obj[key]) && RegExpPrototypeExec.call(obj[key], actual[key]) !== null)
          this[key] = actual[key];
        else
          this[key] = obj[key];
  }
}
function compareExceptionKey(actual, expected, key, message, keys, fn) {
  if (!(key in actual) || !isDeepStrictEqual(actual[key], expected[key])) {
    if (!message) {
      let a = new Comparison(actual, keys), b = new Comparison(expected, keys, actual);
      if (AssertionError === void 0)
        loadAssertionError();
      let err = new AssertionError({
        actual: a,
        expected: b,
        operator: "deepStrictEqual",
        stackStartFn: fn
      });
      throw err.actual = actual, err.expected = expected, err.operator = fn.name, err;
    }
    innerFail({
      actual,
      expected,
      message,
      operator: fn.name,
      stackStartFn: fn
    });
  }
}
function expectedException(actual, expected, message, fn) {
  let generatedMessage = !1, throwError = !1;
  if (typeof expected !== "function")
    if (isRegExp(expected)) {
      let str = String(actual);
      if (RegExpPrototypeExec.call(expected, str) !== null)
        return;
      let inspect = lazyInspect();
      if (!message)
        generatedMessage = !0, message = `The input did not match the regular expression ${inspect(expected)}. Input:

${inspect(str)}
`;
      throwError = !0;
    } else if (typeof actual !== "object" || actual === null) {
      if (AssertionError === void 0)
        loadAssertionError();
      let err = new AssertionError({
        actual,
        expected,
        message,
        operator: "deepStrictEqual",
        stackStartFn: fn
      });
      throw err.operator = fn.name, err;
    } else {
      let keys = ObjectKeys(expected);
      if (expected instanceof Error)
        ArrayPrototypePush.call(keys, "name", "message");
      else if (keys.length === 0)
        throw $ERR_INVALID_ARG_VALUE("error", expected, "may not be an empty object");
      for (let key of keys) {
        if (typeof actual[key] === "string" && isRegExp(expected[key]) && RegExpPrototypeExec.call(expected[key], actual[key]) !== null)
          continue;
        compareExceptionKey(actual, expected, key, message, keys, fn);
      }
      return;
    }
  else if (expected.prototype !== void 0 && actual instanceof expected)
    return;
  else if (ObjectPrototypeIsPrototypeOf.call(Error, expected)) {
    if (!message)
      if (generatedMessage = !0, message = `The error is expected to be an instance of "${expected.name}". Received `, Error.isError(actual)) {
        let name = actual.constructor?.name || actual.name;
        if (expected.name === name)
          message += "an error with identical name but a different prototype.";
        else
          message += `"${name}"`;
        let actualMessage = actual.message;
        if (actualMessage)
          message += `

Error message:

${actualMessage}`;
      } else
        message += `"${lazyInspect()(actual, { depth: -1 })}"`;
    throwError = !0;
  } else {
    let res = expected.apply({}, [actual]);
    if (res !== !0) {
      if (!message) {
        generatedMessage = !0;
        let name = expected.name ? `"${expected.name}" ` : "", inspect = lazyInspect();
        if (message = `The ${name}validation function is expected to return "true". Received ${inspect(res)}`, Error.isError(actual))
          message += `

Caught error:

${actual}`;
      }
      throwError = !0;
    }
  }
  if (throwError) {
    if (AssertionError === void 0)
      loadAssertionError();
    let err = new AssertionError({
      actual,
      expected,
      message,
      operator: fn.name,
      stackStartFn: fn
    });
    throw err.generatedMessage = generatedMessage, err;
  }
}
function getActual(fn) {
  validateFunction(fn, "fn");
  try {
    fn();
  } catch (e) {
    return e;
  }
  return NO_EXCEPTION_SENTINEL;
}
function checkIsPromise(obj) {
  return isPromise(obj) || obj !== null && typeof obj === "object" && typeof obj.then === "function" && typeof obj.catch === "function";
}
async function waitForActual(promiseFn) {
  let resultPromise;
  if (typeof promiseFn === "function") {
    if (resultPromise = promiseFn(), !checkIsPromise(resultPromise))
      throw $ERR_INVALID_RETURN_VALUE("instance of Promise", "promiseFn", resultPromise);
  } else if (checkIsPromise(promiseFn))
    resultPromise = promiseFn;
  else
    throw $ERR_INVALID_ARG_TYPE("promiseFn", ["Function", "Promise"], promiseFn);
  try {
    await resultPromise;
  } catch (e) {
    return e;
  }
  return NO_EXCEPTION_SENTINEL;
}
function expectsError(stackStartFn, actual, error, message) {
  if (typeof error === "string") {
    if (arguments.length === 4)
      throw $ERR_INVALID_ARG_TYPE("error", ["Object", "Error", "Function", "RegExp"], error);
    if (typeof actual === "object" && actual !== null) {
      if (actual.message === error)
        throw $ERR_AMBIGUOUS_ARGUMENT("error/message", `The error message "${actual.message}" is identical to the message.`);
      if (Object.keys(error).length === 0)
        throw $ERR_INVALID_ARG_VALUE("error", error, "may not be an empty object");
    } else if (actual === error)
      throw $ERR_AMBIGUOUS_ARGUMENT("error/message", `The error "${actual}" is identical to the message.`);
    message = error, error = void 0;
  } else if (error != null && typeof error !== "object" && typeof error !== "function")
    throw $ERR_INVALID_ARG_TYPE("error", ["Object", "Error", "Function", "RegExp"], error);
  if (actual === NO_EXCEPTION_SENTINEL) {
    let details = "";
    if (error?.name)
      details += ` (${error.name})`;
    details += message ? `: ${message}` : ".";
    let fnType = stackStartFn === kQualifiedStackNames["assert.rejects"] ? "rejection" : "exception";
    innerFail({
      actual: void 0,
      expected: error,
      operator: stackStartFn.name,
      message: `Missing expected ${fnType}${details}`,
      stackStartFn
    });
  }
  if (!error)
    return;
  expectedException(actual, error, message, stackStartFn);
}
function hasMatchingError(actual, expected) {
  if (typeof expected !== "function") {
    if (isRegExp(expected)) {
      let str = String(actual);
      return RegExpPrototypeExec.call(expected, str) !== null;
    }
    throw $ERR_INVALID_ARG_TYPE("expected", ["Function", "RegExp"], expected);
  }
  if (expected.prototype !== void 0 && actual instanceof expected)
    return !0;
  if (ObjectPrototypeIsPrototypeOf.call(Error, expected))
    return !1;
  return expected.apply({}, [actual]) === !0;
}
function expectsNoError(stackStartFn, actual, error, message) {
  if (actual === NO_EXCEPTION_SENTINEL)
    return;
  if (typeof error === "string")
    message = error, error = void 0;
  if (!error || hasMatchingError(actual, error)) {
    let details = message ? `: ${message}` : ".", fnType = stackStartFn === kQualifiedStackNames["assert.doesNotReject"] ? "rejection" : "exception";
    innerFail({
      actual,
      expected: error,
      operator: stackStartFn.name,
      message: `Got unwanted ${fnType}${details}
Actual message: "${actual?.message}"`,
      stackStartFn
    });
  }
  throw actual;
}
Assert.prototype.throws = function throws(promiseFn, ...args) {
  expectsError(throws, getActual(promiseFn), ...args);
};
var kQualifiedStackNames = {
  async "assert.rejects"(block, ...args) {
    expectsError(kQualifiedStackNames["assert.rejects"], await waitForActual(block), ...args);
  },
  async "assert.doesNotReject"(fn, ...args) {
    expectsNoError(kQualifiedStackNames["assert.doesNotReject"], await waitForActual(fn), ...args);
  }
};
Assert.prototype.rejects = kQualifiedStackNames["assert.rejects"];
Object.defineProperty(Assert.prototype.rejects, "name", { value: "rejects", configurable: !0 });
Assert.prototype.doesNotThrow = function doesNotThrow(fn, ...args) {
  expectsNoError(doesNotThrow, getActual(fn), ...args);
};
Assert.prototype.doesNotReject = kQualifiedStackNames["assert.doesNotReject"];
Object.defineProperty(Assert.prototype.doesNotReject, "name", { value: "doesNotReject", configurable: !0 });
Assert.prototype.ifError = function ifError(err) {
  if (err !== null && err !== void 0) {
    let message = "ifError got unwanted exception: ", errMessage = typeof err === "object" ? err.message : void 0;
    if (typeof errMessage === "string") {
      let errConstructor;
      if (errMessage.length === 0 && (errConstructor = err.constructor))
        message += errConstructor.name;
      else
        message += errMessage;
    } else {
      let inspect = lazyInspect();
      message += inspect(err);
    }
    if (AssertionError === void 0)
      loadAssertionError();
    let newErr = new AssertionError({
      actual: err,
      expected: null,
      operator: "ifError",
      message,
      stackStartFn: ifError,
      diff: this?.[kOptions]?.diff
    }), origStack = err.stack;
    if (typeof origStack === "string") {
      let origStackStart = StringPrototypeIndexOf.call(origStack, `
    at`);
      if (origStackStart !== -1) {
        let originalFrames = StringPrototypeSplit.call(StringPrototypeSlice.call(origStack, origStackStart + 1), `
`), newFrames = StringPrototypeSplit.call(newErr.stack, `
`);
        for (let errFrame of originalFrames) {
          let pos = ArrayPrototypeIndexOf.call(newFrames, errFrame);
          if (pos !== -1) {
            newFrames = ArrayPrototypeSlice.call(newFrames, 0, pos);
            break;
          }
        }
        let stackStart = ArrayPrototypeJoin.call(newFrames, `
`), stackEnd = ArrayPrototypeJoin.call(originalFrames, `
`);
        newErr.stack = `${stackStart}
${stackEnd}`;
      }
    }
    throw newErr;
  }
};
function internalMatch(string, regexp, message, fn) {
  if (!isRegExp(regexp))
    throw $ERR_INVALID_ARG_TYPE("regexp", ["RegExp"], regexp);
  let match = fn === Assert.prototype.match;
  if (typeof string !== "string" || RegExpPrototypeExec.call(regexp, string) !== null !== match) {
    if (message instanceof Error)
      throw message;
    let generatedMessage = !message, inspect = lazyInspect();
    if (message ||= typeof string !== "string" ? `The "string" argument must be of type string. Received type ${typeof string} (${inspect(string)})` : (match ? "The input did not match the regular expression " : "The input was expected to not match the regular expression ") + `${inspect(regexp)}. Input:

${inspect(string)}
`, AssertionError === void 0)
      loadAssertionError();
    let err = new AssertionError({
      actual: string,
      expected: regexp,
      message,
      operator: fn.name,
      stackStartFn: fn
    });
    throw err.generatedMessage = generatedMessage, err;
  }
}
Assert.prototype.match = function match(string, regexp, message) {
  internalMatch(string, regexp, message, match);
};
Assert.prototype.doesNotMatch = function doesNotMatch(string, regexp, message) {
  internalMatch(string, regexp, message, doesNotMatch);
};
var CallTracker;
Object.defineProperty(assert, "CallTracker", {
  get() {
    if (CallTracker === void 0) {
      let { deprecate } = require("internal/bun/util/deprecate");
      CallTracker = deprecate(require("internal/bun/assert/calltracker"), "assert.CallTracker is deprecated.", "DEP0173");
    }
    return CallTracker;
  },
  set(value) {
    Object.defineProperty(this, "CallTracker", { value, writable: !0, enumerable: !0, configurable: !0 });
  },
  configurable: !0,
  enumerable: !0
});
function strict(...args) {
  innerOk(strict, args.length, ...args);
}
for (let name of [
  "ok",
  "fail",
  "equal",
  "notEqual",
  "deepEqual",
  "notDeepEqual",
  "deepStrictEqual",
  "notDeepStrictEqual",
  "strictEqual",
  "notStrictEqual",
  "partialDeepStrictEqual",
  "match",
  "doesNotMatch",
  "throws",
  "rejects",
  "doesNotThrow",
  "doesNotReject",
  "ifError"
])
  assert[name] = Assert.prototype[name];
for (let key of ObjectKeys(assert))
  ObjectDefineProperty(strict, key, ObjectGetOwnPropertyDescriptor(assert, key));
assert.strict = ObjectAssign(strict, {
  equal: assert.strictEqual,
  deepEqual: assert.deepStrictEqual,
  notEqual: assert.notStrictEqual,
  notDeepEqual: assert.notDeepStrictEqual
});
assert.strict.Assert = Assert;
assert.strict.strict = assert.strict;
assert.Assert = Assert;
module.exports = in_default;

// From src/js/node/assert.ts:
// Copied from Node.js (src/lib/assert.js)
// Originally from narwhal.js (http://narwhaljs.org)
// Copyright (c) 2009 Thomas Robinson <280north.com>
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the 'Software'), to
// deal in the Software without restriction, including without limitation the
// rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
// sell copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED 'AS IS', WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN
// ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
// WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

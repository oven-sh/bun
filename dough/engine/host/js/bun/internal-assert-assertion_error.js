// From Bun's src/js/internal/assert/assertion_error by tools/port-node.ts
"use strict";
const { $isUndefinedOrNull } = require("internal/node-natives");
var { SafeSet } = require("internal/bun/primordials"), { inspect } = require("internal/bun/util/inspect"), colors = require("internal/bun/util/colors"), { validateObject } = require("internal/bun/validators"), { printMyersDiff, printSimpleMyersDiff } = require("internal/bun/assert/myers_diff"), ErrorCaptureStackTrace = Error.captureStackTrace, { assign: ObjectAssign, defineProperty: ObjectDefineProperty, getPrototypeOf: ObjectGetPrototypeOf } = Object, ObjectPrototypeHasOwnProperty = Object.prototype.hasOwnProperty, ArrayPrototypeJoin = Array.prototype.join, ArrayPrototypePop = Array.prototype.pop, ArrayPrototypeSlice = Array.prototype.slice, StringPrototypeRepeat = String.prototype.repeat, StringPrototypeSlice = String.prototype.slice, StringPrototypeSplit = String.prototype.split, kReadableOperator = {
  deepStrictEqual: "Expected values to be strictly deep-equal:",
  strictEqual: "Expected values to be strictly equal:",
  strictEqualObject: 'Expected "actual" to be reference-equal to "expected":',
  deepEqual: "Expected values to be loosely deep-equal:",
  notDeepStrictEqual: 'Expected "actual" not to be strictly deep-equal to:',
  notStrictEqual: 'Expected "actual" to be strictly unequal to:',
  notStrictEqualObject: 'Expected "actual" not to be reference-equal to "expected":',
  notDeepEqual: 'Expected "actual" not to be loosely deep-equal to:',
  notIdentical: "Values have same structure but are not reference-equal:",
  notDeepEqualUnequal: "Expected values not to be loosely deep-equal:",
  partialDeepStrictEqual: "Expected values to be partially and strictly deep-equal:"
};
var kMethodsWithCustomMessageDiff = new SafeSet(["deepStrictEqual", "strictEqual", "partialDeepStrictEqual"]);
function copyError(source) {
  let target = ObjectAssign({ __proto__: ObjectGetPrototypeOf(source) }, source);
  if (ObjectDefineProperty(target, "message", {
    __proto__: null,
    value: source.message
  }), ObjectPrototypeHasOwnProperty.call(source, "cause")) {
    let { cause } = source;
    if (Error.isError(cause))
      cause = copyError(cause);
    ObjectDefineProperty(target, "cause", { __proto__: null, value: cause });
  }
  return target;
}
function inspectValue(val) {
  return inspect(val, {
    compact: !1,
    customInspect: !1,
    depth: 1000,
    maxArrayLength: 1 / 0,
    showHidden: !1,
    showProxy: !1,
    sorted: !0,
    getters: !0
  });
}
function getErrorMessage(operator, message) {
  return message || kReadableOperator[operator];
}
function checkOperator(actual, expected, operator) {
  if (operator === "strictEqual" && (typeof actual === "object" && actual !== null && typeof expected === "object" && expected !== null || typeof actual === "function" && typeof expected === "function"))
    operator = "strictEqualObject";
  return operator;
}
function getColoredMyersDiff(actual, expected) {
  let header = `${colors.green}actual${colors.white} ${colors.red}expected${colors.white}`, skipped = !1;
  return { message: printSimpleMyersDiff(actual, expected), header, skipped: !1 };
}
function getStackedDiff(actual, expected) {
  let isStringComparison = typeof actual === "string" && typeof expected === "string", message = `
${colors.green}+${colors.white} ${actual}
${colors.red}- ${colors.white}${expected}`, stringsLen = actual.length + expected.length, maxTerminalLength = process.stderr.isTTY ? process.stderr.columns : 80;
  if (isStringComparison && stringsLen <= maxTerminalLength) {
    let indicatorIdx = -1;
    for (let i = 0;i < actual.length; i++)
      if (actual[i] !== expected[i]) {
        if (i >= 3)
          indicatorIdx = i;
        break;
      }
    if (indicatorIdx !== -1)
      message += `
${StringPrototypeRepeat.call(" ", indicatorIdx + 2)}^`;
  }
  return { message };
}
function getSimpleDiff(originalActual, actual, originalExpected, expected) {
  let stringsLen = actual.length + expected.length;
  if (typeof originalActual === "string")
    stringsLen -= 2;
  if (typeof originalExpected === "string")
    stringsLen -= 2;
  if (stringsLen <= 12 && (originalActual !== 0 || originalExpected !== 0))
    return { message: `${actual} !== ${expected}`, header: "" };
  if (typeof originalActual === "string" && typeof originalExpected === "string" && colors.hasColors)
    try {
      return getColoredMyersDiff(actual, expected);
    } catch {
      return getStackedDiff(actual, expected);
    }
  return getStackedDiff(actual, expected);
}
function isSimpleDiff(actual, inspectedActual, expected, inspectedExpected) {
  if (inspectedActual.length > 1 || inspectedExpected.length > 1)
    return !1;
  return typeof actual !== "object" || actual === null || typeof expected !== "object" || expected === null;
}
function createErrDiff(actual, expected, operator, customMessage, diffType = "simple") {
  operator = checkOperator(actual, expected, operator);
  let skipped = !1, message = "", inspectedActual = inspectValue(actual), inspectedExpected = inspectValue(expected), inspectedSplitActual = StringPrototypeSplit.call(inspectedActual, `
`), inspectedSplitExpected = StringPrototypeSplit.call(inspectedExpected, `
`), showSimpleDiff = isSimpleDiff(actual, inspectedSplitActual, expected, inspectedSplitExpected), header = `${colors.green}+ actual${colors.white} ${colors.red}- expected${colors.white}`;
  if (showSimpleDiff) {
    let simpleDiff = getSimpleDiff(actual, inspectedSplitActual[0], expected, inspectedSplitExpected[0]);
    message = simpleDiff.message;
    let simpleHeader = simpleDiff.header;
    if (typeof simpleHeader < "u")
      header = simpleHeader;
    if (simpleDiff.skipped)
      skipped = !0;
  } else if (inspectedActual === inspectedExpected) {
    if (operator = "notIdentical", inspectedSplitActual.length > 50 && diffType !== "full")
      message = `${ArrayPrototypeJoin.call(ArrayPrototypeSlice.call(inspectedSplitActual, 0, 50), `
`)}
...}`, skipped = !0;
    else
      message = ArrayPrototypeJoin.call(inspectedSplitActual, `
`);
    header = "";
  } else {
    let checkCommaDisparity = actual != null && typeof actual === "object", myersDiffMessage;
    try {
      myersDiffMessage = printMyersDiff(inspectedActual, inspectedExpected, checkCommaDisparity);
    } catch {
      myersDiffMessage = void 0;
    }
    if (myersDiffMessage === void 0)
      message = `${ArrayPrototypeJoin.call(ArrayPrototypeSlice.call(inspectedSplitActual, 0, 50), `
`)}
...`, header = "", skipped = !0;
    else if (message = myersDiffMessage.message, myersDiffMessage.skipped)
      skipped = !0;
  }
  return `${`${getErrorMessage(operator, customMessage)}
${header}`}${skipped ? `
... Skipped lines` : ""}
${message}
`;
}
function addEllipsis(string) {
  let lines = StringPrototypeSplit.call(string, `
`, 11);
  if (lines.length > 10)
    return lines.length = 10, `${ArrayPrototypeJoin.call(lines, `
`)}
...`;
  else if (string.length > 512)
    return `${StringPrototypeSlice.call(string, 512)}...`;
  return string;
}

class AssertionError extends Error {
  generatedMessage;
  actual;
  expected;
  operator;
  constructor(options) {
    validateObject(options, "options");
    let {
      message,
      operator,
      stackStartFn,
      details,
      stackStartFunction,
      diff = "simple"
    } = options, { actual, expected } = options, limit = Error.stackTraceLimit;
    if (Error.stackTraceLimit = 0, message != null)
      if (kMethodsWithCustomMessageDiff.has(operator))
        super(createErrDiff(actual, expected, operator, message, diff));
      else
        super(String(message));
    else {
      if (colors.refresh(), typeof actual === "object" && actual !== null && typeof expected === "object" && expected !== null && "stack" in actual && actual instanceof Error && "stack" in expected && expected instanceof Error)
        actual = copyError(actual), expected = copyError(expected);
      if (kMethodsWithCustomMessageDiff.has(operator))
        super(createErrDiff(actual, expected, operator, message, diff));
      else if (operator === "notDeepStrictEqual" || operator === "notStrictEqual") {
        let base = kReadableOperator[operator], res = StringPrototypeSplit.call(inspectValue(actual), `
`);
        if (operator === "notStrictEqual" && (typeof actual === "object" && actual !== null || typeof actual === "function"))
          base = kReadableOperator.notStrictEqualObject;
        if (res.length > 50 && diff !== "full") {
          res[46] = `${colors.blue}...${colors.white}`;
          while (res.length > 47)
            ArrayPrototypePop.call(res);
        }
        if (res.length === 1)
          super(`${base}${res[0].length > 5 ? `

` : " "}${res[0]}`);
        else
          super(`${base}

${ArrayPrototypeJoin.call(res, `
`)}
`);
      } else {
        let res = inspectValue(actual), other = inspectValue(expected), knownOperator = kReadableOperator[operator];
        if (operator === "notDeepEqual" && res === other) {
          if (res = `${knownOperator}

${res}`, res.length > 1024 && diff !== "full")
            res = `${StringPrototypeSlice.call(res, 0, 1021)}...`;
          super(res);
        } else {
          if (res.length > 512 && diff !== "full")
            res = `${StringPrototypeSlice.call(res, 0, 509)}...`;
          if (other.length > 512 && diff !== "full")
            other = `${StringPrototypeSlice.call(other, 0, 509)}...`;
          if (operator === "deepEqual")
            res = `${knownOperator}

${res}

should loosely deep-equal

`;
          else {
            let newOp = kReadableOperator[`${operator}Unequal`];
            if (newOp)
              res = `${newOp}

${res}

should not loosely deep-equal

`;
            else
              other = ` ${operator} ${other}`;
          }
          super(`${res}${other}`);
        }
      }
    }
    if (Error.stackTraceLimit = limit, this.generatedMessage = !message, ObjectDefineProperty(this, "name", {
      __proto__: null,
      value: "AssertionError [ERR_ASSERTION]",
      enumerable: !1,
      writable: !0,
      configurable: !0
    }), this.code = "ERR_ASSERTION", details)
      for (let i = 0;i < details.length; i++)
        this["message " + i] = details[i].message, this["actual " + i] = details[i].actual, this["expected " + i] = details[i].expected, this["operator " + i] = details[i].operator, this["stack trace " + i] = details[i].stack;
    else
      this.actual = actual, this.expected = expected, this.operator = operator;
    ErrorCaptureStackTrace(this, stackStartFn || stackStartFunction);
    {
      let s = this.stack;
      if ($isUndefinedOrNull(s) || typeof s === "string" && s.indexOf(`
    at `) === -1)
        ErrorCaptureStackTrace(this, AssertionError);
    }
    this.stack, this.name = "AssertionError", this.diff = diff;
  }
  toString() {
    return `${this.name} [${this.code}]: ${this.message}`;
  }
  [inspect.custom](recurseTimes, ctx) {
    let tmpActual = this.actual, tmpExpected = this.expected;
    if (typeof this.actual === "string")
      this.actual = addEllipsis(this.actual);
    if (typeof this.expected === "string")
      this.expected = addEllipsis(this.expected);
    let result = inspect(this, {
      ...ctx,
      customInspect: !1,
      depth: 0
    });
    return this.actual = tmpActual, this.expected = tmpExpected, result;
  }
}
var in_default = AssertionError;
module.exports = in_default;

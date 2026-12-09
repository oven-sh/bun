// From Bun's src/js/internal/repl/node-errors by tools/port-node.ts
"use strict";
const { $ERR_CANNOT_WATCH_SIGINT, $ERR_INSPECTOR_NOT_AVAILABLE, $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_INVALID_CURSOR_POS, $ERR_INVALID_REPL_EVAL_CONFIG, $ERR_INVALID_REPL_INPUT, $ERR_INVALID_STATE, $ERR_MISSING_ARGS, $ERR_SCRIPT_EXECUTION_INTERRUPTED, $ERR_USE_AFTER_CLOSE, $makeAbortError } = require("internal/node-natives");
function ERR_INVALID_ARG_TYPE(...args) {
  return $ERR_INVALID_ARG_TYPE(...args);
}
function ERR_INVALID_ARG_VALUE(...args) {
  return $ERR_INVALID_ARG_VALUE(...args);
}
function ERR_MISSING_ARGS(...args) {
  return $ERR_MISSING_ARGS(...args);
}
function ERR_USE_AFTER_CLOSE(...args) {
  return $ERR_USE_AFTER_CLOSE(...args);
}
function ERR_INVALID_CURSOR_POS(...args) {
  return $ERR_INVALID_CURSOR_POS(...args);
}
function ERR_SCRIPT_EXECUTION_INTERRUPTED() {
  return $ERR_SCRIPT_EXECUTION_INTERRUPTED();
}
function ERR_INVALID_STATE(...args) {
  return $ERR_INVALID_STATE(...args);
}
function decorateNodeErrorStack(e) {
  if (typeof e?.stack === "string") {
    let nl = e.stack.indexOf(`
`);
    e.stack = e.toString() + (nl === -1 ? "" : e.stack.slice(nl));
  }
  return e;
}
function ERR_CANNOT_WATCH_SIGINT() {
  return decorateNodeErrorStack($ERR_CANNOT_WATCH_SIGINT("Cannot watch for interruptions when running asynchronously"));
}
function ERR_INSPECTOR_NOT_AVAILABLE() {
  return decorateNodeErrorStack($ERR_INSPECTOR_NOT_AVAILABLE("Inspector is not available"));
}
function ERR_INVALID_REPL_EVAL_CONFIG() {
  return decorateNodeErrorStack($ERR_INVALID_REPL_EVAL_CONFIG('Cannot specify both "breakEvalOnSigint" and "eval" for REPL'));
}
function ERR_INVALID_REPL_INPUT(message) {
  return decorateNodeErrorStack($ERR_INVALID_REPL_INPUT(message));
}
function AbortError(message = "The operation was aborted", options = void 0) {
  return $makeAbortError(message, options);
}
for (let fn of [
  ERR_INVALID_ARG_TYPE,
  ERR_INVALID_ARG_VALUE,
  ERR_MISSING_ARGS,
  ERR_USE_AFTER_CLOSE,
  ERR_INVALID_CURSOR_POS,
  ERR_SCRIPT_EXECUTION_INTERRUPTED,
  ERR_INVALID_STATE,
  ERR_CANNOT_WATCH_SIGINT,
  ERR_INSPECTOR_NOT_AVAILABLE,
  ERR_INVALID_REPL_EVAL_CONFIG,
  ERR_INVALID_REPL_INPUT
])
  Object.defineProperty(fn, Symbol.hasInstance, {
    __proto__: null,
    value: (e) => typeof e === "object" && e !== null && e.code === fn.name
  });
function isErrorStackTraceLimitWritable() {
  let desc = Object.getOwnPropertyDescriptor(Error, "stackTraceLimit");
  if (desc === void 0)
    return Object.isExtensible(Error);
  return Object.prototype.hasOwnProperty.call(desc, "writable") ? desc.writable : desc.set !== void 0;
}
var in_default = {
  isErrorStackTraceLimitWritable,
  AbortError,
  codes: {
    ERR_INVALID_ARG_TYPE,
    ERR_INVALID_ARG_VALUE,
    ERR_MISSING_ARGS,
    ERR_USE_AFTER_CLOSE,
    ERR_INVALID_CURSOR_POS,
    ERR_SCRIPT_EXECUTION_INTERRUPTED,
    ERR_INVALID_STATE,
    ERR_CANNOT_WATCH_SIGINT,
    ERR_INSPECTOR_NOT_AVAILABLE,
    ERR_INVALID_REPL_EVAL_CONFIG,
    ERR_INVALID_REPL_INPUT
  }
};
module.exports = in_default;

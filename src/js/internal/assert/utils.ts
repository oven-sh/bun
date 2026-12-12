// Ported from Node.js v26.12.1 lib/internal/assert/utils.js
"use strict";

const ArrayPrototypeSlice = Array.prototype.slice;
const ErrorPrototypeToString = Error.prototype.toString;

// Control characters other than \n and \t, which keep the line breaks and the indentation intact.
const escapeSequencesRegExp = new RegExp("[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f]", "g");

function escapeFn(char: string) {
  if (char === "\b") return "\\b";
  if (char === "\f") return "\\f";
  return `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`;
}

function getErrMessage(fn: Function) {
  const source = require("internal/errors/error_source").getSourceExpressionOfCallTo(fn);
  if (source) {
    return `The expression evaluated to a falsy value:\n\n  ${source.replace(escapeSequencesRegExp, escapeFn)}\n`;
  }
}

function resolveMessage(messages: unknown[], actual: unknown, expected: unknown): string | undefined {
  const { length } = messages;
  if (length === 0) return undefined;
  const message = messages[0];
  if (typeof message === "string") {
    return length > 1 ? require("internal/util/inspect").format(...messages) : message;
  }
  if (Error.isError(message) || message instanceof Error) {
    if (length > 1) {
      throw $ERR_AMBIGUOUS_ARGUMENT(
        "message",
        `The error message was passed as error object "${ErrorPrototypeToString.$call(message)}" has trailing arguments that would be ignored.`,
      );
    }
    throw message;
  }
  if (typeof message === "function") {
    if (length > 1) {
      throw $ERR_AMBIGUOUS_ARGUMENT(
        "message",
        `The error message with function "${message.name || "anonymous"}" has trailing arguments that would be ignored.`,
      );
    }
    try {
      const result = message(actual, expected);
      return typeof result === "string" ? result : undefined;
    } catch {
      return undefined;
    }
  }
  throw $ERR_INVALID_ARG_TYPE("message", ["string", "function"], message);
}

export function innerFail(obj): never {
  obj.message = resolveMessage(obj.message, obj.actual, obj.expected);

  const error = new (require("internal/assert/assertion_error"))(obj);
  const generatedMessage = require("internal/shared").optionOf(obj, "generatedMessage");
  if (generatedMessage !== undefined) error.generatedMessage = generatedMessage;
  throw error;
}

// A rest parameter here would be allocated for each assertion that holds.
export function innerOk(fn: Function, value?: unknown, ..._message: unknown[]): void;
export function innerOk(fn: Function, value?: unknown) {
  if (!value) failOk(fn, ArrayPrototypeSlice.$call(arguments, 1));
}

function failOk(fn: Function, args: unknown[]) {
  let generatedMessage = false;
  let message: unknown[];

  if (args.length === 0) {
    generatedMessage = true;
    message = ["No value argument passed to `assert.ok()`"];
  } else if (args.length === 1 || args[1] == null) {
    generatedMessage = true;
    const source = getErrMessage(fn);
    message = source === undefined ? [] : [source];
  } else {
    message = args.slice(1);
  }

  innerFail({
    actual: args[0],
    expected: true,
    message,
    operator: "==",
    stackStartFn: fn,
    generatedMessage,
  });
}

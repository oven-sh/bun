"use strict";
// The parser, for the REPL

const isQuote = c => c === '"' || c === "'";

function wording(message, found) {
  if (message === "Unexpected EOF") return isQuote(found) ? "Unterminated string constant" : "Unterminated template";
  if (/^Unterminated regular/.test(message)) return "Unterminated regular expression";
  if (/^Multiline comment/.test(message)) return "Unterminated comment";
  if (/escape in identifier/.test(message)) return "Expecting Unicode escape sequence \\uXXXX";
  if (message.startsWith("Invalid character")) return `Unexpected character '${found}'`;
  return /^Unexpected (end|identifier|number|string|keyword|token)\b/.test(message) ? "Unexpected token" : message;
}

function parse(code, options = {}) {
  const tree = binding.parseTree(code, options.sourceType === "module", options.allowAwaitOutsideFunction === true);
  if (!Array.isArray(tree)) return tree;
  const [message, pos] = tree;
  const lines = code.slice(0, pos).split(/\r\n?|[\n\u2028\u2029]/);
  const loc = { line: lines.length, column: lines.at(-1).length };
  throw Object.assign(new SyntaxError(`${wording(message, code[pos])} (${loc.line}:${loc.column})`), { pos, loc });
}

/** More lines may make it right. */
function isIncomplete(code) {
  const tree = binding.parseTree(code, false, false);
  if (!Array.isArray(tree)) return false;
  const [message, pos, isAtEnd] = tree;
  if (message === "Unexpected EOF" && isQuote(code[pos])) return /\\(?:\r\n?|\n|\u2028|\u2029)$/.test(code.slice(pos));
  return isAtEnd || message === "Unexpected EOF" || message.startsWith("Multiline comment");
}

module.exports = {
  parse,
  Parser: { parse },
  isIncomplete,
  isIdentifierStart: c => /^[$_\p{ID_Start}]$/u.test(String.fromCodePoint(c)),
  isIdentifierChar: c => /^[$\u200c\u200d\p{ID_Continue}]$/u.test(String.fromCodePoint(c)),
};

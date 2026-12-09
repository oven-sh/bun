// From Bun's src/js/node/readline.promises by tools/port-node.ts
"use strict";
var primordials = require("internal/bun/repl/node-primordials"), __node_module__ = { exports: {} }, { Promise: Promise2, SymbolDispose } = primordials, { Readline } = require("internal/bun/readline/promises"), { Interface: _Interface, kQuestion, kQuestionCancel, kQuestionReject } = require("internal/bun/readline/interface"), { AbortError } = require("internal/bun/repl/node-errors"), { validateAbortSignal } = require("internal/bun/validators"), { kEmptyObject } = require("internal/bun/shared"), addAbortListener;

class Interface extends _Interface {
  question(query, options = kEmptyObject) {
    return new Promise2((resolve, reject) => {
      let cb = resolve;
      if (options?.signal) {
        if (validateAbortSignal(options.signal, "options.signal"), options.signal.aborted)
          return reject(new AbortError(void 0, { cause: options.signal.reason }));
        let onAbort = () => {
          this[kQuestionCancel](), reject(new AbortError(void 0, { cause: options.signal.reason }));
        };
        addAbortListener ??= require("internal/bun/abort_listener").addAbortListener;
        let disposable = addAbortListener(options.signal, onAbort);
        cb = (answer) => {
          disposable[SymbolDispose](), resolve(answer);
        };
      }
      this[kQuestionReject] = reject, this[kQuestion](query, cb);
    });
  }
}
function createInterface(input, output, completer, terminal) {
  return new Interface(input, output, completer, terminal);
}
__node_module__.exports = {
  Interface,
  Readline,
  createInterface
};
var in_default = __node_module__.exports;
module.exports = in_default;

// From src/js/node/readline.promises.ts:
// Ported from Node.js v26.3.0 lib/readline/promises.js for Bun's node:repl.
// Attribution: derived from Node.js, MIT licensed (Node.js contributors).
// prettier-ignore

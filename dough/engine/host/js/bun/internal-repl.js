// From Bun's src/js/internal/repl by tools/port-node.ts
"use strict";
var primordials = require("internal/bun/repl/node-primordials"), __node_module__ = { exports: {} }, { Number, NumberIsNaN, NumberParseInt } = primordials, REPL = require("repl"), { kStandaloneREPL } = require("internal/bun/repl/utils");
__node_module__.exports = { __proto__: REPL };
__node_module__.exports.createInternalRepl = createRepl;
function createRepl(env, opts, cb) {
  if (typeof opts === "function")
    cb = opts, opts = null;
  if (opts = {
    [kStandaloneREPL]: !0,
    ignoreUndefined: !1,
    useGlobal: !0,
    breakEvalOnSigint: !0,
    ...opts
  }, NumberParseInt(env.NODE_NO_READLINE))
    opts.terminal = !1;
  if (env.NODE_REPL_MODE)
    opts.replMode = {
      strict: REPL.REPL_MODE_STRICT,
      sloppy: REPL.REPL_MODE_SLOPPY
    }[env.NODE_REPL_MODE.toLowerCase().trim()];
  if (opts.replMode === void 0)
    opts.replMode = REPL.REPL_MODE_SLOPPY;
  let size = Number(env.NODE_REPL_HISTORY_SIZE);
  if (!NumberIsNaN(size) && size > 0)
    opts.size = size;
  else
    opts.size = 1000;
  let term = "terminal" in opts ? opts.terminal : process.stdout.isTTY;
  opts.filePath = term ? env.NODE_REPL_HISTORY : "", REPL.start(opts).setupHistory({
    filePath: opts.filePath,
    size: opts.size,
    onHistoryFileLoaded: cb
  });
}
var in_default = __node_module__.exports;
module.exports = in_default;

// From src/js/internal/repl.ts:
// Ported from Node.js v26.3.0 lib/internal/repl.js for Bun's node:repl.
// Attribution: derived from Node.js, MIT licensed (Node.js contributors).
// prettier-ignore

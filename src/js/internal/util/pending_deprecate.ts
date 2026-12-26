const { getOptionValue } = require("internal/options");

/** `deprecate()` under --pending-deprecation. */
function pendingDeprecate<Args extends unknown[], Result>(fn: (...args: Args) => Result, msg: string, code: string) {
  return getOptionValue("--pending-deprecation") ? require("internal/util/deprecate").deprecate(fn, msg, code) : fn;
}

export default pendingDeprecate;

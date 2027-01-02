"use strict";

// The entry has these names too, so the bundler renames them.
function fail(count, show) {
  throw new Error(`failed ${count}${show.missing}`);
}
class Failure extends Error {
  constructor() {
    super("custom");
    this.name = "Failure";
    Error.captureStackTrace(this, Failure);
  }
}
function callers() {
  const { prepareStackTrace } = Error;
  const holder = {};
  Error.prepareStackTrace = (_, sites) => sites;
  Error.captureStackTrace(holder);
  const sites = holder.stack.slice(0, 2);
  Error.prepareStackTrace = prepareStackTrace;
  return sites.map(s => [s.getFunctionName(), s.getFileName(), s.getLineNumber(), s.isConstructor()].join(" "));
}
module.exports = { fail, Failure, callers, whileLoading: callers() };

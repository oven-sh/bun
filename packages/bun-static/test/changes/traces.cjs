// Both tiers have the same settings for stack traces.
const { runInThisContext } = require("node:vm");
const inner = runInThisContext("(function inner() { const { stack } = new Error(); return stack })");
function outer() {
  const stack = inner();
  return [stack];
}
Error.prepareStackTrace = (_, sites) => sites;
const [sites] = outer();
console.log(sites.slice(0, 2).map(site => [site.getFunctionName(), site.getLineNumber()]));
const [own] = new Error().stack;
console.log(own.constructor.name, own.constructor.prototype === Object.getPrototypeOf(own));
Error.prepareStackTrace = undefined;
const made = runInThisContext("/* bun:jsc */ new Error()");
(function again() {
  Error.captureStackTrace(made);
})();
console.log(/at (\w+)/.exec(made.stack)?.[1]);
Error.stackTraceLimit = 1;
console.log(outer()[0].split("\n").length, runInThisContext("Error.stackTraceLimit"));
runInThisContext("Error.stackTraceLimit = 30");
const deep = n => (n ? [deep(n - 1)[0]] : outer());
console.log(deep(40)[0].split("\n").length, Error.stackTraceLimit);
runInThisContext("Error.prepareStackTrace = (_, sites) => sites[1].getFunctionName()");
console.log(outer());

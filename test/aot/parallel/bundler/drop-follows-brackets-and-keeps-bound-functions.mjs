// Flags: --drop=console --drop=tools.trace --drop=keys.bind
// Reference: bun build --compile
// Every call below a dropped path goes, however the path is written, and a bound function does nothing.
const { log } = console;
Object.assign(globalThis, { tools: { trace: log, kept: log }, keys: { bind: log } });
const method = JSON.parse('"log"');
log(
  console["log"](1),
  console[method](2),
  console[method].call(console, 3),
  tools?.trace(4),
  tools["trace"][method](5),
);
const bound = [console.log.bind(console), console[method]["bind"](console, log("argument")), tools?.trace?.bind(null)];
log(bound.map(it => [it(6), it.name, it.length]).join(" "), keys.bind(7), typeof console.log.bind, console.log.name);
(tools["kept"](8), tools.kept.bind(null)(9));
log(typeof console[method].toString(), typeof console[Symbol.asyncIterator]());
log(typeof console[Symbol["asyncIterator"]](), console[method].call.call(log, console, 10));
(Symbol => console[Symbol.asyncIterator](11))({ asyncIterator: method });
